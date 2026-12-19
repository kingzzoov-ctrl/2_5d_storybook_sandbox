# 九区地形、交通与回程

读 [R2-PRODUCTION-REGION-CONTRACT.md](R2-PRODUCTION-REGION-CONTRACT.md) 的具体版本，再对 [r2_production_regions.ts](../server/src/world/r2_production_regions.ts) 和 [r2_region_content_registry.ts](../server/src/world/r2_region_content_registry.ts)。[WS-01-terrain.md](WS-01-terrain.md) 说明地形读写。文中坐标均为所引地图的格索引，格心与最终刚体位置分别记录，不按地名猜版本。每条路要留下「区键／图版／原门 → 真实路径 → 对岸落点 → 退路 → 关闭原因」。通行写入交给总装，地图只说明能否走。

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[WLD-00](R2-STEPS-WORLD.md#r2-wld-00) · [WLD-01](R2-STEPS-WORLD.md#r2-wld-01) · [WLD-02](R2-STEPS-WORLD.md#r2-wld-02) · [WLD-03](R2-STEPS-WORLD.md#r2-wld-03) · [WLD-04](R2-STEPS-WORLD.md#r2-wld-04) · [WLD-05](R2-STEPS-WORLD.md#r2-wld-05) · [WLD-06](R2-STEPS-WORLD.md#r2-wld-06)

## R2-WLD-00

**复核三地原岸宽路退回** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-00) · [总索引](R2-EXECUTION.md)

**先读**　[r2_local_dry_retreat.ts](../server/src/world/chapters/r2_local_dry_retreat.ts) · [r2_archive_foyer_geography.ts](../server/src/world/chapters/r2_archive_foyer_geography.ts) · [r2_orchard_salt_shores.ts](../server/src/world/chapters/r2_orchard_salt_shores.ts)

**复核边界**　按任务板 #119 的合入差异复核。范围为同图退路，无跨岸写入，供 [R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) 和 [R2-WLD-05](R2-STEPS-WORLD.md#r2-wld-05) 使用。

1. 从 localPublicFootprint 找各调用者传入的三格宽路和五格宽平台，只允许搜索已绘制区域。核起脚也在允许范围内。
2. 从 readLocalDryRetreat 追四邻搜索、地表与实际水量、双向可入和前驱还原，逐段复查返回路径。核回页前庭、河原、潮盐各自的出口，不能串岸。
3. 比对「路中线堵住、侧面干燥」与「整条共享段封死」。检查查询没有调用船票、货物、过界或入账写口。

- **正例**　中线被挡时可用同一路内连续可走的侧格绕开，路径首格是真脚，末格在本岸许可出口。
- **反例**　对角缝、湿格、未知地形及路外草地不能充当绕路。全堵时不给虚构坐标。
- **保留证据**　保留三地各一条侧移轨迹和无路分支，分别标注调用者及本岸出口。

## R2-WLD-01

> **目标脚格独立子项：世界地形代理，已静审**｜过门写访次及新建目标身之前都查真实刚体同格、未证同名席位；被占直接拒绝，不声称预留或完整原子落身。

> **原门返程独立子项：世界地形代理，已静审**｜去溪湾仍核晨曦三证，原门回镇改核本人同档当前访次的真实来源；两岸脚位和原限制不变。正式房和落身未交。

**接通晨曦、溪湾和河原的本人往返** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-01) · [总索引](R2-EXECUTION.md)

**先读**　[r2_dawn_creek_thresholds.ts](../shared/world/r2_dawn_creek_thresholds.ts) · [creek_orchard_thresholds.ts](../server/src/world/chapters/creek_orchard_thresholds.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [r2_creek_bay_chapter.ts](../server/src/quests/r2_creek_bay_chapter.ts)

**前置与停点**　先取得 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02)、[R2-INT-03](R2-STEPS-HOST.md#r2-int-03) 和 [R2-QUE-03](R2-STEPS-STORY.md#r2-que-03) 的真实交接。正式收身还等 [R2-INT-01](R2-STEPS-HOST.md#r2-int-01) 的同档落身与 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04) 的可信本人会话。现有[受信适配器](../server/src/net/r2_lowlands_runtime.ts#L21-L24)只含晨曦、溪湾两房；[河原隔离旅程](../server/src/sim/r2_creek_orchard_campaign.ts#L121-L157)的溪湾↔河原段只切活动场景，未接正式房，也没有普通入口。

1. 逐段核晨曦出镇书签、林缘门与溪湾入境点。溪湾 `creek-bay-graybox@2` 由 (56,21) 经 (56,12) 沿 R09 到北堤 (88,12)，再沿 R14 到北界 (88,0)，门脚格心 (88.5,0.5,0)。[R14 铺路](../server/src/world/chapters/creek_bay_terrain.ts#L58-L79)中段宽三格（x=87–89），核门脚和撤离格为实际可走的无水裸地。R09 的 (56,15)、(78,12) 有 #381 覆桥，桥下本来有水，按[原桥碰撞](../shared/world/passable.ts#L68-L90)核实，不能把干脚误作整条路水量为零。见[双门与干路](../server/src/world/chapters/creek_orchard_thresholds.ts#L6-L17)、[桥与水道](../server/src/world/chapters/creek_bay_hydraulics.ts#L31-L59)。
2. 河原 `orchard-valley-first-mill@1` 只以[内陆高岸门](../server/src/world/chapters/orchard_valley_scene.ts#L11-L21) G (4,16) 收身，格心 (4.5,16.5,0)，沿原干路到 (10,16)；不是版边、水口或渡账脚 K (34,10)。首渡前由宿主核本人同档 [`ownHandoff`](../server/src/quests/r2_creek_bay_chapter.ts#L380-L391)、原件阻断、两岸实脚及可退路径，按真实访次交接，不收前端完成标记。
3. 回渡只认本人已提交的原来向与访次，从 G 回溪湾 (88,0)，能沿 R14 下到 (88,12) 才收身，再按原门回晨曦，不重做首渡。R14 横截面全堵时北门虽干也不收身；门被占、版号或身份不符一律不渡。失败保原房原身，若本岸路仍通，溪湾北门退 (88,12)、河原 G 退 (10,16)；结果未知只对同一笔，不退源、不补身。

### 受信低地的 D2 原路闭环（静核，未实走）

- **本人见证。** 仅在已装邮站、原房公水已实际归流时复用晚到邮路。本人先从分岔干脚 (24,32) 和入水口旁干脚 (55,12) 各观察一次，再由 P (37,48) 领取原封件、经 J (37,44) 盖印、到 U (57,21) 真签收；J→U 走 R11 两处原 #381 覆桥，不踩裸水。真签收和本人等价工作落账后，在苗圃旁 (61,51) 核本人见证。[现有邮站和章账](../server/src/net/r2_lowlands_runtime.ts#L299-L336)不授予新水工或过界资格。
- **按原门回。** 由苗圃旁干脚经 P 回西口 W0 (0,34)，两段分别 27、57 格边；还持原封件须先在 P 归还同一件。W0 回晨曦仍核同档当前访次、原身和目标空脚。[受信回程](../server/src/net/r2_lowlands_runtime.ts#L226-L250)不等于开放普通入口。
- **下一步只接河原正式绑定。** [九区表](../server/src/world/r2_production_regions.ts#L15-L19)准登记 `orchard-valley-first-mill@1`，但[内容表](../server/src/world/r2_region_content_registry.ts#L8-L16)和受信低地实际未装河原。把 R14↔G 接到同一获准开启的存档、本人已提交的溪湾见证、两端真实活房和可回的原门访次；缺一即保持关闭，不用隔离切场或既有 D2 写入代替权限。

- **正例**　A 本人结章后走 G 门去返，重登位置、人物和物料一致，旧访次不再能移动。
- **反例**　同房 B 只看到公水，不能借 A 的见证入河原。门被占、假版或角色档未交接时保留原区和可退路径。
- **交件**　交双向门表、本人准入与落脚记录给 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 和 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05)，逐段标出仍关闭的入口。

## R2-WLD-02

> **地形核对已交：世界地形代理**｜五格候选田和原路核过；正式图未批准、空田未挂。可选自然首株另等唯一领取，不能复用普通会再生的采集。｜2026-12-18 12:21（UTC+8）｜基线 `223b8f5`。

**核对五块高岸田和可选首株** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-02) · [总索引](R2-EXECUTION.md)

**先读**　[orchard_valley_scene.ts](../server/src/world/chapters/orchard_valley_scene.ts) · [creek_orchard_thresholds.ts](../server/src/world/chapters/creek_orchard_thresholds.ts) · [plant_crop.ts](../server/src/net/actions/plant_crop.ts) · [R2-ORCHARD-LOCAL-GRAIN.md](R2-ORCHARD-LOCAL-GRAIN.md)

**前置与停点**　先从认领板取空田和可选首株两份候选，核实基线及可读性。若未入主干，只评候选差异。地形交件可先于 [R2-ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01)，实际领取与再种还需 [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02)。

1. 对旧图和候选逐格做差异表，列五块田各自格号、可站邻格、原高岸门到农仓牌 (18,9) 的路线。找出与水阶、桥、工位、岗位或退路重叠的格子。
2. 对照原生种植判据核地表、占位、干脚、交互距离及可返路径，给经济侧提供可稳定引用的自然株位置、图版和判别方式。候选未给株号则列成缺口。
3. 将空田与自然首株装配分开。只在权威持久状态确认该档未领时展示可交互首株，已领或无法确认不得再生。地图不直接改包、掉落或仓库。

- **正例**　新图五块田各能从原高岸干路到达并退回，移除首株后仍可耕。旧版无新增田、桥水无差异。
- **反例**　读档失败、同株已领、覆盖桥面或唯一脚位被占时不能凭空生麦或把坏格标成可用。
- **交件**　交五行田格与邻格表、旧图差异和首株装配条件，分列纯地形与经济未接部分。

### 普通小麦回取与高岸首株（静核，未实走）

- **普通 V1 可复取**　金穗农庄从禾子原岗位南一格 `(148,269)` 经 `(148,273)` 到 `(145,273)`，相邻 `(145,274)` 是 [原图](../shared/world/overworld.ts) 的原生小麦 `#123`。采入本人包后可沿七步原路回交“一畦新苗”（共需 `#123×8`）；满包落地不算入包，原生株可再生。旁边 `(145,275)` 原为空的耕地 `#301`，播种仍看当前地砖、占位和本人种子。
- **旧河原没有首株**　`orchard-valley-first-mill@1` 的 J 东肩 `(20,11)`、`(20,12)` 都是干路 `#302`，无麦也不是耕地。原生场景可作为地图依据，但[现有正式低地装载](../server/src/net/r2_lowlands_runtime.ts)没接河原；普通 V1 的采集、背包与地上小麦不能替代本档原株。
- **下一步只核空田**　先有获准的真实房与河原同档绑定，再核五块空田、各自干脚和原门退路；本轮不加图、不挂株。首株另由 [R2-ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01) 证明本档尚未领取与唯一交付；读档不明、已经领取或未证实本人取得时不记新领。

## R2-WLD-03

> **主线第一处真实地图接缝｜世界地形代理（sol_world）只读核对中**｜按晨曦→溪湾→河原优先核双侧干脚和原路撤回；已有隔离房与普通过界分开记。｜2026-12-18 14:46（UTC+8）｜认领基线 `be3cbdf`。

> **隔离灯线归还子项已静审：世界地形代理（sol_world）交件，经济代理（sol_economy）复核**｜完成者仍能带本人原灯具回 K2 原柜归还，原记录可读且不可再借。不计正式夜窑库存、区域进入或跨档返回。

> **子项已独审：世界地形代理**｜夜窑 K0 原干路与备用肩记录见[地区合同](R2-PRODUCTION-REGION-CONTRACT.md)；备用肩没有铺设，正式南岔整卡仍关闭。

**分别核对北坡与南崖两条早岔** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-03) · [总索引](R2-EXECUTION.md)

**先读**　[r2_creek_early_branch_geography.ts](../server/src/world/chapters/r2_creek_early_branch_geography.ts) · [creek_bay_graybox.ts](../server/src/world/chapters/creek_bay_graybox.ts) · [crimson_windpass_scene.ts](../server/src/world/chapters/crimson_windpass_scene.ts) · [night_kiln_scene.ts](../server/src/world/chapters/night_kiln_scene.ts)

**前置与停点**　先复审地图候选，正式通行等 [R2-INT-01](R2-STEPS-HOST.md#r2-int-01)、[R2-INT-02](R2-STEPS-HOST.md#r2-int-02)、[R2-INT-03](R2-STEPS-HOST.md#r2-int-03)、[R2-INT-04](R2-STEPS-HOST.md#r2-int-04)。当前底图两处岩封均为关闭基线，不借 R14 或东界替代。

1. 北线从 R09 (82,12) 到 (82,11)，对新版核 (82,10) 至北侧真实铺路、坡口与返程。比对旧版水力、R14、站牌和碰撞是否未动。
2. 对端按获准版从 W0 (18,55) 经 W1 竹棚 (22,43) 到 W2 汤屋 (38,38) 并反走。查站牌、干地和最终脚点，不把不同版本的半条路拼起来。
3. 南线从 (84,56) 查 (84,57) 及南界，另查 K0 到 K2 借灯点。没有成对的真实干崖时保留岩封并说明缺失端。不得因北坡通过就一起开启南线。

- **正例**　新版北坡和对岸各自双向可达，旧版保持原封。撤走借具牌时可以原路退，不能接借具业务。
- **反例**　两端局部干脚合格但中间缺路时仍关闭。南侧不得借邮渡、矿车或脚本跳图。
- **交件**　交两张独立端点差异表、路障与站牌坐标，给 [R2-QUE-05](R2-STEPS-STORY.md#r2-que-05) 标明可实走到哪一步。

## R2-WLD-04

> **糖汐现有往返仅隔离**｜已有隔离同人河原 K 到糖汐北码头真站位往返；到派工桌 22 步。没有普通入口或持久返程；潮盐 T0 只是地形，第二处独立水尺未交。

> **第二处实水尺暂缓**｜糖汐现在只读原静水盘，没独立的第二现场水源或普通任务消费点。不开放新区域。

> **糖汐原路回撤子项已合：世界代理（sol_world）、经济代理（sol_economy）独审**｜[#237](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/237) 已有隔离路线可由本人留置干烤件，在原桌再取同批；湿件、原封和旧北码头路径不变。不接潮盐直渡、正式跨区或持久保管。

> **糖汐场景装配子项已静审：世界地形代理（sol_world）交件，总装代理（sol_integration）复核**｜现有新建隔离糖汐从同一地图数据装原九格水，原水尺仍实读水量，地形和浸货不变。无重刷存档、区域注册或正式过界；后者仍需要原访和同一人的真实落身。

> **普通点放旁支已静审：世界地形代理（sol_world）交件，经济代理（sol_economy）复核**｜已联网时触屏点地放置等当前本人位置与背包；地形分批下载、普通稀疏空地、点怪和键盘不改。两条跨岸现由世界地形代理继续核原访次与真落地。

> **地理核对已交：世界地形代理**｜两条双岸干脚已核；正式同档房和原访次待接。优先接河原—糖汐本人空手原岸退，货账另接。不增加试演入口。｜2026-12-18 12:01（UTC+8）｜基线 `3c5783d`。

**分开实现潮盐与糖汐两条去返路线** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-04) · [总索引](R2-EXECUTION.md)

**先读**　[r2_orchard_salt_shores.ts](../server/src/world/chapters/r2_orchard_salt_shores.ts) · [r2_orchard_sugar_passage.ts](../server/src/sim/r2_orchard_sugar_passage.ts) · [sugar_tide_shoal_scene.ts](../server/src/world/chapters/sugar_tide_shoal_scene.ts) · [salt_tide_beacon_story_scene.ts](../server/src/world/chapters/salt_tide_beacon_story_scene.ts)

**前置与停点**　须有 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04) 与 [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) 的会话及批次边界。先用 [R2-WLD-00](R2-STEPS-WORLD.md#r2-wld-00) 核原岸可退，再分航线接交通。河原与糖汐的隔离干渡只作参考。

1. 核河原渡账脚 (34,10)、#516 牌与潮盐 T0 (10,35)，再沿共同干段到 T2。糖汐另从其地图核出口和回渡，单列真实站点、版本和交通窗口。
2. 发船前核双端活房、落位和潮窗，记录原岸、当前乘员及托管批。将人到岸、货况和交接结果分开查，过界只由可信宿主提交。
3. 列出未开船、已开船未确认、已到岸拒收三种恢复。窗口关闭时保留等待和本岸退路，到岸后可空手按原来向返回，货物由经济侧处理。

### 糖汐北码头退路（静核，未实走）

- **两端原脚。** 河原 `orchard-valley-first-mill@1` 的 K (34,10) 旁是渡账牌 #516 (35,9)；糖汐 `sugar-tide-shoal-dry-carry@1` 的北码头 (10,18) 经 (10,22)→(20,22) 到派工桌 (20,30)，原牌 #516 (19,29)。两端地理不是一张通行票；糖汐仍无正式活房。
- **不能只查中线。** 北台南缘 y=20 可站 x=8–12，原横廊 y=21 接得上 x=9–12。若只挡 (9–11,21)，从北码头走 (12,18)→(12,22)→(20,22) 后到派工桌，仍是原 z0 干地 22 格边，可反走。此截面的四个衔接格全断才在此判无北岸退路。查不到当前实际干脚就不报通路；南服务滩 (9,49) 只可本地避让，不替原返航口。见[原道路](../server/src/world/chapters/sugar_tide_shoal_scene.ts#L19-L36)与[五格落脚台](../server/src/world/chapters/sugar_tide_shoal_scene.ts#L70-L87)。
- **两端分别交付。** 地图侧只给当前实房的版本、本人可达脚和本岸原路，不发入场或过界凭证。任务侧等可信原访落身后，只认本人到原派工牌的现场线索，空手能回，不以货或签收作返程门槛；现有一座实水尺和派工牌仍不够签双读。河原同名 `first-mill-load` 的[隔离试磨证](../server/src/sim/r2_orchard_valley_preview.ts#L186-L209)也不能充当真双磨、原批或糖汐实收。

- **正例**　同一人按各自航线去返，重连可查人在哪岸及原批由谁保管，退路不依赖签收。
- **反例**　把潮盐版当糖汐目的地、潮窗过期、T0 共享段积水都不能签发错误到岸。湿损货不能把人锁在图外。
- **交件**　交两条航线的乘员／货物分支表和原岸回退图，给 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 区分交通与章据。

## R2-WLD-05

> **执行中：`sol_world_dec19`**｜只读核普通云顶祭坛 #740 现行文案和真实往返资格，不修改物件或地图｜2026-12-19 10:20（UTC+8）｜认领时主干 `da9afcd560f0166b7ca71223420fe527ef937c94`。

> **隔离云缆原检具归还子项已合**｜[#250](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/250) 已签本人回原迎风台可注销原活检具一次，旧取消与原签/原回信不变。无新入口、落地授权或正式运送。

> **隔离风廊步道子项已静审：世界地形代理（sol_world）交件，战斗代理（sol_combat）复核**｜剐到障碍但身体确实按原同访课程跨过短栅，只记实际走到的步道证；原动作仍可报「挡住」，闭栅、空走、逆路、他人都不代记。不算风廊正式过界。

> **阻塞已定位：世界地形代理**｜回页 P0/P1 原门与检修廊已核；现有单格廊无独立回撤，需获准新版和真人宿主后才铺备肩。未改地图。｜2026-12-18 10:35（UTC+8）。

**对齐风廊、云缆、夜窑和回页前庭** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-05) · [总索引](R2-EXECUTION.md)

**先读**　[wind_cloud_passage_scene.ts](../server/src/world/chapters/wind_cloud_passage_scene.ts) · [cloud_cable_isles_scene.ts](../server/src/world/chapters/cloud_cable_isles_scene.ts) · [r2_archive_foyer_geography.ts](../server/src/world/chapters/r2_archive_foyer_geography.ts) · [r2_wind_cloud_passage.ts](../server/src/sim/r2_wind_cloud_passage.ts)

**前置与停点**　只对齐已有真实接岸。先按场景版本区分风廊通云缆的 W8 和狐苑返回用的 W8。缺正式宿主时止于地理合同。

1. 从 WIND_CLOUD_W8 分别核短道、遮蔽道和云缆迎风落脚。走到第二站再从真实退路返回，标出停运、无风、缺站牌时保留的步行段。
2. 逐一核夜窑 K9 (86,19) 对前庭 P0 (5,14)，潮盐 T10 (82,14) 对 P1 (5,26)。只接受合同所列版。从入口到检修台查南北回路，记录本次来向。
3. 云缆接回页的封岩 (27,7) 与前庭内城墙 (48,20) 保持关闭。分开登记物理退路、获准交通、档案权限，不能用查阅记录开门。

- **正例**　从已配对的前庭入口分别取回原路，北路堵时可核南廊。云缆在无运力情况下仍有安全退出。
- **反例**　P0 进不能拿 P1 当原岸，故事版牌子不得激活基础版岩门。局部教学继电不能解锁内城。
- **交件**　交三对端点、可用备路和两处封口清单，逐条注明图版与未获准的交通。

### 夜窑 K8 ↔ 潮盐 T1 陆岬工程卡（图未改，线未开）

- **窑端实地**　[原夜窑](../server/src/world/chapters/night_kiln_scene.ts) K7 `(75,41)` 向东只到干脚 `(77,41)`；`(78,41)` 和 K8 `(89,43)` 都是 `#351`，故事版与 K9 货道版也没铺到此处。K7 能沿 `(42,41) → (42,31) → (32,31) → (32,28)` 原路退 K2 `(25,28)`，63 格边，不等矿车或灯机。
- **潮盐实地**　[原陆岬](../server/src/world/chapters/salt_tide_strait_scene.ts) T1 `(8,18)` 至 T2 邮站 `(25,27)`，经 `(8,23) → (25,23)`，26 格边可反走。[信标故事装配](../server/src/sim/r2_salt_tide_beacon_story.ts)可在隔离房把本人放到 T1，但不是从夜窑来；`archive-walk@1` 保留 T1 地形，现有档案装配仍只从 T10 入场。T1 窄颈 `y=21, x=7…9` 有旁格真干时可绕单格；三格全堵便与邮站断开，不能借 T0 或 T10 冒充原岸。
- **施工量与停点**　未来若有获准生产版，窑端可沿 `(77,41) → (89,41) → (89,43)` 接原 K7，先核 `x=78…90,y=40…42` 与 `x=88…90,y=43…44` 共 45 格的三格宽干廊，不改 K7 牌、交件格、K9 或旧版，也不用重铺潮盐原岸。接缝须另有正式宿主核两端真地图、积水／占位、本人同档与原来向。未接、湿脚、挡路或来处不明时不换岸，只走当前本岸实际还通的退路；现在不能提示「渡运停了从 T1 回夜窑」，也不附送借件、货批或剧情证明。

## R2-WLD-06

独立前置：[绯樱南泉的真可达站位与泡泉设计边界](V1-SAKURA-SOUTH-BATH.md)。静态地形可到，不等于现有公开池会发闭室效果。

> **档案馆隔离案桌站位已合**｜[#241](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/241) P1 原台接本人原纸与听证复用真实案桌的同人干脚、距离和视线。P0/P1 原脚门、同人证据和原来向保留；未开内城和正式跨区。

> **云缆实地核对已交：世界地形代理**｜双台与本人来向脚已定位；无获准正式地图与读取者，暂时关闭。后续由总装接真实同档房、原门返回，再接双站见牌。｜2026-12-18 12:14（UTC+8）｜基线 `a996548`。

**按区验收可探索、可退出、可回访的内容** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-06) · [总索引](R2-EXECUTION.md)

**先读**　[R2-PRODUCTION-INTEGRATION.md](R2-PRODUCTION-INTEGRATION.md) · [DESIGN-R2-REGIONAL-CONTENT-MATRIX.md](DESIGN-R2-REGIONAL-CONTENT-MATRIX.md) · [r2_region_content_registry.ts](../server/src/world/r2_region_content_registry.ts) · [r2_campaign_book.ts](../shared/content/r2_campaign_book.ts)

**前置与停点**　每次认领写明一个区键和所依赖的 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 至 [R2-WLD-05](R2-STEPS-WORLD.md#r2-wld-05) 子段。未建区域只交缺口，不因已有预览就登记正式可用。

1. 为该区填下表中的入口、实物、实际动作、失败退路和再次到访的差异。按制作总账核八项，区分沿用、缺项与设计豁免。每条注明生产调用者或缺失处。
2. 为当前地图核固定任务、动态委托、非战解及公共设施各自消费的真实地点。逐一比对注册表、地图和脚本中的稳定键，未匹配的内容保持关闭。
3. 对照首次、本人重访、另一人晚到三列，列出变化归属、不能重复领取的项与下一章接受的证据。由故事组确认后再扩到下一区。

- **正例**　同一实物能引发对应机制，玩家离开再来读到实际变化，另一人仍能完成自己的任务。
- **反例**　改地名、换贴图、只返回作者场坐标或用 Boss 挡住唯一退路均不能签区。
- **交件**　逐区交地图到机制的调用链、八项差异和回访表。缺口回填制作总账，剧情接 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06)。

### WLD-06 逐区取证起点

按 [R2-CAMPAIGN-PRODUCTION-SCRIPT.md](R2-CAMPAIGN-PRODUCTION-SCRIPT.md) 取该区真实场次。下列为待核问题，不预设路线已经开放。

| 地区 | 现场要做什么 | 离开与再访要查什么 |
| --- | --- | --- |
| 晨曦镇 | 读水尺、走邮路、留桥栏书签 | 经林缘回镇，原书签仍归本人，安全镇不刷首领 |
| 双叉溪湾 | 选一条供水工序并在下游见证 | 从干岸退出，公水保留，晚到者仍有工作 |
| 果园河原 | 比较两磨负载、留种并交托 | 高岸回门，查原磨批和仓余量 |
| 绯樱风廊 | 看双岗相位与风标 | 不进狐苑也可退回汤屋，重访保留分班 |
| 夜窑槽 | 借灯、看通风、核手册版源 | 沿浅线回 K0，查同一灯和班次 |
| 潮盐海隘 | 记录发哨和独立收件 | 错潮退高岸，重访仍区分缺答与已答 |
| 糖汐滩 | 沿冷热巷护送同批食品 | 安全返渡，原湿损、实收与保鲜状态可查 |
| 云缆群岛 | 双站异时交接原信 | 停运沿保底路退回，已收信不会再入库 |
| 回页发条城 | 核三条关系和地方改班 | 未开放时止于前庭，终局获准后追实际回镇与继续游玩 |

### 普通 V1 附卡：本人第一块红砖（可选，尚未接入）

- **取土与回程**　[原金秋河](../shared/world/overworld.ts) 农庄西脚 `(148,266)` 沿原谷径到 `(114,267)` 共 41 格边。转南沿东岸，从 `(113,270)`、`(114,272)` 两处干脚面南采 `(113,271)`、`(114,273)` 的 `#107`；短线出 48、回 46 格边，不踩西边栈桥或农庄灌渠。本人包有 `#205` 才走[原采集](../server/src/net/actions/gather.ts)；采空、地形没到或满包落地均不记本人取得。只读定位，未实走。
- **用原配方做，不增首镐步骤**　从农庄按原路回镇，西街 #503 高炉 `(242,261)` 可在北侧干脚 `(242,260)` 认出。按[原配方](../shared/constants/items.ts#L69)用本人包 `#107×2 → #153×1`；只在[原制作](../server/src/net/actions/craft.ts)回执确认本人实扣两份且实入一块砖时，记这次自选目标完成。本卡不新增工位位置闸、补发或永久首次奖励，不改旧首镐或地图。
- **来源分别算**　存档旧料、别的天然格或合法拾取的料仍按原包可做，只是不证明走过这条岸；拿到一块现成砖不证明自己做过。[旧自由购买](../server/src/net/actions/buy_item.ts)也须有[定价和实库存](../server/src/systems/depot.ts)，`#107/#153` 只有 `value` 没有 `price`，旧购买会报无定价；现有货架也不收这两类，本卡不扩货架。普通背包按件计数，不推断制作消耗的就是本次岸边这两份。
- **不代签禾子的旧差事**　[「红黏土瓦罐」](../server/src/npc/story_quest_data.ts#L217)沿原本人差事队列：晨曦「画集第一页」完成才开 Gate A，旧「一畦新苗」和表前差事仍按原次序。瓦罐真扣 `#107×6`、真发 `#160×3`，已交的黏土不再能制砖；先用掉两份也不能按原先取土数交差。首砖不等这个支线、不改回报、不凭库存余额补签旧制作。

## R2-WLD-07

> **不清旧图**｜目前没有本连接地图范围收齐的凭证；未下发不是空，首块不证明完整，不清旧图。

**普通房真实地形切换** · [认领与原范围](R2-TASK-BOARD.md#r2-wld-07) · [总索引](R2-EXECUTION.md)

- **先读**　[浏览器地图](../client/src/three/boot.ts)、[当前连接](../client/src/net/session.ts)、[房间地形](../server/src/net/room.ts)。
- **实施边界**　先找同一已欢迎连接、实际渲染地块及权威范围。第一块到达只证明该块；没下发的稀疏空块可能合法，旧连接的块不证明现在可用。没有范围证据就不整图清空，也不宣布全部加载。
- **验收前置**　能对照重连、同图同版本、旧帧与合法空白；实际浏览器只在整体测试阶段授权后验证。此处不改移动、地图登记或玩法权限。
