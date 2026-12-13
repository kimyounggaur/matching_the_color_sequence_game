// 한 판의 진행: 덱, 카드 번호, 화면 판정, 타이머.
// 시각은 밖에서 받은 now()로만 잰다. 반 게임에서는 서버 시각, 혼자 연습에서는 이 PC의 시각이다.
import { keyToAction, reduceInput } from './input.js';
import { CORRECT_FLASH_MS, WRONG_LOCK_MS } from './config.js';

export function createRound({
  board,              // board.js 의 판
  deck,               // 정답 문자열의 배열
  startsAtMs, endsAtMs,
  now,                // 지금 시각(ms)을 돌려주는 함수. startsAtMs, endsAtMs 와 같은 기준
  initial = {},       // { cardIndex, correct, submits } 복귀할 때 서버가 기억하는 값
  onSubmit = () => {},    // (answer, ok, { cardIndex, correct, submits }) 제출할 때마다
  onStart = () => {},     // 첫 카드가 보인 순간
  onEnd = () => {},       // 끝 시각이 된 순간
}) {
  let cardIndex = initial.cardIndex || 0;
  let correct = initial.correct || 0;
  let submits = initial.submits || 0;
  let input = '';
  let phase = null;               // 'countdown' | 'running' | 'ended'
  let locked = false;             // 오답 뒤 입력 잠금 여부
  let swapTimer = null, clearTimer = null, raf = 0, interval = 0, destroyed = false;
  const total = endsAtMs - startsAtMs;

  const currentAnswer = () => deck[cardIndex % deck.length];
  const showCard = () => board.showCard(currentAnswer(), cardIndex);

  function onKey(e) {
    const action = keyToAction(e);
    if (!action) return;
    e.preventDefault();
    if (action.type === 'digit') board.pressCup(action.digit);
    if (phase !== 'running' || locked) return;   // 카운트다운, 오답 흔들림, 종료 뒤
    if (action.type === 'submit') {
      if (input.length === 5) submit();        // 다섯 칸이 찼을 때만 제출
      else board.nudgeInput();                 // 덜 찼으면 살짝 흔들기만
      return;
    }
    input = reduceInput(input, action);
    board.setInput(input);
  }

  function submit() {
    const answer = input;
    const ok = answer === currentAnswer();
    submits += 1;
    if (ok) {
      correct += 1;
      cardIndex += 1;
      input = '';
      board.setInput('');
      board.setScore(correct);
      board.flashCorrect(CORRECT_FLASH_MS);
      clearTimeout(swapTimer);
      swapTimer = setTimeout(() => { if (!destroyed && phase === 'running') showCard(); }, CORRECT_FLASH_MS);
    } else {
      locked = true;
      board.shakeWrong(WRONG_LOCK_MS);
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        clearTimer = null;
        if (destroyed) return;
        locked = false;
        input = '';
        board.setInput('');
      }, WRONG_LOCK_MS);
    }
    onSubmit(answer, ok, { cardIndex, correct, submits });
  }

  function enter(next) {
    phase = next;
    if (next === 'countdown') {
      clearTimeout(swapTimer);
      clearTimeout(clearTimer);
      locked = false;
      board.showBack(cardIndex);
      board.setInput('');
      board.setScore(correct);
      board.setTime(total, total);
    } else if (next === 'running') {
      board.setOverlay(null);
      showCard();
      board.setInput(input);
      board.setScore(correct);
      onStart();
    } else {
      clearTimeout(swapTimer);
      clearTimeout(clearTimer);
      locked = false;
      input = '';
      board.setInput('');
      board.setTime(0, total);
      board.setOverlay('끝!');
      onEnd();
    }
  }

  // 화면 갱신. 단계는 저장해 두지 않고 매번 시각으로 계산한다(탭이 뒤로 갔다 와도 맞는다).
  function tick() {
    if (destroyed) return;
    const t = now();
    const next = t < startsAtMs ? 'countdown' : t < endsAtMs ? 'running' : 'ended';
    if (next !== phase) enter(next);
    if (phase === 'countdown') {
      const left = startsAtMs - t;
      board.setOverlay(left > 3000 ? '준비' : String(Math.max(1, Math.ceil(left / 1000))));
    } else if (phase === 'running') {
      board.setTime(endsAtMs - t, total);
    }
  }
  function frame() {
    if (destroyed) return;
    tick();
    raf = requestAnimationFrame(frame);
  }

  document.addEventListener('keydown', onKey);
  tick();
  raf = requestAnimationFrame(frame);
  interval = setInterval(tick, 200);           // 탭이 가려져 화면 갱신이 멈춰도 단계는 넘어가게

  return {
    get phase() { return phase; },
    get values() { return { cardIndex, correct, submits }; },
    // 서버 값으로 화면을 맞춘다(복귀, 어긋남 발견)
    sync(v) {
      cardIndex = v.cardIndex; correct = v.correct; submits = v.submits;
      input = '';
      clearTimeout(swapTimer);
      clearTimeout(clearTimer);
      locked = false;
      board.setInput('');
      board.setScore(correct);
      if (phase === 'running') showCard();
    },
    destroy() {
      destroyed = true;
      document.removeEventListener('keydown', onKey);
      cancelAnimationFrame(raf);
      clearInterval(interval);
      clearTimeout(swapTimer);
      clearTimeout(clearTimer);
    },
  };
}
