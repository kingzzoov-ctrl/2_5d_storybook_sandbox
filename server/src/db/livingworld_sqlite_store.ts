/**
 * 活态世界存储的 SQLite 实现(WS-FND-210 / 211)。
 *
 * 语义以 `livingworld_memory_store.ts` 为准:错误码、排序、读出是副本、`atomic` 回滚与嵌套报错
 * 逐项一致,谁和它不一致谁就是错的(`tests/WS-FND-211` 对两者跑同一组断言并做差分对拍)。
 *
 * ## 连接与事务
 * - 吃的是 `SqlConnection`(同步、单连接),不吃 `SqliteDb`:`SqliteDb` 没有公开带参 `run`,
 *   也拿不到 `changes`,而 `deleteEscrow` 靠影响行数判「不存在」。第二波接线时让 `SqliteDb` 与本 store
 *   共用同一个 `SqlConnection` 对象即可(两者的事务计数器在同一个包装上,不会各算各的)。
 * - `atomic` 用 `BEGIN IMMEDIATE`:开事务就拿写锁,事务中途不会因「先读后升级为写」撞上
 *   SQLITE_BUSY_SNAPSHOT(WAL 下这种失败重试也没用)。代价是它不能放进宿主已经开着的
 *   `conn.transaction()` 里(SQLite 不许 BEGIN 嵌套)⇒ 接线时 `atomic` 必须是最外层事务。
 *   反方向也有坑:在 `atomic` 回调里调 `SqliteDb.transaction()`,better-sqlite3 会自动改用 savepoint,
 *   node:sqlite 适配器不知道外面已经 BEGIN 过,会抛「cannot start a transaction within a transaction」
 *   (实测,两个驱动行为不同)⇒ 回调里写旧表请用 `db.insert / update / delete` 这类不开事务的方法
 *   (与 store 同一连接,随 `atomic` 一起提交或回滚,`tests/WS-FND-210` 有判据)。
 * - `atomic` 之外的多语句方法(`archiveNpc`)用 `SAVEPOINT`:在事务内、事务外都成立 ——
 *   事务外它自己就是一个事务,事务内它是可单独回滚的子事务(失败只撤销自己,外层 `atomic` 照常继续)。
 * - 回调必须同步:`atomic` 返回 Promise 会在它兑现前就 COMMIT,与参考实现一样不许 await。
 * - 性能:批量写必须包进 `atomic`:一次 BEGIN / COMMIT 摊到整批,而不是每条语句各自一次事务。
 *   实测(`tests/WS-FND-210` 的性能用例,Node 22 headless、tmpfs、连接经 `SqliteDb` 设成 WAL + synchronous=NORMAL)
 *   各自提交比单个 atomic 慢约 1.2–1.5×:这个配置下提交不 fsync,差距只是每次事务的固定开销。
 *   裸连接(默认 DELETE 日志 + synchronous=FULL)每次提交都要落盘,差距会大得多,但这一档没实测,不外推。
 *
 * ## 为什么 `adjustNpcItem` 不需要乐观锁
 * 每条写语句自己带 WHERE 条件(扣减要求 `count > 需要量` 或 `count = 需要量`),不是「先读再写」:
 * 单进程内驱动同步、JS 单线程,两次调用之间插不进别的写;就算有别的进程同时写同一个库,
 * 条件也是在写的那一刻由引擎判定,最坏结果是 `INSUFFICIENT_STOCK`,不会透支。
 *
 * ## 文本与数值的保真边界(与内存参考实现的**有意**差异,只出现在不该出现的输入上)
 * 内存参考实现按 JS 值原样保存;SQLite 有存不下的东西,实测如下:
 *  - 字符串里的 NUL:`node:sqlite` 在 NUL 处截断(`'a\0b'` 落库读回 `'a'`);
 *  - 孤立代理项:两个驱动都换成 U+FFFD,而且换出来的个数还不一样;
 *  - `-0`:INTEGER / REAL 列落盘时引擎自己就把它变成 `+0`(node:sqlite 的 SQLite 3.46.1 与 better-sqlite3 的
 *    3.49.2 实测一致),`JSON.stringify(-0)` 也是 `"0"`。
 * 静默截断 / 替换既丢数据,也会让「按 id 查」命中另一行,所以一律在入口拒绝而不是读出来才发现:
 * TEXT 参数(读写一并)含 NUL 或孤立代理项 ⇒ `NOT_TEXT`;整数列非安全整数 ⇒ `UNSAFE_INTEGER:列`;
 * REAL 列非有限数 ⇒ `UNSAFE_NUMBER:列`;JSON 列里的 NaN / undefined / 稀疏数组的洞 / 非纯对象(Date / Map / 类实例)
 * ⇒ `NOT_JSON:路径`;`-0` 在入口再统一成 `+0`
 * (双保险:引擎落盘时本来就会归一,读回的结果与入口归不归一无关;归一的意义是绑给驱动的值不依赖引擎的这个落盘细节,
 * `tests/WS-FND-211` 用包住连接的探针钉住「绑参里没有 -0」)。JSON 列本身不受 NUL / 孤立代理项影响
 * (`JSON.stringify` 会转义它们),无损往返。`tests/WS-FND-211` 的 SQLite 专属判据逐条钉住;
 * 差分对拍的生成器不产生这类输入,所以两个实现在合法输入上逐步一致。
 *
 * ## 排序为什么一部分在 JS 里做
 * 参考实现按 UTF-16 码元序比较 id;SQLite 默认 BINARY 排序是 UTF-8 字节序(= 码点序),
 * 两者只在「增补平面字符(如 emoji)对 U+E000–U+FFFF 字符」时分叉。为了与参考实现逐位一致,
 * id 的并列裁决统一在 JS 里用同一个 `cmpStr` 做;SQL 只负责取候选集(时间序的 LIMIT 仍下推到索引)。
 *
 * 时间都是行里带的字段:这里不读 `Date.now()`、不用 `Math.random()`。
 */

import { originalOrdinaryManagedSqlScope,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from './driver.sqlite.ts';
import { ensureLivingWorldTables } from './livingworld_schema.ts';
import { QUEST_COUNTERS_TABLE, QUEST_COUNTERS_TABLE_EXISTS_SQL, parseQuestSeq } from './quest_counters.ts';
import type {
  ChronicleRow,
  DynamicQuestStats,
  LivingWorldStore,
  NpcGenealogyRow,
  NpcRelationRow,
  NpcRow,
  NpcStage,
  QuestEscrowRow,
  QuestRow,
  QuestStatus,
} from '../npc/livingworld_types.ts';

type Row = Record<string, unknown>;
const connectionOf = new WeakMap<LivingWorldStore, SqlConnection>();

/** Server-side provenance. A wrapper that merely reports a connection is not the native store. */
export function isSqliteLivingWorldStoreOf(store: LivingWorldStore, db: SqlConnection): boolean {
  return connectionOf.get(store) === db;
}

/** 与参考实现同一个比较器:UTF-16 码元序,不用 `localeCompare`(随区域设置变,破坏确定性)。 */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ═════════════════════ 文本参数的闸 ═════════════════════ */

/**
 * SQLite 的 TEXT 存不下的两类字符:NUL(`node:sqlite` 绑参会在 NUL 处截断)与孤立代理项
 * (两个驱动都替换成 U+FFFD,个数还不一样)。带 `u` 标志时 `[\uD800-\uDFFF]` 只匹配**孤立**的代理项,
 * 配成对的增补平面字符(emoji 等)不受影响。
 */
const UNSTORABLE_TEXT = /[\u0000\uD800-\uDFFF]/u;

/**
 * 包一层连接:所有字符串参数(读写一并)先过 `UNSTORABLE_TEXT`。守在连接层一处,而不是散在四十个调用点:
 * 漏掉任何一个,就多一条「被截成另一个 id 去命中别的行」的静默错误路径。
 * JSON 文本不会触发它(`JSON.stringify` 已把这两类字符转义),所以 JSON 列照常无损往返。
 */
function guarded(conn: SqlConnection): SqlConnection {
  const check = (params: readonly unknown[]): void => {
    for (const p of params) {
      if (typeof p === 'string' && UNSTORABLE_TEXT.test(p)) throw new Error('NOT_TEXT');
    }
  };
  return {
    exec: (sql) => conn.exec(sql),
    all: (sql, params) => {
      check(params);
      return conn.all(sql, params);
    },
    get: (sql, params) => {
      check(params);
      return conn.get(sql, params);
    },
    run: (sql, params) => {
      check(params);
      return conn.run(sql, params);
    },
    transaction: (fn) => conn.transaction(fn),
    close: () => conn.close(),
  };
}

/* ═════════════════════ 写入口的数值闸 ═════════════════════ */

/**
 * 整数列写入前的闸:超出 ±(2^53-1) 的数落库后读不回原值(驱动会丢精度或直接抛错),
 * 宁可在写入口就拒绝,也不静默截断。
 */
function int(v: number, field: string): number {
  if (!Number.isSafeInteger(v)) throw new Error(`UNSAFE_INTEGER:${field}`);
  /* -0 统一成 +0:引擎往 INTEGER / REAL 列落盘时本来就会这么做(两个驱动实测一致),这里在绑参前先归一,
     绑给驱动的值就不依赖引擎的这个落盘细节 */
  return v === 0 ? 0 : v;
}

function intOrNull(v: number | null | undefined, field: string): number | null {
  return v === null || v === undefined ? null : int(v, field);
}

/** REAL 列:NaN 会被 SQLite 当成 NULL 而撞 NOT NULL,Infinity 读回来也不是 JSON 能表达的数。 */
function real(v: number, field: string): number {
  if (!Number.isFinite(v)) throw new Error(`UNSAFE_NUMBER:${field}`);
  return v === 0 ? 0 : v;
}

/* ═════════════════════ JSON 列:键递归按字典序,同一对象字节一致 ═════════════════════ */

function toJson(v: unknown, path: string): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string':
      return JSON.stringify(v);
    case 'boolean':
      return v ? 'true' : 'false';
    case 'number':
      /* JSON.stringify 会把 NaN / Infinity 悄悄写成 null,读回来就是另一个值 ⇒ 写入口拒绝 */
      if (!Number.isFinite(v)) throw new Error(`NOT_JSON:${path}`);
      return JSON.stringify(v);
    case 'object': {
      if (Array.isArray(v)) {
        const parts: string[] = [];
        /* 不能用 map:它会跳过稀疏数组的「洞」,join 再把洞拼成空串,落库的是不合法的 JSON,
           之后读这一行(以及整房 listNpcs)全部抛 SyntaxError。按下标逐个取:洞读出来是 undefined,
           由下面的 default 分支按 NOT_JSON 拒绝(structuredClone 能保留洞,JSON 只能写成 null,
           读回来就是另一个值,所以必须在写入口拒绝) */
        for (let i = 0; i < v.length; i += 1) parts.push(toJson(v[i], `${path}[${i}]`));
        return `[${parts.join(',')}]`;
      }
      /* Date / Map / Set / 类实例:structuredClone 能保真,JSON 不能(Map 会静默变成 {}),必须在入口拒绝 */
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw new Error(`NOT_JSON:${path}`);
      const o = v as Row;
      const parts = Object.keys(o)
        .sort(cmpStr)
        .map((k) => `${JSON.stringify(k)}:${toJson(o[k], `${path}.${k}`)}`);
      return `{${parts.join(',')}}`;
    }
    default:
      /* undefined / function / symbol / bigint:JSON.stringify 会丢键或抛错,读回来与写入的对不上 */
      throw new Error(`NOT_JSON:${path}`);
  }
}

/** 读出一律 `JSON.parse` 出全新对象,调用方怎么改都碰不到库里的数据。 */
function fromJson<T>(v: unknown): T {
  return JSON.parse(v as string) as T;
}

/* ═════════════════════ 行 ↔ 列 ═════════════════════ */

const INSERT_NPC = `INSERT OR REPLACE INTO npcs
  (npc_id, room_id, name, stage, level, xp, classes_json, traits_json, parents_json, home_room_id, state_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function npcParams(r: NpcRow): unknown[] {
  return [
    r.npcId, r.roomId, r.name, r.stage, int(r.level, 'npcs.level'), int(r.xp, 'npcs.xp'),
    toJson(r.classes, 'classes'), toJson(r.traits, 'traits'), toJson(r.parents, 'parents'),
    r.homeRoomId ?? null, toJson(r.state, 'state'),
  ];
}

/** Pure byte encoding of the original state column for a state-only CAS.
 * Exactly the codec used by the existing npcParams; no write here. */
export function encodeOriginalLivingWorldNpcState(state: NpcRow['state']): string {
  return toJson(state, 'state');
}

function npcFrom(r: Row): NpcRow {
  return {
    npcId: r['npc_id'] as string,
    roomId: r['room_id'] as string,
    name: r['name'] as string,
    stage: r['stage'] as NpcStage,
    level: r['level'] as number,
    xp: r['xp'] as number,
    classes: fromJson(r['classes_json']),
    traits: fromJson(r['traits_json']),
    parents: fromJson(r['parents_json']),
    homeRoomId: (r['home_room_id'] ?? null) as string | null,
    state: fromJson(r['state_json']),
  };
}

const INSERT_RELATION = `INSERT OR REPLACE INTO npc_relations
  (npc_id, target_id, target_type, affinity, trust, memory_summary) VALUES (?, ?, ?, ?, ?, ?)`;

function relationFrom(r: Row): NpcRelationRow {
  return {
    npcId: r['npc_id'] as string,
    targetId: r['target_id'] as string,
    targetType: r['target_type'] as NpcRelationRow['targetType'],
    affinity: r['affinity'] as number,
    trust: r['trust'] as number,
    memorySummary: r['memory_summary'] as string,
  };
}

const INSERT_QUEST = `INSERT OR REPLACE INTO quests
  (quest_id, room_id, source_type, category, issuer_npc_id, issuer_level, min_player_level,
   difficulty_value, reward_value, max_reward_tier, status, objectives_json, rewards_json,
   accepted_by, progress_json, expires_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function questParams(q: QuestRow): unknown[] {
  return [
    q.questId, q.roomId, q.sourceType, q.category, q.issuerNpcId ?? null,
    int(q.issuerLevel, 'quests.issuer_level'), int(q.minPlayerLevel, 'quests.min_player_level'),
    real(q.difficultyValue, 'quests.difficulty_value'), real(q.rewardValue, 'quests.reward_value'),
    int(q.maxRewardTier, 'quests.max_reward_tier'), q.status,
    toJson(q.objectives, 'objectives'), toJson(q.rewards, 'rewards'),
    q.acceptedBy ?? null, toJson(q.progress, 'progress'), intOrNull(q.expiresAt, 'quests.expires_at'),
  ];
}

function questFrom(r: Row): QuestRow {
  return {
    questId: r['quest_id'] as string,
    roomId: r['room_id'] as string,
    sourceType: r['source_type'] as QuestRow['sourceType'],
    category: r['category'] as QuestRow['category'],
    issuerNpcId: (r['issuer_npc_id'] ?? null) as string | null,
    issuerLevel: r['issuer_level'] as number,
    minPlayerLevel: r['min_player_level'] as number,
    difficultyValue: r['difficulty_value'] as number,
    rewardValue: r['reward_value'] as number,
    maxRewardTier: r['max_reward_tier'] as QuestRow['maxRewardTier'],
    status: r['status'] as QuestStatus,
    objectives: fromJson(r['objectives_json']),
    rewards: fromJson(r['rewards_json']),
    acceptedBy: (r['accepted_by'] ?? null) as string | null,
    progress: fromJson(r['progress_json']),
    expiresAt: (r['expires_at'] ?? null) as number | null,
  };
}

/**
 * `dynamicQuestStats` 的单语句聚合:一次扫描得出三个量,连接上只交出 1 行(不解析 JSON、不建对象、不排序)。
 * 参数顺序:前缀、前缀、前缀、房间(只用匿名 `?`:`node:sqlite` 对 `?NNN` 编号参数的位置绑定有歧义)。
 *
 * `maxSeq` 与 JS 口径(`startsWith` + `/^\d+$/` + `Number.isSafeInteger` + 取数值最大)逐位对应:
 *  - 前缀用 `SUBSTR(...) = ?` 做字节相等,不用 LIKE / GLOB,房间名里的 `_` `%` `*` `[` 因此不会被当通配符;
 *  - 尾巴必须非空且 `NOT GLOB '*[^0-9]*'`:只认 ASCII 十进制数字(`٣`、全角数字、`+7`、`1e3`、`0x20`、换行都被挡在外面);
 *  - 去前导 0 后位数 < 16,或恰为 16 位且 ≤ '9007199254740991'(等长字符串的字典序即数值序)才是安全整数;
 *    不能直接 `CAST`:超过 2^63 的串会饱和成 9223372036854775807,仍大于安全整数;
 *  - 去零后为空(全 0)记 0,与 JS 里 `0 > max` 恒假等价。
 */
const SELECT_DYNAMIC_QUEST_STATS = `SELECT
  COUNT(*) FILTER (WHERE source_type = 'NPC_DYNAMIC') AS dyn_count,
  MAX(expires_at) FILTER (WHERE source_type = 'NPC_DYNAMIC') AS dyn_last,
  MAX(CASE
    WHEN d = '' THEN 0
    WHEN LENGTH(d) < 16 OR (LENGTH(d) = 16 AND d <= '9007199254740991') THEN CAST(d AS INTEGER)
  END) AS max_seq
FROM (
  SELECT source_type, expires_at,
    CASE WHEN tail <> '' AND tail NOT GLOB '*[^0-9]*' THEN LTRIM(tail, '0') END AS d
  FROM (
    SELECT source_type, expires_at,
      CASE WHEN SUBSTR(quest_id, 1, LENGTH(?)) = ? THEN SUBSTR(quest_id, LENGTH(?) + 1) END AS tail
    FROM quests WHERE room_id = ?
  )
)`;

/**
 * 持久计数表(`quest_counters.ts`)的读写。列别名与 `SELECT_DYNAMIC_QUEST_STATS` 的输出一致(`dyn_count` / `dyn_last` /
 * `max_seq`),所以计数行与聚合结果走同一个 `statsFrom`。
 */
const SELECT_QUEST_COUNTER = 'SELECT id_prefix, dyn_count, dyn_last, max_seq FROM quest_counters WHERE room_id = ?';
const UPSERT_QUEST_COUNTER = `INSERT OR REPLACE INTO quest_counters
  (room_id, id_prefix, dyn_count, dyn_last, max_seq) VALUES (?, ?, ?, ?, ?)`;
/** 没有前缀注入的写口无法维护 `max_seq`,只能让该房间的计数行失效(读口回到全扫,下一次带前缀的写再重建)。 */
const DELETE_QUEST_COUNTER = 'DELETE FROM quest_counters WHERE room_id = ?';
/** 覆盖写前读旧行里决定计数的三个键;主键查找。 */
const SELECT_QUEST_COUNT_KEYS = 'SELECT room_id, source_type, expires_at FROM quests WHERE quest_id = ?';

function statsFrom(r: Row | undefined): DynamicQuestStats {
  if (r === undefined) return { dynamicCount: 0, dynamicLastExpiresAt: null, maxSeq: 0 };
  return {
    dynamicCount: Number(r['dyn_count'] ?? 0),
    dynamicLastExpiresAt: r['dyn_last'] === null || r['dyn_last'] === undefined ? null : Number(r['dyn_last']),
    maxSeq: r['max_seq'] === null || r['max_seq'] === undefined ? 0 : Number(r['max_seq']),
  };
}

const INSERT_ESCROW = `INSERT INTO quest_escrow
  (escrow_id, quest_id, npc_id, items_json, gold, locked_at) VALUES (?, ?, ?, ?, ?, ?)`;

function escrowFrom(r: Row): QuestEscrowRow {
  return {
    escrowId: r['escrow_id'] as string,
    questId: r['quest_id'] as string,
    npcId: r['npc_id'] as string,
    items: fromJson(r['items_json']),
    gold: r['gold'] as number,
    lockedAt: r['locked_at'] as number,
  };
}

const INSERT_CHRONICLE = `INSERT INTO world_chronicle
  (event_id, room_id, era, summary, actors_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`;

function chronicleFrom(r: Row): ChronicleRow {
  return {
    eventId: r['event_id'] as string,
    roomId: r['room_id'] as string,
    era: r['era'] as string,
    summary: r['summary'] as string,
    actors: fromJson(r['actors_json']),
    createdAt: r['created_at'] as number,
  };
}

const INSERT_GENEALOGY = `INSERT INTO npc_genealogy
  (npc_id, room_id, name, level, classes_json, parents_json, children_json, bequest_json, archived_at, epitaph)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function genealogyParams(g: NpcGenealogyRow): unknown[] {
  return [
    g.npcId, g.roomId, g.name, int(g.level, 'npc_genealogy.level'),
    toJson(g.classes, 'classes'), toJson(g.parents, 'parents'), toJson(g.children, 'children'),
    toJson(g.bequest, 'bequest'), int(g.archivedAt, 'npc_genealogy.archived_at'), g.epitaph,
  ];
}

function genealogyFrom(r: Row): NpcGenealogyRow {
  return {
    npcId: r['npc_id'] as string,
    roomId: r['room_id'] as string,
    name: r['name'] as string,
    level: r['level'] as number,
    classes: fromJson(r['classes_json']),
    parents: fromJson(r['parents_json']),
    children: fromJson(r['children_json']),
    bequest: fromJson(r['bequest_json']),
    archivedAt: r['archived_at'] as number,
    epitaph: r['epitaph'] as string,
  };
}

/* ═════════════════════ 「最新在前」列表:时间序下推到索引,id 并列在 JS 里裁决 ═════════════════════ */

/**
 * 热路径 SQL。`tests/WS-FND-210` 用 EXPLAIN QUERY PLAN 钉住它们走索引,所以把同一份文本导出,不在测试里另抄一遍
 * (抄一份会漂移:索引被删了,测试还在对着旧文本报绿)。
 */
export const HOT_SQL = {
  chronicleTop: 'SELECT * FROM world_chronicle WHERE room_id = ? ORDER BY created_at DESC LIMIT ?',
  genealogyTop: 'SELECT * FROM npc_genealogy WHERE room_id = ? ORDER BY archived_at DESC LIMIT ?',
  escrowByNpc: 'SELECT 1 FROM quest_escrow WHERE npc_id = ? LIMIT 1',
} as const;

interface LatestSpec<T> {
  /** `WHERE room_id = ? ORDER BY <时间> DESC LIMIT ?` */
  top: string;
  /** `WHERE room_id = ? AND <时间> = ?`:把边界那一组并列行取全 */
  tie: string;
  /** `WHERE room_id = ?`:不限条数 */
  all: string;
  timeCol: string;
  read: (r: Row) => T;
  time: (x: T) => number;
  id: (x: T) => string;
}

const CHRONICLE_LATEST: LatestSpec<ChronicleRow> = {
  top: HOT_SQL.chronicleTop,
  tie: 'SELECT * FROM world_chronicle WHERE room_id = ? AND created_at = ?',
  all: 'SELECT * FROM world_chronicle WHERE room_id = ?',
  timeCol: 'created_at',
  read: chronicleFrom,
  time: (x) => x.createdAt,
  id: (x) => x.eventId,
};

const GENEALOGY_LATEST: LatestSpec<NpcGenealogyRow> = {
  top: HOT_SQL.genealogyTop,
  tie: 'SELECT * FROM npc_genealogy WHERE room_id = ? AND archived_at = ?',
  all: 'SELECT * FROM npc_genealogy WHERE room_id = ?',
  timeCol: 'archived_at',
  read: genealogyFrom,
  time: (x) => x.archivedAt,
  id: (x) => x.npcId,
};

function listLatest<T>(conn: SqlConnection, spec: LatestSpec<T>, roomId: string, limit: number): T[] {
  /* 与参考实现的 `Math.max(0, Math.trunc(limit))` 同一个夹紧:0、负数、NaN ⇒ 空;小数向零取整 */
  const n = Math.trunc(limit);
  if (!(n > 0)) return [];
  let rows: Row[];
  if (!Number.isFinite(n) || n >= Number.MAX_SAFE_INTEGER) {
    rows = conn.all(spec.all, [roomId]);
  } else {
    rows = conn.all(spec.top, [roomId, n]);
    if (rows.length === n) {
      /* LIMIT 可能把边界时间戳上的并列行从中间切开(切在哪取决于引擎的 id 排序),
         所以把边界那一组整组重取,再由下面的 JS 排序统一裁决 */
      const edge = rows[n - 1]![spec.timeCol] as number;
      rows = rows.filter((r) => r[spec.timeCol] !== edge).concat(conn.all(spec.tie, [roomId, edge]));
    }
  }
  const items = rows.map(spec.read);
  items.sort((a, b) => (spec.time(b) - spec.time(a)) || cmpStr(spec.id(b), spec.id(a)));
  return items.slice(0, n);
}

/* ═════════════════════ 约束冲突 → 错误码 ═════════════════════ */

/** 两个驱动(node:sqlite / better-sqlite3)的唯一键与主键冲突,消息里都带这一句。 */
function isUniqueViolation(e: unknown): boolean {
  return e instanceof Error && /UNIQUE constraint failed/i.test(e.message);
}

/* ═════════════════════ 工厂 ═════════════════════ */

export interface SqliteLivingWorldStoreOptions {
  /**
   * 某房间动态任务 id 的前缀(宿主注入 `quests/dynamic_quest.ts` 的 `questIdPrefix`,db 层不反向依赖 quests)。
   * 缺省 ⇒ 写口算不出 `max_seq`,只能让该房间的计数行失效(读口回到全扫,结果相同),不会写出错的计数。
   */
  questIdPrefix?: (roomId: string) => string;
}

/**
 * @param rawConn 同步连接。工厂会幂等地补建七张表(裸连接 / 单测可直接用);
 *   生产路径请另外调 `migrateLivingWorld()` 登记迁移版本。
 * @param options 见 `SqliteLivingWorldStoreOptions`。库里有 `quest_counters`(`quest_counters.ts`,v8)时,
 *   `upsertQuest` 在同一个保存点里维护它,`dynamicQuestStats` 命中即 O(1);没有这张表时两者都是原来的行为。
 */
export function createSqliteLivingWorldStore(
  rawConn: SqlConnection,
  options: SqliteLivingWorldStoreOptions = {},
): LivingWorldStore {
  return buildSqliteLivingWorldStore(rawConn, options);
}

/** Already verified Orchard private native rows only. No SQLite DDL or backfill. */
export function openExistingOwnOrchardLivingWorldStore(
  rawConn: SqlConnection,
  verifiedExisting: () => boolean,
): LivingWorldStore {
  const current = () => readOriginalNodeSqliteNativeTransactionActive(rawConn) === false &&
    verifiedExisting() && readOriginalNodeSqliteNativeTransactionActive(rawConn) === false;
  if (!current()) throw Error('Unconfirmed committed Orchard NPC store');
  const store = buildSqliteLivingWorldStore(rawConn, {}, current);
  if (!current()) throw Error('Changed committed Orchard NPC store');
  return store;
}

function buildSqliteLivingWorldStore(
  rawConn: SqlConnection,
  options: SqliteLivingWorldStoreOptions,
  verifiedExisting?: () => boolean,
): LivingWorldStore {
  const conn = guarded(rawConn);
  if (verifiedExisting === undefined) ensureLivingWorldTables(conn);
  else if (!verifiedExisting()) throw Error('Missing existing Orchard NPC schema');
  const questIdPrefix = options.questIdPrefix;
  let inAtomic = false;

  /** 清理类语句失败不许遮住原错误:磁盘满 / IO 错误时引擎已自动回滚,此时再 ROLLBACK 会报「没有活动事务」。 */
  const quietly = (sql: string): void => {
    try {
      conn.exec(sql);
    } catch {
      /* 事务已被引擎收回,无需再处理 */
    }
  };

  function inSavepoint<T>(fn: () => T): T {
    const original=originalOrdinaryManagedSqlScope(rawConn);
    if(original)return original.savepoint(fn);
    conn.exec('SAVEPOINT lw_sp');
    try {
      const r = fn();
      conn.exec('RELEASE lw_sp');
      return r;
    } catch (e) {
      quietly('ROLLBACK TO lw_sp');
      quietly('RELEASE lw_sp');
      throw e;
    }
  }

  const exists = (sql: string, ...params: unknown[]): boolean => conn.get(sql, params) !== undefined;

  /**
   * 计数表在不在:每次现查、不缓存。迁移跑在调用方的 `atomic` 里,事务回滚会把 DDL 一起收回,
   * 缓存下来的「在」就成了谎话。
   */
  const counterTableExists = (): boolean => exists(QUEST_COUNTERS_TABLE_EXISTS_SQL, QUEST_COUNTERS_TABLE);

  /** 全扫一次并把结果落成该房间的计数行;口径就是 `SELECT_DYNAMIC_QUEST_STATS`,与读口的全扫路径同一条 SQL。 */
  function rebuildQuestCounter(roomId: string, prefix: string): void {
    const s = statsFrom(conn.get(SELECT_DYNAMIC_QUEST_STATS, [prefix, prefix, prefix, roomId]));
    conn.run(UPSERT_QUEST_COUNTER, [roomId, prefix, s.dynamicCount, s.dynamicLastExpiresAt, s.maxSeq]);
  }

  /**
   * 覆盖写之后维护计数行(调用方已把 `row` 写进 `quests`,且整段在一个保存点里)。
   * `old` 是写前按主键读到的旧行(没有则为 undefined)。
   *  - 没有前缀注入 ⇒ 算不出 `max_seq`,只能删掉计数行,读口回到全扫;
   *  - 旧行的房间 / 来源 / 到期任一变了 ⇒ `MAX` 不可逆,涉及的房间整体重算(今天的调用方只改状态,走不到这里,
   *    但接口契约允许任意 `QuestRow` 覆盖写,逐位等价靠这条兜底);
   *  - 该房间还没有计数行,或行里的前缀与注入的不同 ⇒ 全扫重建(第一次写任务时就是这条路,等价于回填);
   *  - 其余:新增行做增量,状态改写三个量都不变,什么都不写。
   */
  function maintainQuestCounter(row: QuestRow, old: Row | undefined): void {
    if (questIdPrefix === undefined) {
      conn.run(DELETE_QUEST_COUNTER, [row.roomId]);
      if (old !== undefined && old['room_id'] !== row.roomId) conn.run(DELETE_QUEST_COUNTER, [old['room_id']]);
      return;
    }
    const prefix = questIdPrefix(row.roomId);
    if (old !== undefined) {
      const oldExpires = old['expires_at'] === null || old['expires_at'] === undefined ? null : Number(old['expires_at']);
      const keysChanged = old['room_id'] !== row.roomId
        || old['source_type'] !== row.sourceType
        || oldExpires !== (row.expiresAt ?? null);
      if (keysChanged) {
        const oldRoom = String(old['room_id']);
        if (oldRoom !== row.roomId && exists(SELECT_QUEST_COUNTER, oldRoom)) {
          rebuildQuestCounter(oldRoom, questIdPrefix(oldRoom));
        }
        rebuildQuestCounter(row.roomId, prefix);
        return;
      }
    }
    const c = conn.get(SELECT_QUEST_COUNTER, [row.roomId]);
    if (c === undefined || c['id_prefix'] !== prefix) {
      rebuildQuestCounter(row.roomId, prefix);
      return;
    }
    if (old !== undefined) return;
    const cur = statsFrom(c);
    const dynamic = row.sourceType === 'NPC_DYNAMIC';
    const expires = row.expiresAt ?? null;
    const last = dynamic && expires !== null && (cur.dynamicLastExpiresAt === null || expires > cur.dynamicLastExpiresAt)
      ? expires
      : cur.dynamicLastExpiresAt;
    const seq = parseQuestSeq(row.questId, prefix);
    conn.run(UPSERT_QUEST_COUNTER, [
      row.roomId, prefix, cur.dynamicCount + (dynamic ? 1 : 0), last, seq !== null && seq > cur.maxSeq ? seq : cur.maxSeq,
    ]);
  }

  const store: LivingWorldStore = {
    atomic<T>(fn: () => T): T {
      if (inAtomic) throw new Error('NESTED_ATOMIC');
      const original=originalOrdinaryManagedSqlScope(rawConn);
      if(original){
        return original.root(()=>{
          inAtomic=true;
          try{return fn();}finally{inAtomic=false;}
        });
      }
      conn.exec('BEGIN IMMEDIATE');
      inAtomic = true;
      try {
        const r = fn();
        conn.exec('COMMIT');
        return r;
      } catch (e) {
        quietly('ROLLBACK');
        throw e;
      } finally {
        inAtomic = false;
      }
    },

    /* ── NPC ── */
    upsertNpc(row: NpcRow): void {
      conn.run(INSERT_NPC, npcParams(row));
    },
    getNpc(npcId: string): NpcRow | null {
      const r = conn.get('SELECT * FROM npcs WHERE npc_id = ?', [npcId]);
      return r === undefined ? null : npcFrom(r);
    },
    listNpcs(roomId: string, stage?: NpcStage): NpcRow[] {
      const rows = stage === undefined
        ? conn.all('SELECT * FROM npcs WHERE room_id = ?', [roomId])
        : conn.all('SELECT * FROM npcs WHERE room_id = ? AND stage = ?', [roomId, stage]);
      return rows.map(npcFrom).sort((a, b) => cmpStr(a.npcId, b.npcId));
    },

    /* ── NPC 库存 ── */
    npcItems(npcId: string) {
      return conn
        .all('SELECT item_id, count FROM npc_inventory WHERE npc_id = ? AND count > 0 ORDER BY item_id', [npcId])
        .map((r) => ({ itemId: r['item_id'] as number, count: r['count'] as number }));
    },
    adjustNpcItem(npcId: string, itemId: number, delta: number): number {
      /* 不是安全整数的 delta 一并按 BAD_DELTA 拒绝:2^53 以外的累加在两边都会失真 */
      if (!Number.isSafeInteger(delta) || delta === 0) throw new Error('BAD_DELTA');
      /* 参考实现用 Map,NaN 之类的 itemId 也能当键;SQLite 的整数列存不下,必须在写入口翻译成带字段名的错误,
         不能让 NOT NULL 之类的底层异常漏出去。检查放在 BAD_DELTA 之后,与参考实现的拒绝顺序一致 */
      const item = int(itemId, 'npc_inventory.item_id');
      if (delta > 0) {
        /* 累加越过 2^53-1 时 DO UPDATE 的 WHERE 为假、不返回行 ⇒ 不写入,按溢出报错 */
        const rows = conn.all(
          `INSERT INTO npc_inventory (npc_id, item_id, count) VALUES (?, ?, ?)
           ON CONFLICT (npc_id, item_id) DO UPDATE SET count = count + excluded.count
           WHERE count <= ${Number.MAX_SAFE_INTEGER} - excluded.count
           RETURNING count`,
          [npcId, item, delta],
        );
        if (rows.length === 0) throw new Error('COUNT_OVERFLOW');
        return Number(rows[0]!['count']);
      }
      const need = -delta;
      /* 恰好扣光 ⇒ 删行(与参考实现「归零就删」一致);条件在语句里,不是先读后写 */
      const del = conn.run(
        'DELETE FROM npc_inventory WHERE npc_id = ? AND item_id = ? AND count = ?',
        [npcId, item, need],
      );
      if (Number(del.changes) > 0) return 0;
      const rows = conn.all(
        `UPDATE npc_inventory SET count = count - ?
         WHERE npc_id = ? AND item_id = ? AND count > ? RETURNING count`,
        [need, npcId, item, need],
      );
      if (rows.length === 0) throw new Error('INSUFFICIENT_STOCK');
      return Number(rows[0]!['count']);
    },

    /* ── 关系 ── */
    upsertRelation(row: NpcRelationRow): void {
      conn.run(INSERT_RELATION, [
        row.npcId, row.targetId, row.targetType,
        real(row.affinity, 'npc_relations.affinity'), real(row.trust, 'npc_relations.trust'),
        row.memorySummary,
      ]);
    },
    getRelation(npcId: string, targetId: string): NpcRelationRow | null {
      const r = conn.get('SELECT * FROM npc_relations WHERE npc_id = ? AND target_id = ?', [npcId, targetId]);
      return r === undefined ? null : relationFrom(r);
    },

    /* ── 任务 ── */
    upsertQuest(row: QuestRow): void {
      if (!counterTableExists()) {
        conn.run(INSERT_QUEST, questParams(row));
        return;
      }
      /* 行写入与计数维护在同一个保存点里:任何一步抛错都整体回滚,计数不会和行失同步。
         用 SAVEPOINT 而不是 `conn.transaction`:任务结算本来就跑在调用方的 `atomic`(BEGIN IMMEDIATE)里。 */
      inSavepoint(() => {
        const old = conn.get(SELECT_QUEST_COUNT_KEYS, [row.questId]);
        conn.run(INSERT_QUEST, questParams(row));
        maintainQuestCounter(row, old);
      });
    },
    getQuest(questId: string): QuestRow | null {
      const r = conn.get('SELECT * FROM quests WHERE quest_id = ?', [questId]);
      return r === undefined ? null : questFrom(r);
    },
    listQuests(roomId: string, status?: QuestStatus): QuestRow[] {
      const rows = status === undefined
        ? conn.all('SELECT * FROM quests WHERE room_id = ?', [roomId])
        : conn.all('SELECT * FROM quests WHERE room_id = ? AND status = ?', [roomId, status]);
      return rows.map(questFrom).sort((a, b) => cmpStr(a.questId, b.questId));
    },
    /* 三个聚合量。库里有 `quest_counters` 且该房间的计数行前缀与入参相同 ⇒ 一次主键查找直接返回;
       否则(没迁移 / 该房间还没写过任务 / 前缀不同)回到单语句聚合,口径见 SELECT_DYNAMIC_QUEST_STATS 的注释。
       读路径不写、不建表:「没有计数行」不等于「没有任务」(行是第一次写任务时才建的),所以不回零。 */
    dynamicQuestStats(roomId: string, idPrefix: string): DynamicQuestStats {
      if (counterTableExists()) {
        const c = conn.get(SELECT_QUEST_COUNTER, [roomId]);
        if (c !== undefined && c['id_prefix'] === idPrefix) return statsFrom(c);
      }
      return statsFrom(conn.get(SELECT_DYNAMIC_QUEST_STATS, [idPrefix, idPrefix, idPrefix, roomId]));
    },

    /* ── 托管 ── */
    putEscrow(row: QuestEscrowRow): void {
      const params = [
        row.escrowId, row.questId, row.npcId, toJson(row.items, 'items'),
        int(row.gold, 'quest_escrow.gold'), int(row.lockedAt, 'quest_escrow.locked_at'),
      ];
      try {
        conn.run(INSERT_ESCROW, params);
      } catch (e) {
        /* PRIMARY KEY(escrow_id) 与 UNIQUE(quest_id) 两种冲突都是「已有托管」 */
        throw isUniqueViolation(e) ? new Error('ESCROW_EXISTS') : e;
      }
    },
    getEscrowByQuest(questId: string): QuestEscrowRow | null {
      const r = conn.get('SELECT * FROM quest_escrow WHERE quest_id = ?', [questId]);
      return r === undefined ? null : escrowFrom(r);
    },
    deleteEscrow(escrowId: string): void {
      const res = conn.run('DELETE FROM quest_escrow WHERE escrow_id = ?', [escrowId]);
      if (Number(res.changes) === 0) throw new Error('ESCROW_NOT_FOUND');
    },

    /* ── 史册 ── */
    appendChronicle(row: ChronicleRow): void {
      const params = [
        row.eventId, row.roomId, row.era, row.summary, toJson(row.actors, 'actors'),
        int(row.createdAt, 'world_chronicle.created_at'),
      ];
      try {
        conn.run(INSERT_CHRONICLE, params);
      } catch (e) {
        throw isUniqueViolation(e) ? new Error('CHRONICLE_EXISTS') : e;
      }
    },
    listChronicle(roomId: string, limit: number): ChronicleRow[] {
      return listLatest(conn, CHRONICLE_LATEST, roomId, limit);
    },

    /* ── 冷归档:四个拒绝条件 + 写归档行 + 删 npcs 行在同一个 SAVEPOINT 里,单独调用也不留半截 ── */
    archiveNpc(row: NpcGenealogyRow): void {
      inSavepoint(() => {
        /* 检查顺序以参考实现为准(types 文件接口注释的罗列顺序与它不同) */
        if (exists('SELECT 1 FROM npc_genealogy WHERE npc_id = ?', row.npcId)) throw new Error('ALREADY_ARCHIVED');
        if (!exists('SELECT 1 FROM npcs WHERE npc_id = ?', row.npcId)) throw new Error('NPC_NOT_FOUND');
        if (exists('SELECT 1 FROM npc_inventory WHERE npc_id = ? AND count > 0 LIMIT 1', row.npcId)) {
          throw new Error('INVENTORY_NOT_EMPTY');
        }
        if (exists(HOT_SQL.escrowByNpc, row.npcId)) {
          throw new Error('ESCROW_OUTSTANDING');
        }
        conn.run(INSERT_GENEALOGY, genealogyParams(row));
        conn.run('DELETE FROM npcs WHERE npc_id = ?', [row.npcId]);
      });
    },
    getGenealogy(npcId: string): NpcGenealogyRow | null {
      const r = conn.get('SELECT * FROM npc_genealogy WHERE npc_id = ?', [npcId]);
      return r === undefined ? null : genealogyFrom(r);
    },
    listGenealogy(roomId: string, limit: number): NpcGenealogyRow[] {
      return listLatest(conn, GENEALOGY_LATEST, roomId, limit);
    },
  };
  connectionOf.set(store, rawConn);
  return store;
}
