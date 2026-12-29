# Orchard Valley: native M/N first paid mill work

**Status: approved within the exact same-visit M/N scope and merged in [#786](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/786).** Optional trusted installation only; nothing enabled or run, no new normal player entry. The approved #775 J work signs and reversibly reserves a proven original five-unit batch without deducting it. The merged code adds a separately approved server-only operation. Do not infer permission from #775, the old diagnostic brake report, a #509 label, or an ordinary V1 CRAFT approval.

## Approved one-visit scope

- The same current holder stands on the native dry M (west) or N (east) mill work foot. Original Lao Jiang must have arrived for that side, in the actual frame and sight check, with its original #509 and #516 in place. The player's actual body circle, dry and clear foot, mount and current visitor are rechecked. Direct ordinary CRAFT cannot run this work.
- An active original J signature locks two named #123 units for this side from the proven five, with a separately named grain kept for seed. This side takes those exact units from the same full canonical hot and cold bag. Either side may go first; the second requires the exact original other-side receipt and its unchanged cold after-bag, not a count match. New items or uncertain inventory between sides stop the later stroke safely rather than substituting grains.
- This load charges the actual private hopper. The original closed-lift race moves water again in the current frame at head 1 and verifies its conservative return. The shaft advances through 16 loaded sectors. Proposed full-turn work is 400 (west) and 448 (east) native water-work units; the rest of a full head pulse is dissipated. A brake measurement, old energy and any incomplete turn never pay. These values are candidate tuning, not a tested calibration or a claim of a continuous stream.
- A successful turn uses the registered frozen #163 exchange in an isolated draft, then commits real `-2 #123 / +1 #163` and the same native scale receipt in one SQLite transaction. The flour enters the same person's bag, not a public pile, K or any ferry storage. Each side settles once per original signature. The same request only reads its own exact settled result. Current wheel and bag publication happen once after true cold readback.
- An unchanged cold bag with no receipt means no transfer. An attempted request number stays terminal within this installation, even if no row was committed; an explicitly new request may seek a fresh valid stroke. The bounded attempt register never evicts an old number to make it reusable. An uncertain asset result freezes writes and steps across the same three original rooms, keeps the original work in place and asks for readback, not another stroke. Only the same original live body may finish hot publication; a verified same-visit holder can read a known cold-only outcome without replaying it. Holder or body replacement that cannot prove the original live state remains closed. Existing ambiguous-water isolation is separate and unchanged.
- Cancel at J releases work not yet paid, and the retained seed; it never returns already ground material, deletes flour/scale receipts or revives the old canceled order. This is the original J cancellation row, not a newly added right or a refund. Changing visit never carries old milling rights. Planting the retained wheat after release remains through the old planting action; no new post-production seed lineage, replenishment or multi-batch proof is promised.

## Boundaries

### 实磨与交托的同号重试

[两侧实磨](../server/src/net/r2_orchard_native_mill_product.ts)与 [K 本地交托](../server/src/net/r2_orchard_native_k_custody.ts)在事务中先查原请求，再按需读背包。私档校验上下文和库存读数各用各的变量。旧实现把两者都叫 `cold`，在库存初始化之前读旧单会抛错，外层捕获后只报不可用。

集中联验时在同一私档记录玩家、访次、J 分签号、磨侧、各动作原号、背包、转轴、交托行和回执来源。每个动作独立重送，不复用其他动作的号码。

| 场景 | 要核对的结果 |
| --- | --- |
| 同一侧普通实磨或 K 交托已发布，再送相同原号和相同 J | 读回各自的原回执。背包、轴、交托与留种均不变，不把旧回执充作本帧新付第二磨 |
| 原号换 J 或换磨侧 | 拒绝冲突，不能按新单再扣发 |
| [原生终存](../server/src/net/r2_orchard_mill_inventory_scope.ts)后冷重开 | 原始行与恢复证据一致才读回，保留 `own-closed-cut` 来源。无证据不补账 |
| 结果待核或仍持有未发布事务 | 走[原单恢复](#confirmed-stroke-after-disconnection)，不要以客户端重发代替核账 |

[本地手机装配](../server/src/net/r2_original_orchard_private_composer.ts)仍使用专档的原接口，[页面读取](../server/src/net/r2_original_orchard_private_service.ts)需要当前档案与本人账户。这里不授予运输或普通入场权限。

### 河原本人撤单与重签

以下为 [#845 的独立新私档](R2-STEPS-STORY.md#r2-que-04)。[个人章登记表](../server/src/quests/r2_orchard_first_chapter.ts)在装配时新建 `r2_orchard_own_first_chapter_v2`。每个访次仍是四段，第三段允许追加修订。本段仍是原四段规则，下节明选新私档亦沿用。旧档不迁移，普通首磨与旧独立 K 不读取这张表。以下是待联验的操作顺序。

1. 在 G 签到，到 H/F 看水、同日查两台制动并登记勘验。按[田间循环](R2-ORCHARD-CROP-CYCLE.md)取得可查来历的五粒麦。若在 G 签到前已分签，先到 J 撤销未磨的旧单，再签新单。
2. 在 J 等禾子到岗。经 `firstWheat.crops.grainReservation.reserve(s,"jA")` 分签，用 `internal.orchardPersonalChapter.registerOwnLoads(s,"fileA")` 登记第三段。另在缺少第三段时尝试实磨，核对没有启动水轮、扣料或出粉。
3. 要撤销未动工的一单，在原 J 使用 `cancel(s,"jA","cancelA")`，再 `reserve(s,"jB")`。此时 A 已撤，B 未登记，`thisVisit` 仍列出第三段，但两单均不能磨。用新请求 `registerOwnLoads(s,"fileB")` 明确改签。必须是本人同访，A 的撤销帧不早于登记、不晚于 B 签发，A 的两秤均无实付。首拾请求、原袋摘要、五个单位及次序逐项相同。旧请求只读本人当前进度，不能把 B 改回 A。
4. 在西磨以 `firstMill.grind(s,"jB","mill1","west")` 交第一份。去另一台在后续帧以 `workAndFileOwnOrchardSecondMill(s,{wheel:"east",millRequest:"mill2",chapterRequest:"file4"})` 交第二份。两侧可以对调。核实 5 → 3 → 1 粒麦和两份粉，只出现四段本人记录。
5. 另做反例。换访、同数换粮、已实磨一侧、同号跨段都不能改签。实磨一侧后撤单只释放未用材料，无法继续本访的另一侧，不能退款或拼接两张签单。已出粉但章结果不明时，分别查秤和章，核对原双秤后可用 `witnessOwnMills` 补登记，不再扣粮。断线时按下节处理。

检查[原宿主装配](../server/src/net/r2_lowlands_runtime.ts)的 `currentJ` 时区分新扣料与历史凭据。每次新支付都要在真实事务中核对当前第三段和整张有效分签。恢复旧单沿用原回执，不以未登记的新签替代。

### 河原本人同档 K 本地交托与干封

[#1051](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1051) 已合，仅新增明选 `orchard-valley-personal-local-k@1` 私档源码。在全新独占原生文件中沿用原三房、原四段和本人原动作；旧 #845、旧 #807/#844 与普通首磨仍分开，不接旧档、普通入口或网络调用。本人同访最新第三段必须对应仍有效的 J，且个人第四段与两张真实实付 M/N 秤单逐项吻合。原 K 是复核这两张原票，不是新称重设施。

本人在原 K 干脚 (34,10)，实际原渡工到岗且现在包仍吻合第二磨真后包时，服务器内部 `internal.orchardPersonalLocalK.handoff(s,jRequest,kRequest)` 才移交本批两份 #163 至原本地托管，保原一粒 #123 和其余物资；不据此宣称后续新种源。原 K 托管确认后另在真实后续帧、同访在原脚与渡工处调用 `sealAtK(s,kRequest,sealRequest)`，只追加原干封行，不动包或货。原收条、干封的 `readOwnCustody`／`readOwnDrySeal` 和不明结果的 `reconcileCustody`／`reconcileDrySeal` 沿用原核账，不重付、不盖第二次、不推出运输或第五段。未交或未封可按原已知安全结档离场；真实不明保原停写。独立 World、Economy、Quest 静审通过，未安装、未启用或运行，待整链联验。

[#1063](https://github.com/kingzzoov-ctrl/2_5d_storybook_sandbox/pull/1063) 已合，仅该明选同档 `retire` 增补原生暂态保护：原有交托等未决、物化／转房／结档中、结果未知、任一原房仍有实际成员或世界登记玩家、本人原投影／刚体／生命状态尚未确认无存时，保留原运行时，不把空的已发布身体索引当成安全退役。原已知空房及原 `closeVacant` 保存关停步骤不改，其他版本不改。World、Quest 独立静审通过；未运行或联验。

### Confirmed stroke after disconnection

If SQLite has committed but the original shaft has not yet been published, the retired connection still identifies the staged load. Only the verified current holder of that same visit or the permanent-revocation cleanup path can finish it. The [product owner](../server/src/net/r2_orchard_native_mill_product.ts) checks the pinned receipt, cold bag and unchanged original live plan before authorizing that one synchronous shaft publication. The [shaft](../server/src/net/r2_orchard_mills.ts) still checks the actual original operator. A changed body or bag keeps the three-room writer paused.

For deferred acceptance, interrupt after commit before publication, then separately after shaft publication before bag publication. Exercise both same-visit rebind and permanent revocation. Require one loaded turn, one debit and one flour credit across repeated reconciliation. Reject another visit or request. Check a true rollback separately for untouched stock and no published work.

The original #786 trusted installation flag and its owning authority both must select `orchard-native-first-mill@1` together with the existing original private field, mills, shifts and approved J flag. That original flag alone adds no default caller, public protocol, network route, additional inventory action, fixed chapter, K loading, travel or other access changes. No release, tests, build, gameplay, art or deployment. Actual writer ordering, rollback/readback and all 14 exact source postimages received independent static review; no live acceptance claimed.
