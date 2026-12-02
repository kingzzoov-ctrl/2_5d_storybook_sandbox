/**
 * WS-FND-245 · 键盘 T 整蛊带 `targetId`(G10 剩余项,V7 / 「欢笑互坑」支柱):
 * 选着整蛊玩具、半径内有别的玩家时,按 T 发出的 `USE_ITEM` 要带上最近那位的 `targetId`。
 *
 * 修前:WS-FND-242 只补了触屏提示卡的点击(`prankNearby`),键盘 T 走的是 `ActionBinding` 里的 `useItem` 端口,
 * 而 `main.ts` 给它的是 `useItem: () => ({ itemId: lastItemId })` —— 恒不带 `targetId`。
 * 服务端整蛊玩具(221..255)必须有目标(缺目标不退回「对自己用」,见 `net/actions/use_item.ts`),
 * 所以桌面玩家手里拿着整蛊玩具、站在别人身边按 T,报文照发、却永远被服务端拒。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 映射:有目标 ⇒ 入参带 `targetId`;没目标 ⇒ **整个键不出现**(不写 `undefined`,理由见 `useItemRequest`)
 *   2 选目标:复用 242 的 `nearestPrankTarget`(半径含边界、取最近、自己不算、穿戴件 / 非玩具 / 坏坐标都不带)
 *   3 端到端:真的 `ActionBinding.handleKey('t')` ⇒ 假 socket 收到的 `USE_ITEM` 带 `targetId`;没目标时那个键不存在
 *   4 `main.ts` 真的接上了(注入验证):`useItem` 端口读的是与提示卡同一个 `prankNow()`;
 *     T 的 NPC 优先分支(附近有 NPC ⇒ 说话)一个字没动
 *
 * ⚠️ 期望值不从被测实现取:半径取自 242 已与服务端玩具表对账过的那张表里的**字面量**(227 → 5 格、239 → 0),其余都是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-245-keyboard-prank.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ActionEntry } from '../client/src/net/action_entry.ts';
import { createActionBinding } from '../client/src/net/action_binding.ts';
import { decidePrompt, nearestPrankTarget, useItemInputOf, type PromptInput } from '../client/src/stage/prank_target.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

type P = { id: string; name: string; x: number; y: number };
const me: P = { id: 'me', name: '我', x: 0, y: 0 };

/** 键盘 T 的入参:与 `main.ts` 的 `useItem` 端口同一条链(选目标 → 映射),位置是自己的权威坐标。 */
const keyboardInput = (toyId: number, x: number, y: number, players: readonly P[]) =>
  useItemInputOf(toyId, nearestPrankTarget(toyId, 'me', x, y, players));

test('FND245-1 映射:有目标 ⇒ 带 targetId;没目标 ⇒ 整个键不出现(不写 undefined)', () => {
  const t = { id: 'p2', name: '乙', toyId: 227, dist: 3 };
  eq(useItemInputOf(227, t), { itemId: 227, targetId: 'p2' }, '有目标 ⇒ itemId + targetId');
  const none = useItemInputOf(227, null);
  eq(none, { itemId: 227 }, '没目标 ⇒ 只有 itemId');
  ok(!('targetId' in none), '没目标时 targetId 这个键**不存在**(线上不会多出 `"targetId":null`)');
  eq(Object.keys(none), ['itemId'], '键集合恰好是 [itemId]');
  eq(useItemInputOf(0, null), { itemId: 0 }, '还没碰过任何物品(0)⇒ 照旧只给 itemId,由入口回一句可读的拒绝');
});

test('FND245-2 选目标:半径内(含边界)最近的别的玩家;半径外 / 非玩具 / 穿戴件 / 坏坐标 / 只有自己 ⇒ 不带 targetId', () => {
  const a: P = { id: 'a', name: '甲', x: 3, y: 4 };      /* 离自己恰好 5 格 = 227 的半径(含边界) */
  const b: P = { id: 'b', name: '乙', x: 1, y: 1 };      /* 约 1.41 格 */
  eq(keyboardInput(227, 0, 0, [me, a, b]), { itemId: 227, targetId: 'b' }, '227(半径 5)⇒ 取最近的乙');
  eq(keyboardInput(227, 0, 0, [me, a]), { itemId: 227, targetId: 'a' }, '恰好在半径上 ⇒ 含边界');
  eq(keyboardInput(227, 0, 0, [me, { ...a, x: 3, y: 4.01 }]), { itemId: 227 }, '半径外一点点 ⇒ 不带');

  eq(keyboardInput(101, 0, 0, [me, b]), { itemId: 101 }, '手里不是整蛊玩具(101)⇒ 不能把别的物品对人用');
  eq(keyboardInput(239, 0, 0, [me, b]), { itemId: 239 }, '半径 0 的穿戴件(239)⇒ 不是「对别人用」的玩具');
  eq(keyboardInput(227, Number.NaN, 0, [me, b]), { itemId: 227 }, '自己的位置不是有限数 ⇒ 不猜');
  eq(keyboardInput(227, 0, 0, [me, { ...b, x: Number.NaN }, a]), { itemId: 227, targetId: 'a' }, '别人的坐标是坏数 ⇒ 被忽略,不挡住后面的');
  eq(keyboardInput(227, 0, 0, [me]), { itemId: 227 }, '只有自己 ⇒ 不带');
});

test('FND245-3 端到端:真的按 T(`ActionBinding.handleKey`)⇒ 假 socket 收到的 USE_ITEM 带 targetId;没目标时那个键不存在', () => {
  const run = (players: readonly P[], toyId: number) => {
    const sent: { action: string; [k: string]: unknown }[] = [];
    const entry = new ActionEntry({ sendAction: (intent) => { sent.push(intent); return true; }, canSend: () => true });
    const binding = createActionBinding({
      entry,
      inputs: {
        craft: () => ({ itemId: 351, have: { 101: 2 } }),
        chestCell: () => ({ x: 1, y: 2 }),
        partyModeEcho: () => undefined,
        useItem: () => keyboardInput(toyId, 0, 0, players),
      },
    });
    return { out: binding.handleKey('t'), sent };
  };

  const hit = run([me, { id: 'b', name: '乙', x: 1, y: 1 }], 227);
  eq(hit.out?.sent, true, '按 T ⇒ 发出');
  eq(hit.sent.length, 1, '恰好一条');
  eq(hit.sent[0]?.action, 'USE_ITEM', '发的是 USE_ITEM');
  eq(hit.sent[0]?.itemId, 227, 'itemId 是手里的整蛊玩具');
  eq(hit.sent[0]?.targetId, 'b', '★ 带上了最近那位的 targetId(修前恒缺,被服务端拒)');

  const miss = run([me, { id: 'b', name: '乙', x: 9, y: 9 }], 227);
  eq(miss.out?.sent, true, '半径外也照发(与修前一致:不替服务端拦)');
  ok(!('targetId' in (miss.sent[0] ?? {})), '没目标 ⇒ 报文里没有 targetId 这个键(服务端读成「对自己用」,与修前逐位相同)');

  const notToy = run([me, { id: 'b', name: '乙', x: 1, y: 1 }], 101);
  ok(!('targetId' in (notToy.sent[0] ?? {})), '手里是普通物品、身边有人 ⇒ 不带 targetId(不会把别的物品对人用)');
});

test('FND245-4 main.ts 真的接上了(注入验证):useItem 端口读 prankNow();提示卡与点击读 promptNow();两处共用同一个 authoritativeCenter();T 的 NPC 优先分支没动', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: RegExp[] = [
    /useItem:\s*\(\)\s*=>\s*useItemInputOf\(lastItemId,\s*prankNow\(\)\)/,
    /import \{[^}]*\buseItemInputOf\b[^}]*\} from '\.\/stage\/prank_target\.ts'/,
    /ev\.key\.toLowerCase\(\) === NPC_TALK_KEY && talkToNearbyNpc\(\)/,
    /const prankNow = \(\) => \{\s*const center = authoritativeCenter\(\);\s*return center === null \? null : nearestPrankTarget\(/,
    /prompt: promptNow\(\)\.text,/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:useItem 端口 = useItemInputOf(lastItemId, prankNow());prankNow 与提示卡同读 authoritativeCenter();T 的 NPC 分支仍在');
  ok(!/useItem:\s*\(\)\s*=>\s*\(\{\s*itemId:\s*lastItemId\s*\}\)/.test(code), '修前那行裸的 `useItem: () => ({ itemId: lastItemId })` 已消失');

  for (const victim of [
    'useItemInputOf(lastItemId, prankNow())',
    'ev.key.toLowerCase() === NPC_TALK_KEY && talkToNearbyNpc()',
    'prompt: promptNow().text,',
    'const center = authoritativeCenter();',
  ]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(code.replace('useItemInputOf(lastItemId, prankNow())', 'useItemInputOf(lastItemId, null)')), '注入(目标恒空)后判据必须转红');
  ok(!detector(code.replace('useItemInputOf(lastItemId, prankNow())', '({ itemId: lastItemId })')), '注入(改回修前形态)后判据必须转红');
  ok(!detector(code.replace('const center = authoritativeCenter();', 'const center = null as { x: number; y: number } | null;')), '注入(prankNow 不再读权威位置)后判据必须转红');

  // 行为:同一个位置上,提示卡 / 点击要整蛊的那位 = 键盘 T 带的 targetId(两条入口不会各挑各的人)
  const players = [
    { id: 'me', name: '我', x: 300, y: 300 },
    { id: 'evB', name: '', x: 301, y: 300 },
    { id: 'evC', name: '丙', x: 300, y: 300.5 },
  ];
  const input: PromptInput = {
    center: { x: 300, y: 300 }, npcAt: () => null, talkKey: 't', groundList: [], bag: [], heldItemId: 222,
    selfId: 'me', players, coarsePointer: true,
  };
  const target = nearestPrankTarget(222, 'me', 300, 300, players);
  if (target === null) throw new Error('前提:手持 222、0.5 格内有别的玩家 ⇒ 必有整蛊对象');
  eq(decidePrompt(input).action, { kind: 'prank', target },'提示卡 / 点击的整蛊对象 = 键盘 T 的整蛊对象(都是离得最近的 evC)');
  eq(useItemInputOf(222, target), { itemId: 222, targetId: 'evC' }, '键盘 T 带的 targetId 就是那位(evC,0.5 格)');
});

report('WS-FND-245');
