/**
 * WS-FND-280 · 主世界 18 位带差事的居民,逐位走通整条差事路径,并核对差事材料「玩家真能拿到」(G4 / V6)。
 *
 * 修前:真浏览器里只走通过一件(木匠「第一把镐」),其余 17 位的差事没有任何东西逐个走过 ——
 * 数据表里拼错一个物品 id、材料世界里根本没有、谢礼发不出去、封账后能重复领,都不会报错,
 * 只是玩家那一位永远交不了差。
 *
 * 守的是「每位居民的差事真能玩完」(逐位,走真房间 + 真动作处理器 `RoomAction.NPC_TALK`,不碰纯函数 `dialogue`):
 *   路径  1 首次搭话 = 接下差事,回执形状正确,背包一件不动
 *         2 材料差一件再搭话 = 不扣、不发奖、差事仍开着
 *         3 材料恰好够再搭话 = 扣 `needCount` 件 `needItemId`、发 `rewardCount` 件谢礼、封账(背包差逐 itemId 精确相等)
 *         4 封账后再搭话 = 不再发奖;再把材料带够重来一次也不重复领
 *         5 站得比 `NPC_TALK_RADIUS` 远 = 被拒,账不动(接取前、材料够了交差前各试一次)
 *   可得  6 每位差事的 `needItemId` 玩家拿得到:口径取自代码里的真常量(`gatherableOf` / `gatherToolFor` /
 *           `STARTING_INVENTORY` / 主世界真实物件分布),从起始包出发迭代解锁,18 位必须全部解锁 ⇒
 *           材料没来源 / 缺工具 / 差事之间成环 都会让某位永远解不开而红
 *         7 差事用到的物品 id 都在冻结表里、有价,件数是正整数,差事 id 互异
 *         8 真采:每种需求物品在真房间里用真 `GATHER` 动作采到至少 1 件
 *         9 反例自检:把 6 / 7 的判据函数喂一批造出来的坏差事,必须各自被抓住(判据不是恒真)
 *
 * 写法:每位居民在装配好的真主世界里各用一个新玩家(任务账本的键 = 房间 + 玩家,互不串),
 * 玩家被放到居民身边(`sim.setPlayerPos`),材料用 `grantItemSource` + `applyInventory` 发进背包。
 * 房间人数上限 16(`RoomRuntime` 把 `maxPlayers` 夹在 16 以内),18 位不能同时在场 ⇒ 每位走完即 `leave`。
 * 每位的整条路径先走完、读数记进 `traces`,各判据再对 18 位的读数逐位断言;
 * 断言收集成一张「哪一位 / 哪一条差事 / 哪一步错了」的清单,红了一眼看出是谁。
 *
 * 没覆盖的:真浏览器、AI 对话分支(`WS-FND-196`)、居民走动后位置 ≠ 出生点时的判距(`mobs: false` 下居民不走,
 * 站位 = `home`;活居民坐标走 `npcNearestWire`,由 `WS-FND-222` 钉)。
 *
 * 运行:`node tests/WS-FND-280-npc-quests.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { ItemCategory } from '../shared/types/entities.ts';
import { STARTING_INVENTORY } from '../shared/constants/starting_inventory.ts';
import { SPAWN_POINT, overworld, overworldCell, walkableFrom } from '../shared/world/overworld.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { gatherToolFor, gatherableOf } from '../server/src/net/actions/gather.ts';
import { forgetNpcTalk, npcTalk } from '../server/src/net/actions/npc_talk.ts';
import {
  NPCS, NPC_TALK_RADIUS, missingItemIds, setActiveNpcs, type NpcDef, type NpcQuest,
} from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Items = Record<number, number>;

/** 去掉零项后的背包读数(`inventoryOf` 不留零项,期望值也按同一口径)。 */
function norm(m: Readonly<Record<number, number>>): Items {
  const out: Items = {};
  for (const k of Object.keys(m)) {
    const n = m[Number(k)] ?? 0;
    if (n !== 0) out[Number(k)] = n;
  }
  return out;
}

const same = (a: Readonly<Record<number, number>>, b: Readonly<Record<number, number>>): boolean =>
  JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const fmt = (m: Readonly<Record<number, number>>): string => JSON.stringify(norm(m));

const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null });
const sim = a.host as unknown as WorldSim;
const rt = a.runtime;
type Out = ReturnType<typeof rt.dispatchAction>;

const snap = (uid: string): Items => norm(rt.inventoryOf(uid)!.items);

/**
 * 推进一帧。单帧动作预算是整房 `MAX_ACTIONS_PER_TICK`(64 条)且按 `meta.tick` 归零:
 * 18 位挨个走完全程要上百条搭话,不隔帧的话从第 10 位起被 `THROTTLED` 限流(首跑实测),
 * 那是预算在拒、不是差事有问题 ⇒ 每位开始前先过一帧。
 */
const frame = (): void => { rt.step(null); };

/**
 * 居民此刻的站位:挂了活居民(`npcWirePositions` 非空)就取线上位置 —— 对话判距读的正是它(`npc_talk.ts#nearbyNpc`),
 * 过了帧之后居民可能已不在出生点;没挂 ⇒ 静态表 `home`。
 */
function standAt(npc: NpcDef): { x: number; y: number } {
  const live = sim.npcWirePositions()?.find((p) => p.id === npc.id);
  return live === undefined ? { x: npc.home.x, y: npc.home.y } : { x: live.x, y: live.y };
}

/** 往背包里发材料。每次一个新来源凭证(与 `WS-FND-195` 同写法);返回是否被允许。 */
let grantSeq = 0;
function give(uid: string, itemId: number, count: number): boolean {
  if (count <= 0) return true;
  grantSeq += 1;
  const src = `t:q${grantSeq}`;
  rt.grantItemSource(uid, src);
  return rt.applyInventory(uid, { ops: [{ itemId, delta: count, source: src }] }).allowed;
}

/** 搭话后该是的背包:扣 `needCount` 件需求物、加 `rewardCount` 件谢礼,其余逐项不动。 */
function expectedAfterTurnIn(before: Items, q: NpcQuest): Items {
  const e: Items = { ...before };
  e[q.needItemId] = (e[q.needItemId] ?? 0) - q.needCount;
  e[q.rewardItemId] = (e[q.rewardItemId] ?? 0) + q.rewardCount;
  return norm(e);
}

/** 一位居民整条差事路径上的全部读数。 */
interface Trace {
  npc: NpcDef;
  quest: NpcQuest;
  uid: string;
  joined: boolean;
  /** 发料被拒的记录(背包装不下之类);空 = 全部发进去了。 */
  setupBad: string[];
  base: Items;
  farPre: Out;
  afterFarPre: Items;
  first: Out;
  afterFirst: Items;
  beforeShort: Items;
  short: Out;
  afterShort: Items;
  beforeFarFull: Items;
  farFull: Out;
  afterFarFull: Items;
  beforeFull: Items;
  full: Out;
  afterFull: Items;
  sealed: Out;
  afterSealed: Items;
  beforeReclaim: Items;
  reclaim: Out;
  afterReclaim: Items;
}

function walk(npc: NpcDef, quest: NpcQuest): Trace {
  const uid = `q_${npc.id}`;
  const joined = rt.join({ userId: uid }).ok;
  const none = { ok: false, kind: 'INVALID', reason: 'join 失败' } as Out;
  if (!joined) {
    return {
      npc, quest, uid, joined, setupBad: ['join 失败'], base: {}, farPre: none, afterFarPre: {}, first: none, afterFirst: {},
      beforeShort: {}, short: none, afterShort: {}, beforeFarFull: {}, farFull: none, afterFarFull: {}, beforeFull: {},
      full: none, afterFull: {}, sealed: none, afterSealed: {}, beforeReclaim: {}, reclaim: none, afterReclaim: {},
    };
  }
  try {
    frame();
    const at = standAt(npc);
    const nearAt = { x: at.x + 0.5, y: at.y + 1.0 };
    /* 远 = 比说话半径再远 2 格(常量取自 `NPC_TALK_RADIUS`,不手写数字)。 */
    const farAt = { x: at.x + 0.5, y: at.y + NPC_TALK_RADIUS + 2 };
    const goNear = (): void => sim.setPlayerPos(uid, nearAt.x, nearAt.y);
    const goFar = (): void => sim.setPlayerPos(uid, farAt.x, farAt.y);
    const talk = (): Out => rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: npc.id });
    const setupBad: string[] = [];
    const grant = (itemId: number, count: number, why: string): void => {
      if (!give(uid, itemId, count)) setupBad.push(`${why}:发 ${itemId}×${count} 被拒`);
    };

    goNear();
    const base = snap(uid);
    /* 5a 接取前站远:被拒,且账不动(随后的近处搭话仍读到 available)。 */
    goFar();
    const farPre = talk();
    const afterFarPre = snap(uid);
    goNear();
    /* 1 首次搭话 = 接下。 */
    const first = talk();
    const afterFirst = snap(uid);
    /* 2 差一件:把需求物补到 needCount-1 件(起始包里已有的算在内)。 */
    grant(quest.needItemId, quest.needCount - 1 - (base[quest.needItemId] ?? 0), '补到差一件');
    const beforeShort = snap(uid);
    const short = talk();
    const afterShort = snap(uid);
    /* 3 补齐最后一件。 */
    grant(quest.needItemId, 1, '补齐最后一件');
    const beforeFarFull = snap(uid);
    /* 5b 材料够了但站远:被拒,材料一件不少。 */
    goFar();
    const farFull = talk();
    const afterFarFull = snap(uid);
    goNear();
    const beforeFull = snap(uid);
    const full = talk();
    const afterFull = snap(uid);
    /* 4 封账后再搭话;再把材料带够重来一次。 */
    const sealed = talk();
    const afterSealed = snap(uid);
    grant(quest.needItemId, quest.needCount, '封账后重新带料');
    const beforeReclaim = snap(uid);
    const reclaim = talk();
    const afterReclaim = snap(uid);
    return {
      npc, quest, uid, joined, setupBad, base, farPre, afterFarPre, first, afterFirst, beforeShort, short, afterShort,
      beforeFarFull, farFull, afterFarFull, beforeFull, full, afterFull, sealed, afterSealed, beforeReclaim, reclaim, afterReclaim,
    };
  } finally {
    rt.leave(uid);
  }
}

/* ── 每一步的判据:返回问题清单(空 = 过),前缀由调用方统一加上 npcId / questId ── */

function checkFirst(t: Trace): string[] {
  const bad: string[] = [];
  const e = t.first.effect;
  if (!t.first.ok) return [`首次搭话被拒:${t.first.reason ?? ''}`];
  if (e === undefined) return ['回执没有 effect'];
  if (e.npcId !== t.npc.id) bad.push(`回执 npcId=${String(e.npcId)}`);
  if (e.questId !== t.quest.id) bad.push(`回执 questId=${String(e.questId)}`);
  if (e.questStatus !== 'available') bad.push(`搭话前状态=${String(e.questStatus)},应为 available`);
  if (e.questNow !== 'accepted') bad.push(`搭话后状态=${String(e.questNow)},应为 accepted`);
  if (e.accepted !== true) bad.push('回执缺 accepted=true');
  if (e.turnedIn !== undefined) bad.push(`首次搭话不该交差(turnedIn=${String(e.turnedIn)})`);
  if (e.needItemId !== t.quest.needItemId || e.needCount !== t.quest.needCount) {
    bad.push(`回执的需求 ${String(e.needItemId)}×${String(e.needCount)} ≠ 名册 ${t.quest.needItemId}×${t.quest.needCount}`);
  }
  if (!same(t.afterFirst, t.base)) bad.push(`接下差事时背包被动了:${fmt(t.base)} → ${fmt(t.afterFirst)}`);
  return bad;
}

function checkShort(t: Trace): string[] {
  const bad: string[] = [...t.setupBad];
  const e = t.short.effect;
  if (!t.short.ok) return [...bad, `材料不够再搭话被拒:${t.short.reason ?? ''}`];
  if (e === undefined) return [...bad, '回执没有 effect'];
  if (e.questStatus !== 'accepted') bad.push(`状态=${String(e.questStatus)},应仍是 accepted`);
  if (e.questNow !== 'accepted') bad.push(`搭话后状态=${String(e.questNow)},差事应仍开着`);
  if (e.have !== t.quest.needCount - 1) bad.push(`回执 have=${String(e.have)},应为 ${t.quest.needCount - 1}`);
  if (e.turnedIn !== undefined) bad.push(`材料差一件却交差了(turnedIn=${String(e.turnedIn)})`);
  if (e.rewardItemId !== undefined) bad.push(`材料差一件却发了奖(rewardItemId=${String(e.rewardItemId)})`);
  if (e.accepted !== undefined) bad.push('已接的差事不该再回「接下」');
  if (!same(t.afterShort, t.beforeShort)) bad.push(`不够时背包被动了:${fmt(t.beforeShort)} → ${fmt(t.afterShort)}`);
  return bad;
}

function checkFull(t: Trace): string[] {
  const bad: string[] = [];
  const e = t.full.effect;
  if (!t.full.ok) return [`材料够了搭话被拒:${t.full.reason ?? ''}`];
  if (e === undefined) return ['回执没有 effect'];
  if (e.questStatus !== 'accepted') bad.push(`交差前状态=${String(e.questStatus)},应为 accepted(接取前 / 交差前站远不该动账)`);
  if (e.questNow !== 'completed') bad.push(`交差后状态=${String(e.questNow)},应为 completed`);
  if (e.turnedIn !== true) bad.push(`回执缺 turnedIn=true(turnedIn=${String(e.turnedIn)})`);
  if (e.have !== t.quest.needCount) bad.push(`回执 have=${String(e.have)},应为 ${t.quest.needCount}`);
  if (e.rewardItemId !== t.quest.rewardItemId) bad.push(`回执 rewardItemId=${String(e.rewardItemId)},应为 ${t.quest.rewardItemId}`);
  if (e.rewardCount !== t.quest.rewardCount) bad.push(`回执 rewardCount=${String(e.rewardCount)},应为 ${t.quest.rewardCount}`);
  const want = expectedAfterTurnIn(t.beforeFull, t.quest);
  if (!same(t.afterFull, want)) {
    bad.push(`背包差不对:交差前 ${fmt(t.beforeFull)} → 交差后 ${fmt(t.afterFull)},应为 ${fmt(want)}`
      + `(扣 ${t.quest.needItemId}×${t.quest.needCount},加 ${t.quest.rewardItemId}×${t.quest.rewardCount})`);
  }
  return bad;
}

function checkSealed(t: Trace): string[] {
  const bad: string[] = [];
  for (const [name, out] of [['封账后再搭话', t.sealed], ['封账后带够材料再搭话', t.reclaim]] as const) {
    const e = out.effect;
    if (!out.ok) { bad.push(`${name}被拒:${out.reason ?? ''}`); continue; }
    if (e === undefined) { bad.push(`${name}回执没有 effect`); continue; }
    if (e.questStatus !== 'completed') bad.push(`${name}:状态=${String(e.questStatus)},应为 completed`);
    if (e.questNow !== 'completed') bad.push(`${name}:搭话后状态=${String(e.questNow)},应为 completed`);
    if (e.turnedIn !== undefined) bad.push(`${name}:又交了一次差(turnedIn=${String(e.turnedIn)})`);
    if (e.rewardItemId !== undefined) bad.push(`${name}:又发了奖(rewardItemId=${String(e.rewardItemId)})`);
  }
  if (!same(t.afterSealed, t.afterFull)) bad.push(`封账后再搭话背包被动了:${fmt(t.afterFull)} → ${fmt(t.afterSealed)}`);
  if (!same(t.afterReclaim, t.beforeReclaim)) {
    bad.push(`重新带料再搭话背包被动了(应扣 0 发 0):${fmt(t.beforeReclaim)} → ${fmt(t.afterReclaim)}`);
  }
  return [...t.setupBad, ...bad];
}

function checkFar(t: Trace): string[] {
  const bad: string[] = [];
  for (const [name, out, before, after] of [
    ['接取前站远', t.farPre, t.base, t.afterFarPre],
    ['材料够了站远', t.farFull, t.beforeFarFull, t.afterFarFull],
  ] as const) {
    if (out.ok) { bad.push(`${name}居然搭上了话`); continue; }
    if (out.kind !== 'INVALID') bad.push(`${name}:拒绝类别=${String(out.kind)},应为 INVALID`);
    if (!(out.reason ?? '').includes('走近一点')) bad.push(`${name}:拒因没说「走近一点」(${out.reason ?? ''})`);
    if (out.effect !== undefined) bad.push(`${name}:被拒的搭话不该带回执 effect`);
    if (!same(after, before)) bad.push(`${name}:背包被动了:${fmt(before)} → ${fmt(after)}`);
  }
  return bad;
}

/* ── 可获得性:判据是纯函数,口径(环境)由调用方注入,正例取真常量、反例用造出来的坏差事 ── */

interface ObtainEnv {
  /** 主世界里这种物件的格数(0 = 世界里根本没有)。 */
  worldCount(itemId: number): number;
  /** 是不是玩家可采集物(`gatherableOf`)。 */
  gatherable(itemId: number): boolean;
  /** 采它要哪一类工具(`null` = 徒手)。 */
  toolsFor(itemId: number): readonly number[] | null;
  /** 起始背包里的物品 id。 */
  startItems: readonly number[];
}

interface Unlock {
  /** 解锁顺序(差事 id)。 */
  order: string[];
  /** 永远解不开的差事,带原因。 */
  locked: string[];
}

/**
 * 从起始背包出发迭代解锁差事:
 *   需求物有来源 = (世界里有这种物件 ∧ 可采 ∧ 工具已在手) ∨ (已解锁差事发过 ≥ needCount 件)
 *   解锁后谢礼进入「已拥有」(工具可以由谢礼得来,例如木匠的镐)。
 * 不动点之后没解锁的 = 材料没来源 / 缺工具 / 差事之间成环。
 */
function unlockAll(quests: readonly NpcQuest[], env: ObtainEnv): Unlock {
  const owned = new Set<number>(env.startItems);
  const rewarded = new Map<number, number>();
  const done = new Set<string>();
  const order: string[] = [];
  for (let progressed = true; progressed;) {
    progressed = false;
    for (const q of quests) {
      if (done.has(q.id)) continue;
      const tools = env.toolsFor(q.needItemId);
      const viaWorld = env.gatherable(q.needItemId) && env.worldCount(q.needItemId) > 0
        && (tools === null || tools.some((x) => owned.has(x)));
      const viaReward = (rewarded.get(q.needItemId) ?? 0) >= q.needCount;
      if (!viaWorld && !viaReward) continue;
      done.add(q.id);
      order.push(q.id);
      owned.add(q.rewardItemId);
      rewarded.set(q.rewardItemId, (rewarded.get(q.rewardItemId) ?? 0) + q.rewardCount);
      progressed = true;
    }
  }
  const locked = quests.filter((q) => !done.has(q.id)).map((q) => {
    const tools = env.toolsFor(q.needItemId);
    return `${q.id} 需 ${q.needItemId}×${q.needCount}:世界格数=${env.worldCount(q.needItemId)}`
      + ` 可采=${env.gatherable(q.needItemId)} 工具=${tools === null ? '徒手' : tools.join('/')}`;
  });
  return { order, locked };
}

/** 物品 id 有效且有价(`null` = 没问题)。 */
function itemProblem(id: number): string | null {
  const d = ITEM_BY_ID.get(id);
  if (d === undefined) return `物品 ${id} 不在冻结表里`;
  if (!Number.isFinite(d.value) || d.value <= 0) return `物品 ${id}「${d.name}」没有价(value=${String(d.value)})`;
  return null;
}

const isPosInt = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n > 0;

/** 差事自身的静态问题清单(物品有效有价、件数正整数)。 */
function questProblems(q: NpcQuest): string[] {
  const bad: string[] = [];
  const need = itemProblem(q.needItemId);
  const reward = itemProblem(q.rewardItemId);
  if (need !== null) bad.push(`需求物:${need}`);
  if (reward !== null) bad.push(`谢礼:${reward}`);
  if (!isPosInt(q.needCount)) bad.push(`needCount=${String(q.needCount)} 不是正整数`);
  if (!isPosInt(q.rewardCount)) bad.push(`rewardCount=${String(q.rewardCount)} 不是正整数`);
  return bad;
}

const ow = overworld();
const N = ow.size;
const quests: NpcQuest[] = OVERWORLD_NPCS.flatMap((n) => (n.quest === undefined ? [] : [n.quest]));
const NEED_IDS = new Set(quests.map((q) => q.needItemId));

/** 主世界里每种物件的格数;需求物另记最多 12 处「有一个从出生点走得到的邻格」的候选(真采用)。 */
interface Spot { x: number; y: number; sx: number; sy: number }
const worldCount = new Map<number, number>();
const spots = new Map<number, Spot[]>();
{
  const reach = walkableFrom(ow, SPAWN_POINT.x, SPAWN_POINT.y);
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const c = overworldCell(ow, x, y)!;
      if (c.obj === 0) continue;
      worldCount.set(c.obj, (worldCount.get(c.obj) ?? 0) + 1);
      if (!NEED_IDS.has(c.obj)) continue;
      const list = spots.get(c.obj) ?? [];
      if (list.length >= 12) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const sx = x + dx;
        const sy = y + dy;
        if (sx < 0 || sy < 0 || sx >= N || sy >= N || reach[sy * N + sx] !== 1) continue;
        list.push({ x, y, sx, sy });
        spots.set(c.obj, list);
        break;
      }
    }
  }
}

const realEnv: ObtainEnv = {
  worldCount: (id) => worldCount.get(id) ?? 0,
  gatherable: (id) => gatherableOf(id).ok,
  toolsFor: (id) => gatherToolFor(id)?.tools ?? null,
  startItems: STARTING_INVENTORY.map((e) => e.itemId),
};

const traces: Trace[] = [];
const STEPS = ['first', 'short', 'full', 'sealed', 'far'] as const;
type Step = (typeof STEPS)[number];
const checks: Record<Step, (t: Trace) => string[]> = {
  first: checkFirst, short: checkShort, full: checkFull, sealed: checkSealed, far: checkFar,
};
const problemsOf = (step: Step): string[] =>
  traces.flatMap((t) => checks[step](t).map((m) => `${t.npc.id}/${t.quest.id} ${m}`));

try {
  for (const npc of OVERWORLD_NPCS) {
    if (npc.quest !== undefined) traces.push(walk(npc, npc.quest));
  }

  test('FND280-1 首次搭话 = 接下差事:回执形状正确,背包一件不动(18 位逐位)', () => {
    eq(traces.length, 18, '主世界 19 位里 18 位带差事(只有镇长不带)');
    eq(OVERWORLD_NPCS.filter((n) => n.quest === undefined).map((n) => n.id), ['npc_mayor'], '不带差事的只有镇长');
    ok(traces.every((t) => t.joined), '18 位玩家都 join 成功(每位走完即离场,不撞 16 人上限)');
    eq(problemsOf('first'), [], '18 位首次搭话都只是接下');
  });

  test('FND280-2 材料差一件再搭话 = 不扣、不发奖、差事仍开着(18 位逐位)', () => {
    eq(problemsOf('short'), [], '18 位差一件都不交差');
  });

  test('FND280-3 材料恰好够再搭话 = 扣 needCount 件、发 rewardCount 件谢礼、封账(背包差逐 itemId 精确相等)', () => {
    eq(problemsOf('full'), [], '18 位都精确交差');
  });

  test('FND280-4 封账后再搭话 = 不再发奖;再把材料带够重来一次也不重复领(18 位逐位)', () => {
    eq(problemsOf('sealed'), [], '18 位封账后都不重复领');
  });

  test('FND280-5 站得比 NPC_TALK_RADIUS 远搭话 = 被拒,账不动(接取前、材料够了交差前各一次;18 位逐位)', () => {
    eq(problemsOf('far'), [], '18 位站远都被拒');
  });

  test('FND280-6 可获得:每位差事的需求物玩家拿得到,18 位差事从起始包出发全部能解锁(不缺来源、不缺工具、不成环)', () => {
    const r = unlockAll(quests, realEnv);
    eq(r.locked, [], '没有解不开的差事');
    eq([...r.order].sort(), quests.map((q) => q.id).sort(), '18 位差事全部解锁');
  });

  test('FND280-7 差事用到的物品 id 都在冻结表里且有价,件数是正整数,差事 id 互异', () => {
    eq(missingItemIds(), [], '差事用到的物品 id 全在内容表里(定义自检)');
    const bad = quests.flatMap((q) => questProblems(q).map((m) => `${q.id} ${m}`));
    eq(bad, [], '每位差事的需求物 / 谢礼有效有价、件数合法');
    eq(new Set(quests.map((q) => q.id)).size, quests.length, '差事 id 互异');
  });

  test('FND280-8 真采:每种需求物品在真房间里用真 GATHER 动作采到至少 1 件(工具取自 gatherToolFor)', () => {
    const bad: string[] = [];
    for (const id of [...NEED_IDS].sort((x, y) => x - y)) {
      const cands = spots.get(id) ?? [];
      if (cands.length === 0) { bad.push(`${id}:主世界里没有一格从出生点走得到的邻格`); continue; }
      const uid = `g_${id}`;
      if (!rt.join({ userId: uid }).ok) { bad.push(`${id}:join 失败`); continue; }
      try {
        const tools = gatherToolFor(id)?.tools ?? null;
        if (tools !== null && !give(uid, tools[0]!, 1)) { bad.push(`${id}:发采集工具 ${tools[0]} 被拒`); continue; }
        const before = snap(uid)[id] ?? 0;
        const reasons: string[] = [];
        let got = false;
        for (const c of cands) {
          sim.setPlayerPos(uid, c.sx + 0.5, c.sy + 0.5);
          const r = rt.dispatchAction(uid, RoomAction.GATHER, { x: c.x, y: c.y });
          if (r.ok) { got = true; break; }
          reasons.push(`(${c.x},${c.y}) ${r.reason ?? ''}`);
        }
        const after = snap(uid)[id] ?? 0;
        if (!got) bad.push(`${id}:${cands.length} 处候选全采不到:${reasons.join(' / ')}`);
        else if (after <= before) bad.push(`${id}:采集回执 ok 但背包 ${before} → ${after} 没增加`);
      } finally {
        rt.leave(uid);
      }
    }
    eq(bad, [], `${NEED_IDS.size} 种需求物都真采得到`);
  });

  test('FND280-9 反例自检:可获得 / 有效有价 / 成环的判据对造出来的坏差事必须各自抓住(判据不是恒真)', () => {
    const mk = (id: string, need: number, rew: number, needCount = 1): NpcQuest => ({
      id, title: id, needItemId: need, needCount, rewardItemId: rew, rewardCount: 1,
    });
    const lockedIds = (qs: NpcQuest[], env: ObtainEnv): string[] =>
      unlockAll(qs, env).locked.map((s) => s.split(' ')[0]!);
    /* 非自然资源:世界格数造成「处处都有」,只剩 `gatherable` 一条腿在判(711 是战斗装备)。 */
    const everywhere: ObtainEnv = { ...realEnv, worldCount: () => 1 };
    eq(ITEM_BY_ID.get(711)?.category === ItemCategory.NATURAL, false, '前置:711 不是自然资源');
    eq(lockedIds([mk('x_notnatural', 711, 101)], everywhere), ['x_notnatural'], '★ 非自然资源当需求物 ⇒ 解不开');
    /* 表外 id:同样只剩 `gatherable` 一条腿。 */
    eq(lockedIds([mk('x_badid', 99999, 101)], everywhere), ['x_badid'], '★ 表外 id 当需求物 ⇒ 解不开');
    /* 世界里没有:自然资源,但主世界一格都没有(只剩 `worldCount` 一条腿在判)。 */
    const natNowhere = [...ITEM_BY_ID.values()].find((d) => d.category === ItemCategory.NATURAL && !worldCount.has(d.id));
    ok(natNowhere !== undefined, '前置:冻结表里有一种自然资源在主世界里一格都没有(用它造反例)');
    if (natNowhere !== undefined) {
      eq(lockedIds([mk('x_nowhere', natNowhere.id, 101)], realEnv), ['x_nowhere'], '★ 世界里没有的自然资源当需求物 ⇒ 解不开');
    }
    /* 缺工具:要镐的矿,起始包里只有斧,又没有任何差事发镐。 */
    eq(lockedIds([mk('x_notool', 113, 101)], realEnv), ['x_notool'], '★ 要镐才能采、没人给镐 ⇒ 解不开');
    /* 成环:甲要乙的谢礼,乙要甲的谢礼,两个物品世界里都没有。 */
    eq(lockedIds([mk('x_cycle_a', 711, 712), mk('x_cycle_b', 712, 711)], realEnv).sort(), ['x_cycle_a', 'x_cycle_b'], '★ 两位互等对方的谢礼 ⇒ 都解不开');
    /* 正例(判据不是一律拒绝):要斧就能砍的木头能解锁;镐由另一位的谢礼发出时,顺序无关都能解锁。 */
    eq(unlockAll([mk('x_ok', 101, 101)], realEnv).locked, [], '正例:斧砍原木 ⇒ 能解锁');
    const chain = [mk('x_need_pick', 113, 101), mk('x_gives_pick', 101, 203)];
    eq(unlockAll(chain, realEnv).order, ['x_gives_pick', 'x_need_pick'], '正例:谢礼发镐 ⇒ 要镐的差事排在发镐的后面解锁');
    eq(unlockAll([...chain].reverse(), realEnv).locked, [], '正例:列表顺序不影响解锁(取不动点)');
    /* 有效有价的判据:表外 id 必须被抓,真物品必须放过。 */
    ok(itemProblem(99999) !== null, '★ 表外 id ⇒ 被抓');
    /* 有定义但没价:反例取自冻结表本身(不手抄 id),否则「有价」这半条判据去掉了也没东西会红。 */
    const unpriced = [...ITEM_BY_ID.values()].find((d) => !(d.value > 0));
    ok(unpriced !== undefined, '前置:冻结表里有一件有定义却没价(value ≤ 0)的物品(用它造反例)');
    if (unpriced !== undefined) ok(itemProblem(unpriced.id) !== null, `★ 有定义没价(${unpriced.id}「${unpriced.name}」)⇒ 被抓`);
    eq(itemProblem(101), null, '正例:101 有效有价');
    ok(questProblems(mk('x_zero', 101, 101, 0)).length > 0, '★ needCount=0 ⇒ 被抓');
    ok(questProblems({ ...mk('x_zero', 101, 101), rewardCount: 1.5 }).length > 0, '★ rewardCount=1.5 ⇒ 被抓');
  });

  test('FND280-10 静态表那一支的距离门:没挂活居民时判距读 home,18 位站近 ⇒ 接下,站远 ⇒ 被拒(手搓 ctx,与 WS-FND-188 同夹具)', () => {
    /* `overworld: true` 的装配一定挂活居民,1~9 走的全是「线上位置」那一支;
       静态表(`npcAt(x, y)` 读 `home`)那一支只有手搓 ctx(不带 `host`)才走得到,否则那一支的半径被改坏也没东西会红。 */
    type Ctx = Parameters<typeof npcTalk>[0];
    const mkCtx = (roomId: string, at: { x: number; y: number }, npcId: string): Ctx => ({
      actorId: 'o',
      action: RoomAction.NPC_TALK,
      payload: { npcId },
      state: { roomId },
      authorize: () => ({ allowed: true }),
      hostPositionOf: () => at,
      itemCountOf: () => 0,
      itemIdsOf: () => [],
    } as unknown as Ctx);
    const bad: string[] = [];
    for (const t of traces) {
      const tag = `${t.npc.id}/${t.quest.id}`;
      const roomId = `r280_static_${t.npc.id}`;
      try {
        const far = npcTalk(mkCtx(roomId, { x: t.npc.home.x + 0.5, y: t.npc.home.y + NPC_TALK_RADIUS + 2 }, t.npc.id));
        if (far.ok) bad.push(`${tag} 静态表:站远居然搭上了话`);
        else if (far.kind !== 'INVALID') bad.push(`${tag} 静态表:站远拒绝类别=${String(far.kind)},应为 INVALID`);
        const near = npcTalk(mkCtx(roomId, { x: t.npc.home.x + 0.5, y: t.npc.home.y + 1.0 }, t.npc.id));
        if (!near.ok) bad.push(`${tag} 静态表:站近被拒:${near.reason ?? ''}`);
        else if (near.effect?.questNow !== 'accepted') bad.push(`${tag} 静态表:站近搭话后状态=${String(near.effect?.questNow)},应为 accepted`);
      } finally {
        forgetNpcTalk(roomId, 'o');
      }
    }
    eq(bad, [], '18 位静态表一支都是近能说、远被拒');
  });
} finally {
  setActiveNpcs(NPCS);
}

/* 每位一行读数(npcId / questId / 需 / 谢 / 逐步判据结果 / 解锁顺位)。 */
const unlock = unlockAll(quests, realEnv);
for (const t of traces) {
  const flag = (s: Step): string => (checks[s](t).length === 0 ? '过' : '红');
  const nth = unlock.order.indexOf(t.quest.id) + 1;
  console.log(
    `  ${t.npc.id} | ${t.quest.id} | 需 ${t.quest.needItemId}×${t.quest.needCount} | 谢 ${t.quest.rewardItemId}×${t.quest.rewardCount}`
    + ` | 接下${flag('first')} 不够${flag('short')} 交差${flag('full')} 封账${flag('sealed')} 远拒${flag('far')} | 解锁顺位 ${nth === 0 ? '无' : nth}`,
  );
}

report('WS-FND-280');
