# 战斗、成长与 v1 手机操作

对照 [WS-04-mob-ai.md](WS-04-mob-ai.md)、[WS-05-boss-raid.md](WS-05-boss-raid.md)、[WS-10-combat-progress.md](WS-10-combat-progress.md) 及 [DESIGN-R2-REGIONAL-CONTENT-MATRIX.md](DESIGN-R2-REGIONAL-CONTENT-MATRIX.md)。下列战斗按真实伤害、胜负、个人收益、落地、拾取五个事实逐一核查。撤退独立于结算。末尾 UX 卡只跟踪 v1，不把首镐当作 R2 首斧。

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[CMB-01](R2-STEPS-COMBAT.md#r2-cmb-01) · [CMB-02](R2-STEPS-COMBAT.md#r2-cmb-02) · [CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) · [CMB-04](R2-STEPS-COMBAT.md#r2-cmb-04) · [UX-00](R2-STEPS-COMBAT.md#r2-ux-00) · [UX-01](R2-STEPS-COMBAT.md#r2-ux-01) · [UX-02](R2-STEPS-COMBAT.md#r2-ux-02) · [UX-04](R2-STEPS-COMBAT.md#r2-ux-04)

## R2-CMB-01

> **普通拾取与丢弃子项已独审：战斗代理**｜丢弃先核精确正整数编号、件数及有效本人落点，再扣包；有效堆和奇物原样。在现有两格权限内取最近真实落点，背包明确拒绝时恢复原点的物品件数。普通入口源码修正；不代表溪湾或河原正式装配，也不保证跨重启原子性。
>
> **准确取堆候选暂缓**｜旧生态断言仍要求原来的替代行为；未改/运行测试，不作为已合交件。

**接通溪湾野猪和河原河蟹的真实遭遇** · [认领与原范围](R2-TASK-BOARD.md#r2-cmb-01) · [总索引](R2-EXECUTION.md)

**先读**　[mobs.ts](../shared/constants/mobs.ts) · [r2_orchard_bank_encounter.ts](../server/src/sim/r2_orchard_bank_encounter.ts) · [world_sim.ts](../server/src/sim/world_sim.ts) · [attack.ts](../server/src/net/actions/attack.ts) · [progression.ts](../server/src/combat/progression.ts)

**前置与停点**　先取候选和 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 的人物写权。河蟹练习场只能对照预警、行动和退场，不能把练习身体或掉落接入普通包。

1. 给溪湾 mob_boar、河原 mob_crab_river 各填真实出生条件、碰撞、受击者和可走的撤退脚点。标明冲锋与钳击各自预警、实际命中时刻，先保留不打也可走的路。
2. 沿原生攻击、生命、胜场及 XP 追到当前角色，绑定本轮敌人和唯一胜场。再追地面批真实产生、可见、本人实际拾取到普通包，不能用其中一个结果推定其余步骤完成。
3. 两场分别核交战中撤走、胜后未拾、拾取确认丢失和重登。安全移动不能同步等待查奖，恢复只补查未确认的结算。

- **正例**　每个遭遇各有一次本人实际受伤记录。一次有效胜场只结一次经验，打完不拾时包不变，实拾后才增加。
- **反例**　看见预警就走、旁观者、重复死亡事件或重放拾取均不重复获益。数据库不可读也能沿真实退路离开。
- **交件**　交野猪、河蟹两张战斗到入包的事件表和各自退路，单列实战及隔离证据。

## R2-CMB-02

> **装备阻塞：战斗代理**｜普攻反馈 #155 已合。最后一件在放置、存箱和丢弃等路径没有同一提交口；未开装备、旋风斩或同档冷却。｜2026-12-18 12:31（UTC+8）｜同步主干 `f7435de`。

**接通木剑装备与旋风斩冷却** · [认领与原范围](R2-TASK-BOARD.md#r2-cmb-02) · [总索引](R2-EXECUTION.md)

**先读**　[items.ts](../shared/constants/items.ts) · [weapons.ts](../server/src/combat/weapons.ts) · [attack.ts](../server/src/net/actions/attack.ts) · [repo.ts](../server/src/db/repo.ts)

**前置与停点**　由 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 提供实际装备和冷却的归属。先找木剑的合法来源，若没有从普通包到装备槽的调用者，停在此处，不用私有学习记录替代。

1. 对照 #711 与 q_whirl，查实际持有数量、当前装备槽、体况和本次输入。按原武器表取范围和冷却，不在客户端再写一套数值。
2. 在服务端技能执行点再次核本人有效装备，按原生战斗时钟判可施放，记录结算和冷却依据。卸装、转移、消耗或换房时旧引用失效。
3. 追同档保存、重入与跨房恢复，说明冷却起算和剩余时间如何转换。迟到请求和旧访次不能生成第二份命中或复制装备。

- **正例**　装备木剑的本人成功施放后，冷却内重按、换区再按都不会第二次命中。冷却到期且仍装备才恢复。
- **反例**　仅学过、只放包内、已卸下、物品失去或客户端自报武器都拒绝，不能凭重新佩戴重置冷却。
- **交件**　交持有到装备再到技能的调用链、失效分支和换房前后同档冷却对照。

## R2-CMB-03

> **热路径复核中：战斗代理（sol_combat）**｜已定位空闲帧仍求活动工单，以及活跃帧重复取样；正核对当场换线、撤权及真实开闸，不用缓存正授权代替重核。

**从河狸快帧移除空转数据库访问** · [认领与原范围](R2-TASK-BOARD.md#r2-cmb-03) · [总索引](R2-EXECUTION.md)

**先读**　[r2_creek_beaver_shore.ts](../server/src/sim/r2_creek_beaver_shore.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [r2_creek_bay_chapter.ts](../server/src/quests/r2_creek_bay_chapter.ts) · [R2-CREEK-D3-SPILLWAY-WINDOW.md](R2-CREEK-D3-SPILLWAY-WINDOW.md)

**前置与停点**　等 [R2-QUE-07](R2-STEPS-STORY.md#r2-que-07) 提供按本人有界查询与立即失效语义。可先列热路径和状态变更，性能数值留给获准测量，不放宽 [R2-ENV-00](R2-STEPS-STORY.md#r2-env-00)。

1. 从低地 step 追 afterMobTick、active、room、branchBody 及 installedBranchFrame，分清无工单、等待搬运、到 TAKE、抵 TURN 和历史展示。列每条路径直接与间接的读写，包含通过 ownsRoute 调 readOwn 的调用。
2. 装配或恢复时对账活动工单，在提交、释放、完成与失效时同步活动标记。无任务的河狸快帧应在查库前退出。活动只查原批和当前资格，不能用缓存的肯定授权替代提交时重核。
3. 在实际不同帧到达 TAKE 与 TURN 后核同一成体、原工单板绳和同一水务版本，原批只消耗一次。异常隔离到该工单，待核记录可恢复，不阻塞世界步进与玩家退路。

- **正例**　获准后分档案大小记录每帧语句数、扫描行数和耗时。空闲河狸路径零读写，活跃不随全档历史增长，同一搬运只完成一次。
- **反例**　改选、撤权、查库异常、旧窗口、同帧跳站均不能开闸。历史已用料不重扣，失败不拖停全房。
- **交件**　交改前改后调用图、各状态的数据库操作预算和撤权反例。未实测时性能项保持未验。

## R2-CMB-04

> **执行中：战斗代理（sol_combat）**｜静核同遭遇的真施放和判伤域，找真实预警或受击反馈的独立接入点，不提前公布下一招。｜2026-12-18 13:29（UTC+8）｜基线 `e327dcd`。

> **普通换线站位子项：战斗代理交件，已静审**｜换连接只清本地旧 Boss 立牌与目标项，当前真站位重新下发。没有新增服务端空包或倒计时，不是完整首战预警。

> **普通祭坛提示子项：战斗代理交件，已静审**｜触屏点击 #734 的当下意图必须与本连接上已画的同坛献祭卡一致。不改键盘、祭品额度、原战斗权限或阶段。

> **普通 Boss 固定进度窄修：主线代理，已独审**｜本人真实扣到盾或血才上报原血比；零扣不算，不改原半血阈值、贡献份额或击败奖励。不是完整 R2 首战。

> **已交方案、待独审：战斗代理**｜提交第一相真预警与判伤共用接口设计；无实现提交，不算正式战斗启用。｜2026-12-18 10:35（UTC+8）。

> **已独审的设计分册**｜[第一场普通 Boss：果冻国王](R2-FIRST-BOSS-BOBO.md)。本分册写清材料、原生地形和三阶段交互；不替代狐苑选修，不代表竞技场、招式预警或支付正式启用。

**从狐苑可撤退子步扩展到完整选修战** · [认领与原范围](R2-TASK-BOARD.md#r2-cmb-04) · [总索引](R2-EXECUTION.md)

**先读**　[R2-W9-NATIVE-EXIT.md](R2-W9-NATIVE-EXIT.md) · [r2_wind_fox_trial_passage.ts](../server/src/sim/r2_wind_fox_trial_passage.ts) · [r2_windpass_fox_counter_trial.ts](../server/src/sim/r2_windpass_fox_counter_trial.ts) · [r2_windpass_fox_court.ts](../server/src/sim/r2_windpass_fox_court.ts)

**前置与停点**　#128 已有原生退战与同票返回。先补独立战斗阶段，再接同人收益，最后等可信正式宿主。前一阶段的合入不能勾整项。

1. 按同一真实尝试串起首相、转相、分身判读、有效打击和最终胜负。把提示、反击窗口、有效命中、实际击倒分开，旧尝试不再受理。
2. 每相都保留碰撞后 x < 62 干道退战、W9 (55,42) 干门和原 W8 (54,42) 访问实例。核 checkGate、prepareReturn、cross 不读取 W9 展示或奖账，倒地依原恢复点走。
3. 只由权威胜场给本人生成唯一领取依据。奖励未知时走独立恢复，不在移动链上同步查库。正式接入后再按区核各自机制，普通章节永远有绕行。

- **正例**　同一人完整获胜只记一次结算。另一轮半途退场仍能持原票回原身体和原物料，失败可再依法挑战。
- **反例**　第二相预警、反击一次、退场、替票或换域都不能算胜利。查奖失败不可困住玩家，也不能重放攻击。
- **交件**　分交阶段命中、双相退出、胜场领奖、正式宿主四段证据，未接段继续保留阻塞。

## R2-UX-00

**复核手机采集、拆除、拾取的分流** · [认领与原范围](R2-TASK-BOARD.md#r2-ux-00) · [总索引](R2-EXECUTION.md)

**先读**　[PLAY.md](../PLAY.md) · [index.html](../client/index.html) · [main.ts](../client/src/main.ts) · [game_hud.ts](../client/src/ui/game_hud.ts)

**复核边界**　按 #117 复核粗指针触控。保留桌面键位、服务端工具及权限约束。真机表现仍须单独记录。

1. 从 HUD 三个按钮分别追到 onDismantle 和 onAction。核粗指针开关、输入框焦点、联机与本人位置的前置。
2. 比对采集用 firstPickNow 的目标或面前格、拆除取本人朝向格、拾取走原 F 路径。检查提示和实际发送的动作一致。
3. 回查服务端拒绝权限或工具不符时的反馈。把点击、发送、真正完成三个时点分开，核键盘 E/F 没被触控改写。

- **正例**　同一站位分别选择三按钮能区分三条意图，不需要靠改变目标类型切换动作。
- **反例**　可拆物在身前时点采集不自动拆墙，未联机或输入文字时不能触发拆除。发出请求不等于拆除成功。
- **保留证据**　保留三按钮与键盘的动作映射、拒绝路径，后续指路改动对照该表。

## R2-UX-01

**复核首镐导航复用和失效范围** · [认领与原范围](R2-TASK-BOARD.md#r2-ux-01) · [总索引](R2-EXECUTION.md)

**先读**　[first_pick_trail.ts](../client/src/ui/first_pick_trail.ts) · [chunk_store.ts](../client/src/net/chunk_store.ts) · [phone-first-pick-trail.test.ts](../tests/phone-first-pick-trail.test.ts)

**复核边界**　按 #127 区分寻路缓存与连接归属。已有测试只作场景线索，先确认其断言实际覆盖什么，不能从源码推算帧率。

1. 从 traceFirstLeg 找路径依赖的实际读取集，含目标、障碍和未知边界。列角色所在格、NPC 对话候选、目标阶段与 chunks 实例何时切换。
2. 追 terrainRevision 和 sameTrailGround，区分版本相同、版本变但依赖一致、相关地形变化三条分支。空帧不应反复寻路。
3. 对比玩家跨格、目标被采、路障出现、未知边界补块、NPC 位置或任务阶段变化。核断线清缓存，三种操作仍按 [R2-UX-00](R2-STEPS-COMBAT.md#r2-ux-00) 分流。

- **正例**　同一角色未换格且实读地块不变时，无关块到达可复用搜索。相关格改变后指向新可行路线。
- **反例**　只按全图版本重算会浪费空帧，只按终点缓存会漏掉路径阻塞，两者都不符合本项。
- **保留证据**　保留必须重算与允许复用的输入矩阵。连接隔离另见 [R2-UX-02](R2-STEPS-COMBAT.md#r2-ux-02)。

## R2-UX-02

> **首镐找木子项：世界地形代理交件，已静审**｜缺附近地块或已知格没有可达暖松时不猜方向；真已收到地形可走才指路。保当前木料数、其它步骤和原操作。

> **普通首镐前置 UX-03（已独审）**｜交谈站位和当前最近居民选择一致；找不到阿榫的可达站位时，原主线指引继续显示。本项不改对话权限或地形，不新增整项勾选。

**复核首镐只读取当前连接收到的地形** · [认领与原范围](R2-TASK-BOARD.md#r2-ux-02) · [总索引](R2-EXECUTION.md)

**先读**　[session.ts](../client/src/net/session.ts) · [main.ts](../client/src/main.ts) · [first_pick_trail.ts](../client/src/ui/first_pick_trail.ts) · [first-pick-overworld-route.test.ts](../tests/first-pick-overworld-route.test.ts)

**复核边界**　按 #129 追 connectionTerrain。只核首镐寻路及约定的握手回调，渲染、共享块、其他旧消息和无握手换图不在此项。

1. 按旧连接 A、新连接 B 画时间线。追 beginConnectionTerrain、isCurrentOpenSocket 和 ownsConnectionTerrain，标明握手前、欢迎后、关闭后谁可写。
2. 核 B 欢迎后实际收到的块快照归属。共享库仍有 A 的格子时，B 未收部分应为未知。沿 firstPickNow 检查只读该连接的视图。
3. 让 A 的打开、欢迎、拒绝或握手解析失败依次晚于 B，静态追查是否能改 B 的握手状态。另核同键旧块不会覆盖 B 已持有的引用。

- **正例**　B 未拿到路径格时保留未知，B 真正收到后可重新指路。A 的迟到数据不替换 B 的路径依据。
- **反例**　仅 ready 为真、共享地形有旧块、A 延迟欢迎都不能推定 B 已看到这条路。关闭后不能沿旧指引继续采集。
- **保留证据**　保留双连接时序、实读块来源及未覆盖的其他消息范围，避免外推成全局重连修复。

## R2-UX-04

> **普通触屏播种源码已接并独审：世界地形代理**｜在手机合成面板选现有操作，站到同一权威目标格；只由本次连接本人快照和背包准备完成后发原播种请求。未验真机，不开河原正式图。

[认领板](R2-TASK-BOARD.md#r2-ux-04) · [触屏面板](../client/src/ui/touch_actions.ts) · [网页入口](../client/src/main.ts) · [河原地形前置](R2-STEPS-WORLD.md#r2-wld-02)

1. 触屏用独立控件明确发已有播种意图，只读当前脚下和真实选择。键盘和已有码块建造、拆除、采集及拾取维持原路径。
2. 无真实选择、未连或被服务器拒绝均不显示已种；服务端保有原权限及地面、库存验证。
3. 只验普通网页控制的源码；正式河原要另接地块与活房，真机另验。本项先不勾。
