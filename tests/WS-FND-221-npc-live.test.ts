/**
 * WS-FND-221 · 活 NPC 适配器:镇里的 NPC 会走动(第二波第一刀)。
 *
 * 守的是:把快脑内核(`npc_sim.ts`,WS-FND-209)接到世界的**最窄一层** —— 只给世界的五个读口
 * (地图边长 / 镇心 / 镇半径 / 玩家位置 / 阻挡),采集、狩猎、合成端口先一律返回「没有」,
 * 所以这一刀只有巡逻、歇脚、走近玩家,不碰物品守恒。
 *
 * 判据都对**玩家屏幕上多了什么**:
 *   1 NPC 真的会走(离出生点走出去)            ⇒ 否则屏幕上还是一排站桩的立牌
 *   2 8Hz 门控:快帧 32Hz 里只有每 4 帧动一次    ⇒ 否则快脑按快帧跑,CPU 翻 4 倍、速度也翻 4 倍
 *   3 确定性:同种子同帧数位置哈希一致           ⇒ 否则读档 / 回放对不上
 *   4 不出图、不踩阻挡格                         ⇒ 否则立牌站在水里 / 墙里
 *   5 离所有玩家 48 格外的 NPC 不走位(LOD)       ⇒ 否则全图 NPC 都在烧 CPU,而没人看得见
 *   6 活坐标判距:NPC 走开之后,对话判距跟着走     ⇒ 否则「看得见的人」和「能说话的人」不在一处
 *   7 positions() 与名册同序、返回副本            ⇒ 下行编码按这个顺序,外面改它不许改到内部
 *   8 世界读数是坏的(玩家坐标 NaN)也不毒化 NPC    ⇒ 端口是世界给的,不能假定它永远守规矩
 */
import { createNpcLive, NPC_LIVE_TICK_HZ, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { POS_SCALE } from '../shared/net/delta.ts';

const SIZE = 160;
const TOWN = { x: 80, y: 80 };

/** 六位居民,站在镇心周围;id 不在真名册里也行(职业走 id 哈希兜底)。
 *  声明顺序故意不是字典序:FND221-7 才分得出「名册序」和「id 字典序」(内核按 npcId 字典序载入)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_t_c', 80, 86], ['npc_t_a', 76, 78], ['npc_t_f', 80, 72],
  ['npc_t_b', 84, 82], ['npc_t_e', 86, 76], ['npc_t_d', 74, 84],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number },
  lines: ['一', '二', '三'],
}));

/** 假世界:一道墙(x 在 [66,68)、y 在 [70,90))+ 一片湖(y ≥ 100),玩家位置可换。 */
function worldOf(players: () => readonly { id: string; x: number; y: number }[]): NpcLiveWorld {
  return {
    mapSize: () => SIZE,
    townCenter: () => TOWN,
    townRadius: () => 20,
    players,
    blocked: (x, y) => {
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return true;
      if (x >= 66 && x < 68 && y >= 70 && y < 90) return true;
      return y >= 100;
    },
  };
}

const NEAR_PLAYER = () => [{ id: 'p1', x: 80, y: 80 }];
const FAR_PLAYER = () => [{ id: 'p1', x: 159, y: 159 }];

const frames = (seconds: number): number => Math.round(seconds * TICK_HZ);
const snap = (l: ReturnType<typeof createNpcLive>): string => JSON.stringify(l.positions());

function run(world: NpcLiveWorld, seed: number, seconds: number): { live: ReturnType<typeof createNpcLive>; shots: string[] } {
  const live = createNpcLive(world, DEFS, 'r_fnd221', seed);
  const shots = [snap(live)];
  for (let f = 1; f <= frames(seconds); f += 1) {
    live.tick(f);
    shots.push(snap(live));
  }
  return { live, shots };
}

test('FND221-1 NPC 真的会走:玩家在镇里,60 秒后至少一半居民离出生点走出了 2 格', () => {
  const { live } = run(worldOf(NEAR_PLAYER), 7, 60);
  const home = new Map(DEFS.map((d) => [d.id, d.home]));
  const far = live.positions().filter((p) => {
    const h = home.get(p.id)!;
    return Math.hypot(p.x - (h.x + 0.5), p.y - (h.y + 0.5)) >= 2;
  });
  ok(far.length >= DEFS.length / 2, `只有 ${far.length}/${DEFS.length} 个居民走出了 2 格:${snap(live)}`);
});

test('FND221-2 8Hz 门控:快帧里只有每 4 帧(32Hz ÷ 8Hz)位置才会变,其余帧逐字不变', () => {
  eq(NPC_LIVE_TICK_HZ, 8, 'NPC 快脑的频率(设计文档 8Hz)');
  const { live, shots } = run(worldOf(NEAR_PLAYER), 11, 30);
  /* 内核真的推进的拍数:30 秒 × 8Hz = 240。写成 4Hz 是 120、16Hz 是 480、不门控是 960 —— 位置逐帧对照只管「非整拍不动」,
     管不到「整拍的密度对不对」,所以要数内核自己的 ticks。 */
  eq(live.stats().ticks, NPC_LIVE_TICK_HZ * 30, '30 秒里内核应推进 240 拍(8Hz)');
  const stride = TICK_HZ / NPC_LIVE_TICK_HZ;
  let changedOnDue = 0;
  for (let f = 1; f < shots.length; f += 1) {
    if (f % stride !== 0) {
      eq(shots[f], shots[f - 1], `第 ${f} 帧不是 8Hz 的整拍,位置不该变`);
    } else if (shots[f] !== shots[f - 1]) {
      changedOnDue += 1;
    }
  }
  ok(changedOnDue > 0, '整拍上位置从没变过 ⇒ 门控把所有帧都挡了');
});

test('FND221-3 确定性:同种子同帧数位置哈希一致;换种子不同', () => {
  const a = run(worldOf(NEAR_PLAYER), 5, 20).live;
  const b = run(worldOf(NEAR_PLAYER), 5, 20).live;
  const c = run(worldOf(NEAR_PLAYER), 6, 20).live;
  eq(a.stateHash(), b.stateHash(), '同种子 ⇒ 哈希一致');
  ok(a.stateHash() !== c.stateHash(), '换种子 ⇒ 哈希应不同(否则种子没进决策)');
});

test('FND221-4 不出图、不踩阻挡格:90 秒里每一帧每个居民都站在能站的格子上', () => {
  const w = worldOf(NEAR_PLAYER);
  const live = createNpcLive(w, DEFS, 'r_fnd221', 3);
  const bad: string[] = [];
  for (let f = 1; f <= frames(90); f += 1) {
    live.tick(f);
    if (f % 4 !== 0) continue;
    for (const p of live.positions()) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) bad.push(`${f}:${p.id} 非有限 ${p.x},${p.y}`);
      else if (w.blocked(Math.floor(p.x), Math.floor(p.y))) bad.push(`${f}:${p.id} 踩进阻挡格 ${p.x},${p.y}`);
    }
  }
  eq(bad.slice(0, 5), [], `违规 ${bad.length} 次`);
});

test('FND221-5 LOD:离所有玩家 48 格外的居民不走位(省 CPU,也没人看得见)', () => {
  const { shots } = run(worldOf(FAR_PLAYER), 9, 60);
  eq(shots[shots.length - 1], shots[0], '玩家在 100 格外,60 秒里居民的位置一格都不该动');
});

test('FND221-6 活坐标判距:居民走开后,「谁在我身边」按他现在的位置算,不按出生点', () => {
  const { live } = run(worldOf(NEAR_PLAYER), 7, 60);
  const home = new Map(DEFS.map((d) => [d.id, d.home]));
  const walked = live.positions().find((p) => {
    const h = home.get(p.id)!;
    return Math.hypot(p.x - h.x, p.y - h.y) > 6;
  });
  ok(walked !== undefined, '前提:60 秒后至少有一个居民离出生点超过 6 格');
  const h = home.get(walked!.id)!;
  eq(live.nearestTo(walked!.x, walked!.y, 2.5)?.id, walked!.id, '站在他现在的位置上 ⇒ 他就在身边');
  ok(live.nearestTo(h.x, h.y, 2.5)?.id !== walked!.id, '站在他的出生点上 ⇒ 他已经不在身边了');
  eq(live.nearestTo(Number.NaN, 0, 2.5), null, '非有限坐标 ⇒ 谁都不在身边');
  eq(live.nearestTo(walked!.x, walked!.y, Number.NaN), null, '非有限半径 ⇒ 谁都不在身边');

  /* t0(还没走):位置都是 .5,二进制可精确表示 ⇒ 距离恰好 2.5,边界才测得准。
     t_a 在 (76.5, 78.5);其余居民离 (79, 78.5) 至少 6.2 格,不会抢走这个判定。 */
  const fresh = createNpcLive(worldOf(NEAR_PLAYER), DEFS, 'r_fnd221', 1);
  eq(fresh.nearestTo(79, 78.5, 2.5)?.id, 'npc_t_a', '恰好 2.5 格 ⇒ 含边界,算在身边(与 npcAt 同一口径)');
  eq(fresh.nearestTo(79, 78.5, 2.5 - 1e-9), null, '差一点点不到 ⇒ 不算在身边(开区间写法会在上一行就红)');
  eq(fresh.nearestTo(79, 78.5, Number.POSITIVE_INFINITY), null, '无穷半径不是「全图」,是坏读数 ⇒ 谁都不在身边');
  /* 半径 20 圈住大半个镇:该返回离得最近的 t_f(就站在查询点上),不是名册里排在前面的 t_c。 */
  eq(fresh.nearestTo(80.5, 72.5, 20)?.id, 'npc_t_f', '多人都在半径内 ⇒ 取最近的,不取名册里第一个');
});

test('FND221-7 positions():与名册同序;返回的是副本,外面改它不会改到内部', () => {
  const live = createNpcLive(worldOf(NEAR_PLAYER), DEFS, 'r_fnd221', 1);
  eq(live.positions().map((p) => p.id), DEFS.map((d) => d.id), '顺序 = 名册顺序(下行按它编码,客户端按它对号)');
  const before = snap(live);
  const got = live.positions();
  got[0]!.x = -999;
  got.pop();
  eq(snap(live), before, '改返回值不许影响内部');
  /* 线上口径(下行按它编码)也一样:同序、返回副本。 */
  const wire = live.wirePositions();
  const wireBefore = JSON.stringify(live.wirePositions());
  wire[0]!.x = -999;
  wire.pop();
  eq(JSON.stringify(live.wirePositions()), wireBefore, '线上口径的返回值也是副本');
  eq(live.wirePositions().map((p) => p.id), DEFS.map((d) => d.id), '线上口径同样按名册顺序');
});

test('FND221-8 世界读数是坏的(玩家坐标 NaN / 无穷)也不毒化居民', () => {
  const bad = () => [{ id: 'p1', x: Number.NaN, y: 80 }, { id: 'p2', x: Number.POSITIVE_INFINITY, y: 3 }, { id: 'p3', x: 80, y: 80 }];
  const { live } = run(worldOf(bad), 13, 30);
  for (const p of live.positions()) {
    ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${p.id} 被坏读数毒成了 ${p.x},${p.y}`);
  }
});

test('FND221-9 快脑的钟是毫秒:120 秒里居民至少写回 18 次(写回按 15 秒最短间隔 / 60 秒周期走)', () => {
  /* 钟 = 帧号 × TICK_MS。把帧号直接当毫秒喂进去,钟慢 31 倍:120 秒的世界只走过 3.8 秒的快脑钟,
     写回间隔一次都凑不满。位置、哈希这些判据看不出这个错,只有按「钟」才会变的计数看得出。
     实测:正确的钟 120 秒写回 41 次;下限取 18(每人至少 3 次)只防数量级的错。 */
  const { live } = run(worldOf(NEAR_PLAYER), 7, 120);
  const persists = live.stats().persists;
  ok(persists >= DEFS.length * 3, `120 秒只写回了 ${persists} 次:快脑的钟没按毫秒走`);
});

test('FND221-10 这一刀不动世界:120 秒里没有采集 / 狩猎 / 合成 / 进食,也没有被拒收的端口输出', () => {
  const { live } = run(worldOf(NEAR_PLAYER), 7, 120);
  const s = live.stats();
  eq(
    { harvests: s.harvests, hunts: s.hunts, crafts: s.crafts, meals: s.meals, bad: s.badPortOutputs },
    { harvests: 0, hunts: 0, crafts: 0, meals: 0, bad: 0 },
    '四类端口先一律回答「没有」:居民不许从世界里拿走资源、不许打怪(物品守恒留给后面的一刀)',
  );
  eq(s.ticks, NPC_LIVE_TICK_HZ * 120, '前提:内核确实在跑(没跑也会得到全 0,那样这条判据什么都证明不了)');
});

test('FND221-11 快脑的钟不倒流:帧号回到 0(世界重置 / 读档)后,状态与「一直往下跑」逐字一致', () => {
  /* 世界重置会把帧号清零。若钟直接取 帧号 × TICK_MS,快脑会看到时间倒退:最短停留、写回间隔
     都按「已过去多久」算,倒退之后要等钟追回原来的读数才会再动。
     这里跑 60 秒,让帧号从 1 重新数 60 秒,与「连续跑 120 秒」比 —— 两边驱动的次数相同,
     钟也该相同;1920 是 4 的倍数,所以 8Hz 的整拍对得上。 */
  const w = worldOf(NEAR_PLAYER);
  const rewound = createNpcLive(w, DEFS, 'r_fnd221', 7);
  for (let f = 1; f <= frames(60); f += 1) rewound.tick(f);
  for (let f = 1; f <= frames(60); f += 1) rewound.tick(f);
  const straight = createNpcLive(w, DEFS, 'r_fnd221', 7);
  for (let f = 1; f <= frames(120); f += 1) straight.tick(f);
  eq(rewound.stats().ticks, NPC_LIVE_TICK_HZ * 120, '重置后内核仍然每拍都推进');
  eq(rewound.stateHash(), straight.stateHash(), '帧号回绕不改变快脑的钟 ⇒ 状态与连续跑一致');
});

test('FND221-12 线上口径:出生时线上坐标 = 名册 home(格角整数),走动后 ≈ 内核坐标 − 0.5 且落在下行定点格上;判距也按这个口径', () => {
  /* 内核坐标是格心(出生点 = home + 0.5);线上与对话判距沿用名册的口径(home 是整数格,立牌画在 +0.5)。
     两端都按线上口径算距离,「提示能说话」与「按下去不被拒」才在同一个半径上。 */
  const fresh = createNpcLive(worldOf(NEAR_PLAYER), DEFS, 'r_fnd221', 1);
  eq(
    fresh.wirePositions().map((p) => `${p.id}@${p.x},${p.y}`),
    DEFS.map((d) => `${d.id}@${d.home.x},${d.home.y}`),
    '还没走动:线上坐标逐个等于名册 home',
  );
  const { live } = run(worldOf(NEAR_PLAYER), 7, 60);
  const kernel = new Map(live.positions().map((p) => [p.id, p]));
  for (const w of live.wirePositions()) {
    const k = kernel.get(w.id)!;
    /* 差不超过半个量化格;且恰好落在 1/1024 的格上(客户端解码出的就是这个数,服务端判距读它才与客户端同一个值)。 */
    ok(Math.abs(w.x - (k.x - 0.5)) <= 0.5 / POS_SCALE + 1e-12 && Math.abs(w.y - (k.y - 0.5)) <= 0.5 / POS_SCALE + 1e-12,
      `${w.id} 线上坐标应≈内核坐标 − 0.5:线上 ${w.x},${w.y} 内核 ${k.x},${k.y}`);
    ok(Number.isInteger(w.x * POS_SCALE) && Number.isInteger(w.y * POS_SCALE), `${w.id} 线上坐标没落在 1/${POS_SCALE} 的定点格上:${w.x},${w.y}`);
  }
  /* 边界:t_a 的 home 是 (76,78);查询点离它恰好 2.5(线上口径),含边界。 */
  eq(fresh.nearestWire(78.5, 78, 2.5)?.id, 'npc_t_a', '线上口径恰好 2.5 ⇒ 在身边');
  eq(fresh.nearestWire(78.5, 78, 2.5 - 1e-9), null, '差一点点 ⇒ 不在身边');
  const hit = fresh.nearestWire(76, 78, 2.5);
  eq([hit?.x, hit?.y], [76, 78], '返回的坐标也是线上口径(与 home 一致)');
  eq(fresh.nearestWire(Number.NaN, 78, 2.5), null, '非有限读数 ⇒ null');
});

test('FND221-13 超出人口硬帽的居民不载入内核:留在出生点,内核口径 = home + 0.5,线上口径 = home', () => {
  /* 内核只载入 npcId 字典序前 LIVING_NPC_MAX_ACTIVE(24)位。名册 26 人时,最后两位(x24 / x25)不进内核,
     适配器要自己给他们一个位置:出生点。这条分支 6 人名册走不到,所以单独造一份超员名册。 */
  const big: NpcDef[] = Array.from({ length: LIVING_NPC_MAX_ACTIVE + 2 }, (_, i) => ({
    id: `npc_x${String(i).padStart(2, '0')}`, name: `居民${i}`,
    home: { x: 60 + (i % 6) * 4, y: 62 + Math.floor(i / 6) * 4 }, lines: ['一', '二', '三'],
  }));
  const live = createNpcLive(worldOf(NEAR_PLAYER), big, 'r_fnd221_big', 2);
  for (let f = 1; f <= frames(30); f += 1) live.tick(f);
  eq(live.positions().length, big.length, '超员名册也要为每个居民报一个位置(下行按名册条数编码)');
  const left = big.slice(LIVING_NPC_MAX_ACTIVE);
  eq(left.map((d) => d.id), ['npc_x24', 'npc_x25'], '前提:被挡下的是字典序最后两位');
  for (const d of left) {
    const k = live.positions().find((p) => p.id === d.id)!;
    const w = live.wirePositions().find((p) => p.id === d.id)!;
    eq([k.x, k.y], [d.home.x + 0.5, d.home.y + 0.5], `${d.id} 没载入内核 ⇒ 内核口径留在 home + 0.5`);
    eq([w.x, w.y], [d.home.x, d.home.y], `${d.id} 没载入内核 ⇒ 线上口径 = home`);
  }
  eq(live.stats().ticks, NPC_LIVE_TICK_HZ * 30, '前提:内核确实在跑');
});

report('WS-FND-221');
