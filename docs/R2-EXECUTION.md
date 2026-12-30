# 晨曦群岛 R2 任务执行手册

本轮收尾另见[END-01 至 END-11 逐项执行手册](END-EXECUTION.md)。收尾表单独计数，负责人和状态只认[认领板](R2-TASK-BOARD.md)。

拿到任务号后，从[认领板](R2-TASK-BOARD.md)点对应的**执行卡**或**复核卡**。每张卡给出从哪个文件开始追、可以先做什么、遇到什么要停、如何判断结果，以及交给下一位的材料。认领板维护任务状态、在途候选与勾选；具体执行卡在对应任务号下同步标出实际接手的代理和本次子项。代理确认开工才标「执行中」，暂停、交审、交接或完成时同步更新；执行中标记不代表验收。[交付板](DELIVERY-BOARD.md)记录实际合并及证据，[制作总账](R2-PRODUCTION-INTEGRATION.md)记录九区缺口。

**当前范围**　按[项目入口](../README.md)的制作顺序，R2 尚未开放，保留 v1 默认行为。[美术制作](R2-STEPS-ART.md)当前暂停；保留规格与历史资料，不领取或接入新旧美术资产。现阶段继续推进源码、文档和内容数据，验证只做静态复核，不运行测试、构建或试玩；测试和部署另行授权。卡片中的正反例供设计和之后验收使用，未运行的写「未测试」。局部候选、已合入源码、普通玩家可用、真机通过和获准发布分别记录。

## 交给下一位模型的指令

复制下段，把【】中的内容换为实际交接信息。没有候选时注明「无」，已有负责人时先核实是续做还是复审。

> 接手 【任务号】，本次范围为 【一段可独立交付的工作】，基线 【SHA】，候选 【分支、PR、SHA 或无】。先读 AGENTS.md、项目愿景、冻结契约、本手册和认领板对应行，再打开执行卡的源码链接。报告当前调用链、缺口、依赖是否满足、准备改哪些文件及退出条件。尊重在途认领和暂停项。只做指定范围，缺权威来源时保留关闭行为并提交精确阻塞点。交接时写明差异、正反例依据、未验证项、下一步及对应路径，不代签验收。

## 开工顺序

1. **核基线。** 在仓库根目录执行下列只读检查。远端更新时先比较差异，保留本地更改。读 [AGENTS.md](../AGENTS.md)、[GAME-VISION.md](GAME-VISION.md) 的 §1、§2.2、§3 和 [FREEZE.md](../shared/contracts/FREEZE.md)。确定本轮服务的 V 项、涉及的 G 项和改动边界。共享层变更按 [CHANGE_REQUESTS.md](CHANGE_REQUESTS.md) 走审批。
2. **核负责人。** 对照认领板六路摘要、任务行和未合并 PR。进行中先找负责人，待审先取候选，阻塞先找解锁材料，后续先核排期，已勾只复核原范围。总装确认没有同号或同文件冲突后才登记认领。链接到文件不代表可接管该文件。
3. **核入口。** 按卡片找真实调用方、写入点、读回点和失败出口。用 [GAME-DESIGN-INDEX.md](GAME-DESIGN-INDEX.md) 与对应 WS 文档核约束。若源码与卡片冲突，提供准确版本和差异，请相关负责人裁定。候选 SHA 找不到时向交件人索取可读引用，不能把候选当主干。
4. **拆交件。** 每次只做一段能给下一组使用的结果。缺前置可以整理接口需求与失败分支，不能凭虚构数据补齐依赖。跨组变更先确定唯一写者，保留旧档、旧入口和未决单。

在 Bash 中定位任意卡片，示例取溪湾当前路线读口。替换第一行的编号即可。命令不会切分支或修改工作区。

```bash
task=R2-QUE-07
git status --short --branch
git rev-parse HEAD
git ls-remote origin refs/heads/main
git grep -n -F "**$task" -- docs/R2-TASK-BOARD.md
awk -v id="$task" 'FNR==1{show=0} /^## /{show=($2==id)} show' docs/R2-STEPS-*.md
```

## 先交什么给谁

箭头表示下游需要上游的特定成果。即使上游已经勾选，也要确认本次所需的输入确实可用。 同一行中的并行工作要先分清谁持有共享文件。

| 事项 | 最小可交接顺序 | 不能提前做什么 |
| --- | --- | --- |
| 过界与人物 | [R2-INT-01](R2-STEPS-HOST.md#r2-int-01) 的真实落点、[R2-INT-02](R2-STEPS-HOST.md#r2-int-02) 的档案写权、[R2-INT-03](R2-STEPS-HOST.md#r2-int-03) 的连接回收共同交给 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04)，再到 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) | 单有过门记录不能向普通玩家开放 |
| 溪湾生态 | [R2-QUE-07](R2-STEPS-STORY.md#r2-que-07) 的受信当前选线 → [R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 的帧内调用，沿用 [R2-ENV-00](R2-STEPS-STORY.md#r2-env-00) 的开水条件 | 不用历史工单当实时许可 |
| 章末与河原 | [R2-QUE-03](R2-STEPS-STORY.md#r2-que-03) 的本人见证和总装访次 → [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 过界 → [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 固定首磨 | [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01) 暂关时走现有合法邮路，不用假木班补章 |
| 原生物料 | [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) → [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) → [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01)、[R2-ECO-05](R2-STEPS-ECONOMY.md#r2-eco-05) 及种植扣发 | 农仓普通单与固定任务不得共用履约证据 |
| 田与粮 | [R2-WLD-02](R2-STEPS-WORLD.md#r2-wld-02) 先交空田、脚点和株位 → [R2-ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01) 首粒 → [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) 续种 → 回核实际装配 | 地图可以先评，领粮不能靠地形声明 |
| 家户与岗位 | [R2-NPC-00](R2-STEPS-LIFE.md#r2-npc-00) 预留能力与 [R2-NPC-03](R2-STEPS-LIFE.md#r2-npc-03) 停旧条件 → [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01) 原生加载 → [R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02) 实岗 | 初始预留不涵盖后辈分配，后者由 [R2-NPC-04](R2-STEPS-LIFE.md#r2-npc-04) 对账 |
| 磨与章 | [R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) 先交两磨与交托的实物依据，[R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 提供本人固定分支，再核双方读回 | 经济侧只管料，故事侧只认合格原批 |
| 后区与返镇 | [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) 先交货况与保管 → [R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) 接交通。[R2-WLD-03](R2-STEPS-WORLD.md#r2-wld-03) 和 [R2-WLD-05](R2-STEPS-WORLD.md#r2-wld-05) 按端点分交，[R2-WLD-06](R2-STEPS-WORLD.md#r2-wld-06)、[R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 分区复核 | 缺对岸保持封闭，选修战斗不能锁普通返程 |
| 美术与显示 | [ART-01](R2-STEPS-LIFE.md#r2-art-01) 定人物比例，独立场景、生物与反馈按[生产分工](R2-STEPS-ART.md)分批交 [ART-12](R2-STEPS-ART.md#r2-art-12) → [ART-13](R2-STEPS-ART.md#r2-art-13) → [REL-01](R2-STEPS-HOST.md#r2-rel-01) | 原件不能代签装配，离线导出不能代签真机 |

## 逐项索引

**怎么数任务**　截至 #1240，[认领板](R2-TASK-BOARD.md)共有 58 个编号任务，9 个已勾，49 个未勾。交付路线沿用的 61 个勾选框还包含[提交前](R2-TASK-BOARD.md#提交前)的三项共用检查。每次交件都核这三项，无需新建任务号或重复领卡。已勾仅指原卡标定的范围，区域入口进度另看[九区交付路线](R2-CURRENT-DELIVERY-PLAN.md)。当前值以脚本从主干重新统计的结果为准。

增删任务或变更勾选后，在仓库根目录运行 `node scripts/check-r2-task-links.mjs`。[静态检查脚本](../scripts/check-r2-task-links.mjs)对照认领行、锚点、逐项索引、执行卡或复核卡及回链，检查步骤和交件栏，也核对这些页面的本地链接、任务锚点及源码行号范围。报错时按文件行号或任务号修正。行号未越界也可能因源码更新而偏移，须按函数名核对实际调用、负责人和证据。脚本不读取游戏状态，也不代签。

[总装与发布](R2-STEPS-HOST.md) · [地形交通](R2-STEPS-WORLD.md) · [固定剧情](R2-STEPS-STORY.md) · [经济工坊](R2-STEPS-ECONOMY.md) · [战斗与触控](R2-STEPS-COMBAT.md) · [居民和人物方向](R2-STEPS-LIFE.md) · [美术制作与接入](R2-STEPS-ART.md)

| 任务 | 这一项解决什么 | 交付或复核时带回什么 |
| --- | --- | --- |
| [R2-INT-01](R2-STEPS-HOST.md#r2-int-01) | 让过门回执对应真实落脚 | 给 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 提交两端脚点、访次与原请求对账表，列明预留释放和未知恢复入口。 |
| [R2-INT-02](R2-STEPS-HOST.md#r2-int-02) | 收拢角色档案的持久写权 | 给 [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) 和 [R2-CMB-02](R2-STEPS-COMBAT.md#r2-cmb-02) 交写者清单、条件更新与失权路径，附逐字段保存前后差异。 |
| [R2-INT-03](R2-STEPS-HOST.md#r2-int-03) | 收回断线席位并保证首次发放唯一 | 给 [R2-INT-04](R2-STEPS-HOST.md#r2-int-04) 交断线时序表、起始包原单和分房关停重试清单。 |
| [R2-INT-04](R2-STEPS-HOST.md#r2-int-04) | 建立可信的手机会话入口 | 交从页面到席位的调用链、拒绝原因和撤销时序，给 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) 明确可信视图何时可用。 |
| [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) | 用同一手机角色走完常规操作 | 向 [R2-REL-01](R2-STEPS-HOST.md#r2-rel-01) 交触控动作与权威回执对照、断点续走清单，标明尚未获准的设备验证。 |
| [R2-REL-00](R2-STEPS-HOST.md#r2-rel-00) | 重建历史合并筛查的证据 | 保留历史 PR 对照及遗漏清单，未清风险交 [R2-REL-01](R2-STEPS-HOST.md#r2-rel-01)，原勾选范围不扩张。 |
| [R2-REL-01](R2-STEPS-HOST.md#r2-rel-01) | 分版本收集发布与回滚证据 | 交逐项通过、失败、未测和版本变更清单及回滚记录。只给出放行建议，公开与部署另行批准。 |
| [R2-WLD-00](R2-STEPS-WORLD.md#r2-wld-00) | 复核三地原岸宽路退回 | 保留三地各一条侧移轨迹和无路分支，分别标注调用者及本岸出口。 |
| [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) | 接通晨曦、溪湾和河原的本人往返 | 交双向门表、本人准入与落脚记录给 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 和 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05)，逐段标出仍关闭的入口。 |
| [R2-WLD-02](R2-STEPS-WORLD.md#r2-wld-02) | 核对五块高岸田和可选首株 | 交五行田格与邻格表、旧图差异和首株装配条件，分列纯地形与经济未接部分。 |
| [R2-WLD-03](R2-STEPS-WORLD.md#r2-wld-03) | 分别核对北坡与南崖两条早岔 | 交两张独立端点差异表、路障与站牌坐标，给 [R2-QUE-05](R2-STEPS-STORY.md#r2-que-05) 标明可实走到哪一步。 |
| [R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) | 分开实现潮盐与糖汐两条去返路线 | 交两条航线的乘员／货物分支表和原岸回退图，给 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 区分交通与章据。 |
| [R2-WLD-05](R2-STEPS-WORLD.md#r2-wld-05) | 对齐风廊、云缆、夜窑和回页前庭 | 交三对端点、可用备路和两处封口清单，逐条注明图版与未获准的交通。 |
| [R2-WLD-06](R2-STEPS-WORLD.md#r2-wld-06) | 按区验收可探索、可退出、可回访的内容 | 逐区交地图到机制的调用链、八项差异和回访表。缺口回填制作总账，剧情接 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06)。 |
| [R2-WLD-07](R2-STEPS-WORLD.md#r2-wld-07) | 区分备图、本连接实块和未同步范围 | 交欢迎帧、实际块、稀疏空地与旧帧的对照表，给 [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) 标清何时可以切换。 |
| [R2-QUE-00](R2-STEPS-STORY.md#r2-que-00) | 复核木班关闭及 D2 签前资格 | 保留 D0 四类旧状态和 D2 签前分支，恢复交 [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01)，签后交 [R2-QUE-02](R2-STEPS-STORY.md#r2-que-02)。 |
| [R2-ENV-00](R2-STEPS-STORY.md#r2-env-00) | 复核 D1、D3 的真实开水边界 | 保留两路从资格到提交的对照。热路径改动由 [R2-QUE-07](R2-STEPS-STORY.md#r2-que-07)、[R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 另验。 |
| [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01) | 恢复 #502 木班并处理旧待核对单 | 交新旧工单判定表、扣发与章页的共同提交点及仍需人工核实的类别。 |
| [R2-QUE-02](R2-STEPS-STORY.md#r2-que-02) | 签收后撤权时找回 D2 原件 | 交原件状态图、开闸与补偿竞争表、重入后的下一站及审计记录。 |
| [R2-QUE-03](R2-STEPS-STORY.md#r2-que-03) | 以实际贡献和亲眼读水签溪湾章末 | 给 [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) 交三路线、合作与晚到的证据来源表，注明宿主如何核本人和读取交接。 |
| [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) | 把首次双磨交托记在河原本人章 | 交三个固定节点的证据与恢复表，给 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 留原批查找方式，不发通行票。 |
| [R2-QUE-05](R2-STEPS-STORY.md#r2-que-05) | 分别核实 W2 入屋与 K2 归灯 | 交两份独立的触发位置、动作来源和未推进节点清单，可分开复审。 |
| [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) | 分章串起三条因果链并回到晨曦 | 逐章交固定 ID、来源与恢复清单，最终交三条关联证明、地方改班和本人回桥记录。 |
| [R2-QUE-07](R2-STEPS-STORY.md#r2-que-07) | 提供当前路线的有界私有读口 | 给 [R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) 交私有读口签名、对应写点、查询上界、失效矩阵和未接调用点。 |
| [R2-ECO-00](R2-STEPS-ECONOMY.md#r2-eco-00) | 复核普通农仓整单扣粮 | 保留原包、仓、来源及回执的对照，标清正式挂载尚欠的权威读写口。 |
| [R2-ECO-01](R2-STEPS-ECONOMY.md#r2-eco-01) | 找到同一存档唯一的第一粒麦 | 交首株唯一键、并发胜负和首粒所在位置，给 [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) 一个可实际播种的来源。 |
| [R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02) | 让一粒麦形成可重复的净粮循环 | 交两个连续种收周期的株号、原批、余额及未知恢复表，标明可供双磨使用的净粮。 |
| [R2-ECO-03](R2-STEPS-ECONOMY.md#r2-eco-03) | 把普通包、真实结果和动作回执放进同一事务 | 交制作与农仓两条事务时序、幂等条件和恢复入口，供 [R2-QUE-01](R2-STEPS-STORY.md#r2-que-01)、[R2-ECO-02](R2-STEPS-ECONOMY.md#r2-eco-02)、[R2-ECO-05](R2-STEPS-ECONOMY.md#r2-eco-05) 共用。 |
| [R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) | 固定双磨、留种、复称和交托 | 向 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04) 交两磨、两秤、留种和 K 保管链，向 [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) 交原批来源，不授渡票。 |
| [R2-ECO-05](R2-STEPS-ECONOMY.md#r2-eco-05) | 打造一把不推进章节的石刃斧 | 交首磨前后两份包差异、借具和首次领取的独立去向，标明无章节副作用。 |
| [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) | 追踪同一货批渡运和糖汐烘焙 | 交货况变化、保管与退回表，分别给 [R2-WLD-04](R2-STEPS-WORLD.md#r2-wld-04) 航线条件和 [R2-QUE-06](R2-STEPS-STORY.md#r2-que-06) 同批实收依据。 |
| [R2-ECO-07](R2-STEPS-ECONOMY.md#r2-eco-07) | 分开接炼金、确定性制作和动态工单 | 分交工位扣发、生成审批与动态供需三份清单，逐项列来源、上限依据和失败去向。 |
| [R2-CMB-01](R2-STEPS-COMBAT.md#r2-cmb-01) | 接通溪湾野猪和河原河蟹的真实遭遇 | 交野猪、河蟹两张战斗到入包的事件表和各自退路，单列实战及隔离证据。 |
| [R2-CMB-02](R2-STEPS-COMBAT.md#r2-cmb-02) | 接通木剑装备与旋风斩冷却 | 交持有到装备再到技能的调用链、失效分支和换房前后同档冷却对照。 |
| [R2-CMB-03](R2-STEPS-COMBAT.md#r2-cmb-03) | 从河狸快帧移除空转数据库访问 | 交改前改后调用图、各状态的数据库操作预算和撤权反例。未实测时性能项保持未验。 |
| [R2-CMB-04](R2-STEPS-COMBAT.md#r2-cmb-04) | 从狐苑可撤退子步扩展到完整选修战 | 分交阶段命中、双相退出、胜场领奖、正式宿主四段证据，未接段继续保留阻塞。 |
| [R2-UX-00](R2-STEPS-COMBAT.md#r2-ux-00) | 复核手机采集、拆除、拾取的分流 | 保留三按钮与键盘的动作映射、拒绝路径，后续指路改动对照该表。 |
| [R2-UX-01](R2-STEPS-COMBAT.md#r2-ux-01) | 复核首镐导航复用和失效范围 | 保留必须重算与允许复用的输入矩阵。连接隔离另见 [R2-UX-02](R2-STEPS-COMBAT.md#r2-ux-02)。 |
| [R2-UX-02](R2-STEPS-COMBAT.md#r2-ux-02) | 复核首镐只读取当前连接收到的地形 | 保留双连接时序、实读块来源及未覆盖的其他消息范围，避免外推成全局重连修复。 |
| [R2-UX-04](R2-STEPS-COMBAT.md#r2-ux-04) | 在普通触屏界面选种后原地播种 | 交当前连接、本人格子与服务器回执的核对表，另列真机待验项。 |
| [R2-NPC-00](R2-STEPS-LIFE.md#r2-npc-00) | 复核初始 ID 预留与实际到岗判据 | 保留预留与到岗的两条调用链，加载器接入交 [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01)，河原实岗交 [R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02)。 |
| [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01) | 让原生加载器只接管已封存的名册 | 交从 defs 到原生加载的调用者、写权交接图、冲突与旧房迁移清单。 |
| [R2-NPC-02](R2-STEPS-LIFE.md#r2-npc-02) | 核实河原居民本人走到工作岗位 | 交逐岗行走路径、到离岗转变与可办业务给 [R2-ECO-04](R2-STEPS-ECONOMY.md#r2-eco-04) 和 [R2-QUE-04](R2-STEPS-STORY.md#r2-que-04)。 |
| [R2-NPC-03](R2-STEPS-LIFE.md#r2-npc-03) | 收拢家户授权与原生居民写权 | 交逐项权限来源、停旧和启新顺序及冲突恢复表，供 [R2-NPC-01](R2-STEPS-LIFE.md#r2-npc-01) 和 [R2-NPC-04](R2-STEPS-LIFE.md#r2-npc-04) 核查。 |
| [R2-NPC-04](R2-STEPS-LIFE.md#r2-npc-04) | 持久保存子代、成长与多世代关系 | 交两代谱系、资源收支和阶段授权矩阵，给 [R2-ART-01](R2-STEPS-LIFE.md#r2-art-01) 只传可公开的外观描述。 |
| [R2-ART-01](R2-STEPS-LIFE.md#r2-art-01) | 人物方向与镜头 | 两张同机位 Q 版方向样，交比例、脚点、可读性记录和缺件表。 |
| [R2-ART-02](R2-STEPS-ART.md#r2-art-02) | 旅人四向与工具 | 16 帧、斧镐剑握点和同向缺帧回退，批量描线前核 ART-01。 |
| [R2-ART-03](R2-STEPS-ART.md#r2-art-03) | 五名居民与岗位 | 逐人核固定脸授权，交 20 格、职业道具与本人、替班、公告对应表。 |
| [R2-ART-04](R2-STEPS-ART.md#r2-art-04) | 成长和换装 | 三阶段独立体型、槽位和回退，只接 NPC-04 允许公开的外观。 |
| [R2-ART-05](R2-STEPS-ART.md#r2-art-05) | 溪湾绞闸与水尺四态原件 | 只交静态端点、可编辑源、导出与条件表，动态和玩家端另交。 |
| [R2-ART-06](R2-STEPS-ART.md#r2-art-06) | 镇与溪湾工艺、地标和修复 | 交出镇三景、工艺分镜、首章五格和光照变体，分开水、邮和本人回执。 |
| [R2-ART-07](R2-STEPS-ART.md#r2-art-07) | 后七区地标与退路 | 按地图版号逐区交入口、设施状态与退路，闭锁地区不显示可通行。 |
| [R2-ART-08](R2-STEPS-ART.md#r2-art-08) | 常驻生物与动作 | 24 项分区登记，先交草甸三种四姿，标前摇、撤离和真实行为来源。 |
| [R2-ART-09](R2-STEPS-ART.md#r2-art-09) | 八首领与预警 | 先交波波八态和三联预警，再交其余七位的专属形体、读招和撤场。 |
| [R2-ART-10](R2-STEPS-ART.md#r2-art-10) | 反馈图章与手机画面 | 12 枚图章、横竖探索和战斗布局、读屏和重连反馈。 |
| [R2-ART-11](R2-STEPS-ART.md#r2-art-11) | 音效和静音提示 | 15 个声音位置，逐项列来源、触发、停止和无声替代。 |
| [R2-ART-12](R2-STEPS-ART.md#r2-art-12) | 图集、预算与房间显示 | 按包核来源和预算，接入须取到同访次权威投影，交失效、降级与资源回收路径。 |
| [R2-ART-13](R2-STEPS-ART.md#r2-art-13) | 整体制作接入后的真机与画面验收 | 同版设备矩阵、可读性、低动效、性能与恢复证据，交 REL-01。 |

## 去哪里看已有场景

只读下表中的现有用例，先检查它构造的角色、物料、场景和宿主，再沿被调用函数反查普通入口。例如在仓库根目录用 `git grep -n -E 'ownsRoute|ownEcologyAccepted|afterMobTick' -- server/src` 定位河狸路线判断。表中只给排查线索，不声明测试结果或要求在暂停期间执行。

| 任务 | 现有材料 | 需要另外证明的部分 |
| --- | --- | --- |
| [R2-INT-05](R2-STEPS-HOST.md#r2-int-05) | [WS-FND-813-r2-dawn-creek-async-controls.test.ts](../tests/WS-FND-813-r2-dawn-creek-async-controls.test.ts) | 正常连接、本人访次和真实扣发 |
| [R2-WLD-01](R2-STEPS-WORLD.md#r2-wld-01) | [WS-FND-833-r2-creek-orchard-campaign.test.ts](../tests/WS-FND-833-r2-creek-orchard-campaign.test.ts) | 权威访次、实际落脚、回程和重启 |
| [R2-QUE-03](R2-STEPS-STORY.md#r2-que-03) | [WS-FND-731-r2-creek-bay-fixed-accept.test.ts](../tests/WS-FND-731-r2-creek-bay-fixed-accept.test.ts)、[WS-FND-732-r2-creek-bay-hydraulics.test.ts](../tests/WS-FND-732-r2-creek-bay-hydraulics.test.ts) | 本人出工与真实下游见证属于同一档 |
| [R2-ECO-06](R2-STEPS-ECONOMY.md#r2-eco-06) | [WS-FND-761-r2-orchard-sugar-transfer.test.ts](../tests/WS-FND-761-r2-orchard-sugar-transfer.test.ts) | 跨重启的原批、实际入库和拒收恢复 |
| [R2-CMB-01](R2-STEPS-COMBAT.md#r2-cmb-01)、[R2-CMB-04](R2-STEPS-COMBAT.md#r2-cmb-04) | [WS-FND-778-r2-orchard-bank-encounter.test.ts](../tests/WS-FND-778-r2-orchard-bank-encounter.test.ts)、[WS-FND-839-r2-wind-fox-trial-passage.test.ts](../tests/WS-FND-839-r2-wind-fox-trial-passage.test.ts) | 原生普通角色的战斗、奖励、退路和正式接入 |
| [R2-NPC-03](R2-STEPS-LIFE.md#r2-npc-03)、[R2-ART-01](R2-STEPS-LIFE.md#r2-art-01) | [WS-FND-783-r2-family-birth-preview.test.ts](../tests/WS-FND-783-r2-family-birth-preview.test.ts)、[WS-FND-739-r2-appearance-projection.test.ts](../tests/WS-FND-739-r2-appearance-projection.test.ts) | 同档资源、实际权利、普通视角和设备验收 |

## 怎样复核一项工作

- **输入。** 标明档、世代、人物、当前访次、地图版本、实际脚点和来源动作中本项所需的部分。权限由受信服务端提供。另一名玩家、同一人的旧连接、同一格的新株和同量的新袋分别是不同输入。
- **结果。** 对扣发、换区或交件写清提交前、事务中、提交后的状态。明确未提交才可安全重试，确认提交只读原结果，无法确认先核原单。恢复不能新建第二份库存、角色或证据。
- **正反例。** 写一个能完成的场景，再只改一个关键条件，说明在哪个函数被拒、哪些字段必须不变。制作期记录调用路径与静态推断，禁止填通过数。整体制作接入后按项目门禁执行相应范围，保留命令、基线、退出码、实际输出和失败样本。
- **体验。** 回答玩家屏幕上能看见什么。只改内部或文档就写「无可见变化」。观察与测量标明环境和构建，手机模拟与真机分列。对照 [DESIGN-SYSTEMS-AND-RELEASE.md](DESIGN-SYSTEMS-AND-RELEASE.md) 的 G0 及后续阶段，不拿样场替代普通入口。

### 交接示例

以下只演示如何写阻塞记录，不代表最新状态或实际认领。

> R2-ECO-02 · 静态定位 · 基线 789267b。沿 [WorldSim](../server/src/sim/world_sim.ts) 的 dropItem 和 takeGroundItemNear 查到按物品与范围操作的路径。仅凭相邻两堆同种小麦，无法以此证明取回的是本株收成。需要世界侧交真实株号，经济侧给原批识别和持久写者。在这之前不切株、不发粮。未测试。下次先核候选是否已有按批次读回的调用点。

### 提交前逐项对照认领板末尾三条

1. **版本与复审。** 待审时提交候选 SHA、对比基线、独占路径、风险与失败去处。独立复审人不能是作者。合并后刷新主干，核对 PR 的实际合入 SHA 和文件内容，另记合入点。未合并不声称主干已有。
2. **范围与证据。** 逐项填「设计稿／隔离实现／可装配服务／普通入口／设备／发布」中证据实际达到的范围，列出缺少的调用者和未验证场景。阻塞写清谁提供什么材料才能继续。
3. **同步记录。** 在原任务附近按下面模板交接，交付板登记实际能力，README 维护入口，愿景按仓库规则同步。新增任务同步补卡、双向链接和索引。只在原验收满足、独立复审完成且确认入主干后勾本项，保留替代前的候选历史。

```text
任务号｜负责人｜状态｜基线 SHA｜分支/PR｜独占路径｜独立复审人
本次交付范围及候选 SHA｜合入 SHA（未合并留待核）
证据（入口 → 关键函数 → 权威结果或拒绝点）｜正例与反例｜未覆盖/阻塞
下一位从哪个文件、哪个动作开始｜需谁提供什么｜更新时间（UTC+8）
```
