/**
 * WS-FND-503 · a7impl 步 1:优雅关服的顺序与兜底 —— 居民终存 `npcFlush` 先于 `runtime.close()`,
 * 它抛错不许拦住终存与关库,回执如实留因。
 *
 * ## 为什么顺序是硬约束
 * ```text
 *   ① 传输层收完 → ② npcFlush(居民库落最后一笔)→ ③ runtime.close()(世界终存)→ ④ 关库
 *   npcFlush 要写居民库,而居民库与世界存档在同一个文件里:库在 ④ 关掉后再写会整个落空;
 *   放在 ③ 之后则「世界已终存、居民还停在更早位置」的两本账在优雅关服时仍然错开。
 * ```
 *
 * ## 守的是
 *   1  顺序:传输层收完 → npcFlush → close → 关库(事件序列读数,不靠墙钟赛跑)
 *   2  npcFlush 抛错:不向外抛,回执 npcFlushError 有原因,closeError 为 null,close 与关库照做
 *   3  传输层超时:npcFlush 照做,顺序仍在 close 之前
 *   4  防重入:连发 / 事后再调返回同一个 promise,npcFlush 只跑一次
 *   5  不传 npcFlush:事件序列与 WS-FND-322 一致,npcFlushError === null
 *   6  源码文本:runShutdown 体内 `npcFlush()` 调用位置在唯一一处 `runtime.close();` 之前
 *   7  源码文本:`scripts/play.ts` 的 `shutdownServer(` 调用点带 `assembled.npcFlush`,并打 `npcFlushError` 日志
 *
 * 运行:`tsx tests/WS-FND-503-npc-shutdown-order.test.ts`(只用 `/tmp/a7impl_503_*` 下的临时库)
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble, shutdownServer } from '../server/src/index.ts';
import type { ShutdownReport } from '../server/src/index.ts';
import { SqliteDb } from '../server/src/db/driver.sqlite.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';

const T0 = 1_700_000_000_000;
const TMP_ROOT = mkdtempSync('/tmp/a7impl_503_');
let dbSeq = 0;
const freshPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** 开一个落盘的空世界,给 `runtime.close` 与 `db.close` 装上「只记事件、照常转发」的探针。 */
function rig(events: string[]): { rt: ReturnType<typeof assemble>['runtime'] } {
  const a = assemble({ sizeCells: 16, mobs: false, dbPath: freshPath(), clock: fixedClock(T0) });
  const rt = a.runtime;
  const db = rt.db;
  if (!(db instanceof SqliteDb)) throw new Error('前置:落盘装配出来的应是 SqliteDb');
  const realClose = rt.close.bind(rt);
  rt.close = (): boolean => { events.push('close'); return realClose(); };
  const realDbClose = db.close.bind(db);
  db.close = (): void => { events.push('db:close'); realDbClose(); };
  return { rt };
}

const slowStop = (events: string[]) => async (): Promise<void> => {
  events.push('transport:start');
  await sleep(40);
  events.push('transport:end');
};

/* 所有异步场景在顶层先跑完、收集结果,`test()` 回调全部同步(harness 的 test 不等待 async)。 */

const e1: string[] = [];
const s1 = await (async () => {
  const { rt } = rig(e1);
  return shutdownServer(rt, slowStop(e1), undefined, () => { e1.push('npcFlush'); });
})();

const e2: string[] = [];
const s2 = await (async () => {
  const { rt } = rig(e2);
  return shutdownServer(rt, async () => { /* 没有传输层 */ }, undefined, () => {
    e2.push('npcFlush');
    throw new Error('居民库炸了');
  });
})();

const e3: string[] = [];
const s3 = await (async () => {
  const { rt } = rig(e3);
  const never = (): Promise<void> => new Promise<void>(() => { /* 传输层永不收完 */ });
  return shutdownServer(rt, never, 30, () => { e3.push('npcFlush'); });
})();

const e4: string[] = [];
const s4 = await (async () => {
  const { rt } = rig(e4);
  const flush = (): void => { e4.push('npcFlush'); };
  const p1 = shutdownServer(rt, slowStop(e4), undefined, flush);
  const p2 = shutdownServer(rt, slowStop(e4), undefined, flush);
  const r = await p1;
  const p3 = shutdownServer(rt, slowStop(e4), undefined, flush);
  return { r, same12: p1 === p2, same13: p1 === p3 };
})();

const e5: string[] = [];
const s5: ShutdownReport = await (async () => {
  const { rt } = rig(e5);
  return shutdownServer(rt, slowStop(e5));
})();

test('FND503-1 ★★ 顺序:传输层收完 → npcFlush → close → 关库(修前:npcFlush 根本不存在,事件序列里没有它)', () => {
  eq(e1, ['transport:start', 'transport:end', 'npcFlush', 'close', 'db:close'], '★ 事件序列');
  eq(s1.npcFlushError, null, '居民终存无错 ⇒ npcFlushError 为 null');
  eq(s1.closeError, null, '世界终存无错');
  eq(s1.dbClosed, true, '库已关');
});

test('FND503-2 ★ npcFlush 抛错:不向外抛,原因进回执,close 与关库照做', () => {
  ok((s2.npcFlushError ?? '').includes('居民库炸了'), `★ 抛错原因进 npcFlushError:${String(s2.npcFlushError)}`);
  eq(s2.closeError, null, '★ npcFlush 的错不许算到 closeError 头上');
  eq(s2.dbClosed, true, '★ 居民终存失败也要关库');
  eq(e2, ['npcFlush', 'close', 'db:close'], '★ 抛错后 close 与关库照常发生,且 close 在 npcFlush 之后');
});

test('FND503-3 传输层超时:npcFlush 照做,仍在 close 之前', () => {
  eq(s3.transportClosed, false, '前置:传输层确实没收完');
  eq(e3, ['npcFlush', 'close', 'db:close'], '★ 事件序列');
  eq(s3.npcFlushError, null, '居民终存无错');
});

test('FND503-4 防重入:连发与事后再调都是同一个 promise,npcFlush 只跑一次', () => {
  ok(s4.same12, '连发两次返回同一个 promise');
  ok(s4.same13, '结束之后再调也是同一个 promise');
  eq(e4.filter((x) => x === 'npcFlush').length, 1, '★ npcFlush 只发生一次');
  eq(e4.filter((x) => x === 'close').length, 1, 'close 只发生一次');
  eq(s4.r.npcFlushError, null, '回执无居民终存错');
});

test('FND503-5 不传 npcFlush:事件序列与 322 一致,npcFlushError 为 null(回执向后兼容)', () => {
  eq(e5, ['transport:start', 'transport:end', 'close', 'db:close'], '事件序列');
  eq(s5.npcFlushError, null, '没传 ⇒ 没有错');
  eq(s5.transportClosed, true, '传输层收完');
  eq(s5.dbClosed, true, '库已关');
});

/* ═════════════════ 源码文本判据 ═════════════════ */

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真(写法同 WS-FND-244 的 stripComments)。 */
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

test('FND503-6 源码:runShutdown 体内 `npcFlush()` 的调用在唯一一处 `runtime.close();` 之前', () => {
  const code = strip(src('server/src/index.ts'));
  const start = code.indexOf('async function runShutdown(');
  ok(start >= 0, '找得到 runShutdown');
  const end = code.indexOf('\n}\n', start);
  ok(end > start, '找得到 runShutdown 的函数尾');
  const body = code.slice(start, end);
  eq(count(body, 'runtime.close();'), 1, 'runShutdown 体内 `runtime.close();` 恰好 1 处');
  const call = body.search(/\bnpcFlush\(\)/);
  ok(call >= 0, '★ runShutdown 体内有 `npcFlush()` 调用');
  ok(call < body.indexOf('runtime.close();'), '★ npcFlush() 的调用位置在 runtime.close(); 之前');
});

test('FND503-7 源码:scripts/play.ts 的 shutdownServer 调用点带 assembled.npcFlush,并打 npcFlushError 日志', () => {
  const code = strip(src('scripts/play.ts'));
  const at = code.indexOf('shutdownServer(assembled.runtime');
  ok(at >= 0, '找得到 shutdownServer(assembled.runtime 调用点');
  const callText = code.slice(at, code.indexOf('.then(', at));
  ok(callText.includes('assembled.npcFlush'), `★ 调用点把 assembled.npcFlush 传进去:${callText.replace(/\s+/g, ' ')}`);
  ok(code.includes('if (r.npcFlushError !== null) log('), '★ 关服日志里有「if (r.npcFlushError !== null) log(」这一行(只含字段名的子串会被模板字符串里的同名引用蒙混过关)');
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-503');
