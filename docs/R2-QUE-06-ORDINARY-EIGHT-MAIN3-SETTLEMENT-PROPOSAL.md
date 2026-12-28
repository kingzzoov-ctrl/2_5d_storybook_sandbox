# QUE-06｜普通 V1 八处本人章末差事的原生存档交付提案（待选，HOLD）

**制作基线：** 原依赖分析基线 `94aedbbd6524afe1f8f3e9bb4606f409891ca6e5`；外部基线 `ade7c4a6ad8ecf40f3baec165ee800838643a6d3` 仅改四个客户端文件及 `tests/WS-FND-906-mobile-bag-panel.test.ts`。当前实际主干 [#1131](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1131) `32bab22fcca6d429a5f3b41fe5f1eb214e4f8e00`（2026-12-28）再仅修改 Room／use_item 的原 #227 对已熄灭原 #508、必然退款超容时预拒的窄源，不改变 NPC_TALK、个人差事冷热写法、原库存规则或入口。重新取得下列 28 个完整实际文件，仅 Room 指纹与相应行号变化。保留外部改动，未读取或执行该测试。这是源码依赖分析与可接手设计，不是实现、现存新授权、测试结果或安装说明。原任务板保持 61 项、9 项已勾；普通 R2 入口仍 0/9。普通全套原生玩法、九区连续图两件暂停整包不随本文接入；河原私有手机／冷续作另待产品选定。无测试、构建、运行、启动、美术或部署。

## 1. 为什么优先八处旧章末，而不是再增加一项读卡

现有 V1 [差事表](../server/src/npc/story_quest_data.ts) 有 65 条已写好的个人故事差事；本提案只选八个现存 `quest_*_main3`，**不加任务、物品、收益、地图、角色权限或门**。实际 [门条件](../server/src/npc/story_quests.ts#L80-L84) 的 B 门只依本人溶洞章末，C 门由本人八个章末全部完成决定；补这些旧任务的真实可续作性，才使八条地方故事到原终章的相同旧门条件可靠。现有 V1 的主线写法不得冒充 R2 九区重新设计的现场业务证据，也不可把旧章末“说一段故事”改成未经选择的击败 Boss、实作装置或新交通条件。

[现有处理器](../server/src/net/actions/npc_talk.ts#L513-L743) 已经能真实验证一次原搭话授权、请求居民及本人权威位置，选择本人的旧差事，并由 `storyStep` 得实际旧任务转移。问题不是没写故事、没有返回台词，也不是另一玩家共享这份账。现在 `ACCEPTED` 在 L611–615 只写热差事账；`COMPLETED` 在 L655–663 通过原 `applyInventory` 后才写热差事账。Room 的 [动作口](../server/src/net/room.ts#L6005-L6009) 及 [库存写口](../server/src/net/room.ts#L6715-L6761) 先更新房内按件／总量，没有在本次固定差事上绑定旧 `users.inventory_json` 的个人任务 + 实包原子提交。一般周期/离场资产保存能使这两者一并落盘，但该回执本身不是即时持久结算；未到下一次成功保存就中断，不能把热账当持久完成。已合 #785/#959/#962 的返镇纪要只保护原最后报告之后本人见阿绘的窄栏，不是八处普通固定差事的通用事务。#791 热账按原房状态隔离与 #797 坏包保护、#1054 离席元数据补存仍各自保持。

## 2. 唯一拟选范围：八个原 V1 归位章末，旧条件、既有谢礼一个不变

各章前置均为相应本人的原 `main2` 已完成。七条现成 `report` **一次本人原搭话直接完成**，没有新“接取”阶段；仅溶洞一条 `relay` 本来就要先向原发布者接取、再向收话人亲送。旧 `storyViewFor`（原收话优先、原已接优先、原可接/门条件及旧单槽优先）与 `storyStep` L422–458 是原选择与转移，不另造第二份规则。

| 本人原任务（稳定 ID） | 真正旧操作口／作者立足参考 | 原前置 | 原谢礼 |
|---|---|---|---|
| `quest_meadow_main3` 叮，归位 | 阿呆 `npc_meadow_keeper`（218,306）直接 report | `quest_meadow_main2` | #162 ×1 |
| `quest_valley_main3` 咚，归位 | 闸伯 `npc_sluice`（147,263）直接 report | `quest_valley_main2` | #162 ×1 |
| `quest_sakura_main3` 铃，归位 | 阿绯 `npc_fox_cub`（259,135）直接 report | `quest_sakura_main2` | #164 ×2 |
| `quest_cavern_main3` 嗡，归位 | 蘑宝 `npc_mushroom_girl`（170,365）本人接；岩心 `npc_geologist`（169,370）本人交。同一本人已接才可到原收件者完成 | `quest_cavern_main2` | #157 ×1 |
| `quest_oasis_main3` 沙，归位 | 沙沙 `npc_hourglass`（385,259）直接 report | `quest_oasis_main2` | #164 ×2 |
| `quest_dessert_main3` 咕，归位 | 脆脆 `npc_gingerling`（273,391）直接 report | `quest_dessert_main2` | #162 ×2 |
| `quest_skysea_main3` 呜，归位 | 闪闪 `npc_starpolisher`（383,144）直接 report | `quest_skysea_main2` | #162 ×2 |
| `quest_ruins_main3` 嘀嗒，归位 | 嘀嗒 `npc_tick`（367,361）直接 report | `quest_ruins_main2` | #157 ×1 |

脚位为现有 [作者站位](../server/src/npc/story_npcs.ts#L42-L59) 与岩心 [原营地站位](../shared/world/overworld.ts#L117) / [NPC_SPOTS](../shared/world/overworld.ts#L139-L164) 的**常量参考**，实际仍走原 `nearbyNpc`、近距胜者和活态／原站位选择。不可从这些坐标推断居民此刻有实际刚体、出勤、可达路线、玩家已走或新许可。现有 `nearbyNpc` L376–390 的旧作者表兜底及活 NPC wire 缓存是已有搭话语义；本提案只保存该项原动作，不将静态兜底宣传为当前居民刚体或另改 NPC 生存规则。若要强制以上八个角色真活体到岗，则需另外选择合同，旧授权与收益不随之改。

八条 `consume:null`，无原材料扣发。候选只处理它们，排除镇 `quest_town_main3`、终章四步及返镇纪要、所有地方前置1/2、交材料／出示、支线、旧单槽、普通六步 `$m`、Boss `$qp`、随机悬赏及队员共享。既有未选路径逐字原样。历史已交 code 2 无补发、无补证、无改档；旧接受 code 1 的溶洞只在确知该原旧状态时沿原收件继续。

## 3. 谁能写：已有原房的正向证明，绝不借另一选版

本提案建议**独立显选的普通 V1 原自开文件 `play`**，不借 paused `assembleFreshOriginalOrdinaryPlay` / `selectAuthenticOriginalOrdinaryPlay` / `SelectedOrdinaryGameUse` 入口，不开 R2，不要求新公开登录端口。以下每项是实际可复核必要条件，而非已实现的通用授权：

- 原 [装配](../server/src/index.ts#L786-L801) 对同一自开文件创建同一 `SqliteDb` 与实际 overworld；[L893–922](../server/src/index.ts#L893-L922) 正有 `bindOrdinaryV1PickupFullRead`、`bindOrdinaryV1NpcLedgerScope` 等原生房绑定。只在 `play`、V1 原主世界、原自开 Native Node SQLite 文件、非内存、非注入、非剑源、非任何 R2 visitLedger、非另版已选新 ordinary writer mount。不能凭房名/用户字符串替代实际对象绑定。以 `nativeV1PickupRooms` 的原真实房和 `hasOrdinaryV1NpcLedgerScope(state,host)` 作已有核对来源；这两个读证明本身不授任务。
- 同一原 room/world/state、真实 main 文件 inode/dev/nlink=1、实际自开 Node adapter、原 SQL `main.users` 真表，无 shadow、临时对象、异常 trigger。现有 [原 native users 核心核验](../server/src/db/repo.ts#L2257-L2278) 和 [原生事务阶段](../server/src/db/driver.sqlite.ts#L543-L548) 可供准确核对；直接原生和包装器 phase 必须一致。不得把旧最终纪要小 writer 当作新固定差事的通用 writer。
- 真实当前 `MemberSession`、actorId、member generation、connected/ACTIVE、同一 player row 和 WorldSim 真实活体／位置、相同 world.frame 与 room.tick、同一当前权威 NPC 选择。保现有 `ctx.authorize` 一次（L515）和真实 `hostPositionOf` + 最近 NPC 判距（L533–561），不由客户端投稿任务状态、人物、物品、回执或坐标。
- **身份边界：** [旧 WS](../server/src/net/ws_server.ts#L2381-L2429) 只在原 join 成功后把 userId 绑定到实际 C；[实际默认脚本](../scripts/play.ts#L264-L272) 仍 `requireToken:false`，所以无凭据的 local/LAN join 不能冒作已验本人账号。[原 #513](../server/src/net/room.ts#L3235-L3243) 已有真实成功 token 验证分支与专属座位记号，但其读者/写者属于仓储，不能借该权限当固定任务授权。若将来选此提案，应在同一原真实 join 验签路径上捕获本项独立、只证明真实签发过的同人同房实际凭据及代际座位；普通连接现有声明／自动签出的 `seat.token` 均非这种证明。旧 welcome 不向无验身份客户端签发可用的托管凭据（ws_server L2433–2441）；没有实际可信签发者就让显选功能待核，不降低为无凭据。此处不安装新身份/账户/手机服务。不合适的原未选 V1 行为仍按原旧路径，不宣称有即时持久。
- 不从新账得到旧素材、共享 Boss、联机队伍或加入房间许可；作者站位和旧个人门条件始终只由原 action authority 解释。

## 4. 冷暖同根、原状态与真实谢礼的原子提交

旧 `users.inventory_json` 已有规范物品账 `$v/$total`、个人差事 `$q`（1=已接、2=已交）、旧 `$m/$qp`、原返镇纪要 `$v1FinaleTown` 和原 #513 私子字段。见 [PlayerLedgerSnapshot](../server/src/db/repo.ts#L2186-L2210)、[规范序列化](../server/src/db/repo.ts#L2384-L2427)、[strict observation](../server/src/db/repo.ts#L2749-L2809)。不添加新 DDL、新公共奖表、世界历史或货包，不用人数/总物品数替代个人状态。

1. 原搭话选择八个目标之一，`storyStep` 下一状态确是所列 0→2（报告）或 0→1／1→2（唯一原 relay）；目标已完、PENDING、闲聊不走新 writer。先保原 budget、原授权及真实近距，不让选中但未核真档的任务悄悄走旧热发奖分支。未选模式/其余任务旧路径不改。
2. 正向读同一 actual actor 当前 `ordinaryStarterReads` 当前 generation、真实已读暖包来源不 uncertain、无 questUnread/既知不可读冷行、无原悬赏／仓储 held、原资产 writer 未疑。暖包逐 ID、非负真实计数、实际总量与 canonical cold **完全同值**，正向证明真空而非缺读/丢 Map；冷同一真实原行、唯一 ID、原 `inventory_json` 完整字节与原 `updated_at`；冷 `$q` 与本人暖账的相关原已接、已交、前置以及所有未变字段相同，不把更旧或其他档的 `completed` 拼入。需要完整已确认的 `$m/$qp`、旧返镇、#513 私字段、旧物品及其他任务 metadata 保持原 preimage。不合法、tolerated、未知、缺用户、无依据的 `{}` 都不当新空包。最后核 `data_version/schema_version/total_changes`、原 phase、文件与真实 body/seat/NPC/帧，按实际现有源确证；该 snapshot 自己不是授权。
3. 冷暖不同是常见真实情况，例如玩家刚交 main2 尚未到下一次周期保存，第一批不得“补一个看似正确”的旧档来放行。建议 V1 窄选 **等待原既有成功资产 checkpoint**（默认约 30 秒周期；原离席等已有机制），不为该差事另开全房保存、不自动重做。不一致时不进旧 AC、不中途结章、不发奖；给清晰“本人原存档还未确认”而非作弊或材料不足。若日后另选调用前 checkpoint，可以研究 #1083 原 `saveLedgerTrackNow` 的既有真实提交前方式（Room L7362–7481），但它有全房资产保存副作用，不能从这项窄批准推定。不把 #1083 动态单或 #513 容器写者复用为固定差事的权限。
4. 原 `report` 与 relay 完成只加一笔原指定奖励；relay 0→1 只变原 `$q`、无物品 AC 发放。沿原 `npcTalk` 小分支的既有正常满包预检（L623–648）与 **一次实际原** AC `inventory`，真实按件、真实已落盘 AI instance 基线及总量、原载荷真实容量，不以客户端包量、光标或预览为证。满包确知不碰任务/物品/违规；旧 AC 阈值、产出凭证、计数/等级边界不变。选中完成使用原 `bindItemSource(...QUEST_REWARD)` 一次原凭证，不复发，消费只通过原 AC 一次；不加第二次授权、第三个发放者或另一个库存。当前 `RoomRuntime.applyInventory` 同时做热发布，不可先调用它又在新事务写一份后再调用。拟由唯一私有 Room 内部原 action-scoped controller 做旧 AC verdict 与**随后**已知提交的 warm publication；严格沿旧发放同源按件/总量/投影和 source token 使用。若实际 AC 拒绝，保持既有一次拒绝/违规语义和原凭证撤销；不是新的容量算法。
5. 拟增加纯固定章 draft 仅比较被选择的原前、后两像：旧 canonical serializer 保留所有未知／其它 metadata 及原 #513 字节，不用容错丢字段后写回；变更只为本次单个 `$q[exactId]` 的合法前→后，加原完成回赠物的一笔 count/total。非奖励接受只变该码。确知实际原后像可正向往返、无丢字段与重复项，且真实 AC 接受的数量和候选一致。参照 [原已存在的单人动态包投影](../server/src/db/repo.ts#L2810-L2834) 仅作设计部件，不调用它充固定差事写者：该旧函数要求实扣交付，八项并无此扣。
6. 只在本次真实原 native idle 后进入**一个**真实原始 DB 根；在 active 重新核旧 current、原行/同一 exact preimage、原 inventory 命令、旧选择和 actor/frame，不从第二张表借成功。单行 `UPDATE main.users ... WHERE id=? AND inventory_json=? AND updated_at=?` 原子写同一个 bag + `$q`，确知影响一行、真实 active 后像读回完全相同；原提交后必须 true raw idle 且同一原行/原后像回读。旧已验其他任务、主线、见证、原返镇纪要、#513 私储和 XP/HP/地区/角色均不写、不回退。没有另一份持久奖表、没有异区写权。
7. 只有**真正提交且本人暖账发布已确认**才回现有 `questNow`/ `accepted` 或 `turnedIn`+原 `rewardItemId/rewardCount`、原台词。暖账发布一次：exact 原 Map/preimage、总量、个人任务阶段一次正变，ASSET export 真同像，旧接收者和 markers 仍从原 actor ledger 读。接受不发奖。原 NPC 成功 engage／party notices 不被另当成任务证据，不把复读变原操作；普通没改变的回执不动。

## 5. 失败、结果未知与容量/重登：明确 HOLD 的地方

**现有协议限制必须保留。** 原 `NPC_TALK` 仅给 npcId（不是稳定 request ref 或 questId），处理器按本人现账选下一任务，`npcStoryMarksOf` L491–509 是各 NPC 的状态图标而非按原操作号查询。成功动作旧回执已有具体 questId 与状态，但它并不是可重试的请求身份。故此稿**不许声称**能从一个重发的同名 NPC_TALK 精确识别上次还是下一件任务，不加新入口、默认自动重发、通用任务查询或隐藏 receipt ledger。是否选择在同一原动作上增加有界 exact ref/readback（不移交任务权）以及本人冷续作的持久处理，须另明确选定；在此前只可准备源码合同。

建议内存中由选中一次原 handler 产生不可伪造短寿命 action pin（actor、原 room/file/epoch/现 member generation/原 NPC/固定 questId/原转移/已知前后像），验证一次消费。清楚原 image 没写前才能释放；AC 已接受但 SQL 完整确认回滚时仍不可复用该原 token，下次仅本人新的、有意的原搭话按原状态办理。已交给原 action/bag 的 reward token 从未变成通用增物权限。

| 正向可确认结果 | 拟行为／边界 |
|---|---|
| 已确认冷前像+暖前像，原写入没有发生 | 只报本次未交，旧任务未完成；不是奖励补偿或重复领。允许未来本人新原动作仅在无 held 且仍符合旧条件。 |
| 原行/原后像正读、真实 idle，暖发布也精确匹配 | 单次既有完成/接受回执；之后看已交码，不重发。同一原任务的 canonical 2 不可重复奖励。 |
| 已知 SQL 后像，但暖发布未证；或 SQLite phase/result 不明 | 建议仅影响该 actor 的 sticky hold，禁止其后续库存/任务写与旧 asset export 覆盖不明像；若原连接本身真实事务状态不明，原整根写能力按已有安全停止原则停，不保证其他人仍可写。不抹历史、退料/补奖或自动重做、不先报已交。冷后像不能单独被当再次发奖原因。处理该原 held 必须另获同一原交接/读回的明确批准和真实已知原动作身份。 |
| 换连接、主动离场、断线、重启、地图/文件/座位换代 | 只读真正已有规范本人 `$q` 与袋；既存完成不得再领，也不得据 code 2 伪称某次新操作有冷回执。旧 VM 请求身份丢失则无法证明本次原后像时，先留待核；原恢复流程未有新授权就不组装。正常未选 V1 保存／退出不改变。 |
| 他人／队友已完成、相同物品数、旧公账／Boss／地图 | 不能填本人的 `$q`、奖励或门 B/C，也不能把自己的旧普通报告说成 R2 现场任务实作。 |

这里的 sticky hold/recovery 只是**待选的设计**，未从 #1083/#513 或原返镇纪要的狭窄批准推及八项。若用户只选原子前后像，仍须把未知结果停止条件说清；无合法恢复则明确 HOLD，不为推进制作一套未批准的恢复/公开配发协议。原作者已经明确的“本人每章按自己的任务”不等于本提案新核账方式已批准。

## 6. 接手分工、真实交件和停止条件

- QUE：从原 `story_quest_data` 选上表八个 exact ID、原 gate B/C、report 0→2 / cavern relay 0→1/1→2；复用 `storyViewFor/storyStep` 单真选择，不改变任何其他任务出牌。防止 #791 暖账被另一实例同房名串入；原前置、冷码和奖励必须同人同源。只准备源码，不为其它区域补伪故事操作。
- ECO：核原 canonical 包字段、精准前后像，原奖励单项正向，原 `$q` 唯一行；交付原 AC source 与唯一实际裁决边界，真实冷相位/数量条件及暖发布；不借动态悬赏、仓储或合成 writer。
- HOST：只使用已经存在的原经验证 room/actor/连接入口，保持未选模式；实际 selected action pin、身份、单一原 native root/原生命周期、未知拒绝/同源恢复。正向签发来源或未知恢复缺失即停止，不能借未开启整套普通 native 玩法或 R2 新入口。
- WORLD/LIFE：核表中旧作者站位的真实原场引用及原 `nearbyNpc` 判距合同，不以 wire 图像、静态坐标或角色履历伪称真实出勤/走过，禁止另拓地图与岗位。
- COMBAT：核原 AC 权限/违规和完整旧战斗/等级/见证不受影响，严禁从报告取得 Boss credit 或技能/奖励变化。
- 独立 reviewer：每轮重取实际主干全文件 SHA、唯一可逆 literal 或独立精确全 diff；核原文、程序实际现有调用、确知冷前/后、仅一次 AC、唯一行以及失败前后不扩权。所有验收场景（正常、真实空/满包、已有旧完成、合法旧接受、另一人、前置未交、错收件人、未核账号、冷暖不同、确定不写、已知提交、未知、同房换代及未变字段）留后续获准测试，不现在运行。只有真实授权、实际 native 写者与恢复条件满足、独审及以后另批准运行验收完才勾原 QUE-06。

**当前交件：** 原合同清单和一项真实缺口；没有已实现新通道、已改代码、用户新批准或运行证明。保持待选。无需再增加只读卡作为这项实作的替代。

## 7. 关键依赖指纹（当前实际主干）

- `server/src/npc/story_quest_data.ts`：`ebddb55555649d1498398790c8092affa17844ea`
- `server/src/npc/story_quests.ts`：`f0324583f00048ce7bdd5695d6f0db9c81a1ebc4`
- `server/src/npc/story_npcs.ts`：`36a6d70d3e6916ae713e3d59b1aace17b3cfaeb5`
- `server/src/npc/overworld_npcs.ts`：`efcab676302cdf6930508af64286f228032f69ce`
- `server/src/npc/story_wiring.ts`：`2433b713bfc6f19d4bf568231afde3cb51d603ef`
- `server/src/npc/dialogue.ts`：`1ecdd7785b19ce46adf3c76bab4a651ce7ac1d8e`
- `server/src/npc/defs.ts`：`b3e6ccf5630a6ce489c8a6871baa03f19a035366`
- `server/src/npc/npc_live.ts`：`95e77281d1e45921e9c92060956db4eba3997d18`
- `server/src/net/actions/npc_talk.ts`：`1bc505854ec5147b263166797735da05d0f8fcfd`
- `server/src/net/actions/item_source.ts`：`1e236c7be4adf15293d470a1718e09f8d0037860`
- `server/src/net/actions/types.ts`：`575d3cb023b861d59e729fb1182874d69b606c1a`
- `server/src/net/anticheat.ts`：`c8e1b424c3959689b0fadd58855e887b09a46089`
- `server/src/net/room.ts`：`714ee156d6ba7d888ae4dc90585d244f18573760`
- `server/src/net/ws_server.ts`：`aae94be3ed70b75083fd5a7d746833fcbcd895ca`
- `server/src/net/original_ordinary_play_actor.ts`：`0e022b0fb8fffa3566f9a03dd1998e2a65f49e96`
- `server/src/net/original_ordinary_play_writer_mount.ts`：`746764425362aa80ee6f122c149b965b467fff8f`
- `server/src/db/repo.ts`：`c6ac163df5eb19bf294a946e561cc6bfe5fa1bb4`
- `server/src/db/driver.sqlite.ts`：`d209dbfc0ac390e686974796e8812ede36acf6ee`
- `server/src/db/quest_counters.ts`：`e133b091dad5d2e7c80659d34e2cf3adda862910`
- `server/src/db/original_town_own_storage_ledger.ts`：`3f9609347ea041ae2e6c7da5d734e3df67645389`
- `server/src/index.ts`：`a58a1e7b317cd1979d7c9610e0e51ca8fee433ed`
- `server/src/sim/world_sim.ts`：`90f67a30d3daacfe13605cd389f875d4ccd9a02a`
- `scripts/play.ts`：`ee021fd6824673a80d0aebfe3e7edad00ce92d11`
- `client/src/ui/npc_panel_shell.ts`：`630be32fc2870a2f22be96158f7d9513cfabfdeb`
- `shared/world/overworld.ts`：`baf32b4ba70bcbce63ee007b60f4fbf3795c5889`
- `docs/R2-TASK-BOARD.md`：`fd3b020fd3c3eb717fd39159c8ddae9c22956a4b`
- `docs/R2-STEPS-STORY.md`：`0206ad4d043c43d2952a068b1168aba5f79421c7`
- `docs/R2-CURRENT-DELIVERY-PLAN.md`：`81ed64a014dd238a1cc02b8346465780d72d33fe`
