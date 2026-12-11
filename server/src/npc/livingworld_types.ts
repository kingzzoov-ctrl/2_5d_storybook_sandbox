/**
 * 活态世界跨车道数据口径:只有类型,没有逻辑。
 *
 * 为什么单独放一个文件:估值与托管(`quests/`)、活态 NPC(`npc/`)、持久化(`db/`)三条车道
 * 并行开发,各自声明同名类型,合并时一定漂移;三方共用这一份,第二波接线就不必逐字段对账。
 * 设计依据:`sword_magic_living_world_plan.md` §4.1(任务字段)与 §6.2(数据表)。
 *
 * 规矩:
 *  - 只许**追加**,不许改名、改类型、删字段;要改请走主代理。
 *  - 不许有任何运行时代码,也不许 import 任何东西 —— 它是三条车道之间唯一的耦合点,必须零依赖。
 *  - 时间一律是**毫秒整数**,由调用方注入 `nowMs`;内核里不读 `Date.now()`、不用 `Math.random()`
 *    (确定性回放是本项目的硬要求)。
 *  - 设计文档 §6.2 列的是核心列;`category`、`acceptedBy`、`progress` 是接线必需的补充列。
 *  - 表名沿用文档:`npcs` / `npc_inventory` / `npc_relations` / `quests` / `quest_escrow` / `world_chronicle`,
 *    外加设计文档 §3.4 提到、§6.2 的清单漏列的冷归档表 `npc_genealogy`;
 *    列名用下划线,与下面驼峰字段一一对应(`issuerNpcId` ↔ `issuer_npc_id`);
 *    带 `Record` / 数组的字段落成 `*_json` 列,序列化时键按字典序,保证同一对象字节一致。
 */

/* ═════════════════════ 枚举口径 ═════════════════════ */

export type NpcStage = 'CHILD' | 'ADULT' | 'RETIRED';

export type NpcClassId = 'SWORDSMAN' | 'MAGE' | 'ALCHEMIST' | 'BLACKSMITH' | 'RANGER' | 'SCHOLAR';

/** 物品 / 报酬品阶 T1..T5(设计文档 §4.2)。 */
export type ItemTier = 1 | 2 | 3 | 4 | 5;

export type QuestSourceType = 'SCRIPTED_STORY' | 'NPC_DYNAMIC';

export type QuestCategory = 'GATHER_DELIVER' | 'HUNT' | 'ESCORT' | 'BUILD_ROOM' | 'CRAFT' | 'EXPLORE';

export type QuestStatus =
  | 'PROPOSED' | 'POSTED' | 'ACCEPTED' | 'READY_TO_TURN_IN' | 'SETTLED' | 'EXPIRED' | 'CANCELLED';

export type RelationTargetType = 'PLAYER' | 'NPC';

/* ═════════════════════ 值对象 ═════════════════════ */

/** 一叠物品;`count` 必须是正整数。 */
export interface ItemStack {
  itemId: number;
  count: number;
}

/** 非实物报酬:技能教学 / 配方传授凭证,按阶位折算价值(设计文档 §4.2.1)。 */
export interface QuestGrant {
  kind: 'SKILL' | 'RECIPE';
  id: string;
  tier: ItemTier;
}

/** 任务目标:只有这几种,服务端才能 100% 确定性校验(设计文档 §4.1)。 */
export type QuestObjective =
  | { type: 'DELIVER_ITEM'; itemId: number; count: number }
  | { type: 'KILL_MOB'; mobId: string; count: number }
  | { type: 'REACH_REGION'; regionId: string }
  | { type: 'BUILD_ROOM'; roomKind: string }
  | { type: 'CRAFT_ITEM'; itemId: number; count: number };

export interface QuestRewards {
  gold: number;
  items: ItemStack[];
  xp: number;
  affinity: number;
  grants: QuestGrant[];
}

/* ═════════════════════ 表行口径(设计文档 §6.2)═════════════════════ */

/** 表 `npcs`。 */
export interface NpcRow {
  npcId: string;
  roomId: string;
  name: string;
  stage: NpcStage;
  /** 无硬上限(设计文档 §1 公理 1);玩家的 Lv.1–30 帽不适用。 */
  level: number;
  xp: number;
  /** 职业 → 熟练经验;可多职业兼修。 */
  classes: Partial<Record<NpcClassId, number>>;
  /** 性格词条(如「慷慨」「精明」)。 */
  traits: string[];
  /** 双亲 npcId;初始名册为空数组。 */
  parents: string[];
  homeRoomId: string | null;
  /**
   * 快脑的可序列化状态(需求向量、当前行为等),内容由 NPC 车道定义。
   * 也是各车道共享的自由字段,**按键分属**:`brain` 归快脑、`breed` 归繁衍,各读各的键、各写各的键。
   * 写回要「读最新行 → 展开旧 `state`、只覆盖自己的键」,整体替换会冲掉别人的键;读到不认识的键或脏值当缺失处理,别抛错。
   */
  state: Record<string, unknown>;
}

/** 表 `npc_inventory`;`meta` 留给词条装备,第一波的 `LivingWorldStore` 不读写它。 */
export interface NpcInventoryRow {
  npcId: string;
  itemId: number;
  count: number;
  meta: Record<string, unknown>;
}

/** 表 `npc_relations`。 */
export interface NpcRelationRow {
  npcId: string;
  targetId: string;
  targetType: RelationTargetType;
  affinity: number;
  trust: number;
  memorySummary: string;
}

/** 表 `quests`:固定主线与动态悬赏共用。 */
export interface QuestRow {
  questId: string;
  roomId: string;
  sourceType: QuestSourceType;
  category: QuestCategory;
  issuerNpcId: string | null;
  /** 发布时发布者的真实等级,用来算 NPC 发奖能力阶位。 */
  issuerLevel: number;
  /** 玩家接取门槛;服务端硬校验。 */
  minPlayerLevel: number;
  difficultyValue: number;
  rewardValue: number;
  maxRewardTier: ItemTier;
  status: QuestStatus;
  objectives: QuestObjective[];
  rewards: QuestRewards;
  /** 接取者 userId;未接取为 null。 */
  acceptedBy: string | null;
  /** 目标下标 → 已完成数量。 */
  progress: Record<string, number>;
  /** 毫秒时间戳;固定主线为 null。 */
  expiresAt: number | null;
}

/** `LivingWorldStore.dynamicQuestStats` 的返回:悬赏提案器与任务序号要的三个聚合量,口径见该方法的注释。 */
export interface DynamicQuestStats {
  dynamicCount: number;
  dynamicLastExpiresAt: number | null;
  maxSeq: number;
}

/** 表 `quest_escrow`:动态任务的报酬托管。一个任务至多一份托管。 */
export interface QuestEscrowRow {
  escrowId: string;
  questId: string;
  npcId: string;
  items: ItemStack[];
  gold: number;
  lockedAt: number;
}

/** 表 `world_chronicle`:世界纪元史册。 */
export interface ChronicleRow {
  eventId: string;
  roomId: string;
  era: string;
  summary: string;
  actors: string[];
  createdAt: number;
}

/** 表 `npc_genealogy`:退隐 / 殁世 NPC 的冷归档(设计文档 §3.4),不常驻内存。 */
export interface NpcGenealogyRow {
  npcId: string;
  roomId: string;
  name: string;
  /** 归档时的等级与职业快照,供日后剧情或后代提及时检索。 */
  level: number;
  classes: Partial<Record<NpcClassId, number>>;
  parents: string[];
  children: string[];
  /** 遗赠清单:只是记录;物品本身必须在归档前由调用方转给继承者(见 `archiveNpc`)。 */
  bequest: ItemStack[];
  archivedAt: number;
  /** 一句话生平。 */
  epitaph: string;
}

/* ═════════════════════ 存储口径(D 车道用 SQLite 实现,Q / N 车道对着它写)═════════════════════ */

/**
 * 活态世界存储。全部**同步**方法(better-sqlite3 / node:sqlite 都是同步 API,
 * 同步也让事务边界一目了然:`atomic` 回调里不许出现 await)。
 * 一切列表按主键字典序返回,保证确定性。
 *
 * 两份实现(`db/livingworld_memory_store.ts` 参考实现、`db/livingworld_sqlite_store.ts`)在**合法输入**上逐行为一致
 * (`tests/WS-FND-211` 差分对拍)。SQLite 一份对**非法输入**更严:下面这些在参考实现里存得进去,在 SQLite 里会抛 ——
 *  - TEXT 参数含 NUL 或孤立代理项 ⇒ `NOT_TEXT`(LLM 文本按 UTF-16 码元 `.slice` 可能切断代理对:按码点截断,或先 `toWellFormed()`);
 *  - 整数列不是安全整数 ⇒ `UNSAFE_INTEGER:<表.列>`;REAL 列不是有限数 ⇒ `UNSAFE_NUMBER:<表.列>`;
 *  - JSON 列里有 NaN / undefined / 稀疏数组的洞 / 非纯对象(Date / Map / Set / 类实例)⇒ `NOT_JSON:<路径>`;
 *  - `adjustNpcItem` 的 `delta` 不是安全整数 ⇒ `BAD_DELTA`,累加越过 2^53-1 ⇒ `COUNT_OVERFLOW`;
 *  - `-0` 一律归一成 `+0`。
 * 主键口径:`npcs.npc_id`、`quests.quest_id` 是**全局**主键,不含 `roomId` —— 不同房间的 id 要调用方自己保证不撞,
 * 撞了就是整行互相覆盖(`upsertNpc` / `upsertQuest` 本来就是整行替换)。
 * 一个 `SqlConnection` 上只建一个 store 实例:`atomic` 的「不可嵌套」标记是实例里的局部变量,两个实例各记各的,互相嵌套查不出来。
 */
export interface LivingWorldStore {
  /**
   * 在**一个事务**里执行 `fn` 并返回它的结果;`fn` 抛错 ⇒ 全部回滚、错误原样重抛。
   * 不可嵌套:嵌套调用抛 `Error('NESTED_ATOMIC')`(嵌套的回滚语义容易写错,
   * 第二波接线都在最外层组合)。
   */
  atomic<T>(fn: () => T): T;

  /* ── NPC ── */
  /**
   * 按 `npcId` 插入或整行替换。
   *  - **整行替换**:`state` 里别的车道写的键(快脑的 `brain`、繁衍的 `breed`)会被一并冲掉 ⇒ 写回要「先 `getNpc` 读最新行 →
   *    只替换自己的键 → 写回」,不要拿手里的旧行去覆盖;
   *  - **不看 `npc_genealogy`**:已归档的 id 再 `upsertNpc`,`npcs` 里会重新长出一行(归档表里那行还在),也就是「复活」。
   *    存储不拦,靠调用方守:`getNpc` 读到 `null`(归档的 NPC 不在 `npcs` 里)或 `stage === 'RETIRED'` 就不要写回。
   */
  upsertNpc(row: NpcRow): void;
  getNpc(npcId: string): NpcRow | null;
  /** 某房间的 NPC;给 `stage` 只返回该阶段。 */
  listNpcs(roomId: string, stage?: NpcStage): NpcRow[];

  /* ── NPC 库存(经济守恒的唯一入口)── */
  /** 只返回 `count > 0` 的叠,按 `itemId` 升序。 */
  npcItems(npcId: string): ItemStack[];
  /**
   * 调整库存并返回调整后的件数。`delta` 是非零整数。
   * 结果 < 0 ⇒ 抛 `Error('INSUFFICIENT_STOCK')` 且不改动(绝不允许透支);结果 = 0 ⇒ 删行。
   */
  adjustNpcItem(npcId: string, itemId: number, delta: number): number;

  /* ── 关系 ── */
  upsertRelation(row: NpcRelationRow): void;
  getRelation(npcId: string, targetId: string): NpcRelationRow | null;

  /* ── 任务 ── */
  /** 按 `questId` 插入或**整行替换**(`questId` 全局唯一,不含 `roomId`)。 */
  upsertQuest(row: QuestRow): void;
  getQuest(questId: string): QuestRow | null;
  /**
   * 某房间的任务;给 `status` 只返回该状态。**不给 `status` 就是读全部历史**(含 SETTLED / EXPIRED / CANCELLED;
   * 没有删除任务的方法,只增不减)⇒ 公告板、过期扫描这类热路径一律带 `status`。
   */
  listQuests(roomId: string, status?: QuestStatus): QuestRow[];
  /**
   * 悬赏提案器与任务序号要的三个聚合量,由存储层一次算出,不把全部历史行读进 JS(`quests` 只增不减,
   * 全表读随历史线性变慢,而提案器每 120 秒在世界 tick 里同步调一次)。口径与「`listQuests(roomId)` 全读后现算」逐位相同:
   *  - `dynamicCount`:本房间 `sourceType === 'NPC_DYNAMIC'` 的行数,**全部状态**(终态行也数;进随机种子,差一个就发另一张单);
   *  - `dynamicLastExpiresAt`:同口径行里 `expiresAt` 非空者的最大值,没有则 `null`(0 与负数是合法值);
   *  - `maxSeq`:本房间**全部来源**的行里,`questId` 以 `idPrefix` 开头、尾巴匹配 `/^\d+$/` 且 `Number.isSafeInteger`
   *    的**数值**最大值,没有则 0(不是字符串序;前缀不当通配符)。
   * 只读(不写、不建表、不登记迁移);缺表时(懒 store)回 `{0, null, 0}`。
   * SQLite 实现的两条路径结果逐位相同(WS-FND-654 / 697 对拍钉着):库里有持久计数表 `quest_counters`(v8,
   * `db/quest_counters.ts`)且该房间的计数行前缀与入参相同 ⇒ 一次主键查找;否则回到单语句聚合全扫。
   * 「没有计数行」不等于「没有任务」(计数行是该房间第一次写任务时才建的),所以不回零。
   */
  dynamicQuestStats(roomId: string, idPrefix: string): DynamicQuestStats;

  /* ── 托管 ── */
  /** 同一 `questId`(或 `escrowId`)已有托管 ⇒ 抛 `Error('ESCROW_EXISTS')`。 */
  putEscrow(row: QuestEscrowRow): void;
  getEscrowByQuest(questId: string): QuestEscrowRow | null;
  /** 删除不存在的托管 ⇒ 抛 `Error('ESCROW_NOT_FOUND')`(借此抓住「重复释放」这类刷物 bug)。 */
  deleteEscrow(escrowId: string): void;

  /* ── 史册 ── */
  appendChronicle(row: ChronicleRow): void;
  /** 最新在前(`createdAt` 降序,再按 `eventId` 降序)。 */
  listChronicle(roomId: string, limit: number): ChronicleRow[];

  /* ── 冷归档 ── */
  /**
   * 把一个 NPC 转入冷归档:**同一事务**内写入归档行并删除它在 `npcs` 里的行。
   * 守恒由机制保证,不靠调用方自觉。拒绝条件**按下面的顺序**检查,先中先抛(两份实现一致,`tests/WS-FND-211` 钉住):
   *  1. 已归档(`npc_genealogy` 里已有这个 id)⇒ 抛 `Error('ALREADY_ARCHIVED')`(即使它又被 `upsertNpc` 带回了 `npcs`);
   *  2. 它不在 `npcs` 里 ⇒ 抛 `Error('NPC_NOT_FOUND')`;
   *  3. 它还有库存 ⇒ 抛 `Error('INVENTORY_NOT_EMPTY')`(遗赠必须先用 `adjustNpcItem` 转走);
   *  4. 它名下还有未结托管 ⇒ 抛 `Error('ESCROW_OUTSTANDING')`。
   * 关系行保留(它们是别人对这位 NPC 的记忆)。
   */
  archiveNpc(row: NpcGenealogyRow): void;
  getGenealogy(npcId: string): NpcGenealogyRow | null;
  /** 最近归档在前(`archivedAt` 降序,再按 `npcId` 降序)。 */
  listGenealogy(roomId: string, limit: number): NpcGenealogyRow[];
}

/* ═════════════════════ 玩家侧端口(第二波由 world_sim 的背包系统实现)═════════════════════ */

/**
 * 任务内核只依赖这个端口碰玩家背包,不直接碰 `world_sim`。
 * 背包容量按负重格计(见 `combat/progression.ts` 的 `carryItemCapacity`),
 * 所以「报酬放不下」是真实会发生的拒绝原因,不是边角情况。
 */
export interface PlayerInventoryPort {
  count(playerId: string, itemId: number): number;
  /** 这些物品整体放得进去吗。 */
  canReceive(playerId: string, items: readonly ItemStack[]): boolean;
  /** 不够 ⇒ 返回 false 且不改动。 */
  take(playerId: string, itemId: number, count: number): boolean;
  give(playerId: string, itemId: number, count: number): void;
}
