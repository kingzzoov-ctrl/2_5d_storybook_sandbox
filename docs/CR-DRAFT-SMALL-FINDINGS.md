# CR 草案:三件顺带发现的小事——形态审计两条红互相遮挡、测试夹具复制式复用、炼金端口靠结构类型衔接

> **2026-12-14 用户已裁(只回写文档,未实现,动手排在概念图出齐之后):** 小事 1 = 做,并一并改 `judgement_audit.ts` 收尾两块都印(草案的 A 加 A2);小事 2 = 先不动(C);小事 3 = 注释写明依赖(B);D4 = 三件小事合成一个提交——与 CR-36 的先后没有单独答,实现前确认。正文 §5 保留各档原文作依据,与本块不一致处以本块为准。

> 状态:**草案,未实现,未登记 `docs/CHANGE_REQUESTS.md`**。只有文档:没动产品代码、判据、判据常量(含 `G_CANDIDATE_WATERMARK = 97`)。基线 `14ad17e`(`host` 主树;写稿时 HEAD 是 `5d518d1`,它在基线之后只动了 `docs/` 下两个文件,`git diff --name-only 14ad17e HEAD -- scripts server shared client tests` 输出为空)。预留 CR 号 `CR-38`;判据号待登记时分配(`701` 起已被 CR-35 草案占用,本稿不预占具体号)。
>
> 来源:2026-12-13 G 候选分诊(14 批)顺带读到的三件小事,分诊记录在仓外 `/root/review/.tools/g_triage/verdicts.md`(批 8、批 12,以及三处「候选:待登记」)。三件的线索在交办时是**未经核实**的候选,本稿逐件读原文后写成;与线索不一致处在 §2.4 单列。
> 同树里并行有 CR-36(G 水位怎么处理)与 CR-37 草案,本稿没有读它们作依据;分工只按任务书:**水位怎么处理归 CR-36**,本稿只谈「`verify` 把两条红串行报、先后互相遮挡」这个报告行为。
> 标注约定:[读码] 读源码所得;[读日志] 读 `/tmp` 里已有日志所得;[我跑了] 跑过只读命令并看到输出;[推断] 由读到的推出、没实测;[没验到] 没有读到。

## 1 为什么要这个 CR

三件都不改玩家看到的任何东西,也都不是缺陷;各自留着一个以后会咬人的地方:

- **小事 1**:`verify` 对形态审计的两种红(「未登记新增」与「候选型检测器超水位」)是先到先报、报完就返回,有新增时水位那条被挡在后面。`14ad17e` 把新增清零之后,下一轮 `verify --all` 会**第一次**出现水位这条红。它不是这次提交引入的(§2.1 有日志为证),但读日志的人不知道它一直被遮着,会当成新坏的。
- **小事 2**:`tests/` 里手搓 `Rig` 的桩是复制式复用,没有任何共用桩;抽不抽、抽到哪里,会碰到「`shared/**` 是冻结层」与「`shared` 不许 import `server`」两条现成的约束。
- **小事 3**:`AlchemyForgePort`(动作层的端口形状)与 `ForgeRoute`(炼金实现)靠结构类型衔接,必填四个方法有一道编译期保证,但可选的两个取名读口走的是转型,编译器不管。

## 2 已核对的事实与没核对的事实

### 2.1 小事 1:形态审计两条红

| 事实 | 出处 | 状态 |
| :-- | :-- | :-- |
| `checkJudgementAudit` 定义在 5485 行,调用在 8948 行,调用点前后没有按模式的 `if` 包裹 | `scripts/verify.ts:5485`、`:8948` | [读码] |
| 汇总行在 5513 行解析,`added` 在 5521 行取出;水位行在 5538 行解析成 `wm`——两者都在分支之前就解析好了 | `verify.ts:5513~5521`、`:5538` | [读码] |
| 控制流:`if (added > 0)`(5539)逐条 `fail` 后 `return;`(5543);`if (wm !== null)`(5545)报水位后 `return;`(5553);`if (spawnStatus !== 0)`(5555)只在前两支都没进时才判。5485~5562 之间共 5 个 `return;` | `verify.ts:5539~5559` | [读码][我跑了:grep 数 `return;`] |
| 老注释(5522~5537)记的是「解析只看 `added`,看不见同一份输出里的水位行」(陷阱 70 家族②);当年补上的 `wm` 分支放在 `added > 0` 的早退**之后** | `verify.ts:5533~5534` | [读码] |
| 审计脚本自己的水位守卫:`wm = id === 'G' ? G_CANDIDATE_WATERMARK : 0`(1850),超限置 `watermarkBreach = true`(1852),印「✗ G:候选 N 条 **超过水位 M**」(1853) | `scripts/judgement_audit.ts:1850~1854` | [读码] |
| 审计脚本收尾是 `if (bad) … else if (watermarkBreach) … else { 「有 N 处**未登记**的新增命中」+ 处置 1/2/3 }`,三支互斥,水位排在未登记前面 | `judgement_audit.ts:1875~1896` | [读码] |
| `[新增]` 明细行不走收尾分支,是各检测器小节里逐条打印的(标签 `[新增]` / `[候选·仅告警]`);`verify.ts` 取的正是这些明细行(5540) | `judgement_audit.ts:1776~1779`、`verify.ts:5540` | [读码] |
| 6 份 `verify --all` 日志,「判据形态审计发现**未登记**」行数全是 7,「超过水位」「候选型检测器」命中全是 0;失败汇总 26 / 21 / 19 / 20 / 18 / 16 项,依次对应 `verify_all_20261211.txt`、`…11b`、`…11c_node22`、`…11d_node22`、`…12a_node22`、`…12b_node22`。日志头带 `HEAD=` 的三份:`11b`、`11c` 是 `accb61a`,`12b` 是 `861737b`,另三份没有标记 | `/tmp/verify_all_*.txt` | [读日志][我跑了:grep -c] |
| `12b` 的 7 条新增位置(`184:130`、`271:133`、`370:376`、`399:214`、`501:274`、`640:45`、`647:96`)与审计日志 `judgement_audit_38e3598_20261213.txt` 的 7 条逐一相同 | 同上 + `/tmp/judgement_audit_38e3598_20261213.txt` | [我跑了:排序后 diff];其余 5 份 verify 日志只数了行数,没逐条比位置 |
| 审计日志:名为 `20261213` / `20261213b` / `20261213c` 的三份新增依次是 2 / 1 / 0,名为 `38e3598` / `9835a45` / `d9f872d` / `head` 的四份是 7;这七份的 G 都是「候选 **159** 条 > 水位 97」,收尾都有水位行、都没有「有 N 处未登记」那一块。名为 `be63c62` 的一份 G 是 97/97、名为 `1d01609` 的一份是 81/81,都在水位内 | `/tmp/judgement_audit_*.txt` | [读日志][我跑了:grep] |
| 用 `verify.ts` 的两条正则在三份审计日志上试匹配:`…20261213c` 得 `added=0` 且 `wm=['G','159','97']`;`…38e3598` 得 `added=7` 且 `wm=['G','159','97']`;`…be63c62` 得 `added=0`、`wm=null` | 同上 | [我跑了:node -e 只读匹配,没跑审计也没跑 verify] |
| `14ad17e` 提交说明自述「审计 新增 0/已登记 39,G 候选 159 超水位 97 在干净 HEAD 上读数相同(既有欠账,水位未动)」,它改的文件是 `judgement_baseline.ts`、`WS-FND-184`、`WS-FND-647` 三个 | `git log -1 14ad17e`、`git show --stat` | [读码] |
| `gate-selfcheck.ts` 的 T35 只注入「新增」:`baseClean = before.added === 0`(1362)、`teeth = baseClean && after.exit !== 0 && after.added > 0 && after.listed`(1383);该文件里 grep `候选` / `水位` 零命中。`12b` 日志尾部的门禁自检失败项里有 T35 块的「注入前就有新增」那句(1388) | `gate-selfcheck.ts:1353~1388` | [读码][读日志] |
| 测试里没有任何一条钉 `verify.ts` 的水位分支或分支先后:`WS-FND-112` 只钉 `checkJudgementAudit` 的「脚本缺失必须 fail」那一支(134 行起);`WS-FND-99:281` 只查水位常量还在;「超过水位」在 `tests/` 里只出现在 `WS-FND-99:8` 的一句注释 | `tests/WS-FND-112…:134`、`tests/WS-FND-99…:8,281` | [读码][我跑了:grep] |
| 除并行草案外,没有文档、测试、脚本写死 `verify.ts:55xx` 行号 | grep `verify\.ts:55[0-9][0-9]` | [我跑了] |

**这一条决定了小事 1 的轻重**:新增清零后,同一份审计输出里 `added = 0` 且 `wm` 命中 ⇒ `verify.ts` 走到 5545 行那一支,会 `fail` 一条「候选型检测器 **G** 超过水位」。159 这个数在名为 `9835a45` / `d9f872d` / `38e3598` / `head` 的四份日志里相同,不是 `14ad17e` 带来的。

### 2.2 小事 2:测试夹具的复制式复用

| 事实 | 出处 | 状态 |
| :-- | :-- | :-- |
| `tests/` 共 480 个条目,其中不以 `.test.ts` 结尾的 0 个——没有子目录,没有辅助文件 | `ls tests` | [我跑了] |
| `tests/` 里有 `export` 行的文件只有 1 个:`WS-FND-211-livingworld-store.test.ts`(导出 `openMemoryConn` 35、`openBetterConn` 48、`npcRow` 70),没有任何 `Rig` / `makeRig` 类导出;grep 不到 import 它的语句 | `tests/WS-FND-211…:35,48,70` | [我跑了] |
| 顶层声明 `Rig`(`interface` 或 `type`)的套件 46 个,顶层 `function makeRig` 的 19 个,声明 `RigOptions` 的 3 个(105、107、154),`function boot(` 19 处 | `tests/*.ts` | [我跑了:grep] |
| 105:`type Rig` 53、`RigOptions` 63、`makeRig` 81、`apply` 91(46 行);107:206 / 220 / 238 / `apply` 248(36 行);154:`interface Rig` 136、`RigOptions` 152、`makeRig` 173、`apply` 194(23 行) | 三个套件 | [读码] |
| 三份 `apply` **不**逐字相同:105 比 107 多 `denyPositive` / `denyNegative` 两个注入开关,且 107 把容量写死成 99(105 用 `limits.capacity`);154 另写成紧凑形态,不记 `batches`、有 `denyPositive` 无 `denyNegative` | 三份 `apply` 的 diff | [我跑了:diff] |
| 三份 ctx 里 `setMemberRole` / `kick` / `setAccess` / `setPartyModeBy` / `close` 五行逐字相同(105:154~158、107:320~324、154:251~255);`grantItemSource` / `revokeItemSource` 两行 107:318~319 与 154:249~250 逐字相同,105 只差形参名且夹了一行注释 | 同上 | [我跑了:diff] |
| 同一手法的自述:154:168 与 154:190 写「与 `tests/WS-FND-105` 同一手法」;105 与 107 的 `makeRig` 注释都写「`applyInventory` 与 `anticheat.checkInventory` 的关键那条一致」 | 三个套件 | [读码] |
| `setPartyModeBy: () => ({ ok: true })` 这一行出现在 8 个套件(77、87、105、107、142、154、157、543);`as unknown as ActionContext` 出现在 18 个套件 | `tests/*.ts` | [我跑了:grep -c] |
| 508 与 600:`interface Rig` 的七个字段(`a, rt, sim, live, roomId, obs, clk`)逐行相同,仅 508 多一行 `obs` 的文档注释;`beat` 函数体逐行相同,只有文档注释措辞不同;`boot` 不同(508 的 `path: string \| null`,`null` 时走内存装配分支,600 没有);`const OLD35_IDS = …` 那一行逐字相同;`(sim as unknown as { npcLive: NpcLive }).npcLive` 这个窥探只有这两个文件有。比对区间 508:88~123 对 600:77~108 | `tests/WS-FND-508…:92,103`、`tests/WS-FND-600…:80,90` | [我跑了:diff、grep -c] |
| 同名不同形:`WS-FND-281` 的 `Rig extends RigApi`(170,`makeRig(landed, atlas)` 180)、`301` 的 `makeRig(cellsBlock)`(130)、`295` 的 `makeRig(handle, predictor, ctl)`(346)、`450` 的 `interface Rig { rt; sim; db; clock; roomId }`(88,`boot(db, clock, roomId)` 91)——只比了声明行,没比函数体 | `tests/*.ts` | [读码,只读声明行] |
| `127` 的 `HudRoom`(58)、`87` 的 `Room`(73)只与 `Rig` 共享 `rt` / `sim` / `roomId` 这类名字,各有独有字段;分诊批 12 判为名字巧合 | 审计日志 257~282 行、分诊记录 | [读日志] |
| 约定只写在一处测试注释里:`248:339~340`「照 `31-alchemy` 的真装配手法逐字搬来(套件各自独立运行,不能互相 import)」;`AGENTS.md`(115 行,读了全文)与 `docs/MODULES.md` 里提到 `tests` 的 7 行(4 / 17 / 18 / 55 / 97 / 107 / 114)都没有这条 | 同左 | [读码] |
| `WS-FND-244` 只扫 `server/src`、`client/src`、`shared` 三个根(258 / 271 / 283 / 290 / 305),不扫 `tests/`;它的一条判据是 `shared` 不许 import `server` / `client`(250) | `tests/WS-FND-244…:250,305` | [读码] |
| 现有共用夹具只有 `shared/testing/harness.ts`(导出 `test` / `ok` / `eq` / `near` / `includes` / `inRange` / `mulberry32` / `report` 等,没有 `Rig`);`docs/MODULES.md:55` 那一行写「只被 `tests/` 引用」,**没标「冻结层」**,而 `shared/constants` / `net` / `types` / `world` 四行都标了;`AGENTS.md` §2 写的是「`shared/**` 是冻结层」 | `docs/MODULES.md:53~57`、`AGENTS.md:52` | [读码] |
| `verify.ts` 发现套件用 `walk(dir, ['.test.ts'])`(4526、6384、8154),非 `.test.ts` 的辅助文件不会被当套件跑;`.gitignore:37` 是 `_*`,`_` 前缀的文件会被 git 忽略,审计脚本也跳过 `_` 前缀路径 | `verify.ts`、`.gitignore:37`、`gate-selfcheck.ts` T35 注释 | [读码] |
| G 候选里,105/107/154 的 5 对(105 `Rig`↔154 `Rig`、105 `RigOptions`↔154 `RigOptions`、107 `Rig`↔154 `Rig`、107 `RigOptions`↔154 `RigOptions`、154 `Rig`↔154 `RigOptions`)在审计日志 257 / 258 / 261 / 262 / 268 行;`judgement_baseline.ts` 646~654 行的水位上调注释把这 5 对当「同名夹具各声明一份」记过账(引用的 154 行号 122 / 138,现在是 136 / 152,已漂移)。`detector: 'G'` 在登记表里逐条登记的有 **0** 条 | `judgement_baseline.ts:646~662`、审计日志 | [读码][读日志];那块注释的水位变更头没读全 |
| 同一份审计日志的 G 清单里**没有** 508↔600 这一对(grep `Rig` 的全部输出里没见到) | `/tmp/judgement_audit_38e3598_20261213.txt` | [读日志];原因是[推断] |

### 2.3 小事 3:`AlchemyForgePort` 与 `ForgeRoute`

| 事实 | 出处 | 状态 |
| :-- | :-- | :-- |
| 端口:`AlchemyForgeOutcome`(35)、`AlchemyForgeSettled`(40)、`AlchemyForgePort`(47,四个方法 `lookupKnown` / `recordKnownCraft` / `submitDiscovery` / `collect`);`ActionContext.alchemyForge?: AlchemyForgePort`(140)。`types.ts` 里没有 `itemNameOf` / `itemNamesOf` | `server/src/net/actions/types.ts` | [读码][我跑了:grep] |
| 实现:`ForgeJobOutcome`(53)、`ForgeJobSettled`(58)、`ForgePhase`(65)、`ForgeCollectResult`(67)、`ForgeRoute`(198,同样四个方法,外加可选 `itemNameOf?`(216)与 `itemNamesOf?`(222))、`createForgeRoute`(238);195~197 行的注释自述「它在结构上就是 `net/actions/types.ts` 的 `AlchemyForgePort`:动作层靠结构类型接它,不 import 本目录(免得凭空多一条 net → alchemy 依赖边)」 | `server/src/alchemy/forge_jobs.ts` | [读码] |
| `ForgeJobOutcome` 与 `AlchemyForgeOutcome` 的联合逐项相同;`ForgeJobSettled` 与 `AlchemyForgeSettled` 的字段集相同(`jobId` / `itemIds` / `ref` / `outcome`) | 两个文件原文 | [读码] |
| 304~305 行只是 `collect(actorId) { return deps.book.collect(actorId, deps.nowMs()); }`——**没有逐字段转换点**,返回值原样交出去 | `forge_jobs.ts:304~305` | [读码] |
| 宿主侧:`WorldSim.alchemyForgePort(): ForgeRoute`(3113);`WorldSaveHost.alchemyForgePort?(): AlchemyForgePort`(1985,在 1113~1986 的接口里);`class WorldSim` 没有 `implements`(1220) | `server/src/sim/world_sim.ts`、`server/src/net/room.ts` | [读码] |
| **衔接点**:`createHost(…): WorldSaveHost`(`index.ts:432`)里 `const sim = new WorldSim({…})`(462)、`return sim;`(627)。返回类型显式写成 `WorldSaveHost`,323~340 行的注释自述用意是「让契约被满足成为编译期事实」,并写明可选成员若接口没声明会被结构化裁掉 | `server/src/index.ts:323~340,432,462,627` | [读码] |
| 房间读端口:`rt.worldSaveHost?.alchemyForgePort?.()`(`room.ts:4432`),用条件展开挂进 ctx(4455);动作层 `use_alchemy_furnace.ts` 的 `submitForge`(729)、`collectForge`(807)吃 `AlchemyForgePort` | 同左 | [读码] |
| **可选读口走转型**:`use_alchemy_furnace.ts:742` `const namer = port as { itemNameOf?: … }`;`room.ts:5236` `this.worldSaveHost?.alchemyForgePort?.() as { itemNameOf?: …; itemNamesOf?: … } \| undefined`。`742` 上方 740~741 行注释写「`AlchemyForgePort` 在 types.ts,不在本车道;WS-FND-253」——那是当时的车道所有权,不是技术理由 | 同左 | [读码] |
| `net` 目录 import `alchemy/**`:0 处;`alchemy` import `net`:0 处。`WS-FND-244` 边表里出现 `alchemy` 的只有 `index`(174)、`sim`(182)、`systems`(184)三行;`world_sim.ts` 只 import 了 `forge_jobs.ts`(527),没 import `net/actions/types.ts` | grep、`tests/WS-FND-244…:174~184` | [我跑了] |
| `AlchemyForgePort` 这个类型名在 `tests/` / `scripts/` / `shared/` / `client/src` 里命中 0 次;`ForgeRoute|AlchemyForgePort|alchemyForgePort|createForgeRoute` 在 `tests/` 命中 5 个套件(248 / 252 / 253 / 262 / 275),没有一条是类型层面的「两者形状一致」断言 | grep | [我跑了] |
| 那 5 个套件在测什么:248 用 `assemble()` + `rt.dispatchAction` 走真装配(340、485)并在 989、1208~1213、1451 取 `sim.alchemyForgePort()`;252 取 `alchemyForgePort().lookupKnown`(367~381);253 的 792~798 直接对 `createForgeRoute` 测 `itemNameOf`,769~771 是把端口换成带假 `itemNameOf` 的壳;262 用桩端口(147)并在 529~530 取真宿主端口;275 的 240~261 测路线端口 `itemNamesOf` 与逐件逐项相等,562~566 测宿主没有端口 / 回 `undefined` / 没读口 ⇒ 不带 `names` 不抛,714~721 用源码文本钉 `inventoryOf` 的调用形态。**测的是各自行为,不是形状一致** | `tests/WS-FND-248/252/253/262/275…` | [读码] |
| 类型检查:`tsc` 在本树可用(`node_modules/typescript/bin/tsc` 存在);`verify --all` 的「类型检查基线锁」按指纹(文件 \| 错误码 \| 归一化消息,不含行号)比对,基线 JSON 里 `server/src/index.ts` 的指纹 0 条,所以 `index.ts` 上出现的新类型错误会被判成「基线里没有」;没装 `typescript` 时该锁只 `advise`「未校验」 | `scripts/typecheck-baseline-audit.ts:23~43`、`verify.ts:3598~3612`、`scripts/typecheck-baseline.json` | [读码];默认(非 `--all`)模式是否也跑这把锁[没验到] |
| 另一份草案计划给 `ForgeRoute` 再加一个可选成员 `itemLooksOf`,取外观函数经 `ForgeRouteDeps.looksOf` 注入 | `docs/CR-DRAFT-ODD-LOOK.md:148`(只读到这一行) | [读码,没读全文] |
| `docs/COVERAGE-MATRIX.md` 提到这三个符号:154(`ForgeRoute`)、156(`createForgeRoute`)、311(`AlchemyForgePort`)以及 457 / 458 / 663 的清单行 | grep | [读码] |

### 2.4 与交办线索不一致、或需要细化的地方

1. **小事 1,线索大体成立,但「挡住」不止 `verify.ts` 一层**:`judgement_audit.ts` 自己的收尾分支(1875~1896)也是互斥的,且优先级与 `verify.ts` 相反(审计是水位先于未登记,`verify` 是未登记先于水位)。`verify` 取的是明细里的 `[新增]` 行,不受审计收尾影响;受影响的是**人单跑审计**——有新增又超水位时看不到「处置 1 / 2 / 3」那一块(5 份日志里该块 0 次)。
2. **小事 1,「新增清零后下一轮 `verify --all` 会多出这一条红」**:依据是 `14ad17e` 的提交说明、以及审计日志 `…20261213c`(新增 0 且水位 159>97)上两条正则的试匹配;**没有重跑审计、也没有重跑 `verify`**,所以是[推断],不是读数。
3. **小事 2,「508 与 600 逐字相同」要收窄**:`Rig` 字段与 `beat` 函数体逐行相同,`boot` 不同;**105 / 107 / 154 的 `apply` 不逐字相同**(§2.2 第 5 行),只有 ctx 里 5 行 + 2 行是逐字的。「tests/ 下没有共用桩导出」成立,而且 `tests/` 里根本没有辅助文件。
4. **小事 3,「304~305 行是转发」**:成立,但那里没有字段转换,`ForgeJobSettled` 与 `AlchemyForgeSettled`、`ForgeJobOutcome` 与 `AlchemyForgeOutcome` 都是**纯结构兼容**;分诊批 8 把后两对记成「未定性、没读到转换点」,现在可以回答:没有转换点。
5. **小事 3,「靠哪一处赋值在编译期保证」**:是 `index.ts:627` 的 `return sim`(返回类型 `WorldSaveHost`),不是 `world_sim.ts` 也不是 `room.ts`。三件线索都没有被剔除。

## 3 方案(三件互相独立;每件给三个选项与倾向,只分析,没有补丁)

### 3.1 小事 1:形态审计两条红串行报、先后互相遮挡

**现状**:`verify` 的 `checkJudgementAudit` 里,两条红谁先到谁报,报完 `return`。只有一种红时没有遮挡;同时有两种时只看得见「未登记新增」。历次 6 份 `verify --all` 日志都有 7 条新增,所以从来没有机会看见水位那一条。

**会发生什么(与选项无关)**:新增已清零,下一轮 `verify --all` 一定出现水位红(推断)。读到它的人应当知道:159 这个数在 `14ad17e` 之前就在(§2.1 的审计日志),它是既有欠账;怎么处理归 CR-36。

**选项**

- **A 同轮报全**:`added > 0` 与 `wm !== null` 两支各自报、都不提前 `return`,两支都过完之后若任一报过再 `return`;`spawnStatus !== 0` 那一支保持「前两支都没报才判」。改动量级是几行控制流。副作用只有一条:新增与水位同时存在的那一轮,这一道多一条红;只有一种红时输出与现在逐位相同。变体 A2:同时把 `judgement_audit.ts:1878~1896` 的 `else if` 链改成两块都印,让人单跑审计时也看得到「处置 1 / 2 / 3」。
- **B 只在文档里写明**:在 `verify.ts:5522~5537` 那段注释后补一句「水位红在新增清零前被早退挡住」,不改行为。下一轮的水位红照样会出现,只是读的人事先知道;以后再遇到「新增 + 水位」同时存在,仍然只看得见一条。
- **C 不动**:遮挡在新增为 0 时自然不存在;只有将来某次又出现新增、且水位仍超时才会再现。

**倾向 A(含不含 A2 由用户裁)**。理由:这个遮挡的代价是「读日志的人少看到一条真信号」,而且这个仓的老注释(`verify.ts:5533~5534`)已经把「解析只看一条、看不见同一份输出里的另一条」记成过陷阱;A 只加红、不放宽任何阈值,不动水位常量。**与 CR-36 的衔接**:两稿实现时都会碰 `verify.ts` 5538~5554 一带,必须排先后;本稿只改控制流,不动水位的文案、口径与「登记 / 上调」的处置建议。

### 3.2 小事 2:测试夹具的复制式复用

**现状**:§2.2。结论:105 / 107 / 154 是「同一手法、三份不逐字相同的桩」,508 / 600 是「接口与 `beat` 逐行相同、`boot` 不同」;没有共用桩,也没有放共用桩的现成目录。这是整理类事项,不是缺陷,分诊批 12 已判过「不该靠上调水位掩盖」。

**位置约束(选 A 时必须遵守)**:

- 不能放 `shared/testing/`:桩要引 `ActionContext`(`server`),`WS-FND-244:250` 禁止 `shared` import `server`;另外 `AGENTS.md` §2 把 `shared/**` 整个写成冻结层,而 `docs/MODULES.md:55` 那一行没标冻结层,两处口径不一致,往那里加文件算不算冻结层改动要用户认定——本稿不往那里放。
- 不能用 `_` 前缀的目录或文件名:`.gitignore:37` 会忽略它,审计脚本也会跳过它。
- 可放 `tests/` 下一个非 `_` 前缀、非 `.test.ts` 的辅助文件(暂名,不是定案)。`WS-FND-244` 不扫 `tests/`,所以不牵动它的边表与 `MODULES.md` 的目录对账;但 `tests/` 下现在一个辅助文件都没有,别的脚本(计数对账、孤儿、路径审计)会不会被它改口径,我没逐个读,见 §10。

**选项**

- **A 抽共用桩**:范围可分 A1(只合并 508 / 600 的 `Rig` + `beat` + `boot` 公共部分)、A2(把 105 / 107 / 154 的 ctx 桩合成一个带开关的超集)、A3(两者)。代价:要碰 3~5 个套件;三份 `apply` 不逐字相同,合成超集等于重写;每份桩现在紧挨着本套件「改坏实现 ⇒ 变红」的注入(105 头部表第 9 行等),抽走后局部性变差;`248:339~340` 的「套件各自独立」约定要先改。
- **B 登记为有意局部桩**:理由就是 §2.2 的事实。**落地方式取决于 CR-36**:现在 `detector: 'G'` 在登记表里逐条登记 0 条,G 没有逐条登记通道,只有水位与注释;若 CR-36 给 G 开了逐条登记,B 才是一条真登记,否则 B 只是「在水位说明里写一笔」,并顺手订正 `judgement_baseline.ts:646~654` 里漂移了的 154 行号。
- **C 不动**。

**倾向 C,等 CR-36 有登记通道后转 B,暂不做 A**。理由:(a)三份 `apply` 的差异正是各套件要的注入开关,合并要重写;(b)桩与「改坏变红」的注入紧挨着是这些套件的做法;(c)抽桩要先改「各自独立」的约定;(d)[推断] 真正的缺口是 18 个套件用 `as unknown as ActionContext` 转型——`ActionContext` 新增必填成员时桩会静默缺项、只在运行期暴露——抽共用桩并不消除这个转型,所以收益比看上去小。若用户仍要抽,先从 A1 做,因为 508 / 600 最接近逐行相同、风险最小。

### 3.3 小事 3:`AlchemyForgePort` 与 `ForgeRoute` 的结构类型衔接

**现状**:§2.3。编译期保证在 `index.ts:627` 的 `return sim`。按读到的代码推:

| 一边改了什么 | 结果 | 状态 |
| :-- | :-- | :-- |
| `AlchemyForgePort` 加必填成员 / 改签名,`ForgeRoute` 没跟上 | `tsc` 在 `index.ts:627` 报赋值不兼容;`verify --all` 的类型检查基线锁红(`index.ts` 的指纹基线里没有) | [推断],没改坏试过,报错码没验 |
| `ForgeRoute` 改名 / 删掉端口已有的成员,或改了 `ForgeJobOutcome` / `ForgeJobSettled` 使其不再兼容 | 同上 | [推断] |
| `ForgeRoute` 单边新增成员(含可选的) | 静默——多出来的成员本来就合法 | [推断] |
| `ForgeRoute` 把 `itemNameOf` / `itemNamesOf` 改名 | **静默**:这两个口不在 `AlchemyForgePort` 里,`room.ts:5236` 与 `use_alchemy_furnace.ts:742` 靠转型读,运行期变成 `undefined`,表现是背包下行不带 `names`、缺料提示不带奇物名 | [推断] |
| 没装 `typescript` | 整条编译期保证不存在,类型检查基线锁只 `advise`「未校验」 | [读码] |

有没有测试在钉:**类型层面没有**。运行期有:`248` 的真装配 e2e、`252` 的 `lookupKnown`、`253` / `275` 直接测路线端口的取名读口、`275-16` 用源码文本钉 `inventoryOf` 的调用形态。有没有测试走「真 `WorldSim` → 真 `inventoryOf` → 真 `ForgeRoute` 的取名读口」这条全链路,我没找全,见 §10。

**选项**

- **A 加钉**:两种做法,可叠加。A1:在某个套件里加一条类型层断言(例如 `ForgeRoute extends AlchemyForgePort`),失败信息就地可读,不依赖 `index.ts:627` 那处远处报错;tests 在 `tsconfig` 的 `include` 里,不增加 `net → alchemy` 的依赖边(`244` 不扫 `tests/`)。它对「必填四法」是**冗余**的,只是更近、更可读。A2(真正补空档):把 `itemNameOf?` / `itemNamesOf?` 升进 `AlchemyForgePort` 作可选成员,并删掉 `room.ts:5236` 与 `use_alchemy_furnace.ts:742` 两处转型,让 `return sim` 把它们也检查起来。A2 改 3 个生产文件的类型面(`types.ts`、`room.ts`、`use_alchemy_furnace.ts`),行为不变。
- **B 在注释里写明依赖 `tsc`**:在 `forge_jobs.ts:195~197` 与 `types.ts` 的 `AlchemyForgePort` 处写明「兼容性由 `index.ts` 的 `return sim` 在 `tsc` 下检查;可选读口走转型、不被检查;没装 `typescript` 时不检查」。**没有牙**,只是把现有保证与它的洞写出来。
- **C 不动**。

**倾向 B 现在做;A2 并入 `CR-DRAFT-ODD-LOOK` 实现时一起做**。理由:必填四法已有一道真实的编译期保证,A1 对它冗余;真正的洞是可选读口走转型,而另一份草案(`CR-DRAFT-ODD-LOOK.md:148`,只读到这一行)计划再给 `ForgeRoute` 加一个可选 `itemLooksOf`——那会多出第三处同类转型,届时一次性升进端口类型最省。若用户不想等,A2 本身也可以单做。

**提醒**:三个符号都在 `server/src/**`,不在 `shared/**`;但任何钉都**不要放进 `shared/`**——那是冻结层,要走 CR,而且 `244:250` 禁止 `shared` import `server`。也**不要**为了「钉」而在 `net/` 里 import `alchemy/**`:那会凭空多一条 `net → alchemy` 的依赖边(`244` 的边表里没有),`AGENTS.md` §4 要求同一提交改 `MODULES.md` 与 `244`,「不许放宽判据」。

## 4 连带改动清单(实现时逐项同轮做;现在一个都没动)

| 件 | 选项 | 要改的文件 | 明确不改 |
| :-- | :-- | :-- | :-- |
| 1 | A | `scripts/verify.ts`(`checkJudgementAudit` 的 5539~5554 控制流;若要在测试里喂样本,把「解析 + 报告」抽成可导出的纯函数,`verify.ts` 有 `import.meta.main` 守卫,已有套件 import 它);A2 另改 `scripts/judgement_audit.ts` 1878~1896 | `G_CANDIDATE_WATERMARK`、水位文案与处置建议(CR-36)、任何阈值 |
| 1 | B | `scripts/verify.ts` 注释 | 行为 |
| 2 | A | 5 个套件(105 / 107 / 154 / 508 / 600,视范围)+ `tests/` 下一个新辅助文件 | `shared/**`、`server/src/**` |
| 2 | B | `scripts/judgement_baseline.ts` 注释或(CR-36 给了通道时)登记项 | 水位常量 |
| 3 | A1 | 一个测试套件 + `docs/COVERAGE-MATRIX.md` 相关行(若引用计数变) | `shared/**`、`net/` 里的 `alchemy` import |
| 3 | A2 | `server/src/net/actions/types.ts`、`server/src/net/room.ts`、`server/src/net/actions/use_alchemy_furnace.ts` | `forge_jobs.ts` 的实现 |
| 3 | B | `server/src/alchemy/forge_jobs.ts`、`server/src/net/actions/types.ts` 的注释 | 实现 |

**哪些文档 / 判据提到相关符号(grep 查实)**:`checkJudgementAudit`——`tests/WS-FND-112…`(7、135 行)、`scripts/gate-selfcheck.ts`(1000、1297 行注释)、`scripts/verify.ts`(5485、5633、8948)、`docs/AUDIT-W34.md`(1 处);「形态审计」一词出现在更多文件里(我的 grep 被 `head -20` 截断,没数全)。`ForgeRoute` / `AlchemyForgePort` / `makeRig`——`docs/COVERAGE-MATRIX.md`(154、156、311、457、458、663)、`docs/CR-DRAFT-ODD-LOOK.md:148`;`README.md` 与 `AGENTS.md` 零命中。

## 5 要用户裁的几条

- **D1(小事 1)**:A 同轮报全 / B 只写明 / C 不动;**倾向 A**。A2(审计收尾两块都印)要不要一并做?
- **D2(小事 2)**:A 抽共用桩(A1 / A2 / A3)/ B 登记为有意局部桩 / C 不动;**倾向 C,CR-36 有逐条登记通道后转 B**。若选 A,位置限定在 `tests/` 下非 `_` 前缀的辅助文件,并请认定「`shared/testing` 算不算冻结层」(`AGENTS.md` §2 与 `MODULES.md:55` 口径不同)。
- **D3(小事 3)**:A 加钉(A1 / A2)/ B 注释写明依赖 `tsc` / C 不动;**倾向 B,A2 并入 ODD-LOOK 实现**。
- **D4**:三件独立,是否拆成三个提交、与 CR-36 / ODD-LOOK 谁先谁后;**倾向三个提交,小事 1 排在 CR-36 之后**(同一段代码)。

## 6 判据计划(号待登记时分配,不预占;每条都要有牙,并留前后对比)

**小事 1(选 A)**:把「解析汇总行 + 解析水位行 + 报告」做成可喂样本的函数(暂名,不是定案),在 `WS-FND-112` 旁或新套件里加样本用例;样本取自三份真实日志的关键行(汇总行、`[新增]` 行、水位行)缩成内联字符串:

| 样本 | 修前读数(预期) | 修后读数(预期) |
| :-- | :-- | :-- |
| 新增 7 + 水位 159>97(取 `…38e3598` 的形态) | 报 7 条新增,无水位 | 报 7 条新增 + 1 条水位 |
| 新增 0 + 水位 159>97(取 `…20261213c` 的形态) | 1 条水位 | 1 条水位(对照,不变) |
| 新增 0 + 水位内(取 `…be63c62` 的形态) | 0 | 0(对照,不变) |

变异:把早退 `return` 加回去 ⇒ 第一行变红;删掉水位分支 ⇒ 第一、二行变红。上表是我按代码推的预期,**不是读数**,实现时跑出来再填。

**小事 2(选 A)**:5 个套件改前改后的用例数逐个相等;各套件自带的「改坏实现 ⇒ 变红」注入仍然变红;审计的 G 候选清单前后差异留档(不用它当理由放宽或上调水位)。**(选 B)**:无新判据。

**小事 3(选 A)**:在整树副本(`/tmp`)里做变异,不碰仓库——(i)给 `AlchemyForgePort` 加一个必填成员 ⇒ 钉与 `tsc@index.ts:627` 都应红(证明 A1 对它冗余);(ii)把 `ForgeRoute.itemNamesOf` 改名 ⇒ 现状应全绿(证明空档),A2 之后应红。**(选 B)**:没有牙,不假装有。

收工口径照 `AGENTS.md` §1:`typecheck ≤ 257`(`14ad17e` 提交说明写的是 256)、相关套件贴真实输出、文档回写。**实现前不得改动判据、判据常量与 `verify.ts` / `judgement_audit.ts` 的任何分支**(`AGENTS.md` §2:放宽或改动判据要走 CR 与用户点头;本稿的 A 只加红、不放宽)。

## 7 验收口径:玩家屏幕上多了什么

**没有**。三件都是门禁报告、测试整理与类型注释,玩家屏幕上不会多任何东西。按 `AGENTS.md` §5,不拿「接线完成」「计数为 N」当体验验收;这里的验收只有「可测」与「可复现」:一条命令加真实输出(用例数、红数、耗时),命令写进提交信息。

## 8 不在本 CR 里

- 水位怎么处理(159 vs 97、上调还是重新分类、`verify.ts` 水位红的处置文案与「登记 / 上调」口径):CR-36。
- CR-37 的范围:本稿不涉及。
- 把 18 个套件里 `as unknown as ActionContext` 的转型改成有类型的桩:更大的整理,不在本稿。
- 把 `ForgeRoute` 与 `AlchemyForgePort` 合成单一类型:要么引入 `net → alchemy` 的依赖边,要么把类型挪进 `shared/`(冻结层,要走 CR),与现行设计意图相反。
- 其余 41 个声明 `Rig` 的套件(46 减去 105 / 107 / 154 / 508 / 600):同名不同形,没逐个比。

## 9 实现顺序(用户批准 D1~D4 之后)

1. 小事 3 的 B(只改注释)可随时做,先于其余;
2. 小事 1 等 CR-36 定稿并落地后再做(同一段代码,避免冲突);
3. 小事 2 看 D2:选 C 则无事,选 B 等 CR-36 的登记通道;选 A 先做 A1;
4. 小事 3 的 A2 视 ODD-LOOK 的实现时间;
5. 每件先在整树副本里做前后对比,再进仓库;跑 `WS-FND-244`、文档套件、`lane_close.sh` 对账;
6. 提交推送;服务器另起一次同步与服务器侧提交(`AGENTS.md` §3)。

## 10 没验到的,汇总

- `14ad17e` 上 `judgement_audit.ts --baseline` 与 `verify --all` 的**实际**输出:本稿没有重跑(任务书不许),用的是 `/tmp` 里的历史日志、提交说明与正则试匹配;所以「下一轮会多出水位红」是[推断];
- 新增清零后 T35 的 `baseClean` 是否转真、门禁自检那一项是否转绿,以及清零后整轮 `verify --all` 的红数;
- 6 份 `verify` 日志里只有 `12b` 一份逐条核了 7 条新增的位置;另 3 份日志没有 `HEAD=` 标记,对应哪个提交没验到;
- 小事 1 选 A 之后同一输出里两条红同时报出的实际效果(没改、没测);
- 小事 2:105 / 107 / 154 抽共用桩后各套件是否逐位不变;`tests/` 下加一个非 `.test.ts` 辅助文件会不会改变计数对账、孤儿审计、路径审计、EOL 审计等脚本的口径(我没逐个读这些脚本是否按 `tests/*.ts` 通配);
- 为什么 G 候选清单里没有 508↔600、也没有 `ForgeJobSettled`↔`AlchemyForgeSettled`:两对的字段集都完全相同(没有各自独有的字段),而清单里的配对都是「共享 + 各有独有」——**这是[推断],没读检测器代码**;
- `judgement_baseline.ts:646~662` 那块水位上调注释的水位变更头没读全;
- 小事 3:`index.ts:627` 处 `tsc` 的实际报错码与形态(没改坏试);可选读口改名是否真的静默(没试);有没有测试走真 `WorldSim` → 真 `inventoryOf` → 真 `ForgeRoute` 取名读口的全链路;类型检查基线锁在默认(非 `--all`)模式是否也跑;
- `docs/CR-DRAFT-ODD-LOOK.md` 只读到 148 行这一行,没读全文;
- 分诊记录 `verdicts.md` 里「候选:待登记」三处(74 / 79 / 84 行)具体是哪几对,前后文被截断,没读全。

## 附:顺带看到、未展开

- `SoakOptions` ↔ `AssembleDeps`:`judgement_baseline.ts` 第十二轮(91→97)的上调注释第 1 条点名过 `scripts/soak.ts:75` 与 `server/src/index.ts:146`;行号取自注释,没复核;与 CR-36 的水位账同源。
- 分诊记录 `verdicts.md:74` 写「测试内局部复制 ⇒ 候选:待登记(类别=有意的局部桩)」,`79`、`84` 写「显式挑字段的单向传递 ⇒ 候选:待登记(类别=有意传递)」,都「还没写进登记表」;其中局部桩一条与小事 2 同类,具体对子没读全。
- G 检测器看不到字段集完全相同的镜像对(§10 第 6 条,[推断]):若成立,G 的 159 低估了真实的复制量,这是 CR-36 的素材,不是本稿的事。
- `judgement_baseline.ts:646~654` 引用的 `WS-FND-154` 行号(122 / 138)已漂到 136 / 152,登记注释里写行号会腐化,与该文件头「用关键片段不用行号」的规则不一致。
