# R2｜六项玩法设计复审快照 · 2027-01-01（UTC+8）

**设计待裁，非正式规格、施工认领或验收。** 证据核于实际 GitHub [主干 `682f3d6f`](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae)（[#1322](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1322) 仅 #502 交接文档）；后续另组 [#1324](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1324) 已合 `20ad354c`，本快照保留上述源码证据时点，不将其记成六案实施或运行验收。六案仅汇总待裁的具体作者设计，**均未获新增玩法实施批准，未合入新源码、未测试/构建/运行、未制作美术、未调用模型、未启用或部署**。普通公共 R2 仍 0/9；任务板 58 个编号 9 勾，另 3 提交检查未勾（合计 61/9）。旧有按本人窄批合并的私域原生工作继续保留，不推定正式章、运行验收或公共入场。

## 优先顺序与共同边界

|顺序|设计|建议最小裁定|关键前置|
|---|---|---|---|
|1A 主线|晨曦首幕|另选 R2 晨曦双水线、原人实际公所受理|新图版、真实水场、现任受理人、本人账|
|1B 主线|九区正式本人固定进度|正式分账契约，先河原第一场调查|实际正式域/访次、同根接受与生产/消费口|
|2 居民|永久本人、家户、复用外观|先逐位确证晨曦原人、生命规则准备|作者证、独立生命域、原生登记|
|3 经济|原炼金同档成交|先只选 #523 固定炼制；真实模型另案|真实实验室、材料、选档写者/冷续|
|4 玩法|草甸普攻、实拾、成长|自然果冻怪最小纵切|实际同档本人、攻/拾消费者和同根检查点|
|5 玩法|原 #736 绯月 P2|四圈真实显示、#251 本人一次破幻|当前真实 Boss 生命周期、物品授权和显示接线|

主线优先；准备可并行但不抢共享源、不扩权限。END-01 G67、END-03 main/UI、END-04 物理段的外组原认领及已合 END-05 原生端口合同均保留；涉及 Room/World/WS/Driver、主 UI、跨区、实际写者/新存档合同，须单独定范围、实际主干串行重锚和独立复审，不因设计自动交接。实际运行、真机、美术、发布另裁；冻结 V1 512²、R2 原版及已批私档不顺手改写。

**独立 #502 待裁：** 08:18 已批原普通镇本人工单同档账/原生冷续；08:36 的原 #151 生产报价另问未回。实源仅证原 #101–130 采交报价，#151 原产源、现任木匠稳定本人、同档终端事务写者与冷续原根仍缺。#1322 仅候选留审文档，不是新工单源码或正式 D0 木班。以下不借该许可、#711、原奖/物权或旧私档。

---

## 1. 晨曦首幕：两条真正水线与本人公所受理（QUE-06）

**存在的源码。** [原 32×24 逻辑图](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/world/chapters/dawn_town_scene.ts#L10-L87)（原生 32²，`dawn-town-first-shift@1`）全干，(8,10)#528 的 `bucket` 是场景槽名，物品实为音乐喷泉；(12,11)#516 是原公所牌（[物品真实定义](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/items.ts#L299-L311)），不能代签或走旧全房悬赏。[旧阶段](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/r2_dawn_opening_room.ts#L225-L233) 仅桶观察和公牌确认，不是 [原固定开篇](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/content/r2_campaign_book.ts#L12-L19) 所需两实读加本人受理。[阿岭现有作者角色卡](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/npc/r2_regional_resident_life_content.ts#L60-L65) 是原休脚 (8,14)、值脚 (11,11)、原牌 (12,11)、晨班 360–600 的作者计划，非实际正式任命；原四成人私档不提供当前签发权。

**提案：仅另选明确的新 R2 晨曦版，两个原墙格成为独立下凹真实水槽。**

|槽|拟源格|拟真初量／刻线（CAP=1000 毫格）|本人干脚|
|---|---|---|---|
|A 原桶脚低槽|(7,10)|250／200，开篇低线湿|(7,11)|
|B 喷泉东南槽|(13,14)|350／600，高线未湿|(12,14)|

拟 DEEP/SHALLOW_WATER，obj/floor/wire/meta=0；只改上述两格，原道路中心及其他 1022 原生格、设施、原角色脚不改。两槽各自真实正水量，非同一读数复写。[原生水场读口](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/world/fluid.ts#L267-L325) 与 [地形写口](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/sim/world_sim.ts#L3243-L3272) 说明需明确真实水量与水种初始化、保存/读回；仅贴水底、读越界0或原牌无效。A 拟脚超出旧 `at(bucket)` ±2 范围，必须是新选版独立水槽读口而非放宽旧条件。初值只是作者预期，事实只能来自当时实际水场；无量/未知不冒充干线。2.5D/Q 版用真水面与文字/形状标线，不靠听铃或假贴图。

老门 (4,12)→(7,12)→A；回 (7,12)→喷泉 (10,12)→(10,13)→(12,13)→B；由 (12,13)、(10,13)、喷泉、(10,10) 到公所本人脚 (11,10)，阿岭原值脚 (11,11) 邻原牌。静态字面格核对均原干路，反向可退；实际物理/真水场仍待验。本人合法首访后分别实测两真槽（同人同档同访、当前真实身体/独立槽/实际帧、各自保存读回），再由真实当前原阿岭在原受理脚收本人答案；持久个人收条与当前阶段同根提交、读回才开放此人的原 first-shift。误答可补，任一缺证只引路，原公牌不代签；须保证真实可接待，不随机等别人完成，缺当前原人时待核。实际湿干须从读据决定，“桶漏／铃早”只是调查猜想，无时间/流量/桶体证不能断言因果。旧 @1 阶段不迁作新双读据；他人/同队/公共状态不代本人，无发物、奖励、通水、运输或入口。

**推荐裁定：** 只选上述新图版作者几何、两独立真水线与原阿岭本人公所受理合同；新图版、原身份/写者/回读实际装配与未来验收另审。

## 2. 九区正式本人固定进度（QUE-06）

**存在的源码。** [作者目录](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/content/r2_campaign_book.ts#L281-L288) 有 29 固定小键、16 来向（[原来向表](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/content/r2_campaign_book.ts#L188-L197)）；[生产地理批准名单](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/world/r2_production_regions.ts#L28-L37) 只晨曦/溪湾/河原，[正式内容登记](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/world/r2_region_content_registry.ts#L8-L70) 只晨曦/溪湾，[原实际固定复合口](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/quests/r2_fixed_quest.ts#L157-L225) 不是 29 个泛化写者。[原正式低地范围](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/r2_lowlands_runtime.ts#L460-L472) 明拒独立河原选项；河原真实地图/本地里程碑仍非正式整章。地点、图版、私档局部成功不能推出玩家正式进度。

**提案。** 作者目录只读；地图/服务注册、获准并真实安装的正式步骤生产者/消费者及合同版、原 `fixedMilestones` 分开，整区 `fixedChapter` 不表示玩家完成。四级证据：作者文本/图 → 私档真实地方提交（保其源域） → 正式已选域本人真实已提交行为 → 正式本人账已核已落；仅末级计章。正式接受/玩家前置/保存域与世代/合同版/真实访次和身体/独立原证及实际受理者逐一绑定，部分证据、待核、已落分明，未知核原号，不再工作/重复发放。原公共修复、全房广播、队伍名单、先来者不代个人账；原本人场默认 SELF，后续另批团队场才冻结实际 opt-in、成员版本、每人真实贡献和个人见证；无新增奖励或公共入口。

**最小正式第一场：河原 `read-the-terraces`。** 原 [地理](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/world/chapters/orchard_valley_scene.ts#L12-L34) G (4,16) 实际到访（非第四步），H (10,16) 干尺，F (20,18) 干脚观相邻水 (22,18)；M (10,8)、N (26,6) 两原 #509 轮及 #516 秤。已有 [H/F 实读](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/r2_orchard_terraces.ts#L214-L264) 和 [两原轮真空载制动](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/r2_orchard_mills.ts#L236-L292) 源码基础。真另选正式域、实际合法到达及受理后，本人两独立水读、M/N 两个独立实际空轮请求与帧，回本地原站核四个真实收据、同访工况与原人，独立落且读回该人第一调查步；无粮、发电、货运、奖励、新角色。原私域禾子/老浆、私账和真实本地作业仍独立不移用。推荐裁正式 no-reward 局部调查/合同；正式选档、地理/访问、真实受理与作业写者、消费口仍无，不扩原 Dawn/Creek 房。

**整条因果分批而不拼章数。** 原河原本地粮链、夜窑（[#1312](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1312)）、潮盐（[#1308](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1308)）、云缆（[#1310](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1310)）原私域真链保原：独立已提交地方实作不自动正式。供给案须河原留种/独立实磨/K 同批真实托管→另有实际合法装运/糖汐同批实收；时窗案须风廊两真班窗/W8 真同号接信→云缆真实对向收/答；事故史须夜窑手册及独立工程联、潮盐两独立原联的各自事实与另行选择的中央真正原令及关系原源；现 [两中央作者提案](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/content/r2_campaign_native_work.ts#L25-L75) 不证同日/同因。云缆双站调查为可另选后续局部场，不把旧逻辑检具归还当正式载物或物流。终局实际联调再本人原路归镇，公开入场另裁。参看[九区因果索引](R2-QUE-06-REGIONAL-CAUSAL-DELIVERY-INDEX.md)，不改原作者卡。

## 3. 居民永久本人、家户与复用外观（NPC/END-09）

**存在的源码。** [旧席位接班](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/npc/npc_life.ts#L265-L343) 会复用 NPC 席位；[旧亲缘判断](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/npc/npc_breed.ts#L315-L321) 不完备阻半同胞、祖孙、叔侄。旧墙钟育龄不等新年龄。[原四成人名册](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/r2_dawn_residents.ts#L25-L75) 阿岭、阿榫、鸽哨、灯穗是原 #898 私档作者名单，不证明家户/性别/祖谱/D3。[外观原纯计划](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/npc/r2_birth_appearance.ts#L132-L139) 只筛 CHILD rig，非三阶段可用资产或真谱系。

**提案。**
- 独立新家户选档，逐位明确原作者身份、再真实 materialize 时有唯一永久 personId；当前身体/席位/岗任/家户/财产另账，后任不继承前任脸、谱系、资格和任务。缺性别、血缘、D3 保持 unknown/unregistered，不因旧空 parents 或不同名字判非亲。
- 血缘三态：已知禁亲、缺证不可判、已证闭包内可判。禁止自身及任何直系，共同祖先各距1或2代禁（全半同胞/叔侄/堂表兄弟姐妹）；未知/冲突/超限拒。双方成人/真实可撤意向/真资格/住居和材料独立。新同档逻辑年龄仅已确认真实快帧，由 [原游戏日时基](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/sim/world_sim.ts#L6835-L6838) 得一日 38,400 快帧；拟 1 日 CHILD→TEEN、3 日实际再 ADULT、7 日双方冷却（38,400/115,200/268,800帧），无离线/重置/重放加岁，未成年分层不提前开成人权限。
- 真首户后来才选同档原房/门/床及真实双亲、真实物资、唯一实际 writer。先原子保留唯一出生号/预定孩子/床且不扣料，后同事务重核两亲、食物扣发、唯一新本人及原生 child、双亲谱系、床/冷却、出生收条；真提交读回只发布同一人一次。未知封存，冷续只同真档终存，不重抽/补人/补料，热展示失败不复生。
- 八家族键 body/skin/head/hair/eyes/brows/nose/mouth，真实 personId 与 birthReceiptId 两别名同一条、私种与确审目录/三期对应 rig/anchor，首次确定同一张脸成长不重抽；目录未齐保 pending，不造 key、不为每胎调用 AI。衣帽与装备实际穿戴独立；原 D2 整图人物保留，私种/亲缘/床不广播，不拿外形作年龄。

**推荐先裁**仅独立晨曦家户创始人作者身份与生命规则准备（可先证一人）；不自动给四人配对、不出生、不发料、不任命、不扩住房/入口、不制作资产。真实作者逐人证、同档登记/逻辑钟/冷续、真住居食品、两人意向及出生 writer 各自后续。原 [首户前置](R2-DAWN-FIRST-HOUSEHOLD-PREREQUISITES.md) 和 [家户外观设计](R2-HOUSEHOLD-LIFE-AND-REUSABLE-LOOK-PROPOSAL.md) 保持原样。

## 4. 原炼金：先 #523 固定炉同档付货，另选真实自由发现（ECO）

**存在的源码。** [原物品定义](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/items.ts#L306-L320) #523 固定原配方 `{154:1,163:0}`，#163 实为面粉，0 不扣；[原 #154/#163 定义](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/items.ts#L70-L79)：#154 原玻璃由 #108×2 在 #503 制。[原普通地图设施](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/world/overworld.ts#L525-L540) #503 (242,261)、#536 (269,276)、#537 (272,276) 只是作者摆件，非可证封闭同房实验室。[原炉扣发](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/actions/use_alchemy_furnace.ts#L534-L699) 有旧正扣发、展柜失败的既有行为；[旧异步邮箱](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/alchemy/forge_jobs.ts#L99-L173) 接取即清、[原缓存](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/alchemy/cache.ts#L291-L318) 缓存竞态、[HTTP 原输出口](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/alchemy/http_llm.ts#L81-L107) 不足以证明真实已付/本次 provider 来源；[展示纯计划](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/alchemy/discovery_offer.ts) 和 [取回纯计划](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/alchemy/forge_collect_plan.ts) 非真实写者。

**A，先做最小固定炉。** 真选定普通同档本人、真实原权限、实际封闭 #536/#537 同实验室与规范本人实际包，旧原配方 **#154×1→#523×1** 一次同原生事务扣发/本人付货收条、确定提交后读回与同物理文件冷续。无模型、露水、火虫、面粉、补料或额外奖励；保旧展柜非发现与其他原线/零回执旧线。无原料或真选档终端写者时 HOLD，不凭目录加新物源。

**B，另裁一次真实自由发现。** 原 #108×1＋#154×1（两实际不同材料，无露水，现已知固定模板不匹配；实际旧配方库已有同哈希则保老路，不能称真实首次模型发现）。唯一同档订单留不扣料实件预留；只有所有可使预留数量减少的原写路同真 writer 保护方称锁料，否则仅待订单和取回重查。真正选定配置的 provider 提供原定性 schema；实际请求来源及响应、原校验、确定性游戏 stats、原单人一笔/全服务八笔在途、120000 模拟毫秒及原重试上限，不把缓存/Stub/降级/玩家 JSON 当真模型；网络 await 不持事务。明确未扣及失败/拒绝并封迟到来源才解锁，不退款发物；未知保留同号。真实本人另明确取回同审后候选，旧配方哈希/旧 ID 无碰撞，真实同一事务登记配方、实际负两料/正一件、首次已付和收条；确定提交及冷回读只发布一次，不重发模型。已有自动轮询/旧缓存/旧付货线不改，真实 provider/素材/实验室/写者/终端仍缺。第一决策仅 A，B 不随 A 获批，不调用模型、增费用或权限。[原 paid 生命周期计划](R2-ORIGINAL-NATIVE-ALCHEMY-PAID-LIFECYCLE-PLAN.md) 保留。

## 5. 草甸原普攻 → 实拾 → 本人成长（CMB/NC）

**存在的源码。** [原怪物参数](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/mobs.ts#L69-L87) 甜莓果冻怪 Lv2、表 HP90/base EXP25，原 #121/#162/#755 各一；实际营位、怪状态/HP、共享入账及真实掉落仍由世界定。[原伤害/死亡结算](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/sim/world_sim.ts#L5557-L5754) 及 [成长公式](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/combat/progression.ts) 已有真实 XP 与等级；旧 KillLedger 生命周期内去重并非久持历史，近人共享非末击。[原实拾](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/actions/material.ts#L329-L476) 原 2 格内按真实堆拾一件，AC 后入包；公共同坐标同 itemId 不是原怪掉物 ID。原成长和背包短轨有持久路径但并非杀/拾跨时一事务；[人物下行](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/types/wire.ts#L192-L205) 无级内 EXP。[普通选档 actor](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/original_ordinary_play_actor.ts#L618-L657) 默认 MOVE，实际攻/拾消费及泛用终态/冷选档还缺。旧 [默认房主](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/scripts/play.ts#L259-L283) `u_host` 不同于 [登录账户](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/auth/play_accounts.ts#L14-L115) `a_…`，正常自有角色 MEMBER 不等房主。

**提案一条真实纵切。** 真选定原普通 owner writer edition 未指定（非 #711）；在本人真的现有 Meadow Tier1 自然活体果冻怪处，使用旧真实有效空手普攻及真正末击、本次原实例与实际已有共享 XP 入账，不自报伤害/改公式或再结算。真实掉物照旧，只在本人按原拾取真正扣同原果冻 #162 一件并 AC 入包时展示首件实拾；其他人合法拾走、被消费/满包/同点别堆、未知不补，一切公共掉物仍旧。演示原算法而不是奖励：单人 Lv1 EXP0 非打盹无增益，四个实际不同果冻各得25→25/100、50/100、75/100、Lv2 0/300，原基础 maxHP115、伤害级乘区1.03、容量9×20。实际卡只用原实值，满级无额外 XP。

原杀/拾各自当拍检查真实本人 level/整数 exp/实际 bag 同原生根 checkpoint，确切提交后读取逐项真后像；两动作不跨输入时间持事务。热事件已发生但保存不明只核原档，不重跑、不假称回滚旧内存战斗；冷续只读已确认当前等级/XP/规范包，不新增 durable 杀拾历史或重造未拾原堆/旧怪。不改公共下行，只本人真当前成长卡显示实拾、实际经验/下级、生命负重及待保存/已保存。无 #711、新装备/技能/Q/Boss/PvP、新奖励。**推荐仅裁此 scope**，真同文件 owner/session/writer，实际 actor 攻/拾消费、同档终端冷读和私卡 UI 未立；若目标是旧正常登录 MEMBER 自有角色，须独立裁范围并核唯一写权，不自动升 OWNER。见[原背包成长同根计划](R2-ORDINARY-NATIVE-ASSET-PROGRESSION-CHECKPOINT-PLAN.md)。

## 6. 原 #736 绯月 P2：四圈实读与一次原扣破幻（CMB-04）

**存在的源码。** [原妖狐参数](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/bosses.ts#L58-L70) Lv14/base HP7500，P2 原60%门槛。原 #736 祭品仍 [原物品配方](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/items.ts#L396)（#102×20＋#120×5＋#130×5，#504），不加新材料或发物。[原地图](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/world/overworld.ts#L660-L705) 神社中心原 (282,72)，原高台作者图 z2（[原祭坛坐标](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/world/overworld.ts#L120-L132)），实际 Boss 雷区几何仍 z0。[真实相位](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/bosses/phases.ts#L332-L410) 原四个同源方向半径2圈（[原四圈生成](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/bosses/phases.ts#L213-L225)），中心相对 (±6,0)/(0,±6)，实际水平容差 .25（[命中容差](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/combat/vitals.ts#L345-L352)）、垂直≤1.6（[地层几何定义](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/mobs/geometry.ts#L58-L79)），确认真 z2 的身体不受该地层圈的一次几何命中。[原危害计算](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/sim/world_sim.ts#L13520-L13564) 每 8Hz 实查几何、不是 6 秒 castCd/1 秒提示才伤；[旧 HUD](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/client/src/ui/boss_hud.ts#L609-L645) 仅单圈旧下行，不能凭第一圈合成其他三圈。[原破防与相位](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/bosses/breaks.ts#L148-L182) / [破防运行规则](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/bosses/runtime.ts#L176-L192) 原状态存在但没有真实 #251 对 Boss 生产者；[旧小号](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/prank/toys.ts#L248-L251) #251 黄金凯旋小号（[原小号配方](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/shared/constants/items.ts#L151)，#155×3，#504）旧 PLAY 8 格、零伤害，[真实物件用法](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/blob/682f3d6fee53f4ff8d546362d0ccef7807e9b5ae/server/src/net/actions/use_item.ts#L356-L425) 原成功玩家玩具动作消耗一件。

**提案（源实读先于行为）。** 在真实普通已选、实际原付 #736 祭品同命 Boss 当前生命周期与房间/世代下协商独立只读 source；仅展示实际同帧四圈在真实 z0，高台真 z2 给“此地层圈不命中当前位置”而非全部无敌，源失证不猜四圈/安全。Q 版清晰紫边及容差虚线、静音可理解；四原逻辑幻影标志不变成独立 NPC/靶和血量，中心 Boss 一体。无假倒计时、全屏红或假6秒延迟；实际平面选避圈>2.25，参考对角 (±3,±3) 只几何示意，真路、体和其他危险仍核。

本人显式选真正同命 P2、未破、实际还存在幻影、当前真实本人授权/健康/持货、距真实中心不超过拟沿原玩具的8格，预告“黄金凯旋小号×1，吹响破幻消耗1件”。另获准的原破防入口与本人原物品扣发须同根或真同一无失败闭包，失败不扣，不劫持旧玩家 T/玩具用法；实调用原破防成才出现真实5秒陶醉/无地圈、四原幻影记录清除、中心原 Boss/HP 保留。5秒结束老地层四圈可恢复而幻影不复生，不许二次破防扣物。保实际 8Hz、原高度、P1、原伤害/掉落；原描述15%/内部数值1.00 不假称实际暴击，不另接伤害/电路/#419/新奖励/翻高层。**推荐仅裁四圈真源显示与一次本人 #251 原扣破幻**；当前同命标记/真实配对 sidecar、客户端共享认领、实际原物品/破防生产者及无失败边界待协调；真正六秒单次伤害/高台伤害或 Boss 重做另裁。不生成资产或改公共入口。

---

## 复审出口

以上候选均为明确作者选择，不是现行规范或已施行的新玩法。后续每次分别确认最小范围、源域与共享所有者，真实生产者/本人回读、实际冷续（如要求）、独立静审及精确主干合并方可记录“源码已合”；实际测试、运行、艺术和发布独立。未知/不合法的源不许可用静态表、旧私档、UI 文字、同形对象、旁人记录或补发替代。六案不勾任务，普通 R2 0/9 不动；未确认源保持候选留审，不通过新增授权假装完成。
