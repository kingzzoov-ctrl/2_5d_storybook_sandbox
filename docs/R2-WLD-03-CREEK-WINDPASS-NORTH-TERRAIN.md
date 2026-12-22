# 溪湾北坡与绯樱 W0：两幅独立原生地形

这是一对未登记的本岸地图版，只允许服务端显式装进内存读地。不是正式房、浏览器入口或跨区权限。两版均用[作者工具的共同原生铺地与水位投影](../scripts/r2-author-terrain-native.ts)，不会复用旧场景的座位、声证、个人任务、公水成绩或存档。

| 地图 | 实际换格 | 保留的干脚与退路 | 封口 |
| --- | --- | --- | --- |
| `creek-bay-north-overlook-study@1` | [#529 的原候选](../scripts/r2-author-creek-north-overlook-scene.ts)：x=81…83, y=1…10 的 30 格干铺装，另设 (80,2) 一格原 #516 牌龛 | 北坡止步 (82,1) 经 (82,12) 回北堤 (88,12)，17 格边。牌旁 (81,2) 先回 (82,2)，也有 17 格边至北堤。 | (82,0) 原岩，R14 原北边界通道、R09 六格覆桥及原真实水表不动。 |
| `crimson-windpass-creek-approach-study@1` | [绯樱 W0 南侧](../scripts/r2-author-crimson-windpass-creek-approach-scene.ts)：x=17…19, y=58…61 的 12 格干铺装 | 原 W0 (18,55) 经 (18,43) 至 W1 (22,43)，16 格边。南侧等候点 (18,61) 至原 W0 为 6 格边，不是另一个落点。W1 后原汤屋外台和外梯路线不动。 | y=62、63 留原岩，旧短桥、云缆口、神社口仍各自封闭。 |

## 离线导出

```sh
node scripts/r2-author-map.ts creek-bay-north-overlook-study@1
node scripts/r2-author-map.ts crimson-windpass-creek-approach-study@1
```

[作者工具](../scripts/r2-author-map.ts)只接受一个确切新版，显式调用[单图内存地形口](../scripts/r2-author-creek-windpass-north-terrain.ts)。导出 `r2-author-map@1` JSON：区域、图版、底图、`width/height/engineSize`、本岸实脚与两条正反路、封边状态和 `publicEntry: false`；`cells` 是已铺进原生地图的矩形行序，行长为 `width`，方形阻挡填充仍装配但不输出。`water` 仅列未推进的非零原水格 `[x,y,amount]`。旧图版、多参数、封边／水量／干路不符时拒绝，不输出可用地图。不造新货、潮时记录或工单，不创建座位、不写文件、不联网。既有两场景加载器和生产地图白名单不改。

将来接缝须另有选定的两份正式地图、同档真实房与唯一写者、本人本次来向和原脚、两侧实际地形及占位证明，并核对原路返程和未知提交的原单。不换签 `creek-bay-graybox@2`，不接管旧图或旧访次。此件只静态审源码，未运行构造、测试或游戏。
