/**
 * WS-FND-516 · 关服序列「从不 reject」:任何一步抛出的值(含 `Object.create(null)`)都只进回执,后面的步骤照做;
 * 以及 `scripts/play.ts` 的关服调用点带 `.catch`,失败写日志并以非 0 退出。
 *
 * 为什么要钉:`shutdownServer` 的契约是「每一步的失败都进回执、从不 reject」,顺序是
 *   ① 停传输层 → ①½ 居民终存 `npcFlush` → ② `runtime.close()`(世界终存)→ ③ 关库。
 * 修前四个 catch 都调 `errorText(e)`,而它对 `Object.create(null)` 自己会抛(`String(e)` 没有 toString),
 * 于是 catch 里再抛:npcFlush 抛空原型对象 ⇒ `runtime.close()` 不执行(世界不终存)、promise reject,
 * `scripts/play.ts` 的 `.then(...)` 又没有 `.catch` ⇒ 未处理拒绝,进程不是被 `process.exit` 收掉的。
 * 本套件用「假 runtime + 真 `shutdownServer`」实跑,不碰磁盘、不起服务。
 *
 * | 判据 | 守的是 | 改坏会怎样 |
 * | :-- | :-- | :-- |
 * | FND516-1 | npcFlush 抛空原型对象:不 reject,close 与关库照做,回执留因 | errorText 会抛 ⇒ close 不执行 ⇒ 红 |
 * | FND516-2 | 传输层抛空原型对象:不 reject,npcFlush / close / 关库照做 | 同上 ⇒ 红 |
 * | FND516-3 | close 抛空原型对象:不 reject,关库照做,closeError 留因 | 同上 ⇒ 红 |
 * | FND516-4 | 关库抛空原型对象:不 reject,dbError 留因、dbClosed 为假 | 同上 ⇒ 红 |
 * | FND516-5 | 四步同时抛空原型对象:仍不 reject、四个回执都有因、顺序不变 | 任一步漏兜底 ⇒ 红 |
 * | FND516-6 | 对照:Symbol / Error / 超长字符串 / toString 抛错的对象,回执精确、长度 ≤ 160 | 兜底吞掉常规口径 ⇒ 红 |
 * | FND516-7 | 失败之后再调同一个 runtime:还是同一个 promise,close 只跑一次 | 防重入被破坏 ⇒ 红 |
 * | FND516-11 | 全程无错:四个错因都是 null、transportClosed 与 dbClosed 为真、调用序列完整 | 无错也报失败(如 transportClosed 写成假)⇒ 红 |
 * | FND516-8 | 源码:`play.ts` 的 `shutdownServer(...).then(...)` 后紧跟 `.catch(`,且只此一个 | 删掉 `.catch` ⇒ 未处理拒绝 ⇒ 红 |
 * | FND516-9 | 源码:`.catch` 体里写日志、用 `errorText` 取因、`process.exit(1)`,不用会抛的 `String(e)`;`.then` 体仍是 `exit(0)` | 失败也 exit(0) / catch 里再抛 ⇒ 红 |
 * | FND516-10 | 源码:`runShutdown` 体内四处取错因都走 `errorText(e)`,没有绕开它的裸 `String(e)` / `.message` | 新增一个裸取错因的 catch ⇒ 红 |
 *
 * 运行:`tsx tests/WS-FND-516-shutdown-never-rejects.test.ts`(Node 22 不能直接跑 .ts;本机带 tsx 的 NODE_OPTIONS,见任务书 §3)
 * 写法:所有异步场景在顶层 await 里先跑完收集结果,`test()` 回调一律同步(harness 的 test 不等待 async)。
 * 没验到:真进程里 SIGTERM 的实际日志与退出码(那是 WS-FND-321 的真进程口径;本套件对 `.catch` 只钉文本)。
 */
import { readFileSync } from 'node:fs';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { shutdownServer } from '../server/src/index.ts';
import type { ShutdownReport } from '../server/src/index.ts';
import { SqliteDb } from '../server/src/db/driver.sqlite.ts';

type Rt = Parameters<typeof shutdownServer>[0];

/** 要被抛出的值;包一层是为了区分「不抛」与「抛 undefined」。 */
interface Throw { readonly v: unknown }
interface CaseOpts { transport?: Throw; npcFlush?: Throw; close?: Throw; dbClose?: Throw }
interface CaseOut {
  calls: string[];
  settled: 'resolve' | 'reject';
  report: ShutdownReport | null;
  why: string;
}

const nullProto = (): unknown => Object.create(null);

/** 假 runtime(只有 `close` 与 `db`)+ 真 `shutdownServer`;`db` 借 `SqliteDb.prototype` 过 `instanceof`,不开真库。 */
function makeRuntime(opts: CaseOpts, calls: string[]): Rt {
  const db = Object.create(SqliteDb.prototype) as SqliteDb;
  Object.defineProperty(db, 'close', {
    value: (): void => {
      calls.push('db:close');
      if (opts.dbClose !== undefined) throw opts.dbClose.v;
    },
  });
  return {
    db,
    close: (): boolean => {
      calls.push('close');
      if (opts.close !== undefined) throw opts.close.v;
      return true;
    },
  } as unknown as Rt;
}

const stopOf = (opts: CaseOpts, calls: string[]) => async (): Promise<void> => {
  calls.push('transport');
  if (opts.transport !== undefined) throw opts.transport.v;
};
const flushOf = (opts: CaseOpts, calls: string[]) => (): void => {
  calls.push('npcFlush');
  if (opts.npcFlush !== undefined) throw opts.npcFlush.v;
};

async function runCase(opts: CaseOpts): Promise<CaseOut> {
  const calls: string[] = [];
  const rt = makeRuntime(opts, calls);
  return shutdownServer(rt, stopOf(opts, calls), 50, flushOf(opts, calls)).then(
    (r): CaseOut => ({ calls, settled: 'resolve', report: r, why: '' }),
    (e: unknown): CaseOut => ({
      calls,
      settled: 'reject',
      report: null,
      why: e instanceof Error ? e.message : Object.prototype.toString.call(e),
    }),
  );
}

const FULL_ORDER = ['transport', 'npcFlush', 'close', 'db:close'];
const NULL_TEXT = '[object Object]';

const cFlush = await runCase({ npcFlush: { v: nullProto() } });
const cTransport = await runCase({ transport: { v: nullProto() } });
const cClose = await runCase({ close: { v: nullProto() } });
const cDb = await runCase({ dbClose: { v: nullProto() } });
const cAll = await runCase({
  transport: { v: nullProto() }, npcFlush: { v: nullProto() }, close: { v: nullProto() }, dbClose: { v: nullProto() },
});
const cSymbol = await runCase({ npcFlush: { v: Symbol('boom') } });
const cErrors = await runCase({
  transport: { v: new Error('传输层炸了') }, npcFlush: { v: new Error('居民库炸了') },
  close: { v: new Error('终存炸了') }, dbClose: { v: new Error('关库炸了') },
});
const cLong = await runCase({ npcFlush: { v: 'L'.repeat(500) } });
const cToStr = await runCase({ close: { v: { toString(): string { throw new Error('toString 炸了'); } } } });
const cOk = await runCase({});

/* 防重入:同一个 runtime 在失败之后再调,拿到同一个 promise,close 只跑一次。 */
const reCalls: string[] = [];
const reOpts: CaseOpts = { npcFlush: { v: nullProto() } };
const reRt = makeRuntime(reOpts, reCalls);
const reP1 = shutdownServer(reRt, stopOf(reOpts, reCalls), 50, flushOf(reOpts, reCalls));
const reP2 = shutdownServer(reRt, stopOf(reOpts, reCalls), 50, flushOf(reOpts, reCalls));
const reR1 = await reP1.then((r) => ({ ok: true as const, r }), () => ({ ok: false as const, r: null }));
const reP3 = shutdownServer(reRt, stopOf(reOpts, reCalls), 50, flushOf(reOpts, reCalls));

const resolved = (c: CaseOut, label: string): ShutdownReport => {
  ok(c.settled === 'resolve', `★[${label}] shutdownServer 从不 reject;实际 reject:${c.why};已发生的调用 ${c.calls.join(' → ')}`);
  return c.report as ShutdownReport;
};

test('FND516-1 ★★ npcFlush 抛空原型对象:不 reject、close 与关库照做、回执留因(修前:errorText 抛 ⇒ close 不执行)', () => {
  const r = resolved(cFlush, 'npcFlush');
  eq(cFlush.calls, FULL_ORDER, '★ 调用序列:传输层 → npcFlush → close → 关库,一步不少');
  eq(r.npcFlushError, NULL_TEXT, '★ npcFlushError 留因');
  eq(r.closeError, null, 'npcFlush 的错不许算到 closeError 头上');
  eq(r.dbClosed, true, '★ 关库照做');
});

test('FND516-2 ★ 传输层抛空原型对象:不 reject、npcFlush / close / 关库照做', () => {
  const r = resolved(cTransport, '传输层');
  eq(cTransport.calls, FULL_ORDER, '★ 调用序列');
  eq(r.transportClosed, false, '传输层没收完');
  eq(r.transportError, NULL_TEXT, '★ transportError 留因');
  eq(r.npcFlushError, null, 'npcFlush 无错');
  eq(r.dbClosed, true, '关库照做');
});

test('FND516-3 ★ close 抛空原型对象:不 reject、关库照做、closeError 留因', () => {
  const r = resolved(cClose, 'close');
  eq(cClose.calls, FULL_ORDER, '★ 调用序列(close 抛错后关库仍执行)');
  eq(r.closeError, NULL_TEXT, '★ closeError 留因');
  eq(r.dbClosed, true, '★ 关库照做');
  eq(r.dbError, null, '关库无错');
});

test('FND516-4 ★ 关库抛空原型对象:不 reject、dbError 留因、dbClosed 为假', () => {
  const r = resolved(cDb, '关库');
  eq(cDb.calls, FULL_ORDER, '★ 调用序列');
  eq(r.dbError, NULL_TEXT, '★ dbError 留因');
  eq(r.dbClosed, false, '关库失败 ⇒ dbClosed 为假');
  eq(r.closeError, null, 'close 无错');
});

test('FND516-5 ★★ 四步同时抛空原型对象:仍不 reject、四个回执都有因、顺序不变', () => {
  const r = resolved(cAll, '四步全抛');
  eq(cAll.calls, FULL_ORDER, '★ 四步都抛也一步不少');
  eq([r.transportError, r.npcFlushError, r.closeError, r.dbError], [NULL_TEXT, NULL_TEXT, NULL_TEXT, NULL_TEXT], '★ 四个回执都留因');
  eq([r.transportClosed, r.dbClosed], [false, false], '传输层没收完、库没关成');
});

test('FND516-6 对照口径:Symbol / Error / 超长字符串 / toString 抛错的对象,回执精确且 ≤ 160(兜底不许吞掉常规路径)', () => {
  eq(resolved(cSymbol, 'Symbol').npcFlushError, 'Symbol(boom)', 'Symbol 的回执');
  const r = resolved(cErrors, '四个 Error');
  eq([r.transportError, r.npcFlushError, r.closeError, r.dbError], ['传输层炸了', '居民库炸了', '终存炸了', '关库炸了'], '★ Error 取 message,四步各归各位');
  const long = resolved(cLong, '超长字符串').npcFlushError;
  eq(long, 'L'.repeat(160), '★ 超长字符串截成恰 160');
  eq(resolved(cToStr, 'toString 抛错').closeError, NULL_TEXT, 'toString 抛错的对象走类型标签兜底');
  eq(cToStr.calls, FULL_ORDER, 'toString 抛错也不拦后面的步骤');
});

test('FND516-7 失败之后再调同一个 runtime:同一个 promise、不 reject、close 只跑一次', () => {
  ok(reR1.ok, '★ 第一次调用不 reject');
  ok(reP1 === reP2, '连发返回同一个 promise');
  ok(reP1 === reP3, '失败收尾之后再调还是同一个 promise');
  eq(reCalls.filter((x) => x === 'close').length, 1, '★ close 只跑一次');
  eq(reCalls.filter((x) => x === 'npcFlush').length, 1, 'npcFlush 只跑一次');
});

test('FND516-11 ★ 全程无错:回执四个错因都是 null、传输层收完、库已关,调用序列完整(防「无错也报失败」)', () => {
  const r = resolved(cOk, '无错');
  eq(cOk.calls, FULL_ORDER, '★ 调用序列');
  eq([r.transportError, r.npcFlushError, r.closeError, r.dbError], [null, null, null, null], '★ 四个错因都是 null');
  eq([r.transportClosed, r.dbClosed], [true, true], '★ 传输层收完、库已关');
});

/* ═════════════════ 源码文本判据 ═════════════════ */

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真(写法同 WS-FND-503 / 244 的 strip)。 */
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/** 取 play.ts 里 `shutdownServer(assembled.runtime` 起、到 `process.on('SIGINT'` 止的那一段(关服调用点)。 */
function shutdownCallSite(): { site: string; thenAt: number; catchAt: number } {
  const code = strip(src('scripts/play.ts'));
  const at = code.indexOf('shutdownServer(assembled.runtime');
  ok(at >= 0, '找得到 shutdownServer(assembled.runtime 调用点');
  const end = code.indexOf("process.on('SIGINT'", at);
  ok(end > at, '找得到调用点之后的 process.on(\'SIGINT\'');
  const site = code.slice(at, end);
  return { site, thenAt: site.indexOf('.then('), catchAt: site.indexOf('.catch(') };
}

test('FND516-8 ★ 源码:play.ts 的 shutdownServer(...).then(...) 之后接 .catch(,且调用点只有这一个 .catch', () => {
  const { site, thenAt, catchAt } = shutdownCallSite();
  ok(thenAt >= 0, '调用点有 .then(');
  ok(catchAt >= 0, '★ 调用点有 .catch(:关服失败不能变成未处理拒绝');
  ok(catchAt > thenAt, '★ .catch( 在 .then( 之后(接在同一条 promise 链上)');
  eq(count(site, '.catch('), 1, '调用点恰好 1 个 .catch(');
});

test('FND516-9 ★ 源码:.catch 体写日志、用 errorText 取因、process.exit(1),不用会抛的 String(e);.then 体仍是 exit(0)', () => {
  const { site, catchAt } = shutdownCallSite();
  ok(catchAt >= 0, '前置:有 .catch(');
  const thenBody = site.slice(0, catchAt);
  const catchBody = site.slice(catchAt);
  ok(catchBody.includes('log('), '★ .catch 体里写日志(关服失败要留因)');
  ok(catchBody.includes('errorText('), '★ .catch 体用 errorText 取因(String(e) 对空原型对象会抛)');
  ok(!catchBody.includes('String('), '★ .catch 体里没有裸 String(…)');
  ok(!catchBody.includes('.stack'), '.catch 体里不碰 .stack(空原型对象没有)');
  eq(count(catchBody, 'process.exit(1)'), 1, '★ .catch 体里恰好 1 处 process.exit(1)(失败以非 0 退出)');
  ok(!catchBody.includes('process.exit(0)'), '★ .catch 体里没有 process.exit(0)');
  eq(count(thenBody, 'process.exit(0)'), 1, '.then 体里仍恰好 1 处 process.exit(0)');
  const code = strip(src('scripts/play.ts'));
  ok(/import \{[^}]*\berrorText\b[^}]*\} from '\.\.\/server\/src\/index\.ts';/.test(code), '★ play.ts 从 server/src/index.ts 引 errorText(相对导入带 .ts)');
  ok(/export const errorText\b/.test(strip(src('server/src/index.ts'))), 'index.ts 导出 errorText');
});

test('FND516-10 ★ 源码:runShutdown 体内四处取错因都走 errorText(e),没有绕开它的裸 String(e) / .message', () => {
  const code = strip(src('server/src/index.ts'));
  const start = code.indexOf('async function runShutdown(');
  ok(start >= 0, '找得到 runShutdown');
  const end = code.indexOf('\n}\n', start);
  ok(end > start, '找得到 runShutdown 的函数尾');
  const body = code.slice(start, end);
  eq(count(body, 'errorText(e)'), 4, '★ 四个 catch(传输层 / 居民终存 / close / 关库)都经 errorText(e)');
  eq(count(body, 'catch (e)'), 4, '★ runShutdown 里恰好 4 个 catch (e):没有第 5 个没走 errorText 的出口');
  ok(!body.includes('String('), '★ runShutdown 体内没有裸 String(…)');
  ok(!body.includes('.message'), '★ runShutdown 体内没有裸 .message');
});

report('WS-FND-516');
