/**
 * WS-FND-274 · 营地内容缺口(G9):每个陆地区都有三层营地,樱花层 0 白天不是空营地。
 *
 * ## 修前(`c75c8cf`,探针 `campsg9_probe.mts` 实测)
 * 57 处营地 / 满员 195 只,逐区 [层 0, 层 1, 层 2]:
 *   草甸 [7,4,1]  河谷 [5,1,1]  樱花 [3,2,0]  竹林 [4,2,2]  溶洞 [2,1,2]
 *   绿洲 [3,4,1]  甜点 [3,1,1]  云海 [3,0,0]  遗迹 [3,1,0]
 * 层 0 / 1 / 2 合计 [33,16,8]:33×3 + 16×4 + 8×4 = 195。
 * 缺口:樱花 / 云海 / 遗迹没有层 2 巢穴,云海连层 1 都没有;樱花层 0 住的是夜行狸猫(白天补不上名额 ⇒ 白天空营地)。
 * 三个区在几何上都放得下层 2(可达格里离安全点最远:樱花 105.2、云海 93.5、遗迹 93.6,都 ≥ 80),
 * 缺的只是落点:候选圆心被别区别层的营地占了间距,云海层 2 在整张图上只剩一个合格圆心 (455,175)。
 *
 * ## 修后(`planCamps` 两步摆法:先保底后补满,见 `camps.ts`)
 *   草甸 [5,6,1]  河谷 [5,1,1]  樱花 [3,2,1]  竹林 [4,2,2]  溶洞 [2,1,2]
 *   绿洲 [4,1,1]  甜点 [3,1,1]  云海 [2,1,1]  遗迹 [2,1,1]
 * 层 0 / 1 / 2 合计 [30,16,11]:30 + 16 + 11 = 57 处(总数没变);
 * 满员 = 30×3 + 16×4 + 11×4 = 90 + 64 + 44 = 198 只(195 → 198:层 0 少 3 处 ×3,层 2 多 3 处 ×4,净 +3)。
 * 草甸 / 绿洲的层 0、层 1 数目对调是保底先占位的副作用:层只由距离定,它们的落点被保底营地挪开后落进了另一条距离带。
 * 各区营地总数(修前 → 修后):草甸 12 → 12、河谷 7 → 7、樱花 5 → 6、竹林 8 → 8、溶洞 5 → 5、
 *   绿洲 8 → 6、甜点 5 → 5、云海 3 → 4、遗迹 4 → 4(合计 57 → 57)。绿洲少了 2 处:保底在步长 1 的格子上摆的层 2 / 层 1 营地
 *   与步长 3 网格上的补满位冲突(间距 38),补满在网格里找不到够远的位置,于是不硬凑(修前绿洲 8 处是网格抽签摆满的)。
 *   这是已知的取舍,不是缺陷:总数与满员数以本表为准,逐区逐层钉在 FND274-1。
 *
 * ## 为什么还有「合成小图」判据(FND274-11)
 * 圆心「出生点走得到 / 不在路上」「落脚格要出生点走得到」这三条约束,在真实主世界上**没有任何一个候选触发**
 * (改坏验证里把它们删掉,整份规划逐项相同),真图上的判据钉不住。所以造一张只有一个候选圆心的 300×300 平地,
 * 逐条构造「只违反这一条」的反例,证明规划器真的守着它们。
 *
 * 运行:`node tests/WS-FND-274-camps-tier2.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import {
  REGION_DEFS, REGION_SEA, SPAWN_POINT, WORLD_CENTER, overworld, overworldCell, walkableFrom, type Overworld,
} from '../shared/world/overworld.ts';
import { BaseFluid, Elevation, packTile } from '../shared/types/tile.ts';
import { isDeepWater, isSolidObj } from '../shared/world/passable.ts';
import {
  CAMP_AREA_PER, CAMP_FREE_MIN, CAMP_LEASH, CAMP_MAX_PER_REGION, CAMP_MIN_GAP, CAMP_MIN_SITE_DIST,
  CAMP_MIN_TOWN_DIST, CAMP_RADIUS, CAMP_TIER1_MIN_DIST, CAMP_TIER2_MIN_DIST,
  campRoster, campSafePoints, campTierOf, planCamps, type MobCamp,
} from '../server/src/mobs/camps.ts';
import { TOWN_SAFE_RADIUS, isNocturnal, spawnableMobs } from '../server/src/mobs/spawner.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';

const ow = overworld();
const camps = planCamps(ow);
const N = ow.size;
const reach = walkableFrom(ow, SPAWN_POINT.x, SPAWN_POINT.y);
const safe = campSafePoints(ow);

/** 营地圆心(整数格)离最近安全点的距离(营地坐标带 +0.5,按整数格量才与规划器同口径)。 */
function dsOf(c: MobCamp): number {
  return Math.min(...safe.map((p) => Math.hypot(Math.floor(c.x) - p.x, Math.floor(c.y) - p.y)));
}

/** 逐区逐层营地数 [区域 id, 层 0, 层 1, 层 2],顺序同 `REGION_DEFS`(镇与灯塔岛不摆营地,不在表里)。 */
const EXPECT: readonly (readonly [string, number, number, number])[] = [
  ['meadow', 5, 6, 1],
  ['valley', 5, 1, 1],
  ['sakura', 3, 2, 1],
  ['bamboo', 4, 2, 2],
  ['cavern', 2, 1, 2],
  ['oasis', 4, 1, 1],
  ['dessert', 3, 1, 1],
  ['skysea', 2, 1, 1],
  ['ruins', 2, 1, 1],
];
/** 每层名单的总只数:层 0 = 3;层 1 = 2+2;层 2 = 1+1+2(`CAMP_COMPOSITION`)。 */
const ROSTER_SIZE: readonly [number, number, number] = [3, 4, 4];

const landIds = REGION_DEFS.filter((d) => d.id !== 'town' && d.id !== 'islet').map((d) => d.id);

function tierCount(region: string, tier: number): number {
  return camps.filter((c) => c.region === region && c.tier === tier).length;
}

/* ═════════════════════ 规划(纯函数,读主世界地图)═════════════════════ */

test('FND274-1 每个陆地区每一层都有营地,逐区逐层数目与推导一致', () => {
  eq(EXPECT.map((r) => r[0]), landIds, '表里的区域 = 世界里的陆地区域(顺序同 REGION_DEFS)');
  const got = EXPECT.map(([id]) => [id, tierCount(id, 0), tierCount(id, 1), tierCount(id, 2)]);
  eq(got, EXPECT.map((r) => [...r]), '逐区逐层营地数(修前草甸 [7,4,1] / 樱花 [3,2,0] / 绿洲 [3,4,1] / 云海 [3,0,0] / 遗迹 [3,1,0])');
  const empty: string[] = [];
  for (const id of landIds) {
    for (const t of [0, 1, 2]) if (tierCount(id, t) === 0) empty.push(`${id} 层 ${t}`);
  }
  eq(empty, [], '★ 没有哪个区缺哪一层');
  for (const id of ['town', 'islet']) eq(camps.filter((c) => c.region === id).length, 0, `${id} 不摆营地`);
});

test('FND274-2 层 2 离安全点 ≥ 80、层 1 在 [56,80)、层 0 < 56;阈值本身没有被调低来凑数', () => {
  eq([CAMP_TIER1_MIN_DIST, CAMP_TIER2_MIN_DIST], [56, 80], '★ 层阈值是 56 / 80(G9 的「低于 80」就是按它说的,不许靠调低阈值消缺口)');
  const bad: string[] = [];
  for (const c of camps) {
    const ds = dsOf(c);
    if (c.tier === 2 && !(ds >= CAMP_TIER2_MIN_DIST)) bad.push(`${c.id} 是层 2 却只离安全点 ${ds.toFixed(1)}`);
    if (c.tier === 1 && !(ds >= CAMP_TIER1_MIN_DIST && ds < CAMP_TIER2_MIN_DIST)) bad.push(`${c.id} 是层 1 却离安全点 ${ds.toFixed(1)}`);
    if (c.tier === 0 && !(ds < CAMP_TIER1_MIN_DIST)) bad.push(`${c.id} 是层 0 却离安全点 ${ds.toFixed(1)}`);
  }
  eq(bad, [], '每处营地的层与它离安全点的距离对得上');
  /* 分界点两侧:恰好等于阈值算高一层(`>=`),差一点点算低一层。 */
  eq([campTierOf(CAMP_TIER2_MIN_DIST), campTierOf(CAMP_TIER2_MIN_DIST - 1e-9)], [2, 1], '★ 80 整算层 2,79.999… 算层 1');
  eq([campTierOf(CAMP_TIER1_MIN_DIST), campTierOf(CAMP_TIER1_MIN_DIST - 1e-9)], [1, 0], '★ 56 整算层 1,55.999… 算层 0');
});

test('FND274-3 几何放得下:三个缺层的区,可达格里离安全点最远的格都 ≥ 80(所以「每区三层」是合理要求,不是硬凑)', () => {
  const far = new Map<string, { ds: number; at: string }>();
  for (let i = 0; i < N * N; i += 1) {
    if (reach[i] !== 1) continue;
    const id = REGION_DEFS[ow.region[i]!]?.id;
    if (id === undefined || !landIds.includes(id)) continue;
    const x = i % N;
    const y = (i - x) / N;
    const ds = Math.min(...safe.map((p) => Math.hypot(x - p.x, y - p.y)));
    const cur = far.get(id);
    if (cur === undefined || ds > cur.ds) far.set(id, { ds, at: `(${x},${y})` });
  }
  const short = landIds.filter((id) => !((far.get(id)?.ds ?? 0) >= CAMP_TIER2_MIN_DIST)).map((id) => `${id}:${far.get(id)?.ds.toFixed(1)}`);
  eq(short, [], '★ 每个陆地区都有离安全点 ≥ 80 的可达格(哪个区不满足,就该在汇报里写实测距离、给那个区破例,而不是硬凑)');
  /* 实测读数钉住:樱花 105.2、云海 93.5、遗迹 93.6(取整到 0.1)。 */
  eq(
    ['sakura', 'skysea', 'ruins'].map((id) => Number(far.get(id)!.ds.toFixed(1))),
    [105.2, 93.5, 93.6],
    '三个缺层区的最远距离读数',
  );
});

test('FND274-4 樱花层 0 白天也有怪:层 0 名单只含昼行物种,樱花层 0 营地的名单 = 竹林剑客傀儡 ×3', () => {
  ok(spawnableMobs('SAKURA').some((m) => m.id === 'mob_tanuki' && isNocturnal(m.id)), '前置:樱花的狸猫是夜行怪(白天补不上名额)');
  eq(campRoster('SAKURA', 0), [{ mobId: 'mob_samurai_bamboo', count: 3 }], '★ 樱花层 0 = 竹林剑客傀儡 ×3(修前 = 狸猫 ×3)');
  /* 层 1 / 2 不过滤:夜行怪照旧按物种排名、天黑才补(既有规则 WS-FND-153)。 */
  eq(campRoster('SAKURA', 1), [{ mobId: 'mob_tanuki', count: 2 }, { mobId: 'mob_samurai_bamboo', count: 2 }], '樱花层 1 不变');
  eq(campRoster('SAKURA', 2), [{ mobId: 'mob_tanuki', count: 1 }, { mobId: 'mob_samurai_bamboo', count: 3 }], '樱花层 2 不变');
  const sakura0 = camps.filter((c) => c.biome === 'SAKURA' && c.tier === 0);
  eq(sakura0.length, 7, '樱花群系(樱花区 3 + 竹林区 4)共 7 处层 0 营地');
  const dark: string[] = [];
  for (const c of camps.filter((x) => x.tier === 0)) {
    for (const r of c.roster) if (isNocturnal(r.mobId)) dark.push(`${c.id} 住着夜行怪 ${r.mobId}`);
  }
  eq(dark, [], '★ 全部层 0 营地(不只樱花)都不住夜行怪:白天不会是空营地');
});

test('FND274-5 落点:圆心与落脚格可走、不在水里 / 树里 / 路上 / 镇子安全区里,落脚格占圆盘 ≥ CAMP_FREE_MIN', () => {
  const bad: string[] = [];
  for (const c of camps) {
    const cx = Math.floor(c.x);
    const cy = Math.floor(c.y);
    const ri = REGION_DEFS.findIndex((d) => d.id === c.region);
    const mid = overworldCell(ow, cx, cy);
    if (mid === null || mid.obj !== 0 || ow.road[cy * N + cx] !== 0 || reach[cy * N + cx] !== 1) {
      bad.push(`${c.id} 圆心不是出生点走得到的空地`);
      continue;
    }
    let disc = 0;
    for (let dy = -CAMP_RADIUS; dy <= CAMP_RADIUS; dy += 1) {
      for (let dx = -CAMP_RADIUS; dx <= CAMP_RADIUS; dx += 1) {
        if (dx * dx + dy * dy > CAMP_RADIUS * CAMP_RADIUS) continue;
        disc += 1;
        const cell = overworldCell(ow, cx + dx, cy + dy);
        const i = (cy + dy) * N + (cx + dx);
        if (cell === null || ow.region[i] !== ri || isDeepWater(cell)) bad.push(`${c.id} 的圆盘跨区或含深水 (${cx + dx},${cy + dy})`);
      }
    }
    if (c.cells.length < disc * CAMP_FREE_MIN) bad.push(`${c.id} 落脚格 ${c.cells.length} < 圆盘 ${disc} × ${CAMP_FREE_MIN}`);
    if (new Set(c.cells.map(([x, y]) => `${x},${y}`)).size !== c.cells.length) bad.push(`${c.id} 落脚格有重复`);
    for (const [x, y] of c.cells) {
      const cell = overworldCell(ow, x, y);
      const i = y * N + x;
      if (cell === null || reach[i] !== 1 || cell.obj !== 0 || ow.road[i] !== 0 || isDeepWater(cell) || cell.elev !== mid.elev
        || ow.region[i] !== ri || Math.hypot(x - cx, y - cy) > c.radius) {
        bad.push(`${c.id} 的落脚格 (${x},${y}) 不合格(够不着 / 树里 / 路上 / 水里 / 不同高 / 出了本区或圈)`);
        break;
      }
      if (Math.hypot(x - WORLD_CENTER, y - WORLD_CENTER) <= TOWN_SAFE_RADIUS) {
        bad.push(`${c.id} 的落脚格 (${x},${y}) 落在镇子 ${TOWN_SAFE_RADIUS} 格安全区里`);
        break;
      }
    }
    if (Math.hypot(cx - WORLD_CENTER, cy - WORLD_CENTER) - c.leash <= TOWN_SAFE_RADIUS) bad.push(`${c.id} 的拴绳够得着镇子安全区`);
  }
  eq(bad, [], '全部营地落点合格');
});

test('FND274-6 间距:营地两两 ≥ CAMP_MIN_GAP(跨区、跨层),离镇心 ≥ CAMP_MIN_TOWN_DIST,离任何场地 ≥ CAMP_MIN_SITE_DIST', () => {
  const bad: string[] = [];
  let minGap = Infinity;
  for (let i = 0; i < camps.length; i += 1) {
    const a = camps[i]!;
    const ax = Math.floor(a.x);
    const ay = Math.floor(a.y);
    if (Math.hypot(ax - WORLD_CENTER, ay - WORLD_CENTER) < CAMP_MIN_TOWN_DIST) bad.push(`${a.id} 离镇心太近`);
    for (const s of ow.sites) if (Math.hypot(ax - s.x, ay - s.y) < CAMP_MIN_SITE_DIST) bad.push(`${a.id} 离场地 ${s.id} 太近`);
    for (let j = i + 1; j < camps.length; j += 1) {
      const b = camps[j]!;
      const d = Math.hypot(ax - Math.floor(b.x), ay - Math.floor(b.y));
      minGap = Math.min(minGap, d);
      if (d < CAMP_MIN_GAP) bad.push(`${a.id} 与 ${b.id} 只隔 ${d.toFixed(1)}`);
    }
  }
  eq(bad, [], '间距合规');
  ok(minGap >= CAMP_MIN_GAP, `最近的一对营地隔 ${minGap.toFixed(1)} ≥ ${CAMP_MIN_GAP}`);
});

test('FND274-7 规划确定性:同一张图两次(换对象、不吃缓存)规划逐项相等,缓存按对象命中', () => {
  /* `planCamps` 按 `ow` 对象缓存;展开出的新对象读的是同一批数组,但缓存键不同 ⇒ 真的重算一遍。 */
  const again = planCamps({ ...ow });
  const third = planCamps({ ...ow });
  ok(again !== camps && third !== again, '前置:换了对象就不是缓存命中(真的重算了)');
  eq(again, camps, '★ 第二次规划 = 第一次(含圆心、名单、落脚格,逐项)');
  eq(third, again, '★ 第三次规划 = 第二次');
  ok(planCamps(ow) === camps, '同一个对象再要一次 ⇒ 命中缓存');
});

test('FND274-8 总数 / 满员数与推导一致:57 处 / 198 只;每处名单只数 = 层对应的只数;逐区不超过按面积摊的名额', () => {
  eq(camps.length, 57, '营地总数 = 30 + 16 + 11(层 0 / 1 / 2);修前 33 + 16 + 8,同为 57');
  const byTier = [0, 1, 2].map((t) => camps.filter((c) => c.tier === t).length);
  eq(byTier, [30, 16, 11], '层 0 / 1 / 2 的营地数');
  const full = camps.reduce((a, c) => a + c.roster.reduce((b, r) => b + r.count, 0), 0);
  eq(full, 30 * 3 + 16 * 4 + 11 * 4, '★ 满员只数 = 30×3 + 16×4 + 11×4 = 198(修前 33×3 + 16×4 + 8×4 = 195)');
  eq(full, 198, '满员 198 只');
  const bad: string[] = [];
  for (const c of camps) {
    const size = c.roster.reduce((b, r) => b + r.count, 0);
    if (size !== ROSTER_SIZE[c.tier]) bad.push(`${c.id}(层 ${c.tier})名单 ${size} 只,应为 ${ROSTER_SIZE[c.tier]}`);
    eq(c.roster, campRoster(c.biome, c.tier), `${c.id} 名单 = 该群系该层的名单`);
    eq(c.leash, CAMP_LEASH[c.tier], `${c.id} 拴绳 = 该层拴绳`);
  }
  eq(bad, [], '每处名单只数与层对应');
  /* 编号:每区 1..n,按位置(自上而下、自左而右)。 */
  for (const id of landIds) {
    const mine = camps.filter((c) => c.region === id);
    eq(mine.map((c) => c.id), mine.map((_, i) => `camp_${id}_${i + 1}`), `${id} 的编号连续`);
    const keys = mine.map((c) => c.y * 10000 + c.x);
    eq(keys, keys.slice().sort((a, b) => a - b), `${id} 的编号按位置排`);
  }
  /* 名额上限:每区摊到 round(可达格 / CAMP_AREA_PER) 处(夹在 2..CAMP_MAX_PER_REGION);各区这个数都 ≥ 保底的 3 处,
     所以保底不会让某区超过它的名额。实得低于名额的区,是候选圆心被间距 / 落脚格挡光了(不硬凑)。 */
  const reachCells = new Map<string, number>();
  for (let i = 0; i < N * N; i += 1) {
    if (reach[i] !== 1) continue;
    const id = REGION_DEFS[ow.region[i]!]?.id;
    if (id !== undefined) reachCells.set(id, (reachCells.get(id) ?? 0) + 1);
  }
  for (const id of landIds) {
    const want = Math.min(CAMP_MAX_PER_REGION, Math.max(2, Math.round((reachCells.get(id) ?? 0) / CAMP_AREA_PER)));
    ok(want >= 3, `${id} 的名额 ${want} ≥ 保底的 3 处`);
    ok(camps.filter((c) => c.region === id).length <= want, `${id} 实得 ${camps.filter((c) => c.region === id).length} ≤ 名额 ${want}`);
  }
});

/* ═════════════════════ 进模拟层:樱花层 0 白天真的刷得出怪 ═════════════════════ */

function tickSlow(sim: WorldSim, n: number): void {
  for (let i = 0; i < n * FAST_PER_SLOW; i += 1) sim.tick();
}

/** 把一处营地放进整张主世界大小的合成世界(镇心挪到角落,免得镇子安全区罩住营地),玩家站在营地西边 25 格。 */
function campSim(camp: MobCamp): WorldSim {
  const sim = new WorldSim({ sizeCells: N, townCenter: { x: 10, y: 10 }, camps: [camp], seed: 7, rng: mulberry32(7) });
  sim.addPlayer('p1', camp.x - 25, camp.y);
  return sim;
}

test('FND274-9 ★ 白天(世界钟 06:00 起步)樱花层 0 营地刷满 3 只竹林剑客傀儡;修前的狸猫名单白天一只都补不上', () => {
  const camp = camps.find((c) => c.biome === 'SAKURA' && c.tier === 0)!;
  const sim = campSim(camp);
  ok(!sim.isNightNow(), '前置:现在是白天');
  tickSlow(sim, 6);
  const w = sim.listWildlife();
  eq(w.map((m) => m.mobId), ['mob_samurai_bamboo', 'mob_samurai_bamboo', 'mob_samurai_bamboo'], '★ 白天刷满 3 只昼行怪');
  for (const m of w) ok(Math.hypot(m.x - camp.x, m.y - camp.y) <= camp.radius + 1, `在营地圈里(${m.x.toFixed(1)},${m.y.toFixed(1)})`);

  const old = campSim({ ...camp, roster: [{ mobId: 'mob_tanuki', count: 3 }] });
  tickSlow(old, 6);
  eq(old.listWildlife().length, 0, '★ 对照:修前的名单(狸猫 ×3)白天是空营地');
});

/* ═════════════════════ 布局与常量钉(改坏验证里「输出变了、判据没钉」的几处)═════════════════════ */

/**
 * 11 处层 2 巢穴的圆心(整数格),逐个钉死:这是 `planCamps` 在 `overworld()` 这张确定的图上的输出。
 * 云海 (455,175) 是整张图上云海层 2 **唯一**合格的圆心:保底排队排错,它的间距会被绿洲的层 2 营地占掉(改坏验证 A06)。
 * 樱花 (316,74):删掉樱花的层 2 保底后,补满位恰好也能摆出一处层 2(层数目不变),只是落点不同(改坏验证 A04 首轮存活),
 * 所以不能只数层,要钉落点。世界生成器改了、图变了 ⇒ 这张表要按探针重新量一遍,不许改成区间。
 */
const TIER2_AT: readonly string[] = [
  'camp_meadow_3@318,196', 'camp_valley_5@66,300', 'camp_sakura_1@316,74', 'camp_bamboo_1@123,72',
  'camp_bamboo_6@65,157', 'camp_cavern_4@126,438', 'camp_cavern_5@164,456', 'camp_oasis_3@453,213',
  'camp_dessert_4@213,445', 'camp_skysea_4@455,175', 'camp_ruins_1@442,328',
];

test('FND274-10 布局与常量钉:11 处层 2 圆心逐个钉死;圆心在格心(+0.5)且是自己的落脚格;各层拴绳 [12,16,20]', () => {
  const at = camps.filter((c) => c.tier === 2).map((c) => `${c.id}@${Math.floor(c.x)},${Math.floor(c.y)}`);
  eq(at, TIER2_AT, '★ 层 2 巢穴的落点逐个对得上');
  const off = camps.filter((c) => c.x % 1 !== 0.5 || c.y % 1 !== 0.5).map((c) => c.id);
  eq(off, [], '★ 圆心都在格心(整数格 + 0.5):怪的家不在格线上');
  const homeless = camps
    .filter((c) => !c.cells.some(([x, y]) => x === Math.floor(c.x) && y === Math.floor(c.y)))
    .map((c) => c.id);
  eq(homeless, [], '圆心那一格本身就是落脚格(家是空地)');
  /* 拴绳是各层的「追多远」:字面量独立写在这里,不读被测模块(读它就成了拿被测值验被测值)。 */
  eq([...CAMP_LEASH], [12, 16, 20], '★ 各层拴绳 12 / 16 / 20');
});

/* ═════════════════════ 合成小图:真图上没有任何候选触发的几条约束 ═════════════════════ */

/**
 * 真实主世界上,「圆心出生点走得到」「圆心不在路上」「落脚格要出生点走得到」「灯塔岛 / 镇不摆」这几条
 * 没有任何一个候选圆心会碰到(改坏验证里把它们删掉,整份规划逐项相同),真图上的判据钉不住。
 * 所以造一张 300×300 的合成小图:全是深水,只有一块 13×13 的陆块(半径 6 的圆刚好装下 ⇒ 整张图只有
 * 陆块正中一个合格圆心),外加一条从出生点通到陆块的走廊(标成「镇」区,不摆营地)。逐条构造「只违反这一条」的反例,
 * 对照组(干净陆块)恰好摆出 1 处。
 */
const A_SIZE = 300;
const A_CX = 186;
const A_CY = 258;
const LAND_T = packTile({ elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, wire: 0, obj: 0, meta: 0 });
const SEA_T = packTile({ elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0, wire: 0, obj: 0, meta: 0 });
const WALL_T = packTile({ elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, wire: 0, obj: 351, meta: 0 });

interface ArenaEdit {
  wall: (x: number, y: number) => void;
  road: (x: number, y: number) => void;
}

/** 合成小图;`regionId` = 陆块的区域;`edit` 在陆块上加墙 / 路。 */
function arena(regionId: string, edit?: (e: ArenaEdit) => void): Overworld {
  const n = A_SIZE;
  const tiles = new Uint32Array(n * n).fill(SEA_T);
  const region = new Uint8Array(n * n).fill(REGION_SEA);
  const road = new Uint8Array(n * n);
  const ri = REGION_DEFS.findIndex((d) => d.id === regionId);
  const rt = REGION_DEFS.findIndex((d) => d.id === 'town');
  ok(ri >= 0 && rt >= 0, `前置:区域 ${regionId} / town 存在`);
  for (let y = A_CY - CAMP_RADIUS; y <= A_CY + CAMP_RADIUS; y += 1) {
    for (let x = A_CX - CAMP_RADIUS; x <= A_CX + CAMP_RADIUS; x += 1) {
      tiles[y * n + x] = LAND_T;
      region[y * n + x] = ri;
    }
  }
  /* 走廊:陆块东沿外一格 → 出生点,贴着出生点那一行(陆块的行范围里有这一行,所以走廊与陆块相接)。 */
  for (let x = A_CX + CAMP_RADIUS + 1; x <= SPAWN_POINT.x; x += 1) {
    tiles[SPAWN_POINT.y * n + x] = LAND_T;
    region[SPAWN_POINT.y * n + x] = rt;
  }
  edit?.({
    wall: (x, y) => { tiles[y * n + x] = WALL_T; },
    road: (x, y) => { road[y * n + x] = 1; },
  });
  /* 其余字段(统计等)沿用主世界的;规划器只读 size / tiles / region / road / sites。 */
  return { ...ow, size: n, tiles, region, road, sites: [] };
}

test('FND274-11 合成小图对照:干净陆块恰好摆出 1 处营地;陆块标成镇 / 灯塔岛 ⇒ 一处都不摆', () => {
  ok(isSolidObj(351), '前置:墙(351)是实心物件');
  const clean = planCamps(arena('meadow'));
  eq(clean.length, 1, '★ 整张图只有陆块正中一个合格圆心 ⇒ 恰好 1 处');
  const c = clean[0]!;
  eq(
    [c.id, c.region, c.x, c.y, c.tier, c.cells.length],
    ['camp_meadow_1', 'meadow', A_CX + 0.5, A_CY + 0.5, 1, 113],
    '落点在陆块正中、离镇心 70 格(层 1)、半径 6 的圆盘 113 格全是落脚格',
  );
  eq(planCamps(arena('islet')).length, 0, '★ 灯塔岛(islet)不摆营地');
  eq(planCamps(arena('town')).length, 0, '★ 镇(town)不摆营地');
});

test('FND274-12 圆心压在路上 ⇒ 不摆(圆里其余格全合格也不行:怪回家回到路面上)', () => {
  const o = arena('meadow', (e) => e.road(A_CX, A_CY));
  eq(planCamps(o).length, 0, '★ 圆心在路上 ⇒ 0 处(对照组同一块陆块摆出 1 处)');
});

test('FND274-13 圆心出生点走不到 ⇒ 不摆:圆心被四面的墙围死,圆里其余格都走得到也不行', () => {
  const o = arena('meadow', (e) => {
    e.wall(A_CX - 1, A_CY);
    e.wall(A_CX + 1, A_CY);
    e.wall(A_CX, A_CY - 1);
    e.wall(A_CX, A_CY + 1);
  });
  const r = walkableFrom(o, SPAWN_POINT.x, SPAWN_POINT.y);
  eq(r[A_CY * A_SIZE + A_CX], 0, '前置:圆心那一格出生点走不到');
  eq(r[(A_CY + 3) * A_SIZE + A_CX], 1, '前置:陆块里别的格走得到');
  eq(planCamps(o).length, 0, '★ 圆心走不到 ⇒ 0 处(家在出生点够不着的地方,怪回家回不去)');
});

test('FND274-14 落脚格要出生点走得到:圆里封死的一块不算落脚格;占比 ≥ 0.7 才摆(63/113 不摆,85/113 摆)', () => {
  /** 在圆心西侧第 `k` 列(x = A_CX - k)砌一堵贯穿陆块的墙:墙西边是封死的一块(北 / 南 / 西都是深水)。 */
  const sealed = (k: number): Overworld => arena('meadow', (e) => {
    for (let y = A_CY - CAMP_RADIUS; y <= A_CY + CAMP_RADIUS; y += 1) e.wall(A_CX - k, y);
  });
  const near = sealed(1);
  const rn = walkableFrom(near, SPAWN_POINT.x, SPAWN_POINT.y);
  eq([rn[A_CY * A_SIZE + A_CX], rn[A_CY * A_SIZE + A_CX - 4]], [1, 0], '前置:圆心走得到、墙西边的封闭块走不到');
  /* 墙在 dx = -1:圆里 dx ≥ 0 的 63 格走得到,墙 11 格,封闭块 39 格 ⇒ 走得到的落脚格 63 < 113×0.7 = 79.1 ⇒ 不摆;
     若把封闭块也算落脚格,就是 102 ≥ 79.1 ⇒ 会摆出一处「一半怪刷在够不着的格子里」的营地。 */
  eq(planCamps(near).length, 0, '★ 63/113 < 0.7 ⇒ 不摆');
  /* 墙在 dx = -3:墙 11 格,封闭块 dx = -4..-6 共 17 格 ⇒ 走得到的落脚格 113 - 28 = 85 ≥ 79.1 ⇒ 摆,且落脚格不含封闭块。 */
  const far = planCamps(sealed(3));
  eq(far.length, 1, '★ 85/113 ≥ 0.7 ⇒ 摆出 1 处');
  eq(far[0]!.cells.length, 85, '落脚格 = 走得到的 85 格(封闭块的 17 格与墙的 11 格都不算)');
  ok(far[0]!.cells.every(([x]) => x >= A_CX - 2), '落脚格全在墙东边');
});

report('WS-FND-274');
