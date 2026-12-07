import hashlib
import hmac
import json
import os
import random
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
QUESTIONS = json.loads((ROOT / "questions.json").read_text(encoding="utf-8"))
DATABASE = ROOT / "scores.sqlite3"

SCHEMA = """
CREATE TABLE IF NOT EXISTS students (name TEXT PRIMARY KEY, salt BLOB, password BLOB);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, name TEXT, subject TEXT, ordering TEXT,
    correct INTEGER, total INTEGER, finished TEXT
);
"""

def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600000)


class Handler(BaseHTTPRequestHandler):
    def reply(self, value, status=200, cookie=None):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def session(self, db):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        if "garden" not in cookie:
            return None, None
        token = hashlib.sha256(cookie["garden"].value.encode()).hexdigest()
        row = db.execute("SELECT name FROM sessions WHERE token=? AND expires>unixepoch()", (token,)).fetchone()
        return token, row[0] if row else None

    def do_GET(self):
        if self.path == "/":
            body = (ROOT / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path != "/api/state":
            return self.reply({"error": "페이지를 찾을 수 없어요."}, 404)
        with closing(sqlite3.connect(DATABASE)) as db:
            _, name = self.session(db)
            history = db.execute(
                "SELECT subject,correct,total,finished FROM attempts WHERE name=? AND finished IS NOT NULL ORDER BY finished DESC",
                (name,),
            ).fetchall()
            self.reply({"name": name, "history": history})

    def do_POST(self):
        content_type = self.headers.get("Content-Type", "").split(";")[0]
        if content_type != "application/json":
            return self.reply({"error": "요청 형식을 확인해 주세요."}, 415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.reply({"error": "입력값을 확인해 주세요."}, 400)
        with closing(sqlite3.connect(DATABASE)) as db, db:
            token, name = self.session(db)
            if self.path in ("/api/register", "/api/login"):
                username = data.get("name")
                password = data.get("password")
                if not isinstance(username, str) or not re.fullmatch(r"[가-힣a-zA-Z0-9_-]{2,20}", username):
                    return self.reply({"error": "별명은 한글, 영문, 숫자, 밑줄, 하이픈으로 2~20자까지 입력해 주세요."}, 400)
                username = username.casefold()
                if not isinstance(password, str) or not 8 <= len(password) <= 128:
                    return self.reply({"error": "비밀번호는 8~128자로 입력해 주세요."}, 400)
                if self.path == "/api/register":
                    salt = os.urandom(16)
                    try:
                        db.execute("INSERT INTO students VALUES (?,?,?)", (username, salt, password_hash(password, salt)))
                    except sqlite3.IntegrityError:
                        return self.reply({"error": "이미 사용 중인 별명이에요."}, 409)
                else:
                    row = db.execute("SELECT salt,password FROM students WHERE name=?", (username,)).fetchone()
                    salt = row[0] if row else bytes(16)
                    digest = password_hash(password, salt)
                    if not row or not hmac.compare_digest(row[1], digest):
                        return self.reply({"error": "별명이나 비밀번호를 확인해 주세요."}, 401)
                raw = secrets.token_urlsafe(32)
                if token:
                    db.execute("DELETE FROM sessions WHERE token=?", (token,))
                db.execute("DELETE FROM sessions WHERE expires<=unixepoch()")
                db.execute("INSERT INTO sessions VALUES (?,?,unixepoch()+604800)", (hashlib.sha256(raw.encode()).hexdigest(), username))
                db.commit()
                return self.reply({"name": username}, cookie=f"garden={raw}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800")
            if not name:
                return self.reply({"error": "먼저 로그인해 주세요."}, 401)
            if self.path == "/api/logout":
                db.execute("DELETE FROM sessions WHERE token=?", (token,))
                db.commit()
                return self.reply({}, cookie="garden=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")
            if self.path == "/api/start":
                subject = data.get("subject")
                if not isinstance(subject, str) or subject not in QUESTIONS:
                    return self.reply({"error": "과목을 선택해 주세요."}, 400)
                pool = QUESTIONS[subject]
                order = random.sample(range(len(pool)), k=min(5, len(pool)))
                attempt = secrets.token_urlsafe(18)
                db.execute("DELETE FROM attempts WHERE name=? AND subject=? AND finished IS NULL", (name, subject))
                db.execute("INSERT INTO attempts (id,name,subject,ordering) VALUES (?,?,?,?)", (attempt, name, subject, json.dumps(order)))
                db.commit()
                return self.reply({"id": attempt, "questions": [pool[i][:3] for i in order]})
            if self.path == "/api/finish":
                attempt = data.get("id")
                answers = data.get("answers")
                if not isinstance(attempt, str) or not isinstance(answers, list):
                    return self.reply({"error": "제출 내용을 확인해 주세요."}, 400)
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT subject,ordering,finished FROM attempts WHERE id=? AND name=?", (attempt, name)).fetchone()
                if not row or row[2]:
                    return self.reply({"error": "이미 제출했거나 만료된 문제예요."}, 409)
                subject, ordering, _ = row
                questions = [QUESTIONS[subject][i] for i in json.loads(ordering)]
                if len(answers) != len(questions) or any(type(a) is not int or not 0 <= a < len(q[2]) for a, q in zip(answers, questions)):
                    return self.reply({"error": "모든 문제의 답을 골라 주세요."}, 400)
                correct = sum(answer == q[3] for answer, q in zip(answers, questions))
                record = [subject, correct, len(questions), datetime.now(timezone.utc).isoformat()]
                db.execute("UPDATE attempts SET correct=?,total=?,finished=? WHERE id=?", (*record[1:], attempt))
                db.commit()
                return self.reply({"record": record, "review": [[q[3], q[4]] for q in questions]})
            return self.reply({"error": "페이지를 찾을 수 없어요."}, 404)


if __name__ == "__main__":
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.executescript(SCHEMA)
    print("수학정원 · http://127.0.0.1:8765", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
