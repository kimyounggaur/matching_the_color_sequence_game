// 테마 "로켓": 세로 카드. 뾰족한 머리(맨 위)가 첫 칸이고 아래로 읽는다.
// 다섯 칸은 로켓 몸통의 다섯 토막이다. 색과 무관한 부분(날개, 연기, 별)은 다섯 색과 겹치지 않는 옅은 색으로 그린다.
const X = 92, W = 116;                      // 몸통의 왼쪽 끝과 너비
const EDGE = 'stroke="#00000026" stroke-width="2" stroke-linejoin="round"';

export default {
  id: 'rocket',
  name: '로켓',
  layouts: [
    {
      orientation: 'vertical',
      viewBox: '0 0 300 420',
      slots: [                              // 반드시 읽는 순서대로: 머리에서 꼬리로
        { x: X, y: 18,  w: W, h: 80 },      // 머리
        { x: X, y: 102, w: W, h: 66 },
        { x: X, y: 172, w: W, h: 66 },
        { x: X, y: 242, w: W, h: 66 },
        { x: X, y: 312, w: W, h: 72 },      // 꼬리
      ],
    },
  ],
  background() {
    const star = (cx, cy, r) =>
      `<path d="M${cx},${cy - r} L${cx + r * 0.28},${cy - r * 0.28} L${cx + r},${cy} L${cx + r * 0.28},${cy + r * 0.28} ` +
      `L${cx},${cy + r} L${cx - r * 0.28},${cy + r * 0.28} L${cx - r},${cy} L${cx - r * 0.28},${cy - r * 0.28} Z" fill="#DDD6C6"/>`;
    return (
      star(40, 64, 11) + star(258, 120, 9) + star(46, 226, 8) + star(262, 262, 11) +
      // 날개
      `<path d="M90,296 L40,396 L86,380 Z" fill="#B8BEC8"/>` +
      `<path d="M210,296 L260,396 L214,380 Z" fill="#B8BEC8"/>` +
      // 연기
      `<circle cx="126" cy="399" r="10" fill="#E4DFD3"/><circle cx="150" cy="403" r="13" fill="#E4DFD3"/>` +
      `<circle cx="174" cy="399" r="10" fill="#E4DFD3"/>`
    );
  },
  item(slot, color, index) {
    const { x, y, w, h } = slot;
    const fill = `fill="${color.hex}" ${EDGE}`;
    if (index === 0) {                      // 머리: 둥근 탄두 모양
      return `<path d="M${x},${y + h} L${x},${y + h * 0.62} C${x},${y + h * 0.26} ${x + w * 0.28},${y} ${x + w / 2},${y} ` +
             `C${x + w * 0.72},${y} ${x + w},${y + h * 0.26} ${x + w},${y + h * 0.62} L${x + w},${y + h} Z" ${fill}/>`;
    }
    if (index === 4) {                      // 꼬리: 아래로 퍼지는 모양
      return `<path d="M${x},${y} L${x + w},${y} L${x + w + 18},${y + h} L${x - 18},${y + h} Z" ${fill}/>`;
    }
    const body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" ${fill}/>`;
    if (index === 1) {                      // 창문
      return body + `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="17" fill="#FBFAF6" stroke="#00000026" stroke-width="2"/>`;
    }
    return body;
  },
};
