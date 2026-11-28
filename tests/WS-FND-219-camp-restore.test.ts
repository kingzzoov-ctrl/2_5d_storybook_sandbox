/**
 * WS-FND-219 · 读档恢复的怪认领营地名额。
 *
 * 守的是「营地世界里回滚存档,不会让营地在旁边多补出一组怪」。`WorldSim.applyRestore` 先 `rebuildWorld`(营地名额全清空),
 * 再把档里的怪按归档 id 逐只登记;修前这些怪 ① 没有家和拴绳(家 = 落点、拴绳 = ∞,追人不回头),
 * ② 不占名额 —— 玩家一走近营地,旁边又补满一组(草甸营地 3 只变 6 只),③ 群系账记在世界的兜底群系上。
 * (2026-11-28 独立审查读码发现,本套件先复现、再修。)
 *
 * 认领的规矩:物种对得上名额、落在营地的拴绳圈里、该营地还有同物种的空名额;几个营地都够得着,取离圆心最近的。
 * 认领不上的照旧当孤儿怪(家 = 落点、不拴),玩家走远时由离场清掉(`WS-FND-201` 的 FND201-9)。
 *
 * 运行:`tsx tests/WS-FND-219-camp-restore.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { DamageKind } from '../server/src/mobs/behaviors.ts';
import { CAMP_RESPAWN_SEC, type MobCamp } from '../server/src/mobs/camps.ts';
import { Chunk } from '../server/src/world/chunk.ts';
import {
  decodeWorldArchive, encodeWorldArchive, planRestore, type RestorePlan,
} from '../server/src/world/archive.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const SIZE = 200;
/** 营地的群系刻意不等于世界的兜底群系(回滚会把后者设成档里的 `MEADOW`):群系账记在哪一边,看这两个数就知道。 */
const CAMP_BIOME = 'OASIS';
const WORLD_BIOME = 'MEADOW';
const LEASH = 12;

/** 以 (cx,cy) 为心、半径 r 的整数格圆盘(营地的落脚格)。 */
function disc(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) if (dx * dx + dy * dy <= r * r) out.push([cx + dx, cy + dy]);
  }
  return out;
}

function makeCamp(id: string, x: number, y: number, sheep = 3): MobCamp {
  return {
    id, tier: 0, region: 'meadow', biome: CAMP_BIOME, x, y, radius: 6, leash: LEASH,
    roster: [{ mobId: 'mob_sheep', count: sheep }],
    cells: disc(Math.floor(x), Math.floor(y), 6),
  };
}

interface Saved {
  id: string;
  x: number;
  y: number;
}

/** 一份只含这些怪的合法存档(与 `WS-FND-102` 同一条编码 → 解码 → 计划的路)。 */
function archivePlan(mobs: readonly Saved[]): RestorePlan {
  const bytes = encodeWorldArchive({
    world: { roomId: 'r_fnd219', seed: 777, sizeCells: SIZE, biome: WORLD_BIOME, frame: 0, hourOfDay: 6 },
    players: [],
    fluid: { width: SIZE, height: SIZE, levels: [] },
    mobs: mobs.map((m) => ({ id: m.id, mobId: m.id.split('#')[0]!, x: m.x, y: m.y, z: 0, hp: 20, maxHp: 20 })),
    ground: [],
    chunks: [{ cx: 0, cy: 0, bytes: new Chunk(0, 0).serializeSnapshot() }],
  });
  return planRestore(decodeWorldArchive(bytes), null);
}

function tickSlow(sim: WorldSim, n: number): void {
  for (let i = 0; i < n * FAST_PER_SLOW; i += 1) sim.tick();
}

/**
 * 回滚到 `saved`,再让玩家走到营地唤醒距离里、过 3 秒。
 * townCenter 挪到角落:默认的世界正中会让 24 格安全区罩住营地。回滚本身必须成功,否则后面的断言没有意义。
 */
function restoredWorld(camps: readonly MobCamp[], saved: readonly Saved[]): WorldSim {
  const sim = new WorldSim({ sizeCells: SIZE, townCenter: { x: 10, y: 10 }, camps, seed: 7, rng: mulberry32(7) });
  const r = sim.applyRestore(archivePlan(saved));
  ok(r.ok, `前置:回滚成功(${r.reason ?? 'ok'})`);
  eq(r.applied?.mobs, saved.length, '前置:档里的怪全部恢复');
  sim.addPlayer('p1', 125, 100);                       /* 离 (150.5,100.5) 的营地 25.5 < 唤醒距离:营地醒着 */
  tickSlow(sim, 6);
  return sim;
}

function wildlifeIds(sim: WorldSim): string[] {
  return sim.listWildlife().map((m) => m.id).sort();
}

function sheepCount(sim: WorldSim): number {
  return sim.listWildlife().filter((m) => m.mobId === 'mob_sheep').length;
}

/** 某只怪的家与拴绳(宿主运行时里的真值,不是推断)。 */
function homeOf(sim: WorldSim, id: string): { x: number; y: number; leash: number } {
  const rt = sim.mobHost.runtimeOf(id);
  if (rt === null) throw new Error(`怪 ${id} 不在宿主里`);
  return { x: rt.anchorX, y: rt.anchorY, leash: rt.fsm.leash };
}

const THREE: readonly Saved[] = [
  { id: 'mob_sheep#1', x: 148.5, y: 100.5 },
  { id: 'mob_sheep#2', x: 152.5, y: 100.5 },
  { id: 'mob_sheep#3', x: 150.5, y: 103.5 },
];
const THREE_IDS = THREE.map((s) => s.id);

/* ═════════════════════ 判据 ═════════════════════ */

test('FND219-1 回滚存档:恢复出来的怪占着营地的名额 —— 玩家走近,营地不在旁边多补一组;家、拴绳、群系账都跟着营地', () => {
  const camp = makeCamp('camp_a', 150.5, 100.5);
  const sim = restoredWorld([camp], THREE);
  eq(wildlifeIds(sim), THREE_IDS, '★ 在场的就是档里那三只(修前:营地旁边又补满一组,共 6 只)');
  for (const id of THREE_IDS) {
    const h = homeOf(sim, id);
    eq([h.x, h.y], [camp.x, camp.y], `★ ${id} 的家 = 营地圆心(修前:家 = 落点)`);
    eq(h.leash, camp.leash, `★ ${id} 带着营地的拴绳(修前:不拴)`);
  }
  eq(sim.spawner.state.biomeCounts.get(CAMP_BIOME) ?? 0, 3, '★ 群系账记在营地的群系上');
  eq(sim.spawner.state.biomeCounts.get(WORLD_BIOME) ?? 0, 0, '没有记在世界的兜底群系上');
  tickSlow(sim, 2 * 60);
  eq(wildlifeIds(sim), THREE_IDS,
    '★ 一分钟后还是这三只:名额上记的必须是实例 id —— 记成别的,名额会被当成「怪没了」释放,过 45 秒再补一只');
});

test('FND219-2 认领来的名额照常走名额的一生:打死隔 CAMP_RESPAWN_SEC 才补,补的是新实例', () => {
  const sim = restoredWorld([makeCamp('camp_a', 150.5, 100.5)], THREE);
  eq(sim.listWildlife().length, 3, '前置:营地是满的,就是档里那三只');
  sim.damageMob('mob_sheep#2', 9999, DamageKind.PHYSICAL, 0);
  eq(sim.listWildlife().length, 2, '前置:死了一只');
  tickSlow(sim, 2 * (CAMP_RESPAWN_SEC - 10));
  eq(sim.listWildlife().length, 2, `★ 没到 ${CAMP_RESPAWN_SEC} 秒 ⇒ 不补`);
  tickSlow(sim, 2 * 15);
  const after = sim.listWildlife();
  eq(after.length, 3, '★ 到点 ⇒ 补上一只');
  const fresh = after.filter((m) => !THREE_IDS.includes(m.id));
  eq(fresh.map((m) => m.id), ['mob_sheep#4'], '补的是新实例,序号接着档里最大的往下发(WS-FND-102 的水位;复用序号会让击杀账吞经验)');
});

test('FND219-3 认领有条件:物种要对得上、要在拴绳圈里、名额要有空 —— 否则当孤儿怪,不占名额', () => {
  const camp = makeCamp('camp_a', 150.5, 100.5);

  /* 物种不符:营地要绵羊,档里的是野猪(落在圈里)。 */
  const a = restoredWorld([camp], [{ id: 'mob_boar#1', x: 146.5, y: 100.5 }]);
  const boar = homeOf(a, 'mob_boar#1');
  eq([boar.x, boar.y], [146.5, 100.5], '★ 野猪不认领绵羊的名额:家 = 落点');
  eq(boar.leash, Infinity, '野猪不拴');
  eq(sheepCount(a), 3, '★ 绵羊的三个名额一个没被野猪占');

  /* 拴绳圈边上:离圆心 11.5 格在圈里,12 格恰在圈上,12.5 格在圈外。 */
  const b = restoredWorld([camp], [
    { id: 'mob_sheep#1', x: camp.x + LEASH - 0.5, y: camp.y },
    { id: 'mob_sheep#2', x: camp.x + LEASH + 0.5, y: camp.y },
    { id: 'mob_sheep#3', x: camp.x + LEASH, y: camp.y },
  ]);
  eq(homeOf(b, 'mob_sheep#1').leash, LEASH, '★ 圈里 0.5 格:认领');
  eq(homeOf(b, 'mob_sheep#2').leash, Infinity, '★ 圈外 0.5 格:不认领');
  eq(homeOf(b, 'mob_sheep#3').leash, LEASH, '★ 恰在圈上:认领(宿主只在「超过」拴绳时才拦、才召回,圈上的怪不算出圈)');
  eq(sheepCount(b), 4, '圈外那只不占名额 ⇒ 营地补满剩下的一个:共 4 只');

  /* 比名额多:5 只都在圈里,只有 3 只认领到名额,多出来的 2 只是孤儿。 */
  const five = [0, 1, 2, 3, 4].map((i): Saved => ({ id: `mob_sheep#${i + 1}`, x: camp.x - 2 + i, y: camp.y }));
  const c = restoredWorld([camp], five);
  eq(five.filter((s) => homeOf(c, s.id).leash === LEASH).length, 3, '★ 三个名额只认领三只');
  eq(sheepCount(c), 5, '多出来的两只照旧在场(孤儿怪不删),营地也没有再多补');
});

test('FND219-4 几个营地都够得着:认领离圆心最近的、还有空名额的那个(列表排列不影响结果)', () => {
  const near = makeCamp('camp_near', 150.5, 100.5, 1);
  const other = makeCamp('camp_other', 160.5, 100.5, 1);
  /* 两种排列都要试:只会「取第一个够得着的」或「取最后一个够得着的」的错误写法,各被其中一种排列抓住。 */
  const orders: [string, MobCamp[]][] = [['other 在前', [other, near]], ['near 在前', [near, other]]];
  for (const [label, order] of orders) {
    const a = restoredWorld(order, [{ id: 'mob_sheep#1', x: 151.5, y: 100.5 }]);
    eq(homeOf(a, 'mob_sheep#1').x, near.x, `★[${label}] 离 near 1 格、离 other 9 格(都在拴绳里)⇒ 认领 near`);

    /* 两只、各一个名额:近的先被占满之后,另一只去够得着的别处。 */
    const b = restoredWorld(order, [
      { id: 'mob_sheep#1', x: 151.5, y: 100.5 },
      { id: 'mob_sheep#2', x: 153.5, y: 100.5 },
    ]);
    eq([homeOf(b, 'mob_sheep#1').x, homeOf(b, 'mob_sheep#2').x].sort((p, q) => p - q), [near.x, other.x],
      `★[${label}] 两只各占一个营地的名额,不会两只挤同一个`);
    eq(b.listWildlife().length, 2, `★[${label}] 两个营地都满了 ⇒ 没有再补`);
  }
});

report('WS-FND-219');
