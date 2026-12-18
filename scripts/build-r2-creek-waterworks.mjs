/** Isolated local candidate. Emit only an ES module, its page and the pinned index. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { isAbsolute, join } from 'node:path';

const target = process.argv[2];
if (process.argv.length !== 3 || !target || !isAbsolute(target)) {
  throw Error('Usage: node scripts/build-r2-creek-waterworks.mjs <new absolute output directory>');
}
const root = new URL('../art/r2/source/environments/creek-bay/waterworks/v1/', import.meta.url);
const source = await readFile(new URL('../client/src/ui/r2_creek_waterworks_card.ts', import.meta.url), 'utf8');
const manifestName = 'r2-creek-waterworks-art-v1.json';
const pageName = 'r2-creek-waterworks-alpha-v1.png';
const manifest = await readFile(new URL(manifestName, root));
const page = await readFile(new URL(pageName, root));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const meta = JSON.parse(manifest.toString('utf8'));
if (meta.page.file !== pageName || meta.page.bytes !== page.length || meta.page.sha256 !== sha(page) ||
    !source.includes("const manifestHash = '" + sha(manifest) + "'") ||
    !source.includes("const pngHash = '" + sha(page) + "'")) throw Error('Waterworks page or manifest mismatch');
const module = Buffer.from(stripTypeScriptTypes(source, { mode: 'strip' }));
await mkdir(target);
for (const [name, bytes] of [['waterworks.mjs', module], [manifestName, manifest], [pageName, page]]) {
  await writeFile(join(target, name), bytes, { flag: 'wx' });
  console.log(sha(bytes), bytes.length, name);
}
console.log('Total bytes', module.length + manifest.length + page.length);
