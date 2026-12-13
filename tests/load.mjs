// 부하 시험: 가짜 학생 여러 명이 한 판을 한다 (설계 문서 13.3).
//
// 준비물: Node 18 이상. 따로 설치할 것은 없다(주소와 공개 키는 js/config.js 에서 읽는다).
// 순서:
//   1. 선생님 화면에서 방을 만든다(반 이름은 "시험"으로 시작하게).
//   2. node tests/load.mjs <방 코드> [인원=40]
//   3. "모두 입장" 이 찍히면 선생님 화면에서 [시작]을 누른다.
//   4. 판이 끝나면 응답 시간과 서버 기록 대조 결과가 찍힌다. 끝나면 방을 닫는다.
//
// 같은 시험을 브라우저에서 하려면 tools/loadtest.html 을 쓴다(동시 제출 시험 37, 38번 포함).
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../js/config.js';

const [code, countArg = '40'] = process.argv.slice(2);
if (!/^\d{4}$/.test(code || '')) {
  console.error('사용법: node tests/load.mjs <방 코드 4자리> [인원]');
  process.exit(1);
}
const count = Math.max(1, Math.min(60, Number(countArg) || 40));
const run = Math.random().toString(36).slice(2, 5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timings = { cg_submit: [], cg_state: [] };

async function rpc(fn, args = {}) {
  const t = performance.now();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  if (timings[fn]) timings[fn].push(performance.now() - t);
  if (!res.ok) throw new Error(`${fn} ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

async function student(i) {
  const me = await rpc('cg_join', { p_code: code, p_nickname: `봇${run}-${String(i).padStart(2, '0')}` });
  if (me.error) throw new Error(`입장 실패: ${me.error}`);
  return { i, token: me.player_token, local: { correct: 0, submit: 0 }, results: {} };
}

async function play(s) {
  let st;
  do {                                               // 선생님이 시작을 누를 때까지 기다린다
    await sleep(2000);
    st = await rpc('cg_state', { p_player_token: s.token });
    if (st.error) throw new Error(`상태 읽기 실패: ${st.error}`);
  } while (!st.round || !st.me.in_round);
  const d = await rpc('cg_deck', { p_player_token: s.token });
  s.deck = d.deck;
  await sleep(Math.max(0, st.round.starts_at_ms - st.now_ms) + 200);

  const endAt = Date.now() + (st.round.ends_at_ms - st.round.starts_at_ms) - 500;
  let n = 0, card = 0;
  while (Date.now() < endAt) {
    await sleep(2000 + Math.random() * 3000);        // 카드 한 장을 푸는 시간
    const right = s.deck[card % s.deck.length];
    const answer = Math.random() < 0.1 ? [...right].reverse().join('') : right;   // 열 번에 한 번 틀린다
    const r = await rpc('cg_submit', {
      p_player_token: s.token, p_round_id: st.round.id, p_attempt_no: ++n, p_answer: answer,
    });
    s.results[r.result] = (s.results[r.result] || 0) + 1;
    if (r.result === 'correct') { card++; s.local.correct++; s.local.submit++; }
    else if (r.result === 'wrong') s.local.submit++;
    else if (r.result === 'closed') break;
    else n--;                                        // 받아들여지지 않은 번호는 다시 쓴다
  }
  await sleep(3000);                                 // 유예 시간이 지나기를 기다린다
  for (let k = 0; k < 10; k++) {
    const res = await rpc('cg_results', { p_player_token: s.token });
    if (!res.error) { s.server = res.me; break; }
    await sleep(500);
  }
  return s;
}

const stat = (xs) => {
  if (!xs.length) return '없음';
  const a = [...xs].sort((x, y) => x - y);
  const at = (q) => Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))]);
  return `${a.length}건 · 중앙값 ${at(0.5)}ms · 95% ${at(0.95)}ms · 최대 ${Math.round(a.at(-1))}ms`;
};

const students = await Promise.all(Array.from({ length: count }, (_, i) => student(i + 1)));
console.log(`모두 입장: ${students.length}명. 선생님 화면에서 [시작]을 눌러 주세요.`);
const done = await Promise.all(students.map(play));

const decksSame = done.every((s) => JSON.stringify(s.deck) === JSON.stringify(done[0].deck));
const mismatched = done.filter((s) => !s.server
  || s.server.correct_count !== s.local.correct || s.server.submit_count !== s.local.submit);
const tally = {};
for (const s of done) for (const [k, v] of Object.entries(s.results)) tally[k] = (tally[k] || 0) + v;

console.log(`cg_submit: ${stat(timings.cg_submit)}`);
console.log(`cg_state : ${stat(timings.cg_state)}`);
console.log(`제출 결과: ${JSON.stringify(tally)}`);
console.log(`덱이 모두 같은가: ${decksSame ? '예' : '아니오'}`);
console.log(`서버 기록과 다른 학생: ${mismatched.length}명${mismatched.length ? ' → ' + mismatched.map((s) => s.i).join(', ') : ''}`);
process.exit(decksSame && mismatched.length === 0 ? 0 : 1);
