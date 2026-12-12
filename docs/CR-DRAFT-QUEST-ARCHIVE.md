# CR-DRAFT-QUEST-ARCHIVE · `quests` 旧行归档 / 删除方案(D5)

> 状态:**草案,未实现**。用户 2026-12-12 对 D5 的裁决是「先出归档方案文档」,所以方案批之前不写补丁,
> `quests` 表的旧行仍然不归档、不删除。
> 与 `docs/CR-DRAFT-QUEST-COUNTERS.md`(G69 的读口那一半,已实现,判据 `WS-FND-697` ~ `700`)是姊妹篇:
> 那份解决「每次全表读」,这份解决「表只增不删」。

## 1 要解决什么

G69 有两半:

1. 读口随行数线性变慢 —— 已由 `quest_counters`(v8)解决,正常路径一次主键读,不再全扫。
2. **表本身只增不删** —— 本稿的对象。`quests` 每发一张单就多一行,终态(`SETTLED` / `EXPIRED` / `CANCELLED`)之后
   也不清理。

行数增长实际造成什么代价,**目前没有读数**,下面只列已核对的读写路径,不下「会拖慢」的结论。

## 2 已核对的事实

| 事实 | 出处 |
| :--- | :--- |
| 任务状态共 7 种,终态 3 种:`SETTLED` / `EXPIRED` / `CANCELLED` | `server/src/npc/livingworld_types.ts:33` |
| `quests` 主键 `quest_id`;唯一的索引是 `idx_quests_room_status (room_id, status)` | `server/src/db/livingworld_schema.ts:84` ~ `102` |
| 悬赏板读活跃单是按状态逐个 `listQuests(roomId, status)`,走上面的索引,**不读终态行** | `server/src/quests/bounty_board.ts:55` |
| 随机种子混入 `stats.dynamicCount`:`seed ^ Math.imul(stats.dynamicCount, …)`,所以动态任务总数差一个,发的单就不同 | `server/src/quests/bounty_proposer.ts:237`;注释在 `livingworld_types.ts:246` |
| `nextQuestId` 正常路径只读一次聚合 + 一次 `getQuest` 核对,撞号时才回到 `listQuests(roomId)` 全扫(D3,`WS-FND-700`) | `server/src/quests/dynamic_quest.ts` |
| 终态转换(`EXPIRED` / `CANCELLED`)会先退还并删除托管,再改任务行状态,所以终态行没有托管表里的尾巴 | `server/src/quests/dynamic_quest.ts` 的 `closeWithRefund`(托管不存在时返回 false) |
| 计数表 `quest_counters` 以 `room_id` 为主键,每房间一行;v8 | `server/src/db/quest_counters.ts:45` |

## 3 约束(任何方案都得守住)

- **`dynamicCount` 不能因为清理而变小。** 它进随机种子,变小 = 同一时刻发出另一张单,是玩法可见的改动。
- **`maxSeq` 不能回退。** 回退会让新 id 与已被清走的旧 id 重名;D3 的存在性核对只能兜住「库里还有」的撞号,
  兜不住「已经搬走」的。
- **计数行丢失后的回填口径要跟着改。** 回填现在是从 `quests` 现存行重算;如果旧行搬走了、计数行又因为备份回滚等原因
  丢了,从剩下的行重算出来的 `dynamicCount` 会偏小,种子就变了。
- `WS-FND-697` 现在断言的是「计数 == 原聚合口径」,口径里的「行」一旦分成两张表,这条判据要重写成
  「计数 == 聚合(`quests` ∪ 归档)」。这是改判据的口径,不是放宽阈值。

## 4 方案

**A 不动(现状)。** 零风险、零迁移。代价:磁盘与备份随行数增长,撞号兜底的全扫随行数变慢(只在撞号时才走)。

**B 搬到归档表。** 新建 `quests_archive`(列与 `quests` 相同,不带 `idx_quests_room_status`),把终态且超过 N 天的行搬过去。
- B1:`dynamicCount` / `maxSeq` 仍按「历史总数」计,计数行不动、回填口径改成两表之和。**发单结果不变,玩法无可见变化。**
- B2:`dynamicCount` 改成只数活跃行。**玩法可见变化**,需要另行裁决,本稿不推荐。
- 需要新迁移版本(v8 是 `quest_counters`,`CR-DRAFT-HOME-ACCESS` 已顺延 v9,所以这里会是 v10),要走旁路迁移段、
  `knownMigrationVersions()` 与 checksum 登记,回滚走备份。

**C 直接删终态行。** 计数行保留,同 B1 的计数口径,但行内容无法追溯。比 B 省一张表,但不可逆。

**D 只瘦身不删行。** 终态行里的 `objectives_json` / `rewards_json` / `progress_json` 置成最小占位,行和 id 都在,
所以 `dynamicCount`、`maxSeq`、回填口径一个都不用动,也不需要新迁移。省的只是这三列的体积,行数照增。

## 5 我的倾向(推断,不是读数)

先不动,**先量线上行数**再定:行数小就停在 A;行数大且主要是终态行,优先 D(最小改动面),
D 不够再 B1。C 不推荐(不可逆)。B2 不推荐(玩法可见)。

## 6 没验到的部分

- **线上 `quests` 的行数、终态行占比、各列平均体积**:没有读过线上库,上面「要不要做」的全部判断都悬在这个数上。
- `quest_counters` 的完整列清单:这份稿只按「`room_id` 主键、每房间一行、持有 `dynamicCount` 与 `maxSeq`」写,
  没有逐列核对。
- 终态行的**全部**读者:只核了 `bounty_board.ts` 的两处(`:55` 按活跃状态读、`:76` 按 id 读),
  其余 `listQuests` / `getQuest` 调用点的清单没取全;搬走终态行前必须取全。
- 存储接口里**有没有**删行 / 搬行的现成方法,没查;`INSERT OR REPLACE` 触发器分不出新增与覆盖
  (见 `CR-DRAFT-QUEST-COUNTERS.md` 的触发器方案否决理由),所以搬走时计数不能靠触发器维护。

## 7 需要用户裁决

1. **先量线上行数吗?**(推荐:先量。量法是只读,不改线上数据。)
2. 行数大的话走 D(瘦身)还是 B1(归档表)。
3. 若走 B1:「超龄」的 N 取多少天。
