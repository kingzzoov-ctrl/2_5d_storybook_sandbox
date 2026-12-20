# CONTENT-PLAN —— 晨曦群岛故事与内容扩编的落地计划(设计稿,尚未落地)

> 车道:`lane/story`(基底 `7986520`)。**只写文档**:不改代码、不改 `shared/**`、不 commit。
> 配套:`docs/STORY-BIBLE.md`(讲什么故事)、`docs/STORY-CR-DRAFT.md`(要不要走冻结层 CR)。
> 标注约定:**读码** = 我读了源码,括号给 file:line;**我跑了** = 我在本树只读地跑了 grep / sed / 一次性 node 小脚本;**推断** = 由前两者推出,没有直接验证;**没验到** = 明确没有证据,汇总在 findings 末尾。
> 出处缩写:`OW` = `shared/world/overworld.ts`;`NPC` = `server/src/npc/overworld_npcs.ts`;`DEFS` = `server/src/npc/defs.ts`;`TALK` = `server/src/net/actions/npc_talk.ts`;`REPO` = `server/src/db/repo.ts`。
> 符号:`P` 序章;`C1`~`C8` 第一至八章;`F` 终章;`X` 跨群系链;`m1`~`m3` 小主线三步;`s1`~`sN` 支线。差事 id 一律 `quest_<群系>_<名>`,长度 ≤ 64(`REPO:2036` 起的账本键长上限,读码)。

---

## 0 总览

【读码】运行环境:本机 node 22 不能直接跑 `.ts`,探针只能用 `/opt/node24/bin/node --no-warnings`;树内没有 `node_modules`,所以本稿没有跑任何判据,所有「会红 / 不红」都是读码推断。

五个约束的结论(细节见右列章节):

| # | 约束问题 | 结论 | 证据 | 详见 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | 新增 NPC 要动哪、能否绕开冻结层 `NPC_SPOTS` | 16 位走**第二份静态名册 `STORY_NPCS`**,站位另开 server 侧表;`OW` 与 `OVERWORLD_NPCS` 一个字不动,**不需要 CR** | 读码 `NPC:314` 缺站位加载即抛、`WS-FND-195:129` 钉 `NPC_SPOTS` 键集等于 `OVERWORLD_NPCS` id 集、`index.ts:523` 装配点 | §1、§6、§9、`STORY-CR-DRAFT` |
| 2 | 多差事怎么与单槽 `NpcDef.quest` 兼容 | `questsOf(npc) = [quest, ...extraQuests]`,`quest` 原样保留为首件,**下行 NPC 帧与客户端零改动**;额外差事来自 `story_quests.ts` 覆盖表 | 读码 `DEFS` 单槽、`delta.ts:1282-1450` 一人一槽、`TALK:132` `knownQuestIds` | §6、§8 |
| 3 | 主线加章 | **章 = 差事前置图**,完成态全部派生自 `$q`;不进 `mainline.ts`、不加第七步 | 读码 `mainline.ts` 六步、`mainline_wiring.ts` 账本是内存 Map(G30);`WS-FND-311` 逐字节钉 `progress=2/6` | §4、§6 |
| 4 | 世界形态多样化 | 几乎所有地貌改动都在 `OW` / `landmarks.ts`,**必须走 CR**;第一波只做 server / 客户端能做的部分 | 我跑了地貌探针:草甸、河谷、竹林、绿洲、甜点、遗迹 90% 以上是平地;读码 `landmarks.ts` 空号 778..799 | §10、`STORY-CR-DRAFT` |
| 5 | 与悬赏板分工 | 剧情 / 教学 / 小主线 = 静态差事(进 `$q`,不过期);重复、短时、经济流动 = 悬赏(程序生成,40 分钟过期) | 读码 `bounty_*.ts`、`dynamic_quest.ts`、`TALK` 差事账 | §3 末 |

【推断】本稿所有新内容都按「**不动冻结层、不动在跑车道文件**」设计;凡必须碰 `index.ts`、`net/room.ts`、`quests/**`、`db/**`、`world/archive.ts`(g35save)或 `boot.ts`、`stage/**`、`ui/**`、`action_entry.ts`、`main.ts`(g37visual)的步骤,一律在 §9 标「等某车道合入后再开」。

---

## 1 新增 NPC 表(沿用圣经 §8 的 16 位)

### 1.1 装配方式(读码 + 推断)

1. 【读码】`OVERWORLD_NPCS` 的 19 行靠 `NPC_SPOTS[id]` 取站位,缺站位在模块加载时 throw(`NPC:314`);`WS-FND-195` 还钉了 `length===19`(127)、id 去重(128)、`NPC_SPOTS` 键集合与名册 id 集相等(129)。所以新居民**不能**进这份名册,也**不能**往 `NPC_SPOTS` 加键(冻结层,走 CR)。
2. 【推断】新建 `server/src/npc/story_npcs.ts`:导出 `STORY_NPCS: readonly NpcDef[]`(第二份名册,字段同 `NpcDef`)和 `STORY_NPC_SPOTS: Record<id, {x,y}>`(server 侧站位表)。装配时用 `overworldCell` + `walkableFrom` 自检每个站位:格子必须无物件、可走、区正确、距任一旧站位 ≥ 4,不合格即抛错(与 `NPC:314` 同风格)。
3. 【读码】`index.ts:523` 现为 `setActiveNpcs(OVERWORLD_NPCS)`;改成 `[...OVERWORLD_NPCS, ...STORY_NPCS]` 即可让 `allQuests / questById / missingItemIds`(由 active 名册派生,`DEFS`)认得新差事。`index.ts:559/562/565` 的 `createNpcLive(..., OVERWORLD_NPCS, ...)` **不动**。这一行属 g35save 的文件,**等其合入后再开**。
4. 【读码】`nearbyNpc`(`TALK:205-252`)在宿主挂了活居民时只认 `wireCache`,不挂才走 `npcAt`;静态居民不在 `wireCache` 里,需要在 `TALK` 补约 6 行「静态名册兜底」(`TALK` 不在 g35save / g37visual 的独占清单)。`NPC_TALK_RADIUS=2.5`。
5. 【读码】客户端 `planNpcSprites` 按 `characterAtlasId(n.id)`(31 进制哈希取模,六张脸 801..806)取图,新居民**客户端零改动即可显示**(`boot.ts:521-535`)。
6. 【推断·副作用】新居民不进 `createNpcLive`:(a)不占 `LIVING_NPC_MAX_ACTIVE=24`(内核按 id 字典序取前 24 位,新名字夹进来可能把旧居民挤成「留在 home」);(b)不加重 `POPULATION_FULL` 繁衍上限;(c)**站桩不走动**;(d)**不发悬赏**(提案器从活居民库存挑报酬)。若将来要进活态内核,最多再容 5 位(24 − 19),见 §10 待裁。

### 1.2 16 位新居民(站位是候选,我跑了 `story_probe2`:obj 空、可达、区正确;落地时必须配「站位格仍合格」判据)

| id | 名字 | 章 | 候选站位 | 人设一句话(【新设】,台词仍须恰三句且互异,persona 含自己名字且 > 60 字) | 差事形态 |
| :--- | :--- | :-: | :--- | :--- | :--- |
| `npc_postman` | 邮差·鸽哨 | P、X | (250,247) 镇 | 背着鼓鼓的信包满镇跑,总把收件人和寄件人说反,还自称岛上消息最灵通 | `relay` 为主(捎话到各营地),序章 2 件 + 跨群系链起点 |
| `npc_painter` | 画师·阿绘 | P | (265,243) 镇 | 抱着《彩虹画集》写生,说岛上颜色「对不上」,说话爱用颜色打比方 | `show` + `report`,序章小主线 m1、m3 |
| `npc_watchman` | 更夫·梆子 | P、F | (247,268) 镇 | 夜里梆子总差半个音,嘴上不服气,白天爱靠墙打盹 | `relay` + `deliver`,序章 m2 与终章收尾 |
| `npc_shepherd` | 牧羊娃·团团 | C1 | (236,302) 草甸路旁 | 云朵绵羊老原地蹦,他以为是绵羊在跟自己玩,其实是在应「叮」 | `relay` + `show` |
| `npc_meadow_keeper` | 祭坛看守·阿呆 | C1 | (218,306) 草甸祭坛旁 | 守着一座「从来不响」的祭坛三年,靠打盹熬夜,最怕镇长查岗 | `deliver` + `report`,章末 m3 |
| `npc_sluice` | 守闸人·闸伯 | C2 | (147,263) 金穗农庄 | 嘴硬的老头,闸杆拉不动三年也不肯承认是年纪问题 | `deliver` + `report`,章末 m3 |
| `npc_flutist` | 笛手·竹哨 | C3 | (149,152) 听竹小筑 | 清和的学徒,只会吹一支不成调的小曲,那是铃音的第一小节 | `show` + `relay` |
| `npc_fox_cub` | 狐面小童·阿绯 | C3 | (259,135) 绯樱汤屋 | 戴着小面具,一说「我可不是狐狸」尾巴就露出来 | `relay` + `report`,章末 m3 |
| `npc_lamplighter` | 掌灯人·萤叔 | C4 | (163,365) 矿工营地 | 每晚给矿道萤灯添油,怕灯一灭蝙蝠就乱飞 | `deliver` |
| `npc_mushroom_girl` | 采菇人·蘑宝 | C4 | (170,365) 矿工营地 | 专采会弹的蘑菇,为「它们为什么会弹」和岩心吵了三年 | `show` + `relay`(去找岩心) |
| `npc_hourglass` | 沙漏贩·沙沙 | C5 | (385,259) 星沙集市 | 满摊沙漏没一个走得准,仍笑着说「慢半拍才叫悠闲」 | `deliver` + `report`,章末 m3 |
| `npc_cocoa` | 巧克力工匠·可可 | C6 | (279,396) 姜饼糖屋 | 想把巧克力池的流向改回「会唱歌」的那一版 | `deliver` |
| `npc_gingerling` | 姜饼学徒·脆脆 | C6 | (273,391) 姜饼糖屋 | 一个真的、不会跑的姜饼小人,自称巨魔的「小弟」 | `show` + `report`,章末 m3 |
| `npc_starpolisher` | 擦星工·闪闪 | C7 | (383,144) 云海码头 | 每天擦云海的星星,够不着云鲸背上那三颗 | `deliver` + `report`,章末 m3 |
| `npc_tick` | 钟表匠·嘀嗒 | C8 | (367,361) 发条考古营 | 岛上唯一会修发条的人,名字就是第八个音 | `show` + `report`,章末 m3 |
| `npc_lighthouse` | 守塔人·海叔 | F、X | (492,252) 灯塔岛 | 新来的守塔人,爱讲海上笑话,说灯塔第一道光就是起音 | `relay` + `report`,终章收尾 |

### 1.3 站位与风险(我跑了 / 推断)

- 【我跑了】16 个候选站位在探针里全部 obj 空、可达、区正确、距旧站位 ≥ 4.1(**落地后订正**:其中 7 个离旧居民只有 4.12,过得了装配硬线 4、过不了优先线 5.0,L1 已各挪 1 格,实际站位离旧居民 ≥ 5.0,见 §9.0.1);营地内的几处在 `PLATFORM` / `CLIFF` 格上(`sakura_inn (-3,-2)` 为 PLATFORM,`skysea_dock (+3,+2)` 为 CLIFF),可站立。
- 【推断】这些格**不是生成器锁出来的**(旧站位在 `OW:727-731` 被清物件并上锁),地势或撒点一变就可能被占;所以落地车道必须带一条「16 个站位格仍合格」的判据,而不是只信这张表。
- 【推断】新居民一律不改旧居民的任何字段;旧 19 位的 id、名字、站位、台词、差事保持字节不变,是 §8 里旧判据照样通过的前提。

---

## 2 八群系支线与小主线

### 2.0 读表规则(下面所有表共用)

1. 【读码】差事 id 格式 `quest_<群系键>_<后缀>`,总长 ≤ 64(`REPO:2036` 起的账本键长上限)。群系键取 `town / meadow / valley / sakura / cavern / oasis / dessert / skysea / ruins`,跨群系链用 `link`。主线三步后缀固定为 `main1 / main2 / main3`,终章四步为 `finale1..4`。表里「后缀」列写的是去掉 `quest_` 前缀的整串(例:`town_main1` ⇒ id `quest_town_main1`;唯一例外:终章 `finale1..4` ⇒ `quest_finale_finale1..4`),「标题」是玩家看到的差事名。
2. 【推断】kind 四种,语义与数据形状见 §6:`deliver`(交物扣料,既有语义)、`show`(出示不扣料)、`relay`(捎话:A 接、B 交,中途不带物品)、`report`(无物品,前置满足后搭话一次领奖)。
3. 【我跑了 + 读码】需求物选取口径:(a)只取 findings 69 节探针里「该群系格数 ≥ 100」的天然采集物 101..130;稀缺物 115 / 111 / 114 / 110 / 128 / 130 / 109 / 127 / 120 / 117 不做 `deliver` 需求(例外:`show` 且 needCount=1 的 117,全图 54);(b)满足 `WS-FND-195:145` 的「世界存量 ≥ needCount×3」口径(存量数字见 findings 69);(c)`deliver` 不用合成品,避免把「配方可解锁性迭代」(`WS-FND-280`)拖进来。
4. 【读码】谢礼不用 746..754(价值 0、注释写「数值待平衡」,`ITEM:435-441`);谢礼取自配方产物 151 / 152 / 154 / 155 / 156 / 157 / 159 / 160 / 161 / 162 / 163 / 164(`items.ts` 命中行,value > 0)与既有差事用过的 130 / 613 / 117。【没验到】谢礼数量只是建议值,没有量过既有 18 条的 value 比;落地车道第一步用夹具量一遍再定。
5. 【推断】「前置」列:`—` = 只受门约束;`main2` = 同群系 `quest_<群系键>_main2`;「门 A」= `quest_town_main3` 已完成,「门 B」= `quest_cavern_main3` 已完成,「门 C」= 八章 `main3` 全部完成(口径见 §4)。门 B 经 `quest_cavern_main1` 间接含门 A,所以遗迹章的前置只写「门 B」。
6. 【推断】同一居民的差事排成一队,按 §6.3 的排序键出牌(既有 → 主线 → 链 `link_*` → 其余支线,同级按表内出现顺序):既有居民 = `[既有 quest, ...本表该居民的差事]`;新居民 = 本表该居民的差事。**当前差事 = 队里第一件「已接受」者;没有则取第一件「前置满足且未完成」者**(见 §6.3)。所以既有居民的新差事天然排在他自己的旧差事之后,不必在「前置」里写旧差事 id。

### 2.1 序章「晨曦调」(镇)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `town_main1` | 要一点红 | 阿绘 → 阿绘 | show | 121×3 | 160×2 | — |
| `town_main2` | 差半个音 | 梆子 → 镇长 | relay | — | 151×2 | — |
| `town_main3` | 画集第一页 | 阿绘 → 阿绘 | report | — | 164×2 | main1、main2、既有 `quest_first_pick`(木匠) |
| `town_post1` | 汤勺的收件人 | 鸽哨 → 桂姨 | relay | — | 160×3 | — |
| `town_post2` | 写反的名字 | 鸽哨 → 钱串 | relay | — | 151×2 | post1 |

- 【推断】序章是五件:一条三步小主线 + 两条支线(镇区三位老居民里,镇长、桂姨、钱串只做「收信人」,不加新差事字段到他们名下,他们的 `quest` 一个字不动)。
- 【推断】`town_main3` 把木匠的 `quest_first_pick` 放进前置,是为了让序章的「采集」叙事(圣经 §7:对应六步的步 1~3)有一个系统里真实存在的落点;六步状态机本身不读它,也不被它读(见 §4)。

### 2.2 第一章「叮」(草甸)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `meadow_main1` | 蹦蹦绵羊 | 团团 → 团团 | deliver | 118×6 | 151×2 | 门 A |
| `meadow_main2` | 绵羊的歌 | 团团 → 阿呆 | relay | — | 164×1 | main1 |
| `meadow_main3` | 叮,归位 | 阿呆 → 阿呆 | report | — | 162×1 | main2 |
| `meadow_snack` | 守夜小点心 | 阿呆 → 阿呆 | deliver | 121×8 | 164×1 | 门 A |
| `meadow_fire` | 守夜的火 | 阿呆 → 阿呆 | deliver | 101×10 | 151×2 | 门 A |
| `meadow_fence` | 羊圈补一补 | 团团 → 团团 | deliver | 106×8 | 160×2 | 门 A |
| `meadow_awake` | 没睡着,真的 | 阿呆 → 镇长 | relay | — | 163×1 | 门 A |

- 【我跑了】草甸 118 有 3009 格、121 有 820 格、101 有 1030 格、106 有 136 格(+河谷 46),存量远超 ×3 口径。
- 【推断】`meadow_awake` 是个纯逗笑的差事:阿呆让旅人去跟镇长说「我没睡着」。镇长没有 `quest`,只做收信人。

### 2.3 第二章「咚」(河谷)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `valley_main1` | 拉不动的闸杆 | 闸伯 → 闸伯 | deliver | 101×8 | 151×2 | 门 A |
| `valley_main2` | 问问水位 | 闸伯 → 老浆 | relay | — | 160×2 | main1 |
| `valley_main3` | 咚,归位 | 闸伯 → 闸伯 | report | — | 162×1 | main2 |
| `valley_peach` | 蜜桃不上坝 | 老浆 → 老浆 | deliver | 122×6 | 164×2 | 门 A |
| `valley_cake` | 给闸伯的面饼 | 禾子 → 禾子 | deliver | 123×10 | 163×1 | 门 A |
| `valley_pots` | 红黏土瓦罐 | 禾子 → 禾子 | deliver | 107×6 | 160×3 | 门 A |

- 【我跑了】河谷 122 有 389 格、123 有 1151 格、107 有 265 格。
- 【推断】`valley_main1` 的 101 草甸、河谷、镇里都有(镇 7 格),不会因为玩家没去过草甸而卡住。

### 2.4 第三章「铃」(绯樱 + 竹林)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `sakura_main1` | 第一小节 | 竹哨 → 竹哨 | show | 103×4 | 152×2 | 门 A |
| `sakura_main2` | 狐面小童在哪 | 竹哨 → 阿绯 | relay | — | 160×2 | main1 |
| `sakura_main3` | 铃,归位 | 阿绯 → 阿绯 | report | — | 164×2 | main2 |
| `sakura_soak` | 池壁缺块石 | 樱子 → 樱子 | deliver | 109×6 | 162×1 | 门 A |
| `sakura_flute` | 笛身要空心 | 竹哨 → 竹哨 | deliver | 103×8 | 160×2 | 门 A |
| `sakura_tail` | 草编的小尾巴 | 阿绯 → 阿绯 | deliver | 118×6 | 164×1 | 门 A |

- 【我跑了】绯樱区 102 有 849 格、109 有 51 格(全图 51,×3 口径 ⇒ needCount ≤ 17,取 6)、竹林 103 有 1407 格、118 有 396(绯樱)+ 904(竹林)格。
- 【推断】`sakura_main1` 用 `show`(出示不扣料)是为了让竹子留给 `sakura_flute`;竹哨的人设就是「只会吹一支不成调的小曲」,出示竹子是他「对着竹子找音」的动作。
- 【推断】阿绯在圣经里是绯月的分身(圣经 §10-4),`sakura_main3` 的台词必须有一句收尾,不能删。
- 【推断】不给绯衣新增差事,樱子只加 `sakura_soak` 一件:她们已有 `quest_spring_wood` / `quest_seal`(`NPC` 差事表,读码),本章其余只让她们做背景,降低既有居民的队列长度。

### 2.5 第四章「嗡」(溶洞)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `cavern_main1` | 矿道点灯 | 萤叔 → 萤叔 | deliver | 104×6 | 155×1 | 门 A |
| `cavern_main2` | 它为什么会弹 | 蘑宝 → 蘑宝 | show | 124×3 | 162×1 | main1 |
| `cavern_main3` | 嗡,归位 | 蘑宝 → 岩心 | relay | — | 157×1 | main2 |
| `cavern_wick` | 灯芯要亮的 | 萤叔 → 萤叔 | deliver | 116×2 | 155×1 | 门 A |
| `cavern_bounce` | 弹得再高一点 | 岩心 → 岩心 | deliver | 124×6 | 162×1 | 门 A |
| `cavern_ore` | 铜该上桌了 | 铁生 → 铁生 | deliver | 112×8 | 155×2 | 门 A |

- 【我跑了】溶洞 104 有 534 格、124 有 264 格、112 有 116 格、116 有 105 格(全图 116 另见遗迹 51 格);116 ×3 口径允许 needCount ≤ 52,取 2。
- 【推断】`cavern_main3` 是章末差事,**用 `relay`**:蘑宝接、岩心交,岩心在这件差事里不是发布者。所以「参拜」判据取 `cavern_main3` 的账本态,不取岩心身上任何差事。口径与圣经一致,见 §4。
- 【推断】`cavern_main3` 的 `relay` 不需要改岩心的 `quest`:交付点按差事自己的 `to` 字段判,见 §6.2。
- 【推断】`cavern_main1` 的前置是「门 A」,所以门 B(`cavern_main3`)间接含门 A,遗迹章只写「门 B」。
- 【没验到】溶洞是「被一圈山围着只有石阶能进」(圣经 §4.4 / `NPC` 台词),触屏玩家能否稳定通过石阶没验到;§5 有单列。

### 2.6 第五章「沙」(绿洲)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `oasis_main1` | 一把准的沙 | 沙沙 → 沙沙 | deliver | 108×8 | 154×1 | 门 A |
| `oasis_main2` | 借一根长绳 | 沙沙 → 驼铃 | relay | — | 160×2 | main1 |
| `oasis_main3` | 沙,归位 | 沙沙 → 沙沙 | report | — | 164×2 | main2 |
| `oasis_pepper` | 辣到跳脚的汤 | 驼铃 → 驼铃 | deliver | 126×6 | 163×1 | 门 A |
| `oasis_banana` | 肩上的小家伙爱吃 | 阿蛮 → 阿蛮 | deliver | 125×5 | 164×2 | 门 A |
| `oasis_beacon` | 给灯塔岛捎句话 | 阿蛮 → 海叔 | relay | — | 161×1 | 门 A |

- 【我跑了】绿洲 108 有 392 格、125 有 144 格、126 有 557 格;稀缺的 115 曜金矿石全图 7 格,**不做需求物**。
- 【读码】`quest_new_bottles`(驼铃,108×8)与 `quest_banana`(阿蛮,125×3)是既有差事,新差事同料不同量;队列顺序保证新差事排在旧差事之后(§2.0 第 6 条)。
- 【推断】`oasis_beacon` 的收件人海叔是新居民,站在灯塔岛(492,252);栈桥从集市东边出发(`NPC` 台词),玩家要走 103 格栈桥(`OW` 栈桥数,我跑了)。这条是「彩蛋差事」,不在章末链上,不影响 `oasis_main3`。
- 【没验到】灯塔岛栈桥在触屏上的连续行走手感没验到(§5)。


### 2.7 第六章「咕」(甜点)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `dessert_main1` | 池边的柴 | 可可 → 可可 | deliver | 105×8 | 164×1 | 门 A |
| `dessert_main2` | 第二份甜点 | 脆脆 → 脆脆 | show | 121×4 | 162×1 | main1 |
| `dessert_main3` | 咕,归位 | 脆脆 → 脆脆 | report | — | 162×2 | main2 |
| `dessert_jelly` | 会弹的果冻 | 糖霜 → 糖霜 | deliver | 124×6 | 164×2 | 门 A |
| `dessert_runaway` | 跑掉的姜饼人 | 脆脆 → 糖霜 | relay | — | 163×1 | 门 A |
| `dessert_taste` | 尝一口新池 | 可可 → 糖霜 | relay | — | 164×1 | 门 A |

- 【我跑了】甜点 105 有 787 格、121 有 177 格、124 有 295 格,均远超 ×3 口径;甜点 128 粘性皇家蜂蜜只有 40 格,**不做需求物**。
- 【读码】既有 `quest_sweet_wood`(糖霜,105×5 → 613×1)是同料不同量;糖霜的队列 = `[quest_sweet_wood, dessert_jelly]`,收信差事 `dessert_runaway / dessert_taste` 以糖霜为 `to`,不进他自己的队列。
- 【推断】`dessert_main2` 用 `show`:「第二份甜点」是给巨魔的,所以甜莓只出示不扣料,留着自己合成;这也是圣经 §7 第六章「带着第二份甜点去」的系统落点。
- 【没验到】可可与脆脆站在同一座糖屋旁(279,396)/(273,391),相距 7.8(√61),脆脆与糖霜(274,396)相距 5.1(√26;落地后订正,原候选 (273,392) 是 7.2 与 4.1),搭话判距 2.5(`DEFS` `NPC_TALK_RADIUS`)不会串;但站位格附近有无逃跑姜饼人刷出,没验到。

### 2.8 第七章「呜」(云海)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `skysea_main1` | 擦星布 | 闪闪 → 闪闪 | deliver | 119×8 | 161×1 | 门 A |
| `skysea_main2` | 请云帆上艇 | 闪闪 → 云帆 | relay | — | 160×2 | main1 |
| `skysea_main3` | 呜,归位 | 闪闪 → 闪闪 | report | — | 162×2 | main2 |
| `skysea_mint` | 壮胆薄荷茶 | 云帆 → 云帆 | deliver | 129×6 | 164×2 | 门 A |
| `skysea_rope` | 飞艇的新缆 | 云帆 → 云帆 | deliver | 118×8 | 160×2 | 门 A |
| `skysea_star` | 给星星照镜子 | 闪闪 → 闪闪 | show | 117×1 | 162×1 | 门 A |

- 【我跑了】云海 119 有 1491 格、129 有 390 格、118 有 125 格;117 极光星辰碎片全图 54 格,`show` 只要 1 件,×3 口径够。
- 【读码】云帆既有 `quest_patch_blimp`(119×6 → 239×1);队列 = `[quest_patch_blimp, skysea_mint, skysea_rope]`,`skysea_main2` 以云帆为 `to`。
- 【推断】章末差事 `skysea_main3` 不要求「敲碎云鲸背上雷晶」。Boss 战是高潮场景,不是完成条件(圣经 §7 开头;理由:Boss 战没有真浏览器取证)。
- 【没验到】云海码头在 `CLIFF` 格上(`OW` 营地偏移,我跑了),闪闪站位 (383,144) 的 `walkableFrom` 可达性探针通过,但触屏玩家从镇到码头的路径(飞艇 / 栈桥)没验到。

### 2.9 第八章「嘀嗒」(遗迹)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `ruins_main1` | 发条的第一圈 | 嘀嗒 → 嘀嗒 | deliver | 112×6 | 155×1 | 门 B |
| `ruins_main2` | 灰不信 | 嘀嗒 → 灰 | relay | — | 160×2 | main1 |
| `ruins_main3` | 嘀嗒,归位 | 嘀嗒 → 嘀嗒 | report | — | 157×1 | main2 |
| `ruins_wall` | 矮墙补一补 | 灰 → 灰 | deliver | 106×8 | 151×2 | 门 B |
| `ruins_door` | 旧门的图 | 砚书 → 嘀嗒 | relay | — | 155×1 | 门 B |
| `ruins_cog` | 穿齿轮的绳 | 嘀嗒 → 嘀嗒 | deliver | 118×8 | 160×2 | 门 B |

- 【我跑了】遗迹 112 有 121 格、106 有 84 格、118 有 113 格,均超 ×3 口径;遗迹 110 / 116 / 130 不做新需求物(`quest_ruins_watch` 已用 116,`quest_probe` 已用 110)。
- 【读码】灰的队列 = `[quest_ruins_watch, ruins_wall]`,砚书 = `[quest_probe, ruins_door]`;`ruins_main2` 以灰为 `to`,`ruins_door` 以嘀嗒为 `to`。
- 【推断】遗迹章整章的前置都是「门 B」(溶洞 `cavern_main3` 完成):故事上砚书找了半辈子的地窖旧门在溶洞归位之后才露出(圣经 §6)。这只限制**差事出牌**,不限制玩家能否走进遗迹区域(区域可达性由地形决定,本稿不改)。
- 【推断】门 B 是三道门里唯一的**章间依赖**,所以遗迹的 6 条要么全进、要么全不进;若裁决不要这道门,只需把这 6 行前置改成「门 A」,不改任何数据形状。

### 2.10 终章「晨曦庆典」(镇 + 遗迹 + 灯塔岛)

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `finale1` | 请柬 | 鸽哨 → 镇长 | relay | — | 164×2 | 门 C |
| `finale2` | 最后半个音 | 梆子 → 嘀嗒 | relay | — | 151×2 | finale1 |
| `finale3` | 神殿里的笑 | 嘀嗒 → 嘀嗒 | report | — | 613×1 | finale2 |
| `finale4` | 第一道光 | 海叔 → 海叔 | report | — | 162×2 | finale3 |

- 【推断】终章四件全是无物品差事:单人也能走完。圣经 §10-3 的「众人同笑」多人同场触发不在第一波,本稿不假设「同房在场者」读口已存在。
- 【推断】`finale4` 的发布者海叔站在灯塔岛(492,252),玩家要走栈桥;终章最后一站在岛外,是故意的:让玩家把整座岛走回一遍。
- 【推断】`finale3` 的谢礼 613 庆典三层奶油蛋糕可合成,不唯一也不要紧(谢礼不是凭证);不用 750 纯金通关纪念碑(价值 0 的抽象奖励)。

### 2.11 差事总数与 kind 分布(推断:按上面各表逐行数,已与表内行数核对)

| 段 | 条数 | deliver | show | relay | report |
| :--- | :-: | :-: | :-: | :-: | :-: |
| 序章 | 5 | 0 | 1 | 3 | 1 |
| 第一章 草甸 | 7 | 4 | 0 | 2 | 1 |
| 第二章 河谷 | 6 | 4 | 0 | 1 | 1 |
| 第三章 绯樱 | 6 | 3 | 1 | 1 | 1 |
| 第四章 溶洞 | 6 | 4 | 1 | 1 | 0 |
| 第五章 绿洲 | 6 | 3 | 0 | 2 | 1 |
| 第六章 甜点 | 6 | 2 | 1 | 2 | 1 |
| 第七章 云海 | 6 | 3 | 1 | 1 | 1 |
| 第八章 遗迹 | 6 | 3 | 0 | 2 | 1 |
| 终章 | 4 | 0 | 0 | 2 | 2 |
| **合计** | **58** | **26** | **5** | **17** | **10** |

- 【推断】既有 18 + 本节 58 = 76 条;再加 §3 跨群系链 7 条 = **83 条**,超过 `PLAYER_LEDGER_QUEST_MAX = 64`(`REPO:2036`):必须处理,方案见 §6.5 与 §10 待裁 1。

---

## 3 跨群系任务链与悬赏板分工

### 3.1 两条跨群系链(差事 id 前缀 `quest_link_`)

读表规则同 §2.0。链内顺序全靠「前置」,没走到的区域下一步不出牌,不会提前死锁。同一居民的出牌排序键见 §6.3:既有差事 → 主线(`*_main*` / `finale*`) → 链(`link_*`) → 其余支线,所以链步不会被他自己的重料支线堵住。

X1「八方来信」:鸽哨绕岛送信,镇 → 河谷 → 绯樱 → 绿洲 → 镇。四步全是 `relay`,不带物品。

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `link_mail1` | 第一封信 | 鸽哨 → 禾子 | relay | — | 163×1 | `town_post2` |
| `link_mail2` | 汤屋的回信 | 禾子 → 樱子 | relay | — | 152×2 | mail1 |
| `link_mail3` | 集市的明信片 | 樱子 → 驼铃 | relay | — | 154×1 | mail2 |
| `link_mail4` | 信回到镇上 | 驼铃 → 鸽哨 | relay | — | 161×2 | mail3 |

X2「画集上色」:阿绘每听说一处祭坛归位就想添一页颜色,三步全是 `show`(出示不扣料,物品留给玩家自己用)。

| 后缀 | 标题 | 发布 → 交付 | kind | 需求 | 谢礼 | 前置 |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `link_paint1` | 一页暖黄 | 阿绘 → 阿绘 | show | 123×2 | 163×1 | `valley_main3` |
| `link_paint2` | 一页樱粉 | 阿绘 → 阿绘 | show | 102×2 | 152×2 | `sakura_main3`、paint1 |
| `link_paint3` | 一页云白 | 阿绘 → 阿绘 | show | 119×2 | 161×2 | `skysea_main3`、paint2 |

- **旧自然格点调查**（findings 69 节）：123 在河谷 1151 格、镇内 14 格；102 在绯樱 849 格；119 在云海 1491 格。该统计不代表本人可达或必须到产地采集。普通 V1 的 #119 也可由[草甸云朵绵羊等原生掉落](../shared/constants/mobs.ts#L68-L75)真实落地并拾入本人背包；牧场日结的 #746 毛团不是 #119。《擦星布》仍由本人向闪闪交付 #119×8；《一页云白》仍须本人的 `skysea_main3` 和 `link_paint2` 已完成，向阿绘出示 #119×2 不扣料，不另加产地条件。
- 【推断】链上的既有居民(禾子、樱子、驼铃)各多一件「发布者」差事,他们自己的 `quest` 字段一个字不动;鸽哨、阿绘是新居民。
- 【推断】谢礼取自 §2.0 第 4 条的非抽象配方产物(152 / 154 / 161 / 163),不用价值为 0 的 746..754。
- 【没验到】`WS-FND-280` 对既有 18 条「从起始包迭代可解锁」的口径是否要覆盖新差事:新差事的 `deliver` 需求只用天然采集物,不用合成品,所以按推断不需要;但没有跑过那条判据。

### 3.2 差事总量

| 来源 | 条数 | deliver | show | relay | report |
| :--- | :-: | :-: | :-: | :-: | :-: |
| 既有 18 位居民的 `quest` | 18 | 18 | 0 | 0 | 0 |
| §2 序章 + 八章 + 终章 | 58 | 26 | 5 | 17 | 10 |
| §3 跨群系链 | 7 | 0 | 3 | 4 | 0 |
| **合计** | **83** | **44** | **8** | **21** | **10** |

- 【推断】新增 65 条(58 + 7),总数 83 > `PLAYER_LEDGER_QUEST_MAX = 64`。`sanitizeQuestCodes` 的写口按**键字典序**截断(`REPO:2048-2062`,读码),超限时被丢的是字典序靠后的 id(`quest_valley_*` / `quest_town_*` 一类),而且是静默丢,玩家表现为「某章进度读档后消失」。所以上限必须随新差事一起抬(见 §6.5),不能留到以后。

### 3.3 与悬赏板、动态差事的分工

| 维度 | 静态差事(本稿全部) | 悬赏(`bounty_*.ts`、`dynamic_quest.ts`) |
| :--- | :--- | :--- |
| 叙事 | 固定台词、固定因果、有章节 | 程序生成,无剧情 |
| 账 | `QUEST_LEDGER` + 存档 `$q`,键是差事 id | 悬赏自己的一套(`LivingWorldStore`),不进 `$q` |
| 时效 | 不过期 | 会过期(findings 记录为 40 分钟) |
| 在手数 | 每居民一件当前差事,玩家可同时接多位 | 每人在手一件(findings 记录) |
| 报酬 | 谢礼写死在数据里,`bindItemSource(..., QUEST_REWARD)` 发放(读码 `TALK`) | 物品托管守恒,报酬预览只露品阶(读码) |
| 发布者 | 静态名册居民(旧 19 + 新 16) | 活态居民内核里的居民 |

- 【读码】`bounty_board.ts:100/112`、`bounty_proposer.ts:241/250` 命中的 `res.quest` 是悬赏结果字段,不是 `NpcDef.quest`(findings 6、29 节),所以多差事改造与悬赏代码**零交集**。
- 【推断】三条边界规则:(a) 剧情、教学、群系小主线只走静态差事,不往悬赏表里塞;(b) 悬赏不占 `$q` 名额,所以 `PLAYER_LEDGER_QUEST_MAX` 只为静态差事估;(c) 新居民不进活态内核(§1.1 第 6 条),因此不会发悬赏,悬赏板的内容与本稿完全正交。
- 【推断】主线行 `SCRIPTED_STORY` 不进板(findings 记录),本稿的章末差事同样不进板。

---

## 4 与六步主线的接口(三道门 A / B / C)

### 4.1 六步状态机现状(读码)

1. 【读码】`server/src/quests/mainline.ts:64`:`MAINLINE_STEP_IDS = ['gather','craft','place','travel','hunt','boss']`;`MainlineState` 只有 `completed` 一个计数,`progress = completed/6`。
2. 【读码】`mainline_wiring.ts` 订阅总线事件(`mainline_gather / craft / place / enter_region / kill / boss_progress`),账本是**内存 Map、不落库**(G30);重启即清零。
3. 【读码】`WS-FND-311` 逐字节钉下行帧 `{"t":"mainline",...}` 与 `progress=2/6`、`1/6`;`WS-FND-189 / 187` 钉步数与步序。往 `MAINLINE_STEPS` 加第七步会让这一串判据变红 ⇒ **章不进 `mainline.ts`、不加第七步**(推断,没跑判据)。
4. 【读码】`damageBoss`(`world_sim.ts:4901-4918`)带 actorId 时在 despawn 之前发 `mainline_boss_progress`(含 hpRatio),只带最后一击者;`settleBossDefeat`(`world_sim.ts:4968`)无总线事件、无持久记录 ⇒ 系统里**没有一份可读的「谁打倒过哪个 Boss」的账**,所以章末差事不能以击败 Boss 为条件。
5. 【读码】`mainline.ts`、`mainline_wiring.ts` 在 `quests/**`,属 g35save 独占;本稿所有设计都不碰它们。

### 4.2 第一波的接口 = 零接口(推断)

- 章的完成态 = 该章 `*_main3` 在玩家账本里为 `completed`。账本即 `NpcPlayerState.quests`,存档键 `$q`(`REPO:2034` 起,读码);**不读**主线内存账。
- 六步完成与否不影响开章;开章也不推进六步。两条线各走各的,互不是前置。
- 圣经 §7 的叙事对应:序章 ↔ 步 1~3(采集 / 合成 / 建造);第一章 ↔ 步 4~6(换区 / 打怪 / Boss)。**只是叙事对应,不是系统依赖**,台词里可以呼应,代码里没有这条边。
- 【推断】这样六步判据(311 / 189 / 187)与 `main.ts`、`boot.ts` 摘源码的判据(见 4.6)都不会被碰到。

### 4.3 三道门的口径(与圣经 §6 / §7 一致)

| 门 | 开启条件(全部读自账本,`completed` 才算) | 管到的差事 |
| :-: | :--- | :--- |
| A | `quest_town_main3` | §2 第一至七章里前置写「门 A」的全部行;`quest_town_main3` 自身前置含既有 `quest_first_pick` |
| B | `quest_cavern_main3` | 第八章(遗迹)全部 6 行;门 B 经 `quest_cavern_main1` 间接含门 A |
| C | 八章的 `*_main3` 全部 `completed`:`meadow / valley / sakura / cavern / oasis / dessert / skysea / ruins` | `quest_finale_finale1`,其后三件靠前置链 |

- 【推断】**「参拜」= 章末差事 `*_main3` 完成**。全文统一这一口径,不另立「到过祭坛」「打过 Boss」之类的第二套。
- 【推断】门 B 是三道门里唯一的**章间依赖**(圣经 §6:地窖旧门在溶洞归位后才露出)。若裁决不要它,只需把遗迹 6 行前置从「门 B」改成「门 A」,数据形状不变(见 §2.9)。
- 【推断】差事 id 全称按 §2.0 第 1 条拼:例如 `quest_cavern_main3`、`quest_finale_finale1`。终章的群系键用 `finale`,与 §2.10 的后缀一致。

### 4.4 门只管「出牌」,不管「行走」(推断)

- 门不限制玩家走进任何区域、不限制打任何 Boss、不限制采集;它只决定居民「当前差事」排不排得上(§6.3)。所以玩家不按顺序走也不会被卡死,只是某位居民暂时只说闲话。
- 完成态不回退,所以**已接受的差事不会因为门条件变化被撤回**;门只在「出牌」那一刻判一次。
- 门判据是纯函数,放 `server/src/npc/story_quests.ts`,签名见 §6.2。放在 `npc/` 的原因(读码):`WS-FND-244` 的边表里 `net` 不得 import `quests`、`quests: ['events','npc']`、`npc: ['build','combat','db','mobs']`,而 `net/actions/npc_talk.ts` 本来就 import `npc/`。

### 4.5 第二期的条件接口(不在第一波,需主协调者裁)

- 若要「章末须打倒过 Boss」:需要在 `settleBossDefeat` 的参战循环里补发总线事件(`world_sim.ts` 小 diff,`sim/**` 不在两条在跑车道的独占清单里,但要对 g35save 的 `$q` / 订阅方对齐);再给订阅方一个持久键(拟议名 `$qp`;**我跑了 grep,`repo.ts` 与 `npc_talk.ts` 里 `$qp` 0 命中,是本稿拟议的新键,不是既有设施**)。
- 前一条要碰 `quests/**`(订阅)与 `db/**`(新键),因此「等 g35save 合入后再开」;见 §9 车道 L7。
- 【推断】第一波不做它的理由:G27 / V6 读出「六步没在真页面连走过」,Boss 战没有真浏览器取证;把章末绑在 Boss 战上,等于把没验证过的东西当必经之路。

### 4.6 对摘源码判据的影响(读码 + 推断)

- 【读码】`WS-FND-249 / 271 / 296 / 305 / 307 / 312` 从真 `main.ts` / `boot.ts` 摘源码文本,锚点各恰好 1 处。第一波**不改这两个文件**,也不增删 `npcQuestProgress = `、`toastActionOf(`、`onOpened:` 这三处字面量 ⇒ 按推断这些判据不红。
- 【没验到】这些判据摘取区间的精确行号我没有逐条核;任何车道动 `boot.ts` / `main.ts` 之前(第一波没有;第二期见 §9 车道 L6)必须先逐条核一遍。
- 【读码】`AGENTS.md` 禁止往 `main.ts` 指定的两段里加东西;本稿第一波不在那里加任何行。

---

## 5 触屏可完成性

### 5.1 入口(读码 + 没验到)

1. 【读码】搭话只有一条通道:`NPC_TALK` 动作。键盘 T 在「权威位置 2.5 格内有居民」时发 `NPC_TALK`(`client/src/main.ts:1143-1154`);另一条经 `actionEntry.npcTalk({ npcId })`(`main.ts:727`,`net/action_entry.ts:969`)。
2. 【读码】`GAME-VISION.md` G10 写明触屏上「整蛊(T,与 NPC 对话共键)」只有键位;我 grep 了 `client/src/ui/touch_actions.ts` 对 `talk|Talk|NPC_TALK` 为 0 命中(findings 497 节)。所以「触屏上有没有点一下就搭话的按钮」我没找到。
3. 【推断】本稿所有新差事只用这一条通道:接差事、交付、`relay` 到站、`report` 领奖,全是「走到 2.5 格内搭话」,**没有新增动作、按键或 UI 入口**。所以新差事的触屏可完成性 = 既有 18 位居民差事的触屏可完成性,不多也不少。
4. 【没验到】真手机上能不能搭话、点居民头顶牌是否直接触发搭话、采集在触屏上的入口。这三件决定「触屏能否走完」,本稿没有证据,既有 18 条差事同样依赖它们。

### 5.2 逐 kind 的玩家动作(推断)

| kind | 玩家要做的事 | 额外依赖 | 最坏路程(推断) |
| :-: | :--- | :--- | :--- |
| `deliver` | 搭话接 → 采集够数 → 回来搭话交 | 采集入口(没验到) | 同群系内,几十格 |
| `show` | 同 `deliver`,交时不扣料 | 同上 | 同上 |
| `relay` | 搭话 A 接 → 走到 B → 搭话 B 交 | 只有行走 | `oasis_beacon` 到灯塔岛要走栈桥 103 格(我跑了);`link_mail1..4` 横跨河谷、绯樱、绿洲 |
| `report` | 前置满足后搭话一次 | 无 | 0 |

- 【推断】`relay` 与 `report` 不需要采集,所以终章四件(`finale1..4`)在「触屏采集没验到」的最坏情况下仍可走完;反过来,八章的 `*_main1`(多为 `deliver` / `show`)是最依赖采集入口的一步。
- 【推断】每章的 `*_main3` 都是 `report` 或 `relay`(溶洞章末是 `relay`),所以**门 A / B / C 的最后一步从不要求采集**。

### 5.3 搭话判距与相邻居民(读码 + 我算的 + 没验到)

- 【读码】`NPC_TALK_RADIUS = 2.5`(`DEFS`);`nearbyNpc` 平局取名册靠前者(`npcAt`,`DEFS`)。
- 【我算的】同营地新旧居民相距:萤叔 (163,365) 与蘑宝 (170,365) = 7.0;可可 (279,396) 与糖霜 (274,396) = 5.0;可可与脆脆 (273,391) = 7.8(√61);脆脆与糖霜 = 5.1(√26)。(落地后订正:原候选坐标算出的是 7.0 / 5.0 / 7.2 / 4.1,见 §9.0.1。)
- 【推断】相距 < 5.0(= 2 × 2.5)的两人之间存在「两人都在判距内」的带:脆脆 / 糖霜的中点离两人各约 2.05。该带内平局取名册靠前者(糖霜在 `OVERWORLD_NPCS`,排在静态名册前),所以站在带内搭话会找到糖霜而非脆脆;往脆脆那一侧再走一步即可。这只是不便,不是死锁。
- 【没验到】其余新旧居民的两两距离我没逐对算,只知道探针保证「距旧站位 ≥ 4.1」(findings 64 节;**已订正**:L1 用 `WS-FND-340-4` 量出来并挪了 7 位,见 §9.0.1);落地车道 L1 要用判据把「新居民之间、新旧之间的最小间距」量出来,并优先挑 ≥ 5.0 的候选。

### 5.4 与门的关系(推断)

- 门只决定「居民当前出哪件差事」(§6.3),不挡行走、不挡采集、不挡打怪。所以触屏玩家不会因为没做完某一章而走不进某个区域;只会遇到「某位居民暂时只说闲话」。
- 【没验到】溶洞「被一圈山围着只有石阶能进」(`NPC` 台词)、灯塔岛栈桥、云海码头(`CLIFF` 格)在触屏上的连续行走手感没验到;这三处分别是第四章、第五章彩蛋 / 终章、第七章的必经之路。

---

## 6 数据形状与改法(会写进代码的字段)

### 6.1 总原则(读码 + 推断)

1. 【读码】`NpcQuest` 六字段(`id / title / needItemId / needCount / rewardItemId / rewardCount`)与 `NpcDef.quest` 单槽**一个字不动**:`NPC_WIRE_VERSION=1` 的 NPC 帧一人一槽 quest(`shared/net/delta.ts:1282-1450`,冻结层)、`WS-FND-195/280/284/297` 都钉着这个形状。
2. 【推断】新差事**不进 `NpcDef.quest`**,进新文件 `server/src/npc/story_quests.ts` 的覆盖表。读口统一走纯函数 `questsOf(npc)`,返回 `[旧 quest 归一成的 QuestView, ...该居民名下的 StoryQuest]`。没有覆盖表条目的居民,`questsOf` 只返回旧 quest,行为与改前逐字节一致(§8 判据 FND350-1 就钉这一条)。
3. 【读码】放 `server/src/npc/` 而不是 `quests/`:`WS-FND-244` 边表里 `net` 不得 import `quests`、`quests` 只能依赖 `events / npc`;`net/actions/npc_talk.ts` 本来就 import `npc/`。`story_quests.ts` 只 import `./defs.ts` 与 `shared/constants/items.ts`,不 import `dialogue.ts`(避免环)。
4. 【推断】旧 `NpcQuest` 的 `needItemId` 必须是真物品(`defs.ts:207` `missingItemIds` 用 `ITEM_BY_ID.has` 自检),所以 `relay / report` 这类**无物品**差事不能硬塞进 `NpcQuest`(没有合法的占位物品 id)。这是不扩 `NpcQuest`、另开 `StoryQuest` 的直接原因。

### 6.2 `StoryQuest` 与 `QuestView`(拟议签名,尚未写代码)

```ts
// server/src/npc/story_quests.ts(新文件;LF;相对导入带 .ts)
export type StoryQuestKind = 'deliver' | 'show' | 'relay' | 'report';
export type StoryGate = 'A' | 'B' | 'C';
export type StoryChapter =
  | 'town' | 'meadow' | 'valley' | 'sakura' | 'cavern' | 'oasis'
  | 'dessert' | 'skysea' | 'ruins' | 'finale' | 'link';

export interface StoryQuest {
  readonly id: string;           // quest_<chapter>_<后缀>,长度 <= 64(REPO:2036 起的键长上限)
  readonly title: string;
  readonly chapter: StoryChapter;
  readonly kind: StoryQuestKind;
  readonly giver: string;        // NpcDef.id:接差事的人(必须在 active 名册里)
  readonly to: string;           // 交差的人;deliver / show / report 恒等于 giver,relay 是收信人
  readonly need?: { readonly itemId: number; readonly count: number };   // 仅 deliver / show
  readonly reward: { readonly itemId: number; readonly count: number };
  readonly requires: readonly (string | { readonly gate: StoryGate })[]; // 差事 id 或门
  readonly lines: readonly [string, string, string];                     // 开价 / 催办 / 道谢
}

/** 读口统一视图:旧 NpcQuest 归一成 kind='deliver'、giver=to=npc.id,lines 取该居民既有三句。 */
export interface QuestView {
  readonly id: string; readonly title: string; readonly kind: StoryQuestKind;
  readonly giver: string; readonly to: string;
  readonly consume: { readonly itemId: number; readonly count: number } | null; // deliver 才非空
  readonly need: { readonly itemId: number; readonly count: number } | null;    // deliver / show 非空
  readonly reward: { readonly itemId: number; readonly count: number };
  readonly lines: readonly [string, string, string];
}
export function questsOf(npc: NpcDef): readonly QuestView[];
export function currentQuestOf(npc: NpcDef, quests: Readonly<Record<string, QuestStatus>>): QuestView | null;
export function relayDueAt(npcId: string, quests: Readonly<Record<string, QuestStatus>>): QuestView | null;
export function storyGateOpen(gate: StoryGate, quests: Readonly<Record<string, QuestStatus>>): boolean;
export function storyQuestIds(): readonly string[];        // 供 knownQuestIds 并入
export function missingStoryItemIds(): number[];           // 对应 defs.ts 的 missingItemIds
```

- 【推断】`StoryQuest.lines` 沿用「每人三句且互异」的既有口径(`WS-FND-195:139-141`,读码):开价 / 催办 / 道谢三句每条差事各自一份,共 65 × 3 = 195 句,是内容车道里最大的一块手写量(§9 L4)。
- 【推断】`requires` 里的字符串 = 另一条差事 id 须为 `completed`;`{gate}` = 门判据(§4.3)。`storyGateOpen` 是纯函数,只读账本,不读主线内存账。
- 【推断】`StoryQuest` 一律用 `chapter` 做 id 的第二段:`quest_${chapter}_${后缀}`。装配期自检 `id === 'quest_' + chapter + '_' + 后缀` 不成立就抛错(与 `NPC:314` 缺站位加载即抛同风格)。

### 6.3 当前差事 `currentQuestOf` 与出牌顺序(推断,纯函数)

1. 候选集 = `questsOf(npc)` 里 `giver === npc.id` 的项,按排序键:旧 `quest`(0)→ 主线 `*_main* / finale*`(1)→ 链 `link_*`(2)→ 其余支线(3);同级按 `STORY_QUESTS` 内出现顺序。
2. 当前 = 候选集里**第一件状态为 `accepted` 者**;没有则取**第一件状态为 `available` 且 `requires` 全满足者**;都没有 ⇒ `null`(居民只说闲话,等同今天「全部完成」的行为)。
3. 完成优先于出牌:玩家搭话时先查 `relayDueAt(npc.id, quests)`(账本里 `accepted`、`to === npc.id` 的 relay),有就先交这一件;**一次搭话只办一件事**,所以收信人名下还有自己的差事要再搭一次话才出牌。
4. 【推断】`relay` 在发布者那里是 `accepted` 状态,发布者的当前差事会停在它上面(催办句),直到送达;这是故意的:不让玩家把一个人的支线全接了再走(出牌顺序即叙事顺序)。若觉得卡手,把「accepted 的 relay 不阻塞出牌」改成一行判断,数据形状不变。
5. 【推断】`storyGateOpen` 与 `requires` 只在**出牌那一刻**判一次;已 `accepted` 的差事不会因条件变化被撤回(§4.4)。

### 6.4 三种新 kind 的结算语义(推断;对照读码 `dialogue.ts:193-221` 与 `npc_talk.ts:286-345`)

| kind | 搭话发布者 | 搭话交差人 | 扣料 | 账本值 | 谢礼发放 |
| :-: | :--- | :--- | :-: | :-: | :--- |
| `deliver` | `available → accepted`(1) | 同一人,`have >= need.count` 时 `→ completed`(2) | 扣 `need` | 1 → 2 | 同既有:`bindItemSource(..., QUEST_REWARD)`,与扣料同一批 `applyInventory` |
| `show` | 同上 | 同一人,`have >= need.count` 时 `→ completed` | **不扣** | 1 → 2 | 批里只有谢礼一条 op |
| `relay` | `available → accepted`(1),无物品 | `to` 居民,账本为 `accepted` 即 `→ completed` | 不扣 | 1 → 2 | 在 `to` 处发 |
| `report` | `available → completed`(一次搭话直接封账) | 同一人 | 不扣 | 缺席 → 2 | 同一次搭话发 |

- 【读码】现行 6b 分支写死 `{ itemId: quest.needItemId, delta: -quest.needCount }` 为批内第一条(`npc_talk.ts:325-330`),所以 `show / relay / report` 必须把这一条改成「`consume !== null` 才放」。改后旧 `deliver` 路径的 ops 数组与改前逐元素相同(判据 FND360-3)。
- 【读码】`WS-FND-291` 的预检(同文件 301-320)用同一个 `checkInventory`,`ops` 随 `consume` 一起省掉那一条即可;`report / relay` 的谢礼要进包,**预检照旧要走**,放不下就提示「背包装不下谢礼」且不封账。
- 【推断】回执 effect 的 `needItemId / needCount / have` 在 `relay / report` 时缺席;`show` 时照给。**客户端 `ui/npc_panel.ts:206`(`questOf(raw.quest)`)对「有 questId 无 needItemId」的容忍度我没读过** ⇒【没验到】,落地车道 L3 第一步先读它,若不容忍,要么服务端补一个合法占位(谢礼物品 id + `needCount: 0`),要么等 g37visual 合入后改 `ui/**`。

### 6.5 账本上限 `PLAYER_LEDGER_QUEST_MAX`(读码 + 我算的)

1. 【读码】常量在 `REPO:2036`,值 64;写口 `REPO:2148` 用它截断;`sanitizeQuestCodes`(`REPO:2048-2062`)先过形状、再按键字典序数条数 ⇒ 超限时被丢的是字典序靠后的差事 id,而且静默。
2. 【我算的】差事总数 83(§3.2:既有 18 + 本稿 65)。最长的键是 `quest_dessert_runaway`(21 字符),远低于 64 字符的键长上限,所以限制的只有条数。
3. 【推断】拟抬到 **128**:83 条之后留 45 条余量,够第二期(§4.5)再加。一行 `$q` 按每条约 32 字节估约 4 KB,【没验到】没有量过真实行大小,落地车道要用 297 的夹具量一次。**【L5 落地订正,2026-12-05】**端到端读到 `users.inventory_json` 整行 3 条差事码时 129 字节、4 条时 150 字节;满 83 条的真实行长仍没量。
4. 【读码】钉着 64 的判据:`WS-FND-297:444`(70 条垃圾键 ⇒ 恰好 64 条)、`297:445`(保留前 64 个键)、`297:568`(常量字面值 64)、`297` 头注释里的「64 条」。抬常量时**同轮**改这三处期望:垃圾键数改成 130、期望条数改成 128、字面值改成 128;判据形状不变,不放宽成 `>=`。**【L5 落地订正,2026-12-05】**已按此改;另外垃圾键序号补零宽度要由 2 位改 3 位(130 条垃圾键),否则 `a100` 排在 `a11` 前面,「按键序保留前 N 个」的期望对不上生成序。
5. 【读码】`REPO:2035` 的注释写着「现行 18 条差事;留一倍余量」,抬常量时同轮改写成新口径(注释是契约)。
6. 【推断】`repo.ts`、`WS-FND-297` 都在 `db/**` 与 db 判据一侧,属 g35save 的领地:**等 g35save 合入后再开**(§9 车道 L5)。

### 6.6 使用点逐处改法(读码 + 我跑了 grep;对 findings 第 29 节的修正)

【推断】第 29 节曾按「改 `defs.ts` 的三个读口」估 10 处。覆盖表放进新文件 `story_quests.ts` 之后,`defs.ts`、`dialogue.ts` 都不必动,必须改的缩到 3 个现有文件共 7 处,外加 2 个新文件。

| 位置 | 现状(读码) | 第一波改法 | 谁的领地 |
| :--- | :--- | :--- | :--- |
| `defs.ts:192 / 199 / 209` | `allQuests / questById / missingItemIds` 只枚举 `.quest` | **不改**;新增并行函数 `storyQuestIds / missingStoryItemIds`(在 `story_quests.ts`) | 无冲突 |
| `dialogue.ts:171 / 196 / 250` | `talk / acceptQuest / progressOf` 读单槽 | **不改**;旧差事继续走它们,新差事走 `story_quests.ts` 的纯函数。【没验到】`progressOf` 的全部调用者我没查全 | 无冲突 |
| `overworld_npcs.ts:317` | 名册装配展开 `quest` | **不改** | 无冲突 |
| `npc_talk.ts:98-105` `npcQuestStatesOf` | 只遍历 `.quest`,键是居民 id | **不改**:保持 18 个键,头顶标记与 `WS-FND-284:90` 的 `ALL18` 都不动 | 无冲突 |
| `npc_talk.ts:132-134` `knownQuestIds` | 只收 `.quest.id` | **改 1 处**:并入 `storyQuestIds()`;否则存档读回会清掉新 id,`mergeStoredQuests` 也认不得它们 | `net/actions/npc_talk.ts` 不在两条车道的独占清单 |
| `npc_talk.ts:205-252` `nearbyNpc` | 挂了活居民只认 `wireCache` | **改 1 处**:补约 6 行静态名册兜底(§1.1 第 4 条) | 同上 |
| `npc_talk.ts:293` 6b 入口 | `const quest = near.quest` | **改 1 处**:先 `relayDueAt`、再 `currentQuestOf`;当前差事是旧 `quest` 时走原函数 `acceptQuest`,字节不变 | 同上 |
| `npc_talk.ts:301-330` 预检与 `applyInventory` | 批内第一条写死扣 `needItemId` | **改 1 处**:`consume` 为空就不放那一条;预检照走 | 同上 |
| `npc_talk.ts:367-373` 回执 effect | 拼 `questId / needItemId / have` | **改 1 处**:新差事多带 `questKind`(可选字段,旧回执不带) | 同上 |
| `room.ts:7032` `npcFrame` | 每居民取 `n.quest` 拼线格式,位置缺席退回 home | **不改**:新居民无 `.quest` ⇒ 发 `{id,name,x,y}`,位置取 home | g35save,零 diff |
| `gm_server.ts:68 / 95-96`、`gm_page.ts:66` | 列表带 quest 标题 | **不改**:新居民无标题,只多几行 | 无冲突 |
| 客户端 `boot.ts`、`main.ts`、`npc_quest_progress.ts`、`npc_panel.ts` | 读 `NpcWireDef.quest` | 第一波**零改动**;唯一例外见 6.4 末句(`npc_panel.ts:206` 的容忍度【没验到】) | g37visual,零 diff |
| `shared/net/delta.ts:1282-1450` | NPC 帧一人一槽 | **不改**,不走 CR | 冻结层 |
| `index.ts:523` | `setActiveNpcs(OVERWORLD_NPCS)` | **改 1 行**为并集;559 / 562 / 565 不动 | **g35save,等其合入** |
| `repo.ts:2036` | 常量 64 | 抬到 128(§6.5) | **g35save,等其合入** |

- 【推断】新增文件两个:`server/src/npc/story_npcs.ts`(16 位 + 站位表)、`server/src/npc/story_quests.ts`(覆盖表 + 纯函数)。两个文件互相只通过 `./defs.ts` 的类型对接,不 import `dialogue.ts` / `net/**`。
- 【读码】`bounty_board.ts:100 / 112`、`bounty_proposer.ts:241 / 250` 命中的是悬赏回执的 `res.quest`,与 `NpcDef.quest` 无关(findings 6、29 节),不在改动面里。

### 6.7 向后兼容与回滚(读码 + 推断)

1. 【读码】`$q` 的键值格式不变:`{ 差事id: 1 | 2 }`(`REPO:2034` 注释)。旧档在新服读:18 个旧 id 全部认得,新 id 不存在于旧档,不会误读。
2. 【推断】新服写出的档在旧服读:新 id 在旧名册之外,`restoreNpcTalkQuests` 只还原认得的 id(`TALK:132-140` 注释写明),下一次存档时这些键就消失 ⇒ **回滚会丢故事进度,但不损坏旧 18 条**。这是回滚的真实代价,发布前要告知。
3. 【推断】回滚步骤只有一条:把 `index.ts:523` 改回 `setActiveNpcs(OVERWORLD_NPCS)`。`story_npcs.ts`、`story_quests.ts` 没有引用就是惰性代码;上限常量不必降回;不建议加运行时开关(配置项不是免费的,且回滚本来就靠 git revert 到合入点)。
4. 【推断】旧 19 位的 id、名字、站位、台词、`quest` 字段一个字不改,是 §8 里旧判据照样通过的前提。

### 6.8 已知缺口:头顶感叹号 / 问号(读码 + 推断)

1. 【读码】头顶标记由客户端 `staticQuestOffer`(`npc_quest_progress.ts:118-140`)读 `npc.quest`(线格式里的那一槽)加 `progress.get(npc.id)` 算出。
2. 【推断】后果:新居民没有 wire quest ⇒ **头顶永远没有标记**;旧居民的旧差事交完之后标记熄灭,即使他名下还有新差事也不会再亮。
3. 【推断】第一波的补偿:玩家靠名牌与台词找人,所以每条差事的第三句(道谢句)必须带下一站线索(居民名 + 方位词);落地车道的台词判据要钉这一点。
4. 【推断】第二期做法:服务端按 `currentQuestOf` 算出每位居民的「亮感叹号 / 亮问号」,放进 `npcQuests` JSON 帧的新字段(该帧不在冻结层);客户端 `npc_quest_progress.ts` 读新字段。要碰 `stage/**` ⇒ **等 g37visual 合入后再开**(§9 车道 L6)。(后补 2026-12-05:L6 已合入,**实际没有走「`npcQuests` 帧新字段」这条路**,而是另开 `{t:'npcStory'}` 帧——车道读码核出扩旧帧的做法会撞 `WS-FND-284` / `311` / `235` 的字面钉(`t: 'npcQuests'` 恰 1 次、`sendJson(c, { t: 'npcQuests', s });`、回调签名、连接初值字面等),见 `GAME-VISION.md` §5.4「故事 L6 合入」条)
5. 【没验到】`deliver / show` 的「?」需要背包件数,服务端注释写明不在 200ms 门里重算背包(`TALK` 的 `npcQuestStatesOf` 头注释),所以第二期那一类标记要么保持客户端算、要么只让 `relay / report` 走服务端字段;待裁见 §10。

---

## 7 新发明名字对照表(撞名核查)

读法:本稿**新发明**的全部名字都在这一节,方便主协调者核对是否撞名。已查范围 = `shared / server/src / client/src / tests / docs`(两份新文档本身除外);「核查」写明我怎么查的。

### 7.1 居民(16 位,与圣经 §8 逐一对齐)

| id | 名字 | 所在 |
| :--- | :--- | :--- |
| `npc_postman` | 邮差·鸽哨 | 镇 |
| `npc_painter` | 画师·阿绘 | 镇 |
| `npc_watchman` | 更夫·梆子 | 镇 |
| `npc_shepherd` | 牧羊娃·团团 | 草甸 |
| `npc_meadow_keeper` | 祭坛看守·阿呆 | 草甸 |
| `npc_sluice` | 守闸人·闸伯 | 河谷 |
| `npc_flutist` | 笛手·竹哨 | 竹林 |
| `npc_fox_cub` | 狐面小童·阿绯 | 绯樱 |
| `npc_lamplighter` | 掌灯人·萤叔 | 溶洞 |
| `npc_mushroom_girl` | 采菇人·蘑宝 | 溶洞 |
| `npc_hourglass` | 沙漏贩·沙沙 | 绿洲 |
| `npc_cocoa` | 巧克力工匠·可可 | 甜点 |
| `npc_gingerling` | 姜饼学徒·脆脆 | 甜点 |
| `npc_starpolisher` | 擦星工·闪闪 | 云海 |
| `npc_tick` | 钟表匠·嘀嗒 | 遗迹 |
| `npc_lighthouse` | 守塔人·海叔 | 灯塔岛 |

- 【我跑了】46 个候选名字(含上表 16 个称谓与名字)全仓 grep 命中 0(findings 70、75 节,`grep -rnoF -f story_names.txt`)。
- 【我跑了】近似命中,均不构成撞名:「画师」是 `items.ts` 某物品名的一部分;「菇」在 `alchemy/degrade.ts`;「提灯」「姜饼小人」在 `mobs.ts`(findings 69 节)。居民名一律沿用既有「称谓·名」格式。
- 【协调者口径,我没复核】主协调者说已用脚本对账圣经 §8 居民表:既有 19 位的 id / 名字 / 坐标与代码一致,新设 16 位没有撞名。

### 7.2 故事概念名(圣经用到的新词)

| 名字 | 用在哪 | 核查 |
| :--- | :--- | :--- |
| 晨曦调 | 曲名;同时是序章的章名 | 我跑了,0 命中 |
| 叮 / 咚 / 铃 / 嗡 / 沙 / 咕 / 呜 / 嘀嗒 | 八个音,也是第一至八章的章名 | 我跑了,0 命中;「嘀嗒」同时是钟表匠的名字,故意的 |
| 发条城 | 沉睡在群岛下面的城 | 我跑了,0 命中 |
| 停摆之夜 | 起因传说 | 我跑了,0 命中 |
| 收笑 | 克洛诺斯的工作 | 我跑了,0 命中 |
| 守音者 | 八个 Boss 的统称 | 我跑了,0 命中 |
| 第九声笑 | 终章的高潮 | 我跑了,0 命中 |
| 彩虹画集 | 阿绘的画集 | 我跑了,0 命中 |
| 晨曦庆典 | 终章的章名 | 我跑了,0 命中 |

- 【我跑了】「八音」**不当术语用**:它在 14 个文件里命中(`items.ts` 的八音盒音符砖、八音海螺,`bosses.ts` 的八音盒)。圣经只写「八个音」。
- 【读码】**复用既有、不是新造**:克洛诺斯(`bosses.ts` 的 Boss 名,故事里同名当发条城大钟)、晨曦群岛、750 纯金通关纪念碑(既有物品,当庆典纪念碑,不新增物品)。

### 7.3 代码名与编号(拟议;落地车道才会真的创建)

| 名字 | 种类 | 核查 |
| :--- | :--- | :--- |
| `server/src/npc/story_npcs.ts`、`server/src/npc/story_quests.ts` | 新文件 | 我跑了 `ls server/src/npc`:现有 14 个文件里没有 `story*` |
| `STORY_NPCS`、`STORY_NPC_SPOTS`、`STORY_QUESTS` | 导出常量 | 我跑了,0 命中 |
| `StoryQuest`、`StoryQuestKind`、`StoryGate`、`StoryChapter`、`QuestView` | 类型 | 我跑了,0 命中(`StoryQuest` 等) |
| `questsOf`、`currentQuestOf`、`relayDueAt`、`storyQuestIds`、`missingStoryItemIds` | 函数 | 我跑了 `grep -w`:全词 0 命中;`questsOfRow` 是 `tests/WS-FND-297` 里的辅助函数,只是子串,不冲突 |
| `storyGateOpen` | 函数 | 原名 `gateOpen` 与 `party/modes.ts` 的字段重名(我跑了 grep 命中 `modes.ts:757/773/790`),已把本稿全部改成 `storyGateOpen` |
| `$qp` | 拟议的存档新键(第二期) | 我跑了,`repo.ts` 与 `npc_talk.ts` 里 0 命中 |
| `WS-FND-340..419` | 测试编号 | 我跑了 `ls tests`:现有最大编号 317,没有 3[3-9]x |
| `[CR-STORY-n]` | CR 占位名 | 读码:`docs/CHANGE_REQUESTS.md` 现有最大 CR-31(`:3647`);占位名不占 CR 号 |
| `quest_<群系键>_` 前缀 | 差事 id | 我跑了:唯一同前缀的既有 id 是 `quest_ruins_watch`;新遗迹差事的后缀是 `main1..3 / wall / door / cog`,不撞 |

---

## 8 旧存档与旧判据怎样照样通过

【没验到】本树没有 `node_modules`,本机 node 22 不能直接跑 `.ts`,按任务纪律也不许跑回归 ⇒ 本节全部「红 / 不红」都是**读码推断**,没有一条判据被实际执行过。落地车道开工第一步必须先在干净基底上把下表涉及的判据各跑一遍留基线(§9 通用规则 4)。

### 8.1 旧存档(读码 + 推断)

1. 【读码】`$q` 的键值格式不变:`{ 差事id: 1 | 2 }`,键长 ≤ 64(`REPO:2034-2062`)。旧档里只有 18 个旧 id;新服读它:18 个全认得,新 id 缺席 ⇒ 全部按 `available` 处理,即所有新差事对老玩家是「全新的」。
2. 【读码】写库口 `mergeStoredQuestsInto`(`REPO:2208-2216`,WS-FND-304)把库里现有 `$q` 与快照逐键取大,但只合并 `known` 里的 id。`known` 来自 `knownQuestIds()`(`TALK:132`)。⇒ 新 id 要想被保存、被合并、读回不被清,**`knownQuestIds` 必须并入 `storyQuestIds()`**(§6.6,车道 L3)。漏了这一行,症状是「新差事进度读档后消失」且不报错。
3. 【读码】条数上限 64 先过形状、后按键字典序数条数(`REPO:2048-2062`)。新差事总数一旦让「已完成 + 已接」超过 64,字典序靠后的 id 静默丢失。**所以 L4 的合入批次受上限约束**(§9 L4 / 判据 370-8):未抬上限前,新增差事总量只许到 46 条(18 + 46 = 64)。**【L4 落地订正,2026-12-05】**L4 的 65 条数据一次合入、没有受这条限制:数据在 L5 激活前完全惰性(没人 import,账本里不会出现新 id),所以「只许到 46 条」对 L4 不构成约束;约束转给 L5——激活之前必须先把上限抬到 128(一个玩家全做完,账本最多 18 + 65 = 83 条,比 64 多 19 条)。
4. 【推断】居民行(`resident` 落库,WS-FND-255 播种)只覆盖进了 `createNpcLive` 的居民。新居民不进活态内核(§1.1 第 6 条),所以**不落居民行,旧档无需迁移**;`255` 里 `rows1.length === OVERWORLD_NPCS.length`(310、462)继续成立。
5. 【推断】新档进旧服(即回滚):新 id 不在旧名册,`restoreNpcTalkQuests` 不还原它们,下次落库就消失;旧 18 条完好。代价与步骤见 §6.7。

### 8.2 旧判据逐条(读码,红 / 不红是推断)

| 判据 | 钉的是(file:line,读码) | 新增后 | 动作 |
| :--- | :--- | :-: | :--- |
| `WS-FND-195-6` | `OVERWORLD_NPCS.length===19`(127)、id 去重(128)、`Object.keys(NPC_SPOTS)` 等于名册 id 集(129)、`questIds.size===18`(148) | 不红 | 无。`OVERWORLD_NPCS` 与 `NPC_SPOTS` 一个字不动 |
| `WS-FND-195-6` 后半 | `setActiveNpcs(OVERWORLD_NPCS)` 后 `missingItemIds()` 为空、GM 配置 19 条(153-158) | 不红 | 无。这条自己设名册,不吃 `index.ts` 的并集;新差事的物品自检另走 `missingStoryItemIds`(判据 350-5) |
| `WS-FND-195` 装配用例 | `assemble({overworld})` 后 `activeNpcs().length===19`(195) | **红** | 见 8.3 甲 |
| `WS-FND-222-1` | 下行名册逐项等于 `OVERWORLD_NPCS` 的 home 与 id 顺序;近处居民「至少 1/3 走出 1.5 格」(约 50-75 行) | **红** | 见 8.3 乙 |
| `WS-FND-222` 其余 | 握手帧 1 帧、每帧条数恒定(246-286) | 不红 | 无:条数是 35 但每帧一致 |
| `WS-FND-280` | 18 条差事由 `OVERWORLD_NPCS.flatMap` 取(366)、不带差事的只有镇长(418)、「起始包可迭代解锁」 | 不红 | 无。新差事的可获得性要自己的判据(370-4),不能指望 280 覆盖它们 |
| `WS-FND-284` | `ALL18` 键集合与计数(50、90、309);默认世界 4 位 3 个键(152) | 不红 | 无。`npcQuestStatesOf` 不改,仍是 18 个键(§6.6) |
| `WS-FND-297` | `QUEST_IDS` 取 `activeNpcs()` 里带 `.quest` 者=18(206、451、452、462) | 不红 | 无:新居民无 `.quest` |
| `WS-FND-297` 上限 | 70 条垃圾键恰留 64(444、445)、常量字面值 64(568) | 抬上限时红 | L5 同轮改,见 8.3 丙 |
| `WS-FND-209-15` | 用例标题写「19 位」(785);断言 794、828 用 `OVERWORLD_NPCS.length` 派生 | 不红 | 标题文字过时,L5 顺手改成「主世界基础名册」,只改字符串 |
| `WS-FND-255` | 居民行数、重装配后下行条数、「不该多数回到出生点」都用 `OVERWORLD_NPCS.length`(310、319、328、462) | 不红 | 无。推断依据:`index.ts:559/562/565` 的 `createNpcLive` 不动,活居民仍是 19 位 |
| `WS-FND-188 / 227 / 251 / 13` | 自带夹具名册或默认 `NPCS`(188:455-474、251:50、13:129) | 不红 | 无 |
| `WS-FND-281` | 用 `NPC_SPOTS` 的键(483) | 不红 | 无 |
| `WS-FND-311 / 189 / 187` | 主线帧字节与六步(见 §4.1) | 不红 | 章不进 `mainline.ts` |
| `WS-FND-249 / 271 / 296 / 305 / 307 / 312` | 摘 `main.ts` / `boot.ts` 源码文本 | 不红 | 第一波不改这两个文件 |
| `WS-FND-244` | 模块边表 | 不红 | 两个新文件在 `npc/`,只 import `./defs.ts` 与 `shared/**`;`npc_talk.ts` 本就 import `npc/` |
| `WS-FND-133 / 139` | doc-sync 清单含 `docs/CHANGE_REQUESTS.md`,不含新增 `STORY-*` | 不红(推断) | 【没验到】有没有「docs 目录文件必须登记」的判据,我没找到 |

### 8.3 三处会红的判据怎么改(不放宽,改期望来源)

【推断】铁律:**不把 `eq` 放宽成 `>=`**。期望改成两条并存:基础 19 位的字面量仍全在 + 总集由并集派生。

甲、`WS-FND-195`(`activeNpcs().length`):
- 原:`eq(activeNpcs().length, 19)`。
- 改:`eq(activeNpcs().length, OVERWORLD_NPCS.length + STORY_NPCS.length)`,并新增一行 `eq(OVERWORLD_NPCS.every(基础 id 仍在 activeNpcs), true)`。字面量 19 继续留在 127 行那条 `OVERWORLD_NPCS.length`,所以「基础名册悄悄增减」仍会红。

乙、`WS-FND-222-1`(下行名册):
- 原:`wireOf(rt)` 整表与 `OVERWORLD_NPCS` 比。
- 改:`wireOf` 之后先按基础 19 个 id 过滤再比;「近处 1/3 会走」只在过滤后的 19 位里数,否则出生点附近新增的静态居民(阿绘、鸽哨、梆子)会稀释比例而变红。
- 新增一条:35 条里其余 16 条的 `(x, y)` 恒等于 `STORY_NPC_SPOTS`(静态居民站桩的证据)。

丙、`WS-FND-297`(上限):
- 垃圾键数 70 改 130、期望条数 64 改 128、字面值 64 改 128(444、445、568);判据形状不变。注释 `REPO:2035` 与 `2042` 同轮改口径。**【L5 落地订正,2026-12-05】**实测与上面的推断对照:只改 `index.ts` 一处时红的是 `195-7`、`222-1`、`430-10`(推断过的甲、乙与 430 的有意绊线)与 `360-0` / `7` / `8`(**推断没点名**:360 的夹具在 `assemble` 之后取 `activeNpcs()` 当旧名册,激活后读到 35 位);`297` 是跟着 `repo.ts` 常量走的,常量改了才红 `297-10` / `16`;谓词并差事表之后又红 `430-2` / `5` / `7`(拿镇长当无差事居民,镇长是三条 relay 的收话人)。改法与上面写的有两处不同:195 / 222 的期望是「并集总数 = 两份名册之和」加「基础 19 位仍全在且在最前」,字面量 35 / 19 / 16 由 `380-1` / `380-2` 钉;297 另把垃圾键序号补零宽度由 2 位改 3 位。`WS-FND-209-15` 只改了标题字符串。`eq` 没放宽、断言没删。

### 8.4 兼容与回滚原则(读码 + 推断)

1. 车道 L1~L4 合入后,新代码对运行期**完全惰性**:`story_npcs.ts` 与 `story_quests.ts` 没有人 import(除各自测试与 `npc_talk.ts` 的 `knownQuestIds` 并入)。真正让它们生效的只有 L5 的 `index.ts:523` 一行,所以回滚点也只有这一行。**【L5 落地订正,2026-12-05】**回滚点确实只有 `index.ts` 那一处,但回滚有代价:只还原这一行,下一次存档就会让 65 条新差事码永久丢失(83 → 18,旧名册过滤),已交的新差事会重新变成可接;回滚前操作步骤与「`$m` 未复现」的适用范围见 `GAME-VISION.md` G53。「不新增存档键」仍成立(`$v` 没升)。
2. 旧 19 位的 id、名字、站位、台词、`quest` 一个字不改;不新增线格式;不新增总线事件;不新增存档键。
3. 判据常量一律不动(任务纪律):上面 8.3 的三处是「期望来源」随名册规模派生,不是改判据常量本身;**这三处是否算「动判据常量」要主协调者确认**,见 §10.5 待裁 1。

---

## 9 落地车道拆分

### 9.0 通用规则(推断;对所有车道生效)

1. 【推断】测试编号从 `WS-FND-340` 起,每车道 10 个文件号:L1 = 340-349、L2 = 350-359、L3 = 360-369、L4 = 370-379、L5 = 380-389、L6 = 390-399、L7 = 400-409、L8 = 410-419。现有最大编号 317(§7.3,我跑了 `ls tests`)。号段用完先回主协调者要新号段,不借邻车道的号。文中「350-5」= 文件 `WS-FND-350` 的第 5 个用例(与 `FND195-6` 同口径)。
2. 【推断】每条车道只写自己「独占文件」里的文件;要碰别人领地的步骤一律拆出来,写成「等某车道合入后再开」。
3. 【读码】文件 LF、UTF-8 无 BOM、相对导入带 `.ts`、注释写契约不写修改说明;`shared/**` 全程不改(`AGENTS.md` 冻结层规定 + 任务纪律)。
4. 【推断】开工第一步:在干净基底上把该车道涉及的旧判据(§8.2 表对应行)各跑一遍留基线。本稿一条没跑过(§8 开头)。基线若本来就红,先记录再动手,不让自己的改动背锅。
5. 【读码】新判据按「改坏验证」口径写:先让它因被测缺陷而红,再证明修好后转绿(`WS-FND-209` 头注释里 M 编号的做法,`209:34`)。
6. 【推断】惰性原则:L1~L4 合入后运行期唯一受影响的两处是 `knownQuestIds` 并入与 `nearbyNpc` 静态兜底(都在 L3),且都**只对 `activeNpcs()` 里存在的居民生效**:`storyQuestIds()` 只返回 `giver` 与 `to` 都在 `activeNpcs()` 里的差事,静态兜底只认在 `activeNpcs()` 里的静态居民。所以非主世界房间(默认 4 位名册)和 L5 之前的主世界行为与改前相同。这是对 §6.2 `storyQuestIds` 的语义补充,签名不变。
7. 【推断】合入顺序:L1 ∥ L2 → L3 ∥ L4 → L5;L6、L7、L8 是第二期条件车道,各等各的条件(§10.5 待裁 3)。
8. 【推断】大块数据分文件:L2 写 `server/src/npc/story_quests.ts`(类型与纯函数,不含数据),L4 写 `server/src/npc/story_quest_data.ts`(`STORY_QUESTS` 与 195 句台词)。原因:同一文件被两条并行车道改会冲突。这是对 §6.1 / §6.2 / §7.3「覆盖表在 `story_quests.ts`」的修订:`STORY_QUESTS` 实际导出自 `story_quest_data.ts`,由 `story_quests.ts` import。我跑了 `ls server/src/npc | grep story` 为空,不撞名。

### 9.0.1 L1 / L2 落地后的订正(2026-12-04,以代码为准;由主协调者回写,上面各节的原文不改)

1. 【L1 实测】16 个候选站位里有 7 个离旧居民只有 4.12 格:过得了装配硬线 4、过不了优先线 5.0(`WS-FND-340-4` 首跑真红:闸伯离禾子 4.12)。L1 把这 7 位各挪 1 格,新格离旧居民 ≥ 5.10、8 邻格无实心物、同区:闸伯 (147,264)→(147,263)、阿绯 (259,136)→(259,135)、萤叔 (163,366)→(163,365)、蘑宝 (170,366)→(170,365)、沙沙 (385,260)→(385,259)、脆脆 (273,392)→(273,391)、嘀嗒 (367,362)→(367,361)。§1.2 与圣经 §8 的表已改成实际站位。另 3 位(笛声、可可、星抛光)恰为 5.00,旧站位生成器一动最先失守。
2. 【约定】`WS-FND-340-1` 与 `340-8` 在运行时读 `docs/STORY-BIBLE.md` §8 的【新设】表格行:**不要随意改那张表的格式**(列数、`【新设】` 标记、`` `npc_xxx` `` 写法),否则这两条判据读崩。
3. 【L2 签名修订】§6.2 把 `storyQuestIds()` / `missingStoryItemIds()` 写成无参、§9.0 第 6 条又要求受 `activeNpcs()` 约束,二者只有读全局才能同时成立;实际签名是名册与差事表都作参数、表放末位且默认空表:`questsOf(npc, table)`、`currentQuestOf(npc, quests, table)`、`relayDueAt(npcId, quests, table)`、`storyQuestIds(npcs, table)`、`missingStoryItemIds(table)`、`assertStoryQuests(npcs, table)`;`storyGateOpen(gate, quests)` 只读账本。L3 的调用点是 `storyQuestIds(activeNpcs(), STORY_QUESTS)` 一类。
4. 【L2 读码】`PLAYER_LEDGER_QUEST_MAX = 64` 约束的是**单个玩家「已接 + 已交」的条数**,不是差事总数:账本只收 1 / 2、`available` 不入账,写口用上限、读口是无穷大。所以 §3.2 / §8.1 第 3 条把总数 83 直接比 64、推出「激活只许 46 条」偏保守;方向仍对(一个人全做完就会静默丢条),按总原则 L5 仍把上限抬到 128。
5. 【L2 读码】§6.6 漏列一个调用点:`room.ts` 里的 `mergeStoredQuests: knownQuestIds()`(基底 `8a5bd16` 为 5340 行,存档车道合入后为 5386 行)。它调的仍是 `knownQuestIds()`,所以 L3 只改那个函数就覆盖,`room.ts` 预期零 diff(推断,没跑)。
6. 【L2】`QuestStatus` 定义在 `dialogue.ts`,而 `story_quests.ts` 不许 import `dialogue.ts`:本文件声明结构相同的 `StoryQuestStatus`,`350` 用类型层断言 `Same<StoryQuestStatus, QuestStatus>` 钉住。
7. 【L2,L4 / L5 必读】`assertStoryQuests(npcs, table)` 的 `npcs` 必须是**完整**基础名册(`OVERWORLD_NPCS` 与 16 位新居民的并集):旧 `quest.id` 要参与「全仓唯一」与 `requires` 引用(`350-8d` 钉着)。门引用的口径是「表里只要有差事用到某道门,这道门引用的差事 id 就必须都在表里」,所以 L4 分批合入时**批次顺序不能换**:门 B 要求 `quest_cavern_main3` 已在批 2、门 C 要求八章 `*_main3` 全部已在,否则中间批次装配即抛。
8. 【L2 取舍】`accepted` 的 relay 会挡住发布者名下后面的差事(§6.3 第 4 条,`350-3c` 钉着)。若嫌卡手,改法是 `currentQuestOf` 里 accepted 的查找跳过 `kind === 'relay'`,一行,但要同时改 `350-3c` 的期望来源,不放宽断言。
9. 【L1】为了让 `340-5` 能把坏数据直接喂给自检,`story_npcs.ts` 在任务书要求的 `STORY_NPCS` 与 `STORY_NPC_SPOTS` 之外多导出 `STORY_ROWS`、`buildStoryNpcs`、`StoryRow`;保留。
10. 【口径】差事总数:我按表格行 grep 得 32 / 12 / 25 / 14 = 83,与本稿 §3.2 的合计 83 总数一致,只是按 kind 的拆分(本稿 44 / 8 / 21 / 10)对不上;仍不算核实,L4 必须从数据里数。**【L4 落地订正,2026-12-05】**数据里数出新增 65 条(deliver 26 / show 8 / relay 21 / report 10)、含旧 18 条共 83 条,按 kind 是 44 / 8 / 21 / 10,与 §3.2 逐格一致;32 / 12 / 25 / 14 在数据里数不出来、作废(它是按设计稿表格行 grep 的,行内出现的 kind 字样被重复计数,这是推断、没复现那条 grep)。独立复核见 `GAME-VISION.md` §5.4「故事 L4 合入」条。

### 9.1 车道总表

| 车道 | 内容 | 测试号 | 依赖 | 碰在跑车道的文件 | 能否现在开 |
| :-: | :--- | :-: | :--- | :--- | :--- |
| L1 | 16 位新居民名册与站位表 | 340-349 | 无 | 无 | 能 |
| L2 | 差事类型与纯函数(`questsOf` 等) | 350-359 | 无(测试自带夹具名册) | 无 | 能,与 L1 并行 |
| L3 | 搭话结算接线(`npc_talk.ts`) | 360-369 | L1、L2 | 无独占冲突,但见 L3 备注 | L1、L2 合入后 |
| L4 | 65 条差事数据与 195 句台词 | 370-379 | L1、L2 | 无 | L1、L2 合入后,可与 L3 并行 |
| L5 | 激活 + 账本上限 + 三处旧判据期望 | 380-389 | L1~L4 | `index.ts`、`db/**`(g35save) | **等 g35save 合入后再开**(后补:g35save 已于 `286c91e` 合入,L5 已于 2026-12-05 落地,实际用了 380 / 381 两个编号,见 `GAME-VISION.md` §5.4「故事 L5 合入」条) |
| L6 | 头顶感叹号 / 问号(第二期) | 390-399 | L2、L5 | `net/room.ts`(g35save)、`stage/**`(g37visual) | **等 g35save 与 g37visual 都合入后再开**(后补:两者与 L5 都已合入,L6 已于 2026-12-05 合入,见 `GAME-VISION.md` §5.4「故事 L6 合入」条) |
| L7 | 章末须打倒 Boss(第二期,条件) | 400-409 | L5 | `quests/**`、`db/**`(g35save) | **等 g35save 合入后再开**,且须待裁 3 选中 |
| L8 | 世界形态多样化(第二期,条件,先走 CR) | 410-419 | CR 批准 | `world/archive.ts`(g35save) | 待裁 3 + CR 批准后 |

### 9.2 L1~L5 逐条

**L1 新居民名册(`WS-FND-340..349`)**
- 独占:`server/src/npc/story_npcs.ts`(`STORY_NPCS: readonly NpcDef[]`、`STORY_NPC_SPOTS`)、`tests/WS-FND-340-story-npcs.test.ts`。
- 做什么:16 位 `NpcDef`(无 `quest` 字段;每人 `lines` 恰三句且互异,`persona` 含自己名字且 > 60 字,口径读自 `WS-FND-195:139-141`);站位表;装配期自检(`overworldCell` + `walkableFrom`:格子无物件、可走、区正确、距任一旧站位 ≥ 4,不合格即抛错,与 `NPC:314` 同风格)。
- 判据:340-1 id 唯一且不撞旧 19 位;340-2 台词与人设口径;340-3 站位格 obj 空、可走、区正确;340-4 新旧、新新两两最小间距(量出来,优先 ≥ 5.0,§5.3);340-5 缺站位加载即抛;340-6 `NPC_SPOTS` 键集合仍恰为旧 19 位(证明没碰冻结层)。
- 冲突点:无(新文件)。估量(推断,没量过):实现约 300 行,48 句台词 + 16 条人设为主要手写量。

**L2 差事纯函数(`WS-FND-350..359`)**
- 独占:`server/src/npc/story_quests.ts`、`tests/WS-FND-350-story-quests.test.ts`。
- 做什么:§6.2 的类型与 `questsOf / currentQuestOf / relayDueAt / storyGateOpen / storyQuestIds / missingStoryItemIds`;装配自检(id 拼法、`requires` 引用存在);数据通过参数或 import `STORY_QUESTS`,L2 自己的测试用夹具数据。
- 判据:350-1 无覆盖条目的居民 `questsOf` 只返回旧 `quest`(逐字节一致);350-2 `currentQuestOf` 排序键与 `accepted` 优先(§6.3);350-3 `relayDueAt`;350-4 `storyGateOpen` 三道门(§4.3);350-5 `missingStoryItemIds` 在夹具与真数据上为空;350-6 `storyQuestIds` 受 `activeNpcs()` 约束(§9.0 第 6 条);350-7 纯函数同输入同输出,不读全局。
- 冲突点:无。`story_quests.ts` 只 import `./defs.ts` 与 `shared/constants/items.ts`(§6.1 第 3 条)。

**L3 搭话结算接线(`WS-FND-360..369`)**
- 独占:`server/src/net/actions/npc_talk.ts`、`tests/WS-FND-360-story-talk.test.ts`。
- 做什么:§6.6 表里 `npc_talk.ts` 的 5 组改动(`knownQuestIds` 并入、`nearbyNpc` 静态兜底、6b 入口、预检与 `applyInventory` 的 `consume` 可空、回执 effect 加可选 `questKind`)。
- 判据:360-1 旧 `deliver` 回执 effect 与改前逐字段相同;360-2 `show` 不扣料;360-3 旧 `deliver` 的 ops 数组与改前逐元素相同;360-4 `relay` 在 `to` 处结算;360-5 `report` 一次搭话封账;360-6 背包装不下谢礼时不封账(`WS-FND-291` 预检);360-7 `knownQuestIds` 含新 id、存档读回不清;360-8 `nearbyNpc` 静态兜底只认 active 内居民。
- 冲突点:`npc_talk.ts` 不在 g35save / g37visual 的独占清单(任务书),但里面的 `npcTalkQuestCodesOf`、`restoreNpcTalkQuests`(`TALK:132` 起)是存档读写接口,**g35save 若改它们的签名会撞**。【没验到】g35save 是否动这几个函数,L3 开工前须向主协调者确认。另有 `ui/npc_panel.ts:206` 的回执容忍度(§6.4 末句)属 g37visual:先读,不容忍则服务端补合法占位,不动 `ui/**`。

**L4 差事数据(`WS-FND-370..379`)**
- 独占:`server/src/npc/story_quest_data.ts`、`tests/WS-FND-370-story-quest-data.test.ts`。
- 做什么:§2、§3 的 65 条(deliver 26 / show 8 / relay 21 / report 10)与每条 3 句台词(195 句,第三句必带下一站线索,§6.8 第 3 条)。按章分批追加:批 1 序章 + 第一二章;批 2 第三四章;批 3 第五六章;批 4 第七八章;批 5 终章 + 两条链。
- 判据:370-1 总数与 kind 分布;370-2 物品 id 全在冻结表;370-3 谢礼 value > 0 且不在 746..754;370-4 `deliver / show` 需求物为天然采集物且世界存量 ≥ needCount×3(读 `WS-FND-195:145` 口径);370-5 `giver / to` 都在两份名册里;370-6 `requires` 无环且全部可达;370-7 台词三句互异、第三句含居民名或方位词;370-8 id ≤ 64 字符且 18 + 已激活条数 ≤ 当前上限;370-9 标题唯一。
- **【L4 落地订正,2026-12-05】**落地的判据是 `WS-FND-370-0` ~ `370-12`(13 条),与上面的清单不同:0 名册并集 35 位且数据 65 条;1 整表过 `assertStoryQuests`;2 物品 id 在冻结表、谢礼有价值、需求物天然可采且存量 ≥ 件数 × 3;3 id 全仓唯一、拼法与章一致、命名族齐全、标题唯一;4 发布者与收话人在并集名册、kind 与 need / to 一致;5 台词三句互异、14~80 字、禁词、不剧透、道谢句带下一站线索;6 `requires` 无环且从零推演全部走得完;7 三道门引用;8 条数(按 kind、按章、门的直接引用数、每位居民的发布数)的字面量;9 数据文件零运行时 import 与零副作用(读源码文本);10 十六位新居民每人至少一条;11 找茬函数自己有牙(车道自报 29 个表夹具加 5 个源码夹具);12 逐行对照设计稿 §2 / §3(发布者、收话人、kind、需求物、谢礼、前置、表序)。「id ≤ 64 字符且 18 + 已激活条数 ≤ 当前上限」没有单列成一条判据(最长 id 21 字符,条数与上限的关系归 L5)。
- 冲突点:无(新文件,合入后惰性)。估量(推断):数据约 700 行。

**L5 激活与账本(`WS-FND-380..389`)**
- 独占:`server/src/index.ts`(仅 523 一行)、`server/src/db/repo.ts`(仅 2036 常量与 2035 / 2042 注释)、对 `WS-FND-195 / 222 / 297 / 209` 的期望来源修改(§8.3)、`tests/WS-FND-380-story-activate.test.ts`。
- 判据:380-1 并集名册 35 位;380-2 基础 19 位字面量仍全在;380-3 旧档读回 18 条完好;380-4 新 id 保存后读回不丢;380-5 新档进旧名册 18 条完好(§6.7 第 2 条);380-6 上限 128:130 条垃圾键只留 128;380-7 `createNpcLive` 仍只收 `OVERWORLD_NPCS`(活居民仍 19 位)。
- **【L5 落地订正,2026-12-05】**落地的判据是 `WS-FND-380-1` ~ `380-13`(13 条)与 `WS-FND-381-0` ~ `381-6`(7 条),与上面的清单不同:380-1 装配主世界后 35 位并集(旧 19 在前、新 16 在后)、差事表 65 条、站位表 16 位已灌;380-2 基础 19 位的 id / 名字 / 站位 / `quest` 字面量仍全在、顺序在最前;380-3 旧档(只含旧 18 条差事码)入场读回 18 条;380-4 新差事码保存、重起进程后读回不丢(真实 sqlite 临时库);380-5 新档遇到旧名册:旧 18 条完好、新 id 被如实滤掉、不崩;380-6 账本上限 128(常量值、130 条垃圾键只留 128、127 / 128 / 129 边界、做完 83 条往返不丢);380-7 活态内核仍只收旧 19 位(sqlite 路径);380-8 搭话接取 → 交付 → 谢礼落背包 → 已交不再发奖;380-9 relay 发布者处接下、收话人处完成并发谢礼;380-10 读库故障注入下 35 位全被入口闸拦、零副作用;380-11 下行 NPC 帧 35 条、16 位新居民坐标等于站位表;380-12 内存装配路径的活态内核同样只收旧 19 位;380-13 居民库不可用、走 catch 降级的第三处 `createNpcLive` 同样只收旧 19 位(380-12 / 13 是变异 L5-04 存活之后补的)。381 是 L3 / L4 交界缺陷(relay 收话人念发布者催办句)的修复判据,见 `GAME-VISION.md` §5.4「故事 L5 合入」条。原清单里「380-3 旧档读回 18 条完好」等条保留,但「名册与差事表不一致会让 `assertStoryQuests` 抛错」不成立:它生产零调用,实际是静默丢账(G52)。
- 冲突点:**`index.ts` 与 `db/**` 是 g35save 的独占文件 ⇒ 等 g35save 合入后再开**。若 g35save 不接受抬上限,回退方案见 §8.1 第 3 条(激活批次不超过 46 条)。**【L5 落地订正,2026-12-05】**g35save 已于 `286c91e` 合入、没有挡 L5;L5 取「抬上限到 128」、没有走「激活批次不超过 46 条」的回退方案,一次激活全部 83 条。

### 9.3 L6~L8 逐条(第二期,条件车道)

**L6 头顶感叹号 / 问号(`WS-FND-390..399`)**
- 独占:`tests/WS-FND-390-story-marks.test.ts`;要改的文件分属三处:`server/src/net/actions/npc_talk.ts`(`npcQuestStatesOf` 按 `currentQuestOf` 多出一个「亮什么」读口)、`server/src/net/room.ts`(`npcQuests` JSON 帧拼装,g35save)、`client/src/stage/npc_quest_progress.ts`(读新字段,g37visual)。
- 做什么:`npcQuests` 帧(`{t:'npcQuests', s:{居民id:1|2}}`,不在冻结层,读码)新增一个**可选**字段,只对新居民与「有新差事待出牌的旧居民」亮;旧字段 `s` 的键集合与值码不变,所以 `WS-FND-284` 的 `ALL18` 不动(推断)。(后补:**这条「新字段进旧帧」的做法没有采用**,旧帧 `s` 的键集合与值码、`npcQuestStatesOf` 的 18 键都没动,新数据走独立帧 `{t:'npcStory', s:{a?, d?, n?}}`,见 `GAME-VISION.md` §5.4「故事 L6 合入」条)
- 判据:390-1 旧帧字节不变(不带新字段时);390-2 新居民有差事待接时亮感叹号;390-3 `relay` 的收信人在账本 `accepted` 时亮问号;390-4 旧居民旧差事交完、新差事待出牌时重新亮;390-5 客户端对名册外 id 照收(读码已知 `parseNpcQuestsFrame` 不拒,见 findings 71 节)。(后补:实际判据编号与上面不同,以 `WS-FND-390` ~ `399` 十个套件为准:390 读口、391 房间读口、392 运输层、393 旧帧不变、394 解帧、395 折叠、396 note 显示、397 客户端会话、398 接线源码钉、399 真进程端到端;「对名册外 id 照收」这一条没有单独判据:`parseNpcStoryFrame` 对线上给的任意非空 id 照收,`394-5` 钉的是 `constructor` / `toString` 不撞原型)
- 冲突点:**`net/room.ts`(g35save)与 `stage/**`(g37visual)都要碰 ⇒ 等 g35save 与 g37visual 都合入后再开**。【没验到】`WS-FND-284` 里是否有「整帧 JSON 逐字节」的断言(我只核了键集合与计数);L6 开工第一步先读 284 全文。(后补:L6 已读;284 里没有帧逐字节断言,但有一批源码字面钉——`t: 'npcQuests'` 恰 1 次、`sendJson(c, { t: 'npcQuests', s });`、`pushNpcQuests(c);` 恰 3 次、连接初值 `npcSeen: null,` 字面、`onNpcQuests` 回调签名、`main.ts` 注入句等,车道读码;新代码因此全部只追加在这些字面之后、不夹进它们之间,`WS-FND-398` 把「放在哪」也钉住)
- 取舍(推断):`deliver / show` 的问号需要背包件数,服务端不在 200ms 门里重算背包,所以只让 `relay / report` 走服务端字段,`deliver / show` 的问号仍由客户端用背包算;这一条见 §10.5 待裁 3 的选项。

**L7 章末须打倒 Boss(`WS-FND-400..409`,条件)**
- 独占:`tests/WS-FND-400-story-boss-witness.test.ts`;要改:`server/src/sim/world_sim.ts`(`settleBossDefeat`,`4968` 起,参战循环补发总线事件)、`server/src/quests/**`(订阅并记账,g35save)、`server/src/db/repo.ts`(新键 `$qp`,g35save)。
- 做什么:给每个参战者留一条「打倒过某 Boss」的持久记录(读码:现状 `settleBossDefeat` 无总线事件、无持久记录,见 §4.1 第 4 条);章末差事 `*_main3` 的前置多一条该 Boss 的见证。
- 判据:400-1 参战者(不只最后一击者)都收到事件;400-2 事件不改变 `mainline_boss_progress` 的现有帧字节(`WS-FND-311`);400-3 `$qp` 读写往返;400-4 旧档无 `$qp` 时全部按「未见证」处理。
- 冲突点:**`quests/**` 与 `db/**` 是 g35save 的 ⇒ 等 g35save 合入后再开**,且须 §10.5 待裁 3 选中。不开它第一波照样完整(章末差事不依赖 Boss,§4.2)。

**L8 世界形态多样化(`WS-FND-410..419`,条件,先走 CR)**
- 独占:`tests/WS-FND-410-world-variety.test.ts`;要改:`shared/world/overworld.ts`、`shared/world/landmarks.ts`(**冻结层,必须先过 CR**,草案见 `docs/STORY-CR-DRAFT.md`)、`server/src/world/archive.ts`(旧存档块与新地形的接缝策略,g35save)。
- 做什么:§10.2 的「必须动 `shared/world/**`」那一类;每条改动单独一个小 CR 条目,按群系分批,不一次改整张图。
- 判据(拟):410-1 主世界仍确定性(同种子两次生成逐字节相同);410-2 19 位旧居民站位格仍合格(`NPC_SPOTS` 不变);410-3 16 位新居民站位格仍合格;410-4 八座祭坛、八处营地坐标与出生点不变;410-5 新地标号在 778..799 内且不撞既有 760..777(读码 `landmarks.ts`)。
- 冲突点:`world/archive.ts` 属 g35save ⇒ **等 g35save 合入后再开**;冻结层改动要 CR 批准在前。【没验到】g40 的只读调查内容我不知道,开 L8 前要先读它的结论。

### 9.4 与三条在跑车道的冲突汇总(读码 + 推断)

| 在跑车道 | 独占文件 | 第一波(L1~L4)是否碰 | 哪条车道碰、碰哪 | 处理 |
| :--- | :--- | :-: | :--- | :--- |
| g35save | `index.ts` | 否 | L5:`index.ts:523` 一行(并集名册) | 等其合入后再开 L5 |
| g35save | `net/room.ts` | 否 | L6:`npcQuests` 帧拼装 | 等其合入后再开 L6;`npcFrame()`(`room.ts:7032`)零 diff(后补:g35save 已合入、L6 已落地;`npcFrame()` 与 `npcQuestsOf` 没动,L6 在 `room.ts` 只加了 `npcStoryOf` 读口) |
| g35save | `quests/**` | 否 | L7:订阅 Boss 见证 | 等其合入后再开 L7;本稿所有章都不碰 `mainline.ts`(§4.1) |
| g35save | `db/**` | 否 | L5:`repo.ts:2036` 常量;L7:`$qp` 新键 | 等其合入后再开 |
| g35save | `world/archive.ts` | 否 | L8:旧块与新地形接缝 | 等其合入后再开 |
| g37visual | `boot.ts` | 否 | 无(新居民立牌靠 `characterAtlasId` 稳定取图,零改动,读码 `boot.ts:521-535`) | 零 diff |
| g37visual | `stage/**` | 否 | L6:`npc_quest_progress.ts` | 等其合入后再开 L6(后补:g37visual 已合入、L6 已落地,只在 `npc_quest_progress.ts` 尾部追加纯函数) |
| g37visual | `ui/**` | 否 | L3 备注:`npc_panel.ts:206` 对无 `needItemId` 回执的容忍度【没验到】 | 先读;不容忍就服务端补合法占位,不动 `ui/**` |
| g37visual | `action_entry.ts`、`main.ts` | 否 | 无;`AGENTS.md` 禁止往 `main.ts` 指定的两段加东西 | 零 diff |
| g40 | 只读调查 | 否 | 无写冲突;结论可能影响 §10 | 开 L8 前读结论 |

- 【推断】第一波 L1~L4 共 4 条车道、0 个在跑车道文件;L3 改的 `net/actions/npc_talk.ts` 不在任何一方的独占清单(任务书),唯一风险是 g35save 改其中的存档读写函数签名(§9.2 L3 冲突点)。
- 【推断】估量(没量过,只按 §9.2 各条估):L1 约 300 行 + 48 句台词与 16 条人设;L2 约 250 行;L3 约 150 行 diff;L4 约 700 行数据与 195 句台词;L5 约 10 行代码 + 三处旧判据的期望来源改动。台词与数据是最大块手写量,瓶颈在 L4。

---

## 10 世界形态、第一波副作用与待裁事项

### 10.1 各群系现有地貌与缺口(我跑了 `story_probe.mjs`;缺口栏是推断)

【我跑了】用 `/opt/node24/bin/node --no-warnings` 对 `overworld()` 做只读统计(一次生成约 857 ms):陆地 148122 格,路 6683,栈桥 103,台阶 68,物件格 20596。

| 区域 | 格数 | 高程占比 % 深/地/台/崖 | 物件密度 | 现有特征(读码 `OW`) | 缺口(推断) |
| :--- | :-: | :-: | :-: | :--- | :--- |
| 镇 | 5024 | 0/100/0/0 | 5.8% | 广场、工坊街、出生点 | 纯平地;作新手区可以不改 |
| 草甸 | 25669 | 4/91/5/0 | 21.7% | 暖松、甜莓、风草 | 最大一块区域,几乎全平;缺缓坡与水景 |
| 河谷 | 15551 | 5/94/1/0 | 19.5% | 河、镜湖、农庄 | 有水没落差;缺瀑布、水车一类的高差景 |
| 绯樱 | 14217 | 1/31/65/3 | 12.5% | 65% 台地、温泉、神社 | 已是全图起伏最足的区,缺口小 |
| 竹林 | 17053 | 1/89/10/0 | 14.7% | 听竹小筑 | 地标仅 1 处;缺高台与可识别的路标 |
| 溶洞 | 14992 | 2/79/10/9 | 9.3% | 熔岩池、石阶入口、矿工营地 | 没有「洞窟入口」这种地形,靠台词说「被山围着」 |
| 绿洲 | 16197 | 2/90/5/2 | 8.3% | 地表 98% 金沙、星沙集市、金字塔 | 单色;缺沙丘起伏、绿洲水体 |
| 甜点 | 14467 | 4/91/3/2 | 10.7% | 巧克力池、姜饼糖屋、蛋糕山 | **没有任何地势规则**,蛋糕山顶只是地标不是地形 |
| 云海 | 13659 | 0/22/23/54 | 17.7% | 54% 崖、码头 | 已有高差;缺独立浮岛 |
| 遗迹 | 11066 | 3/91/3/3 | 6.3% | 发条考古营、时间神殿 | 物件最疏、几乎全平;缺下沉广场、残墙群 |
| 灯塔岛 | 227 | — | — | 栈桥尽头,(492,252) 附近 | 够用 |

- 【我跑了】全图没有瀑布、峡谷、环形山口、独立浮岛;流体只有河、湖、温泉、熔岩、巧克力。草甸、河谷、竹林、绿洲、甜点、遗迹六区 90% 以上是平地。
- 【读码】地标 18 种占 `760..777`,号段 `760..799`,空号 `778..799` 共 22 个(`landmarks.ts`);地标不是物品,进不了背包。
- 【推断】圣经里的「地窖旧门」「蛋糕山顶蜡烛」「云铺成的路」第一波全部只落在台词与差事文案,不依赖任何地形或地标改动。**第一波(L1~L4)不要求世界形态有任何变化。**

### 10.2 两类改动:只改 server / 客户端,与必须动 `shared/world/**`

| 改动 | 只改 server / 客户端能做吗 | 依据与代价 |
| :--- | :-: | :--- |
| 新居民站位(16 位) | 能 | 站位表放 `story_npcs.ts`,装配期自检(§1.1);`OW` 的 `NPC_SPOTS` 不动 |
| 差事、台词、章节、门 | 能 | §2~§6;全在 `server/src/npc/` 与 `npc_talk.ts` |
| 新居民立牌 | 能,客户端零改动 | 读码 `boot.ts:521-535` 按 `characterAtlasId(id)` 取六张脸之一 |
| 营地新外观、新立牌脸 | 能,但归 g37visual | 画面车道的事,本稿不拆 |
| 地势规则(瀑布台阶、沙丘、糖霜台地) | **不能** | 在 `OW` 的 `shapeLand / shapeTerrain`(295-425),改整张图的字节;走 CR |
| 新地标(778..799) | **不能** | 在 `landmarks.ts`;走 CR |
| 撒点与物件(`SCATTER`) | **不能** | 在 `OW:924-1010`;走 CR |
| 站位附近清场 | **不能** | 在 `OW:727-731`(`buildSites` 里清物件并上锁);只对 `NPC_SPOTS` 里的 19 位生效 |
| 装配期 `sim.setCell` 补景 | 技术上能,不推荐 | `index.ts:520` 已有这个口子;但 (a) `index.ts` 属 g35save;(b) 读档只覆盖库里有的块,**已存档的块会盖掉补景**(`index.ts:488-514` 注释);(c) 补景不是确定性生成的一部分,同种子两台服务器可能不同 |

- 【我跑了】客户端对 `world/overworld` 的 import 为 0 命中;`design_world.ts` 与 `boot.ts` 命中的是 `design.ts`。⇒ 客户端不本地重算主世界,地形全来自服务器下发的块。【推断】所以改 `OW` 的影响面是服务端生成器、测试与已存档的块,客户端不需要同步改。
- 【读码】`server/src/world/` 只有 `archive / chunk / fluid / grid / vision` 五个文件,边表 `build: ['world']`(`WS-FND-244`);世界生成不在 server,在 `shared/`。
- 【读码】`WS-FND-195` 里没有主世界整体指纹断言(我跑了 grep),但有「19 位站位格是空地、走得到」「祭坛 / 营地坐标」等断言;改地形必须保住这些(L8 判据 410-2、410-4)。
- 【没验到】`shared/world/landmarks.ts` 是否计入内容指纹。CR-16 的教训是改 `shared/constants/**` 会漂指纹;地标在 `shared/world/`,不在 constants,但我没查指纹的取材范围。CR 草案里要求先验。

### 10.3 设计图与主世界的边界、存档覆盖风险

1. 【读码】主世界 512×512 来自 `shared/world/overworld.ts`;`design.ts` 是 192×192 的设计图世界。`index.ts:488-514` 要求设计图在 `restoreWorldFromDb` 之前盖,因为读档只覆盖库里有的块。客户端有「服务器块 / 设计图占位」二态(没拿到块时画 `design.ts`)。
2. 【读码】`index.ts:523` 的 `setActiveNpcs(OVERWORLD_NPCS)` 只在主世界(`ow !== null`)分支;非主世界房间用默认名册 `NPCS`(4 位,`WS-FND-284:152` 的用例标题)。⇒ 本稿的 35 位居民与 83 条差事**只在主世界生效**,设计图世界不受影响。这也是 §9.0 第 6 条「`storyQuestIds` 只认 `activeNpcs()` 内居民」成立的原因。
3. 【推断】本稿所有世界形态建议都只针对主世界(`overworld.ts`),不动 `design.ts`。
4. 【推断·存档覆盖风险】对已运行的主世界存档,改 `OW` 后:库里写过的块保持旧地形,没写过的块吃新生成器,同一座山可能在块边界上被切成两种样子。L8 开工前必须先问 g35save:`archive.ts` 的落库粒度(只存玩家改过的块,还是全存)。【没验到】线上库实际存了多少块,我没有读线上库的权限与理由,也不应读。
5. 【推断】两条可行路线,不二选一,由待裁 3 决定:(甲)只在新世界(新库 / 新种子)生效,旧档不变;(乙)出一份迁移步骤,把新生成器的结果灌进「库里没有的块」,并明确「已有的块不改」。**不建议**去改「库里已有的块」,那等于动玩家的建筑。

### 10.4 第一波的副作用(读码 + 推断)

1. 【读码】活态内核 `LIVING_NPC_MAX_ACTIVE = 24`,按 npcId 字典序取前 24 位;`index.ts:559/562/565` 的 `createNpcLive(..., OVERWORLD_NPCS, ...)` 在本稿里不动 ⇒ 活居民仍是旧 19 位。新居民**不占名额、不挤旧居民、不加重繁衍的 `POPULATION_FULL`**。
2. 【推断】若将来要让新居民进内核:最多再容 5 位(24 − 19,恰好满额),第 6 位起会把字典序靠后的旧居民挤成「留在 home」;而且要改 `index.ts` 三处并复核 `WS-FND-209 / 222 / 255`(它们都以 `OVERWORLD_NPCS` 派生期望)。见 §10.5 待裁 2。
3. 【推断】新居民**站桩**:不走动、不采集、不落居民行(WS-FND-255 的「每位居民一行」仍是 19 行);所以也**不发悬赏**(提案器从活居民库存挑报酬,读 findings 的悬赏调查)。
4. 【读码】下行名册 19 → 35 条。帧头 `count` 是 u16,常量 `NPC_MAX_PER_FRAME = 0xffff`(`delta.ts:1290`,我跑了 sed 读到字面值)远大于 35。【没验到】35 张立牌与名牌在真手机上的帧率与名牌条数上限;`GAME-VISION` G2 写明立牌是一个 Sprite 一个 draw call,多 16 个只是线性增量,但没有读数。
5. 【推断】GM 页的默认配置按 `activeNpcs()` 生成(依据:`WS-FND-195:153-158` 在 `setActiveNpcs(OVERWORLD_NPCS)` 之后断言 `cfg.npcs` 有 19 条且 `prompt = persona`);并集后 GM 配置变 35 条,所以新居民的 `persona` 必须写。【没验到】`server/src/npc/ai.ts:93` `defaultGmConfig` 的实现我没读全。
6. 【推断】新居民没有 wire quest ⇒ 头顶没有标记(§6.8);第一波靠道谢句指路。

### 10.5 待裁事项(5 条,选项给全;未裁前我按每条的推荐项写文档)

1. **L5 要动 g35save 的文件与三处旧判据的期望来源**(影响 §8.3、§6.5、§9.2 L5):
   - 选项 A(推荐):抬 `PLAYER_LEDGER_QUEST_MAX` 64 → 128;`WS-FND-195`(装配用例)、`222-1`、`297`(上限三处)改期望来源,`eq` 不放宽成 `>=`;同轮改 `repo.ts` 注释。
   - 选项 B:不抬上限,新差事分批激活到总数 ≤ 64(18 + 46),`297` 不动;`195`、`222-1` 仍要改(并集名册必然让它们变红)。代价:L4 的批 4、批 5 与两条链要等以后。
   - 选项 C:不改任何旧判据 ⇒ 新居民不能进 `setActiveNpcs`,需要 `net/room.ts` 的 `npcFrame()` 另拼静态名册(g35save 的 diff),且 `222-1` 仍会红;不推荐。
   - 同时请裁定:A / B 里「改期望来源」是否算任务书里的「判据常量一律不动」。我的读法是不算(常量值如 19 / 18 / 64 的字面量断言仍在,只是装配用例的期望改成并集派生),但这是你的纪律。
2. **新居民是否进活态内核**(影响 §1.1、§10.4):
   - 选项 A(推荐):全部站桩,不进 `createNpcLive`;代价:不走动、不发悬赏。
   - 选项 B:挑最多 5 位进内核(建议阿绘、鸽哨、梆子、海叔、闪闪这类「本该走动」者);要改 `index.ts` 三行并复核 `209 / 222 / 255`,等 g35save。
   - 选项 C:16 位全进内核;会超 24 上限,不可行,列出只为排除。
3. **第二期条件车道开哪些**(影响 §4.5、§6.8、§9.3、§10.3):
   - 选项 A(推荐):第一波 L1~L5 全部落地并有真浏览器读数之后再议。
   - 选项 B:先开 L6(头顶标记)。取舍:`relay / report` 走服务端字段、`deliver / show` 仍由客户端用背包算。
   - 选项 C:先走 L8 的 CR(世界形态),世界路线二选一:(甲)只在新库 / 新种子生效;(乙)出迁移步骤,只灌「库里没有的块」。不建议改库里已有的块。
   - L7(章末须打倒 Boss)只在「有真浏览器取证证明 Boss 战能走通」之后才值得开,所以不单列选项。
4. **故事层面五条默认值是否接受**(圣经 §10):「停摆之夜」起因;「音」只是概念不进背包;终章「第九声笑」第一波为单人可走完;阿绯是绯月的分身(收尾台词不可删);姜饼巨魔「大肥鸡」只停在台词层。选项:A 全部按默认;B 逐条指定改哪条。改起因会连动蛋糕山、发条重骑、庆典三处,所以请先裁这一条。
5. **门的数量**(影响 §2、§4.3):
   - 选项 A(推荐):三道门 A / B / C,「参拜」= 章末差事 `*_main3` 完成。
   - 选项 B:去掉门 B,遗迹章 6 行前置由「门 B」改「门 A」,只改数据不改形状。
   - 选项 C:去掉全部门,所有章并行;终章仍要八章 `*_main3`(即保留门 C)。
