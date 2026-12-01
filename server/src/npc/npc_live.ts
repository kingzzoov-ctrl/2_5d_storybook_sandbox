/**
 * 活 NPC 适配器(第二波第一刀,WS-FND-221):把快脑内核(`npc_sim.ts`)接到世界的**最窄一层**。
 *
 * ## 世界口:五个读口 + 两个可选的采集口 + 两个可选的经济口 + 三个可选的狩猎口
 * 内核对世界的全部认知是 `NpcWorldPort`(十一个方法)。居民会走动只需要五样东西:
 * 地图边长、镇心、镇半径、玩家位置、阻挡(WS-FND-221)。
 * ★ WS-FND-232 起,世界还可以再给两个**可选**的采集口(`resourceAt` / `harvestCell`):
 * 两个都给 ⇒ 居民真的去砍树 / 采集(目标选择、预订、出货见 `harvest_scan.ts`),物品经内核的
 * `receive` 进居民库存;少给任何一个 ⇒ 采集端口回答「没有」,与 WS-FND-221 逐位相同。
 * ★ WS-FND-241 起,世界还可以再给两个**可选**的经济口(`recipes` / `foodValue`,表见 `resident_economy.ts`):
 * 各自独立 —— 给了 `recipes` ⇒ 居民会把库存里的料合成半成品 / 料理(内核扣料、加成品,守恒由内核保证);
 * 给了 `foodValue` ⇒ 饿了会吃库存里能吃的东西;不给 ⇒ 各自回答「没有配方」/「0」,与此前逐位相同。
 * ★ WS-FND-240 起,世界还可以再给三个**可选**的狩猎口(`mobsWithin` / `mobOf` / `slayMob`,目标选择、预订与胜负见 `hunt_scan.ts`):
 * 三个都给 ⇒ 居民会去打怪,战利品经内核的 `receive` 进居民库存;少给任何一个 ⇒ 狩猎端口回答「没有」(找不到怪),
 * 与此前逐位相同。采集那一类的资源会不会被采空,由世界的再生队列(WS-FND-229)兜住;怪被居民打死后由营地补员
 * (45 秒后补一只)兜住,所以居民不会把一个营地打光。
 *
 * ## 谁来调、多久调一次
 * 调用方每个**快帧**(32Hz)调一次 `tick(frame)`;本层用 `mobs/host.ts#tickDueAtRate`
 * (全仓唯一的速率量化器)只在每 4 帧放行一次 ⇒ 内核真正跑 8Hz(设计文档的快脑频率)。
 * 不放行的帧里位置**逐字不变**:下行与对话判距读的都是同一份缓存,两边永远是同一个位置。
 *
 * ## 为什么位置走缓存
 * `NpcSim.agentViews()` 每次对每个居民读一次库存,只供观测;下行与对话判距每帧都要位置,
 * 所以在内核真的走过一步之后刷新一次缓存(8Hz),其余时间只读缓存。
 *
 * ## 确定性
 * 不读 `Date.now` / `Math.random`:随机 = 由 `seed` 播的 mulberry32;时间 = 本层自己数的拍数 × `NPC_TICK_MS`。
 * 钟不取帧号:世界重置 / 读档会把帧号清零,快脑的最短停留、写回间隔都按「已过去多久」算,钟倒流就会卡住。
 * 同种子同拍数 ⇒ 位置与内核状态哈希逐字一致(读档 / 回放对得上)。

 * ## 两套坐标
 * 内核坐标是**格心**(出生点 = `home + 0.5`);线上下行与对话判距沿用名册口径(`home` 是整数格角,立牌画在 +0.5)。
 * `positions()` / `nearestTo()` 是内核口径;`wirePositions()` / `nearestWire()` 是线上口径(内核 − 0.5,再落到下行编码的
 * 1/1024 定点格上:服务端判距读的数与客户端解码出的数逐位相同,2.5 格的边界两端不会差半个量化格)。
 * 下行和对话判距只许用线上这一对,两端才在同一个半径上:提示能说话、按下去不被拒。
 *
 * ## 存储
 * 本刀用内存参考实现(`createMemoryLivingWorldStore`):居民的位置进程内续跑,重启后从名册重来。
 * 接 SQLite 周期存档是后面单独的一刀。
 */

import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { tickDueAtRate } from '../mobs/host.ts';
import { dequantizePos, quantizePos } from '../../../shared/net/delta.ts';
import type { NpcDef } from './defs.ts';
import { createHarvestScanner, type HarvestRead, type HarvestReservation } from './harvest_scan.ts';
import { createHuntScanner, type HuntRead, type HuntReservation } from './hunt_scan.ts';
import type { ItemStack } from './livingworld_types.ts';
import {
  NPC_TICK_HZ, NPC_TICK_MS, createNpcSim, seedNpcsFromDefs,
  type NpcRecipe, type NpcSimStats, type NpcWorldPort,
} from './npc_sim.ts';

/** 快脑的运行频率(Hz);与内核的 `NPC_TICK_HZ` 同值,在这里再导出一份是因为调用方只认本模块。 */
export const NPC_LIVE_TICK_HZ = NPC_TICK_HZ;

/**
 * 世界要提供的五个读口(`NpcWorldPort` 的子集),外加两个**可选**的采集口(WS-FND-232):
 * 两个都给 ⇒ 采集端口接通;少给任何一个 ⇒ 采集端口回答「没有」。
 * 再加两个**可选**的经济口(WS-FND-241):`recipes` / `foodValue` 各自独立,不给 ⇒ 回答「没有配方」/「0」。
 * 再加三个**可选**的狩猎口(WS-FND-240):`mobsWithin` / `mobOf` / `slayMob` 三个都给 ⇒ 狩猎端口接通;
 * 少给任何一个 ⇒ 狩猎端口回答「没有」(找不到怪、打不赢)。
 */
export type NpcLiveWorld =
  & Pick<NpcWorldPort, 'mapSize' | 'townCenter' | 'townRadius' | 'players' | 'blocked'>
  & Partial<Pick<HarvestRead, 'resourceAt' | 'harvestCell'>>
  & Partial<Pick<NpcWorldPort, 'recipes' | 'foodValue'>>
  & Partial<Pick<HuntRead, 'mobsWithin' | 'mobOf' | 'slayMob'>>;

export interface NpcLivePosition {
  id: string;
  x: number;
  y: number;
}

export interface NpcLive {
  /** 每个快帧调一次;只在 8Hz 的整拍上真的推进内核。 */
  tick(frame: number): void;
  /** 居民当前位置,**按名册顺序**(下行按它编码、客户端按它对号)。返回副本,改它不会改到内部。 */
  positions(): NpcLivePosition[];
  /** 离 `(x, y)` 最近、且在 `radius`(含边界)以内的居民;读数不是有限数 ⇒ `null`。 */
  nearestTo(x: number, y: number, radius: number): NpcLivePosition | null;
  /** 同 `positions()`,但是**线上口径**(格角:内核 − 0.5);下行按它编码。 */
  wirePositions(): NpcLivePosition[];
  /** 同 `nearestTo()`,但按线上口径判距、返回线上坐标;对话判距用它。 */
  nearestWire(x: number, y: number, radius: number): NpcLivePosition | null;
  /** 玩家搭话成功:这位居民站住 `NPC_TALK_HOLD_MS`;没有这个居民 ⇒ `false`。 */
  engage(npcId: string): boolean;
  /** 内核状态哈希(确定性判据用)。 */
  stateHash(): string;
  /** 内核统计的只读副本:判据用它数「内核真的推进了几拍」「端口有没有出过货」。 */
  stats(): NpcSimStats;
  /**
   * 某位居民的库存(★ WS-FND-232 只读口):按 itemId 升序的副本,没有这个居民 / 空库存 ⇒ `[]`。
   * 居民库存目前是内存库,进程重启即清空(存档接线是后面单独的一刀);判据与观测靠它对账。
   */
  inventoryOf(npcId: string): ItemStack[];
  /** 采集预订表的只读副本((y, x) 升序;没接采集口 ⇒ `[]`):判据用它证明「两位居民不挑同一格」。 */
  harvestReservations(): HarvestReservation[];
  /** 狩猎预订表的只读副本(按 mobKey 升序;没接狩猎口 ⇒ `[]`):判据用它证明「两位居民不挑同一只」与到期点跟着内核的钟走。 */
  huntReservations(): HuntReservation[];
}

/**
 * 确定性 PRNG(mulberry32)。与 `shared/testing/harness.ts`、`sim/world_sim.ts` 的实现位级一致;
 * 这里自带一份:生产代码不 import 测试桩,也不为八行函数去 import 一万多行的编排层(接线后会成环)。
 */
function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NO_RECIPES: readonly NpcRecipe[] = [];

/** 内核坐标(格心)到线上坐标(格角)的偏移。 */
const WIRE_OFFSET = 0.5;

/** 落到下行编码的定点格上(`quantizePos` / `dequantizePos` 与 NPC 帧同一口径,不另立一种取整)。 */
function onWireGrid(v: number): number {
  return dequantizePos(quantizePos(v));
}

/** 离 `(x, y)` 最近、且在 `radius`(含边界)以内的一项;读数不是有限数 ⇒ `null`。返回副本。 */
function nearestIn(list: readonly NpcLivePosition[], x: number, y: number, radius: number): NpcLivePosition | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return null;
  let best: NpcLivePosition | null = null;
  let bestD = Infinity;
  for (const p of list) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= radius && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best === null ? null : { ...best };
}

export function createNpcLive(
  world: NpcLiveWorld,
  defs: readonly NpcDef[],
  roomId: string,
  seed: number,
): NpcLive {
  const store = createMemoryLivingWorldStore();
  const rng = rngOf(seed);
  seedNpcsFromDefs(store, defs, roomId, rng, () => []);

  /* 本层自己数的钟(毫秒):内核 8Hz 一拍加一拍的时长;采集预订的到期点按它算(不读墙上时钟,保持确定性)。 */
  let clockMs = 0;

  /* 采集口:世界两个都给才接通;少一个 ⇒ `scanner === null`,采集端口回答「没有」(与 WS-FND-221 逐位相同)。 */
  const { resourceAt, harvestCell } = world;
  const scanner = resourceAt !== undefined && harvestCell !== undefined
    ? createHarvestScanner({
      mapSize: () => world.mapSize(),
      townCenter: () => world.townCenter(),
      blocked: (x, y) => world.blocked(x, y),
      resourceAt,
      harvestCell,
    })
    : null;

  /* 狩猎口(WS-FND-240):世界三个都给才接通;少一个 ⇒ `hunter === null`,狩猎端口回答「没有」(与 240 之前逐位相同)。
     玩家位置沿用五个读口里的 `players`:狩猎扫描器拿它避让「玩家身边的怪」。 */
  const { mobsWithin, mobOf, slayMob } = world;
  const hunter = mobsWithin !== undefined && mobOf !== undefined && slayMob !== undefined
    ? createHuntScanner({ mobsWithin, mobOf, slayMob, players: () => world.players() })
    : null;

  /**
   * 端口的 `nearestResource` 不带「谁在问」,预订表却要按人记 ⇒ 按问话点反查:内核查询时传的就是
   * 该居民此刻的 `(x, y)`(同一个数,逐位相等)。两位居民恰好站在同一个点时反查到的是名册里靠前的那位:
   * 后果只是两人挑中同一格,后到的 `harvest` 会拿到 `null` 并把它记进回避环 —— 物品照样守恒,只是白跑一趟。
   * 不能缓存位置:内核一拍之内居民是逐个走的,缓存会在拍中失效。
   * (`sim` 在下面才创建:这里只在端口被调用时才读它,而端口只会在 `sim.tick` 里被调用。)
   */
  function askerOf(x: number, y: number): string | null {
    for (const v of sim.agentViews()) if (v.x === x && v.y === y) return v.npcId;
    return null;
  }

  const port: NpcWorldPort = {
    mapSize: () => world.mapSize(),
    townCenter: () => world.townCenter(),
    townRadius: () => world.townRadius(),
    players: () => world.players(),
    blocked: (x, y) => world.blocked(x, y),
    nearestResource: (x, y, maxDist, exclude) => {
      if (scanner === null) return null;
      const owner = askerOf(x, y);
      return owner === null ? null : scanner.nearest(owner, x, y, maxDist, exclude ?? [], clockMs);
    },
    harvest: (resourceId) => (scanner === null ? null : scanner.harvest(resourceId)),
    /* 狩猎口与采集口同一条纪律:没接通 ⇒ 回答「没有」;问话点反查居民 id(理由见 `askerOf`)。 */
    nearestMob: (x, y, maxDist, exclude) => {
      if (hunter === null) return null;
      const owner = askerOf(x, y);
      return owner === null ? null : hunter.nearest(owner, x, y, maxDist, exclude, clockMs);
    },
    hunt: (mobKey, npcLevel, hpRatio) =>
      (hunter === null ? { won: false, drops: [], xp: 0, hpLossRatio: 0 } : hunter.hunt(mobKey, npcLevel, hpRatio)),
    recipes: () => (world.recipes === undefined ? NO_RECIPES : world.recipes()),
    foodValue: (itemId) => (world.foodValue === undefined ? 0 : world.foodValue(itemId)),
  };
  const sim = createNpcSim(store, port);
  sim.load(roomId, 0);

  let cache: NpcLivePosition[] = [];
  let wireCache: NpcLivePosition[] = [];
  const refresh = (): void => {
    const views = new Map(sim.agentViews().map((v) => [v.npcId, v]));
    cache = defs.map((d) => {
      const v = views.get(d.id);
      /* 没载入内核的居民(超人口硬帽)留在出生点:内核口径 = home + 0.5。 */
      return v === undefined ? { id: d.id, x: d.home.x + WIRE_OFFSET, y: d.home.y + WIRE_OFFSET } : { id: d.id, x: v.x, y: v.y };
    });
    wireCache = cache.map((p) => ({ id: p.id, x: onWireGrid(p.x - WIRE_OFFSET), y: onWireGrid(p.y - WIRE_OFFSET) }));
  };
  refresh();

  return {
    tick(frame: number): void {
      if (!tickDueAtRate(frame, NPC_LIVE_TICK_HZ)) return;
      clockMs += NPC_TICK_MS;
      sim.tick(clockMs, rng);
      refresh();
    },
    positions(): NpcLivePosition[] {
      return cache.map((p) => ({ ...p }));
    },
    nearestTo(x: number, y: number, radius: number): NpcLivePosition | null {
      return nearestIn(cache, x, y, radius);
    },
    wirePositions(): NpcLivePosition[] {
      return wireCache.map((p) => ({ ...p }));
    },
    nearestWire(x: number, y: number, radius: number): NpcLivePosition | null {
      return nearestIn(wireCache, x, y, radius);
    },
    engage(npcId: string): boolean {
      /* 用本层自己数的钟:与 `tick` 喂给内核的是同一条时间线(不读墙上时钟,保持确定性)。 */
      return sim.engage(npcId, clockMs);
    },
    stateHash(): string {
      return sim.stateHash();
    },
    stats(): NpcSimStats {
      return structuredClone(sim.stats());
    },
    inventoryOf(npcId: string): ItemStack[] {
      return store.npcItems(npcId).map((s) => ({ itemId: s.itemId, count: s.count }));
    },
    harvestReservations(): HarvestReservation[] {
      return scanner === null ? [] : scanner.reservations();
    },
    huntReservations(): HuntReservation[] {
      return hunter === null ? [] : hunter.reservations();
    },
  };
}
