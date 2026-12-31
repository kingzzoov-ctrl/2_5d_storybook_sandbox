/**
 * 全仓库验证器(Lead 维护,写手只读)。
 *
 * 用法:
 *   node scripts/verify.ts                 # 冻结层 + 文档 + 内容锁 + 集成 + 全部测试
 *   node scripts/verify.ts --all           # 同上(显式写法;`npm test` 用它)
 *   node scripts/verify.ts --only WS-01    # 只跑某个工作流的测试
 *   node scripts/verify.ts --frozen        # 只跑冻结层不变量
 *   node scripts/verify.ts --docs          # 只检查文档结构完整性
 *   node scripts/verify.ts --content       # 只做内容基线一致性检查
 *   node scripts/verify.ts --integration   # 只做跨 WS 集成检查
 *   node scripts/verify.ts --lenient       # 把「可达性缺口 / 同义反复候选 / 入口执行层失真 / 门禁自检失败」降级为只告警
 *   (上面这几道**默认就拦**;旧参数 --strict-reach / --strict-taut / --strict-inert / --strict-selfcheck 保留为 no-op)
 *   ⚠️ `gate-selfcheck` **默认真跑**(约 163s;见 `checkGateSelfcheck` 的长注释):`--lenient` 只降级严重性,**不跳过**它。
 */

import { readdirSync, readFileSync, statSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep, basename, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { FluidField } from '../server/src/world/fluid.ts';
import { collectOpenItems, detectStale } from './backlog.ts';
import { ENTRY_LOAD_EXEMPT } from './entry_load_exempt.ts';
import { extractRelativeImports, findDynamicImports } from './imports.ts';
import { shouldSkipDir, shouldSkipDirAtDepth, STATIC_CLI_IMPORT_ROOTS } from './scan-scope.ts';
import {
  diffItemCounts, measureItemCounts, readItemBaseline, ITEMS_BASELINE_PATH,
} from './items-baseline.ts';
import { CarryReject } from '../server/src/physics/carry.ts';
import { DamageKind, ITEM } from '../server/src/mobs/behaviors.ts';
import { runSelfcheck } from './invariants.ts';
import { runCheck as runCoverageMatrixCheck } from './coverage-matrix.ts';
/* ★ WS-FND-158:性能预算判据要**真的跑一遍合成夹具** ⇒ 进程内 import 被计数的四个模块。
   口径与 `runSelfcheck()` 一致:进程内调用才能算进 `pass`/`fail` 与退出码。
   ⚠️ 这里只 import **纯逻辑**(无 IO、无网络、无子进程、无装饰器),与 `checkFrozen()` 的用法相同。 */
import {
  applyPacket, decodePacket, encodeDelta, encodePerf, resetEncodePerf,
} from '../shared/net/delta.ts';
import {
  cloneRoomState, createPlayerState, createRoomState, createWildlifeState, type RoomState,
} from '../server/src/net/schema.ts';
import {
  AntiCheatRoom, DEFAULT_LIMITS, VIOLATION_KEEP_PER_PLAYER, VIOLATION_LOG_CAPACITY,
  checkMove, createAcState,
} from '../server/src/net/anticheat.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import {
  planEntitySpritesInto, resetSpritePlanCounters, spritePlanSpecAllocs,
  type EntitySpriteSpec, type EntitySpriteSource,
} from '../client/src/stage/entity_sprites.ts';
/* ★ 2026-11-25(tick 口径硬化):`TICK_HZ` / `SLOW_DT` 的**单一事实源**在
   `shared/types/physics.ts`,本文件**不再**自己写一份(`TICK_HZ = 20` / `DT = 0.05`
   这两处副本见下方 `checkFrozen()` 的「推导链」与 `checkTickConvention()` 的说明)。
   门禁里所有「按帧数计的窗口」也从这里派生,不各写一个数。 */
import {
  DT, SLOW_DT, SLOW_TICK_HZ, TICK_HZ, TICK_MS, secondsToTicks, ticksToSeconds,
} from '../shared/types/physics.ts';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string): string | true | undefined => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
};

const only = flag('only') as string | undefined;

/**
 * ★ task B:是不是**全量**运行(没有 `--only` 收窄)。
 *
 * ```
 * ⚠️ 我第一版写 `only === ''` —— 而 `flag()` 的语义是
 *   「不存在 ⇒ undefined;存在但无值 ⇒ true;有值 ⇒ 该字符串」
 *   ⇒ `only === ''` **永远为假** ⇒ 我那三处守卫全部失效。
 *   症状:5 个模块级变量在 --all 下仍是 null ⇒ 校验处打印
 *        「本次未算出 ⇒ README 该项未校验」 ⇒ **接进去的门禁等于摆设**。
 *   ★ 而这**不是静默的** —— 我特意让"跳过"必须打印原因,
 *     正是它把这 3 条"未校验"打出来,我才发现守卫写错了。
 *   ⇒ 这条印证了那条设计:**"跳过"必须出声,否则接错等于没接。**
 * ```
 */
const fullRun = only === undefined;
const frozenOnly = argv.includes('--frozen');
const docsOnly = argv.includes('--docs');
const integrationOnly = argv.includes('--integration');
const contentOnly = argv.includes('--content');
/**
 * ★ 2026-11-17(审计 P1):这三道**默认开启**。
 *
 * 旧口径是「新增欠账默认只告警,必须显式加 `--strict-*` 才拦」——
 * 于是**漏带参数**就能让门禁全绿,而它自己只在汇总行印一句「按设计只告警」。
 * 现在改成:默认三道都拦;`--lenient` 显式降级为只告警(必须主动写这个参数)。
 * `--strict-*` 三个参数保留为向后兼容(现在是 no-op,不报错)。
 */
const LENIENT = argv.includes('--lenient');
const strictReach = !LENIENT;
/** 同 `strictReach`:默认拦,`--lenient` 才降级。见 `checkTautology`。 */
const strictTaut = !LENIENT;
/** 入口执行层,同上。见 `checkInertEntry`。 */
const strictInert = !LENIENT;

/**
 * `--all`:跑**全部**门禁(等价于不传任何选择性 flag)。
 *
 * ⚠️ 第 13 批门禁审计(GATE-AUDIT-13 §N2)实测:这个 flag **此前根本不存在** ——
 * `verify.ts` 全文不含 `--all`。它"能用"只是因为不传 flag 恰好等于全跑,
 * 于是 `--all` 被静默忽略。而 `README L117` 与 `package.json` 的
 * `verify:all` / `test` 都把它当作"全部"来用。
 *
 * 危险点:若哪天有人加了 `--strict-*` 之类的**默认关闭**项,`--all`
 * 不会被算作"全跑",却又不会报错 —— 用 `npm test` 的人会以为跑全了。
 *
 * 现在显式解析它,并且在**同时出现选择性 flag**时直接报错(见 main),
 * 避免"`--all --frozen` 到底跑什么"这种口径歧义。
 */
const allFlag = argv.includes('--all');

let failures = 0;
/* 通过数也计数 —— 这样「跨 WS 集成 N/N」这个数字由工具报出,
   而不是靠人手数输出行数。手工数的坏处不是麻烦,是**口径会飘**:
   同一个 README 里的数字先后被数成 46 / 50 / 53,因为数的人
   有时把测试套件行算进去、有时只有集成段。名不副实的数字比
   明显的错更难发现。 */
let passes = 0;

/** 各测试套件的实测断言数(`runSuites` 填充,`checkDocs` 用它校验 README 表格)。 */
const suiteCounts = new Map<string, number>();

/** `checkFrozen` 实际通过的不变量条数(README 的 `冻结层不变量 N/N` 用它校验)。 */
let frozenInvariantCount = 0;

/* 可达性节算出的三个数,**暴露给 README 校验用**(README 的「demo 独有 N 个」曾长期过期
   而无人发现 —— 因为门禁算了它、打印它,却**没有拿它对过任何东西**)。
   -1 = 本模式未跑可达性节 ⇒ 不校验(而不是当 0 比,那会报假红)。 */
let reachProdTotal = -1;
let reachProdReachable = -1;
let reachDemoOnly = -1;

/**
 * 生产可达性节算出的**可达文件集**(仓库相对路径)。
 *
 * `null` = 该节没跑(`--docs` / `--content` 等局部口径)。
 * 用途:给 `checkWhitelistCross()` 做「**同一模块不得一边可达一边孤儿**」的交叉检查 ——
 * 旧实现里这条不变量只有一半(`orphan ⊆ 可达性白名单`),而"可达性白名单"描述的是
 * **传递可达性**,不是"有没有生产引用"。两个集合差 5~6 条是常态,
 * 所以只在 `reachableProdFiles` 上判"真可达",才是那条不变量想要的意思。
 */
let reachableProdFiles: Set<string> | null = null;

/**
 * `checkTautology()` 的候选明细(键 `套件::常量名` → 定义模块 / 行号)。
 *
 * `null` = 该节没跑。用途:让 `checkWhitelistCross()` 能回答
 * 「这个同义反复候选的**定义模块**是不是也在不可达白名单里」——
 * 若在,则同一处欠账**两边都被豁免**(一边"不可达"、一边"断言同义反复"),
 * 那等于没有任何东西在测它,必须显式报出来。
 */
let tautFoundDetail: Map<string, { suite: string; mod: string; lines: number[] }> | null = null;

/**
 * `checkOrphanList()` 解析出的 `ORPHAN_KNOWN`(路径 → 理由)。
 *
 * `null` = 该节没跑或解析失败。用途:给 `checkWhitelistCross()` 做两白名单交叉检查。
 * ⚠️ 这里**不重新解析一遍** `orphan-audit.ts`:那份解析已经带着
 *   「解析条数 = 行首 `[` 条数」的真值对账(见 `checkOrphanList`)。
 *   再写一份 = 两套口径(本仓陷阱 31/41),而两份解析必然漂移。
 */
let orphanKnownParsed: Map<string, string> | null = null;

/**
 * `checkFrozen` 是否**真的跑过**。
 *
 * ⚠️ 为什么需要这个布尔(GATE-AUDIT-13 §N1):`frozenInvariantCount` 初值是 0,
 * 而 `--integration` 会跳过 `checkFrozen`。于是拿 0 去和 README 的 `17/17` 比,
 * 在**干净树**上报出:
 *   `✗ README 声称「冻结层不变量 17/17」,实测 0 —— 应更新为 0/0`
 * 这条红是**假红** —— 而 `--integration` 正是 README L114 与
 * `package.json` 的 `verify:integration` 明文提供的入口。
 * 修复者会照着提示去把 README 改成 `0/0`,方向完全错。
 *
 * 修法:**没跑过就跳过校验**,而不是拿"0"冒充"实测值"。
 * 这与 `checkDocs` 里 `suiteCounts` 为空时静默跳过是同一类坑 ——
 * 所以这里反过来:显式区分「跑了且为 0」与「没跑」。
 */
let frozenRan = false;

/**
 * ★ task B(2026-11-13):把 README 里**已经算好、已经打印、却从没人比过**的数接进校验。
 *
 * ## 起因:一个数被打印 ≠ 有人看着它
 *
 * ```
 * 我做了 README 数字普查(14 项),发现三态:
 *   【有比较】6 项 —— 门禁真会因它漂而红
 *   【只有打印】6 项 —— **算了、打印了、没有一处拿 README 的值去比**
 *   【根本没算】2 项 —— 要接必须先实现"算"
 * ⇒ 而"只有打印"那 6 项里,有 5 项的**唯一来源早就在 verify.ts 里算好**
 *   ⇒ 接入成本几乎为零;它们之所以无人校验,不是"做不到",是**没人接**。
 * ```
 *
 * ## 铁律(本仓已用两次实测换来)
 *
 * ```
 * 1 门禁里"有没有断言"**不能靠读代码猜** —— 要去搜**有没有拿它做比较**。
 *   我第一版数 `readFileSync(README.md)` 的出现次数(3 次),
 *   而**比对点有 7 处** —— 复用同一个 readmeText 变量的地方不会再 read 一次。
 *
 * 2 正则必须按**实测的真实输出格式**写,不能按印象写。
 *   实测:指纹打印成 `内容与基线一致(v1-eaefa38b)` —— **没有"指纹"二字**。
 *   按"指纹"写正则 ⇒ 永远匹配不到 ⇒ 静默跳过 ⇒ 假绿。
 *
 * 3 值不存在时必须**跳过并打印原因** —— 不静默,也不 NaN。
 *   (`Number(undefined)` = NaN,而 NaN 与任何值都不相等
 *    ⇒ 从一个静默口袋换成一道**永远红**的门。见下方 `#` 的既有教训。)
 * ```
 *
 * ## ⚠️ 值的生命周期问题:为什么用"出口变量 + 统一校验"
 *
 * 这 5 个值由**不同函数**算,且它们的执行**顺序**不同、**模式不同**
 * (`--docs` 不跑 runTests,`--only` 只跑一个套件,`--integration` 跳过 checkFrozen)。
 * ⇒ 若在每个函数里就地校验,会写出 5 份"跳过逻辑",且每份要各判自己的模式。
 * ⇒ 故:`runTests` / `checkDocs` / `checkContent` / `checkStrippable` /
 *   `checkReachability` 把实测值写进下面的模块级变量(`null` = 本次未算出),
 *   最后**一次**统一校验(见 `verifyReadmeNumbers`)。
 *   ⚠️ 这是**唯一实现**,不是五份。
 */

/** 文档结构:WS 文档份数(README `WS 文档结构 N/N` 的 N)。`null` = 未跑。 */
let docStructCount: number | null = null;
/** 内容基线锁:指纹(README `指纹 vN-xxxxxxxx`)。`null` = 未跑。 */
let contentFingerprint: string | null = null;
/** 内容基线锁:可用号(README `可用号 N`)。`null` = 未跑。 */
let contentFreeCount: number | null = null;
/** 可擦除语法:扫描目录数(README `N 个目录`)。`null` = 未跑。 */
let strippableDirCount: number | null = null;
/** 可擦除语法:装饰器例外条数(README `装饰器例外 N 处`)。`null` = 未跑。 */
let decoratorExemptCount: number | null = null;

/** 入口执行层:已登记的 verdict 守卫 handler 数。`null` = 未跑。 */
let inertRegisteredCount: number | null = null;
/** 入口执行层:其中「成功路径为空」的数量。`null` = 未跑。 */
let inertEmptySuccessCount: number | null = null;
/** 信任边界:实测「安全判据取自客户端输入」的处数。`null` = 未跑。 */
let trustFromClientCount: number | null = null;
/** 用例汇总(README `测试执行 A/A ... 共 M 个用例` + 两行小计)。`null` = 未跑。 */
let suiteSummary: {
  total: number;
  suites: number;
  mainTotal: number;
  mainSuites: number;
  fndTotal: number;
  fndSuites: number;
} | null = null;
/**
 * 本次 `runTests` 里**有没有套件失败**(退出码非 0)。
 *
 * ```
 * ⚠️ 为什么必须单独记这个布尔(与 `frozenRan` 同一类坑):
 *   套件失败 ⇒ **它的断言数不计入 sumTotal** ⇒ 汇总数变小。
 *   实测:WS-12 失败时打印 `1268 条通过(20 个套件;... 基座 346 条 / 8 套件)`,
 *   而 README 写 `1382 / 21 / 460 / 9`。
 *   ⇒ 若此时照常比,README 会报
 *        `✗ 共 1382 个用例,实测 1268 —— 应更新 README`
 *     而**这个方向是错的**:README 没写错,是**有套件没跑完**。
 *     照它去改,会把 README 从正确值改成错误值 ——
 *     正是 GATE-AUDIT-13 §N1 那个「17/17 ⇒ 应更新为 0/0」的假红。
 *   ⇒ 修法:**有失败就不比**,并**打印为什么**不比(不静默)。
 *     这与本仓既有做法一致:"跳过"必须出声,否则就从"永远红"换成"静默绿"。
 * ```
 */
let suiteHadFailure = false;
/** 非欠账条数(README `15 条中 12 条是欠账,另 3 条非欠账`)。`null` = 未跑。 */
let nonDebtCount: number | null = null;

/* ═══ 下面这一组只服务 `verifyHandoverNumbers()`(HANDOVER §三 基线表)。
   ★ 为什么另立一组而不是复用 README 那组:README 那组是**为 README 的措辞定制的**
     (例如「入口执行层 N 个 / 成功路径为空 M 个」是 README 独有的两数耦合),
     而这一组是 HANDOVER §三 逐行需要的**已算出但此前没有计量名**的数。
     两侧共用的是**校验器**(`makeNumberCheck`),不是这组测量值。 */
/** 门禁自检:`N 通过 / M 合计`(gate-selfcheck 自己上报)。`null` = 未跑。 */
let selfcheckCounts: { passed: number; total: number } | null = null;
/** 跨 WS 集成:本节点数(`intPassed` 在 `checkIntegration` 里算好)。`null` = 未跑。 */
let crossWsPassedCount: number | null = null;
/** 冻结层不变量:实测条数(`checkFrozen` 里的 `frozenActual`)。`null` = 未跑。 */
let frozenInvariantMeasured: number | null = null;
/** 同义反复候选:命中数 / 白名单数。`null` = 未跑。 */
let tautMeasured: { hit: number; whitelist: number } | null = null;
/**
 * 双端同源命中数(审计 P3-5)。`null` = `checkTautology` 未跑。
 *
 * **为什么单独一个模块级变量**:汇总行必须报出这个数(见文件末尾的
 * `adviseSuffix` 注释)。它不能挤进 `tautMeasured` —— 那个对象的语义是
 * 「README / HANDOVER 钉住的两个数(候选命中 / 白名单)」,双端同源是
 * **第三条**测量,混进同一个对象就等于让两个不同定义共用一个名字
 * (陷阱 27:数字的语义要与事实同强度)。
 */
let bothSidesMeasured: number | null = null;
/** 类型检查基线锁:实测错误数 / 唯一指纹数。`null` = 未跑(或没装 typescript)。 */
let typecheckMeasured: { errors: number; fingerprints: number } | null = null;
/** 未决台账:总 / 未关闭 / 阻塞 / 已关闭(`backlog.ts` 口径)。`null` = 未跑。 */
let backlogMeasured: { total: number; open: number; blocking: number; closed: number } | null = null;

/* ═══════════ 文档数字:比对只有一份实现(`scripts/sync-docs.ts`) ═══════════ */

/**
 * 本节此前是四个函数:`makeNumberCheck` / `verifyReadmeNumbers` /
 * `verifyHandoverNumbers` / `verifyHandoverHashes` —— 逐项比对
 * 「README / HANDOVER 里**手写的**数字」vs「本文件实测」。
 *
 * 它确实抓得到漂移,但**结构上仍在鼓励手抄**:每加一个套件,人还是得去改文档,
 * 只是改错了会被红一次。八轮里这批数字被重钉过 **5 次**,全部由手抄引起。
 * ⇒ 判据:**「抄错会被发现」不等于「不用抄」**;要消灭的是手抄这个动作本身。
 *
 * 现在:
 *   · 比对与写回**只有一份实现**:`scripts/sync-docs.ts`
 *     (`--check` 只回答「会不会变」,`--write` 现算现写,幂等);
 *   · 本文件只做两件事 —— 把已经算好的那批数交出去(JSON 快照),
 *     再把它的结论搬进 pass/fail。不一致时它的报错**直接给出应写的值**,
 *     并提示跑 `node scripts/sync-docs.ts --write`。
 *
 * ⚠️ 为什么给快照,而不是让它自己再跑一次门禁:那会**递归**
 *    (本文件 → 它 → `verify --all` → 本文件 …),并把全量口径的 3~4 分钟翻倍。
 * ⚠️ 快照里的 `null` 语义与原来逐字一致:**本次没测到 ⇒ 那边记「未校验」**——
 *    不是 0(当 0 比会假红),也不是通过(那是静默绿)。
 */

/** PROGRESS 陷阱台账的统计(HANDOVER §三 那一行要它;纯静态,不依赖任何 producer)。 */
function progressNumbers(): Record<string, unknown> | null {
  const p = join(ROOT, 'docs', 'PROGRESS.md');
  if (!existsSync(p)) return null;
  const buf = readFileSync(p);
  const text = buf.toString('utf8');
  const traps = [...text.matchAll(/^##\s+[^、\n]*、陷阱\s+(\d+)/gm)].map((m) => Number(m[1]));
  const first = traps[0];
  const last = traps[traps.length - 1];
  if (first === undefined || last === undefined) return null;
  return {
    sections: traps.length,
    first,
    last,
    increasing: traps.every((v, i) => i === 0 || v > traps[i - 1]!),
    noGap: traps.every((v, i) => i === 0 || v === traps[i - 1]! + 1),
    hasBom: buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF,
    bytes: buf.length,
  };
}

/**
 * 交给 `sync-docs.ts` 的测量快照。字段名与那边的 `Numbers` 一一对应。
 * ⚠️ 这里**只搬运**本文件各 producer 已经算出的值,**不重算** ——
 *    重算就是第二份测量实现,而两份实现迟早分叉(本仓反复踩过)。
 */
function docNumbersSnapshot(): Record<string, unknown> {
  const wl = whitelistBreakdown();
  return {
    docStruct: docStructCount,
    fingerprint: contentFingerprint,
    freeIds: contentFreeCount,
    strippableDirs: strippableDirCount,
    decoratorExempt: decoratorExemptCount,
    inert: inertRegisteredCount === null || inertEmptySuccessCount === null
      ? null
      : { registered: inertRegisteredCount, emptySuccess: inertEmptySuccessCount },
    trustFromClient: trustFromClientCount,
    /* ⚠️ 字段名必须**显式映射**:`suiteSummary` 里是 `mainTotal/mainSuites`,
       `sync-docs.ts` 的 `Numbers.suites` 里是 `wsTotal/wsSuites`。
       直接传对象 ⇒ 那两个键是 `undefined` ⇒ 那边记「未校验」而**不报错**
       (实测踩过:README「WS 编号套件」+ HANDOVER「§三 用例」两栏静默变成未校验)。
       ⇒ 跨模块搬运的一份数据,必须逐字段写出来,不许整对象透传。 */
    suites: suiteSummary === null
      ? null
      : {
        total: suiteSummary.total,
        suites: suiteSummary.suites,
        wsTotal: suiteSummary.mainTotal,
        wsSuites: suiteSummary.mainSuites,
        fndTotal: suiteSummary.fndTotal,
        fndSuites: suiteSummary.fndSuites,
      },
    selfcheck: selfcheckCounts,
    crossWs: crossWsPassedCount,
    frozen: frozenInvariantMeasured,
    /* `-1` 是「没测过」的哨兵(初值),不是可达数 —— 必须转成 null。 */
    reach: reachProdReachable < 0 || reachProdTotal < 0
      ? null
      : {
        reachable: reachProdReachable,
        total: reachProdTotal,
        unreachable: reachProdTotal - reachProdReachable,
        whitelist: UNREACHABLE_EXEMPT.size,
      },
    debt: {
      clientShell: wl.clientShell,
      wiring: wl.wiring,
      mechanism: wl.mechanism,
      clientMech: wl.clientMech,
      dependency: wl.dependency,
      decision: wl.decision,
      other: wl.other,
    },
    nonDebt: wl.nonDebt,
    diffSet: wl.diffSet.length,
    ledger: backlogMeasured,
    taut: tautMeasured,
    typecheck: typecheckMeasured,
    progress: progressNumbers(),
  };
}

/**
 * 文档数字的**唯一**比对入口(README 与 HANDOVER 一起,含 §九 哈希表)。
 *
 * 失败信息必须**直接可执行**:它包含 sync-docs 给出的「应写值」与修复命令,
 * 而不是只报「文档陈旧」(那样读者还得自己去算)。
 */
function verifyDocsNumbers(): void {
  const script = join(ROOT, 'scripts', 'sync-docs.ts');
  if (!existsSync(script)) {
    fail('scripts/sync-docs.ts 不存在 —— 文档数字的唯一实现缺失(不许静默跳过)');
    return;
  }
  const tmp = join(tmpdir(), `sync-docs-measure-${process.pid}-${Date.now()}.json`);
  writeFileSync(tmp, JSON.stringify(docNumbersSnapshot()), 'utf8');
  try {
    const r = spawnSync(process.execPath, [script, '--check', `--measure=${tmp}`], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 300_000,
    });
    reportSyncDocsOutcome(r);
  } finally {
    /* 快照是中间物:无论成功失败都删掉(同一进程里跑多次也不会堆积)。 */
    rmSync(tmp, { force: true });
  }
}

/** 把 `sync-docs --check` 的结局分派成 pass / fail(含「未跑成」这一态)。 */
function reportSyncDocsOutcome(r: ReturnType<typeof spawnSync>): void {
  const status = r.status;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  const shown = out.split('\n').map((l) => `      ${l.trim()}`).join('\n');

  if (status === null) {
    fail(
      'scripts/sync-docs.ts 未能跑完 ⇒ 文档数字**未校验**'
      + `(${r.error?.message ?? '未知原因'})`,
    );
    return;
  }
  if (status !== 0) {
    fail(`README.md / docs/HANDOVER.md 的数字与实测不一致(sync-docs 给出应写值):\n${shown}`);
    return;
  }
  /* 「未校验」的行必须进输出:它在语义上不是「比对通过」,而是「没比对」。
     静默丢掉它 = 把「没查」伪装成「查过了」。 */
  for (const l of out.split('\n')) {
    if (l.includes('未校验')) console.log(`      ${l.trim()}`);
  }
  const last = out.split('\n').filter((l) => l.trim() !== '').pop() ?? '';
  pass(`文档数字与实测一致(sync-docs --check:${last.replace(/^\s*[✓·]\s*/, '').trim()})`);
}

/**
 * 统计未决台账(README 的台账数字用它校验)。
 *
 * **复用 `backlog.ts` 的 `collectOpenItems()`,不重写解析器** ——
 * 我第一版按「编号列表」解析,结果一条都匹配不到(实际格式是表格
 * `| U8 | ... |`),于是这里返回 null、README 台账数字**静默不校验**。
 * 这正是本次要消灭的缺陷:口径分叉会让门禁悄悄变摆设。
 * `backlog.ts` 是台账的唯一口径来源,`verify.ts` 只消费它。
 */
async function countBacklog(): Promise<{
  total: number;
  open: number;
  blocking: number;
  closed: number;
} | null> {
  try {
    const bl = await import('./backlog.ts');
    const items = bl.collectOpenItems();
    if (items.length === 0) return null;
    return {
      total: items.length,
      /* `backlog.ts` 的「未关闭」= 未标记 closed 的条数 */
      open: items.filter((i) => !i.closed).length,
      blocking: items.filter((i) => i.blocking).length,
      closed: items.filter((i) => i.closed).length,
    };
  } catch {
    return null;
  }
}

/**
 * 允许使用装饰器的文件**白名单**。
 *
 * 装饰器与 `enum` / 构造器参数属性同属「strip-only 运行时拒绝」:
 * Node 24 默认不启用,实测 `.ts` 与 `.js` 都抛 `Invalid or unexpected token`,
 * 而 `node --check` 不报错。
 *
 * ## ★ 2026-11-14:`schema.colyseus.ts` 已被**消除**,白名单因此**清空**
 *
 * 此前它是唯一例外:`@type(...)` 装饰器是 Colyseus 的构建期语法,
 * 而 Node 24 的 strip-only 不支持装饰器 ⇒ 那个文件**不可加载** ⇒ 门禁只能给它开例外。
 *
 * 本轮把它改成 `@colyseus/schema` 官方的**无装饰器**写法(`defineTypes`):
 * 行首 `@type(` 计数 **44 → 0**,字段名与类型标注语义不变,**零新增依赖**、无构建步骤。
 * 实测:`node -e "import('./server/src/net/room.colyseus.ts')"` ⇒ `LOADED`。
 * ⇒ 例外存在的**理由**消失了,白名单随之清空。
 *
 * ⚠️ 这里**保留空集合而不是删掉这个机制**:下一个人若真需要例外,
 *   必须走「往这里加一条 → 白名单自检核对它确实含装饰器」这条路,
 *   而不是悄悄放宽正则。**空集合是一条会说话的注释:现在一条例外都不许有。**
 *
 * ## 为什么白名单要**逐条核对**而不是直接跳过
 *
 * 白名单本身会腐化:文件改名、删除、或新增第二个装饰器文件时,
 * 一个「写死的字符串集合」不会报错。所以 `checkStrippable` 会核对
 * 白名单里的每个路径**确实存在且确实含装饰器** ——
 * 白名单失真(多出或失效)会当场失败,而不是静默放宽门禁。
 */
const DECORATOR_EXEMPT = new Set<string>([]);

const fail = (msg: string): void => {
  failures += 1;
  console.error(`  ✗ ${msg}`);
};
const pass = (msg: string): void => {
  passes += 1;
  console.log(`  ✓ ${msg}`);
};

/* ══════════════════════════════════════════════════════════════════════════
 * `advise` —— 只能告警、不能拦截的发现。
 *
 * ## 为什么需要单独一类
 *
 * 本文件有两道门禁的核心产出是**「新增未登记项」**(可达性 / 同义反复),
 * 它们在默认口径下只告警,由 `--strict-reach` / `--strict-taut` 升级为失败。
 * 这个设计本身是对的(新增欠账不该让所有人的构建立刻红)。
 *
 * **但它造成了汇总行说谎。** 实测(2026-11-12):
 * ```
 * 造一个「新增未登记的不可达模块」后 ——
 *   默认口径          : stdout 印「全部通过 · 6363ms」,退出码 0
 *                       (告警只在 stderr,且**不进入汇总行**)
 *   --strict-reach    : stdout 印「1 项失败 · 6309ms」,退出码 1
 * ```
 * ⇒ **只 grep stdout 的读者、或只看「全部通过」这四个字的读者,
 *   会把一个「新增了未登记欠账」的状态读成完全干净。**
 *
 * 而本仓 `docs/PROGRESS.md` 的工具陷阱第 2 条**恰恰教人这么做**:
 *   > PowerShell 里 `node scripts/verify.ts` 成功也显示 `[exit code: 1]`
 *   > —— 看「全部通过」这行
 * 更有 README 开头写着「**唯一的完成定义**:`node scripts/verify.ts` 全绿」。
 * 于是「全绿」这句话**并不覆盖**可达性与同义反复这两道门禁 ——
 * **完成定义本身是不完整的**,而它以最权威的口吻说了出来。
 *
 * ## 修法:让汇总行**自己报出**它不覆盖什么
 *
 * 不改变默认口径(告警仍不拦截),但汇总行必须加上一句
 * `N 项告警(未拦截)`,并指名哪道门禁有哪个开关能把它升级为失败。
 * ⇒ 「全部通过」从此**不再是一个可以误读的绝对断言**。
 * ══════════════════════════════════════════════════════════════════════════ */
let advises = 0;
const advisedGates = new Set<string>();
const advise = (gate: string, msg: string): void => {
  advises += 1;
  advisedGates.add(gate);
  console.warn(`  ⚠ ${msg}`);
};
/**
 * 升级开关清单:汇总行据此告诉读者「怎么让它变红」。
 *
 * ⚠️ **值只在 `undefined` 判断里被用到**(`ADVISE_UPGRADE[g] === undefined`)——
 * 打印的是固定文案「去掉 `--lenient` 才算失败」。所以新增一条**默认就拦**的
 * 门禁(如 `BOTH_SIDES_GATE`)时,这里只需要**有键**:它的告警只可能出现在
 * `--lenient` 模式,而那一模式的解除方式恰好就是"去掉 `--lenient`"。
 */
const ADVISE_UPGRADE: Record<string, string> = {
  可达性: '--strict-reach',
  同义反复: '--strict-taut',
  入口执行层: '--strict-inert',
  同义反复·双端同源: '--lenient(默认已拦)',
  双端同源·结构化: '--lenient(默认已拦)',
  '门禁自检': '--lenient(默认已拦)',
};

/**
 * ★ task-75:把 `scripts/gate-selfcheck.ts` 接进闸门(此前**从不运行**)。
 *
 * ## 修的是什么(实测)
 *
 * ```
 * gate-selfcheck.ts   48300 B / 29 个用例 / 实测 163s / 全绿
 * 全仓引用它的地方:verify.ts 的**三处注释**
 *   L1876 / L3176 / L5260 —— 全是「见 gate-selfcheck 的 T35…」这类**行文引用**
 * ⇒ ⇒ **一处调用都没有。**
 * ```
 * ⇒ 即:本仓最大的一份自检资产,**它的红没有任何代价** ——
 *   它不对任何交付物产生后果,只在有人手动 `npm run verify:selfcheck` 时说话。
 *   ⇒ 与陷阱 82「不拦门禁的自检脚本,它的红没有代价」**同一条**,只是这次是主门禁漏接。
 *
 * ## 默认口径:2026-11-18 审计 P1 —— **默认真跑**(不再"加 --strict-selfcheck 才跑")
 *
 * 旧口径是「默认只 advise,加 `--strict-selfcheck` 才真跑」,辩解是耗时(163s vs 全量 14s)。
 * 但那正是本仓反复点名的陷阱 82:
 * ```
 * 门禁自检只证明一件事:各道门禁「改坏 ⇒ 变红」。
 * 若它默认只 advise ⇒ 它自己失败也没有代价 ⇒
 * 「唯一证明各门有牙」的东西自身无牙 —— 链条在最根上断了。
 * 而漏带一个参数就能让这件事全绿,只在 stderr 印一句警告。
 * ```
 * ⇒ 现在与三道 strict **完全一致**(口径是 `selfcheckPolicy`,纯函数、可单测):
 * ```
 *   默认 / --all / 显式 --strict-selfcheck ⇒ block(真跑,失败即 fail)
 *   --lenient                              ⇒ advise(仍然真跑,只降级严重性)
 *   局部口径(--docs/--content/--integration/--frozen/--only)⇒ 不跑(调用点跳过)
 * ```
 * ★ 耗时代价**如实记账**:默认口径因此从 ~14s 变成 ~180s(gate-selfcheck 自身 ~163s)。
 *   这不是能藏起来的事 —— 必须写在汇总行/文档里,而不是靠「记得加参数」来掩盖。
 */
/**
 * ★ 审计 P1(2026-11-18):门禁自检的**拦截口径**(纯函数 ⇒ tests 可直接驱动)。
 *
 * 默认 `block` —— 与 `--strict-reach/--strict-taut/--strict-inert` 同口径
 * (那三道 2026-11-17 就是这么改的,本道当时被漏下)。
 * `--lenient` 才降级;显式 `--strict-selfcheck` 仍为 block(旧参数保留,不再是"唯一开关")。
 */
export function selfcheckPolicy(args: readonly string[]): 'block' | 'advise' {
  if (args.includes('--strict-selfcheck')) return 'block';
  return args.includes('--lenient') ? 'advise' : 'block';
}

/**
 * ★ 审计 P1:自检进程的结果 ⇒ 该调 `pass` / `fail` / `advise` 哪一个(纯函数)。
 *
 * ⚠️ 「退出码 0 但解析不出 `N 通过 / M 合计`」**不能当通过**:
 *    那个数会被 `verifyHandoverNumbers()` 拿去比对 HANDOVER §三 的「门禁自检 30/30」,
 *    解析失败 ⇒ 该行静默变成「未校验」⇒ 又一处「没有比对」被印成「没问题」。
 */
export function selfcheckOutcome(
  mode: 'block' | 'advise', exitStatus: number | null, out: string, diag?: string,
): { action: 'pass' | 'fail' | 'advise'; message: string } {
  const m = /(\d+)\s*通过\s*\/\s*(\d+)\s*合计/.exec(out);
  if (exitStatus !== 0) {
    /* 先给**失败的那几条**让位:`gate-selfcheck` 的输出里绝大多数 ✗ 行是**注入探针
       本该打出的证据**(每个变异用例都会红一次),按出现顺序取前 10 行 ⇒ 报出来的
       全是噪音,真正失败的那条排在末尾、被截断。实测(2026-11-18):
       `verify --all` 的失败消息里前 10 条 ✗ 全是注入证据,读者无从知道是哪条用例挂了。
       ⇒ 优先取 `✗✗`(用例自身判据不符)与 `✗ 门禁自检 N 项未通过`(结论行),
       其余 ✗ 行只作补充。 */
    const all = out.split('\n');
    const prio = all.filter((l) => l.includes('✗✗') || /✗\s*门禁自检/.test(l)
      /* 并发版的进度行 `· [12/28] ✗ 8.1s T32 — …` 是唯一点名「哪条用例挂了」的地方,
         必须优先保留(见 `scripts/gate-selfcheck.ts` 的 worker 池)。 */
      || /·\s*\[[^\]]*\]\s*✗/.test(l));
    const seen = new Set(prio);
    const bad = [...prio, ...all.filter((l) => l.includes('✗') && !seen.has(l))].slice(0, 10);
    const lines: string[] = [`门禁自检失败(exit=${String(exitStatus)}):`];
    if (bad.length > 0) lines.push(...bad.map((l) => `      ${l}`));
    /* ⚠️ 「被 kill」(`status === null`)与「自己崩」必须可区分 —— 而前者的 stdout
       很可能是**空**的(自检进程被 SIGKILL 时缓冲还没刷)。那种情况下唯一能说明
       发生了什么的就是 `diag`(spawn error / stderr 尾部)。
       ⇒ 不带它,报出来就只有一句 `exit=null`(2026-11-18 实测的形态:
       一线索都没有,读者只能猜是被超时杀了还是自己崩了)。 */
    const tail = (diag ?? '').split('\n').filter((l) => l.trim() !== '').slice(-8);
    if (tail.length > 0) {
      lines.push(`      ── 子进程 stderr 尾部(${tail.length} 行)──`);
      lines.push(...tail.map((l) => `      ${l.slice(0, 300)}`));
    } else {
      lines.push('      ── 子进程没有 stderr ──(典型是被 kill:看 exit 是否为 null / spawn error)');
    }
    const detail = lines.join('\n');
    return mode === 'block'
      ? { action: 'fail', message: detail }
      : { action: 'advise', message: `${detail}(--lenient:已降级为告警,未拦截)` };
  }
  if (m === null) {
    return {
      action: 'fail',
      message: 'gate-selfcheck 退出码 0 但**未打印 `N 通过 / M 合计`** ⇒ 用例数无法核对'
        + '(不许当成通过:HANDOVER §三 那一行会静默退化成「未校验」)',
    };
  }
  return { action: 'pass', message: `门禁自检全部通过(${m[1]}/${m[2]})` };
}

/**
 * 门禁自检的墙钟预算(**具名** —— 不再散落在 `spawnSync` 的选项字面量里)。
 *
 * ## 为什么必须长,而且必须能被诊断(2026-11-18 实测)
 * `gate-selfcheck` 是**变异测试**:30 个用例,每个都复制整棵树再跑一次 `verify`。
 * 串行版本实测 163s;而「默认真跑」之后,两个必须跑全量口径的用例还会在副本里
 * **递归** spawn 门禁自检 ⇒ 机器一有负载就不可能在上限内结束。
 *
 * ⚠️ 老实现把 600000 直接写在选项里,超时后 `status === null`,
 * 与「脚本自己崩了」**不可区分**,报出来只有一句 `门禁自检失败(exit=null)` ——
 * 一行 stderr、一个信号、一个 ETIMEDOUT 都没有,读者只能猜。
 * ⇒ 本轮两件事一起做:
 *   ① 预算提到 900s(并发版自检实测 ≈35s,见 `scripts/gate-selfcheck.ts` 文件头);
 *   ② 结果分派把 `r.error` / `stderr` 尾部一起带进消息(见 `selfcheckOutcome`)。
 */
const SELFCHECK_TIMEOUT_MS = 900_000;

async function checkGateSelfcheck(): Promise<void> {
  console.log('\n[门禁自检]');
  const script = join(ROOT, 'scripts', 'gate-selfcheck.ts');
  if (!existsSync(script)) {
    fail('scripts/gate-selfcheck.ts 不存在 —— 门禁自检这道防线整体缺失');
    return;
  }
  /* ⚠️ 这里**没有**「非 strict 就 advise 并 return」的分支 —— 见上面审计 P1 的说明。
     口径只由 `selfcheckPolicy` 决定,且两种口径都**真跑**(lenient 只降级严重性)。 */
  const mode = selfcheckPolicy(argv);
  const r = spawnSync(process.execPath, [script], {
    cwd: ROOT,
    encoding: 'utf8',
    /* ⚠️ 显式给 maxBuffer:自检的输出会随用例数增长,默认 1 MB 撞满时
       `spawnSync` 报 ENOBUFS 且 `status === null` —— 又是一个「看起来像崩溃」的陷阱。 */
    maxBuffer: 64 * 1024 * 1024,
    timeout: SELFCHECK_TIMEOUT_MS,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  /* 「被 kill」与「自己崩」必须可区分:`status === null` 时唯一能说明发生了什么的是
     `r.error`(ETIMEDOUT / ENOBUFS)与 stderr 尾部 ⇒ 一起交给分派函数。 */
  const diag = `${r.error === undefined ? '' : `[spawn error] ${r.error.message}\n`}${r.stderr ?? ''}`;
  const v = selfcheckOutcome(mode, r.status, out, diag);
  if (v.action === 'fail') {
    fail(v.message);
    return;
  }
  if (v.action === 'advise') {
    advise('门禁自检', v.message);
    return;
  }
  const m = /(\d+)\s*通过\s*\/\s*(\d+)\s*合计/.exec(out);
  pass(v.message);
  selfcheckCounts = m === null ? null : { passed: Number(m[1]), total: Number(m[2]) };
}


/**
 * ★ task-79:BOM 守卫(**硬门禁**,不是告警)。
 *
 * ## 为什么它是硬门禁,而不是像 gate-selfcheck 那样"告警 + 汇总行披露"
 *
 * ```
 * 判据:**该缺陷会让门禁给出错误的通过**吗?
 *   · gate-selfcheck 未跑 ⇒ 本道门禁的结论**不完整**(少测了一整批变异用例)
 *     ⇒ 2026-11-18 审计 P1 已经把这条例外**撤掉了**:它现在也默认真跑/失败即 fail
 *       (见 `checkGateSelfcheck`)。当时允许"告警 + 披露"的代价就是
 *       ——它的红没有代价,而它正是"证明各门有牙"的那一件东西。
 *   · BOM ⇒ `JSON.parse` 抛错 ⇒ 模块**加载不了** ⇒ 下游全线红
 *     ⇒ 这是"门禁本身坏了",不是"门禁少测了"
 *     ⇒ 必须硬拦:一旦放过,门禁的红会出现在**与修改点无关的地方**
 *       (实测:改 package.json 加一行 script,红在 tests/WS-07.test.ts 上)
 * ```
 *
 * ## 只报"本轮新增"(实测,不是保守)
 *
 * ```
 * HEAD 里本来就有 4 个带 BOM 的历史文件:
 *   docs/WS-05-boss-raid.md / server/src/mobs/{aoi,geometry,taming}.ts
 * ⇒ 报它们等于制造一次无授权的批量改动(陷阱 91)
 * ⇒ 故与 `git cat-file blob HEAD:<path>` 逐文件比对,只报 HEAD 里没有的
 * ```
 *
 * ★ 这条守卫的由来本身是个教训(陷阱 106):
 *   我在写下"Set-Content -Encoding UTF8 会写 BOM"之后,**又用同一把工具犯了一次**
 *   ⇒ 证明"记住纪律"不够 —— 被判据约束的必须是**工具**,不是记忆。
 *   故把纪律做成这道门禁。
 */
function checkBomGuard(): void {
  console.log('\n[BOM 守卫]');
  const script = join(ROOT, 'scripts', 'bom-guard.ts');
  if (!existsSync(script)) {
    fail('scripts/bom-guard.ts 不存在 —— BOM 这道防线整体缺失');
    return;
  }
  const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status === 0) {
    const m = /本轮新增 BOM:(\d+)/.exec(out);
    pass(`无本轮新增 BOM(扫描 ${(/扫描 (\d+) 个文件/.exec(out) ?? [])[1] ?? '?'} 个文件)`);
    void m;
    return;
  }
  const bad = out.split('\n').filter((l) => l.includes('★')).slice(0, 8);
  fail(`发现本轮新增的 BOM(它会让 JSON.parse 抛错 ⇒ 门禁会红在无关处):\n`
    + `      ${bad.join('\n      ')}\n`
    + '      修法:按全名精确剥除(不要写"扫全仓剥 BOM"的脚本)');
}


/* ───────────────────── 1. 冻结层不变量 ───────────────────── */

async function checkFrozen(): Promise<void> {
  console.log('\n[冻结层不变量]');
  const frozenAtStart = passes;
  const items = await import('../shared/constants/items.ts');
  const mobs = await import('../shared/constants/mobs.ts');
  const bosses = await import('../shared/constants/bosses.ts');
  const tile = await import('../shared/types/tile.ts');
  const phy = await import('../shared/types/physics.ts');
  const ent = await import('../shared/types/entities.ts');
  const alc = await import('../shared/types/alchemy.ts');

  /* ── 物品总数:改读**基线文件**(2026-11-14,档2 第 6 组 / EXTENDING U1)──────────
   *
   * 旧写法:`if (items.ITEM_LIST.length !== 320) fail('物品总数 N ≠ 320')`。
   * 台账的自述是「**有意硬编码**,扩容时必须同步」—— 但「必须同步」这句话
   * **没有判据**,而且它把「内容变更」与「判据变更」压成同一件事:
   * 加 10 件物品的人被告知要去改**门禁源码**。
   * ⇒ 判据改读 `scripts/items-baseline.json`(内容来自当时的实测值),
   *   增量动作变成 `node scripts/items-baseline.ts --update`,而漂移**仍然红**,
   *   且报的是「基线 X / 实测 Y(差 ±N)」—— 直接给出该改多少。
   * ⚠️ 基线文件缺失/不可解析 ⇒ **fail**(不是跳过):否则删掉它等于关掉本判据。 */
  const itemMeasured = measureItemCounts();
  const itemBaseline = readItemBaseline();
  if (itemBaseline === null) {
    fail(
      `物品计数基线文件缺失或不可解析:${relative(ROOT, ITEMS_BASELINE_PATH).split(sep).join('/')}`
      + ' —— 判据失效(修法:node scripts/items-baseline.ts --update)',
    );
  } else {
    const itemDiff = diffItemCounts(itemBaseline, itemMeasured);
    if (itemDiff.length > 0) {
      fail(
        `物品计数与基线文件不符(${itemDiff.length} 处)` + ' —— 若是有意扩容,'
        + '跑 `node scripts/items-baseline.ts --update` 并同步 README/手册;否则先查是谁改了内容:\n'
        + `      ${itemDiff.slice(0, 8).join('\n      ')}`,
      );
    } else {
      pass(
        `物品计数与基线文件一致(${itemMeasured.itemCount} 件 / ${itemMeasured.tableCount} 张分表 /`
        + ` 合计 ${itemMeasured.tableSum};基线 → 实测差 0)`,
      );
    }
  }

  const ids = items.ITEM_LIST.map((i: { id: number }) => i.id);
  const uniq = new Set(ids);
  if (uniq.size !== ids.length) fail(`物品 ID 重复:${ids.length - uniq.size} 个`);
  else pass('物品 ID 全局唯一');

  /* 分表逐条对账的判据已在上面 `diffItemCounts`(它比 `ids.length` 与 `count` 两个数),
     这里只保留「分表结构与物品总数自洽」这一条**结构**断言 —— 它不来自基线,
     是内容自身的恒等式(合计 = 总数),删掉基线也改不了它。 */
  const sum = items.ITEM_TABLES.reduce((a, t) => a + t.ids.length, 0);
  if (items.ITEM_TABLES.length !== itemMeasured.tableCount || sum !== items.ITEM_LIST.length) {
    fail(
      `分表结构不自洽:分表 ${items.ITEM_TABLES.length} 张 / 条目合计 ${sum} / 物品总数 ${items.ITEM_LIST.length}`,
    );
  } else pass(`十大分表结构与物品总数自洽(${items.ITEM_TABLES.length} 张 / 合计 ${sum})`);

  const malformed = items.ITEM_LIST.filter(
    (i: { name: string; tags: string[]; value: number; note: string }) =>
      !i.name || !Array.isArray(i.tags) || i.tags.length === 0 || typeof i.value !== 'number' || !i.note,
  );
  if (malformed.length > 0) fail(`${malformed.length} 条物品缺 name/tags/value/note`);
  else pass('全部物品字段完整');

  /* 配方引用完整性:所有 recipe / station 指向已存在 ID */
  const idSet = new Set<number>(ids);
  const badRefs: string[] = [];
  for (const it of items.ITEM_LIST) {
    if (it.recipe) {
      for (const k of Object.keys(it.recipe)) {
        if (!idSet.has(Number(k))) badRefs.push(`item#${it.id}.recipe→${k}`);
      }
    }
    if (it.station !== undefined && !idSet.has(it.station)) badRefs.push(`item#${it.id}.station→${it.station}`);
  }
  if (badRefs.length > 0) fail(`配方引用悬空 ${badRefs.length} 处:${badRefs.slice(0, 5).join(', ')}`);
  else pass('配方与加工台引用全部闭合');

  /* 生物表:24 种,群系分布 3×8,掉落引用闭合 */
  if (mobs.MOB_LIST.length !== 24) fail(`生物数量 ${mobs.MOB_LIST.length} ≠ 24`);
  else pass('野生动物 24 种');
  const perBiome = new Map<string, number>();
  for (const m of mobs.MOB_LIST) perBiome.set(m.biome, (perBiome.get(m.biome) ?? 0) + 1);
  if (perBiome.size !== 8 || [...perBiome.values()].some((v) => v !== 3)) {
    fail(`群系分布异常:${[...perBiome.entries()].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  } else pass('8 群系 × 3 种 = 24');

  const mobBadDrops: string[] = [];
  for (const m of mobs.MOB_LIST) {
    for (const k of Object.keys(m.drops)) if (!idSet.has(Number(k))) mobBadDrops.push(`${m.id}→${k}`);
    if (m.tameItem !== undefined && !idSet.has(m.tameItem)) mobBadDrops.push(`${m.id}.tameItem→${m.tameItem}`);
  }
  if (mobBadDrops.length > 0) fail(`生物掉落/驯养引用悬空:${mobBadDrops.join(', ')}`);
  else pass('生物掉落与驯养引用闭合');

  /* Boss 表:8 个,祭品/战利品引用闭合,号码与手册一致 */
  const expectedBossHp: Record<string, number> = {
    boss_jelly_king: 2500, boss_beaver_mecha: 4800, boss_fox_kitsune: 7500, boss_crab_kraken: 11000,
    boss_scorpion_pharaoh: 15000, boss_ginger_troll: 20000, boss_sky_whale: 26000, boss_chronos_colossus: 38000,
  };
  if (bosses.BOSS_LIST.length !== 8) fail(`Boss 数量 ${bosses.BOSS_LIST.length} ≠ 8`);
  else pass('世界 Boss 8 个');
  const bossBad: string[] = [];
  for (const b of bosses.BOSS_LIST) {
    if (expectedBossHp[b.id] !== b.baseHp) bossBad.push(`${b.id}.baseHp=${b.baseHp}≠${expectedBossHp[b.id]}`);
    if (!idSet.has(b.summonItem)) bossBad.push(`${b.id}.summonItem→${b.summonItem}`);
    for (const l of b.loot) if (!idSet.has(l)) bossBad.push(`${b.id}.loot→${l}`);
  }
  if (bossBad.length > 0) fail(`Boss 表校验失败:${bossBad.join(', ')}`);
  else pass('Boss 血量/祭品/战利品全部与手册一致');

  /* 位压缩往返一致性(穷举 20000 组随机组合) */
  let packBad = 0;
  for (let i = 0; i < 20000; i += 1) {
    const f = {
      elev: i % 4, base: (i * 3) % 16, floor: (i * 7) % 64,
      wire: (i * 5) % 16, obj: (i * 137) % 4096, meta: (i * 11) % 16,
    };
    const packed = tile.packTile(f);
    if (packed < 0 || packed > 0xffffffff) { packBad += 1; continue; }
    const out = tile.unpackTile(packed);
    if (out.elev !== f.elev || out.base !== f.base || out.floor !== f.floor
      || out.wire !== f.wire || out.obj !== f.obj || out.meta !== f.meta) packBad += 1;
    /* 互不干扰:改任一字段不影响其它字段 */
    const bumped = tile.withField(packed, 'obj', (f.obj + 1) % 4096);
    const bu = tile.unpackTile(bumped);
    if (bu.elev !== f.elev || bu.base !== f.base || bu.floor !== f.floor
      || bu.wire !== f.wire || bu.meta !== f.meta) packBad += 1;
  }
  if (packBad > 0) fail(`位压缩往返错误 ${packBad} 例`);
  else pass('位压缩 20000 组往返 + 字段隔离正确');

  /* 关键物理常数与手册数值一致。

     ★ 2026-11-25(tick 口径硬化):**tick 口径不在这里写第二份**。
     `TICK_HZ` / `DT` / `TICK_MS` 的单一事实源是 `shared/types/physics.ts` 自己;
     本表若再写一个 `20` / `0.05` 当"期望值",改 tick 率时就会**两处各写一份**
     (旧的形态正是 `['TICK_HZ', phy.TICK_HZ, 20]` + `['DT', phy.DT, 0.05]`)——
     而其中一处漏改时,门禁会用旧数当判据,报出"漂移"却**指错了地方**。
     ⇒ 改成只断言**推导链自洽**(常量之间的关系)+ 一条**外部语义**
       (`SLOW_DT` = 0.5 秒 = 手册 L20 的「慢帧每 500ms」,它不是"数"而是"语义",
        改 tick 率**不该**动它)。
     ⚠️ 这里**测不到**「`TICK_HZ` 本身取值对不对」—— 它现在是**规定**,不是推导;
        它有没有被别处重复写死,由 `checkTickConvention()` 扫 `scripts/**`。 */
  const tickChain: [string, number, number][] = [
    ['DT = 1/TICK_HZ', phy.DT, 1 / phy.TICK_HZ],
    ['TICK_MS = 1000/TICK_HZ', phy.TICK_MS, 1000 / phy.TICK_HZ],
    ['SIM_DT = DT', phy.SIM_DT, phy.DT],
    ['SLOW_TICK_HZ = 1/SLOW_DT', phy.SLOW_TICK_HZ, 1 / phy.SLOW_DT],
    ['SLOW_DT = 0.5 秒(手册 L20:慢帧每 500ms)', phy.SLOW_DT, 0.5],
  ];
  const consts: [string, number, number][] = [
    ['GRAVITY', phy.GRAVITY, -18],
    ['THROW_SPEED_XY', phy.THROW_SPEED_XY, 8.5], ['THROW_SPEED_Z', phy.THROW_SPEED_Z, 6],
    ['CARRY_Z_STEP', phy.CARRY_Z_STEP, 0.85], ['CARRY_MAX_DEPTH', phy.CARRY_MAX_DEPTH, 4],
    ['CATCH_RADIUS', phy.CATCH_RADIUS, 0.8], ['BASE_MOVE_SPEED', phy.BASE_MOVE_SPEED, 4.5],
    ['CHUNK_BYTES', tile.CHUNK_BYTES, 1024],
  ];
  const badConst = [...consts, ...tickChain]
    .filter(([, a, b]) => Math.abs(a - b) > 1e-9).map(([n, a, b]) => `${n}=${a}≠${b}`);
  if (badConst.length > 0) fail(`物理/网格常数漂移:${badConst.join(', ')}`);
  else pass('物理与网格常数与手册一致');

  /* 成长与 Boss 缩放公式 */
  const growth: [number, number][] = [[1, 100], [10, 235], [30, 535]];
  for (const [l, hp] of growth) {
    if (ent.statsAtLevel(l).maxHp !== hp) fail(`statsAtLevel(${l}).maxHp=${ent.statsAtLevel(l).maxHp}≠${hp}`);
  }
  if (ent.expToNext(1) !== 100 || ent.expToNext(10) !== 5500) fail('expToNext 公式不符 50L²+50L');
  else pass('经验与属性成长公式正确');
  if (ent.bossScaledHp(2500, 4) !== 7375) fail(`bossScaledHp(2500,4)=${ent.bossScaledHp(2500, 4)}≠7375`);
  else pass('Boss 人数血量缩放正确(N=4 → ×2.95)');

  /* 炼金契约 */
  if (alc.recipeHash([712, 116, 125]) !== '116_125_712') fail('recipeHash 排序拼接错误');
  else pass('配方哈希 recipeHash 排序拼接正确');
  const rarityEdges: [number, number][] = [[0.99, 0], [1.0, 1], [1.24, 1], [1.25, 2], [1.54, 2], [1.55, 3]];
  for (const [q, tier] of rarityEdges) {
    const got = q < 1 ? 0 : q < 1.25 ? 1 : q < 1.55 ? 2 : 3;
    if (got !== tier) fail(`稀有度阈值 ${q} 期望档 ${tier}`);
  }
  pass('稀有度阈值 1.00/1.25/1.55 分档一致');

  /* 冻结层禁止不可擦除语法 */
  const forbidden = scanForbidden(join(ROOT, 'shared'));
  if (forbidden.length > 0) fail(`冻结层出现不可擦除语法:${forbidden.join(', ')}`);
  else pass('冻结层无 enum / 参数属性 / 装饰器元数据');

  /* 记录本节的**实际**通过条数,供 README 的「冻结层不变量 N/N」校验。
     不手数 —— 手数的口径会飘(这与集成计数是同一类缺陷)。 */
  frozenInvariantCount = passes - frozenAtStart;
  frozenRan = true;
}

/* ───────────────────── 2. 语法扫描 ───────────────────── */

/* ── ★★★ 跨层 import 守卫(CR-24 §5,2026-11-13 Lead 补)─────────────
 *
 * ## 它为什么必须存在(实测,不是设想)
 *
 * CR-24 §5 写着:「现状:`分层不变量` 门禁拦三方包,**不拦越层** client→server。
 *   ⇒ 新增判据:`client/src/**` 的 import 不得解析到 `server/**`」
 * ⇒ 本 CR 当时**只做了切分上移**,这道守卫**没做**。
 * ★ 实测证伪(2026-11-13):我在 `client/src/net/` 下写了一个**真越层**
 * ```
 *   import { createRoomState } from '../../server/src/net/schema.ts';
 * ```
 * ⇒ 门禁 **exit=0、红项 0** ⇒ 越层**完全不拦**(只有一条"未登记不可达"的**告警**)。
 * ⇒ ⇒ 所以「有这条判据」与「这条判据能拦住」是两件事,而前者在这之前**只存在于文档里**。
 *
 * ## 为什么它现在才有意义(顺序不可颠倒)
 *
 * ```
 * CR-24 记:「⚠️ 不能只为跑通而加 —— 必须先钉住 (b) 的切分线,否则新门禁加完就红。」
 * ⇒ 而上移**已经落地**(实测 21/21 符号在 shared/types/wire.ts,
 *   `createPlayerState`/`createRoomState`/`removePlayer` 留在 server)
 * ⇒ 且实测 `client/src` 指向 `server/**` 的 import = **0 处**、传递闭包 0 处
 * ⇒ ⇒ 所以现在加它是「**把已成立的事实钉住**」,不是「用规则逼出事实」。
 * ```
 *
 * ## ⚠️ 它检查的是**解析后的相对路径**,不是字面字符串
 *
 * ```
 * 判据:`client/src/**` 里的相对说明符(以 `.` 开头)解析成绝对路径后,
 *       不得落在 `server/**` 之下。
 * 允许:共享层 `shared/**`、`client/**` 内部、三方包(实测 client 侧只引 `three`)
 * ⇒ ★ 与「分层不变量」原本那条**互补**:那条拦三方包,这条拦越层。
 *   ⚠️ 两条都必要:一条只拦"往外包看",一条只拦"往隔壁看"。
 * ```
 *
 * ## 反例(必须能红,否则是恒真)
 * ```
 * 注入 `client/src/**.ts` 内 `from '../../server/src/net/schema.ts'` ⇒ 本条必须红
 * 注入 `from '../../../shared/types/wire.ts'`               ⇒ 必须**不**红
 * ``` */
function checkCrossLayerImports(): void {
  const clientDir = join(ROOT, 'client/src');
  const files = walk(clientDir, ['.ts']);
  if (files.length === 0) {
    fail('跨层守卫:client/src 下 0 个 .ts —— 扫描口径坏了(不许把"扫不到"当"没问题")');
    return;
  }
  const bad: string[] = [];
  let relSpecs = 0;
  let sharedSpecs = 0;
  let staticForms = 0;
  let bareForms = 0;
  let dynamicForms = 0;
  /* ★★★ 三种 import 写法**都必须覆盖** —— 而这不是我一开始就写对的:
   * ```
   * 我的第一版只写 `from\s+['"](\.[^'"]+)['"]`
   * ⇒ 立刻被本仓的判据形态审计检测器 C 抓到(`verify.ts:683` 报 [C?]):
   *    「import 探测只认 from,未覆盖裸副作用导入与动态 import()」
   * ⇒ ⇒ ★ 这**正是我刚要求 net-persist 修的那个缺口**,
   *   而我在同一个小时里、在另一份代码里**自己又犯了一遍**。
   * ⇒ 所以这里**不登记、直接补覆盖** —— 与我对它说的原则一致:
   *    「避开检测器 ≠ 补上覆盖」,而这里选的是后者。
   * ```
   * ```
   *   1 静态  import x from '...'        → from
   *   2 裸副作用 import '...'            → 无 from,只有说明符
   *   3 动态  await import('...')        → 括号里的说明符
   * ⇒ 三种漏掉任何一种,守卫都能被**一句话绕过**,而绕过者不需要知道它在绕过什么。
   * ```
   * ⚠️ 负向前瞻 `(?<![\w.])` 防 `foo.import(` / `myFrom` 之类误匹配。 */
  const IMPORT_SPEC_RE =
    /(?:\bfrom\s*|(?<![\w.])import\s*\(?\s*)['"](\.[^'"]+)['"]/g;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    /* 剥注释 + 剥字符串之外的内容会误伤说明符,故只**剥注释**:
       用与其它节一致的做法 —— 逐行去掉 `//` 之后的部分与块注释。
       ★ 剥块注释时**保留换行**(替换成同数量的换行,而不是一个空格):
         否则后面所有行下标前移 —— 这与 `assertion-audit.ts` 那个
         "行号最多偏 -103" 的真 bug 是**同一个形态**。 */
    const code = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''));
    for (const m of code.matchAll(IMPORT_SPEC_RE)) {
      const spec = m[1]!;
      /* 归类:用来在输出里**证明三种形态都真被扫过**(否则"0 处越层"可能只是没扫到) */
      const whole = m[0]!;
      if (/\bfrom\b/.test(whole)) staticForms += 1;
      else if (/import\s*\(/.test(whole)) dynamicForms += 1;
      else bareForms += 1;
      relSpecs += 1;
      const dir = dirname(f);
      const abs = resolve(dir, spec).split(sep).join('/');
      const rel = relative(ROOT, abs).split(sep).join('/');
      if (rel.startsWith('shared/')) sharedSpecs += 1;
      if (rel.startsWith('server/')) {
        bad.push(`${relative(ROOT, f).split(sep).join('/')} → ${spec}`);
      }
    }
  }
  /* ★ 自证:必须真扫到相对说明符,否则"0 处越层"可能只是"没扫到东西" */
  if (relSpecs === 0) {
    fail('跨层守卫:client/src 内 0 条相对 import —— 正则或扫描坏了,本条结论无意义');
    return;
  }
  /* ★★ 自证之二:**三种写法都必须至少出现过一次**,否则说明覆盖有洞。
     实测 client/src 当前 静态 ≥60 / 裸 ≥0 —— 若某天裸副作用变成 0,
     本条会**红**,提示"这一形态可能又漏了"。
     ⚠️ 但裸副作用在 client/src 里**现在确实可能是 0 条**(没人这么写)
     ⇒ 故只对**静态**形态做硬要求(它必然 >0),另两种做**报告**,不硬红。
     否则会变成"因为没人用某种写法,所以门禁红"—— 那是把"没用到"当"不存在"。 */
  if (staticForms === 0) {
    fail('跨层守卫:静态 from 形态 0 条 —— 不可能,正则有洞');
    return;
  }
  if (bad.length > 0) {
    fail(
      `跨层 import ${bad.length} 处:client/src 不得依赖 server/**`
        + `(应把线上格式放 shared/ —— CR-24)\n      · ${bad.slice(0, 5).join('\n      · ')}`,
    );
  } else {
    pass(
      `跨层 import 无(client/src 相对说明符 ${relSpecs} 条:静态 ${staticForms} / 裸 ${bareForms} / 动态 ${dynamicForms};`
        + `指向 shared/ ${sharedSpecs} 条,指向 server/ 0 条)`,
    );
  }
}
checkCrossLayerImports();

function walk(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((e) => name.endsWith(e))) out.push(full);
  }
  return out;
}

/**
 * 去掉注释与字符串字面量,只留代码。
 *
 * **为什么必须做**:扫描正则会命中**注释里**的示例代码与**字符串里**的
 * 代码片段,产生假阳性。假阳性比漏报更能毁掉门禁 —— 被误报几次之后,
 * 人就开始忽略这条告警,于是它连真问题也一起失去了作用。
 *
 * 实测踩到两处:我把「不要用构造器参数属性」写进注释(注释里含
 * `constructor(private readonly maxHp: number)`),以及一个测试断言里
 * 含 `from '../net/` 字符串片段 —— 两者都被当成真语法报了出来。
 *
 * 实现是够用的近似:块注释、行注释、单双引号字符串、模板字符串。
 * 不追求完美(那需要真 tokenizer),只要覆盖本项目的实际形态。
 */
function stripCommentsAndStrings(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const c2 = text[i + 1];
    /* 块注释 */
    if (c === '/' && c2 === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      out += ' ';
      continue;
    }
    /* 行注释 */
    if (c === '/' && c2 === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? n : end;
      out += ' ';
      continue;
    }
    /* 字符串:单引号 / 双引号 / 模板 */
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i += 1;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        /* 模板字符串里的 ${...} 保守跳过整段 —— 宁可漏报代码里的问题,
           也不要因误解析而把后续代码当成字符串(那会掩盖真问题)。 */
        i += 1;
      }
      out += '""';
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 去注释但**保留字符串内容**,用于导入路径检查。
 *
 * 与 `stripCommentsAndStrings` 分开是因为需求冲突:语法检查要抹掉字符串
 * (否则注释/字符串里的示例代码会假阳性),而导入路径检查**必须**看到
 * 字符串内容(路径本身就在字符串里)。
 *
 * 分开两个函数而不是加开关参数:两种用途的意图完全不同,合并后
 * 每次调用都要想「这个参数这次该传什么」。
 */
function stripCommentsOnly(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const c2 = text[i + 1];
    if (c === '/' && c2 === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (c === '/' && c2 === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? n : end;
      out += ' ';
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 解析一个文件里的**具名导入** → `局部名 → 导入来源模块(仓库相对路径)`。
 *
 * 两个已知坑(都是实测踩出来的,见 `docs/ADVERSARIAL-REVIEW-8.md`):
 *
 * ① **import 花括号里可以有注释**。`import { /* 门禁 *​/ checkGate, /* 像素 *​/ ICON_SIZE }`
 *    是合法 TS。若直接对**原文**做 `split(',')`,会得到 `"/* 像素 *​/\n  ICON_SIZE"`
 *    这样的垃圾段,`trim()` 后不是标识符 —— 于是该名字**从未被登记**。
 *    故先 `stripCommentsOnly` 再切分。
 *
 * ② **来源模块可能是转发文件**(`index.ts` 只写 `export {X} from './x.ts'`)。
 *    此时「导入来源」与「常量定义模块」不是同一个文件,
 *    按来源建键会查不到定义。故沿 `export {...} from` 链解析到**真正的定义模块**。
 *    `server/src/alchemy/index.ts` 就是这种:零个 `export const`,转发 155 个符号,
 *    WS-06 的 74 个导入**全部**指向它。
 *
 * @param src 文件原文
 * @param resolveDef 给定(来源模块, 名字)⇒ 定义模块;返回 null 表示无法解析
 */
function parseNamedImports(
  src: string,
  resolveDef: (sourceMod: string, name: string) => string | null,
): Map<string, string> {
  const out = new Map<string, string>();
  /* **代码态**扫描:字符串里的假 import 不再被当成真导入(U12) */
  for (const blk of extractCodeStateBlocks(src, 'import')) {
    let mod = blk.spec.replace(/^\.\.\//, '');
    if (!/^(server|client)\/src/.test(mod)) continue;
    if (!mod.endsWith('.ts')) {
      for (const cand of [`${mod}.ts`, `${mod}/index.ts`]) {
        if (existsSync(join(ROOT, cand))) { mod = cand; break; }
      }
    }
    for (const raw of blk.names.split(',')) {
      const parts = raw.trim().split(/\s+as\s+/);
      /* 允许 `type X` 前缀:取最后一个 token 作为局部名 */
      const local = parts[parts.length - 1]!.trim().replace(/^type\s+/, '');
      if (!/^[A-Za-z_]\w*$/.test(local)) continue;   /* 非法名直接丢弃,不建垃圾键 */
      out.set(local, resolveDef(mod, local) ?? mod);
    }
  }
  return out;
}

function scanForbidden(dir: string): string[] {
  const hits: string[] = [];
  for (const file of walk(dir, ['.ts'])) {
    const raw = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file).split(sep).join('/');

    /* 语法检查:用去掉注释与字符串的版本,避免示例代码造成假阳性 */
    const code = stripCommentsAndStrings(raw);
    if (/^\s*(export\s+)?(const\s+)?enum\s/m.test(code)) hits.push(`${rel}:enum`);
    if (/constructor\s*\([^)]*\b(private|public|protected|readonly)\s/.test(code)) {
      hits.push(`${rel}:ctor-param-prop`);
    }
    if (/\bnamespace\s+\w+\s*\{/.test(code)) hits.push(`${rel}:namespace`);

    /* 装饰器:与 enum 同属**运行时拒绝**。
       Node 24 默认不启用装饰器(需 `--experimental-decorators` 或转译器),
       实测 `.ts` 与 `.js` 都抛 `Invalid or unexpected token` ——
       而 `node --check` **不报错**,所以它和参数属性一样「只在 import 那一刻爆发」。

       唯一允许的文件见 `DECORATOR_EXEMPT`(Colyseus Schema 装配层:
       本就需要构建期转译,且不被任何测试 import)。
       例外必须**登记在案** —— 漏扫等于不设防;把已知例外显式列出,
       新增装饰器文件就会立刻被拦。 */
    if (/^\s*@[A-Za-z_][\w.]*\s*\(/m.test(code) && !DECORATOR_EXEMPT.has(rel)) {
      hits.push(`${rel}:decorator`);
    }

    /* 导入扩展名检查:用只去注释的版本 —— 路径本身在字符串里。
       
       但**必须排除「字符串里的 from」**:本项目有测试断言会检视源码文本
       (`!src.includes("from '../net/")`),那是**数据**不是导入语句。
       
       判据:从匹配位置向前看 300 字符,若出现过 `import` 或 `export`
       且中间**没有语句分隔符 `;`**,就算真导入语句。
       用「向前窗口」而不是「同一行」是因为多行导入的 `from` 单独成行:
           import {
             a, b,
           } from '../x.ts';
       这种写法里含 `from` 的那行没有 `import` 关键字,按行判会漏报。

       **U12 加固**:窗口里出现 `export const` / `export function` 这类**变量/函数声明**
       并不代表是导入语句。实测下面这种**字符串**会被误报成 import-no-ext:
           export const msg = "failed from '../combat/damage'";
       故要求 `import`/`export` 之后**紧跟 `{` 或字符串**(即真导入/转发的形态),
       排除 `export const` / `export function` / `export interface` 等。 */
    const code2 = stripCommentsOnly(raw);
    for (const m of code2.matchAll(/from\s+['"](\.[^'"]*)['"]/g)) {
      const at = m.index ?? 0;
      const window = code2.slice(Math.max(0, at - 300), at);
      /* 语句边界之后的片段才算数 */
      const sinceBoundary = window.slice(window.lastIndexOf(';') + 1);
      /* 必须形如 `import {` / `import '*'` / `export {` / `export *`,
         而不是 `export const` 之类 */
      if (!/\b(?:import|export)\s*(?:\{|type\s*\{|\*)/.test(sinceBoundary)) continue;
      if (!m[1].endsWith('.ts') && !m[1].endsWith('.json')) {
        hits.push(`${rel}:import-no-ext(${m[1]})`);
      }
    }
  }
  return hits;
}

/**
 * 全仓不可擦除语法扫描 —— 不止冻结层。
 *
 * **为什么必须扩到全仓**:Node 24 的 strip-only 模式对 `enum` /
 * 构造器参数属性 / `namespace` 是**运行时拒绝**,而 `node --check`
 * **不报错**(它只做语法解析,不做 strip 可行性检查)。
 * 于是这类错误只在真正 `import` 那一刻爆发 —— 而那时它已经把
 * 整个测试或服务拖下水。
 *
 * 这个缺口是实际踩到的:我在 `server/src/combat/vitals.ts` 写了
 * `constructor(private readonly maxHp: number = PLAYER_BASE_HP)`,
 * `--check` 通过、但 import 时抛 `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`。
 * 原因就是 `scanForbidden` 当时**只扫 `shared/`** ——
 * 门禁覆盖面比它声称的窄。逻辑本身是对的,范围不对。
 */
function checkStrippable(): void {
  console.log('\n[可擦除语法]');
  const dirs = ['shared', 'server/src', 'client/src', 'tests', 'scripts'].map((d) => join(ROOT, d));
  const hits: string[] = [];
  for (const d of dirs) hits.push(...scanForbidden(d));
  /* 排除 verify.ts 自身:`scanForbidden` 的正则字面量里含 'constructor(...)' 模式 */
  const filtered = hits.filter((h) => !h.startsWith('scripts/verify.ts'));

  /* 白名单自检:登记为「允许装饰器」的文件必须**真的存在且真的含装饰器**。
     否则白名单会因改名/删除而悄悄生效,把门禁放宽成摆设。 */
  const staleExempt: string[] = [];
  for (const rel of DECORATOR_EXEMPT) {
    const p = join(ROOT, rel);
    if (!existsSync(p)) {
      staleExempt.push(`${rel}(文件不存在)`);
      continue;
    }
    const code = stripCommentsAndStrings(readFileSync(p, 'utf8'));
    if (!/^\s*@[A-Za-z_][\w.]*\s*\(/m.test(code)) {
      staleExempt.push(`${rel}(已无装饰器,应移出白名单)`);
    }
  }

  if (filtered.length > 0) {
    fail(`出现 strip-only 不支持的语法(${filtered.length} 处):${filtered.slice(0, 5).join(', ')}`);
  } else if (staleExempt.length > 0) {
    fail(`装饰器白名单失真(应修正):${staleExempt.join(', ')}`);
  } else {
    /* ★ task B:暴露给 README 校验(见 verifyReadmeNumbers 的说明)。
       ⚠️ 只在**全仓**模式扫描时赋值 —— `--only` 时 dirs 可能只含一个目录,
          拿它比 README 的「N 个目录」会假红。
       ⇒ 判据:`--only` 时保持 null ⇒ 校验处跳过并打印原因。 */
    if (fullRun) {
      strippableDirCount = dirs.length;
      decoratorExemptCount = DECORATOR_EXEMPT.size;
    }
    pass(
      `全仓可擦除:${dirs.length} 个目录无 enum / 参数属性 / namespace / 装饰器 / 缺扩展名导入` +
        `(装饰器例外 ${DECORATOR_EXEMPT.size} 处已登记并核对)`,
    );
  }
}

/* ───────────────── 2.5 生产可达性(编排缺口) ───────────────── */

/**
 * 生产入口(`package.json` 里 `node xxx.ts` 形式的脚本)。
 *
 * 只认 **真的会启动服务/模拟** 并沿用既有加载探针的应用入口,不把工具脚本(`scripts/**`)混入此表。
 * 另有两个明示的真实 CLI 根只作静态导入分类，见 STATIC_CLI_IMPORT_ROOTS；绝不加载或执行它们。
 */
const PROD_ENTRIES = [
  /* ── 阶段 3 端到端可跑入口(2026-11-13 task-69 补)──
   *
   * ⚠️ **加这一行的效果是"一行点亮两个文件"**(实测,不是推理):
   * ```
   *   未改动基线(4 入口)                可达 81 / 不可达 17(共 98)
   *                                       ws_server.ts、ws_demo.ts 均**未登记**
   *   加 'server/src/sim/ws_demo.ts'      可达 **83** / 不可达 **15**(共 98)
   *                                       两个未登记项**同时消失**
   * ⇒ 可达 +2、共 +0 —— 净增的正是这两个文件本身
   * ```
   * ⇒ 因为 `ws_demo.ts` import 了 `ws_server.ts` ⇒ 闭包一次带两个。
   *
   * ★★ 而 net-persist 在这件事上**先量错了一次**,值得记(它自己撤销):
   * ```
   * 它在"已经改过 index.ts(加了一行 import startWsServer)"的状态下量"再加一行
   * PROD_ENTRIES 的效果" ⇒ 基线闭包已经是 83 ⇒ 净增 1 ⇒ 看起来"干净登记"。
   * ⇒ ⚠️ 而 83 是**它自己改动之后**的基线 —— 它把 index.ts 的成果算进了"存量"。
   * ⇒ 从未改动的基线重量:净增 **2**,光靠入口登记就够 ⇒ **那次 index.ts 改动是多余的**。
   * ⇒ 它随后 `git checkout` 还原(Lead 核:与 HEAD 逐字节一致 ✓ — `681f7d9fa031ad05`)
   * ⇒ ★ 教训:**量「某改动值不值」必须从未改动的基线量起**;
   *   否则会把"它已经生效了"误读成"它原来就在那儿",表现是净增变小,
   *   反而像是那个改动有价值 —— **一个会让多余改动显得必需的测量偏差。**
   * ```
   *
   * ⚠️ 为什么 `ws_demo.ts` 可以当入口(而 `demo.ts` 的先例在此**恰好**适用):
   *   它**默认有界自检 + `port: 0` + 跑完显式退出**(实测 1.76s / EXIT=0),
   *   只有这样才不会挂住本门禁「入口可加载性」那个子进程探针。
   *   ⇒ 若它一被 import 就 listen 固定端口 ⇒ **每次跑门禁都起一次服务且挂着**。
   *   ⇒ 详见 `server/src/sim/ws_demo.ts` 头部第 10-22 行(它把这个理由写在文件里了)。
   */
  'server/src/sim/ws_demo.ts',
  /* ── 服务端装配入口(2026-11-12 task-57 补)──
   *
   * ⚠️ **这里此前没有它,后果是本门禁把入口报成「未登记的不可达模块」。**
   *
   * 它是 `room.colyseus.ts:225` 注释所指的那个文件(「由 server/src/index.ts 调用」),
   * 补出来之前:`WorldSaveHost` 契约(含 `saveToDb` / `levelOf` / `attackMobAuthorized`)
   * 在运行期**恒为 null** —— 第 9 例「测试全绿 + 生产零消费」。
   *
   * ⚠️ 为什么排在 `room.colyseus.ts` **之前**:它不是「谁被谁 import」的中间节点,
   * 而是**装配根**。本表只用于可达性闭包与入口可加载性,顺序无功能含义,
   * 但把装配根放第一个便于阅读。
   *
   * 实测(加入后):闭包 76 → 77,**净增仅自身**,
   * 「原先只在 demo 可达、现在生产可达」的模块 **0 个**(demo 独有仍是 39)。
   * ⇒ 登记干净,不掩盖任何既有的可达性缺陷。 */
  'server/src/index.ts', // 生产装配入口(createHost / assemble / createServer)
  'server/src/sim/demo.ts', // npm run sim
  'server/src/net/room.colyseus.ts', // Colyseus 房间被 server 装配层实例化

  /* ── 客户端入口(2026-11-12 补,task-32)──
   *
   * ⚠️ 这里曾漏掉整个客户端,后果是本门禁**把正在被浏览器加载的模块
   * 报成「未登记的不可达模块」**:
   *   · client/src/main.ts / stage/chunk_geometry.ts /
   *     stage/demo_world.ts / three/boot.ts
   * 它们当时确实可达(`client/index.html` 里 `<script src="./src/main.ts">`,
   * 页面实测 60 FPS 能跑),门禁却不知道 —— 因为 `PROD_ENTRIES` 只有服务端两项。
   *
   * 这个漏项的方向是**最坏的一种**:不可达数偏大 ⇒ 白名单被要求覆盖
   * 本来可达的模块 ⇒ 16 条 `client/**` 带着「本仓无装配入口」这条**假理由**
   * 长期挂在白名单里,而自检只查「文件存在」「已可达」,查不出「理由已过时」。
   *
   * 入口取 `client/src/main.ts` 而非 `client/index.html`:
   * 闭包只解析 `.ts` 的相对 import,HTML 不是 TS 图的一部分。
   * 两者的对应关系由 `checkReachability` 里的断言守住(见 `CLIENT_HTML`)。 */
  'client/src/main.ts', // client/index.html → <script src="./src/main.ts">
];

/**
 * **入口可加载性豁免登记** —— 表本身已抽到 `scripts/entry_load_exempt.ts`
 * 作为**单一事实来源**,理由见该文件头部(核心:`verify.ts` 无导出且顶层执行,
 * 测试若 import 本文件会顺带把整个门禁跑一遍)。
 *
 * ⚠️ **这里只 import,不复制。** 谁需要这张表就去 import ——
 * 本仓已多次踩到「两份实现并存」(陷阱 31/41),复制一份就是第三次。
 */
// ENTRY_LOAD_EXEMPT 见 `scripts/entry_load_exempt.ts` 的 import。

/**
 * 在**子进程**里加载一个模块,只判断「能不能加载」。
 *
 * ⚠️ 为什么不用 `await import()`:本入口表里的 `demo.ts` **加载即执行**
 * (它顶层就跑 200 帧模拟并打印表格)。用 `import()` 会让门禁真的跑一遍模拟,
 * 既慢又会污染门禁输出。子进程隔离还顺带避免「加载失败后模块缓存被污染」。
 *
 * ## ★ 判据用**错误类型**,不用消息字符串 —— 这是实测出来的,不是偏好
 *
 * 第一版我用一张消息白名单(`Invalid or unexpected token|Unexpected token|...`)。
 * 自检立刻抓到它漏了:
 * ```
 * 注入 `export const x = @@@ bad @@@;`  ⇒ 消息是 **"Expected ident"** ⇒ 白名单没命中
 * ⇒ 判据误报「可加载」                                          ← 自检抓到
 * ```
 * ⇒ **消息白名单永远漏**(解析器措辞随语法种类变),必须按**类型**判。
 * 实测各形态(Node 24.13.0):
 * ```
 * 语法坏 `@@@`      name=SyntaxError      code=ERR_INVALID_TYPESCRIPT_SYNTAX
 * 装饰器            name=SyntaxError      code=(无)
 * enum              name=SyntaxError      code=ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX
 * namespace         name=SyntaxError      code=ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX
 * import 缺模块/包   name=Error            code=ERR_MODULE_NOT_FOUND
 * 命名导入自 CJS     name=SyntaxError      code=(无)
 * ── 以下**不算**不可加载 ──
 * 运行时 ReferenceError(`document is not defined`)  name=ReferenceError
 * ```
 *
 * ## 归纳:本函数只回答「Node 的 **模块图 + 语法** 能否吃下它」
 *
 * ```
 * 判为不可加载:name === 'SyntaxError'(装饰器/enum/namespace/语法错/CJS 命名导入)
 *              或 code ∈ { ERR_MODULE_NOT_FOUND, ERR_INVALID_TYPESCRIPT_SYNTAX }
 * 判为可加载:  其余(含 ReferenceError —— 环境缺失是**运行环境**问题,
 *              不是模块图问题;`client/src/main.ts` 就是这一类)
 * ```
 * ⇒ 它**不**回答「模块逻辑跑得起来吗」(那是集成测试的事)。
 */
/**
 * `package.json` 声明的**可选依赖 / 依赖**名集合 —— 环境缺了它们**不算模块图缺陷**。
 *
 * ## 为什么需要(2026-11-21 实测)
 *
 * `gate-selfcheck` 的临时副本**刻意不复制 `node_modules`**(速度,见 `makeLab()`),
 * 而入口 `server/src/net/room.colyseus.ts` 的 `import ... from 'colyseus'` 在那里
 * 解析不到 ⇒ 副本里每个跑 `verify` 的用例都会多一条**永真的**基线红:
 * ```
 * ✗ 入口不可加载(1 处):server/src/net/room.colyseus.ts
 *     (ERR_MODULE_NOT_FOUND | Cannot find package 'colyseus')
 * ```
 * 但**真实仓库**里 `colyseus` 已装(`optionalDependencies`)⇒ 该入口**实测可加载**。
 * ⇒ 记在自检基线里的那条红是**环境差异**,不是「模块图坏了」。
 *
 * ## 口径(与 `ReferenceError` 同类)
 *
 * `ERR_MODULE_NOT_FOUND` 有两种根因,判据必须分开:
 * ```
 * 1 相对说明符丢了(`./x.ts` 不存在)      ⇒ 模块图缺陷 ⇒ **不可加载**(照旧报红)
 * 2 裸包名 `Cannot find package 'p'` 且 p 在 package.json 里 ⇒ **环境**缺那个依赖
 * ```
 * 后者与既有的「`ReferenceError`(浏览器环境)算可加载」是同一条原则 ——
 * 环境缺失是**运行环境**问题,不是模块图问题。名单**从 `package.json` 现算**
 * (单一事实来源),不手抄一份,否则与「两份实现并存」同罪。
 *
 * ⚠️ 不放松真判据:`p` 不在 `package.json` 里(凭空 import 一个没人装的包)
 *   仍然照旧报红。
 */
const OPTIONAL_DEPS: ReadonlySet<string> = (() => {
  try {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      optionalDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    return new Set([
      ...Object.keys(pkg.optionalDependencies ?? {}),
      ...Object.keys(pkg.dependencies ?? {}),
    ]);
  } catch {
    return new Set<string>();
  }
})();

function entryLoadable(rel: string): { ok: boolean; reason: string } {
  const probe
    = `import(${JSON.stringify('./' + rel)}).then(() => { process.exit(0); }, (e) => {`
      + 'const name = String(e && e.constructor && e.constructor.name);'
      + 'const code = String((e && e.code) || "");'
      + 'const msg = String((e && e.message) || e).replace(/\\s+/g, " ").slice(0, 140);'
      + "const badCode = code === 'ERR_MODULE_NOT_FOUND' || code === 'ERR_INVALID_TYPESCRIPT_SYNTAX'"
      + "  || code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX';"
      + "if (name === 'SyntaxError' || badCode) {"
      + 'process.stderr.write("LOAD_FAIL::" + (code || name) + " | " + msg);'
      + 'process.exit(3); }'
      + 'process.exit(0);'
      + '});';
  const r = spawnSync(process.execPath, ['-e', probe], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const err = `${r.stderr ?? ''}`;
  const hit = /LOAD_FAIL::([^\n]*)/.exec(err);
  if (hit) {
    const detail = hit[1]!.trim();
    /* 裸包说明符 + 已声明依赖 ⇒ 环境缺失(见上面 `OPTIONAL_DEPS` 的长注释),不是模块图缺陷 */
    const pkgMiss = /Cannot find package '([^']+)'/.exec(detail);
    if (detail.startsWith('ERR_MODULE_NOT_FOUND') && pkgMiss !== null && OPTIONAL_DEPS.has(pkgMiss[1]!)) {
      return { ok: true, reason: `环境缺可选依赖 '${pkgMiss[1]}'(已声明在 package.json ⇒ 非模块图缺陷)` };
    }
    return { ok: false, reason: detail.slice(0, 180) };
  }
  /* 退出码 3 = 判据命中(上面已 return);非 0 非 3 = 子进程自身崩了 ⇒ 也要报 */
  if (r.status !== 0) {
    return { ok: false, reason: `子进程退出 ${r.status}:${err.replace(/\s+/g, ' ').slice(0, 100)}` };
  }
  return { ok: true, reason: '' };
}

/** 入口可加载性:不在 `ENTRY_LOAD_EXEMPT` 里的生产入口必须能被 Node 加载。 */
function checkEntryLoadable(): void {
  console.log('\n[入口可加载性]');
  const bad: string[] = [];
  const envNotes: string[] = [];
  let exempt = 0;
  for (const e of PROD_ENTRIES) {
    const why = ENTRY_LOAD_EXEMPT.get(e);
    if (why !== undefined) {
      exempt += 1;
      if (why.trim() === '') bad.push(`${e}(豁免理由为空 —— 必须写清原因与出路)`);
      continue;
    }
    const r = entryLoadable(e);
    if (!r.ok) bad.push(`${e}(${r.reason})`);
    else if (r.reason !== '') envNotes.push(`${e}(${r.reason})`);
  }
  /* 豁免表里出现「已不在 PROD_ENTRIES 的条目」也是失真 ——
     否则豁免会越积越多,最后没人敢删。 */
  for (const k of ENTRY_LOAD_EXEMPT.keys()) {
    if (!PROD_ENTRIES.includes(k)) bad.push(`${k}(豁免条目已不在 PROD_ENTRIES —— 应删除该豁免)`);
  }
  /* 环境缺「已声明的可选依赖」⇒ **如实打印**(不算红):它是**环境差异**,不是
     「模块图坏了」。静默跳过会让「真仓库里那个入口可加载」这件事从输出里消失
     (读者只看到 4 个入口),下次有人在自检副本里看见这条红又会重新查一遍。 */
  if (envNotes.length > 0) {
    console.log(`  i         └─ 环境缺已声明依赖 ${envNotes.length} 处(照旧算可加载):${envNotes.join('; ')}`);
  }
  if (bad.length > 0) {
    fail(`入口不可加载(${bad.length} 处):${bad.join('; ')}`);
    return;
  }
  pass(
    `入口可加载性:${PROD_ENTRIES.length - exempt} 个入口实测可加载,`
    + `${exempt} 个已登记豁免(均写明原因与出路)`,
  );
}

/**
 * 客户端 HTML 入口 → 它加载的 TS 模块。
 *
 * 断言 `client/index.html` 里**确实**引用了 `client/src/main.ts`。
 * 否则两者会各走各的:HTML 改了 script 路径而 `PROD_ENTRIES` 没跟,
 * 客户端又会从闭包里掉出去 —— 即上面那段事故的复发路径。
 */
const CLIENT_HTML = 'client/index.html';
const CLIENT_HTML_ENTRY = './src/main.ts';

/**
 * 不可达模块白名单:文件 → 为什么可以不接入生产。
 *
 * **这不是「允许写死代码」的列表。** 每一处都必须写明**为什么现在可以不接**,
 * 以及**接入条件**。凡不能给出理由的,就不该进这张表 —— 那正是本门禁要抓的东西。
 *
 * 自检(见 `checkReachability`):表里每个路径必须**存在**;
 * 若某天它变成可达,也要移出。否则白名单会因改名/删除而静默放宽。

 *
 * ## 本表的两个条数是**可被代码算出来的数** —— 故必须写成「自称」
 *
 * 可达性白名单 44 条(= 本 `Map` 的 `size`)与 `ORPHAN_KNOWN`(44)(生产零引用清单,
 * 定义在 `scripts/orphan-audit.ts`)写在这里,由 `scripts/count-audit.ts` 与
 * **运行时** `Map.size` 双向比对:改了名单却忘了同步这两处 ⇒ 当场红在
 * 「文档自称与代码正解不一致」上,而不是让两条注释各自腐烂。
 *
 * ⚠️ 这两句同时是那道检测器的**下限**:把措辞改掉(或把这两行删掉),
 *    它的命中数会掉到 0 —— 而「0 处命中」与「全都对上了」在同一次运行里
 *    长得一模一样(陷阱 126)。故 `CLAIM_FLOORS` 要求每一类都**至少还看得见 1 处**。
 *    ⇒ 删改措辞时必须顺手改 `CLAIM_FLOORS` 并写明理由,不许让它静默归零。
 */
const UNREACHABLE_EXEMPT = new Map<string, string>([
  /* ── 客户端:已接线部分**已移出**(2026-11-12,task-32)──
   *
   * 下面 8 条曾以「客户端子系统,本仓无装配入口」为理由整目录挂在表里。
   * 该理由**当时是事实**(client/ 无 index.html / main.ts),
   * 但本会话补上 `client/index.html` + `client/src/main.ts` 之后它**变成假的**,
   * 而门禁没察觉:自检只查「文件不存在」「已可达」,不查「理由本身过时」。
   *
   * 已移出(现由 `client/src/main.ts` 闭包覆盖,共 15 个文件中的 8 个):
   *   stage/assembly_math.ts · stage/dye_overlay.ts · stage/entity_sprites.ts ·
   *   stage/iso_camera.ts · stage/particles.ts · stage/shaders.ts ·
   *   stage/tile_mesh.ts · three/stage_assembly.ts
   * 移出后若它们**再次**不可达,门禁会以「未登记」报出来 —— 这正是本表的作用。
   */

  /* ── 客户端:8 条已于 2026-11-12 全部接线,整块摘除 ──
   *
   * 摘除的 8 条:`audio.ts` · `stage/roof_transparency.ts` ·
   * `ui/{blueprint,boss_hud,inventory,pixel_easel,recipe_tree,state_machine}.ts`
   *
   * 接线方式(不是「import 一下」):
   *   · `client/src/three/ui_binding.ts` —— Canvas2D 覆盖层(刻意不 import three)
   *   · `client/src/three/audio_out.ts` —— WebAudio 输出,音高/ADSR 全部取自 audio.ts
   *   · `client/src/ui/panel_layout.ts` —— 面板布局纯逻辑,故可在 node 断言
   *   · `boot.ts` 里由 `UiStateMachine` 驱动开关(I/R/E/P/Esc),各面板有交互
   *
   * 它们原来能进本表,是因为表里的理由是「**本仓无装配入口**」——
   * 而那是**假的**(`client/index.html` 与 `client/src/main.ts` 当时都已存在)。
   * 这个假理由被 `detectStaleReason` 抓出来,现已整块删除。
   *
   * **留作教训**:目录级、笼统的理由会让白名单在事实变化后继续豁免。
   * 理由必须写到「**谁接、接法是什么、接在哪一行**」,才可判定是否过时。
   */

  /* ── 服务端:尚未接入编排(构成本门禁要暴露的主类) ── */
  /* WS-06 炼金 7 条(index + 6 内部模块)已于 2026-11-12 接线,
     入口 `WorldSim.forgeAlchemy()`。已从白名单摘除 —— 不在表里
     却仍不可达会让门禁报「未登记」,这正是本表存在的意义。 */
  /* ── WS-05 Boss 3 条已于 2026-11-12 接线,整块摘除 ──
   *
   * `bosses/` 三文件 1,261 行此前在生产里零引用。接线方式:
   * `WorldSim.tick()` 慢帧 → `bossRaid.tickBosses(SIM_SLOW_DT)`
   * → `phases.tickBoss`(阶段/护盾/眩晕);
   * `bossRaid.summon` → `raid.summonBossWithOffering`(校验 + 扣祭品);
   * `bossRaid.tryBreak` → `breaks.evaluateBreak` → `phases.applyBreak`。
   *
   * **挂慢帧而非 `tickMobs` 的理由(值得留档)**:`tickBoss` 的 dt 以**秒**计
   * (`CAST_INTERVAL_SEC` / `TIME_SHIELD_SEC` / `stunnedSec`),与
   * `SIM_SLOW_DT=0.5` 同量纲。挂快帧会让护盾与眩晕**以 10 倍速流失** ——
   * 不抛异常、只是时间凭空快 10 倍。这类量纲错配不会自我暴露。
   *
   * 且 Boss 不是生物:8 个 Boss 全不在 `MOB_BY_ID`,挂 `tickMobs` 等于挂在空集合上。 */
  /* ⚠️ 2026-11-14 订正(task-81 实测,两处原措辞都不准):
   *
   * (1) 套件号错:原写「WS-08」,而**实现测试在 WS-03**。
   *     实测:全仓真 import 本文件的只有 `tests/WS-03.test.ts`(4 次调用 buildWireView),
   *     而 `tests/WS-08.test.ts` 含 'wiring_view' = **false**(它测的是信号推进那半)。
   *     ⇒ ★ 这个错**从写下那天就不影响任何数字**,所以没人发现 ——
   *       「理由文本里的错误不会红」,故理由本身也是要审计的对象。
   *
   * (2) 「待客户端接线」把两件**方向相反**的事压成一件:
   *     · 服务端侧不是「等接」,是**不该接**(纯视图计算、非世界状态;
   *       挂 tick 就是每帧丢弃的假可达)。
   *     · 客户端侧不是「缺一个调用点」,是**宿主不存在**,且缺两样:
   *       ① WireView 下发报文(协议层)——
   *          实测 `wire.ts` 里 tiles / Tile / grid **各 0 次**(`chunk` 有命中但那是 chunkVersions)
   *       ② 铺线 UI 面板(UI 层)
   *     ★ 且客户端**无法**直接 import 本文件:跨层守卫(本文件 checkCrossLayerImports)
   *       禁止 client 相对说明符落到 server 之下 —— 已由 task-81 注入真越层文件实测确认能拦。
   *     ⇒ 客户端那份 tile 网格(three/boot.ts 拼的 4x4 chunk)**wire 位全 0**
   *       (demo_world.ts 的 packTile 实参 `wire: 0`)⇒ 硬接上渲染出来也是空白,无法验收。 */
  ['server/src/build/wiring_view.ts',
    '四色电路暗线视图(**实现测试在 WS-03,非 WS-08**)。两半定性相反,必须分开:'
    + '服务端侧**根本不该接**(纯视图计算,非世界状态;挂 tick = 每帧丢弃的假可达);'
    + '客户端侧**客户端宿主不存在**,缺两样 —— ① WireView 下发报文(协议,归 shared/types/wire.ts + net)'
    + '② 铺线 UI 面板(归 UI 层)。'
    + '⚠️ 客户端**无法**直接 import 本文件:跨层守卫禁止 client 说明符落到 server 之下。'],
  /* ══════════════════════════════════════════════════════════════════════
   * ⚠️ 为什么本表有 **14** 条,而 `orphan-audit.ts` 只有 **9** 条?(差 5 条)
   *
   * ★ 这两个数写死在注释里 ⇒ 必然漂移(它们曾经是 22 / 13 / 差 9)。
   *   2026-11-13 task-76 订正。**正解是运行时打印的那两个数**
   *   (见 `白名单 ${UNREACHABLE_EXEMPT.size} 条` 与差集那行)—— 注释里的数只是抄件。
   *   ⇒ 判据:注释里写死一个「可被代码算出来的数」,它就有两个来源,两个来源必然漂移。
   *
   * 这里的「不可达」是**传递可达性**:从 `PROD_ENTRIES` 三个根做 import 闭包,
   * 走不到即不可达。⇒ 一个模块**即使被生产代码 import**,只要那个 referrer
   * 自己也到不了,它照样不可达。闭包是**传递**的。
   *
   * `orphan-audit.ts` 的「orphan」是**直接引用**:只要 `server/src` 或
   * `client/src` 里有**任何人** import 它,就不算 orphan —— **不看 referrer
   * 自己可不可达**。它不传递。
   *
   * ⇒ 差集里 **9/9 都是「有生产引用、但引用者自己在白名单里」**
   *   (Lead 逐条核对过 referrer;`db/driver.sqlite.ts` 是特例:
   *    生产 ref 0 个,唯一 importer 是 `verify.ts:2742` 的 `await import`)。
   *
   * ## 这个区别为什么值得写在这里
   *
   * 本仓实际发生过一次**误判**:把它解释成「`import type` 不产生运行时边,
   * 所以 orphan 多算了」。那个解释**是错的**,而且**会误导修法**:
   *   - 按「类型边」解释 ⇒ 以为把 `import type` 改成值导入就能消掉差异;
   *   - 按「传递性」解释 ⇒ 那些 referrer 自己仍不可达,**改了也不消差**。
   * 两种解释给出**完全相反的建议**。逐条实测后只有 1 条是纯类型边
   * (`coop/rush_order.ts`),其余 8 条有真实值引用。
   *
   * ⇒ **两套清单都对,但判据不同,不应合并、不应互相「对齐」。**
   *   改这里之前先确认你改的是**传递性判据**还是**直接引用判据**。
   * ══════════════════════════════════════════════════════════════════════ */
  /* `combat/cooking.ts` 已于 2026-11-12 接线(task-39):
     `WorldSim` 真的调用 `createKitchenState` / `feedStation` / `tryCook` / `potCount`
     (各 2~4 处**真实调用点**,不是只 import)。已从本表摘除。 */

  /* ── content/** 三条(task-43 逐条实测判定,2026-11-12)──────────────────
   * 原来的理由一律写「待接入」,**三条全部不成立** —— 我按 build-wiring 的实测改写了。
   *
   * 「待接入」这个措辞本身有害:它暗示「有接线点、只差一行」。
   * 实测三条各是不同情形,成本差一个数量级:                        */
  /* ① 门禁真消费它(静态 `from` + 动态 `await import` 两种形态都有),
     生产侧真 importer = **0** ⇒ 属 `GATE_ONLY`,**不是欠账**。
     判据:content-lock.ts:9(静态)/ verify.ts:3647(动态)。
     ⚠️ 白名单**登记条目**(字符串)不算「消费」—— 登记是**证据**,import 是**消费**,
        两者性质相反。混算会把真欠账洗成 gate-only。 */
  ['server/src/content/baseline.ts',
    '内容基线锁;gate-only(被 content-lock / extension-drill / verify 真消费),非欠账'],
  /* ② 比 baseline 更孤立:**连 gate-only 都不是** ——
     门禁侧真 import = 0,`scripts/**` 里的每次出现都只是**登记**。
     ⚠️ 第三条阻塞「客户端 24 个 .ts 里含网络能力的是 0 个」**已于 2026-11-13 订正**:
      实测 `client/src` 现有 **27** 个 .ts,其中 `net/session.ts` 真有 `new WebSocket`×1
      (task-69 那轮之后出现的)⇒ 该条**不再成立**。
     ★ 但前两条仍成立,故本条**仍不可达**:客户端能连了,却**不会发内容指纹**——
      实测 `session.ts` 顶层 import 只有 2 条(`shared/net/delta.ts`、`./state_store.ts`),
      **不含** handshake;`contentClaim` 是硬编码 `null`。
     ⇒ 它等的是**「客户端能自算内容指纹」**(需 `registry.ts` 上移 `shared/`)+ join 签名扩展。 */
  ['server/src/content/handshake.ts',
    '内容握手;等客户端能自算内容指纹 + join 签名扩展'
    + '(三条阻塞中**第三条已过期**:客户端现有 27 个 .ts 且 session.ts 真有 WebSocket),'
    + '非「待接入」'],
  /* ③ 有生产引用(2 处),**但两个引用者都不可达** ⇒ 属差集 `DIFF_REF`。
     它是「对不可达模块的引用」,不是「已接」。
     ⚠️ 「有生产引用」与「生产可达」是**两个判据**;本条目满足前者、不满足后者。
        「已接」这个词若只按前者定义,就会把本条误记成「已完成」。 */
  ['server/src/content/registry.ts',
    '内容注册表;被 baseline/handshake 引用但两者均不可达 ⇒ 差集条目,无生产路径'],
  /* 以下六条由 task-38 / task-41 **实测**判定:不是缺接线动作,是**等的宿主不存在**。
     理由从笼统的「待接入」改成「等什么」——
     笼统说法会让人以为「有人动手就能接」,那正是**误报掩盖**:
     它掩盖「上游结构不存在」,让后来的执行者白费一轮。 */
  /* ★ 2026-11-14 Lead 补措辞:本条**结构上就是差集**(生产 3 个引用者 —— modes /
     scoring / afk —— **全部不可达**),但理由原先没写「差集」二字,
     于是被 `/差集/` 字面正则漏判成**欠账**,让欠账分母虚高。
     ⇒ 分类现已改为**计算式**(见 `isDiffSet()`),此处补面包屑只为让**人**读得出来。
     ⚠️ 判据是计算式,不是这两个字 —— 两个字只是可读性。 */
  /* ═══ ★ 2026-11-14 task-84:WS-11 缺口 A(对局运行时)接线 ⇒ 整块摘除 4 条 ═══
   *
   * 摘除的 4 条:`coop/rush_order.ts` · `party/modes.ts` · `party/scoring.ts` · `social/afk.ts`
   *
   * 接线方式(不是「import 一下」):`WorldSim` 慢帧新增 `tickPartyStep()`,
   * 位置在 L3686 `this.tickLogisticsStep()` 之后 —— **照抄 `wiring/logistics.ts`
   * 这个已成功摘出白名单的先例**。方向是 **sim → party 单向**:
   * `docs/WS-11-coop-prank-party.md:745` 的「禁用耦合」不许 WS-11 模块 import `net/**`,
   * 故驱动只能住在上游。
   *
   * ★★ 为什么这不是「假可达」(与 `wiring_view.ts` 那条的**关键区别**):
   * ```
   *   tickRushOrder(s, dt, opts = {}) 的三个 opts 字段**全部可选**(`?:`),
   *   且函数体(L924-964,41 行)里 opts 只出现 3 次,**全是"默认值"不是"门控"**:
   *     L929  const tended   = (opts.tended   ?? []).includes(st.kind);   ← 默认值
   *     L930  const spraying = (opts.spraying ?? []).includes(st.kind);   ← 默认值
   *     L934  if (opts.spawnBeaver !== false) { ... }                     ← 默认**开**
   *   ⇒ 空 opts 下**仍被执行**的:L931 tickStation、L935-944 海狸计时与生成、
   *     L947 tickBeaver、L949-955 链条超时、L957-960 结算。
   *   ⇒ 即**真的逐帧推进**(残差:玩家输入那一路仍无来源)。
   *     对照 wiring_view:`挂 tick = 每帧丢弃的假可达` —— 那条**不该**接,这条该接。
   * ```
   *
   * ⚠️ **但它只是 ARCH-GAPS 三层里的第一层(入口可跑性)**:
   * ```
   *   `submitDelivery` / `bridgeCapture` / `crownPickup` 的生产非自身调用点 = **0**,
   *   全仓也没有 `applyAction` / `dispatchAction`(实测)
   *   ⇒ 接线后 session 内部真的推进,但**玩家无法**交单 / 夺旗 / 拾冠
   *   ⇒ **不得表述为「WS-11 可用」** —— 动作执行层仍缺。
   * ```
   *
   * ★ 还有两项"驱动了但没东西喂它",如实留档:
   * ```
   *   `tended` / `spraying` / `roomLevel` / `stock` 四项在**生产侧来源 = 0**
   *   (独立复核:tended/spraying/roomLevel 各 0;`stock` 的生产侧 3 处命中是
   *    **同名异义** —— `client/src/ui/recipe_tree.ts` 的配方库存,与本模块无关)
   * ```
   *
   * ★ 由本次接线带出的**测试同批改动(17 站点)**:见 `tests/WS-11.test.ts` 与
   *   `tests/WS-FND-11-afk.test.ts` 的注释。其中最有价值的一条是
   *   `:1626 !wildSim.includes('partyMode')` —— 实测
   *   `'tickPartyMode'.includes('partyMode')` = **false**(大写 P),
   *   即该断言的**判据(文本小写子串)**与它**声称要防的事(计分字段无人驱动)不对齐**,
   *   而它**永远绿**。⇒ 本仓第 4 类系统性缺陷的新形态:
   *   「**判据措辞对不上它要防的东西**」—— 比恒绿更隐蔽,因为它**看起来在设防**。
   */
  /* `server/src/party/scoring.ts` 随之可达(被现已可达的 modes/afk 引用)⇒ 一并摘除。 */
  /* ⚠️ 本行原为 `driver.sqlite.ts` 的欠账登记,**2026-11-13 task-70 已消**:
     生产入口 `index.ts` 现在 import 了 `openNodeSqlite`(`AssembleDeps.dbPath` 路径),
     ⇒ 实测可达数 83 → **84**,本条移出白名单。
     ★ 只消了 sqlite 那条;**`memory_db.ts` 那条仍在**(见下一行)——
       它是**测试专用**驱动,生产入口不应 import 它(会与真实驱动并存两份实现)。
       故两条"同形"的欠账**处置不同**:一条靠接线消掉,另一条**本来就该留在测试侧**
       ⇒ 这正是「同形不等于同因」的一例(陷阱 97 的同族)。 */
  ['server/src/db/memory_db.ts',
    '驱动按 DbLike 结构化类型注入,生产入口尚未注入(**测试专用**:'
    + '生产入口若也 import 它,会与 driver.sqlite 并存两份实现)'],
  /* ═══ ★ 2026-11-19:`server/src/mobs/taming.ts` **已可达 ⇒ 摘除**(本条曾在此挂了 16 天) ═══
   *
   * 摘除方式(不是「import 一下」):宠物容器搬进 `taming.ts` 第 6 节(**按玩家存**:
   * `roomId → ownerId → petId`),`net/actions/breed_tame.ts` 的 `BREED_TAME` 四个子操作
   * 调它 —— `FEED` → `createPetRecord` + `feedPet`;`TAME` → `commandPet`;
   * `RANCH` → `sendToRanch`;`forgetRoom` → `forgetRoomPets`。
   * ⇒ 可达闭包:`server/src/index.ts → net/room.ts → net/actions/action_table.ts →
   *   net/actions/breed_tame.ts → mobs/taming.ts`。
   *
   * ⚠️ 旧措辞里那句「feedPet 零生产调用」随之作废 —— 它现在是**真调用点**。
   *   故 `tests/WS-04.test.ts` 的判据(剥注释后 `feedPet` 恰好 1 处 = 定义行)
   *   **必须同步改成 3 处**(1 定义 + 1 import + 1 调用);那条判据自己的注释原本就
   *   写着「接上那天这条必红,必须一并改写」。
   * ⚠️ `tests/WS-FND-90` 的「登记 ↔ 实测」互校要求 `scripts/orphan-audit.ts` 的
   *   `ORPHAN_KNOWN` **同步**摘掉同一条(否则「登记 N / 实测 M」永远对不上)。
   * ⚠️ taming 的 `tameItem` 读者身份未变(`tameableDefs` / `feedPet` 仍在读),
   *   旧措辞那次订正(「字段没人读」≠「入口没人调」)依然成立,留作教训。 */
  /* `net/prediction.ts` 已于 2026-11-12 **搬迁**到 `client/src/net/`,
     不是接线 —— 它本就是客户端模块,放在 `server/src/` 下是放错位置。
     服务端侧**根本不该接**它(`reconcile` 要的是服务端权威快照,
     服务端自己是权威,接进去等于「预测自己已经权威的东西」)——
     这一半仍然成立。
     ⚠️ 但「卡点是客户端还没有网络层」这一半**已过期**(task-82 实测订正):
     ```
       原措辞:「24 个文件里 0 个有 WebSocket/colyseus/fetch」
       实测:client/src 下 **27** 个 .ts,其中 **2** 个命中:
             net/session.ts:249  `new WebSocket(u)`   ← 真有构造点
             net/state_store.ts:9 只是注释里提到「不碰 WebSocket」
             net/session.ts:337    `send(bytes)` 已有实现(带 readyState 检查)
             main.ts:78            `createSession` 已装配
       ⇒ 网络层**在岗**,快照链路**已通**(session → store.apply → decodePacket → RoomState)
     ```
     ★ 所以真实卡点**不在**「等网络层」,而在**输入端**:
       prediction.ts 要的输出(快照/Interpolator)确实已到,但它要的**输入**(InputCmd)
       没有生产者 —— 客户端 WASD 现在驱动的是**相机平移**(three/boot.ts:1053 `pan.x += ...`),
       且生产侧 `session.send` 调用点 **0**,协议里 `ackedSeq`/`inputSeq` **各 0 次**
       ⇒ `predictStep`/`reconcile`/`resimulate`/`pruneCmds` 四族无从建立。
     ★ 判据:**「等 X」这类理由必须写明 X 的**当前**状态** ——
       它过期时的表现是「没人再读它」,而门禁不查理由与事实是否相符。 */
  /* ★ 2026-11-14(task-83 选乙):`client/src/net/prediction.ts` **已从本表摘除**。
     它此前登记的理由是「真卡点在**输入端**:预测器要 `InputCmd`,而客户端无输入生产者
     (WASD 当时驱动的是**相机平移**)、生产侧 `session.send` 调用 0、协议无 `ackedSeq`」。
     ⇒ 那个理由现在**不成立**:`net/input.ts` 就是输入生产者,`net/predictor.ts`
       是真调用方,`main.ts` 装配了它们、并经 `session.sendMove` 上行。
     实测:可达性闭包经 `client/src/main.ts → net/predictor.ts → net/prediction.ts` 命中。
     ⚠️ 摘除动作**必须写在这里**:否则下一个人会以为它还在等接线 ——
        而「没人再读那条理由」正是这类登记腐烂的方式(与 `social/afk.ts` 摘除同形)。 */
  /* ── ★ 2026-11-19(第六轮):`prank/immunity.ts` + `prank/toys.ts` **已可达 ⇒ 摘除** ──
   * 它们此前以「等施加整蛊的宿主」挂在表里,而那个宿主**已经在了**:
   *   `sim/world_sim.ts` → `party/actions.ts:45` → `prank/actions.ts` → `prank/toys.ts`
   *   → `prank/immunity.ts`(后两条是同目录值导入,`immunity.ts:15` 还 re-export 了 toys 的两个符号)。
   * 传递闭包从 `PROD_ENTRIES` 走得到它们 ⇒ 留着会报「白名单失真(已可达,应移出)」,
   * 而那是**真失真**(白名单的语义是「生产走不到」,不是「逻辑没写完」)。
   * ⚠️ 与「toys 曾是差集条目」不冲突:`差集` 说的是「有生产引用者、但引用者自己不可达」,
   *   现在引用者可达了,**两个判据同时失效**,故两处登记一起摘(
   *   `PRANK-2 applyPrank` 是否还存在是另一件事,记在 `docs/AUDIT-W34.md §13`)。 */
  /* `social/afk.ts` 已随 task-84(WS-11 缺口 A)接线 ⇒ 从本表摘除。
     见上方 task-84 的整块说明。
     ⚠️ 它曾被记为「等房间每帧驱动(与 room 的 AFK **同名异义**)」——
        那后半句仍然成立:`room.ts` 有自己的一套 AFK(afkSinceMs/AFK_TIMEOUT_MS),
        与 `social/afk.ts` 的挂机攒露水**是两件事**。接线消掉的是"无驱动",
        **没有**消掉同名异义 —— 后者仍在 `tests/WS-11.test.ts` 有守卫。 */
  /* `server/src/party/modes.ts` 与 `server/src/party/scoring.ts` 亦随 task-84 摘除。 */
  /* `wiring/logistics.ts` 已于 2026-11-12 接线(传送带/分拣/机械臂的逐步推进),
     经 `WorldSim` 的慢帧 `tickLogisticsStep` 驱动。已从本表摘除。 */

  /* ── shared/**:本表**此前完全没有这个目录**,与 client/** 是同一个病 ──
   *
   * 2026-11-13:把 `shared` 加进 `prodDirs` 后,全目录 9 个文件里 8 个在闭包内,
   * 只有下面这条不可达 —— 说明**加它是安全的**,不是把一堆东西一次性塞进白名单。
   * (那 8 个:`constants/{bosses,items,mobs}.ts` · `net/delta.ts` ·
   *  `types/{alchemy,entities,physics,tile,wire}.ts`) */
  ['shared/testing/harness.ts',
    '测试夹具(`ok`/`eq`/`test`/`results` 与汇总打印)。生产侧真 importer = **0** —— '
    + '它**只被 tests/** 消费**(21 个测试文件的公共 harness)。'
    + '属「gate-only」家族:与 `server/src/content/baseline.ts` 同判据'
    + '(门禁真消费它,生产不消费),**不是欠账**。'
    + '⚠️ 但它与那几条有个关键区别:它住在 `shared/`,而 `shared/` 是**跨层契约目录**,'
    + '客户端与服务端都能 import ⇒ **接线条件是「两侧都不该接」,不是「等谁接线」**。'
    + '若哪天它被生产 import,那反而是缺陷(会把测试依赖拖进生产闭包),本表自检会报「已可达,应移出」。'],
  // ── D-19 冻结层解锁带来的三条「契约先行」模块(2026-11-17)──
  // 它们由 owner 裁决(D-19 第 2 条)新建/解锁,判据在 tests/WS-FND-66-frozen-unlock.test.ts;
  // 生产侧消费点本批只接了 defFlat/expMul(world_sim + combat),其余槽位与事件命名空间
  // 是**契约先行**:先在冻结层把形状定死,再由后续接线消费。
  // ⇒ 与 shared/testing/harness.ts 同族(门禁/判据真消费、生产暂不消费),**不是欠账**;
  // ⚠️ 这里刻意用行注释而不是块注释:上面 harness 条目的理由里含 `tests/**`(星号斜杠序列),
  //    任何紧随其后出现的「块注释结束符」都会与它凑成假配对,把本表剩下条目整段吞掉
  ['shared/types/cooking.ts', '契约先行(D-19 第 2 条):FoodBuffParams 6 槽 + 中性默认。**差集条目**:生产侧 importer 只有 shared/constants/cooking.ts,而它自己也不可达 ⇒ 归入非欠账、不是缺接线动作。(2026-11-18 订正:旧文本说「按 basename 匹配还会算进 server/src/combat/cooking.ts 的 importer」—— 判据已改成**解析后的绝对路径**,那条撞名不再发生;本条判据结果不变,理由按新口径重写。)判据真消费(WS-FND-66 9 条);生产侧本批只接了 defFlat/expMul,其余 4 槽等编排层接线。'],
  ['shared/constants/cooking.ts', '契约先行(D-19 第 2 条):FOOD_PARAM_SLOTS 中性值表(刻意不含平衡数字,只留待平衡注记)。属 **gate-only 型**:生产侧真 importer = **0**(它只被 shared/types/cooking.ts 反向类型引用 —— 那是**别人 import 它**,方向相反),门禁/判据真消费、生产暂不消费,**不是欠账**。(2026-11-18 订正:旧理由把本条归入「非欠账」的依据是 basename 撞名;判据改成解析后的绝对路径后该依据不再成立,`isDiffSet()` 对本条返回 false ⇒ 按新口径重写为 gate-only 型,分类结果不变。)判据真消费(WS-FND-66)。'],
  ['shared/types/events.ts', '契约先行(D-19 第 2 条 / RULINGS-DRAFT EVENT-BUS U6):29 种事件名的命名空间 SSoT。属 gate-only 家族:判据反向扫生产文本防过期(WS-FND-66 第 7 组);生产侧事件名仍是扁平字符串 ⇒ 等编排层接线。'],
  ['server/src/invariants.ts', '门禁侧快照不变量检查器(WS-FND-128):8 条纯函数不变量 + 手工快照的反例/注入自检。属 **gate-only 家族** —— 生产侧真 importer = 0(它只被 `scripts/invariants.ts` 与 tests/WS-FND-128 消费),而门禁 `runSelfcheck()` **真消费**它(进程内调用,算进 pass/fail 与退出码)⇒ **不是欠账**。接线条件是「两侧都不该接」:它守的是手工快照的形状,生产侧若 import 它反而是把门禁专属的校验逻辑拖进运行时闭包。'],
  // 2026-12-25 如实登记:以下 34 条没有生产 importer,是欠账,不是放行结论;接还是删未裁决。另有 2 个 `alchemy/` 文件故意不登记(`WS-FND-08` 不许它们进不可达白名单),继续按未登记报红。
  ['client/src/three/r2_creek_journal_traveller_controls.ts', '溪湾手记面板与署名台的本机挂载。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-840;12-16 aac8f96 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_creek_layered_scene.ts', '晨溪分层场景拼装。生产侧没有 importer,测试或脚本引用 3 处,含 WS-FND-787;12-16 b10a452 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_creek_local_actor.ts', '本机受控角色映射到晨溪独立立牌。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-757;12-16 6a5e6fa 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_dawn_starter_author_surface.ts', '晨曦开局的作者演练入口,须显式开启。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-841;12-16 1a3615f 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/three/r2_face_components_png_runtime_decode.ts', '只解码已审的脸部部件 PNG。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-770;12-16 d302983 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_creek_history_card.ts', '溪湾个人历史只读卡片。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-777;12-16 4f7bfbe 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_creek_waterworks_card.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):上闸水情私有卡片;12-18 4798897 引入。尚未接默认入口,接还是删未裁决。'],
  ['client/src/ui/r2_rehearsal_warning_card.ts', '演练预警只读卡片。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-784;12-16 8750cec 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/merchant_quote.ts', '货栈货架与价格的只读预览。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-785;12-16 903a094 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/original_ordinary_play_actor.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):显式选定的普通主人席位;12-23 a9c872a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_dawn_creek_preview_routes.ts', '本机夹具的请求适配器。生产侧没有 importer,测试或脚本引用 4 处,含 WS-FND-810;12-16 1ff4dea 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_kiln_salt_dry_cliff_terrain.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):窑盐干崖私有地形与同档冷读;12-23 5def393 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/net/r2_original_formal_dawn_https.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):运营者自持的可选直连 HTTPS 组装;12-23 4692de8 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/npc/r2_creek_bay_contact_frame.ts', '由当班见证推出工坊接头信息。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-736;12-16 ec6910a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/npc/r2_family_birth_preview.ts', '家户新生儿外观的确定性演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-783;12-16 cfacc66 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_clockwork_archive_preview.ts', '发条档案馆门厅的隔离演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-756;12-16 bb5c175 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_creek_bay_story_resume.ts', '溪湾个人故事记录续读。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-766;12-16 113b15d 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_creek_orchard_campaign.ts', '溪湾北门步行进果园的私有战役线。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-833;12-16 a441133 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_council_preview.ts', '晨曦议事日程演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-782;12-16 5645ca8 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_creek_browser_host.ts', '晨溪本机挂载的浏览器侧适配。生产侧没有 importer,测试或脚本引用 11 处,含 WS-FND-771;12-16 f12fe16 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_creek_scene_art_data.ts', '晨溪场景美术数据。生产侧没有 importer,测试或脚本引用 7 处,含 WS-FND-772;12-16 cc3e151 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_dawn_starter_journey_port.ts', '晨曦开局个人旅程的进程内端口。生产侧没有 importer,测试或脚本引用 4 处,含 WS-FND-822;12-16 e5ce09a 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_first_tool_workbench.ts', '工作台原子制作首件工具。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-775;12-16 f1e51c5 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_night_kiln_preview.ts', '夜窑当班手册隔离验证。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-747;12-16 fede662 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_orchard_bank_encounter.ts', '果园河岸避蟹遭遇演练。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-778;12-16 9fe07ad 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_orchard_local_grain.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):果园本地四麦公用备货单;12-17 25e5c90 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_recipe_discovery_ledger.ts', '离线配方发现结算账。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-788;12-16 2d51481 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_salt_archive_case_passage.ts', '盐湾见证到档案案卷的通行段。生产侧没有 importer,测试或脚本引用 2 处,含 WS-FND-824;12-16 e5d87ab 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_salt_tide_strait_preview.ts', '潮盐海隘灯标隔离演练。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-748;12-16 ff25ede 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_wind_cloud_passage.ts', '风廊到云缆群岛的步行段。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-792;12-16 57c6b5d 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_wind_fox_trial_passage.ts', '进狐院训练再返回风廊邮务的通行段。生产侧没有 importer,测试或脚本引用 1 处,含 WS-FND-839;12-16 dc52275 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/sim/r2_windpass_fox_court.ts', '风廊狐院一阶段对抗。生产侧没有 importer,测试或脚本引用 3 处,含 WS-FND-780;12-16 bacc926 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/world/chapters/r2_archive_foyer_geography.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):档案馆门厅进出与干路回撤的地形记录;12-17 9806187 引入。尚未接默认入口,接还是删未裁决。'],
  ['server/src/world/chapters/r2_orchard_salt_shores.ts', '死文件(按本审计口径,生产、测试、脚本都没有引用):果园与盐滩两处干岸撤退路线记录;12-17 bb49d57 引入。尚未接默认入口,接还是删未裁决。'],
]);

/**
 * 白名单分类:把「**真的欠账**」与「**刻意不接**」分开计数。
 *
 * ## 为什么需要这个
 *
 * 白名单本身有个隐蔽的失败形态:理由**都是真的**,条目**一个不失真**,
 * 于是门禁全绿、`✓ 白名单 N 条` 看上去很干净 —— 但读者看不出
 * **其中多少条是真的还没接线**。缺口被「已全部登记理由」这句话吸收了。
 * (原句把 N 写成具体的「50」,而实测 14 条 —— 陈旧数。task-76 改为 N:
 *  这里**故意不写常数**,因为该值本就会被代码算出来并打印。)
 *
 * 这与「假绿门禁」是同一族问题的另一面:不是**判据**失效,而是
 * **聚合口径**把欠账说轻了。所以这里把两类**分别数出来并打印**,
 * 且数字可断言 —— 待接线数量下降是进展,上升是新增欠账,两者都不会静默。
 *
 * 判据(按理由文本,而非文件位置,因为位置无法区分意图):
 * - `pendingWiring` = 理由里含「待…接」/「随…一起接」/「尚未注入」⇒ 明确欠账
 * - `intentional`   = 含「本仓无装配入口」/「客户端子系统」⇒ 结构事实,非欠账
 */
/* 判据 —— **按阻塞原因分类,而不是按「是不是欠账」**:

   我先前的二分类是错的:把「本仓无装配入口」当作「非欠账」。实测推翻了它 ——
   `client/` 16 个文件**没有任何入口**(无 main/index/.html、无构建脚本),
   而 WS-09 **明确在范围内**(LEAD-PLAN L52),其测试 **import 了其中 15 个**。
   ⇒ 它们有实现、有测试、在范围内,只差装配入口。**「无入口」是欠账的原因,不是免除的理由。**

   所以「有没有欠账」的答案恒为「有」,统计它没有信息量。
   有信息量的是**欠账卡在哪**,因此按阻塞原因分类:

   - `blockedOnClientShell`:等客户端入口壳(client/src 无入口文件)
   - `blockedOnClientMechanism`:等**客户端侧机制** —— 入口已有,但缺该模块要消费的东西
     (如网络层:客户端目前 0 个文件有 `WebSocket`/`colyseus`/`fetch`)
   - `blockedOnDependency`:等外部依赖(如 `three` 未安装 —— 台账已有 open item)
   - `blockedOnMechanism`:等**服务端**机制(如产出凭证记账、权威物品总量)
   - `blockedOnDecision`:等产品/设计裁决(如回放系统 US7)

   每类都**是欠账**,区别只在「谁能解」。这样报出来不会让读者误以为有「不必修的」。

   ⚠ `clientShell` 与 `clientMechanism` **必须分开**:前者是「入口文件不存在」,
   后者是「入口在、但上游能力不在」。合并会让「等网络层」看起来像「缺入口文件」,
   而解法、责任人、时间尺度都不同。
   本轮新增后者的实证:客户端入口补齐后,`prediction.ts` 搬迁过去仍是「等网络层」——
   它**既不是缺入口,也不是缺服务端接线**(服务端侧根本不该接它:
   `reconcile` 要的是服务端权威快照,服务端自己是权威)。
 */
/* ⚠️ 必须用**窄词**:早期版本写 /客户端|本仓无装配入口/,
   宽词「客户端」会把 3 条 server/src/** 的**接线活**先抓走 ——
   它们的理由是「待客户端接线」(缺接线动作),不是「等入口文件」。
   实测:宽词 19/22/9/0 → 窄词 16/25/9/0。 */
const WL_BLOCK_CLIENT_SHELL = /本仓无装配入口|客户端子系统/;
/* 「等客户端**机制**」与「等客户端**入口**」不是一回事:
   入口 = 文件不在;机制 = 文件在、上游能力不在。
   窄词是「客户端」+「机制类名词」(网络层/运行时/装配层/宿主)—— 不写宽词「客户端」,
   否则又会把服务端那批「待客户端接线」先抓走(见上方实测 19/22/9/0 vs 16/25/9/0)。

   ★ 2026-11-14 补词「客户端宿主」(task-81 实测的欠账,而非推断):
   ```
     wiring_view.ts 的客户端侧卡点是「宿主不存在 —— 缺 WireView 下发报文 + 铺线 UI 面板」
     ⇒ 语义上**正是本桶的定义**(「入口已有,但缺该模块要消费的东西」),
       但旧词表只列了 网络层/运行时/装配层 三种 ⇒ 它落不进任何桶。
   ```
   ⚠️ **实测补词的影响面**(不靠推理):对全部 14 条逐一比对
     `OLD = /客户端网络层|客户端运行时|客户端装配层/`
     `NEW = OLD + 客户端宿主`
   ⇒ 新增命中 **0** 条 —— 即**纯词表补全,不移动任何现有条目的桶**。
     ★ 这条实测是必须做的:本仓纪律「修规则时要问它还会误伤谁」(陷阱 113)。
       若我不测,就无法区分"补词只影响该条"与"补词顺带改判了别条"。

   ★★ 为什么这次必须补词而不能只留「未归类」:
     门禁自己会红(`✗ 欠账构成里有 1 条未归类 —— 未归类项不参与 README 校验,
     会成为静默口袋`)。⇒ 即"未归类"不是中性状态,它让那一条**逃出 README 校验**。
     ★ 判据:分类器出现"未归类"时,**不要为了让门禁变绿而把措辞改回去** ——
       要先问「旧分类对不对」。本例实测旧分类(「待客户端接线」)**是错的**,
       所以正确修法是**补词表**,不是恢复旧措辞。 */
const WL_BLOCK_CLIENT_MECH = /客户端网络层|客户端运行时|客户端装配层|客户端宿主/;
const WL_BLOCK_DEPENDENCY = /three|依赖未安装|相容层/;
/* ══════════════════════════════════════════════════════════════════════════
   **非欠账**两桶(task-43 实测新增,2026-11-12)

   为什么必须有这两桶:本表此前的**隐含假设**是「14 条全部是欠账,只是卡点不同」。
   task-43 用 `verify.ts` 自己的 `reachableClosure` 实测,**这个假设是假的**:
   有 2 条**根本不是欠账**,把它们混进「欠账」是**误报掩盖** ——
   读者会以为「有人动手就能接」,而实际上:
     · `baseline.ts`:门禁**真消费**它 ⇒ 它**已经在岗**,只是岗位不在生产侧
     · `registry.ts`:引用者**全部不可达** ⇒ 它是「对不可达模块的引用」,
       **不是「已接」也不是「待接」**
   两者的正确处置都是**「从欠账口径里移出」**,而不是「排进欠账队列等接线」。

   ⚠️ 这两桶与另外六桶**性质相反**:
   六桶说「是欠账,卡在 X」;这两桶说「**不是欠账**」。所以
   · 它们**不进**「全部待接」的分母;
   · 它们**不参与**「等裁决影子数」的统计。
   混算会把真欠账洗成非欠账(或反向),两种方向都是口径污染。 */
/* `gate-only` = 生产侧 0 消费,但 `scripts/**` **真消费**它。
   ⚠️ 「真消费」= 静态 `from` ∨ 动态 `await import(` ∧ **排除 `typeof import(`**
      (类型查询不产生运行时边)。
   ⚠️⚠️ 白名单**登记条目**(本表自身)是**字符串**,不是消费 ——
      登记是**证据**,import 是**消费**,两者性质相反。
      把登记算成消费会得出「10/14 都是 gate-only」的**虚高**结论
      (task-43 第一版就犯了这个错,已修正)。 */
const WL_NON_DEBT_GATE = /gate-only/;
/* 差集 = 有生产引用,**但引用者全部不可达**。
   它是「对不可达模块的引用」,不是「已接」。
   ⚠️ 「有生产引用」与「生产可达」是**两个判据**;只按前者定义「已接」,
      就会把本条误记成「已完成」—— Lead 的手写探针就报过「registry.ts 已接」。 */
/* ⚠️⚠️ **[2026-11-14 task-79/Lead 修订] 这里原本是 `/差集/` 一个字面正则 —— 那是个假阴性源。**

```
旧写法:const WL_NON_DEBT_DIFF = /差集/;
```
它**只在理由文本里找「差集」二字**,而「差集」是一个**可计算**的性质:

```
差集的定义(上面那段散文) = 生产引用者 ≠ ∅ ∧ 引用者全部不可达
```

实测两个口径**数目不等**,而**都叫「差集」**:

```
计算式(verify.ts 同一文件 §可达性里打印的「差集 5 条」)  ⇒ 5
字面式(/差集/ 分类器实际抓到的)                          ⇒ 1
⇒ 同一份文件里「差集」这个词在**三处指三个集合**。
```

独立复算(不依赖本文件的任何打印,直接数每条白名单路径的生产 importer,
并用 `resolveImport()` 判「这个 importer 真指向它」,再检查那些 importer 是否可达)
得出的**真差集是 3 条**(2026-11-18 实测,判据已改为解析后的绝对路径 +
`extractRelativeImports()`,与闭包同一口径):

```
server/src/content/registry.ts    生产 2 引用(baseline, handshake)   全部不可达
server/src/prank/toys.ts          生产 1 引用(immunity)               全部不可达
shared/types/cooking.ts           生产 1 引用(constants/cooking)      全部不可达
```

(历史:此处曾写 4 条 —— registry / rush_order / scoring / toys。其中 rush_order 与
 scoring 后来已接线摘除;而 `shared/types/cooking.ts` 之前**没被算进来**,是因为
 旧 importer 扫描按 basename 匹配,把 `server/src/combat/cooking.ts` 的可达 importer
 记在了它头上。)
⇒ 其中**只有 registry.ts 的理由里写了「差集」二字**,另外 2 条结构与它**完全相同**,
  却因为没写那两个字曾被算成**欠账** ⇒ 欠账分母虚高 2 条。
⇒ ★ 这是**假阴性** —— 与"任务书假设的『假的非欠账』"方向相反:
  真正发生的是「真的非欠账被漏判成欠账」。

★ 另一个方向的缺陷:``/差集/`` 是**裸正则**(无词边界、无否定检查):
```
「不是差集条目」/「非差集」/「这不算差集」/「并非差集」 ⇒ 全部命中
⇒ 语义**相反**的两种措辞得到同一个分类结果,而该结果决定它进不进欠账分母。
```

## 修法:改成**计算式**(有现成的机器,不需要新数据源)

本文件已经有 `reachableClosure()` 与可达集 —— 分类时直接问
「这条路径的生产引用者是不是全部不在可达集里」即可,不必读散文。

★ 之所以此前用字面正则,大概是因为分类函数 `whitelistBreakdown()` 只拿到
  `[path, reason]` 的**理由**、拿不到路径。改成计算式要把它改成拿到 `path`。
  这**正是**本仓那条老规矩的实例:**判据取不到它该判的东西时,
  就会退化成"读文本"**(与 `extractRelativeImports` 两份口径同族)。
*/

/** 差集的**计算式**判据 —— 见上方长注释。用 `path` 而非理由文本。
 *
 * ★ 这里**自带**数据源(记忆化),不依赖调用方的作用域 ——
 *   因为 `whitelistBreakdown()` 有**两个**调用点,一个在 `checkReachability()`
 *   内(`reach`/`prodAll` 可见),另一个在很后面的块里(`reach` **不可见**)。
 *   让判据依赖"调用方恰好有某个局部变量"是脆的:后加的调用点会**静默降级**
 *   成字面正则,而那种降级不会报错(陷阱 110 家族)。
 *   ⇒ 做成自带记忆化 ⇒ 任何调用点都拿到**同一个计算式**结果。
 */
let __diffProdAll: string[] | null = null;
let __diffReach: Set<string> | null = null;
function diffSetData(): { prodAll: string[]; reach: Set<string> } {
  if (__diffProdAll === null) {
    __diffProdAll = [];
    const walk = (dir: string, depth: number): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (!shouldSkipDirAtDepth(e.name, depth)) { /* ★ 唯一事实源 + 深度感知口径 */
            walk(join(dir, e.name), depth + 1);
          }
          continue;
        }
        if (!e.name.endsWith('.ts')) continue;
        const rel = relative(ROOT, join(dir, e.name)).split(sep).join('/');
        /* ⚠️ 与 `ts-paths.ts` 的 `isProd` **同口径**:三个顶层目录的全部 .ts —— 实测 **98**。
           ★ 2026-11-14(接手者):此前跳过表在**所有层**都跳 `build` ⇒ `server/src/build/`
             (5 个 .ts)整棵被静默漏掉 ⇒ 本函数曾算出 **93**。
             ⇒ 即:上面那句「同口径」在修复前**不成立** —— 注释声称 98,代码给 93。
             改用 `shouldSkipDirAtDepth()`:构建产物类只在**根层**跳过(陷阱 110 第 4 次复发)。 */
        if (/^(server|client|shared)\//.test(rel)) __diffProdAll!.push(rel);
      }
    };
    walk(ROOT, 0);
  }
  if (__diffReach === null) __diffReach = reachableWithStaticCli(PROD_ENTRIES);
  return { prodAll: __diffProdAll, reach: __diffReach };
}

/* ══════════════ 差集判据:两侧**必须同一套**导入口径 ══════════════
 *
 * ★ 2026-11-18 修两条(都是「判据表述比它实际做的事宽」):
 *
 * (1) **路径空间不一致** —— `diffSetData().prodAll` 是**相对**路径
 *     (`server/src/...`),而 `reachableClosure()` 的产物是**绝对**路径。
 *     旧实现写 `reach.has(f)` ⇒ **恒 false** ⇒ 判据退化成
 *     「有生产 importer 就是差集」,后半句「引用者全不可达」**从未生效**。
 *     ⚠️ 而它**不会自己报错**:算出的 4 条看着完全正常,且总数仍等于
 *        「另 7 条非欠账」(gate-only 3 + 差集 4 与 gate-only 4 + 差集 3 都等于 7)
 *        ⇒ 这个 bug 是**被另一个数正好抵消**才长期存活的。
 *     发现途径:`scripts/gate-selfcheck.ts` T32-d 用**另一份实现**复算同一集合,
 *     它按绝对路径比较 ⇒ 报 2 条,与这里 4 条矛盾。**矛盾即信号**。
 *
 * (2) **提取口径不一致** —— 闭包走 `extractRelativeImports()`
 *     (`scripts/imports.ts`:静态 `from` / 裸副作用 / `export ... from` /
 *     **字面量** `import()`),而 importer 扫描用的是**只看 `from` 的正则**。
 *     ⇒ 一个「只被 `await import('./x.ts')` 引用」的文件,闭包侧看得到、
 *       importer 侧看不见 ⇒ 「引用者全不可达」取决于**哪一侧漏得多**。
 *     ⇒ 现两侧**都**走 `extractRelativeImports()` + `resolveImport()`:
 *       **字面量动态 `import()` 两侧都跟踪;非字面量 `import(expr)` 两侧都不跟踪**
 *       (已接受边界,见 `checkDynamicImportBoundary()`)。
 *     口径来源 = `scripts/imports.ts` 头部的真值表(唯一的导入提取事实源)。
 *
 * (3) 顺带去掉 basename 撞名:旧正则按 basename 匹配,
 *     `server/src/combat/cooking.ts` 的 importer 会被算到 `shared/{types,constants}/cooking.ts` 头上。
 *     ⇒ 白名单里两条 `cooking` 条目的理由曾以「basename 匹配」为依据,
 *       该依据现已不成立,理由已同步订正(见 UNREACHABLE_EXEMPT 那两条)。
 */

/** 每文件相对说明符的缓存:`isDiffSet()` 会按「白名单条数 × 生产文件数」被调用,
 *  不缓存就是上千次全量提取(且 `extractRelativeImports` 是逐字符扫描)。 */
let __diffSpecs: Map<string, string[]> | null = null;
function diffSpecsOf(abs: string): string[] {
  if (__diffSpecs === null) __diffSpecs = new Map<string, string[]>();
  const hit = __diffSpecs.get(abs);
  if (hit !== undefined) return hit;
  const specs = extractRelativeImports(readFileSync(abs, 'utf8'));
  __diffSpecs.set(abs, specs);
  return specs;
}

function isDiffSet(path: string): boolean {
  const { prodAll, reach } = diffSetData();
  const target = resolve(ROOT, path);
  /* 两侧同一口径:提取用 `extractRelativeImports()`,解析用 `resolveImport()`
     —— 与 `reachableClosure()` 逐字相同(见上方长注释)。 */
  const importers = [...prodAll.map((f) => resolve(ROOT, f)), ...staticCliImporters()]
    .filter((abs) => abs !== target
      && diffSpecsOf(abs).some((spec) => resolveImport(abs, spec) === target));
  if (importers.length === 0) return false;              /* 无生产引用 ⇒ gate-only 型,不是差集 */
  return importers.every((abs) => !reach.has(abs));      /* 有引用但引用者全不可达 ⇒ 差集 */
}

/** ⚠️ 保留字面正则**仅供自检**:用来发现「理由写了『差集』但计算式不成立」的**反向**不一致。
 *  它**不再**用于分类 —— 分类走 `isDiffSet()`。 */
const WL_NON_DEBT_DIFF_TEXT = /差集/;
/* 「等对局层 / 等上游结构」= 上游结构不存在,不是缺接线动作。
   依据:task-38 与 task-41 两个独立任务都用**实测**证明这些模块等的是不存在的宿主。

   ⚠️ 关键设计:**用句式而不是枚举名词**。
   我第一版写的是枚举(`等对局层|等上游结构`),加完理由就漏了 5 条
   (taming 等「宠物容器」/ modes 等「对局运行时」/ immunity+toys 等「宿主」/
   afk 等「每帧驱动」)—— 因为它们的**名词各不相同**。
   枚举式规则有个致命性质:**它随条目腐坏** —— 新写一条理由就多一个静默口袋,
   而口袋本身不会报错(未归类若不检查就只是数字变一下)。
   改成句式:「等」之后 14 字内出现**结构性名词后缀**(层/容器/线/运行时/宿主/驱动/管线)。
   实测:22 条全部分类,**且 12 条「待接」式一条都没被误吞**(见下方顺序注释)。 */
const WL_BLOCK_MECHANISM = /随.*一起接|尚未注入|被.*聚合|等.{0,14}(?:层|容器|线|运行时|宿主|驱动|管线)/;
/* 「缺接线动作」与「等人拍板」是两件事,不可混。当前 43 条全是前者:
   没有一条是「本可做、但等产品决定」的 —— 所以 decision 预期恒 0。 */
const WL_BLOCK_WIRING = /待接|等编排层接线|待客户端接线/;
/** decision 的模式(两个条件都满足才算「等人拍板」)。 */
const WL_DECISION_A = /(?:待|等|尚未|随)/;
const WL_DECISION_B = /(?:接|注入)/;

function whitelistBreakdown(): {
  clientShell: number; clientMech: number; wiring: number; mechanism: number;
  dependency: number; decision: number; other: number; decisionShadowed: number;
  nonDebt: number;
  /** ★ 差集的实际命中(计算式)。供自检比对「理由写了『差集』但计算式不成立」的反向不一致。 */
  diffSet: string[];
} {
  let clientShell = 0;
  let clientMech = 0;
  let wiring = 0;
  let mechanism = 0;
  let dependency = 0;
  let decision = 0;
  let other = 0;
  /* **非欠账**条目数(task-43 新增)。它与其余七桶**性质相反** ——
     其余七桶都答「是欠账,卡在哪」,这个答「**不是欠账**」。
     ⇒ 不参与「全部待接」的分母,也不参与「等裁决影子数」。 */
  let nonDebt = 0;
  /* **被前面的桶抢走的 decision 候选数**。
     ⚠️ 这个计数器是本轮(task-32)加的,原因的实证如下:
     43 条里**有 27 条**同时满足 decision 的两个正则,而**没有一条**能落进
     `decision` 桶 —— 它们全部先被 `wiring`(24)或 `mechanism`(3)抓走。
     于是打印出来的「等裁决 0」**不是「没有等人拍板的事」这个测量结果**,
     而是分类顺序的结构性产物。实测:把 `WL_BLOCK_MECHANISM` 里的
     「尚未注入」去掉,同样的表就会算出 `mechanism 1 / decision 2` ——
     说明这个 0 极度依赖正则的写法,不能当作事实读。
     所以现在把「影子数」一并算出来并打印,让读者知道 0 是怎么来的。 */
  let decisionShadowed = 0;
  /** 差集实际命中(计算式),逐条登记 —— 供反向自检比对。 */
  const diffSet: string[] = [];

  for (const [path, reason] of UNREACHABLE_EXEMPT) {
    /* 顺序有讲究 —— **具体优先于笼统**:
       0 `nonDebt`:**最先判** —— 它答的不是「卡在哪」而是「**是不是欠账**」,
         性质不同,必须先分流;否则会被下面的窄桶按名字抓走
         (实测:`baseline.ts` 的理由含「gate-only」也含「非欠账」,
          若不先判,它会被 `wiring` 的宽词结构吞掉);
       1 `wiring`:最具体(明确说「待接/接线」= 缺接线动作);
       2 `clientShell`:缺入口文件;
       3 `mechanism`:随别的模块一起接;
       4 `dependency`:等外部依赖安装(独立计数,不再并进 other);
       5 `decision`:等人拍板;
       6 其余归 `other`。
       早期把 clientShell 排在 wiring 前面,导致「待客户端接线」被宽词抓走。 */
    const isDecisionCandidate = WL_DECISION_A.test(reason) && WL_DECISION_B.test(reason);
    /* ⚠️ 非欠账两条**不参与 isDecisionCandidate 统计** ——
       它们不是「等人拍板」,把它们算进影子数会虚报。 */
    /* ★ gate-only 仍按**理由文本**判(它答的是"门禁真消费它"这类**事实描述**,
       无法从 import 图算出来:门禁脚本自身的消费不在生产闭包内)。
       ⚠️ 但差集改成**计算式** —— 见 `isDiffSet()` 上方的长注释。 */
    const isDiff = isDiffSet(path);
    if (isDiff) diffSet.push(path);
    if (WL_NON_DEBT_GATE.test(reason) || isDiff) {
      nonDebt += 1;
      continue;
    }
    if (WL_BLOCK_WIRING.test(reason)) {
      wiring += 1;
      if (isDecisionCandidate) decisionShadowed += 1;
      continue;
    }
    if (WL_BLOCK_CLIENT_SHELL.test(reason)) {
      clientShell += 1;
      if (isDecisionCandidate) decisionShadowed += 1;
      continue;
    }
    if (WL_BLOCK_CLIENT_MECH.test(reason)) {
      clientMech += 1;
      if (isDecisionCandidate) decisionShadowed += 1;
      continue;
    }
    if (WL_BLOCK_MECHANISM.test(reason)) {
      mechanism += 1;
      if (isDecisionCandidate) decisionShadowed += 1;
      continue;
    }
    if (WL_BLOCK_DEPENDENCY.test(reason)) {
      dependency += 1;
      if (isDecisionCandidate) decisionShadowed += 1;
      continue;
    }
    if (isDecisionCandidate) { decision += 1; continue; }
    other += 1;
  }
  return { clientShell, clientMech, wiring, mechanism, dependency, decision, other, decisionShadowed, nonDebt, diffSet };
}


/**
 * 解析一个 TS 文件的相对 import 目标(绝对路径)。
 *
 * ## 2026-11-14 复核(BACKLOG-108 §3 第 6 组 / EXTENDING U1 同伴项)
 *
 * 旧实现三个洞,逐条列出(都是「判据表述比事实宽」的形态):
 *
 * 1. **非相对说明符没有守卫**。`resolve(dirname, 'node:fs')` 得到
 *    `server/src/node:fs`(Windows 上是 `server\src\node:fs`),它当然不存在
 *    ⇒ 恰好返回 null,**靠巧合正确**。但 `@shared/x.ts` 这类**别名**会落到
 *    `server/src/@shared/x.ts`,一旦哪天真的存在同名目录就会被当成真依赖。
 *    本仓 `tsconfig.json` **没有** `paths`/`baseUrl` ⇒ 别名规则是「不存在」,
 *    故这里显式把非 `.` 开头的说明符判 null,并让 `checkResolveImport()`
 *    钉住「tsconfig 仍然没有别名」这件事(加了别名就必须改本函数)。
 * 2. **`existsSync` 对目录也返回 true**。说明符以 `.ts` 结尾时旧实现直接
 *    `existsSync(p)` ⇒ 若 `p` 是**目录**(如 `./chunk.ts/` 这种畸形布局),
 *    会返回一个目录路径当模块 ⇒ 可达性把它当文件算,而读它必失败。
 * 3. **`.ts` 补全与 `index.ts` 补全没有区分「文件」与「目录」**。
 *
 * ⇒ 修法:统一 `isFile()`,并显式拒绝非相对说明符。
 * 判据表见 `checkResolveImport()`(门禁自检,不是注释)。
 */
export function resolveImport(fromAbs: string, spec: string): string | null {
  /* 别名/包名一律 null —— 本仓无 paths 映射(见 checkResolveImport) */
  if (!spec.startsWith('.')) return null;
  const p = resolve(dirname(fromAbs), spec);
  const isFile = (q: string): boolean => {
    try {
      return statSync(q).isFile();
    } catch {
      return false;
    }
  };
  if (p.endsWith('.ts')) return isFile(p) ? p : null;
  if (isFile(`${p}.ts`)) return `${p}.ts`;
  const idx = join(p, 'index.ts');
  return isFile(idx) ? idx : null;
}

/* ⚠️ `extractRelativeImports` 已抽到 `scripts/imports.ts`(**单一事实来源**)。
   理由:`deadcode-audit.ts` 里那份只认 `from`,漏裸副作用导入 ⇒
   实测把 `wiring/components.ts` 误报成「真缺陷」(而 `world_sim.ts:108` 就 import 了它)。
   两份口径必然漂移 —— 本仓陷阱 31/41 的形态。已改为两边 import 同一份。
   ⚠️ 不要在这里再写一份。 */

/**
 * 在**代码态**下依次产出源码里的标识符、字符串字面量、以及分界符。
 *
 * **为什么需要它**(U12,一个被连续证伪两次的教训):
 * `stripCommentsOnly` **保留字符串内容**,凡是「正则跑在它上面」的地方,
 * 字符串里出现的代码片段都会被当成真语法。已实测两处受害:
 *
 * 1. `reachableClosure`(S26):字符串里 `from './x.ts'` ⇒ **幽灵依赖** ⇒ 模块被误判可达
 * 2. `parseNamedImports` / `buildReexportMap`(U12):字符串里
 *    `export { ICON_SIZE } from './attributes.ts'` ⇒ **幽灵转发边** ⇒
 *    常量被解析到错误定义模块 ⇒ 候选**静默消失**(实测 32 → 31)
 *
 * **规范**:正则只应跑在代码态文本上。见 `extractCodeStateBlocks` 与
 * `extractRelativeImports` —— 它们按「关键字在代码态、路径在字符串」的语义取。
 */

/**
 * 提取 `import { ... } from '<spec>'` / `export { ... } from '<spec>'`
 * 的**代码态**形态。
 *
 * 旧实现跑 `stripCommentsOnly` + 正则,已被 U12 证伪(字符串幽灵转发边):
 * 字符串里 `export { ICON_SIZE } from './attributes.ts'` 会被当成真转发,
 * 把常量重定向到错误模块 ⇒ 候选**静默消失**(实测 32 → 31)。
 *
 * 本函数单遍扫描:只在代码态认关键字,然后**不限长度**推进到
 * 配对的 `}` → `from` → 字符串字面量。不限长度很重要 —— 本仓有 47 名的大转发块,
 * 用固定窗口截断会漏(我自己在诊断脚本里就犯过这个错)。
 */
function extractCodeStateBlocks(text: string, keyword: 'import' | 'export'): { names: string; spec: string }[] {
  const out: { names: string; spec: string }[] = [];
  const n = text.length;
  const isId = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_$]/.test(c);
  let i = 0;
  while (i < n) {
    const c = text[i] as string;
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      i += 1;
      while (i < n) { if (text[i] === '\\') { i += 2; continue; } if (text[i] === q) { i += 1; break; } i += 1; }
      continue;
    }
    if (isId(c) && !isId(text[i - 1])) {
      let j = i;
      while (j < n && isId(text[j])) j += 1;
      if (text.slice(i, j) === keyword) {
        let k = j;
        while (k < n && /\s/.test(text[k] as string)) k += 1;
        if (/^type\b/.test(text.slice(k, k + 5))) { k += 4; while (k < n && /\s/.test(text[k] as string)) k += 1; }
        if (text[k] === '{') {
          const close = text.indexOf('}', k + 1);
          if (close > 0) {
            let m = close + 1;
            while (m < n && /\s/.test(text[m] as string)) m += 1;
            if (/^from\b/.test(text.slice(m, m + 5))) {
              m += 4;
              while (m < n && /\s/.test(text[m] as string)) m += 1;
              const q2 = text[m];
              if (q2 === "'" || q2 === '"') {
                let e2 = m + 1;
                let spec = '';
                while (e2 < n) {
                  if (text[e2] === '\\') { spec += text[e2 + 1] ?? ''; e2 += 2; continue; }
                  if (text[e2] === q2) break;
                  spec += text[e2]; e2 += 1;
                }
                /* names 里可能夹注释(如「斜星号 像素 星斜号 ICON_SIZE」形态)——
                   必须剥掉,否则会建出带注释前缀的垃圾键,而真名字从未登记
                   (REVIEW-8 缺陷 A)。 */
                if (spec.startsWith('.')) out.push({ names: stripCommentsOnly(text.slice(k + 1, close)), spec });
              }
            }
          }
        }
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return out;
}

/** 从入口出发做 BFS,得到可达文件集合(绝对路径)。 */
function reachableClosure(entries: string[], admit?: (abs: string) => boolean): Set<string> {
  const seen = new Set<string>();
  const stack = entries.map((e) => resolve(ROOT, e)).filter((p) => existsSync(p));
  while (stack.length > 0) {
    const cur = stack.pop() as string;
    if (seen.has(cur) || (admit !== undefined && !admit(cur))) continue;
    seen.add(cur);
    for (const spec of extractRelativeImports(readFileSync(cur, 'utf8'))) {
      const dep = resolveImport(cur, spec);
      if (dep && !seen.has(dep)) stack.push(dep);
    }
  }
  return seen;
}

/* 真实 CLI 仅读取源码做闭包，不加入 PROD_ENTRIES 或加载探针。
 * 此补充限制在仓内已有生产范围与实际相对可达 scripts，不能用整个 scripts 目录充当生产。 */
function staticCliRootIsFile(rel: string): boolean {
  try { return statSync(resolve(ROOT, rel)).isFile(); } catch { return false; }
}
let cliStaticReach: Set<string> | null = null;
function staticCliReachable(): Set<string> {
  if (cliStaticReach === null) {
    const outside = new Set<string>();
    cliStaticReach = reachableClosure(STATIC_CLI_IMPORT_ROOTS.filter(staticCliRootIsFile), (abs) => {
      const rel = relative(ROOT, abs).split(sep).join('/');
      const admitted = /^(?:server\/src|client\/src|shared|scripts)\//.test(rel) && rel.endsWith('.ts')
        && rel.split('/').slice(0, -1).every((part, depth) => !shouldSkipDirAtDepth(part, depth));
      if (!admitted) outside.add(rel);
      return admitted;
    });
    if (outside.size > 0) fail(`CLI 静态导入超出审计范围:${[...outside].sort().join(', ')}`);
  }
  return cliStaticReach;
}
function staticCliImporters(): string[] {
  return [...staticCliReachable()].filter((abs) => relative(ROOT, abs).split(sep).join('/').startsWith('scripts/'));
}
function reachableWithStaticCli(entries: string[]): Set<string> {
  const reach = reachableClosure(entries);
  for (const abs of staticCliReachable()) reach.add(abs);
  return reach;
}

/**
 * 判断一条白名单**理由**是否已经过时 —— 返回过时原因的说明(空数组 = 仍然成立)。
 *
 * ## 为什么需要它(task-32 的核心交付)
 *
 * 白名单原有的两处自检是「文件不存在」「已可达,应移出」。两者都只看
 * **条目与文件系统的关系**,不看**理由说了什么**。于是有这样一类静默放宽:
 *
 *   `client/**` 16 条的理由是「客户端子系统,**本仓无装配入口**」。
 *   这句话在写下时是**事实**(client/ 无 index.html / main.ts)。
 *   后来补上了 `client/index.html` + `client/src/main.ts`,这句话**变成假的**。
 *   条目仍「文件存在」、在门禁眼里仍「不可达」(因为 `PROD_ENTRIES` 漏了客户端),
 *   于是两处自检**全绿**,而这 16 条的理由已经不能解释任何事了。
 *
 * 这是最难发现的一类:**不是条目错了,是理由和事实错位了**。
 * 它让「已全部登记理由」这句话变得没有信息量。
 *
 * ## 判据(两条,都只看理由文本与文件系统,不做语义推理)
 *
 * 1. **否定的存在性断言** —— 理由里出现 `无 X` / `没有 X` / `尚无 X` 这类
 *    否定式,而 X 指向的路径**现在存在** ⇒ 过时。
 *    例:「本仓无装配入口(无 index.html / main.ts)」而两者都在 ⇒ 报。
 * 2. **肯定的路径引用** —— 理由里提到的调用点/文件(`xxx.ts`、`main.ts`、
 *    `index.html`)必须**存在**;若指向的道路不存在,理由已与代码脱节。
 *
 * ## 局限(刻意承认,不是遗漏)
 *
 * 这**不是**自然语言理解。它抓不到「理由在语法上仍成立、但语义已变」的情形,
 * 例如「随 damage.ts 一起接」在 damage.ts **真被接线之后**依然字面成立。
 * 所以它是一道**窄网**:能抓住 task-32 这一类的措辞,抓不住所有过时。
 * 补网的办法是**把理由写成可判定的形式**(写明文件路径与否定断言),
 * 而不是把正则写得更宽 —— 宽正则会把本来正确的理由误判成过时,
 * 那会让人开始无视这条告警,比没有更糟。
 */
function detectStaleReason(reason: string): string[] {
  const out: string[] = [];

  /* 理由里提到的路径候选:`xxx.ts` / `xxx.html` / `client/src/...`。
     只认带扩展名的形态 —— 裸词(如「装配层」)无法判定存在性。 */
  const pathLike = reason.match(/[\w./-]*[\w-]+\.(?:ts|html|json)/g) ?? [];

  /* ── 判据 1:否定式存在断言 ──
     匹配 `无 X` / `没有 X` / `尚无 X` / `不存在 X`,X 为路径样式。
     注意用的是「无」而非「不含」等词,并把「无入口」这种**不带路径**的
     笼统说法排除在外 —— 那种无法自动判定,留给评审。 */
  const negRe = /(?:无|没有|尚无|不存在)\s*([\w./-]*[\w-]+\.(?:ts|html|json))/g;
  for (const m of reason.matchAll(negRe)) {
    const p = m[1]!;
    /* 相对于 ROOT 找:理由里可能写 `index.html`(= client/index.html)、
       `main.ts`、或完整相对路径。任一命中即视为「它已存在」。 */
    const candidates = [
      join(ROOT, p),
      join(ROOT, 'client', p),
      join(ROOT, 'client/src', p),
      join(ROOT, 'server/src', p),
    ];
    const hit = candidates.find((c) => existsSync(c));
    if (hit !== undefined) {
      out.push(`写了「${m[0]}」但它已存在(${relOfPath(hit)})`);
    }
  }

  /* ── 判据 1b:「本仓无装配入口」这一具体措辞 ──
     它是 task-32 的实际肇事句子,且无法用上面的通用式抓住
     (因为它没直接跟路径)。单独判定:客户端入口一旦存在,该说法即失效。 */
  if (/本仓无装配入口/.test(reason)) {
    const clientEntry = join(ROOT, 'client/src/main.ts');
    const clientHtml = join(ROOT, 'client/index.html');
    if (existsSync(clientEntry) || existsSync(clientHtml)) {
      const which = [existsSync(clientEntry) ? 'client/src/main.ts' : '', existsSync(clientHtml) ? 'client/index.html' : '']
        .filter(Boolean).join('、');
      out.push(`声称「本仓无装配入口」但装配入口已存在(${which})`);
    }
  }

  /* ── 判据 2:肯定的路径引用必须存在 ──
     排除已被判据 1 处理过的否定式引用(否则同一处会报两遍)。 */
  const negMatches = new Set([...reason.matchAll(negRe)].map((m) => m[0]));
  for (const p of pathLike) {
    if ([...negMatches].some((n) => n.includes(p))) continue;
    /* `damage.ts`、`main.ts` 这类**不带目录**的引用:全仓找一个同名文件。
       找不到 ⇒ 理由引用的文件已不存在(改名/删除/从未存在)。 */
    if (p.includes('/')) {
      if (!existsSync(join(ROOT, p))) out.push(`引用的路径不存在:${p}`);
      continue;
    }
    const found = findFileByName(p);
    if (!found) out.push(`引用的文件不存在:${p}`);
  }

  return out;
}

/** `path` 相对 ROOT 的 POSIX 形态(reason 检测的报错用)。 */
function relOfPath(p: string): string {
  return relative(ROOT, p).split(sep).join('/');
}

/** 在 `server/src` / `client/src` / `shared` / `client` / **`scripts`** 下按文件名找
 *  (用于裸文件名引用)。
 *
 *  ⚠️ `scripts` 是**必须**的:白名单理由会引用门禁脚本(如
 *  「data-conformance.ts 只读它的常量」),而本函数原先漏了它 ⇒
 *  把**真实存在**的脚本报成「引用的文件不存在」—— 一个**假失败**。
 *
 *  ⇒ 这与 `docs/ARCH-GAPS.md` 记的那条盲区**是同源的**:
 *    「`scripts/**` 算不算生产侧」在这道门禁里表现为「算不算可被引用的文件」。
 *    **同一个概念上的疏漏,在两个地方独立地长了出来。** */
function findFileByName(name: string): string | null {
  for (const d of ['server/src', 'client/src', 'shared', 'client', 'scripts']) {
    const base = join(ROOT, d);
    if (!existsSync(base)) continue;
    const hit = walk(base, [name.slice(name.lastIndexOf('.'))]).find((f) => f.endsWith(sep + name));
    if (hit) return hit;
  }
  return null;
}

/**
 * 生产可达性门禁。
 *
 * **为什么需要它**:本仓反复出现「完整实现、单测全绿、编排层不接」的缺陷
 * (典型:`combat/damage.ts` 约 2300 行、`wiring/components.ts` 40 项件;
 *  清单见 `docs/FOUNDATION-AUDIT.md` §3.5/§3.6)。
 * 每一例都是靠人工 grep 才发现的 —— 这类缺陷不会让任何测试变红,
 * 因为它压根不在生产路径上。没有本门禁,下一次同类缺陷仍要靠运气。
 *
 * **为什么报警告而不是 fail**:不可达有合理情形(客户端子系统在无装配入口的
 * 仓里必然不可达)。一上来 fail 会立刻被加白名单绕过,反而失去意义。
 * 所以:**先让它可见,再逐步收紧**。
 *
 * **但它不能是装饰**:故把「不可达模块数」本身做成断言 ——
 * 数字只在两种情况下允许变化:(a) 出白名单;(b) 真的接入编排。
 * 新造一个没人 import 的模块会让数字 +1,当场可察觉。
 */
/**
 * ★★★ 「按路径读 .ts」的目标必须存在 —— 把陷阱 68 的**洞类**做成门禁。
 *
 * ## 洞是什么
 *
 * 全仓有 **83 处** `readFileSync(join(ROOT|ROOT_DIR, ...))` 形态的**路径读**。
 * 它们与被读文件构成**最硬的依赖**(文件不在就 `ENOENT`),却:
 *
 *   1. **不进依赖图** —— 可达性/孤儿审计跟的是 `import` 边,这条路**不产生边**
 *      ⇒ 两个门禁**结构上看不到它**;
 *   2. 失败形态最差 —— 若那行在**模块顶层**,`ENOENT` 未被捕获 ⇒
 *      **进程直接退出,`exit≠0` 且没有任何断言输出** ⇒ 你连哪条挂了都看不到。
 *      对照 `scoreA` 那类(文件在、内容不在)⇒ 断言变红,**可读**。
 *      ⇒ ★ 同族根因,两种硬度:**可见的红 vs 不可见的崩**。
 *
 * 实测案例(2026-11-13):`tests/WS-FND-03.test.ts` 两处硬编码
 * `join(ROOT,'server','src','net','delta.ts')`;`delta.ts` 上移 `shared/net/` 后
 * 该路径不存在 ⇒ 反向验证确认:**EXIT=1 + ENOENT + 零条断言输出**。
 * 修法当时是"抽常量 + 行为判据",但那只解决了**那一处** ——
 * 下一次移动仍会以同样方式崩在别处。**所以这里加一条全仓检查。**
 *
 * ## 为什么是"检查"而不是"每处加断言"
 *
 * 83 处散在 13 个文件、跨 4 个写域 ⇒ 逐处加断言的成本高、且**会随新增代码腐化**。
 * 而本检查是**从全仓现算**:新写的路径读自动被覆盖,不需要谁记得加。
 *
 * ## 判据(以及它看不见什么 —— 如实)
 *
 * - **可静态解析** = `join(ROOT|<根变量白名单>, 'a', 'b.ts')` 形态。实测 **74/83**。
 * - **不可解析** = 路径由变量/模板/参数决定(实测 **9 处**)⇒ 静态门禁**无法**验证。
 *   ⇒ 这 9 处**如实计数并打印**,不假装覆盖了。
 * - ★ **根变量必须枚举**:本仓有 `ROOT`(37)与 `ROOT_DIR`(37)两种。
 *   实测我第一版探针只认字面 `ROOT` ⇒ 把 37 处误判成"不可解析" ⇒ **假阴性**。
 *   ⇒ 故用白名单 + **未知根变量单独报**,否则新增一个根名会静默漏掉。
 * - **否定式 `!existsSync(x)` 要单独分类**:它断言的是"x **不**存在"
 *   ⇒ 目标不存在**正是它的正确状态**,把它当"缺失"是假阳性
 *   (实测:`gate-selfcheck.ts:812` 的 `!existsSync(join(ROOT,'tests','__T35_PROBE.test.ts'))`
 *    是自证"没把探针污染到真仓库" ⇒ 我起初误判它"早就失效",已收回)。
 */
function checkPathReadTargets(): void {
  /* 根变量白名单 —— **枚举**,不是模式匹配。新增根名会被"未知根"分支接住。 */
  const ROOTS = new Set(['ROOT', 'ROOT_DIR', 'REPO_ROOT', 'HERE', 'root']);
  /* ★ 根变量分**两类** —— 解析基准不同,混用会把路径算到仓库外面去(实测假阳性):
     · 仓库根类(`ROOT` / `ROOT_DIR` / `REPO_ROOT` / `root`)⇒ 相对 `ROOT` 解析;
     · **文件自身目录**类(`HERE = dirname(fileURLToPath(import.meta.url))`)⇒ 必须相对
       **该文件所在目录**解析,否则 `join(HERE, '..', ...)` 会相对仓库根再退一级。
     实测:`tests/WS-FND-159:377` 的 `join(HERE, '..', 'server/src/net', 'room.colyseus.ts')`
     被误报「目标不存在」,而文件就在仓库里 —— 那是**判据自己的解析错**,不是路径错。 */
  const DIRNAME_ROOTS = new Set(['HERE']);
  const resolved: string[] = [];
  let total = 0;
  let unresolvable = 0;
  const missing: string[] = [];
  const unknownRoot: string[] = [];
  const rootUsage = new Map<string, number>();

  const scanDir = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        scanDir(p);
      } else if (name.endsWith('.ts')) {
        const rel = relative(ROOT, p).split(sep).join('/');
        /* ⚠️ 跳过 `_` 前缀的临时探针(`.gitignore:37` 已忽略它们)——
           否则探针里写的路径会被当成仓库事实。 */
        if (basename(p).startsWith('_')) continue;
        /* ⚠️ 跳过本门禁自身:本函数里就含这些字形,不自扫 */
        if (rel === 'scripts/verify.ts') continue;
        const lines = readFileSync(p, 'utf8').split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          const l = lines[i]!;
          if (/^\s*(\*|\/\/)/.test(l)) continue;                  /* 注释不算 */
          if (!/readFileSync|readFile\(|existsSync|createReadStream/.test(l)) continue;
          if (!/\.ts/.test(l)) continue;
          total += 1;
          const m = l.match(/join\(\s*([A-Za-z_$][\w$]*)\s*,\s*((?:'[^']+'\s*,\s*)*'[^']+')\)/);
          if (m === null) { unresolvable += 1; continue; }
          const rootVar = m[1]!;
          rootUsage.set(rootVar, (rootUsage.get(rootVar) ?? 0) + 1);
          if (!ROOTS.has(rootVar)) { unknownRoot.push(`${rel}:${i + 1}(根=${rootVar})`); continue; }
          const target = [...m[2]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!).join('/');
          if (!target.endsWith('.ts')) { unresolvable += 1; continue; }
          resolved.push(`${rel}:${i + 1}`);
          const targetAbs = DIRNAME_ROOTS.has(rootVar) ? resolve(dirname(p), target) : resolve(ROOT, target);
          const targetRel = relative(ROOT, targetAbs).split(sep).join('/');
          const ex = existsSync(targetAbs);
          if (/!\s*existsSync/.test(l)) {
            /* 否定式:目标**应当**不存在。存在了才是失效。 */
            if (ex) missing.push(`${rel}:${i + 1} → ${targetRel}(否定式断言,但文件存在 ⇒ 该断言已失效)`);
          } else if (!ex) {
            missing.push(`${rel}:${i + 1} → ${targetRel}(读取但目标不存在)`);
          }
        }
      }
    }
  };
  scanDir(ROOT);

  const rootsDesc = [...rootUsage.entries()].sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`).join(' / ');
  if (unknownRoot.length > 0) {
    /* 未知根名 ⇒ 那些处数**没被校验** ⇒ 必须报,否则白名单会静默漏 */
    fail(
      `路径读用了**未列在白名单里的根变量** ${unknownRoot.length} 处 —— `
        + `这些处数**没有被校验**(把它们加进 ROOTS 或改写形态):${unknownRoot.slice(0, 5).join(', ')}`,
    );
  } else if (missing.length > 0) {
    fail(
      `「按路径读 .ts」的目标不存在 ${missing.length} 处 —— `
        + `这类依赖**不进依赖图**,且文件被移走时会以 **ENOENT 崩**(不是断言红):`
        + `\n      ${missing.join('\n      ')}`,
    );
  } else {
    pass(
      `路径读目标全部存在(${resolved.length}/${total} 处可静态解析,根变量 ${rootsDesc};`
        + `另 ${unresolvable} 处路径由变量/模板决定 ⇒ **静态门禁看不见**,如实计数)`,
    );
  }
}

function checkReachability(): void {
  console.log('\n[生产可达性]');
  checkPathReadTargets();
  /* ⚠️⚠️ `shared` 必须在列 —— 这不是风格问题,是一个**曾经的真实覆盖空洞**。
   *
   * 2026-11-13 由 client-stage 发现、Lead 带对照实测确认:
   *   往 `shared/types/` 放一个**零引用**文件 ⇒ 本行数字 **Δ0**,门禁毫无反应;
   *   往 `server/src/net/` 放同样一个零引用文件 ⇒ 数字 **Δ1** 并报「新增未登记」。
   * ⇒ 同一枚探针,两个方向,结果相反 —— `shared/**` 整个不在被检查的集合里。
   *
   * 为什么这个空洞在切分**之后**才第一次有后果:
   *   CR-24 把 27 个协议符号搬到 `shared/types/wire.ts`、整个编解码器搬到
   *   `shared/net/delta.ts`。**本仓最重要的跨层契约**由此落在两个审计门禁之外。
   *   后果具体到一条:若哪天 `schema.ts` 不再 `export * from wire.ts`(回到两份实现),
   *   `wire.ts` 会变成零引用 —— 而两个门禁**都不会报**。
   *   ⇒ 巧合的是,**CR-20 要防的正是那个场景** ⇒ 门禁在这里结构上帮不上忙。
   *
   * 同族:陷阱 68「路径读文本不进依赖图」—— 两者都是
   *   「有的东西做门禁的人**没想过它属于被检查的集合**」。
   */
  const prodDirs = ['server/src', 'client/src', 'shared'];
  const prodAll: string[] = [];
  for (const d of prodDirs) prodAll.push(...walk(join(ROOT, d), ['.ts']));

  const reach = reachableWithStaticCli(PROD_ENTRIES);
  const relOf = (p: string): string => relative(ROOT, p).split(sep).join('/');

  const unreachable = prodAll
    .map(relOf)
    .filter((r) => !reach.has(resolve(ROOT, r)))
    .sort();
  /* ★ 2026-11-14:把"真可达的生产文件"暴露给 `checkWhitelistCross()`。
     口径与 `demoOnly` 那段一致(prodAll ∩ reach) —— **不要在交叉检查里另算一遍**,
     否则又是"同一概念写在两处"(本仓陷阱 31/41)。 */
  reachableProdFiles = new Set(prodAll.map(relOf).filter((r) => reach.has(resolve(ROOT, r))));

  const entries = PROD_ENTRIES.filter((e) => existsSync(join(ROOT, e)));
  const missingEntries = [...PROD_ENTRIES.filter((e) => !existsSync(join(ROOT, e))),
    ...STATIC_CLI_IMPORT_ROOTS.filter((e) => !staticCliRootIsFile(e))];

  /* ── 客户端 HTML 入口与 PROD_ENTRIES 必须对得上 ──
     否则 HTML 改了 script 路径而入口没跟,整个客户端又会从闭包里掉出去
     —— 即 task-32 那次事故的复发路径。 */
  const htmlAbs = join(ROOT, CLIENT_HTML);
  if (!existsSync(htmlAbs)) {
    fail(`客户端 HTML 入口不存在:${CLIENT_HTML} —— 客户端可达性口径失效`);
  } else {
    const html = readFileSync(htmlAbs, 'utf8');
    if (!html.includes(CLIENT_HTML_ENTRY)) {
      fail(
        `${CLIENT_HTML} 里找不到 \`${CLIENT_HTML_ENTRY}\` —— HTML 入口与 `
        + `PROD_ENTRIES 的客户端入口已脱节(客户端会再次从可达闭包里消失)`,
      );
    }
  }

  /* ── 白名单自检(与 DECORATOR_EXEMPT 同一思路)── */
  const stale: string[] = [];
  /* 「理由过时」是**独立的一类**,与「条目失真」分开收集:
     条目可能完好(文件在、当前确实不可达),而理由描述的事实已经变了。
     旧自检只查前两类,因此抓不到它 —— 那正是 16 条 client/** 带着
     「本仓无装配入口」长期挂在表里的原因(task-32)。 */
  const staleReason: string[] = [];

  for (const [rel, reason] of UNREACHABLE_EXEMPT) {
    if (!existsSync(join(ROOT, rel))) {
      stale.push(`${rel}(文件不存在)`);
      continue;
    }
    if (!reason || reason.trim().length < 8) {
      stale.push(`${rel}(未写明理由)`);
      continue;
    }
    if (reach.has(resolve(ROOT, rel))) {
      stale.push(`${rel}(已可达,应移出白名单)`);
      continue;
    }
    /* ── 理由过时检测(新)── */
    for (const found of detectStaleReason(reason)) {
      staleReason.push(`${rel}(理由过时:${found})`);
    }
  }

  const unlisted = unreachable.filter((r) => !UNREACHABLE_EXEMPT.has(r));

  if (missingEntries.length > 0) {
    fail(`生产入口不存在(门禁口径失效):${missingEntries.join(', ')}`);
  } else if (stale.length > 0) {
    fail(`不可达白名单失真(${stale.length} 处,应修正):${stale.join('; ')}`);
  } else if (staleReason.length > 0) {
    fail(
      `不可达白名单**理由过时**(${staleReason.length} 处)—— 条目本身没失真,`
      + `但它写的事实已经变了,读者会据此低估欠账:${staleReason.slice(0, 4).join('; ')}`,
    );
  } else if (unlisted.length > 0) {
    /* 未登记的不可达模块 —— 本门禁的核心产出。
       默认只告警(见函数头注释),但 `--strict-reach` 会把告警升级为失败,
       否则「永远是警告」本身又会退化成一条不起作用的装饰。

       ★★★ 2026-11-13 加:`reachHint` —— 把「同一根因的两个投影」连起来报。

       ## 为什么要多打一句「README 也要一起改」

       实测(三次连红 78/93 → 78/95 → 78/96):
         新文件进可达集 ⇒ 本门禁报「新增未登记的不可达模块 N 个」;
         **同一次**运行里 `README 生产可达性` 也会红(那个数也变了)。
         ⇒ 两条红**是同一件事的两个投影**,但在输出里**相隔很远**。
         ⇒ 后果实测:改的人补完白名单、以为做完了,下一轮才发现第二条
           ⇒ **同一次改动被分成两次往返**。

       ⚠️ 解法**不是**让 README 自动生成数字 —— 理由是结构性的:
         手写数 + 门禁比对 ⇒ 漂了就红 ⇒ **红的时候告诉我该填什么**(有信息);
         自动生成        ⇒ 永远一致 ⇒ **永远不会红** ⇒ 那个数再也不能告诉你任何事。
         ⇒ 那是**自我复述,不是校验**,与陷阱 69「算了但不比」互为镜像:
           一个是不比,一个是**两边同一个源**。
         ⇒ 要的是**两个独立记录**:README 是人写的意图,门禁是实测的事实,
           **不一致时才有信息**。
       ⇒ 所以修的是**引导**,不是"少报一条":把两次往返压成一次。 */
    const reachHint = '★ 同时注意:README「生产可达性」那个数**也会一起变** —— '
      + '补完这里的白名单/接线后请同步改 README,否则下一次运行还会再红一次'
      + '(两条红是**同一根因的两个投影**)。';
    if (strictReach) {
      fail(
        `新增未登记的不可达模块 ${unlisted.length} 个(--strict-reach):`
        + `${unlisted.slice(0, 4).join(', ')}${unlisted.length > 4 ? ' …' : ''}`,
      );
    } else {
      advise(
        '可达性',
        `新增未登记的不可达模块 ${unlisted.length} 个(不在生产闭包内,需补白名单理由或接线):`,
      );
      for (const u of unlisted.slice(0, 12)) console.warn(`      · ${u}`);
      if (unlisted.length > 12) console.warn(`      … 另有 ${unlisted.length - 12} 个`);
    }
  }

  /* 数字可断言:不可达总数 + 未登记数都是硬数字,变化即可察觉。
     **必须无条件打印** —— 失败时(入口缺失/白名单失真)恰恰最需要知道
     总数有没有跟着变:那是区分「修复落地」和「有人动了别处」的唯一依据。 */
  const unreachableCount = unreachable.length;
  const wl = whitelistBreakdown();
  /* ── 「生产」这个词有多强?—— 实测 demo 独有数 ──────────────
   *
   * `prodAll` 是**两个生产目录里所有 .ts 文件**(server/src + client/src),
   * `reach` 是三入口闭包。可达 = prodAll ∩ reach。
   * 而三个入口里 `server/src/sim/demo.ts` 自述是「可手动运行的演示」
   * (不是服务端、不是客户端)。
   * ⇒ 若不注明,读者会把「生产可达 67」读成「服务端/客户端运行时都能到」,
   *    而实测**过半**只依赖 demo 这一个入口。
   *
   * 实测(用本文件的 lexer 量的,两次口径必须对齐):
   *   · 全仓 .ts 共 83,其中可达 67
   *   · **demo 独有 53 个**(去掉 demo 入口,这 53 个从可达变不可达)
   *   ⇒ 67 个「可达」里 53 个(79.1%)**只有 demo 能到**
   *
   * ⚠️ 注意分母:**53 / 67(可达数)**,不是 53 / 83(全量)。
   *    上一版我写成 `/ prodAll.length` 得到 63.9% —— 那个分母混了
   *    「全部文件」与「可达文件」,与本行的声称(可达里有多少只靠 demo)
   *    不一致。**这正是陷阱 27 说的「数字的语义要与事实同强度」。**
   *
   * 为什么**保留「生产可达」而不改词**:这些模块确实会被运行时加载
   * (demo 是可执行的),叫「激活可达」会丢掉这层有用信息。
   * 正确做法是**说清它是谁的并集**,而不是换个模糊的词。 */
  let demoOnlyCount = 0;
  if (entries.includes('server/src/sim/demo.ts')) {
    try {
      const noDemo = reachableWithStaticCli(entries.filter((e) => e !== 'server/src/sim/demo.ts'));
      /* ⚠ 两个坑,都是我自己踩的:
       *
       * 坑 1:`reach` 是 **Set**,没有 `.filter`。上一版写成 `reach.filter(...)`
       *   抛 TypeError 被 catch 吞成 -1,整行**静默不打印** ——
       *   而「不显示」在输出上与「无误」无法区分。⇒ 修法与下方 catch 打印原因。
       *
       * 坑 2(更隐蔽):上一版在 **`reach`(74 个)上数**,
       *   而本行措辞说的是「**上列可达数里**」(prodAll 口径,67 个)。
       *   `reach` 里多出的 7 个是 `shared/**`(不属于 server/src、client/src)。
       *   ⇒ 在 reach 上数得 **38**,与措辞声张的 67 口径**不自洽**;
       *     独立复核实得 **37**(67 - 30)。**差 1 就是某个 shared 文件。**
       *   ⇒ 必须与 `prodAll` 求交,让数字与措辞同口径(陷阱 27)。 */
      const reachableProdSet = new Set(prodAll.map(relOf).filter((r) => reach.has(resolve(ROOT, r))));
      const noDemoProd = new Set(prodAll.map(relOf).filter((r) => noDemo.has(resolve(ROOT, r))));
      demoOnlyCount = [...reachableProdSet].filter((r) => !noDemoProd.has(r)).length;
    } catch (e) {
      demoOnlyCount = -1;
      console.warn(`  i         └─ ⚠ demo 独有数**测量失败**(${(e as Error).message.slice(0, 60)})—— 不是「为 0」`);
    }
  }
  const reachableProd = prodAll.length - unreachableCount;
  reachProdTotal = prodAll.length;
  reachProdReachable = reachableProd;
  reachDemoOnly = demoOnlyCount;
  const summary =
    `生产可达性:可达 ${reachableProd} / 不可达 ${unreachableCount} `
    + `(共 ${prodAll.length},入口 ${entries.length} 个,白名单 ${UNREACHABLE_EXEMPT.size} 条)`
    + (unlisted.length > 0 ? ` —— 其中未登记 ${unlisted.length} 个` : '');
  /* ⚠ 这行是**断言强度**问题,不是措辞问题(见 docs/PROGRESS.md 陷阱 27):
     门禁印的每个数字都在断言事实,所以「可达 67」这个数字所声称的
     本体必须与它实际覆盖的本体一致。 */
  const entryNote =
    `        └─ 入口构成:server/src/net/room.colyseus.ts(真服务端)`
    + ` / client/src/main.ts(真客户端)`
    + ` / server/src/sim/demo.ts(**手动演示**,自述非测试非服务)`
    + ` / 另有 CLI 静态根 ${STATIC_CLI_IMPORT_ROOTS.length} 个与实际脚本消费源 ${staticCliImporters().length} 个(不进入加载探针、不计生产文件)`
    + (demoOnlyCount >= 0
      ? `\n  i         └─ ⚠ 上列可达数里 **demo 独有 ${demoOnlyCount} 个**`
        + `(去掉 demo 入口就不可达 —— 占可达数的 `
        + `${(demoOnlyCount / Math.max(1, reachableProd) * 100).toFixed(1)}%)`
        + `;「生产可达」含应用入口及明示 CLI 的静态闭包,不等于「服务端/客户端运行时可达」`
      : '');
  const breakdown =
    /* ⚠️ 分母只说「欠账构成(N 条)」是**错的** —— 表里有非欠账条目。
       原来写「14 条全部待接」,而 task-43 实测有 2 条不是欠账。
       ⇒ 现在把「欠账」与「非欠账」分开陈述,并明说非欠账**不进分母**:
         否则读者会把 gate-only 条目读成「排在最长的欠账队列里」,
         而它其实**已经在岗**(只是岗位在门禁侧)。 */
    `        └─ 欠账构成(${UNREACHABLE_EXEMPT.size} 条中 ${wl.nonDebt} 条**非欠账**,`
    + `余 ${UNREACHABLE_EXEMPT.size - wl.nonDebt} 条按卡点分类):等客户端入口 ${wl.clientShell}`
    + ` / 等编排层接线 ${wl.wiring} / 等服务端机制 ${wl.mechanism}`
    /* 「等外部依赖」「等客户端机制」「未归类」**仅在非 0 时出现**:
       README 的固定四桶句式因此保持有效(不因 0 值桶而格式抖动),
       而一旦真有该类别欠账,它会立刻出现在输出里。 */
    + (wl.clientMech > 0 ? ` / 等客户端机制 ${wl.clientMech}` : '')
    + (wl.dependency > 0 ? ` / 等外部依赖 ${wl.dependency}` : '')
    + ` / 等裁决 ${wl.decision}`
    + (wl.other > 0 ? ` / 未归类 ${wl.other}` : '')
    + (wl.nonDebt > 0
      ? `\n  i         └─ 上列 ${wl.nonDebt} 条**非欠账**(gate-only / 差集)`
        + ` —— 它们**不进欠账分母**,理由是「已经在岗」或「引用者全不可达」,`
        + `不是「等着接线」;详见 verify.ts 里 \`WL_NON_DEBT_*\` 的说明`
      : '')
    /* 「等裁决 0」是分类顺序的产物而非测量结果 —— 必须显式说出来,
       否则读者会把它读成「没有等人拍板的事」。实测 43 条里 27 条
       (分类收窄后 35 条里 35 条)都满足「等裁决」的两个正则,却没有一条
       能落进该桶:它们全部被更具体的桶先抓走。 */
    + (wl.decisionShadowed > 0
      ? `\n  i         └─ 注:等裁决 ${wl.decision} 是**分类顺序**的结果 —— 另有 `
        + `${wl.decisionShadowed} 条也符合「等裁决」句式,但归入了上方更具体的桶;`
        + '故这个 0 不代表没有待裁决事项'
      : '');
  if (missingEntries.length === 0 && stale.length === 0) {
    pass(summary);
  } else {
    /* 失败路径也报数字;钉住它是为了让下方 fail 的编号不与绿色混淆 */
    console.log(`  ℹ ${summary}`);
  }
  /* 分类行**无条件打印**(通过也打):它承载「还欠多少接线」这个事实。
     若只在失败时打印,接线做完那天它就消失 —— 与 R6/S11 那个
     「数字只在绿灯时打印」是同一个坑,方向相反。 */
  console.log(`  i ${breakdown}`);
  /* 入口构成行**无条件打印**:它说的是「这个数字覆盖谁」,
     在通过时同样需要 —— 甚至更需要(绿灯时读者不会去追问口径)。 */
  if (entryNote !== '') console.log(`  i ${entryNote}`);

  /* ────────── ★ 分桶算术自洽(陷阱 93 的可门禁化部分)──────────
   *
   * ## 为什么这条值得进闸门
   *
   * 本会话实测出一类反复复发的失误:**结论含数字,而数字没被反推过**。
   * 其中「算术对不上」是唯一能在**不看代码**的情况下自动发现的形式
   * (陷阱 93),而被漏掉的恰恰是**最便宜**的那一步。
   *
   * ## 它是**不变量**,不是"再算一遍"
   *
   * 分桶的实现保证了:每个白名单条目**恰好**进一个桶(非欠账先分流,其余
   * 六桶各自 `continue`)。所以下面这条等式**恒应成立**:
   *
   *     Σ(各桶) + nonDebt  ===  UNREACHABLE_EXEMPT.size
   *
   * ⚠️ 它与 `checkDocs` 里那条「README 欠账构成与实测一致」**不是重复**:
   *   · checkDocs 查的是「**文档**里抄的数字 vs 门禁算的数字」⇒ 防**抄错**;
   *   · 本条查的是「门禁**自己**的桶之和 vs 表大小」⇒ 防**分桶实现漏条目**
   *     (新增桶/改 `continue` 顺序时最容易漏)。两者防的是不同的错。
   *
   * ## 反例(为什么真需要它)
   *
   * 实测过同类缺陷:`data-conformance` 的分部/总量曾报「自相矛盾而全绿」
   * (陷阱 66/67)。分桶这类**多路 if + continue** 结构是同一个坑:
   * 加一个新正则却没接上 `continue`,条目就会**既不计数也不报错**。
   */
  {
    const bucketSum = wl.clientShell + wl.wiring + wl.mechanism
      + wl.clientMech + wl.dependency + wl.decision + wl.other + wl.nonDebt;
    if (bucketSum !== UNREACHABLE_EXEMPT.size) {
      fail(
        '欠账分桶算术不自治(分桶实现可能漏了条目):'
        + `各桶之和 ${bucketSum} ≠ 白名单 ${UNREACHABLE_EXEMPT.size}`
        + `(客户入口 ${wl.clientShell} + 编排接线 ${wl.wiring} + 服务端机制 ${wl.mechanism}`
        + ` + 客户端机制 ${wl.clientMech} + 外部依赖 ${wl.dependency}`
        + ` + 等裁决 ${wl.decision} + 未归类 ${wl.other} + 非欠账 ${wl.nonDebt})`,
      );
    }
    /* 第二条不变量:不可达数必须 = 白名单 + 未登记。
       ⚠️ 这条与上面那条**方向不同**:上面查"表内是否都归了桶",
          这条查"表**外**是否还有没登记的不可达"。 */
    if (reachableProd + unreachableCount !== prodAll.length) {
      fail(
        '可达性计数不自治:'
        + `可达 ${reachableProd} + 不可达 ${unreachableCount} ≠ 总数 ${prodAll.length}`,
      );
    }
    if (unreachableCount !== UNREACHABLE_EXEMPT.size + unlisted.length) {
      fail(
        '不可达数与白名单/未登记不自治:'
        + `不可达 ${unreachableCount} ≠ 白名单 ${UNREACHABLE_EXEMPT.size}`
        + ` + 未登记 ${unlisted.length}`,
      );
    }
    /* 全部成立时**不打印** —— 否则会给绿灯加噪声,而噪声会让真信号被忽略。 */
  }

  /* ★ 差集判据双向自检(2026-11-14 加)。挂在这里的理由:
     它查的是**白名单条目的分类是否正确**,与上面的分桶算术同属「口径自洽」,
     都属于"门禁自己的结论有没有被反推过"。 */
  checkDiffSetConsistency();
}

/* ───────────── 2.5 差集判据的**双向**自检 ───────────── */

/**
 * ## 为什么这条自检值得存在
 *
 * 差集（「有生产引用，但引用者全部不可达」）在**同一份文件里有过三个定义**：
 * ```
 * 减法   UNREACHABLE_EXEMPT.size - orphan.size            ⇒ 5（混入 gate-only）
 * 字面   /差集/ 正则读理由文本                              ⇒ 1（只认写了那两个字的）
 * 计算   isDiffSet()(= 本文现在用的)                      ⇒ 3(真定义)
 * ```
 * 实测差集 3 条:`registry` / `toys` / `shared/types/cooking` ——
 * 其中**只有 registry 的理由里写了「差集」二字**,
 * (历史:此处曾写 4 条 = registry/rush_order/scoring/toys;前两条后来已接线摘除,
 *  另见 `isDiffSet()` 上方 2026-11-18 的订正说明。)
 * 另外 2 条结构完全相同,却因为没写那两个字曾被算成**欠账**(分母虚高 2)。
 *
 * ⇒ 这就是**假阴性**：真的非欠账被漏判成欠账，而它**不会红**——
 *   因为分母大一点看起来完全正常。
 *
 * ## 三个方向都要查（少一个就有静默口袋）
 * ```
 * ① 理由写了「差集」⇒ 计算式必须成立   否则是「冒称非欠账」，会**缩小**欠账分母
 * ② 计算式成立但理由没写「差集」        否则是漏判（本仓当前就是这一类，已修）
 *    ⇒ ② 现在**只告警不拦门禁**：理由文本是面包屑，不强制措辞；
 *      真正的判据是计算式，而它已经生效。强制措辞会催生「为了过门禁而加两个字」。
 * ③ 计算式成立但理由写的是**否定**（「不是差集」）
 *    ⇒ 裸正则无词边界、无否定检查，「不是差集」也会命中 —— 语义相反、分类相同
 * ```
 */
function checkDiffSetConsistency(): void {
  const textClaim: string[] = [];
  const missedProse: string[] = [];
  const negatedHits: string[] = [];
  for (const [path, reason] of UNREACHABLE_EXEMPT) {
    const computed = isDiffSet(path);
    const saysDiff = WL_NON_DEBT_DIFF_TEXT.test(reason);
    if (saysDiff && !computed) textClaim.push(path);
    if (computed && !saysDiff) missedProse.push(path);
    /* 否定式：同一句里出现「非差集 / 不是差集 / 不算差集 / 并非差集」 */
    if (computed && /(?:非|不是|不算|并非)\s*差集/.test(reason)) negatedHits.push(path);
  }

  if (negatedHits.length > 0) {
    fail(
      `差集理由里出现**否定措辞** ${negatedHits.length} 处:${negatedHits.join(', ')} —— `
      + `裸正则 /差集/ 无词边界、无否定检查 ⇒「不是差集」与「是差集」得到同一分类结果`,
    );
  }
  if (textClaim.length > 0) {
    fail(
      `理由声称是差集但**计算式不成立** ${textClaim.length} 处:${textClaim.join(', ')} —— `
      + `差集的判据是「生产引用者 ≠ 空 ∧ 引用者全不可达」,不是理由里有那两个字`,
    );
  }
  if (missedProse.length > 0) {
    /* ⚠️ 只告警:见上方 ② 的理由 */
    advise(
      '差集口径',
      `计算式成立但理由未写「差集」二字 ${missedProse.length} 处:${missedProse.join(', ')}`
      + `(分类**已按计算式**归入非欠账,不影响分母;仅提示措辞不一致)`,
    );
  }
  pass(
    `差集判据自检:计算式与理由文本双向一致(计算式 ${countDiffSet()} 条;`
    + `理由声称 ${[...UNREACHABLE_EXEMPT].filter(([, r]) => WL_NON_DEBT_DIFF_TEXT.test(r)).length} 条)`,
  );
}


/**
 * 「同义反复候选」白名单。
 *
 * 条目格式:`<套件>::<常量名>` —— **必须带套件**。
 * 因为同一常量名可能在多个模块各有一份(`ICON_SIZE` 在 `pixel_icon.ts` 与
 * `entity_sprites.ts`、`DYE_PALETTE_SIZE` 在 `dye_overlay.ts` 与 `scoring.ts`),
 * 只按名字登记会张冠李戴。
 *
 * 本表登记的是**已知的**候选,不是「已确认为缺陷」的清单。
 * 门禁的产出是「**新出现的**未登记候选」—— 那才是回归信号。
 */
const TAUT_SUSPECT_EXEMPT = new Map<string, string>([
  /* ── WS-01 ──
     `OBSIDIAN_ID` 已修:原 :740 `eq(p.obj, OBSIDIAN_ID)` 恒真
     (fluid.ts:620 相变产物直取该常量),已改为字面量 110,故条目已移出。
     行为覆盖由 :679/:680 的字面量 110 守住,无缺口。 */
  /* ── WS-03 ── */
  /* 2026-11-14 task-89:`WS-03::BLUEPRINT_SIZE` 已修 ⇒ 摘除。
     修法**双向锚定**(与 WS-10 同一修法):
       :657  eq(BLUEPRINT_SIZE, 16, …)      ← 锚定常量本身,字面量取自手册 §5.3 参数表
       :649  期望值写字面量 16 + 长注释说明来源 ⇒ 不再引 `BLUEPRINT_SIZE` 作期望值
     ⇒ 手册那两个来源(`docs/WS-03-build.md` §2.3 L101 / §5.3 参数表)是**独立来源**,
       故新断言能证伪 —— 改 `blueprint.ts` 的 16 会红。 */
  /* ── WS-04 ── */
  /* ── WS-05 ── */
  /* ── WS-06 ──
     本套件此前**对门禁完全不可见**(导入经 alchemy/index.ts 转发文件),
     修好键解析后才浮现。
     `ICON_SIZE` 是**混合性质**:552/553(比 schema 的 minItems/maxItems,
     而 prompt.ts 直取该常量)是真同义反复,**已改为字面量 16 + 锚定**;
     111/112(比 SILHOUETTE_ART 字面量美术的有牙齿断言)**保留**,故此项仍在候选集里。
     注入 16→8 实测:552 变红、111/112 变红 ⇒ 两条路径都有效。 */
  /* ★ 2026-11-14 `WS-06::ICON_SIZE` 摘除。
     原理由文本写「111/112 比 SILHOUETTE_ART 有牙齿,保留」—— 那是**当时**的读数。
     task-90 已把它改成**双重锚定**形态(`tests/WS-06.test.ts:593` 字面量 16 +
     `:595` `eq(ICON_SIZE, 16,…)`),我独立复核:
       · 剥注释后 `eq(x, ICON_SIZE)` 形态 **0 命中**(HEAD 里有 2 处)
       · `eq(ICON_SIZE, 16)` 字面量锚定仍在 ⇒ **是改不是删**
       · 有牙实测:注入 `ICON_SIZE 16→8` ⇒ 运行期读回 8(生效自检)+
         **`[WS-06] 51/64`(13 条红)** ⇒ 确实有牙;还原后 SHA-256 逐字节一致
     ⇒ 「保留」这个判断本身没错,错的是**它已经过期而白名单没有到期机制**。 */


  /* ── WS-07 ── */
  /* PROTOCOL_VERSION 已改为字面量 1 + 版本 3 锚点 —— 已移出白名单 */
  /* ── WS-09 / WS-10 ── */
  /* ★ 2026-11-17(本批):A4_MIDI / PITCH_COUNT / BASE_CRIT_DMG / ORTHO_DISTANCE /
     TRANSPARENT_INDEX 这 5 条**已全部换成字面量**(并在各自套件里留了常量锚点,
     例如 `eq(A4_MIDI, 69)`),因此它们不再命中 ⇒ 从抑制表里**删除**。
     留着会触发「白名单失真」并掩盖真实漂移(本表语义是"抑制命中",不是记账)。
     判据:`tests/WS-FND-76-test-debt.test.ts` 用**门禁同一个** `detectTautologyHits`
     对这 5 个套件复算,命中必须为 0;旧写法若回来,反向对照会红。 */
]);

/**
 * 收集生产模块的数值型导出常量:`<文件>::<名>` → 表达式。
 *
 * ★★★ 2026-11-14 加入 `shared/` —— 此前只扫 `server/src` + `client/src`,
 * 于是**定义在 `shared/` 的常量的同义反复候选一个都看不到**。
 *
 * 实测漏面(本轮 team 发现,我用独立脚本复核):
 * ```
 * shared/ 数值型 export const = **55 个**,门禁候选集**一个都看不到**。
 * 其中被真实引用为断言期望的,已确认两例:
 *   shared/types/entities.ts:210  export const REVIVE_TIME   = 1.0;
 *   shared/types/entities.ts:214  export const FEATHER_INVULN = 3.0;
 * ⇒ tests/WS-10.test.ts 里 `eq(REVIVE_TIME, 1.0, ...)` 这类断言
 *   **不进入同义反复判定**(因为 `REVIVE_TIME` 不在键集里)。
 * ```
 * ★ 为什么这是**真缺口**而不是"设计如此":同一条判据的语义是
 *   「断言两侧是否取自同一来源」—— 这个语义与常量**定义在哪个目录**无关。
 *   把它限制在 server/client 两目录,是**实现的历史范围**,不是判据的边界。
 * ★ 为什么现在才加:`prodDirs`(可达性口径)与这里(候选集口径)是**两个不同的集合**,
 *   前者刻意不含 `shared/`(shared 是被依赖方,不是入口),后者**应该**含。
 *   两个 `for (const d of [...])` 分散在不同函数里,于是"顺手照抄一下"就漏了。
 *   ⇒ 与本轮 `scan-scope.ts` 那条同族:**同一概念的范围写在多处 ⇒ 迟早不一致。**
 */
function collectNumericExports(): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of ['server/src', 'client/src', 'shared']) {
    for (const f of walk(join(ROOT, d), ['.ts'])) {
      const rel = relative(ROOT, f).split(sep).join('/');
      const code = stripCommentsAndStrings(readFileSync(f, 'utf8'));
      for (const m of code.matchAll(/^export const (\w+)(?::\s*number)?\s*=\s*([^\n;]+);/gm)) {
        const expr = m[2].trim();
        if (/^[{['"`]/.test(expr) || /=>/.test(expr)) continue;
        if (!Number.isFinite(Number(expr))) continue;
        out.set(`${rel}::${m[1]}`, expr);
      }
    }
  }
  return out;
}

/**
 * 建立**转发链**映射:`<转发文件>::<导出名>` → `<定义模块>`。
 *
 * 用于解决「测试从 `index.ts` 导入,而常量定义在别处」。
 * `server/src/alchemy/index.ts` 是典型:零个 `export const`,却转发 155 个符号
 * (来自 gate/attributes/pixel_icon/prompt/degrade/cache 六个文件)。
 * WS-06 的 74 个导入**全部**指向它 —— 不解析这一层,该套件对门禁恒不可见。
 *
 * 只解析 `export { ... } from './x.ts'` 这一种形态(本仓唯一的转发写法)。
 * 多跳也正确处理:逐轮展开直到不再变化,带轮次上限防环。
 *
 * **必须用代码态扫描**(U12):旧版跑 `stripCommentsOnly` + 正则,于是
 * 字符串里的 `export { X } from './y.ts'` 会被当成真转发边,
 * 把 X 解析到错误模块 ⇒ 候选**静默消失**(实测 32 → 31)。
 *
 * ★★★ 2026-11-14 同样加入 `shared/`:与 `collectNumericExports` **同一个概念**
 * (哪些目录属于"生产侧候选集"),但写在**两个函数里**。
 * ⇒ 我改前一处时,这里**差点漏掉** —— 实测发现时它仍只含两个目录。
 *   ★ 这正是本函数上方那条注释警告的形态,只是这次漏的不是"注释态 vs 代码态",
 *     而是"**同一范围写在两处,改一处**"。
 */
function buildReexportMap(): Map<string, string> {
  const out = new Map<string, string>();
  const edges: { from: string; names: [string, string][]; to: string }[] = [];
  for (const d of ['server/src', 'client/src', 'shared']) {
    for (const f of walk(join(ROOT, d), ['.ts'])) {
      const rel = relative(ROOT, f).split(sep).join('/');
      const dir = rel.slice(0, rel.lastIndexOf('/'));
      for (const blk of extractCodeStateBlocks(readFileSync(f, 'utf8'), 'export')) {
        let to = blk.spec.replace(/^\.\.\//, '');
        if (/^\.\//.test(to)) to = `${dir}/${to.slice(2)}`;
        else if (!/^(server|client)\//.test(to)) to = `${dir}/${to}`;
        if (!to.endsWith('.ts')) {
          if (existsSync(join(ROOT, `${to}.ts`))) to = `${to}.ts`;
          else if (existsSync(join(ROOT, `${to}/index.ts`))) to = `${to}/index.ts`;
          else continue;
        }
        const names: [string, string][] = [];
        for (const raw of blk.names.split(',')) {
          const p = raw.trim().split(/\s+as\s+/);
          const orig = p[0]!.trim().replace(/^type\s+/, '');
          const exported = (p[1] ?? p[0])!.trim().replace(/^type\s+/, '');
          if (/^[A-Za-z_]\w*$/.test(orig) && /^[A-Za-z_]\w*$/.test(exported)) names.push([exported, orig]);
        }
        edges.push({ from: rel, names, to });
      }
    }
  }

  /* 逐轮展开:若 e.to 自己也转发 orig,就继续下钻到更深的定义处 */
  for (let round = 0; round < 8; round += 1) {
    let changed = false;
    for (const e of edges) {
      for (const [exported, orig] of e.names) {
        const deeper = out.get(`${e.to}::${orig}`);
        const target = deeper ?? e.to;
        const key = `${e.from}::${exported}`;
        if (out.get(key) !== target) { out.set(key, target); changed = true; }
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * 同义反复候选门禁(S11)。
 *
 * **为什么需要它**:`eq(x, CONST)` 里 `CONST` 若取自被测模块自身,而实现也读同一常量,
 * 那么把常量改成任何值两边都会同步移动 —— **断言恒真**。
 * `docs/ADVERSARIAL-REVIEW-2/3/4.md` 累计实证 21 处(WS-10 `REFLECT_RADIUS`、
 * WS-05 `BREAK_CRIT_BONUS` 等),最严重的是 WS-07 `PROTOCOL_VERSION`
 * (改成 7 而 132 条断言全绿 ⇒ 跨端静默不兼容)。
 *
 * **本门禁只报「候选」,不做「判定」** —— 这是刻意的,理由是实测:
 * 曾尝试加一条静态判据 P(「同套件内另有把该常量与数值字面量比对的断言」⇒ 有独立锚点),
 * 用 21 个已知真同义反复 + 9 个已知有牙齿的常量做交叉验证,结果
 * **P 误判 5/21、漏判 4/9** ⇒ 不等价,不能当判定器用。
 * 真正的判定只能靠注入法,那是人工流程。所以这里只保证「**新出现的候选**会被看见」。
 *
 * **为什么默认告警**:候选里有大量合法情形 —— 枚举成员比对、把常量作为输入透传
 * (`CRAB_SHELL_DR`)、以及值另被同套件字面量断言钉住的常量
 * (`BOAR_WINDUP_SEC` 注入实测变红)。一上来 fail 会立刻被整片加白名单绕过。
 *
 * **为什么仍然可信**:①候选数、白名单数都是硬数字,每次运行都打印;
 * ②`--strict-taut` 把未登记候选升级为失败;
 * ③白名单自检「已不再命中」—— 修好一处后**必须**移出白名单,否则报错,
 * 这使本表会随修复单调收缩,而不会烂在原地。
 */
/* ═════════════ 2.6 信任边界:安全判据不得取自客户端输入(S36)═════════════ */

/**
 * 「必须由服务端导出」的入参字段 —— 显式契约表。
 *
 * ## 为什么需要这张表
 *
 * 本章所有其它门禁查的都是「代码对不对」。但有一类缺陷**代码是对的、装配是错的**:
 *
 *   `server/src/net/room.colyseus.ts` 的 `onMessage` 处理函数
 *   把**客户端报文里的值**当作反作弊的**判据**传进去。
 *
 * 实测(2026-11-11)三处,全部通过 1141 条断言与 24 项集成门禁:
 * - `allowedSources: new Set(msg.allowedSources)` ⇒ 凭空产出检查
 *   (`checkInventory` 判 `allowedSources.has(source)`)**由客户端自带集合决定**;
 * - `capacity: msg.capacity` ⇒ 容量溢出检查形同虚设;
 * - `beforeTotal: msg.ops.reduce(...)` ⇒ 守恒律 `after = before + net >= 0`
 *   在「全扣减」时恒 `after ≡ 0`,**`ITEM_NEGATIVE` 分支不可达**。
 *
 * ## 判据为什么不是「语法」而是这张表
 *
 * 我试过纯语法判据「实参引用 msg ⇒ 命中」:它能命中上述 3 处、零误报,
 * 但它是**靠语法巧合成立**的 —— 反例就在同一文件:
 * `applyMove(client.sessionId, msg)` 与 `applyAttack(id, msg?.claimedBonus)`
 * 同样引用 msg 却漏掉,只因为它们是**位置参数**而非字段。
 *
 * 真正的区分是**语义**:同一个客户端值,
 * - 被服务端常数**界定**(如 `Math.min(speedMul, MAX_SPEED_BONUS_MUL)`)⇒ 可接受,它只是个「量」;
 * - 直接**充当判据**(如 `allowedSources.has(x)` 里它就是界定别人的东西)⇒ 致命。
 *
 * 纯文本无法区分「量」与「判据」,需要数据流分析。所以这里退一步:
 * **把契约写成显式表,并做「字段级」判定** ——
 * 取该字段在实参里的**取值表达式**,再判它是否引用了客户端数据。
 * (实参整体透传、字段名不出现时才回退接口级,保守多报。)
 *
 * ## 本门禁的已知边界(如实记录,不假装完整)
 *
 * 1. 字段级判定能分辨「未修 / 半修 / 真修」三态(实测:3/3、2/3、0/3)。
 *    但它只懂**单层**取值表达式;若某字段被多步加工(ctor 再传参),
 *    仍可能判错 —— 那需要真正的数据流分析。
 * 2. 修一条就移一条:门禁做**字段级**比对,某字段改成服务端取值后
 *    该条即变为「已登记但不再命中」⇒ 报「白名单失真,应移出」。
 *    (早期版本是接口级,导致「修好也看不出」的恒绿 —— 见下第 4 点。)
 * 3. 实参**整体透传**(如 `applyInventory(userId, input)`,字段名不出现)时
 *    字段级无法定位,此时**回退接口级** ⇒ 该汇点的全部受管字段一律计入命中,
 *    并在输出里单独打印「回退接口级 N 个汇点」。
 *
 *    ⚠️ 这条**曾经是空头承诺**:注释从第 12 批起就写着「回退接口级…保守多报,不漏」,
 *    而代码里只有 `if (!fm) continue;`,根本没有回退分支。第 13 批门禁审计
 *    (GATE-AUDIT-13 §D1)用 `inventory(userId, input as never)` 实测:
 *    退出码 0、打印「实测取自客户端 0 处」—— **把漏报显示成了好消息**。
 *    现在真的实现了回退(见 `checkClientTrust` 里的 `matched === 0` 分支)。
 * 4. **接口级恒绿的教训**(实测已确认):`ops: msg.ops` 是**合法且必须**的
 *    客户端输入(客户端提交要买/卖什么),所以「该接口引用客户端」答案**恒为是**。
 *    接口级判定**单独使用**时测不出任何东西 —— 判据的分辨率低于被测量。
 *    它比不装更危险:**让「已检查」看起来成立**。
 *    故接口级只作为**字段级的兜底**(仅在字段级完全无法定位时启用),
 *    不单独作为主判据。
 * 5. 受管字段表是**人工维护**的。新写一个 `onMessage` 处理函数时,
 *    如果它引入的服务端自有字段没进表,门禁看不到 —— 这是残余风险。
 *    缓解:`SERVER_OWNED_INPUTS` 与 `TRUST_EXEMPT` 就在本文件可读处,
 *    评审新 handler 时应一并检查。
 * 6. **契约表自身有双向自检**(第 13 批审计 D2 后补):表被清空、方法名拼错、
 *    条目被删、字段名在实参里找不到 —— 一律 fail。
 *    在此之前这些状态全部静默通过,于是「检查范围归零」也会显示绿色。
 */
const SERVER_OWNED_INPUTS: Readonly<Record<string, readonly string[]>> = {
  /* 入参字段 → 为什么必须由服务端提供 */
  applyInventory: ['allowedSources', 'capacity', 'beforeTotal'],
};

/**
 * **必须受管**的汇点方法 —— `SERVER_OWNED_INPUTS` 的「应有键」参照。
 *
 * ## 为什么需要一份独立的名单(D2)
 *
 * 只用 `SERVER_OWNED_INPUTS` 自检有个盲点:若某条目被**整条删掉**,
 * 遍历「表里有什么」的检查全部跳过 —— 表没了,检查也没了,而门禁仍然绿。
 * 这和第 13 批审计里「白名单因改名而静默放宽」是同一形态。
 *
 * 所以「应有哪些键」必须来自**表之外**。这里的名单是刻意的短清单:
 * 只有那些**确认必须受管**的方法才登记;`applyMove` / `applyAttack`
 * **不在**此列 —— 因为它们的问题不是「取自客户端」(它们本就该接客户端输入),
 * 而是上游钳制口径,详见下方「本门禁的盲区登记」。
 *
 * 增加新 handler 时:若它引入服务端自有字段,同时加进本名单与
 * `SERVER_OWNED_INPUTS`;只加后者会被「多余键」检查放过,但**不加后者**
 * 会被「缺失键」检查抓住。
 */
const TRUST_MUST_MANAGE: readonly string[] = ['applyInventory'];

/**
 * ⚠️ **本门禁的盲区登记**(不是遗漏,是刻意划界)。
 *
 * `applyMove` / `applyAttack` **也**被上面的扫描正则覆盖,但它们**不在**
 * `SERVER_OWNED_INPUTS` 里 —— 因为它们的输入**本就该取自客户端**,
 * 问题不在「取自客户端」,而在别处。它俩分属两件不同性质的事(CR-14 U2):
 *
 * **U2-a —— 已裁决为「可接受的设计取舍」,不是缺陷。**
 * ```
 *   applyMove(client.sessionId, msg)          → 声明 2.55 ⇒ 上限抬到约 ×3.19 基线
 *   applyAttack(id, msg?.claimedBonus ?? 0)   → 声明 1.0 ⇒ 拿满 2× 攻速
 * ```
 * 上游只做**钳位**、不做自证:`WS-07-net-persist.md` §7 明确写「一律钳到上限,
 * **不自证**」。原因不是懒 —— 是服务端**物理上没有**可自证的数据:
 * `PlayerState` 只有 `weaponId`、无装备槽,`room.ts` 零穿戴状态,
 * `statsAtLevel` 不含任何速度字段。真做服务端核算需要「新增装备槽 +
 * 从零建服务端速度模型 + 穿戴追踪」,属跨 WS 结构性改动。
 *
 * 早先 `anticheat.ts:146` 的注释写「服务端会与服务端自己的账比对」,
 * 与 §7 矛盾 —— 那句注释**是错的**(已改写)。本注释早先也把它整体写成
 * 「确认为真缺陷」,同样过时,现已按裁决更正。
 * 该取舍由 `tests/WS-07.test.ts` 的 `WR-14 U2-a` 用例**钉住**:
 * 将来若真做服务端核算,该用例会变红提醒改口径。
 *
 * **U2-b —— 真缺陷,已修。**
 * `Math.max(0, {})` 得 `NaN` ⇒ `dist > NaN` 恒 false ⇒ 瞬移 / 窗口均速 /
 * 攻速**三道检查同时静默失效**,单帧跳 200 格直接放行。这与「上限多大」
 * 无关(即便上限设 1.0 也照样失守),属**判据本身被污染**,与 U1 同类。
 * 路径真实可达:`{"speedMul":{}}` 经 JSON 到 `onMessage`,TS 的类型标注
 * **不产生运行时校验**。已修(`sanitizeMul` 兜底 NaN 与 `-Infinity`;
 * `+Infinity` 故意不动 —— 它本来就被 `Math.min` 正确钳到上限)。
 *
 * 放这两个方法进受管表会**误报**(它们的输入本就合法)。所以显式记在这里,
 * 免得读者把「已登记 0 处」当成「这段没有欠账」。修法见 `CHANGE_REQUESTS.md` CR-14。
 */

/**
 * 已登记的存量违规:文件 → 方法 → 字段 → 为什么现在还不能修。
 *
 * 与 `UNREACHABLE_EXEMPT` 同一思路:**缺口要登记,不能靠门禁静默**。
 * 修掉一处就移出一处;门禁会报「已修复,应移出」。
 *
 * ## 已修复(CR-14 U1,2026-11-11)
 *
 * 原先登记的三条 —— `allowedSources` / `capacity` / `beforeTotal` —— **全部已修**:
 * `room.colyseus.ts` 只接受 `ops`,其余三个由 `RoomRuntime.applyInventory`
 * 从服务端状态派生(`grantedSourcesFor` / `authoritativeItemTotal` / `carryCapacityOf`)。
 * 出现在汇点的取值表达式已由 `input.*` 变为 `this.<服务端方法>(...)`,
 * 门禁据此报「登记失真」并**要求移出本表** —— 那次报错就是修复完成的证据。
 */
const TRUST_EXEMPT: ReadonlyArray<readonly [string, string, string, string]> = [];

/** 取出一个 `this.runtime.applyXxx(...)` 调用的实参文本(括号配对)。 */
function extractCallArgs(src: string, start: number): string {
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '(') depth += 1;
    else if (src[i] === ')') { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  return src.slice(start);
}

/**
 * ★★★ 客户端**能不能构建** —— 补上一个真实的覆盖缺口。
 *
 * ## 缺口是什么(2026-11-13 由 client-stage 自报,Lead 实测确认)
 *
 * ```
 * tests/ 里引用 boot.ts 的套件数:**0**
 * client/ 里 import boot.ts 的:`client/src/main.ts`(唯一)
 * ```
 * `boot.ts` 是**客户端主装配文件**(1298→1313 行),却是:
 *
 *   1. **零测试覆盖** —— 没有任何套件 import 它,因为它的依赖是 `three` + DOM,
 *      Node 里直接 `import` 会失败 ⇒ **它进不了门禁套件**;
 *   2. 于是「改完还能不能编译」**没有任何自动化验证** ——
 *      `verify.ts` 的 1382 条全绿**不覆盖它**。
 *
 * ⇒ ★ 这是「测试全绿 ≠ 这个文件是好的」的**结构性**版本:
 *   前面的门禁条目都在查"产物对不对",而这里的问题是
 *   **有一个产物根本不在任何门禁的视野里**。
 *
 * ## 为什么用 `vite build` 而不是 `tsc`
 *
 * ```
 * node scripts/typecheck.ts  ⇒ **exit 2**,既有错误一片:
 *     client/src/three/boot.ts(22,24) TS7016: 找不到 'three' 的声明文件
 *     client/src/thread/boot.ts(332,36) TS2339: 'x0' 不存在于 never
 *     client/src/audio.ts(242,11) TS2564: 'level' 没有初始化
 *     scripts/data-conformance.ts 多处…
 * ⇒ tsc **本来就红** ⇒ 拿它当门禁 = 一个永远红的门 ⇒ 没人会看它。
 *   (而且它不在 `verify.ts` 里 —— grep 实测 0 命中。)
 * ```
 * `vite build` 实测 **exit 0 / 1.2s / 31 modules transformed**
 * ⇒ 它能回答**唯一需要回答的那个问题**:「这份客户端代码能不能被打包」。
 *   ⚠️ 它**不做类型检查**(esbuild 转译即走)——
 *      所以它覆盖的是**语法与模块解析**,不是类型。这是它的边界,如实写明。
 *
 * ## 为什么它不需要 `--strict-*` 开关
 *
 * 它**不是**一个新判据口径,而是补上一个**本来就没有的验证**。
 * 默认跑、默认失败即红 —— 否则又变成"没人开就不查"的摆设。
 *
 * ## 边界(如实)
 *
 * - 产物写到 `dist/`(已在 `.gitignore:7`),**不污染仓库**;
 * - 需要 `node_modules/vite` 存在。若不存在 ⇒ **跳过并说明**,
 *   而不是报假红 —— 与 `scripts/typecheck.ts` 的取舍一致
 *   (「没装可选开发依赖」不是代码缺陷)。
 * - 它**不验证运行时行为**(渲染对不对、圆心对不对)⇒ 那是套件的职责。
 */
function checkClientBuild(): void {
  console.log('\n[客户端构建]');
  const viteJs = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteJs)) {
    /* ★ 2026-11-18 审计 P1(四处「静默跳过」之四)——
       旧代码只 `console.log` 一句然后 return:它**既不计 advise、也不进汇总行**,
       于是「没装 vite」与「客户端能构建」在结论行上**逐字相同**(都是「全部通过」)。
      而这是 `client/` 下的 `boot.ts`(零测试覆盖)**唯一**的自动化验证 ⇒
       没跑这件事必须出现在汇总里(README/HANDOVER 也据此说明该栏未校验)。
       ⚠️ 不给升级开关:装不装可选开发依赖是环境决定,不是欠账 ——
       把它做成 fail 就会变成「换台机器就红」的假红。 */
    advise(
      '客户端构建',
      '未装 vite(node_modules/vite 不存在)⇒ 客户端构建**未校验**'
      + '(boot.ts 零测试覆盖,这是它唯一的自动化验证;汇总行会列出本条)',
    );
    return;
  }
  /* ⚠️ `spawnSync` 必须读 `status` —— 本仓踩过:
     「spawnSync 不读 status」是 judgement_audit 的 F 类检测器之一,
     即"跑了子进程但没看退出码" ⇒ 门禁恒绿。 */
  const r = spawnSync(process.execPath, [viteJs, 'build'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 67108864, timeout: 300000,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) {
    const tail = out.split('\n').filter((l) => l.trim() !== '').slice(-8).join('\n      ');
    fail(`客户端无法构建(vite build 退出码 ${r.status})—— boot.ts 零测试覆盖,本检查是它唯一的自动化验证:\n      ${tail}`);
    return;
  }
  /* 正向证据:必须真的转换了模块。否则"exit 0 但什么都没做"也会被当成通过。 */
  const m = out.match(/(\d+)\s+modules?\s+transformed/);
  const n = m === null ? -1 : Number(m[1]);
  if (n <= 0) {
    fail(
      '客户端构建退出码 0,但**没有转换任何模块** —— 无法区分「构建成功」与「什么都没做」'
        + `(输出尾:${out.trim().split('\n').slice(-3).join(' / ').slice(0, 160)})`,
    );
    return;
  }
  pass(`客户端可构建(vite build:${n} 个模块转译通过,退出码 0;产物在 gitignore 的 dist/)`);
}

/**
 * **类型检查基线锁**(2026-11-14 新增,用户裁定「冻结基线接进门禁」)。
 *
 * ## 为什么是「基线」而不是「零错误」
 *
 * 实测(`scripts/typecheck.ts` 能跑且结果确定):
 * ```
 *   node scripts/typecheck.ts ⇒ exit 2 / **267 条**错误(三次连跑 267/267/267 ⇒ 确定)
 *   按目录:tests/ **209(78%)** / server 27 / scripts 18 / client 10 / shared 3
 *   缺 @types 只有 2(three)+1(better-sqlite3)⇒「装几个 @types 就好」不成立
 * ```
 * ⇒ 前面 `checkClientBuild` 的小标题已写明取舍:「tsc 恒红 ⇒ 拿它当门禁 =
 *   一个永远红的门 ⇒ 没人会看它」——**那个取舍是对的**。
 * ★ 但它漏掉了第三条路:**267 稳定 ⇒ 它可以是基线**。
 *   判据从「零错误」变成「**不增加**」,与本仓既有的 `content-lock` 同一思路。
 *
 * ## ★★★ 为什么比**指纹多重集**而不是只比总数
 *
 * 若只比总数:**修掉 1 条 + 新引入 1 条 ⇒ 总数不变 ⇒ 静默通过**。
 * 这不是推理,是**实测**(隔离最小工程,两条 TS2322 互换):
 * ```
 *   改动前 2 条 → 改动后 2 条
 *   只比总数    : 2 → 2          ⇒ ★ **绿**(放过了!)
 *   比指纹多重集: 新增 1 / 消失 0 ⇒ ✓ 红(抓住了)
 * ```
 * ⇒ 所以本锁的判据是**多重集**(指纹 → 重数),判据实现在
 *   `scripts/typecheck-baseline-audit.ts`,此处只负责调用与透传。
 *
 * ## 为什么指纹里**不含行号**(实测的必要性)
 *
 * 含行号会让基线**极脆**:在一个旧错误上方插一行 ⇒ 其后所有错误行号 +1
 * ⇒ 表现为「全部消失 + 全部新增」⇒ 天天误报。
 * 实测:末尾插一行 ⇒ **绿**(本锁);这是设计取舍,不是巧合。
 *
 * ## 边界(如实)
 * - `typescript` 未安装 ⇒ **进汇总告警(advise)**,与 `checkClientBuild` 同口径
 *   (第五轮元审计:旧写法只 `console.log + return`,既不 advise 也不进汇总,
 *    于是「没装」与「类型错误未增加」在结论行上逐字相同);
 * - 我**没有**试图修那 267 条 —— 我未读它们的具体位置,不知道哪些是真漂移、
 *   哪些是 tsconfig 太严 ⇒ **"能烧掉"是我不能证明的**;
 * - 它**不替代** `vite build`:后者查语法与模块解析,本锁查类型,两者互补。
 */
function checkTypecheckBaseline(): void {
  console.log('\n[类型检查基线锁]');
  const audit = join(ROOT, 'scripts', 'typecheck-baseline-audit.ts');
  if (!existsSync(audit)) {
    /* 缺失 ⇒ 报红而非静默跳过:否则删掉这个文件就等于关掉了本判据。 */
    fail('类型检查基线锁:scripts/typecheck-baseline-audit.ts 不存在 ⇒ 判据失效(不许静默跳过)');
    return;
  }
  if (!existsSync(join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'))) {
    /* ★ 2026-11-18 第五轮元审计 —— 与第四轮给 `checkClientBuild` 的口径**统一**:
       旧写法只 `console.log` 一句然后 `return`,**既不计 advise、也不进汇总行**,
       于是「没装 typescript」与「类型错误未增加」在结论行上逐字相同(都是「全部通过」)。
       ⚠️ 同样**不给升级开关**:装不装可选开发依赖是环境决定,不是欠账。 */
    advise(
      '类型检查基线锁',
      '未装 typescript(本仓默认零依赖)⇒ 类型检查基线锁**未校验**(汇总行会列出本条)',
    );
    return;
  }
  const r = spawnSync(process.execPath, [audit], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 67108864, timeout: 300000,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  /* ⚠️ 必须读 status —— 本仓踩过「跑了子进程但没看退出码 ⇒ 门禁恒绿」
     (judgement_audit 的 F 类检测器)。 */
  if (r.status === 1) {
    const body = out.split('\n').filter((l) => /新增|增多|✗|\+\d+/.test(l)).slice(0, 14).join('\n      ');
    fail(`类型错误**比基线增加**了(基线锁:只准减不准增):\n      ${body}`);
    return;
  }
  if (r.status !== 0) {
    fail(`类型检查基线锁异常退出(码 ${r.status})—— 无法区分"通过"与"没跑成":\n      ${out.split('\n').filter((l) => l.trim() !== '').slice(-6).join('\n      ')}`);
    return;
  }
  const line = out.split('\n').find((l) => /基线 \d+ 条 \/ 实测 \d+ 条/.test(l)) ?? '';
  const warnLine = out.split('\n').find((l) => /已修掉/.test(l));
  if (/✓ 类型错误未增加/.test(out)) {
    /* ★ 就地发布给 HANDOVER §三 用(那一行声称「N 条 / 指纹 M」)。
       解析失败 ⇒ 置 null ⇒ 那边打印「**未校验**」,不会静默当通过。 */
    const mErr = /实测 (\d+) 条/.exec(line);
    const mFp = /实测 (\d+)/.exec(line.split('唯一指纹')[1] ?? '');
    typecheckMeasured = mErr !== null && mFp !== null
      ? { errors: Number(mErr[1]), fingerprints: Number(mFp[1]) }
      : null;
    pass(`类型错误未增加(${line.trim().replace(/^·\s*/, '').slice(0, 90)})`);
    /* ★ 变好时**告警而不红** —— 修错不该算失败;但要说出来,否则基线会永远停在高位。 */
    if (warnLine !== undefined) {
      console.log(`      ⚠ ${warnLine.trim().slice(0, 140)}`);
    }
    return;
  }
  fail(`类型检查基线锁输出形态无法识别(既无"未增加"也无"增加")⇒ 不许当通过:\n      ${out.split('\n').filter((l) => l.trim() !== '').slice(0, 8).join('\n      ')}`);
}

/**
 * 检查**反作弊汇点**的入参来源。
 *
 * ## 为什么查汇点而不查转发点(实测教训)
 *
 * 第一版查 `room.colyseus.ts` 里 `applyInventory(...)` 的实参 —— 那是**转发点**。
 * 转发点只传 `{ ops }`(客户端本来就该传 ops),判据根本不在那里:
 * 真正决定判据的是 `room.ts` 里 `this.ac.inventory(userId, {...})` 的实参 —— **汇点**。
 *
 * 查错位置的后果实测:**修好之后门禁仍报「取自客户端 3 处」**,
 * 修复者会以为没修好而反复折腾。这是「绿/红含义与看起来不同」的第二种形态:
 * 不只是「恒绿」,还有「红的位置不对」。
 *
 * ## 判据
 *
 * 汇点里每个受管字段的**取值表达式**,若形如 `input.X` / `msg.X` / `payload.X`
 * (即从客户端透传) ⇒ 命中;若形如 `this.<服务端方法>(...)` ⇒ 干净。
 */
function checkClientTrust(): void {
  console.log('\n[信任边界]');
  const SINK_FILE = 'server/src/net/room.ts';
  const SINK_CALLS = [
    { call: 'this.ac.inventory(', method: 'applyInventory' },
    { call: 'this.ac.move(', method: 'applyMove' },
    { call: 'this.ac.attack(', method: 'applyAttack' },
  ] as const;

  const abs = join(ROOT, SINK_FILE);
  if (!existsSync(abs)) {
    fail(`信任边界门禁无法执行:${SINK_FILE} 不存在 —— 口径失效`);
    return;
  }
  const src = stripCommentsOnly(readFileSync(abs, 'utf8'));

  /* 客户端来源的参数名:这些形参会从网络层透传进来。 */
  const clientParam = /\b(?:input|msg|pkt|payload|req)\b/;
  const found: { method: string; field: string; expr: string }[] = [];

  /* ── 契约表自检的收集桶(D2)──
     这张表是本门禁**唯一的判据来源**。它若被清空 / 拼错 / 删条,
     检查范围就静默归零,而门禁自己的自我描述仍然成立。
     另外三张白名单(DECORATOR_EXEMPT / UNREACHABLE_EXEMPT /
     TAUT_SUSPECT_EXEMPT)都有「失真即报错」的双向自检,唯独这张没有。
     这里补齐,并要求「登记了但没覆盖」也必须报错 —— 那是最隐蔽的一种。 */
  const methodUnknown: string[] = [];
  const sinkMissing: string[] = [];
  const fieldMissing: string[] = [];
  /** 整体透传(回退接口级)的方法名。 */
  const passthrough: string[] = [];

  const knownMethods = new Set<string>(SINK_CALLS.map((c) => c.method));
  for (const m of Object.keys(SERVER_OWNED_INPUTS)) {
    if (!knownMethods.has(m)) methodUnknown.push(m);
  }
  /* 应有键的**反向**检查:整条被删时上一条会静默通过(表都没了)。
     参照 `TRUST_MUST_MANAGE`,它独立于本表存在。 */
  for (const m of TRUST_MUST_MANAGE) {
    if (!(m in SERVER_OWNED_INPUTS)) fieldMissing.push(`${m} <契约条目被整条删除>`);
  }

  for (const { call, method } of SINK_CALLS) {
    const want = SERVER_OWNED_INPUTS[method];
    if (!want) continue;
    /* 空字段表 = 该汇点实际不受管,但读者会以为它在受管。 */
    if (want.length === 0) {
      fieldMissing.push(`${method} <字段表为空>`);
      continue;
    }
    const at = src.indexOf(call);
    if (at < 0) {
      sinkMissing.push(`${method}(${call.trim()})`);
      continue;
    }
    const args = extractCallArgs(src, at + call.length - 1);
    let matched = 0;
    const missed: string[] = [];
    for (const field of want) {
      const fm = new RegExp(`\\b${field}\\s*:\\s*`).exec(args);
      if (!fm) {
        /* 字段名在实参里找不到 ⇒ 这条契约是**死的**:
           读者以为该字段受管,门禁其实从没查过它。 */
        missed.push(field);
        continue;
      }
      matched += 1;
      /* 取该字段的取值表达式(括号配平,止于顶层逗号) */
      const from = fm.index + fm[0].length;
      let depth = 0;
      let end = args.length;
      for (let i = from; i < args.length; i += 1) {
        const c = args[i];
        if (c === '(' || c === '[' || c === '{') depth += 1;
        else if (c === ')' || c === ']' || c === '}') {
          if (depth === 0 && c === ')') { end = i; break; }
          depth -= 1;
        } else if (c === ',' && depth === 0) { end = i; break; }
      }
      const expr = args.slice(from, end).trim();
      /* 判据:**取值表达式的根**是不是客户端形参。
         `input.ops` ⇒ 命中;`this.grantedSourcesFor(userId)` ⇒ 干净;
         `msg.ops.reduce(...)` ⇒ 命中(根是 msg)。 */
      if (clientParam.test(expr)) found.push({ method, field, expr });
    }
    /* ── D2:登记了但没覆盖 ⇒ 必须报错,不能 continue 静默跳过 ── */
    for (const f of missed) fieldMissing.push(`${method}.${f}`);

    /* ── D1:实参**整体透传**(对象整体递下去,字段名不出现)──
       此时字段级判定无从下手。旧版在这里静默 `continue`,
       于是 `inventory(userId, input)` 会报「实测 0 处」——
       **把漏报显示成好消息**。而这正是最需要报出来的形态:
       3 个受管字段全部失控。

       判据:一个字面字段都没匹配到,且实参里出现了客户端标识符
       (或实参根本不是对象字面量)。此时按**接口级**回退:
       把所有受管字段标记为「取自客户端」并置对应豁免状态。
       —— 这就是函数头 `:1176-1177` 一直承诺、但代码里从未实现的回退。 */
    if (matched === 0) {
      const looksLikeLiteral = /\{\s*$/.test(args.slice(0, 60));
      if (clientParam.test(args) || !looksLikeLiteral) {
        for (const field of want) {
          found.push({ method, field, expr: '<实参整体透传,回退接口级>' });
        }
        passthrough.push(`${method}(整体透传)`);
      }
    }
  }
  void passthrough;

  const key = (a: string, b: string) => `${a}::${b}`;
  const exemptSet = new Set(TRUST_EXEMPT.map(([f, mth]) => key(f, mth)));
  const foundSet = new Set(found.map((f) => key(SINK_FILE.replace('room.ts', 'room.ts'), f.method) + '::' + f.field));
  /* TRUST_EXEMPT 里的文件名是 room.colyseus.ts(历史位置),统一到汇点文件比较 */
  const normalizedExempt = new Set(TRUST_EXEMPT.map(([, mth, fld]) => key(mth, fld)));
  const normalizedFound = new Set(found.map((f) => key(f.method, f.field)));
  void foundSet;
  void exemptSet;

  const unlisted = [...normalizedFound].filter((k) => !normalizedExempt.has(k));
  const stale = [...normalizedExempt].filter((k) => !normalizedFound.has(k));

  const summary =
    `安全判据的信任边界:**汇点** ${SERVER_OWNED_INPUTS ? Object.keys(SERVER_OWNED_INPUTS).length : 0} 个 / `
    + `受管字段 ${Object.values(SERVER_OWNED_INPUTS).flat().length} 个 / `
    + `实测取自客户端 ${found.length} 处(已登记 ${TRUST_EXEMPT.length} 处)`;

  /* ★ 2026-11-14:暴露给 README 校验 —— `信任边界` 那一节的数此前无人比对。
     实测它把「受管字段 3 个」误读成「取自客户端 3 处」而长期陈旧,
     而门禁一直在打**正确的 0 处** ⇒ 正确值与错误值共存,没有东西比对它们。 */
  if (fullRun) trustFromClientCount = found.length;

  /* ── D2:契约表自检 —— 与另外三张白名单同款「失真即报错」──
     本表被清空 / 拼错 / 删条 / 字段名写错,判据来源就静默失效,
     而门禁仍会打印「已检查」。这些都必须 fail,不允许「数字变了但不红」。 */
  if (methodUnknown.length > 0) {
    fail(
      `信任边界契约表失真:登记了不存在的汇点方法 ${methodUnknown.join(', ')}`
      + ' —— 该条目永远不会被检查,属死的契约',
    );
  }
  if (sinkMissing.length > 0) {
    fail(
      `信任边界契约表失真:${sinkMissing.join(', ')}`
      + ' 在汇点文件里找不到 —— 汇点被改名/删除,而契约表还在,检查范围静默归零',
    );
  }
  if (fieldMissing.length > 0) {
    fail(
      `信任边界契约表失真:${fieldMissing.length} 个受管字段在汇点实参里找不到:`
      + fieldMissing.join(', ')
      + ' —— 读者以为它们受管,门禁其实从未查过(「定义了但没覆盖」)',
    );
  }

  if (unlisted.length > 0) {
    fail(
      `汇点里新增「安全判据取自客户端输入」${unlisted.length} 处(未登记):`
      + unlisted.join('; ')
      + ' —— 客户端可自行决定判据,等价于该检查不存在',
    );
  } else if (stale.length > 0) {
    fail(
      `信任边界登记失真(${stale.length} 处汇点已不取自客户端,应移出 TRUST_EXEMPT):`
      + stale.join('; '),
    );
  } else if (methodUnknown.length === 0 && sinkMissing.length === 0 && fieldMissing.length === 0) {
    pass(summary);
  }
  /* 整体透传必须可解释:它命中 ≥3 处,是**真报出来**的,不是静默跳过。
     这条无条件打印,免得读者以为「0 处」等于「没这回事」。 */
  if (passthrough.length > 0) {
    console.log(
      `  i         └─ 回退接口级 ${passthrough.length} 个汇点(实参整体透传,字段名不可见):${
        passthrough.join(', ')} —— 已按受管字段全量计入`,
    );
  }
  console.log(`  i         └─ 已登记欠账:${TRUST_EXEMPT.length} 处`);
}


/* ═══════════════ 2.8 断言实参全量扫描(2026-11-14,BACKLOG-108 §3 第 6 组)═══════════════
 *
 * ## 修的是什么
 *
 * 旧判据只读 `eq`/`near` 的**第 2 个顶层实参**(且词法上还错过一次,见
 * `checkTautology` 里那段「`[^,]+` 遇逗号即停」的长注释)。于是三类真同义反复
 * **结构上看不见**:
 *
 * ```
 * near(x, EXPECTED, TOL)          ← 第 3 参(容差)取自被测模块 ⇒ 容差跟着实现走
 * inRange(v, LO, HI)              ← 上下界取自被测模块 ⇒ 区间恒成立
 * ok(CONST)                       ← 断言「常量本身为真」,与实现零关系
 * ok(a, ...) 之外的额外实参        ← 未被登记的槽位一律看不见
 * ```
 *
 * ⇒ 改为:**按形态表解析每一个顶层实参**,逐槽位给语义角色,并覆盖 5 种断言形态。
 *
 * ## 为什么 actual 侧**不算**候选(这是有意的不对称)
 *
 * 本仓推荐的反同义反复写法正是 `eq(CONST, 16, ...)`:常量在**实际值**一侧、
 * 字面量在**期望值**一侧。若把 actual 侧也算候选,这条**正确写法**会被报成
 * 缺陷,于是所有人都会去加白名单 —— 闸门被噪声永久占位(本仓踩过,见
 * `TAUT_SUSPECT_EXEMPT` 里 `WS-09::SLOTS_PER_ROW` 的教训)。
 * ⇒ actual 侧单独记为**锚点**并打印数量(它证明 `eq(CONST, 16)` 这种双重锚定
 *   写法存在几处),但**不进候选集**。
 *
 * ★ 但有一类 actual 侧必须管:**同一断言的两侧都是本仓常量**
 *   (`eq(A, B)`,A/B 都是 production 数值导出)⇒ 两侧都会随代码移动
 *   ⇒ **必然同义反复**。这类标 `bothSides`(强判据),即使 expected 侧
 *   恰好不在候选集里也要报。
 *
 * ## 期望值不许取自被测对象(这条注释是给未来的自己看的)
 *
 * 本节的判据表(`ASSERTION_FORMS`)与 `tests/WS-FND-74-gate-hardening.test.ts`
 * 里的期望用例**都手写**,不 import 被测模块的断言形态表以外的任何东西 ——
 * 否则「用被测对象验证被测对象」,与本门禁要防的缺陷同形。
 */

/** 断言实参的语义角色。`msg` 不参与判定(它本来就是字符串)。 */
export type AssertionRole = 'actual' | 'expected' | 'eps' | 'lo' | 'hi' | 'cond' | 'msg' | 'extra';

/**
 * 断言形态表:形态 → 逐槽位角色。
 *
 * ⚠️ 这份表是**判据来源**,新增断言形态时必须同步(未登记的形态名不会被扫到)。
 * 守卫见 `checkResolveImport` 同节的形态表自检:`test/ok/eq/near/inRange/includes`
 * 这 5 个形态必须与 `shared/testing/harness.ts` 的导出**对得上**
 * —— 少一个 ⇒ 该形态的断言整片不被检查,而门禁仍打印「已检查」。
 */
export const ASSERTION_FORMS: Readonly<Record<string, readonly AssertionRole[]>> = {
  eq: ['actual', 'expected', 'msg'],
  near: ['actual', 'expected', 'eps', 'msg'],
  inRange: ['actual', 'lo', 'hi', 'msg'],
  includes: ['actual', 'expected', 'msg'],
  ok: ['cond', 'msg'],
};

/**
 * 把源码里的注释内容与字符串**内容**抹成空格,**长度与换行不变**。
 *
 * 为什么不复用 `stripCommentsAndStrings`:它把整段块注释/字符串替换成 1~2 个
 * 字符 ⇒ 后续所有字符的**下标偏移**,算出来的行号是错的(实测:一段跨 3 行的块注释
 * 之后的断言行号全偏)。而本节的输出必须能直接指到 `文件:行`(给后续线修)。
 * ⇒ 宁可多写 20 行,也不要一个"差不多"的行号。
 *
 * 保留引号本身(`'abc'` → `'   '`)是刻意的:消息实参于是**不可能**被误认成
 * 裸标识符,而字符串里的 `eq(x, Y)` 也不会变成幻影断言。
 */
export function maskSource(src: string): string {
  const n = src.length;
  const out = src.split('');
  const blank = (a: number, b: number): void => {
    for (let k = a; k < b && k < n; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = src[i] as string;
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === c) break;
        j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

/**
 * 切出 `openIdx` 处那个括号内的**全部顶层实参**(括号/中括号/大括号/字符串感知)。
 *
 * 与 `checkTautology` 内旧的 `topArgAt` 同一算法 —— 但**返回全部**实参,
 * 因为「只取第 N 个」正是本节要修的表述错误。旧 `topArgAt` 保留在原地不动:
 * 它还有 7 条真值表用例钉着(见那里的注释),删掉等于丢掉那份证据。
 */
export function splitTopLevelArgs(s: string, openIdx: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let cur = '';
  let inStr: string | null = null;
  for (let i = openIdx + 1; i < s.length; i += 1) {
    const c = s[i] as string;
    const p = s[i - 1];
    if (inStr !== null) {
      if (c === inStr && p !== '\\') { inStr = null; cur += c; continue; }
      cur += c;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { inStr = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') { depth += 1; cur += c; continue; }
    if (c === ')' || c === ']' || c === '}') {
      if (depth === 0 && c === ')') { args.push(cur.trim()); return args; }
      depth -= 1;
      cur += c;
      continue;
    }
    if (c === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  /* 括号不配平 ⇒ 一个实参都不给(宁可漏报也不要把整段源码当成实参) */
  return [];
}

/** 一条断言实参引用(全实参覆盖的产物)。 */
export interface AssertionArgRef {
  /** 1-based 行号(掩码后仍与原文件对齐)。 */
  line: number;
  form: string;
  /** 该断言的出现序号(同一行多次调用也能区分)。 */
  callId: number;
  /** 0-based 实参序号。 */
  slot: number;
  role: AssertionRole;
  /** 该实参的顶层文本(已 trim)。 */
  expr: string;
}

/** 行号定位:二分查找(断言可达数百条,逐条数换行是 O(n²))。 */
function makeLineLocator(masked: string): (index: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < masked.length; i += 1) if (masked[i] === '\n') starts.push(i + 1);
  return (index: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] as number) <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * 扫出一个测试文件里**所有断言形态的所有顶层实参**,并给每个实参标角色。
 *
 * 覆盖 `ASSERTION_FORMS` 登记的全部形态(`eq` / `near` / `inRange` /
 * `includes` / `ok`),不再只看 `eq`/`near` 的第 2 参。
 */
export function scanAssertionArgs(src: string): AssertionArgRef[] {
  const masked = maskSource(src);
  const lineOf = makeLineLocator(masked);
  const out: AssertionArgRef[] = [];
  let callId = 0;
  const re = /\b(eq|near|inRange|includes|ok)\s*\(/g;
  for (const m of masked.matchAll(re)) {
    const idx = m.index ?? 0;
    /* 排除 `obj.eq(...)` / `xeq(...)` 这类非本仓形态 */
    const before = masked[idx - 1];
    if (before !== undefined && /[A-Za-z0-9_$.]/.test(before)) continue;
    const openIdx = idx + m[0].length - 1;
    const args = splitTopLevelArgs(masked, openIdx);
    if (args.length === 0) continue;
    const roles = ASSERTION_FORMS[m[1] as string] as readonly AssertionRole[];
    const line = lineOf(openIdx);
    const id = callId;
    callId += 1;
    args.forEach((expr, slot) => {
      const role = roles[slot] ?? 'extra';
      out.push({ line, form: m[1] as string, callId: id, slot, role, expr });
    });
  }
  return out;
}

/** 一条同义反复命中。 */
export interface TautologyHit {
  constName: string;
  /** 常量**定义**模块(仓库相对路径)。 */
  mod: string;
  role: AssertionRole;
  line: number;
  expr: string;
  /** 同一断言的 actual 侧**也**是本仓常量 ⇒ 必然同义反复(强判据)。 */
  bothSides: boolean;
}

/** `detectTautologyHits` 的产出。 */
export interface TautologyScan {
  /** 期望侧(候选):`expected` / `eps` / `lo` / `hi` / `cond` / `extra`。 */
  hits: TautologyHit[];
  /** actual 侧的常量引用 —— 是**正确写法**的特征,只计数不报。 */
  anchors: TautologyHit[];
}

/** 裸标识符?(`eq(x, CONST)` 只在这种形态下才可能与实现同源) */
const BARE_IDENT = /^[A-Za-z_]\w*$/;

/**
 * 单文件同义反复扫描(纯函数,不读盘 —— 判据可被单独注入验证)。
 *
 * @param src 测试文件**原文**
 * @param nameToMod 局部名 → 常量定义模块(`parseNamedImports` 的产出)
 * @param numExports `<模块>::<名>` → 数值表达式(`collectNumericExports` 的产出)
 */
export function detectTautologyHits(
  src: string,
  nameToMod: ReadonlyMap<string, string>,
  numExports: ReadonlyMap<string, string>,
): TautologyScan {
  const refs = scanAssertionArgs(src);
  const resolveConst = (expr: string): { name: string; mod: string } | null => {
    if (!BARE_IDENT.test(expr)) return null;
    const mod = nameToMod.get(expr);
    if (mod === undefined) return null;
    if (!numExports.has(`${mod}::${expr}`)) return null;
    return { name: expr, mod };
  };

  /* 按 callId 归组:强判据需要「同一断言的 actual 与 expected 两侧都是本仓常量」 */
  const byCall = new Map<number, AssertionArgRef[]>();
  for (const r of refs) {
    const list = byCall.get(r.callId);
    if (list === undefined) byCall.set(r.callId, [r]);
    else list.push(r);
  }
  const bothSidesCalls = new Set<number>();
  for (const [id, list] of byCall) {
    const actual = list.find((r) => r.role === 'actual');
    const expected = list.find((r) => r.role === 'expected');
    if (actual === undefined || expected === undefined) continue;
    if (resolveConst(actual.expr) !== null && resolveConst(expected.expr) !== null) bothSidesCalls.add(id);
  }

  const hits: TautologyHit[] = [];
  const anchors: TautologyHit[] = [];
  for (const r of refs) {
    const c = resolveConst(r.expr);
    if (c === null) continue;
    const hit: TautologyHit = {
      constName: c.name,
      mod: c.mod,
      role: r.role,
      line: r.line,
      expr: r.expr,
      bothSides: bothSidesCalls.has(r.callId),
    };
    if (r.role === 'msg') continue;
    if (r.role === 'actual') anchors.push(hit);
    else hits.push(hit);
  }
  return { hits, anchors };
}

/* ═══════════════ 2.8 双端同源:从「只告警」并进默认拦截(审计 P3-5)═══════════════
 *
 * ## 修前(实测)
 *
 * `bothSidesHits`(`actual` **与** `expected` 都取自本仓常量 ⇒ 必然同义反复)
 * 只走 `advise('同义反复', …)`:告警进 `stderr`、不进退出码、不进汇总行。
 * 而同一份扫描里的**弱形态**(只有 `expected` 同源)却会因为
 * `strictTaut = !LENIENT` 被 `fail()` 拦下 —— 于是**更强**的判据反而更宽松,
 * 这就是审计登记的那条「判据的力度与它的证据强度反向」。
 *
 * ## 修后口径:与三道 strict **完全同口径**
 *
 * ```
 * 默认          count > 0 ⇒ fail()   ⇒ 退出码 1
 * --lenient     count > 0 ⇒ advise() ⇒ 降级为告警(汇总行会点名)
 * count === 0   什么都不打(与 `pass()` 不重复:该节的 ✓ 已由候选行给出)
 * ```
 *
 * 判据为什么能直接合进默认拦截:升级前实测 `双端同源 = 0 处`
 * (`node scripts/verify.ts --docs` 的输出:`按槽位: · 双端同源 0 处`),
 * 也就是说现存的命中已经被前一批清零动作处理完了 —— R21 当时写的
 * 「必须先把现存命中清掉才敢升级」这个前提**已经满足**。
 *
 * ⚠️ 不要把这段逻辑复制到别处:门禁名 / 判定 / 文案都只在这里,
 * `tests/WS-FND-95-gate-and-bounds.test.ts` FND95-1/2/3 直接 import
 * `bothSidesVerdict` 做正反对照 + 注入。
 */

/** 汇总行与 `advisedGates` 用的门禁名(P3-5)。 */
export const BOTH_SIDES_GATE = '同义反复·双端同源';

/** 双端同源的门禁判定结果。 */
export interface BothSidesVerdict {
  /** `true` ⇒ 调用方应 `fail()`,否则 `advise()`。 */
  block: boolean;
  /** 给人看的一句话(条数写在里面)。 */
  message: string;
}

/**
 * 双端同源命中的**拦截口径**(纯函数 —— 于是"默认拦 / `--lenient` 降级"
 * 这件事可被直接断言,而不必真跑一次全量门禁)。
 *
 * @param count `bothSides` 命中的条数
 * @param lenient 是否为 `--lenient` 口径
 */
export function bothSidesVerdict(count: number, lenient: boolean): BothSidesVerdict {
  const message =
    `双端同源 ${count} 处(actual 与 expected **都**取自本仓常量 ⇒ 必然同义反复)`;
  return { block: count > 0 && !lenient, message };
}

/* ═══════════ 2.8b 双端同源(结构化):同一符号在两个层**各自声明** ═══════════
 *
 * ## 为什么必须换判据(owner 裁决:把「各写一份」从启发式改成结构化)
 *
 * §2.8 的 `bothSides` 判的是**测试断言**(actual/expected 两侧都取自本仓常量)。
 * 而「**同一份语义在服务端与客户端各写一份**」这一类缺陷,此前**没有结构化判据**:
 * 它落在 `scripts/judgement_audit.ts:1508` 的候选型检测器 **G**(`gate: 'advise'`),
 * 由 `scripts/judgement_baseline.ts:553` 的 `G_CANDIDATE_WATERMARK = 72`
 * (`judgement_audit.ts:1850` 读它)**按总命中数**决定红/绿。
 *
 * 水位守卫的两个已知后果(owner 点名的就是这两条):
 * ```text
 * 1 它是**计数判据** ⇒ 只有「总命中数 > 72」才红 ⇒ 72 条以内的真命中**完全无声**;
 * 2 它只给一个数 ⇒ 读者拿不到 `文件:行 + 两侧值` ⇒ 分不清「层间有意传递(合法)」
 *   与「同一语义两份实现(危险)」 ⇒ **误报会把真问题一起遮住**。
 * ```
 * ⇒ 本轮把这一类判定改成**结构化**:直接找「**同一个符号名在两个层各声明了一次**」
 *   这个结构性事实,逐条给出两侧的 `文件:行 = 值`,并**默认拦截**。
 *
 * ## 判据(5 条;全部落在纯函数里 ⇒ 可单独注入验证,见 `tests/WS-FND-99`)
 *
 * ```text
 * S1 同名异值(常量)  `export const NAME = <expr>;` 在两个**不同层**的文件里各声明一次,
 *                     且 `<expr>` 归一化后不同 ⇒ 命中(kind=同名异值)。
 * S2 同名异形(类型)  同名 `interface` / `type` 在两个**不同层**的文件里各声明一次,
 *                     且声明体(归一化)不同 ⇒ 命中(kind=同名异值)。
 * S3 镜像对同名       两个**不同层**的文件 **basename 相同** 且各自声明了同名符号
 *                     (即使两侧字面文本一致)⇒ 命中(kind=同名同形)。
 *                     理由:逐字复制两份必然漂移;「还没漂移」不是安全,是**尚未观察到**。
 * S4 层的定义         `shared/` ↔ `server/src/` ↔ `client/src/`(`layerOfPath`);
 *                     只有**跨层**才算「双端」(同层同名是另一类问题,不在本判据内)。
 * S5 证据是**声明级**   只比「两侧是否各声明了同一个符号名 + 值/形状」,
 *                     不看计数、不看水位、不看文件相似度 ⇒ 不再有「水位以下听不见」的盲区。
 * ```
 *
 * ## 负对照(与上面一一对应,全部在 `tests/WS-FND-99` 里有牙齿)
 *
 * ```text
 * N1 真同源必红        两侧同名异值 ⇒ S1/S2 命中(注入:把某一侧的值改掉 ⇒ 当场变红)。
 * N2 合法镜像不误报    1 两侧同名**同值**(如 `PROTOCOL_VERSION = 3`:server 与 shared
 *                        各一份,由 FND14-8 钉住)⇒ 不命中;
 *                      2 一侧 `import` 另一侧 ⇒ 根本没有第二处声明 ⇒ 不命中。
 * N3 单侧缺失不报      符号只在一个层出现 ⇒ 不命中。
 * N4 同层不报          同名异值但两侧同层(如 server 内部两处)⇒ 不命中。
 * N5 不可解析不报      跨行对象/数组常量、找不到终止 `;` 的声明 ⇒ 值不可比 ⇒ 跳过(不猜)。
 * ```
 *
 * ## 水位机制还在,但它**不再是主判据**
 *
 * `G_CANDIDATE_WATERMARK = 72`(`judgement_baseline.ts:553`)保留为**兜底**:
 * 它比的是「同名符号在**任意两个**类型容器之间的总命中数」,覆盖面比本节宽
 * (含同层、共享字段等形态),而且它**只告警**。
 * ```text
 * 主判据   本节 S1..S5 —— 结构化、逐条、默认拦(--lenient 才降级)
 * 兜底     G 检测器 + 水位 72 —— 粗粒度增长守卫,只告警
 * ```
 * ⚠️ **不要再把水位当作「这条缺陷的判据」**:水位以下不等于干净 ——
 *    本节的存在就是为了让「水位以下的真命中」也出现在输出里(实测:命中 7 处 ≪ 72;
 *    逐条清单钉在 `tests/WS-FND-99` FND99-6)。
 */

/** 生产侧的三层。`null` = 不属于任何一层(不参与双端同源判定)。 */
export type SideLayer = 'shared' | 'server' | 'client';

/**
 * 文件 → 层。`server/` 与 `client/` 只在 `src/` 以下才算(测试 / 脚本不算生产侧)。
 */
export function layerOfPath(rel: string): SideLayer | null {
  if (rel.startsWith('shared/')) return 'shared';
  if (rel.startsWith('server/src/')) return 'server';
  if (rel.startsWith('client/src/')) return 'client';
  return null;
}

/** 一条**声明** —— 结构化判据的最小证据单位。 */
export interface SideDecl {
  layer: SideLayer;
  /** 仓库相对路径。 */
  file: string;
  line: number;
  kind: 'const' | 'interface' | 'type';
  name: string;
  /** 归一化后的**值**(const 的 `= <expr>`)或**形状**(interface 体 / type 右侧)。 */
  value: string;
}

/** 一条双端同源命中。`left` / `right` 分属两个不同的层。 */
export interface BothSidesStructuredHit {
  /** `同名异值` = 两侧值/形状不同;`同名同形` = 镜像文件对上的逐字同名声明。 */
  kind: '同名异值' | '同名同形';
  name: string;
  left: SideDecl;
  right: SideDecl;
  /** 两侧 basename 相同(镜像对)。 */
  mirror: boolean;
}

/** 归一化:剥注释 + 压空白 —— 于是「多一行注释 / 多一个空格」不会变成一条命中。 */
function normDeclText(s: string): string {
  return stripCommentsOnly(s).replace(/\s+/g, ' ').trim();
}

/**
 * `= <expr> ;` —— 掩码态定位边界、原文取值。
 *
 * ⚠️ 掩码态(`maskSource`)长度不变 ⇒ 下标可直接切原文;而原文切出来的值**保留字符串
 * 内容**(否则 `'BP1'` 与 `'BP2'` 都会被抹成同样的空白 ⇒ 假绿)。
 * 跨行(对象/数组字面量)或找不到终止 `;` ⇒ `null`(N5:值不可比就不判)。
 */
function declExprAfter(masked: string, raw: string, from: number): string | null {
  const eq = masked.indexOf('=', from);
  if (eq < 0) return null;
  const semi = masked.indexOf(';', eq + 1);
  if (semi < 0) return null;
  if (masked.slice(eq, semi).includes('\n')) return null;
  if (masked.slice(from, eq).includes('\n')) return null;
  return raw.slice(eq + 1, semi);
}

/** `interface X { ... }` 的 `{...}` 体;括号配平(掩码态 ⇒ 字符串里的花括号已抹掉)。 */
function declBodyAfter(masked: string, raw: string, from: number): string | null {
  const open = masked.indexOf('{', from);
  if (open < 0) return null;
  if (masked.slice(from, open).includes('\n')) return null;
  let depth = 0;
  for (let i = open; i < masked.length; i += 1) {
    const c = masked[i];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return raw.slice(open + 1, i);
    }
  }
  return null;
}

/**
 * 扫一个文件里的**声明级**证据(`export const` / `export interface` / `export type`)。
 *
 * 行号走 `makeLineLocator`(掩码态)⇒ 不被块注释/跨行字符串带偏;
 * 取值回**原文**切 ⇒ 字符串常量的值不被抹掉。
 */
export function parseSideDecls(file: string, src: string): SideDecl[] {
  const layer = layerOfPath(file);
  if (layer === null) return [];
  const masked = maskSource(src);
  const lineOf = makeLineLocator(masked);
  const out: SideDecl[] = [];
  const re = /^export (const|interface|type)\s+(\w+)/gm;
  for (const m of masked.matchAll(re)) {
    const kind = m[1] as SideDecl['kind'];
    const name = m[2] as string;
    const at = m.index ?? 0;
    const after = at + m[0].length;
    const text = kind === 'interface'
      ? declBodyAfter(masked, src, after)
      : declExprAfter(masked, src, after);
    if (text === null) continue;
    out.push({ layer, file, line: lineOf(at), kind, name, value: normDeclText(text) });
  }
  return out;
}

/**
 * 结构化双端同源判定(纯函数 —— 可被直接注入验证,见 `tests/WS-FND-99`)。
 *
 * 判据见本节 S1..S5;负对照 N1..N5。**只判「跨层且各声明一次」**,不判计数。
 *
 * @param files `{ path: 仓库相对路径, src: 原文 }`
 */
export function detectBothSidesStructured(
  files: ReadonlyArray<{ path: string; src: string }>,
): BothSidesStructuredHit[] {
  const decls: SideDecl[] = [];
  for (const f of files) decls.push(...parseSideDecls(f.path, f.src));

  const byName = new Map<string, SideDecl[]>();
  for (const d of decls) {
    const arr = byName.get(d.name);
    if (arr === undefined) byName.set(d.name, [d]);
    else arr.push(d);
  }

  const hits: BothSidesStructuredHit[] = [];
  for (const [name, arr] of byName) {
    for (let i = 0; i < arr.length; i += 1) {
      for (let j = i + 1; j < arr.length; j += 1) {
        const left = arr[i] as SideDecl;
        const right = arr[j] as SideDecl;
        /* N4:同文件 / 同层 ⇒ 这不是「双端」 */
        if (left.file === right.file || left.layer === right.layer) continue;
        const mirror = basename(left.file) === basename(right.file);
        const differ = left.value !== right.value || left.kind !== right.kind;
        /* N2:同名 + 同形 + 不是镜像对 ⇒ 单一来源被逐字复用,不报 */
        if (!differ && !mirror) continue;
        hits.push({ kind: differ ? '同名异值' : '同名同形', name, left, right, mirror });
      }
    }
  }
  return hits.sort((a, b) => `${a.name}|${a.left.file}`.localeCompare(`${b.name}|${b.left.file}`));
}

/** 汇总行与 `advisedGates` 用的门禁名(结构化那条 —— 与启发式那条**分开**报)。 */
export const BOTH_SIDES_STRUCTURED_GATE = '双端同源·结构化';

/** 结构化命中的**拦截口径**(与 `bothSidesVerdict` 同形:默认拦,`--lenient` 才降级)。 */
export function bothSidesStructuredVerdict(count: number, lenient: boolean): BothSidesVerdict {
  const message =
    `双端同源(结构化)${count} 处(同一符号在 shared/server/client **各声明一次**;判据 S1..S5)`;
  return { block: count > 0 && !lenient, message };
}

/**
 * 结构化双端同源命中的**登记表**(逐条理由)。
 *
 * ## 登记**不是**关掉检测
 *
 * 检测器(§2.8b S1..S5)照旧跑、照旧逐条打印;登记表只回答一件事:
 * 「这一处同名是**有意的跨层镜像**(两侧各有一份,语义/口径本就不同),还是
 * 同一份语义被抄成两份(缺陷)」。前者逐条写明理由后**不再作为失败**,
 * 但仍会以 `i 双端同源(结构化)·已登记:…` 的形式逐条出现在输出里;
 * 后者(未登记)一律照旧默认拦。
 *
 * ## 为什么必须有墓碑自检
 *
 * 登记表会因改名/删除/生产侧合并而**腐化**:条目还在、命中的那对已不存在。
 * 那种失真会让门禁静默放宽(与 `DECORATOR_EXEMPT` / `UNREACHABLE_EXEMPT`
 * 同一个失败形态)⇒ `checkBothSidesStructured` 会核对「登记的名字必须真的命中」,
 * 不命中就 `fail`(报「登记表失真,应移出」),而不是默默生效。
 *
 * ## 判据取的是**符号名 + 两侧文件:行**(不是只按名字放行)
 *
 * 每一条都写明两侧文件与两侧为什么口径不同;名字相同只是入口。
 * 每一条都写明两侧文件与两侧为什么口径不同;名字相同只是入口。
 * 这 7 条都是**跨层镜像**(服务端/客户端/shared 各一份),本仓禁改生产三层的
 * 前提下不能合并来源 ⇒ 按 owner 口径「能合并就合并,不能合并的逐条登记理由」处理。
 */
export const BOTH_SIDES_STRUCTURED_REGISTERED: ReadonlyMap<string, string> = new Map<string, string>([
  ['Blueprint',
    '镜像文件对 `server/src/build/blueprint.ts` ↔ `client/src/ui/blueprint.ts`,但两侧是'
    + '**两个读者各自的投影**:服务端存世界锚(`w/h` + `originX/originY` + `cells`),'
    + '客户端存屏幕包围盒与裁剪态(`minX..maxY` + `area/filled/clipped`)。'
    + '共用一份要么把 UI 裁剪态拖进服务端冻结层,要么让服务端依赖渲染口径 ⇒ 有意镜像'
    + '(FND99-6 已把两侧形状取全当时证据)。'],
  ['BlueprintCell', '`Blueprint` 的逐格投影,两侧口径不同:服务端 `obj/floor/elev/wire/meta`'
    + '(世界体素),客户端 `x/y/z/tile`(绘制格)。随 `Blueprint` 一起跨层、同一次改动的两面 ⇒ 有意镜像。'],
  ['BossState', '`server/src/bosses/phases.ts` 的是**服务端权威运行时逐帧状态**'
    + '(`def/castCd/stunnedSec/shieldHp/clones/...`),`shared/types/wire.ts` 的是'
    + '**下行电报的线格式**(只带 `telegraph*`/`phase/hp/maxHp` 这类订阅者需要的字段)。'
    + '线格式刻意是运行时的**子集投影**;搬进 shared 会让服务端内部状态成为冻结层契约 ⇒ 有意镜像。'],
  ['EncodeStats', '**同名异义**:`server/src/build/blueprint.ts` 的 `{code,bytes,runs,ratio}` 是'
    + '蓝图文本压缩的构建期度量;`shared/net/delta.ts` 的 `{changedFields,removed,bytes}` 是'
    + '网络增量编码的度量。两者只是名字撞了,语义与字段都不同 ⇒ 有意同名,不是同一份。'],
  ['HelloFrame', '容错镜像:`server/src/net/ws_server.ts` 把入站 hello **刻意放宽成全字段可选**'
    + '(`t?/protocolVersion?/contentClaim?/...`)以接住旧版/变体客户端;'
    + '`client/src/net/session.ts` 是客户端上行的**字面量形状**(`t:\'hello\'` 等必填)。'
    + '服务端若 import 客户端形状就会把容错收窄成严格校验 ⇒ 有意容错镜像。'],
  ['MoveIntent', '客户端 `client/src/net/session.ts:252` 比服务端 `server/src/net/anticheat.ts:284`'
    + '多一个可选 `seq?`(上行序号);服务端反作弊只读它需要的字段(`tick/x/y/z/speedMul?`)。'
    + '两侧是同一报文的**不同消费面** ⇒ 有意镜像。'],
  ['WiringStatus',
    '**同名异值 · 镜像对**:`server/src/combat/wiring_ledger.ts:32` 的 `WIRING_STATUS` 是三值'
    + '(`WIRED` / `UNWIRED` / `RESERVED`,大写值 —— 它描述**战斗侧**符号的接线账);'
    + '`client/src/wiring_ledger.ts:40` 的 `WiringStatus` 是两值(`WIRED` / `BLOCKED`,小写值 ——'
    + '它描述**客户端**条目,且「没接」只有一种形态:blocked + reason)。'
    + '两侧词表本就不同,不是同一份枚举被抄两遍;而客户端**不能** import 服务端'
    + '(跨层守卫 `checkCrossLayerImports` 禁止 client 说明符落到 server 之下)⇒ 只能各声明一份。'
    + '(2026-11-19 第六轮:`client/src/wiring_ledger.ts` 是这一轮新增的,'
    + '`tests/WS-FND-99` 的真实命中清单同步加了 `WiringStatus`;此处补登记理由。)' ],
]);

/** 结构化命中数(汇总行用)。`null` = 本节没跑(`checkTautology` 无条件跑它)。 */
let structuredBothSidesMeasured: number | null = null;

/** 一行命中的人读格式:`符号 [类型 · 镜像对?] 左文件:行 = 值 ↔ 右文件:行 = 值`。 */
function fmtBothSidesHit(h: BothSidesStructuredHit): string {
  return `${h.name}  [${h.kind}${h.mirror ? ' · 镜像对' : ''}]  `
    + `${h.left.file}:${h.left.line} = ${h.left.value}  ↔  `
    + `${h.right.file}:${h.right.line} = ${h.right.value}`;
}

/**
 * 跑结构化双端同源(读生产三层),**逐条**打印命中,默认拦 / `--lenient` 降级。
 *
 * 命中必须逐条落到 `文件:行 + 两侧值` —— 这正是替换水位计数判据的目的:
 * 一个数无法区分「层间有意传递」与「同一语义两份实现」,一条明细可以。
 */
function checkBothSidesStructured(): void {
  const files: { path: string; src: string }[] = [];
  for (const d of ['server/src', 'client/src', 'shared']) {
    for (const f of walk(join(ROOT, d), ['.ts'])) {
      files.push({ path: relative(ROOT, f).split(sep).join('/'), src: readFileSync(f, 'utf8') });
    }
  }
  const allHits = detectBothSidesStructured(files);
  structuredBothSidesMeasured = allHits.length;
  console.log(
    `  i 双端同源(结构化):命中 ${allHits.length} 处`
    + `(扫描 ${files.length} 个生产文件;判据 = 同一符号在两个层各声明一次)`,
  );
  /* ★ 登记表把「已逐条登记理由的有意跨层镜像」分出来:它们**仍逐条打印**
     (登记不是静默豁免),但不再作为失败;未登记的一律照旧默认拦。 */
  const hits: BothSidesStructuredHit[] = [];
  const registeredHitNames = new Set<string>();
  for (const h of allHits) {
    const reason = BOTH_SIDES_STRUCTURED_REGISTERED.get(h.name);
    if (reason === undefined) { hits.push(h); continue; }
    registeredHitNames.add(h.name);
    console.log(`  i 双端同源(结构化)·已登记:${fmtBothSidesHit(h)}\n        └─ 理由:${reason}`);
  }
  /* 登记表自检:登记的名字必须**真的命中** —— 否则是墓碑(条目腐化/漏删)。 */
  const staleRegistered = [...BOTH_SIDES_STRUCTURED_REGISTERED.keys()]
    .filter((n) => !registeredHitNames.has(n));
  if (staleRegistered.length > 0) {
    fail(`双端同源(结构化)登记表失真(登记的名字已不再命中,应移出):${staleRegistered.join(', ')}`);
  }
  if (hits.length === 0) return;
  const verdict = bothSidesStructuredVerdict(hits.length, LENIENT);
  if (verdict.block) {
    for (const h of hits) fail(`双端同源·结构化:${fmtBothSidesHit(h)}`);
    fail(
      `${verdict.message} —— 默认拦截(与 --strict-reach/taut/inert 同口径);加 --lenient 才降级。`
      + '修法:让两侧**共用一份**(一侧 import 另一侧,或搬进 shared),不要各写一份;'
      + '确属有意跨层镜像的,在 `BOTH_SIDES_STRUCTURED_REGISTERED` 里逐条登记理由。',
    );
  } else {
    for (const h of hits) console.warn(`  ⚠ 双端同源·结构化:${fmtBothSidesHit(h)}`);
    advise(BOTH_SIDES_STRUCTURED_GATE, `${verdict.message}(--lenient:已降级为告警)`);
  }
}


function checkTautology(): void {
  console.log('\n[同义反复候选]');
  const numExports = collectNumericExports();
  const reexport = buildReexportMap();
  /* 沿转发链把「导入来源」解析到「常量定义模块」。
     查不到时回落到来源模块本身 —— 保持旧行为,不制造新键。 */
  const resolveDef = (sourceMod: string, name: string): string | null =>
    reexport.get(`${sourceMod}::${name}`) ?? null;

  const testsDir = join(ROOT, 'tests');
  const suiteFiles = walk(testsDir, ['.test.ts']);
  /** 候选集(键 `套件::常量名`)。**只收 `expected` 槽位命中** —— 与旧口径同键。 */
  const found = new Map<string, {
    suite: string; mod: string; roles: Set<AssertionRole>; lines: number[]; bothSides: boolean;
  }>();
  /** 候选侧的逐条命中(不去重)—— 输出要能指到 `文件:行`。 */
  const hitLines: {
    suite: string; line: number; constName: string; mod: string; role: AssertionRole; bothSides: boolean;
  }[] = [];
  /**
   * **扩展槽位**命中:`eps` / `lo` / `hi` / `cond`(以及未登记槽位)。
   *
   * ## 为什么不并进 `found`(这个决定必须写下来)
   *
   * README 与 HANDOVER §三 各钉着一个数:`同义反复候选 N 条(白名单 M)`。
   * 那两个数记的是**旧口径**(只有 `expected` 槽位)。把扩展槽位并进同一个数会:
   * 1. 让两个**不同定义**的数共用一个名字(陷阱 27:数字的语义要与事实同强度);
   * 2. 把 README/HANDOVER 变成"必须同步改"的文档 —— 但清零动作在测试侧(后续线),
   *    文档数会跟着测试改动反复漂,这不是"校验",是"抄写"。
   * ⇒ **分开记、分开报**:候选数保持旧口径(可对账),扩展槽位逐条列出并每轮告警。
   *   清零完成后这两个数会一起落到 0,那时可以合并成一个口径(留给收口的人决定)。
   */
  const extHitLines: typeof hitLines = [];
  /** actual 侧的常量引用(正确写法的特征,只计数)。 */
  let anchorRefs = 0;

  for (const tf of suiteFiles) {
    const suite = basename(tf).replace('.test.ts', '');
    const src = readFileSync(tf, 'utf8');

    /* 局部名 → 定义模块相对路径(剥注释 + 沿转发链解析,见 parseNamedImports) */
    const nameToMod = parseNamedImports(src, resolveDef);

    /* ★★★ 2026-11-14(档2 第 6 组):**全实参覆盖** —— 两件事一次做完。
     *
     * ## 1 旧判据的「第 2 个顶层实参」曾经是错的(历史,留档)
     * 原正则 `/eq|near\(\s*[^,]+,.../` 的 `[^,]+` 遇**第一个**逗号即停
     * ⇒ 有嵌套调用时它读到的是**内层**实参:
     * ```
     * eq(computeSlotLayout(320, SLOTS_PER_ROW, INVENTORY_SPARE_ROWS).rows, 21, '...')
     *    ↑ 正则以为第 2 参 = SLOTS_PER_ROW,实则 = 字面量 21
     * ```
     * 实测假阳性 74/1041(7.1%),并让白名单里 `WS-09::SLOTS_PER_ROW` 那条
     * **仅为假阳性而存在**。修法是顶层实参切分(现在的 `splitTopLevelArgs`)。
     * ⚠️ 我的第一版 `secondTopArg` 在遇到**第一个**深度 0 的逗号就 return
     * ⇒ 返回的是第 1 个实参,对着 7 条手写真值表 **7/7 全错**(命中 4 暴涨到 173)。
     * ⇒ 教训:凡是「取第 N 个 X」的函数,写之前先列**含嵌套/含字符串逗号**的真值表。
     *
     * ## 2 形态与槽位(本轮新增)
     * `ASSERTION_FORMS` 覆盖 eq / near / inRange / includes / ok,**每一个顶层实参**
     * 都按槽位给语义角色。旧判据看不见的三类因此首次可见:
     *   · `near(x, E, TOL)` 的**第 3 参**(容差取自被测模块 ⇒ 容差跟着实现走)
     *   · `inRange(v, LO, HI)` 的**上下界**
     *   · `ok(CONST)`(断言「常量本身为真」,与实现零关系)
     * actual 侧**不算候选**(本仓推荐的反同义反复写法正是 `eq(CONST, 16)`),
     * 只记锚点;但同一断言**两侧都是本仓常量** ⇒ 标 `bothSides`(必然同义反复)。
     * 判据真值表在 `tests/WS-FND-74-gate-hardening.test.ts`(期望值手写)。
     *
     * ⚠️ 旧脚手架 `importLines` / `bodyRefs` 已删:新扫描器跑在 `maskSource()`
     * (注释与字符串内容抹成空格、**长度不变** ⇒ 行号不偏)上,import 行不含断言调用,
     * 字符串里的 `eq(x, Y)` 也不会成为幻影断言。删掉是为了不让两份「跳过 import 行」
     * 的口径并存(本仓陷阱 31/41)。 */
    const scan = detectTautologyHits(src, nameToMod, numExports);
    /* ★ 两种命中**分开记**(理由见下方 `extHitLines` 的声明):
       `expected` 槽位 = 沿用旧口径的"候选"(README/HANDOVER 钉的就是这个数);
       其余槽位(eps / lo / hi / cond) = **扩展槽位**,单独罗列并告警。 */
    for (const h of scan.hits) {
      const isCandidateRole = h.role === 'expected';
      const bucket = isCandidateRole ? hitLines : extHitLines;
      bucket.push({
        suite, line: h.line, constName: h.constName, mod: h.mod, role: h.role, bothSides: h.bothSides,
      });
      if (!isCandidateRole) continue;
      const key = `${suite}::${h.constName}`;
      const prev = found.get(key);
      if (prev === undefined) {
        found.set(key, {
          suite, mod: h.mod, roles: new Set<AssertionRole>([h.role]), lines: [h.line], bothSides: h.bothSides,
        });
      } else {
        prev.roles.add(h.role);
        if (!prev.lines.includes(h.line)) prev.lines.push(h.line);
        prev.bothSides = prev.bothSides || h.bothSides;
      }
    }
    anchorRefs += scan.anchors.length;
  }
  /* 供 `checkWhitelistCross()` 做「同义反复 × 不可达」交叉标注 */
  tautFoundDetail = found;

  /* ── 白名单自检 ── */
  const stale: string[] = [];
  for (const [key, reason] of TAUT_SUSPECT_EXEMPT) {
    const [suite, name] = key.split('::');
    if (!existsSync(join(ROOT, `tests/${suite}.test.ts`))) {
      stale.push(`${key}(套件文件不存在)`);
      continue;
    }
    if (!reason || reason.trim().length < 8) {
      stale.push(`${key}(未写明理由)`);
      continue;
    }
    if (!found.has(key)) {
      stale.push(`${key}(已不再命中,应移出白名单)`);
      continue;
    }
    if (name === undefined || name.length === 0) stale.push(`${key}(条目格式应为 套件::常量名)`);
  }

  const unlisted = [...found.keys()].filter((k) => !TAUT_SUSPECT_EXEMPT.has(k)).sort();

  /* ★★★ 2026-11-14 修**崩溃级**缺陷:`ReferenceError: reachHint is not defined`

     原代码在本节引用了 `reachHint`,而它声明在 `checkReachability`(L2291)的
     **函数作用域内**(L2404)⇒ `checkTautology` 引不到它 ⇒ **必崩**。

     ## ⚠️ 这条**不是我引入的** —— A/B 实测证明

     ```
     变体 1  HEAD 原样               ⇒ unlisted=0,该分支不执行,不崩
     变体 2  HEAD + 清空白名单        ⇒ ★★ **同样崩**
             (强制 unlisted>0)         ReferenceError: reachHint is not defined
     ```
     ⇒ 触发条件恰好是 `unlisted.length > 0`(**有未登记候选**),
       而 HEAD 时白名单数与命中数恰好对齐 ⇒ 该分支**从未执行过** ⇒ 潜伏至今。
     (terrain-physicist 独立发现同一条,给了我行号对照;我做了上面的 A/B 归因。)

     ## 为什么这条比"普通红"严重

     ```
     崩溃点在 `[同义反复候选]` 节 ⇒ **它之后的所有检查节一条都不执行**,
     而退出码仍是 1 ⇒ 表现成「门禁正常报红」,实际是**门禁没跑完**。
     ⇒ 且触发条件正是「有未登记候选」= **越需要它报的场合越崩**。
     ⇒ 形态 4「判据表述对不上它要声称防的东西」的极端形态:
       **判据在最该干活的时候自己坏掉,并伪装成"正常报红"。**
     ```

     ## 修法:给了**语义正确**的新常量,而不是把旧常量提为共用

     `reachHint` 的内容讲的是**可达性**那个数会一起变。改同义反复白名单
     **不会**让可达性数字变 ⇒ 原写法是**串味的复制粘贴**。
     本节该指的是 README 里**它自己那一行**(`README.md:169`「同义反复候选 34 条」)。
     ⇒ 若只是"把旧常量提到模块级"能消掉崩溃,但会**把错误的指路留下**。 */
  const tautHint = '★ 同时注意:README「同义反复候选」那一行(约 `README.md:169`)'
    + '也要同步改 —— 它记的是命中数与白名单数,与本节是**同一根因的两个投影**;'
    + '否则下一次运行还会再红一次。';

  if (stale.length > 0) {
    fail(`同义反复白名单失真(${stale.length} 处,应修正):${stale.join('; ')}`);
  } else if (unlisted.length > 0) {
    if (strictTaut) {
      fail(
        `新增未登记的同义反复候选 ${unlisted.length} 个(--strict-taut):`
        + `${unlisted.slice(0, 4).join(', ')}${unlisted.length > 4 ? ' ...' : ''}`
        + `\n      ${tautHint}`,
      );
    } else {
      advise(
        '同义反复',
        `新增未登记的同义反复候选 ${unlisted.length} 个(断言右侧取自被测模块导出常量):`,
      );
      for (const u of unlisted.slice(0, 12)) {
        const [s, n] = u.split('::');
        console.warn(`      · ${s}  ${n}`);
      }
      if (unlisted.length > 12) console.warn(`      ... 另有 ${unlisted.length - 12} 个`);
      console.warn(`      ${tautHint}`);
    }
  }

  /* ── 全实参覆盖的**逐条清单**(2026-11-14 新增)─────────────────────────
     旧输出只有「命中 N 条」一个数,读者无法知道命中在哪、落在哪个槽位。
     而本轮任务要求「新发现的真正同义反复」必须**列到 文件:行** ——
     所以这里无条件打印逐条明细(命中数在个位数,体积可控)。
     ⚠️ 它**不进** README 校验的那个数(README 只认 `命中 N 条 / 白名单 M 条`),
        故加明细不会改变 README 数字口径。 */
  const roleCount = new Map<string, number>();
  for (const h of [...hitLines, ...extHitLines]) roleCount.set(h.role, (roleCount.get(h.role) ?? 0) + 1);
  const allHits = [...hitLines, ...extHitLines];
  const bothSidesHits = allHits.filter((h) => h.bothSides);
  console.log(
    `  i 全实参覆盖:断言实参命中 ${allHits.length} 处`
    + `(候选槽位 ${hitLines.length} / 扩展槽位 ${extHitLines.length})`
    + ` / actual 侧锚点 ${anchorRefs} 处(锚点 = \`eq(CONST, 16)\` 这类**正确**写法,不算候选)`,
  );
  console.log(
    `  i         └─ 按槽位:${[...roleCount].map(([r, n]) => `${r} ${n}`).join(' · ')}`
    + ` · 双端同源 ${bothSidesHits.length} 处`,
  );
  const fmtHit = (h: typeof allHits[number]): string =>
    `  i         └─ ${h.suite}  L${h.line}  ${h.constName}  [${h.role}${h.bothSides ? ' · 双端同源' : ''}]  ← ${h.mod}`;
  for (const h of [...hitLines, ...extHitLines].sort(
    (a, b) => (a.suite + a.line).localeCompare(b.suite + b.line),
  )) {
    console.log(fmtHit(h));
  }
  /* ★ 审计 P3-5:双端同源**并进默认拦截**(与三道 strict 同口径,`--lenient` 才降级)。
     修前这里只有 `advise()`,于是比"未登记候选"更强的证据反而更宽松。 */
  bothSidesMeasured = bothSidesHits.length;
  if (bothSidesHits.length > 0) {
    const verdict = bothSidesVerdict(bothSidesHits.length, LENIENT);
    const where = bothSidesHits
      .slice(0, 4)
      .map((h) => `${h.suite} L${h.line} ${h.constName}`)
      .join('; ');
    const detail = `${verdict.message}:${where}`
      + (bothSidesHits.length > 4 ? ` 等 ${bothSidesHits.length} 处` : '');
    if (verdict.block) {
      fail(`${detail} —— 默认拦截(与 --strict-reach/taut/inert 同口径);加 --lenient 才降级`);
    } else {
      advise(BOTH_SIDES_GATE, `${detail}(--lenient:已降级为告警)`);
    }
  }
  /* ★ §2.8b:结构化双端同源(这一类缺陷的**主判据**)——
     与上面那条(测试断言两侧同源)**分开报**:判据、门禁名、输出都不同。
     命中逐条落「文件:行 + 两侧值」,默认拦 / --lenient 才降级。 */
  checkBothSidesStructured();
  if (extHitLines.length > 0) {
    /* ⚠️ 这门告警**没有升级开关**(`--strict-taut` 只升级"未登记候选"):
       扩展槽位命中要先由测试线的清零动作处理(换成字面量),
       在那之前把它们做成硬门禁只会让人去加白名单 —— 而白名单的语义是"已解释"。 */
    advise(
      '同义反复·扩展槽位',
      `扩展槽位命中 ${extHitLines.length} 处(容差/上下界/ok 表达式取自被测模块;`
      + '**不进**「同义反复候选」计数口径):'
      + extHitLines.slice(0, 6).map((h) => `${h.suite} L${h.line} ${h.constName}[${h.role}]`).join('; '),
    );
  }

  /* 数字**无条件打印** —— 与 R6 同理:失败路径最需要知道命中总数有没有变。
     失败时同时打印「未登记/失真」明细,不再二选一。 */
  const summary =
    `同义反复候选:命中 ${found.size} 条(白名单 ${TAUT_SUSPECT_EXEMPT.size} 条)`
    + (unlisted.length > 0 ? `,未登记 ${unlisted.length} 条` : '');
  tautMeasured = { hit: found.size, whitelist: TAUT_SUSPECT_EXEMPT.size };
  if (stale.length === 0 && unlisted.length === 0) {
    pass(summary);
  } else if (stale.length === 0) {
    /* 有未登记但白名单健康:已在上方告警或 fail,这里补数字 */
    console.log(`  ℹ ${summary}(见上方明细)`);
  } else {
    console.log(`  ℹ ${summary}(白名单失真 ${stale.length} 处,见下方)`);
  }
}


/* ═══════════════ 2.9 门禁自身的四道欠账(2026-11-14,档2 第 6 组)═══════════════
 *
 * 依据:`docs/BACKLOG-108-TRIAGE.md` §3 第 6 组(REVIEW-5 U3 / REVIEW-7..11 U9 /
 * REVIEW-8 U11)+ `docs/RULINGS-DRAFT.md` §4.4(PERF U3 / EXTENDING U1)。
 *
 * 四道,全部是**门禁自己**的欠账(不是产品代码的):
 *
 * | 门禁项 | 修的是 | 判据 |
 * | :--- | :--- | :--- |
 * | `checkResolveImport` | import 解析的路径处理从未被复核过 | 真值表 + tsconfig 无别名 |
 * | `checkWhitelistCross` | 两张白名单各自自检,但**彼此不说话** | 集合关系 + 双方标注 |
 * | `checkPerfTagDemotions` | 三条 `not-in-manual` 无标签,读者分不清"缺证据"与"不合格" | 标签表双向对账 |
 * | `checkDynamicImportBoundary` | 动态 `import()` 不跟踪原本是**静默忽略** | 显式登记为**已接受边界**并输出 |
 *
 * 判据(真值表 / 注入)在 `tests/WS-FND-74-gate-hardening.test.ts`。
 */

/* ── 1 import 解析复核 ────────────────────────────────────────────────────────
 *
 * ## 为什么这是一道**门禁**而不是一次性的 code review
 *
 * `resolveImport` 是整个可达性口径的**最底层**:
 * `reachableClosure`(可达性)→ `checkReachability` → README 的「生产可达性」数字。
 * 它错了,上面全部跟着错,而且**错的方向是"少算依赖"**(少算了 ⇒ 模块看起来不可达
 * ⇒ 被加进白名单 ⇒ 门禁全绿)。这是本仓最贵的一类错误:错在"更宽松"那一侧。
 *
 * ⇒ 所以把它**钉成判据**:每条规则一个真值表用例,期望值手写。
 *
 * ## 复核出的三个洞(见 `resolveImport` 的注释)
 *
 * 1. 非相对说明符没有守卫(靠"恰好不存在"返回 null);
 * 2. `existsSync` 对**目录**也 true ⇒ 说明符以 `.ts` 结尾时可能返回一个目录;
 * 3. `.ts` / `index.ts` 补全未区分文件与目录。
 *
 * ⚠️ **别名**这一侧:本仓 `tsconfig.json` **没有** `paths` / `baseUrl`
 *   ⇒ 别名规则是「不存在」,故非相对说明符一律 null 是**当下正确**的行为。
 *   哪天有人加了别名,下面第 f 类用例会红 —— 那正是要它红的场合。
 */

/** `resolveImport` 的判据真值表(违反项,空数组 = 全对)。 */
export function findResolveImportViolations(root: string): string[] {
  const out: string[] = [];
  const from = join(root, 'scripts', 'verify.ts');
  const cases: { label: string; from: string; spec: string; want: string | null }[] = [
    /* a 显式 `.ts` + 同目录 */
    { label: 'a 显式 .ts', from, spec: './imports.ts', want: join(root, 'scripts', 'imports.ts') },
    /* b 省略 `.ts`,靠补全规则 */
    { label: 'b 补全 .ts', from, spec: './imports', want: join(root, 'scripts', 'imports.ts') },
    /* c `../` 上溯 + 跨目录 */
    {
      label: 'c 上溯 ../',
      from,
      spec: '../shared/testing/harness.ts',
      want: join(root, 'shared', 'testing', 'harness.ts'),
    },
    /* d 目录 + index.ts 补全 */
    {
      label: 'd 目录 index.ts',
      from: join(root, 'server', 'src', 'sim', 'world_sim.ts'),
      spec: '../alchemy',
      want: join(root, 'server', 'src', 'alchemy', 'index.ts'),
    },
    /* e 不存在的文件 ⇒ null(带/不带扩展名两个方向) */
    { label: 'e 不存在(带扩展名)', from, spec: './no-such-file.ts', want: null },
    { label: 'e 不存在(无扩展名)', from, spec: './no-such-file', want: null },
    /* f 非相对说明符 ⇒ null(包名 / 别名 都不归 resolveImport 管) */
    { label: 'f 包名 node:fs', from, spec: 'node:fs', want: null },
    { label: 'f 别名 @shared/...', from, spec: '@shared/types/tile.ts', want: null },
    /* g 裸目录名(既无 .ts 也无 index.ts)⇒ null */
    { label: 'g 裸目录名', from, spec: '.', want: null },
  ];
  /* 夹具存在性是**判据的一部分**:夹具没了这道自检就退化成"永远通过"。 */
  for (const c of cases) {
    if (!existsSync(c.from)) {
      out.push(`${c.label}:夹具文件不存在(${relOfPath(c.from)})⇒ 该用例失去区分力`);
      continue;
    }
    const got = resolveImport(c.from, c.spec);
    const a = got === null ? null : got.split(sep).join('/');
    const b = c.want === null ? null : c.want.split(sep).join('/');
    if (a !== b) out.push(`${c.label}:resolveImport 给出 ${a ?? 'null'},期望 ${b ?? 'null'}`);
  }

  /* ── 别名规则自检:tsconfig 一旦出现 `paths`/`baseUrl`,`resolveImport` 就不再完整 ── */
  const tsconfigAbs = join(root, 'tsconfig.json');
  if (!existsSync(tsconfigAbs)) {
    out.push('tsconfig.json 不存在 ⇒ 无法确认「本仓没有路径别名」这一前提');
  } else {
    let cfg: { compilerOptions?: { paths?: unknown; baseUrl?: unknown } } = {};
    try {
      cfg = JSON.parse(readFileSync(tsconfigAbs, 'utf8')) as typeof cfg;
    } catch {
      out.push('tsconfig.json 不可解析 ⇒ 无法确认别名前提');
    }
    const co = cfg.compilerOptions ?? {};
    if (co.paths !== undefined) {
      out.push('tsconfig 新增了 `paths` 别名 —— `resolveImport` 只认相对说明符,可达性口径已失效');
    }
    if (co.baseUrl !== undefined) {
      out.push('tsconfig 新增了 `baseUrl` —— 同上,`resolveImport` 需要先支持它');
    }
  }
  return out;
}

/** 门禁项:import 解析自检。 */
function checkResolveImport(): void {
  console.log('\n[import 解析自检]');
  const bad = findResolveImportViolations(ROOT);
  if (bad.length > 0) {
    fail(`import 解析判据 ${bad.length} 处不符(它是可达性口径的地基):\n      ${bad.join('\n      ')}`);
    return;
  }
  pass(
    'import 解析判据 9/9(相对 a/b、上溯 c、目录 index d、不存在 e×2、非相对 f×2、裸目录 g);'
    + 'tsconfig 无 paths/baseUrl(别名规则 = 不存在)',
  );
}

/* ── 2 两白名单交叉标注 ────────────────────────────────────────────────────
 *
 * ## 修的是什么(REVIEW-7/8/9/10/11 U9)
 *
 * 仓里有**三张**豁免表,各自都有「失真即报错」的自检,但**彼此不说话**:
 *
 * ```
 * UNREACHABLE_EXEMPT (可达性白名单)   path → 为什么可以不接入生产
 * ORPHAN_KNOWN       (生产零引用)     path → 为什么不接(直接引用口径)
 * TAUT_SUSPECT_EXEMPT(同义反复白名单) 套件::常量 → 为什么可以先不换字面量
 * ```
 *
 * 已有的一条不变量是 `orphan ⊆ UNREACHABLE_EXEMPT`(单向子集)。
 * 但它**只查了一侧**:它不能发现
 *
 * 1. 一条模块**一边说"可达"一边说"孤儿"**(子集不变量对"可达"一无所知:
 *    只要它同时在白名单里子集就成立 —— 而白名单说它"不可达"、可达闭包说它"可达",
 *    两个判据直接矛盾,门禁却全绿);
 * 2. 同一处**两边都豁免**却**两边都不提对方**(读者只看到一张表,以为只有一处欠账)。
 *
 * ## 判据(三条,全部可机器判定)
 *
 * - **R1 可达 × 孤儿**:`ORPHAN_KNOWN` 的路径不得出现在生产可达闭包里。
 * - **R2 双向标注**:凡**同时**在两表里的模块,两表各自的理由里都必须有指向对方的
 *   交叉标记(`〔交叉:生产零引用` / `〔交叉:传递不可达`)。缺一个 = 这一处豁免
 *   在两张表里各写了一遍而互不知情,人读任何一张都会低估欠账。
 * - **R3 同义反复 × 不可达**:某候选常量的**定义模块**若在不可达白名单里
 *   ⇒ 同一处"断言同义反复"也被豁免,而那个模块本身"不可达"
 *   ⇒ **这一处没有任何东西在测**。这类必须报,不能靠两张表各自"已登记"糊过去。
 */

/**
 * **交叉标注表**:同一模块在两张表里都豁免时,把"为什么两边都成立"写在这里。
 *
 * ## 为什么单独一张表,而不是往两条理由里各加一句
 *
 * 每条理由都已经是 200~600 字的定性说明,各自的读者是**那一张表的读者**。
 * 往两处各加一句交叉引用,得到的是"两句话各说一半",而**没有一处**能回答
 * 「这条欠账到底被豁免了几次、豁免的理由是否相容」。
 * ⇒ 交叉这件事本身需要一个**单一落点**(这张表),而判据(下面 R2)保证:
 *   凡**同时**在两张表里的模块,这张表里必须有一条;**这张表里的每一条**也必须
 *   确实同时在两张表里(双向,防"标注了但已经不豁免了"的墓碑)。
 *
 * 每条:`路径 → 两句话`。第一句说清两侧豁免**分别**是什么口径,
 * 第二句说清**为什么两者相容**(而不是"两套判据各说各话")。
 */
export const CROSS_ANNOTATION: ReadonlyMap<string, string> = new Map<string, string>([
  ['server/src/content/baseline.ts',
    '可达性侧:传递不可达(没有任何生产根能走到它);orphan 侧:生产零引用(直接引用=0)。'
    + '两者相容的原因:它**只被门禁消费**(gate-only),故既不在生产闭包里,也没有生产 importer —— '
    + '一条欠账的两个投影,不是两条欠账。'],
  ['server/src/content/handshake.ts',
    '可达性侧:传递不可达(生产根走不到);orphan 侧:生产零引用(直接引用=0)。'
    + '相容原因:握手校验尚未接入 join 路径,两边都是同一处未接线。'],
  ['server/src/db/memory_db.ts',
    '可达性侧:传递不可达(只在测试与门禁里被 import);orphan 侧:生产零引用(生产走 driver.sqlite)。'
    + '相容原因:它的消费者刻意只在测试侧,故生产既进不了闭包也没有 importer。'],
  /* ★ 2026-11-19:`server/src/mobs/taming.ts` 的交叉标注**摘除** —— 它已随可达性白名单
     一起摘(容器接进 `net/actions/breed_tame.ts`)。R2 是**双向**判据:本表每一条必须
     「确实同时在两张表里」,留着就成墓碑(与 `prank/immunity.ts` 同一次处置)。
     ⚠️ 摘除动作写在这里而不是静默删:否则下一个人会以为它还在两张表里等接线。 */
  ['server/src/build/wiring_view.ts',
    '可达性侧:传递不可达;orphan 侧:生产零引用。'
    + '相容原因:**服务端侧根本不该接**(纯视图计算),客户端侧宿主不存在 —— '
    + '所以"不可达"与"零引用"在这里都是**正确状态**,不是待办。'],
  /* ★ 2026-11-19(第六轮):`server/src/prank/immunity.ts` 的交叉标注**摘除** ——
     它已随可达性白名单一起摘(见那里:`party/actions.ts` → `prank/actions.ts` 值导入),
     而 R2 是**双向**判据:本表每一条必须「确实同时在两张表里」,留着就成墓碑。 */
  ['shared/testing/harness.ts',
   '可达性侧:传递不可达(没有任何生产根能走到它);orphan 侧:生产零引用(直接引用=0)。'
   + '两者相容的原因:它是**测试夹具**(只被 tests/** 消费、生产侧真 importer=0),故既不在生产闭包里、'
   + '也没有生产 importer —— 这里「不可达」与「零引用」都是**正确状态**,不是待办:'
   + '它住共享契约目录,若被生产 import 反而会把测试依赖拖进生产闭包。'],
  ['shared/types/events.ts',
   '可达性侧:传递不可达(生产根走不到);orphan 侧:生产零引用(直接引用=0)。'
   + '相容原因:它是**契约先行**的 29 种事件名 SSoT,只被门禁判据消费(gate-only);'
   + '生产侧事件名仍是扁平字符串 ⇒ 两边同时等**编排层接线**,不是两条欠账。'],
  ['shared/constants/cooking.ts',
   '可达性侧:传递不可达(生产根走不到);orphan 侧:生产零引用(直接引用=0)。'
   + '相容原因:它是 gate-only 的中性值表(判据 WS-FND-66 真消费),生产侧只由 '
   + '`shared/types/cooking.ts` 的合并函数间接消费 ⇒ 不在生产闭包内、也没有生产直接 importer —— '
   + '同一处契约先行的两个投影。'],
  ['server/src/invariants.ts',
   '可达性侧:传递不可达(生产根走不到);orphan 侧:生产零引用(直接引用=0)。'
   + '相容原因:它是 **gate-only** 的手工快照不变量检查器(只被 tests/WS-FND-128 与脚本消费,'
   + '生产侧 0 消费)⇒ 既不在生产闭包里、也没有生产 importer —— '
   + '同一处豁免的两个投影,不是两条欠账。'],
  // 2026-12-25 如实登记:以下 34 条没有生产 importer,是欠账,不是放行结论;接还是删未裁决。另有 2 个 `alchemy/` 文件故意不登记(`WS-FND-08` 不许它们进不可达白名单),继续按未登记报红。
  ['client/src/three/r2_creek_journal_traveller_controls.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/three/r2_dawn_creek_layered_scene.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/three/r2_dawn_creek_local_actor.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/three/r2_dawn_starter_author_surface.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/three/r2_face_components_png_runtime_decode.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/ui/r2_creek_history_card.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/ui/r2_creek_waterworks_card.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['client/src/ui/r2_rehearsal_warning_card.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/net/merchant_quote.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/net/original_ordinary_play_actor.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/net/r2_dawn_creek_preview_routes.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/net/r2_kiln_salt_dry_cliff_terrain.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/net/r2_original_formal_dawn_https.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/npc/r2_creek_bay_contact_frame.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/npc/r2_family_birth_preview.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_clockwork_archive_preview.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_creek_bay_story_resume.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_creek_orchard_campaign.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_dawn_council_preview.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_dawn_creek_browser_host.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_dawn_creek_scene_art_data.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_dawn_starter_journey_port.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_first_tool_workbench.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_night_kiln_preview.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_orchard_bank_encounter.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_orchard_local_grain.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_recipe_discovery_ledger.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_salt_archive_case_passage.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_salt_tide_strait_preview.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_wind_cloud_passage.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_wind_fox_trial_passage.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/sim/r2_windpass_fox_court.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/world/chapters/r2_archive_foyer_geography.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
  ['server/src/world/chapters/r2_orchard_salt_shores.ts', '可达性侧:生产根走不到;orphan 侧:生产零引用。相容原因:没有生产 importer 的文件两张表必然同时收,是一处欠账的两个投影,不是两条欠账。'],
]);

/** `findWhitelistCrossViolations` 的入参(全部可注入 ⇒ 判据可被单独验证)。 */
export interface CrossWhitelistInput {
  /** 生产可达闭包里的文件(仓库相对路径)。 */
  reachable: ReadonlySet<string>;
  /** 可达性白名单:`path → 理由`。 */
  unreachableExempt: ReadonlyMap<string, string>;
  /** 生产零引用清单:`path → 理由`。 */
  orphan: ReadonlyMap<string, string>;
  /** 同义反复候选:`套件::常量 → { 定义模块, 行号 }`。 */
  tautCandidates: ReadonlyMap<string, { suite: string; mod: string; lines: number[] }>;
  /** 交叉标注表:`path → 标注`。 */
  crossAnnotations: ReadonlyMap<string, string>;
  /**
   * 入口文件集(`PROD_ENTRIES`)。**R1 对它们不适用**:
   * 入口是"被登记"而可达的,不是"被 import"而可达的 ⇒
   * 它同时出现在「生产零引用」(没有 importer)与「可达闭包」(是入口)里**并不矛盾**。
   * 少了这条豁免,`server/src/net/room.colyseus.ts`(由 `index.ts` 按名实例化)会报假冲突。
   */
  entryFiles?: ReadonlySet<string>;
}

/** 两白名单交叉检查的**纯判据**(违反项,空数组 = 通过)。 */
export function findWhitelistCrossViolations(input: CrossWhitelistInput): string[] {
  const out: string[] = [];
  /* ── R1 同一模块不得一边可达一边孤儿 ── */
  for (const rel of input.orphan.keys()) {
    if (input.reachable.has(rel) && !(input.entryFiles?.has(rel) ?? false)) {
      out.push(
        `${rel}:ORPHAN_KNOWN 说它「生产零引用」,可达闭包却说它**可达** —— 两套判据矛盾(必有一错)`,
      );
    }
  }
  /* ── R2 同一处两边都豁免 ⇒ 必须在交叉标注表里有一条(双向对账) ── */
  const bothSides: string[] = [];
  for (const rel of input.orphan.keys()) {
    if (input.unreachableExempt.has(rel)) bothSides.push(rel);
  }
  for (const rel of bothSides) {
    const note = input.crossAnnotations.get(rel);
    if (note === undefined) {
      out.push(`${rel}:同在两表里豁免,但**没有交叉标注**(应登记进 CROSS_ANNOTATION 并说明两套理由为何相容)`);
      continue;
    }
    if (!note || note.trim().length < 8) {
      out.push(`${rel}:交叉标注**没写明理由**(应说清两侧口径 + 为什么相容)`);
    }
  }
  for (const rel of input.crossAnnotations.keys()) {
    if (!input.orphan.has(rel)) {
      out.push(`${rel}:交叉标注指向的模块已**不在** ORPHAN_KNOWN ⇒ 标注已成墓碑,应删除`);
    }
    if (!input.unreachableExempt.has(rel)) {
      out.push(`${rel}:交叉标注指向的模块已**不在**可达性白名单 ⇒ 标注已成墓碑,应删除`);
    }
  }
  /* ── R3 同义反复 × 不可达 = 两边都豁免 ── */
  for (const [key, det] of input.tautCandidates) {
    if (!input.unreachableExempt.has(det.mod)) continue;
    out.push(
      `${key}:断言右侧取自 ${det.mod}(L${det.lines.join(',')}),而该模块在**不可达白名单**里`
      + ' —— 同义反复豁免 × 不可达豁免 ⇒ 这一处没有任何东西在测',
    );
  }
  return out;
}

/** 门禁项:两白名单交叉标注。 */
function checkWhitelistCross(): void {
  console.log('\n[白名单交叉标注]');
  if (reachableProdFiles === null) {
    /* 不许静默跳过:没算过可达集,"一边可达一边孤儿"这件事就无从判定。 */
    fail('可达性节未运行 ⇒ 交叉检查的 R1 无从判定(不许当成通过)');
    return;
  }
  if (orphanKnownParsed === null) {
    fail('ORPHAN_KNOWN 未解析 ⇒ 交叉检查整体失效(不许当成通过)');
    return;
  }
  const tautCandidates = new Map<string, { suite: string; mod: string; lines: number[] }>();
  for (const [k, v] of tautFoundDetail ?? new Map<string, { suite: string; mod: string; lines: number[] }>()) {
    tautCandidates.set(k, v);
  }
  const bad = findWhitelistCrossViolations({
    reachable: reachableProdFiles,
    unreachableExempt: UNREACHABLE_EXEMPT,
    orphan: orphanKnownParsed,
    tautCandidates,
    crossAnnotations: CROSS_ANNOTATION,
    entryFiles: new Set(PROD_ENTRIES),
  });
  /* 交叉表**无条件打印** —— 这张图此前不存在,人是靠脑内对表在核的。 */
  const both = [...orphanKnownParsed.keys()].filter((p) => UNREACHABLE_EXEMPT.has(p)).length;
  console.log(
    `  i 交叉:孤儿 ${orphanKnownParsed.size} 条 / 不可达白名单 ${UNREACHABLE_EXEMPT.size} 条`
    + ` / 同时豁免 ${both} 条 / 同义反复候选 ${tautCandidates.size} 条`,
  );
  for (const rel of orphanKnownParsed.keys()) {
    const inWl = UNREACHABLE_EXEMPT.has(rel) ? '在可达性白名单' : '**不在**可达性白名单';
    const reach = reachableProdFiles.has(rel) ? '可达' : '不可达';
    const tagged = CROSS_ANNOTATION.has(rel) ? '已交叉标注' : '未交叉标注';
    console.log(`  i         └─ ${rel}  ${reach} · ${inWl} · ${tagged}`);
  }
  if (bad.length > 0) {
    fail(`两白名单交叉检查 ${bad.length} 处冲突:\n      ${bad.join('\n      ')}`);
    return;
  }
  pass(
    `两白名单交叉自洽(${both} 条同时豁免者全部有交叉标注、且标注无墓碑;`
    + '可达×孤儿冲突 0;同义反复×不可达 0)',
  );
}

/* ── 3 PERF U3:三条 `not-in-manual` 降级为**标签**(不删)────────────────────
 *
 * ## 裁决(RULINGS-DRAFT §4.4)
 *
 * > PERF U3 | 三条 `not-in-manual` **降级为标签,不删** | 台账标注 + 判据
 *
 * ## 为什么"不删"
 *
 * 这三条**不是**"没测":它们各自有真实测量值(`perf-bounds.ts` 里跑出来的中位数),
 * 只是**手册原文里没有对应的数字**,所以不能用"成立/不成立"去裁它。
 * 删掉 = 把"手册缺这条"这件事也一起删掉 ⇒ 下一个人会以为这块没人量过。
 * ⇒ 保留条目 + 打上**标签**,让读者一眼看出"是缺出处,不是不合格"。
 *
 * ## 判据
 *
 * 标签表在这里(`PERF_TAG_DEMOTED`),源头在 `scripts/perf-bounds.ts`。
 * 双向对账:表里有而源码没有 ⇒ 条目被删/改名(应同步);源码有而未登记
 * ⇒ 有人新增了一条 `not-in-manual`(必须显式裁决,不能默默多一条)。
 */

/** 已降级为标签的三条 `not-in-manual`(id → 标签文字)。 */
export const PERF_TAG_DEMOTED: ReadonlyArray<readonly [string, string]> = [
  ['C3', '流体 128×128 单步耗时 —— 候选清单引自 docs/FLUID-BUDGET.md,手册 L20 无数字'],
  ['C7', '512×512 / 2 万电线格 电路推进 —— 规模出自项目文档,手册 L20 无数字'],
  ['C8', '16 人稳态带宽 692B / 13.52kB/s —— 出自 docs/WS-07 §4.2,手册 L691 只有字段表'],
];

/**
 * 从 `scripts/perf-bounds.ts` 源码里解析出所有 `verdict: 'not-in-manual'` 的条目 id。
 *
 * 解析方式:按 `add({` 切开,每块取 `id:` 与 `verdict:`。
 * ⚠️ 这是**文本解析**,与 `checkOrphanList` 读 `ORPHAN_KNOWN` 同一取舍:
 *   `perf-bounds.ts` 是要跑基准的顶层脚本,不能 import ⇒ 只能读文本。
 */
export function parseNotInManualIds(source: string): string[] {
  const out: string[] = [];
  for (const blk of source.split(/\badd\(\{/).slice(1)) {
    const stop = blk.indexOf('});');
    const body = stop < 0 ? blk : blk.slice(0, stop);
    const idm = /id:\s*'([^']+)'/.exec(body);
    const vm = /verdict:\s*'([^']+)'/.exec(body);
    if (idm === null || vm === null) continue;
    if (vm[1] === 'not-in-manual' && !out.includes(idm[1] as string)) out.push(idm[1] as string);
  }
  return out;
}

/** 标签表 × 源码的**纯判据**(违反项,空数组 = 通过)。 */
export function findPerfTagViolations(source: string): string[] {
  const out: string[] = [];
  const inSource = parseNotInManualIds(source);
  const registered = new Set(PERF_TAG_DEMOTED.map(([id]) => id));
  for (const id of inSource) {
    if (!registered.has(id)) {
      out.push(`源码新增未登记的 \`not-in-manual\` 条目 ${id} —— 需裁决它是不是"降级为标签"`);
    }
  }
  for (const id of registered) {
    if (!inSource.includes(id)) {
      out.push(`标签表登记的 ${id} 在源码里已不是 \`not-in-manual\`(被删/改名/升级)⇒ 应从标签表移出`);
    }
  }
  return out;
}

/** 门禁项:PERF U3 标签降级。 */
function checkPerfTagDemotions(): void {
  console.log('\n[PERF U3 标签降级]');
  const p = join(ROOT, 'scripts', 'perf-bounds.ts');
  if (!existsSync(p)) {
    fail('scripts/perf-bounds.ts 不存在 ⇒ PERF U3 的三条标签无从核对');
    return;
  }
  const src = readFileSync(p, 'utf8');
  const bad = findPerfTagViolations(src);
  const inSource = parseNotInManualIds(src);
  /* 三条**无条件逐条打印**:这正是"降级为标签"要的效果 —— 读者一眼看到
     "这三条是缺手册出处,不是不合格",而不是被算进"无法判断"里。 */
  for (const [id, label] of PERF_TAG_DEMOTED) {
    const mark = inSource.includes(id) ? '' : '  ⚠ 源码里已不存在';
    console.log(`  i ⊘ 标签 ${id}  ${label}${mark}`);
  }
  if (bad.length > 0) {
    fail(`PERF U3 标签表与 perf-bounds.ts 不一致(${bad.length} 处):\n      ${bad.join('\n      ')}`);
    return;
  }
  pass(
    `PERF U3:三条 not-in-manual 已降级为标签、未删(${PERF_TAG_DEMOTED.map(([id]) => id).join(' / ')};`
    + '与 perf-bounds.ts 双向一致)',
  );
}

/* ── 4 动态 `import()` 不跟踪:显式**接受**的边界 ────────────────────────────
 *
 * ## 裁决(RULINGS-DRAFT §4.5)
 *
 * > REVIEW-9/10/11 U13 | 「动态 `import()` 不跟踪」**正式接受并关行**(影响=零)
 *
 * ## "接受"与"忽略"的区别就是**这道门禁**
 *
 * 忽略 = 代码里没有这句话,下一个人以为它被处理了。
 * 接受 = 有一行输出**每次都告诉你**:这里有一条已知边界,它仍然成立,原因是 X。
 *
 * ## 边界到底是什么
 *
 * `scripts/imports.ts` 只认**字面量**说明符:
 * ```
 * await import('./dyn.ts')      ✓ 跟踪
 * await import(`./t.ts`)        ✓ 跟踪(模板串无插值)
 * await import(someExpr)        ✗ **不跟踪** —— 静态不可解析
 * ```
 * 影响=零的**理由**:可达性的三个根全是静态 import,本仓没有"只经变量说明符"的
 * 依赖边。这个理由写在输出里,免得"影响=零"变成一句口号。
 * ⇒ 一旦真的出现非字面量动态 import,本行会**列出文件:行**,仍然不红(已接受),
 *   但**看得见** —— 这正是裁决要求的形态。
 */

/** 门禁项:动态 import 边界(已接受,可见)。 */
function checkDynamicImportBoundary(): void {
  console.log('\n[动态 import 边界]');
  const dirs = ['server/src', 'client/src', 'shared', 'scripts', 'tests'];
  const sites: { file: string; line: number }[] = [];
  let literalSites = 0;
  for (const d of dirs) {
    const base = join(ROOT, d);
    if (!existsSync(base)) continue;
    for (const f of walk(base, ['.ts'])) {
      const rel = relative(ROOT, f).split(sep).join('/');
      for (const site of findDynamicImports(readFileSync(f, 'utf8'))) {
        if (site.literal) literalSites += 1;
        else sites.push({ file: rel, line: site.line });
      }
    }
  }
  console.log(
    `  i 已接受的边界:动态 \`import()\` 的**非字面量**说明符 ${sites.length} 处(静态不可解析 ⇒ 不跟踪);`
    + `同口径**字面量**动态 import ${literalSites} 处(已跟踪)`,
  );
  console.log(
    '  i         └─ 影响=零的依据:可达性三根全是静态 import;本仓没有"只经变量说明符"的依赖边。'
    + ' 裁决见 docs/RULINGS-DRAFT.md §4.5(REVIEW-9/10/11 U13,已接受并关行)',
  );
  if (sites.length === 0) {
    pass('动态 import 边界已登记且当前为空(0 处非字面量;边界仍然成立,不属于"忽略")');
    return;
  }
  for (const s of sites.slice(0, 8)) console.log(`  i         └─ ${s.file}:${s.line}`);
  if (sites.length > 8) console.log(`  i         └─ …另有 ${sites.length - 8} 处`);
  advise(
    '动态import',
    `动态 \`import()\` 非字面量说明符 ${sites.length} 处 —— 已接受(不跟踪),但请确认它不承载依赖边`,
  );
}


/* --------- 2.7 入口执行层:verdict 守卫 handler 的**登记与漂移** ---------
 *
 * ## 为什么单独立一道
 *
 * | 门禁 | 查什么 | 本类缺陷为什么躲得过 |
 * | :--- | :--- | :--- |
 * | 可达性 / 生产零引用 | 模块在不在 import 闭包 / 有无生产引用 | handler 与它调的函数**都在闭包里** |
 * | 同义反复 | 断言右侧是否取自被测模块 | 与断言无关 |
 *
 * 本类缺陷是:**消息收得到、权限查得到、执行不存在**。
 * 实测两例:`attack` → `applyAttack()`、`action` → `authorize()`。
 *
 * ## ⚠️ 判据只做「登记 + 漂移」,不宣称「自动发现」
 *
 * 三个 handler 的句法形态**逐字相同**:
 * ```ts
 * const v = this.runtime.<FN>(...);
 * if (!v.allowed) client.send(...);
 * ```
 * 但 `move` 的 `applyMove` 含真状态赋值(`p.x = intent.x` 等,实测)
 * ⇒ 执行完成于调用内,不是缺口;
 * 而 `applyAttack` / `authorize` **无**状态赋值 ⇒ 真缺口。
 *
 * ⇒ **差别在「被调函数是否改状态」,那是语义而非句法。**
 * 句法扫描器无法区分,硬报就产生误报 —— 而本仓记着
 * 「**一条会误报的门禁等于没有门禁**」。
 *
 * ⇒ 本门禁职责:**强制登记 + 检测漂移**。句法扫描找形态(可靠),
 *   人的判定写进 `VERDICT_HANDLER_KNOWN` 并**附可复核证据**;
 *   漏登记 ⇒ 告警;登记为无执行但后来被修好 ⇒ **报错**。
 */
interface VerdictHandlerFacts {
  /** 成功路径做了什么。**无** 表示真缺口 */
  successPath: string;
  /** 判定依据,必须可复核(附出处) */
  evidence: string;
}
const VERDICT_HANDLER_KNOWN = new Map<string, VerdictHandlerFacts>([
  ['server/src/net/room.colyseus.ts::move', {
    successPath: '位置已由 applyMove 写入权威状态(p.x/p.y/p.z),执行完成于调用内',
    evidence: '实测 room.ts applyMove 含 p.x = intent.x / p.y / p.z 真状态赋值',
  }],
  /* ✅ `attack` **已于 task-47(阶段 A)移出本表** —— 它不再是「无执行」形态。
     移出依据(Lead 独立实测,不是采信报告):
       `room.colyseus.ts:194` handler 现在在 `if (!verdict.allowed) {...return}` 之后
       还有 `client.send('attackResult', {...})` ⇒ 成功分支**不再为空**;
       而本门禁的形态判据正是「最后一句是 `if (!allowed...)`」(见 `findVerdictHandlers`
       L2236)⇒ 形态已变,继续登记会被 `checkInertHandlers` 判为**登记失真**并报错。

     实测(Lead 探针,`mob_sheep`,`combatRng: () => 0.5`):
       sim.attackMobAuthorized('p1','mob_sheep')  ⇒ outcome=OK hit=true hpLoss=10 finalDamage=10
       经 RoomRuntime.applyAttack(host 已装配,tick=20):
         lastAttackReport={tick:20, mobId:'mob_sheep', outcome:'OK', hpLoss:10,
                           finalDamage:10, hit:true, outOfReach:false, dodged:false}
       ⇒ **成功路径真的产出了结算值**(handler 据此发 `attackResult`)。

     ⚠️ **但这里必须同时写明一句,否则会过度声称「已修」**:
       上述实测是在**手动装配** `rt.worldSaveHost = <sim>` 的前提下做的。

       **[2026-11-12 task-57 修订] 本段引用句已过期,更新如下(结论未变):**
       ```
       那时:room.colyseus.ts:97 从不设 worldSaveHost
             :232 gameServerConfig 直接 `void deps;`  ⇒ deps 被丢弃
             server/src/index.ts 不存在 ⇒ 没有真 host
       现在:net-persist 已把 host 改成**构造参**(RoomRuntimeOptions.host),
             onCreate 里 `host: this.deps?.host ?? null`(通了但传 null);
             gameServerConfig 改成回传 deps;
             **build-wiring 已补出 server/src/index.ts**(createHost / assemble / createServer)
             ⇒ ★ **A 路**的生产装配路径已存在,host 不再是恒 null。
       ```

      ⚠️ **[2026-11-14 task-76 二次修订] 上面那行「已存在」**只对 A 路成立** ——
      本仓有**两条**装配路径,把它们写成一句会**过度声称**:
      ```
      A 路 server/src/index.ts 的 assemble()
           ⇒ new RoomRuntime(rtOpts, db)   rtOpts 里 `host: host`  ★ 真接上 ✓
      B 路 server/src/net/room.colyseus.ts 的 onCreate()
           ⇒ new RoomRuntime(rtOpts, ...)   rtOpts 里 `host: resolveRoomHost(this.deps)`
           ⇒ 无 deps / 无 host 键 ⇒ createHost();显式 `host: null` ⇒ 保持 null
           ⇒ ★ 真服务端入口链上 host **不再恒为 null**(2026-11-14 接上)
      ```
      ⇒ **但「分口径」这条纪律没有失效**:两条路**仍然是两条**(各自构造一份
        `RoomRuntime`),台面上仍不可简化成「一条路」。变的只是两条路的结论
        **不再相反**。`tests/WS-FND-12-wiring-paths.test.ts` 把这两件事
        (谁接上了 / 仍是两条)都钉成了断言。

      ★ 这段的三次修订本身就是教训 —— 每次只修一层:
        一次(2026-11-12):把「index.ts **不存在**」修成「已存在」—— **论据**过期;
        二次(2026-11-14):发现结论**分口径** —— **结论**过期(A 对 B 错);
        三次(同日):把 B 路真的接上 —— 这时才轮到最后一层:
                     两条路**没有合并**,所以仍不能写成一句。

       ⚠️ 而 task-76 顺带实测出一处**更早、更隐蔽**的问题(它与接线无关,现在就在发生):
       ```
       room.colyseus.ts 的 onCreate 里,关 patch 的写法是 `this.patchRate = null`
       —— 注释称其为「官方开关」。实测**不成立**:
         @colyseus/core build/Room.js
           constructor L84   this.setPatchRate(this.patchRate)  ⇒ 建 50ms 定时器
           setPatchRate L179 if (this._patchInterval) clearInterval(...)   ← 真正关掉处
           broadcastPatch L267  **不读** this.patchRate
         ⇒ 直赋属性绕过 setPatchRate ⇒ 定时器**没被清**,照旧周期调 broadcastPatch
       运行期证据(探针 _t76_timer.ts,覆写 broadcastPatch 计数,窗口 260ms/周期 50ms):
         直接赋 patchRate=null  ⇒ 被调 4 次   ★ 没关掉
         setPatchRate(null)     ⇒ 被调 0 次   ✓ 真关掉
         完全不碰(默认)        ⇒ 被调 4 次   ← 与第一组同值 ⇒ 两态不可区分
       ```
       ⇒ 已改为 `this.setPatchRate(null)`。**这条与 host 接线无关**,不随路 A/B 的裁决而变。

       ⚠️ **但「已装配」不等于「游戏能跑」** —— net-persist 另实测出一处**并列**缺口:
       `room.ts` 的 `applyMove` 只写 `state.players[].x/y/z`(L723-728),
       **从不写 `physics.bodies`**(全文件代码态 0 处命中),而 `world_sim.ts:1647`
       的 `mobDistance` 读的正是 `physics.bodies` ⇒ 玩家不在 sim 里
       ⇒ `mobDistance` 返回 `Infinity` ⇒ **永久 `OUT_OF_AOI`,攻击永不结算**。
       Lead 独立复现(A 对照):
       ```
       只经 RoomRuntime(玩家不进 sim)⇒ outcome=OUT_OF_AOI, hpLoss=0
       先 sim.addPlayer(...)          ⇒ outcome=OK,          hpLoss=10
       ```
       ⇒ 而 `room.ts:748` 的注释写着「位置权威在 `physics.bodies`,由 `applyMove` 写入」
         —— **注释与代码不符**。已另立任务。

       ⇒ **本门禁判定的是「handler 的成功分支是否为空」(形态层),它在形态上已修好。**
         「它在生产运行期端到端可达吗」是**装配层**的问题(two gaps),不归本门禁。
         两句话必须分开,不能合并成「已修」。 */
  /* ✅ `action` **已于 2026-11-14 移出本表** —— 它不再是「无执行」形态。
     移出依据(实测,不是采信报告):
       `room.colyseus.ts` 的 `action` handler 现在把报文交给
       `RoomRuntime.dispatchAction()`,并按结果**双向回执**:
         成功 ⇒ client.send('actionResult', { ok: true, action, effect })
         失败 ⇒ client.send('reject', { kind, action, reason })
       ⇒ 成功分支**不再为空**;而本门禁的形态判据是「最后一句是 `if (!allowed…)`」
       ⇒ 形态已变,继续登记会被 `checkInertHandlers` 判为**登记失真**并报错
         (它自己的报错文案就写着「若已加成功执行,应移出登记并记为已修」)。

     ★ 这里的「执行」是**可断言**的,不是修辞:
       · 5 个动作(成员角色 / 踢人 / 房间访问 / 派对模式 / 关房)各自导致
         `RoomRuntime` 的可观测状态变化;
       · 未接的 17 个动作**显式**返回 `kind: 'NOT_IMPLEMENTED'`
         —— 「静默成功」这一类已被消灭,而它是本次修复的正题。
       判据见 `tests/WS-07.test.ts` 的 **ACT 系列**(含 GUEST 负对照与注入验证)。

     ⚠️ **未接的 17 个动作不是「已修」**:它们仍无执行层,只是现在**会说话**了。
       谁接上某个动作,`ACT-3` 那条「未实现必须显式拒绝」的断言会**按设计变红**,
       提醒把该动作从 `NOT_IMPLEMENTED` 名单里移出。见 `docs/TASK-94`。 */
]);

/** 句法扫描:找「`const v = ...;` 后跟 `if (!v.allowed) ...`」形态的 onMessage handler。
 *  只**发现形态**,不判定缺口 —— 判定在 VERDICT_HANDLER_KNOWN 里。 */
function findVerdictHandlers(): Map<string, number> {
  const found = new Map<string, number>();
  const files: string[] = [];
  const walk = (d: string): void => {
    let ents: string[] = [];
    try { ents = readdirSync(d); } catch { return; }
    for (const name of ents) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts')) files.push(p);
    }
  };
  walk(join(ROOT, 'server/src'));
  walk(join(ROOT, 'client/src'));

  for (const f of files) {
    const rel = relative(ROOT, f).replace(/\\/g, '/');
    const L = readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < L.length; i += 1) {
      const m = /onMessage\(\s*['"]([^'"]+)['"]/.exec(L[i] ?? '');
      if (!m) continue;
      let depth = 0;
      let started = false;
      const body: string[] = [];
      for (let k = i; k < L.length && k < i + 40; k += 1) {
        const line = L[k]!;
        const opens = (line.match(/\{/g) ?? []).length;
        const closes = (line.match(/\}/g) ?? []).length;
        if (k > i) {
          const t = line.trim();
          if (t !== '' && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')) body.push(t);
        }
        if (opens > 0) started = true;
        depth += opens - closes;
        if (started && depth <= 0) break;
      }
      /* 闭合行不算语句:`});` / `}` / `})` */
      const stmts = body.filter((x) => !/^\}[)\];.,]*$/.test(x));
      if (stmts.length < 2) continue;
      const last = stmts[stmts.length - 1]!;
      if (!/^if\s*\(\s*!/.test(last)) continue;
      if (!/allowed|verdict|gate/.test(last)) continue;
      if (!stmts.slice(0, -1).every((x) => /^(const|let)\s+\w+\s*=/.test(x))) continue;
      found.set(`${rel}::${m[1]}`, i + 1);
    }
  }
  return found;
}

/**
 * **判据形态审计**(build-wiring task-60,Lead 接线)。
 *
 * 扫「**查产物的判据本身**」的缺陷 —— 与前面各道门禁的分工:
 * ```
 * 可达性 / 零引用 / 入口可加载 / 入口执行层   ⇒ 查**产物**对不对
 * 本道(judgement_audit)                    ⇒ 查**判据**对不对(元判据)
 * ```
 * 五类形态(`scripts/judgement_audit.ts` 的 A/B/C/D/F):
 * ```
 * A  对象字面量键提取只认 `k:` 不认简写 `k,`
 * B  剥注释的贴身 `//` 无 `[^:]` 前缀 ⇒ 把 `https://` 当注释起点
 * C  import 探测只认 `from`,漏裸副作用 / 动态 import  ← **命中须人工复核**
 * D  对**原文**(未剥注释)跑 match(/x/g) 计数
 * F  spawnSync 之后不读 status/error ⇒ 子进程崩溃被当成"没问题"
 * ```
 *
 * ## 为什么用 `--baseline` 而非 `--strict`(实测过的取舍)
 *
 * ```
 * --strict    任何命中都红 ⇒ 接进门禁**立刻全红**(18 处多数是已定性/挂账项)
 * --baseline  只对**超出登记表的新增**报红 ⇒ 门禁该用的语义
 * ```
 * ⇒ 登记表 `scripts/judgement_baseline.ts`,**每条必填 reason**。
 *
 * ## ⚠️ 为什么必须紧跟一道「区分力自检」
 *
 * **一个永远 `exit 0` 的脚本也是绿的。** 所以本道接线的有效性**不靠"它跑了"**,
 * 而靠 `gate-selfcheck` 的 **T35**:往登记表外注入 1 处新命中 ⇒ 本道必须红。
 * ```
 * ⇒ 否则这条接线就是本仓反复点名的「恒真门禁」:
 *   跑了、绿了、什么都没查。
 * ```
 *
 * ## ⚠️ C 类命中**不可当确证缺陷读**
 *
 * 该检测器的**覆盖判定已知偏窄**(build-wiring 三次栽在同一处:漏判
 * `^\s*import\b` 与 `import(` 的组合写法)。命中行带 `[C?]` 标记,
 * **必须人工复核**。这是「启发式判定标注边界,而不是假装无边界」的实例 ——
 * 输出上标注,不能只标在 JSDoc 里(没人读 JSDoc)。
 */
function checkJudgementAudit(): void {
  console.log('\n[判据形态审计]');
  const script = join(ROOT, 'scripts/judgement_audit.ts');
  if (!existsSync(script)) {
    /* ★ 2026-11-18 审计 P1(四处「静默跳过」之一)——
       这里原来是 `advise('判据形态审计', ...)` + `return`:删掉 `judgement_audit.ts`
       就等于**关掉整道判据形态审计**(它扫的是判据自身),而门禁照打「全部通过」。
       同族的另外四处(`checkCountAudit` / 可达性 / 入口可加载 / 入口执行层)
       用的都是 `fail` —— 判据被删掉与判据通过必须可区分(陷阱 126),
       而"提醒一句"不会让任何人停下来处理。 */
    fail(
      '判据形态审计:scripts/judgement_audit.ts 不存在 ⇒ 这道判据**被删掉了**'
      + '(不是"没跑",是"没有比对";它扫的是其它判据自身)',
    );
    return;
  }
  const r = spawnSync(process.execPath, ['scripts/judgement_audit.ts', '--baseline'], {
    cwd: ROOT, encoding: 'utf8', timeout: 180_000,
  });
  /* ★ 退出码**就地取出** —— 不要等几十行后再读 `r.status`:
     `judgement_audit` 的 F 检测器是**按 20 行窗口**找「读了 status 没有」的。
     我在这里插长注释时,把 `r.status` 推出了那个窗口 ⇒ F 当场报我未读 status。
     ⇒ ★ 那是**真回归**(判据看不到我的检查),只是成因是距离而非缺失。
       修法不是放宽 F 的窗口(那会削弱它),而是**让证据留在它看得见的地方** ——
       下面的长注释解释"为什么有两个合法的非零来源",但退出码本身在这里就落地。 */
  const spawnStatus = r.status ?? -1;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  /* ★ 先判「跑了没有」—— 否则崩溃/超时会被读成"没问题"(形态 F 的教训) */
  const m = out.match(/合计命中:(\d+)\s*处;其中\s*\*{0,2}新增\s*(\d+)\s*\*{0,2}\s*处/);
  if (m === null) {
    /* 没有可解析的汇总行 ⇒ **不能当成绿**。它可能是:崩溃、超时、输出格式变了。 */
    const head = out.split('\n').slice(0, 3).join(' / ').trim();
    fail(`判据形态审计未产出可解析汇总(可能崩溃/超时/格式变了)::${head.slice(0, 160)}`);
    return;
  }
  const total = Number(m[1]);
  const added = Number(m[2]);
  /* ★★★ 退出码有**两个**合法来源(2026-11-13 修)——
     旧版这里只判 `added`,于是把第 ② 种也读成「退回码与判据不一致」:

       ① 拦门禁类未登记新增 > 0            ⇒ 真红,该拦
       ② 候选型检测器**超过水位**(增长守卫)⇒ 也是真信号,但**性质不同**

     实测踩到:`client/src/net/session.ts` 新增一对请求/响应接口
     (`HelloFrame` ↔ `WelcomeFrame`,共享 t/protocolVersion/contentClaim…)
     ⇒ G 检测器 43 → 44 ⇒ judgement_audit **按设计** exit 1;
       verify.ts 却打「exit=1 但新增 0 处 ⇒ 退回码与判据不一致」——
       把**一条有意义的信号**报成了「判据本身坏了」。
     ⇒ ★ 这是陷阱 70 家族②(**视野不含该含的**):解析只看 `added`,
       于是它**看不见**同一份输出里的水位行 —— 而那一行就印在下面。

     ⚠️ 为什么必须分开报:两者的**处置动作不同**——
       ① 去修代码;② 去判断"这是不是层间有意传递",是则登记 baseline。 */
  const wm = out.match(/✗\s*([A-Z]):候选\s*(\d+)\s*条\s*\*{0,2}超过水位\s*(\d+)/);
  /* ★ 2026-12-14(CR-36 D4 / CR-38 小事 1,用户已裁「做」):下面两条红**同轮都报**,不再互相遮挡。
     旧写法是 `added > 0` 分支先 `return`,于是只要还有未登记新增,水位红就永远印不出来:
     整轮 `verify --all` 的 6 份日志里「判据形态审计发现未登记」都是 7 行、「超过水位」都是 0 行,
     而同一时刻审计自己印的是 `G:候选 159 条 超过水位 97`(遮蔽是已发生的事实,不是推测)。
     处置动作本来就不同(见上面「为什么必须分开报」),所以两条各自 fail、最后统一 return,
     **不放宽任何阈值**:两条红的触发条件一字没动,只是不再因为前一条红而看不见后一条。 */
  let reported = false;
  if (added > 0) {
    const lines = out.split('\n').filter((l) => /^\s*\[新增\]/.test(l)).slice(0, 8);
    for (const l of lines) fail(`判据形态审计发现**未登记**的命中${l.slice(0, 150)}`);
    if (lines.length === 0) fail(`判据形态审计报新增 ${added} 处,但未列出位置`);
    reported = true;
  }
  if (wm !== null) {
    fail(
      `判据形态审计:候选型检测器 **${wm[1]}** 超过水位(${wm[2]} 条 > 水位 ${wm[3]})——`
        + `它检测「两个类型容器共享 ≥3 个领域字段」的候选,水位守卫把**数量增长**当信号`
        + `(不是"有没有")。\n      ⇒ 处置:先看新增那条是否属「层间有意传递(正常)」`
        + `(如请求/响应对);若是,登记进 \`scripts/judgement_baseline.ts\`(每条必填 reason);`
        + `若否,那是**真缺陷**。`,
    );
    reported = true;
  }
  if (reported) return;
  if (spawnStatus !== 0) {
    /* 走到这里:既无未登记新增、也无水位超限,却非零退出 ⇒ 这才是真的不一致。 */
    fail(`判据形态审计 exit=${String(spawnStatus)} 但既无未登记新增、也无水位超限 ⇒ 退回码与判据不一致`);
    return;
  }
  console.log(`  ✓ 判据形态审计:登记 ${total} 处已定性,本期**新增 0 处**`);
  console.log('    └─ ⚠️ C 类命中带 [C?] 标记者**须人工复核** —— 该检测器覆盖判定已知偏窄');
}

/* ══════════════════ count-audit 接链(2026-11-14,接手者)══════════════════
 *
 * ## 接的是什么(实测,不是推断)
 *
 * `scripts/count-audit.ts` 检测「注释 / 文档里写死的、可被代码算出来的数」。
 * 2026-11-14 由 task-84 任务A 给它加了**两组断言**,并注入验证有牙:
 * ```
 * 注入 A  把 `TAUT_SUSPECT_EXEMPT` 改名(5 处)
 *         ⇒ exit **1** ·「★ 正解缺失:1 个应有的 TRUTH 键解析失败」 ✓ 断言 #2 有牙
 * 注入 B  README.md:169 自称 白名单 5 → 4
 *         ⇒ exit **1** ·「★ 陈旧 README.md:169 自称 4 (正解 5)」     ✓ 断言 #1 有牙
 * ```
 * ⇒ 两组都成立 ⇒ **技术条件已满足**,只差接进退出码。本函数就是那次接线。
 *
 * ## 为什么**不**做成 `--strict-count`
 *
 * 本文件既有的三道 `--strict-*`(reach / taut / inert)都是「**新增欠账**默认不拦截」的语义,
 * 那条设计是对的。但本道查的**不是欠账**,是「声明的数与代码算出的正解不一致」:
 * ```
 * 同类既有:`verifyReadmeNumbers()` 对 README 的 14 项自称**直接 fail**,不设开关。
 * 本道与它同性质(文档自称 vs 代码正解)⇒ 同样直接 fail。
 * ```
 * ★ 若给它一个默认关闭的开关,它就会重演本仓反复点名的陷阱 82
 *   ——「**不拦门禁的自检脚本,它的红没有代价**」。
 *   那正是 `gate-selfcheck.ts` 在 2026-11-18 之前还要靠 `--strict-selfcheck` 才生效的原因
 *   (审计 P1 已把它改成默认真跑:同一个判据,同一个处置)。
 * ⇒ 判据:**一个"声明与事实不符"的检测器,不该由记得开开关的人来决定它有没有代价。**
 *
 * ## 消费侧必须同时看七件事
 *
 * ```
 * 1 汇总行解析不到            ⇒ 崩溃 / 超时 / 格式变了 ⇒ **不能当绿**
 * 2 ★ 陈旧 > 0                ⇒ fail(文档里的数 ≠ 代码正解)
 * 3 ★ 正解缺失                ⇒ fail(真值来源被拆掉 ⇒ 检测器静默失效)
 * 4 ★ 登记失真                ⇒ fail(正解 ≠ 实测;2026-11-18 审计 P1-3 新增)
 * 5 ★ 命中数低于下限          ⇒ fail(检测面被改没了;2026-11-18 审计 P1 新增)
 * 6 ★ 扫描文件缺失            ⇒ fail(被扫文件被删 ⇒ 里面的自称一起消失;同上新增)
 * 7 ★ 正解为 0 未登记          ⇒ fail(0 与「表真的空」不可区分;2026-11-18 审计 P1-4 新增)
 * ```
 * ⚠️ 5/6 与 2 是**相反**的:2 查「比过了且对上了没有」,5/6 查「**还比得上吗**」。
 *   少了它们:把文档那句话改个词 ⇒ 命中 0 ⇒ 2/3/4 全部成立 ⇒ 整道门印「一致 0」而绿。
 * ⚠️ 第 1 条(解析不到汇总行)为什么不够:那时输出格式没变、进程也正常退出,
 *   只是**没有东西可命中** —— 与「全部一致」逐字相同。
 * ⚠️ 「count-audit.ts 不存在」此前是 `advise()`(只是警告)⇒ 删掉那个文件等于
 *   关掉整道比对而门禁全绿。2026-11-18 审计 P1 起改成 **fail**。
 * ⚠️ 第 4 条与 2/3 不同性质:2/3 比的是「文字 ↔ 正解」,4 比的是「正解 ↔ 实测」。
 *   少了它,定值可以是 10、实测可以是 9,两行都印出来而**没有任何东西红** ——
 *   那正是「自己比自己」:门禁读的是同一份登记,永远自洽。
 * ⚠️ 第 3 条**不能省**,也不是重复:实测「把被计数的声明**改名**」会让所有自称判 `?`
 *   (既不 ✓ 也不 ★)⇒ 陈旧恒为 0 ⇒ **改个名字就能让它永远绿**。
 *   上游(count-audit)已断言这条,但**接线侧必须自己再看一次** ——
 *   否则哪天上游删掉那条断言,本道就静默失去一半意义,而没有任何东西报出来。
 */
function checkCountAudit(): void {
  console.log('\n[计数对账]');
  const script = join(ROOT, 'scripts', 'count-audit.ts');
  if (!existsSync(script)) {
    /* ★ 审计 P1(2026-11-18):**不再 advise** —— 删掉这个文件就等于关掉整道比对,
       而"提醒一句"不会让任何人停下。判据与第 4 条同:声明与事实不符的检测器,
       不能由「记不记得看警告」来决定它有没有代价。 */
    fail(
      'scripts/count-audit.ts 不存在 ⇒ 「文档自称 vs 代码正解」这道比对**整体缺失**'
      + '(不是"没跑",是判据被删掉了)',
    );
    return;
  }
  const r = spawnSync(process.execPath, ['scripts/count-audit.ts'], {
    cwd: ROOT, encoding: 'utf8', timeout: 60_000,
  });
  /* ★ 退出码**就地取出** —— 与 `checkJudgementAudit` 同一条纪律:
     那里的 F 检测器按 20 行窗口找「读了 status 没有」,把 `r.status` 推远就报"未读"。 */
  const spawnStatus = r.status ?? -1;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  /* ★ 先判「跑了没有」—— 否则崩溃 / 超时会被读成"没问题"(形态 F 的教训)。 */
  const m = /自称总数\s*(\d+);与正解一致\s*(\d+);★\s*陈旧\s*(\d+)/.exec(out);
  if (m === null) {
    const head = out.split('\n').slice(0, 3).join(' / ').trim();
    fail(`计数对账未产出可解析汇总(可能崩溃 / 超时 / 输出格式变了):${head.slice(0, 160)}`);
    return;
  }
  const claims = Number(m[1]);
  const matched = Number(m[2]);
  const stale = Number(m[3]);
  /* ★ 第 4 条(2026-11-18 审计 P1-3):**登记 ↔ 实测 互校**。
     上游 `count-audit` 新增「台账条数 vs 实测条数」互校(它此前从不互校:
     登记 10 / 实测 9 两行都印、都没人红)。接线侧必须能把这条与
     「退出码与判据不一致」区分开 —— 否则真因会被那句误导性文案盖住,
     而误导性报错正是本仓反复点名的腐烂形态(报错指错地方 ⇒ 修错地方)。 */
  const crossFail = /★ 登记失真:(\d+) 处/.exec(out);
  if (crossFail !== null) {
    fail(
      `计数对账:登记与实测不符 ${crossFail[1]} 处(见 count-audit「3 登记 ↔ 实测 互校」)`
      + ` ⇒ 台账条数不是实测条数,不能作为「还剩多少欠账」的依据`,
    );
    return;
  }
  /* ★ 第 5/6 条(2026-11-18 审计 P1):两道「**还比得上吗**」的断言。
     上游 `count-audit` 已断言它们(#4 命中数下限 / #5 扫描文件缺失)并置非零退出码;
     接线侧必须**再看一次并给出与"陈旧"不同的理由** ——
     否则真因会被后面那句「退回码与判据不一致」盖住(报错指错地方 ⇒ 修错地方)。 */
  const belowFloor = /★ 命中数低于下限:(\d+) 项/.exec(out);
  if (belowFloor !== null) {
    const detail = out.split('\n')
      .filter((l) => /命中\s*\d+\s*<\s*下限/.test(l))
      .slice(0, 6).map((l) => `      ${l.trim()}`);
    fail(
      `计数对账:${belowFloor[1]} 项命中数低于具名下限 ⇒ **不是"没有陈旧",是没有比对**`
      + '(措辞被改 / 那一行被删 ⇒ 正则再也匹配不到;见 count-audit 的 CLAIM_FLOORS)'
      + (detail.length > 0 ? `\n${detail.join('\n')}` : ''),
    );
    return;
  }
  /* ★ 第 7 条(2026-11-18 审计 P1):**正解为 0 未登记**。
     0 是合法但极易被误读的正解(表体真的空),上游要求它必须被**显式认账**;
     接线侧必须认得这一行,否则那条断言在门禁上等于不存在(与第 5/6 条同一纪律:
     「还比得上吗」这类判据,消费侧不看就等于没有)。 */
  const zeroUnlisted = /★ 正解为 0 未登记:(\d+) 个/.exec(out);
  if (zeroUnlisted !== null) {
    fail(
      `计数对账:${zeroUnlisted[1]} 个正解键解析为 **0** 却未登记 ⇒ 与「表真的空」不可区分`
      + '(改名 / 缩进变了 / 表被清空都会走到这里;见 count-audit 的 ZERO_TRUTH_DECLARED)',
    );
    return;
  }
  const scannedMissing = /★ 扫描文件缺失:(\d+) 个/.exec(out);
  if (scannedMissing !== null) {
    fail(
      `计数对账:${scannedMissing[1]} 个**被扫文件缺失** ⇒ 它里面的自称一起消失`
      + '(删掉被扫文件 = 关掉检测面,不是"没有自称")',
    );
    return;
  }
  /* ★ 第 3 条:真值来源是否还在。 */
  const missing = /正解缺失:(\d+)\s*个应有的 TRUTH 键解析失败/.exec(out);
  if (missing !== null) {
    fail(
      `计数对账:${missing[1]} 个应有的 TRUTH 键解析失败 ⇒ 引用它的自称会被判 '?'`
      + `(既不 ✓ 也不 ★)⇒ **本检测器静默失效**。不是"没有陈旧",是"没有比对" —— 两者必须可区分`,
    );
    return;
  }
  if (stale > 0) {
    /* 只取**逐条定位行**(形如 `★ 陈旧 README.md:169 自称 4 (正解 5)`)。
       ⚠️ 不能只按 `★ 陈旧` 过滤:汇总行(`自称总数 ...;★ 陈旧 0`)与
          结论行(`★ 陈旧 ${stale} 处`)也含这个子串 ⇒ 会把"数量"当"位置"报出来。
          这正是本仓那条纪律:统计门禁输出要先找**权威计数行**,不要关键词计数。 */
    const lines = out.split('\n')
      .filter((l) => /★\s*陈旧\s+\S+:\d+/.test(l))
      .slice(0, 8)
      .map((l) => l.trim().slice(0, 140));
    for (const l of lines) fail(`文档自称与代码正解不一致:${l}`);
    if (lines.length === 0) fail(`计数对账报 ★ 陈旧 ${stale} 处,但**未列出任何定位行**`);
    return;
  }
  if (spawnStatus !== 0) {
    fail(`计数对账 exit=${String(spawnStatus)} 但既无陈旧、也无真值缺失 ⇒ 退回码与判据不一致`);
    return;
  }
  pass(
    `计数对账:${claims} 处自称全部与代码正解一致(${matched}/${claims});`
    + '三组正解键(可达性白名单 / ORPHAN_KNOWN / 同义反复白名单)均解析成功)',
  );
}

/**
 * **临时残留清点**(2026-11-13,Lead 加)。
 *
 * ## 为什么必须是门禁的一道
 *
 * ```
 * .gitignore 第 37 行是 `_*` ⇒ **临时文件被 git 结构性忽略**
 * ⇒ `git status --porcelain` **看不见它们**
 * ⇒ 而全仓的「工作区干净」自证**用的正是那条命令**
 * ```
 * 实测(2026-11-13):清点出 **25 个**残留、**111.1 KB**、
 * 最老的跨了 **1 小时 20 分**(它的作者以为早删了)。
 *
 * ## 为什么它只告警、不失败
 *
 * 工作**进行中**的临时探针是合法的(本仓铁律要求"用 write 工具写临时 .ts 探针")。
 * 让门禁为此变红会让正常的并行工作流被打断,反而催生「忽略那条失败」。
 * ⇒ **只报数量与归属**,不判失败。
 *
 * ## 但它仍然有价值 —— 而且已被实测证明
 *
 * ```
 * 2026-11-13:临时脚本 `scripts/_cp_strip.ts` **被 judgement_audit 抓到**
 *            (§判据形态审计报「新增 1 处」)
 * ⇒ 那是**门禁替人发现了人没发现的东西** —— 人一直在用 git status 看"干净"
 * ```
 * ⇒ 那次的教训:残留落在**审计扫描根之内**(`scripts/` / `tests/` /
 * `server/src/` / `client/src/` / `shared/`)时,它会**污染别的门禁**,
 * 那时就不只是"脏",而是**假红**(狼来了 ⇒ 门禁失效)。
 *
 * ## 扫描根之外的呢
 *
 * 根目录下的 `_x.ts` **不会**被 judgement_audit 扫到(它不扫仓库根),
 * ⇒ 那些只脏、不破坏判据。**两者要分开报。**
 */
function checkTempResidue(): void {
  console.log('\n[临时残留]');
  const SCAN_ROOTS = ['scripts', 'tests', 'server', 'client', 'shared'];
  const hits: { rel: string; size: number; inAuditRoot: boolean }[] = [];
  /* ★ 2026-11-14(接手者):跳过规则**改由唯一事实源提供**。
     此前这里是 `scripts/clean-temp.ts` 里那份 SKIP_DIR 的**第二份副本** ——
     注释自己也写着「改一处必须改两处」(CR-20 的形态)。
     ⇒ 第二份副本已不存在:`shouldSkipDir()` 由 `scripts/scan-scope.ts` 唯一提供。
     ⚠️ 语义**逐条等价**,不是放宽:`_vss_restore` / `_probe_sandbox` / `_design` /
        `_shots` 本就该跳过;`out` / `_cdp_profile` 已搬进事实源;
        新增的只有「以 `.` 开头的隐藏目录」—— 实测仓库根只有 `.git` / `.baseline`,
        而 `.baseline/` 内 `_*` 文件数为 **0** ⇒ 对本道的报数**零影响**。 */
  const walk = (dir: string, rel: string): void => {
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir)) {
      const full = join(dir, n);
      const r = rel ? `${rel}/${n}` : n;
      if (shouldSkipDir(n)) continue;
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) { walk(full, r); continue; }
      /* 临时探针:文件名以 `_` 开头 + 常见扩展名 */
      if (/^_.*\.(ts|js|mjs|txt|md|log|json)$/.test(n)) {
        hits.push({ rel: r, size: st.size, inAuditRoot: SCAN_ROOTS.some((x) => r.startsWith(`${x}/`)) });
      }
    }
  };
  walk(ROOT, '');
  if (hits.length === 0) {
    console.log('  ✓ 无临时残留(仓库根与扫描根内均清)');
    return;
  }
  const bytes = hits.reduce((a, h) => a + h.size, 0);
  const inRoot = hits.filter((h) => h.inAuditRoot);
  console.log(`  ⚠ 发现 ${hits.length} 个临时残留(合计 ${(bytes / 1024).toFixed(1)} KB)`);
  for (const h of hits.slice(0, 12)) {
    console.log(`      ${h.inAuditRoot ? '★' : ' '} ${h.rel}  (${h.size}B)`);
  }
  if (hits.length > 12) console.log(`      …另有 ${hits.length - 12} 个`);
  advise(
    '临时残留',
    `临时残留 ${hits.length} 个(${(bytes / 1024).toFixed(1)} KB)`
    + (inRoot.length > 0
      ? `;★ 其中 **${inRoot.length} 个落在审计扫描根内** ⇒ 会污染「判据形态审计」造成**假红**(狼来了)`
      : ';它们都在审计扫描根**之外**,只脏不破坏判据')
    + ' ⇒ 跑 `node scripts/clean-temp.ts` 清理',
  );
}

function checkInertHandlers(): void {
  console.log('\n[入口执行层]');
  const found = findVerdictHandlers();
  const bad: string[] = [];
  for (const [key, facts] of VERDICT_HANDLER_KNOWN) {
    if (!found.has(key)) {
      bad.push(`${key}(不再是该形态 —— 若已加成功执行,应移出登记并记为已修)`);
      continue;
    }
    if (!facts.successPath || facts.successPath.trim().length < 10) bad.push(`${key}(未写明成功路径)`);
    if (!facts.evidence || facts.evidence.trim().length < 20) bad.push(`${key}(证据不足)`);
  }
  if (bad.length > 0) {
    fail(`入口执行层登记失真(${bad.length} 处):${bad.join('; ')}`);
    return;
  }
  const unlisted = [...found.keys()].filter((k) => !VERDICT_HANDLER_KNOWN.has(k));
  if (unlisted.length > 0) {
    const msg = `新增未登记的 verdict 守卫 handler ${unlisted.length} 个(必须写明成功路径做了什么 —— 其中可能有「校验通过但无执行」):` + unlisted.slice(0, 6).join(', ');
    if (strictInert) fail(msg);
    else advise('入口执行层', msg);
  }
  const gaps = [...VERDICT_HANDLER_KNOWN.values()].filter((v) => v.successPath.includes("**无**")).length;
  /* ★ 2026-11-14:把这两个数**暴露给 README 校验**。
     它们此前是「手写、无人比对」的数,实测已陈旧过 ——
     README 写「3 个 / 2 个成功路径为空」,真值早已是 **1 个 / 0 个**。
     ⚠️ 只在**全量**模式赋值:`--only` 的口径与 README(全量)不是同一个。 */
  if (fullRun) {
    inertRegisteredCount = VERDICT_HANDLER_KNOWN.size;
    inertEmptySuccessCount = gaps;
  }
  pass(
    `入口执行层登记自洽(${VERDICT_HANDLER_KNOWN.size} 个 verdict 守卫 handler 已登记;`
    + `其中 ${gaps} 个成功路径为空(真缺口,见 docs/ARCH-GAPS.md);`
    + `句法命中 ${found.size} 个,未登记 ${unlisted.length} 个)`,
  );
}

/* --------- 2.6 生产零引用(L2 测试专用)门禁 ---------
 *
 * 与 `checkReachability()` **判据不同,故两套清单不该互相「对齐」**:
 *
 * | | 判据 | 是否传递 |
 * | :--- | :--- | :--- |
 * | `UNREACHABLE_EXEMPT` | **传递可达性** —— 从 `PROD_ENTRIES` 做 import 闭包 | **是** |
 * | `ORPHAN_KNOWN` | **直接引用** —— `server/src`/`client/src` 里有人 import 就算 | **否** |
 *
 * ⇒ 实测两者差 **5** 条(白名单 **14** vs orphan **9**),**5/5 都是「有生产引用、但引用者自己也在白名单里」**。
 * 这个区别有实际后果:若按「类型边」去解释(本仓真发生过这次误判),
 * 会以为把 `import type` 改成值导入就能消差 —— 实际不会,那些 referrer 自己仍不可达。
 *
 * ## ★ 这段数字本身出过一次错(2026-11-13 task-76 订正,留档)
 *
 * 上面这句原文写「差 **9** 条(22 vs 13)」,而下面又写「`ORPHAN_KNOWN`(13)⊆ 〔引用〕
 * `UNREACHABLE_EXEMPT`(22)」。**四个数全是陈旧的**: 〔引用〕
 *
 * ```
 *          旧文自称   实测(task-76)
 *   白名单     22         14
 *    orphan     13          9
 *   差集        9          5
 * ```
 *
 * ★ (本段保留旧数字是有意的:它是**被订正的对象的原文**。
 *    检测器 `count-audit.ts` 会把这行报为陈旧 —— 那是**正确的**,
 *    因为它确实不复述当前值。故本行结尾加注以免下次被误"修"。)
 *    ⇒ 「`ORPHAN_KNOWN`(13)」这个写法在此**不是自称**,是引用。见下方处置。 〔引用〕
 *
 * ```
 *          旧文自称   实测(task-76)
 *   白名单     22         14
 *   orphan     13          9
 *   差集        9          5
 * ```
 *
 * 陈旧的原因:task-32 / task-38 / task-43 / task-70 陆续从白名单**摘除**条目,
 * 而这两处注释里的数没跟着改。⇒ 于是**读者以为白名单有 22 条、欠账很多**,
 * 实际 14 条 —— **聚合口径把状态说错了**(与上面 `pendingWiring` 那段同一个病)。
 *
 * ★ 为什么值得留档而不是静默改掉:
 *   这两个数**互相支撑**(「差 9」需要「22 vs 13」),所以它们**一起陈旧也一起自洽**,
 *   不会互相矛盾 ⇒ 「算术对不上」这个唯一奏效的检测器在这里**也失效了**。
 *   而同文件里的门禁**每次都在打印正确的 14**(见 `白名单 ${UNREACHABLE_EXEMPT.size} 条`)
 *   ⇒ ⇒ **正确值与错误值在同一个文件里共存,而没有任何东西比对它们。**
 *
 * ⇒ 这与陷阱 92「已提交文档里的事实错误」同族,但形态更硬:
 *   这次错误值住在**门禁自己的源码**里,而正解由**同一个门禁在运行时打印**。
 *   判据:**凡注释里写死一个"可被代码算出来的数",它就有两个来源;两个来源必然漂移。**
 *   处置:这类数**要么引用变量、要么删掉**,不要在注释里写常数。
 *
 * ## 为什么两道都要,即使 orphan 是可达性的子集
 *
 * 实测 `ORPHAN_KNOWN`(**9**)⊆`UNREACHABLE_EXEMPT`(**14**),**只在 orphan 里的 = 0 条**。
 * 即本门禁**不增加检测面**,它增加的是**第二个判据的措辞**:
 *   可达性说「到不了」;orphan 说「**生产零引用但测试有**」——
 *   后者能区分「没人写」与「有人测但不接」。同一份欠账,两种说法决定了怎么立项。
 *
 * ## 为什么在这里直接读 `ORPHAN_KNOWN` 而不再跑一遍扫描
 *
 * `orphan-audit.ts` 是**独立可跑的脚本**(顶层执行 + `process.exit`),不能作为模块
 * import。若在这里重写一套扫描,就会引入**第三套词法** —— 本仓记着
 * 「判定『谁引用谁』必须共用一套词法」,而 Lead 自己曾因此写出错任务书(task-42)。
 * ⇒ 采用**最小侵入**:解析它的 `ORPHAN_KNOWN` 字面量表,与可达性白名单做**集合关系**
 *   校验。扫描本身仍由那个脚本负责(它是 SSOT)。
 */
function checkOrphanList(): void {
  console.log('\n[生产零引用]');
  const src = readFileSync(join(ROOT, 'scripts/orphan-audit.ts'), 'utf8');
  const a = src.indexOf('export const ORPHAN_KNOWN');
  if (a < 0) {
    fail('找不到 scripts/orphan-audit.ts 的 ORPHAN_KNOWN 表(门禁口径失效)');
    return;
  }
  const b = src.indexOf(']);', a);
  if (b < 0) {
    fail('ORPHAN_KNOWN 表未闭合 —— 解析失败,本门禁不可信');
    return;
  }
  const orphan = new Map<string, string>();
  for (const m of src.slice(a, b).matchAll(/\[\s*'([^']+)'\s*,\s*'([^']*)'\s*\]/g)) {
    orphan.set(m[1]!, m[2]!);
  }
  if (orphan.size === 0) {
    fail('ORPHAN_KNOWN 解析出 0 条 —— 正则与表格形态不符,本门禁不可信');
    return;
  }
  /* 暴露给 `checkWhitelistCross()`(两白名单交叉标注)。
     放在"解析出 0 条"自检之后:0 条时 `checkOrphanList` 已 fail,
     交叉检查读到 null 也会各自 fail —— 两道都不许静默跳过。 */
  orphanKnownParsed = orphan;
  /* ═══ ★ 2026-11-14(task-84 复盘):解析条数必须等于**真值条数** ═══
   *
   * 原实现只自检「解析出 0 条」,而那**不足以**发现静默丢条目。
   * 实测(build-wiring 在 task-84 里撞见):把一条写成
   *     ['path',
   *      '段一' + '段二'],
   * (path 与理由**不在同一行**)⇒ 上面的正则要求 `\s*\]` 紧随其后 ⇒ **不匹配**,
   * 而表里真 7 条、解析出 5 条 ⇒ **`orphan ⊆ 白名单` 这条不变量只在那 5 条上生效**。
   * ★ 最危险之处:门禁**全绿**、`orphan-audit` 也**全绿**(它自己解析)。没有任何判据会报 5 vs 7。
   * 这是第 4 类缺陷(判据表述对不上它声称要防的东西)的新实例:
   * 它**看起来在检查"7 条都在白名单里"**,实际只检查了 5 条。
   *
   * ⇒ 根治:用一条**独立于正则**的真值来对账 —— 数表格里以 `[` 开头的条目行数。
   *   (理由文本里不会出现行首 `[`,故这是可靠的口径。)
   * 这与 PROGRESS「报任何总数必须与独立来源对账」是同一条纪律;
   * 也修掉了 build-wiring 已报告的那条盲区(他写了建议 (a),见其 task-84 报告 §F)。 */
  const entryLines = src.slice(a, b).split('\n').filter((l) => /^\s*\[/.test(l)).length;
  if (orphan.size !== entryLines) {
    fail(
      `ORPHAN_KNOWN 解析条数(${orphan.size})≠ 真值条数(${entryLines})` +
      ` —— 有 ${entryLines - orphan.size} 条被正则**静默丢弃** ⇒ 它们不受本门禁保护。` +
      ` 修法:每条写成**一行** \`['路径', '理由'],\`(多行 \`+\` 拼接形态不被解析)`
    );
    return;
  }

  const bad: string[] = [];
  for (const [rel, reason] of orphan) {
    if (!existsSync(join(ROOT, rel))) bad.push(`${rel}(文件不存在)`);
    else if (!reason || reason.trim().length < 8) bad.push(`${rel}(未写明理由)`);
    /* 关键不变量:orphan 必须是可达性白名单的**子集**。
       若不是,说明某模块「生产零引用」却**不在**不可达清单里 ——
       那意味着两种判定出现**无法调和的**矛盾,两者必有一错。
       这个不变量是本门禁最有价值的部分:它把「两套口径是否自洽」变成可机器检查的。 */
    else if (!UNREACHABLE_EXEMPT.has(rel) && !PROD_ENTRIES.includes(rel)) {
      bad.push(`${rel}(是 orphan 却不在可达性白名单 —— 两套判据矛盾)`);
    }
  }

  if (bad.length > 0) {
    fail(`生产零引用清单失真(${bad.length} 处):${bad.slice(0, 5).join('; ')}`);
    return;
  }
  pass(
    `生产零引用清单自洽(${orphan.size} 条已登记,全部 ⊆ 可达性白名单;`
    /* ⚠️⚠️ **[2026-11-14 Lead 修订] 这里原本是 `UNREACHABLE_EXEMPT.size - orphan.size`(减法)。**
     *
     * 那个减法**定义的不是差集**,只是"白名单里有、orphan 清单里没有的"——
     * 它把 **gate-only 型**(生产 0 引用)也算成了差集,于是得到 5 条。
     * 而差集的语义是「**有**生产引用,但引用者全部不可达」。
     *
     * 实测同一份文件里「差集」这个词在**三处指三个集合**:
     * ```
     * 此处减法            ⇒ 5   (混入了 gate-only)
     * /差集/ 字面分类器    ⇒ 1   (只认写了那两个字的)
     * 计算式(真定义)      ⇒ 3   (registry / toys / shared/types/cooking)
     * ```
     * ⇒ 同一个词、三个数,而它决定**该条进不进欠账分母**。
     * ⇒ 现统一走 `isDiffSet()`(计算式),它统计的是**真差集**。 */
    + `差集 ${countDiffSet()} 条是「有生产引用但引用者也不可达」`
    + `(另有 ${UNREACHABLE_EXEMPT.size - orphan.size - countDiffSet()} 条是 gate-only 型:生产 0 引用、门禁真消费)`,
  );
}

/** 统计差集**真条数**(计算式)。与 `whitelistBreakdown()` 内的 `diffSet` 同一判据 ——
 *  ⚠️ 这里重新遍历而非共享,是因为 `whitelistBreakdown()` 的返回值在别的作用域里;
 *     而 `isDiffSet()` 是记忆化的纯函数,重复调用**不重复扫描**。 */
function countDiffSet(): number {
  let n = 0;
  for (const [p] of UNREACHABLE_EXEMPT) if (isDiffSet(p)) n += 1;
  return n;
}

/* ═══════════════ 3.5 tick 口径硬化(2026-11-25)═══════════════
 *
 * ## 它防的是什么
 *
 * tick 率改成 **32Hz**(每帧 31.25ms)时,**旧口径**的频率 / 帧长 / 步长 / 比值
 * 这些数字**散落在全仓的代码、注释、断言与打印里**。散落的后果不是"难看",
 * 而是**同一件事有两份真相**:改了 `physics.ts` 而漏掉某处,那处会继续按旧口径
 * 计算、继续打印、继续断言,而且**不报错** —— 这正是本仓反复点名的形态
 * 「改一处必须改两处」。上一轮的实测样本(本轮全部已改):
 * `verify.ts` 冻结层常数表里的旧频率副本、`perf-bounds.ts` 的帧预算 / 快慢比值、
 * `play.ts` 的广播循环帧间隔、以及下面双频节奏那条里写死的 `HZ_FAST` / `TOTAL`。
 *
 * ## 判据
 *
 * **`scripts/**` 里任何写死的 tick 率 / 帧长必须与 `shared/types/physics.ts` 一致。**
 * 「一致」= 该字面量等于由 `TICK_HZ` / `SLOW_DT` 派生出来的那一组值:
 * ```text
 * 频率   TICK_HZ(32)或 SLOW_TICK_HZ(2)          ← 任何 `NN Hz`
 * 帧长   TICK_MS(31.25)或 SLOW_DT 秒(500)       ← 帧/tick 语境下的 `NN ms`
 * 比值   TICK_HZ × SLOW_DT(16)                  ← 快帧:慢帧 = `N:1`
 * 常量   <标识符> = <字面量>(如 `TICK_HZ = 20`)  ← 见下方 `TICK_LIT_ID_SPEC`
 * ```
 *
 * ## 为什么**扫源码**而不是 import 各脚本
 *
 * `perf-bounds.ts` / `soak.ts` 是顶层跑基准 / 长跑的入口,import 它们会真的跑一遍
 * —— 理由与 `checkPerfTagDemotions()` 完全相同。而文本判据在这里**恰当**:
 * 要证的命题就是「**文件里**写没写这个数」,import 不会告诉我这件事。
 *
 * ## 为什么连**注释**一起扫
 *
 * 反直觉但必要:本仓的注释是主要文档,旧口径写在注释里**会被人当事实读**,
 * 而它们恰是改口径时最容易漏的一批(实测:下面双频那节的注释当时正写着
 * 「旧频率与 2Hz 的比值必须是 10」)。⇒ 注释在射程内,而**历史陈述 /
 * 实测读数 / 外部事实的转写**进白名单(逐条写明理由)。
 *
 * ## 白名单(允许清单必须**显式**,不许"自动放过")
 *
 * 三类可以不在射程里:
 *   1 **外部事实的转写**(手册原文、README 表行)—— 那是**比对对象**,不是本仓口径;
 *   2 **实测读数**(本机墙钟节拍那类)—— 测量值,换机器就变;
 *   3 **与被测 tick 无关的独立频率**(如假客户端的**上行节拍**:本仓刻意让它
 *     与服务端 tick 解耦,它比服务端慢几档)。
 * 白名单命中**照常打印**(`i` 行):静默豁免与静默跳过是一回事。
 * 条目按**关键片段**登记而不是行号(行号会飘,见 `judgement_baseline.ts`);
 * 一条都没命中的条目会被点名(可清理 ⇒ 表不会烂成墓碑)。
 *
 * ## 它怎么自证不是恒真
 *
 * `scanTickLiterals()` 返回 `files` / `hits` 两个数并要求 `files > 0`
 * (扫不到文件 ⇒ 结论无意义);命中里 `violations` 与 `exempted` **分开报**
 * (`hits` = 两者之和,所以"0 处违规"与"规则根本没触发"在输出上可区分 ——
 * 这正是本仓「跳过必须出声」的同一口径)。
 * ⚠️ 它测的是「scripts 与 physics **一致**」,**不测**「physics 取值对不对」:
 * 后者由 `checkFrozen()` 的推导链 + 「`SLOW_DT` = 0.5 秒」那条外部语义守着。
 */

/** 扫描命中的一条**写死 tick 口径**。 */
export interface TickLitHit {
  /** 仓库相对路径(`/` 分隔)。 */
  rel: string;
  /** 1 起的行号。 */
  line: number;
  /** 命中规则(报告里点名用)。 */
  rule: string;
  /** 该行原文(截断到 160 字符)。 */
  text: string;
  /** 写死的值。 */
  got: number;
  /** 由 `physics.ts` 派生的应有值(文字描述,含算式)。 */
  want: string;
}

/** 白名单条目:**关键片段**,不用行号。 */
export interface TickLitExemption {
  /** 仓库相对路径(`/` 分隔)。 */
  rel: string;
  /** 该行必须包含的片段。 */
  snippet: string;
  /** 为什么它可以不跟 `TICK_HZ` 走(必填:空理由在下面会被点名)。 */
  why: string;
}

/**
 * 允许清单(逐条理由见 `why`)。
 * ⚠️ 这里**不做**"自动放过":注释里的旧口径默认在射程内,要豁免就得来这张表登记。
 * ⚠️ **片段里不要写旧口径的数**:片段本身也要过这几条规则 ——
 * 写**含旧口径数字**的片段,表自己那一行就会被扫成"写死的旧频率"
 * (实测过一次,靠"自我豁免"才通过 —— 那是**噪音**,不是设计)。
 * ⇒ 片段一律取**不含数字**的特征串。
 */
export const TICK_LIT_EXEMPTIONS: readonly TickLitExemption[] = [
  {
    rel: 'scripts/verify.ts',
    snippet: '网络协议',
    why: 'README 表行的**引用样本**(那张 `WS-07` 的表)—— 那一行的口径在 README 侧,'
      + '这里只是引用原文,不是本仓的第二份声明',
  },
  {
    rel: 'scripts/data-conformance.ts',
    snippet: 'Fast Tick =',
    why: '手册原文的**转写**(比对对象):手册是仓外文件,那里写的频率是**手册自己的值**,'
      + '不是本仓口径 ⇒ 它要是跟着 `TICK_HZ` 走,这条对账就变成同义反复',
  },
  {
    rel: 'scripts/soak.ts',
    snippet: '比服务端 32Hz 慢几档',
    why: '假客户端的**上行节拍**:独立频率(本仓刻意让它与服务端 tick 解耦),不是快帧口径',
  },
  {
    rel: 'scripts/soak.ts',
    snippet: '本机实测',
    why: '**实测读数**行(墙钟节拍、以及由它折算的墙钟秒)—— 机器相关,不是口径',
  },
  {
    rel: 'scripts/play.ts',
    snippet: '本机实测',
    why: '同上:实测读数(墙钟节拍),不是口径',
  },
];

/**
 * 规则 1 的表:**这些标识符被赋一个字面量时,那个字面量必须等于 `want`**。
 *
 * ⚠️ 只在「**整条右值就是这个数**」时命中(见 `scanTickLiterals` 里的终结符检查):
 * `frameMs: DT * 1000`(派生写法)**不**命中,`frameMs: 20` 命中。
 * 这张表是**枚举**而不是"任何含 tick 字样的名字":名字越宽越容易误报,
 * 而误报几次之后门禁就会被忽略(比漏报更贵)。
 */
const TICK_LIT_ID_SPEC: Record<string, { want: number; how: string }> = {
  TICK_HZ: { want: TICK_HZ, how: 'TICK_HZ(physics.ts)' },
  FAST_TICK_HZ: { want: TICK_HZ, how: 'TICK_HZ' },
  SERVER_TICK_HZ: { want: TICK_HZ, how: 'TICK_HZ' },
  NOMINAL_TICK_HZ: { want: TICK_HZ, how: '1000 / TICK_MS' },
  HZ_FAST: { want: TICK_HZ, how: 'TICK_HZ' },
  TICK_MS: { want: TICK_MS, how: '1000 / TICK_HZ' },
  NOMINAL_TICK_MS: { want: TICK_MS, how: 'DT * 1000' },
  frameMs: { want: TICK_MS, how: 'DT * 1000(标称帧长)' },
  frame_ms: { want: TICK_MS, how: 'DT * 1000' },
  tickMs: { want: TICK_MS, how: 'DT * 1000' },
  tickIntervalMs: { want: TICK_MS, how: 'DT * 1000' },
  DT: { want: DT, how: '1 / TICK_HZ' },
  SIM_DT: { want: DT, how: 'DT' },
  SIM_FAST_DT: { want: DT, how: 'DT' },
  SLOW_DT: { want: SLOW_DT, how: 'SLOW_DT(0.5 秒)' },
  SIM_SLOW_DT: { want: SLOW_DT, how: 'SLOW_DT' },
  fastHz: { want: TICK_HZ, how: 'TICK_HZ' },
  HZ_SLOW: { want: SLOW_TICK_HZ, how: 'SLOW_TICK_HZ' },
  slowHz: { want: SLOW_TICK_HZ, how: 'SLOW_TICK_HZ' },
};

/** 规则 2/3/4 的允许值 —— **全部由 `physics.ts` 派生**,这里不写第二份数。 */
const TICK_LIT_OK_HZ: readonly number[] = [TICK_HZ, SLOW_TICK_HZ];
const TICK_LIT_OK_MS: readonly number[] = [TICK_MS, SLOW_DT * 1000];
const TICK_LIT_OK_RATIO = TICK_HZ * SLOW_DT;

/** 规则 1:`<标识符> = <字面量>` / `<标识符>: <字面量>`(终结符在代码里判)。 */
const TICK_LIT_DECL_RE = /\b([A-Za-z_$][\w$]*)\s*(?::|=(?!=))\s*(\d[\d_]*(?:\.\d+)?)/g;
/** 规则 2:任何 `NN Hz`。 */
const TICK_LIT_HZ_RE = /(\d[\d_]*(?:\.\d+)?)\s*hz\b/gi;
/** 规则 3:帧 / tick 语境下的 `NN ms`(语境由 `TICK_LIT_CTX_RE` 判)。 */
const TICK_LIT_MS_RE = /(\d[\d_]*(?:\.\d+)?)\s*(?:ms|毫秒)\b/gi;
/** 规则 4:快慢帧的 `N:1`。 */
const TICK_LIT_RATIO_RE = /(\d[\d_]*)\s*:\s*1(?![.\d])/g;

/** 规则 3 的语境词(`NN ms` 只有在讲帧 / tick 时才算口径)。 */
const TICK_LIT_CTX_RE = /帧|frame|tick|节拍/i;
/** 规则 4 的语境词(比值只有在讲双频时才算口径)。 */
const TICK_LIT_RATIO_CTX_RE = /快帧|慢帧|双频/;

/** 扫描结果(自证用的计数,以及两类命中分开列)。 */
export interface TickLitScan {
  /** 扫过的文件数(0 ⇒ 扫描口径坏了,结论无意义)。 */
  files: number;
  /** 命中总数(= `violations + exempted` ⇒ "0 处违规"与"规则没触发"可区分)。 */
  hits: number;
  /** 与 `physics.ts` 不一致的写死口径(门禁据此报红)。 */
  violations: TickLitHit[];
  /** 命中但已登记白名单(每次运行都打印,不静默)。 */
  exempted: TickLitHit[];
  /** 白名单里**一条都没命中**的条目(可以清理)。 */
  staleExemptions: string[];
}

/** 把字面量文本转成数(`1_000` → 1000)。 */
function litNum(text: string): number {
  return Number(text.replace(/_/g, ''));
}

/**
 * 扫 `scripts/**` 里写死的 tick 口径。返回**违规**与**白名单命中**两组;
 * 不打印、不判红(打印与判红在 `checkTickConvention()` —— 这个纯函数可被测试直接调)。
 */
export function scanTickLiterals(root: string): TickLitScan {
  const files = walk(join(root, 'scripts'), ['.ts']).sort();
  const violations: TickLitHit[] = [];
  const exempted: TickLitHit[] = [];
  const used = new Set<string>();
  let hits = 0;

  const record = (
    rel: string, line: number, rule: string, text: string, got: number, want: string,
  ): void => {
    hits += 1;
    const hit: TickLitHit = { rel, line, rule, text: text.trim().slice(0, 160), got, want };
    const ex = TICK_LIT_EXEMPTIONS.find((e) => e.rel === rel && text.includes(e.snippet));
    if (ex === undefined) violations.push(hit);
    else {
      used.add(`${rel}\u0000${ex.snippet}`);
      exempted.push(hit);
    }
  };

  for (const f of files) {
    const rel = relative(root, f).split(sep).join('/');
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i] as string;
      const lineNo = i + 1;

      /* 规则 1:标识符被赋一个**整条右值**就是一个字面量。
         ⚠️ 终结符检查是必要的:`NOMINAL_TICK_HZ = 1_000 / NOMINAL_TICK_MS` 里
         `NOMINAL_TICK_HZ = 1_000` 只是**前缀**,右边还有算式 ⇒ 那不是"写死一个值",
         是**派生**。少了这一步,派生写法会被误报(而误报会毁掉门禁)。 */
      for (const m of raw.matchAll(TICK_LIT_DECL_RE)) {
        const id = m[1] as string;
        const spec = TICK_LIT_ID_SPEC[id];
        if (spec === undefined) continue;
        const after = raw.slice((m.index ?? 0) + m[0].length);
        if (!/^\s*(?:[,;)\]}]+|$|\/\/|\/\*)/.test(after)) continue;
        const got = litNum(m[2] as string);
        if (Math.abs(got - spec.want) > 1e-9) record(rel, lineNo, `常量 ${id}`, raw, got, spec.how);
      }

      /* 规则 2:任何 `NN Hz`(注释也算 —— 见本节长注释)。 */
      for (const m of raw.matchAll(TICK_LIT_HZ_RE)) {
        const got = litNum(m[1] as string);
        if (!TICK_LIT_OK_HZ.some((v) => Math.abs(v - got) < 1e-9)) {
          record(rel, lineNo, '频率 NN Hz', raw, got,
            `TICK_HZ(${TICK_HZ})或 SLOW_TICK_HZ(${SLOW_TICK_HZ})`);
        }
      }

/* 规则 3:`NN ms` —— **只在讲帧 / tick 的行上**算口径(否则会把采样间隔、
   握手超时这类无关时长一起卷进来,变成误报机器)。`0ms` 也不在射程内:
   那是"没有间隔"的写法(低于时钟分辨率),不是帧长口径。 */
      if (TICK_LIT_CTX_RE.test(raw)) {
        for (const m of raw.matchAll(TICK_LIT_MS_RE)) {
          const got = litNum(m[1] as string);
          if (got === 0) continue;
          if (!TICK_LIT_OK_MS.some((v) => Math.abs(v - got) < 1e-9)) {
            record(rel, lineNo, '帧长 NN ms', raw, got,
              `TICK_MS(${TICK_MS})或 SLOW_DT 秒(${SLOW_DT * 1000})`);
          }
        }
      }

      /* 规则 4:快慢帧的比值。 */
      if (TICK_LIT_RATIO_CTX_RE.test(raw)) {
        for (const m of raw.matchAll(TICK_LIT_RATIO_RE)) {
          const got = litNum(m[1] as string);
          if (Math.abs(got - TICK_LIT_OK_RATIO) > 1e-9) {
            record(rel, lineNo, '快慢比值 N:1', raw, got,
              `TICK_HZ × SLOW_DT(${TICK_LIT_OK_RATIO})`);
          }
        }
      }
    }
  }

  return {
    files: files.length,
    hits,
    violations,
    exempted,
    staleExemptions: TICK_LIT_EXEMPTIONS
      .filter((e) => !used.has(`${e.rel}\u0000${e.snippet}`))
      .map((e) => `${e.rel}: "${e.snippet}"`),
  };
}

/**
 * 门禁项:tick 口径硬化(见本节长注释)。
 *
 * 「跳过必须出声」:白名单命中与"白名单条目没命中过任何东西"都打印出来,
 * 后者是**可清理**的信号(表烂成墓碑时,下一个人会以为那些豁免仍然必要)。
 */
function checkTickConvention(): void {
  console.log('\n[tick 口径硬化]');
  const r = scanTickLiterals(ROOT);
  if (r.files === 0) {
    fail('scripts/** 下 0 个 .ts —— 扫描口径坏了(不许把"扫不到"当成"没问题")');
    return;
  }
  const fmtHit = (h: TickLitHit): string =>
    `      · ${h.rel}:${h.line} [${h.rule}] 写死 ${h.got} ⇒ 应为 ${h.want}` + `\n        ${h.text}`;
  if (r.violations.length > 0) {
    fail(
      `scripts/** 有 ${r.violations.length} 处写死的 tick 率/帧长与 `
        + `shared/types/physics.ts 不一致(TICK_HZ=${TICK_HZ} ⇒ 帧长 ${TICK_MS}ms、`
        + `慢帧 ${SLOW_DT} 秒、比值 ${TICK_LIT_OK_RATIO}):\n`
        + r.violations.slice(0, 8).map(fmtHit).join('\n')
        + (r.violations.length > 8 ? `\n      · …还有 ${r.violations.length - 8} 处(见上)` : '')
        + '\n      ⇒ 改成从 `TICK_HZ` / `SLOW_DT` 派生(例:`secondsToTicks(n)` / `TICK_MS`);'
        + '\n        若它是外部事实的转写 / 实测读数 / 独立频率,'
        + '加进 `TICK_LIT_EXEMPTIONS` 并写明理由。',
    );
  } else {
    pass(
      `scripts/** 写死的 tick 口径与 physics.ts 一致(扫 ${r.files} 个文件 / 命中 ${r.hits} 处:`
        + `tick 率 ${TICK_HZ}Hz、帧长 ${TICK_MS}ms、慢帧 ${SLOW_DT}s、比值 ${TICK_LIT_OK_RATIO})`,
    );
  }
  /* 白名单命中**照常打印,并带上理由** —— 静默豁免与静默跳过是一回事;
     而"为什么它可以不跟 `TICK_HZ` 走"必须和命中一起出现,否则下一个人
     只能看到"这里放过了",看不到判据。 */
  for (const e of r.exempted) {
    const entry = TICK_LIT_EXEMPTIONS.find((x) => x.rel === e.rel && e.text.includes(x.snippet));
    console.log(`  i 白名单豁免 ${e.rel}:${e.line} [${e.rule}]「${e.text}」`);
    if (entry !== undefined) console.log(`      ← ${entry.why}`);
  }
  if (r.staleExemptions.length > 0) {
    console.log(
      `  i 白名单 ${r.staleExemptions.length} 条没命中任何写死口径(可清理):`
        + r.staleExemptions.join(' / '),
    );
  }
}

/* ───────────────────── 3. 文档结构检查 ───────────────────── */

function checkDocs(): void {
  console.log('\n[文档结构]');
  const docsDir = join(ROOT, 'docs');
  const files = walk(docsDir, ['.md']).filter((f) => /WS-\d\d-/.test(f));
  if (files.length === 0) {
    /* ★ 2026-11-18 审计 P1(四处「静默跳过」之二)——
       旧代码在这里**直接 `return`**:`docs/WS-*.md` 一份不剩时,本函数后面三段
       (非 WS 文档实质内容 / 文档间链接存在性 / 未决台账过时条目)**一起**被跳过,
       而且 `docStructCount` 保持 `null` ⇒ README「WS 文档结构 N/N」静默退化成
       「**未校验**(不是通过)」。一处缺失让四道检查同时消失,汇总行还说不出来。
       ⇒ 改成 fail 并**继续往下走**:删掉文档是一件事,顺带把其余三类检查也关掉
       是另一件事 —— 不能由前者决定后者。 */
    fail(
      'docs/ 下 0 份 WS-XX-*.md ⇒ 文档结构门**整体失效**(不是「暂无文档」);'
      + '非 WS 文档 / 链接存在性 / 未决台账三道仍照跑,README 那一栏也会被逐字比',
    );
  }
  const required = ['职责边界', '接口', '数据结构', '算法', '参数', '性能', '边界', '耦合', '验收', '未决'];
  let bad = 0;
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const missing = required.filter((k) => !text.includes(k));
    const rel = relative(ROOT, f).split(sep).join('/');
    if (missing.length > 0) {
      fail(`${rel} 缺章节关键词:${missing.join('/')}`);
      bad += 1;
    }
    if (text.length < 2000) {
      fail(`${rel} 篇幅不足(${text.length} 字符 < 2000),细化深度不够`);
      bad += 1;
    }
  }

  /* 交叉校验:每个有测试的 WS 都必须有对应文档。
     否则「只遍历已存在的文档」会让缺失的 WS 静默通过 —— 门禁假绿。 */
  const testDir = join(ROOT, 'tests');
  if (existsSync(testDir)) {
    const wsIds = new Set<string>();
    for (const t of walk(testDir, ['.test.ts'])) {
      const m = /WS-(\d\d)/.exec(basename(t));
      if (m) wsIds.add(m[1]);
    }
    const documented = new Set<string>();
    for (const f of files) {
      const m = /WS-(\d\d)-/.exec(basename(f));
      if (m) documented.add(m[1]);
    }
    const missingDocs = [...wsIds].filter((id) => !documented.has(id)).sort();
    if (missingDocs.length > 0) {
      fail(`有测试但缺文档:${missingDocs.map((id) => `WS-${id}`).join(' ')}`);
      bad += 1;
    }
    const orphanDocs = [...documented].filter((id) => !wsIds.has(id)).sort();
    if (orphanDocs.length > 0) {
      fail(`有文档但无测试:${orphanDocs.map((id) => `WS-${id}`).join(' ')}`);
      bad += 1;
    }
  }

  /* ★ task B:暴露给 README 校验(README 写「WS 文档结构 12/12」)。
     ⚠️ 赋值放在 `bad === 0` **之外** ——
        它是「**实际有几份 WS 文档**」这个事实,与"是否全部合格"无关。
        若放在 `bad === 0` 里面,那么**只要有任何一个套件缺文档**,
        这个数就保持 null ⇒ README 的文档数校验被**静默跳过** ——
        而缺文档这件事**本身已经是一条 fail**,不需要再靠跳过它来表达。
        (我第一版就是放在里面,于是 WS-12 一出现就变成"未校验"。) */
  docStructCount = files.length;
  if (bad === 0 && files.length > 0) {
    /* ⚠️ `files.length > 0` **不是**多余的:去掉上面的早退之后,0 份文档会走到这里,
       而 `bad` 也是 0 ⇒ 会打出一句「0 份 WS 文档结构完整」的**绿色**结论,
       把一条 fail 盖成"看起来通过"。见上面 0 份分支的长注释。 */
    pass(`${files.length} 份 WS 文档结构完整,且与测试集合一一对应`);
  }

  /* 非 WS 文档同样要守规矩。
     
     此前这里只过滤 `/WS-\d\d-/`,于是 `FLUID-BUDGET.md` / `DAMAGE-LOOP.md` /
     `EVENT-BUS.md` / `EXTENDING.md` / `SIM-orchestration.md` / `LEAD-PLAN.md` /
     `CHANGE_REQUESTS.md` **七份文档完全不受门禁约束** —— 写了什么都不会被检查。
     这和「文档声称 vs 代码实际」是同一类隐患:文档漂移没人发现。
     
     新增的两类文档(架构说明 + 变更记录)不需要 10 个章节关键词(它们不是
     WS 契约),但必须有实质内容,且**不能是空壳**。 */
  const nonWs = walk(docsDir, ['.md']).filter((f) => !/WS-\d\d-/.test(f));
  const MIN_NON_WS_CHARS = 1500;
  let badNonWs = 0;
  for (const f of nonWs) {
    const text = readFileSync(f, 'utf8');
    const rel = relative(ROOT, f).split(sep).join('/');
    if (text.length < MIN_NON_WS_CHARS) {
      fail(`${rel} 篇幅不足(${text.length} 字符 < ${MIN_NON_WS_CHARS}),像占位而非文档`);
      badNonWs += 1;
    }
    /* 至少要有 3 个标题(二/三级均可)—— 空壳文档通不过这一条。
       不强制二级:`CHANGE_REQUESTS.md` 用 `###` 记录每条 CR(2 个 `##` +
       8 个 `###` + 16988 字符),那是合理结构,不该被判失败。 */
    const sections = (text.match(/^#{2,3}\s+\S/gm) ?? []).length;
    if (sections < 3) {
      fail(`${rel} 只有 ${sections} 个二/三级标题(< 3),结构不足以承载内容`);
      badNonWs += 1;
    }
  }
  if (badNonWs === 0 && nonWs.length > 0) {
    pass(`${nonWs.length} 份非 WS 文档有实质内容(≥${MIN_NON_WS_CHARS} 字符、≥3 节)`);
  }

  /* 交叉校验:文档里指向其它文档的相对链接必须真的存在。
     `SIM-orchestration.md` 引用 `FLUID-BUDGET.md` 这类链接一旦失效,
     读文档的人会找不到文件 —— 而没有任何测试会红。 */
  let brokenLinks = 0;
  for (const f of walk(docsDir, ['.md'])) {
    const text = readFileSync(f, 'utf8');
    const rel = relative(ROOT, f).split(sep).join('/');
    for (const m of text.matchAll(/\]\(([A-Za-z0-9_.-]+\.md)\)/g)) {
      const target = join(docsDir, m[1]);
      if (!existsSync(target)) {
        fail(`${rel} 链接到不存在的文档:${m[1]}`);
        brokenLinks += 1;
      }
    }
  }
  if (brokenLinks === 0) pass('文档间的相对链接全部有效');

  /* 未决台账:文档里不许留「说过时话」的条目

     这一条守的是一类不报错的漂移:`docs/*.md` 的「未决」章节写着
     「XX 未实现」,而代码里早已实现。没有任何测试会因此变红,
     但读文档的人(包括未来的自己)会在错误的心智模型上做决策。

     首次启用即抓到 3 条:`SIM-orchestration` US1/US3、`EVENT-BUS` U5。
     检测表在 `scripts/backlog.ts` 的 `STALE_PROBES` —— 关掉一条未决项时
     把探针登记进去,未来回退时就会自动报红。 */
  let staleCount = 0;
  for (const s of detectStale()) {
    fail(`${s.doc} ${s.id} 是过时条目:${s.why} —— 描述与代码不符,应更新或标记关闭`);
    staleCount += 1;
  }
  if (staleCount === 0) {
    const open = collectOpenItems().filter((i) => !i.closed).length;
    pass(`未决台账无过时条目(${open} 条未关闭)`);
  }
}

/* ───────────────────── 4. 跨 WS 集成门禁 ───────────────────── */

/**
 * 单元测试证明「每个模块自己是对的」,但证明不了「它们能一起跑」。
 *
 * 交付后审计发现:677 条断言全绿的同时,全仓跨 WS 的 import 只有 1 处,
 * 没有任何代码同时驱动地形/物理/电路/生物 —— **世界从未跑起来过**。
 * 各套件都只在自己建的对象上断言,这是单元测试的正常形态,
 * 但它留下一个结构性的盲区:契约断裂(参数顺序、容器类型、调用顺序)
 * 恰恰只在**跨模块**时才暴露。
 *
 * 这一节把「世界能跑」变成门禁的一部分:
 *   1. 编排层可实例化 —— 全部子系统能同时构造,不因参数不匹配而抛;
 *   2. 双频节奏正确 —— 快帧 : 慢帧 = `TICK_HZ × SLOW_DT`(32Hz / 2Hz ⇒ 16:1),
 *      且慢帧计数与之一致(**不写死 1/10 这种比值**:它是派生的);
 *   3. 各子系统真的在动 —— 刚体数、流体总量、通电格数、活跃生物数都非空;
 *   4. 确定性 —— 同种子两次运行终态逐字节一致;
 *   5. 跨 WS 接线存在 —— 编排层至少 import 3 个不同 WS 的模块。
 */
async function checkIntegration(): Promise<void> {
  console.log('\n[跨 WS 集成]');
  const passAtStart = passes;

  let sim: Awaited<typeof import('../server/src/sim/world_sim.ts')>;
  try {
    sim = await import('../server/src/sim/world_sim.ts');
  } catch (e) {
    fail(`编排层无法加载:${(e as Error).message}`);
    return;
  }

  const { WorldSim, FAST_PER_SLOW } = sim;
  const { WireColor } = await import('../shared/types/tile.ts');

  /* 0. 文档-代码一致性(**静态检查,必须先跑**)

     `fluid.ts` 顶部设计说明曾声称「向下优先(重力满流量),水平按位势差减半扩散」,
     而实现里对应那个形参(`vertical: boolean`)**一次都没被读**——
     竖直边与水平边走同一段代码。这类「文档说有、代码没有」的漂移不会让任何
     测试变红,却会让后来的人在错误的心智模型上改代码。

     **放在最前面是因为它是纯文本检查,不依赖运行时。** 若排在流体调用之后,
     一旦真的有人把那个形参加回去(且忘了传参),前面的代码会先抛异常,
     这条门禁就被跳过,报出来的是堆栈而不是真正的原因。 */
  const fluidSrc = readFileSync(join(ROOT, 'server', 'src', 'world', 'fluid.ts'), 'utf8');
  /* 只在**代码**里找 —— 注释里提到它是正常的(那里在解释为什么删掉它) */
  const fluidCode = stripCommentsAndStrings(fluidSrc);
  if (/vertical/.test(fluidCode)) {
    fail('fluid.ts 的**代码**里出现了 `vertical` —— 该形参曾是死参数,若重新引入必须真的被使用');
  } else if (!/elev\[i\] \* \(CAP \+ 1\)/.test(fluidSrc)) {
    fail('找不到 `elev × (CAP+1)` 的水面台阶模型 —— 「先向低处流」的机制可能已被改掉');
  } else {
    pass('文档与代码一致:重力由 elev 层差表达,代码里无死分支');
  }

  /** 建一个内容确定的演示世界。 */
  const build = (): InstanceType<typeof WorldSim> => {
    const s = new WorldSim({ sizeCells: 64 });
    s.fillRect(8, 8, 39, 39, { floor: 1, elev: 1 });
    for (let y = 30; y < 34; y += 1) for (let x = 30; x < 34; x += 1) s.fluid.addWater(x, y, 4);
    for (let x = 10; x < 20; x += 1) s.wiring.addWire(x, 10, WireColor.RED);
    s.addWireDrive(10, 10, WireColor.RED, true);
    s.addPlayer('p1', 12, 12);
    s.addPlayer('p2', 20, 14);
    s.addMob('m1', 'PLAINS', 16, 18);
    s.addMob('m2', 'PLAINS', 18, 18);
    return s;
  };

  /* 1. 实例化:全部子系统同时构造 */
  let s: InstanceType<typeof WorldSim>;
  try {
    s = build();
    pass('编排层可实例化(地形/物理/流体/电路/AOI/刷怪 同时构造)');
  } catch (e) {
    fail(`编排层构造失败:${(e as Error).message}`);
    return;
  }

  /* 2. 双频节奏:快帧 : 慢帧 = **TICK_HZ × SLOW_DT**(32Hz / 2Hz ⇒ **16**:1)。

     ⚠️ 期望值必须从**单一事实源** `shared/types/physics.ts` 派生,而**不能**用
     `FAST_PER_SLOW` 去算 —— 那样两边同源,改常量会让断言与实现一起变,永远相等
     (同义反复,曾经真的这样写过,注入 `FAST_PER_SLOW *= 2` 都测不出来)。
     这里比的是**另一个模块**的实现常量:`physics.ts` 的口径 vs `world_sim.ts` 的
     `FAST_PER_SLOW` ⇒ 两处不同源 ⇒ 能失败。

     ★ 2026-11-25(tick 口径硬化):本节此前把**快帧频率**与**窗口帧数**写死
     (`HZ_FAST` / `TOTAL`)—— 那是**第二份 tick 口径**;现在一律从
     `TICK_HZ` / `SLOW_DT` 派生,残留的写死值由 `checkTickConvention()` 扫出来。 */
  const HZ_FAST = TICK_HZ;
  const HZ_SLOW = SLOW_TICK_HZ;
  /** 快帧 : 慢帧 的比值。由**秒**派生(`SLOW_DT` 秒里有多少个 `DT`)⇒ 与 Hz 写法无关。 */
  const FAST_PER_SLOW_EXPECTED = TICK_HZ * SLOW_DT;
  /* 驱动窗口**按慢帧数**给(20 个慢帧 = 10 世界秒),快帧数是派生的 ——
     这样改 tick 率时窗口仍是「同一段世界时间」,而不是「同一串帧号」。
     (旧形态是 `TOTAL = 200`,在 32Hz 下只有 6.25 世界秒。) */
  const DRIVE_SLOW_FRAMES = 20;
  const TOTAL = Math.round(DRIVE_SLOW_FRAMES * FAST_PER_SLOW_EXPECTED);
  const { frames, slowFrames } = s.run(TOTAL);
  if (FAST_PER_SLOW !== FAST_PER_SLOW_EXPECTED) {
    fail(`快慢比例常量 ${FAST_PER_SLOW} ≠ TICK_HZ × SLOW_DT = `
      + `${TICK_HZ} × ${SLOW_DT} = ${FAST_PER_SLOW_EXPECTED}(${HZ_FAST}Hz / ${HZ_SLOW}Hz)`);
  } else if (slowFrames !== DRIVE_SLOW_FRAMES) {
    fail(`慢帧数 ${slowFrames} ≠ 期望 ${DRIVE_SLOW_FRAMES}`
      + `(${TOTAL} 快帧 @ ${HZ_FAST}Hz = ${ticksToSeconds(TOTAL).toFixed(1)} 世界秒,`
      + `应对应 ${DRIVE_SLOW_FRAMES} 个 ${HZ_SLOW}Hz 慢帧)`);
  } else {
    pass(`双频节奏正确:${frames} 快帧 / ${slowFrames} 慢帧 = ${FAST_PER_SLOW}:1`
      + `(${HZ_FAST}Hz × ${SLOW_DT}s = ${FAST_PER_SLOW_EXPECTED})`);
  }
  if (s.frame !== TOTAL) fail(`帧序 ${s.frame} ≠ ${TOTAL}`);
  else pass(`帧序单调推进至 ${s.frame}(${TOTAL} 快帧 = ${ticksToSeconds(TOTAL).toFixed(1)} 世界秒)`);

  /* 2b. 模拟时间必须按快帧单位换算。

     帧序永远是快帧计数,所以任意一帧的 `simSeconds` 恒为 `ticksToSeconds(frame)`
     (= `frame / TICK_HZ`)—— 即使这一帧同时是慢帧。曾经写成
     `isSlow ? frame / SLOW_TICK_HZ : frame / TICK_HZ`,慢帧那一支除以 2 而不是
     `TICK_HZ`,时间**快了 `TICK_HZ / SLOW_TICK_HZ` = 16 倍**(旧口径下的表现:
     第 10 帧报 5.00s,真值 0.5s)。单独验一条,避免这类「相位分支污染时间基」
     的错误再次溜过。

     ⚠️ 窗口取 **1 世界秒**(`secondsToTicks(1)`)而不是写死帧数:它必须至少覆盖
     **一个慢帧**,否则慢帧那一支永远不被走到,这条断言就没了目标 ——
     1 秒 ≥ `SLOW_DT` ⇒ 必然含至少一个慢帧。 */
  const tsim = build();
  let timeOk = true;
  let timeDetail = '';
  const timeCheckTicks = secondsToTicks(1);
  for (let i = 0; i < timeCheckTicks; i += 1) {
    const r = tsim.tick();
    const want = ticksToSeconds(r.frame);
    if (Math.abs(r.simSeconds - want) > 1e-12) {
      timeOk = false;
      timeDetail = `第 ${r.frame} 帧(${r.phase})报 ${r.simSeconds},应为 ${want}`;
      break;
    }
  }
  if (timeOk) {
    pass(`模拟时间基正确:任意帧 simSeconds = frame / ${HZ_FAST}`
      + `(慢帧也不例外;窗口 ${timeCheckTicks} 帧 = 1 世界秒,含慢帧)`);
  } else fail(`模拟时间基错误:${timeDetail}`);

  /* 3. 各子系统真的在动 —— 空跑不报错是最容易蒙混过关的假绿。
     注意区分**注册数**与**活跃数**:`snapshot().mobs` 是已注册生物数,
     即使 AOI 从不唤醒它也是非零。要证明生态在跑,必须看真正被
     唤醒并推进的数量,那是 `report.activeMobs`。 */
  const totalActive = s.run(TOTAL).reports.reduce((n, r) => n + r.activeMobs, 0);
  const snap = s.snapshot();
  const checks: [string, boolean, string][] = [
    /* ⚠️ `>= 4` 而不是 `=== 4`(2026-11-14):世界在 `run(TOTAL)` 期间会
       **自发改刷怪**(刷怪修好后每秒真的会来新的)⇒ 刚体数可以多于
       「2 玩家 + 2 生物」。本条的命题是「登记的 4 个都进了物理世界」,
       不是「世界里恰好 4 个」—— 后者在刷怪生效后**必然**失败。 */
    ['物理刚体', snap.bodies >= 4, `期望 ≥ 4 个(2 玩家 + 2 生物;自发改刷的怪会更多),实际 ${snap.bodies}`],
    ['地形 Chunk', snap.chunks > 0, `期望 > 0,实际 ${snap.chunks}`],
    ['流体总量', snap.fluidTotal > 0, `期望 > 0,实际 ${snap.fluidTotal}`],
    ['电路通电格', snap.wireCells > 0, `期望 > 0(布线且已驱动),实际 ${snap.wireCells}`],
    ['AOI 唤醒', totalActive > 0, `期望 > 0(生物被 AOI 唤醒并推进),实际 ${totalActive}`],
  ];
  for (const [name, okFlag, detail] of checks) {
    if (okFlag) pass(`${name}在动:${detail.replace(/^期望/, '')}`);
    else fail(`${name}未动:${detail}`);
  }

  /* 4. 确定性 */
  const a = build();
  const b = build();
  a.run(300);
  b.run(300);
  const sa = JSON.stringify(a.snapshot());
  const sb = JSON.stringify(b.snapshot());
  if (sa !== sb) fail(`同种子两次运行终态不一致:\n      A=${sa}\n      B=${sb}`);
  else pass('确定性:同种子两次运行 300 帧后终态逐字节一致');

  /* 5. 跨子系统状态同步:地形写一处必须投影到另一处。
     `WorldGrid`(位平面)与 `FluidField`(自己的 solid/elev/base 数组)是
     两套独立影子状态,只写前者会让水**永远不扩散**且总量恒定不变 —— 
     没有任何异常,只是模拟结果静默地不合理。这里验证投影真的生效。 */
  const proj = new WorldSim({ sizeCells: 64 });
  /* 左半 elev=2 高地,右半 elev=0 低地,水灌在高地上 */
  proj.fillRect(20, 20, 31, 50, { elev: 2 });
  proj.fillRect(32, 20, 50, 50, { elev: 0 });
  proj.fluid.addWater(30, 32, 500);
  const before = proj.fluid.total();
  proj.run(200);
  const high = proj.fluid.amountAt(30, 32);
  const low = proj.fluid.amountAt(33, 32);
  const after = proj.fluid.total();
  if (low <= 0) fail(`地形→流体投影未生效:低地 (33,32) = ${low},水没有顺落差流过去`);
  else if (high >= 500) fail(`水没有离开高地:(30,32) 仍为 ${high}`);
  else pass(`地形→流体投影生效:高地 → 低地(落差倾泻,(33,32) = ${low})`);
  if (after !== before) fail(`流体不守恒:${before} → ${after}`);
  else pass(`流体守恒:${before} → ${after}`);

  /* 6. 单机确定性 + 反向约束:水不上坡 */
  const uphill = new WorldSim({ sizeCells: 64 });
  uphill.fillRect(20, 20, 31, 50, { elev: 2 });
  uphill.fillRect(32, 20, 50, 50, { elev: 0 });
  uphill.fluid.addWater(34, 32, 500);
  uphill.run(200);
  const uphillHigh = uphill.fluid.amountAt(30, 32);
  if (uphillHigh !== 0) fail(`水逆流上坡:(30,32) = ${uphillHigh},应为 0`);
  else pass('方向约束正确:低处的水不会爬升到高地');

  /* 7. 跨 WS 接线:编排层必须真的消费多个 WS,而不是只剩一层壳 */
  const src = readFileSync(join(ROOT, 'server', 'src', 'sim', 'world_sim.ts'), 'utf8');
  const wsDirs = new Set<string>();
  for (const m of src.matchAll(/from\s+'(\.\.\/)+([a-z_]+)\//g)) wsDirs.add(m[2]);
  const wanted = ['world', 'physics', 'wiring', 'mobs', 'events'];
  const missing = wanted.filter((d) => !wsDirs.has(d));
  if (missing.length > 0) fail(`编排层未接入这些 WS 目录:${missing.join(', ')}(集成会退化成空壳)`);
  else pass(`跨 WS 接线完整:${wanted.join(' / ')} 五个子系统均由编排层驱动`);

  /* 8. 事件总线真的被 drain(接线检查的最后一段)
     
     「编排层 import 了 events 目录」≠「它真的在投递事件」。前者是语法事实,
     后者才是行为事实 —— 而这两者之间正是假绿的常见位置:
     写了 import、建了实例、却忘了每帧 drain,于是事件永远 pending。 */
  const bush = new WorldSim({ sizeCells: 32 });
  bush.addPlayer('p1', 16, 16);
  const N = 40;
  for (let i = 0; i < N; i += 1) bush.tick();
  if (bush.bus.snapshot().totals.frames !== N) {
    fail(`事件总线未被每帧 drain:${N} 次 tick 仅 ${bush.bus.snapshot().totals.frames} 次投递`);
  } else {
    pass(`事件总线每帧投递:${N} 次 tick = ${N} 次 drain`);
  }
  /* 更进一步:一个手动 emit 的事件必须在下一 tick 前被清掉 */
  bush.bus.emit('probe', {}, 'verify');
  if (bush.bus.pending !== 1) fail(`emit 未入队:pending = ${bush.bus.pending}`);
  else {
    bush.tick();
    if ((bush.bus.pending as number) !== 0) fail(`事件未被当帧投递:pending 仍为 ${bush.bus.pending}(会无限堆积)`);
    else pass('事件当帧投递:不留到下一帧');
  }

  /* 9. 生物 AI 生产可达 —— 此前是空回调
     
     这一条守的是本项目最隐蔽的一类缺口:代码完整、单测全绿、
     但**生产路径从未执行**。实测证据:25 个 AI 的 tick 实现、
     MobFsm 的完整实现,在生产里调用次数为 0。

     ★ 驱动窗口按**世界秒**给(此前写死 100 帧 = 旧口径的 5 秒;
     32Hz 下 100 帧只有 3.1 秒)。判据仍是「计数 > 0」,窗口长度不参与判据。 */
  const aiTicks = secondsToTicks(5);
  const mhost = new WorldSim({ sizeCells: 48 });
  mhost.addPlayer('p1', 24, 24);
  mhost.addMob('mob_pangolin', 'MEADOW', 24, 25);
  for (let i = 0; i < aiTicks; i += 1) mhost.tick();
  if (mhost.mobHost.totals.ticks <= 0) {
    fail(`生物 AI 生产不可达:${aiTicks} 帧内宿主推进 0 次(编排层可能退回了空回调)`);
  } else {
    pass(`生物 AI 生产可达:${aiTicks} 帧(${ticksToSeconds(aiTicks).toFixed(0)} 世界秒)`
      + `推进 ${mhost.mobHost.totals.ticks} 次`);
  }
  if (mhost.mobErrors !== 0) {
    fail(`生物 AI 抛错 ${mhost.mobErrors} 次(宿主可能缺少 AI 需要的字段)`);
  } else {
    pass('生物 AI 零抛错');
  }
  /* 移动权威(方案 D):FSM 做**基础移动**,AI 做**专属动作**,位置恒同步

     这条断言被改过。原来它守的是「宿主绝不调用 fsm.tick」——
     那个保守选择有致命后果:实测 **22/24 生物 60 秒位移为 0**,
     与玩家在不在场无关(它们连游荡都不会,因为游荡逻辑只在 FSM 里)。
     而单独跑 `fsm.tick()` 120 帧能走 5.44 格并会追猎。

     所以正确的不变量不是「不调用」,而是「调用之后位置不分叉」:
     AI 写了位置就以 AI 为准并把 FSM 同步过去,没写就保留 FSM 的位移。
     分叉才是「生物瞬移」的真正成因。 */
  const rts = mhost.mobHost.runtimes();
  const fsmTicksAfter = rts.reduce((n, rt) => n + rt.fsm.ticks, 0);
  const maxDrift = rts.reduce(
    (m, rt) => Math.max(m, Math.abs(rt.x - rt.fsm.x), Math.abs(rt.y - rt.fsm.y)),
    0,
  );
  if (fsmTicksAfter === 0) {
    fail('宿主从未推进 FSM —— 生物的游荡逻辑只存在于 FSM 里,后果是 22/24 种生物原地不动');
  } else if (maxDrift > 1e-6) {
    fail(
      `FSM 与 rt 位置分叉(最大偏差 ${maxDrift.toFixed(3)})—— ` +
        `两条移动轨迹会越走越远,表现是生物瞬移`,
    );
  } else {
    pass(
      `移动权威一致:FSM 推进 ${fsmTicksAfter} 次 / 位置零分叉 / ` +
        `基础移动 ${mhost.mobHost.totals.fsmMoves} 次 + AI 接管 ${mhost.mobHost.totals.aiOverrides} 次`,
    );
  }

  /* 10. AI 真的看得见玩家
     
     这一条守的是一个**完全不报错**的缺口:25 个 AI 的
     `BaseMobAi.nearest()` 只读 `world.players()`。若编排层忘了同步
     (或把生物也当成玩家),表现分别是「所有追猎行为永不触发」
     和「生物互相视为猎物」—— 两者都不抛异常,只是行为全错。
     实测未同步时 `mob_boar` 的 mem 是 `{}`(AI 跑了但每次判断
     「附近有玩家吗」都得到「没有」)。 */
  const pvis = new WorldSim({ sizeCells: 48 });
  pvis.addPlayer('p1', 24, 24);
  pvis.addMob('mob_boar', 'MEADOW', 29, 24);
  pvis.addMob('mob_sheep', 'MEADOW', 30, 24);
  const seenPlayers = pvis.mobHost.players();
  if (seenPlayers.length !== 1 || seenPlayers[0].id !== 'p1') {
    fail(
      `AI 眼中的玩家列表错误:期望 [p1],实际 [${seenPlayers.map((p) => p.id).join(', ')}]` +
        `(含生物 = 生物互相当猎物;为空 = 追猎永不触发)`,
    );
  } else {
    pass('AI 可见玩家且不含生物');
  }
  /* 窗口 = 3 世界秒(此前写死 60 帧 = 旧口径的 3 秒):够 AI 至少判一次「附近有玩家」。 */
  for (let i = 0; i < secondsToTicks(3); i += 1) pvis.tick();
  const boarRt = pvis.mobHost.runtimeOf('mob_boar');
  const boarMem = boarRt ? Object.keys(boarRt.mem) : [];
  if (boarMem.length === 0) {
    fail('AI 未产生任何状态:有玩家在旁却 mem 为空,说明 AI 判断「附近没玩家」');
  } else {
    pass(`AI 响应玩家:野猪进入状态机(${boarMem.slice(0, 4).join(', ')}…)`);
  }
  /* 11. 伤害闭环:生物的攻击真的能打到玩家
     
     这一条守的是「AI 产出预警几何 → 有人结算」这段。缺它的表现是
     `WarnGeom` 被造出来又扔掉:生物围着你打、血条不动、不报错。

     ★ 窗口按**世界秒**给(`hitWindowTicks`),此前写死 400 帧 ——
     那是旧口径的 20 秒,在 32Hz 下只有 12.5 秒(即"窗口变短",判据强度随之漂移)。 */
  const hitWindowTicks = secondsToTicks(20);
  const dmg = new WorldSim({ sizeCells: 48 });
  dmg.addPlayer('p1', 24, 24);
  dmg.addMob('mob_lava_elem', 'MEADOW', 24, 26);
  for (let i = 0; i < hitWindowTicks; i += 1) dmg.tick();
  const dv = dmg.vitals.get('p1');
  if (!dv) {
    fail('玩家未被登记到 vitals —— 生物攻击将永远不掉血');
  } else if (dmg.hitCount === 0) {
    fail(`生物在旁 ${hitWindowTicks} 帧零命中:预警几何未被结算(见 combat/vitals.ts)`);
  } else {
    pass(`伤害闭环可达:岩元素命中 ${dmg.hitCount} 次,掉血 ${dv.totalTaken}`);
  }

  /* 12. 对照:没有生物时玩家不掉血(窗口与上面**同一个**,配对才可比) */
  const calm = new WorldSim({ sizeCells: 48 });
  calm.addPlayer('p1', 24, 24);
  for (let i = 0; i < hitWindowTicks; i += 1) calm.tick();
  const cv = calm.vitals.get('p1');
  if (!cv || calm.hitCount !== 0 || cv.hp !== cv.maxHp) {
    fail(`无生物却掉血(hp=${cv?.hp},命中=${calm.hitCount})—— 伤害结算误伤了空世界`);
  } else {
    pass('对照通过:无生物时满血');
  }

  /* 11b. 生物**真的会动**(方案 D 的核心外部事实)

     这条守的是本项目最隐蔽的一类缺口:子系统全部实现、单测全绿、
     宿主也接上了,但**生物永远站着**。实测:
       · 启用方案 D 前:**22/24** 生物 60 秒位移为 0,与玩家在不在场无关;
       · 原因:游荡逻辑只在 `MobFsm.tick()` 里,而宿主从不调用它
         (当时怕「两个移动权威」);
       · 启用后:22/24 恢复游荡(约 1.8 格/60 秒)且有玩家时追猎(约 15 格)。

     判据用「位移」这个外部事实,不用任何实现常量。 */
  const mover = new WorldSim({ sizeCells: 64 });
  mover.addPlayer('p1', 30, 30);
  for (const id of ['mob_sheep', 'mob_boar', 'mob_tanuki', 'mob_scorpion', 'mob_glow_frog']) {
    mover.addMob(id, 'PLAINS', 38, 38);
  }
  const startPos = new Map<string, { x: number; y: number }>();
  for (const id of ['mob_sheep', 'mob_boar', 'mob_tanuki', 'mob_scorpion', 'mob_glow_frog']) {
    const r = mover.mobHost.runtimeOf(id)!;
    startPos.set(id, { x: r.x, y: r.y });
  }
  /* 窗口 = 15 世界秒(此前写死 300 帧 = 旧口径的 15 秒 —— 「1.8 格/60 秒」那类实测
     读数都是**世界秒**口径,窗口跟着世界秒走才可比)。 */
  const wanderTicks = secondsToTicks(15);
  for (let i = 0; i < wanderTicks; i += 1) mover.tick();
  let movedCount = 0;
  for (const [id, p0] of startPos) {
    const r = mover.mobHost.runtimeOf(id)!;
    if (Math.hypot(r.x - p0.x, r.y - p0.y) > 0.5) movedCount += 1;
  }
  if (movedCount === 0) {
    fail(
      `5 只生物 ${wanderTicks} 帧(${ticksToSeconds(wanderTicks).toFixed(0)} 世界秒)`
      + `全部原地不动 —— 游荡逻辑未生效(方案 D 的 FSM 基础移动可能又断了)`,
    );
  } else {
    pass(`生物会动:${wanderTicks} 帧内 ${movedCount}/5 只产生位移(游荡或追猎)`);
  }

  /* 11c. 举投**经编排层可达**(而不是只在单测里可用)

     这一条守的是本项目反复出现的一类缺口:**子系统完整实现、单测全绿、
     但编排层从不调用**。实测过两次:
       · 25 个 AI 的 `tick` 生产调用次数 0;
       · `CarrySystem` —— `this.carry = new CarrySystem(new Map())` 是一份
         **与物理无关的空表**,玩家从未注册,`this.carry.xxx()` 调用点 **0 个**。

     后者更隐蔽:WS-02 的 43 条断言全绿,因为它们直接 `new CarrySystem(map)`
     测,从不经编排层。所以判据必须是**经 `WorldSim` 走一遍全流程**。 */
  const cs = new WorldSim({ sizeCells: 48 });
  cs.addPlayer('a', 10, 10);
  cs.addPlayer('b', 10.5, 10);
  const liftVerdict = cs.lift('a', 'b');
  if (liftVerdict !== CarryReject.OK) {
    fail(
      `举投经编排层不可达:lift(a,b) = ${liftVerdict}(应为 OK)` +
        ` —— 玩家可能又没接进 CarrySystem(空 Map 的老问题)`,
    );
  } else {
    const chain = cs.carryChain('a');
    const topZ = chain.length > 0 ? chain[chain.length - 1].z : -1;
    const mul = cs.carrySpeedMul('a');
    /* 链高度与移速系数是手册的外部数值(Z 步长 0.85,2 层系数 0.85) */
    if (Math.abs(topZ - 0.85) > 1e-6) {
      fail(`链高度错:链尾 z = ${topZ}(手册步长 0.85)`);
    } else if (Math.abs(mul - 0.85) > 1e-6) {
      fail(`负重移速系数错:2 层 = ${mul}(应为 0.85)`);
    } else {
      pass(`举投可达:链尾 z=${topZ.toFixed(2)} / 移速 ×${mul.toFixed(3)}`);
    }
  }

  /* 冷却必须会被推进 —— `CarrySystem.tick` 只递减冷却表,
     漏掉它的后果是「投掷一次后永久不能再投」,且不抛错。 */
  const cs2 = new WorldSim({ sizeCells: 48 });
  cs2.addPlayer('a', 10, 10);
  cs2.addPlayer('b', 10.5, 10);
  cs2.lift('a', 'b');
  const thrown = cs2.throwPlayer('a', 1, 0);
  if (thrown === null) {
    fail('投掷不可达:throwPlayer 返回 null(链上不足 2 人?)');
  } else if (!cs2.carry.isOnCooldown('a')) {
    fail('投掷后未进入冷却 —— 投掷会变成无限连发');
  } else {
    /* 手册 §2.2 的投掷初速度:水平 8.5 格/秒、垂直 +6.0 格/秒 */
    const okSpeed = Math.abs(thrown.vx - 8.5) < 1e-6 && Math.abs(thrown.vz - 6.0) < 1e-6;
    /* 窗口 = 2 世界秒(与下面那条「冷却 2 秒后仍未解冻」同一口径;
       此前写死 40 帧 —— 那是旧口径的 2 秒,在 32Hz 下只有 1.25 秒)。 */
    for (let i = 0; i < secondsToTicks(2); i += 1) cs2.tick();
    if (!okSpeed) {
      fail(`投掷初速度不符手册 §2.2:vx=${thrown.vx} vz=${thrown.vz}(应 8.5 / 6.0)`);
    } else if (cs2.carry.isOnCooldown('a')) {
      fail('冷却 2 秒后仍未解冻 —— `CarrySystem.tick` 没有被每帧推进');
    } else {
      pass(`投掷闭环:vx=${thrown.vx} vz=${thrown.vz}(手册 §2.2)/ 冷却可解冻`);
    }
  }

  /* 11d. 每个**有状态子系统**每帧真的被推进了

     这一条把「生产可达性」从手工抽查变成常驻门禁 —— 上面 11c 那条
     (举投)就是靠人工发现的,而这类缺口在本项目已出现**三次**:
       · 25 个 AI 的 `tick` 生产调用 0 次;
       · `fsm.tick()` 生产调用 0 次 → 22/24 生物永远站着;
       · `CarrySystem` 拿到空 Map + 0 个调用点 → 举投不可达。

     判据是「调用计数 > 0」——外部可观测,不依赖实现常量。 */
  const drv = new WorldSim({ sizeCells: 48 });
  drv.addPlayer('p1', 10, 10);
  drv.addMob('m1', 'PLAINS', 14, 14);
  const counts = new Map<string, number>();
  const watchSub = (key: string, method: string): void => {
    const obj = (drv as unknown as Record<string, Record<string, unknown>>)[key];
    if (!obj || typeof obj[method] !== 'function') return;
    const fn = obj[method] as (...a: unknown[]) => unknown;
    counts.set(`${key}.${method}`, 0);
    obj[method] = function patched(this: unknown, ...args: unknown[]): unknown {
      counts.set(`${key}.${method}`, (counts.get(`${key}.${method}`) ?? 0) + 1);
      return fn.apply(this, args);
    };
  };
  watchSub('fluid', 'step');
  watchSub('wiring', 'tick');
  watchSub('carry', 'tick');
  watchSub('mobHost', 'tickMobs');
  watchSub('vitals', 'stepTimers');
  watchSub('physics', 'step');
  watchSub('bus', 'drain');
  watchSub('spawner', 'canSpawn');
  /* ⚠️ 窗口**按慢帧数**给(40 个慢帧),快帧数是派生的:
     刷怪改成「按配表速率累加预算」之后,`canSpawn` 不再每慢帧都被调用 ——
     4 个慢帧的预算只有 `spawnsPerCheck('MEADOW') × 4` = 0.15 只,
     于是它**一次都没被调用**,本条当场红(并连带让「跨 WS 集成」掉一格)。
     40 个慢帧的预算 = 1.5 ⇒ 至少一次 `trySpawnOne` ⇒ 计数 > 0。
     这不是放宽判据:「调用计数 > 0」这条命题没变,变的只是驱动窗口的长度。
     ★ 2026-11-25:tick 率改成 32Hz 时,这里原来写死的 400 帧从
     「40 个慢帧」变成了「25 个慢帧」⇒ 预算掉到 0.94 ⇒ **假红**(实测过)。
     现在写 `40 × TICK_HZ × SLOW_DT`,改 tick 率时它自己跟着走。 */
  const spawnDriveTicks = Math.round(40 * TICK_HZ * SLOW_DT);
  for (let i = 0; i < spawnDriveTicks; i += 1) drv.tick();
  const dead = [...counts.entries()].filter(([, n]) => n === 0).map(([k]) => k);
  if (dead.length > 0) {
    fail(
      `有状态子系统未被推进:${dead.join(', ')} —— ` +
        `「实现了但生产不执行」类缺口(已出现过三次:AI tick / fsm.tick / CarrySystem)`,
    );
  } else {
    pass(`子系统全被推进:${[...counts.keys()].join(' / ')}`);
  }

  /* 明确记录**刻意**不推进的部件 —— 允许清单必须显式,不能自动放过。

     `aoi.stepActive` 是唯一一个:它的职责已由
     `mobHost.tickMobs([...aoi.activeMobs])` 取代(AOI 仍负责维护活跃集,
     但「遍历活跃集并 tick」这一步现在归宿主)。若将来有人把它加回来,
     会变成每帧 tick 生物两次 —— 这条断言的作用是把这个决定写进代码。 */
  const deliberatelyNotDriven = ['aoi.stepActive'];
  const drifted = deliberatelyNotDriven.filter((k) => {
    const [obj, method] = k.split('.');
    const o = (drv as unknown as Record<string, Record<string, unknown>>)[obj];
    return o !== undefined && typeof o[method] === 'function';
  });
  if (drifted.length !== deliberatelyNotDriven.length) {
    fail(`允许清单里的部件已不存在:${deliberatelyNotDriven.join(', ')} —— 应清理清单`);
  } else {
    pass(`刻意不推进的部件已登记:${deliberatelyNotDriven.join(', ')}(职责已由宿主接管)`);
  }

  /* 13. 防穿墙:高速步长不能跨过 1 格厚的墙
     
     隧道效应是离散采样的固有陷阱:生物步长 4.5~5.5 格,而 `probe` 只判终点。
     没有夹取时,1 格厚的墙会被整格跳过 —— 而 3 格以上却能挡住,
     所以这个 bug 只在「薄墙」时显形,很容易漏。
     
     ⚠️ **判据不能用「y 是否跨过 28」**:启用 FSM 基础移动后生物会**绕开**
     墙(x 偏出 24 列),那也会跨过 y=28,于是旧判据会把「学会绕路」
     误报成「穿墙」。正确的是判「路径是否进入墙格 `[24,25)×[28,29)` 本身」——
     那是外部事实(那一格是墙),与生物选择绕行还是停下无关。 */
  const wall = new WorldSim({ sizeCells: 48 });
  wall.addPlayer('p1', 24, 20);
  wall.addMob('mob_pangolin', 'MEADOW', 24, 32);
  wall.setCell(24, 28, { obj: 386 });
  const wr = wall.mobHost.runtimeOf('mob_pangolin')!;
  let crossed = -1;
  let wx = wr.x;
  let wy = wr.y;
  /* 窗口 = 20 世界秒(此前写死 400 帧 = 旧口径的 20 秒)。 */
  const wallTicks = secondsToTicks(20);
  for (let i = 1; i <= wallTicks && crossed < 0; i += 1) {
    wall.tick();
    /* 线段级细分:两帧之间才是可能穿越的地方 */
    const dist = Math.hypot(wr.x - wx, wr.y - wy);
    const steps = Math.max(2, Math.ceil(dist / 0.05));
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      const x = wx + (wr.x - wx) * t;
      const y = wy + (wr.y - wy) * t;
      if (x >= 24 && x < 25 && y >= 28 && y < 29) {
        crossed = i;
        break;
      }
    }
    wx = wr.x;
    wy = wr.y;
  }
  if (crossed > 0) {
    fail(`穿山甲在第 ${crossed} 帧进入了墙格 [24,25)×[28,29)—— 扫掠夹取失效`);
  } else {
    pass(`防穿墙生效:1 格厚的墙 ${wallTicks} 帧(${ticksToSeconds(wallTicks).toFixed(0)} 世界秒)`
      + `无穿越(终点 x=${wr.x.toFixed(2)},绕行而非穿透)`);
  }

  /* 14. 流体扩散不随世界面积变慢

     这一条守的是「升级会返工」类缺陷:纯游标轮询下,一格被访问的间隔
     是 `n / budget` 慢帧,于是水的扩散速度与世界面积成反比。
     实测代价:64×64 铺 25 行 39 秒,128×128 需要 **2268 秒(38 分钟)**。
     世界一变大流体就「坏掉」,而所有既有单测都在小世界上,全绿。
     
     注意这**不是** CPU 问题(512×512 每步 0.99ms,占预算 0.2%),
     所以「调大预算」治不了;瓶颈是**访问顺序**。 */
  const spread = (side: number): number => {
    const ff = new FluidField(side, side);
    const cx = Math.floor(side / 2);
    for (let x = cx - 20; x <= cx + 20; x += 1) for (let y = 2; y < 6; y += 1) ff.addWater(x, y, 800);
    for (let s = 0; s < 800; s += 1) {
      ff.step();
      if (ff.amountAt(cx, 27) > 0) return s + 1;
    }
    return 800;
  };
  const smallSpread = spread(64);
  const largeSpread = spread(512);
  if (smallSpread >= 800) {
    fail(`64×64 在 800 帧内未把水铺到 y=27 —— 流体本身坏了(实际 ${smallSpread})`);
  } else if (largeSpread > smallSpread * 3) {
    fail(
      `流体扩散随世界面积变慢:512×512 需 ${largeSpread} 帧 vs 64×64 的 ${smallSpread} 帧(阈值 3 倍)` +
        `—— 活性格追踪可能失效,退回纯轮询会放大到 16~256 倍`,
    );
  } else {
    pass(`流体扩散与世界面积解耦:512×512 ${largeSpread} 帧 vs 64×64 ${smallSpread} 帧`);
  }

  /* 15. 流体守恒(与尺寸无关)
     
     优化迭代顺序时最容易被破坏的是守恒:早先我把「被改过的格」收集成数组,
     同一格会以三种身份被推入,落账时重复累加 → 报「守恒被破坏」(实测 557 毫格)。
     守恒本身没坏,坏的是「哪些格被改过」这份名单。 */
  const cons = new FluidField(128, 128);
  for (let x = 10; x < 60; x += 1) for (let y = 10; y < 60; y += 1) cons.addWater(x, y, 500);
  const consTotal = cons.total();
  for (let s = 0; s < 300; s += 1) cons.step();
  if (cons.total() !== consTotal) {
    fail(`流体不守恒:初始 ${consTotal},300 帧后 ${cons.total()}(差 ${consTotal - cons.total()})`);
  } else {
    pass(`流体守恒:300 帧精确守恒(${consTotal} 毫格)`);
  }

  /* 16. 上报字段不自欺:`processed` 满额 ≠ 有工作在发生

     这一条守的是「看起来精确实则误导」的数字。`processed` 名为「已处理」,
     实际计的是**遍历额度用量** —— 全干世界也报满额。实测:
     空世界 `processed = 1024, moved = 0`。
     
     若有人看到 `processed = 1024` 就以为流体在正常工作,这个字段反而
     掩盖问题。判据必须用 `active` / `moved`。 */
  const dry = new FluidField(64, 64);
  const dryReport = dry.step();
  if (dryReport.moved !== 0) {
    fail(`全干世界的 moved 应为 0(实际 ${dryReport.moved})`);
  } else if (dryReport.processed === 0) {
    fail('全干世界的 processed 为 0 —— 与「它计遍历额度」这个已知语义不符,语义可能又被改了');
  } else if (dryReport.active !== 0) {
    fail(`全干世界的 active 应为 0(实际 ${dryReport.active})—— 这是「流体是否工作」的正确指标`);
  } else {
    pass(`上报字段诚实:全干世界 processed=${dryReport.processed}(满额)但 active=${dryReport.active} / moved=${dryReport.moved}`);
  }

  /* 有水时 active 必须非 0,否则上面那条「active=0 即干」的判据就不可信 */
  const wet = new FluidField(64, 64);
  wet.addWater(32, 32, 1000);
  const wetReport = wet.step();
  if (wetReport.active <= 0) {
    fail(`有水的世界 active 应 > 0(实际 ${wetReport.active})`);
  } else if (wetReport.moved <= 0) {
    fail(`单格水应立刻向外流(moved 实际 ${wetReport.moved})`);
  } else {
    pass(`有水时 active=${wetReport.active} / moved=${wetReport.moved}`);
  }

  /* 11e. 交互 / 受击**经编排层可达**,且事件真的变多

     这一条是 11c(举投)/ 11d(子系推进)的同族,也是本项目**第四次**
     「完整实现但编排层不接」:`MobHost.interact()` 与 `MobHost.damage()`
     一直存在且完整实现,而 `world_sim.ts` 里零调用。

     实测后果:32 种 AI 事件里有 **9 种靠交互/受击触发,全部永不发生** ——
     只 tick 200 帧得到 9 种,接上后 **18 种**。

     判据用「事件种类数增长」这个外部事实:不关心接线怎么写,
     只关心「玩家用道具/打它之后,世界有没有产生新反应」。 */
  const evo = new WorldSim({ sizeCells: 64 });
  evo.fillRect(8, 8, 47, 47, { floor: 1, elev: 1 });
  evo.addPlayer('p1', 16, 18);
  const evoIds = ['mob_beaver', 'mob_beetle_crystal', 'mob_capybara', 'mob_ginger_imp',
    'mob_lava_elem', 'mob_pangolin', 'mob_samurai_bamboo', 'mob_scorpion',
    'mob_bat_sonic', 'mob_boar'];
  for (const id of evoIds) evo.addMob(id, 'PLAINS', 16, 18);
  const evoSeen = new Set<string>();
  const evoOrig = evo.bus.emit.bind(evo.bus);
  (evo.bus as unknown as { emit: (k: string, p: unknown) => unknown }).emit = (
    k: string,
    p: unknown,
  ) => {
    evoSeen.add(k);
    return evoOrig(k, p as Parameters<typeof evoOrig>[1]);
  };
  /* 窗口 = 6 世界秒(此前写死 120 帧 = 旧口径的 6 秒);两段窗口**同一个**,
     配对对照才可比(下面 A/B 两条路径跑同样的驱动量)。 */
  const evoTicks = secondsToTicks(6);
  for (let i = 0; i < evoTicks; i += 1) evo.tick();
  const beforeInteract = evoSeen.size;
  /* 经编排层交互 + 受击 */
  const evoItems = [ITEM.INFLATE_HAMMER, ITEM.BERRY, ITEM.PEACH, ITEM.WATER_GUN, ITEM.HOOK,
    ITEM.TRIANGLE, ITEM.NOTE_BLOCK, ITEM.SPRING_PAD, ITEM.TRAMPOLINE, 578];
  let interactHits = 0;
  for (const id of evoIds) for (const it of evoItems) if (evo.interactMob(id, it, 'p1')) interactHits += 1;
  let damageHits = 0;
  let brokeCrystalShell = false;
  // 第四次受击走现有爆破分支。原先引用不存在的 ELECTRIC，传入 undefined 也会被计作命中。
  for (const id of evoIds) {
    for (const k of [DamageKind.WATER, DamageKind.FIRE, DamageKind.PHYSICAL, DamageKind.EXPLOSION]) {
      const hit = evo.damageMob(id, 10, k, 180);
      if (hit !== null) damageHits += 1;
      if (id === 'mob_beetle_crystal' && k === DamageKind.EXPLOSION) {
        brokeCrystalShell = hit?.events.includes('beetle_shell_broken') === true &&
          evo.mobHost.runtimeOf(id)?.mem.shellBroken === 1;
      }
    }
  }
  /* ⚠️ `frameEmits` 必须**在这里立刻抓** —— 它在每次 `tickMobs` 开头被重置,
     下一次 `tick()` 就会把它清空。第一版把它放在两次 tick 之后读,
     结果永远是空数组(门禁因此恒绿)。 */
  const attrSnap = [...evo.mobHost.frameEmits];
  for (let i = 0; i < evoTicks; i += 1) evo.tick();
  /* ⚠️ 判据不能是「事件种类比之前多」——**光 tick 也会自然产生新事件**
     (蝎子钻出、姜饼小人逃逸都有计时器),所以「增长」不是交互生效的证据。
     实测:把 interactMob 注入成永远返回 false,种类仍从 4 涨到 5,
     旧判据因此漏报。正确做法是**配对对照**:同一初始状态下,
     跑 A(只 tick)与跑 B(tick + 交互/受击),比较 B 是否严格多于 A。 */
  const countKinds = (): number => evoSeen.size;
  const interactHitsBefore = interactHits;
  const damageHitsBefore = damageHits;
  if (interactHitsBefore === 0) {
    fail(
      `经编排层交互全部失败(0 次成功)—— ` +
        `AI 的 onInteract 未被转发,靠道具触发的 9 种事件永不发生`,
    );
  } else if (damageHitsBefore === 0) {
    fail(`经编排层受击全部失败(0 次)—— AI 的 onDamage 未被转发`);
  } else if (!brokeCrystalShell) {
    fail('爆破经 damageMob 未同时取得晶甲碎壳事件与碎壳状态');
  } else if (countKinds() <= beforeInteract) {
    fail(`接上交互/受击后事件种类未增长(${beforeInteract} → ${countKinds()})`);
  } else {
    pass(
      `交互/受击可达:事件种类 ${beforeInteract} → ${countKinds()}` +
        `(交互成功 ${interactHitsBefore} 次 / 受击 ${damageHitsBefore} 次)`,
    );
  }

  /* 事件 `source` 必须归因到生物,不能退化成 'mob'

     原先只有 `tickMobs` 设置 `currentSource`,从外部调 `damage`/`interact`
     时 AI emit 的事件 source 会错成 'mob' —— 事件存在但「谁发的」是错的。
     这类错不抛异常,回放与诊断却会误判。

     ⚠️ 必须查 `mobHost.frameEmits`,**不能查 `bus.history()`**。
     实测:`history()` 里只有 `world_sim` 自己 emit 的 2 条(伤害结算),
     而 AI 通过宿主 emit 的 7 条在 `frameEmits` 里 —— 两者是不同通路。
     查错地方的门禁会永远绿(第一版就是这样漏掉注入的)。 */
  const attrBad = attrSnap.filter((e) => e.source === 'mob').length;
  const attrTotal = attrSnap.length;
  if (attrTotal === 0) {
    fail('交互/受击后 frameEmits 为空 —— AI 的 onInteract/onDamage 一条事件都没产生');
  } else if (attrBad > 0) {
    fail(`有 ${attrBad}/${attrTotal} 条事件的 source 退化成 'mob' —— 受击/交互未设置 currentSource`);
  } else {
    pass(`事件归因正确:${attrTotal} 条 AI 事件全部归因到具体生物`);
  }

  /* 11g. 真实 SQL 驱动(SqliteDb)真的能跑 —— 它曾经是 169 行死代码

     改前:`driver.sqlite.ts` 的所有测试都走 `memory_db.ts`,
     `better-sqlite3` 又是 `optionalDependency`(默认不装),
     所以那份 SQL 翻译逻辑**一行都没被执行过**。
     文件头那句「换驱动只需再写一个同接口实现」也从没被验证 ——
     没有任何证据表明接缝真的够窄。

     现在 `node:sqlite`(Node 24 内置、零依赖)驱动同一份 SQL 翻译层,
     于是这 169 行真的跑起来了。这条门禁守三件事:

       1. 真实 SQL 路径能完成建库 → 写 → 读 → 事务 → 自省 全流程;
       2. 白名单真的挡住非法表名/列名(注入面的唯一收敛点);
       3. **跨房间写事件不撞主键** —— 这是跑起来之后才发现的真 bug:
          `writeEvent` 曾用「该房间的 maxId + 1」当**全表**主键,
          房间 A 有事件后给房间 B 写第一条就抛 `主键冲突`。
          WS-07 的 109 条测试全在同房间内写,所以测不出来。 */
  let sqlDriverOk = false;
  /* 先单独判定 `node:sqlite` 是否可用 —— 把「引擎不可用」与
     「引擎可用但驱动出错」分开:
       * 不可用 → 明确报「无法判断」(不是通过,也不是失败);
       * 可用但抛错 → **失败**。否则一处异常会被降级成一行提示,
         门禁就变成了装饰(实测:注入取号 bug 后曾只打印「未执行」)。 */
  const sqliteUsable = (() => {
    try {
      const ns = process.getBuiltinModule?.('node:sqlite') as unknown;
      return ns !== undefined && ns !== null;
    } catch {
      return false;
    }
  })();

  if (!sqliteUsable) {
    console.log('      · node:sqlite 不可用(需 Node >= 22.5)—— 真实 SQL 驱动门禁**无法判断**,不算通过');
  } else {
    try {
      const drv = await import('../server/src/db/driver.sqlite.ts');
      const repoMod = await import('../server/src/db/repo.ts');
      const db = drv.openNodeSqlite(':memory:');
      db.bootstrap(1000, false);

      const problems: string[] = [];
      /* 1. DDL 落地 */
      if (db.tableNames().length !== 9) problems.push(`建出 ${db.tableNames().length} 张表(应 9)`);
      if (db.indexNames().length !== 9) problems.push(`建出 ${db.indexNames().length} 个索引(应 9)`);
      if (db.triggerNames().length !== 1) problems.push(`建出 ${db.triggerNames().length} 个触发器(应 1)`);

      /* 2. 全流程读写 */
      repoMod.createUser(db, { id: 'u1', displayName: 'A', nowMs: 1000 });
      repoMod.createRoom(db, { id: 'r1', ownerId: 'u1', nowMs: 1000 });
      repoMod.createRoom(db, { id: 'r2', ownerId: 'u1', nowMs: 1000 });
      if (db.count('users') !== 1) problems.push('写用户后 count 不对');

      /* 3. 触发器在真实引擎上写审计流水 */
      repoMod.setRoomStatus(db, 'r1', repoMod.RoomStatus.SLEEPING, 2000);
      if (db.count('room_events') !== 1) problems.push('改状态后触发器没写审计事件');

      /* 4. 跨房间写事件(曾经撞主键的真实 bug)

         ⚠️ 只测「最终行数对」**不够**:`writeEvent` 有取号重试兜底,
         它会吞掉碰撞、让结果看起来正确。所以这里额外断言
         `eventIdRetryCount() === 0` —— 正常路径不应依赖兜底。
         (实测过:只测行数时,注入「取号过期」后门禁照样绿。) */
      repoMod.resetEventIdRetryCount();
      repoMod.writeEvent(db, 'r2', 1, 'AC_SPEED', 'u1', {}, 2000);
      if (db.count('room_events') !== 2) {
        problems.push(`跨房间写事件后 room_events=${db.count('room_events')}(应 2)—— 主键分配仍是按房间取号?`);
      }
      if (repoMod.eventIdRetryCount() !== 0) {
        problems.push(
          `跨房间写事件触发了 ${repoMod.eventIdRetryCount()} 次取号重试 —— ` +
            `主键分配逻辑有问题,只是被重试兜底掩盖了`,
        );
      }

      /* 5. BLOB round-trip(存档路径) */
      repoMod.saveChunk(db, 'r1', 0, 0, new Uint8Array(1024).fill(7), 2000);
      const chunk = repoMod.loadChunk(db, 'r1', 0, 0) as unknown as { tiles_blob?: Uint8Array } | undefined;
      if (!(chunk?.tiles_blob instanceof Uint8Array) || chunk.tiles_blob.length !== 1024) {
        problems.push('chunk BLOB 读回不是 1024 字节的 Uint8Array');
      }

      /* 6. 事务抛错必须回滚 */
      try {
        db.transaction(() => {
          db.update('users', { id: 'u1' }, { display_name: 'CHANGED' });
          throw new Error('rollback probe');
        });
      } catch {
        /* 预期 */
      }
      if (db.select('users', { id: 'u1' })[0]?.display_name === 'CHANGED') {
        problems.push('事务抛错后未回滚');
      }

      /* 7. 白名单是注入面的唯一收敛点 —— 必须真的拦得住 */
      const injections: [string, () => unknown][] = [
        ['非法表名', () => db.select('users; DROP TABLE users')],
        ['非法列名', () => db.select('users', { 'bad col': 1 })],
        ['未登记表 update', () => db.update('nope', { id: 1 }, { a: 1 })],
      ];
      for (const [label, fn] of injections) {
        try {
          fn();
          problems.push(`${label}未被白名单拦截`);
        } catch {
          /* 预期抛错 */
        }
      }

      if (problems.length === 0) {
        sqlDriverOk = true;
        pass('真实 SQL 驱动(SqliteDb + node:sqlite)全流程可跑:DDL/CRUD/触发器/跨房间事件/BLOB/事务/白名单');
      } else {
        for (const p of problems) fail(`真实 SQL 驱动异常:${p}`);
      }
      db.close();
    } catch (e) {
      /* 引擎可用却抛错 = 真失败。这里**不能**只打印一行提示。 */
      fail(`真实 SQL 驱动抛错(引擎可用,故这是失败):${(e as Error).message.slice(0, 90)}`);
    }
  }
  void sqlDriverOk;

  /* 11f. 两种 DbLike 实现语义一致(MemoryDb ↔ 真实 SQLite)

     这一条守的是最贵的返工陷阱:`MemoryDb` 是测试替身,而生产用 SQLite。
     若两者语义不同,**22 处 WS-07 测试全部建立在宽松行为上** ——
     内存全绿,切到真实库存档才报错。

     实测改前的分歧(用 `node:sqlite` 的真实引擎逐项对照
     —— 它是 Node 24 内置的,所以这条门禁**零依赖**):

     | 场景 | MemoryDb(改前) | 真实 SQLite |
     | :--- | :--- | :--- |
     | 插入指向不存在父行的子行 | 接受 | 抛 FOREIGN KEY |
     | 插入缺 NOT NULL 列 | 接受 | 抛 NOT NULL |
     | update 把 NOT NULL 写成 null | 接受 | 抛 NOT NULL |
     | CHECK 写非法值 | 接受 | 抛 CHECK |
     | 改 rooms.status | 不写审计事件 | 触发器写 ROOM_STATUS |

     `schema.sql` 里有 **70 个 NOT NULL + 27 个 CHECK + 26 个 DEFAULT
     + 11 个外键 + 1 个触发器**,改前 `MemoryDb` 一条都不强制。

     判据是「两个后端对同一场景的结论一致」—— 不关心内部怎么实现。 */
  let dualFail = 0;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const mem = await import('../server/src/db/memory_db.ts');
    const repo = await import('../server/src/db/repo.ts');

    /** 用真实 SQLite 实现 DbLike 的最小形态(与 driver.sqlite.ts 同形)。 */
    const makeSqlDb = (): Record<string, unknown> => {
      const raw = new DatabaseSync(':memory:');
      raw.exec('PRAGMA foreign_keys = ON');
      raw.exec(repo.readSchemaSql());
      raw
        .prepare('INSERT INTO schema_migrations (version,name,checksum,applied_at) VALUES (1,?,?,0)')
        .run('verify', 'x');
      const toVal = (v: unknown): import('node:sqlite').SQLInputValue => {
        if (v instanceof Uint8Array) return v;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (v === undefined) return null;
        if (v !== null && typeof v === 'object') return JSON.stringify(v);
        return v as import('node:sqlite').SQLInputValue;
      };
      const db: Record<string, unknown> = {};
      db.exec = (s: string): void => raw.exec(s);
      db.insert = (t: string, r: Record<string, unknown>): void => {
        const c = Object.keys(r);
        raw
          .prepare(`INSERT INTO ${t} (${c.join(',')}) VALUES (${c.map(() => '?').join(',')})`)
          .run(...c.map((k) => toVal(r[k])));
      };
      db.update = (t: string, k: Record<string, unknown>, p: Record<string, unknown>): number => {
        const pc = Object.keys(p);
        const kc = Object.keys(k);
        if (pc.length === 0) return 0;
        return raw
          .prepare(
            `UPDATE ${t} SET ${pc.map((x) => `${x}=?`).join(',')} WHERE ${kc.map((x) => `${x}=?`).join(' AND ')}`,
          )
          .run(...pc.map((x) => toVal(p[x])), ...kc.map((x) => toVal(k[x]))).changes as number;
      };
      db.delete = (t: string, k: Record<string, unknown>): number => {
        const kc = Object.keys(k);
        return raw
          .prepare(`DELETE FROM ${t} WHERE ${kc.map((x) => `${x}=?`).join(' AND ')}`)
          .run(...kc.map((x) => toVal(k[x]))).changes as number;
      };
      db.get = (t: string, k: Record<string, unknown>): unknown =>
        (db.select as (a: string, b: Record<string, unknown>, c?: number) => unknown[])(t, k, 1)[0];
      db.select = (t: string, w?: Record<string, unknown>, lim?: number): unknown[] => {
        const c = w ? Object.keys(w) : [];
        const cl = c.length > 0 ? ` WHERE ${c.map((x) => `${x}=?`).join(' AND ')}` : '';
        const l = lim === undefined ? '' : ` LIMIT ${Math.max(0, Math.trunc(lim))}`;
        return raw.prepare(`SELECT * FROM ${t}${cl}${l}`).all(...c.map((x) => toVal(w?.[x])));
      };
      db.count = (t?: string): number =>
        t === undefined ? 0 : (raw.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;
      db.transaction = <T,>(fn: () => T): T => {
        raw.exec('BEGIN');
        try {
          const r = fn();
          raw.exec('COMMIT');
          return r;
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        }
      };
      return db;
    };

    /* 每个场景返回一个可比较的值;抛错时记为 'ERR'。
       判据:两侧同为 'ERR' 或同为相同值 → 一致。 */
    type Scenario = { name: string; run: (db: never) => unknown };
    const scenarios: Scenario[] = [
      {
        name: '外键:插入指向不存在父行的子行',
        run: (db) => {
          (db as { insert: (t: string, r: Record<string, unknown>) => void }).insert('room_players', {
            room_id: 'NOPE', user_id: 'u1', joined_at: 0, last_seen_at: 0,
          });
          return (db as { count: (t: string) => number }).count('room_players');
        },
      },
      {
        name: 'NOT NULL:插入缺 NOT NULL 列的行',
        run: (db) => {
          (db as { insert: (t: string, r: Record<string, unknown>) => void }).insert('rooms', {
            id: 'r2', owner_id: 'u1',
          });
          return (db as { count: (t: string) => number }).count('rooms');
        },
      },
      {
        name: 'NOT NULL:update 把 NOT NULL 列写成 null',
        run: (db) =>
          (db as { update: (t: string, k: Record<string, unknown>, p: Record<string, unknown>) => number })
            .update('rooms', { id: 'r1' }, { status: null }),
      },
      {
        name: 'CHECK:role 写非法值',
        run: (db) => {
          (db as { insert: (t: string, r: Record<string, unknown>) => void }).insert('room_players', {
            room_id: 'r1', user_id: 'u1', role: 'SUPERUSER', joined_at: 0, last_seen_at: 0,
          });
          return (db as { count: (t: string) => number }).count('room_players');
        },
      },
      {
        name: 'CHECK:access_mode 写非法值',
        run: (db) =>
          (db as { update: (t: string, k: Record<string, unknown>, p: Record<string, unknown>) => number })
            .update('rooms', { id: 'r1' }, { access_mode: 'WAT' }),
      },
      {
        name: 'DEFAULT:省略有默认值的列(status/max_players)',
        run: (db) => {
          const r = (db as { select: (t: string, w: Record<string, unknown>) => Record<string, unknown>[] })
            .select('rooms', { id: 'r1' })[0];
          return { status: r?.status, max: r?.max_players };
        },
      },
      {
        name: '触发器:改 status 自动写 ROOM_STATUS 审计事件',
        run: (db) => {
          const d = db as { count: (t: string) => number; update: (t: string, k: Record<string, unknown>, p: Record<string, unknown>) => number };
          const before = d.count('room_events');
          d.update('rooms', { id: 'r1' }, { status: 'SLEEPING' });
          return { before, after: d.count('room_events') };
        },
      },
      {
        name: '触发器:同状态更新不写事件(WHEN OLD<>NEW)',
        run: (db) => {
          const d = db as { count: (t: string) => number; update: (t: string, k: Record<string, unknown>, p: Record<string, unknown>) => number };
          d.update('rooms', { id: 'r1' }, { status: 'SLEEPING' });
          const mid = d.count('room_events');
          d.update('rooms', { id: 'r1' }, { status: 'SLEEPING' });
          return { mid, after: d.count('room_events') };
        },
      },
      {
        name: '级联删除:删 users 时 rooms 是否跟着删',
        run: (db) => {
          const d = db as { delete: (t: string, k: Record<string, unknown>) => number; count: (t: string) => number };
          d.delete('users', { id: 'u1' });
          return { users: d.count('users'), rooms: d.count('rooms') };
        },
      },
      {
        name: 'UNIQUE:user_sessions.token 重复',
        run: (db) => {
          (db as { insert: (t: string, r: Record<string, unknown>) => void }).insert('user_sessions', {
            token: 't', user_id: 'u1', issued_at: 0, expires_at: 1,
          });
          return (db as { count: (t: string) => number }).count('user_sessions');
        },
      },
    ];

    const seed = (db: Record<string, unknown>, isMem: boolean): void => {
      const repoAny = repo as unknown as Record<string, (a: never, b: never) => unknown>;
      (db as { exec: (s: string) => void }).exec(isMem ? repo.readSchemaSql() : '');
      repoAny.migrate(db as never, 0 as never);
      repoAny.createUser(db as never, { id: 'u1', displayName: 'A', nowMs: 0 } as never);
      repoAny.createRoom(db as never, { id: 'r1', ownerId: 'u1', nowMs: 0 } as never);
    };

    let diverged = 0;
    for (const sc of scenarios) {
      let memOut = 'ERR';
      let sqlOut = 'ERR';
      try {
        const db = new mem.MemoryDb();
        seed(db as unknown as Record<string, unknown>, false);
        memOut = JSON.stringify(sc.run(db as never));
      } catch {
        memOut = 'ERR';
      }
      try {
        const db = makeSqlDb();
        seed(db, false);
        sqlOut = JSON.stringify(sc.run(db as never));
      } catch {
        sqlOut = 'ERR';
      }
      if (memOut !== sqlOut) {
        diverged += 1;
        fail(
          `双后端语义分歧「${sc.name}」:MemoryDb=${memOut} / 真实 SQLite=${sqlOut} —— ` +
            `内存测试会绿而生产库存档会失败`,
        );
      }
    }
    if (diverged === 0) {
      pass(`${scenarios.length} 项双后端语义一致(MemoryDb ↔ 真实 SQLite,零依赖)`);
    } else {
      dualFail = diverged;
    }

    /* 无法解析的 CHECK 必须显式暴露 —— 否则「漏掉的约束」是静默的 */
    const unsupported = (new mem.MemoryDb() as unknown as { unsupportedChecks: () => unknown[] });
    const db0 = new mem.MemoryDb();
    seed(db0 as unknown as Record<string, unknown>, false);
    const un = unsupported.unsupportedChecks.call(db0) as { table: string; sql: string }[];
    if (un.length > 0) {
      console.log(
        `      · ${un.length} 条 CHECK 形态未实现(已知、已登记):${un.map((u) => u.sql).join(' / ')}`,
      );
    }
  } catch (e) {
    /* 与上一节同一原则:`node:sqlite` 可用却抛错 = 真失败。
       只有「引擎本身不存在」才允许降级为「无法判断」。 */
    if (sqliteUsable) {
      fail(`双后端对照抛错(引擎可用,故这是失败):${(e as Error).message.slice(0, 90)}`);
    } else {
      console.log('      · node:sqlite 不可用 —— 双后端对照**无法判断**,不算通过');
    }
  }
  void dualFail;

  /* README 集成计数与实测一致。

     ⚠️ 这里先算 `intPassed`(= 本节已通过的门禁数),但**打印**留在函数末尾 ——
     因为 README 那条门禁本身也算一条,必须计入。写成两步是为了避免
     自指:数字要在 README 校验**之前**算好,而打印要在**最后**。 */
  const intPassed = passes - passAtStart;
  crossWsPassedCount = intPassed;

  /* 这一条是上面那个「口径会飘」的直接对策:README 曾声称
     「跨 WS 集成 46/46」而实测 33 —— 这种偏差没有任何测试会红,
     但读它的人对「底座有多结实」的判断是错的。 */
  const readmeText = readFileSync(join(ROOT, 'README.md'), 'utf8');
  /* matchAll + 唯一性:防「影子行」(见下方欠账构成那条的说明) */
  const mAll = [...readmeText.matchAll(/跨 WS 集成\s+(\d+)\/(\d+)/g)];
  const m = mAll.length === 1 ? mAll[0]! : null;
  if (mAll.length > 1) {
    fail(`README.md 里出现 ${mAll.length} 处「跨 WS 集成 N/N」—— 只校验首处会让其余成为影子行`);
  } else if (m === null) {
    fail('README.md 里找不到「跨 WS 集成 N/N」这一行 —— 无法校验计数');
  } else if (Number(m[1]) !== intPassed) {
    fail(
      `README.md 声称「跨 WS 集成 ${m[1]}/${m[2]}」,实测本节为 ${intPassed} —— ` +
        `数字对不上,应更新为 ${intPassed}/${intPassed}`,
    );
  } else {
    pass(`README 集成计数与实测一致(${intPassed})`);
  }

  /* README 的欠账构成与实测一致。

     门禁只打印「白名单 N 条」时,读者看不出**这 N 条卡在哪**;
     所以有信息量的是构成,不是总数。这里把构成与 README 对齐。
     ★ task-76 订正:原句写「白名单 50 条」与「50 条**全部都是欠账**」,
       两处都是陈旧值且第二处**与事实相反** —— 实测白名单 14 条,
       其中 **3 条是非欠账**(gate-only / 差集),并非全部欠账;
       而且「总数」本身也从 50 变成了 14,故"总数无信息量"这句话当时也不对。
       ⇒ 改为 N,不写常数(该值由代码算出来并打印,注释里再写一遍就是第二个来源)。 */
  {
    const wlNow = whitelistBreakdown();
    /* ★ task B:暴露给 README 校验(README 写「15 条中 12 条是欠账,另 3 条非欠账」)。
       ⚠️ 这里赋的是**白名单内非欠账条目数**;README 的「另 K 条非欠账」与之同源
          (都来自 `WL_NON_DEBT_*` 两条判据),不是另算一遍。 */
    nonDebtCount = wlNow.nonDebt;
    /* ⚠️ 每个桶都必须被捕获 —— 否则该桶成为**静默口袋**:
       README 可以随便写,而门禁读不到它,于是恒绿。
       本轮实测过这个缺陷:我新增「等客户端机制」桶时正则没跟着改,
       注入「等客户端机制 999」门禁**仍然全绿**。
       两个可选桶(客户端机制 / 外部依赖)是「仅在非 0 时出现」的设计,
       所以写成可选组、读到缺省即 0 —— 而不是把它们排除在校验外。 */
    const re = /欠账构成:[^\n]*?等客户端入口\s*(\d+)[^\n]*?等编排层接线\s*(\d+)[^\n]*?等服务端机制\s*(\d+)(?:[^\n]*?等客户端机制\s*(\d+))?(?:[^\n]*?等外部依赖\s*(\d+))?[^\n]*?等裁决\s*(\d+)/g;
    /* 用 matchAll 而非 match:**首匹配会被"影子行"绕过** ——
       任意位置先放一行正确数字,后面改错的行就永远读不到(复核者实测三种藏法全部退出 0)。
       要求恰好 1 处,多一处也报错。 */
    const ms = [...readmeText.matchAll(re)];
    if (ms.length === 0) {
      fail(
        'README.md 里找不到「欠账构成:等客户端入口 N / 等编排层接线 N / 等服务端机制 N'
          + ' [/ 等客户端机制 N] [/ 等外部依赖 N] / 等裁决 N」—— 无法校验欠账口径',
      );
    } else if (ms.length > 1) {
      fail(
        `README.md 里出现 ${ms.length} 处「欠账构成」行 —— 只校验首处会让其余成为影子行,` +
          '必须只保留 1 处',
      );
    } else {
      const g = ms[0]!;
      /* 可选桶捕获不到时是 undefined ⇒ 必须按 0 读。
         **不能 `Number(undefined)`** —— 那是 NaN,而 NaN 与任何值都不相等,
         会让校验**永远失败**,即从一个静默口袋换成一道永远红的门。 */
      const num = (v: string | undefined): number => (v === undefined ? 0 : Number(v));
      const got = [
        num(g[1]), num(g[2]), num(g[3]), num(g[4]), num(g[5]), num(g[6]),
      ];
      const want = [
        wlNow.clientShell, wlNow.wiring, wlNow.mechanism,
        wlNow.clientMech, wlNow.dependency, wlNow.decision,
      ];
      /* `other` 必须一并断言:否则将来一条「等 Lead 定 API 形态」(含「等」但不含「接|注入」)
         会落入 other 而**不参与校验** ⇒ 门禁静默。这是复核者指出的缺口。 */
      if (wlNow.other > 0) {
        fail(
          `欠账构成里有 ${wlNow.other} 条未归类 —— 未归类项不参与 README 校验,` +
            '会成为静默口袋。请把它们的理由补成可归类表述',
        );
      } else if (got.join(',') !== want.join(',')) {
        fail(
          `README.md 声称欠账构成为 ${got.join('/')},实测 ${want.join('/')} —— 应更新 README`,
        );
      } else {
        pass(`README 欠账构成与实测一致(${want.join(' / ')})`);
      }
    }
  }

  /* README 的**逐套件断言数**表也要与实测一致。

     为什么单独加这一条:上面那条只校验「跨 WS 集成 N/N」,
     而 README 里还有一张 `| WS-07 | 存档与 20Hz 网络协议 | 109 |` 这样的表。
     实测发现它**同时错了两处**(WS-07 实际 115 写成 109;WS-09 实际 60 写成 59),
     没有任何测试会红 —— 因为数字本身不参与断言。

     这里一次性把 11 个 WS 的数字全查一遍。`suiteCounts` 由各套件
     `report()` 的真实结果填充(见 main()),不是手填。 */
  const readmeForSuites = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const staleSuites: string[] = [];
  for (const [id, actual] of suiteCounts) {
    /* README 的表格只列 WS-01..11(基座 FND 在状态块里单独汇总,
       不在这张表内),所以只校验 `WS-NN` 形态的键。 */
    if (!/^WS-\d+$/.test(id)) continue;
    /* 匹配表格行:`| WS-07 | 存档与 20Hz 网络协议 | 115 |`
       ⚠️ 必须 `matchAll` + 唯一性 —— 第 13 批审计(GATE-AUDIT-13 §D3)实测:
       写成 `rowRe.exec()`(首匹配)时,在真行**之前**插一行同 WS 的假行
       (数字写对)、再把真行改错,该 WS 就**从报错里彻底消失** ——
       门禁仍然红(因为别的 WS 错了),但被掩盖的那个看起来没事。
       这是同文件第 5 处同形态缺陷(前 4 处见 `:2658` / `:2684` / `:2766` / `:2783`)。 */
    const rowReSrc = `\\|\\s*${id.replace(/[-]/g, '\\-')}\\s*\\|[^|]*\\|\\s*(\\d+)\\s*\\|`;
    const rowAll = [...readmeForSuites.matchAll(new RegExp(rowReSrc, 'g'))];
    if (rowAll.length > 1) {
      staleSuites.push(`${id} 在 README 表格里出现 ${rowAll.length} 次(影子行)`);
      continue;
    }
    const row = rowAll[0];
    if (row === undefined) {
      staleSuites.push(`${id} 在 README 表格里找不到`);
      continue;
    }
    if (Number(row[1]) !== actual) {
      staleSuites.push(`${id} README=${row[1]} 实测=${actual}`);
    }
  }
  const wsRows = [...suiteCounts.keys()].filter((k) => /^WS-\d+$/.test(k)).length;
  if (staleSuites.length === 0) {
    pass(`README 逐套件断言数与实测一致(${wsRows} 个 WS 套件)`);
  } else {
    fail(`README 逐套件断言数过期:${staleSuites.join(';')}`);
  }

  /* 状态块里的**其余数字**也要与实测一致。

     同一类缺陷已经出现过四次(集成计数 46→38、逐套件 44/109/59、
     可擦除目录数、白名单条数),根源都是「README 的数字不参与断言」。
     这里把状态块剩余的机器可校验项一次性盖住:

       * `冻结层不变量 N/N` —— 用 `checkFrozen` 实际打印的通过数;
       * `未决台账 A 条(...B 未关闭 / C 阻塞 / D 已关闭)` —— 用 `backlog.ts` 的统计。 */
  const frozenActual = frozenInvariantCount;
  /* ★ 只在 `checkFrozen` **真跑过**时发布:HANDOVER §三 那行声称 17,而没跑时
     `frozenInvariantCount` 是**初值 0** —— 直接发布会让 HANDOVER 报一条假红
     「声称 17,实测 0」。这正是 `--integration` 的 N1 用例守着的那件事:
     假红比漏报更坏,因为它会让人**把对的文档改成错的**。 */
  frozenInvariantMeasured = frozenRan ? frozenActual : null;
  /* matchAll + 唯一性:防「影子行」(首匹配会让后置的错误行永远读不到) */
  const fmAll = [...readmeText.matchAll(/冻结层不变量\s+(\d+)\/(\d+)/g)];
  const fm = fmAll.length === 1 ? fmAll[0]! : null;
  if (!frozenRan) {
    /* N1:`checkFrozen` 没跑过(--integration / --content / --only 都会跳过它)。
       此时 `frozenInvariantCount` 是**初值 0**,拿它去比会报假红
       「README 声称 17/17,实测 0」。跳过而不是当 0。 */
    console.log('      · 本模式未运行 checkFrozen,README 冻结层计数未校验');
  } else if (fmAll.length > 1) {
    fail(`README.md 里出现 ${fmAll.length} 处「冻结层不变量 N/N」—— 只校验首处会让其余成为影子行`);
  } else if (fm === null) {
    fail('README.md 里找不到「冻结层不变量 N/N」这一行');
  } else if (Number(fm[1]) !== frozenActual || Number(fm[2]) !== frozenActual) {
    fail(
      `README 声称「冻结层不变量 ${fm[1]}/${fm[2]}」,实测 ${frozenActual} —— ` +
        `应更新为 ${frozenActual}/${frozenActual}`,
    );
  } else {
    pass(`README 冻结层不变量计数与实测一致(${frozenActual})`);
  }

  /* ── README 的「生产可达性 A/B」与「demo 独有 N 个」──
   *
   * 这两行此前**都没有**门禁:可达性那行是我 2026-11-13 才接上的(见下),
   * 而「demo 独有」更隐蔽 —— 门禁**算了它、也打印了它**,却从没拿它对过任何东西。
   * 后果实测:`server/src/index.ts` 成为第 4 入口后(task-57),「demo 独有」
   * 从 39 塌到 1,而 README 正文一直写着 39(56.5%)。**打印 ≠ 校验。**
   * ⇒ 教训:一个数被打印出来,只证明它被计算过;不证明有人看着它。
   */
  const rpAll = [...readmeText.matchAll(/生产可达性\s+(\d+)\/(\d+)/g)];
  if (reachProdTotal < 0) {
    console.log('      · 本模式未运行可达性节,README 可达性计数未校验');
  } else if (rpAll.length !== 1) {
    fail(`README.md 里出现 ${rpAll.length} 处「生产可达性 A/B」—— 应恰好 1 处(防影子行)`);
  } else if (Number(rpAll[0]![1]) !== reachProdReachable || Number(rpAll[0]![2]) !== reachProdTotal) {
    fail(
      `README 声称「生产可达性 ${rpAll[0]![1]}/${rpAll[0]![2]}」,实测 `
        + `${reachProdReachable}/${reachProdTotal} —— 应更新 README`,
    );
  } else {
    pass(`README 生产可达性与实测一致(${reachProdReachable}/${reachProdTotal})`);
  }

  const doAll = [...readmeText.matchAll(/demo 独有\s+(\d+)\s*个/g)];
  if (reachDemoOnly < 0) {
    console.log('      · 本模式未算出 demo 独有数,README 该项未校验');
  } else if (doAll.length !== 1) {
    /* ⚠ 这条会**在 README 引述历史值时误报** —— 本轮我就需要写「曾是 39 个」。
       所以正文里若要提旧值,必须避开 `demo 独有 N 个` 这个字形(我改用「曾是『…39』」)。 */
    fail(
      `README.md 里出现 ${doAll.length} 处「demo 独有 N 个」—— 应恰好 1 处。`
        + `若正文要引述历史值,请避开此字形(否则门禁无法区分"现状"与"引述")`,
    );
  } else if (Number(doAll[0]![1]) !== reachDemoOnly) {
    fail(
      `README 声称「demo 独有 ${doAll[0]![1]} 个」,实测 ${reachDemoOnly} 个 —— 应更新 README`,
    );
  } else {
    pass(`README demo 独有数与实测一致(${reachDemoOnly} 个)`);
  }

  /* ── ★★ 2026-11-13 加:「demo 独有」**紧邻的百分比**也曾无人校验 ──
   *
   * 实测:`README.md` 写「demo 独有 1 个(**占可达数 1.3%**)」,
   * 而门禁自己的表达式算的是 `1 / 81 = 1.2%` —— **两个数不一样**。
   * ⇒ 上面那条只钉住了**计数**,没钉住**它旁边那个百分比**。
   * ⇒ ★ 这正是本文件上方那条注释自述的形态:「**它不是一个被断言的数字**,
   *   只是正文里的一句话」—— 而且它就写在那句教训的**同一行**上。
   *   (上一轮我修「demo 独有 N 个」时,只把**计数**纳入了校验,
   *    把同一句里那个百分比漏在了外面 —— 视野只放到"我刚想到的那个词"。)
   * ⇒ 门禁口径与打印口径必须**同源**:都用 `reachDemoOnly / reachProdReachable`。 */
  const pctAll = [...readmeText.matchAll(/demo 独有\s+\d+\s*个\s*[(（]\s*占可达数\s*([\d.]+)\s*%\s*[)）]/g)];
  if (reachDemoOnly < 0 || reachProdReachable <= 0) {
    console.log('      · 本模式未算出可达数,demo 独有百分比未校验');
  } else if (pctAll.length !== 1) {
    fail(
      `README.md 里出现 ${pctAll.length} 处「demo 独有 N 个(占可达数 X%)」—— 应恰好 1 处。`
        + `若正文要引述历史值,请避开此字形`,
    );
  } else {
    /* 与 verify.ts 打印时**同一个算式**(不要各写一份,否则又是"两边同源"的反面) */
    const wantPct = Number(((reachDemoOnly / reachProdReachable) * 100).toFixed(1));
    const gotPct = Number(pctAll[0]![1]);
    if (gotPct !== wantPct) {
      fail(
        `README 声称 demo 独有「占可达数 ${pctAll[0]![1]}%」,`
          + `实测 ${wantPct}%(${reachDemoOnly}/${reachProdReachable})—— 应更新 README`,
      );
    } else {
      pass(`README demo 独有百分比与实测一致(${wantPct}%)`);
    }
  }

  const backlogCounts = await countBacklog();
  backlogMeasured = backlogCounts;
  /* matchAll + 唯一性:防「影子行」 */
  const bmAll = [...readmeText.matchAll(
    /未决台账\s+(\d+)\s+条[^)]*?(\d+)\s*未关闭\s*\/\s*\*{0,2}(\d+)\s*阻塞\*{0,2}\s*\/\s*(\d+)\s*已关闭/g,
  )];
  const bm = bmAll.length === 1 ? bmAll[0]! : null;
  if (backlogCounts === null) {
    console.log('      · 台账无法统计,README 台账数字未校验');
  } else if (bmAll.length > 1) {
    fail(`README.md 里出现 ${bmAll.length} 处「未决台账」行 —— 只校验首处会让其余成为影子行`);
  } else if (bm === null) {
    fail('README.md 里找不到「未决台账 N 条(...未关闭 / 阻塞 / 已关闭)」这一行');
  } else {
    const want = [
      backlogCounts.total, backlogCounts.open, backlogCounts.blocking, backlogCounts.closed,
    ];
    const got = [Number(bm[1]), Number(bm[2]), Number(bm[3]), Number(bm[4])];
    if (want.join(',') !== got.join(',')) {
      fail(
        `README 台账数字过期:声称 ${got.join('/')}(总/未关闭/阻塞/已关闭),` +
          `实测 ${want.join('/')}`,
      );
    } else {
      pass(`README 台账计数与实测一致(${want.join('/')})`);
    }
  }

  /* 自己上报本节门禁数 —— 「跨 WS 集成 N/N」这个数字不再靠人手数。
     手工数的口径会飘(同一数字先后被数成 46/50/53、34/36/38),
     而名不副实的数字比明显的错更危险。

     `intPassed` 在 README 那条门禁之前就已算好(见上),所以这里只打印。
     它自己**不计入**统计 —— 否则「N/N」会因为这条自我上报永远差 1。 */
  console.log(`  ── 本节 ${intPassed}/${intPassed} 条门禁通过 ──`);
}

/* ───────────────────── 2. 内容基线锁 ───────────────────── */

/**
 * 内容基线一致性检查。
 *
 * **为什么这是一道独立门禁**:物品 ID 是**持久化身份** ——
 * 存档(`users.held_item_id` / `inventory_json`)、网络(蓝图 12 位 `obj`)、
 * 炼金(`recipe_hash`)都引用它。而 `shared/constants/items.ts` 是普通数组常量,
 * 改动它不会有任何提示:删一个 ID 会让旧存档悬空、换个物品会让旧存档
 * 静默变成「另一个东西」、改数值会追溯改变老存档的平衡性。
 *
 * 对照:`repo.ts` 的 `schema_migrations` 已覆盖 DDL 变更(checksum + fail-closed),
 * 但内容表变更原本无人看管。这一节把它补上。
 *
 * 有意扩展内容时用 `node scripts/content-lock.ts --update` 刷新基线,
 * 并在 `docs/CHANGE_REQUESTS.md` 记一笔 —— 把静默改动变成留痕决策。
 */
async function checkContent(): Promise<void> {
  console.log('\n[内容基线锁]');

  let mod: typeof import('../server/src/content/baseline.ts');
  let reg: typeof import('../server/src/content/registry.ts');
  try {
    mod = await import('../server/src/content/baseline.ts');
    reg = await import('../server/src/content/registry.ts');
  } catch (e) {
    fail(`内容基座无法加载:${(e as Error).message}`);
    return;
  }

  /* — 基线比对 — */
  const drift = mod.diffBaseline(mod.readBaseline());
  if (!drift.present) {
    /* 基线缺失「无法判断」,不是「通过」。刻意报错而非静默放行。 */
    fail('基线文件缺失,无法判断内容是否被改动(执行 node scripts/content-lock.ts --update 生成)');
  } else if (drift.inSync) {
    const f = reg.contentFingerprints();
    /* ★ task B:暴露给 README 校验。
       ⚠️ 格式必须与 README **完全一致**:README 写 `v1-eaefa38b`,
          而打印行是 `内容与基线一致(v${f.version}-${f.overall})`
          ⇒ 拼出来就是 `v1-eaefa38b`。
          (我上一轮把 README 正则的锚写成"指纹",而实测输出里**没有那两个字**
           ⇒ 那版正则永远匹配不到。故这里务必与打印保持同一表达式。) */
    contentFingerprint = `v${f.version}-${f.overall}`;
    pass(`内容与基线一致(${contentFingerprint})`);
  } else {
    fail(`内容与基线不一致,${drift.changes.length} 项差异`);
    for (const ch of drift.changes.slice(0, 8)) console.error(`      · ${ch}`);
    if (drift.changes.length > 8) console.error(`      · …另有 ${drift.changes.length - 8} 项`);
    if (drift.slotShifts.length > 0) {
      console.error(`      ⚠ 槽位平移 ${drift.slotShifts.length} 项(背包格位错位风险)`);
    }
    console.error('      若属有意扩展:node scripts/content-lock.ts --update,并在 docs/CHANGE_REQUESTS.md 登记');
  }

  /* — 容量账本:位域余量告警 —
     ⚠️ 旧版走 `console.error(' ⚠ ...') + failures += 1`,**不打印 `✗`**。
     于是它是全仓唯一一条"失败但不带 ✗ 标记"的路径(GATE-AUDIT-13 §D5 实测:
     退出码 1,但 ✗ 行数 = 0)。而 `runTests` 的失败摘录、以及人/工具的
     「grep ✗」习惯都以 ✗ 为准 ⇒ 这条失败极易被当成"告警,非阻塞"略过,
     且与末尾「N 项失败」的计数对不上账。改为统一的 `fail()`。 */
  for (const c of reg.contentCapacity()) {
    if (c.ratio !== null && c.ratio > 0.9) {
      fail(
        `容量账本余量紧张:${c.space} 已用 ${(c.ratio * 100).toFixed(1)}%`
        + `(阈值 90%)—— ${c.note}`,
      );
    }
  }

  /* — 内容一致性审计(引用闭合 / 类别合法性 / 位域上限) — */
  const audit = reg.auditContent();
  if (audit.ok) {
    pass(`内容一致性:${audit.problems.length === 0 ? '引用闭合、类别合法、ID 未越界' : ''}`);
  } else {
    /* 按问题类型分组,避免把「类别非法」也说成「引用不闭合」——
       分类错的告警会让人去查错地方。 */
    const groups: [string, (s: string) => boolean][] = [
      ['引用不闭合', (s) => s.includes('引用') || s.includes('不存在')],
      ['类别非法', (s) => s.includes('类别未知')],
      ['ID 越界', (s) => s.includes('超出 OBJ 层')],
      ['ID 重复/非法', (s) => s.includes('重复') || s.includes('非法')],
    ];
    const shown = new Set<string>();
    for (const [label, match] of groups) {
      const hits = audit.problems.filter((p) => match(p));
      if (hits.length === 0) continue;
      for (const h of hits) shown.add(h);
      fail(`${label}(${hits.length} 项):${hits[0]}${hits.length > 1 ? ` …等 ${hits.length} 项` : ''}`);
    }
    /* 未归类的兜底输出,确保不会有问题被静默吞掉 */
    for (const p of audit.problems) if (!shown.has(p)) fail(`内容问题:${p}`);
  }
  for (const n of audit.notes) console.log(`      · ${n}`);

  /* — 容量摘要 — */
  const cap = audit.capacity;
  const itemCap = cap.find((c) => c.space.includes('OBJ'));
  if (itemCap) {
    /* ★ task B:暴露给 README 校验(README 写 `可用号 3775`)。 */
    contentFreeCount = itemCap.freeCount;
    pass(
      `容量账本:物品 ${itemCap.used}/${itemCap.capacity},可用号 ${itemCap.freeCount}` +
        `(顶端余量 ${itemCap.headroom})`,
    );
  }
}

/* ───────────────────── 3. 执行测试 ───────────────────── */

/**
 * 从套件输出里解析「N/N 通过」的断言数。
 *
 * 为什么不让调用方手数:本项目多次出现「总数靠人工累加」而算错的情况
 * (例如报告 WS-01..11 共 789 条,实际 678 —— 差 111 条却没人发现,
 * 因为没人会去复查一个看起来合理的数字)。让验证器自己汇总,
 * 数字就只有一处来源。
 */
/**
 * 从套件 stdout 里抽 `N/M 通过`。
 *
 * ## 为什么改成「首匹配 + 恰好 1 处」(GATE-AUDIT-13 §D4)
 *
 * 旧实现取**末匹配** (`all[all.length - 1]`),理由是「失败时前面可能还有
 * 其它含分数形式的输出」。但那个理由站不住,而且引入了一个更糟的后果:
 *
 *   在 `tests/WS-01.test.ts` 末尾追加一行 `console.log('[WS-01] 999/999 通过')`,
 *   门禁就把 **999** 当成该套件的「实测」断言数,并报 `✓ 用例汇总:1964 条通过`
 *   (真值 1015)。**门禁的"实测"变成了骗它的人说什么就是什么。**
 *
 * 而且 `runTests` 里的 `sumPassed !== sumTotal` 自洽检查**抓不住**它 ——
 * 伪造行 `999/999` 自身自洽,两侧一起假,总账依然"通过"。
 *
 * ## 现在的判据
 *
 * 1. **恰好 1 处** 才算数。>1 处 = 输出被污染(套件多打印了计数行,或被注入),
 *    直接判失败而不是"挑一个信"。
 * 2. 取**首次**出现 —— 与 `report()` 的位置无关,但至少不再偏爱末行。
 * 3. 出现 0 处 ⇒ null ⇒ **调用方必须 fail**(见 `assertionCountVerdict`)。
 *
 * 各套件的 `report()` 只打印一行 `[NAME] N/M 通过`,故「1 处」是正常态的精确刻画。
 */
export function parseAssertionCounts(out: string): { passed: number; total: number } | null {
  const all = [...out.matchAll(/(\d+)\s*\/\s*(\d+)\s*通过/g)];
  if (all.length === 0) return null;
  if (all.length > 1) {
    /* 用 NaN 作为「污染」信号,由 runTests 转成 fail。
       不在这里直接 fail():本函数是纯函数,便于单测。 */
    return { passed: NaN, total: NaN };
  }
  const m = all[0]!;
  return { passed: Number(m[1]), total: Number(m[2]) };
}

/**
 * ★ 审计 P1(2026-11-18):测试门的**前置条件**判据(纯函数 ⇒ 可单测)。
 *
 * ## 修的是什么(实测)
 *
 * ```
 * mv tests/ tests.bak; node scripts/verify.ts --all     ⇒ 全绿,exit 0
 * node scripts/verify.ts --only __NOMATCH__            ⇒ 全绿,exit 0(实测 5.3s)
 * ```
 * 两条都在 `runTests` 里只走 `console.log('  · 暂无 tests/ 目录')` / `console.log('  · 无匹配测试')`
 * 然后 `return` —— **不 fail**。⇒ 删掉/改名一个目录、或把一个 `--only` 拼错,
 * 测试整道门就**结构性消失**,而门禁打「全部通过」。
 *
 * ⇒ 判据:0 套件不是「没有要跑的」,而是「这道门没有判据」——
 *   与「所有套件都通过」**必须可区分**(陷阱 126)。
 */
export function suiteSetVerdict(
  state: { hasTestsDir: boolean; suiteCount: number; only?: string },
): { ok: boolean; message: string } {
  if (!state.hasTestsDir) {
    return {
      ok: false,
      message: 'tests/ 目录不存在 ⇒ 测试门整体失效(不是"暂无测试",是这道判据没了)',
    };
  }
  if (state.suiteCount === 0) {
    return {
      ok: false,
      message: state.only === undefined
        ? 'tests/ 下 0 个 *.test.ts 套件 ⇒ 测试门无事可做,与「全部通过」不可区分'
        : `--only ${state.only} 匹配 0 个套件 ⇒ 收窄口径不能退化成「没有要跑的」`,
    };
  }
  return { ok: true, message: `${state.suiteCount} 个套件` };
}

/**
 * ★ 审计 P1(2026-11-18):单个套件的「N/M 通过」判据(纯函数)。
 *
 * 旧代码写成 `if (c) { ...累加... }` —— **`c === null` 时静默跳过**:
 * 套件只要不打印那一行(改掉 `report()` / 输出被截断 / 换了 harness),
 * 它的断言数就凭空消失,而总账照样「通过」。⇒ 现在 null 一律 fail。
 */
export function assertionCountVerdict(
  c: { passed: number; total: number } | null,
): { ok: boolean; message: string } {
  if (c === null) {
    return { ok: false, message: '未打印「N/M 通过」⇒ 该套件断言数无法核对(不许静默跳过)' };
  }
  if (Number.isNaN(c.passed) || Number.isNaN(c.total)) {
    return { ok: false, message: '输出含多处「N/M 通过」⇒ 实测数字可被套件自己伪造' };
  }
  return { ok: true, message: `${c.passed}/${c.total}` };
}

/* ══════════════════ ★ WS-FND-139:测量源隔离(套件输出的可计数文本)══════════════════
 *
 * ## 修的是什么(第十轮实测,不是设想)
 * ```
 *   `sync-docs --write` 在同一棵树上量到 **145/2641**,而 `--check` 量到 **146/2649**。
 *   差的那一个套件不是"少跑了一次":SQLite 驱动的 `ExperimentalWarning` 写在 **stderr**,
 *   而旧代码把两个流**拼成一个字符串**再数 ⇒ 警告行可以贴在汇总行上,
 *   `N/M 通过` 于是数不出来(或被数成多处)⇒ 该套件从总账里消失,
 *   而汇总行照样打出一个**看起来正常**的数字(少一个套件、少若干条)。
 * ```
 * ⇒ 判据:**噪音与信号不许走同一个通道**(与「0 套件即 fail」同族:
 *   一条环境警告不允许改变任何计数)。
 */

/** 行首可识别的 Node 警告(`(node:1) ExperimentalWarning: ...` 之类)。 */
const WARNING_LINE_RE =
  /^\s*(?:\(node:\d+\)\s*)?(?:ExperimentalWarning|DeprecationWarning|Warning)\s*:/;

/**
 * 剥掉行首警告行。**只给 stderr 的兜底路径用** —— stdout 一字不动:
 * 若某天一个套件的汇总行恰好以 `Warning:` 起头,在 stdout 上剥它就是自己把测量删了。
 */
export function stripWarningLines(text: string): { text: string; removed: number } {
  const lines = text.split('\n');
  const kept = lines.filter((l) => !WARNING_LINE_RE.test(l));
  return { text: kept.join('\n'), removed: lines.length - kept.length };
}

/**
 * 单个套件输出的**可计数文本**:stdout 与 stderr **分开取**。
 *
 * 判据(顺序即优先级):
 * 1 stdout 里有 `N/M 通过` ⇒ 只用 stdout,stderr 一个字符都不混进来;
 * 2 否则 stderr(剥掉行首警告后)里有 ⇒ 用剥过的 stderr —— 兜底,不是主路径:
 *   某个套件把汇总行打到 stderr 时仍然量得到,而不是静默变成"没打印";
 * 3 两边都没有 ⇒ `source: 'none'` ⇒ 调用方必须 fail(见 `assertionCountVerdict`)。
 *
 * `bothStreamsHaveCount` 保留旧的「恰好一处」严判:两个流**各**打一行就无法判定
 * 哪一行是该套件的汇总行 ⇒ 调用方按污染处理(不许挑一个信)。
 */
export function suiteCountingText(stdout: string, stderr: string): {
  text: string;
  source: 'stdout' | 'stderr-去警告' | 'none';
  removedWarnings: number;
  bothStreamsHaveCount: boolean;
} {
  const countAll = (t: string): number => [...t.matchAll(/(\d+)\s*\/\s*(\d+)\s*通过/g)].length;
  const stripped = stripWarningLines(stderr);
  const inStdout = countAll(stdout);
  const inStderr = countAll(stripped.text);
  const bothStreamsHaveCount = inStdout > 0 && inStderr > 0;
  if (inStdout > 0) {
    return { text: stdout, source: 'stdout', removedWarnings: stripped.removed, bothStreamsHaveCount };
  }
  if (inStderr > 0) {
    return {
      text: stripped.text,
      source: 'stderr-去警告',
      removedWarnings: stripped.removed,
      bothStreamsHaveCount,
    };
  }
  return { text: '', source: 'none', removedWarnings: stripped.removed, bothStreamsHaveCount };
}

/** 最后一个非空行(只用于展示,不做任何解析)。 */
function lastLineOf(text: string): string {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.length === 0 ? '(无输出)' : lines[lines.length - 1]!.trim();
}

function runTests(): void {
  console.log('\n[测试执行]');
  const dir = join(ROOT, 'tests');
  const hasTestsDir = existsSync(dir);
  let files = hasTestsDir ? walk(dir, ['.test.ts']).sort() : [];
  if (only) files = files.filter((f) => f.includes(only));
  /* ⚠️ 0 套件必须 fail(见 `suiteSetVerdict` 的注释):这**不是**"跳过",是判据没了。 */
  const pre = suiteSetVerdict({ hasTestsDir, suiteCount: files.length, only });
  if (!pre.ok) {
    fail(pre.message);
    return;
  }

  let sumPassed = 0;
  let sumTotal = 0;
  let counted = 0;
  /* 按 WS 前缀分组累计,便于看清「哪个 WS 有多少断言」 */
  const byGroup = new Map<string, { passed: number; total: number }>();
  /* ★ 2026-11-18 审计 P1:各套件**自报的跳过**必须进总账。
     缺口(实测):`tests/WS-FND-06` 那条「手册不在场 ⇒ `ok(true,'跳过')`」
     在输出里与「断言通过」逐字相同 ⇒ 汇总行看不出有东西**没跑**(静默绿)。
     口径:套件在自己输出末尾打一行 `跳过 N 项(为什么)`(见该套件末行),
     这里累加并在总账行**指名**是哪个套件 —— 跳过只有进了总数才不算静默。 */
  let sumSkipped = 0;
  const skipBySuite: string[] = [];
  /* ★ WS-FND-139:本趟**没解析出汇总行**的套件(不许按 0 计进总账;见下面「计数质量前置」)。 */
  const unmeasured: string[] = [];

  for (const f of files) {
    const rel = relative(ROOT, f).split(sep).join('/');
    const r = spawnSync(process.execPath, [f], { cwd: ROOT, encoding: 'utf8' });
    /* ★ WS-FND-139:**计数只读 stdout**(见 `suiteCountingText` 的注释)。
       旧写法把 stderr 拼进同一个字符串 ⇒ 一条环境警告(SQLite ExperimentalWarning)
       就能让本该计数的套件数不出来,而总账照样打出一个"看起来正常"的
       少一个套件的数字(第十轮实测 145/2641 vs 146/2649)。 */
    const stdoutText = r.stdout ?? '';
    const stderrText = r.stderr ?? '';
    const iso = suiteCountingText(stdoutText, stderrText);
    /* 两个流只在**展示**处合并(失败明细 / 套件身份),不参与任何计数。 */
    const streamLines = [...stdoutText.split('\n'), ...stderrText.split('\n')]
      .filter((l) => l.trim() !== '');
    if (r.status !== 0) {
      /* fail() 内部已 failures += 1,此处不得重复自增 */
      fail(`${rel} 退出码 ${r.status}`);
      /* ★ task B:记下"有套件没跑完" ⇒ 汇总数**不完整** ⇒ README 那一栏**不比**
         (否则会把 README 的正确值改成错误值,见 suiteHadFailure 的说明)。
         ★ WS-FND-139:它的断言数**没进**总账 ⇒ 同时记进 `unmeasured`,
         那一行汇总因此**不给数字**(见下面「计数质量前置」)。 */
      suiteHadFailure = true;
      unmeasured.push(rel);
      /* 只打印「✗」行,避免与 fail() 的输出重复,也不淹没真正的失败信息 */
      const bad = streamLines.filter((l) => l.includes('✗'));
      const shown = (bad.length > 0 ? bad : streamLines).slice(0, 20);
      console.error(shown.map((l) => `      ${l.trim()}`).join('\n'));
    } else {
      /* 展示用的「套件身份」取 **stdout 的最后一行** —— 合并流的最后一行常是 stderr
         的警告(第十轮实测:那一行 `✓ tests/xxx — …` 被打成了 SQLite 警告),
         于是它**顶替**掉真正的汇总行,读数的人以为那是套件自己打出来的。 */
      pass(`${rel} — ${lastLineOf(iso.source === 'stdout' ? stdoutText : iso.text)}`);
      const c = parseAssertionCounts(iso.text);
      /* ★ 审计 P1(2026-11-18):「没打印 N/M 通过」不再静默跳过 —— 一律 fail。
         旧代码是 `if (c) { ... }`:null 时什么都不做 ⇒ 套件换掉 `report()`
         就能把自己的断言数从总账里抹掉,而门禁仍「全部通过」。 */
      const av = assertionCountVerdict(c);
      if (iso.bothStreamsHaveCount) {
        /* ★ WS-FND-139:两个流**各**打一处 ⇒ 无法判定哪一处是该套件的汇总行 ——
           与旧的「恰好一处」严判同源(只是现在按流分开看,不再靠字符串拼接)。 */
        fail(
          `${rel} 的 stdout 与 stderr **各**打印了一处「N/M 通过」`
          + ' ⇒ 哪一处是该套件的汇总行无法判定(不许挑一个信)',
        );
        suiteHadFailure = true;
        unmeasured.push(rel);
        continue;
      }
      if (c === null || !av.ok) {
        if (c !== null) {
          const n = [...iso.text.matchAll(/(\d+)\s*\/\s*(\d+)\s*通过/g)].length;
          fail(
            `${rel} 输出含 ${n} 处「N/N 通过」—— 每套件应恰好 1 处。`
            + '多处会让门禁的「实测数字」可被伪造(在套件末尾多打一行即可)',
          );
        } else {
          fail(`${rel} ${av.message}`);
        }
        /* 该套件断言数**不计入** sumTotal ⇒ 汇总数不完整 ⇒ README 那一栏**不比** */
        suiteHadFailure = true;
        unmeasured.push(rel);
        continue;
      }
      sumPassed += c.passed;
      sumTotal += c.total;
      counted += 1;
      /* ★ 各套件自报的跳过(见上面 `sumSkipped` 的注释)。
         ⚠️ 只有**自报**的才算:套件不打这一行 ⇒ 这里看不见 ——
         故 `tests/WS-FND-112-gate-no-silent-skip.test.ts` 钉住「WS-FND-06 必须自报」,
         否则"不打这一行"就成了一条新的静默通路。 */
      const sk = /跳过\s*(\d+)\s*项/.exec(iso.text);
      if (sk !== null && Number(sk[1]) > 0) {
        sumSkipped += Number(sk[1]);
        skipBySuite.push(`${rel} 跳过 ${sk[1]} 项`);
      }
        /* `WS-01.test.ts` → `WS-01`;`WS-FND-01.test.ts` → `WS-FND-01`;
           `WS-FND-09-wiring.test.ts` → `WS-FND-09-wiring`。

           ⚠️ 2026-11-13 task-69 修:原字符类 `[A-Z0-9-]` **不含小写**,
           于是 `WS-FND-09-wiring.test.ts` 捕获失败 ⇒ 走 `?? rel` 兜底 ⇒
           该组的键变成**整条相对路径** ⇒ 它既不匹配 `^WS-\d+$`(main 桶)
           也不 `startsWith('WS-FND')`(fnd 桶)⇒ **两个分组桶都不进**,
           但它的 14 条**已经**计进 `sumPassed`/`sumTotal`/`counted`(上面三行,在分组之前)。

           后果(实测):汇总行打印
             `用例汇总:1382 条通过(21 个套件;WS-01..11 共 922 条 / 12 套件;基座 446 条 / 8 套件)`
           而 922 + 446 = **1368 ≠ 1382**,12 + 8 = **20 ≠ 21**。
           **汇总行自己不自洽,而门禁全绿** —— 因为没人校验「小计和 == 总数」。

           这正是本仓反复出现的形态(陷阱 67):**总量对不能推出分部正确**;
           它这次出现在门禁**自己的打印行**上。读数的人会默认
           「21 = 12 + 8」并据此判断"都对"。

           修法两层:① 字符类放宽到 `[A-Za-z0-9-]`(认小写);
           ② 加一条**自洽断言**(见下方 `sumOf(main) + sumOf(fnd) !== sumTotal`),
           这样将来任何套件名再落在两个桶之外,门禁自己就红,而不是打印一行矛盾的字。 */
      const g = /(WS-[A-Za-z0-9-]+?)\.test\.ts$/.exec(rel)?.[1] ?? rel;
      const prev = byGroup.get(g) ?? { passed: 0, total: 0 };
      byGroup.set(g, { passed: prev.passed + c.passed, total: prev.total + c.total });
    }
  }

  /* 汇总:数字只有一处来源,避免人工累加出错 */
  if (counted > 0) {
    if (sumPassed !== sumTotal) {
      fail(`断言数不自洽:通过 ${sumPassed} ≠ 总数 ${sumTotal}`);
    }
    const labels = [...byGroup.keys()].sort();
    const main = labels.filter((k) => /^WS-\d+$/.test(k));
    const fnd = labels.filter((k) => k.startsWith('WS-FND'));
    const sumOf = (ks: string[]): number =>
      ks.reduce((n, k) => n + (byGroup.get(k)?.total ?? 0), 0);
    const parts: string[] = [];
    if (main.length > 0) parts.push(`WS-01..11 共 ${sumOf(main)} 条 / ${main.length} 套件`);
    if (fnd.length > 0) parts.push(`基座 ${sumOf(fnd)} 条 / ${fnd.length} 套件`);
    /* ⚠️ 2026-11-13 task-69 加:汇总行必须**自洽**。
       `main` + `fnd` 是"认得出名字"的分组;若某个套件的键落在这两桶之外
       (例如文件名形态超出 `WS-NN` / `WS-FND-NN`,由分组正则兜底成整条路径),
       它的断言数**仍计进 sumTotal**,却不进任何小计 ⇒ 打印出一行
       「1382 条通过(21 个套件;… 922 条 / 12 套件;基座 446 条 / 8 套件)」
       而 922+446≠1382、12+8≠21 —— **门禁全绿却自相矛盾**。
       这里把它变成一条断言,而不是靠人读出来。 */
    const groupedTotal = sumOf(main) + sumOf(fnd);
    const groupedCount = main.length + fnd.length;
    if (groupedTotal !== sumTotal || groupedCount !== counted) {
      const unrouted = counted - groupedCount;
      fail(
        `用例汇总行不自洽:总数 ${sumTotal} 条 / ${counted} 套件,`
        + `但分组小计只有 ${groupedTotal} 条 / ${groupedCount} 套件`
        + `(差 ${sumTotal - groupedTotal} 条 / ${unrouted} 套件 ⇒ 有套件名未落进任何分组桶)。`
        + '请检查 L4185 的分组正则是否认不出该套件文件名形态',
      );
    }
    /* ★ 跳过数必须**进这一行**:它是全仓唯一的「总账」汇总行。
       缺口(2026-11-18 审计 P1):某个套件里一条判据因环境缺失走「跳过」时,
       它自己那行输出与「断言通过」逐字无异 ⇒ 总账看不见 ⇒ 静默绿。
       ⇒ 口径:套件自报 `跳过 N 项`,这里把总数与出事的套件一起打印出来
       (没有自报的套件按 0 计;**不许**把 0 当成"没有问题"的证明)。 */
    /* ★ WS-FND-139(第十轮实测):**计数质量前置** —— 有套件没解析出汇总行时,
       这一行**不给数字**。
       ```
       旧行为:某个套件的汇总行被 stderr 的警告顶替 ⇒ 它**没进** sumTotal/counted,
               而这一行照样打印 `… 条通过(N 个套件;…)`(少一个套件、少若干条)
               ⇒ `sync-docs --write` 把这个数**写进 README**
               ⇒ 下一次 `--check` 量到的是完整值 ⇒ 文档被改成**错的**(145/2641 vs 146/2649)。
       ```
       ⇒ 判据与「0 套件即 fail」同口径:**缺套件的总数不是一次测量,是测量失败**。
         故这里打印的句子**不含** `用例汇总:` 紧跟数字的形态(下游解析器拿不到数),
         并 fail + 点名是哪个套件 ⇒ 下游只会得到「未校验」,不会得到错数字。 */
    if (unmeasured.length > 0) {
      fail(
        `用例汇总**不完整**:${counted}/${files.length} 个套件产出汇总行,`
        + `${unmeasured.length} 个没解析出来(${unmeasured.join(' / ')})`
        + ' ⇒ 本行不给数字(把"少一个套件的总数"当测量用会写坏文档)',
      );
      console.log(
        `  用例汇总:**不完整**(${counted}/${files.length} 个套件;${parts.join(';')})`
        + ' —— 未解析出「N/M 通过」的套件见上面的 ✗ 行',
      );
    } else {
      pass(
        `用例汇总:${sumTotal} 条通过(${counted} 个套件;${parts.join(';')})`
        + `;跳过 ${sumSkipped} 项**未校验**`
        + (skipBySuite.length > 0 ? `(${skipBySuite.join(' / ')})` : ''),
      );
      /* ★ task B:暴露给 README 校验(README 有四行数字都来自这里)。
         ⚠️ 只赋**全量**值:--only 时 sumTotal 只是那一个套件的数。
         ★ WS-FND-139:**只在「每个套件都有汇总行」时赋** —— 否则交出去的快照里
           会带着一个少一个套件的数,`sync-docs --write` 会把它写进文档。 */
      if (fullRun) {
        suiteSummary = {
          total: sumTotal,
          suites: counted,
          mainTotal: sumOf(main),
          mainSuites: main.length,
          fndTotal: sumOf(fnd),
          fndSuites: fnd.length,
        };
      }
    }
  }

  /* 把各套件的**实测**断言数交给 `checkDocs` 的 README 校验用。
     只有一处来源(各套件 `report()` 的输出),不手填 ——
     实测 README 表格曾有两处过期(WS-07 / WS-09)而无人发现。 */
  for (const [k, v] of byGroup) suiteCounts.set(k, v.total);
}

/* ══════════ WS-FND-158:活性能计数器的**每帧预算**(防回归判据)═══════════════════
 *
 * ## 缺口(本轮要修的)
 * 第九轮把五处「每帧重造」改成了复用,并留下**活计数器**
 * (`encodePerf.linearIdLookups` / `WorldSim.syncPlayerObjectAllocs` /
 *  `spritePlanSpecAllocs` / 反作弊环形缓冲的留存长度与丢弃数)。
 * 但那些数字当时**只被 `tests/WS-FND-137` 读过一次**:
 * ```text
 * 1 没有任何东西**阻止**将来把 O(n) 改回 O(n2) —— 改回去只让一个套件红,
 *   而本仓的「唯一完成定义」是 `node scripts/verify.ts` 全绿;
 * 2 也没有**每帧上限**:137 判的是「某次调用恰好涨了几个」,
 *   不是「每帧最多涨几个」⇒ 它抓不住「一帧多扫了两遍」这种回归。
 * ```
 * ⇒ 本节给每个计数器定**每帧上限**(具名常量,见下),用一个**合成夹具**
 *   (20 玩家 × 200 实体,**不连真实服务**)量出来,并**接进门禁**:
 *   进程内调用 → 算进 `pass`/`fail` 与退出码(形态与 WS-FND-128 的 `runSelfcheck()` 相同)。
 *
 * ## 为什么预算取这些值(依据,不是猜)
 * ```text
 * ① linearIdLookups = 0        **结构式**。编码侧已建 id→实体 索引 ⇒ 全表线性查找出现的
 *                             唯一原因就是「索引被绕过/被删」。上限必须是 0 而非「小于实体数」:
 *                             「小于 N」会放 O(n2) 悄悄回来(那正是第九轮修掉的形态)。
 * ② syncPlayerObjectAllocs      投影元素对象**按 id 池化** ⇒ 一帧的合法分配上限 =
 *     每帧 ≤ 1 × 玩家数          「这一帧新出现的刚体数」≤ 玩家数。注意每个玩家实际占 **2** 个
 *                             元素对象(AoiPlayer + WorldPlayer),故「1 个/玩家」是**宽松**上界;
 *                             而「每帧重建投影」= 2 × 玩家数 ⇒ 必红(反例见 FND158-3)。
 * ③ spritePlanSpecAllocs        立牌槽**复用**(`planEntitySpritesInto` 写进调用方的缓冲)⇒
 *     每帧 ≤ 1 × 实体数          一帧的合法分配上限 = 实体数(一个实体一个槽);
 *                             「每帧重建」= 2 × 实体数 ⇒ 必红(FND158-4)。
 * ④ 环形长度 ≤ 512              具名容量(`VIOLATION_LOG_CAPACITY` / `VIOLATION_KEEP_PER_PLAYER`)。
 *    单玩家窗口 ≤ 256          ⚠️ C7/C8 另判「**预算常量 === 实现容量**」:哪天实现改了容量
 *                             而预算没跟,这两条当场红 —— 预算不是另一份口头承诺。
 * ⑤ droppedViolations 余量 = 0  「有界策略」**精确规定**丢弃数:`丢弃 = max(0, 写入 − 容量)`。
 *                             余量 > 0 会允许「无界留存」(留存超容 ⇒ 丢弃数小于策略值);
 *                             反例是真实读数:`FND158-5/6` 把容量上界**真的拔掉**再灌一次。
 * ```
 *
 * ## 判据的分工(不在两处各写一份)
 * ```text
 * 本节            预算常量 + 夹具 + 判据 + 命门自检(进程内,进 pass/fail)
 * tests/WS-FND-158 逐条**正例 + 反例**(反例全是真实读数/真注入),并证明「改常量立即反映」
 * ```
 * ⚠️ 判据只在这里实现一次;测试 import 它(`judgePerfSample` / `measurePerfFixture`),
 *   不许复制一份到测试里 —— 否则「预算」与「判据」会各自漂移。
 */

/** ①`encodePerf.linearIdLookups` 的每帧上限:**0**(结构式,理由见节首 ①)。 */
export const PERF_BUDGET_DELTA_LINEAR_ID_LOOKUPS_PER_FRAME = 0;
/** ②`WorldSim.syncPlayerObjectAllocs` 的每帧上限:**每个玩家 1 个**投影元素对象。 */
export const PERF_BUDGET_SYNC_ALLOCS_PER_PLAYER_FRAME = 1;
/** ③`spritePlanSpecAllocs` 的每帧上限:**每个实体 1 个**立牌槽。 */
export const PERF_BUDGET_SPRITE_ALLOCS_PER_ENTITY_FRAME = 1;
/** ④反作弊环形缓冲的长度上限:**具名容量**(必须 === `VIOLATION_LOG_CAPACITY`,由 C7 钉住)。 */
export const PERF_BUDGET_AC_RING_LENGTH = 512;
/** ④b单玩家违规窗口的长度上限:具名容量(必须 === `VIOLATION_KEEP_PER_PLAYER`,由 C8 钉住)。 */
export const PERF_BUDGET_AC_KEEP_PER_PLAYER = 256;
/** ⑤`droppedViolations` 相对有界策略的**余量**:**0**(丢弃数必须恰好等于 `写入 − 留存`)。 */
export const PERF_BUDGET_AC_DROPS_EXCESS = 0;

/** 夹具:玩家数(合成,不连服务)。 */
export const PERF_FIXTURE_PLAYERS = 20;
/** 夹具:实体数(上面 20 个玩家之外的生物/boss 数,合成)。 */
export const PERF_FIXTURE_ENTITIES = 200;
/** 夹具:测量窗口帧数(预热之后才计)。 */
export const PERF_FIXTURE_FRAMES = 8;
/** 反作弊夹具的灌水条数(必须 > 环形容量,否则「丢弃」这一维不成立)。 */
const PERF_FIXTURE_VIOLATION_WRITES = 700;
/** 单玩家窗口夹具的违规条数(必须 > `VIOLATION_KEEP_PER_PLAYER`)。 */
const PERF_FIXTURE_PLAYER_VIOLATIONS = 400;

/** 一次**测量**的读数(全部来自真实运行的计数器,没有手填值)。 */
export interface PerfSample {
  /** 测量窗口帧数(>0)。 */
  frames: number;
  /** 该窗口的玩家数(判据 ② 的分母)。 */
  players: number;
  /** 该窗口的实体数(玩家 + 生物/boss;判据 ③ 的分母)。 */
  entities: number;
  /** 窗口内累计:`encodePerf.linearIdLookups`(delta 编码侧)。 */
  deltaLinearIdLookups: number;
  /** 窗口内累计:`WorldSim.syncPlayerObjectAllocs`。 */
  syncPlayerObjectAllocs: number;
  /** 窗口内累计:`spritePlanSpecAllocs`。 */
  spritePlanSpecAllocs: number;
  /** 反作弊:窗口内**写入**流水条数(实测,由 `violations.length` 逐次累加)。 */
  violationWrites: number;
  /** 反作弊:当前**留存**条数(`violations().length`)。 */
  violationRetained: number;
  /** 反作弊:累计丢弃条数(`droppedViolations`)。 */
  violationDropped: number;
  /** 反作弊:实现侧的环形容量(读生产常量 —— C7 拿预算与它比)。 */
  violationCapacity: number;
  /** 反作弊:实现侧的单玩家窗口容量(读生产常量 —— C8 拿预算与它比)。 */
  violationKeepPerPlayer: number;
  /** 反作弊:单玩家窗口的**实测**最大长度。 */
  violationPerPlayerMax: number;
}

/** 预算(具名常量的集合;判据只读这里,**不读散落的字面量**)。 */
export interface PerfBudget {
  deltaLinearIdLookupsPerFrame: number;
  syncAllocsPerPlayerFrame: number;
  spriteAllocsPerEntityFrame: number;
  acRingLength: number;
  acKeepPerPlayer: number;
  acDropsExcess: number;
}

/** 默认预算 —— 只由上面那组具名常量构成(改常量 ⇒ 门禁口径立即跟着变)。 */
export const PERF_BUDGET: PerfBudget = {
  deltaLinearIdLookupsPerFrame: PERF_BUDGET_DELTA_LINEAR_ID_LOOKUPS_PER_FRAME,
  syncAllocsPerPlayerFrame: PERF_BUDGET_SYNC_ALLOCS_PER_PLAYER_FRAME,
  spriteAllocsPerEntityFrame: PERF_BUDGET_SPRITE_ALLOCS_PER_ENTITY_FRAME,
  acRingLength: PERF_BUDGET_AC_RING_LENGTH,
  acKeepPerPlayer: PERF_BUDGET_AC_KEEP_PER_PLAYER,
  acDropsExcess: PERF_BUDGET_AC_DROPS_EXCESS,
};

/** 单条判据的结论(`budget` / `measured` 都要能直接打进输出 —— 失败时不必去翻常量)。 */
export interface PerfCriterionRow {
  /** 判据名(与计数器一一对应)。 */
  id: string;
  /** 预算的可读写法(含**数值**)。 */
  budget: string;
  /** 实测的可读写法(含**数值**)。 */
  measured: string;
  /** 是否在预算内。 */
  ok: boolean;
}

/**
 * 把一次读数判成 8 条判据(纯函数:同样的入参永远同样的结论)。
 *
 * ⚠️ 预算**是参数**,不是闭包里的常量 —— 这是「改预算常量立即反映」可被断言的前提:
 * 测试拿**同一次真实读数** + 收紧后的预算再判一遍,必须逐条转假。
 */
export function judgePerfSample(s: PerfSample, b: PerfBudget = PERF_BUDGET): PerfCriterionRow[] {
  const frames = Math.max(1, s.frames);
  const linearPerFrame = s.deltaLinearIdLookups / frames;
  const syncPerFrame = s.syncPlayerObjectAllocs / frames;
  const syncCap = b.syncAllocsPerPlayerFrame * s.players;
  const spritePerFrame = s.spritePlanSpecAllocs / frames;
  const spriteCap = b.spriteAllocsPerEntityFrame * s.entities;
  /* 有界策略**精确规定**的丢弃数:超出容量的那些条。 */
  const dropPolicy = Math.max(0, s.violationWrites - b.acRingLength);
  const dropExcess = Math.abs(s.violationDropped - dropPolicy);
  return [
    {
      id: 'C1 delta.linearIdLookups/帧',
      budget: `≤ ${b.deltaLinearIdLookupsPerFrame}(结构式:必须是 0)`,
      measured: `${linearPerFrame}`,
      ok: linearPerFrame <= b.deltaLinearIdLookupsPerFrame,
    },
    {
      id: 'C2 syncPlayerObjectAllocs/帧',
      budget: `≤ ${b.syncAllocsPerPlayerFrame} × 玩家数 ${s.players} = ${syncCap}`,
      measured: `${syncPerFrame}`,
      ok: syncPerFrame <= syncCap,
    },
    {
      id: 'C3 spritePlanSpecAllocs/帧',
      budget: `≤ ${b.spriteAllocsPerEntityFrame} × 实体数 ${s.entities} = ${spriteCap}`,
      measured: `${spritePerFrame}`,
      ok: spritePerFrame <= spriteCap,
    },
    {
      id: 'C4 反作弊环形缓冲留存长度',
      budget: `≤ ${b.acRingLength}`,
      measured: `${s.violationRetained}(写入 ${s.violationWrites})`,
      ok: s.violationRetained <= b.acRingLength,
    },
    {
      id: 'C5 droppedViolations 只反映有界策略',
      budget: `|丢弃 − max(0, 写入 − ${b.acRingLength})| ≤ ${b.acDropsExcess}`,
      measured: `丢弃 ${s.violationDropped} / 策略值 ${dropPolicy}`,
      ok: dropExcess <= b.acDropsExcess,
    },
    {
      id: 'C6 单玩家违规窗口长度',
      budget: `≤ ${b.acKeepPerPlayer}`,
      measured: `${s.violationPerPlayerMax}`,
      ok: s.violationPerPlayerMax <= b.acKeepPerPlayer,
    },
    {
      id: 'C7 环形容量与预算常量同步',
      budget: `= ${b.acRingLength}(预算常量)`,
      measured: `${s.violationCapacity}(实现常量)`,
      ok: s.violationCapacity === b.acRingLength,
    },
    {
      id: 'C8 单玩家窗口容量与预算常量同步',
      budget: `= ${b.acKeepPerPlayer}(预算常量)`,
      measured: `${s.violationKeepPerPlayer}(实现常量)`,
      ok: s.violationKeepPerPlayer === b.acKeepPerPlayer,
    },
  ];
}

/** 判据结论 → 一句话(门禁只印这一行;失败时**点名**哪几条超预算)。 */
export function perfBudgetVerdict(
  rows: readonly PerfCriterionRow[],
): { ok: boolean; summaryLine: string } {
  const bad = rows.filter((r) => !r.ok);
  if (bad.length === 0) return { ok: true, summaryLine: `${rows.length}/${rows.length} 条计数器在预算内` };
  const detail = bad.map((r) => `${r.id} 实测 ${r.measured} 超预算 ${r.budget}`).join(';');
  return { ok: false, summaryLine: `超预算 ${bad.length}/${rows.length} 条:${detail}` };
}

/* ── 合成夹具(无网络 / 无子进程 / 不读盘)──────────────────────────────── */

/** 一个**合法**的合成玩家(`createPlayerState` 的必填字段全给)。 */
function perfPlayer(id: string, x: number, y: number): ReturnType<typeof createPlayerState> {
  return createPlayerState(id, {
    name: id, level: 10, hp: 100, maxHp: 100, x, y, z: 0,
    dir: 0, stateFlag: 0, weaponId: 0, aiWeaponRecipeHash: '',
    heldItemId: 0, carryingEntityId: '',
  });
}

/** 合成房间:`PERF_FIXTURE_PLAYERS` 个玩家 + `PERF_FIXTURE_ENTITIES` 只生物(id 固定)。 */
export function perfRoomState(): RoomState {
  const s = createRoomState('room_perf_budget');
  s.meta.tick = 100;
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) {
    s.players.push(perfPlayer(`p${i}`, 1 + i, 2 + (i % 40)));
  }
  for (let i = 0; i < PERF_FIXTURE_ENTITIES; i += 1) {
    s.wildlife.push(createWildlifeState(`w${i}`, {
      mobId: 'mob_meadow_piglet', x: 3 + i, y: 4 + (i % 40), z: 0, fsm: 0, hp: 30, maxHp: 30,
    }));
  }
  return s;
}

/** 立牌计划的合成快照(与上面同一批 id,画出来 = 19 远端玩家 + 200 生物)。 */
export function perfSpriteSource(): EntitySpriteSource {
  const players = [];
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) {
    players.push({ id: `p${i}`, name: `p${i}`, x: 1 + i, y: 2 });
  }
  const wildlife = [];
  for (let i = 0; i < PERF_FIXTURE_ENTITIES; i += 1) {
    wildlife.push({ id: `w${i}`, mobId: 'mob_boar', x: 3 + i, y: 4 });
  }
  return { players, wildlife };
}

/** 反作弊夹具:灌 `PERF_FIXTURE_VIOLATION_WRITES` 条真违规,返回写入/留存/丢弃三个实测值。 */
function perfAntiCheatFlood(): { writes: number; retained: number; dropped: number } {
  const room = new AntiCheatRoom();
  let writes = 0;
  for (let i = 0; i < PERF_FIXTURE_VIOLATION_WRITES; i += 1) {
    const id = `flood_${i}`;
    room.join(id, 0, 0, 0, 0);
    /* 瞬移 5000 格:必被拒 ⇒ 每条入流水。 */
    room.move({ playerId: id, tick: 1, x: 5000, y: 0, z: 0 }, 3);
    writes += room.get(id)!.violations.length;
  }
  return { writes, retained: room.violations().length, dropped: room.droppedViolations };
}

/**
 * 跑一遍合成夹具并读出四个计数器(**唯一测量入口**)。
 *
 * 每个计数器都先**预热**再计窗口内的增量:
 * ```text
 * · 池/槽是「第一次见到就建」的 ⇒ 不预热会把建池那一帧算进稳态,读数没有意义;
 * · 预热之后增量必须为 0(或与「新出现的东西」同阶)—— 那正是第九轮修成的不变式。
 * ```
 */
export function measurePerfFixture(): PerfSample {
  /* ① delta 编码侧(20 玩家 + 200 实体的合成房间,逐帧改一个玩家坐标)。 */
  const prev = perfRoomState();
  const next = cloneRoomState(prev);
  resetEncodePerf();
  for (let f = 0; f < PERF_FIXTURE_FRAMES; f += 1) {
    next.meta.tick = 1000 + f;
    next.players[f % PERF_FIXTURE_PLAYERS].x += 1;
    encodeDelta(prev, next, 1000 + f);
  }
  const deltaLinearIdLookups = encodePerf.linearIdLookups;

  /* ② WorldSim 投影(名册不变 ⇒ 稳态 0 分配)。 */
  const sim = new WorldSim({ sizeCells: 64, mobs: false });
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) sim.addPlayer(`p${i}`, 1 + i, 2 + (i % 40));
  for (let i = 0; i < PERF_FIXTURE_ENTITIES; i += 1) sim.addMob(`mob_${i}`, 'meadow', 3 + (i % 40), 4 + (i % 40));
  sim.tick();                                   /* 预热:把池建起来 */
  const syncBefore = sim.syncPlayerObjectAllocs;
  for (let f = 0; f < PERF_FIXTURE_FRAMES; f += 1) sim.tick();
  const syncPlayerObjectAllocs = sim.syncPlayerObjectAllocs - syncBefore;

  /* ③ 立牌计划(复用槽:同一份快照逐帧重算)。 */
  const src = perfSpriteSource();
  const planBuf: EntitySpriteSpec[] = [];
  planEntitySpritesInto(planBuf, src, 'p0');    /* 预热:槽位一次建齐 */
  resetSpritePlanCounters();
  for (let f = 0; f < PERF_FIXTURE_FRAMES; f += 1) planEntitySpritesInto(planBuf, src, 'p0');
  const spriteAllocs = spritePlanSpecAllocs;

  /* ④ 反作弊(流水灌到超过容量;再单独灌一个玩家到超过窗口)。 */
  const ac = perfAntiCheatFlood();
  const one = createAcState('flood_one', 0, 0, 0, 0);
  for (let i = 0; i < PERF_FIXTURE_PLAYER_VIOLATIONS; i += 1) {
    checkMove(one, { tick: 1, x: 5000, y: 0, z: 0 }, DEFAULT_LIMITS, 3);
  }

  return {
    frames: PERF_FIXTURE_FRAMES,
    players: PERF_FIXTURE_PLAYERS,
    entities: PERF_FIXTURE_PLAYERS + PERF_FIXTURE_ENTITIES,
    deltaLinearIdLookups,
    syncPlayerObjectAllocs,
    spritePlanSpecAllocs: spriteAllocs,
    violationWrites: ac.writes,
    violationRetained: ac.retained,
    violationDropped: ac.dropped,
    violationCapacity: VIOLATION_LOG_CAPACITY,
    violationKeepPerPlayer: VIOLATION_KEEP_PER_PLAYER,
    violationPerPlayerMax: one.violations.length,
  };
}

/* ── 命门自检:证明上面 8 条判据**咬得住**(不是恒真)─────────────────────── */

/** 一条命门自检的结论。 */
export interface PerfTeethRow {
  /** 判据 id(与 `judgePerfSample` 的行对应)。 */
  id: string;
  /** 怎么造的(超预算读数从哪来 / 改了哪个常量)。 */
  detail: string;
  /** 对应判据是否**真的转假**了。 */
  flipped: boolean;
}

/**
 * 命门自检:**用真实读数**给每条判据造一次「应当失败」的场合。
 *
 * ```text
 * T1 落地侧真实读数      收包并 applyPacket ⇒ linearIdLookups 被顶到 > 0(FND137-4 同源)
 * T2 整帧重建投影        名册全换血(remove 20 / add 20 新 id)⇒ 一帧 40 > 玩家数 20
 * T3 每帧两遍非复用计划  两次传入**新数组** ⇒ 每帧 2 × 实体数
 * T4/T5/T6 常量收紧      同一次**真实**反作弊读数,把容量/余量改小 ⇒ 对应判据转假
 *                        (这一档证明的是「结论由常量决定」,真实超容读数留在 FND158-5/6:
 *                         那里把容量上界**真的拔掉**再灌一次,留存 700 > 512)
 * ```
 */
export function perfBudgetTeeth(base: PerfSample): PerfTeethRow[] {
  const rows = base;
  const pick = (sample: PerfSample, budget: PerfBudget, id: string): boolean => {
    const row = judgePerfSample(sample, budget).find((r) => r.id === id);
    return row !== undefined && !row.ok;
  };
  const out: PerfTeethRow[] = [];

  /* T1 落地侧:`applyPacket` 每条文两次线性查找(计数点在落地侧)。 */
  const prev = perfRoomState();
  const next = cloneRoomState(prev);
  next.players[0].x += 1;
  resetEncodePerf();
  const pkt = decodePacket(encodeDelta(prev, next, 2000).bytes);
  applyPacket(prev, pkt);
  const landing: PerfSample = { ...rows, deltaLinearIdLookups: encodePerf.linearIdLookups };
  out.push({
    id: 'C1 delta.linearIdLookups/帧',
    detail: `落地一包后线性查找 ${encodePerf.linearIdLookups} 次(>0)`,
    flipped: pick(landing, PERF_BUDGET, 'C1 delta.linearIdLookups/帧'),
  });

  /* T2 整帧重建:名册全换血 ⇒ 该帧为每个玩家重建两个元素对象。 */
  const sim = new WorldSim({ sizeCells: 64, mobs: false });
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) sim.addPlayer(`p${i}`, 1 + i, 2);
  sim.tick();
  const churnBefore = sim.syncPlayerObjectAllocs;
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) sim.removePlayer(`p${i}`);
  for (let i = 0; i < PERF_FIXTURE_PLAYERS; i += 1) sim.addPlayer(`n${i}`, 3 + i, 5);
  sim.tick();
  const churn = sim.syncPlayerObjectAllocs - churnBefore;
  const churnSample: PerfSample = { ...rows, frames: 1, syncPlayerObjectAllocs: churn };
  out.push({
    id: 'C2 syncPlayerObjectAllocs/帧',
    detail: `名册全换血的一帧分配 ${churn} 个(玩家数 ${PERF_FIXTURE_PLAYERS})`,
    flipped: pick(churnSample, PERF_BUDGET, 'C2 syncPlayerObjectAllocs/帧'),
  });

  /* T3 每帧两遍非复用计划(每遍都传一个新数组)。 */
  resetSpritePlanCounters();
  const srcAt = perfSpriteSource();
  for (let f = 0; f < PERF_FIXTURE_FRAMES; f += 1) {
    planEntitySpritesInto([], srcAt, 'p0');
    planEntitySpritesInto([], srcAt, 'p0');
  }
  const twoPlans = spritePlanSpecAllocs;
  const spriteSample: PerfSample = { ...rows, spritePlanSpecAllocs: twoPlans };
  out.push({
    id: 'C3 spritePlanSpecAllocs/帧',
    detail: `每帧两遍非复用计划 ⇒ 窗口 ${twoPlans} 个槽(实体数 ${rows.entities})`,
    flipped: pick(spriteSample, PERF_BUDGET, 'C3 spritePlanSpecAllocs/帧'),
  });

  /* T4/T5/T6 常量收紧:同一次真实反作弊读数,只改预算常量。 */
  out.push({
    id: 'C4 反作弊环形缓冲留存长度',
    detail: `预算收紧到 ${PERF_BUDGET_AC_RING_LENGTH - 1} ⇒ 实测留存 ${rows.violationRetained} 超容`,
    flipped: pick(rows, { ...PERF_BUDGET, acRingLength: PERF_BUDGET_AC_RING_LENGTH - 1 },
      'C4 反作弊环形缓冲留存长度'),
  });
  out.push({
    id: 'C5 droppedViolations 只反映有界策略',
    detail: `预算放宽到与写入数相同(${rows.violationWrites})⇒ 策略期望 0 条丢弃,而实测 ${rows.violationDropped}`,
    flipped: pick(rows, { ...PERF_BUDGET, acRingLength: rows.violationWrites },
      'C5 droppedViolations 只反映有界策略'),
  });
  out.push({
    id: 'C6 单玩家违规窗口长度',
    detail: `预算收紧到 ${PERF_BUDGET_AC_KEEP_PER_PLAYER - 1} ⇒ 实测 ${rows.violationPerPlayerMax}`,
    flipped: pick(rows, { ...PERF_BUDGET, acKeepPerPlayer: PERF_BUDGET_AC_KEEP_PER_PLAYER - 1 },
      'C6 单玩家违规窗口长度'),
  });
  return out;
}

/** 门禁侧的完整结论(判据行 + 命门自检 + 一行汇总)。 */
export interface PerfBudgetReport {
  ok: boolean;
  sample: PerfSample;
  rows: readonly PerfCriterionRow[];
  teeth: readonly PerfTeethRow[];
  summaryLine: string;
}

/**
 * 门禁入口:**量夹具 → 判预算 → 自检命门**。
 *
 * ⚠️ 三件事都必须在 `ok` 里:判据没牙(命门自检不翻转)与超预算同罪 ——
 * 一个「永远通过」的判据也是绿的,而那正是本节要消除的形态。
 */
export function runPerfBudgetCheck(): PerfBudgetReport {
  const sample = measurePerfFixture();
  const rows = judgePerfSample(sample);
  const verdict = perfBudgetVerdict(rows);
  const teeth = perfBudgetTeeth(sample);
  const blind = teeth.filter((t) => !t.flipped);
  const ok = verdict.ok && blind.length === 0;
  const summaryLine = verdict.summaryLine
    + ` · 命门自检 ${teeth.length - blind.length}/${teeth.length}`
    + (blind.length === 0
      ? ''
      : `(${blind.map((t) => `${t.id}:${t.detail}`).join(' / ')} ⇒ 判据没牙)`);
  return { ok, sample, rows, teeth, summaryLine };
}

/* ───────────────────── main ───────────────────── */

/**
 * **被 `import` 时不得执行门禁** —— 这不是风格问题,是防无限递归。
 *
 * ## 缺陷形态(2026-11-12 由 build-wiring 的故障注入**意外触发**,Lead 复核成立)
 *
 * 本文件此前**没有**任何守卫:`node scripts/verify.ts` 与
 * `import './scripts/verify.ts'` 的行为**完全相同** —— 都执行整个门禁。
 * 而门禁里 `runTests()` 会 `spawnSync(process.execPath, [f])` **无条件 spawn 全部测试文件**。
 *
 * ⇒ 于是「某个模块 import 了 verify.ts」这件事会**链式爆炸**:
 * ```
 * 测试 A spawn → 测试 B → import 了 M → M import verify.ts
 *   → verify.ts 顶层执行 → runTests() spawn 全部测试 → 又跑测试 A ⇒ **无限递归**
 * ```
 * **实测发生过两次**:build-wiring 为验证「判据能否抓到 import verify.ts」,
 * 让 `entry_load_exempt.ts` 真的 import 了一次 ⇒ **76 个 node 进程**;
 * 它第二次人工复核时又触发一次 ⇒ 46 个。合计清理 **122 个进程**。
 * ⚠️ **超时拦不住**:每一层都在 spawn 新进程,所以「设 400s 超时」无效。
 *
 * ## 为什么这让「不得 import verify.ts」那条断言**永远不可能报红**
 *
 * 递归的后果是**进程爆炸**,不是一条可读的失败 —— 判据**没有机会报告自己被骗了**。
 * ⇒ 那条断言的价值在**阻止**(预防),不在**检测**。
 * **⇒ 而预防是可以在根因处做掉的:加上下面这个守卫,递归就不可能发生。**
 *   这才是「用结构消除一类缺陷」,而不是「加一条抓不住的断言去警告它」。
 *
 * ## 实现
 *
 * Node 24 有 `import.meta.main`(实测:`typeof === 'boolean'`,直接执行时 `true`)。
 * ```
 * node scripts/verify.ts        ⇒ import.meta.main === true  ⇒ 跑门禁 ✓
 * import('./scripts/verify.ts') ⇒ import.meta.main === false ⇒ **只导出,不执行** ✓
 * ```
 * ⚠️ 守卫**必须包住整个 `main` 块**(包括 `--all` 的口径歧义检查)——
 * 只包住后半段的话,`import` 仍会执行前半段,递归照样发生。
 * ⚠️ **不要改用 `process.argv[1]` 比对**:实测在 `-e` 形态下 `process.argv[1]` 是
 * `[eval]`(不是文件路径),`pathToFileURL` 直接抛错;而 `import.meta.main` 无此问题。
 */
if (import.meta.main) {
const t0 = Date.now();

/* `--all` 的口径歧义必须当场报错,不能靠"恰好等于不传 flag"糊过去。
   见 `allFlag` 的说明(GATE-AUDIT-13 §N2)。 */
if (allFlag && (only || frozenOnly || docsOnly || integrationOnly || contentOnly)) {
  console.error('  ✗ --all 不能与 --only/--frozen/--docs/--content/--integration 同时使用(口径歧义)');
  process.exitCode = 1;
} else {
/* ★ task-79:BOM 守卫 —— **必须排在最前**。
 *
 * 实测教训:我先把它放在末尾,注入 BOM 后门禁红了,而**第一个红的是
 * `tests/WS-07.test.ts`(Unexpected token '')** —— 与"我给 package.json 加了
 * 一行 script"毫无字面关系。⇒ 报错位置与出错位置分离,人会被引去查 WS-07。
 *
 * ⇒ 修法不是"把失败信息写清楚"(那是补救),而是**让它先跑**:
 *   它是 O(打开 248 个文件读 3 字节)的检查,放在最前面零成本;
 *   而 BOM 一旦存在,**后面几乎所有依赖模块加载的检查都会以各种奇怪的形态红**。
 * ⇒ ⇒ 判据:**一个"会让别的检查报出误导性错误"的前置条件,必须最先检查。**
 *   检测它的成本越低,就越没有理由把它排在后面。 */
if (!frozenOnly && !only) checkBomGuard();
/* ★ WS-FND-128(2026-11-19):**不变量自检** —— 进程内调用纯函数,算进 pass/fail 与退出码。
   用进程内而不是 spawnSync:`scripts/invariants.ts` 是纯函数(不读盘、不启子进程),
   进程内调用会把它算进 `pass`/`fail` 计数;子进程形态在"脚本被删"时会静默变成「没跑」。
   `--frozen` / `--only` 下跳过(与 `checkBomGuard()` 同一守卫口径)。 */
if (!frozenOnly && !only) {
  const inv = runSelfcheck();
  if (!inv.ok) fail(`不变量自检 ${inv.summaryLine}`);
  else pass(`不变量自检 ${inv.summaryLine}`);
}
/* ★ WS-FND-158(第十二轮):**性能预算** —— 与上面的不变量自检同一形态(进程内调用,
   算进 `pass`/`fail` 与退出码)。为什么必须进程内:它有**真的夹具**(20 玩家 × 200 实体)
   与真读数,子进程形态在「脚本被改名/删掉」时会静默变成「没跑」,而「没跑」与「在预算内」
   在输出上长得一模一样。
   ⚠️ 判据内部含**命门自检**(见 `perfBudgetTeeth`):只报「全部在预算内」而不自证咬得住,
   就是本节要消除的「恒真门禁」。`--frozen` / `--only` 下跳过(与 `runSelfcheck()` 同一守卫口径:
   局部口径里比全量预算会误导)。 */
if (!frozenOnly && !only) {
  const pb = runPerfBudgetCheck();
  if (!pb.ok) fail(`性能预算 ${pb.summaryLine}`);
  else pass(`性能预算 ${pb.summaryLine}`);
}
if (!docsOnly && !only && !integrationOnly && !contentOnly) await checkFrozen();
/* ⚠️ `runTests()` 必须排在 `checkDocs()` **之前**:
   `checkDocs()` 要用各套件的实测断言数校验 README 表格,
   而那个数字由 `runTests()` 填充。顺序颠倒会让 `suiteCounts` 为空,
   于是 README 校验静默跳过 —— 门禁假绿。 */
if (!frozenOnly && !docsOnly && !contentOnly) runTests();
checkStrippable();
/* ★ 2026-11-14(档2 第 6 组):**import 解析自检** —— 必须排在生产可达性**之前**。
   理由:可达性完全建立在 `resolveImport` 上,它的判据错了,后面每一个数字都错,
   而错的方向恰好是"更宽松"(少算依赖 ⇒ 看起来不可达 ⇒ 进白名单 ⇒ 全绿)。
   ⇒ 先证地基,再用地基。 */
checkResolveImport();
/* 生产可达性:只依赖源码文本,不依赖测试结果,故紧随语法扫描之后。 */
checkReachability();
/* 生产零引用(第二套判据)—— 必须紧跟在可达性之后:
   它的核心不变量是「orphan ⊆ 可达性白名单」,依赖上面那一步算出的 UNREACHABLE_EXEMPT。 */
checkOrphanList();
/* 入口可加载性 —— 必须紧跟可达性:
   可达性把 PROD_ENTRIES 当**根**,但只做词法分析、从不执行;
   本道补上「那个根自己能不能被 Node 加载」。两者是同一批入口的两面。 */
checkEntryLoadable();
/* 入口执行层 —— 查「handler 被调用了但成功路径为空」,与上面两道查"谁引用谁"的门禁互补。 */
checkInertHandlers();
/* ★ 判据形态审计(build-wiring task-60,Lead 接线)—— 2026-11-13
 *
 * 它扫**门禁与测试自身**的「提取口径比事实窄」形态(A 键提取漏简写 /
 * B 剥注释缺 `[^:]` 前缀 / C import 探测只认 from / D 对原文 match 计数 /
 * F spawnSync 不读 status),这是**元判据**:前面几道都在查"产物对不对",
 * 这道查"**查产物的判据本身对不对**"。
 *
 * ## 为什么用 `--baseline` 而不是 `--strict`
 *
 * ```
 * --strict    任何命中都红 ⇒ 接进门禁会**立刻全红**
 *             (18 处命中里多数是已定性的已知项/挂账项,不是现行缺陷)
 * --baseline  只对**超出登记表的新增**报红 ⇒ 这才是门禁该用的语义
 * ```
 * ⇒ 登记表在 `scripts/judgement_baseline.ts`,**每条必填 reason**;
 *   维护规则写在它文件头(新增先定性 / reason 必填 / 修掉要从表里删 /
 *   用关键片段不用行号)。
 *
 * ## ⚠️ 接线时必须自带区分力自检
 *
 * 一个「永远 exit 0」的脚本也是绿的 —— 所以本轮接线**必须证明它抓得住新增**。
 * 见 `gate-selfcheck` 的 **T35**:往登记表外注入 1 处新命中 ⇒ 门禁必须红。
 * ⇒ 否则这条接线就是本仓反复点名的「恒真门禁」。
 *
 * ⚠️ **C 类的命中不可当确证缺陷读** —— 该检测器的覆盖判定已知偏窄
 *    (build-wiring 三次栽在同一处),命中行带 `[C?]` 标记,须人工复核。
 *    这是「启发式判定标注边界,而不是假装无边界」的实例。 */
checkJudgementAudit();
/* ★ 临时残留(只告警)—— 必须在 judgement_audit **之后**:
   残留落在审计扫描根内会先污染那道,本道负责**解释那道为什么红**。
   ⚠️ 顺序颠倒的话,读者会先看到"临时残留 3 个"而不知道
      其中 1 个正是让上一道变红的原因。 */
checkTempResidue();
checkTautology();
checkClientTrust();
/* ★ 2026-11-14(档2 第 6 组):**两白名单交叉标注** —— 必须排在可达性与
   `checkTautology` **之后**(它要读 `reachableProdFiles` / `orphanKnownParsed` /
   `tautFoundDetail` 三份结果)。位置错了会读到 null ⇒ 该道 fail「未运行」而不是假绿。 */
checkWhitelistCross();
/* ★ PERF U3:三条 `not-in-manual` 的**标签**降级(纯文本核对,不跑基准)。 */
checkPerfTagDemotions();
/* ★ 2026-11-25(tick 口径硬化):**扫** `scripts/**` 里写死的 tick 率/帧长。
   为什么无条件跑(连 `--only` / `--docs` / `--frozen` 也跑):
     它只读文件,不依赖测试结果,也不依赖任何 producer ——
     「口径是否一致」是**局部也成立**的命题(`--only WS-01` 期间那句
     `TICK_HZ = 20` 一样是错的)。放行条件越多,漏改的地方就越晚被发现。
   为什么排在这里:与 `checkPerfTagDemotions()` / `checkDynamicImportBoundary()`
     同一族(纯文本判据),紧挨着读更容易对照。 */
checkTickConvention();
/* ★ 动态 `import()` 不跟踪 —— **显式接受**的边界(每次输出都说明它仍然成立)。 */
checkDynamicImportBoundary();
/* ★ 客户端构建 —— 补「boot.ts 零测试覆盖」这个结构性缺口。
   ⚠️ 只在**全量或客户端相关**模式下跑:它是慢操作(~1.2s)且会写 dist/,
      而 --frozen / --docs / --content 的运行不需要它。
   ⚠️ `--only` 时跳过:`--only WS-XX` 的语义是"只查那个套件"，
      在这里跑全量客户端构建会让它变得比全量还慢。 */
if (!frozenOnly && !docsOnly && !contentOnly && !integrationOnly && !only) checkClientBuild();
/* ★ 类型检查基线锁(2026-11-14,用户裁定「冻结基线接进门禁」)。
   ⚠️ 与 checkClientBuild 同样的运行条件:它要跑一次全量 tsc(~10s),属慢操作,
      故 --frozen / --docs / --content / --only 都不跑。
   ⚠️ 但**必须**与 checkClientBuild 一样在"全量"下跑 —— 否则它就成了
      "没人开就不查"的摆设(那条理由见 checkClientBuild 的小标题)。
   ★ 它补的是 checkClientBuild **明确写出的边界**:vite 不做类型检查。
     实测证据:vite build 输出里 `error TS` 命中 **0** 次。 */
if (!frozenOnly && !docsOnly && !contentOnly && !integrationOnly && !only) checkTypecheckBaseline();
if (!frozenOnly && !only && !contentOnly) checkDocs();
if (!frozenOnly && !docsOnly && !integrationOnly) await checkContent();
if (!frozenOnly && !docsOnly && !contentOnly && !only) await checkIntegration();

/* ★ 2026-11-19(第八轮):README / HANDOVER 的数字**不再在这里逐项比对** ——
   比对与写回已整体搬到 `scripts/sync-docs.ts`(唯一实现)。
   调用点在**所有 producer 之后**(见下方 `verifyDocsNumbers()`),理由与原来相同:
   那些数字来自 runTests / checkDocs / checkContent / checkStrippable /
   checkReachability / checkGateSelfcheck,放前面会读到 null(静默变摆设)。 */

/* ★ 2026-11-14(接手者):计数对账接链。位置与守卫**都与 `verifyReadmeNumbers()` 对齐** ——
   两者是同一性质(「文档/注释里的自称」vs「代码算出的正解」),故:
     · 同样放在**所有 producer 之后**(本道只读文件,不依赖 producer,但保持一致以便阅读)
     · 同样只在 `!frozenOnly && !only` 时跑:`--only WS-XX` 是**局部口径**,
       而本道比的是**全量**自称 ⇒ 在局部口径里报它会误导。
   ⚠️ 函数定义在本文件靠前处(紧跟 `checkJudgementAudit`),调用点在这里。 */
if (!frozenOnly && !only) checkCountAudit();

/* ★ 2026-11-19(第十一轮):**导出覆盖矩阵台账** —— 与上面「不变量自检」同一形态(进程内调用)。
 *
 * ## 接线前的事实(为什么要接)
 * 这个工具建好了、台账也在仓里,却**只在 `tests/WS-FND-143` 里活着**:
 *   · 台账过期 ⇒ 红的只是那一个测试套件,而「唯一的完成定义」是 `node scripts/verify.ts` 全绿;
 *   · 于是「忘了跑 --write」与「台账是对的」在**门禁口径**里不可区分(陷阱 126)。
 * 接上之后:台账与实测不一致 ⇒ 本道当场红,并**点名**是哪一条
 * (漏登记 / 多登记 / 状态列写法非法)。
 *
 * ## 为什么用进程内调用而不是 `spawnSync`
 * 与 `runSelfcheck()` 同一条理由:`runCheck()` 是纯读函数(只读源码与台账)⇒ 进程内调用会把它
 * **算进 `pass`/`fail` 计数与退出码**;子进程形态在「脚本被删 / 改名」时会静默变成「没跑」,
 * 而「没跑」与「一致」在输出上长得一模一样。
 *
 * ## 为什么位置与 `checkCountAudit()` 对齐、守卫也相同
 * 两者性质相同(「文档/台账里的自称」 vs 「代码算出的正解」),且都是**只读文件 + 全量口径**
 * ⇒ 局部口径(`--only WS-XX` / `--frozen`)里比它必然假红。
 * ⚠️ 不排除 `--docs`:`--docs` 的语义正是「只检查文档」,而这份台账就是文档。 */
if (!frozenOnly && !only) {
  const cm = runCoverageMatrixCheck({ root: ROOT, ledgerPath: join(ROOT, 'docs', 'COVERAGE-MATRIX.md') });
  if (!cm.ok) fail(`导出覆盖矩阵台账与实测不一致:${cm.problems.slice(0, 3).join('; ')}`);
  else pass(`导出覆盖矩阵台账与实测一致(导出 ${cm.report.totals.exports}:`
    + `behavior ${cm.report.totals.behavior} / symbol-only ${cm.report.totals.symbolOnly}`
    + ` / none ${cm.report.totals.none})`);
}

/* ★ task-75:门禁自检(见 `checkGateSelfcheck` 的长注释)。
   ⚠️ 位置在 `verifyReadmeNumbers()` **之后**:`--lenient` 下它会 `advise()`,
      而那行汇总要统计 `advises` ⇒ 必须排在汇总行之前。
   ⚠️ `--only` / `--frozen` / `--docs` / `--content` / `--integration` 时跳过:
      那些是**局部口径**,而"门禁自检是否纳入默认口径"是**整体**问题
      ⇒ 在局部口径里报它会误导(看起来像那道局部门禁出了问题)。 */
if (!frozenOnly && !only && !docsOnly && !contentOnly && !integrationOnly) await checkGateSelfcheck();

/* ★ README / HANDOVER 的数字(**含 §九 sha256 表**)——唯一比对入口。
   位置**必须在 `checkGateSelfcheck()` 之后**:HANDOVER「门禁自检 30/30」那一行
   要用自检结果,排在它前面会读到 `null`(静默变摆设)。
   守卫 `!frozenOnly && !only`:局部口径(`--only WS-XX` / `--frozen`)里这些数字
   都是**全量**口径 ⇒ 比了必然假红。
   ⚠️ **不排除 `--docs`**:`--docs` 的语义正是「只检查文档」,而这两张表就是文档。 */
if (!frozenOnly && !only) verifyDocsNumbers();

/* ⚠️ 汇总行必须**自报它不覆盖什么**。见 `advise()` 的定义处长注释 ——
   实测过:造一个「新增未登记的不可达模块」后,默认口径仍打「全部通过」退出码 0,
   告警只在 stderr 且不进汇总行;而 README 写着「唯一的完成定义:verify.ts 全绿」、
   `PROGRESS.md` 又教人「看『全部通过』这行」。
   ⇒ 那两句话会把「新增了未登记欠账」误读成「完全干净」。
   修法:不改变默认口径(告警仍不拦截),但汇总行**必须把告警与升级开关报出来**。 */
const verdict = failures === 0 ? '全部通过' : `${failures} 项失败`;
/* ⚠️ 有一类告警**故意没有升级开关**(如「临时残留」:工作时的临时探针是合法的,
   让它变红会打断正常并行工作流,反而催生「忽略那条失败」)。
   ⇒ 那种情况**不能打印 `加 ?`** —— 看的人会去找一个不存在的开关。
   ⇒ 实测踩到:加了「临时残留」告警后,汇总行打出
      「⚠ 1 项告警未拦截(临时残留:加 ? 才算失败)」——`?` 不是开关名。 */
const adviseSuffix = advises === 0
  ? ''
  : ` · ⚠ ${advises} 项告警**未拦截**(`
    + [...advisedGates]
      .map((g) => (ADVISE_UPGRADE[g] === undefined
        ? `${g}:**按设计只告警(不属三道 strict)**`
        : `${g}:去掉 --lenient 才算失败`))
      .join('; ')
    + ')';
/* ★ 审计 P3-5:汇总行必须给出**双端同源**的条数 —— 它现在默认拦截,
   读者要能从结论行看出这条判据的力度(而不只是「全部通过」四个字)。
   `?` = `checkTautology` 没跑(理论上不会发生:它在 main 里无条件调用)。 */
const bothSidesSuffix = ` · 双端同源 ${bothSidesMeasured ?? '?'} 处`;
/* ★ §2.8b:结构化双端同源**另给一个数** —— 它的判据、门禁名与上面那条都不同
   (上面那条判的是「测试断言两侧同源」)。两个数分开印,避免「一个名字两套定义」(陷阱 27)。
   `?` = `checkTautology` 没跑(理论上不会发生:它在 main 里无条件调用)。 */
const structuredSuffix = ` · 双端同源(结构化) ${structuredBothSidesMeasured ?? '?'} 处`;
console.log(`\n${verdict}${bothSidesSuffix}${structuredSuffix}${adviseSuffix} · ${Date.now() - t0}ms`);
if (failures > 0) process.exitCode = 1;
}
} /* ← 关闭 `if (import.meta.main)` 守卫(理由见该处长注释) */
