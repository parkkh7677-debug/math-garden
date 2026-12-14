import './style.css';
import { supabase as supabaseClient } from './supabase.js';

const unavailableMessage='Supabase 환경변수가 설정되지 않았습니다.';
if(!supabaseClient)document.getElementById('supabase-notice').textContent=unavailableMessage;

const RESULT_FIELDS='subject,score,correct_count,total_count,created_at';
let state={userId:null,name:null,history:[],historyStatus:'idle'};
let quiz=null, result=null, view='home';
let questionsBySubject=null, questionRequest=null;

function loadQuestions(){
  if(questionsBySubject)return Promise.resolve(questionsBySubject);
  if(!questionRequest){
    questionRequest=fetch(`${import.meta.env.BASE_URL}questions.json`).then(async response=>{
      if(!response.ok)throw new Error('문제 파일을 불러오지 못했어요.');
      questionsBySubject=await response.json();
      return questionsBySubject;
    }).finally(()=>{questionRequest=null;});
  }
  return questionRequest;
}

function createQuiz(subject,pool){
  const shuffled=pool.slice();
  for(let i=shuffled.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];
  }
  return {subject,questions:shuffled.slice(0,5),index:0,answers:[]};
}
const screen=document.getElementById('screen'), account=document.getElementById('account'), notice=document.getElementById('notice');
const esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function say(message){notice.textContent=message;}
function authError(error,fallback){
  console.error('Supabase Auth',error);
  const messages={
    invalid_credentials:'이메일이나 비밀번호를 확인해 주세요.',
    email_not_confirmed:'이메일에서 가입 확인을 마친 후 로그인해 주세요.',
    user_already_exists:'이미 가입한 이메일이에요. 로그인해 주세요.',
    weak_password:'비밀번호를 더 길고 추측하기 어렵게 입력해 주세요.',
    over_email_send_rate_limit:'이메일 발송 요청이 많아요. 잠시 후 다시 시도해 주세요.',
    over_request_rate_limit:'요청이 많아요. 잠시 후 다시 시도해 주세요.'
  };
  return new Error(messages[error.code]||fallback);
}

function requireAuthClient(){
  if(!supabaseClient)throw new Error('로그인 서비스를 불러오지 못했어요. 새로고침해 주세요.');
}

async function readProfile(accountState){
  const {data,error}=await supabaseClient.from('profiles').select('nickname')
    .eq('id',accountState.userId).single();
  if(error)throw error;
  accountState.name=data.nickname;
}

async function readHistory(accountState){
  const request=Symbol();
  accountState.historyRequest=request;
  try{
    const {data,error}=await supabaseClient.from('quiz_results').select(RESULT_FIELDS)
      .eq('user_id',accountState.userId).order('created_at',{ascending:false}).limit(20);
    if(error)throw error;
    if(accountState.historyRequest!==request)return;
    accountState.history=data;
    accountState.historyStatus='ready';
  }catch(error){
    console.error('Supabase quiz_results 조회',error);
    if(accountState.historyRequest===request)accountState.historyStatus='error';
  }
}

function applySession(session){
  const userId=session?.user.id??null;
  if(userId===state.userId)return;
  const signedOut=state.userId!==null&&!userId;
  const accountState={userId,name:null,history:[],historyStatus:userId?'loading':'idle'};
  state=accountState;
  if(signedOut){
    // 로그아웃 이전의 풀이를 뒤로가기로 다시 열지 않는다.
    historyGeneration=String(Date.now());
    try{sessionStorage.setItem('gardenGeneration',historyGeneration);}catch{}
    go('home',true);
    return;
  }
  if(view==='login'||view==='register')go('home',true);
  else render();

  // Supabase 요청은 인증 이벤트 콜백이 반환된 뒤 시작한다.
  setTimeout(async ()=>{
    if(state!==accountState)return;
    await Promise.all([
      readProfile(accountState).catch(error=>{
        console.error('Supabase profiles 조회',error);
        if(state===accountState)say('별명을 불러오지 못했어요. 새로고침해 주세요.');
      }),
      readHistory(accountState)
    ]);
    if(state===accountState&&(view==='home'||view==='result'))render();
    else if(state===accountState)renderAccount();
  },0);
}

async function submitQuiz(activeQuiz){
  const {subject,questions,answers}=activeQuiz;
  const correct=questions.filter((question,index)=>answers[index]===question[3]).length;
  const total=questions.length;
  const completed={record:[subject,correct,total],review:questions.map(q=>[q[3],q[4]]),saved:false};
  const accountState=state;
  let message='';
  if(supabaseClient&&accountState.userId){
    try{
      const {error}=await supabaseClient.from('quiz_results').insert({
        user_id:accountState.userId,subject,score:percent(correct,total),
        correct_count:correct,total_count:total
      });
      if(error)throw error;
      completed.saved=true;
      message='학습 기록이 저장되었습니다.';
      if(state===accountState)await readHistory(accountState);
    }catch(error){
      console.error('Supabase quiz_results 저장',error);
      message='문제 결과는 확인할 수 있지만 학습 기록 저장에 실패했습니다.';
    }
  }
  if(quiz!==activeQuiz)return;
  result=completed;
  go('result');
  say(message);
}
const percent=(correct,total)=>Math.round(100*correct/total);
const date=value=>new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(value));
let historyGeneration='initial';
try{historyGeneration=sessionStorage.getItem('gardenGeneration')||'initial';}catch{}

function saveScreen(replace){
  const entry={generation:historyGeneration,view,quiz,result};
  if(replace)history.replaceState(entry,'');
  else history.pushState(entry,'');
}

function showScreen(){
  say('');
  render();
  window.scrollTo(0,0);
}

function go(next,replace=next===view){
  view=next;
  if(view!=='quiz'&&view!=='result')quiz=null;
  if(view!=='result')result=null;
  saveScreen(replace);
  showScreen();
}

function restoreScreen(entry){
  if(entry?.generation!==historyGeneration)return go('home',true);
  const {view:next,quiz:attempt,result:completed}=entry;
  if(next==='quiz'||next==='result'){
    if(!attempt?.questions?.[attempt.index]||!Array.isArray(attempt.answers))return go('home',true);
    if(next==='result'&&(!completed?.record||!Array.isArray(completed.review)))return go('home',true);
  }else if(next!=='home'&&!(supabaseClient&&!state.userId&&['login','register'].includes(next))){
    return go('home',true);
  }
  // 복원할 때는 제출이나 채점을 다시 실행하지 않는다.
  view=next;
  quiz=attempt;
  result=completed;
  showScreen();
}
function renderAccount(){
  if(!supabaseClient){
    account.innerHTML='<button class="light" disabled>로그인</button>';
    return;
  }
  account.innerHTML=state.userId?(state.name?'<span>'+esc(state.name)+'</span>':'')+'<button class="light" data-action="logout">로그아웃</button>':'<button class="light" data-action="login">로그인</button>';
}
function renderHistory(){
  if(!supabaseClient)return '<p class="muted">학습 기록을 이용할 수 없어요.</p>';
  if(!state.userId)return '<p class="muted">로그인하면 저장한 점수를 볼 수 있어요.</p>';
  if(state.historyStatus==='loading')return '<p class="muted">학습 기록을 불러오는 중이에요.</p>';
  if(state.historyStatus==='error')return '<p class="muted">학습 기록을 불러오지 못했어요. 새로고침해 주세요.</p>';
  if(!state.history.length)return '<p class="muted">아직 저장된 학습 기록이 없습니다.</p>';
  return state.history.map(({subject,score,correct_count,total_count,created_at},i)=>
    '<div class="history"><div><strong>'+esc(subject)+' · '+esc(score)+'점</strong><br><span class="muted">'+esc(correct_count)+' / '+esc(total_count)+'문제 정답 · '+date(created_at)+'</span></div><button class="light" data-action="share" data-index="'+i+'">점수 공유</button></div>'
  ).join('');
}
function render(){
  renderAccount();
  if(view==='login'||view==='register'){
    const register=view==='register';
    screen.innerHTML='<section class="panel form"><h2>'+(register?'🌱 회원가입':'🌱 로그인')+'</h2><form>'+(register?'<label>별명<input name="nickname" autocomplete="nickname" minlength="2" maxlength="20" required></label>':'')+'<label>이메일<input type="email" name="email" autocomplete="username" required></label><label>비밀번호<input type="password" name="password" autocomplete="'+(register?'new-password':'current-password')+'"'+(register?' minlength="8"':'')+' maxlength="128" required></label><div class="tools"><button>'+(register?'계정 만들기':'로그인')+'</button><button type="button" class="light" data-action="'+(register?'login':'register')+'">'+(register?'로그인 화면':'회원가입')+'</button><button type="button" class="light" data-action="home">홈</button></div></form></section>';
    return;
  }
  if(view==='quiz'){
    const [unit, question, options]=quiz.questions[quiz.index], count=quiz.questions.length;
    screen.innerHTML='<section class="panel"><span class="pill">'+esc(quiz.subject)+' · '+esc(unit)+'</span><p class="muted">문제 '+(quiz.index+1)+' / '+count+'</p><progress aria-label="풀이 진행" max="'+count+'" value="'+quiz.answers.filter(Number.isInteger).length+'"></progress><h2>'+esc(question)+'</h2>'+options.map((item,index)=>'<button class="option" aria-pressed="'+(quiz.answers[quiz.index]===index)+'" data-action="answer" data-index="'+index+'">'+esc(item)+'</button>').join('')+'<div class="tools quiznav"><button class="light" data-action="'+(quiz.index?'previous':'home')+'">'+(quiz.index?'이전 문제':'홈')+'</button><button data-action="'+(quiz.index+1<count?'next':'finish')+'">'+(quiz.index+1<count?'다음 문제':(supabaseClient?'제출하고 점수 저장':'제출하고 점수 확인'))+'</button></div></section>';
    return;
  }
  if(view==='result'){
    const [subject,correct,total]=result.record;
    screen.innerHTML='<section class="panel"><span class="pill">🌼 '+(result.saved?'점수 저장 완료':'풀이 완료')+'</span><h2>'+esc(subject)+' 풀이 결과</h2><div class="score">'+percent(correct,total)+'점</div><p>'+total+'문제 중 '+correct+'문제 정답</p><div class="tools"><button data-action="share" data-index="result">점수 공유</button><button class="light" data-action="home">홈으로</button></div><h3>정답과 해설</h3><ol class="review">'+result.review.map(([answer,explanation],i)=>'<li><strong>'+(i+1)+'. '+esc(quiz.questions[i][1])+'</strong><br>내 답 '+esc(quiz.questions[i][2][quiz.answers[i]])+' · 정답 '+esc(quiz.questions[i][2][answer])+'<br>'+esc(explanation)+'</li>').join('')+'</ol></section>';
    return;
  }
  screen.innerHTML='<section class="hero"><div><span class="pill">고등학교 2학년 수학</span><h1>오늘은 어떤 문제를<br>풀어볼까요?</h1><p>'+(state.name?esc(state.name)+'님, 과목을 골라 문제를 풀어 보세요.':(supabaseClient?'로그인하고 나만의 풀이 기록을 모아 보세요.':'과목을 골라 문제를 풀어 보세요.'))+'</p></div><div class="garden" aria-hidden="true">🪴<small>✦</small></div></section><h2>과목 선택</h2><div class="grid">'+[['🌷','대수','지수와 로그 · 삼각함수 · 수열'],['🐝','미적분Ⅰ','극한과 연속 · 미분 · 적분']].map(([icon,subject,desc])=>'<article class="card"><span class="icon" aria-hidden="true">'+icon+'</span><h3>'+subject+'</h3><p>'+desc+'</p><button data-action="start" data-subject="'+subject+'">5문제 풀기</button></article>').join('')+'</div><section class="panel"><h2>📒 내 점수 기록</h2>'+renderHistory()+'</section>';
}
async function share(record){
  const [subject,correct,total]=record;
  const text='🌱 수학정원 | '+subject+' '+percent(correct,total)+'점 ('+correct+'/'+total+'문제 정답)';
  if(navigator.share){
    try{await navigator.share({text});return;}catch(error){if(error.name==='AbortError')return;}
  }
  if(navigator.clipboard){
    try{await navigator.clipboard.writeText(text);say('점수 문구를 복사했어요.');return;}catch{}
  }
  window.prompt('점수 문구를 복사해 공유하세요.',text);
}
let busy=false;
async function run(button,action){
  if(busy)return;
  busy=true;button.disabled=true;say('');
  try{await action();}catch(error){say(error instanceof TypeError?'서버에 연결할 수 없어요. 다시 시도해 주세요.':error.message);}
  finally{busy=false;button.disabled=false;}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action]');
  if(!button||busy)return;
  const {action,index,subject}=button.dataset;
  if(action==='home')return go(action);
  if(action==='login'||action==='register'){
    if(supabaseClient)go(action);
    return;
  }
  if(action==='answer'){
    quiz.answers[quiz.index]=Number(index);
    saveScreen(true);
    say('');
    render();
    screen.querySelector('[aria-pressed="true"]').focus();
    return;
  }
  if(action==='previous'){quiz.index--;return go('quiz');}
  if(action==='next'||action==='finish'){
    if(!Number.isInteger(quiz.answers[quiz.index]))return say('답을 하나 골라 주세요.');
    if(action==='next'){quiz.index++;return go('quiz');}
    return run(button,()=>submitQuiz(quiz));
  }
  if(action==='start')return run(button,async()=>{
    let questions;
    try{questions=await loadQuestions();}
    catch(error){
      console.error('문제 데이터 조회',error);
      throw new Error('문제를 불러오지 못했어요. 다시 시도해 주세요.');
    }
    if(view!=='home')return;
    quiz=createQuiz(subject,questions[subject]);
    go('quiz');
  });
  if(action==='logout')return run(button,async()=>{
    requireAuthClient();
    const {error}=await supabaseClient.auth.signOut();
    if(error)throw authError(error,'로그아웃하지 못했어요. 다시 시도해 주세요.');
    applySession(null);
  });
  if(action==='share')return run(button,()=>{
    if(index==='result')return share(result.record);
    const {subject,correct_count,total_count}=state.history[Number(index)];
    return share([subject,correct_count,total_count]);
  });
});
document.addEventListener('submit',event=>{
  event.preventDefault();
  const {nickname: rawNickname,email,password}=Object.fromEntries(new FormData(event.target));
  const nickname=rawNickname?.trim();
  const register=view==='register';
  run(event.target.querySelector('button'),async()=>{
    requireAuthClient();
    if(register&&nickname.length<2)throw new Error('별명을 2자 이상 입력해 주세요.');
    const {data,error}=register
      ?await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: { nickname },
          emailRedirectTo: window.location.origin
        }
      })
      :await supabaseClient.auth.signInWithPassword({email,password});
    if(error)throw authError(error,register?'가입하지 못했어요. 입력 내용을 확인하고 다시 시도해 주세요.':'로그인하지 못했어요. 다시 시도해 주세요.');
    if(register&&!data.session){
      go('login');
      say('가입 신청이 완료되었습니다. 이메일에서 가입 확인을 마친 후 로그인해 주세요.');
      return;
    }
    applySession(data.session);
  });
});
window.addEventListener('popstate',event=>restoreScreen(event.state));
restoreScreen(history.state);
if(supabaseClient){
  supabaseClient.auth.onAuthStateChange((event,session)=>{
    if(['INITIAL_SESSION','SIGNED_IN','SIGNED_OUT'].includes(event))applySession(session);
  });
}
loadQuestions().catch(error=>{
  console.error('문제 데이터 조회',error);
  if(view==='home')say('문제를 불러오지 못했어요. 과목을 선택하면 다시 시도할 수 있어요.');
});
