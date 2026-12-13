// 선생님 화면: 방 만들기(T1), 대기실(T2), 카운트다운(T3), 실시간 순위(T4), 결과와 시상대(T5).
// 실시간 채널은 쓰지 않고 cg_host_state 를 1초마다 읽는다.
import { GAME_NAME, DURATIONS, DEFAULT_DURATION, POLL, RANK_MAIN_ROWS, CLOCK_DRIFT_MS } from './config.js';
import { api, onNetwork } from './api.js';
import { syncClock, serverNow } from './clock.js';
import { startStateLoop } from './state-loop.js';
import { el, mount, store, options, errorText, fmtTime, fmtDuration, fmtPercent, confirmDialog, closeDialogs, debug } from './util.js';

const app = document.getElementById('app');
const banner = document.getElementById('net-banner');

let host = null;        // { roomId, hostToken, code, className }
let clock = null;
let loop = null;
let last = null;        // 마지막으로 읽은 상태
let view = null;        // { name, roundId, update(st), tick(nowMs), note }
let ticker = 0, raf = 0;
let syncPromise = null;
let acting = false;

document.title = `${GAME_NAME} · 선생님`;
onNetwork((ok) => { banner.hidden = ok || !host; });

// 학생이 들어올 주소(이 사이트의 첫 화면)
function studentUrl() {
  const u = new URL('index.html', location.href);
  const path = u.pathname.replace(/index\.html$/, '');
  return u.host + (path === '/' ? '' : path);
}

// ---------------------------------------------------------------------------
// T1 방 만들기
// ---------------------------------------------------------------------------
function showCreate(message = '') {
  teardown();
  banner.hidden = true;
  let duration = DEFAULT_DURATION;
  const name = el('input', {
    class: 'field', id: 'class-name', type: 'text', maxlength: '20', autocomplete: 'off',
    placeholder: '예: 3학년 2반', 'aria-label': '반 이름',
  });
  const note = el('p', { class: 'form-note', role: 'status', text: message });
  const button = el('button', { class: 'btn btn-big', type: 'submit', text: '방 만들기' });
  const choices = DURATIONS.map((sec) => el('button', {
    class: 'btn btn-choice' + (sec === duration ? ' active' : ''), type: 'button', text: fmtDuration(sec),
    onclick: () => { duration = sec; choices.forEach((b, i) => b.classList.toggle('active', DURATIONS[i] === sec)); },
  }));
  const check = () => {
    const n = [...name.value.trim()].length;
    button.disabled = !(n >= 1 && n <= 20);
  };
  name.addEventListener('input', check);

  const form = el('form', { class: 'join-form', novalidate: true },
    el('label', { class: 'form-row', for: 'class-name' }, el('span', { class: 'form-label', text: '반 이름' }), name),
    el('div', { class: 'form-row' }, el('span', { class: 'form-label', text: '제한시간' }), el('div', { class: 'choice-row' }, choices)),
    note, button);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    button.disabled = true;
    note.textContent = '';
    try {
      const r = await api.createRoom(name.value.trim(), duration);
      if (r.error) {
        note.textContent = r.error === 'NAME_INVALID' ? '반 이름은 1자에서 20자로 적어 주세요.' : errorText(r.error);
        check();
        return;
      }
      const next = { roomId: r.room_id, hostToken: r.host_token, code: r.code, className: r.class_name, savedAt: Date.now() };
      store.set(`host.${r.room_id}`, next);            // 방 열쇠는 이 브라우저에만 저장한다. 주소에는 넣지 않는다.
      history.replaceState(null, '', `${location.pathname}${location.search}#r=${r.room_id}`);
      enterRoom(next);
    } catch {
      note.textContent = errorText('NETWORK');
      check();
    }
  });

  // 이 브라우저에서 만든 방이 남아 있으면 다시 열 수 있게 보인다.
  const recent = store.list('host.')
    .map((x) => ({ roomId: x.key.slice('host.'.length), ...x.value }))
    .filter((v) => v.hostToken && v.code && Date.now() - (v.savedAt || 0) < 12 * 3600 * 1000)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .slice(0, 3);

  mount(app,
    el('section', { class: 'screen screen-center screen-join' },
      el('h1', { class: 'title', text: GAME_NAME }),
      el('p', { class: 'guide', text: '선생님 화면입니다. 반 이름을 적고 방을 만들어 주세요.' }),
      form,
      recent.length > 0 && el('div', { class: 'recent' },
        el('p', { class: 'recent-title', text: '이 브라우저에서 만든 방' }),
        recent.map((v) => el('button', {
          class: 'link', type: 'button', text: `${v.className} (코드 ${v.code}) 다시 열기`,
          onclick: () => {
            history.replaceState(null, '', `${location.pathname}${location.search}#r=${v.roomId}`);
            enterRoom(v);
          },
        }))),
      el('a', { class: 'link', href: `index.html${location.search}`, text: '학생 화면으로 가기' })));
  check();
  name.focus();
}

// ---------------------------------------------------------------------------
// 방에 들어가고 나오기
// ---------------------------------------------------------------------------
async function enterRoom(h) {
  teardown();
  host = h;
  mount(app, el('section', { class: 'screen screen-center' }, el('p', { class: 'loading', text: '방을 여는 중입니다' })));
  clock = { offset: Date.now() - performance.now(), rtt: Infinity, rough: true };
  await resyncClock();
  if (host !== h) return;
  loop = startStateLoop({
    fetchState: async () => {
      const t0 = performance.now();
      const st = await api.hostState(h.roomId, h.hostToken);
      const t1 = performance.now();
      return { st, rtt: t1 - t0, t1 };
    },
    onState: (res) => { if (host === h) onState(res); },
    intervalMs: () => (last && last.final ? POLL.hostFinalMs : POLL.hostMs),
  });
  const frame = () => { tick(); raf = requestAnimationFrame(frame); };
  raf = requestAnimationFrame(frame);
  ticker = setInterval(tick, 200);                 // 창이 가려져 화면 갱신이 멈춰도 단계는 넘어가게
}

function resyncClock() {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    try {
      clock = await syncClock(() => api.now());
      debug.set('시계', `왕복 ${Math.round(clock.rtt)}ms`);
    } catch { /* 다음 상태 읽기 때 다시 맞춘다 */ }
    finally { syncPromise = null; }
  })();
  return syncPromise;
}

function teardown() {
  closeDialogs();
  if (loop) { loop.stop(); loop = null; }
  cancelAnimationFrame(raf);
  clearInterval(ticker);
  host = null;
  last = null;
  view = null;
  acting = false;
}

function leaveRoom(message) {
  if (host) store.remove(`host.${host.roomId}`);
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  showCreate(message);
}

// ---------------------------------------------------------------------------
// 상태 읽기와 화면 고르기
// ---------------------------------------------------------------------------
function onState({ st, rtt, t1 }) {
  if (!host) return;
  if (st.error) {
    if (st.error === 'NOT_HOST' || st.error === 'ROOM_CLOSED' || st.error === 'BAD_TOKEN') {
      leaveRoom(errorText(st.error === 'BAD_TOKEN' ? 'NOT_HOST' : st.error));
    }
    return;
  }
  if (clock.rough) {
    resyncClock();
  } else if (rtt < 600) {
    const drift = st.now_ms + rtt / 2 - (t1 + clock.offset);
    if (Math.abs(drift) > CLOCK_DRIFT_MS) resyncClock();
  }
  last = st;
  banner.hidden = true;
  render();
}

// 카운트다운에서 순위 화면으로 넘어가는 것은 서버 응답을 기다리지 않고 시각으로 한다.
function wantedView(st, nowMs) {
  if (!st.round) return 'lobby';
  if (nowMs < st.round.starts_at_ms) return 'countdown';
  return st.final ? 'final' : 'live';
}

function render() {
  if (!last) return;
  const nowMs = serverNow(clock);
  const name = wantedView(last, nowMs);
  const roundId = last.round ? last.round.id : null;
  if (!view || view.name !== name || view.roundId !== roundId) {
    const make = { lobby: lobbyView, countdown: countdownView, live: liveView, final: finalView }[name];
    view = make();
    view.name = name;
    view.roundId = roundId;
    mount(app, view.root);
  }
  view.update(last);
  if (view.tick) view.tick(nowMs, last);
}

function tick() {
  if (!host || !last || !view) return;
  const nowMs = serverNow(clock);
  if (wantedView(last, nowMs) !== view.name) { render(); return; }
  if (view.tick) view.tick(nowMs, last);
}

// 서버에 무언가를 시키고, 거절되면 문구를 보인다.
async function act(fn, h = host) {
  if (!h || host !== h) return null;
  try {
    const r = await fn(h);
    if (host !== h) return null;
    if (r && r.error) { showNote(errorText(r.error)); return r; }
    if (loop) loop.nudge();
    return r;
  } catch {
    if (host === h) {
      banner.hidden = false;
      showNote(errorText('NETWORK'));
    }
    return null;
  }
}

let noteTimer = null;
function showNote(text) {
  if (!view || !view.note) return;
  view.note.textContent = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { if (view && view.note) view.note.textContent = ''; }, 5000);
}

async function doStart() {
  const h = host;
  if (!h || acting) return;
  acting = true;
  try {
    await act((cur) => api.start(cur.roomId, cur.hostToken), h);
  } finally {
    if (host === h) acting = false;
  }
}

function doDuration(sec) {
  const h = host;
  if (!h) return;
  return act((cur) => api.setDuration(cur.roomId, cur.hostToken, sec), h);
}

async function doKick(p) {
  const h = host;
  if (!h || acting) return;
  acting = true;
  try {
    if (!(await confirmDialog({ message: `${p.nickname} 학생을 내보낼까요?`, okText: '내보내기' }))) return;
    if (host !== h) return;
    await act((cur) => api.kick(cur.roomId, cur.hostToken, p.id), h);
  } finally {
    if (host === h) acting = false;
  }
}

async function doNewRound(force) {
  const h = host;
  if (!h || acting) return;
  acting = true;
  try {
    if (force && !(await confirmDialog({ message: '지금 판을 중단하고 새 판을 할까요?', okText: '중단하고 새 판' }))) return;
    if (host !== h) return;
    const r = await api.newRound(h.roomId, h.hostToken, force);
    if (host !== h) return;
    if (r.error === 'ROUND_ACTIVE') {
      if (await confirmDialog({ message: errorText('ROUND_ACTIVE'), okText: '중단하고 새 판' })) {
        if (host !== h) return;
        await act((cur) => api.newRound(cur.roomId, cur.hostToken, true), h);
      }
      return;
    }
    if (r.error) { showNote(errorText(r.error)); return; }
    if (loop) loop.nudge();
  } catch {
    if (host === h) {
      banner.hidden = false;
      showNote(errorText('NETWORK'));
    }
  } finally {
    if (host === h) acting = false;
  }
}

async function doClose() {
  const h = host;
  if (!h || acting) return;
  acting = true;
  try {
    if (!(await confirmDialog({ message: '방을 닫을까요? 학생들은 입장 화면으로 돌아갑니다.', okText: '방 닫기' }))) return;
    if (host !== h) return;
    const r = await api.closeRoom(h.roomId, h.hostToken);
    if (host !== h) return;
    if (r.error && r.error !== 'NOT_HOST') { showNote(errorText(r.error)); return; }
    leaveRoom('방을 닫았습니다.');
  } catch {
    if (host === h) {
      banner.hidden = false;
      showNote(errorText('NETWORK'));
    }
  } finally {
    if (host === h) acting = false;
  }
}

const header = (left, right) => el('header', { class: 't-top' }, left, right);

// ---------------------------------------------------------------------------
// T2 대기실
// ---------------------------------------------------------------------------
function lobbyView() {
  const title = el('div', { class: 't-class' });
  const choices = DURATIONS.map((sec) => el('button', {
    class: 'btn btn-choice', type: 'button', text: fmtDuration(sec), onclick: () => doDuration(sec),
  }));
  const code = el('div', { class: 't-code', 'aria-label': '방 코드' });
  const chips = el('div', { class: 'chips' });
  const count = el('div', { class: 't-count' });
  const start = el('button', { class: 'btn btn-big btn-start', type: 'button', text: '시작', onclick: doStart });
  const note = el('p', { class: 'form-note', role: 'status' });
  const chipOf = new Map();

  const root = el('section', { class: 'screen t-screen t-lobby' },
    header(title, el('div', { class: 't-duration' }, el('span', { class: 'lbl', text: '제한시간' }), choices)),
    el('div', { class: 't-codebox' },
      el('div', { class: 't-codeline' }, el('span', { class: 't-codelabel', text: '방 코드' }), code),
      el('div', { class: 't-urlline' }, el('span', { class: 't-codelabel', text: '접속 주소' }), el('span', { class: 't-url', text: studentUrl() }))),
    el('div', { class: 't-roster' },
      el('div', { class: 't-roster-head' },
        el('span', { class: 't-hint', text: '이름을 누르면 내보내기 · 흐린 이름은 접속이 끊긴 학생' }), count),
      chips),
    el('footer', { class: 't-bottom' },
      el('button', { class: 'btn btn-ghost', type: 'button', text: '방 닫기', onclick: doClose }),
      note, start));

  return {
    root, note,
    update(st) {
      title.textContent = st.room.class_name;
      code.textContent = st.room.code;
      choices.forEach((b, i) => b.classList.toggle('active', DURATIONS[i] === st.room.duration_sec));
      const seen = new Set();
      for (const p of st.players) {
        seen.add(p.id);
        let chip = chipOf.get(p.id);
        if (!chip) {
          chip = el('button', { class: 'chip', type: 'button', onclick: () => doKick(p) });
          chipOf.set(p.id, chip);
          chips.append(chip);
        }
        chip.textContent = p.nickname;
        chip.classList.toggle('offline', !p.online);
        chip.title = p.online ? '누르면 내보내기' : '접속이 끊긴 학생 · 누르면 내보내기';
      }
      for (const [id, chip] of chipOf) if (!seen.has(id)) { chip.remove(); chipOf.delete(id); }
      count.textContent = `${st.players.length}명`;
      chips.classList.toggle('empty', st.players.length === 0);
      chips.dataset.size = st.players.length > 36 ? 'small' : st.players.length > 20 ? 'medium' : 'large';
      start.disabled = st.players.length === 0;
    },
  };
}

// ---------------------------------------------------------------------------
// T3 카운트다운
// ---------------------------------------------------------------------------
function countdownView() {
  const title = el('div', { class: 't-class' });
  const big = el('div', { class: 't-count-big', text: '준비' });
  const note = el('p', { class: 'form-note', role: 'status' });
  const root = el('section', { class: 'screen t-screen t-countdown' },
    header(title, el('div', {})),
    el('div', { class: 't-count-wrap' }, big),
    el('footer', { class: 't-bottom' },
      el('button', { class: 'btn btn-ghost', type: 'button', text: '중단하고 새 판', onclick: () => doNewRound(true) }), note, el('span', {})));
  return {
    root, note,
    update(st) { title.textContent = `${st.room.class_name} · 코드 ${st.room.code}`; },
    tick(nowMs, st) {
      const left = st.round.starts_at_ms - nowMs;
      const text = left > 3000 ? '준비' : String(Math.max(1, Math.ceil(left / 1000)));
      if (big.textContent !== text) big.textContent = text;
      big.classList.toggle('word', text.length > 1);
    },
  };
}

// ---------------------------------------------------------------------------
// 순위 줄 목록(T4). 순위가 바뀌면 줄이 위아래로 움직인다.
// ---------------------------------------------------------------------------
function createRankList() {
  const main = el('ol', { class: 'rank-main' });
  const rest = el('ol', { class: 'rank-rest' });
  const root = el('div', { class: 'rank' }, main, rest);
  const rows = new Map();
  let order = '';

  function update(players) {
    const list = players.filter((p) => p.in_round);
    const max = Math.max(1, ...list.map((p) => p.correct_count));
    const before = new Map();
    for (const [id, r] of rows) before.set(id, r.el.getBoundingClientRect());

    const seen = new Set();
    list.forEach((p) => {
      seen.add(p.id);
      let r = rows.get(p.id);
      if (!r) {
        const rank = el('span', { class: 'rank-no' });
        const name = el('span', { class: 'rank-name' });
        const bar = el('span', { class: 'rank-bar' });
        const num = el('span', { class: 'rank-num' });
        r = { el: el('li', { class: 'rank-row' }, rank, name, el('span', { class: 'rank-track' }, bar), num), rank, name, bar, num };
        rows.set(p.id, r);
      }
      r.rank.textContent = String(p.rank);
      r.name.textContent = p.nickname;
      r.num.textContent = String(p.correct_count);
      r.bar.style.width = `${(p.correct_count / max) * 100}%`;
      r.el.classList.toggle('offline', !p.online);
    });
    for (const [id, r] of rows) if (!seen.has(id)) { r.el.remove(); rows.delete(id); }

    // 순서가 바뀌었을 때만 줄을 다시 놓는다.
    const nextOrder = list.map((p) => p.id).join(',');
    if (nextOrder !== order) {
      order = nextOrder;
      list.forEach((p, i) => (i < RANK_MAIN_ROWS ? main : rest).append(rows.get(p.id).el));
      const restCount = Math.max(0, list.length - RANK_MAIN_ROWS);
      root.dataset.rest = restCount === 0 ? 'none' : restCount > 24 ? 'two' : 'one';
      const restRows = Math.max(RANK_MAIN_ROWS, restCount > 24 ? Math.ceil(restCount / 2) : restCount);
      rest.style.gridTemplateRows = `repeat(${restRows}, minmax(0, 1fr))`;
      for (const [id, r] of rows) {
        const a = before.get(id);
        if (!a) continue;
        const b = r.el.getBoundingClientRect();
        const dx = a.left - b.left, dy = a.top - b.top;
        if ((dx || dy) && r.el.animate) {
          r.el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 350, easing: 'ease' });
        }
      }
    }
    return list;
  }
  return { root, update };
}

// ---------------------------------------------------------------------------
// T4 실시간 순위
// ---------------------------------------------------------------------------
function liveView() {
  const title = el('div', { class: 't-class' });
  const time = el('span', { class: 'time-num' });
  const rank = createRankList();
  const online = el('div', { class: 't-online' });
  const note = el('p', { class: 'form-note', role: 'status' });
  const root = el('section', { class: 'screen t-screen t-live' },
    header(title, el('div', { class: 'board-time' }, el('span', { class: 'lbl', text: '남은 시간' }), time)),
    rank.root,
    el('footer', { class: 't-bottom' },
      el('button', { class: 'btn btn-ghost', type: 'button', text: '중단하고 새 판', onclick: () => doNewRound(true) }), note, online));
  return {
    root, note,
    update(st) {
      title.textContent = `${st.room.class_name} · 코드 ${st.room.code}`;
      const list = rank.update(st.players);
      const waiting = st.players.length - list.length;
      online.textContent = `접속 ${st.players.filter((p) => p.online).length} / ${st.players.length}` + (waiting > 0 ? ` · 다음 판 대기 ${waiting}명` : '');
    },
    tick(nowMs, st) {
      const left = st.round.ends_at_ms - nowMs;
      time.textContent = fmtTime(left);
      time.classList.toggle('danger', left <= 10000 && left > 0);
    },
  };
}

// ---------------------------------------------------------------------------
// T5 결과와 시상대
// ---------------------------------------------------------------------------
function finalView() {
  const title = el('div', { class: 't-class' });
  const roundNo = el('div', { class: 't-roundno' });
  const podium = el('div', { class: 'podium podium-teacher' });
  const table = el('div', { class: 'final-table' });
  const note = el('p', { class: 'form-note', role: 'status' });
  const root = el('section', { class: 'screen t-screen t-final' },
    header(title, roundNo),
    el('div', { class: 't-final-body' }, podium, table),
    el('footer', { class: 't-bottom' },
      el('button', { class: 'btn btn-ghost', type: 'button', text: '방 닫기', onclick: doClose }),
      note,
      el('button', { class: 'btn btn-big', type: 'button', text: '새 판', onclick: () => doNewRound(false) })));
  let drawn = '';
  return {
    root, note,
    update(st) {
      title.textContent = `${st.room.class_name} · 코드 ${st.room.code}`;
      roundNo.textContent = `${st.round.no}번째 판 결과`;
      const list = st.players.filter((p) => p.in_round);
      const key = JSON.stringify(list.map((p) => [p.id, p.rank, p.nickname, p.correct_count, p.submit_count]));
      if (key === drawn) return;                    // 최종 순위는 바뀌지 않는다. 같으면 다시 그리지 않는다.
      drawn = key;
      const step = (rank) => {
        const people = list.filter((p) => p.rank === rank).slice(0, 6);
        return el('div', { class: `podium-step rank-${rank}` + (people.length ? '' : ' empty') },
          el('div', { class: 'podium-names' },
            people.map((p) => el('div', { class: 'podium-person' },
              el('span', { class: 'podium-name', text: p.nickname }),
              el('span', { class: 'podium-score', text: String(p.correct_count) })))),
          el('div', { class: 'podium-block' }, el('span', { class: 'podium-rank', text: `${rank}등` })));
      };
      mount(podium, step(2), step(1), step(3));
      // 학생 수에 따라 표를 1~3단으로 나눈다. 단마다 머리글을 둔다.
      const cols = list.length > 30 ? 3 : list.length > 14 ? 2 : 1;
      const perCol = Math.max(10, Math.ceil(list.length / cols));
      const columns = [];
      for (let c = 0; c < cols; c++) {
        const part = list.slice(c * perCol, (c + 1) * perCol);
        if (c > 0 && part.length === 0) break;
        const col = el('div', { class: 'final-col' },
          el('div', { class: 'final-head' },
            el('span', { class: 'final-rank', text: '순위' }), el('span', { class: 'final-name', text: '이름' }),
            el('span', { class: 'final-num', text: '정답 수' }), el('span', { class: 'final-acc', text: '정확도' })),
          part.map((p) => el('div', { class: 'final-row' + (p.rank <= 3 ? ' top' : '') },
            el('span', { class: 'final-rank', text: String(p.rank) }),
            el('span', { class: 'final-name', text: p.nickname }),
            el('span', { class: 'final-num', text: String(p.correct_count) }),
            el('span', { class: 'final-acc', text: fmtPercent(p.accuracy) }))));
        col.style.gridTemplateRows = `auto repeat(${perCol}, minmax(0, 1fr))`;
        columns.push(col);
      }
      mount(table, columns);
      table.dataset.size = cols === 3 ? 'small' : cols === 2 ? 'medium' : 'large';
    },
  };
}

// ---------------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------------
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && loop) loop.nudge();
});

function boot() {
  const m = /[#&]r=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(location.hash);
  if (m) {
    const saved = store.get(`host.${m[1]}`);
    if (saved && saved.hostToken) { enterRoom({ ...saved, roomId: m[1] }); return; }
    showCreate(errorText('NOT_HOST'));
    return;
  }
  showCreate();
}

if (options.debug) { window.__cg = window.__cg || {}; window.__cg.state = () => last; }
boot();
