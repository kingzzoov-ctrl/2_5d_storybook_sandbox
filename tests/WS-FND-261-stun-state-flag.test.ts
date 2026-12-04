/**
 * WS-FND-261 · 眩晕 / 被困时:服务端把身体状态投影进 `stateFlag`,客户端据此冻结命令并停发 MOVE。
 *
 * ## 症状(WS-FND-258 取证)
 *
 * 被整蛊的一方浏览器里收到 141 条 `{"t":"reject","kind":"MOVE","code":"WORLD_REJECTED"}`,
 * 逐条都是 `WORLD:STUNNED`(两次整蛊 × 约 70 条);真 WS 探针复现 76~80 条 / 次。
 *
 * ## 根因(代码层)
 *
 * 眩晕判据没有错:`world_sim.ts#applyPlayerMove` 读 `vitals.stunOf > 0`,与眩晕写入同源,期满后放行。
 * 错在**客户端不知情**:服务端除 schema 默认值外没有任何 `stateFlag` 写入点,
 * 所以 `predictor.ts#predictParamsOf` 的 `frozen`(读 `MOVE_BLOCKING_FLAGS`)永远是 false,
 * 而 `main.ts#inputStep` 又无条件 `session.sendMove` ⇒ 眩晕期间每个 tick 一条 MOVE、每条换一条 reject。
 *
 * ## 修法(三处,缺一不可)
 *
 * 1 `world_sim.ts#bodyStateOf`:STUNNED / BUBBLED / NORMAL,真值与移动闸逐条同源;
 * 2 `room.ts#projectPlayer` 的 stateFlag 投影段(契约 §2.3 的 8 个交集字段之外新增的一个字段,不是第 8 段):把它投影进 `stateFlag`(下标取自 `STATE_FLAG_NAMES`,不手抄);
 * 3 `main.ts#inputStep`:冻结时**把命令清零**并且**不 sendMove**。
 *    ⚠️ 只停发不清零更糟:冻结期间没发出去的命令仍留在预测器的待确认队列里,解冻那一帧整批重演
 *    ⇒ 预测领先权威 ⇒ 每包判 TELEPORT。所以「清零」不能省(判据 c 的解冻首包位置 + d 的源码判据)。
 *
 * ## 本套件守什么
 *
 *   a 服务端快照:整蛊 ⇒ 受害者 `stateFlag` = STUNNED(2),期满回 NORMAL(0);227 泡泡第 3 发 ⇒ BUBBLED(3),期满回 NORMAL;
 *     逐帧与 `vitals.stunOf` / `liveBubbleOf` 一致;其余玩家一直是 NORMAL;`projectPlayer` 纯函数的四种输入
 *   b 真 WS(`startWsServer` 端口 0 + 真 `createSession` + 真 `ClientStateStore` + 真 `LocalPredictor`,
 *     `inputStep` 是**从 main.ts 摘出来执行**的真代码):乙被整蛊一次,收到的 WORLD_REJECTED 帧数不超过小上限;
 *     乙一直按住方向键的变体:解冻后零 AC 违规、位置真的往前走
 *   c 客户端行为:冻结集内的 4 个状态不 sendMove、命令清零、seq 不断;非冻结态照发;解冻首包不「瞬移」;
 *     冻结期间朝向仍跟随输入(见下);`?server=off`(session 为 null)不抛
 *   d 源码接线:`bodyStateOf` / `projectPlayer` / `simReadView` / `inputStep` 的接线文本
 *
 * ## 取舍:冻结期间朝向仍跟随输入
 *
 * `inputStep` 里 `nextFacing` 也读命令。若直接把「清零后的命令」喂给它,眩晕期间朝向就不再跟随按键
 * (回落到权威位移 / 保持上一次)。本修法**让 `nextFacing` 继续读未清零的原始输入**:
 * 修前眩晕时转向本来就生效,本车道的目标是「别再上行」,不是「顺手改转向手感」;
 * 代价是眩晕时仍能原地转向(也就仍能改变 `cellInFront` 的目标格)。服务端攻击闸会拒眩晕者(`world_sim.ts` 里两处读 `vitals.stunOf`,
 * 约 3294 与 3531 行);放置动作的服务端闸没有核实(`net/actions/*.ts` 里没有眩晕判断,`stunOf` 的其余读点是举起 / 整蛊 / 移动),
 * 所以眩晕期间能否放置本车道不下结论。
 *
 * ⚠️ 诚实边界:b 是真 WS + 真会话 + 真预测器,但 `inputStep` 是摘出来在 Node 里跑的,不是真浏览器;
 *    没有真浏览器读数。读数一律是本机回环(下行延迟 ≈ 0),真公网下行延迟更大时漏过的条数更多(见 b 的上限依据)。
 *
 * 运行:`tsx tests/WS-FND-261-stun-state-flag.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { assemble } from '../server/src/index.ts';
import { RoomAction, projectPlayer, type PlayerProjection, type SimReadView } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { WORLD_SIZE } from '../shared/world/overworld.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';
import { STATE_FLAG_NAMES } from '../shared/types/wire.ts';
import { createSession, type MoveIntent, type RejectFrame, type SessionHandle } from '../client/src/net/session.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { LocalPredictor, MOVE_BLOCKING_FLAGS, predictParamsOf } from '../client/src/net/predictor.ts';
import type { InputCmd } from '../client/src/net/prediction.ts';
import { mergeCmd } from '../client/src/net/joystick.ts';
import { telegraphCenterOf } from '../client/src/net/telegraph_center.ts';
import { localPlayerZOf } from '../client/src/net/height_placement.ts';
import { FACING_DEFAULT, nextFacing } from '../client/src/net/action_target.ts';

let total = 0;
let passed = 0;

function eq<T>(actual: T, expected: T, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${what}:期望 ${JSON.stringify(expected)},实得 ${JSON.stringify(actual)}`);
  }
}

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(what);
}

const asyncQueue: Array<{ name: string; fn: () => Promise<void> }> = [];
function ta(name: string, fn: () => Promise<void>): void {
  asyncQueue.push({ name, fn });
}
async function runAsyncQueue(): Promise<void> {
  console.log('[WS-FND-261] 眩晕 / 被困:stateFlag 投影 + 客户端冻结停发 MOVE');
  for (const { name, fn } of asyncQueue) {
    total += 1;
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(f: () => boolean, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error(`超时:${what}`);
    await sleep(20);
  }
}

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

/* 期望值不从被测实现取:BodyState 七态的下标写成字面量,并在 a0 与词表对账。 */
const IDX_NORMAL = 0;
const IDX_STUNNED = 2;
const IDX_BUBBLED = 3;

/* ═══════════════════════════ a 服务端快照 ═══════════════════════════ */

type Rt = ReturnType<typeof assemble>['runtime'];

interface SimX {
  physics: { bodies: Map<string, unknown> };
  lastMoveRejection: string | null;
}
const simX = (sim: WorldSim): SimX => sim as unknown as SimX;

function scene(users: readonly string[]): { rt: Rt; sim: WorldSim } {
  const a = assemble({
    roomId: 'r_stun261', ownerId: users[0]!, sizeCells: 24, mobs: true, memory: true, db: null, archiveSink: null,
  });
  for (const u of users) a.runtime.join({ userId: u });
  const sim = a.host as unknown as WorldSim;
  /* 入场会发起始背包(占容量)⇒ 判据以「空背包」为前提,先清掉(与 WS-FND-53 同一写法)。 */
  for (const u of users) {
    for (const id of a.runtime.authoritativeItemIds(u)) {
      a.runtime.applyInventory(u, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(u, id) }] });
    }
  }
  for (const u of users) if (!simX(sim).physics.bodies.has(u)) sim.addPlayer(u, 12.5, 12.5);
  sim.setPlayerPos(users[0]!, 12.5, 12.5);
  sim.setPlayerPos(users[1]!, 13.5, 12.5);
  if (users[2] !== undefined) sim.setPlayerPos(users[2], 20.5, 12.5);
  return { rt: a.runtime, sim };
}

function giveItem(rt: Rt, user: string, itemId: number, n: number): void {
  const source = `seed:${itemId}`;
  rt.grantItemSource(user, source);
  const r = rt.applyInventory(user, { ops: [{ itemId, delta: n, source }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}`);
}

const flagOf = (rt: Rt, id: string): number => {
  const p = rt.state.players.find((x) => x.id === id);
  if (p === undefined) throw new Error(`快照里没有玩家 ${id}`);
  return p.stateFlag;
};

interface Frame { stunSec: number; trapped: boolean; flags: Record<string, number> }

/** 先造出效果,再逐帧推进房间(`rt.step()` = 世界推进 + 投影),直到效果消失后再多走 3 帧。 */
function timeline(kind: 'stun' | 'bubble'): Frame[] {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  const snap = (): Frame => ({
    stunSec: sim.vitals.stunOf('p2'),
    trapped: sim.liveBubbleOf('p2').trapSec > 0,
    flags: { p1: flagOf(rt, 'p1'), p2: flagOf(rt, 'p2'), p3: flagOf(rt, 'p3') },
  });
  if (kind === 'stun') {
    giveItem(rt, 'p1', 222, 1);
    rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 222, targetId: 'p2' });
    ok(sim.vitals.stunOf('p2') > 0, '前置:222 整蛊后 p2 真的被定住(世界侧状态机)');
  } else {
    giveItem(rt, 'p1', 227, 6);
    for (let i = 0; i < 3; i += 1) rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 227, targetId: 'p2' });
    ok(sim.liveBubbleOf('p2').trapSec > 0, '前置:227 第 3 发后 p2 真的被困住(世界侧状态机)');
  }
  const frames: Frame[] = [snap()];
  let calm = 0;
  for (let i = 0; i < 1500 && calm < 3; i += 1) {
    rt.step();
    const f = snap();
    frames.push(f);
    calm = f.stunSec <= 0 && !f.trapped ? calm + 1 : 0;
  }
  return frames;
}

let stunFrames: Frame[] | null = null;
let bubbleFrames: Frame[] | null = null;
const stunTimeline = (): Frame[] => (stunFrames ??= timeline('stun'));
const bubbleTimeline = (): Frame[] => (bubbleFrames ??= timeline('bubble'));

ta('FND261-a0 词表对账:BodyState 下标 0/2/3 = NORMAL/STUNNED/BUBBLED,且两个被投影的态都在客户端冻结集里', async () => {
  eq(STATE_FLAG_NAMES[IDX_NORMAL], 'NORMAL', '下标 0');
  eq(STATE_FLAG_NAMES[IDX_STUNNED], 'STUNNED', '下标 2');
  eq(STATE_FLAG_NAMES[IDX_BUBBLED], 'BUBBLED', '下标 3');
  ok(MOVE_BLOCKING_FLAGS.includes('STUNNED') && MOVE_BLOCKING_FLAGS.includes('BUBBLED'), '服务端会投影的两态必须在 MOVE_BLOCKING_FLAGS 里,否则投了也冻不住');
});

ta('FND261-a1 整蛊眩晕:受害者 stateFlag 逐帧 = (stunOf>0 ? STUNNED : NORMAL),眩晕期满回 NORMAL,且持续了真实的一段时间', async () => {
  const fr = stunTimeline();
  eq(fr[0]!.flags.p2, IDX_NORMAL, '前置:整蛊刚落、房间还没推进一帧时 stateFlag 仍是默认 NORMAL(投影在 step 里)');
  let stunned = 0;
  let cleared = 0;
  fr.forEach((f, i) => {
    if (i === 0) return;
    eq(f.flags.p2, f.stunSec > 0 ? IDX_STUNNED : IDX_NORMAL, `第 ${i} 帧 stunOf=${f.stunSec.toFixed(3)} 时 p2 的 stateFlag`);
    if (f.stunSec > 0) stunned += 1; else cleared += 1;
  });
  ok(stunned >= 40, `眩晕应持续一段真实时间(2.5 秒 ≈ 80 帧),实得 ${stunned} 帧`);
  ok(cleared >= 3, `眩晕期满后应回到 NORMAL 并停留,实得 ${cleared} 帧`);
  console.log(`  读数(服务端快照,房间 step 逐帧):眩晕期间 stateFlag=STUNNED 的帧数 ${stunned},期满后 NORMAL 的帧数 ${cleared}`);
});

ta('FND261-a2 泡泡第 3 发:受害者 stateFlag 逐帧 = (被困 ? BUBBLED : NORMAL),期满回 NORMAL', async () => {
  const fr = bubbleTimeline();
  let bubbled = 0;
  let cleared = 0;
  fr.forEach((f, i) => {
    if (i === 0) return;
    eq(f.flags.p2, f.trapped ? IDX_BUBBLED : IDX_NORMAL, `第 ${i} 帧 trapped=${f.trapped} 时 p2 的 stateFlag`);
    if (f.trapped) bubbled += 1; else cleared += 1;
  });
  ok(bubbled >= 1, `被困期间应至少有 1 帧 BUBBLED,实得 ${bubbled}`);
  ok(cleared >= 3, `被困期满后应回到 NORMAL 并停留,实得 ${cleared} 帧`);
  console.log(`  读数(服务端快照,房间 step 逐帧):被困期间 stateFlag=BUBBLED 的帧数 ${bubbled},期满后 NORMAL 的帧数 ${cleared}`);
});

ta('FND261-a3 其余玩家不受影响:整蛊者 p1 与旁观者 p3 在两条时间线上每一帧都是 NORMAL', async () => {
  for (const [label, fr] of [['眩晕', stunTimeline()], ['泡泡', bubbleTimeline()]] as const) {
    fr.forEach((f, i) => {
      eq(f.flags.p1, IDX_NORMAL, `${label}线第 ${i} 帧 p1(施术者)`);
      eq(f.flags.p3, IDX_NORMAL, `${label}线第 ${i} 帧 p3(旁观者)`);
    });
  }
});

ta('FND261-a4 projectPlayer 纯函数:STUNNED / BUBBLED / NORMAL 投影、未变不报变更、未知名与缺读口不投影', async () => {
  const mk = (name: string | undefined): SimReadView => ({
    levelOf: () => 1,
    vitalsOf: () => null,
    poseOf: () => null,
    weaponOf: () => undefined,
    bodyStateOf: name === undefined ? undefined : () => name,
  });
  const out = (): PlayerProjection => ({ level: 1, hp: 100, maxHp: 100, x: 0, y: 0, z: 0, weaponId: 0, stateFlag: IDX_NORMAL });
  const o = out();
  eq(projectPlayer(mk('STUNNED'), 'p', o), true, 'NORMAL → STUNNED 应报变更');
  eq(o.stateFlag, IDX_STUNNED, 'STUNNED 的下标');
  eq(projectPlayer(mk('STUNNED'), 'p', o), false, '同值再投影不应再报变更(否则差分编码退化成全量)');
  eq(projectPlayer(mk('BUBBLED'), 'p', o), true, 'STUNNED → BUBBLED 应报变更');
  eq(o.stateFlag, IDX_BUBBLED, 'BUBBLED 的下标');
  eq(projectPlayer(mk('NORMAL'), 'p', o), true, 'BUBBLED → NORMAL 应报变更');
  eq(o.stateFlag, IDX_NORMAL, '回到 NORMAL');
  const keep = out();
  keep.stateFlag = IDX_STUNNED;
  eq(projectPlayer(mk('NOT_A_STATE'), 'p', keep), false, '词表里没有的名字不投影');
  eq(keep.stateFlag, IDX_STUNNED, '未知名保留旧值(不写 0:那会把「协议漂移」表现成「解冻」)');
  eq(projectPlayer(mk(undefined), 'p', keep), false, '老世界源没有 bodyStateOf ⇒ 不投影');
  eq(keep.stateFlag, IDX_STUNNED, '缺读口保留旧值');
});

/* ═══════════════════════════ c 客户端 inputStep(摘出 main.ts 的真代码执行)═══════════════════════════ */

const mainSrc = src('../client/src/main.ts');

/**
 * 摘 `inputStep` 的**输入 → 预测 → 上行**这一段(到 HUD 读数之前):那一段读 DOM / 摘要对象,与本车道无关。
 * 去类型用仓库已有的 devDependency `typescript`(`transpileModule` 只剥类型、不做类型检查)。
 */
function inputStepSource(code: string): string {
  const head = 'const inputStep = ';
  const i = code.indexOf(head);
  ok(i >= 0 && code.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const inputStep');
  const tail = 'const near = nearestWildlife(p);';
  const j = code.indexOf(tail, i);
  ok(j > i, '前提:inputStep 之后有 HUD 读数起点(摘取终点)');
  return `${code.slice(i, j)}\n  };`;
}
const inputStepJs = ts.transpileModule(inputStepSource(mainSrc), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

interface Ctl { x: number; y: number; jump: boolean; seq: number }
interface SessionLike { sendMove: (i: MoveIntent) => boolean }
interface Rig {
  inputStep: () => void;
  peek: () => { localTick: number; seeded: boolean; facing: { dx: number; dy: number } };
  setSession: (s: SessionLike | null) => void;
  setPlayerId: (id: string | null) => void;
}

/** 把摘出来的 `inputStep` 接上**真的**纯函数与预测器;只有输入源、摇杆、会话、权威状态读口是桩。 */
function makeRig(handle: unknown, predictor: LocalPredictor, ctl: Ctl): Rig {
  const input = { nextCmd: (): InputCmd => ({ seq: (ctl.seq += 1), moveX: ctl.x, moveY: ctl.y, jump: ctl.jump }) };
  const stick = { vector: () => ({ x: 0, y: 0, magnitude: 0 }) };
  const factory = new Function(
    'mergeCmd', 'input', 'stick', 'handle', 'predictor', 'predictParamsOf', 'telegraphCenterOf', 'nextFacing',
    'localPlayerZOf', 'DT', 'FACING_DEFAULT',
    `let session = null; let playerId = null; let localTick = 0; let seeded = false;
let facing = { ...FACING_DEFAULT }; let lastAuthPos = null;
${inputStepJs}
return { inputStep, peek: () => ({ localTick, seeded, facing }), setSession: (s) => { session = s; }, setPlayerId: (v) => { playerId = v; } };`,
  );
  return factory(
    mergeCmd, input, stick, handle, predictor, predictParamsOf, telegraphCenterOf, nextFacing, localPlayerZOf, DT, FACING_DEFAULT,
  ) as Rig;
}

const ME = 'me';
interface UnitRig {
  rig: Rig;
  predictor: LocalPredictor;
  ctl: Ctl;
  me: { id: string; x: number; y: number; z: number; stateFlag: number; carryingEntityId: string };
  sent: MoveIntent[];
  cmds: InputCmd[];
  flag: (name: string) => void;
}

function unitRig(opts: { withMe?: boolean; session?: boolean } = {}): UnitRig {
  const predictor = new LocalPredictor();
  const cmds: InputCmd[] = [];
  const origStep = predictor.step.bind(predictor);
  predictor.step = (c: InputCmd) => { cmds.push({ ...c }); return origStep(c); };
  const me = { id: ME, x: 10, y: 10, z: 0, stateFlag: IDX_NORMAL, carryingEntityId: '' };
  const players = opts.withMe === false ? [] : [me];
  const handle = { store: { state: { players }, localPlayerId: ME, lastAckedSeq: -1 } };
  const ctl: Ctl = { x: 0, y: 0, jump: false, seq: 0 };
  const rig = makeRig(handle, predictor, ctl);
  rig.setPlayerId(ME);
  const sent: MoveIntent[] = [];
  rig.setSession(opts.session === false ? null : { sendMove: (i) => { sent.push(i); return true; } });
  const flag = (name: string): void => {
    const idx = STATE_FLAG_NAMES.indexOf(name);
    if (idx < 0) throw new Error(`词表里没有 ${name}`);
    me.stateFlag = idx;
  };
  return { rig, predictor, ctl, me, sent, cmds, flag };
}

/** 预热:两拍零输入,让预测器从权威值播种;之后清掉记录。 */
function warm(u: UnitRig): void {
  u.rig.inputStep();
  u.rig.inputStep();
  u.sent.length = 0;
  u.cmds.length = 0;
}

const BLOCKING = ['STUNNED', 'BUBBLED', 'FROZEN', 'GHOST_BUBBLE'] as const;
const FREE = ['NORMAL', 'SLIPPING', 'AFK_SHIELD'] as const;

ta('FND261-c0 前提:冻结集恰为 STUNNED / BUBBLED / FROZEN / GHOST_BUBBLE(字面量,与 predictor.ts 对账)', async () => {
  eq(JSON.stringify([...MOVE_BLOCKING_FLAGS]), JSON.stringify([...BLOCKING]), 'MOVE_BLOCKING_FLAGS');
  ok(inputStepJs.includes('inputStep') && !inputStepJs.includes(': void'), '前提:摘出的 inputStep 已去类型,只剩可执行的 JS');
});

for (const name of FREE) {
  ta(`FND261-c1 [${name}] 非冻结态:每拍照发 MOVE,命令原样进预测器(不能把「不是 NORMAL」都当冻结)`, async () => {
    const u = unitRig();
    warm(u);
    u.flag(name);
    u.ctl.x = 1;
    for (let i = 0; i < 6; i += 1) u.rig.inputStep();
    eq(u.sent.length, 6, '上行条数');
    ok(u.cmds.every((c) => c.moveX === 1), '命令应原样进预测器');
  });
}

for (const name of BLOCKING) {
  ta(`FND261-c2 [${name}] 冻结态:一条 MOVE 都不发,命令全部清零(含跳跃),seq 不断,预测位置不动`, async () => {
    const u = unitRig();
    warm(u);
    const before = { ...u.predictor.pos };
    u.flag(name);
    u.ctl.x = 1;
    u.ctl.y = -1;
    u.ctl.jump = true;
    for (let i = 0; i < 40; i += 1) u.rig.inputStep();
    eq(u.sent.length, 0, '冻结期间上行条数');
    eq(u.cmds.length, 40, '每拍仍进预测器一条(seq 流不断)');
    ok(u.cmds.every((c) => c.moveX === 0 && c.moveY === 0 && c.jump === false), '冻结期间进预测器的命令必须清零');
    ok(u.cmds.every((c, i) => i === 0 || c.seq === u.cmds[i - 1]!.seq + 1), 'seq 必须连续(服务端按它记 ack)');
    ok(Math.abs(u.predictor.pos.x - before.x) < 1e-9 && Math.abs(u.predictor.pos.y - before.y) < 1e-9, '预测位置不应动');
  });
}

ta('FND261-c3 ★ 解冻:恢复上行,且首包位置不「瞬移」(冻结期间攒的命令不会在解冻帧整批重演)', async () => {
  const u = unitRig();
  warm(u);
  u.flag('STUNNED');
  u.ctl.x = 1;
  for (let i = 0; i < 40; i += 1) u.rig.inputStep();
  eq(u.sent.length, 0, '前置:冻结期间没发');
  u.flag('NORMAL');
  u.rig.inputStep();
  eq(u.sent.length, 1, '解冻那一拍应恢复上行');
  const first = u.sent[0]!;
  ok(first.x - u.me.x <= BASE_MOVE_SPEED * DT * 2, `解冻首包只允许领先权威一拍的位移,实得领先 ${(first.x - u.me.x).toFixed(3)} 格`);
  eq(u.cmds[u.cmds.length - 1]!.moveX, 1, '解冻后命令不再被清零');
  for (let i = 0; i < 10; i += 1) u.rig.inputStep();
  eq(u.sent.length, 11, '解冻后继续每拍上行');
  ok(u.sent[10]!.x > first.x, '解冻后位置真的在往前走');
});

ta('FND261-c4 冻结期间朝向仍跟随原始输入(取舍:本车道只停上行,不改转向手感)', async () => {
  const u = unitRig();
  warm(u);
  u.flag('STUNNED');
  u.ctl.x = -1;
  u.rig.inputStep();
  eq(JSON.stringify(u.rig.peek().facing), JSON.stringify({ dx: -1, dy: 0 }), '按左 ⇒ 朝西');
  u.ctl.x = 0;
  u.ctl.y = -1;
  u.rig.inputStep();
  eq(JSON.stringify(u.rig.peek().facing), JSON.stringify({ dx: 0, dy: -1 }), '按上 ⇒ 朝北');
});

/* me 缺席 = 权威姿态没到 = 预测器没播种:此时手里的位置是预测器默认的 (0,0,0),不属于本连接,
   上行它只会换来一个 AC:TELEPORT(GAME-VISION G43(a);g40_findings 节 58),所以这里不上行。
   本条要钉的仍是「缺席时 predictParamsOf 回空对象 ⇒ 不冻结」,观察口是命令不被清零。
   「权威姿态到了以后首拍播种并开始上行、缺席若干拍后出现也不会永久静默」由 WS-FND-334 的 334-7 / 334-8 对照。 */
ta('FND261-c5 权威姿态还没到(me 缺席)⇒ 命令不清零(不冻结),但没播种就不上行', async () => {
  const u = unitRig({ withMe: false });
  u.ctl.x = 1;
  for (let i = 0; i < 5; i += 1) u.rig.inputStep();
  eq(u.sent.length, 0, '上行条数:没播种不上行');
  eq(u.cmds.length, 5, '命令照常进预测器(5 拍 5 条;防止下一行的 every 在空数组上恒真)');
  ok(u.cmds.every((c) => c.moveX === 1), '命令不清零');
});

ta('FND261-c6 `?server=off`(session 为 null):冻结与否都不抛、不发', async () => {
  for (const name of ['NORMAL', 'STUNNED']) {
    const u = unitRig({ session: false });
    warm(u);
    u.flag(name);
    u.ctl.x = 1;
    for (let i = 0; i < 5; i += 1) u.rig.inputStep();
    eq(u.sent.length, 0, `${name}:无会话不发`);
  }
});

/* ═══════════════════════════ b 真 WS ═══════════════════════════ */

type Phase = 'pre' | 'stun' | 'post';
type Tally = Record<string, number>;

class Cli {
  readonly store = new ClientStateStore();
  readonly predictor = new LocalPredictor();
  readonly ctl: Ctl = { x: 0, y: 0, jump: false, seq: 0 };
  readonly rig: Rig;
  readonly session: SessionHandle;
  readonly rejects: Array<{ t: number; code: string | undefined; kind: string | undefined }> = [];
  readonly stepsBy: Record<Phase, number> = { pre: 0, stun: 0, post: 0 };
  readonly sentBy: Record<Phase, number> = { pre: 0, stun: 0, post: 0 };
  private timer: ReturnType<typeof setInterval> | null = null;

  /* 不用参数属性:`erasableSyntaxOnly` 禁止(TS1294),Node 的类型擦除也跑不了它。 */
  readonly id: string;

  constructor(id: string, port: number, rt: Rt, phase: () => Phase) {
    this.id = id;
    this.rig = makeRig({ store: this.store }, this.predictor, this.ctl);
    this.session = createSession({
      url: `ws://127.0.0.1:${port}/ws?userId=${encodeURIComponent(id)}&token=${encodeURIComponent(rt.issueJoinToken(id))}`,
      store: this.store,
      events: {
        onFrame: () => undefined,
        onWelcome: (w) => { this.rig.setPlayerId(w.playerId); },
        onReject: (r: RejectFrame) => { this.rejects.push({ t: Date.now(), code: r.code, kind: r.kind }); },
      },
    });
    const real = this.session;
    this.rig.setSession({
      sendMove: (i) => { this.sentBy[phase()] += 1; return real.sendMove(i); },
    });
    this.phaseOf = phase;
  }

  private readonly phaseOf: () => Phase;

  start(): void {
    this.timer = setInterval(() => {
      this.stepsBy[this.phaseOf()] += 1;
      this.rig.inputStep();
    }, DT * 1000);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    try { this.session.close(); } catch { /* 已关 */ }
  }

  mine(): { stateFlag: number; x: number; y: number } | undefined {
    return this.store.state.players.find((p) => p.id === this.id);
  }
}

interface WsReading {
  worldRejectedToB: number;
  otherRejectsToB: number;
  tally: Record<Phase, Tally>;
  stunSteps: number;
  stunSent: number;
  flagDelayMs: number;
  stunMs: number;
  flagsSeen: number[];
  postDx: number;
}

async function runWs(hold: boolean): Promise<WsReading> {
  const a = assemble({
    roomId: hold ? 'rj261_hold' : 'rj261_still', ownerId: 'u_host', sizeCells: WORLD_SIZE, mobs: true, overworld: true,
    memory: true, db: null, archiveSink: null, alchemyEnv: {},
  });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  let phase: Phase = 'pre';
  const tally: Record<Phase, Tally> = { pre: {}, stun: {}, post: {} };
  type MoveVerdict = { allowed?: boolean; worldRejected?: boolean; violation?: { kind?: string }; stale?: boolean };
  const rtx = rt as unknown as { applyMove: (u: string, i: unknown) => MoveVerdict };
  const orig = rtx.applyMove.bind(rt);
  rtx.applyMove = (u, i) => {
    const v = orig(u, i);
    if (u === 'evB') {
      let cls = 'OK';
      if (v?.allowed !== true) {
        cls = v?.worldRejected === true
          ? `WORLD:${simX(sim).lastMoveRejection ?? '?'}`
          : `AC:${v?.violation?.kind ?? '?'}${v?.stale === true ? ':stale' : ''}`;
      }
      tally[phase][cls] = (tally[phase][cls] ?? 0) + 1;
    }
    return v;
  };

  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: DT * 1000, requireToken: false });
  const A = new Cli('evA', srv.port, rt, () => phase);
  const B = new Cli('evB', srv.port, rt, () => phase);
  let poll: ReturnType<typeof setInterval> | null = null;
  try {
    await until(() => simX(sim).physics.bodies.has('evA') && simX(sim).physics.bodies.has('evB'), 15000, '两个玩家入场');
    giveItem(rt, 'evA', 222, 3);
    sim.setPlayerPos('evA', 256.5, 260.5);
    sim.setPlayerPos('evB', 257.5, 260.5);
    A.start();
    B.start();
    await sleep(2000); // 预测器 / 快照 / ack 稳定(pre 阶段)

    const flagsSeen: number[] = [];
    let tPrank = 0;
    let flagAtMs = -1;
    let stunEndMs = -1;
    let xAtStunEnd = Number.NaN;
    poll = setInterval(() => {
      const m = B.mine();
      if (m !== undefined && phase !== 'pre') {
        if (!flagsSeen.includes(m.stateFlag)) flagsSeen.push(m.stateFlag);
        if (m.stateFlag === IDX_STUNNED && flagAtMs < 0) flagAtMs = Date.now();
      }
      if (phase === 'stun' && sim.vitals.stunOf('evB') <= 0) {
        phase = 'post';
        stunEndMs = Date.now();
        xAtStunEnd = m?.x ?? Number.NaN;
      }
    }, 10);

    tPrank = Date.now();
    if (hold) B.ctl.x = 1;
    rt.dispatchAction('evA', RoomAction.USE_ITEM, { itemId: 222, targetId: 'evB' });
    ok(sim.vitals.stunOf('evB') > 0, '前置:整蛊后乙真的被定住');
    phase = 'stun';
    await until(() => phase === 'post', 12000, '眩晕期满');
    await sleep(2000); // post 阶段
    const xEnd = B.mine()?.x ?? Number.NaN;

    const post = B.rejects.filter((r) => r.t >= tPrank);
    return {
      worldRejectedToB: post.filter((r) => r.kind === 'MOVE' && r.code === 'WORLD_REJECTED').length,
      otherRejectsToB: post.filter((r) => !(r.kind === 'MOVE' && r.code === 'WORLD_REJECTED')).length,
      tally,
      stunSteps: B.stepsBy.stun,
      stunSent: B.sentBy.stun,
      flagDelayMs: flagAtMs < 0 ? -1 : flagAtMs - tPrank,
      stunMs: stunEndMs - tPrank,
      flagsSeen,
      postDx: xEnd - xAtStunEnd,
    };
  } finally {
    if (poll !== null) clearInterval(poll);
    A.stop();
    B.stop();
    await srv.close().catch(() => undefined);
  }
}

const wsCache = new Map<boolean, Promise<WsReading>>();
const wsReading = (hold: boolean): Promise<WsReading> => {
  let p = wsCache.get(hold);
  if (p === undefined) {
    p = runWs(hold);
    wsCache.set(hold, p);
  }
  return p;
};

/**
 * WORLD_REJECTED 上限的依据:每条漏过去的 MOVE 对应「乙的客户端还不知道自己被眩晕」的一个 tick(DT = 1/32 秒)。
 * 这段「不知情」窗口 = 服务端下一帧投影 + 下行 + 客户端下一拍 inputStep,回环上读数见 `flagDelayMs`
 * (整蛊 → 乙的 store 里自己的 stateFlag 变 STUNNED);窗口内上行在途的再加 1~2 条。
 * 修前读数:模型探针 76~80 条 / 次,浏览器 141 条 / 两次;本套件在修前基线树上读到的数见提交说明。
 */
const WORLD_REJECT_CAP = 8;

for (const hold of [false, true]) {
  const label = hold ? '乙一直按住方向键' : '乙无人操作';

  ta(`FND261-b1 [真 WS · ${label}] 乙收到的 WORLD_REJECTED 帧数不超过 ${WORLD_REJECT_CAP},且客户端在眩晕期间真的停发`, async () => {
    const r = await wsReading(hold);
    console.log(`  读数(真 WS,回环,${label}):乙收到 WORLD_REJECTED=${r.worldRejectedToB}、其它 reject=${r.otherRejectsToB};`
      + `服务端归类=${JSON.stringify(r.tally)};眩晕墙钟 ${r.stunMs}ms;下行知情延迟 ${r.flagDelayMs}ms;`
      + `眩晕期间乙的 inputStep ${r.stunSteps} 拍、sendMove ${r.stunSent} 次;乙见过的 stateFlag=${JSON.stringify(r.flagsSeen)};解冻后 2 秒 Δx=${r.postDx.toFixed(2)}`);
    ok(r.worldRejectedToB <= WORLD_REJECT_CAP, `WORLD_REJECTED 帧数 ${r.worldRejectedToB} 超过上限 ${WORLD_REJECT_CAP}(修前:无人操作的变体约 70 以上;按住方向键的变体修前只有 5 条,它的牙来自「眩晕期间至少 40 拍跳过上行」与 b3)`);
    ok(r.stunSteps - r.stunSent >= 40, `眩晕期间应有至少 40 拍被客户端跳过上行,实得 steps=${r.stunSteps} sent=${r.stunSent}`);
  });

  ta(`FND261-b2 [真 WS · ${label}] 下行真的带了 stateFlag:乙的 store 里见过 STUNNED,眩晕期满后回到 NORMAL`, async () => {
    const r = await wsReading(hold);
    ok(r.flagsSeen.includes(IDX_STUNNED), `乙的快照里应出现 STUNNED(${IDX_STUNNED}),实得 ${JSON.stringify(r.flagsSeen)}`);
    ok(r.flagDelayMs >= 0, '应读到「知情延迟」(整蛊 → 乙的 store 变 STUNNED)');
    ok(r.flagsSeen.includes(IDX_NORMAL), '眩晕期满后应回到 NORMAL(整蛊前的 NORMAL 不计:flagsSeen 只记整蛊之后)');
  });

  ta(`FND261-b3 [真 WS · ${label}] 眩晕期满后移动恢复放行:post 阶段零违规零世界拒收,放行条数 ≥ 30`, async () => {
    const r = await wsReading(hold);
    const post = r.tally.post;
    const bad = Object.entries(post).filter(([k]) => k !== 'OK');
    eq(JSON.stringify(bad), '[]', `post 阶段不应有任何拒收(含 AC:TELEPORT),实得 ${JSON.stringify(post)}`);
    ok((post.OK ?? 0) >= 30, `post 阶段放行条数应 ≥ 30(2 秒 ≈ 64 拍),实得 ${post.OK ?? 0}`);
    if (hold) ok(r.postDx > 0.5, `按住方向键的乙解冻后应真的往前走,实得 Δx=${r.postDx.toFixed(2)}`);
  });
}

/* ═══════════════════════════ d 源码接线 ═══════════════════════════ */

ta('FND261-d1 world_sim.ts#bodyStateOf:与移动闸同源(stunOf / isTrapped(liveBubbleOf)),返回 STUNNED / BUBBLED / NORMAL', async () => {
  const sim = strip(src('../server/src/sim/world_sim.ts'));
  const i = sim.indexOf('bodyStateOf(playerId: string)');
  ok(i >= 0 && sim.indexOf('bodyStateOf(playerId: string)', i + 1) < 0, 'world_sim.ts 里恰有一处 bodyStateOf 定义');
  const body = sim.slice(i, sim.indexOf('\n  }\n', i));
  ok(/this\.vitals\.stunOf\(playerId\) > 0/.test(body) && /return 'STUNNED'/.test(body), 'bodyStateOf 读 vitals.stunOf 返回 STUNNED');
  ok(/isTrapped\(this\.liveBubbleOf\(playerId\)\)/.test(body) && /return 'BUBBLED'/.test(body), 'bodyStateOf 读 isTrapped(liveBubbleOf) 返回 BUBBLED');
  ok(/return 'NORMAL'/.test(body), 'bodyStateOf 兜底 NORMAL');
  /* 移动闸本身仍读同样两个真值(同源的另一半)。 */
  const gate = (reason: string): string => {
    const k = sim.indexOf(`this.lastMoveRejection = '${reason}'`);
    ok(k >= 0, `applyPlayerMove 里应有 ${reason} 闸`);
    return sim.slice(Math.max(0, k - 200), k);
  };
  ok(/this\.vitals\.stunOf\(playerId\) > 0/.test(gate('STUNNED')), 'STUNNED 闸读 vitals.stunOf');
  ok(/isTrapped\(this\.liveBubbleOf\(playerId\)\)/.test(gate('TRAPPED')), 'TRAPPED 闸读 isTrapped(liveBubbleOf)');
});

ta('FND261-d2 room.ts:projectPlayer 投影 bodyStateOf(下标取自 STATE_FLAG_NAMES),simReadView 接上世界源', async () => {
  const room = strip(src('../server/src/net/room.ts'));
  ok(/import\s*\{[^}]*\bSTATE_FLAG_NAMES\b[^}]*\}\s*from\s*'\.\.\/\.\.\/\.\.\/shared\/types\/wire\.ts'/.test(room), 'room.ts 从 wire.ts 取 STATE_FLAG_NAMES');
  const i = room.indexOf('export function projectPlayer(');
  ok(i >= 0, '找得到 projectPlayer');
  const body = room.slice(i, room.indexOf('\n}\n', i));
  ok(/view\.bodyStateOf/.test(body), 'projectPlayer 读 view.bodyStateOf');
  ok(/STATE_FLAG_NAMES\.indexOf\(/.test(body) && /out\.stateFlag\s*=/.test(body), 'projectPlayer 用词表下标写 out.stateFlag');
  const k = room.indexOf('private simReadView(');
  ok(k >= 0, '找得到 simReadView');
  const view = room.slice(k, room.indexOf('\n  }\n', k));
  ok(/bodyStateOf:\s*\(id\)\s*=>/.test(view) && /host\.bodyStateOf/.test(view), 'simReadView 把 host.bodyStateOf 接给投影读口');
});

ta('FND261-d3 main.ts#inputStep:冻结时清零命令并跳过 sendMove,朝向读原始输入', async () => {
  const body = strip(inputStepSource(mainSrc));
  ok(/predictParamsOf\(me\)/.test(body) && /\.frozen\s*===\s*true/.test(body), 'inputStep 从 predictParamsOf 的 frozen 判冻结');
  ok(/moveX:\s*0/.test(body) && /moveY:\s*0/.test(body) && /jump:\s*false/.test(body), '冻结时命令清零(moveX / moveY / jump)');
  ok(/session\s*!==\s*null\s*&&\s*!frozen/.test(body), '冻结时跳过 sendMove');
  ok(/input:\s*\{\s*moveX:\s*rawCmd\.moveX,\s*moveY:\s*rawCmd\.moveY\s*\}/.test(body), 'nextFacing 读未清零的原始输入');
});

runAsyncQueue().then(() => {
  console.log(`\n[WS-FND-261] ${passed}/${total} 通过`);
  process.exit(passed === total ? 0 : 1);
});
