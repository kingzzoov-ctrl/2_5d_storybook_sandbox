# 原普通本人所选服务：真实开房、终存与同档冷续作（作者施工方案，待裁）

核对实际主干 #1152 27645f3e22d93d2011a03779499a38ce1a0c9e5b。配合 [原生资产与成长同根计划](R2-ORDINARY-NATIVE-ASSET-PROGRESSION-CHECKPOINT-PLAN.md)、[居民日常与人口](R2-RESIDENT-DAILY-LIFE-AND-POPULATION-PROPOSAL.md)、[普通农业](R2-ORDINARY-NATIVE-FARM-SOIL-DELIVERY-PLAN.md)、[魔能与物流](R2-ORDINARY-NATIVE-AUTOMATION-DELIVERY-PLAN.md)、[29 场个人因果索引](R2-QUE-06-REGIONAL-CAUSAL-DELIVERY-INDEX.md) 和 [INT-02](R2-STEPS-HOST.md#r2-int-02)。只拆出真实原普通所选主人服务的安装、同人写权、实际终存及冷续作停点。旧普通 LAN、独立 R2 私房和已暂缓的普通玩法整包不是同一个产品；不开放、运行、安装、复开旧档、变更写者、账号或测试，不勾卡，不重议既有权限。

## 1. 当前三类原生源不能互相冒充

| 已有实际源 | 当前实际边界 |
| --- | --- |
| 旧普通本地/局域网 | [package.json](../package.json) 的 play 仍走 [scripts/play.ts](../scripts/play.ts#L188-L196) 旧 assemble（剑版另选）；L256–272 的实际旧 WS 为 requireToken:false。旧 [identity.ts](../client/src/net/identity.ts#L20-L26) 自报 URL/localStorage 人号，非账号认证；[index.createServer](../server/src/index.ts#L1143-L1163) 只装配旧房、不监听。其它旧网络路径仍可要求签名，不据此否定其权限；本入口未挂下述所选服务。 |
| 真实新专档与同一主人 | [index.ts L759–778](../server/src/index.ts#L759-L778) 已有 assembleFreshOriginalOrdinaryPlay，仅创建并扣认真实新文件、原房 play、唯一本人、空房/空身体及同一真实 writer。 [driver.sqlite.ts L1310–1481](../server/src/db/driver.sqlite.ts#L1310-L1481) 真实 file_claim、owner、installing/ready、唯一 native phase、单次 claim；[writer_mount](../server/src/net/original_ordinary_play_writer_mount.ts) 同一 Room/world/db/raw/state。它是原生文件和写权前置，不是玩家入房权；旧文件或已有连接不能凭名称复用该选择。 |
| 真实本地账号和所选 C | [original_local_accounts](../server/src/auth/original_local_accounts.ts#L74-L98) 明确 owner-only 本地账号库及相同 HTTPS origin/issuer/audience，账号库 create/reopen 与世界库分开；当前 Windows **服务器**目录形态明确拒绝，不影响 Windows 浏览器作为客户端。operator 的发邀请、绑定本人角色、撤授权与网络 accounts facade 分开（L351–397），不自动给新 owner。 [account_http](../server/src/auth/original_local_account_http.ts#L74-L88) 三个明选同源 POST、真实直连 TLS HTTP1.1、Secure/HttpOnly/SameSite=Strict cookie；不借代理报头或浏览器自报。 |
| 所选原房真实 actor 源 | [original_owned_direct_ws](../server/src/net/original_owned_direct_ws.ts#L60-L89) 明选同原服务 WSS、真实直连 TLS 和已认证会话。 [original_ordinary_play_actor](../server/src/net/original_ordinary_play_actor.ts#L59-L109) 只接真实已装单一 writer/原账号、本次 login generation、entitlement revision、同一 principal 和同一 scope 里的合法主人/绑定、同一真 socket；L156 私有服务端内部签 join token 给这一人，不暴露给浏览器。L172–180 有实际 WELCOME、本人 FULL、背包和原地页；不凭有 API 声称已经接上生产登录/页面。 |

**旧页面不可直接改 URL 充所选客户。** 所选源常量 /play-native 与 /play-native/original 只标明预定页面/直连路；实际 actor L232–236 首包仅接受 {t:'hello'}。旧 [Session](../client/src/net/session.ts#L1489-L1496) 首包还带 protocolVersion/contentClaim，旧客户端自报 userId；不能靠兼容放宽认证。已选晨曦首趟的真 C/H/专档另有 [Dawn 服务](../server/src/net/r2_original_formal_dawn_mobile_service.ts)，不得借成普通房的主人席。当前实际旧 play/start 不是新 HTTPS composer，也未核到该预定页面的真实生产挂载；不声称仓外所有可能调用者不存在。

## 2. 同一原生房已能做什么、还缺哪个真实消费者

- 真实 [actor L188–224](../server/src/net/original_ordinary_play_actor.ts#L188-L224) 已有本人的旧 MOVE；非移动只允许将来明选的 classifyOwnAction/applyOwnAction 局部验证器，短暂绑定同一 exact 原报文、owner/current writer。未注入时不派一般行动、职业、合成、穿戴、公共/团队、原章或奖励。L287–313 只推进真实原房并读本人 snapshot、INV、terrain；基础 FULL 可含旧野怪/Boss 的基础血量行，不等于另有各真实站位或施放。未见默认专门的 NPC/主线、地面、Boss 站位与施放、任务结果和正式后续控制的浏览器消费链。这是所选 owner/地页/移动的实际源，不是完整已装玩法。
- **内部仍有真实旧模拟。** [index.ts L613–677](../server/src/index.ts#L613-L677) selected 新库仍走普通旧 createHost：19 原居民进入真实 NpcLive、16 固定故事名另列、孩子另内核；同一 store/旧 Date.now 繁衍与退隐驱动和 L717 悬赏 pump 都确实绑定，未有浏览器 NPC 入口不等于这些自动源没有写口。 [bounty_pump](../server/src/quests/bounty_pump.ts#L66-L102) 即使没有玩家也可在真实首次/后续帧按原墙钟尝试过期/发单（是否真有合格来源另核，不声称发生过发单）。原新专库也有同 raw 的旧炼金装配（index L484–488），存在服务不代表已付料/调用模型或装生产消费者。
- 这些旧叶并非所有都可直接转入 selected：有些原 legacy 防咬/猎/采集/错账明确排除 managed 版（[NpcLive](../server/src/npc/npc_live.ts#L654-L657) 等），#1149 原文件/同 grid 的 G90 走动纠正在 index L876/L903–906 排除所选 formation；已批原镇 #513 本人仓储抽屉/箱的旧 signed 挂载也只在 originalOrdinary===undefined（index L865），所选 actor WELCOME 无其专属能力和回读标签。不得把旧通过的任一用户窄审批或整套旧权限当成另一个真实选版的开放。
- 旧 per-user 主线在 [index.ts L597](../server/src/index.ts#L597) 仍实际订阅；源存在不证明所选 actor 有全部真实个人任务输入。现有旧 #765 只在普通 raw intentional leave 保同原空包、当前同 seat/rawSeatUse 的已接受 MOVE 队首本人原事实（[Room L6345–6353](../server/src/net/room.ts#L6345-L6353)、L8892–8896，World L6880–6890），真实 selected MOVE 虽传私有 rawSeatUse，物理离线不是 leaveRawSocket，且所选 mount 不获旧 ordinaryPersonalDepartureSource（Room L8727）。旧 #201 CRAFT 的接受离场来源仍独立留审，不借 MOVE 证明或旧 `$q` 容错成为新 selected writer；同一个人自己的章页、等级/经验、背包和真收货需各自实际选定证据。

**真实第一局交付顺序（候选）**：先另行明选原普通本人专用服务（非公开九区），同真实账户/owner、单一 native writer 与旧本地服分路；随后在实际获准同源 TLS/专用页面中，先得到真个人 WELCOME/FULL/INV/原页和第一组真实 MOVE，才逐个选择旧已明确授权的动作、同根真实读回/任务/原身、原地面和战斗反馈。不得为了先玩通而把整套旧 dispatch、旧私房读口、老签名 token 或所有职业/队伍迁进该房。两套暂停包维持暂停；后续每一新动作权、玩法、正式章和多人关系分别审明确来源。

## 3. 周期保存、真实离线与终存分别是什么

| 实际当前环节 | 它确能证明 / 不能证明 |
| --- | --- |
| 周期帧与原资产双轨 | 所选 actor.advanceOriginalRoom L287–298 调原 Room.step。Room L10303–10317 更新实际 world_tick 并运行原到时 saveWorldNow；L9810–9863 短轨收 playerLedgers + snapshotRows；[World L8763–8782](../server/src/sim/world_sim.ts#L8763-L8782) 同根包、系统、runtime、脏页且**仅短轨**含人物快照。长轨/独存不自动配成本人全部资产+等级，原本仍可能存在错代容量，见[原生同根计划](R2-ORDINARY-NATIVE-ASSET-PROGRESSION-CHECKPOINT-PLAN.md)。有周期读数/最后一次报告，不是停帧时所有当前资产、已付炼金、家畜或本人进度已最终持久。 |
| 真实 selected C 离线 | actor L240–257 仅真实当前物理 destroyed C，经 exact 原 owner/member/gen/body/native root；[Room L5202–5231](../server/src/net/room.ts#L5202-L5231) 用一次原生事务及正读回保存同角色 reconnect snapshot_blob/last_seen_at，清这一旧 travelAtLeave 暂存并变暖态 disconnected。它不是 generic intentional leave、全部封账、已消费材料/居民事务提交或冷手续。只有同进程旧 C 真闭且回读已知时才让原 seat warm resume；不从断线回执推导新的访问、任务提交或文件退休。 |
| 真实停收 / 物理清空 | actor L315–320 stopInput 停该选择的输入/自身推进、readPhysicalDrain 仅实际 transport 停收、已确认 C 空/无 held；[direct WSS L208–220](../server/src/net/original_owned_direct_ws.ts#L208-L220) 的 opaque drain 也是物理证。不能推导另一个旧 scheduler 已停、全世界没未决或现在可关库。须未来真实 composer 只持一个 scheduler，不同时用 legacy play 循环。 |
| 旧通用终存被明确挡住 | [index L1242–1246](../server/src/index.ts#L1242-L1246) 所选 writer 原房拒绝 generic shutdown（尚未 beginSqliteAlchemyShutdown），[Room L4277–4283](../server/src/net/room.ts#L4277-L4283) close 拒绝，L4316–4317 也禁止借低地 closeSavedEmptyVisit。旧普通 L1271–1303 的 flush/close 次序及错误兼容仍是另一合同。当前 selected 不提供真实完整 finalizer，不允许调用旧 close、手关 DB 或凭 drain 宣称成功终存。 |

### 独立未知状态不能合成一个布尔值

- 所选 writer.current(raw,phase) 真读本次 marker、物理原文件、owner 和房；writer.schedulerIdle 只验 protected 与 nativePhase(false)（driver L1429–1430；实际 phase L599 是未 held、原生事务及 depth）。selected actor 没有 occupant 时 advance 的 stableRoom/schedulerIdle 不是完整 writer.current 重读；Room.step 原前后也是帧门，不代表每个自治动作的当前 owner/原文件已终存。raw SQL 另有 requireSameOrdinaryPath（driver L629–633 等），不能证明所有此前内存世界步已提交。未知 root 不因“没有玩家”可忽略；未来选版要明确真实原根/帧/独立自治调度与停点。
- [World L8638–8649](../server/src/sim/world_sim.ts#L8638-L8649) ordinaryAssetCommitUnknownFor 属原 db/room/grid 的另一资产未决，false 明确不是保存回执。L8786–8848 的 readyToCommit 后结果不明会置 World 单独 hold，后续资产保存拒绝；只有原回调尚未结束且真实原连接已退出事务才属既有可退避的已知未提交。selected writer 的 schedulerIdle/seat.current 没把该 World 标志读成自身已知账；连接好、房间 idle 或画面刷新都不能替它清账。
- 另外还有真实 C/actor held、实际本次角色权限、旧居民健康/已提交但未完成回读的粮食/出生/成长、实际本地炼金订单及材料/出货、悬赏本人支付等各自独立来源；不得凭某一个未 held、旧回执文案或主管选择解锁全部。不假设普通 World 资产 hold 自动停全部非资产旧帧，也不从当前更换 grid 的 false 推导旧提交失败或成功。此处只是现有差异，未观察在线异常；无新增统一 hold/retry writer。

### 真实居民终存不能只叫一次 flush

[NpcLive.tick](../server/src/npc/npc_live.ts#L1690-L1718) 有旧独立 8Hz 步、缓存/健康失败及 retrySkip 仍增旧时钟；[breed_driver](../server/src/npc/breed_driver.ts#L356-L400) 真实成长可能先提交而后续家庭/退隐步骤失败，旧事实不应重放。实际原居民挂载或最后成功的这帧需另证，旧 actor 画面不是全部已写。NpcLive.flush L1762–1774 只先查若干特定 hold 后成人/孩子各 flush；[NpcSim](../server/src/npc/npc_sim.ts#L1076-L1122) 逐个 reread/merge/upsert，L3082–3090 逐人 flush，并无全员同一 root 后像/健康/身份/床位/家系/存货全证。actual mount 仅存 flushNativeResidents 的原 void 闭包，非 selected terminal finalizer。旧 startup 若原持久居民构造失败可回 legacy memory（index L670–672），真实所选空房条件不等于居民 native 持久成功；未来不得把 memory fallback 当同目录续作。 [npc_life](../server/src/npc/npc_life.ts#L8-L18) 旧席位生命使用墙钟（含离线时间），L237–246 旧缺/脏生命行有原 backfill，L508–517 至多一次继任；新专档初始居民 brain 并非正式永久谱系与年龄已绑定。保留既有旧运行合同，不从缺/脏字段重种已生者，也不把旧墙钟径直复制到另待选择的真永久身份/冷续作；该人历史/同档身份不明须先保原记录。

## 4. 提议的本人终存与冷开硬停点（尚未另选任何写者）

下列顺序是依赖而非已实现流程，不新增专档或允许自动关闭/重进，不以任何一份旧 receipt 换另一份。将来若选这一普通版，安装、实际动作/自治调度、终存及既有专档冷开仍分别明确。

1. **确定唯一当前持有者。** 同实际 native DB/原物理 file_claim、房、grid/FLV、writer、当前账号 principal/custody binding/owner 真席，明确此版本的实际获准动作与自治职责。真实 native 居民/孩子、账户与主线各自有确证；若原持久根或真实身份不明，不用新 ID、空房、旧缓存、别版 C/H 假装成功。
2. **停真实源，不只停网络。** 真实所选 intake 停收及当前 C drain，阻止同专档下下一原动作和原自动调度（包括世界帧、NPC/出生/退隐、悬赏、产物/炼金）。既已合法提交的原单若无读回，独立保存待核状态；明确原真正 native 已知未提交才可讨论原路径，不补发、不再次扣、自动释放或删除旧生者/旧任务。现有 stop 和 drain 可作其本来证明，不能直接成为 terminal 授权。
3. **终存的真实同档同人成交/世界后像另证。** 先给已有短轨/长轨实际成功结果、时刻、scope 和未决原因；以后另选本人的同一真实 native checkpoint 合同：当前真包/余额、等级/经验/生命、本人原主线/差事与已接受原请求/回执、真实 OBJ/FLOOR/WIRE/FLV/地面/物资和支付/已在途生产、本人居民相关所有持久身份/真实生代/家系/脑/粮/床/工作/悬赏及其已经提交的不可重放状态、真实 world_tick/房间和同一原文档版。居民逐人写和世界保存不是自动同事务；完整覆盖、锁/隔离、失败边界、逐项正读回与同一可信后像要有后来显选的实现。保持每个已有合法写者/原资格与原材料；不借 `flush()`、已断开的旧 blob、`lastSaveReport`、空席或无异常声称全写完。未知仍保原档，不重做付款、出生、物品、经验或假里程碑。
4. **真实旧 writer 退休后才释放已知源。** 只在上述真当前根、全部相关真实最终后像和实际物理 drain 确证后，才另选实际 terminal/retirement/close 原根协议。现在 generic close 是显式拒绝，writer view 没退休/冷交接接口；不能因为没有人、账号库可关或数据库 idle 就绕开。真实已关与异常中断必须分辨；不以强退或删除旧 sidecar 来制造已退休证据。
5. **旧专档冷开独立待裁。** 账号库明确可 reopen 并不等于原游戏文件可继续。实际原 allocator L1350–1450 create-only，原 marker 只有 installing/ready；L1462 的当前 claim/lease 在新进程不存在，旧 generic openNodeSqlite L894–897 明确拒所选旧 marked file。若未来要在同一人同一新专档连续玩，须另选实际冷开版本/退休标记的真实协议：同一物理文件与 file_claim、identityScope、原 owner 真 custody，确证旧 writer 已退休（或已获准的已知异常处置）、新实际独占原 native writer、完整持久行及当前合法资格，没有重放已成交物。ready、相同路径、复制文件、新 token、老截图或独立账户密码不等于上述任一证明；禁止走旧 generic restore、另建同号屋/仓或复用 R2 专档。先真恢复原图/资产/本人/居民与各 hold 的精确旧源，再允许真新步/新 C，未知只核旧真实原，不声称有可用旧档、离线自产或已续玩。

## 5. 交付分工与未来验收（本轮未运行）

- Host/总装：核实际专用页面同源 TLS、账号 operator 与真实 C/owner；唯一实际 scheduler、current writer 和 physical drain、停帧与退休/同档冷开；不越过此前两包暂停和独立 R2 许可。
- Eco：真实热冷包/成长同根、原已付单/未知读回、实际农业/自动化/炼金来源，不给旧 OBJ/货架/本地模型或另一档的物品补账；还原当前需明确选择的 root 契约。
- Life：实际原 19/孩子、持久 native 住户和角色/床/粮/家系/出生与退隐闭环；没有真持久原根时不降为 memory 假成功，终存后不由旧 driver 再自动发粮或生人。
- Quest/Combat/World：本人当前实际原章事实、该人原接受与原提交/readback、真实同场原怪/Boss/真地页/安全退点；已有旧 #765 和旧已合修正按其选择生效，不借通用 close、队伍、全房共进度或跨区域装配。
- 只有明确后续批准时才做实机验收：真当前 owner HTTPS/首 WEL+FULL+INV+页、实际旧合法行动与真实个人结果、拒假身份与并发同人、多种未知分别留档、真实物理 drain、原终存正读回、同物理 marked file 唯一合法冷开与同人原事实重读。无授权不运行、不生成 mock 账户/数据、不发正式入口、不签发布或自动化美术交付。

本稿的实质停点：**实际所选 writer 与真实 account/physical actor 源已具备局部前置，但没有完整生产 composer、玩法消费者和真实全根 terminal/冷开协议；旧本地服、原周期保存、内置 NPC 模拟或物理断线正回读不能填这三项。** 这既不要求现在重开暂停整包，也不授权新 root。任务板维持 61/9，所有源码复核和纸面设计不等于运行通过。
