# 双叉溪湾 · 松木绞闸与浮标水尺 v1

[美术执行卡](../../../../../../../docs/R2-STEPS-ART.md#r2-art-05) · [可编辑原稿](creek-waterworks-originals-v1.svg) · [裁片与来源](r2-creek-waterworks-art-v1.json) · [校验和](SHA256SUMS)

![上排为闭闸和提闸过水，下排为干尺和来水尺](r2-creek-waterworks-alpha-v1.png)

原创路径绘制，未嵌入外部图像、字体或旧稿。绞轮、闸板、石墩、岸草、过水、水尺和浮标可分别编辑。闸板上提高 63 px，浮标沿导轨上移 62 px。黄蓝短带配合刻度、浮标、泡沫和水面轮廓来区分状态。与[工棚邮路路标](../../courier-wayfinding/v1/README.md)共用松木、旧铜和河石材料语言。图页为作者交件，尚未挂到玩家端。

## 显示合同

图页 512×512，RGBA8888，四格各 256×256。坐标从左上计，格内固定对位点 (128, 208)。按清单整格取样，禁止以非透明边缘重算脚点。美术键前缀为 `r2.creekWaterworks.art.v1.`，无物件 ID。建议初次接入与路标相同，最近邻且不开 mip。每处只显示一格。

| 后缀 | 原点 | 未来消费者可使用的条件 |
| --- | --- | --- |
| `gate-seated` | 0, 0 | 当前房间这道闸确为原闭闸，闸下无流。 |
| `gate-flowing` | 256, 0 | 同一有效水路已提交，该闸为开闸后地块且当前实际有水过闸。 |
| `meter-dry` | 0, 256 | 当前目标测点有明确的干槽读数。 |
| `meter-supplied` | 256, 256 | 当前目标测点实测已达到供水范围。民居、苗圃各取自己的读数。 |

从[水务房间](../../../../../../../server/src/sim/r2_creek_repair_room.ts)查 `fixedGates`、`canonicalGates`、`verifiedImage`，从[水力求解](../../../../../../../server/src/world/chapters/creek_bay_hydraulics.ts)查 `readCreekBayHydraulicGauges` 与供水条件。这些是服务端事实来源。渲染只读同访次、同修订的授权公开投影，不在客户端重算阈值。公开投影尚缺。试流、半开、读数未知、过期、低水非零或来源冲突时撤下本层，保留原地形和文字提示。不能凭寄件、本人收据、历史通水或一根水尺替两处盖章。图页不改变碰撞、操作、工作台位置或奖励。

## 离线导出

在本目录用 Node 24 和 Inkscape 1.4 (e7c3feb100, 2024-10-09) 操作。修改原稿后先向独立空目录导出，再一起审核清单、预览和 SHA。脚本校核原始 PNG 的 CRC、像素格式、透明边、脚点以及闸板、过水、浮标对应的色样。换色时按实际设计更新取样依据。

```sh
sha256sum -c SHA256SUMS
node build-creek-waterworks-art.mjs --check
node build-creek-waterworks-art.mjs --emit "$(mktemp -d)"
```

两次导出 PNG 和 JSON 逐字节一致。PNG 71,676 B，基础解码 1 MiB，按四格实绘边界算最窄透明边 14 px，要求至少 12 px。未计入首屏预算，未做运行态、触屏或设备验收。
