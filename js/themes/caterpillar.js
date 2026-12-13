// 테마 "애벌레": 가로 카드. 눈이 달린 머리(맨 왼쪽)가 첫 칸이고 오른쪽으로 읽는다.
// 다섯 칸은 애벌레의 머리와 몸마디 네 개다. 더듬이, 다리, 잎은 다섯 색과 겹치지 않는 옅은 색으로 그린다.
const EDGE = 'stroke="#00000026" stroke-width="2"';
const CX = [54, 132, 210, 288, 366];        // 마디 가운데의 x
const CY = [146, 156, 144, 156, 144];       // 살짝 위아래로 어긋나게
const R  = [40, 36, 36, 36, 36];

export default {
  id: 'caterpillar',
  name: '애벌레',
  layouts: [
    {
      orientation: 'horizontal',
      viewBox: '0 0 420 300',
      slots: CX.map((cx, i) => ({ x: cx - R[i], y: CY[i] - R[i], w: R[i] * 2, h: R[i] * 2 })),   // 머리에서 꼬리로
    },
  ],
  background() {
    const line = (x1, y1, x2, y2) =>
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8C8273" stroke-width="5" stroke-linecap="round"/>`;
    let s = `<rect x="10" y="198" width="400" height="22" rx="11" fill="#E7E1D2"/>`;          // 잎(바닥)
    for (let i = 1; i < 5; i++) {                                                             // 다리
      s += line(CX[i] - 13, CY[i] + R[i] - 6, CX[i] - 16, 204) + line(CX[i] + 13, CY[i] + R[i] - 6, CX[i] + 16, 204);
    }
    s += line(CX[0] - 16, CY[0] - 34, CX[0] - 28, CY[0] - 62) + `<circle cx="${CX[0] - 28}" cy="${CY[0] - 64}" r="6" fill="#8C8273"/>`;  // 더듬이
    s += line(CX[0] + 10, CY[0] - 37, CX[0] + 14, CY[0] - 66) + `<circle cx="${CX[0] + 14}" cy="${CY[0] - 68}" r="6" fill="#8C8273"/>`;
    return s;
  },
  item(slot, color, index) {
    const r = slot.w / 2, cx = slot.x + r, cy = slot.y + r;
    const body = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color.hex}" ${EDGE}/>`;
    if (index === 0) {                      // 머리: 왼쪽을 보는 눈
      return body +
        `<circle cx="${cx - 15}" cy="${cy - 5}" r="9.5" fill="#FFFFFF"/><circle cx="${cx + 11}" cy="${cy - 7}" r="9.5" fill="#FFFFFF"/>` +
        `<circle cx="${cx - 18}" cy="${cy - 5}" r="4.4" fill="#26221C"/><circle cx="${cx + 8}" cy="${cy - 7}" r="4.4" fill="#26221C"/>`;
    }
    return body + `<ellipse cx="${cx - r * 0.3}" cy="${cy - r * 0.38}" rx="${r * 0.3}" ry="${r * 0.18}" fill="#FFFFFF" opacity="0.2"/>`;
  },
};
