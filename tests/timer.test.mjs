// 실제 보드 API에 시간 값을 전달하고 원형 타이머의 표시와 경계를 확인한다.
import assert from 'node:assert/strict';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.style = {
      setProperty(key, value) { this[key] = String(value); },
      getPropertyValue(key) { return this[key] ?? ''; },
    };
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (name) => { if (!this.classList.contains(name)) this.className += ` ${name}`; },
      remove: (name) => { this.className = this.className.split(/\s+/).filter((n) => n !== name).join(' '); },
      toggle: (name, force) => {
        const active = force === undefined ? !this.classList.contains(name) : Boolean(force);
        if (active) this.classList.add(name); else this.classList.remove(name);
        return active;
      },
    };
  }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  addEventListener() {}
  append(child) { this.children.push(child); child.parentNode = this; }
  replaceChildren(...nodes) { this.children = []; for (const node of nodes) this.append(node); }
}

globalThis.location = { search: '' };
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => ({ nodeType: 3, textContent: text }),
};

const { createBoard } = await import('../js/board.js');
const board = createBoard({ title: '혼자 연습' });
const find = (node, predicate) => {
  if (predicate(node)) return node;
  for (const child of node.children ?? []) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
};
const byClass = (name) => find(board.el, (node) => node.classList?.contains(name));
const dial = byClass('timer-dial');
const time = byClass('time-num');
const timer = find(board.el, (node) => node.getAttribute?.('role') === 'timer');
assert.ok(dial, '원형 타이머가 있다');
assert.ok(time, '남은 시간 숫자가 있다');
assert.ok(timer, '접근 가능한 타이머 역할이 있다');
assert.equal(timer.getAttribute('aria-label'), '남은 시간');
assert.equal(timer.getAttribute('aria-live'), 'off', '프레임마다 남은 시간을 낭독하지 않는다');
assert.equal(byClass('timebar'), null, '이전 가로 진행 막대는 제거됐다');

function check(msLeft, totalMs, expectedTime, expectedPercent, danger) {
  board.setTime(msLeft, totalMs);
  assert.equal(time.textContent, expectedTime, `${msLeft}/${totalMs} 시간`);
  assert.equal(dial.style.getPropertyValue('--remaining'), `${expectedPercent}%`, `${msLeft}/${totalMs} 진행률`);
  assert.equal(time.classList.contains('danger'), danger, `${msLeft}/${totalMs} 숫자 경고`);
  assert.equal(dial.classList.contains('danger'), danger, `${msLeft}/${totalMs} 원형 경고`);
}
check(60000, 60000, '1:00', 100, false); // 카운트다운 때 전체 원
check(30000, 60000, '0:30', 50, false);
check(10001, 60000, '0:11', 10001 / 60000 * 100, false);
check(10000, 60000, '0:10', 10000 / 60000 * 100, true);
check(1, 60000, '0:01', 1 / 60000 * 100, true);
check(0, 60000, '0:00', 0, false);
check(-1000, 60000, '0:00', 0, false);
check(70000, 60000, '1:10', 100, false);
check(0, 0, '0:00', 0, false);
check(30000, 0, '0:30', 0, false);
check(120000, 120000, '2:00', 100, false);
console.log('ok - 원형 타이머 시작·절반·종료·10초 경고·범위 및 0 나누기 안전성');
