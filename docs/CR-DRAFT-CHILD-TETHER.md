# CR 草案:成年孩子「家点拴绳」(把 12 格拴绳从 `stage === 'CHILD'` 里拆出来)

> 状态:**草案,补丁不合入**。起点 `6fbba7a`,分支 `lane/cr5`,2026-12-09。 **后续(2026-12-09):已由 `cr5impl` 以方案 C 落地(`fe1f07b`,判据 `WS-FND-620` ~ `624` 已改写合入);本文里 621 钉端口方法 `tethered` 的描述与变异表 K18 ~ K20 的对应物已不存在,以合入后的代码与 G63 一行为准。**
> 补丁预览(源码两个文件 + 新判据 WS-FND-620 到 624)导出在 `/root/review/.tools/cr5.patch`(1318 行);方案 C 与方案 A 的差异在 `/root/review/.tools/cr5_c.diff`。
> 样板见 [HARNESS-ASYNC-CR-DRAFT](HARNESS-ASYNC-CR-DRAFT.md);北极星与差距表见 [GAME-VISION](GAME-VISION.md);模块边界见 [MODULES](MODULES.md);覆盖矩阵见 [COVERAGE-MATRIX](COVERAGE-MATRIX.md)。

## [CR-TETHER-1] 2026-12-09 cr5

### 摘要

孩子 3 天成年、30 天退隐,约 90% 的寿命按成年规则走动。而 `server/src/npc/npc_sim.ts` 里 `NPC_CHILD_HOME_RADIUS = 12` 的家点拴绳只认 `stage === 'CHILD'`:孩子一成年,拴绳就解开,巡逻半径回到 14、采集半径回到 24、绳长回到 `NPC_WORK_LEASH` = 24。三个种子的 31 天探针里,成年孩子有 20.31% 到 21.57% 的拍数离床格超过 12 格,最远 23.43 到 23.54 格,和成年原居民(最远 23.53 到 23.55 格)是同一个分布 —— 这不是孩子内核的异常,是「拴绳挂在阶段上」这个设计的直接结果。

本 CR 提议:给 `NpcWorldPort` 加**可选**口 `tethered?(npcId): boolean`,孩子内核传 `(id) => kidRoster.has(id)`,原居民内核不传。三条要点:

1. **缺省逐位不变**:不传口 ⇒ 内核读到 `undefined` ⇒ 恒不被拴。严格对照夹具里原居民位置序列的哈希在三个种子上与基线逐位相同。
2. **kid 的最小方案照字面落地会死锁**:被拴的成年人血量低于逃跑线时,硬绳把逃跑路线堵死在第 12 格(逃不进镇);逃进镇之后又因为「离家 > 12 的步一律丢弃」回不了家。补丁必须带两处放行(逃跑中不受绳约束;已在绳外时朝家的步放行),且两处放行对孩子阶段恒等。两个死锁都有红行原文,见「建议改法」。
3. **有采集口的世界里原居民轨迹会分叉**:孩子与大人共用采集预订表,成年孩子的采集圈从 24 缩到 12 之后,让出来的资源被原居民抢走。这是已知影响面,不是回归;分叉位置落在孩子成年之后(见「影响面」)。

需要裁决三件事,见文末「待裁决」。

### 现状(含数字及其局限)

**代码事实 [读码,行号为 `6fbba7a` 的旧行号]**。`npc_sim.ts` 里与孩子有关的用处分两组:

- 拴绳类(「离家多远」,6 处,本 CR 要拆的):`moveToward` 的硬绳(763)、`pickPatrolTarget` 的巡逻半径(806)、`leashReach` 的绳长(833)、`think` 里的近处采集半径(963)、`think` 里的社交目标限家点(974)、`summarize` 里的远处摘要采集半径(1241)。
- 孩子专属类(「孩子不做什么」,与几何无关,本 CR **不动**):`scoreBehaviors` 对 CRAFT / HUNT 归零、`think` 里 `child ? null : pickRecipe(...)`(967)不合成、不狩猎、不判威胁(所以不逃跑)。

`NpcWorldPort` 的实现点只有 `npc_live.ts` 的 `portOf`(两个内核共用一个构造函数,孩子内核名册视图与原居民内核分开);头注释「十一个方法」只在 `npc_live.ts` 第 5 行出现,`docs/` 里没有同类描述 [读码,全仓 grep]。

**读数 [我跑了]**。探针是树外脚本(31 个游戏日、内核钟与墙钟同步、玩家在近处、世界资源密度 0.06、再生 120 s、6 位原居民座位),种子 600 / 601 / 602。基线三个种子的成年孩子(ADULT)、原居民(RESIDENT)离床格读数见下表(「最大」单位为格,「超 12 格」为拍数占比)。

| 种子 | 阶段 | 样本拍 | 最大离床格 | 均值 | 超 12 格的拍数 / 占比 |
|---|---|---|---|---|---|
| 600 | CHILD | 86401 | 10.77 | 5.92 | 0 / 0.00% |
| 600 | ADULT | 709922 | 23.47 | 8.13 | 153116 / 21.57% |
| 600 | RESIDENT | 1728006 | 23.53 | 6.69 | 303725 / 17.58% |
| 601 | CHILD | 86401 | 10.83 | 6.06 | 0 / 0.00% |
| 601 | ADULT | 709922 | 23.43 | 7.99 | 144203 / 20.31% |
| 601 | RESIDENT | 1728006 | 23.55 | 6.71 | 291373 / 16.86% |
| 602 | CHILD | 86401 | 10.85 | 5.85 | 0 / 0.00% |
| 602 | ADULT | 709922 | 23.54 | 8.06 | 148525 / 20.92% |
| 602 | RESIDENT | 1728006 | 23.54 | 6.74 | 307512 / 17.80% |

采集归属(按阶段,就近归属;原文,键为阶段):

```text
基线 种子 600 | 采集归属(就近): [["npc_w_d",3077],["npc_w_c",2872],["npc_w_b",2517],["npc_w_e",2539],["npc_w_a",2454],["npc_kid_48f715dcd317",2637],["npc_kid_31854d2dbf0f",2297],["npc_kid_985f06f2d77a",1653]] 世界总采=20046
基线 种子 600 | 采集归属(按阶段,就近): {"RESIDENT":13459,"CHILD":142,"ADULT":6445} NOHARVEST=0
基线 种子 601 | 采集归属(就近): [["npc_w_d",2344],["npc_w_c",2618],["npc_w_b",2105],["npc_w_e",2202],["npc_w_a",2449],["npc_kid_4439314882b2",2467],["npc_kid_c108f7997e0e",1974],["npc_kid_8d87eba930e1",1447]] 世界总采=17606
基线 种子 601 | 采集归属(按阶段,就近): {"RESIDENT":11718,"CHILD":155,"ADULT":5733} NOHARVEST=0
基线 种子 602 | 采集归属(就近): [["npc_w_d",2818],["npc_w_b",2339],["npc_w_c",2778],["npc_w_e",2173],["npc_w_a",2544],["npc_kid_4439314882b2",2374],["npc_kid_c108f7997e0e",2220],["npc_kid_8d87eba930e1",1632]] 世界总采=18878
基线 种子 602 | 采集归属(按阶段,就近): {"RESIDENT":12652,"CHILD":135,"ADULT":6091} NOHARVEST=0
```

**局限(必须一起读)**:

- 探针世界是编造的(假地图、假资源、一位玩家),不是真服务器;只有三个种子,每个种子只有 1 条孩子寿命线;**没有真浏览器截图**,「玩家屏幕上多了什么」目前只有位置序列读数,没有像素证据 [没验到]。
- 没有采集口时不会有孩子出生(繁衍要 `BREED_FOOD_COST` 件食物,食物只能靠采集进库存),所以「无采集口」那一支必须**预置食物**才有孩子;这一支里成年孩子只剩巡逻(半径 14),测不到采集圈 24 缩到 12 与逃跑的影响,那两项归「有采集口」支与单元判据。
- 严格逐位对照只能在预置食物、无采集口的支上做(两个内核之间没有共享的预订表)。有采集口的支里原居民轨迹本来就会分叉,哈希对照在那里没有意义。

### 影响面

**对原居民内核**:原居民内核的端口不传 `tethered` ⇒ `port.tethered?.(id) === true` 恒为 `false` ⇒ 每个读 `tethered(a)` 的地方都退化成 `a.stage === 'CHILD'`,而原居民没有 CHILD 阶段(种子播种的居民恒为 ADULT),所以逐位不变。实测(预置食物、无采集口、288481 拍 × 3 个种子)居民位置序列哈希基线与补丁树逐位相同:

| 种子 | 基线 居民位置序列 sha256 | 补丁树 居民位置序列 sha256 | 是否逐位相同 |
|---|---|---|---|
| 600 | `864f887c94d88e7254305704583757bcbe1954188c60cc678d283a0511a6f8a0` | `864f887c94d88e7254305704583757bcbe1954188c60cc678d283a0511a6f8a0` | 是 |
| 601 | `221e3f31df82d06e8648514c0d25827cac90c103d026d336c94c7fbc6cf7ef50` | `221e3f31df82d06e8648514c0d25827cac90c103d026d336c94c7fbc6cf7ef50` | 是 |
| 602 | `6c743f86c6e07f8a47b9af76999191a48d501babe044fadc1e6453a0075a81e4` | `6c743f86c6e07f8a47b9af76999191a48d501babe044fadc1e6453a0075a81e4` | 是 |

**对孩子内核**(有采集口的世界,3 个种子,基线 → 补丁树):

- 成年孩子超 12 格的拍数占比 21.57% / 20.31% / 20.92% → 0 / 0 / 0。
- 成年孩子采集件数 6445 / 5733 / 6091 → 548 / 566 / 608(下降 90.0% 到 91.5%)。成年阶段占孩子一生采集的 97% 以上,所以「采集圈 24 缩到 12」的影响面几乎全落在成年阶段。
- 原居民采集件数 13459 / 11718 / 12652 → 16167 / 14030 / 14750(上升 16.6% 到 20.1%),孩子让出的资源被原居民抢走。
- 原居民位置哈希三个种子全部分叉(基线与补丁树不同,见附录 A)。分叉定位:60 个累计哈希检查点里首个不同的下标是 6(检查点 `ckpt` 在拍号被 4800 整除时入列,下标 6 对应第 33600 拍),而首个孩子出生在第 481 / 481 / 961 拍(种子 601 / 602 / 600),成年需 3 个游戏日 = 28800 拍,即第 29281 / 29281 / 29761 拍 —— **首个分叉晚于孩子成年**,早于成年的 33600 拍之前与基线逐位相同 [我跑了]。没有做逐拍二分去钉「首个不同的拍恰是成年孩子的第一次采集」,也没有构造「孩子不参与预订表」的对照去证明预订表是唯一通道 [没验到]。

**对套件**(补丁树,`/opt/node24/bin/node tests/<套件>.test.ts`,每个套件单独持 `/tmp/heavy.lock`):回归清单共 30 个套件(读 `npc_sim.ts` / `npc_live.ts` 的套件、新增 620 到 624、244、508,去重),**全部 exit=0、红 0**(清单见附录 C)。其中钉着拴绳与孩子行为的套件:

| 套件 | 钉什么 | 补丁后 |
|---|---|---|
| `WS-FND-209-npc-sim` | FND209-12 CHILD 只在家附近(≤ 12 格)、不狩猎、不远采,ADULT 作对照会狩猎也会远采;FND209-27 追着玩家跑时移动层也不许把孩子带出家门 12 格 | 32/32 |
| `WS-FND-586-kid-walk-live` | 孩子内核真接线(名册、位置缓存) | 全绿 |
| `WS-FND-588-kid-walk-invariance` | 孩子走动不改原居民、不改内存库路径、不改 stateHash(无采集口夹具) | 全绿 |
| `WS-FND-589-kid-walk-breed-invariance` | 繁衍 + 孩子走动下原居民不变 | 全绿 |
| `WS-FND-508-breed-assemble` | 头注释相关的钉住(本补丁改了 `npc_live.ts` 头注释第 5、51 行) | 全绿 |

**对类型与模块边界**:`tsc --noEmit` 总数 257,基线 257,逐条 diff 为空;改动文件与新增判据零错误。`WS-FND-244-module-boundaries` 9/9:没有新增目录、跨目录 import 或环,`MODULES.md` 与边表不用改。

**对玩家**:成年孩子不再走到离床格 23 格之外,采集 / 社交 / 巡逻都在家点 12 格以内;逃跑时仍能跑进镇子。有采集口的世界里孩子的采集产出下降约九成、原居民上升约两成,孩子退隐时的库存与继承会随之变(退隐后库存的原文行见附录 A,**没有单独对照「继承给继任者的量」** [没验到])。

### 候选方案比较

| | A:`NpcWorldPort` 加可选口 `tethered?(npcId)` | B:在 `kidStore` 包装上谎报阶段 | C:`createNpcSim` 加第三个可选参数 `{ leashAll }` |
|---|---|---|---|
| 做法 | 内核里 `tethered(a) = a.stage === 'CHILD' \|\| port.tethered?.(id) === true`;孩子内核端口传 `(id) => kidRoster.has(id)` | 孩子内核的存储视图把成年孩子的 `stage` 读成 `CHILD`,内核无需改 | 整个内核实例一刀切:`leashAll` 为真时所有居民都被拴;孩子内核传、原居民内核不传 |
| 改动行数(实测) | `npc_live.ts` +10 / −4、`npc_sim.ts` +31 / −7(`git diff --numstat`) | 只在 `npc_live.ts`,未实现 | 与 A 的差异 58 行 diff(`cr5_c.diff`);少一个端口方法 |
| 原居民内核逐位不变 | 是(实测,见上表) | 是(原居民内核不经过包装) | 是(种子 600 两支探针读数与 A 一致) |
| 孩子专属行为(不合成 / 不狩猎 / 不逃跑) | **不变**:拴绳只管离家多远,行为集合仍由 `stage` 决定,被拴的成年人照样合成、狩猎、逃跑 | **会变**:所有由 `stage === 'CHILD'` 键的行为一并打开,成年孩子不再合成、不再狩猎、不再逃跑 | 同 A |
| 要不要同步改 docs | `npc_live.ts` 第 5 行「十一个方法」订正(`docs/` 里没有同类描述) | 不涉及 | 不涉及端口,方法数描述不变 |
| 牵动套件 | 全部在回归清单里,实测全绿 | 未评估 | 623 / 624 在 C 副本上 3/3、4/4;620 / 621 / 622 的夹具直接给端口传口,在 C 上要改写,**没有改写** [没验到] |
| 结论 | **本草案的预览补丁** | **否决**(只复核,**未实现、未运行** [读码]) | 等价、更小的替代,由裁决者选 |

**B 为什么不行 [读码]**:谎报阶段是在数据层撒谎,它让成年孩子同时失去合成、狩猎与逃跑(这三样都键在 `stage === 'CHILD'` 上),与 `npc_live.ts` 头注释与 586 / 589 钉住的「成年的孩子同大人」直接冲突;而且 `persist` 与成长路径也读同一份存储视图,谎言会在写回处露出来。kid 已判不做,本 CR 复核同意。

**C 比 A 好在哪(只写有依据的)**:孩子内核名册里的每个人都在 `kidRoster` 里,所以 A 的 `(id) => kidRoster.has(id)` 在孩子内核里是恒真式 —— 现在唯一的调用方只需要整内核一刀切。C 因此少一个端口方法、不动 `NpcWorldPort` 与「十一个方法」的描述、没有闭包耦合。实测:种子 600 的两支 31 天探针读数在 C 副本上与 A 逐位一致,623 / 624 在 C 副本上全绿 [我跑了,只验了种子 600,没跑 601 / 602,也没跑变异]。**A 好在哪**:逐人可答 —— 将来若要只拴一部分人(例如只拴未满 N 天的成年孩子),A 不必改内核签名;但这是**目前没有需求的灵活性**,本草案不为它造需求。取舍留给裁决者:任务书指定预览以 A 为主线,所以补丁全文给 A;若不预期按人区分,倾向选 C。

### 建议改法

补丁全文(`git diff -U3`,只含两个源码文件;新判据见下节):

```diff
diff --git a/server/src/npc/npc_live.ts b/server/src/npc/npc_live.ts
index 6286850..ba9e519 100644
--- a/server/src/npc/npc_live.ts
+++ b/server/src/npc/npc_live.ts
@@ -2,7 +2,7 @@
  * 活 NPC 适配器(第二波第一刀,WS-FND-221):把快脑内核(`npc_sim.ts`)接到世界的**最窄一层**。
  *
  * ## 世界口:五个读口 + 两个可选的采集口 + 两个可选的经济口 + 三个可选的狩猎口
- * 内核对世界的全部认知是 `NpcWorldPort`(十一个方法)。居民会走动只需要五样东西:
+ * 内核对世界的全部认知是 `NpcWorldPort`(十一个必选方法,外加一个可选的 `tethered` 拴绳口,只有孩子内核传)。居民会走动只需要五样东西:
  * 地图边长、镇心、镇半径、玩家位置、阻挡(WS-FND-221)。
  * ★ WS-FND-232 起,世界还可以再给两个**可选**的采集口(`resourceAt` / `harvestCell`):
  * 两个都给 ⇒ 居民真的去砍树 / 采集(目标选择、预订、出货见 `harvest_scan.ts`),物品经内核的
@@ -48,7 +48,8 @@
  * 持久库与 `breed` 齐备(= 有调度者)时,繁衍出的孩子(`listBredChildren`:CHILD 与 ADULT)由**第二个内核实例**带着走:
  * 同一份 `createNpcSim`、同一个世界口与同一对采集 / 狩猎扫描器(预订表共用,大人与孩子不抢同一格),
  * 名册视图只放此刻入册的孩子,随机流与原居民那一条分开(种子异或常量)。孩子走起来的样子全由内核既有逻辑决定:
- * 孩子巡逻 / 采集限在家点(= 床格)`NPC_CHILD_HOME_RADIUS` 以内、不合成、不狩猎;成年的孩子同大人。
+ * 孩子巡逻 / 采集限在家点(= 床格)`NPC_CHILD_HOME_RADIUS` 以内、不合成、不狩猎;成年的孩子合成 / 狩猎 / 逃跑同大人,
+ * 但仍被拴在床格 `NPC_CHILD_HOME_RADIUS` 以内(孩子内核给端口传 `tethered`,见 `portOf`;CR 草案 `docs/CR-DRAFT-CHILD-TETHER.md`)。
  * 为什么是第二个实例而不是把孩子并进原居民那个内核:内核增减居民只有 `load` 一条路,重载会让每位居民丢掉当前目标,
  * 而且 19 位原居民与孩子共用内核的一条随机流 —— 孩子一入册,原居民的随机序列与路径都会变。拆开之后原居民的内核一字不动。
  *  - 出生当下:调度者的名册回调先到这里(再转给装配层的静态名册),孩子的 `state.brain` 先落在床格(不掷骰、不动任何随机流),
@@ -310,7 +311,11 @@ export function createNpcLive(
    * 一个内核实例的世界口。两个实例(原居民 / 孩子)共用同一份读口、同一对扫描器 ⇒ 采集 / 狩猎的预订表也共用,
    * 大人与孩子不会挑中同一格、同一只;只有「谁在问」的反查各读各自实例的视图(孩子与大人的 id 互不相交)。
    */
-  const portOf = (askerOf: (x: number, y: number) => string | null): NpcWorldPort => ({
+  const portOf = (
+    askerOf: (x: number, y: number) => string | null,
+    /* 家点拴绳口:只有孩子内核传(名册里的人全是孩子,成年后仍被拴在床格 `NPC_CHILD_HOME_RADIUS` 以内);原居民内核不传 ⇒ 内核读到 `undefined` ⇒ 恒不被拴,逐位不变。 */
+    tethered?: (npcId: string) => boolean,
+  ): NpcWorldPort => ({
     mapSize: () => world.mapSize(),
     townCenter: () => world.townCenter(),
     townRadius: () => world.townRadius(),
@@ -332,12 +337,13 @@ export function createNpcLive(
       (hunter === null ? { won: false, drops: [], xp: 0, hpLossRatio: 0 } : hunter.hunt(mobKey, npcLevel, hpRatio)),
     recipes: () => (world.recipes === undefined ? NO_RECIPES : world.recipes()),
     foodValue: (itemId) => (world.foodValue === undefined ? 0 : world.foodValue(itemId)),
+    tethered,
   });
   /* 类型标注不能省:两个实例的「谁在问」反查都引用自己(惰性,只在 tick 里被调用),没有标注 TS 推不出类型。 */
   const sim: NpcSim = createNpcSim(store, portOf(askerIn(() => sim.agentViews())));
   sim.load(roomId, 0);
   /* 孩子内核:名册视图 `kidStore` 一开始是空的,所以这里不 `load`;孩子入册(`admit`)才载入,没有孩子就一拍都不跑。 */
-  const kidSim: NpcSim = createNpcSim(kidStore, portOf(askerIn(() => kidSim.agentViews())));
+  const kidSim: NpcSim = createNpcSim(kidStore, portOf(askerIn(() => kidSim.agentViews()), (id) => kidRoster.has(id)));
 
   /**
    * 孩子名册变了(出生 / 退隐 / 被世代更替归档)或启动时:给新入册的孩子落脑状态、重载孩子内核、刷新位置缓存。
diff --git a/server/src/npc/npc_sim.ts b/server/src/npc/npc_sim.ts
index d22671d..8dac889 100644
--- a/server/src/npc/npc_sim.ts
+++ b/server/src/npc/npc_sim.ts
@@ -183,6 +183,13 @@ export interface NpcWorldPort {
    * 进食回复量(0 = 不能吃)。内核不写死任何物品 id;吃掉的那 1 件由**内核**从库存扣除并记入对账。
    */
   foodValue(itemId: number): number;
+  /**
+   * **可选**:这位居民是否被「家点拴绳」拴住(巡逻 / 采集 / 社交都限在家点 `NPC_CHILD_HOME_RADIUS` 以内)。
+   * 缺省(端口上没有这个方法)⇒ 恒 `false`,内核与不接这个口之前逐位相同;只有 `true` 才算(内核对返回值严格比较)。
+   * 它只管「离家多远」,不管「做什么」:合成 / 狩猎 / 逃跑仍只由 `stage === 'CHILD'` 决定,
+   * 所以被拴的成年人照样合成、照样在绳内狩猎、照样逃跑。不涉及物品,无守恒责任。
+   */
+  tethered?(npcId: string): boolean;
 }
 
 /* ═════════════════════ 行为与需求 ═════════════════════ */
@@ -746,7 +753,18 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
     return true;
   }
 
-  /** 朝目标走一步:直行 → 轴向滑动 → 垂直侧移;全被堵 ⇒ STUCK。不做 A*:逐步贪心 + 超时放弃。 */
+  /** 被家点拴绳拴住:孩子阶段恒被拴;其余人只在端口明确答 `true` 时才被拴(缺省 ⇒ 不被拴,与旧行为逐位相同)。 */
+  function tethered(a: Agent): boolean {
+    return a.stage === 'CHILD' || port.tethered?.(a.npcId) === true;
+  }
+
+  /**
+   * 朝目标走一步:直行 → 轴向滑动 → 垂直侧移;全被堵 ⇒ STUCK。不做 A*:逐步贪心 + 超时放弃。
+   * 硬绳(被拴的人不许走到家点 `NPC_CHILD_HOME_RADIUS` 以外)有两处放行,都只对「被拴的成年人」生效、对孩子阶段恒等:
+   *  - 逃跑中不受绳约束:逃跑目标是镇心,家在镇外 12 格以上时,绳会把逃跑路线堵死在绳的边缘;
+   *  - 已在绳外的人,朝家(不更远)的步放行:逃进镇之后他离家 > 12 格,「离家 > 12」的步一律丢弃会把回家的每一步都丢掉。
+   * 孩子阶段从不逃跑、也从不在绳外(出生在床格、步步不出绳),所以对孩子这两条放行都不触发(判据 WS-FND-622 钉住)。
+   */
   function moveToward(a: Agent, tx: number, ty: number, step: number, eps: number): 'ARRIVED' | 'MOVED' | 'STUCK' {
     const dx = tx - a.x, dy = ty - a.y;
     const dist = Math.hypot(dx, dy);
@@ -757,10 +775,15 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
     if (Math.abs(ux) > 1e-6) cands.push([Math.sign(ux), 0]);
     if (Math.abs(uy) > 1e-6) cands.push([0, Math.sign(uy)]);
     cands.push([-uy, ux], [uy, -ux]);
+    const leashed = tethered(a) && (a.stage === 'CHILD' || a.behavior !== 'FLEE');
+    const homeNow = leashed ? Math.hypot(a.x - a.homeX, a.y - a.homeY) : 0;
     for (const [cx, cy] of cands) {
       const nx = a.x + cx * s, ny = a.y + cy * s;
       if (!canEnter(a.x, a.y, nx, ny)) continue;
-      if (a.stage === 'CHILD' && Math.hypot(nx - a.homeX, ny - a.homeY) > NPC_CHILD_HOME_RADIUS) continue;
+      if (leashed) {
+        const homeNext = Math.hypot(nx - a.homeX, ny - a.homeY);
+        if (homeNext > NPC_CHILD_HOME_RADIUS && homeNext > homeNow) continue;
+      }
       a.x = nx;
       a.y = ny;
       a.stuckTicks = 0;
@@ -803,7 +826,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
   }
 
   function pickPatrolTarget(a: Agent, rng: () => number): Target {
-    const radius = a.stage === 'CHILD' ? NPC_CHILD_HOME_RADIUS - 1 : NPC_PATROL_RADIUS;
+    const radius = tethered(a) ? NPC_CHILD_HOME_RADIUS - 1 : NPC_PATROL_RADIUS;
     const ang = rng() * Math.PI * 2;
     const r = Math.sqrt(rng()) * radius;
     const lim = limit();
@@ -830,7 +853,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
    * (目标离 NPC ≤ reach ⇒ 离家 ≤ 离家距离 + reach = 拴绳),不必靠回避环兜底。
    */
   function leashReach(a: Agent): number {
-    const leash = a.stage === 'CHILD' ? NPC_CHILD_HOME_RADIUS - 1 : NPC_WORK_LEASH;
+    const leash = tethered(a) ? NPC_CHILD_HOME_RADIUS - 1 : NPC_WORK_LEASH;
     return Math.max(0, leash - Math.hypot(a.x - a.homeX, a.y - a.homeY));
   }
 
@@ -924,6 +947,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
     a.lastThinkMs = nowMs;
     pruneAvoid(a, nowMs);
     const child = a.stage === 'CHILD';
+    const leashed = tethered(a);
     const exclude = a.avoid.map((e) => e.id);
     let total = 0;
     let edible = false;
@@ -960,7 +984,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
 
     let gatherTarget: Target | null = null;
     if (reach >= NPC_MIN_REACH) {
-      const res = findResource(a, Math.min(child ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach), exclude, nowMs);
+      const res = findResource(a, Math.min(leashed ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach), exclude, nowMs);
       if (res !== null) gatherTarget = { x: res.x, y: res.y, refId: res.resourceId };
     }
 
@@ -971,7 +995,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
     for (const p of playerSnap) {
       const d = Math.hypot(p.x - a.x, p.y - a.y);
       if (d > NPC_SOCIAL_RANGE || d >= nearest) continue;
-      if (child && Math.hypot(p.x - a.homeX, p.y - a.homeY) > NPC_CHILD_HOME_RADIUS) continue;
+      if (leashed && Math.hypot(p.x - a.homeX, p.y - a.homeY) > NPC_CHILD_HOME_RADIUS) continue;
       nearest = d;
       socialTarget = { x: p.x, y: p.y, refId: p.id };
     }
@@ -1238,7 +1262,7 @@ export function createNpcSim(store: LivingWorldStore, port: NpcWorldPort): NpcSi
     const reach = leashReach(a);
     if (reach < NPC_MIN_REACH) return;
     const res = findResource(
-      a, Math.min(a.stage === 'CHILD' ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach), a.avoid.map((e) => e.id), nowMs,
+      a, Math.min(tethered(a) ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach), a.avoid.map((e) => e.id), nowMs,
     );
     if (res === null) return;
     if (!alive(a)) return;
```

设计要点:

1. **口的语义**:可选、缺省恒 `false`、内核对返回值**严格比较 `=== true`**(`1`、`"yes"`、`"true"` 都不算被拴,判据 FND621-7 钉住)。它不涉及物品,没有守恒责任。
2. **把「拴绳」与「孩子专属行为」拆开**:新增内核内部函数 `tethered(a)`,六处拴绳类用处改读它;`think` 里的 `child`(不合成、不狩猎、不判威胁)原样保留。所以被拴的成年人**仍合成、仍狩猎(只打绳内的怪)、仍逃跑**(判据 FND622-2 钉住)。
3. **两处放行是必须的**(kid 的最小方案没有):
   - 朴素版 A(只把 763 行的 `a.stage === 'CHILD'` 换成 `tethered(a)`,其余同上)在补丁树上跑,620 / 621 绿,622 里两条红 [我跑了]:
     - `✗ FND622-4 逃得出去:被拴的成年人血量低于逃跑线、强敌在脚边 ⇒ 仍 FLEE,跑出 12 格进镇(离镇心 ≤ 镇半径) — ★ 逃进了镇子:离镇心最近 18.50 ≤ 镇半径 10(家离镇心 30 格,硬绳不能把路堵在第 12 格)`
     - `✗ FND622-5 回得了家:逃进镇、歇好之后,被拴的成年人又回到家点 12 格以内,且此后不再出来 — 前置:确实跑出去过(离家最远 12.00)`
   - 加上放行后 622 全绿。放行有两条:逃跑(`a.behavior === 'FLEE'`)期间不受绳约束;已在绳外(`homeNow > 12`)时,只丢弃「离家 > 12 **且比现在离家更远**」的步,朝家的步放行。
   - 这两条在基线上是绿的(基线没有硬绳,不会触发),所以它们的牙靠变异证明:K07 / K08(去掉或写反回家放行)与 K05 一类放行变异被 622-5 抓到,见「变异结论」。
4. **对孩子阶段恒等的论证 [读码 + 推断]**:孩子出生在床格、步步不出绳,所以 `homeNow ≤ 12`;此时「`homeNext > 12` 且 `homeNext > homeNow`」等价于旧规则的「`homeNext > 12`」。孩子阶段不逃跑,FLEE 放行也不触发。**残余边界**:如果载入的脑状态把 CHILD 放在绳外(例如床格迁移),新规则会让它走回家,旧规则会把它冻住 —— 方向更合理,但不是逐位恒等;没有构造判据 [没验到]。
5. **头注释订正**:`npc_live.ts` 第 5 行「十一个方法」改为「十一个必选方法,外加一个可选的 `tethered` 拴绳口」;第 51 行「成年的孩子同大人」已与现实不符(成年孩子现在被拴),当轮订正并指向本草案。
6. **常量不动**:`NPC_CHILD_HOME_RADIUS`、`NPC_WORK_LEASH`、`NPC_PATROL_RADIUS` 等判据常量一律不碰,没有删除或放宽任何既有断言。

### 新判据(WS-FND-620 到 624)

先写判据后改产品。判据文件在 `cr5.patch` 里(各自完整、自包含,不 import 别的测试;`test()` 回调全部同步)。

| 判据 | 钉什么 | 基线副本 | 补丁树 |
|---|---|---|---|
| WS-FND-620 | 缺省路径与改前逐位相同:不传口时的 ADULT / CHILD 位置序列哈希与行为链 = 基线实测常量(ADULT `5cae3fd2…`、CHILD `89fd13fa…`) | 绿(**设计如此**:它钉的就是「与基线相同」) | 绿 |
| WS-FND-621 | 口的含义:传了的 id 被拴 12 格、没传的不被拴(巡逻 / 近处采集 / 社交 / 远处摘要采集四条路;口跟着 id 走;只认严格 `true`;几何部分对被拴的成年人与 CHILD 逐位相同) | 红 | 绿 |
| WS-FND-622 | 孩子专属行为不变:被拴的成年人仍合成、仍狩猎(只打绳内的怪)、仍采绳内的资源;逃得出去、回得了家;CHILD 载入 FLEE 脑状态也不出绳 | 红(FND622-2) | 绿 |
| WS-FND-623 | 真接线:`createNpcLive` 里孩子内核把成年孩子拴在床格 12 格内,同一个 live 里的原居民照常走远 | 红(FND623-2) | 绿 |
| WS-FND-624 | 预置食物、无采集口的整寿命夹具:原居民位置哈希 = 基线常量(种子 624 / 6240);成年孩子真被拴(基线上超 12 格 4839 / 4609 拍) | 红(FND624-3) | 绿 |

**620 在基线上绿是设计**:它是不变性钉,牙靠变异证明(K09 把 `moveToward` 改成谁都被拴,首条红行就是 `FND620-3 缺省路径与改前逐位相同…`)。五个判据在基线副本与补丁树上的汇总行(原文)见下表,逐条红行原文见附录 B:

| 目录 | 套件 | 退出码 | 汇总 |
|---|---|---|---|
| 基线副本 | 620-child-tether-default | exit=0 | [WS-FND-620-child-tether-default] 4/4 通过 |
| 基线副本 | 621-child-tether-port | exit=1 | [WS-FND-621-child-tether-port] 1/8 通过 |
| 基线副本 | 622-child-tether-behaviors | exit=1 | [WS-FND-622-child-tether-behaviors] 6/7 通过 |
| 基线副本 | 623-child-tether-live | exit=1 | [WS-FND-623-child-tether-live] 2/3 通过 |
| 基线副本 | 624-child-tether-resident-invariance | exit=1 | [WS-FND-624-child-tether-resident-invariance] 3/4 通过 |
| 补丁树 | 620-child-tether-default | exit=0 | [WS-FND-620-child-tether-default] 4/4 通过 |
| 补丁树 | 621-child-tether-port | exit=0 | [WS-FND-621-child-tether-port] 8/8 通过 |
| 补丁树 | 622-child-tether-behaviors | exit=0 | [WS-FND-622-child-tether-behaviors] 7/7 通过 |
| 补丁树 | 623-child-tether-live | exit=0 | [WS-FND-623-child-tether-live] 3/3 通过 |
| 补丁树 | 624-child-tether-resident-invariance | exit=0 | [WS-FND-624-child-tether-resident-invariance] 4/4 通过 |

### 变异结论

变异脚本 `cr5_mutate.py`(27 个变异:K = 改坏补丁 20 个、E = 应当等价 3 个、T = 改坏夹具 4 个;每个锚点在副本里恰好命中 1 次,跑完核对源文件哈希还原一致,持 `/tmp/heavy.lock` 逐套件运行),第一轮 1068 s,第二轮追击 28 s:

- **K 19/20 抓到**。第一轮 18/20,存活 K06、K10。
- **K10(`moveToward` 硬绳整个关掉)**:第一轮存活只因变异套件清单没带 209。第二轮把 209 加进来,**既有套件 `WS-FND-209` 抓到**:`✗ [WS-FND-209] FND209-27 孩子活动半径的最后一道防线:追着玩家跑时,移动层也不许把孩子带出家门 12 格 — ★ 追到活动半径就停:离家最远 16.90 ≤ 12`。不是判据缺牙。
- **K06(FLEE 放行对 CHILD 也生效)**:209 / 586 / 621 / 622 全不红,20 行等价性转储(5 种入口 × CHILD / ADULT × 口传 `true` / 不传)与未变异逐行相同(转储不同行数 = 0)。读法 [推断]:CHILD 的逃跑分恒为 0(`child` 时威胁恒 `false`),载入时脑状态哪怕是 FLEE,第一次 `think` 就会改掉,所以走到 `moveToward` 时 CHILD 的 `a.behavior` 不会是 FLEE。**结论:K06 在这 5 种入口里对 CHILD 等价(不可达),没有形式化证明**;FND622-7 钉住最接近的入口(载入 FLEE 脑状态的 CHILD 不出绳)。`a.stage === 'CHILD' ||` 这一半是防御性写法,删掉也读不到差别,留着是为了让「对 CHILD 恒等」不依赖 `think` 的调度细节。
- **E 3/3 经转储证等价**(非等价 = 无),**T 4/4 被前置断言抓到**(漏 = 无)。

第一轮变异表:

| 编号 | 类别 | 说明 | 结果 | 红的套件(红行数) |
|---|---|---|---|---|
| K01 | K | tethered():去掉 CHILD 并集(孩子阶段只靠端口) | 抓 | 620(2), 621(1), 622(3) |
| K02 | K | tethered():口宽松成真值(!!),1 / "yes" 也算被拴 | 抓 | 621(1) |
| K03 | K | tethered():缺省(undefined)变成被拴(!== false) | 抓 | 620(2), 621(3), 622(1), 623(1), 624(2) |
| K04 | K | tethered():问口时传错参数(传阶段而不是 npcId) | 抓 | 621(6), 623(1), 624(1) |
| K05 | K | moveToward:去掉 FLEE 豁免(朴素 A) | 抓 | 622(2) |
| K06 | K | moveToward:FLEE 豁免对 CHILD 也生效 | 存活 | - |
| K07 | K | moveToward:去掉回家放行(绳外的步一律丢) | 抓 | 622(1) |
| K08 | K | moveToward:回家放行写反(只放行更远的步) | 抓 | 622(1) |
| K09 | K | moveToward:不看 tethered(a),谁都被拴 | 抓 | 620(1), 621(5), 622(1), 623(1), 624(2) |
| K10 | K | moveToward:硬绳整个关掉 | 存活 | - |
| K11 | K | 巡逻半径:只拴 CHILD | 抓 | 621(1) |
| K12 | K | 绳长 leashReach:只拴 CHILD | 抓 | 621(3), 622(1) |
| K13 | K | 社交目标限家点:只拴 CHILD | 抓 | 621(2) |
| K14 | K | 行为集合被拴绳口带走:child = tethered(a) | 抓 | 622(3) |
| K15 | K | 不合成改按 leashed(被拴的成年人不再合成) | 抓 | 622(1) |
| K16 | K | 不狩猎改按 leashed(被拴的成年人不再狩猎) | 抓 | 622(1) |
| K17 | K | 不逃跑改按 leashed(被拴的成年人不再逃跑) | 抓 | 622(2) |
| K18 | K | npc_live:孩子内核不传 tethered | 抓 | 623(1), 624(1) |
| K19 | K | npc_live:原居民内核也传 tethered(恒 true) | 抓 | 623(1), 624(2) |
| K20 | K | npc_live:portOf 的端口对象不带 tethered | 抓 | 623(1), 624(1) |
| E01 | E | 963 采集查询半径:被拴时不再夹 12(冗余夹取,reach ≤ 11) | 等价:转储逐行相同 | - |
| E02 | E | 1241 摘要采集半径:被拴时不再夹 12(冗余夹取,reach ≤ 11) | 等价:转储逐行相同 | - |
| E03 | E | npc_live:孩子内核的口改成「非名册 id 就抛错、否则 true」(证明口在孩子内核里是恒真式) | 等价:转储逐行相同 | - |
| T01 | T | 夹具:622 逃跑夹具的血量 0.39 → 0.9(不再低于逃跑线) | 抓 | 622(3) |
| T02 | T | 夹具:620 的 ADULT 位置哈希常量改一个字符 | 抓 | 620(1) |
| T03 | T | 夹具:624 只跑 2 个游戏日(孩子来不及成年) | 抓 | 624(3) |
| T04 | T | 夹具:623 只跑 9 拍(谁都走不远) | 抓 | 623(1) |

第二轮追击(`cr5_mutate2.py`,追击第一轮存活的 K06 / K10):

| 编号 | 类别 | 说明 | 结果 | 红的套件(红行数) |
|---|---|---|---|---|
| K06 | moveToward:FLEE 豁免对 CHILD 也生效 | 套件抓到: 无 | 转储不同行数: 0 | \| |
| K10 | moveToward:硬绳整个关掉 | 套件抓到: 209(1) | 转储不同行数: 0 | ✗ [WS-FND-209] FND209-27 孩子活动半径的最后一道防线:追着玩家跑时,移动层也不许把孩子带出家门 12 格 — ★ 追到活动半径就停:离家最远 16.90 ≤ 12 \| |

### 风险与回滚

风险:

1. **逃跑放行的窗口**:被拴的成年人逃跑期间可以离家任意远,逃跑结束后靠「朝家的步放行」走回。`leashReach` 在绳外会得到 0,所以回家途中不会再挑采集目标(读码);回得了家由 FND622-5 钉住,但只有一个夹具(家离镇 30 格)。
2. **有采集口世界的原居民轨迹变了**:孩子与大人共用预订表,成年孩子的采集圈缩小后,原居民可抢到的格子变了。已知影响面;任何拿旧种子比位置哈希的外部脚本在有采集口的世界里都会失配。
3. **经济读数变**:成年孩子采集件数下降约九成、原居民上升约两成;孩子退隐时的库存与继承读数会下降,kid 的「第 3 项」(库存上漂)读数的基准随之变,需要落地者重量。
4. **接口**:`NpcWorldPort` 多一个可选方法;原居民内核的端口对象上多一个值为 `undefined` 的自有属性 `tethered`(`portOf` 返回对象字面量里写了 `tethered,`)。24 个构造自己端口的套件不受影响(可选方法,`tsc` 257 = 基线 257),但任何对端口对象做深比较的外部代码会看见新键。需要 `npc_sim.ts` 的所有者(C 车道)同意。
5. **性能**:`moveToward` 每步多一次 `tethered(a)`(一次闭包调用 + 一次 `Set.has`),`think` 与 `summarize` 各一次;没有单独测 [没验到],推断可忽略(31 天探针每次耗时与基线同量级,但那是粗读)。
6. **没有真浏览器与真 `play.ts` 验证** [没验到]。

回滚:回退 `npc_sim.ts` 与 `npc_live.ts` 两个文件的改动即可,没有存档格式、没有新依赖、没有 `shared/**` 改动。**判据 621 到 624 要同时撤掉**(它们在基线上本来就红,回退补丁后会变红);620 与 624 的哈希常量取自基线实测,回退后 620 仍绿。头注释订正随补丁一起回退。

### 落地清单(给接手的人)

1. 应用 `cr5.patch` 里的两个源码文件改动;五个判据文件一并放进 `tests/`。
2. 跑回归清单(附录 C)与 `WS-FND-244`,`tsc` 总数应为 257。
3. 同轮回写(本草案不改):`GAME-VISION.md` §2.2 的 G 表(「成年孩子走出家点」这一条的消除与「有采集口世界原居民轨迹变」这一条的新增)与 §3 里程碑;`COVERAGE-MATRIX.md` 增 620 到 624 五行;`MODULES.md` 不变。
4. 提交前按 `AGENTS.md` §1 的收工清单走:判据要有牙(本草案已给前后对比与变异)、贴真实输出。

### 待裁决

1. **A 还是 C**:A 逐人可答,C 少一个端口方法。当前唯一调用方整内核一刀切;倾向 C,除非预期按人区分。
2. **逃跑放行规则是否接受**:被拴的成年人逃跑时不受绳约束、绳外朝家的步放行。不接受则必须给出别的办法解决两个死锁(否则被拴的成年人遇强敌会被堵在第 12 格)。倾向接受。
3. **是否接受有采集口世界里原居民轨迹分叉**:这是共用预订表的必然后果;不接受就得让孩子内核用独立的预订表,那是更大的改动。倾向接受。

## 附录 A:31 天探针原文(基线 vs 补丁树)

`base_*` / `basef_*` 为基线,`patch_*` / `patchf_*` 为补丁树;`_nh0` 是有采集口支,`f` 是预置食物 + 无采集口的严格对照支。

```text
### 基线 有采集口 种子 600(base_s600_nh0.log)
出生 beat=961 墙钟=T0+120s 孩子=npc_kid_48f715dcd317
退隐后库存={"npc_w_c":1101,"npc_w_a":1261,"npc_w_e":985,"npc_w_b":1319,"npc_w_d":1195,"npc_w_p":0,"npc_kid_31854d2dbf0f":892,"npc_kid_985f06f2d77a":979,"npc_kid_5b5929673a5a":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.77 均值=5.92 p50<=6.25 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=23.47 均值=8.13 p50<=8 p90<=15.25 p99<=21.25 超12格的拍=153116(21.57%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.53 均值=6.69 p50<=6.25 p90<=14.25 p99<=20.75 超12格的拍=303725(17.58%)
采集归属(就近): [["npc_w_d",3077],["npc_w_c",2872],["npc_w_b",2517],["npc_w_e",2539],["npc_w_a",2454],["npc_kid_48f715dcd317",2637],["npc_kid_31854d2dbf0f",2297],["npc_kid_985f06f2d77a",1653]] 世界总采=20046
采集归属(按阶段,就近): {"RESIDENT":13459,"CHILD":142,"ADULT":6445} NOHARVEST=0
居民位置序列哈希 sha256=f97f3313526d4c3e5014ed84bcda2f20798b9c4709a51d6cae60b1ce442f1d36
孩子位置序列哈希 sha256=e04955ef2029676e04e05293030b6150d3217c41aebf6573928ae676556b54ff
### 基线 有采集口 种子 601(base_s601_nh0.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":1015,"npc_w_a":1287,"npc_w_e":868,"npc_w_b":1146,"npc_w_d":905,"npc_w_p":0,"npc_kid_c108f7997e0e":758,"npc_kid_8d87eba930e1":889,"npc_kid_b36659143638":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.83 均值=6.06 p50<=6.25 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=23.43 均值=7.99 p50<=7.75 p90<=15 p99<=20.75 超12格的拍=144203(20.31%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.55 均值=6.71 p50<=6.5 p90<=14 p99<=20.75 超12格的拍=291373(16.86%)
采集归属(就近): [["npc_w_d",2344],["npc_w_c",2618],["npc_w_b",2105],["npc_w_e",2202],["npc_w_a",2449],["npc_kid_4439314882b2",2467],["npc_kid_c108f7997e0e",1974],["npc_kid_8d87eba930e1",1447]] 世界总采=17606
采集归属(按阶段,就近): {"RESIDENT":11718,"CHILD":155,"ADULT":5733} NOHARVEST=0
居民位置序列哈希 sha256=4ee5e9cb280a11a3740f4b6340adc0c8f0fb434b560de26700398a8489b8324a
孩子位置序列哈希 sha256=6b1616d6ea69152413e61e6636a770c48e2c8f9d88991ca08d80fbfe2d9f1940
### 基线 有采集口 种子 602(base_s602_nh0.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":1040,"npc_w_a":1253,"npc_w_e":832,"npc_w_b":1217,"npc_w_d":1116,"npc_w_p":0,"npc_kid_c108f7997e0e":847,"npc_kid_8d87eba930e1":931,"npc_kid_b36659143638":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.85 均值=5.85 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=23.54 均值=8.06 p50<=7.75 p90<=15.5 p99<=21 超12格的拍=148525(20.92%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.54 均值=6.74 p50<=6.5 p90<=14.5 p99<=21 超12格的拍=307512(17.80%)
采集归属(就近): [["npc_w_d",2818],["npc_w_b",2339],["npc_w_c",2778],["npc_w_e",2173],["npc_w_a",2544],["npc_kid_4439314882b2",2374],["npc_kid_c108f7997e0e",2220],["npc_kid_8d87eba930e1",1632]] 世界总采=18878
采集归属(按阶段,就近): {"RESIDENT":12652,"CHILD":135,"ADULT":6091} NOHARVEST=0
居民位置序列哈希 sha256=febe6a56c9f196bea4f94751f3811ca23a27e16f65c0b2e90c36273caff51bc4
孩子位置序列哈希 sha256=1158604d018c78193682e77b39e06cf48631cd54cbdda600e1f965b88e728cd7
### 补丁树 有采集口 种子 600(patch_s600_nh0.log)
出生 beat=961 墙钟=T0+120s 孩子=npc_kid_48f715dcd317
退隐后库存={"npc_w_c":1274,"npc_w_a":1256,"npc_w_e":1211,"npc_w_b":1173,"npc_w_d":1379,"npc_w_p":0,"npc_kid_31854d2dbf0f":62,"npc_kid_985f06f2d77a":82,"npc_kid_5b5929673a5a":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.85 均值=5.90 p50<=6.25 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=10.88 均值=5.78 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.49 均值=6.76 p50<=6.25 p90<=15.25 p99<=21 超12格的拍=332590(19.25%)
采集归属(就近): [["npc_w_d",3532],["npc_w_c",3298],["npc_w_b",2942],["npc_w_e",3125],["npc_w_a",3270],["npc_kid_48f715dcd317",218],["npc_kid_31854d2dbf0f",248],["npc_kid_985f06f2d77a",220]] 世界总采=16853
采集归属(按阶段,就近): {"RESIDENT":16167,"CHILD":138,"ADULT":548} NOHARVEST=0
居民位置序列哈希 sha256=bee13f141a8701239f4cf91fbcbeb40d03f114322b8519e5b390b3246c9bc981
孩子位置序列哈希 sha256=fbf94bf3c6a6c104048ea593ce35e8b4951ae1709cc6714542c3e47ac8022bb6
### 补丁树 有采集口 种子 601(patch_s601_nh0.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":1165,"npc_w_a":1254,"npc_w_e":1051,"npc_w_b":980,"npc_w_d":1093,"npc_w_p":0,"npc_kid_c108f7997e0e":63,"npc_kid_8d87eba930e1":78,"npc_kid_b36659143638":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.83 均值=5.98 p50<=6.25 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=10.84 均值=5.81 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.54 均值=6.76 p50<=6.25 p90<=14.75 p99<=21 超12格的拍=313388(18.14%)
采集归属(就近): [["npc_w_d",2811],["npc_w_c",2967],["npc_w_b",2455],["npc_w_e",2665],["npc_w_a",3132],["npc_kid_4439314882b2",287],["npc_kid_c108f7997e0e",239],["npc_kid_8d87eba930e1",194]] 世界总采=14750
采集归属(按阶段,就近): {"RESIDENT":14030,"CHILD":154,"ADULT":566} NOHARVEST=0
居民位置序列哈希 sha256=8be98b9c984a55e1df648094d4ceaf47a94a63efbdc68654de41f3d12f4d5c82
孩子位置序列哈希 sha256=f5aad55515eecf71edd4ad8bb7e14cbc3e97ef25d6935afe9fc90f318e310ead
### 补丁树 有采集口 种子 602(patch_s602_nh0.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":1054,"npc_w_a":1166,"npc_w_e":1119,"npc_w_b":1071,"npc_w_d":1308,"npc_w_p":0,"npc_kid_c108f7997e0e":61,"npc_kid_8d87eba930e1":80,"npc_kid_b36659143638":0} 遗产池 estate=0
阶段=CHILD 样本拍=86401 最大离床格=10.85 均值=5.91 p50<=6.25 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=709922 最大离床格=10.88 均值=5.77 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=23.56 均值=6.81 p50<=6.25 p90<=15 p99<=21 超12格的拍=328813(19.03%)
采集归属(就近): [["npc_w_d",3325],["npc_w_b",2651],["npc_w_c",2777],["npc_w_e",2923],["npc_w_a",3074],["npc_kid_4439314882b2",299],["npc_kid_c108f7997e0e",241],["npc_kid_8d87eba930e1",203]] 世界总采=15493
采集归属(按阶段,就近): {"RESIDENT":14750,"CHILD":135,"ADULT":608} NOHARVEST=0
居民位置序列哈希 sha256=5a72378f9c87a61f78256a9eedf6322b3a160e9ea91e4730a467f673ba1f43de
孩子位置序列哈希 sha256=1e70cb8388072d388c79eb3307e976a6d702b2f3da84a6936b4e0ce3032027b0
### 基线 严格对照 种子 600(basef_s600.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":734,"npc_w_a":734,"npc_w_e":736,"npc_w_b":735,"npc_w_d":736,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.80 均值=5.72 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=13.85 均值=6.72 p50<=7 p90<=11.75 p99<=13.5 超12格的拍=40187(7.76%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.87 均值=5.88 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=119640(6.92%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=864f887c94d88e7254305704583757bcbe1954188c60cc678d283a0511a6f8a0
孩子位置序列哈希 sha256=9dc283add621e5acd2b10bd704f26f29c8b27919ad1cf6daa867821b09021496
### 基线 严格对照 种子 601(basef_s601.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":733,"npc_w_a":734,"npc_w_e":736,"npc_w_b":735,"npc_w_d":735,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.76 均值=5.63 p50<=5.75 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=13.83 均值=6.73 p50<=7 p90<=11.75 p99<=13.5 超12格的拍=40201(7.76%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.87 均值=5.89 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=117140(6.78%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=221e3f31df82d06e8648514c0d25827cac90c103d026d336c94c7fbc6cf7ef50
孩子位置序列哈希 sha256=68860bf4b85d49364a61edaa2a2492356712bbae34f9691a4729c3d56c4007e6
### 基线 严格对照 种子 602(basef_s602.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":733,"npc_w_a":734,"npc_w_e":736,"npc_w_b":736,"npc_w_d":736,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.77 均值=5.56 p50<=5.75 p90<=9.25 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=13.90 均值=6.72 p50<=7 p90<=11.75 p99<=13.5 超12格的拍=39763(7.68%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.86 均值=5.91 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=120283(6.96%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=6c743f86c6e07f8a47b9af76999191a48d501babe044fadc1e6453a0075a81e4
孩子位置序列哈希 sha256=c505613b4fced9174ad6c2cc7a9c4ebddc16ccd3077daee825e02d86502b3dd4
### 补丁树 严格对照 种子 600(patchf_s600.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":734,"npc_w_a":734,"npc_w_e":736,"npc_w_b":735,"npc_w_d":736,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.80 均值=5.72 p50<=6 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=10.85 均值=5.37 p50<=5.5 p90<=9.25 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.87 均值=5.88 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=119640(6.92%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=864f887c94d88e7254305704583757bcbe1954188c60cc678d283a0511a6f8a0
孩子位置序列哈希 sha256=8188894a85a75ed9d167952dce34a4dc6aa0351d3f8edc4f277df0e279cbe82b
### 补丁树 严格对照 种子 601(patchf_s601.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":733,"npc_w_a":734,"npc_w_e":736,"npc_w_b":735,"npc_w_d":735,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.76 均值=5.63 p50<=5.75 p90<=9.5 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=10.88 均值=5.37 p50<=5.75 p90<=9.25 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.87 均值=5.89 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=117140(6.78%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=221e3f31df82d06e8648514c0d25827cac90c103d026d336c94c7fbc6cf7ef50
孩子位置序列哈希 sha256=b33023d83319978728ae721c764e1335eaac98b80fb9453b93e32fa0e1b5da59
### 补丁树 严格对照 种子 602(patchf_s602.log)
出生 beat=481 墙钟=T0+60s 孩子=npc_kid_4439314882b2
退隐后库存={"npc_w_c":733,"npc_w_a":734,"npc_w_e":736,"npc_w_b":736,"npc_w_d":736,"npc_w_p":2268,"npc_kid_c108f7997e0e":0} 遗产池 estate=0
阶段=CHILD 样本拍=57600 最大离床格=10.77 均值=5.56 p50<=5.75 p90<=9.25 p99<=10.5 超12格的拍=0(0.00%)
阶段=ADULT 样本拍=517921 最大离床格=10.84 均值=5.41 p50<=5.75 p90<=9.25 p99<=10.5 超12格的拍=0(0.00%)
阶段=RESIDENT 样本拍=1728006 最大离床格=13.86 均值=5.91 p50<=6.25 p90<=11.5 p99<=13.5 超12格的拍=120283(6.96%)
采集归属(就近): [] 世界总采=0
采集归属(按阶段,就近): {} NOHARVEST=1
居民位置序列哈希 sha256=6c743f86c6e07f8a47b9af76999191a48d501babe044fadc1e6453a0075a81e4
孩子位置序列哈希 sha256=2a8701fc02a18e051c22a995d0fc24b4b0f8a09cab1454fd41bc8131b8116b88
```

## 附录 B:判据红绿原文

每行 `##` 为 `目录 | 套件 | 退出码 | 汇总`,`/tmp/cr5_red` 是基线副本,`/root/review/wt/cr5` 是补丁树;`✗` 行为红行原文(截断到 260 字符)。

```text
## /tmp/cr5_red | 620-child-tether-default | exit=0 | [WS-FND-620-child-tether-default] 4/4 通过
## /tmp/cr5_red | 621-child-tether-port | exit=1 | [WS-FND-621-child-tether-port] 1/8 通过
  ✗ [WS-FND-621-child-tether-port] FND621-2 巡逻:口只答 A ⇒ A 离家 ≤ 12、B 照旧走出 12 格;口换给 B ⇒ 结果对调(口跟着 id 走) — ★ A 被拴:离家最远 25.94 ≤ 12
  ✗ [WS-FND-621-child-tether-port] FND621-3 近处采集:A 只采家外 4.5 格的(11.5 格的比绳长 11 远),B 三个都采;口换给 B ⇒ 对调 — ★ A 被拴:只采到 a4 [0]:期望 "a4" / 实际 "a11"
  ✗ [WS-FND-621-child-tether-port] FND621-4 社交:玩家在离家 20 格处 ⇒ 被拴的 A 不去搭话(行为序列里没有 SOCIAL),没传的 B 去了 — ★ A 被拴:没有 SOCIAL(CRAFT>SOCIAL>PATROL>SOCIAL>PATROL>EAT>PATROL>SOCIAL>REST>PATROL)
  ✗ [WS-FND-621-child-tether-port] FND621-5 远处摘要采集:无玩家 ⇒ 远处模式;A 只采 4.5 格的,B 三个都采 — ★ A 被拴:只采到 a4 [0]:期望 "a4" / 实际 "a11"
  ✗ [WS-FND-621-child-tether-port] FND621-6 口确实被问过,且只问内核里居民自己的 id — 端口的 tethered 被调用过
  ✗ [WS-FND-621-child-tether-port] FND621-7 口只认严格的 true:1 / "yes" / "true" / null / undefined / 0 都不算被拴,与不传口的位置 + 行为链逐位相同;对照 true 则不同 — 对照:口返回 true 时轨迹确实不同(夹具对口敏感)
  ✗ [WS-FND-621-child-tether-port] FND621-8 拴绳的几何部分对被拴的成年人与 CHILD 完全相同(巡逻半径 / 绳长 / 采集半径 / 社交限制 / 远处摘要):同夹具位置 + 行为链逐位相同 — ★ 玩家在远处(近处模式):被拴的成年人 ≡ CHILD(位置 + 行为链) 期望 "6d1e3bad84f50b54baafb2f16e1d5c5c353893cd217b3903fd3fe928804ec0c6" / 实际 "4eb05d2f0a2c6b7f9b52e033
## /tmp/cr5_red | 622-child-tether-behaviors | exit=1 | [WS-FND-622-child-tether-behaviors] 6/7 通过
  ✗ [WS-FND-622-child-tether-behaviors] FND622-2 被拴的成年人仍合成、仍狩猎(只打绳内的怪)、仍采绳内的资源:拴绳不收行为集合 — ★ 家外 18 格的怪在绳外,不打
## /tmp/cr5_red | 623-child-tether-live | exit=1 | [WS-FND-623-child-tether-live] 2/3 通过
  ✗ [WS-FND-623-child-tether-live] FND623-2 成年的孩子被孩子内核拴在床格 12 格内,而且确实在走 — ★ 成年的孩子离床格最远 33.39 ≤ 12
## /tmp/cr5_red | 624-child-tether-resident-invariance | exit=1 | [WS-FND-624-child-tether-resident-invariance] 3/4 通过
  ✗ [WS-FND-624-child-tether-resident-invariance] FND624-3 ★ 成年的孩子也被拴在床格 12 格内(CHILD 阶段改前就成立,成年阶段改前不成立) — ★ 种子 624:成年孩子超 12 格的拍数(样本 56162 拍,最远 13.73) 期望 0 / 实际 4839
## /root/review/wt/cr5 | 620-child-tether-default | exit=0 | [WS-FND-620-child-tether-default] 4/4 通过
## /root/review/wt/cr5 | 621-child-tether-port | exit=0 | [WS-FND-621-child-tether-port] 8/8 通过
## /root/review/wt/cr5 | 622-child-tether-behaviors | exit=0 | [WS-FND-622-child-tether-behaviors] 7/7 通过
## /root/review/wt/cr5 | 623-child-tether-live | exit=0 | [WS-FND-623-child-tether-live] 3/3 通过
## /root/review/wt/cr5 | 624-child-tether-resident-invariance | exit=0 | [WS-FND-624-child-tether-resident-invariance] 4/4 通过
```

## 附录 C:牵动面回归清单(补丁树)

每行 `套件 | 退出码 | 红行数 | 耗时 | 汇总`,30 个套件全部 exit=0、红 0。

```text
WS-FND-209-npc-sim | exit=0 | red=0 | 5s | [WS-FND-209] 32/32 通过
WS-FND-221-npc-live | exit=0 | red=0 | 1s | [WS-FND-221] 13/13 通过
WS-FND-232-resident-harvest | exit=0 | red=0 | 9s | [WS-FND-232] 27/27 通过
WS-FND-240-resident-hunt | exit=0 | red=0 | 2s | [WS-FND-240] 16/16 通过
WS-FND-241-resident-craft-eat | exit=0 | red=0 | 9s | [WS-FND-241] 8/8 通过
WS-FND-244-module-boundaries | exit=0 | red=0 | 1s | [WS-FND-244] 9/9 通过
WS-FND-251-npc-talk-hold | exit=0 | red=0 | 9s | [WS-FND-251] 14/14 通过
WS-FND-255-resident-persist | exit=0 | red=0 | 17s | [WS-FND-255 居民存档] 27/27 通过
WS-FND-263-bounty-port-contract | exit=0 | red=0 | 0s | [WS-FND-263] 7/7 通过
WS-FND-264-bounty-proposer | exit=0 | red=0 | 1s | [WS-FND-264] 22/22 通过
WS-FND-277-bounty-sqlite | exit=0 | red=0 | 13s | [WS-FND-277] 15/15 通过
WS-FND-502-npc-shutdown-flush | exit=0 | red=0 | 11s | [WS-FND-502] 6/6 通过
WS-FND-506-breed-driver | exit=0 | red=0 | 1s | [WS-FND-506-breed-driver] 15/15 通过
WS-FND-507-npc-live-breed-wiring | exit=0 | red=0 | 1s | [WS-FND-507-npc-live-breed-wiring] 8/8 通过
WS-FND-508-breed-assemble | exit=0 | red=0 | 9s | [WS-FND-508-breed-assemble] 9/9 通过
WS-FND-509-breed-retire-ledger | exit=0 | red=0 | 1s | [WS-FND-509-breed-retire-ledger] 9/9 通过
WS-FND-580-retire-kernel-contract | exit=0 | red=0 | 0s | [WS-FND-580-retire-kernel-contract] 6/6 通过
WS-FND-582-life-state-backfill | exit=0 | red=0 | 1s | [WS-FND-582-life-state-backfill] 5/5 通过
WS-FND-584-heir-pool-cap | exit=0 | red=0 | 28s | [WS-FND-584-heir-pool-cap] 3/3 通过
WS-FND-585-life-determinism-replay | exit=0 | red=0 | 91s | [WS-FND-585-life-determinism-replay] 3/3 通过
WS-FND-586-kid-walk-live | exit=0 | red=0 | 1s | [WS-FND-586-kid-walk-live] 5/5 通过
WS-FND-587-kid-walk-roster | exit=0 | red=0 | 1s | [WS-FND-587-kid-walk-roster] 12/12 通过
WS-FND-588-kid-walk-invariance | exit=0 | red=0 | 2s | [WS-FND-588-kid-walk-invariance] 4/4 通过
WS-FND-589-kid-walk-breed-invariance | exit=0 | red=0 | 35s | [WS-FND-589-kid-walk-breed-invariance] 3/3 通过
WS-FND-600-kid-spot-ghost | exit=0 | red=0 | 5s | [WS-FND-600-kid-spot-ghost] 5/5 通过
WS-FND-620-child-tether-default | exit=0 | red=0 | 2s | [WS-FND-620-child-tether-default] 4/4 通过
WS-FND-621-child-tether-port | exit=0 | red=0 | 2s | [WS-FND-621-child-tether-port] 8/8 通过
WS-FND-622-child-tether-behaviors | exit=0 | red=0 | 1s | [WS-FND-622-child-tether-behaviors] 7/7 通过
WS-FND-623-child-tether-live | exit=0 | red=0 | 1s | [WS-FND-623-child-tether-live] 3/3 通过
WS-FND-624-child-tether-resident-invariance | exit=0 | red=0 | 15s | [WS-FND-624-child-tether-resident-invariance] 4/4 通过
```
