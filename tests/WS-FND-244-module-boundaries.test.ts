/**
 * WS-FND-244 · 模块边界判据:把「目录之间谁能 import 谁」从口头约定变成会变红的判据。
 *
 * 动机(用户 2026-12-01):「这么大一个项目做成一团不太好,每个功能每个系统都拆分成模块,这样可以按模块推进完善」。
 * 实测(2026-12-01):`server/src` 22 个目录之间的依赖本来就比较干净(只有 db ↔ npc 一处互相依赖),
 * 缠在一起的是三个巨型文件(`world_sim.ts` / `room.ts` / `boot.ts`),不是目录。所以这一刀不拆文件,
 * 先把「已经干净的边界」钉住,以后每次把一个块从大文件里抽成独立模块,都在这张表上留下一条可审的改动。
 *
 * 判什么:
 *   1 扫描器本身(纯函数):注释里的 import 不算;`import type` / `export … from` / 副作用 import / 动态 import / 多行 import 都算
 *   2 三个根之间:`shared` 不依赖任何别的根;`client` 只依赖 `shared`;`server` 只依赖 `shared`
 *   3 服务端分层:只有 `sim` 与根文件能 import `net`;只有根文件能 import `sim`(net 经宿主接口驱动世界,不直接碰 sim)
 *   4 客户端分层:`stage` 只依赖 `shared`;`net` 不依赖 `ui` / `three`;`ui` 不依赖 `three`
 *   5 边表快照:服务端 / 客户端每个目录(根文件按文件名)的出边必须与本文件里的字面量逐项一致 ——
 *     新增一条边 ⇒ 红(要么删掉这条耦合,要么在同一提交里改这张表并更新 `docs/MODULES.md`);
 *     某条边已不存在 ⇒ 也红(表里不留过期的许可,否则边界会越放越松)
 *   6 环:互相依赖的目录集合必须与字面量一致(新增环 ⇒ 红)
 *
 * ⚠️ 第 5 项是「快照」:表里的边抄自 2026-12-01 的实测,不是独立的设计裁决 —— 它防的是「悄悄加耦合」,
 * 不证明每条现有的边都合理。第 3、4 项的分层规则才是设计意图,它们独立于快照。
 *
 * 运行:`tsx tests/WS-FND-244-module-boundaries.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ═══════════════════════ 扫描器(纯函数 + 读真实目录) ═══════════════════════ */

/** 先去注释再扫:说明文字里常有「import './x.ts'」这类字样,不去掉会冒出不存在的边。 */
function stripComments(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

const FROM_RE = /\b(?:import|export)\b[^;'"`]*?\bfrom\s*(['"])(\.{1,2}\/[^'"]*)\1/g;
const SIDE_RE = /\bimport\s*(['"])(\.{1,2}\/[^'"]*)\1/g;
const DYN_RE = /\bimport\s*\(\s*(['"])(\.{1,2}\/[^'"]*)\1\s*\)/g;

/** 一份源码里所有相对导入的路径(去重、按出现顺序)。 */
function relativeImports(raw: string): string[] {
  const code = stripComments(raw);
  const found: { at: number; spec: string }[] = [];
  for (const re of [FROM_RE, SIDE_RE, DYN_RE]) {
    re.lastIndex = 0;
    for (let m = re.exec(code); m !== null; m = re.exec(code)) found.push({ at: m.index, spec: m[2]! });
  }
  found.sort((a, b) => a.at - b.at);
  return [...new Set(found.map((f) => f.spec))];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

type Edges = Map<string, Set<string>>;

interface Scan {
  /** 同一个根内部的目录 → 目录(根目录下的文件按文件名当节点)。 */
  edges: Edges;
  /** 每条边第一次出现在哪个文件(给失败信息指路)。 */
  evidence: Map<string, string>;
  /** 越出本根的导入:文件(相对仓库根)→ 目标(相对仓库根)。 */
  outside: { from: string; to: string }[];
}

/** 扫一个根(`server/src` / `client/src` / `shared`)。 */
function scanRoot(rootRel: string): Scan {
  const rootAbs = join(REPO, rootRel);
  const nodeOf = (abs: string): string => {
    const parts = relative(rootAbs, abs).split(sep);
    return parts.length > 1 ? parts[0]! : parts[0]!.replace(/\.ts$/, '');
  };
  const edges: Edges = new Map();
  const evidence = new Map<string, string>();
  const outside: { from: string; to: string }[] = [];
  for (const file of walk(rootAbs).sort()) {
    const me = nodeOf(file);
    for (const spec of relativeImports(readFileSync(file, 'utf8'))) {
      const target = resolve(dirname(file), spec);
      const rel = relative(REPO, target).split(sep).join('/');
      if (relative(rootAbs, target).startsWith('..')) {
        outside.push({ from: relative(REPO, file).split(sep).join('/'), to: rel });
        continue;
      }
      const to = nodeOf(target);
      if (to === me) continue;
      if (!edges.has(me)) edges.set(me, new Set());
      edges.get(me)!.add(to);
      const key = `${me} -> ${to}`;
      if (!evidence.has(key)) evidence.set(key, relative(REPO, file).split(sep).join('/'));
    }
  }
  return { edges, evidence, outside };
}

/** 边表 → 排序后的纯对象,便于与字面量比较。 */
function plain(edges: Edges): Record<string, string[]> {
  const o: Record<string, string[]> = {};
  for (const k of [...edges.keys()].sort()) o[k] = [...edges.get(k)!].sort();
  return o;
}

/** 与期望表比:返回「多出来的边」与「表里有但已不存在的边」。 */
function diffEdges(actual: Record<string, string[]>, expected: Record<string, readonly string[]>): { added: string[]; stale: string[] } {
  const added: string[] = [];
  const stale: string[] = [];
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  for (const k of [...keys].sort()) {
    const a = new Set(actual[k] ?? []);
    const e = new Set(expected[k] ?? []);
    for (const t of [...a].sort()) if (!e.has(t)) added.push(`${k} -> ${t}`);
    for (const t of [...e].sort()) if (!a.has(t)) stale.push(`${k} -> ${t}`);
  }
  return { added, stale };
}

/** 强连通分量里节点数 ≥ 2 的(= 互相依赖的目录集合),各自排序、整体按首元素排序。 */
function cycles(edges: Record<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let n = 0;
  const nodes = new Set<string>([...Object.keys(edges), ...Object.values(edges).flat()]);
  const dfs = (v: string): void => {
    index.set(v, n);
    low.set(v, n);
    n += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of edges[v] ?? []) {
      if (!index.has(w)) {
        dfs(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      for (;;) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length >= 2) out.push(comp.sort());
    }
  };
  for (const v of [...nodes].sort()) if (!index.has(v)) dfs(v);
  return out.sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
}

/* ═══════════════════════ 期望表(字面量;抄自 2026-12-01 的实测快照) ═══════════════════════ */

/** server/src:节点 = 子目录名,或根目录文件名(去 .ts);值 = 它直接 import 的别的节点。 */
const SERVER_EDGES: Record<string, readonly string[]> = {
  bosses: ['combat', 'mobs'],
  build: ['world'],
  combat: ['mobs'],
  coop: ['combat'],
  db: ['npc', 'world'],
  gm: ['npc'],
  index: ['alchemy', 'db', 'mobs', 'net', 'npc', 'party', 'quests', 'sim'],
  mobs: ['events'],
  net: ['auth', 'bosses', 'combat', 'db', 'index', 'mobs', 'npc', 'party', 'prank', 'quests', 'systems', 'wiring', 'world'],
  npc: ['build', 'combat', 'db', 'mobs', 'world'],
  party: ['coop', 'prank'],
  physics: ['world'],
  quests: ['db', 'events', 'npc', 'world'],
  rooms: ['combat', 'systems'],
  sim: ['alchemy', 'bosses', 'build', 'combat', 'coop', 'db', 'events', 'mobs', 'net', 'npc', 'party', 'physics', 'quests', 'rooms', 'social', 'systems', 'wiring', 'world'],
  social: ['coop', 'party'],
  systems: ['alchemy'],
};
/** client/src:同上(`main` / `audio` / `wiring_ledger` 是根目录文件)。 */
const CLIENT_EDGES: Record<string, readonly string[]> = {
  formal: ['ui'],
  main: ['net', 'stage', 'three', 'ui'],
  net: ['stage'],
  three: ['audio', 'net', 'stage', 'ui', 'wiring_ledger'],
  ui: ['audio', 'net', 'stage'],
};
/**
 * 互相依赖的目录集合。两处都是「已有的债」,不是设计意图,记下来防止变多:
 *   · db ↔ npc:`db/livingworld_*` 要认 npc 的类型,`npc` 又要经 `db` 落库;
 *   · index / net / sim:`net/` 里有文件 import 根目录的 `index.ts`(`assemble`),而 `index.ts` 装配 `net` 与 `sim`,`sim` 又 import `net`。
 */
const SERVER_CYCLES: readonly (readonly string[])[] = [['db', 'npc'], ['index', 'net', 'sim']];
const CLIENT_CYCLES: readonly (readonly string[])[] = [];

/** server 的根文件(不在任何目录里):只有它们能装配 sim。 */
const SERVER_ROOT_FILES = ['index', 'invariants'];

/* ═══════════════════════ 判据 ═══════════════════════ */

test('FND244-1 扫描器:注释里的 import 不算;type / export-from / 副作用 / 动态 / 多行 import 都算;非相对路径不算', () => {
  const src = [
    "/* import './fake_block.ts' */",
    "// import { x } from './fake_line.ts';",
    "import { a } from './one.ts';",
    "import type { B } from '../two.ts';",
    "export { c } from './three.ts';",
    "export * from './four.ts';",
    "import './five.ts';",
    "const m = await import('./six.ts');",
    'import {',
    '  d,',
    '  e,',
    "} from '../seven.ts';",
    "import fs from 'node:fs';",
    "import z from 'zod';",
    "const url = 'http://example.com/x'; // import { y } from './fake_tail.ts';",
    "export const f = (s: string) => Array.from('./not_an_import');",
  ].join('\n');
  eq(
    relativeImports(src),
    ['./one.ts', '../two.ts', './three.ts', './four.ts', './five.ts', './six.ts', '../seven.ts'],
    '只剩真正的相对导入,按出现顺序',
  );
  eq(relativeImports("import { a } from './x.ts';\nimport { b } from './x.ts';"), ['./x.ts'], '同一路径只记一次');
});

test('FND244-2 边表对比与环检测(纯函数):多出来的边、过期的边、新环都能被说出名字', () => {
  const exp = { a: ['b'], b: [] as string[] };
  eq(diffEdges({ a: ['b'] }, exp), { added: [], stale: [] }, '一致 ⇒ 无差异');
  eq(diffEdges({ a: ['b', 'c'] }, exp), { added: ['a -> c'], stale: [] }, '多一条');
  eq(diffEdges({}, exp), { added: [], stale: ['a -> b'] }, '少一条(过期)');
  eq(diffEdges({ x: ['a'] }, exp), { added: ['x -> a'], stale: ['a -> b'] }, '新节点 + 过期');
  eq(cycles({ a: ['b'], b: ['c'], c: [] }), [], '链 ⇒ 无环');
  eq(cycles({ a: ['b'], b: ['a'] }), [['a', 'b']], '两点互相依赖');
  eq(cycles({ a: ['b'], b: ['c'], c: ['a'], d: ['a'] }), [['a', 'b', 'c']], '三点环,环外的 d 不算');
  eq(cycles({ a: ['b'], b: ['a'], c: ['d'], d: ['c'] }), [['a', 'b'], ['c', 'd']], '两个环');
  eq(cycles({ a: ['a'] }), [], '自环不算(同目录内部引用早已被扫描器滤掉)');
});

test('FND244-3 三个根之间:shared 不依赖别的根;client 与 server 只依赖 shared', () => {
  const root = (r: string) => scanRoot(r).outside;
  const bad = (list: { from: string; to: string }[], allowedTop: readonly string[]) =>
    list.filter((o) => !allowedTop.some((t) => o.to === t || o.to.startsWith(`${t}/`))).map((o) => `${o.from} → ${o.to}`);
  eq(bad(root('shared'), []), [], 'shared 不许 import server / client(冻结层必须自足)');
  eq(bad(root('client/src'), ['shared']), [], 'client 只许 import shared(不许碰 server)');
  eq(bad(root('server/src'), ['shared']), [], 'server 只许 import shared(不许碰 client)');
  ok(root('server/src').length > 50, '前提:server 对 shared 的导入确实被扫到了(扫描器没有瞎)');
  ok(root('client/src').length > 20, '前提:client 对 shared 的导入确实被扫到了');
});

test('FND244-4 服务端分层:只有 sim 与根文件能 import net;只有根文件能 import sim', () => {
  const s = scanRoot('server/src');
  const who = (target: string): string[] =>
    [...s.edges.entries()].filter(([, ts]) => ts.has(target)).map(([from]) => from).sort();
  const allowNet = ['sim', ...SERVER_ROOT_FILES].sort();
  const netBad = who('net').filter((f) => !allowNet.includes(f));
  eq(netBad, [], `net 只许被 sim / 根文件引用(违例:${netBad.map((f) => s.evidence.get(`${f} -> net`)).join('、')})`);
  const simBad = who('sim').filter((f) => !SERVER_ROOT_FILES.includes(f));
  eq(simBad, [], `sim 只许被根文件装配(违例:${simBad.map((f) => s.evidence.get(`${f} -> sim`)).join('、')})`);
  ok(who('sim').length >= 1, '前提:确实有人装配 sim(index.ts)');
  ok(who('net').length >= 2, '前提:net 确实被 sim 与根文件引用');
});

test('FND244-5 客户端分层:stage 只依赖 shared;net 不依赖 ui / three;ui 不依赖 three', () => {
  const c = scanRoot('client/src');
  const outs = (node: string): string[] => [...(c.edges.get(node) ?? [])].sort();
  const ev = (a: string, b: string): string => c.evidence.get(`${a} -> ${b}`) ?? '';
  eq(outs('stage'), [], `stage 不许依赖 client 里的别的目录(违例:${outs('stage').map((t) => ev('stage', t)).join('、')})`);
  const netBad = outs('net').filter((t) => t === 'ui' || t === 'three');
  eq(netBad, [], `net 不许依赖 ui / three(违例:${netBad.map((t) => ev('net', t)).join('、')})`);
  const uiBad = outs('ui').filter((t) => t === 'three');
  eq(uiBad, [], `ui 不许依赖 three(违例:${uiBad.map((t) => ev('ui', t)).join('、')})`);
  ok(outs('three').includes('stage') && outs('three').includes('ui'), '前提:three 确实依赖 stage 与 ui(扫描器没有瞎)');
});

test('FND244-6 服务端边表快照:新增一条边就红,过期的边也红', () => {
  const s = scanRoot('server/src');
  const d = diffEdges(plain(s.edges), SERVER_EDGES);
  eq(d.added.map((e) => `${e}(${s.evidence.get(e)})`), [], '没有未登记的新依赖(要加就在同一提交里改本表与 docs/MODULES.md)');
  eq(d.stale, [], '表里没有已不存在的依赖');
});

test('FND244-7 客户端边表快照:新增一条边就红,过期的边也红', () => {
  const s = scanRoot('client/src');
  const d = diffEdges(plain(s.edges), CLIENT_EDGES);
  eq(d.added.map((e) => `${e}(${s.evidence.get(e)})`), [], '没有未登记的新依赖');
  eq(d.stale, [], '表里没有已不存在的依赖');
});

test('FND244-8 环:互相依赖的目录集合与字面量一致(新增环 ⇒ 红)', () => {
  eq(cycles(plain(scanRoot('server/src').edges)), SERVER_CYCLES.map((c) => [...c]), 'server 的环');
  eq(cycles(plain(scanRoot('client/src').edges)), CLIENT_CYCLES.map((c) => [...c]), 'client 的环');
});

test('FND244-9 docs/MODULES.md 与目录一一对应:每个目录恰有一行,表里没有不存在的目录,也没有漏掉的目录', () => {
  const doc = readFileSync(join(REPO, 'docs/MODULES.md'), 'utf8');
  const listed = [...doc.matchAll(/^\| `((?:server\/src|client\/src|shared)\/[A-Za-z0-9_]+)\/` \|/gm)].map((m) => m[1]!);
  const real: string[] = [];
  for (const root of ['server/src', 'client/src', 'shared']) {
    for (const name of readdirSync(join(REPO, root)).sort()) {
      const rel = `${root}/${name}`;
      if (name === 'node_modules' || !statSync(join(REPO, rel)).isDirectory()) continue;
      /* 只含 FREEZE.md 这类非代码文件的目录(shared/contracts)不算模块 */
      if (walk(join(REPO, rel)).length > 0) real.push(rel);
    }
  }
  eq(new Set(listed).size, listed.length, '每个目录只列一行(不重复)');
  eq([...listed].sort(), real.sort(), 'MODULES.md 列出的目录 = 磁盘上含 .ts 的目录(新增目录要同一提交里补一行;删掉的目录要删行)');
  ok(real.length >= 25, `前提:确实扫到了目录(${real.length} 个)`);
});

report('WS-FND-244');
