/**
 * WS-FND-572 · 见证白名单、两本账的房间隔离、`forgetNpcTalk` 的作用范围与 `attachStoryWitness` 的订阅行为(b4 覆盖缺口 #7、#8)。
 *
 * 缺口:`knownWitnessIds`(房间在「见证账没读回来」的玩家快照上带它,库层只并入这里认得的 Boss id)与
 * `npcTalkStateKeyOf`(差事账与见证账共用的键)在全部套件里零提及。
 * 前者返回空集 ⇒ 库层把读失败那一局之后的所有见证当垃圾丢掉,等于没并入;
 * 后者键形一变(例如丢掉房间)⇒ 两个房间共用一份账,「在 B 房看到 A 房接过的任务 / 见证过的 Boss」,且没有任何东西报错。
 * `forgetNpcTalk` 生产里没有调用点,只有套件拿它模拟「进程被杀」,它清多了(别人的账)或清少了(见证账)都会让依赖它的套件误判。
 *
 * 判据:
 *   1 `knownWitnessIds` 恰是内容表八只 Boss;每次现取新集合(调用方改它不影响下一次);不含原型链键
 *   2 `npcTalkStateKeyOf`:同入参同键;任一分量不同就不同键;`('a','bc')` 与 `('ab','c')` 不撞
 *   3 ★ 差事账按房间隔离:A 房接的差事 B 房读不到;清 B 房不动 A 房
 *   4 ★ 见证账按房间隔离:A 房见证的 Boss B 房读不到;清 B 房不动 A 房
 *   5 ★ `forgetNpcTalk` 只清「这一个键」的两本账;返回值只表示差事账本有没有被清掉(只有见证账时为 false)
 *   6 `attachStoryWitness`:只订 `story_boss_witness` 一个种类;合法事件记进**绑定的房间**;垃圾负载不抛、不入账;取消订阅后不再记
 *   7 重复挂到同一房间的同一总线:账是集合,双挂也只记一条(订阅条数由 WS-FND-310 钉,这里钉「就算双挂账也不翻倍」)
 *
 * 测试回调全部同步(harness 的 `test()` 不等待 async)。
 *
 * 运行:`node tests/WS-FND-572-witness-keys-and-attach.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BOSS_LIST, TOTAL_BOSS_COUNT } from '../shared/constants/bosses.ts';
import {
  attachStoryWitness,
  forgetNpcTalk,
  npcTalkLedgerOf,
  npcTalkStateKeyOf,
  recordStoryWitness,
  setNpcTalkLedger,
  storyWitnessOf,
} from '../server/src/net/actions/npc_talk.ts';
import {
  STORY_BOSS_WITNESS_KIND,
  isWitnessableBoss,
  knownWitnessIds,
  storyBossWitnessPayload,
  type StoryWitnessBusLike,
  type StoryWitnessEventLike,
} from '../server/src/npc/story_witness.ts';

const JELLY = 'boss_jelly_king';
const RA = 'r_p572_a';
const RB = 'r_p572_b';
const QUEST = 'quest_p572';

/** 假总线:记下每次 `on` 的种类与处理器;`emit` 只投给种类完全相同且没取消的订阅。 */
function fakeBus(): {
  bus: StoryWitnessBusLike;
  subs: { pattern: string; off: boolean }[];
  emit: (kind: string, payload: unknown) => void;
} {
  const subs: { pattern: string; handler: (e: StoryWitnessEventLike) => void; off: boolean }[] = [];
  const bus: StoryWitnessBusLike = {
    on(pattern, handler) {
      const s = { pattern, handler, off: false };
      subs.push(s);
      return () => { s.off = true; };
    },
  };
  const emit = (kind: string, payload: unknown): void => {
    for (const s of subs) if (!s.off && s.pattern === kind) s.handler({ kind, payload });
  };
  return { bus, subs, emit };
}

test('FND572-1 knownWitnessIds:恰是内容表八只 Boss,每次现取新集合,不含原型链键', () => {
  const ids = knownWitnessIds();
  eq(TOTAL_BOSS_COUNT, 8, '前提:内容表八只');
  eq(ids.size, TOTAL_BOSS_COUNT, '集合大小 = Boss 数');
  eq([...ids].sort(), BOSS_LIST.map((b) => b.id).sort(), '成员恰是内容表的 Boss id');
  for (const id of ids) ok(isWitnessableBoss(id), `${id} 过 isWitnessableBoss`);
  for (const junk of ['constructor', '__proto__', 'toString', 'boss_ghost', '']) ok(!ids.has(junk), `不含 ${JSON.stringify(junk)}`);
  ids.add('boss_ghost');
  ids.delete(JELLY);
  const again = knownWitnessIds();
  ok(again !== ids, '每次返回新对象');
  ok(!again.has('boss_ghost'), '上一次调用方加的垃圾不会漏进下一次');
  ok(again.has(JELLY), '上一次调用方删掉的 id 下一次仍在');
});

test('FND572-2 npcTalkStateKeyOf:同入参同键;任一分量不同就不同键;分量边界不撞', () => {
  eq(npcTalkStateKeyOf(RA, 'u1'), npcTalkStateKeyOf(RA, 'u1'), '同入参同键');
  const pairs: [string, string][] = [
    [RA, 'u1'], [RB, 'u1'], [RA, 'u2'], ['a', 'bc'], ['ab', 'c'], ['abc', ''], ['', 'abc'], ['a', 'b'], ['b', 'a'],
  ];
  const keys = pairs.map(([r, u]) => npcTalkStateKeyOf(r, u));
  eq(new Set(keys).size, pairs.length, '九组不同的 (房间, 玩家) 得到九个不同的键');
});

test('FND572-3 ★ 差事账按房间隔离:A 房接的差事 B 房读不到;清 B 房不动 A 房', () => {
  const U = 'u_p572_q';
  setNpcTalkLedger(RA, U, { inventory: {}, quests: { [QUEST]: 'accepted' } });
  try {
    eq(npcTalkLedgerOf(RA, U).quests[QUEST], 'accepted', 'A 房读得到');
    eq(npcTalkLedgerOf(RB, U).quests[QUEST], undefined, '★ B 房读不到同一玩家在 A 房接的差事');
    eq(forgetNpcTalk(RB, U), false, '清 B 房:B 房本来没有差事账 ⇒ false');
    eq(npcTalkLedgerOf(RA, U).quests[QUEST], 'accepted', '清 B 房不动 A 房');
  } finally {
    forgetNpcTalk(RA, U);
  }
  eq(npcTalkLedgerOf(RA, U).quests[QUEST], undefined, '清 A 房后 A 房也没了');
});

test('FND572-4 ★ 见证账按房间隔离:A 房见证的 Boss B 房读不到;清 B 房不动 A 房', () => {
  const U = 'u_p572_w';
  eq(recordStoryWitness(RA, U, JELLY), true, 'A 房记入');
  try {
    eq(storyWitnessOf(RA, U), [JELLY], 'A 房读得到');
    eq(storyWitnessOf(RB, U), [], '★ B 房读不到同一玩家在 A 房的见证');
    forgetNpcTalk(RB, U);
    eq(storyWitnessOf(RA, U), [JELLY], '清 B 房不动 A 房');
    eq(recordStoryWitness(RB, U, JELLY), true, 'B 房对同一 Boss 照样能记(两房互不占用)');
  } finally {
    forgetNpcTalk(RA, U);
    forgetNpcTalk(RB, U);
  }
  eq(storyWitnessOf(RA, U), [], '清完 A 房为空');
  eq(storyWitnessOf(RB, U), [], '清完 B 房为空');
});

test('FND572-5 ★ forgetNpcTalk 只清「这一个键」的两本账;返回值只表示差事账本有没有被清掉', () => {
  const U = 'u_p572_f';
  const V = 'u_p572_f_other';
  setNpcTalkLedger(RA, U, { inventory: {}, quests: { [QUEST]: 'completed' } });
  recordStoryWitness(RA, U, JELLY);
  setNpcTalkLedger(RA, V, { inventory: {}, quests: { [QUEST]: 'accepted' } });
  recordStoryWitness(RA, V, JELLY);
  try {
    eq(forgetNpcTalk(RA, U), true, '有差事账 ⇒ true');
    eq(npcTalkLedgerOf(RA, U).quests[QUEST], undefined, 'U 的差事账清了');
    eq(storyWitnessOf(RA, U), [], '★ U 的见证账一并清了');
    eq(npcTalkLedgerOf(RA, V).quests[QUEST], 'accepted', '★ 同房别的玩家差事账不动');
    eq(storyWitnessOf(RA, V), [JELLY], '★ 同房别的玩家见证账不动');
    eq(forgetNpcTalk(RA, U), false, '幂等:再清一次 ⇒ false');
    recordStoryWitness(RA, U, JELLY);
    eq(forgetNpcTalk(RA, U), false, '只有见证账、没有差事账 ⇒ 返回 false(返回值只看差事账本)');
    eq(storyWitnessOf(RA, U), [], '但见证账确实清了');
  } finally {
    forgetNpcTalk(RA, U);
    forgetNpcTalk(RA, V);
  }
});

test('FND572-6 attachStoryWitness:只订 story_boss_witness;合法事件记进绑定的房间;垃圾不抛不入账;取消订阅后不再记', () => {
  const U = 'u_p572_a';
  const { bus, subs, emit } = fakeBus();
  const off = attachStoryWitness(bus, RA);
  try {
    eq(subs.length, 1, '只订一条');
    eq(subs[0]!.pattern, STORY_BOSS_WITNESS_KIND, '种类恰是 story_boss_witness(不订通配、不订主线事件)');
    emit(STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload(U, JELLY));
    eq(storyWitnessOf(RA, U), [JELLY], '★ 记进绑定的房间 A');
    eq(storyWitnessOf(RB, U), [], '没有漏进房间 B');
    const garbage: unknown[] = [
      null, undefined, 7, 'x', [], {}, { userId: U }, { bossId: JELLY }, { userId: '', bossId: JELLY },
      { userId: U, bossId: 'boss_ghost' }, { userId: U, bossId: 'constructor' }, { userId: 7, bossId: JELLY },
    ];
    for (const g of garbage) emit(STORY_BOSS_WITNESS_KIND, g);
    eq(storyWitnessOf(RA, U), [JELLY], '★ 十二条垃圾负载没抛、也没改账');
    off();
    emit(STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload('u_p572_after_off', JELLY));
    eq(storyWitnessOf(RA, 'u_p572_after_off'), [], '取消订阅后不再记');
  } finally {
    forgetNpcTalk(RA, U);
    forgetNpcTalk(RA, 'u_p572_after_off');
  }
});

test('FND572-7 重复挂到同一房间:账是集合,双挂也只记一条(订阅条数由 WS-FND-310 钉)', () => {
  const U = 'u_p572_dup';
  const { bus, subs, emit } = fakeBus();
  const off1 = attachStoryWitness(bus, RA);
  const off2 = attachStoryWitness(bus, RA);
  try {
    eq(subs.length, 2, '前提:确实挂了两条订阅');
    emit(STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload(U, JELLY));
    eq(storyWitnessOf(RA, U), [JELLY], '★ 两条订阅各收一次,账里仍只有一条');
    eq(recordStoryWitness(RA, U, JELLY), false, '再直接记同一条 ⇒ false(没有多记)');
  } finally {
    off1();
    off2();
    forgetNpcTalk(RA, U);
  }
});

report('WS-FND-572');
