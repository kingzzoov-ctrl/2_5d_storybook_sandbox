# 原普通人物成长：六档天赋真实接线与后续施工（源码审计、待裁）

基线 main `27645f3e22d93d2011a03779499a38ce1a0c9e5b`（#1152）。接 [CMB-02](R2-STEPS-COMBAT.md#r2-cmb-02)、[原装备待裁稿](R2-ORIGINAL-NATIVE-EQUIPMENT-PLAN.md)、[八王闭环施工](R2-NATIVE-COMBAT-CLOSURE-PLAN.md)。此稿只分列原作者效果、实际消费者、尚缺的权威来源与施工选择；不开放新动作、装备、举投、战果、露水领取或 R2，不调整游戏难度。官方 CMB 四卡、总板61/9 不勾，未测试或运行。

## 一、成长基线不是技能已完成表

原 [entities](../shared/types/entities.ts) 仍定满级30、5/10/15/20/25/30 六档，[progression](../server/src/combat/progression.ts) 的 recompute 用 level 派生 HP、伤害、负重、已解锁 talentFlags。 旧 [背包/成长同根方案](R2-ORDINARY-NATIVE-ASSET-PROGRESSION-CHECKPOINT-PLAN.md) 独立待裁；不能由旧包、面板数字或已序列化的天赋名字猜新等级/权限。

现 TALENT_EFFECT_WIRING 列19个原效果，两个在普通野怪 settleMobExp 计划份额计算中有生产消费者，另17项未接相应普通真玩法。19/2 是源码消费者的分界，不是实际玩家体验两项、全部经验生效或六个天赋完成。World exportPlayerSnapshots 仍投影派生天赋键，写入冷档也不证明动作效果。内方法／旧纯断言不等于普通手机动作已接。

## 二、逐档施工卡（旧值仅照录原表，不实施）

| 卡／旧等级 | 既有原作者效果和实际源 | 施工依赖与待裁边界 |
| --- | --- | --- |
| TG-05 Lv5 翻滚·残影炸弹 | 原 shadowBombRatio=.40、shadowBombSec=2.0、shadowBombRadius=1.5、rollCdMul=.80。摘要写残影0.6s 后炸，2.0s 为存续，不是引爆时间。已查普通 [动作表](../server/src/net/actions/action_table.ts)、[输入](../client/src/net/action_entry.ts)、[World](../server/src/sim/world_sim.ts) 不能证明真人翻滚/CD/残影实体或真实爆炸。 | 先选合法普通受信动作和真实原 body 移动、何时翻滚真成功；同一活体原地残影、固定到期帧和旧真实命中。原攻击力来源、冷却基值、伤害/料理/装备叠合、合法受击对象与环境、致死的个人归属另定。不借普通走路、旧 P3、道具或演示爆炸。 |
| TG-10 Lv10 投掷精通 | 原 throwDamageMul=2、throwRangeBonus=1、throwSpeedMul=1.10、carrySlowdownRelief=.10。World 内部 lift/dropTop/throwPlayer/carrySpeedMul、[Carry](../server/src/physics/carry.ts)、[physics](../shared/types/physics.ts) 与 [接力](../server/src/coop/rush_order.ts) 物理常量存在，但已经查的普通挂载未证明日常合法举/投写口。 | 先确定本人真实身体/目标同意与体型/同场和地形、原物理接触及权限；将实际本人天赋送原速度/范围/减速真实读点。分别定义伤害、距离、速度、携带减速和谁可作为投掷者/被投者；不顺带给普通举人/怪物权、从客户端自报倍率、借私房/赛制的合法票发伤害或奖励。 |
| TG-15 Lv15 急救快手 | 原 reviveTimeMul=.50、reviveHpRatioBonus=.10、reviveRadiusBonus=.50。旧 [touchRevive](../server/src/combat/revive.ts) 有前两参数，但 World tickDowned 的实际原调用未传；旧纯距离闸 TOUCH_RADIUS=.9 无 radius bonus 参数。#1138 已合原同人的普通默认50%按实际 #602 上限窄纠正，方法不认其他比值；#733 满血、#435旗、独自返营是别的玩法。 | 最先独立确认同一真实救助者当前天赋只作用合法当前患者/持续同一读条，原离开/换人归零与单一距离闸不变。半径、时间、额外血量各验；作者选60%取实际当前上限还是裸成长基准，与当前 #602／过期及原舍入的关系，不给旗/羽毛笔/独自返营顺带加成、不可破坏已选默认50%的原上限证据。 |
| TG-20 Lv20 暴击大师 | 原 critRateBonus=.08、critDmgBonus=.25。实际 [damage](../server/src/combat/damage.ts) 旧暴击率取面板加 skill bonus 并钳、暴伤取原已聚合值及上限；原装备/词条/料理进入面板，本次普通攻击未读该天赋。 | 在合法本人装备/实际当前状态明确后，选择单一聚合点，确认与装备、洗练、料理、Boss破防暴击和上限的加/乘次序及哪些合法攻法用它；保旧 RNG、技能限制、格挡/落空/每段真命中，不让低等级缓存、高阶武器或 Boss 纯几何给额外权限。 |
| TG-25 Lv25 元素亲和 | 原 elementMulBonus=.25、counterAmpCap=1.875、resistAmpFloor=.375。旧 1.5→1.875 及被克制方减伤放大是原值；damage 从冻结 elementMul 取克制，[Vitals](../server/src/combat/vitals.ts) 是另一实际受击抗性消费点，未见普通当前天赋进相应受信链。 | 作者定攻/受方谁持有亲和源、优势/劣势/中性及上下限，与原多重元素、抗性、词条的单一次序。真本人实际合法武器或身体、真实命中；不从客户端传元素/倍率，不在攻受两端重复乘，不同时改变 Boss/玩家范围或新免伤。 |
| TG-30 Lv30 梦境启示 | 原 expGainMul=1.20、afkExpRatio=.45、dewRateMul=1.5。World 普通野怪 settleKill 从真实 level 派生 hasDreamTalent，settleMobExp 读前两项；Boss 与赛局原各自 gainExp 不能称已加成全部来源。现满级就是30，#1121 真实 gainExp.gained=0 且计划份额是 overflow，旧历史累计/ShareResult 聚合仍是原值。 | 不把理论满级经验当实际入账、升级、背包或新满级货币。先选满级真实用途与原“全部经验”覆盖各源的明确版本，界定历史仅展示、无补发迁移。露水真来源/现本人冷账、额度与未知保护另定后才能讨论旧已定义倍率。 |

## 三、LV30 的真露水生产不是实物到账

旧接线台账写“没有累计写口”，但现实际 [index](../server/src/index.ts) 挂 sleepSource，World 的 setPlayerDozing/stepDozingEntry 登记真玩法；慢帧 tickPartyStep 对实际 AfkPlayer 调 [tickAfk](../server/src/social/afk.ts)。实际 dewRatePerSec 读打盹状态、篝火、榻榻米、深睡原系数，p.dewAcc 累小数，whole 进入 p.dew；World dewOf 只读诊断、lastPartyTick.afkDew 是统计，**不是当前真物品收据**。直接 goForeground 停止原玩法时段并清小数，暂保该记录的整滴；但现实际普通 stepDozingEntry 识别醒来后还会删掉整条 afkRuns 记录，内部累积整滴也随之消失。本人离席或不再是当前在场玩家也会删玩法记录。没有由这种计数证明真实物品领取或跨世代恢复。当前已查普通源不能由该内存数证明同一本人 #130 已入 Room 按件库存、冷存/真实洗练。原其它合法 #130 来源不改。

另择：只改善现有玩法统计，抑或为实际已产生整滴提供唯一真实本人领取（原 AC、同档冷账、去重/未知保护）；后者属物料权和经济，不从诊断数、重连/墙钟或他人床铺造物。旧 afkPlayers 连接标记（用于经验份额）与 afkRuns 真实玩法不能互换。待已选才按真实本人等级接原表倍率，不复制现篝火/床铺/深睡和现有玩法边界。

## 四、优先领单和完成条件

1. **TG-00**：真实普通同一当前身体/level、实际合法动作、已知冷档来源。装备/成长同根方案仍独立 HOLD，不把表键当实装。
2. **TG-15** 等明确真实救援范围/比值基准后先接原纯判据和实际当前调用；无选择维持默认。**TG-20/25** 同时确认单一真实攻防聚合，等待合法装备/元素来源分别施工。**TG-05/10** 先建已选合法真实普通输入及身体、地形和一次事件，不能借内方法或专房。
3. **TG-30** 经济/成长先确认满级用途及真实睡眠到本人资产产品。未选不变经验来源、旧实际分配或等级上限，不把计划 XP、内存露水或天赋键变新奖励。
4. 每个已选档分别提供原内容、真实本人等级/当前身体、原合法动作、真实消费者、唯一实际写入/只读回执与旧范围的独立源证明。另获准才做真实设备/多人/冷档和失败验证：未达级及达到级、同人/队友、原合法 PvP/Boss/其它范围、未知/换体/同帧/重复、原装备和料理叠合、满级余量与旧经济账。目前仅设计与源审，不勾卡、不开放整包。
