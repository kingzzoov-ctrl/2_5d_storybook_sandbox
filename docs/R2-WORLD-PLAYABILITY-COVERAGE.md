# WLD‑06｜九区世界、线路与玩法覆盖

从 [#362](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/362) 的首版静态核对续记，现况以正式分支 [#924](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/924) `5def393be85e6626571d7c16e154f962c8701d89` 为准。下文是源码与交接状态，不是实机、体验测试、正式验收或发布记录。没有新建专库、启房、开门或改动任务勾选。

## 怎样读这张表

- **受信装配源码**：已合真实原生房、本人身体、存储及已有流程；必须明确选版、由可信宿主准入，并不表示已经安装或可用。**已合可选专版**：仅批准的独立范围合入，旧版、通用登记、普通入口不随之启用。
- **未批准候选**：已有候选源码并独立静审，未合、未启、未运行；只读地图、隔离演练和作者文件仍是另一类交件，不能带来同档运输、写口或主线进度。
- [通用区域登记](../server/src/world/r2_production_regions.ts)仍为 **9 个区域、3 个受信可登记版**（镇、溪湾、河原），[正式首章登记](../server/src/world/r2_region_content_registry.ts)仍只列晨曦和溪湾。[#845](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/845) 的独立河原专版只允许报告局部里程碑，不扩登记白名单或补整章。**普通 R2 入口仍为 0/9。**
- [#756](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/756)、[#760](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/760)、[#763](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/763)、[#768](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/768)陆续补入真实作者地形；[#781](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/781)还汇入[后五区同源地图与封存读回底座](R2-LATE-SEALED-NATIVE-TERRAIN-MANIFEST.md)。有可读地块不等于已安装、入席、过门或有本地任务。普通 V1 的旧世界与差事仍可作参照，但不供 R2 个人原件、来向或批准凭证。

**统一地图单列，未计入下表已合栏。** 同一原生图的九区 8 条双向步行边已过双独立静审，其中 7 条对应原 16 项接缝合同；新糖汐支路只达内陆，不是靠泊、运输或原航线交接。用户已要求暂缓整包合入，保留候选优先做各区本人章与原设施。未合、未装房、未启用或测试。手机与原席暖回、真站所读取分开候审，不改普通 R2 入口 0/9。见[世界执行卡](R2-STEPS-WORLD.md#r2-wld-03)。

## 九区现况与下一张地理卡

| 地区 | 正式分支当前所到范围 | 独审候选与待做的真实地图/业务 |
| --- | --- | --- |
| 晨曦镇 | **受信装配源码。** 原镇房与晨曦本人开篇；[#826](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/826) 只追回本人的既有木班收条，[#827](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/827) 只确认本人体、本访实际归灯与西书签。[#898](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/898) 按窄批准合新专库四名成人首装源码，保同原专库真实首帧见证；未建库、未装人、未启用，不授岗位、对白或普通入口。 | 保归灯到西书签的原干路、共用窄口及溪湾原西口后退；要接同一可信个人来向的一趟镇→溪→原镇，再看归来后的本人状态和原住民岗位。原木班、旧世界首镐不能代水尺、往返或新任用。 |
| 双叉溪湾 | **受信装配源码。** 原水格、工棚、已有高岸往返；[#840](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/840) 只在原 C1 的本人 D2 原实收货功与另一个有权本人原实供水证据俱真时补回现有两项本人事实，不加新路线、任务或奖。[#847](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/847) 补原 D3 已签本人岸工的旧 C1 两项，不借河狸或队友完成。[#852](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/852) 复核原本人下游水尺见证的真实提交。[#854](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/854) 另合经批准的可选新专库双人工单：两人各自同意并完成本访原 D1/D3，第三人先有原供水；不代本人水尺、不开放普通组队，未安装或启用。[#860](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/860) 原本人看水/接领真提交与 [#863](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/863) 原未开工换线真托管已合；不开放入口。[#867](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/867)／[#869](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/869) 原本人持料准备与真地形，[#872](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/872)／[#873](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/873) 原同号装板出工及旧回补隔离已合；未安装、未测试。[#877](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/877)／[#883](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/883) 原本人 U 真收准备与同号真开闸出工已合，未运行、不代旧回补或开启新房。另有 [#806](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/806) 的新专库 W0 首趟往返。[#886](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/886) 可选新档只体现在原南崖 ↔ CLOSED K0 的同人首趟往返源码，以原 WEST 与本人 C1 自做见证为前置；未安装或启用。 | 旧北坡 `(82,11)` 有原干脚，旧 `(82,10)` 与北界仍封；W0 首切不借原 R14。原南崖 `(84,56)`、后方和南界的岩封保持，#886 不开放原图走廊或普通通行。水工三路需分人、分访核实做与下游读回，当前不是正常来访。 |
| 果园河原 | **受信装配源码。** 高岸、可选五田与唯一首株；[#775](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/775) J 五粒，[#786](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/786) M/N 分别实扣两麦出一粉，及 [#807](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/807) K 本人原两粉的本地交托均为窄范围合码。 [#844](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/844) 仅在同访后续真实帧给仍在原 K 托管的两份粉追加干封，不动原批。 [#841](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/841) 只限既有原生非交易居民的移动/值岗原能力；未添人或开放交易。 [#845](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/845) 另一个显式新专档只记四段个人里程碑：原溪湾进 G、H/F 与 M/N 实察、J 按原批分五粒、两磨实付并回读；不与 K 版并装，`fixedChapter` 仍为空。 | 保五田和原高岸 G/H、南肩、双磨实脚，真实装配后才核本访水/脚、再访与换岗。K `(34,10)` 至潮盐 T0 和至糖汐北码头是两条未接航线：分别核真实双端宿主、干脚、失败仍可本岸退、人和原批归属。托管或本地封签都不是装船、运输、返粉或自动结章。 |
| 绯樱风廊 | **已合可选专版。** [#777](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/777) 是新专库的独立 CLOSED 第四房；[#806](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/806) 另有从溪湾原脚到本版 W0 `(18,55)` 的首趟原路径往返；[#835](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/835) 仅同访本人走原 16 格干路至 W1 `(22,43)` 读原 #516，原路退 W0。三者不互为权限。[#963](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/963) 只细分 W0 真读原牌后实际回脚的本访临时核证，走到不代本人读，不改旧撤回及各自权限。 | **未批准候选：** 同单一真房的上下双时序站和北侧原生石翼绕行守卫；不等于汤屋收益或换班章。原 W2 汤屋 `(38,38)`、W8 两侧防风接脚仍须各按真实版和本岸干退核定；不沿 W1 助行扩展旧门、借具或跨到云缆。 新本地双旗时窗及原台手动试送是暂缓地图上的独立候审；保持两个原角色班次各自可查，原外梯手單信息不证明当值或浴室开放。 |
| 夜窑槽 | **已合可选专版。** [#831](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/831) 独享真房接实际本地热、原活塞通风、三种原生营地和窑铃守卫；[#833](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/833) 只保原同房日志合法裁剪，未实际启用。[#849](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/849) 复用同一私有写者，[#851](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/851) 仅原已确证关房同原保留读权回读终态帧与格数，不跨进程恢访。K3/K4 干退回 K2 不用新章。[#886](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/886) 是另一独立源码选项，只允许同人同档到 CLOSED K0 `(14,11)` 停步、读回、原路返溪湾一次；不借本地夜窑玩法或奖励，未启用。 | 明确进程重启后的专档留存/复访尚未接。旧 K8 `(89,43)` 仍是岩，K8/T1 的 45 格新图与两间既有 CLOSED 房在同一快照的冷读源码已合 [#924](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/924)，未建房、启用或准许通行；K9 `(86,19)` 对回页 P0 另线，不借本地热/风或旧封存房。 |
| 潮盐海隘 | **已合可选专版。** [#856](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/856) 仅限[潮盐 T3/T4 联合专库](R2-SALT-TIDE-PRIVATE-T3-T4-NATIVE.md)：同一原生房内的独立 T3 水口故障／调节与 T4 独立水闸守望；旧 T3 `(41,46)` 的 480 预填和旧 T4 干岸牌不动。战斗无经验、掉落、赛局分或主线击杀事件；[#859](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/859) 仅本专库本人首访确证空包、不发原礼包，普通版不改；未启用。 | 普通入口、动态潮窗和两岸航路未开。[#924](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/924) 的新专库 T1 不改原地，冷读不签来向；T1 `(8,18)` 至 T2 原窄颈及退路仍独立核查，T0 两岸另配，T4–T7 石检道受阻时各退原岸；T10 `(82,14)` 另配回页 P1，非岛塔／渡运兜底。 |
| 糖汐滩 | 五区封存底座有糖汐回凉道母图；已有隔离试样能查原封箱、干湿和收货退路，不证明正式装船或已收货。 | **未批准候选：** 原母图独立封存版，以及同房北台、派工、炉旁与收货观察和原生弹板，二者均未合且不含真货。北码头 `(10,18)`⇄派工 `(20,30)`⇄收货 `(73,33)` 核真实干路；炉西共用三格窄口断则本岸等，不借南服务滩返航。正式实收/保鲜、本人货批和空手返原岸仍缺。 |
| 云缆群岛 | 五区封存底座有真双台、北脊 46 格和南遮风 56 格原路；原隔离检具与回程灯不算实际缆运、正式信件或独立到岸。 | **未批准候选：** 同一真房的双站原生机构、本人实走中点，以及分层原生守卫；不是环境真风、货运或飞行。需补绯樱 W8→迎风、原脚复归，并查北望台靠回页的 `(27,7)` 仍是独立封口；无运力时先留实际干步道。 新本人南廊连续真脚候选分别验原东、西截面与湾灯，只向本人记同档南巡；原北脊、飞行、船货和正式交信不被授权。 |
| 回页发条城 | 五区封存底座有前庭真地图；旧北巡阅与南检修／独立两路继电仍不算正式接岸、公共时钟或终章。 | **未批准候选：** 前庭南四态真继电与北侧独立实机关/守卫同原世界；不借旧公共继电、听证和原门授权。分别配 P0 `(5,14)`、P1 `(5,26)` 及各自同访原岸；保南北共同 `(43…45,26)` 窄喉和内城封岩 `(48,20)`。北望台未接、真实返乡与后续生活仍缺。 新原前庭局部小台候选是本人接通、隔离、两端实读、回台确认双灭；不打开内钟、不替正式三因果或返镇。 |

**接线优先级。** 先为已有晨曦↔溪湾↔河原的真实低地链及已合但未装的 W0/W1、南崖至 K0 窄版做同档交接准备；启用、实走、验收另行决定。并行核对两条河原岸线、W8、K8/T1（[#924](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/924) 只合地形冷读，未装房）、K9/P0、T10/P1 及云缆北望台的原物、干脚和可退侧，不用一条新屋的许可替另一条接缝。每条接缝要同时证明当前同人/档/图版、目的脚、实际原来向与可撤、原作者与未知保护；任务、货运、开放各自独立。具体执行卡见 [WLD‑01～06](R2-STEPS-WORLD.md#r2-wld-01) 和[总装](R2-STEPS-HOST.md)，不在本页另开入口或许诺测试。

## 历史交接（#362，不是上表当前状态）

定位源：`r2_lowlands_runtime.ts:50–86,119–148,199–208,259–286,361–373`；`r2_orchard_local_grain.ts:21–74`／`r2_orchard_valley_preview.ts:49–85`／`r2_creek_orchard_campaign.ts:73–111`；`r2_crimson_windpass_preview.ts:48–71,124–182`；`r2_night_kiln_preview.ts:37–53,127–226` 与 `r2_night_kiln_shift_story.ts:54–85,247–322`；`r2_salt_tide_beacon_story.ts:57–106,224–301`；`r2_sugar_tide_shoal_preview.ts:45–65,154–244` 与 `r2_orchard_sugar_passage.ts:50–95`；`r2_cloud_cable_isles_preview.ts:44–64,120–199` 与 `r2_wind_cloud_walked_dispatch.ts:28–33,95–142`；回页源见下文。与 `R2-PRODUCTION-INTEGRATION.md:15–35`／`R2-PRODUCTION-REGION-CONTRACT.md:3–25` 对读，旧款只认到原具体动作。

## 优先回页，不先做终局：一轮可撤的前庭检修回执

按四个门槛看：正式本地来返、本人实动作、离线/复访同档还能核原结果、给下一处真实世界后果。后六区的正式入口同样不足，不能靠数字排名；回页是终点，额外同时缺三组关系会合、公共自治和真的返镇，影响面最大，故先选它的最小孤立制作边界，不抢河原剧情、首 Boss 或金穗水车。不把回页的入口、钟楼、末章和检修台绑成一票。

**复用而不是另建演示。** 以已存在的 `clockwork-archive-case-relay-workshop@1` 版图及 `bindClockworkCaseRelayDuty(world, actor)` 为唯一首片候选：源脚 `(46,26)`／#502 `(46,25)`，断点脚 `(51,26)`／#516 `(51,25)`，北／南端真实脚 `(56,23)/(56,29)`，最终回公示台 `(16,20)`／#516 `(17,19)`。现实例这里已真算北南信号，但只属于该人的私有图，`createArchiveEvidenceHearing` 也仅能做独立材料的听证，不证明共同日因、命令、设施或正式控制。本片首个实际产物是 **本人及获准前庭受理席能回查的一次「前庭检修，两端已脱电」**，不给称号物品、章末或公共开关。

**实现入口及未来验收（本轮没执行）。**

1. 正式宿主已有该真实获准版时才接同一个普通站点消费者，不新挂入口、不另装体验房。用宿主给出的当前同档、世代、地图版、本人活身及已知来向，验证当下干脚、原具、两端位与实际视线。旧 `bind` 只有本地脚/原具检查；真实房接入时还须查活水量、授权、当前来访及撤退，不能沿用隔离「天生干」假定。缺任一项止于待装，只展示真实可见地形。
2. 正例 A 在源台开自己的双端检修，确在北和南实际观察“两端亮→北亮南灭→北灭南亮”；再回源台结束，由原图检查两端皆不带电，在自己可达的原公示台向砚书或真当班的授权受理席提交；无实际值席只读牌、可退出。本人当前读到的三个阶段先不写主线，退到一半不签。故意站在另一末端／隔墙、只改 HUD、队友先读、水覆盖、错版、旧访传包均不能替代现场验证。
3. 未完成即撤的本人只在实际可达的源台、原公示台或原歇脚点执行旧 `abort`；退回的是本岸当前实通步行段，不是跨区传送。一处走廊堵死时不承诺回到原岸，不接继续送人。断线或撤权要使当前私有研究失效、悬挂界面退回真实状态；无活图可操作，不补读、不把未确认断电写成完成。既有硬拒仍记原来向和所在侧。
4. 若有获准的同档单写者，完成事实写一次并关联原工作号，重放和新访只读该人的原收条；设备绝不借收条重新带电。A 已完后 B 仍可按原设备另跑自己的工单，无需回滚 A 的结果。若该授权或真回读尚缺，只交本地功能与合格/拒绝状态，不能称持久或正式可玩；现有隔离只读不作为写授权。
5. 出片止于公示台本地验收：不读中央新原件、不把检修当此城永远有电，不动闸、不接真实时钟、评级或回镇桥。还须单独齐三组原始业务事实与真实返乡后才可接终局。验收和制作顺序不把兜底地理再写成工作本身。

对应源：`r2_clockwork_archive_relay_gallery.ts:18–25,35–60,76–185` 的版、身、实际信号和退出；`r2_kiln_archive_case_arrival.ts:294–335` 原公示台走读；`r2_salt_archive_case_passage.ts:68–86,206–277` 听证出处和限制；`shared/content/r2_campaign_book.ts:79–84` 终局另线。第一片是后续接手范围，不是任何新房、开门、现场改表或本轮执行许可。
