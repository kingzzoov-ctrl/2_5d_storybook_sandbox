# 模块地图(MODULES)

> 这份文件回答三个问题:**每个目录管什么、依赖谁、改它要动哪些车道与套件**。
> 目录与依赖边由 `tests/WS-FND-244-module-boundaries.test.ts` 钉死:新增目录、新增跨目录依赖、
> 新增环,都会让它变红,**要在同一提交里更新本文件与判据里的边表**(见 §6)。
> 一个功能 / 一个系统 = 一个目录;按目录推进,不再往 `world_sim.ts` / `room.ts` / `boot.ts` 里塞。

起算点:`42b8efa`(2026-12-01)。表里的文件数 / 行数 / 套件数是当时的实测,会漂移,**只供导航,不是判据**;
判据只钉「目录集合」与「目录 → 目录的依赖边」。

## 1 口径(与 244 完全一致)

[END-08 城镇保护](WS-04-mob-ai.md#本人选档的城镇保护)将选档身份核验放回 sim。mobs 内部只向 events 跨目录导入，移除对 db、net、sim 的反向引用。当前实际目录差异见[拆分次序](END-EXECUTION.md#end-08)。

- 只数**相对导入**(`import`、`import type`、`export … from`、副作用 `import '…'`、动态 `import('…')`、多行 import),**先去掉注释再扫**。
- 按「目录 → 目录」聚合,只看每个根的第一层;`server/src/net/actions/` 算 `net`,不是独立模块。
- 根目录文件(`server/src/index.ts`、`client/src/main.ts` 等)当作按文件名命名的节点,见 §3。
- `shared/contracts/` 只有 `FREEZE.md`,不含 `.ts`,不算模块。
- 套件数 = `tests/*.test.ts` 里**出现该目录路径文本**的文件数,复现命令:
  `grep -lF 'server/src/combat/' tests/*.test.ts | wc -l`(把路径换成要查的目录)。

## 2 目录表

「依赖谁 / 被谁依赖」只列**同一个根内**的目录(判据钉的就是这些边);所有 server / client 目录都可以依赖 `shared`,
`shared` 不得依赖别的根。`V / G` 与 `车道` 两列是人工维护的导航(对应 `GAME-VISION.md` §1、§2.2、§5.1),**不是判据**,没有归属写 `—`。

| 目录 | 职责 / 公开入口 | 依赖谁 | 被谁依赖 | 文件 / 行 | 套件数 | V / G | 车道 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `server/src/alchemy/` | AI 炼金:属性、配方缓存(`recipe_hash`)、降级、门禁、提示词、像素图标、奇物当材料的解析器(`materials.ts` / `oddity.ts`);入口 `index.ts` | — | index、sim、systems | 13 / 4771 | 12 | 炼金,见 `ALCHEMY-GAPS.md` | — |
| `server/src/auth/` | 可选的本地账号:账号目录、同源直连 TLS 上的 HTTP 登录处理、原生直连 TLS 套接字判定;本身不建服务器、不选路由 | — | net | 4 / 642 | 0 | — | — |
| `server/src/bosses/` | Boss 运行时、阶段、破防、团本;入口 `runtime.ts` | combat、mobs | net、sim | 4 / 1710 | 9 | V7 | — |
| `server/src/build/` | 建造:网格、自动贴边、蓝图、房间判定、接线视图 | world | npc、sim | 5 / 2495 | 10 | V7 | — |
| `server/src/combat/` | 武器、伤害、血量、复活、成长、料理、直播气泡、接线账本;入口 `weapons.ts` | mobs | bosses、coop、net、npc、rooms、sim | 8 / 5950 | 33 | V7 | — |
| `server/src/content/` | 内容基线 `content.baseline.json`、握手、注册表 | — | — | 3 / 1235 | 10 | — | — |
| `server/src/coop/` | 合作急单:订单与动作 | combat | party、sim、social | 2 / 1488 | 11 | V7 | — |
| `server/src/db/` | 仓储 `repo.ts`、SQLite 驱动、内存库、居民世界 schema 与两种存储(含惰性居民库 `livingworld_lazy_store.ts`)、SQL 模式文件 | npc、world | index、net、npc、quests、sim | 7 / 5997 | 55 | V3 | D 持久化 |
| `server/src/events/` | 事件总线 `bus.ts` | — | mobs、quests、sim | 1 / 414 | 2 | V7 | — |
| `server/src/gm/` | GM 页与 GM 服务 | npc | — | 2 / 222 | 0 | — | — |
| `server/src/mobs/` | 怪:AOI、行为、营地、掉落、状态机、几何、宿主、刷怪、驯服、领地;入口 `behaviors.ts` / `host.ts` | events | bosses、combat、index、net、npc、sim | 10 / 4792 | 42 | V5 / G9 G11 G12 | H 地盘 |
| `server/src/net/` | 房间 `room.ts`、WebSocket 服务 `ws_server.ts`、反作弊、Colyseus 房间与 schema、`actions/`、主线进度读口 `RoomRuntime.mainlineOf` 与 `{t:'mainline'}` 下行帧、握手帧 `welcome.collision`(`RoomRuntime.terrainCollisionOn`)、居民故事标记读口 `RoomRuntime.npcStoryOf` 与 `{t:'npcStory'}` 下行帧 | auth、bosses、combat、db、index、mobs、npc、party、prank、quests、systems、wiring、world | index、sim | 31 / 21099 | 137 | V3 | A 世界下行 |
| `server/src/npc/` | 居民:定义、对话、AI、快脑 `npc_sim.ts`、成长、繁衍、采集扫描、狩猎扫描 `hunt_scan.ts`、居民经济、世界读写口 `npc_live.ts`、名册、故事新居民名册 `story_npcs.ts`、故事差事类型及纯函数 `story_quests.ts`、注入口 `story_wiring.ts` 与差事数据 `story_quest_data.ts`(差事数据只 `import type`、零运行时依赖;差事表与站位表默认空;`net/actions/npc_talk.ts` 已读 `story_quests.ts` 与注入口,`story_npcs.ts` 与 `story_quest_data.ts` 曾生产零引用、整体惰性;**2026-12-05 起已由根文件 `index.ts` 在主世界分支 import 并激活**,`net/room.ts` 也 import 注入口 `story_wiring.ts`,见下方「故事 L5 合入再补」)、活态世界类型与上限、悬赏端口契约 `bounty_port.ts`(只有类型) | build、combat、db、mobs、world | db、gm、index、net、quests、sim | 18 / 6153 | 38 | V6 / G4 | N 快脑、B 繁衍 |
| `server/src/party/` | 派对:模式、计分、动作 | coop、prank | index、net、sim、social | 3 / 2152 | 14 | G10 | — |
| `server/src/physics/` | 携带与刚体世界 | world | sim | 2 / 2201 | 10 | G11 | — |
| `server/src/prank/` | 整蛊:动作、免疫、玩具 | — | net、party | 3 / 1132 | 5 | G10 | — |
| `server/src/quests/` | 主线状态机 `mainline.ts`、主线接线、估值、动态悬赏、悬赏提案器 `bounty_proposer.ts`、悬赏板端口 `bounty_board.ts`、悬赏泵 `bounty_pump.ts` | db、events、npc、world | index、net、sim | 7 / 2087 | 8 | V7 | Q 估值托管 |
| `server/src/rooms/` | 房间效果 `effects.ts` | combat、systems | sim | 1 / 493 | 7 | — | — |
| `server/src/sim/` | 世界模拟总装 `world_sim.ts`(全仓最大),世界债务、演示 | alchemy、bosses、build、combat、coop、db、events、mobs、net、npc、party、physics、quests、rooms、social、systems、wiring、world | index | 4 / 13978 | 108 | V3 V5 V6 V7 | — |
| `server/src/social/` | 挂机(AFK)判定 | coop、party | sim | 1 / 570 | 5 | — | — |
| `server/src/systems/` | 炼金台、仓库、温室、幂等、进料、牧场、接线系统 | alchemy | net、rooms、sim | 7 / 2302 | 9 | 炼金 | — |
| `server/src/wiring/` | 接线:组件、图、物流 | — | net、sim | 3 / 2851 | 20 | — | — |
| `server/src/world/` | 世界存档、块 `chunk.ts`、流体、网格、视野 | — | build、db、net、npc、physics、quests、sim | 5 / 4851 | 24 | V2 V3 | E 地形设计 |
| `client/src/formal/` | 单独选用的已认证黎明镇页面入口 `r2_original_dawn_page.ts`;普通首页与会话引导不引它 | ui | — | 1 / 152 | 0 | — | — |
| `client/src/net/` | 会话 `session.ts`、状态库、预测、输入、摇杆、块存储、行动绑定、攻击与通知反馈、主线进度帧解析 `mainline_feedback.ts`、预测用的地形读口 `terrain_cells.ts`、「这件物品是不是工具」读口 `item_tool_flag.ts` | stage | main、three、ui | 22 / 6186 | 49 | V3 V7 | T 触屏 |
| `client/src/stage/` | 舞台:地形几何与顶点色、精灵、昼夜、相机、地面物、NPC 滑动、粒子、屋顶透明(含门前 / 占地触发的屋顶淡出 `roof_fade.ts`)、悬赏标识折叠与回执人话 `bounty_marks.ts`、名牌层层序与怪头顶牌纯函数 `nameplates.ts` | — | main、net、three、ui | 30 / 9223 | 38 | V4 / G2 G7 | V 视觉 |
| `client/src/three/` | Three.js 装配 `boot.ts`(全客户端最大)、接触阴影、精灵特效层、批绘制、界面绑定、音频输出 | audio、net、stage、ui、wiring_ledger | main | 10 / 7002 | 31 | V4 / G7 | V 视觉 |
| `client/src/ui/` | DOM 界面:HUD、合成面板、背包、触屏动作条、Boss 血条、NPC 面板、派对面板、悬赏面板 `bounty_panel.ts`、主线指引一行字 `mainline_line.ts` | audio、net、stage | formal、main、three | 26 / 8456 | 25 | V7 / G10 | T 触屏 |
| `shared/constants/` | 内容常量:物品 `items.ts`、怪、Boss、料理、染料、起始背包(**冻结层**) | — | client、server 的大部分目录 | 6 / 1468 | 80 | — | — |
| `shared/content/` | 两端共用的固定内容合同:战役节拍与取证要求、草甸啵啵首波和河谷螃蟹钳击的线上数值与演出帧(**冻结层**) | types | client 的 net、three;server 的 bosses、mobs、net、npc、quests、sim、world | 4 / 454 | 0 | — | — |
| `shared/net/` | 下行增量 `delta.ts` 与地形块 `terrain.ts`(**冻结层**) | — | client 的 main、net、three;server 的 net、npc | 2 / 1784 | 45 | V3 | A 世界下行 |
| `shared/testing/` | 套件共用夹具 `harness.ts` | — | 只被 `tests/` 引用 | 1 / 199 | 272 | — | — |
| `shared/types/` | 线协议与实体类型(**冻结层**,叶子:不依赖任何目录) | — | client、server 几乎全部目录 | 7 / 1517 | 106 | — | — |
| `shared/world/` | 世界设计与程序化:设计图 `design.ts`、主世界 `overworld.ts`、地标、噪声、可通行、镇子(**冻结层**) | — | client 的 net、stage;server 的 index、mobs、npc、physics、quests、sim | 6 / 2891 | 25 | V2 | E 地形设计 |

`shared` 内部只有三条边:`constants → types`、`net → types`、`world → types`。

## 3 根目录文件

这几个文件不在任何目录里,判据把它们当按文件名命名的节点:

- `server/src/index.ts`:服务端入口,装配 alchemy、db、mobs、net、npc、party、quests、sim。**只有根文件能 import `sim`**。
- `server/src/invariants.ts`:不依赖任何目录,也没人依赖它。
- `client/src/main.ts`:客户端入口,装配 net、stage、three、ui。
- `client/src/audio.ts`、`client/src/wiring_ledger.ts`:被 three(audio 还被 ui)引用的叶子文件。

## 4 硬规则(244 已钉)

1. **三个根之间**:`shared` 不依赖 `server` / `client`;`client` 与 `server` 只依赖 `shared`,彼此不依赖。
2. **服务端分层**:只有 `sim` 与根文件(`index.ts`、`invariants.ts`)能 import `net`;只有根文件能 import `sim`。
   也就是说,玩法目录(combat、mobs、npc……)**不许**反过来依赖网络层或总装层。
3. **客户端分层**:`stage` 不依赖 client 的其它目录;`net` 不依赖 `ui` / `three`;`ui` 不依赖 `three`。
4. **边表快照**:服务端与客户端各有一张「目录 → 依赖目录」字面量表,与扫描结果必须逐项相等(多一条或少一条都红)。
5. **环快照**:互相依赖的目录集合也是字面量,新增环 ⇒ 红。

## 5 已知债(如实登记,不是已解决)

**两处环**(判据把它们当前状态钉成字面量,拆掉后要同一提交里删表项):

- `db ↔ npc`:`server/src/db/livingworld_sqlite_store.ts:68`、`db/livingworld_memory_store.ts:28`、`db/livingworld_lazy_store.ts:39` 引用 `../npc/livingworld_types.ts`;
  `server/src/npc/npc_live.ts:54` 引用 `../db/livingworld_memory_store.ts`。
  拆法:把 `livingworld_types.ts` 里存储接口用到的类型挪到不依赖任何一边的位置,或让 `npc_live` 只收接口不 import 具体存储。
- `index → net → index → sim`(`index / net / sim` 三者成环):`server/src/net/room.colyseus.ts:31` 反向引用根文件 `index.ts`。
  拆法:把它要的东西改成由 `index.ts` 构造时传入。

**未修的反向依赖**(2026-12-26 实测;**不登记进边表**,`FND244-4 / 6 / 8` 保持红):

- `net`、`npc`、`quests`、`world` 引用 `sim`(其中 `net` 有多处是运行时引用);规则是 `sim` 只由根文件装配。
- `world → db`:`world/r2_production_regions.ts` 与 `world/chapters/r2_kiln_salt_dry_cliff_pair.ts`。
- 这 5 条边让 9 个目录连成一个环。拆它要改 `room.ts` 一带的装配方式,需用户拍板。

**三个巨型文件**(都在「按目录推进」之外,是最大的耦合点):

| 文件 | 行数 | 读它源码文本做判据的套件 |
| :--- | :--- | :--- |
| `server/src/sim/world_sim.ts` | 13045 | 27 |
| `server/src/net/room.ts` | 7604 | 28 |
| `client/src/three/boot.ts` | 4063 | 11 |

上表行数是 2026-12-02 用 `wc -l` 重量的,「读它源码文本做判据的套件」一列没有重量、沿用旧数(`WS-FND-261` / `267` / `271` 又新增了读 `main.ts` / `boot.ts` / `index.ts` 源码文本的判据)。**2026-12-04 例外**:`client/src/net` / `stage` / `three` / `ui` 四行的文件 / 行与 `boot.ts` 一行,在合入 `WS-FND-330` ~ `332` 时按 `wc -l` 重量过(与 12-02 的差里含不是画面车道造成的历史漂移,原因没查);其余行仍是 12-02 的数,没有重量。**2026-12-04 存档车道合入再补**(`WS-FND-318` ~ `322`):`server/src/db` / `net` / `quests` / `sim` 四行的文件 / 行与 `world_sim.ts`、`room.ts` 两行重量,按 `wc -l`(`find ... -name '*.ts'` 合计)重量过;存档车道只改了 `repo.ts` / `room.ts` / `mainline_wiring.ts` / `world_sim.ts` 四个文件,与 12-02 的差里含不是它造成的历史漂移,原因没查;「读它源码文本做判据的套件」一列仍沿用旧数、没有重量。**2026-12-04 故事 L1 / L2 合入再补**(`WS-FND-340` / `350`):`server/src/npc` 一行的文件 / 行按 `find ... -name '*.ts'` 合计重量过(14 / 4726 → 16 / 5340;新增 `story_npcs.ts` 350 行与 `story_quests.ts` 278 行,合计 628,比差值 614 多出 14 行,原因没查(可能是旧数口径,没核));没有新增目录、没有新增跨目录 import。**2026-12-04 怪物车道合入再补**(`WS-FND-440` / `441`):`server/src/mobs` / `sim` 两行与 `world_sim.ts` 重量按 `wc -l`(`find ... -name '*.ts'` 合计)重过(`mobs` 10 / 4671 → 10 / 4792,`sim` 4 / 13947 → 4 / 13978,`world_sim.ts` 13014 → 13045);怪物车道只改了 `aoi.ts`(+37 净增)与 `world_sim.ts`(+31 净增),`mobs` 的差值 121 远大于 37,含不是它造成的历史漂移,原因没查;没有新增目录、没有新增跨目录 import。**2026-12-04 客户端预测链合入再补**(`WS-FND-333` ~ `336`):`client/src/net/` 一行的行数按 `find ... -name '*.ts'` 合计重量过(22 / 6075 → 22 / 6133,`predictor.ts` +10 净增、`session.ts` +6、`state_store.ts` +42,合计 +58,与差值吻合);文件数不变(没有新增文件);没有新增目录、没有新增跨目录 import(`git diff -U0 -- client/src` 的新增 import 行为 0,`WS-FND-244` 9/9);`client/src/main.ts` 在本表只有第 67 行一句说明、没有行数列。「读它源码文本做判据的套件」一列(此行的 49)**没有重量**:我用「`tests/` 下含 `client/src/net/` 字面且含 `readFileSync`」试算,车道基底 52 → host 56(+4),与表里的 49 不是同一口径(原口径没查),所以不改这一列;`main.ts` 的套件数(下面「同理」那一行)同样没重量。**2026-12-04 309 入口闸收窄合入再补**(`WS-FND-430`):`server/src/net/` 一行的行数按 `find ... -name '*.ts'` 合计重量过(31 / 20812 → 31 / 20845,与 `room.ts` 净增 +33(`git diff --numstat` 是 36 / 3)吻合;文件数不变);`room.ts` 一行的行数 7552 → 7585 按 `wc -l`;「读它源码文本做判据的套件」一列 27 → 28:新增的 `WS-FND-430` 读 `room.ts` 源码文本(`readFileSync(join(SRC, 'net', 'room.ts'))`),所以按增量加 1——**这一列的原口径没查,只确认了增量**:我用「`tests/` 下含 `net/room.ts` 字面且含 `readFileSync`」试算,基线树 `/tmp/base_746` 39 → host 40(同样 +1,我只核了 430 读 `room.ts`),与表里的 27 不是同一口径;`server/src/net/` 行的 137 那一列没有重量;没有新增目录、没有新增跨目录 import(`git diff -U0 -- server/src/net/room.ts` 的新增 import 行为 0,`WS-FND-244` 9/9)。**2026-12-04 屋顶车道合入再补**(`WS-FND-420` / `308`):`client/src/stage/` 一行 29 / 8738 → 30 / 9122、`client/src/three/` 一行 10 / 6913 → 10 / 6984(都按 `find ... -name '*.ts'` 合计重量过;差值 +384 恰是新增的 `roof_fade.ts`、+71 恰是 `boot.ts` 的 +75 / -4,与差值吻合),`boot.ts` 一行 3974 → 4045;「读它源码文本做判据的套件」一列按增量各加 1(stage 37 → 38、three 30 → 31、`boot.ts` 10 → 11):新增的 `WS-FND-420` 读 `roof_fade.ts` 与 `boot.ts` 源码文本,我用「`tests/` 下含 `client/src/stage/` 字面且含 `readFileSync`」试算,基线树 `/tmp/roof_base` 51 → host 52(多出的恰是 `WS-FND-420`),含 `three/boot.ts` 字面且读文件的套件 43 → 44,**这几列的原口径没查,只确认了增量**,与表里的 37 / 30 / 10 不是同一口径;没有新增目录;新增的跨目录 import 只有 `boot.ts`(three)→ `stage/roof_fade.ts` 一条,three → stage 本来就在边表里,`roof_fade.ts` 自己只引 `shared/types/tile.ts` 与 stage 内部文件(stage → shared 也已有),`WS-FND-244` 9/9。**2026-12-04 故事 L3 合入再补**(`WS-FND-360`):`server/src/npc/` 一行 16 / 5340 → 17 / 5393(新增 `story_wiring.ts` 53 行)、`server/src/net/` 一行 31 / 20845 → 31 / 20973(`npc_talk.ts` 383 → 511 行,`git diff --numstat` +141 / -13,净增 128,与差值吻合),都按 `find ... -name '*.ts'` 合计重量过;「读它源码文本做判据的套件」两列不动:新增的 `WS-FND-360` 不读源码文本(我 grep `readFileSync|readdirSync` 为空);没有新增目录;新增的跨目录 import 只有 `net/actions/npc_talk.ts` → `npc/story_quests.ts` 与 `npc/story_wiring.ts` 两条,net → npc 本来就在边表里,`story_wiring.ts` 自己只 `import type` 同目录的 `story_quests.ts`,`WS-FND-244` 9/9。**2026-12-05 故事 L4 合入再补**(`WS-FND-370`):`server/src/npc/` 一行 17 / 5393 → 18 / 6153(新增 `story_quest_data.ts` 760 行,与 `find ... -name '*.ts'` 合计重量一致),「读它源码文本做判据的套件」一列按增量加 1(37 → 38):新增的 `WS-FND-370` 读 `story_quest_data.ts` 源码文本,我用「`tests/` 下含 `server/src/npc` 字面且含 `readFileSync`」试算 23 → 24(多出的恰是 `WS-FND-370`),**原口径没查,只确认了增量**,与表里的 37 不是同一口径;没有新增目录;数据文件只有一条 `import type` 引同目录的 `./story_quests.ts`,没有新增跨目录 import,`WS-FND-244` 9/9。**2026-12-05 故事 L5 合入再补**(`WS-FND-380` / `381`):`server/src/db/` 一行 7 / 5993 → 7 / 5997(`repo.ts` 3548 → 3552),`server/src/net/` 一行 31 / 20973 → 31 / 20984(`room.ts` 7585 → 7586、`npc_talk.ts` 511 → 521),`server/src/npc/` 一行不变(18 / 6153,L5 没改 `npc/` 下任何文件),上方三个巨型文件表里 `room.ts` 7585 → 7586;根文件 `index.ts`(961 行)在这张表里没有重量行;按 `find ... -name '*.ts'` 合计重量过(host 上重量:db 7 / 5997、net 31 / 20984、npc 18 / 6153)。「读它源码文本做判据的套件」一列不动:新增的 `WS-FND-380` / `381` 不读 `room.ts` 等源码文本(`readFileSync` 为空,只 import `RoomAction`),`WS-FND-430` 本来就读;没有新增目录;新增的 import 都走表里已有的边——`index.ts` → `npc/story_npcs.ts` / `story_quest_data.ts` / `story_wiring.ts`(`index → npc`)、`net/room.ts` → `npc/story_wiring.ts`(`net → npc`),`WS-FND-244` 9/9。**2026-12-05 故事 L6 合入再补**(`WS-FND-390` ~ `399`):`server/src/net/` 一行 31 / 20984 → 31 / 21099(`room.ts` 7586 → 7604、`ws_server.ts` 2666 → 2717、`npc_talk.ts` 521 → 567),`client/src/net/` 一行 22 / 6133 → 22 / 6186(`session.ts` 1504 → 1548、`action_entry.ts` 1071 → 1080),`client/src/stage/` 一行 30 / 9122 → 30 / 9223(`npc_quest_progress.ts` 125 → 226),`client/src/three/` 一行 10 / 6984 → 10 / 7002(`boot.ts` 4045 → 4063);上方三个巨型文件表里 `room.ts` 7586 → 7604、`boot.ts` 4045 → 4063;`client/src/main.ts`(1679 → 1693)在这张表里没有重量行;按 `find ... -name '*.ts'` 合计重量过(host 上重量:server/net 31 / 21099、client/net 22 / 6186、client/stage 30 / 9223、client/three 10 / 7002)。「读它源码文本做判据的套件」一列仍沿用旧数、没有重量:新增的 `WS-FND-396`(读 `main.ts` / `boot.ts` / `npc_talk.ts`)与 `398`(读 `ws_server.ts` / `room.ts` / `npc_talk.ts` / `session.ts` / `main.ts` / `boot.ts` / `npc_quest_progress.ts` / `action_entry.ts`)会让 `room.ts` 的真值多 1、`boot.ts` 的真值多 2,表里没改。没有新增目录;新增的 import 都走表里已有的边——`client/net → stage`(`session.ts` 读 `stage/npc_quest_progress.ts`)、`client/main → stage` / `three`,`server/net` 目录内 `room.ts` 与 `ws_server.ts` 读 `actions/npc_talk.ts`,`WS-FND-244` 9/9。

读源码文本的判据(正则抓函数体、钉调用点个数)会因为文件被拆而失效,**拆之前要先列清单给用户确认**,不能边拆边改期望。
`ws_server.ts` 10 个、`main.ts` 10 个、`session.ts` 12 个套件也读源码文本,同理。
建议的拆分顺序(**尚未动手,需用户拍板**):Boss 结算 → 居民经济 → 炼金,各自先抽成 `world_sim.ts` 之外的纯函数模块,再改调用点。

## 6 操作规程

**新增一个目录**:先写判据(新目录的职责对应的行为测试),再建目录;同一提交里
① 在 §2 补一行(目录名放在反引号里、以 `/` 结尾,第一列格式照抄已有行);
② 如果它有跨目录 import,在 `tests/WS-FND-244-module-boundaries.test.ts` 的边表里补对应项(依赖它的目录也要补)。

**新增一条跨目录依赖**:判据会红并指出是哪个文件的哪条 import。先问一句「这条依赖方向对不对」(§4 的分层规则),
对 ⇒ 在同一提交里改边表并更新 §2 的「依赖谁 / 被谁依赖」;不对 ⇒ 改代码,**不许放宽判据**。

**删掉或改名一个目录**:同一提交里删(改)§2 的行与边表里的项,否则 FND244-9 与边表判据会红。

**复现**:`npx tsx tests/WS-FND-244-module-boundaries.test.ts`(只读源码文本,不起服务,几秒内跑完)。
