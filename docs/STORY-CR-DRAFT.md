# STORY-CR-DRAFT —— 故事与内容扩编的冻结层变更请求草案(设计稿,不登记)

> 车道:`lane/story`(基底 `7986520`)。**只写文档**:不改代码、不改 `shared/**`、不 commit。
> 配套:`docs/STORY-BIBLE.md`(讲什么故事)、`docs/CONTENT-PLAN.md`(怎么落地)。
> 标注约定同 CONTENT-PLAN:**读码** / **我跑了** / **推断** / **没验到**。出处缩写:`OW` = `shared/world/overworld.ts`;`NPC` = `server/src/npc/overworld_npcs.ts`;`REPO` = `server/src/db/repo.ts`。
> 本文**不登记**到 `docs/CHANGE_REQUESTS.md`:该文件是 Lead 裁决的台账,格式头为 `## [CR-编号] YYYY-MM-DD 提出人` 加 文件与符号 / 原因 / 影响面 / 建议改法 / Lead 裁决五项(读码 `CHANGE_REQUESTS.md:1-12`),现有最大编号 CR-31(读码 `:3647`)。下面的 `[CR-STORY-n]` 是占位名,不占 CR 号,由 Lead 登记时再分配。

---

## 0 结论

**第一波(CONTENT-PLAN 车道 L1~L5):不需要 CR。**

理由一句话:新居民的站位另开 server 侧表、多差事走覆盖表并保持线格式不变、章只派生自存档 `$q`,三件事都不碰 `shared/**` 的任何符号。下表逐项给出「会不会碰冻结层」与读码证据。

| 触发点 | 要 CR 吗 | 绕法 | 证据(读码,除非另注) |
| :--- | :-: | :--- | :--- |
| 新增 16 位居民的站位 | 否 | `server/src/npc/story_npcs.ts` 自带 `STORY_NPC_SPOTS`;装配期用 `overworldCell` + `walkableFrom` 自检,不合格即抛错。**`OW` 的 `NPC_SPOTS` 一个键都不加** | `NPC_SPOTS` 是 `OW` 模块级 IIFE(`OW:136-162`);`OVERWORLD_NPCS` 对缺站位的人在模块加载时 `throw`(`NPC:314`);`WS-FND-195:127-129` 钉死「名册 19 位、id 去重、`Object.keys(NPC_SPOTS)` 等于名册 id 集」。把新人塞进任何一边都会让这三条红,所以只能旁路 |
| 新站位不被生成器清物件、上锁 | 否(用判据补) | 生成器只对 `NPC_SPOTS` 里的 19 位清物件并上锁(`OW:727-731`);新站位靠「我跑了 `story_probe2`:16 格 obj 空、可达、区正确、距旧站位 ≥ 4.1」加落地车道 L1 的判据 340-3 兜住 | 推断:地势或撒点一动,这 16 格可能被占;所以判据必须进 L1,而不是只信 CONTENT-PLAN §1.2 的表 |
| 一人多件差事 | 否 | `NpcDef.quest` 单槽原样保留为首件;额外差事在 `story_quests.ts` / `story_quest_data.ts` 的覆盖表,读口 `questsOf(npc)` | NPC 帧一人一槽 quest、`NPC_WIRE_VERSION=1`(`shared/net/delta.ts:1282-1450`);下行仍只发那一槽,线格式字节不变 |
| 「无物品」差事(`relay` / `report`) | 否 | 另开 `StoryQuest`,不扩 `NpcQuest` | `missingItemIds` 用 `ITEM_BY_ID.has` 校验 `needItemId`(`server/src/npc/defs.ts:207`),无物品差事塞不进旧形状 |
| 加「章」、门 A / B / C | 否 | 章 = 差事前置图,完成态派生自 `$q`;不进 `mainline.ts`,不加第七步 | `MAINLINE_STEP_IDS` 六步(`mainline.ts:64`);`WS-FND-311` 逐字节钉 `progress=2/6` 的帧;主线账本是内存 Map(G30) |
| 抬 `PLAYER_LEDGER_QUEST_MAX` 64 → 128 | 否(不属 shared) | 改 `REPO:2036` 常量 | 常量在 `server/src/db/`,属 g35save 的领地,走他们的合入流程,**不是冻结层 CR** |
| 新居民头顶感叹号 / 问号 | 否 | 第二期放进 `npcQuests` JSON 帧的新可选字段 | 该帧是 `{t:'npcQuests', s:{居民id:1\|2}}` 的 JSON,不在冻结层;客户端 `parseNpcQuestsFrame` 对名册外 id 照收(findings 71 节)(后补:L6 实际另开了 `{t:'npcStory'}` 帧、没有扩 `npcQuests`,见 `CONTENT-PLAN.md` §9.3 L6 的后补句;仍不在冻结层、没走 CR) |
| 新增物品(「音」、凭证物) | 否 | 本稿**不新增任何物品**:「音」只是故事概念,进度由差事完成态推出 | 圣经 §10 第 2 条;`shared/constants/**` 的改动会漂内容指纹(CR-16 教训,`CHANGE_REQUESTS.md` 历史) |
| 下行名册 19 → 35 条 | 否 | 无 | `NPC_MAX_PER_FRAME = 0xffff`(`delta.ts:1290`,我跑了 sed 读到字面值) |

- 【推断】上表任一行若被主协调者驳回(例如要求「新居民必须能走动、必须有头顶标记且走线格式」),才会转入下面第 1 节的条件提案。
- 【读码】本稿没有一处要改 `shared/constants/**`,所以内容指纹不漂;也不动 `shared/world/**`,所以主世界同种子逐字节不变。

---

## 1 条件性后续提案(第二期;未裁前不执行)

三条都**不是**第一波的前置;只在 CONTENT-PLAN §10.5 待裁 3 选中对应选项后才需要登记。

### [CR-STORY-1] YYYY-MM-DD story 车道 —— 主世界地貌多样化(对应车道 L8)

- **文件与符号**:`shared/world/overworld.ts` 的 `shapeLand / shapeTerrain`(`OW:295-425`)、`SCATTER`(`OW:924-1010`)、`buildSites`(`OW:709-740`,站位清场在 `727-731`);`shared/world/landmarks.ts` 的 `Landmark` 枚举(占 `760..777`,`LANDMARK_ID_MAX = 799`,空号 `778..799` 共 22 个;读码 `landmarks.ts:10, 44, 50`)。
- **原因**:【我跑了】`story_probe.mjs` 实测草甸、河谷、竹林、绿洲、甜点、遗迹六区 90% 以上是平地;全图没有瀑布、峡谷、环形山口、独立浮岛;甜点奇境没有任何地势规则,「蛋糕山」只是地标不是地形;流体只有河、湖、温泉、熔岩、巧克力。故事圣经里的「发条城」「云铺的路」「蛋糕山」在画面上都只能靠台词。
- **影响面**:服务端生成器与 `WS-FND-195`(祭坛 / 营地 / 站位格断言,`195:127-148` 一带)、`WS-FND-281`(用 `NPC_SPOTS` 键,`281:483`);已存档的块(`server/src/world/archive.ts`,g35save);客户端不本地重算主世界(我跑了:`client/src` 对 `world/overworld` 的 import 为 0 命中),所以客户端不需同步改。【没验到】`landmarks.ts` 是否计入内容指纹:CR-16 只证明改 `shared/constants/**` 会漂,地标在 `shared/world/`,指纹取材范围我没查。**登记前必须先验这一条。**
- **建议改法**:
  1. 不一次改整张图;每批只动一个群系,每批一个子 CR(先草甸、河谷、甜点三个最平的区)。
  2. 每批必须保住:同种子两次生成逐字节相同;19 位旧居民与 16 位新居民站位格仍合格;八座祭坛、八处营地、出生点坐标不变;新地标号只用 `778..799`,不碰既有 `760..777`。
  3. 存档路线二选一(CONTENT-PLAN §10.3 第 5 条):甲 = 只在新库 / 新种子生效;乙 = 出迁移步骤,只灌「库里没有的块」。**不建议改库里已有的块**,那等于动玩家的建筑。
- **Lead 裁决**:(待裁)

### [CR-STORY-2] YYYY-MM-DD story 车道 —— NPC 帧每人多槽 quest(不推荐,仅为排除记录)

- **文件与符号**:`shared/net/delta.ts` 的 `NpcWireQuest`、`encodeNpcFrame`、`decodeNpcFrame`、`NPC_WIRE_VERSION`(`delta.ts:1282-1450`)。
- **原因**:单槽 quest 使新居民头顶永远没有标记(CONTENT-PLAN §6.8)。
- **为什么不推荐**:同一目标走 `npcQuests` JSON 帧即可达成,该帧不在冻结层;线格式升版会连带 `WS-FND-188 / 222 / 251 / 284` 及客户端 `decodeNpcFrame`。【没验到】`NPC_WIRE_VERSION` 升版是否牵动 `PROTOCOL_VERSION`(`WS-FND-222` 引用了它),我没读。
- **影响面**:上述四个判据文件、客户端解码、握手。
- **建议改法**:不做。若 JSON 帧方案被证明不够,再重开本条。
- **Lead 裁决**:(待裁,建议驳回)

### [CR-STORY-3] YYYY-MM-DD story 车道 —— 把 16 个站位并入 `NPC_SPOTS`(已排除)

- **文件与符号**:`OW` 的 `NPC_SPOTS`(`OW:136-162`)。
- **为什么排除**:`NPC_SPOTS` 与 `OVERWORLD_NPCS` 必须一一对应(`195:129`),所以并入站位就要把 16 位同时并入 `OVERWORLD_NPCS`,让 `195:127` 的 19、`195:148` 的 18、`WS-FND-280 / 284 / 297` 的 18 条差事口径全部连锁变红,并让居民全进活态内核而撞 `LIVING_NPC_MAX_ACTIVE = 24`。收益(站位被生成器清物件上锁)可以用 L1 的装配期自检代替。
- **Lead 裁决**:(待裁,建议驳回)

---

## 2 本文件的使用方式

1. 第一波开工**不需要**任何人批准 CR;只需主协调者裁 CONTENT-PLAN §10.5 的待裁 1(是否动 g35save 文件与三处旧判据的期望来源)。
2. 第二期若选中 L8,Lead 登记时把 `[CR-STORY-1]` 的日期、提出人、编号补全,再按批拆成子条目;本文件随即改为「已登记」并指向 `CHANGE_REQUESTS.md` 里的编号。
3. `WS-FND-133 / 139` 的 doc-sync 清单含 `docs/CHANGE_REQUESTS.md`、不含新增 `STORY-*`(findings 记录);本文件放在 `docs/` 下,按推断不会让它们变红。【没验到】有没有「docs 目录文件必须登记」的判据,我没找到。
