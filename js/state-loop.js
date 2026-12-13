// 상태 읽기 고리: 정해진 간격으로 서버 상태를 읽고, 실시간 알림이 오면 바로 한 번 더 읽는다.
export function startStateLoop({ fetchState, onState, intervalMs }) {
  let stopped = false, timer = null, inflight = false, again = false;
  async function tick() {
    clearTimeout(timer);
    if (stopped) return;
    if (inflight) { again = true; return; }
    inflight = true;
    try {
      const state = await fetchState();
      if (!stopped) onState(state);
    } catch { /* 다음 번에 다시 시도 */ }
    finally { inflight = false; }
    if (stopped) return;
    if (again) { again = false; return tick(); }
    timer = setTimeout(tick, intervalMs());
  }
  tick();
  return { nudge: tick, stop() { stopped = true; clearTimeout(timer); } };
}

// 연달아 불려도 정해진 간격에 한 번만 실행한다. 마지막 호출은 버리지 않고 간격이 지난 뒤 실행한다.
export function throttle(fn, minMs) {
  let last = -Infinity, timer = null;
  const run = () => {
    const wait = last + minMs - performance.now();
    if (wait <= 0) { last = performance.now(); fn(); return; }
    if (timer) return;
    timer = setTimeout(() => { timer = null; last = performance.now(); fn(); }, wait);
  };
  run.cancel = () => { clearTimeout(timer); timer = null; };
  return run;
}

// 실시간 채널 구독: "상태가 바뀌었다"는 알림을 받으면 onNudge를 부른다.
// 알림에는 내용이 없고, 내용이 있어도 쓰지 않는다. 구독이 안 돼도 게임은 주기적 읽기로 돌아간다.
export function subscribeRoom(supabase, roomId, onNudge, onStatus = () => {}) {
  let channel = null;
  try {
    channel = supabase
      .channel(`cg:room:${roomId}`)
      .on('broadcast', { event: 'state' }, () => onNudge())
      .subscribe((status) => onStatus(status));
  } catch (err) {
    onStatus('ERROR');
  }
  return {
    stop() {
      if (!channel) return;
      try { supabase.removeChannel(channel); } catch { /* 무시 */ }
      channel = null;
    },
  };
}
