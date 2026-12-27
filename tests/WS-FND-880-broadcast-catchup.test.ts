/**
 * WS-FND-880:广播定时器迟到欠下的帧要补上(`server/src/net/ws_server.ts`)。
 *
 * 反作弊按房间帧数发移动额度,客户端按墙钟发包;`setInterval` 迟到后不补拍 ⇒ 帧比包少 ⇒ 诚实玩家被拒。
 * 这里让 `room.step` 忙等来制造迟到,数真实定时器驱动下的帧数。
 */
import { assemble } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { ok, report, results } from '../shared/testing/harness.ts';

const FRAME_MS = 20;

function spin(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) { /* 占住事件循环 */ }
}

async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

/** 起一个真服务端跑 `runMs`;`stallMs(n)` 决定第 n 帧忙等多久。 */
async function run(roomId: string, runMs: number, stallMs: (n: number) => number) {
  const a = assemble({ roomId, ownerId: 'o', clock: fixedClock(0), sizeCells: 64, memory: true });
  const room = a.runtime as unknown as { step: (...args: unknown[]) => Uint8Array };
  const base = room.step.bind(a.runtime);
  let frames = 0;
  let advanceOnly = 0;
  let inCallback = 0;
  let maxPerCallback = 0;
  room.step = (...args) => {
    frames += 1;
    if (args[0] === null) advanceOnly += 1;
    inCallback += 1;
    if (inCallback === 1) setImmediate(() => { inCallback = 0; });
    maxPerCallback = Math.max(maxPerCallback, inCallback);
    spin(stallMs(frames));
    return base(...args);
  };
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs: FRAME_MS });
  const start = performance.now();
  await new Promise<void>((resolve) => { setTimeout(resolve, runMs); });
  const out = { frames, advanceOnly, maxPerCallback, expected: (performance.now() - start) / FRAME_MS };
  await srv.close();
  return out;
}

const everyTenth = (n: number): number => (n % 10 === 0 ? 100 : 0);

await atest('880-1 周期性忙等下,帧数仍约等于时长除以帧长', async () => {
  const r = await run('t880a', 2000, everyTenth);
  const ratio = r.frames / r.expected;
  ok(ratio > 0.9 && ratio < 1.1, `帧数 ${r.frames},应约 ${r.expected.toFixed(0)}(比值 ${ratio.toFixed(2)})`);
});

await atest('880-2 补的帧只推进世界,不另发差量', async () => {
  const r = await run('t880b', 2000, everyTenth);
  ok(r.advanceOnly > r.frames * 0.25, `只推进的帧 ${r.advanceOnly} / ${r.frames}`);
});

await atest('880-3 单帧比帧长还慢时,一次回调不连补一长串', async () => {
  const r = await run('t880c', 1500, () => 30);
  ok(r.maxPerCallback <= 2, `一次回调最多跑了 ${r.maxPerCallback} 帧`);
});

await atest('880-4 长时间卡住一次之后,一次回调最多补 8 帧', async () => {
  /* 第 5 帧卡 600ms,欠下约 29 帧;欠账上限把一次回调压到 8 帧补帧 + 1 帧下发。 */
  const r = await run('t880d', 1200, (n) => (n === 5 ? 600 : 0));
  ok(r.maxPerCallback >= 5, `这次卡顿应当触发补帧,一次回调最多只跑了 ${r.maxPerCallback} 帧`);
  ok(r.maxPerCallback <= 9, `一次回调最多跑了 ${r.maxPerCallback} 帧`);
});

report('WS-FND-880');
