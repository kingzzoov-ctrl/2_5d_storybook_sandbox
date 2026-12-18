# 溪湾上闸水情卡

[ART-12 执行卡](R2-STEPS-ART.md#r2-art-12) · [水工原件](../art/r2/source/environments/creek-bay/waterworks/v1/README.md) · [正式房间边界](R2-LOWLANDS-FIRST-CHAPTER-RUNTIME.md)

这张卡让站在上闸的本人分开看民居、苗圃与三条水路的末次读数。当前交付为受信宿主可选的读口、卡片与离线包。没有普通网页入口、网络消息、房间授权或真机验收。读卡不写见证，不发物资，也不改变地形。

## 从哪里读

1. [低地装配](../server/src/net/r2_lowlands_runtime.ts)通过 `creek.waterworks(session)` 绑定当前本人、溪湾访次和这次落身。每次读取前后核同一会话、席位、身体与已打开档。离开再进入即使沿用旧访次，原身体也失效。读失败会永久关闭该读口。
2. [水务房](../server/src/sim/r2_creek_repair_room.ts)要求本人在公共上闸格 (56,21) 的干地上。D1 操作点 (54,22)、D2 签收点 (57,21) 均不替代。无外层事务时，一条查询读取三张首开表的公开修订与闸门数据。拒绝两路同时首开、存档与现场修订不合或地块错位。查询不取水场大块、工单、背包及本人收据。
3. 回传 `r2-creek-waterworks@1`、`creek-bay-graybox@2`、访次、公共与地形修订、三对闸况及两处尺况。逐格核房间地形、水场和水种。无读数时关闭卡片，不能把缺值画成干槽。
4. [卡片](../client/src/ui/r2_creek_waterworks_card.ts)打开和点按“再读一次”时取样。若提供图页，解码结束再重读。无每帧数据库轮询，卡片写明是上次读数。显示的两尺不能证明分水口、巢池或完整试流条件。
5. 每次绘制前调用 `present()`。仅从内存检查原角色、房间、连接、脚位和[过门暂停标记](../server/src/net/r2_dawn_creek_formal_host.ts)。移出站点、容器被移除、退房、装配关闭或过门提交未确认时，撤下读数，取消后续绘制并释放图页。这个检查不能批准读取，不能替宿主证明外部授权仍有效。

## 使用范围

受信宿主拥有原会话和随站位失效的 `AbortController`，才可按下例装配。原图仍待独审，未签收时省略第四个参数，只挂文字。禁止将宿主或会话传入普通网页。

```ts
const port = runtime.creek.waterworks(session)
const card = port && mountR2CreekWaterworksCard(panel, port, lifetime.signal, approvedArt)
// 宿主在离格、撤权、换房、换线或拆卸容器前同步撤下
lifetime.abort()
```

`panel` 是已连入文档的专属容器，`approvedArt` 为可选的 `{ manifest, png }` 两份 Uint8Array。宿主缺少同步失效通知时不要挂载。收起、页面隐藏或离开页面会关闭读口并释放位图、画布与事件监听。异步晚到图页直接释放，禁止复用已关闭的读口。正式网络桥、直接场景遮挡与真机验证仍待交付。

| 现场 | 显示 | 取图左上角 |
| --- | --- | --- |
| 原闭闸且无水 | 闸板合拢 | (0,0) |
| 同路双闸均按提交打开 | 逐闸注明有水或无水 | 文字。仅有水量不证明穿闸流向，暂扣 (256,0) |
| 水尺为 0 | 干槽 | (0,256) |
| 水尺为 1 至 329，含初始 315 | 水位偏低 | 文字 |
| 已首开且这处尺为 330 至 650 | 水位合宜 | (256,256) |
| 水尺超过 650 | 水位偏高 | 文字 |

## 导出与预算

在仓库根目录使用 Node 24，输出目录必须尚不存在。

```sh
node scripts/build-r2-creek-waterworks.mjs "$(mktemp -d)/waterworks"
```

[打包脚本](../scripts/build-r2-creek-waterworks.mjs)仅写三件。以 Node 24.22.3 两次离线导出逐字节相同。清单和 PNG 进入解码前均核长度和 SHA-256。无 Web Crypto、解码器或资源校验失败时保留读数文字。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| waterworks.mjs | 10,133 | `0fd5014427cda3fb571cbbbfe0666e36c8818966652598f3c975d0ab4b4743b6` |
| r2-creek-waterworks-art-v1.json | 2,250 | `d8960066e6f463b8c90f97cb47fcb08f93585afed469c75cedfe263742765578` |
| r2-creek-waterworks-alpha-v1.png | 71,676 | `c89925903591b54fa243d53e4fe78950bab055b8f95fd6008718059bbd7a3c2b` |

本包合计 84,059 B。512² RGBA 原页解码 1,048,576 B，最近邻整格采样 256²，不裁透明边，不生成 mip。最多八块 96² 画布再计 294,912 B。两项合计 1,343,488 B，未计浏览器内部副本、解码临时空间及其他图页，不能作为全区峰值。

集中验收时记录低水与干槽、两尺不一致、开闸后回落、访次切换、旧图晚到、错误图页、重复收起、窄屏触摸和读屏。保留前后状态与资源峰值，未运行前不勾选。
