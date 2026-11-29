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
