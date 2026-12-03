/**
 * WS-FND-300 · 复活 / 击退之后「客户端每秒上行 24~33 条 MOVE、服务端位置却不动」的吸收态:
 * 拒收必须有回执,客户端据回执把预测基准重锚到服务端权威,之后的 MOVE 才能重新被放行。
 *
 * ## 症状(evid-post-b 真浏览器读数,WS-FND-295 之后)
 *
 * B_keys / B_stick 8 遍里 4 遍:`sim.revivePlayer`(半血)后服务端位置只走约 0.28 格就停住,
 * 客户端仍每秒上行 24~33 条 MOVE,复活后 2 s 内 `WORLD_REJECTED` 为 0。
 * 击退(`sim.applyKnockback`)之后按住方向键同形:12 s 内客户端发 166~304 次,服务端 `applyPlayerMove`
 * 只被调到 1~4 次,松键后恢复。修前修后都出现(不是 295 引入的)。
 *
 * ## 根因(node 无浏览器复现 + 逐包读数,见本文件 a 组;一个机理、两种触发源)
 *
 * 上行位置是**绝对坐标**,而且是 `predictor.step()` 的返回值(`main.ts#inputStep`:先 step、再
 * `onAuthoritative`、最后 `sendMove(p)`)= 权威 + **所有在途未确认命令**的步长 + 本拍 1 步。
 * 正常时服务端已应用上一包,权威 = 上一包位置,距离 = 1 步 ≤ 单包上界 4.5 × DT × 1.6 = 1.6 步。
 * 一旦**有一包被拒**(权威没跟上),此后每一包距权威都 ≥ 2 步 > 1.6 步 ⇒ 包包判 `AC:TELEPORT`,
 * 自我维持:
 *
 * ```text
 * 1 AC 拒收不发任何回执(`ws_server.ts` 只对 `worldRejected === true` 发 reject 帧),
 *   ack 却照推进(它不看裁决)⇒ 客户端被拒的命令被当成「已处理」剪掉,无从得知服务端没跟上;
 * 2 `predictor.onAuthoritative` 比的是 predicted 与 resimulate(权威, pending):二者由同一份 pending
 *   推出,差恒小 ⇒ 永不 SNAP(RECONCILE_HARD_SNAP = 1.5),预测基准永远「权威 + 在途步数」;
 * 3 逃逸只有松键(松键后上行 = 预测位置 + 0 步)或「ack 恰好先到」的相位运气。
 * ```
 *
 * 触发源(不同,机理相同):
 * - 复活:倒地期间客户端冻结停发(WS-FND-295),AC 申报水位 `lastMoveTick` 无处推进,落后整整一个窗口;
 *   复活后浏览器主线程被渲染占满、`setInterval` 迟到 ⇒ `main.ts` 一次补 3 个 tick(`INPUT_CATCHUP_MAX`),
 *   3 包落同一服务端帧,第 3 包命中 `anticheat.ts` §6.2b 零跨度突发(对诚实客户端的误判),随后进入吸收态;
 * - 击退:世界 KNOCKBACK 闸整包拒收一包,权威此后不再跟随客户端路径,同样进入吸收态。
 *
 * ## 修法(不改任何判据常量、不改 shared/**)
 *
 * 1 服务端 `ws_server.ts`:AC 拒收也下发 `{t:'reject', kind:'MOVE', code:'AC_REJECTED', seq, corrected}`;
 *   `WORLD_REJECTED` 补 `seq`。`kind` 仍是 `MOVE` ⇒ 客户端不会把会话打成 failed(WS-FND-179-10/11);
 * 2 客户端 `predictor.onRejected`:把预测器重锚到 `corrected` 并清空待确认队列(保留 acked);
 *   用 `seq` 门防抖 —— 重锚时已发出的最大 seq 及更小者的回执一律忽略(那些包从旧路径发出,在途期间
 *   必然还会陆续被拒,每个都重锚会把已被接受的新路径又拉回旧点);
 * 3 `main.ts#onReject` 首行调 `predictor.onRejected(r)`。
 *
 * ## 判据分组
 *
 *   a 真 WS 闭环(复活 / 击退两个触发源):触发源真的生效(前提)⇒ 之后 1.5 s 的权威位移 ≥ 4 格,
 *     且复活后 AC 拒收条数有上界(修前 ~120 条、位移 0);
 *   b `LocalPredictor.onRejected`:重锚、seq 门、坏帧忽略、reset 清门;
 *   d 源码接线:`ws_server.ts` 两种回执都带 seq、`main.ts#onReject` 先重锚再分档、补 tick 上限与 main.ts 对账。
 *
 * ⚠️ 诚实边界:a 是真 WS + 真会话 + 真预测器,但 `inputStep` / `onReject` 是摘出来在 Node 里跑的,不是真浏览器;
 *    「主线程停顿 130 ms 后补 3 tick」是对浏览器软渲染卡顿的**模拟**(落后 ≥ 3 tick 时 `main.ts:1413-1421` 补 3 个 tick 的结果;平时每回调一拍,不复刻持续补 tick,原因见 `Cli.start`);
 *    读数是本机回环(下行延迟 ≈ 0)。没有真浏览器读数。
 *
 * 运行:`tsx tests/WS-FND-300-revive-move-resume.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { WORLD_SIZE } from '../shared/world/overworld.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';
import { STATE_FLAG_NAMES } from '../shared/types/wire.ts';
import { createSession, type RejectFrame, type SessionHandle } from '../client/src/net/session.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { LocalPredictor, predictParamsOf } from '../client/src/net/predictor.ts';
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
  console.log('[WS-FND-300] 拒收回执 + 客户端重锚:复活 / 击退后移动恢复放行');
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

/* 期望值不从被测实现取:GHOST_BUBBLE 的下标写成字面量,并在 a0 与词表对账。 */
const IDX_GHOST_BUBBLE = 5;
/** 一步的位移 = BASE_MOVE_SPEED × DT(与 `prediction.ts#predictStep` 同式,这里独立算一遍)。 */
const STEP = BASE_MOVE_SPEED * DT;

/* ═══════════════════════════ 摘出 main.ts 的真代码执行 ═══════════════════════════ */

const mainSrc = src('../client/src/main.ts');

/** 摘 `inputStep` 的**输入 → 预测 → 上行**这一段(到 HUD 读数之前),写法同 WS-FND-261 / 295。 */
function inputStepSource(code: string): string {
  const head = 'const inputStep = ';
  const i = code.indexOf(head);
  ok(i >= 0 && code.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const inputStep');
  const tail = 'const near = nearestWildlife(p);';
  const j = code.indexOf(tail, i);
  ok(j > i, '前提:inputStep 之后有 HUD 读数起点(摘取终点)');
  return `${code.slice(i, j)}\n  };`;
}

/** 摘 `createSession` 里的 `onReject` 回调原文(到「WS-FND-113 第 4 处」注释之前)。 */
function onRejectSource(code: string): string {
  const head = 'onReject: (r) => {';
  const i = code.indexOf(head);
  ok(i >= 0 && code.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 `onReject: (r) => {`');
  const tail = '/* ★ WS-FND-113 第 4 处:`epoch >= 2`';
  const j = code.indexOf(tail, i);
  ok(j > i, '前提:onReject 之后有「第 4 处」注释(摘取终点)');
  return code.slice(i, j);
}

const tsOpts = { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } };
const inputStepJs = ts.transpileModule(inputStepSource(mainSrc), tsOpts).outputText;
const onRejectJs = ts.transpileModule(`const events = { ${onRejectSource(mainSrc)} };`, tsOpts).outputText;

interface Ctl { x: number; y: number; jump: boolean; seq: number }
interface SessionLike { sendMove: (i: unknown) => boolean }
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

/** 把摘出来的 `onReject` 接上**真的**预测器;`lastReject` 是它写的本地留证(桩成闭包变量)。 */
function realOnReject(
  predictor: LocalPredictor,
  warns: unknown[][],
): { onReject: (r: RejectFrame) => void; last: () => string } {
  const factory = new Function(
    'predictor', 'console',
    `let lastReject = '';\n${onRejectJs}\nreturn { onReject: events.onReject, last: () => lastReject };`,
  );
  /* console 是桩:连接级失败才 console.warn,游戏内事件(WORLD_REJECTED / AC_REJECTED)不许走到它(a5 钉)。 */
  const stubConsole = { warn: (...a: unknown[]) => { warns.push(a); } };
  return factory(predictor, stubConsole) as { onReject: (r: RejectFrame) => void; last: () => string };
}

/* ═══════════════════════════ a 真 WS 闭环 ═══════════════════════════ */

type Rt = ReturnType<typeof assemble>['runtime'];
interface SimX {
  physics: { bodies: Map<string, unknown> };
  lastMoveRejection: string | null;
}
const simX = (sim: WorldSim): SimX => sim as unknown as SimX;

/** 与 `main.ts:1413` 的 `INPUT_CATCHUP_MAX` 同值(d3 与源码对账)。 */
const INPUT_CATCHUP_MAX = 3;

type Tally = Record<string, number>;
type Phase = 'pre' | 'post';
const sumBy = (t: Tally, prefix: string): number =>
  Object.entries(t).filter(([k]) => k.startsWith(prefix)).reduce((s, [, v]) => s + v, 0);

class Cli {
  readonly store = new ClientStateStore();
  readonly predictor = new LocalPredictor();
  readonly ctl: Ctl = { x: 0, y: 0, jump: false, seq: 0 };
  readonly rig: Rig;
  readonly session: SessionHandle;
  readonly id: string;
  /** 客户端收到的 reject 帧按 code 计数(没有 code 退回 kind)。 */
  readonly rejectCodes: Tally = {};
  /** `onReject` 触发的 console.warn 调用(桩收集)。 */
  readonly warns: unknown[][] = [];
  /** 摘出的 `onReject` 最近一次写的 `lastReject` 文案。 */
  readonly lastRejectText: () => string;
  /** 到这个时刻之前,输入定时器的回调整体被推迟(模拟浏览器主线程被渲染占满)。 */
  stallUntil = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  /* 不用参数属性:`erasableSyntaxOnly` 禁止(TS1294),Node 的类型擦除也跑不了它。 */
  constructor(id: string, port: number, rt: Rt) {
    this.id = id;
    this.rig = makeRig({ store: this.store }, this.predictor, this.ctl);
    const real = realOnReject(this.predictor, this.warns);
    this.lastRejectText = real.last;
    this.session = createSession({
      url: `ws://127.0.0.1:${port}/ws?userId=${encodeURIComponent(id)}&token=${encodeURIComponent(rt.issueJoinToken(id))}`,
      store: this.store,
      events: {
        onFrame: () => undefined,
        onWelcome: (w) => { this.rig.setPlayerId(w.playerId); },
        onReject: (r: RejectFrame) => {
          const k = r.code ?? r.kind ?? '?';
          this.rejectCodes[k] = (this.rejectCodes[k] ?? 0) + 1;
          real.onReject(r);
        },
      },
    });
    this.rig.setSession({ sendMove: (i) => this.session.sendMove(i as never) });
  }

  /**
   * 输入循环:平时每个定时器回调一拍(同 WS-FND-261);只有主线程停顿(`stallUntil`)结束后的第一次回调补满
   * `INPUT_CATCHUP_MAX` 拍(= `main.ts:1413-1421` 的补 tick 规则在「落后 ≥ 3 个 tick」时的结果)。
   * 不复刻 main.ts 的「按 performance.now 持续补」:Node 定时器实际周期 ≈ 32 ms > 服务端 31.25 ms,
   * 逐拍累计的落后量会在 pre 阶段制造随机的同帧双发,夹具自己在触发前就进了吸收态
   * (实测:pre 阶段 38 条 AC:TELEPORT、触发前只走 0.14 格),污染「触发前能走」的前提。
   */
  start(): void {
    this.timer = setInterval(() => {
      if (performance.now() < this.stallUntil) return;
      const n = this.stallUntil > 0 ? INPUT_CATCHUP_MAX : 1;
      this.stallUntil = 0;
      for (let i = 0; i < n; i += 1) this.rig.inputStep();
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

type Kind = 'revive' | 'knock';
interface Reading {
  /** pre 阶段(没触发前)服务端权威已走的格数(证明这套接线本身会走)。 */
  preWalked: number;
  /** 起点(setPlayerPos 之后、行走之前)的权威 x,诊断用。 */
  x0: number;
  /** 第一条被拒包:前面放行了几条、哪个阶段、裁决细节(诊断用)。 */
  firstBad: string;
  tally: Record<Phase, Tally>;
  /** 触发后最后 1.5 s 的服务端权威位移(格,沿行走方向)。 */
  walked: number;
  rejectCodes: Tally;
  /** `onReject` 触发的 console.warn 次数(游戏内拒收不该有)。 */
  warns: number;
  /** 摘出的 `onReject` 最近一次写的 lastReject 文案。 */
  lastReject: string;
  /** 场景结束时(关会话之前)真 session 的状态。 */
  sessionState: string;
}

const ID = 'evR300';

async function runScenario(kind: Kind): Promise<Reading> {
  const a = assemble({
    roomId: `rv300_${kind}`, ownerId: 'u_host', sizeCells: WORLD_SIZE, mobs: false, overworld: true,
    memory: true, db: null, archiveSink: null, alchemyEnv: {},
  });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  let phase: Phase = 'pre';
  const tally: Record<Phase, Tally> = { pre: {}, post: {} };
  let okSoFar = 0;
  let firstBad = '(无)';
  type MoveVerdict = { allowed?: boolean; worldRejected?: boolean; violation?: { kind?: string; detail?: string } };
  const rtx = rt as unknown as { applyMove: (u: string, i: unknown) => MoveVerdict };
  const orig = rtx.applyMove.bind(rt);
  rtx.applyMove = (u, i) => {
    const v = orig(u, i);
    if (u === ID) {
      let cls = 'OK';
      if (v?.allowed !== true) {
        cls = v?.worldRejected === true
          ? `WORLD:${simX(sim).lastMoveRejection ?? '?'}`
          : `AC:${v?.violation?.kind ?? '?'}`;
      }
      tally[phase][cls] = (tally[phase][cls] ?? 0) + 1;
      if (cls === 'OK') okSoFar += 1;
      else if (firstBad === '(无)') firstBad = `${phase} 阶段第 ${okSoFar + 1} 包 ${cls} ${v?.violation?.detail ?? ''}`;
    }
    return v;
  };

  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: DT * 1000, requireToken: false });
  const C = new Cli(ID, srv.port, rt);
  try {
    await until(() => simX(sim).physics.bodies.has(ID), 15000, '玩家入场');
    sim.setPlayerPos(ID, 256.5, 260.5);
    /* 先等客户端的 store 读到新位置再起输入循环:否则预测器按入场点播种,首包带着几百格的位移被判 TELEPORT
       (实测首包 365.585 格),夹具自己在 pre 阶段就进了吸收态,后面的读数全被污染。 */
    await until(() => Math.abs((C.mine()?.x ?? 0) - 256.5) < 0.01 && Math.abs((C.mine()?.y ?? 0) - 260.5) < 0.01, 5000, '客户端读到玩家的新位置');
    C.start();
    await sleep(600); // 预测器 / 快照 / ack 稳定
    const x0 = sim.playerPosition(ID)!.x;
    C.ctl.x = 1;
    await sleep(1200); // pre:正常行走
    const preWalked = sim.playerPosition(ID)!.x - x0;

    if (kind === 'revive') {
      sim.vitals.applyDamage(ID, 99999, { ignoreIframe: true });
      ok(sim.vitals.get(ID)?.downed === true, '前置:真的倒地了(vitals.downed)');
      await until(() => C.mine()?.stateFlag === IDX_GHOST_BUBBLE, 5000, '客户端读到倒地 stateFlag(GHOST_BUBBLE)');
      /* 冻结 ≥ 1 s ⇒ AC 申报水位落后整整一个窗口(SPEED_WINDOW_TICKS = 32 帧);这里取 1.5 s ≈ 48 帧。 */
      await sleep(1500);
      phase = 'post';
      /* 浏览器软渲染卡顿:复活后输入定时器被推迟 130 ms ⇒ 解冻后第一次回调补满 3 个 tick。 */
      C.stallUntil = performance.now() + 130;
      ok(sim.revivePlayer(ID, sim.vitals.get(ID)!.maxHp * 0.5), '前置:半血复活成功');
    } else {
      const pos = sim.playerPosition(ID)!;
      phase = 'post';
      ok(sim.applyKnockback(ID, pos.x + 1, pos.y, 1.2), '前置:击退生效');
    }
    await sleep(900); // 给恢复留出的过渡
    const x1 = sim.playerPosition(ID)!.x;
    await sleep(1500);
    const x2 = sim.playerPosition(ID)!.x;
    return {
      preWalked, x0, firstBad, tally, walked: x2 - x1, rejectCodes: { ...C.rejectCodes },
      warns: C.warns.length, lastReject: C.lastRejectText(), sessionState: C.session.state,
    };
  } finally {
    C.stop();
    await srv.close().catch(() => undefined);
  }
}

const scenarioCache = new Map<Kind, Promise<Reading>>();
const scenario = (kind: Kind): Promise<Reading> => {
  let p = scenarioCache.get(kind);
  if (p === undefined) {
    p = runScenario(kind);
    scenarioCache.set(kind, p);
  }
  return p;
};

/** 恢复判据的下限:满速 4.5 格/秒 × 1.5 s = 6.75 格;取 4.0 留足机器负载余量,修前读数是 ≈ 0。 */
const RESUME_MIN_CELLS = 4.0;
/** 触发后违规流水上界:修前 ~120 条(包包 TELEPORT);修后只剩回执到达前在途的几包。 */
const POST_AC_REJECT_CAP = 12;
const POST_OK_MIN = 40;

ta('FND300-a0 词表对账:GHOST_BUBBLE 下标 = 5;摘出的 inputStep / onReject 已去类型、可执行', async () => {
  eq(STATE_FLAG_NAMES.indexOf('GHOST_BUBBLE'), IDX_GHOST_BUBBLE, 'GHOST_BUBBLE 的词表下标');
  ok(inputStepJs.includes('inputStep') && !inputStepJs.includes(': void'), '摘出的 inputStep 只剩可执行的 JS');
  ok(onRejectJs.includes('events') && !onRejectJs.includes('RejectFrame'), '摘出的 onReject 只剩可执行的 JS');
});

for (const kind of ['revive', 'knock'] as const) {
  const label = kind === 'revive' ? '复活(冻结 1.5 s 后主线程停顿 130 ms ⇒ 补 3 tick)' : '击退(行走中 applyKnockback 1.2 格)';

  ta(`FND300-a1 [真 WS · ${label}] 前提:触发前正常行走(≥ 3 格),且触发源真的生效`, async () => {
    const r = await scenario(kind);
    ok(r.preWalked >= 3, `触发前 1.2 s 权威应走 ≥ 3 格(这套接线本身要能走),实得 ${r.preWalked.toFixed(3)}(x0=${r.x0};首个被拒:${r.firstBad};pre 裁决 ${JSON.stringify(r.tally.pre)};reject ${JSON.stringify(r.rejectCodes)})`);
    if (kind === 'revive') {
      ok(sumBy(r.tally.post, 'AC:') >= 1,
        `复活后应至少有 1 包被反作弊拒收(冻结后补 tick 突发,anticheat.ts §6.2b)—— 触发源没生效则本判据不成立:${JSON.stringify(r.tally.post)}`);
    } else {
      ok((r.tally.post['WORLD:KNOCKBACK'] ?? 0) >= 1,
        `击退后应至少有 1 包被世界 KNOCKBACK 闸拒收 —— 触发源没生效则本判据不成立:${JSON.stringify(r.tally.post)}`);
    }
  });

  ta(`FND300-a2 ★ [真 WS · ${label}] 恢复:触发 0.9 s 后的 1.5 s 内,服务端权威位移 ≥ ${RESUME_MIN_CELLS} 格(修前 ≈ 0:包包 AC:TELEPORT)`, async () => {
    const r = await scenario(kind);
    ok(r.walked >= RESUME_MIN_CELLS,
      `一直按住方向键,权威应继续走:期望 ≥ ${RESUME_MIN_CELLS} 格,实得 ${r.walked.toFixed(3)}(post 裁决 ${JSON.stringify(r.tally.post)};客户端收到的 reject ${JSON.stringify(r.rejectCodes)})`);
  });

  ta(`FND300-a3 ★ [真 WS · ${label}] 触发后违规流水有上界(AC 拒收 ≤ ${POST_AC_REJECT_CAP}),放行 ≥ ${POST_OK_MIN} 条`, async () => {
    const r = await scenario(kind);
    const ac = sumBy(r.tally.post, 'AC:');
    ok(ac <= POST_AC_REJECT_CAP, `触发后 AC 拒收条数:期望 ≤ ${POST_AC_REJECT_CAP},实得 ${ac}(${JSON.stringify(r.tally.post)})`);
    ok((r.tally.post.OK ?? 0) >= POST_OK_MIN, `触发后放行条数:期望 ≥ ${POST_OK_MIN},实得 ${r.tally.post.OK ?? 0}(${JSON.stringify(r.tally.post)})`);
  });

  ta(`FND300-a6 [真 WS · ${label}] 回执只给被拒的包:AC_REJECTED / WORLD_REJECTED 帧数不超过服务端对应的裁决条数`, async () => {
    const r = await scenario(kind);
    const ac = sumBy(r.tally.pre, 'AC:') + sumBy(r.tally.post, 'AC:');
    const world = sumBy(r.tally.pre, 'WORLD:') + sumBy(r.tally.post, 'WORLD:');
    ok((r.rejectCodes.AC_REJECTED ?? 0) <= ac,
      `客户端收到的 AC_REJECTED 帧不应多于服务端 AC 拒收条数 ${ac}(放行的包也发回执就会超),实得 ${JSON.stringify(r.rejectCodes)}`);
    ok((r.rejectCodes.WORLD_REJECTED ?? 0) <= world,
      `客户端收到的 WORLD_REJECTED 帧不应多于服务端世界拒收条数 ${world},实得 ${JSON.stringify(r.rejectCodes)}`);
  });
}

ta('FND300-a4 ★ [真 WS · 复活] 客户端真的收到了 AC 拒收的回执(code AC_REJECTED):回执通路本身存在', async () => {
  const r = await scenario('revive');
  ok((r.rejectCodes.AC_REJECTED ?? 0) >= 1, `客户端应收到 ≥ 1 条 AC_REJECTED,实得 ${JSON.stringify(r.rejectCodes)}`);
});

ta('FND300-a5 [真 WS · 复活] AC_REJECTED / WORLD_REJECTED 是游戏内事件:onReject 不 console.warn,lastReject 有「回退权威坐标」留痕', async () => {
  const r = await scenario('revive');
  eq(r.warns, 0, 'onReject 触发的 console.warn 次数(连接级失败才告警)');
  ok(r.lastReject.includes('回退权威坐标'), `lastReject 应是游戏内拒收的留痕,实得 ${JSON.stringify(r.lastReject)}`);
});

ta('FND300-a7 ★ [真 WS · 复活 / 击退] 游戏内拒收(kind:MOVE)只留痕:会话状态仍是 live,不被打成 failed', async () => {
  for (const kind of ['revive', 'knock'] as const) {
    const r = await scenario(kind);
    eq(r.sessionState, 'live', `${kind}:收到拒收回执后会话状态(kind 不是 MOVE 会被 session.ts 当连接级失败)`);
  }
});

/* ═══════════════════════════ b LocalPredictor.onRejected ═══════════════════════════ */

const cmd = (seq: number): InputCmd => ({ seq, moveX: 1, moveY: 0, jump: false });
/** 起点 (10,10),按住 +x 走 n 步(seq 从 1 起)。 */
function walker(n: number): LocalPredictor {
  const p = new LocalPredictor({ x: 10, y: 10, z: 0 });
  for (let i = 1; i <= n; i += 1) p.step(cmd(i));
  return p;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

ta('FND300-b1 onRejected 重锚:预测位置 = corrected,待确认队列清空,acked 保留', async () => {
  const p = walker(4);
  p.onAuthoritative({ x: 10, y: 10, z: 0, ackedSeq: 1 });
  ok(p.pendingCount === 3, `前提:ack 1 之后还剩 3 条在途(实得 ${p.pendingCount})`);
  ok(p.pos.x > 10 + 2 * STEP, '前提:预测领先权威 ≥ 2 步(吸收态的形态)');
  ok(p.renderPos.x - p.pos.x > 0.05, `前提:onAuthoritative 的 SMOOTH 留下了视觉偏移(渲染位置 − 逻辑位置 = ${(p.renderPos.x - p.pos.x).toFixed(4)})`);
  const did = p.onRejected({ seq: 2, corrected: { x: 10.25, y: 10, z: 0 } });
  eq(did, true, '合法回执应返回 true(已重锚)');
  ok(near(p.pos.x, 10.25) && near(p.pos.y, 10), `位置应等于 corrected,实得 ${JSON.stringify(p.pos)}`);
  eq(p.pendingCount, 0, '待确认队列清空');
  ok(near(p.renderPos.x, p.pos.x) && near(p.renderPos.y, p.pos.y), `视觉偏移清零(渲染位置 = 逻辑位置),实得 ${JSON.stringify(p.renderPos)} vs ${JSON.stringify(p.pos)}`);
  eq(p.lastAckedSeq, 1, 'acked 保留(它是服务端确认的事实,与重锚无关)');
});

ta('FND300-b2 ★ seq 门:重锚时已发出的最大 seq 及更小者的回执一律忽略;之后新发的包被拒才再重锚', async () => {
  const p = walker(4);
  eq(p.onRejected({ seq: 2, corrected: { x: 10, y: 10, z: 0 } }), true, '首个回执重锚');
  p.step(cmd(5));
  const afterStep = p.pos.x;
  ok(near(afterStep, 10 + STEP), `重锚后新走 1 步,位置 = 10 + 1 步(实得 ${afterStep})`);
  eq(p.onRejected({ seq: 3, corrected: { x: 10, y: 10, z: 0 } }), false, 'seq 3(旧路径在途包)忽略');
  eq(p.onRejected({ seq: 4, corrected: { x: 10, y: 10, z: 0 } }), false, 'seq 4(重锚时已发出的最大 seq)忽略');
  ok(near(p.pos.x, afterStep), '被忽略的回执不得把已走出的新路径拉回旧点');
  eq(p.onRejected({ seq: 5, corrected: { x: 10, y: 10, z: 0 } }), true, 'seq 5(重锚之后发的包)被拒 ⇒ 再重锚');
  ok(near(p.pos.x, 10), '再重锚后回到 corrected');
});

ta('FND300-b3 坏帧忽略且不抛:缺 seq / seq 非有限 / 缺 corrected / corrected 含 NaN / null', async () => {
  const p = walker(3);
  const before = JSON.stringify(p.pos);
  const bad: unknown[] = [
    {},
    { seq: 2 },
    { corrected: { x: 10, y: 10, z: 0 } },
    { seq: Number.NaN, corrected: { x: 10, y: 10, z: 0 } },
    { seq: 2, corrected: { x: Number.NaN, y: 10, z: 0 } },
    { seq: 2, corrected: { x: 10, y: Number.POSITIVE_INFINITY, z: 0 } },
    { seq: 2, corrected: null },
  ];
  for (const f of bad) {
    eq(p.onRejected(f as never), false, `坏帧 ${JSON.stringify(f)} 应被忽略`);
  }
  eq(JSON.stringify(p.pos), before, '坏帧不得改位置');
  eq(p.pendingCount, 3, '坏帧不得动待确认队列');
});

ta('FND300-b4 reset 清 seq 门:重连后命令序号从 1 重来,首个回执仍能重锚', async () => {
  const p = walker(5);
  eq(p.onRejected({ seq: 2, corrected: { x: 10, y: 10, z: 0 } }), true, '重连前:重锚一次(门抬到 5)');
  p.reset({ x: 20, y: 20, z: 0 });
  p.step(cmd(1));
  eq(p.onRejected({ seq: 1, corrected: { x: 20, y: 20, z: 0 } }), true, 'reset 之后 seq 1 的回执不得被旧门挡掉');
  ok(near(p.pos.x, 20), 'reset 之后重锚到新 corrected');
});

ta('FND300-b5 z:corrected 带 z ⇒ 采纳;缺 z ⇒ 沿用当前预测高度', async () => {
  const p = new LocalPredictor({ x: 10, y: 10, z: 3 });
  p.step(cmd(1));
  eq(p.onRejected({ seq: 1, corrected: { x: 10, y: 10 } }), true, '缺 z 的 corrected 仍合法');
  eq(p.pos.z, 3, '缺 z ⇒ 沿用当前预测高度');
  p.step(cmd(2));
  eq(p.onRejected({ seq: 2, corrected: { x: 10, y: 10, z: 1.5 } }), true, '带 z 的 corrected 合法');
  eq(p.pos.z, 1.5, '带 z ⇒ 采纳 corrected.z');
});

/* ═══════════════════════════ d 源码接线 ═══════════════════════════ */

ta('FND300-d1 ws_server.ts:WORLD_REJECTED 与 AC_REJECTED 两种回执都带 intent.seq 与 corrected', async () => {
  const ws = strip(src('../server/src/net/ws_server.ts'));
  ok(/code:\s*'AC_REJECTED'/.test(ws), 'ws_server.ts 应发 code: AC_REJECTED');
  ok(/code:\s*'WORLD_REJECTED'/.test(ws), 'ws_server.ts 仍发 code: WORLD_REJECTED');
  const withSeq = ws.match(/seq:\s*intent\.seq/g) ?? [];
  ok(withSeq.length >= 2, `两种 reject 帧都应带 seq: intent.seq,实得 ${withSeq.length} 处`);
});

ta('FND300-d2 main.ts#onReject:先 predictor.onRejected(r) 再按 code 分档(分档里有 return,放后面就吃不到)', async () => {
  const body = strip(onRejectSource(mainSrc));
  const i = body.indexOf('predictor.onRejected(r)');
  const j = body.indexOf("'WORLD_REJECTED'");
  ok(i >= 0, 'onReject 里应调 predictor.onRejected(r)');
  ok(j > i, "predictor.onRejected(r) 必须在 'WORLD_REJECTED' 分档(含 return)之前");
  ok(body.includes("'AC_REJECTED'"), 'AC_REJECTED 应与 WORLD_REJECTED 同档(游戏内事件,不 console.warn)');
});

ta('FND300-d3 对账:本文件复刻的补 tick 上限 = main.ts 的 INPUT_CATCHUP_MAX', async () => {
  const m = /const INPUT_CATCHUP_MAX = (\d+);/.exec(mainSrc);
  ok(m !== null, 'main.ts 应有 const INPUT_CATCHUP_MAX');
  eq(Number(m![1]), INPUT_CATCHUP_MAX, 'INPUT_CATCHUP_MAX');
});

runAsyncQueue().then(() => {
  console.log(`\n[WS-FND-300] ${passed}/${total} 通过`);
  process.exit(passed === total ? 0 : 1);
});
