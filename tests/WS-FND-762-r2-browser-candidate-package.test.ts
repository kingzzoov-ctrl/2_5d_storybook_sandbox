import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

type Output = Array<{
  type: 'asset' | 'chunk';
  fileName: string;
  source?: string | Uint8Array;
  modules?: Record<string, unknown>;
}>;
type PackageEvidence = { files: string[]; entry: string; pages: number };
type TestBuild = {
  buildR2BrowserCandidate(): Promise<{ output: Output; evidence: PackageEvidence }>;
  verifyR2BrowserArtifacts(output: Output): PackageEvidence;
  r2BrowserModuleGuard(): unknown;
};

const candidate = await import(new URL('../scripts/build-r2-browser-candidate.mjs', import.meta.url).href) as TestBuild;
const packaged = await candidate.buildR2BrowserCandidate();
const viteName = 'vite';
const vite = await import(viteName) as { build(options: unknown): Promise<unknown> };
const forbiddenEntry = '\0r2-in-process-forbidden-test';
const forbiddenHelper = '\0r2-in-process-forbidden-helper';
const forbiddenPath = fileURLToPath(new URL('../server/src/sim/r2_dawn_creek_local_session.ts', import.meta.url));
let forbiddenMessage = '';
try {
  await vite.build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
    plugins: [candidate.r2BrowserModuleGuard(), {
      name: 'r2-test-server-import-never-executed',
      resolveId(id: string) {
        if (id === forbiddenEntry || id === forbiddenHelper) return id;
        return null;
      },
      load(id: string) {
        if (id === forbiddenEntry) return 'import ' + JSON.stringify(forbiddenHelper) + ';';
        if (id === forbiddenHelper) return 'import ' + JSON.stringify(forbiddenPath) + ';';
        return null;
      },
    }],
    build: { write: false, emptyOutDir: false, rollupOptions: { input: forbiddenEntry } },
  });
} catch (error) {
  forbiddenMessage = error instanceof Error ? error.message : String(error);
}

function denied(body: () => unknown, reason: RegExp) {
  let message = '';
  try { body(); } catch (error) { message = error instanceof Error ? error.message : String(error); }
  ok(reason.test(message), 'Expected artifact refusal: ' + reason.source);
}

test('FND762-1 genuine ES2022 candidate builds relative HTML with only the two reviewed atlas PNGs', () => {
  const { output, evidence } = packaged;
  eq(evidence.pages, 2);
  eq(evidence.files.length, 5);
  ok(evidence.files.includes('index.html') && evidence.files.includes('.vite/manifest.json'));
  const html = output.find(o => o.fileName === 'index.html');
  ok(String(html?.source).includes('房间未连接') && !String(html?.source).includes('/src/main.ts'));
  const only = output.filter(o => o.fileName.endsWith('.png')).map(o =>
    o.source instanceof Uint8Array ? o.source.byteLength : -1).sort((a, b) => a - b);
  eq(only, [95835, 216843]);
  const chunk = output.find(o => o.fileName === evidence.entry);
  const observed = Object.keys(chunk?.modules ?? {});
  ok(observed.some(id => id.endsWith('r2_actor_png_runtime_decode.ts'))
    && observed.some(id => id.endsWith('r2_actor_sprite_stage.ts'))
    && !observed.some(id => /\/server\/|\/client\/src\/main\.ts/.test(id)));
});

test('FND762-2 a same-sized artifact PNG byte change is refused', () => {
  const broken = packaged.output.map(o => {
    if (!o.fileName.includes('/creatures-') || !(o.source instanceof Uint8Array)) return o;
    const copy = Uint8Array.from(o.source);
    copy[copy.length - 9] ^= 1;
    return { ...o, source: copy };
  });
  denied(() => candidate.verifyR2BrowserArtifacts(broken), /atlas bytes differ/);
});

test('FND762-3 missing packaged resource and unrelated PNG are refused', () => {
  const missing = packaged.output.filter(o => !o.fileName.includes('/human-flat-'));
  denied(() => candidate.verifyR2BrowserArtifacts(missing), /Missing an actual emitted/);
  const extra = [...packaged.output, { type: 'asset' as const, fileName: 'assets/extra-face.png', source: new Uint8Array(4) }];
  denied(() => candidate.verifyR2BrowserArtifacts(extra), /Unapproved PNG/);
});

test('FND762-4 an external entry script is refused', () => {
  const external = packaged.output.map(o => o.fileName === 'index.html'
    ? { ...o, source: '<script type="module" src="https://example.invalid/r2.mjs"></script>' }
    : o);
  denied(() => candidate.verifyR2BrowserArtifacts(external), /unscoped or missing resource/);
});

test('FND762-5 the actual in-process server import cannot enter even transitively', () => {
  ok(/R2 package forbids server, Node and legacy app imports/.test(forbiddenMessage));
});

report('WS-FND-762');
