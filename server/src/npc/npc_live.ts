/**
 * 活 NPC 适配器(第二波第一刀,WS-FND-221):把快脑内核(`npc_sim.ts`)接到世界的**最窄一层**。
 *
 * ## 为什么只接五个读口
 * 内核对世界的全部认知是 `NpcWorldPort`(十一个方法)。这一刀只让镇里的居民会走动,
 * 所以只向世界要五样东西:地图边长、镇心、镇半径、玩家位置、阻挡;采集 / 狩猎 / 合成 / 进食
 * 四类端口一律回答「没有」(找不到资源、找不到怪、没有配方、没有可吃的),于是内核只剩
 * 巡逻 / 歇脚 / 走近玩家三种行为 —— **不碰物品守恒**,世界的资源和怪都不会被居民动到。
 * 采集与狩猎的真端口属于后面的一刀,先要查清「资源会不会被采空」(见 GAME-VISION §5.4)。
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
import {
  NPC_TICK_HZ, NPC_TICK_MS, createNpcSim, seedNpcsFromDefs,
  type NpcRecipe, type NpcSimStats, type NpcWorldPort,
} from './npc_sim.ts';

/** 快脑的运行频率(Hz);与内核的 `NPC_TICK_HZ` 同值,在这里再导出一份是因为调用方只认本模块。 */
export const NPC_LIVE_TICK_HZ = NPC_TICK_HZ;

/** 世界要提供的五个读口(`NpcWorldPort` 的子集):其余端口由本层固定回答「没有」。 */
export type NpcLiveWorld = Pick<NpcWorldPort, 'mapSize' | 'townCenter' | 'townRadius' | 'players' | 'blocked'>;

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
  /** 内核状态哈希(确定性判据用)。 */
  stateHash(): string;
  /** 内核统计的只读副本:判据用它数「内核真的推进了几拍」「端口有没有出过货」。 */
  stats(): NpcSimStats;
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

  const port: NpcWorldPort = {
    mapSize: () => world.mapSize(),
    townCenter: () => world.townCenter(),
    townRadius: () => world.townRadius(),
    players: () => world.players(),
    blocked: (x, y) => world.blocked(x, y),
    nearestResource: () => null,
    harvest: () => null,
    nearestMob: () => null,
    hunt: () => ({ won: false, drops: [], xp: 0, hpLossRatio: 0 }),
    recipes: () => NO_RECIPES,
    foodValue: () => 0,
  };
  const sim = createNpcSim(store, port);
  sim.load(roomId, 0);

  let cache: NpcLivePosition[] = [];
  let wireCache: NpcLivePosition[] = [];
  let clockMs = 0;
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
    stateHash(): string {
      return sim.stateHash();
    },
    stats(): NpcSimStats {
      return structuredClone(sim.stats());
    },
  };
}
