/**
 * 攻击回执(`t:'attackResult'`)的客户端解析,与「没打出去」的人话(WS-FND-235,G10 剩余项)。
 *
 * ## 为什么需要它
 * 服务端每次攻击都回 `{ t:'attackResult', report, mobId, useSkill }`(`ws_server.onAttack`),
 * `report` 是房间的 `AttackReport`(没走到世界 / 冷却 ⇒ `null`)。客户端此前不认这种帧,
 * 落进「未知文本报文」分支被吞:玩家点「攻」打 Boss 却离得太远,屏幕上什么也没有(真浏览器取证见 WS-FND-231)。
 *
 * 场上血量仍由快照更新。只有当前本人普通攻击的真实回执能说明是本人打中哪只、扣了多少 HP。
 * 不拿最近怪、同种怪或其他玩家造成的 HP 变化当作本人的命中。
 *
 * ## 为什么不用服务端 `rejected` 的类型
 * `net` 层刻意不 import 模拟层类型;词表在这里照服务端注释(`world_sim.attackMobAuthorized`)抄一份人话,
 * 词表之外的新理由如实写号,不吞(判据 FND235-2)。
 */

import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { BOSS_TARGET_PREFIX } from '../stage/boss_places.ts';

const BOBO_TARGET = `${BOSS_TARGET_PREFIX}boss_jelly_king`;
const CHRONOS_TARGET = `${BOSS_TARGET_PREFIX}boss_chronos_colossus`;

/** 服务端 `AttackReport` 的拒因与可选的本人真实扣血。 */
export interface AttackReportWire {
  /** 目标存在且结算了(`false` 通常意味着目标不在册 / 被闸拒绝)。 */
  hit: boolean;
  /** 超射程:结算了但零伤害。 */
  outOfReach: boolean;
  /** 世界侧显式拒绝的理由;`null` = 未被拒绝。 */
  rejected: string | null;
  /** 同一已握手玩家对同一目标的普通攻击，原生回执明确扣掉的正 HP。 */
  ownHpLoss?: number;
  /** 本人普攻回执证实，该普通怪实例在这次结算时未找到。 */
  ownTargetMissing?: true;
  /** 本人这次普攻没有找到波波，不代表击败、脱战或领奖。 */
  ownBoboTargetMissing?: true;
  /** 本人这次普攻未找到另一只原首领；只供本次反馈，不确认现状或退场。 */
  ownOtherOriginalBossTargetMissing?: true;
  /** 本人本次普攻得到正计算伤害，但对已支持目标实际没有扣血。 */
  ownZeroHpLoss?: true;
}

/** 一帧攻击回执;`report` 为 `null` = 没走到世界(冷却 / 没目标),合法。 */
export interface AttackResultWire {
  mobId: string;
  report: AttackReportWire | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isOrdinaryMobInstance(id: string): boolean {
  const m = /^([^#]+)#([1-9]\d*)$/.exec(id);
  return m !== null && m[0] === id && MOB_BY_ID.has(m[1]!) && Number.isSafeInteger(Number(m[2]));
}

// Only the original remaining seven known boss targets in the existing
// selected-target format. Preserve the separate Bobo receipt and refresh path.
function isOtherOriginalBossTarget(id: string): boolean {
  if (id === BOBO_TARGET || !id.startsWith(BOSS_TARGET_PREFIX)) return false;
  const def = BOSS_BY_ID.get(id.slice(BOSS_TARGET_PREFIX.length));
  return def !== undefined && def.summonItem >= 735 && def.summonItem <= 741;
}

/**
 * 校验一帧攻击回执。形状对才收,**一行不对整帧作废**(协议漂移要在 `onDrop` 里被看见,而不是悄悄少说一句话)。
 * `report` 键必须在(服务端恒给对象或 `null`);缺键 ⇒ 视作漂移。
 * 不传当前玩家时保留旧的拒因解码，不确认本人命中。
 */
export function parseAttackResultFrame(raw: unknown, currentPlayerId?: string): AttackResultWire | null {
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
  // 缺身份/目标的旧回执可以解释拒因，但不能据此确认本人命中；明确冲突则整帧丢弃。
  if (currentPlayerId !== undefined && (
    (rep.playerId !== undefined && rep.playerId !== currentPlayerId)
    || (rep.mobId !== undefined && rep.mobId !== mobId)
  )) return null;
  const ownOrdinary = typeof currentPlayerId === 'string' && currentPlayerId !== ''
    && rep.playerId === currentPlayerId && rep.mobId === mobId
    && raw.useSkill === false && rep.useSkill === false
    && rejected === null && rep.dodged === false && rep.outcome === 'OK';
  const hpLoss = rep.hpLoss;
  const ownHpLoss = ownOrdinary && hit && !outOfReach
    && typeof hpLoss === 'number' && Number.isFinite(hpLoss) && hpLoss > 0
    ? hpLoss : undefined;
  const ownAttackTick = ownOrdinary
    && typeof rep.tick === 'number' && Number.isSafeInteger(rep.tick) && rep.tick >= 0;
  const ownOrdinaryInstance = ownAttackTick && isOrdinaryMobInstance(mobId);
  // 此组合对应原生 NO_TARGET_MOB；被挡住或免疫时仍有 hit，不能拿零扣血凑证。
  const ownTargetMissing = ownOrdinaryInstance && !hit && !outOfReach
    && hpLoss === 0 && rep.finalDamage === 0;
  const ownBoboTargetMissing = mobId === BOBO_TARGET && ownOrdinary
    && typeof rep.tick === 'number' && Number.isSafeInteger(rep.tick) && rep.tick >= 0
    && !hit && !outOfReach && hpLoss === 0 && rep.finalDamage === 0;
  const ownOtherOriginalBossTargetMissing = ownAttackTick && isOtherOriginalBossTarget(mobId)
    && !hit && !outOfReach && hpLoss === 0 && rep.finalDamage === 0;
  const finalDamage = rep.finalDamage;
  const ownZeroHpLoss = (ownOrdinaryInstance || (ownAttackTick && mobId === CHRONOS_TARGET))
    && hit && !outOfReach && hpLoss === 0
    && typeof finalDamage === 'number' && Number.isFinite(finalDamage) && finalDamage > 0;
  return {
    mobId,
    report: {
      hit, outOfReach, rejected,
      ...(ownHpLoss === undefined ? {} : { ownHpLoss }),
      ...(ownTargetMissing ? { ownTargetMissing: true as const } : {}),
      ...(ownBoboTargetMissing ? { ownBoboTargetMissing: true as const } : {}),
      ...(ownOtherOriginalBossTargetMissing ? { ownOtherOriginalBossTargetMissing: true as const } : {}),
      ...(ownZeroHpLoss ? { ownZeroHpLoss: true as const } : {}),
    },
  };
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
      case 'INTERNAL': return '这次攻击没能确认';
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

/** 普攻 HUD 文案只用这次回执；没结算与没扣血不冒充命中。 */
export function describeAttackFeedback(r: AttackResultWire): string {
  const miss = describeAttackMiss(r);
  if (miss !== '') return miss;
  if (r.mobId === BOBO_TARGET && r.report?.ownBoboTargetMissing === true) {
    return `这一击没找到「${targetName(r.mobId)}」`;
  }
  if (isOtherOriginalBossTarget(r.mobId) && r.report?.ownOtherOriginalBossTargetMissing === true) {
    return `这一击没找到「${targetName(r.mobId)}」`;
  }
  if (r.report?.ownTargetMissing === true) return `这次没找到「${targetName(r.mobId)}」`;
  const hpLoss = r.report?.ownHpLoss;
  if (hpLoss === undefined) {
    return r.report?.ownZeroHpLoss === true ? `这一击没扣「${targetName(r.mobId)}」的血` : '';
  }
  const amount = hpLoss < 0.1 ? '不足 0.1' : hpLoss.toFixed(1);
  return `命中「${targetName(r.mobId)}」 · 扣 ${amount} HP`;
}

/**
 * 「已发攻击」那句话(WS-FND-236):点名目标而不是露出线上口径的内部 id(`boss:boss_jelly_king` / `mob_sheep#1`)。
 * 名字的查法与「够不着」同一份(`targetName`);`source` 是入口(mouse / tap / button),让「这一刀是哪条入口打出来的」可读;
 * 距离取一位小数(客户端预测位置到目标的距离,仅供玩家参考,命中与否仍由服务端判)。
 */
export function describeAttackSent(source: string, mobId: string, dist: number): string {
  return `已发攻击(${source}) → 「${targetName(mobId)}」(${dist.toFixed(1)} 格)`;
}
