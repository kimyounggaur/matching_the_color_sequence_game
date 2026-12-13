// 화면 없이 돌리는 단위 시험. 실행: node tests/unit.test.mjs
// 키 처리, 시계 맞추기, 제출 대기열, 카드 그리기, 상태 읽기 고리, 덱 만들기, 한 판의 진행 규칙을 확인한다.
import assert from 'node:assert/strict';
import { keyToAction, reduceInput } from '../js/input.js';
import { syncClock, serverNow } from '../js/clock.js';
import { createSubmitQueue } from '../js/submit-queue.js';
import { renderCard, pickLayout, drawCard, drawBack, orientationOf, COLORS, THEMES } from '../js/card.js';
import { blocksTheme } from '../js/themes/blocks.js';
import { startStateLoop, throttle } from '../js/state-loop.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const section = (name) => { passed += 1; console.log(`ok ${passed} - ${name}`); };

// ---------------------------------------------------------------- 키 입력
assert.deepEqual(keyToAction({ key: '3', code: 'Digit3' }), { type: 'digit', digit: '3' });
assert.deepEqual(keyToAction({ key: '3', code: 'Numpad3' }), { type: 'digit', digit: '3' });        // 숫자 패드
assert.deepEqual(keyToAction({ key: 'End', code: 'Numpad1' }), { type: 'digit', digit: '1' });      // Num Lock 꺼짐
assert.deepEqual(keyToAction({ key: '#', code: 'Digit3', shiftKey: true }), { type: 'digit', digit: '3' });
assert.equal(keyToAction({ key: '6', code: 'Digit6' }), null);
assert.equal(keyToAction({ key: '0', code: 'Digit0' }), null);
assert.equal(keyToAction({ key: '1', code: 'Digit1', repeat: true }), null);                         // 꾹 누름
assert.equal(keyToAction({ key: '1', code: 'Digit1', ctrlKey: true }), null);                        // 단축키
assert.equal(keyToAction({ key: 'F5', code: 'F5' }), null);
assert.equal(keyToAction({ key: 'ㅂ', code: 'KeyQ' }), null);                                         // 한글 입력 상태의 글자 키
assert.deepEqual(keyToAction({ key: 'Enter', code: 'NumpadEnter' }), { type: 'submit' });
assert.deepEqual(keyToAction({ key: 'Backspace', code: 'Backspace' }), { type: 'back' });
assert.deepEqual(keyToAction({ key: 'Escape', code: 'Escape' }), { type: 'clear' });
let s = '';
for (const k of ['3', '1', '3', '4', '5', '2', '2']) s = reduceInput(s, { type: 'digit', digit: k });
assert.equal(s, '31452');                       // 같은 색 두 번과 여섯 번째 입력은 무시
assert.equal(reduceInput(s, { type: 'back' }), '3145');
assert.equal(reduceInput(s, { type: 'clear' }), '');
assert.equal(reduceInput('', { type: 'back' }), '');
section('키 입력: 윗줄 숫자, 숫자 패드, 같은 색 무시, 지우기');

// ---------------------------------------------------------------- 시계
{
  // 서버가 내 시계보다 100000ms 앞서고 왕복 20~60ms인 상황
  const trueOffset = 100000; let call = 0;
  const clock = await syncClock(async () => {
    const d = [30, 10, 25, 15, 20][call++];
    await sleep(d); const v = performance.now() + trueOffset; await sleep(d); return v;
  });
  assert.ok(Math.abs(clock.offset - trueOffset) < 8, 'offset error ' + (clock.offset - trueOffset));
  assert.ok(Math.abs(serverNow(clock) - (performance.now() + trueOffset)) < 8);

  // 5회 중 2회 실패해도 성공 샘플의 최소 RTT로 맞춘다
  let partialCall = 0;
  const partialClock = await syncClock(async () => {
    const idx = partialCall++;
    if (idx === 0 || idx === 3) throw new Error('transient');
    const d = [0, 25, 10, 0, 20][idx];
    await sleep(d); const v = performance.now() + trueOffset; await sleep(d); return v;
  });
  assert.ok(Math.abs(partialClock.offset - trueOffset) < 8, 'partial offset error ' + (partialClock.offset - trueOffset));

  // 5회 모두 실패하면 예외를 던진다
  await assert.rejects(() => syncClock(async () => { throw new Error('all down'); }), /all down/);
  section('시계 맞추기: 오차 8ms 미만, 일부 실패 허용, 전체 실패 예외');
}

// ---------------------------------------------------------------- 제출 대기열
{
  const sent = []; let failOnce = true; const states = [];
  const q = createSubmitQueue({
    retryDelayMs: 5,
    send: async (roundId, n) => {
      sent.push(n);
      if (n === 2 && failOnce) { failOnce = false; throw new Error('network'); }
      await sleep(n === 1 ? 20 : 1);
      return { result: 'correct', submit_count: n };
    },
    onServerState: (r, n) => states.push([n, r && r.result]),
    onClosed: () => states.push('closed'),
  });
  q.reset(0);
  assert.equal(q.push('r', '12345'), 1); assert.equal(q.push('r', '12354'), 2); assert.equal(q.push('r', '12435'), 3);
  await q.idle();
  assert.deepEqual(sent, [1, 2, 2, 3]);                 // 실패한 2번을 같은 번호로 다시 보낸다
  assert.deepEqual(states, [[1, 'correct'], [2, 'correct'], [3, 'correct']]);
}
{
  const states = []; const sent = [];
  const q = createSubmitQueue({
    retryDelayMs: 1,
    send: async (roundId, n) => { sent.push(n); return n === 2 ? { result: 'gap', submit_count: 0 } : { result: 'wrong' }; },
    onServerState: (r, n) => states.push([n, r && r.result]),
    onClosed: () => states.push('closed'),
  });
  q.reset(0); q.push('r', 'a'); q.push('r', 'b'); q.push('r', 'c');
  await q.idle();
  assert.deepEqual(sent, [1, 2]);                       // gap 뒤의 3번은 버려진다
  assert.deepEqual(states, [[1, 'wrong'], [null, 'gap']]);
}
{
  const states = [];
  const q = createSubmitQueue({
    retryDelayMs: 1, send: async () => ({ result: 'closed' }),
    onServerState: () => states.push('s'), onClosed: () => states.push('closed'),
  });
  q.reset(3); assert.equal(q.push('r', 'a'), 4); q.push('r', 'b'); await q.idle();
  assert.deepEqual(states, ['closed']);
}
{
  // 다섯 번 모두 실패하면 다시 맞추라는 신호(n = null)를 낸다
  const states = []; let tries = 0;
  const q = createSubmitQueue({
    retryDelayMs: 1, send: async () => { tries += 1; throw new Error('down'); },
    onServerState: (r, n) => states.push([n, r]), onClosed: () => states.push('closed'),
  });
  q.reset(0); q.push('r', 'a'); await q.idle();
  assert.equal(tries, 5);
  assert.deepEqual(states, [[null, null]]);
}
{
  // cancel() 하면 재시도와 후속 대기열, resync(null) 신호 모두 중단된다
  const states = []; let tries = 0; let onTry1;
  const tried1 = new Promise((r) => { onTry1 = r; });
  const q = createSubmitQueue({
    retryDelayMs: 50,
    send: async () => { tries += 1; onTry1(); throw new Error('down'); },
    onServerState: (r, n) => states.push([n, r]),
    onClosed: () => states.push('closed'),
  });
  q.reset(0); q.push('r', '12345'); q.push('r', '12354');
  await tried1;
  q.cancel();
  await sleep(90);
  assert.equal(tries, 1);
  assert.deepEqual(states, []);
}
{
  // 5번째 실패 직전 cancel() 시 resync(null) 을 부르지 않는다
  const states = []; let tries = 0; let fail5; let onTry5;
  const tried5 = new Promise((r) => { onTry5 = r; });
  const q = createSubmitQueue({
    retryDelayMs: 1,
    send: () => {
      tries += 1;
      if (tries < 5) return Promise.reject(new Error('down'));
      return new Promise((_, reject) => {
        fail5 = () => reject(new Error('down5'));
        onTry5();
      });
    },
    onServerState: (r, n) => states.push([n, r]),
    onClosed: () => states.push('closed'),
  });
  q.reset(0); q.push('r', '12345');
  const p = q.idle();
  await tried5;
  assert.equal(tries, 5);
  q.cancel();
  fail5();
  await p;
  assert.deepEqual(states, []);
}
for (const kind of ['not_started', 'invalid']) {
  const states = []; const sent = [];
  const q = createSubmitQueue({
    retryDelayMs: 1,
    send: async (roundId, n) => { sent.push(n); return { result: kind }; },
    onServerState: (r, n) => states.push([n, r && r.result]),
    onClosed: () => states.push('closed'),
  });
  q.reset(0); q.push('r', '12345'); q.push('r', '12354');
  await q.idle();
  assert.deepEqual(sent, [1]);
  assert.deepEqual(states, [[null, kind]]);
}
section('제출 대기열: 순서, 같은 번호 재전송, gap/not_started/invalid, closed, 다섯 번 실패, cancel');

// ---------------------------------------------------------------- 카드
{
  const svgV = renderCard(blocksTheme, '31452', 0), svgH = renderCard(blocksTheme, '31452', 1);
  assert.equal(pickLayout(blocksTheme, 0).orientation, 'vertical');
  assert.equal(pickLayout(blocksTheme, 1).orientation, 'horizontal');
  assert.equal((svgV.match(/<rect/g) || []).length, 5);
  assert.ok(svgV.indexOf('#2F7DE1') < svgV.indexOf('#E5352B') && svgV.indexOf('#E5352B') < svgV.indexOf('#1F1F1F'));
  assert.ok(svgH.includes('viewBox="0 0 420 300"'));
  assert.ok(svgV.includes('aria-label="색 순서: 파랑, 빨강, 검정, 노랑, 초록"'));

  // 화면에 쓰는 테마: 세로와 가로가 번갈아 나오고, 칸은 읽는 순서대로 색이 들어간다
  assert.equal(THEMES.length, 2);
  assert.ok(!THEMES.includes(blocksTheme), '임시 테마는 화면에 쓰지 않는다');
  assert.deepEqual([0, 1, 2, 3].map(orientationOf), ['vertical', 'horizontal', 'vertical', 'horizontal']);
  const hexes = Object.values(COLORS).map((c) => c.hex);
  for (const [index, answer] of [[0, '31452'], [1, '31452'], [6, '54321'], [7, '12345']]) {
    const svg = drawCard(answer, index);
    const order = [...answer].map((d) => svg.indexOf(COLORS[d].hex));
    assert.ok(order.every((p) => p >= 0), '다섯 색이 모두 있다');
    assert.deepEqual([...order].sort((a, b) => a - b), order, '읽는 순서대로 그린다');
    for (const hex of hexes) assert.equal(svg.split(hex).length - 1, 1, '한 색은 한 칸에만');
    assert.ok(drawBack(index).includes(orientationOf(index) === 'vertical' ? '0 0 300 420' : '0 0 420 300'));
  }
  // 색과 무관한 그림(배경, 날개, 눈)은 다섯 색을 쓰지 않는다
  for (const theme of THEMES) {
    const bg = theme.background(theme.layouts[0]);
    for (const hex of hexes) assert.ok(!bg.includes(hex), `${theme.id} 배경에 ${hex} 가 없다`);
  }
  section('카드: 방향 번갈아, 읽는 순서, 다섯 색은 칸에만');
}

// ---------------------------------------------------------------- 상태 읽기 고리
{
  let n = 0; const seen = [];
  const loop = startStateLoop({ fetchState: async () => { await sleep(5); return ++n; }, onState: (v) => seen.push(v), intervalMs: () => 40 });
  await sleep(20); loop.nudge(); loop.nudge(); await sleep(20);
  const afterNudge = seen.length; await sleep(60); loop.stop(); const atStop = seen.length; await sleep(80);
  assert.ok(afterNudge >= 2, 'nudge fetched again');
  assert.ok(atStop > afterNudge, 'interval keeps going');
  assert.equal(seen.length, atStop, 'stopped');

  let calls = 0;
  const t = throttle(() => { calls += 1; }, 50);
  t(); t(); t();
  assert.equal(calls, 1);                 // 바로 한 번
  await sleep(80);
  assert.equal(calls, 2);                 // 묶인 나머지는 간격 뒤에 한 번

  // fetchState 진행 중 stop() 시 onState 미호출 및 재호출 없음
  let fetches = 0, onStates = 0, resolveFetch;
  const loop2 = startStateLoop({
    fetchState: () => { fetches += 1; return new Promise((r) => { resolveFetch = r; }); },
    onState: () => { onStates += 1; },
    intervalMs: () => 20,
  });
  assert.equal(fetches, 1);
  loop2.stop();
  resolveFetch({ ok: true });
  await sleep(40);
  assert.equal(onStates, 0);
  assert.equal(fetches, 1);

  // onState 내부에서 stop() 시 intervalMs() 미호출
  let intervalCalls = 0, loop3;
  loop3 = startStateLoop({
    fetchState: async () => 1,
    onState: () => { loop3.stop(); },
    intervalMs: () => { intervalCalls += 1; return 10; },
  });
  await sleep(30);
  assert.equal(intervalCalls, 0);

  // throttle.cancel() 시 보류된 trailing 호출 취소
  let tCalls = 0;
  const t2 = throttle(() => { tCalls += 1; }, 40);
  t2(); t2();
  assert.equal(tCalls, 1);
  t2.cancel();
  await sleep(60);
  assert.equal(tCalls, 1);
  section('상태 읽기 고리: 주기, 알림으로 앞당기기, 알림 묶기, 중지 레이스, cancel');
}

// ---------------------------------------------------------------- 덱 만들기, 한 판의 진행(브라우저 흉내)
{
  const handlers = [];
  globalThis.location = { search: '' };
  globalThis.document = {
    addEventListener: (type, fn) => { if (type === 'keydown') handlers.push(fn); },
    removeEventListener: (type, fn) => { const i = handlers.indexOf(fn); if (i >= 0) handlers.splice(i, 1); },
  };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  const { makeDeck, allCards } = await import('../js/practice.js');
  const { createRound } = await import('../js/game.js');

  assert.equal(new Set(allCards()).size, 120);
  const deck = makeDeck(600);
  assert.equal(deck.length, 600);
  assert.equal(new Set(deck.slice(0, 120)).size, 120);                    // 첫 120장은 모두 다르다
  for (let i = 1; i < deck.length; i++) assert.notEqual(deck[i], deck[i - 1]);
  for (const c of deck) assert.equal([...c].sort().join(''), '12345');
  assert.equal(makeDeck(120).length, 120);
  section('덱: 120장 모두 다름, 이어 붙여도 같은 카드가 연달아 나오지 않음');

  const log = [];
  const board = new Proxy({}, { get: (t, name) => (...args) => { log.push([name, ...args]); } });
  const press = (key, code = '') => {
    let prevented = false;
    for (const fn of [...handlers]) fn({ key, code, preventDefault() { prevented = true; } });
    return prevented;
  };
  const count = (name) => log.filter((x) => x[0] === name).length;
  const lastOf = (name) => log.filter((x) => x[0] === name).pop();
  const submits = [];
  const events = [];
  const t0 = performance.now();
  const round = createRound({
    board, deck: ['31452', '12345', '54321'],
    startsAtMs: t0 + 250, endsAtMs: t0 + 2250,
    now: () => performance.now(),
    onSubmit: (answer, ok, v) => submits.push([answer, ok, { ...v }]),
    onStart: () => events.push('start'), onEnd: () => events.push('end'),
  });

  // 카운트다운: 카드 뒷면, 입력 잠김
  assert.equal(round.phase, 'countdown');
  assert.equal(count('showBack'), 1);
  press('3', 'Digit3'); press('Enter', 'Enter');
  assert.equal(count('setInput'), 1);                  // 카운트다운에 들어갈 때 비운 한 번뿐
  assert.equal(submits.length, 0);
  assert.equal(count('pressCup'), 1);                  // 눌림 표시는 잠겨 있어도 보인다
  await sleep(480);

  // 진행 중
  assert.equal(round.phase, 'running');
  assert.deepEqual(events, ['start']);
  assert.deepEqual(lastOf('showCard'), ['showCard', '31452', 0]);
  press('3', 'Digit3'); press('1', 'Numpad1'); press('3', 'Digit3');     // 같은 색 두 번째는 무시
  assert.deepEqual(lastOf('setInput'), ['setInput', '31']);
  assert.ok(press('Enter', 'Enter'));                                     // 다섯 칸이 안 찼다: 제출로 세지 않는다
  assert.equal(submits.length, 0);
  assert.equal(count('nudgeInput'), 1);
  assert.equal(press('a', 'KeyA'), false);                                // 상관없는 키는 건드리지 않는다
  press('Backspace', 'Backspace');
  assert.deepEqual(lastOf('setInput'), ['setInput', '3']);
  press('Escape', 'Escape');
  assert.deepEqual(lastOf('setInput'), ['setInput', '']);

  // 오답: 같은 카드, 0.5초 잠금
  for (const k of ['1', '2', '3', '4', '5']) press(k, `Digit${k}`);
  press('Enter', 'Enter');
  assert.deepEqual(submits[0], ['12345', false, { cardIndex: 0, correct: 0, submits: 1 }]);
  assert.equal(count('shakeWrong'), 1);
  press('3', 'Digit3'); press('Enter', 'Enter');                          // 잠긴 동안은 무시
  assert.equal(submits.length, 1);
  await sleep(560);
  assert.deepEqual(lastOf('setInput'), ['setInput', '']);
  assert.deepEqual(lastOf('showCard'), ['showCard', '31452', 0]);         // 카드는 그대로

  // 정답: 정답 수가 오르고 0.15초 뒤 다음 카드
  const tCorrect = performance.now();
  for (const k of ['3', '1', '4', '5', '2']) press(k, `Digit${k}`);
  press('Enter', 'NumpadEnter');
  assert.deepEqual(submits[1], ['31452', true, { cardIndex: 1, correct: 1, submits: 2 }]);
  assert.deepEqual(lastOf('setScore'), ['setScore', 1]);
  assert.equal(count('flashCorrect'), 1);
  await sleep(190);
  assert.deepEqual(lastOf('showCard'), ['showCard', '12345', 1]);
  assert.ok(performance.now() - tCorrect < 260, '다음 카드는 0.2초 안팎에 보인다');

  // 정답 직후에도 바로 다음 답을 칠 수 있다
  for (const k of ['1', '2', '3', '4', '5']) press(k, `Digit${k}`);
  press('Enter', 'Enter');
  assert.deepEqual(submits[2], ['12345', true, { cardIndex: 2, correct: 2, submits: 3 }]);

  // 서버 값으로 맞추기
  round.sync({ cardIndex: 1, correct: 1, submits: 2 });
  assert.deepEqual(round.values, { cardIndex: 1, correct: 1, submits: 2 });
  assert.deepEqual(lastOf('showCard'), ['showCard', '12345', 1]);

  // 끝난 뒤: 키 잠김
  await sleep(Math.max(0, t0 + 2250 + 260 - performance.now()));
  assert.equal(round.phase, 'ended');
  assert.deepEqual(events, ['start', 'end']);
  assert.deepEqual(lastOf('setOverlay'), ['setOverlay', '끝!']);
  const before = submits.length;
  for (const k of ['1', '2', '3', '4', '5']) press(k, `Digit${k}`);
  press('Enter', 'Enter');
  assert.equal(submits.length, before);
  round.destroy();
  assert.equal(handlers.length, 0);
  section('한 판의 진행: 카운트다운 잠금, 덜 찬 Enter, 오답 잠금, 정답 뒤 다음 카드, 끝난 뒤 잠금');

  // 오답 잠금 타이머 지연 및 sync() 시 잠금/타이머 해제
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const delayed = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 500) {
      const entry = { cancelled: false, run: () => { if (!entry.cancelled) fn(...args); } };
      delayed.push(entry);
      return entry;
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = (id) => {
    if (id && typeof id.cancelled === 'boolean') { id.cancelled = true; return; }
    return origClearTimeout(id);
  };
  try {
    log.length = 0;
    submits.length = 0;
    const now0 = performance.now();
    const r2 = createRound({
      board, deck: ['31452', '12345'],
      startsAtMs: now0 - 10, endsAtMs: now0 + 5000,
      now: () => performance.now(),
      onSubmit: (answer, ok, v) => submits.push([answer, ok, { ...v }]),
    });
    for (const k of ['1', '2', '3', '4', '5']) press(k, `Digit${k}`);
    press('Enter', 'Enter');
    assert.equal(submits.length, 1);
    assert.equal(delayed.length, 1);
    // 500ms가 넘어도 clearTimer 실행 전까지는 입력/Enter가 무시된다
    await new Promise((r) => origSetTimeout(r, 530));
    press('3', 'Digit3');
    press('Enter', 'Enter');
    assert.equal(submits.length, 1);
    // clearTimer 콜백이 실행되면 비로소 잠금이 풀리고 입력이 비워진다
    delayed[0].run();
    assert.deepEqual(lastOf('setInput'), ['setInput', '']);
    for (const k of ['3', '1', '4', '5', '2']) press(k, `Digit${k}`);
    press('Enter', 'Enter');
    assert.equal(submits.length, 2);
    assert.equal(submits[1][1], true);

    // 오답 잠금 중 sync() 하면 잠금이 즉시 풀리고 이전 clearTimer 는 취소된다
    for (const k of ['5', '4', '3', '2', '1']) press(k, `Digit${k}`);
    press('Enter', 'Enter');
    assert.equal(submits.length, 3);
    assert.equal(delayed.length, 2);
    r2.sync({ cardIndex: 1, correct: 1, submits: 3 });
    assert.equal(delayed[1].cancelled, true);
    press('1', 'Digit1');
    assert.deepEqual(lastOf('setInput'), ['setInput', '1']);
    delayed[1].run(); // 취소됐으므로 새로 친 '1' 을 지우지 않는다
    assert.deepEqual(lastOf('setInput'), ['setInput', '1']);
    for (const k of ['2', '3', '4', '5']) press(k, `Digit${k}`);
    press('Enter', 'Enter');
    assert.equal(submits.length, 4);
    assert.equal(submits[3][1], true);
    r2.destroy();
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
  section('한 판의 진행: 오답 타이머 지연 잠금 유지 및 sync() 잠금·타이머 해제');

  // util.js 오류 문구 및 confirmDialog / closeDialogs
  const { ERROR_TEXT, confirmDialog, closeDialogs } = await import('../js/util.js');
  for (const code of ['NOT_IN_LOBBY', 'PLAYER_NOT_FOUND', 'DURATION_INVALID']) {
    assert.equal(typeof ERROR_TEXT[code], 'string');
    assert.ok(ERROR_TEXT[code].length > 0, `${code} 문구 존재`);
  }
  const origDoc = globalThis.document;
  const docHandlers = [];
  const bodyChildren = [];
  const makeNode = (tag) => ({
    tag, nodeType: 1, children: [], attrs: {}, listeners: {}, dataset: {},
    className: '', textContent: '', focused: false,
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...items) { this.children.push(...items); },
    focus() { this.focused = true; },
    remove() { const i = bodyChildren.indexOf(this); if (i >= 0) bodyChildren.splice(i, 1); },
  });
  globalThis.document = {
    createElement: makeNode,
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    body: { append(...items) { bodyChildren.push(...items); } },
    addEventListener(type, fn, cap) { docHandlers.push({ type, fn, cap }); },
    removeEventListener(type, fn, cap) {
      const i = docHandlers.findIndex((h) => h.type === type && h.fn === fn && h.cap === cap);
      if (i >= 0) docHandlers.splice(i, 1);
    },
  };
  try {
    const p1 = confirmDialog({ message: '방 닫을까요?' });
    const p2 = confirmDialog({ message: '내보낼까요?' });
    assert.equal(bodyChildren.length, 2);
    assert.equal(docHandlers.length, 2);
    closeDialogs();
    closeDialogs(); // 중복 호출해도 안전
    assert.deepEqual(await Promise.all([p1, p2]), [false, false]);
    assert.equal(bodyChildren.length, 0);
    assert.equal(docHandlers.length, 0);
  } finally {
    globalThis.document = origDoc;
  }
  section('util: 누락 오류 문구 및 closeDialogs() 모달 정리');
}

console.log(`\n모든 단위 시험 통과 (${passed}묶음)`);
