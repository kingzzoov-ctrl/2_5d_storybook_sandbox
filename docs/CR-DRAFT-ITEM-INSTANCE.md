# CR 草案:物品实例化 + 装备属性 / 词条落地(一切物品按实例;档位按占比抽取;词条带数值)

> 状态:**草案,补丁不合入**。起点 `ff5d684`,分支 `lane/itemcr`,2026-12-10。
> 补丁预览(`shared/types/alchemy.ts`、`server/src/alchemy/attributes.ts`、`server/src/alchemy/index.ts` 三个文件,加新判据 WS-FND-665 到 669)导出在 `/root/review/.tools/itemcr.patch`(1112 行);取证记录在 `/root/review/.tools/itemcr_findings.md`;探针源码与日志在 `/root/review/.tools/itemcr_probe_src/`;变异脚本 `/root/review/.tools/itemcr_mutate.py`。
> 样板见 [CR-DRAFT-CHILD-TETHER](CR-DRAFT-CHILD-TETHER.md);北极星与差距表见 [GAME-VISION](GAME-VISION.md);模块边界见 [MODULES](MODULES.md);覆盖矩阵见 [COVERAGE-MATRIX](COVERAGE-MATRIX.md)。
> 读数标注:`[我跑了]` 是本车道在树或基线拷贝上实跑的输出;`[读码]` 是读源码得到;`[推断]` 是由前两类推出、没有直接验证。

## [CR-ITEM-1] 2026-12-10 itemcr

### 摘要

用户已裁:**D1 一切物品按实例**(不是「装备按实例、材料仍按 id」);**D2** 武器三类加帽子带属性,合成表里没有的敏捷走 CR 加字段;**D3** 降级路径在绝对区间里**按档抽取**,而不是由品质 Q 倒推档位;**D4** 词条带轻量数值效果并进入价值判定。外观(图标)只在实例模型里留位,不实现。

现状的三个事实,决定了本 CR 必须分两层:

1. 炼金算出的稀有度、属性、词条在生产里**算完即丢**:`rollStats` 只在 `alchemy/index.ts:381` 被 `forge()` 调用;生产路径 `forge_jobs.ts:281` 只取 `recipeHash` 与 `item_name`,不碰 `res.instance`;唯一读 `instance.rolled` 的 `WorldSim.forgeAlchemy` 在 `server/src/` 里没有调用者,只有 5 个套件调用它;`addItemInstance` 全仓零生产写入 [读码 + 我跑了 grep]。
2. 降级路径(无 LLM)下**最高档不可达**:`S_logic ≤ 0.75 + 0.45 × 1.0 = 1.20`,`Q ≤ 1.20 × 1.25 = 1.50 < 1.55`。真函数抽样 322000 次,门禁通过 261671 次,神来之笔 **0 / 261671**,凡品 19.816% / 奇巧 67.706% / 秘宝 12.478% [我跑了,探针 p1]。
3. 账本形状决定了「同款两件不可区分」:背包权威账是 `Map<itemId, 件数>`,奇物 id 是配方哈希派生的 `forgedItemIdOf(hash)`,同配方恒同 id,账本表达不了「同 id 两件不同」[读码 `room.ts:5438`、`forge_jobs.ts:187-192`]。

本 CR 的结构:**期 0 = 纯计算层**(档位按占比抽取、绝对区间、装备点数、词条数值、统一价值),只加可选字段、默认关闭、不传开关时旧路径逐位不变,补丁与判据已写好;**期 1 起 = 账本实例化与消费方改造**,全部在 `net/**`、`db/**`、`mobs/**`、`quests/**`、`client/**`,本车道只读,只写设计、选件规则与分期,不写补丁。

**玩家屏幕上多了什么:期 0 什么都没多**。它只让「实例里有什么」变得可算、可测。玩家可见的差别从期 2(同配方两件奇物可区分、降级路径能出神来之笔)才开始。

### 现状(事实表)

| 事实 | 读数 | 来源 |
| :-- | :-- | :-- |
| 类别成员 | `WEAPON_MELEE` / `WEAPON_RANGED` / `WEAPON_STAFF` / `PRANK_TOY` / `CONSUMABLE` / `WEARABLE_HAT` / `TRAP_GADGET` 共 7 个;「武器 3 类」与「帽子」都有对应成员,「带属性的装备」= 前三个 + `WEARABLE_HAT`;降级器的 `SHIELD` 外形归入 `WEARABLE_HAT` 类 | [读码 `shared/types/alchemy.ts:26-35`、`degrade.ts:82-92`] |
| 现行属性 | `RolledStats` = `atk / def / hp / impulse / util / affixes: string[]`,**没有敏捷**;`hp / impulse / util` 零消费者,战斗只读 `atk / def`(`applyForgeTierBonus`) | [读码 `shared/types/alchemy.ts:161-168`、`combat/weapons.ts:1049`] |
| 现行词条 | `AFFIX_POOL` 16 条纯中文字符串,无数值;词条数 = `RARITY_LABEL[tier].affixes` = 1 / 2 / 3 / 4;化学反应命中则词条数 +1 且末位被反应名替换 | [读码 `attributes.ts:487-515`、`shared/types/alchemy.ts:154-159`] |
| 现行档位 | 阈值 `[1.0, 1.25, 1.55]` 按 Q 划分,预算 `P = round(8.5 × T_eff^0.82 × Q × 反应乘子)`,档位与预算只通过 Q 弱相关 | [读码 `attributes.ts:57-61、253-258、269-274`] |
| 降级路径档位分布 | 凡品 51852、奇巧 177168、秘宝 32651、神来之笔 0(分母 261671);Q 最大 1.4982,`S_logic` 最大 1.2000 | [我跑了,探针 p1,种子 20261210] |
| 现行装备点数(atk+def) | 装备四类合计 n = 214805,均 356.57,p10 = 142,p50 = 318,p90 = 632,p99 = 956;帽子均 234.9,近战均 467.0,预算 P 四类都在 630 到 710 之间 | [我跑了,探针 p3 / p4,种子 20261211] |
| 内容表材料价值 | 319 件,min 6,p25 42,p50 100,p75 175,max 720 | [我跑了,探针 p3] |
| 背包容量 | `carrySlots = 8 + (L-1)`,每格 20 件 ⇒ Lv.1 为 160 件、Lv.30 为 740 件;起始包 7 件 | [读码 `progression.ts:6、485-500`] |

### 影响面(账本层,期 1 起;本车道只读)

按目录分组,命中数是去掉注释行后的 `grep -E` 口径 [我跑了 grep]:

| 范围 | 命中 | 内容 | 要不要改(方案 A / C) |
| :-- | --: | :-- | :-- |
| `applyInventory` / `checkInventory` / `InventoryOp`(`server/src`) | 16 个文件、47 行 | `net/actions/use_alchemy_furnace.ts` 7、`net/room.ts` 6、`material.ts` 5、`anticheat.ts` 4、`npc_talk.ts` 4、`craft.ts` 4,其余 10 个文件各 1 到 3 行 | 要:`InventoryOp { itemId, delta }` 不指向某一件 |
| 悬赏 TURN_IN | 24 行 | `net/actions/bounty_board.ts` 8、`quests/dynamic_quest.ts` 6、`quests/bounty_board.ts` 4、`net/actions/npc_talk.ts` 2,另 4 个文件各 1 | 要:托管与交付由「按 id 数件数、按 id 扣」变成「按 id 匹配、按实例消耗」 |
| 箱子 | `open_chest.ts` 30 行为主体 | `ItemStack { itemId, count }`,`CHEST_SLOTS` 档数闸与件数上界两道闸 | 要:档数含义要重定(语义裁决) |
| 地面物品 / 掉落 | `GroundItem { id, x, y, count }`(`mobs/behaviors.ts:46`);`groundItemId` 读点 6 处;`spawnItem` 11 + 1 处调用 | 地面堆没有实例信息;`forgeAlchemy` 往里压 `{ id: -1 }` 占位 | 要:`mobs/**` 是车道 C 独占,只提需求 |
| 居民库存 | `npc/npc_live.ts:148、469`、`livingworld_types.ts:96` | 只经悬赏板出口;`NpcInventoryRow.meta` 是现成的实例引用位 | 本期不扩大,不动 |
| 下行与客户端 | `ws_server.ts:1608-1624`;`client/src/net/session.ts:235-239`;`client/src/ui/inventory.ts` 548 行 | `{ t:'inventory', items: Record<id, 件数>, capacity[, names] }`,整份 JSON 当指纹;格子按 `itemId` 定位 | 要:格子由「按 id 固定槽位」变成「按实例列表排布」 |
| 落库 | `db/repo.ts:837-889`(`ai_item_instances`,生产零写入)、`room.ts:5491-5518`(按件账 + 总量账同行,`$total` + 数字键) | `EquipSlot` 七值与 `AlchemyCategory` 不同源 | 要:沿用「串尾追加、不升 `$v`」的先例 |

一个必须写明的语义难点:内容层 `itemId` 目前同时承担「配方输入」「掉落」「悬赏要求」「热键」的身份。一切按实例之后,这些场景都变成**两层语义:按类型 id 匹配、按实例 id 消耗**,选件规则见下。

### 候选方案比较(D1 已裁「一切按实例」;B 只作对照,**不替用户换成 B**)

- **A**:模型与物理形态都是每件一个实例。账本变成 `Map<instanceId, 实例>`,材料实例只有 `{ i, d }`,装备实例另带稀有度 / 属性 / 词条 / 外观。
- **B**(valaudit 推荐、用户未选):装备按实例,材料仍按 id 堆叠。
- **C**(A 的模型 + 号段编码):模型上仍是每件一个实例(每件有唯一实例号,可被指认、可被单独消耗),编码时把「实例号连续、内容 id 相同、无实例级状态」的一段写成 `{ d, s, n }`;装备永远逐件一行。C 不是 B:B 的材料没有身份,C 的材料有身份。

体量读数来自合成背包(材料种类数、装备件数、词条数是探针设定,不是线上分布;没有线上存档可读)[我跑了,探针 p2,每格迭代 4000 次,种子 20261210]:

| 场景 | 形态 | 下行帧字节 | 每次指纹 µs | 8 人 5Hz 每秒 ms |
| :-- | :-- | --: | --: | --: |
| Lv.1 满包(160 件 / 20 种 / 装备 3) | B / A / C | 656 / 3198 / 962 | 7.4 / 39.2 / 6.5 | 0.30 / 1.57 / 0.26 |
| Lv.15 中段(300 / 40 / 10) | B / A / C | 1862 / 6633 / 2485 | 19.7 / 79.4 / 16.9 | 0.79 / 3.18 / 0.68 |
| Lv.30 满包(740 / 60 / 30) | B / A / C | 4813 / 16948 / 5762 | 43.9 / 120.0 / 39.5 | 1.75 / 4.80 / 1.58 |

| 维度 | A 物理逐件 | B(对照) | C(A 模型 + 号段编码) |
| :-- | :-- | :-- | :-- |
| 满足 D1 | 满足 | **不满足** | 满足(模型层) |
| Lv.30 满包落库行 | 16932 字节 | 539 字节(现状) | 5745 字节 |
| 100 人满包内存(堆增量,量级) | 4.91 MB | 不适用 | 0.34 MB |
| 改动面(按 grep 估,`[推断]`) | 约 35 个文件、1800 行 | 约 15 个文件、700 行 | 约 38 个文件、2100 行 |
| 存档 | 沿用 `$v:1`,串尾追加 `$i`(照 `$m` / `$q` 先例,WS-FND-320 钉了不升 `$v`、旧读者跳过未知 `$` 键) | 同左(只写装备) | 同左;旧存档的 `{ id: count }` 正是号段的特例 |
| 协议 | 旧客户端读不到 `items` ⇒ **过渡期必须双发 `items` 与新帧** | 同左,另加 `equips` | 同 A,另需号段解码 |
| 背包 UI | 格子按实例列表排布 | 材料格不变,装备另列 | 材料格仍按 id 合并显示(号段天然聚合),装备逐件 |

解读:

1. **算力不是 A 的拦路虎**:最差一格(Lv.30 满包)每次指纹 120 µs,8 人 5Hz 折算每秒约 4.8 ms [我跑了 + 推断]。没验到:`inventoryOf` 里逐 id 读账的那部分在实例化后的代价。
2. **A 的代价在带宽与落库体积**:满包下行帧 16948 字节,而指纹是整份比较,采集 +1 也重发整帧;落库行 16932 字节 / 人。C 把下行压回 B 的 1.2 倍,落库为 B 的 10.7 倍。
3. **C 成立的前提是「材料没有实例级状态」**。一旦将来给材料加新鲜度 / 耐久 / 来源,号段要在那一件上拆开,编码退化成 A,模型不用改。S3 里 740 件只有 60 种材料,同质度高;若背包里主要是不同的奇物或装备,C 退化成 A,体积与 A 相同。
4. 我的倾向:**C**(见待裁决 1)。

### 建议改法

#### 一、期 0:纯计算层(补丁已写,默认关闭)

**冻结层 `shared/types/alchemy.ts`(需要走 CR;只加可选字段与类型,旧存档与旧读者读到无新键的形状不变)**:

- 新类型 `AffixEffectTarget = 'atk' | 'def' | 'agi' | 'hp' | 'util'`、`AffixEffect { name, target, pct }`、`ItemLook { icon_ref?, palette_seed? }`。
- `RolledStats` 加可选 `agi?: number`、`affix_fx?: AffixEffect[]`(与 `affixes` 逐条对应;**`affixes` 保持 `string[]`**,不改成对象数组,因为 WS-06 / WS-FND-06 钉了它的条数与池长)。
- `ItemInstanceStats` 加可选 `value?: number`(统一价值)与 `look?: ItemLook`(外观留位,本期无生产消费者)。

**`attributes.ts` 新增(第 8b 节)与 `rollStats` 的 `itemModel` 分支**:

- `RollRequest.itemModel?: { category: string }`,`ForgeRequest.itemModel?: boolean`。**不传 = 旧路径,输出与随机数消耗逐位不变**。
- 档位:`TIER_TARGET_SHARE = [0.55, 0.30, 0.12, 0.03]`,`rollTierByShare(rng)` 恰好 1 次 rng。越稀有越少,且最高档必须为正,否则永久不可达。
- 绝对区间:`TIER_SUM_RANGE = [[30,240],[280,480],[560,880],[1000,1500]]`,是 `atk + def + agi` 的闭区间整数。相邻档「下档上界 → 上档下界」的比值为 1.167 / 1.167 / 1.136,**必须 ≥ 1.12**,这是价值单调的算术前提。
- 装备类别:`isEquipCategory` 恰为武器三类 + 帽子,**其余与未知类别一律非装备**(fail-closed:认不出就不发属性)。
- 点数:`rollEquipPoints(category, tier, rng)` 在该档区间内均匀取总和,再按「类别基准权重 × 实例扰动(±35%)」用最大余数法拆成 atk / def / agi 三个整数,**总和恰好等于抽到的值**。基准权重 `[atk, def, agi]`:近战 0.70 / 0.12 / 0.18;远程 0.66 / 0.06 / 0.28;法杖 0.62 / 0.08 / 0.30;帽子 0.08 / 0.66 / 0.26。类别只决定拆分方向,总和只由档位决定。`hp / impulse / util` 由点数派生,系数沿用现行算法(`HP_MUL / DEF_MUL`、`IMPULSE_BASE + atk × IMPULSE_MUL`、`min(UTIL_CAP_PERCENT, agi × UTIL_MUL)`)。
- 词条:`AFFIX_POOL` 不改;另立 `AFFIX_EFFECTS`(词条 → 目标属性,16 条全覆盖)与 `AFFIX_PCT_CAP = [3, 5, 8, 12]`(每条词条掷 `[1, 上限]` 个百分点,表示该属性 +pct%,**消费方读取时乘上,不烘进 `rolled` 的基础点数**)。化学反应词条没有独立效果表,取其 `weightShift` 最大正分量对应的属性(冲量映射到敏捷)。与转生重铸的 `REBIRTH_AFFIX_POOL`(WS-10 钉了 14 条)是两张表,**不许合并、不许共用**。
- 价值:`itemValueOf(category, tier, rolled)`。装备 = `round(atk+def+agi 之和 × 类别系数 × (1 + min(0.12, 0.0025 × 词条百分点和)))`,类别系数近战 1.00 / 远程 1.05 / 法杖 1.10 / 帽子 0.95;非装备(含未知类别)按档位查表 `[40, 120, 300, 700]`,不读属性。**承诺只有一条:同类别下,任何低档物品(含满词条、含反应多出的一条)的价值严格小于任何高档物品(不含词条)**。跨类别的系数交叠不承诺。
- 非装备(`PRANK_TOY` / `CONSUMABLE` / `TRAP_GADGET` 与未知类别):走 `itemModel` 时 `rolled` 全 0、`affixes` 与 `affix_fx` 为空数组,含化学反应命中的情形。内容表材料条目本身不带任何属性字段(判据钉)。

**新路径的随机数消耗顺序(契约,写进 `attributes.ts` 头注释)**:ε → 化学反应 → 档位(1 次)→ 词条抽取(非装备 0 条)→ 词条幅度(每条 1 次)→ 装备点数(权重扰动 3 次 + 总和位置 1 次)。前两段与旧路径相同,新增消耗全部排在它们之后。**新路径下 `breakdown.tier` 是抽到的档位,`quality.q` 仍是 Q,二者不再有函数关系**。

**顺手订正两条过期注释**(`attributes.ts` 里 `QualityBreakdown.sLogic` 与 `lvProf` 的区间注释:原写 `[0.60,1.30]` 与 `[0,30]`,代码常量实为 `S_LOGIC_MIN..MAX = [0.80,1.50]` 与 `PROF_MAX_LEVEL = 10`,按 AGENTS.md「注释与现实不符当轮改正」)。

**本 CR 不动**:`FORGE_TIER_STAT_BONUS = [0,1,2]`(秘宝与神来之笔在战斗加成上同档,归 `combat/`)、`RARITY_LABEL` 的词条条数表(WS-06 / WS-FND-06 钉死)、`REACTION_RULES`、`AFFIX_POOL`。

#### 二、期 1 起:账本实例化(只写设计,不写补丁)

- **实例号**:每件一个唯一实例号;材料实例只有 `{ i, d }`,装备实例带 `{ i, d, r, st(atk/def/agi/hp/impulse/util), fx, look? }`。
- **编码**:见待裁决 1。若取 C,材料按号段 `{ d, s, n }` 存、装备逐件存。
- **落库**:`users` 行的背包账沿用 `$v:1`,在串尾追加 `$i`;读到无 `$i` 的旧存档 ⇒ 按 `itemCounts` 明细懒铸号段。旧代码读新串 ⇒ 跳过 `$i`,按 `itemCounts` 明细读回,**装备实例丢失、材料无损**(尚无装备实例时无损)。
- **`itemCounts` 降为派生视图**:期 1 的验收口径必须是「现有背包类套件(WS-FND-129 / 163 / 197 / 273 / 320)**一个不改期望就全绿**」,否则就是放水。
- **下行**:过渡期双发 `items`(旧客户端)与新帧;新帧只在实例级内容变化时才重发。
- **选件规则(按 id 匹配、按实例消耗时多件可选)**:取 `(价值升序, 实例号升序)` 的第一件 [推断,设计提案]。玩家永远先交出最便宜、最早入包的,不会误交一件神来之笔;同价值同批次取实例号小者,保证两次读账顺序一致(`authoritativeItemIds` 现在按 id 升序「定序」是为了同一件事,见 `room.ts:5457-5469`)。**装备类不自动作为「材料」被选中**,除非动作报文显式点名实例号(防止悬赏要 1 件剑时把最好的那把扣掉)。
- **名字表**:`names`(WS-FND-262 / 275)的键从 id 变成实例,或另给「类型 id → 名」表;**不许新增 `net → alchemy` 边**(WS-FND-275 钉了 `room.ts` 不 import `alchemy/**`)。

### 新判据

| 编号 | 文件 | 断言数 | 钉什么 |
| :-- | :-- | --: | :-- |
| WS-FND-665 | `tests/WS-FND-665-item-tier-share.test.ts` | 4 | 目标占比四档皆正、严格递减、和为 1;`rollTierByShare` 10 万次各档在 5σ 内且最高档 ≥ 1000 件;**降级链(`checkGate → degradeGenerate → rollStats`)3 万次配方神来之笔可达**且各档贴近目标 0.02;真 `forge()` 入口开关透传(配方 101+112 降级为 `WEAPON_MELEE`,实例带 `value`,`rolled` 带 `agi` / `affix_fx`;不传时无新键) |
| WS-FND-666 | `tests/WS-FND-666-equip-points.test.ts` | 6 | 区间表自洽(整数端点、递增、相邻档缺口比 ≥ 1.12);4 类 × 4 档 × 400 次总和落区间、三项非负整数、分配 ≥ 300 种;同材料同类别 600 次 `rollStats` 同档内总和落区间、分配与词条不全相同;类别只定方向(近战攻 > 帽子攻,帽子防 > 近战防,法杖敏捷 > 近战敏捷);`hp / impulse / util` 派生系数;坏档位与非装备类别 |
| WS-FND-667 | `tests/WS-FND-667-nonequip-zero.test.ts` | 3 | `isEquipCategory` 恰为四类、未知类别 fail-closed;非装备三类 × 300 种子数值全 0、词条为空、`breakdown.affixTarget` 为 0,且种子覆盖化学反应命中(> 100 次);内容表材料条目不带属性字段 |
| WS-FND-668 | `tests/WS-FND-668-affix-value-mono.test.ts` | 10 | 效果表覆盖 16 条词条且目标合法、幅度上限严格递增;每条词条带数值且幅度 ∈ `[1, 该档上限]`;价值函数端点穷举与 3000 次蒙特卡洛同类别单调;词条贡献封顶且不超过 12%;非装备价值按档递增且不读属性;反应词条目标属性逐条钉;价值公式与类别系数(手算值 480 / 504 / 528 / 456);`index.ts` 再导出与 `attributes.ts` 同一引用 |
| WS-FND-669 | `tests/WS-FND-669-roll-legacy-bitwise.test.ts` | 4 | **回归守卫**:不传 `itemModel` 时 240 组入参的完整输出 sha256 = `f3add0de…c861157` 与基线快照逐位相同;旧路径 `rolled` 不出现 `agi` / `affix_fx`;旧路径抽完一次后同一个 rng 的下一个值与基线一致(`0.14525072439573705`) |

合计 27 条断言。**基线拷贝(`cp -a /tmp/itemcr_base /tmp/itemcr_red`,没有往基线里放文件)上的读数** [我跑了]:

| 套件 | 基线拷贝 | 树 |
| :-- | :-- | :-- |
| 665 | 0/4 通过 | 4/4 通过 |
| 666 | 0/6 通过 | 6/6 通过 |
| 667 | 1/3 通过 | 3/3 通过 |
| 668 | 0/10 通过 | 10/10 通过 |
| 669 | 4/4 通过(回归守卫,基线本来就绿,没有「基线红」可贴) | 4/4 通过 |

红的性质要分清:665-1/2、666-1/2/4、667-1、668 全部是「缺少导出」,证明的是符号不存在,不是行为错。**真正钉行为的基线红只有三条**,原文:

- `665-3 … — 降级链下神来之笔必须可达,实得 0 / 24427`
- `666-5 … — WEAPON_MELEE agi 应为非负整数,实得 undefined`
- `667-2 … — PRANK_TOY 的 breakdown.affixTarget(词条目标条数)应为 0,实得 2 期望 0 / 实际 2`

其余行为的牙由下面的变异证明。

### 变异结论

脚本 `itemcr_mutate.py`(由 `walk_mutate.py` 复制改名,原件未动),48 个变异覆盖 `attributes.ts` 与 `index.ts`:

- 纪律:树整份拷到 `/tmp/itemcr_mut`;48 个锚点各命中 1 次(`--check` 已核);W00 无变异对照 5 个套件全绿;每个变异还原后 sha256 与注入前一致(脚本内置核对)。
- 首轮:**被抓 46、存活 2** [我跑了]。存活的 M46(实例 `value` 用错类别)是真缺口:665-4 原先用的配方 112+126 降级后是 `TRAP_GADGET`(非装备),真类别与错类别结果相同。修法:改用 101+112(降级为 `WEAPON_MELEE`),并加「该配方必须降级为装备类」的前置断言,防止配方将来悄悄退回非装备而让判据失去分辨力。
- 终轮:**被抓 47、存活 1** [我跑了]。存活的 M29(去掉「反应名覆盖末位」的 `affixes.length > 0` 守卫)经读码判为**等价变异**:无守卫时只是给一个随后被 `rollItemModelStats` 丢弃的空数组写了名为 `-1` 的普通属性,可观察输出逐位相同。该守卫保留的理由是让「非装备词条数为 0」这个前提在读代码时一眼可见;若更看重最小改动,可删,不影响任何判据。
- 局限:`shared/types/alchemy.ts` 只有可选字段与类型,运行时被擦除,套件抓不到它的变异,由 `tsc` 口径验证;统计性断言(665-2、665-3、666-3、668-4)种子固定所以可复现,但对「占比偏 2%」这个量级的偏移没有测(打 9 折的 M03 被抓)。

### 牵动面回归与门禁读数

[我跑了]

- `tsc`:257,基线 257,与基线 diff 0 行(首次是 258:`WS-FND-669` 里 `RolledStats` 直接断言成 `Record<string, unknown>` 被拒,是本车道新增文件引入,已改成经 `unknown` 转换后消除)。
- `WS-FND-244`(模块边界):9/9 通过。8 个改动 / 新增文件的 CR 计数全为 0。判据常量一个未动,无新依赖、无新目录、无新增跨目录 import。
- 相邻套件在树上逐个跑:`WS-06` 64/64、`WS-10` 102/102、`WS-FND-06` 96/96、`08` 16/16、`31` 8/8、`109` 8/8、`152` 15/15、`248` 72/72、`253` 27/27、`259` 28/28、`262` 22/22、`275` 16/16,合计 474 条全部通过,没有红,不需要到基线副本对账。
- **没跑**(故意):`WS-FND-129 / 163 / 197 / 273 / 320`(背包账、落库、下行、悬赏、存档兼容)。补丁不碰账本,跑它们没有信息量;它们是**期 1 之后才会红的牵动面**。也没跑全仓 `verify --all`。
- 补丁可复现性:在基线文件副本上 `patch -p1 < itemcr.patch` 干净应用,8 个文件与树逐字节一致。

### 新模型的实测分布(回填值)

[我跑了,探针 p6,门禁通过 325254,装备四类 215114,种子 20261212]

- 各档占比(分母含非装备,因为非装备也抽档):凡品 54.90%、奇巧 30.01%、秘宝 12.04%、神来之笔 3.05%(现状降级路径 0)。
- 各档总和实测:凡品 `[30, 240]` 均 135.2;奇巧 `[280, 480]` 均 380.1;秘宝 `[560, 880]` 均 719.3;神来之笔 `[1000, 1500]` 均 1249.6。四档实测最小与最大恰为区间端点。
- 装备 `atk+def+agi`:均 312.88,p10 = 68,p50 = 221,p90 = 693,p99 = 1331。价值:均 334.6,p10 = 71,p50 = 232,p90 = 748,p99 = 1484,最大 1807(理论上限 1500 × 1.10 × 1.12 = 1848)。
- **口径陷阱**:现状的 356.57 是 `atk+def`(没有敏捷)。新模型同口径 `atk+def` 均值只有 **228.03**,是现状的 0.64 倍(p10 49 对 142、p50 162 对 318、p90 501 对 632、p99 971 对 956),即**高档持平、中低档明显偏弱**。战斗只读 `atk / def`,`agi` 与 `affix_fx` 在本补丁里没有消费者,所以若直接开启并让产物入战斗,**战斗可见强度平均降约 36%**。补丁默认关闭、不影响现网,但这是待裁决 2。
- 新模型装备价值 p90 = 748 已超过内容表任何材料(max 720)。商店 / 悬赏定价口径(valaudit 缺口⑥)本 CR **只提供 `itemValueOf`,不接消费者**;接不接、怎么换算归 `quests/**` 与商店所在车道。

### 风险与回滚

| 风险 | 说明 | 缓解 / 回滚 |
| :-- | :-- | :-- |
| 冻结层字段 | `RolledStats` / `ItemInstanceStats` 加字段要走 CR | 全部可选,旧存档与旧读者按「无该键」读;revert 一个提交即回 |
| 期 0 默认关闭 | `itemModel` 路径目前没有任何生产调用者 | 合入后行为零变化;开关是 `ForgeRequest.itemModel`,关掉即回到旧路径 |
| 区间 / 占比 / 系数是 `[推断]` | 判据只钉不变量(递增、不重叠、缺口比 ≥ 1.12、和为 1、占比为正且递减),不钉具体数字 | 整体乘常数不破坏任何判据;调整后重跑探针 p6 |
| 战斗强度偏弱 | 见上文口径陷阱 | 待裁决 2;开启前先校准 |
| 期 1 账本改造 | `applyInventory` 汇点 16 个文件;箱子档数语义要重定;客户端格子定位要改 | 验收口径「既有背包套件不改期望全绿」;回滚到旧代码时 `$i` 被跳过,装备实例丢失、材料无损 |
| C 的前提 | 材料没有实例级状态 | 一旦材料要带状态,号段在那一件上拆开,编码退化为 A,模型不用改 |
| 同名陷阱 | `AFFIX_POOL`(炼金,16 条)与 `REBIRTH_AFFIX_POOL`(转生,14 条)是两张表 | 判据 668-1 只覆盖炼金表;不许合并 |
| 统计性判据 | 665-3 / 666-3 / 668-4 的阈值(0.02 容差、最高档样本 ≥ 20)是本车道定的,不是用户给的 | 种子固定,可复现;阈值可由裁决调整 |

### 落地清单(分期;每期可独立合入、可独立回滚)

| 期 | 内容 | 主要文件(所有权) | 玩家屏幕上多了什么 | 回滚 |
| :-- | :-- | :-- | :-- | :-- |
| 0 | 冻结层 CR 获批后合入纯计算补丁与判据 665 到 669,`itemModel` 默认关 | `shared/types/alchemy.ts`(CR)、`server/src/alchemy/**` | 无 | revert 一个提交 |
| 1 | 账本实例化(编码 C 或 A),`itemCounts` 降为派生视图;落库串尾 `$i`;下行双发 | `server/src/net/room.ts`、`server/src/db/repo.ts`、`ws_server.ts`(车道 A) | 无(行为等价期):派生视图与旧账逐项相等 | 回滚到旧代码,`$i` 被跳过 |
| 2 | forge route 打开 `itemModel`,产物按实例入账;`ai_item_instances` 的去留(待裁决 4) | `forge_jobs.ts`、`use_alchemy_furnace.ts`、`world_sim.ts` | 同配方两件奇物可区分;降级路径能出神来之笔 | 关开关回旧路径,已产出实例保留 |
| 3 | 消费方改「按类型匹配、按实例消耗」:悬赏托管 / 合成 / 箱子 / 地面物品;选件规则落地 | `net/actions/**`、`quests/**`、`mobs/**`(车道 C 独占,只提需求) | 交悬赏、合成时不会误扣最好那件 | 每个消费点独立提交 |
| 4 | 客户端背包按实例排布并显示属性 / 词条;战斗接 `agi` 与 `affix_fx`;按实测校准区间表 | `client/src/ui/**`(车道 D)、`combat/**` | 看得见属性与词条;战斗里敏捷与词条有效 | 客户端按新帧有无降级显示 |
| 5 | 外观(`look`)接入 icon 流水线 | `alchemy/pixel_icon.ts`、`client/src/stage/**` | 同款不同本质的物品外观也能区分 | 忽略 `look` 字段 |

硬依赖 [推断]:期 2、期 3 依赖期 1;期 4、期 5 依赖期 2;期 0 不依赖任何期,可先合。期 1 风险最集中。

### 待裁决

1. **账本编码:物理逐件(A)还是 A 模型 + 号段编码(C)。** 倾向 **C**:模型上仍满足 D1(每件有身份),下行与落库体积压回 B 的 1.2 倍与 10.7 倍(A 是 3.5 倍与 31 倍),代价是多一层号段解码,以及「材料无实例级状态」这个前提。选 A 则实现更直白、体积最大。
2. **区间表量级:是否整体上调使 `atk+def` 与现状持平。** 选项:(甲)整体乘约 1.56;(乙)保持,等 `agi` 接战斗那一期(期 4)再校准;(丙)把 `agi` 一部分折回 atk / def(与 D2「敏捷走 CR 加字段」冲突,不选)。倾向 **乙**:区间表是一组常量,判据不钉具体数字,整体乘常数不破坏任何判据;期 0 默认关闭,不影响现网。
3. **词条数值的载体:平行字段 `affix_fx`(补丁采用)还是把 `affixes` 改成对象数组。** 倾向**平行字段**:WS-06 / WS-FND-06 钉了 `affixes` 的条数与池长,改类型会牵动更多旧判据,而 `server/src` 与 `client/src` 里 `affixes` 零读者,两种做法的运行时代价相同。
4. **期 2 的落点:`ai_item_instances` 继续零写入,实例只进账本 `$i`;还是启用 `ai_item_instances` 表。** 倾向**只进账本 `$i`**:该表的 `EquipSlot` 七值与 `AlchemyCategory` 不同源,且与背包账是两份账,双写要多维护一条漂移路径。 **12-14 用户已裁:B 启用 `ai_item_instances`(与上面的倾向相反)。** 含义:期 2 不再是「该表零写入、实例只进账本 `$i`」,要给这张表建写入路径;上面写的两条代价(`EquipSlot` 与 `AlchemyCategory` 不同源、与背包账两份账的漂移)现在由实现来承担,怎么处理还没定。它与 `CR-DRAFT-REPO-ALCHEMY-DEADPATH` 的 D3(改 `schema.sql`)牵在同一份 schema 上,实现前要一起核对。
5. **目标占比 0.55 / 0.30 / 0.12 / 0.03 与各档区间端点。** 这些是 `[推断]`,依据是「稀有度越高越少」的最小解读与现状分位对齐。不影响判据,影响手感;请按产品意图调。

## 附录 A:本车道改动文件

| 文件 | 行数 / 改动 | 合入? |
| :-- | :-- | :-- |
| `docs/CR-DRAFT-ITEM-INSTANCE.md`(本文件) | 新增 | **合入** |
| `shared/types/alchemy.ts` | +23(只加可选字段与类型) | 否(预览) |
| `server/src/alchemy/attributes.ts` | +245 / -14 级(`git diff --stat` 三个文件合计 267 增 14 删) | 否(预览) |
| `server/src/alchemy/index.ts` | 13 行 | 否(预览) |
| `tests/WS-FND-665-item-tier-share.test.ts` | 115 行 | 否(预览,随期 0 合入) |
| `tests/WS-FND-666-equip-points.test.ts` | 163 行 | 同上 |
| `tests/WS-FND-667-nonequip-zero.test.ts` | 80 行 | 同上 |
| `tests/WS-FND-668-affix-value-mono.test.ts` | 217 行 | 同上 |
| `tests/WS-FND-669-roll-legacy-bitwise.test.ts` | 97 行 | 同上 |

## 附录 B:复现命令

```
# 基线拷贝上跑红(不往 /tmp/itemcr_base 里放文件)
cp -a /tmp/itemcr_base /tmp/itemcr_red
cp tests/WS-FND-66[5-9]-*.test.ts /tmp/itemcr_red/tests/
cd /tmp/itemcr_red && /opt/node24/bin/node tests/WS-FND-665-item-tier-share.test.ts

# 树上跑绿
cd /root/review/wt/itemcr && /opt/node24/bin/node tests/WS-FND-665-item-tier-share.test.ts

# 补丁应用到基线文件副本
patch -p1 < /root/review/.tools/itemcr.patch

# 变异
python3 -I /root/review/.tools/itemcr_mutate.py --check
python3 -I /root/review/.tools/itemcr_mutate.py

# 探针(需先设 NODE_OPTIONS 指向 tsx 的 preflight 与 loader)
/opt/node24/bin/node /root/review/.tools/itemcr_probe_src/p1_degrade_q.mts
```

## 附录 C:没验到

- 没有线上存档,背包构成(种类数、装备件数、词条数)是合成数据,p2 的读数只说明量级与相对比例。
- 没量 `inventoryOf` 里逐 id 读账在实例化后的代价;没验 8 人以上的并发。
- 没跑期 1 才会红的背包类套件,也没跑全仓 `verify --all`。
- 没做真浏览器取证,没核生产环境变量(生产里 forge route 不传 `lvProf` 与露水,是读码结论)。
- `WS-FND-248 / 253` 的内部判据只看了题头,回归阶段全跑绿,未逐条读。
- 没量化「同款不同本质」在战斗里的体感差异:`hp / impulse / util / agi / affix_fx` 当前都没有战斗消费者。
