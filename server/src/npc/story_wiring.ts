/**
 * 故事扩编的接线口(L3 / WS-FND-360):搭话结算读的「差事表」与「新居民站位」从这里取。
 *
 * ## 为什么是一个模块级注入口,而不是 `npc_talk.ts` 直接 import 数据
 * - 新居民的数据文件 `story_npcs.ts` 加载即跑一次 `overworld()` 世界生成(约 2 秒);`npc_talk.ts` 被 `room.ts`
 *   加载,几乎所有套件都会经过它。生产路径静态 import 数据文件会拖慢上百个套件,并可能改变它们的行为。
 * - 默认空表、空站位 ⇒ 激活之前搭话结算的每个分支都不进新逻辑,回执与落账与改前逐字段相同。
 *   激活(`setActiveNpcs` 并集、灌表)是 L5 的事:那一轮在装配处调一次 `setStoryWiring`。
 *
 * ## 约束
 * - 只 `import type`:本文件加载时不拉任何数据、不触发任何世界生成。
 * - 进程级(与 `defs.ts` 的名册同一手法):一个进程只跑一个世界。
 * - 站位只在「居民也在 `activeNpcs()` 里」时才生效(过滤在 `npc_talk.ts` 的 `nearbyNpc` 里做,这里不读名册)。
 */

import type { StoryQuest } from './story_quests.ts';

/** 新居民站位(格坐标;与 `story_npcs.ts#STORY_NPC_SPOTS` 同形)。 */
export interface StorySpot {
  readonly x: number;
  readonly y: number;
}

export interface StoryWiring {
  /** 差事表(`story_quests.ts` 各纯函数的末位参数)。 */
  readonly table: readonly StoryQuest[];
  /** 居民 id → 站位;活态内核(`createNpcLive`)不收新居民,`nearbyNpc` 凭它认人。 */
  readonly spots: Readonly<Record<string, StorySpot>>;
}

const EMPTY: StoryWiring = Object.freeze({ table: Object.freeze([]), spots: Object.freeze({}) });

let wiring: StoryWiring = EMPTY;

/** 灌入差事表与站位(L5 装配处调用一次;测试夹具用完要 `resetStoryWiring`)。 */
export function setStoryWiring(next: StoryWiring): void {
  wiring = next;
}

/** 还原成默认的空接线(幂等)。 */
export function resetStoryWiring(): void {
  wiring = EMPTY;
}

/** 当前差事表;默认空。每次现取,不缓存成第二份真值。 */
export function storyTable(): readonly StoryQuest[] {
  return wiring.table;
}

/** 当前站位表;默认空。 */
export function storySpots(): Readonly<Record<string, StorySpot>> {
  return wiring.spots;
}
