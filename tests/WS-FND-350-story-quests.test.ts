/**
 * WS-FND-350 · 故事差事纯函数(L2:`server/src/npc/story_quests.ts`)。
 *
 * 守的是「新差事怎么排队、什么时候能领、在谁那里交」这几条纯判定,而不是任何一条真实差事数据:
 * 数据文件(`story_quest_data.ts`)由 L4 写,本套件**自带夹具名册与夹具差事表**,
 * 所以它在数据落地之前就能红 / 绿,数据落地之后也不依赖数据内容。
 *
 * 口径出处:`docs/CONTENT-PLAN.md` §4.3(三道门)、§6.2(签名)、§6.3(出牌顺序)、§6.4(结算语义)、§9.2 L2。
 * 约定:`test()` 回调一律同步(harness 不等待 async,失败会被吞)。
 *
 * 运行:`node tests/WS-FND-350-story-quests.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { activeNpcs, NPCS, setActiveNpcs, type NpcDef, type NpcQuest } from '../server/src/npc/defs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import {
  assertStoryQuests, currentQuestOf, missingStoryItemIds, questsOf, relayDueAt, storyGateOpen, storyQuestIds,
  type QuestView, type StoryChapter, type StoryGate, type StoryQuest, type StoryQuestKind, type StoryQuestStatus,
} from '../server/src/npc/story_quests.ts';

type Ledger = Record<string, StoryQuestStatus>;

/* 类型层钉住:本地状态联合与 dialogue.ts 的 QuestStatus 互相可赋值(story_quests.ts 不 import dialogue.ts,免环)。
   二者任何一边加减成员,tsc 在这里就红。 */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const STATUS_TYPES_AGREE: Same<StoryQuestStatus, QuestStatus> = true;
void STATUS_TYPES_AGREE;

/* ── 夹具名册:两位带旧差事的老居民、一位无差事老居民、三位新居民(无 quest 字段) ── */

function npc(id: string, name: string, quest?: NpcQuest): NpcDef {
  return {
    id, name, home: { x: 10, y: 10 },
    lines: [`${name}·甲`, `${name}·乙`, `${name}·丙`],
    ...(quest === undefined ? {} : { quest }),
  };
}

const FX_NPCS: readonly NpcDef[] = [
  npc('npc_old', '老甲', { id: 'quest_old_pick', title: '旧差事一', needItemId: 101, needCount: 2, rewardItemId: 151, rewardCount: 1 }),
  npc('npc_old2', '老乙', { id: 'quest_old_wood', title: '旧差事二', needItemId: 102, needCount: 3, rewardItemId: 160, rewardCount: 1 }),
  npc('npc_old3', '老丁', { id: 'quest_ruins_watch', title: '旧差事三', needItemId: 116, needCount: 2, rewardItemId: 117, rewardCount: 1 }),
  npc('npc_plain', '老丙'),
  npc('npc_p', '新甲'),
  npc('npc_q', '新乙'),
  npc('npc_r', '新丙'),
];

function fx(id: string): NpcDef {
  const n = FX_NPCS.find((x) => x.id === id);
  if (n === undefined) throw new Error(`夹具名册里没有 ${id}`);
  return n;
}

/* ── 夹具差事表 ──
   表内顺序**故意**与出牌顺序不同:npc_old 的新差事在表里是 extra → extra2 → link_paint1 → meadow_main1,
   而按 §6.3 的排序键应当是 meadow_main1(主线)→ link_paint1(链)→ extra → extra2(其余支线,同级按表序)。
   这样「排序键反向 / 不排序 / 同级不按表序」三种坏法都会让断言红。 */

const NO_REQ: StoryQuest['requires'] = [];

function sq(
  id: string, kind: StoryQuestKind, giver: string, to: string,
  requires: StoryQuest['requires'] = NO_REQ, need?: { itemId: number; count: number },
): StoryQuest {
  return {
    id,
    title: `标题·${id}`,
    chapter: id.split('_')[1] as StoryChapter,
    kind, giver, to,
    ...(need === undefined ? {} : { need }),
    reward: { itemId: 151, count: 1 },
    requires,
    lines: [`${id}·开价`, `${id}·催办`, `${id}·道谢`],
  };
}

const CHAPTERS_8 = ['meadow', 'valley', 'sakura', 'cavern', 'oasis', 'dessert', 'skysea', 'ruins'] as const;

const STORY: readonly StoryQuest[] = [
  sq('quest_town_main1', 'show', 'npc_p', 'npc_p', NO_REQ, { itemId: 101, count: 3 }),
  sq('quest_town_main2', 'relay', 'npc_q', 'npc_old'),
  sq('quest_town_main3', 'report', 'npc_p', 'npc_p', ['quest_town_main1', 'quest_town_main2', 'quest_old_pick']),
  sq('quest_town_post1', 'relay', 'npc_p', 'npc_q'),
  sq('quest_meadow_extra', 'deliver', 'npc_old', 'npc_old', NO_REQ, { itemId: 103, count: 1 }),
  sq('quest_meadow_extra2', 'deliver', 'npc_old', 'npc_old', NO_REQ, { itemId: 103, count: 2 }),
  sq('quest_link_paint1', 'show', 'npc_old', 'npc_old', ['quest_town_main3'], { itemId: 101, count: 2 }),
  sq('quest_meadow_main1', 'deliver', 'npc_old', 'npc_old', [{ gate: 'A' }], { itemId: 118, count: 6 }),
  ...CHAPTERS_8.map((ch) => sq(`quest_${ch}_main3`, 'report', 'npc_r', 'npc_r')),
  sq('quest_ruins_door', 'relay', 'npc_q', 'npc_old', [{ gate: 'B' }]),
  sq('quest_finale_finale1', 'relay', 'npc_p', 'npc_q', [{ gate: 'C' }]),
];

/* 夹具与账本全部深冻结:被测函数哪怕原地改一下入参(排序、改字段、塞键)都会在严格模式下直接抛 TypeError。 */
function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}
deepFreeze(FX_NPCS);
deepFreeze(STORY);

function curId(npcId: string, ledger: Ledger): string | null {
  return currentQuestOf(fx(npcId), ledger, STORY)?.id ?? null;
}

/* ── 350-1:无覆盖条目的居民,questsOf 只返回旧 quest,逐字节一致 ── */

test('350-1 无覆盖条目的居民 questsOf 只返回旧 quest 归一结果(逐字节),NpcDef.quest 不被改', () => {
  let withQuest = 0;
  let without = 0;
  for (const roster of [OVERWORLD_NPCS, NPCS]) {
    for (const n of roster) {
      const before = JSON.stringify(n);
      const q = n.quest;
      const expected: QuestView[] = q === undefined ? [] : [{
        id: q.id, title: q.title, kind: 'deliver', giver: n.id, to: n.id,
        consume: { itemId: q.needItemId, count: q.needCount },
        need: { itemId: q.needItemId, count: q.needCount },
        reward: { itemId: q.rewardItemId, count: q.rewardCount },
        lines: [n.lines[0]!, n.lines[1]!, n.lines[2]!],
      }];
      if (q === undefined) without += 1; else withQuest += 1;
      eq(JSON.stringify(questsOf(n)), JSON.stringify(expected), `${n.id} 默认空表`);
      eq(JSON.stringify(questsOf(n, STORY)), JSON.stringify(expected), `${n.id} 夹具表里没有他的条目`);
      eq(JSON.stringify(n), before, `${n.id} 的 NpcDef 不被 questsOf 改动`);
    }
  }
  ok(withQuest >= 19 && without >= 1, `真名册里既有带差事者也有无差事者(${withQuest} / ${without})`);
});

test('350-1b 有覆盖条目的居民:旧 quest 恒在第一位,其后只含 giver 是他自己的新差事且保持表序', () => {
  eq(questsOf(fx('npc_old'), STORY).map((v) => v.id), [
    'quest_old_pick', 'quest_meadow_extra', 'quest_meadow_extra2', 'quest_link_paint1', 'quest_meadow_main1',
  ], 'npc_old');
  eq(questsOf(fx('npc_p'), STORY).map((v) => v.id), ['quest_town_main1', 'quest_town_main3', 'quest_town_post1', 'quest_finale_finale1'], 'npc_p(无旧差事)');
  eq(questsOf(fx('npc_q'), STORY).map((v) => v.id), ['quest_town_main2', 'quest_ruins_door'], 'npc_q:relay 只算发布者名下,收信人 npc_old 不因此多一条');
  eq(questsOf(fx('npc_plain'), STORY), [], 'npc_plain');
  const first = questsOf(fx('npc_old'), STORY)[0]!;
  eq(JSON.stringify(first), JSON.stringify(questsOf(fx('npc_old'))[0]), '有无覆盖表,第一位的字节相同');
});

/* ── 350-2:currentQuestOf 的排序键、accepted 优先、requires ── */

test('350-2 currentQuestOf:旧 → 主线 → 链 → 其余支线,同级按表序;逐件走完最后为 null', () => {
  /* 门 A 的前置(town_main3)预先完成,这样主线与链都「前置满足」,排序键才是唯一的决定因素 */
  const led: Ledger = { quest_town_main3: 'completed' };
  const order = ['quest_old_pick', 'quest_meadow_main1', 'quest_link_paint1', 'quest_meadow_extra', 'quest_meadow_extra2'];
  for (let i = 0; i < order.length; i++) {
    eq(curId('npc_old', led), order[i]!, `已完成前 ${i} 件之后下一件应是 ${order[i]}`);
    led[order[i]!] = 'completed';
  }
  eq(curId('npc_old', led), null, '五件全完成 ⇒ null');
});

test('350-2b requires 没满足的 available 被跳过,取下一件满足者;全不满足 ⇒ null', () => {
  /* 旧差事做完,但门 A(town_main3)没开:主线 / 链都排不上,落到 extra */
  eq(curId('npc_old', { quest_old_pick: 'completed' }), 'quest_meadow_extra', '门 A 未开跳过主线与链');
  /* 链要 town_main3,主线要门 A,二者此处同源;只开 town_main3 门 A 也就开了 */
  eq(curId('npc_old', { quest_old_pick: 'completed', quest_town_main3: 'completed' }), 'quest_meadow_main1', '门 A 开了主线先出');
  /* npc_q:town_main2 完成后只剩要门 B 的 ruins_door */
  eq(curId('npc_q', { quest_town_main2: 'completed' }), null, '只剩门 B 未开的差事 ⇒ null');
  eq(curId('npc_q', { quest_town_main2: 'completed', quest_cavern_main3: 'completed' }), 'quest_ruins_door', '门 B 开了出牌');
});

test('350-2c accepted 优先于 available(即使 available 的排序更靠前);多件 accepted 取排序最前者', () => {
  eq(curId('npc_old', { quest_meadow_extra: 'accepted' }), 'quest_meadow_extra', '旧差事 available、extra accepted ⇒ 先 extra');
  eq(curId('npc_old', { quest_meadow_extra: 'accepted', quest_link_paint1: 'accepted' }), 'quest_link_paint1',
    '两件 accepted:链排在其余支线之前(且链的 requires 没满足也不撤回)');
  eq(curId('npc_old', { quest_link_paint1: 'accepted' }), 'quest_link_paint1', 'accepted 不因 requires 不再满足而撤回');
  eq(curId('npc_old', { quest_old_pick: 'accepted' }), 'quest_old_pick', '旧差事 accepted ⇒ 仍是旧差事');
});

test('350-2d 无差事居民 ⇒ null;不传差事表 ⇒ 只看旧差事,做完即 null(与今天的行为一致)', () => {
  eq(currentQuestOf(fx('npc_plain'), {}, STORY), null, 'npc_plain');
  eq(currentQuestOf(fx('npc_old'), {})?.id ?? null, 'quest_old_pick', '默认空表');
  eq(currentQuestOf(fx('npc_old'), { quest_old_pick: 'completed' }), null, '旧差事做完后默认空表 ⇒ null');
  eq(currentQuestOf(fx('npc_old'), { quest_old_pick: 'accepted' })?.id ?? null, 'quest_old_pick', 'accepted');
});

test('350-2e report 前置不满足不可领;全满足才出牌', () => {
  eq(curId('npc_p', {}), 'quest_town_main1', '起点');
  eq(curId('npc_p', { quest_town_main1: 'completed' }), 'quest_town_post1', 'main3 的前置没满足 ⇒ 跳过它,落到 post1');
  eq(curId('npc_p', { quest_town_main1: 'completed', quest_town_post1: 'completed' }), null, 'main3 前置缺 main2 与旧差事 ⇒ 无牌可出');
  eq(curId('npc_p', { quest_town_main1: 'completed', quest_town_main2: 'completed', quest_town_post1: 'completed' }), null,
    'main3 还缺旧差事 quest_old_pick(账本里没有 ⇒ 不算完成)');
  eq(curId('npc_p', { quest_town_main1: 'completed', quest_town_main2: 'accepted', quest_old_pick: 'completed', quest_town_post1: 'completed' }), null,
    '前置是 accepted 不算满足');
  eq(curId('npc_p', { quest_town_main1: 'completed', quest_town_main2: 'completed', quest_old_pick: 'completed' }), 'quest_town_main3',
    '前置全 completed ⇒ main3(主线)排在 post1 之前出牌');
});

/* ── 350-3:relayDueAt ── */

test('350-3 relayDueAt:账本为 accepted 且 to 是本人的 relay 才算;未到收话人不算', () => {
  const led: Ledger = { quest_town_main2: 'accepted' };
  eq(relayDueAt('npc_old', led, STORY)?.id ?? null, 'quest_town_main2', '收话人 npc_old 处结算');
  eq(relayDueAt('npc_q', led, STORY), null, '发布者自己那里不算「送达」');
  eq(relayDueAt('npc_p', led, STORY), null, '无关的人不算');
  eq(relayDueAt('npc_old', {}, STORY), null, '没接(available)不算');
  eq(relayDueAt('npc_old', { quest_town_main2: 'completed' }, STORY), null, '已完成不再算');
  eq(relayDueAt('npc_old', led), null, '不传表 ⇒ null');
  eq(relayDueAt('npc_nobody', led, STORY), null, '未知居民 ⇒ null');
});

test('350-3b relayDueAt 只认 relay:giver===to 的 accepted deliver / show 不算;多件到期取表序第一件', () => {
  eq(relayDueAt('npc_old', { quest_meadow_extra: 'accepted' }, STORY), null, 'accepted 的 deliver 不是捎话');
  eq(relayDueAt('npc_old', { quest_link_paint1: 'accepted' }, STORY), null, 'accepted 的 show 不是捎话');
  eq(relayDueAt('npc_old', { quest_old_pick: 'accepted' }, STORY), null, '旧差事不是捎话');
  eq(relayDueAt('npc_old', { quest_ruins_door: 'accepted', quest_town_main2: 'accepted' }, STORY)?.id ?? null, 'quest_town_main2',
    '两件到期 ⇒ 取表内靠前的 main2');
  eq(relayDueAt('npc_old', { quest_ruins_door: 'accepted' }, STORY)?.id ?? null, 'quest_ruins_door', '只有 ruins_door');
});

test('350-3c relay 在发布者处停在催办句:accepted 的 relay 挡住他名下后面的差事,直到送达', () => {
  const v = currentQuestOf(fx('npc_q'), { quest_town_main2: 'accepted' }, STORY);
  eq(v?.id ?? null, 'quest_town_main2', '发布者当前差事 = 已接未送达的 relay');
  eq(v?.lines[1], 'quest_town_main2·催办', '催办句是第二句');
  eq(curId('npc_q', { quest_town_main2: 'completed' }), null, '送达后发布者名下无牌(门 B 未开)');
});

/* ── 350-1c / 1d:旧 quest 归一的细节 ── */

test('350-1c 旧 quest 台词沿用 lineFor 的回绕口径:不足三句回绕,零句给兜底', () => {
  const mk = (lines: string[]): NpcDef => ({
    id: 'npc_x', name: '甲', home: { x: 1, y: 1 }, lines,
    quest: { id: 'quest_x_a', title: 't', needItemId: 101, needCount: 1, rewardItemId: 151, rewardCount: 1 },
  });
  eq([...questsOf(mk(['a', 'b', 'c', 'd']))[0]!.lines], ['a', 'b', 'c'], '四句取前三');
  eq([...questsOf(mk(['a', 'b']))[0]!.lines], ['a', 'b', 'a'], '两句回绕');
  eq([...questsOf(mk(['a']))[0]!.lines], ['a', 'a', 'a'], '一句回绕');
  eq([...questsOf(mk([]))[0]!.lines], ['(无话可说。)', '(无话可说。)', '(无话可说。)'], '零句兜底');
});

test('350-1d NpcDef.quest 线格式一字不动:真名册里每条旧 quest 恰是六个字段', () => {
  let n = 0;
  for (const d of OVERWORLD_NPCS) {
    if (d.quest === undefined) continue;
    n += 1;
    eq(Object.keys(d.quest).sort(), ['id', 'needCount', 'needItemId', 'rewardCount', 'rewardItemId', 'title'], `${d.id} 的 quest 字段`);
  }
  ok(n >= 18, `真名册至少 18 条旧差事(${n})`);
});

/* ── 350-2f / 3d:排序键的终章分支、旧差事 accepted 优先、收话人处不被别人的 relay 占位 ── */

const MAIN3_8: readonly string[] = CHAPTERS_8.map((c) => `quest_${c}_main3`);

function done(ids: readonly string[]): Ledger {
  const l: Ledger = {};
  for (const id of ids) l[id] = 'completed';
  return l;
}

test('350-2f 主线排序键含 finale1..4:终章差事排在表序更靠前的支线之前;旧差事 accepted 排在新差事 accepted 之前', () => {
  const led: Ledger = { quest_town_main1: 'completed', ...done(MAIN3_8) };
  eq(curId('npc_p', led), 'quest_finale_finale1', '门 C 开 ⇒ finale1(主线键)先于 post1(支线)');
  eq(curId('npc_p', { ...led, quest_town_post1: 'accepted' }), 'quest_town_post1', 'accepted 的 post1 优先于 available 的 finale1');
  eq(curId('npc_old', { quest_old_pick: 'accepted', quest_meadow_extra: 'accepted' }), 'quest_old_pick', '两件 accepted:旧差事在前');
});

test('350-3d 收话人处的 currentQuestOf 只看 giver:别人发布、送到他这里的 relay 不占他的位', () => {
  eq(curId('npc_old', { quest_town_main2: 'accepted' }), 'quest_old_pick', 'npc_old 当前仍是自己的旧差事');
  eq(curId('npc_old', { quest_old_pick: 'completed', quest_town_main2: 'accepted' }), 'quest_meadow_extra', '旧差事做完后落到自己的支线');
});

/* ── 350-4:三道门 ── */

test('350-4 storyGateOpen 门 A / B:各自只认自己那一件 main3 completed', () => {
  eq(storyGateOpen('A', {}), false, 'A 空账本');
  eq(storyGateOpen('A', { quest_town_main3: 'accepted' }), false, 'A accepted 不算');
  eq(storyGateOpen('A', { quest_town_main3: 'available' }), false, 'A available 不算');
  eq(storyGateOpen('A', done(['quest_town_main3'])), true, 'A completed');
  eq(storyGateOpen('A', done(['quest_cavern_main3'])), false, 'A 不被 B 的差事打开');
  eq(storyGateOpen('A', done(MAIN3_8)), false, 'A 不被八章 main3 打开');
  eq(storyGateOpen('B', {}), false, 'B 空账本');
  eq(storyGateOpen('B', { quest_cavern_main3: 'accepted' }), false, 'B accepted 不算');
  eq(storyGateOpen('B', done(['quest_cavern_main3'])), true, 'B completed');
  eq(storyGateOpen('B', done(['quest_town_main3'])), false, 'B 不被 A 的差事打开');
});

test('350-4b 门 C:八章 main3 全部 completed 才开;缺任何一件(或只是 accepted)都不开', () => {
  eq(storyGateOpen('C', done(MAIN3_8)), true, '八件全完成');
  for (const miss of MAIN3_8) {
    eq(storyGateOpen('C', done(MAIN3_8.filter((id) => id !== miss))), false, `缺 ${miss}`);
    eq(storyGateOpen('C', { ...done(MAIN3_8), [miss]: 'accepted' }), false, `${miss} 仅 accepted`);
  }
  eq(storyGateOpen('C', done(['quest_town_main3', 'quest_cavern_main3'])), false, 'C 不被 A + B 打开');
  eq(storyGateOpen('C', {}), false, 'C 空账本');
});

test('350-4c 未知门 ⇒ false 且不抛(含 constructor 一类原型链键)', () => {
  const full = done([...MAIN3_8, 'quest_town_main3']);
  for (const g of ['Z', '', 'a', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    eq(storyGateOpen(g as StoryGate, full), false, `门「${g}」`);
  }
});

/* ── 350-5:物品自检 ── */

test('350-5 missingStoryItemIds:夹具里需求物与谢礼全在冻结表 ⇒ 空;不传表 ⇒ 空', () => {
  eq(missingStoryItemIds(STORY), [], '夹具表');
  eq(missingStoryItemIds(), [], '默认空表');
  ok(ITEM_BY_ID.has(101) && ITEM_BY_ID.has(151), '夹具用到的物品确在冻结表里');
});

test('350-5b 夹具里故意放不存在的物品 id:需求物与谢礼各自都能报出,顺序为表序、同差事内需求物在前', () => {
  const G1 = 99999;
  const G2 = 88888;
  ok(!ITEM_BY_ID.has(G1) && !ITEM_BY_ID.has(G2), '前提:这两个 id 不在冻结表里');
  const deliver = (id: string, over: Partial<StoryQuest>): StoryQuest => ({
    ...sq(id, 'deliver', 'npc_old', 'npc_old', NO_REQ, { itemId: 101, count: 1 }), ...over,
  });
  eq(missingStoryItemIds([...STORY, deliver('quest_meadow_g1', { need: { itemId: G1, count: 1 } })]), [G1], '需求物不存在');
  eq(missingStoryItemIds([...STORY, deliver('quest_meadow_g2', { reward: { itemId: G1, count: 1 } })]), [G1], '谢礼不存在');
  eq(missingStoryItemIds([...STORY, deliver('quest_meadow_g3', { need: { itemId: G1, count: 1 }, reward: { itemId: G2, count: 1 } })]), [G1, G2],
    '同一差事需求物在前、谢礼在后');
  eq(missingStoryItemIds([...STORY, sq('quest_meadow_g4', 'relay', 'npc_p', 'npc_q'), { ...sq('quest_meadow_g5', 'relay', 'npc_p', 'npc_q'), reward: { itemId: G2, count: 1 } }]), [G2],
    'relay 无需求物,只查谢礼');
  eq(missingStoryItemIds([
    deliver('quest_meadow_g6', { reward: { itemId: G2, count: 1 } }),
    deliver('quest_meadow_g7', { need: { itemId: G1, count: 1 } }),
    deliver('quest_meadow_g8', { need: { itemId: G1, count: 1 } }),
  ]), [G2, G1, G1], '按表序,重复不去重');
});

/* ── 350-6:storyQuestIds 受名册约束 ── */

const ALL_IDS: readonly string[] = STORY.map((q) => q.id);

test('350-6 storyQuestIds:giver 与 to 都在传入名册里才算;名册由调用方传,不读全局', () => {
  eq([...storyQuestIds(FX_NPCS, STORY)], [...ALL_IDS], '完整夹具名册 ⇒ 全部,表序');
  eq([...storyQuestIds(FX_NPCS)], [], '不传表 ⇒ 空');
  eq([...storyQuestIds([], STORY)], [], '空名册 ⇒ 空');
  eq([...storyQuestIds(NPCS, STORY)], [], '另一个世界的名册(默认 4 位)里没人 ⇒ 空');
  eq([...storyQuestIds(OVERWORLD_NPCS, STORY)], [], '主世界名册里没有夹具居民 ⇒ 空');
  const noQ = FX_NPCS.filter((n) => n.id !== 'npc_q');
  eq([...storyQuestIds(noQ, STORY)], ALL_IDS.filter((id) => !['quest_town_main2', 'quest_town_post1', 'quest_ruins_door', 'quest_finale_finale1'].includes(id)),
    '缺 npc_q:他当 giver(main2、ruins_door)与当 to(post1、finale1)的都剔除');
  const noOld = FX_NPCS.filter((n) => n.id !== 'npc_old');
  eq([...storyQuestIds(noOld, STORY)], ALL_IDS.filter((id) => !['quest_town_main2', 'quest_ruins_door', 'quest_meadow_extra', 'quest_meadow_extra2', 'quest_link_paint1', 'quest_meadow_main1'].includes(id)),
    '缺 npc_old:他当 to(main2、ruins_door,giver 在场)与当 giver 的都剔除');
});

test('350-6b storyQuestIds 接 activeNpcs() 的用法:换名册即换结果,用完还原', () => {
  const saved = activeNpcs();
  try {
    setActiveNpcs(FX_NPCS);
    eq([...storyQuestIds(activeNpcs(), STORY)], [...ALL_IDS], '名册 = 夹具');
    setActiveNpcs(NPCS);
    eq([...storyQuestIds(activeNpcs(), STORY)], [], '名册 = 默认 4 位');
  } finally {
    setActiveNpcs(saved);
  }
  ok(activeNpcs() === saved, '全局名册已还原');
});

/* ── 350-7:纯函数 ── */

test('350-7 纯函数:同输入同输出;换全局名册不影响结果;入参不被改', () => {
  const snapshot = (): string => JSON.stringify([FX_NPCS, STORY]);
  const before = snapshot();
  const ledgers: Ledger[] = [
    {}, { quest_town_main3: 'completed' }, { quest_meadow_extra: 'accepted' }, { quest_town_main2: 'accepted' }, done(MAIN3_8),
  ];
  const battery = (): string => JSON.stringify([
    FX_NPCS.map((n) => [questsOf(n, STORY), ledgers.map((l) => currentQuestOf(n, l, STORY))]),
    ledgers.map((l) => FX_NPCS.map((n) => relayDueAt(n.id, l, STORY))),
    ledgers.map((l) => (['A', 'B', 'C'] as StoryGate[]).map((g) => storyGateOpen(g, l))),
    storyQuestIds(FX_NPCS, STORY),
    missingStoryItemIds(STORY),
  ]);
  const a = battery();
  eq(battery(), a, '连续两次');
  ok(a.includes('quest_meadow_main1') && a.includes('quest_town_main2'), '这一批调用不是空转');
  const saved = activeNpcs();
  try {
    setActiveNpcs(OVERWORLD_NPCS);
    eq(battery(), a, '全局名册换成主世界');
    setActiveNpcs([]);
    eq(battery(), a, '全局名册换成空');
  } finally {
    setActiveNpcs(saved);
  }
  eq(snapshot(), before, '夹具名册与差事表未被改动');
});

const SRC_TEXT = readFileSync(new URL('../server/src/npc/story_quests.ts', import.meta.url), 'utf8');

/* 去掉块注释与行注释:注释里允许提到 activeNpcs 等字样,代码里不许。 */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
}

test('350-7b 源码口径:只 import ./defs.ts 与冻结物品表;无时间 / 随机 / 全局名册 / IO;无模块级可变状态', () => {
  const code = stripComments(SRC_TEXT);
  eq([...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!).sort(), ['../../../shared/constants/items.ts', './defs.ts'], 'import 清单');
  for (const bad of [
    'Date.now', 'new Date', 'Math.random', 'performance.', 'process.', 'activeNpcs', 'setActiveNpcs',
    'readFileSync', 'fetch(', 'require(', 'import(', 'story_quest_data', 'dialogue.ts',
  ]) {
    ok(!code.includes(bad), `story_quests.ts 的代码里不许出现 ${bad}`);
  }
  ok(!/^(let|var)\s/m.test(code), '无模块级 let / var');
});

/* ── 350-8:装配期自检 ── */

function expectThrow(fn: () => void, fragment: string, label: string): void {
  let msg: string | null = null;
  try {
    fn();
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  if (msg === null) throw new Error(`${label}:应当抛错却没抛`);
  if (!msg.includes(fragment)) throw new Error(`${label}:抛了但原因不对,期望含「${fragment}」/ 实际「${msg}」`);
}

interface ThrowCase { label: string; table: readonly StoryQuest[]; frag: string; npcs?: readonly NpcDef[] }

function runCases(cases: readonly ThrowCase[]): void {
  for (const c of cases) expectThrow(() => assertStoryQuests(c.npcs ?? FX_NPCS, c.table), c.frag, c.label);
}

const rel = (id: string): StoryQuest => sq(id, 'relay', 'npc_p', 'npc_q');
const plus = (...extra: StoryQuest[]): StoryQuest[] => [...STORY, ...extra];

test('350-8 assertStoryQuests:合格夹具、空表、真名册都不抛;前向引用与 id 内下划线合法', () => {
  assertStoryQuests(FX_NPCS, STORY);
  assertStoryQuests(FX_NPCS);
  assertStoryQuests(OVERWORLD_NPCS);
  assertStoryQuests(NPCS, []);
  assertStoryQuests(FX_NPCS, [sq('quest_meadow_early', 'report', 'npc_r', 'npc_r', ['quest_meadow_later']), sq('quest_meadow_later', 'report', 'npc_r', 'npc_r')]);
  assertStoryQuests(FX_NPCS, plus(rel('quest_meadow_a_b')));
  assertStoryQuests(FX_NPCS, plus(rel(`quest_meadow_${'a'.repeat(51)}`)));
  assertStoryQuests(FX_NPCS, [sq('quest_meadow_ga', 'report', 'npc_r', 'npc_r', [{ gate: 'A' }]), sq('quest_town_main3', 'report', 'npc_p', 'npc_p')]);
});

test('350-8b id 拼法、长度(64 恰好合格、65 抛)、全仓唯一', () => {
  runCases([
    { label: 'chapter 不在枚举', table: plus({ ...rel('quest_meadow_x2'), chapter: 'nowhere' as StoryChapter }), frag: '不在枚举里' },
    { label: 'id 的 chapter 段与字段不符', table: plus({ ...rel('quest_meadow_x1'), chapter: 'valley' as StoryChapter }), frag: '的拼法' },
    { label: 'id 不以 quest_ 起头', table: plus({ ...rel('quest_meadow_x'), id: 'meadow_x3' }), frag: '的拼法' },
    { label: '后缀为空', table: plus(rel('quest_meadow_')), frag: '的拼法' },
    { label: '后缀含大写', table: plus(rel('quest_meadow_Bad')), frag: '的拼法' },
    { label: '后缀含连字符', table: plus(rel('quest_meadow_a-b')), frag: '的拼法' },
    { label: 'id 长 65', table: plus(rel(`quest_meadow_${'a'.repeat(52)}`)), frag: '超过账本键长上限' },
    { label: '表内重复', table: plus(STORY[0]!), frag: '重复' },
    { label: '与旧差事 id 相撞', table: plus(rel('quest_ruins_watch')), frag: '重复' },
  ]);
});

test('350-8c kind 与字段一致:deliver / show 必带正整数需求,relay / report 不带;to 与 giver 关系', () => {
  runCases([
    { label: 'deliver 缺 need', table: plus(sq('quest_meadow_nn', 'deliver', 'npc_old', 'npc_old')), frag: '必须带 need' },
    { label: 'show 缺 need', table: plus(sq('quest_meadow_ns', 'show', 'npc_old', 'npc_old')), frag: '必须带 need' },
    { label: 'need.count = 0', table: plus(sq('quest_meadow_n0', 'deliver', 'npc_old', 'npc_old', NO_REQ, { itemId: 101, count: 0 })), frag: '必须带 need' },
    { label: 'need.count = 1.5', table: plus(sq('quest_meadow_nf', 'deliver', 'npc_old', 'npc_old', NO_REQ, { itemId: 101, count: 1.5 })), frag: '必须带 need' },
    { label: 'need.count = -1', table: plus(sq('quest_meadow_nm', 'show', 'npc_old', 'npc_old', NO_REQ, { itemId: 101, count: -1 })), frag: '必须带 need' },
    { label: 'relay 带 need', table: plus(sq('quest_meadow_rn', 'relay', 'npc_p', 'npc_q', NO_REQ, { itemId: 101, count: 1 })), frag: '不许带 need' },
    { label: 'report 带 need', table: plus(sq('quest_meadow_pn', 'report', 'npc_p', 'npc_p', NO_REQ, { itemId: 101, count: 1 })), frag: '不许带 need' },
    { label: 'relay 的 to 就是 giver', table: plus(sq('quest_meadow_rs', 'relay', 'npc_p', 'npc_p')), frag: 'to 与 giver 关系不对' },
    { label: 'deliver 的 to 不是 giver', table: plus(sq('quest_meadow_dt', 'deliver', 'npc_old', 'npc_p', NO_REQ, { itemId: 101, count: 1 })), frag: 'to 与 giver 关系不对' },
    { label: 'show 的 to 不是 giver', table: plus(sq('quest_meadow_st', 'show', 'npc_old', 'npc_p', NO_REQ, { itemId: 101, count: 1 })), frag: 'to 与 giver 关系不对' },
    { label: 'report 的 to 不是 giver', table: plus(sq('quest_meadow_pt', 'report', 'npc_p', 'npc_q')), frag: 'to 与 giver 关系不对' },
  ]);
});

test('350-8d requires 引用:必须存在(表内或旧差事,名册里取)、不能指向自己', () => {
  runCases([
    { label: 'requires 不存在的 id', table: plus(sq('quest_meadow_rq', 'report', 'npc_r', 'npc_r', ['quest_ghost_x'])), frag: '「quest_ghost_x」不存在' },
    { label: 'requires 指向自己', table: plus(sq('quest_meadow_rs2', 'report', 'npc_r', 'npc_r', ['quest_meadow_rs2'])), frag: 'requires 指向自己' },
    {
      label: '旧差事 id 来自名册:名册里没有 npc_old 就不认 quest_old_pick',
      table: [sq('quest_meadow_lg', 'report', 'npc_r', 'npc_r', ['quest_old_pick'])],
      npcs: FX_NPCS.filter((n) => n.id !== 'npc_old'), frag: '「quest_old_pick」不存在',
    },
  ]);
  assertStoryQuests(FX_NPCS, [sq('quest_meadow_lg', 'report', 'npc_r', 'npc_r', ['quest_old_pick'])]);
});

test('350-8e 门 A / B / C 引用合法:未知门、自己依赖自己所属的门、门引用的差事不在表里', () => {
  const userC = sq('quest_finale_ok', 'relay', 'npc_p', 'npc_q', [{ gate: 'C' }]);
  const main3Without = (skip: string): StoryQuest[] => CHAPTERS_8.filter((c) => c !== skip).map((c) => sq(`quest_${c}_main3`, 'report', 'npc_r', 'npc_r'));
  runCases([
    { label: '未知门', table: plus(sq('quest_meadow_gz', 'report', 'npc_r', 'npc_r', [{ gate: 'Z' as StoryGate }])), frag: '未知的门' },
    { label: 'constructor 当门名', table: plus(sq('quest_meadow_gc', 'report', 'npc_r', 'npc_r', [{ gate: 'constructor' as StoryGate }])), frag: '未知的门' },
    {
      label: '门 A 的差事依赖门 A',
      table: STORY.map((q) => (q.id === 'quest_town_main3' ? { ...q, requires: [...q.requires, { gate: 'A' as StoryGate }] } : q)), frag: '死锁',
    },
    {
      label: '门 B 的差事依赖门 B',
      table: STORY.map((q) => (q.id === 'quest_cavern_main3' ? { ...q, requires: [{ gate: 'B' as StoryGate }] } : q)), frag: '死锁',
    },
    {
      label: '门 C 的成员差事依赖门 C',
      table: STORY.map((q) => (q.id === 'quest_ruins_main3' ? { ...q, requires: [{ gate: 'C' as StoryGate }] } : q)), frag: '死锁',
    },
    { label: '用了门 A 但表里没有 town_main3', table: [sq('quest_meadow_ga', 'report', 'npc_r', 'npc_r', [{ gate: 'A' }])], frag: '门 A 引用的差事「quest_town_main3」' },
    { label: '用了门 B 但表里没有 cavern_main3', table: [sq('quest_ruins_gb', 'report', 'npc_r', 'npc_r', [{ gate: 'B' }])], frag: '门 B 引用的差事「quest_cavern_main3」' },
    { label: '用了门 C 但八章一件都没有', table: [userC], frag: '门 C 引用的差事「quest_meadow_main3」' },
    { label: '用了门 C 但缺 skysea_main3', table: [userC, ...main3Without('skysea')], frag: '门 C 引用的差事「quest_skysea_main3」' },
  ]);
  assertStoryQuests(FX_NPCS, [userC, ...main3Without('none')]);
});

test('350-8f giver / to 必须在传入名册里(写错一个居民 id,差事就永远出不了牌且不报错)', () => {
  runCases([
    { label: 'deliver 的 giver 不在名册', table: plus(sq('quest_meadow_gh', 'deliver', 'npc_ghost', 'npc_ghost', NO_REQ, { itemId: 101, count: 1 })), frag: '不在传入名册里' },
    { label: 'relay 的 giver 不在名册', table: plus(sq('quest_meadow_gr', 'relay', 'npc_ghost', 'npc_old')), frag: '不在传入名册里' },
    { label: 'relay 的 to 不在名册', table: plus(sq('quest_meadow_tr', 'relay', 'npc_old', 'npc_ghost')), frag: '不在传入名册里' },
    { label: '裁剪名册后夹具里有人缺席', table: STORY, npcs: FX_NPCS.filter((n) => n.id !== 'npc_r'), frag: '不在传入名册里' },
  ]);
});

/* ── 350-9:视图语义 ── */

test('350-9 视图语义:deliver 扣料 + 需求;show 只有需求;relay / report 两者皆空;旧 quest 归一为 deliver', () => {
  const view = (npcId: string, qid: string): QuestView => {
    const v = questsOf(fx(npcId), STORY).find((x) => x.id === qid);
    if (v === undefined) throw new Error(`${npcId} 名下没有 ${qid}`);
    return v;
  };
  const d = view('npc_old', 'quest_meadow_extra');
  eq([d.kind, d.giver, d.to, d.title], ['deliver', 'npc_old', 'npc_old', '标题·quest_meadow_extra'], 'deliver 基本字段');
  eq(d.consume, { itemId: 103, count: 1 }, 'deliver 扣料');
  eq(d.need, { itemId: 103, count: 1 }, 'deliver 需求');
  eq(d.reward, { itemId: 151, count: 1 }, 'deliver 谢礼');
  eq([...d.lines], ['quest_meadow_extra·开价', 'quest_meadow_extra·催办', 'quest_meadow_extra·道谢'], '三句台词按「开价 / 催办 / 道谢」');
  const s = view('npc_old', 'quest_link_paint1');
  eq(s.kind, 'show', 'show kind');
  eq(s.consume, null, 'show 不扣料');
  eq(s.need, { itemId: 101, count: 2 }, 'show 需求');
  const r = view('npc_q', 'quest_town_main2');
  eq([r.kind, r.giver, r.to, r.consume, r.need], ['relay', 'npc_q', 'npc_old', null, null], 'relay');
  const p = view('npc_p', 'quest_town_main3');
  eq([p.kind, p.giver, p.to, p.consume, p.need], ['report', 'npc_p', 'npc_p', null, null], 'report');
  const old = view('npc_old', 'quest_old_pick');
  eq([old.kind, old.giver, old.to, old.title], ['deliver', 'npc_old', 'npc_old', '旧差事一'], '旧 quest 归一');
  eq(old.consume, { itemId: 101, count: 2 }, '旧 quest 扣料 = needItemId × needCount');
  eq(old.need, { itemId: 101, count: 2 }, '旧 quest 需求');
  eq(old.reward, { itemId: 151, count: 1 }, '旧 quest 谢礼');
  eq([...old.lines], ['老甲·甲', '老甲·乙', '老甲·丙'], '旧 quest 台词取居民既有三句');
});

report('WS-FND-350');
