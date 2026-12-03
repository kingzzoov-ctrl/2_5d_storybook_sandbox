/**
 * WS-FND-295 · 倒地时:服务端把「倒地」投影进 `stateFlag`(GHOST_BUBBLE),客户端据此冻结命令并停发 MOVE。
 *
 * ## 症状(WS-FND-261 遗留,docs/GAME-VISION.md G17「DOWNED 与倒地泡泡未投影」)
 *
 * 服务端移动闸对倒地者一律拒收(`applyPlayerMove` → `lastMoveRejection = 'DOWNED'`),
 * 但倒地没有任何 `stateFlag` 写入点:`world_sim.ts#bodyStateOf` 只返回 NORMAL / STUNNED / BUBBLED。
 * 探针读数(基底 0e3aaa4,倒地 40 帧后):`vitals.downed=true`、`bodyStateOf=NORMAL`、
 * 快照 `stateFlag=0(NORMAL)`、`predictParamsOf(p).frozen=false` ⇒ 倒地期间客户端不知情,
 * 照样每个 tick 上行 MOVE,每条换一条 `WORLD_REJECTED`(与 261 修的眩晕同一形态,只是漏了倒地)。
 *
 * ## 修法
 *
 * 客户端 `MOVE_BLOCKING_FLAGS` 本来就含 `GHOST_BUBBLE`(注释写明「倒地 → 'DOWNED'」),缺的只是服务端从不写这一位。
 * 所以只补 `WorldSim.bodyStateOf`:`vitals.downed === true` ⇒ `'GHOST_BUBBLE'`,排在 STUNNED / BUBBLED 之前
 * (与移动闸里 DOWNED 闸先于 STUNNED / TRAPPED 同序;`physics/world.ts#BODY_STATE_PRIORITY` 里 GHOST_BUBBLE 也是最高)。
 *
 * ## 判据分组
 *
 *   a 服务端快照:倒地期间逐帧 GHOST_BUBBLE;复活(羽毛笔 / revivePlayer)后清除;
 *     眩晕 / 泡泡与倒地互不覆盖(单字节只能择一,优先级倒地 > 泡泡 > 眩晕);
 *     投影纯函数;stateFlag 名 ↔ 移动闸拒收原因逐条同口径
 *   c 客户端 inputStep(摘出 main.ts 的真代码执行,flag 取自**真实服务端快照**):倒地期间一条 MOVE 都不发,复活后恢复
 *   d 源码接线:bodyStateOf 读 vitals.downed 且排在眩晕 / 泡泡之前
 *
 * ⚠️ 诚实边界:没有真浏览器读数;`inputStep` 是摘出来在 Node 里跑的;倒地泡泡(GHOST_BUBBLE)的画面表现不在本套件范围
 *    (客户端除 predictor / main 外没有任何 stateFlag 消费者)。本套件不起 WS 服务、不占端口。
 *
 * 运行:`tsx tests/WS-FND-295-downed-state-flag.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { assemble } from '../server/src/index.ts';
import { RoomAction, projectPlayer, type PlayerProjection, type SimReadView } from '../server/src/net/room.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { DT } from '../shared/types/physics.ts';
import { STATE_FLAG_NAMES } from '../shared/types/wire.ts';
import type { MoveIntent } from '../client/src/net/session.ts';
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
  console.log('[WS-FND-295] 倒地:stateFlag 投影 + 客户端冻结停发 MOVE');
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

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

/* 期望值不从被测实现取:BodyState 七态的下标写成字面量,并在 a0 与词表对账。 */
const IDX_NORMAL = 0;
const IDX_STUNNED = 2;
const IDX_BUBBLED = 3;
const IDX_GHOST_BUBBLE = 5;

/* ═══════════════════════════ a 服务端快照 ═══════════════════════════ */

type Rt = ReturnType<typeof assemble>['runtime'];

interface SimX {
  physics: { bodies: Map<string, unknown> };
  lastMoveRejection: string | null;
}
const simX = (sim: WorldSim): SimX => sim as unknown as SimX;

function scene(users: readonly string[]): { rt: Rt; sim: WorldSim } {
  const a = assemble({
    roomId: 'r_down295', ownerId: users[0]!, sizeCells: 24, mobs: true, memory: true, db: null, archiveSink: null,
  });
  for (const u of users) a.runtime.join({ userId: u });
  const sim = a.host as unknown as WorldSim;
  /* 入场会发起始背包(占容量)⇒ 判据以「空背包」为前提,先清掉(与 WS-FND-53 / 261 同一写法)。 */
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

const steps = (rt: Rt, n: number): void => {
  for (let i = 0; i < n; i += 1) rt.step();
};

/** 把 p2 打倒(伤害远超血量、无视无敌帧):与世界侧 `applyHit` 同一个 `downed` 置位点。 */
function knockDown(sim: WorldSim, id: string): void {
  sim.vitals.applyDamage(id, 99999, { ignoreIframe: true });
  ok(sim.vitals.get(id)?.downed === true, `前置:${id} 真的倒地了(vitals.downed)`);
}

/** 222 整蛊 ⇒ 眩晕;227 连中 3 发 ⇒ 困住 5 秒(与 261 同一造法)。 */
function stunP2(rt: Rt, sim: WorldSim): void {
  giveItem(rt, 'p1', 222, 1);
  rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 222, targetId: 'p2' });
  ok(sim.vitals.stunOf('p2') > 0, '前置:222 整蛊后 p2 真的被定住(世界侧状态机)');
}
function bubbleP2(rt: Rt, sim: WorldSim): void {
  giveItem(rt, 'p1', 227, 6);
  for (let i = 0; i < 3; i += 1) rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 227, targetId: 'p2' });
  ok(sim.liveBubbleOf('p2').trapSec > 0, '前置:227 第 3 发后 p2 真的被困住(世界侧状态机)');
}

const DOWN_FRAMES = 80;

interface Frame { downed: boolean; flags: Record<string, number> }

/** 打倒 p2 后逐帧推进房间(80 帧 ≈ 2.5 秒,跨过多个 2Hz 慢帧),记录每帧的权威倒地真值与三人 stateFlag。 */
function downTimeline(): Frame[] {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  knockDown(sim, 'p2');
  const frames: Frame[] = [];
  for (let i = 0; i < DOWN_FRAMES; i += 1) {
    rt.step();
    frames.push({
      downed: sim.vitals.get('p2')?.downed === true,
      flags: { p1: flagOf(rt, 'p1'), p2: flagOf(rt, 'p2'), p3: flagOf(rt, 'p3') },
    });
  }
  return frames;
}
let downFrames: Frame[] | null = null;
const downTl = (): Frame[] => (downFrames ??= downTimeline());

ta('FND295-a0 词表对账:BodyState 下标 0/2/3/5 = NORMAL/STUNNED/BUBBLED/GHOST_BUBBLE,共 7 态(u8 之内),倒地位在客户端冻结集里', async () => {
  eq(STATE_FLAG_NAMES[IDX_NORMAL], 'NORMAL', '下标 0');
  eq(STATE_FLAG_NAMES[IDX_STUNNED], 'STUNNED', '下标 2');
  eq(STATE_FLAG_NAMES[IDX_BUBBLED], 'BUBBLED', '下标 3');
  eq(STATE_FLAG_NAMES[IDX_GHOST_BUBBLE], 'GHOST_BUBBLE', '下标 5');
  eq(STATE_FLAG_NAMES.length, 7, 'BodyState 七态(契约 FIELD_TABLE:stateFlag 0..6)');
  ok(MOVE_BLOCKING_FLAGS.includes('GHOST_BUBBLE'), '倒地位必须在 MOVE_BLOCKING_FLAGS 里,否则投了也冻不住');
});

ta('FND295-a1 倒地期间:受害者 stateFlag 逐帧 = GHOST_BUBBLE(80 帧不掉),旁观者与施术者始终 NORMAL', async () => {
  const fr = downTl();
  eq(fr.length, DOWN_FRAMES, '帧数');
  fr.forEach((f, i) => {
    ok(f.downed, `第 ${i + 1} 帧 p2 应仍倒地(没有队友救、没有 soloRespawn)`);
    eq(f.flags.p2, IDX_GHOST_BUBBLE, `第 ${i + 1} 帧倒地中 p2 的 stateFlag`);
    eq(f.flags.p1, IDX_NORMAL, `第 ${i + 1} 帧 p1 的 stateFlag`);
    eq(f.flags.p3, IDX_NORMAL, `第 ${i + 1} 帧 p3 的 stateFlag`);
  });
  console.log(`  读数(服务端快照,房间 step 逐帧):倒地期间 stateFlag=GHOST_BUBBLE 的帧数 ${fr.filter((f) => f.flags.p2 === IDX_GHOST_BUBBLE).length} / ${fr.length}`);
});

ta('FND295-a2 复活后清除(真实路径:队友羽毛笔 733):用笔同帧 vitals.downed 清掉,下一帧起 stateFlag 回 NORMAL 并保持', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  knockDown(sim, 'p2');
  steps(rt, 70);
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '前置:倒地 70 帧(含慢帧状态机已建账)时 stateFlag=GHOST_BUBBLE');
  ok(sim.downedOf('p2') !== undefined, '前置:慢帧状态机里确有这条倒地账(复活后它最多晚半秒才清,所以投影不能读它)');
  giveItem(rt, 'p1', 733, 1);
  const r = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 733, targetId: 'p2' });
  ok((r as { ok?: boolean }).ok === true, `前置:羽毛笔救援成功,实得 ${JSON.stringify(r)}`);
  eq(sim.vitals.get('p2')?.downed, false, '前置:救起当场 vitals.downed 已清');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_NORMAL, '救起后的下一帧 stateFlag 就回 NORMAL(不等慢帧)');
  for (let i = 0; i < 40; i += 1) {
    rt.step();
    eq(flagOf(rt, 'p2'), IDX_NORMAL, `救起后第 ${i + 2} 帧 stateFlag 保持 NORMAL`);
  }
});

ta('FND295-a2b 复活后清除(直接复活 revivePlayer):下一帧 stateFlag 回 NORMAL 并保持;之后再被打倒又会回 GHOST_BUBBLE', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  knockDown(sim, 'p2');
  steps(rt, 5);
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '前置:倒地时 GHOST_BUBBLE');
  ok(sim.revivePlayer('p2', 50), '前置:revivePlayer 成功');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_NORMAL, '复活后下一帧 NORMAL');
  steps(rt, 40);
  eq(flagOf(rt, 'p2'), IDX_NORMAL, '复活后保持 NORMAL');
  knockDown(sim, 'p2');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '再次倒地 ⇒ 再次 GHOST_BUBBLE(位不是一次性的)');
});

ta('FND295-a3 眩晕中倒地:倒地位压过眩晕位(不被 STUNNED 覆盖);倒地期间眩晕计时冻结也不影响;复活清眩晕 ⇒ NORMAL', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  stunP2(rt, sim);
  steps(rt, 2);
  eq(flagOf(rt, 'p2'), IDX_STUNNED, '前置:眩晕中 STUNNED');
  knockDown(sim, 'p2');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '眩晕中被打倒 ⇒ GHOST_BUBBLE,不是 STUNNED');
  steps(rt, 80);
  ok(sim.vitals.stunOf('p2') > 0, '前置:倒地期间眩晕计时被冻住(vitals.stepTimers 对 downed 跳过),stunOf 仍 > 0');
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '眩晕计时没走完时倒地位照样稳定');
  ok(sim.revivePlayer('p2', 50), '前置:复活');
  eq(sim.vitals.stunOf('p2'), 0, '前置:revive 清眩晕');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_NORMAL, '复活后眩晕已清 ⇒ NORMAL');
});

ta('FND295-a3b 泡泡中倒地:倒地位压过泡泡位;复活不清泡泡 ⇒ 回到 BUBBLED(倒地位不吞掉泡泡),泡泡散了才 NORMAL', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  bubbleP2(rt, sim);
  steps(rt, 2);
  eq(flagOf(rt, 'p2'), IDX_BUBBLED, '前置:被困中 BUBBLED');
  knockDown(sim, 'p2');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '被困中被打倒 ⇒ GHOST_BUBBLE,不是 BUBBLED');
  ok(sim.revivePlayer('p2', 50), '前置:复活');
  ok(sim.liveBubbleOf('p2').trapSec > 0, '前置:revive 不清泡泡,trapSec 仍 > 0(移动闸 TRAPPED 仍然成立)');
  steps(rt, 1);
  eq(flagOf(rt, 'p2'), IDX_BUBBLED, '复活后泡泡未散 ⇒ BUBBLED(与移动闸 TRAPPED 同源)');
  for (let i = 0; i < 1500 && sim.liveBubbleOf('p2').trapSec > 0; i += 1) rt.step();
  ok(sim.liveBubbleOf('p2').trapSec <= 0, '前置:泡泡最终散掉');
  steps(rt, 2);
  eq(flagOf(rt, 'p2'), IDX_NORMAL, '泡泡散后 NORMAL');
});

ta('FND295-a3c 倒地后再被整蛊:世界侧否决眩晕(stunVetoReason 的 DOWNED),stateFlag 仍是 GHOST_BUBBLE 而不是 STUNNED', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  knockDown(sim, 'p2');
  steps(rt, 2);
  giveItem(rt, 'p1', 222, 1);
  rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 222, targetId: 'p2' });
  steps(rt, 3);
  eq(sim.vitals.stunOf('p2'), 0, '前置:倒地者没被打晕');
  eq(flagOf(rt, 'p2'), IDX_GHOST_BUBBLE, '倒地后被整蛊 ⇒ 仍 GHOST_BUBBLE');
});

ta('FND295-a4 projectPlayer 纯函数:GHOST_BUBBLE 投影成下标 5、未变不报变更;既有 NORMAL / STUNNED / BUBBLED 不变;未知名与缺读口仍不投影', async () => {
  const mk = (name: string | undefined): SimReadView => ({
    levelOf: () => 1,
    vitalsOf: () => null,
    poseOf: () => null,
    weaponOf: () => undefined,
    bodyStateOf: name === undefined ? undefined : () => name,
  });
  const out = (): PlayerProjection => ({ level: 1, hp: 100, maxHp: 100, x: 0, y: 0, z: 0, weaponId: 0, stateFlag: IDX_NORMAL });
  const o = out();
  eq(projectPlayer(mk('GHOST_BUBBLE'), 'p', o), true, 'NORMAL → GHOST_BUBBLE 应报变更');
  eq(o.stateFlag, IDX_GHOST_BUBBLE, 'GHOST_BUBBLE 的下标');
  eq(projectPlayer(mk('GHOST_BUBBLE'), 'p', o), false, '同值再投影不应再报变更(否则差分编码退化成全量)');
  eq(projectPlayer(mk('STUNNED'), 'p', o), true, 'GHOST_BUBBLE → STUNNED 应报变更');
  eq(o.stateFlag, IDX_STUNNED, 'STUNNED 的下标不变');
  eq(projectPlayer(mk('BUBBLED'), 'p', o), true, 'STUNNED → BUBBLED 应报变更');
  eq(o.stateFlag, IDX_BUBBLED, 'BUBBLED 的下标不变');
  eq(projectPlayer(mk('GHOST_BUBBLE'), 'p', o), true, 'BUBBLED → GHOST_BUBBLE 应报变更');
  eq(projectPlayer(mk('NORMAL'), 'p', o), true, 'GHOST_BUBBLE → NORMAL 应报变更');
  eq(o.stateFlag, IDX_NORMAL, '回到 NORMAL');
  const keep = out();
  keep.stateFlag = IDX_GHOST_BUBBLE;
  eq(projectPlayer(mk('NOT_A_STATE'), 'p', keep), false, '词表里没有的名字不投影');
  eq(keep.stateFlag, IDX_GHOST_BUBBLE, '未知名保留旧值(不写 0:那会把「协议漂移」表现成「站起来」)');
  eq(projectPlayer(mk(undefined), 'p', keep), false, '老世界源没有 bodyStateOf ⇒ 不投影');
  eq(keep.stateFlag, IDX_GHOST_BUBBLE, '缺读口保留旧值');
});

ta('FND295-a5 契约口径:stateFlag 名 ↔ 移动闸拒收原因逐条对应(STUNNED↔STUNNED、BUBBLED↔TRAPPED、GHOST_BUBBLE↔DOWNED)', async () => {
  const cases: Array<{ want: string; reject: string; make: (rt: Rt, sim: WorldSim) => void }> = [
    { want: 'STUNNED', reject: 'STUNNED', make: stunP2 },
    { want: 'BUBBLED', reject: 'TRAPPED', make: bubbleP2 },
    { want: 'GHOST_BUBBLE', reject: 'DOWNED', make: (_rt, sim) => { knockDown(sim, 'p2'); } },
  ];
  for (const c of cases) {
    const { rt, sim } = scene(['p1', 'p2', 'p3']);
    c.make(rt, sim);
    steps(rt, 2);
    eq(STATE_FLAG_NAMES[flagOf(rt, 'p2')], c.want, `${c.want} 线:快照 stateFlag 的名字`);
    eq(sim.applyPlayerMove('p2', 14.5, 12.5), false, `${c.want} 线:移动闸拒收`);
    eq(simX(sim).lastMoveRejection, c.reject, `${c.want} 线:移动闸拒收原因`);
  }
});

/* ═══════════════════════════ c 客户端 inputStep(摘出 main.ts 的真代码执行)═══════════════════════════ */

const mainSrc = src('../client/src/main.ts');

/**
 * 摘 `inputStep` 的**输入 → 预测 → 上行**这一段(到 HUD 读数之前),写法同 WS-FND-261:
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
return { inputStep, setSession: (s) => { session = s; }, setPlayerId: (v) => { playerId = v; } };`,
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
}

function unitRig(): UnitRig {
  const predictor = new LocalPredictor();
  const cmds: InputCmd[] = [];
  const origStep = predictor.step.bind(predictor);
  predictor.step = (c: InputCmd) => { cmds.push({ ...c }); return origStep(c); };
  const me = { id: ME, x: 10, y: 10, z: 0, stateFlag: IDX_NORMAL, carryingEntityId: '' };
  const handle = { store: { state: { players: [me] }, localPlayerId: ME, lastAckedSeq: -1 } };
  const ctl: Ctl = { x: 0, y: 0, jump: false, seq: 0 };
  const rig = makeRig(handle, predictor, ctl);
  rig.setPlayerId(ME);
  const sent: MoveIntent[] = [];
  rig.setSession({ sendMove: (i) => { sent.push(i); return true; } });
  return { rig, predictor, ctl, me, sent, cmds };
}

ta('FND295-c0 前提:冻结集含 GHOST_BUBBLE,摘出的 inputStep 已去类型、可执行', async () => {
  ok(MOVE_BLOCKING_FLAGS.includes('GHOST_BUBBLE'), 'MOVE_BLOCKING_FLAGS 含 GHOST_BUBBLE');
  ok(inputStepJs.includes('inputStep') && !inputStepJs.includes(': void'), '前提:摘出的 inputStep 已去类型,只剩可执行的 JS');
  const real = (rt: Rt, id: string) => rt.state.players.find((x) => x.id === id);
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  knockDown(sim, 'p2');
  steps(rt, 2);
  const p = real(rt, 'p2');
  ok(p !== undefined, '快照里有 p2');
  eq(predictParamsOf(p).frozen, true, '真实服务端快照里倒地者的 predictParamsOf.frozen');
});

ta('FND295-c1 ★ 端到端:flag 取自真实服务端快照 ⇒ 倒地期间一条 MOVE 都不发、命令清零、seq 不断;复活后恢复上行', async () => {
  const { rt, sim } = scene(['p1', 'p2', 'p3']);
  /* 一拍 = 房间 step(服务端投影)+ 客户端读自己的快照 stateFlag + inputStep。 */
  const beatOf = (c: UnitRig): void => {
    rt.step();
    c.me.stateFlag = flagOf(rt, 'p2');
    c.rig.inputStep();
  };
  /* 基线:单独一套客户端。它按住方向键走了 6 拍,预测位置已经领先桩的权威位置(钉在 (10,10)),
     所以倒地段不能复用它(冻结后预测器被权威拉回,会被误读成「倒地期间还在动」)。 */
  const g = unitRig();
  g.ctl.x = 1;
  g.ctl.y = -1;
  for (let i = 0; i < 2; i += 1) beatOf(g);
  g.sent.length = 0;
  g.cmds.length = 0;
  for (let i = 0; i < 6; i += 1) beatOf(g);
  eq(g.sent.length, 6, '基线:没倒地时每拍照发 MOVE(证明这套接线本身会上行)');
  ok(g.cmds.every((c) => c.moveX === 1 && c.moveY === -1), '基线:命令原样进预测器');

  /* 倒地段:另起一套、零输入预热(同 261 c2 的 warm),预测位置与桩的权威位置一致后才按住方向键并打倒。 */
  const u = unitRig();
  const beat = (): void => { beatOf(u); };
  for (let i = 0; i < 2; i += 1) beat();
  u.sent.length = 0;
  u.cmds.length = 0;
  u.ctl.x = 1;
  u.ctl.y = -1;
  knockDown(sim, 'p2');
  const before = { ...u.predictor.pos };
  for (let i = 0; i < 40; i += 1) beat();
  eq(u.me.stateFlag, IDX_GHOST_BUBBLE, '前置:客户端读到的自己 stateFlag = GHOST_BUBBLE');
  eq(u.sent.length, 0, '倒地期间上行 MOVE 条数');
  eq(u.cmds.length, 40, '每拍仍进预测器一条(seq 流不断)');
  ok(u.cmds.every((c) => c.moveX === 0 && c.moveY === 0 && c.jump === false), '倒地期间进预测器的命令必须清零');
  ok(u.cmds.every((c, i) => i === 0 || c.seq === u.cmds[i - 1]!.seq + 1), 'seq 必须连续(服务端按它记 ack)');
  ok(Math.abs(u.predictor.pos.x - before.x) < 1e-9 && Math.abs(u.predictor.pos.y - before.y) < 1e-9, '倒地期间预测位置不应动');

  ok(sim.revivePlayer('p2', 50), '前置:复活');
  u.sent.length = 0;
  beat();
  eq(u.me.stateFlag, IDX_NORMAL, '复活后客户端读到的 stateFlag 回 NORMAL');
  eq(u.sent.length, 1, '复活后第一拍恢复上行');
  for (let i = 0; i < 10; i += 1) beat();
  eq(u.sent.length, 11, '复活后继续每拍上行');
  console.log('  读数(真快照 → 摘出的 inputStep):倒地 40 拍上行 0 条;复活后 11 拍上行 11 条');
});

/* ═══════════════════════════ d 源码接线 ═══════════════════════════ */

ta('FND295-d1 world_sim.ts#bodyStateOf:读 vitals.downed 返回 GHOST_BUBBLE,且排在眩晕 / 泡泡判定之前;返回类型含 GHOST_BUBBLE', async () => {
  const sim = strip(src('../server/src/sim/world_sim.ts'));
  const i = sim.indexOf('bodyStateOf(playerId: string)');
  ok(i >= 0 && sim.indexOf('bodyStateOf(playerId: string)', i + 1) < 0, 'world_sim.ts 里恰有一处 bodyStateOf 定义');
  const end = sim.indexOf('\n  }\n', i);
  const head = sim.slice(i, sim.indexOf('{', i));
  const body = sim.slice(i, end);
  ok(/'GHOST_BUBBLE'/.test(head), 'bodyStateOf 的返回类型含 GHOST_BUBBLE');
  const iDown = body.search(/this\.vitals\.get\(playerId\)\?\.downed === true/);
  const iStun = body.search(/this\.vitals\.stunOf\(playerId\) > 0/);
  const iTrap = body.search(/isTrapped\(this\.liveBubbleOf\(playerId\)\)/);
  ok(iDown >= 0 && /this\.vitals\.get\(playerId\)\?\.downed === true\)\s*return 'GHOST_BUBBLE'/.test(body), 'bodyStateOf 读 vitals.downed 返回 GHOST_BUBBLE');
  ok(iStun >= 0 && iTrap >= 0, 'bodyStateOf 仍读 stunOf / isTrapped(liveBubbleOf)');
  ok(iDown < iStun && iDown < iTrap, '倒地判定排在眩晕 / 泡泡之前(优先级倒地 > 泡泡 > 眩晕)');
  ok(/return 'NORMAL'/.test(body), 'bodyStateOf 兜底 NORMAL');
});

ta('FND295-d2 移动闸的 DOWNED 闸与 bodyStateOf 读同一个真值(vitals.get(...).downed),且 room.ts 仍只经 bodyStateOf 投影', async () => {
  const sim = strip(src('../server/src/sim/world_sim.ts'));
  const k = sim.indexOf("this.lastMoveRejection = 'DOWNED'");
  ok(k >= 0, 'applyPlayerMove 里应有 DOWNED 闸');
  ok(/this\.vitals\.get\(playerId\)\?\.downed === true/.test(sim.slice(Math.max(0, k - 200), k)), 'DOWNED 闸读 vitals.get(playerId)?.downed');
  const room = strip(src('../server/src/net/room.ts'));
  ok(/view\.bodyStateOf/.test(room) && /host\.bodyStateOf/.test(room), 'room.ts 经 bodyStateOf 读口投影(不另起第二个写入点)');
  eq((room.match(/out\.stateFlag\s*=/g) ?? []).length, 1, 'room.ts 里 stateFlag 仍只有一处写入点');
});

runAsyncQueue().then(() => {
  console.log(`\n[WS-FND-295] ${passed}/${total} 通过`);
  process.exit(passed === total ? 0 : 1);
});
