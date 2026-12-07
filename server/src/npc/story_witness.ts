/**
 * ★ WS-FND-400 · L7「章末 Boss 见证」只记账:事件种类、负载与「认得的 Boss」的纯模块。
 *
 * 范围是**记账**:谁在 Boss 被打倒的那一刻算「见证者」,把这件事落进玩家账(`$qp`,见 `db/repo.ts`)。
 * 本文件没有任何「开门」的东西:不卡主线、不改居民的出牌、不加头顶标记。
 *
 * ## 为什么是一个独立的新事件(而不是借 `mainline_boss_progress`)
 * 主线的 Boss 事件只在**最后一击者**身上发一次,合打时其余的人看不见它;见证与经验、战利品**同口径**
 * (击败那一刻在参战半径内、不在打盹名单、仍在房内),所以由 `settleBossDefeat` 在参战者名单上按人各发一条。
 *
 * ## 为什么放在 `npc/`
 * 总线订阅端(`net/actions/npc_talk.ts`)与发射端(`sim/world_sim.ts`)都要认这个种类串,两边的允许依赖里都有 `npc`;
 * 放进 `quests/` 会让 `net` 新增一条指向 `quests` 的边,而模块边表(`WS-FND-244`)不许为此放宽。
 * 本文件只依赖冻结层 `shared`,不 import 任何 server 目录。
 */

import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';

/** 见证事件的种类串。不以 `mainline_` 开头,与六条主线事件种类都不同 ⇒ 主线订阅方不会被它误唤醒。 */
export const STORY_BOSS_WITNESS_KIND = 'story_boss_witness';

/** 一条见证:谁(`userId`)见证了哪只 Boss(`bossId`)被打倒。 */
export interface StoryBossWitness {
  readonly userId: string;
  readonly bossId: string;
}

/**
 * 订阅方收到的事件的最小形状。用结构类型而不是 `events/bus.ts` 的 `GameEvent`:
 * `net` 的允许依赖里没有 `events`,直接 import 会新增一条边。真总线的 `GameEvent` 满足它(`payload` 更窄)。
 */
export interface StoryWitnessEventLike {
  readonly kind: string;
  readonly payload: unknown;
}

/**
 * 订阅方需要的总线的最小形状(只用 `on`)。方法写法 ⇒ 参数双变,真 `EventBus` 与测试里的假总线都能传。
 */
export interface StoryWitnessBusLike {
  on(pattern: string, handler: (e: StoryWitnessEventLike) => void): () => void;
}

/** 负载构造器:键序固定 `userId → bossId`(总线负载是扁平的 `Record<string, number | string | boolean>`)。 */
export function storyBossWitnessPayload(userId: string, bossId: string): { userId: string; bossId: string } {
  return { userId, bossId };
}

/**
 * 内容表里的八只 Boss 才算「认得」。垃圾 id、原型链键(`constructor` / `__proto__`)都不算:
 * 内容表是 `Map`,`has` 不看原型链。
 */
export function isWitnessableBoss(bossId: unknown): bossId is string {
  return typeof bossId === 'string' && BOSS_BY_ID.has(bossId);
}

/**
 * 内容表里全部 Boss id 的新集合(每次现取,调用方可随便改)。房间在「见证账入场没读回来」的玩家快照上带它(`mergeStoredWitness`),
 * 让库层只并入认得的 id;库层不 import 内容表,所以「哪些 id 是真 Boss」只有这里答得出。
 */
export function knownWitnessIds(): Set<string> {
  return new Set<string>(BOSS_BY_ID.keys());
}

/**
 * 把一条总线事件解析成见证;种类不对、`userId` / `bossId` 不是非空字符串 ⇒ `null`(垃圾拦在记账之前)。
 * 只判形状,不判「认不认得这只 Boss」—— 那一层是账本的写口(`recordStoryWitness`)的事,两道门各管各的。
 */
export function witnessOfEvent(e: StoryWitnessEventLike): StoryBossWitness | null {
  if (e.kind !== STORY_BOSS_WITNESS_KIND) return null;
  const p = e.payload;
  if (typeof p !== 'object' || p === null) return null;
  const { userId, bossId } = p as Record<string, unknown>;
  if (typeof userId !== 'string' || userId.length === 0) return null;
  if (typeof bossId !== 'string' || bossId.length === 0) return null;
  return { userId, bossId };
}
