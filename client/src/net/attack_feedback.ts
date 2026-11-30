/**
 * 攻击回执(`t:'attackResult'`)的客户端解析,与「没打出去」的人话(WS-FND-235,G10 剩余项)。
 *
 * ## 为什么需要它
 * 服务端每次攻击都回 `{ t:'attackResult', report, mobId, useSkill }`(`ws_server.onAttack`),
 * `report` 是房间的 `AttackReport`(没走到世界 / 冷却 ⇒ `null`)。客户端此前不认这种帧,
 * 落进「未知文本报文」分支被吞:玩家点「攻」打 Boss 却离得太远,屏幕上什么也没有(真浏览器取证见 WS-FND-231)。
 *
 * ## 与「一条真值来源」的关系
 * 伤害数字仍只认权威快照里血量的下降(`main.ts` 的 `命中 … -N HP`)。本模块只管快照**看不到**的那一半:
 * 为什么没打出去。打中了 / 没说清原因 / 回执为 `null` ⇒ 空串(不谎报、不刷屏)。
 *
 * ## 为什么不用服务端 `rejected` 的类型
 * `net` 层刻意不 import 模拟层类型;词表在这里照服务端注释(`world_sim.attackMobAuthorized`)抄一份人话,
 * 词表之外的新理由如实写号,不吞(判据 FND235-2)。
 */

import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { BOSS_TARGET_PREFIX } from '../stage/boss_places.ts';

/** 服务端 `AttackReport` 里客户端用得到的三项。 */
export interface AttackReportWire {
  /** 目标存在且结算了(`false` 通常意味着目标不在册 / 被闸拒绝)。 */
  hit: boolean;
  /** 超射程:结算了但零伤害。 */
  outOfReach: boolean;
  /** 世界侧显式拒绝的理由;`null` = 未被拒绝。 */
  rejected: string | null;
}

/** 一帧攻击回执;`report` 为 `null` = 没走到世界(冷却 / 没目标),合法。 */
export interface AttackResultWire {
  mobId: string;
  report: AttackReportWire | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 校验一帧攻击回执。形状对才收,**一行不对整帧作废**(协议漂移要在 `onDrop` 里被看见,而不是悄悄少说一句话)。
 * `report` 键必须在(服务端恒给对象或 `null`);缺键 ⇒ 视作漂移。
 */
export function parseAttackResultFrame(raw: unknown): AttackResultWire | null {
  if (!isRecord(raw) || raw.t !== 'attackResult') return null;
  const mobId = raw.mobId;
  if (typeof mobId !== 'string' || mobId === '') return null;
  if (!('report' in raw)) return null;
  const rep = raw.report;
  if (rep === null) return { mobId, report: null };
  if (!isRecord(rep)) return null;
  const { hit, outOfReach, rejected } = rep;
  if (typeof hit !== 'boolean' || typeof outOfReach !== 'boolean') return null;
  if (rejected !== null && typeof rejected !== 'string') return null;
  return { mobId, report: { hit, outOfReach, rejected } };
}

/** 目标的显示名:Boss(`boss:<id>` 或 `boss_*`)查 Boss 表,小怪实例 id `mob_x#3` 去掉序号查小怪表,认不得 ⇒ 如实写号。 */
function targetName(mobId: string): string {
  if (mobId.startsWith(BOSS_TARGET_PREFIX)) return BOSS_BY_ID.get(mobId.slice(BOSS_TARGET_PREFIX.length))?.name ?? mobId;
  if (mobId.startsWith('boss_')) return BOSS_BY_ID.get(mobId)?.name ?? mobId;
  return MOB_BY_ID.get(mobId.replace(/#\d+$/, ''))?.name ?? mobId;
}

/**
 * 「没打出去」的一句人话;空串 = 没话可说。
 * 显式拒绝的理由优先于「够不着」(同时给出时先说为什么被拒)。
 */
export function describeAttackMiss(r: AttackResultWire): string {
  const rep = r.report;
  if (rep === null) return '';
  const name = targetName(r.mobId);
  if (rep.rejected !== null) {
    switch (rep.rejected) {
      case 'DOWNED': return '你倒下了,打不出去';
      case 'STUNNED': return '你被晕住了,打不出去';
      case 'TRAPPED': return '你被困住了,打不出去';
      case 'LOS_BLOCKED': return `中间隔着东西,打不到「${name}」`;
      case 'OUT_OF_AOI': return `「${name}」离得太远了,打不到`;
      case 'NO_SKILL': return '手上的东西没有技能可放';
      case 'BOSS_NO_SKILL': return `技能还打不了「${name}」,用普通攻击`;
      default: return `攻击没打出去(${rep.rejected})`;
    }
  }
  if (rep.outOfReach) return `够不着「${name}」,再靠近一点`;
  return '';
}

/**
 * 「已发攻击」那句话(WS-FND-236):点名目标而不是露出线上口径的内部 id(`boss:boss_jelly_king` / `mob_sheep#1`)。
 * 名字的查法与「够不着」同一份(`targetName`);`source` 是入口(mouse / tap / button),让「这一刀是哪条入口打出来的」可读;
 * 距离取一位小数(客户端预测位置到目标的距离,仅供玩家参考,命中与否仍由服务端判)。
 */
export function describeAttackSent(source: string, mobId: string, dist: number): string {
  return `已发攻击(${source}) → 「${targetName(mobId)}」(${dist.toFixed(1)} 格)`;
}
