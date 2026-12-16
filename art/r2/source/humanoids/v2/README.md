# R2 源美术归档：人物模块与溪湾路标

这里保存可再编辑的原稿，不替换 v1 图集、旧角色肖像，也不启动 R2 运行时。

| 原件 | 用途与边界 |
| --- | --- |
| [人物 v2 分层清单](r2-directional-layer-manifest-v2.json)、`parts/` | 45 个原创 SVG 变体、12 个艺术部件标识；成年／儿童两套身体，S/E/N/W 四向待机，头、发、脸板、衣饰和手工具分层。北向遮去不可见脸部；西向的反射及左右手遮挡写入数据，不把屏幕左右当解剖侧。 |
| [人物外观概念图](../../../concepts/humanoids/r2-humanoid-modular-appearance-concept-v1.png) | 一张 RGB 原始概念板。图里有少年外形探索，但它不是少年 rig、裁切件或运行时材质；脸板也还没有拆成可独立继承的五官生产件。 |
| [溪湾路标概念图](../../../concepts/creek-bay/r2-creek-bay-wayfinding-concepts-v1.png) | 原始 RGBA 概念板：工棚告示板（矩形）、水闸阀轮（圆形）、邮渡标记（高杆＋信封）。轮廓先于颜色，便于再绘；软边与画幅还未做实装切片，不包含碰撞或路线交互。 |

两张概念图为本项目的原创图像生成稿，保留原始 C2PA 内容凭证；它们的像素没有参与人物图集导出。人物运行候选从本目录的原创矢量部件离线合成，不要求在线生成。归档不是发布验收，也不改变任何已有资产权属。

## 锚点和版本

SVG 画格为 **128×128**、左上为原点，共同脚底 `foot.center=(64,109)`。按清单使用头、颈、衣饰、背部和解剖手的锚，不从屏幕象限重猜。S 向的两个 `measure` 只是静态提腕证明，**未**导入图集，也不代表已有走路、操作或战斗动画。

[744 的已验证合成 PNG](../../../../../assets/r2/actor-atlas-v1/human-flat.png) 是 512×512 RGBA 的 16 个待机格（两阶段 × 两套样装 × 四向）。它与本目录的确切来源对齐，SHA-256 为 `06ab914d8c97a5d9f449d1a2a1b8a3e77460b4eeb3aed80242eeb8367cee4a65`，这里不重复存放。另一个 1024×1024 的分层导出原型只用于编辑复验，当前不入运行时路径。744 只做离线引擎适配；正式房间、动态穿戴、TEEN、动作状态和实机帧耗均未由此签收。

艺术部件标识是编辑档内的稳定键，并非已分配的玩家/NPC、存档、网络或装备标识。未来由独立外观清单约束阶段和 rig，身份配件版本固定、衣着和装备独立；不要用成人代替缺失的少年/儿童资源，不以每次出生发起生图请求。实装需要另审显示投影、合成顺序、真正的状态动作，以及新阶段的专用素材。

## 校验与重新导出

从仓库根目录先运行 `sha256sum -c art/r2/source/humanoids/v2/SHA256SUMS`。脚本在旁边写输出，**只在可丢弃的临时目录**运行下面的命令，不覆盖归档或应用资产：

```sh
art=art/r2/source/humanoids/v2
tmp=$(mktemp -d)
mkdir -p "$tmp/layers" "$tmp/atlas/source"
cp "$art/build-directional-layers.mjs" "$tmp/layers/"
cp "$art/tools/build-private-atlases.mjs" "$tmp/atlas/"
node "$tmp/layers/build-directional-layers.mjs"
cmp "$art/r2-directional-layer-manifest-v2.json" "$tmp/layers/r2-directional-layer-manifest-v2.json"
diff -r "$art/parts" "$tmp/layers/parts"
cp -R "$tmp/layers/parts" "$tmp/layers/r2-directional-layer-manifest-v2.json" "$tmp/atlas/source/"
node "$tmp/atlas/build-private-atlases.mjs"
sha256sum "$tmp/atlas/r2-humanoid-d4-idle-flat-v2.png" "$tmp/atlas/r2-humanoid-d4-idle-overlay-v2.png"
```

用 Node 24.24.0 与 Inkscape 1.4 已独立复现全部部件、清单和两页 PNG。清单 SHA-256 为 `0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457`，分层页为 `adb2b5002f1608e7a135a53a8c5357bb89e05db2e9388760dfd04c9b00c8ae1c`。导出器可生成 60/90/120px 最近邻美术示样；示样不是目标手机游戏测试，不随仓库重复归档。新增资源先增加版本和审核清单，再修改导出器钉住的来源校验值，不静默替换旧页。
