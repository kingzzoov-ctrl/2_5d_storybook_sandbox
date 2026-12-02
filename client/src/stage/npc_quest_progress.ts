/**
 * 居民固定差事的逐玩家进度(WS-FND-284,G19-⑨):下行帧解析 + 「头顶该亮叹号还是问号」。
 *
 * ## 为什么需要它
 * 线上 NPC 帧只告诉客户端「这位居民有差事」(`quest`),不收 userId、一帧对所有连接字节相同;
 * 玩家接过 / 交过之后居民的 `quest` 仍在帧里 ⇒ 头顶叹号恒亮(完成后、材料不够时都亮),还压住悬赏卷轴与锁。
 * 服务端于是另开一条逐玩家的小帧 `{t:'npcQuests', s:{居民id: 1|2, …}}`(`ws_server.ts#pushNpcQuests`),
 * 本文件是它的客户端半边:解帧、折三态。全是纯函数,node 下直接断言;摆到头顶是 `three/boot.ts` 的事,收帧是 `net/session.ts` 的事。
 *
 * ## 线上码(服务端 `ws_server.ts#NPC_QUEST_CODE` 写、这里读,两边各一份,漂移靠 `tests/WS-FND-284-*` 的键名 / 码值对拍抓)
 * ```text
 * 键不出现  = available(可接)    ⇒ 亮叹号
 * 1         = accepted(已接)     ⇒ 材料够亮问号,不够不亮
 * 2         = completed(已完成)  ⇒ 不亮
 * ```
 * 「材料够不够」服务端不发:客户端用 NPC 帧里本来就有的 `quest.needItemId / needCount` 对自己的背包明细比一次(与服务端交差的门槛 `have >= needCount` 同口径)。
 *
 * ## 帧未到 / 房间没有读口 ⇒ 保持现状(有静态差事就亮叹号)
 * `progress === null` 表示「还没收到过好帧」(刚连上、握手到第一帧之间 / 断开后 / 房间实现没有读口,例如测试桩)。
 * 默认世界与设计图世界的房间同样有读口(实测 `typeof npcQuestsOf === 'function'`),所以它们也会收到这条帧、叹号同样按进度亮灭。
 * 这时 `staticQuestOffer` 回到修前的行为:有 `quest` 就是可接。取舍与替代(改成「不亮」)的位置见 `staticQuestOffer` 的注释。
 *
 * 本文件不 import 任何别的目录,也不 import `stage/` 里别的文件:居民的形状用下面的最小结构类型,免得把 `shared/net/delta.ts` 拖进来。
 */

/** 服务端发来的进度码:已接。 */
export const NPC_QUEST_ACCEPTED = 1;
/** 服务端发来的进度码:已完成。 */
export const NPC_QUEST_COMPLETED = 2;

export type NpcQuestCode = typeof NPC_QUEST_ACCEPTED | typeof NPC_QUEST_COMPLETED;

/** 居民 id → 进度码;缺席 = 可接。用 `Map` 而不是对象:居民 id 是线上数据,`constructor` 之类的键不能撞到原型上。 */
export type NpcQuestProgress = ReadonlyMap<string, NpcQuestCode>;

/**
 * 解一帧 `{t:'npcQuests', s:{…}}`。形状全对才收;**任何一格码不是 1 / 2 整帧作废**(返回 `null`,由调用方留痕、旧进度保持原样):
 * 悄悄丢掉坏格 = 那位居民回到「可接」、叹号重新亮起来,而没有任何东西会红(与 `parseGroundFrame` 同纪律)。
 * `s` 里出现名册里没有的居民 id 照收(查表时用不到它,忽略即可);`t` 不是 `'npcQuests'`、`s` 不是对象(数组、`null`、标量)⇒ `null`。
 */
export function parseNpcQuestsFrame(raw: unknown): NpcQuestProgress | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const f = raw as { t?: unknown; s?: unknown };
  if (f.t !== 'npcQuests') return null;
  const s = f.s;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return null;
  const out = new Map<string, NpcQuestCode>();
  for (const [id, code] of Object.entries(s)) {
    if (code !== NPC_QUEST_ACCEPTED && code !== NPC_QUEST_COMPLETED) return null;
    out.set(id, code);
  }
  return out;
}

/** 折叠需要的居民字段(`NpcWireDef` 的子集;`quest` 缺席 = 没有固定差事,如镇长)。 */
export interface StaticQuestNpc {
  id: string;
  quest?: { needItemId: number; needCount: number };
}

/** 固定差事对头顶标识的两项事实:`canAccept` → 叹号,`canTurnIn` → 问号。 */
export interface StaticQuestOffer {
  readonly canAccept: boolean;
  readonly canTurnIn: boolean;
}

/** 三个共用的结果对象:逐帧逐居民调用,不分配。 */
const OFFER_ACCEPT: StaticQuestOffer = Object.freeze({ canAccept: true, canTurnIn: false });
const OFFER_TURN_IN: StaticQuestOffer = Object.freeze({ canAccept: false, canTurnIn: true });
const OFFER_NONE: StaticQuestOffer = Object.freeze({ canAccept: false, canTurnIn: false });

/**
 * 这位居民的固定差事,对**这个玩家**头顶标识的贡献。
 *
 * | 进度 \ 条件           | 材料够(have ≥ needCount) | 材料不够 |
 * | :-------------------- | :------------------------ | :------- |
 * | 没有固定差事          | 不亮                      | 不亮     |
 * | 可接(帧里没有这位)  | 叹号                      | 叹号     |
 * | 已接                  | 问号                      | 不亮     |
 * | 已完成                | 不亮                      | 不亮     |
 *
 * `progress === null`(帧未到 / 房间没有读口)⇒ 有差事就按「可接」(= 修前的行为,零回归)。
 * 想改成「帧未到时不亮」:把下面 `progress === null` 那一行的返回值换成 `OFFER_NONE`,并改 `tests/WS-FND-284-*` 里「帧未到」那一格的期望。
 * `have` 是背包明细里某物品的件数(主程序传 `haveDetail` 的读口);只在「已接」时才被调用。
 */
export function staticQuestOffer(
  progress: NpcQuestProgress | null, npc: StaticQuestNpc, have: (itemId: number) => number,
): StaticQuestOffer {
  const q = npc.quest;
  if (q === undefined) return OFFER_NONE;
  if (progress === null) return OFFER_ACCEPT;
  const code = progress.get(npc.id);
  if (code === undefined) return OFFER_ACCEPT;
  if (code === NPC_QUEST_COMPLETED) return OFFER_NONE;
  return have(q.needItemId) >= q.needCount ? OFFER_TURN_IN : OFFER_NONE;
}
