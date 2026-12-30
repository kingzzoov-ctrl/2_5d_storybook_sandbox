/**
 * `NPC_TALK` —— **与 NPC 说话**(★ WS-FND-188)。
 *
 * ## 修前是什么样(本动作要修的那一件事)
 * ```text
 * server/src/npc/defs.ts     有 4 个 NPC(镇长 / 农夫 / 矿工 / 遗迹守卫)
 * server/src/npc/dialogue.ts 有纯函数 talk()/acceptQuest()/progressOf()
 * server/src/npc/defs.ts     有 npcAt(x, y, radius) 空间查询
 * 客户端                     零进口、零立牌、零按键 ⇒ 玩家**看不见也点不到任何人**
 * ```
 * ⇒ 「找谁接任务」这件事在世界上**没有承载体**,而**没有任何东西会红**:
 *   连接是 live、快照照常到、`NPCS` 的判据(`WS-FND-186`)全绿。
 * 本文件是那条缺失通道的**服务端半边**:玩家按 T ⇒ 一条 `NPC_TALK` 动作 ⇒ 台词
 * 经动作回执(`effect.line`)回到客户端 HUD。
 *
 * ## 为什么是动作而不是新报文
 * 说话是**玩家意图**(与采集/开箱同类)⇒ 必须走同一条路由,白拿四件事:
 * 权限位(`baseline`,游客也能问路)/ 单帧动作预算 / 幂等与反作弊 / 回执出口。
 * 另开一条报文等于把那四件事各写一遍 —— 本仓 1 号病根(两份实现迟早漂)。
 *
 * ## 判序(失败一律**零副作用**,与 `gather.ts` 同规)
 * ```text
 * 1 权限             ctx.authorize(动作表已登记 ⇒ baseline)
 * 2 载荷形状         npcId 必须是非空字符串(缺 / 非串 ⇒ INVALID,不猜默认值)
 * 3 权威位置         拿不到 ⇒ INVALID(不在世界里)
 * 4 半径 + 对账      用 npcAt(权威坐标) 求**最近的** NPC:
 *                      半径内没有人            ⇒ INVALID(走近一点)
 *                      最近的人 ≠ 报文里的 npcId ⇒ INVALID(你离另一个更近)
 * 5 库存读口         fail-closed:没有按件账 ⇒ NOT_IMPLEMENTED
 *                    (报价里的 `have` 只能来自真实账本;编一个 0 ⇒ 玩家看到
 *                     "你一件都没有",而那是**假数据**,比拒得更糟)
 * 6 talk()           纯函数,按**任务状态**选一句台词(available/accepted/completed)
 * ```
 * ⚠️ 第 4 步是**距离门**的本体:客户端也判了 2.5 格(为了给 HUD 那一行提示),
 *   但那条判定只影响"按哪个键",**不构成授权** —— 隔着半张地图伪造一条报文
 *   在这里必被拒(与 `gather` 不信客户端坐标同一条纪律)。
 *
 * ## 任务账本住哪(以及为什么现在是**进程内**的)
 * `dialogue.talk` 的入参是一个只读快照 `NpcPlayerState{inventory, quests}`:
 * ```text
 * inventory  取**按件权威账**(actions/item_source.ts 的 authoritativeStock)
 * quests     取本模块的进程内账本(键 = 房间 + 玩家)
 * ```
 * 账本按 `roomId` 分隔(与 `sleep.ts` 的 `SLEEPERS[roomId][playerId]` 同一手法):
 * 同一个 userId 在两个房间里各有一份,不会互相看见。
 * ⚠️ **未持久化**是**如实标注**的残留:进程重启后"已接的任务"回到 `available`。
 *   要落库必须扩展 `net/schema.ts` 的 RoomState 或 db 侧存档(那是另一条线的改动),
 *   本动作**不偷偷**用世界存档位承载它(那会让"任务状态"与"世界状态"混成一个字段)。
 *
 * ## 本动作**只说话**:不接任务、不发奖
 * `acceptQuest()`(领/交 + 发奖)是**写**路径,它需要幂等键 + 账本落库 + 奖励发放
 * 三件事一起改 ⇒ 不在本轮(判据里那条"talk 不发奖"的反向断言守着这一点:
 * 连续说 5 次话,账本与背包一个字节都不变)。
 */

import { activeNpcs, NPC_TALK_RADIUS, npcAt, npcById, type NpcDef, type NpcQuest } from '../../npc/defs.ts';
import {
  acceptQuest, itemCountOf, questStatusOf, talk,
  type NpcPlayerState, type QuestOutcome, type QuestReward, type QuestStatus,
} from '../../npc/dialogue.ts';
import { currentQuestOf, relayDueAt, storyGateOpen, storyQuestIds, type QuestView } from '../../npc/story_quests.ts';
import { storySpots, storyTable } from '../../npc/story_wiring.ts';
import {
  isWitnessableBoss, STORY_BOSS_WITNESS_KIND, witnessOfEvent,
  type StoryWitnessBusLike,
} from '../../npc/story_witness.ts';
import { checkInventory, createAcState, InventoryReject, ItemSourcePurpose, type InventoryOp } from '../anticheat.ts';
import { authoritativeStock, bindItemSource, missingItemReadPort, unbindItemSource } from './item_source.ts';
import type { ActionOutcome, CarryCapacityPort, WorldSaveHost } from '../room.ts';
import type { ActionContext, ActionHandler } from './types.ts';
import type { RoomState } from '../schema.ts';

type OrdinaryHotAdultTalkEnd = (roomId: string, npcId: string, x: number, y: number) => boolean | 'held-original-adult';
const ordinaryHotAdultTalkEnds = new WeakMap<WorldSaveHost, OrdinaryHotAdultTalkEnd>();

/** 仅由普通文件房权威装配提供；不能由搭话载荷或展示名册声明。 */
export function bindOrdinaryV1HotAdultTalkEnd(host: WorldSaveHost, read: OrdinaryHotAdultTalkEnd): void {
  ordinaryHotAdultTalkEnds.set(host, read);
}

/** 普通 Room 只为本次已证冷读失败的原席提供，不来自动作载荷。 */
export interface NpcRewardHoldPort {
  npcRewardHold(): 'cold-bag-read-error' | 'scope-changed';
}

/** Original ordinary main3 reward capacity read only. The handler supplies
 * its actual selected old story/ledger and stock, never a client quest id. */
export type NativeNpcMain3RewardRead=Readonly<{
  questId:string;npcId:string;rewardItemId:number;rewardCount:number;
  ledger:NpcPlayerState;stock:Readonly<Record<number,number>>;
  position:Readonly<{x:number;y:number;z?:number}>;
}>;
export interface NativeNpcMain3RewardOverflowPort {
  readExactNativeNpcMain3RewardOverflow(read:NativeNpcMain3RewardRead):boolean;
}

/**
 * 账本键 —— 房间 + 玩家。
 *
 * 为什么不只用 `actorId`:同一个 userId 可以同时在一个房间里"接了任务"、
 * 在另一个房间里"没接"(房间是独立的世界与进度域)。只用 actorId 会让两个房间
 * 共用一份任务账,而症状是"在 B 房能看到 A 房接过的任务"—— 不报错。
 */
export function npcTalkStateKeyOf(roomId: string, actorId: string): string {
  return `${roomId}\u0000${actorId}`;
}

/**
 * 进程内的任务账本(`键 → NpcPlayerState`)。
 *
 * 只存 `quests`(背包那半**永远**从权威账读,不在这里缓存):
 * 缓存背包 = 与 `RoomRuntime.itemCountOf` 竞争的第二份真值。
 */
const QUEST_LEDGER = new Map<string, NpcPlayerState>();

type OrdinaryNpcLedgerScope = Readonly<{
  roomId: string;
  host: WorldSaveHost;
  quests: Map<string, NpcPlayerState>;
  witness: Map<string, Set<string>>;
}>;
const ordinaryNpcLedgerScopes = new WeakMap<RoomState, OrdinaryNpcLedgerScope>();
const ordinaryLedgerStateByBossBus = new WeakMap<StoryWitnessBusLike, RoomState>();

/** One actual ordinary file-room state and its original bus; never a name alone. */
export function bindOrdinaryV1NpcLedgerScope(state: RoomState, host: WorldSaveHost, bus: StoryWitnessBusLike): void {
  if (ordinaryNpcLedgerScopes.has(state) || ordinaryLedgerStateByBossBus.has(bus)) return;
  ordinaryNpcLedgerScopes.set(state, {
    roomId: state.roomId, host, quests: new Map(), witness: new Map(),
  });
  ordinaryLedgerStateByBossBus.set(bus, state);
}

function ordinaryNpcLedgerFor(owner?: RoomState): OrdinaryNpcLedgerScope | undefined {
  return owner === undefined ? undefined : ordinaryNpcLedgerScopes.get(owner);
}

/** Same native ordinary file-room scope as #791, not a room name or client claim. */
export function hasOrdinaryV1NpcLedgerScope(owner: RoomState, host: WorldSaveHost): boolean {
  const scope = ordinaryNpcLedgerFor(owner);
  return scope !== undefined && scope.host === host && scope.roomId === owner.roomId;
}

function questsFor(owner?: RoomState): Map<string, NpcPlayerState> {
  return ordinaryNpcLedgerFor(owner)?.quests ?? QUEST_LEDGER;
}

/** 取一份**可给 `dialogue` 用**的只读快照(缺省 = 新玩家:空背包 + 空账本)。 */
export function npcTalkLedgerOf(roomId: string, actorId: string, owner?: RoomState): NpcPlayerState {
  return questsFor(owner).get(npcTalkStateKeyOf(roomId, actorId))
    ?? { inventory: {}, quests: {} };
}

/**
 * ★ WS-FND-284(G19-⑨):某玩家对「每位带固定差事的居民」的差事状态(`居民 id → QuestStatus`)。
 *
 * 只读:不写账本、不碰背包、不掷骰,所以可以放心在运输层的节拍里反复调。
 * 只回答账本那一半;「材料够不够」不在这里算 ——
 * 背包是权威账的事(见上面的 `QUEST_LEDGER` 注释:不在这里缓存背包),客户端已有同一份背包明细,
 * 拿 `accepted` + 自己的件数对 `needCount` 比一次就够,服务端不必为此在 200ms 门里重算背包。
 * 没有差事的居民(镇长)不出现在结果里;账本里没有这位的记录 = `available`(与 `npcTalk` 回执的 `questStatus` 同一口径)。
 * `npcs` 由调用方传(房间传 `activeNpcs()`):本文件不去读「当前名册」,免得和下行的 NPC 帧各取一份。
 */
export function npcQuestStatesOf(roomId: string, actorId: string, npcs: readonly NpcDef[],
  owner?: RoomState): Record<string, QuestStatus> {
  const quests = npcTalkLedgerOf(roomId, actorId, owner).quests;
  const out: Record<string, QuestStatus> = {};
  for (const n of npcs) {
    if (n.quest !== undefined) out[n.id] = quests[n.quest.id] ?? 'available';
  }
  return out;
}

/** 落账(只有"状态真的变了"才写;`talk` 本身不改状态,留给领奖那条路用)。 */
export function setNpcTalkLedger(roomId: string, actorId: string, state: NpcPlayerState, owner?: RoomState): void {
  questsFor(owner).set(npcTalkStateKeyOf(roomId, actorId), state);
}

/**
 * ★ L7「章末 Boss 见证」(只记账):进程内的见证账(`键 → 见证过的 Boss id 集`),键与 `QUEST_LEDGER` 同形(房间 + 玩家)。
 *
 * 为什么与差事账本分开放:`QUEST_LEDGER` 的值是 `dialogue` 的 `NpcPlayerState`(`inventory` + `quests`),装不下「见证」,
 * 硬塞会让 `npcTalkLedgerOf` 的回执形状变化;分开放则回执、头顶标记、出牌与改前逐位相同(没有任何读它的门,本文件没有开门的代码)。
 * 值只增不减(Boss 被打倒是已发生的事实),所以读回只做并集。
 */
const WITNESS_LEDGER = new Map<string, Set<string>>();

function witnessFor(owner?: RoomState): Map<string, Set<string>> {
  return ordinaryNpcLedgerFor(owner)?.witness ?? WITNESS_LEDGER;
}

/**
 * 记一次见证:`userId` 在 `roomId` 里亲眼见证了 `bossId` 被打倒。返回「是不是真的新增了一条」(重复 ⇒ false,不多记)。
 * 垃圾一律不入账也不建账:空 `roomId` / `actorId`、非字符串、内容表之外的 Boss id(含原型链键)。
 */
export function recordStoryWitness(roomId: string, actorId: string, bossId: string, owner?: RoomState): boolean {
  if (typeof roomId !== 'string' || roomId.length === 0) return false;
  if (typeof actorId !== 'string' || actorId.length === 0) return false;
  if (!isWitnessableBoss(bossId)) return false;
  const key = npcTalkStateKeyOf(roomId, actorId);
  const witness = witnessFor(owner);
  let seen = witness.get(key);
  if (seen === undefined) {
    seen = new Set<string>();
    witness.set(key, seen);
  }
  if (seen.has(bossId)) return false;
  seen.add(bossId);
  return true;
}

/** 某玩家见证过的 Boss id:升序去重的**副本**(改它不动账);没见证 / 没账 ⇒ 空数组。 */
export function storyWitnessOf(roomId: string, actorId: string, owner?: RoomState): string[] {
  const seen = witnessFor(owner).get(npcTalkStateKeyOf(roomId, actorId));
  return seen === undefined ? [] : [...seen].sort();
}

/**
 * 入场读回 / 读失败后补读:把库里的见证并进进程内账(只做并集,不覆盖、不压掉在途见证),返回「真的新增」的条数。
 * 与 `restoreNpcTalkQuests` 不同,这里**不**因「进程内已有账」而跳过:见证单调,并集永远不会把一次真的见证当脏数据,
 * 所以「首次读回」与「读失败后补读」是同一条路。认不得的 id 与坏入参(非数组、数组里夹垃圾)丢弃,不抛。
 */
export function restoreStoryWitness(roomId: string, actorId: string, bossIds: readonly string[], owner?: RoomState): number {
  if (!Array.isArray(bossIds)) return 0;
  let added = 0;
  for (const id of bossIds) {
    if (recordStoryWitness(roomId, actorId, id, owner)) added += 1;
  }
  return added;
}

/**
 * 把见证账挂到房间的世界总线上:只订 `story_boss_witness` 一个种类(不订通配、不订主线事件);返回取消订阅函数。
 *
 * 一个房间装配时挂一次就够:总线的订阅跨 `rebuildWorld` 存活(`bus.reset()` 不清订阅),账在本文件的模块级 Map 里,不在订阅器闭包里。
 * 总线形状用 `npc/story_witness.ts` 的结构类型:`net` 的允许依赖里没有 `events`,直接 import `EventBus` 会新增一条边。
 * 垃圾负载在 `witnessOfEvent` 处拦下,订阅方不抛;总线单帧超上限丢事件时订阅方不会收到,也就不会崩。
 */
export function attachStoryWitness(bus: StoryWitnessBusLike, roomId: string): () => void {
  return bus.on(STORY_BOSS_WITNESS_KIND, (e) => {
    const w = witnessOfEvent(e);
    const owner = ordinaryLedgerStateByBossBus.get(bus);
    if (w !== null && (owner === undefined || owner.roomId === roomId)) {
      recordStoryWitness(roomId, w.userId, w.bossId, owner);
    }
  });
}

/**
 * 清一份账(测试夹具用:模拟「进程被杀」;幂等)。★ L7:一并清见证账(夹具要清干净);返回值仍只表示差事账本有没有被清掉。
 *
 * 生产里**没有**调用点:退房(`purgeSeat`)有意不清这两本账 —— 进程内账比库新,读回(`restoreNpcTalkQuests`)靠「已有账就不覆盖」
 * 保住存盘失败那一局的在途进度(WS-FND-297-12 / 304-7)。代价是账随进程存活只增不减(每个进过房的「房间 + 玩家」一条)。
 */
export function forgetNpcTalk(roomId: string, actorId: string, owner?: RoomState): boolean {
  const key = npcTalkStateKeyOf(roomId, actorId);
  witnessFor(owner).delete(key);
  return questsFor(owner).delete(key);
}

const QUEST_CODE_OF: Readonly<Record<string, number>> = { accepted: 1, completed: 2 };
const QUEST_BY_CODE: Readonly<Record<number, QuestStatus>> = { 1: 'accepted', 2: 'completed' };

/**
 * 名册里「有人带着」的差事 id 集(`activeNpcs()` 里各居民的 `quest.id`;现行 18 条)。
 *
 * 落库与读回**都只认这一份**:库层(`repo.ts`)不能也不该 import 名册(新的跨目录依赖),
 * 它只做形状清洗与一行不被撑爆的兜底上限;「哪些 id 是真差事」只有这里答得出。
 * 不过滤的两种后果(设计员原型实测):
 *   · 读回:`quest_ghost:1` 这类未知 id 被还原进账本,又随下一次存档原样写回 ⇒ 反复重存、永不消失;
 *   · 落盘:库层的 64 条上限按键排序截断,垃圾键(如 `a00`)排在 `quest_*` 之前会先吃光名额,把真差事挤出去。
 * 名册每次现取(名册可被 `setActiveNpcs` 换掉,不缓存成第二份真值)。
 * ★ WS-FND-304:房间在「差事账读失败」玩家的存档快照里带上这份 id 集(`mergeStoredQuests`),库层按它过滤库里要并入的旧账,
 *   所以导出这一份给房间用;库层依旧不 import 名册。
 * ★ WS-FND-360:并入故事差事表(`npc/story_wiring.ts` 注入口,默认空)里「发布者与收话人都在 `activeNpcs()` 里」的差事 id
 *   (过滤由 `storyQuestIds` 做)。不并入的话存档读回会把新 id 当垃圾清掉。表空 ⇒ 并入零项,与改前逐元素相同。
 */
export function knownQuestIds(): Set<string> {
  const ids = new Set<string>();
  for (const n of activeNpcs()) if (n.quest !== undefined) ids.add(n.quest.id);
  for (const id of storyQuestIds(activeNpcs(), storyTable())) ids.add(id);
  return ids;
}

/** 导出落库形状:`差事id → 1 已接 | 2 已交`(与下行帧 `npcQuests` 同码;`available` 不入账;只导出名册里认得的差事 id)。 */
export function npcTalkQuestCodesOf(roomId: string, actorId: string, owner?: RoomState): Record<string, number> {
  const known = knownQuestIds();
  const out: Record<string, number> = {};
  for (const [id, st] of Object.entries(npcTalkLedgerOf(roomId, actorId, owner).quests)) {
    if (!known.has(id)) continue;
    const c = QUEST_CODE_OF[st];
    if (c !== undefined) out[id] = c;
  }
  return out;
}

/** 入场读回:进程内已有这位的账 ⇒ 不覆盖(内存比库新);否则按码还原,只还原名册里认得的差事 id。返回还原条数。 */
export function restoreNpcTalkQuests(roomId: string, actorId: string, codes: Readonly<Record<string, number>>,
  owner?: RoomState): number {
  const ledger = questsFor(owner);
  if (ledger.has(npcTalkStateKeyOf(roomId, actorId))) return 0;
  const known = knownQuestIds();
  const quests: Record<string, QuestStatus> = {};
  let n = 0;
  for (const [id, c] of Object.entries(codes)) {
    if (!known.has(id)) continue;
    const st = QUEST_BY_CODE[c];
    if (st !== undefined) { quests[id] = st; n += 1; }
  }
  if (n === 0) return 0;
  ledger.set(npcTalkStateKeyOf(roomId, actorId), { inventory: {}, quests });
  return n;
}

/**
 * ★ WS-FND-304:把库里的差事码**逐键取大**并进进程内账(只抬不降),返回「真的被抬高」的条数。
 *
 * 用在「上一次入场差事账读失败」的玩家身上:读失败那一局内存账从空开始,可能已经接 / 交了别的差事;
 * 这时 `restoreNpcTalkQuests` 因「进程内已有账」不覆盖,单靠它对不齐库里那份。差事状态单调
 * (available → accepted 1 → completed 2,`dialogue.ts` 没有任何回退转移),所以逐键取大永远不会把一次真的回退当成脏数据:
 *   库 2 / 内存 1 ⇒ 2(已交不回退);库 1 / 内存 2 ⇒ 2(新进度赢);库里有、内存没有 ⇒ 并入。
 *
 * - 进程内没有这位的账 ⇒ 返回 0 且**不建账**(建账是 `restoreNpcTalkQuests` 的事,两条路不重叠)。
 * - 只认名册里认得的差事 id、只认 1 / 2 两个码(与 `restoreNpcTalkQuests` 同一口径);名册外 id 与坏码丢弃。
 */
export function mergeNpcTalkQuests(roomId: string, actorId: string, codes: Readonly<Record<string, number>>,
  owner?: RoomState): number {
  const key = npcTalkStateKeyOf(roomId, actorId);
  const ledger = questsFor(owner);
  const cur = ledger.get(key);
  if (cur === undefined) return 0;
  const known = knownQuestIds();
  const quests: Record<string, QuestStatus> = { ...cur.quests };
  let n = 0;
  for (const [id, c] of Object.entries(codes)) {
    if (!known.has(id)) continue;
    const st = QUEST_BY_CODE[c];
    if (st === undefined) continue;
    if (c > (QUEST_CODE_OF[quests[id] ?? 'available'] ?? 0)) { quests[id] = st; n += 1; }
  }
  if (n > 0) ledger.set(key, { inventory: cur.inventory, quests });
  return n;
}

/** 当前账本条数(自检读数:它证明"这条链真的写过东西",而不是只在内存里声明过)。 */
export function npcTalkLedgerSize(owner?: RoomState): number {
  return questsFor(owner).size;
}

/** `ctx.state` 里那个 `roomId` —— 读不到时给空串(仍是**一个**键,不与别的房间撞)。 */
function roomIdOf(ctx: ActionContext): string {
  const s = ctx.state as unknown as { roomId?: unknown } | null | undefined;
  return typeof s?.roomId === 'string' ? s.roomId : '';
}

/** 从 payload 里取 `npcId`(非空字符串);否则 `null`(调用方显式拒绝)。 */
function npcIdOf(ctx: ActionContext): string | null {
  const v: unknown = ctx.payload.npcId;
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * ★ WS-FND-360:新居民的静态兜底。活态内核(`createNpcLive`)只收 19 位旧居民,`npcNearestWire` 永远找不到新居民,
 * 所以活态分支要另凭「站位表」(`npc/story_wiring.ts` 注入口,默认空)认人。
 * 只认 `activeNpcs()` 里的居民:站位表里有、名册里没有的 id 一律跳过(未激活的人叫不到,也不能顶掉身边别人);
 * 按名册顺序遍历,所以并列时取名册靠前者,与 `npcAt` 的平局口径一致、与站位表的键序无关。
 * 站位表空 ⇒ 恒返回 `null`,调用方的结果与改前逐字段相同。
 */
function nearestStoryNpc(x: number, y: number): { def: NpcDef; x: number; y: number; d: number } | null {
  const spots = storySpots();
  let best: { def: NpcDef; x: number; y: number; d: number } | null = null;
  for (const def of activeNpcs()) {
    if (!Object.hasOwn(spots, def.id)) continue;
    const p = spots[def.id]!;
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= NPC_TALK_RADIUS && (best === null || d < best.d)) best = { def, x: p.x, y: p.y, d };
  }
  return best;
}

/**
 * ★ WS-FND-222:与玩家说话的对象。世界挂了活 NPC ⇒ 按他们**现在**站的地方判距;没挂 ⇒ 按静态表的 `home`。
 * 返回的 `x / y` 就是判距用的那一对坐标(回执里报给客户端的也是它)。
 * 为什么不能一直读 `home`:居民走开之后,「看得见的人」在别处,「能说话的人」还在出生点 ——
 * 提示卡写着能说话、按下去被拒,而且两端都不报错。
 */
function nearbyNpc(ctx: ActionContext, x: number, y: number): { def: NpcDef; x: number; y: number; fromLive?: true } | null {
  /* `?? null`:手搓的最小 ctx(`tests/WS-FND-188` 的夹具)不带 `host` 字段,值是 `undefined` 而不是 `null`;
     两种「没有世界」都要走静态表那一支,不能只防其中一种。 */
  const host = ctx.host ?? null;
  if (host !== null && typeof host.npcNearestWire === 'function' && (host.npcWirePositions?.() ?? null) !== null) {
    const hit = host.npcNearestWire(x, y, NPC_TALK_RADIUS);
    const def = hit === null ? null : npcById(hit.id);
    const live = hit === null || def === null ? null : { def, x: hit.x, y: hit.y, fromLive: true as const };
    /* ★ WS-FND-360:新居民不在活态内核里,另凭站位表兜底;更近者胜,平局保留活态命中(站位表空 ⇒ 恒走 `live`,与改前相同)。 */
    const story = nearestStoryNpc(x, y);
    if (story === null) return live;
    return live !== null && Math.hypot(x - live.x, y - live.y) <= story.d ? live : { def: story.def, x: story.x, y: story.y };
  }
  const def = npcAt(x, y);
  return def === null ? null : { def, x: def.home.x, y: def.home.y };
}

/**
 * ★ WS-FND-360:一次搭话的裁决结果。旧路径(`dialogue.acceptQuest`)与新路径(`storyStep`)同形,
 * 这样 6b 之后的预检、同批 `applyInventory`、封账、回执只写一份。
 * 只有 `ACCEPTED` 与带 `awarded` 的 `COMPLETED` 会落账;其余(含 `PENDING`:账本没变、也没到交差的时候)原样不动。
 * `consume`:交差时要扣的东西。旧差事与新 deliver 非空;show / relay / report 为 `null` ⇒ 批里只有谢礼一条。
 */
type StepOutcome = QuestOutcome | 'PENDING';
interface QuestStep {
  readonly outcome: StepOutcome;
  readonly quests: Readonly<Record<string, QuestStatus>>;
  readonly awarded: QuestReward | null;
  readonly consume: { readonly itemId: number; readonly count: number } | null;
}

/** 旧差事(`NpcDef.quest` 单槽):裁决原样交给 `acceptQuest`,只把结论改成 `QuestStep` 的形状。 */
function legacyStep(quest: NpcQuest, npcId: string, state: NpcPlayerState): QuestStep {
  const r = acceptQuest(npcId, state);
  return {
    outcome: r.outcome, quests: r.state.quests, awarded: r.awarded,
    consume: { itemId: quest.needItemId, count: quest.needCount },
  };
}

/**
 * ★ WS-FND-360:这位居民此刻该办的**新**差事;没有 ⇒ `null`(照旧走 `near.quest`)。
 * 先看收话人(`relayDueAt`:账本里 accepted、`to` 是他的 relay),再按出牌顺序(`currentQuestOf`)。
 * 当前差事就是他的旧 `quest` ⇒ `null`:旧差事继续走 `acceptQuest`,字节不变。
 * 差事表空(默认)⇒ 恒 `null`。
 */
function storyViewFor(near: NpcDef, quests: Readonly<Record<string, QuestStatus>>): QuestView | null {
  const table = storyTable();
  if (table.length === 0) return null;
  const due = relayDueAt(near.id, quests, table);
  if (due !== null) return due;
  const cur = currentQuestOf(near, quests, table);
  return cur === null || cur.id === near.quest?.id ? null : cur;
}

/**
 * ★ WS-FND-360:新差事的裁决(与 `dialogue.acceptQuest` 同构:available → accepted → completed,已交绝不再发奖)。
 *   deliver / show   available → ACCEPTED;accepted 且 `have >= need.count` → COMPLETED,否则 NOT_ENOUGH_ITEMS
 *                    (deliver 扣 `need`,show 只出示不扣:区别全在 `view.consume`)
 *   relay            发布者处:available → ACCEPTED,accepted → PENDING(只听催办);收话人处(`near.id === view.to`):COMPLETED
 *   report           一次搭话直接 COMPLETED(账本缺席 → completed)
 * 导出只为让 `WS-FND-360` 直接钉两条纵深防线:`storyViewFor` 只递 accepted / available 的差事与 accepted 的 relay,
 * 所以「已交绝不再发奖」与「relay 在收话人处只认 accepted」从搭话入口走不到,不导出就测不到。
 */
export function storyStep(view: QuestView, near: NpcDef, state: NpcPlayerState): QuestStep {
  const status = questStatusOf(state, view.id);
  const same = { quests: state.quests, awarded: null, consume: view.consume };
  const accepted = (): QuestStep => ({ outcome: 'ACCEPTED', ...same, quests: { ...state.quests, [view.id]: 'accepted' } });
  const completed = (): QuestStep => ({
    outcome: 'COMPLETED', consume: view.consume,
    quests: { ...state.quests, [view.id]: 'completed' },
    awarded: { itemId: view.reward.itemId, count: view.reward.count },
  });
  if (status === 'completed') return { outcome: 'ALREADY_COMPLETED', ...same };
  if (view.kind === 'report') return completed();
  if (view.kind === 'relay') {
    if (near.id === view.to) return status === 'accepted' ? completed() : { outcome: 'PENDING', ...same };
    return status === 'available' ? accepted() : { outcome: 'PENDING', ...same };
  }
  if (status === 'available') return accepted();
  const have = view.need === null ? 0 : itemCountOf(state, view.need.itemId);
  return view.need !== null && have >= view.need.count ? completed() : { outcome: 'NOT_ENOUGH_ITEMS', ...same };
}

/** Applicability only, never a reward or alternate quest selection table. */
const originalV1Main3NoConsume=Object.freeze([
  ['quest_meadow_main3','report','npc_meadow_keeper','npc_meadow_keeper',162,1],
  ['quest_valley_main3','report','npc_sluice','npc_sluice',162,1],
  ['quest_sakura_main3','report','npc_fox_cub','npc_fox_cub',164,2],
  ['quest_cavern_main3','relay','npc_mushroom_girl','npc_geologist',157,1],
  ['quest_oasis_main3','report','npc_hourglass','npc_hourglass',164,2],
  ['quest_dessert_main3','report','npc_gingerling','npc_gingerling',162,2],
  ['quest_skysea_main3','report','npc_starpolisher','npc_starpolisher',162,2],
  ['quest_ruins_main3','report','npc_tick','npc_tick',157,1],
] as const);
function exactOriginalMain3NoConsume(story:QuestView,step:QuestStep,npcId:string):boolean {
  const reward=step.awarded;
  if(step.outcome!=='COMPLETED'||step.consume!==null||story.need!==null||story.consume!==null||reward===null)return false;
  return originalV1Main3NoConsume.some(([id,kind,giver,to,itemId,count])=>
    story.id===id&&story.kind===kind&&story.giver===giver&&story.to===to&&npcId===to&&
    story.reward.itemId===itemId&&story.reward.count===count&&reward.itemId===itemId&&reward.count===count);
}

/** 交差批里「扣料」那一条(`consume` 为空 ⇒ 没有);每次现造,预检与真批不共用同一个对象。 */
function consumeOpsOf(step: QuestStep): InventoryOp[] {
  return step.consume === null ? [] : [{ itemId: step.consume.itemId, delta: -step.consume.count }];
}

/** ★ WS-FND-390:一位玩家头顶标记的「新差事」半边(三组,每位居民至多在一组;组内顺序 = 调用方传入的名册序)。 */
export interface NpcStoryMarks {
  /** 有新差事可接 ⇒ 叹号。 */
  readonly a: readonly string[];
  /** relay 收话人手里有待送的信 ⇒ 问号。 */
  readonly d: readonly string[];
  /** 已接的 deliver / show:`居民 id → [物品 id, 件数]`;客户端拿自己的背包比,够了才亮问号。 */
  readonly n: Readonly<Record<string, readonly [number, number]>>;
}

/**
 * ★ WS-FND-390(L6 / G48):某玩家头顶标记的**新差事**半边,给运输层下发 `{t:'npcStory'}` 用。
 *
 * 为什么另开一个读口而不是扩 `npcQuestStatesOf`:后者只遍历带 `quest` 字段的居民(18 键,WS-FND-284 钉着键集与码值),
 * 新居民没有 `quest` 字段(新差事放在差事表里,见 `npc/story_quests.ts`),客户端也不持有差事表 ⇒ 「可接 / 待交」只能由服务端给。
 * 判定一律复用搭话用的 `storyViewFor`(`relayDueAt` 先、`currentQuestOf` 后、当前就是旧单槽的排除),不另写一套:
 * 读口说亮叹号的居民,搭话必得 ACCEPTED;说亮问号的 relay 收话人,搭话必交付(对拍见 WS-FND-390-12)。
 *   a  账本里 available 的当前差事(requires / 章节门已在 `currentQuestOf` 里判过)⇒ 叹号
 *   d  `relayDueAt` 递来的 relay(只在收话人处、账本里 accepted)⇒ 问号;服务端是这一类的唯一真值(relay 没有需求物)
 *   n  账本里 accepted 且有需求物的当前差事(deliver / show)⇒ 值 = 需求对。服务端**不读背包**:背包是客户端手里同一份真值,
 *      由客户端比 `have >= 件数`,所以背包变了问号同帧跟着变,不会出现服务端快照滞后 ≤200ms 造成的假亮 / 漏亮
 *   report 没有「已接」态(搭话一次直接完成)、relay 发布者已接只等收话人 ⇒ 都不进任何组
 * 差事表空(默认 / 设计图世界)⇒ `null`:运输层据此一帧不发,下行字节与改前相同。表非空 ⇒ 恒非 `null`,哪怕三组全空
 * (握手首帧必发,客户端靠它把断线前的旧标记整表清掉)。
 * 只读:不写账本、不读背包、不给没有账本的玩家建账(`npcTalkLedgerOf` 缺项返回一份新对象,不入库)。名册由调用方传(同 `npcQuestStatesOf`)。
 */
export function npcStoryMarksOf(roomId: string, actorId: string, npcs: readonly NpcDef[],
  owner?: RoomState): NpcStoryMarks | null {
  if (storyTable().length === 0) return null;
  const quests = npcTalkLedgerOf(roomId, actorId, owner).quests;
  const a: string[] = [];
  const d: string[] = [];
  const n: Record<string, readonly [number, number]> = {};
  for (const npc of npcs) {
    const view = storyViewFor(npc, quests);
    if (view === null) continue;
    if (view.kind === 'relay' && view.to === npc.id) {
      d.push(npc.id);
      continue;
    }
    const st = quests[view.id] ?? 'available';
    if (st === 'available') a.push(npc.id);
    else if (st === 'accepted' && view.need !== null) n[npc.id] = [view.need.itemId, view.need.count];
  }
  return { a, d, n };
}

/** `NPC_TALK`:跟身边那个 NPC 说话,把台词经回执送回客户端。 */
export const npcTalk: ActionHandler = (ctx: ActionContext): ActionOutcome => {
  /* ── 1 权限(动作表登记的 baseline;游客也能问路)── */
  const gate = ctx.authorize(ctx.actorId, ctx.action);
  if (!gate.allowed) return { ok: false, kind: 'PERMISSION', reason: gate.reason };

  /* ── 2 载荷形状 ── */
  const requested = npcIdOf(ctx);
  if (requested === null) {
    return {
      ok: false, kind: 'INVALID',
      reason: 'NPC_TALK 需要 npcId(非空字符串:`server/src/npc/defs.ts` 的 `NpcDef.id`)',
    };
  }
  if (npcById(requested) === null) {
    return {
      ok: false, kind: 'INVALID',
      reason: `没有这个 NPC:${requested}(id 拼错 / 版本漂移 ⇒ 不假装它说了什么)`,
    };
  }

  /* ── 3 权威位置(不用报文里的坐标 —— 客户端报了也不信)── */
  const at = ctx.hostPositionOf(ctx.actorId);
  if (at === null) return { ok: false, kind: 'INVALID', reason: '拿不到该玩家的权威位置(不在世界里)' };

  /* ── 4 半径 + 对账(距离门的本体)── */
  const found = nearbyNpc(ctx, at.x, at.y);
  if (found === null) {
    return {
      ok: false, kind: 'INVALID',
      reason: `附近 ${NPC_TALK_RADIUS} 格内没有人(你站在 ${at.x.toFixed(1)},${at.y.toFixed(1)})⇒ 走近一点`,
    };
  }
  const near = found.def;
  if (near.id !== requested) {
    /* 两个 NPC 同时在半径内时,以**最近的**那个为准:否则玩家能站在 A 面前跟 B 说话
       (而 B 在几十格外的农田里)。d 用权威坐标算,报给客户端便于定位。 */
    const d = Math.hypot(at.x - found.x, at.y - found.y);
    return {
      ok: false, kind: 'INVALID',
      reason: `你离「${near.name}」更近(${d.toFixed(2)} 格)—— 报文里写的是 ${requested}`,
    };
  }

  // 仍以原近距胜者为准：原出生身体已确证退出，或原成人操作
  // 已明确挂起、仅保留被动显示坐标。只拒这次搭话，不改选别人。
  const host = ctx.host ?? null;
  if (found.fromLive === true && host !== null) {
    const ended=ordinaryHotAdultTalkEnds.get(host)?.(roomIdOf(ctx), requested, found.x, found.y);
    if(ended===true)return { ok: false, kind: 'INVALID', reason: '这位居民已不在此处，不能继续搭话' };
    if(ended==='held-original-adult'&&hasOrdinaryV1NpcLedgerScope(ctx.state,host))
      return { ok:false,kind:'INVALID',reason:'这位居民的当前原生状态待核，暂不能继续搭话' };
  }

  /* ── 5 库存读口(fail-closed:报价里的 have 不许编)── */
  const stock = authoritativeStock(ctx);
  if (stock === null) return missingItemReadPort(ctx);

  /* ── 6 说话(纯函数:`talk` 只读,不掷骰、不取时间)── */
  const roomId = roomIdOf(ctx);
  const owner = ctx.state;
  const bound = ordinaryNpcLedgerFor(owner);
  if (bound !== undefined && (bound.roomId !== roomId || bound.host !== host)) {
    return { ok: false, kind: 'INVALID', reason: '当前差事原房未确认' };
  }
  const ledger = npcTalkLedgerOf(roomId, ctx.actorId, owner);
  const state: NpcPlayerState = { inventory: stock, quests: ledger.quests };
  const said = talk(requested, state);
  const distance = Math.hypot(at.x - found.x, at.y - found.y);

  /* ── 6b 说话即推进差事 ──
     第一次搭话 = 接下(台词是开价那句);之后东西带够了再搭话 = 交差:
     扣掉要的东西、发谢礼、封账。裁决仍是 `dialogue.acceptQuest`(纯函数),
     这里只把它的结论落到背包与账本上。`questStatus` 报的是**这次说话之前**的状态,
     `questNow` 是之后的。
     ★ WS-FND-360:差事表非空(`npc/story_wiring.ts` 注入口,默认空)且这位居民此刻有新差事可办(`storyViewFor`)时,
     裁决改由 `storyStep` 给,台词取该差事自己的三句(开价 / 催办 / 道谢);否则一律走旧 `quest` 单槽 + `acceptQuest`,
     与改前逐字节相同。两条路给出同形的 `QuestStep`,下面的预检、同批 `applyInventory`、封账、回执只写一份。 */
  let line = said.line;
  let questNow: QuestStatus | undefined;
  const extra: Record<string, string | number | boolean> = {};
  const quest = near.quest;
  const story = storyViewFor(near, ledger.quests);
  const step: QuestStep | null = story !== null
    ? storyStep(story, near, state)
    : quest !== undefined ? legacyStep(quest, requested, state) : null;
  if (story !== null) {
    questNow = ledger.quests[story.id] ?? 'available';
    /* ★ WS-FND-381:relay 的三句台词是**发布者**写的(开价 / 催办 / 道谢)。玩家在**收话人**处搭话时账本已是 accepted,
       按「accepted ⇒ 催办」取会让收话人念发布者的话,而且那句话在谈论他自己;谢礼放不下 / 闸拒时 `line` 不会被下面换成道谢句,
       错话就留在回执里。所以收话人处未送达时念他自己的第 0 句:`talk(requested, 空账本).line` = `lineFor(npc, 'available')`;
       谢礼真发出去时下面仍换成第 2 句(道谢)。发布者处与 deliver / show / report(发布者即收话人)的催办句不变。
       为什么不取旧差事状态那句(`said.line`):收话人自带旧差事时 `talk()` 走旧差事分支,句子随旧差事状态变成开价 / 催办 / 收尾,
       旧差事 completed 那一档的收尾句(「果茶省着点喝」「竿子拿好」「瓶子收好」……)会被玩家读成「信收下了、礼给了」,
       而客户端不显示搭话回执的 `note`,玩家没有第二条线索知道要腾地方;所以传空账本,三态统一念第 0 句。
       为什么不取 `lines[2]`:道谢先于谢礼,没发礼就说谢是撒谎。预检放不下与闸拒两条路径共用这一处,都不会把 `line` 换掉。 */
    line = story.kind === 'relay' && near.id === story.to
      ? talk(requested, { inventory: stock, quests: {} }).line
      : story.lines[questNow === 'accepted' ? 1 : 0];
  } else if (quest !== undefined) {
    questNow = ledger.quests[quest.id] ?? 'available';
  }
  if (step !== null) {
    if (step.outcome === 'ACCEPTED') {
      setNpcTalkLedger(roomId, ctx.actorId, { inventory: {}, quests: step.quests }, owner);
      questNow = 'accepted';
      extra.accepted = true;
    } else if (step.outcome === 'COMPLETED' && step.awarded !== null) {
      const rewardPort: ActionContext & Partial<NpcRewardHoldPort> = ctx;
      const hold = rewardPort.npcRewardHold?.();
      if (hold !== undefined) {
        return { ok: false, kind: 'INVALID', reason: hold === 'cold-bag-read-error'
          ? '背包还未确认，这次未交差领奖' : '这次交差的原席或读档来源已变更，未发谢礼' };
      }
      /* ★ WS-FND-291:交差前先预检「扣料 + 谢礼」放不放得下,放不下就**不进闸**。
         `WS-FND-283` 之后放不下的整批会被反作弊闸拒绝,而被拒就是一条权重 5 的 INVENTORY 违规:
         包满了来交差是诚实玩家的正常操作,却被记成作弊证据,连交 3 次累计越过 `VIOLATION_SCORE_KICK`。
         预检**复用 `checkInventory` 本身**(同一个函数、同一条 `beforeTotal + net > capacity` 判法,不另写一份容量算法):
         喂它一次性的空状态,所以拒了也不会往房间的违规流水里记一笔;只认拒因码 `OVERFLOW`,
         别的拒因(形状 / 凭证 / 单帧上限……)预检一概不管,留给真正的闸去裁决。
         `beforeTotal` 取按件账之和(本调用开头已读的 `stock`,与闸的总量基准同源,见 `RoomRuntime.authoritativeItemTotal`);
         容量读口 `carryCapacityOf` 缺席 ⇒ **不预检、直接走原路径**(fail-open:不许因读口没接而卡住交差,交给真正的闸)。
         预检放行而闸仍拒(两处读数不同步)⇒ 落回下面的整批被拒分支,行为与 283 一致:预检只是把常见的「放不下」挡在闸外,闸仍是唯一的裁决者。 */
      const BAG_FULL_NOTE = '背包装不下谢礼,先腾点地方再来交';
      const PRECHECK_SOURCE = 'npc-turn-in-precheck';
      const capacityPort: ActionContext & Partial<CarryCapacityPort> = ctx;
      const capacity = capacityPort.carryCapacityOf?.(ctx.actorId);
      const wontFit = capacity !== undefined && checkInventory(createAcState(ctx.actorId), {
        tick: 0,
        ops: [
          ...consumeOpsOf(step),
          { itemId: step.awarded.itemId, delta: step.awarded.count, source: PRECHECK_SOURCE },
        ],
        allowedSources: new Set([PRECHECK_SOURCE]),
        beforeTotal: Object.values(stock).reduce((sum, n) => sum + n, 0),
        capacity,
      }).rejectCode === InventoryReject.OVERFLOW;
      const exactNativeOverflow = !wontFit && story!==null && exactOriginalMain3NoConsume(story,step,near.id) &&
        (ctx as ActionContext & Partial<NativeNpcMain3RewardOverflowPort>).readExactNativeNpcMain3RewardOverflow?.({
          questId:story.id,npcId:near.id,rewardItemId:step.awarded.itemId,rewardCount:step.awarded.count,
          ledger,stock,position:at,
        })===true;
      if (wontFit || exactNativeOverflow) {
        /* 放不下 ⇒ 不铸凭证、不进闸、不封账、不记违规,背包 / 账本原样;腾出地方再来交。 */
        extra.note = BAG_FULL_NOTE;
      } else {
        /* ★ WS-FND-283:扣材料与发谢礼是**同一批** `applyInventory`(扣料 delta<0 + 谢礼 delta>0 带凭证)。
           `checkInventory` 对一批整批裁决:容量按净变化 `beforeTotal + net` 判,材料够不够按件判,
           放行 ⇒ 两条一起落账,拒绝 ⇒ 一条都不落。所以谢礼放不下时材料根本没动,不存在「退料」这一步。
           修前是两批(先扣料 → 再发谢礼 → 谢礼被拒再退料):退料自己也要过一次容量判,
           持有量已经超过容量时(容量被调低之后)退料同样被拒 ⇒ 交上去的材料凭空消失,回执却还说「先腾点地方再来交」。 */
        const src = bindItemSource(ctx, step.awarded.itemId, ItemSourcePurpose.QUEST_REWARD);
        const turnIn = ctx.applyInventory(ctx.actorId, {
          ops: [
            ...consumeOpsOf(step),
            { itemId: step.awarded.itemId, delta: step.awarded.count, source: src },
          ],
        });
        if (turnIn.allowed) {
          setNpcTalkLedger(roomId, ctx.actorId, { inventory: {}, quests: step.quests }, owner);
          questNow = 'completed';
          line = story !== null ? story.lines[2] : talk(requested, { inventory: stock, quests: step.quests }).line;
          if (story?.kind === 'relay' && story.to === near.id) {
            const nextRelay = relayDueAt(near.id, step.quests, storyTable());
            if (nextRelay !== null && nextRelay.id !== story.id) {
              line = `还有口信是给我的，先再聊一次。${line}`;
            } else if (story.id === 'quest_oasis_beacon' && near.id === 'npc_lighthouse' &&
                step.quests.quest_finale_finale3 === 'completed' &&
                storyViewFor(near, step.quests)?.id === 'quest_finale_finale4') {
              line = '口信我收到了。先别走，再跟我聊一句，我还等着《晨曦调》的第九声。';
            } else if (story.id === 'quest_finale_finale2' && story.giver === 'npc_watchman' && near.id === 'npc_tick') {
              // Only project the next selected report from this actor's actual
              // newly written ledger. Receiving the relay never starts it.
              const saved = npcTalkLedgerOf(roomId, ctx.actorId, owner);
              const next = storyViewFor(near, saved.quests);
              if (saved.quests === step.quests && saved.quests.quest_finale_finale1 === 'completed' &&
                  storyGateOpen('C', saved.quests) && next?.id === 'quest_finale_finale3' &&
                  next.kind === 'report' && next.giver === near.id && next.to === near.id) {
                const status = questStatusOf(saved, next.id);
                if (status === 'available') {
                  extra.nextStoryQuestId = next.id;
                  extra.nextStoryQuestTitle = next.title;
                  extra.nextStoryQuestStatus = status;
                }
              }
            }
          }
          extra.turnedIn = true;
          extra.rewardItemId = step.awarded.itemId;
          extra.rewardCount = step.awarded.count;
        } else {
          /* 整批被拒(预检放行而闸仍拒:读口缺失 / 两处读数不同步)⇒ 背包原样、差事不封账(腾出地方再来);没落账的谢礼凭证要撤,免得它留到 tick 末。 */
          unbindItemSource(ctx, src);
          extra.note = BAG_FULL_NOTE;
        }
      }
    }
  }

  /* 回执全是**标量**(`EffectRecord` 的 JSON 值域;见 `ActionOutcome.effect` 的说明):
     `line` 就是客户端 HUD 要显示的那一句话,不在这里拼 UI 文案。 */
  const effect: Record<string, string | number | boolean> = {
    npcId: near.id,
    npc: near.name,
    line,
    x: found.x,
    y: found.y,
    distance: Math.round(distance * 1000) / 1000,
    /* 有任务时才带的那几项(键缺席 = 没任务,而不是"未知")。 */
    ...(story !== null || near.quest === undefined ? {} : {
      questId: near.quest.id,
      questTitle: near.quest.title,
      questStatus: (ledger.quests[near.quest.id] ?? 'available') satisfies QuestStatus,
      needItemId: near.quest.needItemId,
      needCount: near.quest.needCount,
      have: stock[near.quest.needItemId] ?? 0,
      ...(questNow === undefined ? {} : { questNow }),
    }),
    /* ★ WS-FND-360:新差事的回执。多带 `questKind`(旧回执不带这个键);需求物三项只在有需求物(deliver / show)时带,
       relay / report 没有需求物 ⇒ 键缺席(客户端对搭话回执只读 line / npc,背包估计只认 `consumed` 等键,缺席无影响)。 */
    ...(story === null ? {} : {
      questId: story.id,
      questTitle: story.title,
      questStatus: (ledger.quests[story.id] ?? 'available') satisfies QuestStatus,
      questKind: story.kind,
      ...(story.need === null ? {} : {
        needItemId: story.need.itemId,
        needCount: story.need.count,
        have: stock[story.need.itemId] ?? 0,
      }),
      ...(questNow === undefined ? {} : { questNow }),
    }),
    ...extra,
  };
  /* ★ WS-FND-251:说话成功 ⇒ 让他站住,免得玩家读台词的几秒里对方走开(提示卡里的名字与眼前的人不在一处)。
     只放在成功出口:上面任何一条拒绝都在这之前返回,所以被拒的搭话零副作用。
     `?? null`:手搓的最小 ctx 不带 `host`,值是 `undefined`;口子缺席(静态表居民)同理视为「没人会走」。 */
  (ctx.host ?? null)?.npcEngage?.(near.id);
  return { ok: true, kind: 'OK', effect };
};
