/**
 * 活态 NPC 的人口与 LOD 常量:快脑(`npc_sim`)、繁衍(`npc_breed`)等车道共用的唯一来源。
 *
 * 为什么单独放一个文件:同一个数字写在两处,迟早有一处被改、另一处没改;
 * 人口硬帽尤其如此 —— 它是 1GB 服务器内存与 32Hz 广播带宽的保险丝(设计文档 §1)。
 * 只放常量,不放逻辑,不 import 任何东西。
 */

/** 单房活跃 NPC(CHILD + ADULT)硬上限。1GB 服务器默认 24;高配可调到 32–64。 */
export const LIVING_NPC_MAX_ACTIVE = 24;

/** 离所有玩家超过这么远(格)的 NPC 降到摘要模拟,只推进经验、采集产出与饥饿结算。 */
export const LIVING_NPC_FAR_DISTANCE = 48;

/** 摘要模拟的频率(Hz)。 */
export const LIVING_NPC_FAR_RATE_HZ = 1;

/**
 * 候补孩子池目标:在世的繁衍孩子(CHILD + ADULT,不含席位居民)达到这个数就不再出生。
 * 稳态人口 = 席位数 + 它(19 + 3 = 22),恒低于 `LIVING_NPC_MAX_ACTIVE`,所以硬帽在稳态下不会触发,只当最后一道保险丝。
 * 取值依据是设计稿第 58 节的模型读数:3 在「孩子少占名额」与「几乎不必用学徒接位」之间取中。
 * 占位,待用户裁:用户第六批裁决只定了寿命基准与墙钟,没有定这个数。
 */
export const LIVING_HEIR_POOL_TARGET = 3;
