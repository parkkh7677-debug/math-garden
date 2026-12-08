# 수학정원

서버를 배포한 주소에서 수학정원을 이용할 수 있습니다. [Vercel에서 수학정원 열기](https://math-garden.vercel.app)

## 로컬에서 실행

Windows PowerShell에서 이 폴더를 열고 다음 명령을 실행한 뒤 Vite가 표시하는 주소를 브라우저에서 엽니다.

```powershell
npm install
npm run dev
```

로그인과 학습 기록을 사용하려면 직접 만든 `.env.local`에 `.env.example`의 두 항목을 설정합니다. 설정이 없어도 문제풀이, 채점, 해설, 점수 공유를 이용할 수 있습니다.

`npm run build`로 `dist/`를 만들고 `npm run preview`로 빌드 결과를 확인할 수 있습니다.

- 로그인 없이도 대수 또는 미적분Ⅰ에서 6문항 중 무작위로 선택된 5문항을 풀 수 있습니다.
- 별명, 이메일, 비밀번호로 가입합니다. 가입 확인 메일이 오면 이메일 확인 후 이메일과 비밀번호로 로그인합니다.
- 제출하면 100점 만점 환산 점수와 해설을 확인할 수 있습니다. 로그인한 사용자의 기록은 Supabase에 저장되며, 홈에서 최근 20개를 확인할 수 있습니다.
- 점수 공유에는 과목과 점수만 포함됩니다.

## 배포와 데이터

이전 로컬 버전의 `server.py`와 `scores.sqlite3`는 보관용입니다. Vite 앱은 Supabase Auth와 Supabase DB를 사용합니다.

배포 환경에도 두 Vite 환경변수를 설정합니다. `public/questions.json`은 빌드 시 `dist/questions.json`으로 복사됩니다. 브라우저에서는 Supabase publishable key를 사용하며, 기록 접근은 사용자 ID를 기준으로 Supabase RLS에서 제어합니다. 가입 시 프로필은 Supabase의 기존 트리거가 생성합니다. 이전 SQLite 계정과 기록은 자동으로 이전되지 않습니다.

이메일 확인을 사용하는 경우 Supabase Auth의 Site URL과 허용된 리디렉션 URL을 확인합니다. 채점은 브라우저에서 실행되며 문항 파일에 정답과 해설이 포함됩니다.
