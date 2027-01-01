/**
 * 「实现存在但生产跑不到」扫描器 —— 永久门禁。
 *
 * 用法:
 *   node scripts/orphan-audit.ts              # 报告(不失败)
 *   node scripts/orphan-audit.ts --strict     # 有 L2 未登记项时失败
 *   node scripts/orphan-audit.ts --baseline   # 重新生成已登记清单
 *
 * ## 为什么需要它
 *
 * 本项目**第 5 次**踩同一个坑,每次都是事后偶然发现:
 *   1. 流体相变产物 `pendingObj` 只进不出 —— 实现完整,编排层不收
 *   2. `components.ts` 40 项电路件 —— 单测全绿,生产闭包里没有它
 *   3. 炼金 6 模块 —— 3626 行零引用
 *   4. 八步伤害公式 505 行 —— `computeDamage` 生产调用点 = 0
 *      (**2026-11-12 已接线,此条保留作历史**;`WorldSim.attackMob` 现在真的调它,
 *       八步在生产 API 上逐步跑通 —— WS-10 从 44 涨到 60 块就是这条的证据。
 *       ⚠️ 但注意 `attackMob` 自身**仍只有 tests 调用者**:它所在的 `sim/` 层
 *       只经 `demo.ts` 可达,而 `RoomRuntime` 至今不认识模拟层(见 `backlog.ts` US2)。
 *       ⇒ 「接线了」与「端到端闭合」是两件事,别用前者冒充后者。)
 *   5. 客户端 8 模块约 2500 行 —— 有单测,浏览器从不加载
 *
 * 每一次的症状都一样:**实现存在 + 测试全绿 + 生产不跑到**。
 * 前四个门禁(`checkReachability` 等)都看不见,因为它们查的是
 * **文件级 import 图**,而这类缺陷的文件往往被 import 了、
 * 只是里面的东西没人用。
 *
 * ## 判据(只查最危险的一类,避免噪音)
 *
 * **L2 测试专用**:模块有 `export`,但除自身外**只有 `tests/**` 引用**,
 * `server/src`、`client/src`、`shared` 与真实 CLI 静态消费源中零引用。
 * ⇒ 实现存在、测试绿、生产永不执行。
 *
 * 不查「导出符号零调用」那一档 —— 假阳性太多(工具函数、未来 API),
 * 会让门禁退化成噪音然后被忽略。**一条会误报的门禁等于没有门禁。**
 *
 * ## 已登记清单
 *
 * `ORPHAN_KNOWN` 里每条都必须写明**为什么不接**与**接入条件**。
 * 自检:
 * - 登记项若已变可达(生产里出现了引用) ⇒ 报「应移出」;
 * - 登记项若文件不存在 ⇒ 报「失真」;
 * - 未登记的新 orphan ⇒ 报「新增」。`--strict` 下升级为失败。
 *
 * 这套自检与 `verify.ts` 的 `UNREACHABLE_EXEMPT` 同一思路 ——
 * 白名单必须自己会失效,否则它会因事实变化而静默放宽。
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep, dirname, resolve } from 'node:path';
/* ★ 扫描范围的**唯一事实源**。不要在本文件另写一份跳过列表 ——
 * 起因实测:7 个判据里只有 1 个的跳过列表含 `_probe_sandbox/`,
 * 其余 6 个会走进队友的整仓副本,把 HEAD 的问题报成"本轮新增"(BOM 假红 3 个)。
 * ⇒ 判据:凡**仓库的副本**,对它的结论**不是关于本仓的结论**。 */
import { shouldSkipDirAtDepth, STATIC_CLI_IMPORT_ROOTS } from './scan-scope.ts';

const ROOT = resolve(import.meta.dirname, '..');
const STRICT = process.argv.includes('--strict');
const REBASE = process.argv.includes('--baseline');

/**
 * 已登记的生产零引用模块。
 *
 * 每条:`[相对路径, 为什么不接 / 接入条件]`。
 * 理由必须 ≥8 字符且说清**卡在哪**,否则自检报「未写明理由」。
 */
export const ORPHAN_KNOWN = new Map<string, string>([
  ['server/src/invariants.ts', '门禁侧快照不变量检查器(WS-FND-128):8 条纯函数不变量 + 手工快照反例/注入自检的 SSoT。属 gate-only 家族:门禁 `runSelfcheck()` 真消费(进程内调用,算进 pass/fail 与退出码),生产侧真 importer = 0(只被 scripts/invariants.ts 与 tests/WS-FND-128 消费)⇒ **不是欠账**。措辞与 `verify.ts` 的 UNREACHABLE_EXEMPT 同条一致(2026-11-19 门禁接上后登记)。接入条件:**不接** —— 生产侧 import 它只会把门禁专属校验拖进运行时闭包。'],
  /* ── 已接线的组(entries 保留在此仅作历史记录,不再列于表中)──
   *
   * 2026-11-12 两批接线,本表从 25 条收缩到 14 条:
   *   · WS-06 炼金 7 条 → `WorldSim.forgeAlchemy()`
   *   · WS-05 Boss 3 条 → `WorldSim` 慢帧 `bossRaid.tickBosses()`
   *   · WS-08 物流 1 条 → `WorldSim` 慢帧 `tickLogisticsStep()`
   *   · 客户端 8 条 → `three/ui_binding.ts` + `ui/panel_layout.ts`
   * 每次接通,本表的自检都报一次「已可达,应移出」——
   * **本表自检至今抓出过我 8 次误登记。** 若没有那道自检,
   * 白名单会越积越宽而门禁全程绿色。
   */
  /* ── 服务端:等编排层接线 ── */
  /* ⚠ `wiring/components.ts` **不在此表** —— 它被 `world_sim.ts:84` 以
     **裸 import**(`import '../wiring/components.ts';`)引用,因此**可达**。
     我的初版扫描器用正则找 `from '…'`,漏掉裸 import,把它误报成 orphan。
     详见 `extractRelativeImports` 的注释与「词法自检」一节。 */
  /* ── 2026-11-14 task-84(WS-11 缺口 A:对局运行时)接线 2 条 ⇒ 摘除 ──
   *
   * 接线方式 = `WorldSim` 慢帧 `tickPartyStep()`(2Hz,`dt = SIM_SLOW_DT`),
   * 由 `world_sim.ts` 的 `tick()` 在 `isSlow` 块内调用(刻意放在
   * `if (this.wiringOn)` **之外** —— 否则 `wiring:false` 的房间会静默冻结对局)。
   *
   * ★ **本次只摘 2 条,不是 4 条 —— 这个数是算出来的,不是数出来的:**
   *   `coop/rush_order.ts` 与 `party/scoring.ts` **从来不在本表**。
   *   它们有非零引用(modes/scoring/afk 的仅类型或内部导入),
   *   按本表的「零引用」口径从来不成立。
   *   只有 modes / afk 原为 **0 引用**,被 `world_sim` **直接 import** 后
   *   引用者 0 → 1,才从 orphan 转可达。
   *   ⇒ 「可达性白名单摘 4 条 + 本表摘 2 条」**不矛盾**,是两个不同的集合。
   *   ⚠️ 若照「摘几条减几条」去改本表,会多减 2 条;而报错形态是
   *      `verify.ts` 的 `orphan ⊆ 可达性白名单` 不变量 ——
   *      **它看起来像可达性算错了,不像本表改错了**。
   *
   * ⚠️ 本表**不变量**:orphan ⊆ 可达性白名单(`verify.ts` 的那条自检)。
   *   摘可达性白名单时**必须同步摘本表**,否则报「两套判据矛盾」。
   *   本次实测正是如此:`orphan-audit` 报 modes/afk「已可达,应移出」,
   *   而白名单已摘 ⇒ 两套判据互相矛盾。
   *   ⇒ 故理由必须写到「**谁接的、接在哪**」。旧文案是
   *     「待编排层按房间模式分发」/「待房间 tick 调用」—— 这类**目录级、
   *     笼统的理由在事实变化后会继续豁免**,不会自己失效;
   *     与 `UNREACHABLE_EXEMPT` 的「理由过时」是同一个病。
   */
  /* ★ 2026-11-19(第六轮):`server/src/prank/immunity.ts` **已可达 ⇒ 摘除**。
     接线路径(值导入,不是类型边):`sim/world_sim.ts` → `party/actions.ts:45`
     → `prank/actions.ts` → `prank/toys.ts` → `prank/immunity.ts`。
     本表自检那次「已可达,应移出」就是本轮的发现机制 —— 留着会让
     「登记 10 / 实测 9」永远不相等(FND90-6 / FND103-12 / FND117-6 都钉着这个等式)。 */
  /* ⚠️ 2026-11-14 订正措辞(task-84 顺手;旧文案是「WS-08 电路可视视图;待客户端接线」)。
   *
   * **归属不变:它仍是 orphan。** 改的只是理由 —— 旧措辞把两件**方向相反**的事
   * 压成一件「待接线」,而 task-81 已实测否掉:
   *   · 服务端侧不是「等接」,是**根本不该接**(纯视图计算、非世界状态;
   *     挂 tick = 每帧丢弃的假可达 —— 与 `coop/rush_order.ts` 的情形**正好相反**)。
   *   · 客户端侧不是「缺一个调用点」,是**宿主不存在**,且缺两样:
   *       1) WireView 下发报文(协议层):实测 `wire.ts` 里 tiles/Tile/grid 各 **0 次**
   *       2) 铺线 UI 面板(UI 层)
   *   · 且客户端**无法**直接 import 本文件 —— 跨层守卫禁止 client 相对说明符
   *     落到 server 之下(task-81 注入真越层文件实测确认能拦)。
   * ⇒ 教训:「待 X 接线」这类措辞会在 X 被证伪后**继续豁免**;
   *   理由里必须写明**卡点是哪两件事,以及各自当前实测状态**。
   * `verify.ts:1406` 那条已是订正后的措辞,此处与之对齐。
   *
   * ⚠️⚠️ **本表的条目必须写成「一行一条」,不许换行续写 `+ '...'`。**
   *   原因:`verify.ts:3970` 用 `/\[\s*'([^']+)'\s*,\s*'([^']*)'\s*\]/g` **文本解析**本表,
   *   而该正则要求路径与理由**在同一行**且理由里不含引号。
   *   我第一版把这两条写成多行(`['path',` + 换行 + `'理由' + '理由'],`)⇒ 解析器
   *   **静默丢弃了这 2 条**(实测:真 7 条、解析出 5 条),而 `orphan ⊆ 白名单`
   *   这条不变量**只在被解析到的条目上生效** ⇒ 这两条从此**不受那道门禁保护**,
   *   而门禁**全绿**。本文件只有 `orphan.size === 0` 一种自检,抓不住 5 vs 7。
   *   ⇒ 与「理由文本里的错误不会红」同族:**登记的形态本身也是要审计的对象**。
   *   已回报 Lead(见 task-84 报告),但**修复不在我的写域**(`verify.ts` 是 Lead 的)。 */
  ['server/src/build/wiring_view.ts', 'WS-08 四色电路暗线视图(**实现测试在 WS-03,非 WS-08**)。服务端侧**根本不该接**(纯视图计算、非世界状态;挂 tick = 每帧丢弃的假可达);客户端侧卡点是**宿主不存在** —— 缺 WireView 下发报文(协议层 tiles/Tile/grid 实测各 0 次)+ 铺线 UI 面板,且跨层守卫禁止 client 相对说明符落到 server 之下(task-81 注入实测可拦)'],
  /* ═══ ★ 2026-11-19:`server/src/mobs/taming.ts` **已可达 ⇒ 摘除** ═══
    摘除方式:宠物容器搬进 `mobs/taming.ts` 第 6 节(**按玩家存**:`roomId → ownerId → petId`),
    生产入口是 `net/actions/breed_tame.ts` 的 `BREED_TAME`(`createPetRecord` / `feedPet` /
    `commandPet` / `sendToRanch` / `forgetRoomPets`)⇒ 它有了**生产 importer**,不再是孤儿。
    ⚠️ 两处白名单必须同步摘(`verify.ts` 的 `UNREACHABLE_EXEMPT` 已摘):否则
    `verify.ts` 的 `orphan ⊆ 可达性白名单` 与「登记 ↔ 实测」互校会互相矛盾
    (`tests/WS-FND-90` 钉着 登记 == 实测 + 死文件)。旧措辞「等宠物容器 + 驯服交互」
    正是那种**事实一变就继续豁免**的笼统理由 —— 与 `wiring_view.ts` 那条同一教训。 */
  /* ★ 2026-11-14(task-83 选乙):`client/src/net/prediction.ts` **已从本表摘除**。
     旧理由写的是「等客户端网络层 —— 服务端侧不该接」。前半句早就不成立
     (网络层在岗,卡的是**输入端**),而输入端已补:见 `net/input.ts` +
     `net/predictor.ts`,由 `client/src/main.ts` 装配。
     ⚠️ 摘除必须留痕:否则"它还在等接线"这个印象会一直留着,
        而**没人再读的那条理由**正是这张表腐烂的方式。 */
  ['server/src/db/memory_db.ts', 'WS-07 内存库;生产走 sqlite 驱动,仅测试用'],
  ['server/src/content/handshake.ts', '内容握手;待房间 join 时校验'],
  ['server/src/content/baseline.ts', '内容基线锁;仅门禁与测试使用'],
  /* ── 客户端:8 个模块已于 2026-11-12 **全部接线**,整块摘除 ──
   *
   * 曾经这里有 7 条(audio / boss_hud / inventory / pixel_easel / recipe_tree /
   * state_machine / blueprint / roof_transparency)。**本表自检把它们逐条抓了出来**
   * —— 每接通一个,它就报一次「已可达,应移出」。
   * 现有装配:`three/ui_binding.ts`(Canvas2D 覆盖层)+ `three/audio_out.ts`
   * (WebAudio)+ `ui/panel_layout.ts`(布局纯逻辑),由 UI 状态机驱动。
   * 客户端不再有「生产零引用」模块。
   *
   * **留作教训**:这张表自检抓出过我 **5 次**误登记(把已可达的写进来)。
   * 若没有那道自检,白名单会越积越宽而门禁全程绿色 ——
   * 与 `UNREACHABLE_EXEMPT` 的「理由过时」是同一个病。 */
  /* ── 2026-11-17:4 条「新增未登记」—— 全部是**登记缺失**,不是新缺陷 ──
   *
   * `--strict` 报的这 4 条一直是 orphan,只是**从未登记**。逐条定性:
   *   · `shared/` 三条(harness / types/events / constants/cooking)—— 属 **gate-only 家族**:
   *     门禁/判据真消费、生产 0 引用。理由与 `verify.ts` 的 `UNREACHABLE_EXEMPT`
   *     里那三条**逐句对齐**(否则同一处欠账会有两套措辞,而事后**没人对得起来**)。
   *   · `server/src/net/room.colyseus.ts` —— 属 **colyseus 入口家族**:它是
   *     `verify.ts` 的 `PROD_ENTRIES` 第 3 项(由 `server/src/index.ts` 装配层实例化),
   *     按构造不会被任何**相对 import** 引用 ⇒ 本扫描器**天生**把它判成孤儿。
   *     ⚠️ 这正是「两套判据口径不同」:可达性侧按 `PROD_ENTRIES` 做根 ⇒ 说它可达;
   *     本侧按直接引用 ⇒ 说它零引用。两边都对,含义不同。
   *
   * ⚠️⚠️ **已知跨门禁后果(修复不在本文件写域,verify.ts 是 Lead 的)**:
   *   这 4 条一登记,`verify.ts` 的 `checkOrphanList` 与 `checkWhitelistCross` 会红 ——
   *     1) `orphan ⊆ UNREACHABLE_EXEMPT` 对 `room.colyseus.ts` **不成立**
   *        (它是可达根,而那张白名单只收「传递不可达」);
   *     2) **R1**(可达 × 孤儿)同因触发:可达闭包以 `PROD_ENTRIES` 为根,入口必然在内;
   *     3) **R2**(双向标注):harness / events / cooking 三条**同在两表**,
   *        而 `CROSS_ANNOTATION` 里没有它们 ⇒ 报「同在两表却无交叉标注」。
   *   ⇒ 正确修法全在 `verify.ts` 侧:(a) 把 `PROD_ENTRIES` 的成员从 R1 与子集判据里排除
   *     (入口按构造零相对引用,这不是欠账),(b) 给那三条补 `CROSS_ANNOTATION`。
   *     本文件只负责「登记 + 写明理由」,**不重复实现**那两条判据(同族错误见上方注释)。
   *
   * ⚠️ 措辞必须与 `UNREACHABLE_EXEMPT` 一致 —— 「理由过时」是那两张表共同的病,
   *   而**两条理由不一致**会让读者以为这是两处欠账。 */
  ['shared/testing/harness.ts', '测试夹具(`ok`/`eq`/`test`/`results` 与汇总打印);生产侧真 importer = 0 —— 它只被 tests/** 消费(78 个测试文件的公共 harness)。属「gate-only」家族:与 `server/src/content/baseline.ts` 同判据(门禁真消费它,生产不消费)⇒ **不是欠账**。接线条件是「两侧都不该接」,不是「等谁接线」:它住 `shared/`(跨层契约目录),若被生产 import 反而是缺陷(会把测试依赖拖进生产闭包)。措辞与 `verify.ts` 的 UNREACHABLE_EXEMPT 同条一致(2026-11-17 登记)。'],
  ['shared/types/events.ts', '契约先行(D-19 第 2 条 / RULINGS-DRAFT EVENT-BUS U6):29 种事件名的命名空间 SSoT。属 gate-only 家族:判据反向扫生产文本防过期(WS-FND-66 第 7 组);生产侧事件名仍是扁平字符串 ⇒ **等编排层接线**,不是缺文件。措辞与 `verify.ts` 的 UNREACHABLE_EXEMPT 同条一致(2026-11-17 登记)。'],
  ['shared/constants/cooking.ts', '契约先行(D-19 第 2 条):FOOD_PARAM_SLOTS 中性值表(刻意不含平衡数字,只留待平衡注记)。属 gate-only 家族:判据真消费(WS-FND-66),生产侧由 `shared/types/cooking.ts` 的合并函数间接消费 ⇒ **不是欠账**。措辞与 `verify.ts` 的 UNREACHABLE_EXEMPT 同条一致(2026-11-17 登记)。'],
  ['server/src/net/room.colyseus.ts', 'colyseus 入口家族:Colyseus 房间,由 server 装配层(`server/src/index.ts` 的 `createHost`/`assemble`)实例化,**不靠相对 import 引用** ⇒ 本扫描器按构造判它孤儿。同一文件在可达性侧是 `verify.ts` 的 `PROD_ENTRIES` 第 3 项(口径:从入口做 import 闭包)⇒ 两侧结论都对但含义不同,见上方跨门禁注释。接入条件:**不接** —— 给它加一个相对 importer 才是缺陷(把入口塞进闭包 = 假可达)。'],
  // 2027-01-01:GM 服务由真实 play CLI 静态引用，故摘原零引用登记；保留文件、调用与权限原样。
  // 2026-12-25 如实登记:以下 34 条没有生产 importer,是欠账,不是放行结论;接还是删未裁决。另有 2 个 `alchemy/` 文件故意不登记(`WS-FND-08` 不许它们进不可达白名单),继续按未登记报红。
  ['client/src/three/r2_creek_journal_traveller_controls.ts', '溪湾手记面板与署名台的本机挂载。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-840;12-16 aac8f96 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_creek_layered_scene.ts', '晨溪分层场景拼装。生产侧没有 importer,测试或脚本引用 3 处,含 WS-FND-787;12-16 b10a452 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_creek_local_actor.ts', '本机受控角色映射到晨溪独立立牌。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-757;12-16 6a5e6fa 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_starter_author_surface.ts', '晨曦开局的作者演练入口,须显式开启。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-841;12-16 1a3615f 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_face_components_png_runtime_decode.ts', '只解码已审的脸部部件 PNG。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-770;12-16 d302983 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_creek_history_card.ts', '溪湾个人历史只读卡片。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-777;12-16 4f7bfbe 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_creek_waterworks_card.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):上闸水情私有卡片;12-18 4798897 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_rehearsal_warning_card.ts', '演练预警只读卡片。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-784;12-16 8750cec 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/merchant_quote.ts', '货栈货架与价格的只读预览。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-785;12-16 903a094 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/original_ordinary_play_actor.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):显式选定的普通主人席位;12-23 a9c872a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_dawn_creek_preview_routes.ts', '本机夹具的请求适配器。生产侧没有 importer,测试或脚本引用 4 处,含 WS-FND-810;12-16 1ff4dea 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_kiln_salt_dry_cliff_terrain.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):窑盐干崖私有地形与同档冷读;12-23 5def393 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_original_formal_dawn_https.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):运营者自持的可选直连 HTTPS 组装;12-23 4692de8 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/npc/r2_creek_bay_contact_frame.ts', '由当班见证推出工坊接头信息。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-736;12-16 ec6910a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/npc/r2_family_birth_preview.ts', '家户新生儿外观的确定性演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-783;12-16 cfacc66 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_clockwork_archive_preview.ts', '发条档案馆门厅的隔离演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-756;12-16 bb5c175 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_creek_bay_story_resume.ts', '溪湾个人故事记录续读。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-766;12-16 113b15d 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_creek_orchard_campaign.ts', '溪湾北门步行进果园的私有战役线。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-833;12-16 a441133 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_council_preview.ts', '晨曦议事日程演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-782;12-16 5645ca8 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_creek_browser_host.ts', '晨溪本机挂载的浏览器侧适配。生产侧没有 importer,测试或脚本引用 11 处,含 WS-FND-771;12-16 f12fe16 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_creek_scene_art_data.ts', '晨溪场景美术数据。生产侧没有 importer,测试或脚本引用 7 处,含 WS-FND-772;12-16 cc3e151 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_starter_journey_port.ts', '晨曦开局个人旅程的进程内端口。生产侧没有 importer,测试或脚本引用 4 处,含 WS-FND-822;12-16 e5ce09a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_first_tool_workbench.ts', '工作台原子制作首件工具。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-775;12-16 f1e51c5 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_night_kiln_preview.ts', '夜窑当班手册隔离验证。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-747;12-16 fede662 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_orchard_bank_encounter.ts', '果园河岸避蟹遭遇演练。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-778;12-16 9fe07ad 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_orchard_local_grain.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):果园本地四麦公用备货单;12-17 25e5c90 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_recipe_discovery_ledger.ts', '离线配方发现结算账。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-788;12-16 2d51481 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_salt_archive_case_passage.ts', '盐湾见证到档案案卷的通行段。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-824;12-16 e5d87ab 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_salt_tide_strait_preview.ts', '潮盐海隘灯标隔离演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-748;12-16 ff25ede 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_wind_cloud_passage.ts', '风廊到云缆群岛的步行段。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-792;12-16 57c6b5d 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_wind_fox_trial_passage.ts', '进狐院训练再返回风廊邮务的通行段。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-839;12-16 dc52275 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_windpass_fox_court.ts', '风廊狐院一阶段对抗。生产侧没有 importer,测试或脚本引用 3 处,含 WS-FND-780;12-16 bacc926 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/world/chapters/r2_archive_foyer_geography.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):档案馆门厅进出与干路回撤的地形记录;12-17 9806187 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/world/chapters/r2_orchard_salt_shores.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):果园与盐滩两处干岸撤退路线记录;12-17 bb49d57 引入。尚未接默认入口,接还是删未裁决。'],
]);

/**
 * ⚠️⚠️ 这里的跳过规则**必须**是深度感知的(`shouldSkipDirAtDepth`)。
 *
 * 实测(2026-11-18,审计 P1-3):本函数原用 `shouldSkipDir(name)` —— 那是
 * **任意层**口径,`SKIP_DIRS` 里含构建产物类 `dist / build / out / ...`
 * ⇒ **`server/src/build/` 整棵被跳过**(5 个生产 .ts)。
 * 后果不是「少算了几行」,而是**一个目录的文件永远不会被审计到**:
 * `server/src/build/wiring_view.ts` 就是这样消失在视野里的 ——
 * 它不在 `prodFiles` 里,于是既不算可达、也不算 orphan/死文件,
 * 而登记表里却有一条「它是测试专用」。数字上表现为
 * 「登记 10 / 实测 9」,且**没有任何东西比较这两个数**。
 *
 * `shouldSkipDirAtDepth(name, depth)` 的 `depth` 是**相对遍历起点**的层数;
 * 本函数从根下的子目录(`server/src` 等)起走,故以 `d.split('/').length` 作起点深度,
 * 使 `server/src/build` 落在 depth 2 ⇒ 按源码处理(与 `walkRepo` 同一判据)。
 */
function walk(dir: string, depth: number, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      /* ★ 范围判定**只走 scan-scope.ts**(唯一事实源)。
       * 本行原为手写的 `name === 'node_modules' || name.startsWith('.')` ——
       * 那份手写副本不含 `_probe_sandbox/`,会走进队友的整仓副本。
       * ⚠️ 但换成 `shouldSkipDir` 又矫枉过正(见上方长注释):它会跳掉
       *    `server/src/build/`,把一个生产目录从审计范围里**静默删除**。 */
      if (shouldSkipDirAtDepth(name, depth)) continue;
      walk(p, depth + 1, out);
    } else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

/* ⚠️⚠️ `shared` 必须在列 —— 与 `verify.ts` 的 `prodDirs` **同一口径**。
 *
 * 2026-11-13 实测(带双向对照):
 *   零引用文件放 `shared/types/`  ⇒ 本行数字 Δ0(空洞)
 *   零引用文件放 `server/src/net/` ⇒ 数字 Δ1(正确报警)
 * ⇒ 两处必须同时改:若只改一处,两个门禁会给出**互相矛盾**的基数,
 *   而「orphan ⊆ 可达性白名单」那条交叉自检建立在两者口径一致的前提上。
 */
const PROD_DIRS = ['server/src', 'client/src', 'shared'];
const prodFiles = PROD_DIRS.flatMap((d) => walk(join(ROOT, d), d.split('/').length));
const testFiles = walk(join(ROOT, 'tests'), 1);

const relOf = (p: string): string => relative(ROOT, p).split(sep).join('/');
const text = new Map<string, string>();
for (const f of [...prodFiles, ...testFiles]) text.set(relOf(f), readFileSync(f, 'utf8'));

/**
 * 提取**代码态**下的相对导入路径。
 *
 * ## ⚠ 这里曾经是个真 bug(务必读)
 *
 * 初版用的是 `/(?:from\s*|import\s*\(\s*)['"](\.[^'"]*)['"]/g` 这个正则。
 * 它漏掉**裸 import**(side-effect import):
 *
 * ```ts
 * import '../wiring/components.ts';   // ← 无 from,正则抓不到
 * ```
 *
 * 后果:`world_sim.ts:72` 正是这么引 `components.ts` 的,**真的可达**,
 * 但脚本报它「生产零引用」⇒ **我的门禁误报**。
 *
 * 反证过程:`verify.ts` 的 `extractRelativeImports`(逐字符扫描)能正确解析
 * 出它,且 `components.ts` **不在** verify 的白名单里 ⇒ verify 认为它可达。
 * 两者对同一文件给出相反结论 ⇒ **我的脚本错了**,不是 verify 错。
 *
 * **教训**:判定「谁引用谁」必须用**同一套词法**,否则两个门禁会互相矛盾,
 * 而矛盾时无法判断该信哪个。故此处改为与 `verify.ts` 同构的逐字符扫描,
 * 并显式覆盖裸 import。
 */
function extractRelativeImports(text: string): string[] {
  const out: string[] = [];
  const n = text.length;
  const isId = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_$]/.test(c);
  let i = 0;
  while (i < n) {
    const c = text[i] as string;
    /* 注释:整段跳过 */
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    /* 字符串:整段跳过 —— 否则字符串里的 `from './x.ts'` 会变成幽灵依赖 */
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      i += 1;
      while (i < n) { if (text[i] === '\\') { i += 2; continue; } if (text[i] === q) { i += 1; break; } i += 1; }
      continue;
    }
    if (isId(c) && !isId(text[i - 1])) {
      let j = i;
      while (j < n && isId(text[j])) j += 1;
      const word = text.slice(i, j);
      /* `import` 覆盖三种形态:`import x from '…'`(由后续 `from` 接)、
         `import '…'`(**裸 import**)、`import('…')`(动态) */
      if (word === 'import' || word === 'from') {
        let k = j;
        while (k < n && /\s/.test(text[k] as string)) k += 1;
        /* 裸/动态 import 形态:`import(` 或 `import '` 紧邻 */
        if (word === 'import' && text[k] === '(') {
          k += 1;
          while (k < n && /\s/.test(text[k] as string)) k += 1;
        }
        const q = text[k];
        if (q === "'" || q === '"') {
          let e = k + 1;
          let spec = '';
          while (e < n) {
            if (text[e] === '\\') { spec += text[e + 1]; e += 2; continue; }
            if (text[e] === q) break;
            spec += text[e]; e += 1;
          }
          if (spec.startsWith('.')) out.push(spec);
          i = e + 1;
          continue;
        }
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return out;
}

/* 每个文件只解析一次:`referencedBy` 对每个目标都要走遍全部文件,
 * 现场逐字符重扫时本脚本单跑超过 140 秒,超过 `count-audit` 给它的 120 秒。 */
const importCache = new Map<string, Set<string>>();

/** 解出相对说明符后反解成绝对路径再比 —— 避免 `./x.ts` / `./x` 写法漏判。 */
function resolvedImports(r: string): Set<string> {
  let found = importCache.get(r);
  if (found === undefined) {
    const dir = dirname(resolve(ROOT, r));
    found = new Set(extractRelativeImports(text.get(r) ?? '').map((spec) => {
      let cand = resolve(dir, spec);
      if (!existsSync(cand)) {
        for (const ext of ['.ts', '/index.ts']) if (existsSync(cand + ext)) { cand += ext; break; }
      }
      return cand;
    }));
    importCache.set(r, found);
  }
  return found;
}

/* 只沿两个真实 CLI 的相对导入取 scripts 消费源；目标仍是原生产目录。
 * 既有生产文件文本已载入，新增只读实际可达的脚本。合成审计树不必含 CLI；完整仓库缺入口由 verify 拒绝。
 * 不 import/执行任何 CLI，也不把 scripts 目录全扫进去。 */
const cliImporters: string[] = [];
const prodPaths = new Set(prodFiles);
const cliSeen = new Set<string>();
const cliScopeErrors = new Set<string>();
const cliStack = STATIC_CLI_IMPORT_ROOTS.map((rel) => resolve(ROOT, rel));
while (cliStack.length > 0) {
  const abs = cliStack.pop()!;
  if (cliSeen.has(abs)) continue;
  cliSeen.add(abs);
  const rel = relOf(abs);
  const script = rel.startsWith('scripts/') && rel.endsWith('.ts')
    && rel.split('/').slice(0, -1).every((part, depth) => !shouldSkipDirAtDepth(part, depth));
  if (!existsSync(abs) || !statSync(abs).isFile()) continue;
  if (!prodPaths.has(abs) && !script) {
    cliScopeErrors.add(rel);
    continue;
  }
  if (script) {
    cliImporters.push(abs);
    text.set(rel, readFileSync(abs, 'utf8'));
  }
  for (const dep of resolvedImports(rel)) if (!cliSeen.has(dep)) cliStack.push(dep);
}
cliImporters.sort();
const prodImporters = [...prodFiles, ...cliImporters];

function referencedBy(target: string, froms: string[], self: string): string[] {
  const tAbs = resolve(ROOT, target);
  const hits: string[] = [];
  for (const f of froms) {
    const r = relOf(f);
    if (r !== self && resolvedImports(r).has(tAbs)) hits.push(r);
  }
  return hits;
}

/* ── 词法自检:导入扫描必须覆盖全部形态 ──
 *
 * 这一节是**为上面那个真 bug 立的碑**。初版正则漏掉裸 import,导致
 * `components.ts`(被 `world_sim.ts:72` 裸引)被误报为「生产零引用」。
 * 若不立此自检,同类漏判会再次静默发生 —— 而误报方向是**掩盖**:
 * 它让人以为某个模块没接线,于是不必去查,欠账被高估而非暴露。
 *
 * 每条断言:样本源码 → 必须解析出的说明符。任一不满足即 fail。 */
{
  const cases: [string, string, string[]][] = [
    ['具名 import', "import { X } from './a.ts';", ['./a.ts']],
    ['默认 import', "import X from './b.ts';", ['./b.ts']],
    ['类型 import', "import type { T } from './c.ts';", ['./c.ts']],
    ['裸 import(side-effect)', "import './d.ts';", ['./d.ts']],
    ['裸 import 相对上级', "import '../wiring/e.ts';", ['../wiring/e.ts']],
    ['动态 import', "import('./f.ts');", ['./f.ts']],
    ['再导出', "export * from './g.ts';", ['./g.ts']],
    ['具名再导出', "export { Y } from './h.ts';", ['./h.ts']],
    ['双引号', 'import { Z } from "./i.ts";', ['./i.ts']],
    ['注释里的 import 不算', "// import { A } from './ghost.ts'\nconst x = 1;", []],
    ['块注释里的 import 不算', "/* import './ghost.ts' */\nconst x = 1;", []],
    ['字符串里的 from 不算', 'const s = "from \'./ghost.ts\'";', []],
    ['模板串里的 import 不算', 'const t = `import x from "./ghost.ts"`;', []],
    ['多个 import', "import a from './j.ts';\nimport './k.ts';", ['./j.ts', './k.ts']],
    ['第三方包不算', "import { p } from 'three';", []],
    ['node 内置不算', "import { f } from 'node:fs';", []],
  ];
  const bad: string[] = [];
  for (const [name, src, want] of cases) {
    const got = extractRelativeImports(src).slice().sort();
    const exp = want.slice().sort();
    if (got.join(',') !== exp.join(',')) {
      bad.push(`${name}:期望 [${exp.join(', ')}] 实际 [${got.join(', ')}]`);
    }
  }
  /* 阳性对照:必须真的存在一条裸 import,否则上面那组是**装饰**(恒真)。
     `world_sim.ts` 引 `components.ts` 用的就是裸 import。 */
  const wsSrc = readFileSync(join(ROOT, 'server/src/sim/world_sim.ts'), 'utf8');
  const hasBare = /import\s+['"]\.\.\/wiring\/components\.ts['"]/.test(wsSrc);
  const parsedIt = extractRelativeImports(wsSrc).some((s) => s.includes('components'));
  if (!hasBare) bad.push('阳性对照失效:world_sim.ts 里已没有裸 import components.ts(本自检需换锚点)');
  else if (!parsedIt) bad.push('阳性对照失效:扫描器仍看不见 world_sim.ts 的裸 import components.ts');

  if (bad.length > 0) {
    console.log(`\n  ✗ 导入扫描器词法自检未通过(${bad.length} 处):`);
    for (const b of bad) console.log(`      ${b}`);
    console.log('  ⇒ 判定「谁引用谁」出错,本审计的全部数字都不可信');
    process.exit(1);
  }
  console.log(`  ✓ 导入扫描器词法自检通过(${cases.length} 形态 + 1 阳性对照)`);
}

/* ══════════════════ 登记表完整性自检 ══════════════════
 *
 * ## 为什么这一节存在(task-84 任务A)
 *
 * task-84 实测出一个真缺陷:`verify.ts` 用**单行正则**解析 ORPHAN_KNOWN,
 * 而多行形态
 *
 *     ['path',
 *       '段一'
 *       + '段二'],
 *
 * **不匹配**那个正则(它要求路径与理由同一行、理由不含引号)
 * ⇒ 该条被**静默丢弃**(真 7 条 → 解析出 5 条),而门禁**全绿**、
 * 本文件也**全绿**(它不解析文本,不受影响)。
 * ⇒ 教训:**「登记形态」本身也是审计对象。**
 *   「你在文档里写了一句纪律」≠「判据在防它」。
 *
 * ## 本文件与之同族的两处风险,逐条设防
 *
 * 本文件**不做文本解析**(ORPHAN_KNOWN 是**真 Map**,多行 `+` 由 JS 自己拼好),
 * 故 verify.ts 那种「单行正则丢条目」**在本文件结构上不可能发生**。
 * 但同族(「静默丢弃一条登记」)的风险这里**确实有两条**:
 *
 * ### (1) 重复键塌缩
 * `new Map([...])` 对同一 key 只留**最后一条**。若有人把同一路径登记两次
 * (改注释、抄条目时最容易发生),**前一条静默消失**。
 * 判据 =「**字面条目数**」vs「**运行时 Map.size**」:
 * ```
 *   字面条目数  来自源码文本(独立真值)
 *   Map.size    来自运行时
 * 两者不等 ⇒ 有键被塌缩 ⇒ 报红
 * ```
 * ★ 实测该判据**能抓到**:造 3 条含 1 个重复键 ⇒ Map.size=2 ≠ 字面 3 ⇒ 报出。
 *
 * ### (2) `/^export /m` 门禁的漏判面
 * 下面收集 `found` 时要求文件匹配 `/^export /m`。以下形态会被**静默跳过**
 * (连「它是不是 orphan」都不问):
 * ```
 *   export{A};          ← 无空格(合法 JS)
 *     缩进的 export 声明  ← 行首有空白
 *   只出现在注释里的 export  ← 文件真正的导出为零
 * ```
 * 判据 = 统计「含 `export` 但不匹配门禁」的生产文件,**> 0 即报**。
 * ⚠️ 当前实测 = **0** ⇒ 本判据**现在不报**。它的价值在**将来**某人写出
 * `export{X}` 时**当场报出**,而不是又静默少查一个文件。
 * ⇒ 「现在不报」正是它该有的样子:它不是为今天的缺陷而加,
 *   是为**同一类缺陷的下一次**而加 —— 与本节上面那条重复键判据同一用意。
 *
 * ★ 与本文件既有的词法自检同一条纪律:
 *   **判据自己坏掉,必须能自己报出来。** 否则它就是下一个
 *   「对『坏掉』与『报红』不可区分」的判据(见 PROGRESS 陷阱 126)。
 */
{
  const bad: string[] = [];

  /* ── (1) 重复键塌缩:字面条目数 vs Map.size ── */
  const selfSrc = readFileSync(join(ROOT, 'scripts', 'orphan-audit.ts'), 'utf8');
  const tblStart = selfSrc.indexOf('export const ORPHAN_KNOWN');
  const tblEnd = selfSrc.indexOf(']);', tblStart);
  if (tblStart < 0 || tblEnd < 0) {
    bad.push('无法定位 ORPHAN_KNOWN 字面量表 ⇒ 自检锚点失效,本节等于不存在');
  } else {
    const seg = selfSrc.slice(tblStart, tblEnd);
    /* 独立真值:首字符(跳过空白)为 `[` 且紧跟带引号路径的行 = 一条登记。
       ⚠️ 用「行首」而非「任意位置」匹配 —— 否则注释里举的 `['a.ts', 'b']` 例子
          会被算成条目,把这条判据变成**恒真**。 */
    const declared = seg.split('\n').filter((l) => /^\s*\[\s*'/.test(l)).length;
    if (declared === 0) {
      bad.push('字面条目数解析为 0 —— 锚点或形态不符,本判据不可信(不是「表是空的」)');
    } else if (declared !== ORPHAN_KNOWN.size) {
      bad.push(`字面条目 ${declared} 条 ≠ ORPHAN_KNOWN.size ${ORPHAN_KNOWN.size} 条`
        + ' ⇒ 有**重复键被 Map 静默塌缩**(同一路径登记两次,前一条消失)');
    }
  }

  /* ── (2) `/^export /m` 门禁的漏判面 ── */
  const gateMiss: string[] = [];
  for (const f of prodFiles) {
    /* 声明文件不产出运行时代码,谈不上「接没接线」;它的 export 只能缩进写在 `declare module` 里
     * (顶层一写 export,就不再是环境声明)。所以跳过它不算静默漏判。 */
    if (f.endsWith('.d.ts')) continue;
    const r = relOf(f);
    const s = text.get(r) ?? readFileSync(f, 'utf8');
    if (!/\bexport\b/.test(s)) continue;
    if (!/^export /m.test(s)) gateMiss.push(r);
  }
  if (gateMiss.length > 0) {
    bad.push(`有 ${gateMiss.length} 个生产文件含 \`export\` 但不匹配 /^export /m`
      + ` ⇒ 它们**永远不会被检查是不是 orphan**(静默跳过):`
      + `${gateMiss.slice(0, 4).join(', ')}${gateMiss.length > 4 ? ' …' : ''}`);
  }

  if (bad.length > 0) {
    console.log(`\n  ✗ 登记表完整性自检未通过(${bad.length} 处):`);
    for (const b of bad) console.log(`      ${b}`);
    console.log('  ⇒ 登记形态本身出错 ⇒ 本审计的**条数与全部数字都不可信**');
    process.exit(1);
  }
  console.log(`  ✓ 登记表完整性自检通过(字面 ${ORPHAN_KNOWN.size} 条 == Map.size;`
    + `export 门禁漏判 0 个)`);
}

/* ── 找出所有 L2 orphan,以及「生产 0 / 测试 0」的**真死文件** ──
 *
 * ⚠️ 2026-11-18 修一个**可见性**缺陷(审计 P1-3)。
 *
 * 旧版在 `byTest.length === 0` 时直接 `continue`:于是「既没有生产引用、
 * 也没有测试引用」的文件**从不出现**在任何输出里 —— 它既不算 orphan(进不了
 * 本表),也不算可达(进不了可达性审计),**两个门禁之间的缝**里躺着。
 *
 * 实测:`server/src/build/wiring_view.ts` 正是如此。它的登记理由写着
 * 「**实现测试在 WS-03**」,而实测**没有**任何测试引用它 ⇒ 这是**真死文件**,
 * 却被上面那句 `continue` 从 `found` 里剔掉,于是:
 * ```
 *   登记 10 条  vs  实测 9 条 —— 差 1 条,而没有任何东西比较这两个数
 * ```
 * 更糟的是摘要行**硬写**「${found.length} 个已登记 / **0 处失真**」:
 * 「0 处失真」是常量,不是算出来的 ⇒ 无论差额多大都印 0。
 *
 * ⇒ 判据:**两个数一旦不相交就必须报出来**。所以这里把死文件单独收进
 *   `dead`,既打印出来,也交给 `count-audit` 做「登记 ↔ 实测」互校。
 */
const found: { file: string; tests: string[]; lines: number }[] = [];
const dead: { file: string; lines: number }[] = [];
/* 从真实代码引用计算额外消费证据，绝不把登记或入口名单本身当引用。 */
const cliOnlyRefs: { file: string; consumers: string[] }[] = [];
for (const f of prodFiles) {
  const r = relOf(f);
  const src = text.get(r) ?? '';
  if (!/^export /m.test(src)) continue;
  if (referencedBy(f, prodFiles, r).length > 0) continue;
  const byCli = referencedBy(f, cliImporters, r);
  if (byCli.length > 0) {
    cliOnlyRefs.push({ file: r, consumers: byCli.sort() });
    continue;
  }
  const byTest = referencedBy(f, testFiles, r);
  if (byTest.length === 0) {
    dead.push({ file: r, lines: src.split('\n').length });
    continue;
  }
  found.push({ file: r, tests: byTest.map((t) => t.replace(/^tests\//, '')), lines: src.split('\n').length });
}
found.sort((a, b) => b.lines - a.lines);
dead.sort((a, b) => b.lines - a.lines);
cliOnlyRefs.sort((a, b) => a.file.localeCompare(b.file));

if (REBASE) {
  console.log('已登记的 orphan 清单(复制进 ORPHAN_KNOWN):');
  for (const x of found) console.log(`  ['${x.file}', 'TODO: 写明为什么不接'],`);
  process.exit(0);
}

/* ── 自检 ── */
const stale: string[] = [];
const unreachableRegistered: string[] = [];
for (const [rel, reason] of ORPHAN_KNOWN) {
  if (!existsSync(join(ROOT, rel))) { stale.push(`${rel}(文件不存在)`); unreachableRegistered.push(rel); continue; }
  if (!reason || reason.trim().length < 8) { stale.push(`${rel}(未写明理由)`); unreachableRegistered.push(rel); continue; }
  const abs = join(ROOT, rel);
  if (referencedBy(abs, prodImporters, rel).length > 0) { stale.push(`${rel}(已可达,应移出)`); unreachableRegistered.push(rel); }
}

const unlisted = found.filter((x) => !ORPHAN_KNOWN.has(x.file));
const unlistedDead = dead.filter((x) => !ORPHAN_KNOWN.has(x.file));
const totalLines = found.reduce((s, x) => s + x.lines, 0);

/**
 * **登记 ↔ 实测互校**:登记表里的每一条,必须能被实测**归入**两类之一 ——
 * 「只有测试引用」(found)或「两边都 0」(dead)。
 *
 * 落不进任何一类的 = 登记表在说一件实测不支持的事(文件被删了、或它其实已可达)。
 * `stale` 已经覆盖了一部分(文件不存在 / 已可达),这里补上**剩下那种**:
 * 文件存在、理由写得很长、但实测既不是测试专用也不是死文件 —— 旧版对此**完全沉默**。
 */
const measuredFiles = new Set([...found.map((x) => x.file), ...dead.map((x) => x.file)]);
const registeredNotMeasured = [...ORPHAN_KNOWN.keys()].filter(
  (rel) => !measuredFiles.has(rel) && !unreachableRegistered.includes(rel),
);

console.log('\n══ 生产零引用审计(生产与测试目录，另计真实 CLI 静态消费源)══\n');
console.log(`  生产文件 ${prodFiles.length} / 测试文件 ${testFiles.length}`);
console.log(`  CLI 静态消费源 ${cliImporters.length} 个:${cliImporters.map(relOf).join(', ') || '(无)'}（不计生产目标）`);
console.log(`  实测 orphan:${found.length} 个 / ${totalLines} 行`);
console.log(`  真死文件(生产 0 **且** 测试 0):${dead.length} 个`);
console.log(`  已登记:${ORPHAN_KNOWN.size} 条`);
console.log(`  互校:实测 ${found.length} + 死文件 ${dead.length} = ${measuredFiles.size}`
  + ` / 登记 ${ORPHAN_KNOWN.size}`
  + `${measuredFiles.size === ORPHAN_KNOWN.size ? ' ✓' : ' ✗ 不等'}\n`);

if (found.length > 0) {
  console.log('  模块                                                 行数  测试');
  for (const x of found) {
    const mark = ORPHAN_KNOWN.has(x.file) ? ' ' : '!';
    console.log(`  ${mark} ${x.file.padEnd(50)} ${String(x.lines).padStart(4)}  ${x.tests.join(',')}`);
  }
  console.log('\n  (! = 未登记)');
}

/* 死文件**单列**:它们和 orphan 是两类东西 —— orphan 至少还被测试拉着,
   死文件没有任何引用者,删掉或接线都可以,唯一不能做的是**看不见它**。 */
if (dead.length > 0) {
  console.log('\n══ 生产零引用 **且** 测试零引用(真死文件 —— 不是 orphan,是死代码)══\n');
  for (const x of dead) {
    const reg = ORPHAN_KNOWN.has(x.file);
    console.log(`  ${reg ? '登记' : ' !  '} ${x.file.padEnd(48)} ${String(x.lines).padStart(4)} 行`
      + `${reg ? '  生产与测试目录、真实 CLI 消费源均未引用' : '  未登记'}`);
  }
  console.log('\n  → 处置:接线,或从内容里删除,或(若确属门禁专属)另立 gate-only 类别;');
  console.log('    绝不能把「没人用」记成「测试专用」。');
}

let failed = false;
if (cliScopeErrors.size > 0) {
  console.log(`\n  ✗ CLI 静态导入超出审计范围:${[...cliScopeErrors].sort().join(', ')}`);
  failed = true;
}
if (stale.length > 0) {
  console.log(`\n  ✗ 登记清单失真(${stale.length} 处,应修正):`);
  for (const s of stale) console.log(`      ${s}`);
  failed = true;
}
if (registeredNotMeasured.length > 0) {
  console.log(`\n  ✗ 登记与实测不符(${registeredNotMeasured.length} 处):`
    + `这些登记项既不在实测 orphan 里,也不在死文件里 —— 登记表在说一件实测不支持的事`);
  for (const r of registeredNotMeasured) console.log(`      ${r}`);
  failed = true;
}
if (unlisted.length > 0) {
  const msg = `新增未登记的生产零引用模块 ${unlisted.length} 个:${unlisted.map((x) => x.file).join(', ')}`;
  if (STRICT) { console.log(`\n  ✗ ${msg}`); failed = true; }
  else console.log(`\n  ⚠ ${msg}\n    (补白名单理由,或接线;--strict 下升级为失败)`);
}
if (unlistedDead.length > 0) {
  const msg = `未登记的死文件 ${unlistedDead.length} 个(生产 0 / 测试 0):`
    + unlistedDead.map((x) => x.file).join(', ');
  if (STRICT) { console.log(`\n  ✗ ${msg}`); failed = true; }
  else console.log(`\n  ⚠ ${msg}\n    (接线或删除;--strict 下升级为失败)`);
}

if (!failed) {
  /* ⚠️ 这里**不许**再写常量。旧版硬写「0 处失真」——
     它正好在「实测 9 / 登记 10」的那一轮里印出「0 处失真」。 */
  // Report mode keeps its zero exit on missing registrations. It must
  // still surface both counts, even when no registered entry is stale.
  const missing = unlisted.length + unlistedDead.length;
  const summary = missing > 0 ? `⚠ 生产零引用审计有 ${missing} 项未登记` : '✓ 生产零引用审计通过';
  console.log(`\n  ${summary}（有测试引用 ${found.length} 个，未登记 ${unlisted.length} 个`
    + ` / 无测试引用 ${dead.length} 个，未登记 ${unlistedDead.length} 个`
    + ` / 登记 ${ORPHAN_KNOWN.size} 条 / 登记失真 ${stale.length + registeredNotMeasured.length} 处）`);
}

/* ── 机读出口:给 `count-audit.ts` 做「登记 ↔ 实测」互校用 ──
 * 单行前缀 + JSON,便于消费侧只挑一行解析(`__ORPHAN_AUDIT_JSON__`)。
 * ⚠️ 必须**无条件**打印(即使 failed) —— 否则「有失真」时消费侧只会拿到
 *    「解析不到 JSON」,而那与「没跑起来」不可区分。 */
console.log(`__ORPHAN_AUDIT_JSON__${JSON.stringify({
  measured: found.length,
  measuredLines: totalLines,
  dead: dead.length,
  deadFiles: dead.map((x) => x.file),
  cliOnlyRefs,
  registered: ORPHAN_KNOWN.size,
  unlisted: unlisted.length,
  unlistedDead: unlistedDead.length,
  registeredNotMeasured,
  stale: stale.length,
})}`);
console.log('');
process.exit(failed ? 1 : 0);