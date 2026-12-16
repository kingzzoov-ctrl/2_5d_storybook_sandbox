/**
 * WS-FND-726 · R2 溪湾工程合同组合。仅测试夹具，不接服务器；
 * “已观察的意图”始终不等于已扣材料、已保存或已发货。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type {
  R2Ch01Command, R2Ch01Fact, R2Ch01Request, R2Ch01RequestScope,
} from '../server/src/quests/r2_ch01_progress.ts';
import {
  createR2Ch01DesignHarness, type FixtureAttestation, type FixtureNpcSnapshot,
} from './fixtures/r2_ch01_design_harness.ts';

const bay = { worldSaveId: 'fixture-bay-a', saveEpoch: 'epoch-1', mapVersion: 'paper-map-1' } as const;
const secondBay = { ...bay, worldSaveId: 'fixture-bay-b' };
const newEpoch = { ...bay, saveEpoch: 'epoch-2' };
const revision = { ...bay, mapVersion: 'paper-map-1-compatible' };
const one = 'fixture-actor-a';
const two = 'fixture-actor-b';
const roomFact = (
  verified: R2Ch01Fact | null, actorId: string = one, save: R2Ch01RequestScope = bay, authorized = true,
): FixtureAttestation => ({ save, actorId, verified, authorized });
const request = (requestId: string, command: R2Ch01Command, scope: R2Ch01RequestScope = bay): R2Ch01Request =>
  ({ scope, requestId, command });
const fill = request('trial-water', { kind: 'minimum-supply', route: 'repair', expectedPublicRev: 0 });
const repairFlow = roomFact({ kind: 'minimum-supply', route: 'repair' });
const courierFlow = roomFact({ kind: 'minimum-supply', route: 'courier' });
const role = { kind: 'role', id: 'workshop-contact' } as const;
const npc: FixtureNpcSnapshot = {
  scope: bay, tick: 1, publicRev: 0,
  roster: {
    people: [{ personId: 'carpenter', displayName: '工坊联系人', stage: 'ADULT', publicAnchorId: 'workshop' }],
    seats: [{ roleId: 'workshop-contact', actingPersonId: 'carpenter', publishedBoardId: 'workshop-board' }],
  },
  boardAnchors: { 'workshop-board': 'workshop' },
};

test('FND726-1 同分片同帧的角色联系落在灰盒公共锚，缺席按已发布公告受理', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.advanceTo(1);
  const holder = h.contact(role, npc);
  ok(holder.status === 'located');
  if (holder.status === 'located') eq([holder.anchor, holder.contact.kind], ['workshop', 'role-holder']);

  const vacant = { ...npc, roster: { people: [], seats: npc.roster.seats } };
  const board = h.contact(role, vacant);
  ok(board.status === 'located');
  if (board.status === 'located') eq([board.anchor, board.contact.kind], ['workshop', 'public-board']);
  eq(h.observedIntents(), [], '读位置与席位不改变权限、奖励或世界');
});

test('FND726-2 拒绝异世界、旧世代、异图或未公开可达的联系人锚', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.advanceTo(1);
  for (const scope of [secondBay, newEpoch, revision]) {
    eq(h.contact(role, { ...npc, scope }), { status: 'unavailable', reason: 'foreign-snapshot' });
  }
  const toArena = { ...npc,
    roster: { seats: npc.roster.seats, people: [{ ...npc.roster.people[0]!, publicAnchorId: 'optional-arena-gate' }] },
  };
  eq(h.contact(role, toArena), { status: 'unavailable', reason: 'anchor-unavailable' });
  eq(h.contact(role, { ...npc, roster: { people: [], seats: npc.roster.seats }, boardAnchors: {} }),
    { status: 'unavailable', reason: 'anchor-unavailable' });
});

test('FND726-3 时点与公共版任一过期，NPC 资料不旧盖新；时间来自夹具而非墙钟', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.advanceTo(2);
  eq(h.contact(role, npc), { status: 'unavailable', reason: 'stale-snapshot' });
  ok(h.contact(role, { ...npc, tick: 2 }).status === 'located');
  eq(h.submit(fill, repairFlow).status, 'committed');
  eq(h.contact(role, { ...npc, tick: 2 }), { status: 'unavailable', reason: 'stale-snapshot' });
  ok(h.contact(role, { ...npc, tick: 2, publicRev: 1 }).status === 'located');
});

test('FND726-4 地点可达、有人受理都不是权威过水事实或写许可', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.advanceTo(1);
  ok(h.contact(role, npc).status === 'located');
  const sightOnly = h.submit(fill, roomFact(null));
  ok(sightOnly.status === 'denied' && sightOnly.reason === 'UNVERIFIED');
  const unrelated = h.submit(fill, courierFlow);
  ok(unrelated.status === 'denied' && unrelated.reason === 'UNVERIFIED');
  const unauthorized = h.submit(fill, { ...repairFlow, authorized: false });
  ok(unauthorized.status === 'denied' && unauthorized.reason === 'UNAUTHORIZED');
  eq(h.publicView().minimumSupply, false);
  eq(h.observedIntents(), []);
});

test('FND726-5 三条独立的测试事实合到一条公共过水转移（不验证实际流体）', () => {
  const scenarios = [
    { command: fill, attested: repairFlow, name: 'repair' },
    { command: request('trial-water', { kind: 'minimum-supply', route: 'courier', expectedPublicRev: 0 }),
      attested: courierFlow, name: 'courier' },
    { command: request('trial-water', { kind: 'minimum-supply', route: 'ecology', expectedPublicRev: 0 }),
      attested: roomFact({ kind: 'minimum-supply', route: 'ecology' }), name: 'ecology' },
  ] as const;
  const keys: string[] = [];
  for (const scenario of scenarios) {
    const h = createR2Ch01DesignHarness(bay);
    eq(h.submit(scenario.command, scenario.attested).status, 'committed');
    eq([h.publicView().minimumSupply, h.publicView().supplyRoute, h.publicView().publicRev],
      [true, scenario.name, 1]);
    const intent = h.observedIntents()[0];
    ok(intent?.kind === 'public-transition' && intent.transition === 'minimum-supply');
    keys.push(intent!.key);
  }
  eq(new Set(keys).size, 1, '三条解法不是三份公共最低供水');
});

test('FND726-6 并发同版首修只接一单，另一支刷新后仍可恢复', () => {
  const h = createR2Ch01DesignHarness(bay);
  const home = roomFact({ kind: 'restore-service', service: 'home-wheel' });
  const ferry = roomFact({ kind: 'restore-service', service: 'post-ferry' }, two);
  const early = h.submit(request('service-home', { kind: 'restore-service', service: 'home-wheel', expectedPublicRev: 0 }), home);
  ok(early.status === 'denied' && early.reason === 'MINIMUM_NOT_RESTORED');
  h.submit(fill, repairFlow);
  eq(h.submit(request('service-home', { kind: 'restore-service', service: 'home-wheel', expectedPublicRev: 1 }), home).status,
    'committed');
  const lost = h.submit(request('service-ferry', { kind: 'restore-service', service: 'post-ferry', expectedPublicRev: 1 }), ferry);
  ok(lost.status === 'refresh' && lost.reason === 'STALE_PUBLIC_REV');
  eq(lost.intents, []);
  eq(h.observedIntents().length, 2, '旧版本没触发第二份公共写入意图');
  eq(h.submit(request('service-ferry-r2', { kind: 'restore-service', service: 'post-ferry', expectedPublicRev: 2 }), ferry).status,
    'committed');
  eq(h.publicView(), { publicRev: 3, minimumSupply: true, supplyRoute: 'repair', homeWheel: true, postFerry: true,
    firstService: 'home-wheel' });
});

test('FND726-7 同 actor/request 两分片和两世代不能偷用对方证据或内存镜像', () => {
  const old = createR2Ch01DesignHarness(bay);
  old.submit(fill, repairFlow);
  for (const scope of [secondBay, newEpoch]) {
    const h = createR2Ch01DesignHarness(scope);
    const matchedRequest = { ...fill, scope };
    const foreign = h.submit(matchedRequest, repairFlow);
    ok(foreign.status === 'denied' && foreign.reason === 'WRONG_SAVE');
    eq(h.observedIntents(), []);
    eq(h.publicView().minimumSupply, false);
    const local = h.submit(matchedRequest, roomFact({ kind: 'minimum-supply', route: 'repair' }, one, scope));
    eq(local.status, 'committed');
    ok(h.observedIntents()[0]?.key !== old.observedIntents()[0]?.key, '世界或世代键在去重根上不同');
    let denied = false;
    try { createR2Ch01DesignHarness(scope, { checkpoint: old.checkpoint() }); }
    catch (e) { denied = e instanceof Error && e.message.includes('Foreign fixture checkpoint'); }
    ok(denied, '拒绝跨范围回读内存镜像');
  }
});

test('FND726-8 同世代兼容图版回读一个收据；未声明的地图拒绝', () => {
  const initial = createR2Ch01DesignHarness(bay);
  const first = initial.submit(fill, repairFlow);
  const h = createR2Ch01DesignHarness(revision, {
    checkpoint: initial.checkpoint(), compatibleMaps: [bay.mapVersion, revision.mapVersion],
  });
  const replay = h.submit({ ...fill, scope: revision }, roomFact({ kind: 'minimum-supply', route: 'repair' }, one, revision));
  ok(first.status === 'committed' && replay.status === 'replayed');
  if (first.status === 'committed' && replay.status === 'replayed') eq(replay.receipt, first.receipt);
  eq(h.observedIntents().length, 1);
  const badMap = h.submit({ ...fill, scope: { ...bay, mapVersion: 'unknown' } }, repairFlow);
  ok(badMap.status === 'denied' && badMap.reason === 'INCOMPATIBLE_MAP');
});

test('FND726-9 内存提交前取消既不记收据也不落意图，重试只应用一次', () => {
  const h = createR2Ch01DesignHarness(bay);
  eq(h.submit(fill, repairFlow, true), { status: 'fixture-aborted', currentPublicRev: 0, intents: [] });
  eq(h.publicView().minimumSupply, false);
  eq(h.observedIntents(), []);
  eq(h.submit(fill, repairFlow).status, 'committed');
  eq(h.submit(fill, repairFlow).status, 'replayed');
  eq(h.observedIntents().length, 1);
});

test('FND726-10 晚到人能读共享成果和自己见证，不能领取别人的工料回报', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.submit(fill, repairFlow);
  h.submit(request('seen-late', { kind: 'witness' }), roomFact({ kind: 'witness' }, two));
  eq(h.personalView(two).witnessedMinimum, true);
  eq(h.personalView(one).witnessedMinimum, false);
  eq(h.personalView(two).contributedRoutes, []);
  const early = h.submit(request('try-late-reward', { kind: 'claim-first-reward' }), roomFact({ kind: 'claim-first-reward' }, two));
  ok(early.status === 'denied' && early.reason === 'PERSONAL_NOT_READY');
  eq(h.observedIntents().map((i) => i.kind), ['public-transition']);
});

test('FND726-11 同人同章的首次领取，内存回读后仍只有一条待发意图', () => {
  const h = createR2Ch01DesignHarness(bay);
  h.submit(fill, repairFlow);
  h.submit(request('prep-escort', { kind: 'prepare', route: 'courier' }), roomFact({ kind: 'prepare', route: 'courier' }));
  h.submit(request('do-escort', { kind: 'contribute', route: 'courier' }), roomFact({ kind: 'contribute', route: 'courier' }));
  h.submit(request('confirm-seen', { kind: 'witness' }), roomFact({ kind: 'witness' }));
  const claim = request('claim-own', { kind: 'claim-first-reward' });
  const first = h.submit(claim, roomFact({ kind: 'claim-first-reward' }));
  ok(first.status === 'committed' && first.intents[0]?.kind === 'reward-intent');
  const resumed = createR2Ch01DesignHarness(bay, { checkpoint: h.checkpoint() });
  eq(resumed.submit(claim, roomFact({ kind: 'claim-first-reward' })).status, 'replayed');
  eq(resumed.submit(request('different-click', { kind: 'claim-first-reward' }), roomFact({ kind: 'claim-first-reward' })).status,
    'unchanged');
  eq(resumed.observedIntents().map((i) => i.kind), ['public-transition', 'reward-intent']);
  eq(resumed.personalView(two).firstRewardIntentKey, null);
});

process.exitCode = report('WS-FND-726  R2 溪湾合同组合内存夹具');
