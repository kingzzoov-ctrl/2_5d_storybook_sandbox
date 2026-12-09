# CR 草案:悬赏接取 / 交付的「最近者」判据(孩子成为新的遮挡源)

> 本文件是 `docs/CHANGE_REQUESTS.md` 的待登记提案,编号 `CR-BOUNTY-REACH-1` 由 Lead 登记时补正式编号。起草车道 `cr4`,基底 `6fbba7a`。补丁只是预览、**不合入**;本文件是本车道唯一建议合入的文件。读数标注:`[我跑了]` 实测、`[读码]` 读源码、`[推断]` 推理。体例照 [HARNESS-ASYNC-CR-DRAFT.md](HARNESS-ASYNC-CR-DRAFT.md);背景见 [GAME-VISION.md](GAME-VISION.md),模块归属见 [MODULES.md](MODULES.md)。

## [CR-BOUNTY-REACH-1] 2026-12-09 cr4

### 摘要

- **现状** [读码]:悬赏的接取(`ACCEPT`)与交付(`TURN_IN`)先过 `issuerOutOfReach`:取玩家权威坐标 `NPC_TALK_RADIUS`(2.5 格,含边界)内**最近**的居民,要求它恰好是发布者,否则回机器码 `BOUNTY_TOO_FAR`。繁衍出的孩子进了居民内核的位置表之后,会成为新的「最近者」,把半径内的发布者挡在外面。
- **量** [我跑了]:同一夹具三个种子,孩子挡约 2%、大人挡约 3%(见「原因」表);孩子挡里约 97% 去掉孩子就能通过。这是夹具读数,不是线上拒绝率(局限见「原因」第 4 点)。
- **建议** [推断]:方案 B——判「发布者本人在 2.5 格内」,与客户端板面 `issuerHintOf` 早就在用的口径一致。代价:同提交改写 `WS-FND-266` 两处、`WS-FND-272` 一处钉着旧语义的断言;**大人互挡也一并消掉,超出「孩子」的范围**;与 `NPC_TALK` 的「最近者」口径知情分叉。
- **退路** [推断]:方案 A-id(动作层按 `npc_kid_` 前缀把孩子剔掉再取最近者),不翻 266 / 272,只救孩子、不救大人。
- **归属**:`bounty_board.ts` 在 `AGENTS.md` §4 车道表里无主,需协调者指定批准人(见「文件与符号」与「需要裁决」)。

### 文件与符号

| 文件 | 符号 / 位置 | 本 CR 的动作 | 谁批 |
| :--- | :--- | :--- | :--- |
| `server/src/net/actions/bounty_board.ts` | `issuerOutOfReach`(基线 151–163 行,188 行调用;补丁后 155–172 行,196 行调用)、头注释判序第 8 步与第二段、函数块注释 | 判据改为发布者本人在 `NPC_TALK_RADIUS` 内 | `AGENTS.md` §4 车道表没有列它(D 车道列的是 `server/src/quests/**` 与 `client/src/ui/**`),`MODULES.md` 把 `net/actions/` 算 `net` 模块:**表里无主,由协调者指定**。kid 车道把它写成「D 车道的文件」是错归属——`server/src/quests/bounty_board.ts` 是板端口,与这个同名文件不是一个 |
| `tests/WS-FND-266-bounty-action.test.ts` | `FND266-5`、`FND266-13` 里的 crowd 段 | 同提交改写:「更近的是别人 ⇒ 拒」改成「发布者本人在半径内 ⇒ 放行、在半径外 ⇒ 拒」 | 既有套件,与 `bounty_board.ts` 同批 |
| `tests/WS-FND-272-bounty-issuer.test.ts` | `FND272-4` 末尾一条源码正则(钉 `host.npcNearestWire(at.x, at.y, NPC_TALK_RADIUS)` 字面) | 同提交改写成新判距形态 | 同上 |
| `server/src/npc/npc_live.ts`、`server/src/sim/world_sim.ts`(`NpcLiveHook`)、`server/src/net/room.ts`(`WorldSaveHost`) | 仅方案 A-stage 需要:各加一个「阶段读口」并逐层转手 | **本 CR 不建议** | `npc/**` 与 `world_sim.ts` 的刷怪 / 群系部分归 C 车道 |
| 不改 | `client/**`(板面 `issuerHintOf` 本来就判发布者本人)、`shared/**`、`server/src/quests/**`、`server/src/net/actions/npc_talk.ts`(搭话仍取最近者)、`NPC_TALK_RADIUS` 与全部判据常量 | — | — |

### 原因

**1 判距现状** [读码]。接取 / 交付的判序第 8 步是距离:取权威坐标,`host.npcNearestWire(权威坐标, NPC_TALK_RADIUS)` 取半径内最近的居民,`hit === null || hit.id !== issuerId` 即拒。基线头注释给的理由是堵「站在 A 身边替 B 的单交付」。`wirePositions()` 与 `nearestWire()` 读的是同一张线上位置表(内核口径 − 0.5,再落到下行编码的格),所以表里有谁,谁就可能是「最近者」。

**2 孩子是新的遮挡源** [读码]。孩子会走动之后(`WS-FND-586`),他出现在这张位置表里;紧贴玩家时他就是最近者,发布者哪怕只在 1.8 格也被拒(`FND610-1` 的夹具,基线副本上的红行见下)。大人互挡原来就有,孩子只是多了一类障碍。

**3 孩子是遮挡者、不是发布者** [读码]。悬赏提案只从 `store.listNpcs(roomId, 'ADULT')` 里挑发布者(`quests/bounty_proposer.ts`),按我读到的接线,悬赏泵读的是 `live.livingStore()`,它只列原居民;所以 `CHILD` 阶段的孩子当不了发布者。(`npc_live.ts` 里另有一句「孩子当悬赏发布者未裁」,本 CR 不替它裁。)

**4 kid 车道的读数及其局限** [我跑了]。复现命令:`cd /tmp/cr4_probe && MAX_DAYS=12 SEED=<种子> /opt/node24/bin/node p3.ts`(`p3.ts` 复制自 kid 车道的探针,只把基线树路径换成 `/tmp/cr4_base`;源码已归档,见「复现命令」)。三个种子、每个 12 个游戏日,每个种子都是 `births=3, grown=3`;「孩子挡」= 半径内最近者是孩子而被拒,「大人挡」同理,「通过」= 最近者就是发布者。

| 种子 | 档 | 查询 | 通过 | 孩子挡 | 其中「去掉孩子就通过」 | 大人挡 |
| ---: | :--- | ---: | ---: | ---: | ---: | ---: |
| 600 | `day<3`(孩子均 CHILD) | 69580 | 65984 (94.83%) | 1504 (2.16%) | 1459 (2.10%) | 2092 (3.01%) |
| 600 | `day>=3`(孩子已 ADULT) | 216020 | 203872 (94.38%) | 4680 (2.17%) | 4560 (2.11%) | 7468 (3.46%) |
| 601 | `day<3`(孩子均 CHILD) | 70780 | 67247 (95.01%) | 1420 (2.01%) | 1390 (1.96%) | 2113 (2.99%) |
| 601 | `day>=3`(孩子已 ADULT) | 216020 | 203855 (94.37%) | 4827 (2.23%) | 4710 (2.18%) | 7338 (3.40%) |
| 602 | `day<3`(孩子均 CHILD) | 70780 | 67155 (94.88%) | 1403 (1.98%) | 1365 (1.93%) | 2222 (3.14%) |
| 602 | `day>=3`(孩子已 ADULT) | 216020 | 204340 (94.59%) | 4571 (2.12%) | 4471 (2.07%) | 7109 (3.29%) |

局限,逐条明说:

1. 查询点是夹具的取法——玩家总站在发布者 ±1.5 格内,不是真实玩家站位的分布。所以表里的百分比**不能当线上拒绝率**,只能说明「孩子挡不是零,与大人挡同量级」。
2. 夹具是 6 位原居民加 3 个孩子的小世界;主世界已激活 35 位居民(见 `GAME-VISION.md`),聚集程度不同 [推断],不外推。
3. 发布者是夹具指定的,没有跑真悬赏泵的选人。
4. 没有真浏览器、没有真网络、没有真 `play.ts`。
5. `day>=3` 档孩子已 `ADULT`,但内核不分阶段、他们照样走动,遮挡仍在——这就是下面 A-stage 不够的原因。

### 影响面

**钉住「最近者」语义的既有套件** [我跑了 + 读码]:只有两个。`WS-FND-266`(`FND266-5`、`FND266-13` 的 crowd 夹具:`OTHER_AT = (50, 51.2)` 比 `SAGE_AT = (50, 50)` 更近玩家,断言「最近的是别人 ⇒ 仍拒」),`WS-FND-272`(`FND272-4` 末尾的源码正则,钉的是**调用字面**而不是语义)。

牵动面回归 26 个套件(读 `bounty_board.ts` 文本或 import 它的套件,加动作表整表类 `18` / `38` / `136` / `154` 与模块边界 `244`),每个套件单独持 `/tmp/heavy.lock`。列含义:基线副本 = 基线树拷贝(不含补丁、含 610~614 判据);补丁树 = 本车道树(只改 `bounty_board.ts`,不改 266 / 272);A-id = 树外 A-id 变体;B+改写 = 补丁树 + 266 / 272 同提交改写(树外副本)。`✗` 表示退出码非 0。

| 套件 | 基线副本 | 补丁树 | A-id 变体 | B + 266/272 改写 |
| :--- | ---: | ---: | ---: | ---: |
| `WS-07` | 215/215 | 215/215 | — | — |
| `WS-FND-136-constants-single-source` | 12/12 | 12/12 | — | — |
| `WS-FND-154-gather` | 12/12 | 12/12 | — | — |
| `WS-FND-18-action-ownership` | 4/4 | 4/4 | — | — |
| `WS-FND-188-npc-onwire` | 17/17 | 17/17 | — | — |
| `WS-FND-222-npc-live-wired` | 9/9 | 9/9 | — | — |
| `WS-FND-244-module-boundaries` | 9/9 | 9/9 | — | — |
| `WS-FND-251-npc-talk-hold` | 14/14 | 14/14 | — | — |
| `WS-FND-263-bounty-port-contract` | 7/7 | 7/7 | — | — |
| `WS-FND-265-bounty-board` | 19/19 | 19/19 | — | — |
| `WS-FND-266-bounty-action` | 23/23 | 21/23 ✗ | 23/23 | 23/23 |
| `WS-FND-267-bounty-pump` | 23/23 | 23/23 | — | — |
| `WS-FND-269-bounty-marks` | 21/21 | 21/21 | — | — |
| `WS-FND-270-bounty-entry` | 7/7 | 7/7 | — | — |
| `WS-FND-271-bounty-wire` | 11/11 | 11/11 | — | — |
| `WS-FND-272-bounty-issuer` | 13/13 | 12/13 ✗ | 13/13 | 13/13 |
| `WS-FND-273-bounty-conserve` | 10/10 | 10/10 | 10/10 | 10/10 |
| `WS-FND-280-npc-quests` | 10/10 | 10/10 | — | — |
| `WS-FND-312-craft-status-bounty-yield` | 8/8 | 8/8 | — | — |
| `WS-FND-38-action-coverage` | 9/9 | 9/9 | — | — |
| `WS-FND-600-kid-spot-ghost` | 5/5 | 5/5 | — | — |
| `WS-FND-610-bounty-reach-matrix` | 3/8 ✗ | 8/8 | 5/8 ✗ | 8/8 |
| `WS-FND-611-bounty-reach-live-kid` | 3/5 ✗ | 5/5 | 4/5 ✗ | 5/5 |
| `WS-FND-612-bounty-reach-hint-parity` | 1/3 ✗ | 3/3 | 1/3 ✗ | 3/3 |
| `WS-FND-613-bounty-reach-property` | 2/3 ✗ | 3/3 | 2/3 ✗ | 3/3 |
| `WS-FND-614-bounty-reach-source-pin` | 3/5 ✗ | 5/5 | 3/5 ✗ | 5/5 |

读数 [我跑了]:26 个套件里,基线副本与补丁树读数不同的旧套件恰好是 `WS-FND-266`、`WS-FND-272` 两个(脚本断言过,不是目测);其余 19 个旧套件逐项相同;`610`~`614` 五个新判据在基线副本上红、补丁树上全绿。`tsc` 错误数 257,与收口基线逐条相同(diff 0 行),没有余量;`WS-FND-244` 模块边界 9/9,补丁没有新增跨目录 import(`bounty_board.ts` 只用了它本来就 import 的 `NPC_TALK_RADIUS`)。

### 候选方案比较

| 方案 | 做法 | 改动规模 | 孩子遮挡 | 大人遮挡 | 板面提示与服务端 | 与 `NPC_TALK` 口径 | 牵动既有套件 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 不动 | — | 0 | 约 2% | 约 3% | 分叉:板面写「就在你身边」、点下去被拒 | 同 | 0 |
| A-id | 取最近者;不是发布者时,把「非发布者且 id 前缀 `npc_kid_`」的居民剔掉再取一次 | `bounty_board.ts` +9 −1,宿主口零新增 | 消掉 | **不动** | 大人互挡处仍分叉 | 同(仍调 `nearestWire`) | 0(266 23/23、272 13/13、273 10/10) |
| A-stage | 经宿主口读居民 `stage`,跳过 `CHILD` | `npc_live.ts`、`world_sim.ts`、`room.ts` 三层各加方法,其中两个是 C 车道的文件 | 只消 `CHILD` 阶段,孩子成年后遮挡回来 | 不动 | 同上 | 同 | 未实测,只自算 |
| **B** | 不要求最近,只要求发布者本人在 `NPC_TALK_RADIUS` 内 | `bounty_board.ts` 15 insertions(+), 7 deletions(-),宿主口零新增 | 全消 | **一并全消** | 同判 | **知情分叉** | 2 个套件共 3 处断言(266 两处、272 一处) |

A-id / A-stage / B 在同一批查询点上的反事实对账(`p4.ts`,种子 600;「now」是现状,自检项为 0 表示自算的现状与真内核 `live.nearestWire` 逐点一致)[我跑了]:

```
day<3(孩子均CHILD): 查询=69580 now通过=65984(94.83%) A-id通过=67443(96.93%) A-stage通过=67443(96.93%) B通过=69580(100.00%)
day<3(孩子均CHILD): 越界对照(发布者在 2.6 格)查询=69580 now误放行=0 A-id误放行=0 A-stage误放行=0 B误放行=0 | 自检:自算现状与 live.nearestWire 不一致=0 id前缀与kidHome不一致=0
day>=3(孩子已ADULT): 查询=216020 now通过=203872(94.38%) A-id通过=208432(96.49%) A-stage通过=204580(94.70%) B通过=216020(100.00%)
day>=3(孩子已ADULT): 越界对照(发布者在 2.6 格)查询=216020 now误放行=0 A-id误放行=0 A-stage误放行=0 B误放行=0 | 自检:自算现状与 live.nearestWire 不一致=0 id前缀与kidHome不一致=0
```

读数:`day<3` 档 A-id 与 A-stage 都是 96.93%(此时孩子都在 `CHILD`);`day>=3` 档 A-stage 掉到 94.70%,几乎回到现状的 94.38%——孩子一成年就不再被跳过,所以只看阶段救不了;A-id 因为认 id 前缀,成年后仍被剔掉(96.49%)。B 是 100%。**越界对照**(发布者放在 2.6 格外)四种口径的误放行都是 0。A-id 的代价是动作层要知道居民 id 的命名约定(`npc_kid_`),这是 `net` 对 `npc` 内部命名的隐含依赖 [读码:`p4` 自检「id 前缀与 kidHome 不一致 = 0」只证明今天一致]。

**B 会不会削弱「站在 A 旁边替 B 的单交付」这条防线?** [推断 + 我跑了]不会。防线的本意是「必须在发布者身边」,最近者只是它的粗糙代理。B 直接判本意:替 B 交付,B 本人必须在玩家 2.5 格内。站在 A 旁边、B 在 2.6 格外,B 方案仍拒——`FND613-1` 的随机布局性质(放行 ⇒ 发布者本人 ≤ 2.5)与 p5 的越界对照(见下表,误放行 0)都钉着这一点。B 新放行的只有一类:A 与 B 都在 2.5 格内、A 更近。此时玩家本来就够得着 B,走到 B 身边也一样能交付,「B 是不是最近」只取决于人群站位、不是玩家付出的代价,所以我不把它当攻击面。

**B 的两个明说的后果:** 一,**大人互挡一并消掉**(p5 补丁树「拒:大人」为 0,基线树 2092 / 7468),这超出「孩子」的范围;二,与 `NPC_TALK` 知情分叉——`npc_talk.ts` 仍取最近者,发布者在 2.4 格、孩子在 0.3 格时,悬赏面板能接单,按 T 搭话的对象却是孩子。`WS-FND-614` 钉住 `npc_talk.ts` 的 `npcNearestWire` 调用一字未动,让这个分叉可见而不是悄悄发生。

### 建议改法

建议方案 B,A-id 作为「不想翻 266 / 272 钉子」时的退路,A-stage 不建议(三层、两个别人的文件、成年后失效)。

产品补丁(`server/src/net/actions/bounty_board.ts`,基线 222 行 → 补丁后 229 行;`git diff --shortstat`:1 file changed, 15 insertions(+), 7 deletions(-)):

```diff
diff --git a/server/src/net/actions/bounty_board.ts b/server/src/net/actions/bounty_board.ts
index be5f01d..2475970 100644
--- a/server/src/net/actions/bounty_board.ts
+++ b/server/src/net/actions/bounty_board.ts
@@ -15,7 +15,7 @@
  * 5 LIST            直接返回,不判距离
  * 6 questId 形状    非空字符串且 ≤ 64                      ⇒ INVALID
  * 7 发布者对账      board.issuerOf(questId)               ⇒ 未知单 INVALID
- * 8 距离            权威坐标上最近的居民必须就是发布者    ⇒ BOUNTY_TOO_FAR
+ * 8 距离            权威坐标离发布者本人不超过 NPC_TALK_RADIUS    ⇒ BOUNTY_TOO_FAR
  * 9 读口            仅 TURN_IN:按件账 + 容量口            ⇒ 缺口 NOT_IMPLEMENTED
  * 10 业务           board.accept / board.turnIn
  * ```
@@ -24,8 +24,11 @@
  *
  * ## 为什么发布者以板为准、报文里的 `npcId` 不参与
  * 「站在 A 旁边替 B 的单交付」是这条动作最直接的攻击面:发布者取 `board.issuerOf(questId)`,
- * 再与 `npcNearestWire(权威坐标, NPC_TALK_RADIUS)` 的**最近者**对账;最近的是别人就拒
- * (与 `NPC_TALK` 同一口径:谎报 npcId 没有用,以服务端重算为准)。
+ * 再在 `npcWirePositions()` 里找到**发布者本人**的线上位置,与权威坐标比距离(`NPC_TALK_RADIUS`,含边界);
+ * 发布者本人不在半径内就拒。站在 A 旁边时 B 必然在半径外,攻击面不变(谎报 npcId 没有用,以服务端重算为准)。
+ * 半径内还有没有别的居民、谁更近都不看:「最近者」不是安全属性,只会让孩子或别的大人把真在身边的发布者挡住,
+ * 而客户端板面(`stage/bounty_marks.ts#issuerHintOf`)问的本来就是「发布者本人在不在半径内」。
+ * `NPC_TALK` 搭话仍取最近者(它要选「和谁说话」),两者在「别人更近」时结论不同,是知情的分叉。
  *
  * ## 回执口径
  * 业务拒绝的 `reason` 是机器码 `BOUNTY_<CODE>`(客户端按码翻译);距离 / 载荷 / 位置类拒绝里,
@@ -145,17 +148,22 @@ export function inventoryPortOf(ctx: BountyCtx): PlayerInventoryPort {
 }
 
 /**
- * 发布者够得着吗:权威坐标上、`NPC_TALK_RADIUS` 以内**最近**的居民必须就是 `issuerId`。
+ * 发布者够得着吗:**发布者本人**(`issuerId`)的线上位置离玩家权威坐标不超过 `NPC_TALK_RADIUS`(含边界)。
+ * 半径内还有没有别的居民、谁更近都不看(理由见头注释「为什么发布者以板为准」)。
  * 够得着 ⇒ `null`;否则返回要回的拒绝。
  */
 function issuerOutOfReach(ctx: ActionContext, host: WorldSaveHost, issuerId: string): ActionOutcome | null {
-  if (typeof host.npcNearestWire !== 'function' || (host.npcWirePositions?.() ?? null) === null) {
+  const wire = host.npcWirePositions?.() ?? null;
+  /* 本函数不再调用 `npcNearestWire`,但仍要求它在:`WS-FND-266` 钉着「缺任一口 ⇒ NOT_IMPLEMENTED」,
+     `NPC_TALK` 也以这一对口判「活 NPC 已接线」,两处用同一个接线判据,不各立一套。 */
+  if (typeof host.npcNearestWire !== 'function' || wire === null) {
     return notImplemented('悬赏需要活 NPC 的权威位置(npcNearestWire / npcWirePositions 未接线)');
   }
   const at = ctx.hostPositionOf(ctx.actorId);
   if (at === null) return invalid('拿不到该玩家的权威位置(不在世界里)');
-  const hit = host.npcNearestWire(at.x, at.y, NPC_TALK_RADIUS);
-  if (hit === null || hit.id !== issuerId) {
+  const issuer = wire.find((p) => p.id === issuerId);
+  /* 写成 `!(d <= R)` 而不是 `d > R`:坐标是 NaN 时距离也是 NaN,两种写法只有前者会拒。 */
+  if (issuer === undefined || !(Math.hypot(at.x - issuer.x, at.y - issuer.y) <= NPC_TALK_RADIUS)) {
     /* 机器码:玩家屏幕上不该出现 npc id 与坐标;客户端按码翻译。 */
     return invalid('BOUNTY_TOO_FAR');
   }
```

同提交改写 `WS-FND-266`(树外副本里改的,在树内不改——那两个套件不在本车道可改清单里):

```diff
--- /root/review/wt/cr4/tests/WS-FND-266-bounty-action.test.ts	2026-12-09 07:51:30.731803177 +0000
+++ /tmp/cr4_varB_tests/tests/WS-FND-266-bounty-action.test.ts	2026-12-09 09:40:05.713927329 +0000
@@ -390,16 +390,24 @@
   const edgeOut = edge.call({ op: 'ACCEPT', questId: edge.q1, npcId: OTHER } as ActionPayload);
   ok(edgeOut.ok, `半径边界(含)应成功,且报文里写别的 npcId 不影响:${JSON.stringify(edgeOut)}`);
 
+  /* SAGE 与 OTHER 都在半径内、最近的是 OTHER:发布者本人在半径内 ⇒ 放行(最近者不是安全属性,见 bounty_board.ts 头注释)。 */
   const crowd = rig({ at: { x: 50, y: 51.4 }, crowd: true });
-  eq(crowd.call({ op: 'ACCEPT', questId: crowd.q1 } as ActionPayload).kind, 'INVALID',
-    'SAGE 与 OTHER 都在半径内,最近的是 OTHER ⇒ 不是发布者,拒绝');
-  eq(crowd.call({ op: 'ACCEPT', questId: crowd.q1 } as ActionPayload).reason, 'BOUNTY_TOO_FAR');
-  eq(crowd.fake.quests.get(crowd.q1)?.status, 'POSTED');
-  eq(crowd.fake.calls.accept.length, 0);
+  const crowdOut = crowd.call({ op: 'ACCEPT', questId: crowd.q1 } as ActionPayload);
+  ok(crowdOut.ok, `SAGE 在 1.4 格内、OTHER 更近:发布者本人够得着就放行:${JSON.stringify(crowdOut)}`);
+  eq(crowd.fake.calls.accept.length, 1, '放行 ⇒ 板端口被叫到一次');
+  eq(crowd.stats.engaged, [SAGE], '被叫住的是发布者,不是更近的 OTHER');
+
+  /* 攻击面:玩家站在 OTHER 身边(0.2+1.2 格内)、发布者 SAGE 在半径外 ⇒ 仍拒,零副作用。 */
+  const beside = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 }, crowd: true });
+  eq(beside.call({ op: 'ACCEPT', questId: beside.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' },
+    'OTHER 在半径内、SAGE 在 2.6 格外:站在别人身边不能接发布者的单');
+  eq(beside.fake.quests.get(beside.q1)?.status, 'POSTED');
+  eq(beside.fake.calls.accept.length, 0);
+  eq(beside.stats.engaged, [], '被拒零副作用:居民不该被叫住');
 
-  const spoof = rig({ at: { x: 50, y: 51.4 }, crowd: true });
+  const spoof = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 }, crowd: true });
   eq(spoof.call({ op: 'ACCEPT', questId: spoof.q1, npcId: SAGE } as ActionPayload).kind, 'INVALID',
-    '报文里谎称 npcId = 发布者也不行:以服务端重算的最近者为准');
+    '报文里谎称 npcId = 发布者也不行:以服务端重算的发布者本人位置为准');
 
   const nope = rig();
   eq(nope.call({ op: 'ACCEPT', questId: 'dyn_nope' } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_QUEST_NOT_FOUND' });
@@ -550,11 +558,22 @@
   eq(r.fake.calls.turnIn.length, 0, '板的 turnIn 一次都没被叫到');
   eq(r.stats.engaged, []);
 
+  /* 发布者 SAGE 在 1.4 格内、OTHER 更近:发布者本人够得着就放行(最近者不是安全属性)。 */
   const crowd = rig({ bag: [s(LOG, 5)], crowd: true, at: { x: 50, y: 51.4 } });
   accept(crowd);
-  eq(crowd.call({ op: 'TURN_IN', questId: crowd.q1 } as ActionPayload).reason, 'BOUNTY_TOO_FAR', '最近的是别人 ⇒ 不许替他人的单交付');
-  eq(crowd.stats.applied, 0);
-  eq(crowd.fake.calls.turnIn.length, 0);
+  const crowdOut = crowd.call({ op: 'TURN_IN', questId: crowd.q1 } as ActionPayload);
+  ok(crowdOut.ok, `发布者本人在半径内、别人更近:TURN_IN 放行:${JSON.stringify(crowdOut)}`);
+  eq(crowd.fake.calls.turnIn.length, 1, '放行 ⇒ 板的 turnIn 被叫到一次');
+  eq(crowd.stats.engaged, [SAGE], '被叫住的是发布者');
+
+  /* 攻击面:玩家站在 OTHER 身边、发布者 SAGE 在半径外 ⇒ 仍拒,背包与任务零变化(不许替他人的单交付)。 */
+  const beside = rig({ bag: [s(LOG, 5)], crowd: true, at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 } });
+  accept(beside);
+  eq(beside.call({ op: 'TURN_IN', questId: beside.q1 } as ActionPayload).reason, 'BOUNTY_TOO_FAR', '发布者在半径外 ⇒ 不许替他人的单交付');
+  eq(beside.bag.get(LOG), 5, '背包分毫不动');
+  eq(beside.stats.applied, 0);
+  eq(beside.fake.calls.turnIn.length, 0);
+  eq(beside.stats.engaged, []);
 });
 
 test('FND266-14 TURN_IN 缺读口 / 缺容量口 ⇒ NOT_IMPLEMENTED(链路没接好,不是玩家错),一次背包写入都没有', () => {
```

同提交改写 `WS-FND-272`:

```diff
--- /root/review/wt/cr4/tests/WS-FND-272-bounty-issuer.test.ts	2026-12-09 07:51:30.733803158 +0000
+++ /tmp/cr4_varB_tests/tests/WS-FND-272-bounty-issuer.test.ts	2026-12-09 09:41:02.610398958 +0000
@@ -202,7 +202,8 @@
   }
   ok(checked >= 4 * 7, `前提:至少对了 ${4 * 7} 个点(实际 ${checked})`);
   const board = strip(src('server/src/net/actions/bounty_board.ts'));
-  ok(/host\.npcNearestWire\(at\.x, at\.y, NPC_TALK_RADIUS\)/.test(board), '服务端发布者够得着的判定还是 npcNearestWire(权威坐标, NPC_TALK_RADIUS)');
+  ok(/host\.npcWirePositions\??\.\(\)/.test(board) && /Math\.hypot\(at\.x - issuer\.x, at\.y - issuer\.y\) <= NPC_TALK_RADIUS/.test(board),
+    '服务端发布者够得着的判定是「发布者本人的线上位置与权威坐标的距离 <= NPC_TALK_RADIUS」(与板面 issuerHintOf 同判)');
 });
 
 /* ── 5 非有限读数 ── */
```

退路 A-id 的补丁全文(树外变体,只用来对账):

```diff
--- a/server/src/net/actions/bounty_board.ts
+++ b/server/src/net/actions/bounty_board.ts
@@ -155,7 +155,15 @@
   const at = ctx.hostPositionOf(ctx.actorId);
   if (at === null) return invalid('拿不到该玩家的权威位置(不在世界里)');
   const hit = host.npcNearestWire(at.x, at.y, NPC_TALK_RADIUS);
-  if (hit === null || hit.id !== issuerId) {
+  if (hit !== null && hit.id === issuerId) return null;
+  /* A-id 变体:最近者不是发布者时,把「非发布者的孩子(id 前缀 npc_kid_)」从候选里去掉再取一次最近者。 */
+  let best: { id: string; d: number } | null = null;
+  for (const p of host.npcWirePositions?.() ?? []) {
+    if (p.id !== issuerId && p.id.startsWith('npc_kid_')) continue;
+    const d = Math.hypot(at.x - p.x, at.y - p.y);
+    if (d <= NPC_TALK_RADIUS && (best === null || d < best.d)) best = { id: p.id, d };
+  }
+  if (best === null || best.id !== issuerId) {
     /* 机器码:玩家屏幕上不该出现 npc id 与坐标;客户端按码翻译。 */
     return invalid('BOUNTY_TOO_FAR');
   }
```

补丁全文(产品补丁 + 五个新判据套件 + 266 / 272 改写)导出在 `/root/review/.tools/cr4.patch`(947 行),在干净副本上 `git apply --check` 可套 [我跑了]。

### 判据、红行与变异

新判据号段 `WS-FND-610` ~ `614`,先写判据、在基线副本上红、在树上绿;行数 610:174 / 611:238 / 612:136 / 613:159 / 614:84,合计 791。

- `610` 行为矩阵:假宿主 + 真 `bountyBoard` 处理器;发布者在半径内、别人更近 ⇒ 放行;发布者在半径外而别人在内 ⇒ `BOUNTY_TOO_FAR`;边界 2.5 含、2.5000001 拒;发布者不在位置表 ⇒ 拒;非有限坐标 ⇒ 拒;报文 `npcId` 被忽略;拒绝零副作用。
- `611` 真内核:真 `createNpcLive` + 预置的孩子行,孩子紧贴玩家,真 `wirePositions` / `nearestWire` 接给真处理器;走动 80 拍逐拍采样,旧口径会误拒的点不少于 20 个。
- `612` 板面与服务端同判:`issuerHintOf` 说「就在你身边」⇔ 服务端不回 `BOUNTY_TOO_FAR`,「别人更近」的点不少于 60 个,边界两端同判。
- `613` 攻击面性质:随机布局(确定性种子),放行 ⇒ 发布者本人 ≤ 2.5,放行 ⇔ 距离 ≤ 2.5,拒绝一律 `BOUNTY_TOO_FAR` 且零副作用。
- `614` 源码钉:去注释后判距形态、两个宿主口前置仍在、`npc_talk.ts` 的 `npcNearestWire` 调用一字未动、头注释不再写「最近者对账」。

基线副本上的红行原文 [我跑了](基线副本 = 基线树拷贝 + 五个新判据,没有往基线里拷测试):

```
  ✗ [WS-FND-610] FND610-1 发布者在半径内、孩子站得更近 ⇒ ACCEPT 放行,居民被叫住 — 发布者就在 1.8 格外,孩子只是更近:{"ok":false,"kind":"INVALID","reason":"BOUNTY_TOO_FAR"} 期望 true / 实际 false
  ✗ [WS-FND-610] FND610-2 发布者在半径内、别的大人站得更近 ⇒ 放行;并列同点且对方排在名册前面也放行 — 大人互挡不再成立:{"ok":false,"kind":"INVALID","reason":"BOUNTY_TOO_FAR"} 期望 true / 实际 false
  ✗ [WS-FND-610] FND610-4 半径含边界:恰好 2.5 放行,2.5000001 拒;周围有没有别人都一样 — 恰好 2.5 格应放行(crowd=true) 期望 true / 实际 false
  ✗ [WS-FND-610] FND610-7 TURN_IN 与 ACCEPT 同一道门:发布者在内(孩子更近)放行并叫住发布者;发布者在外拒且板端口零调用 — {"ok":false,"kind":"INVALID","reason":"BOUNTY_TOO_FAR"} 期望 true / 实际 false
  ✗ [WS-FND-610] FND610-8 被围住:三位居民贴身、发布者最远但仍在半径内 ⇒ 放行;挪到半径外 ⇒ 拒 — 发布者 2.4 格外、三人贴身 期望 true / 实际 false
[WS-FND-610] 3/8 通过
  ✗ [WS-FND-611] FND611-1 出生当拍:玩家站在孩子身边偏向大人一侧(真最近者是孩子)⇒ 发布者在半径内就放行 — 发布者 npc_w_a 离玩家 1.45 格,孩子 0.3 格:{"ok":false,"kind":"INVALID","reason":"BOUNTY_TOO_FAR"} 期望 true / 实际 false
  ✗ [WS-FND-611] FND611-2 走动 80 拍逐拍采样:放行 ⇔ 发布者本人的真实线上位置 ≤ 半径(与谁更近无关);旧口径会误拒的点不少于 20 个 — beat 0 玩家 (107.07, 110.60) 发布者 npc_w_e (108.30, 108.44) 期望 true / 实际 false
[WS-FND-611] 3/5 通过
  ✗ [WS-FND-612] FND612-1 网格逐点对拍:板面说「就在你身边」⇔ 服务端放行;「别人更近」的点不少于 60 个 — 布局 0 玩家 (49.75, 52):板面说近,服务端拒 期望 true / 实际 false
  ✗ [WS-FND-612] FND612-2 边界:恰好 2.5 两端都近,2.5000001 两端都不近;周围有没有别人结果相同 — 服务端:恰好 2.5(crowd=true) 期望 true / 实际 false
[WS-FND-612] 1/3 通过
  ✗ [WS-FND-613] FND613-1 随机布局:放行 ⇔ 发布者本人离玩家 ≤ 半径;拒绝一律 BOUNTY_TOO_FAR 且零副作用;前提计数够 — ACCEPT 玩家 (51.877, 55.087) 发布者 npc_5_6 (52.772, 54.069) 期望 true / 实际 false
[WS-FND-613] 2/3 通过
  ✗ [WS-FND-614] FND614-1 判距写法:函数体在位置表里找发布者本人比距离,半径是 NPC_TALK_RADIUS;不问宿主「最近者」,不出现孩子 id 约定 — 函数体里不许再调用 host.npcNearestWire(…)(最近者口径)
  ✗ [WS-FND-614] FND614-5 注释是契约:头注释与函数块注释不再写「最近者对账」,改写成「发布者本人」 — 头注释判序表第 8 步不许再写「最近的居民必须就是发布者」
[WS-FND-614] 3/5 通过
```

**补丁前后同口径复量**(`p5.ts`:把真 `bountyBoard` 处理器接在真内核的 `wirePositions()` / `nearestWire()` 上,逐点问「放行吗」;种子 600 基线树与补丁树各一次,601 / 602 只跑补丁树;越界对照列为「误放行 / 查询」)[我跑了]:

| 树 | 种子 | 档 | 查询 | 放行 | 拒:最近者是孩子 | 拒:最近者是大人 | 拒:自己最近 / 半径内无人 | 越界对照 |
| :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线树 | 600 | `day<3` | 69580 | 65984 (94.83%) | 1504 | 2092 | 0 / 0 | 0 / 69580 |
| 基线树 | 600 | `day>=3` | 216020 | 203872 (94.38%) | 4680 | 7468 | 0 / 0 | 0 / 216020 |
| 补丁树 | 600 | `day<3` | 69580 | 69580 (100.00%) | 0 | 0 | 0 / 0 | 0 / 69580 |
| 补丁树 | 600 | `day>=3` | 216020 | 216020 (100.00%) | 0 | 0 | 0 / 0 | 0 / 216020 |
| 补丁树 | 601 | `day<3` | 70780 | 70780 (100.00%) | 0 | 0 | 0 / 0 | 0 / 70780 |
| 补丁树 | 601 | `day>=3` | 216020 | 216020 (100.00%) | 0 | 0 | 0 / 0 | 0 / 216020 |
| 补丁树 | 602 | `day<3` | 70780 | 70780 (100.00%) | 0 | 0 | 0 / 0 | 0 / 70780 |
| 补丁树 | 602 | `day>=3` | 216020 | 216020 (100.00%) | 0 | 0 | 0 / 0 | 0 / 216020 |

预期是写在读数之前的:补丁树放行率应为夹具必然的 100%,基线树的拒绝应全部归零、越界对照仍为 0。读数与预期一致。局限 [推断]:夹具把玩家放在发布者 ±1.5 格内,所以补丁树「100%」是夹具的必然结果,只能说明「发布者在半径内就一定放行」,不能当线上放行率;真正有信息量的是基线树的拒绝在补丁树上归零,和越界对照仍为 0。

**变异(改坏验证)** [我跑了]。A 批:对 `issuerOutOfReach` 补丁注入 15 个变异和 2 个夹具变异,每个注入后五个套件全跑、还原后做 sha256 比对。原文:

```
# cr4 改坏验证(WS-FND-610~614 对 bounty_board.ts 补丁)  开始 2026-12-09 09:19:08  load1 起 13.27
M00 | 无变异对照(必须全绿) | 全绿 | 614:5/5 610:8/8 612:3/3 613:3/3 611:5/5
M01 | 边界不含(<= 改 <) | 被抓 by 610,612 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:7/8✗ 612:1/3✗ 613:3/3 611:5/5
M02 | 半径放大 0.5 | 被抓 by 610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:4/8✗ 612:1/3✗ 613:1/3✗ 611:3/5✗
M03 | NaN 漏放(!(d <= R) 改 d > R) | 被抓 by 610,612 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:7/8✗ 612:2/3✗ 613:3/3 611:5/5
M04 | 只看半径内有没有任何居民(替别人的单交付的攻击面) | 被抓 by 610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:2/8✗ 612:0/3✗ 613:1/3✗ 611:1/5✗
M05 | 距离的两个轴取反(x 对 y) | 被抓 by 613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:8/8 612:3/3 613:1/3✗ 611:4/5✗
M06 | 去掉 npcNearestWire 缺口前置 | 被抓 by 614 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:4/5✗ 610:8/8 612:3/3 613:3/3 611:5/5
M07 | 去掉位置表为 null 的前置(wire.find 会抛 TypeError,抛错也算被抓) | 被抓 by 610 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:7/8✗ 612:3/3 613:3/3 611:5/5
M08 | 拒绝码改名 | 被抓 by 614,610,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:4/5✗ 610:2/8✗ 612:3/3 613:1/3✗ 611:1/5✗
M09 | 玩家位置缺失也回 TOO_FAR(缺位置与太远混为一谈) | 被抓 by 614,610,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:4/5✗ 610:7/8✗ 612:3/3 613:3/3 611:4/5✗
M10 | 判距结果被丢弃(不再返回拒绝) | 被抓 by 610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:2/8✗ 612:0/3✗ 613:1/3✗ 611:1/5✗
M11 | 发布者 id 比较取反 | 被抓 by 610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:2/8✗ 612:0/3✗ 613:0/3✗ 611:2/5✗
M12 | 整体回退成「最近者」旧口径(基线行为) | 被抓 by 614,610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:4/5✗ 610:3/8✗ 612:1/3✗ 613:2/3✗ 611:3/5✗
M13 | 丢掉位置表最后一项(与顺序有关) | 被抓 by 610,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:5/8✗ 612:2/3✗ 613:1/3✗ 611:3/5✗
M14 | 欧氏距离改曼哈顿距离 | 被抓 by 614,612,613,611 | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:4/5✗ 610:8/8 612:2/3✗ 613:2/3✗ 611:4/5✗
M15 | 【等价】find 改 filter()[0] | 存活(已点名等价,需等价论证) | 还原字节一致 1d1b926af373 | server/src/net/actions/bounty_board.ts | 614:5/5 610:8/8 612:3/3 613:3/3 611:5/5
T01 | 夹具:613 布局数 400 → 40(前提计数应当红) | 被抓 by 613 | 还原字节一致 72f35f5b7a71 | tests/WS-FND-613-bounty-reach-property.test.ts | 614:5/5 610:8/8 612:3/3 613:1/3✗ 611:5/5
T02 | 夹具:611 走动采样全部跳过(queries 前提应当红) | 被抓 by 611 | 还原字节一致 315043d9a4e5 | tests/WS-FND-611-bounty-reach-live-kid.test.ts | 614:5/5 610:8/8 612:3/3 613:3/3 611:4/5✗
# 合计:被抓 16,存活 1(其中未解释 0),锚点未命中 0  结束 2026-12-09 09:19:34  load1 止 17.62
```

存活的 `M15` 是点名的等价变异(`find` 改 `filter()[0]`):两者对同一数组、同一谓词都返回第一个命中项,没有命中都是 `undefined`,行为逐位相同,不是判据的洞 [读码 + 推断]。`M06`(去掉宿主口前置)只有 `614` 源码钉抓得到;行为上「缺口 ⇒ `NOT_IMPLEMENTED`」由既有 `FND266-6` 钉,本批没有单独在 266 上复跑 `M06`,所以这条只写 [推断]。

B 批:266 / 272 同提交改写之后,改写出来的断言对补丁有没有牙,原文:

```
# cr4 B 方案同提交改写后的变异  开始 2026-12-09 09:46:49
B00 | 无变异对照(必须全绿) | 全绿 | 266:23/23 272:13/13 610:8/8
B01 | 整体回退成最近者(基线行为) | 被抓 by 266,272,610 | 还原字节一致 1d1b926af373 | 266:21/23✗ 272:12/13✗ 610:3/8✗
B02 | 半径内任一居民即放行(替别人单交付的攻击面) | 被抓 by 266,610 | 还原字节一致 1d1b926af373 | 266:21/23✗ 272:13/13 610:2/8✗
B03 | 边界不含 | 被抓 by 266,272,610 | 还原字节一致 1d1b926af373 | 266:22/23✗ 272:12/13✗ 610:7/8✗
B04 | 半径放大 0.5 | 被抓 by 266,610 | 还原字节一致 1d1b926af373 | 266:21/23✗ 272:13/13 610:4/8✗
B05 | 或改与(发布者不在表里也不拒到底) | 被抓 by 266,610 | 还原字节一致 1d1b926af373 | 266:21/23✗ 272:13/13 610:2/8✗
B06 | 发布者 id 比较取反 | 被抓 by 266,610 | 还原字节一致 1d1b926af373 | 266:12/23✗ 272:13/13 610:2/8✗
# 合计:被抓 6,存活 0,锚点未命中 0  结束 2026-12-09 09:47:07
```

### 风险与回滚

- **回滚** [推断]:还原 `bounty_board.ts` 一个文件,并同时撤回 266 / 272 的改写和 `610`~`614` 五个判据(不撤判据会红)。没有迁移、没有数据格式变化、没有宿主口变化。
- **知情分叉**:悬赏面板与 `NPC_TALK` 的「最近者」口径从此不同(见「候选方案比较」)。要不要连搭话也改成「优先发布者」是另一个问题,本 CR 不碰 `npc_talk.ts`。
- **留着一个不再使用的宿主口前置**:补丁后处理器不再调用 `npcNearestWire`,却仍要求它存在,因为 `FND266-6` 钉着「缺任一口 ⇒ `NOT_IMPLEMENTED`」,`614` 也钉着两个前置仍在。这是保持宿主口零新增 / 零删除的取舍,清掉它应另起 CR。
- **`tsc` 余量为 0**:错误数 257 等于门槛,本补丁没有新增,但后续任何改动都不能再加。
- **性能** [读码,没测]:`issuerOutOfReach` 在动作处理器里按动作调用一次,不在每拍路径上;新写法多取一次 `npcWirePositions()`,它是否每次拷贝数组我没有核。机器负载 12~16,没有可信计时。

### 没验到

- 没有真浏览器、真网络、真 `play.ts`;「玩家屏幕上多了什么」只有一个答案:接单按钮在发布者 2.5 格内不再被孩子或大人挡掉,这一点由 `612` 在逻辑层同判,未做截图。
- 没有跑 `scripts/verify.ts --all`(约 17 分钟,不是本车道的收口口径);只跑了牵动面 26 个套件、`tsc`、`WS-FND-244`,以及 `verify.ts` 对非 WS 文档三条规则(≥ 1500 非空白字符、≥ 3 个标题、相对链接有效)的等价检查。
- 夹具局限见「原因」第 4 点;孩子成年后能不能当发布者没有裁,也没有跑真悬赏泵的选人。

### 需要裁决

1. **谁批 `bounty_board.ts`**:选项 ① 协调者直接批;② 归 D 车道;③ 单列一个「动作层」所有者。倾向 ①——它既不在 `quests/**` 也不在 `client/src/ui/**`,`MODULES.md` 归 `net`。
2. **B 还是 A-id**:选项 ① B(板面与服务端同判,大人一并解,要改 266 / 272);② A-id(不碰既有套件,只救孩子,大人互挡处板面仍与服务端分叉)。倾向 ①。
3. **是否授权同提交改写 266 / 272**:只在选 B 时需要;改写后的断言对补丁有牙(B 批变异见上)。
4. **是否另起 CR 清掉不再使用的 `npcNearestWire` 前置**:倾向等 B 落地后再议。

### 复现命令

```text
# 判据(树上应全绿,基线副本上应红)
/opt/node24/bin/node tests/WS-FND-610-bounty-reach-matrix.test.ts
/opt/node24/bin/node tests/WS-FND-611-bounty-reach-live-kid.test.ts
/opt/node24/bin/node tests/WS-FND-612-bounty-reach-hint-parity.test.ts
/opt/node24/bin/node tests/WS-FND-613-bounty-reach-property.test.ts
/opt/node24/bin/node tests/WS-FND-614-bounty-reach-source-pin.test.ts
# 探针(源码归档在 /root/review/.tools/cr4_probe_src/,里面引用 /tmp/cr4_base 与 /root/review/wt/cr4 两个绝对路径,换树时改这两处)
MAX_DAYS=12 SEED=600 /opt/node24/bin/node p3.ts      # kid 口径的基线遮挡率
MAX_DAYS=12 SEED=600 /opt/node24/bin/node p4.ts      # 现状 / A-id / A-stage / B 的反事实对账
MAX_DAYS=12 SEED=600 /opt/node24/bin/node p5_tree.ts # 真处理器 + 真内核,补丁树(p5_base.ts 为基线树)
# 变异
python3 -I /root/review/.tools/cr4_mutate.py
```

### 对其他文档的影响(只列不改)

- `GAME-VISION.md`:合入时需新增或更新对应 G 行与 §3 的进度,编号由协调者分配;本草案不改它。
- `MODULES.md`:没有新增目录、没有新增跨目录 import、没有新增环(`WS-FND-244` 9/9);「读它源码文本做判据的套件」一列会多 `WS-FND-614`。
- `docs/CHANGE_REQUESTS.md`:由 Lead 登记时补正式编号。
