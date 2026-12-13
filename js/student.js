// 학생 화면: 입장(S1), 대기실(S2), 카운트다운(S3), 게임(S4), 결과(S5).
// 어떤 화면을 보일지는 서버 상태(cg_state) 하나로 정한다. 카운트다운에서 게임으로, 게임에서 끝으로
// 넘어가는 두 번만 서버 응답을 기다리지 않고 시각으로 넘어간다(game.js).
import { GAME_NAME, POLL, RESULTS_DELAY_MS, RESULTS_RETRY_MS, CLOCK_DRIFT_MS } from './config.js';
import { api, supabase, onNetwork } from './api.js';
import { syncClock, serverNow } from './clock.js';
import { startStateLoop, subscribeRoom, throttle } from './state-loop.js';
import { createSubmitQueue } from './submit-queue.js';
import { createBoard, createKeyGuide } from './board.js';
import { createRound } from './game.js';
import { startPractice } from './practice.js';
import { keyToAction } from './input.js';
import { el, mount, store, options, errorText, fmtPercent, fmtDuration, debug } from './util.js';

const app = document.getElementById('app');
const banner = document.getElementById('net-banner');

let session = null;  // { code, roomId, playerId, playerToken, nickname }
let clock = null;  // { offset, rtt } 서버 시각 - performance.now()
let loop = null;  // 상태 읽기 고리
let channel = null;  // 실시간 채널
let nudge = null;
let last = null;  // 마지막으로 읽은 상태
let roundCtx = null;  // 지금 판에 관한 것(덱, 판 화면, 대기열)
let lobby = null;  // 대기실 화면
let practice = null;
let syncPromise = null;

document.title = GAME_NAME;
onNetwork((ok) => { banner.hidden = ok || !session; });

// ---------------------------------------------------------------------------
// S1 입장
// ---------------------------------------------------------------------------
function showJoin(message = '', preset = {}) {
  teardownRoom();
  banner.hidden = true;
  const code = el('input', {
    class: 'field field-code', id: 'join-code', type: 'text', inputmode: 'numeric', autocomplete: 'off',
    maxlength: '4', placeholder: '0000', 'aria-label': '방 코드', value: preset.code || '',
  });
  const name = el('input', {
    class: 'field', id: 'join-name', type: 'text', autocomplete: 'off', maxlength: '10',
    placeholder: '이름 또는 별명', 'aria-label': '이름', value: preset.name || store.get('nickname') || '',
  });
  const note = el('p', { class: 'form-note', role: 'status', text: message });
  const button = el('button', { class: 'btn btn-big', type: 'submit', text: '입장' });

  // 입력이 맞지 않으면 버튼을 누르기 전에 알려 준다.
  const check = (showHint) => {
    const c = code.value.trim(), n = name.value.trim();
    const codeOk = /^[0-9]{4}$/.test(c), nameOk = [...n].length >= 1 && [...n].length <= 10;
    button.disabled = !(codeOk && nameOk);
    if (showHint) {
      if (c && !codeOk) note.textContent = '방 코드는 숫자 4자리입니다.';
      else if (name.value && !nameOk) note.textContent = errorText('NAME_INVALID');
      else note.textContent = '';
    }
    return codeOk && nameOk;
  };
  code.addEventListener('input', () => { code.value = code.value.replace(/[^0-9]/g, '').slice(0, 4); check(true); });
  name.addEventListener('input', () => check(true));

  const form = el('form', { class: 'join-form', novalidate: true },
    el('label', { class: 'form-row', for: 'join-code' }, el('span', { class: 'form-label', text: '방 코드' }), code),
    el('label', { class: 'form-row', for: 'join-name' }, el('span', { class: 'form-label', text: '이름' }), name),
    note, button);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!check(true)) return;
    button.disabled = true;
    note.textContent = '';
    const c = code.value.trim(), n = name.value.trim();
    try {
      const r = await api.join(c, n);
      if (r.error) { note.textContent = errorText(r.error); button.disabled = false; return; }
      const next = { code: r.code, roomId: r.room_id, playerId: r.player_id, playerToken: r.player_token, nickname: r.nickname, savedAt: Date.now() };
      store.set(`player.${r.code}`, next);
      store.set('nickname', r.nickname);
      enterRoom(next);
    } catch {
      note.textContent = errorText('NETWORK');
      button.disabled = false;
    }
  });

  mount(app,
    el('section', { class: 'screen screen-center screen-join' },
      el('h1', { class: 'title', text: GAME_NAME }),
      el('p', { class: 'guide', text: '선생님이 알려 준 방 코드와 이름을 적어 주세요.' }),
      form,
      el('button', { class: 'link', type: 'button', text: '혼자 연습하기', onclick: showPractice })));
  check(false);
  (code.value ? name : code).focus();
  return { form, button };
}

function showPractice() {
  teardownRoom();
  practice = startPractice(app, { onExit: () => { practice = null; showJoin(); } });
}

// ---------------------------------------------------------------------------
// 방에 들어가고 나오기
// ---------------------------------------------------------------------------
async function enterRoom(sess) {
  teardownRoom();
  session = sess;
  mount(app, el('section', { class: 'screen screen-center' }, el('p', { class: 'loading', text: '방에 들어가는 중입니다' })));

  // 시계 맞추기. 실패하면 이 PC의 시계로 임시로 잡고, 상태를 읽을 때 다시 맞춘다.
  clock = { offset: Date.now() - performance.now(), rtt: Infinity, rough: true };
  await resyncClock();
  if (session !== sess) return;

  const token = sess.playerToken;
  nudge = throttle(() => { debug.inc('알림'); if (session === sess && loop) loop.nudge(); }, POLL.nudgeMinMs);
  if (options.realtime) {
    channel = subscribeRoom(supabase, sess.roomId, nudge, (status) => debug.set('실시간', status));
  } else {
    debug.set('실시간', '끔(?rt=0)');
  }
  loop = startStateLoop({
    fetchState: () => fetchState(token),
    onState: (res) => { if (session === sess) onState(res); },
    intervalMs: () => (last && (last.phase === 'countdown' || last.phase === 'running') ? POLL.activeMs : POLL.idleMs),
  });
}

function resyncClock() {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    try {
      clock = await syncClock(() => api.now());
      debug.set('시계', `차이 ${Math.round(clock.offset - (Date.now() - performance.now()))}ms, 왕복 ${Math.round(clock.rtt)}ms`);
    } catch { /* 다음 상태 읽기 때 다시 맞춘다 */ }
    finally { syncPromise = null; }
  })();
  return syncPromise;
}

function teardownRoom() {
  if (nudge) { nudge.cancel(); nudge = null; }
  if (loop) { loop.stop(); loop = null; }
  if (channel) { channel.stop(); channel = null; }
  if (practice) { practice.stop(); practice = null; }
  dropRound();
  dropLobby();
  session = null;
  last = null;
}

// 저장된 입장 정보를 지우고 입장 화면으로 돌아간다.
function leaveRoom(message) {
  if (session) store.remove(`player.${session.code}`);
  showJoin(message);
}

// ---------------------------------------------------------------------------
// 상태 읽기
// ---------------------------------------------------------------------------
async function fetchState(token = session && session.playerToken) {
  const ctx = roundCtx;
  const before = ctx ? { ctx, pending: ctx.pending, seq: ctx.seq } : null;
  const t0 = performance.now();
  const st = await api.state(token);
  const t1 = performance.now();
  return { st, rtt: t1 - t0, t1, before };
}

function onState({ st, rtt, t1, before }) {
  if (!session) return;
  debug.inc('상태 읽기');
  if (st.error) {
    if (st.error === 'KICKED' || st.error === 'ROOM_CLOSED') leaveRoom(errorText(st.error));
    else if (st.error === 'BAD_TOKEN') leaveRoom('다시 입장해 주세요.');
    return;
  }

  // 응답에 실린 서버 시각과 견주어, 많이 벌어졌으면 시계를 다시 맞춘다.
  if (clock.rough) {
    resyncClock();
  } else if (rtt < 600) {
    const drift = st.now_ms + rtt / 2 - (t1 + clock.offset);
    if (Math.abs(drift) > CLOCK_DRIFT_MS) resyncClock();
  }

  last = st;
  if (st.phase === 'lobby') { dropRound(); showLobby(st, false); return; }
  if (!st.round || !st.me.in_round) { dropRound(); showLobby(st, true); return; }  // 늦게 온 학생: 다음 판 대기

  // 이번 판에 들어 있다.
  if (!roundCtx || roundCtx.id !== st.round.id) { beginRound(st); return; }
  const ctx = roundCtx;
  if (ctx.loading || ctx.resyncing) return;

  // 보낸 제출이 모두 처리된 조용한 순간에만 화면 값과 서버 값을 견준다.
  if (ctx.engine && before && before.ctx === ctx && before.pending === 0 && ctx.pending === 0 && before.seq === ctx.seq) {
    const v = ctx.engine.values;
    if (v.correct !== st.me.correct_count || v.submits !== st.me.submit_count || v.cardIndex !== st.me.card_index) {
      console.warn('화면 값이 서버 값과 달라 서버 값으로 맞춥니다.', { 화면: v, 서버: st.me });
      debug.inc('맞춤');
      applyServer(ctx, st.me);
    }
  }
  if (st.phase === 'finished') scheduleResult(ctx);
}

// ---------------------------------------------------------------------------
// S2 대기실
// ---------------------------------------------------------------------------
function showLobby(st, waiting) {
  if (!lobby) {
    const guide = createKeyGuide({ hints: false });
    const title = el('div', { class: 'lobby-class' });
    const me = el('div', { class: 'lobby-me' });
    const line = el('p', { class: 'lobby-line' });
    const count = el('p', { class: 'lobby-count' });
    const info = el('p', { class: 'lobby-info' });
    const onKey = (e) => {
      const a = keyToAction(e);
      if (a && a.type === 'digit') guide.press(a.digit);  // 대기 중에 숫자 키를 눌러 볼 수 있다
    };
    document.addEventListener('keydown', onKey);
    lobby = { title, me, line, count, info, stop: () => document.removeEventListener('keydown', onKey) };
    mount(app,
      el('section', { class: 'screen lobby' },
        el('header', { class: 'lobby-top' }, title, me),
        el('div', { class: 'lobby-mid' }, line, count, info),
        el('div', { class: 'lobby-try' }, el('p', { class: 'lobby-try-text', text: '숫자 1부터 5까지 눌러 보세요' }), guide.el),
        el('button', {
          class: 'link lobby-leave', type: 'button', text: '다른 방으로 들어가기',
          onclick: () => leaveRoom(''),
        })));
  }
  lobby.title.textContent = st.room.class_name;
  lobby.me.textContent = st.me.nickname;
  lobby.line.textContent = waiting ? '이번 판이 끝나면 함께 시작합니다' : '선생님이 시작하면 게임이 시작됩니다';
  lobby.count.textContent = `지금 ${st.room.player_count}명 입장`;
  lobby.info.textContent = `제한시간 ${fmtDuration(st.room.duration_sec)}`;
}

function dropLobby() {
  if (lobby) { lobby.stop(); lobby = null; }
}

// ---------------------------------------------------------------------------
// S3 카운트다운, S4 게임
// ---------------------------------------------------------------------------
function beginRound(st) {
  dropRound();
  dropLobby();
  const token = session.playerToken;
  const ctx = roundCtx = {
    id: st.round.id, endsAtMs: st.round.ends_at_ms,
    loading: false, resyncing: false, engine: null, board: null, queue: null,
    expected: new Map(),  // 제출 번호 → 그 제출까지 반영한 화면 값
    pending: 0, seq: 0,  // 응답을 기다리는 제출 수, 지금까지 만든 제출 수
    resultStarted: false, resultTimer: null, resyncTimer: null, retryTimer: null,
  };

  // 이미 끝난 판에 돌아왔다: 덱은 필요 없다. 결과만 보인다.
  if (st.phase === 'finished') {
    mount(app, el('section', { class: 'screen screen-center' }, el('h1', { class: 'title-end', text: '끝!' })));
    scheduleResult(ctx);
    return;
  }

  ctx.loading = true;
  ctx.board = createBoard({ title: `${st.room.class_name} · ${st.me.nickname}` });
  ctx.board.showBack(st.me.card_index);
  ctx.board.setScore(st.me.correct_count);
  const totalMs = st.round.ends_at_ms - st.round.starts_at_ms;  // 덱을 받는 동안에도 남은 시간을 보인다
  ctx.board.setTime(Math.min(totalMs, Math.max(0, st.round.ends_at_ms - serverNow(clock))), totalMs);
  if (st.phase === 'countdown') ctx.board.setOverlay('준비');
  mount(app, ctx.board.el);

  api.deck(token).then((d) => {
    if (roundCtx !== ctx || !session || session.playerToken !== token) return;
    if (d.error || d.round_id !== ctx.id) { roundCtx = null; if (loop) loop.nudge(); return; }
    ctx.loading = false;
    startEngine(ctx, st, d.deck);
  }).catch(() => {
    if (roundCtx !== ctx || !session || session.playerToken !== token) return;
    ctx.retryTimer = setTimeout(() => {
      if (roundCtx !== ctx || !session || session.playerToken !== token) return;
      roundCtx = null;  // 곧 상태를 다시 읽어 덱을 다시 받는다
      if (loop) loop.nudge();
    }, 500);
  });
}

function startEngine(ctx, st, deck) {
  const token = session.playerToken;
  ctx.queue = createSubmitQueue({
    send: (roundId, n, answer) => api.submit(token, roundId, n, answer),
    onServerState: (r, n) => onSubmitReply(ctx, r, n),
    onClosed: () => {
      if (roundCtx !== ctx) return;
      ctx.pending = 0;
      ctx.expected.clear();
      if (loop) loop.nudge();
    },
  });
  ctx.queue.reset(st.me.submit_count);
  const mid = st.phase !== 'countdown';  // 진행 중에 돌아왔다(새로 고침)
  ctx.engine = createRound({
    board: ctx.board,
    deck,
    startsAtMs: st.round.starts_at_ms,
    endsAtMs: st.round.ends_at_ms,
    now: () => serverNow(clock),
    initial: { cardIndex: st.me.card_index, correct: st.me.correct_count, submits: st.me.submit_count },
    onSubmit: (answer, ok, values) => {
      if (ctx.resyncing) return;
      ctx.seq += 1;
      ctx.pending += 1;
      const n = ctx.queue.push(ctx.id, answer);
      ctx.expected.set(n, values);
    },
    onStart: () => {
      if (mid) return;
      const late = Math.round(serverNow(clock) - st.round.starts_at_ms);
      debug.set('첫 카드', `시작 시각 +${late}ms`);
      if (options.debug) window.__cg.marks = { firstCardWallMs: performance.timeOrigin + performance.now(), lateMs: late };
    },
    onEnd: () => { if (loop) loop.nudge(); scheduleResult(ctx); },
  });
}

// 서버가 돌려준 숫자를 화면 숫자와 견준다. n 이 null 이면 다시 맞추라는 뜻이다.
function onSubmitReply(ctx, r, n) {
  if (roundCtx !== ctx) return;
  if (n === null) { resync(ctx); return; }
  ctx.pending = Math.max(0, ctx.pending - 1);
  const exp = ctx.expected.get(n);
  ctx.expected.delete(n);
  if (!exp || r.correct_count !== exp.correct || r.submit_count !== exp.submits || r.card_index !== exp.cardIndex) {
    console.warn('화면 판정과 서버 판정이 다릅니다.', { 번호: n, 서버: r, 화면: exp });
    debug.inc('어긋남');
    resync(ctx);
  }
}

// 대기열을 버리고 서버 값을 읽어 화면을 맞춘다. 이때 화면의 정답 수가 줄어들 수 있다.
function resync(ctx) {
  if (ctx.resyncing) return;
  ctx.resyncing = true;
  ctx.pending = 0;
  ctx.expected.clear();
  if (ctx.queue) ctx.queue.cancel();
  debug.inc('다시 맞춤');
  const token = session && session.playerToken;
  if (!token) return;
  const attempt = async () => {
    if (roundCtx !== ctx || !session || session.playerToken !== token) return;
    try {
      const st = await api.state(token);
      if (roundCtx !== ctx || !session || session.playerToken !== token) return;
      if (st.error || !st.round || st.round.id !== ctx.id || !st.me.in_round) {
        ctx.resyncing = false;
        if (loop) loop.nudge();
        return;
      }
      applyServer(ctx, st.me);
    } catch {
      if (roundCtx !== ctx || !session || session.playerToken !== token) return;
      ctx.resyncTimer = setTimeout(attempt, 1000);
    }
  };
  attempt();
}

function applyServer(ctx, me) {
  ctx.pending = 0;
  ctx.expected.clear();
  ctx.resyncing = false;
  if (ctx.queue) ctx.queue.reset(me.submit_count);
  if (ctx.engine) ctx.engine.sync({ cardIndex: me.card_index, correct: me.correct_count, submits: me.submit_count });
}

function dropRound() {
  if (!roundCtx) return;
  clearTimeout(roundCtx.resultTimer);
  clearTimeout(roundCtx.resyncTimer);
  clearTimeout(roundCtx.retryTimer);
  if (roundCtx.queue) roundCtx.queue.cancel();
  if (roundCtx.engine) roundCtx.engine.destroy();
  roundCtx = null;
}

// ---------------------------------------------------------------------------
// S5 결과
// ---------------------------------------------------------------------------
// "끝!"을 먼저 보이고, 서버가 마지막 제출까지 받은 뒤(약 2초) 결과를 채운다.
function scheduleResult(ctx) {
  if (ctx.resultStarted) return;
  ctx.resultStarted = true;
  const token = session && session.playerToken;
  if (!token) return;
  const ask = async () => {
    if (roundCtx !== ctx || !session || session.playerToken !== token) return;
    try {
      const r = await api.results(token);
      if (roundCtx !== ctx || !session || session.playerToken !== token) return;
      if (r.error === 'NOT_FINISHED') { ctx.resultTimer = setTimeout(ask, RESULTS_RETRY_MS); return; }
      if (r.error) { if (loop) loop.nudge(); return; }  // 그사이 새 판이 됐거나 방에서 나갔다
      showResult(ctx, r);
    } catch {
      if (roundCtx !== ctx || !session || session.playerToken !== token) return;
      ctx.resultTimer = setTimeout(ask, 1000);
    }
  };
  const wait = Math.max(0, ctx.endsAtMs + RESULTS_DELAY_MS - serverNow(clock));
  ctx.resultTimer = setTimeout(ask, wait);
}

function showResult(ctx, r) {
  if (ctx.engine) { ctx.engine.destroy(); ctx.engine = null; }
  const byRank = (rank) => (r.podium || []).filter((p) => p.rank === rank);
  const step = (rank) => {
    const people = byRank(rank);
    return el('div', { class: `podium-step rank-${rank}` + (people.length ? '' : ' empty') },
      el('div', { class: 'podium-names' },
        people.map((p) => el('div', { class: 'podium-person' },
          el('span', { class: 'podium-name', text: p.nickname }),
          el('span', { class: 'podium-score', text: String(p.correct_count) })))),
      el('div', { class: 'podium-block' }, el('span', { class: 'podium-rank', text: `${rank}등` })));
  };
  const me = r.me;
  mount(app,
    el('section', { class: 'screen screen-center result' },
      el('h1', { class: 'title-end', text: '끝!' }),
      me && el('p', { class: 'result-line', text: `정답 ${me.correct_count}개 · 정확도 ${fmtPercent(me.accuracy)}` }),
      me && el('p', { class: 'result-rank', text: `${r.player_count}명 가운데 ${me.rank}등` }),
      el('div', { class: 'podium' }, step(2), step(1), step(3)),
      el('p', { class: 'guide', text: '다음 판을 기다려 주세요' }),
      // 여러 반이 같이 쓰는 PC에서 앞 시간 방의 결과에 머물지 않게, 여기서도 다른 방으로 갈 수 있게 한다.
      el('button', { class: 'link', type: 'button', text: '다른 방으로 들어가기', onclick: () => leaveRoom('') })));
}

// ---------------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------------
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && loop) loop.nudge();  // 탭으로 돌아오면 바로 한 번 읽는다
});

function boot() {
  // 이 PC에 저장된 입장 정보가 있으면 입장 화면을 건너뛰고 바로 방으로 돌아간다.
  const saved = store.list('player.')
    .map((x) => x.value)
    .filter((v) => v && v.playerToken && v.roomId && v.code)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  if (saved.length) { enterRoom(saved[0]); return; }

  const view = showJoin('', { code: options.join, name: options.name });
  if (options.join && options.name && !view.button.disabled) view.form.requestSubmit();  // 시험용 바로 입장
}

boot();
