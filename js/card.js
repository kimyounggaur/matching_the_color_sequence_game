// 카드 그리기: 테마 틀과 정답 문자열을 받아 SVG 문자열을 만든다.
import rocket from './themes/rocket.js';
import caterpillar from './themes/caterpillar.js';

// 다섯 색은 여기 한 곳에서만 정의한다. 카드, 입력 칸, 키 안내가 같은 값을 쓴다.
export const COLORS = {
  1: { name: '빨강', hex: '#E5352B' },
  2: { name: '초록', hex: '#2EA043' },
  3: { name: '파랑', hex: '#2F7DE1' },
  4: { name: '검정', hex: '#1F1F1F' },
  5: { name: '노랑', hex: '#F6C915' },
};

// 화면에 쓰는 테마. 카드 번호로 번갈아 고르므로 세로 카드와 가로 카드가 번갈아 나온다.
export const THEMES = [rocket, caterpillar];

export function pickLayout(theme, cardIndex) {
  return theme.layouts[cardIndex % theme.layouts.length];
}

// answer: '31452' → 읽는 순서의 첫 칸이 3(파랑), 둘째 칸이 1(빨강) ...
export function renderCard(theme, answer, cardIndex) {
  const layout = pickLayout(theme, cardIndex);
  const items = [...answer].map((digit, i) => theme.item(layout.slots[i], COLORS[digit], i)).join('');
  const label = [...answer].map((d) => COLORS[d].name).join(', ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${layout.viewBox}" role="img" aria-label="색 순서: ${label}">` +
         `${theme.background(layout)}${items}</svg>`;
}

// 카드 번호로 테마와 배치를 고른다. 같은 번호의 카드는 모든 학생에게 같은 모습으로 보인다.
export function themeFor(cardIndex) {
  return THEMES[cardIndex % THEMES.length];
}
export function layoutFor(cardIndex) {
  return pickLayout(themeFor(cardIndex), Math.floor(cardIndex / THEMES.length));
}
export function orientationOf(cardIndex) {
  return layoutFor(cardIndex).orientation;
}

// 덱의 카드 한 장을 그린다.
export function drawCard(answer, cardIndex) {
  return renderCard(themeFor(cardIndex), answer, Math.floor(cardIndex / THEMES.length));
}

// 카드 뒷면(카운트다운 동안 카드 자리에 둔다). 앞으로 나올 카드와 같은 방향으로 그린다.
export function drawBack(cardIndex) {
  const { viewBox } = layoutFor(cardIndex);
  const [, , w, h] = viewBox.split(' ').map(Number);
  let dots = '';
  for (let y = 40; y < h - 20; y += 40) {
    for (let x = 40; x < w - 20; x += 40) {
      dots += `<circle cx="${x}" cy="${y}" r="5" fill="#FFFFFF" opacity="0.16"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="카드 뒷면">` +
         `<rect x="14" y="14" width="${w - 28}" height="${h - 28}" rx="18" fill="#3D348B"/>${dots}</svg>`;
}
