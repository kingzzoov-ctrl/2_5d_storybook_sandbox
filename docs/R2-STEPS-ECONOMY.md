# 经济、工位、货运和炼金

对照 [items.ts](../shared/constants/items.ts) 的物品、数量、工位和 [DESIGN-R2-QUEST-ISOLATION.md](DESIGN-R2-QUEST-ISOLATION.md) 的分账规则。以下每次物料移动都要能回答「从哪里扣、由谁暂管、谁收到、如何核原单」。用原档、世代、来源动作、保管人和批号追查，不能只看库存总数。数量为单次成功的净变化，禁止把示例当作开局发放表。

| 业务 | 私人普通包或原批 | 另一个去向 | 不应随之产生 |
| --- | --- | --- | --- |
| 自然首株 | 领取或地面合计一粒 #123 | 消耗唯一自然株 | 每人或每次登录重生一份 |
| 一轮种收 | 播种 −1，原批共收 2 | 实拾后留 1 可再播 | 地面和包里各一份收成 |
| 固定双磨 | 四粒 #123 分两次加工 | 两份 #163，另有一粒留种 | 普通补仓回执或船票 |
| 普通补仓 | 四粒 #123 | 公仓 +4 | 固定章、经验、奖励 |
| 石刃斧 | #101 ×2 和 #106 ×2 | #201 ×1 | 木班章页或额外借具 |

[总索引与交接模板](R2-EXECUTION.md) · [认领板](R2-TASK-BOARD.md) · **先核对本人任务的实时状态。** 文件链接是排查起点，不授予写权。以下验收场景均为待核要求，测试暂停期间只做静态核对。

[ECO-00](R2-STEPS-ECONOMY.md#r2-eco-00) · [ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01) · [ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) · [ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) · [ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) · [ECO-05](R2-STEPS-ECONOMY.md#r2-eco-05) · [ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) · [ECO-07](R2-STEPS-ECONOMY.md#r2-eco-07)

## R2-ECO-00

**复核普通农仓整单扣粮** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-00) · [总索引](R2-EXECUTION.md)

**先读**　[R2-ORCHARD-LOCAL-GRAIN.md](R2-ORCHARD-LOCAL-GRAIN.md) · [r2_orchard_local_grain.ts](../server/src/sim/r2_orchard_local_grain.ts) · [orchard_valley_scene.ts](../server/src/world/chapters/orchard_valley_scene.ts)

**复核边界**　复核 #118 的原包对账，不把 ownsDurableOrdinaryBag 的宿主承诺当作已存在的排他写者。正式接入交 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)。

1. 沿 installOrchardLocalGrain 查 pulse、board、run。核缺整批四麦、成年当班、非固定场景优先、原牌 #516 (18,9) 以及实际领取和交货位置。
2. 对比领取、十分钟超时、交货三种变化。只在交货事务中改小麦和总量，核 r2_supply_stock、r2_supply_source 的同单来源和本人回执。
3. 追提交前复核和异常后的同单查询。查看重复顶层键、非规范物品键、非安全整数与未知扩展字段各自去向。

- **正例**　原有四麦交后为零，公仓正好加四，扩展字段保留，重查只见原回执。
- **反例**　超时不扣粮，另一人不能读取或复交该单。无排他写权、篡改批次或余额不符时全笔撤销。
- **保留证据**　保留原包、仓、来源及回执的对照，标清正式挂载尚欠的权威读写口。

## R2-ECO-01

**找到同一存档唯一的第一粒麦** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-01) · [总索引](R2-EXECUTION.md)

**先读**　[orchard_valley_scene.ts](../server/src/world/chapters/orchard_valley_scene.ts) · [gather.ts](../server/src/net/actions/gather.ts) · [world_sim.ts](../server/src/sim/world_sim.ts) · [items.ts](../shared/constants/items.ts)

**前置与停点**　先取得 [R2-WLD-02](R2-STEPS-WORLD.md#r2-wld-02) 的纯地形交件和 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 写权。缺可持久区分的自然株、确切入包结果或唯一落地批时保持空田。

1. 按存档世代、图版和固定自然株建立可核来源。记录实际株位、交互脚、采集者和原请求，重启先查该来源是否已消费，不能按角色重置。
2. 在权威采集入口判真实距离、活株、目标归属和并发占用。只允许一个提交者消耗原株，明确选择本人普通包或一份可追踪的地面批，核数量为一。
3. 把原株消耗与物料去向关联到持久结果。未知时保留来源待核，查询原请求，未确认前不重复生株、不补发。只有确证未写时才重开。

- **正例**　A、B 同采，成功去向合计恰好一粒 #123。胜者掉线再进仍查到原去向，地面批实拾后不能再取。
- **反例**　同坐标其他物、旧档、空查询或没有批号的掉落均不能证明已得麦。不得直接灌进公仓或 v1 账号。
- **交件**　交首株唯一键、并发胜负和首粒所在位置，给 [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) 一个可实际播种的来源。

## R2-ECO-02

> **普通作物子项：经济代理交件，已静审**｜没有温室作物时省略未消费的全图洒水搜索；有温室作物仍在生长前取得同样的覆盖。无测速或净粮签收，不改产量、掉落与存档。

**让一粒麦形成可重复的净粮循环** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-02) · [总索引](R2-EXECUTION.md)

**先读**　[plant_crop.ts](../server/src/net/actions/plant_crop.ts) · [greenhouse.ts](../server/src/systems/greenhouse.ts) · [world_sim.ts](../server/src/sim/world_sim.ts) · [gather.ts](../server/src/net/actions/gather.ts)

**前置与停点**　依赖 [R2-ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01)、[R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)。先查认领板的持久意图候选。只有意图时停在核对，不得切株或发粮，先补株号、地面批号和唯一写者。

1. 从 plantSeedAt 追一粒实扣到同一田格的实际株号。记录生长来源、成熟判据和重种后的新株身份，格坐标不能单独代表同一株。
2. 用原株对应的收成请求锁定一次产出。对照 dropItem、groundItemsNear 和 takeGroundItemNear，确保能凭批号识别实际落地两粒。若旧接口只能按物品和距离拿取，先解决精确归属再接收割。
3. 收成未知冻结原株，重查实批。确证未写才恢复可收状态，已写只收尾一次。实拾两粒进入同一普通包后再播一粒，逐项核田、地面、包的余量。

- **正例**　从一粒开始，播后包零，成熟后地面两粒，实拾后包二，再播一粒后包一且新株存在。重放不增加产量。
- **反例**　同格新株、邻近同种掉落、收成中途断线或已拾旧批不得重复兑付。不能先删成熟株再尝试掉落。
- **交件**　交两个连续种收周期的株号、原批、余额及未知恢复表，标明可供双磨使用的净粮。

## R2-ECO-03

> **普通合成子项：经济代理交件、总装代理已静审**｜确认放不下或查不到本应存在的同库库存基数，普通制作在扣料前返回。扣发退款仍各走原校验，没有修旧档或承诺外部并发原子。

**把普通包、真实结果和动作回执放进同一事务** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-03) · [总索引](R2-EXECUTION.md)

**先读**　[repo.ts](../server/src/db/repo.ts) · [room.ts](../server/src/net/room.ts) · [craft.ts](../server/src/net/actions/craft.ts) · [r2_orchard_local_grain.ts](../server/src/sim/r2_orchard_local_grain.ts)

**前置与停点**　先由 [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 提供持久写权及旧写者拦截。确认数据库能识别真正提交边界，不能只靠布尔权限、内存扣发或嵌套保存点。

1. 枚举制作与农仓两条调用链。把动作身份、原参数、本人、当前访次、普通包修订与真实工作结果对应起来，标出各自现在会先动内存的地方。
2. 在唯一写者内重查材料、工位、权限及修订。原请求同参数只返回原结果，不同参数拒绝。把实际扣发、工位或仓变化和原单写在同一事务，给固定章预留共同提交边界。
3. 提交确认后才刷新仍属于同一角色的活包，刷新失败则从权威库重载。阻止旧房晚保存。库结果未知先查原单，确定失败不发货、不另造库存。

- **正例**　一次制作和一笔农仓交付各只改变预期字段，重入所得普通包与库一致，重放只回读。
- **反例**　让写回执失败或旧房定时保存晚到，均不得留下半单。未知扩展字段不丢，合法空包不触发重发。
- **交件**　交制作与农仓两条事务时序、幂等条件和恢复入口，供 [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01)、[R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02)、[R2-ECO-05](R2-STEPS-ECONOMY.md#r2-eco-05) 共用。

## R2-ECO-04

> **正式链阻塞：经济代理（sol_economy）**｜第一个断点是 G 尚无正式本人入室，第二个是 J 尚无可追溯的本人原麦。两磨和 K 的隔离试做不算正式交托。｜静态复核 #227（`81827e6`）。

**固定双磨、留种、复称和交托** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-04) · [总索引](R2-EXECUTION.md)

**先读**　[溪湾与河原双端实脚](../server/src/world/chapters/creek_orchard_thresholds.ts#L6-L17) · [本人溪湾见证](../server/src/quests/r2_creek_bay_chapter.ts#L248-L261) · [河原原图与工位](../server/src/world/chapters/orchard_valley_scene.ts#L11-L38) · [普通补粮边界](R2-ORCHARD-LOCAL-GRAIN.md) · [首磨脚本](../shared/content/r2_campaign_book.ts#L30-L35)

**前置与停点**

- **G 高岸门先停在活房。** 溪湾北界 (88,0) 对河原 G (4,16)，已有原脚和登记白名单，但[正式适配器](../server/src/net/r2_lowlands_runtime.ts#L21-L24)只装晨曦、溪湾。由 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 与总装接同档真房、本人已提交溪湾见证、实际来向和活访次，以及安全原岸返程；不借演练换身，不把坐标当通行凭据。
- **G 通后，J 先停在原麦。** 原图只有 (18,9) 的 #516 农仓牌，没有 #123 麦株或 #301 耕地。普通耕种播一收一；V1 背包、旧箱或普通补粮的四粒公仓回执，都不能证明这五粒原麦。等 [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) 的合法实收来源与 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) 的同档原生扣发及持久回执。不能用预装或同量补料开首单。

1. **J 农仓分原批。** 同档同世代，绑定当前本人及固定首磨分支；把已证原麦五粒一次写入这个订单，留下可核来源与当前保管。分西磨两粒、东磨两粒、另存一粒种，三份互斥，不拿留种顶第二磨。
2. **西、东磨各自验站、入料、出秤。** 原 #509 在 (9,7)、(25,5)，原秤在 (11,7)、(27,5)。须有正常服可用的真实工位、本人脚位、[R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02) 的在岗授权和实际加工，两台按 [#163 原配方](../shared/constants/items.ts#L79)各将 #123×2 加工成 #163×1，各自保存同一订单下的原料与复称。普通背包合成或[隔离试袋](../server/src/sim/r2_orchard_valley_preview.ts#L143-L202)不算工位回执。
3. **K 渡市接原货。** 本人在站脚 (34,10)、原渡账牌 (35,9) 旁，由实到岗渡工核同一订单、两秤、留种未耗和两份原面粉，实际接托成功后只提交一次。结果未知只查原单；确认未完成可续未做步骤，若退出只按所处阶段退仍可退的原物，不同时退加工料又留成品。K 交托不是开航或到货。

- **正例**　本人五粒麦只分一次，四粒分别磨出两份面粉，一粒留种；K 原单只签一次，重读找得到原麦、两秤和收条。
- **反例**　只有四粒、同秤计两次、他人货或同量替料、无实岗、公仓补粮或演练回执都不签固定交托。
- **交件**　向 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 交本人真实到达与已提交的 J→两磨两秤→K 原批事实，向 [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) 交可回读的原批来源，不授渡票。

## R2-ECO-05

> **普通合成实物文案已合**｜[#317](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/317) 普通合成确认本人在本线真实消耗材料后，按原目录显示产物名和实际件数；原主线非工具指引、回执及配方不变。

> **河原石刃斧和松材原号各自暂缓**｜石刃斧正式河原缺工位及本人持久包写口；溪湾原松材账缺原访与原脚，复用方案暂缓。

> **普通重连采集修复已合**｜[#294](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/294) 普通桌面 5 与触屏采集等本次本人位置和目标地形；等待不是断线，不排队。保留合法稀疏脚位、首镐、拆除与拾取。

> **桌面配方源码修复已合**｜[#289](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/289) 已合，修复 [#284](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/284) 的浏览器空房键；桌面再次欢迎撤旧按钮，到本人完整快照及本线背包才显示并刷新可做数量。触屏及其他入口未改，未跑浏览器。

> **普通触屏背包子项：经济代理交件，已静审**｜本人的当前真背包超过八种时可翻页，从实际可见格选择；不排序、不搬物、不改变配方和伐木，也不代表河原石斧生产链已交。

**打造一把不推进章节的石刃斧** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-05) · [总索引](R2-EXECUTION.md)

**先读**　[items.ts](../shared/constants/items.ts) · [craft.ts](../server/src/net/actions/craft.ts) · [r2_first_tool_ledger.ts](../server/src/db/r2_first_tool_ledger.ts) · [r2_first_tool_workbench.ts](../server/src/sim/r2_first_tool_workbench.ts)

**前置与停点**　复审候选时区分首斧账、借具和普通制作。正式扣发等 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)。不将 [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01) 的木班启用与普通斧配方捆绑。

1. 核当前人物在真实 #502 旁，实际普通包有两件 #101、两件 #106，检查产物容量和使用权限。读取冻结配方，不另定编号或免费发放。
2. 从普通制作请求查扣发与原生回执，提交后同包增加一把 #201。首磨前和首磨后走同一规则，不消费章凭据。
3. 缺料提示真实来源及仍有效的借具或首次领取入口。分开追借具归还、首次领取去重与付料再造，确认重复请求不能变成新订单。

- **正例**　同单两次请求只耗两木两石、仅一把斧。后续有料的新单可再做，本人固定章不变。
- **反例**　缺一石、远离工位、容量不足或已换房都不扣半份。已领取首件不能以缺料为由再领。
- **交件**　交首磨前后两份包差异、借具和首次领取的独立去向，标明无章节副作用。

### 附卡：普通大师锻造房出入（待实施）

**缺口**　晨曦镇西街的 [#503 高炉 (242,261) 和 #504 铁砧 (240,261)](../shared/world/overworld.ts#L525-L540) 在屋外。两件须同属一个[已识别的闭室](../shared/constants/bosses.ts#L254-L257)；当前[碰撞](../shared/world/passable.ts#L51-L54)把围合件 351–371 全部挡住，包括门。摆了设备、能点普通配方，都不等于能正常进出锻造房。本卡不改上面的首斧或原 R2 工位。

1. **独立只读阶段**　先确认一个实际、当前的消费者，再用同一原生格网、同次房间扫描、当前本人足位区分「仅摆设备」「确已识别闭室」「未知」。脏墙、换房或位置没齐只报未知，不报能通行。找不到真实消费点就不动源码，不预造未接的读口、端点或权限。
2. **待授权：门态、归属与访客**　只提议从一扇真实原 #363 木门入手。门开关仍保留原围合，通行另认同一门和当前真人的真开态及已授权范围；关门、门已替换、未知或未授权不放行。联机会话的 OWNER 不是建筑归属证明；访客获通行也不获得原 `CRAFT` 的 `build`。另验安全离场，不能把人锁死。门态、归属和访客规则均未授权改动，不全局放行门号，不用破墙、封人或传送替代。
3. **待接：手机门交互和真制作**　以后只在当前本人、当前真实门上提示闭门/已开/等待/未知；旧会话、旧点击都不发，也不补发。本人正常走进仍被识别的闭室后，继续按 [D-11 的原 CRAFT](../server/src/net/actions/craft.ts#L164-L170) 和原包结算。验收用原 [#166](../shared/constants/items.ts#L82) 实扣 2 枚甜莓、入包 1 份，并能走出；对这份 505 配方，人在屋外、缺料或没有原制作权限都不能做。保非 505 的普通配方、首斧、现有回执和权限，不以隔离预演或画面充数。

## R2-ECO-06

> **普通手机炼金原入口复修已合**｜[#308](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/308) 已合手机炼金原入口修复：只在真实本次入场、本人完整帧和本线背包就绪后允许旧操作。投炉、手取、自动取回与手机键 3 共用一次实发；真回执按已发动作认，未确认不重发或推断退款。真实重连后核本人背包再手动取回，普通桌面和其它入口不改，未做真机。

> **普通桌面炼金反馈已合**｜[#298](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/298) 普通桌面键 3 只在产物真进本人背包时显示实际物名、件数；不替代投料、领取、持久或触屏修复。

> **托管设计子项已独审：经济代理**｜[河原与糖汐批次合同](R2-ORCHARD-LOCAL-GRAIN.md)约定装运取消、拒收复核、合规维护批和本人原岸退；正式运输、持久保管与入库尚未接通。

**追踪同一货批渡运和糖汐烘焙** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-06) · [总索引](R2-EXECUTION.md)

**先读**　[r2_orchard_sugar_transfer.ts](../server/src/sim/r2_orchard_sugar_transfer.ts) · [r2_orchard_sugar_passage.ts](../server/src/sim/r2_orchard_sugar_passage.ts) · [sugar_tide_shoal_scene.ts](../server/src/world/chapters/sugar_tide_shoal_scene.ts) · [DESIGN-R2-REGIONS-SWEETS-CLOUD-FINALE.md](DESIGN-R2-REGIONS-SWEETS-CLOUD-FINALE.md)

**前置与停点**　先核 [R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) 的来源及普通维护批的区别。先交托管与拒收规则，[R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) 接人和船后再核到岸，避免物流依赖尚未开放的渡口才能定义退货。

1. 从 claimPair、depositOne、receive、readReceipt 分辨隔离实现与缺失的持久步骤。为同批记录原秤、封签、责任人、实际保管位置、干湿变化、保鲜期限和目的站。
2. 在装船、抵岸、入灶和验收时重核货况、服务窗口与权限。把真实配方的投入、成品去向和对站入库关联，拒收要留下原因及保管方。未裁定损耗不自定兑换率。
3. 分别处理滞留、湿损、过期和重复收货。人可安全返回，原批不能两岸同存。普通供需只记动态工单，固定线仅向故事组提供可核事实。

- **正例**　干运原批可从称量追至实际消耗和对站实收。中途重连后沿原批续交，公仓只增加一次。
- **反例**　以同量新货替换旧袋、拒收后仍记入库、过期后改钟重交都不能过。空手返回不构成退款。
- **交件**　交货况变化、保管与退回表，分别给 [R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) 航线条件和 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 同批实收依据。

## R2-ECO-07

> **普通手机本地快捷栏已合**｜[#310](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/310) 恢复普通手机本次真人背包的本地快捷选择和翻页；只有本人实包已到才显示，旧标准物理键不穿代。同物件再点不进入点放，不发命令，不改桌面、炼金或柜台。 不是柜台扩大许可。

> **在线炼金取回显示已合**｜[#238](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/238) 本线真实取回结果保留为「最近一次」，后来的空炉只说明当前无新可取；不接订单关联、服务器扣发或跨重启。

> **普通炼金和真柜台子项已合：经济代理（sol_economy）**｜[#225](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/225) 模板只扣本次已核选料；[#226](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/226) 本普通炉的梦境露水仍可见但不可投。[#231](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/231) 本人原柜台目录与单件购买已接普通文件房，不作冷重开库存或 R2 正式交易验收。｜2026-12-18 15:05（UTC+8）｜核对主干 `ab8ef4b`。

> **普通柜台后端已窄静审：经济代理（sol_economy）交件，总装代理（sol_integration）复核**｜当前柜目录只观测现货，买一件前复核同人、柜、价格和库存；失权或退款结果不明不重试。与手机三源未合，冷重开不等于库存/订单都已恢复。｜2026-12-18 14:26（UTC+8）｜原代码基线 `93eb101`。

> **普通触屏炼金恢复已静审：经济代理（sol_economy）交件，战斗代理（sol_combat）复核**｜掉线后同房同人收到本次完整位置与背包才可核对、手动取回或另开一炉。停止等待只改本地，不主动断线、不重投、不用空回执判旧结果。正常在线投炉不变；不算跨窗兑奖或正式 R2 炼金。

> **普通货架结算已静审：经济代理（sol_economy）交件，世界地形代理（sol_world）复核**｜已知本房台账冻结时在扣币和发货前拒绝；原退款只尝试一次，被拒就明确告知。价格、合法成交和货架不变；不接卖出或 R2 正式交易。

> **普通动态悬赏子项：经济代理交件、主线代理已静审**｜领取和交付只认本板、本房的原动态账，原事务里再核，不动本人物品与原托管规则，不写固定任务。

> **普通炼金子项：经济代理，已静审**｜已知配方确实产物入包后，制作次数未能核对只提示未知，仍报原成品，既不重试计次也不改扣发或领取。

**分开接炼金、确定性制作和动态工单** · [认领与原范围](R2-TASK-BOARD.md#r2-eco-07) · [总索引](R2-EXECUTION.md)

**先读**　[use_alchemy_furnace.ts](../server/src/net/actions/use_alchemy_furnace.ts) · [r2_generated_recipe_policy.ts](../server/src/alchemy/r2_generated_recipe_policy.ts) · [forge_jobs.ts](../server/src/alchemy/forge_jobs.ts) · [r2_orchard_local_grain.ts](../server/src/sim/r2_orchard_local_grain.ts) · [WS-06-alchemy.md](WS-06-alchemy.md)

**前置与停点**　先核 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03)、实物工位、可追踪掉落和在岗供给。按下方三件分别交付。[#130](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/130) 只补原炼金室的拒绝提示，先沿 useAlchemyFurnace 区分旧配方、提交与取回。

1. 确定性制作从 lastRoomEffects 查本人实际 ALCHEMY_LAB，同房要求按 [bosses.ts](../shared/constants/bosses.ts) 的 #536 与 #537。核配方、数量与成品去向，保持 freeForge 为假。与陈列和生成服务分开对账。
2. 对照 submitForge 和 collectForge 区分材料提交和本人邮箱取回。提交须判工位，原有取回无需仍在炉边。R2 生成先按政策筛材料与许可，让模型只给候选。由本地规则校验、定量和批准后才绑定真实扣料及唯一领取来源。超时、拒绝和降级分别记录，不直接授稀有物或写章页。
3. 动态单按公仓实际缺额、当前当班、履约能力和已有活单生成。用同一模板来源去重，明确接取、超时释放、实收和报酬上限。农仓已发的单不能再发一份。

- **正例**　无模型时普通配方照常，合格供需只发一单，实际交付后缺额随仓量减少，重复领取不再发货。
- **反例**　只有炉子或伪造工位不得投料，无班无缺额不得发单，模型自报奖励或旧批未入库不得兑付。固定主线不受动态单过期影响。
- **交件**　分交工位扣发、生成审批与动态供需三份清单，逐项列来源、上限依据和失败去向。
