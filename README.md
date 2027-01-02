# 2.5D 绘本风·高自由度多人欢笑沙盒

面向手机和桌面浏览器的多人沙盒。玩家在晨曦群岛探索九区、完成个人或协作任务、采集合成建造，也会遇到有各自生活的居民和各区的野生生物与首领。画面方向是 2.5D 绘本 Q 版。

## 当前进度 / 交付清单

**R2 普通玩家入口未开放（0/9）。** 九区各有本人私档地方实操源码（9/9）；九区统一同档源码整包 1/1 已合、未验。此前两整包源码 2/2 已合、待验：[#1369](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1369) 河原→糖汐本人同档供应往返；[#1368](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1368) 原普通 V1 本人首王完整成长。编号任务勾选 9/58；不代表运行贯通、普通入口、正式九章终局或体验验收完成。

**01-03 02:48｜[#1377](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1377) 九区同档统一主线源码已合 `84e46346`。** 真实8条双向连接、22段落身、两种分支顺序、同档原供应/同件班信/夜盐回页地方证据、原位终存冷续及显选入口。中央原令与同事件史源仍缺，正式结案 HOLD；不代表普通入口/运行验收。[具体交件和下一步](docs/R2-TASK-BOARD.md#增量交付看板)。

**每天从[任务板](docs/R2-TASK-BOARD.md)开始。** 那里记录下一步、谁认领、还缺什么和勾选口径；[交付板](docs/DELIVERY-BOARD.md)查对应版本、PR 和源码证据。源码合入、运行验收和公开可玩是三件事。

## 文档导览

| 你要做什么 | 入口 |
| --- | --- |
| 认领、按卡实施或交接 | [任务板](docs/R2-TASK-BOARD.md) · [执行手册](docs/R2-EXECUTION.md) · [收尾手册](docs/END-EXECUTION.md) |
| 看九区、主线和配套玩法 | [设计索引](docs/GAME-DESIGN-INDEX.md) · [九章主线](docs/DESIGN-R2-MAINLINE-SPINE.md) · [制作与整合](docs/R2-PRODUCTION-INTEGRATION.md) |
| 查现有 v1 操作、存档和触屏 | [玩家手册](PLAY.md) |
| 接手工程、变更契约或查验收 | [项目规则](AGENTS.md) · [工程移交](docs/HANDOVER.md) · [冻结契约](shared/contracts/FREEZE.md) · [设计变更](docs/CHANGE_REQUESTS.md) · [完成定义](docs/COMPLETION-CRITERIA.md) |
| 追溯旧记录、认领、PR 和 SHA | [历史证据索引](docs/R2-STATUS-ARCHIVE.md) |

## 协作与纪律

先从 GitHub 主干核实前置与文件认领，再在原卡登记。保留既有版本与权威来源：客户端发动作意图，服务端裁决，不借他人的回执或权限。合并、认领与验收按证据更新到原卡，不在 README 维护第二份流水。当前只推进获准的源码与静态复审；测试、构建、运行、美术和发布另行批准。

<details>
<summary>开发参考：v1 本地入口、命令和兼容性（非 R2 地址）</summary>

## 怎么玩

下列是仓库已有命令，不是本轮执行记录、部署说明或 R2 开放许可。只在获准的环境使用。Node ≥ 22.6 且需支持 TypeScript 类型擦除，Node 24 默认支持。现有端口、默认世界、存档位置和操作见 [PLAY.md](PLAY.md)；连其它机器前先查项目的运行边界。

```bash
npm install                                   # 只需要一次(玩与构建客户端要用到可选依赖和 vite)
npm run play                                  # 起服务端 + 客户端,终端打印可直接打开的地址
npm run build:client                          # 跨公网玩之前先构建一次
node scripts/play.ts --host 0.0.0.0 --dist    # 让别的机器 / 手机连进来(用构建产物;vite dev 首屏太重,会撞 8 秒看门狗而白屏)
```

## 开发与验证命令

整体验收采用 `node scripts/verify.ts --all` 的默认严格口径；不要加 `--lenient` 规避现有门禁。下面是历史命令索引，不表示当前批准或门禁为绿。类型检查基线、同步文档及回填流程见[原开发说明](docs/R2-STATUS-ARCHIVE.md#readme-原文)。

```bash
# 都在仓库根目录执行(要带 TypeScript 类型擦除的 Node,见下方「依赖」)

node scripts/verify.ts --frozen        # 冻结层不变量
node scripts/verify.ts --docs          # WS 文档的十节结构 + 篇幅 + 与测试集合对账
node scripts/verify.ts --content       # 内容基线锁(指纹 / 引用闭合 / 位域余量)
node scripts/verify.ts --integration   # 跨 WS 集成(双频/各子系统在动/确定性/投影)
node scripts/verify.ts --only WS-06    # 单个工作流测试
node tests/WS-06.test.ts               # 直跑单个套件
node scripts/verify.ts --all           # 全部(2026-11-18 起**默认真跑门禁自检**;2 核服务器上整套约 17 分钟,跑前先停掉 `play`,见 `AGENTS.md` §3 —— 不再需要 --strict-selfcheck)

node server/src/sim/demo.ts 10         # 世界冒烟演示(可传秒数)
node scripts/content-lock.ts --capacity  # 内容容量账本(ID / 位域剩余空间)
node scripts/content-lock.ts --audit     # 引用闭合审计
node scripts/content-lock.ts --update    # 刷新内容基线(有意扩展后,需登记 CR)
node scripts/typecheck.ts              # 类型检查(未装 tsc 时优雅跳过并退出 0)
node scripts/typecheck-baseline-audit.ts           # 类型检查**基线锁**(已被 verify.ts --all 调用)
node scripts/typecheck-baseline-audit.ts --update  # 修掉类型错误后刷新基线
```

```bash
node scripts/sync-docs.ts --check
node scripts/sync-docs.ts --write
node scripts/content-lock.ts
```

## 浏览器兼容性基线

`Chrome 98+ / Edge 98+ / Firefox 94+ / Safari 15.4+(桌面 + iOS 15.4 WebView),构建 target = es2022`

**必须走 Vite 构建**，预览 `dist/client/`，直接打开未构建的 `client/` 会白屏。没有 import maps；低于基线时 `structuredClone` 的降级入口见 [a11y.ts](client/src/ui/a11y.ts)。

```powershell
npm run build:client      # = vite build → dist/client/
npm run preview:client    # 或任何静态服务器指向 dist/client/
```

## 时间口径:帧数即时间(★ 2026-11-25,`docs/DECISIONS.md` D-26)

世界时间 = `frameCount × DT`，不是墙钟。名义 32Hz；旧 20Hz 在当时环境的实测倍率是 **1.2555**，不是生产环境承诺。连接超时和世界冷却不能混算；逐项口径见 `docs/DECISIONS.md` D-26 及 `tests/WS-FND-175-clock-convention.test.ts`。

```bash
node scripts/play.ts       # 启动 5 秒后打印「实测节拍」:tick 间隔 / 实际 fps / 世界钟×墙钟倍率
node scripts/soak.ts --minutes 1 --clients 2   # 汇总行同款一列(倍率 = 标称帧率 ÷ 实测帧率)
```

## 目录结构

`client/`：Three.js 界面与 Vite 入口；`server/`：WebSocket、权威模拟和原生 SQLite；`shared/`：冻结契约；`scripts/`：启动和工程检查；`tests/`：判据。完整目录索引和冻结值见[历史证据索引](docs/R2-STATUS-ARCHIVE.md#readme-原文)。

</details>

<details>
<summary>工程门禁读数：带日期的历史机器快照（非当前项目进度，#1377 未执行）</summary>

## 附录 A:完成定义与门禁读数块(机器生成)

保留 `scripts/sync-docs.ts`、`scripts/verify.ts` 和源码判据读取的原字段与数字。读数有不同历史时点；并非本轮新测、不是当前全绿证明，也不能用来算游戏交付进度。整块的历史来源见[原 README](docs/R2-STATUS-ARCHIVE.md#readme-原文)。

> (冻结不变量 + 14 份文档结构 + 内容基线 + 跨 WS 集成 + 全部测试
>  + **生产可达性** + **同义反复** + **入口执行层** —— 这三道闸**默认拦截**)。

## 附录 A(续):门禁读数块

```text
冻结层不变量    17/17 ✅
WS 文档结构     14/14 ✅(每份 10 节、≥2000 字符)
内容基线锁     一致  ✅(指纹 v2-2d16a2d6 · 引用闭合 · 可用号 3765)
可擦除语法      全仓 ✅(5 个目录:enum / 参数属性 / namespace / 装饰器 / 缺扩展名导入;装饰器例外 0 处 —— 2026-11-14 已把唯一例外改写成 defineTypes)
跨 WS 集成      38/38 ✅(世界真的能跑:双频/各子系统在动/事件投递/AI 可达/伤害闭环/防穿墙/流体解耦/生物游荡/举投可达/交互受击/真实 SQL 驱动/双后端一致/相变产物落地/电路件求值)
测试执行        187/187 ✅  共 3133 个用例
  ├─ WS 编号套件          1014 条 / 14 套件
  └─ 基座(FND-01..132)    2119 条 / 173 套件
未决台账       133 条 ✅(0 未关闭 / **0 阻塞** / 133 已关闭;无过时条目)
生产可达性      558/711 ❌(2027-01-01 #1362 `63295945` 源码静态复核:五原应用根554/711，联合两个明确真实 CLI 静态根共558个；不可达 153 条 = 白名单 43 条 + **未登记 110 条**。未运行门禁、CLI 或测试；CLI 不进入加载探针。新增未登记项**默认就失败**,旧 `--strict-reach` 已是 no-op,`--lenient` 才降级成只告警)
  └─ 欠账构成:等客户端入口 0 / 等编排层接线 1 / 等服务端机制 1 / 等客户端机制 1 / 等裁决 33
     **43 条中 36 条是欠账**(都没有生产入口),另 **7 条非欠账**(其中差集 **2** 条 / gate-only **5** 条)。欠账里原有 3 条有实现、有测试;2026-12-26 补登记的 34 条尚有33条有效，6条无测试或脚本引用。
     其中 **demo 独有 1 个(占可达数 0.2%)** ——
入口执行层      1 个 ✅(**成功路径为空 0 个**)
同义反复候选    71 条 ❌(白名单 0 条 —— 2026-12-11 实测命中 71 条,开工前基线 `d9f872d` 上读数相同,是既有欠账;以下是 2026-11-25 当时的读数:★ **2026-11-25 新增 2 条候选,已当场归零**:`WS-FND-172-anticheat-clock::SPEED_WINDOW_TICKS`(期望侧改字面量 20)/ `WS-FND-174-cross-clock::SLEEP_DURATION_SEC`(期望侧改字面量 60,共两处)—— 常量全部留在 **actual** 侧 ⇒ 命中数 0 / 白名单 0;
信任边界        **取自客户端 0 处** ✅(受管字段 3 个 / 汇点 1 个;已登记 0 处)
```

>     后一类的逐符号台账在 `docs/WIRING-LEDGER.md`(36 行:**8 全未接 / 2 部分接 / 22 已接 / 4 已登记**)。

## 附录 B:底座的三层外壳、套件表与全仓规模

| WS | 主题 | 用例数 |
| :--- | :--- | ---: |
| WS-01 | 地形位压缩与分片 | 50 |
| WS-02 | 32Hz 刚体物理与举投链 | 43 |
| WS-03 | 建造系统 / 房间识别 / 蓝图 | 89 |
| WS-04 | 野生动物 AI 与刷怪 | 57 |
| WS-05 | 世界 Boss 与破防 | 57 |
| WS-06 | 万物奇想炼金炉 | 64 |
| WS-07 | 存档与 32Hz 网络协议 | 215 |
| WS-08 | 魔能电路与自动化物流 | 73 |
| WS-09 | 2.5D 舞台渲染与客户端 UI | 104 |
| WS-10 | 战斗成长与救援 | 102 |
| WS-11 | 合作整蛊与竞技派对 | 85 |
| WS-12 | 客户端联机层最小接线(阶段 3) | 47 |
| WS-13 | 薄 WebSocket 服务端 + 端到端往返(阶段 3) | 20 |
| WS-14 | 料理站接线(生产路径真的做菜) | 8 |

全仓约 **37.2 万行 TypeScript**(五根源码口径 `tests/` + `server/` + `client/` + `scripts/` + `shared/`;含 **480** 份测试套件;测量时点 2026-12-11,轮次索引见 `docs/AUDIT-W34.md`),共 **785 个** `.ts` 文件(测试 480 / 服务端 149 / 客户端 94 / 脚本 40 / 共享 22;另外根目录还有一批 `_*` 临时探针,**不参与门禁**),零禁用语法(`enum` / 构造函数参数属性 / `namespace` / 无扩展名相对导入)。

</details>
