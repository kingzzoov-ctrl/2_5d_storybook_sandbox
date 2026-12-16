/**
 * WS-FND-725 · R2 岗位与本人联系人纯投影，不启动世界或改剧情状态。
 * 反例：删除成年闸会给儿童/少年发岗位联系人，删代办分支会让缺岗无路。
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import {
  resolveR2NpcContact, type R2NpcContactPerson, type R2NpcContactSeat,
  type R2NpcContactSnapshot, type R2NpcContactTarget,
} from '../server/src/npc/r2_role_contact.ts';

const original = {
  personId: 'a-sun', displayName: '阿榫', stage: 'ADULT', publicAnchorId: 'warm-pine-workshop',
} as const satisfies R2NpcContactPerson;
const successor = {
  personId: 'mai', displayName: '蓑衣麦', stage: 'ADULT', publicAnchorId: 'bridge-desk',
} as const satisfies R2NpcContactPerson;
const child = {
  personId: 'tuantuan', displayName: '团团', stage: 'CHILD', publicAnchorId: 'shepherd-lookout',
} as const satisfies R2NpcContactPerson;
const workshop = {
  roleId: 'workshop', actingPersonId: original.personId, publishedBoardId: 'workshop-intake-board',
} as const satisfies R2NpcContactSeat;
const role: R2NpcContactTarget = { kind: 'role', id: workshop.roleId };
const person: R2NpcContactTarget = { kind: 'person', id: original.personId };

test('FND725-1 成年在岗者以自己的身份服务，不挑名册里别的成年', () => {
  eq(resolveR2NpcContact({ people: [successor, original], seats: [workshop] }, role), {
    kind: 'role-holder', roleId: workshop.roleId, personId: original.personId,
    displayName: original.displayName, anchorId: original.publicAnchorId,
  }, '匹配当前岗位指派');
});

test('FND725-2 继任更换人物而非给继任者换名；找原人不能偷偷转派', () => {
  const after: R2NpcContactSnapshot = {
    people: [{ ...original, stage: 'RETIRED' }, successor],
    seats: [{ ...workshop, actingPersonId: successor.personId }],
  };
  eq(resolveR2NpcContact(after, role), {
    kind: 'role-holder', roleId: workshop.roleId, personId: successor.personId,
    displayName: successor.displayName, anchorId: successor.publicAnchorId,
  }, '岗位 ID 稳定、接班人是真实另一个人');
  eq(resolveR2NpcContact(after, person), {
    kind: 'unavailable', target: 'person', id: original.personId, reason: 'person-absent',
  }, '不能因保留旧人位置或新任有值就代替本人');
});

test('FND725-3 儿童和少年可收叙事联络、不可办理岗位业务', () => {
  for (const stage of ['CHILD', 'TEEN'] as const) {
    const young = { ...child, stage };
    const seats = [{ ...workshop, actingPersonId: young.personId }];
    const snapshot = { people: [original, young], seats };
    eq(resolveR2NpcContact(snapshot, role), {
      kind: 'public-board', roleId: workshop.roleId, boardId: workshop.publishedBoardId,
      reason: 'holder-ineligible',
    }, `${stage} 不能因指派数据错误获得岗位`);
    eq(resolveR2NpcContact(snapshot, { kind: 'person', id: young.personId }), {
      kind: 'person-contact', personId: young.personId,
      displayName: young.displayName, anchorId: young.publicAnchorId,
    }, `${stage} 叙事联系仍找本人`);
  }
});

test('FND725-4 缺席只回岗位认可的公示点，无配置不拼接一个地址', () => {
  const people = [{ ...original, publicAnchorId: null }, successor];
  eq(resolveR2NpcContact({ people, seats: [workshop] }, role), {
    kind: 'public-board', roleId: workshop.roleId, boardId: workshop.publishedBoardId,
    reason: 'holder-absent',
  }, '固定代办而非靠谁离得近');
  eq(resolveR2NpcContact({ people, seats: [{ ...workshop, publishedBoardId: null }] }, role), {
    kind: 'unavailable', target: 'role', id: workshop.roleId, reason: 'holder-absent',
  }, '无已发布地点');
  eq(resolveR2NpcContact({ people, seats: [workshop] }, person), {
    kind: 'unavailable', target: 'person', id: original.personId, reason: 'person-absent',
  }, '纯个人联系不被偷偷改成岗位手续');
});

test('FND725-5 空岗、不在册与未知目标都不给随机成人或未发布的入口', () => {
  for (const [actingPersonId, reason] of [[null, 'vacant'], ['npc-nowhere', 'missing-holder']] as const) {
    eq(resolveR2NpcContact({ people: [original], seats: [{ ...workshop, actingPersonId }] }, role), {
      kind: 'public-board', roleId: workshop.roleId, boardId: workshop.publishedBoardId, reason,
    }, '岗位缺人但可办同一服务，不发任职权');
  }
  eq(resolveR2NpcContact({ people: [original], seats: [workshop] }, { kind: 'role', id: original.personId }), {
    kind: 'unavailable', target: 'role', id: original.personId, reason: 'unknown-target',
  }, '人物 ID 不视为岗位 ID');
});

test('FND725-6 重复人物/岗位记录显式拒绝，不按数组顺序挑人', () => {
  const twoSeats = [workshop, { ...workshop, actingPersonId: successor.personId }];
  eq(resolveR2NpcContact({ people: [original, successor], seats: [...twoSeats].reverse() }, role), {
    kind: 'unavailable', target: 'role', id: workshop.roleId, reason: 'ambiguous-record',
  }, '重复岗位无推定授权');
  eq(resolveR2NpcContact({ people: [original, { ...original, publicAnchorId: null }], seats: [workshop] }, role), {
    kind: 'unavailable', target: 'role', id: workshop.roleId, reason: 'ambiguous-record',
  }, '人物冲突不能冒充正常缺席');
});

test('FND725-7 冻结输入多次查询相同；附加模型字段不是调用、授权或写入来源', () => {
  let modelCalls = 0;
  const fixture = Object.freeze({
    people: Object.freeze([Object.freeze({ ...original })]),
    seats: Object.freeze([Object.freeze({ ...workshop })]),
    model: () => { modelCalls += 1; throw new Error('联络查询不调用模型'); },
    suggestedHolder: successor.personId,
  });
  const before = JSON.stringify(fixture);
  const first = resolveR2NpcContact(fixture, role);
  eq(resolveR2NpcContact(fixture, role), first, '可重复投影');
  eq(first.kind === 'role-holder' && first.personId, original.personId, '忽略外部建议');
  eq(JSON.stringify(fixture), before, '输入库不变');
  eq(modelCalls, 0, '无模型请求');
});

report('WS-FND-725');
