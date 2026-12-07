/**
 * WS-FND-401 · L7「章末 Boss 见证」只记账:进程内见证账与总线订阅(V7 / L7)。
 *
 * 钉 `server/src/net/actions/npc_talk.ts` 里新增的四个导出(与差事账 `QUEST_LEDGER` 同键形:房间 + 玩家):
 *   1 `recordStoryWitness`:首次入账 true、重复 false;`storyWitnessOf` 给升序去重的副本;别的人 / 别的房间互不影响
 *   2 垃圾不入账:内容表之外的 Boss id、空串、原型链键、空 userId / roomId、非字符串
 *   3 `forgetNpcTalk` 一并清见证账(夹具「进程被杀」要清干净)
 *   4 `restoreStoryWitness`:读回只做并集(单调,取并集不会把真见证当脏数据),认不得的 id 丢弃,坏入参不抛
 *   5 `attachStoryWitness(bus, roomId)`:只订 `story_boss_witness` 一个种类;合法事件入账;垃圾负载不抛不入账;返回取消订阅函数
 *   6 真 `EventBus`:同帧多人、同一人重复、别的种类事件(主线 boss 进度)不入账;两个房间各挂一份互不串
 *   7 单帧事件超上限被总线丢弃时订阅方不崩,下一帧照常入账
 *
 * 基线(没有这些导出)上落在「断言红」:每条判据先断言导出存在。
 *
 * 运行:`node tests/WS-FND-401-story-witness-ledger.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { EventBus, MAX_EVENTS_PER_FRAME } from '../server/src/events/bus.ts';
import * as talk from '../server/src/net/actions/npc_talk.ts';

const KIND = 'story_boss_witness';
const JELLY = 'boss_jelly_king';
const BEAVER = 'boss_beaver_mecha';
const FOX = 'boss_fox_kitsune';

type Ev = { kind: string; payload: Record<string, unknown>; source: string };

function need(...names: string[]): void {
  for (const n of names) ok(typeof (talk as unknown as Record<string, unknown>)[n] === 'function', `前提:npc_talk 导出函数 ${n}`);
}

test('FND401-1 入账 / 重复不多记 / 升序去重副本 / 人与房间互不影响', () => {
  need('recordStoryWitness', 'storyWitnessOf');
  const R = 'r401a';
  try {
    eq(talk.storyWitnessOf(R, 'u1'), [], '没见证 ⇒ 空数组');
    eq(talk.recordStoryWitness(R, 'u1', JELLY), true, '首次入账');
    eq(talk.recordStoryWitness(R, 'u1', JELLY), false, '同一人同一只重复 ⇒ 不多记');
    eq(talk.recordStoryWitness(R, 'u1', FOX), true, '第二只');
    eq(talk.recordStoryWitness(R, 'u1', BEAVER), true, '第三只');
    eq(talk.storyWitnessOf(R, 'u1'), [BEAVER, FOX, JELLY], '升序去重');
    eq(talk.storyWitnessOf(R, 'u2'), [], '别的玩家不受影响');
    eq(talk.storyWitnessOf('r401b', 'u1'), [], '别的房间不受影响');
    const copy = talk.storyWitnessOf(R, 'u1');
    copy.push('boss_ghost');
    eq(talk.storyWitnessOf(R, 'u1'), [BEAVER, FOX, JELLY], '读口给的是副本:改它不动账');
  } finally {
    talk.forgetNpcTalk(R, 'u1');
  }
});

test('FND401-2 垃圾不入账:未知 Boss id / 空串 / 原型链键 / 空 userId / 空 roomId / 非字符串', () => {
  need('recordStoryWitness', 'storyWitnessOf');
  const R = 'r401c';
  try {
    const junkBoss: unknown[] = ['boss_ghost', '', ' ', 'constructor', '__proto__', 'toString', 'BOSS_JELLY_KING', 7, null, undefined, {}, [JELLY]];
    for (const b of junkBoss) eq(talk.recordStoryWitness(R, 'u1', b as string), false, `${JSON.stringify(b)} 不入账`);
    eq(talk.recordStoryWitness(R, '', JELLY), false, '空 userId 不建账');
    eq(talk.recordStoryWitness('', 'u1', JELLY), false, '空 roomId 不建账');
    eq(talk.recordStoryWitness(R, 7 as unknown as string, JELLY), false, '非字符串 userId 不建账');
    eq(talk.storyWitnessOf(R, 'u1'), [], '什么都没记');
    eq(talk.storyWitnessOf(R, ''), [], '空 userId 读不出东西');
  } finally {
    talk.forgetNpcTalk(R, 'u1');
  }
});

test('FND401-3 forgetNpcTalk 一并清见证账', () => {
  need('recordStoryWitness', 'storyWitnessOf');
  const R = 'r401d';
  talk.recordStoryWitness(R, 'u1', JELLY);
  talk.recordStoryWitness(R, 'u2', JELLY);
  talk.forgetNpcTalk(R, 'u1');
  eq(talk.storyWitnessOf(R, 'u1'), [], 'u1 被清');
  eq(talk.storyWitnessOf(R, 'u2'), [JELLY], 'u2 不受影响');
  talk.forgetNpcTalk(R, 'u2');
  eq(talk.storyWitnessOf(R, 'u2'), [], 'u2 也清掉');
});

test('FND401-4 restoreStoryWitness 只做并集:返回真新增条数;认不得的 id 丢弃;坏入参不抛', () => {
  need('recordStoryWitness', 'storyWitnessOf', 'restoreStoryWitness');
  const R = 'r401e';
  try {
    eq(talk.restoreStoryWitness(R, 'u1', [JELLY, 'boss_ghost', FOX]), 2, '新增 2 条(未知 id 丢弃)');
    eq(talk.restoreStoryWitness(R, 'u1', [JELLY, FOX]), 0, '再读一遍 ⇒ 0 新增(幂等)');
    talk.recordStoryWitness(R, 'u1', BEAVER);
    eq(talk.restoreStoryWitness(R, 'u1', [JELLY]), 0, '库里更少 ⇒ 不压掉在途见证');
    eq(talk.storyWitnessOf(R, 'u1'), [BEAVER, FOX, JELLY], '并集');
    for (const bad of [null, undefined, 'boss_jelly_king', 7, {}, [1, null, {}]]) {
      eq(talk.restoreStoryWitness(R, 'u2', bad as unknown as string[]), 0, `坏入参 ${JSON.stringify(bad)} ⇒ 0,不抛`);
    }
    eq(talk.storyWitnessOf(R, 'u2'), [], '坏入参没建账');
    eq(talk.restoreStoryWitness(R, '', [JELLY]), 0, '空 userId ⇒ 0');
  } finally {
    talk.forgetNpcTalk(R, 'u1');
    talk.forgetNpcTalk(R, 'u2');
  }
});

test('FND401-5 attachStoryWitness(假总线):只订一个种类;合法入账;垃圾负载不抛不入账;返回取消订阅', () => {
  need('attachStoryWitness', 'storyWitnessOf');
  const R = 'r401f';
  const handlers: { pattern: string; fn: (e: Ev) => void }[] = [];
  let offs = 0;
  const fake = {
    on(pattern: string, fn: (e: Ev) => void): () => void {
      handlers.push({ pattern, fn });
      return () => { offs += 1; };
    },
  };
  try {
    const off = talk.attachStoryWitness(fake, R);
    eq(handlers.length, 1, '只订阅一次');
    eq(handlers[0]!.pattern, KIND, '只订 story_boss_witness 一个种类(不是通配,也不是主线事件)');
    const fn = handlers[0]!.fn;
    fn({ kind: KIND, payload: { userId: 'u1', bossId: JELLY }, source: 'u1' });
    eq(talk.storyWitnessOf(R, 'u1'), [JELLY], '合法事件入账');
    const garbage: unknown[] = [
      {}, { userId: 'u1' }, { bossId: JELLY }, { userId: '', bossId: JELLY }, { userId: 'u1', bossId: '' },
      { userId: 7, bossId: JELLY }, { userId: 'u1', bossId: 7 }, { userId: 'u1', bossId: 'boss_ghost' },
      { userId: 'u9', bossId: 'constructor' }, undefined, null,
    ];
    for (const p of garbage) fn({ kind: KIND, payload: p as Record<string, unknown>, source: 'x' });
    eq(talk.storyWitnessOf(R, 'u1'), [JELLY], '垃圾负载不抛、不多记');
    eq(talk.storyWitnessOf(R, 'u9'), [], '未知 Boss 不借别的字段上账');
    eq(typeof off, 'function', '返回取消订阅函数');
    off();
    eq(offs, 1, '取消订阅真的转给了总线');
  } finally {
    talk.forgetNpcTalk(R, 'u1');
    talk.forgetNpcTalk(R, 'u9');
  }
});

test('FND401-6 真 EventBus:同帧多人、重复、别的种类不入账;两个房间各挂一份互不串', () => {
  need('attachStoryWitness', 'storyWitnessOf');
  const RA = 'r401g';
  const RB = 'r401h';
  const busA = new EventBus();
  const busB = new EventBus();
  try {
    talk.attachStoryWitness(busA, RA);
    talk.attachStoryWitness(busB, RB);
    busA.emit(KIND, { userId: 'u1', bossId: JELLY }, 'u1');
    busA.emit(KIND, { userId: 'u2', bossId: JELLY }, 'u2');
    busA.emit(KIND, { userId: 'u1', bossId: JELLY }, 'u1');
    busA.emit('mainline_boss_progress', { userId: 'u3', bossId: JELLY, hpRatio: 0 }, 'u3');
    busB.emit(KIND, { userId: 'u4', bossId: FOX }, 'u4');
    busA.drain();
    busB.drain();
    eq(talk.storyWitnessOf(RA, 'u1'), [JELLY], 'u1 一条(重复不多记)');
    eq(talk.storyWitnessOf(RA, 'u2'), [JELLY], 'u2 同帧也记上(不只最后一击者)');
    eq(talk.storyWitnessOf(RA, 'u3'), [], '主线 boss 进度事件不是见证');
    eq(talk.storyWitnessOf(RB, 'u4'), [FOX], 'B 房的人记在 B 房');
    eq(talk.storyWitnessOf(RA, 'u4'), [], 'B 房的事件没有串进 A 房');
    eq(busA.totals.errors + busB.totals.errors, 0, '订阅方没有抛错');
  } finally {
    for (const [r, u] of [[RA, 'u1'], [RA, 'u2'], [RA, 'u3'], [RB, 'u4'], [RA, 'u4']] as const) talk.forgetNpcTalk(r, u);
  }
});

test('FND401-7 单帧超上限被总线丢弃时订阅方不崩,下一帧照常入账', () => {
  need('attachStoryWitness', 'storyWitnessOf');
  const R = 'r401i';
  const bus = new EventBus();
  try {
    talk.attachStoryWitness(bus, R);
    for (let i = 0; i < MAX_EVENTS_PER_FRAME + 10; i += 1) bus.emit('filler_401', { i }, 'x');
    bus.emit(KIND, { userId: 'u1', bossId: JELLY }, 'u1');
    const stats = bus.drain();
    ok(stats.dropped > 0, `前提:这一帧真的丢了事件(dropped=${stats.dropped})`);
    eq(bus.totals.errors, 0, '丢事件不让订阅方抛错');
    bus.emit(KIND, { userId: 'u1', bossId: FOX }, 'u1');
    bus.drain();
    ok(talk.storyWitnessOf(R, 'u1').includes(FOX), '下一帧的见证照常入账');
  } finally {
    talk.forgetNpcTalk(R, 'u1');
  }
});

report('WS-FND-401');
