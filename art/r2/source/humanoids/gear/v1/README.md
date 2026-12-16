# R2 首批可编辑装备美术 v1：邮卷斜包与水闸扳手

新增两件原创矢量道具，不是现有 v2 田野布包或工坊角尺的改色。邮卷斜包有翡翠色包盖和可辨的米色信封轮廓；水闸扳手用暖铜开口和深绿握面区分朝向。它们是独立搭配美术候选，不写库存、职业、自动装备或继承。

| 出件 | 范围 |
| --- | --- |
| [原始可编辑 SVG](gear-originals-v1.svg) | 邮卷斜包 S/E/N/W 四幅，扳手一幅可镜向的本地握柄形状。每个 `g` 的画板平移只用于源稿排版，运行候选的原点由清单另给。 |
| [实际透明页](r2-gear-alpha-v1.png)／[候选清单](r2-gear-candidate-v1.json) | 16 个 64px 格：斜包给成年／儿童各四向；扳手 **只给成年**四向及两侧解剖手，共八种摆位。页 256×256、直通 RGBA8，裸像素 256 KiB（不是实机显存或性能读数）。没有少年素材或跨阶段回退。 |
| [离线导出器](build-gear-candidates.mjs) | 从原笔画和钉住的[人物 v2 锚点](../../v2/r2-directional-layer-manifest-v2.json)重建输出。可选工作图用已验证的[中性人物两层](../../composition/v1/README.md)，只写临时目录。 |

## 锚点和遮挡

- 斜包沿 `back.attach`，用 v2 同阶段、同向的外衣比例和包位近远层；儿童斜包纯装饰，不代表邮差劳动资格。
- 扳手使用权威**美术**锚名 `grip.left` 或 `grip.right`。每向的 `carryOrientation` 和 `handDepth` 都照 v2 数据。镜的是图形，不是手的身份；不能用屏幕左边来认左手。
- 每个 `frame` 是页内裁片，`crop` 是 128×128 原画布中的摆放区域；`localCropAnchor` 只是裁片内锚，世界脚底仍是 (64,109)。未来按远装备 → 身体/头 → 五官 → 发/衣 → 近装备的顺序画，不把所有手工具悬在最前面。
- 游戏内物品编号、装备权限、齿轮玩法、亲缘、NPC 职业、已烘的 #744 及全部旧资产都没有变化。候选键仅用于这包美术。水闸扳手画法不包含战斗、操作或动画判定。

## 如何复验

从本目录执行：

```sh
sha256sum -c SHA256SUMS
tmp=$(mktemp -d)
node build-gear-candidates.mjs "$tmp/export"
cmp r2-gear-alpha-v1.png "$tmp/export/r2-gear-alpha-v1.png"
cmp r2-gear-candidate-v1.json "$tmp/export/r2-gear-candidate-v1.json"
node build-gear-candidates.mjs "$tmp/proof" --proof
```

Node 24.24.0／Inkscape 1.4 两次输出逐字节相同。16 格均真实有 alpha，最小透明边 6px（要求 4px）；八个成年握柄锚点为不透明像素，八个斜包的邻锚笔画都存在。独立解码检查了脚底、裁片、左右手、真实近远遮挡相交与 PNG CRC，肉眼核对了实际中性底图上的四向工作图。错误 rig 和无审稿组均在创建输出目录前被拒绝。工作图 PNG 不进仓库，不是浏览器、手机、游戏或性能验收。

透明页 17,603 字节，SHA-256 `bb92cc613e48d97f242ec4893420180ad7129b7d67e2987c34fe295c9f0ca56f`。如需换笔画、锚点或体态，保留旧版，另审新输出和校验值。
