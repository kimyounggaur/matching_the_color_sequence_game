// 혼자 연습: 서버 없이 이 PC에서만 한 판을 한다. 점수는 어디에도 저장하지 않는다.
import { createBoard } from './board.js';
import { createRound } from './game.js';
import { DURATIONS, DEFAULT_DURATION, PRACTICE_COUNTDOWN_MS } from './config.js';
import { el, mount, fmtDuration, fmtPercent } from './util.js';

// 다섯 색의 순열 120가지
export function allCards() {
  const out = [];
  const walk = (head, rest) => {
    if (!rest.length) { out.push(head); return; }
    for (const d of rest) walk(head + d, rest.filter((x) => x !== d));
  };
  walk('', ['1', '2', '3', '4', '5']);
  return out;
}

// 덱 만들기(서버의 make_deck 과 같은 규칙): 120가지를 섞은 묶음을 필요한 길이만큼 이어 붙이고,
// 묶음이 이어지는 자리에서 같은 카드가 연달아 나오지 않게 한다.
export function makeDeck(length, random = Math.random) {
  const deck = [];
  while (deck.length < length) {
    const block = allCards();
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    if (deck.length && deck[deck.length - 1] === block[0]) [block[0], block[1]] = [block[1], block[0]];
    deck.push(...block);
  }
  return deck.slice(0, length);
}

// root 에 연습 화면을 띄운다. onExit 는 "처음으로"를 눌렀을 때 불린다.
export function startPractice(root, { onExit }) {
  let round = null;
  let duration = DEFAULT_DURATION;

  function showSetup() {
    stop();
    const buttons = DURATIONS.map((sec) =>
      el('button', {
        class: 'btn btn-choice' + (sec === duration ? ' active' : ''), type: 'button', text: fmtDuration(sec),
        onclick: () => { duration = sec; showSetup(); },
      }));
    const start = el('button', { class: 'btn btn-big', type: 'button', text: '시작', onclick: play });
    mount(root,
      el('section', { class: 'screen screen-center' },
        el('h1', { class: 'title-sm', text: '혼자 연습하기' }),
        el('p', { class: 'guide', text: '카드의 머리 쪽부터 색 순서대로 숫자를 누르고 Enter를 누릅니다.' }),
        el('div', { class: 'choice-row' }, el('span', { class: 'lbl', text: '제한시간' }), buttons),
        start,
        el('button', { class: 'link', type: 'button', text: '처음으로', onclick: exit })));
    start.focus();
  }

  function play() {
    stop();
    const board = createBoard({ title: '혼자 연습' });
    mount(root, board.el);
    const startsAtMs = performance.now() + PRACTICE_COUNTDOWN_MS;
    round = createRound({
      board,
      deck: makeDeck(Math.max(120, duration)),
      startsAtMs,
      endsAtMs: startsAtMs + duration * 1000,
      now: () => performance.now(),
      onEnd: () => setTimeout(showResult, 900),
    });
  }

  function showResult() {
    if (!round) return;
    const { correct, submits } = round.values;
    stop();
    const again = el('button', { class: 'btn btn-big', type: 'button', text: '다시 하기', onclick: play });
    mount(root,
      el('section', { class: 'screen screen-center' },
        el('h1', { class: 'title-end', text: '끝!' }),
        el('p', { class: 'result-line', text: `정답 ${correct}개 · 정확도 ${fmtPercent(submits ? correct / submits : 0)}` }),
        again,
        el('button', { class: 'link', type: 'button', text: '제한시간 바꾸기', onclick: showSetup }),
        el('button', { class: 'link', type: 'button', text: '처음으로', onclick: exit })));
  }

  function stop() { if (round) { round.destroy(); round = null; } }
  function exit() { stop(); onExit(); }

  showSetup();
  return { stop };
}
