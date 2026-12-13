// 서버 시계 맞추기: 왕복 시간이 가장 짧았던 측정값을 믿는다.
// 반환값 offset은 "서버 시각(ms) - performance.now()"이다.
export async function syncClock(fetchServerMs, samples = 5) {
  let best = null;
  let lastError = null;
  for (let i = 0; i < samples; i++) {
    try {
      const t0 = performance.now();
      const serverMs = await fetchServerMs();
      const t1 = performance.now();
      const rtt = t1 - t0;
      const offset = serverMs + rtt / 2 - t1;
      if (!best || rtt < best.rtt) best = { rtt, offset };
    } catch (err) {
      lastError = err;
    }
  }
  if (!best) throw lastError || new Error('clock sync failed');
  return best;
}
export const serverNow = (clock) => performance.now() + clock.offset;
