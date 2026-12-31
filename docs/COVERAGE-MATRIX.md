# 导出覆盖矩阵(工具 + 台账)

> **口径的正解在 `scripts/coverage-matrix.ts`,不在本文。**
> 本文只承载三件事,且这三块**由工具生成**(手改会被 `--check` 报红):
>
> ```text
> §1 三档统计      STATS   —— 可被代码算出来的数,这里只许是抄件
> §2 待处置清单    ROWS    —— 「文件:符号」逐条,状态列**由人填**
> §3 导出普查      CENSUS  —— 逐符号一行;「新增/消失的导出必须红」靠它
> ```
>
> 其余章节(§0 / §4 / §5 / §6)是人写的:判据的由来、结论、接线改法、已知边界。`--write` 不碰它们。

## 0 这个工具要解决的病

```text
上一轮(第十轮)把 server/src 的导出分成三档,结论只活在一台机器的 scratch 目录里。
⇒ 「覆盖如何」这个事实**没有可复算的来源**:
   · 数字是抄件,谁都不许再算一遍(算出来也对不上,因为口径没落到代码里);
   · 新加一个导出**不会**让任何东西绿→红 ⇒ 欠账只增不减,且没人知道增了。
⇒ 故本轮的产物不是「一份报告」,而是**判据(代码)+ 台账(可被比对)**。
```

复算命令:

```bash
node scripts/coverage-matrix.ts            # 可读表(人读;含 symbol-only 全列 + none∧生产引用的前 60 条)
node scripts/coverage-matrix.ts --json     # 机读:整份 MatrixReport
node scripts/coverage-matrix.ts --check    # 台账 vs 实测;不一致 exit 1,并**点名**哪一条
node scripts/coverage-matrix.ts --write    # 重写 §1/§2/§3 三块(保留人填的状态列)
```

`--check` 只校验两件事:**清单与实测一致**、**状态列写法合法**。
它**不判断**你填的理由对不对 —— 那要求推断意图(属本仓分水岭的另一侧)。

## 1 三档统计

三档判据的**定义**在 `scripts/coverage-matrix.ts` 文件头(含优先级与边界),这里只抄结果:

<!-- GEN:STATS:BEGIN -->
total = 4344
behavior = 2004
symbol-only = 31
none = 2309
none-prodref-positive = 1120
none-prodref-zero = 1189
src-files = 331
<!-- GEN:STATS:END -->

读法:

```text
behavior     = 该符号在 tests/*.test.ts 里**出现在代码位**,且满足下列之一:
               B1 同一行含断言调用(eq( / ok( / near( / inRange( / throws)
               B2 该出现落在某个 test(...) 用例体内,且该用例体内同行或其后含断言调用
               ⇒ 「被真调用且断言到」的**上界**(见 §6 边界 1)
symbol-only  = 只出现在**字符串或正则字面量**里,且该行是「取文本的实参」
               (.includes( / readCode( / .test( / .match( / .exec( / .search( / …)
               ⇒ 即:符号名只被**当文本比对**,没有被调用
none         = 其余(含:只在注释里;只在字符串里但那一行不是取文本的实参)
```

`none` 还要再分两类,因为**处置完全不同**:

```text
none-prodref-positive  仍被生产引用 ⇒ 属**真欠账**:有调用者、零直调判据
none-prodref-zero      连生产引用也没有 ⇒ 多是"本文件内部用"或"契约先行"
```

## 2 待处置清单(状态列由人填)

**入清单的条件(可复算)**:`tier = symbol-only` **或** (`tier = none` ∧ 生产引用 > 0)。

状态列只允许三种写法(`--check` 校验**写法**,不校验理由内容):

```text
待补              默认值 —— 还没人处置
已补(判据名)      已补上真判据;括号里必须写**哪条判据**(如 `已补(WS-07 H11)`)
无需(理由)        确实不需要直调判据;括号里必须写**为什么**(如 `无需(类型导出,运行时不可断言)`)
```

⚠️ 两条纪律:

1. **清单变短是唯一的"完成"形式**。填 `已补(...)` 不会让它消失 ——
   只有把真判据补进去、`tier` 变成 `behavior` 之后,`--write` 才会把它移出清单
   (`--check` 会先红一次,报「多登记 1 条(实测已不属待处置)」)⇒ 这就是"完成"的判据。
2. **不要把 `待补` 改成 `无需` 来消红**。`无需` 是"我知道它不需要",不是"我不想做";
   两者的区别**只有理由写不写得出来**能体现 —— 工具不会替你判断,评审会。

<!-- GEN:ROWS:BEGIN -->
| # | 文件:符号 | 类型 | 生产引用 | 状态 |
| --: | --- | --- | --: | --- |
| 1 | `server/src/combat/cooking.ts:PIZZA_OVEN_ID` | value | 9 | 待补 |
| 2 | `server/src/combat/cooking.ts:extinguishStation` | value | 2 | 无需(判据即接线:WS-FND-118 FND118-9 断言 world_sim 真调它,对象是"谁调它") |
| 3 | `server/src/combat/damage.ts:DamageResult` | type | 17 | 无需(类型导出:无可断言的运行时行为,只作类型标注位) |
| 4 | `server/src/combat/live_bubble.ts:isTrapped` | value | 7 | 待补 |
| 5 | `server/src/index.ts:errorText` | value | 0 | 待补 |
| 6 | `server/src/mobs/behaviors.ts:DamageResult` | type | 17 | 无需(类型导出:无可断言的运行时行为,只作类型标注位) |
| 7 | `server/src/mobs/behaviors.ts:TAMEABLE_AI_IDS` | value | 0 | 待补 |
| 8 | `server/src/mobs/behaviors.ts:WorldPlayer` | type | 12 | 待补 |
| 9 | `server/src/net/actions/breed_tame.ts:PetEntry` | type | 0 | 待补 |
| 10 | `server/src/net/actions/gather.ts:GATHER_RADIUS` | value | 0 | 待补 |
| 11 | `server/src/net/actions/not-implemented.ts:notImplemented` | value | 13 | 无需(WS-FND-38 断言该登记行的依据文本含 notImplemented( —— 判登记与源码一致) |
| 12 | `server/src/net/actions/npc_talk.ts:NpcStoryMarks` | type | 2 | 待补 |
| 13 | `server/src/net/actions/npc_talk.ts:npcStoryMarksOf` | value | 2 | 待补 |
| 14 | `server/src/net/actions/open_chest.ts:forgetChests` | value | 4 | 待补 |
| 15 | `server/src/net/actions/place_automation.ts:forgetPlacements` | value | 4 | 待补 |
| 16 | `server/src/net/anticheat.ts:Verdict` | type | 3 | 待补 |
| 17 | `server/src/net/room.ts:RoomRuntimeOptions` | type | 11 | 待补 |
| 18 | `server/src/net/ws_server.ts:HelloFrame` | type | 2 | 待补 |
| 19 | `server/src/net/ws_server.ts:WsConn` | type | 0 | 待补 |
| 20 | `server/src/net/ws_server.ts:WsRoomLike` | type | 0 | 待补 |
| 21 | `server/src/net/ws_server.ts:WsServerHandle` | type | 0 | 待补 |
| 22 | `server/src/net/ws_server.ts:startWsServer` | value | 3 | 待补 |
| 23 | `server/src/npc/bounty_port.ts:BountyAcceptReason` | type | 4 | 待补 |
| 24 | `server/src/npc/bounty_port.ts:BountyHostPort` | type | 7 | 待补 |
| 25 | `server/src/npc/bounty_port.ts:BountyTurnInReason` | type | 2 | 待补 |
| 26 | `server/src/npc/npc_breed.ts:OriginalBornExitProjection` | type | 9 | 待补 |
| 27 | `server/src/npc/npc_life.ts:CommittedOrdinarySeatXp` | type | 8 | 待补 |
| 28 | `server/src/npc/npc_life.ts:LifeBeatResult` | type | 0 | 待补 |
| 29 | `server/src/npc/npc_life.ts:SuccessionRecord` | type | 0 | 待补 |
| 30 | `server/src/party/actions.ts:gateCrownKnock` | value | 2 | 无需(WS-FND-120 断言生产源码里出现 gateCrownKnock( —— 判接线) |
| 31 | `server/src/quests/mainline_wiring.ts:attachMainline` | value | 2 | 待补 |
| 32 | `server/src/alchemy/assembly.ts:AlchemyDrainReport` | type | 2 | 待补 |
| 33 | `server/src/alchemy/assembly.ts:alchemySummary` | value | 2 | 待补 |
| 34 | `server/src/alchemy/assembly.ts:assembleAlchemy` | value | 2 | 待补 |
| 35 | `server/src/alchemy/assembly.ts:beginSqliteAlchemyShutdown` | value | 2 | 待补 |
| 36 | `server/src/alchemy/attributes.ts:NormalSpec` | type | 1 | 待补 |
| 37 | `server/src/alchemy/attributes.ts:PowerMeanBreakdown` | type | 1 | 待补 |
| 38 | `server/src/alchemy/attributes.ts:QualityBreakdown` | type | 1 | 待补 |
| 39 | `server/src/alchemy/attributes.ts:ReactionHit` | type | 1 | 待补 |
| 40 | `server/src/alchemy/attributes.ts:ReactionRule` | type | 1 | 待补 |
| 41 | `server/src/alchemy/attributes.ts:RollBreakdown` | type | 1 | 待补 |
| 42 | `server/src/alchemy/attributes.ts:RollOutcome` | type | 4 | 待补 |
| 43 | `server/src/alchemy/attributes.ts:RollRequest` | type | 1 | 待补 |
| 44 | `server/src/alchemy/attributes.ts:SliceBreakdown` | type | 1 | 待补 |
| 45 | `server/src/alchemy/attributes.ts:WEIGHT_SUM_TOLERANCE` | value | 3 | 待补 |
| 46 | `server/src/alchemy/cache.ts:BuildRowInput` | type | 1 | 待补 |
| 47 | `server/src/alchemy/cache.ts:CacheEntry` | type | 1 | 待补 |
| 48 | `server/src/alchemy/cache.ts:CacheStats` | type | 3 | 待补 |
| 49 | `server/src/alchemy/cache.ts:DEFAULT_DISCOVERER` | value | 3 | 待补 |
| 50 | `server/src/alchemy/cache.ts:LlmClient` | type | 7 | 待补 |
| 51 | `server/src/alchemy/cache.ts:RecipeCache` | value | 3 | 待补 |
| 52 | `server/src/alchemy/cache.ts:RecipeCacheOptions` | type | 1 | 待补 |
| 53 | `server/src/alchemy/cache.ts:RecipeKey` | type | 9 | 待补 |
| 54 | `server/src/alchemy/cache.ts:RecipeStore` | type | 16 | 待补 |
| 55 | `server/src/alchemy/cache.ts:SQL_BUMP_COUNT` | value | 3 | 待补 |
| 56 | `server/src/alchemy/cache.ts:SQL_GET_RECIPE` | value | 3 | 待补 |
| 57 | `server/src/alchemy/cache.ts:SQL_TOP_GALLERY` | value | 1 | 待补 |
| 58 | `server/src/alchemy/cache.ts:StubLlmOptions` | type | 1 | 待补 |
| 59 | `server/src/alchemy/cache.ts:emptyStats` | value | 1 | 待补 |
| 60 | `server/src/alchemy/degrade.ts:ColorTriple` | type | 1 | 待补 |
| 61 | `server/src/alchemy/degrade.ts:DegradeRequest` | type | 1 | 待补 |
| 62 | `server/src/alchemy/degrade.ts:DegradeResult` | type | 1 | 待补 |
| 63 | `server/src/alchemy/degrade.ts:NameParts` | type | 1 | 待补 |
| 64 | `server/src/alchemy/degrade.ts:PromptMaterialLike` | type | 3 | 待补 |
| 65 | `server/src/alchemy/degrade.ts:SILHOUETTE_NOUN` | value | 1 | 待补 |
| 66 | `server/src/alchemy/degrade.ts:SILHOUETTE_WEIGHTS` | value | 1 | 待补 |
| 67 | `server/src/alchemy/degrade.ts:SilhouetteRule` | type | 1 | 待补 |
| 68 | `server/src/alchemy/forge_jobs.ts:ForgeDiscoveryState` | type | 4 | 待补 |
| 69 | `server/src/alchemy/forge_jobs.ts:ForgeRoute` | type | 3 | 待补 |
| 70 | `server/src/alchemy/forge_jobs.ts:createForgeJobBook` | value | 2 | 待补 |
| 71 | `server/src/alchemy/forge_jobs.ts:createForgeRoute` | value | 2 | 待补 |
| 72 | `server/src/alchemy/gate.ts:AffinityBreakdown` | type | 1 | 待补 |
| 73 | `server/src/alchemy/gate.ts:DEW_RELEASE_QUALITY_PENALTY` | value | 1 | 待补 |
| 74 | `server/src/alchemy/gate.ts:DewRelease` | type | 1 | 待补 |
| 75 | `server/src/alchemy/gate.ts:GateCode` | type | 1 | 待补 |
| 76 | `server/src/alchemy/gate.ts:GateRequest` | type | 1 | 待补 |
| 77 | `server/src/alchemy/gate.ts:GateResult` | type | 7 | 待补 |
| 78 | `server/src/alchemy/gate.ts:REJECT_SUBJECT` | value | 1 | 待补 |
| 79 | `server/src/alchemy/gate.ts:S_LOGIC_BASE` | value | 2 | 待补 |
| 80 | `server/src/alchemy/gate.ts:S_LOGIC_SPAN` | value | 2 | 待补 |
| 81 | `server/src/alchemy/gate.ts:clampNum` | value | 7 | 待补 |
| 82 | `server/src/alchemy/gate.ts:isCarrierTag` | value | 2 | 待补 |
| 83 | `server/src/alchemy/gate.ts:isMechanicTag` | value | 2 | 待补 |
| 84 | `server/src/alchemy/http_llm.ts:LlmClientFromEnv` | type | 2 | 待补 |
| 85 | `server/src/alchemy/http_llm.ts:llmClientFromEnv` | value | 2 | 待补 |
| 86 | `server/src/alchemy/index.ts:AlchemyService` | type | 8 | 待补 |
| 87 | `server/src/alchemy/index.ts:ForgeResult` | type | 5 | 待补 |
| 88 | `server/src/alchemy/index.ts:createAlchemyService` | value | 4 | 待补 |
| 89 | `server/src/alchemy/materials.ts:MaterialInfo` | type | 9 | 待补 |
| 90 | `server/src/alchemy/materials.ts:MaterialResolver` | type | 14 | 待补 |
| 91 | `server/src/alchemy/pixel_icon.ts:CanvasTexturePayload` | type | 1 | 待补 |
| 92 | `server/src/alchemy/pixel_icon.ts:IconBuildResult` | type | 3 | 待补 |
| 93 | `server/src/alchemy/pixel_icon.ts:PALETTE_CHAR` | value | 8 | 待补 |
| 94 | `server/src/alchemy/pixel_icon.ts:PALETTE_KEYS` | value | 3 | 待补 |
| 95 | `server/src/alchemy/pixel_icon.ts:PALETTE_MEANING` | value | 1 | 待补 |
| 96 | `server/src/alchemy/pixel_icon.ts:PixelMatrixCheck` | type | 3 | 待补 |
| 97 | `server/src/alchemy/pixel_icon.ts:PixelMatrixProblem` | type | 1 | 待补 |
| 98 | `server/src/alchemy/pixel_icon.ts:RasterResult` | type | 1 | 待补 |
| 99 | `server/src/alchemy/pixel_icon.ts:Rgba` | type | 4 | 待补 |
| 100 | `server/src/alchemy/pixel_icon.ts:TEXTURE_PIXEL_RATIO` | value | 1 | 待补 |
| 101 | `server/src/alchemy/pixel_icon.ts:normalizeHexColor` | value | 2 | 待补 |
| 102 | `server/src/alchemy/pixel_icon.ts:parseHexColor` | value | 7 | 待补 |
| 103 | `server/src/alchemy/prompt.ts:BuildUserPromptOptions` | type | 1 | 待补 |
| 104 | `server/src/alchemy/prompt.ts:FewShot` | type | 1 | 待补 |
| 105 | `server/src/alchemy/prompt.ts:MAX_LORE_LEN` | value | 1 | 待补 |
| 106 | `server/src/alchemy/prompt.ts:MIN_ITEM_NAME_LEN` | value | 1 | 待补 |
| 107 | `server/src/alchemy/prompt.ts:MIN_LORE_LEN` | value | 1 | 待补 |
| 108 | `server/src/alchemy/prompt.ts:MechanicCorrection` | type | 1 | 待补 |
| 109 | `server/src/alchemy/prompt.ts:PromptMaterial` | type | 6 | 待补 |
| 110 | `server/src/alchemy/prompt.ts:SCHEMA_INVARIANTS` | value | 1 | 待补 |
| 111 | `server/src/alchemy/prompt.ts:ValidationIssue` | type | 1 | 待补 |
| 112 | `server/src/alchemy/prompt.ts:ValidationResult` | type | 1 | 待补 |
| 113 | `server/src/alchemy/prompt.ts:buildCounterExampleMessages` | value | 2 | 待补 |
| 114 | `server/src/alchemy/prompt.ts:buildFewShotMessages` | value | 3 | 待补 |
| 115 | `server/src/alchemy/prompt.ts:describeMaterials` | value | 1 | 待补 |
| 116 | `server/src/alchemy/r2_generated_recipe_policy.ts:R2ReviewedRecipe` | type | 3 | 待补 |
| 117 | `server/src/alchemy/r2_generated_recipe_policy.ts:R2_RECIPE_MATERIALS` | value | 7 | 待补 |
| 118 | `server/src/auth/original_local_account_http.ts:LocalAccountHttpController` | type | 17 | 待补 |
| 119 | `server/src/auth/original_local_account_http.ts:configureLocalAccountHttp` | value | 3 | 待补 |
| 120 | `server/src/auth/original_local_account_http.ts:isLocalAccountControllerOf` | value | 8 | 待补 |
| 121 | `server/src/auth/original_local_account_http_turn.ts:OriginalLocalAccountRequestTurn` | type | 3 | 待补 |
| 122 | `server/src/auth/original_local_account_http_turn.ts:originalLocalAccountRequestIsCurrent` | value | 3 | 待补 |
| 123 | `server/src/auth/original_local_account_http_turn.ts:pinOriginalLocalAccountRequestTurn` | value | 2 | 待补 |
| 124 | `server/src/auth/original_local_accounts.ts:LocalAccountAuthenticator` | type | 23 | 待补 |
| 125 | `server/src/auth/original_local_accounts.ts:LocalAccountObservation` | type | 4 | 待补 |
| 126 | `server/src/auth/original_local_accounts.ts:LocalAccountPrincipal` | type | 2 | 待补 |
| 127 | `server/src/auth/original_local_accounts.ts:LocalAuthSession` | type | 18 | 待补 |
| 128 | `server/src/auth/original_local_accounts.ts:LocalCharacterCustody` | type | 2 | 待补 |
| 129 | `server/src/auth/original_local_accounts.ts:isOriginalLocalAccountAuthenticator` | value | 9 | 待补 |
| 130 | `server/src/auth/r2_lowlands_direct_tls_observation.ts:isOriginalDirectTlsHttp1Socket` | value | 31 | 待补 |
| 131 | `server/src/bosses/breaks.ts:BreakResult` | type | 4 | 待补 |
| 132 | `server/src/bosses/ordinary_meadow_bobo_first_ring.ts:OrdinaryMeadowBoboP1Timeline` | value | 4 | 待补 |
| 133 | `server/src/bosses/phases.ts:BREAK_CRIT_BONUS` | value | 2 | 待补 |
| 134 | `server/src/bosses/phases.ts:BossClone` | type | 5 | 待补 |
| 135 | `server/src/bosses/raid.ts:LootOrb` | type | 2 | 待补 |
| 136 | `server/src/bosses/raid.ts:OfferingPort` | type | 6 | 待补 |
| 137 | `server/src/bosses/raid.ts:SummonWithOfferingRequest` | type | 4 | 待补 |
| 138 | `server/src/bosses/raid.ts:SummonWithOfferingResult` | type | 4 | 待补 |
| 139 | `server/src/bosses/runtime.ts:BossSnapshot` | type | 2 | 待补 |
| 140 | `server/src/build/autotile.ts:isDoor` | value | 6 | 待补 |
| 141 | `server/src/build/autotile.ts:isRoof` | value | 2 | 待补 |
| 142 | `server/src/build/autotile.ts:isWall` | value | 1 | 待补 |
| 143 | `server/src/build/autotile.ts:isWindow` | value | 5 | 待补 |
| 144 | `server/src/build/blueprint.ts:BlueprintCell` | type | 3 | 待补 |
| 145 | `server/src/build/blueprint.ts:EncodeStats` | type | 5 | 待补 |
| 146 | `server/src/build/grid.ts:DIR_DX` | value | 10 | 待补 |
| 147 | `server/src/build/grid.ts:DIR_DY` | value | 10 | 待补 |
| 148 | `server/src/build/grid.ts:TileGridLike` | type | 21 | 待补 |
| 149 | `server/src/build/rooms.ts:RoomIdentity` | type | 4 | 待补 |
| 150 | `server/src/combat/cooking.ts:BIG_SHOVEL_ID` | value | 2 | 待补 |
| 151 | `server/src/combat/cooking.ts:EXTINGUISH_RADIUS` | value | 6 | 待补 |
| 152 | `server/src/combat/cooking.ts:KitchenState` | type | 3 | 待补 |
| 153 | `server/src/combat/cooking.ts:createKitchenState` | value | 2 | 待补 |
| 154 | `server/src/combat/cooking.ts:feedStation` | value | 3 | 待补 |
| 155 | `server/src/combat/cooking.ts:tryCook` | value | 2 | 待补 |
| 156 | `server/src/combat/damage.ts:AttackInput` | type | 1 | 待补 |
| 157 | `server/src/combat/damage.ts:ComboState` | type | 3 | 待补 |
| 158 | `server/src/combat/damage.ts:DEFAULT_UNARMED_KNOCKBACK` | value | 2 | 待补 |
| 159 | `server/src/combat/damage.ts:DotTask` | type | 3 | 待补 |
| 160 | `server/src/combat/damage.ts:HIT_KNOCKBACK_DAMAGE_PER_CELL` | value | 2 | 待补 |
| 161 | `server/src/combat/damage.ts:HIT_KNOCKBACK_MASS_REF` | value | 2 | 待补 |
| 162 | `server/src/combat/live_bubble.ts:LiveBubbleState` | type | 3 | 待补 |
| 163 | `server/src/combat/progression.ts:PlayerProgress` | type | 11 | 待补 |
| 164 | `server/src/combat/progression.ts:ShareResult` | type | 4 | 待补 |
| 165 | `server/src/combat/revive.ts:MANUAL_REVIVE_INVULN` | value | 3 | 待补 |
| 166 | `server/src/combat/revive.ts:ReviveResult` | type | 5 | 待补 |
| 167 | `server/src/combat/revive.ts:flagReviveHealth` | value | 2 | 待补 |
| 168 | `server/src/combat/vitals.ts:BLIND_VIEW_MUL` | value | 2 | 待补 |
| 169 | `server/src/combat/vitals.ts:ELEMENT_RESIST_NEUTRAL` | value | 2 | 待补 |
| 170 | `server/src/combat/vitals.ts:MobHitResult` | type | 3 | 待补 |
| 171 | `server/src/combat/vitals.ts:PendingStrike` | type | 4 | 待补 |
| 172 | `server/src/combat/vitals.ts:PlayerVitals` | type | 10 | 待补 |
| 173 | `server/src/combat/weapons.ts:CONSUMABLE_BY_ID` | value | 2 | 待补 |
| 174 | `server/src/combat/weapons.ts:CombatantStats` | type | 3 | 待补 |
| 175 | `server/src/combat/weapons.ts:ConsumableKind` | value | 2 | 待补 |
| 176 | `server/src/combat/weapons.ts:DamageType` | value | 2 | 待补 |
| 177 | `server/src/combat/weapons.ts:SkillDef` | type | 11 | 待补 |
| 178 | `server/src/combat/weapons.ts:WeaponDef` | type | 4 | 待补 |
| 179 | `server/src/combat/weapons.ts:sanitizeComboMul` | value | 2 | 待补 |
| 180 | `server/src/combat/weapons.ts:sanitizeMul` | value | 5 | 待补 |
| 181 | `server/src/combat/wiring_ledger.ts:CombatWiringRow` | type | 2 | 待补 |
| 182 | `server/src/content/registry.ts:ContentFingerprints` | type | 2 | 待补 |
| 183 | `server/src/coop/rush_order.ts:Clock` | type | 31 | 待补 |
| 184 | `server/src/coop/rush_order.ts:Rng` | type | 9 | 待补 |
| 185 | `server/src/coop/rush_order.ts:RushOrderSession` | type | 6 | 待补 |
| 186 | `server/src/coop/rush_order.ts:RushOrderState` | type | 3 | 待补 |
| 187 | `server/src/coop/rush_order.ts:RushSessionSettlement` | type | 4 | 待补 |
| 188 | `server/src/db/driver.sqlite.ts:FormalOriginalFileProof` | type | 24 | 待补 |
| 189 | `server/src/db/driver.sqlite.ts:FreshK8T1DryAllocation` | type | 2 | 待补 |
| 190 | `server/src/db/driver.sqlite.ts:FreshOriginalFormalLowlandsFile` | type | 8 | 待补 |
| 191 | `server/src/db/driver.sqlite.ts:FreshOriginalOrdinaryPlayAllocation` | type | 3 | 待补 |
| 192 | `server/src/db/driver.sqlite.ts:FreshR2CreekPairAllocation` | type | 2 | 待补 |
| 193 | `server/src/db/driver.sqlite.ts:FreshR2DawnResidentAllocation` | type | 2 | 待补 |
| 194 | `server/src/db/driver.sqlite.ts:FreshR2TerrainAllocation` | type | 8 | 待补 |
| 195 | `server/src/db/driver.sqlite.ts:OriginalOrdinaryPlayWriterLease` | type | 3 | 待补 |
| 196 | `server/src/db/driver.sqlite.ts:OriginalOrdinaryPlayWriterView` | type | 8 | 待补 |
| 197 | `server/src/db/driver.sqlite.ts:R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER` | value | 8 | 待补 |
| 198 | `server/src/db/driver.sqlite.ts:R2_PRIVATE_DAWN_RESIDENTS_EDITION` | value | 4 | 待补 |
| 199 | `server/src/db/driver.sqlite.ts:R2_PRIVATE_REGIONAL_WORKSHOP_MARKER` | value | 21 | 待补 |
| 200 | `server/src/db/driver.sqlite.ts:allocateFreshOriginalCreekKilnSouthNativeSqlite` | value | 2 | 待补 |
| 201 | `server/src/db/driver.sqlite.ts:allocateFreshOriginalOrchardChapterNativeSqlite` | value | 2 | 待补 |
| 202 | `server/src/db/driver.sqlite.ts:allocateFreshOriginalOrdinaryPlaySqlite` | value | 2 | 待补 |
| 203 | `server/src/db/driver.sqlite.ts:assertNotK8T1DryAllocationForOldLowlands` | value | 12 | 待补 |
| 204 | `server/src/db/driver.sqlite.ts:assertOrdinaryR2RegionalDb` | value | 5 | 待补 |
| 205 | `server/src/db/driver.sqlite.ts:canFenceOriginalOrdinaryNpcJamConnection` | value | 19 | 待补 |
| 206 | `server/src/db/driver.sqlite.ts:claimFreshOriginalFormalLowlandsFile` | value | 2 | 待补 |
| 207 | `server/src/db/driver.sqlite.ts:claimFreshR2CreekPairAllocation` | value | 2 | 待补 |
| 208 | `server/src/db/driver.sqlite.ts:claimFreshR2DawnResidentAllocation` | value | 2 | 待补 |
| 209 | `server/src/db/driver.sqlite.ts:claimFreshR2TerrainAllocation` | value | 4 | 待补 |
| 210 | `server/src/db/driver.sqlite.ts:claimMountedOriginalOrdinaryPlayWriter` | value | 2 | 待补 |
| 211 | `server/src/db/driver.sqlite.ts:fenceOriginalOrdinaryNpcJamConnection` | value | 17 | 待补 |
| 212 | `server/src/db/driver.sqlite.ts:hasOriginalNodeSqliteAdapter` | value | 110 | 待补 |
| 213 | `server/src/db/driver.sqlite.ts:isOriginalFormalD2NativeRaw` | value | 31 | 待补 |
| 214 | `server/src/db/driver.sqlite.ts:isOriginalFormalD2SelectedRaw` | value | 28 | 待补 |
| 215 | `server/src/db/driver.sqlite.ts:isOriginalOrchardPrivateNativeRaw` | value | 14 | 待补 |
| 216 | `server/src/db/driver.sqlite.ts:isPrivateFreshDawnResidentSource` | value | 4 | 待补 |
| 217 | `server/src/db/driver.sqlite.ts:isV1SwordNativeDb` | value | 10 | 待补 |
| 218 | `server/src/db/driver.sqlite.ts:mustHoldOriginalFormalLowlandsOutsideService` | value | 8 | 待补 |
| 219 | `server/src/db/driver.sqlite.ts:openOriginalOrchardPrivateNativeRoot` | value | 2 | 待补 |
| 220 | `server/src/db/driver.sqlite.ts:openPrivateSwordNodeSqlite` | value | 2 | 待补 |
| 221 | `server/src/db/driver.sqlite.ts:originalFormalClaimIsCurrent` | value | 19 | 待补 |
| 222 | `server/src/db/driver.sqlite.ts:originalOrdinaryManagedSqlScope` | value | 24 | 待补 |
| 223 | `server/src/db/driver.sqlite.ts:originalOrdinaryPlayFormationIsCurrent` | value | 3 | 待补 |
| 224 | `server/src/db/driver.sqlite.ts:pinClaimedOriginalFormalLowlandsScope` | value | 4 | 待补 |
| 225 | `server/src/db/driver.sqlite.ts:pinFreshK8T1DryAllocationRead` | value | 2 | 待补 |
| 226 | `server/src/db/driver.sqlite.ts:pinOriginalOrdinaryWriter` | value | 3 | 待补 |
| 227 | `server/src/db/driver.sqlite.ts:readOriginalNodeSqliteNativeTransactionActive` | value | 177 | 待补 |
| 228 | `server/src/db/livingworld_lazy_store.ts:carryOriginalLivingBountyRead` | value | 2 | 待补 |
| 229 | `server/src/db/livingworld_lazy_store.ts:isLazyLivingWorldStoreOf` | value | 17 | 待补 |
| 230 | `server/src/db/livingworld_lazy_store.ts:matchesOriginalLivingBountyRead` | value | 3 | 待补 |
| 231 | `server/src/db/livingworld_lazy_store.ts:originalNativeLivingBountyOwnCold` | value | 2 | 待补 |
| 232 | `server/src/db/livingworld_lazy_store.ts:originalNativeLivingBountyRead` | value | 3 | 待补 |
| 233 | `server/src/db/livingworld_native_bounty_read.ts:NativeBountyKey` | type | 2 | 待补 |
| 234 | `server/src/db/livingworld_native_bounty_read.ts:NativeBountyRead` | type | 9 | 待补 |
| 235 | `server/src/db/livingworld_native_bounty_read.ts:NativeBountyRows` | type | 3 | 待补 |
| 236 | `server/src/db/livingworld_native_bounty_read.ts:createNativeBountyRead` | value | 2 | 待补 |
| 237 | `server/src/db/livingworld_native_bounty_read.ts:packNativeBountyRows` | value | 4 | 待补 |
| 238 | `server/src/db/livingworld_sqlite_store.ts:SqliteLivingWorldStoreOptions` | type | 2 | 待补 |
| 239 | `server/src/db/livingworld_sqlite_store.ts:encodeOriginalLivingWorldNpcState` | value | 21 | 待补 |
| 240 | `server/src/db/livingworld_sqlite_store.ts:isSqliteLivingWorldStoreOf` | value | 4 | 待补 |
| 241 | `server/src/db/livingworld_sqlite_store.ts:openExistingOwnOrchardLivingWorldStore` | value | 2 | 待补 |
| 242 | `server/src/db/original_town_own_storage_ledger.ts:ORIGINAL_TOWN_STORAGE_GENERATION_EVENT_KIND` | value | 3 | 待补 |
| 243 | `server/src/db/original_town_own_storage_ledger.ts:ORIGINAL_TOWN_STORAGE_LEDGER_KEY` | value | 6 | 待补 |
| 244 | `server/src/db/original_town_own_storage_ledger.ts:OriginalTownStorageBasis` | type | 5 | 待补 |
| 245 | `server/src/db/original_town_own_storage_ledger.ts:OriginalTownStorageField` | type | 3 | 待补 |
| 246 | `server/src/db/original_town_own_storage_ledger.ts:OriginalTownStorageGeneration` | type | 2 | 待补 |
| 247 | `server/src/db/original_town_own_storage_ledger.ts:OriginalTownStorageWire` | type | 3 | 待补 |
| 248 | `server/src/db/original_town_own_storage_ledger.ts:draftOriginalTownStorageTransfer` | value | 4 | 待补 |
| 249 | `server/src/db/original_town_own_storage_ledger.ts:emptyOriginalTownStorage` | value | 2 | 待补 |
| 250 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStorageField` | value | 10 | 待补 |
| 251 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStorageFieldMatches` | value | 3 | 待补 |
| 252 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStorageForBasis` | value | 3 | 待补 |
| 253 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStoragePreserved` | value | 3 | 待补 |
| 254 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStorageRevisionOf` | value | 3 | 待补 |
| 255 | `server/src/db/original_town_own_storage_ledger.ts:originalTownStorageRowsOf` | value | 2 | 待补 |
| 256 | `server/src/db/original_town_own_storage_ledger.ts:readOriginalTownStorageGeneration` | value | 3 | 待补 |
| 257 | `server/src/db/quest_counters.ts:QUEST_COUNTERS_TABLE` | value | 4 | 待补 |
| 258 | `server/src/db/quest_counters.ts:QUEST_COUNTERS_TABLE_EXISTS_SQL` | value | 4 | 待补 |
| 259 | `server/src/db/quest_counters.ts:parseQuestSeq` | value | 2 | 待补 |
| 260 | `server/src/db/r2_creek_bay_store.ts:R2CreekBayStoreOptions` | type | 2 | 待补 |
| 261 | `server/src/db/r2_creek_workshop_supply.ts:CreekSupplyPortion` | type | 7 | 待补 |
| 262 | `server/src/db/r2_creek_workshop_supply.ts:CreekSupplyProduct` | type | 2 | 待补 |
| 263 | `server/src/db/r2_creek_workshop_supply.ts:CreekSupplyScope` | type | 2 | 待补 |
| 264 | `server/src/db/r2_creek_workshop_supply.ts:CreekWorkSite` | type | 2 | 待补 |
| 265 | `server/src/db/r2_creek_workshop_supply.ts:OriginalFormalCreekWorkshopTurn` | type | 5 | 待补 |
| 266 | `server/src/db/r2_creek_workshop_supply.ts:hasOriginalCreekSupplyHandoffSchema` | value | 7 | 待补 |
| 267 | `server/src/db/r2_creek_workshop_supply.ts:hasOriginalCreekSupplyLotSchema` | value | 6 | 待补 |
| 268 | `server/src/db/r2_creek_workshop_supply.ts:openCreekWorkshopSupply` | value | 9 | 待补 |
| 269 | `server/src/db/r2_first_tool_ledger.ts:R2FirstToolLedgerStart` | type | 2 | 待补 |
| 270 | `server/src/db/r2_first_tool_ledger.ts:R2StarterForageWrite` | type | 4 | 待补 |
| 271 | `server/src/db/r2_first_tool_ledger.ts:createR2FirstToolLedger` | value | 2 | 待补 |
| 272 | `server/src/db/r2_first_tool_ledger.ts:createR2StarterForageLedger` | value | 2 | 待补 |
| 273 | `server/src/db/r2_k8_t1_dry_allocation_scope.ts:K8T1DryScope` | type | 7 | 待补 |
| 274 | `server/src/db/r2_k8_t1_dry_allocation_scope.ts:PRIVATE_K8_T1_DRY_PAIR` | value | 4 | 待补 |
| 275 | `server/src/db/r2_k8_t1_dry_allocation_scope.ts:selectK8T1DryScope` | value | 5 | 待补 |
| 276 | `server/src/db/r2_native_creek_witness_schema.ts:exactOriginalCreekWitnessTable` | value | 47 | 待补 |
| 277 | `server/src/db/r2_native_creek_witness_schema.ts:pinOriginalCreekWitnessFile` | value | 25 | 待补 |
| 278 | `server/src/db/r2_original_orchard_private_file.ts:ORIGINAL_ORCHARD_PRIVATE_TERRAIN_SECTION` | value | 1 | 待补 |
| 279 | `server/src/db/r2_original_orchard_private_file.ts:OriginalOrchardOwnClosedCut` | type | 2 | 待补 |
| 280 | `server/src/db/r2_original_orchard_private_file.ts:OriginalOrchardPrivateFile` | type | 29 | 待补 |
| 281 | `server/src/db/r2_original_orchard_private_file.ts:ownsOriginalOrchardPrivateWorldRoot` | value | 38 | 待补 |
| 282 | `server/src/db/r2_original_orchard_private_file.ts:readOriginalOrchardPrivateClockRoot` | value | 5 | 待补 |
| 283 | `server/src/db/r2_original_orchard_private_file.ts:readOriginalOrchardPrivateFile` | value | 33 | 待补 |
| 284 | `server/src/db/r2_original_orchard_private_file.ts:restoreOriginalOrchardPrivateClockRoot` | value | 2 | 待补 |
| 285 | `server/src/db/r2_original_orchard_private_file.ts:restoreOriginalOrchardPrivateCropRoot` | value | 2 | 待补 |
| 286 | `server/src/db/r2_original_orchard_private_file.ts:selectOriginalOrchardPrivateFile` | value | 4 | 待补 |
| 287 | `server/src/db/r2_private_regional_native_schema.ts:pinPrivateRegionalNativeSchema` | value | 2 | 待补 |
| 288 | `server/src/db/repo.ts:KeyParts` | type | 14 | 待补 |
| 289 | `server/src/db/repo.ts:MIGRATION_BASELINE_NAME` | value | 12 | 待补 |
| 290 | `server/src/db/repo.ts:NativePlayerLedgerWriteObserver` | type | 2 | 待补 |
| 291 | `server/src/db/repo.ts:ORDINARY_FINALE_REPORT_ID` | value | 7 | 待补 |
| 292 | `server/src/db/repo.ts:OrderBy` | type | 4 | 待补 |
| 293 | `server/src/db/repo.ts:PLAYER_EQUIPMENT_MAX` | value | 2 | 待补 |
| 294 | `server/src/db/repo.ts:PLAYER_EQUIPMENT_MAX_BYTES` | value | 2 | 待补 |
| 295 | `server/src/db/repo.ts:PLAYER_LEDGER_ITEM_MAX` | value | 9 | 待补 |
| 296 | `server/src/db/repo.ts:PlayerLedgerObservation` | type | 7 | 待补 |
| 297 | `server/src/db/repo.ts:PlayerSnapshotRow` | type | 9 | 待补 |
| 298 | `server/src/db/repo.ts:QUEST_COUNTERS_MIGRATION_VERSION` | value | 7 | 待补 |
| 299 | `server/src/db/repo.ts:ROOM_RUNTIME_MIGRATION_NAME` | value | 7 | 待补 |
| 300 | `server/src/db/repo.ts:ROOM_SYSTEMS_MAX_KEYS` | value | 2 | 待补 |
| 301 | `server/src/db/repo.ts:ROOM_SYSTEMS_MIGRATION_NAME` | value | 6 | 待补 |
| 302 | `server/src/db/repo.ts:RoomRuntimeRead` | type | 2 | 待补 |
| 303 | `server/src/db/repo.ts:RoomRuntimeSection` | type | 2 | 待补 |
| 304 | `server/src/db/repo.ts:RoomRuntimeSnapshot` | type | 2 | 待补 |
| 305 | `server/src/db/repo.ts:RoomSystemsBootCheck` | type | 2 | 待补 |
| 306 | `server/src/db/repo.ts:RoomSystemsRead` | type | 2 | 待补 |
| 307 | `server/src/db/repo.ts:RoomSystemsSnapshot` | type | 8 | 待补 |
| 308 | `server/src/db/repo.ts:Row` | type | 144 | 待补 |
| 309 | `server/src/db/repo.ts:STARTING_INVENTORY_MIGRATION_NAME` | value | 2 | 待补 |
| 310 | `server/src/db/repo.ts:StartingInventoryBootCheck` | type | 2 | 待补 |
| 311 | `server/src/db/repo.ts:StartingInventoryGrantRecord` | type | 2 | 待补 |
| 312 | `server/src/db/repo.ts:WORLD_PERSISTENCE_MIGRATION_NAME` | value | 9 | 待补 |
| 313 | `server/src/db/repo.ts:WORLD_PERSISTENCE_MIGRATION_VERSION` | value | 9 | 待补 |
| 314 | `server/src/db/repo.ts:WORLD_STATE_TABLE` | value | 2 | 待补 |
| 315 | `server/src/db/repo.ts:WorldArchiveBootCheck` | type | 2 | 待补 |
| 316 | `server/src/db/repo.ts:WorldStateRecord` | type | 11 | 待补 |
| 317 | `server/src/db/repo.ts:assertMigrationVersionSupported` | value | 4 | 待补 |
| 318 | `server/src/db/repo.ts:draftOrdinaryFinaleTownColdReturn` | value | 2 | 待补 |
| 319 | `server/src/db/repo.ts:draftOriginalNativeTownOwnStorageBagDelta` | value | 2 | 待补 |
| 320 | `server/src/db/repo.ts:forgetRoomWorldSave` | value | 3 | 待补 |
| 321 | `server/src/db/repo.ts:isOrdinaryFinaleTownRoomId` | value | 2 | 待补 |
| 322 | `server/src/db/repo.ts:listRoomChunkCoords` | value | 9 | 待补 |
| 323 | `server/src/db/repo.ts:loadPlayerEquipmentState` | value | 4 | 待补 |
| 324 | `server/src/db/repo.ts:loadRoomRuntimeState` | value | 2 | 待补 |
| 325 | `server/src/db/repo.ts:markDepartedOrdinaryRoomAssetLedger` | value | 2 | 待补 |
| 326 | `server/src/db/repo.ts:markOrdinaryFinaleTownLedger` | value | 2 | 待补 |
| 327 | `server/src/db/repo.ts:migrateRoomRuntime` | value | 4 | 待补 |
| 328 | `server/src/db/repo.ts:migrateRoomSystems` | value | 4 | 待补 |
| 329 | `server/src/db/repo.ts:migrateRoomSystemsIfInstalled` | value | 4 | 待补 |
| 330 | `server/src/db/repo.ts:migrateStartingInventoryIfInstalled` | value | 2 | 待补 |
| 331 | `server/src/db/repo.ts:migrateWorldPersistence` | value | 6 | 待补 |
| 332 | `server/src/db/repo.ts:observePlayerLedger` | value | 61 | 待补 |
| 333 | `server/src/db/repo.ts:ordinaryFinaleTownFactOf` | value | 4 | 待补 |
| 334 | `server/src/db/repo.ts:ordinaryFinaleTownNativeUsers` | value | 15 | 待补 |
| 335 | `server/src/db/repo.ts:originalNativeBountyBagDelta` | value | 2 | 待补 |
| 336 | `server/src/db/repo.ts:peekItemTotalOf` | value | 11 | 待补 |
| 337 | `server/src/db/repo.ts:readOriginalTownOwnStorageCold` | value | 6 | 待补 |
| 338 | `server/src/db/repo.ts:readRoomRuntimeSql` | value | 6 | 待补 |
| 339 | `server/src/db/repo.ts:readRoomSystemsSql` | value | 6 | 待补 |
| 340 | `server/src/db/repo.ts:readWorldPersistenceSql` | value | 10 | 待补 |
| 341 | `server/src/db/repo.ts:releaseStartingInventoryGrant` | value | 2 | 待补 |
| 342 | `server/src/db/repo.ts:saveOriginalFinaleTownImmediate` | value | 2 | 待补 |
| 343 | `server/src/db/repo.ts:saveWorldState` | value | 4 | 待补 |
| 344 | `server/src/db/repo.ts:worldPersistenceInstalled` | value | 2 | 待补 |
| 345 | `server/src/db/v1_sword_closed_slot.ts:CLOSED_SWORD_SLOT` | value | 3 | 待补 |
| 346 | `server/src/db/v1_sword_closed_slot.ts:CLOSED_SWORD_SLOT_OWNER_KEY` | value | 3 | 待补 |
| 347 | `server/src/db/v1_sword_closed_slot.ts:CLOSED_SWORD_SLOT_OWNER_KEY_SQL` | value | 2 | 待补 |
| 348 | `server/src/db/v1_sword_closed_slot.ts:CLOSED_SWORD_SLOT_SQL` | value | 2 | 待补 |
| 349 | `server/src/db/v1_sword_closed_slot.ts:ClosedSwordSlot` | type | 2 | 待补 |
| 350 | `server/src/db/v1_sword_closed_slot.ts:openClosedSwordSlot` | value | 2 | 待补 |
| 351 | `server/src/db/v1_sword_custody.ts:CurrentSwordUnits` | type | 2 | 待补 |
| 352 | `server/src/db/v1_sword_custody.ts:SwordCustody` | type | 2 | 待补 |
| 353 | `server/src/db/v1_sword_custody.ts:SwordCustodyLayout` | type | 3 | 待补 |
| 354 | `server/src/db/v1_sword_custody.ts:SwordLedgerWrite` | type | 2 | 待补 |
| 355 | `server/src/db/v1_sword_custody.ts:installSwordCustody` | value | 2 | 待补 |
| 356 | `server/src/db/v1_sword_custody.ts:openSwordCustody` | value | 2 | 待补 |
| 357 | `server/src/db/v1_sword_custody.ts:readSwordCustodyLayout` | value | 2 | 待补 |
| 358 | `server/src/db/v1_sword_issues.ts:SwordCheckpoint` | type | 9 | 待补 |
| 359 | `server/src/db/v1_sword_issues.ts:SwordIssueDraft` | type | 5 | 待补 |
| 360 | `server/src/db/v1_sword_issues.ts:SwordSaveMode` | type | 4 | 待补 |
| 361 | `server/src/db/v1_sword_issues.ts:SwordSourceStamp` | type | 2 | 待补 |
| 362 | `server/src/db/v1_sword_issues.ts:SwordSourceWriter` | type | 5 | 待补 |
| 363 | `server/src/db/v1_sword_issues.ts:V1_SWORD_SAVE_MARKER` | value | 2 | 待补 |
| 364 | `server/src/db/v1_sword_issues.ts:claimSwordSourceResume` | value | 2 | 待补 |
| 365 | `server/src/db/v1_sword_issues.ts:isSwordSourceWriter` | value | 2 | 待补 |
| 366 | `server/src/db/v1_sword_issues.ts:openSwordSourceWriter` | value | 2 | 待补 |
| 367 | `server/src/db/v1_sword_issues.ts:readSwordSourceStamp` | value | 3 | 待补 |
| 368 | `server/src/events/bus.ts:EventPayload` | type | 3 | 待补 |
| 369 | `server/src/events/bus.ts:GameEvent` | type | 3 | 待补 |
| 370 | `server/src/gm/gm_page.ts:GM_PAGE_HTML` | value | 2 | 待补 |
| 371 | `server/src/mobs/behaviors.ts:BaseMobAi` | value | 2 | 待补 |
| 372 | `server/src/mobs/behaviors.ts:BoarAi` | value | 4 | 待补 |
| 373 | `server/src/mobs/behaviors.ts:DefaultMobAi` | value | 2 | 待补 |
| 374 | `server/src/mobs/behaviors.ts:GroundItemTarget` | type | 10 | 待补 |
| 375 | `server/src/mobs/behaviors.ts:LavaElemAi` | value | 3 | 待补 |
| 376 | `server/src/mobs/behaviors.ts:MimicCogAi` | value | 3 | 待补 |
| 377 | `server/src/mobs/behaviors.ts:PangolinAi` | value | 6 | 待补 |
| 378 | `server/src/mobs/behaviors.ts:SlimeAi` | value | 5 | 待补 |
| 379 | `server/src/mobs/behaviors.ts:originalCrabPinchSerial` | value | 2 | 待补 |
| 380 | `server/src/mobs/camps.ts:CAMP_SPAWN_TRIES` | value | 2 | 待补 |
| 381 | `server/src/mobs/camps.ts:CampSeat` | type | 4 | 待补 |
| 382 | `server/src/mobs/camps.ts:campSeatsOf` | value | 3 | 待补 |
| 383 | `server/src/mobs/drops.ts:MobDropResult` | type | 2 | 待补 |
| 384 | `server/src/mobs/fsm.ts:FsmConfig` | type | 1 | 待补 |
| 385 | `server/src/mobs/fsm.ts:PROBE_LEN` | value | 1 | 待补 |
| 386 | `server/src/mobs/geometry.ts:DEG` | value | 15 | 待补 |
| 387 | `server/src/mobs/host.ts:CREEK_PROTECTED_ADULT` | value | 14 | 待补 |
| 388 | `server/src/mobs/host.ts:MobHostWorld` | type | 4 | 待补 |
| 389 | `server/src/mobs/host.ts:MobTickResult` | type | 2 | 待补 |
| 390 | `server/src/mobs/spawner.ts:MOB_INSTANCE_SEP` | value | 4 | 待补 |
| 391 | `server/src/mobs/spawner.ts:SpawnContext` | type | 3 | 待补 |
| 392 | `server/src/mobs/spawner.ts:bindOriginalCenteredSpawnLightRead` | value | 2 | 待补 |
| 393 | `server/src/mobs/spawner.ts:mobDefOf` | value | 34 | 待补 |
| 394 | `server/src/mobs/spawner.ts:mobSpeciesId` | value | 11 | 待补 |
| 395 | `server/src/mobs/spawner.ts:spawnsPerCheck` | value | 2 | 待补 |
| 396 | `server/src/net/actions/breed_tame.ts:NativeInitialWildFeedPort` | type | 3 | 待补 |
| 397 | `server/src/net/actions/buy_item.ts:StorefrontActionContext` | type | 2 | 待补 |
| 398 | `server/src/net/actions/buy_item.ts:bindOrdinaryV1LegacyBuyHold` | value | 2 | 待补 |
| 399 | `server/src/net/actions/craft.ts:NativeToastOvenReadPort` | type | 3 | 待补 |
| 400 | `server/src/net/actions/craft.ts:NativeToastOvenRelightPort` | type | 2 | 待补 |
| 401 | `server/src/net/actions/craft.ts:bindOrdinaryV1FlourBatch` | value | 2 | 待补 |
| 402 | `server/src/net/actions/item_source.ts:ownedItemIds` | value | 5 | 待补 |
| 403 | `server/src/net/actions/material.ts:PickupFullReadPort` | type | 3 | 待补 |
| 404 | `server/src/net/actions/material.ts:PickupGroundPrefixPort` | type | 3 | 待补 |
| 405 | `server/src/net/actions/material.ts:bindOrdinaryV1LiveAdultPlacement` | value | 2 | 待补 |
| 406 | `server/src/net/actions/material.ts:bindOrdinaryV1ObjectOnlyPlacement` | value | 2 | 待补 |
| 407 | `server/src/net/actions/material.ts:pickupItem` | value | 2 | 待补 |
| 408 | `server/src/net/actions/modify_town.ts:modifyTown` | value | 2 | 待补 |
| 409 | `server/src/net/actions/npc_talk.ts:NativeNpcMain3RewardOverflowPort` | type | 2 | 待补 |
| 410 | `server/src/net/actions/npc_talk.ts:NativeNpcMain3RewardRead` | type | 3 | 待补 |
| 411 | `server/src/net/actions/npc_talk.ts:NpcRewardHoldPort` | type | 3 | 待补 |
| 412 | `server/src/net/actions/npc_talk.ts:bindOrdinaryV1HotAdultTalkEnd` | value | 2 | 待补 |
| 413 | `server/src/net/actions/npc_talk.ts:bindOrdinaryV1NpcLedgerScope` | value | 2 | 待补 |
| 414 | `server/src/net/actions/npc_talk.ts:hasOrdinaryV1NpcLedgerScope` | value | 9 | 待补 |
| 415 | `server/src/net/actions/open_chest.ts:originalTownStorageHasWarmAlias` | value | 2 | 待补 |
| 416 | `server/src/net/actions/open_chest.ts:ownChestContainers` | value | 2 | 待补 |
| 417 | `server/src/net/actions/open_chest.ts:runChestAction` | value | 2 | 待补 |
| 418 | `server/src/net/actions/place_automation.ts:bindOrdinaryV1LightPlateHold` | value | 2 | 待补 |
| 419 | `server/src/net/actions/plant_crop.ts:plantSeedAt` | value | 2 | 待补 |
| 420 | `server/src/net/actions/sleep.ts:forgetSleepWorldClock` | value | 2 | 待补 |
| 421 | `server/src/net/actions/sleep.ts:noteSleepWorldSeconds` | value | 2 | 待补 |
| 422 | `server/src/net/actions/types.ts:ActionHandler` | type | 51 | 无需(类型导出:函数类型别名无运行时可断言行为,47 处生产引用全是类型位;契约由注册表与各处理器判,见 WS-FND-154 FND154-1) |
| 423 | `server/src/net/actions/types.ts:AlchemyForgePort` | type | 5 | 待补 |
| 424 | `server/src/net/actions/types.ts:AlchemyForgeSettled` | type | 2 | 待补 |
| 425 | `server/src/net/actions/use_alchemy_furnace.ts:NativeBrickOverflowReadPort` | type | 3 | 待补 |
| 426 | `server/src/net/actions/use_alchemy_furnace.ts:NativeLegacyBottleAlchemyOverflowReadPort` | type | 2 | 待补 |
| 427 | `server/src/net/actions/use_alchemy_furnace.ts:NativeStoneAxeAlchemyOverflowReadPort` | type | 2 | 待补 |
| 428 | `server/src/net/actions/use_alchemy_furnace.ts:bindExplicitMemoryV1BrickGallerySource` | value | 2 | 待补 |
| 429 | `server/src/net/actions/use_alchemy_furnace.ts:bindOrdinaryV1FixedAlchemyLedgerHold` | value | 2 | 待补 |
| 430 | `server/src/net/actions/use_alchemy_furnace.ts:forgetFurnaceClaims` | value | 2 | 待补 |
| 431 | `server/src/net/actions/use_item.ts:bindOrdinaryV1PolePrankNoop` | value | 2 | 待补 |
| 432 | `server/src/net/actions/wire_edit.ts:wireEdit` | value | 2 | 待补 |
| 433 | `server/src/net/anticheat.ts:Clock` | type | 31 | 待补 |
| 434 | `server/src/net/anticheat.ts:InventoryCheckResult` | type | 2 | 待补 |
| 435 | `server/src/net/anticheat.ts:InventoryOp` | type | 18 | 待补 |
| 436 | `server/src/net/anticheat.ts:Violation` | type | 3 | 待补 |
| 437 | `server/src/net/anticheat.ts:mintItemSourceToken` | value | 4 | 待补 |
| 438 | `server/src/net/original_native_depot_cold.ts:OriginalNativeDepotTerrain` | type | 6 | 待补 |
| 439 | `server/src/net/original_native_depot_cold.ts:pinOriginalNativeDepotTerrainRoot` | value | 2 | 待补 |
| 440 | `server/src/net/original_native_depot_cold.ts:prepareOriginalNativeDepotCold` | value | 3 | 待补 |
| 441 | `server/src/net/original_ordinary_play_writer_mount.ts:bindOriginalOrdinaryPlayWriterRoom` | value | 2 | 待补 |
| 442 | `server/src/net/original_ordinary_play_writer_mount.ts:isOriginalOrdinaryPlayWriterRoom` | value | 2 | 待补 |
| 443 | `server/src/net/original_ordinary_play_writer_mount.ts:originalOrdinaryPlayFrameMayAdvance` | value | 9 | 待补 |
| 444 | `server/src/net/original_ordinary_play_writer_mount.ts:originalOrdinaryPlayWriterRoom` | value | 39 | 待补 |
| 445 | `server/src/net/original_ordinary_play_writer_mount.ts:pinOriginalOrdinaryPlayMountedWriter` | value | 2 | 待补 |
| 446 | `server/src/net/original_owned_direct_ws.ts:OwnedDirectPlayPeer` | type | 26 | 待补 |
| 447 | `server/src/net/original_owned_direct_ws.ts:chooseOwnedDirectPlayTransport` | value | 7 | 待补 |
| 448 | `server/src/net/original_owned_private_https.ts:OriginalPrivateHttpsChoice` | type | 2 | 待补 |
| 449 | `server/src/net/original_owned_private_https.ts:prepareOwnedOriginalHttps` | value | 2 | 待补 |
| 450 | `server/src/net/original_town_storage_generation.ts:bindOriginalTownStorageResetContext` | value | 2 | 待补 |
| 451 | `server/src/net/original_town_storage_generation.ts:mountOriginalTownStorageGeneration` | value | 2 | 待补 |
| 452 | `server/src/net/original_town_storage_generation.ts:originalTownStorageSelected` | value | 9 | 待补 |
| 453 | `server/src/net/original_town_storage_generation.ts:pinOriginalTownStorage` | value | 4 | 待补 |
| 454 | `server/src/net/original_town_storage_generation.ts:prepareOriginalTownStorageReset` | value | 2 | 待补 |
| 455 | `server/src/net/original_town_storage_generation.ts:registerOriginalTownStorageRoomPrototype` | value | 2 | 待补 |
| 456 | `server/src/net/original_town_storage_transport.ts:originalTownStorageVerifiedActorOf` | value | 2 | 待补 |
| 457 | `server/src/net/original_town_storage_transport.ts:originalTownStorageWelcomeOf` | value | 2 | 待补 |
| 458 | `server/src/net/r2_creek_kiln_south_first_loop.ts:CREEK_KILN_SOUTH_ACTIVE_DDL` | value | 2 | 待补 |
| 459 | `server/src/net/r2_creek_kiln_south_first_loop.ts:CREEK_KILN_SOUTH_LOOP_DDL` | value | 3 | 待补 |
| 460 | `server/src/net/r2_creek_kiln_south_first_loop.ts:bindCreekKilnSouthFirstLoop` | value | 3 | 待补 |
| 461 | `server/src/net/r2_creek_kiln_south_first_loop.ts:readOriginalCreekKilnSouthWestArrival` | value | 3 | 待补 |
| 462 | `server/src/net/r2_dawn_bench.ts:DawnBenchAuthority` | type | 2 | 待补 |
| 463 | `server/src/net/r2_dawn_bench.ts:bindDawnBench` | value | 2 | 待补 |
| 464 | `server/src/net/r2_dawn_bench.ts:dawnBenchRequest` | value | 2 | 待补 |
| 465 | `server/src/net/r2_dawn_creek_formal_host.ts:CREEK_WINDPASS_FIRST_LOOP` | value | 3 | 待补 |
| 466 | `server/src/net/r2_dawn_creek_formal_host.ts:FormalDawnCreekDomain` | type | 61 | 待补 |
| 467 | `server/src/net/r2_dawn_creek_formal_host.ts:FormalDawnWorkReceipt` | type | 2 | 待补 |
| 468 | `server/src/net/r2_dawn_creek_formal_host.ts:TrustedDawnCreekRuntime` | type | 2 | 待补 |
| 469 | `server/src/net/r2_dawn_creek_formal_host.ts:TrustedDawnCreekSeat` | type | 60 | 待补 |
| 470 | `server/src/net/r2_dawn_creek_formal_host.ts:WINDPASS_FIRST_VISIT_MAP` | value | 7 | 待补 |
| 471 | `server/src/net/r2_dawn_creek_formal_host.ts:bindCreekWindpassFirstLoop` | value | 3 | 待补 |
| 472 | `server/src/net/r2_dawn_creek_formal_host.ts:dawnCreekTransactionState` | value | 184 | 待补 |
| 473 | `server/src/net/r2_dawn_creek_formal_host.ts:installR2FormalDawnCreek` | value | 3 | 待补 |
| 474 | `server/src/net/r2_dawn_creek_preview_endpoint.ts:createDawnCreekPreviewEndpoint` | value | 2 | 待补 |
| 475 | `server/src/net/r2_dawn_opening_room.ts:DawnOpeningRoomOptions` | type | 7 | 待补 |
| 476 | `server/src/net/r2_dawn_opening_room.ts:assembleFormalDawnAndCreekOpening` | value | 3 | 待补 |
| 477 | `server/src/net/r2_dawn_residents.ts:DAWN_NATIVE_RESIDENTS_EDITION` | value | 5 | 待补 |
| 478 | `server/src/net/r2_dawn_residents.ts:DawnNativeRoster` | type | 3 | 待补 |
| 479 | `server/src/net/r2_dawn_residents.ts:isDawnNativeRoster` | value | 2 | 待补 |
| 480 | `server/src/net/r2_dawn_residents.ts:mountDawnNativeResidents` | value | 3 | 待补 |
| 481 | `server/src/net/r2_lowlands_connections.ts:LowlandsConnectionHost` | type | 6 | 待补 |
| 482 | `server/src/net/r2_lowlands_connections.ts:LowlandsGrant` | type | 9 | 待补 |
| 483 | `server/src/net/r2_lowlands_connections.ts:LowlandsHandle` | type | 3 | 待补 |
| 484 | `server/src/net/r2_lowlands_connections.ts:assembleOriginalFormalLowlandsConnections` | value | 4 | 待补 |
| 485 | `server/src/net/r2_lowlands_connections.ts:isActualOriginalD2ConnectionAuthority` | value | 5 | 待补 |
| 486 | `server/src/net/r2_lowlands_connections.ts:isActualOriginalD2ConnectionInvocation` | value | 3 | 待补 |
| 487 | `server/src/net/r2_lowlands_connections.ts:isActualOriginalD2ConnectionObservation` | value | 4 | 待补 |
| 488 | `server/src/net/r2_lowlands_creek_kiln_allocation.ts:FreshCreekKilnSouthAllocation` | type | 2 | 待补 |
| 489 | `server/src/net/r2_lowlands_creek_kiln_allocation.ts:claimFreshCreekKilnSouthAllocation` | value | 2 | 待补 |
| 490 | `server/src/net/r2_lowlands_creek_kiln_room.ts:installPrivateCreekKilnSouthNativeRoom` | value | 3 | 待补 |
| 491 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:CREEK_KILN_SOUTH_FIRST_LOOP` | value | 13 | 待补 |
| 492 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:CREEK_KILN_SOUTH_LANDINGS` | value | 12 | 待补 |
| 493 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:KILN_SOUTH_LANDING_MAP` | value | 9 | 待补 |
| 494 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:KILN_SOUTH_NATIVE_SEED` | value | 4 | 待补 |
| 495 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:pinPrivateCreekKilnLiveTerrain` | value | 3 | 待补 |
| 496 | `server/src/net/r2_lowlands_creek_kiln_terrain.ts:preparePrivateKilnSouthLanding` | value | 2 | 待补 |
| 497 | `server/src/net/r2_lowlands_gates.ts:LowlandsArea` | type | 6 | 待补 |
| 498 | `server/src/net/r2_lowlands_gates.ts:dryBankPaths` | value | 2 | 待补 |
| 499 | `server/src/net/r2_lowlands_gates.ts:gateAt` | value | 4 | 待补 |
| 500 | `server/src/net/r2_lowlands_runtime.ts:CreekKilnSouthAuthority` | type | 2 | 待补 |
| 501 | `server/src/net/r2_lowlands_runtime.ts:CreekKilnSouthSelection` | type | 3 | 待补 |
| 502 | `server/src/net/r2_lowlands_runtime.ts:R2LowlandsAuthority` | type | 3 | 待补 |
| 503 | `server/src/net/r2_lowlands_runtime.ts:assembleOriginalFormalExclusiveLowlandsRuntime` | value | 2 | 待补 |
| 504 | `server/src/net/r2_lowlands_runtime.ts:assembleR2LowlandsCreekKilnSouth` | value | 2 | 待补 |
| 505 | `server/src/net/r2_lowlands_runtime.ts:assembleR2LowlandsRuntime` | value | 3 | 待补 |
| 506 | `server/src/net/r2_lowlands_runtime.ts:isActualOriginalSelectedCourierWaterPin` | value | 9 | 待补 |
| 507 | `server/src/net/r2_lowlands_runtime.ts:isActualOriginalSelectedD2PostAuthority` | value | 2 | 待补 |
| 508 | `server/src/net/r2_lowlands_runtime.ts:isActualOriginalSelectedD2PostInvocation` | value | 3 | 待补 |
| 509 | `server/src/net/r2_lowlands_runtime.ts:isActualOriginalSelectedD2WaterAuthority` | value | 2 | 待补 |
| 510 | `server/src/net/r2_lowlands_runtime.ts:verifiesOriginalCreekD2Invocation` | value | 12 | 待补 |
| 511 | `server/src/net/r2_lowlands_runtime.ts:verifiesOriginalCreekD2Observation` | value | 3 | 待补 |
| 512 | `server/src/net/r2_lowlands_runtime.ts:verifiesOriginalCreekD2SelectedPin` | value | 6 | 待补 |
| 513 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:OriginalFormalSelectedMiddleware` | type | 11 | 待补 |
| 514 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:OriginalLowlandsUpgradeAuthority` | type | 2 | 待补 |
| 515 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:createOriginalLowlandsTrustedUpgradeBridge` | value | 2 | 待补 |
| 516 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:originalFormalMiddlewareIsCurrent` | value | 10 | 待补 |
| 517 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:originalFormalMiddlewarePolicy` | value | 4 | 待补 |
| 518 | `server/src/net/r2_lowlands_trusted_upgrade_bridge.ts:selectOriginalFormalDirectMiddleware` | value | 2 | 待补 |
| 519 | `server/src/net/r2_lowlands_verified_provider.ts:OriginalLowlandsProviderSelection` | type | 2 | 待补 |
| 520 | `server/src/net/r2_lowlands_verified_provider.ts:OriginalLowlandsTrustedIdentity` | type | 2 | 待补 |
| 521 | `server/src/net/r2_lowlands_verified_provider.ts:createOriginalLowlandsVerifiedProvider` | value | 2 | 待补 |
| 522 | `server/src/net/r2_lowlands_verified_provider.ts:pinOriginalLowlandsVerifiedTransport` | value | 13 | 待补 |
| 523 | `server/src/net/r2_lowlands_writer.ts:bindLowlandsWriters` | value | 2 | 待补 |
| 524 | `server/src/net/r2_night_kiln_joint_owner.ts:readOriginalNightWhiteBrickOwnerPin` | value | 4 | 待补 |
| 525 | `server/src/net/r2_night_kiln_native_workshop.ts:claimOriginalNativeNightWhiteBrickSite` | value | 2 | 待补 |
| 526 | `server/src/net/r2_night_own_white_brick_contract.ts:ORIGINAL_NIGHT_WHITE_BRICK_EDITION` | value | 12 | 待补 |
| 527 | `server/src/net/r2_night_own_white_brick_contract.ts:ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE` | value | 7 | 待补 |
| 528 | `server/src/net/r2_night_own_white_brick_scope.ts:claimOriginalNightWhiteBrickInventory` | value | 2 | 待补 |
| 529 | `server/src/net/r2_night_own_white_brick_scope.ts:originalNightWhiteBrickRecipe` | value | 2 | 待补 |
| 530 | `server/src/net/r2_orchard_chapter_allocation.ts:FreshOrchardChapterAllocation` | type | 2 | 待补 |
| 531 | `server/src/net/r2_orchard_chapter_allocation.ts:FreshOrchardPersonalLocalKAllocation` | type | 2 | 待补 |
| 532 | `server/src/net/r2_orchard_chapter_allocation.ts:claimFreshOrchardChapterAllocation` | value | 2 | 待补 |
| 533 | `server/src/net/r2_orchard_chapter_allocation.ts:claimFreshOrchardPersonalLocalKAllocation` | value | 2 | 待补 |
| 534 | `server/src/net/r2_orchard_chapter_allocation.ts:isFreshOrchardPersonalLocalKSource` | value | 2 | 待补 |
| 535 | `server/src/net/r2_orchard_cold_resident_scope.ts:OriginalOrchardColdResidents` | type | 5 | 待补 |
| 536 | `server/src/net/r2_orchard_cold_resident_scope.ts:OriginalOrchardResidentTerminal` | type | 3 | 待补 |
| 537 | `server/src/net/r2_orchard_cold_resident_scope.ts:originalOrchardResidentRosterSeal` | value | 2 | 待补 |
| 538 | `server/src/net/r2_orchard_cold_resident_scope.ts:originalOrchardResidentSelectedPhase` | value | 2 | 待补 |
| 539 | `server/src/net/r2_orchard_cold_resident_scope.ts:pinOriginalOrchardColdResidents` | value | 4 | 待补 |
| 540 | `server/src/net/r2_orchard_cold_resident_scope.ts:pinOriginalOrchardTerminalResidents` | value | 2 | 待补 |
| 541 | `server/src/net/r2_orchard_crop_cycle.ts:OrchardJHost` | type | 2 | 待补 |
| 542 | `server/src/net/r2_orchard_crop_cycle.ts:bindOrchardCrops` | value | 2 | 待补 |
| 543 | `server/src/net/r2_orchard_first_roster.ts:ORCHARD_FIRST_ROSTER` | value | 10 | 待补 |
| 544 | `server/src/net/r2_orchard_first_wheat.ts:bindOrchardFirstWheat` | value | 11 | 待补 |
| 545 | `server/src/net/r2_orchard_foot.ts:pinOrchardFoot` | value | 16 | 待补 |
| 546 | `server/src/net/r2_orchard_j_reservation.ts:JGrain` | type | 5 | 待补 |
| 547 | `server/src/net/r2_orchard_j_reservation.ts:JStock` | type | 3 | 待补 |
| 548 | `server/src/net/r2_orchard_j_reservation.ts:ORCHARD_FIRST_GRAIN_RESERVATION` | value | 7 | 待补 |
| 549 | `server/src/net/r2_orchard_j_reservation.ts:bindOrchardJReservation` | value | 2 | 待补 |
| 550 | `server/src/net/r2_orchard_j_reservation.ts:isActualNewOriginalJReserveReply` | value | 6 | 待补 |
| 551 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardInventoryOwner` | type | 2 | 待补 |
| 552 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardInventoryScope` | type | 2 | 待补 |
| 553 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardKBag` | type | 2 | 待补 |
| 554 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardKInventoryOwner` | type | 2 | 待补 |
| 555 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardKLoad` | type | 3 | 待补 |
| 556 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardMillBag` | type | 3 | 待补 |
| 557 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardMillLoad` | type | 2 | 待补 |
| 558 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardOwnColdOperation` | type | 6 | 待补 |
| 559 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardOwnColdSection` | type | 7 | 待补 |
| 560 | `server/src/net/r2_orchard_mill_inventory_scope.ts:OriginalOrchardOwnColdSelection` | type | 8 | 待补 |
| 561 | `server/src/net/r2_orchard_mill_inventory_scope.ts:bindOriginalOrchardKInventory` | value | 4 | 待补 |
| 562 | `server/src/net/r2_orchard_mill_inventory_scope.ts:bindOriginalOrchardMillInventory` | value | 4 | 待补 |
| 563 | `server/src/net/r2_orchard_mill_inventory_scope.ts:claimOriginalOrchardKInventory` | value | 2 | 待补 |
| 564 | `server/src/net/r2_orchard_mill_inventory_scope.ts:claimOriginalOrchardMillInventory` | value | 2 | 待补 |
| 565 | `server/src/net/r2_orchard_mill_inventory_scope.ts:orchardMillLedgerHash` | value | 8 | 待补 |
| 566 | `server/src/net/r2_orchard_mill_inventory_scope.ts:parseOriginalOrchardColdAttempts` | value | 9 | 待补 |
| 567 | `server/src/net/r2_orchard_mill_inventory_scope.ts:parseOriginalOrchardColdImage` | value | 6 | 待补 |
| 568 | `server/src/net/r2_orchard_mill_inventory_scope.ts:pinOriginalOrchardOwnLocalCold` | value | 6 | 待补 |
| 569 | `server/src/net/r2_orchard_mills.ts:OrchardOwnedMillWork` | type | 4 | 待补 |
| 570 | `server/src/net/r2_orchard_mills.ts:bindOrchardMills` | value | 2 | 待补 |
| 571 | `server/src/net/r2_orchard_mills.ts:bindOrchardOwnLocalMills` | value | 6 | 待补 |
| 572 | `server/src/net/r2_orchard_native_k_custody.ts:ORCHARD_NATIVE_K` | value | 6 | 待补 |
| 573 | `server/src/net/r2_orchard_native_k_custody.ts:OriginalOrchardKLocalDeposit` | type | 8 | 待补 |
| 574 | `server/src/net/r2_orchard_native_k_custody.ts:OriginalOrchardKLocalRead` | type | 2 | 待补 |
| 575 | `server/src/net/r2_orchard_native_k_custody.ts:bindOriginalOrchardK` | value | 13 | 待补 |
| 576 | `server/src/net/r2_orchard_native_mill_product.ts:ORCHARD_NATIVE_FIRST_MILL` | value | 7 | 待补 |
| 577 | `server/src/net/r2_orchard_native_mill_product.ts:OriginalOrchardKSource` | type | 5 | 待补 |
| 578 | `server/src/net/r2_orchard_native_mill_product.ts:bindNativeOrchardMillProduct` | value | 13 | 待补 |
| 579 | `server/src/net/r2_orchard_own_local_chain.ts:OrchardOwnLocalChainHost` | type | 2 | 待补 |
| 580 | `server/src/net/r2_orchard_own_local_chain.ts:bindOrchardOwnLocalChain` | value | 2 | 待补 |
| 581 | `server/src/net/r2_orchard_own_local_journal_work.ts:OrchardOwnLocalJournalResume` | type | 2 | 待补 |
| 582 | `server/src/net/r2_orchard_own_local_journal_work.ts:bindOrchardOwnLocalJournalWork` | value | 3 | 待补 |
| 583 | `server/src/net/r2_orchard_own_local_journal_work.ts:holdOrchardOwnLocalJournalResume` | value | 2 | 待补 |
| 584 | `server/src/net/r2_orchard_own_local_stage.ts:OrchardOwnLocalStageHost` | type | 2 | 待补 |
| 585 | `server/src/net/r2_orchard_own_local_stage.ts:bindOrchardOwnLocalStage` | value | 2 | 待补 |
| 586 | `server/src/net/r2_orchard_own_local_work_root.ts:OrchardOwnLocalWorkColdProof` | type | 7 | 待补 |
| 587 | `server/src/net/r2_orchard_own_local_work_root.ts:OrchardOwnLocalWorkSelection` | type | 11 | 待补 |
| 588 | `server/src/net/r2_orchard_own_local_work_root.ts:bindOrchardOwnLocalWorkRoot` | value | 11 | 待补 |
| 589 | `server/src/net/r2_orchard_own_local_work_root.ts:ownLocalWorkInt` | value | 29 | 待补 |
| 590 | `server/src/net/r2_orchard_own_local_work_root.ts:ownLocalWorkReadStamp` | value | 22 | 待补 |
| 591 | `server/src/net/r2_orchard_own_local_work_root.ts:ownLocalWorkSchema` | value | 4 | 待补 |
| 592 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:OrchardCropColdCell` | type | 6 | 待补 |
| 593 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:OrchardCropColdState` | type | 3 | 待补 |
| 594 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:OrchardPrivateColdCropBinding` | type | 4 | 待补 |
| 595 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:OrchardPrivateCropPhase` | type | 10 | 待补 |
| 596 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:PRIVATE_ORCHARD_COLD_CROP_EDITION` | value | 4 | 待补 |
| 597 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:mayReadPrivateOrchardCropFile` | value | 6 | 待补 |
| 598 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:ownsPrivateOrchardCropRoot` | value | 4 | 待补 |
| 599 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:privateCropFraction` | value | 3 | 待补 |
| 600 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:privateCropInt` | value | 4 | 待补 |
| 601 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:privateOrchardCropSchema` | value | 5 | 待补 |
| 602 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:readPrivateOrchardCropImage` | value | 5 | 待补 |
| 603 | `server/src/net/r2_orchard_private_crop_checkpoint.ts:writePrivateOrchardCropImage` | value | 2 | 待补 |
| 604 | `server/src/net/r2_orchard_residents.ts:OrchardRoster` | type | 3 | 待补 |
| 605 | `server/src/net/r2_orchard_residents.ts:defineOrchardRoster` | value | 2 | 待补 |
| 606 | `server/src/net/r2_orchard_residents.ts:isOrchardRoster` | value | 2 | 待补 |
| 607 | `server/src/net/r2_orchard_residents.ts:mountOrchardResidents` | value | 5 | 待补 |
| 608 | `server/src/net/r2_orchard_shifts.ts:ORCHARD_DAY_SHIFTS` | value | 7 | 待补 |
| 609 | `server/src/net/r2_orchard_shifts.ts:orchardShiftRoutes` | value | 2 | 待补 |
| 610 | `server/src/net/r2_orchard_shifts.ts:readOriginalOrchardAppointmentRows` | value | 5 | 待补 |
| 611 | `server/src/net/r2_orchard_terraces.ts:OrchardObservationHost` | type | 21 | 待补 |
| 612 | `server/src/net/r2_orchard_terraces.ts:bindOrchardOwnLocalTerraces` | value | 8 | 待补 |
| 613 | `server/src/net/r2_orchard_terraces.ts:bindOrchardTerraces` | value | 5 | 待补 |
| 614 | `server/src/net/r2_original_formal_dawn_mobile_service.ts:chooseOriginalFormalDawnMobileService` | value | 4 | 待补 |
| 615 | `server/src/net/r2_original_formal_install_window.ts:OriginalFormalRoomConstruction` | type | 5 | 待补 |
| 616 | `server/src/net/r2_original_formal_install_window.ts:OriginalFormalVisitConstruction` | type | 2 | 待补 |
| 617 | `server/src/net/r2_original_formal_install_window.ts:advanceOriginalFormalRoomConstruction` | value | 7 | 待补 |
| 618 | `server/src/net/r2_original_formal_install_window.ts:buildOriginalFormalRoomPair` | value | 2 | 待补 |
| 619 | `server/src/net/r2_original_formal_install_window.ts:buildWithOriginalFormalRoomClock` | value | 4 | 待补 |
| 620 | `server/src/net/r2_original_formal_install_window.ts:originalFormalReservationIsCurrent` | value | 2 | 待补 |
| 621 | `server/src/net/r2_original_orchard_k_dry_seal.ts:ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL` | value | 7 | 待补 |
| 622 | `server/src/net/r2_original_orchard_k_dry_seal.ts:OriginalKDryRoot` | type | 4 | 待补 |
| 623 | `server/src/net/r2_original_orchard_k_dry_seal.ts:bindOriginalKDrySeal` | value | 12 | 待补 |
| 624 | `server/src/net/r2_original_orchard_private_actor.ts:OriginalOrchardOwnerHandle` | type | 12 | 待补 |
| 625 | `server/src/net/r2_original_orchard_private_actor.ts:makeOriginalOrchardPrivateActorRoom` | value | 3 | 待补 |
| 626 | `server/src/net/r2_original_orchard_private_actor.ts:ownsOriginalOrchardPrivateActor` | value | 2 | 待补 |
| 627 | `server/src/net/r2_original_orchard_private_composer.ts:OriginalOwnOrchardNativeScope` | type | 2 | 待补 |
| 628 | `server/src/net/r2_original_orchard_private_composer.ts:OriginalOwnOrchardNativeWork` | type | 3 | 待补 |
| 629 | `server/src/net/r2_original_orchard_private_service.ts:OriginalOwnOrchardNoWorkProof` | type | 3 | 待补 |
| 630 | `server/src/net/r2_original_orchard_private_service.ts:OriginalOwnOrchardPhoneBinding` | type | 9 | 待补 |
| 631 | `server/src/net/r2_original_orchard_private_service.ts:OriginalOwnOrchardPhoneNative` | type | 2 | 待补 |
| 632 | `server/src/net/r2_original_orchard_private_service.ts:PreparedOriginalOrchardPrivatePhone` | type | 2 | 待补 |
| 633 | `server/src/net/r2_original_orchard_private_service.ts:chooseOriginalOrchardPrivatePhoneService` | value | 2 | 待补 |
| 634 | `server/src/net/r2_original_orchard_private_service.ts:originalOwnOrchardPhoneBindingDigest` | value | 2 | 待补 |
| 635 | `server/src/net/r2_original_orchard_private_service.ts:originalOwnOrchardPhoneCustodyScope` | value | 2 | 待补 |
| 636 | `server/src/net/r2_original_orchard_private_service.ts:ownsOriginalOrchardPhoneNoWorkProof` | value | 3 | 待补 |
| 637 | `server/src/net/r2_original_orchard_private_service.ts:ownsOriginalOrchardPrivatePhoneBinding` | value | 3 | 待补 |
| 638 | `server/src/net/r2_original_orchard_private_service.ts:prepareOriginalOrchardPrivatePhone` | value | 3 | 待补 |
| 639 | `server/src/net/r2_original_orchard_private_work.ts:bindOriginalOrchardPrivateWork` | value | 2 | 待补 |
| 640 | `server/src/net/r2_original_own_campaign_work.ts:describeOriginalOwnFormalCampaignWork` | value | 2 | 待补 |
| 641 | `server/src/net/r2_original_own_native_status.ts:OriginalCreekMeterGuideObservation` | type | 4 | 待补 |
| 642 | `server/src/net/r2_original_own_native_status.ts:OriginalOwnFormalLiveStatus` | type | 6 | 待补 |
| 643 | `server/src/net/r2_original_own_native_status.ts:OriginalOwnFormalRegion` | type | 4 | 待补 |
| 644 | `server/src/net/r2_original_own_native_status.ts:OriginalOwnFormalStatusObservation` | type | 5 | 待补 |
| 645 | `server/src/net/room.ts:CarryCapacityPort` | type | 4 | 待补 |
| 646 | `server/src/net/room.ts:CraftCapacityReadPort` | type | 2 | 待补 |
| 647 | `server/src/net/room.ts:EffectValue` | type | 2 | 待补 |
| 648 | `server/src/net/room.ts:ItemReadPort` | type | 7 | 待补 |
| 649 | `server/src/net/room.ts:MemberSession` | type | 3 | 待补 |
| 650 | `server/src/net/room.ts:NativeBoboAltarRangeLossReadPort` | type | 2 | 待补 |
| 651 | `server/src/net/room.ts:NativeBoboDuplicateOfferingLossReadPort` | type | 2 | 待补 |
| 652 | `server/src/net/room.ts:NativeFeatherRangeLossReadPort` | type | 2 | 待补 |
| 653 | `server/src/net/room.ts:NativeToastWaterGunLossReadPort` | type | 2 | 待补 |
| 654 | `server/src/net/room.ts:TrustedVisitLanding` | type | 12 | 待补 |
| 655 | `server/src/net/room.ts:bindOrdinaryV1FinaleTownReturn` | value | 2 | 待补 |
| 656 | `server/src/net/room.ts:bindOrdinaryV1PickupFullRead` | value | 2 | 待补 |
| 657 | `server/src/net/room.ts:provesOriginalTownStorageInventory` | value | 4 | 待补 |
| 658 | `server/src/net/room.ts:takeOriginalTownStorageInventory` | value | 4 | 待补 |
| 659 | `server/src/net/schema.ts:removeBoss` | value | 2 | 待补 |
| 660 | `server/src/net/schema.ts:removeWildlife` | value | 2 | 待补 |
| 661 | `server/src/net/schema.ts:upsertBoss` | value | 2 | 待补 |
| 662 | `server/src/net/ws_server.ts:withOriginalWsAckedSeq` | value | 3 | 待补 |
| 663 | `server/src/npc/ai.ts:GmConfig` | type | 3 | 待补 |
| 664 | `server/src/npc/ai.ts:saveGmConfig` | value | 3 | 待补 |
| 665 | `server/src/npc/bed_port.ts:BedPortHooks` | type | 3 | 待补 |
| 666 | `server/src/npc/bed_port.ts:createBedPort` | value | 3 | 待补 |
| 667 | `server/src/npc/bed_scan.ts:BedCell` | type | 3 | 待补 |
| 668 | `server/src/npc/bed_scan.ts:BedSpot` | type | 4 | 待补 |
| 669 | `server/src/npc/bounty_port.ts:BountyAcceptOutcome` | type | 2 | 待补 |
| 670 | `server/src/npc/bounty_port.ts:BountyTurnInOutcome` | type | 2 | 待补 |
| 671 | `server/src/npc/breed_driver.ts:BreedChild` | type | 7 | 待补 |
| 672 | `server/src/npc/breed_driver.ts:BreedChildDialogue` | type | 4 | 待补 |
| 673 | `server/src/npc/breed_driver.ts:BreedDriverOptions` | type | 4 | 待补 |
| 674 | `server/src/npc/breed_driver.ts:BreedDriverStats` | type | 3 | 待补 |
| 675 | `server/src/npc/breed_driver.ts:NativeMixedBreedRoster` | type | 5 | 待补 |
| 676 | `server/src/npc/breed_driver.ts:listBredChildDialogue` | value | 2 | 待补 |
| 677 | `server/src/npc/dialogue.ts:QuestOutcome` | type | 2 | 待补 |
| 678 | `server/src/npc/dialogue.ts:QuestReward` | type | 2 | 待补 |
| 679 | `server/src/npc/harvest_scan.ts:HarvestReservation` | type | 3 | 待补 |
| 680 | `server/src/npc/harvest_scan.ts:HarvestSettlement` | type | 5 | 待补 |
| 681 | `server/src/npc/hunt_scan.ts:HuntMobView` | type | 8 | 待补 |
| 682 | `server/src/npc/hunt_scan.ts:HuntReservation` | type | 3 | 待补 |
| 683 | `server/src/npc/hunt_scan.ts:OriginalIncumbentHuntContact` | type | 4 | 待补 |
| 684 | `server/src/npc/hunt_scan.ts:OriginalIncumbentHuntHold` | type | 5 | 待补 |
| 685 | `server/src/npc/hunt_scan.ts:OriginalIncumbentHuntSelection` | type | 3 | 待补 |
| 686 | `server/src/npc/livingworld_limits.ts:LIVING_HEIR_POOL_TARGET` | value | 2 | 待补 |
| 687 | `server/src/npc/livingworld_limits.ts:LIVING_NPC_FAR_DISTANCE` | value | 2 | 待补 |
| 688 | `server/src/npc/livingworld_types.ts:ChronicleRow` | type | 13 | 待补 |
| 689 | `server/src/npc/livingworld_types.ts:DynamicQuestStats` | type | 5 | 待补 |
| 690 | `server/src/npc/livingworld_types.ts:NpcClassId` | type | 31 | 待补 |
| 691 | `server/src/npc/livingworld_types.ts:NpcGenealogyRow` | type | 15 | 待补 |
| 692 | `server/src/npc/livingworld_types.ts:NpcRelationRow` | type | 9 | 待补 |
| 693 | `server/src/npc/livingworld_types.ts:PlayerInventoryPort` | type | 20 | 待补 |
| 694 | `server/src/npc/livingworld_types.ts:QuestEscrowRow` | type | 11 | 待补 |
| 695 | `server/src/npc/npc_breed.ts:BedRef` | type | 6 | 待补 |
| 696 | `server/src/npc/npc_breed.ts:BreedGenes` | type | 2 | 待补 |
| 697 | `server/src/npc/npc_breed.ts:BreedWorldPort` | type | 4 | 待补 |
| 698 | `server/src/npc/npc_breed.ts:OrdinaryNativeComponentFamilyBasis` | type | 2 | 待补 |
| 699 | `server/src/npc/npc_breed.ts:OrdinaryNativeComponentStamp` | type | 6 | 待补 |
| 700 | `server/src/npc/npc_breed.ts:OriginalBornExitProgress` | type | 2 | 待补 |
| 701 | `server/src/npc/npc_breed.ts:OriginalMarkedApprenticeSeatProof` | type | 4 | 待补 |
| 702 | `server/src/npc/npc_breed.ts:archiveOrdinaryResidentBirth` | value | 2 | 待补 |
| 703 | `server/src/npc/npc_breed.ts:bindOrdinaryBirthColourRoom` | value | 2 | 待补 |
| 704 | `server/src/npc/npc_breed.ts:bindOrdinaryBornArchive` | value | 2 | 待补 |
| 705 | `server/src/npc/npc_breed.ts:captureOriginalOrdinaryComponentStamp` | value | 2 | 待补 |
| 706 | `server/src/npc/npc_breed.ts:confirmsCommittedOrdinaryBornRetirement` | value | 3 | 待补 |
| 707 | `server/src/npc/npc_breed.ts:confirmsCurrentOrdinaryGrownAdult` | value | 2 | 待补 |
| 708 | `server/src/npc/npc_breed.ts:confirmsCurrentOrdinaryNewborn` | value | 2 | 待补 |
| 709 | `server/src/npc/npc_breed.ts:confirmsKnownEarlierBornSeatParent` | value | 2 | 待补 |
| 710 | `server/src/npc/npc_breed.ts:confirmsOrdinaryBornRosterRetiredConflict` | value | 2 | 待补 |
| 711 | `server/src/npc/npc_breed.ts:confirmsOriginalOrdinaryAdultFinalBite` | value | 3 | 待补 |
| 712 | `server/src/npc/npc_breed.ts:confirmsOriginalOrdinaryBornChildGather` | value | 4 | 待补 |
| 713 | `server/src/npc/npc_breed.ts:confirmsOriginalOrdinaryBornChildMeal` | value | 2 | 待补 |
| 714 | `server/src/npc/npc_breed.ts:confirmsOriginalOrdinaryBornHotWork` | value | 8 | 待补 |
| 715 | `server/src/npc/npc_breed.ts:forwardSeatPerson` | value | 5 | 待补 |
| 716 | `server/src/npc/npc_breed.ts:isBoundOrdinaryFileNpcRoom` | value | 15 | 待补 |
| 717 | `server/src/npc/npc_breed.ts:originalBornExitProgress` | value | 2 | 待补 |
| 718 | `server/src/npc/npc_breed.ts:pinOriginalMarkedApprenticeSeat` | value | 2 | 待补 |
| 719 | `server/src/npc/npc_breed.ts:pinOriginalMarkedSeatHandoverPhase` | value | 2 | 待补 |
| 720 | `server/src/npc/npc_breed.ts:readCurrentOrdinaryBornWorkPreference` | value | 2 | 待补 |
| 721 | `server/src/npc/npc_breed.ts:readForwardResidentBirth` | value | 9 | 待补 |
| 722 | `server/src/npc/npc_breed.ts:readOriginalOrdinaryComponentBasis` | value | 2 | 待补 |
| 723 | `server/src/npc/npc_breed.ts:readOriginalOrdinaryComponentFamilyBasis` | value | 2 | 待补 |
| 724 | `server/src/npc/npc_breed.ts:recheckColdParentBirthRefsForHandover` | value | 2 | 待补 |
| 725 | `server/src/npc/npc_breed.ts:withForwardSeatOrigin` | value | 2 | 待补 |
| 726 | `server/src/npc/npc_life.ts:LifeState` | type | 10 | 待补 |
| 727 | `server/src/npc/npc_life.ts:OriginalMarkedApprenticeProjection` | type | 4 | 待补 |
| 728 | `server/src/npc/npc_life.ts:OriginalMarkedApprenticeWarmPin` | type | 2 | 待补 |
| 729 | `server/src/npc/npc_live.ts:bindNativeNpcPresence` | value | 8 | 待补 |
| 730 | `server/src/npc/npc_live.ts:bindOrdinaryHotCraftRead` | value | 2 | 待补 |
| 731 | `server/src/npc/npc_sim.ts:HotAdultCraftCompletion` | type | 2 | 待补 |
| 732 | `server/src/npc/npc_sim.ts:NPC_CRAFT_XP` | value | 5 | 待补 |
| 733 | `server/src/npc/npc_sim.ts:NPC_TICK_HZ` | value | 2 | 待补 |
| 734 | `server/src/npc/npc_sim.ts:NpcActiveBody` | type | 4 | 待补 |
| 735 | `server/src/npc/npc_sim.ts:NpcAgentView` | type | 5 | 待补 |
| 736 | `server/src/npc/npc_sim.ts:NpcBrainState` | type | 5 | 待补 |
| 737 | `server/src/npc/npc_sim.ts:NpcGuardedThreatRead` | type | 3 | 待补 |
| 738 | `server/src/npc/npc_sim.ts:NpcSim` | type | 3 | 待补 |
| 739 | `server/src/npc/npc_sim.ts:NpcSimStats` | type | 3 | 待补 |
| 740 | `server/src/npc/npc_sim.ts:OrdinaryColdBornExitIdentity` | type | 3 | 待补 |
| 741 | `server/src/npc/npc_sim.ts:ResidentPath` | type | 4 | 待补 |
| 742 | `server/src/npc/ordinary_born_component_candidates.ts:OrdinaryBornComponentCandidates` | type | 8 | 待补 |
| 743 | `server/src/npc/ordinary_born_component_candidates.ts:makeOrdinaryBornComponentCandidates` | value | 2 | 待补 |
| 744 | `server/src/npc/ordinary_born_component_candidates.ts:readOrdinaryBornComponentCandidates` | value | 2 | 待补 |
| 745 | `server/src/npc/r2_appearance_projection.ts:R2AppearanceManifest` | type | 5 | 待补 |
| 746 | `server/src/npc/r2_appearance_projection.ts:R2PartReview` | type | 5 | 待补 |
| 747 | `server/src/npc/r2_appearance_projection.ts:R2VisualStage` | type | 2 | 待补 |
| 748 | `server/src/npc/r2_birth_appearance.ts:R2BirthLookKey` | type | 2 | 待补 |
| 749 | `server/src/npc/r2_birth_appearance.ts:R2BirthPalette` | type | 2 | 待补 |
| 750 | `server/src/npc/r2_birth_appearance.ts:R2_BIRTH_LOOK_RULE` | value | 3 | 待补 |
| 751 | `server/src/npc/r2_birth_appearance.ts:planR2BirthAppearance` | value | 2 | 待补 |
| 752 | `server/src/npc/r2_dawn_council_schedule.ts:DAWN_COUNCIL_PERSON` | value | 6 | 待补 |
| 753 | `server/src/npc/r2_dawn_council_schedule.ts:createDawnCouncilSchedule` | value | 2 | 待补 |
| 754 | `server/src/npc/r2_fixed_role_continuity.ts:resolveR2FixedRoleService` | value | 2 | 待补 |
| 755 | `server/src/npc/r2_native_resident_room_scope.ts:R2NativeResidentRoomScope` | type | 15 | 待补 |
| 756 | `server/src/npc/r2_native_resident_room_scope.ts:matchesR2NativeResidentDefs` | value | 6 | 待补 |
| 757 | `server/src/npc/r2_native_resident_room_scope.ts:matchesR2NativeResidentRoom` | value | 4 | 待补 |
| 758 | `server/src/npc/r2_native_resident_room_scope.ts:pinR2NativeResidentRoom` | value | 4 | 待补 |
| 759 | `server/src/npc/r2_regional_resident_life_content.ts:r2RegionalResidentLifeFor` | value | 5 | 待补 |
| 760 | `server/src/npc/r2_resident_role_registry.ts:R2ResidentRegion` | type | 3 | 待补 |
| 761 | `server/src/npc/r2_resident_role_registry.ts:R2ResidentRoleKey` | type | 14 | 待补 |
| 762 | `server/src/npc/r2_resident_role_registry.ts:createR2ResidentRoleRegistry` | value | 4 | 待补 |
| 763 | `server/src/npc/r2_resident_role_registry.ts:isR2ResidentToken` | value | 1 | 待补 |
| 764 | `server/src/npc/r2_resident_role_runtime.ts:R2ResidentScene` | type | 2 | 待补 |
| 765 | `server/src/npc/r2_resident_role_runtime.ts:R2_RESIDENT_ROLE_JOURNAL_DDL` | value | 2 | 待补 |
| 766 | `server/src/npc/r2_resident_role_runtime.ts:mountR2ResidentRoles` | value | 2 | 待补 |
| 767 | `server/src/npc/r2_role_contact.ts:R2NpcContactPerson` | type | 5 | 待补 |
| 768 | `server/src/npc/r2_role_contact.ts:R2NpcContactTarget` | type | 3 | 待补 |
| 769 | `server/src/npc/story_witness.ts:StoryWitnessBusLike` | type | 4 | 待补 |
| 770 | `server/src/party/actions.ts:REFEREE_DESK_STOP_MODE` | value | 3 | 待补 |
| 771 | `server/src/party/modes.ts:BRIDGE_BOARD_ITEM_ID` | value | 3 | 待补 |
| 772 | `server/src/party/modes.ts:PartyContest` | type | 3 | 待补 |
| 773 | `server/src/party/modes.ts:PartyModeRuntime` | type | 2 | 待补 |
| 774 | `server/src/party/scoring.ts:Broadcast` | type | 2 | 待补 |
| 775 | `server/src/party/scoring.ts:Broadcaster` | type | 3 | 待补 |
| 776 | `server/src/party/scoring.ts:PaintGrid` | type | 3 | 待补 |
| 777 | `server/src/party/scoring.ts:RaceTimer` | type | 6 | 待补 |
| 778 | `server/src/party/scoring.ts:RewardLine` | type | 3 | 待补 |
| 779 | `server/src/party/scoring.ts:TeamKey` | type | 33 | 待补 |
| 780 | `server/src/party/scoring.ts:TeamScore` | type | 2 | 待补 |
| 781 | `server/src/party/scoring.ts:podiumBroadcast` | value | 2 | 待补 |
| 782 | `server/src/physics/carry.ts:ChainNode` | type | 2 | 待补 |
| 783 | `server/src/physics/carry.ts:JUMP_VZ` | value | 2 | 待补 |
| 784 | `server/src/physics/carry.ts:ThrowResult` | type | 2 | 待补 |
| 785 | `server/src/physics/world.ts:StepReport` | type | 3 | 待补 |
| 786 | `server/src/prank/actions.ts:CrownKnockOutcome` | type | 2 | 待补 |
| 787 | `server/src/prank/actions.ts:PrankActionOutcome` | type | 2 | 待补 |
| 788 | `server/src/prank/immunity.ts:EffectOrigin` | type | 2 | 待补 |
| 789 | `server/src/prank/immunity.ts:ShieldResolution` | type | 2 | 待补 |
| 790 | `server/src/prank/toys.ts:PrankToyDef` | type | 3 | 待补 |
| 791 | `server/src/prank/toys.ts:ToyStateFlag` | type | 5 | 待补 |
| 792 | `server/src/quests/mainline.ts:MainlineEventKind` | type | 2 | 待补 |
| 793 | `server/src/quests/mainline.ts:MainlineView` | type | 6 | 待补 |
| 794 | `server/src/quests/mainline_wiring.ts:MainlineBusPayload` | type | 2 | 待补 |
| 795 | `server/src/quests/mainline_wiring.ts:MainlineEnterRegionPayload` | type | 4 | 待补 |
| 796 | `server/src/quests/native_bounty_recovery.ts:NativeBountyAttempt` | type | 2 | 待补 |
| 797 | `server/src/quests/native_bounty_recovery.ts:NativeBountyOutcome` | type | 2 | 待补 |
| 798 | `server/src/quests/native_bounty_recovery.ts:OriginalNativeBountyNetCapacityRead` | type | 4 | 待补 |
| 799 | `server/src/quests/native_bounty_recovery.ts:OriginalNativeBountyOwnCold` | type | 5 | 待补 |
| 800 | `server/src/quests/native_bounty_recovery.ts:bindNativeBountyOutcome` | value | 2 | 待补 |
| 801 | `server/src/quests/native_bounty_recovery.ts:bindOriginalBountyNetActionRead` | value | 2 | 待补 |
| 802 | `server/src/quests/native_bounty_recovery.ts:carryOriginalBountyNetActionRead` | value | 2 | 待补 |
| 803 | `server/src/quests/native_bounty_recovery.ts:checkpointOriginalNativeBountyOwnCold` | value | 2 | 待补 |
| 804 | `server/src/quests/native_bounty_recovery.ts:fitsOriginalNativeBountyDeliveryNet` | value | 2 | 待补 |
| 805 | `server/src/quests/native_bounty_recovery.ts:nativeBountySettlementPending` | value | 4 | 待补 |
| 806 | `server/src/quests/native_bounty_recovery.ts:originalNativeBountyOwnColdOrder` | value | 3 | 待补 |
| 807 | `server/src/quests/native_bounty_recovery.ts:requiresOriginalNativeBountyOwnCold` | value | 2 | 待补 |
| 808 | `server/src/quests/r2_ch01_progress.ts:R2Ch01Command` | type | 3 | 待补 |
| 809 | `server/src/quests/r2_ch01_progress.ts:R2Ch01Fact` | type | 2 | 待补 |
| 810 | `server/src/quests/r2_ch01_progress.ts:R2Ch01Public` | type | 2 | 待补 |
| 811 | `server/src/quests/r2_ch01_progress.ts:R2Ch01RequestScope` | type | 15 | 待补 |
| 812 | `server/src/quests/r2_ch01_progress.ts:R2Ch01Save` | type | 6 | 待补 |
| 813 | `server/src/quests/r2_ch01_progress.ts:R2Ch01State` | type | 5 | 待补 |
| 814 | `server/src/quests/r2_ch01_progress.ts:R2_CH01_CHAPTER` | value | 5 | 待补 |
| 815 | `server/src/quests/r2_ch01_progress.ts:decideR2Ch01` | value | 7 | 待补 |
| 816 | `server/src/quests/r2_creek_bay_chapter.ts:CreekActionEvidence` | type | 11 | 待补 |
| 817 | `server/src/quests/r2_creek_bay_chapter.ts:CreekD2RecoveryPin` | type | 3 | 待补 |
| 818 | `server/src/quests/r2_creek_bay_chapter.ts:CreekEarlyChapterPin` | type | 3 | 待补 |
| 819 | `server/src/quests/r2_creek_bay_chapter.ts:CreekFirstWaterJournalRetryPin` | type | 2 | 待补 |
| 820 | `server/src/quests/r2_creek_bay_chapter.ts:CreekMinimumWitnessPin` | type | 2 | 待补 |
| 821 | `server/src/quests/r2_creek_bay_chapter.ts:CreekNativeStoryBodyOperation` | type | 4 | 待补 |
| 822 | `server/src/quests/r2_creek_bay_chapter.ts:CreekNativeSwitchAccess` | type | 2 | 待补 |
| 823 | `server/src/quests/r2_creek_bay_chapter.ts:CreekOriginalCourierReclaimPin` | type | 2 | 待补 |
| 824 | `server/src/quests/r2_creek_bay_chapter.ts:CreekOwnD2ChapterImage` | type | 2 | 待补 |
| 825 | `server/src/quests/r2_creek_bay_chapter.ts:CreekOwnD2SelectedPin` | type | 2 | 待补 |
| 826 | `server/src/quests/r2_creek_bay_chapter.ts:CreekPublicCommission` | type | 8 | 待补 |
| 827 | `server/src/quests/r2_creek_bay_chapter.ts:FORMAL_CREEK_REGISTRATION` | value | 3 | 待补 |
| 828 | `server/src/quests/r2_creek_bay_chapter.ts:FormalCreekHost` | type | 4 | 待补 |
| 829 | `server/src/quests/r2_creek_bay_chapter.ts:installFormalCreekChapter` | value | 2 | 待补 |
| 830 | `server/src/quests/r2_creek_native_maintenance_visit.ts:CreekMaintenanceVisitAuthority` | type | 6 | 待补 |
| 831 | `server/src/quests/r2_creek_native_maintenance_visit.ts:CreekNativeMaintenanceFact` | type | 10 | 待补 |
| 832 | `server/src/quests/r2_creek_native_maintenance_visit.ts:CreekNativeMaintenanceKind` | type | 2 | 待补 |
| 833 | `server/src/quests/r2_creek_native_maintenance_visit.ts:captureCreekMaintenanceVisit` | value | 6 | 待补 |
| 834 | `server/src/quests/r2_creek_native_maintenance_visit.ts:readCreekMaintenanceVisit` | value | 4 | 待补 |
| 835 | `server/src/quests/r2_creek_native_paired_order.ts:NativeCreekPairChapter` | type | 3 | 待补 |
| 836 | `server/src/quests/r2_creek_native_paired_order.ts:NativeCreekPairScope` | type | 2 | 待补 |
| 837 | `server/src/quests/r2_creek_native_paired_order.ts:NativeCreekPairSource` | type | 2 | 待补 |
| 838 | `server/src/quests/r2_creek_native_paired_order.ts:installNativeCreekPairedOrder` | value | 3 | 待补 |
| 839 | `server/src/quests/r2_creek_native_paired_order.ts:nativeCreekPairRootSubmitter` | value | 2 | 待补 |
| 840 | `server/src/quests/r2_creek_native_paired_order.ts:nativeCreekPairRootWater` | value | 2 | 待补 |
| 841 | `server/src/quests/r2_creek_native_paired_order.ts:verifiesNativeCreekPairRoot` | value | 4 | 待补 |
| 842 | `server/src/quests/r2_creek_original_own_d2_driver.ts:CreekOwnD2NativeAnswer` | type | 2 | 待补 |
| 843 | `server/src/quests/r2_creek_original_own_d2_driver.ts:CreekOwnD2NativeReply` | type | 3 | 待补 |
| 844 | `server/src/quests/r2_creek_original_own_d2_driver.ts:bindOriginalCreekOwnD2Driver` | value | 3 | 待补 |
| 845 | `server/src/quests/r2_fixed_quest.ts:R2FixedAction` | type | 6 | 待补 |
| 846 | `server/src/quests/r2_fixed_quest.ts:R2FixedCompletionDraft` | type | 8 | 待补 |
| 847 | `server/src/quests/r2_fixed_quest.ts:R2FixedPartySnapshot` | type | 8 | 待补 |
| 848 | `server/src/quests/r2_fixed_quest.ts:R2FixedState` | type | 3 | 待补 |
| 849 | `server/src/quests/r2_fixed_quest.ts:createR2FixedState` | value | 4 | 待补 |
| 850 | `server/src/quests/r2_fixed_quest.ts:decideR2FixedQuest` | value | 6 | 待补 |
| 851 | `server/src/quests/r2_orchard_first_chapter.ts:ORCHARD_CHAPTER_FEET` | value | 4 | 待补 |
| 852 | `server/src/quests/r2_orchard_first_chapter.ts:ORCHARD_PERSONAL_FIRST_CHAPTER` | value | 3 | 待补 |
| 853 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardChapterJ` | type | 4 | 待补 |
| 854 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardChapterMills` | type | 7 | 待补 |
| 855 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardChapterRoot` | type | 26 | 待补 |
| 856 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardChapterScope` | type | 5 | 待补 |
| 857 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardChapterSurvey` | type | 2 | 待补 |
| 858 | `server/src/quests/r2_orchard_first_chapter.ts:OrchardOwnLocalArrival` | type | 4 | 待补 |
| 859 | `server/src/quests/r2_orchard_first_chapter.ts:bindOrchardOwnLocalFirstChapter` | value | 6 | 待补 |
| 860 | `server/src/quests/r2_orchard_first_chapter.ts:bindOrchardPersonalFirstChapter` | value | 3 | 待补 |
| 861 | `server/src/quests/r2_orchard_first_chapter.ts:ownsOrchardChapterRead` | value | 4 | 待补 |
| 862 | `server/src/rooms/effects.ts:RoomEffectState` | type | 3 | 待补 |
| 863 | `server/src/sim/r2_clockwork_archive_relay_gallery.ts:RelayGalleryReceipt` | type | 2 | 待补 |
| 864 | `server/src/sim/r2_clockwork_archive_relay_gallery.ts:bindClockworkCaseRelayDuty` | value | 2 | 待补 |
| 865 | `server/src/sim/r2_cloud_cable_isles_preview.ts:CloudDockKit` | type | 13 | 待补 |
| 866 | `server/src/sim/r2_cloud_cable_isles_preview.ts:CloudDockSeat` | type | 10 | 待补 |
| 867 | `server/src/sim/r2_cloud_cable_isles_preview.ts:createCloudDockPractice` | value | 2 | 待补 |
| 868 | `server/src/sim/r2_creek_bay_courier.ts:R2CreekBayCourierBacking` | type | 15 | 待补 |
| 869 | `server/src/sim/r2_creek_bay_courier.ts:R2CreekBayCourierDelivery` | type | 3 | 待补 |
| 870 | `server/src/sim/r2_creek_bay_courier.ts:R2CreekBayCourierTrip` | type | 6 | 待补 |
| 871 | `server/src/sim/r2_creek_bay_courier.ts:attachCreekBayCourier` | value | 5 | 待补 |
| 872 | `server/src/sim/r2_creek_bay_courier.ts:reopenCreekBayCourier` | value | 3 | 待补 |
| 873 | `server/src/sim/r2_creek_bay_courier.ts:withCreekBayCourierStations` | value | 5 | 待补 |
| 874 | `server/src/sim/r2_creek_bay_personal.ts:R2CreekPersonalFact` | type | 2 | 待补 |
| 875 | `server/src/sim/r2_creek_bay_personal.ts:planCreekPersonal` | value | 2 | 待补 |
| 876 | `server/src/sim/r2_creek_bay_personal.ts:projectCreekPersonal` | value | 2 | 待补 |
| 877 | `server/src/sim/r2_creek_bay_preview.ts:R2CreekBayWaterCommissioner` | type | 3 | 待补 |
| 878 | `server/src/sim/r2_creek_bay_story_journal.ts:R2CreekStoryJournalRead` | type | 2 | 待补 |
| 879 | `server/src/sim/r2_creek_beaver_shore.ts:CreekD3C1Stamp` | type | 2 | 待补 |
| 880 | `server/src/sim/r2_creek_beaver_shore.ts:CreekEcologyWindow` | type | 4 | 待补 |
| 881 | `server/src/sim/r2_creek_beaver_shore.ts:D3_BEAVER_SHORE` | value | 4 | 待补 |
| 882 | `server/src/sim/r2_creek_beaver_shore.ts:bindCreekBeaverShore` | value | 2 | 待补 |
| 883 | `server/src/sim/r2_creek_filter_maintenance.ts:bindCreekFilterMaintenance` | value | 2 | 待补 |
| 884 | `server/src/sim/r2_creek_formal_post.ts:CreekPostValveProof` | type | 3 | 待补 |
| 885 | `server/src/sim/r2_creek_formal_post.ts:hasCreekPostWorkVitals` | value | 11 | 待补 |
| 886 | `server/src/sim/r2_creek_formal_post.ts:hasOriginalFormalCreekPostSchema` | value | 18 | 待补 |
| 887 | `server/src/sim/r2_creek_formal_post.ts:mountFormalCreekPost` | value | 2 | 待补 |
| 888 | `server/src/sim/r2_creek_repair_room.ts:CreekLiveWater` | type | 10 | 待补 |
| 889 | `server/src/sim/r2_creek_repair_room.ts:bindFormalCreekRepairRoom` | value | 4 | 待补 |
| 890 | `server/src/sim/r2_creek_repair_room.ts:hasOriginalCreekFirstWaterSchema` | value | 26 | 待补 |
| 891 | `server/src/sim/r2_creek_repair_works.ts:CREEK_D1_STATIONS` | value | 6 | 待补 |
| 892 | `server/src/sim/r2_creek_repair_works.ts:CreekRepairWorksHost` | type | 3 | 待补 |
| 893 | `server/src/sim/r2_creek_repair_works.ts:creekSolverIdentity` | value | 3 | 待补 |
| 894 | `server/src/sim/r2_creek_repair_works.ts:installCreekRepairWorks` | value | 2 | 待补 |
| 895 | `server/src/sim/r2_creek_repair_works.ts:isCreekD1BenchStand` | value | 2 | 待补 |
| 896 | `server/src/sim/r2_creek_repair_works.ts:isCreekD1ControlStand` | value | 5 | 待补 |
| 897 | `server/src/sim/r2_creek_workshop_supply_host.ts:bindCreekWorkshopSupply` | value | 2 | 待补 |
| 898 | `server/src/sim/r2_crimson_windpass_preview.ts:WindpassCalibrator` | type | 4 | 待补 |
| 899 | `server/src/sim/r2_crimson_windpass_preview.ts:WindpassSeat` | type | 8 | 待补 |
| 900 | `server/src/sim/r2_crimson_windpass_preview.ts:createCrimsonWindpassW8Practice` | value | 3 | 待补 |
| 901 | `server/src/sim/r2_dawn_berry_potion.ts:DawnBerryPotionStock` | type | 2 | 待补 |
| 902 | `server/src/sim/r2_dawn_berry_potion.ts:bindDawnBerryPotionOnBody` | value | 3 | 待补 |
| 903 | `server/src/sim/r2_dawn_berry_potion.ts:copyDawnBerryPotionStock` | value | 2 | 待补 |
| 904 | `server/src/sim/r2_dawn_berry_potion.ts:dawnBerryBrewReadinessOf` | value | 3 | 待补 |
| 905 | `server/src/sim/r2_dawn_berry_potion.ts:dawnBerryTrainingReadinessOf` | value | 2 | 待补 |
| 906 | `server/src/sim/r2_dawn_creek_passage.ts:DawnCreekJournalPassageOptions` | type | 7 | 待补 |
| 907 | `server/src/sim/r2_dawn_creek_room_binding.ts:DawnCreekJournalRoomBindingOptions` | type | 2 | 待补 |
| 908 | `server/src/sim/r2_dawn_creek_room_binding.ts:DawnCreekRoomBindingOptions` | type | 2 | 待补 |
| 909 | `server/src/sim/r2_dawn_creek_room_binding.ts:installDawnCreekRoomBindings` | value | 3 | 待补 |
| 910 | `server/src/sim/r2_dawn_starter_foraging.ts:DawnStarterEconomyOptions` | type | 5 | 待补 |
| 911 | `server/src/sim/r2_dawn_starter_foraging.ts:dawnStarterTrainingOf` | value | 2 | 待补 |
| 912 | `server/src/sim/r2_dawn_starter_pickup_port.ts:installDawnStarterEconomyWithPickup` | value | 4 | 待补 |
| 913 | `server/src/sim/r2_dawn_town_preview.ts:DawnTownBookmark` | type | 2 | 待补 |
| 914 | `server/src/sim/r2_dawn_town_preview.ts:DawnTownShift` | type | 2 | 待补 |
| 915 | `server/src/sim/r2_night_kiln_shift_story.ts:NightKilnK9Options` | type | 2 | 待补 |
| 916 | `server/src/sim/r2_night_kiln_shift_story.ts:NightKilnShiftRecord` | type | 2 | 待补 |
| 917 | `server/src/sim/r2_night_kiln_shift_story.ts:NightKilnShiftSeat` | type | 3 | 待补 |
| 918 | `server/src/sim/r2_orchard_loaded_shaft.ts:OrchardShaftAuthority` | type | 6 | 待补 |
| 919 | `server/src/sim/r2_orchard_loaded_shaft.ts:OrchardShaftColdOperation` | type | 2 | 待补 |
| 920 | `server/src/sim/r2_orchard_loaded_shaft.ts:OrchardShaftColdPaid` | type | 3 | 待补 |
| 921 | `server/src/sim/r2_orchard_loaded_shaft.ts:OrchardShaftLoad` | type | 8 | 待补 |
| 922 | `server/src/sim/r2_orchard_loaded_shaft.ts:OrchardShaftWork` | type | 7 | 待补 |
| 923 | `server/src/sim/r2_orchard_loaded_shaft.ts:bindOrchardLoadedShaft` | value | 2 | 待补 |
| 924 | `server/src/sim/r2_orchard_mill_race.ts:OrchardWheel` | type | 9 | 待补 |
| 925 | `server/src/sim/r2_orchard_mill_race.ts:brakeLoad` | value | 4 | 待补 |
| 926 | `server/src/sim/r2_orchard_mill_race.ts:mountOrchardRaces` | value | 2 | 待补 |
| 927 | `server/src/sim/r2_orchard_sugar_transfer.ts:OrchardSugarReceipt` | type | 3 | 待补 |
| 928 | `server/src/sim/r2_orchard_valley_preview.ts:OrchardBatch` | type | 2 | 待补 |
| 929 | `server/src/sim/r2_orchard_valley_preview.ts:createOrchardTransferSource` | value | 2 | 待补 |
| 930 | `server/src/sim/r2_salt_tide_beacon_story.ts:SaltBeaconStoryRecord` | type | 2 | 待补 |
| 931 | `server/src/sim/r2_salt_tide_beacon_story.ts:SaltBeaconStorySeat` | type | 3 | 待补 |
| 932 | `server/src/sim/r2_salt_tide_beacon_story.ts:createSaltBeaconArchiveLanding` | value | 2 | 待补 |
| 933 | `server/src/sim/r2_sugar_tide_shoal_preview.ts:SugarTideBatch` | type | 6 | 待补 |
| 934 | `server/src/sim/r2_sugar_tide_shoal_preview.ts:SugarTideSeat` | type | 5 | 待补 |
| 935 | `server/src/sim/r2_sugar_tide_shoal_preview.ts:createSugarTransferReceiver` | value | 2 | 待补 |
| 936 | `server/src/sim/r2_wind_cloud_dispatch.ts:WindCloudReceipt` | type | 4 | 待补 |
| 937 | `server/src/sim/r2_wind_cloud_dispatch.ts:WindCloudReply` | type | 2 | 待补 |
| 938 | `server/src/sim/r2_wind_cloud_dispatch.ts:WindCloudWalkedInstallOptions` | type | 2 | 待补 |
| 939 | `server/src/sim/r2_wind_cloud_dispatch.ts:installWindCloudWalkedDispatch` | value | 2 | 待补 |
| 940 | `server/src/sim/r2_windpass_fox_counter_trial.ts:FoxCounterSeat` | type | 2 | 待补 |
| 941 | `server/src/sim/r2_windpass_fox_counter_trial.ts:createWindpassFoxGateP1Trial` | value | 3 | 待补 |
| 942 | `server/src/sim/world_debts.ts:WorldDebtRow` | type | 2 | 待补 |
| 943 | `server/src/sim/world_fluid_512.ts:packWorldFluid512` | value | 2 | 待补 |
| 944 | `server/src/sim/world_fluid_512.ts:readWorldFluid512` | value | 2 | 待补 |
| 945 | `server/src/sim/world_sim.ts:NativeBasicWildlifeHit` | type | 3 | 待补 |
| 946 | `server/src/sim/world_sim.ts:OriginalOrchardPersonalFullClock` | type | 6 | 待补 |
| 947 | `server/src/sim/world_sim.ts:WorldArchiveReceipt` | type | 3 | 待补 |
| 948 | `server/src/sim/world_sim.ts:WorldArchiveRequest` | type | 2 | 待补 |
| 949 | `server/src/sim/world_sim.ts:WorldArchiveSink` | type | 4 | 待补 |
| 950 | `server/src/sim/world_sim.ts:bindNativeLongPlayerSnapshotOmission` | value | 2 | 待补 |
| 951 | `server/src/sim/world_sim.ts:bindOrdinaryV1BasicWhiffGuard` | value | 2 | 待补 |
| 952 | `server/src/sim/world_sim.ts:bindOrdinaryV1ProgressionRead` | value | 2 | 待补 |
| 953 | `server/src/sim/world_sim.ts:bindOrdinaryV1TouchReviveContinuity` | value | 2 | 待补 |
| 954 | `server/src/sim/world_sim.ts:bindOriginalOrdinaryNativeAutoSoil` | value | 2 | 待补 |
| 955 | `server/src/sim/world_sim.ts:bindOriginalOrdinarySpawnLightGrid` | value | 2 | 待补 |
| 956 | `server/src/sim/world_sim.ts:bindOriginalOrdinaryValleyCrabPinch` | value | 2 | 待补 |
| 957 | `server/src/sim/world_sim.ts:readOriginalNativeAutoCropSoilError` | value | 2 | 待补 |
| 958 | `server/src/social/afk.ts:AfkPlayer` | type | 2 | 待补 |
| 959 | `server/src/systems/alchemy_lab.ts:ALCHEMY_LAB_SYSTEM` | value | 2 | 待补 |
| 960 | `server/src/systems/alchemy_lab.ts:BrewInput` | type | 3 | 待补 |
| 961 | `server/src/systems/alchemy_lab.ts:BrewOutcome` | type | 3 | 待补 |
| 962 | `server/src/systems/alchemy_lab.ts:Gallery` | type | 2 | 待补 |
| 963 | `server/src/systems/alchemy_lab.ts:GalleryEntry` | type | 2 | 待补 |
| 964 | `server/src/systems/depot.ts:BuyOnceOutcome` | type | 2 | 待补 |
| 965 | `server/src/systems/depot.ts:BuyResult` | type | 2 | 待补 |
| 966 | `server/src/systems/depot.ts:DEPOT_SYSTEM` | value | 2 | 待补 |
| 967 | `server/src/systems/depot.ts:NativeStorefront` | type | 5 | 待补 |
| 968 | `server/src/systems/depot.ts:PriceTable` | type | 3 | 待补 |
| 969 | `server/src/systems/depot.ts:StorefrontBuy` | type | 2 | 待补 |
| 970 | `server/src/systems/depot.ts:StorefrontCommit` | type | 4 | 待补 |
| 971 | `server/src/systems/depot.ts:StorefrontRequest` | type | 6 | 待补 |
| 972 | `server/src/systems/depot.ts:buyStorefrontOnce` | value | 2 | 待补 |
| 973 | `server/src/systems/depot.ts:readStorefrontRequest` | value | 4 | 待补 |
| 974 | `server/src/systems/depot.ts:storefrontCatalog` | value | 2 | 待补 |
| 975 | `server/src/systems/depot.ts:storefrontOrderSeen` | value | 2 | 待补 |
| 976 | `server/src/systems/greenhouse.ts:GREENHOUSE_SYSTEM` | value | 2 | 待补 |
| 977 | `server/src/systems/greenhouse.ts:Weather` | value | 7 | 待补 |
| 978 | `server/src/systems/idempotency.ts:mergeSettlementLedger` | value | 2 | 待补 |
| 979 | `server/src/systems/idempotency.ts:settlementEntries` | value | 3 | 待补 |
| 980 | `server/src/systems/intake.ts:roomSystemsPortOf` | value | 6 | 待补 |
| 981 | `server/src/systems/ranch.ts:RANCH_SYSTEM` | value | 2 | 待补 |
| 982 | `server/src/systems/ranch.ts:RanchAnimal` | type | 16 | 待补 |
| 983 | `server/src/systems/ranch.ts:RanchDayResult` | type | 7 | 待补 |
| 984 | `server/src/systems/ranch.ts:RanchOnceOutcome` | type | 2 | 待补 |
| 985 | `server/src/systems/wiring.ts:CropCellState` | type | 9 | 待补 |
| 986 | `server/src/systems/wiring.ts:GalleryDisplayRow` | type | 4 | 待补 |
| 987 | `server/src/systems/wiring.ts:GrowInput` | type | 2 | 待补 |
| 988 | `server/src/systems/wiring.ts:HarvestRow` | type | 7 | 待补 |
| 989 | `server/src/systems/wiring.ts:gatherMulOf` | value | 1 | 待补 |
| 990 | `server/src/systems/wiring.ts:producedItemIdOf` | value | 2 | 待补 |
| 991 | `server/src/wiring/components.ts:SPEC_BY_KIND` | value | 2 | 待补 |
| 992 | `server/src/wiring/graph.ts:ComponentContext` | type | 2 | 待补 |
| 993 | `server/src/wiring/graph.ts:ComponentNode` | type | 6 | 待补 |
| 994 | `server/src/wiring/graph.ts:registerComponentKind` | value | 41 | 待补 |
| 995 | `server/src/wiring/logistics.ts:ARM_BATCH` | value | 2 | 待补 |
| 996 | `server/src/wiring/logistics.ts:ArmState` | type | 2 | 待补 |
| 997 | `server/src/wiring/logistics.ts:ConveyorState` | type | 2 | 待补 |
| 998 | `server/src/wiring/logistics.ts:DIR_DX` | value | 6 | 待补 |
| 999 | `server/src/wiring/logistics.ts:DIR_DY` | value | 6 | 待补 |
| 1000 | `server/src/wiring/logistics.ts:DrillState` | type | 2 | 待补 |
| 1001 | `server/src/wiring/logistics.ts:LogisticsLine` | type | 6 | 待补 |
| 1002 | `server/src/wiring/logistics.ts:LogisticsTickReport` | type | 2 | 待补 |
| 1003 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_CHAPTER` | value | 8 | 待补 |
| 1004 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_CONTENT` | value | 11 | 待补 |
| 1005 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_MAP` | value | 5 | 待补 |
| 1006 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_NODES` | value | 40 | 待补 |
| 1007 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_REHEARSAL` | value | 2 | 待补 |
| 1008 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_ROADS` | value | 3 | 待补 |
| 1009 | `server/src/world/chapters/clockwork_archive_scene.ts:ARCHIVE_SAMPLES` | value | 5 | 待补 |
| 1010 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_CHAPTER` | value | 5 | 待补 |
| 1011 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_CONTENT` | value | 8 | 待补 |
| 1012 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_MAP` | value | 10 | 待补 |
| 1013 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_MARKS` | value | 7 | 待补 |
| 1014 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_NODES` | value | 15 | 待补 |
| 1015 | `server/src/world/chapters/cloud_cable_isles_scene.ts:CLOUD_DOCK_SERVICE_CIRCUITS_MAP` | value | 2 | 待补 |
| 1016 | `server/src/world/chapters/cloud_cable_isles_scene.ts:buildCloudDockServiceCircuitsLayout` | value | 2 | 待补 |
| 1017 | `server/src/world/chapters/creek_bay_graybox.ts:CreekBayRoute` | type | 5 | 待补 |
| 1018 | `server/src/world/chapters/creek_bay_hydraulics.ts:CREEK_BAY_HYDRAULIC_MAP_VERSION` | value | 34 | 待补 |
| 1019 | `server/src/world/chapters/creek_bay_hydraulics.ts:CreekBayHydraulicTerrain` | type | 5 | 待补 |
| 1020 | `server/src/world/chapters/creek_bay_hydraulics.ts:HydraulicLevelSample` | type | 2 | 待补 |
| 1021 | `server/src/world/chapters/creek_bay_hydraulics.ts:createCreekBayCourierHydraulicTrial` | value | 2 | 待补 |
| 1022 | `server/src/world/chapters/creek_bay_hydraulics.ts:createCreekBayEcologyHydraulicTrial` | value | 2 | 待补 |
| 1023 | `server/src/world/chapters/creek_bay_hydraulics.ts:createCreekBayRepairHydraulicTrial` | value | 2 | 待补 |
| 1024 | `server/src/world/chapters/creek_bay_hydraulics.ts:creekBayDownstreamInRange` | value | 5 | 待补 |
| 1025 | `server/src/world/chapters/creek_bay_hydraulics.ts:readCreekBayHydraulicGauges` | value | 34 | 待补 |
| 1026 | `server/src/world/chapters/creek_bay_post_stations.ts:CREEK_POST_STATIONS` | value | 15 | 待补 |
| 1027 | `server/src/world/chapters/creek_bay_post_stations.ts:CREEK_POST_STATIONS_VERSION` | value | 20 | 待补 |
| 1028 | `server/src/world/chapters/creek_bay_post_stations.ts:CreekPostStation` | type | 4 | 待补 |
| 1029 | `server/src/world/chapters/creek_bay_post_stations.ts:formalPostFixtureAt` | value | 4 | 待补 |
| 1030 | `server/src/world/chapters/creek_bay_post_stations.ts:formalPostTrialInput` | value | 9 | 待补 |
| 1031 | `server/src/world/chapters/creek_bay_post_stations.ts:planFormalCreekPostStations` | value | 8 | 待补 |
| 1032 | `server/src/world/chapters/creek_bay_supply_sites.ts:CREEK_SUPPLY_BENCH` | value | 8 | 待补 |
| 1033 | `server/src/world/chapters/creek_bay_supply_sites.ts:CREEK_SUPPLY_KINDS` | value | 4 | 待补 |
| 1034 | `server/src/world/chapters/creek_bay_supply_sites.ts:CREEK_SUPPLY_SITES` | value | 11 | 待补 |
| 1035 | `server/src/world/chapters/creek_bay_supply_sites.ts:CREEK_SUPPLY_VERSION` | value | 6 | 待补 |
| 1036 | `server/src/world/chapters/creek_bay_supply_sites.ts:isCreekWorkFloor` | value | 2 | 待补 |
| 1037 | `server/src/world/chapters/creek_bay_supply_sites.ts:planCreekSupplySites` | value | 4 | 待补 |
| 1038 | `server/src/world/chapters/creek_bay_terrain.ts:CREEK_BAY_PREVIEW_MAP_VERSION` | value | 2 | 待补 |
| 1039 | `server/src/world/chapters/creek_bay_terrain.ts:CREEK_BAY_WORKSHOP_BOARD` | value | 10 | 待补 |
| 1040 | `server/src/world/chapters/creek_bay_terrain.ts:CreekBayPreviewTerrain` | type | 2 | 待补 |
| 1041 | `server/src/world/chapters/creek_orchard_thresholds.ts:CREEK_ORCHARD_PADS` | value | 2 | 待补 |
| 1042 | `server/src/world/chapters/creek_orchard_thresholds.ts:creekNorthPath` | value | 2 | 待补 |
| 1043 | `server/src/world/chapters/creek_orchard_thresholds.ts:orchardDryGatePath` | value | 2 | 待补 |
| 1044 | `server/src/world/chapters/crimson_windpass_scene.ts:WINDPASS_CHAPTER` | value | 11 | 待补 |
| 1045 | `server/src/world/chapters/crimson_windpass_scene.ts:WINDPASS_CONTENT` | value | 14 | 待补 |
| 1046 | `server/src/world/chapters/crimson_windpass_scene.ts:WINDPASS_CREEK_APPROACH` | value | 3 | 待补 |
| 1047 | `server/src/world/chapters/crimson_windpass_scene.ts:WINDPASS_CREEK_APPROACH_MAP` | value | 3 | 待补 |
| 1048 | `server/src/world/chapters/crimson_windpass_scene.ts:WINDPASS_SHIFT_MARKS` | value | 8 | 待补 |
| 1049 | `server/src/world/chapters/crimson_windpass_scene.ts:WindpassCell` | type | 5 | 待补 |
| 1050 | `server/src/world/chapters/crimson_windpass_scene.ts:buildCrimsonWindpassCreekApproachScene` | value | 2 | 待补 |
| 1051 | `server/src/world/chapters/dawn_berry_potion_scene.ts:DAWN_BERRY_POTION_MAP` | value | 3 | 待补 |
| 1052 | `server/src/world/chapters/dawn_berry_potion_scene.ts:DAWN_BERRY_POTION_SITES` | value | 10 | 待补 |
| 1053 | `server/src/world/chapters/dawn_berry_potion_scene.ts:DAWN_BERRY_POTION_TEXT` | value | 2 | 待补 |
| 1054 | `server/src/world/chapters/dawn_starter_foraging_scene.ts:DAWN_STARTER_FORAGE` | value | 13 | 待补 |
| 1055 | `server/src/world/chapters/dawn_starter_foraging_scene.ts:DAWN_STARTER_SOURCE_KEYS` | value | 2 | 待补 |
| 1056 | `server/src/world/chapters/dawn_starter_foraging_scene.ts:isDawnStarterSource` | value | 5 | 待补 |
| 1057 | `server/src/world/chapters/dawn_town_scene.ts:DAWN_TOWN_CHAPTER` | value | 10 | 待补 |
| 1058 | `server/src/world/chapters/dawn_town_scene.ts:DAWN_TOWN_CONTENT` | value | 17 | 待补 |
| 1059 | `server/src/world/chapters/dawn_town_scene.ts:DAWN_TOWN_NODES` | value | 20 | 待补 |
| 1060 | `server/src/world/chapters/dawn_town_scene.ts:DAWN_TOWN_VERSION` | value | 27 | 待补 |
| 1061 | `server/src/world/chapters/dawn_town_scene.ts:DawnTownCell` | type | 4 | 待补 |
| 1062 | `server/src/world/chapters/kiln_archive_case_scene.ts:ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP` | value | 2 | 待补 |
| 1063 | `server/src/world/chapters/kiln_archive_case_scene.ts:ArchiveLead` | type | 7 | 待补 |
| 1064 | `server/src/world/chapters/kiln_archive_case_scene.ts:CASE_NOTICE` | value | 2 | 待补 |
| 1065 | `server/src/world/chapters/kiln_archive_case_scene.ts:CLOCKWORK_CASE_RELAY_MAP` | value | 7 | 待补 |
| 1066 | `server/src/world/chapters/kiln_archive_case_scene.ts:CLOCKWORK_RELAY_FIXTURES` | value | 1 | 待补 |
| 1067 | `server/src/world/chapters/kiln_archive_case_scene.ts:KILN_NATIVE_HEAT_LAYOUT` | value | 4 | 待补 |
| 1068 | `server/src/world/chapters/kiln_archive_case_scene.ts:KILN_NATIVE_HOT_CHARGE` | value | 4 | 待补 |
| 1069 | `server/src/world/chapters/kiln_archive_case_scene.ts:NIGHT_KILN_MAINTENANCE_AUTHOR_MAP` | value | 6 | 待补 |
| 1070 | `server/src/world/chapters/kiln_archive_case_scene.ts:NIGHT_KILN_PRIVATE_HEAT_MAP` | value | 6 | 待补 |
| 1071 | `server/src/world/chapters/kiln_archive_case_scene.ts:RELAY_PADS` | value | 4 | 待补 |
| 1072 | `server/src/world/chapters/kiln_archive_case_scene.ts:buildArchiveFoyerServiceCircuitLayout` | value | 2 | 待补 |
| 1073 | `server/src/world/chapters/kiln_archive_case_scene.ts:buildClockworkRelayGalleryLayout` | value | 1 | 待补 |
| 1074 | `server/src/world/chapters/kiln_archive_case_scene.ts:buildNightKilnMaintenanceAuthorScene` | value | 6 | 待补 |
| 1075 | `server/src/world/chapters/kiln_archive_case_scene.ts:buildNightKilnPrivateHeatScene` | value | 5 | 待补 |
| 1076 | `server/src/world/chapters/kiln_archive_case_scene.ts:expandNativeKilnPoints` | value | 8 | 待补 |
| 1077 | `server/src/world/chapters/night_kiln_scene.ts:KILN_NODES` | value | 53 | 待补 |
| 1078 | `server/src/world/chapters/night_kiln_scene.ts:KILN_ROADS` | value | 11 | 待补 |
| 1079 | `server/src/world/chapters/night_kiln_scene.ts:NIGHT_KILN_CHAPTER` | value | 24 | 待补 |
| 1080 | `server/src/world/chapters/night_kiln_scene.ts:NIGHT_KILN_CONTENT` | value | 6 | 待补 |
| 1081 | `server/src/world/chapters/night_kiln_scene.ts:NIGHT_KILN_MAP` | value | 11 | 待补 |
| 1082 | `server/src/world/chapters/night_kiln_shift_story_scene.ts:KILN_SHIFT_TEXT` | value | 11 | 待补 |
| 1083 | `server/src/world/chapters/orchard_valley_scene.ts:FIRST_WHEAT` | value | 7 | 待补 |
| 1084 | `server/src/world/chapters/orchard_valley_scene.ts:MILL_RACES` | value | 9 | 待补 |
| 1085 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_CHAPTER` | value | 28 | 待补 |
| 1086 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_CONTENT` | value | 11 | 待补 |
| 1087 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_FIELDS` | value | 17 | 待补 |
| 1088 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_MILL_RACES` | value | 16 | 待补 |
| 1089 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_NODES` | value | 72 | 待补 |
| 1090 | `server/src/world/chapters/orchard_valley_scene.ts:ORCHARD_PLOTS` | value | 17 | 待补 |
| 1091 | `server/src/world/chapters/orchard_valley_scene.ts:OrchardCell` | type | 41 | 待补 |
| 1092 | `server/src/world/chapters/orchard_valley_scene.ts:buildOrchardHighBank` | value | 2 | 待补 |
| 1093 | `server/src/world/chapters/orchard_valley_scene.ts:buildOrchardMillRaces` | value | 10 | 待补 |
| 1094 | `server/src/world/chapters/r2_creek_early_branch_geography.ts:CREEK_EARLY_BRANCH_GEOGRAPHY` | value | 4 | 待补 |
| 1095 | `server/src/world/chapters/r2_kiln_salt_dry_cliff_pair.ts:K8T1DryCell` | type | 3 | 待补 |
| 1096 | `server/src/world/chapters/r2_kiln_salt_dry_cliff_pair.ts:PrivateK8T1DryPlan` | type | 2 | 待补 |
| 1097 | `server/src/world/chapters/r2_kiln_salt_dry_cliff_pair.ts:buildPrivateK8T1DryCliffPair` | value | 2 | 待补 |
| 1098 | `server/src/world/chapters/r2_local_dry_retreat.ts:localPublicFootprint` | value | 5 | 待补 |
| 1099 | `server/src/world/chapters/r2_local_dry_retreat.ts:readLocalDryRetreat` | value | 4 | 待补 |
| 1100 | `server/src/world/chapters/r2_local_dry_retreat.ts:withR2AuthorCoastPaving` | value | 12 | 待补 |
| 1101 | `server/src/world/chapters/r2_night_kiln_encounter_scene.ts:NIGHT_KILN_ENCOUNTER_MAP` | value | 2 | 待补 |
| 1102 | `server/src/world/chapters/r2_night_kiln_encounter_scene.ts:NIGHT_KILN_PRIVATE_JOINT_MAP` | value | 9 | 待补 |
| 1103 | `server/src/world/chapters/r2_night_kiln_encounter_scene.ts:NIGHT_KILN_PRIVATE_JOINT_SEED` | value | 4 | 待补 |
| 1104 | `server/src/world/chapters/r2_night_kiln_encounter_scene.ts:NIGHT_KILN_WEST_CAMPS` | value | 2 | 待补 |
| 1105 | `server/src/world/chapters/r2_night_kiln_encounter_scene.ts:buildNightKilnWestEncounters` | value | 2 | 待补 |
| 1106 | `server/src/world/chapters/r2_night_kiln_joint_layout.ts:NIGHT_KILN_PRIVATE_JOINT_MODE` | value | 12 | 待补 |
| 1107 | `server/src/world/chapters/r2_night_kiln_joint_layout.ts:buildNightKilnPrivateJointScene` | value | 3 | 待补 |
| 1108 | `server/src/world/chapters/salt_archive_landing_scene.ts:SALT_ARCHIVE_LANDING_MAP` | value | 10 | 待补 |
| 1109 | `server/src/world/chapters/salt_archive_landing_scene.ts:SALT_ARCHIVE_WALK` | value | 2 | 待补 |
| 1110 | `server/src/world/chapters/salt_archive_landing_scene.ts:SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP` | value | 2 | 待补 |
| 1111 | `server/src/world/chapters/salt_archive_landing_scene.ts:buildSaltHighBankMaintenanceAuthorScene` | value | 2 | 待补 |
| 1112 | `server/src/world/chapters/salt_tide_beacon_story_scene.ts:SALT_BEACON_STORY_SITES` | value | 2 | 待补 |
| 1113 | `server/src/world/chapters/salt_tide_beacon_story_scene.ts:SALT_BEACON_STORY_TEXT` | value | 2 | 待补 |
| 1114 | `server/src/world/chapters/salt_tide_strait_scene.ts:SALT_TIDE_CHAPTER` | value | 16 | 待补 |
| 1115 | `server/src/world/chapters/salt_tide_strait_scene.ts:SALT_TIDE_CONTENT` | value | 6 | 待补 |
| 1116 | `server/src/world/chapters/salt_tide_strait_scene.ts:SALT_TIDE_MAP` | value | 5 | 待补 |
| 1117 | `server/src/world/chapters/salt_tide_strait_scene.ts:SALT_TIDE_ROADS` | value | 8 | 待补 |
| 1118 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SHOAL_NODES` | value | 13 | 待补 |
| 1119 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SHOAL_TRAINING_WATER` | value | 2 | 待补 |
| 1120 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SHOAL_WET_CELLS` | value | 3 | 待补 |
| 1121 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SUGAR_COOL_RETURN_AUTHOR_MAP` | value | 2 | 待补 |
| 1122 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SUGAR_TIDE_CHAPTER` | value | 5 | 待补 |
| 1123 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SUGAR_TIDE_CONTENT` | value | 7 | 待补 |
| 1124 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:SUGAR_TIDE_MAP` | value | 10 | 待补 |
| 1125 | `server/src/world/chapters/sugar_tide_shoal_scene.ts:buildSugarCoolReturnAuthorScene` | value | 2 | 待补 |
| 1126 | `server/src/world/chapters/wind_cloud_passage_scene.ts:WIND_CLOUD_GRATE_TILES` | value | 3 | 待补 |
| 1127 | `server/src/world/chapters/wind_cloud_passage_scene.ts:WIND_CLOUD_PASSAGE_MAP` | value | 9 | 待补 |
| 1128 | `server/src/world/chapters/wind_cloud_passage_scene.ts:WIND_CLOUD_SITES` | value | 11 | 待补 |
| 1129 | `server/src/world/chapters/wind_cloud_passage_scene.ts:WIND_CLOUD_W8` | value | 4 | 待补 |
| 1130 | `server/src/world/chapters/windpass_fox_court_scene.ts:FOX_COURT_NODES` | value | 2 | 待补 |
| 1131 | `server/src/world/chapters/windpass_fox_court_scene.ts:FOX_COURT_VERSION` | value | 8 | 待补 |
| 1132 | `server/src/world/chunk.ts:CHUNK_W` | value | 136 | 待补 |
| 1133 | `server/src/world/chunk.ts:FLOOR_UGC_FIRST` | value | 3 | 待补 |
| 1134 | `server/src/world/chunk.ts:FLOOR_UGC_ID` | value | 3 | 待补 |
| 1135 | `server/src/world/chunk.ts:toBytes` | value | 3 | 待补 |
| 1136 | `server/src/world/fluid.ts:applyFluidAmounts` | value | 4 | 待补 |
| 1137 | `server/src/world/r2_orchard_personal_full_geometry.ts:OriginalOrchardStation` | type | 8 | 待补 |
| 1138 | `server/src/world/r2_orchard_personal_full_geometry.ts:bindOriginalOrchardPersonalFullGeometry` | value | 10 | 待补 |
| 1139 | `server/src/world/r2_orchard_personal_full_geometry.ts:isOriginalOrchardPersonalFullWorld` | value | 8 | 待补 |
| 1140 | `server/src/world/r2_orchard_personal_full_geometry.ts:originalOrchardPersonalFullLayout` | value | 4 | 待补 |
| 1141 | `server/src/world/r2_orchard_personal_full_terrain.ts:createOriginalOrchardPersonalFullTerrain` | value | 2 | 待补 |
| 1142 | `server/src/world/r2_original_orchard_high_bank_axes.ts:captureOriginalOrchardHighBankAxes` | value | 4 | 待补 |
| 1143 | `server/src/world/r2_production_regions.ts:R2ProductionRegion` | type | 2 | 待补 |
| 1144 | `server/src/world/r2_production_regions.ts:R2ProductionSave` | type | 26 | 待补 |
| 1145 | `server/src/world/r2_production_regions.ts:R2_PRODUCTION_REGION_KEYS` | value | 2 | 待补 |
| 1146 | `server/src/world/r2_production_regions.ts:R2_REGION_CONTENT_REVISION` | value | 51 | 待补 |
| 1147 | `server/src/world/r2_production_regions.ts:R2_REGION_NAMESPACE` | value | 26 | 待补 |
| 1148 | `server/src/world/r2_production_regions.ts:createR2ProductionRegions` | value | 2 | 待补 |
| 1149 | `server/src/world/r2_region_content_registry.ts:R2ContentHostPort` | type | 2 | 待补 |
| 1150 | `server/src/world/r2_region_content_registry.ts:R2OpenedContentDomain` | type | 3 | 待补 |
| 1151 | `server/src/world/r2_region_content_registry.ts:bindR2RegionContent` | value | 2 | 待补 |
<!-- GEN:ROWS:END -->

## 3 导出普查(逐符号)

格式:`文件 | 类型(v=值 / t=类型) | 档位 | 符号名…`(同行内按名字排序;行序按文件/类型/档位)。

```text
为什么需要这一块:
  §1 只能告诉你"数量对不对",§2 只覆盖"要处置的",而**新增一个 behavior 档导出**
  在 §1 里只是 total +1 —— 说不清是哪一个。
  ⇒ CENSUS 逐符号登记:任何新增/消失/换档都会让 `--check` 点出 `文件:符号(档位)`。
```

<!-- GEN:CENSUS:BEGIN -->
server/src/alchemy/assembly.ts | v | none | alchemySummary assembleAlchemy beginSqliteAlchemyShutdown
server/src/alchemy/assembly.ts | t | none | AlchemyAssembly AlchemyAssemblyInput AlchemyDrainReport
server/src/alchemy/attributes.ts | v | behavior | AFFIX_POOL AGG_EXPONENT ATK_MUL BUDGET_BASE BUDGET_EXPONENT DEF_MUL EPSILON_MAX EPSILON_MEAN EPSILON_MIN EPSILON_SIGMA HP_MUL IMPULSE_BASE IMPULSE_MUL K_BONUS_RATE PROF_MAX_LEVEL PROF_RATE_PER_LEVEL RARITY_THRESHOLDS REACTION_RULES S_LOGIC_CEIL S_LOGIC_FLOOR S_LOGIC_MAX S_LOGIC_MIN UTIL_CAP_PERCENT UTIL_MUL affixCountOf applyWeightShift budgetOf clamp effectiveValue materialValues pickAffixes powerMeanBreakdown qualityBreakdown rarityTierOf rollReaction rollStats sampleTruncatedNormal seededRng selfCheckParams splitBudget weightsSum
server/src/alchemy/attributes.ts | v | none | BUDGET_MAX BUDGET_MIN EPSILON_MAX_ATTEMPTS EPSILON_SPEC NO_WEIGHT_SHIFT Q_MAX WEIGHT_SUM_TOLERANCE
server/src/alchemy/attributes.ts | t | none | NormalSpec ParamSelfCheck PowerMeanBreakdown QualityBreakdown ReactionHit ReactionRule RollBreakdown RollOutcome RollRequest SliceBreakdown
server/src/alchemy/cache.ts | v | behavior | MemoryDewLedger MemoryRecipeStore SQLITE_DDL SQL_UPSERT_RECIPE StubLlmClient buildRecipeRow sanitizeDiscoverer selfCheckCacheModule
server/src/alchemy/cache.ts | v | none | DEFAULT_DISCOVERER RecipeCache SQL_BUMP_COUNT SQL_GET_RECIPE SQL_TOP_GALLERY emptyStats
server/src/alchemy/cache.ts | t | none | BuildRowInput CacheEntry CacheStats LlmClient MemoryStoreSeed RecipeCacheOptions RecipeKey RecipeStore StubLlmOptions
server/src/alchemy/degrade.ts | v | behavior | CARRIER_WORD DEFAULT_COLOR FALLBACK_RULE LORE_TEMPLATE MECHANIC_AURA MECHANIC_WORD NAME_MAX_LEN NEUTRAL_AFFINITY SILHOUETTE_RULES TAG_COLOR TAG_ELEMENT composeLore composeName degradeGenerate pickAura pickColor pickElement selectSilhouetteRule selfCheckDegrade tagsOf
server/src/alchemy/degrade.ts | v | none | SILHOUETTE_NOUN SILHOUETTE_WEIGHTS
server/src/alchemy/degrade.ts | t | none | ColorTriple DegradeRequest DegradeResult NameParts PromptMaterialLike SilhouetteRule
server/src/alchemy/discovery_offer.ts | v | behavior | classifyAlchemyDiscoveryView
server/src/alchemy/discovery_offer.ts | t | none | DiscoveryLedgerRead DiscoveryOfferRead DiscoveryOrderRead DiscoveryOrderScope DiscoveryView DiscoveryViewAuthority
server/src/alchemy/forge_collect_plan.ts | v | behavior | createForgeCollectState decideForgeCollect reconcileForgeCollect
server/src/alchemy/forge_collect_plan.ts | t | behavior | DiscoveredForgeOrder ForgeCollectAuthority
server/src/alchemy/forge_collect_plan.ts | t | none | ForgeCollectDecision ForgeCollectEvidence ForgeCollectProposal ForgeCollectReceipt ForgeCollectRequest ForgeCollectScope ForgeCollectState ForgeReconcileDecision
server/src/alchemy/forge_jobs.ts | v | behavior | FORGED_ITEM_ID_BASE FORGE_JOB_TIMEOUT_MS FORGE_MAX_CONCURRENT forgedItemIdOf
server/src/alchemy/forge_jobs.ts | v | none | createForgeJobBook createForgeRoute
server/src/alchemy/forge_jobs.ts | t | none | ForgeCollectResult ForgeDiscoveryState ForgeJobBook ForgeJobBookOptions ForgeJobOutcome ForgeJobRequest ForgeJobSettled ForgeJobSubmitResult ForgePhase ForgeRoute ForgeRouteDeps
server/src/alchemy/gate.ts | v | behavior | S_LOGIC_CEIL S_LOGIC_FLOOR affinityBreakdown carrierTagsOf checkGate collectTags gateSelfCheck mechanicTagsOf resonanceTagsOf
server/src/alchemy/gate.ts | v | none | AFFINITY_BASE AFFINITY_CARRIER_CAP AFFINITY_CARRIER_STEP AFFINITY_K_STEP AFFINITY_MAX AFFINITY_MECHANIC_CAP AFFINITY_MECHANIC_STEP AFFINITY_MIN AFFINITY_RESONANCE_CAP AFFINITY_RESONANCE_STEP DEW_RELEASE_COST DEW_RELEASE_QUALITY_PENALTY REJECT_SUBJECT S_LOGIC_BASE S_LOGIC_SPAN clampNum isCarrierTag isMechanicTag round3
server/src/alchemy/gate.ts | t | none | AffinityBreakdown DewRelease GateCode GateRequest GateResult
server/src/alchemy/http_llm.ts | v | none | DEFAULT_TIMEOUT_MS HttpLlmClient llmClientFromEnv
server/src/alchemy/http_llm.ts | t | none | HttpLlmConfig LlmClientFromEnv
server/src/alchemy/index.ts | v | behavior | fnv1a32 generateWithRetry productTags promptMaterialsOf saneWeights
server/src/alchemy/index.ts | v | none | createAlchemyService
server/src/alchemy/index.ts | t | none | AlchemyService AlchemyServiceOptions ForgeFailure ForgeRequest ForgeResult ForgeSuccess GenerateAttempt GenerateInput GenerateOutcome
server/src/alchemy/materials.ts | v | behavior | materialInfoOf materialInfosOf materialNameOf memoResolver
server/src/alchemy/materials.ts | t | none | MaterialInfo MaterialResolver
server/src/alchemy/oddity.ts | v | behavior | MAX_ODDITY_CHAIN_DEPTH ODDITY_TAG createOddityResolver oddityIdIndex
server/src/alchemy/pixel_icon.ts | v | behavior | DEFAULT_OUTLINE DEFAULT_PRIMARY DEFAULT_SECONDARY ICON_BYTES ICON_SIZE MIN_INK_PIXELS SILHOUETTE_ART buildCanvasTexturePayload buildIcon canonicalArt describePixelProblems matrixFromRgba paletteFrom pixelAt rasterizePixelIcon selfCheckArt validatePixelMatrix
server/src/alchemy/pixel_icon.ts | v | none | HIGHLIGHT_WHITE_LERP PALETTE_CHAR PALETTE_KEYS PALETTE_MEANING TEXTURE_PIXEL_RATIO normalizeHexColor parseHexColor
server/src/alchemy/pixel_icon.ts | t | none | CanvasTexturePayload IconBuildResult PaletteChar PixelMatrixCheck PixelMatrixProblem RasterResult Rgba
server/src/alchemy/prompt.ts | v | behavior | ALCHEMY_JSON_SCHEMA CATEGORY_MECHANIC_ALLOWED COUNTER_EXAMPLES FEW_SHOTS ICON_MAX_INK_PIXELS ICON_MIN_COLOR_DISTANCE ICON_MIN_MAIN_BLOB_SHARE ICON_MIN_PALETTE_KEYS MAX_ITEM_NAME_LEN MAX_RETRY SYSTEM_PROMPT buildUserPrompt checkIconVisible correctMechanic defaultMechanicFor extractJsonObject isMechanicAllowed issueMessages selfCheckFewShots validateAlchemyOutput
server/src/alchemy/prompt.ts | v | none | MAX_LORE_LEN MIN_ITEM_NAME_LEN MIN_LORE_LEN SCHEMA_INVARIANTS buildCounterExampleMessages buildFewShotMessages describeMaterials
server/src/alchemy/prompt.ts | t | none | BuildUserPromptOptions CounterExample CounterExampleKind FewShot IconVisibilityProblem MechanicCorrection PromptMaterial ValidationIssue ValidationResult
server/src/alchemy/r2_generated_recipe_policy.ts | v | behavior | R2_RECIPE_ORIGIN R2_RECIPE_REVIEW draftR2RecipeOffline normalizeR2RecipeMaterials reviewR2RecipeDraft
server/src/alchemy/r2_generated_recipe_policy.ts | v | none | R2_RECIPE_MATERIALS
server/src/alchemy/r2_generated_recipe_policy.ts | t | none | R2ReviewedRecipe
server/src/alchemy/sqlite_store.ts | v | behavior | SqliteRecipeStore
server/src/alchemy/sqlite_store.ts | t | behavior | RecipeSqlConnection
server/src/auth/original_local_account_http.ts | v | none | configureLocalAccountHttp isLocalAccountControllerOf
server/src/auth/original_local_account_http.ts | t | none | LocalAccountHttpController
server/src/auth/original_local_account_http_turn.ts | v | none | originalLocalAccountRequestIsCurrent pinOriginalLocalAccountRequestTurn
server/src/auth/original_local_account_http_turn.ts | t | none | OriginalLocalAccountRequestTurn
server/src/auth/original_local_accounts.ts | v | none | isOriginalLocalAccountAuthenticator openLocalAccountAuthority
server/src/auth/original_local_accounts.ts | t | none | LocalAccountAuthenticator LocalAccountAuthority LocalAccountObservation LocalAccountPrincipal LocalAuthSession LocalCharacterCustody
server/src/auth/play_accounts.ts | v | none | accountsPathOf openPlayAccounts
server/src/auth/play_accounts.ts | t | none | PlayAccounts
server/src/auth/r2_lowlands_direct_tls_observation.ts | v | none | isOriginalDirectTlsHttp1Socket
server/src/bosses/breaks.ts | v | behavior | BREAK_BOSS_IDS BREAK_ITEM CHRONOS_CIRCUIT_COUNT CIRCUIT_COLORS CRAB_SHELL_DR ICE_MU PULL_FORCE_PER_PLAYER PULL_FORCE_THRESHOLD PULL_MAX_PLAYERS PULL_MIN_PLAYERS WHALE_CRYSTAL_COUNT beaverBreakReady breakCoverage brokenCrystalCount chronosBreakReady crabSlideBreak evaluateBreak fakeCloneCount foxBreakReady gingerBreakReady jellyBreakReady pullBreakReady settleBreak survivorsAfterFoxBreak whaleBreakReady
server/src/bosses/breaks.ts | v | none | CRAB_SHATTER_SPEED CRAB_UNCONTROLLED_DISTANCE OBSIDIAN_WALL_STUN_SEC PULL_COOP_WINDOW_SEC WHALE_CRYSTAL_WINDOW_SEC
server/src/bosses/breaks.ts | t | behavior | PullInput
server/src/bosses/breaks.ts | t | none | BeaverBreakInput BreakResult ChronosBreakInput ChronosBreakResult CrabSlideInput CrabSlideResult FoxBreakInput GingerBreakInput JellyBreakInput PullResult WhaleBreakInput
server/src/bosses/ordinary_meadow_bobo_first_ring.ts | v | none | OrdinaryMeadowBoboP1Timeline
server/src/bosses/phases.ts | v | behavior | BREAK_STUN_SEC TIME_SHIELD_HEAL_RATIO applyBreak createBossState damageBoss phaseIndexFor phaseName skillWarnGeoms tickBoss
server/src/bosses/phases.ts | v | none | BREAK_CRIT_BONUS CAST_INTERVAL_SEC FOX_CLONE_COUNT JELLY_SPLIT_COUNT TIME_SHIELD_SEC arenaCorners spawnFoxClones
server/src/bosses/phases.ts | t | behavior | BossState
server/src/bosses/phases.ts | t | none | BossClone BossTickInput
server/src/bosses/raid.ts | v | behavior | BOSS_BY_SUMMON_ITEM RAID_MAX_PLAYERS RAID_PARTICIPATION_RADIUS SUMMON_ITEM_BY_BOSS SUMMON_ITEM_MAX SUMMON_ITEM_MIN SummonReject allScalingCurves canLoot effectiveLoot fnv1a makeOfferingPort orbCountFor rollPersonalLoot scalingCurve seededRoll selfRecyclingBosses summonBoss summonBossWithOffering summonItemCoverage summonItemsInLoot
server/src/bosses/raid.ts | v | none | LOOT_SCATTER_RADIUS RAID_MIN_PLAYERS bossDef
server/src/bosses/raid.ts | t | behavior | RaidParticipant
server/src/bosses/raid.ts | t | none | LootEntry LootOrb OfferingPort ScalingCurve SummonRequest SummonResult SummonWithOfferingRequest SummonWithOfferingResult
server/src/bosses/runtime.ts | v | behavior | BossRaidRuntime makeMemoryOfferingPort
server/src/bosses/runtime.ts | t | behavior | BossTickReport
server/src/bosses/runtime.ts | t | none | BossSnapshot
server/src/build/autotile.ts | v | behavior | AutoTileKind BRIDGE_IDS DEFAULT_AUTOTILE_CONFIG DOOR_IDS EDGE_GUARD_IDS HIGH_LOW_IDS ONE_WAY_IDS ROOF_IDS STAIR_IDS WALL_IDS WINDOW_IDS autoTileAll canTraverse classifyMask isAutoTileable isBarrier maskOf resolveAutoTile resolveRotation sampleMask
server/src/build/autotile.ts | v | none | BUILDING_TRAITS DEFAULT_SPRITE_TABLE MASK_E MASK_N MASK_S MASK_W autoTileAt isDoor isRoof isWall isWindow sameIdPredicate
server/src/build/autotile.ts | t | none | AutoTileCell AutoTileConfig AutoTileResult BuildingTrait TraverseQuery TraverseVerdict
server/src/build/blueprint.ts | v | behavior | BLUEPRINT_CELLS BLUEPRINT_MAX_CELLS BLUEPRINT_MAX_SIZE BLUEPRINT_MIN_SIZE BLUEPRINT_SIZE DEFAULT_RELAY_OPTIONS MAX_RUN_CELLS RelayQueue RelayTaskState blueprintCellCount blueprintCode blueprintSolidCells buildRelayQueue captureBlueprint decodeBlueprint encodeBlueprint expandMaterials flightDurationMs floorItemId relayWorkload
server/src/build/blueprint.ts | v | none | BLUEPRINT_CELL_COUNT BLUEPRINT_MAGIC BRICK_FLIGHT_BASE_MS BRICK_FLIGHT_PER_CELL_MS DEFAULT_MANIFEST_OPTIONS FLOOR_ID_OFFSET WIRE_CELLS_PER_TOOL WIRE_TOOL_ID blueprintToGrid fromBase64 toBase64
server/src/build/blueprint.ts | t | behavior | Blueprint
server/src/build/blueprint.ts | t | none | BlueprintCell EncodeStats ManifestOptions MaterialLine MaterialManifest RelayBuilder RelayQueueOptions RelayTask RelayTickResult
server/src/build/grid.ts | v | behavior | TileGrid
server/src/build/grid.ts | v | none | DIR_DX DIR_DY Dir asTileGrid
server/src/build/grid.ts | t | none | TileGridLike
server/src/build/rooms.ts | v | behavior | ALL_REQUIRED_IDS DEFAULT_MAX_AREA DEFAULT_SCAN_OPTIONS NORMALIZED_RECIPES RoomRejectReason floodRoom identifyAllRooms identifyRoom isRecognizable isRoomNeutralObj placeInRoom scanRooms scoreRoom stampBoxRoom
server/src/build/rooms.ts | v | none | DEFAULT_MAX_ASPECT DEFAULT_MIN_AREA DEFAULT_MIN_FILL SCORE_OPTIONAL_CAP SCORE_OPTIONAL_EACH SCORE_REQUIRED_BASE SCORE_SEAL_BONUS SCORE_SWEET_SPOT SWEET_SPOT_MAX SWEET_SPOT_MIN hasAllRequired punchHole
server/src/build/rooms.ts | t | none | BoxRoomSpec RoomBBox RoomCell RoomIdentity RoomInfo RoomMatch RoomRecipeDef ScanOptions
server/src/build/wiring_view.ts | v | behavior | MAX_WIRE_RUN WIRE_LABEL buildWireView danglingEnds serializeWireView
server/src/build/wiring_view.ts | v | none | ALL_WIRE_COLORS LayWireResult WIRE_NAME canLayWire wireCellAt
server/src/build/wiring_view.ts | t | none | WireCellInfo WireLayer WireView
server/src/combat/cooking.ts | v | behavior | COMBAT_KEYWORD_POOL CookBranch FOODS FOOD_BY_ID KITCHEN_TABLE_ID PRANK_PRIORITY SHOVEL_BONUS_KEYWORDS SOUP_NORMAL_RECIPE SOUP_POT_ID cleansePrankBuffs cookSoup extinguishFire foodBuffFrom foodCombatInput mergeFoodBuffs potCount takesReroutedItem tickFoodBuff
server/src/combat/cooking.ts | v | symbol-only | PIZZA_OVEN_ID extinguishStation
server/src/combat/cooking.ts | v | none | BIG_SHOVEL_ID EXTINGUISH_RADIUS FOOD_PARAM_DEFAULT_DOSE FOOD_PARAM_DEFAULT_SLOTS createKitchenState dishStatMods feedStation tryCook
server/src/combat/cooking.ts | t | behavior | FoodBuff
server/src/combat/cooking.ts | t | none | CookInput CookResult FireCell FoodDef KitchenState
server/src/combat/damage.ts | v | behavior | ARMOR_K COMBO_CHAIN_MUL COMBO_WINDOW_SEC CRYSTAL_ARMOR_MUL DamageSource FloatColor HIT_KNOCKBACK_MAX_CELLS MIN_DAMAGE MOB_DEF_BASE MOB_DEF_PER_LEVEL MOB_ELEMENT_BY_ID PVP_REJECT REFLECT_RADIUS allyPrankHit applyDamage computeDamage createTarget dueSkillTicks floatText healFloat healTarget hitKnockbackOf knockbackDirection makeDot massNormalizedCells mobCombatProfile nextComboState planSkillHits pvpVerdict reflectFloat reflectFrom shieldPercent skillTiming skillZeroResult targetFromStats tickDot
server/src/combat/damage.ts | v | none | CRYSTAL_BREAK_THRESHOLD DEFAULT_UNARMED_KNOCKBACK HIT_KNOCKBACK_DAMAGE_PER_CELL HIT_KNOCKBACK_MASS_REF MAX_REACH_TOLERANCE MOB_MASS_DEFAULT TELEGRAPH_MIN_SEC
server/src/combat/damage.ts | t | symbol-only | DamageResult
server/src/combat/damage.ts | t | none | AppliedDamage AttackInput ComboState DamageStep DotTask FloatSpec HitKnockbackPlan HitKnockbackRequest SkillHitPlan SkillTiming TargetProfile
server/src/combat/live_bubble.ts | v | behavior | LIVE_BUBBLE_INITIAL liveBubbleHit tickLiveBubble
server/src/combat/live_bubble.ts | v | symbol-only | isTrapped
server/src/combat/live_bubble.ts | v | none | LIVE_BUBBLE_SHOTS_TO_TRAP LIVE_BUBBLE_STACK_WINDOW_SEC
server/src/combat/live_bubble.ts | t | none | LiveBubbleState
server/src/combat/progression.ts | v | behavior | ITEMS_PER_CARRY_SLOT KILL_LEDGER_CAPACITY KillLedger PER_MOB_EXP_CAP_MULT PROGRESS_FIELD_WIRING REBIRTH_AFFIX_POOL REBIRTH_DEW_COST SHARE_RADIUS TALENTS TALENT_BY_ID TALENT_EFFECT_WIRING TALENT_UNLOCK_LEVELS activeTalents applyShareResult auditTalentWiring carryCapacityOf carryCapacityOfLevel carryItemCapacity createProgress cumulativeExp expToReachMax gainExp isTalentUnlocked levelGapMul reforge setLevel settleMobExp talentsUnlockedAt
server/src/combat/progression.ts | v | none | LEVEL_GAP_MIN LEVEL_GAP_STEP TALENT_WIRING_STATUS
server/src/combat/progression.ts | t | none | ExpGainResult LevelUpEvent PlayerProgress ProgressFieldRow RebirthResult ShareContext ShareEntry ShareParticipant ShareResult TalentDef TalentEffectRow TalentWiringStatus
server/src/combat/revive.ts | v | behavior | BUBBLE_GUN_SHOTS BUBBLE_STACK_WINDOW_SEC BUBBLE_TRAP_SEC FLAG_REVIVE_RADIUS FLAG_REVIVE_TIME ReviveMethod TOUCH_RADIUS bubbleGunHit createDowned featherRevive flagRevive ghostControl ghostDamageMul isInvulnerable snapshotDiff tickGhostBubble tickInvuln touchRevive
server/src/combat/revive.ts | v | none | GHOST_BUBBLE_MIN_SEC GHOST_DRIFT_SPEED GHOST_MOVE_MUL MANUAL_REVIVE_INVULN flagReviveHealth
server/src/combat/revive.ts | t | behavior | DownedState EquipmentSnapshot
server/src/combat/revive.ts | t | none | GhostBubbleTick RangedReviveInput ReviveResult TouchReviveInput TouchReviveOutcome
server/src/combat/vitals.ts | v | behavior | CONTENT_MAX_MOB_LEVEL EVENT_BLIND_RULES EVENT_STRIKE_RULES MOB_HIT_MAX_DAMAGE MOB_HIT_RADIUS_SLACK PLAYER_BASE_HP PLAYER_IFRAME_SEC PLAYER_REGEN_DELAY_SEC VitalsSystem collectEventBlinds collectEventStrikes eventStrikeRule mobHitDamage resolveStrikes warnHitsPlayer
server/src/combat/vitals.ts | v | none | BLIND_VIEW_MUL ELEMENT_RESIST_NEUTRAL MAX_ELEMENT_RESIST_MUL MOB_HIT_BASE MOB_HIT_PER_LEVEL PLAYER_REGEN_PER_SEC explainMiss
server/src/combat/vitals.ts | t | none | MobHitResult PendingStrike PlayerVitals VitalsFrameStats
server/src/combat/weapons.ts | v | behavior | ARMORS ARMOR_BY_ID BASE_CRIT_DMG BREACH_PICK COMBAT_CONSUMABLES COMBAT_ITEM_INDEX COMBAT_ITEM_RANGE DEAD_ELEMENTS ELEMENTS ELEMENT_COUNTER ELEMENT_COUNTER_MUL ELEMENT_MATRIX_VALUES ELEMENT_REVERSE_MUL Element MAX_COMBO_MUL MAX_CRIT_DMG MAX_DODGE_RATE PRANK_HAMMER_KNOCKBACK SET_BONUSES SkillShape WEAPONS WEAPON_BY_ID activeSets applyForgeTierBonus combatantStats elementMul equipSummary forgeTierBonusOf levelDamageMul skillOf weaponById
server/src/combat/weapons.ts | v | none | ARMOR_SLOTS ArmorSlot BASE_CRIT_RATE CONSUMABLE_BY_ID CombatItemKind ConsumableKind DamageType ELEMENT_LABEL ELEMENT_NEUTRAL_MUL ELEMENT_SELF_MUL FORGE_TIER_STAT_BONUS KAIROS_CRIT_BONUS MAX_CRIT_RATE TAUNT_RADIUS WEAPON_ITEM_BASE_ATK WeaponKind emptySummary forgeTierIndexOf sanitizeComboMul sanitizeMul
server/src/combat/weapons.ts | t | none | ArmorDef BuffInput CombatConsumableDef CombatItemEntry CombatantStats DeadElementEntry EquipSummary SetBonusDef SkillDef WeaponDef
server/src/combat/wiring_ledger.ts | v | behavior | COMBAT_WIRING_LEDGER WIRING_STATUS auditCombatWiring dropHomonyms stripCommentsForAudit
server/src/combat/wiring_ledger.ts | v | none | evidenceOf
server/src/combat/wiring_ledger.ts | t | behavior | WiringStatus
server/src/combat/wiring_ledger.ts | t | none | CombatWiringRow
server/src/content/baseline.ts | v | behavior | auditExtensions buildBaseline defaultBaselinePath diffBaseline extensionFingerprint readBaseline writeBaseline
server/src/content/baseline.ts | t | behavior | ContentExtension
server/src/content/baseline.ts | t | none | BaselineDrift ContentBaseline
server/src/content/handshake.ts | v | behavior | ContentPolicy DEFAULT_CONTENT_POLICY checkSaveContent decodeContentClaim encodeContentClaim localContentClaim verifyContentCompatibility
server/src/content/handshake.ts | v | none | contentCompatReport fingerprintBreakdown
server/src/content/handshake.ts | t | none | ClientContentClaim ContentCompatResult SaveContentCheck
server/src/content/registry.ts | v | behavior | CONTENT_FINGERPRINT_VERSION FIELD_BITS FIELD_MAX FINGERPRINT_EXCLUDED auditContent canonicalize capacityReport contentCapacity contentFingerprintLine contentFingerprints fnv1a32 freeIdCount freeIdSegments idSegments
server/src/content/registry.ts | t | none | CapacityEntry ContentAudit ContentFingerprints IdSegment
server/src/coop/rush_actions.ts | v | behavior | RUSH_ACTION_LEDGER RUSH_DELIVERY_RADIUS RUSH_ENTRY_ROOM_LEVEL openOrderLines rushAcceptsDelivery rushRewardCellOf
server/src/coop/rush_actions.ts | t | none | OpenOrderLine RushActionRow
server/src/coop/rush_order.ts | v | behavior | BEAVER_STATE BEAVER_STEAL_SEC BEAVER_TARGET_ITEM_ID BOSS_BACK_HEIGHT CHAIN_STATE DEFAULT_STATION_CELLS EPS EVT_BEAVER_STOLE EVT_DOUSED EVT_FIRE EVT_SMOKE EXTINGUISH_SEC HAMMER_222_IMPULSE ORDER_POOL ORDER_SLOT_MAX ORDER_SLOT_MIN OVERHEAT_SEC RELAY_RIVER_WIDTH RELAY_STAGES RELAY_STAGE_TIMEOUT_SEC RELAY_THROW_RANGE ROOM_LEVEL_PER_SLOT RUSH_ORDER_DURATION_SEC RUSH_ORDER_STATE RUSH_STOCK_WIRING STACK_REACH_Z STATION_KIND STATION_SPRAY_RADIUS STATION_STATE Z2_FRUIT_HEIGHT Z2_REACH_TARGET addRelayChain advanceRelayChain assertOrderPoolClosed auditRushStockWiring boardProgress canMountBossBack canPickZ2Fruit cellCenterOf createManualClock createRelayChain createRushOrderSession createStation deliverItem elapsedSec fireRelayStage generateOrderBoard gradeOf hitBeaver isSmoking reclaimWood settleRushOrder settleSession spawnBeaver sprayableKinds stackCarrierSpeed stackTopZ startRushOrder startStation stationStateOf stationsBeingSprayedBy stationsBeingTendedBy submitDelivery tendStation tickBeaver tickRushOrder tickStation
server/src/coop/rush_order.ts | v | none | BEAVER_ESCAPE_SEC BEAVER_MAX_ACTIVE BEAVER_MOB_ID BEAVER_RECLAIM_QTY BEAVER_SPAWN_INTERVAL_SEC BEAVER_STUN_IMPULSE BEAVER_STUN_SEC BURN_DAMAGE_PER_SEC CHAIN_BREAK_PENALTY CHAIN_BREAK_REASON CHAIN_SUCCESS_SCORE EVT_BEAVER_ESCAPED EVT_BEAVER_KNOCKED EVT_WOOD_RECLAIMED ORDER_LEVEL_VALUE_STEP ORDER_NEED_MAX ORDER_NEED_MIN RUSH_GRADE RUSH_GRADE_THRESHOLDS RUSH_STOCK_SUPPLY SMOKE_LEAD_SEC STACK_FORMATIONS STOCK_PRESSURE_UNIT canReachHeight pollChainTimeout stationCellOf
server/src/coop/rush_order.ts | t | behavior | StationKind
server/src/coop/rush_order.ts | t | none | BeaverRuntime BeaverState ChainBreakReason ChainState Clock DeliverResult HammerHitResult ManualClock RelayChain RelayStage RelayStageInput RelayStageResult Rng RushGrade RushOrderBoard RushOrderSession RushOrderSessionOptions RushOrderSlot RushOrderState RushSessionSettlement RushSettlement RushStockRow RushStockSupply RushTickOptions StationCellBook StationRuntime StationState WorldCell
server/src/db/driver.sqlite.ts | v | behavior | RECOMMENDED_PRAGMAS SqliteDb VACUUM_FREELIST_PCT_THRESHOLD maybeVacuum nodeSqliteConnection openNodeSqlite
server/src/db/driver.sqlite.ts | v | none | R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER R2_PRIVATE_DAWN_RESIDENTS_EDITION R2_PRIVATE_REGIONAL_WORKSHOP_MARKER V1_SWORD_SAVE_SUFFIX WAL_AUTOCHECKPOINT_PAGES allocateFreshK8T1DryPairSqlite allocateFreshOriginalCreekKilnSouthNativeSqlite allocateFreshOriginalFormalD2OwnSqlite allocateFreshOriginalFormalLowlandsSqlite allocateFreshOriginalOrchardChapterNativeSqlite allocateFreshOriginalOrdinaryPlaySqlite allocateFreshR2CreekPairSqlite allocateFreshR2DawnResidentsSqlite allocateFreshR2TerrainSqlite assertNotK8T1DryAllocationForOldLowlands assertOrdinaryR2RegionalDb betterSqlite3Connection canFenceOriginalOrdinaryNpcJamConnection claimFreshOriginalFormalLowlandsFile claimFreshR2CreekPairAllocation claimFreshR2DawnResidentAllocation claimFreshR2TerrainAllocation claimMountedOriginalOrdinaryPlayWriter fenceOriginalOrdinaryNpcJamConnection hasOriginalNodeSqliteAdapter isOriginalFormalD2NativeRaw isOriginalFormalD2SelectedRaw isOriginalOrchardPrivateNativeRaw isPrivateFreshDawnResidentSource isV1SwordNativeDb mustHoldOriginalFormalLowlandsOutsideService mustHoldOriginalOrdinaryPlayOutsideService openOriginalOrchardPrivateNativeRoot openPrivateSwordNodeSqlite originalFormalClaimIsCurrent originalOrdinaryManagedSqlScope originalOrdinaryPlayFormationIsCurrent pinClaimedOriginalFormalLowlandsScope pinFreshK8T1DryAllocationRead pinOriginalOrdinaryWriter readOriginalNodeSqliteNativeTransactionActive
server/src/db/driver.sqlite.ts | t | behavior | SqlConnection
server/src/db/driver.sqlite.ts | t | none | FormalOriginalFileProof FreshK8T1DryAllocation FreshOriginalFormalLowlandsFile FreshOriginalOrdinaryPlayAllocation FreshR2CreekPairAllocation FreshR2DawnResidentAllocation FreshR2TerrainAllocation OriginalOrdinaryPlayWriterLease OriginalOrdinaryPlayWriterView VacuumReport
server/src/db/livingworld_lazy_store.ts | v | behavior | createLazyLivingWorldStore
server/src/db/livingworld_lazy_store.ts | v | none | carryOriginalLivingBountyRead isLazyLivingWorldStoreOf matchesOriginalLivingBountyRead originalNativeLivingBountyOwnCold originalNativeLivingBountyRead
server/src/db/livingworld_memory_store.ts | v | behavior | createMemoryLivingWorldStore
server/src/db/livingworld_native_bounty_read.ts | v | none | createNativeBountyRead packNativeBountyRows
server/src/db/livingworld_native_bounty_read.ts | t | none | NativeBountyKey NativeBountyRead NativeBountyRows
server/src/db/livingworld_schema.ts | v | behavior | LIVING_WORLD_DDL LIVING_WORLD_MIGRATION_NAME LIVING_WORLD_TABLE_NAMES ensureLivingWorldTables migrateLivingWorld
server/src/db/livingworld_schema.ts | t | none | LivingWorldMigrateResult
server/src/db/livingworld_sqlite_store.ts | v | behavior | HOT_SQL createSqliteLivingWorldStore
server/src/db/livingworld_sqlite_store.ts | v | none | encodeOriginalLivingWorldNpcState isSqliteLivingWorldStoreOf openExistingOwnOrchardLivingWorldStore
server/src/db/livingworld_sqlite_store.ts | t | none | SqliteLivingWorldStoreOptions
server/src/db/memory_db.ts | v | behavior | FOREIGN_KEYS MemoryDb checkExprUnsupported checkPasses parseCheckExpr splitStatements
server/src/db/memory_db.ts | v | none | blankComments splitTopLevel
server/src/db/memory_db.ts | t | none | CheckExpr
server/src/db/original_town_own_storage_ledger.ts | v | none | ORIGINAL_TOWN_STORAGE_GENERATION_EVENT_KIND ORIGINAL_TOWN_STORAGE_LEDGER_KEY draftOriginalTownStorageTransfer emptyOriginalTownStorage originalTownStorageField originalTownStorageFieldMatches originalTownStorageForBasis originalTownStoragePreserved originalTownStorageRevisionOf originalTownStorageRowsOf readOriginalTownStorageGeneration
server/src/db/original_town_own_storage_ledger.ts | t | none | OriginalTownStorageBasis OriginalTownStorageField OriginalTownStorageGeneration OriginalTownStorageReceipt OriginalTownStorageWire PreservedOriginalTownStorage
server/src/db/quest_counters.ts | v | behavior | QUEST_COUNTERS_DDL QUEST_COUNTERS_MIGRATION_NAME migrateQuestCounters
server/src/db/quest_counters.ts | v | none | QUEST_COUNTERS_TABLE QUEST_COUNTERS_TABLE_EXISTS_SQL parseQuestSeq
server/src/db/quest_counters.ts | t | none | QuestCountersMigrateResult
server/src/db/r2_creek_bay_store.ts | v | behavior | createR2CreekBayStore
server/src/db/r2_creek_bay_store.ts | t | behavior | R2CreekBayStoreSeat
server/src/db/r2_creek_bay_store.ts | t | none | R2CreekBayReceiveRequest R2CreekBayStoreOptions R2CreekBayStoreScope
server/src/db/r2_creek_workshop_supply.ts | v | none | hasOriginalCreekSupplyHandoffSchema hasOriginalCreekSupplyLotSchema openCreekWorkshopSupply
server/src/db/r2_creek_workshop_supply.ts | t | none | CreekSupplyPortion CreekSupplyProduct CreekSupplyScope CreekWorkKind CreekWorkSite OriginalFormalCreekWorkshopTurn
server/src/db/r2_first_tool_ledger.ts | v | behavior | reopenR2FirstToolLedger reopenR2StarterForageLedger
server/src/db/r2_first_tool_ledger.ts | v | none | createR2FirstToolLedger createR2StarterForageLedger
server/src/db/r2_first_tool_ledger.ts | t | none | ProvisionedFirstToolMaterials R2FirstToolLedgerRead R2FirstToolLedgerScope R2FirstToolLedgerStart R2StarterForageRead R2StarterForageWrite
server/src/db/r2_k8_t1_dry_allocation_scope.ts | v | none | PRIVATE_K8_T1_DRY_PAIR selectK8T1DryScope
server/src/db/r2_k8_t1_dry_allocation_scope.ts | t | none | K8T1DryScope
server/src/db/r2_native_creek_witness_schema.ts | v | none | exactOriginalCreekWitnessTable pinOriginalCreekWitnessFile
server/src/db/r2_original_orchard_private_file.ts | v | none | ORIGINAL_ORCHARD_PRIVATE_TERRAIN_SECTION ownsOriginalOrchardPrivateWorldRoot readOriginalOrchardPrivateClockRoot readOriginalOrchardPrivateFile restoreOriginalOrchardPrivateClockRoot restoreOriginalOrchardPrivateCropRoot selectOriginalOrchardPrivateFile
server/src/db/r2_original_orchard_private_file.ts | t | none | OriginalOrchardOwnClosedCut OriginalOrchardPrivateFile
server/src/db/r2_private_regional_native_schema.ts | v | none | pinPrivateRegionalNativeSchema
server/src/db/repo.ts | v | behavior | AccessMode BLOB_MAX_BYTES CHUNK_ROOFS_TABLE EquipSlot LIVING_WORLD_MIGRATION_VERSION MAX_LEVEL MIGRATION_BASELINE_VERSION PLAYER_EQUIPMENT_TABLE PLAYER_LEDGER_MAINLINE_KEY PLAYER_LEDGER_MAINLINE_MAX PLAYER_LEDGER_QUEST_MAX PLAYER_LEDGER_VERSION PartyMode RECONNECT_SNAPSHOT_MAX_BYTES ROOM_EVENT_LIST_FETCH_MAX ROOM_EVENT_LIST_MAX ROOM_EVENT_LIST_OVERFETCH ROOM_EVENT_RETAIN_LOW_WATER ROOM_EVENT_RETAIN_MAX ROOM_RUNTIME_MIGRATION_VERSION ROOM_RUNTIME_TABLE ROOM_SYSTEMS_MIGRATION_VERSION ROOM_SYSTEMS_TABLE RoomRole RoomStatus STARTING_INVENTORY_MIGRATION_VERSION STARTING_INVENTORY_TABLE STARTING_INVENTORY_VERSION TABLE_PRIMARY_KEYS WORLD_ARCHIVE_MIGRATION_VERSION WORLD_ARCHIVE_TABLE addItemInstance archiveWorldSnapshot badQuantityRowCount checksumOf chunksUpdatedSince claimStartingInventoryGrant clampInt consumeItem countRoomChunks countStartingInventoryGrants countWorldArchives createRoom createUser eventIdRetryCount getRecipe getRoom getUser incrementCraftCount knownMigrationVersions listEvents listItems listRooms listTopRecipes listWorldArchives loadChunk loadChunkCells loadChunkRoofs loadPlayerLedger loadPlayerSnapshots loadReconnectSnapshot loadRoomMobMem loadRoomSystemsState loadVitalsFromUsers loadWorldArchive loadWorldState markRoomAssetMetadataLedger migrate migrateStartingInventory migrateWorldArchives migrateWorldArchivesIfInstalled packChunkBlob readMigrationRows readSchemaSql readStartingInventoryGrant readStartingInventorySql readWorldArchiveSql resetBadQuantityRowCount resetEventIdRetryCount saveChunk saveChunkBatch saveChunkRoofs savePlayerLedgers savePlayerSnapshots savePlayerState saveReconnectSnapshot saveRoomMobMem saveRoomRuntimeState saveRoomSystemsState saveVitalsToUsers schemaSqlPath setPartyMode setRoomStatus startingInventoryMigrationInstalled totalItemsOf trimEvents unpackChunkBlob upsertRecipe upsertRoomPlayer worldArchiveSqlPath writeEvent
server/src/db/repo.ts | v | none | MIGRATION_BASELINE_NAME ORDINARY_FINALE_REPORT_ID PLAYER_EQUIPMENT_MAX PLAYER_EQUIPMENT_MAX_BYTES PLAYER_LEDGER_ITEM_MAX PLAYER_LEDGER_QUESTS_KEY PLAYER_LEDGER_TOTAL_KEY PLAYER_LEDGER_VERSION_KEY PLAYER_LEDGER_WITNESS_KEY PLAYER_LEDGER_WITNESS_MAX PLAYER_SNAPSHOT_MAX_TALENTS QUEST_COUNTERS_MIGRATION_VERSION ROOFS_BLOB_MAX_BYTES ROOM_RUNTIME_DATA_KEY ROOM_RUNTIME_MAX_BYTES ROOM_RUNTIME_MIGRATION_NAME ROOM_RUNTIME_SCHEMA_FILE_NAME ROOM_RUNTIME_SECTIONS ROOM_RUNTIME_STATE_VERSION ROOM_RUNTIME_VERSION_KEY ROOM_SYSTEMS_MAX_KEYS ROOM_SYSTEMS_MIGRATION_NAME ROOM_SYSTEMS_SCHEMA_FILE_NAME ROOM_SYSTEMS_STATE_VERSION ROOM_SYSTEMS_VERSION_KEY SCHEMA_FILE_NAME STARTING_INVENTORY_MIGRATION_NAME STARTING_INVENTORY_SCHEMA_FILE_NAME WORLD_ARCHIVE_KEEP_PER_ROOM WORLD_ARCHIVE_MAX_BYTES WORLD_ARCHIVE_MIGRATION_NAME WORLD_ARCHIVE_SCHEMA_FILE_NAME WORLD_PERSISTENCE_MIGRATION_NAME WORLD_PERSISTENCE_MIGRATION_VERSION WORLD_PERSISTENCE_SCHEMA_FILE_NAME WORLD_STATE_TABLE assertChunkBlob assertMigrationVersionSupported assertRoofsBlob clampIntQuiet countRoomChunkRoofs draftOrdinaryFinaleTownColdReturn draftOriginalNativeTownOwnStorageBagDelta forgetRoomWorldSave isOrdinaryFinaleTownRoomId listRoomChunkCoords listRoomPlayers loadPlayerEquipmentState loadRoomRuntimeState markDepartedOrdinaryRoomAssetLedger markOrdinaryFinaleTownLedger migrateRoomRuntime migrateRoomRuntimeIfInstalled migrateRoomSystems migrateRoomSystemsIfInstalled migrateStartingInventoryIfInstalled migrateWorldPersistence observePlayerLedger ordinaryFinaleTownFactOf ordinaryFinaleTownNativeUsers originalNativeBountyBagDelta peekItemTotalOf pruneWorldArchives readOriginalTownOwnStorageCold readRoomRuntimeSql readRoomSystemsSql readWorldPersistenceSql releaseStartingInventoryGrant removeRoomPlayer roomRuntimeInstalled roomRuntimeSqlPath roomSystemsMigrationInstalled roomSystemsSqlPath saveOriginalFinaleTownImmediate savePlayerEquipmentState saveWorldState startingInventorySqlPath touchRoom worldArchiveMigrationInstalled worldPersistenceInstalled worldPersistenceSqlPath
server/src/db/repo.ts | t | behavior | DbLike ItemInstanceRecord PlayerLedgerSnapshot RecipeRecord
server/src/db/repo.ts | t | none | ChunkRecord EventWriteReport KeyParts MigrateResult MigrationRow NativePlayerLedgerWriteObserver OrderBy PlayerEquipmentRead PlayerLedgerObservation PlayerLedgerRead PlayerLedgerWriteReport PlayerRecord PlayerSnapshotRow RoomRecord RoomRuntimeBootCheck RoomRuntimeLoaded RoomRuntimeMigrateResult RoomRuntimeRead RoomRuntimeSection RoomRuntimeSnapshot RoomSystemsBootCheck RoomSystemsKeyEntry RoomSystemsMigrateResult RoomSystemsRead RoomSystemsSnapshot Row StartingInventoryBootCheck StartingInventoryGrantRecord StartingInventoryMigrateResult VitalsSaveReport WorldArchiveBootCheck WorldArchiveMigrateResult WorldArchiveRecord WorldArchiveSummary WorldArchiveWriteResult WorldPersistenceMigrateResult WorldStateRecord
server/src/db/v1_sword_closed_slot.ts | v | none | CLOSED_SWORD_SLOT CLOSED_SWORD_SLOT_OWNER_KEY CLOSED_SWORD_SLOT_OWNER_KEY_SQL CLOSED_SWORD_SLOT_SQL openClosedSwordSlot
server/src/db/v1_sword_closed_slot.ts | t | none | ClosedSwordSlot
server/src/db/v1_sword_custody.ts | v | none | installSwordCustody openSwordCustody readSwordCustodyLayout
server/src/db/v1_sword_custody.ts | t | none | CurrentSwordUnits SwordCustody SwordCustodyLayout SwordCustodyPlan SwordLedgerWrite SwordLedgerWrites
server/src/db/v1_sword_issues.ts | v | none | V1_SWORD_SAVE_MARKER claimSwordSourceResume isSwordSourceWriter openSwordSourceWriter readSwordSourceStamp
server/src/db/v1_sword_issues.ts | t | none | SwordCheckpoint SwordIssueDraft SwordSaveMode SwordSourceStamp SwordSourceWriter
server/src/events/bus.ts | v | behavior | EventBus HISTORY_CAPACITY MAX_EVENTS_PER_FRAME MAX_HANDLERS_PER_EVENT MAX_REENTRY_DEPTH
server/src/events/bus.ts | t | none | BusFrameStats DeliveryRecord EventHandler EventPayload GameEvent
server/src/gm/gm_page.ts | v | none | GM_PAGE_HTML
server/src/gm/gm_server.ts | v | none | startGmServer
server/src/gm/gm_server.ts | t | none | AiCallLog GmServerOptions GmWorldStatus
server/src/index.ts | v | behavior | DEFAULT_DB_PATH SHUTDOWN_TRANSPORT_TIMEOUT_MS assemble createHost createServer resolveAssembly
server/src/index.ts | v | symbol-only | errorText
server/src/index.ts | v | none | OVERWORLD_REGROW_SEC assembleFreshOriginalOrdinaryPlay assemblePrivateSwordSource shutdownServer
server/src/index.ts | t | none | AssembleDeps Assembled AssembledServer ShutdownReport
server/src/invariants.ts | v | behavior | INVARIANT_CODES checkAll summarize violations
server/src/invariants.ts | v | none | registryProblems
server/src/invariants.ts | t | behavior | InvariantCheck InvariantCode
server/src/invariants.ts | t | none | InvBody InvContainer InvLedger InvLedgerEntry InvSideTable InvSnapshot InvVec3 InvariantOptions InvariantResult InvariantSummary
server/src/mobs/aoi.ts | v | behavior | AOI_WAKE_DISTANCE AoiManager chunkKeyOf estimateAoiScanCost isInsideAoi
server/src/mobs/aoi.ts | v | none | AOI_EPS AOI_SLEEP_DISTANCE AOI_SLEEP_MARGIN AOI_WAKE_DISTANCE_SQ DORMANT_TICK_HZ
server/src/mobs/aoi.ts | t | behavior | AoiPlayer
server/src/mobs/aoi.ts | t | none | AoiMobRecord AoiStats
server/src/mobs/behaviors.ts | v | behavior | BAT_RING_RADIUS BAT_RING_WIDTH BEAVER_DAM_MAX BEETLE_FLIP_SEC BEETLE_FRONT_ARC_DEG BEETLE_FRONT_DR BOAR_CHARGE_SPEED BOAR_CHARGE_TILES BOAR_SELF_STUN_SEC BOAR_WINDUP_SEC CHOCOBO_TAME_WHEAT CHOCO_ARMOR CHOCO_MELT_FLOOR DamageKind FIRE_PEPPER_ARROW FROG_LIGHT_RADIUS FROG_TONGUE_RANGE GINGER_CANDY GINGER_ESCAPE_SEC HARPY_CLIFF_MARGIN HARPY_ENSEMBLE_SEC HarpyAi INSTRUMENT_IDS INSTRUMENT_MAX INSTRUMENT_MIN ITEM LAVA_BURN_RADIUS LAVA_SHIELD_HP MANTA_BACK_RADIUS MANTA_GLIDE_SPEED MIMIC_BITE_RANGE MOB_AI_FACTORY PANGOLIN_ROLL_SPEED PANGOLIN_STUN_SEC PUDDING_CARAMEL_RADIUS PUDDING_CARAMEL_SEC PUDDING_HEAL_AMOUNT PUDDING_HEAL_RADIUS SAMURAI_BURN_SEC SAMURAI_FRONT_ARC_DEG SCORPION_BURROW_SEC SCORPION_POISON_RADIUS TANUKI_MIST_FRUIT TANUKI_REVEAL_DISTANCE THUNDER_HELM_ATK_SPEED_STACK THUNDER_HELM_STACK_MAX THUNDER_LINK_RADIUS THUNDER_LINK_TARGETS ThunderSpriteAi createMobAi isHostile isInstrument noDamage
server/src/mobs/behaviors.ts | v | symbol-only | TAMEABLE_AI_IDS
server/src/mobs/behaviors.ts | v | none | BAT_FALL_SEC BaseMobAi BatAi BeaverAi BeetleAi BoarAi CAPYBARA_HEAL_AURA_RADIUS CAPYBARA_HEAL_MUL CAPYBARA_REFLECT_HEARTS CHOCOBO_HONEY_SLOW CHOCOBO_MOUNT_SPEED_MUL CapybaraAi ChocoGolemAi ChocoboAi ClockKnightAi CrabRiverAi DefaultMobAi GingerImpAi GlowFrogAi HARPY_GUST_FORCE KNIGHT_FRONT_DR KNIGHT_KEY_ARC_DEG KNIGHT_PARALYZE_SEC LavaElemAi MimicCogAi PangolinAi PuddingMageAi SamuraiAi ScorpionAi SheepAi SkyMantaAi SlimeAi SquirrelAi TanukiAi originalCrabPinchSerial
server/src/mobs/behaviors.ts | t | behavior | GroundItem MobRuntime MobWorld
server/src/mobs/behaviors.ts | t | symbol-only | DamageResult WorldPlayer
server/src/mobs/behaviors.ts | t | none | GroundItemTarget MobAiFactory MobMem
server/src/mobs/camps.ts | v | behavior | CAMP_AREA_PER CAMP_FREE_MIN CAMP_LEASH CAMP_MAX_PER_REGION CAMP_MIN_GAP CAMP_MIN_SITE_DIST CAMP_MIN_TOWN_DIST CAMP_RADIUS CAMP_RESPAWN_SEC CAMP_SPAWN_MIN_PLAYER_DIST CAMP_TIER1_MIN_DIST CAMP_TIER2_MIN_DIST CAMP_WAKE_DIST campRoster campSafePoints campTierOf planCamps
server/src/mobs/camps.ts | v | none | CAMP_SPAWN_TRIES campSeatsOf
server/src/mobs/camps.ts | t | behavior | MobCamp
server/src/mobs/camps.ts | t | none | CampSeat CampSlot CampTier
server/src/mobs/drops.ts | v | behavior | MANDATORY_DROP_CHANCE mobDropChanceOf mobDropCountOf mobDropTableOf rollMobDrops
server/src/mobs/drops.ts | v | none | mobDropRoll rolledDropIds
server/src/mobs/drops.ts | t | none | MobDropEntry MobDropResult
server/src/mobs/fsm.ts | v | behavior | DISENGAGE_DISTANCE GRAZE_RADIUS MobFsm TELEGRAPH_SEC_MAX TELEGRAPH_SEC_MIN estimateFsmCostUs resolveTelegraphHit steer45
server/src/mobs/fsm.ts | v | none | ATTACK_COOLDOWN_SEC AVOID_ANGLE_DEG CHASE_SPEED_MUL GRAZE_SEC_MAX GRAZE_SEC_MIN GRAZE_SPEED_MUL PROBE_LEN PROBE_READS_PER_STEP forceAlert headingDeg
server/src/mobs/fsm.ts | t | none | FsmConfig SteerResult TelegraphState
server/src/mobs/geometry.ts | v | behavior | WARN_SHAPES WarnShape angleDiffDeg angleToDeg circleWarn insideWarn insideWarn3D insideWarnZ makeWarn pointerAngleDeg pointerWarn rayWarn rectWarn rejectByBounds ringWarn sectorWarn unit warnBoundsRadius wrapDeg
server/src/mobs/geometry.ts | v | none | DEG GEOM_EPS
server/src/mobs/geometry.ts | t | behavior | WarnGeom
server/src/mobs/host.ts | v | behavior | BOSS_AI_DT_SEC BOSS_AI_RATE_HZ FAST_FRAME_HZ MOB_AI_DT_SEC MOB_AI_RATE_HZ MOB_CORPSE_FRAMES MOB_CORPSE_SEC MobHost frameSecondsAtRate frameStrideAtRate tickDueAtRate ticksInWindow
server/src/mobs/host.ts | v | none | CREEK_PROTECTED_ADULT
server/src/mobs/host.ts | t | none | MobHostFrameStats MobHostOptions MobHostWorld MobTickResult
server/src/mobs/spawner.ts | v | behavior | BIOME_SPAWN GLOBAL_MOB_CAP MobSpawner NIGHT_BRICK_ID NOCTURNAL STREET_LAMP_ID STREET_LAMP_RADIUS SpawnReject TOWN_SAFE_RADIUS applySafeZoneShield biomeCoverage decideSpawn inSafeZone isInsideSafeRadius isNocturnal lightSuppressed mobInstanceId nightGateAllows safeZoneShield setTownRadiusProvider spawnableMobs townSafeRadiusFor
server/src/mobs/spawner.ts | v | none | MOB_INSTANCE_SEP NIGHT_BRICK_RADIUS SAFE_SHIELD_MULT SPAWNER_MOB_TOTAL bindOriginalCenteredSpawnLightRead mobDefOf mobSpeciesId spawnsPerCheck
server/src/mobs/spawner.ts | t | behavior | SpawnWorld
server/src/mobs/spawner.ts | t | none | BiomeSpawnConfig SpawnContext SpawnerState TownRadiusProvider
server/src/mobs/taming.ts | v | behavior | DEPLOY_BADGE_ID RANCH_CAPACITY TameCommand TameStage canTame carrySlots carrySpeedMul commandPet createPetRecord deployLimit deployPet feedPet forgetRoomPets petSlotOf petSlotsOfRoom petsOfPlayer putPetSlot sendToRanch tameableDefs tamingCoverage tickRanch undeployPet
server/src/mobs/taming.ts | v | none | CARRY_BASE_SLOTS CARRY_MAX_SLOTS CARRY_SPEED_PENALTY DEFAULT_TAME_FEED_COUNT DEPLOY_LIMIT_BASE DEPLOY_LIMIT_WITH_BADGE RANCH_PRODUCE_SEC TAME_COMMANDS TAME_FEED_COUNT commandIntent
server/src/mobs/taming.ts | t | behavior | PetRecord PetSlot
server/src/mobs/taming.ts | t | none | DeployResult RanchYield TameResult
server/src/mobs/territory.ts | v | behavior | leashClampT zoneEntryClampT
server/src/net/actions/action_table.ts | v | behavior | ACTION_HANDLERS lookupActionHandler
server/src/net/actions/admin.ts | v | behavior | closeRoom kick setMemberRole setPartyMode setRoomAccess
server/src/net/actions/attack.ts | v | behavior | attack
server/src/net/actions/bounty_board.ts | v | behavior | BOUNTY_LIST_MAX_ROWS bountyBoard flattenBoardRows inventoryPortOf
server/src/net/actions/breed_tame.ts | v | behavior | AFFECTION_REQUIRED TameOp breedRecordsOfRoom breedTame forgetRoom petsOfRoom tameOwnerOf tamedPetsOfRoom
server/src/net/actions/breed_tame.ts | v | none | MAX_BREED_RECORDS
server/src/net/actions/breed_tame.ts | t | symbol-only | PetEntry
server/src/net/actions/breed_tame.ts | t | none | BreedRecord NativeInitialWildFeedPort TameOwnerRecord
server/src/net/actions/buy_item.ts | v | behavior | buyItem
server/src/net/actions/buy_item.ts | v | none | bindOrdinaryV1LegacyBuyHold
server/src/net/actions/buy_item.ts | t | none | StorefrontActionContext
server/src/net/actions/craft.ts | v | behavior | craft
server/src/net/actions/craft.ts | v | none | bindOrdinaryV1FlourBatch
server/src/net/actions/craft.ts | t | none | NativeToastOvenReadPort NativeToastOvenRelightPort
server/src/net/actions/gather.ts | v | behavior | GATHERABLE_CATEGORY GATHER_TOOL_RULES gather gatherToolFor gatherableOf
server/src/net/actions/gather.ts | v | symbol-only | GATHER_RADIUS
server/src/net/actions/gather.ts | t | none | GatherToolRule
server/src/net/actions/item_source.ts | v | behavior | authoritativeStock bindItemSource missingItemReadPort ownedItemCount unbindItemSource
server/src/net/actions/item_source.ts | v | none | ownedItemIds
server/src/net/actions/material.ts | v | behavior | breakBlock dropItem gatherCountFor gatherDoubleChance gatherRollFor placeBlock
server/src/net/actions/material.ts | v | none | bindOrdinaryV1LiveAdultPlacement bindOrdinaryV1ObjectOnlyPlacement pickupItem
server/src/net/actions/material.ts | t | none | PickupFullReadPort PickupGroundPrefixPort
server/src/net/actions/modify_town.ts | v | behavior | MAX_TOWN_NAME_LEN MAX_TOWN_RADIUS MIN_TOWN_RADIUS clearTownRegistry setTownClock townConfigOf townSafeRadiusProvider
server/src/net/actions/modify_town.ts | v | none | DEFAULT_TOWN_NAME modifyTown resetTownClock
server/src/net/actions/modify_town.ts | t | none | TownCell TownConfig
server/src/net/actions/move.ts | v | behavior | move
server/src/net/actions/not-implemented.ts | v | symbol-only | notImplemented
server/src/net/actions/npc_talk.ts | v | behavior | attachStoryWitness forgetNpcTalk knownQuestIds mergeNpcTalkQuests npcQuestStatesOf npcTalk npcTalkLedgerOf npcTalkLedgerSize npcTalkQuestCodesOf npcTalkStateKeyOf recordStoryWitness restoreNpcTalkQuests restoreStoryWitness setNpcTalkLedger storyStep storyWitnessOf
server/src/net/actions/npc_talk.ts | v | symbol-only | npcStoryMarksOf
server/src/net/actions/npc_talk.ts | v | none | bindOrdinaryV1HotAdultTalkEnd bindOrdinaryV1NpcLedgerScope hasOrdinaryV1NpcLedgerScope
server/src/net/actions/npc_talk.ts | t | symbol-only | NpcStoryMarks
server/src/net/actions/npc_talk.ts | t | none | NativeNpcMain3RewardOverflowPort NativeNpcMain3RewardRead NpcRewardHoldPort
server/src/net/actions/open_chest.ts | v | behavior | CHEST_MAX_ITEMS CHEST_SLOTS openChest ownChestContents publicChestContents registerChest
server/src/net/actions/open_chest.ts | v | symbol-only | forgetChests
server/src/net/actions/open_chest.ts | v | none | CHEST_REACH PUBLIC_CHEST originalTownStorageHasWarmAlias ownChestContainers runChestAction
server/src/net/actions/open_chest.ts | t | behavior | ItemStack
server/src/net/actions/open_chest.ts | t | none | ChestCell ChestContainers
server/src/net/actions/place_automation.ts | v | behavior | placeAutomation placementAt placementsOfRoom
server/src/net/actions/place_automation.ts | v | symbol-only | forgetPlacements
server/src/net/actions/place_automation.ts | v | none | FALLBACK_MAX_CELL SORTER_COMPONENT_ID bindOrdinaryV1LightPlateHold clearPlacementRegistry resetPlacementClock setPlacementClock
server/src/net/actions/place_automation.ts | t | none | AutomationPlacement
server/src/net/actions/plant_crop.ts | v | none | plantSeedAt
server/src/net/actions/reset_world.ts | v | behavior | resetWorld
server/src/net/actions/sleep.ts | v | behavior | SLEEP_DURATION_MS SLEEP_DURATION_SEC beginSleep bumpSleepGeneration clearSleepRegistry setSleepClock sleep sleepClockBaseOf sleepGenerationOf sleepStateOf sleepingCount
server/src/net/actions/sleep.ts | v | none | SLEEP_CLOCK endSleep forgetSleepWorldClock noteSleepWorldSeconds resetSleepClock
server/src/net/actions/sleep.ts | t | none | SleepClockBase SleepRecord SleepState
server/src/net/actions/start_party.ts | v | behavior | PartyPhase addScore clearPartyRegistry endParty partyStateOf setPartyClock startParty
server/src/net/actions/start_party.ts | v | none | resetPartyClock
server/src/net/actions/start_party.ts | t | behavior | PartySettlement
server/src/net/actions/start_party.ts | t | none | PartySnapshot PartyStanding ScoreResult
server/src/net/actions/types.ts | t | behavior | ActionContext
server/src/net/actions/types.ts | t | none | ActionHandler AlchemyForgeOutcome AlchemyForgePort AlchemyForgeSettled
server/src/net/actions/use_alchemy_furnace.ts | v | behavior | claimFurnaceOrder furnaceClaimKeyOf furnaceOrderIdOf useAlchemyFurnace
server/src/net/actions/use_alchemy_furnace.ts | v | none | ALCHEMY_LAB_ROOM_KEY FURNACE_KEY_NS_DERIVED FURNACE_KEY_NS_EXPLICIT bindExplicitMemoryV1BrickGallerySource bindOrdinaryV1FixedAlchemyLedgerHold forgetFurnaceClaims releaseFurnaceOrder
server/src/net/actions/use_alchemy_furnace.ts | t | none | FurnaceClaim NativeBrickOverflowReadPort NativeLegacyBottleAlchemyOverflowReadPort NativeStoneAxeAlchemyOverflowReadPort
server/src/net/actions/use_item.ts | v | behavior | useItem
server/src/net/actions/use_item.ts | v | none | bindOrdinaryV1PolePrankNoop
server/src/net/actions/use_own_chest.ts | v | behavior | useOwnChest
server/src/net/actions/wire_edit.ts | v | behavior | wireAt wiresOfRoom
server/src/net/actions/wire_edit.ts | v | none | wireEdit
server/src/net/actions/wire_edit.ts | t | none | RoomWires WireEdge
server/src/net/anticheat.ts | v | behavior | AntiCheatRoom BASE_ATTACK_INTERVAL_S DEFAULT_FRAME_DT_SECONDS DEFAULT_LIMITS FRAME_SECONDS InventoryReject ItemSourcePurpose MAX_ATTACK_SPEED_BONUS MAX_ITEM_DELTA_PER_TICK MAX_MOVE_CATCHUP_TICKS MAX_SPEED_BONUS_MUL SPEED_WINDOW_SECONDS SPEED_WINDOW_TICKS SPEED_WINDOW_TOLERANCE TELEPORT_SLACK VIOLATION_KEEP_PER_PLAYER VIOLATION_LOG_CAPACITY VIOLATION_SCORE_DECAY_PER_TICK VIOLATION_SCORE_KICK VIOLATION_WEIGHT ViolationKind advanceServerClock checkAttack checkInventory checkMove commitAttack createAcState decayScore fixedClock maxDisplacementPerTick mergeLimits parseItemSourceToken previewAttack restoreMoveWindow snapshotMoveWindow
server/src/net/anticheat.ts | v | none | looksLikeItemSourceToken mintItemSourceToken
server/src/net/anticheat.ts | t | behavior | FixedClock MoveIntent
server/src/net/anticheat.ts | t | symbol-only | Verdict
server/src/net/anticheat.ts | t | none | AntiCheatLimits Clock InventoryCheckInput InventoryCheckResult InventoryOp ItemSourceGrant MoveWindowSnapshot PlayerAntiCheatState Violation
server/src/net/merchant_quote.ts | v | behavior | readMerchantQuote
server/src/net/merchant_quote.ts | t | behavior | MerchantRead
server/src/net/original_native_depot_cold.ts | v | none | pinOriginalNativeDepotTerrainRoot prepareOriginalNativeDepotCold
server/src/net/original_native_depot_cold.ts | t | none | OriginalNativeDepotTerrain
server/src/net/original_ordinary_play_actor.ts | v | none | ORIGINAL_ORDINARY_PLAY_PAGE ORIGINAL_ORDINARY_PLAY_TLS_PATH pinOriginalOrdinaryActorAction pinOriginalOrdinaryActorSeat selectAuthenticOriginalOrdinaryPlay
server/src/net/original_ordinary_play_actor.ts | t | none | SelectedOrdinaryGameUse
server/src/net/original_ordinary_play_writer_mount.ts | v | none | bindOriginalOrdinaryPlayWriterRoom isOriginalOrdinaryPlayWriterRoom originalOrdinaryPlayFrameMayAdvance originalOrdinaryPlayWriterRoom pinOriginalOrdinaryPlayMountedWriter
server/src/net/original_owned_direct_ws.ts | v | none | chooseOwnedDirectPlayTransport
server/src/net/original_owned_direct_ws.ts | t | none | OwnedDirectPlayDrain OwnedDirectPlayPeer OwnedDirectPlayTransport
server/src/net/original_owned_private_https.ts | v | none | prepareOwnedOriginalHttps
server/src/net/original_owned_private_https.ts | t | none | OriginalHttpsApp OriginalHttpsRoutes OriginalPrivateHttpsChoice
server/src/net/original_town_storage_generation.ts | v | none | bindOriginalTownStorageResetContext mountOriginalTownStorageGeneration originalTownStorageSelected pinOriginalTownStorage prepareOriginalTownStorageReset registerOriginalTownStorageRoomPrototype
server/src/net/original_town_storage_generation.ts | t | none | OriginalTownStorageNativePin
server/src/net/original_town_storage_transport.ts | v | none | originalTownStorageVerifiedActorOf originalTownStorageWelcomeOf
server/src/net/r2_creek_kiln_south_first_loop.ts | v | none | CREEK_KILN_SOUTH_ACTIVE_DDL CREEK_KILN_SOUTH_LOOP_DDL bindCreekKilnSouthFirstLoop readOriginalCreekKilnSouthWestArrival
server/src/net/r2_creek_kiln_south_first_loop.ts | t | none | CreekKilnSouthLoopHost
server/src/net/r2_dawn_bench.ts | v | none | bindDawnBench dawnBenchRequest
server/src/net/r2_dawn_bench.ts | t | none | DawnBenchAuthority
server/src/net/r2_dawn_creek_formal_host.ts | v | none | CREEK_WINDPASS_FIRST_FEET CREEK_WINDPASS_FIRST_LOOP CREEK_WINDPASS_FIRST_LOOP_SCHEMA WINDPASS_FIRST_VISIT_MAP bindCreekWindpassFirstLoop dawnCreekTransactionState installR2FormalDawnCreek
server/src/net/r2_dawn_creek_formal_host.ts | t | none | FormalDawnCreekDomain FormalDawnWorkReceipt TrustedDawnCreekRuntime TrustedDawnCreekSeat
server/src/net/r2_dawn_creek_preview_endpoint.ts | v | none | createDawnCreekPreviewEndpoint
server/src/net/r2_dawn_creek_preview_routes.ts | v | none | createDawnCreekPreviewFixtureRoutes previewFixtureOrigin
server/src/net/r2_dawn_opening_room.ts | v | none | assembleDawnOpeningRoom assembleFormalDawnAndCreekOpening
server/src/net/r2_dawn_opening_room.ts | t | none | DawnOpeningRoomOptions DawnOpeningRuntimeAuthority
server/src/net/r2_dawn_residents.ts | v | none | DAWN_NATIVE_RESIDENTS_EDITION defineDawnNativeRoster isDawnNativeRoster mountDawnNativeResidents
server/src/net/r2_dawn_residents.ts | t | none | DawnNativeRoster
server/src/net/r2_kiln_salt_dry_cliff_terrain.ts | v | none | pinNativeK8T1DryPairOnSameClosedFile prepareNativeK8T1DryCliffPair
server/src/net/r2_kiln_salt_dry_cliff_terrain.ts | t | none | K8T1TerrainPair
server/src/net/r2_lowlands_connections.ts | v | none | assembleOriginalFormalLowlandsConnections assembleR2LowlandsConnections assembleR2LowlandsCreekKilnSouthConnections isActualOriginalD2ConnectionAuthority isActualOriginalD2ConnectionInvocation isActualOriginalD2ConnectionObservation
server/src/net/r2_lowlands_connections.ts | t | none | LowlandsConnectionHost LowlandsGrant LowlandsHandle
server/src/net/r2_lowlands_creek_kiln_allocation.ts | v | none | allocateFreshCreekKilnSouthSqlite claimFreshCreekKilnSouthAllocation
server/src/net/r2_lowlands_creek_kiln_allocation.ts | t | none | CreekKilnSouthAllocationProof FreshCreekKilnSouthAllocation
server/src/net/r2_lowlands_creek_kiln_room.ts | v | none | installPrivateCreekKilnSouthNativeRoom
server/src/net/r2_lowlands_creek_kiln_terrain.ts | v | none | CREEK_KILN_SOUTH_FIRST_LOOP CREEK_KILN_SOUTH_LANDINGS KILN_SOUTH_LANDING_MAP KILN_SOUTH_NATIVE_SEED pinPrivateCreekKilnLiveTerrain preparePrivateKilnSouthLanding
server/src/net/r2_lowlands_gates.ts | v | behavior | approach
server/src/net/r2_lowlands_gates.ts | v | none | dryBankPaths gateAt
server/src/net/r2_lowlands_gates.ts | t | none | LowlandsArea
server/src/net/r2_lowlands_runtime.ts | v | none | CREEK_AUTHOR_PAIRED_ORDER ORCHARD_PERSONAL_LOCAL_K SEALED_WINDPASS_TERRAIN_MAP WINDPASS_BAMBOO_WALK assembleOriginalFormalExclusiveLowlandsRuntime assembleR2LowlandsAuthorPairedRuntime assembleR2LowlandsCreekKilnSouth assembleR2LowlandsDawnResidents assembleR2LowlandsOrchardPersonalLocalK assembleR2LowlandsRuntime isActualOriginalSelectedCourierWaterPin isActualOriginalSelectedD2PostAuthority isActualOriginalSelectedD2PostInvocation isActualOriginalSelectedD2WaterAuthority verifiesOriginalCreekD2Invocation verifiesOriginalCreekD2Observation verifiesOriginalCreekD2SelectedPin
server/src/net/r2_lowlands_runtime.ts | t | none | CreekAuthorPairedOrderSelection CreekKilnSouthAuthority CreekKilnSouthSelection CreekWindpassFirstLoopSpec OrchardPersonalChapterSelection OrchardPersonalLocalKAuthority OrchardPersonalLocalKSelection R2LowlandsAuthority SealedWindpassTerrainSpec
server/src/net/r2_lowlands_trusted_upgrade_bridge.ts | v | none | createOriginalLowlandsTrustedUpgradeBridge originalFormalMiddlewareIsCurrent originalFormalMiddlewarePolicy selectOriginalFormalDirectMiddleware
server/src/net/r2_lowlands_trusted_upgrade_bridge.ts | t | none | OriginalFormalSelectedMiddleware OriginalLowlandsUpgradeAuthority OriginalLowlandsUpgradeSelection
server/src/net/r2_lowlands_verified_provider.ts | v | none | createOriginalLowlandsVerifiedProvider pinOriginalLowlandsVerifiedTransport
server/src/net/r2_lowlands_verified_provider.ts | t | none | OriginalLowlandsProviderSelection OriginalLowlandsTrustedIdentity
server/src/net/r2_lowlands_writer.ts | v | none | bindLowlandsWriters
server/src/net/r2_night_kiln_joint_owner.ts | v | none | pinNightKilnJointOwner readOriginalNightWhiteBrickOwnerPin selectNightKilnJointOwner
server/src/net/r2_night_kiln_joint_owner.ts | t | none | NightKilnJointCap NightKilnJointOptions NightKilnJointOwner NightKilnJointOwnerPin
server/src/net/r2_night_kiln_native_workshop.ts | v | none | NIGHT_KILN_PRIVATE_HEAT_MODE bindNightKilnNativeWorkshop claimOriginalNativeNightWhiteBrickSite prepareJointNightKilnNativeWorkshop prepareNightKilnNativeWorkshop readOriginalNativeNightWhiteBrickSite
server/src/net/r2_night_kiln_native_workshop.ts | t | none | NativeNightKilnAuthority NativeNightKilnStamp OriginalNativeNightWhiteBrickSite
server/src/net/r2_night_own_white_brick_contract.ts | v | none | ORIGINAL_NIGHT_WHITE_BRICK_EDITION ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE
server/src/net/r2_night_own_white_brick_scope.ts | v | none | claimOriginalNightWhiteBrickInventory claimOriginalNightWhiteBrickSelection originalNightWhiteBrickRecipe
server/src/net/r2_night_own_white_brick_scope.ts | t | none | OriginalNightWhiteBrickReceipt
server/src/net/r2_orchard_chapter_allocation.ts | v | none | allocateFreshOrchardChapterSqlite allocateFreshOrchardPersonalLocalKSqlite claimFreshOrchardChapterAllocation claimFreshOrchardPersonalLocalKAllocation isFreshOrchardPersonalLocalKSource
server/src/net/r2_orchard_chapter_allocation.ts | t | none | FreshOrchardChapterAllocation FreshOrchardPersonalLocalKAllocation
server/src/net/r2_orchard_cold_resident_scope.ts | v | none | ORIGINAL_ORCHARD_COLD_RESIDENT_EDITION originalOrchardResidentRosterSeal originalOrchardResidentSelectedPhase pinOriginalOrchardColdResidents pinOriginalOrchardTerminalResidents
server/src/net/r2_orchard_cold_resident_scope.ts | t | none | OriginalOrchardColdResidents OriginalOrchardResidentTerminal
server/src/net/r2_orchard_crop_cycle.ts | v | none | bindOrchardCrops
server/src/net/r2_orchard_crop_cycle.ts | t | none | OrchardJHost
server/src/net/r2_orchard_first_roster.ts | v | none | ORCHARD_FIRST_ROSTER
server/src/net/r2_orchard_first_wheat.ts | v | none | bindOrchardFirstWheat
server/src/net/r2_orchard_foot.ts | v | none | pinOrchardFoot
server/src/net/r2_orchard_j_reservation.ts | v | none | ORCHARD_FIRST_GRAIN_RESERVATION bindOrchardJReservation isActualNewOriginalJReserveReply
server/src/net/r2_orchard_j_reservation.ts | t | none | JGrain JStock
server/src/net/r2_orchard_mill_inventory_scope.ts | v | none | ORIGINAL_ORCHARD_OWN_LOCAL_COLD ORIGINAL_ORCHARD_OWN_LOCAL_VISIT bindOriginalOrchardKInventory bindOriginalOrchardMillInventory claimOriginalOrchardKInventory claimOriginalOrchardMillInventory orchardMillLedgerHash parseOriginalOrchardColdAttempts parseOriginalOrchardColdImage pinOriginalOrchardOwnLocalCold
server/src/net/r2_orchard_mill_inventory_scope.ts | t | none | OriginalOrchardInventoryOwner OriginalOrchardInventoryScope OriginalOrchardKBag OriginalOrchardKInventoryOwner OriginalOrchardKLoad OriginalOrchardMillBag OriginalOrchardMillLoad OriginalOrchardOwnColdOperation OriginalOrchardOwnColdSection OriginalOrchardOwnColdSelection
server/src/net/r2_orchard_mills.ts | v | none | bindOrchardMills bindOrchardOwnLocalMills
server/src/net/r2_orchard_mills.ts | t | none | OrchardOwnedMillWork
server/src/net/r2_orchard_native_k_custody.ts | v | none | ORCHARD_NATIVE_K bindOriginalOrchardK
server/src/net/r2_orchard_native_k_custody.ts | t | none | OriginalOrchardKLocalDeposit OriginalOrchardKLocalRead
server/src/net/r2_orchard_native_mill_product.ts | v | none | ORCHARD_NATIVE_FIRST_MILL bindNativeOrchardMillProduct
server/src/net/r2_orchard_native_mill_product.ts | t | none | OriginalMillingReservation OriginalOrchardKSource
server/src/net/r2_orchard_own_local_chain.ts | v | none | bindOrchardOwnLocalChain
server/src/net/r2_orchard_own_local_chain.ts | t | none | OrchardOwnLocalChainHost
server/src/net/r2_orchard_own_local_journal_work.ts | v | none | bindOrchardOwnLocalJournalWork holdOrchardOwnLocalJournalResume
server/src/net/r2_orchard_own_local_journal_work.ts | t | none | OrchardOwnLocalJournalHost OrchardOwnLocalJournalResume
server/src/net/r2_orchard_own_local_stage.ts | v | none | bindOrchardOwnLocalStage
server/src/net/r2_orchard_own_local_stage.ts | t | none | OrchardOwnLocalStageHost
server/src/net/r2_orchard_own_local_work_root.ts | v | none | bindOrchardOwnLocalWorkRoot ownLocalWorkInt ownLocalWorkReadStamp ownLocalWorkSchema
server/src/net/r2_orchard_own_local_work_root.ts | t | none | OrchardOwnLocalWorkColdProof OrchardOwnLocalWorkSelection
server/src/net/r2_orchard_private_crop_checkpoint.ts | v | none | PRIVATE_ORCHARD_COLD_CROP_EDITION mayReadPrivateOrchardCropFile ownsPrivateOrchardCropRoot privateCropFraction privateCropHash privateCropInt privateCropKey privateOrchardCropSchema readPrivateOrchardCropImage writePrivateOrchardCropImage
server/src/net/r2_orchard_private_crop_checkpoint.ts | t | none | OrchardCropColdCell OrchardCropColdImage OrchardCropColdState OrchardPrivateColdCropBinding OrchardPrivateCropPhase
server/src/net/r2_orchard_residents.ts | v | none | defineOrchardRoster isOrchardRoster mountOrchardResidents
server/src/net/r2_orchard_residents.ts | t | none | OrchardRoster
server/src/net/r2_orchard_shifts.ts | v | none | ORCHARD_DAY_SHIFTS orchardShiftRoutes readOriginalOrchardAppointmentRows
server/src/net/r2_orchard_terraces.ts | v | none | bindOrchardOwnLocalTerraces bindOrchardTerraces
server/src/net/r2_orchard_terraces.ts | t | none | OrchardObservationHost
server/src/net/r2_original_formal_dawn_https.ts | v | none | prepareOriginalDawnPrivateHttps
server/src/net/r2_original_formal_dawn_mobile_service.ts | v | none | chooseOriginalFormalD2OwnMobileService chooseOriginalFormalDawnMobileService originalFormalDawnCustodyScope
server/src/net/r2_original_formal_install_window.ts | v | none | advanceOriginalFormalRoomConstruction buildOriginalFormalRoomPair buildWithOriginalFormalRoomClock originalFormalReservationIsCurrent
server/src/net/r2_original_formal_install_window.ts | t | none | OriginalFormalInstallingReservation OriginalFormalRoomConstruction OriginalFormalVisitConstruction
server/src/net/r2_original_orchard_k_dry_seal.ts | v | none | ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL bindOriginalKDrySeal
server/src/net/r2_original_orchard_k_dry_seal.ts | t | none | OriginalKDryHistoryRoot OriginalKDryRoot OriginalKDrySealOwner
server/src/net/r2_original_orchard_private_actor.ts | v | none | bindOriginalOrchardPrivateActor makeOriginalOrchardPrivateActorRoom ownsOriginalOrchardPrivateActor
server/src/net/r2_original_orchard_private_actor.ts | t | none | OriginalOrchardOwnerHandle
server/src/net/r2_original_orchard_private_composer.ts | v | none | chooseOriginalOrchardPrivateOwnPlay
server/src/net/r2_original_orchard_private_composer.ts | t | none | OriginalOwnOrchardNativeScope OriginalOwnOrchardNativeWork
server/src/net/r2_original_orchard_private_service.ts | v | none | chooseOriginalOrchardPrivatePhoneService originalOwnOrchardPhoneBindingDigest originalOwnOrchardPhoneCustodyScope ownsOriginalOrchardPhoneNoWorkProof ownsOriginalOrchardPrivatePhoneBinding prepareOriginalOrchardPrivatePhone
server/src/net/r2_original_orchard_private_service.ts | t | none | OriginalOwnOrchardNoWorkProof OriginalOwnOrchardPhoneBinding OriginalOwnOrchardPhoneNative PreparedOriginalOrchardPrivatePhone
server/src/net/r2_original_orchard_private_work.ts | v | none | bindOriginalOrchardPrivateWork
server/src/net/r2_original_own_campaign_work.ts | v | none | describeOriginalOwnFormalCampaignWork
server/src/net/r2_original_own_campaign_work.ts | t | none | OriginalOwnFormalCampaignWork
server/src/net/r2_original_own_native_status.ts | t | none | OriginalCreekMeterGuideObservation OriginalNativeOwnRegionSnapshot OriginalOwnFormalLiveStatus OriginalOwnFormalRegion OriginalOwnFormalStatusObservation
server/src/net/room.colyseus.ts | v | behavior | NetPersistRoom deltaExclusions resolveRoomDb resolveRoomHost
server/src/net/room.colyseus.ts | v | none | USE_COLYSEUS_PATCH gameServerConfig patchEnabled
server/src/net/room.colyseus.ts | t | behavior | NetPersistRoomOptions
server/src/net/room.colyseus.ts | t | none | RoomCreateOptions
server/src/net/room.ts | v | behavior | ACTION_PERMISSION AC_FRAME_GAP_MAX_MS AFK_TIMEOUT_MS AUTOSAVE_FRAME_INTERVAL AUTOSAVE_INTERVAL_MS EVENT_TRIM_INTERVAL_MS IDLE_SLEEP_MS JOIN_TOKEN_MAX_TTL_MS JOIN_TOKEN_TTL_MS LEDGER_TRACK_INTERVAL_MS MAX_ACTIONS_PER_TICK MAX_PARTY_TIMER_SEC MEMBER_PRESENCE_LABEL MemberPresence PERMISSION_MATRIX PLAYER_SNAPSHOT_INTERVAL_MS RECONNECT_GRACE_MS RoomAction RoomRegistry RoomRuntime bootstrap can projectInventoryTotal projectPlayer
server/src/net/room.ts | v | none | EVICT_MS HEARTBEAT_TIMEOUT_MS SAVE_ERROR_LOG_MAX bindOrdinaryV1FinaleTownReturn bindOrdinaryV1PickupFullRead provesOriginalTownStorageInventory registryRoomIds signRoomToken takeOriginalTownStorageInventory verifyRoomToken
server/src/net/room.ts | t | behavior | ActionOutcome ActionPayload EffectRecord PlayerProjection SimReadView WorldSaveHost
server/src/net/room.ts | t | symbol-only | RoomRuntimeOptions
server/src/net/room.ts | t | none | AttackReport AutosaveReason BootstrapOptions CarryCapacityPort CraftCapacityReadPort EffectScalar EffectValue InventoryDetailSource ItemReadPort JoinRejectCode JoinResult JumpReport LedgerTrackHostReport MemberSession NativeBoboAltarRangeLossReadPort NativeBoboDuplicateOfferingLossReadPort NativeFeatherRangeLossReadPort NativeToastWaterGunLossReadPort RolePermissions RoomRegistryOptions RoomTokenClaims RoomTokenVerdict StartingInventoryReport TerrainDelta TrustedVisitLanding UseItemOutcome
server/src/net/schema.colyseus.ts | v | behavior | BossSchema PlayerSchema RoomMetaSchema RoomSchema WildlifeSchema assertFieldTableParity assertSchemaReady
server/src/net/schema.colyseus.ts | v | none | colyseusTypeOf fieldTypeMap
server/src/net/schema.ts | v | behavior | bumpChunkVersion createBossState createPlayerState createRoomState createWildlifeState entityPayloadBytes fullMask removePlayer upsertPlayer upsertWildlife validateFieldTable
server/src/net/schema.ts | v | none | MAX_FIELDS_PER_TABLE fieldBytes removeBoss removeWildlife upsertBoss
server/src/net/ws_server.ts | v | behavior | BACKPRESSURE_DISCONNECT_STRIKES FrameTooBigError MAX_CONN_BUF_BYTES MAX_CONTROL_FRAME_BYTES MAX_FRAME_BYTES MAX_FRAME_HEADER_BYTES MAX_PENDING_HELLO_CONNS OP_BINARY OP_CLOSE OP_PING PROTOCOL_VERSION TERRAIN_FRAMES_PER_WINDOW TERRAIN_JOIN_BURST_FRAMES TERRAIN_RESEND_MIN_INTERVAL_MS acceptKey classifyUplink encodeFrame formatWsLogLine isBufOverflow parseFrame parseMoveIntent promoteTerrainFrames readUserIdFromUrl
server/src/net/ws_server.ts | v | symbol-only | startWsServer
server/src/net/ws_server.ts | v | none | HELLO_TIMEOUT_MS OP_CONT OP_PONG OP_TEXT defaultWsLog encodeClose readQueryParam readTokenFromUrl withOriginalWsAckedSeq
server/src/net/ws_server.ts | t | symbol-only | HelloFrame WsConn WsRoomLike WsServerHandle
server/src/net/ws_server.ts | t | none | MoveIntentParse ParsedFrame UplinkKind WsLogCategory WsLogCounts WsServerOptions
server/src/npc/ai.ts | v | behavior | DEFAULT_NPC_PROMPTS askNpcAi buildMessages cleanReply defaultGmConfig endpointFor normalizeGmConfig
server/src/npc/ai.ts | v | none | DEFAULT_WORLD_PROMPT loadGmConfig saveGmConfig
server/src/npc/ai.ts | t | none | AiEndpoint AiReply GmConfig NpcAiConfig NpcTalkFacts
server/src/npc/bed_port.ts | v | none | createBedPort
server/src/npc/bed_port.ts | t | none | BedPortHooks
server/src/npc/bed_scan.ts | v | behavior | BED_SLOTS houseIdOf parseBedKey scanHouseBeds
server/src/npc/bed_scan.ts | t | none | BedCell BedSpot
server/src/npc/bounty_port.ts | t | behavior | BountyBoardPort BountyBoardRow
server/src/npc/bounty_port.ts | t | symbol-only | BountyAcceptReason BountyHostPort BountyTurnInReason
server/src/npc/bounty_port.ts | t | none | BountyAcceptOutcome BountyTurnInOutcome
server/src/npc/breed_driver.ts | v | behavior | AFFINITY_CAP AFFINITY_PER_CYCLE BREED_DRIVER_INTERVAL_MS HEALTHY_MAX_HUNGER HEALTHY_MIN_HP_RATIO HOUSING_RADIUS_CELLS breedChildDef createBreedDriver listBredChildren
server/src/npc/breed_driver.ts | v | none | listBredChildDialogue
server/src/npc/breed_driver.ts | t | none | BreedChild BreedChildDialogue BreedDriver BreedDriverDeps BreedDriverOptions BreedDriverStats NativeMixedBreedRoster
server/src/npc/defs.ts | v | behavior | NPCS NPC_TALK_RADIUS activeNpcs allQuests missingItemIds npcAt npcById npcsIn setActiveNpcs
server/src/npc/defs.ts | v | none | questById
server/src/npc/defs.ts | t | behavior | NpcDef NpcQuest
server/src/npc/dialogue.ts | v | behavior | UNKNOWN_NPC_LINE acceptQuest emptyNpcState itemCountOf progressOf questStatusOf talk
server/src/npc/dialogue.ts | t | behavior | NpcPlayerState QuestStatus
server/src/npc/dialogue.ts | t | none | NpcOffer NpcTalk QuestActionResult QuestOutcome QuestProgressRow QuestReward
server/src/npc/harvest_scan.ts | v | behavior | HARVEST_KEEPOUT_RADIUS HARVEST_RARE_IDS HARVEST_RESERVE_MS HARVEST_TOOL_GATED_IDS createHarvestScanner
server/src/npc/harvest_scan.ts | t | behavior | HarvestRead
server/src/npc/harvest_scan.ts | t | none | HarvestReservation HarvestScanner HarvestSettlement HarvestTarget
server/src/npc/hunt_scan.ts | v | behavior | HUNT_HP_PENALTY_BELOW HUNT_LOSS_BASE HUNT_LOSS_ON_DEFEAT HUNT_LOSS_PER_LEVEL HUNT_PLAYER_KEEPOUT HUNT_RESERVE_MS HUNT_WIN_EDGE_LEVELS HUNT_XP_SHARE createHuntScanner huntOutcome isResidentPrey
server/src/npc/hunt_scan.ts | v | none | HUNT_HP_PENALTY_LEVELS
server/src/npc/hunt_scan.ts | t | behavior | HuntRead HuntScanner
server/src/npc/hunt_scan.ts | t | none | HuntMobView HuntReservation HuntResult HuntTarget OriginalIncumbentHuntContact OriginalIncumbentHuntHold OriginalIncumbentHuntSelection
server/src/npc/livingworld_limits.ts | v | behavior | LIVING_NPC_FAR_RATE_HZ LIVING_NPC_MAX_ACTIVE
server/src/npc/livingworld_limits.ts | v | none | LIVING_HEIR_POOL_TARGET LIVING_NPC_FAR_DISTANCE
server/src/npc/livingworld_types.ts | t | behavior | ItemStack ItemTier LivingWorldStore NpcRow NpcStage QuestCategory QuestObjective QuestRewards QuestRow QuestStatus
server/src/npc/livingworld_types.ts | t | none | ChronicleRow DynamicQuestStats NpcClassId NpcGenealogyRow NpcInventoryRow NpcRelationRow PlayerInventoryPort QuestEscrowRow QuestGrant QuestSourceType RelationTargetType
server/src/npc/npc_breed.ts | v | behavior | BREED_CLASS_INHERIT_XP BREED_COOLDOWN_MS BREED_FOOD_COST BREED_GATE_OF BREED_GENE_MUTATION_CHANCE BREED_GENE_MUTATION_SPAN BREED_MIN_AFFINITY BREED_NAME_POOL BREED_TRAIT_MUTATION_CHANCE BREED_TRAIT_POOL BREED_TWO_TRAITS_CHANCE CHILD_GROWTH_MS GAME_DAY_MS MAX_RETIRE_PER_CALL RETIRE_AGE_MS activePopulation advanceStages estateHolderId isCloseKin isFoodDef isFoodItem readBreedState retireDue tryBreed withBreedState
server/src/npc/npc_breed.ts | v | none | archiveOrdinaryResidentBirth bindOrdinaryBirthColourRoom bindOrdinaryBornArchive captureOriginalOrdinaryComponentStamp confirmsCommittedOrdinaryBornRetirement confirmsCurrentOrdinaryGrownAdult confirmsCurrentOrdinaryNewborn confirmsKnownEarlierBornSeatParent confirmsOrdinaryBornRosterRetiredConflict confirmsOriginalOrdinaryAdultFinalBite confirmsOriginalOrdinaryBornChildGather confirmsOriginalOrdinaryBornChildMeal confirmsOriginalOrdinaryBornHotWork forwardSeatPerson isBoundOrdinaryFileNpcRoom originalBornExitProgress pinOriginalMarkedApprenticeSeat pinOriginalMarkedSeatHandoverPhase readCurrentOrdinaryBornWorkPreference readForwardResidentBirth readOriginalOrdinaryComponentBasis readOriginalOrdinaryComponentFamilyBasis recheckColdParentBirthRefsForHandover withForwardSeatOrigin
server/src/npc/npc_breed.ts | t | behavior | BreedRejectReason
server/src/npc/npc_breed.ts | t | symbol-only | OriginalBornExitProjection
server/src/npc/npc_breed.ts | t | none | BedRef BreedGenes BreedInput BreedResult BreedState BreedWorldPort ForwardResidentBirth ForwardSeatPerson OrdinaryNativeComponentFamilyBasis OrdinaryNativeComponentParentBasis OrdinaryNativeComponentStamp OriginalBornExitProgress OriginalMarkedApprenticeSeatProof RetireReason RetireResult RetireSkip RetiredRecord
server/src/npc/npc_life.ts | v | behavior | LIFE_BACKFILL_MAX_AGE_RATIO LIFE_CHRONICLE_ERA LIFE_HEIR_LEVEL_KEEP LIFE_SPAN_BASE_MS LIFE_SPAN_MIN_FACTOR LIFE_SPAN_SPREAD_FACTOR backfillLives heirPoolSize initialLife isElder isLifeDue lifeBeat lifeSpanMs readLifeState seatRows succeedOneSeat
server/src/npc/npc_life.ts | v | none | LIFE_ELDER_RATIO withLifeState
server/src/npc/npc_life.ts | t | symbol-only | CommittedOrdinarySeatXp LifeBeatResult SuccessionRecord
server/src/npc/npc_life.ts | t | none | LifeState OriginalMarkedApprenticeProjection OriginalMarkedApprenticeWarmPin
server/src/npc/npc_live.ts | v | behavior | NPC_LIVE_TICK_HZ NPC_STORE_RETRY_TICKS createNpcLive
server/src/npc/npc_live.ts | v | none | bindNativeNpcPresence bindOrdinaryHotCraftRead
server/src/npc/npc_live.ts | t | behavior | NpcLive NpcLiveWorld
server/src/npc/npc_live.ts | t | none | NpcLivePosition NpcStoreHealth OrdinaryNativeComponentBasisView OrdinaryNativeComponentFamilyBasisView
server/src/npc/npc_progression.ts | v | behavior | NPC_CLASS_IDS NPC_MASTER_CAP_LEVEL NPC_SECONDARY_CLASS_XP NPC_SOFT_CAP_LEVEL accrueClassXp applyNpcXp legendTitle masteryTier npcCumulativeXp npcStatsAt npcTotalXp primaryClass secondaryClasses xpToNextLevel
server/src/npc/npc_progression.ts | v | none | NPC_STAT_DECAY_PERIOD
server/src/npc/npc_progression.ts | t | none | NpcMasteryTier NpcStats NpcXpEvent NpcXpResult
server/src/npc/npc_sim.ts | v | behavior | NPC_AVOID_CAP NPC_CHILD_HOME_RADIUS NPC_EVENT_LOG_CAP NPC_FLEE_LEVEL_GAP NPC_LOD_RECHECK_TICKS NPC_MIN_DWELL_MS NPC_PERSIST_DRIFT NPC_PERSIST_INTERVAL_MS NPC_PERSIST_MIN_GAP_MS NPC_STICKINESS NPC_TALK_HOLD_MS NPC_TICK_MS NPC_WORK_LEASH chooseBehavior createNpcSim fnv1a readBrain rosterClassOf scoreBehaviors seedNpcsFromDefs
server/src/npc/npc_sim.ts | v | none | NPC_AVOID_TTL_MS NPC_BEHAVIOR_IDS NPC_CRAFT_XP NPC_FLEE_HP_RATIO NPC_HOME_COOL_MS NPC_HP_FLOOR NPC_THINK_MS NPC_TICK_HZ
server/src/npc/npc_sim.ts | t | behavior | BehaviorScore NpcNeeds NpcRecipe NpcScoreContext NpcWorldPort
server/src/npc/npc_sim.ts | t | none | HotAdultCraftCompletion NpcActiveBody NpcAgentView NpcBehaviorId NpcBrainState NpcGuardedThreatRead NpcLoadReport NpcSeedReport NpcSim NpcSimEvent NpcSimStats OrdinaryColdBornExitIdentity ResidentPath
server/src/npc/ordinary_born_component_candidates.ts | v | none | makeOrdinaryBornComponentCandidates readOrdinaryBornComponentCandidates
server/src/npc/ordinary_born_component_candidates.ts | t | none | OrdinaryBornComponentCandidates
server/src/npc/overworld_npcs.ts | v | behavior | OVERWORLD_NPCS
server/src/npc/r2_appearance_projection.ts | v | behavior | projectR2Appearance
server/src/npc/r2_appearance_projection.ts | t | behavior | R2LookDescriptor R2WardrobeView
server/src/npc/r2_appearance_projection.ts | t | none | R2AppearanceManifest R2AppearancePlan R2LookAuthority R2LookScope R2PartReview R2RigReview R2VisualStage
server/src/npc/r2_birth_appearance.ts | v | none | R2_BIRTH_LOOK_RULE planR2BirthAppearance
server/src/npc/r2_birth_appearance.ts | t | behavior | R2BirthLookRecord
server/src/npc/r2_birth_appearance.ts | t | none | R2BirthLookAuthority R2BirthLookDecision R2BirthLookHints R2BirthLookKey R2BirthLookRead R2BirthPalette
server/src/npc/r2_creek_bay_contact_frame.ts | v | behavior | projectR2CreekBayWorkshopContact
server/src/npc/r2_creek_bay_contact_frame.ts | v | none | R2_CREEK_BAY_ASHUN_ID
server/src/npc/r2_creek_bay_contact_frame.ts | t | none | R2CreekBayClock R2CreekBayContactFrame R2CreekBayContactObservation R2CreekBayContactProjection R2CreekBayWorkshopBinding
server/src/npc/r2_dawn_council_schedule.ts | v | none | DAWN_COUNCIL_PERSON createDawnCouncilSchedule
server/src/npc/r2_family_birth_preview.ts | v | behavior | installR2FamilyBirthFixture reopenR2FamilyBirthFixture
server/src/npc/r2_family_birth_preview.ts | t | none | R2FamilyBirthScope R2FamilyBirthSeat
server/src/npc/r2_fixed_role_continuity.ts | v | none | resolveR2FixedRoleService
server/src/npc/r2_fixed_role_continuity.ts | t | none | R2FixedRoleFrame R2FixedStepDelegate
server/src/npc/r2_native_resident_room_scope.ts | v | none | matchesR2NativeResidentDefs matchesR2NativeResidentRoom pinR2NativeResidentRoom
server/src/npc/r2_native_resident_room_scope.ts | t | none | R2NativeResidentRoomScope
server/src/npc/r2_regional_resident_life_content.ts | v | none | R2_REGIONAL_RESIDENT_LIFE_CONTENT r2RegionalResidentLifeFor
server/src/npc/r2_regional_resident_life_content.ts | t | none | R2RegionalResidentPlan
server/src/npc/r2_resident_role_registry.ts | v | none | R2_LOWLANDS_RESIDENT_ROLES R2_RESIDENT_REGIONS createR2ResidentRoleRegistry isR2ResidentToken
server/src/npc/r2_resident_role_registry.ts | t | none | R2ResidentRegion R2ResidentRoleKey R2ResidentRolePlan
server/src/npc/r2_resident_role_runtime.ts | v | none | R2_RESIDENT_ROLE_JOURNAL_DDL mountR2ResidentRoles
server/src/npc/r2_resident_role_runtime.ts | t | none | R2ResidentRoleChange R2ResidentRoomAuthority R2ResidentScene R2ResidentViewer
server/src/npc/r2_role_contact.ts | v | behavior | resolveR2NpcContact
server/src/npc/r2_role_contact.ts | t | behavior | R2NpcContactSnapshot
server/src/npc/r2_role_contact.ts | t | none | R2NpcContactPerson R2NpcContactResolution R2NpcContactSeat R2NpcContactTarget
server/src/npc/resident_economy.ts | v | behavior | RESIDENT_RECIPES residentFoodValue
server/src/npc/story_npcs.ts | v | behavior | STORY_NPCS STORY_NPC_SPOTS STORY_ROWS buildStoryNpcs
server/src/npc/story_npcs.ts | t | behavior | StoryRow
server/src/npc/story_quest_data.ts | v | behavior | STORY_QUESTS
server/src/npc/story_quests.ts | v | behavior | currentQuestOf missingStoryItemIds questsOf relayDueAt storyGateOpen storyQuestIds
server/src/npc/story_quests.ts | v | none | assertStoryQuests
server/src/npc/story_quests.ts | t | behavior | QuestView StoryGate StoryQuest
server/src/npc/story_quests.ts | t | none | StoryChapter StoryQuestKind StoryQuestStatus
server/src/npc/story_wiring.ts | v | behavior | resetStoryWiring setStoryWiring storySpots storyTable
server/src/npc/story_wiring.ts | t | none | StorySpot StoryWiring
server/src/npc/story_witness.ts | v | behavior | STORY_BOSS_WITNESS_KIND isWitnessableBoss knownWitnessIds storyBossWitnessPayload witnessOfEvent
server/src/npc/story_witness.ts | t | none | StoryBossWitness StoryWitnessBusLike StoryWitnessEventLike
server/src/party/actions.ts | v | behavior | GATE_REJECT PARTY_ACTION deskModeKey gateBridgeCapture gateBridgePlace gateCrownPickup gatePartyStart gatePartyStop gatePrank gateRushDelivery gateRushStart unwiredActions wiredActions
server/src/party/actions.ts | v | symbol-only | gateCrownKnock
server/src/party/actions.ts | v | none | CROWN_COOLDOWN_SEC PARTY_ACTION_LEDGER REFEREE_DESK_STOP_MODE
server/src/party/actions.ts | t | none | ActionGate ActionLedgerRow GateReject PartyAction
server/src/party/modes.ts | v | behavior | BRIDGE_TILES_TO_WIN CROWN_MODE_SEC CROWN_PICKUP_COOLDOWN_SEC CROWN_WIN_SEC JELLY_BALL_RESET_SEC PAINT_BALL_RADIUS PAINT_MODE_SEC PARTY_MODE_KEY PARTY_PHASE assertAllModesPresent bridgeCapture bridgePlace contestAssignTeam contestBridgeFlagged contestBroadcaster contestBuiltOf contestCapture contestCrownCooldown contestCrownDrop contestCrownHolder contestCrownPickup contestCrownSecOf contestCrownWinner contestMode contestPlaceBoard contestSettlement createBridgeRun createCrownRun createJellyBall createPaintWar createPartyContest createPartyMode createRaceRun crownAssignTeam crownDrop crownPickup finishRunner judgeGoal kickBall modeElapsedSec modeTotalSec openGate partyModeConfig settleBridgeRun settleCrown settleJellyBall settlePaintWar settlePartyRun settleRace startPartyMode throwPaintBall tickCrown tickJellyBall tickPartyContest tickPartyMode
server/src/party/modes.ts | v | none | BRIDGE_BOARD_ITEM_ID BRIDGE_BUILD_SEC BRIDGE_FLAG_ITEM_ID BRIDGE_RACE_SEC BRIDGE_SCORE_PER_FLAG BRIDGE_SCORE_PER_TILE CROWN_ITEM_ID JELLY_BALL_RADIUS JELLY_GOAL_DEPTH JELLY_GOAL_WIDTH JELLY_MU JELLY_RESTITUTION JELLY_TEAM_SIZE PAINT_DYE_COUNT PAINT_GRID_H PAINT_GRID_W ballInGoal registerRunner
server/src/party/modes.ts | t | behavior | PartyPhase PartySettlement
server/src/party/modes.ts | t | none | BridgeRunRuntime CrownRuntime GoalResult JellyBall JellyBallRuntime JellyGoal PaintWarRuntime PartyContest PartyModeConfig PartyModeKey PartyModeRuntime PartyStandingRow RaceRuntime ThrowPaintResult
server/src/party/scoring.ts | v | behavior | BROADCAST_KIND PARTY_SCORE_EVENT REWARD_EXP_BY_RANK REWARD_ITEM_BY_RANK TEAM_KEY TEAM_LABEL TEAM_ORDER createBroadcaster createPaintGrid createRaceTimer createScoreboard crownLine drainBroadcasts formatMs gateStart getTeam idx makeRng modeEndLine modeStartLine neutralCount paint paintRadius paintStandingLine pickDyeIndex podiumFinish pushBroadcast rankByDescending rankPaint rankRace rewardForRank rewardsForPlayers rewardsForTeams scoreLine scoreOfPartyEvent seededRng shiftBroadcast tallyPartyScores tileCount toMs
server/src/party/scoring.ts | v | none | BALL_SPAWNER_ITEM_ID CROWN_BASE_ITEM_ID DYE_VAT_ITEM_ID GOLD_WHISTLE_ITEM_ID PAINT_BALL_ITEM_ID PARTY_FOREIGN_EVENT_UNITS PARTY_MODE_UNIT_POINTS PARTY_REACH_TARGET_METRIC PARTY_REACH_TARGET_POINTS PARTY_SCORE_METRIC RACE_FINISH_PODIUM_ITEM_ID RACE_START_GATE_ITEM_ID REFEREE_STAND_ITEM_ID SCORE_GOAL_ITEM_ID SPAWN_FLAG_ITEM_ID TEAM_DYE_INDEX podiumBroadcast
server/src/party/scoring.ts | t | behavior | PaintStanding RaceResult
server/src/party/scoring.ts | t | none | Broadcast BroadcastKind Broadcaster PaintGrid PartyScoreAward PartyScoreEvent PartyScoreEventKind PartyScoreMetric PartyScoreTally RaceTimer RewardLine TeamKey TeamScore
server/src/physics/carry.ts | v | behavior | BOUNCE_TARGET_Z BOUNCE_VZ BOUNCE_VZ_ANALYTIC CarryReject CarrySystem HEAVY_MASS_THRESHOLD LIFT_RANGE LIFT_Z_MAX SHIELD_ITEM_ID STACK_4_TOP_Z STACK_STEP arcElevation arcRange canLift firstCatchWindow isKnockbackImmune simulateArc theoreticalAirtime theoreticalRange
server/src/physics/carry.ts | v | none | JUMP_TARGET_Z JUMP_VZ PASS_WINDOW STACK_SHED_SPEED THROW_COOLDOWN chainLength planarDistance
server/src/physics/carry.ts | t | behavior | CarryActor
server/src/physics/carry.ts | t | none | ArcSample CarryWorld CatchCheck ChainNode ThrowResult
server/src/physics/world.ts | v | behavior | BELT_FORCE BELT_REQUIRES_POWER BLEED_DPS BODY_STATE_PRIORITY BOUNCE_VZ BOUNCE_VZ_ANALYTIC BURN_DPS CLAMP_RING_MAX COLLISION_RESTITUTION DEFAULT_BODY_MASS DEFAULT_PLAYER_MASS DEFAULT_PLAYER_RADIUS FLAT_TERRAIN KNOCKBACK_STUN_SEC MAX_SUBSTEPS PhysicsWorld SERVER_TICK_HZ SWEEP_REFINE_STEPS TIMED_BODY_STATES TRAP_DELAY TRAP_EPS TRAP_FALL_MUL VORTEX_ACCEL VORTEX_RADIUS apexHeight applyTimedBodyState decayTrace glide isTimedBodyState lastFreeAlong launchSpeedForApex safeMass slideDistance slideFrames
server/src/physics/world.ts | v | none | FINITE_LIMIT FxKind MU_MUL_NEUTRAL PhysStats
server/src/physics/world.ts | t | behavior | PhysTerrain
server/src/physics/world.ts | t | none | PhysFx PhysicsWorldOptions StepReport
server/src/prank/actions.ts | v | behavior | CROWN_KNOCK_TOY_IDS PRANK_ACTION_LEDGER PRANK_PLAYER_VERB PRANK_REJECT auditPrankLedger resolveCrownKnock resolvePrankAction wiredPrankToys
server/src/prank/actions.ts | v | none | PRANK_CROWN_VERB PRANK_SHIELD_ITEM_ID assertPrankActionLedgerComplete
server/src/prank/actions.ts | t | none | CrownKnockOutcome PrankActionOutcome PrankActionRequest PrankActionRow PrankReject
server/src/prank/immunity.ts | v | behavior | EFFECT_ORIGIN HOSTILE_ENTRIES HOSTILE_SOURCES IMMUNITY_BY_KEY IMMUNITY_MANIFEST NAMED_IMMUNE_TOY_IDS SHIELD_VERDICT applyShield assertImmunityManifestComplete createShield isImmuneToAllyPrank isImmuneToHostile resolveShield toggleShield
server/src/prank/immunity.ts | v | none | EFFECT_ORIGINS HOSTILE_SOURCE HOSTILE_SOURCE_LABEL NAMED_IMMUNE_LABEL
server/src/prank/immunity.ts | t | none | EffectOrigin HostileSource ImmunityEntry ShieldResolution ShieldState ShieldVerdict
server/src/prank/toys.ts | v | behavior | BANANA_SLIDE_STUN_SEC BANANA_SLIDE_TILES BOMB_ENEMY_DAMAGE BOMB_FUSE_SEC BUBBLE_DRIFT_SEC BUBBLE_HITS_TO_TRAP GIANT_SCALE HELMET_SELF_DAMAGE HELMET_SELF_PARALYZE_SEC HONEY_SLOW_RATIO PRANK_TOYS PRANK_TOY_BY_ID PRANK_TOY_COUNT PRANK_TOY_ID_MAX PRANK_TOY_ID_MIN SAFE_SHIELD_ITEM_ID SELF_DAMAGE_HP_FLOOR_RATIO SELF_DAMAGE_STATE SHRINK_SCALE SNOWBALL_FREEZE_SEC TOY_STATE_FLAG TOY_TRIGGER TUG_IMPULSE applySelfDamage assertAllyZeroDamage assertToyFieldsSane assertToyIdSetClosed createBubble hitBubble resolveBananaSlide resolveHelmetSelfStrike resolveSnowball selfDamageHpFloor toyIds toyOf
server/src/prank/toys.ts | v | none | BANANA_MU BUBBLE_STACK_LIMIT
server/src/prank/toys.ts | t | none | BananaSlideResult BubbleHitResult BubbleRuntime PrankToyDef SelfDamageOutcome SnowballResult ToyEffect ToyStateFlag ToyTrigger
server/src/quests/bounty_board.ts | v | behavior | MAX_ACTIVE_PER_PLAYER createBountyBoard
server/src/quests/bounty_proposer.ts | v | behavior | BOUNTY_TTL_MS KEEP_PER_ITEM MAX_OPEN_PER_ROOM MIN_POST_GAP_MS proposeOne
server/src/quests/bounty_proposer.ts | t | behavior | ProposeOutcome
server/src/quests/bounty_proposer.ts | t | none | ProposeSkip
server/src/quests/bounty_pump.ts | v | behavior | EXPIRE_EVERY_MS createBountyService
server/src/quests/bounty_pump.ts | t | none | BountyPumpStats BountyService
server/src/quests/dynamic_quest.ts | v | behavior | QUEST_CATEGORIES acceptQuest cancelQuest escrowIdOf expireDue listBoard nextQuestId postQuest questIdPrefix recordProgress turnIn
server/src/quests/dynamic_quest.ts | t | behavior | QuestProposal
server/src/quests/dynamic_quest.ts | t | none | AcceptReject AcceptResult BoardEntry CancelReject CancelResult ExpireResult PostReject PostResult ProgressReject ProgressResult TurnInReject TurnInResult
server/src/quests/mainline.ts | v | behavior | BOSS_HP_THRESHOLD MAINLINE_REGION_IDS MAINLINE_STEPS MAINLINE_STEP_COUNT MAINLINE_STEP_IDS applyEvent createMainline mainlineAccepts mainlineState onBossProgress onCraft onEnterRegion onGather onKill onPlace
server/src/quests/mainline.ts | t | behavior | MainlineEvent MainlineState
server/src/quests/mainline.ts | t | none | MainlineBossProgressEvent MainlineCraftEvent MainlineEnterRegionEvent MainlineEventKind MainlineGatherEvent MainlineKillEvent MainlinePlaceEvent MainlineStepId MainlineStepSpec MainlineView
server/src/quests/mainline_wiring.ts | v | behavior | MAINLINE_BUS_KIND bossProgressPayload craftPayload enterRegionPayload gatherPayload killPayload placePayload
server/src/quests/mainline_wiring.ts | v | symbol-only | attachMainline
server/src/quests/mainline_wiring.ts | t | none | MainlineBossProgressPayload MainlineBusPayload MainlineCraftPayload MainlineEnterRegionPayload MainlineGatherPayload MainlineKillPayload MainlinePlacePayload MainlineWiring
server/src/quests/native_bounty_recovery.ts | v | none | bindNativeBountyOutcome bindOriginalBountyNetActionRead carryOriginalBountyNetActionRead checkpointOriginalNativeBountyOwnCold fitsOriginalNativeBountyDeliveryNet nativeBountySettlementPending originalNativeBountyOwnColdOrder requiresOriginalNativeBountyOwnCold
server/src/quests/native_bounty_recovery.ts | t | none | NativeBountyAttempt NativeBountyOutcome OriginalNativeBountyNetCapacityRead OriginalNativeBountyOwnCold
server/src/quests/r2_ch01_progress.ts | v | behavior | createR2Ch01State r2Ch01PersonalOf
server/src/quests/r2_ch01_progress.ts | v | none | R2_CH01_CHAPTER R2_CH01_GRANT_SCOPE R2_CH01_REWARD_RULE decideR2Ch01
server/src/quests/r2_ch01_progress.ts | t | behavior | R2Ch01Route
server/src/quests/r2_ch01_progress.ts | t | none | R2Ch01Authority R2Ch01Command R2Ch01Fact R2Ch01Intent R2Ch01Personal R2Ch01Public R2Ch01Receipt R2Ch01Request R2Ch01RequestScope R2Ch01Result R2Ch01Save R2Ch01Service R2Ch01State
server/src/quests/r2_creek_bay_chapter.ts | v | none | FORMAL_CREEK_REGISTRATION installFormalCreekChapter
server/src/quests/r2_creek_bay_chapter.ts | t | none | CreekActionEvidence CreekD1JournalRetryPin CreekD2JournalRetryPin CreekD2RecoveryPin CreekD3JournalRetryPin CreekEarlyChapterOperation CreekEarlyChapterPin CreekFirstWaterJournalRetryPin CreekMinimumWitnessPin CreekNativeStoryBodyOperation CreekNativeSwitchAccess CreekOriginalCourierReclaimPin CreekOwnD2ChapterImage CreekOwnD2SelectedPin CreekPublicCommission FormalCreekHost
server/src/quests/r2_creek_native_maintenance_visit.ts | v | none | captureCreekMaintenanceVisit readCreekMaintenanceVisit
server/src/quests/r2_creek_native_maintenance_visit.ts | t | none | CreekMaintenanceVisitAuthority CreekNativeMaintenanceFact CreekNativeMaintenanceKind
server/src/quests/r2_creek_native_paired_order.ts | v | none | installNativeCreekPairedOrder nativeCreekPairRootSubmitter nativeCreekPairRootWater verifiesNativeCreekPairRoot
server/src/quests/r2_creek_native_paired_order.ts | t | none | CreekPairRole NativeCreekPairChapter NativeCreekPairMember NativeCreekPairParticipants NativeCreekPairRoot NativeCreekPairScope NativeCreekPairSource NativeCreekPairWater
server/src/quests/r2_creek_original_own_d2_driver.ts | v | none | bindOriginalCreekOwnD2Driver
server/src/quests/r2_creek_original_own_d2_driver.ts | t | none | CreekOwnD2DriverHost CreekOwnD2DriverPin CreekOwnD2NativeAnswer CreekOwnD2NativeReply
server/src/quests/r2_fixed_quest.ts | v | behavior | R2_FIXED_CREEK_BAY_ID captureR2FixedCompletion r2FixedRewardReadiness
server/src/quests/r2_fixed_quest.ts | v | none | createR2FixedState decideR2FixedQuest
server/src/quests/r2_fixed_quest.ts | t | none | R2FixedAction R2FixedAuthority R2FixedCompletionDraft R2FixedDecision R2FixedParticipation R2FixedPartySnapshot R2FixedPersonal R2FixedProof R2FixedRequest R2FixedState
server/src/quests/r2_orchard_first_chapter.ts | v | none | ORCHARD_CHAPTER_FEET ORCHARD_PERSONAL_FIRST_CHAPTER ORCHARD_PERSONAL_FIRST_MILESTONES bindOrchardOwnLocalFirstChapter bindOrchardPersonalFirstChapter ownsOrchardChapterRead
server/src/quests/r2_orchard_first_chapter.ts | t | none | OrchardChapterArrival OrchardChapterJ OrchardChapterMills OrchardChapterPlace OrchardChapterRoot OrchardChapterScope OrchardChapterSurvey OrchardOwnLocalArrival OrchardOwnLocalChapterColdProof OrchardOwnLocalChapterSelection
server/src/quests/valuation.ts | v | behavior | KILL_VALUE_PER_MOB_LEVEL NPC_TIER_BANDS PLAYER_LEVEL_BANDS REACH_REGION_VALUE REWARD_EQUIVALENCE_MUL RewardReject TIER_MIN_VALUE ValuationReject estimateDifficulty evaluateItemValue isPricedItem maxFairRewardValue minPlayerLevelForDifficulty normalizeStacks npcTierCap playerRewardCap playerTierCap rewardEquivalenceCeiling tierOfValue validateReward
server/src/quests/valuation.ts | v | none | AFFINITY_MUL_RANGE URGENCY_MUL_RANGE
server/src/quests/valuation.ts | t | none | DifficultyResult ItemValuation PlayerLevelBand RewardCheck RewardContext
server/src/rooms/effects.ts | v | behavior | PENDING_ELEMENT_RESIST_MUL ROOM_EFFECT_DECISION ROOM_ELEMENT_RESIST ROOM_SYSTEM_IMPL createRoomEffectState isRoomSystemImplemented maxHpMulOf pushRoomElementResist roomAtCell roomElementResistOf stepRoomEffects
server/src/rooms/effects.ts | v | none | BEDROOM_HEAL_PER_SEC CANTEEN_MEAL_MUL ONSEN_BUFF_SEC ONSEN_MAX_HP_MUL
server/src/rooms/effects.ts | t | none | ElementResistSink RoomEffectInput RoomEffectResult RoomEffectState RoomElementResistEntry RoomSystemImpl
server/src/sim/r2_clockwork_archive_preview.ts | v | behavior | createClockworkArchivePreview
server/src/sim/r2_clockwork_archive_preview.ts | t | none | ArchiveKit ArchiveReceipt ArchiveSeat ClockworkArchivePreviewOptions
server/src/sim/r2_clockwork_archive_relay_gallery.ts | v | behavior | RELAY_REHEARSAL createClockworkRelayGallery
server/src/sim/r2_clockwork_archive_relay_gallery.ts | v | none | RELAY_MAP bindClockworkCaseRelayDuty
server/src/sim/r2_clockwork_archive_relay_gallery.ts | t | none | ClockworkRelayOptions RelayGalleryReceipt RelayGallerySeat
server/src/sim/r2_cloud_cable_isles_preview.ts | v | behavior | createCloudCableIslesPreview
server/src/sim/r2_cloud_cable_isles_preview.ts | v | none | createCloudDockPractice
server/src/sim/r2_cloud_cable_isles_preview.ts | t | behavior | CloudCableIslesPreviewOptions
server/src/sim/r2_cloud_cable_isles_preview.ts | t | none | CloudDockKit CloudDockReceipt CloudDockSeat
server/src/sim/r2_creek_bay_courier.ts | v | none | attachCreekBayCourier reopenCreekBayCourier withCreekBayCourierStations
server/src/sim/r2_creek_bay_courier.ts | t | none | R2CreekBayCourierBacking R2CreekBayCourierDelivery R2CreekBayCourierTrip
server/src/sim/r2_creek_bay_personal.ts | v | none | planCreekPersonal projectCreekPersonal
server/src/sim/r2_creek_bay_personal.ts | t | none | R2CreekPersonalFact
server/src/sim/r2_creek_bay_preview.ts | v | behavior | createR2CreekBayCourierPreview createR2CreekBayCourierStoryPreview createR2CreekBayCourierWaterPreview createR2CreekBayHydraulicPreview createR2CreekBayPreview
server/src/sim/r2_creek_bay_preview.ts | t | behavior | R2CreekBayCourierStoryOptions R2CreekBayHydraulicHandoff R2CreekBayPreviewSeat R2CreekBayValveTrial
server/src/sim/r2_creek_bay_preview.ts | t | none | R2CreekBayCourierPreviewOptions R2CreekBayCourierWaterOptions R2CreekBayHydraulicHandoffIssuer R2CreekBayHydraulicPreviewOptions R2CreekBayPreviewOptions R2CreekBayWaterCommissioner
server/src/sim/r2_creek_bay_story_journal.ts | v | behavior | reopenR2CreekStoryJournal startR2CreekStoryJournal
server/src/sim/r2_creek_bay_story_journal.ts | t | none | R2CreekStoryJournalRead R2CreekStoryJournalStart
server/src/sim/r2_creek_bay_story_resume.ts | v | behavior | installR2CreekStoryResume
server/src/sim/r2_creek_bay_story_resume.ts | t | none | R2CreekStoryReadToken
server/src/sim/r2_creek_beaver_shore.ts | v | none | D3_BEAVER_SHORE bindCreekBeaverShore
server/src/sim/r2_creek_beaver_shore.ts | t | none | CreekBeaverShoreHost CreekD3C1Stamp CreekEcologyWindow
server/src/sim/r2_creek_filter_maintenance.ts | v | none | bindCreekFilterMaintenance
server/src/sim/r2_creek_filter_maintenance.ts | t | none | CreekFilterMaintenanceHost
server/src/sim/r2_creek_formal_post.ts | v | none | hasCreekPostWorkVitals hasOriginalFormalCreekPostSchema mountFormalCreekPost
server/src/sim/r2_creek_formal_post.ts | t | none | CreekPostAuthority CreekPostValveProof
server/src/sim/r2_creek_orchard_campaign.ts | v | none | createR2CreekOrchardCampaign createR2CreekOrchardSugarCampaign
server/src/sim/r2_creek_repair_room.ts | v | none | bindFormalCreekRepairRoom hasOriginalCreekFirstWaterSchema
server/src/sim/r2_creek_repair_room.ts | t | none | CreekLiveWater CreekRepairRoomAuthority OriginalSelectedCourierWaterPin
server/src/sim/r2_creek_repair_works.ts | v | none | CREEK_D1_STATIONS creekSolverIdentity installCreekRepairWorks isCreekD1BenchStand isCreekD1ControlStand
server/src/sim/r2_creek_repair_works.ts | t | none | CreekRepairWorksHost
server/src/sim/r2_creek_workshop_supply_host.ts | v | none | bindCreekWorkshopSupply
server/src/sim/r2_creek_workshop_supply_host.ts | t | none | CreekWorkshopSupplyHost
server/src/sim/r2_crimson_windpass_preview.ts | v | behavior | createCrimsonWindpassPreview
server/src/sim/r2_crimson_windpass_preview.ts | v | none | createCrimsonWindpassW8Practice
server/src/sim/r2_crimson_windpass_preview.ts | t | behavior | CrimsonWindpassPreviewOptions
server/src/sim/r2_crimson_windpass_preview.ts | t | none | CrimsonWindpassW8Options WindpassCalibrator WindpassSeat WindpassShiftEvidence
server/src/sim/r2_dawn_berry_potion.ts | v | behavior | installDawnBerryPotion
server/src/sim/r2_dawn_berry_potion.ts | v | none | bindDawnBerryPotionOnBody copyDawnBerryPotionStock dawnBerryBrewReadinessOf dawnBerryTrainingReadinessOf
server/src/sim/r2_dawn_berry_potion.ts | t | behavior | DawnBerryPotionOptions
server/src/sim/r2_dawn_berry_potion.ts | t | none | DawnBerryPotionStock
server/src/sim/r2_dawn_council_preview.ts | v | behavior | installDawnCouncilPreview
server/src/sim/r2_dawn_council_preview.ts | t | behavior | DawnCouncilPreviewOptions
server/src/sim/r2_dawn_creek_browser_host.ts | v | behavior | installDawnCreekJournalBrowserHosts
server/src/sim/r2_dawn_creek_browser_host.ts | v | none | installDawnCreekBrowserHosts
server/src/sim/r2_dawn_creek_local_session.ts | v | behavior | installDawnCreekJournalLocalSessions installDawnCreekLocalSessions
server/src/sim/r2_dawn_creek_passage.ts | v | behavior | createDawnCreekJournalPassage createDawnCreekPassage
server/src/sim/r2_dawn_creek_passage.ts | t | behavior | DawnCreekPassageOptions
server/src/sim/r2_dawn_creek_passage.ts | t | none | DawnCreekJournalPassageOptions
server/src/sim/r2_dawn_creek_room_binding.ts | v | behavior | installDawnCreekJournalRoomBindings
server/src/sim/r2_dawn_creek_room_binding.ts | v | none | installDawnCreekRoomBindings
server/src/sim/r2_dawn_creek_room_binding.ts | t | none | DawnCreekJournalRoomBindingOptions DawnCreekRoomBindingOptions DawnCreekRoomTicket
server/src/sim/r2_dawn_creek_scene_art_data.ts | v | none | buildDawnCreekSceneArtData
server/src/sim/r2_dawn_starter_foraging.ts | v | behavior | dawnStarterBrewOf dawnStarterEconomyVisualOf dawnStarterWorkbenchOf installDawnStarterEconomy installDawnStarterForaging
server/src/sim/r2_dawn_starter_foraging.ts | v | none | dawnStarterTrainingOf
server/src/sim/r2_dawn_starter_foraging.ts | t | none | DawnStarterEconomyOptions
server/src/sim/r2_dawn_starter_journey_port.ts | v | behavior | installDawnStarterJourneySeats
server/src/sim/r2_dawn_starter_journey_port.ts | v | none | installDawnStarterTrainingSeats
server/src/sim/r2_dawn_starter_pickup_port.ts | v | none | installDawnStarterEconomyWithPickup
server/src/sim/r2_dawn_town_preview.ts | v | behavior | createDawnTownPreview
server/src/sim/r2_dawn_town_preview.ts | t | behavior | DawnTownPreviewOptions
server/src/sim/r2_dawn_town_preview.ts | t | none | DawnTownBookmark DawnTownSeat DawnTownShift
server/src/sim/r2_first_tool_workbench.ts | v | behavior | installR2FirstToolWorkbench
server/src/sim/r2_kiln_archive_case_arrival.ts | v | behavior | ARCHIVE_NIGHT_COMPARISON CLOCKWORK_CONTROL_ADVICE createKilnArchiveCaseArrival createKilnArchiveCaseRelayWorkshop createKilnArchiveNightComparison
server/src/sim/r2_kiln_archive_case_arrival.ts | t | behavior | KilnArchiveCaseOptions KilnArchiveCaseRelayWorkshopOptions
server/src/sim/r2_kiln_archive_case_arrival.ts | t | none | KilnArchiveNightComparisonOptions
server/src/sim/r2_night_kiln_preview.ts | v | behavior | createNightKilnPreview
server/src/sim/r2_night_kiln_preview.ts | t | behavior | NightKilnPreviewOptions
server/src/sim/r2_night_kiln_preview.ts | t | none | NightKilnKit NightKilnProof NightKilnSeat
server/src/sim/r2_night_kiln_shift_story.ts | v | behavior | createNightKilnK9Story createNightKilnShiftStory
server/src/sim/r2_night_kiln_shift_story.ts | t | behavior | NightKilnShiftStoryOptions
server/src/sim/r2_night_kiln_shift_story.ts | t | none | NightKilnK9Options NightKilnShiftRecord NightKilnShiftSeat
server/src/sim/r2_orchard_bank_encounter.ts | v | behavior | ORCHARD_CRAB_TRIAL createOrchardBankEncounter
server/src/sim/r2_orchard_bank_encounter.ts | t | none | OrchardBankEncounterOptions
server/src/sim/r2_orchard_loaded_shaft.ts | v | none | ORCHARD_LOADED_SHAFT bindOrchardLoadedShaft
server/src/sim/r2_orchard_loaded_shaft.ts | t | none | OrchardShaftAuthority OrchardShaftBinding OrchardShaftColdAuthority OrchardShaftColdOperation OrchardShaftColdPaid OrchardShaftLoad OrchardShaftWork
server/src/sim/r2_orchard_local_grain.ts | v | none | ORCHARD_LOCAL_GRAIN installOrchardLocalGrain
server/src/sim/r2_orchard_local_grain.ts | t | none | OrchardLocalGrainHost
server/src/sim/r2_orchard_mill_race.ts | v | none | brakeLoad mountOrchardRaces
server/src/sim/r2_orchard_mill_race.ts | t | none | OrchardWheel
server/src/sim/r2_orchard_sugar_passage.ts | v | behavior | SUGAR_FIRST_RETURN_NOTE createR2OrchardSugarPassage createR2SugarFirstCarryChapter
server/src/sim/r2_orchard_sugar_passage.ts | t | behavior | R2OrchardSugarPassageOptions
server/src/sim/r2_orchard_sugar_passage.ts | t | none | R2SugarFirstCarryOptions
server/src/sim/r2_orchard_sugar_transfer.ts | v | behavior | createOrchardSugarTransfer
server/src/sim/r2_orchard_sugar_transfer.ts | v | none | ORCHARD_SUGAR_REHEARSAL
server/src/sim/r2_orchard_sugar_transfer.ts | t | none | OrchardSugarReceipt OrchardSugarTransferOptions
server/src/sim/r2_orchard_valley_preview.ts | v | behavior | createOrchardValleyPreview
server/src/sim/r2_orchard_valley_preview.ts | v | none | createOrchardTransferSource
server/src/sim/r2_orchard_valley_preview.ts | t | behavior | OrchardValleyPreviewOptions
server/src/sim/r2_orchard_valley_preview.ts | t | none | OrchardBatch OrchardEvidence OrchardSeat
server/src/sim/r2_recipe_discovery_ledger.ts | v | behavior | installR2RecipeDiscovery reopenR2RecipeDiscovery
server/src/sim/r2_recipe_discovery_ledger.ts | t | none | R2RecipeDiscoveryRead R2RecipeDiscoveryStart R2RecipeOffer
server/src/sim/r2_salt_archive_case_passage.ts | v | behavior | ARCHIVE_EVIDENCE_DOCKET SALT_REPLY_CASE_NOTE createArchiveEvidenceHearing createSaltArchiveCasePassage
server/src/sim/r2_salt_archive_case_passage.ts | t | behavior | SaltArchiveCasePassageOptions
server/src/sim/r2_salt_archive_case_passage.ts | t | none | ArchiveEvidenceHearingOptions
server/src/sim/r2_salt_tide_beacon_story.ts | v | behavior | createSaltBeaconStory
server/src/sim/r2_salt_tide_beacon_story.ts | v | none | createSaltBeaconArchiveLanding
server/src/sim/r2_salt_tide_beacon_story.ts | t | behavior | SaltBeaconStoryOptions
server/src/sim/r2_salt_tide_beacon_story.ts | t | none | SaltBeaconArchiveLandingOptions SaltBeaconStoryRecord SaltBeaconStorySeat
server/src/sim/r2_salt_tide_strait_preview.ts | v | behavior | createSaltTideStraitPreview
server/src/sim/r2_salt_tide_strait_preview.ts | t | behavior | SaltTidePreviewOptions
server/src/sim/r2_salt_tide_strait_preview.ts | t | none | SaltTideReceipt SaltTideSeat SaltTideTrial
server/src/sim/r2_sugar_tide_shoal_preview.ts | v | behavior | createSugarTideShoalPreview
server/src/sim/r2_sugar_tide_shoal_preview.ts | v | none | createSugarTransferReceiver
server/src/sim/r2_sugar_tide_shoal_preview.ts | t | behavior | SugarTidePreviewOptions
server/src/sim/r2_sugar_tide_shoal_preview.ts | t | none | SugarTideBatch SugarTideReceipt SugarTideSeat
server/src/sim/r2_wind_cloud_dispatch.ts | v | behavior | WIND_CLOUD_REHEARSAL createWindCloudDispatch
server/src/sim/r2_wind_cloud_dispatch.ts | v | none | installWindCloudWalkedDispatch
server/src/sim/r2_wind_cloud_dispatch.ts | t | none | WindCloudDispatchOptions WindCloudDocket WindCloudReceipt WindCloudReply WindCloudSignedKitReturn WindCloudWalkedInstallOptions
server/src/sim/r2_wind_cloud_passage.ts | v | behavior | WIND_CLOUD_SURVEY createWindCloudPassage
server/src/sim/r2_wind_cloud_passage.ts | t | behavior | WindCloudPassageOptions
server/src/sim/r2_wind_cloud_walked_dispatch.ts | v | behavior | createWindCloudWalkedDispatch
server/src/sim/r2_wind_cloud_walked_dispatch.ts | t | behavior | WindCloudWalkedDispatchOptions
server/src/sim/r2_wind_fox_trial_passage.ts | v | behavior | createWindFoxTrialPassage
server/src/sim/r2_wind_fox_trial_passage.ts | t | none | WindFoxTrialPassageOptions WindFoxTrialTicket
server/src/sim/r2_windpass_fox_counter_trial.ts | v | behavior | createWindpassFoxCounterTrial createWindpassFoxPhaseTraining
server/src/sim/r2_windpass_fox_counter_trial.ts | v | none | FOX_GATE_W9_CELL createWindpassFoxGateP1Trial
server/src/sim/r2_windpass_fox_counter_trial.ts | t | behavior | FoxCounterAttempt
server/src/sim/r2_windpass_fox_counter_trial.ts | t | none | FoxCounterSeat WindpassFoxCounterTrialOptions WindpassFoxGateP1Options WindpassFoxPhaseTrainingOptions
server/src/sim/r2_windpass_fox_court.ts | v | behavior | createWindpassFoxCourt
server/src/sim/r2_windpass_fox_court.ts | t | none | WindpassFoxCourtOptions WindpassFoxCourtSeat
server/src/sim/world_debts.ts | v | behavior | WORLD_DEBTS WORLD_DEBT_STATUS pendingBalanceRows worldDebtLedgerVerdict worldDebtOf worldDebtVerdict
server/src/sim/world_debts.ts | t | none | WorldDebtEvidence WorldDebtRow WorldDebtStatus
server/src/sim/world_fluid_512.ts | v | none | packWorldFluid512 readWorldFluid512
server/src/sim/world_sim.ts | v | behavior | FAST_PER_SLOW RESTORE_FAIL SIM_FAST_DT SIM_SLOW_DT WorldSim mulberry32
server/src/sim/world_sim.ts | v | none | WORLD_SAVE_FLUID_MAX_BYTES bindNativeLongPlayerSnapshotOmission bindOrdinaryV1BasicWhiffGuard bindOrdinaryV1ProgressionRead bindOrdinaryV1TouchReviveContinuity bindOriginalOrdinaryNativeAutoSoil bindOriginalOrdinarySpawnLightGrid bindOriginalOrdinaryValleyCrabPinch readOriginalNativeAutoCropSoilError warnRadiusOf wireTelegraphShapeOf
server/src/sim/world_sim.ts | t | none | AltarSite BountyHook MainlineViewHook MaterialApi NativeBasicWildlifeHit NativeMeadowWildlifeStamp NpcLiveHook OriginalOrchardPersonalFullClock PlayerProfile RestoreFailCode SimFrameReport WorldArchiveReceipt WorldArchiveRequest WorldArchiveSink WorldArchiveTrimReceipt WorldResetResult WorldSimOptions
server/src/social/afk.ts | v | behavior | BED_HP_PER_SEC CROSS_ROOM_FEE_RATIO DEEP_SLEEP_AFTER_SEC DEW_FIRE_BONUS DEW_SEC_PER_UNIT DEW_TATAMI_BONUS DOZE_AFTER_SEC DOZE_STATE KITE_CATCH_PENALTY_MS MAILBOX_CAPACITY MAIL_TTL_SEC MARATHON_LENGTH STALL_ITEM_ID TRACK_KIND VIVARIUM VIVARIUM_CAMERA_SHOTS WHITE_NOISE_MIX afkExpRatio badgeFor buyFromStall createAfkPlayer createMailbox createStall createTrack createVivarium dewRatePerSec enterVivarium exitVivarium goBackground goForeground leaveMail likeMail listItem patDozing pruneMailbox suggestedPrice tickAfk tickVivarium trackCaught trackFinish trackPodiumText trackStandings trackStart whiteNoiseMasterGain
server/src/social/afk.ts | v | none | CROSS_ROOM_MAX_QTY DEEP_SLEEP_MUL DEW_PAT_BONUS KITE_LENGTH MAILBOX_ITEM_ID MAIL_LIKE_BADGES STALL_SLOT_COUNT STICKER_COUNT SUGGESTED_PRICE_MUL assertSocialRefsClosed
server/src/social/afk.ts | t | none | AfkPlayer DozeState Mail Mailbox PurchaseResult Stall StallListing TrackKind TrackRuntime VivariumShot VivariumState
server/src/systems/alchemy_lab.ts | v | behavior | brewAndRecord createGallery firstDiscovererOf galleryEntryOf galleryOrder materialsOf
server/src/systems/alchemy_lab.ts | v | none | ALCHEMY_LAB_SYSTEM GALLERY_FALLBACK_NAME MAX_BREW_MATERIALS MIN_BREW_MATERIALS displayNameOf materialsResolvable
server/src/systems/alchemy_lab.ts | t | none | BrewInput BrewOutcome Gallery GalleryEntry
server/src/systems/depot.ts | v | behavior | CONTENT_PRICE_TABLE buy buyOnce contentPriceTable listable priceOf
server/src/systems/depot.ts | v | none | DEPOT_SYSTEM LISTABLE_TAGS buyStorefrontOnce readStorefrontRequest storefrontCatalog storefrontOrderSeen
server/src/systems/depot.ts | t | none | BuyInput BuyOnceOutcome BuyResult ListableResult NativeStorefront OrderBuyInput PriceLookup PriceTable StorefrontBuy StorefrontCommit StorefrontRequest
server/src/systems/greenhouse.ts | v | behavior | HARVEST_YIELD SORT_PASS_THROUGH cellGrowth cropProductIdOf cropProductNameOf morningMoisture sortHarvest sprinklerCells
server/src/systems/greenhouse.ts | v | none | CROP_PRODUCT_NAME_BY_CROP GREENHOUSE_MIN_MOISTURE GREENHOUSE_SYSTEM OUTDOOR_BLOCKING_WEATHER SPRINKLER_MOISTURE SPRINKLER_REACH Weather
server/src/systems/greenhouse.ts | t | behavior | SortFilter
server/src/systems/greenhouse.ts | t | none | CellGrowthInput CellGrowthResult CropCell
server/src/systems/idempotency.ts | v | behavior | SETTLEMENT_LEDGER_CAPACITY SETTLEMENT_ROOMS claimSettlement createSettlementLedger settleKeyOf settlementKeyCount settlementSeenAt
server/src/systems/idempotency.ts | v | none | mergeSettlementLedger settlementEntries
server/src/systems/idempotency.ts | t | behavior | SettlementLedger
server/src/systems/idempotency.ts | t | none | DaySettlementScope OrderSettlementScope SettlementClaim SettlementScope
server/src/systems/intake.ts | v | behavior | SOWABLE_ITEM_IDS addPetToRanch addSortFilter sowableReasonOf
server/src/systems/intake.ts | v | none | SOWABLE_NOTE_MARKERS roomSystemsPortOf
server/src/systems/intake.ts | t | none | IntakeOutcome RanchIntakePet RoomSystemsPort SortFilterIntake
server/src/systems/ranch.ts | v | behavior | RANCH_AFFINITY_MIN RANCH_PRODUCE_BY_SPECIES canAutoFeed feedItemOf resolveItemByName settleRanchDay settleRanchDayOnce
server/src/systems/ranch.ts | v | none | RANCH_FEED_PER_DAY RANCH_PRODUCE_PER_DAY RANCH_SYSTEM
server/src/systems/ranch.ts | t | none | RanchAnimal RanchDayInput RanchDayKeyedInput RanchDayResult RanchFeedRow RanchOnceOutcome RanchProduceRow
server/src/systems/wiring.ts | v | behavior | CROP_MATURE_DAYS HarvestLanding brewInLab brewInLabOnce createRoomSystemsState cropAt foodPhysicsOf galleryDisplay growCrops plantCrop settleRanch settleRanchOnce
server/src/systems/wiring.ts | v | none | cropKey gatherMulOf producedItemIdOf
server/src/systems/wiring.ts | t | behavior | RoomSystemsState
server/src/systems/wiring.ts | t | none | BrewOnceOutcome BrewOrderInput CropCellState FoodPhysicsTarget FoodStatModsLike GalleryDisplayRow GrowInput GrowResult HarvestDelivery HarvestRow
server/src/wiring/components.ts | v | behavior | CHANNEL_MAX CHANNEL_MIN COMPONENT_PRODUCER_LEDGER COMPONENT_SPECS COUNTER_MOD ENV_KEY_LEDGER NIGHT_END_HOUR NIGHT_START_HOUR NIGHT_WINDOW PULSE_BUTTON_SECONDS PURE_EFFECT_IDS RELAY_DELAY_SECONDS RELAY_DELAY_TICKS SIGNAL_IDS SPEC_BY_ID SPRING_COOLDOWN_TICKS STATE_DEFAULTS WORLD_ENV_KEYS auditComponentCoverage auditComponentProducers channelMatches chooseSplitterRoute counterDigits counterStep formatRunTime isNight isNightAtHour makeComponent nextRandom pitchMatches randomUnit relayTicksFor
server/src/wiring/components.ts | v | none | ALL_OUTPUT_COLORS COUNTER_MAX ComponentGroup EnvKeyProducer INHERENT_LATENCY_TICKS PULSE_BUTTON_TICKS SPEC_BY_KIND SPLITTER_ROUTES SPLITTER_ROUTE_NAMES
server/src/wiring/components.ts | t | none | ComponentProducerRow ComponentSpec EnvKeyRow NightWindow
server/src/wiring/graph.ts | v | behavior | ALL_COLORS FRAME_SECONDS PropagateMode SignalGraph TICKS_PER_SECOND createComponent estimateAdvanceCost hasComponentKind layHorizontal registeredKinds secondsToTicks
server/src/wiring/graph.ts | v | none | COLOR_KEY layVertical registerComponentKind
server/src/wiring/graph.ts | t | none | AdvanceCostEstimate ComponentContext ComponentEvaluator ComponentNode EnvSource PendingWrite PropagateStats SignalGridLike
server/src/wiring/logistics.ts | v | behavior | ARM_CYCLE_TICKS ARM_TARGETS CONVEYOR_CELLS_PER_SECOND CONVEYOR_CELLS_PER_TICK CONVEYOR_TICKS_PER_CELL DRILL_PERIOD_SECONDS DRILL_PERIOD_TICKS ItemStack LANE_ROUTE LOGISTICS_HZ SorterRoute applySorterFilters createArmState createConveyorState createDrillState createSorterState loadConveyor pickRoute previewRouting routeOfLane stepArm stepConveyor stepDrill stepSorter takeDrillBuffer tickLogistics ticksFor
server/src/wiring/logistics.ts | v | none | ARM_BATCH ARM_CYCLE_SECONDS ARM_REACH ArmPhase DIR_DX DIR_DY DRILL_REACH LOGISTICS_FRAME_SECONDS ROUTE_SIDE drillPowered sideOffset
server/src/wiring/logistics.ts | t | behavior | ArmWorld SorterLaneRule SorterState Stack
server/src/wiring/logistics.ts | t | none | ArmState ArmStepResult ConveyorState ConveyorStepResult DrillState DrillStepResult LogisticsLine LogisticsTickReport SorterStepResult
server/src/world/archive.ts | v | behavior | FLUID_LEVELS_BUDGET_BYTES TRIM_RULE_ID WORLD_ARCHIVE_FORMAT_VERSION WORLD_ARCHIVE_MIN_READABLE_VERSION applyRestorePlan decodeWorldArchive describeDecodedWorld diffWorldState emptyWorldState encodeWorldArchive fitWorldArchive planChunkTrim planFluidLevelsTrim planRestore
server/src/world/archive.ts | v | none | FLUID_LEVEL_TRIM_RULE_ID WORLD_ARCHIVE_MAGIC archiveChunksChecksum compareChunkPriority compareFluidLevelPriority
server/src/world/archive.ts | t | behavior | ArchiveTrimReport DecodedWorldArchive RestorePlan
server/src/world/archive.ts | t | none | ArchiveChunk ArchiveFluidField ArchiveFluidLevel ArchiveGroundItem ArchiveMob ArchivePlayer ArchiveTrimDroppedChunk ArchiveWorldMeta ChunkTrimPlan EncodeWorldArchiveInput FitWorldArchiveResult FluidLevelTrimPlan RestoreChunk RestoreChunkOp RestoreFluidOp RestoreGroundOp RestoreMobOp RestoreOp RestorePlayerOp RestoreWorldOp RestoreWorldState WorldArchiveChunkPayload
server/src/world/chapters/clockwork_archive_scene.ts | v | behavior | ARCHIVE_SCREEN ARCHIVE_SITES buildClockworkArchiveScene
server/src/world/chapters/clockwork_archive_scene.ts | v | none | ARCHIVE_CHAPTER ARCHIVE_CONTENT ARCHIVE_MAP ARCHIVE_NODES ARCHIVE_REHEARSAL ARCHIVE_ROADS ARCHIVE_SAMPLES
server/src/world/chapters/clockwork_archive_scene.ts | t | behavior | ArchiveCell
server/src/world/chapters/cloud_cable_isles_scene.ts | v | behavior | CLOUD_DOCK_EVIDENCE CLOUD_DOCK_SITES CLOUD_WIND_SCREEN buildCloudCableIslesScene
server/src/world/chapters/cloud_cable_isles_scene.ts | v | none | CLOUD_DOCK_CHAPTER CLOUD_DOCK_CONTENT CLOUD_DOCK_MAP CLOUD_DOCK_MARKS CLOUD_DOCK_NODES CLOUD_DOCK_ROADS CLOUD_DOCK_SERVICE_CIRCUITS_MAP buildCloudDockServiceCircuitsLayout
server/src/world/chapters/cloud_cable_isles_scene.ts | t | none | CloudDockCell
server/src/world/chapters/creek_bay_graybox.ts | v | behavior | CREEK_BAY_COURIER_PATHS CREEK_BAY_GRAYBOX creekBayDistances validateCreekBayGraybox
server/src/world/chapters/creek_bay_graybox.ts | t | behavior | GrayboxCell
server/src/world/chapters/creek_bay_graybox.ts | t | none | CreekBayEdge CreekBayManifest CreekBayNode CreekBayRoute CreekBayRoutePlan CreekBayService CreekBayWalkOptions
server/src/world/chapters/creek_bay_hydraulics.ts | v | behavior | buildCreekBayHydraulicTerrain createCreekBayHydraulicTrial inspectCreekBayHydraulics
server/src/world/chapters/creek_bay_hydraulics.ts | v | none | CREEK_BAY_HYDRAULIC_MAP_VERSION CREEK_BAY_MINIMUM_SUPPLY_MILLI createCreekBayCourierHydraulicTrial createCreekBayEcologyHydraulicTrial createCreekBayRepairHydraulicTrial creekBayDownstreamInRange readCreekBayHydraulicGauges
server/src/world/chapters/creek_bay_hydraulics.ts | t | none | CreekBayHydraulicDiagnosticOptions CreekBayHydraulicTerrain HydraulicLevelSample
server/src/world/chapters/creek_bay_post_stations.ts | v | none | CREEK_POST_STATIONS CREEK_POST_STATIONS_VERSION formalPostFixtureAt formalPostTrialInput isCreekPostDryStand planFormalCreekPostStations
server/src/world/chapters/creek_bay_post_stations.ts | t | none | CreekPostStation
server/src/world/chapters/creek_bay_supply_sites.ts | v | none | CREEK_SUPPLY_BENCH CREEK_SUPPLY_KINDS CREEK_SUPPLY_SITES CREEK_SUPPLY_VERSION isCreekWorkFloor planCreekSupplySites
server/src/world/chapters/creek_bay_terrain.ts | v | behavior | buildCreekBayPreviewTerrain
server/src/world/chapters/creek_bay_terrain.ts | v | none | CREEK_BAY_PREVIEW_MAP_VERSION CREEK_BAY_WORKSHOP_BOARD
server/src/world/chapters/creek_bay_terrain.ts | t | none | CreekBayPreviewTerrain
server/src/world/chapters/creek_orchard_thresholds.ts | v | none | CREEK_ORCHARD_PADS creekNorthPath orchardDryGatePath
server/src/world/chapters/crimson_windpass_scene.ts | v | behavior | WINDPASS_MAP WINDPASS_NODES WINDPASS_ROADS WINDPASS_SHIFT_EVIDENCE WINDPASS_SITES buildCrimsonWindpassScene
server/src/world/chapters/crimson_windpass_scene.ts | v | none | WINDPASS_CHAPTER WINDPASS_CONTENT WINDPASS_CREEK_APPROACH WINDPASS_CREEK_APPROACH_MAP WINDPASS_SHIFT_MARKS buildCrimsonWindpassCreekApproachScene
server/src/world/chapters/crimson_windpass_scene.ts | t | none | WindpassCell
server/src/world/chapters/dawn_berry_potion_scene.ts | v | behavior | buildDawnBerryPotionScene
server/src/world/chapters/dawn_berry_potion_scene.ts | v | none | DAWN_BERRY_POTION_MAP DAWN_BERRY_POTION_SITES DAWN_BERRY_POTION_TEXT
server/src/world/chapters/dawn_starter_foraging_scene.ts | v | behavior | DAWN_STARTER_ECONOMY_MAP DAWN_STARTER_FORAGE_MAP buildDawnStarterEconomyScene buildDawnStarterForagingScene
server/src/world/chapters/dawn_starter_foraging_scene.ts | v | none | DAWN_STARTER_FORAGE DAWN_STARTER_SOURCE_KEYS isDawnStarterSource
server/src/world/chapters/dawn_starter_foraging_scene.ts | t | behavior | DawnStarterSource
server/src/world/chapters/dawn_town_scene.ts | v | behavior | DAWN_TOWN_ROADS DAWN_TOWN_SITES buildDawnTownScene
server/src/world/chapters/dawn_town_scene.ts | v | none | DAWN_TOWN_CHAPTER DAWN_TOWN_CONTENT DAWN_TOWN_NODES DAWN_TOWN_VERSION
server/src/world/chapters/dawn_town_scene.ts | t | none | DawnTownCell
server/src/world/chapters/kiln_archive_case_scene.ts | v | behavior | ARCHIVE_FIRST_CASE CASE_ORIGINALS CASE_SITES KILN_ARCHIVE_EXIT KILN_ARCHIVE_FOYER_MAP KILN_ARCHIVE_K9_MAP KILN_ARCHIVE_WALK RELAY_SOFT_APRONS buildArchiveOpeningScene buildClockworkCaseRelayScene buildKilnArchiveWalkScene
server/src/world/chapters/kiln_archive_case_scene.ts | v | none | ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP CASE_NOTICE CLOCKWORK_CASE_RELAY_MAP CLOCKWORK_RELAY_FIXTURES KILN_NATIVE_HEAT_LAYOUT KILN_NATIVE_HOT_CHARGE NIGHT_KILN_MAINTENANCE_AUTHOR_MAP NIGHT_KILN_PRIVATE_HEAT_MAP RELAY_PADS buildArchiveFoyerServiceCircuitLayout buildClockworkRelayGalleryLayout buildNightKilnMaintenanceAuthorScene buildNightKilnPrivateHeatScene expandNativeKilnPoints
server/src/world/chapters/kiln_archive_case_scene.ts | t | none | ArchiveLead
server/src/world/chapters/night_kiln_scene.ts | v | behavior | KILN_ARCHIVE_RECORDS KILN_EMPTY_SOCKET KILN_PROBE_MARKS KILN_SITES NIGHT_KILN_EVIDENCE buildNightKilnScene
server/src/world/chapters/night_kiln_scene.ts | v | none | KILN_NODES KILN_ROADS NIGHT_KILN_CHAPTER NIGHT_KILN_CONTENT NIGHT_KILN_MAP
server/src/world/chapters/night_kiln_scene.ts | t | behavior | KilnCell
server/src/world/chapters/night_kiln_shift_story_scene.ts | v | behavior | KILN_SHIFT_CRATE KILN_SHIFT_CRATES KILN_SHIFT_RELAY KILN_SHIFT_STORY_KEY KILN_SHIFT_STORY_MAP buildNightKilnShiftStoryScene
server/src/world/chapters/night_kiln_shift_story_scene.ts | v | none | KILN_SHIFT_TEXT
server/src/world/chapters/orchard_valley_scene.ts | v | behavior | ORCHARD_FIRST_MILL_EVIDENCE ORCHARD_MAP ORCHARD_ROADS ORCHARD_SITES buildOrchardValleyScene
server/src/world/chapters/orchard_valley_scene.ts | v | none | FIRST_WHEAT MILL_RACES ORCHARD_CHAPTER ORCHARD_CONTENT ORCHARD_FIELDS ORCHARD_MILL_RACES ORCHARD_NODES ORCHARD_PLOTS buildOrchardHighBank buildOrchardMillRaces
server/src/world/chapters/orchard_valley_scene.ts | t | none | OrchardCell
server/src/world/chapters/r2_archive_foyer_geography.ts | v | none | ARCHIVE_ENTRY_PAIRS ARCHIVE_FOYER_GEOGRAPHY ARCHIVE_PUBLIC_ACCESS inspectArchiveDryLanding readArchiveFoyerReturn readArchiveFoyerWalk
server/src/world/chapters/r2_archive_foyer_geography.ts | t | none | ArchiveEntryPair ArchivePublicDoor ArchivePublicLeg ArchiveWalkGrid
server/src/world/chapters/r2_creek_early_branch_geography.ts | v | none | CREEK_EARLY_BRANCH_CONTRACT CREEK_EARLY_BRANCH_GEOGRAPHY inspectCreekEarlyBranchLanding readCreekEarlyBranchWalk
server/src/world/chapters/r2_creek_early_branch_geography.ts | t | none | CreekEarlyBranch CreekEarlyBranchActor CreekEarlyBranchRoom
server/src/world/chapters/r2_kiln_salt_dry_cliff_pair.ts | v | none | PRIVATE_K8_DRY_LIP_MAP PRIVATE_T1_DRY_REFUGE_MAP buildPrivateK8T1DryCliffPair
server/src/world/chapters/r2_kiln_salt_dry_cliff_pair.ts | t | none | K8T1DryCell PrivateK8T1DryPlan
server/src/world/chapters/r2_local_dry_retreat.ts | v | none | localPublicFootprint readLocalDryRetreat withR2AuthorCoastPaving
server/src/world/chapters/r2_night_kiln_encounter_scene.ts | v | none | NIGHT_KILN_ANNEX_FALLBACK NIGHT_KILN_BELL_ANCHOR NIGHT_KILN_BELL_ARENA NIGHT_KILN_BELL_CROSSING NIGHT_KILN_BELL_GUARD NIGHT_KILN_ENCOUNTER_BIOME NIGHT_KILN_ENCOUNTER_MAP NIGHT_KILN_ENCOUNTER_SEED NIGHT_KILN_PRIVATE_JOINT_MAP NIGHT_KILN_PRIVATE_JOINT_SEED NIGHT_KILN_WEST_CAMPS NIGHT_KILN_WILD_SPECIES buildNightKilnWestEncounters inNightKilnBellArena nightKilnDryFloor
server/src/world/chapters/r2_night_kiln_encounter_scene.ts | t | none | NightKilnWildSpecies
server/src/world/chapters/r2_night_kiln_joint_layout.ts | v | none | NIGHT_KILN_PRIVATE_JOINT_ENTRY NIGHT_KILN_PRIVATE_JOINT_MODE buildNightKilnPrivateJointScene
server/src/world/chapters/r2_orchard_salt_shores.ts | v | none | ORCHARD_SALT_SHORES ORCHARD_SALT_SHORE_CONTRACT inspectOrchardSaltShorePair readOrchardSaltShore readOrchardSaltWithdrawal
server/src/world/chapters/r2_orchard_salt_shores.ts | t | none | OrchardSaltActor OrchardSaltRoom
server/src/world/chapters/salt_archive_landing_scene.ts | v | behavior | SALT_ARCHIVE_CUT SALT_ARCHIVE_POST buildSaltArchiveLandingScene
server/src/world/chapters/salt_archive_landing_scene.ts | v | none | SALT_ARCHIVE_LANDING_MAP SALT_ARCHIVE_WALK SALT_EAST_SHORE_AUTHOR_MAP SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP buildSaltEastShoreAuthorScene buildSaltHighBankMaintenanceAuthorScene
server/src/world/chapters/salt_tide_beacon_story_scene.ts | v | behavior | SALT_BEACON_STORY_EVIDENCE SALT_BEACON_STORY_MAP SALT_BEACON_STORY_ORIGINALS SALT_STORY_DIAL SALT_STORY_WATER buildSaltTideBeaconStoryScene
server/src/world/chapters/salt_tide_beacon_story_scene.ts | v | none | SALT_BEACON_STORY_SITES SALT_BEACON_STORY_TEXT
server/src/world/chapters/salt_tide_strait_scene.ts | v | behavior | SALT_TIDE_EVIDENCE SALT_TIDE_NODES SALT_TIDE_SITES buildSaltTideStraitScene
server/src/world/chapters/salt_tide_strait_scene.ts | v | none | SALT_TIDE_CHAPTER SALT_TIDE_CONTENT SALT_TIDE_MAP SALT_TIDE_ROADS
server/src/world/chapters/salt_tide_strait_scene.ts | t | behavior | SaltTideCell
server/src/world/chapters/sugar_tide_shoal_scene.ts | v | behavior | SHOAL_SHORE_SAMPLE SHOAL_SITES SHOAL_WET_SAMPLE SUGAR_TIDE_REHEARSAL buildSugarTideShoalScene
server/src/world/chapters/sugar_tide_shoal_scene.ts | v | none | SHOAL_NODES SHOAL_ROADS SHOAL_TRAINING_WATER SHOAL_WET_CELLS SUGAR_COOL_RETURN_AUTHOR_MAP SUGAR_TIDE_CHAPTER SUGAR_TIDE_CONTENT SUGAR_TIDE_MAP buildSugarCoolReturnAuthorScene
server/src/world/chapters/sugar_tide_shoal_scene.ts | t | behavior | ShoalCell
server/src/world/chapters/wind_cloud_passage_scene.ts | v | behavior | WIND_CLOUD_GRATE buildWindCloudPassageScene
server/src/world/chapters/wind_cloud_passage_scene.ts | v | none | WIND_CLOUD_GRATE_TILES WIND_CLOUD_PASSAGE_MAP WIND_CLOUD_PATHS WIND_CLOUD_SITES WIND_CLOUD_W8
server/src/world/chapters/windpass_fox_court_scene.ts | v | behavior | FOX_COURT_ROAD FOX_COURT_SIGNS buildWindpassFoxCourtScene
server/src/world/chapters/windpass_fox_court_scene.ts | v | none | FOX_COURT_NODES FOX_COURT_VERSION
server/src/world/chapters/windpass_fox_court_scene.ts | t | behavior | FoxCourtCell
server/src/world/chunk.ts | v | behavior | BARE_GROUND_MU Chunk DIRTY_BYTES DIRTY_WORDS EMPTY_TILE FLOOR_BURN_BY_SLOT FLOOR_DEFAULT_MU FLOOR_META FLOOR_MU_BY_SLOT FLOOR_PALETTE FLOOR_SLOT_MASK FLOOR_SPEED_MUL_BY_SLOT ROOF_BITS ROOF_CAPABLE ROOF_ID_MAX ROOF_META SPEED_MUL_DEFAULT VERTICAL_STACK assertRoofId chunkKey decodeRoofRle encodeRoofRle floorIdOfSlot floorMeta floorMu floorSlotOfId idx inChunkBounds isRoofId muOfSlot popcount32 roofAlphaOf roofSpanOf speedMulOfSlot worldToChunk
server/src/world/chunk.ts | v | none | BUILDING_MAX BUILDING_MIN CHUNK_MASK CHUNK_SHIFT CHUNK_W DEFAULT_MU FLOOR_BASE_COUNT FLOOR_ID_MAX FLOOR_ID_MIN FLOOR_UGC_FIRST FLOOR_UGC_ID FLOOR_UGC_LAST LAYER_FIELD PACKED_LAYERS SurfaceKind VerticalLayer floorBurn toBytes
server/src/world/chunk.ts | t | none | FloorMeta LayerSpec RoofMeta TileView WorldToChunk
server/src/world/fluid.ts | v | behavior | CAP FLUID_CELL_BUDGET FLUID_FRAME_SECONDS FLUID_RATE_HZ FluidField FluidKind OBSIDIAN_ID PHASE_MIN_AMOUNT PUMICE_ID VISCOSITY_FLOW baseOfFluidKind fluidKindOfBase makeSealedPool packFluidAmounts readFluidAmounts
server/src/world/fluid.ts | v | none | FLUID_AMOUNT_HEADER_BYTES FLUID_AMOUNT_MAGIC applyFluidAmounts
server/src/world/fluid.ts | t | none | FluidAmountsBlob FluidCellInit FluidStepReport
server/src/world/grid.ts | v | behavior | CanalResult DIR_NAMES DIR_VECTORS WorldGrid digToDeep findCanalIntakes isCanalIntake
server/src/world/grid.ts | v | none | isInsideChunk
server/src/world/grid.ts | t | none | GridStats TerrainSource
server/src/world/r2_orchard_personal_full_geometry.ts | v | none | bindOriginalOrchardPersonalFullGeometry isOriginalOrchardPersonalFullWorld originalOrchardPersonalFullLayout
server/src/world/r2_orchard_personal_full_geometry.ts | t | none | OriginalOrchardStation
server/src/world/r2_orchard_personal_full_terrain.ts | v | none | createOriginalOrchardPersonalFullTerrain
server/src/world/r2_original_orchard_high_bank_axes.ts | v | none | captureOriginalOrchardHighBankAxes
server/src/world/r2_original_orchard_high_bank_axes.ts | t | none | OriginalOrchardNativePage
server/src/world/r2_production_regions.ts | v | none | R2_PRODUCTION_REGION_KEYS R2_REGION_CONTENT_REVISION R2_REGION_NAMESPACE R2_SEALED_LATE_TERRAIN_MANIFEST createR2ProductionRegions createR2SealedLateTerrainRegistry isR2ProductionRegion prepareR2SealedLateTerrain
server/src/world/r2_production_regions.ts | t | none | R2ProductionRegion R2ProductionSave R2RegionServices R2SealedLateTerrainHandle R2SealedLateTerrainRequest
server/src/world/r2_region_content_registry.ts | v | none | R2_REGISTERED_REGION_KEYS bindR2RegionContent r2RegionContentFor
server/src/world/r2_region_content_registry.ts | t | none | R2ContentHostPort R2OpenedContentDomain
server/src/world/vision.ts | v | behavior | lineOfSight losBlocked losClear
server/src/world/vision.ts | v | none | LOS_MAX_CELLS
server/src/world/vision.ts | t | none | SolidAt
<!-- GEN:CENSUS:END -->

## 4 本轮结论(实测)

```text
1 三档分布:见 §1。none 里仍被生产引用的那一批(见 §2)是真欠账:
  有**生产调用者**、却零直调判据 —— 一旦它的行为改坏,没有任何测试会红。
2 与上一轮(第十轮,scratch 里的矩阵)对照:
   上一轮 2290 导出 = 真行为 1222 / 只有符号 10 / 完全没有 979
   本轮   2307 导出 = 见 §1(判据更严:B2 要求"同用例体内有断言",上一轮只要"名字出现在测试代码里")
   ⇒ **口径变了,数不可直接相减**;这也是本轮把口径写进代码的原因。
   上一轮那 10 条 symbol-only 里,`assertFieldTableParity` / `assertSchemaReady` / `MAX_LEVEL` / `assertRoofId`
   已翻成 behavior(WS-07 / WS-FND-144 的真调用);其余仍在清单里。
3 symbol-only 只剩十几条(见 §2 表头几行)—— 这一档本来就是"最容易假绿"的形态:
   `ok(src.includes('foo'))` 看起来在测 foo,实则只证明**源码里出现过这个名字**。
```

## 5 接线改法(`scripts/verify.ts`,本任务**没有**改它)

两行改动,**一行 import + 一行调用**:

```text
① import 区(紧跟第 33 行 `import { runSelfcheck } from './invariants.ts';` 之后):
   import { runCheck as runCoverageMatrixCheck } from './coverage-matrix.ts';

② main 里紧跟 `if (!frozenOnly && !only) checkCountAudit();`(写这份改法时在 verify.ts:8038)之后:
   if (!frozenOnly && !only) {
     const cm = runCoverageMatrixCheck({ root: ROOT, ledgerPath: join(ROOT, 'docs', 'COVERAGE-MATRIX.md') });
     if (!cm.ok) fail(`导出覆盖矩阵台账与实测不一致:${cm.problems.slice(0, 3).join('; ')}`);
     else pass(`导出覆盖矩阵台账与实测一致(导出 ${cm.report.totals.exports}:`
       + `behavior ${cm.report.totals.behavior} / symbol-only ${cm.report.totals.symbolOnly}`
       + ` / none ${cm.report.totals.none})`);
   }
```

```text
为什么用**进程内调用**而不是 spawnSync:本工具是纯读函数,进程内调用会把它算进 pass/fail
计数与退出码;子进程形态在"脚本被删"时会静默变成「没跑」(与 scripts/invariants.ts 同一理由)。
为什么位置与 checkCountAudit 对齐:两者性质相同(「文档里的自称」vs「代码算出的正解」),
且都是**只读文件 + 全量口径** ⇒ 局部口径(--only / --frozen)里比它必然假红。
```

## 6 已知边界(判据的边界写在这里,不假装无边界)

```text
1 B2 是**上界**:用例体内出现过名字 + 后面有断言 ≠ 断言的就是它的行为。
  例:`const c: Clock = ...; eq(c.now(), 1);` 里 Clock 只作类型标注 ⇒ 记 behavior。
  ⇒ 故台账把 kind 逐行标出:对 **type** 导出,behavior 的语义只是「在测试代码里被引用(类型位)」,
    而**类型没有可断言的运行时行为** —— 那一档不是"证明了行为"。
2 生产引用数**按名字**统计 ⇒ 跨模块同名会串台(本仓确有:Clock / ItemStack / 各 DIR_DX)。
  它是**上界**,不是引用图。
3 barrel 只解析**一层**(`export ... from` / `export *` 折回定义文件);
  匿名 `export default {...}` 不登记(没有名字可登记);
  `export const a = 1, b = 2` 只登记 a(单声明符口径)。
4 正则字面量靠「前一个有效字符」识别(不是 tokenizer):极端写法会把除法当正则起点。
  上一轮在同一处栽过**相反**方向 —— 把正则里的引号当字符串起始,报了 400 条假阳性。
5 「只在字符串里、但那行不是取文本的实参」⇒ 记 `none`,**不**记 symbol-only:
  它不构成"用文本核对该符号"的证据(否则 `eq(msg, 'foo')` 这种巧合会污染这一档)。
```