/**
 * 居民存档用的惰性 SQLite 居民库(WS-FND-255)。
 *
 * 作用:让主世界的居民(`npc/npc_live.ts` 的快脑)落进**同一个档案库**,重启后接着走。
 * 内核对存储只认 `LivingWorldStore`;SQLite 实现(`createSqliteLivingWorldStore`)在**构造时**就建七张表,
 * 而「全新库 `migrate()` 之后是 9 张表」被 WS-FND-165 / 156 / 168 钉着,所以不能在装配时无条件构造它。
 * 本模块是它的惰性包装,做法与 `alchemy/sqlite_store.ts` 同一个先例:构造零副作用,第一次写才就地建表。
 *
 * ## 三条路径
 * - **构造**:只取 `db.connection()`(零副作用),不读、不写、不建表。
 * - **读**(`getNpc` / `listNpcs` / `npcItems` / ……):
 *   库里一张居民表都没有 ⇒ 回答「没有」(`null` / `[]`),**不建表**;
 *   有任何一张 ⇒ 建出内层 SQLite 实现(它会把缺的表补齐:半缺表愈合,丢了的数据不编造)。
 *   「没有表」与「表是空的」对内核是同一个答案,所以读不需要写权限。
 * - **写**(`upsertNpc` / `adjustNpcItem` / `atomic` / ……):
 *   每个实例第一次写时先走 `migrateLivingWorld`(同一个事务里建七张表并登记迁移 v7),再建内层;之后不再发 DDL。
 *   迁移 checksum 漂移 ⇒ **拒写**(抛 `LIVING_WORLD_MIGRATION_DRIFT`),与 WS-FND-168 的「漂移拒写」同一口径。
 *
 * ## 失败语义(由调用方 `npc_live.ts` / `index.ts` 兜)
 * 本模块**不吞错**:库只读 / 磁盘满 / I/O 错 / 漂移 ⇒ 原错误对象原样抛出,不留半截表
 * (建表与登记在同一个事务里,失败整体回滚)。谁来兜:
 * - 启动期(装配时播种就要写):`createNpcLive` 抛 ⇒ `index.ts` 捕获后降级为内存居民,并 `console.warn` 如实说明;
 * - 运行期(tick 里写回 / 入库):`createNpcLive` 的 tick 捕获存储抛出的错误,居民冻结在最后一次好读数上、
 *   计数、按 `NPC_STORE_RETRY_TICKS` 退避重试,库恢复后接着走(`NpcLive.storeHealth()` 可读)。
 *
 * ## 为什么吃 `SqliteDb` 而不是 `SqlConnection`
 * `migrateLivingWorld` 吃 `DbLike`(它要读 `schema_migrations` 并在事务里登记);内层 SQLite 实现吃 `SqlConnection`
 * (它要带参 `run` / `get`)。`SqliteDb` 两样都有,且 `connection()` 交出的是**同一条**底层连接
 * (同一个文件、同一个事务域,不另开连接争写锁)。
 *
 * 全部同步;不读 `Date.now()`:迁移登记的时间由调用方的 `nowMs` 给。
 */

import { hasOriginalNodeSqliteAdapter,originalOrdinaryManagedSqlScope,type SqlConnection,type SqliteDb } from './driver.sqlite.ts';
import { LIVING_WORLD_TABLE_NAMES, migrateLivingWorld } from './livingworld_schema.ts';
import { createSqliteLivingWorldStore } from './livingworld_sqlite_store.ts';
import type { SqliteLivingWorldStoreOptions } from './livingworld_sqlite_store.ts';
import { QUEST_COUNTERS_TABLE, QUEST_COUNTERS_TABLE_EXISTS_SQL, migrateQuestCounters } from './quest_counters.ts';
import type { LivingWorldStore } from '../npc/livingworld_types.ts';
import { createNativeBountyRead, type NativeBountyRead } from './livingworld_native_bounty_read.ts';

const lazyConnectionOf = new WeakMap<LivingWorldStore, SqlConnection>();
type NativeBountyBinding={conn:SqlConnection;room:string;originalAttachment:()=>boolean;
  legacyOwnCold:boolean;file?:string|null;read?:NativeBountyRead};
const nativeBountyBindingOf = new WeakMap<LivingWorldStore,NativeBountyBinding>();

/** This narrow forwarding is only for the live adult roster projection.
 * No generic lazy-store brand, raw connection, or authority is shared. */
export function carryOriginalLivingBountyRead(base:LivingWorldStore,roster:LivingWorldStore,conn:SqlConnection,
    room:string,originalAttachment:()=>boolean):void {
  if(lazyConnectionOf.get(base)!==conn||conn.nativeTransactionStatusSupported!==true||!room||roster===base||
     nativeBountyBindingOf.has(roster)||base.listNpcs===roster.listNpcs)return;
  const delegates=['atomic','getQuest','getNpc','upsertQuest','getEscrowByQuest','adjustNpcItem',
    'deleteEscrow','getRelation','upsertRelation'] as const;
  if(delegates.every(k=>base[k]===roster[k]))
    nativeBountyBindingOf.set(roster,{conn,room,originalAttachment,
      legacyOwnCold:room==='play'&&hasOriginalNodeSqliteAdapter(conn)&&originalOrdinaryManagedSqlScope(conn)===null});
}
function originalBountyMainFile(b:NativeBountyBinding):string|null|undefined {
  if(b.file!==undefined)return b.file;
  try{
    const main=b.conn.all('PRAGMA database_list',[]).filter(row=>row.name==='main');
    const file=main.length===1?main[0]?.file:undefined;
    if(typeof file==='string')b.file=file===''||file===':memory:'?null:file;
  }catch{/* Unknown cannot become a legacy memory writer. */}
  return b.file;
}

/** For the original native file's dynamic board only. The same pinned
 * reader survives temporary read errors, including through the sole roster
 * view, so the running native order's prior hold is never replaced. */
export function originalNativeLivingBountyRead(store:LivingWorldStore):NativeBountyRead|undefined {
  const b=nativeBountyBindingOf.get(store);
  if(!b||b.conn.nativeTransactionStatusSupported!==true||originalBountyMainFile(b)===null)return undefined;
  return b.read??=(createNativeBountyRead(b.conn,b.room,()=>originalBountyMainFile(b),b.originalAttachment));
}

/** Sticky exact original native ordinary file selection, not a file/role grant.
 * Managed/other editions keep the original settlement contract. */
export function originalNativeLivingBountyOwnCold(store:LivingWorldStore,room:string,read:NativeBountyRead):boolean{
  const b=nativeBountyBindingOf.get(store);
  return b?.room===room&&b.read===read&&b.legacyOwnCold===true;
}

/** Internal identity only for the original bounty net-capacity preflight.
 * The prior settlement reader, assembly, and native recovery are unchanged. */
export function matchesOriginalLivingBountyRead(store:LivingWorldStore,room:string,read:NativeBountyRead,
    conn:SqlConnection):boolean {
  const binding=nativeBountyBindingOf.get(store);
  return binding!==undefined&&binding.room===room&&binding.conn===conn&&binding.read===read&&
    binding.originalAttachment();
}

/** Check an original assembler-created store against its own native connection. */
export function isLazyLivingWorldStoreOf(store: LivingWorldStore, conn: SqlConnection): boolean {
  return lazyConnectionOf.get(store) === conn;
}

/** 七张表里有没有任何一张。表名走绑参,不在 SQL 文本里出现。 */
const ANY_LIVING_TABLE_SQL =
  `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${LIVING_WORLD_TABLE_NAMES.map(() => '?').join(', ')}) LIMIT 1`;

/**
 * @param options 透传给内层 SQLite 实现。宿主在这里注入 `questIdPrefix`:动态任务持久计数(`quest_counters.ts`,v8)
 *   的 `max_seq` 要知道每个房间的 id 前缀,而 db 层不反向依赖 quests 目录。
 */
export function createLazyLivingWorldStore(
  db: SqliteDb,
  nowMs: () => number,
  options: SqliteLivingWorldStoreOptions = {},
): LivingWorldStore {
  const conn = db.connection();
  /** 内层 SQLite 实现;建出它就意味着七张表齐了(它的工厂幂等地补表)。 */
  let inner: LivingWorldStore | null = null;
  /** 本实例是否已完成「建表 + 登记 v7」。读路径建出内层不算登记:库里表在、版本行不在时,第一次写要补登记。 */
  let registered = false;

  function forRead(): LivingWorldStore | null {
    if (inner !== null) return inner;
    if (conn.get(ANY_LIVING_TABLE_SQL, LIVING_WORLD_TABLE_NAMES) === undefined) return null;
    inner = createSqliteLivingWorldStore(conn, options);
    return inner;
  }

  /** 本实例是否已对 v8 做过「版本行 + checksum」核对。只缓存核对结果,不缓存「表在不在」(见下)。 */
  let countersVerified = false;

  /**
   * 第一次写任务时才补 v8 计数表(读路径与居民写入都不建它,`255-4a` 的「库表数只多七张」原样成立)。
   * 表在不在每次现查、不缓存:迁移跑在调用方的 `atomic` 里,事务回滚会把 DDL 与登记行一起收回,
   * 缓存下来的「已迁移」就成了谎话;表不在 ⇒ 重新迁移。表在时只多一次 `sqlite_master` 小查询,
   * 外加每个实例一次的版本行核对(表在但没核对过,也要查 checksum 漂移,与 v7 每实例核对一次同口径)。
   * 漂移 ⇒ 拒写任务:计数不可信时不能一边写行、一边不维护计数。
   */
  function ensureQuestCounters(): void {
    const present = conn.get(QUEST_COUNTERS_TABLE_EXISTS_SQL, [QUEST_COUNTERS_TABLE]) !== undefined;
    if (present && countersVerified) return;
    const r = migrateQuestCounters(db, nowMs());
    if (r.drift) {
      throw new Error(
        `QUEST_COUNTERS_MIGRATION_DRIFT:库里登记的 v${r.version} 任务计数迁移与本程序的 DDL 不一致(checksum 漂移)`
        + ' ⇒ 拒绝写任务;请核对 schema_migrations 后再启动',
      );
    }
    countersVerified = true;
  }

  function forWrite(): LivingWorldStore {
    if (!registered) {
      const r = migrateLivingWorld(db, nowMs());
      if (r.drift) {
        throw new Error(
          `LIVING_WORLD_MIGRATION_DRIFT:库里登记的 v${r.version} 居民表迁移与本程序的 DDL 不一致(checksum 漂移)`
          + ' ⇒ 拒绝写居民;请核对 schema_migrations 后再启动',
        );
      }
      registered = true;
    }
    if (inner === null) inner = createSqliteLivingWorldStore(conn, options);
    return inner;
  }

  /** 写任务:先过 `forWrite()`(建七张表并登记 v7),再补 v8 计数表,最后才由内层写行并维护计数。 */
  function forQuestWrite(): LivingWorldStore {
    const store = forWrite();
    ensureQuestCounters();
    return store;
  }

  const store: LivingWorldStore = {
    atomic: <T>(fn: () => T): T => forWrite().atomic(fn),

    upsertNpc: (row) => forWrite().upsertNpc(row),
    getNpc: (npcId) => forRead()?.getNpc(npcId) ?? null,
    listNpcs: (roomId, stage) => forRead()?.listNpcs(roomId, stage) ?? [],

    npcItems: (npcId) => forRead()?.npcItems(npcId) ?? [],
    adjustNpcItem: (npcId, itemId, delta) => forWrite().adjustNpcItem(npcId, itemId, delta),

    upsertRelation: (row) => forWrite().upsertRelation(row),
    getRelation: (npcId, targetId) => forRead()?.getRelation(npcId, targetId) ?? null,

    upsertQuest: (row) => forQuestWrite().upsertQuest(row),
    getQuest: (questId) => forRead()?.getQuest(questId) ?? null,
    listQuests: (roomId, status) => forRead()?.listQuests(roomId, status) ?? [],
    /* 缺表 ⇒ 回「没有」(中性值),与 `listQuests` 缺表回 `[]` 同一条读路径约定:读不建表。 */
    dynamicQuestStats: (roomId, idPrefix) =>
      forRead()?.dynamicQuestStats(roomId, idPrefix) ?? { dynamicCount: 0, dynamicLastExpiresAt: null, maxSeq: 0 },

    putEscrow: (row) => forWrite().putEscrow(row),
    getEscrowByQuest: (questId) => forRead()?.getEscrowByQuest(questId) ?? null,
    deleteEscrow: (escrowId) => forWrite().deleteEscrow(escrowId),

    appendChronicle: (row) => forWrite().appendChronicle(row),
    listChronicle: (roomId, limit) => forRead()?.listChronicle(roomId, limit) ?? [],

    archiveNpc: (row) => forWrite().archiveNpc(row),
    getGenealogy: (npcId) => forRead()?.getGenealogy(npcId) ?? null,
    listGenealogy: (roomId, limit) => forRead()?.listGenealogy(roomId, limit) ?? [],
  };
  lazyConnectionOf.set(store, conn);
  return store;
}
