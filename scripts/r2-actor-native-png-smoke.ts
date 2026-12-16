/** Explicit local R2-764 regression; no installation, HTTP listener or game.
 *
 * On a Linux development host with a preinstalled Chromium executable:
 *   node scripts/r2-actor-native-png-smoke.ts /usr/bin/google-chrome
 * A Linux root operator is needed solely to create a fresh network namespace
 * and drop to the existing unprivileged nobody user for the browser. There
 * is no unsafe flag, network fallback, real profile or default npm gate.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, chmodSync, chownSync, constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const UNSHARE = '/usr/bin/unshare', RUNUSER = '/usr/sbin/runuser', TIMEOUT = '/usr/bin/timeout', ID = '/usr/bin/id';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const unsupported = (reason: string) => ({ status: 'unsupported' as const, reason });
const fail = (reason: string) => ({ status: 'fail' as const, reason });
const executable = (file: string) => accessSync(file, constants.X_OK);
const text = (path: string) => readFileSync(join(root, path), 'utf8');


type Row = Record<string, unknown>;
const row = (v: unknown): Row | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Row : null;

async function browserReport(browser: string, scratch: string, html: string) {
  // The two extra pipes are local inherited descriptors, not a debugging
  // socket, so Chromium executes inside the fresh network namespace.
  const child = spawn(TIMEOUT, ['--kill-after=4s', '28s',
    UNSHARE, '--net', '--fork', '--kill-child=TERM', '--', RUNUSER, '--user', 'nobody', '--preserve-environment', '--', browser,
    '--headless', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-default-apps',
    '--user-data-dir=' + join(scratch, 'profile'), '--remote-debugging-pipe', 'about:blank',
  ], { cwd: scratch, env: { PATH: '/usr/bin:/bin', HOME: scratch, LANG: 'C.UTF-8',
    XDG_CONFIG_HOME: join(scratch, 'config'), XDG_CACHE_HOME: join(scratch, 'cache') },
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const out = child.stdio[3], incoming = child.stdio[4];
  let gone = false, serial = 0, buffered = Buffer.alloc(0);
  const pending = new Map<number, { resolve: (reply: Row) => void; reject: (error: Error) => void }>();
  function interrupted() {
    for (const wait of pending.values()) wait.reject(new Error('browser-pipe-stopped'));
    pending.clear();
  }
  const done = new Promise<void>((ok) => child.once('close', () => { gone = true; interrupted(); ok(); }));
  child.on('error', interrupted);
  if (!(out instanceof Writable) || !(incoming instanceof Readable)) {
    child.kill();
    await done;
    return unsupported('local-chromium-pipe-unavailable');
  }
  out.on('error', interrupted);
  incoming.on('error', interrupted);
  incoming.on('data', (data: Buffer) => {
    buffered = Buffer.concat([buffered, data]);
    if (buffered.length > 512 * 1024) { interrupted(); child.kill(); return; }
    for (let end = buffered.indexOf(0); end >= 0; end = buffered.indexOf(0)) {
      const raw = buffered.subarray(0, end).toString('utf8');
      buffered = buffered.subarray(end + 1);
      let received: Row | null;
      try { received = row(JSON.parse(raw)); } catch { interrupted(); return; }
      if (!received || typeof received.id !== 'number') continue;
      const request = pending.get(received.id);
      if (!request) continue;
      pending.delete(received.id);
      const result = row(received.result);
      if (result) request.resolve(result);
      else request.reject(new Error('browser-command-refused'));
    }
  });
  function send(method: string, params: Row = {}, sessionId?: string) {
    return new Promise<Row>((resolve, reject) => {
      if (gone || !(out instanceof Writable)) { reject(new Error('browser-pipe-stopped')); return; }
      const id = ++serial;
      pending.set(id, { resolve, reject });
      out.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
  try {
    const listed = await send('Target.getTargets');
    const page = Array.isArray(listed.targetInfos) ? listed.targetInfos.map(row).find((x) => x?.type === 'page') : null;
    if (!page || typeof page.targetId !== 'string') return unsupported('sandboxed-chromium-has-no-local-page');
    const attach = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    if (typeof attach.sessionId !== 'string') return unsupported('sandboxed-chromium-could-not-attach-local-page');
    const session = attach.sessionId;
    const navigation = await send('Page.navigate', { url: pathToFileURL(html).href }, session);
    if (navigation.errorText !== undefined) return unsupported('sandboxed-chromium-refused-the-local-file');

    // Allow real tasks (WebCrypto and native PNG decoding) time to finish.
    // A dummy result or a still-pending page is never considered a pass.
    for (let i = 0; i < 120; i++) {
      const evalResult = await send('Runtime.evaluate', {
        expression: 'document.getElementById("r2-native-png-probe")?.textContent ?? null', returnByValue: true,
      }, session);
      const report = row(evalResult.result)?.value;
      if (typeof report === 'string' && report !== 'PENDING') {
        const value = row(JSON.parse(report));
        if (!value || !('status' in value)) return fail('native-probe-report-invalid');
        return value;
      }
      await delay(75);
    }
    return fail('native-probe-did-not-complete');
  } catch { return unsupported('sandboxed-chromium-could-not-run-the-local-file'); }
  finally {
    if (!gone) {
      if (!out.destroyed) out.write(JSON.stringify({ id: ++serial, method: 'Browser.close' }) + '\0');
      await Promise.race([done, delay(900)]);
      if (!gone) child.kill();
    }
    await done;
  }
}
async function probe(browserArg: string | undefined) {
  if (process.platform !== 'linux' || process.getuid?.() !== 0) return unsupported('linux-offline-launcher-unavailable');
  if (!browserArg || !isAbsolute(browserArg)) return unsupported('pass-one-existing-absolute-chromium-executable');
  let browser: string, nobody: number, group: number;
  try {
    browser = realpathSync(browserArg);
    for (const name of [browser, UNSHARE, RUNUSER, TIMEOUT, ID]) executable(name);
    nobody = Number(execFileSync(ID, ['-u', 'nobody'], { encoding: 'utf8' }).trim());
    group = Number(execFileSync(ID, ['-g', 'nobody'], { encoding: 'utf8' }).trim());
    if (!Number.isSafeInteger(nobody) || !Number.isSafeInteger(group) || nobody <= 0 || group <= 0) {
      return unsupported('non-root-browser-account-unavailable');
    }
    // Never launch Chrome without a kernel-enforced fresh network namespace.
    execFileSync(UNSHARE, ['--net', '--', '/bin/true'], { stdio: 'ignore', timeout: 4000 });
  } catch { return unsupported('offline-namespace-or-browser-unavailable'); }

  const built = await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    root,
    logLevel: 'silent',
    build: { write: false, target: 'es2022', sourcemap: false,
      lib: { entry: join(root, 'tests/fixtures/r2_actor_native_png_browser_probe.ts'), formats: ['iife'], name: 'R2NativePngProbe' },
    },
  });
  const single = Array.isArray(built) && built.length === 1 ? built[0] : built;
  if (!single || !('output' in single) || single.output.length !== 1) return fail('non-standalone-probe-bundle');
  const [chunk] = single.output;
  if (!chunk || chunk.type !== 'chunk' || chunk.imports.length !== 0 || chunk.dynamicImports.length !== 0) {
    return fail('probe-bundle-has-extra-imports');
  }
  const assets = 'assets/r2/actor-atlas-v1/';
  const payload = JSON.stringify({
    manifest: JSON.parse(text(assets + 'rects.json')),
    human: readFileSync(join(root, assets, 'human-flat.png')).toString('base64'),
    creatures: readFileSync(join(root, assets, 'creatures.png')).toString('base64'),
  }).replaceAll('<', '\\u003c');
  const code = chunk.code + '\nvoid R2NativePngProbe.probeR2ActorNativePngBrowser(' + payload
    + ').then(r=>document.getElementById("r2-native-png-probe").textContent=JSON.stringify(r),'
    + '()=>document.getElementById("r2-native-png-probe").textContent=JSON.stringify({status:"fail",reason:"browser-probe-threw"}));\n';
  if (/<\/script/i.test(code)) return fail('unexpected-inline-script-boundary');
  const hash = createHash('sha256').update(code).digest('base64');
  const page = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
    + 'base-uri \'none\'; connect-src \'none\'; form-action \'none\'; script-src \'sha256-' + hash + '\'">'
    + '<pre id="r2-native-png-probe">PENDING</pre><script>' + code + '</script>';

  const scratch = mkdtempSync(join(tmpdir(), 'r2-native-png-'));
  try {
    const html = join(scratch, 'probe.html'), home = join(scratch, 'browser');
    writeFileSync(html, page, { mode: 0o444, flag: 'wx' });
    // The unprivileged browser can read but cannot replace the test input.
    // Its private writable profile is a separate directory underneath it.
    chmodSync(scratch, 0o711);
    mkdirSync(home, { mode: 0o700 });
    chownSync(home, nobody, group);

    return await browserReport(browser, home, html);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = process.argv.length === 3 ? await probe(process.argv[2]) : unsupported('pass-exactly-one-local-browser');
    console.log(JSON.stringify(result));
    process.exitCode = result.status === 'pass' ? 0 : result.status === 'unsupported' ? 3 : 1;
  } catch {
    console.log(JSON.stringify(fail('could-not-build-or-inspect-the-local-probe')));
    process.exitCode = 1;
  }
}
