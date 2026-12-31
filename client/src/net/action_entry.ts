/**
 * 客户端**动作入口层**(纯逻辑那一半)+ **注入式**发送端口。
 *
 * ## 本层只做一件事
 * ```
 *   玩家按了/点了  ⇒  「要发哪个动作 + 什么载荷」  ⇒  交给人注入进来的 `sendAction`
 * ```
 * 于是 `RoomAction` 里已经**有执行层**的那几个
 * (`CRAFT` / `SLEEP` / `OPEN_CHEST` / `USE_OWN_CHEST` / `START_PARTY`,
 *  以及 `docs/TASK-99-use-item-verb.md` 裁决出来的 `USE_ITEM`)
 * 第一次有了**客户端入口** —— 此前它们的全部接线在服务端,客户端**零调用点**,
 * 表现就是「服务端能跑、玩家按了没反应」。
 *
 * ★ 第十轮审计 P1(WS-FND-138):**同一形态又出现一次**,而且这次是四个:
 * ```
 * BREED_TAME            服务端 actions/breed_tame.ts 已接线   ← 客户端零入口
 * BUY_ITEM              服务端 actions/buy_item.ts 已接线     ← 客户端零入口
 * USE_ALCHEMY_FURNACE   服务端 actions/use_alchemy_furnace.ts ← 客户端零入口
 * PLACE_AUTOMATION      服务端 actions/place_automation.ts    ← 客户端零入口(连组件形态都没有)
 * ```
 * 「零入口」不会让任何断言变红:门禁查的是**服务端**的行为,而「玩家按得到吗」
 * 不在任何判据里。⇒ 本文件补齐这四个构建器,键位在 `net/action_binding.ts`
 * 的 `HOTBAR_KEYS`(数字热键),`main.ts` 把宿主参数注进去。
 * ⚠️ 仍然**没接**的形态如实登记在 `wiring_ledger.ts` 的 `CLIENT_ENTRY_LEDGER`:
 * `PLACE_AUTOMATION` 的「分拣带 lane 配置」形态(报文键 `lane` 不属 `ActionPayload`)、
 * 以及管理类动作(`KICK_MEMBER` / `SET_ROOM_ACCESS` / `SET_PARTY_MODE` /
 * `SET_MEMBER_ROLE` / `RESET_WORLD` / `CLOSE_ROOM` / `MODIFY_TOWN` / `WIRE_EDIT`)
 * —— 它们**至今没有客户端入口**,按同一套口径登记,而不是假装做了。
 *
 * ## ★ 边界:本层**不做**下面这些(别越界,越界就是第二份实现)
 * ```
 * 不预测            —— 本地先动、事后校正 = `net/prediction.ts` / `net/predictor.ts`
 * 不做乐观更新      —— 本层**不**写 store、**不**动角色坐标、**不**改背包数量;
 *                      服务端回什么就是什么(`snapshot` 是唯一真值来源)
 * 不判定动作结果    —— 判定在 `RoomRuntime.dispatchAction`;本层只把回执翻成一句话
 * 不碰 socket       —— `sendAction` 由**注入**进来(见 `ActionPorts`),本文件
 *                      顶层**没有**任何 `WebSocket` / `SessionHandle` 的 import
 *                      (本文件事实上有 0 个 import:零依赖、可单测)
 * 不碰 DOM          —— 键位/按钮那层在 `net/action_binding.ts`,且可在无 DOM 下驱动
 * 不发明协议        —— 动作名与载荷键**逐条**取自 `server/src/net/room.ts` 的
 *                      `RoomAction` / `ActionPayload`(只读它,没有第二张表)
 * ```
 *
 * ## 为什么"拒绝"必须有出路(第 3 条判据的由来)
 *
 * 没有本层时,被拒的形态是「我发了、什么都没发生」—— 而 `ws_server.onAction`
 * 其实**每一条都回执**(`OK` / `INVALID` / `PERMISSION` / `NOT_IMPLEMENTED` /
 * `ROOM_CLOSED`,以及 WS-FND-134 新增的 `INTERNAL` = 服务端执行抛错)。
 * 回执到了却没人读,等于没回。⇒ `describeEntryReceipt` 是那条出路:
 * **五种失败给五句不同的话**(越权 / 参数状态不对 / 这一版没做 / 房间关了 /
 * 服务端内部错),混成一句"操作失败"就等于把服务端辛苦分开的分类又丢了。
 *
 * ## 幂等口径(第 5 条判据:重复触发不串包)
 * ```
 * 一次触发 = 构建**一份新的** request(载荷是**拷贝**,不与调用方共享引用)
 *          + 恰好调用 `sendAction` **一次**
 *          + 不发就一个字节都不写(非法参数 / 未连接)
 * 本层**没有**待确认队列、没有"最近一次动作"的复用缓冲 ⇒ 结构上不可能串包。
 * 重复触发同一动作 = 发第二条独立报文(这是**如实的语义**):
 *   · 服务端的 `SLEEP` 自己幂等(不叠加计时);
 *   · 服务端的 `START_PARTY` 会在第二局上回 `INVALID`(不许叠开);
 *   · 回执按报文自带的 `action` 字段归位,不按"谁最后发的"猜。
 * ```
 */

/* ═══════════════════════════ 1. 形状(与协议对齐) ═══════════════════════════ */

/**
 * 一份**已经构建好、可以发**的请求。
 *
 * 线上是**扁平**的一层 JSON(`{ action, x, y, itemId, ... }`),不是
 * `{ action, payload: {...} }` —— 见 `net/session.ts` 的 `encodeActionUplink`
 * (`JSON.stringify({ ...intent, t: 'action' })`)与 `ws_server.onAction`
 * (它把整条报文原样当 payload 交给 `dispatchAction`)。
 * 本层用 `payload` 这一格,只是为了让"动作名"和"参数"在**测试里**能分开断言;
 * 铺平由 `ActionEntry.submit` 做,**只此一处**。
 */
export interface ActionRequest {
  /** 线上动作名:`server/src/net/room.ts` 的 `RoomAction` 之一(字符串形式)。 */
  action: string;
  /** 该动作的载荷;**键名逐条取自服务端 `ActionPayload`**。 */
  payload: Record<string, unknown>;
}

export type GatherViewBlock = 'connection' | 'position' | 'terrain';
export type AlchemySendGate = { readonly wait: string } | { readonly onSent: () => void };

/**
 * 发送端口 —— 由**薄绑定**注入(`net/action_binding.ts` / `main.ts`)。
 *
 * 通用发送只需要「现在允许发吗」与「把这条送出去,成不成」；采集也可在造包前读本地场景。
 * 入口不读取 `SessionHandle`。
 */
export interface ActionPorts {
  /** 真发送。返回是否**真的写进了链路**(与 `SessionHandle.sendAction` 同契约:未连接返回 false)。 */
  sendAction(intent: { action: string; [k: string]: unknown }): boolean;
  /** 现在允许发吗(已连接 **且** 握手完成)。`false` ⇒ 入口走"未连接"分支,**一个字节都不发**。 */
  canSend(): boolean;
  /** 仅采集在造包前读这一拍，不保存玩家输入。缺省保持普通动作入口。 */
  gatherViewBlock?(input: GatherInput): GatherViewBlock | null;
  /** Original seed-only local foot view; component payloads retain the ordinary path. */
  seedSowViewBlock?(input: PlaceAutomationInput): string | null;
  /** Optional local alchemy gate. Only a real send calls the approval's onSent. */
  alchemySendGate?(request: Readonly<ActionRequest>): AlchemySendGate | null;
}

/** 构建结果:要么给出可发的请求,要么给出**可读**的拒绝原因(不猜默认值)。 */
export type BuildOutcome =
  | { ok: true; request: ActionRequest }
  | { ok: false; reason: string };

/** 一次触发的结局。UI 直接显示 `status`;测试断言 `sent` / `code` / `request`。 */
export interface EntryOutcome {
  /** 是否真的发出了报文。 */
  sent: boolean;
  /** 分流用的**结构**(不是靠读中文短语判断)。 */
  code: 'OK' | 'INVALID_INPUT' | 'NOT_CONNECTED' | 'WAITING_FOR_VIEW';
  /** 给玩家读的一行话。**任何分支都非空** —— 这是"不静默"的出口。 */
  status: string;
  /** 真的发出去的那份请求;未发出为 `null`。 */
  request: ActionRequest | null;
}

/** `CRAFT` 的入参。`have` 是服务端 `craft.ts` 要求的背包明细(见那里文件头)。 */
export interface CraftInput {
  /** 要合成的**产物** id(冻结内容表里的编号)。 */
  itemId?: unknown;
  /** 背包明细:`{ "物品id": 数量 }`。 */
  have?: unknown;
}

/** 开箱(`OPEN_CHEST` / `USE_OWN_CHEST`)的入参 —— 键名取自 `ActionPayload`。 */
export interface ChestInput {
  /** 目标格 x(数字)。 */
  x?: unknown;
  /** 目标格 y(数字)。 */
  y?: unknown;
  /** 要取放的物品 id;省略 = **只打开看**(服务端 `runChestAction` 的 `itemId === null` 分支)。 */
  itemId?: unknown;
  /** 正 = 存入 / 负 = 取出;省略时服务端按 1(存入)。 */
  count?: unknown;
}

/** `START_PARTY` 的入参。 */
export interface PartyInput {
  /**
   * 房间已选模式的**回声**。服务端只拿它做一致性核对(`start_party.ts` 的
   * `resolveMode`):给了且与房间不一致 ⇒ `INVALID`;**省略** ⇒ 不核对。
   * ⚠️ 本动作**不设模式**(设模式是 `SET_PARTY_MODE` 的事)。
   */
  partyMode?: unknown;
}

/**
 * `USE_ITEM` 的入参 —— 两格都**复用** `ActionPayload` 现成字段
 * (`server/src/net/room.ts` 的 `itemId` / `targetId`),故 wire 与 `ActionPayload`
 * 都不动(见 `docs/TASK-99-use-item-verb.md` §3)。
 */
export interface UseItemInput {
  /** 要用掉的那件物品 id(内容表编号;**正整数**)。 */
  itemId?: unknown;
  /**
   * 对**谁**用(玩家 id)。**省略 = 对自己用** —— 服务端 payload 缺省即此语义;
   * ⇒ 本层省略时**整个键不出现**,不写 `undefined`(否则线上会多一个 `"targetId":null`)。
   */
  targetId?: unknown;
}

/* ── ★ 第十轮(WS-FND-138):四个此前「服务端有、客户端零入口」的动作 ──────────
 *
 * 键名逐条取自 `server/src/net/room.ts` 的 `ActionPayload`:
 * ```
 * BREED_TAME          op / petId / mobId / mateId(+ itemId,投喂用)
 * BUY_ITEM            itemId / qty / orderId
 * USE_ALCHEMY_FURNACE itemId / orderId
 * PLACE_AUTOMATION    x / y / kind(组件形态)或 itemId(播种形态)
 * ```
 * ⚠️ `qty` 是**必填**不是"默认 1":服务端 `actions/buy_item.ts` 的判序第 4 步
 *   对缺失的 `qty` 直接 `INVALID`("缺省不等于 1")。在入口就拦掉,省一条注定被拒的往返。
 */

/**
 * `BREED_TAME` 的 `op` 取值 —— **字面写死在本层**,因为客户端不能 import 服务端
 * (`client/` 不许把 `server/**` 拖进浏览器包)。防漂移靠判据而不靠注释:
 * `tests/WS-FND-138-client-entry-parity.test.ts` 拿服务端导出的 `TameOp`
 * 逐个对账(漂了当场红)。
 */
export const CLIENT_TAME_OPS: readonly string[] = ['FEED', 'TAME', 'BREED', 'RANCH'];

/**
 * `BREED_TAME` 的入参 —— **一个动作、四个子操作**(`op` 选分支)。
 *
 * ```ts
 * { op: 'FEED',  petId, itemId, mobId? }   // 投喂:首次投喂即「登记」⇒ mobId 必填
 * { op: 'TAME',  petId }                   // 驯服:好感达标 + 无主
 * { op: 'BREED', petId, mateId }           // 繁殖:两只都归自己且都达标
 * { op: 'RANCH', petId }                   // ★ 送进牧场(WS-FND-119 的真实入口)
 * ```
 * `petId` 是**非空字符串**(世界侧的生物实例 id),不是内容表编号 ——
 * 与 `mobId`(物种 id)是两层,别混(见 `mobs/spawner.ts` 的 id 规则)。
 */
export interface BreedTameInput {
  /** 子操作:`FEED` / `TAME` / `BREED` / `RANCH`。 */
  op?: unknown;
  /** 宠物 id(非空字符串;缺 ⇒ 拒)。 */
  petId?: unknown;
  /** 物种 id(非空字符串;**首次投喂**必填)。 */
  mobId?: unknown;
  /** 繁殖配对的那一只(`BREED` 必填)。 */
  mateId?: unknown;
  /** 投喂用的那件食物(`FEED` 必填;内容表编号,正整数)。 */
  itemId?: unknown;
}

/** `BUY_ITEM` 的入参(百货店 515 的一件货)。 */
export interface BuyItemInput {
  /** 要买的物品 id(内容表编号,正整数)。 */
  itemId?: unknown;
  /** 件数(正整数;**必填**)。 */
  qty?: unknown;
  /** 客户端请求号(可选幂等键;给了就原样透传)。 */
  orderId?: unknown;
}

/** 柜号只是格坐标，不携带房间、人物或价格写权。 */
export interface MerchantCatalogInput {
  readonly x?: unknown;
  readonly y?: unknown;
  readonly requestRef?: unknown;
}

export interface MerchantShelfBuyInput extends MerchantCatalogInput {
  readonly itemId?: unknown;
  readonly orderId?: unknown;
  /** 上次看见的单价，仅让服务器发现变动并拒绝，不是结算价格。 */
  readonly expectedUnitCoins?: unknown;
}

/** `USE_ALCHEMY_FURNACE` 的入参(站在炼金台上用一份材料)。 */
export interface AlchemyFurnaceInput {
  /** 投进去的材料 id(内容表编号,正整数)。旧形态:只投一件。 */
  itemId?: unknown;
  /** 新形态:一炉 2~4 件材料的 id 数组,同一材料多件就重复写(与 `itemId` / `collect` 三选一)。 */
  itemIds?: unknown;
  /** 取回:只认布尔 `true`(与 `itemId` / `itemIds` 三选一;取回不带 `orderId`)。 */
  collect?: unknown;
  /** 客户端请求号(可选幂等键;世界侧拿它防"同一单炼出第二炉")。 */
  orderId?: unknown;
}

/**
 * `PLACE_AUTOMATION` 的入参 —— **两种形态**:
 * ```
 * { kind, x, y }      组件形态:kind 必须是 wiring 注册表里的名字
 * { itemId, x, y }    播种形态(WS-FND-119):种子 = itemId
 * ```
 * ⚠️ 客户端**不持有 kind 名单**(那是服务端 `wiring/components.ts` 的注册表):
 * 组件形态的 `kind` 由**调用方**(UI 按钮 / 后续面板)给,键盘路径走**播种形态**
 * (只给 `itemId`)—— 硬编码一份 kind 名单就是"第二份实现",而它迟早漂。
 * 两种都不给 ⇒ 入口**明确拒绝**(服务端判序第 4 步也是 `INVALID`)。
 */
export interface PlaceAutomationInput {
  /** 目标格 x / y(整数)。 */
  x?: unknown;
  y?: unknown;
  /** 组件种类名(非空字符串;组件形态必填)。 */
  kind?: unknown;
  /** 播种形态的种子 id(正整数)。 */
  itemId?: unknown;
}

/**
 * `GATHER` 的入参(★ WS-FND-154)—— 只有**目标格**两个整数(键名取自
 * `ActionPayload` 的 `x` / `y`,与 `PLACE_BLOCK` / `BREAK_BLOCK` 同键)。
 *
 * 客户端**不报**「那一格是什么」:快照里没有格子物件数据,而采什么由服务端从
 * 内容表判(§3.1 自然资源的物件,见 `server/src/net/actions/gather.ts`)。
 */
export interface GatherInput {
  /** 目标格 x(整数)。 */
  x?: unknown;
  /** 目标格 y(整数)。 */
  y?: unknown;
}

/**
 * `NPC_TALK` 的入参(★ WS-FND-188)。
 *
 * `npcId` 取**服务端下发的那张表**里的 `id`(`NpcWireDef.id`,
 * 见 `client/src/three/boot.ts` 的 `nearbyNpc`),不是客户端自己编的编号 ——
 * 服务端只认得 `server/src/npc/defs.ts` 里的 id,编一个只会换来一条 INVALID。
 */
export interface NpcTalkInput {
  /** NPC 的稳定 id(非空字符串)。 */
  npcId?: unknown;
}

/**
 * `BOUNTY_BOARD` 的入参(★ WS-FND-266 / 270)。
 *
 * `questId` 取 `LIST` 回执里的 `q<i>_id`(服务端发的任务号),不是客户端自己编的。
 * 「离发布者够不够近」由服务端用权威坐标判,这里不预判(同 `npcTalkRequest` 的口径:预判一次就是第二份距离口径)。
 */
export type BountyBoardOp = 'LIST' | 'ACCEPT' | 'TURN_IN';
export interface BountyBoardInput {
  /** 操作:列板 / 接取 / 交付。 */
  op?: BountyBoardOp;
  /** 任务号(`ACCEPT` / `TURN_IN` 必填;`LIST` 带了也会被丢掉)。 */
  questId?: string;
}

/**
 * `SET_PARTY_MODE` 的入参(★ WS-FND-151)。
 *
 * `partyMode` 是**冻结层 `PARTY_MODES` 的 key**(`BRIDGE_CTF` 等),不是下标 ——
 * 服务端 `net/actions/admin.ts:66` 读的就是 `ctx.payload.partyMode` 并原样交给
 * `setPartyModeBy(actorId, mode: PartyMode)`。
 */
export interface SetPartyModeInput {
  /** 模式 key(非空字符串;合法性由 `ui/party_panel.partyModeIntent` 在选之前拦)。 */
  partyMode?: unknown;
}

/**
 * 动作回执的最小形状 —— 与 `net/session.ts` 的 `ActionResultFrame` **结构兼容**
 * (那边多一个 `t`,结构上无妨),但本文件不 import 它:本层零依赖。
 */
export interface EntryReceipt {
  action: string;
  ok: boolean;
  kind: string;
  reason?: string;
  effect?: Record<string, unknown>;
}

/* ═══════════════════════════ 2. 入参守卫(纯) ═══════════════════════════ */

/** 有限数(服务端 `numField` 同一判据)。 */
function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 整数(内容表 id / 格坐标 / 件数都是整数)。 */
function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

/**
 * 背包明细 `{ "物品id": 数量 }` —— 与 `craft.ts` 的 `stockField` **同一判据**
 * (键能转成整数、值必须是有限数;数组与 null 都不算)。
 *
 * ⚠️ 这是唯一一处"照抄服务端判据"的地方,而它只是**三行守卫**、不是会漂的判定;
 * 真正的配方匹配与扣减仍在内容层(`matchRecipeByTags`),不在客户端。
 */
function isDetail(v: unknown): v is Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!Number.isInteger(Number(k))) return false;
    if (typeof n !== 'number' || !Number.isFinite(n)) return false;
  }
  return true;
}

/* ═══════════════════════════ 3. 六个构建器(纯函数) ═══════════════════════════ */

/**
 * `CRAFT` —— 合成一份产物。
 *
 * ⚠️ `have` **是必填**,不是我们苛刻:服务端 `craft.ts` 没有别的读口
 *    (`authoritativeItemTotal()` 只给总量,`inventoryDetailOf()` 恒 `null`),
 *    缺了它就回 `INVALID`"需要 have"。与其发一条注定被拒的报文,
 *    不如在入口就说清楚 —— 这才是"不发 + 有话说"。
 */
export function craftRequest(input: CraftInput): BuildOutcome {
  if (!isInt(input.itemId)) {
    return { ok: false, reason: 'CRAFT 需要 itemId(整数:内容表里的可合成产物)' };
  }
  if (!isDetail(input.have)) {
    return {
      ok: false,
      reason: 'CRAFT 需要 have(背包明细:{ "物品id": 数量 })'
        + ' —— 服务端没有按物品明细的读口,明细只能由客户端给(见 server/src/net/actions/craft.ts)',
    };
  }
  return {
    ok: true,
    request: { action: 'CRAFT', payload: { itemId: input.itemId, have: { ...input.have } } },
  };
}

/** `SLEEP` —— 上床睡觉。服务端 `ActionPayload` 对它**没有**任何字段 ⇒ 空载荷。 */
export function sleepRequest(): BuildOutcome {
  return { ok: true, request: { action: 'SLEEP', payload: {} } };
}

/** 开箱的共用构建器 —— 两个动作的差别**只有动作名**(容器由服务端那一侧选)。 */
function chestBuild(action: 'OPEN_CHEST' | 'USE_OWN_CHEST', input: ChestInput): BuildOutcome {
  if (!isNum(input.x) || !isNum(input.y)) {
    return { ok: false, reason: `${action} 需要 x / y(数字:目标箱子的格坐标)` };
  }
  const payload: Record<string, unknown> = { x: input.x, y: input.y };
  if (input.itemId !== undefined) {
    if (!isInt(input.itemId)) {
      return { ok: false, reason: `${action} 的 itemId 必须是整数(内容表里的物品 id)` };
    }
    payload.itemId = input.itemId;
  }
  if (input.count !== undefined) {
    /* `count` 的**符号**是方向(正 = 存入 / 负 = 取出),0 与非整数服务端一律拒。
       ⇒ 在入口就拦,省掉一条注定 `INVALID` 的往返。 */
    if (!isInt(input.count) || input.count === 0) {
      return { ok: false, reason: `${action} 的 count 必须是非零整数(正 = 存入 / 负 = 取出)` };
    }
    if (payload.itemId === undefined) {
      /* 服务端的判序是"先看 itemId":没有 itemId 就当**只打开看**,`count` 被忽略。
         静默忽略会让玩家以为存了/取了 —— 故在入口就明确拒绝。 */
      return {
        ok: false,
        reason: `${action} 给了 count 却没给 itemId ⇒ 服务端只会"打开看"并忽略 count`,
      };
    }
    payload.count = input.count;
  }
  return { ok: true, request: { action, payload } };
}

/** `OPEN_CHEST` —— 动那一格的**公共**内容(全房共享一份)。 */
export function openChestRequest(input: ChestInput): BuildOutcome {
  return chestBuild('OPEN_CHEST', input);
}

/** `USE_OWN_CHEST` —— 动那一格里**自己**的私有抽屉(别人看不到也拿不到)。 */
export function useOwnChestRequest(input: ChestInput): BuildOutcome {
  return chestBuild('USE_OWN_CHEST', input);
}

/**
 * `START_PARTY` —— 把房间**已选**的模式开成一局(本动作不改模式)。
 *
 * 不给 `partyMode` 就不带这个键:服务端的核对是"给了才比",
 * 而客户端此刻未必拿得到 `state.meta.partyMode` ⇒ 不知道就别声称。
 */
export function startPartyRequest(input: PartyInput = {}): BuildOutcome {
  const echo = input.partyMode;
  if (echo !== undefined && (typeof echo !== 'string' || echo.length === 0)) {
    return {
      ok: false,
      reason: 'START_PARTY 的 partyMode 若给出必须是非空字符串(它只是与房间已选模式的回声核对)',
    };
  }
  const payload: Record<string, unknown> = {};
  if (echo !== undefined) payload.partyMode = echo;
  return { ok: true, request: { action: 'START_PARTY', payload } };
}

/**
 * `USE_ITEM` —— 对某个目标用掉背包里的**一件**(TASK-99)。
 *
 * `itemId` 必须是**正整数**:服务端 `itemId` 是内容表编号,`0` / 负数 / 小数 /
 * 字符串在那边一律 `INVALID` ⇒ 在入口就拦,省掉一条注定被拒的往返。
 *
 * `targetId` **可选**,省略 = 对自己用。⚠️ 省略时**整个键不出现**(不写 `targetId: undefined`):
 * 本层的载荷会被**逐键**读(判据比对键集合、`ActionEntry.submit` 再展开一次),
 * 挂一个 `undefined` 就在键集合里多出一个键 ⇒ "键不存在"这条性质当场失真;
 * 而服务端认的 `targetId` 只有两种形态:**非空字符串**,或**根本没有这个键**。
 * (给了空串/非字符串则**明确拒绝** —— 那会被读成"有目标但解析不出来",
 * 把「对自己用」变成「目标非法」,两种结果差得很远。)
 */
export function useItemRequest(input: UseItemInput = {}): BuildOutcome {
  if (!isInt(input.itemId) || input.itemId <= 0) {
    return { ok: false, reason: 'USE_ITEM 需要 itemId(正整数:内容表里的物品 id)' };
  }
  const payload: Record<string, unknown> = { itemId: input.itemId };
  if (input.targetId !== undefined) {
    if (typeof input.targetId !== 'string' || input.targetId.length === 0) {
      return {
        ok: false,
        reason: 'USE_ITEM 的 targetId 若给出必须是非空字符串(目标玩家 id);'
          + '想对自己用就**别给**这个键,别给空串',
      };
    }
    payload.targetId = input.targetId;
  }
  return { ok: true, request: { action: 'USE_ITEM', payload } };
}

/* ── ★ 第十轮(WS-FND-138):四个补入口的构建器 ──
 *
 * 与上面六个**同一条纪律**:
 *   1 载荷键逐条取自 `ActionPayload`(不发明协议);
 *   2 省掉某个键时**整个键不出现**(不写 `undefined`:线上会多一个 `null`);
 *   3 参数不对 ⇒ 在入口就拒并给**可读**理由,绝不发一条注定被拒的报文。
 */

/**
 * `BREED_TAME` —— 投喂 / 驯服 / 繁殖 / 送进牧场(由 `op` 选分支)。
 *
 * 为什么在这里就把 `op` 的分支校验做完:`op` 打错时服务端回的是
 * 「需要 op(FEED / TAME / BREED / RANCH;实测 …)」—— 那句话在**按键当场**说出来
 * 比等一趟往返有用得多,而且省掉一条注定 `INVALID` 的报文。
 */
export function breedTameRequest(input: BreedTameInput = {}): BuildOutcome {
  const op = input.op;
  if (typeof op !== 'string' || !CLIENT_TAME_OPS.includes(op)) {
    return {
      ok: false,
      reason: `BREED_TAME 需要 op(${CLIENT_TAME_OPS.join(' / ')})=喂/驯/繁/牧;实测 ${JSON.stringify(op)}`,
    };
  }
  if (typeof input.petId !== 'string' || input.petId.length === 0) {
    return {
      ok: false,
      reason: 'BREED_TAME 需要 petId(非空字符串:**离你最近的生物实例 id**,不是物种 id)'
        + ' —— 附近没有生物时按 1 无从驯养,先走过去',
    };
  }
  const payload: Record<string, unknown> = { op, petId: input.petId };
  if (input.mobId !== undefined) {
    if (typeof input.mobId !== 'string' || input.mobId.length === 0) {
      return { ok: false, reason: 'BREED_TAME 的 mobId 若给出必须是非空字符串(物种 id)' };
    }
    payload.mobId = input.mobId;
  }
  if (input.mateId !== undefined) {
    if (typeof input.mateId !== 'string' || input.mateId.length === 0) {
      return { ok: false, reason: 'BREED_TAME 的 mateId 若给出必须是非空字符串(配偶的生物实例 id)' };
    }
    payload.mateId = input.mateId;
  }
  /* `FEED` 的 `itemId` 是**必填**:服务端 `breed_tame.ts` 的 FEED 分支第一句就是
     「FEED 需要 itemId(整数,内容表里的食物)」⇒ 缺了不发,理由在入口给。 */
  if (op === 'FEED' && !isInt(input.itemId)) {
    return {
      ok: false,
      reason: 'BREED_TAME 的 FEED 需要 itemId(整数:投喂的食物)'
        + ' —— 客户端用「最近物品」,还没有就先按 E 拆一块或 F 捡一件',
    };
  }
  if (input.itemId !== undefined) {
    if (!isInt(input.itemId) || input.itemId <= 0) {
      return { ok: false, reason: 'BREED_TAME 的 itemId 必须是正整数(内容表里的物品 id)' };
    }
    payload.itemId = input.itemId;
  }
  /* `BREED` 的 `mateId` 同样必填:服务端那一支要两只宠物,缺一只就没得判。 */
  if (op === 'BREED' && payload.mateId === undefined) {
    return { ok: false, reason: 'BREED_TAME 的 BREED 需要 mateId(配偶的生物实例 id)' };
  }
  return { ok: true, request: { action: 'BREED_TAME', payload } };
}

/**
 * `BUY_ITEM` —— 在无人自助售货摊(515)上买货。
 *
 * `qty` **必填**:服务端 `buy_item.ts` 的判序第 4 步对缺失/非正整数的 `qty`
 * 直接 `INVALID`(注释原文「缺省不等于 1,缺了就是 INVALID」)⇒ 本层不替它猜 1。
 */
export function buyItemRequest(input: BuyItemInput = {}): BuildOutcome {
  if (!isInt(input.itemId) || input.itemId <= 0) {
    return {
      ok: false,
      reason: 'BUY_ITEM 需要 itemId(正整数:内容表里的物品 id)'
        + ' —— 客户端用「最近物品」,还没有就先按 E 拆一块或 F 捡一件',
    };
  }
  if (!isInt(input.qty) || input.qty <= 0) {
    return { ok: false, reason: 'BUY_ITEM 需要 qty(正整数:买几件;服务端对缺省的单位置直接拒)' };
  }
  const payload: Record<string, unknown> = { itemId: input.itemId, qty: input.qty };
  if (input.orderId !== undefined) {
    if (typeof input.orderId !== 'string' || input.orderId.length === 0) {
      return { ok: false, reason: 'BUY_ITEM 的 orderId 若给出必须是非空字符串(幂等请求号)' };
    }
    payload.orderId = input.orderId;
  }
  return { ok: true, request: { action: 'BUY_ITEM', payload } };
}

/** 两种柜台报文和柜台回执统一使用这一个有长度上限的关联号。 */
export function isMerchantRequestRef(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length >= 1 && raw.length <= 64 && !/[^A-Za-z0-9_-]/.test(raw);
}

function merchantCellNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function merchantCounterOf(input: MerchantCatalogInput): { x: number; y: number; requestRef: string } | null {
  const { x, y, requestRef } = input;
  return merchantCellNumber(x) && merchantCellNumber(y) && isMerchantRequestRef(requestRef)
    ? { x, y, requestRef } : null;
}

/** 旧服务器看不到顶层 itemId/qty，不能把新查看请求或新购单当成旧购买。 */
export function merchantCatalogRequest(input: MerchantCatalogInput = {}): BuildOutcome {
  const counter = merchantCounterOf(input);
  if (counter === null) return { ok: false, reason: '柜台位置或查看编号无效' };
  return { ok: true, request: { action: 'BUY_ITEM', payload: { storefront: { op: 'CATALOG', ...counter } } } };
}

export function merchantShelfBuyRequest(input: MerchantShelfBuyInput = {}): BuildOutcome {
  const counter = merchantCounterOf(input);
  const { itemId, orderId, expectedUnitCoins } = input;
  if (counter === null || !merchantCellNumber(itemId) || itemId === 0 ||
      !isMerchantRequestRef(orderId) || !merchantCellNumber(expectedUnitCoins) || expectedUnitCoins === 0) {
    return { ok: false, reason: '柜台购单缺少柜号、商品、订单号或有效报价' };
  }
  return { ok: true, request: { action: 'BUY_ITEM', payload: {
    storefront: { op: 'BUY', ...counter, itemId, qty: 1, orderId, expectedUnitCoins },
  } } };
}

/**
 * `USE_ALCHEMY_FURNACE` —— 站在炼金台上投一份材料。
 *
 * 站位由**服务端**判(它读 `lastRoomEffects[].roomKey` 的 `ALCHEMY_LAB`),
 * 客户端**不报坐标**:报了也没人读,而"报一个没人读的字段"会让后来者以为它是契约。
 */
export function useAlchemyFurnaceRequest(input: AlchemyFurnaceInput = {}): BuildOutcome {
  /* 取回:只认布尔 true;和投料键混着给是在猜,不猜,入口就拒。 */
  if (input.collect === true) {
    if (input.itemId !== undefined || input.itemIds !== undefined || input.orderId !== undefined) {
      return { ok: false, reason: 'USE_ALCHEMY_FURNACE 的 collect 不能和 itemId / itemIds / orderId 同时给(取回就只取回)' };
    }
    return { ok: true, request: { action: 'USE_ALCHEMY_FURNACE', payload: { collect: true } } };
  }
  /* 新形态:一炉 2~4 件,同 id 重复表示多件。 */
  if (input.itemIds !== undefined) {
    if (input.itemId !== undefined) {
      return { ok: false, reason: 'USE_ALCHEMY_FURNACE 的 itemId 与 itemIds 只能给一个' };
    }
    const ids = input.itemIds;
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4 || !ids.every((v) => isInt(v) && v > 0)) {
      return { ok: false, reason: 'USE_ALCHEMY_FURNACE 的 itemIds 必须是 2~4 个正整数(同一材料多件就重复写)' };
    }
    const payload: Record<string, unknown> = { itemIds: [...ids] };
    if (input.orderId !== undefined) {
      if (typeof input.orderId !== 'string' || input.orderId.length === 0) {
        return { ok: false, reason: 'USE_ALCHEMY_FURNACE 的 orderId 若给出必须是非空字符串(幂等请求号)' };
      }
      payload.orderId = input.orderId;
    }
    return { ok: true, request: { action: 'USE_ALCHEMY_FURNACE', payload } };
  }
  if (!isInt(input.itemId) || input.itemId <= 0) {
    return {
      ok: false,
      reason: 'USE_ALCHEMY_FURNACE 需要 itemId(正整数:投进炼金台的材料 id)'
        + ' —— 客户端用「最近物品」,还没有就先按 E 拆一块或 F 捡一件',
    };
  }
  const payload: Record<string, unknown> = { itemId: input.itemId };
  if (input.orderId !== undefined) {
    if (typeof input.orderId !== 'string' || input.orderId.length === 0) {
      return { ok: false, reason: 'USE_ALCHEMY_FURNACE 的 orderId 若给出必须是非空字符串(幂等请求号)' };
    }
    payload.orderId = input.orderId;
  }
  return { ok: true, request: { action: 'USE_ALCHEMY_FURNACE', payload } };
}

/**
 * `PLACE_AUTOMATION` —— 在某一格落一件自动化件(组件形态)或播一颗种子(播种形态)。
 *
 * ⚠️ 组件形态的 `kind` **不由本层核对合法性**(注册表在服务端
 * `wiring/components.ts` 的 `hasComponentKind`)—— 客户端只能把调用方给的名字
 * 原样送上,由服务端回一句话。硬编码名单 = 第二份实现,且必然与服务端漂。
 */
export function placeAutomationRequest(input: PlaceAutomationInput = {}): BuildOutcome {
  if (!isInt(input.x) || !isInt(input.y)) {
    return { ok: false, reason: 'PLACE_AUTOMATION 需要 x / y(整数:目标格坐标)' };
  }
  const hasKind = typeof input.kind === 'string' && input.kind.length > 0;
  const hasItem = isInt(input.itemId) && input.itemId > 0;
  if (input.kind !== undefined && !hasKind) {
    return { ok: false, reason: 'PLACE_AUTOMATION 的 kind 若给出必须是非空字符串(注册表里的种类名)' };
  }
  if (input.itemId !== undefined && !hasItem) {
    return {
      ok: false,
      reason: 'PLACE_AUTOMATION 的 itemId 若给出必须是正整数(播种形态的种子 id)'
        + ' —— 客户端用「最近物品」,还没有就先按 E 拆一块或 F 捡一件',
    };
  }
  if (!hasKind && !hasItem) {
    return {
      ok: false,
      reason: 'PLACE_AUTOMATION 需要 kind(组件形态)或 itemId(播种形态)**至少一种**'
        + ' —— 两种都没有时服务端回 INVALID(判序第 4 步),别发',
    };
  }
  const payload: Record<string, unknown> = { x: input.x, y: input.y };
  if (hasKind) payload.kind = input.kind;
  if (hasItem) payload.itemId = input.itemId;
  return { ok: true, request: { action: 'PLACE_AUTOMATION', payload } };
}

/**
 * `GATHER` —— 采**面前那格**上的可采集物(★ WS-FND-154)。
 *
 * 为什么在入口就要求**整数格**:服务端拿 `Math.floor(x)` 去查格上物件,而浮点坐标
 * (如 12.53)与「玩家以为的那一格」可能差一格 —— 与 `placeAutomation` 的端口必须走
 * `cellUnder` 是同一个理由(修一次,两处同口径)。
 *
 * ⚠️ 本层**不判**那一格能不能采:可采集性(内容表类别)/ 工具族 / 距离三件事只在
 *   `server/src/net/actions/gather.ts` 一处判。客户端替它猜 = 第二份实现,且客户端
 *   快照里**没有**格子物件数据(猜也猜不出来)。
 */
export function gatherRequest(input: GatherInput = {}): BuildOutcome {
  if (!isInt(input.x) || !isInt(input.y)) {
    return { ok: false, reason: 'GATHER 需要 x / y(整数:目标格坐标,取你面前那格)' };
  }
  return { ok: true, request: { action: 'GATHER', payload: { x: input.x, y: input.y } } };
}

/**
 * `NPC_TALK` —— 与身边那个 NPC 说话(★ WS-FND-188)。
 *
 * ## 本层只做一件事:把 `npcId` 原样送上
 * 「附近有没有人」「够不够近」由**两端各自**判:客户端判是为了给 HUD 那一行提示
 * (`three/boot.ts` 的 `nearbyNpc`),服务端判是**授权**(`net/actions/npc_talk.ts`
 * 用权威坐标重算)。⇒ 这里不预判"能不能说" —— 预判一次就是第二份距离口径,
 * 而两份距离口径的偏差只表现为"按了没反应"。
 */
export function npcTalkRequest(input: NpcTalkInput = {}): BuildOutcome {
  const id = input.npcId;
  if (typeof id !== 'string' || id.length === 0) {
    return {
      ok: false,
      reason: 'NPC_TALK 需要 npcId(非空字符串:服务端下发的那张 NPC 表里的 id)',
    };
  }
  return { ok: true, request: { action: 'NPC_TALK', payload: { npcId: id } } };
}

/**
 * `BOUNTY_BOARD` —— 悬赏板:列板 / 接取 / 交付(★ WS-FND-266 / 270)。
 *
 * ## 本层只做三件事
 * 1 `op` 只认三种(大小写敏感),别的在客户端就拒,不发一条注定 INVALID 的报文;
 * 2 `LIST` 只带 `op`:服务端 `LIST` 不看 `questId`,带了只会让回执对账变难,所以多余的被丢掉;
 * 3 `ACCEPT` / `TURN_IN` 必须带非空 `questId`,缺了在这里就拒。
 * 「离发布者够不够近」「发布者是谁」由服务端按权威坐标与板端口判(`net/actions/bounty_board.ts`),
 * 这里不预判 —— 预判一次就是第二份距离口径(同 `npcTalkRequest`)。
 */
export function bountyBoardRequest(input: BountyBoardInput = {}): BuildOutcome {
  const op = input.op;
  if (op !== 'LIST' && op !== 'ACCEPT' && op !== 'TURN_IN') {
    return { ok: false, reason: 'BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)' };
  }
  if (op === 'LIST') return { ok: true, request: { action: 'BOUNTY_BOARD', payload: { op } } };
  const id = input.questId;
  if (typeof id !== 'string' || id.length === 0) {
    return { ok: false, reason: `BOUNTY_BOARD ${op} 需要 questId(非空字符串:LIST 回执里的 q<i>_id)` };
  }
  return { ok: true, request: { action: 'BOUNTY_BOARD', payload: { op, questId: id } } };
}

/**
 * `SET_PARTY_MODE` —— **设模式**(改的是全房"这一局玩什么",不是开局)。
 *
 * ## 与 `START_PARTY` 的分工(别弄反)
 * ```
 * SET_PARTY_MODE  设模式:写 state.meta.partyMode(影响全房,含正在跑的那局)
 * START_PARTY     开局   :只把**房间已选**的模式开成一局(`V` 走的是这条)
 * ```
 * 服务端两条都有执行层(`server/src/net/actions/start_party.ts` 的文件头逐字写着),
 * 客户端此前**零入口** —— 缺的不是一行转发,而是 `ui/party_panel.ts` 那块选择器。
 *
 * ⚠️ 本层**不核对 key 是否合法**(词表在冻结层,选择器已经拦过):把"非法 key"
 * 在这里判一遍就是第二份实现,而与冻结层漂了没人会知道。
 * 权限(OWNER/ADMIN)也**不在这里判** —— 那是服务端 `authorize` 的事,
 * 被拒时会回一条带理由的 `PERMISSION` 回执。
 */
export function setPartyModeRequest(input: SetPartyModeInput = {}): BuildOutcome {
  const mode = input.partyMode;
  if (typeof mode !== 'string' || mode.length === 0) {
    return {
      ok: false,
      reason: 'SET_PARTY_MODE 需要 partyMode(冻结层 PARTY_MODES 的模式 key,如 BRIDGE_CTF)',
    };
  }
  return { ok: true, request: { action: 'SET_PARTY_MODE', payload: { partyMode: mode } } };
}

/* ═══════════════════════════ 4. 回执 → 玩家能读的一句话(纯) ═══════════════════════════ */

/** 动作的**显示名**(只影响文案,不影响协议)。 */
const LABELS: Readonly<Record<string, string>> = {
  CRAFT: '合成',
  SLEEP: '睡觉',
  OPEN_CHEST: '开公共箱',
  USE_OWN_CHEST: '开自己的箱',
  START_PARTY: '派对开局',
  USE_ITEM: '使用道具',
  /* ★ 第十轮(WS-FND-138):四个补入口的动作也要有**玩家读到的名字** ——
     否则被拒时状态行会显示原始动作名(`BUY_ITEM ✗ ...`),对玩家等于没提示。 */
  BREED_TAME: '驯养',
  BUY_ITEM: '购买',
  USE_ALCHEMY_FURNACE: '炼金台',
  PLACE_AUTOMATION: '放自动化件',
  /* ★ WS-FND-154:采集。没有这一行,被拒时状态行会显示原始动作名 `GATHER ✗ ...`。 */
  GATHER: '采集',
  /* ★ WS-FND-904:拆方块的回执。没有这一行,状态行会显示原始动作名 `BREAK_BLOCK ✓ ...`。 */
  BREAK_BLOCK: '拆除',
  /* ★ WS-FND-151:模式面板选完模式后,回执那一行读作「派对模式 → 已发」/「派对模式 ✗ ...」 */
  SET_PARTY_MODE: '派对模式',
  /* ★ WS-FND-188:与 NPC 说话。没有这一行,被拒时状态行会显示原始动作名
     (`NPC_TALK ✗ ...`),对玩家等于没提示。 */
  NPC_TALK: '与 NPC 说话',
  /* ★ WS-FND-266 / 270:悬赏板。没有这一行,被拒时状态行会显示原始动作名(`BOUNTY_BOARD ✗ ...`)。 */
  BOUNTY_BOARD: '悬赏板',
};

/** 把载荷压成一小段可读文本(对象/数组跳过 —— 一行 HUD 塞不下嵌套明细)。 */
function inlinePayload(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || (typeof v === 'object' && v !== null)) continue;
    parts.push(`${k}=${String(v)}`);
  }
  return parts.length === 0 ? '' : ` (${parts.join(' ')})`;
}

/**
 * 回执语境(WS-FND-332,G38):回执本身是服务端的事,「这件产物对主线意味着什么」是客户端才知道的,所以由调用方以**可选入参**递进来。
 * 本文件保持零 import(类别查询在 `net/item_tool_flag.ts#toolFlagOf`,主线步号来自 `main.ts` 里的 `mainlineView`),
 * 没有相应的可信语境时，仍走原回执文案。
 */
export interface ReceiptContext {
  /** 主线当前步号;还没收到主线帧 / 不知道 ⇒ `undefined`(只有恰好是整数 2 才会触发提示)。 */
  mainlineStep?: number;
  /** 产物是不是工具:`true` / `false`;内容表里不认识 ⇒ `undefined`(不知道就不替它说「不是工具」)。 */
  isTool?: (itemId: number) => boolean | undefined;
  /** Optional catalogue lookup admitted only by the current ordinary receipt's owner. */
  craftProductName?: (itemId: number) => string | undefined;
}

/**
 * 主线第 2 步在服务端只认 `ItemCategory.TOOL`(`server/src/quests/mainline.ts#isTool`):合成了精刨松木板(#151)不推进,
 * 玩家只看到 `合成 ✓ (itemId=151 produced=2)`,不知道为什么没动(G38)。措辞与 `ui/mainline_hud.ts` 第 2 步两张表同口吻(都说「工具」),
 * 举例的「斧 / 镐」在内容表里确有以这两个字结尾的工具(332-7 钉着),不写内容表里没有的物品名。
 */
const NOT_TOOL_HINT = '这件不是工具,主线第 2 步要造一件工具(斧 / 镐之类)';
/**
 * 黄铜金属锭(#155)是新手指引一路带着玩家做出来的(`ui/first_pick_trail.ts`,木匠台词也让做它)。
 * 照着做完还说「这件不是工具」读着像做错了 ⇒ 这一件只说主线还差什么。
 */
const GUIDED_INGOT_ID = 155;
const GUIDED_INGOT_HINT = '主线第 2 步还要另造一件工具(斧 / 镐之类)';

/**
 * 合成成功的回执后面要不要接那一句:主线**正停在第 2 步**、动作是合成、产物确知不是工具,三者同时成立才接(带前导空格);
 * 其余一律空串(不刷屏:别的步、工具、失败回执、别的动作都不加)。入参脏(`itemId` 缺 / 字符串 / NaN / 小数)一律不猜。
 */
function notToolHint(r: EntryReceipt, ctx: ReceiptContext | undefined): string {
  if (ctx === undefined || r.action !== 'CRAFT' || ctx.mainlineStep !== 2 || typeof ctx.isTool !== 'function') return '';
  const id = r.effect?.itemId;
  if (typeof id !== 'number' || !Number.isInteger(id)) return '';
  if (ctx.isTool(id) !== false) return '';
  return ` ${id === GUIDED_INGOT_ID ? GUIDED_INGOT_HINT : NOT_TOOL_HINT}`;
}

/** Render only the ordinary paid CRAFT shape; other result fields keep their old display rules. */
function namedCraftLine(r: EntryReceipt, ctx: ReceiptContext | undefined): string | null {
  const lookup = ctx?.craftProductName, effect = r.effect;
  if (r.action !== 'CRAFT' || r.ok !== true || r.kind !== 'OK' || r.reason !== undefined ||
      typeof lookup !== 'function' || effect === null || typeof effect !== 'object' || Array.isArray(effect) ||
      effect.line !== undefined) return null;
  const { itemId, produced, ...other } = effect;
  const consumed = other.consumed;
  if (typeof itemId !== 'number' || !Number.isSafeInteger(itemId) || itemId <= 0 ||
      typeof produced !== 'number' || !Number.isSafeInteger(produced) || produced <= 0 ||
      consumed === null || typeof consumed !== 'object' || Array.isArray(consumed)) return null;
  const materials = Object.entries(consumed);
  if (!materials.every(([id, n]) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) &&
        typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
      !materials.some(([, n]) => typeof n === 'number' && n > 0)) return null;
  const name = lookup(itemId);
  if (typeof name !== 'string' || name === '' || name.trim() !== name || /[\u0000-\u001f\u007f\u2028\u2029]/.test(name)) return null;
  // The original crown-hammer recipe only adds the product to the bag.
  const hammerHint = itemId === 719 && produced === 1 && materials.length === 2 &&
    materials.every(([id, n]) => (id === '704' && n === 1) || (id === '156' && n === 4))
    ? ' · 本次只入包，不自动装备；Q 仍是放置' : '';
  return ` ${name} ×${produced}${inlinePayload(other)}${hammerHint}`;
}

/** ★ WS-FND-904:采集、拆除的回执说清进包的是什么、几件。原来把 `x= y= objId=` 这些调试字段直接给玩家看。
    进包的就是回执里的 `objId`;背包收不下时 `gained` 为 0、`dropped` 记掉在地上的件数。
    查不到物品名就返回 `null`,走通用写法。 */
function namedPickupLine(r: EntryReceipt, ctx?: ReceiptContext): string | null {
  if (r.action !== 'GATHER' && r.action !== 'BREAK_BLOCK') return null;
  const effect = r.effect ?? {};
  const { objId, gained, dropped } = effect;
  const name = typeof objId === 'number' ? ctx?.craftProductName?.(objId) : undefined;
  if (name === undefined) return null;
  if (typeof gained === 'number' && gained > 0) {
    return ` ${name} ×${gained}${materialPickupPartyTail(r, effect)}`;
  }
  if (typeof dropped === 'number' && dropped > 0) {
    return ` 背包收不下，${name} ×${dropped} 掉在原地${materialPickupPartyTail(r, effect)}`;
  }
  return null;
}

/** The current server's D-11 refusal names a workshop condition, not a member role. */
function isCraftForgeRoomDenial(reason: unknown): boolean {
  if (typeof reason !== 'string') return false;
  const suffix = ')要 505 高级锻造台(站在 FORGE_MASTER 房间里才解锁,见 D-11)⇒ 未消耗任何材料';
  return reason.endsWith(suffix)
    && /^未解锁高级锻造:#[1-9]\d*\([^\u0000-\u001f\u007f\u2028\u2029]+$/u.test(reason.slice(0, -suffix.length));
}

/** Keep a party notice already sent to the actor in the validated original material receipt. */
function materialPickupPartyTail(r: EntryReceipt, effect: Record<string, unknown>): string {
  const { x, y, objId, gained, dropped, gatherMul, tool, note, ...notices } = effect;
  if (r.ok !== true || r.kind !== 'OK' || r.reason !== undefined || Array.isArray(effect) ||
      !['x', 'y', 'objId', 'gained'].every(key => Object.hasOwn(effect, key)) ||
      !isNum(x) || !isNum(y) || !isInt(objId) || objId <= 0 ||
      Object.hasOwn(notices, 'itemId')) return '';
  const has = (key: string): boolean => Object.hasOwn(effect, key);
  if (has('gatherMul') && !isNum(gatherMul)) return '';
  if (has('tool') && (typeof tool !== 'string' || tool === '')) return '';
  const toBag = (gained === 1 || gained === 2) && !has('dropped') && !has('note');
  const toGround = gained === 0 && has('dropped') && (dropped === 1 || dropped === 2) &&
    has('note') && typeof note === 'string' && note !== '';
  return toBag || toGround ? nativePickupPartyTail(notices) ?? '' : '';
}

/** RoomRuntime.withPartyReceipt adds only these scalar bundles to an otherwise unchanged pickup receipt. */
function nativePickupPartyTail(effect: Record<string, unknown>): string | null {
  const notices: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(effect)) {
    switch (key) {
      case 'itemId':
      case 'x':
      case 'y':
        continue;
      case 'partyBroadcast':
      case 'partyEnd':
      case 'partyModeName':
      case 'partyTop3':
      case 'rushGrade':
        if (typeof value !== 'string') return null;
        break;
      case 'partyBroadcastTotal':
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
        break;
      case 'rushScore':
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        break;
      default:
        return null;
    }
    notices[key] = value;
  }
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(notices, key);
  if (has('partyBroadcast') !== has('partyBroadcastTotal') ||
      has('partyEnd') !== has('partyModeName') ||
      (has('partyTop3') && !has('partyEnd')) ||
      has('rushGrade') !== has('rushScore')) return null;
  return inlinePayload(notices);
}

/**
 * 把一次 `actionResult` 回执变成**一行玩家能读的话**。
 *
 * 四种失败分类给四句**不同**的话:`PERMISSION`(越权)与 `INVALID`(参数/状态不对)
 * 对玩家是两件不同的事,混成"操作失败"就等于把服务端的分类丢了。
 * `INVALID` 会把服务端给的 `reason` 带出来 —— 那是**可操作**的信息
 * ("只有站在卧室里才能睡觉" / "材料不足:…" / "格 (3,4) 不是箱子")。
 */
export function describeEntryReceipt(r: EntryReceipt, ctx?: ReceiptContext): string {
  const what = LABELS[r.action] ?? r.action;
  if (r.ok) {
    /* ★ WS-FND-234:服务端在回执 `effect.line` 里带了一句给玩家读的话(如召唤 Boss 的「献上祭品,「…」现身了」)⇒ 只显示它,
       不再把 bossId / altarId / consumed 这类内部键值拼进飘字条(两行封顶下,有用的那句还会被挤掉)。
       不是非空字符串 ⇒ 退回老行为,合成 / 派对 / 急单评级的回执一字不变。失败回执不看它:失败只说失败原因。 */
    const line = r.effect?.line;
    if (typeof line === 'string' && line.trim() !== '') {
      /* ★ WS-FND-396(L6 / G49):搭话回执里有非空白的 `note`(服务端原文,如谢礼放不下时的「背包装不下谢礼,先腾点地方再来交」)⇒ 作前缀 `【note】`。
         它是玩家知道「为什么没交成」的唯一线索(此时 `line` 仍是催办 / 开价句、`turnedIn` 缺席)。
         限定 `NPC_TALK`:别的动作的 `effect.note` 另有含义(如采集的备注),无差别地「有 note 就拼」会把它们拼进飘字 / 状态行;
         限定 `line` 非空:note 只在这个分支里读,`line` 为空仍走下面的老行为。
         片段格式与 `three/boot.ts#npcTalkTextOf` 逐字相同(本文件零 import,两处各写一遍,漂移靠 WS-FND-396 对拍)。 */
      const note = r.action === 'NPC_TALK' ? r.effect?.note : undefined;
      const lead = typeof note === 'string' && note.trim() !== '' ? `【${note.trim()}】` : '';
      return `${what} ✓ ${lead}${line}`;
    }
    // The native pickup receipt confirms one item, not the size or owner of the ground stack.
    const picked = r.effect;
    const pickupName = ctx?.craftProductName;
    if (r.action === 'PICKUP_ITEM' && r.ok === true && r.kind === 'OK' && r.reason === undefined &&
        picked !== null && typeof picked === 'object' && !Array.isArray(picked) &&
        typeof pickupName === 'function' &&
        ['itemId', 'x', 'y'].every(key => Object.prototype.hasOwnProperty.call(picked, key)) &&
        typeof picked.itemId === 'number' && Number.isSafeInteger(picked.itemId) && picked.itemId > 0 &&
        typeof picked.x === 'number' && Number.isFinite(picked.x) &&
        typeof picked.y === 'number' && Number.isFinite(picked.y)) {
      const partyTail = nativePickupPartyTail(picked);
      if (partyTail !== null) {
        const name = pickupName(picked.itemId);
        if (typeof name === 'string' && name !== '' && name.trim() === name &&
            !/[\u0000-\u001f\u007f\u2028\u2029]/.test(name)) return `拾取 ✓ 已捡到「${name}」×1${partyTail}`;
      }
    }
    // A confirmed wheat sow is not a harvest, clock estimate, or claim to the drop.
    const crop = r.effect;
    if (r.action === 'PLACE_AUTOMATION' && r.ok === true && r.kind === 'OK' && r.reason === undefined &&
        crop !== null && crop !== undefined && typeof crop === 'object' && !Array.isArray(crop) &&
        Object.keys(crop).length === 7 && crop.line === undefined &&
        crop.cropId === 123 && crop.seedItemId === 123 && crop.productItemId === 123 &&
        isInt(crop.x) && crop.x >= 0 && isInt(crop.y) && crop.y >= 0 &&
        typeof crop.matureDays === 'number' && Number.isFinite(crop.matureDays) && crop.matureDays > 0 &&
        typeof crop.note === 'string' && crop.note !== '') {
      return '播种 ✓ 已播 1 粒小麦。累计有效生长，成熟后原地落 1 粒，靠近拾取。';
    }
    // The original toast adds a max-HP buff; its actual immediate heal is zero.
    const meal = r.effect;
    if (r.action === 'USE_ITEM' && r.ok === true && r.kind === 'OK' && r.reason === undefined &&
        meal !== null && meal !== undefined && typeof meal === 'object' && !Array.isArray(meal) &&
        Object.keys(meal).length === 5 && meal.line === undefined && meal.itemId === 602 &&
        meal.consumed === 1 && meal.healedHp === 0 && typeof meal.buffs === 'number' &&
        Number.isSafeInteger(meal.buffs) && meal.buffs > 0 && typeof meal.durationSec === 'number' &&
        Number.isSafeInteger(meal.durationSec) && meal.durationSec > 0) {
      return `${what} ✓ 已吃下厚吐司；它提高生命上限，本次没有直接回血。`;
    }
    // The accepted biscuit feed spends one item for affection, not this species' taming progress.
    const feed = r.effect;
    if (r.action === 'BREED_TAME' && r.ok === true && r.kind === 'OK' && r.reason === undefined &&
        feed !== null && feed !== undefined && typeof feed === 'object' && !Array.isArray(feed) &&
        Object.keys(feed).length === 11 && feed.line === undefined &&
        feed.op === 'FEED' && feed.mobId === 'mob_sheep' && feed.itemId === 614 &&
        typeof feed.petId === 'string' && feed.petId !== '' &&
        feed.tamed === false && feed.stage === 'WILD' && feed.fedCount === 0 &&
        typeof feed.requiredFeeds === 'number' && Number.isSafeInteger(feed.requiredFeeds) && feed.requiredFeeds > 0 &&
        typeof feed.affection === 'number' && Number.isSafeInteger(feed.affection) && feed.affection > 0 &&
        feed.feeds === feed.affection &&
        typeof feed.required === 'number' && Number.isSafeInteger(feed.required) && feed.required > 0) {
      return `${what} ✓ 饼干用掉 1 块，云朵绵羊亲密度 ${feed.affection}；驯化仍 ${feed.fedCount}/${feed.requiredFeeds}，请喂黄金小麦。`;
    }
    return `${what} ✓${namedCraftLine(r, ctx) ?? namedPickupLine(r, ctx) ?? inlinePayload(r.effect ?? {})}${notToolHint(r, ctx)}`;
  }
  switch (r.kind) {
    case 'PERMISSION':
      if (r.action === 'CRAFT' && r.ok === false && r.effect === undefined && isCraftForgeRoomDenial(r.reason)) {
        return `${what} ✗ 需要在大师锻造房内合成，材料未扣。`;
      }
      return `${what} ✗ 你没有这个权限`;
    case 'NOT_IMPLEMENTED':
      return `${what} ✗ 服务端还没有这个动作的执行层`;
    case 'ROOM_CLOSED':
      return `${what} ✗ 房间已关闭`;
    case 'INTERNAL':
      /* ★ WS-FND-134(P2):**内部错**必须是独立的一档 —— 修前服务端把
         "执行抛错"回报成 `INVALID`,玩家读到的是"服务端拒绝了,但没给理由"
         或一句参数错的话,于是"我发错了"与"服务端崩了"在现场同形。
         ⚠️ 文案里点名"已记日志":服务端那侧确实会留痕(见 `ws_server.onAction`
         与 `room.colyseus` 的 action-error),玩家据此可以放心报障。 */
      return `${what} ✗ 服务端内部错误(已记日志)${r.reason === undefined ? '' : `:${r.reason}`}`;
    case 'INVALID':
      return `${what} ✗ ${r.reason ?? '服务端拒绝了,但没给理由'}`;
    default:
      return `${what} ✗ 未知回执 ${r.kind}${r.reason === undefined ? '' : `(${r.reason})`}`;
  }
}

/**
 * 触屏上炼金面板自己说人话(`ui/alchemy_panel.ts` 的飘字条),所以炼金的「已发 / ✓」状态串
 * (`炼金台 ✓ (phase=brewing route=discovering jobId=… itemName=null)` 这种键值串)不该再进 HUD 飘字。
 * 触屏 ⇒ 这类状态串换成空串:`main.ts` 里「变了才飘」把空串当一次变化 ⇒ 当前飘字收起;
 * 之后同一句被拒的话(`炼金台 ✗ …`)与空串不同 ⇒ 照样能再飘出来
 * (换成「原样交回上一句」会把「被拒 → 已发 → 同一句被拒」里的第二次拒绝吞掉,而面板对拒绝不说话)。
 * 被拒 / 没发出去 / 别的动作的话、以及桌面(热键 3 没有面板)一字不变。
 *
 * ★ WS-FND-271:悬赏板的状态串(`悬赏板 → 已发 …` / `悬赏板 ✓ …` / `悬赏板 ✗ BOUNTY_TOO_FAR` 等)在触屏与桌面都让位,
 * 因为 20 秒一次的轮询桌面也会跑,不让位就是每 20 秒闪一行键值串,失败时还会把 `BOUNTY_` 英文码原样飘给玩家。
 * 悬赏的人话走 `bountyReceiptOf` 的文案 + `lastNotice` / `noticeSeq`(与炼金面板的 `say` 同一条路),不走这里。
 * 让位只能改在本函数体里:249 钉着 `main.ts` 里 `toastActionOf(` 恰好一处。
 *
 * ⚠️ 「让位」只管飘字这一条路(WS-FND-312 订正):触屏合成面板的状态行读的是原始 `ActionEntry.status`
 * (main.ts 的 `status` 端口,WS-FND-216 钉着那一行),不经过本函数,它的让位走下面的 `panelStatusOf`。
 * 本函数也只拦以显示名「悬赏板」开头的串,不拦以原始动作名 `BOUNTY_BOARD` 开头的(入参被拒那一档)—— 既有行为,WS-FND-312 不改。
 */
export function toastActionOf(status: string, coarse: boolean): string {
  const what = LABELS['USE_ALCHEMY_FURNACE'];
  if (status.startsWith(LABELS['BOUNTY_BOARD']!)) return '';
  return coarse && (status.startsWith(`${what} ✓`) || status.startsWith(`${what} → 已发`)) ? '' : status;
}

/**
 * 入口刚建好、还没有任何动作发生过时的状态文案(`ActionEntry` 的初始值)。
 * 抽成常量是因为 `panelStatusOf` 的调用方需要「从没有过非悬赏状态」时的兜底文案,
 * 两处必须逐字相同,否则面板兜底与入口初始会各说各话(WS-FND-312)。
 */
export const ENTRY_IDLE_STATUS = '动作入口:待命';

/**
 * ★ WS-FND-312:触屏合成面板状态行用的「让位」过滤(G31)。
 *
 * 为什么需要:`ActionEntry.status` 是**全局唯一**的一行,悬赏板每 20 秒轮询一次 `LIST`(`main.ts` 的 `bountyPollDue`),
 * 回执一到它就被改写成 `悬赏板 ✓ (op=LIST n=1 …)`。合成面板的状态行读的就是它(main.ts 的 `status` 端口,
 * WS-FND-216 钉着那一行,不许改),于是玩家刚点出的「合成 ✓」几秒后被悬赏板键值串盖掉,
 * 失败时还会露出 `BOUNTY_TOO_FAR` 这类英文码;悬赏面板可能一次都没开过。
 * `toastActionOf` 只管飘字那一条路,合成面板没经过它,所以这里单独给面板一个过滤。
 *
 * 取舍:悬赏板状态串到达时**保持上一条非悬赏的状态**(`lastShown`),而不是显示空串或悬赏串 ——
 * 面板底部这一行回答的是「我刚才点的合成怎么样了」,悬赏板的轮询不是玩家对合成面板做的事,
 * 它与这个问题无关;保持上一条等于诚实地说「合成面板这边最后发生的事就是它」。
 * 从没有过非悬赏状态时 `lastShown` 由调用方给 `ENTRY_IDLE_STATUS`(入口的初始文案):
 * 它与「没有任何动作发生过」逐字相同,不是空白(空白会让玩家以为面板坏了),也不会暗示发生过什么。
 *
 * 认的是以显示名「悬赏板」开头的串(已发 / ✓ / ✗ 各档),以及以原始动作名 `BOUNTY_BOARD` 开头的串
 * (入参被拒那一档:`submit` 把 `built.reason` 原样当状态,不带显示名)。其他动作的状态串一字不拦。
 * 纯函数:调用方负责把返回值记成下一次的 `lastShown`。
 */
export function panelStatusOf(status: string, lastShown: string): string {
  const yields = status.startsWith(LABELS['BOUNTY_BOARD']!) || status.startsWith('BOUNTY_BOARD');
  return yields ? lastShown : status;
}

/* ═══════════════════════════ 5. 入口(纯逻辑 + 注入端口) ═══════════════════════════ */

/**
 * 动作入口。
 *
 * 它**没有**任何 IO 能力:发不发得出去由 `ports` 回答,怎么发由 `ports` 做。
 * ⇒ 同一份入口逻辑在测试里注一个记录器、在生产里注 `SessionHandle.sendAction`,
 *   两者跑的是**同一段**判定(这正是本仓反复记的"两处都对、合起来不对"的对照面)。
 */
export class ActionEntry {
  private readonly ports: ActionPorts;
  /**
   * ★ WS-FND-332(G38):回执语境读口(可选)。**每次回执到达时现读**,不在构造时捕获:
   * 主线步号会变(第 2 步走到第 3 步后同一件产物就不该再提示),捕获一次等于永远停在构造那一刻的步号。
   * 不给 ⇒ 回执与改前逐字相同。
   */
  private readonly receiptContext: (() => ReceiptContext) | undefined;
  /** 最近一行可读状态(UI 直接显示)。 */
  private statusText = ENTRY_IDLE_STATUS;
  /** 最近真的发出去的那份请求(诊断/自检用,不参与任何判定)。 */
  private lastSent: ActionRequest | null = null;
  /** 真的发出去过几条(断言"没发"用)。 */
  private sends = 0;

  constructor(ports: ActionPorts, receiptContext?: () => ReceiptContext) {
    this.ports = ports;
    this.receiptContext = receiptContext;
  }

  /** 最近一行可读状态。 */
  get status(): string {
    return this.statusText;
  }

  /** 最近真的发出去的请求;从未发出为 `null`。 */
  get lastRequest(): ActionRequest | null {
    return this.lastSent;
  }

  /** 真的发出去过几条。 */
  get sentCount(): number {
    return this.sends;
  }

  /** 合成一份产物。 */
  craft(input: CraftInput): EntryOutcome {
    return this.submit(craftRequest(input));
  }

  /** 上床睡觉。 */
  sleep(): EntryOutcome {
    return this.submit(sleepRequest());
  }

  /** 开公共储物箱(可带 itemId/count 直接存取)。 */
  openChest(input: ChestInput): EntryOutcome {
    return this.submit(openChestRequest(input));
  }

  /** 开自己的储物箱。 */
  useOwnChest(input: ChestInput): EntryOutcome {
    return this.submit(useOwnChestRequest(input));
  }

  /** 派对开局。 */
  startParty(input: PartyInput = {}): EntryOutcome {
    return this.submit(startPartyRequest(input));
  }

  /** 对某个目标用掉一件(省略 `targetId` = 对自己用)。 */
  useItem(input: UseItemInput = {}): EntryOutcome {
    return this.submit(useItemRequest(input));
  }

  /* ── ★ 第十轮(WS-FND-138):四个此前**玩家按不到**的动作 ──
     它们和服务端执行层早就存在,缺的只是这一行:入口方法。
     键位/按钮 → 本方法 → `submit`(三支分流)→ 恰好一条报文。 */

  /** 驯养:投喂 / 驯服 / 繁殖 / 送进牧场(由 `op` 选分支)。 */
  breedTame(input: BreedTameInput = {}, physicalFeedViewBlock?: (input: BreedTameInput) => string | null): EntryOutcome {
    const built = breedTameRequest(input);
    if (built.ok && input.op === 'FEED') {
      const status = physicalFeedViewBlock?.(input);
      if (status != null) {
        this.statusText = status;
        return { sent: false, code: 'WAITING_FOR_VIEW', status, request: null };
      }
    }
    return this.submit(built);
  }

  /** 购买(无人货摊 515 的一件货)。 */
  buyItem(input: BuyItemInput = {}): EntryOutcome {
    return this.submit(buyItemRequest(input));
  }

  /** 当前柜台只读目录。真正结果交给按 requestRef 对账的货架，而非旧买入状态。 */
  merchantCatalog(input: MerchantCatalogInput): EntryOutcome {
    return this.submit(merchantCatalogRequest(input), '查看货架');
  }

  /** 有真实柜台和独立单号时才从货架买一件；不改变数字 2 的旧构建器。 */
  merchantShelfBuy(input: MerchantShelfBuyInput): EntryOutcome {
    return this.submit(merchantShelfBuyRequest(input), '柜台购买');
  }

  /** 炼金台:投一份材料进炉。 */
  useAlchemyFurnace(input: AlchemyFurnaceInput = {}): EntryOutcome {
    const built = useAlchemyFurnaceRequest(input);
    if (!built.ok) return this.submit(built);
    const gate = this.ports.alchemySendGate?.(built.request) ?? null;
    if (gate !== null && 'wait' in gate) {
      this.statusText = gate.wait;
      return { sent: false, code: 'WAITING_FOR_VIEW', status: gate.wait, request: null };
    }
    const out = this.submit(built);
    if (out.sent) gate?.onSent();
    return out;
  }

  /** 落一件自动化件(`kind`)/ 播一颗种子(`itemId`)到某一格。 */
  placeAutomation(input: PlaceAutomationInput = {}): EntryOutcome {
    const built = placeAutomationRequest(input);
    if (built.ok && input.kind === undefined && typeof input.itemId === 'number') {
      const status = this.ports.seedSowViewBlock?.(input);
      if (status != null) {
        this.statusText = status;
        return { sent: false, code: 'WAITING_FOR_VIEW', status, request: null };
      }
    }
    return this.submit(built);
  }

  /**
   * 采集(★ WS-FND-154):采「面前那格」上的**可采集物**(内容表 §3.1 自然资源)。
   *
   * ⚠️ 与 `placeAutomation` 同一条纪律:参数只是**格坐标**,「那一格能不能采」
   * (可采集性 / 工具 / 距离)全在服务端一处判 —— 客户端没有格子物件数据,
   * 替它猜就是第二份实现。
   */
  gather(input: GatherInput = {}): EntryOutcome {
    const block = this.ports.gatherViewBlock?.(input);
    if (block != null) {
      const status = block === 'connection'
        ? '采集 ✗ 未连接(或握手未完成)⇒ 没发出去'
        : `采集未发出：等本次${block === 'position' ? '人物位置' : '目标地形'}同步后再按`;
      this.statusText = status;
      return { sent: false, code: block === 'connection' ? 'NOT_CONNECTED' : 'WAITING_FOR_VIEW', status, request: null };
    }
    return this.submit(gatherRequest(input));
  }

  /**
   * 与 NPC 说话(★ WS-FND-188):把 `npcId` 送上去,台词随回执的 `effect.line` 回来。
   *
   * ⚠️ 本方法**不判**"附近有没有人":那是**输入层**的事(它才知道玩家在哪、
   * 键位现在归谁)—— 见 `main.ts` 的 `T` 分支与 `three/boot.ts#nearbyNpc`。
   * 这里只负责让那一条报文走**同一条**三支分流(参数不对 / 未连接 / 发)。
   */
  npcTalk(input: NpcTalkInput = {}): EntryOutcome {
    return this.submit(npcTalkRequest(input));
  }

  /**
   * 悬赏板:列板 / 接取 / 交付(★ WS-FND-266 / 270)。面板由别的车道接入,本方法只发一条报文,
   * 走同一条三支分流(参数不对 / 未连接 / 恰好发一次)。
   */
  bountyBoard(input: BountyBoardInput = {}): EntryOutcome {
    return this.submit(bountyBoardRequest(input));
  }

  /**
   * 设派对模式(★ WS-FND-151:选择器在 `ui/party_panel.ts`,本方法只发一条报文)。
   *
   * ⚠️ **不是**开局:`START_PARTY` 仍由 `V` 走,那条只开"房间已选"的模式。
   */
  setPartyMode(input: SetPartyModeInput = {}): EntryOutcome {
    return this.submit(setPartyModeRequest(input));
  }

  /**
   * 回执到达 —— 薄绑定把它挂到 `SessionHandle.onActionResult`。
   *
   * `ok === false` 的四种分类都会被翻成**不同**的一句话(见 `describeEntryReceipt`);
   * 返回值就是新的 `status`,调用方不必再读一次 getter。
   */
  onActionResult(r: EntryReceipt): string {
    this.statusText = describeEntryReceipt(r, this.receiptContext?.());
    return this.statusText;
  }

  /** 三条分支:参数不对 ⇒ 不发;未连接 ⇒ 不发;否则**恰好发一次**。 */
  private submit(built: BuildOutcome, label?: string): EntryOutcome {
    if (!built.ok) {
      this.statusText = built.reason;
      return { sent: false, code: 'INVALID_INPUT', status: built.reason, request: null };
    }
    const request = built.request;
    const what = label ?? LABELS[request.action] ?? request.action;

    if (!this.ports.canSend()) {
      const status = `${what} ✗ 未连接(或握手未完成)⇒ 没发出去`;
      this.statusText = status;
      return { sent: false, code: 'NOT_CONNECTED', status, request: null };
    }

    /* ⚠️ 铺平成**一层**(服务端按扁平字段读:`ctx.payload.x` / `ctx.payload.itemId`)。
       顺序是 `{ ...payload, action }`:动作名放在展开**之后**,
       与 `encodeActionUplink` 把 `t` 放在展开之后的纪律一致 ——
       载荷里就算有同名字段也不能覆盖动作名。
       每次触发都新建一份对象 ⇒ 两次触发之间没有共享引用(不串包)。 */
    const accepted = this.ports.sendAction({ ...request.payload, action: request.action });
    if (!accepted) {
      /* 端口说"没写进去"(socket 未开):这**不是**成功,也不假装成功。 */
      const status = `${what} ✗ 链路没写进去(socket 未开)`;
      this.statusText = status;
      return { sent: false, code: 'NOT_CONNECTED', status, request: null };
    }

    this.sends += 1;
    this.lastSent = request;
    const status = `${what} → 已发${inlinePayload(request.payload)}`;
    this.statusText = status;
    return { sent: true, code: 'OK', status, request };
  }
}