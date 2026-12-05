/**
 * WS-FND-395 · 客户端把 `npcStory` 帧折成头顶标识的两项事实:`storyQuestOffer` / `storyProgressFor`(L6 / G48)。
 *
 * 口径(与旧 `staticQuestOffer` 同形:`{canAccept → 叹号, canTurnIn → 问号}`,所以 boot.ts 只需「或」进 `npcFacts`):
 *   due  有 ⇒ 问号(relay 收话人:服务端是唯一真值,relay 没有需求物)
 *   need 有 ⇒ `have(物品id) >= 件数` 才问号(deliver / show:背包是客户端同一份真值,边界含等号,与服务端交差门槛同口径)
 *   accept 有 ⇒ 叹号(有新差事可接)
 *   都没有 / 帧未到(progress === null) ⇒ 不亮
 * 与旧函数**故意相反**的一点:帧未到时旧函数「有差事就按可接亮」(旧居民的 `quest` 在 NPC 帧里,有依据),
 * 新居民没有 `quest` 字段、客户端也不持有差事表,帧未到时没有任何依据,硬亮就是假标记。
 *
 * 守的事:
 *   1  全表:null / 空 / a / d / n(have 不足、恰等、有余)/ 不在任何组
 *   2  `have` 只在查到 need 时才被调用;被问的物品号 = need 里的物品号(别的物品件数再多也不算)
 *   3  边界含等号(have = count − 1 不亮、= count 亮、> count 亮)
 *   4  `storyProgressFor`:同一玩家留着、换人 / owner 或 playerId 为 null / progress 为 null ⇒ null(不替新玩家说话)
 *   5  帧未到不亮(与旧函数相反)
 *   6  逐帧逐居民不分配:同一情形返回同一个冻结对象
 *   7  与旧路合成(boot.ts 的并入写法)再过 `pickNpcMark`:22.6 的六行 + 悬赏
 *
 * ⚠️ 接口缺席(基线树)时运行时判存在,让每条判据各自变红,而不是整套件在链接期崩掉。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-395-story-offer-fold.test.ts
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as prog from '../client/src/stage/npc_quest_progress.ts';
import { foldNpcFacts, type BountyNpcFacts } from '../client/src/stage/bounty_marks.ts';
import { NpcMark, pickNpcMark, type NpcQuestFacts } from '../client/src/stage/npc_marks.ts';

interface Story {
  readonly accept: ReadonlySet<string>;
  readonly due: ReadonlySet<string>;
  readonly need: ReadonlyMap<string, readonly [number, number]>;
}
interface Offer { readonly canAccept: boolean; readonly canTurnIn: boolean }
type OfferFn = (p: Story | null, npcId: string, have: (itemId: number) => number) => Offer;
type OwnerFn = (p: Story | null, owner: string | null, playerId: string | null) => Story | null;
type ParseFn = (raw: unknown) => Story | null;

const mod = prog as unknown as { storyQuestOffer?: OfferFn; storyProgressFor?: OwnerFn; parseNpcStoryFrame?: ParseFn };
function offerOf(p: Story | null, id: string, have: (itemId: number) => number = () => 0): Offer {
  if (mod.storyQuestOffer === undefined) throw new Error('storyQuestOffer 没有从 npc_quest_progress.ts 导出(接口缺席)');
  return mod.storyQuestOffer(p, id, have);
}
function ownerOf(p: Story | null, owner: string | null, playerId: string | null): Story | null {
  if (mod.storyProgressFor === undefined) throw new Error('storyProgressFor 没有从 npc_quest_progress.ts 导出(接口缺席)');
  return mod.storyProgressFor(p, owner, playerId);
}
function story(s: Record<string, unknown>): Story {
  if (mod.parseNpcStoryFrame === undefined) throw new Error('parseNpcStoryFrame 没有从 npc_quest_progress.ts 导出(接口缺席)');
  const p = mod.parseNpcStoryFrame({ t: 'npcStory', s });
  if (p === null) throw new Error(`夹具帧解不出:${JSON.stringify(s)}`);
  return p;
}
const plain = (o: Offer): { canAccept: boolean; canTurnIn: boolean } => ({ canAccept: o.canAccept, canTurnIn: o.canTurnIn });
const ACCEPT = { canAccept: true, canTurnIn: false };
const TURN_IN = { canAccept: false, canTurnIn: true };
const NONE = { canAccept: false, canTurnIn: false };

const FULL = (): Story => story({ a: ['npc_postman'], d: ['npc_mayor'], n: { npc_painter: [121, 3] } });

test('FND395-1 全表:帧未到 / 空帧 / a / d / n(不足、恰等、有余)/ 不在任何组', () => {
  eq(plain(offerOf(null, 'npc_postman')), NONE, 'progress = null(帧未到)⇒ 不亮');
  eq(plain(offerOf(story({}), 'npc_postman')), NONE, '空帧:谁都不亮');
  eq(plain(offerOf(FULL(), 'npc_postman')), ACCEPT, 'a ⇒ 叹号');
  eq(plain(offerOf(FULL(), 'npc_mayor')), TURN_IN, 'd ⇒ 问号(relay 收话人,不看背包)');
  eq(plain(offerOf(FULL(), 'npc_mayor', () => 0)), TURN_IN, 'd 与背包无关');
  eq(plain(offerOf(FULL(), 'npc_painter', () => 0)), NONE, 'n、背包空 ⇒ 不亮');
  eq(plain(offerOf(FULL(), 'npc_painter', (id) => (id === 121 ? 2 : 0))), NONE, 'n、have 2 < 3 ⇒ 不亮');
  eq(plain(offerOf(FULL(), 'npc_painter', (id) => (id === 121 ? 3 : 0))), TURN_IN, 'n、have 3 = 3 ⇒ 问号');
  eq(plain(offerOf(FULL(), 'npc_painter', (id) => (id === 121 ? 9 : 0))), TURN_IN, 'n、have 9 > 3 ⇒ 问号');
  eq(plain(offerOf(FULL(), 'npc_cook', () => 99)), NONE, '不在任何组的居民不亮(背包再满也一样)');
  eq(plain(offerOf(FULL(), 'toString', () => 99)), NONE, '原型链上的名字不撞(toString)');
});

test('FND395-2 `have` 只在查到 need 时才被调用,且问的是 need 里的物品号(别的物品件数再多也不算)', () => {
  const asked: number[] = [];
  const have = (id: number): number => { asked.push(id); return id === 118 ? 99 : 0; };
  offerOf(FULL(), 'npc_postman', have);
  offerOf(FULL(), 'npc_mayor', have);
  offerOf(FULL(), 'npc_cook', have);
  offerOf(null, 'npc_painter', have);
  eq(asked, [], 'a / d / 不在任何组 / 帧未到:一次都不读背包');
  eq(plain(offerOf(FULL(), 'npc_painter', have)), NONE, '背包里有 99 个 118,但画师要的是 121 ⇒ 不亮');
  eq(asked, [121], '只问了 need 里的那个物品号');
});

test('FND395-3 边界含等号:count − 1 不亮、count 亮、count + 1 亮(与服务端交差门槛 have >= need.count 同口径)', () => {
  for (const [itemId, count] of [[121, 3], [118, 6], [1, 1], [129, 10]] as const) {
    const p = story({ n: { npc_x: [itemId, count] } });
    eq(plain(offerOf(p, 'npc_x', (id) => (id === itemId ? count - 1 : 0))), NONE, `${itemId}×${count}:少 1 件不亮`);
    eq(plain(offerOf(p, 'npc_x', (id) => (id === itemId ? count : 0))), TURN_IN, `${itemId}×${count}:恰等亮`);
    eq(plain(offerOf(p, 'npc_x', (id) => (id === itemId ? count + 1 : 0))), TURN_IN, `${itemId}×${count}:有余亮`);
  }
});

test('FND395-4 storyProgressFor:同一玩家留着(同一个对象);换人 / owner 或 playerId 为 null / progress 为 null ⇒ null', () => {
  const p = FULL();
  ok(ownerOf(p, 'u1', 'u1') === p, '同一玩家:原样(同一个对象)留着,直到握手帧整表替换');
  eq(ownerOf(p, 'u1', 'u2'), null, '换了人:立刻失效,不替新玩家说话');
  eq(ownerOf(p, null, 'u1'), null, 'owner 为 null(从没收过帧)⇒ null');
  eq(ownerOf(p, 'u1', null), null, 'playerId 为 null(还没握手)⇒ null');
  eq(ownerOf(p, null, null), null, '两边都是 null:不能因为 null === null 就放行');
  eq(ownerOf(null, 'u1', 'u1'), null, 'progress 为 null ⇒ null');
});

test('FND395-5 帧未到不亮(与旧 staticQuestOffer 故意相反):旧函数对有差事的居民 progress = null ⇒ 叹号,新函数对谁都不亮', () => {
  eq(plain(prog.staticQuestOffer(null, { id: 'npc_carpenter', quest: { needItemId: 101, needCount: 6 } }, () => 0)), ACCEPT,
    '对照:旧函数帧未到 ⇒ 有差事就亮叹号(旧居民的 quest 在 NPC 帧里,有依据)');
  eq(plain(offerOf(null, 'npc_postman')), NONE, '新居民:没有 quest 字段、客户端没有差事表 ⇒ 没有依据 ⇒ 不亮');
  eq(plain(offerOf(ownerOf(FULL(), 'u1', 'u2'), 'npc_postman')), NONE, '换人之后同理');
});

test('FND395-6 逐帧逐居民不分配:同一情形返回同一个冻结对象', () => {
  const a1 = offerOf(FULL(), 'npc_postman');
  const a2 = offerOf(FULL(), 'npc_postman');
  const n1 = offerOf(FULL(), 'npc_cook');
  const n2 = offerOf(null, 'npc_cook');
  ok(a1 === a2, '叹号:同一个对象');
  ok(n1 === n2, '不亮:同一个对象');
  ok(Object.isFrozen(a1) && Object.isFrozen(n1) && Object.isFrozen(offerOf(FULL(), 'npc_mayor')), '三种结果都冻结');
});

/* ───────────────────────── 7 与旧路合成再过 pickNpcMark ───────────────────────── */

/** 复刻 boot.ts `endSpriteFx` 里的并入写法:旧三条语句 + 新增三句(新增只置 true,不会把上一位居民的标记带过来)。 */
function markOf(old: Offer, st: Offer, bounty?: BountyNpcFacts): ReturnType<typeof pickNpcMark> {
  const facts: NpcQuestFacts = { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false };
  foldNpcFacts(facts, old.canAccept, bounty);
  if (old.canTurnIn) facts.canTurnIn = true;
  if (st.canAccept) facts.canAccept = true;
  if (st.canTurnIn) facts.canTurnIn = true;
  return pickNpcMark(facts);
}
test('FND395-7 与旧路合成再过 pickNpcMark(问号 > 叹号 > 卷轴 > 锁):22.6 的六行 + 悬赏', () => {
  eq(markOf(NONE, ACCEPT), NpcMark.EXCLAIM, '旧差事已交 + 新差事可接 ⇒ 叹号');
  eq(markOf(ACCEPT, NONE), NpcMark.EXCLAIM, '旧差事未接(旧居民兼发布者,新路不出)⇒ 叹号(旧路,同修前)');
  eq(markOf(TURN_IN, NONE), NpcMark.QUESTION, '旧差事已接且材料够 ⇒ 问号');
  eq(markOf(ACCEPT, TURN_IN), NpcMark.QUESTION, 'relay 收话人 + 自带旧差事未接 ⇒ 问号压叹号(与搭话一致:relayDueAt 先于旧差事)');
  eq(markOf(NONE, TURN_IN), NpcMark.QUESTION, '新 deliver 已接且材料够 ⇒ 问号');
  eq(markOf(NONE, NONE, { canTurnIn: false, hasBounty: true, hasLockedBounty: false }), NpcMark.SCROLL, '新 deliver 已接材料不够 + 悬赏卷轴 ⇒ 卷轴(新路不亮,不压悬赏)');
  eq(markOf(NONE, ACCEPT, { canTurnIn: false, hasBounty: true, hasLockedBounty: false }), NpcMark.EXCLAIM, '新差事可接 + 悬赏卷轴 ⇒ 叹号压卷轴');
  eq(markOf(NONE, NONE, { canTurnIn: true, hasBounty: false, hasLockedBounty: false }), NpcMark.QUESTION, '悬赏可交 + 新路不亮 ⇒ 问号(悬赏的问号不被新路覆盖)');
  eq(markOf(NONE, NONE), NpcMark.NONE, '都不亮 ⇒ 无');
});

report('WS-FND-395');
