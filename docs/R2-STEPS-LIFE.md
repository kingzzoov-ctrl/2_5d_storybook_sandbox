# 居民、家户、子代和美术

先看 [R2-RESIDENT-ROLE-LIFECYCLE.md](R2-RESIDENT-ROLE-LIFECYCLE.md) 与 [DESIGN-R2-NPC-LIFECYCLE-SPEC.md](DESIGN-R2-NPC-LIFECYCLE-SPEC.md)。人物、岗位、家户、个人交易与见证是四种归属，分别查谁能写、谁能看。初始编号预留、实际身体存在、当前帧到岗和有权办理业务要分别举证。美术只消费授权投影。

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[NPC-00](R2-STEPS-LIFE.md#r2-npc-00) · [NPC-01](R2-STEPS-LIFE.md#r2-npc-01) · [NPC-02](R2-STEPS-LIFE.md#r2-npc-02) · [NPC-03](R2-STEPS-LIFE.md#r2-npc-03) · [NPC-04](R2-STEPS-LIFE.md#r2-npc-04) · [ART-01](R2-STEPS-LIFE.md#r2-art-01)

## R2-NPC-00

**复核初始 ID 预留与实际到岗判据** · [认领与原范围](R2-TASK-BOARD.md#r2-npc-00) · [总索引](R2-EXECUTION.md)

**先读**　[r2_native_resident_room_scope.ts](../server/src/npc/r2_native_resident_room_scope.ts) · [r2_resident_role_runtime.ts](../server/src/npc/r2_resident_role_runtime.ts) · [npc_live.ts](../server/src/npc/npc_live.ts)

**复核边界**　按 #120、#123 各自合入点复核。只追预留与到岗判断，不把已提供接口当作加载器已使用。

1. 沿 pinR2NativeResidentRoom 查房间绑定、最终定义、名册封存和全库唯一预留是否同一提交。空名册也须明确封存，重开只核原集合。
2. 沿 mountR2ResidentRoles 追到真实 WorldSim、原始 NpcLive 与同库名册。核挂接后的有效节拍、年龄一致、当天排班、地面、距离、视线及访客固定步骤。
3. 查卸下挂钩和 retireInstance 后谁还能读什么。分开查看历史、使用公告和当前办理，追旧实例代班授权有没有失效。

- **正例**　预留完成仍无身体与收入。真正加载并在健康节拍到岗的成人才可作为匹配步骤的接点。
- **反例**　两个空房抢同一 ID、挂钩被替换、数据库与身体年龄不符、尚未首拍或视线受阻都不能判到岗。
- **保留证据**　保留预留与到岗的两条调用链，加载器接入交 [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01)，河原实岗交 [R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02)。

## R2-NPC-01

> **普通继任当轮的新生筛选已合**｜[#247](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/247) 真普通文件房已提交换人的席位不参与这一拍的新生判断，下轮重读。不改其原家庭、原台词、家具或关系，也不增加数据库读写。

> **普通居民本人阶段同步已合**｜[#244](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/244) 同普通文件房仍在册且出生 ID 一致、名册已读到提交成年的孩子才更新其活体内存阶段；先排除席位复用与退隐，不是 R2 岗位或新美术。

> **名册送审资料已独审：居民代理**｜[正式身份与实际岗位对照](R2-RESIDENT-ROLE-LIFECYCLE.md)列出现有身份、候选人选和同版可达脚。正式获准全集与唯一写者尚未具备，不预种、不加载。

**让原生加载器只接管已封存的名册** · [认领与原范围](R2-TASK-BOARD.md#r2-npc-01) · [总索引](R2-EXECUTION.md)

**先读**　[r2_native_resident_room_scope.ts](../server/src/npc/r2_native_resident_room_scope.ts) · [npc_live.ts](../server/src/npc/npc_live.ts) · [livingworld_sqlite_store.ts](../server/src/db/livingworld_sqlite_store.ts) · [r2_resident_role_runtime.ts](../server/src/npc/r2_resident_role_runtime.ts)

**前置与停点**　确认 [R2-NPC-00](R2-STEPS-LIFE.md#r2-npc-00) 的能力和 [R2-NPC-03](R2-STEPS-LIFE.md#r2-npc-03) 的停写边界。找不到旧写者停妥依据或旧非空房没有封存证据时，列迁移需求，不能自动认领。

1. 从 createNpcLive 的构造与 seedNpcsFromDefs 反查启动顺序。取宿主最终 defs，以同一档、世代、图版、房间、连接检查活名册与冷档冲突，禁止中途重新生成编号。
2. 先预留并确认提交，再用 matchesR2NativeResidentDefs 比较同一批定义。将验证到实际写入的空窗纳入排他控制，写入点复核所有权，避免另一加载器抢占。
3. 接入后待首个真实节拍再开放岗位读取。重启核原集合和新实例，失败先停止新挂接、保留旧档和冲突证据。后辈和迁居另走各自分配流程。

- **正例**　同档重启不增加居民，两个竞争加载器只有一方能写。封存空表不会自动补默认居民。
- **反例**　验证后替换一个 ID、同名异代、活档或冷档占号、旧实例仍能写时都拒绝启动。不得靠清表恢复。
- **交件**　交从 defs 到原生加载的调用者、写权交接图、冲突与旧房迁移清单。

## R2-NPC-02

> **同一活体成年子代的真实开工证已合**｜[#319](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/319) 普通文件房已确证成年且仍为同一活体的子代，沿用原合成工位的真实脚位与持续工时；隔墙不算开工，原材料与结果不变，未推到无证冷档。 不算正式家户或岗位开放。

> **普通手机对话原目标已合**｜[#313](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/313) 普通浏览器触屏只向原画且仍为本次当前目标的 NPC 提交。旧卡留给下一帧刷新，不改发给别的居民，也不转成拾取、献祭或整蛊。键盘 T、快栏、炼金及服务端距离规则原样。 不是新外观协议或正式岗位。

> **同拍确定威胁漏判已合**｜[#302](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/302) 普通文件档低血成年居民的原狩猎查询若确实因玩家避让漏掉同拍活强怪，只补退避判断。坏坐标或其他缺证保留原行为，不重扫玩家/生物、不改预约。

> **普通安全圈退避子项已合**｜[#299](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/299) 普通文件档低血成年居民真跑入安全圈后，不再主动追圈外玩家；圈内社交、手动搭话和夜岗不变，不设置移动禁区。

> **普通夜岗子项已合**｜[#288](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/288) 普通文件房原成年守卫近景夜间回原岗；原对话续步、避险、吃饭和休养保留，不算河原任用。

> **普通实际主动接近已合**｜[#239](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/239) 原 2.5 格内探测成年居民与本人玩家之间的短实墙，沿原移动与放弃；手动交谈、合成、远景和正式河原岗位仍分开。

> **普通成年居民几何子项已合，原子扣发仍阻塞**｜[#230](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/230) 居民代理（sol_lineage）交件、经济代理（sol_economy）静审。普通文件房实际近景拍发现隔墙或挡脚即作废本轮合成，赶回重新计时；不改原结算，不代表正式河原已到岗。居民代理继续核成年任用的真来源。｜2026-12-18 15:05（UTC+8）。

> **普通居民归家子项已静审：居民代理（sol_lineage）交件，世界地形代理（sol_world）复核**｜已在走回本人真家且进入近距范围时，原墙或对角障碍不能被距离误判成到家；仍走原行走和放弃后原地歇。其它活动、软床、旧档及远景不改。

> **普通成年居民工时子项已静审：居民代理（sol_lineage）交件，世界地形代理（sol_world）复核**｜已经到家开工、且再次选择同一合成时保留原工时；到点仍按原材料与配方结算，换行为、完成、远近切换不改。

> **普通居民招呼子项：居民代理交件，已静审**｜原目标已明确离开、仍是社交且另有人合条件时才在原决策换人。有效目标不抢、保持驻足和绳域，不发任务或实物。

> **普通采集子项：居民代理交件，世界地形代理已静审**｜同一成年居民原资源真失效、同次已经给本人预约另一合法格，才接着走；不因更近或过期擅换，不增加任务、扫描或出货。

> **普通居民子项：居民代理，已修并独审**｜失效退避标签不能凭空重造路线；有有效退路继续走。近景继续沿用原有的非儿童避险条件，谈话驻足和远景续步仍只限成年真路线。没有交付河原正式岗位。

**核实河原居民本人走到工作岗位** · [认领与原范围](R2-TASK-BOARD.md#r2-npc-02) · [总索引](R2-EXECUTION.md)

**先读**　[orchard_valley_scene.ts](../server/src/world/chapters/orchard_valley_scene.ts) · [npc_sim.ts](../server/src/npc/npc_sim.ts) · [r2_resident_role_registry.ts](../server/src/npc/r2_resident_role_registry.ts) · [r2_role_contact.ts](../server/src/npc/r2_role_contact.ts)

**前置与停点**　待审候选先核实际版本与岗位授权。正式服务须有 [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01) 提供的有效名册与当前治理实例，农仓、两磨、渡口分别判定。

1. 从 ORCHARD_ROADS 和 ORCHARD_SITES 列农仓牌、两磨两秤、渡账牌对应的干脚。追当班成人从现有位置沿真实路到岗，按实体碰撞后位置判，不能把站牌当人物。
2. 在同一世界节拍冻结时间，核当前任用或有效代班、健康挂接、实际站位、干地、访客视线与服务范围。到岗到提交间若已换班，应重新判断。
3. 提供等待、去别处找人或有效公告指引。将只读到岗结果给经济和剧情复核，公告不代签收、不动库存、不写章节。

- **正例**　原任者和获准代班者分别在合法班次走到指定点可接触。离开、换班、挂钩停止后不能沿用旧结果。
- **反例**　被物件挡住、路湿、儿童站在牌边、非当前实例的旧代班或错岗位均不能办事。
- **交件**　交逐岗行走路径、到离岗转变与可办业务给 [R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) 和 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04)。

## R2-NPC-03

> **旧床撤回候选，待原生物件连续性**｜同格 0 不证明同一件床被拆；同格同款替换与等待间隙是实际反例，不冒充原床凭据。

> **普通未来新生脚位子项已静审：居民代理（sol_lineage）交件，战斗代理（sol_combat）复核**｜普通文件房只排除原生明确挡住出生脚的床，其余同住、床位与食物仍按原规则。旧入住、年龄、迁移与 R2 家户不变。居民代理继续核实际成人上工。

> **普通床位子项：居民代理交件，已静审**｜双层改为单床时，旧上铺若仍有在世住户，同一真床格不新增住户。不改旧身份、亲缘、地形改造、使用权或正式 R2。

> **执行中：居民代理（只读）**｜查普通家户及子代的真调用；不增加预演、角色素材或第二写者。｜2026-12-18 12:31（UTC+8）｜同步主干 `f7435de`。

**收拢家户授权与原生居民写权** · [认领与原范围](R2-TASK-BOARD.md#r2-npc-03) · [总索引](R2-EXECUTION.md)

**先读**　[bed_scan.ts](../server/src/npc/bed_scan.ts) · [npc_breed.ts](../server/src/npc/npc_breed.ts) · [npc_live.ts](../server/src/npc/npc_live.ts) · [livingworld_sqlite_store.ts](../server/src/db/livingworld_sqlite_store.ts) · [r2_family_birth_preview.ts](../server/src/npc/r2_family_birth_preview.ts)

**前置与停点**　先核居民在途分支及原生挂钩所有者。预览家庭有预设物资，不能用作真实资源来源。未核实旧写者停止时不启新实例。

1. 从实际门路、房屋使用权、床位干燥与占用查到家庭账。逐人核原生成年、谱系、双方各自明确同意与物资储备，记录提案时的修订。审批与提交之间再查授权。
2. 枚举旧 NpcLive 驱动、延迟写回、待刷成长、在场后辈与冷档。先禁止新旧写者并存，保存必要脏状态，停旧钩后再交权。建新名册时逐个合并真实后辈，不回放旧身体。
3. 在受控提交内核房、床、人物和家庭修订，确认成功后才让新实例可操作。撤权、外层提交未知或停钩失败时保留待核凭据，先对账后决定重试，不释放双份能力。

- **正例**　合格双方和合法空床只产生一次家户变更。重启仍保留在场成员、已确认成长与待处理记录。
- **反例**　单方同意、审批后撤权、床被占、湿床、旧钩未停或外层结果未知都不能开新写权，不能丢弃已有子代。
- **交件**　交逐项权限来源、停旧和启新顺序及冲突恢复表，供 [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01) 和 [R2-NPC-04](R2-STEPS-LIFE.md#r2-npc-04) 核查。

## R2-NPC-04

> **出生证明冷存未完成**｜归档保留原孩子 ID，但无已经获准的私有字段保留出生钟与两亲个人键；新列方案未执行，不改旧档、遗赠或权限。

> **普通前向亲缘和接位子项已静审：居民代理（sol_lineage）交件，主线代理（sol_story）复核**｜只为今后可核的出生记录父母本人；完整证据才区分当前亲生和普通候补，真接位保本人的出生 ID。已确证双档的席位不会堵住后面的合法接位。旧档未知不猜，原裸岗位遗赠和 R2 家户未接。居民代理继续核未来新生床格。

> **普通出生配色已静审：居民代理（sol_lineage）交件，世界地形代理（sol_world）复核**｜普通文件档的新生儿按原出生 ID 抽三槽配色，不再因重启强制复用第一胎的随机序列。保留双亲遗传、旧档和原性格等取数；配色仍可自然相同。居民代理继续核成年子女接位后能否追溯自己的出生记录，不算模块美术已接。

> **普通居民台词子项：居民代理交件，世界地形代理已静审**｜同房在册的同一后辈确实长成后，谈话不再自称小孩。原 ID、外形、床位、权限与旧名册契约不动；不算 R2 子代接入。

> **设计子项已独审：居民代理**｜[居民生命周期规格](DESIGN-R2-NPC-LIFECYCLE-SPEC.md)区分同档逻辑出生钟、已提交的少年阶段和可复用外形部件。正式家户、能力、规则迁移及素材仍未实现。

**持久保存子代、成长与多世代关系** · [认领与原范围](R2-TASK-BOARD.md#r2-npc-04) · [总索引](R2-EXECUTION.md)

**先读**　[npc_life.ts](../server/src/npc/npc_life.ts) · [npc_breed.ts](../server/src/npc/npc_breed.ts) · [livingworld_sqlite_store.ts](../server/src/db/livingworld_sqlite_store.ts) · [r2_birth_appearance.ts](../server/src/npc/r2_birth_appearance.ts) · [r2_appearance_projection.ts](../server/src/npc/r2_appearance_projection.ts)

**前置与停点**　依赖 [R2-NPC-03](R2-STEPS-LIFE.md#r2-npc-03)。先对比原生年龄与设计阶段，未有可信阶段映射时不增加权限。新生分配不能复用初始封存编号或已退隐者编号。

1. 按同一出生依据核人口余量、床、食物、双亲和谱系。将人物 ID、出生时点、谱系、入住和资源扣减一同提交，结果未知按原来源查；外观组合在确认后进行。
2. 按服务器成长时间追 lifeBeat 和现有阶段记录。儿童只做安全活动，少年按授权学习，成年后再核职位、资格、本人接受和实际任用。缺阶段外观使用中性回退。
3. 追到下一代、退隐和归档，核同一人物从活档转冷档的关系、未结资源和历史。重启不能重跑出生扣料或让旧班次、装备、私人权限自动传给后代。

- **正例**　同一孩子跨保存、成长和重启仍为同一个人。下一代能追溯原亲属，成年但未受任仍无岗位权。
- **反例**　同时争最后一个床位不得双扣或多生。切换外观、亲代退隐、缺阶段图或回放旧请求均不能产生成年权利。
- **交件**　交两代谱系、资源收支和阶段授权矩阵，给 [R2-ART-01](R2-STEPS-LIFE.md#r2-art-01) 只传可公开的外观描述。

## R2-ART-01

[本轮方向记录和交接](R2-ART-01-DIRECTION.md) · 成人与儿童各一张。下排脚线和前景遮挡待统一。

**比较同一手机镜头下的 Q 版成人、儿童和地标** · [认领与原范围](R2-TASK-BOARD.md#r2-art-01) · [总索引](R2-EXECUTION.md)

**先读**　[DESIGN-ART-AND-MOBILE.md](DESIGN-ART-AND-MOBILE.md) · [r2_appearance_projection.ts](../server/src/npc/r2_appearance_projection.ts) · [r2_actor_atlas.ts](../client/src/three/r2_actor_atlas.ts) · [r2_actor_sprite_stage.ts](../client/src/three/r2_actor_sprite_stage.ts)

**前置与停点**　美术制作已开启。两张人物方向样保留在仓外。方向未定时先交比例与可读性记录，独立环境件可继续制作。整体制作接入后再做设备验收。

1. 先从[现存源件](../art/r2/source/)和[图集布局](../assets/r2/actor-atlas-v1/rects.json)核来源、权利、版号、角色阶段与调用者。列旧稿被否原因和缺少的真实游戏视角，不能把旧稿挂成默认。
2. 锁定 2.5D 相机、画幅、光照和同一地标，在手机原比例各画一张 Q 版成人和儿童方向样。每张对照站姿、走姿、持物以及前景遮挡，标出脚线、名牌和危险边缘。记录缩到 60、90、120 CSS px 后需要保留的轮廓。
3. 比较两张样稿，按年龄识别、朝向、握点、地标与操作区遮挡分别记下问题。把确认的比例、色板、相机参数和拒收样式交给[旅人](R2-STEPS-ART.md#r2-art-02)、[居民](R2-STEPS-ART.md#r2-art-03)和[成长](R2-STEPS-ART.md#r2-art-04)三张卡。

- **正例**　同屏远景能分辨人物阶段和动作，换装不漂脚点，缺件仍能辨方向与交互目标。真机证据另记设备和构建。
- **反例**　仅近景、放大的静态肖像、混用旧图版、遮住按钮或把缺少年图回退成成人都不能签收。
- **交件**　仓外交两张同机位方向样，仓内记录相机、像素尺寸、方向结论与仍缺部件。其余生产任务见[美术手册](R2-STEPS-ART.md)。
