/**
 * WS-FND-370 · 故事差事数据(L4:`server/src/npc/story_quest_data.ts`)。
 *
 * 守的是「65 条新差事这份**数据**自洽」,不是差事怎么排队(那是 WS-FND-350 的事):
 * id / 发布者 / 收话人 / 需求物 / 谢礼 / 前置 / 门引用 / 台词,全部由本文件里的**字面量与独立算法**核对,
 * 期望值不从数据文件取(条数、按 kind 与按章的分布、每位居民的发布条数、三道门的直接引用数都是字面量)。
 *
 * 口径出处:`docs/CONTENT-PLAN.md` §2(逐章表)、§3(链)、§4.3(三道门)、§6.8(道谢句带下一站线索)、§9.2 L4;
 * 台词机械口径沿用 `WS-FND-340-2`(14~80 字、三句互异、不写「差事 / 任务」「杀 / 死 / 血」),并按圣经加三条:
 * 不提前剧透终章、不写「八音」「时间祭坛」、笑点靠具体不靠叹号。
 *
 * 结构:每条判据 = 一个「找茬函数」`bad*(表)→ 违规清单`,真数据上必须为空;
 * 370-11 把找茬函数喂给**从真数据改坏的夹具**,证明它们真的会报(检查器自己的牙)。
 * 数据模块用动态 import:数据文件缺席时每条判据各自变红(红因可读),而不是整套件加载崩。
 * 约定:`test()` 回调一律同步(harness 不等待 async,失败会被吞)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-370-story-quest-data.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { overworld } from '../shared/world/overworld.ts';
import { gatherableOf } from '../server/src/net/actions/gather.ts';
import { NPCS } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS } from '../server/src/npc/story_npcs.ts';
import {
  assertStoryQuests, currentQuestOf, missingStoryItemIds, storyGateOpen,
  type StoryGate, type StoryQuest, type StoryQuestStatus,
} from '../server/src/npc/story_quests.ts';

/* ── 数据模块:缺席 ⇒ null,每条判据各自红 ── */
let loadError = '';
const dataMod = await import('../server/src/npc/story_quest_data.ts').then(
  (m) => m,
  (e: unknown) => { loadError = e instanceof Error ? e.message : String(e); return null; },
);
const DATA: readonly StoryQuest[] | null = dataMod === null ? null : dataMod.STORY_QUESTS;
const DATA_PATH = '../server/src/npc/story_quest_data.ts';

function table(): readonly StoryQuest[] {
  if (DATA === null) throw new Error(`story_quest_data.ts 不存在或没导出 STORY_QUESTS(${loadError.slice(0, 120)})`);
  return DATA;
}

/* ── 常量(全部是字面量,不从数据取) ── */
/** assertStoryQuests 要的是**完整**基础名册:旧 19 位 + 新 16 位。 */
const ROSTER = [...OVERWORLD_NPCS, ...STORY_NPCS];
const ROSTER_IDS = new Set(ROSTER.map((n) => n.id));
const NEW_IDS = STORY_NPCS.map((n) => n.id);
const SHORT = new Map(ROSTER.map((n) => [n.id, n.name.split('·')[1] ?? n.name] as const));
/** 旧差事 id:名册里的 18 条 + 默认 4 位名册里的(「全仓唯一」)。 */
const LEGACY = new Set<string>([...OVERWORLD_NPCS, ...NPCS].flatMap((n) => (n.quest === undefined ? [] : [n.quest.id])));
const EIGHT = ['meadow', 'valley', 'sakura', 'cavern', 'oasis', 'dessert', 'skysea', 'ruins'] as const;
const GATES: readonly StoryGate[] = ['A', 'B', 'C'];
const GATE_IDS: Readonly<Record<StoryGate, readonly string[]>> = {
  A: ['quest_town_main3'],
  B: ['quest_cavern_main3'],
  C: EIGHT.map((c) => `quest_${c}_main3`),
};
const MAYOR = 'npc_mayor';

/** 世界里每种物件的格数(195 的存量口径,惰性算一次)。 */
let stockMemo: Map<number, number> | null = null;
function stock(): Map<number, number> {
  if (stockMemo !== null) return stockMemo;
  const ow = overworld();
  const m = new Map<number, number>();
  for (let i = 0; i < ow.tiles.length; i += 1) {
    const o = (ow.tiles[i]! >>> 16) & 0xfff;
    if (o !== 0) m.set(o, (m.get(o) ?? 0) + 1);
  }
  stockMemo = m;
  return m;
}

/* ── 找茬函数:入参是表,返回违规清单(真数据上必须为空) ── */

/** 370-1:装配自检。 */
function badAssert(t: readonly StoryQuest[]): string[] {
  try { assertStoryQuests(ROSTER, t); return []; } catch (e) { return [e instanceof Error ? e.message : String(e)]; }
}

/** 370-2:物品 id 在冻结表里;谢礼有价值且不是 746..754;需求物是天然采集物、存量 ≥ 件数×3;117 只许 show 且 1 件。 */
function badItems(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  for (const id of missingStoryItemIds(t)) out.push(`物品 ${id} 不在冻结内容表`);
  for (const q of t) {
    const r = ITEM_BY_ID.get(q.reward.itemId);
    /* CR-33:755 金币是唯一允许 value 为 0 的谢礼(币本身不计价值分,见 items.ts 文件头);
       746..754 的无价抽象奖励仍一律不许当谢礼。 */
    const isCoin = q.reward.itemId === 755;
    if (r !== undefined && ((r.value <= 0 && !isCoin) || (q.reward.itemId >= 746 && q.reward.itemId <= 754))) {
      out.push(`${q.id} 的谢礼 ${q.reward.itemId} 价值为 0(755 金币除外)或属 746..754`);
    }
    if (!Number.isInteger(q.reward.count) || q.reward.count <= 0) out.push(`${q.id} 谢礼件数 ${q.reward.count} 不是正整数`);
    if (q.need === undefined) continue;
    if (ITEM_BY_ID.get(q.need.itemId) !== undefined && !gatherableOf(q.need.itemId).ok) {
      out.push(`${q.id} 的需求物 ${q.need.itemId} 不是天然采集物`);
    }
    if ((stock().get(q.need.itemId) ?? 0) < q.need.count * 3) {
      out.push(`${q.id} 的需求物 ${q.need.itemId} 世界存量 ${stock().get(q.need.itemId) ?? 0} < ${q.need.count}×3`);
    }
    if (q.need.itemId === 117 && !(q.kind === 'show' && q.need.count === 1)) out.push(`${q.id} 用 117 只许 show 且 1 件`);
  }
  return out;
}

/** 370-3:id 唯一、不撞旧差事、拼法与章一致、命名族齐全、标题唯一。 */
function suffixOk(chapter: string, s: string): boolean {
  if (chapter === 'finale') return /^finale[1-4]$/.test(s);
  if (chapter === 'link') return /^(mail[1-4]|paint[1-3])$/.test(s);
  if (chapter === 'town') return /^(main[1-3]|post[12])$/.test(s);
  return /^(main[1-3]|[a-z]{3,8})$/.test(s);
}
function badIds(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const titles = new Set<string>();
  for (const q of t) {
    if (seen.has(q.id)) out.push(`id 重复:${q.id}`);
    seen.add(q.id);
    if (LEGACY.has(q.id)) out.push(`id 撞旧差事:${q.id}`);
    if (q.id.length > 64) out.push(`id 超长:${q.id}`);
    const m = /^quest_([a-z]+)_([a-z0-9_]+)$/.exec(q.id);
    if (m === null || m[1] !== q.chapter) out.push(`id 与 chapter 不一致:${q.id} / ${q.chapter}`);
    else if (!suffixOk(q.chapter, m[2]!)) out.push(`命名不合族:${q.id}`);
    if (q.title.trim() === '' || titles.has(q.title)) out.push(`标题为空或重复:${q.id}「${q.title}」`);
    titles.add(q.title);
  }
  const need = [
    ...['town', ...EIGHT].flatMap((c) => [1, 2, 3].map((i) => `quest_${c}_main${i}`)),
    'quest_town_post1', 'quest_town_post2',
    ...[1, 2, 3, 4].map((i) => `quest_finale_finale${i}`),
    ...[1, 2, 3, 4].map((i) => `quest_link_mail${i}`),
    ...[1, 2, 3].map((i) => `quest_link_paint${i}`),
  ];
  for (const id of need) if (!seen.has(id)) out.push(`缺固定命名的差事:${id}`);
  return out;
}

/** 370-4:发布者与收话人在并集名册;镇长只收信;kind 与 need / to 一致。 */
function badRoster(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  for (const q of t) {
    if (!ROSTER_IDS.has(q.giver)) out.push(`${q.id} 发布者 ${q.giver} 不在并集名册`);
    if (!ROSTER_IDS.has(q.to)) out.push(`${q.id} 收话人 ${q.to} 不在并集名册`);
    if (q.giver === MAYOR) out.push(`${q.id} 镇长不发差事(只做收信人)`);
    if (q.kind === 'relay' ? q.to === q.giver : q.to !== q.giver) out.push(`${q.id} 的 kind=${q.kind} 与 to 不符`);
    const needs = q.kind === 'deliver' || q.kind === 'show';
    if (needs !== (q.need !== undefined)) out.push(`${q.id} 的 kind=${q.kind} 与 need 有无不符`);
  }
  return out;
}

/** 370-5:台词机械口径 + 不剧透 + 道谢句带下一站线索。 */
const SPOILERS: readonly { re: RegExp; chapters: readonly string[]; why: string }[] = [
  { re: /第九声|九声|庆典|第一道光|凑齐/, chapters: ['finale'], why: '终章才能说' },
  { re: /神殿/, chapters: ['skysea', 'ruins', 'finale'], why: '遗迹章之前只许云海章指路' },
  { re: /灯塔/, chapters: ['oasis', 'skysea', 'finale', 'link'], why: '灯塔岛在绿洲章才第一次出场' },
];
const DIR_RE = new RegExp([
  '东边', '西边', '南边', '北边', '东面', '西面', '南面', '北面', '东街', '西街', '南街', '北街',
  '往东', '往西', '往南', '往北', '向东', '向西', '向南', '向北', '朝东', '朝西', '朝南', '朝北', '山顶', '山脚', '山上', '河边', '湖边', '池边', '岛上', '镇上', '镇外', '镇口', '洞口', '洞里',
  '矿道', '坝上', '沙丘', '云顶', '竹林', '林子', '田边', '摊子', '街角', '屋顶', '台地', '码头', '门口', '桥头', '汤屋',
  '灯塔', '神殿', '集市', '草甸', '河谷', '绯樱', '溶洞', '绿洲', '云海', '遗迹', '蛋糕山', '甜点', '闸口', '羊圈', '祭坛',
].join('|'));
function badLines(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  const allLines = new Set<string>();
  for (const q of t) {
    if (!Array.isArray(q.lines) || q.lines.length !== 3) { out.push(`${q.id} 台词不是恰三句`); continue; }
    if (new Set(q.lines).size !== 3) out.push(`${q.id} 三句不互异`);
    q.lines.forEach((l, i) => {
      if (typeof l !== 'string' || l.trim() !== l || l === '' || l.length < 14 || l.length > 80) out.push(`${q.id}[${i}] 长度不在 14~80 或首尾有空白`);
      if (typeof l !== 'string') return;
      if (allLines.has(l)) out.push(`${q.id}[${i}] 与别处台词逐字相同`);
      allLines.add(l);
      if (/[，！？]/.test(l)) out.push(`${q.id}[${i}] 用了全角逗号 / 叹号 / 问号(本仓台词写 ASCII , ! ?)`);
      if ((l.match(/!/g) ?? []).length > 1) out.push(`${q.id}[${i}] 叹号多于一个(笑点靠具体)`);
    });
    const all = q.lines.join('');
    if (/差事|任务/.test(all)) out.push(`${q.id} 台词指代「差事 / 任务」`);
    if (/[杀死血]/.test(all)) out.push(`${q.id} 台词写了「杀 / 死 / 血」`);
    if (/八音|时间祭坛/.test(all)) out.push(`${q.id} 台词写了「八音」或「时间祭坛」`);
    for (const s of SPOILERS) if (s.re.test(all) && !s.chapters.includes(q.chapter)) out.push(`${q.id}(${q.chapter})台词越界:${s.re} ${s.why}`);
    const third = q.lines[2] ?? '';
    /* 道谢句在收话人(deliver / show / report 即发布者)嘴里说;relay 的发布者也不该是线索,所以两人都排除。 */
    const skip = new Set([SHORT.get(q.to), SHORT.get(q.giver)]);
    const named = [...SHORT.values()].some((n) => !skip.has(n) && third.includes(n));
    if (!named || !DIR_RE.test(third)) out.push(`${q.id} 第三句没有「居民名 + 方位词」的下一站线索`);
  }
  return out;
}

/** 370-6:requires 无环;按真出牌函数从零推演,表里每条(含八章 *_main3 与终章)都走得完。 */
function reqIds(r: StoryQuest['requires'][number]): readonly string[] {
  return typeof r === 'string' ? [r] : GATE_IDS[r.gate] ?? [];
}
function badGraph(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  const byId = new Map(t.map((q) => [q.id, q] as const));
  const color = new Map<string, number>();
  const visit = (id: string, path: string[]): void => {
    const c = color.get(id) ?? 0;
    if (c === 2) return;
    if (c === 1) { out.push(`requires 成环:${[...path, id].join(' → ')}`); return; }
    color.set(id, 1);
    for (const r of byId.get(id)?.requires ?? []) for (const n of reqIds(r)) if (byId.has(n)) visit(n, [...path, id]);
    color.set(id, 2);
  };
  for (const q of t) visit(q.id, []);
  return out;
}
function badReach(t: readonly StoryQuest[]): string[] {
  const ledger: Record<string, StoryQuestStatus> = {};
  for (let round = 0; round < 400; round += 1) {
    let moved = false;
    for (const n of ROSTER) {
      const v = currentQuestOf(n, ledger, t);
      if (v !== null) { ledger[v.id] = 'completed'; moved = true; }
    }
    if (!moved) break;
  }
  const out = t.filter((q) => ledger[q.id] !== 'completed').map((q) => `${q.id} 从零推演走不到(前置或出牌顺序卡死)`);
  for (const id of LEGACY) if (ledger[id] !== 'completed') out.push(`旧差事 ${id} 被新差事挡住了`);
  return out;
}

/** 370-7:三道门引用的差事全在表里、门函数在恰当的完成集合上开、每章前置链通到该章该有的门。 */
function done(ids: readonly string[]): Record<string, StoryQuestStatus> {
  return Object.fromEntries(ids.map((id) => [id, 'completed' as const]));
}
function gatesReached(q: StoryQuest, byId: ReadonlyMap<string, StoryQuest>, seen: Set<string> = new Set()): Set<StoryGate> {
  const out = new Set<StoryGate>();
  if (seen.has(q.id)) return out;
  seen.add(q.id);
  for (const r of q.requires) {
    if (typeof r !== 'string') out.add(r.gate);
    for (const n of reqIds(r)) {
      const nq = byId.get(n);
      if (nq !== undefined) for (const g of gatesReached(nq, byId, seen)) out.add(g);
    }
  }
  return out;
}
function badGates(t: readonly StoryQuest[]): string[] {
  const out: string[] = [];
  const byId = new Map(t.map((q) => [q.id, q] as const));
  for (const g of GATES) for (const id of GATE_IDS[g]) if (!byId.has(id)) out.push(`门 ${g} 引用的 ${id} 不在表里`);
  const inTable = (ids: readonly string[]): string[] => ids.filter((id) => byId.has(id));
  if (storyGateOpen('A', {}) || storyGateOpen('B', {}) || storyGateOpen('C', {})) out.push('空账本上有门开了');
  if (!storyGateOpen('A', done(inTable(GATE_IDS.A))) || inTable(GATE_IDS.A).length !== 1) out.push('门 A 在 town_main3 完成后没开');
  if (!storyGateOpen('B', done(inTable(GATE_IDS.B))) || inTable(GATE_IDS.B).length !== 1) out.push('门 B 在 cavern_main3 完成后没开');
  if (storyGateOpen('B', done(GATE_IDS.A))) out.push('只完成门 A 的差事,门 B 开了');
  if (storyGateOpen('A', { quest_town_main3: 'accepted' })) out.push('门 A 在差事只是 accepted 时开了');
  const eightDone = inTable(GATE_IDS.C);
  if (!storyGateOpen('C', done(eightDone)) || eightDone.length !== 8) out.push(`门 C 在八章 main3 完成后没开(表里找到 ${eightDone.length} 条)`);
  for (let i = 0; i < 8; i += 1) {
    if (storyGateOpen('C', done(GATE_IDS.C.filter((_, j) => j !== i)))) out.push(`门 C 少了 ${GATE_IDS.C[i]} 也开了`);
  }
  for (const q of t) {
    const g = gatesReached(q, byId);
    const want: StoryGate[] = [];
    if (['meadow', 'valley', 'sakura', 'cavern', 'oasis', 'dessert', 'skysea'].includes(q.chapter)) want.push('A');
    if (q.chapter === 'ruins') want.push('A', 'B');
    if (q.chapter === 'finale') want.push('C');
    if (q.id.startsWith('quest_link_paint')) want.push('A');
    for (const w of want) if (!g.has(w)) out.push(`${q.id} 的前置链没通到门 ${w}`);
    if ((q.chapter === 'town' || q.id.startsWith('quest_link_mail')) && g.size > 0) out.push(`${q.id} 不该受门约束`);
  }
  return out;
}

/** 370-10:每位新居民至少发一条差事(发布条数由 370-8 的字面量钉死)。 */
function badCoverage(t: readonly StoryQuest[]): string[] {
  return NEW_IDS.filter((id) => !t.some((q) => q.giver === id)).map((id) => `新居民 ${id} 一条差事都没发`);
}

/**
 * 370-12:逐条对照设计稿 §2 / §3 的表。期望值是本文件里的字面量(出处 `docs/CONTENT-PLAN.md` §2.1~§2.10、§3.1),不从数据取;
 * 一行 = `id | 发布者>收话人 | kind | 需求物x件数 | 谢礼x件数 | 前置`,前置里 `gate:A` 是门、其余是差事 id。
 * 行序就是表序:同一发布者名下同级差事按表序出牌,所以顺序也钉。
 * 其余判据只查「自洽」(引用存在、kind 与字段相容、门能开),换一位合法居民、改一个件数、少一条前置它们都看不出,这里才咬得住。
 */
const SPEC: readonly string[] = [
  'quest_town_main1 | npc_painter>npc_painter | show | 121x3 | 755x15 | -',
  'quest_town_main2 | npc_watchman>npc_mayor | relay | - | 755x15 | -',
  'quest_town_main3 | npc_painter>npc_painter | report | - | 164x2 | quest_town_main1,quest_town_main2,quest_first_pick',
  'quest_town_post1 | npc_postman>npc_cook | relay | - | 160x3 | -',
  'quest_town_post2 | npc_postman>npc_merchant | relay | - | 151x2 | quest_town_post1',
  'quest_meadow_main1 | npc_shepherd>npc_shepherd | deliver | 118x6 | 151x2 | gate:A',
  'quest_meadow_main2 | npc_shepherd>npc_meadow_keeper | relay | - | 164x1 | quest_meadow_main1',
  'quest_meadow_main3 | npc_meadow_keeper>npc_meadow_keeper | report | - | 162x1 | quest_meadow_main2',
  'quest_meadow_snack | npc_meadow_keeper>npc_meadow_keeper | deliver | 121x8 | 164x1 | gate:A',
  'quest_meadow_fire | npc_meadow_keeper>npc_meadow_keeper | deliver | 101x10 | 151x2 | gate:A',
  'quest_meadow_fence | npc_shepherd>npc_shepherd | deliver | 106x8 | 160x2 | gate:A',
  'quest_meadow_awake | npc_meadow_keeper>npc_mayor | relay | - | 163x1 | gate:A',
  'quest_valley_main1 | npc_sluice>npc_sluice | deliver | 101x8 | 151x2 | gate:A',
  'quest_valley_main2 | npc_sluice>npc_fisher | relay | - | 160x2 | quest_valley_main1',
  'quest_valley_main3 | npc_sluice>npc_sluice | report | - | 162x1 | quest_valley_main2',
  'quest_valley_peach | npc_fisher>npc_fisher | deliver | 122x6 | 164x2 | gate:A',
  'quest_valley_cake | npc_farmer>npc_farmer | deliver | 123x10 | 163x1 | gate:A',
  'quest_valley_pots | npc_farmer>npc_farmer | deliver | 107x6 | 160x3 | gate:A',
  'quest_sakura_main1 | npc_flutist>npc_flutist | show | 103x4 | 152x2 | gate:A',
  'quest_sakura_main2 | npc_flutist>npc_fox_cub | relay | - | 160x2 | quest_sakura_main1',
  'quest_sakura_main3 | npc_fox_cub>npc_fox_cub | report | - | 164x2 | quest_sakura_main2',
  'quest_sakura_soak | npc_innkeeper>npc_innkeeper | deliver | 109x6 | 162x1 | gate:A',
  'quest_sakura_flute | npc_flutist>npc_flutist | deliver | 103x8 | 160x2 | gate:A',
  'quest_sakura_tail | npc_fox_cub>npc_fox_cub | deliver | 118x6 | 164x1 | gate:A',
  'quest_cavern_main1 | npc_lamplighter>npc_lamplighter | deliver | 104x6 | 155x1 | gate:A',
  'quest_cavern_main2 | npc_mushroom_girl>npc_mushroom_girl | show | 124x3 | 162x1 | quest_cavern_main1',
  'quest_cavern_main3 | npc_mushroom_girl>npc_geologist | relay | - | 157x1 | quest_cavern_main2',
  'quest_cavern_wick | npc_lamplighter>npc_lamplighter | deliver | 116x2 | 155x1 | gate:A',
  'quest_cavern_bounce | npc_geologist>npc_geologist | deliver | 124x6 | 162x1 | gate:A',
  'quest_cavern_ore | npc_miner>npc_miner | deliver | 112x8 | 155x2 | gate:A',
  'quest_oasis_main1 | npc_hourglass>npc_hourglass | deliver | 108x8 | 154x1 | gate:A',
  'quest_oasis_main2 | npc_hourglass>npc_caravan | relay | - | 160x2 | quest_oasis_main1',
  'quest_oasis_main3 | npc_hourglass>npc_hourglass | report | - | 164x2 | quest_oasis_main2',
  'quest_oasis_pepper | npc_caravan>npc_caravan | deliver | 126x6 | 163x1 | gate:A',
  'quest_oasis_banana | npc_tamer>npc_tamer | deliver | 125x5 | 164x2 | gate:A',
  'quest_oasis_beacon | npc_tamer>npc_lighthouse | relay | - | 161x1 | gate:A',
  'quest_dessert_main1 | npc_cocoa>npc_cocoa | deliver | 105x8 | 164x1 | gate:A',
  'quest_dessert_main2 | npc_gingerling>npc_gingerling | show | 121x4 | 162x1 | quest_dessert_main1',
  'quest_dessert_main3 | npc_gingerling>npc_gingerling | report | - | 162x2 | quest_dessert_main2',
  'quest_dessert_jelly | npc_baker>npc_baker | deliver | 124x6 | 164x2 | gate:A',
  'quest_dessert_runaway | npc_gingerling>npc_baker | relay | - | 163x1 | gate:A',
  'quest_dessert_taste | npc_cocoa>npc_baker | relay | - | 164x1 | gate:A',
  'quest_skysea_main1 | npc_starpolisher>npc_starpolisher | deliver | 119x8 | 161x1 | gate:A',
  'quest_skysea_main2 | npc_starpolisher>npc_captain | relay | - | 160x2 | quest_skysea_main1',
  'quest_skysea_main3 | npc_starpolisher>npc_starpolisher | report | - | 162x2 | quest_skysea_main2',
  'quest_skysea_mint | npc_captain>npc_captain | deliver | 129x6 | 164x2 | gate:A',
  'quest_skysea_rope | npc_captain>npc_captain | deliver | 118x8 | 160x2 | gate:A',
  'quest_skysea_star | npc_starpolisher>npc_starpolisher | show | 117x1 | 162x1 | gate:A',
  'quest_ruins_main1 | npc_tick>npc_tick | deliver | 112x6 | 155x1 | gate:B',
  'quest_ruins_main2 | npc_tick>npc_ruins_guard | relay | - | 160x2 | quest_ruins_main1',
  'quest_ruins_main3 | npc_tick>npc_tick | report | - | 157x1 | quest_ruins_main2',
  'quest_ruins_wall | npc_ruins_guard>npc_ruins_guard | deliver | 106x8 | 151x2 | gate:B',
  'quest_ruins_door | npc_scholar>npc_tick | relay | - | 155x1 | gate:B',
  'quest_ruins_cog | npc_tick>npc_tick | deliver | 118x8 | 160x2 | gate:B',
  'quest_finale_finale1 | npc_postman>npc_mayor | relay | - | 164x2 | gate:C',
  'quest_finale_finale2 | npc_watchman>npc_tick | relay | - | 151x2 | quest_finale_finale1',
  'quest_finale_finale3 | npc_tick>npc_tick | report | - | 613x1 | quest_finale_finale2',
  'quest_finale_finale4 | npc_lighthouse>npc_lighthouse | report | - | 162x2 | quest_finale_finale3',
  'quest_link_mail1 | npc_postman>npc_farmer | relay | - | 163x1 | quest_town_post2',
  'quest_link_mail2 | npc_farmer>npc_innkeeper | relay | - | 152x2 | quest_link_mail1',
  'quest_link_mail3 | npc_innkeeper>npc_caravan | relay | - | 154x1 | quest_link_mail2',
  'quest_link_mail4 | npc_caravan>npc_postman | relay | - | 161x2 | quest_link_mail3',
  'quest_link_paint1 | npc_painter>npc_painter | show | 123x2 | 163x1 | quest_valley_main3',
  'quest_link_paint2 | npc_painter>npc_painter | show | 102x2 | 152x2 | quest_sakura_main3,quest_link_paint1',
  'quest_link_paint3 | npc_painter>npc_painter | show | 119x2 | 161x2 | quest_skysea_main3,quest_link_paint2',
];
function rowOf(q: StoryQuest): string {
  const need = q.need === undefined ? '-' : `${q.need.itemId}x${q.need.count}`;
  const req = q.requires.length === 0 ? '-' : q.requires.map((r) => (typeof r === 'string' ? r : `gate:${r.gate}`)).join(',');
  return [q.id, `${q.giver}>${q.to}`, q.kind, need, `${q.reward.itemId}x${q.reward.count}`, req].join(' | ');
}
function badSpec(t: readonly StoryQuest[]): string[] {
  const got = t.map(rowOf);
  const out: string[] = [];
  for (const r of SPEC) if (!got.includes(r)) out.push(`数据里没有这一行:${r}`);
  for (const r of got) if (!SPEC.includes(r)) out.push(`数据里多出或改动了这一行:${r}`);
  if (out.length === 0 && got.join('\n') !== SPEC.join('\n')) out.push('行都对,但表序与设计稿不同(同一发布者名下按表序出牌)');
  return out;
}

/** 370-9:数据文件是纯字面量:只有两条 `import type`、只有一个导出、没有任何运行时能力。 */
function badSource(src: string): string[] {
  const out: string[] = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const imports = code.split('\n').filter((l) => /^\s*import\b/.test(l));
  for (const l of imports) {
    if (!/^import type \{[^}]*\} from '\.\/(story_quests|defs)\.ts';\s*$/.test(l)) out.push(`不合规的 import:${l.trim()}`);
  }
  if (/\bimport\s*\(|\brequire\s*\(|import\.meta/.test(code)) out.push('出现动态 import / require / import.meta');
  if ((code.match(/^export\b/gm) ?? []).length !== 1) out.push('导出不是恰好一个');
  if (!/^export const STORY_QUESTS: readonly StoryQuest\[\] = \[/m.test(code)) out.push('缺 `export const STORY_QUESTS: readonly StoryQuest[] = [`');
  for (const re of [/\bDate\b/, /Math\./, /\bprocess\b/, /\bfetch\s*\(/, /readFileSync/, /setTimeout|setInterval/, /globalThis/, /=>/, /\bfunction\b/, /\bclass\b/, /\bnew\s/]) {
    if (re.test(code)) out.push(`出现运行时能力:${re}`);
  }
  return out;
}

function expectClean(label: string, v: readonly string[]): void {
  ok(v.length === 0, `${label}:违规 ${v.length} 处\n  ${v.slice(0, 8).join('\n  ')}`);
}
function patch(q: StoryQuest, p: Readonly<Record<string, unknown>>): StoryQuest {
  return { ...q, ...p } as StoryQuest;
}
function rep(t: readonly StoryQuest[], id: string, p: Readonly<Record<string, unknown>>): StoryQuest[] {
  return t.map((q) => (q.id === id ? patch(q, p) : q));
}
function line(t: readonly StoryQuest[], id: string, i: number, text: string): StoryQuest[] {
  const q = t.find((x) => x.id === id)!;
  const lines = [...q.lines] as string[];
  lines[i] = text;
  return rep(t, id, { lines });
}
function sourceText(): string {
  return readFileSync(new URL(DATA_PATH, import.meta.url), 'utf8');
}

/* ── 判据 ── */

test('FND370-0 名册是完整并集 35 位;数据在、是 65 条', () => {
  eq(ROSTER.length, 35, '19 + 16');
  eq(NEW_IDS.length, 16, '新居民 16 位');
  eq(table().length, 65, '新差事 65 条');
});

test('FND370-1 ★ 整表过 assertStoryQuests(完整并集名册)', () => {
  expectClean('assertStoryQuests', badAssert(table()));
});

test('FND370-2 ★ 物品 id 全在冻结表;谢礼有价值;需求物天然可采且存量 ≥ 件数×3', () => {
  eq(missingStoryItemIds(table()), [], 'missingStoryItemIds 为空');
  expectClean('物品口径', badItems(table()));
});

test('FND370-3 ★ id 全仓唯一、拼法与章一致、命名族齐全、标题唯一', () => {
  expectClean('id 与命名', badIds(table()));
  eq(LEGACY.size, 18, '旧差事 18 条(NPCS 默认名册的 quest 都在其中)');
});

test('FND370-4 ★ 发布者与收话人都在并集名册;镇长只收信;kind 与 need / to 一致', () => {
  expectClean('名册与 kind', badRoster(table()));
});

test('FND370-5 ★ 台词:恰三句互异、14~80 字、不写差事 / 任务 / 杀死血、不剧透、道谢句带下一站线索', () => {
  expectClean('台词', badLines(table()));
});

test('FND370-6 ★ requires 无环;从零推演全部 65 条(含八章 main3 与终章)都走得完,旧 18 条没被挡', () => {
  expectClean('环', badGraph(table()));
  expectClean('可达', badReach(table()));
});

test('FND370-7 ★ 三道门引用的差事全在表里,门在恰当的完成集合上开,前置链通到该章该有的门', () => {
  expectClean('门', badGates(table()));
});

test('FND370-8 ★ 条数:按 kind、按章、门的直接引用数、每位居民的发布数,都是字面量', () => {
  const t = table();
  const count = (f: (q: StoryQuest) => string): Record<string, number> => {
    const m: Record<string, number> = {};
    for (const q of t) m[f(q)] = (m[f(q)] ?? 0) + 1;
    return Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  eq(t.length, 65, '总数');
  eq(count((q) => q.kind), { deliver: 26, relay: 21, report: 10, show: 8 }, '按 kind');
  eq(count((q) => q.chapter), {
    cavern: 6, dessert: 6, finale: 4, link: 7, meadow: 7, oasis: 6, ruins: 6, sakura: 6, skysea: 6, town: 5, valley: 6,
  }, '按章');
  const direct = { A: 0, B: 0, C: 0 };
  for (const q of t) for (const r of q.requires) if (typeof r !== 'string') direct[r.gate] += 1;
  eq(direct, { A: 29, B: 4, C: 1 }, '三道门的直接引用数');
  eq(count((q) => q.giver), {
    npc_baker: 1, npc_caravan: 2, npc_cocoa: 2, npc_farmer: 3, npc_fisher: 1, npc_flutist: 3, npc_fox_cub: 2,
    npc_geologist: 1, npc_gingerling: 3, npc_hourglass: 3, npc_innkeeper: 2, npc_lamplighter: 2, npc_lighthouse: 1,
    npc_captain: 2, npc_meadow_keeper: 4, npc_miner: 1, npc_mushroom_girl: 2, npc_painter: 5, npc_postman: 4,
    npc_ruins_guard: 1, npc_scholar: 1, npc_shepherd: 3, npc_sluice: 3, npc_starpolisher: 4, npc_tamer: 2,
    npc_tick: 5, npc_watchman: 2,
  }, '每位发布者的条数');
  eq(t.filter((q) => q.to === MAYOR).map((q) => q.id).sort(),
    ['quest_finale_finale1', 'quest_meadow_awake', 'quest_town_main2'], '镇长收信的三条');
  eq(t.filter((q) => q.need !== undefined).length, 34, '带需求物的 deliver + show 共 34 条');
  eq(t.reduce((s, q) => s + q.lines.length, 0), 195, '台词共 195 句');
});

test('FND370-9 ★ 数据文件零运行时 import、零副作用(读源码文本)', () => {
  const src = sourceText();
  expectClean('源码', badSource(src));
  ok(!/story_npcs/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '代码里没有 story_npcs');
  ok(!src.includes('\r'), 'LF,没有 CR');
  ok(!src.startsWith('﻿'), '无 BOM');
});

test('FND370-10 ★ 16 位新居民每人至少发一条差事', () => {
  expectClean('覆盖', badCoverage(table()));
});

test('FND370-12 ★ 逐行对照设计稿 §2 / §3:发布者、收话人、kind、需求物、谢礼、前置、表序全部一致', () => {
  eq(SPEC.length, 65, '设计稿一共 65 行');
  expectClean('设计稿对照', badSpec(table()));
});

test('FND370-11 找茬函数自己有牙:喂从真数据改坏的夹具,必须报', () => {
  const t = table();
  const clean = (name: string, f: (x: readonly StoryQuest[]) => string[]): void => eq(f(t), [], `基线:${name} 在真数据上为空`);
  clean('badAssert', badAssert); clean('badItems', badItems); clean('badIds', badIds); clean('badRoster', badRoster);
  clean('badLines', badLines); clean('badGraph', badGraph); clean('badReach', badReach); clean('badGates', badGates);
  clean('badCoverage', badCoverage); clean('badSpec', badSpec);
  const cases: readonly [string, (x: readonly StoryQuest[]) => string[], readonly StoryQuest[]][] = [
    ['整条删掉 cavern_main3(门 B 引用落空)', badAssert, t.filter((q) => q.id !== 'quest_cavern_main3')],
    ['整条删掉 cavern_main3(门 B 引用落空)', badGates, t.filter((q) => q.id !== 'quest_cavern_main3')],
    ['整条删掉 skysea_main3(门 C 少一章)', badGates, t.filter((q) => q.id !== 'quest_skysea_main3')],
    ['发布者改成不存在的人', badRoster, rep(t, 'quest_meadow_fence', { giver: 'npc_nobody' })],
    ['镇长当发布者', badRoster, rep(t, 'quest_meadow_fence', { giver: MAYOR, to: MAYOR })],
    ['relay 的收话人 = 发布者', badRoster, rep(t, 'quest_town_main2', { to: 'npc_watchman' })],
    ['report 的收话人 ≠ 发布者', badRoster, rep(t, 'quest_town_main3', { to: 'npc_mayor' })],
    ['deliver 丢了 need', badRoster, rep(t, 'quest_meadow_fence', { need: undefined })],
    ['需求物改成不存在的 id', badItems, rep(t, 'quest_meadow_fence', { need: { itemId: 9999, count: 8 } })],
    ['谢礼改成价值 0 的 746', badItems, rep(t, 'quest_meadow_fence', { reward: { itemId: 746, count: 1 } })],
    ['需求物改成合成品 151(不是天然采集物)', badItems, rep(t, 'quest_meadow_fence', { need: { itemId: 151, count: 2 } })],
    ['需求件数大到世界存量不够(109 × 20)', badItems, rep(t, 'quest_sakura_soak', { need: { itemId: 109, count: 20 } })],
    ['117 拿去 deliver', badItems, rep(t, 'quest_meadow_fence', { need: { itemId: 117, count: 1 } })],
    ['id 重复', badIds, rep(t, 'quest_meadow_fence', { id: 'quest_meadow_snack' })],
    ['id 撞旧差事', badIds, rep(t, 'quest_meadow_fence', { id: 'quest_banana' })],
    ['id 与 chapter 不一致', badIds, rep(t, 'quest_meadow_fence', { chapter: 'valley' })],
    ['标题重复', badIds, rep(t, 'quest_meadow_fence', { title: t.find((q) => q.id === 'quest_meadow_snack')!.title })],
    ['台词写了「任务」', badLines, line(t, 'quest_meadow_fence', 0, '羊圈塌了一角,这个任务你接不接,我先去数羊了。')],
    ['台词太短', badLines, line(t, 'quest_meadow_fence', 1, '快去。')],
    ['台词写了「死」', badLines, line(t, 'quest_meadow_fence', 1, '羊圈再不补,羊要笑死了,你看它们的样子。')],
    ['序章前的章节剧透「庆典」', badLines, line(t, 'quest_meadow_fence', 1, '等补完这一圈,岛上就能办庆典了,我先留个位子。')],
    ['道谢句没有下一站线索', badLines, line(t, 'quest_meadow_fence', 2, '羊圈补得真结实,我得给每只羊都讲一遍这件事。')],
    ['两条差事的台词逐字相同', badLines, line(t, 'quest_meadow_fence', 0, t.find((q) => q.id === 'quest_meadow_snack')!.lines[0])],
    ['requires 成环', badGraph, rep(t, 'quest_town_main1', { requires: ['quest_town_main3'] })],
    ['requires 指向永远完不成的差事', badReach, rep(t, 'quest_valley_peach', { requires: ['quest_valley_nowhere'] })],
    ['章内前置绕回自己(main1 要等 main3,main3 又要等 main1)', badReach, rep(t, 'quest_meadow_main1', { requires: ['quest_meadow_main3'] })],
    ['遗迹章不再受门 B 约束', badGates, rep(t, 'quest_ruins_wall', { requires: [] })],
    ['终章第一步不再受门 C 约束', badGates, rep(t, 'quest_finale_finale1', { requires: [] })],
    ['海叔唯一的差事交给了鸽哨', badCoverage, rep(t, 'quest_finale_finale4', { giver: 'npc_postman', to: 'npc_postman' })],
  ];
  for (const [name, f, bad] of cases) ok(f(bad).length > 0, `坏夹具必须被报:${name}`);
  const src = sourceText();
  eq(badSource(src), [], '基线:真源码过 badSource');
  const srcCases: readonly [string, string][] = [
    ['多一条运行时 import', `import { ITEM_BY_ID } from '../../../shared/constants/items.ts';\n${src}`],
    ['多一条 import story_npcs 的类型', `import type { StoryRow } from './story_npcs.ts';\n${src}`],
    ['藏一个 Math.random', `${src}\nconst r = Math.random();`],
    ['藏一个箭头函数', `${src}\nconst f = (x: number) => x;`],
    ['多一个导出', `${src}\nexport const EXTRA = 1;`],
  ];
  for (const [name, bad] of srcCases) ok(badSource(bad).length > 0, `坏源码必须被报:${name}`);
});

report('WS-FND-370');
