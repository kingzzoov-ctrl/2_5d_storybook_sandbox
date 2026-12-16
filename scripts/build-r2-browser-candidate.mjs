import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const repo = fileURLToPath(new URL('../', import.meta.url));
const root = join(repo, 'preview/r2-browser');
const atlas = join(repo, 'assets/r2/actor-atlas-v1');
const pages = Object.freeze({
  'human-flat': { size: 95835, sha: '06ab914d8c97a5d9f449d1a2a1b8a3e77460b4eeb3aed80242eeb8367cee4a65' },
  creatures: { size: 216843, sha: '2d380eebab6a8eefbdf9a7722fac26448ec39db1a5aa173891bc1a8c67da3437' },
});
const manifestSha = '8dd82da104c9112f255fe0b1e608e974d182f0629c20d8eff5c670862bed3c79';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const normal = path => path.replace(/\\/g, '/').split('?', 1)[0];

function safeFile(name) {
  return typeof name === 'string' && /^[A-Za-z0-9._/-]+$/.test(name)
    && name.split('/').every(part => part && part !== '.' && part !== '..');
}

function assertModule(id) {
  const path = normal(id);
  if (/^(?:node:|vite:browser-external)/.test(path) || path.includes('__vite-browser-external')
    || path.startsWith(normal(join(repo, 'server')) + '/')
    || /(?:^|\/)client\/src\/(?:main|three\/boot|net\/session)\.ts$/.test(path)) {
    throw new Error('R2 package forbids server, Node and legacy app imports');
  }
}

export function r2BrowserModuleGuard() {
  return {
    name: 'r2-browser-package-boundary',
    enforce: 'pre',
    resolveId(id) { assertModule(id); return null; },
    moduleParsed(info) { assertModule(info.id); },
  };
}

function assertPage(name, bytes) {
  const spec = pages[name];
  if (!spec || bytes.byteLength !== spec.size || sha(bytes) !== spec.sha) {
    throw new Error('R2 package atlas bytes differ from reviewed source: ' + name);
  }
}

export function verifyR2BrowserArtifacts(artifact, { includeLocalMount = false } = {}) {
  const files = new Map();
  for (const item of artifact) {
    if (!safeFile(item.fileName) || files.has(item.fileName) ||
      !/^(?:index\.html|\.vite\/manifest\.json|assets\/[A-Za-z0-9._-]+\.(?:js|png))$/.test(item.fileName)) {
      throw new Error('Unexpected R2 output path');
    }
    files.set(item.fileName, item);
  }
  const html = files.get('index.html'), meta = files.get('.vite/manifest.json');
  if (html?.type !== 'asset' || meta?.type !== 'asset') throw new Error('Expected relative HTML and Vite manifest');
  const content = String(html.source);
  const refs = [...content.matchAll(/\b(?:src|href)=(["'])([^"']+)\1/gi)].map(m => m[2]);
  const scripts = [...content.matchAll(/<script\b([^>]*)>/gi)];
  if (scripts.length !== 1 || !/\btype="module"/.test(scripts[0][1]) || !refs.length
    || refs.some(ref => !ref.startsWith('./') || !files.has(ref.slice(2)))) {
    throw new Error('R2 HTML contains an unscoped or missing resource');
  }
  const manifest = JSON.parse(String(meta.source));
  const entry = manifest?.['index.html']?.file;
  if (typeof entry !== 'string' || !refs.includes('./' + entry) || files.get(entry)?.type !== 'chunk') {
    throw new Error('R2 HTML must reference its emitted module entry');
  }
  const mount = manifest?.['local-mount.mjs'];
  const mountEntry = mount?.file;
  if (includeLocalMount) {
    if (mount?.isEntry !== true || typeof mountEntry !== 'string' || mountEntry === entry ||
        files.get(mountEntry)?.type !== 'chunk' || refs.includes('./' + mountEntry) ||
        !Array.isArray(files.get(mountEntry).exports) ||
        !files.get(mountEntry).exports.includes('mountR2BrowserLocalActor')) {
      throw new Error('R2 requires a separate explicit mount export, not an HTML startup');
    }
  } else if (mount) throw new Error('The asset-only R2 package must not expose a mount entry');
  let pagesFound = 0;
  for (const name of Object.keys(pages)) {
    const matches = [...files.values()].filter(o => o.fileName.startsWith('assets/' + name + '-') && o.fileName.endsWith('.png'));
    if (matches.length !== 1 || matches[0].type !== 'asset' || !(matches[0].source instanceof Uint8Array)) {
      throw new Error('Missing an actual emitted R2 atlas page');
    }
    assertPage(name, matches[0].source);
    pagesFound++;
  }
  if ([...files.keys()].filter(name => name.endsWith('.png')).length !== pagesFound) {
    throw new Error('Unapproved PNG in isolated R2 candidate');
  }
  const modules = new Set();
  for (const o of files.values()) {
    if (o.type !== 'chunk') continue;
    const refs = [...o.imports, ...o.dynamicImports, ...(o.referencedFiles ?? []),
      ...(o.viteMetadata?.importedAssets ?? [])];
    if (refs.some(ref => !files.has(ref))) throw new Error('R2 module contains an external or missing dependency');
    for (const id of Object.keys(o.modules)) { assertModule(id); modules.add(normal(id)); }
  }
  for (const required of ['r2_actor_sprite_stage.ts', 'r2_actor_png_runtime_decode.ts']) {
    if (![...modules].some(id => id === normal(join(repo, 'client/src/three', required)))) {
      throw new Error('R2 package did not include its real art adapter: ' + required);
    }
  }
  if (includeLocalMount) {
    const seen = new Set(), mountedModules = new Set();
    function inspect(file) {
      if (seen.has(file)) return;
      seen.add(file);
      const item = files.get(file);
      if (item?.type !== 'chunk') return;
      for (const id of Object.keys(item.modules)) mountedModules.add(normal(id));
      for (const dependency of [...item.imports, ...item.dynamicImports]) inspect(dependency);
    }
    inspect(mountEntry);
    for (const required of [
      'client/src/net/r2_dawn_creek_local_controls.ts',
      'client/src/three/r2_dawn_creek_local_actor.ts',
    ]) if (!mountedModules.has(normal(join(repo, required)))) throw new Error('R2 mount closure missing existing local actor/controls');
  }
  return { files: [...files.keys()].sort(), entry, pages: pagesFound, ...(includeLocalMount ? { mountEntry } : {}) };
}

export async function buildR2BrowserCandidate({ includeLocalMount = false } = {}) {
  for (const name of Object.keys(pages)) assertPage(name, await readFile(join(atlas, name + '.png')));
  if (sha(await readFile(join(atlas, 'rects.json'))) !== manifestSha) throw new Error('R2 atlas manifest differs from reviewed source');
  const result = await build({ root, configFile: false, envDir: false, publicDir: false,
    base: './', cacheDir: join(tmpdir(), 'r2-candidate-vite-' + process.pid), logLevel: 'silent',
    plugins: [r2BrowserModuleGuard()],
    build: { target: 'es2022', assetsInlineLimit: 0, sourcemap: false,
      write: false, emptyOutDir: false, manifest: true,
      ...(includeLocalMount ? { rollupOptions: {
        input: { index: join(root, 'index.html'), 'local-mount': join(root, 'local-mount.mjs') },
        preserveEntrySignatures: 'strict',
      } } : {}),
    } });
  const output = (Array.isArray(result) ? result : [result]).flatMap(r => r.output ?? []);
  return { output, evidence: verifyR2BrowserArtifacts(output, { includeLocalMount }) };
}

async function newExternalDestination(input) {
  if (!input || !isAbsolute(input)) throw new Error('Use an absolute new output directory outside the checkout');
  const requested = resolve(input);
  const target = join(await realpath(dirname(requested)), basename(requested));
  const fromRepo = relative(await realpath(repo), target);
  if (!isAbsolute(fromRepo) && !(fromRepo === '..' || fromRepo.startsWith('..' + sep))) {
    throw new Error('The R2 candidate output may not write into the checkout');
  }
  const fromTemp = relative(await realpath(tmpdir()), target);
  if (fromTemp === '' || isAbsolute(fromTemp) || fromTemp === '..' || fromTemp.startsWith('..' + sep)) {
    throw new Error('Select a fresh candidate directory under the system temporary directory');
  }
  return target;
}

async function run(args) {
  const includeLocalMount = args.at(-1) === '--with-local-mount';
  if (includeLocalMount) args = args.slice(0, -1);
  if (!(args.length === 1 && args[0] === '--check')
    && !(args.length === 2 && args[0] === '--out-dir')) {
    throw new Error('Usage: node scripts/build-r2-browser-candidate.mjs --check OR --out-dir ABSOLUTE_NEW_DIRECTORY; optional suffix --with-local-mount');
  }
  const folder = args.length === 2 ? await newExternalDestination(args[1]) : null;
  const { output, evidence } = await buildR2BrowserCandidate({ includeLocalMount });
  if (folder) {
    await mkdir(folder, { mode: 0o700 }); // Never empty, clean, or reuse a previous destination.
    for (const file of output) {
      const dest = join(folder, file.fileName); // Paths were checked before any output write.
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, file.type === 'asset' ? file.source : file.code, { flag: 'wx' });
    }
  }
  console.log(JSON.stringify({ ...evidence, wroteFiles: Boolean(folder), roomConnected: false }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : 'R2 candidate build failed');
    process.exitCode = 1;
  });
}
