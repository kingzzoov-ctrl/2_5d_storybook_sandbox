# CR 草案:`quests` 动态任务三个聚合量改为持久计数(收掉 G69 里「读路径仍随行数线性」的那一半)

> 状态:**已按用户 2026-12-11 的裁决实现**(D1 选 A、前缀构造时注入、登记点第一次 `upsertQuest`),判据 `WS-FND-697` ~ `699` 已落树;下面的方案正文是实现前写的推演,与最终实现不一致的地方以文末「实现落地」为准。基线 `9835a45`(`host` 主树,无车道分支)。
> 探针与原始读数备份 `/root/review/.tools/quest_counters_probe_src/`(`bench.mjs` / `bench2.mjs` / `trigger_probe.mjs` / `savepoint_probe.mjs` / `bs3_probe.cjs` / `quest_counters_bench_run2.txt` / `quest_counters_bench2_raw.txt`)。
> 判据 `WS-FND-697` / `698` / `699` 已落树(`tests/WS-FND-697-quest-counter-differential.test.ts`、`698-quest-counter-atomic`、`699-quest-counter-migration`),下一个空闲判据号是 700。
> 标注约定:[读码] 读源码所得;[我跑了] 跑过命令并看到输出;[推断] 由读码或读数推出、未实测;[没验到] 没有读到。

## [CR-QUEST-COUNTERS-1] 2026-12-11 host

### 摘要

`qfix`(判据 650 ~ 654)已把 `proposeOne` 与 `nextQuestId` 从「全表读进 JS」改成存储层一条聚合 SQL,行为逐位不变,但那条 SQL 仍要扫描本房间全部行,**耗时随行数线性**(G69 的未解部分)。本稿提出的是 G69 当时明说「未做」的那一项:把三个聚合量(`dynamicCount` / `dynamicLastExpiresAt` / `maxSeq`)落成每房间一行的持久计数,读口 O(1),写口多一次 PK 读与一次计数行更新。

读数 [我跑了,合成表、单次、仓外]:同一条聚合 SQL 在 10 万行时中位 415.59 ms、50 万行时 1982.01 ms;加覆盖索引只快 14% ~ 26%,仍线性;计数行读口只剩单次查询的固定开销(量到 0.03 ~ 0.04 ms,表是空的,见下);每次任务写入多约 4.6 µs。

要点与代价都在后面,先说结论:**推荐方案 A(持久计数 + 独立迁移版本 + 升级后第一次写任务时登记并回填)**,代价是多一个迁移版本、回滚要走备份恢复;零 schema 的备选 E(进程内计数)也完整写在「候选方案比较」里,由用户裁。

### 文件与符号

- `server/src/db/livingworld_schema.ts:84-101`(`quests` 十六列 DDL)与 `:102`(`idx_quests_room_status ON quests (room_id, status)`)[读码]:现有索引只能按房间与状态过滤,聚合要的 `source_type` / `expires_at` / `quest_id` 前缀都不在索引里,所以必须回表扫行。
- `server/src/db/livingworld_sqlite_store.ts:263-289`(`SELECT_DYNAMIC_QUEST_STATS`,三个量一次扫描)、`:225`(`INSERT_QUEST`,`INSERT OR REPLACE INTO quests`)、`:540`(`upsertQuest`,现为单条 `conn.run`)、`:554`(`dynamicQuestStats`)[读码]。
- `server/src/db/livingworld_memory_store.ts:131` / `:145`(内存实现,逐行循环;本稿不改,留作对拍的口径参照)[读码]。
- `server/src/db/livingworld_lazy_store.ts:90`(读口转发 `forRead()?.dynamicQuestStats(...) ?? {0, null, 0}`)、`:53` 与 `:68`(只有这两处在非测试代码里构造 sqlite 居民库)[读码]。
- `server/src/npc/livingworld_types.ts:236` / `:252`(接口 `upsertQuest` / `dynamicQuestStats`;`:243-250` 的注释写着「只读」)[读码]。
- `server/src/quests/dynamic_quest.ts:214-216`(`questIdPrefix`)、`:224-227`(`nextQuestId`)、`:237` `:300` `:320` `:375` `:468`(五处 `store.upsertQuest`)[读码]。
- `server/src/quests/bounty_proposer.ts:218`(`proposeOne`)、`:225`(取 stats)、`:39` / `:41` / `:43`(`BOUNTY_TTL_MS = 2_400_000`、`MIN_POST_GAP_MS = 120_000`、`MAX_OPEN_PER_ROOM = 3`)[读码]。
- `server/src/db/repo.ts:154`(`LIVING_WORLD_MIGRATION_VERSION = 7`)、`:162`(`knownMigrationVersions()`)、`:203`(`assertMigrationVersionSupported`)[读码]。
- 钉着现口径的判据:`WS-FND-650` ~ `654`(尤其 `654` 的「内嵌旧实现」对拍)、`652`(读口端口契约)、`653`(懒 store 与故障);会被牵动的:`WS-FND-210`(DDL 与 checksum)、`211`(store)、`255` / `277` / `380`(引用迁移版本或居民库)[读码:只核了这几份引用了版本常量或 `dynamicQuestStats`,没逐条读断言]。

### 原因

1. `quests` 只增不删:全仓 `server/src` 里没有 `DELETE FROM quests`,`UPDATE quests` 与 `INTO quests` 也只剩 `INSERT_QUEST` 一处 [读码,grep]。行数只随发单与接单单调增长。
2. `proposeOne` 由世界 tick 每 120 秒同步调一次(`bounty_proposer.ts:219-221` 的注释),`nextQuestId` 在每次发单时再调一次;两处都走 `dynamicQuestStats`,每次一整趟扫描 [读码]。
3. 一帧是 `1 / TICK_HZ`(`TICK_HZ = 32`)约 31.25 ms [读码:`shared/types/physics.ts`]。

读数 [我跑了]。机器是本机、`/opt/node24/bin/node`、`node:sqlite`;表只保留聚合用到的列加一列约 800 字节的 payload,**真实表更宽、`quest_id` 前缀也是替身,数字只能当量级,不是线上读数**;单次、中位、没有随读数记录机器负载,带噪(同一规模两次相差约 10%)。

| 行数 N | 聚合 SQL 中位(第 2 轮) | 约合帧数 |
|---|---|---|
| 1 000 | 3.27 ms | 0.1 |
| 10 000 | 40.09 ms | 1.3 |
| 100 000 | 415.59 ms | 13 |
| 500 000 | 1982.01 ms | 63 |

`bench2.mjs` 另测 26.28 万行(G69 的「悬赏全被接走的一年上界」口径):全表扫 1072.29 ms,约 34 帧。真实行数我**没有读过线上库**,不知道现在离这条线有多远 [没验到]。

### 候选方案比较

**B 只加覆盖索引**(`quests (room_id, source_type, expires_at, quest_id)`)[我跑了,`bench2.mjs`]:计划确认走 `COVERING INDEX`,但读耗时只降一小截:

| N | 无新索引 | 加覆盖索引 | 降幅 |
|---|---|---|---|
| 10 000 | 40.94 ms | 34.22 ms | 约 16% |
| 100 000 | 459.28 ms | 339.75 ms | 约 26% |
| 262 800 | 1072.29 ms | 926.81 ms | 约 14% |

原因是聚合要对每个候选行做 `SUBSTR` / `GLOB` / `LTRIM` 的字符串运算,瓶颈在逐行计算而不在回表。**仍线性,不解决问题;否决。**

**C 触发器维护计数** [我跑了,`trigger_probe.mjs`,`node:sqlite`]:默认 `recursive_triggers = 0` 时,对同一主键连做两次 `INSERT OR REPLACE`,`AFTER INSERT` 触发 2 次、`AFTER DELETE` 触发 0 次,表里只剩 1 行。触发器分不出「新增」与「覆盖」,`dyn_count` 会在覆盖时重复计数;要分清必须 `BEFORE INSERT` 里再查旧行。而且触发器进 DDL,内存实现没有触发器,计数语义会落在两处。**否决。**(`better-sqlite3` 也测了:Node 22 上同一份探针输出相同,`insert` 2 次、无 `delete`、`recursive_triggers = 0` [我跑了,`bs3_probe.cjs`]。)

**D 归档或删除旧行**(G69 的另一半):`dynamicCount` 进 `proposeOne` 的随机种子(`livingworld_types.ts:246` 的注释:「差一个就发另一张单」),删行会改变发单结果,且 `maxSeq` 不能回退(否则 id 复用)。这是玩法可见的改动,**不在本稿内**,见「需要裁决」D5。

**E 进程内计数(零 schema)**:在 sqlite store 的闭包里按 `(roomId, idPrefix)` 缓存三个量,第一次读时全扫一次,之后 `upsertQuest` 内增量维护。优点:不加表、不加迁移版本、不动 `210` / `211`、回滚就是回退提交、永远不会跨程序失同步。缺点:每次进程启动要全扫一次(26.28 万行约 1 秒,可在宿主启动时预热、不进 tick);只在「该库只有一个写进程」时成立 [推断,我没核对部署是否单写进程];重启后不保留。E 没有下面 A 的「前缀从哪来」和「谁来登记」两个问题:缓存键就是读口收到的 `(roomId, idPrefix)`,读与写都只动内存,不碰库表。**这是合格的备选,不是稻草人。**

**A 持久计数(推荐)**:见下节。相对 E 的差别只有两点:全扫只在迁移回填时发生一次(升级后第一次写任务)、之后永远 O(1)(跨重启);代价是必须有迁移版本,且回滚路径变重。选 A 的理由是用户已裁决要「持久计数」且一贯偏好彻底方案;选 E 的理由是风险面小得多。两者读写口的接口形状一致,以后从 E 升到 A 不用改调用方。

### 建议改法

**方案 A**(以下全是设计,没有补丁)。

1. **新文件 `server/src/db/quest_counters.ts`**(不新增目录)。放 `QUEST_COUNTERS_DDL`、`migrateQuestCounters(db, nowMs)`(流程与 `migrateLivingWorld` 同形:读版本 → 过护栏 → 判漂移 → 事务内执行 DDL 并登记)、纯函数 `parseQuestSeq(questId, idPrefix): number | null`(口径与接口注释逐位相同:`startsWith` + `/^\d+$/` + `Number.isSafeInteger`)。**不动 `LIVING_WORLD_DDL`**:`livingworld_schema.ts` 文件头写明它的 checksum 登记进了 `schema_migrations`,改一个空格都会让已登记的 v7 库判成 drift 并拒绝启动 [读码],所以计数表必须是独立 DDL、独立版本。
2. **`repo.ts`**:加 `QUEST_COUNTERS_MIGRATION_VERSION = 8`(常量放 `repo.ts` 的理由与 `:154` 同:`knownMigrationVersions()` 要读它),并加进 `knownMigrationVersions()` 返回的全集。老库(v1 ~ v7 任意组合)照样过护栏,新版本只在宿主显式迁移时才登记,与 v4 ~ v7 同一个先例 [读码:`repo.ts:162-195` 的注释]。
3. **计数表**:
   ```sql
   CREATE TABLE IF NOT EXISTS quest_counters (
     room_id    TEXT    NOT NULL PRIMARY KEY,
     id_prefix  TEXT    NOT NULL,   -- 必填:计数只对这个前缀成立
     dyn_count  INTEGER NOT NULL,
     dyn_last   INTEGER,            -- 无行或全为 NULL 时为 NULL
     max_seq    INTEGER NOT NULL
   );
   ```
   不进 `LIVING_WORLD_TABLE_NAMES`(`livingworld_schema.ts:40`):懒 store 靠它判「库里一张居民表都没有」,计数表不能改变这个判定;`255-4a`(`:439`)还钉着「首次写居民后库表数只多了这七张」,所以建表时机见第 8 条。
4. **写口 `upsertQuest`**(`livingworld_sqlite_store.ts:540`):用 `SAVEPOINT` 包住「读旧行 → 写行 → 改计数」,出错 `ROLLBACK TO` 再 `RELEASE` 后重抛。不用 `conn.transaction`:`SqliteDb` 适配器在外层已有事务时会抛「cannot start a transaction within a transaction」,而任务结算本来就在调用方的 `atomic` 里(`livingworld_sqlite_store.ts` 文件头注释)[读码]。`SAVEPOINT` 在事务外会隐式开事务、`RELEASE` 即提交,在事务内嵌套且随外层一起回滚,`ROLLBACK TO` 能回到保存点 [我跑了,`savepoint_probe.mjs`:事务外提交后 1 行;嵌套后外层 `ROLLBACK` 仍只剩 1 行;`ROLLBACK TO` 后仍 1 行;`node:sqlite`(Node 24)与 `better-sqlite3`(Node 22,`bs3_probe.cjs`)两个驱动的结果相同]。
   - **快路径**:旧行不存在,或旧行的 `(room_id, source_type, expires_at)` 与新行相同 ⇒ 若 `quest_counters` 已就绪(见第 5 条;该房间没有行就按零起算,用 `INSERT ... ON CONFLICT DO UPDATE` 建出):新增且 `source_type = 'NPC_DYNAMIC'` 时 `dyn_count += 1`;动态行且 `expires_at` 非空时 `dyn_last = MAX(dyn_last, expires_at)`(NULL 安全);新增时用 `parseQuestSeq` 与该房间的 `id_prefix`(来源见第 7 条)算序号并取 `MAX`。
   - **慢路径**:旧行存在且这三者任一变了(换房间、换来源、改过期)⇒ `MAX` 不可逆,对受影响的房间(旧房间与新房间)用原聚合 SQL 重算计数行。当前代码里 `expiresAt` 只在发单时写入(`dynamic_quest.ts:298` / `:341`),状态改写都是 `{ ...q, status }`(`:237`、`:468`),所以今天只会走快路径;慢路径是让接口契约(任意 `QuestRow` 覆盖写)下仍逐位等价的兜底。`:300` `:320` `:375` 的上下文我没读全 [没验到],正因为如此慢路径不能省。
   - `quest_counters` 表不存在(没迁移、测试里直接构造的 sqlite store)⇒ 不维护,仍是单条 `INSERT_QUEST`。
5. **读口 `dynamicQuestStats(roomId, idPrefix)` 保持只读**(不登记、不建表):先查 `sqlite_master` 里有没有 `quest_counters`,没有 ⇒ 走原聚合 SQL 全扫(现状);有 ⇒ 读该房间的行:有行且 `id_prefix` 与入参相同 ⇒ 直接返回;有行但前缀不同 ⇒ 全扫(对任意前缀的口径不变,只是慢);**没有行 ⇒ 该房间回填时没有任务、此后也没写过,回 `{0, null, 0}`**(没有任务时对任何前缀都是零)。读路径不写,是因为 `255-4a`(构造 + 读之后库表数、DDL 数、写入数都不变)、`255-7a`(缺表读一圈仍没建表)、`277-7`(空库上泵只读,不建表、不登记)、`653-1a` / `653-1b`(缺表读口回 `{0, null, 0}` 且不建表)全钉着「读不建表、不登记」[读码]。所以 `livingworld_types.ts:243-250` 的「只读」注释不用改,只补一句「库里有 `quest_counters` 时读计数行,没有则全扫,结果相同」;`652` 的端口契约也不动。计数只是加速,不是正确性的依赖:没迁移的库一律走全扫。
6. **内存 store 不动**:它仍是逐行循环,继续做 `654` 对拍的口径参照。
7. **`max_seq` 要的前缀从哪来(2026-12-11 读码时发现的设计缺口)**:写口 `upsertQuest(row)` 与回填都拿不到调用方的 `idPrefix`,而存储层现在不知道 `dyn_${roomId}_` 这个约定(它只由 `dynamic_quest.ts:214` 的 `questIdPrefix` 定义,经读口入参传进来;存储层的导入只有 `driver.sqlite.ts`、`livingworld_schema.ts` 和类型 [读码])。`dyn_count` 与 `dyn_last` 不要前缀,只有 `max_seq` 要。三条路:**(i)** 存储层写死 `dyn_${roomId}_`(复制一份约定,加一条判据钉住两处相等);**(ii)** `createSqliteLivingWorldStore` 多收一个 `questIdPrefix(roomId)` 注入参数(宿主在 `index.ts:603` 附近传入,多一处接线但只有一个约定来源;宿主能否直接取到 `questIdPrefix` 我没核 [没验到]);**(iii)** 读口首次登记(读口拿到入参前缀就能建行),但它违反第 5 条列的「读不写」判据,不推荐。我倾向 (ii)。见 D2。
8. **宿主接线与登记点**:迁移与回填挂在懒 store 的写路径上,不进 `bootstrap`(`WS-FND-104 / 156 / 165 / 168` 钉着「`bootstrap` 之后是 9 张表」)。现有 v7 就是在 `livingworld_lazy_store.ts` 的 `forWrite()`(`:57`)里调 `migrateLivingWorld(db, nowMs())`(`:59`)登记的,读路径不迁移;`server/src/index.ts:603` 构造懒 store [读码]。v8 的登记点有两个选择:**(a)** 第一次 `upsertQuest` 时才建表、回填、登记(推荐:`255-4a` 只写居民,库表数仍是 `n0 + 7`);**(b)** 并进 `forWrite()` 的第一次写,代价是 `255-4a` 的 `n0 + LIVING_WORLD_TABLE_NAMES.length`(`255:439`)要改成 `+ 8`,依据是本草案。回填 = 对 `quests` 里出现过的每个 `room_id` 各用该房间的前缀跑一次原聚合 SQL 写一行,与 DDL、版本行同一个事务 [推断,没实跑]。升级后到第一次写任务之前,读口仍走全扫(与现状同速);世界泵按 `MIN_POST_GAP_MS = 120_000` 的节奏发单,这段窗口通常不长,但房间一直满员(`ROOM_FULL`)时不发单,窗口会一直开着 [推断]。
9. **可选加固(D3)**:`nextQuestId` 算出 id 后做一次 `getQuest(id)`(主键查找),若已存在则全扫重算。理由见「风险与回滚」第 1 条。

**方案 E** 的改动面:只动 `livingworld_sqlite_store.ts`(闭包内缓存 + `upsertQuest` 增量 + 读口命中缓存),第 4 条的快 / 慢路径逻辑原样复用,没有 2、3、8 的迁移与接线。

### 判据、红行与变异(预览,不落树)

- `WS-FND-697` 对拍:随机世界里,每次 `upsertQuest` 之后,计数口径 = 原聚合 SQL = 内存实现的三个量。必须含覆盖写的四种形状:状态改写(过期不变)、过期改小、换房间、换来源;含 `maxSeq` 的边界(前导零、超出安全整数、全零、非 ASCII 数字、房间名含 `_` `%` `*` `[`)。内存 / `node:sqlite` 各跑一遍。
- `WS-FND-698` 原子性:在计数写入处注入故障 ⇒ 行写入一并回滚(事务外与外层 `atomic` 内两种);`ROLLBACK TO` 之后连接不留悬空保存点。
- `WS-FND-699` 迁移:v7 库用新程序、第一次 `upsertQuest` 时 ⇒ 登记 v8、v7 行与 checksum 不变、无 drift;旧数据由回填恰好计一次;读路径(构造 + 读一圈)不建表、不登记(与 `255-4a` / `7a`、`277-7`、`653-1a` / `1b` 同口径,原样绿);库里有未知版本(如 99)仍被护栏拒绝。
- 变异(预期每条被抓):快路径新增不加 `dyn_count`;覆盖写也加 `dyn_count`;过期改小时不走慢路径;读口在 `id_prefix` 不同时仍返回计数行;读口建表或登记(破坏「读不写」);去掉 `SAVEPOINT` 的 `ROLLBACK TO`;计数表缺失时抛错而不是回退全扫;慢路径只重算新房间不重算旧房间;回填漏掉某个出现过的房间;`parseQuestSeq` 放宽成 `parseInt`。
- 既有套件:`650` ~ `654` 的强度不降,**不放宽任何断言**。读码所得:`210:250-252` 只断言「全集含 v7 且无重复」,加 v8 不让它变红;`210:148` 的「9 张旧表 + 7 张新表 = 16」走 `migrateLivingWorld` 单独迁移,不含 v8;`255-4a` / `4b` / `7a`、`277-7`、`653-1a` / `1b` 在登记点选 (a) 且读口只读时预期不变。**以上都没实跑**(本机 Node 24 加载不了 `better-sqlite3`,`210` / `211` 本来就红),具体断言要等补丁出来在 Node 22 与 `node:sqlite` 两个驱动上跑 [没验到]。

### 风险与回滚

1. **计数与行失同步,后果是静默丢数据**:`maxSeq` 偏低 ⇒ `nextQuestId` 复用旧 id ⇒ `INSERT OR REPLACE` 把一条历史任务整行覆盖。失同步的来路有两条:绕过 `upsertQuest` 直接写 `quests`(今天 `server/src` 里没有这样的路径 [读码,grep]),以及**旧程序写了新库**。后者正是 v8 必须**登记进版本表**的原因:已登记 v8 的库,不认识 v8 的旧程序会被 `assertMigrationVersionSupported` 拒绝启动,而不是悄悄写出失同步的计数。所以第 3 条里不能「构造时顺手建表却不登记」。D3 的存在性核对是第二道闸,把静默覆盖变成慢但正确。
2. **升级后第一次写任务时的一次性全扫**:回填对每个出现过的房间各扫一次,大表上约 0.3 ~ 2 秒(`node:sqlite` 文件库 10 万行 415.59 ms、50 万行 1982.01 ms;`better-sqlite3` 内存库 10 万行 316.68 ms,两者不是同一个口径),若恰在世界 tick 里就是一次性卡顿,且发生在读口那次全扫之后。缓解:宿主启动时显式调一次迁移加回填,不进 tick [推断,启动序我没读全]。
3. **读路径保持只读,代价是登记延后**:读口不登记,所以升级后到第一次写任务之前仍走全扫;好处是 `255` / `277` / `653` 钉着的「读不建表、不登记」原样成立,接口语义与 `652` 契约不动。我没找到只读打开库的路径:对 `readOnly` / `fileMustExist` / `new Database(` / `new DatabaseSync(` 的 grep 在 `server/src` 无命中,但驱动构造点本身也没命中,说明构造写法不是这几个字面量,所以这条只到「没搜到」[读码,grep]。
4. **回滚**:纯新增表与版本行。回退提交后,库里已有 v8 行与 `quest_counters` 表,回退后的程序会因「版本 8 不认识」拒绝启动。可行的路径只有两条:从备份恢复,或手工 `DELETE FROM schema_migrations WHERE version = 8` 并 `DROP TABLE quest_counters`(护栏的报错文案明确不鼓励手改 `schema_migrations`,所以这一条需要用户点头)。**这是 A 相对 E 最实在的代价。**
5. **版本号冲突**:`CR-DRAFT-HOME-ACCESS.md:199` 也提了「新增 v8 旁路迁移段」,两份草案谁先合入谁占 v8,另一份顺延为 v9,不能各写各的 [读码]。
6. **真库验证有缺口**:本机 `/opt/node24/bin/node`(v24.13.0,ABI 137)加载 `better-sqlite3` 失败(`better_sqlite3.node` 按另一个 ABI 编译),`/usr/bin/node`(v22.22.1,ABI 127)能加载 [我跑了]。所以 `WS-FND-210` / `211` 在 Node 24 上本来就红(与基线逐行同红)。`SAVEPOINT` 与触发器两个探针已在两个驱动上各跑一遍,结果相同 [我跑了];聚合耗时 `better-sqlite3`(Node 22、内存库)1 万行 29.50 ms、10 万行 316.68 ms [我跑了,`bs3_probe.cjs`,与 `node:sqlite` 文件库的读数口径不同,不能互相比较]。服务器 Node 24 上 `better-sqlite3` 是否同样不符,我没核对 [没验到]。
7. **性能口径**:计数行读口的 0.03 ~ 0.04 ms 是在**空的** `quest_counters` 表上量的,只代表单次主键查询的固定开销;有数据时仍是一次主键查找,预期同量级 [推断]。写入增量:10 万行表上无计数 10.3 µs/次、带计数 14.9 µs/次,增量约 4.6 µs/次 [我跑了,`bench2.mjs`,2 万次、单个外层事务、只比 CPU 增量]。

### 没验到

- 线上库的真实 `quests` 行数、增长速度;现在离「一年上界」有多远。
- 登记点选 (a) 还是 (b)(见建议改法第 8 条),以及宿主启动时能否显式预热迁移;`livingworld_lazy_store.ts:57-130` 我只读到 `forWrite()` 的入口与 `:59` 的迁移调用,没读全。
- `WS-FND-211` 与 `380` 钉了什么断言(没读);`210` / `255` / `277` / `653` 已读到的几条见「判据」末条,全部没实跑。
- `dynamic_quest.ts:300` / `:320` / `:375` 三处 `upsertQuest` 的上下文是否改过 `expiresAt` / `roomId` / `sourceType`。
- 服务器上 `better-sqlite3` 与 Node 24 是否同样不符;`index.ts` 能否直接取到 `questIdPrefix`(前缀来源 (ii) 的前提)。
- 部署是否确为「同一个库只有一个写进程」(方案 E 的前提)。

### 需要裁决

- **D1 方案**:A 持久计数(推荐;一次性全扫、之后跨重启 O(1),代价是 v8 与回滚走备份)/ E 进程内计数(零 schema,每次启动全扫一次)/ 暂不做(线上行数还没读到,可先量再定)。**2026-12-11 用户裁决:选 A。**
- **D2 前缀来源与登记点**(读码时发现的设计缺口,不是用户裁决过的):前缀 (i) 存储层写死 `dyn_${roomId}_` / (ii) 构造注入 `questIdPrefix`(倾向)/ (iii) 读口首次登记(违反「读不写」判据,不推荐);登记点 (a) 第一次 `upsertQuest`(倾向,`255-4a` 不动)/ (b) 并进 `forWrite()` 的第一次写(要改 `255:439`)。读口保持只读,所以不再有「新增显式登记口」这个选项。**2026-12-11 用户裁决:前缀选 (ii) 构造时注入 `questIdPrefix`;登记点选 (a) 第一次 `upsertQuest` 时(`255:439` 不动)。**
- **D3 是否加 `nextQuestId` 的存在性核对**:倾向加。它是 A 方案防静默覆盖的第二道闸,每次发单多一次主键查找。**2026-12-12 用户裁决:加。**`nextQuestId` 取到 `maxSeq + 1` 后先用 `getQuest` 核对候选 id,已存在就回到本地全扫重算(`quests` 目录不 import `db`,所以序号解析在 `dynamic_quest.ts` 里另写一份,口径与 `parseQuestSeq` 一致,由 697 对拍);判据 `WS-FND-700`。此前「实现按保守默认不加」的说法作废。
- **D4 版本号**:与 `CR-DRAFT-HOME-ACCESS` 谁先占 v8。**2026-12-12 用户裁决:本方案占 v8,`CR-DRAFT-HOME-ACCESS` 顺延为 v9。**那份草案里占用 v8 的各处已同步改成 v9;它仍是草案,没有落地。
- **D5 旧行归档 / 删除**:本稿不含。它会改变 `dynamicCount`、进而改变随机种子与发单结果,需要单独的玩法裁决。**2026-12-12 用户裁决:先出归档方案文档。**本稿与已合入的实现都不动旧行;归档方案另写成文档,方案批之前不写补丁。

### 实现落地(2026-12-11,与上面方案正文不一致处以本节为准)

- **文件**:新增 `server/src/db/quest_counters.ts`(DDL、`migrateQuestCounters`、`parseQuestSeq`、表存在查询);`repo.ts` 加 `QUEST_COUNTERS_MIGRATION_VERSION = 8` 并进 `knownMigrationVersions()`;`livingworld_sqlite_store.ts` 的 `upsertQuest` 与 `dynamicQuestStats`;`livingworld_lazy_store.ts` 的 `forQuestWrite()`;`index.ts` 注入 `questIdPrefix`;`livingworld_types.ts` 的接口注释。
- **与正文第 5 条的两处不同**:读口命中计数行且前缀相同才直接返回;**房间没有计数行时回到全扫,不回 `{0, null, 0}`**,因为计数行是该房间第一次写任务时才建的,「没有行」不等于「没有任务」。因此**没有单独的回填**:第一次写任务时,该房间用原聚合 SQL 全扫重建计数行,等价于回填。
- **漂移**:`lazy_store` 每个实例核对一次 v8 的 checksum,漂移则抛 `QUEST_COUNTERS_MIGRATION_DRIFT` 拒写任务;表在不在每次现查、不缓存,因为迁移跑在调用方的 `atomic` 里,回滚会把 DDL 一并收回。
- **没有前缀注入的 store**(单测直接构造):写口删掉该房间的计数行,读口回全扫,不会写出错的计数。
- **判据**:`WS-FND-697`(随机序列对拍,含覆盖写四种形状)、`698`(原子性)、`699`(迁移与登记,在每个可加载的驱动上各跑一遍)。基线拷贝上三个都整体加载失败(rc=1);树上 Node 24 为 3/3、4/4、7/7,Node 22 为 3/3、4/4、14/14 [我跑了]。变异检验 14 个全被抓、0 存活、锚点全部命中 [我跑了,`/root/review/.tools/qc_mutate.py`]。
- **牵动套件**:Node 24 上 255 / 277 / 380 / 508 / 600 / 650 ~ 654 / 133 / 143 / 244 与基线读数相同;Node 22 上 210 为 31/31、211 为 136/136。`WS-FND-175` 一度红在 `DECISIONS.md` D-26 表的 `index.ts:663`(`index.ts` 多了三行,该行挪到 666),已改文档行号、没动代码与判据,回到 9/9。`MODULES.md:83` 三处导入行号同样随文件挪动而订正。
- **没验到**:没有在真实体量的表上量过落地后的读写耗时,10 万行 415.59 ms 与每次写多约 4.6 µs 仍是仓外合成读数;`upsertQuest` 现在每次多一次 `sqlite_master` 查询、一次主键读旧行,生产里的泵与结算路径没跑真浏览器 / 真 `play.ts`;服务器 Node 24 上 `better-sqlite3` 是否加载失败没核。

### 复现命令

```bash
# 聚合 SQL 在 1k / 1w / 10w / 50w 行下的单次耗时(写 /tmp/qbench/db,跑完自删)
/opt/node24/bin/node --no-warnings /root/review/.tools/quest_counters_probe_src/bench.mjs
# 覆盖索引与计数表写入增量(含 26.28 万行一档)
/opt/node24/bin/node --no-warnings /root/review/.tools/quest_counters_probe_src/bench2.mjs
# INSERT OR REPLACE 与触发器
/opt/node24/bin/node --no-warnings /root/review/.tools/quest_counters_probe_src/trigger_probe.mjs
# SAVEPOINT 三种情形
/opt/node24/bin/node --no-warnings /root/review/.tools/quest_counters_probe_src/savepoint_probe.mjs
# 同样的 SAVEPOINT / 触发器探针加聚合耗时,换 better-sqlite3(只有 Node 22 能加载)
/usr/bin/node --no-warnings /root/review/.tools/quest_counters_probe_src/bs3_probe.cjs
```

### 对其他文档的影响(只列不改)

- `docs/GAME-VISION.md` G69(第 133 行)与 §5.4:本稿合入前只记「提案已写、待批」;裁决后再回写读数与结论。
- `docs/COVERAGE-MATRIX.md:554` / `:560`(`livingworld_schema.ts` / `repo.ts` 的符号行):A 方案落地时新文件与 `QUEST_COUNTERS_MIGRATION_VERSION` 要补行。
- `docs/MODULES.md`:不新增目录;新文件在 `server/src/db/` 内,依赖方向与 `livingworld_schema.ts` 相同(读 `repo.ts` 的常量与 `checksumOf`),`WS-FND-244` 的边表预期不变 [推断,落地时要实跑]。
- `docs/CR-DRAFT-HOME-ACCESS.md:199`:v8 编号冲突(见风险 5)。
- `docs/CR-DRAFT-DEGRADE-NO-PERSIST.md:164-165`:该稿说「不加 `schema_migrations` 版本 ⇒ 不牵动 210 / 211」,对 A 方案不成立,对 E 方案成立;互不影响,仅提示读者别混用。
