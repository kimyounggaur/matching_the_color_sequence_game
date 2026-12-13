// 제출 대기열: 제출을 순서대로 하나씩 보낸다. 실패하면 같은 번호로 다시 보낸다(서버가 중복을 걸러 준다).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createSubmitQueue({ send, onServerState, onClosed, retryDelayMs = 300 }) {
  let attemptNo = 0;                 // 지금까지 만든 제출 번호
  let chain = Promise.resolve();
  let generation = 0;                // 다시 맞추기(resync)가 일어나면 예전 대기분을 버린다

  async function deliver(gen, roundId, n, answer) {
    for (let tries = 0; tries < 5; tries++) {
      if (gen !== generation) return;
      try {
        const r = await send(roundId, n, answer);
        if (gen !== generation) return;
        if (r.result === 'closed' || r.error) { generation++; onClosed(r); return; }
        if (r.result === 'gap' || r.result === 'not_in_round' || r.result === 'not_started' || r.result === 'invalid') {
          resync(r);
          return;
        }
        onServerState(r, n);         // correct, wrong, stale: 서버 숫자와 화면 숫자를 비교만 한다
        return;
      } catch {
        if (gen !== generation) return;
        await sleep(retryDelayMs * (tries + 1));
      }
    }
    if (gen !== generation) return;
    resync(null);                    // 다섯 번 실패: 상태를 서버에서 다시 읽어 맞춘다
  }
  function resync(r) { generation++; onServerState(r, null); }

  return {
    reset(submitCount) { generation++; attemptNo = submitCount; chain = Promise.resolve(); },
    cancel() { generation++; chain = Promise.resolve(); },
    push(roundId, answer) {
      const n = ++attemptNo, gen = generation;
      chain = chain.then(() => deliver(gen, roundId, n, answer));
      return n;
    },
    idle() { return chain; },
  };
}
