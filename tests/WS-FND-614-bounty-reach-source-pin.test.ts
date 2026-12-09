/**
 * WS-FND-614 · cr4 车道:悬赏「够得着发布者」的源码形态钉(去注释后判,注释另判)。
 *
 * ## 为什么
 * 610 ~ 613 钉行为;这里钉三件行为判据看不见的事:
 *   1 判距的**写法**:`issuerOutOfReach` 不再向宿主要「最近者」,而是在居民位置表里找到发布者本人、
 *     与玩家权威坐标比距离,半径用同一个常量 `NPC_TALK_RADIUS`(不另立一个 2.5);
 *     动作层不得出现 `npc_kid_` 这类孩子 id 约定(那是 A-id 方案的代价,B 方案不付);
 *   2 **没动的东西**:两个宿主口前置(266-6 钉着「缺任一口 ⇒ NOT_IMPLEMENTED」)、`BOUNTY_TOO_FAR` 只有一处出口、
 *     判序(18 / 38 用空 payload 分派,op 校验必须先于宿主口);搭话路径 `npc_talk.ts#nearbyNpc` 仍取「最近者」——
 *     悬赏与搭话在「别人更近」时给出不同结论是**知情的分叉**:搭话要选「和谁说话」,悬赏只问「够不够得着发布者」;
 *   3 **注释是契约**:头注释与函数块注释不再写「最近者对账」,改写成「发布者本人」。旧注释留着就是说谎。
 *
 * 判据先去注释再判(说明文字会引用这些名字,拿原文判会让判据恒真);注释一项拿原文判。回调一律同步。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-614-bounty-reach-source-pin.test.ts`
 */

import { readFileSync } from 'node:fs';

import { eq, ok, report, test } from '../shared/testing/harness.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
/** 从 `head` 起到下一个 `tail`(不含)的片段;锚点不在就返回空串。 */
function between(hay: string, head: string, tail: string): string {
  const i = hay.indexOf(head);
  if (i < 0) return '';
  const j = hay.indexOf(tail, i + head.length);
  return j < 0 ? '' : hay.slice(i, j);
}
const countOf = (hay: string, needle: string): number => hay.split(needle).length - 1;

const BOARD = 'server/src/net/actions/bounty_board.ts';
const board = src(BOARD);
const boardCode = strip(board);
const reachFn = between(boardCode, 'function issuerOutOfReach(', 'export const bountyBoard');

test('FND614-1 判距写法:函数体在位置表里找发布者本人比距离,半径是 NPC_TALK_RADIUS;不问宿主「最近者」,不出现孩子 id 约定', () => {
  ok(reachFn.length > 0, '前提:找得到 issuerOutOfReach 的函数体');
  ok(!/host\.npcNearestWire\(/.test(reachFn), '函数体里不许再调用 host.npcNearestWire(…)(最近者口径)');
  ok(/host\.npcWirePositions\??\.\(\)/.test(reachFn), '函数体读 host.npcWirePositions() 取发布者位置');
  ok(/issuerId/.test(reachFn) && /Math\.hypot\(/.test(reachFn), '按发布者 id 取位置、用 Math.hypot 算距离');
  ok(/NPC_TALK_RADIUS/.test(reachFn), '半径用 NPC_TALK_RADIUS');
  ok(!/\b2\.5\b/.test(reachFn), '函数体里没有字面 2.5(半径只有 NPC_TALK_RADIUS 一个出处)');
  ok(!/npc_kid_/.test(boardCode), '动作层不得出现 npc_kid_(孩子 id 命名约定不许变成跨目录契约)');
});

test('FND614-2 没动的东西:两个宿主口前置、BOUNTY_TOO_FAR 只有一处出口、位置缺失不是 TOO_FAR', () => {
  ok(/typeof host\.npcNearestWire !== 'function'/.test(reachFn), '宿主缺 npcNearestWire ⇒ 前置仍在(266-6 钉着 NOT_IMPLEMENTED)');
  ok(/npcWirePositions/.test(reachFn) && /notImplemented\(/.test(reachFn), '宿主缺 npcWirePositions / 为 null ⇒ notImplemented 仍在');
  eq(countOf(boardCode, "invalid('BOUNTY_TOO_FAR')"), 1, 'BOUNTY_TOO_FAR 只有一处出口(去注释后)');
  const noPos = reachFn.indexOf('hostPositionOf');
  const tooFar = reachFn.indexOf("invalid('BOUNTY_TOO_FAR')");
  ok(noPos >= 0 && tooFar > noPos, '先取玩家权威位置(缺位置 ⇒ 另一条 INVALID),再判距离');
});

test('FND614-3 判序没动:op 校验 < 宿主板口 < 等级口 < LIST < 发布者对账 < 判距 < 业务(18 / 38 空 payload 分派靠它)', () => {
  const order = [
    'const op = opOf(ctx)', 'host.bountyBoardPort', 'host.levelOf', "op === 'LIST'",
    'hostPort.board.issuerOf(', 'issuerOutOfReach(ctx, host, issuerId)', 'hostPort.board.accept(',
  ].map((k) => boardCode.indexOf(k));
  ok(order.every((i) => i >= 0), `前提:七个锚点都在 ${JSON.stringify(order)}`);
  for (let i = 1; i < order.length; i += 1) ok(order[i]! > order[i - 1]!, `锚点 ${i} 必须在锚点 ${i - 1} 之后 ${JSON.stringify(order)}`);
});

test('FND614-4 搭话路径不动:npc_talk.ts 仍恰好一处向宿主要「最近者」(悬赏与搭话的分叉是知情的)', () => {
  const talk = strip(src('server/src/net/actions/npc_talk.ts'));
  eq(countOf(talk, 'host.npcNearestWire(x, y, NPC_TALK_RADIUS)'), 1, '搭话判距仍是 npcNearestWire(x, y, NPC_TALK_RADIUS),恰好一处');
});

test('FND614-5 注释是契约:头注释与函数块注释不再写「最近者对账」,改写成「发布者本人」', () => {
  const header = board.slice(0, board.indexOf('*/') + 2);
  ok(!/最近的居民必须就是发布者/.test(header), '头注释判序表第 8 步不许再写「最近的居民必须就是发布者」');
  ok(!/\*\*最近者\*\*对账/.test(header), '头注释「为什么发布者以板为准」不许再写「最近者对账」');
  ok(/发布者本人/.test(header), '头注释说清:距离判的是发布者本人');
  const docStart = board.lastIndexOf('/**', board.indexOf('function issuerOutOfReach('));
  const doc = docStart < 0 ? '' : board.slice(docStart, board.indexOf('function issuerOutOfReach('));
  ok(/发布者本人/.test(doc) && !/\*\*最近\*\*/.test(doc), '函数块注释改写成「发布者本人在半径内」,不再写「**最近**的居民必须就是 issuerId」');
});

report('WS-FND-614');
