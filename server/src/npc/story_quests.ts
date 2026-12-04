/**
 * 故事差事:类型与纯函数(L2 / WS-FND-350)。
 *
 * ## 为什么另开一个文件
 * `NpcDef.quest` 是 NPC 线格式里「一人一槽」的那一格(`NPC_WIRE_VERSION=1`,冻结层),
 * 而且 `needItemId` 必须是真物品(`defs.ts#missingItemIds` 自检)——「捎话」「汇报」这类无物品差事
 * 在里面没有合法的占位。所以新差事**不进** `NpcDef.quest`,放在一张**差事表**里;
 * 读口统一走 `questsOf`:`[旧 quest 归一成的视图, ...表内 giver 是他的差事]`。
 * 没有表内条目的居民,`questsOf` 只返回旧 quest,与改前行为一致。
 *
 * ## 约束
 * - 纯函数:差事表与名册都是**参数**(缺省空表),不读 `activeNpcs()` 一类的全局,
 *   没有时间、没有随机、零 IO。同输入同输出,入参从不被修改。
 * - 只依赖 `./defs.ts` 与冻结表 `shared/constants/items.ts`;不 import 数据文件
 *   (`STORY_QUESTS` 由调用方传入),不 import `dialogue.ts`(避免环)。
 * - 门只管「出牌」:`currentQuestOf` 在**出牌那一刻**判一次 `requires` / 门;
 *   已接受的差事不会因门条件变化被撤回。
 */

import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import type { NpcDef } from './defs.ts';

/**
 * 差事在某个玩家账本里的状态。与 `dialogue.ts` 的 `QuestStatus` 结构相同(不 import 它以免环),
 * WS-FND-350 在类型层钉住二者互相可赋值。
 */
export type StoryQuestStatus = 'available' | 'accepted' | 'completed';

/** 玩家的差事账本:差事 id → 状态,缺省即 `available`。 */
type Ledger = Readonly<Record<string, StoryQuestStatus>>;

export type StoryQuestKind = 'deliver' | 'show' | 'relay' | 'report';
export type StoryGate = 'A' | 'B' | 'C';

const STORY_CHAPTERS = [
  'town', 'meadow', 'valley', 'sakura', 'cavern', 'oasis', 'dessert', 'skysea', 'ruins', 'finale', 'link',
] as const;
export type StoryChapter = (typeof STORY_CHAPTERS)[number];

type Requirement = string | { readonly gate: StoryGate };

export interface StoryQuest {
  /** `quest_<chapter>_<后缀>`,长度 <= 64(账本键长上限)。 */
  readonly id: string;
  readonly title: string;
  readonly chapter: StoryChapter;
  readonly kind: StoryQuestKind;
  /** 接差事的人。 */
  readonly giver: string;
  /** 交差的人:deliver / show / report 恒等于 giver,relay 是收话人(必须不同于 giver)。 */
  readonly to: string;
  /** 仅 deliver / show:需求物。 */
  readonly need?: { readonly itemId: number; readonly count: number };
  readonly reward: { readonly itemId: number; readonly count: number };
  /** 差事 id(须为 completed)或门;全部满足才能出牌。 */
  readonly requires: readonly Requirement[];
  /** 开价 / 催办 / 道谢。 */
  readonly lines: readonly [string, string, string];
}

/** 读口统一视图:旧 `NpcQuest` 归一成 kind='deliver'、giver=to=npc.id,lines 取该居民既有三句。 */
export interface QuestView {
  readonly id: string;
  readonly title: string;
  readonly kind: StoryQuestKind;
  readonly giver: string;
  readonly to: string;
  /** 交差时要扣的东西:仅 deliver 非空。 */
  readonly consume: { readonly itemId: number; readonly count: number } | null;
  /** 需求物:deliver / show 非空(show 只出示不扣)。 */
  readonly need: { readonly itemId: number; readonly count: number } | null;
  readonly reward: { readonly itemId: number; readonly count: number };
  readonly lines: readonly [string, string, string];
}

/**
 * 三道门各自要求「已完成」的差事 id。「参拜」= 章末差事 `*_main3` 完成,
 * 不另立「到过祭坛」「打过 Boss」之类的第二套口径(系统里没有一份可读的 Boss 击败账)。
 */
const GATE_QUESTS: Readonly<Record<StoryGate, readonly string[]>> = {
  A: ['quest_town_main3'],
  B: ['quest_cavern_main3'],
  C: ['meadow', 'valley', 'sakura', 'cavern', 'oasis', 'dessert', 'skysea', 'ruins'].map((c) => `quest_${c}_main3`),
};

/** 与 `dialogue.ts#lineFor` 的空台词兜底同文:不让 UI 显示空白。 */
const NO_LINE = '(无话可说。)';

function statusOf(quests: Ledger, id: string): StoryQuestStatus {
  return quests[id] ?? 'available';
}

/** 旧 `NpcDef.quest` 的归一视图;没有旧差事 ⇒ null。台词沿用 `lineFor` 的回绕口径。 */
function legacyViewOf(npc: NpcDef): QuestView | null {
  const q = npc.quest;
  if (q === undefined) return null;
  const line = (i: number): string => (npc.lines.length === 0 ? NO_LINE : npc.lines[i % npc.lines.length]!);
  return {
    id: q.id, title: q.title, kind: 'deliver', giver: npc.id, to: npc.id,
    consume: { itemId: q.needItemId, count: q.needCount },
    need: { itemId: q.needItemId, count: q.needCount },
    reward: { itemId: q.rewardItemId, count: q.rewardCount },
    lines: [line(0), line(1), line(2)],
  };
}

function viewOf(q: StoryQuest): QuestView {
  const wantsItem = q.kind === 'deliver' || q.kind === 'show';
  const need = wantsItem && q.need !== undefined ? { itemId: q.need.itemId, count: q.need.count } : null;
  return {
    id: q.id, title: q.title, kind: q.kind, giver: q.giver, to: q.to,
    consume: q.kind === 'deliver' ? need : null,
    need,
    reward: { itemId: q.reward.itemId, count: q.reward.count },
    lines: [q.lines[0], q.lines[1], q.lines[2]],
  };
}

/** 出牌排序键:主线(`main1..3` / `finale1..4`)→ 链(`link`)→ 其余支线;旧 quest 恒为 0、在这之前。 */
function rankOf(q: StoryQuest): 1 | 2 | 3 {
  const suffix = q.id.slice(`quest_${q.chapter}_`.length);
  if (/^(main[1-3]|finale[1-4])$/.test(suffix)) return 1;
  return q.chapter === 'link' ? 2 : 3;
}

/**
 * 某居民名下的全部差事视图:旧 quest(若有)恒在第一位,其后是表内 `giver` 为他的差事,保持表序。
 * 收话人不因 relay 多出一条(relay 属于发布者名下)。
 */
export function questsOf(npc: NpcDef, table: readonly StoryQuest[] = []): readonly QuestView[] {
  const legacy = legacyViewOf(npc);
  const own = table.filter((q) => q.giver === npc.id).map(viewOf);
  return legacy === null ? own : [legacy, ...own];
}

/** 一条 requires 全部满足:差事 id 须 completed,门须开。 */
function requiresMet(requires: readonly Requirement[], quests: Ledger): boolean {
  return requires.every((r) => (typeof r === 'string' ? statusOf(quests, r) === 'completed' : storyGateOpen(r.gate, quests)));
}

/**
 * 三道门是否已开(只读账本,不读主线内存账)。门开的条件是它对应的差事**全部** completed,
 * 只完成一部分、或只是 accepted,都不算开。未知门 ⇒ false。
 */
export function storyGateOpen(gate: StoryGate, quests: Ledger): boolean {
  /* 用 hasOwn 而不是 `=== undefined`:`'constructor'` 一类原型链键会取到函数,`.every` 直接抛 TypeError。 */
  if (!Object.hasOwn(GATE_QUESTS, gate)) return false;
  return GATE_QUESTS[gate].every((id) => quests[id] === 'completed');
}

/**
 * 居民当前该出的差事。候选按 旧 quest → 主线 → 链 → 其余支线 排队,同级按表序;
 * 取第一件 `accepted` 者;没有就取第一件 `available` 且 requires / 门全满足者;都没有 ⇒ null(只说闲话)。
 * accepted 的差事不因 requires 事后不再满足而撤回。
 */
export function currentQuestOf(npc: NpcDef, quests: Ledger, table: readonly StoryQuest[] = []): QuestView | null {
  const legacy = legacyViewOf(npc);
  const stories = table
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => q.giver === npc.id)
    .sort((a, b) => rankOf(a.q) - rankOf(b.q) || a.i - b.i);
  const queue: { view: QuestView; requires: readonly Requirement[] }[] = [
    ...(legacy === null ? [] : [{ view: legacy, requires: [] }]),
    ...stories.map(({ q }) => ({ view: viewOf(q), requires: q.requires })),
  ];
  const accepted = queue.find((e) => statusOf(quests, e.view.id) === 'accepted');
  if (accepted !== undefined) return accepted.view;
  const open = queue.find((e) => statusOf(quests, e.view.id) === 'available' && requiresMet(e.requires, quests));
  return open === undefined ? null : open.view;
}

/**
 * 搭话时先查这个:账本里 `accepted`、且收话人 `to === npcId` 的 relay(多件时取表序第一件)。
 * 只在收话人处算「送达」:发布者自己那里、无关的人、没接 / 已完成的都不算。
 */
export function relayDueAt(npcId: string, quests: Ledger, table: readonly StoryQuest[] = []): QuestView | null {
  const hit = table.find((q) => q.kind === 'relay' && q.to === npcId && statusOf(quests, q.id) === 'accepted');
  return hit === undefined ? null : viewOf(hit);
}

/**
 * 差事表里「该进账本」的差事 id,供存档层的已知 id 集并入。
 * 只返回 `giver` 与 `to` **都在传入名册里**的差事:非主世界房间(默认 4 位名册)与名册尚未并集时,
 * 玩家永远走不到这些差事,它们的 id 也就不该被存档层当成「认得的差事」。
 * 名册由调用方传(房间传 `activeNpcs()`),这里不读全局。返回顺序 = 表序。
 */
export function storyQuestIds(npcs: readonly NpcDef[], table: readonly StoryQuest[] = []): readonly string[] {
  const present = new Set(npcs.map((n) => n.id));
  return table.filter((q) => present.has(q.giver) && present.has(q.to)).map((q) => q.id);
}

/**
 * 差事表自检(对应 `defs.ts#missingItemIds`):需求物与谢礼的物品 id 必须真在冻结表里,
 * 拼错一个数字 = 差事永远交不了 / 谢礼发不出,而那种缺陷不报错。返回不在表里的 id(含重复)。
 */
export function missingStoryItemIds(table: readonly StoryQuest[] = []): number[] {
  const out: number[] = [];
  for (const q of table) {
    const ids = q.need === undefined ? [q.reward.itemId] : [q.need.itemId, q.reward.itemId];
    for (const id of ids) if (!ITEM_BY_ID.has(id)) out.push(id);
  }
  return out;
}

/** 账本键长上限(`db/repo.ts` 的 `sanitizeQuestCodes` 按 `k.length > 64` 丢弃);db 不在本文件的依赖里,故在此重述。 */
const QUEST_ID_MAX_LENGTH = 64;

/**
 * 装配期自检:不合格直接抛错(与 `overworld_npcs.ts` 缺站位即抛同风格),
 * 因为坏数据的症状全是「某条差事永远出不了牌 / 存不进档」,而它们都不报错。
 * `npcs` 必须是**完整**基础名册(带旧差事的居民都在):旧 quest id 要参与「全仓唯一」与 `requires` 引用,
 * 传一份被裁剪的名册会让指向旧差事的 `requires` 误报不存在。
 *
 * 检查项:
 * - id 拼成 `quest_<chapter>_<后缀>`,chapter 在枚举内,后缀非空且只含 `[a-z0-9_]`,总长 <= 64;
 * - id 在表内唯一,也不与名册里任何旧 quest id 相撞;
 * - kind 与字段一致:deliver / show 必有正整数需求,relay / report 不带需求;
 *   deliver / show / report 的 `to` 就是 `giver`,relay 的收话人必须是另一个人;
 * - `requires` 里的差事 id 必须存在(表内或旧 quest)且不能指向自己;
 * - 门合法:门名必须是 A / B / C,差事不能依赖自己所属门的开启条件(死锁),
 *   且表里只要有人用到某道门,这道门所引用的差事 id 就必须都在表里。
 */
export function assertStoryQuests(npcs: readonly NpcDef[], table: readonly StoryQuest[] = []): void {
  const rosterIds = new Set<string>(npcs.map((n) => n.id));
  const legacyIds = new Set<string>();
  for (const n of npcs) if (n.quest !== undefined) legacyIds.add(n.quest.id);

  const tableIds = new Set<string>();
  for (const q of table) {
    if (!(STORY_CHAPTERS as readonly string[]).includes(q.chapter)) {
      throw new Error(`差事 ${q.id} 的 chapter「${q.chapter}」不在枚举里`);
    }
    const prefix = `quest_${q.chapter}_`;
    if (!q.id.startsWith(prefix) || !/^[a-z0-9_]+$/.test(q.id.slice(prefix.length))) {
      throw new Error(`差事 id「${q.id}」不是 ${prefix}<后缀> 的拼法(后缀须非空且只含 a-z 0-9 _)`);
    }
    if (q.id.length > QUEST_ID_MAX_LENGTH) {
      throw new Error(`差事 id「${q.id}」长 ${q.id.length},超过账本键长上限 ${QUEST_ID_MAX_LENGTH}`);
    }
    if (tableIds.has(q.id) || legacyIds.has(q.id)) throw new Error(`差事 id「${q.id}」重复(表内或与旧差事相撞)`);
    tableIds.add(q.id);

    const wantsItem = q.kind === 'deliver' || q.kind === 'show';
    if (wantsItem) {
      if (q.need === undefined || !Number.isInteger(q.need.count) || q.need.count <= 0) {
        throw new Error(`差事 ${q.id}(${q.kind})必须带 need 且 count 为正整数`);
      }
    } else if (q.need !== undefined) {
      throw new Error(`差事 ${q.id}(${q.kind})不许带 need`);
    }
    if (q.kind === 'relay' ? q.to === q.giver : q.to !== q.giver) {
      throw new Error(`差事 ${q.id}(${q.kind})的 to 与 giver 关系不对:relay 须是另一个人,其余须是本人`);
    }
    for (const who of [q.giver, q.to]) {
      if (!rosterIds.has(who)) throw new Error(`差事 ${q.id} 的居民「${who}」不在传入名册里`);
    }
  }

  const known = new Set<string>([...tableIds, ...legacyIds]);
  const usedGates = new Set<StoryGate>();
  for (const q of table) {
    for (const r of q.requires) {
      if (typeof r === 'string') {
        if (r === q.id) throw new Error(`差事 ${q.id} 的 requires 指向自己`);
        if (!known.has(r)) throw new Error(`差事 ${q.id} 的 requires「${r}」不存在`);
        continue;
      }
      if (!Object.hasOwn(GATE_QUESTS, r.gate)) throw new Error(`差事 ${q.id} 用了未知的门「${String(r.gate)}」`);
      if (GATE_QUESTS[r.gate].includes(q.id)) throw new Error(`差事 ${q.id} 依赖自己所属的门 ${r.gate}(死锁)`);
      usedGates.add(r.gate);
    }
  }
  for (const g of usedGates) {
    for (const id of GATE_QUESTS[g]) {
      if (!tableIds.has(id)) throw new Error(`门 ${g} 引用的差事「${id}」不在差事表里`);
    }
  }
}
