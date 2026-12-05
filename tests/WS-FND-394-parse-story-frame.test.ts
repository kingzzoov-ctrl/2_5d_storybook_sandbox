/**
 * WS-FND-394 · 客户端解 `{t:'npcStory', s:{a?, d?, n?}}` 帧 `parseNpcStoryFrame`(L6 / G48)。
 *
 * 形状(服务端 `ws_server.ts#pushNpcStory` 写、这里读,两端各一份,漂移靠 390 / 392 / 398 对拍):
 *   a  string[]                        有新差事可接的居民 id(叹号)
 *   d  string[]                        relay 收话人手里有待送的信的居民 id(问号)
 *   n  { 居民id: [物品id, 件数] }       已接的 deliver / show 的需求对(客户端拿背包比,够了才亮问号)
 * 三个键都「空则缺席」;每位居民至多在一个组里。
 *
 * 纪律(与 `parseNpcQuestsFrame` 同):**任何一格不对 ⇒ 整帧作废**(返回 null,由调用方留痕、旧进度保持原样)。
 * 悄悄丢掉坏格 = 那位居民的标记凭空消失,而没有任何东西会红。
 *
 * 守的事:
 *   1  好帧逐组解出(空 s ⇒ 三组皆空;缺席的键 = 空;居民 id 保持帧里的顺序)
 *   2  脏帧整帧作废(a / d 非数组或含非串 / 空串;n 非对象、值不是「两个正整数」;s 非对象;t 不对)
 *   3  好坏混合整帧作废(好的在前、坏的在前都一样)
 *   4  s 里别的键忽略(前向兼容,不是坏帧)
 *   5  居民 id 是线上数据:`constructor` / `toString` 不会撞到原型上
 *   6  与旧帧互不相认:旧解帧器不读 npcStory 帧,新解帧器不读 npcQuests 帧
 *
 * ⚠️ 接口缺席(基线树)时运行时判存在,让每条判据各自变红,而不是整套件在链接期崩掉。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-394-parse-story-frame.test.ts
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as prog from '../client/src/stage/npc_quest_progress.ts';

interface Story {
  readonly accept: ReadonlySet<string>;
  readonly due: ReadonlySet<string>;
  readonly need: ReadonlyMap<string, readonly [number, number]>;
}
type ParseFn = (raw: unknown) => Story | null;

function parse(raw: unknown): Story | null {
  const f = (prog as unknown as { parseNpcStoryFrame?: ParseFn }).parseNpcStoryFrame;
  if (f === undefined) throw new Error('parseNpcStoryFrame 没有从 npc_quest_progress.ts 导出(接口缺席)');
  return f(raw);
}
const shape = (p: Story | null): { a: string[]; d: string[]; n: [string, readonly [number, number]][] } | null =>
  (p === null ? null : { a: [...p.accept], d: [...p.due], n: [...p.need.entries()] });
const frame = (s: unknown): { t: string; s: unknown } => ({ t: 'npcStory', s });

test('FND394-1 好帧逐组解出;空 s ⇒ 三组皆空;缺席的键 = 空;顺序 = 帧里的顺序', () => {
  eq(shape(parse(frame({}))), { a: [], d: [], n: [] }, '空 s 是合法帧(全空账本:客户端靠它把旧标记整表清掉)');
  eq(shape(parse(frame({ a: ['npc_postman', 'npc_painter'] }))), { a: ['npc_postman', 'npc_painter'], d: [], n: [] }, '只有 a');
  eq(shape(parse(frame({ d: ['npc_mayor'] }))), { a: [], d: ['npc_mayor'], n: [] }, '只有 d');
  eq(shape(parse(frame({ n: { npc_painter: [121, 3] } }))), { a: [], d: [], n: [['npc_painter', [121, 3]]] }, '只有 n');
  eq(shape(parse(frame({ a: ['x'], d: ['y', 'z'], n: { p: [118, 6], q: [1, 1] } }))),
    { a: ['x'], d: ['y', 'z'], n: [['p', [118, 6]], ['q', [1, 1]]] }, '三组齐全');
});

test('FND394-2 脏帧整帧作废(返回 null):形状错 / 键值错 / 件数错', () => {
  const dirty: [string, unknown][] = [
    ['null', null], ['字符串', 'npcStory'], ['数字', 3], ['数组', []], ['undefined', undefined],
    ['t 不对', { t: 'ground', s: {} }], ['缺 t', { s: {} }], ['缺 s', { t: 'npcStory' }],
    ['s = null', frame(null)], ['s = 数组', frame([1])], ['s = 字符串', frame('x')], ['s = 数字', frame(5)],
    ['a 不是数组', frame({ a: 'npc_postman' })], ['a = null', frame({ a: null })], ['a 是对象', frame({ a: { x: 1 } })],
    ['a 含数字', frame({ a: ['x', 7] })], ['a 含空串', frame({ a: ['x', ''] })], ['a 含 null', frame({ a: [null] })],
    ['d 不是数组', frame({ d: 'x' })], ['d 含对象', frame({ d: [{}] })], ['d 含空串', frame({ d: [''] })],
    ['n 不是对象', frame({ n: 'x' })], ['n 是数组', frame({ n: [['p', [1, 1]]] })], ['n = null', frame({ n: null })],
    ['n 值不是数组', frame({ n: { p: 118 } })], ['n 值是对象', frame({ n: { p: { itemId: 118, count: 6 } } })],
    ['n 值长 1', frame({ n: { p: [118] } })], ['n 值长 3', frame({ n: { p: [118, 6, 7] } })],
    ['n 值是字符串', frame({ n: { p: '118,6' } })],
    ['物品号 0', frame({ n: { p: [0, 3] } })], ['物品号负', frame({ n: { p: [-1, 3] } })], ['物品号小数', frame({ n: { p: [1.5, 3] } })],
    ['物品号是字符串', frame({ n: { p: ['118', 3] } })],
    ['件数 0', frame({ n: { p: [118, 0] } })], ['件数负', frame({ n: { p: [118, -2] } })], ['件数小数', frame({ n: { p: [118, 2.5] } })],
    ['件数是字符串', frame({ n: { p: [118, '6'] } })], ['件数 NaN', frame({ n: { p: [118, Number.NaN] } })],
    ['件数 Infinity', frame({ n: { p: [118, Number.POSITIVE_INFINITY] } })], ['件数 null', frame({ n: { p: [118, null] } })],
  ];
  for (const [what, raw] of dirty) eq(parse(raw), null, `脏帧「${what}」⇒ null`);
});

test('FND394-3 好坏混合整帧作废:好的在前 / 坏的在前 / 跨组', () => {
  eq(parse(frame({ a: ['x'], n: { p: [118, 0] } })), null, 'a 好、n 坏');
  eq(parse(frame({ n: { p: [118, 0] }, a: ['x'] })), null, 'n 坏、a 好(键序反过来)');
  eq(parse(frame({ a: ['x'], d: [7] })), null, 'a 好、d 坏');
  eq(parse(frame({ n: { good: [118, 6], bad: [118, 0] } })), null, 'n 内部一好一坏:好的在前');
  eq(parse(frame({ n: { bad: [118, 0], good: [118, 6] } })), null, 'n 内部一好一坏:坏的在前');
});

test('FND394-4 s 里别的键忽略(前向兼容),不是坏帧;帧上的别的顶层键也忽略', () => {
  eq(shape(parse(frame({ a: ['x'], zzz: 5, q: { deep: true } }))), { a: ['x'], d: [], n: [] }, 's 里多出的键不读、不报错');
  eq(shape(parse({ t: 'npcStory', s: { a: ['x'] }, extra: 1 })), { a: ['x'], d: [], n: [] }, '顶层多出的键不读、不报错');
});

test('FND394-5 居民 id 是线上数据:constructor / toString 不会撞到原型上', () => {
  const p = parse(JSON.parse('{"t":"npcStory","s":{"a":["constructor"],"n":{"__proto__x":[2,3],"constructor":[1,2]}}}'));
  ok(p !== null, '前提:帧可解');
  eq([p!.accept.has('constructor'), p!.accept.has('toString'), p!.due.has('constructor')], [true, false, false], 'a 只认线上给的 id');
  eq([p!.need.get('constructor'), p!.need.get('toString'), p!.need.get('npc_painter')], [[1, 2], undefined, undefined],
    'n 只认线上给的键:没给的居民(含 toString)读出 undefined,不是原型上的函数');
});

test('FND394-6 与旧帧互不相认:parseNpcQuestsFrame 不读 npcStory 帧;parseNpcStoryFrame 不读 npcQuests 帧', () => {
  eq(prog.parseNpcQuestsFrame({ t: 'npcStory', s: {} }), null, '旧解帧器:t 不是 npcQuests ⇒ null');
  eq(parse({ t: 'npcQuests', s: {} }), null, '新解帧器:t 不是 npcStory ⇒ null');
  eq(parse({ t: 'npcQuests', s: { npc_carpenter: 1 } }), null, '旧帧原样喂给新解帧器 ⇒ null');
});

report('WS-FND-394');
