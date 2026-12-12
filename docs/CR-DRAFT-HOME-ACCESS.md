# CR 草案:住宅归属、门窗开合态(`meta`)、翻窗与居民好感消费者

> 状态:**草案,补丁不合入**。起点 `ff5d684`,分支 `lane/homecr`,2026-12-10。
> 补丁预览(纯计算,不碰 `shared/**`)导出在 `/root/review/.tools/homecr_patch/`:`openings.ts`(冻结层候选文件 `shared/world/openings.ts` 的草稿)、`access.ts`(服务端判定纯函数)、`selftest.mts`、`run.sh`、`mut.sh`(十个手挑变异的驱动)。逐步取证原文在 `/root/review/.tools/homecr_findings.md`。
> 本草案**不写判据文件**;`WS-FND-670` ~ `674` 只是预留号段与计划判据,见「切片」一节。
> 样板见 [CR-DRAFT-CHILD-TETHER](CR-DRAFT-CHILD-TETHER.md);北极星与差距表见 [GAME-VISION](GAME-VISION.md);模块边界见 [MODULES](MODULES.md)。取证口径:`[读码]` 读了源码、`[我跑了]` 跑了命令并有读数、`[推断]` 由读码推出但没有运行验证。

## [CR-HOME-ACCESS-1] 2026-12-10 homecr

### 摘要

用户的设计原则:居民与玩家理论上可达的范围一致,差别只由「住宅归属」与「开放偏好」产生。四项已定回答:门窗开合态放进格子的 `meta`(S 方案,要走冻结层 CR);玩家的屋完全不能强闯;居民的屋被强闯要扣好感并且同轮补一个玩家看得见的消费者;door 车道的 A 方案作废。本草案把这件事落成可分批合入的方案。

先说结论,其余各节是证据:

1. **S 方案在玩家侧的 5 个 `CellView` 读口上成立,冻结层只需改两处**:`CellView` 加一个可选 `meta` 字段,`canEnter` 入口先过 `effectiveCell`。`blockedAt` / `slideMove` 不用改。[读码]
2. **但有两条不经 `CellView` 的旁路,S 方案不会自动覆盖**:物理层 `isSolidCell`(`physics/world.ts:825`)与怪的探针(`world_sim.ts:2207`)。不改它们,「读口放行了,物理层又把人推回」。这一点 homeaccess 没列。[读码]
3. **`meta` 单改一位会推进块版本、整块随下行重发、`meta` 位原样到达客户端**:单体探针读数见现状第 2 条。[我跑了,单体]
4. **翻窗成立,冻结层 `canEnter` 不改**:开着的窗读成「窗台」(`obj=0`、海拔高一层)后,放行阈值是身体高度 0.45(= 窗台高 1 − `STEP_UP_REACH` 0.55),必须先起跳;起跳在阈值之上停留约 0.5 秒。任务书写的是 0.46,我实测的首个放行值是 0.45(步长 0.001),0.46 同样放行,两个数只差在量化步长上;任务书那个数的出处我没查 [没验到]。[我跑了,单体]
5. **「玩家屋偏好落盘」选 `rooms` 加列不是零迁移**:改 `schema.sql` 会让所有已有库启动被拒(fail-closed)。`mob_mem_json` 随基线 DDL 诞生,不是「后加列」的先例。[读码]
6. **好感今天在真实游戏里恒为 0**:居民对玩家这一行唯一的写口是悬赏交付成功,而悬赏提案的 `rewards.affinity` 是字面量 0。扣好感会是第一个让它离开 0 的事件,所以「怎么恢复」没有现成的正向来源,要新造。[读码]

### 现状(含数字及其局限)

#### 1. `meta` 位与读写者

- `meta` 是 32 位格值的最高 4 位(`shared/types/tile.ts:37~38`,`META_SHIFT = 28`)。`metaState(v)` 取低 2 位,注释写「0=断电/关闭,1=通电/开启,2..3 留给门与闸的中间态」(`tile.ts:106~109`);`faceDir(v)` 取高 2 位,朝向(`:112`)。[读码]
- 生产代码里**没有任何一处写门窗开合位**。`metaState(` 在 `server/src shared client/src` 的生产调用只有 `server/src/world/chunk.ts:950`(调试导出)。`poweredAt` 读的是 `Set<string>`,不读 `meta`(`server/src/world/grid.ts:178~183`)。朝向位只被物理层 `faceDirAt` 读,且只在传送带分支(`physics/world.ts:1099`)。⇒ 拿低 2 位当「开合」不会撞电路,也不会撞传送带。[读码 + 我跑了 grep]
- 但**写口会把 `meta` 带歪**:`breakBlock` 只写 `{ obj: 0 }`(`world_sim.ts:2341~2370`)、`placeBlock` 只写 `{ obj }`(`:2300~2330`),`setCell` 的 `Partial` 语义是未给字段保持原值(`server/src/world/chunk.ts:619~622`)。拆掉一扇开着的门,格里残留 `meta=1`,之后在同格放窗就天生是开的。蓝图贴格 `build/blueprint.ts:734` 的 `f.meta = t.meta & 0xf` 会原样复制开合位。[读码]

#### 2. `meta` 单改一位的版本推进与下行(任务书第 3 问要求验的那一项)

- 读码:`Chunk.writeCell` 值真的变了才写并推进版本(`server/src/world/chunk.ts:679~684`),`markDirtyIndex` 每调一次版本 +1(`:694~702`);`WorldSim.setCell` 先 `c.set`(`world_sim.ts:2581`)再 `c.markDirtyIndex`(`:2582`),所以真改动一次版本 +2。[读码]
- 运行:探针 `/tmp/homecr_probe/metaver.mts`,命令 `NODE_OPTIONS="$NODEOPTS" flock -w 7200 /tmp/heavy.lock nice -n 10 timeout 110 /opt/node24/bin/node /tmp/homecr_probe/metaver.mts`。读数:`Chunk.set` 把 `meta` 0→1,版本 1→2,格值 `0x1720005 → 0x11720005`,`obj` 仍为 370;同值再写版本不变;1→0 版本 +1;模拟 `setCell` 双写版本 3→5。`diffChunkVersions` 判出 1 块变化;`encodeTerrainFrames` 编出 1 帧共 1036 字节;解码后该格与服务端格值逐位相等,`metaState=1`、`obj=370`。[我跑了]
- 局限:单体 `Chunk`,不是真 `WorldSim.setCell`(双写用手工 `markDirtyIndex` 模拟);没量真实下行延迟。节流常量读码得到:`TERRAIN_RESEND_MIN_INTERVAL_MS = 200`、`TERRAIN_FRAMES_PER_WINDOW = 2`(`server/src/net/ws_server.ts:255、263`)⇒ 开合到客户端见到,上界约一个 200 ms 窗口加一个 RTT [推断,没量]。
- 顺带:`world_sim.ts:2582` 对 `markDirtyIndex` 的外部调用是 `Chunk` 里的 `private` 方法,`/tmp/tsc_after_236_norm.txt:44` 已把它记作基线 tsc 错误之一(TS2341)。运行时不受影响。[我跑了 grep]
- 开关门**不会**触发房间整图泛洪:`setCell` 只在 `obj` 或 `floor` 有改动时才置 `roomsDirty`(`world_sim.ts:2610`)。[读码]

#### 3. 通行读口清点:「只读格子 `meta` 即可、不需要主体」是否成立

| 读口 | 位置 | 只读格子 `meta` 够不够 | 依据 |
| :-- | :-- | :-- | :-- |
| 客户端预测 `cellReaderOf` | `client/src/net/terrain_cells.ts:35~43`(块没到时 `openCell()` `:26~28`) | 够。下行带完整 u32,`unpackTile` 里有 `meta`(`tile.ts:84`),只是这里丢了 | [读码] |
| 服务端玩家落点 `slideMove` | `world_sim.ts:5877` | 够,同一个 `cellView`(`:2262~2266`) | [读码] |
| 怪 `enterable`(过 `canEnter`) | `world_sim.ts:2211~2215` | 够 | [读码] |
| 恢复落点 `blockedAt` | `world_sim.ts:6961` | 够 | [读码] |
| 刷怪 `blocked` | `world_sim.ts:11269~11274` | 不受影响:`objIdAt !== 0` 已把门窗格当占用 | [读码] |
| 居民 `blocked` | `world_sim.ts:6033~6034`(自己写的 `isSolidObj(c.obj)`,不走 `canEnter`) | 开合够;「谁能进」不够 | [读码] |
| **物理层 `isSolidCell`** | `physics/world.ts:825~827`,用于 `:857` 与 `resolveTerrainWalls` 的 `:1235、1246、1256、1266` | **不够**。`PhysTerrain`(`:148~160`)没有 `meta` 读口 | [读码] |
| **怪探针** | `world_sim.ts:2207`(`grid.objIdAt` 后判 `isSolidObj`) | **不够**。不经 `CellView` | [读码] |
| 流体 / 视线 `isSolidAt` | `server/src/world/grid.ts:194~198`,6 处调用(`grid.ts:262`、`world_sim.ts:2597、3435、3516、3637、9627`) | 不需要改:S 方案 `obj` 不变,水不会穿开着的门,视线仍被挡 | [我跑了 grep] |

小结:玩家与怪的 5 个 `CellView` 读口成立;居民口开合成立;物理层与怪探针是两个旁路,要单独改。**客户端预测与服务端读的是同一个下行 u32,所以开合态上两端天然一致**,这正是 homeaccess「按主体变形的读口必然回拉」的反面。唯一的缝是上面那个下行延迟窗口:窗口内客户端读旧 `meta`,会被拒一次再重锚 [推断]。

渲染不读开合态:`client/src/stage/obj_sprites.ts:288` 注释「`meta` 朝向不进计划」,`:304、388` 与 `chunk_geometry.ts:246` 都是 `unpackTile` 后只取 `obj`。⇒ 读口放行了,画面上仍是关着的门。玩家要**看见**门开,必须改 B 车道独占的 `obj_sprites.ts`。[读码]

#### 4. 翻窗(任务书第 4 问)

- 探针 `/tmp/homecr_probe/sill.mts`,同一命令口径,真 `canEnter` / `slideMove` / `PhysicsWorld`,手工 12×12 平地、墙行 y=6、窗格 x=6。「窗读成窗台」= 该格 `obj=0`、`elev=PLATFORM`。[我跑了,单体口径]
- `canEnter(平地, 窗台, bodyZ)`:`bodyZ` 以 0.001 步进,首个放行值 **0.45**(0.449 拒、0.45 放)。关着的窗 `obj=370` 在 `bodyZ` 0 / 1 / 5 全拒。从窗台走回平地放行。
- 起跳轨迹(`JUMP_VZ=5.7216`、`DT=0.03125`):滞空 22 拍(0.688 秒),顶点 `z=1.0000`,`z≥0.46` 共 16 拍(第 3~18 拍,约 0.5 秒),按 `BASE_MOVE_SPEED=4.5` 水平位移约 2.25 格。窗口宽度 1.7 格(窗格 1 格加两侧半径 0.7),所以不需要精确到拍。
- 物理层加 `slideMove` 实验:不跳,窗读成窗台与关着的窗行为相同,都停在 y=5.547;起跳(离墙 d = 0.36 ~ 3.0 格,共 8 个起点)全部穿过去;关着的窗起跳仍被挡;圆心 x=6.2(擦窗框)过不去;起跳延后 5 拍仍过得去。
- 人站在窗台(z=1)时窗被关上:位置不动、z 在 39 拍内落到 0,**没有被推出实心格**;因为 `slideMove` 对「起点已压障碍」原样放行(`passable.ts:133~137`),人能自己走出来。⇒「关窗时格上有人」要有明确规则,见建议改法。
- 限制:单体物理,没验真实输入节奏下的客户端预测(预测用的 `p.z` 是预测器自己的,`client/src/net/prediction.ts:100~101`);没验落在窗台上能否站住;怪不跳(`world_sim.ts:2215` 取 `groundZOf(from)`),`canEnter` 对窗台恒拒,所以怪过不了窗 [推断]。
- 对 homeaccess 的复核:「起跳对实心格无效」同意(关着的窗 d=0.5 / 1.5 起跳仍被挡);「读成窗台时 `canEnter` 不改即成立」同意,并补了阈值与时间窗。

#### 5. 住宅归属的数据底座(任务书第 1 问)

- `users.home_room_id` 是死列:建表 `schema.sql:65`、行类型 `repo.ts:363`、默认 `null`(`:402`),除两个列清单钉(`tests/WS-07.test.ts:238`、`tests/WS-FND-210-livingworld-schema.test.ts:264`)与文档外**没有任何读写**。`savePlayerState`(`repo.ts:415~439`)对 patch 整体 `db.update`、没有列白名单,所以今天就能写 `home_room_id` 而不碰 schema;`docs/WS-07-net-persist.md:140` 说的「悬空由 `savePlayerState` 校验兜底」与代码不符。[读码]
- `rooms` 表是**服务器房间(世界实例)**,不是「屋子」(`schema.sql:71~96`)。屋子是 `build/rooms.ts` 慢帧泛洪出的临时结构,没有表。`RoomIdentity`(`build/rooms.ts:137~145`)只有 `roomId / key / displayName / score / matches`,没有格集;格集在并行数组 `lastRoomCells`(`world_sim.ts:1933`,`:7000~7004` 有现成的按下标配表用法)。`roomId` 在 `refreshRooms` 里全局自增覆盖,**不是稳定标识**。[读码]
- 稳定标识候选:`houseIdOf`(`npc/bed_scan.ts:39、52~58`,格集里先 y 后 x 最小的格,`room@x,y`),改建会漂;或者「开口格坐标」(门窗格自己的 x,y),只要门不拆就不变。[读码]
- 居民的家:`NpcDef.home`(`npc/defs.ts:51`)是静态家点;「住哪一间」由 `breed_driver.ts:179 housingGroups` **每个繁育周期现算、不落存**(距离 ≤ `HOUSING_RADIUS_CELLS = 16`,`:48`);`NpcRow.homeRoomId` 只有孩子写(`livingworld_types.ts:86`)。⇒ 居民屋主今天只有几何近似,没有记录。[读码]
- 玩家建筑**没有建造者记录**:`server/src/build`、`world_sim.ts`、`modify_town.ts`、`material.ts` 里 grep `placedBy|builtBy|ownerOfCell|cellOwner|blockOwner` 只命中 Boss 战利品的 `ownerId`;`SLEEP` 动作也不记「睡过的床」。⇒ 玩家的「家」只能显式认领,推不出来。[读码 + 我跑了 grep]
- 落盘代价:`migrate()` 同版本 checksum 不一致返回 `drift: true` 且一个 DDL 字都不执行(`repo.ts:275~310`),`bootstrap` 里 `r.drift && failClosed` 直接抛错拒绝启动(`server/src/db/driver.sqlite.ts:189~193`);`repo.ts:194、217` 明写「一条 `ALTER` 都没有」,`grep -rnE "ALTER TABLE|ADD COLUMN" server/src/db` 0 命中。既有的后加持久化先例是旁路迁移:归档 / 起始背包台账 / 房间系统台账 / 活态世界(v7,`LIVING_WORLD_MIGRATION_VERSION = 7`,`repo.ts:154`),都不动 `schema.sql`、首次使用才建表;`livingworld_lazy_store.ts:50~70` 的 `forWrite()` 首次写才迁移、漂移只拒写居民不拒启动。表数钉读的是 `schema.sql` 文本:`tests/WS-07.test.ts:218、313、506`、`tests/WS-FND-57-reset-archive.test.ts:337~341`,所以只有往 `schema.sql` 加 `CREATE TABLE` 才红。[读码]

#### 6. 好感的读写口(任务书第 5 问)

- 表 `npc_relations`(`server/src/db/livingworld_schema.ts:74~81`),行 `NpcRelationRow`(`npc/livingworld_types.ts:104`,`targetType: 'PLAYER' | 'NPC'`),接口只有 `upsertRelation` 与 `getRelation`(`:224~225`)。[读码]
- 写口共 2 处,都只加:`quests/dynamic_quest.ts:455~462`(居民→玩家,悬赏交付成功后加 `q.rewards.affinity`)、`npc/breed_driver.ts:208~219`(居民↔居民,`AFFINITY_PER_CYCLE = 2`、`AFFINITY_CAP = 100`,`:50~52`)。没有任何减。`quests/valuation.ts:364` 把 `rewards.affinity` 校验成非负整数,所以经悬赏奖励写不进负数;`bounty_proposer.ts:146` 提案的 `affinity` 是字面量 0。[读码]
- 读口:`dynamic_quest.ts:455`、`breed_driver.ts:209`(都只为累加)、`npc_breed.ts:342`(繁育配对)。**居民→玩家方向没有任何消费者**;`client/src` 与 `shared` 里没有好感出口。[读码 + 我跑了 grep]
- 玩家屏幕上能接后果的现有出口:`NPC_TALK` 回执 `effect.line`(`server/src/net/actions/npc_talk.ts:602~634`)经 `client/src/main.ts:656~659`、`client/src/three/boot.ts:615~624 npcTalkTextOf` 显示;`talk()`(`npc/dialogue.ts:168`)只收 `(npcId, NpcPlayerState{inventory, quests})`,没有关系入参;居民库没有透传到房间 `host`(`room.ts:1390~1415` 的居民口只有 4 个,对应 `NpcLiveHook`(`world_sim.ts:945~950`)四个方法;`NpcLive.livingStore()` 在 `npc_live.ts:155、472`)。`pushNotice`(`world_sim.ts:4958`)是 private 且只有 Boss 击败一处写,客户端 `applyNoticeFrame`(`session.ts:1346`)已通。[读码]
- 旧注释与现实不符:`npc_talk.ts:531` 写「客户端不显示搭话回执的 `note`」,而 `boot.ts:621~622` 实际把 `note` 拼进 `【】` 前缀。[读码,没跑]

#### 7. 居民侧与 door 的现状

- 居民内核只有一个地形读口:`npc_sim.ts:745~754` 的 `canEnter(fx, fy, nx, ny)` 调 `port.blocked`(`:751`)与斜穿两角(`:752`);`harvest_scan.ts:142~143` 用 `read.blocked` 判四邻可达;`npc_live.ts:286、320` 把 `blocked: (x, y) => world.blocked(x, y)` 原样透传两份(原居民内核与孩子内核)。`blocked` 没有 `npcId`。[读码]
- 门 363 对居民现在是墙:`world_sim.ts:6034` 的 `isSolidObj(c.obj)`,`passable.ts:53` 把 351 ~ 371 一律挡。街景房(`shared/world/town.ts:27、51`,3×4,墙圈恰好一个门 363,后墙正对门有窗 370)内圈全是屋顶格 372 ~ 376(实心),所以街景房**没有可走的屋内格**;只有玩家造的闭合屋(内圈 `obj=0`)才有屋内。[读码]
- door 第 8 节是事实表,A 方案(居民无条件放行 363)已作废;G70 的 SOCIAL 活锁根因在 `npc_sim.ts` 无 stall 检测(F2 / F3),与本 CR 正交(见「与 door 的关系」)。

#### 8. 本节没验到

真浏览器与多玩家;真 `WorldSim.setCell` 的版本增量;下行延迟的实测值;客户端预测在真实输入节奏下翻窗的表现;落在窗台上能否站住;怪对各门窗 id 的实测;`obj_sprites.ts` / `chunk_geometry.ts` 是否给 351 ~ 371 建墙面(没读);居民 `blocked` 在真主世界里 `regionLookup` 的影响。

### 动机

- 玩家侧:门窗今天是纯布景,`363` 的物品说明写「玩家靠近可手动推开/关上」(`shared/constants/items.ts:211`),代码里没有任何开合机制;`obj_sprites.ts` 与 `autotile.ts:275` 的注释「开门由门状态机驱动」也与现实不符。
- 居民侧:居民与玩家在 id 层同口径(都挡 363),所以不存在「居民特权」,用户的原则是「差别只来自归属与偏好」。S 方案把「居民能进 363」变成「门开着」的自然结果,不需要居民特权;door 的 A 方案(居民无条件放行)方向相反,因此作废。
- 体验侧:V7 玩法循环里「我的屋子」没有任何载体(`users.home_room_id` 死列、建筑无建造者),也没有任何让玩家**看见**居民态度的通道(居民→玩家好感恒为 0 且无消费者)。这一件事把「家」「门」「态度」三件事接上。

### 判定流程(任务书第 2 问)

分两层,两层之间只通过「格子的 `meta` 位」对接。

**第一层:格子读口。每一步移动都走,冻结层加服务端读口,不认识主体。**

1. 取格:`CellView{ elev, base, floor, obj, meta? }`,`meta` 缺省按 0。
2. `effectiveCell`(补丁预览 `openings.ts`):`obj` 是 363 或 370 且 `meta & 1` 为真 ⇒ 363 读成 `obj=0`;370 读成 `obj=0`、`elev + 1`(钳在 `Elevation.CLIFF`)。否则原样返回同一个对象。
3. 原有 `canEnter`:`isSolidObj(to.obj)` 拒;深水拒;高差 `groundZOf(to) <= 站高 + STEP_UP_REACH(0.55)` 才放行(`passable.ts:84~91`)。
4. 返回放行或拒绝。这一层没有主体、没有偏好:谁走到这一格都得到同一个答案。[读码 + 补丁预览自测,读数见「补丁预览」一节]

**第二层:开 / 撬动作。服务端动作层,只在状态要变的那一刻走。**

输入:主体 `{ kind: 玩家 | 居民, id }`、目标开口格 `(x, y)`。

1. 读格:`obj` 不是 363 / 370 ⇒ 结束;`meta & 1` 已经是开 ⇒ 幂等返回。
2. 找这扇门窗属于哪户:`Dwelling` 以开口格自己的坐标为锚点(见「建议改法」的数据模型);查不到 ⇒ `home = null`。
3. `decideEntry(subject, home)`(补丁预览 `access.ts`,零副作用)返回 `ALLOW / DENY / FORCE` 三态。
4. `ALLOW` ⇒ 写 `meta` 开位;`DENY` ⇒ 不写,回执带原因;`FORCE` ⇒ 写 `meta`,同一次动作内扣屋主好感并通知屋主。

三种屋的判定结果(`access.ts` 的口径,草案取值,待用户确认):

| 屋 | 屋主 | 偏好 | 其他玩家 | 居民 |
| :-- | :-- | :-- | :-- | :-- |
| 无主屋(`home === null` 或 `ownerKind = NONE`) | 无 | 无 | ALLOW | ALLOW |
| 玩家屋 | 屋主玩家恒 ALLOW | 仅屋主 | DENY | DENY |
| 玩家屋 | 同上 | 对玩家开 | ALLOW | DENY |
| 玩家屋 | 同上 | 对居民开 | DENY | ALLOW |
| 居民屋 | 屋主居民恒 ALLOW | 仅屋主 | **FORCE**(扣好感) | 别的居民 DENY |
| 居民屋 | 同上 | 对玩家开 | ALLOW | 别的居民 DENY |
| 居民屋 | 同上 | 对居民开 | **FORCE** | 别的居民 ALLOW |

玩家屋在任何偏好下都不会出现 `FORCE`,这是「玩家屋完全不能强闯」的落点。`FORCE` 只会出现在「玩家 → 居民屋 → 偏好里没有对玩家开」这一格。

**第二层的一个缺口,要在这里先说(`[推断]`,没有运行验证)**:开合态是格子的状态,不是主体的状态。屋主把门打开之后,这扇门对所有人都是开着的,第一层不认识谁在走。所以「玩家屋完全不能强闯」严格成立的只是「关着的门」。屋主开着门的那几秒里,别人可以跟着走进去。草案把它列进「风险」与「需要裁决」,两条出路:门带自动关闭计时(开后 N 秒、或开启者离开 2 格以外就关),或接受「跟进」作为开门的自然后果。

### 冻结层改动清单(任务书第 3 问)

冻结层(`shared/**`)只有两处,其余全在服务端与客户端的读口里。

| # | 文件 | 改什么 | 谁要同步 |
| :-- | :-- | :-- | :-- |
| F1 | `shared/world/openings.ts`(**新文件**,预览见 `homecr_patch/openings.ts`) | 开合位编解码 `isOpenMeta / withOpenMeta`、读口 `effectiveCell / effectiveObjOf / effectiveElevOf`。零副作用,只 import `shared/types/tile.ts` | 无(新增) |
| F2 | `shared/world/passable.ts` | `CellView` 加可选字段 `meta?: number`;`canEnter` 入口先 `to = effectiveCell(to)`,`from` 同样先过一遍 | 所有 `CellReader` 的生产方:服务端 `cellView`、客户端 `cellReaderOf` |

`isSolidObj` 的签名不动:它在 `shared/world/overworld.ts` 有 3 处、`physics/world.ts:826`、`world_sim.ts:2207 / 6034` 各有调用,改签名会连带全部改,而读口层改写(`effectiveObjOf`)已经够用。[读码,调用方计数是 `grep -rcE "isSolidObj\("` 的读数]

`blockedAt` 与 `slideMove` 不用改:它们只经 `CellReader` 拿 `CellView`,不直接看 `obj`。[读码 `passable.ts:94、118`]

`from` 也过 `effectiveCell` 是**推断**:站在开着的窗台上往外走时,`from` 的 `groundZOf` 应是窗台高度。补丁预览的自测与翻窗探针都是只改 `to`,从窗台走回平地那条在探针里是直接给了一个 `elev=PLATFORM` 的 `from`,没有走 `effectiveCell`。落地时这一条要补判据。

**服务端与客户端要同步的读口**(都不在冻结层,逐个核过「只读格子 `meta` 够不够」,结果见「现状」第 3 节的表):

| # | 位置 | 改法 | 备注 |
| :-- | :-- | :-- | :-- |
| R1 | `world_sim.ts:2262~2266 cellView` | 返回里加 `meta: f.meta` | 玩家落点、恢复落点、居民、怪的 `enterable` 都经它 |
| R2 | `client/src/net/terrain_cells.ts:35~43 cellReaderOf` 与 `:26~28 openCell` | 加 `meta: f.meta`;块没到时 `openCell` 补 `meta: 0` | 客户端预测与服务端读同一个下行 u32 |
| R3 | `world_sim.ts:8904~8913 makePhysicsWorld` 的 `objIdAt` 与 `elevAt` 闭包 | 用 `effectiveObjOf / effectiveElevOf` 包一层 | **不动 `physics/world.ts`**。同文件 `:8895` 的注释已警告「两处投影不同步是静默的」,所以包装只放在这一个出口 |
| R4 | `world_sim.ts:6034` 居民 `blocked` | `isSolidObj(c.obj)` 改为读 `effectiveObjOf(c.obj, c.meta)` | 门窗「开合」成立;「谁能进」不在这里判 |
| R5 | `world_sim.ts:2210~2215` 怪的 `enterable` | 传给 `canEnter` 的 `CellView` **去掉 `meta`** | 门 363 的物品说明写「野生怪物无法开门」(`items.ts:211`);不去掉的话怪会走进玩家开着的门,而 `:2207` 的探针读原始 `obj`,同一个适配器里两条读口会口径分叉 |
| R6 | `world_sim.ts:2300~2330 placeBlock`、`:2341~2370 breakBlock` | 写 `obj` 时同轮显式带 `meta: 0` | 不带的话拆掉开着的门后格里残留 `meta=1`,新放的窗天生是开的 |
| R7 | `build/blueprint.ts:734` | 贴蓝图时对 363 / 370 把开合位清零 | 原样复制会把取蓝图时开着的门贴成开着的门 |

R3 与「怪探针 `:2207`」是 homeaccess 没列的两个旁路:它们不经 `CellView`,不改的话读口放行了、物理层又把人推回去。[读码,没有运行验证]

渲染不在改动清单里,但玩家要「看见」门开了,必须改 B 车道独占的 `client/src/stage/obj_sprites.ts`(现在不读 `meta`,`:288` 注释「`meta` 朝向不进计划」)。草案只列不改。

### 建议改法

取向(我的倾向,不是裁决):S 方案;冻结层只新增一个文件、小改一个文件;其余全在服务端与客户端读口里;分四片合入,第一片不碰冻结层(见「切片」)。补丁预览只含纯计算部分,不是产品补丁。

#### 1. 最小数据模型(任务书第 1 问)

**门窗开合位**

- 位置:`meta` 最低位(bit0),0 = 关、1 = 开。bit1 保留(上锁或开合中间态,v1 不用);bit2 ~ bit3 是朝向位,不碰。依据:`metaState` 注释把低 2 位留给「运行态 / 门与闸的中间态」,且生产代码里没有读写者、不撞电路与传送带(见现状第 1 节)。[读码 + 我跑了 grep]
- v1 只认 363(小木门)与 370(观景窗)。365 感应门、366 单向栅门(要用朝向位)、367 密码门、368 合力门、369 收费门各有自己的语义,开合位对它们不起作用(补丁预览自测 O13 钉住)。364 的「2×1」我没在代码里找到多格表示 [读码,grep 命中为空,没逐行复核];371 的物品文案是「隔窗递菜与射击」,与翻越冲突,也不进 v1。

**住宅(Dwelling)**

| 字段 | 取值 | 说明 |
| :-- | :-- | :-- |
| `anchor` | 开口格坐标,形如 `x,y` | 这户闭合房间围合环上的某个门格;**不用** `houseIdOf`(`bed_scan.ts:52~58`,格集里先 y 后 x 最小的格,改建会漂),也不用 `RoomIdentity.roomId`(`refreshRooms` 全局自增覆盖,不稳定) |
| `ownerKind` | `NONE` / `PLAYER` / `RESIDENT` | `NONE` 等价于「查不到这户」 |
| `ownerId` | 玩家 id 或居民 id | 种类不同、id 字符串相同不算同一人(自测 A13 钉住) |
| `open` | 位集:bit0 对玩家开、bit1 对居民开 | 屋主恒可进,不占位;`0` = 仅屋主 |

锚点怎么解析 [推断,没验到]:认领时记下玩家所用的那个门格;查询时先找出开口格所在的闭合房间,再看这间房围合环上的任一门格是否命中某条认领。这样加一扇门不影响认领,只有被认领的那扇门**且**没有别的认领门被拆才会失效,失效后这户变成无主(放行),需要通知屋主。围合环上的格集是否从 `build/rooms.ts` 导出我没验到(`RoomIdentity` 没有格集,`:266` 注释提到「围合环上的构件」)。

**落盘位置:归属与偏好分开处理**

归属和偏好的失败方向不同。归属丢了,玩家屋变成无主屋,任何人都能进,这对「完全不能强闯」是 fail-open;偏好丢了,只要重置值是「仅屋主」,就是 fail-closed。所以:

| 数据 | 选项 | 重启后 | 代价 |
| :-- | :-- | :-- | :-- |
| 玩家归属 | **A. 写 `users.home_room_id`**(死列,今天 `savePlayerState({ home_room_id })` 就能写,没有列白名单,`repo.ts:415~439`) | 保留 | 零 schema 改动;一人一家(列是单值);列名是「房间 id」,语义借用,要在注释里写明 |
| 玩家归属 | B. 内存态 | 全丢 ⇒ 全部变无主 | 不可取为长期方案 |
| 居民归属与偏好 | **写 `NpcRow.state.access = { anchor, open }`**(`state` 是按键分属的自由字段,`livingworld_types.ts:88~94`;落库走 `state_json`,`livingworld_sqlite_store.ts:183`) | 保留 | 零 DDL;写回要「读最新行、展开旧 `state`、只覆盖自己的键」 |
| 玩家偏好 | **①内存态**,重置值 = 仅屋主 | 全丢,回到仅屋主 | 零迁移;玩家要重设 |
| 玩家偏好 | **②新增 v9 旁路迁移段**(新表,首次写才建,不动 `schema.sql`) | 保留 | 新 DDL 文件 + `knownMigrationVersions()` 加一项(`repo.ts:162`)+ 判据;全新库不建表,所以不碰 9 张表的钉(`tests/WS-07.test.ts:218、313、506`、`WS-FND-57-reset-archive.test.ts:337~341`);先例是 v2 ~ v8 各段(v8 已被 `quest_counters` 占用,见 `CR-DRAFT-QUEST-COUNTERS.md` D4,用户 2026-12-12 裁:本草案顺延 v9) |
| 玩家偏好 | ③ `rooms` 表加 JSON 列 | 保留 | **改 `schema.sql` ⇒ checksum 变 ⇒ 所有已有库启动被拒**(`driver.sqlite.ts:189~193` fail-closed);仓里没有就地补列路径(`repo.ts:194、217`,`grep -rnE "ALTER TABLE|ADD COLUMN" server/src/db` 0 命中);还有语义错位:`rooms` 是服务器房间不是屋子 |

我的倾向:归属走 A,偏好先走①,用户若要求偏好跨重启保留再升到②。**不建议③**:`mob_mem_json` 随基线 DDL 诞生,不是「后加列」的先例,这一点与 homeaccess 的倾向相反,依据见现状第 5 节。[读码]

**玩家为什么必须显式认领**:玩家建筑没有建造者记录,`SLEEP` 动作也不记睡过的床(现状第 5 节),所以玩家的家推不出来,只能由一个动作(认领)写入。

**居民屋的定义有两个来源,必须裁**:① 街景房(`town.ts`,原生,内圈全是屋顶格,没有可走的屋内);② 玩家自建的含床闭合屋,居民可能被 `housingGroups` 分到那里(`breed_driver.ts:179`,距离 ≤ 16 格,每个繁育周期现算、不落存)。同一间屋可能既有玩家认领、又被几何现算成居民的家。草案取的规则(待裁):**显式认领优先;几何现算只给「没有任何认领」的闭合屋当默认居民屋**。[推断]

#### 2. 翻窗的最小改法(任务书第 4 问)

读口层改写即可,冻结层 `canEnter` 的高差规则一行不改:`effectiveCell` 把开着的 370 读成 `obj = 0`、`elev + 1`(钳在 `Elevation.CLIFF`)。实测依据见现状第 4 节:放行阈值 0.45,起跳后 `z ≥ 0.46`(探针的统计口径,没有按 0.45 重数)约 0.5 秒 / 2.25 格,必须先起跳,不跳等同关着的窗。[我跑了,单体口径]

还需要的三件事,都不在冻结层:

1. 物理层要读同一份改写(R3):`PhysTerrain` 没有 `meta` 读口,`physics/world.ts` 的 `isSolidCell` 与 `groundZAt` 只吃 `objIdAt / elevAt`。最小改法是 `makePhysicsWorld`(`world_sim.ts:8904~8913`)的两个闭合包装,**不改 `physics/world.ts`**。不做的话读口放行、物理层又把人推回。[读码]
2. 开窗动作要先拒掉已在 CLIFF 层的窗(抬不动,读成与邻格等高的缺口,不起跳就能过,自测 O12a 钉住;从平地走向它仍被挡,O12b)。[我跑了,单体]
3. **关窗(或关门)时格上有人**:探针里窗台上的人在窗被关上后位置不动、`z` 39 拍落到 0,没有被推出实心格,靠 `slideMove` 对「起点已压障碍」原样放行才走得出来(`passable.ts:133~137`)。规则取:格内(圆心距格心小于 `0.5 + RADIUS_PLAYER`)有任何刚体时拒绝关。刚体表在 `world_sim` 内部可达,具体判法我没验到。[我跑了 + 推断]

没验到:落在窗台上能否站住;客户端的 `ground_height.ts`、预测器自己的 `p.z` 是否随开着的窗抬高;`obj_sprites.ts` 是否给 351 ~ 371 建墙面。热路径开销(`fieldsAt` 每次调用)没量。

#### 3. 居民侧:怎么「开门」、怎么出入(任务书第 6 问)

居民内核只有一个地形读口 `port.blocked(x, y)`(`npc_sim.ts:745~754`),没有主体入参,也没有「开」的概念。两个选项:

| 选项 | 内容 | 改哪里 | 代价 |
| :-- | :-- | :-- | :-- |
| **A. 内核端口 `tryOpen`** | `NpcWorldPort` 加可选方法 `tryOpen?(npcId, x, y): boolean`,`moveToward` 在**提交一步之前**遇到被堵的可开合格时调用,端口里 `decideEntry({RESIDENT, id}, home)`,放行就写 `meta` | `npc_sim.ts`、`npc_live.ts:286、320` 两份透传、`world_sim.ts` 适配器 | `npc_sim.ts` 是 G70 的 F2 / F3 修法要改的文件(我读到的状态:HEAD 提交说明记 `cr5impl` 已合入,所以 F2 / F3 车道可以派);可选第三参 / 可选方法不动 586 ~ 589 / 240 的假端口(它们的 `blocked` 只判图外,见影响面);`canEnter` 在斜穿检查里也会被调用,**不能把开门放进 `canEnter` 本身**,否则评估候选步就会开门 [推断,`moveToward` 全文我只读到尾部,没验到] |
| **B. 世界侧近距离门状态机** | 慢帧里用 `NpcLiveHook.wirePositions()`(`world_sim.ts:945~950`)取居民位置,门格 2 格内有 `decideEntry = ALLOW` 的主体就写开位,无人 N 秒后写关位 | 只改 `world_sim.ts` | 不碰 `npc_sim.ts`、不改端口签名、不动 586 ~ 589 / 240 的假端口;居民意图不精确(路过也会开);同一状态机还能服务玩家屋主的自动开门;每帧扫描门格的开销没量 |

我的倾向:**v1 走 B**。理由是它不碰 G70 要改的内核文件,也不改端口,居民侧零牵动;A 留给「居民要精确按意图开门」出现需求之后。这个倾向是我的,没有证据说 B 的居民行为更好,只是它的牵动面更小。

居民出入规则(与任务书第 6 问对应):

- 进自己屋:屋主恒 ALLOW。
- 进别的居民的屋:`open` 的 bit1(对居民开)为 0 则 DENY;**居民之间没有「强闯」**(自测 A11、A12)。
- 进玩家屋:**取「居民也不能强闯」**,与玩家一致。理由:用户原则是「差别只由归属与偏好产生」,玩家屋偏好里本来就有「对居民开 / 不开」一位,如果居民能无视它,这一位就没意义;而且居民没有好感可扣的对象(玩家不会因被居民闯入而失去什么),强闯在居民侧没有成本,会变成无代价特权。[推断,取舍属于产品裁决,见「需要裁决」]

#### 4. 玩家侧动作

- 屋主开关自己的门窗:走近自动开(沿用 B 的状态机),不需要新动作;`363` 的物品说明写「玩家靠近可手动推开 / 关上」(`items.ts:211`),手动关需要入口。
- 认领 / 设偏好 / 强闯(撬):**必须是显式动作**。强闯不能由「走近」触发,否则路过居民家门就会扣好感。需要新增 `RoomAction`(名字待定),牵动 138 的「已接线 20 条」与台账(`tests/WS-FND-138-client-entry-parity.test.ts:372`)、`action_table.ts` 补键;18 是派生断言不写死总数(`tests/WS-FND-18-action-ownership.test.ts:82`);22 / 35 只在新增键位时才碰(见影响面)。[读码]

#### 5. 与 door 车道的关系(任务书第 7 问)

- A 方案作废后,`world_sim.ts:6034` 居民 `blocked` 的 `isSolidObj(c.obj)` **保持不变**,直到切片③才改:改后读 `isSolidObj(effectiveObjOf(c.obj, c.meta))`(R4)。关着的门对居民仍是墙(与今天逐位相同),开着的门放行。[读码]
- 切片③之前,居民口径不变;切片③落地后,居民与玩家在门窗上用同一份读口,差别只剩 `decideEntry` 在第二层的判定。
- G70 的 SOCIAL 活锁(`actSocial` 没有 stall 检测)根因在 `npc_sim.ts`,与本 CR 正交,**不会因开门而消失**:门开着时目标在屋内的居民才不会卡在墙外,但目标是屋内玩家、门关着(DENY)时同样的活锁仍在。所以 F2 / F3 要单独做。[推断]
- `door_findings.md` 第 8 节的口径表保留作事实表;其中「门 363 对居民是墙」的现状描述在切片③之前仍然成立。

### 好感尺度与消费者(任务书第 5 问;尺度用户没裁,只摆选项、代价和我的倾向)

#### 先说一个会改变选项形状的事实

居民→玩家这一行今天在真实游戏里**恒为 0**:唯一写口是悬赏交付成功(`quests/dynamic_quest.ts:455~462`),而悬赏提案的 `rewards.affinity` 是字面量 0(`quests/bounty_proposer.ts:146`),`quests/valuation.ts:364` 又把它校验成非负整数。所以:

- 若好感沿用 0 封底(像居民↔居民那样只有 `AFFINITY_CAP = 100` 这个上限,`npc/breed_driver.ts:50~52`),从 0 起扣是**空操作**,玩家什么也看不到。要么允许负数,要么先造一个正向基线。[读码]
- 存储接口只有整行覆盖的 `upsertRelation`(`npc/livingworld_types.ts:224`),没有减分函数;homeaccess 称 `real()` 只拒非有限数、不拒负数(`livingworld_sqlite_store.ts:132~135、498`)。[车道自报,我没复核这两行]
- 表里还有一列 `trust REAL`(`db/livingworld_schema.ts:74~81`)。它有没有读写者我没单独查全 [没验到]。

#### 尺度选项(扣多少、怎么恢复都没定;数值本草案不给)

| 选项 | 内容 | 代价 |
| :-- | :-- | :-- |
| S1 单数轴允许负值 | `affinity` 取 `[-100, 100]`,居民→玩家从 0 起;强闯往负侧扣 | 要新写口(`nextAffinity` 钳位,补丁预览已有);悬赏交付里「读旧值再加」(`dynamic_quest.ts:455`)天然兼容负值;居民↔居民的 `[0, 100]` 语义与它不一致,需注释写明方向 |
| S2 另起戒心量 | 用 `trust` 列(若确认空闲)表达「戒心」,`affinity` 保留给奖励 | 不动 `affinity` 既有语义;但 `trust` 读写者没查全,可能不空闲;两个量要两套显示 |
| S3 不允许负值 | 先给居民→玩家一个正向初值,再往下扣 | 要改悬赏提案或建行逻辑,会改变既有悬赏奖励行为,牵动 `bounty_proposer` 一线套件;**不建议** |

我的倾向:S1,理由只是它一个数轴、改动面最小;若查实 `trust` 列空闲,S2 的语义更干净,可以改选。这个倾向是我的,没有运行证据。

恢复方式同样只摆选项:

- R1 时间衰减:每游戏日向 0 回一小步。要新的 tick 钩子并且要持久,没有现成口。
- R2 正向奖励:悬赏交付给正值(`valuation.ts:364` 已允许非负)。需要把 `bounty_proposer.ts:146` 的字面量 0 换掉;它是否影响悬赏随机种子我没验到,而 `proposeOne` 的种子含 `dynamic.length`(`:232`,G69 已记),动它要先查钉住它的套件 [读码,没跑]。
- R3 赔礼动作:新增 `RoomAction`,牵动面最大。
- 倾向:R1 加 R2,R3 不做。

#### 玩家看得见的消费者候选(只扣不显示不算数)

玩家屏幕上今天能接到居民态度的通道只有搭话回执 `effect.line`(`net/actions/npc_talk.ts:602~634`)→ `client/src/main.ts:656~659` → `client/src/three/boot.ts:615~624 npcTalkTextOf`。`talk()`(`npc/dialogue.ts:168`)入参是 `(npcId, NpcPlayerState)`,没有关系入参;居民库没有透传到房间 `host`(居民口只有 4 个,`net/room.ts:1390~1415`,对应 `NpcLiveHook` 四个方法 `world_sim.ts:945~950`)。[读码]

| 候选 | 玩家看到什么 | 要新增什么 | 风险 |
| :-- | :-- | :-- | :-- |
| C1 搭话变冷 | 好感低于阈值时台词换成冷淡的一句,或拒绝搭话 | `NpcLiveHook` 加一个只读方法、`host` 透传、`talk()` 或其调用方加可选关系入参(缺省逐位不变) | 对话 / 悬赏相关套件 grep 命中 46 个(`grep -l`,没跑);入参取可选、缺省不变则不改它们 [推断] |
| C2 不再发悬赏 | 该居民不再出现在悬赏发布者里 | `bounty_proposer.ts:226~235` 对 `issuers` 先过滤再 `pick` | **玩家看不到「缺席」**,不能单独当消费者;且会改变 `pick` 的取值范围,对既有回放不逐位不变 [推断,没跑] |
| C3 被闯通知 | 强闯那一刻给当事玩家一句话「某某因此对你不满」 | `pushNotice`(`world_sim.ts:4958`)目前是 private、只有 Boss 击败一处写,要开一个对外写口;客户端 `applyNoticeFrame`(`client/src/net/session.ts:1346`)已通 | 它是后果通知,不是好感的持续消费者 |
| C4 涨价或交易拒绝 | 交易面板变化 | 我没读到居民交易 / 定价的读口 | [没验到] |

我的倾向:**C1 加 C3**。C3 在事发当下给反馈,C1 把好感变成持续可见的后果;C2 只能作辅助。`npc_talk.ts:531` 的注释写「客户端不显示搭话回执的 `note`」,而 `boot.ts:621~622` 实际把 `note` 拼进 `【】` 前缀,两处矛盾:消费者不应依赖 `note`,要改 `line` 本身,同时把旧注释改正。[读码,没跑]

### 影响面与牵动套件(任务书第 9 问;全部读了断言体,没有改了跑)

| 套件 | 现状钉的是什么 | 本 CR 会不会让它变红 |
| :-- | :-- | :-- |
| 586 / 587 / 588 / 589 | 手搓假 `NpcLiveWorld`,`blocked: (x, y) => ` 只判图外(586:56~60,587:98,588:59,589:69),不读 `isSolidObj`、`meta`、`CellView`,不传主体 | 端口签名只加**可选**参数则逐位不变;改成必填,运行时仍绿但 `tsc` 会因对象字面量缺参报错,动 257 的基线 [推断] |
| 240 | 假端口同样只判图外(`:297`);FND240-7 起真 `WorldSim` 取 `npcLiveWorld()` 验狩猎口(`:370~380`);`:415` 读 `npc_live.ts` 源码文本 | 改 `world_sim.ts` 居民口径不碰它;改 `npc_live.ts` 才会碰 `:415` |
| 222 | FND222-7(`:140~176`)用 `firstCell({ sea, deep, solid })` 断言 `w.blocked(...)`,判据是 `isSolidObj(c.obj) === want.solid`,与 `meta` 无关 | 关着的门仍挡,断言不变;**没有任何一条覆盖「开着的门居民可通过」**,新能力要新判据,不是旧判据的延伸 |
| 223 | 读 `client/src/three/boot.ts` 源码文本(`:103`) | 只有改 `boot.ts`(车道 A 独占)才可能碰 |
| 18 | 不写死动作总数,`wired.length + notImpl.length === Object.keys(RoomAction).length`(`:82`) | 新增 `RoomAction` 要在 `action_table.ts` 补键与归属,不是改数字 |
| 138 | `ENTRY_KEYS` 恰好 6 个槽位(`:198`);「已接线 20 条」(`:372`);台账条数派生自 `RoomAction` 键数(`:374`) | 新增 `RoomAction` 必然改 `:372` 的 20 与「为什么没有」台账,除非该动作走已有入口 |
| 22 / 35 | 键位表至少 4 个、两键不映射同一动作(22:88~98);六个槽位(35:360) | 只有新增键位才碰 |
| WS-07 / WS-FND-57 | 表数钉读 `schema.sql` 文本:`tests/WS-07.test.ts:218、313、506`、`tests/WS-FND-57-reset-archive.test.ts:337~341` | 只有往 `schema.sql` 加 `CREATE TABLE` 才红;v9 旁路迁移段不碰 |
| 读 `world_sim.ts` 源码文本的 10 个套件 | 其中没有一个提到 `cellView / makePhysicsWorld / objIdAt / isSolidObj` | 改 R1、R3、R4 几处不会让这 10 个文本钉变红 [grep,没改了跑] |

另有三点没落到套件上:

- homeaccess 说物理层有 6 个读源码套件会被牵动 [车道自报,我没复核];本草案的 R3 只改 `world_sim.ts` 里 `makePhysicsWorld` 的两个闭包、不改 `physics/world.ts`,是否仍碰到它们没验到。
- 模块边界:`openings.ts` 落在 `shared/world/`(既有目录),`sim → build` 已是既有边(`world_sim.ts:107~108`),不新增目录和跨目录 import,按 AGENTS.md 的口径 `docs/MODULES.md` 与 `tests/WS-FND-244-module-boundaries.test.ts` 的边表暂不用动;若居民侧选 B 之外的方案才可能新增边,没验到。
- 渲染:读口放行了、画面仍是关着的门精灵,玩家要看见门开必须改车道 B 独占的 `client/src/stage/obj_sprites.ts`(现在不读 `meta`)。本 CR 只列不改。

### 风险与回滚

| # | 风险 | 依据 | 缓解或处置 |
| :-- | :-- | :-- | :-- |
| K1 | **「玩家屋完全不能强闯」只对关着的门成立**:屋主开门后的窗口期,任何人都能跟着走进去,读口层不认识主体 | 第一层读口无主体(判定流程一节)[推断,没运行验证] | 门带自动关闭计时(开后 N 秒,或开启者离开 2 格以外),或接受「跟进」;见需要裁决第 3 条 |
| K2 | **拆墙绕过门窗**:`BREAK_BLOCK` 只要 `build` 权限(`room.ts:536`),`breakBlock` 只拒岛上原生建筑(`world_sim.ts:2352~2355`),玩家放的墙谁都拆得了;同房间的 MEMBER / ADMIN 可以直接拆墙进屋。街景房是原生建筑,拆不掉,所以只有玩家自建屋有这个口子 | [读码] | 用户没提到这个口子,草案不替他定;见需要裁决第 4 条 |
| K3 | 开合位残留:`breakBlock` / `placeBlock` 只写 `obj`,`setCell` 对未给字段保持原值,拆掉开着的门后同格放窗会天生是开的;蓝图贴格 `blueprint.ts:734` 原样复制 `meta` | [读码] | R6、R7 同轮显式清位;切片①先做,此时读口还不认开合位,所以是行为中性的 |
| K4 | 客户端预测与服务端之间有下行延迟窗口:`TERRAIN_RESEND_MIN_INTERVAL_MS = 200`、每次最多 2 帧(`ws_server.ts:255、263`),窗口内客户端读旧 `meta`,会被拒一次再重锚 | [读码;没量真实延迟] | 判据里写「预测读到旧 `meta` 时结果可以与权威不同,但下一块到达后必须一致」,不写成逐拍一致 |
| K5 | 画面不变:渲染不读开合态(`obj_sprites.ts:288` 注释「`meta` 朝向不进计划」),读口放行了画面仍是关着的门 | [读码] | 要改车道 B 独占的 `obj_sprites.ts`,本 CR 只列不改;切片③合入前必须有人认领,否则玩家看到的是穿门而过 |
| K6 | 带宽:开关一格 ⇒ 整块重发约 1036 字节给所有持旧版本的连接 | [我跑了,单体编码] | 门状态机要给每格设最小开合间隔;每帧最多 2 帧、每帧最多 8 块(`terrain.ts:92`)是上界,不是预算 [推断] |
| K7 | 归属丢失是 fail-open:玩家归属丢了,玩家屋变无主屋,任何人都能进 | 建议改法第 1 节 | 归属走 `users.home_room_id`(持久),偏好丢了回「仅屋主」(fail-closed) |
| K8 | 居民屋有两个来源(街景房 / 玩家自建含床闭合屋),`housingGroups` 每繁育周期现算、不落存(`breed_driver.ts:179`) | [读码] | 取「显式认领优先」,待裁;不落存意味着居民的家可能随周期变,切片①的判据要钉住「已认领的屋不被几何现算覆盖」 |
| K9 | 怪的两条读口口径分叉:`enterable` 经 `cellView` 会读到 `meta`,探针 `:2207` 读原始 `obj` | [读码] | R5:喂给 `canEnter` 的 `CellView` 去掉 `meta`,「野生怪物无法开门」(`items.ts:211`)才成立 |
| K10 | 关窗时格上有人:探针里人被嵌在窗格内、`z` 落到 0,没被推出,靠 `slideMove` 对「起点已压障碍」放行才走得出来 | [我跑了,单体] | 关闭动作在格内有刚体时拒绝;刚体表的判法没验到 |
| K11 | 引用了 homeaccess 的三处结论 [车道自报,我没复核]:`livingworld_sqlite_store.ts:132~135、498` 的 `real()` 不拒负数;物理层 6 个读源码套件;居民库的若干读写口计数 | 现状与影响面两节已逐处标注 | 落地前由实现车道复核 |
| K12 | G70 的 SOCIAL 活锁(`npc_sim.ts` 无 stall 检测)不会因开门消失:目标在屋内且门被 DENY 时同样的活锁仍在 | [推断] | F2 / F3 单独做,不并进本 CR |

**回滚**:

- 切片①、②在没有任何写口产出 `meta` 开位之前行为中性(读口只在 `meta & 1` 为真时改写格子),所以回滚就是回退文件;已落盘的世界不受影响,因为格值整个 32 位随块序列化(`server/src/world/chunk.ts` 的 `SERIALIZE_BYTES`,256 × uint32),此时没有任何格带开位 [读码]。
- 切片③之后若回滚代码,已落盘的格子里会残留 `meta = 1`;旧代码只在传送带分支读朝向位(`physics/world.ts:1099`),不读低 2 位,所以残留是无害的 [读码 + 推断,没回滚演练过]。
- 玩家偏好若选②(v9 旁路迁移),回滚代码后那张表留在库里不再被读;`knownMigrationVersions()` 回退后库里多出一个未知版本号,会不会被版本护栏拒绝启动我没验到(`repo.ts:275~310` 的「版本护栏」只读了注释),落地前必须核。

### 切片(预留 `WS-FND-670` ~ `674`;本草案不写这些判据文件)

先写判据后改产品;每片的判据都要有牙,即改坏实现必须变红并留下前后对比(`AGENTS.md` 收工第 3 条)。

| 号段 | 内容 | 碰哪些文件 | 碰冻结层 | 行为是否中性 | 计划判据(只列,不写) |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `670` 切片① | 放 / 拆 / 贴蓝图显式清开位(R6、R7);`decideEntry` 与 `Dwelling` 读写口(玩家归属走 `users.home_room_id`,居民走 `NpcRow.state.access`),偏好内存态 | `server/src/sim/world_sim.ts`(两处写口)、`server/src/build/blueprint.ts`、新增一个纯函数文件(落 `server/src/build/` 既有目录)、`server/src/npc/` 一处读写 | 否 | 是,读口还不认开位 | 拆开着的门后同格放窗读成关;贴蓝图清位;`decideEntry` 全表(玩家屋任何偏好都不出 `FORCE`、`FORCE` 只出现在玩家→居民屋);归属读写往返;已认领屋不被几何现算覆盖 |
| `671` 切片② | **冻结层 CR**:F1 `openings.ts` 新文件、F2 `passable.ts` 小改;R1 / R2 / R4 / R5 读口接线;R3 物理层闭包包装 | `shared/world/openings.ts`(新)、`shared/world/passable.ts`、`world_sim.ts`、`client/src/net/terrain_cells.ts` | **是,需 CR** | 是,没有写者 | 服务端 `cellView` 与客户端 `cellReaderOf` 读同一 u32 得同一结论;关着的门对居民 `blocked` 仍为真;怪 `enterable` 读不到 `meta`;物理层与 `slideMove` 对开着的格给同一答案;`from` 站在开窗台上往外走;一个读源码文本的钉防止有人在一个读口漏改 |
| `672` 切片③ | 开 / 关 / 撬动作(新 `RoomAction`)、门状态机(居民侧 B)、翻窗;关闭时格内有人拒绝;玩家屋自动关闭 | `server/src/net/actions/` 一个新文件、`room.ts` / `action_table.ts` 各几行、`world_sim.ts`、客户端入口台账一行 | 否 | 否,第一次产生开位 | 开 / 关各推进块版本;撬动作只在 `FORCE` 时成功;窗读成窗台:不跳被挡、起跳 `z ≥ 0.45` 放行;关窗格内有人被拒;玩家屋开着的门按计时自动关(若选该方案) |
| `673` 切片④ | 好感写口(钳位)、强闯扣好感、消费者 C1 搭话变冷 + C3 被闯通知 | `server/src/npc/`、`server/src/net/actions/npc_talk.ts`、`world_sim.ts` 的 `pushNotice` 对外口、`client` 的 `boot.ts` 取词处(车道 A 独占,需协调) | 否 | 否 | 同一次撬动只扣一次;缺省关系入参时 `talk()` 逐位不变;好感低于阈值时台词与缺省不同;通知只发给当事玩家 |
| `674` 有条件 | **仅当偏好选②**:v9 旁路迁移段(新表,首次写才建,读口表不存在返回空) | 新 DDL 文件、`repo.ts` 的 `knownMigrationVersions()`、一个 lazy store | 否 | 是 | 全新库不建表(9 张表的钉不变);漂移只拒写、不拒启动;读口零副作用;重启后偏好保留 |

依赖顺序:670 → 671 → 672 → 673;674 可与 672 并行,但在偏好落盘选①时作废。切片③ 与 ④ 之间有一个隐含前置:好感消费者 C3 依赖 `pushNotice` 的对外写口,而 `pushNotice` 今天是 private(`world_sim.ts:4958`)。

### 需要裁决

**用户之前没裁、本草案摆选项的两项**

1. **好感尺度**(扣多少、怎么恢复)。选项:S1 单数轴允许负值(`[-100, 100]`)/ S2 另起戒心量(`trust` 列,若空闲)/ S3 先给正向基线再扣。恢复:R1 时间衰减 / R2 悬赏给正值 / R3 赔礼动作。**倾向 S1,恢复取 R1 加 R2**,这是我的倾向,没有运行证据;关键事实是居民→玩家好感今天恒为 0,从 0 起扣若不允许负值就是空操作。**数值本草案不给。**
2. **玩家屋偏好是否落盘**。选项:① 内存态(重置值「仅屋主」,零迁移,重启丢)/ ② v9 旁路迁移段(保留,新 DDL 加版本号加判据)/ ③ `rooms` 加 JSON 列。**倾向先 ①,要求跨重启再升 ②,不建议 ③**:改 `schema.sql` 会让所有已有库启动被拒,`mob_mem_json` 不是后加列的先例。这一点与 homeaccess 的倾向相反,依据在现状第 5 节。

**我在取证中新发现、需要用户表态的取舍**

3. **开门窗口期「跟进」**:自动关闭计时(开后 N 秒,或开启者离开 2 格以外)/ 接受跟进作为开门的自然后果。倾向计时,代价是要一个门状态机。
4. **拆墙口径**:玩家自建屋的墙,同房间 MEMBER / ADMIN 可直接拆(`BREAK_BLOCK` 只要 `build`)。选项:不管(门窗之外不在本 CR 范围)/ 给玩家自建屋的墙加「屋主可拆、他人不可拆」(需要建造者或归属记录,今天没有)/ 只对已认领屋生效。倾向「只对已认领屋生效」,但它牵动 `breakBlock` 与权限矩阵,体量不小。
5. **居民进玩家屋**:居民也不能强闯(草案取值)/ 居民可强闯。倾向前者,理由是居民侧强闯没有成本,会变成无代价特权。
6. **居民屋的来源**:显式认领优先,几何现算只给无认领的闭合屋当默认(草案取值)/ 只认几何现算 / 只认认领。倾向草案取值。
7. **居民开门方式**:B 世界侧门状态机(倾向,不碰 `npc_sim.ts`)/ A 内核端口 `tryOpen`(居民意图精确,但要改 G70 的 F2 / F3 要改的文件)。倾向 B,这个倾向只因为牵动面小。
8. **一人一家**:`users.home_room_id` 是单值列,归属走它就是一人一家。接受 / 需要多处住宅(那就要新表,落到 674 的 v9 段)。倾向接受。

### 补丁预览(纯计算部分,不是产品补丁)

位置 `/root/review/.tools/homecr_patch/`,不合入,不碰 `shared/**`、`server/**`、`client/**`。

| 文件 | 行数 | 内容 |
| :-- | :-- | :-- |
| `openings.ts` | 75 | 冻结层候选新文件 `shared/world/openings.ts` 的草稿:开合位编解码、`effectiveCell / effectiveObjOf / effectiveElevOf`。只 import `shared/types/tile.ts` |
| `access.ts` | 68 | 服务端判定纯函数:`decideEntry`(`ALLOW / DENY / FORCE`)与 `nextAffinity`(只做钳位,不含扣额) |
| `selftest.mts` | 110 | 40 条断言:开合位 O1 ~ O22(含真 `canEnter` / `slideMove` 对照)、进屋判定 A1 ~ A15、好感钳位 N1 ~ N2 |
| `run.sh` | 14 | 把两个补丁文件摆成与树内 `shared/world/` 同构的暂存布局(`shared/types` 软链到树里的真文件)再跑自测 |
| `mut.sh` | 28 | 十个手挑变异,每份副本只改一处,串行跑自测 |

**不在补丁里的东西**(都只是上文「冻结层改动清单」里的 F2、R1 ~ R7):`passable.ts` 的 `CellView` 加字段、两个 `CellReader` 生产方、物理层闭包包装、居民与怪的读口、放 / 拆 / 蓝图清位、任何动作与落盘。它们没有任何断言。

**读数**(命令 `/root/review/.tools/homecr_patch/run.sh`,持 `heavy.lock`,`/opt/node24/bin/node`):

1. 首跑失败:`Cannot find module '../types/tile.ts'`,node 退出 1,0 条断言执行。原因是补丁文件按树内落点写的相对 import,在树外目录解析不到;后台通知里的 exit 0 是外层 `echo` 的退出码,不是自测结果。处理是 `run.sh` 摆同构布局,补丁文件没改。[我跑了]
2. 第二轮:`38/39`,红的是 O12。判断是夹具写错(从平地走向 CLIFF 层的窗,高差约 2,本来就该被挡),不是实现错。把 O12 拆成 O12a(同层放行)和 O12b(从平地仍被挡),没改阈值、没删断言,总数 39 → 40,`openings.ts` 与 `access.ts` 一个字没动。「CLIFF 层 `groundZOf` 是 2」是按 elev 1 → 0、2 → 1 外推 [推断],O12a / O12b 间接验了它。[我跑了]
3. 第三轮:`40/40 通过`,`node_exit=0`,这个退出码是 `run.sh` 自己的(它最后一条命令就是 node)。[我跑了]

**变异读数**(十个手挑变异,每份差异行数都不为 0,没有「变异没生效」的作废项):

| 变异 | 改了什么 | 通过数 | 红的断言 |
| :-- | :-- | :-- | :-- |
| M1 | 开位从 bit0 挪到 bit1 | 31/40 | O2 O4 O8 O11 O12a O16 O18 O19 O22 |
| M2 | 开门仍读成实心 | 37/40 | O8 O17 O19 |
| M3 | 开窗不抬高 | 36/40 | O10 O11 O17 O21 |
| M4 | 365 也当门 | 39/40 | O13 |
| M5 | 关位时洗掉朝向位 | 39/40 | O4 |
| M6 | 任意非零 `meta` 都当开 | 39/40 | O3 |
| M7 | 玩家屋 `DENY` 改 `FORCE` | 33/40 | A3 A4 A5 A6 A7 A13 A15 |
| M8 | 强闯不扣好感 | 38/40 | A9 A14 |
| M9 | 屋主判定不分种类 | 39/40 | A13 |
| M10 | 好感不钳位 | 39/40 | N1 |

用户已裁的核心约束「玩家屋完全不能强闯」由 A7 与 A15 钉住,M7 让它们同时变红;「朝向位不当开」由 O3 钉住,「关位不洗掉朝向」由 O4 钉住。

**局限**:① 十个变异是手挑的,不是系统化变异;② 没有变异 `canEnter` 本身(它是冻结层真实代码,自测只拿它当对照);③ O1 O5 O6 O14 O15 O20 A1 A2 A8 A10 A11 A12 A14 N2 没有对应变异,不能说每条断言都有牙;④ 读口的服务端 / 客户端生产方没有断言,变异覆盖不到;⑤ 全部是单体,没起 `WorldSim`,没有真浏览器。

## 附录 A:取证命令与读数出处

逐步取证原文在 `/root/review/.tools/homecr_findings.md`:第 3 / 3b 节(`meta` 与块版本)、第 4 / 4b 节(读口清点)、第 5 节(翻窗)、第 6 ~ 6b 节(好感)、第 7 ~ 7e 节(归属与落盘)、第 8a ~ 8j 节(牵动套件与补充读码)、第 9a ~ 9d 节(补丁预览自测与变异)。

运行口径:`NODEOPTS="--require /root/review/.tools/node_modules/tsx/dist/preflight.cjs --import file:///root/review/.tools/node_modules/tsx/dist/loader.mjs"`,`NODE_OPTIONS="$NODEOPTS" flock -w 7200 /tmp/heavy.lock nice -n 10 timeout 110 /opt/node24/bin/node <探针>`,放在树外 `/tmp/homecr_probe/`。探针脚本收尾已清,补丁预览保留。

`meta` 版本推进探针读数原文(单体 `Chunk` 与地形编解码):

```text
写入 obj=370 后 version=1
set meta 0->1:version 1 -> 2(增量 1);格值变化 1720005 -> 11720005;metaState=1;obj 仍=370
再 set meta=1(值没变):version 2 -> 2(增量 0)
set meta 1->0:version 2 -> 3(增量 1);metaState=0
模拟 setCell 双写(set + markDirtyIndex):version 3 -> 5(增量 2)
meta=0b1001:metaState=1 faceDir=2(低 2 位 =1,高 2 位 =2)
diffChunkVersions(开前, 开后) 条数=1(开前 1 开后 2)
编码 1 帧,帧字节=1036;TERRAIN_CHUNK_BYTES=1032
解码后该格 metaState=1 obj=370(原值 metaState=1);与服务端格值逐位相等=true
解码后 version=2(服务端 2)
```

翻窗探针的关键读数:`canEnter(平地, 窗台, bodyZ)` 首个放行值 0.45(0.449 拒);关着的窗 `bodyZ = 0 / 1 / 5` 全拒;起跳滞空 22 拍,顶点 `z = 1.0000`;不跳时窗读成窗台与关着的窗行为相同;起跳(离墙 0.36 ~ 3.0 格)全部穿过;圆心 `x = 6.2` 擦窗框过不去;人站窗台上窗被关,位置不动、`z` 39 拍落到 0。完整输出在 findings 第 5 节。

## 附录 B:没验到的汇总

真浏览器与多玩家;真 `WorldSim.setCell` 的版本增量;下行延迟的实测值;客户端预测在真实输入节奏下翻窗的表现;落在窗台上能否站住;怪对各门窗 id 的实测;`obj_sprites.ts` / `chunk_geometry.ts` 是否给 351 ~ 371 建墙面;364 的 2×1 表示;`trust` 列的读写者;居民交易 / 定价读口;`moveToward` 全文;围合环格集是否从 `build/rooms.ts` 导出;关窗时格内刚体的判法;v9 迁移回滚后版本护栏的行为;对话 / 悬赏 46 个套件与 586 ~ 589 / 240 / 222 / 223 / 18 / 22 / 35 / 138 的实际红绿(只读了断言体,没有改了跑);homeaccess 的三处自报结论没有复核。

## 附录 C:文档该改的行(只列不改)

- `docs/GAME-VISION.md`:G70 一行里「门格选 363 放行」的裁决已被本口径取代(A 方案作废),`door` 车道的状态要回写;新增一条差距「门窗开合态与住宅归属无载体」并指向本草案。
- `docs/MODULES.md`:切片均不新增目录;若居民开门改选方案 A(内核端口)再核边表(`tests/WS-FND-244-module-boundaries.test.ts`)。
- `docs/WS-07-net-persist.md:140`:「悬空由 `savePlayerState` 校验兜底」与代码不符(`repo.ts:415~439` 没有 `home_room_id` 的读写)。
- `server/src/net/actions/npc_talk.ts:531`:注释「客户端不显示搭话回执的 `note`」与 `client/src/three/boot.ts:621~622` 实际拼 `note` 不符。
- `server/src/build/autotile.ts:275`:「开门由门状态机驱动」与现实不符;同文件 `:287~291` 把 372 ~ 376 写成 `walkable: true`,与 `shared/world/passable.ts:54` 实心相矛盾(`canTraverse` 无生产调用方,所以不起作用)。
- `shared/constants/items.ts:210、211`:363「玩家靠近可手动推开 / 关上」、362「玩家可直接穿墙」文案与现实不符(冻结层,只列不改)。
- `docs/COVERAGE-MATRIX.md:490`(autotile.ts 行):`canTraverse` 无生产调用方、门开合态无判据。
- `docs/WS-03-build.md:139`:`meta` 位「门开关」无读写者。
- `docs/WORLD-DESIGN.md`:没有门窗口径,切片落地时补一节。
