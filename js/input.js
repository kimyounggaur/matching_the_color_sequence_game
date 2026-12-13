// 키 입력을 "동작"으로 바꾼다. 한글 입력 상태나 Num Lock과 무관하게 동작해야 한다.
export function keyToAction(e) {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return null;   // 꾹 누름과 단축키는 무시
  if (e.key >= '1' && e.key <= '5' && e.key.length === 1) return { type: 'digit', digit: e.key };
  const m = /^(?:Digit|Numpad)([1-5])$/.exec(e.code || '');          // key 값이 숫자가 아닐 때의 보조 수단
  if (m) return { type: 'digit', digit: m[1] };
  if (e.key === 'Backspace') return { type: 'back' };
  if (e.key === 'Escape')    return { type: 'clear' };
  if (e.key === 'Enter')     return { type: 'submit' };              // 숫자 패드의 Enter도 key는 'Enter'
  return null;
}

// 입력 상태는 지금까지 누른 숫자를 이어 붙인 문자열 하나다. 예: '31'
export function reduceInput(input, action) {
  switch (action.type) {
    case 'digit': return input.length < 5 && !input.includes(action.digit) ? input + action.digit : input;
    case 'back':  return input.slice(0, -1);
    case 'clear': return '';
    default:      return input;
  }
}
