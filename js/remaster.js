// GLB 원본에서 미리 렌더한 그림을 조합해 색 순서 카드를 그린다.
// 렌더 자원은 입장 화면부터 준비하며, 준비되지 않아도 기존 SVG 게임은 계속할 수 있다.
import { COLORS, themeFor } from './card.js';

const ROOT = new URL('../assets/remaster/', import.meta.url);
const THEME_IDS = ['rocket', 'caterpillar'];
const CUP_NAMES = { 1: 'red', 2: 'green', 3: 'blue', 4: 'black', 5: 'yellow' };
const DIGITS = Object.keys(COLORS);

let cardResources = null;
let cupResources = null;
let preloadPromise = null;

const integer = (n, min = 0) => Number.isInteger(n) && n >= min;
const localFilename = (name) => typeof name === 'string' && /^[a-z0-9_-]+\.(?:webp|png)$/i.test(name);
const validAnswer = (answer) => typeof answer === 'string' && /^[1-5]{5}$/.test(answer) && new Set(answer).size === 5;

// 카드 크기 및 다섯 색 데이터가 완전한 경우에만 3D 표시를 허용한다.
export function validateCardSpec(spec) {
  if (!spec || !integer(spec.width, 1) || !integer(spec.height, 1) ||
      spec.width > 2048 || spec.height > 2048 ||
      !localFilename(spec.base) || !localFilename(spec.atlas) ||
      !Array.isArray(spec.slots) || spec.slots.length !== 5) return false;
  return spec.slots.every((s) => s && integer(s.x) && integer(s.y) && integer(s.w, 1) && integer(s.h, 1) &&
    s.x + s.w <= spec.width && s.y + s.h <= spec.height && s.colors &&
    DIGITS.every((d) => Array.isArray(s.colors[d]) && s.colors[d].length === 2 && s.colors[d].every((n) => integer(n))));
}

function loadImage(filename) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) { reject(new Error('빈 이미지')); return; }
      // 실제 사용 전에 디코딩해 카드 전환 중에 다운로드하거나 기다릴 필요가 없게 한다.
      if (typeof image.decode === 'function') image.decode().then(() => resolve(image), reject);
      else resolve(image);
    };
    image.onerror = () => reject(new Error(`이미지 로드 실패: ${filename}`));
    image.src = new URL(filename, ROOT).href;
  });
}

async function loadCards() {
  const response = await fetch(new URL('cards.json', ROOT));
  if (!response.ok) throw new Error('카드 정보 로드 실패');
  const specs = await response.json();
  const entries = await Promise.all(THEME_IDS.map(async (id) => {
    const spec = specs[id];
    if (!validateCardSpec(spec)) throw new Error('잘못된 카드 정보');
    const [base, atlas] = await Promise.all([loadImage(spec.base), loadImage(spec.atlas)]);
    if (base.naturalWidth !== spec.width || base.naturalHeight !== spec.height ||
        spec.slots.some((s) => DIGITS.some((d) => {
          const [x, y] = s.colors[d];
          return x + s.w > atlas.naturalWidth || y + s.h > atlas.naturalHeight;
        }))) throw new Error('카드 이미지 크기 불일치');
    return [id, { spec, base, atlas }];
  }));
  return Object.fromEntries(entries);
}

async function loadCups() {
  const entries = await Promise.all(DIGITS.map(async (d) => [d, await loadImage(`cup_${CUP_NAMES[d]}.webp`)]));
  return Object.fromEntries(entries);
}

// 로드 오류는 각각 격리한다. 느린 네트워크에서도 출제·시계·입력을 막지 않는다.
export function preloadRemaster() {
  if (preloadPromise) return preloadPromise;
  if (typeof window === 'undefined' || typeof Image !== 'function' || typeof fetch !== 'function') {
    return Promise.resolve({ cards: null, cups: null });
  }
  preloadPromise = Promise.all([
    loadCards().then((cards) => { cardResources = cards; }, () => {}),
    loadCups().then((cups) => { cupResources = cups; }, () => {}),
  ]).then(() => ({ cards: cardResources, cups: cupResources }));
  return preloadPromise;
}

export const readyCards = () => cardResources;
export const readyCups = () => cupResources;

// 답 문자열의 첫 글자는 슬롯 1(로켓의 위, 애벌레의 왼쪽), 마지막은 슬롯 5다.
// src/dst 사각형은 정확히 같은 크기여서 색 영역 외의 3D 장식은 그대로 유지된다.
export function paintCard(context, resource, answer) {
  if (!context || !resource || !validAnswer(answer)) return false;
  const { spec, base, atlas } = resource;
  context.clearRect(0, 0, spec.width, spec.height);
  context.drawImage(base, 0, 0);
  for (let i = 0; i < 5; i++) {
    const s = spec.slots[i];
    const [sx, sy] = s.colors[answer[i]];
    context.drawImage(atlas, sx, sy, s.w, s.h, s.x, s.y, s.w, s.h);
  }
  return true;
}

// 게임 보드의 캔버스는 한 장을 재사용한다. 갤러리는 작은 해상도로 그릴 수 있다.
// 중간에 그리기 오류가 나면 null을 돌려 호출자가 즉시 SVG를 표시할 수 있게 한다.
export function renderCardCanvas(answer, cardIndex, resources, canvas = null, scale = 1) {
  if (!resources || !validAnswer(answer)) return null;
  const resource = resources[themeFor(cardIndex).id];
  if (!resource) return null;
  try {
    const { spec } = resource;
    const node = canvas || document.createElement('canvas');
    const width = Math.max(1, Math.round(spec.width * scale));
    const height = Math.max(1, Math.round(spec.height * scale));
    if (node.width !== width) node.width = width;
    if (node.height !== height) node.height = height;
    const context = node.getContext('2d');
    if (!context) return null;
    context.setTransform(width / spec.width, 0, 0, height / spec.height, 0, 0);
    if (!paintCard(context, resource, answer)) return null;
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', `색 순서: ${[...answer].map((d) => COLORS[d].name).join(', ')}`);
    node.className = 'remaster-card';
    return node;
  } catch {
    return null;
  }
}

// 학생 화면의 모듈이 실행될 때(입장 전)부터 미리 준비한다. Node 단위 시험은 통신하지 않는다.
void preloadRemaster();
