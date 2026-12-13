// 화면 쪽 공용 도우미: 요소 만들기, 저장소, 확인 창, 시간 표기.

const params = new URLSearchParams(location.search);

// 시험용 옵션.
//   ?p=<이름>  저장소를 이름별로 나눈다. 한 브라우저에서 학생 여러 명을 흉내 낼 때 쓴다.
//   ?debug=1   화면 구석에 시계 차이, 실시간 연결 상태 같은 진단 값을 보인다.
//   ?rt=0      실시간 알림을 끄고 주기적 읽기만으로 돌린다.
export const options = {
  profile: params.get('p') || '',
  debug: params.get('debug') === '1',
  realtime: params.get('rt') !== '0',
  join: params.get('join') || '',          // ?join=<방 코드>&name=<이름> 으로 바로 입장(시험용)
  name: params.get('name') || '',
};

const PREFIX = options.profile ? `cg@${options.profile}` : 'cg';

export const store = {
  key: (k) => `${PREFIX}.${k}`,
  get(k) {
    try { return JSON.parse(localStorage.getItem(`${PREFIX}.${k}`)); } catch { return null; }
  },
  set(k, v) {
    try { localStorage.setItem(`${PREFIX}.${k}`, JSON.stringify(v)); } catch { /* 저장소를 못 써도 게임은 된다 */ }
  },
  remove(k) {
    try { localStorage.removeItem(`${PREFIX}.${k}`); } catch { /* 무시 */ }
  },
  // 주어진 머리말로 시작하는 키와 값을 모두 돌려준다. 예: list('player.')
  list(head) {
    const out = [];
    try {
      const full = `${PREFIX}.${head}`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(full)) {
          try { out.push({ key: k.slice(PREFIX.length + 1), value: JSON.parse(localStorage.getItem(k)) }); } catch { /* 깨진 값은 건너뛴다 */ }
        }
      }
    } catch { /* 무시 */ }
    return out;
  },
};

// 요소 만들기. 글자는 항상 textContent로 넣는다(이름에 꺾쇠가 들어 있어도 안전하다).
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;                 // 코드가 만든 SVG에만 쓴다
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function mount(root, ...children) {
  root.replaceChildren(...children.flat().filter(Boolean));
}

// 남은 시간을 0:47 꼴로. 1초가 안 남아도 0이 되기 전까지는 0:01로 보인다.
export function fmtTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const fmtDuration = (sec) => (sec % 60 === 0 ? `${sec / 60}분` : `${sec}초`);
export const fmtPercent = (ratio) => `${Math.round((Number(ratio) || 0) * 100)}%`;

const openDialogs = new Set();

export function closeDialogs() {
  for (const close of [...openDialogs]) close(false);
}

// 확인 창. 브라우저 기본 창 대신 화면 안에 띄운다(프로젝터에서도 잘 보이게).
export function confirmDialog({ message, okText = '확인', cancelText = '취소' }) {
  return new Promise((resolve) => {
    let closed = false;
    const done = (v) => {
      if (closed) return;
      closed = true;
      openDialogs.delete(done);
      document.removeEventListener('keydown', onKey, true);
      back.remove();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    const ok = el('button', { class: 'btn', type: 'button', text: okText, onclick: () => done(true) });
    const back = el('div', { class: 'modal-back', role: 'dialog', 'aria-modal': 'true' },
      el('div', { class: 'modal' },
        el('p', { class: 'modal-msg', text: message }),
        el('div', { class: 'modal-btns' },
          el('button', { class: 'btn btn-ghost', type: 'button', text: cancelText, onclick: () => done(false) }),
          ok)));
    openDialogs.add(done);
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    ok.focus();
  });
}

// 서버 오류 코드에 대응하는 화면 문구
export const ERROR_TEXT = {
  ROOM_NOT_FOUND: '방 코드를 다시 확인해 주세요.',
  NAME_INVALID: '이름은 1자에서 10자로 적어 주세요.',
  NAME_TAKEN: '이미 있는 이름입니다. 다른 이름을 적어 주세요.',
  ROOM_FULL: '방이 가득 찼습니다. 선생님께 알려 주세요.',
  KICKED: '선생님이 내보냈습니다. 다시 입장해 주세요.',
  ROOM_CLOSED: '방이 닫혔습니다.',
  NOT_HOST: '이 브라우저에서 만든 방이 아닙니다.',
  NO_PLAYERS: '학생이 입장한 뒤에 시작할 수 있습니다.',
  NOT_IN_LOBBY: '이미 판이 진행 중입니다.',
  ROUND_ACTIVE: '아직 진행 중입니다. 중단하고 새 판을 할까요?',
  NOT_ALLOWED: '제한시간은 대기실에서만 바꿀 수 있습니다.',
  DURATION_INVALID: '제한시간을 다시 선택해 주세요.',
  PLAYER_NOT_FOUND: '이미 나간 학생입니다.',
  TOO_MANY_ROOMS: '지금은 방을 만들 수 없습니다. 잠시 뒤에 다시 해 주세요.',
  CODE_EXHAUSTED: '지금은 방을 만들 수 없습니다. 잠시 뒤에 다시 해 주세요.',
  NETWORK: '연결이 되지 않습니다. 잠시 뒤에 다시 해 주세요.',
};
export const errorText = (code) => ERROR_TEXT[code] || '잠시 뒤에 다시 해 주세요.';

// 진단 표시(?debug=1). 값은 window.__cg 에도 남겨 시험 스크립트가 읽을 수 있게 한다.
export const debug = (() => {
  const data = {};
  let box = null;
  if (options.debug) {
    window.__cg = window.__cg || {};
    window.__cg.debug = data;
  }
  function draw() {
    if (!options.debug) return;
    if (!box) { box = el('pre', { class: 'debug-box' }); document.body.append(box); }
    box.textContent = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join('\n');
  }
  return {
    set(k, v) { if (!options.debug) return; data[k] = v; draw(); },
    inc(k) { if (!options.debug) return; data[k] = (data[k] || 0) + 1; draw(); },
    get: (k) => data[k],
  };
})();
