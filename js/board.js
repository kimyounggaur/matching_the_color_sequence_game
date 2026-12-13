// 게임 판 화면: 카드, 입력 칸, 남은 시간, 정답 수, 키 안내 줄.
// 혼자 연습(practice.js)과 반 게임(student.js)이 같은 판을 쓴다. 규칙은 game.js가 맡고, 이 파일은 그리기만 한다.
import { COLORS, drawCard, drawBack, orientationOf } from './card.js';
import { el, fmtTime } from './util.js';
import { readyCards, readyCups, renderCardCanvas } from './remaster.js';

// 컵 그림(키 안내용). 단순한 모양으로 새로 그렸다.
export function cupSvg(hex) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true">` +
    `<path d="M9,10 L55,10 L47,54 Q32,60 17,54 Z" fill="${hex}" stroke="#00000026" stroke-width="2" stroke-linejoin="round"/>` +
    `<ellipse cx="32" cy="10" rx="23" ry="5" fill="#FFFFFF" opacity="0.28"/>` +
    `<path d="M17,22 L21,48" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" opacity="0.22"/></svg>`;
}

// 키 안내 줄: 컵 5개와 숫자, 색 이름.
export function createKeyGuide({ hints = true } = {}) {
  const cups = {};
  const artworks = {};
  let hasRenderedCups = false;
  const row = el('div', { class: 'cups' },
    [1, 2, 3, 4, 5].map((d) => {
      const art = artworks[d] = el('div', { class: 'cup-art', html: cupSvg(COLORS[d].hex) });
      const cup = el('div', { class: 'cup', dataset: { digit: String(d) } },
        art,
        el('div', { class: 'cup-key', text: String(d) }),
        el('div', { class: 'cup-name', text: COLORS[d].name }));
      cups[d] = cup;
      return cup;
    }));
  const root = el('footer', { class: 'keyguide' }, row,
    hints && el('div', { class: 'key-hints' },
      el('span', {}, '지우기 ', el('kbd', { text: 'Backspace' })),
      el('span', {}, '모두 지우기 ', el('kbd', { text: 'Esc' })),
      el('span', {}, '제출 ', el('kbd', { text: 'Enter' }))));
  // 모든 컵이 준비된 경우에만 한 번에 바꾼다. SVG는 자원이 없을 때 그대로 유지한다.
  const useRenderedCups = () => {
    const images = readyCups();
    if (hasRenderedCups || !images) return;
    try {
      const rendered = [1, 2, 3, 4, 5].map((d) => {
        // 이미 디코딩된 그림에서 작은 캔버스로 그려 이미지 요청/깨짐을 피한다.
        const image = images[d];
        const canvas = el('canvas', { width: 144, height: 144, 'aria-hidden': true });
        const context = canvas.getContext('2d');
        if (!context) throw new Error('캔버스 미지원');
        context.drawImage(image, 0, 0, 144, 144);
        return canvas;
      });
      rendered.forEach((node, i) => artworks[i + 1].replaceChildren(node));
      hasRenderedCups = true;
      row.classList.add('cups-remastered');
    } catch { /* SVG 유지 */ }
  };
  useRenderedCups();
  return {
    el: root,
    useRenderedCups,
    press(digit) {
      const cup = cups[digit];
      if (!cup) return;
      cup.classList.remove('pressed');
      void cup.offsetWidth;                       // 같은 키를 연달아 눌러도 눌림 표시가 다시 시작되게
      cup.classList.add('pressed');
      setTimeout(() => cup.classList.remove('pressed'), 160);
    },
  };
}

export function createBoard({ title = '', showScore = true } = {}) {
  const titleEl = el('div', { class: 'board-title', text: title });
  const timeEl = el('span', { class: 'time-num', text: '0:00' });
  const timerDial = el('div', { class: 'timer-dial' },
    el('div', { class: 'timer-face' }, el('span', { class: 'timer-label', text: '남은 시간' }), timeEl));
  const timer = el('div', { class: 'board-time', role: 'timer', 'aria-label': '남은 시간', 'aria-live': 'off' }, timerDial);
  const cardSvg = el('div', { class: 'card-svg' });
  const overlay = el('div', { class: 'card-overlay', hidden: true });
  const frame = el('div', { class: 'card-frame' }, cardSvg, overlay);
  const slots = [0, 1, 2, 3, 4].map(() => el('div', { class: 'slot' }));
  const inputBox = el('div', { class: 'input-box' }, el('span', { class: 'lbl', text: '입력' }), el('div', { class: 'input-slots' }, slots));
  const scoreNum = el('span', { class: 'score-num', text: '0' });
  const guide = createKeyGuide();

  const root = el('section', { class: 'board', dataset: { orient: 'vertical' } },
    el('header', { class: 'board-top' },
      titleEl,
      timer),
    el('div', { class: 'board-main' },
      el('div', { class: 'stage' }, frame, inputBox),
      showScore && el('aside', { class: 'score' }, el('span', { class: 'lbl', text: '정답' }), scoreNum)),
    guide.el);

  let animTimer = null;
  let cardRenderer; // undefined: 첫 카드 전, null: 이번 판은 SVG, 자원: 이번 판은 3D
  let cardCanvas = null;
  const pulse = (node, cls, ms) => {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    setTimeout(() => node.classList.remove(cls), ms);
  };

  return {
    el: root,
    setTitle(t) { titleEl.textContent = t; },
    // 카드 앞면. 방향이 바뀌면 입력 칸의 방향도 따라 바뀐다.
    showCard(answer, cardIndex) {
      root.dataset.orient = orientationOf(cardIndex);
      // 첫 문제의 시점에 표시 방식을 고정한다. 도중에 다운로드 완료로 그림이 바뀌지 않는다.
      if (cardRenderer === undefined) {
        cardRenderer = readyCards();
        guide.useRenderedCups();
      }
      if (cardRenderer) {
        cardCanvas = renderCardCanvas(answer, cardIndex, cardRenderer, cardCanvas);
        if (cardCanvas) {
          if (cardCanvas.parentNode !== cardSvg) cardSvg.replaceChildren(cardCanvas);
          frame.classList.add('card-frame-3d');
          return;
        }
        cardRenderer = null;
      }
      frame.classList.remove('card-frame-3d');
      cardSvg.innerHTML = drawCard(answer, cardIndex);
    },
    showBack(cardIndex) {
      root.dataset.orient = orientationOf(cardIndex);
      frame.classList.remove('card-frame-3d');
      cardSvg.innerHTML = drawBack(cardIndex);
    },
    setInput(input) {
      slots.forEach((s, i) => {
        const d = input[i];
        s.style.background = d ? COLORS[d].hex : '';
        s.classList.toggle('filled', Boolean(d));
        s.setAttribute('aria-label', d ? COLORS[d].name : '빈 칸');
      });
    },
    setScore(n) { scoreNum.textContent = String(n); },
    setTime(msLeft, totalMs) {
      timeEl.textContent = fmtTime(msLeft);
      const danger = msLeft <= 10000 && msLeft > 0;
      timeEl.classList.toggle('danger', danger);
      timerDial.classList.toggle('danger', danger);
      const fraction = Number.isFinite(msLeft) && Number.isFinite(totalMs) && totalMs > 0
        ? Math.max(0, Math.min(1, msLeft / totalMs)) : 0;
      timerDial.style.setProperty('--remaining', `${fraction * 100}%`);
    },
    setOverlay(text) {
      if (text === null || text === undefined) { overlay.hidden = true; return; }
      if (overlay.textContent !== text) overlay.textContent = text;
      overlay.hidden = false;
      overlay.classList.toggle('word', text.length > 1);
    },
    flashCorrect(ms) { pulse(frame, 'correct', ms); },
    shakeWrong(ms) { pulse(frame, 'wrong', ms); pulse(inputBox, 'wrong', ms); },
    nudgeInput() { pulse(inputBox, 'nudge', 250); },
    pressCup(d) { guide.press(d); },
    clearTimers() { clearTimeout(animTimer); },
  };
}
