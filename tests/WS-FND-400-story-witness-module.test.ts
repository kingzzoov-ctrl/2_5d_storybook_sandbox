/**
 * WS-FND-400 · L7「章末 Boss 见证」只记账:事件种类、负载、事件解析与「认得的 Boss」的纯模块(V7 / L7)。
 *
 * 范围是「记账」:谁在 Boss 被打倒的那一刻算见证者,把这件事落进玩家账。**不开门、不加守者提示、不改六步状态机。**
 * 本文件只钉新文件 `server/src/npc/story_witness.ts` 的形状:
 *   1 事件种类串是字面量 `story_boss_witness`,且与六条主线事件种类都不同(主线订阅方不会被它误唤醒)
 *   2 负载构造器只产出 `{ userId, bossId }` 两个键
 *   3 `witnessOfEvent`:只认种类对、userId / bossId 都是非空字符串的事件;其余一律 `null`(垃圾拦在记账之前)
 *   4 `isWitnessableBoss`:内容表里的八只 Boss 才算;垃圾 id、原型链键都不算
 *   5 该文件只 import `shared`(不新增任何 server 目录边;`WS-FND-244` 的边表不用动)
 *
 * 基线(没有这个文件)上本套件在**加载期**报 `ERR_MODULE_NOT_FOUND`,属于「缺模块」红,不是断言红。
 *
 * 运行:`node tests/WS-FND-400-story-witness-module.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BOSS_BY_ID, BOSS_LIST, TOTAL_BOSS_COUNT } from '../shared/constants/bosses.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import {
  STORY_BOSS_WITNESS_KIND,
  isWitnessableBoss,
  storyBossWitnessPayload,
  witnessOfEvent,
} from '../server/src/npc/story_witness.ts';

const JELLY = 'boss_jelly_king';
const ev = (kind: string, payload: Record<string, unknown>) => ({ kind, payload, source: 'x' });

test('FND400-1 事件种类是字面量 story_boss_witness,且不与六条主线事件种类重名', () => {
  eq(STORY_BOSS_WITNESS_KIND, 'story_boss_witness', '种类串');
  for (const [k, v] of Object.entries(MAINLINE_BUS_KIND)) ok(v !== STORY_BOSS_WITNESS_KIND, `不与主线 ${k}(${v}) 重名`);
  ok(!STORY_BOSS_WITNESS_KIND.startsWith('mainline_'), '不带 mainline_ 前缀');
});

test('FND400-2 负载构造器只产出 { userId, bossId }', () => {
  const p = storyBossWitnessPayload('u1', JELLY);
  eq(p, { userId: 'u1', bossId: JELLY }, '负载形状');
  eq(Object.keys(p), ['userId', 'bossId'], '键序固定');
});

test('FND400-3 witnessOfEvent:只认种类对且两个字段都是非空字符串的事件', () => {
  eq(witnessOfEvent(ev(STORY_BOSS_WITNESS_KIND, { userId: 'u1', bossId: JELLY })), { userId: 'u1', bossId: JELLY }, '合法事件');
  eq(witnessOfEvent(ev(STORY_BOSS_WITNESS_KIND, { userId: 'u1', bossId: JELLY, extra: 1 })), { userId: 'u1', bossId: JELLY }, '多余键忽略');
  eq(witnessOfEvent(ev(MAINLINE_BUS_KIND.bossProgress, { userId: 'u1', bossId: JELLY })), null, '种类不对 ⇒ null');
  const bad: Record<string, unknown>[] = [
    {}, { userId: 'u1' }, { bossId: JELLY }, { userId: '', bossId: JELLY }, { userId: 'u1', bossId: '' },
    { userId: 7, bossId: JELLY }, { userId: 'u1', bossId: 7 }, { userId: null, bossId: JELLY }, { userId: 'u1', bossId: undefined },
    { userId: true, bossId: JELLY }, { userId: 'u1', bossId: ['boss_jelly_king'] },
  ];
  for (const payload of bad) eq(witnessOfEvent(ev(STORY_BOSS_WITNESS_KIND, payload)), null, `垃圾负载 ${JSON.stringify(payload)} ⇒ null`);
});

test('FND400-4 isWitnessableBoss:内容表八只 Boss 才算,垃圾与原型链键都不算', () => {
  eq(TOTAL_BOSS_COUNT, 8, '前提:内容表八只');
  eq(BOSS_LIST.length, 8, '前提:名册八条');
  for (const b of BOSS_LIST) ok(isWitnessableBoss(b.id), `${b.id} 认得`);
  for (const junk of ['boss_ghost', '', ' ', 'constructor', '__proto__', 'toString', 'BOSS_JELLY_KING', 7, null, undefined, {}, [JELLY]]) {
    eq(isWitnessableBoss(junk), false, `${JSON.stringify(junk)} 不认`);
  }
  ok(BOSS_BY_ID.has(JELLY), '前提:果冻国王在内容表里');
});

test('FND400-5 story_witness.ts 只 import shared(不新增 server 目录边)', () => {
  const src = readFileSync(fileURLToPath(new URL('../server/src/npc/story_witness.ts', import.meta.url)), 'utf8');
  const specs = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
  for (const s of specs) ok(s.startsWith('../../../shared/'), `import 只许指向 shared(实得 ${s})`);
});

report('WS-FND-400');
