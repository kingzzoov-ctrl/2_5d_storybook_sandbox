/**
 * WS-FND-220 · 营地补员不绕过刷怪的闸门。
 *
 * 守的是:营地只决定「刷在哪、刷什么」,补员仍要过 `decideSpawn` 的既有规则 —— 安全区、群系硬上限、夜行门、
 * 光照抑制(路灯)、阻挡(物件占着的格子)。WS-FND-201 只钉「有营地、分层合规、补员有冷却」:
 * 删掉 `trySpawnCampMob` 里的 `canSpawn` 一行它照样全绿(2026-11-28 独立审查读码指出;
 * 改坏验证 `/root/review/.tools/mutate_restock.py` 先证实了这一点,再由本套件补上)。
 *
 * 改坏验证(13 个缺陷)第一轮有 4 个存活,处置如下:
 *   · 补判据:落点不避同格刚体(C07)⇒ FND220-7;房间号恒空、安全区半径不随房间配置变(C10)⇒ FND220-6;
 *     roll 恒为 1、软上限阻尼永不生效(C12)⇒ FND220-8(注入常数 rng:roll < 0.5 挡、≥ 0.5 放,两头都钉)。
 *   · 等价变异,不补:全局计数恒报 0(C03)。记账口径下全局计数 = 各群系账之和,而八个群系硬上限之和(111)
 *     小于 GLOBAL_MOB_CAP(200),这条闸在补员路径上够不着;这个前提由 FND220-2 的第一条断言守着 ——
 *     哪天硬上限之和 ≥ 全局上限,那条先红,C03 就不再等价、要补判据。
 *
 * 观测口径:逐快帧记下每只怪**第一次出现**时的位置。补员发生在慢帧末尾,而同一帧的 AI 已经跑完,
 * 所以新实例出现的那一帧里站的就是刷出点(之后它会闲逛、被宿主夹在区边,不能拿后来的位置判落点)。
 * FND220-1 的前置断言钉着这条:每个刷出点都恰是营地某个落脚格的格心。
 *
 * 每个场景都带一个「没有这道闸要拦的东西」的对照组:对照组必须照常刷满,否则「0 只」可能只是场景没通。
 *
 * 运行:`tsx tests/WS-FND-220-camp-restock-gates.test.ts`(Node 22 不能直接跑 .ts)
 */
import { DamageKind } from '../server/src/mobs/behaviors.ts';
import { CAMP_LEASH, type MobCamp } from '../server/src/mobs/camps.ts';
import {
  BIOME_SPAWN, GLOBAL_MOB_CAP, STREET_LAMP_ID, TOWN_SAFE_RADIUS, isInsideSafeRadius, setTownRadiusProvider,
} from '../server/src/mobs/spawner.ts';
import { FAST_PER_SLOW, WorldSim, type WorldSimOptions } from '../server/src/sim/world_sim.ts';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { DT } from '../shared/types/physics.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const SIZE = 200;
/** 营地圆心(格心)= 整数格 (150,100) 的中心;落脚格是以它为心、半径 6 的整数格圆盘。 */
const CAMP_AT = { x: 150.5, y: 100.5 };
/** 离营地 25.5 < 唤醒距离 38(营地醒着),又 ≥ 10(补员落点不贴脸)。 */
const PLAYER = { x: 125, y: 100 };
/** 镇心挪到角落:默认的世界正中会让 24 格安全区罩住营地。 */
const FAR_TOWN = { x: 10, y: 10 };
/** 1 游戏小时的快帧数(一天 1200 秒 ÷ 24 ÷ DT = 1600)。 */
const FRAMES_PER_HOUR = WorldSim.WORLD_DAY_SEC / 24 / DT;

/** 以 (cx,cy) 为心、半径 r 的整数格圆盘。 */
function disc(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) if (dx * dx + dy * dy <= r * r) out.push([cx + dx, cy + dy]);
  }
  return out;
}

/** 一个层 0 的营地:3 个同物种名额,群系 MEADOW(硬上限 / 软上限取自 `BIOME_SPAWN`)。 */
function campOf(mobId: string): MobCamp {
  return {
    id: 'camp_gate', tier: 0, region: 'meadow', biome: 'MEADOW', x: CAMP_AT.x, y: CAMP_AT.y, radius: 6,
    leash: CAMP_LEASH[0], roster: [{ mobId, count: 3 }], cells: disc(150, 100, 6),
  };
}

/** 单落脚格(整数格 (150,100))、单名额的营地:能不能补只看这一格,没有别的随机性。 */
function oneSeatCamp(mobId: string): MobCamp {
  return { ...campOf(mobId), cells: [[150, 100]], roster: [{ mobId, count: 1 }] };
}

function worldOf(
  camp: MobCamp, town: { x: number; y: number } = FAR_TOWN, extra: Partial<WorldSimOptions> = {},
): WorldSim {
  const sim = new WorldSim({ sizeCells: SIZE, townCenter: town, camps: [camp], seed: 7, rng: mulberry32(7), ...extra });
  sim.addPlayer('p1', PLAYER.x, PLAYER.y);
  return sim;
}

interface Seen {
  id: string;
  mobId: string;
  x: number;
  y: number;
}

/** 推进 `slowTicks` 个慢帧,返回这段时间里**新出现**的怪(调用前已在场的不算),位置 = 第一次被看见时的位置 = 刷出点。 */
function recordSpawns(sim: WorldSim, slowTicks: number): Seen[] {
  const known = new Set(sim.listWildlife().map((w) => w.id));
  const out: Seen[] = [];
  for (let i = 0; i < slowTicks * FAST_PER_SLOW; i += 1) {
    sim.tick();
    for (const w of sim.listWildlife()) {
      if (known.has(w.id)) continue;
      known.add(w.id);
      out.push({ id: w.id, mobId: w.mobId, x: w.x, y: w.y });
    }
  }
  return out;
}

function isCampCell(camp: MobCamp, s: Seen): boolean {
  return camp.cells.some(([cx, cy]) => cx + 0.5 === s.x && cy + 0.5 === s.y);
}

/**
 * 在离营地、离玩家都 ≥ 43 格的地方放 n 只野猪,记到 MEADOW 的群系账上(它们只是占账,与营地不相干)。
 * 不要指望 AOI 让它们「睡着定在原地」:WorldSim 里怪自己的刚体也在 AOI 的玩家表里,怪永远醒着(G12,营地之前的基线就这样),
 * 它们会在原地闲逛 —— 探针实测 60 秒只走几格,走不到营地、也走不到玩家身边。
 */
function orphans(sim: WorldSim, n: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const id = `mob_boar#${900 + i}`;
    sim.addMob(id, 'MEADOW', 90.5 + (i % 10) * 2, 140.5 + Math.floor(i / 10) * 2);
    ids.push(id);
  }
  return ids;
}

/* ═════════════════════ 判据 ═════════════════════ */

test('FND220-1 安全区:营地圈整个罩在安全区里 ⇒ 一只都不补;只露出圈边几格 ⇒ 只在露出的格子里补', () => {
  const sheep = campOf('mob_sheep');

  const free = recordSpawns(worldOf(sheep), 60);
  eq(free.length, 3, '前置:镇子在角落、营地不受安全区影响 ⇒ 刷满 3 只(场景本身是通的)');
  ok(free.every((s) => isCampCell(sheep, s)), '前置:每个刷出点都是营地某个落脚格的格心(观测口径成立)');

  const covered = recordSpawns(worldOf(sheep, { x: 150.5, y: 100.5 }), 60);
  eq(covered.length, 0, '★ 营地圈整个在安全区里 ⇒ 一只都不补(绕过 canSpawn:照刷 3 只)');

  /* 区的西缘(x = 145.5)正好切过营地圈:圈里只有最西边的几格在区外。 */
  const edge = { x: 169.5, y: 100.5 };
  const inZone = (x: number, y: number): boolean => isInsideSafeRadius(x, y, edge.x, edge.y, TOWN_SAFE_RADIUS);
  const outsideCells = sheep.cells.filter(([cx, cy]) => !inZone(cx + 0.5, cy + 0.5)).length;
  ok(outsideCells > 0 && outsideCells < sheep.cells.length / 4,
    `前置:圈里只有一小部分格子在区外(${outsideCells} / ${sheep.cells.length} 格)`);
  const sliver = recordSpawns(worldOf(sheep, edge), 60);
  eq(sliver.length, 3, '★ 露出的几格够用 ⇒ 仍补满 3 只(不是把整个营地一刀切掉)');
  eq(sliver.filter((s) => inZone(s.x, s.y)).map((s) => s.id), [], '★ 没有一只刷在安全区里');
  const would = free.filter((s) => inZone(s.x, s.y)).length;
  ok(would > 0, `对照:没有这片安全区时,同一个营地确实会刷进那片区域(${would} / 3 只)`);
});

test('FND220-2 群系硬上限:群系名额占满 ⇒ 营地补不上;空出一个 ⇒ 恰好补一只;再空出两个 ⇒ 恰好补两只', () => {
  const cap = BIOME_SPAWN['MEADOW']!.hardCap;
  const hardSum = Object.values(BIOME_SPAWN).reduce((sum, cfg) => sum + cfg.hardCap, 0);
  ok(hardSum < GLOBAL_MOB_CAP,
    `前提:各群系硬上限之和 ${hardSum} < 全局上限 ${GLOBAL_MOB_CAP} ⇒ 补员路径上群系账先到顶、全局计数够不着(改坏验证 C03 因此是等价变异)`);
  const sheep = campOf('mob_sheep');
  const sim = worldOf(sheep);
  const ids = orphans(sim, cap);
  eq(sim.spawner.state.biomeCounts.get('MEADOW'), cap, `前置:群系账记满(${cap} 只)`);

  const a = recordSpawns(sim, 60);
  eq(a.length, 0, `★ 群系已有 ${cap} 只(= 硬上限)⇒ 营地一只都补不上`);
  eq(sim.spawner.state.biomeCounts.get('MEADOW'), cap, '群系计数没有被越过');

  sim.damageMob(ids[0]!, 9999, DamageKind.PHYSICAL, 0);
  const b = recordSpawns(sim, 60);
  eq(b.map((s) => s.mobId), ['mob_sheep'], '★ 空出一个名额 ⇒ 恰好补上一只(不是 3 只,也不是 0 只)');
  eq(sim.listWildlife().length, cap, `群系回到 ${cap} 只,没有超`);

  sim.damageMob(ids[1]!, 9999, DamageKind.PHYSICAL, 0);
  sim.damageMob(ids[2]!, 9999, DamageKind.PHYSICAL, 0);
  const c = recordSpawns(sim, 60);
  eq(c.length, 2, '★ 再空出两个名额 ⇒ 恰好再补两只(营地的 3 个名额至此全满)');
  eq(sim.listWildlife().length, cap, `群系仍是 ${cap} 只`);
  eq(sim.spawner.state.biomeCounts.get('MEADOW'), cap, '群系账与在场只数一致');
});

test('FND220-3 夜行门:夜行物种的营地一整个白天都补不出来、天黑才补满;昼行物种不受影响', () => {
  const diurnal = recordSpawns(worldOf(campOf('mob_sheep')), 60);
  eq(diurnal.length, 3, '前置:同一个营地放昼行的绵羊,白天照样刷满(营地醒着、名额空着,「0 只」不是场景没通)');

  const sim = worldOf(campOf('mob_tanuki'));
  let mostByDay = 0;
  for (let h = 0; h < 12; h += 1) {                           /* 06:00 → 18:00,每过一个钟头看一眼 */
    sim.advance(FRAMES_PER_HOUR);
    mostByDay = Math.max(mostByDay, sim.listWildlife().length);
  }
  ok(Math.abs(sim.hourOfDay() - 18) < 1e-6, `前置:走到了 18:00(世界钟 ${sim.hourOfDay().toFixed(3)} 点)`);
  ok(!sim.isNightNow(), '前置:18:00 还是白天');
  eq(mostByDay, 0, '★ 整个白天一只夜行怪都补不出来(绕过夜行门:06:00 起就刷满)');
  sim.advance(2 * FRAMES_PER_HOUR);                           /* 18:00 → 20:00 */
  ok(sim.isNightNow(), '前置:20:00 是夜里');
  eq(sim.listWildlife().map((w) => w.mobId), ['mob_tanuki', 'mob_tanuki', 'mob_tanuki'], '★ 天黑之后补满 3 只');
});

test('FND220-4 光照抑制:路灯照着的格子补不出怪(玩家在营地旁立路灯,能把营地「熄」掉)', () => {
  const sheep = campOf('mob_sheep');
  const lamps: [number, number][] = [[147, 100], [153, 100]];
  /* 路灯半径 5;被抑制的格子到路灯的真实距离都 < 4 的一定在内(判定按取整坐标,边缘有 1 格的偏差,所以只钉 4)。 */
  const lit = (s: Seen): boolean => lamps.some(([lx, ly]) => Math.hypot(s.x - 0.5 - lx, s.y - 0.5 - ly) < 4);

  const sim = worldOf(sheep);
  for (const [lx, ly] of lamps) sim.setCell(lx, ly, { obj: STREET_LAMP_ID });
  const gated = recordSpawns(sim, 60);
  eq(gated.filter(lit).map((s) => s.id), [], '★ 没有一只刷在路灯 4 格以内');

  const control = recordSpawns(worldOf(sheep), 60);
  eq(control.length, 3, '前置:没立路灯时刷满 3 只');
  ok(control.some(lit), '对照:没立路灯时,同一个营地确实会刷进那片格子');
});

test('FND220-5 阻挡:被物件占着的格子补不出怪;刷出点只落在没被占的格子', () => {
  const sheep = campOf('mob_sheep');
  const keep = new Set(['146,100', '154,100']);
  const sim = worldOf(sheep);
  for (const [cx, cy] of sheep.cells) if (!keep.has(`${cx},${cy}`)) sim.setCell(cx, cy, { obj: 101 });
  const seen = recordSpawns(sim, 60);
  ok(seen.length >= 2, `前置:两个空格都用上了(刷出 ${seen.length} 只)`);
  eq(seen.filter((s) => !keep.has(`${s.x - 0.5},${s.y - 0.5}`)).map((s) => s.id), [],
    '★ 每只的刷出点都在没被占的两格里(绕过 canSpawn:落在树里)');
});

test('FND220-6 安全区半径随房间配置变:补员认的是配置里的那个圈(调大 / 调小都对),不是写死的 24', () => {
  const ROOM = 'r_fnd220_radius';
  const sheep = campOf('mob_sheep');
  const radiusOf = (r: number) => (id: string): number => (id === ROOM ? r : TOWN_SAFE_RADIUS);
  /* 与 `index.ts` 的装配同一条路:半径经 `setTownRadiusProvider` 注入、按房间号取(`MODIFY_TOWN` 改的就是它)。 */
  const spawnsWith = (town: { x: number; y: number }, provider: ((id: string) => number) | null): Seen[] => {
    setTownRadiusProvider(provider);
    try {
      return recordSpawns(worldOf(sheep, town, { roomId: ROOM }), 60);
    } finally {
      setTownRadiusProvider(null);
    }
  };

  /* 调大:镇心在营地东边 32 格,营地的落脚格离镇心 26..38 格 —— 默认的 24 格圈够不着,配成 40 格就整个罩住。 */
  const east = { x: 182.5, y: 100.5 };
  eq(spawnsWith(east, null).length, 3, '前置:没装提供者 ⇒ 默认 24 格,够不着营地 ⇒ 刷满 3 只(场景是通的)');
  eq(spawnsWith(east, radiusOf(40)).length, 0,
    '★ 配成 40 格 ⇒ 营地整个在区里 ⇒ 一只都不补(房间号恒空 ⇒ 退回默认 24 格:照刷 3 只)');

  /* 调小:镇心就在营地圆心。默认 24 格罩住整个营地,配成 1 格只罩住圆心和它上下左右四格。 */
  const centre = { x: CAMP_AT.x, y: CAMP_AT.y };
  eq(spawnsWith(centre, null).length, 0, '前置:没装提供者 ⇒ 默认 24 格罩住整个营地 ⇒ 一只都不补');
  const small = spawnsWith(centre, radiusOf(1));
  eq(small.length, 3, '★ 配成 1 格 ⇒ 圈外的落脚格照常补满 3 只(房间号恒空 ⇒ 退回默认 24 格:一只都补不出)');
  eq(small.filter((s) => isInsideSafeRadius(s.x, s.y, centre.x, centre.y, 1)).map((s) => s.id), [],
    '★ 没有一只刷在那 1 格的圈里');
});

test('FND220-7 同格有别的刚体:落脚格被占着就不补(不叠在一起刷);占着的没了 ⇒ 那一格照常补', () => {
  /* 单落脚格、单名额:能不能补只看这一格有没有被占,没有别的随机性。
     占位的是一个裸刚体(不进怪的宿主、不闲逛):补员的落点判定看的是物理世界的 `occupantsAt`,
     与占位的是玩家、别的怪还是箱子无关。用裸刚体还避开了另一层:怪闲逛时运行时位置在动、刚体留在原格
     (探针实测:野猪闲逛 60 个慢帧,运行时位置离原格 3 格多,刚体始终在原格),拿 `listWildlife` 的坐标判占格会判错(GAME-VISION 的 G11:怪的刚体不跟着怪走,营地之前就有)。 */
  const sim = worldOf(oneSeatCamp('mob_sheep'));
  sim.physics.spawn('crate#1', { x: CAMP_AT.x, y: CAMP_AT.y, z: 0 });
  eq(sim.physics.occupantsAt(150, 100), ['crate#1'], '前置:占位的刚体就在营地唯一的落脚格里');

  const a = recordSpawns(sim, 60);
  eq(a.length, 0, '★ 唯一的落脚格被别的刚体占着 ⇒ 一只都不补(不避同格刚体:叠在它身上刷出来)');
  eq(sim.spawnCellClash, 0, '没有记过「同格叠放」');
  eq(sim.physics.occupantsAt(150, 100), ['crate#1'], '前置:这 60 个慢帧里占位的刚体一直在,「0 只」确实是它挡的');

  eq(sim.physics.remove('crate#1'), true, '前置:占位的刚体撤走了');
  const c = recordSpawns(sim, 60);
  eq(c.map((x) => `${x.mobId}@${x.x},${x.y}`), [`mob_sheep@${CAMP_AT.x},${CAMP_AT.y}`],
    '★ 占位的撤走 ⇒ 同一个营地在那一格补上一只(「0 只」不是营地没醒 / 场景没通)');
});

test('FND220-8 软上限阻尼:群系账到软上限后,补员过不过看注入的 rng(roll < 0.5 挡、≥ 0.5 放);账没到软上限不受影响', () => {
  const soft = BIOME_SPAWN['MEADOW']!.softCap;
  /* 单落脚格、单名额:每拍 6 次尝试落在同一格、各取一次 roll,结果只由 roll 决定;rng 是常数,没有别的随机性。 */
  const one = oneSeatCamp('mob_sheep');
  const spawned = (roll: number, held: number): number => {
    const sim = worldOf(one, FAR_TOWN, { rng: () => roll });
    orphans(sim, held);
    return recordSpawns(sim, 60).length;
  };
  eq(spawned(0.25, soft - 1), 1, '前置:账在软上限之下 ⇒ 不阻尼,roll 再小也补得出来(场景是通的)');
  eq(spawned(0.25, soft), 0, '★ 账到软上限、roll < 0.5 ⇒ 一只都补不出(roll 恒为 1:照补)');
  eq(spawned(0.75, soft), 1, '★ 账到软上限、roll ≥ 0.5 ⇒ 补得出来(roll 恒为 0:补不出)');
});

report('WS-FND-220');
