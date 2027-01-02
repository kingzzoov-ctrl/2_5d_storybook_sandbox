# WS-07 · SQLite 存档、Colyseus 20Hz 差量协议与房间生命周期

## 主线选档与保存读口

按 [END-17](END-EXECUTION.md#end-17) 先核类型和来源，再查[首王回滚](END-EXECUTION.md#end-18)和[六个角色入口](END-EXECUTION.md#end-19)。两个到五个地区的版本各自持有原选档。读取回执、退场、捕获终存时须保留同一世界、本人和操作代次。原生内部动作的成功不得作为玩家回执。河狸的三条内部动作仍在进入玩家分支之前拒绝。

[回页独立档](../server/src/auth/r2_original_archive_case_relay_owner.ts)按实际房号、世界号和存档代次计算身份摘要。旧实现引用不存在的其他三房字段。若存在旧摘要终存，修订后不能直接续开，须保留原件并单独核查，禁止默认重建。四区和五房的同地名角色不共用该档。

[糖汐独立档](../server/src/db/r2_original_sugar_own_local_private_file.ts)首建时调用实际表清单，入席后重新读取人数。风廊本人、居民和地形用同一个活动根。首猎与首王逐项检查存档行、段数和物品明细。集中验收另记操作结果，类型检查不替代实际存取。

## 晨曦三版待核回执

[原生视图](../server/src/net/r2_original_dawn_two_waterlines_native_application.ts)把未决请求、已展示结果和各版可见的 `held` 分开。相同请求已报给本连接时可以省去重复展示。未决请求仍须核对原指令和发起轮次。@1 只收水线，@2 再收邮班，@3 才有归灯和本地书签。旧版本遇到不属于本版的未决指令时不输出视图。应用内的未决量和邮班分支的过滤量原先在同一作用域重名，导致模块无法加载。

[水线登记者](../server/src/net/r2_dawn_two_waterline_journal_owner.ts)、[原生适配器](../server/src/db/driver.sqlite.ts)与[同档冷续](../server/src/db/r2_original_dawn_two_waterlines_private_file.ts)继续使用通过检查的同一个对象。集中验收时各版分别核对首次、重读、错轮次、已展示后断线和同档冷续。对调不同安装的回执或更换原连接不得确认。新双房版和普通入口不在本次改动内。

## 原生入口的类型与身份复核

合入原生端口、木剑与三地私档后，`0a2747b5` 的 `npm run typecheck` 报 169 处。复审时按以下顺序查，不跳过空值判断，也不添加类型断言或提高基线。

1. [木剑浏览器入口](../client/src/v1_original_own_711_phone.ts)保留顶层同源页检查。[原库适配器](../server/src/db/driver.sqlite.ts)保留同一连接的事务和标记守卫。内部函数捕获的是已通过检查的同一引用。
2. 比对[潮盐](../server/src/net/r2_original_salt_beacon_private_actor.ts)、[云缆](../server/src/net/r2_original_cloud_empty_kit_private_actor.ts)、[夜窑](../server/src/net/r2_original_night_rack_shift_private_actor.ts)和各自同名的 `private_service.ts`。每次装配仍只创建一次世界，后续请求仍复核当前文件、本人、房间与连接。潮盐[归档](../server/src/net/r2_original_salt_beacon_private_composer.ts)传原提交凭据，两阶段核实照旧。
3. [原生方法](../server/src/net/native_world_port.ts)的返回类型从注册端口给出的原方法集合按键取值，运行时仍动态取原型成员。复核缺提供者、方法被替换、旧会话换人和冷续换档四种拒绝路径，实际联验留到项目集中测试。普通入口与部署范围不变。

[溪湾导板原批核对](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#溪湾导板原批核对)只在原 D1 明确退料或安装时读取本人托管与来源。订单原文随状态一并核对，失败撤销同笔库存和供水写入。沿用旧表及协议。

## 仅保存任务时保留旧背包

进入房间时可能读到了差事，却没读到物品。[房间导出](../server/src/net/room.ts#L9356-L9371)在没有本地物料明细且总量为零时标记这份快照。离席后重试原进度也使用该标记。它只用于保护旧账。

[保存事务](../server/src/db/repo.ts#L2619-L2683)逐人核对标记、库、用户和本次导出，再看事务内的原行。未标记的真实物品变更仍走原有路径。

| 原行或导出条件 | 此次库存处理 |
| --- | --- |
| 精确的初始 `{}` 或规范空包 | 仍可写本次任务进度 |
| 规范且有物品 | 保留原明细和总量，沿用差事、主线、见证的合并规则 |
| 原行读不懂、版本未知、件数与总量矛盾、无法按规范逐字节写回 | 跳过整条库存更新。库存和其中的旧进度保持原字节，本次新进度也未写入 |
| 已标记但库、用户或导出内容不符 | 跳过该条。即使物品为零也不作为普通背包写入 |
| 读取用户行时数据库抛错 | 仍由原事务报告失败，不能当成初始空包 |

[集中验收](../tests/WS-FND-304-quest-read-fail-guard.test.ts)先看 11 至 13，再对照 8 与 10。检查混批写入与跳过计数、写入观察和字节差异。重点把一行改成明细两件但总量为零，模拟只读回差事，分别经短周期与整房保存，核对原行及本地背包。没有物品明细的进度保存不得复原实物。真实扣到零的当前物料账仍能写空。

### 长短保存的跳过数

[房间](../server/src/net/room.ts)在本次长保存成功后，向 `lastSaveReport` 写入宿主的 `ledgerSaved`、`ledgerSkipped` 和 `ledgerDropped`。与短保存的 `lastLedgerTrackReport` 分开看。老宿主缺字段时按兼容约定记零。未执行、失败或者重入时，先看调用结果和错误，不能拿旧报告当本次结果。

集中验收先核 [163 第 4 项](../tests/WS-FND-163-boundary-closures.test.ts)的不同计数和旧宿主缺字段，再核 [304 第 13 项](../tests/WS-FND-304-quest-read-fail-guard.test.ts)。只读回任务的那名玩家原包两件但总量为零，短保存和长保存应各报跳过一份、写入零份，库存原文不变。混批只看计数定位不了具体玩家，逐人验收仍要对照同一次导出与库行。

[总装后续](R2-STEPS-HOST.md#r2-int-02)还需核换席残包与正式写者。不要把整房保存成功当作某人新进度落盘的证据。

[夜窑首块白砖](R2-NIGHT-KILN-PRIVATE-NATIVE-JOINT.md#首块白砖的回程与结算)的原生移动和 K3 凭据在 SQLite 与工坊实例核验后绑定，保留事务内复核和提交后发布。

河原[实磨与交托的同号重试](R2-ORCHARD-NATIVE-FIRST-MILL-WORK.md#实磨与交托的同号重试)区分私档证明与库存读数。原请求命中时不重新支付或发货。

[晨曦首班站稳后办理](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#晨曦首班站稳后办理)复核原连接的真实事务相位、原角色及同帧位置。

[溪湾三条首供水路线的站位](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#溪湾三条首供水路线的站位)要求同一文件和原生事务。普通文件的封存回调继续持有创建时已确认的文件及写权限。

[河原本人撤单与重签](R2-ORCHARD-NATIVE-FIRST-MILL-WORK.md#河原本人撤单与重签)限全新个人章档。第三段按修订追加，旧请求保留且不可改投其它段。

[首磨断线后的原单恢复](R2-ORCHARD-NATIVE-FIRST-MILL-WORK.md#confirmed-stroke-after-disconnection)只在同步发轴期间借用本次已核实的原访权限，旧连接只标识原装料。

河原本帧互动复核[原脚与起跳当帧](R2-ORCHARD-DAY-SHIFTS.md#原脚与起跳当帧)，保留同格、视线、原设备与原席检查。

[本人高岸路线复核](R2-STEPS-STORY.md#r2-que-04)与风口存档共用逐字节比较。低地过门保留原刚体类型，工坊只在挂接成功后向业务提供权限，双磨制动与实载轴分别核验。

河原受信田版按[原身体和原粮袋](R2-ORCHARD-CROP-CYCLE.md#原身体和原粮袋)核实写前普通包与来源。私有磨粉完成实际发布才延续 J 预约。

[河原四岗首班](R2-ORCHARD-DAY-SHIFTS.md)只向受信连接提供 shifts.farm / west / east / ferry。查询要求当前访次与空闲连接，不能缓存作经济凭据。

[试转异常与停写](R2-ORCHARD-MILL-RACES.md#试转异常与停写)复用原房保存状态。水位未经确认时，居民、过门和空房终存都要停。

[河原新档的居民与停写](R2-ORCHARD-NATIVE-RESIDENTS.md)按同一受信专库和真实挂接读取 nearbyResidents。先原生终存，后摘钩和保存空房。旧档迁移另验。

[河原双磨试转](R2-ORCHARD-MILL-RACES.md)保留同一活访次、河原房间日和干湿原单引用。mills.west 与 mills.east 分号操作，mills.read 读本人当日。

[干阶与淹线](R2-ORCHARD-GATE.md#同一访次的干阶与淹线)只提供同访本人的 dry、flood 和 read 接口，采样来自河原实际地形与水层。原单可重查，读状态时再比活房水量。

[永久撤权后的原单清理](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#永久撤权后的原单清理)只由服务端对原访次执行。确认原单和写者后续办发布与终存。未决过门须按原请求重查起终区域和原访次。只终存有证据的一岸。身份未知、临时断线或跨区结果仍不明时不回收。

[河原播收和原批拾取](R2-ORCHARD-CROP-CYCLE.md)复用原访次写者。新档同库追加原粒来源、株号、原批和本人收支。播后允许已核空包，拾取必须两粒一起入包。重绑核原请求用 `kind: "crop"`。

**河原首株**　[高岸五田与唯一原株](R2-ORCHARD-FIRST-WHEAT.md)使用同库单行来源和原访次普通包。受信连接仅转交 gather、lookup、reconcile 与原号重绑。提交不明保留写前摘要与拆后回执，暂停三房。没有跨进程接管。

R2 的[溪湾水情读口](R2-CREEK-WATERWORKS.md)绑定受信宿主当前原生刚体对象与访次，逐次核同一存档。原生刚体被替换，即使标识和脚点未变也须撤下旧卡。只读操作不占用原联机协议，失效时由宿主立即关闭。

> 对应设计手册 §7.1(存档与持久化)、§7.2(状态 Schema)、§2.1(20Hz 高频帧)。
> 冻结层依赖:`shared/types/tile.ts`、`shared/types/physics.ts`、`shared/types/entities.ts`、`shared/constants/items.ts`。

---

## 1. 职责边界

### 货架冷读与西门落脚

[原生货架冷读](../server/src/net/original_native_depot_cold.ts)只在原地形证明通过后建立二次读取函数，继续核对相同世界、房间和数据库。核查旧档时分开记空库、原有存量、地形不全和中途换库，不能把损坏档判为空库。[选定的 WEST 往返](../server/src/net/r2_lowlands_runtime.ts)沿用本次通行和固定的横纵坐标，目的地要求在原干地上站稳。集中联验时核对起跳、换身、目标积水、事务撤销和同一人正常返回。两处均保留原有运行开关、表结构及回滚语义。

### 普通小档冷读后的首次地形保存

[总装](R2-STEPS-HOST.md#r2-int-02) · [WorldSim](../server/src/sim/world_sim.ts) · [世界状态行](../server/src/db/repo.ts) · [水位编码](../server/src/world/fluid.ts)

复核 [#204](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/204) 时发现，冷启动恢复会记录水位签名。之后首次只改地形时，旧实现没有热态提交记录可供复核，整行更新会把 `fluid_blob` 写成空值。问题要到下一次启动才显现。

- 自开 SQLite 在恢复前后均确认不在事务中，且恢复到绑定的本房间，才考虑冷读依据。地形块读取有错、水位解码有错、落在实墙、超过上限、种子或群系不合、逐格水量不一致均不建立。只记来源和对象身份，不留第二份水表。
- 原生资产事务首次保存前核房间、原连接、本代水场、种子、群系和尺寸。原行丢失或换代时在旧代清理前退出。仅改地形时再从原行逐格复核水量、容量和实墙。匹配则沿用原字节，冲突抛错，整个事务回滚，保留脏标。水量已变继续走原序列化路径。
- 没有地形或水位改动时不额外更新世界行。确认提交后转入已有热态规则，提交结果未知仍按 [#200](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/200) 暂停资产保存。重建世界、重置及归档恢复均撤销旧依据。

如在关房时中止，沿 [#210](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/210) 的 `closeError` 传递原因。[启动脚本](../scripts/play.ts)按关房提示输出，避免把未知结果说成已确定失败。未配置存储不会触发该提示，不额外调用保存。

集中验收须留出两个重启点。用原生小档记录 A 水位，首次重启读回后仅改一块干地并保存，再次重启比对 A 的每格水量和新地形。另核换种子、原行被删、改墙、同尺寸坏字节与事务回滚。此处是源码复核计划，未运行。旧适配器、损坏或已丢失的历史水表、跨进程唯一写权、512² 原始水表超过 1 MiB 的问题仍未解决。

R2 专用存档的 [D2 签后原件补偿](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)由正式章节、邮站和水务在同一 SQLite 连接完成。新读口 `courierRecoveryStatus` 属受信宿主，`creek.post.reclaim` 只接受当前本人会话和原件序号。未映射为 v1 网络动作，不增加线协议字段。

**低地旧访回房与新访到达**　[受信桥](../server/src/net/r2_dawn_creek_formal_host.ts)从当前存档读取已登记访次，`matchesArrival` 只校验身份、地区与访次，不建新行。[装配层](../server/src/net/r2_lowlands_runtime.ts)把当前访次的格心和校验函数作为独立的 `TrustedVisitLanding` 传给 [RoomRuntime.join](../server/src/net/room.ts)。只有显式装配的服务端新席可用。网络凭证加入、普通出生与同房原席续接不从请求读取此参数。旧快照可以提供等级、生命与武器，首次入场身体和快照的位置必须取本访真脚。对照[步骤与失败处理](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)。

**低地换绑与拆席**　[服务端连接适配器](../server/src/net/r2_lowlands_connections.ts)只接已验证的授权和当前连接。断线先撤输入，宽限期保存本人，明确撤销后再按同一访次摘席。过门后未换绑的目标一并回收。按[关停时序](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#连接交接与关停)清空两房后分别终存，已存房间可单独复核关闭行。普通房间 close 沿用原时序，宿主仍拥有数据库。

**低地首次发放**　[首访实包](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#首访领取与本人背包)由低地装配先验本人入房，直接在自有根事务里调用带可信落脚的原生 `join`。新玩家领取、原生背包及首份快照一起提交，已读到规范账则跳过发放。无独立首发接口。单独晨曦的 `admit` 保留外层空闲检查。

**低地第三房**　[北门交接](R2-ORCHARD-GATE.md)使用相同的角色写权、当前连接及过门根事务。宿主须在配置和已打开的同档房间头中同时确认河原。仅新档启用，使用三地区访次约束和原入境记录。旧档不迁移。

**双房交接接口**　显式低地装配为两房传入同连接的[专属写入适配器](../server/src/net/r2_lowlands_writer.ts)。服务端的 `characterWrites.begin / transfer / verify` 只能在访次事务内部调用，失败抛错回滚。`RoomRuntime.checkpointVisit` 返回绑定本席的摘席函数，只有外层提交已确认才可调用。`TrustedVisitLanding.profileRoom` 来自写者记录，未提供时保持旧路径。详见[事务顺序、拒绝与留证](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#双房角色交接)。未新增网络字段。

**过门重查**　[双房过门](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#过门与目标入席)在 `characterWrites.verify` 内原生入席并核目标首存，根事务结束复核后才切换对外身体。提交未知时原号调用 `reconcileCrossing(session, request)`。只有查实原访仍在且无下一访和原请求记录才可用目标的 `prepareVisitRemoval` 撤销预留。无重启接管或新增报文。 确认回滚后，恢复写者和撤销目标各只执行一次。若两步之间读库失败，原号重查须复核原写者和目标已空，保留已完成的清理进度。撤销房主的目标预留不转授管理权。目标原本休眠时，核实数据库已回滚唤醒后再恢复内存休眠。

**晨曦 #502**　受信宿主可分别授权木班和付料石斧。低地房的 `dawn.craft`、`craftAxe`、`readBench`、`reconcileBench` 只收本人会话和请求号。[制作事务](../server/src/net/r2_dawn_bench.ts)在写者核权后同交原生包、工单及适用的本人章页。结果未确认时暂停两房，访次桥保留原装配，按[原单核对规则](R2-DAWN-WORKSHOP-RECOVERY.md)办理。未新增客户端报文或默认帐号。

**本子系统负责**

- SQLite 全量 DDL(9 表 + 9 索引 + 1 视图 + 1 触发器)、迁移版本表与漂移检测。
- 1KB/Chunk 地形二进制读写(256 格 × Uint32 小端 = `CHUNK_BYTES`)。
- 20Hz 状态字段表、字段级差量编解码、带宽预算。
- 客户端预测、服务端权威校正与远程实体插值(100ms 延迟 / 5% 丢包)。
- 房间生命周期:创建 / 加入 / 离开 / 60 秒无人休眠 / 唤醒 / 30 秒断线重连。
- 权限矩阵(4 角色 × 9 权限位 × 22 动作)。
- 四类反作弊:坐标跳变、移速上限、攻速上限、物品栏守恒。

**明确不负责**

- 物理积分本身(`integrateHorizontal` / `integrateVertical`)由 WS-02 负责;本子系统只消费其结果做校验。
- 地形元胞自动机与脏格位图由 WS-01 负责;本子系统只负责序列化落库。
- 战斗数值、掉落表由 WS-05 / WS-11 负责;本子系统只校验物品总量守恒。
- LLM 炼金生成由 WS-06 负责;本子系统只做配方缓存表与 `craft_count` 计数。
- 客户端渲染与 Three.js 场景由客户端子域负责;本子系统只定义线上格式。

---

## 2. 接口

### 2.1 消费的冻结层符号

| 符号 | 来源 | 用途 |
| :--- | :--- | :--- |
| `CHUNK_BYTES = 1024` / `CHUNK_CELLS = 256` | `tile.ts` | `tiles_blob` 长度约束、`packChunkBlob` 长度校验 |
| `packTile` / `unpackTile` | `tile.ts` | Chunk round-trip 测试的格值构造与解出 |
| `TICK_HZ = 20` / `DT = 0.05` | `physics.ts` | 帧率、单帧位移上界、模拟间隔 |
| `BASE_MOVE_SPEED = 4.5` | `physics.ts` | 移速上限的基线(`§5 参数表`) |
| `BodyState`(七态) | `physics.ts` | `stateFlag` 索引 0..6 的唯一事实源 |
| `MobFsmState`(三态) | `entities.ts` | `WildlifeState.fsm` 索引 |
| `BASE_ATTACK_INTERVAL_S` 对应值 | 手册 §4.1 | 攻速上限基线 0.4s |

### 2.2 对外输出的模块

| 模块 | 导出 | 说明 |
| :--- | :--- | :--- |
| `server/src/db/schema.sql` | — | 纯文本 DDL 产物,`repo.ts` 与测试共读 |
| `server/src/db/repo.ts` | `DbLike` `migrate` `packChunkBlob` `createUser` … | 零依赖仓储核心 |
| `server/src/db/memory_db.ts` | `MemoryDb` | `DbLike` 内存实现(测试/冒烟) |
| `server/src/db/driver.sqlite.ts` | `SqliteDb` `SqlConnection` `openNodeSqlite` `nodeSqliteConnection` `betterSqlite3Connection` | `DbLike` → 真实 SQL。**SQL 翻译层由测试真实执行**(经 `node:sqlite`,零依赖);`better-sqlite3` 仅作类型与可选适配器 |
| `server/src/net/schema.ts` | `FIELD_TABLE` 等四张表、`RoomState` | 零依赖状态核心 |
| `server/src/net/schema.colyseus.ts` | `PlayerSchema` 等 `Schema` 子类 | 装饰器装配(不被测试 import;由 H 组按**源码文本**校验) |
| `server/src/net/delta.ts` | `encodeDelta` `decodePacket` `applyPacket` `estimateBandwidth` | 手写差量编码 |
| `client/src/net/prediction.ts` | `predictStep` `reconcile` `Interpolator` `LossyChannel` | 预测/校正/插值 —— **客户端模块**(见下方归属说明) |
| `server/src/net/anticheat.ts` | `AntiCheatRoom` `checkMove` `checkAttack` `checkInventory` | 四类校验 |
| `server/src/net/room.ts` | `RoomRuntime` `RoomRegistry` `PERMISSION_MATRIX` `AFK_TIMEOUT_MS` `MemberPresence` | 生命周期、权限、在场四态 |
| `server/src/net/room.colyseus.ts` | `NetPersistRoom` `USE_COLYSEUS_PATCH` | Colyseus 薄装配 + 单通道开关 |

**零依赖分层的关键**:`tests/WS-07.test.ts` 只 import `node:*` 与 `shared/**` 与本 WS 的零依赖实现。`schema.colyseus.ts` / `room.colyseus.ts` 承担 Colyseus 依赖,不被测试导入。

#### 归属说明:`prediction.ts` 为何在 `client/` 而非 `server/`

它原先放在 `server/src/net/` 下,长期不可达,白名单理由是「待 rollback 路径接入」。
**task-40 判定这是「放错位置」,不是「漏接线」**,2026-11-12 已 `git mv` 到 `client/src/net/`:

| 判据 | 证据 |
| :--- | :--- |
| 文件自述 | 头部「**客户端**预测…本地先跑一遍积分,**立即出画面**」;「客户端」出现 11 次 |
| 输入来源 | `reconcile(predicted, authoritative)` 需要**服务端权威快照**;服务端自己就是权威 |
| 服务端入口 | `room.ts` 只**产出**快照(`snapshotFor`),**不含** `predictStep`/`reconcile`/`Interpolator` |
| 依赖面 | 唯一 import 是 `shared/types/physics.ts`,**不依赖 `server/src`** ⇒ 可自由搬迁 |

**关键推论:把它硬接进服务端 tick 是引入缺陷,不是修缺陷** —— 会造出「服务端预测自己已经是权威的东西」。
搬迁后它**仍不可达**(客户端尚无网络层:`client/src/main.ts` 不 import 它,且全文无 `WebSocket`/`colyseus`/`fetch`),
故白名单条目**保留但改理由**:从「待 rollback 路径接入」→「**客户端模块,待客户端网络层**」。

搬迁后唯一失效的相对 import 已同步:`tests/WS-07.test.ts` 改为 `../client/src/net/prediction.ts`;
`git mv` 记录为 **0 insertions / 0 deletions**(内容逐字节保留)。

`driver.sqlite.ts` 原本也在此列(依赖 `better-sqlite3`),**现已改造成零依赖可测**(CR-12):

```
  repo.ts(仓储逻辑,零依赖)
       │ DbLike
       ▼
  SqliteDb  ← SQL 生成 / 白名单 / 绑参 / BLOB 归一(唯一实现点)
       │ SqlConnection { exec, all, get, run, transaction, close }
       ├──────────────┬────────────────────┐
       ▼              ▼                    ▼
  better-sqlite3   node:sqlite        测试内存桩
  (optionalDep)    (Node 内置,零依赖)
```

两个适配器分别约 15 / 25 行 —— **「换驱动只需薄适配器」从注释变成了可测量的实测值**。`node:sqlite` 是 Node 24 内置,所以 `verify.ts` 能零依赖地驱动那份 SQL 翻译逻辑,`openNodeSqlite()` 也让生产部署不装 `better-sqlite3` 时仍可运行。

---

## 3. 数据结构

### 3.1 SQLite 九表

```
schema_migrations(version PK, name UNIQUE, checksum, applied_at)
users(id PK, display_name, level, exp, hp, max_hp,
      pos_x, pos_y, pos_z, dir, state_flag,
      weapon_id, ai_weapon_recipe_hash, held_item_id, carrying_entity_id,
      inventory_json, talent_json, home_room_id, created_at, updated_at)
rooms(id PK, owner_id FK→users, name, access_mode, password_hash,
      max_players, status, party_mode, world_seed, world_tick,
      chunk_radius, created_at, last_active_at, saved_at)
user_sessions(token PK, user_id FK→users, room_id FK→rooms, issued_at, expires_at, revoked)
room_players(room_id+user_id PK, role, snapshot_blob BLOB, joined_at, last_seen_at)
room_chunks(room_id+chunk_x+chunk_y PK, version, tiles_blob BLOB(1024), updated_at) WITHOUT ROWID
ai_alchemy_recipes(recipe_hash PK, input_ids, k_inputs, item_name, category,
                   rarity_tier, t_eff, q_score, p_budget, stats_json, visual_json,
                   pixel_icon_json, llm_model, first_crafter_id, craft_count,
                   created_at, last_crafted_at)
ai_item_instances(instance_id PK, owner_id FK, recipe_hash FK, slot, quantity,
                  equipped, stats_json, bound_room_id FK, created_at, updated_at)
room_events(id PK AUTOINCREMENT, room_id FK, tick, kind, actor_id, payload_json, created_at)
```

**外键 + ON DELETE 策略**

| 子表.列 | 父表.列 | 策略 | 理由 |
| :--- | :--- | :--- | :--- |
| rooms.owner_id | users.id | CASCADE | 删号即删其房 |
| user_sessions.user_id | users.id | CASCADE | 会话随号亡 |
| user_sessions.room_id | rooms.id | SET NULL | 会话不该因房没而消失 |
| room_players.room_id | rooms.id | CASCADE | 成员表随房走 |
| room_players.user_id | users.id | CASCADE | 同上 |
| room_chunks.room_id | rooms.id | CASCADE | 地形随房走 |
| ai_alchemy_recipes.first_crafter_id | users.id | SET NULL | 配方是全服资产,不能随人消失 |
| ai_item_instances.owner_id | users.id | CASCADE | 私有物随号亡 |
| ai_item_instances.recipe_hash | ai_alchemy_recipes.recipe_hash | SET NULL | 实例保留,配方失效 |
| ai_item_instances.bound_room_id | rooms.id | SET NULL | 绑定房没则解绑 |
| room_events.room_id | rooms.id | CASCADE | 审计随房走 |

> `users.ai_weapon_recipe_hash` 与 `users.home_room_id` 是**软引用**(无 FK):`rooms` 与 `ai_alchemy_recipes` 建表晚于 `users`,硬 FK 会形成循环依赖。悬空由 `repo.ts:savePlayerState` 的写入校验兜底。

**索引**(9 个)

| 索引 | 列 | 服务的查询 |
| :--- | :--- | :--- |
| `idx_rooms_status_access` | rooms(status, access_mode, last_active_at DESC) | 大厅列表翻页 |
| `idx_rooms_owner` | rooms(owner_id, created_at DESC) | 我的房间 |
| `idx_room_players_user` | room_players(user_id, last_seen_at DESC) | 重连反查存档 |
| `idx_room_chunks_updated` | room_chunks(room_id, updated_at DESC) | 增量存盘 |
| `idx_ai_alchemy_recipes_craft_count` | ai_alchemy_recipes(craft_count DESC, created_at DESC) | 全服首合榜 |
| `idx_ai_item_instances_owner` | ai_item_instances(owner_id, slot, equipped DESC) | 取背包 |
| `idx_ai_item_instances_recipe` | ai_item_instances(recipe_hash) | 配方反查产出 |
| `idx_user_sessions_user` | user_sessions(user_id, expires_at DESC) | 会话清理 |
| `idx_room_events_room_tick` | room_events(room_id, tick DESC) | 审计回放 |

`room_chunks` 的主键 `(room_id, chunk_x, chunk_y)` 本身就是聚簇索引,`WITHOUT ROWID` 让 1KB blob 直接落在主键 B 树上,单块读写均为一次 B 树查找。

**视图 / 触发器**

- `v_public_rooms`:大厅列表 + `member_count` 子查询,免去应用层 N+1。
- `trg_rooms_status_change`:房间 `status` 变更时自动写一条 `ROOM_STATUS` 审计流水,保证状态迁移不可静默。

**普通主世界的水表升级**　[512² 存档说明](R2-WORLD-512-FLUID.md)记录 v9 的首次登记、整库兼容性、回退和事务边界。仅 512² 普通房间将水量保存成 FLV2。小档和溪湾原件继续使用 FLV1。

### 3.2 协议状态

```ts
interface PlayerState {
  id: string;                 // u8 长度 + 8 字节
  name: string;               // u8 长度 + 9 字节典型
  level: number;              // u8  1..30
  hp: number;                 // u16
  maxHp: number;              // u16
  x: number; y: number; z: number;  // i32 定点,1/1024 格
  dir: number;                // u8  0..3
  stateFlag: number;          // u8  0..6(BodyState 索引)
  weaponId: number;           // u16 0=空手
  aiWeaponRecipeHash: string; // u8 长度 + 12 字节
  heldItemId: number;         // u16 0=空
  carryingEntityId: string;   // u8 长度 + 8 字节
}
```

`WildlifeState`(9 字段)、`BossState`(10 字段,含预警几何)、`RoomMetaState`(5 字段)结构见 `schema.ts`。

**帧号不放进字段表**:`meta.tick` 每帧都变,若纳入 diff 会让每帧多出一次房间级 upsert(≈28 字节,占稳态带宽四成)。改由报文头 u32 承载,`applyPacket` 无条件覆盖。

---

## 4. 算法与公式

### 4.1 字段级差量编码

```
encodeDelta(prev, next, tick):
  w.write(u8  PROTOCOL_VERSION)                  // D-14:v3(uint8;不能是 2 —— 与 FRAME_BINARY 0x02 撞值)
  w.write(u8  prev ? DELTA : FULL)
  w.write(u32 tick)
  w.write(u32 ackedSeq)                          // D-14:线上值 = 该连接已应用的 seq + 1;0 = 尚无 ack
  removed ← { e ∈ prev 且 e.id ∉ next }          // 野怪/ Boss/ 玩家
  w.write(u16 |removed|); for r in removed: w.write(u8 kind, str id)
  plans ← [ room ] ∪ [ 每个 next 实体 ]
    对每个实体:mask = OR(1 << bit) for 字段 where norm(prev) ≠ norm(next)
  w.write(u16 |plans|)
  for p in plans:
    w.write(u8 kind); w.write(str id); w.write(u32 module.mask)
    for f in p.fields(按 bit 升序): w.write(value_of_f)
```

`ackedSeq` 是**逐连接**的:广播是"一份字节发所有人",服务端在发送前把每个连接的这 4 字节重写(`withAckedSeq`,偏移 6),所以同一帧发给不同客户端的内容只有这 4 字节不同。客户端据此剪掉预测历史(见 `client/src/net/predictor.ts`)。

**归一化比较**是关键:浮点坐标先量化到 `round(v × 1024)`,只有量化后不同的字段才进 mask。这样亚分辨率的浮点抖动(`< 1/1024` 格)不会产生任何报文 —— 测试 C07 覆盖。

复杂度:`O(N × F)`,N = 实体数(≤ 16 + 8 + 1),F = 单表字段数(≤ 14)。16 人满房一帧约 350 次整数比较,耗时可忽略。

### 4.2 带宽模型

单玩家每帧贡献(稳态移动):

```
kind 1 + str(id) 9 + mask 4 + x 4 + y 4 + z 4 + dir 1 + 低频摊薄 2 = 29 字节
```

假设:1 20Hz;2 每帧每个玩家都动(最坏情况;现实约 60~80%);3 每帧变更字段 = x/y/z/dir;4 hp/stateFlag/weaponId 等低频字段按 1/20 概率触发,摊薄记 2 字节;5 野怪 8 只中 6 只动,每只 42 字节;6 Boss 1 只 51 字节;7 房间级 meta 稳态摊薄 2 字节/帧;8 报文头 + 两级计数 14 字节(版本 3 起含 `ackedSeq` 4 字节)。

| 人数 | 每帧字节 | 单客户端下行(kB/s @20Hz) | 全房广播总出口(kB/s) |
| ---: | ---: | ---: | ---: |
| 4 | 348 | 6.80 | 27.2 |
| 8 | 464 | 9.06 | 72.5 |
| 16 | 696 | 13.59 | 217.4 |

16 人单客户端 13.59 kB/s(约 109 kbps),远低于常见 1Mbps 上行;全房广播 217 kB/s 是服务器出口的主要成本,这也是把帧号移出字段表、把静止帧压到 14 字节的直接收益。(版本 3 每帧 +4 字节 `ackedSeq`;数字由 `WS-07` 的带宽三档实测断言钉住:348 / 464 / 696。)

### 4.3 预测与校正

```
predictStep:  p' = p + normalize(input) × BASE_MOVE_SPEED × mul × DT
reconcile:    e = |predicted − authoritative|₂
              e < 0.05          → IGNORE
              0.05 ≤ e < 1.5    → SMOOTH(逻辑位置立即对齐,视觉偏移指数吸收)
              e ≥ 1.5           → SNAP(直接吸附,配合输入重演)
absorb:       k = 1 − 100^(−dt/window)  →  一个 window(0.25s)后残余 < 1%
```

### 4.4 插值

客户端以 `serverTime = clientTime − 0.1s` 在快照序列中采样,二分定位区间后线性插值。超过最新帧时线性外推,**最多 5 帧(0.25s)**,再往后冻结。乱序/重复包按 tick 丢弃;位移 > 8 格视为传送,清空历史避免拉长线。

**抖动度量口径(已裁决,不再改动)**

- `jitterAmplification(lossy, ideal)` = **两条渲染曲线**的二阶差分 RMS 之比。实测 5% 丢包相对无损为 **1.105**(阈值 1.15)。
- 说明:本指标度量**渲染曲线**的抖动,**不与服务端真值比较**;真值偏差由 `maxPositionDrift < 0.05` 单独约束。
- 为什么不与真值比:插值是**分段线性**的,段内二阶差分恒为 0、段边界出现脉冲,而真值是光滑曲线 —— 两者二阶差分量纲不同,比值会被人为放大几十倍(曾实测 55.6,无物理意义)。而玩家看到的是渲染曲线,不是真值曲线:真值再光滑,渲染抖就是感觉抖。

### 4.5 成员在场四态

打盹有**两个阶段**,由 `AFK_TIMEOUT_MS`(30 分钟)分开:

| 在场态 | 占席位 | 计入活跃 | 经验 | Boss 个人掉落归属 | 触发房间休眠 |
| :--- | :---: | :---: | :--- | :---: | :---: |
| `ACTIVE` 清醒 | ✓ | ✓ | 100% | ✓ | ✗ |
| `AFK` 打盹 < 30 分钟 | ✓ | ✗ | `AFK_EXP_RATIO` = 30% | ✓ | ✗ |
| `AFK_EXPIRED` 打盹 ≥ 30 分钟 | ✓ | ✗ | 0%(退出分配) | ✗ | ✗ |
| `OFFLINE` 断线 | ✗ | ✗ | 0% | ✗ | 计入 60 秒计时 |

**超时不 disconnect** 的理由:房间上限只有 4~16 人,若打盹 30 分钟就释放名额,16 人房里有人去吃饭、回来时名额可能已被新人占满,他就回不来了。**占着席位比踢掉更友好**,且房间本身有「60 秒无人在线休眠」兜底,资源不会真的被浪费。

**不取 5 分钟** 的理由:泡杯茶回来发现被踢是体验灾难。而 `AFK_EXP_RATIO = 0.3` **本身**就是防挂机机制(挂机收益只有 30%),不需要再用短超时叠加第二重惩罚。

---

## 5. 参数配表

| 参数 | 值 | 出处 / 理由 |
| :--- | :--- | :--- |
| `PROTOCOL_VERSION` | 3 | 协议 bump 依据(D-14:加 `ackedSeq` 4 字节;2 与 `FRAME_BINARY 0x02` 撞值故跳过) |
| `POS_SCALE` | 1024 | 1/1024 格 ≈ 0.00098,远低于 0.05 格校正阈值 |
| `TICK_HZ` / `DT` | 20 / 0.05s | §2.1 |
| `BASE_MOVE_SPEED` | 4.5 格/秒 | §4.1 |
| `MAX_SPEED_BONUS_MUL` | 2.55 | 249 军鼓 +25% × 601 果茶 +15% × 729 夜影吸血蝙蝠斗篷 移速 +10% × 619 冰面 +40% = 2.21,再留 1.15 余量(早期把移速项误标为 `719/731`,已更正) |
| `TELEPORT_SLACK` | 1.6 | 单帧位移容差,补偿时钟抖动 |
| `SPEED_WINDOW_TICKS` | 20(1 秒) | 窗口式移速检测 |
| `SPEED_WINDOW_TOLERANCE` | 1.25 | 窗口均速容许超速比例 |
| `BASE_ATTACK_INTERVAL_S` | 0.4s | 711 普攻三连基线 |
| `MAX_ATTACK_SPEED_BONUS` | 1.0 | 最快 0.2s/次 |
| `MAX_ITEM_DELTA_PER_TICK` | 64 | 防一帧刷满背包 |
| `VIOLATION_SCORE_KICK` | 12 | 违规分踢出阈值 |
| `VIOLATION_SCORE_DECAY_PER_TICK` | 0.02 | 防偶发抖动攒成踢出 |
| `RECONCILE_DEADZONE` | 0.05 格 | 1/20 格,静止不抖 |
| `RECONCILE_HARD_SNAP` | 1.5 格 | 超过即吸附 |
| `SMOOTH_WINDOW_S` | 0.25s | 软误差吸收窗口 |
| `INTERP_DELAY_S` | 0.1s | 渲染延迟,吸收抖动与丢包 |
| `SNAPSHOT_BUFFER_S` | 1.0s | 快照历史窗口(21 项 @20Hz) |
| `MAX_EXTRAPOLATE_S` | 0.25s | 外推上限(5 帧) |
| `TELEPORT_DISTANCE` | 8.0 格 | 超过视为传送,清插值历史 |
| `IDLE_SLEEP_MS` | 60_000 | §7.1 无人休眠 |
| `RECONNECT_GRACE_MS` | 30_000 | §7.1 断线重连 |
| `AFK_TIMEOUT_MS` | 30 * 60 * 1000 | 打盹超时(裁决 1)。取 30 分钟:5 分钟太短,而 `AFK_EXP_RATIO=0.3` 已是防挂机机制。超时**不 disconnect**,只退出经验与掉落归属 |
| `EVICT_MS` | 24h | 休眠房回收 |
| `MAX_LEVEL` | 30 | §4.1 |

---

## 6. 性能

**内存**。1GB 约束下的主要占用:

- `room_chunks`:512×512 世界 = 32×32 = 1024 Chunk × 1KB = **1 MB**/房间。若省内存可只载入玩家周围 `chunk_radius=4` 的 9×9 = 81 块(**81 KB**)。
- 快照结构:`RoomState` 本体的玩家数组 16 × ~120B ≈ 2KB;每个客户端持一份上一帧快照(差量 diff 需要),16 人 ≈ 32KB。
- 插值缓冲:每远程实体 21 个样本 × 40B ≈ 840B;16 人 ≈ 13KB。
- 合计算一个 16 人满房 ≈ **150 KB** 常驻,远低于 1GB。

**CPU**。20Hz 下每帧:

- 差量编码:16 人 + 8 野怪 + 1 Boss ≈ 25 个实体 × 14 字段 = 350 次比较 + 约 700 字节写入,估计 **< 0.1ms**。
- 反作弊:每玩家 1 次距离计算 + 1 次窗口路径长度(< 20 项),16 人 ≈ 320 次浮点运算,**< 0.05ms**。
- 落库:每 20 帧(1 秒)一次 `world_tick` 更新;地形按脏块批量事务写入。WAL 下 `synchronous=NORMAL` 单次事务约 0.1~0.5ms。**不能 20Hz 写库** —— 这是把 tick 落盘降频到 1Hz 的原因。

**带宽**。见 §4.2。16 人单客户端 13.59 kB/s;静止帧压到 14 字节,挂机玩家几乎零成本。

**同步通道:单通道(已裁决)**

Colyseus 的 `State` 只作为 **Room 元数据容器**(存 roomId 与成员容器、作自省出口),**不启用 patch 同步**;所有实体同步走 `delta.ts`。

> **`RoomMetaSchema` 不含 `tick`**(2026-11-11 修正)。原先该类多写了一个 `@type('uint32') tick = 0` —— 但 `ROOM_FIELD_TABLE` 是**故意不含 tick** 的(理由见 §4.2「帧号不放进字段表」)。两者不一致会让 `assertFieldTableParity()` 报「RoomMetaSchema 多出字段 tick」,进而让 `assertSchemaReady()` 在生产 `onCreate` 里**直接抛错、服务端起不来**。又因为本层 patch 同步默认关闭,该字段没有任何读取方,故删除,`syncFrom()` 也不再写 `meta.tick`。帧号一律从 delta 报文头取。此缺陷由 `tests/WS-07.test.ts` H 组断言首次运行时捕获。
>
> 同理,`PlayerSchema.name` 原先漏写 `@type`。Colyseus **只同步带 `@type` 的字段**,未标注者会被静默跳过 —— 玩家昵称永远到不了客户端且不报错。H07 断言现在守住这一点:每个字段都必须有注解。

实现开关在 `room.colyseus.ts`:

```ts
export const USE_COLYSEUS_PATCH = false;   // 单通道:自研 delta
// onCreate 中:if (!patchEnabled()) this.patchRate = null;
```

关掉的理由:双通道 = **双倍带宽**,且两套 diff 语义在边界情况(实体瞬间增删、Chunk 版本跳变)会互相覆盖 —— Colyseus 的 patch 与我们的字段级 diff 对「同一帧该发什么」的判断并不等价。

装配代码保留(未物理删除):将来若要 `reconnection` 快照校验、或把 Schema 当作服务端状态自省的可视化出口,可把常量翻回 `true` 并恢复 `patchRate`。

### 6.1 装配层与字段表的等价校验(task-13)

`assertFieldTableParity()` 与 `assertSchemaReady()` 是「两份定义只有一个事实源」的守卫,但此前**零测试驱动**。困难在于:装饰器在 Node strip-only 下是**运行时拒绝**(`.ts`/`.js` 都抛 `Invalid or unexpected token`,而 `node --check` 不报错),且 Colyseus 是未安装的 optionalDependency —— **不能 import 该文件来测**。

做法是**文本解析 + 集合比对**,在 `tests/WS-07.test.ts` H 组(17 条)里独立复现判据:

1. 只认**恰好 2 空格缩进**的 `[@type(...)] name = ...` 行 —— 方法体内赋值缩进更深,自然被排除;
2. 4 个可选捕获组覆盖 `@type` 的 4 种参数形态:`'string'`、`{ map: X }`、`['string']`、构造器引用 `X`;
3. 与 4 张字段表做**集合相等**(不多不少)+ **顺序一致**(bit 升序)+ **类型映射一致**(经 `COLYSEUS_TYPE`);
4. 校验 `assertFieldTableParity` 真的覆盖 4 个类、真的检查「缺字段」与「多字段」两个方向;
5. 校验 `room.colyseus.ts` 的 `onCreate` 里**确实调用**了 `assertSchemaReady()`。

这不是退而求其次:它测的是**源码事实**,恰恰是装饰器版本在测试环境里无法暴露的部分。`assertSchemaReady()` 的实现与生产调用点都**保留**,未删除。

**本组断言首次运行即抓到两个真实缺陷**(已修复,断言保留为回归守卫):

| 缺陷 | 后果 | 为什么原检查抓不住 |
| :--- | :--- | :--- |
| `PlayerSchema.name` 漏写 `@type` | 昵称永远同步不到客户端,**且不报错** | `assertFieldTableParity` 用 `Object.keys(sample)`,只看属性名不看装饰器,未标注的字段仍被算作「已声明」 |
| `RoomMetaSchema.tick` 多出字段 | `assertSchemaReady()` 在生产 `onCreate` **抛错,服务端起不来** | 无测试驱动该函数;且该字段无任何读取方(patch 已关),静态阅读不像有害 |

两者方向相反:一个「少了注解却仍在表内」,一个「多了字段却不在表内」。**只有把源码文本与字段表对账才能同时抓住**。

**故障注入已验证**(11 项,见下表)。每项都确认「预期用例确实变红」且还原后复跑全绿,排除断言假绿:

| 注入 | 预期变红的断言 |
| :--- | :--- |
| 删 `PlayerSchema.hp` | H02 H03 H08 H13 H17 |
| `carryingEntityId` 改名 | H03 H08 H13 H17 |
| 多出未登记字段 `extraField` | H02 H03 H13 H17 |
| 抹掉 `name` 的 `@type` | H02 H07 H08 |
| 给 `RoomMetaSchema` 加回 `tick` | H02 H06 H13 H17 |
| `BossSchema.hp` 类型 `uint32`→`uint16` | H08 |
| `COLYSEUS_TYPE.u32` 漂移 | H09 |
| 删 `onCreate` 里的 `assertSchemaReady()` | H10 |
| 对账漏掉 `RoomMetaSchema` | H12 |
| `assertSchemaReady` 只打印不抛错 | H11 |
| 打乱 `x/y/z` 声明顺序 | H17 |

H15 另用自造假源码验证解析器本身**对偏移敏感**(字段改名后解析结果必须跟着变),防止正则失效导致「两边都空」的假绿。

---

## 7. 异常与边界

| 场景 | 处理 |
| :--- | :--- |
| `tiles_blob` 长度 ≠ 1024 | `assertChunkBlob` 抛错,不静默截断;批写入整批回滚 |
| 字符串 > 255 字节 | `ByteWriter.str` 抛错,不截断(截断会造成 id 碰撞) |
| 报文截断 / 版本不符 / 非法 op | `decodePacket` 抛错,不返回半份状态 |
| 浮点坐标抖动 < 1/1024 | 量化后相同 → 不产生字段变更,不刷帧 |
| 乱序 / 重复快照包 | 按 tick 丢弃(`s.tick <= lastTick` 即弃) |
| 位移 > 8 格(传送) | 清空插值历史,避免插值拉出跨图直线 |
| 丢包超过 0.25s | 外推冻结在最后位置,不无限延伸 |
| 空房间 60 秒 | 自动休眠,状态落库、成员保留、帧号冻结 |
| **打盹玩家**(切后台) | **不算无人,不触发休眠**;仍占席位、仍有实体;未超时吃 `AFK_EXP_RATIO=0.3` 经验 |
| 打盹 ≥ 30 分钟 | 进入 `AFK_EXPIRED`:退出经验分配与个人掉落归属,**但仍占席位、仍 online、不 disconnect** |
| 打盹者断线 | 在场态为 `OFFLINE`(断线优先于打盹),不占席位,计入 60 秒休眠计时 |
| 断线 ≤ 30 秒 | 保留席位与快照,重连返回逐字节一致的快照 |
| 断线 > 30 秒 | 席位回收,重进按新加入处理,原 ADMIN 降为 **GUEST** 必须重授权 |
| 同用户多开 | 第二次 join 被拒(`该用户已在线`) |
| 满员 | 按**在线**人数判定(断线占位不占名额) |
| 房主离开 | OWNER 不移交,最早的在线成员升 ADMIN 代管 |
| 迁移 checksum 漂移 | `migrate` 返回 `drift=true`,生产侧 fail-closed 拒绝启动 |
| 客户端自称超高移速/攻速加成 | 一律钳到 `MAX_SPEED_BONUS_MUL` / `MAX_ATTACK_SPEED_BONUS`,**不自证**(见下方口径说明) |
| 客户端声明非数字(`{}` / `"abc"` 等) | 按「未声明」兜底,**绝不允许**让阈值变成 `NaN`;`NaN` 会使 `dist > NaN` 恒为 false ⇒ 瞬移/均速/攻速三道检查**同时失效** |
| 物品凭空产出 | 拒因码 `ITEM_FROM_NOTHING`,拒绝时总量不变 |

> **⚠️ §7 反作弊口径(WR-14 U2 澄清,2026-11-12)**
>
> 「一律钳到上限,不自证」的**准确含义**,以及它**不**保证什么 —— 这两点必须分清,
> 否则会误以为移速/攻速已经安全。
>
> **本条要分成三条看**(台账 CR-14 已按此拆分,**不要合并**)。
>
> **U2-a — 上限随声明放大,是取舍不是修复**
>
> **服务端会做的**:把客户端声明**钳到上限**;并把非数字/`NaN` 声明兜底为「未声明」,
> 使检查不失效(上表第二行)。
>
> **服务端不做的**:独立核算「这个玩家**应该**有多快」。理由是可核算所依赖的数据**不存在** ——
> `PlayerState` 只有 `weaponId`、**无装备槽**;`room.ts` 不保存穿戴状态;
> `statsAtLevel` 只回 `{ maxHp, dmgMul, carrySlots }`,**不含任何速度字段**。
> (若 `statsAtLevel` 真有速度字段,这里就是「漏接」而非「不具备」—— 实测确认它没有。)
>
> **后果(已声明的取舍,非缺陷)**:上限 = 基线 × **客户端声明** × 1.25,所以
> 声明越高上限越高 —— 声明 `2.55` 时可稳定维持约 **14.34 格/秒(≈ 基线的 3.19 倍)**,
> 且**绕过装备前置**(没装备也能拿满);攻速同理,声明 `1.0` 即拿满 2×。
> 该加速**有界**(钳在上限内),且**单帧瞬移不受保护**(单帧 200 格仍被 `TELEPORT` 拦下)。
>
> **本版实测复核(2026-11-12)**:`BASE_MOVE_SPEED=4.5`、`MAX_SPEED_BONUS_MUL=2.55`、
> `SPEED_WINDOW_TOLERANCE=1.25` ⇒ 窗口均速上限 4.5 × 2.55 × 1.25 = **14.344 格/秒
> = 3.188 × 基线**;攻速 `MAX_ATTACK_SPEED_BONUS=1` ⇒ 声明 `1.0` 即 ×2。
>
> **⚠️ 别把两个上限搞混**:约束**持续**速度的是上表「窗口均速」那条
> (`cap = BASE × sanitizeMul(speedMul) × speedWindowTolerance` → 14.344);
> `maxDisplacementPerTick` 管的是**单帧**位移(另乘 `teleportSlack`,折算约 18.36 格/秒)。
> 后者更宽松,拿它当「上限」会高估防护强度。
>
> **为什么本版不改**:走「服务端核算」需**新增装备槽数据结构 + 服务端装备→速度模型 +
> 服务端穿戴追踪**(`room.ts` 现无任何穿戴状态),属跨 WS 的结构性改动,
> 台账记为 CR-14 U2 的**另一条路**,留待有装备系统时一并做。
>
> **U2-b — 非数字声明(真缺陷,已修)**
>
> 客户端声明非数字(`{"speedMul":{}}` / `"abc"` / `null`)时,钳位公式
> `Math.max(0, {})` 产出 `NaN`,而 `dist > NaN`、`since < NaN` **恒为 false**
> ⇒ **瞬移 / 窗口均速 / 攻速三道检查同时静默失效**,单帧跳 200 格被直接放行。
> **这与「上限多大」无关** —— 是判据本身被污染,与 U1 同类。
> 修法:新增 `sanitizeMul`,非数字 / `NaN` / `-Infinity` 一律兜底为「未声明」。
> 实测六种非法声明(`{}` / `"abc"` / `null` / `undefined` / `NaN` / `-Infinity`)
> 经 `maxDisplacementPerTick` 全部返回 `0.36`,**无一产生 `NaN`**。
>
> **U2-c — 引用标错(已更正)**
>
> `MAX_SPEED_BONUS_MUL` 注释里的「移速 +10%」出处原写 `719/731`,
> 手册实为 **`729` 夜影吸血蝙蝠斗篷**(数值 1.10 一直正确)。
>
> **给后来者的硬约束**:在服务端真正拿到装备数据之前,**不要**把 `MoveIntent.speedMul`
> 的注释写成「服务端会与服务端自己的账比对」—— 那与本节口径矛盾,会让读者误判此处已安全;
> 也**不要**把 U2-a 描述成「已修复」。

---

## 8. 与其它子系统的耦合点

| 子系统 | 耦合内容 |
| :--- | :--- |
| **WS-01** 地形 | 消费 `Chunk.serialize()` 的 1024 字节结果写入 `room_chunks.tiles_blob`;Chunk 版本号经 `bumpChunkVersion` 进入房间 meta |
| **WS-02** 物理 | 消费 `BASE_MOVE_SPEED` / `DT` / `BodyState` 做移速校验与 `stateFlag` 索引;预测的 `predictStep` 必须与 `integrateHorizontal` 的速度项保持一致 |
| **WS-03** 建造 | 权限矩阵的 `PLACE_BLOCK` / `BREAK_BLOCK` / `WIRE_EDIT` 位;房间闭合状态影响 `room_chunks` 脏块范围 |
| **WS-04** 生物 AI | `WildlifeState` 的 `fsm` 字段对接 `MobFsmState`;AOI 唤醒决定哪些野怪进入本帧差量 |
| **WS-05** Boss | `BossState` 的阶段/血量/预警几何字段;`bossScaledHp` 决定 `maxHp` |
| **WS-06** 炼金 | `ai_alchemy_recipes` 表与 `craft_count`;`recipeHash()` 作为主键 |
| **WS-08** 电路 | `room_events` 记录电路触发审计;Chunk 版本号随布线变化 |
| **WS-11** 派对 | `RoomMetaState.partyMode/partyTimer/scoreA/scoreB`;`START_PARTY` 权限位 |
| **客户端** | 消费 `delta.ts` 的报文格式、`prediction.ts` 的校正语义;必须用同一份 `FIELD_TABLE` |

---

## 9. 验收用例

`tests/WS-07.test.ts` 共 **115 条**断言,分八组。与文档条例对应:

| 组 | 条数 | 覆盖 |
| :--- | ---: | :--- |
| A. DDL / SQLite | 28 | 表数 9、语句数 ≥25、关键列名、`tiles_blob` 定长 1024、三个指定索引、外键与 ON DELETE、**FOREIGN_KEYS 常量与 DDL 逐条对账**、`migrate` 幂等与漂移、1024 字节 blob round-trip、批事务回滚、CRUD 钳制、级联删除、`craft_count` 累加、条目守恒、审计倒序;**注释切分(A07b)**、**DDL 约束解析无静默漏项(A07c)**、**NOT NULL/CHECK/外键强制(A07d)**、**DEFAULT 补齐(A07e)**、**触发器写审计(A07f)**、**事件主键全表取号且不依赖重试(A07g)** |
| B. Schema 字段表 | 9 | 14 字段齐全、无 bit 冲突、`fullMask`、定点往返误差、`stateFlag` 七态、单实体字节数 62/51/51/33、chunkVersions 确定性、深拷贝、版本单调 |
| C. 差量编码 | 14 | 全量可解码、**字段级 diff(只含 x/y)**、**差量 < 全量 1/10**、round-trip、删除段、静止帧 14 字节、浮点抖动吸收、编码确定性、版本/op 校验、截断抛错、超长字符串拒绝、带宽三档、带宽拆项自洽、chunk 版本差量 |
| D. 预测 / 插值 | 11 | 单帧位移 0.225、冻结态、校正三档、SMOOTH 单调无过冲残余 <1%、输入重演不重复消费、**100ms+5% 丢包误差 < 0.05 格**、**抖动不放大 ≤1.15**、缓冲窗口与精确插值、乱序去重与外推上限与传送清历史、信道确定性、渲染延迟语义 |
| E. 反作弊 | 13 | 阈值引用 4.5/2.55、**坐标跳变被拒**、**移速窗口超速被拒**、合法移速不误判、加成钳制、Z 越界、**攻速被拒**、**无凭证产出被拒**、合法产出通过、四种物品边界、违规累计踢出、分数衰减、全合法零违规 |
| F. 生命周期 / 权限 | 35 | 角色分配、密码房、满员、**60 秒休眠(注入时钟)**、有人不休眠、**打盹≠离线(7 条,含 30 分钟超时后仍占席位、超时不计入活跃、四态判定)**、唤醒接续、休眠零 CPU、**30 秒重连快照逐字节一致**、超期降级 GUEST、超期清理、**权限矩阵拒绝越权**、MEMBER/ADMIN 边界、矩阵完整性、越权无副作用、房主保护、OWNER 移交、派对模式、tick 推进与 1Hz 落盘、Registry 回收、bootstrap、快照落库、状态迁移、反作弊转发、多玩家重连、close、心跳、多开拒绝 |
| G. 端到端 | 6 | 8 人 60 帧快照→差量→重建一致、存档重启读回逐字节一致、16 人稳态带宽、**四类作弊全拒**、休眠唤醒状态不变、满房踢人重连计数 |

**关键断言(与任务书逐条对应)**

1. 表数 = 9,关键列名逐条存在(A02/A04)。
2. chunk blob 1024 字节 round-trip(A12)。
3. 差量只含变化字段:改一格坐标只出 `x`/`y` 两个 bit(C02)。
4. 差量字节 < 全量 1/10(C03)。
5. 16 人帧字节上界:696B,13.59 kB/s(C12)。
6. 插值收敛:100ms + 5% 丢包下最大误差 < 0.05 格(D06)。
7. 预测校正阈值 0.05 / 1.5(D03)。
8. 60 秒休眠触发(F04)。
9. 重连快照一致(F08/F25)。
10. 权限矩阵拒绝越权(F11/F12)。
11. 移速/攻速作弊被拒(E03/E07)。
12. 物品栏守恒(E08–E10)。
13. 打盹不触发休眠(F05b)。
14. 打盹 30 分钟超时后成员仍在 `members`、仍 `connected`、仍占席位(F05e)。
15. 超时成员不计入 `activePlayerCount`,但计入 `seatCount`(F05f)。
16. 四态在场判定(ACTIVE / AFK / AFK_EXPIRED / OFFLINE)完整(F05g)。

---

/* ═══════════════════════════════════════════════════════════════════════════
 * task-71 追加:CR-27 守卫 + 裁决 2/3 的 8 字段单向投影
 *
 * 追加到 `docs/WS-07-net-persist.md` 的 §10「未决」**之前**
 * (未决是「还开放的东西」;本任务是**已关闭**的东西,不属于未决)。
 * ⇒ 插在 §9「验收用例」之后、§10 之前,作为新的 §9.1。
 * ═══════════════════════════════════════════════════════════════════════════ */

## 9.1 task-71:反作弊限值守卫(CR-27)与 8 字段单向投影

### 9.1.1 CR-27:限值未校验 ⇒ 检查**根本没执行**

`AntiCheatRoom` 的构造参数此前**原样赋值**。任何非对象 / 缺字段 / 非有限值都会
让检查**静默失效** —— 不是「限值被调松」,是「根本没有判据」:

```
maxMoveCatchupTicks = undefined
  ⇒ claimedTick = Math.min(intent.tick, lastMoveTick + undefined, lastTick + undefined)
                = NaN
  ⇒ dtTicks   = Math.max(0, NaN) = NaN
  ⇒ allowed   = 0.36 * NaN = NaN
  ⇒ dist > NaN + 1e-9   **恒 false** ⇒ 全部放行
```

**实测范围比最初登记的更大**:最初只举了 `maxMoveCatchupTicks` 一个字段,
实测**八个字段全部** fail-open(逐个注入 `NaN` / `undefined` / `-1` 验证),
且 `'not-an-object'` / `42` / `{}` / `{speedWindowTicks:20}` 四类输入同样放行。

**修法**:新增 `mergeLimits(limits: unknown): { limits, issues }`,逐字段校验
(`typeof === 'number' && Number.isFinite(v) && v >= 0`,`0` 合法),
非法则**回退该字段的默认值**并记一条诊断。整体非对象 / null / 数组 ⇒ 全部回退。

**为什么是 fail-closed 而不是 fail-fast**(这是本次的**取舍**,不是默认):

| 方案 | 好处 | 代价 |
| :--- | :--- | :--- |
| fail-fast(抛错) | 配置错误立刻暴露 | **某一帧崩房间** ⇒ 崩掉的房间**一条检查也不做** |
| fail-closed(兜默认)+ 诊断 | 房间始终在检查 | 错误被"吞"成默认行为 |

⇒ 选后者,**但**必须解决"被吞"的问题:故加 `limitsIssues` 只读数组 +
`console.error` 打到 **stderr**(不是 20Hz 日志,免得被淹)。
⇒ 定性:**契约缺守卫,不是当前可利用缺陷** —— 生产唯一构造点
`room.ts:508 new AntiCheatRoom()` **不传参**,故 CR-27 在 HEAD 上不可触发。
与 `mobHitDamage` 属同一族(缺守卫的契约缺陷)。

### 9.1.2 裁决 2 + 3:8 个交集字段的**单向**投影

契约依据 `docs/US2-GATEWAY-CONTRACT.md` §2.3 / §3.1 / §4 / §9。

| # | 字段 | 权威 | 投影规则 |
| :--- | :--- | :--- | :--- |
| 1 | `level` | `progresses` | 夹 `[1, MAX_LEVEL]` 后直传 |
| 2 | `hp` | `vitals` | 直传(**不夹**) |
| 3 | `maxHp` | `vitals`(派生值) | 先 `syncMaxHp` 再直传 |
| 4/5/6 | `x`/`y`/`z` | `physics.bodies` | 直传 |
| 7 | `weaponId` | 装备权威 | 直传(`undefined` ⇒ 不投) |
| 8 | `inventory` | `users.inventory_json`(明细) | **只投总量**,走「变更时」路径 |

**为什么 `hp`/`maxHp` 不在这里夹**:钳制的**唯一**选址是 `vitals.ts`
(`syncMaxHp` / `revive`)。投影这里再夹一次 = **第二份实现**,
两处口径一旦不同就会互相顶着(那一族就是 W1)。⇒ 投影只做搬运。

**为什么 `level` 夹**:它的消费者 `carryCapacityOf` 直接 `8 + (lv-1)` 而**不钳**,
`progression.statsAtLevel` 的口径是 `8 + (L-1)` 且 `L` 已钳
⇒ 投影越界会让两处口径分歧。

**读口抽象(`SimReadView`)的两个用途**(契约 §3.1):

1. 投影变成**纯函数** ⇒ 可用假读口单测(不必起世界)
2. **让「投影读了哪些字段」显式化** —— 将来有人写
   `room.state.players[].hp` 回抄,会因为假读口**不提供该字段**而**结构上写不出来**

**为什么第 8 项只投总量、且必须**重算**而非累加**:

```
累加:total += delta   ⇒ 漏一帧 ⇒ **永久**偏差(且越跑越偏)
重算:total = f(明细)  ⇒ 每帧只依赖当时的明细 ⇒ 自愈
```
⇒ `projectInventoryTotal()` 是纯函数(逐项 `Number.isFinite` 挡掉坏项,
非数组 ⇒ `0` 而非 `NaN`)。频率(变更时)与这一点**无关** ——
低频 + 累加式照样漂,而且更晚发现。

### 9.1.3 三个契约/实现不一致(登记,不静默改建)

| # | 契约 §3.1 写的 | 实现真相 | 取法 |
| :--- | :--- | :--- | :--- |
| 1 | `weaponOf(): string \| undefined` | `PlayerState.weaponId` 是 **U16 数字**(FIELD_TABLE) | 取 `number` |
| 2 | 第 8 字段投影到 `inventory` | `PlayerState` **没有** `inventory` 字段(14 个字段,无一为 inventory) | 总量单列路径 |
| 3 | `inventoryTotalOf(): {used,cap}` | 已有 `authoritativeItemTotal()` + `carryCapacityOf()` | 复用,不另起 |

⚠️ 第 1 条若照契约返回 `string`,投影会把字符串写进 **U16 字段** ⇒
编码器要么抛、要么写出垃圾。故**取实现**,契约文字应改。

### 9.1.4 新增断言(WS-07,13 条)

| 断言 | 钉住什么 |
| :--- | :--- |
| `CR27-1` | 坏 limits(12 类输入)× 三条路径(move/attack/inventory)**无一放行、无一抛错** |
| `CR27-2` | 合法 limits **不被误伤**(自定义阈值必须保留并生效) |
| `CR27-3` | 回退**可观测**(诊断条数矩阵 + 真的打到 stderr + 点名字段与回退值) |
| `CR27-4` | 未修版本确实 fail-open(手算裸路径,证明成因可复现) |
| `PROJ-1` | 正向:改 SSOT ⇒ 7 个字段跟上 |
| `PROJ-2` | ★★ **反向注入**:改 state、不驱动 SSOT ⇒ 下一帧被覆盖 |
| `PROJ-3` | 读口 `null` ⇒ **不投影**(不写成 0) |
| `PROJ-4` | `level` 夹上界,`hp`/`maxHp` **不夹** |
| `PROJ-5` | 总量是**纯重算**(重复算恒等;坏项不污染) |
| `PROJ-6` | 生产装配:`assemble()` + `rt.step()` 真的接了 8 字段 |
| `PROJ-7` | 两玩家各自正确(反例:实例级共享常量) |
| `PROJ-8` | 降级 ⇒ `hp <= maxHp` 不变量成立 |
| `PROJ-9` | 第 8 项走「变更时」且不误写 |
| `PROJ-10` | 世界源侧:采不到必须 `null`,不得零值(与 PROJ-3 合成完整链路) |

### 9.1.5 注入证明(11 条,全部有牙)

判据不是「套件挂了」,而是「**指定的那条**挂了」——否则那条断言仍是装饰。

| 注入 | 期望变红 | 结果 |
| :--- | :--- | :--- |
| `vitalsOf` 的 null 被当 0 写 | `PROJ-3` | ✓ |
| 取消 level 上界夹取 | `PROJ-4` | ✓ |
| 总量改成非纯重算 | `PROJ-5` | ✓ |
| 撤掉 `step()` 里的投影调用 | `PROJ-6` | ✓ 207/211 |
| `weaponOf` 改成常量 | `PROJ-1` | ✓ |
| 去掉 NaN 判定 | `CR27-1` | ✓ |
| 去掉 `v < 0` 判定 | `CR27-1` | ✓ |
| 静默回退(不记 issues) | `CR27-3` | ✓ |
| 整体非对象不兜底 | `CR27-1` | ✓ |
| 世界源丢弃自定义等级 | `PROJ-6` | ✓ |
| 世界源把「无记录」当 0 血 | `PROJ-10` | ✓(补 PROJ-10 **之前**为**没牙**) |

### 9.1.6 方法论(两条本次踩到的)

**① 注入物落在哪条路径,就得在哪条路径上观测。**
我第一版 CR-27 探针只测「瞬移放行」(move 路径)。于是
`baseAttackIntervalS = -1`(会让最小攻击间隔变成 `-20` 帧 ⇒ 同帧无限连发)
**测不出来**。⇒ 同一个缺陷本体,观测器选错路径 = 测的是别的东西。

**② 「不抛错」与「不放行」是两个判据,都要。**
去掉原始值守卫后,`key in 'str'` 会抛 `TypeError` ⇒ 我第一版探针只数
fail-open,**漏掉了它**。而抛错不是全放行 —— 但契约要的是 fail-**closed**:
崩掉的房间**一条检查也不做**,与放行同害。

### 9.1.7 为什么 `PROJ-10` 是被注入**逼**出来的

`PROJ-3` 断言的是**投影侧**:拿到 `null` 时不许写 0。
但若**世界源侧**自己不返回 `null` 而返回 `{hp:0,maxHp:0}`,
投影侧永远看不到 `null` ⇒ `PROJ-3` **恒绿**,而线上表现为
「世界不认识这个玩家 ⇒ 他被显示成 0 血」。
⇒ 注入 J11 **全程绿灯**才暴露这半个缺口 —— **两半缺一不可**。
⚠️ 判据必须 `eq(x, null)` 而非 `ok(!x)`:`{hp:0}` 是**真值**,
`ok(!x)` 这种写法辨不出这两种情况。

### 9.1.8 `_` 前缀过滤是**逐点**的,不是全局口径(自我更正)

Lead 要求随本任务提交 `_` 前缀自查。我第一版拿
`tests/_xaudit_probe.test.ts` 注入后**实测到「套件数 23 → 24」**,
却仍然写下「检测器真的会跳过」——**实测与结论相反,而我按结论写了**。
修正如下。

**逐点清点**(全仓 `startsWith('_')` / `^_` 过滤):

| 位置 | 作用 | 过滤 `_`? |
| :--- | :--- | :--- |
| `verify.ts:1876` | 「信任边界」scanDir(根路径使用统计) | **是** |
| `verify.ts:2792` | **套件计数** `walk(testsDir, ['.test.ts'])` | **否** |
| `assertion-audit.ts:1800` | `listTestFiles()`(断言审计的入口) | **是** |
| `judgement_audit.ts:1650` | 判据形态扫描(任一路径段以 `_` 开头) | **是** |
| `assertion-audit.ts:2209` | 目录递归 | **是** |
| `clean-temp.ts:43` / `verify.ts:3228` | 临时残留回收 | 按**文件名形态** |

⇒ 两种口径**不等价**,且**方向相反**:

```
真把套件命名成 _foo.test.ts
  · 套件计数**看得见**它      ⇒ 用例总数 +N(不静默)
  · assertion-audit **跳过**它 ⇒ 它的断言**不被审计**(静默)
```

⇒ 风险方向不是「真测试被漏数」,而是「**它的断言不被审计**」。
⇒ **当前状态**:`tests/` 下 23 个 `.test.ts`,带 `_` 前缀 **0** 个;
`server/src` 61 / `client/src` 27 / `shared` 10 / `scripts` 19 个 `.ts`,
带 `_` 前缀同样 **0** 个
⇒ 两种口径**当前结果相同**,但那是**当前状态,不是结构保证**。
⇒ 本节的举证方式是**注入**(把差异逼出来),而不是「读了代码觉得没问题」。

⚠️ 与 §9.1.6 ② 同族:**同一次里我又犯了一遍**
——「观测到了与预期相反的数,却按预期写结论」。
⇒ 记录在案,因为它正是本仓陷阱 83 的另一种形态:
不是「从改动后的基线量」,而是「**量出了反例却不用它**」。

### 9.1.9 `inventoryTotalOf`:删声明,而不是补实现

契约 §3.1 列了 `inventoryTotalOf(): {used, cap} | null`。我照它加了声明,
**但实测它是三无**:

```
grep 全仓(排除测试里的假实现):
  room.ts:504   WorldSaveHost.inventoryTotalOf?   ← 声明(我加的)
  room.ts:541   SimReadView.inventoryTotalOf      ← 声明(我加的)
  room.ts:1490  simReadView() 里的转发             ← 唯一"使用",但它自己也没人调
  WorldSim                                      ← **零实现**
  room.step() / applyInventory                  ← **零消费者**
```

⇒ 判据(本仓那条):一段代码是不是**载荷**,看**有没有断言引用它的效果**
⇒ 这里没有消费者、没有实现、没有断言 ⇒ **三无 = 装饰**。
而它偏偏让 `SimReadView` **看起来**比实际接线更完整 ——
那正是「把缺陷**登记**掉」的形态:接口声明了端口,而线上没有这条线。

**为什么不补实现,而是删声明**:第 8 项的**真实通路**已经是
`projectInventoryTotalFor` → `host.inventoryDetailOf` → `projectInventoryTotal`
(即「明细 → 重算」)。而 `inventoryTotalOf` 给的是**总量** ——
W5 的裁定恰恰是「**不要**把总量当输入,要从明细重算」。
⇒ 保留它会**鼓励**将来有人写「读总量再赋给 state」,那正是 W5 要挡的累加式/双源形态。
⇒ 所以正确动作是**删掉它**,而不是给它补一个实现。
⇒ 判据不是「哪个更省事」,而是**「哪个形态本该存在」**。

⚠️ 这是第一次在「补实现」与「删接口成员」之间选**删**。删掉之后
`SimReadView` 只剩**真接线**的四个读口 ⇒ 它的形状与线上一致。

### 9.1.10 可选读口**不是**编译期保证 ⇒ 必须靠运行时断言钉住

`WorldSaveHost` 的读口**全是 `?` 可选**(老世界源兼容)。于是:

```
若 WorldSim **删掉**某个读口
  ⇒ **不是编译错误**(可选成员缺席合法)
  ⇒ index.ts:98 那句「若 WorldSim 少了 saveToHost / attackMobAuthorized /
     levelOf,本文件编译期就报错」**不覆盖**这些可选读口
  ⇒ 故「接上了」只能靠**运行时断言**钉住,不能靠类型
```

⇒ `PROJ-6` 就是那道运行时钉子。**但我第一版只列了 6 个读口**,
理由很蠢:「我加的时候记得加了 6 个」——**凭记忆列清单,而不是从接口定义里枚举**。
⇒ 漏掉的两个同样可选 ⇒ 漏掉即等于**允许静默降级**。

⇒ 修正为从接口定义里**枚举** —— 当时的清单是 **8 个**;
  随后 `inventoryTotalOf` 经核查判定为**装饰**(三无,见 §9.1.9)予以删除
  ⇒ **最终为 7 个**(`levelOf` / `vitalsOf` / `poseOf` / `weaponOf` /
  `inventoryDetailOf` / `maxHpForLevel` / `syncMaxHp`)。
并加 `K11` 注入(把 `poseOf` 改名)
验证它真的有牙:**`PROJ-6` 变红,210/212** ✓。

> ⚠️ **订正记录(Lead,2026-11-13)**:本节原写作「枚举 8 个」而未反映随后
> 的删除,与代码(`READ_PORTS` 实有 **7** 项)不符。**已提交物里的事实错误**
> 与代码里的错误同样会传播 —— 而文档的读者**没有编译器**替他发现。
> ⇒ 凡「N 个」这类计数出现在文档里,都应在写完该节时**回查一次代码**。
>
> ★ 顺带把四个**量纲不同**的数在这里对齐(混用必然假阳性):
> ```
> 契约 §2.3 的 8  = **投影字段**数(level/hp/maxHp/x/y/z/weaponId/inventory)
> `SimReadView` 4  = **逐帧读口**数(levelOf/vitalsOf/poseOf/weaponOf)
> `READ_PORTS` 7  = **运行时存在性断言**覆盖的读口数(含 3 个非投影读口)
> `WorldSaveHost` 9 = 可选成员总数(**含** addPlayer/removePlayer/advance 等写/驱动口)
> ```

### 9.1.11 又一次「量出了反例却不用它」(与 §9.1.8 同族)

重跑有牙验证时,我在输出里**明明看到**注入后套件从 `212/212` 掉到 `210/212`,
却仍然打印出「**没牙 0/11**」并准备照此上报。

**原因**:失败明细(`✗ ...`)走 **stderr**,而「`N/M 通过`」走 **stdout**。
我的 harness 只取 `stdout` ⇒ 计数对、`fails` 数组空 ⇒ 判据 `fails.some(...)` 恒 false
⇒ **数出了反例,却用一个错的口径把它读成"没牙"**。

修:把 `stderr` 一并捕获 ⇒ 11/11 全部有牙。

⚠️ 这与 §9.1.8 是**同一个形态**:观测到的数与结论相反,而我没有让结论服从数。
区别只在于:**§9.1.8 是选择性忽略,本次是口径错**。
⇒ 两次都发生在**同一次任务内**,故合并记为一条:
**「反例必须能推翻结论,否则它不是反例,只是噪声」** ——
判据是**结论文本是否随观测改变**,不是「我有没有跑观测」。

## 10. 未决

> **⚠️ 反作弊两条安全缺陷(2026-11-11 复核确认)见本节末尾的表格 U1 / U2。**
> 它们已登记进 `verify.ts` 的「信任边界」门禁,不再依赖人工记忆。
> U1 是**真缺陷且已修**;U2 拆成两半 —— **U2-a 是已声明的设计取舍(保留并钉住)**,
> **U2-b 是复核中新发现的真缺陷(已修)**;另有 `MAX_SPEED_BONUS_MUL` 引用标错已更正。

| # | 问题 | 现状 | 建议 | 需要谁裁决 |
| :--- | :--- | :--- | :--- | :--- |
| ~~U1~~ | ~~物品栏反作弊判据取自客户端输入~~ | **已解决(CR-14)**:三字段全改由服务端派生(`grantedSourcesFor` / `authoritativeItemTotal` / `carryCapacityOf`),网络层只接受 `ops`。行为级验收:凭空产出→`ITEM_FROM_NOTHING`、超容量→`ITEM_OVERFLOW`、超量扣减→`ITEM_NEGATIVE`(该分支**已可达**)、合法操作放行、凭证不跨 tick。装配层回归 4 用例 / 14 断言 | — | 已关闭 |
| U2-a | **移速/攻速上限随客户端声明等比放大**(取舍) | `anticheat.ts` 的 `maxDisplacementPerTick` / 窗口 `cap` 用 `intent.speedMul`、`checkAttack` 用 `claimedAttackSpeedBonus`,**都来自客户端**。可稳定维持 = 基线 × 声明 × 1.25 ⇒ 声明 `2.55` 时 **14.34 格/秒(≈ 基线的 3.19 倍)**(基线 4.5),并**绕过装备前置**;攻速声明 `1.0` 即拿满 2×。**有界**(钳在上限内),单帧瞬移不受影响 | **判定为「已声明的设计取舍」,本版不做服务端核算**。核算所需的装备数据在仓库里**不存在** —— `PlayerState` 只有 `weaponId`、无装备槽,`room.ts` 无穿戴状态,`statsAtLevel` 不含速度字段。走核算需新增装备槽 + 服务端速度模型 + 穿戴追踪,属跨 WS 结构性改动。**口径已澄清**(§7):服务端只**钳位**、不自证;`anticheat.ts` 里「服务端会与服务端自己的账比对」已改为与 §7 一致。取舍本身由 WR-14 U2-a 用例**钉住**,将来改口径会变红 | 保留(Lead 已裁决) |
| ~~U2-b~~ | ~~**非数字声明让钳位产生 `NaN`,三道检查同时失效**~~ | **已解决(WR-14,2026-11-12)**:`Math.max(0, {})` = `NaN` ⇒ `dist > NaN` / `since < NaN` **恒 false** ⇒ **瞬移 / 窗口均速 / 攻速三道检查同时静默放行** —— 单帧跳 200 格被**直接放行**。经 `{"speedMul":{}}` 这类 JSON 即可到达网络层(TS 标注不产生运行时校验)。**比 U2-a 严重**:与「上限多大」无关,与 U1 同类(判据本身被污染) | 已加 `sanitizeMul`:非数字 / `NaN` / `-Infinity` 兜底为「未声明」(`+Infinity` 本就正确钳到上限,不动)。行为级验收 5 用例:单帧瞬移、窗口均速、攻速、**真实入口 `applyMove`/`applyAttack`**、注释与文档口径一致 —— 修复前 139/144(5 红,已回退验证) | 已关闭 |
| — | `MAX_SPEED_BONUS_MUL` **引用标错** | 注释与 §5 把「移速 +10%」出处写成 `719/731`,而手册里 **`719` 无移速、`731` 是攻防**,真值是 **`729` 夜影吸血蝙蝠斗篷**(数值 1.10 一直正确) | 注释与文档均已更正为 `729` | 已关闭 |

> 以下 3 项已由 Lead 裁决并落地(2026-11-10),保留记录以便追溯。

1. ~~**「切后台打盹」与「离线」的判定边界**~~ → **已裁决:`AFK_TIMEOUT_MS = 30 分钟`,超时不 disconnect。**
   取值理由:5 分钟太短(泡杯茶回来发现被踢是体验灾难);`AFK_EXP_RATIO=0.3` 本身已是防挂机机制,不必叠加第二重惩罚。
   超时只做两件事:① `afkSinceMs` 保留不重置(人可能还在);② 退出经验分配与 Boss 个人掉落归属。
   **不 disconnect 的理由**:房间上限只有 4~16 人,若超时释放名额,吃饭回来可能回不来 —— 占着席位比踢掉更友好,且 60 秒无人在线休眠已兜底资源。
   实现:`room.ts` 导出 `AFK_TIMEOUT_MS` + `MemberPresence` 四态;WS-10 算经验分配时必须引用同一常量。断言 F05e / F05f / F05g。

2. ~~**`jitterAmplification` 的度量口径**~~ → **已裁决:保留「两条输出曲线二阶差分之比」,不改。**
   理由:和光滑真值比是错的方向 —— 分段线性插值的二阶差分量纲与真值不同,会得到数值漂亮但**更没用**的指标。而玩家看到的是渲染曲线,渲染抖就是感觉抖。
   保留两条断言互补:① 抖动放大比 ≤ 1.15(实测 1.105);② 相对无损最大位置偏差 < 0.05 格(实测 0.0355,从真值角度校验)。

3. ~~**Colyseus 自动 patch 与自研 delta 双通道并存**~~ → **已裁决:关闭 patch,走自研 delta 单通道。**
   实现:`room.colyseus.ts` 导出 `USE_COLYSEUS_PATCH = false`,并在 `onCreate` 里 `this.patchRate = null`(Colyseus 关闭状态自动同步的官方开关)。
   理由:双通道 = 双倍带宽,且两套 diff 语义在边界情况会互相覆盖。
   装配代码**保留不物理删除**:将来若要 `reconnection` 或 Schema 校验可翻回 `true`。

> 以下 5 项仍待裁决。

1. **`access_mode` 是否要第三档「好友可见」**。当前只有 `PUBLIC` / `PASSWORD`(§7.1 原文两档)。若社交系统需要白名单,需要新增 `FRIENDS` 并重审 `rooms` 表的 CHECK 约束。
   > 补注(CR-12):CHECK 约束现在**真的会被强制**了 —— `MemoryDb` 从 DDL 解析 `CHECK (access_mode IN ('PUBLIC','PASSWORD'))`,
     非法值会抛 `CHECK constraint failed`,与真实 SQLite 一致。因此新增 `FRIENDS` 档位时,
     **必须同时改 `schema.sql` 的 CHECK 与两处类型的联合**,否则写入会被拒。这条从「文档提醒」升级成了「运行时会拦」。
2. **`room_events` 的保留策略**。反作弊流水当前无限增长,只做了 `idx_room_events_room_tick`。建议按 `created_at` 保留 7 天并定期 `DELETE`;分区阈值需 Lead 定。
   > 补注(CR-12):清理策略实现时必须注意 `room_events.id` 是**全表**自增主键,
     且 `writeEvent` 用「全表 maxId + 1」取号(取号重试已暴露为 `eventIdRetryCount()`)。
     若将来 `DELETE` 掉尾部行,maxId 会回退,可能与残留行冲突 —— 届时应改为
     数据库侧 `INTEGER PRIMARY KEY` 自增,而不是应用层取号。
3. **物品栏容量的单一事实源**。`statsAtLevel(L).carrySlots = 8 + (L-1)` 来自 `entities.ts`,但反作弊 `checkInventory` 的 `capacity` 由调用方传入。是否应让反作弊直接从冻结核心读?这会影响 `anticheat.ts` 对 `shared/**` 的依赖面。
4. **`ai_item_instances.recipe_hash` 用 SET NULL 是否丢信息**。配方被清后实例失去出处,无法回溯。备选:保留 `recipe_hash` 字符串快照字段(冗余但防丢)。
5. **差量协议的可靠性层**。当前差量是「不可靠有序」假设(每帧独立、丢了就等下一帧)。若要做「关键事件必达」(如 Boss 阶段切换),需要在 delta 之上再叠一个确认重传队列,是新增模块还是并入 `delta.ts` 待定。
6. **`AFK_EXPIRED` 是否应参与派对/竞技模式的计分**。当前只定义了「退出经验与个人掉落」,但大逃杀持冠、涂色计分等玩法里挂机超时者是否仍占一个「计分实体」未定;建议下一轮与 WS-11 一起敲定。
7. **[BLOCKING-候选] 物品栏反作弊的三条判据取自客户端输入**。
   `room.colyseus.ts:174-188` 的 `onMessage('inventory')` 把
   `allowedSources` / `capacity` / `beforeTotal` **三个都取自媒体报文**,传进 `checkInventory`:
   - `allowedSources` 客户端自带 ⇒ `FROM_NOTHING`(凭空产出)**可绕过**;
   - `capacity` 客户端自带 ⇒ `OVERFLOW`(容量溢出)**可绕过**;
   - `beforeTotal = Σ max(0, -delta)` ⇒ 恒有 `after = before + net >= 0` ⇒
     `NEGATIVE` 分支**不可达**(@@重写注:原文此处含实验证据,已移除@@)。
   实质只剩 `BURST`(`MAX_ITEM_DELTA_PER_TICK=64` ⇒ 仅受单帧上限约束,**且无窗口兜底**)与 `FRACTIONAL`。

   铁证是 `:179-180`:`const before = this.runtime.playerState(...); void before;`
   —— **`void` 是刻意抑制未使用警告的写法**,即「权威状态已查到、显式丢弃」,
   属「本打算用、没接上」的痕迹,**不是注释过度承诺**。

   文档口径两处互证支持「这是真缺陷」:`EXTENDING.md:453`「按总量守恒判定」+
   本文件 §7「只校验物品总量守恒」。修法需服务端持有**产出凭证账**与**权威物品总量**
   (`repo.ts:631 totalItemsOf` 已有),属新数据结构 ⇒ **需 CR**。
   ≥ 由 `verify.ts` 的「信任边界」门禁守着(3 处已登记)。
8. **[真缺陷] 移速/攻速上限随客户端声明等比放大**。
   `anticheat.ts:209/251` 的 `intent.speedMul` 与 `:292` 的 `claimedAttackSpeedBonus`
   **都来自客户端**。可稳定维持速度 = 基线 × 声明值 × 1.25 ⇒
   声明 2.55 时 **约 3 倍(约 3 倍 格/秒,基线 4.5)**,且**绕过装备前置**。

   ⚠️ 本条**与第 7 条强度不同**:本文件 §7 已声明
   「客户端自称超高移速/攻速加成 → **一律钳到上限,不自证**」,
   所以「钳到上限」是**已声明设计**(可争),真正的问题是
   **`anticheat.ts:146` 的注释写「服务端会与服务端自己的账比对」—— 与 §7 自相矛盾**。
   二者必须改一个。另:`MAX_SPEED_BONUS_MUL=2.55` 的注释把
   「移速 +10%」的出处写成 `719/731`,而手册里 `719` 无移速、`731` 是攻防,
   真正的是 **`729`** —— 数值 1.10 对得上,**引用标错**。

> **已解决(CR-12,2026-11-11)**:原先隐性存在的两项风险已消除,不再列为未决 ——
> * `driver.sqlite.ts` 的 169 行 SQL 翻译逻辑**从未被执行**过;
>   现由 `node:sqlite`(Node 内置、零依赖)驱动,`verify.ts` 的「真实 SQL 驱动」门禁覆盖
>   DDL/CRUD/触发器/跨房间事件/BLOB/事务/白名单。
> * `MemoryDb`(测试替身)与真实 SQLite 有 **7 项语义分歧**(外键/NOT NULL/CHECK/DEFAULT/触发器);
>   现已从 DDL 解析并强制,10 项对照全部一致,由「双后端语义一致」门禁守着。
>   详见 `CHANGE_REQUESTS.md` CR-12。