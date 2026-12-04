/**
 * WS-FND-317 · 客户端预测接入地形碰撞(G34 方向 C)
 *
 * ## 修前的症状(`lane/g34river` 进程内实测,本套件 FND317-5 的 `without` 一路复现同一读数)
 * 摇杆顶着树 / 河岸推时,约每个 tick 一个 `WORLD_REJECTED`(`BLOCKED`)帧加一次预测器重锚:玩家看到原地抖动,上下行流量白白多一份。
 * 根因:服务端 `applyPlayerMove` 带地形碰撞(`slideMove`),而客户端 `predictStep` 是纯运动学,上行带的又是预测器的**绝对位置**。
 *
 * ## 修法(本车道落地的形状)
 * - 服务端握手帧 `welcome` 带 `collision`(只有主世界装配为 true;design / plain 不开地形碰撞,客户端不能无条件加碰撞);
 * - `client/src/net/terrain_cells.ts`:`cellReaderOf(store)`(块没到 ⇒ 开阔平地,**不是**世界外)与 `terrainSlideOf(cellAt)`(包一层 `slideMove`);
 * - `PredictParams.slide?` 由 `predictStep` 在申报点之后调用;`LocalPredictor.setTerrain` 把它并进 `step` 与 `onAuthoritative`(重演)**同一份**生效参数;
 * - `session.ts` 在 welcome 之后单独回调 `onTerrainCollision(w.collision === true)`,`main.ts` 在 `onWelcome` 体外接线。
 *   (`prediction.ts` 仍只有 1 条 import:`WS-07` 把它钉成「唯一依赖是 shared」,所以滑动函数由调用方注入,而不是在里面 import `passable.ts`。)
 *
 * ## 判据
 * | # | 钉什么 | 改坏时怎么红 |
 * | :--- | :--- | :--- |
 * | 1 | `cellReaderOf`:块已到按 `unpackTile` 读对四字段;块边界与负坐标下标对;块未到 ⇒ 开阔平地(非 null) | 下标写成 `bx*16+by` / 块未到返回 null / 负坐标用 `%` |
 * | 2 | `predictStep` 带 `slide`:顶着实心物件 / 深水停住并与 `slideMove` 逐步一致、沿墙滑;不带 `slide` 与改前逐字一致;`z` 不变、冻结与零输入不调用 slide | `predictStep` 忽略 `slide` / 半径写错 |
 * | 3 | 重演同口径:`onAuthoritative` 重演后的位置与「纯逐步预测」一致且不触发校正;`setParams` 逐帧覆盖不丢读口;`reset` 不清读口 | 重演路径不带 slide / `setParams` 清掉读口 |
 * | 4 | 握手:真服务端 welcome 的 `collision`(主世界 true / design、plain false)与 `onTerrainCollision` 回调;缺省 / 非 true ⇒ false;`main.ts` 那一行真代码的行为 | 服务端不发 / 客户端无条件带读口 |
 * | 5 | ★ 与真服务端对账:真 `WorldSim`(主世界)+ 真 `ClientChunkStore`(吃服务端 `terrainDeltaFor` 的真帧)+ 真 `LocalPredictor`:向东 520 包世界拒 0、预测位置与权威位置之差 < 1e-6;**同一测试里去掉 slide 跑一遍,世界拒 ≥ 300** | 任何一环断开 |
 * | 6 | 性能量级:`MAX_PENDING` 满队列一次重演的耗时(只记录,不设阈值) | — |
 *
 * ⚠️ 诚实边界:没有真浏览器画面;块没到的格客户端放行(服务端稀疏块读到的 `EMPTY_TILE` 与「开阔平地」在通行判定上等价,见 FND317-1 / -5 的读数);
 * 世界外由服务端拒、客户端重锚,与改前一样,客户端不知道世界边长也不去猜。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-317-client-terrain-prediction.test.ts
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, near, ok, report, results, test } from '../shared/testing/harness.ts';
import { BaseFluid, Elevation, packTile, type TileFields } from '../shared/types/tile.ts';
import { BASE_MOVE_SPEED, DT, RADIUS_PLAYER, TICK_HZ } from '../shared/types/physics.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { encodeTerrainFrames } from '../shared/net/terrain.ts';
import { slideMove, type CellReader } from '../shared/world/passable.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';
import { DESIGN_SIZE } from '../shared/world/design.ts';

import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { cellReaderOf, terrainSlideOf } from '../client/src/net/terrain_cells.ts';
import { LocalPredictor, MAX_PENDING } from '../client/src/net/predictor.ts';
import {
  ReconcileAction, maxSpeed, normalizeInput, predictStep, type InputCmd,
} from '../client/src/net/prediction.ts';
import { createSession, type WelcomeFrame } from '../client/src/net/session.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';

import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ═══════════════════════════ 夹具 ═══════════════════════════ */

const FLAT: TileFields = { elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, wire: 0, obj: 0, meta: 0 };
const OPEN_CELL = { elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, obj: 0 };

type ChunkSpec = { cx: number; cy: number; at: (wx: number, wy: number) => Partial<TileFields> };

/** 造一个真 `ClientChunkStore`:块经**线上编码**(`encodeTerrainFrames`)再 `applyWire` 落地,与生产同路。 */
function storeOf(chunks: readonly ChunkSpec[]): ClientChunkStore {
  const inputs = chunks.map((c) => {
    const tiles = new Uint32Array(256);
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        tiles[y * 16 + x] = packTile({ ...FLAT, ...c.at(c.cx * 16 + x, c.cy * 16 + y) });
      }
    }
    return { cx: c.cx, cy: c.cy, version: 1, tiles };
  });
  const store = new ClientChunkStore();
  for (const f of encodeTerrainFrames(inputs)) store.applyWire(f);
  return store;
}

/** 覆盖 (0..31, 0..31) 的四块,`at` 决定每格内容。 */
function arena(at: ChunkSpec['at']): ClientChunkStore {
  return storeOf([{ cx: 0, cy: 0, at }, { cx: 1, cy: 0, at }, { cx: 0, cy: 1, at }, { cx: 1, cy: 1, at }]);
}

/** 东墙:x ≥ 10 的格是树(obj 101,`passable.ts` 的 SOLID_NATURAL)。 */
const eastWall = (wx: number): Partial<TileFields> => (wx >= 10 ? { obj: 101 } : {});
/** 南水:y ≥ 8 的格是深水(深层 + 流体基底,没有铺装也没有桥)。 */
const southWater = (_wx: number, wy: number): Partial<TileFields> =>
  (wy >= 8 ? { elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER } : {});

const cmdOf = (seq: number, moveX: number, moveY: number): InputCmd => ({ seq, moveX, moveY, jump: false });
const STEP = BASE_MOVE_SPEED * DT;

/* ═══════════════════════════ 1 读口 ═══════════════════════════ */

/** 每格独一无二、且对 x / y 不对称的图样(只用位运算取块内坐标,不与被测实现共用换算)。 */
const pattern = (wx: number, wy: number): Partial<TileFields> => ({
  elev: (wx & 15) & 3,
  base: (wy & 15) % 10,
  floor: (((wx >> 4) * 5 + (wy >> 4) * 3) & 63),
  obj: 100 + (wy & 15) * 16 + (wx & 15),
});

test('FND317-1a cellReaderOf:块已到 ⇒ 按 unpackTile 读对四个字段(块内行优先、块边界、负坐标)', () => {
  const specs: ChunkSpec[] = [];
  for (const cy of [-2, -1, 0, 1]) for (const cx of [-2, -1, 0, 1]) specs.push({ cx, cy, at: pattern });
  const store = storeOf(specs);
  eq(store.size, 16, '前提:16 块都落地了');
  const read = cellReaderOf(store);
  const probes: [number, number][] = [
    [0, 0], [15, 0], [0, 15], [15, 15], [16, 0], [0, 16], [31, 31], [5, 9], [9, 5],
    [-1, -1], [-16, -16], [-17, 0], [0, -17], [-1, 15], [15, -1], [-32, -32], [-31, 31],
  ];
  for (const [wx, wy] of probes) {
    const want = pattern(wx, wy);
    const got = read(wx, wy);
    ok(got !== null, `(${wx},${wy}) 不应是 null`);
    eq(got, { elev: want.elev!, base: want.base!, floor: want.floor!, obj: want.obj! }, `格 (${wx},${wy})`);
  }
  ok(read(5, 9)!.obj !== read(9, 5)!.obj, '前提:图样对 x / y 不对称(下标写成 bx*16+by 才会被抓)');
});

test('FND317-1b cellReaderOf:块没到 ⇒ 开阔平地,不是 null(与「世界外」分开)', () => {
  const store = storeOf([{ cx: 0, cy: 0, at: pattern }]);
  const read = cellReaderOf(store);
  for (const [wx, wy] of [[100, 100], [-33, 0], [16, 0], [0, 16], [-1, -1], [5000, -5000]] as [number, number][]) {
    eq(read(wx, wy), { ...OPEN_CELL }, `块未到的格 (${wx},${wy})`);
  }
  eq(read(0, 0)!.obj, pattern(0, 0).obj!, '负对照:已到的块仍读真值(不是一律返回平地)');
  eq(new ClientChunkStore().size, 0, '前提:空存储');
  eq(cellReaderOf(new ClientChunkStore())(3, 4), { ...OPEN_CELL }, '空存储里每格都是开阔平地');
});

/* ═══════════════════════════ 2 predictStep ═══════════════════════════ */

test('FND317-2a 不带 slide ⇒ 与改前逐字一致(纯运动学);WS-07 的单帧位移期望原样成立', () => {
  const p = { x: 5, y: 5, z: 1 };
  const a = predictStep(p, cmdOf(1, 1, 0));
  near(a.x, 5 + BASE_MOVE_SPEED * DT, 1e-12, '单帧位移 = 4.5 × 0.03125');
  eq([a.y, a.z], [5, 1], 'y / z 不变');
  const d = normalizeInput(1, 1);
  const b = predictStep(p, cmdOf(2, 1, 1), { speedMul: 2 });
  eq(b, { x: 5 + d.x * maxSpeed(2) * DT, y: 5 + d.y * maxSpeed(2) * DT, z: 1 }, '斜向 + 倍率:与改前公式逐位相同');
  eq(predictStep(p, cmdOf(3, 1, 0), { slide: undefined }), a, '`slide: undefined` 等同没传');
  eq(predictStep(p, cmdOf(4, 0, 0)), p, '零输入原样');
  eq(predictStep(p, cmdOf(5, 1, 0), { frozen: true }), p, '冻结原样');
});

test('FND317-2b 带 slide:先算申报点,再把 slide(起点, 申报点, p.z) 的落点当结果;z 不变;冻结 / 零输入不调用', () => {
  const calls: number[][] = [];
  const slide = (x0: number, y0: number, x1: number, y1: number, z: number): { x: number; y: number } => {
    calls.push([x0, y0, x1, y1, z]);
    return { x: 1.25, y: 2.5 };
  };
  const p = { x: 5, y: 6, z: 3 };
  const r = predictStep(p, cmdOf(1, 1, 0), { slide });
  eq(r, { x: 1.25, y: 2.5, z: 3 }, '落点取 slide 的 x / y;z 沿用 p.z');
  eq(calls, [[5, 6, 5 + STEP, 6, 3]], 'slide 收到 起点 / 申报点 / 身体高度');
  predictStep(p, cmdOf(2, 0, 0), { slide });
  predictStep(p, cmdOf(3, 1, 0), { slide, frozen: true });
  eq(calls.length, 1, '零输入与冻结都不调用 slide');
});

test('FND317-2c 顶着实心物件停住,且与 slideMove 逐步一致;斜推时沿墙滑', () => {
  const read = cellReaderOf(arena(eastWall));
  const slide = terrainSlideOf(read);
  let p = { x: 5.5, y: 5.5, z: 0 };
  for (let i = 1; i <= 60; i += 1) {
    const want = slideMove(p.x, p.y, p.x + STEP, p.y, RADIUS_PLAYER, p.z, read);
    p = predictStep(p, cmdOf(i, 1, 0), { slide });
    eq([p.x, p.y], [want.x, want.y], `第 ${i} 步与 slideMove 逐步一致`);
  }
  ok(p.x <= 10 - RADIUS_PLAYER + 1e-9, `x=${p.x} 不进树格(半径 ${RADIUS_PLAYER})`);
  ok(p.x > 9, `x=${p.x} 贴到了树边(不是半路停住)`);
  eq(p.y, 5.5, '正东推,y 不变');
  let q = { x: 5.5, y: 5.5, z: 0 };
  for (let i = 1; i <= 80; i += 1) q = predictStep(q, cmdOf(i, 1, 1), { slide });
  ok(q.x <= 10 - RADIUS_PLAYER + 1e-9 && q.x > 9, `斜推:x=${q.x} 停在树边`);
  ok(q.y > 7, `斜推:y=${q.y} 沿墙继续滑(没有被一并钉死)`);
  let free = { x: 5.5, y: 5.5, z: 0 };
  for (let i = 1; i <= 60; i += 1) free = predictStep(free, cmdOf(i, 1, 0));
  ok(free.x > 10, `负对照:同样 60 步不带 slide ⇒ x=${free.x} 穿过了树`);
});

test('FND317-2d 深水挡路:顶着河岸停住;往低处 / 平地走不受影响', () => {
  const read = cellReaderOf(arena(southWater));
  const slide = terrainSlideOf(read);
  let p = { x: 5.5, y: 4.5, z: 0 };
  for (let i = 1; i <= 60; i += 1) p = predictStep(p, cmdOf(i, 0, 1), { slide });
  ok(p.y <= 8 - RADIUS_PLAYER + 1e-9 && p.y > 7, `向南推:y=${p.y} 停在水边`);
  eq(p.x, 5.5, 'x 不变');
  let q = { x: 5.5, y: 4.5, z: 0 };
  for (let i = 1; i <= 40; i += 1) q = predictStep(q, cmdOf(i, 1, 0), { slide });
  near(q.x, 5.5 + 40 * STEP, 1e-9, '沿岸向东走不受影响');
});

/* ═══════════════════════════ 3 预测器:重演同口径 ═══════════════════════════ */

test('FND317-3a 重演与逐步预测同口径:onAuthoritative 重演后位置 = 纯逐步结果,且不触发校正', () => {
  const slide = terrainSlideOf(cellReaderOf(arena(eastWall)));
  const pr = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  pr.setTerrain(slide);
  const cmds: InputCmd[] = [];
  for (let i = 1; i <= 40; i += 1) { const c = cmdOf(i, 1, 0); cmds.push(c); pr.step(c); }
  const stuck = pr.pos.x;
  ok(stuck <= 10 - RADIUS_PLAYER + 1e-9, `前提:40 步后预测已顶在树边(x=${stuck})`);

  /* 权威位置取「服务端处理完前 20 条」的落点 = 预测器自己前 20 步的结果:真服务端的权威位置一定落在同一条步长格点上,
     随手取 7.0 会与预测差零点几步,被 0.05 的校正死区吞掉,测不到「重演同口径」。 */
  const authPr = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  authPr.setTerrain(slide);
  for (const c of cmds.filter((x) => x.seq <= 20)) authPr.step(c);
  const auth = { ...authPr.pos };
  const rest = cmds.filter((c) => c.seq > 20);
  let want = { ...auth };
  for (const c of rest) want = predictStep(want, c, { slide });
  ok(want.x < auth.x + rest.length * STEP - 0.1, `前提:纯逐步重演也被树挡住(${want.x} < ${auth.x + rest.length * STEP})`);

  const r = pr.onAuthoritative({ ...auth, ackedSeq: 20 });
  eq(pr.pendingCount, 20, '剪掉 seq ≤ 20 的命令');
  eq(r.action, ReconcileAction.IGNORE, '重演与逐步预测同口径 ⇒ 落在死区内,不校正');
  near(pr.pos.x, want.x, 1e-12, '重演位置 = 纯逐步位置');
  near(pr.pos.x, stuck, 1e-12, '位置没有被重演拉离树边');
});

test('FND317-3b 读口与 setParams 合成:逐帧 setParams 覆盖不丢读口;reset 不清读口;setTerrain(null) 才撤', () => {
  const slide = terrainSlideOf(cellReaderOf(arena(eastWall)));
  const run = (pr: LocalPredictor, n: number): number => {
    for (let i = 1; i <= n; i += 1) pr.step(cmdOf(i, 1, 0));
    return pr.pos.x;
  };
  const a = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  a.setTerrain(slide);
  for (let i = 0; i < 5; i += 1) a.setParams({ speedMul: 2 });
  ok(run(a, 80) <= 10 - RADIUS_PLAYER + 1e-9, '主循环每帧 setParams 之后读口仍在(倍率 2 也停得住)');
  eq(a.lastParams, { speedMul: 2 }, '读口不混进 lastParams(它只回显喂进来的参数)');

  const b = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  b.setTerrain(slide);
  b.reset({ x: 5.5, y: 5.5, z: 0 });
  ok(run(b, 80) <= 10 - RADIUS_PLAYER + 1e-9, 'reset(首个权威帧播种)之后读口仍在:welcome 早于播种');

  const c = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  c.setTerrain(slide);
  c.setTerrain(null);
  ok(run(c, 80) > 10, 'setTerrain(null) ⇒ 回到纯运动学');

  const d = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  ok(run(d, 80) > 10, '没有 setTerrain ⇒ 与改前一致(纯运动学)');
});

/* ═══════════════════════════ 4 握手 ═══════════════════════════ */

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

function fakeSocket() {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock = {
    binaryType: 'blob',
    readyState: 1,
    send(): void { /* 不关心上行 */ },
    close(): void { sock.readyState = 3; },
    addEventListener(t: string, fn: (ev: never) => void): void {
      if (!handlers.has(t)) handlers.set(t, []);
      handlers.get(t)!.push(fn as (ev: unknown) => void);
    },
  };
  const fire = (t: string, ev: unknown): void => {
    let payload = ev;
    if (t === 'message') {
      /* 与 WS-12 的假 socket 同口径:会话把 binaryType 设成 'arraybuffer' 后原样给 ArrayBuffer(同步路径);
         无条件包 Blob 会走异步解码,同步断言读到的就是空回调序列。 */
      const d = (ev as { data: ArrayBuffer }).data;
      payload = { data: sock.binaryType === 'arraybuffer' ? d : new Blob([d]) };
    }
    for (const h of handlers.get(t) ?? []) h(payload);
  };
  return { sock, fire };
}

function textFrame(obj: unknown): ArrayBuffer {
  const body = new TextEncoder().encode(JSON.stringify(obj));
  const f = new Uint8Array(body.length + 1);
  f[0] = 0x01;
  f.set(body, 1);
  return f.buffer as ArrayBuffer;
}

/** 假 socket + 真会话:喂一帧 welcome,收集 `onTerrainCollision` 的回调序列。 */
function collisionEventsFor(welcome: Record<string, unknown>): boolean[] {
  const { sock, fire } = fakeSocket();
  const events: boolean[] = [];
  createSession({
    url: 'ws://x/', makeSocket: () => sock as never, store: new ClientStateStore(),
    events: { onFrame: () => {}, onTerrainCollision: (on) => { events.push(on); } },
  });
  fire('open', {});
  fire('message', { data: textFrame({ t: 'welcome', playerId: 'p1', roomId: 'r', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-a', ...welcome }) });
  return events;
}

test('FND317-4a 会话:welcome.collision 缺省 / 非 true ⇒ false;为 true ⇒ true;版本不符的握手不回调', () => {
  eq(collisionEventsFor({ collision: true }), [true], 'collision:true ⇒ true');
  eq(collisionEventsFor({ collision: false }), [false], 'collision:false ⇒ false');
  eq(collisionEventsFor({}), [false], '老服务端不发该键 ⇒ false(与改前逐字一致)');
  eq(collisionEventsFor({ collision: 'yes' }), [false], '非布尔 true ⇒ false');
  eq(collisionEventsFor({ collision: 1 }), [false], '数字 1 ⇒ false(只认字面 true)');
  eq(collisionEventsFor({ collision: true, protocolVersion: PROTOCOL_VERSION + 1 }), [], '版本不符 ⇒ 握手失败,不回调');
});

test('FND317-4b main.ts 接线:onTerrainCollision 恰一处、在 onWelcome 体外;那一行的真代码按标志挂 / 撤读口', () => {
  const main = readFileSync(join(ROOT, 'client', 'src', 'main.ts'), 'utf8');
  const lines = main.split('\n').filter((l) => /^\s*onTerrainCollision:/.test(l));
  eq(lines.length, 1, 'main.ts 里恰有一条 onTerrainCollision 属性');
  const wStart = main.indexOf('        onWelcome: (w) => {\n');
  const wEnd = main.indexOf('\n        },', wStart);
  ok(wStart >= 0 && wEnd > wStart, '前提:能摘出 onWelcome 体(WS-FND-305 同口径)');
  ok(!main.slice(wStart, wEnd).includes('setTerrain'), '读口接线不落进 onWelcome 体(那里被 305 / 294 的夹具与文本钉着)');
  ok(main.includes("./net/terrain_cells.ts"), 'main.ts 引用了 terrain_cells');

  /* 摘那一行真代码执行(它是纯 JS:参数没有类型标注)。 */
  const factory = new Function('predictor', 'terrainSlideOf', 'cellReaderOf', 'chunkStore', `return ({\n${lines[0]!}\n});`);
  const store = arena(eastWall);
  const pr = new LocalPredictor({ x: 5.5, y: 5.5, z: 0 });
  const h = factory(pr, terrainSlideOf, cellReaderOf, store) as { onTerrainCollision: (on: boolean) => void };
  const walk = (): number => {
    pr.reset({ x: 5.5, y: 5.5, z: 0 });
    for (let i = 1; i <= 80; i += 1) pr.step(cmdOf(i, 1, 0));
    return pr.pos.x;
  };
  ok(walk() > 10, '握手前(没挂读口)⇒ 纯运动学');
  h.onTerrainCollision(true);
  ok(walk() <= 10 - RADIUS_PLAYER + 1e-9, 'collision=true ⇒ 挂上读口,顶在树边');
  h.onTerrainCollision(false);
  ok(walk() > 10, '重连后的新 welcome 为 false ⇒ 按最新一帧覆盖,读口撤掉');
  h.onTerrainCollision(true);
  ok(walk() <= 10 - RADIUS_PLAYER + 1e-9, '再来一帧 true ⇒ 再挂上');
});

type Handshake = { welcome: WelcomeFrame; events: boolean[] };

/** 真服务端 + 真 WebSocket + 真会话:取握手帧与 `onTerrainCollision` 回调。 */
async function handshakeOf(a: ReturnType<typeof assemble>, userId: string): Promise<Handshake> {
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs: 20 });
  let welcome: WelcomeFrame | null = null;
  const events: boolean[] = [];
  const url = `ws://127.0.0.1:${srv.port}/ws?userId=${encodeURIComponent(userId)}`
    + `&token=${encodeURIComponent(a.runtime.issueJoinToken(userId))}`;
  const session = createSession({
    url, store: new ClientStateStore(),
    events: { onFrame: () => {}, onWelcome: (w) => { welcome = w; }, onTerrainCollision: (on) => { events.push(on); } },
  });
  try {
    for (let i = 0; i < 400 && welcome === null; i += 1) await sleep(25);
    if (welcome === null) throw new Error('10 秒内没收到 welcome');
    return { welcome, events };
  } finally {
    try { session.close(); } catch { /* 已关 */ }
    await srv.close();
  }
}

/* ═══════════════════════════ 5 与真服务端对账 ═══════════════════════════ */

const FRAME_MS = 1000 / TICK_HZ;
const PACKETS = 520;

type Drive = {
  worldRejects: number; acRejects: number; roomWorldRejects: number;
  maxDiff: number; diffOver: number; finalX: number; finalY: number; chunks: number; collisionOn: boolean;
};

/** 进程内驱动生产装配(主世界):每包「预测器走一步 → 上行预测位置 → `applyMove`」,与 `main.ts#inputStep` 同构。 */
function driveEast(withTerrain: boolean): Drive {
  const fc = fixedClock(1_700_000_000_000);
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, mobs: false, clock: fc.clock });
  const host = a.host;
  const rt = a.runtime;
  rt.join({ userId: 'p1' });
  host.addPlayer?.('p1', SPAWN_POINT.x + 0.5, SPAWN_POINT.y + 0.5);
  rt.step(null);
  host.advance?.(1);
  const pos = (): { x: number; y: number; z: number } => {
    const p = host.playerPosition?.('p1');
    if (p === null || p === undefined) throw new Error('权威位置读不到');
    return { x: p.x, y: p.y, z: p.z ?? 0 };
  };

  /* 块走生产出块路径:`terrainDeltaFor`(从玩家脚下由近到远)→ 线上字节 → `ClientChunkStore.applyWire`。 */
  const store = new ClientChunkStore();
  for (const f of rt.terrainDeltaFor({}, 'p1').frames) store.applyWire(f);

  const pr = new LocalPredictor(pos());
  if (withTerrain) pr.setTerrain(terrainSlideOf(cellReaderOf(store)));

  let ack = -1;
  let worldRejects = 0;
  let acRejects = 0;
  let maxDiff = 0;
  let diffOver = 0;
  for (let n = 0; n < PACKETS; n += 1) {
    fc.advance(FRAME_MS);
    rt.step(null);
    const seq = n + 1;
    const sent = pr.step(cmdOf(seq, 1, 0));
    const v = rt.applyMove('p1', { tick: rt.state.meta.tick, x: sent.x, y: sent.y, z: sent.z });
    const after = pos();
    const diff = Math.hypot(sent.x - after.x, sent.y - after.y);
    if (diff > maxDiff) maxDiff = diff;
    if (diff > 1e-6) diffOver += 1;
    if (v.worldRejected === true) {
      worldRejects += 1;
      pr.onRejected({ seq, corrected: v.corrected });
    } else if (v.allowed === false) {
      acRejects += 1;
    } else {
      ack = seq;
    }
    pr.onAuthoritative({ x: after.x, y: after.y, z: after.z, ackedSeq: ack });
  }
  const end = pos();
  return {
    worldRejects, acRejects, roomWorldRejects: rt.worldMoveRejects, maxDiff, diffOver,
    finalX: end.x, finalY: end.y, chunks: store.size, collisionOn: rt.terrainCollisionOn(),
  };
}

test('FND317-5 ★★ 与真服务端对账:带读口向东 520 包 ⇒ 世界拒 0、预测 = 权威;同一测试里去掉读口 ⇒ 世界拒 ≥ 300(判据有牙)', () => {
  const t0 = Date.now();
  const withSlide = driveEast(true);
  const without = driveEast(false);
  console.log(`[FND317-5] 读数(含 ${Date.now() - t0}ms)带读口 ${JSON.stringify(withSlide)}`);
  console.log(`[FND317-5] 读数 去掉读口 ${JSON.stringify(without)}`);

  ok(withSlide.collisionOn && without.collisionOn, '前提:主世界装配的服务端开着地形碰撞');
  ok(withSlide.chunks > 100, `前提:真块已灌进客户端存储(${withSlide.chunks} 块)`);
  eq(withSlide.worldRejects, 0, '带读口:520 包世界拒 0');
  eq(withSlide.roomWorldRejects, 0, '带读口:房间侧 worldMoveRejects 也是 0');
  eq(withSlide.acRejects, 0, '带读口:反作弊拒 0');
  ok(withSlide.maxDiff < 1e-6, `带读口:每包预测位置与权威位置之差最大 ${withSlide.maxDiff} < 1e-6`);
  eq(withSlide.diffOver, 0, '带读口:没有一包预测与权威分叉');

  ok(without.worldRejects >= 300, `去掉读口(= 现状):世界拒 ${without.worldRejects} ≥ 300`);
  eq(without.roomWorldRejects, without.worldRejects, '去掉读口:房间计数与客户端收到的拒收一致');
  eq(without.acRejects, 0, '去掉读口:仍然没有反作弊拒收(拒因是地形,不是反作弊)');
  ok(without.diffOver >= 300, `去掉读口:预测与权威分叉的包 ${without.diffOver} ≥ 300`);

  near(withSlide.finalX, without.finalX, 1e-6, '两种预测停在同一个点(都是服务端那一份 slideMove 的落点)');
  near(withSlide.finalY, without.finalY, 1e-6, 'y 也一致');
  ok(withSlide.finalX > SPAWN_POINT.x + 5, `前提:确实走了一段(终点 x=${withSlide.finalX})`);
});

/* ═══════════════════════════ 6 性能量级 ═══════════════════════════ */

test('FND317-6 性能量级(只记录,不设阈值):MAX_PENDING 满队列一次重演的耗时', () => {
  const slide = terrainSlideOf(cellReaderOf(arena(eastWall)));
  const mk = (withTerrain: boolean): LocalPredictor => {
    const pr = new LocalPredictor({ x: 2.5, y: 5.5, z: 0 });
    if (withTerrain) pr.setTerrain(slide);
    for (let i = 1; i <= MAX_PENDING; i += 1) pr.step(cmdOf(i, 1, 0.3));
    return pr;
  };
  const time = (withTerrain: boolean): number => {
    const pr = mk(withTerrain);
    const N = 200;
    const t0 = performance.now();
    for (let i = 0; i < N; i += 1) pr.onAuthoritative({ x: 2.5, y: 5.5, z: 0 });
    return (performance.now() - t0) / N;
  };
  eq(mk(true).pendingCount, MAX_PENDING, '前提:队列满');
  const withMs = time(true);
  const withoutMs = time(false);
  console.log(`[FND317-6] 一次重演(${MAX_PENDING} 条待确认):带读口 ${withMs.toFixed(3)} ms,纯运动学 ${withoutMs.toFixed(3)} ms`);
  ok(Number.isFinite(withMs) && Number.isFinite(withoutMs), '读数有效');
});

/* ═══════════════════════════ 异步区:真服务端握手 ═══════════════════════════ */

async function main(): Promise<void> {
  await atest('FND317-4c ★ 真服务端握手:主世界 welcome.collision === true,回调为 [true]', async () => {
    const a = assemble({ roomId: 'r317o', ownerId: 'o', clock: fixedClock(0), overworld: true, memory: true, db: null, archiveSink: null, mobs: false });
    const h = await handshakeOf(a, 'u317');
    eq(h.welcome.collision, true, '主世界装配:服务端地形碰撞开 ⇒ welcome.collision 为 true');
    eq(h.events, [true], 'onTerrainCollision 回调一次,值 true');
  });
  await atest('FND317-4d ★ 真服务端握手:design / plain 装配 welcome.collision === false(服务端不开碰撞,客户端不能更严)', async () => {
    const d = assemble({ roomId: 'r317d', ownerId: 'o', clock: fixedClock(0), sizeCells: DESIGN_SIZE, design: true, mobs: false });
    const hd = await handshakeOf(d, 'u317d');
    eq(hd.welcome.collision, false, 'design 世界');
    eq(hd.events, [false], 'design:回调值 false');
    const p = assemble({ roomId: 'r317p', ownerId: 'o', clock: fixedClock(0), sizeCells: 64 });
    const hp = await handshakeOf(p, 'u317p');
    eq(hp.welcome.collision, false, 'plain 世界');
    eq(hp.events, [false], 'plain:回调值 false');
  });
}

await main();
/* ⚠️ `report()` 必须在异步区**之后** —— 否则计数只统计「跑完的那部分」。 */
report('WS-FND-317');
