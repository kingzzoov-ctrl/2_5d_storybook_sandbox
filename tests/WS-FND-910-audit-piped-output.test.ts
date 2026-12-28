/**
 * WS-FND-910:判据形态审计判红时,输出经管道也要完整到达读端。
 *
 * 门禁靠汇总行判结果。脚本打完约 95 KB 报告后直接 `process.exit(1)`,管道里没写完的部分就丢了;
 * 读端慢一点,汇总行就读不到,门禁报「未产出可解析汇总」。
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/* 读端先晾着,等审计(约 12 秒)写完再读。晾得不够只会漏报,不会误报。 */
const READ_DELAY_MS = 30_000;

/* `--strict` 只要有命中(含已登记)就判红,走的是「打完报告再退出」那条路,不依赖当前水位。 */
const child = spawn(process.execPath, ['scripts/judgement_audit.ts', '--strict'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'],
});
/* 同步堵住事件循环,期间这一端一个字节也不读。
   只 `pause()` 不够:Node 仍可能把数据收进自己的缓冲,丢失就显不出来。 */
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, READ_DELAY_MS);
const chunks: Buffer[] = [];
child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk); });
const result = await new Promise<{ status: number | null; signal: string | null; error: Error | null }>((resolve) => {
  child.on('error', (error) => { resolve({ status: null, signal: null, error }); });
  child.on('close', (status, signal) => { resolve({ status, signal, error: null }); });
});
const out = Buffer.concat(chunks).toString('utf8');

test('FND910-1 前提:审计起得来、不是被杀掉的,有命中时 --strict 判红', () => {
  eq(result.error, null, '启动错误');
  eq(result.signal, null, '被信号杀掉');
  eq(result.status, 1, '退出码');
});

test('FND910-2 ★ 读端迟读,汇总行和结论行照样到', () => {
  const got = `只收到 ${Buffer.byteLength(out)} 字节`;
  ok(/合计命中:\d+\s*处/.test(out), `汇总行丢了,${got}`);
  ok(out.includes('[--strict]'), `结论行丢了,${got}`);
});

/* 上面只走得到 --strict 那条出口;门禁走的 --baseline 出口判红与否看水位,这里按源码钉住。 */
test('FND910-3 打完报告之后的出口都只设退出码,不强行退出', () => {
  const src = readFileSync(new URL('../scripts/judgement_audit.ts', import.meta.url), 'utf8');
  const from = src.indexOf('三种出口');
  ok(from >= 0, '找得到出口那一段');
  ok(!src.slice(from).includes('process.exit('), '出口段里还有强行退出');
});

report('WS-FND-910');
