# R2 中性人物空脸底层与前景 v1

这个包从[已存档的 v2 可编辑 SVG](../../v2/README.md)做了两张真正分开的图层：后层是身体和空脸头型，前层是发型和衣饰。二者之间留给五官，不把旧脸先烘进去。它是离线装配候选，不替换现有图集，也不把外观绑定给任何玩家或 NPC。

| 文件 | 用途 |
| --- | --- |
| [装配源配方](neutral-composition-source-v1.json) | 选择两套固定中性底模，记录每个所用的原始 SVG 校验值，原 SVG 可在各自的 v2 路径继续编辑，这里不复制它们。 |
| [512×512 透明页](neutral-backing-front-v1.png)／[帧清单](neutral-backing-front-v1.json) | 成年／儿童 × S/E/N/W × 前后层，共 16 格、每格 128×128、直通 RGBA8。两层同用原画布和脚底 (64,109)。没有缺龄替代、变装、手持装备、影子或动作。 |
| [离线导出器](build-neutral-composition.mjs) | 在新临时目录从确切原稿重建 PNG 与清单。预览图和中间 SVG 只输出在临时目录，不重复加入仓库。 |

## 未来合成顺序

1. 取同阶段、同朝向的 `back`，只含身体与没有五官笔画的头型。
2. 在中间装入独立、已审核的五官素材。#759 提供候选五官页；此包不读取它，也不批准接入运行时。N 不画脸的规则仍由独立五官清单确定。
3. 最后放 `front`，只含发型和衣饰，头发可正常盖住其后的像素。这里的 “front” 是前景层，不是朝向 S。相同脚底不是允许跨阶段、跨方向混画的依据。

每格定位按清单的像素矩形，勿从相邻行或帧名推算。页标明最近邻、无 mip、sRGB；完整裸 RGBA **1 MiB**，不是设备内存或帧耗实测。v1、#744 已烘脸图集、#755 静态画法、网络、角色权威、旧作者肖像都没有修改。

## 复验

从本目录执行：

```sh
sha256sum -c SHA256SUMS
tmp=$(mktemp -d)
node build-neutral-composition.mjs "$tmp/export"
cmp neutral-backing-front-v1.png "$tmp/export/neutral-backing-front-v1.png"
cmp neutral-backing-front-v1.json "$tmp/export/neutral-backing-front-v1.json"
```

用 Node 24.24.0 与 Inkscape 1.4 在两个新目录逐字节重建。已核对 v2 清单和 32 个实际 SVG、16 个透明裁片及相同脚底、原 PNG CRC 与 Git 中的原始字节；最小透明边 7px（最低要求 4px）。S/E/W 的 14 个可见眼/嘴锚点在后层都是原肤色，实测前层与头部轮廓有遮叠。改动被钉住的一份 v2 SVG 后，导出器在创建输出前拒绝。离线检视了两个阶段四向的分层和空脸合成，不是手机实机或游戏验收。

页大小 60,925 字节；SHA-256 `2b1512cc8e7108e4212e51fb629d90374a1dd2f64ae9ef8a11c14f6c3a633aac`。需要更改原稿或配方时另审版本与校验值，不静默替换已钉住的页。
