# CR 草案:`harness.test()` 不等待 async 回调(G45)

> **2027-01-01 已登记 CR-35**　按[异步汇总](END-EXECUTION.md#end-13)执行。下文保留提案当时的调用点与试验数字。现行 WS-06 已自行串行等待，只改 196 的收尾。当前 460 是按现行接口编写的 13 项判据，尚未运行。

> 本文件是 `docs/CHANGE_REQUESTS.md` 的待登记提案,编号 `CR-HARNESS-1` 由 Lead 登记时补正式编号。
> 本车道(harnesscr)不改 `shared/**`:补丁只在 `/tmp` 下的 detached 副本里实现并实测,补丁文件在车道树之外
> (`/root/review/.tools/harnesscr_harness.patch`),全文见下文「建议改法」。
> 证据标注:`[读码]` 读源码得到、`[我跑了]` 本车道实测、`[推断]` 由读码推出未直接验证。
> 全部原始读数在 `/root/review/.tools/harnesscr_findings.md`。

## [CR-HARNESS-1] 2026-12-04 harnesscr

### 文件与符号

- `shared/testing/harness.ts`
  - `test(name, fn)`:回调类型 `() => void` 放宽为 `() => void | Promise<void>`;回调返回 thenable 时登记并追踪。
  - `report(moduleName)`:函数体一字不改,只补注释。
  - 新增导出 `reportAsync(moduleName): Promise<number>`。
- 同提交要改的两个套件(非冻结层,但属 WS 领地):`tests/WS-06.test.ts`(L11 import、L1492 收尾)、
  `tests/WS-FND-196-npc-ai-fallback.test.ts`(L7 import、L103 收尾),各 2 行。
- 判据套件:`tests/WS-FND-460-harness-async.test.ts`(新增,对 harness 实现参数化,见下)。

### 原因

`test()` 同步调用 `fn()` 并丢弃返回值 [读码 `shared/testing/harness.ts:18-25`]。回调是 async 时:
Promise 里的失败不进 `results`,`report()` 先打「N/N 通过」、返回 0,
之后才以未捕获 rejection 把进程带成非 0 退出 —— 汇总行与退出码互相矛盾,而 `scripts/verify.ts`
只信「N/M 通过」那一行(`verify.ts:8013`、`8125`)。

探针复现 [我跑了,探针 `/root/review/.tools/harnesscr_out/probes/probe.mts`(原在 `/tmp`,收尾已拷出)复制自主协调者的 `harness_async_probe.mts` 并扩展,运行器为 `.tools` 下的 tsx]:

基线 harness,同步回调失败(行为正常):

```
  ✗ [PROBE-harness-async] P2 同步回调里断言必败 — 这条同步断言故意失败
[PROBE-harness-async] 1/2 通过
report 返回值 = 1
退出码=1
```

基线 harness,async 回调失败(G45):

```
[PROBE-harness-async] 2/2 通过
report 返回值 = 0
/tmp/base_all/shared/testing/harness.ts:28
  if (!cond) throw new Error(msg);
                   ^

Error: 这条 async 断言故意失败
    at ok (/tmp/base_all/shared/testing/harness.ts:28:20)
    at <anonymous> (/tmp/harnesscr_probe/probe.mts:17:67)
退出码=1
```

延迟 20ms 后 reject 的形态同样先 `2/2 通过`、返回 0,之后才抛未捕获异常。

**当前全仓没有藏着被吞的真失败**:把 WS-06 与 WS-FND-196 的收尾改成 `await reportAsync(...)` 后分别是
64/64、7/7,退出码 0 [我跑了,见「影响面」]。所以这是**防未来**的缺口,不是现存红灯。

### 影响面

**1 会把 async 回调交给 `test()` 的套件(找全,13 处 / 2 个文件)**

搜索口径(全部是我跑的):`grep` 同行 `test(...async`;`grep -A3` 找多行写法;`test(…, async function`;
别名与重导入(`test as x`、`const t = test`、`harness.test(`、`await import` 解构);
再用 TypeScript 5.9.3 编译器 API 做 AST 扫描(`/root/review/.tools/harnesscr_scan_async.mjs`:616 个 ts/mts/js 文件,
330 个提到 testing/harness,`test()` 调用点合计 4417),识别具名/别名/命名空间/默认/动态 import 导入,
回调分 async 箭头、async function 表达式、标识符指向 async 函数、返回 await/then 链/async 调用,
再用 `--typed` 完整类型检查器判回调返回类型是否带 `then`。语法口径与类型口径一致:

| 文件 | 处数 | 行号 |
|---|---|---|
| `tests/WS-06.test.ts` | 9 | L186 B3、L203 B4、L213 B5、L234 B6、L698 F6、L912 H4、L927 I1、L945 I2、L955 I3 |
| `tests/WS-FND-196-npc-ai-fallback.test.ts` | 4 | L35 FND193-2、L48 FND193-3、L54 FND193-4、L69 FND193-5 |

别名 0、命名空间/默认导入 0。另有 13 个文件提到 harness 却没绑定 `test`
(WS-FND-13 / 134 / 14 / 15-e2e / 161 / 162 / 21-action-e2e / 248 / 252 / 253 / 63 / 65 / 86),
抽查 6 个都自带 `atest(name, fn: () => Promise<void>)`,`await` 后直接 `results.push`,不经过 `harness.test()`。
`WS-13` 用动态 import 取 harness,没有 async 回调进 `test()`。仓里另有 15 个套件的注释写明「`harness.test()` 不 await / 只接同步」
(口径:`grep -lE "harness\.test\(\)"` 命中且同文件含「不 await / 不等待 / 只接同步」[我跑了]:WS-FND-113 / 134 / 14 / 141 / 161 / 162 / 167 / 169 / 173 / 252 / 63 / 86 / 330 / 331 / 332),
说明这个坑已被多次绕开,只有上表两个套件没绕开。这 15 个是注释口径,不等于「已核对过回调」:回调是否真同步以上面的 AST 口径(命中 2 个文件 13 处)为准。

**2 `report(` 调用点(决定两种签名方案的代价)**

AST 口径(`/root/review/.tools/harnesscr_scan_report.mjs`)[我跑了]:引入 `report` 的文件 318 个,真调用点 318 处,
**每个文件恰好 1 次**;裸语句 313、`await` 0、使用返回值 5,全部在 `tests/`,`scripts/` 无真调用
(`scripts/` 下 6 处文本命中全是注释、模板字符串或变异锚点,如 `gate-selfcheck.ts:519` 对 `report('WS-01');` 的逐字变异)。
使用返回值的 5 处:

- `tests/WS-FND-06.test.ts:1090` `const failed = report('WS-FND-06')`
- `tests/WS-FND-109-worldsim-invariants.test.ts:353` `process.exit(report('WS-FND-109') === 0 ? 0 : 1)`
- `tests/WS-FND-212-npc-breed.test.ts:824` `const failed = report('WS-FND-212')` 后 `process.exit(failed > 0 ? 1 : 0)`
- `tests/WS-FND-213-npc-retire-archive.test.ts:819` 同上
- `tests/WS-FND-306-mob-aoi-sleep.test.ts:395` `process.exitCode = report('WS-FND-306') > 0 ? 1 : 0`

**3 全仓对账:补丁让哪些套件的结果变化**

口径 [我跑了]:`tests/*.test.ts` 共 325 个,去掉只许单跑的 WS-13 与新增的 460,清单 324 个;13 批、每批 ≤ 25、
并行 2、每批每侧单独取 `/tmp/heavy.lock`;基线树 `/tmp/base_all`(8a5bd16),补丁树(detached worktree,收尾已删;其 harness.ts 存档于 `/root/review/.tools/harnesscr_out/trees/harness_planB_patched.ts`)
(8a5bd16 + 补丁);每批输出落盘,两侧套件名集合一致(324 对 324),逐行 diff。**只有 3 行不同**:

| 套件 | 基线 | 补丁 + 旧 `report()` | 判定 |
|---|---|---|---|
| WS-06 | 64/64,exit 0 | 55/64,exit 1,9 条 ✗ | 设计内变红,原因是「未落定」,不是真失败(见下) |
| WS-FND-196 | 7/7,exit 0 | 3/7,exit 1,4 条 ✗ | 同上 |
| WS-FND-169 | 10/11,exit 1 | 11/11,exit 0 | 负载抖动,不是补丁差异(见下) |

- **WS-06 与 WS-FND-196 为什么变红、是不是误报**:补丁下这 13 条 ✗ 全部是同一句
  「异步用例尚未落定:此套件含 async 用例,请改用 `await reportAsync(...)` 汇总」,与第 1 项 AST 找出的 13 处逐个对得上。
  为区分真失败,在独立 detail 树(detached worktree,8a5bd16 + `git apply` 补丁,收尾已删;输出存档于 `/root/review/.tools/harnesscr_out/detail/`)里各跑「原文件」与「`*.rasync` 变体」
  (只改两行:import 加 `reportAsync`、`report(...)` 改 `await reportAsync(...)`)[我跑了]:

  | 套件 | 补丁 + 旧 `report()` | 补丁 + `await reportAsync()` |
  |---|---|---|
  | WS-06 | 55/64,exit 1 | 64/64,exit 0 |
  | WS-FND-196 | 3/7,exit 1 | 7/7,exit 0 |

  结论:13 条 async 断言本身都是真的,补丁让它们变红的原因 100% 是「旧 `report()` 不等 Promise」,
  不是补丁引入的误报,也不是现存被吞的失败。**这是设计**:旧 `report()` 在有未落定 async 用例时必须明确失败,
  否则「恰好没来得及失败」的 async 用例会继续冒充通过。
- **WS-FND-169 的差异**:169 没有 async 回调进 `test()`(AST 命中 0),含墙钟断言(`meanMs ∈ [25,400]`、`maxMs ≤ 2000`、观测窗口覆盖比),
  批 03 基线侧 10/11、补丁侧 11/11,该批期间 load1 冲到 113(别人的 chrome-headless)。
  在两侧交替各复跑 2 次:base#1、patched#1、base#2、patched#2 全部 11/11 exit 0 [我跑了],
  所以那次 10/11 是负载抖动,**不算补丁造成的变化**。
- **基线本来就红的套件(不算补丁造成,两侧一致)**:WS-FND-07(7/8)、09(13/14)、58(8/9)、65(NOSUMMARY)、90(5/7)、
  103(8/13)、110(8/9)、112(7/14)、117(4/6)、133(0/13)、139(6/10)、175(8/9),即主协调者已知清单。
  批内另见 WS-04 两侧同为 56/57、WS-FND-169 基线侧 10/11:二者不在已知清单里;WS-FND-169 的复跑见上一条,
  WS-04 与 WS-13 的单跑复核见紧随本节的「WS-04 与 WS-13 单独复核」,变异结论见其后的「变异结论」。
- tsc [我跑了,口径同 `lane_close.sh`]:补丁树 257 条、与基线 `/tmp/tsc_after_236_norm.txt` diff 0 行。
  回调类型放宽为 `void | Promise<void>` 不改变 tsc 错误数。

### WS-04 与 WS-13 单独复核

- **WS-04**(不在已知基线红清单里):批 00 里两侧都是 `56/57 exit=1 red=1`(该批开跑时 load1 约 30),不是两侧差异。
  单跑复核:基线树、补丁树各 2 次,交替执行(base#1、patched#1、base#2、patched#2),**四遍全部 `[WS-04] 57/57 通过`、退出码 0** [我跑了]。
  结论:批内那 1 条红是负载抖动,与补丁无关。WS-04 没有 async 回调进 `test()`(grep 命中 0)。
  **没验到**:批内那次红的 ✗ 行原文我没有留下,具体是哪条断言没追到。
- **WS-13**(并行时偶发 19/20,所以不入 13 批清单,只许单跑):基线树 `[WS-13] 20/20 通过` 退出码 0;补丁树 `[WS-13] 20/20 通过` 退出码 0
  [我跑了,两侧输出各 19 行,前 18 行是服务端 `[ws:conn]` / `[ws:close]` 日志,汇总行在末尾]。
  WS-13 用动态 import 取 harness,但没有 async 回调进 `test()`(AST 口径命中 0),补丁对它无语义影响。
- 至此 `tests/*.test.ts` 共 325 个:324 个走 13 批对账,WS-13 单跑,全部覆盖;460 另跑(见下节)。

### 变异结论

对象是补丁副本里 `harness.ts` 的独立工作拷贝(变异运行目录,收尾已删):460 自己用基线 harness 跑,
`HARNESS_PATH` 指向被变异的拷贝,变异不会污染判据自身 [我跑了,脚本 `/root/review/.tools/harnesscr_mutate.py`,结果 `/root/review/.tools/harnesscr_mutants.txt`]。

- 终版套件 13 条判据;M00 无变异对照 13/13 全绿。
- 24 个变异(不等待 promise、等待但吞错、report 不看 promise 结果、同步用例顺序被打乱、汇总行格式改、返回值写死 0、
  reject 不计失败、`✗` 行改走 stdout、分隔符改、thenable 判定失效 ……),每个锚点在目标文件里恰好命中 1 次,
  **被抓 24、存活 0、锚点未命中 0**,每个变异还原后文件字节与注入前 sha256 一致 [我跑了]。
- **过程中的一次存活**:12 条版套件下 M06(resolve 后不清「未落定」msg,通过的 async 条目残留 msg)存活。
  原因:`report()` 只打失败行的 msg,汇总看不见残留。补 `async-shape` 场景与 FND460-12(探针额外打印 `results` 条目的键形状)后,
  终版重跑 M06 被抓(仅 FND460-12 红)。旧变异进程用的是 12 条版副本,已由我杀掉,以 13 条终版整体重跑的结果为准。
- **只被 1 条判据抓住的变异(冗余度最低)**:M03(仅 FND460-8)、M06(仅 FND460-12)、M15(仅 FND460-9);M13 由 FND460-1 与 FND460-7 两条抓住。
- 460 的三处读数 [我跑了]:基线 harness 缺省 5/13(8 条 ✗:FND460-4/5/7/8/9/10/11/12,另 FND460-6 在通过侧),
  补丁副本 13/13,方案 A 副本(`report` 改 async)13/13。

### 建议改法

**推荐:方案 B —— `test` 接 `() => void | Promise<void>`、新增 `reportAsync`、旧 `report` 保持同步且在有未落定 async 用例时明确失败。**

补丁全文(`/root/review/.tools/harnesscr_harness.patch`,68 行,0 个 `\r`,`git apply --check` 在车道树通过):

```diff
diff --git a/shared/testing/harness.ts b/shared/testing/harness.ts
index de99757..f5c2c21 100644
--- a/shared/testing/harness.ts
+++ b/shared/testing/harness.ts
@@ -15,9 +15,35 @@ export interface TestResult {
 
 export const results: TestResult[] = [];
 
-export function test(name: string, fn: () => void): void {
+/**
+ * 尚未落定的异步用例。`test()` 返回 void、调用方是同步脚本,没法在这里等;
+ * 所以由 `reportAsync()` 统一等,旧 `report()` 不等。
+ * 异步用例在调用时就按声明顺序占一个 `results` 槽位,初始为「未落定」失败:
+ * 旧 `report()` 在它落定前被调用 ⇒ 汇总明确判失败(而不是先打全绿、之后才以未捕获异常退出)。
+ */
+const inFlight = new Set<Promise<void>>();
+const UNSETTLED_MSG = '异步用例尚未落定:此套件含 async 用例,请改用 `await reportAsync(...)` 汇总';
+
+export function test(name: string, fn: () => void | Promise<void>): void {
   try {
-    fn();
+    const ret = fn();
+    if (ret !== undefined && ret !== null && typeof (ret as { then?: unknown }).then === 'function') {
+      const slot: TestResult = { name, ok: false, msg: UNSETTLED_MSG };
+      results.push(slot);
+      const tracked: Promise<void> = Promise.resolve(ret).then(
+        () => {
+          slot.ok = true;
+          delete slot.msg;
+          inFlight.delete(tracked);
+        },
+        (err) => {
+          slot.msg = err instanceof Error ? err.message : String(err);
+          inFlight.delete(tracked);
+        },
+      );
+      inFlight.add(tracked);
+      return;
+    }
     results.push({ name, ok: true });
   } catch (err) {
     results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
@@ -188,7 +214,11 @@ export function mulberry32(seed: number): () => number {
   };
 }
 
-/** 打印本模块结果并返回失败数(调用方据此设置 process.exitCode)。 */
+/**
+ * 打印本模块结果并返回失败数(调用方据此设置 process.exitCode)。
+ * 同步,不等任何 Promise:套件里若有 async 用例,必须改用 `await reportAsync(...)`;
+ * 否则尚未落定的异步用例会以「未落定」失败进入汇总(见 `UNSETTLED_MSG`),而不是被静默记成通过。
+ */
 export function report(moduleName: string): number {
   const failed = results.filter((r) => !r.ok);
   for (const r of failed) console.error(`  ✗ [${moduleName}] ${r.name} — ${r.msg ?? ''}`);
@@ -196,3 +226,12 @@ export function report(moduleName: string): number {
   if (failed.length > 0) process.exitCode = 1;
   return failed.length;
 }
+
+/**
+ * 等全部异步用例落定后再汇总,输出格式、返回值、退出码与 `report()` 完全一致。
+ * 循环等待是因为用例落定后回调里仍可能继续调用 `test()` 登记新的异步用例。
+ */
+export async function reportAsync(moduleName: string): Promise<number> {
+  while (inFlight.size > 0) await Promise.all([...inFlight]);
+  return report(moduleName);
+}
```

设计要点:

- 同步回调走原路径,`results` 的写入时机、汇总行、✗ 行、返回值、退出码、输出顺序逐字节不变(见判据 FND460-1/2/3 与全仓 324 套件逐行对账)。
- async 用例在调用当下按声明顺序占一个 `results` 槽位(初始失败),落定后回填,所以 `results` 与 ✗ 行的顺序始终是声明顺序(FND460-7)。
- 永不落定的 Promise:槽位始终是失败,进程以非 0 退出(FND460-11),不会被记成通过。
- `reportAsync` 用 `while` 而不是一次 `Promise.all`:用例落定后回调里仍可能登记新 async 子用例(FND460-8)。

**两种签名方案对比 [我跑了,5 种真实调用点形态 × {全绿, 一条同步必败} × {基线, 方案 B, 方案 A},落盘 `/root/review/.tools/harnesscr_out/planA_forms.txt`;tsc 见上]**

| | 方案 A:`report` 改 async | 方案 B:新增 `reportAsync`,`report` 同步不变 |
|---|---|---|
| 313 处裸语句 `report(n);` | 全部要补 `await`;漏补不报类型错误,也不报运行错误 | 0 处要改 |
| 5 处取返回值的套件 | 拿到 `Promise<number>`:按 WS-FND-212 / 213 / 306 的写法 **红套件退出 0**(静默假绿,正是 G45 要消灭的那类),按 WS-FND-109 的写法 **绿套件退出 1**,WS-FND-06 的 `failed` 变 Promise(运行期读数来自复刻这 5 种写法的形态探针,没有把这 5 个真实套件放到方案 A 树上跑;tsc 的 4 条错误则是方案 A 树上这 4 个真实文件的报错) | 与基线逐项一致 |
| tsc | 261 条(+4:WS-FND-109 TS2367,212 / 213 / 306 TS2365) | 257 条,diff 0 |
| 要改的套件 | 318(+ `scripts/gate-selfcheck.ts:519` 对 `report('WS-01');` 的逐字锚点) | WS-06 与 WS-FND-196 各 2 行 |
| 460 判据 | 13/13(探针用 `reportAsync ?? report` 并 await) | 13/13 |

机理 [读码 + 实测]:没有 `await` 的 async 函数同步跑完函数体,所以汇总行和内部 `process.exitCode = 1` 照常发生;
随后调用方拿到 Promise,`Promise > 0`、`Promise === 0` 都为 false,显式 `process.exit(0)` / `process.exitCode = 0` 把内部设的 1 覆盖掉。
460 对两种签名都成立,所以选哪个方案不影响判据的验收力,代价全在调用点。

**推荐方案 B 的理由**:(1) 318 个套件 0 处要改,同步行为逐字节不变;(2) 方案 A 在 4 个现有套件上造出方向相反的错误退出码,
其中「红套件退出 0」恰是 G45 要消灭的静默假绿,且 313 处漏 `await` 无任何静态手段兜底;(3) 方案 B 的旧 `report()` 对
「含 async 用例却用了旧收尾」会明确失败,漏改不会静默。

**备选(不改 harness)**:把 WS-06 / WS-FND-196 的 13 个 async 回调改成「顶层 await 先收集结果、再同步断言」。
这是仓里已有 43 个套件的写法(见 WS-FND-169 的注释),成本最低,但 G45 缺口仍在,下一个写 async 回调的套件还会踩。

### 风险与回滚

- **谁会变红**:全仓 324 个套件里只有 WS-06 与 WS-FND-196 因补丁变红(原因 = 「未落定」,改两行即转绿),其余 322 个逐行一致
  (WS-FND-169 为负载抖动,已复跑)。
- **判据套件的合入顺序**:`scripts/verify.ts:8150-8154` 的 `runTests()` 用 `walk(join(ROOT,'tests'), ['.test.ts']).sort()` 自动枚举全部套件,
  没有跳过名单、没有环境变量开关(`HARNESS_PATH` 在 `verify.ts` 里 0 命中)[读码],所以 460 一旦进 `tests/`,`verify --all` 会自动收录。
  它在基线 harness 上是 5/13(行为红,证明有牙),因此「不进清单」做不到,只能靠合入顺序:
  - 选项 (a):460、harness 补丁、WS-06 / WS-FND-196 的各 2 行**同一提交**合入。460 缺省 `HARNESS_PATH` 指向仓内 harness,于是合入后缺省即全绿。
  - 选项 (b):先合 harness 补丁与两处 2 行改动,再另一提交加 460。
  无论哪种,460 在基线 harness 上的红只存在于 CR 裁决前的车道树里。
- **分步合入**:先登记 CR → 改 harness、同时把 WS-06 / WS-FND-196 改成 `await reportAsync(...)` → 启用 460。
  不要单独合 harness 补丁而不改那两个套件,否则主回归立刻多两个红套件。
- **回滚**:补丁只加不删(`report` 函数体一字未改),回滚 = `git revert` 该提交;WS-06 / 196 回退到旧 `report()` 时,
  因 harness 也回退,行为与今天一致。
- **门禁耦合**:`verify.ts` 要求套件 stdout 里「N/M 通过」恰好出现一处;`reportAsync` 内部只调一次 `report`,不会多打。
  `scripts/gate-selfcheck.ts:519` 只对 `WS-01` 的 `report('WS-01');` 做逐字变异,方案 B 不动 WS-01,不受影响。
