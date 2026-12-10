# CR 草案:合成产物(奇物)外观下行 —— 「兜底后的 256 字符像素矩阵加三色」

> 状态:草案,**补丁不合入**。基线 `ff5d684`(分支 `lane/oddcr`)。补丁预览 `/root/review/.tools/oddcr.patch`,
> 探针与判据源码备份 `/root/review/.tools/oddcr_probe_src/`,逐步读数与原始输出 `/root/review/.tools/oddcr_findings.md`。
> 判据名 `WS-FND-685` / `686` / `687` 只是预览名,**不落树**。
> 标注约定:[读码] 读源码所得;[我跑了] 跑过命令并看到输出;[推断] 由读码或读数推出、未实测;[没验到] 没有读到。

## [CR-ODD-LOOK-1] 2026-12-10 oddcr

### 摘要

- **缺什么**:服务端为每件合成产物(奇物)都算好了 16×16 像素矩阵与三色,但背包帧、热键栏、地面立牌一个字节的外观都没收到,玩家只看到「奇」字兜底圆块(逐跳表见「原因」)[读码]。
- **口径**:用户已选「兜底后的 256 字符像素矩阵加三色」下行。这要新增线上形、新增 `shared/` 下的叶子文件(冻结层),所以本草案只写 CR 与补丁预览,补丁不合入,冻结层文件不改。
- **预览做法**:新增增量帧 `{t:'oddlooks', looks:{"<奇物id>":{g:"<256 字符>",c:[主色,副色,描边]}}}`。按连接记已发集合,同一连接同一件只发一次,先于含该奇物的背包帧发出,一帧至多 64 件;背包帧体不变,不带 looks 键。客户端严格解码,按服务端同一调色盘本地出图;没收到、不合形、或可见墨点少于 12 个 ⇒ 画兜底圆珠。
- **体积**(降级器产出样本,id 随机、种子 7,JSON 字节)[我跑了]:背包带 K=1 / 4 / 8 / 20 件奇物时,背包帧仍是现状大小 115 / 256 / 452 / 1071 字节;外观定义帧每条连接一次性多发 338 / 1277 / 2530 / 6285 字节。紧凑打包写法约一半(168 / 597 / 1170 / 2885),但它同样是下行像素,不是方案 (c)。线上真实的 K 分布没有读数 [没验到]。
- **验证**(补丁副本相对基线拷贝)[我跑了]:判据预览 `WS-FND-685` 14/14(基线 1/12)、`WS-FND-686` 5/5(基线 1/5)、`WS-FND-687` 4/4(基线 1/4,其中一条是基线本就该绿的对照项);`tsc` 错误清单 257 条,与基线清单逐行相同;牵动 61 套对账,补丁副本侧只剩 `WS-FND-58` 一套红,且在基线拷贝上是同一条 FND58-9。改坏验证的轮次与存活项见「判据、红行与变异」。
- **要裁决的**:见「需要裁决」。其中最大的一条是:本口径下行的是服务端 `buildIcon` 的产物,与图集里既有物品的画法不是一回事,「配套一致」只能在像素约定层面对齐,不是逐像素同款。

### 文件与符号

补丁预览 `/root/review/.tools/oddcr.patch`(623 行,sha256 前 16 位 `7aba1eae72107322`;口径 `diff -ruN` 排除 `node_modules`、`.git`、`WS-FND-68*`,所以补丁正文里没有预览判据套件)。逐文件增删行数由补丁现算 [我跑了]:

| 文件 | 增 / 删 | 层 | 内容 |
|---|---|---|---|
| `shared/types/odd_look.ts`(新) | +128 / -0 | `shared/`(冻结层,走 CR) | `OddLook` 线上形、`ODD_LOOK_SIZE` / `ODD_LOOK_CELLS`、`ODD_LOOKS_FRAME_MAX`、`planOddLooksFrame`(服务端:这一次该补发哪些)、`parseOddLooksFrame`(客户端:严格解一帧) |
| `server/src/alchemy/odd_look.ts`(新) | +89 / -0 | 服务端 | `effectiveLookOf`(兜底后外观)、`effectiveLookOfSchemaJson`、`oddLooksOf`(按奇物 id 批量取行,整批只列一次键,某一行读抛只丢那一件) |
| `client/src/stage/odd_look_render.ts`(新) | +75 / -0 | 客户端 | `oddIconPixels`(按服务端同一调色盘出 RGBA,墨点不足画兜底圆珠)、`oddIconScaledPx`(整数倍放大) |
| `server/src/alchemy/forge_jobs.ts` | +15 / -0 | 服务端 | 路线端口新增可选 `itemLooksOf`;依赖里新增可选 `looksOf`,由装配方注入,不在本文件 import `odd_look.ts`(避免 import 环) |
| `server/src/sim/world_sim.ts` | +2 / -0 | 服务端 | 一行 import、一行传参,把 `oddLooksOf` 注入路线端口 |
| `server/src/net/room.ts` | +16 / -0 | 服务端 | `oddLooksFor(userId, itemIds)`:端口没有取外观口 ⇒ 空表 |
| `server/src/net/ws_server.ts` | +20 / -1 | 传输层 | 连接状态新增 `oddLooksSent`;`pushInventory` 里先发 `t:'oddlooks'` 增量帧再发背包帧;发送成功才记已发;取外观抛错只记日志,背包帧照发 |
| `client/src/net/session.ts` | +14 / -1 | 客户端 | 新帧类型、`DownlinkText` 联合成员、`onOddLooks` 事件口、分发分支(坏帧忽略,不当未知报文) |
| `client/src/main.ts` | +10 / -0 | 客户端 | `oddLooks` Map(至多留最近 512 件,不落盘),`onOddLooks` 写它,`gameHud.update` 入参带它 |
| `client/src/ui/game_hud.ts` | +35 / -1 | 客户端 | `HudView.oddLooks`、`paintOddIcon`、热键栏格子在没有图集图标时先试外观再退到兜底 |

两条落点是被旧套件逼出来的 [我跑了]:`DownlinkText` 的新成员不能追加在末尾(`WS-FND-398` 钉着以 `ClockFrame | NpcStoryFrame;` 结尾),`gameHud.update` 的新入参不能夹在 `heldItemId: lastItemId,` 与 `placeMode:` 之间(`WS-FND-485` 钉着相邻),判据都没动,只改了落点。

### 原因

玩家在热键栏里看到的所有奇物是同一块米黄底加一个「奇」字,尽管服务端为每件奇物都生成过完整外观(剪影、三色、16×16 像素矩阵)。
外观在服务端落库,但从入库到热键栏的七跳里,**没有任何一跳把它带到玩家侧**。下表是逐跳读数 [读码]。

| 跳 | 位置 | 携带字段 | 玩家所见 |
|---|---|---|---|
| 1 合成返回 | `server/src/alchemy/index.ts:76-100`(`ForgeSuccess`)、`:404`(`buildIcon(...)`)、`:430-443` | `schema`(含 `visual_style`:剪影、三色、`pixel_icon_16x16`、可选 `icon_size`)、`row`、`icon: IconBuildResult`、`instance` | 无,服务端内存返回值 |
| 2 入库 | `index.ts:350-357` 写 `buildRecipeRow({... schema: gen.schema})`;`shared/types/alchemy.ts:182-190`(`llm_schema_json` 是整份 schema 的 JSON) | 入库的是 `gen.schema` 原样(**兜底前**的矩阵与三色),不是 `buildIcon` 的产物 | 无 |
| 3 成功回执 | `server/src/net/actions/use_alchemy_furnace.ts:782-804`(`settleCollected`)、`:765-769`(已知路线) | `jobId, ok, route, itemId, itemName, firstDiscovery, message`;已知路线只有 `itemId, itemName, count, craftCount` | 提示文字「炼成了「名字」」 |
| 4 背包读口 | `server/src/net/room.ts:5219-5255`(`inventoryOf`) | `items`(id→件数)、`capacity`、`names`(只补发 id ≥ 10_000_000 的奇物名,走端口 `itemNamesOf`) | 无 |
| 5 背包下行 | `server/src/net/ws_server.ts:1608-1624`(`pushInventory`) | `sendJson(c, { t:'inventory', items, capacity, ...names })`,整份 JSON 当指纹 `c.inventorySig`,变了才发 | 无 |
| 6 客户端类型 | `client/src/net/session.ts:236-242`(`InventoryFrame`) | `items`、`capacity`、可选 `names` | 无 |
| 7 热键栏 | `client/src/ui/game_hud.ts:182-192`(`iconFallback`)、`:355-361`(调用处) | 图集里没有该 id 时,`itemId >= ODDITY_ID_MIN` 画「奇」字,底色 `#f6d9a8`、字色 `#3e2723` | **所有奇物同一块米黄底加「奇」字**;区分只靠 `hotbarBadgeOf` 的尾号角标(`:160-176`,仅同名时才有)与 title |

#### 由读数直接得到的五条结论

1. **服务端有外观,玩家侧没有**:跳 3 到跳 6 四处一个字节的外观都没带 [读码]。
2. **库里存的是兜底前的矩阵**(跳 2)。`buildIcon` 的兜底只发生在 `forge()` 的返回值里,不落库。所以要下行「兜底后的 256 字符」,服务端必须在**下行时重新算一遍**兜底,不能直接读库里的原文 [读码]。
3. **取数通道有先例**:奇物名走 `inventoryOf` → 炼金端口的可选批量口 `itemNamesOf` → `forge_jobs.ts:308-326` → `oddity.ts` 按 id 反查配方行。外观可以走同一条通道,不必让 `net/` 新 import `alchemy/**`(`room.ts:5223-5224` 的注释明说为避免多一条 net → alchemy 依赖边)[读码]。
4. **背包帧的指纹会被放大**(跳 5):`sig = JSON.stringify(inv)`。外观若内联进背包帧,指纹随之变长,且每次背包变化都整份重发 [读码];这是方案 (a) 与 (b) 的代价差异点,见「候选方案比较」。
5. **`icon_size` 可非 16×16**(`shared/types/alchemy.ts:82-106` 允许 32×16),但 `buildIcon` 对这类行一律落回规范美术,见下节 [读码]。

#### `buildIcon` 的性质(下行侧「重新算兜底」成立的前提)[读码,`pixel_icon.ts` 1~518 行]

1. **确定性纯函数**(`:486-498`):只依赖 `matrix`、`silhouette`、`style` 的三色字段;第四参 `keySource` 只拼进 `payload.textureKey`(`:465`),不影响像素。没有时间、随机、IO。同一行永远得到同一张图。
2. **兜底只有一行**(`:492-493`):`check = validatePixelMatrix(matrix); art = check.ok && matrix ? matrix : SILHOUETTE_ART[silhouette]`。校验要求恰好 16 行、每行恰好 16 个字符、字符在 `01234`、墨点不少于 `MIN_INK_PIXELS = 12`(`:303-342`)。
3. **`icon_size` 非 16×16 的行一律落回规范美术**:`validatePixelMatrix` 写死 `ICON_SIZE = 16`(`:313`、`:324`),32×16 矩阵报 `ROW_WIDTH` 失败。所以 `buildIcon` 的输出恒为 16×16,「256 字符」口径对任何库行都成立 [推断:由 `:313,:324` 得出;下行取外观函数的探针里按此口径跑过,见「判据」]。
4. **`IconBuildResult` 里没有「兜底后的字符矩阵」**(`:474-480` 只有 `check`、`raster`、`payload`、`silhouette`)。要下行 256 字符,必须另取 `check.ok ? matrix : canonicalArt(silhouette)`(`canonicalArt` 在 `:501-503`,已导出)。**不能从 RGBA 反推字符**:`matrixFromRgba`(`:395-408`)按颜色反查,三色相同或高光与副色撞色时有歧义。
5. **三色要取归一化后的值**:`paletteFrom`(`:260-263`)对坏颜色走 `normalizeHexColor(..., DEFAULT_*)`;下行的三色应取归一化结果,否则客户端会重新遇到「坏颜色画品红」(`entity_sprites.ts:92-96`)。
6. **调色盘 5 个字符**(`PALETTE_KEYS = 01234`,`:35`;`paletteFrom` `:265-274`):`0` = 主色 rgb、alpha 0;`1` = 主色;`2` = 副色;`3` = 描边;`4` = 副色向白色插值 0.35(`HIGHLIGHT_WHITE_LERP`,`:257`)。

#### 客户端那套「未接线的像素管线」与服务端口径不同 [读码,`client/src/stage/entity_sprites.ts:92-188`]

- 只认 `1/2/3`,其余字符(**含合法的 `4`**)一律 alpha 0(`:106-111`);
- `hexToRgba` 坏颜色回品红(`:92-96`);
- `normalizeIconRows` 补 `0`(`:180-188`);`pixelIconToRgba` 对全 0 矩阵出全透明(`:136-152`)。

这三条就是 iconaudit 说的三处缺陷,逐条核对属实。所以「客户端复用现成管线出图」(方案 (c) 的字面做法)**不能直接成立**:见「候选方案比较」里 (c) 的读数。

### 影响面

**文件与层级**

- 补丁改 10 个文件(逐文件增删行数见「文件与符号」)。其中 `shared/types/odd_look.ts` 是**冻结层里的新文件**,按项目规则必须走 CR。`shared/net/**` 一个字节没碰,`PROTOCOL_VERSION`(`shared/net/delta.ts:84`,值 3)也没动 [我跑了:补丁文件清单里 shared 下只有 `shared/types/odd_look.ts`]。
- 任务书预设「会动 shared/net」,补丁预览实际把编解码放在 `shared/types`(叶子目录,client 与 server 各 import 一份),新增帧 `t:'oddlooks'` 的判别式与解码也在这个文件里,没有进 `delta.ts` [读码]。放哪一层是需要裁决的问题,见「需要裁决」第 2 条。
- 模块边界:`WS-FND-244` 在补丁副本上 9/9 [我跑了]。`forge_jobs.ts` 没有反向 import `odd_look.ts`(后者已经 import 了前者取 `FORGED_ITEM_ID_BASE`,反向 import 会成环),取外观的函数由 `world_sim.ts` 构造路线端口时注入;`world_sim.ts` 多一行 import 与一行传参,方向 sim → alchemy,与它已有的 `../alchemy/gate.ts`、`../alchemy/degrade.ts` 两行 import 同向 [读码]。
- `docs/MODULES.md:56` 的 `shared/types/` 一行(「7 / 1517」一列,我读作文件数 / 行数,没核对列头)会因多一个 128 行的文件而变 [推断]。

**服务端到热键栏的链路(补丁之后)**

- 取外观:路线端口新增可选的 `itemLooksOf`,没有注入取行函数或没有配方库时恒返回空表,与修前逐位相同 [读码]。
- 下行:`room.ts` 新增 `oddLooksFor(userId, itemIds)`,非成员给空表;`ws_server.ts` 在 `pushInventory` 内、背包帧**之前**补发 `t:'oddlooks'` 增量帧,已发集合 `oddLooksSent` 随连接对象创建时初始化,所以断线重连是新连接、会整批重发 [读码]。发送失败(`sendJson` 返回 false)不记已发;没认出的 id 不记已发,下次背包变化再试 [读码]。
- 触发点:`pushInventory` 有三个调用点(握手、动作回执后、周期推送),外观帧只在背包指纹变了才走到 [读码]。
- 客户端:`session.ts` 严格解码,坏帧整帧忽略、不抛;`main.ts` 存外观 Map(至多留最近 512 件,不落盘);`game_hud.ts` 热键栏有外观就画 16×16 像素图,没有就退回原来的「奇」字圆块 [读码]。

**补丁没有覆盖的**

- 地面立牌:`ground_items.ts` 对 `oddLooks` 与 `looks` 各 0 处引用,仍走 `GROUND_FALLBACK_ITEM_ID` 兜底 [我跑了 grep]。补丁没碰它,所以掉在地上的奇物**仍是兜底图**。
- 背包面板(`alchemy_panel.ts`)没改,只有热键栏换了图 [读码:补丁文件清单]。
- **生产上现在没有奇物可看**:`WorldSim.forgeAlchemy` 在 `server/`、`client/`、`shared/` 下只有 `use_alchemy_furnace.ts:9` 的一处注释提到它,生产调用点为 0 [我跑了 grep]。炉子接上之前,这个补丁在真实世界里没有可见效果,只有判据与预览能证明它对。

**回归面**

- `tsc --noEmit`:补丁副本 257 条,与基线清单逐行相同,diff 0 行,没有一条提到新文件 [我跑了]。中途出现过两次偏差(`game_hud.ts` 的 TS2769、随后两条 TS2322),都出在新文件 `odd_look_render.ts` 里 `rgba` 的类型,把 `Uint8ClampedArray` 收窄成 `Uint8ClampedArray<ArrayBuffer>` 后回到基线。
- 牵动面:引用 `game_hud` 或读取 `main.ts` 源码做判据的套件并集共 61 个,在基线拷贝与补丁副本上各跑一遍 [我跑了]。补丁副本侧只有 `WS-FND-58` 一套红,基线拷贝上是同一条(`FND58-9`「`?server=off` 必须映射成 null」)。另有 `WS-FND-398`、`WS-FND-485` 两套曾被补丁弄红,原因见「文件与符号」末尾的两条落点,改落点后转绿,判据没动。
- `WS-FND-65`(基线已知红):补丁前后输出逐字相同,都是以「协议版本不匹配:78」的崩溃退出,所以不是本补丁引入的 [我跑了]。红的具体原因我没有往下查 [没验到]。

### 候选方案比较

任务书要求至少三种载荷方案、每种带实测字节。样本是降级器输出 80 件、few-shot 3 件、既有规范美术 9 件,共 92 件;三组里最小值、中位数、最大值相同,没有离散度 [我跑了]。

| | (a) 回执与背包条目内联 | (b) 一次性「定义帧」,按奇物 id 去重,客户端缓存 | (c) 只下行剪影加三色,客户端本地出图 |
|---|---|---|---|
| 报文改动 | 背包帧每个奇物条目多带外观 | 新增 `t:'oddlooks'` 帧,背包帧不变 | 新增只含剪影名与三色的小字段 |
| 单件字节 | 行数组 347;整串 300(带 id 键约 322);紧凑打包 136 | 同左,但每连接每件只发一次 | 没单独实测,量级只有十几到几十字节 [推断] |
| 背包重发 | 背包指纹一变就整包重发,K 越大越贵 [读码] | 不随背包变化重发 | 同 (b) 或 (a) 皆可 |
| 重连 | 天然带上 | 新连接重发(补丁已实现) | 同左 |
| 旧客户端 | 多出的键被忽略,`FND685-6` 对真 `main.ts` 的 `onInventory` 体求值通过 | 未知 `t` 只走 `onDrop`、不改 `droppedFrames`、不抛 | 同上两类之一 |
| 与现有出图管线 | 下行的是服务端 `buildIcon` 的产物,客户端按像素约定出图 | 同左 | **不能直接复用现成管线**(见「原因」末尾三处缺陷),只能客户端另写一份并保持同源 |

背包帧增量(K 件奇物,另含 2 件内容表物品;基线帧 = `{t:'inventory', items, capacity:40, names}` 的现状大小;「增量」= 加一个以奇物 id 为键的 `looks` 表之后多出的字节,单位字节;id 随机、种子 7、名字用降级器给的名)[我跑了]:

| K | 基线帧 | (a) 行数组 | (a) 整串 | (a) 紧凑 | (b) 定义帧 整串 | (b) 定义帧 紧凑 |
|---|---|---|---|---|---|---|
| 1 | 115 | +369 | +322 | +152 | 338 | 168 |
| 4 | 256 | +1449 | +1261 | +581 | 1277 | 597 |
| 8 | 452 | +2890 | +2514 | +1154 | 2530 | 1170 |
| 20 | 1071 | +7209 | +6269 | +2869 | 6285 | 2885 |

读法:

- (a) 的代价每次背包变化都付,K=20 时背包帧从 1.07 KB 涨到约 7.3 KB(行数组写法),约 6.8 倍;(b) 的代价每个连接每件只付一次,同一个 K=20 是 6285 字节一次性 [我跑了]。
- 紧凑打包(5 进制三格一字节,86 字节矩阵加 9 字节三色,共 95 字节,base64 后 128 字符,外包 `{"k":…}`)比整串省约 55%。92 件样本往返逐位一致,但这**只是 92 个真实样本**,不是判据要求的随机加边界往返 [我跑了]。补丁预览**没有**用紧凑打包,用的是整串写法 `{g: 256 字符, c: [主色, 副色, 描边]}` [读码]。
- 一帧至多 64 件(`ODD_LOOKS_FRAME_MAX`,变异 M40「64 改 65」被 `FND685-8` 抓住 [我跑了])。按整串写法每件约 322 字节,满帧约 20.6 KB [推断:64 × 322,没有实测满帧]。
- gzip 只当参考:`server/src/net/*.ts` 里 `perMessageDeflate` 的 grep 命中 0 行,没看到服务端开压缩;`ws` 库默认是否开启我没核,不把 gzip 数当线上数 [没验到]。
- 线上真实的 K 分布没有读数。热键栏最多展示 8 格(`game_hud.ts:347` 的 `HOTBAR_SLOTS` 循环),但背包帧带的是整包,K=20 是我取的上限样本 [没验到]。

方案 (c) 的可行性读数 [我跑了]:92 件样本里,兜底后的矩阵恰等于该剪影的规范美术的有 91 件(降级 80/80、few-shot 2/3、规范 9/9)。客户端与服务端光栅在「可见」口径下平均相差约 80 个像素(约 256 格的 31%);差异里「图案不同」与「高光 4 被客户端画成透明」两个原因没有拆开 [没验到]。真实 LLM 自己画的矩阵不在样本里,(c) 会丢掉多少也没验到。第一次跑的「字节级差异」虚高(服务端 `'0'` 的 RGB 取主色、alpha 为 0,客户端 `'0'` 是 0,0,0,0,字节不同、屏幕上看不出),所以口径拆成字节级 / 可见 / 仅轮廓三种,以可见口径为准。

### 建议改法

按「服务端取外观 → 运输层增量帧 → 客户端存储与出图」三段落地。补丁预览 `/root/review/.tools/oddcr.patch`(623 行,sha256 前 16 位 `7aba1eae72107322`)对干净基线 `patch -p1` 展开通过 [我跑了]。`WS-FND-685` / `686` / `687` 只是预览名,不落树,正式号段由协调者分配。

| 文件 | 增 / 删 | 做什么 |
|---|---|---|
| `client/src/main.ts` | +10 / -0 | `oddLooks` Map(至多留最近 512 件,不落盘);`onOddLooks` 写它;`gameHud.update` 入参带它 |
| `client/src/net/session.ts` | +14 / -1 | 新帧类型与 `onOddLooks` 事件;严格解帧,坏帧忽略(不当未知报文、不抛);`DownlinkText` 新成员放中间 |
| `client/src/stage/odd_look_render.ts` | +75 / -0 | 新文件:纯函数 `oddIconPixels`(出图,与服务端 `buildIcon` 逐字节相同)与 `oddIconScaledPx`(整数倍最近邻放大) |
| `client/src/ui/game_hud.ts` | +35 / -1 | `paintOddIcon`:热键栏奇物格用外观出图,没收到 / 不合形画兜底圆珠;视图类型多可选 `oddLooks` |
| `server/src/alchemy/forge_jobs.ts` | +15 / -0 | 路线端口加可选 `itemLooksOf`;取外观函数经 `ForgeRouteDeps.looksOf` 注入,本文件不 import `odd_look.ts` |
| `server/src/alchemy/odd_look.ts` | +89 / -0 | 新文件:从配方行的 schema JSON 取兜底后的矩阵与三色(`effectiveLookOf` / `effectiveLookOfSchemaJson`),整批取行 `oddLooksOf` |
| `server/src/net/room.ts` | +16 / -0 | `oddLooksFor(userId, itemIds)`:非成员给空表;端口没有取外观口给空表 |
| `server/src/net/ws_server.ts` | +20 / -1 | 连接对象多 `oddLooksSent`;`pushInventory` 里背包变了先补发 `t:'oddlooks'` 再发背包帧;发送成功才记已发;取外观抛错只记日志、背包帧照发 |
| `server/src/sim/world_sim.ts` | +2 / -0 | 多一行 import、一行传参,把 `oddLooksOf` 注入路线端口(本文件原本就 import `../alchemy/degrade.ts`) |
| `shared/types/odd_look.ts` | +128 / -0 | 新文件(冻结层,要走 CR):`OddLook` 形状、常量、`planOddLooksFrame`(服务端规划一帧)、`parseOddLooksFrame`(客户端严格解帧) |

线上约定(下面每一条都有判据钉着,改动要连判据一起裁):

1. **新帧 `t:'oddlooks'`,不改协议版本**。`PROTOCOL_VERSION` 仍是 3(`shared/net/delta.ts:84`),`shared/net` 一个字节没动 [读码]。旧客户端遇到未知 `t` 只调 `onDrop` 留一条痕迹、不改丢帧计数、不抛(oddcr 工作记录第 11 节)[读码]。
2. **帧体**:`{t:'oddlooks', looks:{"<奇物 id 十进制串>": {g, c:[主色, 副色, 描边]}}}`。`g` 是 256 个调色盘字符(行主序 16×16),颜色是小写 `#rrggbb`;键 1 到 10 位、不含 0 与前导零;长度、字符、颜色、形状不对一律拒收,不猜(FND685-2、FND685-9)[我跑了]。
3. **投递**:外观帧先于含该奇物的背包帧;同一连接同一件只发一次;断线重连是新连接 ⇒ 全部重发;一帧至多 64 件,超出的留给下一次;配方库认不出的 id 不进帧、也不记已发(FND685-8、FND686-1~3)[我跑了]。
4. **背包帧体不变**:不带 `looks` 键(FND686-1、FND687-3 钉着)。旧客户端读背包帧的代码路径与修前逐位相同。
5. **取外观失败不连累背包**:房间没有 `oddLooksFor` 或它抛错 ⇒ 只记日志,背包帧照发(FND686-4,靠断言型变异 M78 证明有牙)。
6. **客户端存储**:Map 至多留最近 512 件,不落盘,重连由服务端重发(FND685-13)。
7. **出图**:整数倍最近邻放大,格宽小于 16 或非有限数按 16;墨点(alpha>0 的像素)少于 12 个、没收到、不合形 ⇒ 兜底圆珠(`usedFallback`)(FND685-3、-5、-6、-11)。

建议合入顺序 [推断]:先批 CR(冻结层新文件) → `shared/types/odd_look.ts` 加 685 → 服务端四处(`odd_look.ts`、`forge_jobs.ts`、`world_sim.ts`、`room.ts`) → `ws_server.ts` 加 686 → 客户端四处加 687 → 文档。每一步单独提交、单独跑牵动套件。

### 判据、红行与变异

#### 三套预览判据(共 23 条)

| 编号 | 判据 |
|---|---|
| FND685-1 | 往返:随机 500 + 边界 ⇒ 服务端取外观 → JSON → 客户端严格解码,逐位一致 |
| FND685-2 | 严格解码:长度 / 字符 / 颜色 / 形状不对一律 null,不猜 |
| FND685-3 | 同源:客户端出图与服务端 buildIcon 逐字节相同(随机 500 + 真实样本 92) |
| FND685-4 | 脏入参:剪影非法 / visual_style 缺失 / 32×16 矩阵 / schema JSON 坏 ⇒ 不抛,仍给可画的外观 |
| FND685-5 | 可见:任何输入画出来的墨点 ≥ 下限;临界 12 / 11 各一条;画兜底圆珠要自报 |
| FND685-6 | 互锁:线上形常量与服务端同名常量同值;兜底圆珠自己合形且用项目默认三色 |
| FND685-7 | 体积:单件 ≤ 300 字节;满帧 64 件 ≤ 21000 字节 |
| FND685-8 | 增量帧:已发不重发、id 去重升序、一帧 ≤ 64、没认出的不记已发、没要发的不问配方库 |
| FND685-9 | 解帧:帧形不对整帧作废;条目不合形只丢那一条;键不是正整数十进制串的丢 |
| FND685-10 | 旧客户端:背包帧多出 looks 键(含坏值)⇒ 真 main.ts 的 onInventory 照常解析、不抛(基线本就应绿:这是「不崩」的对照) |
| FND685-11 | 放大:整数倍最近邻,向下取整;小于 16 / 非有限数 ⇒ 16;结果恒为 16 的倍数且不超过格宽(格宽 ≥ 16 时) |
| FND685-12 | 取行口 oddLooksOf:只认奇物段里配方库有的 id;整批只列一次键、每个 id 只取一次行;脏 JSON 仍给外观;某行读抛只丢那一件;库不带 recipeKeys 或列键抛 ⇒ 空 |
| FND685-13 | main 外观存储:onOddLooks 同 id 覆盖并挪到最新、总数封顶 512、先丢最旧的 |
| FND685-14 | 路线端口取外观口:没注入取行函数 / 没有配方库 ⇒ 恒空表且不抛;注入了 ⇒ 原样取注入函数的结果 |
| FND686-1 | 真连接:奇物入包 ⇒ 外观帧先于含它的背包帧、只发一次、帧体 = 服务端取法;背包帧不带 looks 键 |
| FND686-2 | 真连接:配方库没有这一行 ⇒ 不进帧、不记已发;行入库后下一次背包变化补发 |
| FND686-3 | 真连接:断线重连是新连接 ⇒ 外观重发(先于背包帧) |
| FND686-4 | 降级路径:房间没有 oddLooksFor / 它抛错 ⇒ 背包帧照发、没有外观帧 |
| FND686-5 | 房间层直测 oddLooksFor:成员取到服务端取法的外观;非成员 ⇒ 空表;端口缺取外观口 / 宿主没有端口 ⇒ 空表且不抛 |
| FND687-1 | oddlooks 好帧 ⇒ 解码后分发给 onOddLooks(键为数字 id),不当作未知报文 |
| FND687-2 | oddlooks 坏帧 ⇒ 忽略:不分发、不报未知、不抛;之后的好帧仍送达 |
| FND687-3 | 外观帧先、背包帧后 ⇒ 回调顺序保持;背包帧体不带 looks 键 |
| FND687-4 | 对照:没有外观帧时背包帧照常送达(基线与补丁都应绿) |

#### 基线拷贝上的红 / 补丁副本上的绿 [我跑了]

基线拷贝 = 对 `ff5d684` 做 `git archive` 解出的树,只拷入三套判据;补丁副本 = 同一棵树再打补丁。

| 套件 | 基线拷贝 | 补丁副本 |
|---|---|---|
| `WS-FND-685-odd-look-wire` | 1/14(红 13 条) | 14/14(红 0 条) |
| `WS-FND-686-odd-look-ws` | 1/5(红 4 条) | 5/5(红 0 条) |
| `WS-FND-687-odd-look-client` | 1/4(红 3 条) | 4/4(红 0 条) |

基线拷贝上的红行原文(每行截到 170 字符):

```
✗ [WS-FND-685] FND685-1 往返:随机 500 + 边界 ⇒ 服务端取外观 → JSON → 客户端严格解码,逐位一致 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/s
✗ [WS-FND-685] FND685-2 严格解码:长度 / 字符 / 颜色 / 形状不对一律 null,不猜 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/shared/types
✗ [WS-FND-685] FND685-3 同源:客户端出图与服务端 buildIcon 逐字节相同(随机 500 + 真实样本 92) — 缺模块 ../server/src/alchemy/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddc
✗ [WS-FND-685] FND685-4 脏入参:剪影非法 / visual_style 缺失 / 32×16 矩阵 / schema JSON 坏 ⇒ 不抛,仍给可画的外观 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find mod
✗ [WS-FND-685] FND685-5 可见:任何输入画出来的墨点 ≥ 下限;临界 12 / 11 各一条;画兜底圆珠要自报 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/shar
✗ [WS-FND-685] FND685-6 互锁:线上形常量与服务端同名常量同值;兜底圆珠自己合形且用项目默认三色 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/shared/type
✗ [WS-FND-685] FND685-7 体积:单件 ≤ 300 字节;满帧 64 件 ≤ 21000 字节 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/shared/types/
✗ [WS-FND-685] FND685-8 增量帧:已发不重发、id 去重升序、一帧 ≤ 64、没认出的不记已发、没要发的不问配方库 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/sh
✗ [WS-FND-685] FND685-9 解帧:帧形不对整帧作废;条目不合形只丢那一条;键不是正整数十进制串的丢 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/oddcr_red/shared/type
✗ [WS-FND-685] FND685-11 放大:整数倍最近邻,向下取整;小于 16 / 非有限数 ⇒ 16;结果恒为 16 的倍数且不超过格宽(格宽 ≥ 16 时) — 缺模块 ../client/src/stage/odd_look_render.ts(Error [ERR_MODULE_NOT_FOUND]: Cannot f
✗ [WS-FND-685] FND685-12 取行口 oddLooksOf:只认奇物段里配方库有的 id;整批只列一次键、每个 id 只取一次行;脏 JSON 仍给外观;某行读抛只丢那一件;库不带 recipeKeys 或列键抛 ⇒ 空 — 缺模块 ../shared/types/odd_look.ts(Error [ERR_MODU
✗ [WS-FND-685] FND685-13 main 外观存储:onOddLooks 同 id 覆盖并挪到最新、总数封顶 512、先丢最旧的 — 真 main.ts 里恰好 1 处 onOddLooks 声明 期望 1 / 实际 0
✗ [WS-FND-685] FND685-14 路线端口取外观口:没注入取行函数 / 没有配方库 ⇒ 恒空表且不抛;注入了 ⇒ 原样取注入函数的结果 — mk(...).itemLooksOf is not a function

✗ [WS-FND-686] FND686-1 真连接:奇物入包 ⇒ 外观帧先于含它的背包帧、只发一次、帧体 = 服务端取法;背包帧不带 looks 键 — 外观帧(-1)必须先于含奇物的背包帧(1)
✗ [WS-FND-686] FND686-2 真连接:配方库没有这一行 ⇒ 不进帧、不记已发;行入库后下一次背包变化补发 — 行入库后下一次背包变化补发(之前没记已发)
✗ [WS-FND-686] FND686-3 真连接:断线重连是新连接 ⇒ 外观重发(先于背包帧) — 首连收到外观帧
✗ [WS-FND-686] FND686-5 房间层直测 oddLooksFor:成员取到服务端取法的外观;非成员 ⇒ 空表;端口缺取外观口 / 宿主没有端口 ⇒ 空表且不抛 — Cannot find module '/tmp/oddcr_red/server/src/alchemy/odd_look.ts' imported fro

✗ [WS-FND-687] FND687-1 oddlooks 好帧 ⇒ 解码后分发给 onOddLooks(键为数字 id),不当作未知报文 — 分发一次 期望 1 / 实际 0
✗ [WS-FND-687] FND687-2 oddlooks 坏帧 ⇒ 忽略:不分发、不报未知、不抛;之后的好帧仍送达 — 坏帧不是「未知报文」 [0] 仅存在于实际值("收到未知文本报文 t=oddlooks")
✗ [WS-FND-687] FND687-3 外观帧先、背包帧后 ⇒ 回调顺序保持;背包帧体不带 looks 键 — 先外观后背包 [0]:期望 "looks" / 实际 "inv"
```

基线上本来就绿的判据:FND685-10、FND686-4、FND687-4。它们不是「红 → 绿」的证据,有没有牙看下面变异表里每条判据被几条变异抓住。

#### 其余对账 [我跑了]

- **tsc**:补丁副本 257 条,与基线清单逐行相同(diff 0 行)。第一次对账多出 `game_hud.ts` 的 TS2769(`ImageData` 不收 `Uint8ClampedArray<ArrayBufferLike>`)和随后两条 TS2322,把 `odd_look_render.ts` 里 `rgba` 的类型收窄成 `Uint8ClampedArray<ArrayBuffer>` 后消失。
- **牵动 61 套**(引用 `game_hud` 或读 `main.ts` 源码文本的套件并集,含 685 自己)逐套在基线拷贝与补丁副本各跑一遍:补丁副本侧只有 `WS-FND-58` 红,是 `FND58-9`(`?server=off` 必须映射成 null),基线拷贝上是同一条红。第一次对账补丁副本多出 `WS-FND-398`、`WS-FND-485` 两套新红,是我的 hunk 落点造成的:398 钉着 `DownlinkText` 以 `ClockFrame | NpcStoryFrame;` 结尾,485 钉着 `heldItemId: lastItemId,` 与 `placeMode:` 相邻。我改了落点,判据一条没动,重跑后两套都绿。
- **模块边界与背包下行**:`WS-FND-244` 9/9、`WS-FND-262` 22/22,补丁副本上通过;补丁没有新增跨目录依赖方向。
- **`WS-FND-65`**:基线拷贝与补丁副本上以同一个崩溃退出(`协议版本不匹配:78`),逐字相同;补丁没碰 `shared/net`,它不是本补丁引入的,红的原因我没追 [没验到]。

#### 改坏验证(变异)

口径:脚本 `/root/review/.tools/oddcr_mutate.py` 在独立副本里逐条注入变异,每条都跑三套判据(685 / 686 / 687)。锚点必须在目标文件里恰好命中 1 次,否则不写盘、记「锚点未命中」;跑完按字节还原并核 sha256,结果行里的「还原字节一致」就是这一项。脚本把「有判据红 / 进程非零退出 / 没打出汇总行」都算被抓。

整体重跑(最终版判据:685 十四条、686 五条、687 四条;2026-12-10 11:00 开始,11:07 结束)[我跑了]:

- 对照 M00(不注入)全绿:14/14 + 5/5 + 4/4。
- 83 条变异:被抓 80,存活 3,锚点未命中 0,还原字节一致 83 / 83。

| 组(结果行里冒号前的名字) | 被抓 / 总数 | 改的是 |
|---|---|---|
| 线上形 | 10 / 10 | `shared/types/odd_look.ts` 的编码与严格解码 |
| 增量帧 | 11 / 11 | 同上,`planOddLooksFrame` |
| 解帧 | 6 / 6 | 同上,`parseOddLooksFrame` |
| 常量 | 4 / 4 | 同上,墨点下限、插值、一帧上限、调色盘 |
| 兜底圆珠 | 3 / 3 | 同上 |
| 服务端 | 9 / 10 | `server/src/alchemy/odd_look.ts` 的取外观 |
| 取行口 | 7 / 7 | 同上,`oddLooksOf` |
| 客户端 | 14 / 15 | `client/src/stage/odd_look_render.ts` 的出图与放大 |
| ws | 7 / 8 | `server/src/net/ws_server.ts` 的推送段 |
| room | 3 / 3 | `server/src/net/room.ts` 的 `oddLooksFor` |
| 路线端口 | 2 / 2 | `server/src/alchemy/forge_jobs.ts` 的 `itemLooksOf` |
| 会话 | 2 / 2 | `client/src/net/session.ts` 的分发 |
| main | 1 / 1 | `client/src/main.ts` 的外观存储封顶 |
| 旧客户端 | 1 / 1 | 旧 `onInventory` 把 `looks` 当必有键读(M60) |

存活 3 条逐条(M08、M59、M69):

- **M08 服务端:颜色不是字符串时直接透传**:判为等价。下游 `parseHexColor` 开头对非字符串就抛(`pixel_icon.ts:231`),透传与不透传没有可观察差异;依据与探针 `equiv_probe.mts` 见 findings 第 17.1 节 [读码 + 我跑了]。
- **M59 客户端:放大边界 `<16` 改 `<=16`**:判为等价。输入为 16 时 `floor(16/16)*16` 仍是 16,两边都返回 16;FND685-11 已含 `[16,16]` 用例,放行也不会红 [读码 + 我跑了]。
- **M69 ws:发送失败也记已发**:**不是严格等价**。原写法只在 `sendJson` 返回真时才记已发;背压态下 `write` 返回 false 但帧其实已在 socket 里排队,原写法不记已发,下次背包变化会重发一份(客户端按 id 写 Map,幂等,只多几百字节),M69 在这一支反而不重发 [读码]。没造背压夹具,所以没有判据钉它 [没验到]。取舍放进「需要裁决」,不替定。

被抓里要单独说的两条:

- **M72 ws:取外观抛错不接**:结果行是「无汇总」。我手动注入复现过:异常一路冒到 socket 的 data 回调,测试进程直接崩(exit=1),不是哪条断言红的 [我跑了]。所以它不算「判据有牙」的证据。同一处我另加了断言型变异 **M78**(取外观抛错时顺手把背包帧也吞掉),被 FND686-4 抓住(14/14 + 4/5 + 4/4,红的是 FND686-4),不靠崩溃 [我跑了]。
- **M80 / M82 / M83**:最初存活。M80(路线端口没注入取外观口时也硬调)、M83(`main.ts` 外观存储不封顶)靠新增 FND685-14、FND685-13 抓住;M82(会话对空外观表也分发)是脚本盲区,脚本原先只跑 685 与 686,把 687 加进 `SUITES` 后由 FND687-2 抓住 [我跑了]。

过程中的其它存活与处置(都有节号,在 findings 里):第一轮 7 条存活逐条核查并补断言(第 17 节,M20 的标注改成「不等价」);第四轮的 M75、M76 靠新增的房间层直测 FND686-5 抓住(第 31 节)。**没有放宽任何阈值,没有删任何断言。**

这一节的盲区 [没验到]:

- `server/src/sim/world_sim.ts`(补丁里 +2 行的注入)和 `client/src/ui/game_hud.ts`(+35 行取图与兜底圆珠)**没有变异条目**(脚本里按路径统计为 0)。有没有判据直接钉着 `game_hud.ts` 的画法,我没逐条核,所以不写成「无判据」;我确认的只有:61 个牵动套件对它做过不退化对账,没有对它做过改坏验证。
- 每次只注入一条,没做两两叠加。
- 变异只对本草案的三套预览判据;旧套件(如 `WS-FND-398`、`485`)对本补丁各 hunk 的钉子没做变异。

### 风险与回滚

- **回滚**:补丁几乎只加不删(`session.ts` 与 `ws_server.ts` 各改 1 行),`patch -R` 即可;不落盘、不改协议版本、不改库表,旧客户端忽略新帧。
- **休眠风险**:`WorldSim.forgeAlchemy` 在生产代码里的调用点为 0(`use_alchemy_furnace.ts:9` 注释写「未实装」)[读码,已自己 grep 核对]。本补丁合入后,玩家侧在炼金入口接通之前看不到任何变化。
- **带宽**:定义帧按连接一次,K=20 件奇物一次性约 6285 字节(A2 写法),之后背包再变也不重发;代价是每次重连重发一遍 [推断,数字取自实测表]。满帧 64 件按单件 322 字节算约 20.6 KB [推断,算术]。
- **内存**:客户端至多 512 件,按单件约 322 字节的 JSON 估约 160 KB 量级 [推断]。
- **顺序与丢帧**:外观帧发送失败不记已发,下次背包变化再试;背压态下(帧其实已在 socket 里排队)原 hunk 会多发一份幂等帧,只多几百字节 [读码]。变异 M69 在这一支反而不重发,没造背压夹具验证 [没验到]。
- **冻结层**:`shared/types/odd_look.ts` 是冻结层新文件,要走 CR;`docs/MODULES.md:56` 的文件数与行数要同步。
- **「配套一致」**:客户端画的是服务端 `buildIcon` 的产物,与图集里既有物品的画法不是一回事,只能在像素约定层面对齐,不是逐像素同款(见「需要裁决」第 5 条)。

### 没验到

- 真浏览器里热键栏的像素与截图:本车道没有取证,AGENTS.md 第 5 节要求的「可看」缺这一项。
- 线上背包里奇物种数 K 的真实分布:载荷表里 K=20 是我取的上限样本。
- 真实 LLM 自己画的矩阵:样本是降级器 80 件、few-shot 3 件、规范美术 9 件,共 92 件,没有真实 LLM 输出。
- 方案 (c) 里「图案不同」与「高光 4 被客户端画成透明」两个原因对约 80 个像素差的各自占比没拆开。
- `ws` 库是否默认开 permessage-deflate:`server/src/net/*.ts` 的 grep 命中 0 行,gzip 数只作参考,不是线上数。
- 背压态下 `oddLooksSent` 的行为(M69):没造 `socket.write` 返回 false 的夹具。
- `WS-FND-65` 在基线上红的原因,以及 `WS-FND-58` 的 FND58-9 为何在基线就红:都没追。任务书把 65 的红归因为协议版本;我只能确认崩溃信息确实是「协议版本不匹配:78」,字节 78 是什么、测试为什么把一个非 delta 包交给 `decodePacket`,我没往下查,所以不能确认任务书的归因 [没验到]。
- 地面立牌:`client/src/stage/ground_items.ts` 对 `oddLooks` 与 `looks` 的出现为 0,补丁没碰它,掉在地上的奇物仍画兜底图 [读码]。
- 物品实例化(itemcr)落地后外观挂哪一级:按任务书没读它的文档。

### 需要裁决

1. **投递方式**(用户只选了内容口径「兜底后的 256 字符像素矩阵加三色」,没选投递方式)。选项:I 内联进背包条目(方案 a):单件约 +322 字节,背包帧一变整包重发;D 按连接增量定义帧(补丁预览走的):K=20 一次性约 6285 字节,之后不再带;C 只下行剪影加三色、客户端本地出图(方案 c):现成客户端管线有三处缺陷不能直接用(见「原因」末尾三条),92 件样本里兜底后矩阵恰等于规范美术的有 91 件,但真实 LLM 画法的损失没测。倾向 D [推断]:背包帧带的是整包,内联会让每次背包变化都背上 K 件外观。
2. **线上写法**:A2 整串 JSON(单件 300 字节,带 id 键约 322)还是紧凑打包(5 进制三格一字节加三色,单件 136 字节)。紧凑写法 K=20 一次性定义帧约 2885 字节,省一半以上,代价是两端各多一份打包编解码。倾向先 A2 [推断],线上 K 分布有读数后再看要不要换。
3. **与实例化 CR 的接口**。选项 P:外观挂在配方级定义上,键是奇物 id,同一配方的件长得一样,现在就能做(预览走的是这个);选项 H:P 加实例级可选覆盖,线上形仍按物品 id 发,覆盖字段以后另起。倾向先 P、留出 H 的口子 [推断]。风险:itemcr 若把背包条目改成实例级,`looks` 以物品 id 为键的口径要跟着改,我没法核对 [没验到]。
4. **冻结层新文件放哪**:预览放 `shared/types/odd_look.ts`;用户原话说动的是 `shared/net`。两处都要走 CR。倾向 `shared/types` [推断]:该层定位是「线协议与实体类型」(`docs/MODULES.md:56`),补丁副本上 `WS-FND-244` 9/9 通过;放 `shared/net` 要先核它的依赖边 [没验到]。
5. **「配套一致」的验收口径**:合入前是否要补真浏览器截图与像素统计。倾向要补 [推断]:AGENTS.md 第 5 节写明工程判据证明不了玩家看到了东西,而本车道做不了这一步。
6. **合入时机**:选项 S,本 CR 先合、休眠到炼金入口接通;选项 T,与炼金入口(`WorldSim.forgeAlchemy` 的生产调用)同一批。倾向 T [推断]:单独先合时玩家屏幕上一个像素都不会变。
7. **地面立牌**:纳入同一 CR,还是另起。倾向另起 [推断]:补丁没碰 `ground_items.ts`,它的文件所有权我没核 [没验到]。
8. **M69(背压态发送失败也记已发)**:不是严格等价变异,只在背压态有行为差。选项:接受现状(原 hunk 更保守,多发一份幂等帧);补一个背压夹具判据。倾向接受现状 [推断]。

### 复现命令

下面是我在干净基线拷贝上实跑过的做法(oddcr 工作记录第 51 节),红 / 绿两份都跑过 [我跑了]:

```
# 干净基线(同一份树)
rm -rf /tmp/oddcr_repro_red /tmp/oddcr_repro_green
for d in red green; do mkdir -p /tmp/oddcr_repro_$d && git -C /root/review/wt/oddcr archive HEAD | tar -x -C /tmp/oddcr_repro_$d; done
# 把三套预览判据拷进两份
for d in red green; do cp /root/review/.tools/oddcr_probe_src/tests/WS-FND-68[5-7]-*.test.ts /tmp/oddcr_repro_$d/tests/; done
# 只给 green 打补丁
cd /tmp/oddcr_repro_green && patch -p1 < /root/review/.tools/oddcr.patch
# 跑法(需要本机的 tsx 与 node_modules 链接,见 oddcr_findings.md 第 51 节)
```

### 对其他文档的影响(只列不改)

| 文档 | 行 | 建议 |
|---|---|---|
| `docs/MODULES.md` | 56 | `shared/types/` 行的文件数 / 行数(现写 7 / 1517)合入时重量;新增一个 128 行的文件 |
| `docs/MODULES.md` | 97 | 「读它源码文本做判据的套件」一列没有重量;685 读 `main.ts` 源码文本,转正后要补进去 |
| `docs/COVERAGE-MATRIX.md` | 120 附近 | 炼金条目表新增 `server/src/alchemy/odd_look.ts:oddLooksOf` 与 `room.ts:oddLooksFor` 两条,列格式照该表 |
| `docs/GAME-VISION.md` | 43(V7 行);§2.2 G 表 | V7 备注加「奇物外观下行待合入」;G 表新增一条「奇物在热键栏只显示『奇』字」及其消项条件(行号我没取) |
| `docs/WS-06-alchemy.md` | 21(R8「16×16 像素立牌」) | 补一句:像素立牌的下行见本草案,合入前仍只有服务端有外观 |
| `docs/WORLD-DESIGN.md` | — | 没有奇物或炼金相关行(grep 命中 0),无需改;若有协议帧总表另议 [没验到] |

