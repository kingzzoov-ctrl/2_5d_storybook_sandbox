/**
 * WS-FND-334 —— G43:进场与重连时,「播种之前」与「播种那一拍」不许上行未播种的位置。
 *
 * ## 病灶(三件事,缺一不可)
 *
 * `main.ts#inputStep` 的顺序是:`predictor.step(cmd)` 取 `p` → 才去读权威姿态、播种 → 上行用 `p`。
 *
 * 1 (a) 未播种也上行:socket open 之后、拿到本连接第一帧权威位置之前,每一拍都把预测器的默认位置
 *   (首连是 (0,0,0))发出去,服务端新刚体在出生点 ⇒ 单包位移几百格 ⇒ `AC:TELEPORT`;
 * 2 (b) 播种那一拍上行的还是 `p`(播种之前取的值),不是播种后的位置;
 * 3 (c) 重连时 store 里还留着**上一条连接**的最后一帧权威姿态,`resetLocalChain` 之后第一拍就拿它播种,
 *   服务端新连接的刚体在出生点 ⇒ 同样一个几十格的跳变包。
 *
 * ## 修法(不做服务端 AC 宽限,不动 TELEPORT_SLACK 等任何判据常量)
 *
 * - (a) 上行门多一个 `seeded`;
 * - (b) 播种分支里 `p = predictor.pos`(`const p` 改 `let p`);
 * - (c) `ClientStateStore.authorityStale`:`resetForNewConnection()`(session 在新连接边界调)置真,
 *   第一帧**真正合入**的权威帧撤销;`inputStep` 读姿态时 `authorityStale === true` ⇒ 当作还没有权威姿态。
 *   只读 `handle.store` 上的一个属性,不引入新的自由标识符(261 / 295 / 300 把 `inputStep` 摘进
 *   固定标识符的 `new Function`,新标识符会让它们 ReferenceError)。
 *
 * ## 判据分工
 *
 *   1 首连:open / welcome / 首帧到达之前一共 0 个上行;
 *   2 播种拍上行播种后的位置,下一拍 = 播种位置 + 一步;
 *   3 重连:新帧到达之前 0 个上行,播种拍上行新连接的出生点而不是旧连接的最后一帧;
 *   4 store:`authorityStale` 的置位 / 撤销时机(空帧、坏包、旧 DELTA 不撤销);
 *   5 桩 handle(无 `authorityStale` 属性,261 / 295 的写法)下照常播种上行;
 *   6 源码钉。
 *
 * 做法与 WS-FND-261 / 295 / 300 同一写法:摘 main.ts 的真源码,`typescript.transpileModule` 去类型,`new Function` 执行;
 * 会话是真 `createSession`(假 socket),store / predictor / mergeCmd / predictParamsOf 都是真的。
 * ⚠️ 诚实边界:摘出来的 `inputStep` 不是真浏览器里的那一份;下行延迟为 0(帧由测试按需喂入)。
 *
 * 运行:`tsx tests/WS-FND-334-seed-gate-uplink.test.ts`(Node 22 不能直接跑 .ts)
 */

import { test, ok, eq, near, report } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { createPlayerState, createRoomState } from '../server/src/net/schema.ts';
import { PROTOCOL_VERSION, encodeDelta, encodeFull } from '../shared/net/delta.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';
import { LocalPredictor, predictParamsOf } from '../client/src/net/predictor.ts';
import type { InputCmd } from '../client/src/net/prediction.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { createSession, type MoveIntent, type SessionHandle } from '../client/src/net/session.ts';
import { mergeCmd } from '../client/src/net/joystick.ts';
import { telegraphCenterOf } from '../client/src/net/telegraph_center.ts';
import { localPlayerZOf } from '../client/src/net/height_placement.ts';
import { FACING_DEFAULT, nextFacing } from '../client/src/net/action_target.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mainRaw = readFileSync(join(ROOT, 'client/src/main.ts'), 'utf8').replace(/\r\n/g, '\n');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const mainCode = strip(mainRaw);

/** 一步的位移 = BASE_MOVE_SPEED × DT(与 `prediction.ts#predictStep` 同式,这里独立算一遍)。 */
const STEP = BASE_MOVE_SPEED * DT;
/** 服务端出生点(与探针 / 真页面读数一致);旧连接的最后一帧权威位置故意取离它很远的另一点。 */
const SPAWN = { x: 256.5, y: 260.5, z: 0 };
const OLD_POS = { x: 279.5625, y: 260.5, z: 0 };

/* ═══════════════════════════ 摘 main.ts 的真代码 ═══════════════════════════ */

/** `inputStep`:摘到 HUD 读数之前(同 WS-FND-261 / 295 / 300),补回收尾的 `};`。 */
function inputStepSource(): string {
  const head = 'const inputStep = ';
  const i = mainRaw.indexOf(head);
  ok(i >= 0 && mainRaw.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const inputStep');
  const tail = 'const near = nearestWildlife(p);';
  const j = mainRaw.indexOf(tail, i);
  ok(j > i, '前提:inputStep 之后有 HUD 读数起点(摘取终点)');
  return `${mainRaw.slice(i, j)}\n  };`;
}

/** `resetLocalChain`:从声明到它自己的收尾 `\n  };`。 */
function resetLocalChainSource(): string {
  const head = 'const resetLocalChain = ';
  const i = mainRaw.indexOf(head);
  ok(i >= 0 && mainRaw.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const resetLocalChain');
  const end = '\n  };';
  const j = mainRaw.indexOf(end, i);
  ok(j > i, '前提:resetLocalChain 有收尾');
  return mainRaw.slice(i, j + end.length);
}

const tsOpts = { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } };
const chainJs = ts.transpileModule(`${resetLocalChainSource()}\n${inputStepSource()}`, tsOpts).outputText;

interface Ctl { x: number; y: number; seq: number }
interface SessionLike { sendMove: (i: MoveIntent) => boolean }
interface Rig {
  inputStep: () => void;
  resetLocalChain: () => void;
  peek: () => { seeded: boolean; localTick: number };
  setSession: (s: SessionLike | null) => void;
  setPlayerId: (id: string | null) => void;
}

/** 把摘出来的两段接上真的纯函数与预测器;只有输入源、摇杆、会话、权威状态读口是桩或真 store。 */
function makeRig(handle: unknown, predictor: LocalPredictor, ctl: Ctl): Rig {
  const input = {
    nextCmd: (): InputCmd => ({ seq: (ctl.seq += 1), moveX: ctl.x, moveY: ctl.y, jump: false }),
    reset: (): void => { ctl.seq = 0; },
  };
  const stick = { vector: () => ({ x: 0, y: 0, magnitude: 0 }), end: (): void => {} };
  const stickUI = { hide: (): void => {} };
  const factory = new Function(
    'mergeCmd', 'input', 'stick', 'stickUI', 'handle', 'predictor', 'predictParamsOf', 'telegraphCenterOf', 'nextFacing',
    'localPlayerZOf', 'DT', 'FACING_DEFAULT',
    `let session = null; let playerId = null; let localTick = 0; let seeded = false;
let facing = { ...FACING_DEFAULT }; let lastAuthPos = null; let stickPointerId = null; let stickTap = null;
${chainJs}
return { inputStep, resetLocalChain, peek: () => ({ seeded, localTick }), setSession: (s) => { session = s; }, setPlayerId: (v) => { playerId = v; } };`,
  );
  return factory(
    mergeCmd, input, stick, stickUI, handle, predictor, predictParamsOf, telegraphCenterOf, nextFacing, localPlayerZOf, DT, FACING_DEFAULT,
  ) as Rig;
}

/* ═══════════════════════════ 真会话 + 假 socket ═══════════════════════════ */

interface FakeSock {
  binaryType: string;
  readyState: number;
  send(d: Uint8Array): void;
  close(): void;
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  fire(type: string, ev?: unknown): void;
}

/** 假 socket:`close()` 不自动 fire('close')(与 WS-FND-167 / 113 同一写法)。 */
function fakeSocket(): FakeSock {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock: FakeSock = {
    binaryType: 'blob',
    readyState: 1,
    send(): void {},
    close(): void { sock.readyState = 3; },
    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const arr = handlers.get(type) ?? [];
      arr.push(fn);
      handlers.set(type, arr);
    },
    fire(type: string, ev?: unknown): void {
      for (const fn of handlers.get(type) ?? []) fn(ev ?? {});
    },
  };
  return sock;
}

const welcomeText = (playerId: string): string => JSON.stringify({
  t: 'welcome', playerId, roomId: 'r334', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-x',
});

/** 服务端裸发的二进制下行帧外面包 1 字节类型头(同 WS-12 的 `binaryFrame`)。 */
function binaryFrame(bytes: Uint8Array): ArrayBuffer {
  const f = new Uint8Array(bytes.length + 1);
  f[0] = 0x02;
  f.set(bytes, 1);
  return f.buffer as ArrayBuffer;
}

/** 把包头那 4 字节 ack 改成指定值(线上编码 = ack + 1;同 WS-FND-113 的 `withAck`)。 */
function withAck(bytes: Uint8Array, ack: number): Uint8Array {
  const b = Uint8Array.from(bytes);
  const v = ack + 1;
  b[6] = v & 0xff;
  b[7] = (v >> 8) & 0xff;
  b[8] = (v >> 16) & 0xff;
  b[9] = (v >> 24) & 0xff;
  return b;
}

/** 一帧全量快照:玩家 `p1` 在 `at`。FULL 不受单调门挡。 */
function fullFrame(tick: number, at: { x: number; y: number; z: number }): Uint8Array {
  const st = createRoomState('r334');
  st.players.push(createPlayerState('p1', { name: '阿珍', x: at.x, y: at.y, z: at.z }));
  return withAck(encodeFull(st, tick).bytes, -1);
}

class Cli {
  readonly socks: FakeSock[] = [];
  readonly store = new ClientStateStore();
  readonly predictor = new LocalPredictor();
  readonly ctl: Ctl = { x: 0, y: 0, seq: 0 };
  /** `inputStep` 每次调 `session.sendMove` 的意图(不论 socket 此刻能不能发)。 */
  readonly moves: MoveIntent[] = [];
  readonly rig: Rig;
  readonly session: SessionHandle;

  constructor() {
    this.rig = makeRig({ store: this.store }, this.predictor, this.ctl);
    this.session = createSession({
      url: 'ws://x/',
      makeSocket: () => { const f = fakeSocket(); this.socks.push(f); return f as never; },
      store: this.store,
      autoReconnectMs: 5,
      connectTimeoutMs: 0,
      handshakeTimeoutMs: 0,
      events: {
        onFrame: () => {},
        /* 与 main.ts 的接线同一句话(334-6 钉源码):重连(epoch > 1)才复位整条本地预测链。 */
        onOpen: (epoch) => { if (epoch > 1) this.rig.resetLocalChain(); },
        onWelcome: (w) => { this.rig.setPlayerId(w.playerId); },
      },
    });
    this.rig.setSession({ sendMove: (i) => { this.moves.push(i); return this.session.sendMove(i); } });
  }

  beat(n = 1): void {
    for (let i = 0; i < n; i += 1) this.rig.inputStep();
  }

  open(i: number): void { this.socks[i]!.fire('open'); }
  welcome(i: number): void { this.socks[i]!.fire('message', { data: welcomeText('p1') }); }
  frame(i: number, tick: number, at: { x: number; y: number; z: number }): void {
    this.socks[i]!.fire('message', { data: binaryFrame(fullFrame(tick, at)) });
  }
}

/* ═══════════════════════════ 1 首连 ═══════════════════════════ */

test('FND334-1 ★★ 首连:open / welcome / 首帧到达之前一共 0 个上行(修前每拍一个 (0,0,0))', () => {
  const c = new Cli();
  c.beat(3);
  eq(c.moves.length, 0, '★★ socket 还没 open:0 个上行');
  c.open(0);
  c.beat(3);
  eq(c.moves.length, 0, '★★ open 之后、welcome 之前:0 个上行');
  c.welcome(0);
  c.beat(3);
  eq(c.moves.length, 0, '★★ welcome 之后、首帧权威姿态之前:0 个上行(修前这 9 拍每拍一个 (0,0,0),单包位移 365.6 格)');
  eq(c.rig.peek().seeded, false, '这几拍都没播种');
  ok(c.moves.every((m) => !(m.x === 0 && m.y === 0)), '没有任何一个上行是未播种的 (0,0)');
  c.session.close();
});

/* ═══════════════════════════ 2 播种拍 ═══════════════════════════ */

test('FND334-2 ★★ 播种那一拍上行播种后的位置;下一拍 = 播种位置 + 一步', () => {
  const c = new Cli();
  c.open(0);
  c.welcome(0);
  c.beat(2);
  c.ctl.x = 1;
  c.frame(0, 10, SPAWN);
  c.beat();
  eq(c.rig.peek().seeded, true, '首帧到达的这一拍完成播种');
  eq(c.moves.length, 1, '★ 播种拍恰好上行 1 个(修前未播种的拍也上行 ⇒ 不止 1 个)');
  eq([c.moves[0]!.x, c.moves[0]!.y, c.moves[0]!.z], [SPAWN.x, SPAWN.y, SPAWN.z],
    '★★ 播种拍上行的是播种后的位置 = 出生点(修前是播种前取的预测器默认位置 (0,0,0))');
  c.beat();
  eq(c.moves.length, 2, '播种之后每拍照发');
  near(Math.hypot(c.moves[1]!.x - SPAWN.x, c.moves[1]!.y - SPAWN.y), STEP, 1e-6, '下一拍 = 播种位置 + 一步(播种后预测照常前推)');
  /* 序号按拍数:播种前 2 拍(未播种、不上行)各消耗 1 个序号,所以播种拍是 3、下一拍是 4;
     期望值写字面量,不从被测实现取。 */
  eq([c.moves[0]!.seq, c.moves[1]!.seq], [3, 4], '命令序号连续(播种前 2 拍不上行但序号照走:播种拍 3、下一拍 4)');
  c.session.close();
});

/* ═══════════════════════════ 3 重连 ═══════════════════════════ */

test('FND334-3 ★★★ 重连:新帧到达之前 0 个上行,播种拍上行新连接的出生点而不是旧连接最后一帧', () => {
  const c = new Cli();
  c.open(0);
  c.welcome(0);
  c.frame(0, 50, OLD_POS);
  c.beat(4);
  eq(c.moves.length, 4, '前置:首连播种后 4 拍各上行 1 个');
  eq(c.moves[0]!.x, OLD_POS.x, '前置:首连播种在旧连接的位置');

  c.session.reconnect();
  c.open(1);
  eq(c.rig.peek().seeded, false, '前置:重连 open 触发 resetLocalChain ⇒ 未播种');
  const before = c.moves.length;
  c.beat(5);
  eq(c.moves.length - before, 0, '★★★ 重连 open 之后、新连接首帧之前 0 个上行(修前第一拍就拿旧连接最后一帧播种并上行,量级 23 格)');
  eq(c.rig.peek().seeded, false, '★★ 没有拿旧连接最后一帧(279.56, 260.5)播种');
  c.welcome(1);
  c.beat(2);
  eq(c.moves.length - before, 0, '★★ 新 welcome 到了、新帧还没到:仍然 0 个上行');

  c.frame(1, 1, SPAWN);
  c.beat();
  eq(c.moves.length - before, 1, '新连接首帧到达的这一拍恰好上行 1 个');
  const m = c.moves[c.moves.length - 1]!;
  eq([m.x, m.y, m.z], [SPAWN.x, SPAWN.y, SPAWN.z], '★★★ 播种拍上行新连接的出生点 (256.5, 260.5, 0),不是旧连接的 (279.56, 260.5)');
  eq(m.seq, 8, '序号从 resetLocalChain 之后重新数:未播种的 5 + 2 拍占 1~7(命令照常进预测器、只是不上行),播种拍是 8(服务端按 seq 记 ack,序号间隙无害)');
  c.session.close();
});

/* ═══════════════════════════ 4 store 的陈旧标记 ═══════════════════════════ */

test('FND334-4 `authorityStale`:新连接边界置真;空帧 / 坏包 / 旧 DELTA 不撤销;第一帧真正合入才撤销;首连不留标记', () => {
  const store = new ClientStateStore();
  eq(store.authorityStale, false, '全新 store 不陈旧(首连前没有旧连接的东西)');
  eq(store.apply(fullFrame(5, OLD_POS)).changed, true, '前置:合入一帧');
  eq(store.authorityStale, false, '正常合入后不陈旧');

  store.resetForNewConnection();
  eq(store.authorityStale, true, '★ 新连接边界:陈旧 = 真(state 里是上一条连接的东西)');
  eq(store.apply(null).changed, false, '空帧');
  eq(store.authorityStale, true, '★ 空帧不撤销');
  eq(store.apply(new Uint8Array([1, 2, 3])).changed, false, '坏包');
  eq(store.authorityStale, true, '★ 坏包不撤销');
  /* 旧 DELTA:tick 不比 store 里已有的(旧连接留下的 5)大 ⇒ 单调门丢弃(stale-frame),这不是「合入」,不撤销陈旧标记。
     没有这一条,「旧 DELTA 也撤销」的改坏没人抓(变异 M09 曾因此存活)。 */
  const prevSt = createRoomState('r334');
  prevSt.players.push(createPlayerState('p1', { name: '阿珍', x: OLD_POS.x, y: OLD_POS.y }));
  const nextSt = createRoomState('r334');
  nextSt.players.push(createPlayerState('p1', { name: '阿珍', x: OLD_POS.x + 1, y: OLD_POS.y }));
  const staleDelta = store.apply(encodeDelta(prevSt, nextSt, 5).bytes);
  eq(staleDelta.changed, false, '旧 DELTA 没合入');
  eq(staleDelta.skipped, 'stale-frame', '归因是 stale-frame(被单调门丢弃)');
  eq(store.authorityStale, true, '★ 旧 DELTA 不撤销(它不是本连接的帧)');
  eq(store.apply(fullFrame(1, SPAWN)).changed, true, '新连接首帧(FULL,tick 比旧的小)被合入');
  eq(store.authorityStale, false, '★ 第一帧真正合入 ⇒ 撤销');
  eq(store.state.players[0]!.x, SPAWN.x, '合入的是新连接的位置');

  store.resetForNewConnection();
  eq(store.authorityStale, true, '再来一次重连:再次置真');
});

/* ═══════════════════════════ 5 桩 handle 兼容 ═══════════════════════════ */

test('FND334-5 桩 handle(store 上没有 authorityStale,261 / 295 的写法)照常播种上行 ⇒ 新门读不到属性时视为不陈旧', () => {
  const me = { id: 'me', x: 10, y: 12, z: 0, stateFlag: 0, carryingEntityId: '' };
  const handle = { store: { state: { players: [me] }, localPlayerId: 'me', lastAckedSeq: -1 } };
  const predictor = new LocalPredictor();
  const rig = makeRig(handle, predictor, { x: 0, y: 0, seq: 0 });
  const sent: MoveIntent[] = [];
  rig.setSession({ sendMove: (i) => { sent.push(i); return true; } });
  rig.setPlayerId('me');
  rig.inputStep();
  eq(rig.peek().seeded, true, '桩 store 有姿态 ⇒ 首拍播种');
  eq(sent.length, 1, '首拍(播种拍)上行 1 个');
  eq([sent[0]!.x, sent[0]!.y], [10, 12], '★ 播种拍上行播种后的位置(修前是 (0,0))');
  rig.inputStep();
  eq(sent.length, 2, '之后每拍照发');
});

/* ═══════════════════════════ 6 源码钉 ═══════════════════════════ */

test('FND334-6 源码钉:上行受 seeded 门;播种分支重取 p;姿态读口受 authorityStale 门;上行点仍唯一;重连复位接线未动', () => {
  ok(/if \(session !== null && !frozen && seeded\) \{/.test(mainCode), '★ (a) 上行门带 `seeded`');
  ok(/let p = predictor\.step\(cmd\);/.test(mainCode), '★ (b) `p` 可重赋(let)');
  ok(/predictor\.reset\(\{ x: pose\.cx, y: pose\.cy, z: authoritativeZ \}\);\s*seeded = true;\s*p = predictor\.pos;/.test(mainCode),
    '★ (b) 播种分支里 `p = predictor.pos`');
  ok(/handle\.store\.authorityStale === true\s*\?\s*null\s*:\s*telegraphCenterOf\(handle\.store\.state, playerId\)/.test(mainCode),
    '★ (c) 姿态读口:新连接未收到过权威帧 ⇒ 当作没有姿态');
  eq((mainCode.match(/session\.sendMove\(/g) ?? []).length, 1, '上行发送点仍唯一(WS-FND-166-14 的口径)');
  ok(/if \(epoch > 1\) resetLocalChain\(\)/.test(mainCode), '重连复位接线仍在(WS-FND-113 的口径)');
  ok(!/\bTELEPORT_SLACK\b|\bSPEED_WINDOW/.test(mainCode), '客户端没有碰服务端判据常量(不做服务端宽限的另一面)');
});

/* ═══════════════════════════ 7~8 对照:「不上行」不能被一个永远不播种的 bug 假装满足 ═══════════════════════════ */

interface StubMe { id: string; x: number; y: number; z: number; stateFlag: number; carryingEntityId: string }

/**
 * 261-c5 同款桩 rig:store 读口只有 `state` / `localPlayerId` / `lastAckedSeq`(没有 `authorityStale`),
 * `players` 由测试按需推入(空数组 = me 缺席 = 权威姿态还没到)。
 */
function stubRig(players: StubMe[]): { rig: Rig; ctl: Ctl; sent: MoveIntent[] } {
  const ctl: Ctl = { x: 0, y: 0, seq: 0 };
  const rig = makeRig({ store: { state: { players }, localPlayerId: 'me', lastAckedSeq: -1 } }, new LocalPredictor(), ctl);
  const sent: MoveIntent[] = [];
  rig.setSession({ sendMove: (i) => { sent.push(i); return true; } });
  rig.setPlayerId('me');
  return { rig, ctl, sent };
}

test('FND334-7 ★★ 对照(261-c5 的另一面):权威姿态到了 ⇒ 首个能播种的那一拍上行播种后的位置,之后命令照常上行', () => {
  const me: StubMe = { id: 'me', x: 10, y: 12, z: 0, stateFlag: 0, carryingEntityId: '' };
  const { rig, ctl, sent } = stubRig([me]);
  ctl.x = 1;
  rig.inputStep();
  eq(rig.peek().seeded, true, '首拍就能播种');
  eq(sent.length, 1, '★ 播种拍上行恰好 1 个(「没播种不上行」不是「永远不上行」)');
  eq([sent[0]!.x, sent[0]!.y, sent[0]!.z], [10, 12, 0], '★★ 播种拍上行的是播种后的位置(不是预测器默认的 (0,0,0),也不是播种之前外推的那一步)');
  for (let k = 1; k <= 5; k += 1) rig.inputStep();
  eq(sent.length, 6, '★★ 之后每拍照常上行(6 拍 6 个)');
  for (let k = 1; k <= 5; k += 1) {
    near(sent[k]!.x, 10 + k * STEP, 1e-6, `第 ${k + 1} 拍 = 播种位置 + ${k} 步`);
    eq(sent[k]!.y, 12, `第 ${k + 1} 拍 y 不变`);
  }
  eq(sent.map((m) => m.seq), [1, 2, 3, 4, 5, 6], '序号连续');
});

test('FND334-8 ★★ 边界:me 缺席若干拍后才出现 ⇒ 出现的那一拍就播种并开始上行,不会永久静默', () => {
  const players: StubMe[] = [];
  const { rig, ctl, sent } = stubRig(players);
  ctl.x = 1;
  for (let i = 0; i < 6; i += 1) rig.inputStep();
  eq(sent.length, 0, '缺席 6 拍:0 个上行');
  eq(rig.peek().seeded, false, '缺席期间不播种');
  eq(rig.peek().localTick, 6, '拍照常走(命令照常进预测器、seq 不断,只是不发)');

  players.push({ id: 'me', x: 20, y: 22, z: 0, stateFlag: 0, carryingEntityId: '' });
  rig.inputStep();
  eq(rig.peek().seeded, true, '★★ 出现的那一拍就播种');
  eq(sent.length, 1, '★★ 出现的那一拍就开始上行(不是永久静默)');
  eq([sent[0]!.x, sent[0]!.y, sent[0]!.z], [20, 22, 0], '★ 上行的是播种后的位置');
  eq(sent[0]!.seq, 7, '序号接着缺席的 6 拍往下数(服务端按 seq 记 ack,序号间隙无害)');
  for (let k = 1; k <= 4; k += 1) rig.inputStep();
  eq(sent.length, 5, '之后每拍照常上行');
  near(sent[4]!.x, 20 + 4 * STEP, 1e-6, '第 5 个 = 播种位置 + 4 步');
});

report('WS-FND-334');
