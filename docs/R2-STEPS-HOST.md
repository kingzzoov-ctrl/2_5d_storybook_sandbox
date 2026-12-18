# 可信会话、过界与发布

先对读 [R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)、[DESIGN-R2-WORLD-STATE-CONTRACT.md](DESIGN-R2-WORLD-STATE-CONTRACT.md)、[WS-07-net-persist.md](WS-07-net-persist.md) 和 [WS-13-ws-server.md](WS-13-ws-server.md)。以下用 A 表示同一存档内的操作者，B 表示另一人。访次是一次有效的区域访问，重连不自动增加访次。连接换代和访次变更要分别判定。

| 时刻 | 准许谁输入 | 恢复时查什么 |
| --- | --- | --- |
| 预检与目标占位 | 原访次，切换时冻结相关写入 | 原角色修订、原访次和本次请求 |
| 提交结果未知 | 两边都不能写 | 在可信库重读访次、过门记录及角色写权，不能靠内存人数猜 |
| 已提交、尚未绑新连接 | 无 | 目标访次持久落点及归属，允许本人重新绑定 |
| 绑定完成 | 目标唯一有效连接 | 旧连接迟到操作必须失效，重放只读原结果 |

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[INT-01](R2-STEPS-HOST.md#r2-int-01) · [INT-02](R2-STEPS-HOST.md#r2-int-02) · [INT-03](R2-STEPS-HOST.md#r2-int-03) · [INT-04](R2-STEPS-HOST.md#r2-int-04) · [INT-05](R2-STEPS-HOST.md#r2-int-05) · [REL-00](R2-STEPS-HOST.md#r2-rel-00) · [REL-01](R2-STEPS-HOST.md#r2-rel-01)

## R2-INT-01

**让过门回执对应真实落脚** · [认领与原范围](R2-TASK-BOARD.md#r2-int-01) · [总索引](R2-EXECUTION.md)

**先读**　[r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [r2_dawn_creek_formal_host.ts](../server/src/net/r2_dawn_creek_formal_host.ts) · [R2-PRODUCTION-REGION-CONTRACT.md](R2-PRODUCTION-REGION-CONTRACT.md)

**前置与停点**　先核在途总装候选。把落脚与过界作为一个交付单元。正式开放还要 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02)、[R2-INT-03](R2-STEPS-HOST.md#r2-int-03)，保持 normalEntry 关闭。

1. 从 crossOwn 追到持久访次，再反查 materializeOwn。记录两者之间目标未入房的时间段。核本端实际门格、地图版、未交封件、活角色与目的房可接纳性。
2. 在实际目标模拟中预留本人唯一席位，核刚体最终脚点、层、干地、碰撞及竞争占位。保住原身体，目标在确认前不得对外可操作。写入前重查原访次和目标有效性。
3. 将确切位置、访次推进、原请求和来向写在同一提交边界。查实仍在原区才撤销预留，查实目标才交接并退旧体，查不清保留恢复信息。返程重新走实门。

- **正例**　A 正常去返各增加一个访次，落点等于房间可读实际位置。同请求重放返回同一结果，重启只恢复一次。
- **反例**　目标在检查后被占或滑至邻格不得报到达。提交回包丢失时重查，不能直接删旧体、再开新访或赋予双写权。
- **交件**　给 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 提交两端脚点、访次与原请求对账表，列明预留释放和未知恢复入口。

## R2-INT-02

> **普通终存回执子项已静审：总装代理（sol_integration）交件，世界地形代理（sol_world）复核**｜本次世界终存未确认会如实提示，不把无库或未配置存储报成错。原关房、关库与退出码不变，不自动重试，也不替玩家快照、复原或跨实例写权作承诺。

> **热态小档水位子项已静审：总装代理（sol_integration）交件，主线代理（sol_story）复核**｜仅同一个已提交的原生水场，地形单独变化时逐格确认后保住原水字节。重建撤销旧证明；冷档、超上限大图与公共恢复不计。总装继续核关服回执。

> **普通资产事务子项已静审：总装代理（sol_integration）交件，主线代理（sol_story）复核**｜可确认原生事务状态的自开 SQLite，长短轨共用资产提交；结果未知保脏、暂停资产写入和内存重置。旧运行时兼容、水位覆盖、关服与跨实例独占写权未解决。总装继续核普通存档的旧水位覆盖。

> **普通背包账写入子项：总装代理，已静审**｜原保存实际更新一行才记本人写入，零行是跳过。房级保存不是本人收据，不因此开放空包覆盖或跨房写者。

> **普通数据库打开子项：总装代理，已静审**｜服务自开连接后，包装配置或后续初始化失败都尝试关闭各自真正拥有的本次句柄，始终保留先前错误；不触外部注入连接，不表示补回旧档、回滚已提交迁移或唯一写者。

> **普通入席读档诊断：总装代理交件、经济代理已静审**｜同一已有读取区分规范空、旧格式容错和没读到；新入席日志只带该次本人的摘要，未改变实际背包、唯一写者、空包保存或账号授权。

> **执行中：总装代理**｜普通 V1 空包与未加载状态分离，同时独审居民的单宿主 WS 单席候选。**炼金后台子项：总装代理交件、战斗代理窄独审**｜同一 SQLite 配方库停收、有限等待及封口；普通关服显示在途结果未知，不自动发货。普通单宿主的入席与旧线权限子项已独审；全 WS 关停、跨宿主恢复和 512 水位仍未交。｜2026-12-18 12:31（UTC+8）｜同步主干 `f7435de`。

**收拢角色档案的持久写权** · [认领与原范围](R2-TASK-BOARD.md#r2-int-02) · [总索引](R2-EXECUTION.md)

> **普通小档冷读水位子项待审 · Codex**　复核 #204 发现冷读后的首次地形保存可能清空水位。[8bf1a60](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/8bf1a6003c91a7722cb26e591942aba246cedb0e) 只核原生同房冷读与首次复用，见[保存条件与二次重启场景](WS-07-net-persist.md)。热态复核不覆盖本次候选。[提示 f696528](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/f6965286d88f5cd3714823b3f84b75b6e7460a1c)沿用 #210 的未确认原因，不重试。

**先读**　[repo.ts](../server/src/db/repo.ts) · [room.ts](../server/src/net/room.ts) · [r2_dawn_creek_formal_host.ts](../server/src/net/r2_dawn_creek_formal_host.ts) · [r2_orchard_local_grain.ts](../server/src/sim/r2_orchard_local_grain.ts)

**前置与停点**　先找出所有能保存同一角色的入口。若旧房快照或关停写入仍能绕过保护，维持阻塞，普通包扣发不能启用。

1. 从 savePlayerLedgers、savePlayerEquipmentState、saveVitalsToUsers、重连快照与房间批量保存反查调用者。列出普通包、装备、经验、倒地、限时效果各自的读取、写入、时间依据和空值语义。
2. 由持久库按存档、世代、角色、当前访次、有效写者和预期修订进行比较并交换（CAS）。旧连接回调也须携带原归属。条件更新未命中就停止，不能读取新修订后强行覆盖。
3. 在同一事务验证写者、变更和原动作回执，提交后才刷新当前内存。保留未知扩展字段，区分合法空包、缺行、坏数据。接管前先阻止旧写者再落盘。

- **正例**　A 消耗最后一件，换区后仍为空包，原装备与其他字段按实际变更恢复。两个并发版本只有一个能提交。
- **反例**　让旧房延迟保存、断线旧回调、同名异代角色各写一次，均不得覆盖新档。读取失败不得按新角色发物。
- **交件**　给 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) 和 [R2-CMB-02](R2-STEPS-COMBAT.md#r2-cmb-02) 交写者清单、条件更新与失权路径，附逐字段保存前后差异。

## R2-INT-03

> **普通放置子项已静审：总装代理（sol_integration）交件，主线代理（sol_story）复核**｜已知越界、格有物件或实体时在扣材料前拒绝；成功仍扣一次、原生放一次、只发一次本人主线事实。旧宿主和其他落格失败仍走原补偿，不计作入场、续连或起始包完成。

> **普通同房复归子项：总装代理交件，战斗代理已静审**｜保留真实原离线席；本人完整快照存在且有库时同人同房原行确写一条才重新上线。失败保原宽限，不接跨宿主持久身份。

> **普通网页重连子项：战斗代理交件，世界地形代理静审**｜实际新连接只重置一次移动确认；等到已欢迎才接受本线 ACK，仍须本人的当前完整快照才提供权威脚位。没有改变移动授权或跨房接管。

**收回断线席位并保证首次发放唯一** · [认领与原范围](R2-TASK-BOARD.md#r2-int-03) · [总索引](R2-EXECUTION.md)

**先读**　[r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [r2_dawn_opening_room.ts](../server/src/net/r2_dawn_opening_room.ts) · [schema_starting_inventory.sql](../server/src/db/schema_starting_inventory.sql) · [repo.ts](../server/src/db/repo.ts)

**前置与停点**　与 [R2-INT-01](R2-STEPS-HOST.md#r2-int-01)、[R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 共用交接时序。先找总装手中最新候选，未明确提交归属时冻结写入，不把暂时查不到当成撤销。

1. 按首次入房、同访重连、换连接、跨区已提交未绑、显式撤权、逐房关停列状态表。标出 seatOf、currentSessionOf、bodies、原生 members 和持久活访次何时变更。
2. 旧连接失效先停输入，保存必要脏状态并按具体连接清理。将未绑定身体也纳入按访次回收的范围。同访找回已有角色和合法原位置，不走首次出生分支。
3. 沿 claimStartingInventoryGrant 查到真实入包。只在首次落地确认后以唯一来源记发放。提交不明重查，旧成功不回滚。逐房记录关闭结果，只补做未完成的保存和释放。

- **正例**　在过门提交后、新连接绑定前掉线，重新进入目标访次，身体和起始包各一份。一间房关停失败可重试，另一房不重复结算。
- **反例**　迟到的旧 close 不得踢掉新连接。暂时不可读不销毁脏状态，明确撤权不能复用旧席，重复首登不能再领。
- **交件**　给 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04) 交断线时序表、起始包原单和分房关停重试清单。

## R2-INT-04

**建立可信的手机会话入口** · [认领与原范围](R2-TASK-BOARD.md#r2-int-04) · [总索引](R2-EXECUTION.md)

**先读**　[main.ts](../client/src/main.ts) · [session.ts](../client/src/net/session.ts) · [ws_server.ts](../server/src/net/ws_server.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [WS-12-client-net-wiring.md](WS-12-client-net-wiring.md)

**前置与停点**　[R2-INT-01](R2-STEPS-HOST.md#r2-int-01)、[R2-INT-02](R2-STEPS-HOST.md#r2-int-02)、[R2-INT-03](R2-STEPS-HOST.md#r2-int-03) 均须满足。无受信身份提供方、未获入口批准时，只交私有适配设计，不能借开发服自报身份。

1. 从手机页面追同源连接构造，在受信服务端校验身份、房间成员及撤销状态。将身份映射到唯一角色和当前访次，明确过期、不匹配与重连分支，日志不含凭据。
2. 只对仍有效的连接完成握手并绑定席位。下行限本人可读状态，上行只接受意图，地图、位置、角色与权限取自宿主。HTTPS 页面用同源安全连接。
3. 换连接时撤旧通道、丢弃旧回执和本地待发队列，重新取得当前访次及场景版本再启用输入。保留 v1 启动路径和 R2 缺配置时的关闭行为。

- **正例**　授权 A 换网重连回原访次，只收到自己的未完成步骤及允许的公共状态。
- **反例**　A 提交 B 的角色、过期凭据或旧 socket 的欢迎消息不能切换身份或恢复旧权。缺宿主时不回退到游客。
- **交件**　交从页面到席位的调用链、拒绝原因和撤销时序，给 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) 明确可信视图何时可用。

## R2-INT-05

**用同一手机角色走完常规操作** · [认领与原范围](R2-TASK-BOARD.md#r2-int-05) · [总索引](R2-EXECUTION.md)

**先读**　[DESIGN-R2-CH01-MOBILE-WIREFRAMES.md](DESIGN-R2-CH01-MOBILE-WIREFRAMES.md) · [main.ts](../client/src/main.ts) · [game_hud.ts](../client/src/ui/game_hud.ts) · [r2_dawn_creek_async_controls.ts](../client/src/net/r2_dawn_creek_async_controls.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts)

**前置与停点**　依赖 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04)、[R2-QUE-03](R2-STEPS-STORY.md#r2-que-03)、[R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01)。局部控件只对照输入与回执，不能把作者引用、传送或预装物料带进普通房。

1. 按移动到岗、交谈、采集、打开背包、走到真实工位、提交、查看结果、撤退拆出手机动作表。每步标目标、本人状态来源、触摸控件和离开后的取消点。
2. 从控件沿真实会话到服务端动作，再追到本人回执和同档回读。不可用工位显示原因及合法另一路。请求未决时显示核对中，重复点按复用该动作身份。
3. 切走页面、换目标或掉线时停止旧输入。重入按当前角色和访次恢复位置、物料、任务与可退路线，迟到的回复只能落到原动作。

- **正例**　同一人触屏完成一次真实扣发并原路退回，重登后背包净变化等于服务端原单，另一人看不到本人账。
- **反例**　提交后断网不显示成功或二次扣料。换目标后旧回复不点亮新工位。关闭的木班不能因前端可见而接单。
- **交件**　向 [R2-REL-01](R2-STEPS-HOST.md#r2-rel-01) 交触控动作与权威回执对照、断点续走清单，标明尚未获准的设备验证。

## R2-REL-00

**重建历史合并筛查的证据** · [认领与原范围](R2-TASK-BOARD.md#r2-rel-00) · [总索引](R2-EXECUTION.md)

**先读**　[DELIVERY-BOARD.md](DELIVERY-BOARD.md) · [R2-TASK-BOARD.md](R2-TASK-BOARD.md) · [DESIGN-SYSTEMS-AND-RELEASE.md](DESIGN-SYSTEMS-AND-RELEASE.md)

**复核边界**　只复核任务板所记北京时间 12 月 17 日 #40 至 #116 的静态筛查。后来的修复另列，不把当前代码倒填成当时的结果。

1. 从仓库合并记录逐号取 PR 标题、合入 SHA、时间和文件清单。先核清单是否一号一行，缺材料记待取证，不能按编号区间推定已审。
2. 按实际合入差异标注身份、库存、跨区、存档和默认入口风险。用合入树查看调用点，另列当前主干是否仍可到达。
3. 每处风险对应整改任务号、修复合入点、仍缺的验证。原复审记录无法取得时明确标注重建来源，不冒充原审人。

- **正例**　一条高风险记录可从原合入差异追到整改卡，再到独立的修复差异。
- **反例**　缺一张、重复一张或只给当前源码不能证明历史逐项筛查。无运行记录不得计入设备或发布验收。
- **保留证据**　保留历史 PR 对照及遗漏清单，未清风险交 [R2-REL-01](R2-STEPS-HOST.md#r2-rel-01)，原勾选范围不扩张。

## R2-REL-01

**分版本收集发布与回滚证据** · [认领与原范围](R2-TASK-BOARD.md#r2-rel-01) · [总索引](R2-EXECUTION.md)

**先读**　[DESIGN-SYSTEMS-AND-RELEASE.md](DESIGN-SYSTEMS-AND-RELEASE.md) · [R2-PRODUCTION-INTEGRATION.md](R2-PRODUCTION-INTEGRATION.md) · [DELIVERY-BOARD.md](DELIVERY-BOARD.md)

**前置与停点**　等待整体制作接入完成，取得同版可用入口后开始测试。当前只整理矩阵和缺项，画面与真机证据按 [ART-13](R2-STEPS-ART.md#r2-art-13) 收集。公开入口和部署另行决定。

1. 按发布标准逐项列 SYS-01～30 的触发入口、操作者、预期、失败恢复和证据责任人。锁定同一提交、构建及资源哈希、配置、专用测试档和恢复点，变更后标出受影响结果。
2. 获准后让 A/B 同房，分别在认领前、提交中和确认后断线、换连接、崩溃重启。比对旧会话拒绝、错位处理、原批余额、身体数量和同档恢复。再做弱网、迟到、单人回程与合作贡献分离。
3. 按发布标准在目标 iOS、Android 设备记录机型、浏览器、方向、安全区、帧时及内存。独立验证备份可恢复、回滚后不会用旧档覆盖新写，列出停发和恢复责任人。

- **正例**　同一候选的重启前后可逐项对账，真机从进入到返程可复现，独立验收人能依据证据重做并给结论。
- **反例**　旧会话仍能写、跨版本拼图、仅桌面模拟、未演练恢复或任一关键项无证据，均保留为缺口，不签发布。
- **交件**　交逐项通过、失败、未测和版本变更清单及回滚记录。只给出放行建议，公开与部署另行批准。
