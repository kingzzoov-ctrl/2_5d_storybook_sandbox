/**
 * WS-FND-209 · 活态 NPC 快脑内核(npc_sim,设计文档 §3.1 快脑 + §3.3 经济守恒)。
 *
 * 守的是三件事:
 *  1) 物品只有四个来源(出生物资 / 端口采集 / 端口掉落 / 配方产出)、两个去处(合成输入 / 进食),
 *     模拟 1 小时 × 24 个 NPC,**逐物品对账,差 1 件就红**;
 *  2) 确定性:同种子同输入 ⇒ 同一串状态;运行期把 `Date.now` / `Math.random` 换成会抛错的陷阱来证明内核没读它们;
 *  3) 写回安全:只替换 `state.brain`、不冲掉繁衍车道的 `state.breed`、已归档 / RETIRED 的 NPC 不会被复活写回。
 *
 * 假世界(`makeWorld`)只存在于本文件:确定性、有墙有湖、有一圈围住的「够不着的资源」、有镇子安全区内的弱怪。
 * 它自己记账(`harvestLog` / `dropLog` / `huntLog`),对账用的是**世界的账**,不是内核自报的账。
 *
 * 与任务书端口建议的差异(理由):
 *  - 端口多了 `foodValue(itemId)`:进食需要「哪些物品能吃、回复多少」,内核不许写死物品 id;
 *  - 配方多了可选的 `classId`:合成给哪个职业记经验,缺省 BLACKSMITH;
 *  - 假世界的 `mapSize / townCenter / townRadius` 是常量几何,不计入「端口调用次数」(LOD 判据只数会触世界的调用);
 *  - `nearestResource / nearestMob` 多一个可选 `exclude`:内核把够不着 / 太强 / 镇内的目标放进回避环,免得它们挡住次近的;
 *    查询半径由内核用「拴绳余量」收窄,端口无需知道 NPC 的家。
 *
 * 常量与依据:
 *  - 写回上限 = ⌊3600 s / NPC_PERSIST_MIN_GAP_MS⌋ + 本小时升级次数 + 2:间隔写回 / 漂移写回彼此至少隔 MIN_GAP,
 *    升级写回不受此限(次数本身有界),+2 是起始与 flush 各一次;
 *  - 平均 tick 耗时上限 5000 μs = 8Hz 预算(125000 μs)的 4%;测的是 24 个近处 NPC + 假世界 + 内存库的合计,是上界;
 *  - 1 分钟切换上限 15 = 60 s / NPC_MIN_DWELL_MS(4 s)。
 *  - NPC_PERSIST_MIN_GAP_MS = 15000 是本内核加的(任务书只给了「漂移 ≥ 8 格」触发,没给最小间隔):
 *    赶路的 NPC 约每 3.3 秒走 8 格,没有下限则 1 小时约 1000 次写回(FND209-4 的上限会红);
 *  - NPC_WORK_LEASH = 24:成人采集 / 狩猎目标必须在家周围 24 格内。没有它 NPC 沿最近的资源漂出家园,
 *    漂到玩家 48 格之外就被降成摘要模拟,近远 LOD 的划分随之失真(FND209-13 的诊断信息曾直接指出这一点,FND209-19 钉住);
 *  - NPC_AVOID_CAP = 16:回避环必须装得下「一整簇」够不着的目标(FND209-23 用 6 个湖心资源),取 4 时 NPC 会回头去撞被挤出环外的目标;
 *  - 端口输出一律验货(FND209-21 / 29):物品叠须是安全整数且数量 > 0;目标坐标须有限、在图内、且在查询半径之内;
 *    战斗结算逐字段校验(坏字段拒收并计入 badPortOutputs,好字段照常入账);配方空输入 / 空输出 / 非法叠一律不合成(FND209-31);
 *  - 内核只调用 getNpc / listNpcs / upsertNpc / npcItems / adjustNpcItem,外加播种里的一次只读 getGenealogy
 *    (已归档的名册 id 不被重播种写活:`upsertNpc` 不看家谱表);判据里的 archiveNpc 只是测试脚手架;
 *  - 判据 FND209-20 / 22 写下时内核已具备相应行为(合成回滚、alive 守卫),它们的牙由改坏验证(M64 / M18 / M20)证明,不是靠「先红」。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-209-npc-sim.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { ItemStack, LivingWorldStore, NpcRow, NpcStage } from '../server/src/npc/livingworld_types.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { LIVING_NPC_FAR_RATE_HZ, LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import { NPC_CLASS_IDS, npcCumulativeXp, npcTotalXp } from '../server/src/npc/npc_progression.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import {
  NPC_AVOID_CAP, NPC_CHILD_HOME_RADIUS, NPC_EVENT_LOG_CAP, NPC_FLEE_LEVEL_GAP, NPC_MIN_DWELL_MS, NPC_PERSIST_INTERVAL_MS,
  NPC_LOD_RECHECK_TICKS, NPC_PERSIST_MIN_GAP_MS, NPC_STICKINESS, NPC_TICK_MS, NPC_WORK_LEASH,
  chooseBehavior, createNpcSim, fnv1a, readBrain, rosterClassOf, scoreBehaviors, seedNpcsFromDefs,
} from '../server/src/npc/npc_sim.ts';
import type {
  BehaviorScore, NpcNeeds, NpcRecipe, NpcScoreContext, NpcSim, NpcSimStats, NpcWorldPort,
} from '../server/src/npc/npc_sim.ts';

/* ═════════════════════ 假世界 ═════════════════════ */

const ROOM = 'room_t';
/** 起始 nowMs 远离 0:不让「nowMs - 常数」类的下溢 / 恒真漏过去。 */
const T0 = 1_000_000;
const TOWN = { x: 80, y: 80, r: 10 };
const COOLDOWN_MS = 90_000;
const FOOD: Readonly<Record<number, number>> = { 121: 0.35, 123: 0.2, 602: 0.6 };
/** recipeId 字典序:bread < plank。 */
const RECIPES: readonly NpcRecipe[] = [
  { recipeId: 'bread', inputs: [{ itemId: 123, count: 2 }, { itemId: 121, count: 1 }], outputs: [{ itemId: 602, count: 1 }], classId: 'ALCHEMIST' },
  { recipeId: 'plank', inputs: [{ itemId: 101, count: 2 }], outputs: [{ itemId: 301, count: 1 }], classId: 'BLACKSMITH' },
];
const KIT: readonly ItemStack[] = [{ itemId: 121, count: 3 }, { itemId: 101, count: 2 }];

interface HuntRec { mobKey: string; mobLevel: number; inTown: boolean; npcLevel: number; won: boolean }
interface WorldOpts {
  seed: number;
  size?: number;
  resources?: number;
  mobs?: number;
  townMobs?: number;
  extraMobs?: { key: string; x: number; y: number; level: number }[];
  extraRes?: { id: string; x: number; y: number; itemId: number; count: number }[];
  /** 狩猎经验的放大倍数:让 1 小时里升级事件多到溢出事件缓冲上限,「有界」判据才有牙。 */
  xpScale?: number;
  walls?: boolean;
  enclosure?: boolean;
  players?: { id: string; x: number; y: number }[];
}

function makeWorld(o: WorldOpts) {
  const size = o.size ?? 160;
  const rng = mulberry32((o.seed ^ 0x9e3779b9) >>> 0);
  const lake = (x: number, y: number): boolean => o.walls === true && x >= 30 && x < 50 && y >= 30 && y < 50;
  const wall = (x: number, y: number): boolean => o.walls === true && x === 100 && y >= 60 && y < 100 && !(y >= 78 && y < 82);
  /** 围住 (96.5, 96.5) 的一圈墙:里面有资源,外面的人永远够不着(贪心寻路必须靠 avoid 放弃它)。 */
  const ring = (x: number, y: number): boolean => o.enclosure === true && Math.max(Math.abs(x - 96), Math.abs(y - 96)) === 2;
  const blockedAt = (x: number, y: number): boolean => lake(x, y) || wall(x, y) || ring(x, y);
  const res: { id: string; x: number; y: number; itemId: number; count: number; readyAt: number }[] = [];
  const kinds = [101, 106, 121, 123];
  for (let i = 0; i < (o.resources ?? 0); i++) {
    let x = 0, y = 0;
    do { x = 5 + rng() * (size - 10); y = 5 + rng() * (size - 10); } while (blockedAt(Math.floor(x), Math.floor(y)));
    res.push({ id: `r${i}`, x, y, itemId: kinds[Math.floor(rng() * 4)]!, count: 1 + Math.floor(rng() * 2), readyAt: 0 });
  }
  if (o.enclosure === true) res.push({ id: 'r_cage', x: 96.5, y: 96.5, itemId: 106, count: 1, readyAt: 0 });
  for (const r of o.extraRes ?? []) res.push({ ...r, readyAt: 0 });
  const mobs: { key: string; x: number; y: number; level: number; deadUntil: number }[] = [];
  for (let i = 0; i < (o.mobs ?? 0); i++) {
    let x = 0, y = 0;
    do { x = 5 + rng() * (size - 10); y = 5 + rng() * (size - 10); }
    while (blockedAt(Math.floor(x), Math.floor(y)) || Math.hypot(x - TOWN.x, y - TOWN.y) <= TOWN.r + 2);
    mobs.push({ key: `m${i}`, x, y, level: 1 + Math.floor(rng() * 14), deadUntil: 0 });
  }
  for (let i = 0; i < (o.townMobs ?? 0); i++) mobs.push({ key: `tm${i}`, x: TOWN.x + 2 + i, y: TOWN.y + 1, level: 1, deadUntil: 0 });
  for (const m of o.extraMobs ?? []) mobs.push({ ...m, deadUntil: 0 });

  const w = {
    now: T0,
    /** 对「会触世界」的端口方法的调用次数(LOD 判据用)。 */
    calls: 0,
    /** 其中 players() 的调用次数:LOD 重新划分的频率判据用。 */
    playerCalls: 0,
    players: o.players ?? [{ id: 'p1', x: TOWN.x, y: TOWN.y }],
    harvestLog: new Map<number, number>(),
    dropLog: new Map<number, number>(),
    huntLog: [] as HuntRec[],
    blockedAt,
    port: null as unknown as NpcWorldPort,
  };
  const addTo = (m: Map<number, number>, id: number, n: number): void => { m.set(id, (m.get(id) ?? 0) + n); };
  w.port = {
    mapSize: () => size,
    townCenter: () => ({ x: TOWN.x, y: TOWN.y }),
    townRadius: () => TOWN.r,
    players: () => { w.calls++; w.playerCalls++; return w.players; },
    blocked: (x, y) => { w.calls++; return blockedAt(x, y); },
    nearestResource: (x, y, maxDist, exclude) => {
      w.calls++;
      let best: (typeof res)[number] | null = null;
      let bd = Infinity;
      for (const r of res) {
        if (r.readyAt > w.now || exclude?.includes(r.id) === true) continue;
        const d = Math.hypot(r.x - x, r.y - y);
        if (d <= maxDist && d < bd) { best = r; bd = d; }
      }
      return best === null ? null : { resourceId: best.id, x: best.x, y: best.y };
    },
    harvest: (id) => {
      w.calls++;
      const r = res.find((q) => q.id === id);
      if (r === undefined || r.readyAt > w.now) return null;
      r.readyAt = w.now + COOLDOWN_MS;
      addTo(w.harvestLog, r.itemId, r.count);
      return { itemId: r.itemId, count: r.count };
    },
    nearestMob: (x, y, maxDist, exclude) => {
      w.calls++;
      let best: (typeof mobs)[number] | null = null;
      let bd = Infinity;
      for (const m of mobs) {
        if (m.deadUntil > w.now || exclude?.includes(m.key) === true) continue;
        const d = Math.hypot(m.x - x, m.y - y);
        if (d <= maxDist && d < bd) { best = m; bd = d; }
      }
      return best === null ? null : { mobKey: best.key, x: best.x, y: best.y, level: best.level };
    },
    hunt: (key, npcLevel, hpRatio) => {
      w.calls++;
      const m = mobs.find((q) => q.key === key);
      if (m === undefined || m.deadUntil > w.now) return { won: false, drops: [], xp: 0, hpLossRatio: 0 };
      const p = Math.min(0.95, Math.max(0.05, 0.5 + (npcLevel - m.level) * 0.1 + (hpRatio - 0.5) * 0.2));
      const won = rng() < p;
      w.huntLog.push({ mobKey: key, mobLevel: m.level, inTown: Math.hypot(m.x - TOWN.x, m.y - TOWN.y) <= TOWN.r, npcLevel, won });
      if (!won) return { won: false, drops: [], xp: 0, hpLossRatio: 0.3 };
      m.deadUntil = w.now + 120_000;
      const drops: ItemStack[] = [{ itemId: 701, count: 1 + Math.floor(rng() * 2) }];
      if (rng() < 0.4) drops.push({ itemId: 702, count: 1 });
      for (const d of drops) addTo(w.dropLog, d.itemId, d.count);
      return { won: true, drops, xp: (20 + m.level * 5) * (o.xpScale ?? 1), hpLossRatio: 0.08 + 0.02 * Math.max(0, m.level - npcLevel + 3) };
    },
    recipes: () => { w.calls++; return RECIPES; },
    foodValue: (id) => FOOD[id] ?? 0,
  };
  return w;
}
type World = ReturnType<typeof makeWorld>;

/* ═════════════════════ 测试脚手架 ═════════════════════ */

function mkDefs(n: number, home: (i: number) => { x: number; y: number }): NpcDef[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `npc_t${String(i).padStart(2, '0')}`, name: `测试者${i}`, home: home(i), lines: ['甲', '乙', '丙'],
  }));
}

function seed(store: LivingWorldStore, defs: readonly NpcDef[], no: number): ReturnType<typeof seedNpcsFromDefs> {
  return seedNpcsFromDefs(store, defs, ROOM, mulberry32(no), () => KIT);
}

function patchRow(store: LivingWorldStore, id: string, f: (r: NpcRow) => NpcRow): void {
  const r = store.getNpc(id);
  if (r === null) throw new Error(`测试脚手架:找不到 ${id}`);
  store.upsertNpc(f(r));
}

function setBrain(store: LivingWorldStore, id: string, patch: Record<string, unknown>): void {
  patchRow(store, id, (r) => ({ ...r, state: { ...r.state, brain: { ...(r.state.brain as Record<string, unknown>), ...patch } } }));
}

function totals(store: LivingWorldStore, ids: readonly string[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const id of ids) for (const s of store.npcItems(id)) m.set(s.itemId, (m.get(s.itemId) ?? 0) + s.count);
  return m;
}

function drive(sim: NpcSim, w: World, rng: () => number, fromMs: number, ticks: number, each?: (t: number, i: number) => void): number {
  let t = fromMs;
  for (let i = 0; i < ticks; i++) {
    t += NPC_TICK_MS;
    w.now = t;
    sim.tick(t, rng);
    if (each !== undefined) each(t, i);
  }
  return t;
}

/** 对账公式:世界交付的采集 + 掉落 + 合成净产出 − 进食。合成次数与进食次数来自内核自己的账,其余来自世界的账。 */
function expectedDelta(w: World, st: NpcSimStats): Map<number, number> {
  const delivered = new Map<number, number>();
  for (const m of [w.harvestLog, w.dropLog]) for (const [id, n] of m) delivered.set(id, (delivered.get(id) ?? 0) + n);
  return deltaFrom(delivered, st);
}

/** 对账公式的核心:`delivered`(端口交出的合法物品叠)+ 合成净产出 − 进食。端口给出的非法叠不在 `delivered` 里,所以一件也不该进库存。 */
function deltaFrom(delivered: ReadonlyMap<number, number>, st: NpcSimStats): Map<number, number> {
  const d = new Map<number, number>();
  const add = (id: number, n: number): void => { d.set(id, (d.get(id) ?? 0) + n); };
  for (const [id, n] of delivered) add(id, n);
  for (const r of RECIPES) {
    const runs = st.craftRuns[r.recipeId] ?? 0;
    for (const s of r.outputs) add(s.itemId, s.count * runs);
    for (const s of r.inputs) add(s.itemId, -s.count * runs);
  }
  for (const [k, n] of Object.entries(st.eaten)) add(Number(k), -n);
  return d;
}

function assertPlainJson(v: unknown, path = '$'): void {
  if (v === null || typeof v === 'boolean') return;
  if (typeof v === 'number') { ok(Number.isFinite(v), `${path} 含 NaN / Infinity`); return; }
  if (typeof v === 'string') {
    ok(!v.includes('\u0000') && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v), `${path} 含 NUL 或孤立代理项`);
    return;
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { ok(i in v, `${path}[${i}] 是稀疏数组的洞`); assertPlainJson(v[i], `${path}[${i}]`); }
    return;
  }
  ok(typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype, `${path} 不是朴素对象(undefined / Date / Map / Set / 类实例)`);
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) assertPlainJson(x, `${path}.${k}`);
}

function assertRowValid(row: NpcRow): void {
  ok(Number.isSafeInteger(row.level) && Number.isSafeInteger(row.xp), `${row.npcId} 的 level / xp 必须是安全整数`);
  assertPlainJson(row.state, 'state');
  assertPlainJson(row.classes, 'classes');
  eq(JSON.parse(JSON.stringify(row.state)), row.state, '★ 写回的 state 过一遍 JSON 往返必须深相等');
}

/** 计数写入的存储包装:只数 upsertNpc。 */
function countingStore(inner: LivingWorldStore): { store: LivingWorldStore; upserts: Map<string, number> } {
  const upserts = new Map<string, number>();
  const store: LivingWorldStore = { ...inner, upsertNpc: (row) => { upserts.set(row.npcId, (upserts.get(row.npcId) ?? 0) + 1); inner.upsertNpc(row); } };
  return { store, upserts };
}

/** 运行期陷阱:内核若读 Date.now / Math.random,当场抛错。 */
function withTraps<T>(f: () => T): T {
  const rn = Math.random, dn = Date.now;
  Math.random = (): number => { throw new Error('内核读了 Math.random'); };
  Date.now = (): number => { throw new Error('内核读了 Date.now'); };
  try { return f(); } finally { Math.random = rn; Date.now = dn; }
}

/** 24 个 NPC:16 个住镇子附近(近处),8 个住远方(摘要模拟);前者每 3 个里有 1 个主职业剑士(有狩猎偏好)。 */
function seedTwentyFour(store: LivingWorldStore, no: number): string[] {
  const defs = mkDefs(24, (i) => (i < 16 ? { x: 70 + (i % 5) * 5, y: 70 + Math.floor(i / 5) * 5 } : { x: 135 + (i % 4) * 4, y: 135 + Math.floor((i - 16) / 4) * 4 }));
  seed(store, defs, no);
  for (const d of defs) if (Number(d.id.slice(-2)) % 3 === 0) patchRow(store, d.id, (r) => ({ ...r, classes: { ...r.classes, SWORDSMAN: 9000 } }));
  return defs.map((d) => d.id);
}

/* ═════════════════════ 纯函数:评分与滞回 ═════════════════════ */

test('FND209-1 选择:平手取行为 id 字典序(与入参顺序无关),滞回加成,全部不可用 ⇒ null', () => {
  const tie: BehaviorScore[] = [{ id: 'SOCIAL', score: 0.5 }, { id: 'GATHER', score: 0.5 }, { id: 'CRAFT', score: 0.5 }];
  eq(chooseBehavior(tie, null, 0), 'CRAFT', '★ 平手取字典序最小');
  eq(chooseBehavior([...tie].reverse(), null, 0), 'CRAFT', '★ 结果与入参顺序无关');
  const close: BehaviorScore[] = [{ id: 'GATHER', score: 0.5 }, { id: 'CRAFT', score: 0.52 }];
  eq(chooseBehavior(close, 'GATHER', 0), 'CRAFT', '无滞回:领先 0.02 就切换');
  eq(chooseBehavior(close, 'GATHER', NPC_STICKINESS), 'GATHER', '★ 滞回:领先不足 STICKINESS 不改主意');
  eq(chooseBehavior([{ id: 'GATHER', score: 0.5 }, { id: 'CRAFT', score: 0.5 + NPC_STICKINESS + 0.01 }], 'GATHER', NPC_STICKINESS), 'CRAFT', '领先超过滞回才切换');
  eq(chooseBehavior([{ id: 'GATHER', score: 0 }, { id: 'HUNT', score: 0 }], null, NPC_STICKINESS), null, '全部不可用 ⇒ null');
  eq(chooseBehavior([{ id: 'GATHER', score: 0 }, { id: 'HUNT', score: 0.1 }], 'GATHER', NPC_STICKINESS), 'HUNT', '当前行为已不可用(0 分)不享受滞回');
});

test('FND209-2 评分语义:逃跑压倒一切、孩子不狩猎不合成、疲劳压过工作、不饿不进食、全部有限非负', () => {
  const base: NpcNeeds = { hpRatio: 1, hunger: 0.2, energy: 1, wealth: 0.2, goalProgress: 0, socialNeed: 0 };
  const ctx: NpcScoreContext = { stage: 'ADULT', threatened: false, canEat: true, canGather: true, canHunt: true, canCraft: true, canSocial: true, combatBias: false };
  const sc = (n: NpcNeeds, c: NpcScoreContext, id: string): number => scoreBehaviors(n, c).find((s) => s.id === id)!.score;
  ok(sc({ ...base, hpRatio: 0.3 }, { ...ctx, threatened: true }, 'FLEE') > 5, '受威胁且血量 < 0.4 ⇒ 逃跑分压倒一切');
  eq(sc({ ...base, hpRatio: 0.4 }, { ...ctx, threatened: true }, 'FLEE'), 0, '★ 血量恰为 0.4 不逃(严格小于)');
  eq(sc(base, { ...ctx, threatened: true }, 'FLEE'), 0, '血量充足时即便受威胁也不逃');
  eq(sc(base, ctx, 'FLEE'), 0, '没受威胁不逃');
  eq(sc(base, ctx, 'EAT'), 0, '不饿不进食');
  ok(sc({ ...base, hunger: 0.5 }, ctx, 'EAT') > 0, '饿到 0.5 开始想吃');
  eq(sc({ ...base, hunger: 0.9 }, { ...ctx, canEat: false }, 'EAT'), 0, '饿了但没吃的 ⇒ 不进食');
  eq(sc(base, { ...ctx, stage: 'CHILD' }, 'HUNT'), 0, '★ 孩子不狩猎');
  eq(sc(base, { ...ctx, stage: 'CHILD' }, 'CRAFT'), 0, '孩子不合成');
  ok(sc({ ...base, energy: 0.1 }, ctx, 'REST') > sc({ ...base, energy: 0.1 }, ctx, 'GATHER'), '精力见底 ⇒ 休息压过采集');
  ok(sc({ ...base, energy: 0.1 }, ctx, 'REST') > sc({ ...base, energy: 0.1 }, { ...ctx, combatBias: true }, 'HUNT'), '精力见底 ⇒ 休息压过狩猎(含战斗偏好加成)');
  const grid = [0, 0.25, 0.5, 0.75, 1];
  for (const hp of grid) for (const hu of grid) for (const en of grid) for (const we of grid) for (const so of grid) {
    for (const c of [ctx, { ...ctx, threatened: true, stage: 'CHILD' as const }]) {
      for (const s of scoreBehaviors({ hpRatio: hp, hunger: hu, energy: en, wealth: we, goalProgress: 0.5, socialNeed: so }, c)) {
        ok(Number.isFinite(s.score) && s.score >= 0 && s.score <= 10, `${s.id} 分数越界 ${s.score}`);
      }
    }
  }
});

/* ═════════════════════ 采集闭环 ═════════════════════ */

test('FND209-3 采集闭环:走过去、经端口采集、库存精确等于端口交付、资源点被世界消耗、经验与职业经验同步入账', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({
    seed: 1,
    resources: 30,
    // 家(80,80)周围 20 格内放 6 个资源点:拴绳之内必须有活干,判据才不依赖随机撒点的疏密
    extraRes: [
      { id: 'n0', x: 86, y: 80, itemId: 101, count: 2 }, { id: 'n1', x: 74, y: 82, itemId: 121, count: 1 },
      { id: 'n2', x: 80, y: 90, itemId: 123, count: 1 }, { id: 'n3', x: 78, y: 70, itemId: 106, count: 2 },
      { id: 'n4', x: 92, y: 86, itemId: 101, count: 1 }, { id: 'n5', x: 68, y: 76, itemId: 121, count: 2 },
    ],
  });
  seed(store, mkDefs(1, () => ({ x: 80, y: 80 })), 1);
  const before = totals(store, ['npc_t00']);
  const row0 = store.getNpc('npc_t00')!;
  const sim = createNpcSim(store, w.port);
  eq(sim.load(ROOM, T0).loaded, 1);
  const t = drive(sim, w, mulberry32(5), T0, 8 * 90);
  const st = sim.stats();
  ok(st.harvests >= 3, `90 秒内至少采 3 次,实得 ${st.harvests}`);
  const after = totals(store, ['npc_t00']);
  const want = expectedDelta(w, st);
  for (const id of new Set([...before.keys(), ...after.keys(), ...want.keys()])) {
    eq((after.get(id) ?? 0) - (before.get(id) ?? 0), want.get(id) ?? 0, `物品 ${id} 的库存增量必须等于世界交付`);
  }
  ok(w.harvestLog.size > 0, '世界确实交付过采集物');
  for (const [id, n] of w.harvestLog) eq(st.harvested[id] ?? 0, n, `内核自账与世界账一致(采集 ${id})`);
  sim.flush(t);
  const row = store.getNpc('npc_t00')!;
  const dXp = npcTotalXp(row.level, row.xp) - npcTotalXp(row0.level, row0.xp);
  const dCls = Object.values(row.classes).reduce((a, b) => a + (b ?? 0), 0) - Object.values(row0.classes).reduce((a, b) => a + (b ?? 0), 0);
  ok(dXp > 0, '采集带来经验');
  eq(dXp, dCls, '★ 总经验增量 = 职业经验增量(同一笔经验记两处,不多不少)');
});

/* ═════════════════════ 1 小时守恒 + 有界 + 写回节流 ═════════════════════ */

test('FND209-4 模拟 1 小时 × 24 NPC:逐物品对账、各玩法都发生过、集合有界、写回不超上限、不读时钟与随机', () => {
  const inner = createMemoryLivingWorldStore();
  const { store, upserts } = countingStore(inner);
  const w = makeWorld({ seed: 7, resources: 220, mobs: 120, townMobs: 3, walls: true, enclosure: true, xpScale: 250 });
  const ids = seedTwentyFour(store, 7);
  const before = totals(store, ids);
  const lv0 = new Map(ids.map((id) => [id, store.getNpc(id)!.level]));
  const sim = createNpcSim(store, w.port);
  eq(sim.load(ROOM, T0).loaded, 24);
  const rng = mulberry32(11);
  let maxAvoid = 0, maxEvents = 0, maxAgents = 0, t = T0;
  withTraps(() => {
    t = drive(sim, w, rng, T0, 28_800, (_t, i) => {
      if (i % 8 === 0) {
        const z = sim.internalSizes();
        maxAvoid = Math.max(maxAvoid, z.maxAvoid); maxEvents = Math.max(maxEvents, z.events); maxAgents = Math.max(maxAgents, z.agents);
      }
    });
  });
  sim.flush(t);
  const st = sim.stats();
  const after = totals(store, ids);
  const want = expectedDelta(w, st);
  for (const id of new Set([...before.keys(), ...after.keys(), ...want.keys()])) {
    eq((after.get(id) ?? 0) - (before.get(id) ?? 0), want.get(id) ?? 0, `★ 物品 ${id}:库存增量必须 = 端口采集 + 掉落 + 合成净产出 − 进食`);
  }
  for (const [id, n] of w.harvestLog) eq(st.harvested[id] ?? 0, n, `内核自账与世界账一致(采集 ${id})`);
  for (const [id, n] of w.dropLog) eq(st.dropped[id] ?? 0, n, `内核自账与世界账一致(掉落 ${id})`);
  eq(st.hunts, w.huntLog.length, '狩猎次数与世界账一致');
  eq(st.huntWins, w.huntLog.filter((h) => h.won).length, '狩猎胜场与世界账一致');
  ok(st.harvests > 0 && st.hunts > 0 && st.huntWins > 0 && st.crafts > 0 && st.meals > 0, `★ 这次长跑里采集 / 狩猎 / 合成 / 进食都必须发生过:${JSON.stringify({ h: st.harvests, hu: st.hunts, w: st.huntWins, c: st.crafts, m: st.meals })}`);
  eq(st.badPortOutputs, 0, '干净世界里没有非法端口输出');
  ok(!w.huntLog.some((h) => h.inTown), '★ 一场都没在镇子安全区里打');
  ok(maxAgents <= LIVING_NPC_MAX_ACTIVE, `在册 NPC 不超硬帽,实得 ${maxAgents}`);
  ok(maxEvents <= NPC_EVENT_LOG_CAP, `★ 事件缓冲有界:${maxEvents} ≤ ${NPC_EVENT_LOG_CAP}`);
  ok(st.eventsEmitted > NPC_EVENT_LOG_CAP, `事件总数 ${st.eventsEmitted} 必须超过缓冲上限,「有界」这条判据才有牙 ${JSON.stringify({ h: st.harvests, fh: st.farHarvests, hu: st.hunts, w: st.huntWins, c: st.crafts, m: st.meals, p: st.persists })}`);
  ok(maxAvoid >= 1 && maxAvoid <= NPC_AVOID_CAP, `够不着的资源进过 avoid 环且有界:${maxAvoid}`);
  for (const id of ids) {
    const lvUps = store.getNpc(id)!.level - lv0.get(id)!;
    const cap = Math.floor(3_600_000 / NPC_PERSIST_MIN_GAP_MS) + lvUps + 2;
    ok((upserts.get(id) ?? 0) <= cap, `★ ${id} 1 小时写回 ${upserts.get(id)} 次,上限 ${cap}`);
    assertRowValid(store.getNpc(id)!);
  }
  const drained = sim.drainEvents();
  ok(drained.length <= NPC_EVENT_LOG_CAP, '取走的事件不超过缓冲上限');
  eq(sim.internalSizes().events, 0, 'drainEvents 之后清空');
});

/* ═════════════════════ 确定性 ═════════════════════ */

function runOnce(no: number, ticks: number): { sim: string; db: string } {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: no, resources: 120, mobs: 20, townMobs: 2, walls: true, enclosure: true });
  const ids = seedTwentyFour(store, no);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const t = withTraps(() => drive(sim, w, mulberry32(no + 100), T0, ticks));
  sim.flush(t);
  const dump = JSON.stringify(ids.map((id) => [store.getNpc(id), store.npcItems(id)]));
  return { sim: sim.stateHash(), db: fnv1a(dump).toString(16) };
}

test('FND209-5 确定性:同种子同输入 ⇒ 内存状态与落库内容的哈希都相同;不同种子不同', () => {
  const a = runOnce(21, 4000), b = runOnce(21, 4000), c = runOnce(22, 4000);
  eq(a.sim, b.sim, '★ 同种子:内存状态哈希相同');
  eq(a.db, b.db, '★ 同种子:落库内容哈希相同');
  ok(a.sim !== c.sim && a.db !== c.db, '不同种子的哈希不同(哈希不是常数)');
});

/* ═════════════════════ 滞回 ═════════════════════ */

/** 一段仿真里统计行为切换:返回切换总数,以及任意 60 秒窗口内的最大切换数。 */
function switchStats(sim: NpcSim, w: World, seedNo: number, seconds: number): { total: number; worst: number } {
  const last = new Map<string, string>();
  const times = new Map<string, number[]>();
  drive(sim, w, mulberry32(seedNo), T0, 8 * seconds, (t) => {
    for (const v of sim.agentViews()) {
      const prev = last.get(v.npcId);
      if (prev !== undefined && prev !== v.behavior) times.set(v.npcId, [...(times.get(v.npcId) ?? []), t]);
      last.set(v.npcId, v.behavior);
    }
  });
  let worst = 0, total = 0;
  for (const ts of times.values()) {
    total += ts.length;
    for (let i = 0; i < ts.length; i++) {
      let n = 0;
      for (let j = i; j < ts.length && ts[j]! < ts[i]! + 60_000; j++) n++;
      worst = Math.max(worst, n);
    }
  }
  return { total, worst };
}

/** 资源每隔一秒「消失 / 出现」:没有滞回的实现会在采集与其它行为之间来回切。 */
function flickering(w: World): NpcWorldPort {
  return { ...w.port, nearestResource: (x, y, d, ex) => (Math.floor(w.now / 1000) % 2 === 1 ? null : w.port.nearestResource(x, y, d, ex)) };
}

test('FND209-6 滞回:效用来回抖动的世界里,任意 1 分钟内行为切换 ≤ 15 次(= 60 s / 最短停留 4 s);稠密世界里切换确实频繁,判据不是空转', () => {
  // (a) 散点世界:24 个 NPC、150 个散点资源、20 只魔物
  const s1 = createMemoryLivingWorldStore();
  seedTwentyFour(s1, 4);
  const w1 = makeWorld({ seed: 4, resources: 150, mobs: 20 });
  const sim1 = createNpcSim(s1, flickering(w1));
  sim1.load(ROOM, T0);
  const a = switchStats(sim1, w1, 8, 240);
  // (b) 稠密世界:每个 NPC 脚边 30 个资源点(半径 0.8–2 格),一轮采集不到 2 秒,采集 ↔ 其它行为的切换机会很多;
  //     没有最短停留的实现在这里每 0.5 秒就换一次,远超上限(散点世界里采集太少,去掉最短停留也不会越线)
  const s2 = createMemoryLivingWorldStore();
  seedTwentyFour(s2, 5);
  const rr = mulberry32(60);
  const dense: { id: string; x: number; y: number; itemId: number; count: number }[] = [];
  for (const r of s2.listNpcs(ROOM)) {
    const b = readBrain(r.state)!;
    for (let k = 0; k < 30; k++) {
      const ang = rr() * Math.PI * 2, rad = 0.8 + rr() * 1.2;
      dense.push({ id: `d_${r.npcId}_${k}`, x: b.homeX + Math.cos(ang) * rad, y: b.homeY + Math.sin(ang) * rad, itemId: 101, count: 1 });
    }
  }
  const w2 = makeWorld({ seed: 5, extraRes: dense });
  const sim2 = createNpcSim(s2, flickering(w2));
  sim2.load(ROOM, T0);
  const b = switchStats(sim2, w2, 9, 240);
  console.log(`[WS-FND-209] 滞回:散点世界切换 ${a.total} 次(60 秒窗口最多 ${a.worst});稠密世界切换 ${b.total} 次(60 秒窗口最多 ${b.worst});上限 15`);
  ok(a.total > 0, '散点世界里行为确实切换过(否则判据空转)');
  ok(b.worst >= 5, `稠密世界确实在频繁切换(窗口最多 ${b.worst} 次),这一组才测得到最短停留`);
  ok(a.worst <= 15, `★ 散点世界任意 60 秒窗口内最多切换 ${a.worst} 次,上限 15`);
  ok(b.worst <= 15, `★ 稠密世界任意 60 秒窗口内最多切换 ${b.worst} 次,上限 15`);
  ok(NPC_MIN_DWELL_MS === 4000, '最短停留常量未被改动');
});

/* ═════════════════════ 逃跑 ═════════════════════ */

function fleeCase(gap: number, hp: number, seconds: number): { behaviors: Set<string>; endDist: number; hunts: number; sim: NpcSim } {
  const store = createMemoryLivingWorldStore();
  seed(store, mkDefs(1, () => ({ x: 110, y: 80 })), 1);
  const level = store.getNpc('npc_t00')!.level;
  setBrain(store, 'npc_t00', { hp });
  const w = makeWorld({ seed: 2, extraMobs: [{ key: 'boss', x: 113, y: 80, level: level + gap }] });
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const behaviors = new Set<string>();
  drive(sim, w, mulberry32(3), T0, 8 * seconds, () => { for (const v of sim.agentViews()) behaviors.add(v.behavior); });
  const v = sim.agentViews()[0]!;
  return { behaviors, endDist: Math.hypot(v.x - TOWN.x, v.y - TOWN.y), hunts: w.huntLog.length, sim };
}

test('FND209-7 逃跑:强敌(等级差 ≥ 5)且血量 < 0.4 ⇒ 必须逃回镇子安全半径内;差 4 / 血量恰为 0.4 / 血量充足都不逃', () => {
  const hit = fleeCase(NPC_FLEE_LEVEL_GAP, 0.39, 20);
  ok(hit.behaviors.has('FLEE'), '★ 触发了逃跑');
  ok(hit.endDist <= TOWN.r, `★ 20 秒后已在镇子安全半径内:距镇心 ${hit.endDist.toFixed(1)} ≤ ${TOWN.r}`);
  eq(hit.hunts, 0, '逃跑途中不与强敌交手');
  ok(hit.behaviors.has('REST'), '★ 逃进镇子后转入休息,而不是转身走回危险处');
  ok(!fleeCase(NPC_FLEE_LEVEL_GAP - 1, 0.39, 10).behaviors.has('FLEE'), '★ 等级差 4 不逃(差 5 才逃)');
  ok(!fleeCase(NPC_FLEE_LEVEL_GAP + 1, 0.4, 10).behaviors.has('FLEE'), '★ 血量恰为 0.4 不逃(严格小于)');
  ok(!fleeCase(NPC_FLEE_LEVEL_GAP + 3, 0.9, 10).behaviors.has('FLEE'), '血量充足不逃');
});

/* ═════════════════════ 狩猎的安全区 / 出图 / 墙 ═════════════════════ */

test('FND209-8 狩猎目标不在镇子安全区内;NPC 不出图、不踩 blocked 格', () => {
  // 只有镇内弱怪:NPC 站在镇里,最近的怪全在安全区 ⇒ 一场都不许打
  const s1 = createMemoryLivingWorldStore();
  const w1 = makeWorld({ seed: 5, townMobs: 3 });
  const d1 = mkDefs(3, (i) => ({ x: 84 + i, y: 80 }));
  seed(s1, d1, 5);
  for (const d of d1) patchRow(s1, d.id, (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const sim1 = createNpcSim(s1, w1.port);
  sim1.load(ROOM, T0);
  drive(sim1, w1, mulberry32(6), T0, 8 * 300);
  eq(w1.huntLog.length, 0, '★ 最近的怪都在镇子安全区内 ⇒ 5 分钟里一场都不打');
  // 对照:镇外有一只同级弱怪 ⇒ 会去打(证明上面不是 NPC 本来就不会狩猎)
  const s2 = createMemoryLivingWorldStore();
  const d2 = mkDefs(1, () => ({ x: 96, y: 80 }));
  seed(s2, d2, 5);
  patchRow(s2, 'npc_t00', (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const lv = s2.getNpc('npc_t00')!.level;
  const w2 = makeWorld({ seed: 5, extraMobs: [{ key: 'out', x: 101, y: 90, level: Math.max(1, lv - 2) }] });
  const sim2 = createNpcSim(s2, w2.port);
  sim2.load(ROOM, T0);
  drive(sim2, w2, mulberry32(6), T0, 8 * 300);
  ok(w2.huntLog.length > 0 && w2.huntLog.every((h) => !h.inTown), `镇外的怪被猎过,且都不在镇内(${w2.huntLog.length} 场)`);
  // 出图 / 墙:家贴着湖边,巡逻目标有一半落在湖里
  const s3 = createMemoryLivingWorldStore();
  const w3 = makeWorld({ seed: 6, resources: 60, walls: true, size: 100 });
  const d3 = mkDefs(6, (i) => ({ x: 52 + i, y: 52 }));
  seed(s3, d3, 6);
  const sim3 = createNpcSim(s3, w3.port);
  sim3.load(ROOM, T0);
  let seen = 0;
  drive(sim3, w3, mulberry32(7), T0, 8 * 300, (_t, i) => {
    if (i % 2 !== 0) return;
    for (const v of sim3.agentViews()) {
      seen++;
      ok(v.x >= 0 && v.y >= 0 && v.x <= 100 && v.y <= 100, `★ ${v.npcId} 出图了:(${v.x}, ${v.y})`);
      ok(!w3.blockedAt(Math.floor(v.x), Math.floor(v.y)), `★ ${v.npcId} 站进了 blocked 格:(${v.x}, ${v.y})`);
    }
  });
  ok(seen > 1000, '采样量足够');
});

/* ═════════════════════ 写回:合并与值域 ═════════════════════ */

test('FND209-9 写回合并:不冲掉 state.breed、保留他人往 brain 里加的键、不丢外部升级、孩子懒初始化 brain、值域合法', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 3, resources: 60, mobs: 10 });
  seed(store, mkDefs(2, (i) => ({ x: 78 + i * 2, y: 80 })), 3);
  const id = 'npc_t00';
  const breed = { bornAtMs: 12345, genes: [1, 2, 3], bed: 'bed_7' };
  patchRow(store, id, (r) => ({ ...r, state: { ...r.state, breed, foreign: { k: 'v' }, brain: { ...(r.state.brain as object), mood: 'calm' } } }));
  // 繁衍车道出生的孩子:state 里只有 breed,没有 brain
  const childRow = store.getNpc('npc_t01')!;
  store.upsertNpc({ ...childRow, stage: 'CHILD', state: { breed: { bornAtMs: 99, genes: [9], bed: 'bed_1' } } });
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  let t = drive(sim, w, mulberry32(9), T0, 8 * 130);
  const mid = store.getNpc(id)!;
  store.upsertNpc({ ...mid, level: mid.level + 1 });
  t = drive(sim, w, mulberry32(10), t, 8 * 70);
  sim.flush(t);
  const row = store.getNpc(id)!;
  eq(row.state.breed, breed, '★ state.breed 原样还在');
  eq(row.state.foreign, { k: 'v' }, '★ state 其它键原样还在');
  eq((row.state.brain as Record<string, unknown>).mood, 'calm', '他人写进 brain 的键保留');
  ok(row.level >= mid.level + 1, '★ 他车道在两次写回之间加的等级不被缓存值冲掉');
  assertRowValid(row);
  const kid = store.getNpc('npc_t01')!;
  eq(kid.state.breed, { bornAtMs: 99, genes: [9], bed: 'bed_1' }, '★ 孩子的 state.breed 在写回后原样还在');
  ok(typeof kid.state.brain === 'object' && kid.state.brain !== null, '孩子被懒初始化出 state.brain');
  eq(kid.stage, 'CHILD', '快脑不改阶段');
  assertRowValid(kid);
});

/* ═════════════════════ 归档 / 退隐:不复活、不动库存、不嵌套 atomic ═════════════════════ */

function mkRow(id: string, stage: NpcStage): NpcRow {
  return { npcId: id, roomId: ROOM, name: id, stage, level: 5, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null, state: {} };
}

test('FND209-10 已归档 / RETIRED 的 NPC 不被写回复活、库存不被动;其余 NPC 照常写回', () => {
  const inner = createMemoryLivingWorldStore();
  const { store, upserts } = countingStore(inner);
  const w = makeWorld({ seed: 8, resources: 120, mobs: 12 });
  seed(store, mkDefs(4, (i) => ({ x: 76 + i * 2, y: 80 })), 8);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  let t = drive(sim, w, mulberry32(12), T0, 8 * 20);
  // 归档 npc_t00:库存先清空(遗赠由调用方转走),再入冷归档;此刻快脑缓存里它仍然在册
  for (const s of inner.npcItems('npc_t00')) inner.adjustNpcItem('npc_t00', s.itemId, -s.count);
  const r0 = inner.getNpc('npc_t00')!;
  inner.archiveNpc({
    npcId: 'npc_t00', roomId: ROOM, name: r0.name, level: r0.level, classes: r0.classes,
    parents: [], children: [], bequest: [], archivedAt: t, epitaph: '测试',
  });
  // npc_t01 被繁衍车道标为 RETIRED:行还在,阶段变了
  patchRow(inner, 'npc_t01', (r) => ({ ...r, stage: 'RETIRED' }));
  const stock1 = JSON.stringify(inner.npcItems('npc_t01'));
  const base = new Map(upserts);
  t = drive(sim, w, mulberry32(15), t, 8 * 130); // 跨过两个 60 秒写回周期
  sim.flush(t);
  eq(inner.getNpc('npc_t00'), null, '★ 已归档的 NPC 没有被写回「复活」');
  eq(upserts.get('npc_t00') ?? 0, base.get('npc_t00') ?? 0, '★ 归档后 upsertNpc 次数不增');
  eq(inner.getNpc('npc_t01')!.stage, 'RETIRED', 'RETIRED 的行没被改回去');
  eq(upserts.get('npc_t01') ?? 0, base.get('npc_t01') ?? 0, '★ RETIRED 之后 upsertNpc 次数不增');
  eq(inner.npcItems('npc_t00'), [], '★ 已归档 NPC 的库存仍为空(世界交付的物品没有落进它的库存)');
  eq(JSON.stringify(inner.npcItems('npc_t01')), stock1, 'RETIRED NPC 的库存原封不动');
  ok((upserts.get('npc_t02') ?? 0) > (base.get('npc_t02') ?? 0), '其余 NPC 照常写回');
  eq(sim.agentViews().map((v) => v.npcId), ['npc_t02', 'npc_t03'], '两个退出者已离开模拟');
});

test('FND209-11 内核从不自己开 atomic:整段 load / tick / flush 放进外层事务里不抛 NESTED_ATOMIC', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 9, resources: 80, mobs: 10, xpScale: 50 });
  seed(store, mkDefs(6, (i) => ({ x: 74 + i * 2, y: 80 })), 9);
  const sim = createNpcSim(store, w.port);
  store.atomic(() => {
    sim.load(ROOM, T0);
    const t = drive(sim, w, mulberry32(13), T0, 8 * 130);
    sim.flush(t);
    sim.load(ROOM, t);
  });
  ok(sim.stats().persists > 0, 'atomic 里确实发生了写回(判据不是空转)');
});

/* ═════════════════════ 阶段:CHILD ═════════════════════ */

function stageRun(stage: NpcStage): { maxFromHome: number; hunts: number; got: Set<number>; mobQueries: number } {
  const store = createMemoryLivingWorldStore();
  seed(store, mkDefs(1, () => ({ x: 70, y: 70 })), 12);
  patchRow(store, 'npc_t00', (r) => ({ ...r, stage, classes: { SWORDSMAN: 9000 } }));
  const w = makeWorld({
    seed: 12,
    extraRes: [{ id: 'near', x: 74, y: 72, itemId: 101, count: 1 }, { id: 'far', x: 70, y: 90, itemId: 106, count: 1 }, { id: 'beyond', x: 70, y: 101, itemId: 123, count: 1 }],
    extraMobs: [{ key: 'weak', x: 75, y: 68, level: 1 }],
  });
  // 数这个 NPC 向世界打听过几次魔物:孩子不狩猎,连打听都不该打听(省端口调用,也是狩猎禁令的第二道防线)
  let mobQueries = 0;
  const port: NpcWorldPort = { ...w.port, nearestMob: (x, y, d, ex) => { mobQueries++; return w.port.nearestMob(x, y, d, ex); } };
  const sim = createNpcSim(store, port);
  sim.load(ROOM, T0);
  let maxFromHome = 0;
  drive(sim, w, mulberry32(14), T0, 8 * 600, () => {
    const v = sim.agentViews()[0]!;
    maxFromHome = Math.max(maxFromHome, Math.hypot(v.x - v.homeX, v.y - v.homeY));
  });
  return { maxFromHome, hunts: w.huntLog.length, got: new Set(w.harvestLog.keys()), mobQueries };
}

test('FND209-12 阶段:CHILD 只在家附近活动(≤ 12 格)、不狩猎、不远采;ADULT 作对照会狩猎也会远采', () => {
  const child = stageRun('CHILD');
  const adult = stageRun('ADULT');
  ok(child.maxFromHome <= NPC_CHILD_HOME_RADIUS + 1e-6, `★ CHILD 离家最远 ${child.maxFromHome.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(child.maxFromHome > 2, 'CHILD 确实在活动(不是原地不动)');
  eq(child.hunts, 0, '★ CHILD 不狩猎(身边就有一只一级怪)');
  eq(child.mobQueries, 0, '★ CHILD 连魔物都不打听(取目标这一层也不放行孩子)');
  ok(child.got.has(101), 'CHILD 采了家门口的资源');
  ok(!child.got.has(106), '★ CHILD 不远采(家外 19 格的资源点没动)');
  ok(adult.hunts > 0, '对照:ADULT 会狩猎');
  ok(adult.mobQueries > 0, '对照:ADULT 会向世界打听魔物');
  ok(adult.got.has(106), '对照:ADULT 会远采');
});

test('FND209-19 成人拴绳:采集 / 狩猎目标与活动范围都在家周围 NPC_WORK_LEASH 格之内,拴绳外的资源点纹丝不动', () => {
  const adult = stageRun('ADULT');
  ok(adult.got.has(106), '拴绳内(家外 20 格)的资源被采了 —— 不是单纯「哪也不去」');
  ok(!adult.got.has(123), `★ 拴绳外(家外 31 格)的资源点没被采:拴绳 ${NPC_WORK_LEASH}`);
  ok(adult.maxFromHome <= NPC_WORK_LEASH + 1, `★ 成人离家最远 ${adult.maxFromHome.toFixed(2)} ≤ 拴绳 ${NPC_WORK_LEASH}(+1 为到达容差)`);
  ok(adult.maxFromHome > 10, '成人确实走远过(不是原地不动)');
});

/* ═════════════════════ LOD:远处摘要模拟 ═════════════════════ */

function lodRun(players: { id: string; x: number; y: number }[]) {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 13, resources: 400, mobs: 30, players });
  // 家在镇子里、近处玩家站镇心:逃跑必回镇心,途中也不出 48 格近圈;家离镇心太远的 NPC 逃跑时合理地被降级,判据会失真
  const defs = mkDefs(8, (i) => ({ x: 72 + (i % 4) * 4, y: 72 + Math.floor(i / 4) * 4 }));
  seed(store, defs, 13);
  const ids = defs.map((d) => d.id);
  const before = totals(store, ids);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(13);
  let t = drive(sim, w, rng, T0, 8 * 10); // 预热 10 秒,不计入调用数
  w.calls = 0;
  /** 诊断:谁在什么状态下被降成了摘要模拟 —— 失败信息要能直接说明原因,不靠猜。 */
  const farSeen = new Map<string, string>();
  t = drive(sim, w, rng, t, 8 * 120, (_t, i) => {
    if (i % 8 !== 0) return;
    for (const v of sim.agentViews()) {
      if (v.mode === 'FAR' && !farSeen.has(v.npcId)) farSeen.set(v.npcId, `${v.behavior}@(${v.x.toFixed(0)},${v.y.toFixed(0)}) hp=${v.needs.hpRatio.toFixed(2)}`);
    }
  });
  const callsPerSec = w.calls / 120;
  sim.flush(t);
  return { callsPerSec, st: sim.stats(), w, before, after: totals(store, ids), farSeen, playerCalls: w.playerCalls };
}

test('FND209-13 LOD:远处 NPC 每模拟秒对世界端口的调用 ≤ 近处的 1/4;摘要产出同样走端口、逐物品守恒', () => {
  const near = lodRun([{ id: 'p', x: TOWN.x, y: TOWN.y }]);
  const far = lodRun([{ id: 'p', x: 10, y: 10 }]);
  ok(near.st.nearSteps > 0 && near.st.farSteps === 0, `近处 run 全是逐步模拟 ${JSON.stringify({ n: near.st.nearSteps, f: near.st.farSteps, 被降级者: [...near.farSeen] })}`);
  ok(far.st.farSteps > 0 && far.st.nearSteps === 0, `远处 run 全是摘要模拟 ${JSON.stringify({ n: far.st.nearSteps, f: far.st.farSteps })}`);
  ok(far.callsPerSec <= near.callsPerSec / 4, `★ 远处每模拟秒端口调用 ${far.callsPerSec.toFixed(2)} ≤ 近处 ${near.callsPerSec.toFixed(2)} 的 1/4`);
  ok(far.st.farHarvests > 0, '摘要模拟确实在产出');
  // lodRun:8 个 NPC × 130 秒(预热 10 秒 + 测量 120 秒 = 1040 tick)
  const farMin = 8 * 130 * LIVING_NPC_FAR_RATE_HZ * 0.9, farMax = 8 * 130 * LIVING_NPC_FAR_RATE_HZ;
  ok(far.st.farSteps >= farMin && far.st.farSteps <= farMax, `★ 摘要模拟频率 = LIVING_NPC_FAR_RATE_HZ(${LIVING_NPC_FAR_RATE_HZ} Hz):共 ${far.st.farSteps} 步,应在 [${farMin}, ${farMax}]`);
  const plMax = Math.ceil(1040 / NPC_LOD_RECHECK_TICKS) + 1;
  ok(far.playerCalls > 0 && far.playerCalls <= plMax, `★ 近远划分每秒只重算一次:players() 被问 ${far.playerCalls} 次,上限 ${plMax}`);
  eq(far.st.harvests, far.st.farHarvests, '远处 run 的采集全是摘要采集');
  ok(far.w.harvestLog.size > 0, '世界确实交付过采集物(资源点被消耗)');
  const want = expectedDelta(far.w, far.st);
  for (const id of new Set([...far.before.keys(), ...far.after.keys(), ...want.keys()])) {
    eq((far.after.get(id) ?? 0) - (far.before.get(id) ?? 0), want.get(id) ?? 0, `★ 摘要模拟下物品 ${id} 的库存增量必须等于世界交付 − 进食`);
  }
});

/* ═════════════════════ 人口硬帽 ═════════════════════ */

test('FND209-14 人口硬帽:24 个全载入;25 个只载入 npcId 字典序前 24 并报告挡下 1 个;RETIRED 不加载也不占名额;不依赖 listNpcs 的顺序', () => {
  const build = (nActive: number, nRetired: number) => {
    const inner = createMemoryLivingWorldStore();
    const ids: string[] = [];
    for (let i = 0; i < nActive; i++) {
      const id = `npc_t${String(i).padStart(2, '0')}`;
      ids.push(id);
      inner.upsertNpc(mkRow(id, i % 5 === 0 ? 'CHILD' : 'ADULT'));
    }
    // 'npc_r' 字典序在 'npc_t' 之前:不先剔除 RETIRED 就截断的实现,会让它们挤掉活跃者
    for (let i = 0; i < nRetired; i++) inner.upsertNpc(mkRow(`npc_r${i}`, 'RETIRED'));
    // 倒序返回:内核不许依赖 listNpcs 的顺序
    const store: LivingWorldStore = { ...inner, listNpcs: (room, stage) => inner.listNpcs(room, stage).reverse() };
    return { inner, store, ids };
  };
  const w = makeWorld({ seed: 14 });
  for (const [n, r] of [[23, 0], [24, 0], [24, 3], [25, 0], [25, 2], [30, 1]] as const) {
    const { inner, store, ids } = build(n, r);
    const sim = createNpcSim(store, w.port);
    const rep = sim.load(ROOM, T0);
    const want = ids.slice(0, LIVING_NPC_MAX_ACTIVE);
    const tag = `${n} 活跃 + ${r} 退隐`;
    eq(rep.loaded, want.length, `${tag}:载入数`);
    eq(rep.blocked, n - want.length, `${tag}:挡下数`);
    eq(rep.blockedIds, ids.slice(LIVING_NPC_MAX_ACTIVE), `${tag}:被挡下的是字典序靠后者`);
    eq(rep.retired, r, `${tag}:退隐者只计数`);
    eq(sim.agentViews().map((v) => v.npcId), want, `${tag}:载入的恰是字典序前 N 个`);
    ok(sim.internalSizes().agents <= LIVING_NPC_MAX_ACTIVE, `${tag}:在册数不超硬帽`);
    const outside = [...rep.blockedIds, ...Array.from({ length: r }, (_, i) => `npc_r${i}`)];
    const snap = outside.map((id) => JSON.stringify(inner.getNpc(id)));
    const t = drive(sim, w, mulberry32(14), T0, 8 * 70);
    sim.flush(t);
    outside.forEach((id, i) => eq(JSON.stringify(inner.getNpc(id)), snap[i]!, `${tag}:${id} 没进模拟,一次也没被写回`));
  }
});

/* ═════════════════════ 名册播种 ═════════════════════ */

test('FND209-15 名册播种:基础 19 位主世界居民(OVERWORLD_NPCS,不含 16 位故事新居民)落库;幂等、不覆盖既有行、出生物资只来自回调且只发一次、已归档 id 不复活、非法物资整体拒绝', () => {
  const flat = (m: Map<number, number>): [number, number][] => [...m.entries()].sort((a, b) => a[0] - b[0]);
  const kitFor = (def: NpcDef): ItemStack[] => [{ itemId: 121, count: 2 }, { itemId: 101 + (fnv1a(def.id) % 3), count: 1 }];
  let calls = 0;
  const store = createMemoryLivingWorldStore();
  const ids = OVERWORLD_NPCS.map((d) => d.id);
  const r1 = seedNpcsFromDefs(store, OVERWORLD_NPCS, ROOM, mulberry32(1), (d) => { calls++; return kitFor(d); });
  eq(r1.created, ids, '全部新建,顺序 = 名册顺序');
  eq(r1.skipped, [], '没有跳过');
  eq(calls, OVERWORLD_NPCS.length, '出生物资回调每人恰好一次');
  const want = new Map<number, number>();
  for (const d of OVERWORLD_NPCS) for (const s of kitFor(d)) want.set(s.itemId, (want.get(s.itemId) ?? 0) + s.count);
  eq(r1.issued, flat(want).map(([itemId, count]) => ({ itemId, count })), 'issued = 回调给出的合计');
  eq(flat(totals(store, ids)), flat(want), '★ 库存合计 = 回调给出的合计(内核没有自己加物品)');
  for (const d of OVERWORLD_NPCS) {
    const row = store.getNpc(d.id)!;
    const cls = rosterClassOf(d.id);
    eq(row.stage, 'ADULT', `${d.id} 初始阶段`);
    ok(row.level >= 5 && row.level <= 8, `${d.id} 初始等级 ${row.level} 在 5–8`);
    eq(Object.keys(row.classes), [cls], `${d.id} 只有一个起始职业`);
    eq(row.classes[cls], npcCumulativeXp(row.level), `${d.id} 起始职业经验 = 该等级累计经验`);
    eq([row.roomId, row.name, row.homeRoomId, row.parents], [ROOM, d.name, null, []], `${d.id} 其余字段`);
    const b = readBrain(row.state);
    ok(b !== null && b.x === d.home.x + 0.5 && b.y === d.home.y + 0.5 && b.homeX === b.x, `${d.id} 播种位置 = 名册站位 + 0.5`);
    assertRowValid(row);
  }
  ok(NPC_CLASS_IDS.includes(rosterClassOf('npc_zzz_unknown')), '名册外 id 也能确定性落到合法职业');
  eq(rosterClassOf('npc_zzz_unknown'), rosterClassOf('npc_zzz_unknown'), '名册外 id 的职业稳定');
  // 同种子同结果
  const twin = createMemoryLivingWorldStore();
  seedNpcsFromDefs(twin, OVERWORLD_NPCS, ROOM, mulberry32(1), kitFor);
  eq(JSON.stringify(twin.listNpcs(ROOM)), JSON.stringify(store.listNpcs(ROOM)), '同种子播种出的行逐字节相同');

  // 重播种:既有行(含被改成 40 级的镇长)不覆盖、不再发物资;已归档的 id 不复活
  patchRow(store, 'npc_mayor', (r) => ({ ...r, level: 40 }));
  for (const s of store.npcItems('npc_baker')) store.adjustNpcItem('npc_baker', s.itemId, -s.count);
  const rb = store.getNpc('npc_baker')!;
  store.archiveNpc({ npcId: 'npc_baker', roomId: ROOM, name: rb.name, level: rb.level, classes: rb.classes, parents: [], children: [], bequest: [], archivedAt: 5, epitaph: '测试' });
  const snap = JSON.stringify(store.listNpcs(ROOM));
  const invSnap = JSON.stringify(ids.map((id) => store.npcItems(id)));
  const callsBefore = calls;
  const r2 = seedNpcsFromDefs(store, OVERWORLD_NPCS, ROOM, mulberry32(999), () => { calls++; return [{ itemId: 999, count: 5 }]; });
  eq(r2.created, [], '★ 重播种不新建');
  eq(r2.skipped.length, OVERWORLD_NPCS.length, '全部跳过(含已归档的)');
  eq(calls, callsBefore, '★ 重播种不再调用出生物资回调');
  eq(JSON.stringify(store.listNpcs(ROOM)), snap, '★ 既有行(含 40 级的镇长)一个字节不变');
  eq(JSON.stringify(ids.map((id) => store.npcItems(id))), invSnap, '库存不变');
  eq(store.getNpc('npc_baker'), null, '★ 已归档的 id 没被重播种复活');

  // 非法出生物资:整份先校验,不留半截 NPC
  const s3 = createMemoryLivingWorldStore();
  const one = mkDefs(1, () => ({ x: 70, y: 70 }));
  let threw = false;
  try {
    seedNpcsFromDefs(s3, one, ROOM, mulberry32(2), () => [{ itemId: 121, count: 3 }, { itemId: 101, count: 0 }]);
  } catch (e) {
    threw = e instanceof RangeError;
  }
  ok(threw, '非法出生物资叠(数量 0)被拒');
  eq(s3.getNpc('npc_t00'), null, '★ 非法物资不留半截 NPC');
  eq(s3.npcItems('npc_t00'), [], '也没有发出任何一件');
  eq(seedNpcsFromDefs(s3, one, ROOM, mulberry32(2), () => [{ itemId: 121, count: 3 }]).created, ['npc_t00'], '修好物资后重跑能建成');
});

/* ═════════════════════ 写回节奏 ═════════════════════ */

test('FND209-16 写回节奏:不动的 NPC(远处)每 60 秒写回一次、不早不晚;升级当拍立即写回', () => {
  const inner = createMemoryLivingWorldStore();
  const { store, upserts } = countingStore(inner);
  const w = makeWorld({ seed: 16, players: [{ id: 'far', x: 5, y: 5 }] }); // 没有资源:远处 NPC 原地不动
  seed(store, mkDefs(1, () => ({ x: 140, y: 140 })), 16);
  const base = upserts.get('npc_t00') ?? 0;
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(16);
  const written = (): number => (upserts.get('npc_t00') ?? 0) - base;
  let t = drive(sim, w, rng, T0, Math.round((NPC_PERSIST_INTERVAL_MS - 1000) / NPC_TICK_MS));
  eq(written(), 0, '★ 60 秒之前不写回');
  t = drive(sim, w, rng, t, Math.round(2000 / NPC_TICK_MS));
  eq(written(), 1, '★ 到点写回一次');
  t = drive(sim, w, rng, t, Math.round(NPC_PERSIST_INTERVAL_MS / NPC_TICK_MS));
  eq(written(), 2, '第二个周期再写一次(不多不少)');

  // 升级当拍立即写回:近处剑士 + 一只一级怪 + 放大的经验
  const inner2 = createMemoryLivingWorldStore();
  const w2 = makeWorld({ seed: 17, extraMobs: [{ key: 'weak', x: 96, y: 80, level: 1 }], xpScale: 1000 });
  seed(inner2, mkDefs(1, () => ({ x: 90, y: 80 })), 17);
  patchRow(inner2, 'npc_t00', (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const level0 = inner2.getNpc('npc_t00')!.level;
  const sim2 = createNpcSim(inner2, w2.port);
  sim2.load(ROOM, T0);
  const rng2 = mulberry32(18);
  let t2 = T0;
  let won = false;
  for (let i = 0; i < 8 * 40 && !won; i++) {
    t2 += NPC_TICK_MS;
    w2.now = t2;
    sim2.tick(t2, rng2);
    won = sim2.stats().huntWins > 0;
  }
  ok(won, '40 秒内打赢了一场');
  ok(t2 - T0 < NPC_PERSIST_INTERVAL_MS, '这场发生在第一个写回周期之内');
  ok(inner2.getNpc('npc_t00')!.level > level0, '★ 升级当拍就写回,不等 60 秒周期');
});

/* ═════════════════════ 坏数据 ═════════════════════ */

test('FND209-18 state.brain 缺失 / 损坏 / 版本不符:懒初始化后照常运行,写回的 brain 合法', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 18, resources: 40 });
  const states: Record<string, unknown>[] = [{}, { brain: 'x' }, { brain: { v: 1, x: 'oops', y: 1 } }, { brain: { v: 2, x: 1, y: 1 } }, { brain: null }];
  states.forEach((st, i) => store.upsertNpc({ ...mkRow(`npc_b${i}`, 'ADULT'), state: st }));
  const sim = createNpcSim(store, w.port);
  eq(sim.load(ROOM, T0).loaded, states.length, '全部载入');
  const t = drive(sim, w, mulberry32(18), T0, 8 * 70);
  sim.flush(t);
  for (let i = 0; i < states.length; i++) {
    const row = store.getNpc(`npc_b${i}`)!;
    assertRowValid(row);
    ok(readBrain(row.state) !== null, `npc_b${i} 写回后的 brain 合法`);
  }
});

/* ═════════════════════ 性能报告 ═════════════════════ */

test('FND209-17 性能报告:24 个 NPC 近处模式,单 tick 平均耗时(μs)', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 31, resources: 220, mobs: 40, townMobs: 3, walls: true, enclosure: true });
  seed(store, mkDefs(24, (i) => ({ x: 66 + (i % 6) * 5, y: 66 + Math.floor(i / 6) * 5 })), 31);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(32);
  let t = drive(sim, w, rng, T0, 800); // 预热
  const N = 4000;
  const h0 = process.hrtime.bigint();
  t = drive(sim, w, rng, t, N);
  const us = Number(process.hrtime.bigint() - h0) / 1000 / N;
  sim.flush(t);
  ok(sim.agentViews().every((v) => v.mode === 'NEAR'), `24 个全在近处模式;不在近处的:${JSON.stringify(sim.agentViews().filter((v) => v.mode !== 'NEAR').map((v) => [v.npcId, v.x, v.y]))}`);
  console.log(`[WS-FND-209] 性能:24 NPC 近处模式,单 tick 平均 ${us.toFixed(1)} μs(预热 800 tick 后连续 ${N} tick;假世界 + 内存库;Node ${process.versions.node} headless,tsx 转译;8Hz 预算 125000 μs)`);
  ok(us <= 5000, `单 tick 平均 ${us.toFixed(1)} μs 超过上限 5000 μs(8Hz 预算的 4%)`);
});

/* ═════════════════════ 合成:中途失败要回滚 ═════════════════════ */

/** 只在 armed 时对指定物品、指定方向抛一次错的存储包装:模拟事务中途失败(磁盘满 / 库被锁)。 */
function faultyStore(inner: LivingWorldStore, itemId: number, sign: 1 | -1): { store: LivingWorldStore; arm: () => void; fired: () => number } {
  let armed = false;
  let fired = 0;
  const store: LivingWorldStore = {
    ...inner,
    adjustNpcItem: (npcId, id, delta) => {
      if (armed && id === itemId && Math.sign(delta) === sign) {
        armed = false;
        fired++;
        throw new Error('FAULT_INJECTED');
      }
      return inner.adjustNpcItem(npcId, id, delta);
    },
  };
  return { store, arm: () => { armed = true; }, fired: () => fired };
}

function stockOf(store: LivingWorldStore, id: string): string {
  return JSON.stringify(store.npcItems(id).map((s) => [s.itemId, s.count]));
}

interface CraftFaultCase {
  name: string;
  stock: ItemStack[];
  faultItem: number;
  sign: 1 | -1;
  after: [number, number][];
}

test('FND209-20 合成回滚:输出入库 / 第二项输入扣除中途失败 ⇒ 库存原样、不记合成、不给经验、故障原样抛出;故障排除后照常合成', () => {
  const cases: CraftFaultCase[] = [
    { name: '输出入库时失败', stock: [{ itemId: 101, count: 2 }], faultItem: 301, sign: 1, after: [[301, 1]] },
    { name: '第二项输入扣除时失败', stock: [{ itemId: 123, count: 2 }, { itemId: 121, count: 1 }], faultItem: 121, sign: -1, after: [[602, 1]] },
  ];
  for (const c of cases) {
    const inner = createMemoryLivingWorldStore();
    const f = faultyStore(inner, c.faultItem, c.sign);
    const w = makeWorld({ seed: 20 });
    seedNpcsFromDefs(f.store, mkDefs(1, () => ({ x: 80, y: 80 })), ROOM, mulberry32(20), () => c.stock);
    const row0 = inner.getNpc('npc_t00')!;
    const stock0 = stockOf(inner, 'npc_t00');
    const sim = createNpcSim(f.store, w.port);
    sim.load(ROOM, T0);
    f.arm();
    let threw = false;
    try {
      drive(sim, w, mulberry32(21), T0, 8 * 15);
    } catch (e) {
      threw = e instanceof Error && e.message === 'FAULT_INJECTED';
    }
    ok(threw, `${c.name}:存储故障必须原样抛出,不许吞错`);
    eq(f.fired(), 1, `${c.name}:故障恰好触发一次`);
    eq(stockOf(inner, 'npc_t00'), stock0, `★ ${c.name}:库存原样(已扣的输入被冲回)`);
    eq(sim.stats().crafts, 0, `${c.name}:不记合成`);
    eq(sim.stats().craftRuns, {}, `${c.name}:不记配方次数`);
    sim.flush(T0 + 20_000);
    const r1 = inner.getNpc('npc_t00')!;
    eq(npcTotalXp(r1.level, r1.xp), npcTotalXp(row0.level, row0.xp), `★ ${c.name}:没有给合成经验`);
    drive(sim, w, mulberry32(22), T0 + 20_000, 8 * 30);
    eq(sim.stats().crafts, 1, `${c.name}:故障排除后同一个 NPC 合成一次`);
    eq(stockOf(inner, 'npc_t00'), JSON.stringify(c.after), `${c.name}:库存 = 配方产出`);
  }
});

/* ═════════════════════ 端口给出非法输出 ═════════════════════ */

test('FND209-21 端口给非法输出(非法物品叠 / 非法数值 / 缺失掉落表 / 坏坐标 / 越界目标):拒收并计数,不进库存、不毒化位置、不抛错、其余守恒', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 21, resources: 80, mobs: 30 });
  const defs = mkDefs(4, (i) => ({ x: 77 + i * 2, y: 80 }));
  seed(store, defs, 21);
  for (const d of defs) patchRow(store, d.id, (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const ids = defs.map((d) => d.id);
  const before = totals(store, ids);
  /** 只记「端口交出的合法叠」:非法输出不在世界账里,对账以这本账为准。 */
  const delivered = new Map<number, number>();
  const give = (s: ItemStack): ItemStack => { delivered.set(s.itemId, (delivered.get(s.itemId) ?? 0) + s.count); return s; };
  const badStacks: ItemStack[] = [
    { itemId: 101, count: 0 }, { itemId: 101, count: -2 }, { itemId: 101, count: 1.5 },
    { itemId: Number.NaN, count: 1 }, { itemId: 101, count: Number.POSITIVE_INFINITY },
    { itemId: 2 ** 53, count: 1 }, { itemId: 101.5, count: 1 },
  ];
  const lies = [
    { resourceId: 'lie_nan', x: Number.NaN, y: 80 }, { resourceId: 'lie_far', x: 150, y: 150 }, { resourceId: 'lie_out', x: -5, y: 80 },
  ];
  let injected = 0, harvestCalls = 0, wins = 0, resCalls = 0, mobLies = 0;
  const port: NpcWorldPort = {
    ...w.port,
    nearestResource: (x, y, d, ex) => {
      if (resCalls < lies.length) { injected++; return lies[resCalls++]!; }
      return w.port.nearestResource(x, y, d, ex);
    },
    // 只对「带 exclude 的狩猎目标查询」撒谎:威胁探测与交手前复核不带 exclude,不受影响,计数才精确
    nearestMob: (x, y, d, ex) => {
      if (ex !== undefined && mobLies < 2) {
        mobLies++;
        injected++;
        return mobLies === 1 ? { mobKey: 'lie_m1', x: Number.NaN, y: 80, level: 1 } : { mobKey: 'lie_m2', x: 150, y: 150, level: 1 };
      }
      return w.port.nearestMob(x, y, d, ex);
    },
    harvest: (id) => {
      if (harvestCalls < badStacks.length) { injected++; return badStacks[harvestCalls++]!; }
      const g = w.port.harvest(id);
      return g === null ? null : give(g);
    },
    hunt: (key, lv, hp) => {
      const r = w.port.hunt(key, lv, hp);
      if (!r.won) return r;
      wins++;
      const mode = wins % 4;
      if (mode === 1) { injected += 2; return { ...r, drops: [...r.drops.map(give), { itemId: 701, count: 0 }, { itemId: 702, count: -1 }] }; }
      if (mode === 2) { injected += 2; return { ...r, drops: r.drops.map(give), hpLossRatio: Number.NaN, xp: Number.NaN }; }
      if (mode === 3) { injected += 1; return { ...r, drops: undefined as unknown as ItemStack[] }; }
      return { ...r, drops: r.drops.map(give) };
    },
  };
  const sim = createNpcSim(store, port);
  sim.load(ROOM, T0);
  let seen = 0;
  const t = drive(sim, w, mulberry32(21), T0, 8 * 600, (_t, i) => {
    if (i % 4 !== 0) return;
    for (const v of sim.agentViews()) {
      seen++;
      ok(Number.isFinite(v.x) && Number.isFinite(v.y) && v.x >= 0 && v.y >= 0 && v.x <= 160 && v.y <= 160, `★ ${v.npcId} 位置被毒化 / 出图:(${v.x}, ${v.y})`);
    }
  });
  sim.flush(t);
  const st = sim.stats();
  ok(harvestCalls === badStacks.length && resCalls === lies.length && mobLies === 2 && wins >= 4, `注入必须覆盖全部种类(否则判据空转):${JSON.stringify({ harvestCalls, resCalls, mobLies, wins })}`);
  ok(seen > 1000, '采样量足够');
  eq(st.badPortOutputs, injected, '★ 每一处非法输出恰好被拒收并计数一次');
  const after = totals(store, ids);
  const want = deltaFrom(delivered, st);
  for (const id of new Set([...before.keys(), ...after.keys(), ...want.keys()])) {
    eq((after.get(id) ?? 0) - (before.get(id) ?? 0), want.get(id) ?? 0, `★ 物品 ${id}:库存增量 = 端口交出的合法叠 + 合成净产出 − 进食(非法叠一件也没进)`);
  }
  for (const id of ids) {
    for (const s of store.npcItems(id)) ok(Number.isSafeInteger(s.itemId) && Number.isSafeInteger(s.count) && s.count > 0, `${id} 库存里出现非法叠 ${JSON.stringify(s)}`);
    assertRowValid(store.getNpc(id)!);
  }
});

/* ═════════════════════ 归档 / 退隐:所有写回路径与摘要路径 ═════════════════════ */

function archiveNow(inner: LivingWorldStore, id: string, at: number): void {
  // 契约:归档前库存必须为空(遗赠由调用方先转走)
  for (const s of inner.npcItems(id)) inner.adjustNpcItem(id, s.itemId, -s.count);
  const r = inner.getNpc(id)!;
  inner.archiveNpc({ npcId: id, roomId: ROOM, name: r.name, level: r.level, classes: r.classes, parents: [], children: [], bequest: [], archivedAt: at, epitaph: '测试' });
}

test('FND209-22 安静世界归档:周期 / flush / load 三条写回路径都不复活且次数精确;摘要采集路径不再替已归档者白耗世界资源', () => {
  // 安静世界:没有资源与魔物、玩家在远处 ⇒ NPC 全在摘要模式里等待,除写回外没有任何库存或世界动作,upsertNpc 次数可以精确数
  const inner = createMemoryLivingWorldStore();
  const { store, upserts } = countingStore(inner);
  const w = makeWorld({ seed: 22, players: [{ id: 'far', x: 5, y: 5 }] });
  seed(store, mkDefs(5, (i) => ({ x: 140 + i * 2, y: 140 })), 22);
  const ids = ['npc_t00', 'npc_t01', 'npc_t02', 'npc_t03', 'npc_t04'];
  const snap = (): number[] => ids.map((id) => upserts.get(id) ?? 0);
  const diff = (a: number[], b: number[]): number[] => a.map((v, i) => v - b[i]!);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(22);
  let t = drive(sim, w, rng, T0, 8 * 30);
  const s0 = snap();
  archiveNow(inner, 'npc_t00', t);
  t = drive(sim, w, rng, t, 8 * 40); // 跨过第 60 秒的周期写回点
  const s1 = snap();
  eq(inner.getNpc('npc_t00'), null, '★ 周期写回路径:已归档者没被写活');
  eq(diff(s1, s0), [0, 1, 1, 1, 1], '★ 周期写回:已归档者 0 次,其余各恰好 1 次');
  archiveNow(inner, 'npc_t01', t);
  sim.flush(t);
  const s2 = snap();
  eq(inner.getNpc('npc_t01'), null, '★ flush 路径:已归档者没被写活');
  eq(diff(s2, s1), [0, 0, 1, 1, 1], '★ flush:已归档者 0 次,其余各恰好 1 次');
  archiveNow(inner, 'npc_t02', t);
  const rep = sim.load(ROOM, t);
  const s3 = snap();
  eq(inner.getNpc('npc_t02'), null, '★ load 路径:已归档者没被写活');
  eq(diff(s3, s2), [0, 0, 0, 1, 1], '★ load 先写回在册者:已归档者 0 次,其余各恰好 1 次');
  eq([rep.loaded, rep.blocked, rep.retired], [2, 0, 0], '重新载入只剩两个活的');
  eq(sim.agentViews().map((v) => v.npcId), ['npc_t03', 'npc_t04'], '在册者 = 两个活的');
  const q = sim.stats();
  eq([q.harvests, q.hunts, q.crafts, q.meals], [0, 0, 0, 0], '世界确实是安静的(判据精确可数的前提)');

  // 摘要采集路径:远处 + 资源丰富 + 没有可吃的 ⇒ 归档后,世界交付的采集物必须全进存活者的库存
  const inner2 = createMemoryLivingWorldStore();
  const w2 = makeWorld({ seed: 23, resources: 300, players: [{ id: 'far', x: 5, y: 5 }] });
  const port2: NpcWorldPort = { ...w2.port, foodValue: () => 0 };
  seed(inner2, mkDefs(2, (i) => ({ x: 140 + i * 3, y: 140 })), 23);
  const sim2 = createNpcSim(inner2, port2);
  sim2.load(ROOM, T0);
  const rng2 = mulberry32(23);
  let t2 = drive(sim2, w2, rng2, T0, 8 * 61); // 刚过第一个周期写回点,下一个在 120 秒:归档后内存里的 npc_t00 还有近一分钟「以为自己活着」
  ok(sim2.stats().farHarvests > 0, '归档前确有摘要采集');
  archiveNow(inner2, 'npc_t00', t2);
  const total = (m: Map<number, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
  const invTotal = (id: string): number => inner2.npcItems(id).reduce((a, s) => a + s.count, 0);
  const w0 = total(w2.harvestLog);
  const i0 = invTotal('npc_t01');
  t2 = drive(sim2, w2, rng2, t2, 8 * 50);
  sim2.flush(t2);
  eq(inner2.npcItems('npc_t00'), [], '★ 已归档者的库存仍为空');
  ok(total(w2.harvestLog) - w0 > 0, '存活者在此期间确有采集(判据不是空转)');
  eq(total(w2.harvestLog) - w0, invTotal('npc_t01') - i0, '★ 归档后世界交付的采集物全进了存活者的库存 —— 没有白白消耗给已归档者');
});

/* ═════════════════════ 不可达资源簇 ═════════════════════ */

test('FND209-23 不可达资源簇:湖里 6 个够不着的资源比岸上的可采资源更近,NPC 逐个放弃后仍能采到岸上的 —— 回避环装得下整个簇且有界', () => {
  const lake: [number, number][] = [[46, 36], [46, 40], [46, 44], [44, 38], [44, 42], [42, 40]];
  // 玩家站在 NPC 旁边:NPC 必须留在近处模式 —— 摘要模拟(远处)不寻路,本来就「采得到」湖里的资源,那是另一回事
  const w = makeWorld({
    seed: 24,
    walls: true,
    players: [{ id: 'near', x: 56, y: 44 }],
    extraRes: [
      ...lake.map(([x, y], i) => ({ id: `lake${i}`, x: x + 0.5, y: y + 0.5, itemId: 123, count: 1 })),
      { id: 'shore', x: 53.5, y: 54.5, itemId: 106, count: 1 },
    ],
  });
  const store = createMemoryLivingWorldStore();
  seedNpcsFromDefs(store, mkDefs(1, () => ({ x: 53, y: 40 })), ROOM, mulberry32(24), () => []);
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(24);
  let t = T0;
  let maxAvoid = 0;
  for (let i = 0; i < 8 * 150 && sim.stats().harvests === 0; i++) {
    t = drive(sim, w, rng, t, 1);
    maxAvoid = Math.max(maxAvoid, sim.internalSizes().maxAvoid);
  }
  const st = sim.stats();
  ok(st.harvests >= 1, `★ 150 秒内必须采到岸上的资源:实得 ${st.harvests} 次;回避环峰值 ${maxAvoid}/${NPC_AVOID_CAP},簇大小 ${lake.length}`);
  ok(!w.harvestLog.has(123), `没有「采到」湖里够不着的资源;近处步数 ${st.nearSteps} 摘要步数 ${st.farSteps} 摘要采集 ${st.farHarvests}`);
  ok(w.harvestLog.has(106), '采到的是岸上那个');
  ok(NPC_AVOID_CAP >= lake.length && NPC_AVOID_CAP <= 32, `回避环容量 ${NPC_AVOID_CAP} 必须装得下整个簇(${lake.length})且仍是个小常数(≤ 32)`);
  ok(maxAvoid >= lake.length && maxAvoid <= NPC_AVOID_CAP, `回避环要装得下整个簇(${lake.length}),且有界(≤ ${NPC_AVOID_CAP}):峰值 ${maxAvoid}`);
});

/* ═════════════════════ 改坏验证补强:第一轮存活的缺陷,各配一条会变红的判据 ═════════════════════ */

test('FND209-24 最短停留:任意两次行为切换(目标不是逃跑)至少相隔 NPC_MIN_DWELL_MS —— 资源在脚边、每秒闪烁的世界里,没有这道闸门会一秒一换', () => {
  const store = createMemoryLivingWorldStore();
  const defs = mkDefs(8, (i) => ({ x: 70 + (i % 4) * 5, y: 72 + Math.floor(i / 4) * 6 }));
  seed(store, defs, 24);
  const rr = mulberry32(240);
  // 每个 NPC 脚边 30 个资源点(半径 0.8–2 格):一轮采集不到 2 秒,采集 ↔ 巡逻 / 合成的切换机会很多
  const extraRes: { id: string; x: number; y: number; itemId: number; count: number }[] = [];
  defs.forEach((d, i) => {
    for (let k = 0; k < 30; k++) {
      const ang = rr() * Math.PI * 2, rad = 0.8 + rr() * 1.2;
      extraRes.push({ id: `e${i}_${k}`, x: d.home.x + 0.5 + Math.cos(ang) * rad, y: d.home.y + 0.5 + Math.sin(ang) * rad, itemId: 101, count: 1 });
    }
  });
  const w = makeWorld({ seed: 24, extraRes });
  const flicker: NpcWorldPort = { ...w.port, nearestResource: (x, y, d, ex) => (Math.floor(w.now / 1000) % 2 === 1 ? null : w.port.nearestResource(x, y, d, ex)) };
  const sim = createNpcSim(store, flicker);
  sim.load(ROOM, T0);
  const cur = new Map<string, string>(sim.agentViews().map((v) => [v.npcId, v.behavior]));
  const lastSwitch = new Map<string, number>();
  let pairs = 0, minGap = Infinity;
  drive(sim, w, mulberry32(25), T0, 8 * 120, (t) => {
    for (const v of sim.agentViews()) {
      if (cur.get(v.npcId) === v.behavior) continue;
      cur.set(v.npcId, v.behavior);
      const prev = lastSwitch.get(v.npcId);
      lastSwitch.set(v.npcId, t);
      if (prev === undefined || v.behavior === 'FLEE') continue;
      pairs++;
      minGap = Math.min(minGap, t - prev);
    }
  });
  console.log(`[WS-FND-209] 最短停留:${pairs} 对相邻切换,最小间隔 ${minGap} ms(下限 ${NPC_MIN_DWELL_MS} ms)`);
  ok(pairs >= 16, `行为确实频繁切换过,判据才不是空转:${pairs} 对`);
  ok(minGap >= NPC_MIN_DWELL_MS, `★ 相邻两次切换最短相隔 ${minGap} ms,下限 ${NPC_MIN_DWELL_MS} ms`);
});

test('FND209-25 逃跑要一路逃进镇里:跑出强敌探测范围也不掉头 —— 行为序列恰为 FLEE → REST,不出现 FLEE → REST → FLEE 的折返', () => {
  const store = createMemoryLivingWorldStore();
  seed(store, mkDefs(1, () => ({ x: 110, y: 80 })), 25);
  const level = store.getNpc('npc_t00')!.level;
  setBrain(store, 'npc_t00', { hp: 0.39 });
  const w = makeWorld({ seed: 25, extraMobs: [{ key: 'boss', x: 113, y: 80, level: level + NPC_FLEE_LEVEL_GAP }] });
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const seq: string[] = [];
  drive(sim, w, mulberry32(26), T0, 8 * 20, () => {
    const b = sim.agentViews()[0]!.behavior;
    if (seq[seq.length - 1] !== b) seq.push(b);
  });
  eq(seq, ['FLEE', 'REST'], '★ 逃出探测范围后不收手回头:先 FLEE、进镇后 REST,中间没有折返');
  const v = sim.agentViews()[0]!;
  ok(Math.hypot(v.x - TOWN.x, v.y - TOWN.y) <= TOWN.r, `20 秒后在镇子安全半径内:距镇心 ${Math.hypot(v.x - TOWN.x, v.y - TOWN.y).toFixed(1)}`);
  eq(w.huntLog.length, 0, '逃跑途中不与强敌交手');
});

test('FND209-26 狩猎安全区的两道防线各自要有牙:选目标时就不挑镇内的怪(不进入 HUNT);交手前复核再拦一次「刚踏进镇子」的怪', () => {
  // (a) 世界里只有镇内的怪:剑士们也绝不进入 HUNT —— 目标一开始就不该选它(只靠交手前复核的实现会白跑一趟)
  const s1 = createMemoryLivingWorldStore();
  const w1 = makeWorld({ seed: 26, townMobs: 3 });
  const d1 = mkDefs(3, (i) => ({ x: 84 + i, y: 80 }));
  seed(s1, d1, 26);
  for (const d of d1) patchRow(s1, d.id, (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const sim1 = createNpcSim(s1, w1.port);
  sim1.load(ROOM, T0);
  const seen1 = new Set<string>();
  drive(sim1, w1, mulberry32(27), T0, 8 * 120, () => { for (const v of sim1.agentViews()) seen1.add(v.behavior); });
  ok(!seen1.has('HUNT'), `★ 世界里只有镇内的怪:没有人进入过 HUNT(见过 ${[...seen1].sort().join(',')})`);
  eq(w1.huntLog.length, 0, '一场都没打');

  // (b) 选目标时怪在镇外 (90.8, 80);NPC 走到跟前,复核时它已退进镇内 (89.9, 80) —— 复核必须拦下,不许在安全区里开打
  const s2 = createMemoryLivingWorldStore();
  seed(s2, mkDefs(1, () => ({ x: 96, y: 80 })), 26);
  patchRow(s2, 'npc_t00', (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const lv = s2.getNpc('npc_t00')!.level;
  const w2 = makeWorld({ seed: 26 });
  let hunts2 = 0;
  const wander: NpcWorldPort = {
    ...w2.port,
    nearestMob: (x, y, d, ex) => {
      // 选目标带 exclude;复核不带 exclude 且半径很小
      const recheck = ex === undefined && d < 5;
      if (!recheck && ex?.includes('wanderer') === true) return null;
      const at = recheck ? { x: 89.9, y: 80 } : { x: 90.8, y: 80 };
      return Math.hypot(at.x - x, at.y - y) <= d ? { mobKey: 'wanderer', x: at.x, y: at.y, level: Math.max(1, lv - 2) } : null;
    },
    hunt: () => { hunts2++; return { won: false, drops: [], xp: 0, hpLossRatio: 0 }; },
  };
  const sim2 = createNpcSim(s2, wander);
  sim2.load(ROOM, T0);
  const seen2 = new Set<string>();
  drive(sim2, w2, mulberry32(28), T0, 8 * 30, () => { for (const v of sim2.agentViews()) seen2.add(v.behavior); });
  ok(seen2.has('HUNT'), '确实动身去打过那只怪(判据不是空转)');
  eq(hunts2, 0, '★ 怪在复核时已踏进镇子 ⇒ 一场都不许打');
  eq(sim2.stats().hunts, 0, '内核自账也是 0 场');
});

test('FND209-27 孩子活动半径的最后一道防线:追着玩家跑时,移动层也不许把孩子带出家门 12 格', () => {
  const store = createMemoryLivingWorldStore();
  seed(store, mkDefs(1, () => ({ x: 70, y: 70 })), 27);
  patchRow(store, 'npc_t00', (r) => ({ ...r, stage: 'CHILD' }));
  // 孩子站在离家 10 格处、玩家在 11.5 格处(仍在活动半径内,所以会被选为社交目标),随后玩家向东跑远。
  // 取目标那一层只在「选目标那一刻」看玩家离家多远,追出去之后不再复查,所以只有移动层能拦住孩子;
  // 起点设在 10 格处,是因为孩子在下一次决策(最多 4 秒)丢掉目标之前只能走约 9.6 格,从家门口出发永远走不到 12 格边界
  setBrain(store, 'npc_t00', { social: 1, x: 80.5, y: 70.5 });
  const player = { id: 'runner', x: 82, y: 70.5 };
  const w = makeWorld({ seed: 27, players: [player] });
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  let maxFromHome = 0;
  const seen = new Set<string>();
  drive(sim, w, mulberry32(28), T0, 8 * 25, (_t, i) => {
    player.x = 82 + (i + 1) * (3 / 8); // 玩家每秒向东走 3 格,比孩子(2.4 格 / 秒)快:孩子追不上,只会越追越远
    const v = sim.agentViews()[0]!;
    seen.add(v.behavior);
    maxFromHome = Math.max(maxFromHome, Math.hypot(v.x - v.homeX, v.y - v.homeY));
  });
  ok(seen.has('SOCIAL'), `孩子确实去追过玩家(判据不是空转):见过 ${[...seen].sort().join(',')}`);
  ok(maxFromHome >= NPC_CHILD_HOME_RADIUS - 1, `追到了活动半径的边缘(不是原地不动):离家最远 ${maxFromHome.toFixed(2)}`);
  ok(maxFromHome <= NPC_CHILD_HOME_RADIUS + 1e-6, `★ 追到活动半径就停:离家最远 ${maxFromHome.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND209-28 回避环:幽灵资源(看得见、采不到)不断出现时环封顶于 NPC_AVOID_CAP;记录过期后会回头再试 —— 世界会变,不能永远拉黑', () => {
  // (a) 40 个幽灵资源点挤在脚边:每采一个失败就进环;环必须封顶,且确实顶到了(封顶这条判据才有牙)
  const s1 = createMemoryLivingWorldStore();
  seed(s1, mkDefs(1, () => ({ x: 80, y: 80 })), 28);
  const ghosts = Array.from({ length: 40 }, (_, k) => ({ id: `g${k}`, x: 79.3 + (k % 8) * 0.4, y: 79.7 + Math.floor(k / 8) * 0.4, itemId: 101, count: 1 }));
  const w1 = makeWorld({ seed: 28, extraRes: ghosts });
  const sim1 = createNpcSim(s1, { ...w1.port, harvest: () => null });
  sim1.load(ROOM, T0);
  let maxAvoid = 0;
  drive(sim1, w1, mulberry32(29), T0, 8 * 50, (_t, i) => { if (i % 8 === 0) maxAvoid = Math.max(maxAvoid, sim1.internalSizes().maxAvoid); });
  eq(maxAvoid, NPC_AVOID_CAP, `★ 环封顶:50 秒内失败远多于 ${NPC_AVOID_CAP} 次,峰值必须恰为容量`);
  eq(sim1.stats().harvests, 0, '幽灵资源一件也没采到');

  // (b) 唯一的资源点「暂时采不到」(世界 30 秒后才放行):冷却期内不反复打扰世界,60 秒的记录过期后回头再采并成功
  const s2 = createMemoryLivingWorldStore();
  seed(s2, mkDefs(1, () => ({ x: 80, y: 80 })), 29);
  const w2 = makeWorld({ seed: 29, extraRes: [{ id: 'solo', x: 83.5, y: 81.5, itemId: 101, count: 1 }] });
  let attempts = 0;
  const sim2 = createNpcSim(s2, { ...w2.port, harvest: (id) => { attempts++; return w2.now < T0 + 30_000 ? null : w2.port.harvest(id); } });
  sim2.load(ROOM, T0);
  const rng2 = mulberry32(30);
  const t2 = drive(sim2, w2, rng2, T0, 8 * 55);
  eq(attempts, 1, '★ 失败一次后,冷却期内不再反复打扰世界');
  eq(sim2.stats().harvests, 0, '冷却期内没采到');
  drive(sim2, w2, rng2, t2, 8 * 55);
  eq(sim2.stats().harvests, 1, '★ 记录过期后回头再采,成功');
  eq(attempts, 2, '一共只试了两次');
});

test('FND209-29 端口撒谎的边界:查询半径内却在图外的目标、坐标为 NaN 的玩家 —— 拒收并计数,NaN 玩家不被当成近处', () => {
  // (a) 地图角落的 NPC:越界目标离它只有 3 格,「半径内」的检查救不了它,只有「图内」的检查能拦
  const s1 = createMemoryLivingWorldStore();
  seed(s1, mkDefs(1, () => ({ x: 1, y: 1 })), 31);
  patchRow(s1, 'npc_t00', (r) => ({ ...r, classes: { SWORDSMAN: 9000 } }));
  const w1 = makeWorld({ seed: 31, players: [{ id: 'p', x: 5, y: 5 }] });
  let resCalls = 0, mobCalls = 0;
  const port1: NpcWorldPort = {
    ...w1.port,
    nearestResource: (x, y, d, ex) => (resCalls++ === 0 ? { resourceId: 'edge_r', x: -1.5, y: 1.5 } : w1.port.nearestResource(x, y, d, ex)),
    nearestMob: (x, y, d, ex) => (ex !== undefined && mobCalls++ === 0 ? { mobKey: 'edge_m', x: 1.5, y: -2, level: 1 } : w1.port.nearestMob(x, y, d, ex)),
  };
  const sim1 = createNpcSim(s1, port1);
  sim1.load(ROOM, T0);
  drive(sim1, w1, mulberry32(32), T0, 8 * 30, () => {
    const v = sim1.agentViews()[0]!;
    ok(Number.isFinite(v.x) && Number.isFinite(v.y) && v.x >= 0 && v.y >= 0 && v.x <= 160 && v.y <= 160, `位置出图 / 被毒化:(${v.x}, ${v.y})`);
  });
  ok(resCalls > 0 && mobCalls > 0, '两类查询都发生过(谎言注入覆盖了)');
  eq(sim1.stats().badPortOutputs, 2, '★ 两处越界目标各被拒收并计数一次');

  // (b) 唯一的「玩家」坐标是 NaN:NaN 比较恒假,不过滤就会被当成「就在身边」而保持逐步模拟
  const s2 = createMemoryLivingWorldStore();
  seed(s2, mkDefs(2, (i) => ({ x: 80 + i * 2, y: 80 })), 31);
  const w2 = makeWorld({ seed: 31, players: [{ id: 'ghost', x: Number.NaN, y: 80 }] });
  const sim2 = createNpcSim(s2, w2.port);
  sim2.load(ROOM, T0);
  drive(sim2, w2, mulberry32(33), T0, 8 * 3);
  ok(sim2.agentViews().every((v) => v.mode === 'FAR'), '★ 坐标为 NaN 的玩家不算「附近有玩家」:NPC 降到摘要模拟');
  ok(sim2.stats().badPortOutputs > 0, '坏玩家坐标被计数');
});

/* ═════════════════════ 写回的列所有权:快脑只动自己的东西 ═════════════════════ */

test('FND209-30 写回只动自己的东西:他车道在两次写回之间改的名字 / 职业 / 阶段不被缓存值冲掉,性格 / 双亲 / 归属房间原样', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 30, resources: 60, mobs: 10 });
  seed(store, mkDefs(2, (i) => ({ x: 78 + i * 2, y: 80 })), 30);
  const adult = 'npc_t00', kid = 'npc_t01';
  patchRow(store, adult, (r) => ({ ...r, traits: ['慷慨', '精明'], parents: ['npc_p1', 'npc_p2'], homeRoomId: 'room_home' }));
  patchRow(store, kid, (r) => ({ ...r, stage: 'CHILD' }));
  const sim = createNpcSim(store, w.port);
  sim.load(ROOM, T0);
  const rng = mulberry32(30);
  let t = drive(sim, w, rng, T0, 8 * 70); // 第一次周期写回(第 60 秒)已发生
  const p1 = sim.stats().persists;
  ok(p1 >= 2, `两个 NPC 都已写回过:${p1} 次`);
  // 两次写回之间:他车道给成人改名、加一个快脑从不记经验的职业(MAGE),并把孩子长成大人
  patchRow(store, adult, (r) => ({ ...r, name: '改名后的成人', classes: { ...r.classes, MAGE: 777 } }));
  patchRow(store, kid, (r) => ({ ...r, stage: 'ADULT' }));
  t = drive(sim, w, rng, t, 8 * 70); // 第二次周期写回(第 120 秒)
  sim.flush(t);
  ok(sim.stats().persists >= p1 + 2, '第二轮写回确实发生了(判据不是空转)');
  const a = store.getNpc(adult)!, k = store.getNpc(kid)!;
  eq(a.name, '改名后的成人', '★ 他车道改的名字不被缓存值冲掉');
  eq(a.classes.MAGE, 777, '★ 他车道加的职业不被缓存值冲掉(快脑只叠加自己的经验增量)');
  eq([a.roomId, a.traits, a.parents, a.homeRoomId], [ROOM, ['慷慨', '精明'], ['npc_p1', 'npc_p2'], 'room_home'], '★ 房间 / 性格 / 双亲 / 归属房间原样');
  eq(k.stage, 'ADULT', '★ 他车道把孩子长成大人,写回不把阶段改回去');
  assertRowValid(a);
  assertRowValid(k);
});

/* ═════════════════════ 配方验货 ═════════════════════ */

test('FND209-31 配方验货:空输入 / 空输出 / 非法叠的配方一律不合成(凭空造物的配方表不能让物品凭空出现);重复 id 的输入按合计判断够不够料', () => {
  const store = createMemoryLivingWorldStore();
  const w = makeWorld({ seed: 31 });
  seedNpcsFromDefs(store, mkDefs(1, () => ({ x: 80, y: 80 })), ROOM, mulberry32(31), () => [{ itemId: 101, count: 1 }]);
  // recipeId 字典序 a < b < c < d < e:凡是被放行的坏配方都会先于 e_dup 被挑中
  const table: NpcRecipe[] = [
    { recipeId: 'a_magic', inputs: [], outputs: [{ itemId: 301, count: 1 }] },
    { recipeId: 'b_nothing', inputs: [{ itemId: 101, count: 1 }], outputs: [] },
    { recipeId: 'c_zero', inputs: [{ itemId: 101, count: 0 }], outputs: [{ itemId: 301, count: 1 }] },
    { recipeId: 'd_badout', inputs: [{ itemId: 101, count: 1 }], outputs: [{ itemId: 301, count: -1 }] },
    { recipeId: 'e_dup', inputs: [{ itemId: 101, count: 1 }, { itemId: 101, count: 1 }], outputs: [{ itemId: 602, count: 1 }] },
  ];
  const sim = createNpcSim(store, { ...w.port, recipes: () => table });
  sim.load(ROOM, T0);
  const rng = mulberry32(32);
  let t = drive(sim, w, rng, T0, 8 * 20);
  eq(sim.stats().crafts, 0, '★ 空输入 / 空输出 / 非法叠 / 料不够的配方,20 秒里一次都没合成');
  eq(stockOf(store, 'npc_t00'), JSON.stringify([[101, 1]]), '★ 库存原样:没有凭空出现的成品,也没有白白扣掉的输入');
  store.adjustNpcItem('npc_t00', 101, 1); // 凑够合计 2 件:重复 id 的配方此刻才够料
  t = drive(sim, w, rng, t, 8 * 40);
  eq(sim.stats().craftRuns, { e_dup: 1 }, '★ 合计 2 件才够料的配方,凑够后合成恰好一次');
  eq(stockOf(store, 'npc_t00'), JSON.stringify([[602, 1]]), '库存 = 配方产出,两件输入都扣掉了');
  sim.flush(t);
});

/* ═════════════════════ 移动层的硬约束:不进 blocked 格、不斜穿被堵的角、不出图 ═════════════════════ */

type XY = { x: number; y: number };

/**
 * 让一个孤独(social = 1)的成人 NPC 去追一个站着不动的「玩家」,逐 tick 采样它的位置。
 * 为什么用社交追逐:世界里没有资源 / 魔物 / 配方 / 食物,社交是它唯一想做的事,移动完全由追逐方向决定;
 * 采集 / 狩猎的目标选择(回避环、拴绳、端口验货)不会替移动层挡住越界,
 * 所以这里测到的就是 `canEnter` 自己的三道闸(blocked 格 / 斜穿被堵的角 / 出图),缺任何一道都会被抓到。
 */
function chase(from: XY, player: XY, blocked: (x: number, y: number) => boolean, seconds: number): XY[] {
  const store = createMemoryLivingWorldStore();
  seedNpcsFromDefs(store, mkDefs(1, () => ({ x: Math.floor(from.x), y: Math.floor(from.y) })), ROOM, mulberry32(40), () => []);
  setBrain(store, 'npc_t00', { x: from.x, y: from.y, social: 1 });
  const w = makeWorld({ seed: 40, players: [{ id: 'p', x: player.x, y: player.y }] });
  const sim = createNpcSim(store, { ...w.port, blocked });
  sim.load(ROOM, T0);
  const trail: XY[] = [];
  drive(sim, w, mulberry32(41), T0, 8 * seconds, () => {
    const v = sim.agentViews()[0]!;
    trail.push({ x: v.x, y: v.y });
  });
  return trail;
}

test('FND209-32 移动层的硬约束:追着「隔直墙 / 隔斜墙 / 站在图外」的玩家跑,也不踩进 blocked 格、不斜穿两个被堵的角、不出图', () => {
  const firstBad = (t: readonly XY[], bad: (p: XY) => boolean): string => {
    const i = t.findIndex(bad);
    return i < 0 ? '无' : `第 ${i} 个采样 (${t[i]!.x.toFixed(2)}, ${t[i]!.y.toFixed(2)})`;
  };
  const lo = (t: readonly XY[], f: (p: XY) => number): number => Math.min(...t.map(f));
  const hi = (t: readonly XY[], f: (p: XY) => number): number => Math.max(...t.map(f));

  // (a) 贯穿全图的直墙(x = 60 整列),玩家在墙那一头:NPC 只能贴着墙滑,不能踩进墙格、更不能到墙那边
  const a = chase({ x: 56.5, y: 80.5 }, { x: 66.5, y: 80.5 }, (x) => x === 60, 30);
  ok(hi(a, (p) => p.x) >= 59, `追逐确实发生了:NPC 走到了墙根,最远 x = ${hi(a, (p) => p.x).toFixed(2)}`);
  ok(hi(a, (p) => p.x) < 60, `★ 直墙:NPC 没有踩进墙格、也没到墙那边:${firstBad(a, (p) => p.x >= 60)}`);

  // (b) 贯穿全图的斜墙(x == y 的整条对角线,格与格只在角上相接):NPC 在 x > y 一侧,玩家在另一侧;
  //     朝玩家直走正好撞上相接的角 —— 不许斜着挤过去,也不许踩进墙格(墙格上 floor(x) == floor(y))
  const onNpcSide = (p: XY): boolean => Math.floor(p.x) > Math.floor(p.y);
  const b = chase({ x: 60.5, y: 55.5 }, { x: 55.5, y: 60.5 }, (x, y) => x === y, 30);
  const bMoved = Math.hypot(b[b.length - 1]!.x - 60.5, b[b.length - 1]!.y - 55.5);
  ok(bMoved >= 2.5, `追逐确实发生了:NPC 朝斜墙走了 ${bMoved.toFixed(2)} 格`);
  ok(firstBad(b, (p) => !onNpcSide(p)) === '无', `★ 斜墙:NPC 没有斜着挤过两格相接的角、也没踩进墙格:${firstBad(b, (p) => !onNpcSide(p))}`);

  // (c) 玩家站在图外(端口给的坐标不一定可信):NPC 追到图边就停,不许跟出去
  const SIZE = 160;
  const west = chase({ x: 2.5, y: 80.5 }, { x: -12.5, y: 80.5 }, () => false, 20);
  const corner = chase({ x: SIZE - 2.5, y: SIZE - 2.5 }, { x: SIZE + 10.5, y: SIZE + 10.5 }, () => false, 20);
  const outside = (p: XY): boolean => p.x < 0.5 || p.y < 0.5 || p.x > SIZE - 0.5 || p.y > SIZE - 0.5;
  ok(lo(west, (p) => p.x) <= 1 && hi(corner, (p) => p.x) >= SIZE - 1, '追逐确实发生了:两个 NPC 都走到了图边');
  ok(firstBad(west, outside) === '无', `★ 西边:NPC 没有跟着玩家出图:${firstBad(west, outside)}`);
  ok(firstBad(corner, outside) === '无', `★ 东南角:NPC 没有跟着玩家出图:${firstBad(corner, outside)}`);
  console.log(
    `[WS-FND-209] 移动层:直墙 x ∈ [${lo(a, (p) => p.x).toFixed(2)}, ${hi(a, (p) => p.x).toFixed(2)}] y ∈ [${lo(a, (p) => p.y).toFixed(1)}, ${hi(a, (p) => p.y).toFixed(1)}];` +
      `斜墙 位移 ${bMoved.toFixed(2)} 格;西边 x ≥ ${lo(west, (p) => p.x).toFixed(2)};东南角 x ≤ ${hi(corner, (p) => p.x).toFixed(2)}`,
  );
});

report('WS-FND-209');
