# WS-12 客户端联机层接线(最小可行)

## 断线回调中的重连

普通主线掉线时，[会话](../client/src/net/session.ts)会通知上层。上层可能在通知返回前就换好连接。每次安排自动重试和计时结束时都检查原连接还是不是当前连接。手动重连或关闭会立即撤销倒计时。旧入房拒绝可以留作诊断，不能在新连接欢迎后将玩家重新置为失败。

集中验收时查 [167 第 18 至 20 项](../tests/WS-FND-167-resilience.test.ts) 和 [113 的换线及退避](../tests/WS-FND-113-client-prediction.test.ts)。断开、错误、拒绝三种通知里分别立即换线，检查新连接能留在房内，旧错误后没有额外倒计时。再让新连接先出错后断开，仍应只排一次重拨。在开始连接的通知里退出时，不应新建连接。回调内已换线才抛错时，新欢迎仍有效。最后用手机连续做一段主线，断开再连，核对欢迎、本人全量、移动确认与任务进度。

## 重连后的居民表与校时

普通房重连时，[会话接收器](../client/src/net/session.ts)在解码居民表和读取钟点前都检查消息是否来自当前打开的连接。居民移动才会触发新表，一旦旧表覆盖新表，玩家可能一直看到旧位置。旧钟点也会抢先触发新连接的首次校时。

1. 同一人重新进入同一房间。欢迎前的当前居民表可以绘制，交谈仍须有本次欢迎后的居民表和本人全量，核对两种到达顺序。收到空表则清空居民，断线本身不模拟空表。
2. 新表到达后，分别模拟被替换但仍报告打开的连接、当前已关闭但还没触发关闭回调的连接。迟到的位置、钟点与这两种消息的坏帧都不得改图、计数、提示或覆盖诊断。新连接第一次有效校时仍应直接对齐，后续按原方式平滑更新。
3. 集中验收时执行 `node tests/WS-12.test.ts`，核对[换线用例](../tests/WS-12.test.ts)，再查 [188 居民整表](../tests/WS-FND-188-npc-onwire.test.ts)与 [254 钟点](../tests/WS-FND-254-clock-downlink.test.ts)。分别去掉两个入口的连接检查，确认一处多绘旧表、另一处多报旧钟点。恢复后再走[交谈卡](#过期谈话卡与返镇纪要)，对照屏幕、最近居民和实际动作。

本项未运行套件，不改变居民移动、断线期间旧画面的保留方式或玩家的交谈距离。

## 过期谈话卡与返镇纪要

G96 在手机和电脑上都沿用[原谈话入口](../client/src/main.ts)与[当前居民帧](../client/src/net/session.ts)。点按时对照实际画出的文本、同一次入席和同一居民。居民仍在说话范围内、目标和文本没变就可交谈，位置更新本身不会挡住点击。

- 当前居民帧缺失、欢迎身份更换或卡片仍属预览时，提示「居民信息还在同步，请稍后再点」。
- 居民走出范围、最近的人变了、文字变了或现场变成拾取、祭品、整蛊时，提示「说话目标已变，请靠近后再点」。卡片隐藏或未接入页面时不处理。两种提示都不会替玩家发动作。
- [HUD](../client/src/ui/game_hud.ts)只在下一次刷新消费本地原因。同帧新回执优先。同一原因可以再次点出。未点击卡片、点到旧屏幕坐标、服务器拒绝和角色离线要分别记录，不能凭提示推断服务器收到请求。
- 成功回执里的原内容只交给[任务面板](../client/src/ui/npc_panel_shell.ts)一次。#1215 增加可选的本人纪要守卫，换线、换人或换房失效。缺少纪要条件仍显示普通成功面板，失败不弹。

集中验收时按 [257 真实点击分派](../tests/WS-FND-257-prompt-card.test.ts)、[278 HUD 点按与飘字](../tests/WS-FND-278-hotbar-name.test.ts)、[523 面板回执](../tests/WS-FND-523-npc-panel-wiring.test.ts)逐项查，再联验 228、233、242、501、521、846、870 和 903。真机记录卡片矩形、触点、按下时居民、实际发包和服务端回执。对居民自己离开、切换目标和快速重连各复看一次。

## 本人全量快照与房间号

普通客户端从空底图开始。[会话](../client/src/net/session.ts)核验当前连接的欢迎消息、唯一 ROOM 行和本人完整行。[状态存储](../client/src/net/state_store.ts)在合入通过核验的 FULL 后取 ROOM 行头的 id。共享合帧只恢复房间元数据，原先随底图复制的空串会挡住按房间比对的提示、献祭和返镇纪要。

- 增量保留最近一次本人全量的房间号。握手前或异房等预览合入时清空房间号。换线尚无新数据时可继续画旧图，原来的姿态失效标记和本次背包条件仍生效。单独读房间号不能决定是否发动作。
- 集中验收先跑 [WS-12 会话用例](../tests/WS-12.test.ts)，从空底图依次喂握手前预览、异房同名、同房缺人、正确全量、增量、退回预览和新房低帧。检查旧快照没有被改写，新房必须重新拿到背包。再联验 333、334、844、846 以及手机和电脑献祭、本人返镇纪要，并回归投喂、货架、拆除和储物的重连行为。

## 镇内出发与镇外起步

接[第一段圆墙](#第一段圆墙)。手机同次已交木匠差事、见过首锭且服务器确认到了第 4 步，才启用这段路线。以[本次个人主线](../client/src/main.ts)为准，换人或重连不续用旧箭头。

- 在镇内，从本人所在格沿已下发、双向可走的地形找出镇的路。用[生产地图](../shared/world/overworld.ts)同一镇心、半径和格心算法，沿用[窄缝绕行](../client/src/ui/first_pick_trail.ts)。如果地形不全且未找到出口，不给推测方向。地图变化后重新核路。
- 在镇外完成建造时，原地站着不够。推摇杆在镇外实际走几步即可，无需绕回镇内。以[服务器移动判定](../server/src/sim/world_sim.ts)和下一帧主线为准。进入第 5 步后交给[狩猎方向](WS-10-combat-progress.md#狩猎方向与攻击目标)。
- 集中验收按[手机指路判据](../tests/phone-first-pick-trail.test.ts)、[镇外同区走动](../tests/WS-FND-871-travel-already-outside.test.ts)、[窄缝绕行](../tests/WS-FND-901-trail-squeeze.test.ts)及 WS-FND-314、316、908 检查。真机覆盖镇内出发、镇外建墙、贴墙没走动、被外力推动、途中断线和抵达第 5 步。

## 第一段圆墙

沿用本次木匠差事与已见证的首锭。服务器发到主线第 3 步后，手机沿已知可走路线再找一根暖松。已有原木就直接点「合成」做暖松原木圆墙（#351），已有墙就直接选墙。底栏找不到时可翻页。其他材料仍按原规则放置，提示不会替玩家选中、消耗或移动任何东西。

1. 手里仍是铲时只提示选墙。选中后，[手机引导](../client/src/ui/first_pick_trail.ts)按[放置按钮](../client/src/ui/place_tap.ts)同一位置与朝向给出屏幕斜向箭头。转身或移动会改变目标。缺格、已有物件、液体或本人压到前格时给出原因。旁人或生物可能移动，最终以[服务端检查](WS-03-build.md#实心方块与身体边缘)和回执为准。
2. 重连后，手机「放置」和键盘 Q 都等本人全量和背包齐备。单独核对未收到位置、未收到背包、位置过期、双方齐备四种时序，前三种应没有放置请求。成功只扣一段墙，木铲还在，收到第 4 步后收起建墙提示。
3. 集中验证覆盖[手机首镐至首墙判据](../tests/phone-first-pick-trail.test.ts)、WS-FND-217、307、310、480、485、845。另需实机覆盖同一张已采集的地图、翻页、持铲转向、同伴抢格和重连。

## 首锭后的第一件工具

这条路线完成后，按[第一段圆墙](#第一段圆墙)接第 3 步。

普通手机路线（G81）。已接阿榫差事，交六根暖松领石镐，采两处黄铜矿和一根暖松，合成黄铜金属锭。接下来请按以下分支对照真实背包。

1. 本次入席有接取记录或交差回执，个人账本已完成，主线仍是第 2 步且手里有黄铜锭，才开始工具指引。首锭消耗后不能退回敲矿。换连接或换步后让位给原有主线。
2. 暖松少于两根时，[原手机寻路与采集](../client/src/ui/first_pick_trail.ts)沿可走的已知地形找暖松，在采集距离内给出同一个目标格。地形未齐、无树或缺斧时不可虚构采集目标。采掉第一棵，下一次应指向另一棵。
3. 材料齐时点「合成」，找「改地水渠木铲」（#205）。[真实配方](../shared/constants/items.ts)耗黄铜金属锭一块和暖松原木两根。已有木料也算，无须重复采集。其他工具仍可推进。[服务端主线](../server/src/quests/mainline.ts)认工具制作事件，#155 入包不算，领石镐也不算。端上不代扣、不代点、不代过关。
4. 集中验证时跑[手机引导判据](../tests/phone-first-pick-trail.test.ts)和 WS-FND-187、310、332、844。用普通新档实机核对两种交差时序、暖松 0/1/2、材料被别处用完、同连接重新入席、第 3 步回执。记录背包前后、采集格、主线步号。现有判据使用注入的个人帧，联机及真机待验。

[晨曦手机交件与退件](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#晨曦手机交件与退件)按服务端当前提供的目标显示退件按钮。持件本身不授予退件资格。

[晨曦手机交件与退件](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md#晨曦手机交件与退件)使用原服务下发的本帧设施和可达范围。遇未决动作与无效场景同时出现，终止原显示并由页面关闭对应连接。

> task-67 阶段 3。目标:**让预警圈圆心 == 权威玩家位置**。
> 交付物:`client/src/net/{telegraph_center,state_store,session}.ts` + 本套件。

## 1. 职责边界

| 模块 | 职责 | **不做** |
| :--- | :--- | :--- |
| `session.ts` | **唯一**碰 `WebSocket` 的地方:连接、握手、帧分派 | 不解释协议字节、不持有状态语义 |
| `state_store.ts` | 持有 `RoomState`;解包 → 合入 → 换掉 | 不碰网络、不碰 three |
| `telegraph_center.ts` | 从权威状态取**本地玩家**位置 | 不碰相机、不碰 `pan` |
| `three/boot.ts` | 渲染循环:每帧读 store 取圆心画预警圈 | 不自己推测玩家位置 |

**分界线**:通道 / 状态 / 几何三层,任一层都不许把另两层的东西抄进来。
判据:`telegraph_center.ts` 与 `state_store.ts` 的**代码**里不出现 `WebSocket`
(由 WS-12 断言)—— 这保证它们在 Node 里可直接 import,从而**可测**。

## 2. 接口

```ts
/* 几何:权威状态 → 圆心(null = 权威未知,不是 {0,0}) */
telegraphCenterOf(state: RoomState, localPlayerId: string): {cx, cy} | null

/* 状态 */
class ClientStateStore {
  get state(): RoomState            // 只读;每帧是新对象
  get localPlayerId(): string
  get decodeErrors(): number        // 坏包
  get emptyFrames(): number         // 空帧(≠ 坏包)
  apply(bytes: Uint8Array | null): ApplyResult   // 不抛
}

/* 会话 */
createSession(opts: { url, store?, makeSocket?, events }): SessionHandle
```

`ApplyResult.skipped` 的取值域:`'empty-frame' | 'decode-failed' | null`。
★ 这两个值**必须区分**:前者是协议的正常部分,后者是数据损坏。

## 3. 数据结构

```
上行帧 = [u8 tag][payload]        tag: 0x01 文本(握手 JSON) / 0x02 二进制(协议包)
下行帧 = **服务端发裸协议字节(无 tag)**;客户端四种形态都认(见下方分派)
HelloFrame   = { t:'hello', protocolVersion, contentClaim: null }
WelcomeFrame = { t:'welcome', playerId, roomId, protocolVersion, contentClaim: string, collision?: boolean }
(collision 是 WS-FND-317 加的可选字段:服务端开着地形碰撞才为 true,缺省按 false;服务端还发 resumed,客户端类型没声明)
```

**★ 下行分派不能用 tag 判 —— 这里有一个**值碰撞**(实测抓到过的真缺陷):**
```
FRAME_TEXT(0x01) == PROTOCOL_VERSION(1)
而服务端下行是**裸包** ⇒ 首字节就是 1 = 0x01
⇒ 初版写 `if (bytes[0] === FRAME_TEXT) 当 JSON 解析`
  ⇒ 裸包首字节恰好命中 ⇒ 被当 JSON ⇒ JSON.parse 抛 ⇒ 端到端**全线失败**
⇒ 而初版 WS-12 **没测到** —— 夹具 `binaryFrame()` **人为加了 0x02 tag**,
  而真服务端不加 ⇒ **声明的形态与夹具的形态不一致**。
⇒ 现改为按**内容特征**判(`classifyDownlink`,纯函数、已导出、可测):
    · 首字节 `{`(0x7B)             ⇒ 文本(裸 JSON)
    · 首字节 0x01 **且次字节 `{`**   ⇒ 文本(带 tag 的 JSON)
      ★ 看第 2 字节才能与裸包区分:裸包第 2 字节是 op(0/1),不是 `{`
    · 其余 ⇒ 二进制(**原样**,即服务端真实行为)
⇒ ⚠️ 残留歧义(如实):若 `PROTOCOL_VERSION` 将来等于 **2**(== FRAME_BINARY),
  则"裸包首字节"与"tag"**无法区分** ⇒ 规则③**主动不猜**,那时需重测。
```

`RoomState` 的**空 base** 由 `emptyRoomState()` 给(客户端造不出 `createRoomState` ——
它属于「留在 server 的 16 个」)。⚠️ 该字面量是**手写复本**,故有一条判据钉住
「空 base 的键集 == 真实 `RoomState` 的键集」,防协议加字段时静默缺字段。

## 4. 算法

**合入一帧**(`ClientStateStore.apply`):
```
① 0 字节 / null  ⇒ 记 emptyFrames,返回(★ **不进解码器** —— 它必抛)
② decodePacket   ⇒ 抛则记 decodeErrors + lastError,返回(不抛给调用方)
③ applyPacket    ⇒ **必须接返回值**(它返回新对象,不改入参)
④ 换掉 this.state_
```

**取圆心**(`boot.ts` 帧循环,每帧):
```
center = telegraphCenterOf(store.state, store.localPlayerId)
if (center !== null) { playerGx = center.cx; playerGy = center.cy }
/* null ⇒ **保持上一帧**,不清零 —— 否则预警圈会跳到世界原点 */
```

## 5. 参数

| 参数 | 值 | 说明 |
| :--- | :--- | :--- |
| `PROTOCOL_VERSION` | 1 | 取自 `shared/net/delta.ts`,**不写第二份** |
| 预警圈 `radius` / `innerRadius` | 3.5 / 2 | 客户端玩法常数,**不在协议里**(见 §9 未决) |
| `chargeSec` / `danger` | 0.8 / 0.8 | 同上 |
| `binaryType` | `'arraybuffer'` | ★ 真 WebSocket 默认 `'blob'`,不设则**静默丢全部帧** |
| 上行 tag | 0x01 文本 / 0x02 二进制 | 服务端据此分流 |
| 联机开关 | `?server=ws://…` | 不传 = 单机模式(与接线前行为一致) |

## 6. 性能

- store 每帧一次 `cloneRoomState` + 一次 upsert 应用 ⇒ O(玩家数 + 实体数)。
- 帧循环里**不分配**除 `applyPacket` 结果外的东西;`telegraphCenterOf` 是 O(玩家数)
  的线性查找 —— 玩家数在量级上很小(≤ 十),不值得建索引。
- 实测:`encodeFull`(1 玩家)73 B;同态 `encodeDelta` 10 B。
- **未测**:真机延迟 / 丢包。只有 `prediction.ts` 的 `LossyChannel` 模拟。

## 7. 边界

| 输入 | 行为 |
| :--- | :--- |
| `players` 为空(第一帧未到) | `null` ⇒ 保持出生点 |
| `localPlayerId` 为空串 | `null`(★ 即使存在 id 为空的畸形玩家,也不误认) |
| id 不匹配(自己不在场) | `null` —— **不 fallback 到 `players[0]`** |
| 0 字节帧 | `empty-frame`,**不计入** `decodeErrors` |
| 版本不符 | 置 `failed` 并写明原因,**不静默降级** |
| 坏包(截断/未知 op) | 计数 + 记原因,**不抛**;之后仍能合入好包 |
| 载荷是 Blob/字符串/对象 | 丢弃但**计数**(`droppedFrames`)+ 记原因,不崩 |

★ `players.length === 0` 那一行**故意不存在**:它是死代码
(`[].find(pred)` 恒 `undefined`,与 `p === undefined` 分支同结果)。
穷举 12 组输入验证「有无该行输出完全相同」⇒ 留着只会造成"它守住了空态"的错觉。

## 8. 耦合

- 依赖 `shared/net/delta.ts`(协议**唯一**实现)与 `shared/types/wire.ts`(类型)。
- **不**依赖 `three`:几何那半落在 `ui/boss_hud.ts` + `stage/iso_camera.ts`(两者都纯)。
- `boot.ts` 依赖 `session`/`state_store` 的**类型与纯函数**,但不自己建会话。
- 被依赖方(服务端 `RoomRuntime.step`)已返回**编码后字节** ⇒ 客户端无需自己编码。

## 9. 验收

**判据一:预警圈圆心 == 权威玩家位置**
- **强(行为)**:权威位置 → `TelegraphSpec.cx/cy` → `buildTelegraph` → 屏幕顶点
  → `unprojectScreenToGrid` 逆投影 → 重算圆心 → 恒等。
  实测误差 ≤ 3.6e-15(双精度往返)。
  三条对照:**改圆心 ⇒ 查得出**;**相机移到 (9999,−4321) ⇒ 圆心不变**(证明判的是世界坐标);
  非整数/零坐标边界全过。
- **弱(文本)**:`boot.ts` 帧循环里 `center` **直接**绑定 `telegraphCenterOf`,
  且 `playerGx` 的赋值写点恰好 1 处。⚠️ **只证明调用点存在,不证明调用正确**。
- **兜底**:vite 构建门禁(至少保证 `boot.ts` 可被打包)。

**判据二:`applyPacket` 返回值被接住** —— 断言新旧对象不同、旧对象未被就地改。

**判据三:坏包不崩,且 0 字节帧 ≠ 坏包** —— 4 类坏包各自计数;空帧走独立分支。

**故障注入**(11 处,含 3 处曾漏网):全部被抓住,恢复后字节一致。
漏网过并已修的三处:
```
① main.ts 的 store 接线    —— 原断言匹配到了**注释**里的同名字符串(注释污染)
② binaryType 未设          —— 原假 socket 忽略 binaryType,丢帧路径无痕迹 ⇒ 已改为如实建模 + 计数
③ 版本不符静默继续          —— 原只有文本断言,守不住行为 ⇒ 已补真事件流用例
```

**一个"判据有洞"被外部门禁发现的实例(值得记下)**:
```
`judgement_audit` 的 C 检测器报:「import 探测只认 from,未覆盖裸副作用与动态 import()」
命中本文件 §8 的纯净判据(第一版只写了 /from\s*['"].../)。
★ 它是对的 —— 那条判据在它声称的本体上真的有洞:
    import 'three';          (裸副作用导入)  ← 查不到
    await import('three');   (动态导入)      ← 查不到
  ⇒ 两种都能绕过「三个模块零外部依赖」这条判据。
⇒ 修法:正则合并三种形态,并补**三组阴性对照**证明它真能抓
  (把三种形态各喂一条,必须各抓到 1 条且模块名是 three;相对导入 0 命中)。
⇒ 教训:判据的覆盖面必须**对它声称的本体**完整,不是"能抓到最常见那种就行"。
```

对应套件见 [WS-12 会话与接线用例](../tests/WS-12.test.ts)。

## 10. 未决

1. **`createRoomState` 是否该上移**:客户端需要 `applyPacket`,却造不出 `RoomState`,
   只能用**手写字面量**当第一个 base。短期正确,长期是同一物两名(CR-20 家族)。
2. **`registry.ts` / `handshake.ts` 上移**:已批准但**排在阶段 3 之后**。
   契约已容纳两侧(收必做、发留空)⇒ 上移后只需填 `hello.contentClaim`。
3. **分帧与 pong**:只处理整帧、只处理 close(**未**回 pong)
   ⇒ 长连接可能被对端判死。接生产前必须处理。
4. **真机延迟/丢包**未测。
5. **协议里没有预警圈几何**:`radius`/`innerRadius`/`chargeSec` 是客户端玩法常数,
   而服务端有 `TelegraphShape`(5 个下标与 `wire.ts` **全部不同**)⇒ 玩法归属待裁。
