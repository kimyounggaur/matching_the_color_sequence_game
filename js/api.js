// Supabase 클라이언트를 만들고 cg_ 함수를 하나씩 감싼다.
// index.html 과 teacher.html 에서 <script src="vendor/supabase.js"></script> 를 모듈 스크립트보다 먼저 싣는다.
// 그 파일이 전역 이름 supabase 를 만든다.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { options, debug } from './util.js';

const { createClient } = window.supabase;

// 로그인 기능은 쓰지 않는다.
export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// 통신 상태를 듣는 곳(연결 불안정 띠). ok 는 마지막 호출이 성공했는지다.
const netListeners = new Set();
export function onNetwork(fn) { netListeners.add(fn); return () => netListeners.delete(fn); }
const report = (ok) => netListeners.forEach((fn) => fn(ok));

// 시험용: 통신이 끊긴 상황을 흉내 낸다. ?debug=1 일 때 화면 오른쪽 아래 단추나 콘솔의 __cg.offline = true 로 켠다.
const hooks = { offline: false };
if (options.debug) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'debug-offline';
  const paint = () => {
    button.textContent = hooks.offline ? '통신 끊김(시험 중) · 다시 잇기' : '통신 끊기(시험)';
    button.classList.toggle('on', hooks.offline);
  };
  button.addEventListener('click', () => { hooks.offline = !hooks.offline; paint(); button.blur(); });
  paint();
  document.body.append(button);
  window.__cg = window.__cg || {};
  Object.defineProperty(window.__cg, 'offline', {
    get: () => hooks.offline,
    set: (v) => { hooks.offline = Boolean(v); paint(); },
  });
}

// 정상 응답 또는 { error: '코드' } 를 돌려준다. 통신 실패와 서버 내부 오류는 예외로 던진다.
async function call(name, args = {}) {
  const t0 = performance.now();
  try {
    if (hooks.offline) throw new Error('offline (test)');
    const { data, error } = await supabase.rpc(name, args);
    if (error) {
      if (error.code === '22P02') { report(true); return { error: 'BAD_TOKEN' }; }   // 저장된 값이 깨져 있을 때
      throw error;
    }
    report(true);
    debug.set(`rpc ${name}`, `${Math.round(performance.now() - t0)}ms`);
    return data;
  } catch (err) {
    report(false);
    throw err;
  }
}

export const api = {
  now:         ()                            => call('cg_now'),
  createRoom:  (className, durationSec)      => call('cg_create_room', { p_class_name: className, p_duration_sec: durationSec }),
  join:        (code, nickname)              => call('cg_join', { p_code: code, p_nickname: nickname }),
  state:       (token)                       => call('cg_state', { p_player_token: token }),
  deck:        (token)                       => call('cg_deck', { p_player_token: token }),
  submit:      (token, roundId, n, answer)   => call('cg_submit', {
    p_player_token: token, p_round_id: roundId, p_attempt_no: n, p_answer: answer }),
  results:     (token)                       => call('cg_results', { p_player_token: token }),
  hostState:   (roomId, hostToken)           => call('cg_host_state', { p_room_id: roomId, p_host_token: hostToken }),
  start:       (roomId, hostToken)           => call('cg_start', { p_room_id: roomId, p_host_token: hostToken }),
  newRound:    (roomId, hostToken, force)    => call('cg_new_round', { p_room_id: roomId, p_host_token: hostToken, p_force: Boolean(force) }),
  setDuration: (roomId, hostToken, sec)      => call('cg_set_duration', { p_room_id: roomId, p_host_token: hostToken, p_duration_sec: sec }),
  kick:        (roomId, hostToken, playerId) => call('cg_kick', { p_room_id: roomId, p_host_token: hostToken, p_player_id: playerId }),
  closeRoom:   (roomId, hostToken)           => call('cg_close_room', { p_room_id: roomId, p_host_token: hostToken }),
};
