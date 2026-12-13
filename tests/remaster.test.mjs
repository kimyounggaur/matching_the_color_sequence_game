// 3D 카드의 실제 배치 메타데이터와 렌더러가 모든 120개 순열에서 슬롯 순서를 유지하는지 검사한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COLORS, drawCard, themeFor } from '../js/card.js';
import { validateCardSpec, paintCard, renderCardCanvas, preloadRemaster } from '../js/remaster.js';

const specs = JSON.parse(fs.readFileSync(new URL('../assets/remaster/cards.json', import.meta.url), 'utf8'));
const resources = {};
for (const id of ['rocket', 'caterpillar']) {
  const spec = specs[id];
  assert.ok(validateCardSpec(spec), `${id} 메타데이터`);
  for (const file of [spec.base, spec.atlas]) assert.ok(fs.existsSync(new URL(`../assets/remaster/${file}`, import.meta.url)));
  resources[id] = { spec, base: `${id}/base`, atlas: `${id}/atlas` };
}

const perms = [];
function walk(head, rest) {
  if (rest.length === 0) { perms.push(head); return; }
  for (const d of rest) walk(head + d, rest.filter((x) => x !== d));
}
walk('', Object.keys(COLORS));
assert.equal(perms.length, 120);

let count = 0;
for (const themeId of [0, 1]) {
  const id = themeFor(themeId).id;
  const resource = resources[id];
  const { spec } = resource;
  for (const answer of perms) {
    const calls = [];
    const ctx = { drawImage(...args) { calls.push(args); }, clearRect() {}, setTransform() {} };
    const canvas = {
      width: 0, height: 0, attrs: {},
      getContext() { return ctx; }, setAttribute(k, v) { this.attrs[k] = v; },
    };
    assert.equal(renderCardCanvas(answer, themeId, resources, canvas), canvas);
    assert.equal(canvas.width, spec.width);
    assert.equal(canvas.height, spec.height);
    assert.equal(calls.length, 6);
    assert.deepEqual(calls[0], [resource.base, 0, 0]);
    for (let i = 0; i < 5; i++) {
      const s = spec.slots[i];
      assert.deepEqual(calls[i + 1], [resource.atlas, ...s.colors[answer[i]], s.w, s.h, s.x, s.y, s.w, s.h]);
    }
    assert.equal(canvas.attrs['role'], 'img');
    assert.equal(canvas.attrs['aria-label'], `색 순서: ${[...answer].map((d) => COLORS[d].name).join(', ')}`);
    assert.ok(drawCard(answer, themeId).includes(`aria-label="${canvas.attrs['aria-label']}"`));
    count += 1;
  }
}
assert.equal(count, 240);
assert.equal(renderCardCanvas('12345', 0, null), null);
assert.equal(renderCardCanvas('11234', 0, resources), null);
assert.equal(renderCardCanvas('12345', 0, resources, { getContext: () => null }), null);
assert.equal(paintCard(null, resources.rocket, '12345'), false);
assert.equal(validateCardSpec({ ...specs.rocket, slots: [] }), false);
assert.equal(validateCardSpec({ ...specs.rocket, base: '../image.webp' }), false);
assert.deepEqual(await preloadRemaster(), { cards: null, cups: null }); // 브라우저가 없는 Node는 요청하지 않는다.
console.log('ok - 240개의 3D 카드 순열, 슬라이스 순서와 정답 aria-label, SVG 대체 경로');
