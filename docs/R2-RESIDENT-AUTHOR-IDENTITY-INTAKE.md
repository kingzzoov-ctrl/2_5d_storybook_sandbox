# R2 原作者居民本人核对表（可填写的作者交件，非已登记名册）

实际主干 #1152 `27645f3e22d93d2011a03779499a38ce1a0c9e5b`。对应 [正式家户与可复用外观方案](R2-HOUSEHOLD-LIFE-AND-REUSABLE-LOOK-PROPOSAL.md)、[真实日常与人口长期闭环](R2-RESIDENT-DAILY-LIFE-AND-POPULATION-PROPOSAL.md)、[居民角色作者索引](R2-REGIONAL-RESIDENT-LIFE.md)、[D1–D6 用户原裁决](CR-DRAFT-NPC-LOOK.md#1-用户已裁的六项不在本草案重新讨论)。本表从当前真实源码提取旧定义与 R2 角色字符串，便于作者逐一认人、核原画和正式主线资格。不是新人物名单、活体注册、角色安排、出生/性别/家族认定、真实图册、代码、运行或美术验收；原任务板 61/9 不改。不在这里重新询问已决定 D1–D6。

> #1156 `d8bcc3b5` 源码复核补记：D2 既有整图技术接线已可逐项对照；仅更新下列技术来源，绝不替作者确证原作品、人物本人、性别、阶段、D3 资格或视觉验收。用户已暂停美术，保留原图/原渲染不改。

## 一、填表口径

- **旧定义键不等于永久人物。** V1 19 席位由原生脑驱动，16 故事定义另供静态接触与原个人主线；35 个显示/对话条目不是 35 个真实活体。原 19 席位可以有前任、后任；旧姓名/席位键不能给另一个人原脸、家系、原任务或库存。当前 per-room 原活帽24、19 原人时原 kidSlots 5 不改，也不据本表扩成 35 或 9×24。
- **R2 角色作者候选不等于身份登记或现岗。** 22 岗卡/21 个作者人物字符串，老浆原东西磨同一字符串；其中17 个仅文字同名（9 原活名册＋8 静态），4 个无旧同字。对照只提供找原始作者材料的线索。#898 已批准的是晨曦四成人原私库首装源码，尚不提供四人性别/家庭/D3真登记或全部生活供给。河原原已选三人四岗需各自真同档当前证明；其余作者卡不以文字表启用。
- **D2 原 16 固定整图：源码技术映射已找到，原件本人仍待证。** [G79 原美术记录](GAME-VISION.md) 明记 16 位原故事居民；[旧整图接线](../client/src/stage/npc_art.ts#L2-L26) 明记 CR S1/D2=A、现仅 12 位自然站姿整图 ID，另 4 位尚缺自然站姿图。逐行比对实际 [原16 故事定义](../server/src/npc/story_npcs.ts)：技术候选集合正是该16，非凭数量碰巧推断。只把该旧现有整图接线和实际仓内版本填入 D2 一列；仍须作者确证该固定故事身份、原始原件与实际作品本人关系。不能据技术 ID、名字、服装或图片外貌推实际性别、阶段、谱系、家户或 D3 生育资格。其它角色的复用部件目录仍单独审核，不自动换既有脸。
- 表列 `作者本人键` 是待作者确证的稳定作品键；另由正式原生身份登记才能成为实际不可复用 personId。原件栏填“固定整图/非固定图/待证”及实际确证来源与版本（仅公开可列的来源，不写私密材料）。性别/阶段/D3 分列：不得借角色成年标签或原名猜；实际阶段另与真正当前持久记录核。谱系/家庭意愿仅填私下核验状态，不在公共仓列私有家谱、种子或本人详细隐私；未核等于不能作家庭准入。
- 作者可选择只核完成一位或一张，勿因缺证填默认值；表中“待证”全部是有意留空，不是“无性别”“未成年”“路人”或成年。家庭父母人选仍必须分别真实同意＋D1/D3＋谱系＋家具/食品＋实际同档容量；不在本表任意配对。第一真实家户不借原 #898 的四成人规定为任意可生；成长后代本人身份和 D3 再按原裁决核，不由画貌、职业、父母自动继承。

## 二、V1 原35定义的核对工作表

从 [原19 活定义](../server/src/npc/overworld_npcs.ts) 和 [原16 故事定义](../server/src/npc/story_npcs.ts) 保留原键/完整显示名。只列检索候选，不重新分配原作者人或篡改原定义；旧缓存、台词、位置、班表和图片都不充永久本人来源。下列 `S1 已接 PNG` 指 #1156 实际主干的 `assets/npc/<原键>.png` 和括号内 Git blob SHA 前8位（原文件元数据 256 高、108–135 宽）；`S1 待自然站` 指该路径在该提交实际 404、现旧图集回退，不表示原始 T 造型不可找或已经丢失。19 原活名册的原件本人仍待核，不推 D2 外的实际权限。

| 原键及显示名 | 原定义来源 | 作者本人键证 | D2 原画成员/确切文件版本证 | D1 性别来源 | D5 初始阶段来源 | D3 正式主线本人资格 |
|---|---|---|---|---|---|---|
| `npc_mayor` · 镇长·阿岭 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_carpenter` · 木匠·阿榫 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_smith` · 铁匠·炉生 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_cook` · 厨娘·桂姨 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_merchant` · 杂货商·钱串 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_alchemist` · 炼金师·墨瞳 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_farmer` · 农夫·禾子 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_fisher` · 渔夫·老浆 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_hermit` · 竹林隐士·清和 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_innkeeper` · 汤屋老板娘·樱子 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_miko` · 巫女·绯衣 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_captain` · 飞艇船长·云帆 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_caravan` · 商队头领·驼铃 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_tamer` · 驯兽师·阿蛮 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_ruins_guard` · 遗迹守卫·灰 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_scholar` · 考古学者·砚书 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_baker` · 糕点师·糖霜 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_miner` · 矿工·铁生 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_geologist` · 地质学家·岩心 | V1原19活名册 | 待证 | 待证 | 待证 | 待证 | 待证 |
| `npc_postman` · 邮差·鸽哨 | V1原故事静态/town | 待证 | S1 已接 PNG (5d9dc80d)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_painter` · 画师·阿绘 | V1原故事静态/town | 待证 | S1 已接 PNG (df8223fb)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_watchman` · 更夫·梆子 | V1原故事静态/town | 待证 | S1 已接 PNG (6a152722)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_shepherd` · 牧羊娃·团团 | V1原故事静态/meadow | 待证 | S1 已接 PNG (ac9120d5)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_meadow_keeper` · 祭坛看守·阿呆 | V1原故事静态/meadow | 待证 | S1 已接 PNG (b184759b)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_sluice` · 守闸人·闸伯 | V1原故事静态/valley | 待证 | S1 已接 PNG (255d5c07)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_flutist` · 笛手·竹哨 | V1原故事静态/bamboo | 待证 | S1 待自然站（当前路径404）；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_fox_cub` · 狐面小童·阿绯 | V1原故事静态/sakura | 待证 | S1 待自然站（当前路径404）；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_lamplighter` · 掌灯人·萤叔 | V1原故事静态/cavern | 待证 | S1 待自然站（当前路径404）；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_mushroom_girl` · 采菇人·蘑宝 | V1原故事静态/cavern | 待证 | S1 已接 PNG (a030adbe)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_hourglass` · 沙漏贩·沙沙 | V1原故事静态/oasis | 待证 | S1 待自然站（当前路径404）；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_cocoa` · 巧克力工匠·可可 | V1原故事静态/dessert | 待证 | S1 已接 PNG (60a75a91)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_gingerling` · 姜饼学徒·脆脆 | V1原故事静态/dessert | 待证 | S1 已接 PNG (6843c786)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_starpolisher` · 擦星工·闪闪 | V1原故事静态/skysea | 待证 | S1 已接 PNG (e99a6414)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_tick` · 钟表匠·嘀嗒 | V1原故事静态/ruins | 待证 | S1 已接 PNG (764f0ceb)；原件本人待证 | 待证 | 待证 | 待证 |
| `npc_lighthouse` · 守塔人·海叔 | V1原故事静态/islet | 待证 | S1 已接 PNG (76061611)；原件本人待证 | 待证 | 待证 | 待证 |

[旧客户端](../client/src/three/boot.ts#L1014-L1043) 按这 12 个 ID 异步加载相对路径 `npc/<id>.png`，整图线性采样加 mipmap；[立牌刷新](../client/src/three/boot.ts#L1593-L1627) 仅原图确实有货时替旧图集材质，其余仍走原图集；[构建配置](../vite.config.ts) 仅将实存 PNG 复制，目录空才按原检查失败，并不证明 16 张齐、已构建/安装或渲染合格。G79 也记录未就绪四张：笛手、狐面小童、沙漏贩、掌灯人，旧 T 字版本曾被从候选资产路径移走。本轮只核源码、原仓 PNG 文件存在与原 Git 版本，不看或重做图片、不运行构建/美术，不承诺这 12 张通过当前用户视觉要求。16 是原 S1 固定故事居民整图候选，不是 D3 正式主线成人资格；D3 与四人晨曦实际首户仍独立核。若已有图出自原版之外的真实原件，仍需原作者确证，不凭此表新增、换名或配对。

### 旧 V1 主线实际发布／收话线索（#1158 源码，非 D3 资格）

[旧主线排序](../server/src/npc/story_quests.ts#L119-L124) 以旧任务尾段 `main1..3/finale1..4` 识别；[旧65差事表](../server/src/npc/story_quest_data.ts) 有31条旧主线（9章各3及终章4），16个不同发布者恰好为[旧16故事定义](../server/src/npc/story_npcs.ts)，6个另有实际主线收话/收件的原活席位，合计22个不同旧 ID。本表记录实际源中的任务角色线索，和前面的 D2 原图技术映射独立；不填 D3 正式主线本人资格、不改变原个人任务或添角色。

| 旧原故事发布者 | 旧主线发布任务（ID 去掉共同 `quest_` 前缀） |
|---|---|
| `npc_postman` · 邮差·鸽哨 | finale_finale1 |
| `npc_painter` · 画师·阿绘 | town_main1、town_main3 |
| `npc_watchman` · 更夫·梆子 | town_main2、finale_finale2 |
| `npc_shepherd` · 牧羊娃·团团 | meadow_main1、meadow_main2 |
| `npc_meadow_keeper` · 祭坛看守·阿呆 | meadow_main3 |
| `npc_sluice` · 守闸人·闸伯 | valley_main1、valley_main2、valley_main3 |
| `npc_flutist` · 笛手·竹哨 | sakura_main1、sakura_main2 |
| `npc_fox_cub` · 狐面小童·阿绯 | sakura_main3 |
| `npc_lamplighter` · 掌灯人·萤叔 | cavern_main1 |
| `npc_mushroom_girl` · 采菇人·蘑宝 | cavern_main2、cavern_main3 |
| `npc_hourglass` · 沙漏贩·沙沙 | oasis_main1、oasis_main2、oasis_main3 |
| `npc_cocoa` · 巧克力工匠·可可 | dessert_main1 |
| `npc_gingerling` · 姜饼学徒·脆脆 | dessert_main2、dessert_main3 |
| `npc_starpolisher` · 擦星工·闪闪 | skysea_main1、skysea_main2、skysea_main3 |
| `npc_tick` · 钟表匠·嘀嗒 | ruins_main1、ruins_main2、ruins_main3、finale_finale3 |
| `npc_lighthouse` · 守塔人·海叔 | finale_finale4 |

| 原19活席位中的旧主线收话端（不重复计发布者） | 原收话任务 |
|---|---|
| `npc_mayor` · 镇长·阿岭 | town_main2、finale_finale1 |
| `npc_fisher` · 渔夫·老浆 | valley_main2 |
| `npc_captain` · 飞艇船长·云帆 | skysea_main2 |
| `npc_caravan` · 商队头领·驼铃 | oasis_main2 |
| `npc_ruins_guard` · 遗迹守卫·灰 | ruins_main2 |
| `npc_geologist` · 地质学家·岩心 | cavern_main3 |

剩余13原活席位不出现在这31条的 `giver/to`：`npc_carpenter`、`npc_smith`、`npc_cook`、`npc_merchant`、`npc_alchemist`、`npc_farmer`、`npc_hermit`、`npc_innkeeper`、`npc_miko`、`npc_tamer`、`npc_scholar`、`npc_baker`、`npc_miner`。这不认其为路人或不准生育；旧18条单件差事、R2 原章和角色、正式产品定义可以另有范围。[原生普通装配](../server/src/index.ts) 当前只把原19活定义送入原快脑，16故事发布者另供静态接触，所以不能直接把故事发布 ID 当可生育原生活体或删减旧真实 V1 配对池。所有作者本人键、实际性别、实际阶段、D3正式主线本人资格仍保持待证；实际同人、角色生效和正式主线资格独立核，不因任务发布、旧接话、作品固定图或角色任用自动成立。后代成年不继承别人的旧任务承诺，不合并或扣除任何玩家个人进度。本段不重新询问 D1–D6 或新增任何写者。

## 三、R2 21 个作者人物候选（22 岗）与旧名线索

从 [地域角色作者卡](../server/src/npc/r2_regional_resident_life_content.ts) 当前精确字符串和 [原角色注册](../server/src/npc/r2_resident_role_registry.ts) 取证。现默认真实注册仅低地角色计划；具体选定房间/身体/当值和实例独立核。本栏的 R2 author 字符串不是实际已批准永久人物键；名字相同只表示文本匹配。确认结果允许“同一人／不是同一人／未证”，真实同人才能绑定原作者人/原画；旧世界另保版本历史。老浆东西磨是两角色，不重复计算同一身份，不把同时在岗推成两具身体。

| R2 作者字符串 · 名字 | 原角色卡（现有字符串，不授任用） | V1 同名线索（不是别名） | 作者确证同人/永久作品键 | 原画绑定／D1、D5、D3 独立来源 |
|---|---|---|---|---|
| `r2-dawn-town-aling` · 阿岭 | `dawn-council-guide`（公所带路人） | `npc_mayor` · V1原19活名册 | 待证 | 待证 |
| `r2-dawn-town-asun` · 阿榫 | `dawn-woodwork-desk`（暖松坊木工） | `npc_carpenter` · V1原19活名册 | 待证 | 待证 |
| `r2-dawn-town-geshao` · 鸽哨 | `dawn-postal-monitor`（回声邮站交班人） | `npc_postman` · V1原故事静态/town | 待证 | 待证 |
| `r2-dawn-town-dengsui` · 灯穗 | `dawn-lamp-keeper`（东街归灯人） | 无同字候选 | 待证 | 待证 |
| `r2-creek-bay-qinggeng` · 青梗 | `workshop-guide`（溪湾工棚学徒） | 无同字候选 | 待证 | 待证 |
| `r2-creek-bay-zhabo` · 闸伯 | `upper-gate-lookout`（上闸观察员） | `npc_sluice` · V1原故事静态/valley | 待证 | 待证 |
| `r2-orchard-hezi` · 禾子 | `orchard-grain-keeper`（农仓留种人） | `npc_farmer` · V1原19活名册 | 待证 | 待证 |
| `r2-orchard-laojiang` · 老浆 | `west-mill-keeper`（西磨值台）／`east-mill-keeper`（东磨值台） | `npc_fisher` · V1原19活名册 | 待证 | 待证 |
| `r2-orchard-ferryman` · 渡工 | `ferry-receiver`（渡市陆侧保管人） | 无同字候选 | 待证 | 待证 |
| `r2-windpass-zhushao` · 竹哨 | `shelf-signal-attendant`（竹架读旗人） | `npc_flutist` · V1原故事静态/bamboo | 待证 | 待证 |
| `r2-windpass-feiyi` · 绯衣 | `bath-outer-shift-note`（外梯班单人） | `npc_miko` · V1原19活名册 | 待证 | 待证 |
| `r2-night-kiln-yingshu` · 萤叔 | `lamp-ring-attendant`（浅台灯廊领路人） | `npc_lamplighter` · V1原故事静态/cavern | 待证 | 待证 |
| `r2-night-kiln-tiesheng` · 铁生 | `manual-local-attendant`（排班局原册看守） | `npc_miner` · V1原19活名册 | 待证 | 待证 |
| `r2-salt-tide-shasha` · 沙沙 | `gauge-bank-attendant`（高岸潮尺记录人） | `npc_hourglass` · V1原故事静态/oasis | 待证 | 待证 |
| `r2-salt-tide-haishu` · 海叔 | `separate-logs-attendant`（邮站独立原联看守） | `npc_lighthouse` · V1原故事静态/islet | 待证 | 待证 |
| `r2-sugar-tide-keke` · 可可 | `cool-load-receiver`（阴棚收货看秤人） | `npc_cocoa` · V1原故事静态/dessert | 待证 | 待证 |
| `r2-sugar-tide-tangshuang` · 糖霜 | `oven-dry-lane-guide`（炉旁干路指路人） | `npc_baker` · V1原19活名册 | 待证 | 待证 |
| `r2-cloud-isles-yunfan` · 云帆 | `windward-dock-reader`（迎风站干边引导） | `npc_captain` · V1原19活名册 | 待证 | 待证 |
| `r2-cloud-isles-lanwei` · 岚维 | `lee-dock-reader`（背风站干边引导） | 无同字候选 | 待证 | 待证 |
| `r2-archive-yanshu` · 砚书 | `foyer-case-clerk`（前庭开案接待） | `npc_scholar` · V1原19活名册 | 待证 | 待证 |
| `r2-archive-dida` · 嘀嗒 | `relay-floor-observer`（南廊继电巡视员） | `npc_tick` · V1原故事静态/ruins | 待证 | 待证 |

灯穗不因掌灯等同萤叔，青梗不因工棚等同阿榫，渡工与岚维不因相同职务补写 V1 ID。中央历史签名、现代档案核验、任用、家庭、外观相互独立；砚书/嘀嗒不因本表变成新中央原柜任用或历史签发人。其它地区亦按各自原职责和当前授权，不能从同名或亲属推权。

## 四、完成作者交件的下一条真正依赖（仍无挂载）

1. 已知 S1 技术候选及 12 实存 PNG 原仓版本，仍须在实际持有的原始作品中逐位确认原作者本人及固定原画版本、平面朝向与合法出处；另 4 位待自然站姿补图但美术目前暂停。未知原始作品、性别或实际本人仍暂空，不补生成；其它生成角色按已审 2.5D/Q版可复用模块组合提案单独走目录和资产审查。缺画绝不阻止已合法出生，也不把别阶段图当年龄事实。
2. 将 R2 author 字符串与 V1 候选逐人核同作者本人；不确定就保两个互不授予权的来源，不能把同名当同一个真人或把原席位新任变成旧人。真实确证作者 sex、阶段与独立正式主线资格后才能构成 D1/D3/D5 的基础；实际生命周期靠未来所选真实持久记录，而非表格。
3. 一位作者确证的成人仍需同一真实当前所在房、真实唯一身体、实际已批准日程/原“人”而非职位，以及实际可用住所、床、食品和本人独立愿意。家系闭包与生命事件证据、任用版本、家具/食物权私下独立核；未知祖辈、同一或半同胞、资格缺证不作配对。原家户提案的 1/3 日、7 日冷却只是待选建议，不因填这张表生效。后代不自动进入旧双亲池或角色注册。
4. 纸面身份表只是准备，真实唯一名册版、冷/热同人证明、岗位/日常、正式家庭 writer、公开外观协议仍另行明确批准及复核。不测试、不安装、不增加公开入口或固定任务、不以本表直接写 DB 或 API、不美术。本表只补实际 S1 技术路径/仓内文件元数据，未编造原始作品或填写任何实际 author personId、性别、家谱、父母配对或任用；不修改资产。
