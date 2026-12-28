/**
 * WS-FND-242 · 触屏「整蛊」入口(G10 剩余项,V7 / 「欢笑互坑」支柱):选着整蛊玩具、身边有别的玩家时,
 * 提示卡写「点这里用「充气玩具大锤」整蛊「小明」」,点它就发 `USE_ITEM` 并带上 `targetId`。
 *
 * 修前:服务端整蛊玩具(221..255)必须带 `targetId`(缺目标不退回「对自己用」,见 `use_item.ts`),
 * 而客户端 `useItem` 只传 `itemId` ⇒ 整蛊在键盘 T 上本来就是死键,触屏上更是连入口都没有。
 * 开派对(`party`)只有 OWNER / ADMIN 有权限,手机默认 MEMBER 点了只会被拒;炼金台的服务端权限位已由 `publicStorage` 改为 `build`(WS-FND-248,MEMBER 起可用),它的触屏入口是 WS-FND-249 那一条线的事,所以这一刀只做整蛊(权限位 baseline)。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 表:客户端的「玩具 → 作用半径」表与服务端 `prank/toys.ts` 逐项对账(表一旦漂开,提示说能整蛊、服务端说够不着)
 *   2 选目标:手里不是玩具 ⇒ 不提示;半径内(含边界)最近的别的玩家;自己不算;半径 0 的穿戴件不提示;坐标不是有限数的忽略
 *   3 文案:点明用哪件玩具、整蛊谁;名字为空或等于 id ⇒ 「旅人·id 后四位」(与头顶名牌同口径)
 *   4 `main.ts` 真的接上了(注入验证):提示卡读它、点提示卡先让位给「说话 / 拾取 / 献祭」、其余才整蛊,发出去的带 `targetId`
 *
 * ⚠️ 期望值不从被测实现取:半径来自服务端玩具表(与客户端表对账),玩具名来自内容表,其余是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-242-prank-tap-client.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { PRANK_TOYS, PRANK_TOY_BY_ID } from '../server/src/prank/toys.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { PRANK_TOY_RADIUS, decidePrompt, nearestPrankTarget, prankHintLine, type PromptInput } from '../client/src/stage/prank_target.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const me = { id: 'me', name: '我', x: 0, y: 0 };
const other = (id: string, name: string, x: number, y = 0) => ({ id, name, x, y });

test('FND242-1 表:客户端的「玩具 → 半径」表与服务端玩具表逐项对账(35 件,不多不少)', () => {
  eq(PRANK_TOYS.length, 35, '前提:服务端有 35 件整蛊玩具(221..255)');
  eq(PRANK_TOY_RADIUS.size, PRANK_TOYS.length, '客户端表的件数与服务端一致');
  for (const t of PRANK_TOYS) {
    eq(PRANK_TOY_RADIUS.get(t.id), t.radius, `${t.id}:客户端半径 = 服务端半径(${t.radius})`);
  }
});

test('FND242-2 选目标:手里不是玩具不提示;半径内(含边界)最近的别人;自己不算;半径 0 的穿戴件不提示;坐标非有限的忽略', () => {
  eq(PRANK_TOY_BY_ID.get(222)?.radius, 1.4, '前提:充气玩具大锤半径 1.4');
  eq(PRANK_TOY_BY_ID.get(239)?.radius, 0, '前提:239 是穿戴件,半径 0');
  eq(PRANK_TOY_BY_ID.get(255)?.radius, 32, '前提:255 半径 32');

  eq(nearestPrankTarget(222, 'me', 0, 0, [me, other('p2', '小明', 1)]), { id: 'p2', name: '小明', toyId: 222, dist: 1 }, '半径内的别人 ⇒ 目标');
  eq(nearestPrankTarget(101, 'me', 0, 0, [me, other('p2', '小明', 0.5)]), null, '手里是原木(不是玩具)⇒ 不提示');
  eq(nearestPrankTarget(0, 'me', 0, 0, [other('p2', '小明', 0.5)]), null, '还没碰过任何物品(id 0)⇒ 不提示');
  eq(nearestPrankTarget(222.5, 'me', 0, 0, [other('p2', '小明', 0.5)]), null, '物品号不是整数 ⇒ 不提示');

  eq(nearestPrankTarget(222, 'me', 0, 0, [other('p2', '小明', 1.4)])?.id, 'p2', '恰好 1.4 格(半径边界)也算');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('p2', '小明', 1.4000001)]), null, '超出一丁点就不算');
  eq(nearestPrankTarget(255, 'me', 0, 0, [other('p2', '小明', 31)])?.id, 'p2', '大半径的玩具用大半径(255:32 格)');
  eq(nearestPrankTarget(255, 'me', 0, 0, [other('p2', '小明', 33)]), null, '大半径也有边');

  eq(nearestPrankTarget(222, 'me', 0, 0, [me]), null, '只有自己 ⇒ 不提示(自己不算目标)');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('far', '远', 1.2), other('near', '近', 0.6)])?.id, 'near', '取最近的');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('a', '甲', 1), other('b', '乙', -1)])?.id, 'a', '距离相同取先出现的');
  eq(nearestPrankTarget(239, 'me', 0, 0, [other('p2', '小明', 0)]), null, '半径 0 的穿戴件即使叠在一起也不提示');

  eq(nearestPrankTarget(222, 'me', 0, 0, [other('bad', '坏', Number.NaN), other('ok', '好', 1)])?.id, 'ok', '坐标是 NaN 的人被忽略,不挡住后面的');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('inf', '无穷', Number.POSITIVE_INFINITY)]), null, '坐标无穷的人被忽略');
  eq(nearestPrankTarget(222, 'me', Number.NaN, 0, [other('p2', '小明', 1)]), null, '自己的位置不是有限数 ⇒ 不猜');
});

test('FND242-3 文案:点明用哪件玩具、整蛊谁;名字为空或等于 id ⇒ 「旅人·id 后四位」', () => {
  eq(ITEM_BY_ID.get(222)?.name, '充气玩具大锤', '前提:玩具名来自内容表');
  eq(prankHintLine(null), '', '没有目标 ⇒ 空串(提示卡不显示)');
  eq(prankHintLine({ id: 'p2', name: '小明', toyId: 222, dist: 1 }), '点这里用「充气玩具大锤」整蛊「小明」', '一句话');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('p3', '', 1)])?.name, '旅人·p3', '没起过名 ⇒ 旅人');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('p3', 'p3', 1)])?.name, '旅人·p3', '名字就是 id(服务端拿 userId 当名字)⇒ 旅人');
  eq(nearestPrankTarget(222, 'me', 0, 0, [other('user-7f3a9c', '', 1)])?.name, '旅人·3a9c', '长 id 只取后四位');
  eq(prankHintLine({ id: 'p9', name: '小明', toyId: 999999, dist: 1 }), '点这里用「物品 999999」整蛊「小明」', '内容表里没有 ⇒ 如实写号');
});

/** ★ WS-FND-257:决策函数的入参底板(本判据只改它关心的几项)。位置站在祭坛 (212,312) 上。 */
const PROMPT_BASE: PromptInput = {
  center: { x: 212, y: 312 }, npcAt: () => null, talkKey: 't', groundList: [], bag: [], heldItemId: 0,
  selfId: 'me', players: [], coarsePointer: true,
};
/** 注入:被替换的原文必须在源码里恰好出现一次(出现 0 次 = 注入没打中,恒红是假红;出现多次 = 打错了地方)。 */
const inject = (c: string, from: string, to: string): string => {
  ok(c.split(from).length === 2, `前提:源码里恰有一处 \`${from}\``);
  return c.replace(from, () => to);
};

test('FND242-4 main.ts 真的接上了(注入验证):提示卡读 .text、点提示卡发 .action;整蛊排在 说话 → 拾取 → 献祭 之后,发出去的带 targetId', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /case 'offer': \{\s*const out = actionEntry\.useItem\(\{ itemId: a\.place\.offeringId \}\);\s*lastAction = `献上祭品\(\$\{a\.place\.bossId\}\) \$\{out\.sent \? '→ 已发' : `✗ \$\{out\.status\}`\}`;\s*return true;\s*\}/,
    /import \{[^}]*\bdecidePrompt\b[^}]*\bnearestPrankTarget\b[^}]*\} from '\.\/stage\/prank_target\.ts'/,
    /const prankNow = \(\) => \{\s*const center = authoritativeCenter\(\);\s*return center === null \? null : nearestPrankTarget\(lastItemId,\s*handle\.store\.localPlayerId,\s*center\.x,\s*center\.y,\s*handle\.store\.state\.players\);\s*\};/,
    /case 'prank': \{\s*const out = actionEntry\.useItem\(\{ itemId: lastItemId,\s*targetId: a\.target\.id \}\);/,
    /prompt: promptNow\(\)\.text,/,
    /onPrompt:\s*\(\)\s*=>\s*\{\s*performPrompt\(promptNow\(\)\.action\);\s*\}/,
    /lastAction = `整蛊「\$\{a\.target\.name\}」/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:提示卡读 .text;点提示卡发 .action;献祭与整蛊各自 return(不落空);整蛊发 useItem 且带 targetId');
  for (const victim of [
    'prompt: promptNow().text,',
    'nearestPrankTarget(lastItemId,',
    'targetId: a.target.id',
    'performPrompt(promptNow().action)',
    'lastAction = `整蛊「',
    "case 'prank':",
  ]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(inject(code, 'targetId: a.target.id', 'targetId: handle.store.localPlayerId')), '注入(整蛊对自己用)后判据必须转红');
  ok(!detector(inject(code, 'nearestPrankTarget(lastItemId,', 'nearestPrankTarget(0,')), '注入(忘了传手里的玩具)后判据必须转红');
  // 献祭这一支不 return ⇒ 落到下一支(整蛊)⇒ 一次点击发两条 USE_ITEM:原先靠 `!summonAtAltar() &&` 链钉,现在靠每支各自 return 钉
  const noReturn = code.replace(/(献上祭品\(\$\{a\.place\.bossId\}\)[^\n]*\n\s*)return true;/, '$1');
  ok(noReturn !== code && !detector(noReturn), '注入(献祭之后不 return、落到整蛊)后判据必须转红');
  ok(!detector(inject(code, 'prompt: promptNow().text,', "prompt: nearestPrankTarget(lastItemId, '', pos.x, pos.y, []) === null ? '' : promptNow().text,")), '注入(提示卡又自己读预测位置判整蛊)后判据必须转红');

  // 顺序:原先钉在 main.ts 的 `!talk && !pickup && !summon` 链上,现在住在 `decidePrompt` 里 ⇒ 改钉行为(每一项都在场时先中先得)
  const evB = { id: 'evB', name: '', x: 212.5, y: 312 };
  const toy: PromptInput = { ...PROMPT_BASE, heldItemId: 222, players: [evB] };
  const kind = (i: PromptInput): string => decidePrompt(i).action.kind;
  eq(kind(toy), 'prank', '只有整蛊对象在 ⇒ 整蛊');
  eq(decidePrompt(toy).action, { kind: 'prank', target: { id: 'evB', name: '旅人·evB', toyId: 222, dist: 0.5 } }, '整蛊动作带的就是那位玩家(targetId 的来源)');
  const withOffer: PromptInput = { ...toy, bag: [{ id: 734, count: 1 }] };
  eq(kind(withOffer), 'offer', '再背着祭品站在它的祭坛上 ⇒ 先献祭(点提示卡不先让位给献祭就红)');
  const withGround: PromptInput = { ...withOffer, groundList: [{ itemId: 119, count: 1, x: 212, y: 312 }] };
  eq(kind(withGround), 'pickup', '脚下再有一堆地面物 ⇒ 先拾取(点提示卡不先让位给拾取就红)');
  const withNpc: PromptInput = { ...withGround, npcAt: () => ({ id: 'npc_mayor', name: '镇长' }) };
  eq(kind(withNpc), 'talk', '身边再有 NPC ⇒ 先说话(整蛊排在最后)');
});

report('WS-FND-242');
