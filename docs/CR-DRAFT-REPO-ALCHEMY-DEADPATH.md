# CR 草案:`server/src/db/repo.ts` 里炼金配方与物品实例的读写函数——一半没有生产调用方,一半读着一张没人写的表

> **2026-12-14 用户已裁(只回写文档,未实现,动手排在概念图出齐之后):** D1 = 都不删(这是我重问时的选项标签「C 都不删」,不是草案 §3 里的 C 档);D2 = 本 CR 不处置,并入 `CR-DRAFT-ITEM-INSTANCE` 待裁 4 与 `DECISIONS.md:72` 一起裁(12-14 重问后待裁 4 已裁:**B 启用 `ai_item_instances`**,与该草案倾向相反;`DECISIONS.md:72` 本轮没动,还没回写);D3 = **做,12-14 重问后选「C 做:改 `schema.sql`」**(把生产配方存储迁到 `ai_alchemy_recipes`)——这是本草案不推荐的一项,与 §3.3 的倾向相反。代价见 §3.3:改 `schema.sql` 会触发 checksum 漂移、拒启动。怎么改而不被拒(要不要新迁移版本、改哪些列)、线上已有行怎么迁,还没定;线上 v1 checksum 是否等于现行 `schema.sql`、两张表的真实行数也没验到,实现前要先只读核对,再向用户确认迁移方案;D4 = 两张表保留;D5 = 本 CR 一并订正。D1「都不删」加 D3「做」合起来的意思是:这批函数不删,并要接成生产路径,所以 §3 里倾向「D3 不做」的那一条作废。正文保留各档原文作依据,与本块不一致处以本块为准。

> 状态:**草案,未实现,未登记 `docs/CHANGE_REQUESTS.md`**。只有文档:没动产品代码、测试、判据、判据常量,也没碰 `schema.sql`。基线 `14ad17e`(`host` 主树)。预留 CR 号 `CR-37`;判据号待登记时分配(`701` 起已被 CR-35 草案占用)。
>
> 来源:2026-12-13 G 分诊批 3(仓外 `/root/review/.tools/g_triage/verdicts.md` 的「批 3 alchemy/repo」)的初判,加主代理给的线索。**未经用户裁决**。线索与我读到的不一致之处,以我读到的为准,逐条写在 §2.8。
> 标注约定:[读码] 读源码原文所得;[我跑了 grep] 跑过只读命令并看到输出;[推断] 由读码推出、未实测;[没验到] 没有读到。
> 实现前不得改动任何产品代码、测试、文档与 `schema.sql`。删代码要有 CR 与用户点头(此条来自主代理的指令;项目 `AGENTS.md` 里我读到的相关条款是:§2「注释是契约的一部分,不许删注释」「删断言 / 放宽阈值 = 放水」「`shared/**` 冻结层改动要走 CR」,没读到逐字对应「删代码要 CR」的一条)。

## 1 为什么要这个 CR

玩家屏幕上看不到任何差别;这是维护面的问题,有两处:

- `repo.ts` 里有一套 17 列的配方存储(表 `ai_alchemy_recipes`),生产实际用的是另一套 7 列的(表 `alchemy_recipe`,`server/src/alchemy/`)。前一套在生产里没有任何写入口与读入口 [我跑了 grep]。同一个概念两处声明,下一个改配方存储的人挑错的概率不是零:`docs/CR-DRAFT-DEGRADE-NO-PERSIST.md:90` 已经为此专门辨析过一次「本树有两套配方存储」。
- 物品实例这半边更微妙:**写口**只有测试调用(`addItemInstance`),但**读口**在生产里每次库存操作都会被走到(`totalItemsOf` → `listItems`),读的是一张代码上没人写的表。所以它不是「整块死代码」,不能一删了之。

另一个触发点:`judgement_audit` 的 G 检测器把 `repo.ts` 的两个记录类型各配出了候选(`g_all.tsv` 第 91~93 行,见 §2.7),G 分诊初判它们不是「层间有意传递」,不该按假阳性登记,要用户裁:登记成已定性无害、另开清理 CR、或先挂账。本稿是「另开清理 CR」这一条,把它拆到能裁的粒度。

## 2 已核对的事实与没核对的事实

### 2.1 符号清单(行号为本次读到的)

`repo.ts` 共 3657 行 [我跑了 `wc -l`]。

| 段 | 行 | 符号 |
| :--- | :--- | :--- |
| 配方组(R) | 796 段头;798 `RecipeRecord`;818 `upsertRecipe`;827 `incrementCraftCount`;836 `getRecipe`;840 `listTopRecipes`;段止 845 | 5 个符号,共 50 行 |
| 实例组(I) | 847 段头;849 / 858 `EquipSlot`(常量 + 类型);860 `ItemInstanceRecord`;873 `addItemInstance`;881 `listItems`;886 `consumeItem`;908 `let badQuantityRows`;911 `badQuantityRowCount`;916 `resetBadQuantityRowCount`;945 `totalItemsOf`;段止 956 | 共 110 行 |
| 主键表 | 77 `ai_alchemy_recipes: ['recipe_hash']`;78 `ai_item_instances: ['instance_id']` | `TABLE_PRIMARY_KEYS` 的两项 |

主代理线索里的「约 788~830」「约 852~885」与实读不符(实际 796~845、847~956),线索里的函数名不全:另有 `consumeItem`、`totalItemsOf`、`badQuantityRowCount`、`resetBadQuantityRowCount`、`EquipSlot`。

### 2.2 调用方三栏 [我跑了 grep,逐条读原文定性]

grep 范围:`server`、`shared`、`client`、`scripts`、`tests`(`*.ts/tsx/js/mjs/cjs`),排除 `node_modules`、`dist`、`.git`,排除 `repo.ts` 自身。命名空间导入(`import * as repo`)与 `repo[...]` 动态访问也查了:这组符号没有走这两条路的命中。

| 符号 | 生产调用方 | 测试调用方 | 注释 / 审计登记 / 文档 |
| :--- | :--- | :--- | :--- |
| `RecipeRecord` | 0 | `WS-07.test.ts:77`(类型导入)、`689` | 仅 `COVERAGE-MATRIX.md:570` |
| `upsertRecipe` | 0 | `WS-07:71`(导入)、`697`、`698`、`705`(A19)、`713`(A20) | `COVERAGE-MATRIX.md:568`、`CR-DRAFT-DEGRADE-NO-PERSIST.md:90` |
| `incrementCraftCount` | 0 | `WS-07:54`(导入)、`699` | `COVERAGE-MATRIX.md:568` |
| `getRecipe` | 0 | `WS-07:51`(导入)、`700` | 同上 |
| `listTopRecipes` | 0 | `WS-07:57`(导入)、`701` | 同上 |
| `addItemInstance` | **0**(`room.ts:5035`、`5132`、`5499` 三处全是注释) | `WS-07:44`(导入)、`719`;`WS-FND-129:52`(导入)、`220`、`259`、`260`;`WS-FND-155:54`(导入)、`380` | `repo.ts:932~933`、`2001` 注释;`WS-FND-129:185` 注释 |
| `listItems` | **直接 0;间接有**:`totalItemsOf`(`repo.ts:947`)调它,见下一行 | `WS-07:56` 只有导入、没有调用;`WS-FND-129:52`(导入)、`262`、`267` | `bosses/runtime.ts:260`、`bosses/raid.ts:205` 两处注释 |
| `totalItemsOf` | **有**:`room.ts:5158`(`authoritativeItemTotal`),`room.ts:75` 导入 | `WS-07:69`(导入)、`724`、`727`、`729`;`WS-FND-129:53`(导入)、`186`、`201`、`221`、`263`、`270`、`296`、`298` | `room.ts:2160`、`5130`、`5131`、`world_sim.ts:6781` 注释 |
| `consumeItem` | 0 | `WS-07:47`(导入)、`726`、`728`、`730`;`WS-11:1904~1961`;`WS-04:1425~1440` | `bosses/runtime.ts:260`、`raid.ts:130`、`138`、`205` 注释;`scripts/live-path-audit.ts:536~538` 登记;`DECISIONS.md:72`、`CHANGE_REQUESTS.md:144` 等 |
| `badQuantityRowCount` / `resetBadQuantityRowCount` | 0(`totalItemsOf` 内部给 `badQuantityRows` 加一,`repo.ts:950`) | `WS-FND-129:52`、`53`(导入)、`247`、`248`、`264` | 仅 `COVERAGE-MATRIX.md:568` |
| `EquipSlot` | 0(只被 `ItemInstanceRecord.slot` 的类型引用,`repo.ts:864`) | `WS-FND-129:52`、`212`、`256` | 同上 |
| `ItemInstanceRecord` | 0 | `WS-FND-129:55`(类型导入)、`208`、`259`、`260` | `COVERAGE-MATRIX.md:570` |

`repo.ts` 内部:配方组五个符号只在 `798~845` 内部互引,段外无引用;实例组内部是 `totalItemsOf → listItems`(`947`)。

**生产里实例组那条活路径**(逐跳读过):

1. `room.ts:5154~5165` `authoritativeItemTotal` 在 `this.db` 非空时返回 `totalItemsOf(this.db, userId) + local`,用 `try/catch` 吞掉库错误退回 `local`。
2. 它的两个调用点:`room.ts:3483`(`grantStartingInventory`,定义 `3434`,调用方 `3072`、`3266`)与 `room.ts:5055`(`applyInventory`,定义 `5047`)。
3. `applyInventory` 在 `server/src/net/actions/` 与 `room.colyseus.ts` 下 15 个文件里出现(`use_item.ts:303`、`use_alchemy_furnace.ts:421`、`435`、`open_chest.ts:455`、`483`、`place_automation.ts:466` 等,其中 `types.ts`、`room.colyseus.ts` 各一处是否为调用没逐个读)。
4. 生产里 `this.db` 非空的条件:`index.ts:641` `resolveDb` 给出真库,`index.ts:686` `new RoomRuntime(rtOpts, db)`;内存模式(`db === null`)时这条路径不走。

结论 [读码 + 推断]:有真库时,每次库存操作多一次对 `ai_item_instances` 的 `select`,表里没有生产写入的行,恒得 0。这个读口有索引(`schema.sql:220~221` 的 `owner_id` 索引),单次耗时我没量。

### 2.3 两套配方存储 [读码]

| 项 | `ai_alchemy_recipes`(`repo.ts` 套) | `alchemy_recipe`(生产套) |
| :--- | :--- | :--- |
| 声明 | `schema.sql:147`(外键 `165`);记录类型 `RecipeRecord`(`repo.ts:798`) | `cache.ts:53` 的 `SQLITE_DDL`;行类型 `AlchemyRecipeRow`(`shared/types/alchemy.ts:182`) |
| 列数 | 17 | 7 |
| 约束 | `k_inputs` 2~4、`rarity_tier` 0~3、`t_eff > 0`、`q_score > 0`、`p_budget >= 0`、`craft_count >= 1` 的 CHECK;`first_crafter_id` 外键 → `users(id)` ON DELETE SET NULL | 无 CHECK、无外键 |
| 写入口 | `upsertRecipe` / `incrementCraftCount`(生产 0 调用) | `SqliteRecipeStore.put` / `bumpCount`(`sqlite_store.ts:116` 起);UPSERT 与计数 SQL 在 `cache.ts:72`、`77`;上游调用 `cache.ts:280~317`、`forge_jobs.ts:263` |
| 读口 | `getRecipe` / `listTopRecipes`(生产 0 调用) | `get`(`SQL_GET_RECIPE`,`cache.ts:79`)、`recipeKeys`(`sqlite_store.ts:55` 的 `SQL_RECIPE_KEYS`,按 `created_at` 升序) |
| 建表时机 | 库启动时 `migrate()` 执行 `schema.sql` | 第一次 `put` 才就地 `CREATE TABLE IF NOT EXISTS`(`sqlite_store.ts` 文件头:构造不碰库,装配零副作用) |
| 装配 | 无 | `index.ts:458` `assembleAlchemy`,连接取 `archiveDb.connection()`,与上面那些表在**同一个库文件**;`assembly.ts:50` 在 `conn === null` 时退到 `MemoryRecipeStore` |
| 排行 | `schema.sql:215~217`:`idx_ai_alchemy_recipes_craft_count`,注释写「博物架 / 全服首次合成榜:按 craft_count 倒序」 | 只有 `idx_alchemy_created`、`idx_alchemy_category`,没有 `craft_count` 索引、没有 Top-N 读口 |

字段重合:`RecipeRecord`(17 个)与 `AlchemyRecipeRow`(7 个)按**同名**数,只共享 **4 个**:`recipe_hash`、`item_name`、`craft_count`、`created_at`。`RecipeRecord` 独有 13 个(`input_ids`、`k_inputs`、`category`、`rarity_tier`、`t_eff`、`q_score`、`p_budget`、`stats_json`、`visual_json`、`pixel_icon_json`、`llm_model`、`first_crafter_id`、`last_crafted_at`),`AlchemyRecipeRow` 独有 3 个(`discoverer_name`、`item_category`、`llm_schema_json`)。`g_all.tsv` 第 92 行的 shared 列只列了 3 个名字(缺 `created_at`),检测器是否把它当通用字段略去,我没读检测器源码,[没验到]。

是不是「两份并行实现」:**不是对称的两份**。生产写入只有 `alchemy_recipe` 一套;`ai_alchemy_recipes` 一套有完整的读写函数与测试,但生产 0 调用,是一套没人接的实现。`ai_alchemy_recipes` 的 `NOT NULL` 列里有 12 列是生产配方流程根本不产出的(`input_ids`、`k_inputs`、`category`、`rarity_tier`、`t_eff`、`q_score`、`p_budget`、`stats_json`、`visual_json`、`pixel_icon_json`、`llm_model`,外加 `last_crafted_at`),这是 §3.3 估算 D3 的依据。

其他提及 `ai_alchemy_recipes` 的生产文件:`memory_db.ts:43`、`45`(外键声明)、`content/registry.ts:14`、`content/baseline.ts:26`(两处注释,把 `ai_alchemy_recipes.recipe_hash` 列为物品 ID 的使用处)[我跑了 grep]。线索里「生产里只剩注释和外键声明」基本成立,再加上 `repo.ts:77` 的主键表。

### 2.4 表声明与迁移机制 [读码]

- `migrate()`(`repo.ts:295~322`)读 `schema.sql` 全文,算 FNV-1a checksum(`checksumOf`,`repo.ts:262`),与 `schema_migrations` 里 v1 那一行比;不一致 ⇒ 返回 `drift`,**一条 DDL 都不执行**。`SqliteDb.bootstrap` 在 fail-closed 时抛「checksum 漂移,拒绝启动」(`driver.sqlite.ts:190~193`)。所以:**改 `schema.sql` 的任何一个字节(包括注释),都会让已登记 v1 的库拒绝启动**。线上库里 v1 的 checksum 是否等于现行文件的 checksum,[没验到](没开真库)。
- 两张表各有表数 / 索引钉子:`WS-07.test.ts` 的 A02(`210`)读 `schema.sql` 文本断言建表数恰为 9 且清单含这两张;A06(`254~260`)断言 `ai_item_instances.owner_id` 与 `ai_alchemy_recipes.craft_count` 两条索引存在。`repo.ts` §15 的注释(约 2008 行起)也写着「表数与迁移版本集合被既有判据逐行锁着」(我读到的是注释,没读被点名的套件)。
- 驱动白名单:`driver.sqlite.ts:65` 的 `ALLOWED_TABLES` 由 `TABLE_PRIMARY_KEYS` 派生,未登记的表名抛错(`68`)。`totalItemsOf` 还在读 `ai_item_instances`,所以**这两个主键表条目在 D1 的 A、B 档都不能删**。
- `MemoryDb` 自己声明了四条外键(`memory_db.ts:43~46`):`ai_alchemy_recipes.first_crafter_id → users`、`ai_item_instances.owner_id → users`(CASCADE)、`recipe_hash → ai_alchemy_recipes`(SET NULL)、`bound_room_id → rooms`(SET NULL)。`WS-FND-155:378` 的注释依赖其中 `owner_id` 那条「真外键」。
- 视图与触发器(`schema.sql` 约 236、251 行起)的正文是否引用这两张表:全仓 grep 表名只命中 `schema.sql` 的 16、18、146~147、168~169、182、216~225 行,没有命中视图 / 触发器行 [我跑了 grep]。

### 2.5 测试引用面

| 套件 | 在测什么 | 与本 CR 的关系 |
| :--- | :--- | :--- |
| `WS-07.test.ts` A19(`685~707`) | 配方 `craft_count` 累加、Top 榜排序、`k_inputs=5` 抛错 | **唯一**以配方组为对象的用例;删 R 组则它失去对象 |
| 同 A20(`709~732`) | 实例「条目守恒」:`addItemInstance` 种行、`totalItemsOf` 读、`consumeItem` 扣到 0 删行;用 `upsertRecipe` 种外键父行 | 同时依赖 R 组与 I 组 |
| 同 A02(`210`)、A06(`254~260`) | 读 `schema.sql` 文本断言表数与索引 | 只要 `schema.sql` 不动就不受影响 |
| `WS-FND-129`(`FND129-1` 在 `178`、`-2` 在 `204`、`-3` 在 `244`、`-4` 在 `273`) | 容量闸的基准 = 已落盘 + 房间账。`-1`、`-2` 用 `totalItemsOf` 读基准;`-2`、`-3` 用 `addItemInstance` 种已落盘行;`-3` 种一条 `quantity: NaN` 的坏行验证 `totalItemsOf` 跳过并计数;**`-4`(`296`、`298`)用源码文本钉死 `authoritativeItemTotal` 方法体含 `totalItemsOf(this.db, userId) + local` 且不含 `return totalItemsOf(this.db, userId);`** | I 组读口与计数器的主要使用者;`-4` 是一条判据,不能为了删代码改弱 |
| `WS-FND-155`(`FND155-9`,`371`) | 库基线里已有东西的人不发起始背包(闸 2);`addItemInstance` 种行(`380`),依赖 `owner_id` 真外键 | 依赖 `addItemInstance` |
| `WS-11.test.ts` task-38(`1904~1961`)、`WS-04.test.ts` task-38(`1425~1440`) | 两条「`consumeItem` 是真死代码」的钉子:断言有定义、签名按 `instanceId`、全生产树 0 调用点 | 钉住 `consumeItem` 存在;删它则两条要改写 |
| `WS-FND-246:240` | `ok(!names.includes('ai_alchemy_recipes'), …)`:生产配方库不建 `ai_alchemy_recipes` | 与本 CR 方向一致,不受影响 |
| `WS-06:1020`、`WS-FND-246`、`252`(`127~137`)、`253`、`275`(`168`) | 都钉 `alchemy_recipe`(单数)的 DDL / 表数 / SQL 文本 | 生产套的钉子;只在 D3 时受影响(5 个套件) |
| `WS-FND-01:9`、`WS-FND-156:274`、`WS-04:1427`、`WS-11:1906` | 只在注释里提到两表 | D1 的 B / C 档要看注释是否失真 |

### 2.6 文档与审计提及面 [我跑了 grep]

`docs/`、`scripts/`、`README.md`、`PLAY.md` 里命中符号或表名的**行数**(按文件):`WS-07-net-persist.md` 13、`CR-DRAFT-DEGRADE-NO-PERSIST.md` 5、`CR-DRAFT-ITEM-INSTANCE.md` 4、`CHANGE_REQUESTS.md` 3(`144`、`271`、`330`)、`WS10-INVULN-VERDICT.md` 2、`COVERAGE-MATRIX.md` 2(`568`、`570`)、`scripts/live-path-audit.ts` 2(`536`、`538`)、`ID-CROSSCHECK.md` 1、`EXTENDING.md` 1(`286`)、`DECISIONS.md` 1(`72`)。`GAME-VISION.md`、`README.md`、`HANDOVER.md`、`PLAY.md` 为 0。

- `scripts/deadcode-audit.ts` 对这组符号的 grep 为 0 命中(它的 `KNOWN_BACKLOG` 在 `261` 行,我没读条目格式);该审计的自动扫描会不会报它们,没运行,[没验到]。`live-path-audit.ts:536` 只登记了 `consumeItem`(twin 写「未确认」)。
- 已有两份草案谈过这块:`CR-DRAFT-DEGRADE-NO-PERSIST.md`(`90`、`117`、`172`、`582` 写明两套存储,且 `ai_*` 两表无生产写入方);`CR-DRAFT-ITEM-INSTANCE.md:197`、`209` 把「`ai_item_instances` 的去留」列为待裁决 4,倾向「继续零写入,实例只进账本 `$i`」。本稿的 I 组范围与它**同题**,见 §3.1、§5。
- 历史文档里有已过期的行号引用:`WS10-INVULN-VERDICT.md:220`(`repo.ts:624`)、`ID-CROSSCHECK.md:181`(`repo.ts:615`)、`CHANGE_REQUESTS.md:271` 与 `WS-07-net-persist.md:847`(`repo.ts:631`)、`CR-DRAFT-ITEM-INSTANCE.md:49`(`repo.ts:837-889`)。现行行号见 §2.1。
- 来历:`git log -S` 对这些函数都只追到 `1d01609`(2026-11-20),而 `repo.ts` 在本库里最早的提交就是它(全库共 366 个提交)。所以「何时写的、谁写的」追不到,[没验到]。

### 2.7 G 候选与水位 [读码 + 我跑了 grep / awk]

- `/root/review/.tools/g_triage/g_all.tsv` 共 160 行,含表头,**数据 159 行**,与审计输出 `/tmp/judgement_audit_20261213c.txt:64` 的「159 处 —— 新增 159」一致。
- 涉及 `repo.ts` 的只有 3 行(文件行号,表头算第 1 行):`91` `RecipeRecord ↔ ItemInstanceStats`(共享 `recipe_hash`、`rarity_tier`、`t_eff`)、`92` `RecipeRecord ↔ AlchemyRecipeRow`、`93` `ItemInstanceRecord ↔ ItemInstanceStats`(共享 `instance_id`、`owner_id`、`recipe_hash`)。另有第 `60` 行 `cache.ts:355` `BuildRowInput ↔ AlchemyRecipeRow`,不涉及 `repo.ts`,本 CR 的任何一档都不会让它消失。`judgement_baseline.ts` 里没有这几个类型名的登记(grep 为 0)。
- 水位常量 `G_CANDIDATE_WATERMARK = 97`(`judgement_baseline.ts:715`)。守卫比的是**含已登记在内的总命中数**:`judgement_audit.ts:1749~1756` 把每个命中(无论 `registered` 与否)都 `push` 进 `hits`,`1842~1845` 用 `perDetector.get(d.id).length` 求总数,`1849~1850` 拿它和 `wm` 比。本基线的审计输出:「G:候选 159 条 超过水位 97」(输出文件 `242`),`--baseline` 因此 exit 1(`408`)。
- 所以「回不到 97」**成立**:现在超 62 条(159 − 97)。按 `g_all.tsv` 推算本 CR 最多让总数少 3 条:A 档、B 档少 2 条(第 `91`、`92` 行;`ItemInstanceRecord` 仍被 `listItems` 用,第 `93` 行留着),C 档少 3 条。即 159 → 157 或 156,仍远高于 97。这是按 tsv 行推的 [推断],**没有重跑审计**。

### 2.8 与主代理线索不一致的几处

1. **`listItems` 不是「没有生产调用方」**:`totalItemsOf → listItems`,`room.ts:5158` 在生产路径上读它(读空表)。线索只 grep 了 `repo.ts` 之外的名字,漏了 `repo.ts` 内部的转调。
2. 实例组比线索多出 `totalItemsOf`、`consumeItem`、`badQuantityRowCount` / `resetBadQuantityRowCount`、`EquipSlot`;`consumeItem` 已经有两条测试钉成「死代码」、一条审计登记,处境和其余几个不同。
3. `AlchemyRecipeRow` 声明在 `shared/types/alchemy.ts:182`;`cache.ts:355` 是 `BuildRowInput`,别和它混。
4. 行号:`room.ts` 里「只有测试调用」的注释在 `5035`、`5132`、`5499`;线索写的「5495~5503」是 `5499` 所在的那一块注释。
5. 「`addItemInstance` 3 处、`listItems` 2 处」我逐条读了:全是注释(见 §2.2),没有别的同名函数。
6. 顺带发现(不在本 CR 范围):`world_sim.ts:3013` 的注释写「`ai_item_instances.rarity_tier`」,而 `schema.sql:169~184` 的 `ai_item_instances` 列清单里没有 `rarity_tier`(它在 `ai_alchemy_recipes`)。我只读到那一行注释,上下文没读,是否另有所指 [没验到]。

## 3 方案

### 3.1 D1:删除死路径,三档范围

为什么分档:R 组生产 0 调用,干净;I 组里 `addItemInstance`、`consumeItem` 是测试专用,但**读口是活的**,而且 `WS-FND-129` 的几条判据、`WS-11` / `WS-04` 的 task-38 判据都钉着它们。一刀切会同时改判据和生产代码。

| 档 | 删什么 | 碰的测试 | 碰生产代码 | 检测器 G 候选 |
| :--- | :--- | :--- | :--- | :--- |
| **A 配方组** | `repo.ts:796~845` 整段(`RecipeRecord` + 4 个函数) | 删 A19;A20 的种子行改成不经 `upsertRecipe`(`recipe_hash` 传 `null`,或 `db.insert('ai_alchemy_recipes', …)` 直接种父行);`WS-07` 导入里删 5 个名字(`51`、`54`、`57`、`71`、`77`) | 无(`schema.sql`、`TABLE_PRIMARY_KEYS`、`MemoryDb` 外键全不动) | 少 2 条(`91`、`92`) |
| **B = A + 实例写口** | 再删 `addItemInstance`(`873`)、`consumeItem`(`886`) | A20 重写;`FND129-2`、`-3`、`FND155-9` 的种行改用 `db.insert('ai_item_instances', …)`(`MemoryDb` 与现状等价,见下);`WS-11` / `WS-04` task-38 里关于 `consumeItem` 的断言改写成「不存在」;删 `live-path-audit.ts:536~539` 条目 | 无,但 `room.ts:5035`、`5132`、`5499`、`repo.ts:932~934`、`2001` 这几处「`addItemInstance` 只有测试调用」的注释会失真,按 `AGENTS.md` §2 要当轮改正;`bosses/runtime.ts:260`、`raid.ts:130`、`138`、`205` 把 `consumeItem` / `listItems` 当装配建议的注释也会失真 | 同 A(少 2 条) |
| **C = B + 读口** | 再删 `listItems`、`totalItemsOf`、`badQuantityRows` 三件、`EquipSlot`、`ItemInstanceRecord`(即 `847~956` 整段) | `FND129-1` ~ `-4` 要重写;`-4` 的源码文本钉子要换成新的等价钉子,不能只删 | **有**:`room.ts:75` 导入、`5154~5165` 方法体、`3480~3483` 起的闸 2 注释、`5034~5037`、`5130~5150` 的整块「为什么不是有 db 就读 db」说明都要改 | 少 3 条(`91`、`92`、`93`) |

「用 `db.insert` 种行」的等价性:`addItemInstance` 只做 `quantity < 0` 抛错与重复主键抛错,然后 `db.insert`(`repo.ts:873~879`);`FND129-3` 用 `quantity: NaN` 种坏行,`MemoryDb` 下直接 `db.insert` 的行为与现状相同,因为 `addItemInstance` 本来就没拦住 NaN(`repo.ts:932~934` 自己写了)。真 SQLite 下 NaN 的绑定行为我没试过,[没验到]。

**我的倾向:A。** 理由:

- A 是唯一「生产 0 调用、测试只在一个套件里、不碰生产文件、不碰判据文本钉子」的一档,回滚是一个 `git revert`。
- 它的代价是丢掉 `listTopRecipes`——`schema.sql:215` 注释说的「博物架 / 全服首次合成榜」唯一的读口实现。但这个榜单在生产里没人用;`CR-DRAFT-DEGRADE-NO-PERSIST.md:102` 说陈列目前只活在内存里(我没读 `alchemy_lab.ts` 原文)。如果用户想要持久化的榜单,应当在 `alchemy_recipe` 上做(它没有 `craft_count` 索引),不该复活这套。
- B、C 与 `CR-DRAFT-ITEM-INSTANCE.md` 待裁决 4(`ai_item_instances` 去留)和 `DECISIONS.md:72`(Boss 祭品要不要消耗)同题:`raid.ts:217` 的 `makeOfferingPort` 本来就是给 `consumeItem` / `listItems` 留的适配口(它在 `server` 与 `scripts` 里除定义外没有调用,`tests/` 里有没有,[没验到]),而生产的召唤走 `world_sim.ts:6620` 的 `prepaid` 桩 `{ countOf: () => 1, consume: () => true }`。这两个待裁项没定之前删 I 组,等于替它们做了裁决。
- 边际收益很小:A 让检测器 G 总数 159 → 157,水位问题不因此解决(§2.7)。**如果用户判断这点收益不值得动 `repo.ts`,「不删,走 D2」是同样站得住的选择。**

### 3.2 D2:保留,但在代码与审计清单里明确标为「预留,无生产调用」

做法(若选):

1. 在每个保留符号的定义处**追加**一行注释「预留,无生产调用(基线 `14ad17e` 核过;生产读口见 `totalItemsOf`)」,不删原有注释(`AGENTS.md` §2)。
2. 登记到审计清单:`live-path-audit.ts:536` 的 `consumeItem` 条目是现成的先例;`deadcode-audit.ts` 的 `KNOWN_BACKLOG`(`261`)条目格式我没读,[没验到],写进实现计划里先读再定。G 候选的登记走 CR-36(`judgement_baseline.ts` 是它的地盘,本稿不碰)。
3. 判据上不新增「必须保持 0 调用」的绊线:`WS-11` task-38 已经对 `consumeItem` 这么做了(`eq(callers, 0, …)`),它的作用是「有人接线时迫使他改标签」。是否对其余符号也这么做,留给用户裁。

适用:D1 选 A 时,B、C 范围内的符号按本条处理;D1 选「不删」时,整组按本条处理。

### 3.3 D3:接成生产路径——估算,不建议

**方向一:把生产配方存储迁到 `ai_alchemy_recipes`。** 触面:`cache.ts`(`SQLITE_DDL` 与三条 SQL 常量,`53~81`)、`sqlite_store.ts`(177 行,整个 SQL 层)、`assembly.ts`(65 行)、`forge_jobs.ts`,以及 5 个钉 `alchemy_recipe` 的套件(`WS-06`、`WS-FND-246`、`252`、`253`、`275`,见 §2.5)。更大的问题是数据:

- 生产行只有 7 列,目标表有 12 个 `NOT NULL` 列它们不产出(§2.3),要么编造默认值(`t_eff > 0`、`k_inputs 2~4` 这些 CHECK 逼着编造),要么改 `schema.sql`——而改 `schema.sql` 会触发 §2.4 的 checksum 漂移拒启动。
- `first_crafter_id` 是 `users(id)` 外键,生产的 `discoverer_name` 是显示名(`cache.ts:426` 的自检样例里是「小明」);两者不是一回事。
- 测试里 `category` 取 `'AI_CRAFTED'`,而生产 `AlchemyCategory` 在 `cache.ts:426` 的样例里是 `'PRANK_TOY'`;两边词表有无交集我没读枚举,[没验到]。
- 线上 `alchemy_recipe` 里已有的行(行数 [没验到])要搬过去。

**方向二:反过来,让 `repo.ts` 的函数改读写 `alchemy_recipe`。** 等于在 `repo.ts` 里再写一遍 `SqliteRecipeStore`,制造第三份实现,不解决问题。

**实例侧**:启用 `ai_item_instances` 的写口属于 `CR-DRAFT-ITEM-INSTANCE.md` 期 2 待裁决 4,不在本稿估算。

工时我不估:没有可参照的同类迁移读数。只给触面和风险:**两个方向都需要改 `schema.sql` 或编造数据,代价远大于 D1。倾向不做。**

### 3.4 D4:表声明保留,还是连表一起删

**倾向保留**(与 D1 的 A、B 档配套,表保持「已声明、无生产写入」)。理由与分析:

- 不改 `schema.sql` ⇒ checksum 不变 ⇒ 所有现存库、所有套件不受影响;回滚是 `git revert`。
- `CREATE TABLE IF NOT EXISTS` 不会删已存在的表。就算把两张表从 `schema.sql` 删掉,老库里它们照旧存在,新库没有——**两种库的形状从此分叉**,而且首先碰到的是 checksum 漂移拒启动。
- 真要物理删表,只能新开一个迁移版本(参照 `repo.ts` 里 v2~v8 各段的先例:独立 DDL、独立版本号,`knownMigrationVersions()` 在 `repo.ts:169`),执行 `DROP TABLE`。这会同时撞上:`WS-07` A02 / A06 的「9 张表」「两条索引」、`livingworld_lazy_store.ts:6` 注释里提到的 `WS-FND-165` / `156` / `168` 的「全新库 `migrate()` 之后是 9 张表」。要么让新库建了又删,要么改这些判据 [推断]。后者是改判据,不建议。
- `DROP` 不可逆。线上两表是否确实为空,我没开真库,[没验到]。「代码上没人写」不等于「库里没有行」。真要走这条路,第一步是只读的 `SELECT COUNT(*)`。

## 4 连带改动清单(实现时逐项同轮做;以 D1 = A、D4 = 保留为基准,B / C 的增量见 §3.1 表)

1. `server/src/db/repo.ts`:删 `796~845`。**被删函数的 docstring 里写着的「为什么」(`upsertRecipe` 的 k_inputs / rarity_tier 校验口径、`incrementCraftCount` 的「一世奇物冠名后的复用计数」)按 `AGENTS.md` §2 不能抹掉**:搬进本 CR 登记正文,再删。
2. `tests/WS-07.test.ts`:导入清单删 `getRecipe`(`51`)、`incrementCraftCount`(`54`)、`listTopRecipes`(`57`)、`upsertRecipe`(`71`)、`type RecipeRecord`(`77`);删 A19(`685~707`);A20(`709~732`)的种子行改写。`listItems`(`56`)在 `WS-07` 里只有导入没有调用,是已有的未用导入,本 CR 不动它(除非 D1 选 C)。
3. 文档:`COVERAGE-MATRIX.md:568`、`570` 里这些名字要订正(它是否由脚本生成,[没验到],实现时先读头部);`WS-07-net-persist.md` 里命中符号或表名的行(13 行,逐行内容没读)要判断哪些是被删符号的说明;`EXTENDING.md:286`、`content/registry.ts:14`、`content/baseline.ts:26` 讲的是表名,D4 = 保留时不动。
4. 与 `CR-DRAFT-DEGRADE-NO-PERSIST.md`(改 `cache.ts` / `sqlite_store.ts`)、`CR-DRAFT-ITEM-INSTANCE.md`(改 `shared/types/alchemy.ts`、`alchemy/attributes.ts`、`alchemy/index.ts`)的文件无重叠(D1 = A 时);B、C 档要和 ITEM-INSTANCE 草案一起排顺序。
5. 不新增目录、不新增跨目录依赖边,所以 `docs/MODULES.md` 与 `WS-FND-244` 的边表理应不动 [推断,没读它们]。
6. `AGENTS.md` §1 收工项:`typecheck ≤ 257`(基线读数我没跑,[没验到])、相关套件全绿并贴真实输出、新判据有牙并留前后对比、`GAME-VISION.md` 回写(它对这些符号 0 命中;是否要在 G 表里登一行,留用户定。注意别把 GAME-VISION 的 G 编号与审计检测器 G 混了)。门禁按 `AGENTS.md` §3 只在服务器跑。
7. 历史文档里的旧行号(§2.6 列的五处)与 `world_sim.ts:3013` 的失真注释:见 §5 D5。

## 5 要用户裁的几条

- **D1 范围**:A(只删配方组)/ B(再删实例写口)/ C(连读口一起删)/ 不删(=D2)。**倾向 A。** 若用户觉得收益不值得动 `repo.ts`,「不删」同样站得住。
- **D2 对保留部分的处置**:追加「预留,无生产调用」注释并进审计清单;是否对其余符号也加「必须保持 0 调用」的绊线(`WS-11` 对 `consumeItem` 已有)。**倾向:追加注释 + 登记,不加新绊线。** B、C 范围内的符号建议与 `CR-DRAFT-ITEM-INSTANCE.md` 待裁决 4、`DECISIONS.md:72` 一起裁。
- **D3 接成生产路径**:**倾向不做**(§3.3:要么编造 12 个非空列,要么改 `schema.sql` 触发拒启动)。 **⟵ 12-14 用户重问后裁「C 做:改 `schema.sql`」,与本行倾向相反,以头部裁决块为准。**
- **D4 表声明**:保留 / 连表删。**倾向保留**;连表删需要新迁移版本、改「9 张表」钉子、`DROP` 不可逆,且要先只读核对线上行数。
- **D5 顺带发现的两类失真引用**:五处历史文档里过期的 `repo.ts:行号`(§2.6),与 `world_sim.ts:3013` 把 `rarity_tier` 说成 `ai_item_instances` 的列。选项:本 CR 一并订正 / 只在本 CR 登记里记一笔 / 并入小发现类草案。**倾向:历史快照不动,`world_sim.ts:3013` 并入小发现类草案**(是否并入由主代理定)。

## 6 判据计划(号待登记时分配;每条都要有牙;只写计划,不执行)

「有牙」的做法参照 `WS-11` task-38 的 `consumeItem` 扫描:先剥注释与字符串字面量再匹配,**不扫 `tests/`**(它踩过测试源码自指把计数顶到 1 的假阳性)。

1. **删除落地判据**(D1 选 A / B / C 时):剥注释后,`server/src`、`client/src`、`shared`、`scripts` 里对被删符号零命中,且 `repo.ts` 不再导出它们。
   - 牙:变异 M1,把 `upsertRecipe` 的定义原样加回 `repo.ts` ⇒ 红。
2. **配方写入口唯一**:剥注释后,`server/src` 里出现 `ai_alchemy_recipes` 字符串的文件只能是 `db/schema.sql`、`db/memory_db.ts`、`db/repo.ts`(主键表那一行)。
   - 牙:变异 M2,在某个生产文件里加一句 `db.insert('ai_alchemy_recipes', …)` ⇒ 红。
3. **(仅 D2)预留清单**:清单里每个符号生产调用数仍为 0;有人接线时红,迫使他更新标签。
   - 牙:变异 M3,在 `room.ts` 里加一次对 `addItemInstance` 的真调用 ⇒ 红。
4. **要重写而非删除的现有判据**(B / C 档):`WS-11` / `WS-04` task-38 关于 `consumeItem` 的两条、`FND129-1` ~ `-4`、`FND155-9`、`WS-07` A20。每条要留「改写前后各自的断言对照」,**不许放宽**(`AGENTS.md` §2:删断言 = 放水;删的只能是对象已不存在的断言,理由写进登记)。A19 的三个行为(累加、Top 榜、`k_inputs` 越界)在生产存储侧是否各有等价判据,我没逐条验,实现前要先核,[没验到]。

前后对比(实现时留证):

- `node scripts/judgement_audit.ts --baseline` 的 G 总数:159 → 预期 157(A、B)或 156(C),贴真实输出,不要只贴预期。
- 被删名字的 `grep -rn` 前后输出。
- `WS-07`、`WS-FND-129`、`155`、`156`、`246`、`252`、`253`、`275`、`WS-04`、`WS-11` 的用例数与通过数前后对比(A19 删除应恰好少一条)。
- `tsc` 错误数前后对比,不得超过 `AGENTS.md` 的 257。

数据库迁移与回滚:

- D1 = A / B、D4 = 保留:**没有迁移**。`schema.sql` 不动 ⇒ checksum 不变 ⇒ `migrate()` 不会报漂移。回滚 = `git revert` 该提交,库文件不受影响。
- D4 = 连表删:需要新迁移版本,见 §3.4;回滚要靠删表前的库文件备份,不是代码回滚。

## 7 验收口径:玩家屏幕上多了什么

什么都没有。这是纯清理,玩家看不到任何差别。按 `AGENTS.md` §5,**不许**把「删了 N 行」「检测器 G 少了 2 条」「导入变少了」当体验验收;能写的只有工程验收:前后读数、套件全绿、判据有牙。

## 8 不在本 CR 里

- 不改 `schema.sql`,不动 `alchemy_recipe` 一套的存储与它的任何钉子;`CR-DRAFT-DEGRADE-NO-PERSIST.md` 的 M2(给 `alchemy_recipe` 加降级列)与本稿互不依赖。
- 不设计 `ai_item_instances` 的生产写口(归 `CR-DRAFT-ITEM-INSTANCE.md` 期 2)。
- 不实现 Boss 祭品的消耗(`DECISIONS.md:72`),也不决定 `makeOfferingPort` 去留。
- 不动 `G_CANDIDATE_WATERMARK` 与 `judgement_baseline.ts` 的登记(CR-36 的范围)。本 CR 对水位的影响最多 −3 条,不构成解决水位问题的理由,也不应被当成理由(§2.7)。
- 不跑 `verify`、不重跑 `judgement_audit`。

## 9 实现顺序(用户批准 D1 ~ D5 之后)

1. 在独立车道树里取前置读数:`tsc` 错误数、§6 列的套件、`judgement_audit` 的 G 总数(预期 159)、`live-path-audit` / `deadcode-audit` 输出;存档。
2. 先写 §6 的判据 1、2,确认它们在现状下**红**(被删符号还在);这就是「有牙」的第一半。
3. 按 D1 档位删除,同轮改测试、注释、文档;每删一块跑一次相关套件。
4. 跑 §6 的变异 M1、M2(和 M3),逐个确认变红,再还原。
5. 回写 `COVERAGE-MATRIX.md` 等文档;`GAME-VISION.md` 是否回写按 D5 / §4-6 的裁决。
6. 提交(子代理不 commit,由主代理统一提交推送);服务器另起一次同步与服务器侧门禁(`AGENTS.md` §3)。

## 10 没验到的,汇总

- 线上与测试库里 `ai_alchemy_recipes`、`ai_item_instances` 的真实行数(没开真库;「代码上没有写口」不等于「库里为空」)。
- 线上库 `schema_migrations` 里 v1 的 checksum 是否等于现行 `schema.sql` 的 checksum(决定「改 `schema.sql` 拒启动」是理论还是现实)。
- 实现后检测器 G 的总数(没重跑;157 / 156 是按 `g_all.tsv` 行推的);G 检测器是否把 `created_at` 当通用字段略去。
- `driver.sqlite.ts:65~68` 的白名单检查在 `select` 路径上是否被调用;`MemoryDb` 对未登记表的行为(决定部分删除后 `authoritativeItemTotal` 的 `try/catch` 会不会把错误悄悄吞成「只用房间账」)。
- `deadcode-audit` 的自动扫描是否会报这些符号;其 `KNOWN_BACKLOG` 条目格式。
- `WS-07` A19 的三个行为在生产存储侧是否各有等价判据。
- 套件现在是否全绿(没跑);`tsc` 错误数基线读数。
- Colyseus B 路(`room.colyseus.ts:497`)是否与 `index.ts:458` 一样装配 SQLite 炼金库。
- 这些函数真正的写入时间与作者(`git log -S` 只追到 `repo.ts` 的最早提交 `1d01609`)。
- `makeOfferingPort` 在 `tests/` 里的调用方(只查了 `server`、`scripts`);`DECISIONS.md:72` 之后的裁决进展;`CR-DRAFT-ITEM-INSTANCE.md` 待裁决 4 现在有没有被用户裁过。
- `COVERAGE-MATRIX.md` 是否由脚本生成;`WS-07-net-persist.md` 那 13 行的逐行内容;`MODULES.md` 与 `WS-FND-244` 边表是否真的不受影响。
- `world_sim.ts:3013` 注释的上下文。
- `NaN` 在真 SQLite 下经 `db.insert` 的绑定行为(决定 B 档里 `FND129-3` 改种行后是否与现状等价)。
- 有真库时每次库存操作多出的那一次空表 `select` 的耗时。
- `WS-FND-129` 其余用例(`-5` ~ `-16`)经 `RoomRuntime` 间接走到 `totalItemsOf` 的程度:它们不直接引用这些符号,间接影响仅在 C 档才会出现,没逐条读。
