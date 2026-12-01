/**
 * WS-FND-232 · 居民采集端口接线:镇里的居民真的去砍树 / 采集,物品进居民库存。
 *
 * 守的是「玩家屏幕上多了什么」与「物品守恒」:
 *   1 目标选择(纯函数 `npc/harvest_scan.ts`):最近优先、返回格心、距离不超过查询半径
 *   2 候选过滤:只采原生且可采的自然资源;稀有物(主世界总量 ≤100 的 11 种)与要镐 / 铲才能采的不采;
 *     站不到旁边的格不采;`exclude` 里的格不采;新手保护半径内的格不采
 *   3 预订表:两位居民不得挑中同一格;放弃(exclude)/ 采完 / 超时 / 走远都会释放
 *   4 出货:以世界「采成了」(`ok`)为唯一凭据,物品 id 取世界实际取走的那件,件数 1;
 *     采不成 ⇒ null,同一格不会被采两次,乱写的资源点 id 不会动世界
 *   5 接线:内核端口(`npc_live.ts`)接上之后,居民库存里出现采到的物品,世界里对应格的物件少了;
 *     没给采集口的世界仍是「居民什么也不采」
 *   6 真世界(`WorldSim.npcLiveWorld`):居民采集不发主线事件、不落地面掉落物、不碰玩家背包;
 *     采完入再生队列 1 条、到期长回来;玩家自己放的方块不会被居民采走
 *   7 主世界端到端:挂着活居民推进若干秒,居民库存出现原木类物品、世界里少掉同样多的物件;
 *     采出总量 = 居民库存增量 = 世界少掉的物件数(+ 已长回的);保护半径是「让每位居民池非空的最大值」
 *
 * ## 期望值从哪来
 * - 「可采 id」「不可采 id」是手写字面量(来自内容表 §3.1 与玩家采集的工具门槛表 `net/actions/gather.ts`);
 *   工具门槛与稀有物两张清单另与**另一端源码**对账(`GATHER_TOOL_RULES`、主世界逐格数出来的总量),
 *   清单漂了会红,而不是跟着被测实现一起漂;
 * - 距离、帧数、到期点都是手算:再生 20 秒 × 32 Hz = 640 帧;预订时长 30 秒 = 30000 毫秒;
 * - 守恒判据的两端(库存、世界)各自独立读,不读被测模块的内部账。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-232-resident-harvest.test.ts`
 */
import { test, ok, eq, report, mulberry32 } from '../shared/testing/harness.ts';
import {
  createHarvestScanner, HARVEST_KEEPOUT_RADIUS, HARVEST_RARE_IDS, HARVEST_TOOL_GATED_IDS, type HarvestRead,
} from '../server/src/npc/harvest_scan.ts';
import { GATHER_TOOL_RULES } from '../server/src/net/actions/gather.ts';
import { createNpcLive, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import { RESIDENT_RECIPES } from '../server/src/npc/resident_economy.ts';
import { assemble } from '../server/src/index.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { NPCS, setActiveNpcs, type NpcDef } from '../server/src/npc/defs.ts';
import { SPAWN_POINT, overworld, overworldCell } from '../shared/world/overworld.ts';

/* ═══════════════════════ 0. 夹具(全是手写常量)═══════════════════════ */

const SIZE = 96;

/** 站不上去的自然物(树 / 岩石 / 矿脉):手写,与 `shared/world/passable.ts#SOLID_NATURAL` 同一批。 */
const SOLID: ReadonlySet<number> = new Set([
  101, 102, 103, 104, 105, 106, 109, 110, 111, 112, 113, 114, 115, 116, 120, 122, 125, 128,
]);

/**
 * 居民能采的 id(字面量):§3.1 自然资源 101..130 去掉
 *   稀有物 109 110 111 113 114 115 117 120 127 128 130(主世界总量 ≤100),
 *   要镐 / 铲才能采的 107 112 116(109..115 已在稀有物里)。
 * 树(101..105)要斧,但居民就是来砍树的 ⇒ 不排除(见汇报里的「待拍板」)。
 */
const CAN: readonly number[] = [101, 102, 103, 104, 105, 106, 108, 118, 119, 121, 122, 123, 124, 125, 126, 129];

interface Fake {
  read: HarvestRead;
  cells: Map<string, number>;
  /** 世界的 `harvestCell` 被调用过的格(间谍:证明「不该问世界的时候没问」)。 */
  shipped: string[];
  /** 世界拒绝采走的格(有物件但 `ok:false`)。 */
  refuse: Set<string>;
}

function mkFake(
  entries: readonly (readonly [number, number, number])[],
  walls: readonly (readonly [number, number])[] = [],
): Fake {
  const cells = new Map<string, number>();
  for (const [x, y, o] of entries) cells.set(`${x},${y}`, o);
  const wallSet = new Set(walls.map(([x, y]) => `${x},${y}`));
  const shipped: string[] = [];
  const refuse = new Set<string>();
  const read: HarvestRead = {
    mapSize: () => SIZE,
    townCenter: () => ({ x: 48.5, y: 48.5 }),
    blocked: (x, y) =>
      x < 0 || y < 0 || x >= SIZE || y >= SIZE || wallSet.has(`${x},${y}`) || SOLID.has(cells.get(`${x},${y}`) ?? 0),
    resourceAt: (x, y) => cells.get(`${x},${y}`) ?? 0,
    harvestCell: (x, y) => {
      const k = `${x},${y}`;
      shipped.push(k);
      if (refuse.has(k)) return { ok: false };
      const o = cells.get(k);
      if (o === undefined) return { ok: false };
      cells.delete(k);
      return { ok: true, objId: o };
    },
  };
  return { read, cells, shipped, refuse };
}

/** 关掉新手保护的扫描器(保护半径另有专门判据)。 */
const scan0 = (f: Fake) => createHarvestScanner(f.read, { keepoutRadius: 0 });

/* ═══════════════════════ 1. 目标选择 ═══════════════════════ */

test('FND232-1 最近优先:返回格心坐标;距离含边界、超出不含;平手取 (y, x) 小者,与登记顺序无关', () => {
  const f = mkFake([[10, 10, 101], [14, 10, 101]]);
  eq(scan0(f).nearest('A', 10.5, 13.5, 24, [], 0), { resourceId: '10,10', x: 10.5, y: 10.5 }, '最近的是 (10,10),返回格心');

  /* 边界:只有 (10,10) 一格,查询点离它的格心恰好 3.0 */
  const g = mkFake([[10, 10, 101]]);
  eq(scan0(g).nearest('A', 13.5, 10.5, 3, [], 0)?.resourceId, '10,10', '距离恰好等于 maxDist ⇒ 含');
  eq(scan0(g).nearest('A', 13.5, 10.5, 2.999, [], 0), null, '差一点点 ⇒ 不含');

  /* 平手:(10,10) 与 (12,10) 到 (11.5,10.5) 的距离都是 1;顺序反过来登记结果一样 */
  const t1 = scan0(mkFake([[10, 10, 101], [12, 10, 101]])).nearest('A', 11.5, 10.5, 24, [], 0);
  const t2 = scan0(mkFake([[12, 10, 101], [10, 10, 101]])).nearest('A', 11.5, 10.5, 24, [], 0);
  eq(t1?.resourceId, '10,10', '平手取 x 小者');
  eq(t2, t1, '登记顺序不影响结果');
  const t3 = scan0(mkFake([[10, 12, 101], [10, 10, 101]])).nearest('A', 10.5, 11.5, 24, [], 0);
  eq(t3?.resourceId, '10,10', '平手先比 y');
});

/* ═══════════════════════ 2. 候选过滤 ═══════════════════════ */

test('FND232-2 候选 id:0..800 逐个试,恰好 CAN 里的 16 种可采(稀有物 / 要镐铲 / 非自然物件 / 建造物 / 空格一律不采)', () => {
  const got: number[] = [];
  for (let id = 0; id <= 800; id += 1) {
    const f = mkFake([[20, 20, id]]);
    if (scan0(f).nearest('A', 20.5, 22.5, 24, [], 0) !== null) got.push(id);
  }
  eq(got, [...CAN], '可采 id 集合');
});

test('FND232-3 两张清单与另一端源码对账:「要工具」= 玩家采集门槛表里除斧以外的资源;树(斧)不在其中', () => {
  const gated = GATHER_TOOL_RULES.filter((r) => r.label !== '斧').flatMap((r) => [...r.resources]).sort((a, b) => a - b);
  eq([...HARVEST_TOOL_GATED_IDS].sort((a, b) => a - b), gated, '要镐 / 铲才能采的资源与 gather.ts 的门槛表一致');
  const axe = GATHER_TOOL_RULES.find((r) => r.label === '斧');
  ok(axe !== undefined && axe.resources.length > 0, '前提:门槛表里有「斧」一类');
  ok(axe!.resources.every((id) => CAN.includes(id)), '斧的资源(树)居民照采:否则无树可砍');
  eq([...HARVEST_RARE_IDS].sort((a, b) => a - b), [109, 110, 111, 113, 114, 115, 117, 120, 127, 128, 130], '稀有物 11 种');
});

test('FND232-4 可达性:四邻都站不住的格不采(树 / 草都一样);一邻可站就采;图角、图边按「图外 = 站不住」算', () => {
  const around = (x: number, y: number): [number, number][] => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
  /* 树:四邻全是墙 */
  eq(scan0(mkFake([[20, 20, 101]], around(20, 20))).nearest('A', 20.5, 22.5, 24, [], 0), null, '被围死的树不采');
  /* 草(自己站得住,但四邻全堵 ⇒ 孤岛,走不进去) */
  eq(scan0(mkFake([[20, 20, 118]], around(20, 20))).nearest('A', 20.5, 22.5, 24, [], 0), null, '被围死的草不采');
  /* 留一个口 */
  for (let open = 0; open < 4; open += 1) {
    const walls = around(20, 20).filter((_, i) => i !== open);
    eq(scan0(mkFake([[20, 20, 101]], walls)).nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20', `留第 ${open} 个口就能采`);
  }
  /* 图角:(0,0) 的两个邻居在图外,另两个在图内 */
  eq(scan0(mkFake([[0, 0, 101]])).nearest('A', 2.5, 2.5, 24, [], 0)?.resourceId, '0,0', '图角的树可采');
  eq(scan0(mkFake([[0, 0, 101]], [[1, 0], [0, 1]])).nearest('A', 2.5, 2.5, 24, [], 0), null, '图角的树若图内两邻也堵 ⇒ 不采');
});

test('FND232-5 exclude:里面的格一概跳过,次近的补上;全排除 ⇒ null', () => {
  const f = mkFake([[10, 10, 101], [12, 10, 101], [20, 10, 101]]);
  const s = scan0(f);
  eq(s.nearest('A', 10.5, 12.5, 24, ['10,10'], 0)?.resourceId, '12,10', '近的被排除 ⇒ 次近');
  const s2 = scan0(f);
  eq(s2.nearest('A', 10.5, 12.5, 24, ['10,10', '12,10', '20,10'], 0), null, '全排除 ⇒ null');
});

test('FND232-6 新手保护:距「镇心」小于半径的格不采,恰好等于半径的采;默认半径 29(量测依据见 FND232-17)', () => {
  eq(HARVEST_KEEPOUT_RADIUS, 29, '默认保护半径');
  /* 镇心 (48.5, 48.5);格 (77,48) 的格心 (77.5, 48.5) 离镇心恰好 29;(76,48) 是 28 */
  const f = mkFake([[77, 48, 101], [76, 48, 101]]);
  const s = createHarvestScanner(f.read);
  eq(s.nearest('A', 77.5, 52.5, 24, [], 0)?.resourceId, '77,48', '恰好 29 ⇒ 可采');
  eq(s.nearest('B', 76.5, 52.5, 24, [], 0), null, '28 ⇒ 受保护;且 (77,48) 已被 A 预订');
  const s2 = createHarvestScanner(f.read);
  eq(s2.nearest('A', 76.5, 52.5, 24, ['77,48'], 0), null, '(76,48) 在保护圈内,不管问的人站哪');
  /* 显式半径覆盖默认值 */
  const s3 = createHarvestScanner(f.read, { keepoutRadius: 30 });
  eq(s3.nearest('A', 77.5, 52.5, 24, [], 0), null, '半径 30 ⇒ (77,48) 也受保护');
  const s4 = createHarvestScanner(f.read, { keepoutRadius: 28 });
  eq(s4.nearest('A', 76.5, 52.5, 24, [], 0)?.resourceId, '76,48', '半径 28 ⇒ (76,48) 恰在边界上,可采');
});

/* ═══════════════════════ 3. 预订表 ═══════════════════════ */

test('FND232-7 预订:两位居民不挑同一格;只有一格时后到的拿不到,两格时各拿一格', () => {
  const one = scan0(mkFake([[20, 20, 101]]));
  eq(one.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20', 'A 先问,拿到');
  eq(one.nearest('B', 20.5, 22.5, 24, [], 0), null, 'B 后问,同一格已被 A 预订');
  eq(one.reservations(), [{ resourceId: '20,20', owner: 'A', untilMs: 30000 }], '预订表:A 持有,30 秒后到期');

  const two = scan0(mkFake([[20, 20, 101], [26, 20, 101]]));
  eq(two.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20', 'A 拿最近的');
  eq(two.nearest('B', 20.5, 22.5, 24, [], 0)?.resourceId, '26,20', 'B 拿次近的');
  eq(two.reservations().map((r) => [r.resourceId, r.owner]), [['20,20', 'A'], ['26,20', 'B']], '各持一格');
});

test('FND232-8 稳定:同一居民再问,仍是原来那一格(哪怕现在有更近的),且不续期;别人动不了它', () => {
  const s = scan0(mkFake([[20, 20, 101], [40, 20, 101]]));
  eq(s.nearest('A', 20.5, 22.5, 40, [], 1000)?.resourceId, '20,20', '第一次:最近的');
  /* A 走到 (40.5, 22.5) 旁边:(40,20) 更近了,但 A 的目标是 (20,20),内核不会改目标 */
  eq(s.nearest('A', 40.5, 22.5, 40, [], 9000)?.resourceId, '20,20', '再问:仍是原来的那一格');
  eq(s.reservations(), [{ resourceId: '20,20', owner: 'A', untilMs: 31000 }], '到期点不变:再问不续期');
  eq(s.nearest('B', 20.5, 22.5, 1, [], 9000), null, 'B 够不着 (40,20),也抢不走 A 的 (20,20)');
});

test('FND232-9 释放:放弃(exclude)/ 走远(超出查询半径)/ 超时,别人就能拿;采完也释放', () => {
  /* 放弃:A 把自己的目标放进回避环 */
  const a = scan0(mkFake([[20, 20, 101], [26, 20, 101]]));
  eq(a.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20');
  eq(a.nearest('A', 20.5, 22.5, 24, ['20,20'], 100)?.resourceId, '26,20', 'A 放弃 (20,20),改拿 (26,20)');
  eq(a.nearest('B', 20.5, 22.5, 24, [], 200)?.resourceId, '20,20', '放弃的格立刻可被别人拿');
  eq(a.reservations().map((r) => [r.resourceId, r.owner]), [['20,20', 'B'], ['26,20', 'A']], '每人至多一格');

  /* 走远:A 之后问的查询半径够不着原来的格 */
  const b = scan0(mkFake([[20, 20, 101], [60, 20, 101]]));
  eq(b.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20');
  eq(b.nearest('A', 60.5, 22.5, 5, [], 100)?.resourceId, '60,20', 'A 走到别处,原来的格够不着 ⇒ 释放并另选');
  eq(b.nearest('B', 20.5, 22.5, 24, [], 200)?.resourceId, '20,20', '原来的格已释放');

  /* 超时:30 秒整到期(含),差 1 毫秒还没到 */
  const c = scan0(mkFake([[20, 20, 101]]));
  eq(c.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20');
  eq(c.nearest('B', 20.5, 22.5, 24, [], 29999), null, '29999 毫秒:A 的预订还在');
  eq(c.nearest('B', 20.5, 22.5, 24, [], 30000)?.resourceId, '20,20', '30000 毫秒:到期,B 拿到');
  eq(c.reservations(), [{ resourceId: '20,20', owner: 'B', untilMs: 60000 }], 'A 的过期预订已清走');

  /* 采完:预订随之释放(只释放这一格) */
  const d = scan0(mkFake([[20, 20, 101], [26, 20, 101]]));
  d.nearest('A', 20.5, 22.5, 24, [], 0);
  d.nearest('B', 26.5, 22.5, 24, [], 0);
  eq(d.harvest('20,20'), { itemId: 101, count: 1 }, 'A 采走 (20,20)');
  eq(d.reservations().map((r) => [r.resourceId, r.owner]), [['26,20', 'B']], '只释放被采的那一格');
});

test('FND232-10 随机压力(固定种子):6 位居民 4000 次乱问乱采,任何时刻同格不被两人持有、每人至多一格、返回值即其预订', () => {
  const rng = mulberry32(232);
  const ids = [101, 102, 118, 121, 106, 108, 129, 123];
  const entries: [number, number, number][] = [];
  const seen = new Set<string>();
  while (entries.length < 36) {
    const x = 10 + Math.floor(rng() * 30);
    const y = 10 + Math.floor(rng() * 30);
    if (seen.has(`${x},${y}`)) continue;
    seen.add(`${x},${y}`);
    entries.push([x, y, ids[Math.floor(rng() * ids.length)]!]);
  }
  const f = mkFake(entries);
  const s = scan0(f);
  const owners = ['A', 'B', 'C', 'D', 'E', 'F'];
  /* 被采走的格 20 步后长回来(与生产的再生队列同一个意思):否则 36 格很快采光,后面全是空转,
     「压力确实压到了」的阈值永远够不着(第一版夹具就是这么红的,红在夹具而不是实现上)。 */
  const regrow: { at: number; key: string; obj: number }[] = [];
  let now = 0;
  let got = 0;
  let shipped = 0;
  for (let step = 0; step < 4000; step += 1) {
    for (let i = regrow.length - 1; i >= 0; i -= 1) {
      if (regrow[i]!.at <= step) {
        f.cells.set(regrow[i]!.key, regrow[i]!.obj);
        regrow.splice(i, 1);
      }
    }
    now += Math.floor(rng() * 4000);
    const owner = owners[Math.floor(rng() * owners.length)]!;
    const x = 5 + rng() * 40;
    const y = 5 + rng() * 40;
    const maxDist = 3 + rng() * 20;
    const all = [...seen];
    const exclude: string[] = [];
    for (let k = Math.floor(rng() * 4); k > 0; k -= 1) exclude.push(all[Math.floor(rng() * all.length)]!);
    const t = s.nearest(owner, x, y, maxDist, exclude, now);
    if (t !== null) {
      got += 1;
      ok(f.cells.has(t.resourceId), `返回的格还有物件:${t.resourceId}`);
      ok(!exclude.includes(t.resourceId), `返回的格不在 exclude 里:${t.resourceId}`);
      ok(Math.hypot(t.x - x, t.y - y) <= maxDist, '返回点在查询半径内');
      ok(s.reservations().some((r) => r.owner === owner && r.resourceId === t.resourceId), '返回的格就是该居民的预订');
    }
    const rs = s.reservations();
    eq(new Set(rs.map((r) => r.resourceId)).size, rs.length, `同一格不被两人持有(第 ${step} 步)`);
    eq(new Set(rs.map((r) => r.owner)).size, rs.length, `每人至多一格(第 ${step} 步)`);
    /* 偶尔采走自己预订的那一格 */
    if (t !== null && rng() < 0.25) {
      const before = f.cells.get(t.resourceId)!;
      const item = s.harvest(t.resourceId);
      ok(item !== null && item.count === 1, '采自己预订的格,采得到');
      eq(item!.itemId, before, '出货的物品 id = 世界里被拆掉的那件');
      ok(!f.cells.has(t.resourceId), '采完世界里没了');
      ok(!s.reservations().some((r) => r.resourceId === t.resourceId), '采完预订释放');
      regrow.push({ at: step + 20, key: t.resourceId, obj: before });
      shipped += 1;
    }
  }
  ok(got > 500 && shipped > 100, `压力确实压到了东西:返回 ${got} 次、采走 ${shipped} 格`);
  eq(f.shipped.length, shipped, '世界被问了几次 = 采了几格(没有多问)');
});

/* ═══════════════════════ 4. 出货 ═══════════════════════ */

test('FND232-11 出货:物品 id 取世界实际取走的那件、件数 1;同一格不会被采两次', () => {
  const f = mkFake([[20, 20, 101], [22, 20, 118], [24, 20, 121], [26, 20, 106]]);
  const s = scan0(f);
  eq(s.harvest('20,20'), { itemId: 101, count: 1 });
  eq(s.harvest('22,20'), { itemId: 118, count: 1 });
  eq(s.harvest('24,20'), { itemId: 121, count: 1 });
  eq(s.harvest('26,20'), { itemId: 106, count: 1 });
  eq(s.harvest('20,20'), null, '已被采走的格,再采 ⇒ null');
  eq([...f.cells.keys()], [], '世界里四格都没了:出货 4 件 = 世界少 4 件');
});

test('FND232-12 以世界的 ok 为唯一出货凭据:世界拒绝 ⇒ null,物件还在,不凭空给物品', () => {
  const f = mkFake([[20, 20, 101]]);
  f.refuse.add('20,20');
  const s = scan0(f);
  eq(s.harvest('20,20'), null, '世界说采不成');
  eq(f.shipped, ['20,20'], '确实问过世界');
  eq(f.cells.get('20,20'), 101, '物件还在');
});

test('FND232-13 乱写的资源点 id 不动世界:格式不对 / 空格 / 非候选 id(墙、稀有物、要镐的矿)/ 保护圈内 ⇒ null 且不问世界', () => {
  const f = mkFake([[20, 20, 351], [22, 20, 120], [24, 20, 112], [30, 30, 101]]);
  const s = createHarvestScanner(f.read);
  const bad = ['', 'abc', '1,2,3', '1.5,2', '-1,2', '01,2', ' 1,2', '1, 2', 'NaN,1', '1e1,2', '20,20', '22,20', '24,20', '99999,99999', '20,20 ', '0x14,20'];
  for (const id of bad) eq(s.harvest(id), null, `坏 id「${id}」`);
  eq(s.harvest('21,20'), null, '空格');
  eq(f.shipped, [], '一次都没问过世界');
  eq([...f.cells.entries()].length, 4, '世界原封不动');
  /* (30,30) 离镇心 (48.5,48.5) 小于 29 ⇒ 在保护圈里,即便是树也不采 */
  eq(s.harvest('30,30'), null, '保护圈内的树不采');
  eq(f.shipped, [], '保护圈内的也没问过世界');
});

test('FND232-22 读口不可信:读口谎称世界外也有树、也不挡路,资源点 id 指向图外 ⇒ 一概不采、不问世界;图内的照常采', () => {
  /* 为什么要有:前面的夹具里读口对图外一律回 0 / 堵死,「图边界检查」被读口的好行为掩盖,删掉它也没有判据变红。
     这里读口处处谎称「有树、能站」:只有扫描器自己的边界检查能挡住图外的格(与读口约定「图外必须回 true」无关)。 */
  let asked = 0;
  const hostile: HarvestRead = {
    mapSize: () => SIZE,
    townCenter: () => ({ x: 48.5, y: 48.5 }),
    blocked: () => false,
    resourceAt: () => 101,
    harvestCell: () => { asked += 1; return { ok: true, objId: 101 }; },
  };
  const s = createHarvestScanner(hostile, { keepoutRadius: 0 });
  for (const id of ['96,0', '0,96', '96,96', '99999,99999', '999999,0']) eq(s.harvest(id), null, `图外的资源点 ${id}`);
  eq(asked, 0, '图外的格一次都没问过世界');
  eq(s.harvest('95,95'), { itemId: 101, count: 1 }, '图内最后一格可采');
  eq(s.harvest('0,0'), { itemId: 101, count: 1 }, '图内第一格可采');
  eq(asked, 2, '只问了这两次');
  /* 查询点在图外:返回的格必须在图内(扫描框按图收窄) */
  const t = s.nearest('A', -2.5, -2.5, 8, [], 0);
  ok(t !== null && t.x >= 0 && t.y >= 0 && t.x <= SIZE && t.y <= SIZE, '查询点在图外时,返回的目标仍在图内');
});

test('FND232-23 扫描框四条边都到位:正好落在查询半径上的格,上 / 右 / 下 / 左四个方向都找得到;半径差一点点就找不到', () => {
  /* 查询点 (10.5, 10.5)、半径 3:四个方向上距离恰好 3 的格心是 (10.5,7.5) (13.5,10.5) (10.5,13.5) (7.5,10.5),
     即格 (10,7) (13,10) (10,13) (7,10)。扫描框是按 floor(x ± maxDist) 收窄的外接方块,
     四条边各有一行 / 列,漏掉任何一条都会少看见贴在边上的那一格(第一版判据只覆盖了左边一条)。 */
  for (const [cx, cy, dir] of [[10, 7, '上'], [13, 10, '右'], [10, 13, '下'], [7, 10, '左']] as const) {
    const f = mkFake([[cx, cy, 101]]);
    eq(scan0(f).nearest('A', 10.5, 10.5, 3, [], 0)?.resourceId, `${cx},${cy}`, `${dir}边:距离恰好 3 的格找得到`);
    eq(scan0(f).nearest('A', 10.5, 10.5, 2.999, [], 0), null, `${dir}边:半径差一点点 ⇒ 找不到`);
  }
});

test('FND232-24 原目标失效就放手:预订的格被别人采走 / 被换成不可采物后,同一居民再问不会再被指到那一格', () => {
  const f = mkFake([[20, 20, 101], [26, 20, 101]]);
  const s = scan0(f);
  eq(s.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20', 'A 预订 (20,20)');
  f.cells.delete('20,20'); /* 被世界里别的东西(比如玩家)采走了 */
  eq(s.nearest('A', 20.5, 22.5, 24, [], 100)?.resourceId, '26,20', '原目标没了 ⇒ 改拿 (26,20),不是继续指向空格');

  const g = mkFake([[20, 20, 101], [26, 20, 101]]);
  const s2 = scan0(g);
  s2.nearest('A', 20.5, 22.5, 24, [], 0);
  g.cells.set('20,20', 351); /* 玩家在原地放了一堵墙 */
  eq(s2.nearest('A', 20.5, 22.5, 24, [], 100)?.resourceId, '26,20', '原目标变成墙 ⇒ 放手,改拿 (26,20)');

  const h = mkFake([[20, 20, 101]]);
  const s3 = scan0(h);
  s3.nearest('A', 20.5, 22.5, 24, [], 0);
  h.cells.delete('20,20');
  eq(s3.nearest('A', 20.5, 22.5, 24, [], 100), null, '唯一的格没了 ⇒ null(不是返回一个空格)');
  eq(s3.reservations(), [], '预订也随之清掉');
});

test('FND232-25 放弃 / 走远立刻释放,哪怕自己没有别的可挑:旧预订不会赖着不走', () => {
  /* 放弃:A 把唯一的格放进回避环,没有别的可挑 ⇒ null;预订表空;B 马上能拿 */
  const a = scan0(mkFake([[20, 20, 101]]));
  eq(a.nearest('A', 20.5, 22.5, 24, [], 0)?.resourceId, '20,20', 'A 预订唯一的格');
  eq(a.nearest('A', 20.5, 22.5, 24, ['20,20'], 100), null, 'A 放弃它,没有别的可挑');
  eq(a.reservations(), [], '放弃 ⇒ 预订表空');
  eq(a.nearest('B', 20.5, 22.5, 24, [], 200)?.resourceId, '20,20', 'B 马上拿到');

  /* 走远:A 走到近处什么都没有的地方 */
  const b = scan0(mkFake([[20, 20, 101]]));
  b.nearest('A', 20.5, 22.5, 24, [], 0);
  eq(b.nearest('A', 90.5, 22.5, 5, [], 100), null, 'A 走远,近处没有可挑的');
  eq(b.reservations(), [], '走远 ⇒ 预订表空');
  eq(b.nearest('B', 20.5, 22.5, 24, [], 200)?.resourceId, '20,20', 'B 马上拿到');
});

test('FND232-26 资源点 id 只有一种写法:前导零 / 加号 / 小数 / 科学计数的别名一律拒收且不问世界;规范写法照常', () => {
  const f = mkFake([[20, 20, 101]]);
  const s = scan0(f);
  for (const id of ['020,20', '20,020', '0020,20', '20,0020', '+20,20', '20,+20', '20.0,20', '2e1,20']) {
    eq(s.harvest(id), null, `别名「${id}」`);
  }
  eq(f.shipped, [], '一次都没问过世界');
  eq(f.cells.get('20,20'), 101, '树还在');
  eq(s.harvest('20,20'), { itemId: 101, count: 1 }, '规范写法照常');
});

/* ═══════════════════════ 5. 内核端口接线(假世界)═══════════════════════ */

/**
 * 假世界:200×200,镇心 (20,20)(保护半径 29 盖住它周围);资源是 (100..118, 100..118) 里偶数坐标的 100 棵,
 * 奇数行列是走得通的「巷子」;另有 4 格在镇心附近(保护圈内)+ 一位站在它们旁边的居民 npc_w_p。
 * 所有数都是手写常量,不读被测实现。
 */
const WSIZE = 200;
const WTOWN = { x: 20, y: 20 };
const WIDS = [101, 118, 121, 102, 105, 123];

const WGRID: [number, number, number][] = [];
for (let i = 0; i < 10; i += 1) {
  for (let j = 0; j < 10; j += 1) WGRID.push([100 + 2 * i, 100 + 2 * j, WIDS[(i * 10 + j) % WIDS.length]!]);
}
const WPROT: [number, number, number][] = [[30, 24, 101], [31, 24, 101], [33, 24, 102], [30, 26, 118]];

/** 声明顺序故意不是字典序(内核按 npcId 字典序载入);坐标都是奇数 ⇒ 站在巷子里。 */
const WDEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));

type Ports = 'both' | 'read' | 'write' | 'none';

function mkWiring(ports: Ports): { world: NpcLiveWorld; cells: Map<string, number>; calls: string[] } {
  const cells = new Map<string, number>();
  for (const [x, y, o] of [...WGRID, ...WPROT]) cells.set(`${x},${y}`, o);
  const calls: string[] = [];
  const resourceAt: HarvestRead['resourceAt'] = (x, y) => cells.get(`${x},${y}`) ?? 0;
  const harvestCell: HarvestRead['harvestCell'] = (x, y) => {
    const k = `${x},${y}`;
    calls.push(k);
    const o = cells.get(k);
    if (o === undefined) return { ok: false };
    cells.delete(k);
    return { ok: true, objId: o };
  };
  const world: NpcLiveWorld = {
    mapSize: () => WSIZE,
    townCenter: () => WTOWN,
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE || SOLID.has(cells.get(`${cx},${cy}`) ?? 0);
    },
    ...(ports === 'both' || ports === 'read' ? { resourceAt } : {}),
    ...(ports === 'both' || ports === 'write' ? { harvestCell } : {}),
  };
  return { world, cells, calls };
}

const countById = (cells: ReadonlyMap<string, number>): Map<number, number> => {
  const m = new Map<number, number>();
  for (const o of cells.values()) m.set(o, (m.get(o) ?? 0) + 1);
  return m;
};

test('FND232-14 接线(假世界)守恒:100 秒后 内核采集次数 = 居民库存总件数 = 世界少掉的格数,逐种物品对账;预订表任何时刻不重复;保护圈里的树原封不动', () => {
  const w = mkWiring('both');
  const before = countById(w.cells);
  const total0 = w.cells.size;
  const live = createNpcLive(w.world, WDEFS, 'r_fnd232', 7);
  let maxHeld = 0;
  for (let f = 1; f <= 32 * 100; f += 1) {
    live.tick(f);
    if (f % 16 !== 0) continue;
    const rs = live.harvestReservations();
    maxHeld = Math.max(maxHeld, rs.length);
    eq(new Set(rs.map((r) => r.resourceId)).size, rs.length, `第 ${f} 帧:同一格不被两人持有`);
    eq(new Set(rs.map((r) => r.owner)).size, rs.length, `第 ${f} 帧:每人至多一格`);
    for (const r of rs) ok(w.cells.has(r.resourceId), `第 ${f} 帧:预订的格还有物件 ${r.resourceId}`);
    /* 预订的钟随内核走:内核 8Hz、每拍 125 毫秒,第 f 个快帧时已推进 floor(f/4) 拍 ⇒ 钟 = floor(f/4) × 125(手算)。
       挑中时刻 = 到期点 − 30 秒:不能在未来(钟没到不会挑),也不能比「预订时长 + 5 秒清理余量」更老
       (到期的预订会在任何一位居民下一次问话时被清走;钟不走 ⇒ 挑中时刻永远是 0 ⇒ 100 秒内必然越界)。 */
    const clock = Math.floor(f / 4) * 125;
    for (const r of rs) {
      const pickedAt = r.untilMs - 30_000;
      ok(pickedAt <= clock, `第 ${f} 帧:${r.resourceId} 的挑中时刻 ${pickedAt} 不能晚于钟 ${clock}`);
      ok(pickedAt > clock - 35_000, `第 ${f} 帧:${r.resourceId} 的预订早该过期(挑中时刻 ${pickedAt},钟 ${clock})`);
    }
  }
  const st = live.stats();
  const removed = total0 - w.cells.size;
  ok(removed >= 20, `居民真的在采:100 秒采走 ${removed} 格`);
  ok(maxHeld >= 2, `压力确实压到了「两人同时持有预订」:最多同时 ${maxHeld} 人`);
  eq(st.harvests, removed, '内核记的采集次数 = 世界少掉的格数');
  eq(w.calls.length, removed, '世界被问了几次 = 采了几格(没有多问、没有白问)');
  eq(st.badPortOutputs, 0, '端口没有出过坏输出');
  const inv = new Map<number, number>();
  let invTotal = 0;
  let holders = 0;
  for (const d of WDEFS) {
    const stacks = live.inventoryOf(d.id);
    if (stacks.length > 0) holders += 1;
    for (const s of stacks) {
      inv.set(s.itemId, (inv.get(s.itemId) ?? 0) + s.count);
      invTotal += s.count;
    }
  }
  const after = countById(w.cells);
  for (const id of WIDS) {
    const gone = (before.get(id) ?? 0) - (after.get(id) ?? 0);
    eq(inv.get(id) ?? 0, gone, `物品 ${id}:居民库存增量 = 世界少掉的件数`);
    eq(st.harvested[id] ?? 0, gone, `物品 ${id}:内核账本 = 世界少掉的件数`);
  }
  eq(invTotal, removed, '居民库存总件数 = 世界少掉的格数');
  ok(holders >= 2, `采集物分散在多位居民手里(${holders} 位),不是一个人包圆`);
  for (const [x, y, o] of WPROT) eq(w.cells.get(`${x},${y}`), o, `保护圈内的 (${x},${y}) 没被采`);
  eq(live.inventoryOf('npc_w_p'), [], '站在保护圈旁边的居民池是空的:什么也没采到');
});

test('FND232-15 采集口缺一不可:两个口都给才采;缺任何一个,居民 100 秒什么也不采、世界原封不动、没有坏输出(与 WS-FND-221 逐位相同)', () => {
  for (const ports of ['none', 'read', 'write'] as const) {
    const w = mkWiring(ports);
    const snap = [...w.cells.entries()];
    const live = createNpcLive(w.world, WDEFS, 'r_fnd232', 7);
    for (let f = 1; f <= 32 * 100; f += 1) live.tick(f);
    const st = live.stats();
    ok(st.nearSteps > 0, `${ports}:居民确实在跑(不是没推进)`);
    eq(st.harvests, 0, `${ports}:没有采集`);
    eq(st.farHarvests, 0, `${ports}:远处摘要模拟也没采`);
    eq(st.badPortOutputs, 0, `${ports}:没有坏输出`);
    eq([...w.cells.entries()], snap, `${ports}:世界原封不动`);
    eq(w.calls, [], `${ports}:一次都没问过世界`);
    eq(live.harvestReservations(), [], `${ports}:预订表空`);
  }
});

test('FND232-21 确定性:同种子同拍数 ⇒ 内核状态哈希、居民库存、世界剩余物件逐字一致;换种子则不同', () => {
  const runOnce = (seed: number) => {
    const w = mkWiring('both');
    const live = createNpcLive(w.world, WDEFS, 'r_fnd232', seed);
    for (let f = 1; f <= 32 * 60; f += 1) live.tick(f);
    return {
      hash: live.stateHash(),
      inv: WDEFS.map((d) => live.inventoryOf(d.id)),
      left: [...w.cells.keys()].sort(),
    };
  };
  const a = runOnce(7);
  eq(runOnce(7), a, '同种子 ⇒ 全部一致');
  const b = runOnce(8);
  ok(b.hash !== a.hash || JSON.stringify(b.left) !== JSON.stringify(a.left), '换种子 ⇒ 应不同(否则种子没进居民的决策)');
});

/* ═══════════════════════ 6. 真世界口(WorldSim.npcLiveWorld)═══════════════════════ */

/** 128×128 小世界:原生的树 / 草 / 莓各一格(挨着摆),外加一格原生的墙(351,非自然资源)。 */
const SMALL_NATIVE: Readonly<Record<string, number>> = { '70,70': 101, '71,70': 118, '72,70': 121, '20,20': 351 };
const smallNative = (x: number, y: number): number => SMALL_NATIVE[`${x},${y}`] ?? 0;

function mkSmall(): WorldSim {
  const sim = new WorldSim({
    sizeCells: 128, mobs: false, wiring: false, regrowSec: 20, nativeObjAt: smallNative,
    regionAt: () => 'r232', townCenter: { x: 10, y: 10 }, roomId: 'r_fnd232',
  });
  for (const k of Object.keys(SMALL_NATIVE)) {
    const [x, y] = k.split(',').map(Number);
    sim.setCell(x!, y!, { obj: SMALL_NATIVE[k]! });
  }
  return sim;
}

test('FND232-16 真世界口:只认原生自然资源;采一格 = 世界少一件 + 再生队列 1 条;不发主线事件、不落掉落物;20 秒后长回来', () => {
  const sim = mkSmall();
  const w = sim.npcLiveWorld();
  ok(w.resourceAt !== undefined && w.harvestCell !== undefined, '前提:世界给了两个采集口');
  const resourceAt = w.resourceAt!;
  const harvestCell = w.harvestCell!;

  eq(resourceAt(70, 70), 101, '原生的树');
  eq(resourceAt(71, 70), 118, '原生的草');
  eq(resourceAt(20, 20), 0, '原生的墙不是自然资源');
  eq(resourceAt(5, 5), 0, '空格');
  eq(resourceAt(-1, 0), 0, '世界外(负)');
  eq(resourceAt(128, 0), 0, '世界外(超边)');
  eq(sim.placeBlock(6, 6, 101).ok, true, '玩家放一棵树');
  eq(resourceAt(6, 6), 0, '玩家放的树不是原生 ⇒ 居民不采');
  const bare = new WorldSim({ sizeCells: 32, mobs: false, wiring: false });
  bare.setCell(5, 5, { obj: 101 });
  eq(bare.npcLiveWorld().resourceAt!(5, 5), 0, '没有原生地图的世界:任何物件都不算原生资源');

  eq(harvestCell(5, 5), { ok: false, reason: '这一格没有物件' }, '空格采不了,原因照实');
  const wall = harvestCell(20, 20);
  eq(wall.ok, false, '原生的墙拆不掉');
  eq(sim.blockAt(20, 20), 351, '墙还在');

  /* 帧 0 采走原生的树:再生到期点 = 0 + 20 秒 × 32 Hz = 640 */
  const seen: string[] = [];
  sim.bus.on('mainline_gather', (e) => { seen.push(e.source); });
  eq(harvestCell(70, 70), { ok: true, objId: 101 }, '出货凭据 = 世界实际拆下的那件');
  eq(sim.blockAt(70, 70), 0, '世界里少了这一棵');
  eq(sim.regrowPending.map((e) => [e.x, e.y, e.obj, e.due]), [[70, 70, 101, 640]], '再生队列恰好 1 条');
  eq(sim.groundItemsNear(70, 70, 100), [], '不落地面掉落物');
  sim.advance(2);
  eq(seen, [], '不发主线「采集」事件(居民不推玩家的主线)');
  eq(harvestCell(70, 70), { ok: false, reason: '这一格没有物件' }, '同一格不会被采两次');

  sim.advance(638); /* 帧 640(慢帧):到期长回 */
  eq(sim.blockAt(70, 70), 101, '★ 到期长回原生的树');
  eq([sim.regrownCount, sim.regrowPending.length], [1, 0], '计数 1,队列空');

  /* 负对照:玩家采(带 actorId)同样入队,但会发主线事件 ⇒ 证明上面的「seen 为空」不是间谍坏了 */
  sim.addPlayer('p_ctl', 60.5, 60.5);
  eq(sim.breakBlock(71, 70, 'p_ctl').ok, true, '玩家采一格草');
  sim.advance(2);
  eq(seen, ['p_ctl'], '间谍有效:玩家采集发出 1 条主线事件');
});

test('FND232-18 小世界端到端:挂上活居民 ⇒ 他走过去采了一格,库存 +1 件原生物品、世界 −1 件、再生队列恰 1 条;到期长回来', () => {
  const sim = mkSmall();
  const def: NpcDef = { id: 'npc_s_a', name: '居民甲', home: { x: 73, y: 72 }, lines: ['一', '二', '三'] };
  const live = createNpcLive(sim.npcLiveWorld(), [def], 'r_fnd232', 7);
  sim.attachNpcLive(live);
  sim.addPlayer('p1', 73.5, 73.5);
  for (let i = 0; i < 32 * 60 && live.stats().harvests === 0; i += 1) sim.advance(1);
  const hf = sim.frame;
  eq(live.stats().harvests, 1, '60 秒内采到了第一格');
  const rows = sim.regrowPending.map((e) => [e.x, e.y, e.obj, e.due]);
  eq(rows.length, 1, '世界的再生队列恰好 1 条');
  const [x, y, obj, due] = rows[0]!;
  eq(SMALL_NATIVE[`${x},${y}`], obj, '队列里记的是这一格的原生物件');
  eq(due, hf + 640, '到期点 = 采走那一帧 + 20 秒 × 32 Hz');
  eq(sim.blockAt(x!, y!), 0, '世界里这一格空了');
  eq(live.inventoryOf('npc_s_a'), [{ itemId: obj!, count: 1 }], '居民库存里恰好多了这一件');
  eq(live.stats().harvested, { [obj!]: 1 }, '内核账本同一件');

  sim.advance(640 + 16); /* 过了到期点的第一个慢帧 */
  eq(sim.blockAt(x!, y!), obj, '★ 到期长回来');
  ok(sim.regrownCount >= 1, `再生计数 ${sim.regrownCount} ≥ 1`);
});

test('FND232-27 近景居民走过去砍实心的树:玩家站在身边(近景 LOD,不走远景摘要),树格本身站不进去也采得到;库存 +1 件 101、世界 −1 棵、再生队列 1 条', () => {
  /* 为什么要有:树是实心的(`blocked` 为真),居民只能停在邻格、离格心 0.5 ~ 0.6 之内算到达(内核到达半径 0.6)。
     FND232-19 里的原木可能全来自「远景摘要」(不走路、不看可达性),FND232-18 的第一格是浆果(可踩过去的),
     两条都证明不了「走路去砍树」。这条只放一棵树、玩家站在居民身边(近景),并断言远景采集数为 0。 */
  const sim = new WorldSim({
    sizeCells: 128, mobs: false, wiring: false, regrowSec: 20,
    nativeObjAt: (x, y) => (x === 70 && y === 70 ? 101 : 0),
    regionAt: () => 'r232', townCenter: { x: 10, y: 10 }, roomId: 'r_fnd232',
  });
  sim.setCell(70, 70, { obj: 101 });
  const w = sim.npcLiveWorld();
  eq(w.blocked(70, 70), true, '前提:树格是实心的,居民站不进去');
  const def: NpcDef = { id: 'npc_s_t', name: '居民丁', home: { x: 73, y: 72 }, lines: ['一', '二', '三'] };
  const live = createNpcLive(w, [def], 'r_fnd232', 7);
  sim.attachNpcLive(live);
  sim.addPlayer('p1', 73.5, 73.5);
  for (let i = 0; i < 32 * 60 && live.stats().harvests === 0; i += 1) sim.advance(1);
  const st = live.stats();
  eq(st.harvests, 1, '60 秒内砍到了这棵树');
  eq(st.farHarvests, 0, '是近景走路砍的,不是远景摘要');
  eq(live.inventoryOf('npc_s_t'), [{ itemId: 101, count: 1 }], '库存恰好 +1 件原木');
  eq(sim.blockAt(70, 70), 0, '世界里这棵树没了');
  eq(sim.regrowPending.map((e) => [e.x, e.y, e.obj]), [[70, 70, 101]], '再生队列恰好 1 条');
});

/* ═══════════════════════ 7. 主世界 ═══════════════════════ */

/** 主世界 512×512 的一份 obj 层快照(行优先)。 */
function objSnapshot(sim: WorldSim, n: number): Uint16Array {
  const out = new Uint16Array(n * n);
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) out[y * n + x] = sim.blockAt(x, y);
  return out;
}

test('FND232-19 主世界端到端:挂着活居民推进 90 秒,居民库存里出现原木类物品;采出总量 = 居民库存增量 = 世界少掉的物件数;玩家背包、地面掉落物、主线事件 0 变化;被采的格都在保护圈外', () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  try {
    const sim = a.host as unknown as WorldSim;
    a.runtime.join({ userId: 'p1' });
    const live = createNpcLive(sim.npcLiveWorld(), OVERWORLD_NPCS, 'r_fnd232', 7);
    sim.attachNpcLive(live);
    sim.setPlayerPos('p1', SPAWN_POINT.x + 0.5, SPAWN_POINT.y + 0.5);
    const n = sim.npcLiveWorld().mapSize();
    const mainline: string[] = [];
    sim.bus.on('mainline_gather', (e) => { mainline.push(e.source); });
    const bag0 = JSON.stringify(a.runtime.inventoryOf('p1'));
    const ground0 = sim.groundItemsNear(SPAWN_POINT.x, SPAWN_POINT.y, 1000).length;
    const pend0 = sim.regrowPending.length;
    const before = objSnapshot(sim, n);

    for (let s = 0; s < 90; s += 1) sim.advance(32);

    const after = objSnapshot(sim, n);
    ok(sim.frame === 90 * 32, '前提:推进了 90 秒');
    eq(sim.regrownCount, 0, '前提:90 秒 < 再生 120 秒,期间一格都没长回(否则对账要加上长回的)');

    const gone = new Map<number, number>();
    const cells: { x: number; y: number; obj: number }[] = [];
    for (let i = 0; i < before.length; i += 1) {
      const o = before[i]!;
      if (o === after[i] || o < 101 || o > 130 || after[i] !== 0) continue;
      cells.push({ x: i % n, y: Math.floor(i / n), obj: o });
      gone.set(o, (gone.get(o) ?? 0) + 1);
    }
    const st = live.stats();
    ok(st.harvests >= 20, `居民真的在采:90 秒 ${st.harvests} 次`);
    eq(st.badPortOutputs, 0, '端口没有出过坏输出');

    /* 三端对账:内核账本 / 居民库存 / 世界(各自独立读) */
    const inv = new Map<number, number>();
    for (const d of OVERWORLD_NPCS) {
      for (const s of live.inventoryOf(d.id)) inv.set(s.itemId, (inv.get(s.itemId) ?? 0) + s.count);
    }
    eq(cells.length, st.harvests, '世界少掉的格数 = 内核记的采集次数');
    /* WS-FND-241 起居民也会合成与进食(主世界的世界口交出了配方与食物表),库存不再只是「采到的」:
       库存逐项 = 采集 + 掉落 + 合成产出 − 合成消耗 − 吃掉(账本是内核记的流水,配方来自居民配方表)。
       旧写法「库存总件数 = 采集次数」在居民把 1 件原木换成 2 块木板之后必然对不上,不是放宽而是换成完整的账。 */
    const ledger = new Map<number, number>();
    const post = (id: number, n: number): void => { ledger.set(id, (ledger.get(id) ?? 0) + n); };
    for (const [id, n] of Object.entries(st.harvested)) post(Number(id), n);
    for (const [id, n] of Object.entries(st.dropped)) post(Number(id), n);
    for (const [rid, runs] of Object.entries(st.craftRuns)) {
      const r = RESIDENT_RECIPES.find((x) => x.recipeId === rid);
      ok(r !== undefined, `合成账里的配方 ${rid} 在居民配方表里`);
      for (const s of r!.inputs) post(s.itemId, -s.count * runs);
      for (const s of r!.outputs) post(s.itemId, s.count * runs);
    }
    for (const [id, n] of Object.entries(st.eaten)) post(Number(id), -n);
    for (const id of new Set([...inv.keys(), ...ledger.keys()])) {
      eq(inv.get(id) ?? 0, ledger.get(id) ?? 0, `物品 ${id}:居民库存 = 采集 + 掉落 + 合成产出 − 合成消耗 − 吃掉`);
    }
    const ids = new Set([...gone.keys(), ...Object.keys(st.harvested).map(Number)]);
    for (const id of ids) {
      eq(st.harvested[id] ?? 0, gone.get(id) ?? 0, `物品 ${id}:内核账本 = 世界少掉的件数`);
      ok(CAN.includes(id), `采到的物品 ${id} 在可采清单里(没有稀有物 / 要镐铲的 / 建造物)`);
    }
    const logs = OVERWORLD_NPCS.filter((d) => live.inventoryOf(d.id).some((s) => s.itemId >= 101 && s.itemId <= 105 && s.count > 0));
    ok(logs.length >= 1, `★ 至少一位居民的库存里有原木类物品(101..105),实际 ${logs.length} 位`);

    /* 再生队列:每个被采的格恰好 1 条,记的是被采走的那一件 */
    eq(sim.regrowPending.length - pend0, cells.length, '再生队列增加的条数 = 被采的格数');
    const queued = new Set(sim.regrowPending.map((e) => `${e.x},${e.y},${e.obj}`));
    for (const c of cells) ok(queued.has(`${c.x},${c.y},${c.obj}`), `(${c.x},${c.y}) 的 ${c.obj} 在再生队列里`);

    /* 新手保护:被采的格离镇心 ≥ 29、离出生点 ≥ 24(镇心 (256,256),出生点 (256.5,260.5);格心按 +0.5) */
    for (const c of cells) {
      ok(Math.hypot(c.x + 0.5 - 256, c.y + 0.5 - 256) >= 29, `(${c.x},${c.y}) 在镇心保护圈外`);
      ok(Math.hypot(c.x + 0.5 - (SPAWN_POINT.x + 0.5), c.y + 0.5 - (SPAWN_POINT.y + 0.5)) >= 24, `(${c.x},${c.y}) 离出生点 ≥ 24`);
    }

    /* 居民不碰玩家:背包、地面掉落物、主线事件都是 0 变化 */
    eq(JSON.stringify(a.runtime.inventoryOf('p1')), bag0, '玩家背包 0 变化');
    eq(sim.groundItemsNear(SPAWN_POINT.x, SPAWN_POINT.y, 1000).length, ground0, '地面掉落物 0 变化');
    eq(mainline, [], '没有主线「采集」事件');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND232-17 保护半径量表(主世界):默认值 = 「让每位居民在 24 格内的可采池都非空」的最大半径;40(镇半径)会让镇内居民的池清零', () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  try {
    const sim = a.host as unknown as WorldSim;
    const w = sim.npcLiveWorld();
    const read: HarvestRead = {
      mapSize: w.mapSize, townCenter: w.townCenter, blocked: w.blocked, resourceAt: w.resourceAt!, harvestCell: w.harvestCell!,
    };
    /* 24 = 内核的 `NPC_GATHER_RANGE`(采集查询半径);居民的出生点 = 名册 home + 0.5(内核格心口径) */
    const poolsAt = (r: number): number[] => {
      const s = createHarvestScanner(read, { keepoutRadius: r });
      return OVERWORLD_NPCS.map((d) => s.poolSize(d.home.x + 0.5, d.home.y + 0.5, 24));
    };
    const idx = (id: string): number => OVERWORLD_NPCS.findIndex((d) => d.id === id);
    const town = ['npc_mayor', 'npc_carpenter', 'npc_smith', 'npc_cook', 'npc_merchant', 'npc_alchemist'];
    const townPools = (r: number): number[] => { const p = poolsAt(r); return town.map((id) => p[idx(id)]!); };

    /* 手量的表(逐居民;汇报里也是这张):池大小随半径单调不增 */
    eq(townPools(0), [10, 2, 15, 3, 2, 27], '半径 0(不保护)');
    eq(townPools(24), [10, 2, 15, 2, 2, 27], '半径 24');
    eq(townPools(29), [1, 1, 4, 1, 1, 23], '★ 半径 29(默认值):镇内六位居民的池都 ≥ 1');
    eq(townPools(30), [1, 0, 1, 1, 1, 23], '半径 30:木匠的池归零');
    eq(townPools(40), [0, 0, 0, 0, 0, 21], '半径 40(镇半径):镇内五位居民的池全是 0 ⇒ 居民等于没接线');

    /* 默认值不是写死的巧合:从 0 往上扫,第一个让「全体 19 位居民里最小池 = 0」的半径减 1,就是默认值 */
    let firstZero = -1;
    for (let r = 0; r <= 60; r += 1) {
      if (Math.min(...poolsAt(r)) === 0) { firstZero = r; break; }
    }
    ok(firstZero > 0, '前提:往上扫总会遇到某位居民池归零');
    eq(HARVEST_KEEPOUT_RADIUS, firstZero - 1, '默认保护半径 = 能让每位居民池非空的最大半径');
    ok(Math.min(...poolsAt(HARVEST_KEEPOUT_RADIUS)) >= 1, '默认半径下最小池 ≥ 1');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND232-20 稀有物清单与主世界实际总量对账:逐格数 101..130,总量 ≤ 100 的恰好是 HARVEST_RARE_IDS 那 11 种(世界生成改了会红)', () => {
  const ow = overworld();
  const total = new Map<number, number>();
  for (let y = 0; y < ow.size; y += 1) {
    for (let x = 0; x < ow.size; x += 1) {
      const o = overworldCell(ow, x, y)!.obj;
      if (o >= 101 && o <= 130) total.set(o, (total.get(o) ?? 0) + 1);
    }
  }
  const rare = [...total.entries()].filter(([, n]) => n <= 100).map(([id]) => id).sort((p, q) => p - q);
  eq(rare, [...HARVEST_RARE_IDS].sort((p, q) => p - q), '总量 ≤ 100 的 id = 稀有清单');
  eq(rare.length, 11, '11 种');
  /* 可采 id 的总量都 > 100:居民采不空它们(再生队列还会长回来) */
  for (const id of CAN) ok((total.get(id) ?? 0) > 100, `可采物 ${id} 总量 ${total.get(id) ?? 0} > 100`);
});

report('WS-FND-232');
