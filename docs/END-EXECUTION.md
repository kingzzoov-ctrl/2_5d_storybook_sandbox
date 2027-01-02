# 收尾任务执行手册

先看[认领板](R2-TASK-BOARD.md)的「收尾认领」表，刷新主干并核对负责人、分支与独占文件。交接时写明基线、最终提交、复审人、变动文件、实际证据和未覆盖项。已有人领的任务先审对方提交，避免两份实现。状态和时限以认领板为准，本文不替任何人领任务或销账。

收尾任务独立于 [58 张 R2 执行卡](R2-EXECUTION.md#逐项索引)。文中的运行步骤供集中验收使用，源码检查、浏览器记录、实机记录分开交付。禁止把计划中的结果写成实测。涉及账号时只记匿名角色代号，不抄凭证、登录链接、会话内容或个人存档。

| 任务 | 交付物 |
| --- | --- |
| [END-01](#end-01) | 可复查的覆盖台账与交接文档 |
| [END-02](#end-02) | 横屏控件和面板的尺寸、遮挡与实际点击记录 |
| [END-03](#end-03) | 阻挡反馈、朝向一致性和手机丢下物品 |
| [END-04](#end-04) | 圆心陷入实心格的最小复现和脱困修复 |
| [END-05](#end-05) | 房间层与模拟层的依赖边界 |
| [END-06](#end-06) | 手机六步连续体验记录 |
| [END-07](#end-07) | 三个零引用模块的真实入口与处置选项 |
| [END-08](#end-08) | 目录间依赖变化、环和拆分顺序 |
| [END-09](#end-09) | 逐缺口裁决材料与回退条件 |
| [END-10](#end-10) | 真机输入、帧率和真人多人复核 |
| [END-11](#end-11) | 居民面板测试替身的属性写入和原有 11 项回归记录 |
| [END-12](#end-12) | 炼金失败不扣料、不发货、不缓存的结算证据 |
| [END-13](#end-13) | 异步断言、汇总和退出码一致的测试框架 |
| [END-14](#end-14) | 翻页图标、命中和提示同格，急行准备度注释准确 |
| [END-15](#end-15) | 同一账号断线重连前后的主线步数实测记录 |
| [END-16](#end-16) | Node 原生加载的语法、导出和直接引用链 |
| [END-17](#end-17) | 主线类型诊断、真实数据来源及跨模块复查 |
| [END-18](#end-18) | 首王备料失败时恢复原格、流体和再生队列 |
| [END-19](#end-19) | 本人生命上限、运行时保存、风廊终存和夜窑干地校验 |

## END-01

1. 按同一提交核对[覆盖矩阵](COVERAGE-MATRIX.md)、[D-26](DECISIONS.md)、[交接文档](HANDOVER.md)和 [README](../README.md)。区分历史事实与当前结论。先查本轮行号和内容，再更新关联摘要或哈希。
2. 从[缺口表](GAME-VISION.md)逐条找 G1、G57、G58、G97、G104 的实现、验收记录和仍欠的体验。G67 只改与实码相悖的注释，发现实际逻辑问题另记。并行提交后再核一遍所有引用位置。
3. 按 [143](../tests/WS-FND-143-coverage-matrix.test.ts)、[175](../tests/WS-FND-175-clock-convention.test.ts)、[103](../tests/WS-FND-103-gate-selfproof.test.ts) 的原判据核对。将剩余计数问题指到 [END-07](#end-07)，不能把部分失败记成全绿。

## END-02

按[面板切换与触点同步](WS-12-client-net-wiring.md#面板切换与触点同步)核对快速切换、关闭和异常恢复。每次以第一帧可见画面为准。

补查[配方与背包同屏](WS-12-client-net-wiring.md#配方与背包同屏)。用第二页首末两格核实坐标，记录第六步长提示、选档时比分让位及旋转切换的逐帧变化。

1. 从[入口样式](../client/index.html)追到[操作卡](../client/src/ui/game_hud.ts)与[主线卡](../client/src/ui/mainline_line.ts)。至少对照 568×270、568×320、667×375，与 320×568 竖屏。记下安全区、浏览器缩放和方向。
2. 每个尺寸分别记录进场、长主线提示、战斗目标和触摸摇杆，再逐一展开背包、合成、炼金、悬赏、对话。检查面板底部、返回键、关闭键和长文字。键盘弹出后再关闭，旋转回来重测。
3. 同时核对矩形相交、可见文字和触点实际命中对象。用 [909](../tests/WS-FND-909-landscape-entry-buttons.test.ts)、[912](../tests/WS-FND-912-landscape-cards.test.ts)、[913](../tests/WS-FND-913-recipe-panel-uncovered.test.ts)、[914](../tests/WS-FND-914-touch-bar-clears-panel.test.ts) 补漏。交同尺寸前后截图和触点坐标，真机结论留给 [END-10](#end-10)。

## END-03

交接补充见[触屏丢下的按下与松开](WS-12-client-net-wiring.md#触屏丢下的按下与松开)。竖屏检查提示穿透，横屏检查拆除和丢下的触区。按住期间由原包切到另一包，松开不得扣任何物品。

1. 先比对[输入装配](../client/src/main.ts)、[地图换算](../client/src/stage/assembly_math.ts)与[目标格](../client/src/net/action_target.ts)。单键四向、两键斜向、摇杆轻推与松手后各记移动向量、朝向、挖格与放格。只转换一次，保留首镐差事的明确目标和手点放置。
2. 持续顶墙、离墙、沿墙滑动和等待地块同步分开取证。阻挡提示应能解除，不能每帧覆盖战斗、居民或制作回执。确认碰撞仍由原移动规则判定。
3. 手机「丢下」核对本人当前选中物与数量，覆盖空格、翻页、切换物品、断线、拖动取消及拒绝。一次明确操作最多发一次原请求，用本人新包与地面实物对账。
4. 每项保留独立的失败反例和修复后结果。核 [844](../tests/WS-FND-844-screen-relative-move.test.ts) 及 [END-02](#end-02) 的触点范围，合并时保留第六步备料和登录逻辑。

## END-04

新增[边界与桥面落点](WS-02-physics.md#边界与桥面落点)两组判据。分别记录西缘脱困两拍位置、水中墙旁的无桥与有桥选择。

1. 从[物理世界](../server/src/physics/world.ts)的 `unstickFromSolid` 记录圆心、半径、高度、速度、周围格和落点。分别构造轻微压边、圆心入格、两侧夹墙、四周全封和临近水面或高台。
2. 对照[通行规则](../shared/world/passable.ts)排除穿墙和非法落点，检查可行时的短距离退出，完全封住时不凭空送出远处。连续数帧确认不会往复弹跳。
3. 扩展 [845](../tests/WS-FND-845-unstick-small-push.test.ts) 并核 [130](../tests/WS-FND-130-physics-invariants.test.ts)。交同一输入修前失败、修后恢复的数据，保留旧轻推与[放置预检](WS-03-build.md#实心方块与身体边缘)。

## END-05

1. 按 [WS-07](../tests/WS-07.test.ts) 的去注释口径定位[房间实现](../server/src/net/room.ts)中的代码引用。区分运行时依赖、类型依赖、诊断文案和注释。列出调用方、原返回值和失败行为。
2. 对实际依赖，沿已有宿主接口只暴露本次必需的能力，由[装配入口](../server/src/index.ts)注入。保留旧房间缺能力时的处理。对文案只修确实不需要暴露的实现名，不用拆字符串、别名或动态导入躲避检查。
3. 原 WS-07 判据保持不动。交实际依赖前后差异、正常和缺宿主的结果，并在 [END-08](#end-08) 复核是否引入新边。仅房间单文件达标不能说明全目录达标。

**01-01 01:29（UTC+8）｜实际源码 [#1302](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1302) `0f16ab50`：** 房间改依赖[原生能力端口](../server/src/net/native_world_port.ts)，真实提供者经用户窄批只在[World 源](../server/src/sim/world_sim.ts)引入注册器并于类结束后完成注册，实际直接构造入口同源；index/play 未改。保留真实实例、严格原型、读取当下原方法且拒缺失提供者的原校验，保留原生生命私品牌与[Orchard](../server/src/db/r2_original_orchard_private_file.ts)原恒等/真实归属读证；不使形状匹配成为写权。仅四源码文件合入；原 WS-07、244 及装配测试未修改或运行，未称全项验收。END-04 物理段、END-01/03 外组独占不变，四包及 #502 仍待新基线逐包重锚、联审及真实写者条件。

## END-06

1. 待主线代码合齐后，按[启动说明](../PLAY.md)准备隔离存档和一个新角色。脚本与截图放仓外。写明提交、世界、视口、触屏方式、登录方式和起始背包。登录失败单列，不能以换身份、改库存、传送或直接喂任务事件绕开。
2. 在同一存档连续执行下表。每次记录动作前提示、实际触点、服务端回执、库存变化和新主线帧。第一个卡点保留截图、位置、时间及最后动作。不能继续时标出未到步骤，复现和修复分开。

| 步骤 | 操作和判定 |
| --- | --- |
| 1 采集 | 按[首镐路线](../client/src/ui/first_pick_trail.ts)找木匠与资源。本人真实采集后确认入包和进度。 |
| 2 合成 | 按实际背包换镐、采矿、制锭。用黄铜锭和两根暖松做改地水渠木铲 #205。只制锭时单独记下进度。 |
| 3 建造 | 合成并选中暖松原木圆墙 #351，在空地放置。核对朝向、实际扣除和墙格，检查身体没有被抛远。 |
| 4 出发 | 推摇杆越过镇界，在镇外放墙的角色继续在外走。核对下行步数，不能只看地名。 |
| 5 狩猎 | 按[猎物与营地](WS-10-combat-progress.md#狩猎方向与攻击目标)找活猎物，核对本人击杀和第六步。 |
| 6 变强 | 按[实际缺料](WS-10-combat-progress.md#第六步备料缺口)制出布丁，回镇后走[祭坛路线](WS-10-combat-progress.md#首战祭坛的脚下路线)。核实提示卡、实际召唤、本人攻击与半血进度。另记击败和领奖。 |

3. 回到同档验证断线隐藏、恢复后的步骤、材料和点选状态。交逐步截图、失败清单和可复现步骤。此任务不在原地改代码，不用另一档的成功补齐失败记录。

## END-07

**01-01 20:02:30（UTC+8）｜[#1362](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1362) `63295945` 实际源码静态复核：** 真实树 1998 项、1369 个限定实源（711 生产、623 测试、35 CLI/Vite 与 soak）；沿用 [#1355](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1355) 的 1320 原文/Git blob 核对，其中 1303 路径 SHA 未变，17 个旧变更及 49 个新源重新实读、核对。原五应用根 554/711，联合原两 CLI 根 558/711，不可达 153＝43 有效在册＋110 未列；demo 独有 1。八个独立显式 CLI/Vite 实源上下文 @3/@4/@5/回页/绯樱/糖汐/四区同档/首猎成长分别 564/564/563/564/564/564/565/567，去重联合 597/711，均非默认登记根。生产入边原始零引用 76（含无 export 的入口）；原严格直接零引用 55＝38 有测试引用＋17 无（13 未列，ORPHAN42/CROSS41 无失效）；四区及首猎的 4 个新浏览器入口本身无 export，不计该导出模块门径。八显式上下文按既有明确入口自排除口径对应 52/52/53/54/53/55/54/54，联合 44＝38＋6（2 未列：[炼金邀约](../server/src/alchemy/discovery_offer.ts)、[集取方案](../server/src/alchemy/forge_collect_plan.ts)）；若只按实际追加 CLI 的直接引用而不排除四个旧明确导出浏览器入口，则联合 48。相较 [#1358](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1358) 联合静态可达 528/670→558/711：[#1361](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1361) 新增 23 生产、其中 17 可达；#1362 新增 18 生产、其中 13 可达，无旧不可达路径被假作可达。#711 composer 现有真实生产引用，新增首猎 HTTPS 仍是单独 CLI 根所用，严格直接统计据实保留。244 当前目录图见 [END-08](#end-08)。登记、允许表、加载探针及其他认领不变，未运行 CLI、门禁、构建、测试或启用；严格欠账仍红。

**01-01 15:03:36（UTC+8）｜[#1344](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1344) `8d9e1965` 实际完整首 WEST 去返源码静审统计：** 五原入口405/596、联合原两个CLI409/596；不可达187＝43登记＋144未登记。原扫描直接零引用（有导出）49＝38测试引用＋11无；ORPHAN42/CROSS41、未登记7。另明确独立 @3 或 @4 operator/manifest CLI 与其真实两 Vite 源入口各415/596（各46直接零引用），两个上下文共同417/596（45直接零引用、38测试＋7无、3未登记）；不把独立上下文当登记默认入口。服务器目录82/17、客户端16/2、17目录环不变。1230真实全量原文与独立 Git blob 核对，无门禁或测试执行；严格仍有欠账，实际入口未构建/启用。保留 #1342 END-13 与 #1343 外组修正。

**01-01 14:41:23（UTC+8）｜[#1340](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1340) `591651d2` 完整私有入口源码静审统计：** 原五应用395/584、原两 CLI 联合399/584；185不可达＝43登记＋142未登记。原审计直接零参考47（38测试引用、9无）、ORPHAN42/CROSS41、5未登记；独立新增 operator/manifest CLI 和两个 Vite 实际源入口仅单列真实消费404/584、直接零参考45（38测试、7无），不冒充默认门禁根。原服务端目录82/17、客户端16/2及17目录环不变，严格门禁未运行且仍有缺口。1214真实原文及Blob SHA核对，623测试文件不改，未构建、运行、测试或公开。

**01-01 14:07:32（UTC+8）｜[#1337](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1337) `c591af66` 实际源码静态复核：** 579生产文件；五原应用根393/579，联合两个真实 CLI 静态根397/579；新增三文件均实际可达。不可达182＝43登记＋139未登记，直接零引用46（38有测试引用、8无）；ORPHAN42/CROSS41、四未登记、623测试源、17节点原目录环不变。服务端目录82边/17未登记，客户端16边/2未登记。实际全部生产/测试/3 CLI 原文核 SHA，不是门禁运行/测试通过；严格缺口仍红。普通 R2 0/9；未启用。

**01-01 13:13:21（UTC+8）｜[#1334](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1334) `aced647c` 晨曦原邮班源码静态复核：** 实际10源目标（3 新生产文件、7 替换）及 README；五原应用根390/576，联合原两个明确实际 CLI 静态根394/576；新增独立纯域邮账、真实原生站方证明与同档本人邮账 owner 三文件均静态可达，无旧可达丢失。不可达182＝43登记＋139未登记，直接零引用46（38有测试引用、8无）；ORPHAN42/CROSS41 未改，四缺项仍为两炼金纯域、#711 composer、晨曦独立phone。623实际测试源码、CLI根与五原应用加载探针未改；严格缺口仍红，源码计数并非实际运行门禁或加载。新选版手机独立入口未打包/安装，普通R2仍0/9；未运行 CLI、门禁、测试、构建或启用。

**01-01 12:00:12（UTC+8）｜[#1330](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1330) `cf15c8a4` 晨曦双水线源码静态复核：** 13源码目标（11新生产文件、原 Driver/Room 两文件）及 README；五原应用根387/573，联合原两个实际 CLI 静态根391/573；182不可达＝43在册＋139未列，直接零引用46（38有测试引用、8无），ORPHAN42/CROSS41。新增11生产文件中10静态可达，既有现任居民源及原战役手册2文件静态可达，无旧可达丢失；新增独立phone无直接生产/CLI或测试引用，未列4个（两炼金纯域、#711 composer、晨曦独立phone）。623测试源码含外组 WS-FND-943，文件清点非已执行；未改入口、CLI 根/加载探针、允许名单或门禁，严格缺口仍红，不称门禁、浏览器、正式区域或全项通过。

**01-01 08:30（UTC+8）｜[#1318](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1318) `acb1f978` 已合｜实际基线 `0a2747b5`。** 用户 08:18 仅批准摘除 actor 三处共同过时登记、同步准确计数。双独立实际源码复审 `actor_registry_x_0101`、`wld_codec_x_0101`；378/561可达，183不可达＝43有效在册＋140未列；ORPHAN42/CROSS41，原 CLI 口径、探针、严格模式与测试原样。源码合入，未运行门禁或测试。

**01-01 08:50:44（UTC+8）｜[#1320](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1320) `b16f86b7` 原普通房地形协议静态复核：** 只在原有真实应用/CLI 根路径引入被服务端与客户端共同消费的 `shared/net/terrain_generation.ts` 一处新生产文件；现生产 562 个，五应用根可达 375 个，联合两个真实 CLI 静态根 379 个；183 不可达＝43 在册＋140 未列，直接零引用 45（38 有测试消费、7 无引用），ORPHAN42/CROSS41 不变。原告警、加载探针、测试和门禁无改，未运行。

1. 先读[零引用审计](../scripts/orphan-audit.ts)的扫描范围。历史基线 `a74f5f35`，变更 CLI 分类前静态清点在生产目录中找到 47 个零引用模块。其中 39 个有测试引用，3 个未登记。另外 8 个没有测试引用，均已登记。登记表合计 44 条。当时脚本目录不在该扫描范围；本轮窄批见下。以机器行 `unlisted` 和逐文件引用为准。旧版非严格模式会错误打印「全部已登记」。[报告摘要](../scripts/orphan-audit.ts)现按有无测试引用分别列出未登记数。报告模式退出 0 只说明脚本完成，严格模式仍会拒绝未登记项。
2. 逐项核对下表的运行入口与测试引用。区分生产目录扫描、命令行装配、仅有判据三种情况。保留定义者、真实调用者、需要的权限及未具备的前提。

| 模块 | 原调用证据与缺口（历史基线 `4b96acc9`，仅源码） | 处置方向（原选项及当前状态） |
| --- | --- | --- |
| [账号](../server/src/auth/play_accounts.ts) | [开服入口](../scripts/play.ts#L257-L282)打开账号库并给 WebSocket 验证传入账号服务；[账号工具](../scripts/play-accounts.ts#L24-L60)用于邀请码、封禁与重置口令；[920](../tests/WS-FND-920-play-accounts.test.ts)是另一个测试引用。两个真实命令入口此前都在生产目录扫描之外。 | 原建议已按下述窄批落实：真实 CLI 单列为静态消费入口，让直接引用和传递可达性共用同一名单。不把整个 `scripts/` 算成生产，也不将 CLI 加入会实际导入模块的探针。 |
| [炼金领取](../server/src/alchemy/forge_collect_plan.ts) | [727](../tests/WS-FND-727-r2-forge-collect-receipt.test.ts)引用纯结算决策；普通炉仍走[既有取回](../server/src/net/actions/use_alchemy_furnace.ts#L998-L1032)，从[内存邮箱](../server/src/alchemy/forge_jobs.ts#L161-L166)取走结果后结算，不是新方案的同档订单及可回读凭据。 | 保留为未接入候选。若另批接线，先绑定同档同世代本人、订单及实包版本，用原生写者一次提交订单、扣发及收据。超时不当作已付或未付，不只接付款。 |
| [炼金展示](../server/src/alchemy/discovery_offer.ts) | [733](../tests/WS-FND-733-alchemy-discovery-offer.test.ts)引用只读分类；[现有面板](../client/src/ui/alchemy_panel.ts)读取旧炉回执，未接真实订单与持久状态来证明未付候选、付款、释放预约或退款。 | 保留为未接入候选。若另批展示，先验证当前查看者并读取同一真实订单的已审候选和持久收据。旧模板及已知配方不改，不展示原始供应商输出。 |

上述是静态证据和分开的处置方向，不是审计通过、炼金接入或运行验证。三项不要合并处理：账号的扫描口径差异已源码纠正，炼金两项是真实的生产接线缺口。

3. 已按下述窄批调整，验收仍须按原规则。用原 [90](../tests/WS-FND-90-gate-truth.test.ts)、[103](../tests/WS-FND-103-gate-selfproof.test.ts)、[117](../tests/WS-FND-117-judgement-hardening.test.ts)、[522](../tests/WS-FND-522-npc-panel-reachable.test.ts) 核对。保留严格模式结果与登记理由，禁止添加虚假引用或把未接入项统称为验证脚本。[WG-08-14](../tests/WS-FND-08.test.ts#L310-L313) 还明确要求炼金模块不进入不可达白名单。

**01-01 01:37:53（UTC+8）｜[#1304](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1304) `c7098f10`：** 用户仅批准「CLI 静态分类与过时断言」。[唯一 CLI 根字面表](../scripts/scan-scope.ts)仅列 `scripts/play.ts` 与 `scripts/play-accounts.ts`；[可达验证](../scripts/verify.ts)、[直接零引用审计](../scripts/orphan-audit.ts)、独立[自校镜像](../scripts/gate-selfcheck.ts)分别只读实际相对导入，不全扫 scripts、不加载或执行 CLI，保持原五应用根加载探针、严格模式与可达白名单44条。静态可达317/505→321/505；184不可达内44已列、140未登记（源推算非门禁实测）。GM 服务原真实 CLI 调用使零引用登记44→43，与可达白名单不同；文件、调用和权限不删，[522-5](../tests/WS-FND-522-npc-panel-reachable.test.ts)仅纠正过期死文件断言，要求文件仍在且审计给实际 `scripts/play.ts` → `gm_server.ts` 消费边。两个炼金纯模块仍未接真实订单/持久收据，不登记、不放宽原规则，普通炉仍旧。实际六文件经 `end02_x_0101` 与 `g65_docs_x_0101` 独立源码静审；未执行 CLI、原门禁、测试或构建，不称全部通过。

**01-01（UTC+8）｜实际源码 [#1312](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1312) `dffd5493` 当时静态清点（历史口径，非当前登记）：** [#1304](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1304) 的 CLI 静态分类和老 GM 断言窄批仍保持原样；317/505→321/505 是当时的历史读数。#711、潮盐、云缆、夜窑四批私域源码串行合入后，按现行两个扫描器口径（含 `server/src/build` 五个生产文件）读树及实际变动源码，生产561个，五应用根可达374个，联合两个明确 CLI 静态根可达378个（新增4个，实际脚本消费源仍只有 play/play-accounts/soak）；不可达183＝有效在册43＋未列140。可达登记仍有44条：仅原 `original_ordinary_play_actor.ts` 一条旧零引用理由已失实，现在由 Room 的实际 JOIN、MOVE、frame、acquisition 等值调用、Driver 字面动态导入及原木剑动作消费；仍待用户单独裁定，未摘任何登记。旧字面构成包含此一失真项（等裁决34中有效33，债桶37中有效36，非债7不变），不将43个有效在册冒充现行字面名单。

另按直接导入口径，生产零引用且含顶层导出45个（38有测试引用、7无测试引用）；`ORPHAN_KNOWN` 字面43条中42有效，`CROSS_ANNOTATION` 字面42条中41有效，过期均仅同一 actor；未列3个仍为 [forge_collect_plan](../server/src/alchemy/forge_collect_plan.ts)、[discovery_offer](../server/src/alchemy/discovery_offer.ts)（真实测试消费）与 [#711 composer](../server/src/net/original_ordinary_own_711_composer.ts)（真实零引用导出），不可把前两项列进白名单。[云缆 phone](../client/src/r2_original_cloud_empty_kit_private_phone.ts)／[夜窑 phone](../client/src/r2_original_night_rack_shift_private_phone.ts) 是独立自挂载且无实际生产/CLI 相对导入的未列源（无顶层导出，不属于这45个）；[云缆 composer](../server/src/net/r2_original_cloud_empty_kit_private_composer.ts)／[夜窑 composer](../server/src/net/r2_original_night_rack_shift_private_composer.ts) 经各自 composition-read 的字面动态导入进入静态闭包，但原自选装配 API 仍没有外部装配者、监听或手机正式入口，不能据此宣称运行接入。当前 verify 源内计数自称仍为44/44，而两张表实际字面44/43；旧自称、actor 摘除与其他门禁变更均待单独裁定。本次两个扫描器、加载探针、白名单、严格判据、自校、测试均不改；622个测试源码 SHA 与前次逐源清点完全相同，未执行 CLI、门禁、测试、构建或运行。本快照并非 actor 摘除授权，也非欠账销项。

## END-08

01-03 02:27（UTC+8）　基线 `61ee32cf` 叠加 root-29 的 `39d4a44a` 和复审修订 `38fc7d94`。[城镇保护](WS-04-mob-ai.md#本人选档的城镇保护)移除 mobs 到 db、net、sim 三条回边。按 244 的相对导入口径独立静态清点，服务端 84 → 81 条，未登记 19 → 16，最大强连通分量由 17 个目录减到 10 个（auth、build、db、index、net、npc、physics、quests、sim、world）。客户端 19 条，未登记 5 条，无目录环。两端都没有多余许可。

下一步逐项核对 index 到 systems 的幂等调用及 db 到 bosses、combat 的真实持久化接口。先辨明运行值和类型，再由原装配层交付必要读口。net 到 sim 保持独立任务。不得扩许可表、抹掉动态导入或换成字符串拼接。244、40 与实装待跑。

**01-01 20:02:30（UTC+8）｜[#1362](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1362) `63295945` 实际静态目录图：** 服务端 83 条（较 #1358 的 82 加 1，未登记 18，无过时许可），客户端 17 条（未登记 3，无过时许可），shared 内部 4 条；原 17 目录强连通分量仍在，客户端和 shared 无新环，三根越界违规 0（server→shared 630 个相对引用：582→611→630；client→shared 142 个：138→140→142；shared 无越界）。未登记服务端边：auth→world；db→auth/combat/net/quests/sim；index→systems；mobs→db/net/sim；net→sim；npc→sim；quests→net/sim；world→db/net/physics/sim；客户端为 original_ordinary_first_hunt_phone→v1_original_own_711_phone、v1_original_own_711_phone→net/ui。分层禁项仍是 db/mobs/quests/world→net 及 db/mobs/net/npc/quests/world→sim。#1358 糖汐/绯樱纯合同归并消除 world→quests、npc→quests 两边，#1361 四区接线落既有边。#1362 新两边是真实业务依赖：[成长账存取](../server/src/db/original_ordinary_growth_combat_store.ts) 在冷档复验原战斗事实、掉落身份、XP 连续性时直接引用 combat 的原规则与地面切片；[首猎手机入口](../client/src/original_ordinary_first_hunt_phone.ts) 实际调用 [#711 原手机壳](../client/src/v1_original_own_711_phone.ts) 复用同席移动、采制、装备与连接，均非可用类型别名消除的伪边。保留真实依赖，待独立架构重构而不为统计强拆。未改 MODULES 允许表、244 判据或其他组认领；未运行 244/门禁，不称 END-08 解决。

**01-01 12:00:12（UTC+8）｜[#1330](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1330) `cf15c8a4` 晨曦双水线静态目录图：** 实源服务端82条（未登记17）及客户端16条（未登记2）均保持，原17目录大环仍在。仅新选版 NPC 原人观察经实际 scoped RootView 内当前本人 Room 成员钉后失效，移除候选中的 NPC→net 值回引；未新增实际目录边。不改 MODULES、244允许表、其他组认领及现有判据；未运行244或门禁，不称 END-08 解决。

1. 从[分层约定](MODULES.md)和 [244](../tests/WS-FND-244-module-boundaries.test.ts) 列出目录边、实际首个引用、运行时或类型用途及参与的环。基线 `a74f5f35` 的静态相对路径清点给出下列 11 条候选差异，尚未运行套件。先刷新实际源码再取证。

| 来源 | 需复查的目标目录 | 入口样例 |
| --- | --- | --- |
| db | net、sim | [河原私档](../server/src/db/r2_original_orchard_private_file.ts) |
| net | sim | [晨溪宿主](../server/src/net/r2_dawn_creek_formal_host.ts) |
| npc | sim | [居民运行时](../server/src/npc/npc_live.ts) |
| quests | net、sim | [溪湾章节](../server/src/quests/r2_creek_bay_chapter.ts) |
| world | db、mobs、net、physics、sim | [区域](../server/src/world/r2_production_regions.ts)、[河原地形](../server/src/world/r2_orchard_personal_full_geometry.ts)、[夜窑场景](../server/src/world/chapters/r2_night_kiln_encounter_scene.ts) |

2. 优先解释互相回引与跨层依赖。先追 db、net、sim，再核 world 与 npc、quests 的回边。为每条提出抽离最小读口、移动装配或保留依赖的理由及影响范围。类型导入也要计入。
3. 方向确认后小步提交，每轮给出变动前后的边和环。架构允许的新依赖按项目规则同步文档与判据，原本禁止的依赖优先拆解。不能扩大允许列表来覆盖未查明的环。

**01-01（UTC+8）｜实际源 [#1315](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1315) `6f70629b`：** 只把[夜窑原空箱归架几何](../server/src/world/r2_night_own_rack_shift_geometry.ts) 与[夜窑原场景布局](../server/src/world/r2_night_own_rack_shift_layout.ts) 两个 `import type` 从任务层原导出别名直接改为同一既存[共享十成员 `NightOwnOperation` 类型](../shared/types/r2_original_night_rack_shift_private_play.ts)，原别名、结构和运行语义不变。按现行 244 静态相对导入目录图（含类型边），`server/src/world` → `server/src/quests` 恰好去一条，实际目录边 83→82、未登记边 18→17；原 17 目录强连通分量仍在。本轮不改变 `MODULES.md` 的允许层级、244 判据或任何授权，不称解决大环；独立源码静审通过，未运行 244、其他测试或构建，END-08 保持未验。上列 11 条为历史基线候选，不与这次的当前实读数混用。

**01-01 08:50:44（UTC+8）｜[#1320](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1320) `b16f86b7` WLD-07 静态目录图：** 静态实际服务端目录边仍82（未登记17），客户端仍16（未登记2），原 17 目录强连通分量保留；WS 的实际 nominal reader 新引用同属 net，客户端三维渲染至 net 为既有层边，编解码共用 shared 旧目录，不新增层关系或删除原边，原外组认领、MODULES.md、244 判据均不改，未运行；不称解决大环或 END-08 完成。

## END-09

01-01 处置见[裁决记录](R2-TASK-BOARD.md#裁决记录01-01)。已拆分项按 [END-12](#end-12)、[END-13](#end-13)、[END-14](#end-14)、[END-15](#end-15) 接手。

1. 对照[愿景缺口表](GAME-VISION.md)梳理下表各项的最新实现与原证据。历史已修、体验待验、尚缺方案分别标注。先找后来提交，避免重新打开已解决的问题。
2. 每项交当前玩家影响、可选方案、建议、兼容性、旧档处理及回退点。有冻结层、协议或存档变化时附变更记录要求。把尚需产品判断的问题写成可独立回答的一句话。

| 编号 | 复核内容 |
| --- | --- |
| G22、G33、G36 | 核查镜头夹界、组队消息实际接收人、重连降步反馈。分别说明界面、广播与持久化责任。 |
| G45、G50 | 核对异步失败是否进入汇总、静态导入的加载成本。用同一机器和进程条件比较收益。 |
| G62、G63 | 区分儿童遮挡悬赏交付和成年后活动半径。先对照已采用方案与现场证据。 |
| G65、G66、G68、G69 | 分别核对背包分页常量、准备度注释、未读玩法常量、任务表历史增长。清理行为不能丢已有进度。 |
| G71、G72 | 参考[物品实例](CR-DRAFT-ITEM-INSTANCE.md)和[住宅权限](CR-DRAFT-HOME-ACCESS.md)草案，查旧档与物主、访问者的边界。 |
| G73、G74 | 参考[降级持久化](CR-DRAFT-DEGRADE-NO-PERSIST.md)和[奇物展示](CR-DRAFT-ODD-LOOK.md)，核对缓存重读、下行和旧客户端。 |
| G76、G77 | 区分配方是否有用途与地表是否可辨。已有配方合入记录单列，视觉差异需同视角截图。 |

3. 只把已裁定项目转入实施。记录决定人、日期、适用版本、复核人及尚未批准部分。文档草案不能直接作为迁移或发布依据。

## END-10

1. 实际设备与真人到位后先记录型号、系统、浏览器、方向、分辨率和网络。只使用已获准的隔离房间和本人账号。模拟器和合成输入留在 [END-02](#end-02) 或 [END-06](#end-06)。
2. 同一设备分别记录空场、城镇、战斗的帧时间、触摸延迟、长按与双指误触。两名玩家分别记录会合、同时交互、物品归属、断线和重进。把双方录像时间与房间事件对应。
3. 交原始测量、统计口径、样本数、可复现异常和仍缺的机型或人数。没有真机或第二位参与者时明确留空，不能用单人双开替代真人体验。

## END-11

第 6a 项在实际挂载后读取手记行角色。在标题上连写两次同名属性，确认第二次覆盖第一次，手记仍为 `status`。删掉角色写入或让两个元素共用属性表都应失败。

1. 对照[居民面板的挂载代码](../client/src/ui/npc_panel_shell.ts)和 [521 的 FakeEl](../tests/WS-FND-521-npc-panel-shell.test.ts)。挂载时纪要行会执行 `diary.setAttribute('role','status')`。记录首个抛错点，分开核对前五项纯函数和后续六项面板交互。
2. 只在 `FakeEl` 补足属性写入。按元素分别存储字符串，同名属性再次写入时覆盖旧值。保留原事件传播、文字更新计数及全部断言。不要删生产代码的无障碍属性或绕过挂载。
3. 集中验收时按文件头指定的环境执行 `tsx tests/WS-FND-521-npc-panel-shell.test.ts`。对照认领板记录的 5/11，核实全部 11 项及原有展开、刷新、关闭和重复挂载行为。临时撤掉替身的属性方法应能重现挂载错误。记录提交号、实际输出及反例结果，浏览器读屏效果另验。

## END-12

先读[生产炼金失败处理](WS-06-alchemy.md#生产炼金失败处理)。保留 [9140c036](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/9140c036) 原实现的成功对照，另查相同单号重试及 HTTP 200 非法候选对日志和玩家回执的影响。

1. 从[炼金装配](../server/src/alchemy/assembly.ts)沿[任务执行](../server/src/alchemy/forge_jobs.ts)、[缓存](../server/src/alchemy/cache.ts)追到[玩家提示](../client/src/ui/alchemy_panel.ts)。对照[降级设计草案](CR-DRAFT-DEGRADE-NO-PERSIST.md)和[当前裁决](R2-TASK-BOARD.md#裁决记录01-01)，先标出合格、无模型、超时、候选均被拒及旧缓存命中各自的扣料点和发货点。
2. 仅合格结果沿原结算路径入库、扣料和发货。拿不到合格结果时返回明确失败并提示稍后重试。逐路核查占用和预约释放，同一请求重复抵达不能重复扣退。未配模型时保持明确失败，保留合法缓存和固定配方现有语义。遇到无法确认来源的旧数据单列，不能擅自清库。
3. 集中验收用相同原料分别制造成功、失败、重复、断线重连和冷启动重读。对照原料、成品、缓存、配方库、失败提示与请求回执。故意让失败结果写缓存、发货或扣料时应分别有判据拦住。交逐条前后数值、套件输出和未处理的历史数据范围。

## END-13

[CR-35](CHANGE_REQUESTS.md#cr-35-2027-01-01-总装--end-13-异步用例汇总) 已采用方案 B。按 `914f866a` 下的 TypeScript 配置，沿调用签名追到共享 `test`，逐一检查回调的返回类型及其联合成员是否带 `then`。586 个源文件中有 6,209 处直接调用，其中 4 处异步均在 [196](../tests/WS-FND-196-npc-ai-fallback.test.ts) 第 35、48、54、69 行。该统计不含后来新增的判据和运行时生成的代码。[炼金套件](../tests/WS-06.test.ts) 使用本地同名函数登记，再逐条等待，不改调度。

集中验收先看 [460](../tests/WS-FND-460-harness-async.test.ts) 的 13 个隔离场景。第 8 项在首次等待前后都登记子项，父项须排在前面。第 10 项让返回对象自带同名 `call` 属性，真实拒绝仍须入账。第 11 项针对 Node 24 顶层等待永不落定且没有其他活动句柄的情况，要求退出码 13、没有汇总。再核 196 的四个异步用例和同步套件。若需回退，同批撤销框架、196 收尾和 460，保留变更记录并注明回退。

1. 依[异步框架草案](HARNESS-ASYNC-CR-DRAFT.md)登记[冻结层变更](CHANGE_REQUESTS.md)，核准范围见[裁决记录](R2-TASK-BOARD.md#裁决记录01-01)。逐个盘点给 [test](../shared/testing/harness.ts) 传入 Promise 的调用和实际汇总方式，先看 [WS-06](../tests/WS-06.test.ts) 和 [196](../tests/WS-FND-196-npc-ai-fallback.test.ts)。与 [END-12](#end-12) 在同文件中分开修改导入、收尾和业务断言。
2. 同步用例保留原调用、顺序、输出及返回值。异步回调即时接管拒绝，登记时占据原序位，结束后再写结果。异步套件等待全部已登记项落定再输出一次汇总。错误地提前同步汇总时，待定项不得算通过。
3. 集中验收在独立子进程中比较同步必败、立即拒绝、延迟失败、乱序结束和全通过。逐项核对失败名称、分母、汇总次数、返回值和退出码，确认没有漏接的拒绝。删除等待或拒绝处理时至少一项应失败。交实际受影响套件、变更编号与可一并回退的文件列表。

## END-14

先看[翻页后的物品与提示](WS-12-client-net-wiring.md#翻页后的物品与提示)。906 第 11 项走画布完整绘制，保留原第 9 项对单独查询方法的核对。

1. 先获取认领板上的现有候选。比对[背包分页](../client/src/ui/inventory.ts)、[布局](../client/src/ui/panel_layout.ts)、[画布](../client/src/three/ui_binding.ts)与[命中](../client/src/ui/panel_hit.ts)。确认全局格号使用同一页容量，已分页的数据按页内下标读。勿重复改写已有分页实现。
2. 在 [906](../tests/WS-FND-906-mobile-bag-panel.test.ts) 对照第二页可见图标、触点返回的全局格号及提示框内容。单独检测硬编码乘数，避免恰好等于现行页容量时漏报。以 [943](../tests/WS-FND-943-panel-pairing.test.ts) 交叉核对转屏前后的首末格。
3. 校正[急行准备度](../client/src/ui/rush_readiness.ts)注释。未知项不计入已满足数，分母保持全部条件数。保留 [151](../tests/WS-FND-151-party-ui.test.ts) 和 [646](../tests/WS-FND-646-rush-readiness-matrix.test.ts) 行为断言。分别恢复硬编码、重复翻页和错位提示，核实判据能抓到。交候选、合并结果和独立复审证据。

## END-15

1. 集中验收时从 [END-06](#end-06) 选择已完成至少两步的同一账号和原房间，记录最后一次权威步数、可见文案、存档时点与设备尺寸。参考[主线下行](../tests/WS-FND-311-mainline-downlink.test.ts)和[断线隐藏](../tests/WS-FND-315-mainline-offline-hide.test.ts)。
2. 分别验证宽限期内重连和超时后重进。断开前、离线、重新欢迎后首个有效帧、下一次稳定刷新各取一张同视角图，记下是否换席、原步数、新步数以及对应服务器进度。区分尚未收到数据、界面沿用旧值和服务端确实降步。
3. 只交脱敏的仓外记录与最短复现路径。未能取得同人同房证据时写明缺失条件。复现回退则交总装追查，未复现也要写清验证范围。该项不改代码、不新增提示、不回写进度。

## END-16

1. 从[开服入口](../scripts/play.ts)和[服务器](../server/src/index.ts)列出直接依赖。先读 [8de1b128](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/8de1b128) 的三处解析修复。确认[四区地形核对](../server/src/sim/r2_dawn_creek_kiln_archive_native.ts)在 `catch` 后闭合，后续动作与过界函数均在模块顶层导出。
2. 对照[首猎](../server/src/combat/original_ordinary_growth_ground.ts)和[首王](../server/src/bosses/original_ordinary_meadow_bobo_ground.ts)地面物的构造器。Node 24 类型擦除要求显式字段和构造体赋值，原堆栈引用须保持一致。沿[房间层](../server/src/net/room.ts)确认糖汐读口来自[五房文件](../server/src/db/r2_original_dawn_creek_orchard_sugar_private_file.ts)，与 [b300ff10](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/b300ff10) 对照。
3. 集中验收用项目指定的 Node 版本，在临时副本中分别加载这几个模块和入口的直接引用。记录 Node 版本、首条异常、模块路径及进程退出码。分别还原缺括号、构造器参数属性和错误导入，须能识别解析失败和缺导出两类问题。只核导入时不要执行会监听端口的主函数。服务启动和实际游玩另验。

## END-17

1. 固定待审 SHA、Node 和 TypeScript 版本，按[类型检查脚本](../scripts/typecheck.ts)运行 `npm run typecheck`，保存全部诊断、退出码和错误代码分组。出现解析错误先回 [END-16](#end-16)，消除后重查全部文件。记录原提交报告的 305→225 与本次实际读数，不将不同 SHA 的数字相减。
2. 核对 [83495375](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/83495375) 的两处修复。晨曦 [lookupRequest](../server/src/db/r2_original_dawn_two_waterlines_private_file.ts) 只返回已提交回执或空值。风廊[角色](../server/src/net/r2_original_wind_shift_order_private_actor.ts)在世界判空后捕获同一个实例，后续闭包仍核对原房、原身体和当前连接。其余问题按模块认领，先修错误读口，再修类型推断。
3. 从实际写入者追踪字段、单位和版本。核对未初始化、过期、重复、失败及冷续分支，遇到错误值不得确认成功。保留严格设置、[类型基线](../scripts/typecheck-baseline.json)及原断言。提交前比较最终树与主干，交文件清单、未消除错误、独立复审人和集中验收场景。按现行基线判定，历史门槛不作为新上限。

## END-18

1. 从[首王事务](../server/src/net/original_ordinary_meadow_bobo_store.ts)追到[备料现场](../server/src/sim/world_sim.ts)，记录原物格、版本、脏位、屋顶、流体、观察表、再生队列和持久化页。对照 [5d27a940](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/5d27a940) 与 `4cd2fc66`。后者由[原世界声明](../server/src/net/original_ordinary_bobo_economy_permit.ts)同时核对空闲事务上下文和本次工作对象。
2. 集中验收在隔离副本中让原格变更后、事务提交前失败。先证明原回执缺失、原记录未变且事务已退出，再逆序撤销。逐项比较第一步的现场与实际库存。成功时只返回未执行，原材料可按原流程重试。
3. 另查已经提交、回执结果未知、换世界、换工作对象、落盘前像不同、现场后像不同和已发布。任一证据不符都不得覆盖现状。记录失败位置、返回状态、前后格值与队列差异，严禁在不明结果上二次补偿。

## END-19

1. 逐一核 [WEST](../server/src/net/r2_dawn_west_roundtrip_actor.ts)、[河原](../server/src/net/r2_dawn_creek_orchard_actor.ts)、[四区](../server/src/net/r2_dawn_creek_kiln_archive_actor.ts)、[五房](../server/src/net/r2_dawn_creek_orchard_sugar_actor.ts)、[糖汐](../server/src/net/r2_original_sugar_own_local_private_actor.ts)和[回页](../server/src/net/r2_archive_case_relay_actor.ts)。用同一角色的快照核当前生命，用房间玩家记录核上限，分别与世界生命组件对照。首入和冷续各测一次，再分别改错角色、当前值、上限，均须拒绝。
2. [房间保存](../server/src/db/repo.ts)返回行数、字节和已写段数。与同次导出的实际段数逐一对账，包括无仓库段的版本。玩家保存另查跳过和丢弃。少写一段、错档、错误帧和同槽新增物料不得确认。回读和保存的结果形状分别核对。
3. [风廊](../server/src/db/r2_original_wind_shift_order_private_file.ts)从本次封存根获取同房同世界的活动视图，检查居民落盘与地形保存前后的有效性。[夜窑](../server/src/net/r2_dawn_creek_kiln_archive_night_work.ts)同时要求流体量为零、种类为 `NONE`。增测失效根、异房、非零流体和有种类零量。交首入、封存、同档重开、错误分支证据。对照 [19b5905b](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/19b5905b) 时保留生命上限交叉校验与段数确认。
