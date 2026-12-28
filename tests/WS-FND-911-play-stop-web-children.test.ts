/**
 * WS-FND-911:试玩服正常停服时,网页服要连它的子进程一起结束。
 *
 * `scripts/play.ts` 经 shell → npm → vite 起网页服,停服时只结束了最外层,vite 一直占着端口
 * (2026-12-28 实测:只给 play.ts 发一次 SIGTERM,预览端口仍在监听)。
 * 这里在 PATH 里放一个假 npm,让它带出一个长命的孙进程顶替 vite。
 */
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const freePort = (): Promise<number> => new Promise((resolve) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number };
    s.close(() => resolve(port));
  });
});
/* 僵尸进程也算已结束:它只是还没被收尸,端口已经放掉了。 */
const alive = (pid: number): boolean => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat[stat.lastIndexOf(')') + 2] !== 'Z';
  } catch { return false; }
};

const dir = mkdtempSync(join(tmpdir(), 'fnd911-'));
const pidFile = join(dir, 'grandchild.pid');
writeFileSync(join(dir, 'npm'), `#!/bin/sh\nsleep 120 &\necho $! > '${pidFile}'\nwait\n`);
chmodSync(join(dir, 'npm'), 0o755);
const readPid = (): number => {
  try { return Number(readFileSync(pidFile, 'utf8').trim()); } catch { return 0; }
};

const ports = [await freePort(), await freePort(), await freePort()];
const child = spawn(process.execPath, [
  'scripts/play.ts', '--memory',
  '--port', String(ports[0]), '--gm-port', String(ports[1]), '--web-port', String(ports[2]),
], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` },
  stdio: 'ignore',
});
const state: { exit: { code: number | null; signal: NodeJS.Signals | null } | null; error: Error | null } = {
  exit: null, error: null,
};
child.on('error', (e) => { state.error = e; });
child.on('exit', (code, signal) => { state.exit = { code, signal }; });

let grandchild = 0;
let aliveBefore = false;
let aliveAfter = true;
try {
  for (let i = 0; i < 600 && grandchild === 0 && state.exit === null; i += 1) {
    await sleep(50);
    grandchild = readPid();
  }
  await sleep(300);
  aliveBefore = grandchild > 0 && alive(grandchild);
  child.kill('SIGTERM');
  for (let i = 0; i < 600 && state.exit === null; i += 1) await sleep(50);
  for (let i = 0; i < 100 && alive(grandchild); i += 1) await sleep(50);
  aliveAfter = alive(grandchild);
} finally {
  if (state.exit === null) child.kill('SIGKILL');
  if (grandchild > 0 && alive(grandchild)) process.kill(grandchild, 'SIGKILL');
  rmSync(dir, { recursive: true, force: true });
}

test('FND911-1 前提:试玩服起了网页服,停服前孙进程活着', () => {
  eq(state.error, null, '起 play.ts 没出错');
  ok(aliveBefore, `停服前没看到活着的孙进程(pid ${grandchild})`);
});

test('FND911-2 停服走正常收尾', () => {
  eq(state.exit?.code, 0, '退出码');
  eq(state.exit?.signal, null, '不是被信号打死');
});

test('FND911-3 ★ 停服后网页服的子进程也结束了', () => {
  ok(!aliveAfter, `孙进程 ${grandchild} 还活着`);
});

report('WS-FND-911');
