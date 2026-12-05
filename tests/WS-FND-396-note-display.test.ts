/**
 * WS-FND-396 · 搭话回执的 `effect.note`(「背包装不下谢礼,先腾点地方再来交」)在客户端两条读者路径上看得见(L6 / G49)。
 *
 * 缺口:谢礼放不下时服务端回 `ok:true`、`line` 仍是催办 / 开价句、`turnedIn` 缺席,`note` 是玩家知道「为什么没交成」的唯一线索;
 * 客户端两条读者路径都只认 `line`、都不读 `note`:
 *   ① `ActionEntry.status`(`action_entry.ts#describeEntryReceipt`):`line` 非空 ⇒ `${what} ✓ ${line}`
 *   ② `npcTalkTextOf`(`three/boot.ts`)→ `lastNpcTalk` + `showTalk` → 飘字条与 `#hint`
 * 方案(协调者裁决 1):`note` 作前缀 `【note】`,两条路径同形;限定 NPC_TALK 且 `line` 非空且 `note` 非空白。
 * 两处各写一遍格式(`action_entry.ts` 零 import,boot.ts 不为此新增对 `net/action_entry` 的 import),漂移靠本套件兜。
 *
 * 守的事:
 *   1  两条路径对同一份 effect 的 `【…】` 片段逐字相同,且片段就是服务端那一句
 *   2  路径②:`【note】名字:line`(note 在最前,飘字条两行封顶时 note 不被裁)
 *   3  路径①:`与 NPC 说话 ✓ 【note】line`
 *   4  限定:`note` 缺席 / 空串 / 纯空白 / 非字符串 ⇒ 两条路径逐字节同改前
 *   5  限定:`line` 为空 / 缺席 ⇒ 不拼(路径② 仍返回空串;路径① 走老行为,文本里没有 `【`)
 *   6  限定动作:别的动作(GATHER / CRAFT / SUMMON_BOSS …)的 `effect.note` 不拼;同一份 effect 有无 note 输出相同
 *   7  失败回执(ok = false)不拼
 *   8  不带 note 的回执逐字节同改前(188 / 234 钉着的样例)
 *   9  main.ts:`npcTalkTextOf(` 恰 1 次,且在 `r.action === 'NPC_TALK' && r.ok` 之内(没有第二个调用点把 note 拼进别的动作)
 *   10 服务端真 note 文本:取自 `npc_talk.ts` 源码里的 `BAG_FULL_NOTE` 字面量(不是本文件手抄),两条路径都显示它
 *
 * ⚠️ 路径①② 都是纯函数、真函数直接喂 effect;飘字条实际裁切需真浏览器(取证车道),本套件不声称。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-396-note-display.test.ts
 */

import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { describeEntryReceipt, type EntryReceipt } from '../client/src/net/action_entry.ts';
import { npcTalkTextOf } from '../client/src/three/boot.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const NOTE = '背包装不下谢礼,先腾点地方再来交';
const LINE = '再带三颗露水甜莓来,我才好交差。';
const WHO = '画师·阿绘';

const receipt = (effect: Record<string, unknown> | undefined, action = 'NPC_TALK', okFlag = true): EntryReceipt =>
  ({ action, ok: okFlag, kind: okFlag ? 'OK' : 'INVALID', ...(okFlag ? {} : { reason: '附近没有人' }), ...(effect === undefined ? {} : { effect }) });
const entryOf = (effect: Record<string, unknown> | undefined, action = 'NPC_TALK', okFlag = true): string =>
  describeEntryReceipt(receipt(effect, action, okFlag));
const talkOf = (effect: Record<string, unknown> | undefined | null): string => npcTalkTextOf(effect);
const frag = (s: string): string | null => /【[^】]*】/.exec(s)?.[0] ?? null;

test('FND396-1 两条路径对同一份 effect 的【…】片段逐字相同,且片段就是服务端那一句', () => {
  const effect = { npcId: 'npc_painter', npc: WHO, line: LINE, note: NOTE };
  const a = entryOf(effect);
  const b = talkOf(effect);
  eq(frag(a), `【${NOTE}】`, '路径①:片段 = 【服务端 note】');
  eq(frag(b), `【${NOTE}】`, '路径②:片段 = 【服务端 note】');
  eq(frag(a), frag(b), '两条路径的片段逐字相同(两处各写一遍格式,漂移在这里红)');
  /* 前后空白:两条路径要么都裁要么都不裁,总之片段仍一致 */
  const padded = { npc: WHO, line: LINE, note: `  ${NOTE}  ` };
  eq(frag(entryOf(padded)), frag(talkOf(padded)), '带前后空白的 note:两条路径片段仍逐字相同');
  ok(frag(entryOf(padded))?.includes(NOTE) === true, '带前后空白的 note:片段里仍含 note 正文');
});

test('FND396-2 路径② npcTalkTextOf:【note】名字:line,note 在最前(飘字条两行封顶时 note 不被裁)', () => {
  eq(talkOf({ npc: WHO, line: LINE, note: NOTE }), `【${NOTE}】${WHO}:${LINE}`, '全字段');
  ok(talkOf({ npc: WHO, line: LINE, note: NOTE }).startsWith('【'), 'note 前缀在最前');
  eq(talkOf({ line: LINE, note: NOTE }), `【${NOTE}】NPC:${LINE}`, '缺 npc ⇒ 中性名字 NPC(与改前同规)');
});

test('FND396-3 路径① describeEntryReceipt:与 NPC 说话 ✓ 【note】line', () => {
  eq(entryOf({ npc: WHO, line: LINE, note: NOTE }), `与 NPC 说话 ✓ 【${NOTE}】${LINE}`, 'NPC_TALK + line + note');
  ok(entryOf({ npc: WHO, line: LINE, note: NOTE }).startsWith('与 NPC 说话 ✓ '), '前缀仍是动作名 + ✓(合成面板状态行与飘字链都按它认)');
});

test('FND396-4 限定:note 缺席 / 空串 / 纯空白 / 非字符串 ⇒ 两条路径逐字节同改前', () => {
  const base = { npc: WHO, line: LINE };
  for (const [what, note] of [
    ['缺席', undefined], ['空串', ''], ['空格', '   '], ['换行与制表', '\n\t '], ['数字', 7], ['布尔', true], ['null', null], ['对象', { x: 1 }], ['数组', [NOTE]],
  ] as const) {
    const effect = note === undefined ? base : { ...base, note };
    eq(entryOf(effect), `与 NPC 说话 ✓ ${LINE}`, `路径①:note ${what} ⇒ 只显示 line`);
    eq(talkOf(effect), `${WHO}:${LINE}`, `路径②:note ${what} ⇒ 只显示 名字:line`);
  }
});

test('FND396-5 限定:line 为空 / 缺席 / 非串 ⇒ 不拼 note(路径② 仍返回空串,路径① 走老行为)', () => {
  for (const [what, line] of [['空串', ''], ['缺席', undefined], ['数字', 42], ['null', null]] as const) {
    const effect: Record<string, unknown> = { npc: WHO, note: NOTE, ...(line === undefined ? {} : { line }) };
    eq(talkOf(effect), '', `路径②:line ${what} ⇒ 空串(调用方据此不写这一行;note 不能让它变成非空)`);
    ok(!entryOf(effect).includes('【'), `路径①:line ${what} ⇒ 不拼【】`);
  }
  ok(!entryOf({ npc: WHO, line: '   ', note: NOTE }).includes('【'), '路径①:line 纯空白 ⇒ 走老行为,不拼【】');
});

test('FND396-6 限定动作:别的动作的 effect.note 不拼(gather 等也带 note);同一份 effect 有无 note 输出相同', () => {
  for (const action of ['GATHER', 'CRAFT', 'SUMMON_BOSS', 'OPEN_CHEST', 'BOUNTY_BOARD', 'SLEEP']) {
    const withNote = entryOf({ line: LINE, note: '这是别的动作的备注', itemId: 1 }, action);
    const without = entryOf({ line: LINE, itemId: 1 }, action);
    eq(withNote, without, `${action}:带 line 的回执,note 不进状态串`);
    ok(!withNote.includes('【'), `${action}:不出现【】`);
    const noLine = entryOf({ note: '这是别的动作的备注', itemId: 1 }, action);
    ok(!noLine.includes('【'), `${action}:没有 line 时也不拼`);
  }
});

test('FND396-7 失败回执(ok = false)不拼 note:失败只说失败原因', () => {
  eq(entryOf({ npc: WHO, line: LINE, note: NOTE }, 'NPC_TALK', false), '与 NPC 说话 ✗ 附近没有人', 'INVALID:只有拒因');
  ok(!describeEntryReceipt({ action: 'NPC_TALK', ok: false, kind: 'PERMISSION', effect: { line: LINE, note: NOTE } }).includes('【'), 'PERMISSION:不拼');
});

test('FND396-8 不带 note 的回执逐字节同改前(188 / 234 钉着的样例)', () => {
  eq(talkOf({ npc: '镇长·阿岭', line: '欢迎来到这座岛。' }), '镇长·阿岭:欢迎来到这座岛。', '188:有 npc + line');
  eq(talkOf({ line: '没名字' }), 'NPC:没名字', '188:缺 npc');
  eq(talkOf({ npc: 'X' }), '', '188:缺 line ⇒ 空串');
  eq(talkOf({ npc: 'X', line: 42 }), '', '188:line 不是字符串 ⇒ 空串');
  eq(talkOf(undefined), '', '188:undefined');
  eq(talkOf(null), '', '188:null');
  eq(entryOf({ npc: '镇长·阿岭', line: '欢迎来到这座岛。' }), '与 NPC 说话 ✓ 欢迎来到这座岛。', '路径①:有 line');
  eq(entryOf({ bossId: 'b1', line: '献上祭品,「…」现身了' }, 'SUMMON_BOSS').endsWith('✓ 献上祭品,「…」现身了'), true, '234:别的动作的 line 回执不变');
});

test('FND396-9 main.ts:npcTalkTextOf( 恰 1 次,且在 r.action === \'NPC_TALK\' && r.ok 之内(没有第二个调用点)', () => {
  const main = strip(src('client/src/main.ts'));
  eq(count(main, 'npcTalkTextOf('), 1, 'main.ts 里恰一处调用');
  ok(/r\.action === 'NPC_TALK' && r\.ok\)\s*\{[^}]*npcTalkTextOf\(r\.effect\)/.test(main), '调用在 NPC_TALK 且 ok 的分支里(限定动作由调用点保证)');
  const boot = strip(src('client/src/three/boot.ts'));
  eq(count(boot, 'npcTalkTextOf('), 1, 'boot.ts 里只有定义这一处(没有别的内部调用把 note 拼进别的东西)');
});

test('FND396-10 服务端真 note 文本:取自 npc_talk.ts 的 BAG_FULL_NOTE 字面量,两条路径都显示它', () => {
  const server = src('server/src/net/actions/npc_talk.ts');
  const m = /const BAG_FULL_NOTE = '([^']+)'/.exec(server);
  ok(m !== null, '前提:npc_talk.ts 里能取到 BAG_FULL_NOTE 字面量');
  const real = m![1]!;
  eq(real, NOTE, '前提:服务端那一句没有变(变了,本套件的字面量与宽度核算都要重看)');
  const effect = { npc: WHO, line: LINE, note: real };
  ok(talkOf(effect).includes(real), '路径②显示服务端原文');
  ok(entryOf(effect).includes(real), '路径①显示服务端原文');
  /* 客户端不造文案:片段里除了【】只有服务端原文(不多拼 ⚠ 之类的第二份词) */
  eq(frag(talkOf(effect)), `【${real}】`, '路径②片段 = 【原文】,不夹别的词');
  eq(frag(entryOf(effect)), `【${real}】`, '路径①片段 = 【原文】,不夹别的词');
});

report('WS-FND-396');
