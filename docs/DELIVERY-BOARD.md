# 晨曦群岛交付板｜把主线从“有模块”推进到可发布

**快照 [785221e](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/785221e50da88e79cf6c1560c1a75d3e1b0ca090)，GitHub 主线（2026-12-16）。** 本页只登记执行与签收，不替代[README 当前进度](../README.md)、[设计索引](GAME-DESIGN-INDEX.md)、[九地主线](DESIGN-R2-MAINLINE-SPINE.md)、[30 系统规格](DESIGN-SYSTEMS-AND-RELEASE.md)、[玩法愿景](GAME-VISION.md)、[历史盘点](PROJECT-READINESS.md)、[路线图](PROJECT-ROADMAP.md)。按能力记录，连通真实路径、素材入库或验收改变状态时才同步 README 与清单。每个里程碑贴准确 SHA 或 PR、复验命令／环境、结果与未覆盖项；并行工作由最后一列的负责角色继续交接。

**状态键：D** 草案；**I** 隔离实件/纯规则；**C** 实际玩家路径已接；**E** 已有注明范围的工程证据（与 I/C 可并列）；**P** 指定产物有真实目标手机/玩家验收；**R** 有签收的公开部署和回滚证据。**C±** 表示局部接线，后文列出未接接口。合并只表示进主线。历史浏览器模拟不是 P；下表没有把当前发布目标标为 P/R。

## 当前环境与发布边界

现有环境无真实玩家，只含测试数据；R2 按新的版本化命名域与独立测试数据库开工。不要求迁移或保留现有测试档作为新版本的发布前置，不自动改写 v1／默认入口或擅删已有数据。后续对 **新 R2 档**的事务保护、崩溃对账、备份恢复和隔离预生产演练仍必须验收。代码和文档可走 GitHub 审核合并；开发与验收完成前不公开测试、不开放服务。

## 现在卡在哪条路

**下一关：同一个认证手机房间完成第一件可恢复的差事。** 隔离实据已覆盖四条本人往返线、实际触摸意图/原生移动、镇上实际采枝石制斧与独立炼金收据。它们还不在同一个认证客户端世界。下一关把真实当班人、工位、普通背包、溪湾水务和个人／队伍任务装到同一版本，验两位独立访客、断线与重启、迟到和有材料却被拒绝时怎样对账。工程素材与本地端口不代替发布。

| 已能出示的切片 / PR | 当前证据与边界 |
| --- | --- |
| v1 同源 WSS、横屏／HUD [#1](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1)，手机炼金回执 [#20](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/20) 与普通制作提示 [#22](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/22) | C/E：历史隔离 Chromium 同源连接和移动，加定向工程回归。没有 R2 目标手机、新人自然开局或公开 TLS 验收。 |
| 九地作者稿 [#24](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/24)；初版地区工程场景 [#26](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/26) [#28](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/28) [#30](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/30) [#33](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/33) [#34](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/34) [#37](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/37) | I/E：九处皆有独立场景。潮盐海隘为现代灯塔演练，糖汐滩为干运演练，云缆为双码头演练，发条城为前庭样页分类；后续区域进展见九区分表。未获得正式时刻、跨区货运、终局或九区全流程验收。 |
| 首条章间往返 [#34](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/34)，控制 [#37](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/37) 与角色绑定 [#40](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/40)（[隔离口径](R2-750-DAWN-CREEK-PASSAGE.md)、[控制边界](R2-754-DAWN-CREEK-LOCAL-CONTROLS.md)、[角色边界](R2-757-DAWN-CREEK-LOCAL-ACTOR.md)） | I/E：本人首班签章、接受与私有交件回执可再进重读；合成键盘/摇杆输入驱动真实位置和朝向，绑定到对应区域的脱离场景 Three 对象。未接默认客户端、渲染、网络或手机体验，不发公共水务与奖。 |
| 显式本地角色挂载 [#46](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/46)（[绑定边界](R2-763-BROWSER-LOCAL-MOUNT.md)）、本人访问凭据 [#47](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/47) 与真实进程内桥 [#52](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/52) | I/E：七文件扩展实际打包，离线 VM 从发出的模块接明确传入的控制口。本人跨场景仍可继续控制，旧访问不能再读帧、发指令，关闭旧口不影响后继或另一人。没有加账号认证、传输网络、默认挂载或部署。 |
| 溪湾固定个人及队伍判据 [#12](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/12)，实流 [#17](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/17)、私人试闸 [#21](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/21) 和水证 [#23](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/23) | I/E：真实三路试流、桥和回程；私有水力证据绑定席位、场景和当前公共版本。试流未提交公共水位，固定任务及个人/队伍奖励仍是隔离合同。 |
| 溪湾 D2 私账 [#25](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/25) [#29](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/29)、隔离共享水 [#33](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/33) 与本人见证 [#37](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/37) | I/E：同一席位实际发件/核验/接收才有可重读和检验回滚的私有 SQLite 收据。另一隔离入口安装实际两闸、水位与公共版本；同席还须现场读取恢复后的实流，才记录个人见证，晚到不能沿用他人凭据。公共水与个人见证是内存态，不发奖，不改普通库存，不等于永久公共供水。 |
| 溪湾个人里程碑日志 [#42](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/42)、果园→糖汐配对供货 [#41](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/41) | I/E：独立 SQLite 日志只记录本人经过核验的里程碑，重开按序只读，重复不增记、故障回滚；不恢复活动房间、不持久化公水。另一路须同一席位磨制、核验并托管两批实料，干退可返、湿损不补，只有私人演练凭据，没有正式补给交接、跨图交通或普通库存发放。 |
| 溪湾本人只读回看 [#47](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/47)、绯樱风廊→云缆演练 [#46](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/46) | I/E：用真实的新 SQLite 测试档复验本人既有历史的重开、替换旧读取句柄，拒绝其他人；不恢复活动世界或发奖。另一路要求本人实地校准、核对两处码头并沿保护通道返回，缺回报不能签；不实现跨图交通、天气、正式交接或时刻凭据。 |
| NPC 接待 [#21](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/21)、模块化外观 [#25](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/25)、新生外观意图 [#27](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/27)、隔离晨曦镇居民班表 [#56](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/56) | I/E：静态接待牌与同帧投影有回归。晨曦镇另一隔离场景真实运行本地 NpcLive、移动与碰撞，将当班当面、离岗与代看告示分开；本人必须自己观察，回应有限且非生成式。还未接认证房间或溪湾工棚的在线在岗读源。 |
| R2 图集与原稿 [#32](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/32) [#35](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/35)，隔离美术样台 [#38](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/38) | I/E：[两张真 PNG 和 24 个审核待机格](../assets/r2/actor-atlas-v1/rects.json)、草甸怪物/首领的可编辑原件、[45 个分层人物 SVG 和两张人形/路标概念原图](../art/r2/source/humanoids/v2/README.md)已入库。候选图集的真实 Three 对象可在脱离默认场景的 CPU 样台校验脚底锚点、近邻取样与资源释放；动态穿戴、少年、动作、缺图回退和 GPU/真机未签收。 |
| 方形页解码 [#41](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/41)、独立五官原件 [#42](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/42)、素材核验包 [#43](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/43) | I/E：新解码器只接收调用方提供的 512×512 和 1024×1024 方形页，不隐式加载；30 个五官裁片属独立矩形美术源，不被该解码器接纳。离线执行 [候选包命令](../scripts/build-r2-browser-candidate.mjs) `--check`，真实打包为相对路径 HTML/模块、两张匹配摘要的 PNG 与清单，五份产物重建逐字节一致。页只写「房间未连接」，未执行浏览器、渲染或体验。 |
| 分层候选原稿 [#44](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/44)（[原件和像素口径](../art/r2/source/humanoids/composition/v1/README.md)） | I/E：16 个成人／儿童四向背层和前景格，来自 32 个固定 v2 SVG；14 个可见五官锚点仍是纯肤色，中间层留空。不是动态换脸，没有少年替代，未纳入现行两张图集或默认场景。 |
| 原生 PNG 回归 [#48](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/48) | I/E：独立安全本地文件、封闭网络命名空间中的 Headless Chromium。两张方形真图通过原生位图/OffscreenCanvas，核对 4 个不透明样点及 2 个透明边缘；改变图集字节后不触发解码。构建不读项目 dotenv/公开资源。不跑候选游戏页面、不验收手机、GPU 或体验。 |
| 矩形五官页解码 [#49](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/49) | I/E：独立解码器只接收已钉住的 512×256 五官页，不接受错误图集或转用方形页。合并的回归无网，作者另用临时安全本地文件核对了矩形页原生像素和被篡改页拒绝；这不是上行的方图脚本、默认加载、真实设备或游戏体验。 |
| 果园↔糖汐同行程、静态地形与分层角色 [#50](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/50) | I/E：同一席实际进出两处码头、结束旧域并安全返程；尚无渡船模拟、实际托运、正式交接或任务完成。另两件在独立 Three CPU 场景分别用真实桥路与绘图层校验位置、相对遮挡和透明像素，未接默认、动态水或 GPU。 |
| 首把工具、只读卡、配件源与河蟹 [#53](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/53) | I/E：镇工位用预配材料原子制成工具、可只读重开收据；溪湾历史卡只显示本人记录；成人工具及背带原件入库。果园已有原生警告及走位回避，不结算伤害或掉落。不声称自然采集、通用装备或默认 HUD。 |
| 夜窑槽首班与风廊可选狐影 [#54](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/54) | I/E：本人实际搬箱在可选助手明确同意且到位时才联合交货，并亲自核读两份档案；也可独做及退回。独立狐影实件只验原生第一阶段的方向与避招，未开后续阶段、战利品、全副本或真实计时。 |
| 居民繁衍工程试件 [#55](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/55)、[河蟹可编辑画稿](../art/r2/source/creatures/orchard/river-crab/v1/README.md) [#56](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/56) | I/E：新建专用 SQLite 重现原生出生、涵盖本人/资源/缺外观回滚，并只读重开；使用合成外观键，没有真实排程、家园或渲染。河蟹源包含三姿势、两美术镜向共 6 张真透明裁片，未决定游戏朝向或绑定警告／收势。 |
| 分层过门、提示卡及潮盐旧件 [#58](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/58) | I/E：真实的隔离同一人过门驱动静态地形和已审核分层人物；绑定中途抛错会拆自有输入回调，另一席位保持。可读提示卡另存，收的是可信河蟹/狐影帧，不结算战斗。潮盐另线必须实体走位、作业及每人自己核读两份历史作者原件；未提供真实潮汐、正式归档、公共世界／奖品。 |
| 发条城继电／[少年原创素材](../art/r2/source/humanoids/teen/v1/README.md) [#59](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/59) | I/E：本人实际脚位驱动游戏现成信号图、拆桥断源和独立双端测试；前庭阀墙不变，试演不解锁结局。少年入库可编辑源与一张 512×512 真透明图，四向各有身、头、发、外套四格，共 16 格；未注册少年角色、脸、装备、繁衍或默认渲染。 |
| 闭合分层素材包与类型门禁 [#60](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/60) | I/E：`node --experimental-vm-modules scripts/build-r2-layered-local-mount.mjs --check --verify-emitted` 不起服务；验证同一闭合 ES 模块和四份签名资源，以真实 PNG 字节和无网 VM 像素夹具走完两条解码路径，未用实际浏览器。短/长/篡改和错域拒绝，不开房间；实际挂载仍须明确提供既有本地端口。默认五文件素材页不改变。另限定在既有 FND08 测试去掉 18 条类型诊断，余 77 完整输出原样，不构成全库通过。 |
| 风廊↔云缆实走及镇上药剂样例 [#61](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/61) | I/E：本人走实地两端，近路两端实际查闸可独做或明示协作，避风长路一直能走，不代表缆车/天气或正式跨区运输。另一隔离工位消耗自己的预置果酱和空瓶，只对自己使用样本时检查真实血量、冷却和物品数量；未接通用物品栏、正式炼金、生成服务或发布。 |
| 虚拟游戏商摊及风廊狐影稿 [#62](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/62) | I/E：本人须到真实摊位，报价只读游戏金币和货架，不能买、预留或写库存。512×512 真狐影图有三身体与一张独立纸扇前景、可编辑源，不绑定攻击、伤害、计时或加入正式渲染。 |
| 离线新配方私账 [#64](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/64) | I/E：本地规则给可审核的外观候选，先不改变库存；真正提交才将本人扣料、注册和可重读收据以 SQLite 同事务验证。失败结果不把待结算当完成；没有模型服务、实际账号、装备或共享经济。 |
| 显式触控和从零采料制首斧 [#65](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/65) | I/E：本地授权控制口消费触摸事件的正常意图，实际碰撞、隔离换区和离开能清理状态；未纳入默认端口或设备验收。自己走到真实落枝与圆石位取得个人材料，再在实际站点制斧和回读本人收据，另一人独立；未改共享掉落或通用背包。 |
| 夜窑↔发条第一调查 [#66](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/66)，云缆安全退出修复 [#67](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/67) | I/E：旧窑工单状态和箱子留在原域；同一玩家的控制经实体门切到前庭，本人实地核读第一线索再返；可从真实可踩灯退出。云缆另验已合隔离路线两种可踩道具退出，旧测试两新案例能红。没有共同世界、运输、奖励、正式终局或默认接入。 |
| 配置隔离的原生分层素材工程探针 [#68](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/68) | I/E：在离线命名空间、普通 sandbox、临时无状态的 Chromium，以继承管道读取确切已打包 ESM 与两页 PNG。读回合成像素 `[96,66,54,255]`，真实篡改、截断、转址拒绝；不载游戏页面或房间，不测真机、GPU或公开访问。开发者修改闭合包后必须重新明确校验哈希与原生验证。 |
| 炼金兼容提案 [#13](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/13)、A0 [#16](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/16)、界面 A1 [#20](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/20) | D＋I/E＋C/E，各在本范围：既有奇物读口保持，不把缓存当首创；正式发现的登记和扣发事务仍待接。 |
| 客户端构建 [8204ec5](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/commit/8204ec5c1533bac7899d0ca908998f886ed9c951)，TypeScript 基线 [#60](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/60) | 历史无网 `npm run build:client` 成功，产物引用有效、图集字节一致；Three.js 分包约 675 kB（压缩前）触发体积提示。现行 `node scripts/typecheck.ts` 实测仍有 77 个既有诊断；未发放产物、未真机、未全门禁通过或部署。 |

## V1–V7：把覆盖缺口变成验收样本

| 愿景 | 最强证据和状态 | 下一条能签的证据 / 主责 |
| --- | --- | --- |
| V1 能开、能连、能动 | C/E v1 历史同源隔离场景；I/E R2 可选触摸经已绑定本地端口驱动真实位置，过门清掉旧手指，未接认证手机房间 | 同一签名构建 iOS/Android：初开→已连→可操作，后台归来和弱网有准确出错/恢复；联机＋发布 |
| V2 分区可辨、走得到 | C/E v1 旧图；I/E R2 九处场景和四条分别隔离往返：镇↔溪湾、果园↔糖汐、风廊↔云缆、夜窑↔发条前庭 | 每区主支路接同一版本；实走离区/回区、异常安全出口和地理辨识；地图＋区域内容 |
| V3 服务端世界一致 | C/E v1 差量口径；I/E R2 私有 SQLite 日志可只读回看本人，D2 共享水只在隔离内存，正式恢复事务待接 | 两位真实独立访客看同一变更、断线/重启后复原且账本守恒；网络＋数据 |
| V4 物件与素材可读 | C/E v1 图集随构建产物；I/E R2 独立样台用真实已审核图层和地形跟随本人过门，少年原件未注册；动态/GPU/真机未签 | 客户端面向真实房间的资产实装、遮挡/缺图回退及九区特征逐项图证；美术技术 |
| V5 生态与战斗 | C/E v1 有营地与规则探针；I/E R2 果园河蟹与风廊狐影第一阶段的真实提示、撤离和单独无色彩提示卡，未跑实际战斗结算 | 自然走路触发普通、精英、任选 Boss，撤退/重试/掉落守恒且不挡非战路径；战斗＋世界 |
| V6 城镇与居民可办事 | C/E v1 脚本；I/E R2 镇上原生排班/告示隔离样例，繁衍只在新测试账；未接在线房间与溪湾实际值班 | 当面、代办、公牌三者用真实位置与班表，任务能失效/接任不跨房；NPC＋叙事 |
| V7 自然循环和成长 | C/E 旧六步及手机制作提示；I/E R2 从零取本人枝石、在真台制首斧；隔离药剂用预置料，已见自身血量/冷却；另有见证/日志与离线炼金本人收据 | 玩家采/捡→亲手制作→使用或建造→可选挑战→回报/返程接同一世界；同账号、另一队员、迟到和崩溃各有账；主线＋物品＋数据 |

## 30 系统的执行检查点

当前行状态基于 785221e 的 GitHub 主线及上表具体证据；无专门新探针的 C 只表示现有在线路径，不等于整行完成。下列验收交失败、重登、回滚反例才算关票。

| SYS 与现状 | 下一出件 → 签收证据 | 主责 |
| --- | --- | --- |
| 01 入口 C/E；02 输入 C/E；03 HUD/音量/设置 C± | 手机入口/前后台恢复卡；整理跳/攻/目标冲突及面板优先；持久偏好、语义/非色彩、音频许可。设备矩阵录屏＋新/弱网日志 | 客户端／无障碍 |
| 04 背包装备 C；05 地形流体 C＋I/E；06 采放拾拆 C/E | 权威背包溢出和重读；R2 合法工位水证与地图账；自然采/拾/放/拆的两端差额及重启比对 | 世界／物品／数据 |
| 07 建造蓝图 C±；08 合成 C/E＋I/E；09 料理成长 C± | 手机选区→材料单→许可施工；隔离实走自取枝石后在实际工位制首斧，待接真实背包/装备；材料齐/工位许可/满包分开；料理持续、叠加和复登 | 建造／物品／战斗 |
| 10 家园设施 C±；11 创作音高 C±；12 自动化种养 C± | 家私有权/箱床/屋顶和拆改；画与音保存/分享/撤回；真实线框下发、可见连线和权限入口、播收及压力回读 | 生活／创作／自动化 |
| 13 货币供货 C±；14 炼金 C＋I/E | 手机数量、托管、取消收据；旧配方保持，样品与候选无结算权，隔离账已验先付本人材料再登记；真实房间授权/常规背包原子扣发待接 | 经济／炼金 |
| 15 地理生物 C＋I/E；16 战斗 Boss C±；17 主线任务 C＋I/E | 九区节点和安全往返、普通/精英/首领谱；手机读招/撤/重试；固定任务跨章、双人、迟到、断线与个人章记忆 | 区域／战斗／进度 |
| 18 NPC 生命周期 C±＋I/E；19 叙事 C＋I/E | 隔离实际排班和新测试 DB 的出生事务已出件；待接真实家户、床位和岗位授权、持久化、原创外观及成年职责。儿童/少年不代理成人劳动，宠物分账；脚本先行、AI 只候选 | NPC／内容 |
| 20 合举投与防护 C±；21 急单/派对 C± | 两端真实举放状态、拒绝携带/安全区，旁观、迟入、复连，四模式各自独立结束/一次计分奖签 | 协作／社交 |
| 22 房间成员 C±；23 身份 C±；24 同步 C/E | 临时隔离房间、大厅/邀请/访客退出/成员与治理入口，服务端限时域凭证；拒绝、撤销、断线和两人隔离证据 | 联机／安全 |
| 25 持久化 C±＋I/E；26 资产 C±＋I/E；27 性能 C± | D2 私有收据、个人只读回看和隔离原生出生可重开；待证世界、玩家、居民与在途记录同边界恢复。图集与版本/出处/四向锚/回退；目标手机首屏、热、内存、帧耗和恢复记录 | 数据／美术技术／性能 |
| 28 生成运营 I/C±；29 构建发布 C±；30 工程门禁 C/E | 离线默认、预算/脱敏、熔断与授权；可分享的版本化 HTTPS/WSS 预生产 build、有签发身份、回滚演练；实际全库门禁输出、77 个现存类型诊断；演练只用新 R2 档 | 生成运维／发布／质量 |

**源码反证提醒。** [装配](../server/src/index.ts)明写居民库存实时记、世界定时存；异常退出可让采过的格重生而库存未撤，是要做重启故障对账的真实分叉，不以正常关服覆盖。 [客户端动作](../client/src/main.ts)与[系统动作盘点](DESIGN-SYSTEMS-AND-RELEASE.md)区分播种与组件/电路可操作性，画架、音高和派对菜单也不是保存/分享/举报。 [后台管理](../server/src/net/actions/admin.ts)不是玩家侧封禁、举报、静音或申诉 UX；上线前定最小入口、授权和脱敏事件链。已有隔离构建证据；[PLAY](../PLAY.md) 与 [Vite](../vite.config.ts) 文档并不提供已签发的预生产地址、公共域 TLS、预生产 WSS、身份隔离或真机首发证据。在[发布门禁](../scripts/verify.ts)与[预算](PERF-BOUNDS.md)逐项给实测，涉及开公网或破坏性操作须单独确认；当前计划没有旧档迁移或清档。

## 九区分布式出件（不等首章代码才画）

| 地点 | 当前合并证据 | 下一项必须验收的核心 / 负责 |
| --- | --- | --- |
| 晨曦镇 | I/E：真实班表/告示、本人从零取枝石接实际工位产首斧，药剂仍是另一预置料演练；受控触摸和跨溪湾 | 同一认证房间走“领差事→采集→制作→自己用→过门”，核普通背包、角色归属和断线重连；低地区 |
| 双叉溪湾 | I/E：三路真实试水、D2 私账、隔离内存共享水、自己读尺＋只读历史、镇往返 | 给合法成员进场的同版工棚人/公牌和安全路线，水/库存/任务可恢复一次提交；重进和迟到本人分别验，不以果冻王设门；低地区＋世界 |
| 果园河原 | I/E：东西磨坊、干路和往返糖汐码头；河蟹真提示、安全撤离、独立警告卡及未绑定原画 | 做出本人粮料→实际磨制/动力→交运；可选河蟹不挡干路，报酬与撤回各核；低地区 |
| 绯樱风廊 | I/E：非音频实体校准和外侧返程；风廊↔云缆已隔离实走并可选两端闸；另有原生狐影第一阶段走位 | 接实际班次、局地高程与正式时刻凭据；把无音交互和安全退路一并验，选修战结算单独签；山地组 |
| 夜窑槽 | I/E：合意搬箱或独做，能退材料；本人核读两档案，实际从 K9 去发条前庭并可回 | 接通风/深矿，保留安全路线、退回和协助中止进度；跨区账与真实记录重读另验；山地组 |
| 潮盐海隘 | I/E：现代灯塔演练独立；另线真实高岸路径、分工／独做及本人分别核读两份作者历史原件 | 把潮窗、永久高岸与退路接实际世界授时，正式旧件在联合账本可回读；候时不锁主路、蝎王不作门；海岸组 |
| 糖汐滩 | I/E：炉、干路、湿损退路、河原双批配对托管，以及独立的本人双向码头过区 | 让货和自己同一次旅程可合法装运、到店或回收，冷热、过期、厨房两价和重复请求都能对账；海岸组 |
| 云缆群岛 | I/E：从风廊隔离往返，近路查闸、常开避风长路；真实走上还绳台灯或标物后可退，不授予任务 | 接缆车/天气与可读时刻；遇关站或弱网仍可返陆，正式货运／回报另验，云鲸可选；高空组 |
| 回页发条城 | I/E：教学继电与个人回程；从夜窑抵前庭后实际核读当地原件，选本人第一调查线索；可踩灯上能退 | 补给交接、地方时刻、事故双证三组正式凭据验归属，再接潮序钟与可回访结局；不把教学/调查当终局；高空组＋主线 |

**内容和美术一起交。** 每区最低出件为地标路网/安全返回、两固定两动态作者模板、NPC 上岗替代/实际签单、至少一条非战线、区域普通/精英/可选挑战（安全枢纽不强塞怪）、返回后的持久变化；主线只认带域的事实，不发区门令牌。每张图伴生产素材包：源/授权/风格色板、ID 与版本、静动状态/四向/脚底锚、渲染实图与缺图替代；旧肖像不替换，角色外观必须在真装配里可核对且能随旧版本退回。临时图、未审生成稿不是生产素材。

## 立即并行的五张交付票

1. **房间适配 / 世界与联机。** 从已验证的本地挂载、本人访问切换和隔离 NPC 排班出发，在同一认证房间接真实玩家动作、溪湾工棚本人/公牌、当前图修订的服务端授权。不要把进程内对象当网络凭据；验证两人和旧输入重放。
2. **材料与任务账 / 数据和主线。** 首斧已验两位角色从零各取枝石、自己的材料扣除及真 SQLite 收据；离线炼金另有隔离登记和回滚。下一步把真采制、常规装备／使用、工单、水位、个人与队伍账串到一次重启可恢复的世界，验证并发/半提交/复制输入/迟到均不复发奖。
3. **地图/场景包 / 三个区域制作组与遭遇组。** 九区同一模板换的是地理能力与玩法，不换皮。分别出可加载的节点、道具站、固定任务脚本、动态模板、真实 NPC/怪点、退路线与可选挑战；主章一并给能实际走的完整回环。隔离资产路径与 v1，使用新 R2 测试域与独立测试数据库。
4. **生产素材实装 / 美术、渲染与无障碍。** 先接经过原生素材探针的分层包、现有本地触控与真正认证端口；可选触控还未接默认包。再在同一目标构建验可触手感、画面/读招、遮挡/缺图回退；狐扇、少年和河蟹可编辑，不以存源稿、Chrome 像素探针或 CPU 层合成代替真机。
5. **签发的候选发布包 / 安全、客户端与发布。** 先在独立身份和空/合成档的非公开环境建立最小大厅、限域游客凭证、举报/静音/退出、HTTPS 同源升级和版本兼容。锁 build SHA、素材和回滚点，清理 77 个现存类型诊断 且跑全库门禁；产物在授权 iOS/Android 过真机音频、横竖屏、弱网、后台、异常恢复，附基础性能、观察和备份恢复证据后才谈发布。开发与验收完成前不开放服务、不打开公网入口、不导入既有档。

评估剩余工期时分开看首章闭环、九地内容和正式验收。首章可信入口、联合收据及恢复要先实测，才有依据校准各地区复用进度；最后另看素材接线、真机与发布门，不能按合并数或测试数推上线日期。

交票格式：**交了什么可运行产物／在哪个 SHA 和安全环境／正反例证据／仍未覆盖／谁接手**。默认继续做可逆独立任务，不把下一步的选择交回玩家；只有公开发布、破坏性操作或确需产品权衡才升级问决。
