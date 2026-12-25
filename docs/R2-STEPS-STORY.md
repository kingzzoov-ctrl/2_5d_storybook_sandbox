# 固定主线、个人证据和公水

以 [R2-CAMPAIGN-PRODUCTION-SCRIPT.md](R2-CAMPAIGN-PRODUCTION-SCRIPT.md) 和 [r2_campaign_book.ts](../shared/content/r2_campaign_book.ts) 的 r2ChapterOrders 为场次表。按 [DESIGN-R2-QUEST-ISOLATION.md](DESIGN-R2-QUEST-ISOLATION.md) 把本人、协作、公用设施和随机工作分账。新模型从下列任一任务开始时，先写出「谁在什么现场，提交哪件东西，谁能重读，失败退到哪」。D0 属晨曦，D1 导板、D2 邮件、D3 河狸是溪湾三选一路线。C1 指溪湾章节记录，不能替代水务的实测。

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[QUE-00](R2-STEPS-STORY.md#r2-que-00) · [ENV-00](R2-STEPS-STORY.md#r2-env-00) · [QUE-01](R2-STEPS-STORY.md#r2-que-01) · [QUE-02](R2-STEPS-STORY.md#r2-que-02) · [QUE-03](R2-STEPS-STORY.md#r2-que-03) · [QUE-04](R2-STEPS-STORY.md#r2-que-04) · [QUE-05](R2-STEPS-STORY.md#r2-que-05) · [QUE-06](R2-STEPS-STORY.md#r2-que-06) · [QUE-07](R2-STEPS-STORY.md#r2-que-07)

> [九区 29 个正篇工单动作与本人原据](../shared/content/r2_campaign_native_work.ts)：每场分真动作、其本人可回读的持久原票、演员拟台词、本人实后果和未知可退方案。作者词与岗位名不是原任用或已接线；真实动作、原执照、安装与活体验收各自另判。两个暂缓整包不依赖、不开放。

## R2-QUE-00

> [#705](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/705) 已合：原受信晨曦同本人回原桶，可回看已提交的观察阶段；不重复写账、不生成本访新回执。原公示牌确认仍要本人另做，不改邮站、早期材料或普通入口。仅静审，未运行。

> 上轮子项交接｜[#705](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/705) 原桶可回读本人此前检查，勿当新回执或代公示。 仅静审，未运行。

> **真实双水样送审**｜[#649](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/649) 候选两个原干脚旁的实水样，增加独立内容版而不改现版已接受的阶段。先审实际两源地形和同档安装，再做本人只读；两件原样收据、受理和邮务均另接。仅设计草稿，未运行。

> 上轮静态交接｜晨曦本人空桶、原取样与邮务的真实状态｜12 月 21 日 14:00 北京时间｜基线 `4523e4200e1b4634864c60648d75849c0bc10e29`

**复核木班关闭及 D2 签前资格** · [认领与原范围](R2-TASK-BOARD.md#r2-que-00) · [总索引](R2-EXECUTION.md)

**先读**　[R2-DAWN-WORKSHOP-RECOVERY.md](R2-DAWN-WORKSHOP-RECOVERY.md) · [r2_dawn_opening_room.ts](../server/src/net/r2_dawn_opening_room.ts) · [r2_creek_formal_post.ts](../server/src/sim/r2_creek_formal_post.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts)

**复核边界**　按 #121、#122 分开核查。这里只保护新单和收件时点，不处理历史未决单或签后撤权。

1. 追 craftOnBench 到真实扣料前的拒绝。比对未开班、已选未开单、旧单未决、已完成四类，注明哪些可回派工点改选邮路。
2. 从 U 站收件追到 canBeginCourierCommission，核原封件、本人本访次、实际站位、生命与水务。公共水未归时必须可合法首开，已归流时单列等价工作。
3. 追准备回执、开闸请求、下游见证三处写入边界。区分签收失败可退原件与签收后保留原记录两条路径。

- **正例**　无旧单者能改邮路，签收前不合格时原封件仍能回 P，旧木单不重发。
- **反例**　站位不符、倒地、未获安装许可或水力预检失败不得签收。不能用签收直接产出章末。
- **保留证据**　保留 D0 四类旧状态和 D2 签前分支，恢复交 [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01)，签后交 [R2-QUE-02](R2-STEPS-STORY.md#r2-que-02)。

## R2-ENV-00

**复核 D1、D3 的真实开水边界** · [认领与原范围](R2-TASK-BOARD.md#r2-env-00) · [总索引](R2-EXECUTION.md)

**先读**　[R2-CREEK-D3-SPILLWAY-WINDOW.md](R2-CREEK-D3-SPILLWAY-WINDOW.md) · [r2_creek_repair_works.ts](../server/src/sim/r2_creek_repair_works.ts) · [r2_creek_repair_room.ts](../server/src/sim/r2_creek_repair_room.ts) · [r2_creek_beaver_shore.ts](../server/src/sim/r2_creek_beaver_shore.ts)

**复核边界**　复核 #124、#125 中的当前授权、求解器标识映射和真实提交，不扩大成生态性能或正式房间验收。

1. 从 ownSafeWindow 追河狸原工单到试流及事务内重查，逐项比对当前选线、本人、干岸站位、活体、水工权限、地形及水务版本。
2. 对照 creekSolverIdentity 和正式库键。含冒号等合法标识只在求解器内部可逆转换，不改持久来源、正式准入或其他档的键。
3. 核 D1 导板实际消费和 D3 已用板绳的不同来源。追公共水据新增行数到提交后现场发布，标出回滚点。

- **正例**　同档有效工人在真实控制点完成首次开水，只产生一笔公共记录，D3 不再扣一次板绳。
- **反例**　旧路线窗口、无生命记录、过期版本或水据未实际写入时不发布水位，D1 不损失导板，D3 既有历史不抹。
- **保留证据**　保留两路从资格到提交的对照。热路径改动由 [R2-QUE-07](R2-STEPS-STORY.md#r2-que-07)、[R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 另验。

## R2-QUE-01

> [#826](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/826) 已合：既有受信晨曦本人读页在确认原人、原访、实身体、同一原生写者和原木班唯一真实付费回单后，可附历史原收条；不由当前包倒推、不重制或推进章节。仅静审，未运行。
>
> [#827](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/827) 已合：晨曦原归灯及书签仅当前真实本人、同一原访/身体与原地点有效，原事务真实提交后复读该本人阶段才确认。原顺序、奖励、门及其他步骤不变。仅静审，未运行。
>
> [#857](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/857) 已合：受信晨曦原邮路只在本人同访到外桥原继电处 #516、原交递章账真提交并复读后确认完成。木班待审、原邮退回、归灯和书签不变；不添邮物、奖励或通行。仅静审，未运行。
>
> [#948](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/948) 已合：同档同访的正式原晨曦本人，仍托管的封笺只能在原派送台 #516 实脚退；原章行真从持笺变为待选班并读回，才确认退件。原工坊待审优先，选班由本人另做；交原外桥须另走原流程。不发新封笺、开工位或给跨区／奖励，未启用或测试。
>
> [#902](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/902) 已合：晨曦原两房首访已有原桶检查、还没到公所确认，本人回读会提示去原公所；确证新未查才提示去桶边。只是读真实本人已提交的原阶段，不代确认，不把一次检查算成两份水样，不改木班、邮务、归灯或四成人专版。仅静审，未运行。

> 上轮子项交接｜真 #502 制板即结本人木工差事，不另交板；下一步本人主动点原归灯，书签另记。 仅静审，未运行。

> 普通 V1 局部已合：[#674](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/674) 阿绘原画集本人汇报已明确失败、未发谢礼时，卡片不再误报未接；拒因与成功后指引照旧。 未运行。

> 已合，范围内静审：[#657](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/657) 晨曦原邮站只在本人的领任章账真正提交、且仍是本次访次与原站后才报已领任。仅原受信房，不发实体信、不签收、不开放入口；未运行。

> **原装板后的本人首笔记工留草稿**｜[#642](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/642) 仅对原同访、原已准备同号、实际装板和实物消耗已存的本人工作，在自己章账提交后原样核回；不改余额、不代队友见证、不放开北门。仍未合、未运行测试。

> 上轮静态交接｜溪湾原工位的本人真实工作到个人章账｜12 月 21 日 13:43 北京时间｜基线 `ddac6e31c950cec5f8daefc949fd5c0557f6aa1f`

> **受信木班已合 #265**　Codex 基于 #262 的 2072156，`feat/r2-que01-dawn-bench`。先核[原件、工台和旧单](R2-DAWN-WORKSHOP-RECOVERY.md)，再审[事务与核账](../server/src/net/r2_dawn_bench.ts)。缺显式授权仍走邮路。未开生产、未解旧单，静审通过，实库待验。

> **本人重连旧卡已合**｜[#234](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/234) 仅收起当前失联的旧居民卡，不清真实个人任务、不补发或重试，实际新对话照开。

> **普通触屏交差遮挡已合：主线代理（sol_story）交件、世界代理（sol_world）静审**｜[#228](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/228) 分开真原触屏搭话入口和窄横居民卡，不改接取或发奖。当前继续核 D0 真开场与普通同人重连旧卡。｜2026-12-18 15:05（UTC+8）。

> **普通个人进度下行子项已静审：主线代理（sol_story）交件，战斗代理（sol_combat）复核**｜旧连接迟到的原本个人三种进度不覆盖当前连接数据；本次握手后真任务帧无需再等背包或位置。没读回任务不等于未做；不重复发奖，不改服务端授权或固定账。

> **普通固定采集子项：主线代理交件、经济代理已静审**｜只在本次本人的真实产物入包才记固定进度。满袋原地落物照旧，不算收到；拾取、自动产出或居民不冒算。非 R2 持久制作签收。

**恢复 #502 木班并处理旧待核对单** · [认领与原范围](R2-TASK-BOARD.md#r2-que-01) · [总索引](R2-EXECUTION.md)

**先读**　[R2-DAWN-WORKSHOP-RECOVERY.md](R2-DAWN-WORKSHOP-RECOVERY.md) · [r2_dawn_opening_room.ts](../server/src/net/r2_dawn_opening_room.ts) · [craft.ts](../server/src/net/actions/craft.ts) · [items.ts](../shared/constants/items.ts)

**前置与停点**　须先交 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02)、[R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)。缺可同事务写入的本人普通包和原生回执时保留关闭，继续提供合法邮路。

1. 为 D0 建旧单判定表。按原档、世代、内容版、角色、工序和原请求查证。确认已提交只回读，确证未执行才允许重试，没有原动作标识的旧单留待核对。
2. 新单核选班、该访次本人、实体 #502 及材料。把一件 #101 换两件 #151、唯一动作回执和本人章页置于同一权威事务。不接受外层事务保存点冒充成功。
3. 提交后更新同一活包和可见进度。网络丢回复只查原单，接到返程灯与书签步骤，不能代走。保留已完成木班和邮路历史。

- **正例**　原包一木、零板，提交后零木、两板，重登和重放仍只有同一章记录和原回执。
- **反例**　章写入失败不得留下材料净变动。仅凭库存恰好两板、旧单缺新回执或同名玩家都不得结单再发。
- **交件**　交新旧工单判定表、扣发与章页的共同提交点及仍需人工核实的类别。

## R2-QUE-02

> **V1 手机催办已合**｜[#555](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/555) 梆子原已接未送的半音提醒能在手机卡显示本次原话；关闭不送、不发奖。D0 没已装显示者。 仅静态复核，未运行。

> **D1 本人退料原单已合**｜[#242](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/242) 退料必须核本人配料返回的原单号，过期旧请求不得退款到后来新单。仍不含持久退出回执、D2 重入或正式入口。

> **正式前置已独审（仅文档）：主线代理**｜[#134](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/134) 服务端接缝已合；[低地运行约定](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)补齐旧读者封口和真实撤权、本人／团队待入账的前置。版本栅、真实来源和正式入口仍未启用。

**签收后撤权时找回 D2 原件** · [认领与原范围](R2-TASK-BOARD.md#r2-que-02) · [总索引](R2-EXECUTION.md)

**先读**　[R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md) · [r2_creek_formal_post.ts](../server/src/sim/r2_creek_formal_post.ts) · [r2_creek_bay_chapter.ts](../server/src/quests/r2_creek_bay_chapter.ts) · [r2_creek_repair_room.ts](../server/src/sim/r2_creek_repair_room.ts)

**前置与停点**　以 [R2-QUE-00](R2-STEPS-STORY.md#r2-que-00) 签前规则为边界。先取得能区分明确撤权与查询失败的服务端结果，以及同库原件、个人与团队工作证据。缺其一只允许查账。

1. 列同一批从 P 领件、过 J、在 U 实际签收、尚未消费的状态。在开闸与补偿竞争时重读原件和权限，明确已用、已有工作、公共已归水及结果未知各自去处。
2. 仅对明确撤权且同原件未用、无本人或团队工作、无冲突托管的情况，在同一事务追加关联原签收与准备的补偿事实。同步使旧开闸依据失效，保留历史，不另造件。
3. 本人真站 U 才能取回该件，退回 P 后重核当前托管、团队锁和新路线工位才允许换线。恢复时按原单查最后完成的动作，不能跳过 P。

- **正例**　撤权后从 U 取回到 P 归还，同一件始终只有一处保管，重放补偿不再次出件。未退 P 前不能改线。
- **反例**　暂时查不到不触发补偿。开闸先提交或已有工作不能退件。公共已归水不得重复开闸，原等价路径单独核查。
- **交件**　交原件状态图、开闸与补偿竞争表、重入后的下一站及审计记录。

> [#972](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/972) 已合：只在明确选择且原邮务已装的晨曦／溪湾专档，当前本人稳立原 U #516 的干脚 (57,21)，既有明确撤权、本人／队伍无原件待入账且开闸权实际为假时，才以同一原 SQLite 根将原件置为只能退回并记原 C1 补偿。真正提交后同访回读原号、原章账和当前路线头才提示回 P；按 [#955](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/955) 本人到 P 用同号真退，不代走或换线。缺授权或结果不明只查账。没有补接实际撤权账／完整出箱、普通或手机入口，无新源、奖励或水权；静审未运行。

## R2-QUE-03

> [#840](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/840) 已合：原受信本人 D2 晚到签收后漏两条原记录时，仅同一真实原签件、本人原工作及独立真实供水均确认，才在同一原事务恢复既有本人准备和出工事实；不重签、不发奖、不借公水或队友作为本人工作，不开门。仅静审，未运行。

> [#847](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/847) 已合：原 D3 本人同访已真实签收岸工、原材料确已用于该工及当前真实原供水都确认而 C1 漏记时，只在原同根恢复本人原准备/工作两事实；不给新签、物资、奖励、开门或借河狸／队友进度。仅静审，未运行。

> [#852](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/852) 已合：现有溪湾本人 C1 下游水尺原见证，仅核实际同人、当前访、原生房/身体/水尺及同原根的真提交；不加任务、物资、奖励、队伍或门，历史原读保持。仅静审，未运行。
>
> [#951](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/951) 已合：仅显式选用的正式原双房，正写原本人水尺见证前还要本人在实际原干路着地、活着、未被抬或抬人。本人的原实工与真水仍各自核，旧已签只复读，不加公水权限、范围、奖励或入口。未运行或测试。
>
> [#993](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/993) 已合源码：仅显式选用的原晨曦／溪湾正式双房，溪湾本人两处原看水和下游水尺首签只认当时真站稳、本人状态正常的原身体。原站范围、水样、旧本人已签回读、工序和公水不变；未启用或运行。
>
> [#956](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/956) 已合可选只读引导源码，只有已真实连接到正式溪湾首访且处于本人见证阶段的发送端可取：标出苗圃南岸原干脚，核的是当帧最后一段干路和本人脚位，不算水量或见证。当前没有溪湾手机发送端，现有正式晨曦页面不变；不新增接入、过门、任务动作或水权，未启用或测试。

> [溪湾本人 D2 返件作者稿](R2-QUE-03-D2-OWN-STAMPED-RETURN.author.json) 只说明本人同一盖章原件在未签收时的原台归还；岔口只经过，走到不等于归还，未接新入口或读。

> [#955](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/955) 已合：正式溪湾已有完整原邮务时，本人用现有读账里的原号，在实际 P 站 #516 邮台的干脚 (37,48) 归还。只退同一封、盖章未收件或本人实际追回件，对上当前原访、同一个原根确实提交并读回才报出原退件号；已收、旧号、他人或结果不明都不动下一封。即使邮工许可已撤，仍可退原件；不改章、自动换线、开闸或给奖，也没有开放手机溪湾邮务。仅静审，未运行。

> 上轮子项交接｜[#722](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/722) D2 本人退件、[#725](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/725) 河原同人首播回田只有原证作者稿，未登记新章。 仅静审，未运行。

> [溪湾 D1 工后见证作者稿](R2-QUE-03-D1-WORKING-NURSERY-WITNESS.author.json)：本人已真装且章账记出工，才去原育苗圃干岸看水；不是初查岔口、公水卡或找人签字。未注册。

> 上轮子项交接｜[#714](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/714) D1 工后见证是作者稿；本人持板不判断公水。 仅静审，未运行。

> 局部已合：[#669](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/669) 溪湾原受信 U 站仅在同一人、同一原封件的收件实际提交且查回后报成功；未知不重收、不代记 C1。 原准许动作未增。未测试。

> QUE-03 执行中：任务｜D3 同人真实退料后的原章准备关联｜12 月 21 日 10:50 北京时间｜基线 `9152622875f84dabd1f167c80c358f2f0aa7f010`

> **普通 V1 子项已合**｜[#533](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/533) 阿呆的草甸完成对白指向东北木阶、回镇再走西街原路到金穗农庄找闸伯，原返程、接取和奖励不动。 只做独立静审，未运行。

> **12月20日 轮次交接**｜待接 · D2 读卡待真实受理和原提交事件的严格同档重放。

> **水位上限已合 · Codex**　[#202](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/202) 沿用 #236 三处下限，对首次个人见证补核[三尺上限](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)。核 650 与 651、事务内越界、原公共记录与旧见证回读。下限的复核不覆盖此变更。

> **晚到独行工作补账已合**｜[#296](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/296) 已合：晚到独行者确实退 A、装 B、消耗本人的双板与原批，且对上 D1/D2/D3 任一真实首水后补记一次工作；不代签读尺、不开放正式房。

> **溪湾首次个人见证校验已合**｜[#236](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/236) 首见证与原事务复查共用原三处下限；已提交的本人旧记录原样回读。仍只限既有受信服务，不是全章或正式开门。

> **本人章末回读子项：主线代理交件、经济代理已静审**｜同档同人已见证可回读原凭据，不返跑水尺、不重发；首次仍须真实脚位、实水、本人工作及外层提交。不能凭此开河原。

> **北门交接**　[河原去返候选](R2-ORCHARD-GATE.md#双向记录)在原本人章末证明之外，于访次事务内再核本人、原路线、贡献来源和见证。回程只查本人原来向。与下游水位上限分审。

**以实际贡献和亲眼读水签溪湾章末** · [认领与原范围](R2-TASK-BOARD.md#r2-que-03) · [总索引](R2-EXECUTION.md)

**先读**　[r2_creek_bay_chapter.ts](../server/src/quests/r2_creek_bay_chapter.ts) · [r2_fixed_quest.ts](../server/src/quests/r2_fixed_quest.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [DESIGN-R2-CH01-HYDRAULICS.md](DESIGN-R2-CH01-HYDRAULICS.md)

**前置与停点**　先核在途实现及已有 witness、ownHandoff，不重复造章表。依赖有权同档房间、真实水场及本人来源记录。缺团队实证时只处理具备证据的个人路径。

1. 从 observe 的上下游两点到 accept，按路线追 workFromRoom 的 prepare 和 work。分别核 D1 原导板、D2 原件、D3 搬运及晚到者等价工作，只有已提交来源可补写漏掉的章记录。
2. 协作由本人显式选入，按同次行动、成员修订与原贡献逐人核 ownTeamWorkFromRoom。离队、晚入、断线分别记录可保留的贡献与仍欠的本人见证。
3. 到实际下游水尺重读 witnessedWater 和当前身体，再写 witness。让宿主凭当前可信上下文读取本人 ownHandoff，输出 creek-bay:return-water-witness 及路线来源，不把内部证明号发给客户端。

- **正例**　A 出工后断线，重入仍待本人见证。走到有效水尺才可结章，重放不再发首记。晚到者能凭自己的等价工作完成。
- **反例**　B 旁观、替站、借同队回执或只看已开水都不产生交接。缺水或现场错误时已有工作保留。
- **交件**　给 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 交三路线、合作与晚到的证据来源表，注明宿主如何核本人和读取交接。

### D1 私滤已装后的本人核件（仅已授权隔离房只读）

- **只走已有读口。** 仅在原已装配的隔离溪湾房，宿主确认本人当前席位与真实身体属于同档、同世代和同一个溪湾访次，且外层事务已证空闲时，才复用 [`creek.filter.read(session)`](../server/src/net/r2_lowlands_runtime.ts#L286-L297)。旧席、跨房、在途切换或事务未决都停，不能用持久角色 ID 代当前席位。原读口不会另证事务空闲；不为读一次实例化房间或重新绑定滤板，绑定会尝试建表。
- **核齐才显示「本人已装」。** [`own-filter-fitted`](../server/src/sim/r2_creek_filter_maintenance.ts#L108-L116) 才证明同档本人的原托管批已使用，且左右两片 #151 都在本人原私槽并引用原板事件。返回的水版本是该单原取样时的版本，不是当前水况；`own-filter-order` 即使带 `stage:'installed'`、查账有错或取不到原件，仍未核实。无需返跑工作台或当处重采水才回读原件。
- **不续写。** 不调用装滤、退料或补 C1，不代本人下游见证或章末 `ownHandoff`，不发奖、不给通行。当前房/席无法核实便停止，不开新房或借另一房，`normalEntry:false` 不变。

## R2-QUE-04

> [#845](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/845) 按窄批准已合：独立新私档只登记本人原首渡 G、H/F 与 M/N 实察、本人 J 原五粒分签、两侧实付磨粉原凭据四段。原普通/旧 W0/W1/K 选项不并装或借权，正式全章为空、无新奖励或通行，未启用或运行。
>
> [#940](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/940) 已合：只在同一 #845 私版中，若本人先看 H/F、后在原 G 签了到岸而勘验仍未签，可以回该原牌实际复读相同水量。只有本人本访最新一票早于 G 才能这样补读一次（每处）；旧请求或队友记录不能补签。原水、实体脚、两张原票与当日双磨条件不改，不发粮、不推进工序、未启用或运行。
>
> [#945](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/945) 已合静态源码：完成前置和本人第一台原磨后，可在另一台原 M/N 的实际干脚发第二次工作。原秤只认同访、同一 J 分签，原粒账从 3 到 1、出一份粉后保留种粒；真提交并发布后，另按原双秤登记本人第四段。若磨成但个人章状态未确认，只查原秤或原章，不重扣；不能代磨或用冷旧单充新作业。未接正式全章、K、运输、奖励、手机入口，未运行或测试。

> [#983](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/983) 已合：仅原 #845 选用的新专库检查实际 SQLite 事务。本人已实磨后的原回执与个人第四段仍分别核查；实际事务根失去或不明时停止，不能把原扣粮挪到另外一笔。原配方和前置不变，未运行。

> [#984](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/984) 已合：原 G 门、J 粮台、东西磨这四个本人场地，必须由同一本人实际站稳、不是刚起跳或被搬，才可提交原记录。同样适用于 #945 的第二磨；原普通 J/M/N/K、移动、地址与已完成凭据不变。未增加入口、奖励或测试。

> **当班条件**　按[河原四岗首班](R2-ORCHARD-DAY-SHIFTS.md)核实禾子、老浆、渡工。只读到岗不能代扣原粮或推进章末，写入时需在同一事务复核。

> 执行中：`sol_quest_1222`｜本人固定首磨的独立私版 #845 已按窄批准合入：真首渡到 G、同访 H/F 与两台制动原单、本人 J 原五粒及两侧实磨；不凭公水、队友、旧访或 K 托管补记。源码已合但未启用，现有正式固定全章仍关闭，无新奖励或通行。
>
> [#775](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/775) J 原批五粒分签、[#786](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/786) M/N 本访两侧分别扣两麦出一粉、[#807](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/807) 本人双秤原粉 K 本地交托各自按窄批准合入，均未实际启用或运行；K 不等于装船、运输、返粉或结章。

> 本轮作者稿已交：`sol_quest_1050`｜[河原两轮勘验作者合同](R2-QUE-04-ORCHARD-OWN-BRAKE-SURVEY.author.md)。原本人 H/F 与双磨同访原单的显式登记建议。当前固定章为空，未接入；不等同磨粉或过门。 仅静态核对，未勾。

> [河原第一株复查作者稿](R2-QUE-04-ORCHARD-ORIGINAL-SOW-REVISIT.author.json) 旧播种回执只记历史；须本人当前核实同一未割原株、原脚和安全退步，才出本访回看指引。不接过界／离线或记新收成。

> [#697 梯田作者稿](R2-QUE-04-ORCHARD-OWN-TERRACE-VISIT.author.json) 只定义怎么显示本人本访两处实查；实时水况仍另判，未注册、未接章账或磨轮。

> 上轮子项交接｜[#697](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/697) 本人同访两次观察只为未接作者投影，没开固定章。 仅静审，未运行。

> 16:01 子项交接｜同访 H/F 有本人各自提交的原记录，现时水况另判；本访实查候选不等双磨，未注册固定章。 仅静态复核，未运行。

> 普通 V1 局部已合：[#678](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/678) 原绯樱完成台词分清镇西南矿工营地与正南姜饼糖屋，不改任一地区入口。未运行。

> 留待审：[#661](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/661) 绯樱隔离练习需先在 W1 领本人原具，再用同一次未签借具读 W4/W5；正式当班与交通均未接。 未注册，不计本人正式任务完成。

> 交接｜夜窑原札记→回页听证只读候选留私有；旧批准不含此读者，不投产、不调用。原签发、原听证和归灯均不修改。 仅静态源码核对，未运行。

> **当日双磨子步**　干湿对照后到 M、N 核本人同日同访的两台制动原单。原[试转](R2-ORCHARD-MILL-RACES.md)只记水和制动，不能替代 [#786](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/786) 另行批准的真实进料、磨粉与秤单；两者均未运行验收。

> **旧访请求判定已合**｜[#582](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/582) 仅明确拒绝同本人同装配的已确认旧访请求，不返旧读数、不写入或计章。 仅静态复核，未运行。

> **已接个人观察子步**　受信田版在同访核[干阶与淹线](R2-ORCHARD-GATE.md#同一访次的干阶与淹线)。这两张原单不提供磨轮或实际负载。

> **子项已合**｜[#570](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/570) 只在本人《第二份甜点》成功后引导再与脆脆聊；不改已接任务优先级、材料或奖励。 仅静态复核，未运行。

> **普通 V1 海叔原回执已合**｜[#561](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/561) 旧口信实交后且下一步确实轮到本人终章才提示留下。其他口信与原发奖优先不变。 仅静态复核，未运行。

> **普通本人续信提示已合**｜[#249](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/249) 真交第一封后，同一收话人若还有本人已接信就先提示再聊，不交第二封；[#253](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/253) 团团的原托话指向草甸东北木阶。不改奖励、地图或正式河原。

> **普通货架手机子项已合：主线代理（sol_story）交件、战斗代理（sol_combat）静审**｜[#231](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/231) 普通原柜旁只接本人目录和单件订单，真实回执才确认，不计固定差事或正式河原首磨。

> **普通商人衔接只读复核：主线代理（sol_story）**｜本人固定差事已有真金币；核普通玩家如何在真实柜台选未拥有的现货。未新增菜单、售价或正式河原入口。｜2026-12-18 13:38（UTC+8）｜基线 `5016fb5`。

> **普通键盘交互旁支已静审：主线代理（sol_story）交件，经济代理（sol_economy）复核**｜按住 T 不算再次找居民交谈或交差，已由居民接过的重复键也不会掉进使用道具。重新按 T、无居民时使用物品、触屏不改；不算河原交托已接。

> **普通固定差事显示子项：主线代理交件，已静审**｜交差未成的当前服务器说明显示在同张本人差事卡，不被一次飘字抢掉；不改材料、真实发奖或当前状态。不算河原真实磨坊。

**把首次双磨交托记在河原本人章** · [认领与原范围](R2-TASK-BOARD.md#r2-que-04) · [总索引](R2-EXECUTION.md)

**先读**　[r2_campaign_book.ts](../shared/content/r2_campaign_book.ts) · [orchard_valley_scene.ts](../server/src/world/chapters/orchard_valley_scene.ts) · [r2_creek_orchard_campaign.ts](../server/src/sim/r2_creek_orchard_campaign.ts) · [r2_orchard_sugar_transfer.ts](../server/src/sim/r2_orchard_sugar_transfer.ts)

**前置与停点**　依赖 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01)、[R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)、[R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04)、[R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02)。先取得本人首次实际过界和固定任务分支，隔离旅程只用于比较顺序。

1. 按 `read-the-terraces`，本人从高岸门 G 进入，在同一次合法访次里对照干阶与淹线，并在 M、N 分别实读原磨负载。记录各自轮号和实际读数；历史轮号可用于续做，旧水况和负载不能代替本次实读。检查不发粮，不以 J 留种或 K 交托为前置。
2. 按 stage-two-loads 关联原 J 留种、两份加工料与本人固定批。分别追水阶试磨和高岸押运的前置，核两秤来源、实际投入产出与批的保管变化。
3. 按 first-mill-load 在 K 核实际到岗者、本人交托、复称与原批接收。写本人章记录并向后续提供来源引用，交通和奖励另判。

- **正例**　本人查完一台后可沿原路撤出；复访保留已查轮号作为提示，赴原台复测并补另一台，在本访凑齐两台实读与干阶／淹线后才完成首次检查。后续实做后可查询原 J、两磨、K 同一链，重交不再扣。
- **反例**　同台读两遍、他人货、普通补粮单、旧批同量、无岗公告均不得顶替固定首磨。
- **交件**　交三个固定节点的证据与恢复表，给 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 留原批查找方式，不发通行票。

## R2-QUE-05

> [绯樱外梯与 W1 练习作者稿](R2-QUE-05-CRIMSON-OWN-EXTERIOR-AND-W1-SIGN.author.json) 只描述原隔离两台检测、本人确认与签练习的顺序；非真实信件、正式岗位或任务结算。

> 上轮子项交接｜[#720](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/720) 绯樱两台、外梯与竹架签回仅练习说明，不算真邮递。 仅静审，未运行。

> 上轮子项交接｜云缆两码头和回撤标的文本候选已交；原预演跨访读牌不能算固定章。 仅静审，未运行。

> 待实施｜河原首播后可从原干路回去；安全回程、同档可续和本人在 J 受理不是正式结章。各自需要原证，见[首磨节奏](R2-STEPS-ECONOMY.md#r2-eco-04)。没有真正逐粒、双磨与复称，不提前过章。

> **普通终章接续子项已合**｜[#636](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/636) 同房本人《最后半个音》真交且奖励成功后，只有原队列确实轮到本人《神殿里的笑》才在同现有面板提示；已有支单不跳，不代接、不代交也不发下一奖。仅静审，未运行。

> 13:30 交接：普通本人终章显示原下一步已合 #636，不替本人接单。 未运行测试。

> **夜窑原实箱交接已核，归灯和入屋未交**｜原 K2→K7 实放、本人 K4/K6 与回页检验仅隔离原册，不能视作具时间的真实灯。W2 仍无入屋回执。 仅静态复核，未运行。

> QUE-05 执行中：剧情｜真实固定任务的下一本人事件｜12 月 21 日 10:08 北京时间｜基线 `63ca3bfcaeb1e716f61c95d2a1ddff429e21e282`

> **普通 V1 子项已合**｜[#542](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/542) 樱粉完成后明确云白要先完成云海的《呜，归位》，给绯樱汤屋到云海码头的原陆路。 仅静审，未运行测试。

> **执行中 · 故事 `sol_story_1308`（12月20日，基线 #500）**：绯樱或夜窑择一交可复接的本人固定任务；队友可协作，不可代写章账。 仅交可审候选，不计运行验收。

**分别核实 W2 入屋与 K2 归灯** · [认领与原范围](R2-TASK-BOARD.md#r2-que-05) · [总索引](R2-EXECUTION.md)

**先读**　[crimson_windpass_scene.ts](../server/src/world/chapters/crimson_windpass_scene.ts) · [night_kiln_scene.ts](../server/src/world/chapters/night_kiln_scene.ts) · [r2_night_kiln_shift_story.ts](../server/src/sim/r2_night_kiln_shift_story.ts) · [r2_campaign_book.ts](../shared/content/r2_campaign_book.ts)

**前置与停点**　先取得各自候选和 [R2-WLD-03](R2-STEPS-WORLD.md#r2-wld-03) 的实地版本。两项独立交付，无正式房间保持关闭，不改全章状态。

1. 风廊从 W0 经借用点走到 W2。用同一人的原生移动与门内落脚区分经过门边、碰撞滑开与真正入屋，只记避风子步。
2. 夜窑从 K2 本人借灯记录追到同一盏灯、同一借单、原岗位与本地有效期限。按实际交还时刻判按时或逾期，不依靠客户端时钟。
3. 分别列出掉线重入和重放。只更新避风或借还标记，不写 W4/W5 相位、K4 通风、手册、后区门或章末。

- **正例**　A 真实进入 W2 可读避风记录。A 在限期内归还原灯可读归还记录，重放不再还灯。
- **反例**　擦门、站外点击、B 代还、同型替灯或超时均不产生相应有效子步。失败仍能走安全退路。
- **交件**　交两份独立的触发位置、动作来源和未推进节点清单，可分开复审。

**QUE-05.K2 · 把原灯带回来（制作卡，待接）。** 萤叔仅在本人值班时说：「灯借你认路，不是下深井。到回井标看看，再把这盏带回来。」玩家在 K2 `(25,28)` 的原柜选择借一盏，经 `(25,13)` 到 K4 `(38,13)` 看撤离标，再回原柜交同一盏；可提前折返，也可经 `(25,22)` 撤到 K0，不以归灯开门。完成归还不等于通风、修灯、读数或章末。
- 原单绑本人、同档同代、原柜与原灯；队友能带路，不能代还。已核同一时钟刻再判按时；建议窗口 4 分钟，尚未确定。逾期照收原灯，只记归还，不记按时进度。提交不明先查原回执，不重发灯。原牌和路已存在；目前只有隔离内存借还，必须先有获准原房、真实物件库存、可信逻辑时钟和独立回执，才接正式动作。

**QUE-05.W2 · 汤屋避风西北门廊（候选）。** 只在独立新版将 `(36,35)` 设为门槛，`(36,34)` 设为室内第一落脚，`(35,34)` 留掉头；从原干脚 `(36,36)` 接入，不动石灯笼、通 W3 的廊或原返程。仅在获准本人原生移动全身进门时记一次；窗外点按、队友进屋或重连直接落屋内不补记。未知只待核，不影响撤回、不签双钟。

## R2-QUE-06

> 当前候审：`sol_quest_1223`。正式原晨曦本人西门到溪湾首访、观察与接线是双静审候选，未合、未启用。D3 原本人备料、下游实读与证据闭合仍须完整复核，手机不开公水或托架，不发奖励，只退确认未用原架。统一图册的桶到公所由本路继续做独立本人章，不复用原 C1、旧组队进度或跨地形事实；无安装、启动或测试。
>
> 12 月 24 日 10:09 起续领。继续负责九区本人固定主线：真实本站动作写同档本人证据；组队、路过或其它版本不代章。 先做晨曦原桶到公所、本人溪湾原工作台和工棚牌，再逐区补本人场景；地图整包不随工作合入。

> 普通 V1 #785 本人终章返镇、#791 原生文件热章隔离、#797 确证坏包保护均已合。本人实际击杀贡献口径仍留候选，尚未改教程、奖励或队伍规则；当前任务路认领见 QUE-04／QUE-07。
>
> [#785](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/785) 已合：仅普通 V1 原生自开文件房同一本人真向海叔完成原终章，再实回晨曦镇见阿绘，才记个人收尾；无新奖励、旧档补记或支线改变。仅静审，未运行。
>
> [#959](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/959) 已合：只在原 #785 已确认海叔原报告、在晨曦原现场同阿绘真实会面后，沿原写者把这一人的原冷纪要从原报告已存推进为返镇已记，同一事务前后读回确认。未核真实保存时只记会面；之后本人再见阿绘可只查已存纪要，不重做。其余背包、原奖、原章、其他人物与正式跨区不动。仅静审，未运行。
>
> [#962](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/962) 已合：原纪要入账前确认同一 SQLite 的真实事务仍在，复读已存纪要前后也须确认原事务已结束。结果不明只报待核，不重复写入或结算，不动旧周期保存。
>
> [#791](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/791) 已合：真实普通自开文件房按该原世界与原房状态隔离个人固定任务热账，避免不同真文件同房名和同 actor 串读；原 NPC 状态、Boss 见证、长短存档与终章共用此房范围。原冷包、奖励、组队和其他模式不改。仅静审，未运行。
>
> [#795](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/795) 已合：溪湾内部未开放队伍对账前置，仅凭各本人原准备、原工作回执且不同人不共用工作号；提交人须同一原活访，等价工作另核真公共水，才在原事务记账。未证队员不推进；无真实组队工作生产者或入口，原单人、旧回执或奖励不改。仅静审，未运行。
>
> [#797](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/797) 已合：仅真实普通自开文件房的本人原冷整包确证不可读时，固定差事和原包导出保原字，不将坏包当真空发奖；纯闲聊、原未持冻结的合法旧包、真空及其他模式照旧。只有真实规范包且原冷热协调才解除。仅静审，未运行。
>
> [#801](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/801) 已合：溪湾首次真实滤板安装及河岸签收，真本人同本访原工、原水版、地形与帧在原实际成功事务内记可选私证。旧工不补，签收不等于早先河狸搬运同访，未知不改变原单人。无实际组队入口。仅静审，未运行。

> 已合静态窄切｜[#769](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/769) 已合：同一个已归原 NPC 对话的真实 T 按键，在离开 NPC 后的重复输入不再改用原道具；新按、触屏与原服务端不变。仅静审，未运行。 整卡未勾。

> 已合静态窄切｜[#765](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/765) 已合：原普通本人真实越区的原 FIFO 队头与同真实 raw 连接主动离场、#755 实空包俱可证时，只在原离场存档保原个人第4步。非队头、其它退出或未知原样，不改热账和原授予。双静审，未运行。 整卡未勾。

> 已合静态窄切｜[#754](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/754) 已合：若本人真实首镐交付却漏过已接画面，同欢迎原回执与当前真任务账、包及实地图俱确认后才恢复原黄铜采集目标；不代采、不改任务/奖励。仅静审，未运行。 整卡未勾。

> 上轮中断：`sol_quest_1050`｜12 月 21 日 18:30 轮触及原生额度限制，未交付该子项。

> 上轮子项交接｜回页三段终章仅作者稿：本人实原工单、授权交付、真归镇；没接固定章或落地。 仅静审，未运行。

> 留待审：任务代理｜回页南线先读本人原南条再自己落一笔首案；不拦原路撤退，后续潮盐原册与本人真实来向未接。潮盐固定水量仅隔离脚本，不改现场水量或地形。｜静态复核，未运行。

> 执行中：任务代理｜普通冷入席前识别不可解任务／背包账并保原记录｜12 月 21 日 13:00 北京时间｜基线 `80b5204ca03eddb515e154085aba8f34c79b8fcf`

> **潮盐、糖汐隔离原件已核，正式链未接**｜两地无直连；糖汐真收货需要河原 J 原五粒分账、两磨实出与 K 同人原批交托，不能靠已知台面或普通入包记录补章。 仅静态复核，未运行。

> **十二月二十五日：独立地方本人章，三处源码候审。** 晨曦在独立候选版由本人各到两个实体水源的干脚亲读，再在原公所对照已读值，将自己的原因判断记入本人档；判断不是水变的结论，不借原 D0、西门或队友，尚待真实选用宿主。绯樱由本人先读竹棚，再各于原世界钟对应时窗操作低处双脉与高处三脉，最后回棚对照；同一地方房的旗台、原木工和原居民宿主源码候审，与原 W0 往返和 W2 各自独立。糖汐在同一地方房由本人从派工台实际走完低沟、北退流口、返派工三段，在两处独立静态原水槽各取一次实际读数；返桌只给自己复核已读数值并记账。本地四麦、两磨、一炉是独立工单，不能代此章，也不能代护送验货或河原真实运抵。三处均未合、未选、未装或运行，无公共水、交通、通用入口或奖励；两大整包继续暂停。

> **潮盐原同人链核实，正式房待接**｜T5 实收、T7 原联、T2 原册和 T10→P1 本人原访不能相互替代。隔离演练不等于正式章。 仅静审。

> **河原个人章待接**｜北门继续只认本人原见证及受信来向，不能当河原接单；本人可在受信田版对照干湿，两磨独立实际进料及动力还无读口。 未运行测试。

> **七处普通口信衔接文案已合**｜[#318](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/318) 七处普通交接提示已合：四条主线和三跳邮路改为明确先领到再出发，老浆改写实际金穗农庄。门槛、团队、路线及奖励不变。

> **普通发条遗迹的接信顺序已合**｜[#315](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/315) 发条遗迹交完黄铜后先回嘀嗒领《灰不信》的口信，再到发条考古营附近找灰。不改任务、人物位置或奖励。

> **普通溶洞口信顺序已修**｜[#304](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/304) 萤光溶洞完成出示差事后，提示本人再同蘑宝接《嗡，归位》，再往南到原矿工营地找岩心；任务条件和奖励不变。

> **普通旁观者进度串记暂缓**｜普通固定狩猎目前按近距经验名单记，旁观者可获进度。要用本人接受、共战和同怪实例真实扣血；延时技能无本人证据。旧 V1/FND189 不动。

<a name="ordinary-personal-hunt"></a>

### 普通草甸本人固定狩猎｜第一可交付切片（设计，未接线）

普通 V1 第五步如今按近距经验名单写进度；旁观者可能获记。保留旧 V1 / FND189、经验和掉落，不从这些事件反推本人完成。首片拟另立一条普通草甸固定委托，沿原居民交互与任务卡：本人接取、对同一原生野怪实战、看到本人完成并交付。团团现有差事不覆盖，R2 不借此开放。

- **本人接取与共战**：原合法站位；存档/世代/本人/固定任务键/已接定义版。每个同伴都须本人接单并明确同意本场；冻结参战版本，不以距离、旧赛局队伍或队长报名代替。
- **只认证实贡献**：首片只认原生授权近战的正实际扣血。同一世界生成世代、活怪实例、本人当前身体与接受版必须吻合；在原生确证死亡时封存本场参与，不限最后一击。技能延时、环境伤害和灼烧尚无本人据，不冒计，原战斗仍照常。
- **进度与交付**：将本场死亡证与各适格本人的进度同事务保存；原任务卡只显示本人。原居民由本人交付，真放不下时保留资格而非假已领；未知只读原幂等回执，不发第二次。退队不撤已经落账的个人进度。
- **正式验收前置**：需现有实际客户端可达动作、持久个人接取与原生怪/人体世代以及本人冷读。两人同意并对同只怪实伤应各得一次；旁观、迟入、打另一只怪、无任务或身份、离场撤权、新进程同号怪均不得领。原本人重连可续未完成步骤，未知不得冒成功。缺证就保留未接线；这一轮不运行测试。

> **普通 V1 两条差事指引子项已静审：世界地形代理（sol_world）交件，战斗代理（sol_combat）复核**｜钱串回话后先本人回邮差领信，再去西边找禾子；团团收草后则先再和团团接托话，再找阿呆。只改原完成对白，不跳本人接差、移动或交付。

> **普通任务提示子项：主线代理交件，已静审**｜只可交动态悬赏的居民用蓝卷轴，固定差事仍用黄问号，手机原悬赏板内区分图例；不改变任务归属、权限或领奖。

> **本人 D1 补登已合 #157**｜不重新扣料；退款 A 再装 B 缺历史队伍负证，暂缓纠偏，不影响 B 已付记录。**执行中：主线代理（只读）**｜普通怪固定任务识别真实参与；独立 Boss 正贡献窄修 #159 已合。｜2026-12-18 12:31（UTC+8）｜同步主干 `f7435de`。

**分章串起三条因果链并回到晨曦** · [认领与原范围](R2-TASK-BOARD.md#r2-que-06) · [总索引](R2-EXECUTION.md)

**先读**　[R2-CAMPAIGN-PRODUCTION-SCRIPT.md](R2-CAMPAIGN-PRODUCTION-SCRIPT.md) · [r2_campaign_book.ts](../shared/content/r2_campaign_book.ts) · [DESIGN-R2-MAINLINE-SPINE.md](DESIGN-R2-MAINLINE-SPINE.md) · [DESIGN-R2-REGIONS-SWEETS-CLOUD-FINALE.md](DESIGN-R2-REGIONS-SWEETS-CLOUD-FINALE.md)

**前置与停点**　按下表一次交一个明确场次，先核 [R2-QUE-03](R2-STEPS-STORY.md#r2-que-03)、[R2-QUE-04](R2-STEPS-STORY.md#r2-que-04)、[R2-QUE-05](R2-STEPS-STORY.md#r2-que-05) 实际覆盖部分及对应地理和经济端口。不存在的原件、正式设施或通路列缺口。

1. 从 r2ChapterOrders 按区取固定 ID、前一步、合法替代与回访条件。为每场写来源动作、上游记录、可接人、失败退出和本人重入点，勿把三地强制排成串行。
2. 依次实现每条关系的两端，章与章交接用同批、同信或可核版源。提前到前庭只准看已开放内容。不同来源不能合成一个伪事件。
3. 三条关系齐备后核真实地方控制变化，再由本人走回开场桥栏读水线。首记与可重复尾声分开，重返世界保持可玩。

- **正例**　换序推进，任一支完成可先走已接相邻区。终局后重登仍能返乡、再访且不重复封赏。
- **反例**　三件同名物、三张独立日志、他人结局、练习继电或只到前庭都不能结案。无 Boss、无家庭也有正常路径。
- **交件**　逐章交固定 ID、来源与恢复清单，最终交三条关联证明、地方改班和本人回桥记录。

### QUE-06 分章交付顺序

| 独立交付 | 先取的事实 | 本次交出与失败续点 |
| --- | --- | --- |
| 晨曦、溪湾 | 实际班次、返程书签、本人出工 | 分别核开场桥栏和下游读尺，缺见证从水尺接 |
| 河原 → 糖汐 | 原磨批或符合脚本的维护批 | 从 [r2_orchard_sugar_transfer.ts](../server/src/sim/r2_orchard_sugar_transfer.ts) 追封签、货况、保鲜和对站实收，拒收回原批处置 |
| 风廊 → 云缆 | 两岗各自有效且不同的班次相位 | 从 [r2_wind_cloud_dispatch.ts](../server/src/sim/r2_wind_cloud_dispatch.ts) 追同一工作信出库、双站交接与回信，停运保管原信 |
| 夜窑、潮盐 | 夜窑原章程版源，潮盐旧发哨与独立收件簿 | 对读 [r2_night_kiln_shift_story.ts](../server/src/sim/r2_night_kiln_shift_story.ts) 和 [r2_salt_tide_beacon_story.ts](../server/src/sim/r2_salt_tide_beacon_story.ts)，缺答留空，现代往返信标另记 |
| 回页 → 返镇 | 三链关系、中央改令版源、地方实作 | 对照 [r2_clockwork_archive_relay_gallery.ts](../server/src/sim/r2_clockwork_archive_relay_gallery.ts) 的练习范围，缺正式联调则停在查阅。获准后核两站可异步运作、本人回桥，尾声自选 |

### 九章个人任务｜接取、动作、完成的接线分工（设计，未接线）

先给每章交一个可核的本人步骤，不把九章任务表直接接成可点击的入口。[`r2ChapterOrders`](../shared/content/r2_campaign_book.ts#L134-L145) 提供作者固定键、章内前置、合法回路和下一步；它不是接受或完成凭证。现有 [`r2_fixed_quest`](../server/src/quests/r2_fixed_quest.ts#L157-L190) 只认 `creek-bay-first-return`，不能用别章作者键替换这个常量，也不能把一个溪湾章实例当成四个已接目标。

- **分项 1**　**总装：只给当前席取事实。** 先从已安装的可信宿主核同一个实际存档、世代、内容版、区域和本人当前访次；提交前后状态不明、外层事务在途、访次旧或对不上即停。合法换图不新造任务身份；重新入席后只用当前席查原历史，旧凭据不能继续做动作。现有只读许可仅限已批准隔离房；不为读取而创建房或开表。
- **分项 2**　**玩法／经济：一项只交原动作所证。** 本人已接的依据来自原受理动作；随后动作要核实际身体、原设施、工单或原批 owner 与先后关系。地方已修、水尺此刻正常、背包同名物、通用“成功”、旁观或组队名单都不能代替实际本人步骤。封签、拨盘、秤和收件是不同来源；缺一项只交剩余步骤及安全退点。
- **分项 3**　**主线：在现有账上核一次，不新写完成账。** 先按同人、同固定目标和原接受版接上本人动作，再按原生终态证认完成；回读同一原证只返回原事实，不重做、不补材料、不加功劳或奖。还缺本人确认就标待确认；源未加载、拒绝或读取异常标待核，不能当未做。若源只有局部状态、不返回原受理／结案号，只可逐字义显示局部事实，不冒认通用完成。同行可带路、保管或操作其本来被授权的站点，但 A 的接取、目击、提交不写到 B，B 自己留下的旧进度也不因退队消失。
- **分项 4**　**界面：先接已有真正读者。** 在现行普通 [HTML 入口](../client/index.html#L214) 与 `main.ts` 未找到上述低地本人状态的正式消费；[溪湾只读卡](../client/src/ui/r2_creek_history_card.ts#L75-L121)是专用组件，不是开门或发奖。[#906](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/906) 已补实际服务端分支：同一当前真人连接和席位前后核实后，才投影本人 D0/C1 原已提交下一步；只有确是当前本人席但原账未能核实才可显示“待核”；没有当前授权不产生卡片消息。[#910](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/910) 把该读源接到手机有限消息格式和可清除的只读卡片源码；[#914](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/914) 已合正式原晨曦首访触屏操作源码：地图、站位与设施从当前原生房读取，服务端按本人即时位置用原碰撞步进，依原动作看桶、公所确认、选邮班、领／退／交封笺、读灯与存书签。不含工坊动作、跨区、溪湾写动作或奖励。[#918](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/918) 已合正式原晨曦可选承载源码：核本地账号与同档原角色后，仅经真实当前同源连接发送本人原画面和进度；页面收到相同席位的首个真实画面后才接受触屏。动作结果不明时停在当前，不重发；真实断开后才允许主动重进。[#921](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/921) 已合私用 HTTPS 监听与原晨曦登录页源码：原已配置账号成功登录才转本人正式页；直接连接、原房和本人写档核对保持，未新增跨区权。真实账号、证书、端口、依赖锁或浏览器产物未配置；未绑定、开启、运行或测试。 [#946](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/946) 将已核实同一原物理连接、本人原席的晨曦首访／溪湾第一访现有阶段对照 #944 七张作者卡；只供内部读取。水桶不补第二个实水样，折页不代西门实到，团队原工另列，公共水况不代本人。不能核实原章就留待核；不新增动作、章账或手机推送。

| 可分派的首块 | 已有原事实；接正式前还要什么 |
| --- | --- |
| 晨曦 · `first-shift` | [本人的邮站原链](../server/src/net/r2_dawn_opening_room.ts#L103-L131)：选 postal 并非已领，`holdingPostal` 只证托管，`shift:postal` 才证桥头收件；[现成只读口](../server/src/net/r2_dawn_opening_room.ts#L157-L170)不另给原收件事件号。缺个人接受／收件引用和真实玩家读者；书签不证明跨区，工坊不可用不改名成多一条完成路。 |
| 溪湾 · `return-water-witness` | [既有 `ownHandoff`](../server/src/quests/r2_creek_bay_chapter.ts#L370-L392)核真实同房同访次的本人、外层事务空闲、本人的合格出工，以及[同一次 `witness:minimum` 事件在固定任务账和本人章账的两份投影](../server/src/quests/r2_creek_bay_chapter.ts#L190-L213)。公水和队友不能代签。正式只读另获批准后才接本人界面，仅显示这一步；不调用 `witness`、不借隔离 D2，也不给通行或奖。 |
| 河原 · `first-mill-load` | [现有地方粮单](../server/src/sim/r2_orchard_local_grain.ts#L153-L189)由需求动态发单，且 `run(read)` 会处理到期，不当固定目标的只读消费。缺 J 原粮批、本人真入磨／出秤和 K 原托管收件串成同批；先交这三个实际来源。 |
| 风廊 · `split-shift` | [W8 原练习记录](../server/src/sim/r2_wind_cloud_dispatch.ts#L110-L118)只保上下两种示教旗形，不保当班时读数。先由两个真实岗位分别产有效时窗，再对读不同相位；过外梯或带样信不能代两窗。 |
| 夜窑 · `shift-manual` | [K6 原手册与验收联](../server/src/sim/r2_night_kiln_shift_story.ts#L301-L327)在本人已安全返回后各读、再本人存。读原件本身记内存；只读许可下不能从未读状态补作业。须把两份独立原件的来源与版次接进正式本人回查，不从隔离存条推事故原因。 |
| 潮盐 · `answer-the-beacon` | [原双塔拨盘](../server/src/sim/r2_salt_tide_beacon_story.ts#L224-L276)中对岸帮手实答与发送人亲自核回是两份事实；[共享试单阶段](../server/src/sim/r2_salt_tide_beacon_story.ts#L135-L148)不能代 `ownWork`。首块先锁同本人同试号的陆塔回读，不把当代试信当旧事故档。 |
| 糖汐 · `preserved-delivery` | [现收货回执](../server/src/sim/r2_orchard_sugar_transfer.ts#L92-L119)只证本人这一练习批，不能当正式收货。下一块锁 K 原磨批、同封签、真货况及合资格收货席；未经原批核答不结。 |
| 云缆 · `pass-a-real-load` | [两站原练习签复](../server/src/sim/r2_wind_cloud_dispatch.ts#L120-L178)能核这位持件人和这一趟；它是内存练习。下一块要原信从风迎站出库、原合法托管、背风站实际停靠和签收；帮手的动作不替本人签，不把空箱或核指南当交信。 |
| 回页 · `coordinate-three-lines` | [前庭原册](../server/src/sim/r2_salt_archive_case_passage.ts#L270-L281)只能回看已存案线索；练习继电不证明三线真实联调。先核三条独立来源与当地实际可接、可拒，随后才验地方改令与本人归镇，不能以同时亮灯补齐。 |

**先验晨曦、再复用。** 在已获准安装内只看原流水：A 正常有 postal 收件，重复读取只显示原收件；B 同住一房、看过灯或帮找路，只看自己的受理与托管事实；B 合法退回未交笺只显示未交。断开再回时以当前席核本人已保存的原记录；未核与未完成必须可区分。这个切片不调用动作、不新落库、不计算参与或发奖；缺真正消费方即停在核源卡，不测试、不开放入口。

<a name="que-06-archive-south-reply"></a>

### 回页前庭南歇脚台｜退信原条与本人对照（隔离原作业，未接正式）

- **到原台，不拿样页抵。** 在[已装的回页案卷版本](../server/src/world/chapters/kiln_archive_case_scene.ts#L15-L39)内，由实际来岸 P0／P1 到公示脚 `(16,20)`，沿[南回廊](../server/src/world/chapters/clockwork_archive_scene.ts#L12-L28)经 `(24,20)` 到南歇脚台干脚 `(24,26)`，读旁边 `(23,27)` 的 `#516` 退信原条 `relief-post/rejected-reply-slip@1`，不是另一边的 `#522` 灯。可沿本次来路撤回。南条写的是收件时格关闭、退件理由「不在同一个清晨」；别拿公开教学样页、北台原簿或现代复练代替。
- **拿两边原件才对照，只记它们各自所证。** [现有内存作业](../server/src/sim/r2_salt_archive_case_passage.ts#L167-L184)须由本人读潮盐同一轮的陆岬发信联和岛塔收件联、签成同一本人原册，再在已装版本真正经 [T10 回 P1](../server/src/sim/r2_salt_archive_case_passage.ts#L112-L138)带回。在[原公示台](../server/src/sim/r2_salt_archive_case_passage.ts#L206-L223)核本人已存案且确读南条；首选北台的人也能补读南条，不改第一条线索。潮盐两联只证陆岬发了圆环哨、岛塔看见却未获准回哨。把南条另摆一侧，同日／同事件一栏留空：现有证据不能证明相同，也不能据此证明不同，不能归责或报今日设备已开。缺本人原册只停在自己的案卷，待补，不并案。
- **只读复用与落笔分开。** 仅可在已明确获批的隔离房、已核同一本人和本次访次，用[现有 `caseBook`](../server/src/sim/r2_salt_archive_case_passage.ts#L270-L287)查看原已读线索与本人原回条；它不返回两地对照札记，也不承诺断线或重启后可找回。[`openCase`、`readOriginal`、`fileLead`](../server/src/sim/r2_kiln_archive_case_arrival.ts#L311-L334)会改内存；`fileSaltReplyNote` 首次会写札记，`holdHearing` 可写听证，均不以只读许可触发。过期、缺件或结果不明只回看已证内容，不替另一位本人开案或补签。
- **回看不是通章。** 正式接岸及返镇尚未接；隔离来路、原退信、对照或继电练习均不填正式章记。将来真正授权的同档本人返到晨曦桥栏后，可自选翻阅原证，不代替[三链联调、地方真控制和本人实际返镇](../shared/content/r2_campaign_book.ts#L129-L132)，不另出奖励。

<a name="que-06-d2-own-preparation"></a>

### D2 原件签收后的本人准备（设计，未接线）

现有许可仅限指定隔离房只读复用，不授权新增运行时写入。下列方案须另获批准才可接线，不开放普通 R2 入口。它只拟补 [固定目标 `creek-bay:prepare-a-route`](../shared/content/r2_campaign_book.ts#L21-L27) 的邮路准备，不是结章或领奖。

- **分项 1**　**前置与原件。** 核同一打开的库和存档世代，[当前已授权座位与真实身体属于同一人、同一访次](../server/src/net/r2_dawn_creek_formal_host.ts#L144-L158)，且[本人仍已接 D2、未撤回](../server/src/net/r2_lowlands_runtime.ts#L104-L125)。重连先由宿主重新核验当前访次，旧凭据无效。只认[同人同批原件在 U 提交为 `received`](../server/src/sim/r2_creek_formal_post.ts#L104-L136) 且未被[回收或退还](../server/src/sim/r2_creek_formal_post.ts#L159-L190)；P 领件、J 盖章和公水已通都不够。
- **分项 2**　**只补准备。** 获批后沿[已有本人续记入口](../server/src/net/r2_lowlands_runtime.ts#L361-L362)补缺失的 [C1 准备记录](../server/src/quests/r2_creek_bay_chapter.ts#L471-L479)。在同一外层事务核原件和本人仍有效的接单，用[原唯一事件键](../server/src/quests/r2_creek_bay_chapter.ts#L231-L239) `["fixed", actor, "prepare:d2-formal:<seq>"]` 去重，再核固定任务和本章两份本人准备记录一致。同证重读原结果；异批或当前续记资格已撤不补记。提交未知先读原账，不报成功或重发动作。不重领、重签、开闸或自动发奖；不能用[开闸的重试路径](../server/src/net/r2_lowlands_runtime.ts#L319-L331)替代已通水后的补记。
- **分项 3**　**待验收。** A 已通水，B 的 U 原签已落库但章记没确认：B 重连后只补一次自己的准备，A、原件和水尺不变。C 只到站、仅盖章、拿他人原件或持过期访次均不推进。本人出工、见证与真奖励仍另核，已有[奖励意图不是实发回执](../server/src/quests/r2_ch01_progress.ts#L293-L315)。本节不改归还、撤权、换线、库存或跨房；未运行测试。

**糖汐地方固定 · 给晚班留一处干脚（候选，不代主线）。** 可可在原派工台发本人卡：「别搬箱来试水。替晚班找一处能站稳、也能原路退回炉边的地方。」阴棚 `(58,17)` 或南干岸 `(60,47)` 二选一；本人站在原 #513 架旁，确认脚下干，向炉的第一撤格 `(57,17)` 或 `(59,47)` 真能走才记本人回执。失败退回本人已确认的干脚。不借公共样箱，不能代签；晚到可以亲做，断线只查原回执，不写货况、双水尺或章末。

**回页本人对照札记（[#524](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/524)，任务数据）。** 先保留夜窑等回铃与回页北簿四栏写「清晨」两种事实，不推断谁下令或实际同刻。只读本人原受理下已核的原札记；潮盐两联和本人当代工单仍分别核收，单凭札记不认固定步、下一步或结案，不扩大已有隔离只读许可。

## R2-QUE-07

> 执行中：`sol_quest_1223`｜[#795](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/795) 原出工对账、[#801](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/801) 原 D1/D3 同访实工证据，以及 [#854](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/854) 已合。#854 只限显式选用的新专库：两名不同本人分别同意并完成本访原 D1 滤板、D3 岸工，另一名有权玩家先做的原最低供水另核；两笔原工证和既有 C1 合记同根。取消只解工单，不重扣；每人仍按 [#852](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/852) 到原下游水尺签自己的见证。无通行、新奖励或普通组队；未装库、启用或运行。
>
> [#977](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/977) 已合，只修 #854 的新专库原工单。SQLite 事务状态不再只看程序内部计数：状态不明就不再写；同一提交人的原本人章节和双人工单都从同一专库复读确认。旧单人正常办理、取消和两名原成员查询旧工单不变；不把工单当个人水尺，不开公水、通行或奖励。未安装、启用或运行。
>
> [#860](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/860) 已合：原生存档房的 C1 早段，分别在原干岔、进水口用本人当前身体读现场原水；下游原值可为零。凭同一本人的原两处观察，在原路线台首次受理，只在原账真正提交并从空闲主库复读后确认，旧观察不覆盖。原换线、#852 下游水尺见证、#854 双人工单和普通入口不变。仅静审，未运行。
>
> [#863](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/863) 已合：C1 既有未开工换线只在原台、本人的当前访次与原库根事务确认。原未退邮件和工棚持料仍挡换线；离开原未准备 D1 时另核本人原首水／已装单。同线或已提交旧请求只回读，不重做。无新路、退料、撤权、组队、奖励或普通入口。仅静审，未运行。
>
> 原换线状态复核：普通导板真持料后 [#867](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/867) 已记本人的 D1 准备；原料退完不删除这一笔。D3 的本人 H 岸真勘查 [#890](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/890) 同样已记原准备。两条均保留原「未开工才换」规则；是否将来允许撤销已记准备另待产品决定。未装私滤架 [#952](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/952) 与未收原封 [#955](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/955)，以及 D3 未用枝架 [#1003](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1003) 的归还，都不自行补写或抹除准备，也不替本人换线。
>
> [#867](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/867) 已合：原 D1 #502 台实际返回本人的原持料单后，C1 准备只核当前本访真身体／原台、原同号 held 单和同批原两板、实际一松木及扎料；同一原章账真正提交后复读才确认。[#869](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/869) 将原台上下界纠正为读取实际地图，不更改站位、距离或权限。保留原持料结果，不重扣、不装板、不算出工、奖励或通行。仅静审，未运行。
>
> [#952](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/952) 已合：原已选正式双房的本人私滤架尚未装时，可回原 #502 实脚退自己原二板和同批扎料。正提交且同一本人实际读回各原料、一次库存修订和原单已退方确证；没有当前开水或线路资格也能退旧未用料。已装、未知、不是自身原批均不补退，不动原真实出工、队伍或公水；未启动或测试。
>
> [#1003](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1003) 已合源码：同一个真实当前正式溪湾本人，回原 D3 H 干岸退原未用枝架，已挂出仍未用、原已停放，或原河狸已回窝而旧搬运条件真正过期才可受理。只退原两板一绳；两原料批、旧交接、库存修订一次与原单撤回同一真实原生事务，提交后仍同本人回读才确认。已用、不是自己的批次或归属未知均不补退；不增公水、路线、奖励、手机动作或入口。未运行或测试。
>
> [#872](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/872) 已合：已用同一号原单完成本人准备后，在真实干控制台完成原 D1 装板，才以同一本人原首水、原单已装和同批物料已用证据写一笔原出工章账，真提交后读回。不会代开水或重复物耗，不算章末或奖励。[#873](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/873) 先识别旧缺准备或退换原单并交回原核法，只有真正同号才用这条新原材料核对；仅静审，未运行。

> [#929](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/929) 已合：原溪湾 D1 选石材时，准备和装板仅核本人从原(30,14)石料点领到的两件各一份的原批，同号原单实扣后两份均为零，来源和不同账本修订能查。不新增采集、地图物、开闸、入口或奖励；原绳和旧回补不变。仅独立静审，未运行。
>
> [#877](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/877) 已合：原 U 站实际承认本人、本访收到同号原件后，原库仍证本人唯一未召回的已收件，才写既有 C1 准备并在提交后复读。[#883](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/883) 已合：只在这个已准备的同号原件与本人的原水闸实际首水都确认后，以原两闸、真实水页、同本人和原账根记录一笔原出工，真提交才读回。退回、他人原件或单看公水都不代证；不重发、不重开水、不替签见证或领奖。真实物理收件／开水保留，#840 旧晚签复账、原重读和收退不改。仅静审，未运行。

> [#890](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/890) 已合：原 H 干岸的真实首次观察，核同一本人、同访同身体、原 9 格巢池和实际刚提交的原岸单，才写本人原 C1 准备。不是投架、通水、出工、见证或领赏；已有异号准备仍按原流程，#847 回补、#854 双人工单和 #886 已选南崖原样。仅静审，未运行。
>
> [#894](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/894) 已合：本人同号岸工已准备、原两板一绳确实用于原岸架、本人真开原闸并核实水与护巢后，才记原 C1 出工。公水另记，水回执不因章账待核而撤；#847 晚签回补、旧异号准备、#854 双工单和 #886 南崖仍各走原流程。未代本人水尺、全章、奖励或普通入口；仅静审，未运行。
>
> [#901](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/901) 已合：现有原两房原生存档的溪湾本人账，仅查当前同一人、同一访次和实身体、原写档者与本档已提交记录。真的没有个人记录才显示空；无法确认则待核。旧邮路事务、专版、已确认的原内存和原回补保持，不代签水尺、奖励或通行，不开普通入口。仅静审，未运行。
>
> [溪湾 D3 本人原岸观察作者稿](R2-QUE-07-CREEK-D3-FIRST-OWN-BANK-SURVEY.author.json) 仅描绘在巢池原干脚做真实本人观察和之后另办托管，不因选线／公水／看到河狸算出工。未注册。

> 上轮交接：任务代理｜溪湾 D3 本人护巢后第一原岸步骤，跟队友与公水分账｜12 月 21 日 17:46 北京时间｜基线 `7eb5a18a9e779ed8aafed59f2bf1d59ff0f3920c`。

> [溪湾 D3 路线作者稿](R2-QUE-07-CREEK-OWN-CURRENT-ECOLOGY-CHOICE.author.json) 只描述如何用原已授权本人当前路线索引显示所选，不登记出工、不暴露新的读口或换线权。

> 上轮子项交接｜[#717](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/717) D3 只记本人选择展示设计，没接公开读、权限或章。 仅静审，未运行。

> 阻塞：普通旧近距击杀会给个人狩猎进度，旧设计允许；不能用共享经验或在场当新本人参战凭证。

> **本人同号任务接续留草稿**｜[#607](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/607) 依赖 [#596](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/596)。确证本人原退料、或真实相邻首水的未托管调查换号才接新准备；原生动作写前核同号，已回真原单不重做。未补无凭旧稿或多跳，静审未运行。

> **普通手机子项已合**｜[#551](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/551) 阿绘《画集第一页》实际完成发奖才保留原指路和关闭提示；不把关闭当接单，其他卡、桌面不变。 只做静态复核，未运行。

> **联合候选待复核**　Codex 基于 #268 的 758fd41，分支 `feat/r2-que07-current-route`。请故事和战斗两路对照[当前路线、搬运与查库预算](R2-CREEK-D3-SPILLWAY-WINDOW.md#当前路线与河狸搬运)核即时失效、原批回滚、空闲与活跃语句。未开默认入口，尚无运行及性能证据。

> **静审中：主线代理（sol_story），正式快路停在前置**｜核原 C1 事务、现有索引及普通读取。临时投影缺真实唯一写者和即时撤权，不接河狸帧，也不替代最终开闸核对。｜2026-12-18 13:30（UTC+8）｜基线 `0f5e27b`。

**提供当前路线的有界私有读口** · [认领与原范围](R2-TASK-BOARD.md#r2-que-07) · [总索引](R2-EXECUTION.md)

**先读**　[r2_creek_bay_chapter.ts](../server/src/quests/r2_creek_bay_chapter.ts) · [r2_lowlands_runtime.ts](../server/src/net/r2_lowlands_runtime.ts) · [r2_creek_beaver_shore.ts](../server/src/sim/r2_creek_beaver_shore.ts) · [R2-CREEK-D3-SPILLWAY-WINDOW.md](R2-CREEK-D3-SPILLWAY-WINDOW.md)

**前置与停点**　只交 C1 服务端私有读口。先与 [R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 确认查询输入、失效时刻与未知返回。未接入快帧前不声称解决性能。

1. 沿 ownsRoute → readOwn → replay 找出按档读取全部事件的路径。列出 accept、switchUnstartedRoute、离场、换连接、撤权和旧存档恢复时路线从何而来。
2. 在真实选线事务内同步可按人精确查询的当前记录，按档、世代、本人查并核当前访次与席位。旧档补齐只能在受控恢复时对账。无权、缺行、版本矛盾与读失败均不能授权。
3. 交只读调用约定，列出一次读取的查询键与访问行数上界。核旧事务回滚不会泄漏新路线，换线提交即失效。把授权与原工单历史分开，不以正结果缓存或扫描历史兜底。

- **正例**　同一人从生态合法改选后下一次读立刻失去生态资格，重新进入只按当下有效状态判定。
- **反例**　换人同名、旧访次、撤权、未知库结果都不返回可开闸。档案增加历史事件不应增加每次判定的扫描范围。
- **交件**　给 [R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 交私有读口签名、对应写点、查询上界、失效矩阵和未接调用点。
