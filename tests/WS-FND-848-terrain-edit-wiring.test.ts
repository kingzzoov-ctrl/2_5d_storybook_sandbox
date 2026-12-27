/**
 * WS-FND-848:进场地图还没发完时放一块方块,改过的区块要赶在整张图前面到客户端。
 *
 * 847 只验插队函数本身;这里走生产装配 + 真服务端 + 真会话,钉住「队列没发完也照查变更」这条接线。
 * 改前实测(2026-12-27):放置回执在第 8.7 秒,方块到第 14.8 秒才到,排在整张进场地图后面。
 */
import { ok, report, test } from '../shared/testing/harness.ts';
import { decodeTerrainFrame, isTerrainFrame } from '../shared/net/terrain.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';
import { createSession } from '../client/src/net/session.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
/* 主世界 512×512 格,切成 32×32 = 1024 块,每块 16 格。 */
const CHUNK_CELLS = 16;
const TOTAL_CHUNKS = 1024;

const seen = new Set<string>();
/* 每次重发:哪一块、当时进场图已经收到几块。 */
const resent: { key: string; after: number }[] = [];

const NativeWebSocket = globalThis.WebSocket;
class TappedWebSocket extends NativeWebSocket {
  constructor(...args: ConstructorParameters<typeof NativeWebSocket>) {
    super(...args);
    this.addEventListener('message', (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(ev.data);
      if (!isTerrainFrame(bytes)) return;
      for (const c of decodeTerrainFrame(bytes).chunks) {
        const key = `${c.cx},${c.cy}`;
        if (seen.has(key)) resent.push({ key, after: seen.size });
        seen.add(key);
      }
    });
  }
}

const a = assemble({
  overworld: true, memory: true, db: null, archiveSink: null, mobs: false,
  clock: fixedClock(1_700_000_000_000).clock,
});
const userId = 'p848';
const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs: 20 });
globalThis.WebSocket = TappedWebSocket;
const session = createSession({
  url: `ws://127.0.0.1:${srv.port}/ws?userId=${userId}&token=${encodeURIComponent(a.runtime.issueJoinToken(userId))}`,
  store: new ClientStateStore(),
  events: { onFrame: () => {} },
});

let before = 0;
let placedKey = '';
try {
  for (let i = 0; i < 400 && seen.size === 0; i += 1) await sleep(25);
  before = seen.size;
  const world = a.host as unknown as { placeBlock(x: number, y: number, objId: number): { ok: boolean } };
  for (let dx = 3; dx <= 12 && placedKey === ''; dx += 1) {
    const x = Math.floor(SPAWN_POINT.x) + dx;
    const y = Math.floor(SPAWN_POINT.y);
    if (world.placeBlock(x, y, 106).ok) placedKey = `${Math.floor(x / CHUNK_CELLS)},${Math.floor(y / CHUNK_CELLS)}`;
  }
  for (let i = 0; i < 1600 && placedKey !== '' && !resent.some((r) => r.key === placedKey); i += 1) await sleep(25);
} finally {
  session.close();
  await srv.close();
  globalThis.WebSocket = NativeWebSocket;
}

test('FND848-1 前提:放方块时进场地图只到了一小部分,方块也放成了', () => {
  ok(before > 0 && before < TOTAL_CHUNKS / 2, `放置前已收 ${before} 块`);
  ok(placedKey !== '', '出生点旁找到了能放的格子');
});

test('FND848-2 ★ 改过的区块不等整张图发完就到客户端', () => {
  const hit = resent.find((r) => r.key === placedKey);
  ok(hit !== undefined, '客户端收到了改过的区块');
  ok(hit!.after < TOTAL_CHUNKS / 2, `收到时进场图已到 ${hit!.after}/${TOTAL_CHUNKS} 块`);
});

report('WS-FND-848');
