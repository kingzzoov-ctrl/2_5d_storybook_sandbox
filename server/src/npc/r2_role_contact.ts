/**
 * R2 首章联系人投影（纯函数）。岗位不等于人物：工坊能换任，原创人物
 * 的名字、说法和个人历史不能跟着岗位挪给接班人。
 *
 * 输入是调用方已按同一世界/房间版本整理的名单；这里不验证真实坐标或
 * 登录权限，也不授权交单、付费或改任职。代办点只来自该岗位已经发布
 * 的配置。没有有效配置就明说不可用，不猜人、不猜地点。
 * 不接任一期玩法入口，不读写存档、时钟或生成模型。
 */

export interface R2NpcContactPerson {
  readonly personId: string;
  readonly displayName: string;
  readonly stage: 'CHILD' | 'TEEN' | 'ADULT' | 'RETIRED';
  /** 此刻允许公开联系的地点。暂离、休息或只在私宅时为 null。 */
  readonly publicAnchorId: string | null;
}

export interface R2NpcContactSeat {
  readonly roleId: string;
  readonly actingPersonId: string | null;
  /** 岗位专属的公开受理点；不是任意看起来相似的邮箱。 */
  readonly publishedBoardId: string | null;
}

export interface R2NpcContactSnapshot {
  readonly people: readonly R2NpcContactPerson[];
  readonly seats: readonly R2NpcContactSeat[];
}

export type R2NpcContactTarget =
  | { readonly kind: 'role'; readonly id: string }
  | { readonly kind: 'person'; readonly id: string };

type R2RoleFallbackReason = 'vacant' | 'missing-holder' | 'holder-ineligible' | 'holder-absent';

export type R2NpcContactResolution =
  | { readonly kind: 'role-holder'; readonly roleId: string; readonly personId: string;
      readonly displayName: string; readonly anchorId: string }
  | { readonly kind: 'person-contact'; readonly personId: string;
      readonly displayName: string; readonly anchorId: string }
  | { readonly kind: 'public-board'; readonly roleId: string; readonly boardId: string;
      readonly reason: R2RoleFallbackReason }
  | { readonly kind: 'unavailable'; readonly target: 'role' | 'person'; readonly id: string;
      readonly reason: R2RoleFallbackReason | 'unknown-target' | 'ambiguous-record' | 'person-absent' };

/** 无确定岗位/人时拒绝，而不是根据列表顺序挑一个。 */
export function resolveR2NpcContact(
  snapshot: R2NpcContactSnapshot,
  request: R2NpcContactTarget,
): R2NpcContactResolution {
  if (request.kind === 'person') {
    const people = snapshot.people.filter((person) => person.personId === request.id);
    if (people.length !== 1) {
      return { kind: 'unavailable', target: 'person', id: request.id,
        reason: people.length === 0 ? 'unknown-target' : 'ambiguous-record' };
    }
    const person = people[0]!;
    // 原创人物的联系不会转成其接班人；孩子可以交谈，不等于能代办岗位。
    if (person.stage === 'RETIRED' || !person.publicAnchorId) {
      return { kind: 'unavailable', target: 'person', id: person.personId, reason: 'person-absent' };
    }
    return { kind: 'person-contact', personId: person.personId,
      displayName: person.displayName, anchorId: person.publicAnchorId };
  }

  const seats = snapshot.seats.filter((seat) => seat.roleId === request.id);
  if (seats.length !== 1) {
    return { kind: 'unavailable', target: 'role', id: request.id,
      reason: seats.length === 0 ? 'unknown-target' : 'ambiguous-record' };
  }
  const seat = seats[0]!;
  const fallback = (reason: R2RoleFallbackReason): R2NpcContactResolution =>
    seat.publishedBoardId
      ? { kind: 'public-board', roleId: seat.roleId, boardId: seat.publishedBoardId, reason }
      : { kind: 'unavailable', target: 'role', id: seat.roleId, reason };
  if (!seat.actingPersonId) return fallback('vacant');

  const people = snapshot.people.filter((person) => person.personId === seat.actingPersonId);
  if (people.length === 0) return fallback('missing-holder');
  if (people.length !== 1) {
    // 重复的人物记录说明投影坏了；不能把它当正常缺席来绕行。
    return { kind: 'unavailable', target: 'role', id: seat.roleId, reason: 'ambiguous-record' };
  }
  const person = people[0]!;
  if (person.stage !== 'ADULT') return fallback('holder-ineligible');
  if (!person.publicAnchorId) return fallback('holder-absent');
  return { kind: 'role-holder', roleId: seat.roleId, personId: person.personId,
    displayName: person.displayName, anchorId: person.publicAnchorId };
}
