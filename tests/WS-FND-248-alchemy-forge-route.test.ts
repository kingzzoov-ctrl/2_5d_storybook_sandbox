/**
 * WS-FND-248 —— 炼金三层路线的服务端:在炉 job 账本、路线判别、结算与权限。
 *
 * 账本部分判 `alchemy/forge_jobs.ts`(纯逻辑):时间一律由判据以毫秒传入,账本不读时钟、
 * 不读随机数,所以每条都是确定性驱动。覆盖:
 *   每人同时最多 1 个在炉 / 全局并发上限 / 超时按失败 / 迟到的完成不当成功 /
 *   超时 job 不永占炉位 / 邮箱按玩家隔离 / 离线很久之后仍能取回 / 重复与未知 jobId 不乱账。
 * LLM 一律用脚本化桩,**不外呼网络**。
 */

import { FEW_SHOTS } from '../server/src/alchemy/prompt.ts';
import { FORGE_NO_RESULT_MESSAGE } from '../server/src/alchemy/forge_jobs.ts';
import {
  createForgeJobBook,
  FORGE_JOB_TIMEOUT_MS,
  FORGE_MAX_CONCURRENT,
  type ForgeJobBook,
  type ForgeJobOutcome,
  forgedItemIdOf,
} from '../server/src/alchemy/forge_jobs.ts';
import { ACTION_PERMISSION, PERMISSION_MATRIX, RoomAction, can } from '../server/src/net/room.ts';
import { assemble } from '../server/src/index.ts';
import { mulberry32 } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, matchRecipeByTags } from '../shared/constants/items.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { useAlchemyFurnace } from '../server/src/net/actions/use_alchemy_furnace.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';

let total = 0;
let passed = 0;

function t(name: string, fn: () => void): void {
  total += 1;
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
  }
}

function eq<T>(actual: T, expected: T, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${what}:期望 ${JSON.stringify(expected)},实得 ${JSON.stringify(actual)}`);
  }
}

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(what);
}

/** 提交并要求成功;被拒就把拒因原样抛出,红因一眼可见。 */
function submitOk(book: ForgeJobBook, actorId: string, itemIds: number[], atMs: number): string {
  const r = book.submit({ actorId, itemIds, atMs });
  if (!r.ok) throw new Error(`提交被拒:${r.reason}`);
  return r.jobId;
}

const OK_OUT: ForgeJobOutcome = {
  ok: true,
  itemName: '雾灯',
  itemId: 12345,
  firstDiscovery: true,
};

console.log('[WS-FND-248] 炼金三层路线:在炉 job 账本');

t('空账本:任何玩家 collect 都是 idle 且无结果', () => {
  const book = createForgeJobBook();
  const r = book.collect('p1', 0);
  eq(r.phase, 'idle', 'phase');
  eq(r.results.length, 0, 'results 条数');
  eq(book.brewingCount(), 0, '在炉数');
});

t('提交成功:得非空 jobId,在炉数 +1,collect 为 brewing 且无结果', () => {
  const book = createForgeJobBook();
  const jobId = submitOk(book, 'p1', [157, 116], 1000);
  ok(typeof jobId === 'string' && jobId.length > 0, 'jobId 应是非空字符串');
  eq(book.brewingCount(), 1, '在炉数');
  const r = book.collect('p1', 1500);
  eq(r.phase, 'brewing', 'phase');
  eq(r.results.length, 0, 'results 条数');
});

t('后台完成 ⇒ collect 取到 done + 结果,取走即清(再取为 idle)', () => {
  const book = createForgeJobBook();
  const jobId = submitOk(book, 'p1', [157, 116], 1000);
  book.resolve(jobId, OK_OUT, 2000);
  eq(book.brewingCount(), 0, '完成后在炉数');
  const first = book.collect('p1', 2500);
  eq(first.phase, 'done', 'phase');
  eq(first.results.length, 1, 'results 条数');
  const s = first.results[0]!;
  eq(s.jobId, jobId, 'jobId');
  ok(s.outcome.ok && s.outcome.itemName === '雾灯' && s.outcome.firstDiscovery === true, '成功结果应带产物名与首发现标记');
  eq(JSON.stringify(s.itemIds), JSON.stringify([157, 116]), '材料 id 原样带回');
  const second = book.collect('p1', 3000);
  eq(second.phase, 'idle', '取走后再取的 phase');
  eq(second.results.length, 0, '取走后再取的 results');
});

t('ForgeFailure:失败结果带中文原因原样回到玩家', () => {
  const book = createForgeJobBook();
  const jobId = submitOk(book, 'p1', [157, 116], 1000);
  book.resolve(jobId, { ok: false, message: '炉灵打了个盹' }, 2000);
  const r = book.collect('p1', 2500);
  eq(r.phase, 'done', 'phase');
  eq(r.results.length, 1, 'results 条数');
  const s = r.results[0]!;
  ok(!s.outcome.ok && s.outcome.message === '炉灵打了个盹', '失败原因应原样带回');
});

t('每人同时最多 1 个在炉:同人第二次提交被拒且含「炉子正忙」,别人不受影响', () => {
  const book = createForgeJobBook();
  submitOk(book, 'p1', [1, 2], 1000);
  const again = book.submit({ actorId: 'p1', itemIds: [3, 4], atMs: 1100 });
  eq(again.ok, false, '同人第二次提交');
  ok(!again.ok && again.reason.includes('炉子正忙'), '拒因应含「炉子正忙」');
  eq(book.brewingCount(), 1, '被拒后在炉数不变');
  submitOk(book, 'p2', [3, 4], 1200);
  eq(book.brewingCount(), 2, '别人提交后在炉数');
});

t('完成之后同一玩家可以再提交(完成即释放炉位)', () => {
  const book = createForgeJobBook();
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(j1, OK_OUT, 1500);
  const j2 = submitOk(book, 'p1', [1, 2], 1600);
  ok(j1 !== j2, '两次提交应是不同 jobId');
});

t('全局并发上限:maxConcurrent=2 时第 3 个人被拒「炉子正忙」,有人完成后让位', () => {
  const book = createForgeJobBook({ maxConcurrent: 2 });
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  submitOk(book, 'p2', [1, 2], 1000);
  const third = book.submit({ actorId: 'p3', itemIds: [1, 2], atMs: 1000 });
  eq(third.ok, false, '第 3 个人');
  ok(!third.ok && third.reason.includes('炉子正忙'), '拒因应含「炉子正忙」');
  book.resolve(j1, OK_OUT, 1100);
  submitOk(book, 'p3', [1, 2], 1200);
  eq(book.brewingCount(), 2, '让位后在炉数');
});

t('判据常量:默认全局上限 8、超时 120000ms', () => {
  eq(FORGE_MAX_CONCURRENT, 8, 'FORGE_MAX_CONCURRENT');
  eq(FORGE_JOB_TIMEOUT_MS, 120000, 'FORGE_JOB_TIMEOUT_MS');
});

t('默认账本:8 个不同玩家都能提交,第 9 个被拒「炉子正忙」', () => {
  const book = createForgeJobBook();
  for (let i = 0; i < FORGE_MAX_CONCURRENT; i += 1) submitOk(book, `p${i}`, [1, 2], 1000);
  const ninth = book.submit({ actorId: 'p-extra', itemIds: [1, 2], atMs: 1000 });
  eq(ninth.ok, false, '第 9 个');
  ok(!ninth.ok && ninth.reason.includes('炉子正忙'), '拒因应含「炉子正忙」');
});

t('超时:未完成的 job 满 timeoutMs 按失败处理(边界:差 1ms 仍在炼)', () => {
  const book = createForgeJobBook({ timeoutMs: 5000 });
  const jobId = submitOk(book, 'p1', [1, 2], 1000);
  const early = book.collect('p1', 5999);
  eq(early.phase, 'brewing', '差 1ms 的 phase');
  eq(early.results.length, 0, '差 1ms 的 results');
  const late = book.collect('p1', 6000);
  eq(late.phase, 'done', '满 timeoutMs 的 phase');
  eq(late.results.length, 1, 'results 条数');
  const s = late.results[0]!;
  eq(s.jobId, jobId, 'jobId');
  ok(!s.outcome.ok && s.outcome.message.includes('超时'), '超时失败的原因应含「超时」');
  eq(book.brewingCount(), 0, '超时后在炉数');
});

t('默认超时 120 秒:119999ms 仍在炼,120000ms 失败', () => {
  const book = createForgeJobBook();
  submitOk(book, 'p1', [1, 2], 0);
  eq(book.collect('p1', 119999).phase, 'brewing', '119999ms');
  const r = book.collect('p1', 120000);
  eq(r.phase, 'done', '120000ms 的 phase');
  ok(r.results.length === 1 && !r.results[0]!.outcome.ok, '120000ms 应有一条失败结果');
});

t('迟到的完成:超过期限才 resolve 仍按超时失败,不当成功交付', () => {
  const book = createForgeJobBook({ timeoutMs: 5000 });
  const jobId = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(jobId, OK_OUT, 6000);
  const r = book.collect('p1', 6001);
  eq(r.phase, 'done', 'phase');
  eq(r.results.length, 1, 'results 条数');
  ok(!r.results[0]!.outcome.ok, '迟到的成功不应算成功');
});

t('赶在期限前完成:差 1ms 仍算成功,事后多久取都行', () => {
  const book = createForgeJobBook({ timeoutMs: 5000 });
  const jobId = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(jobId, OK_OUT, 5999);
  const r = book.collect('p1', 9_000_000);
  eq(r.phase, 'done', 'phase');
  ok(r.results.length === 1 && r.results[0]!.outcome.ok, '应是一条成功结果');
});

t('超时 job 不永占炉位:全局只剩 1 位时,期满后别人可提交,原主随后取到超时失败', () => {
  const book = createForgeJobBook({ maxConcurrent: 1, timeoutMs: 5000 });
  submitOk(book, 'p1', [1, 2], 1000);
  const busy = book.submit({ actorId: 'p2', itemIds: [1, 2], atMs: 2000 });
  eq(busy.ok, false, '期内别人提交');
  ok(!busy.ok && busy.reason.includes('炉子正忙'), '期内拒因应含「炉子正忙」');
  submitOk(book, 'p2', [1, 2], 6000);
  const r = book.collect('p1', 6100);
  eq(r.phase, 'done', '原主 phase');
  ok(r.results.length === 1 && !r.results[0]!.outcome.ok, '原主应取到一条超时失败');
});

t('同一玩家在自己的 job 期满后可再提交;旧 job 的超时失败照样留给他取', () => {
  const book = createForgeJobBook({ timeoutMs: 5000 });
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  const j2 = submitOk(book, 'p1', [1, 2], 6000);
  ok(j1 !== j2, '新旧 jobId 应不同');
  const r = book.collect('p1', 6001);
  eq(r.phase, 'done', 'phase');
  eq(r.results.length, 1, 'results 条数');
  eq(r.results[0]!.jobId, j1, '取到的是旧 job 的超时失败');
  eq(book.collect('p1', 6002).phase, 'brewing', '新 job 仍在炼');
});

t('离线后取回:完成的结果不因取得太晚而作废', () => {
  const book = createForgeJobBook();
  const jobId = submitOk(book, 'p1', [1, 2], 0);
  book.resolve(jobId, OK_OUT, 30_000);
  const r = book.collect('p1', 3_600_000);
  eq(r.phase, 'done', 'phase');
  ok(r.results.length === 1 && r.results[0]!.outcome.ok, '一小时后仍应取到成功结果');
});

t('邮箱按玩家隔离:甲的结果乙取不到', () => {
  const book = createForgeJobBook();
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  submitOk(book, 'p2', [3, 4], 1000);
  book.resolve(j1, OK_OUT, 2000);
  const other = book.collect('p2', 2100);
  eq(other.phase, 'brewing', '乙 phase');
  eq(other.results.length, 0, '乙 results');
  const own = book.collect('p1', 2100);
  eq(own.phase, 'done', '甲 phase');
  eq(own.results.length, 1, '甲 results');
});

t('同一 job 重复 resolve:以第一次为准', () => {
  const book = createForgeJobBook();
  const jobId = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(jobId, OK_OUT, 2000);
  book.resolve(jobId, { ok: false, message: '不该覆盖' }, 2100);
  const r = book.collect('p1', 2200);
  eq(r.results.length, 1, 'results 条数');
  ok(r.results[0]!.outcome.ok, '应仍是第一次的成功结果');
});

t('未知 jobId 的 resolve 被忽略,不抛、不造结果', () => {
  const book = createForgeJobBook();
  book.resolve('不存在的单', OK_OUT, 0);
  const r = book.collect('p1', 10);
  eq(r.phase, 'idle', 'phase');
  eq(r.results.length, 0, 'results 条数');
});

t('有待取结果又开了新炉:results 非空 ⇒ phase 为 done;下次再取才是 brewing', () => {
  const book = createForgeJobBook();
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(j1, OK_OUT, 1500);
  submitOk(book, 'p1', [3, 4], 1600);
  const first = book.collect('p1', 1700);
  eq(first.phase, 'done', '第一次 phase');
  eq(first.results.length, 1, '第一次 results');
  const second = book.collect('p1', 1800);
  eq(second.phase, 'brewing', '第二次 phase');
  eq(second.results.length, 0, '第二次 results');
});

t('同一玩家多条待取结果按完成先后给出', () => {
  const book = createForgeJobBook();
  const j1 = submitOk(book, 'p1', [1, 2], 1000);
  book.resolve(j1, OK_OUT, 1100);
  const j2 = submitOk(book, 'p1', [3, 4], 1200);
  book.resolve(j2, { ok: false, message: '第二炉失败' }, 1300);
  const r = book.collect('p1', 1400);
  eq(r.results.length, 2, 'results 条数');
  eq(r.results[0]!.jobId, j1, '第一条');
  eq(r.results[1]!.jobId, j2, '第二条');
});

t('jobId 确定:两个独立账本同序提交得同一串 jobId,同账本内两两不同', () => {
  const run = (): string[] => {
    const book = createForgeJobBook();
    return ['p1', 'p2', 'p3'].map((p) => submitOk(book, p, [1, 2], 1000));
  };
  const a = run();
  const b = run();
  eq(JSON.stringify(a), JSON.stringify(b), '两账本 jobId 序列');
  eq(new Set(a).size, 3, '同账本 jobId 去重后个数');
});

t('材料数组防御性拷贝:提交后调用方改数组不影响账本', () => {
  const book = createForgeJobBook();
  const ids = [157, 116];
  const jobId = submitOk(book, 'p1', ids, 1000);
  ids.push(999);
  ids[0] = 0;
  book.resolve(jobId, OK_OUT, 1100);
  const r = book.collect('p1', 1200);
  eq(r.results.length, 1, 'results 条数');
  eq(JSON.stringify(r.results[0]!.itemIds), JSON.stringify([157, 116]), '账本里的材料 id');
});

console.log('[WS-FND-248] 炼金权限:由 publicStorage 改 build');

t('权限位:ACTION_PERMISSION.USE_ALCHEMY_FURNACE 是 build(不再是 publicStorage)', () => {
  eq(ACTION_PERMISSION.USE_ALCHEMY_FURNACE, 'build', 'USE_ALCHEMY_FURNACE 所需权限位');
});

t('MEMBER 可用炼金台,GUEST 被拒(can 与矩阵一致)', () => {
  eq(can('MEMBER', RoomAction.USE_ALCHEMY_FURNACE), true, 'MEMBER');
  eq(can('GUEST', RoomAction.USE_ALCHEMY_FURNACE), false, 'GUEST');
  eq(can('ADMIN', RoomAction.USE_ALCHEMY_FURNACE), true, 'ADMIN');
  eq(can('OWNER', RoomAction.USE_ALCHEMY_FURNACE), true, 'OWNER');
});

t('PERMISSION_MATRIX 不动:MEMBER 有 build 无 publicStorage,GUEST 两者皆无', () => {
  eq(PERMISSION_MATRIX.MEMBER.build, true, 'MEMBER.build');
  eq(PERMISSION_MATRIX.MEMBER.publicStorage, false, 'MEMBER.publicStorage');
  eq(PERMISSION_MATRIX.GUEST.build, false, 'GUEST.build');
  eq(PERMISSION_MATRIX.GUEST.publicStorage, false, 'GUEST.publicStorage');
});

t('不波及别的动作:OPEN_CHEST 仍是 publicStorage,MEMBER 仍开不了公共箱', () => {
  eq(ACTION_PERMISSION.OPEN_CHEST, 'publicStorage', 'OPEN_CHEST 所需权限位');
  eq(can('MEMBER', RoomAction.OPEN_CHEST), false, 'MEMBER 开公共箱');
});

/* ───────────────────────── 世界夹具 ─────────────────────────
   照 `tests/WS-FND-31-alchemy.test.ts` 的真装配手法逐字搬来(套件各自独立运行,
   不能互相 import):`assemble()` + `rt.dispatchAction`,不手搓 rtOpts。 */

/* ───────────────────────── 内容层 id(语义只写在这里)───────────────────────── */

const WALL = 351;          /* 暖松原木圆墙 */
const DOOR = 363;          /* 温馨圆拱小木门 */
const CORE_FURNACE = 536;  /* 【AI核心】万物奇想炼金炉(ALCHEMY_LAB 必需件) */
const CORE_SHELF = 537;    /* 全服奇物发现博物架(ALCHEMY_LAB 必需件) */
const BED = 517;           /* 云端软绵绵单人床(COZY_BEDROOM 核心件 —— 负对照) */
const SAND = 108;          /* 琉璃石英砂(165 的唯一材料) */
const BOTTLE = 165;        /* 陶瓷空药水瓶:recipe {108:1} + output 3(收不下的那条判据用它) */
const COPPER_ORE = 112;    /* 黄铜矿石(155 的两件材料之一) */
const INGOT = 155;         /* 黄铜金属锭:recipe {112:2, 101:1} —— 缺料判据用它 */
const PAINT_BALL = 237;    /* 七彩颜料水球:recipe {165:1,166:1} + recipeAnyTag [['染料']] */
const DYE_RED = 166;       /* 绯红植物染料:配方里的**登记代表** */
const DYE_AMBER = 167;     /* 琥珀阳光染料:同一留白槽的**另一种**合格件 */
const RAW_NO_RECIPE = SAND;/* 原料没有配方 ⇒ 不能当「炼制产物」 */

/** 取内容层的产物件数(`output`);缺省 1 —— 不在这里另立一份产出规则。 */
function outputOf(itemId: number): number {
  const def = ITEM_BY_ID.get(itemId);
  return Math.max(1, Math.trunc(def?.output ?? 1));
}

/* ───────────────────────── 夹具 ───────────────────────── */

/** 观察器记下的一批 ops(提交给 `applyInventory` 的原样内容 + 反作弊的裁决)。 */
type AppliedBatch = {
  ops: readonly { itemId: number; delta: number; source?: string }[];
  allowed: boolean;
  rejectCode?: string;
};

type Fixture = {
  rt: ReturnType<typeof assemble>['runtime'];
  sim: WorldSim;
  /** 发这条动作的人:正常路径 = 房主 `p1`,越权用例 = 另一个 guest 会话。 */
  actor: string;
  /** 玩家被放在这里(`makeRoom` 决定的房间中心/空地)。 */
  at: { x: number; y: number };
};

/** 只在**读**总量时窄化(`authoritativeItemTotal` 是房间的公开读口,见 WS-FND-20)。 */
type TotalLike = { authoritativeItemTotal(userId: string): number };

type RoomKind = 'LAB' | 'BEDROOM' | 'NOWHERE';

/**
 * 造一个真装配的房间。
 *
 * `where`:
 *   · `LAB`      —— 封闭小屋 + 536/537(应识别为 `ALCHEMY_LAB`),玩家站屋里;
 *   · `BEDROOM`  —— 同样的小屋但核心件是 517(识别为 `COZY_BEDROOM`)⇒ 负对照;
 *   · `NOWHERE`  —— 什么都不盖,玩家站在空地上(不在任何房间内)⇒ 负对照。
 */
function makeRoom(where: RoomKind, role: 'OWNER' | 'MEMBER' | 'GUEST' = 'OWNER'): Fixture {
  /* ⚠️ 房主与「发动作的人」必须是**两个** id:`join()` 对 `ownerId` 一律给
     OWNER ⇒ 用同一个 id 装不出真 MEMBER / GUEST。 */
  const owner = 'p1';
  const actor = role === 'OWNER' ? owner : role === 'MEMBER' ? 'p_member' : 'p_guest';
  const a = assemble({
    roomId: 'r_alchemy',
    /* 房主 `p1` 是 OWNER;MEMBER / GUEST 由 `role` 参数在入房后另起一个 id(见下)。 */
    ownerId: owner,
    clock: { nowMs: () => 0 },
    sizeCells: 24,
    /* 本套件测台面事务:不要让自发改刷的怪混进来(它们会让失败归因变模糊)。 */
    mobs: false,
    rng: mulberry32(11),
  });
  a.runtime.join({ userId: owner });
  if (role === 'MEMBER') a.runtime.join({ userId: actor });
  if (role === 'GUEST') a.runtime.join({ userId: actor, asGuest: true });
  /* ★ WS-FND-155:入场会发起始背包(7 件,占容量)⇒ 本套件的判据以「空背包」为前提,先清掉。 */
  for (const u of role === 'OWNER' ? [owner] : [owner, actor]) {
    for (const id of a.runtime.authoritativeItemIds(u)) a.runtime.applyInventory(u, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(u, id) }] });
  }
  const sim = a.host as unknown as WorldSim;

  let at = { x: 12.5, y: 12.5 };
  if (where !== 'NOWHERE') {
    /* 封闭小屋 9×9:墙 351、南墙开门 363 —— 与 WS-03 / WS-FND-26 同一手法。 */
    const x0 = 3, y0 = 3, w = 9;
    for (let dy = 0; dy < w; dy += 1) {
      for (let dx = 0; dx < w; dx += 1) {
        const edge = dx === 0 || dy === 0 || dx === w - 1 || dy === w - 1;
        sim.setCell(x0 + dx, y0 + dy, edge ? { obj: WALL, floor: 1, elev: 1 } : { floor: 1, elev: 1 });
      }
    }
    sim.setCell(x0 + 3, y0 + w - 1, { obj: DOOR, floor: 1, elev: 1 });
    if (where === 'LAB') {
      sim.setCell(6, 6, { obj: CORE_FURNACE });
      sim.setCell(8, 7, { obj: CORE_SHELF });
    } else {
      sim.setCell(6, 6, { obj: BED });
    }
    at = { x: x0 + 4 + 0.5, y: y0 + 4 + 0.5 };
  }

  /* 世界侧要「认识」这个玩家:刚体由 `addPlayer` 建,`tickRoomEffects` 才会计入。 */
  sim.addPlayer(actor, at.x, at.y);
  /* ⚠️ 站位判定与房间识别都挂在**慢帧**(2Hz)⇒ 必须推满两轮(20 帧),
     否则 `lastRoomEffects` 还是空的 / 旧值,动作会把「还没刷新」误报成
     「不在炼金室」。 */
  for (let i = 0; i < 25; i += 1) sim.tick();

  return { rt: a.runtime, sim, actor, at };
}

/** 塞东西进背包 —— 走**生产同一条路**:先 `grantItemSource` 再 `applyInventory`。 */
function seed(fx: Fixture, itemId: number, n: number): void {
  /* 单帧净变化有上限(`MAX_ITEM_DELTA_PER_TICK`)⇒ 分批塞,每批一张新凭证。 */
  for (let left = n, i = 0; left > 0; left -= 40, i += 1) {
    const part = Math.min(40, left);
    const src = `seed:${fx.actor}:${itemId}:${n}:${i}`;
    fx.rt.grantItemSource(fx.actor, src);
    const r = fx.rt.applyInventory(fx.actor, { ops: [{ itemId, delta: part, source: src }] });
    ok(r.allowed, `前置:应能塞进 ${part} 件 ${itemId}(被拒说明容量/守恒层先坏了)`);
  }
}

/**
 * 给 `rt.applyInventory` 装一层**只读**观察器:原样转发调用,顺带记下每批 ops
 * 与裁决(见文件头「为什么断言要装一层观察器」)。装之前先塞材料 —— 否则
 * 前置的 `seed()` 也会被记进去。
 */
function spyInventory(fx: Fixture): AppliedBatch[] {
  const calls: AppliedBatch[] = [];
  type ApplyFn = (userId: string, input: { ops: readonly { itemId: number; delta: number; source?: string }[] }) =>
    { allowed: boolean; rejectCode?: string };
  const rt = fx.rt as unknown as { applyInventory: ApplyFn };
  const orig: ApplyFn = rt.applyInventory.bind(fx.rt);
  rt.applyInventory = (userId, input) => {
    const r = orig(userId, input);
    calls.push({
      ops: input.ops.map((o) => ({ itemId: o.itemId, delta: o.delta, source: o.source })),
      allowed: r.allowed,
      rejectCode: r.rejectCode,
    });
    return r;
  };
  return calls;
}

const disp = (fx: Fixture, payload: Record<string, unknown>) =>
  fx.rt.dispatchAction(fx.actor, RoomAction.USE_ALCHEMY_FURNACE, payload);

const totalOf = (fx: Fixture) => (fx.rt as unknown as TotalLike).authoritativeItemTotal(fx.actor);

/** 把一批 ops 归一化成可比较的形状(顺序无关)。 */
const normOps = (ops: readonly { itemId: number; delta: number }[]) =>
  ops.map((o) => ({ itemId: o.itemId, delta: o.delta })).sort((a, b) => a.itemId - b.itemId);

/** 一批 ops 里某一件的净变化(没有则为 0)。 */
const deltaOf = (batch: AppliedBatch, itemId: number) =>
  batch.ops.filter((o) => o.itemId === itemId).reduce((s, o) => s + o.delta, 0);

/* ───────────────────────── 路线判据(异步,按 §2 报文形状)─────────────────────────
   未知路线要等后台 promise,所以这一组走异步队列,在文件末尾依次 await。
   LLM 一律是脚本化桩:恒抛错 ⇒ `generateWithRetry` 走满重试后确定性降级,
   既不外呼网络,也能数出「调了几次 LLM」。 */

import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore } from '../server/src/alchemy/cache.ts';
import { DEW_ITEM_ID, recipeHash } from '../shared/types/alchemy.ts';

type Eff = Record<string, unknown>;
const effOf = (r: { effect?: unknown }): Eff => (r.effect ?? {}) as Eff;

const asyncQueue: Array<{ name: string; fn: () => Promise<void> }> = [];
function ta(name: string, fn: () => Promise<void>): void {
  asyncQueue.push({ name, fn });
}
async function runAsyncQueue(): Promise<void> {
  console.log('[WS-FND-248] 炼金路线:模板 / 已知 / 未知(异步)与结算');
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

/** 让后台 promise 链跑完(多让几轮宏任务,足够覆盖 forge 内部的若干层 await)。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((r) => setImmediate(r));
}

/* G73:没配模型时装配层不再出降级品。要「装配层自建的服务」成功炼一炉时,
   只换网关那一头(环境变量 + 全局 fetch),装配与服务都不手工换。 */
async function withFakeGateway(run: () => Promise<void>, status = 200, body = ''): Promise<void> {
  const env = { ALCHEMY_LLM_BASE_URL: 'http://gateway.invalid/v1', ALCHEMY_LLM_MODEL: 'test-model', ALCHEMY_LLM_API_KEY: 'sk-test' };
  const saved = Object.keys(env).map((k) => [k, process.env[k]] as const);
  const realFetch = globalThis.fetch;
  const reply = body || JSON.stringify({ choices: [{ message: { content: JSON.stringify(FEW_SHOTS[0]!.output) } }] });
  Object.assign(process.env, env);
  globalThis.fetch = async () => new Response(reply, { status });
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 脚本化 LLM 桩:恒抛错并计数。不联网。 */
function scriptedLlm() {
  let calls = 0;
  return {
    get calls(): number { return calls; },
    generateJson: async (_prompt: string, _schema: unknown): Promise<unknown> => {
      calls += 1;
      throw new Error('脚本化桩:不联网');
    },
  };
}

/** 把脚本化炼金服务与它的配方库装进世界(测试走世界既有的两个成员,不改装配代码)。 */
function installAlchemy(fx: Fixture, llm: ReturnType<typeof scriptedLlm>, allowDegrade = true): MemoryRecipeStore {
  const store = new MemoryRecipeStore();
  const service = createAlchemyService({ store, llm, allowDegrade });
  const sim = fx.sim as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = service;
  sim.alchemyStore = store;
  return store;
}

/** 内容表里「配方恰好等于这组材料」的产物 id(前置:未知路线的材料组合不能撞内容表)。 */
function exactRecipeProducers(ids: readonly number[]): number[] {
  const want = [...ids].sort((a, b) => a - b).join('_');
  const out: number[] = [];
  for (const [pid, def] of ITEM_BY_ID) {
    const rec = def.recipe as Record<string, number> | undefined;
    if (!rec) continue;
    const have: number[] = [];
    for (const [k, n] of Object.entries(rec)) for (let i = 0; i < n; i += 1) have.push(Number(k));
    if (have.sort((a, b) => a - b).join('_') === want) out.push(pid);
  }
  return out;
}

const MAT_A = SAND;        /* 108 */
const MAT_B = COPPER_ORE;  /* 112 */
const UNKNOWN_MIX = [MAT_A, MAT_B];

/** 清空背包里这两样材料,再各塞 n 件(每个用例自己控制材料数)。 */
function stock(fx: Fixture, n: number): void {
  for (const id of [MAT_A, MAT_B]) {
    const have = fx.rt.authoritativeItemCount(fx.actor, id);
    if (have > 0) fx.rt.applyInventory(fx.actor, { ops: [{ itemId: id, delta: -have }] });
    if (n > 0) seed(fx, id, n);
  }
}

ta('前置:108+112 不撞内容表(否则它走的是模板路线)', async () => {
  eq(exactRecipeProducers(UNKNOWN_MIX).length, 0, '内容表里配方恰为 108+112 的产物数');
});

ta('模板路线:内容表命中 ⇒ 同步 done/template,材料真扣、产物真发', async () => {
  const fx = makeRoom('LAB');
  seed(fx, COPPER_ORE, 2);
  seed(fx, 101, 1);
  eq(matchRecipeByTags(INGOT, { [COPPER_ORE]: 2, 101: 1 }).ok, true, '前置:内容层判定材料够');
  const r = disp(fx, { itemIds: [COPPER_ORE, COPPER_ORE, 101] });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'done', 'phase');
  eq(e.route, 'template', 'route');
  eq(e.itemId, INGOT, 'itemId');
  eq(e.itemName, ITEM_BY_ID.get(INGOT)?.name, 'itemName');
  eq(e.count, outputOf(INGOT), 'count');
  eq(e.craftCount, 1, '首炼 craftCount 为 1(陈列记账)');
  ok(e.note === null || typeof e.note === 'string', 'note 应是 null 或字符串');
  ok(Object.values(e).every((v) => v !== undefined), 'effect 不含 undefined(缺省用 null)');
  eq(totalOf(fx), outputOf(INGOT), '3 件料没了,只剩产物');
});

ta('未知路线提交:回 brewing(jobId 非空、itemName 为 null),一件料都不预扣', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  const calls = spyInventory(fx);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'brewing', 'phase');
  eq(e.route, 'discovering', 'route');
  ok(typeof e.jobId === 'string' && e.jobId.length > 0, 'jobId 应是非空字符串');
  eq(e.itemName, null, 'itemName');
  ok(Object.values(e).every((v) => v !== undefined), 'effect 不含 undefined');
  eq(calls.length, 0, '提交时没有动背包(不预扣)');
  eq(totalOf(fx), 2, '背包总量不变');
});

ta('collect 在炼:同步回 brewing 且无结果', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'brewing', 'phase');
  eq(JSON.stringify(e.results), '[]', 'results');
});

ta('没有任何在炉 job 也没有待取:collect 回 idle', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'idle', 'phase');
  eq(JSON.stringify(e.results), '[]', 'results');
});

ta('未知路线完成:collect 取到 done,结算时在同一批里原子扣料 + 带凭证发货', async () => {
  const fx = makeRoom('LAB');
  const llm = scriptedLlm();
  installAlchemy(fx, llm);
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  ok(llm.calls > 0, '后台应已调用过脚本化 LLM');
  const calls = spyInventory(fx);
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'done', 'phase');
  const results = e.results as Array<Record<string, unknown>>;
  eq(results.length, 1, 'results 条数');
  const s = results[0]!;
  eq(s.ok, true, 'ok');
  eq(s.route, 'discovered', 'route');
  eq(s.firstDiscovery, true, 'firstDiscovery');
  ok(typeof s.itemName === 'string' && s.itemName.length > 0, 'itemName 应非空');
  ok(typeof s.itemId === 'number', 'itemId 应是数');
  ok(typeof s.jobId === 'string' && s.jobId.length > 0, 'jobId 应非空');
  eq(calls.length, 1, '结算只提交一批 ops(原子)');
  const batch = calls[0]!;
  eq(batch.allowed, true, '这一批被反作弊放行');
  eq(deltaOf(batch, MAT_A), -1, '扣 108');
  eq(deltaOf(batch, MAT_B), -1, '扣 112');
  const give = batch.ops.filter((o) => o.delta > 0);
  eq(give.length, 1, '发货 1 项');
  eq(give[0]!.delta, 1, '发货 1 件(不多发)');
  ok(typeof give[0]!.source === 'string' && give[0]!.source!.length > 0, '产物带产出凭证');
  eq(give[0]!.itemId, s.itemId, '发的就是回执里那件');
  eq(JSON.stringify(effOf(disp(fx, { collect: true })).results), '[]', '取走即清');
});

ta('入库后第二次变已知:同步 done/known,0 次 LLM,产出同一件,craftCount 累加', async () => {
  const fx = makeRoom('LAB');
  const llm = scriptedLlm();
  const store = installAlchemy(fx, llm);
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const first = (effOf(disp(fx, { collect: true })).results as Array<Record<string, unknown>>)[0]!;
  const row = store.get(recipeHash(UNKNOWN_MIX));
  ok(row !== undefined, '配方已入库');
  const callsAfterFirst = llm.calls;
  stock(fx, 1);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'done', 'phase');
  eq(e.route, 'known', 'route');
  eq(e.itemId, first.itemId, '同一材料组合二次投放 ⇒ 同一件(itemId)');
  eq(e.itemName, first.itemName, '同一材料组合二次投放 ⇒ 同一件(itemName)');
  eq(llm.calls, callsAfterFirst, '已知路线 0 次 LLM');
  eq(e.craftCount, (row?.craft_count ?? 0) + 1, 'craftCount 累加');
  eq(store.get(recipeHash(UNKNOWN_MIX))?.craft_count, (row?.craft_count ?? 0) + 1, '库里的 craft_count 也累加');
  eq(store.get(recipeHash(UNKNOWN_MIX))?.discoverer_name, row?.discoverer_name, '首发现者冠名不被覆盖');
});

ta('结算时料不够:不发货并告知,配方已入库,再投一次即得', async () => {
  const fx = makeRoom('LAB');
  const store = (() => { const f = fx; return installAlchemy(f, scriptedLlm()); })();
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  stock(fx, 0);
  await flush();
  const calls = spyInventory(fx);
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.phase, 'done', 'phase');
  const s = (e.results as Array<Record<string, unknown>>)[0]!;
  eq(s.ok, false, 'ok');
  ok(typeof s.message === 'string' && s.message.includes('材料不够'), `message 应说明材料不够(实测:${String(s.message)})`);
  eq(calls.filter((c) => c.ops.some((o) => o.delta > 0)).length, 0, '没有发货');
  eq(totalOf(fx), 0, '背包仍为空');
  ok(store.get(recipeHash(UNKNOWN_MIX)) !== undefined, '配方已入库');
  stock(fx, 1);
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(effOf(again).route, 'known', '再投一次走已知路线');
  eq(effOf(again).phase, 'done', '再投一次即得');
});

ta('每人 1 个在炉:炼着时再投 ⇒ INVALID 含「炉子正忙」,不改在炉 job', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 2);
  const first = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  const second = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(second.ok, false, '第二次应被拒');
  eq(second.kind, 'INVALID', 'kind');
  ok(typeof second.reason === 'string' && second.reason.includes('炉子正忙'), `reason 应含「炉子正忙」(实测:${second.reason ?? '-'})`);
  await flush();
  const done = (effOf(disp(fx, { collect: true })).results as Array<Record<string, unknown>>);
  eq(done.length, 1, '只有第一个 job 出结果');
  eq(done[0]!.jobId, effOf(first).jobId, '结果属于第一个 job');
});

ta('orderId 幂等:同一单号结算过后再用 ⇒ INVALID 且料不动;换新单号可用', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  disp(fx, { collect: true });
  stock(fx, 1);
  /* 第一次结算发出的产物还在包里,所以不能硬编码总量:取重放前的总量,断言重放前后一致。 */
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const dup = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(dup.ok, false, '同单号重放应被拒');
  eq(dup.kind, 'INVALID', 'kind');
  eq(calls.length, 0, '重放没动背包');
  eq(totalOf(fx), before, '重放前后背包总量不变(料原封不动、没有多发货)');
  const fresh = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(fresh.ok, true, `换新单号应成功(实测:${fresh.kind} ${fresh.reason ?? '-'})`);
});

ta('提交时同步校验:材料不够 ⇒ INVALID,没有登记 job(collect 仍是 idle)', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 0);
  seed(fx, MAT_A, 1);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(r.ok, false, '材料不够应被拒');
  eq(r.kind, 'INVALID', 'kind');
  ok(typeof r.reason === 'string' && r.reason.includes('材料'), `reason 应说明材料(实测:${r.reason ?? '-'})`);
  eq(effOf(disp(fx, { collect: true })).phase, 'idle', '没有登记 job');
});

ta('提交时同步校验:不在炼金室 ⇒ INVALID 含「炼金室」,没有登记 job', async () => {
  const fx = makeRoom('NOWHERE');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(r.ok, false, '不在炼金室应被拒');
  eq(r.kind, 'INVALID', 'kind');
  ok(typeof r.reason === 'string' && r.reason.includes('炼金室'), `reason 应说明站位(实测:${r.reason ?? '-'})`);
  eq(effOf(disp(fx, { collect: true })).phase, 'idle', '没有登记 job');
});

ta('材料件数必须 2~4:1 件与 5 件都 ⇒ INVALID', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 6);
  const one = disp(fx, { itemIds: [MAT_A], orderId: 'o-1' });
  eq(one.ok, false, '1 件');
  eq(one.kind, 'INVALID', '1 件 kind');
  ok(typeof one.reason === 'string' && one.reason.includes('itemIds 需要'), `1 件的理由(实测:${one.reason ?? '-'})`);
  const five = disp(fx, { itemIds: [MAT_A, MAT_A, MAT_A, MAT_B, MAT_B], orderId: 'o-2' });
  eq(five.ok, false, '5 件');
  eq(five.kind, 'INVALID', '5 件 kind');
  ok(typeof five.reason === 'string' && five.reason.includes('itemIds 需要'), `5 件的理由(实测:${five.reason ?? '-'})`);
});


/* ───────────────────────── 动作层的补充判据 ───────────────────────── */

/** 另一种脚本化桩:永远不回(模拟网关挂死)⇒ 只能靠 120 秒超时收场。 */
function hangingLlm(): ReturnType<typeof scriptedLlm> {
  let calls = 0;
  return {
    get calls(): number { return calls; },
    generateJson: (_prompt: string, _schema: unknown): Promise<unknown> => {
      calls += 1;
      return new Promise<unknown>(() => undefined);
    },
  };
}

const resultsOf = (r: { effect?: unknown }): Array<Record<string, unknown>> =>
  (effOf(r).results ?? []) as Array<Record<string, unknown>>;

/** 世界往前推 n 个快帧(账本的时间就是世界帧数换算的毫秒)。 */
function advance(fx: Fixture, frames: number): void {
  for (let i = 0; i < frames; i += 1) fx.sim.tick();
}

ta('多投一件不属于配方的料:不走模板(不吞多余的料),走未知路线 brewing 且不预扣', async () => {
  const mix = [COPPER_ORE, COPPER_ORE, 101, SAND];
  eq(exactRecipeProducers(mix).length, 0, '前置:这四件不是任何产物的整张配方');
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  seed(fx, COPPER_ORE, 2);
  seed(fx, 101, 1);
  seed(fx, SAND, 1);
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const r = disp(fx, { itemIds: mix, orderId: 'o-1' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'brewing', 'phase');
  eq(effOf(r).route, 'discovering', 'route');
  eq(calls.length, 0, '没有动背包');
  eq(totalOf(fx), before, '背包总量不变(多出的那件没被模板吞掉)');
});

ta('同一材料组合换个投放顺序:仍是已知路线且是同一件(与顺序无关)', async () => {
  const fx = makeRoom('LAB');
  const llm = scriptedLlm();
  installAlchemy(fx, llm);
  stock(fx, 1);
  disp(fx, { itemIds: [MAT_A, MAT_B], orderId: 'o-1' });
  await flush();
  const first = resultsOf(disp(fx, { collect: true }))[0]!;
  const callsAfterFirst = llm.calls;
  stock(fx, 1);
  const r = disp(fx, { itemIds: [MAT_B, MAT_A], orderId: 'o-2' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).route, 'known', 'route');
  eq(effOf(r).itemId, first.itemId, '同一件');
  eq(llm.calls, callsAfterFirst, '0 次 LLM');
});

ta('首发现冠名:入库行的冠名是投炉玩家的显示名(不是 id、也不是缺省的「无名炉灵」)', async () => {
  const fx = makeRoom('LAB');
  const store = installAlchemy(fx, scriptedLlm());
  const me = fx.rt.state.players.find((q) => q.id === fx.actor);
  ok(me !== undefined, '前置:房间状态里有这个玩家');
  me!.name = '炉边的阿甲';
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  disp(fx, { collect: true });
  const row = store.get(recipeHash(UNKNOWN_MIX));
  ok(row !== undefined, '配方已入库');
  eq(row!.discoverer_name, '炉边的阿甲', '冠名取自房间状态里的显示名');
});

ta('ForgeFailure:不扣料、不发货、告知原因;订单预占释放,同单号补救后可再投', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm(), false);
  stock(fx, 1);
  const before = totalOf(fx);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const calls = spyInventory(fx);
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'done', 'phase');
  const s = resultsOf(r)[0]!;
  eq(s.ok, false, 'ok');
  eq(s.itemId, null, 'itemId');
  ok(typeof s.message === 'string' && s.message.length > 0, '失败要带原因');
  eq(calls.length, 0, '失败不碰背包');
  eq(totalOf(fx), before, '料一件没扣');
  installAlchemy(fx, scriptedLlm(), true);
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(effOf(again).phase, 'brewing', '同单号可再投(预占已释放)');
  await flush();
  eq(resultsOf(disp(fx, { collect: true }))[0]!.ok, true, '补救后这一炉成功');
});

ta('超时(动作层):LLM 迟迟不回,满 120 秒 collect 按失败告知,不扣料,同单号可再投', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, hangingLlm());
  stock(fx, 1);
  const first = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(effOf(first).phase, 'brewing', '提交即 brewing');
  const before = totalOf(fx);
  advance(fx, TICK_HZ * 120 - 1);
  const early = disp(fx, { collect: true });
  eq(effOf(early).phase, 'brewing', '差 1 帧仍在炼');
  eq(resultsOf(early).length, 0, '差 1 帧无结果');
  advance(fx, 1);
  const late = disp(fx, { collect: true });
  eq(effOf(late).phase, 'done', '满 120 秒 phase');
  const s = resultsOf(late)[0]!;
  eq(s.ok, false, 'ok');
  ok(typeof s.message === 'string' && s.message.includes('超时'), `原因应含「超时」(实测:${String(s.message)})`);
  eq(totalOf(fx), before, '料一件没扣');
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(effOf(again).phase, 'brewing', '超时后同单号可再投(炉位与预占都释放了)');
});

ta('离开炼金室后取回:结果在按玩家的邮箱里,不在炼金室也取得到;但不在炼金室不能新投', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  fx.sim.setPlayerPos(fx.actor, 20.5, 20.5);
  advance(fx, 25);
  stock(fx, 1);
  const out = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(out.ok, false, '不在炼金室不能新投');
  ok(typeof out.reason === 'string' && out.reason.includes('炼金室'), `理由应说明站位(实测:${out.reason ?? '-'})`);
  const r = disp(fx, { collect: true });
  eq(r.ok, true, `collect 不判站位(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'done', 'phase');
  eq(resultsOf(r)[0]!.ok, true, '结果照样结算发货');
});

ta('MEMBER 真分派:可投炉(未知路线回 brewing),可取回', async () => {
  const fx = makeRoom('LAB', 'MEMBER');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(r.ok, true, `MEMBER 应能投炉(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'brewing', 'phase');
  await flush();
  const got = disp(fx, { collect: true });
  eq(got.ok, true, `MEMBER 应能取回(实测:${got.kind} ${got.reason ?? '-'})`);
  eq(effOf(got).phase, 'done', 'phase');
});

ta('GUEST 真分派:投炉与取回都被拒 PERMISSION,背包一个数都不动', async () => {
  const fx = makeRoom('LAB', 'GUEST');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const put = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(put.ok, false, '投炉应被拒');
  eq(put.kind, 'PERMISSION', '投炉 kind');
  const got = disp(fx, { collect: true });
  eq(got.ok, false, '取回应被拒');
  eq(got.kind, 'PERMISSION', '取回 kind');
  eq(calls.length, 0, '没动背包');
  eq(totalOf(fx), before, '总量不变');
});

ta('旧 {itemId} 形态在有路线端口时行为不变:内容表配方照扣照发,回执仍是旧形状', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  seed(fx, COPPER_ORE, 2);
  seed(fx, 101, 1);
  const r = disp(fx, { itemId: INGOT, orderId: 'o-old' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const e = effOf(r);
  eq(e.itemId, INGOT, 'itemId');
  eq(e.freeForge, false, '旧回执的 freeForge:false');
  eq(e.phase, undefined, '旧回执没有 phase');
  eq(totalOf(fx), outputOf(INGOT), '3 件料没了,只剩产物');
  const noId = disp(fx, {});
  eq(noId.ok, false, '缺 itemId');
  eq(noId.kind, 'INVALID', '缺 itemId 的 kind');
  ok(typeof noId.reason === 'string' && noId.reason.includes('itemId'), `缺 itemId 的理由(实测:${noId.reason ?? '-'})`);
  const bad = disp(fx, { itemId: 999999 });
  eq(bad.ok, false, '表外 id');
  ok(typeof bad.reason === 'string' && bad.reason.includes('冻结内容表'), `表外 id 的理由(实测:${bad.reason ?? '-'})`);
});

ta('端口缺则回答「没有」:宿主不交炼金端口时,新形态报文落回旧路径(照回「需要 itemId」),不登记任何东西', async () => {
  const fx = makeRoom('LAB');
  stock(fx, 1);
  (fx.sim as unknown as { alchemyForgePort?: unknown }).alchemyForgePort = undefined;
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const a = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(a.ok, false, '合成报文');
  eq(a.kind, 'INVALID', '合成 kind');
  ok(typeof a.reason === 'string' && a.reason.includes('需要 itemId'), `合成的理由(实测:${a.reason ?? '-'})`);
  const b = disp(fx, { collect: true });
  eq(b.ok, false, '取回报文');
  ok(typeof b.reason === 'string' && b.reason.includes('需要 itemId'), `取回的理由(实测:${b.reason ?? '-'})`);
  eq(calls.length, 0, '没动背包');
  eq(totalOf(fx), before, '总量不变');
});


/* ───────────────────────── 动作层的补充判据(二)───────────────────────── */

/** 闸门桩:LLM 调用先挂起,`open()` 之后才抛错(⇒ 走确定性降级出货)。用来造「迟到的完成」。 */
function gatedLlm() {
  let calls = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => { open = r; });
  return {
    get calls(): number { return calls; },
    open: (): void => open(),
    generateJson: async (_prompt: string, _schema: unknown): Promise<unknown> => {
      calls += 1;
      await gate;
      throw new Error('脚本化桩:不联网');
    },
  };
}

/**
 * 把「带正向增量的批次」强制拒掉(模拟产物装不下),其余批次原样转发;同时记下被撤销的凭证。
 * 用完必须 `restore()`。它只替换房间对象上的两个方法,不碰被测代码。
 */
function rejectGrants(fx: Fixture): { revoked: string[]; restore: () => void } {
  const rt = fx.rt as unknown as {
    applyInventory: (u: string, i: { ops: readonly { itemId: number; delta: number }[] }) => unknown;
    revokeItemSource: (u: string, s: string) => void;
  };
  const origApply = rt.applyInventory;
  const origRevoke = rt.revokeItemSource;
  const revoked: string[] = [];
  rt.applyInventory = function (u, i) {
    if (i.ops.some((o) => o.delta > 0)) return { allowed: false, afterTotal: 0, rejectCode: 'OVERFLOW' };
    return origApply.call(rt, u, i);
  };
  rt.revokeItemSource = function (u, src) {
    revoked.push(src);
    origRevoke.call(rt, u, src);
  };
  return {
    revoked,
    restore: () => {
      rt.applyInventory = origApply;
      rt.revokeItemSource = origRevoke;
    },
  };
}

ta('模板路线 craftCount:首炼为 1,再炼累加为 2(陈列记账)', async () => {
  const fx = makeRoom('LAB');
  seed(fx, COPPER_ORE, 4);
  seed(fx, 101, 2);
  const a = disp(fx, { itemIds: [COPPER_ORE, COPPER_ORE, 101], orderId: 't-1' });
  eq(a.ok, true, `首炼应成功(实测:${a.kind} ${a.reason ?? '-'})`);
  eq(effOf(a).craftCount, 1, '首炼 craftCount');
  const b = disp(fx, { itemIds: [COPPER_ORE, COPPER_ORE, 101], orderId: 't-2' });
  eq(b.ok, true, `再炼应成功(实测:${b.kind} ${b.reason ?? '-'})`);
  eq(effOf(b).craftCount, 2, '再炼 craftCount 累加');
});

ta('itemIds 形状非法:零 / 负 / 小数 / 字符串 / 非数组 / 露水 ⇒ INVALID 说清原因,不登记 job、不动背包', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  seed(fx, DEW_ITEM_ID, 1); /* 露水真在包里:否则「材料不足」会把「露水不能当材料」的拒因遮住 */
  const before = totalOf(fx);
  const cases: Array<[string, unknown, string]> = [
    ['含 0', [0, MAT_B], '正整数'],
    ['含负数', [-1, MAT_B], '正整数'],
    ['含小数', [1.5, MAT_B], '正整数'],
    ['含字符串', ['108', MAT_B], '正整数'],
    ['不是数组', '108,112', 'itemIds 需要'],
    ['投入梦境露水', [MAT_A, DEW_ITEM_ID], '不能当材料投炉'],
  ];
  for (const [what, ids, want] of cases) {
    const r = disp(fx, { itemIds: ids, orderId: 'o-bad' });
    eq(r.ok, false, `${what} 应被拒`);
    eq(r.kind, 'INVALID', `${what} 的 kind`);
    ok(typeof r.reason === 'string' && r.reason.includes(want), `${what} 的理由应含「${want}」(实测:${r.reason ?? '-'})`);
  }
  eq(effOf(disp(fx, { collect: true })).phase, 'idle', '没有登记任何 job');
  eq(totalOf(fx), before, '背包总量不变');
});

ta('世界没有配方库读口:配方在缓存里也只能走异步,但缓存命中 0 次 LLM、firstDiscovery 为 false', async () => {
  const fx = makeRoom('LAB');
  const llm = scriptedLlm();
  installAlchemy(fx, llm);
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const first = resultsOf(disp(fx, { collect: true }))[0]!;
  eq(first.firstDiscovery, true, '第一炉是首发现');
  const callsAfterFirst = llm.calls;
  (fx.sim as unknown as { alchemyStore: unknown }).alchemyStore = null;
  stock(fx, 1);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(effOf(r).phase, 'brewing', '没有读口 ⇒ 只能异步');
  eq(effOf(r).route, 'discovering', 'route');
  await flush();
  const s = resultsOf(disp(fx, { collect: true }))[0]!;
  eq(s.ok, true, 'ok');
  eq(s.firstDiscovery, false, '缓存命中不是首发现');
  eq(s.itemId, first.itemId, '同一件');
  eq(llm.calls, callsAfterFirst, '缓存命中 0 次 LLM');
});

ta('结算时料不够之后:同单号补齐料可再投(预占已释放),走已知路线', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  stock(fx, 0);
  await flush();
  eq(resultsOf(disp(fx, { collect: true }))[0]!.ok, false, '料不够 ⇒ 没发货');
  stock(fx, 1);
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(again.ok, true, `同单号应可再投(实测:${again.kind} ${again.reason ?? '-'})`);
  eq(effOf(again).route, 'known', 'route');
  eq(effOf(again).phase, 'done', 'phase');
});

ta('炉忙被拒之后:同单号在炉空出来后可再投(被拒时预占已释放)', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 2);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  const busy = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(busy.ok, false, '炉忙应被拒');
  await flush();
  eq(resultsOf(disp(fx, { collect: true }))[0]!.ok, true, '第一炉成功结算');
  stock(fx, 1);
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(again.ok, true, `被拒过的单号应可再投(实测:${again.kind} ${again.reason ?? '-'})`);
});

ta('产物入包被拒(装不下):不扣料、不发货、撤销凭证、告知腾位置;同单号可再投', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const before = totalOf(fx);
  const rj = rejectGrants(fx);
  const r = disp(fx, { collect: true });
  rj.restore();
  eq(r.ok, true, `collect 本身应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  const s = resultsOf(r)[0]!;
  eq(s.ok, false, 'ok');
  ok(typeof s.message === 'string' && s.message.includes('没能入包'), `message(实测:${String(s.message)})`);
  eq(rj.revoked.length, 1, '发货凭证被撤销');
  eq(totalOf(fx), before, '料一件没扣、没发货');
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(again.ok, true, `同单号应可再投(实测:${again.kind} ${again.reason ?? '-'})`);
  eq(effOf(again).route, 'known', '配方已入库 ⇒ 已知路线');
});

ta('已知路线入包被拒:INVALID、不扣料、craft_count 不加、撤销凭证、同单号可再投', async () => {
  const fx = makeRoom('LAB');
  const store = installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  disp(fx, { collect: true });
  const count0 = store.get(recipeHash(UNKNOWN_MIX))!.craft_count;
  stock(fx, 1);
  const before = totalOf(fx);
  const rj = rejectGrants(fx);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  rj.restore();
  eq(r.ok, false, '入包被拒应失败');
  eq(r.kind, 'INVALID', 'kind');
  ok(typeof r.reason === 'string' && r.reason.includes('没能入包'), `reason(实测:${r.reason ?? '-'})`);
  eq(rj.revoked.length, 1, '发货凭证被撤销');
  eq(totalOf(fx), before, '料一件没扣');
  eq(store.get(recipeHash(UNKNOWN_MIX))!.craft_count, count0, '没发成货 ⇒ craft_count 不加');
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(again.ok, true, `同单号应可再投(实测:${again.kind} ${again.reason ?? '-'})`);
  eq(effOf(again).route, 'known', 'route');
});

ta('迟到的完成(动作层):满 120 秒后 LLM 才回 ⇒ 按超时失败,不发货', async () => {
  const fx = makeRoom('LAB');
  const llm = gatedLlm();
  installAlchemy(fx, llm);
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  advance(fx, TICK_HZ * 120);
  llm.open();
  await flush();
  const before = totalOf(fx);
  const r = disp(fx, { collect: true });
  eq(effOf(r).phase, 'done', 'phase');
  const s = resultsOf(r)[0]!;
  eq(s.ok, false, '迟到的成功不算成功');
  ok(typeof s.message === 'string' && s.message.includes('超时'), `原因应含「超时」(实测:${String(s.message)})`);
  eq(totalOf(fx), before, '没发货、没扣料');
});

ta('世界重置:在炉 job 账本随世界换代丢弃(新世界不再显示旧的炉)', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, hangingLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  const sim = fx.sim as unknown as {
    alchemyForgePort(): { collect(actorId: string): { phase: string } };
    resetWorld(o: { seed: number }): unknown;
  };
  eq(sim.alchemyForgePort().collect(fx.actor).phase, 'brewing', '前置:重置前在炼');
  sim.resetWorld({ seed: 7 });
  eq(sim.alchemyForgePort().collect(fx.actor).phase, 'idle', '重置后账本换代,旧炉不在了');
});


/* ───────────────────────── 动作层的补充判据(三:改坏验证存活项)───────────────────────── */

ta('炼金服务抛错(后台 forge 被拒):不卡死炉位,collect 如实告知原因,不扣料,同单号可再投', async () => {
  const fx = makeRoom('LAB');
  const real = createAlchemyService({ store: new MemoryRecipeStore(), llm: scriptedLlm(), allowDegrade: true });
  const sim = fx.sim as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = { ...real, forge: () => Promise.reject(new Error('网关挂了')) };
  sim.alchemyStore = null;
  stock(fx, 1);
  const before = totalOf(fx);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const r = disp(fx, { collect: true });
  eq(effOf(r).phase, 'done', '服务抛错也要出结局,不能一直 brewing 干等超时');
  const s = resultsOf(r)[0]!;
  eq(s.ok, false, 'ok');
  ok(typeof s.message === 'string' && s.message.includes('网关挂了'), `原因应带上服务的报错(实测:${String(s.message)})`);
  eq(totalOf(fx), before, '料一件没扣');
  const again = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(effOf(again).phase, 'brewing', '炉位与预占都释放了,同单号可再投');
});

ta('门禁不过(含随身开关件 #218):INVALID 说清原因,不登记 job、不动背包;同单号补救后可再投', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  seed(fx, 218, 1);
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const r = disp(fx, { itemIds: [MAT_A, 218], orderId: 'o-gate' });
  eq(r.ok, false, '门禁不过应被拒');
  eq(r.kind, 'INVALID', 'kind');
  ok(typeof r.reason === 'string' && r.reason.includes('元素排斥'), `理由应是门禁的原话(实测:${r.reason ?? '-'})`);
  eq(effOf(disp(fx, { collect: true })).phase, 'idle', '没有登记 job');
  eq(calls.length, 0, '没动背包');
  eq(totalOf(fx), before, '总量不变');
  const ok2 = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-gate' });
  eq(effOf(ok2).phase, 'brewing', '被拒的单号补救后可再投(预占已释放)');
});

ta('奇物 id:内容表之外的高段、int32 内、同一配方恒同 id、1580 个不同配方互不撞号', async () => {
  const seen = new Map<number, string>();
  let n = 0;
  for (let a = 1; a <= 40; a += 1) {
    for (let b = a + 1; b <= 60; b += 1) {
      const hash = `${a}_${b}`;
      const id = forgedItemIdOf(hash);
      ok(Number.isInteger(id), `${hash} 的 id 应是整数`);
      ok(id >= 10_000_000, `${hash} 的 id ${id} 应在 10000000 以上(内容表最大 id 只有 754)`);
      ok(id <= 2_147_483_647, `${hash} 的 id ${id} 应在 int32 内`);
      ok(!ITEM_BY_ID.has(id), `${hash} 的 id ${id} 不应撞内容表`);
      eq(forgedItemIdOf(hash), id, `${hash} 同一配方两次取 id 应相同`);
      const clash = seen.get(id);
      ok(clash === undefined, `${hash} 与 ${clash ?? '-'} 撞了同一个 id ${id}`);
      seen.set(id, hash);
      n += 1;
    }
  }
  eq(n, 1580, '配方个数');
});

ta('不同材料组合炼出的奇物 itemId 不同,且都不在内容表里', async () => {
  const other = [MAT_A, 101];
  eq(exactRecipeProducers(other).length, 0, '前置:108+101 不撞内容表');
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  seed(fx, MAT_A, 2);
  seed(fx, MAT_B, 1);
  seed(fx, 101, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'd-1' });
  await flush();
  const a = resultsOf(disp(fx, { collect: true }))[0]!;
  disp(fx, { itemIds: other, orderId: 'd-2' });
  await flush();
  const b = resultsOf(disp(fx, { collect: true }))[0]!;
  eq(a.ok, true, '第一件 ok');
  eq(b.ok, true, '第二件 ok');
  ok(a.itemId !== b.itemId, `两个配方不能是同一个 itemId(实测:${String(a.itemId)} / ${String(b.itemId)})`);
  ok(!ITEM_BY_ID.has(a.itemId as number) && !ITEM_BY_ID.has(b.itemId as number), '奇物 id 不在内容表里');
});

ta('默认装配(不注入炼金服务):首发现入库后,第二次同组合走已知路线(世界自带的配方库读口)', () => withFakeGateway(async () => {
  const fx = makeRoom('LAB');
  stock(fx, 1);
  const a = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  eq(effOf(a).phase, 'brewing', '第一次走异步');
  await flush();
  const first = resultsOf(disp(fx, { collect: true }))[0]!;
  eq(first.ok, true, '默认装配收到合格候选后出货');
  stock(fx, 1);
  const b = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(b.ok, true, `第二次应成功(实测:${b.kind} ${b.reason ?? '-'})`);
  eq(effOf(b).route, 'known', '默认装配下第二次是已知路线');
  eq(effOf(b).itemId, first.itemId, '同一件');
}));

async function failedGateway(status: number, body: string): Promise<void> {
  return withFakeGateway(async () => {
    const warned: string[] = [];
    const realWarn = console.warn;
    console.warn = (...args: unknown[]) => { warned.push(args.map(String).join(' ')); };
    try {
      const fx = makeRoom('LAB');
      stock(fx, 1);
      const held = () => UNKNOWN_MIX.map((id) => fx.rt.authoritativeItemCount(fx.actor, id));
      const before = held(), total = totalOf(fx), writes = spyInventory(fx);
      const known = () => fx.sim.alchemyForgePort().lookupKnown(UNKNOWN_MIX);
      eq(known(), null, '前提:库里没有此组合');
      ok(before.every((n) => n > 0), '前提:两样材料都在包里');
      eq(effOf(disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'g73-1' })).phase, 'brewing', '第一炉进炉');
      for (let i = 0; i < 3; i += 1) await flush();
      const got = resultsOf(disp(fx, { collect: true }))[0]!;
      eq(got.ok, false, '没有合格产物 ⇒ 明确失败,不发降级品');
      eq(got.message, FORGE_NO_RESULT_MESSAGE, '给玩家的是固定话');
      ok(!JSON.stringify(got).includes('UPSTREAM-248'), '网关原文不下发');
      ok(warned.includes('[alchemy] LLM 未返回合格产物'), '只记录失败类别');
      ok(!warned.some(w => w.includes('UPSTREAM-248') || w.includes('sk-test')), '上游原文或回显字段名不能进入日志');
      eq(got.itemId, null, '没有发货');
      eq(writes.length, 0, '没有扣发事务');
      eq(totalOf(fx), total, '总量不变');
      eq(known(), null, '已知路线中没有新增配方');
      eq(JSON.stringify(held()), JSON.stringify(before), '材料没扣');
      eq(effOf(disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'g73-1' })).phase, 'brewing', '配方没入库、预占已释放:同组合可以重新投炉');
      for (let i = 0; i < 3; i += 1) await flush();
    } finally {
      console.warn = realWarn;
    }
  }, status, body);
}

ta('G73 HTTP 错误不扣料、不入库、同单可重试', () => failedGateway(500, 'UPSTREAM-248 rate limited'));
ta('G73 HTTP 成功但候选夹带回显字段时仍失败且不泄露原文', () => failedGateway(200,
  JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...FEW_SHOTS[0]!.output, 'UPSTREAM-248-sk-test': true }) } }] })));

ta('collect 只认字面 true:`1` / `"yes"` / `false` 不取走结果;`collect:false` 带 itemIds 仍当合成', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  for (const junk of [1, 'yes', false]) {
    const r = disp(fx, { collect: junk });
    eq(r.ok, false, `collect=${JSON.stringify(junk)} 不是取回`);
    ok(typeof r.reason === 'string' && r.reason.includes('需要 itemId'), `落回旧路径的理由(实测:${r.reason ?? '-'})`);
  }
  const real = disp(fx, { collect: true });
  eq(effOf(real).phase, 'done', '真取回 phase');
  eq(resultsOf(real).length, 1, '结果没被前面的垃圾报文误取走');
  stock(fx, 1);
  const sub = disp(fx, { collect: false, itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(sub.ok, true, `collect:false 带 itemIds 应当合成(实测:${sub.kind} ${sub.reason ?? '-'})`);
  eq(effOf(sub).route, 'known', '配方已入库 ⇒ 已知路线');
});

ta('collect 与 itemIds 并存:collect 优先(只取回,不顺手开新炉)', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const r = disp(fx, { collect: true, itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'done', '走的是取回');
  eq(resultsOf(r).length, 1, '取到第一炉的结果');
  eq(effOf(disp(fx, { collect: true })).phase, 'idle', '没有顺手开新炉');
});

ta('多件产物共享同一整张配方:模板路线取 id 最小的那件(与表内遍历顺序无关)', async () => {
  const producers = exactRecipeProducers([118, 118]);
  ok(producers.length >= 2, `前置:118×2 应是 ≥2 件产物共享的配方(实测:${JSON.stringify(producers)})`);
  const want = Math.min(...producers);
  const fx = makeRoom('LAB');
  seed(fx, 118, 2);
  const r = disp(fx, { itemIds: [118, 118], orderId: 't-min' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).route, 'template', 'route');
  eq(effOf(r).itemId, want, '取 id 最小的产物');
});

ta('模板路线回执的 count 是内容表的产出件数(output),不是恒 1', async () => {
  const CORE_WIRE = 159; /* 四色魔能线芯 {116:1,155:1},output 10 */
  ok(outputOf(CORE_WIRE) >= 2, `前置:159 一炉产出多件(实测:${outputOf(CORE_WIRE)})`);
  eq(Math.min(...exactRecipeProducers([116, 155])), CORE_WIRE, '前置:159 是该配方里 id 最小的产物');
  const fx = makeRoom('LAB');
  seed(fx, 116, 1);
  seed(fx, 155, 1);
  const r = disp(fx, { itemIds: [116, 155], orderId: 't-159' });
  eq(r.ok, true, `应成功(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).itemId, CORE_WIRE, 'itemId');
  eq(effOf(r).count, outputOf(CORE_WIRE), 'count = 内容表产出件数');
  eq(totalOf(fx), outputOf(CORE_WIRE), '背包里只剩产出的那些件');
});

ta('已知路线的结算按件:扣 108、112 各 1,发 1 件奇物(总量 -1,不多发不少扣)', async () => {
  const fx = makeRoom('LAB');
  installAlchemy(fx, scriptedLlm());
  stock(fx, 1);
  disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-1' });
  await flush();
  const first = resultsOf(disp(fx, { collect: true }))[0]!;
  stock(fx, 1);
  const before = totalOf(fx);
  const calls = spyInventory(fx);
  const r = disp(fx, { itemIds: UNKNOWN_MIX, orderId: 'o-2' });
  eq(effOf(r).route, 'known', 'route');
  eq(effOf(r).count, 1, '回执 count');
  eq(calls.length, 1, '结算只提交一批 ops(原子)');
  eq(deltaOf(calls[0]!, MAT_A), -1, '扣 108');
  eq(deltaOf(calls[0]!, MAT_B), -1, '扣 112');
  eq(deltaOf(calls[0]!, first.itemId as number), 1, '发 1 件奇物');
  eq(totalOf(fx), before - 1, '总量 -2 +1');
});

ta('交给炼金服务的材料顺序与投放顺序无关(恒升序)', async () => {
  const fx = makeRoom('LAB');
  const store = new MemoryRecipeStore();
  const real = createAlchemyService({ store, llm: scriptedLlm(), allowDegrade: true });
  const seen: number[][] = [];
  const sim = fx.sim as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = {
    ...real,
    forge: (req: Parameters<typeof real.forge>[0]) => {
      seen.push([...req.itemIds]);
      return real.forge(req);
    },
  };
  sim.alchemyStore = store;
  stock(fx, 1);
  disp(fx, { itemIds: [MAT_B, MAT_A], orderId: 'o-1' });
  await flush();
  eq(JSON.stringify(seen), JSON.stringify([[MAT_A, MAT_B]]), '炼金服务收到的材料顺序');
});

ta('读不到按件账(宿主没接读口):取回不取走结果、提交不登记 job,都回 NOT_IMPLEMENTED', async () => {
  let collects = 0;
  let submits = 0;
  const port = {
    lookupKnown: () => null,
    recordKnownCraft: () => 0,
    submitDiscovery: () => {
      submits += 1;
      return { ok: true as const, jobId: 'x' };
    },
    collect: () => {
      collects += 1;
      return { phase: 'idle' as const, results: [] };
    },
  };
  const mk = (payload: Record<string, unknown>): ActionContext => ({
    actorId: 'p1',
    action: RoomAction.USE_ALCHEMY_FURNACE,
    payload,
    state: null,
    host: { lastRoomEffects: [{ playerId: 'p1', roomKey: 'ALCHEMY_LAB' }] },
    authorize: () => ({ allowed: true }),
    alchemyForge: port,
  } as unknown as ActionContext);
  const got = useAlchemyFurnace(mk({ collect: true }));
  eq(got.ok, false, '取回');
  eq(got.kind, 'NOT_IMPLEMENTED', '取回 kind');
  eq(collects, 0, '读不到按件账就不能把邮箱里的结果取走(取走即清,会吞结果)');
  const put = useAlchemyFurnace(mk({ itemIds: UNKNOWN_MIX, orderId: 'o-1' }));
  eq(put.ok, false, '提交');
  eq(put.kind, 'NOT_IMPLEMENTED', '提交 kind');
  eq(submits, 0, '没有登记 job');
});

ta('世界缺省构造(直接 new WorldSim、不传 alchemy / alchemyStore):forge 入库后世界读口命中(缺省服务与缺省配方库是同一个实例)', async () => {
  /* 252 之后 `assemble()` 总是显式传 `alchemyStore`,不再经过 `WorldSim` 自己的缺省分支;
     离线套件(WS-FND-109 一类)直接 `new WorldSim` 时走的才是这条分支,单独钉住:
     缺省服务若背着一个库、读口读另一个(或读 null),「已知路线」就在这些世界里悄悄失效。 */
  const sim = new WorldSim({ sizeCells: 16, mobs: false });
  const port = sim.alchemyForgePort();
  eq(port.lookupKnown(UNKNOWN_MIX), null, '前提:还没合成过 ⇒ 读口未命中');
  const r = await sim.alchemy.forge({ itemIds: UNKNOWN_MIX, playerName: '缺省构造' });
  if (!r.ok) throw new Error(`缺省构造的世界 forge 应出货(离线降级),实得失败:${r.stage} ${r.message}`);
  const hit = port.lookupKnown(UNKNOWN_MIX);
  ok(hit !== null, '缺省构造:forge 入库后读口命中(缺省分支把同一个库交给了读口)');
  eq(hit?.itemName, r.row.item_name, '读口给的名字就是 forge 入库的那件');
});

runAsyncQueue().then(() => {
  console.log(`[WS-FND-248] ${passed}/${total} 通过`);
  process.exitCode = passed === total ? 0 : 1;
});
