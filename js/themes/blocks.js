// 임시 테마 "색 블록". 화면에서는 쓰지 않고, 단위 시험(tests/unit.test.mjs)에서 카드 그리기를 확인할 때만 쓴다.
export const blocksTheme = {
  id: 'blocks',
  name: '색 블록(임시)',
  layouts: [
    { orientation: 'vertical',   viewBox: '0 0 300 420',
      slots: [0, 1, 2, 3, 4].map((i) => ({ x: 90, y: 30 + i * 74, w: 120, h: 64 })) },   // 위에서 아래
    { orientation: 'horizontal', viewBox: '0 0 420 300',
      slots: [0, 1, 2, 3, 4].map((i) => ({ x: 22 + i * 77, y: 100, w: 67, h: 100 })) },  // 왼쪽에서 오른쪽
  ],
  background: () => '',
  item: (slot, color) =>
    `<rect x="${slot.x}" y="${slot.y}" width="${slot.w}" height="${slot.h}" rx="12" fill="${color.hex}" stroke="#00000033" stroke-width="2"/>`,
};

export default blocksTheme;
