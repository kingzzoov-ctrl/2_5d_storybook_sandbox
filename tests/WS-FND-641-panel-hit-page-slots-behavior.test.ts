/**
 * WS-FND-641 · 页容量「同源」的**行为**对拍:改 `panel_layout.ts#INVENTORY_PAGE_SLOTS` 的值,
 * `panel_hit.ts#hitInventoryPanel` 返回的线上格号必须跟着变。
 *
 * 为什么要这条(640 钉源码形状,这里钉行为):
 *   573 的 FND573-5 以导入的 `SLOTS_PER_PAGE` 当期望。命中里写死 160 时,`SLOTS_PER_PAGE`、`INVENTORY_PAGE_SLOTS`、
 *   160 三者恒相等,所以它分不出「命中到底取没取 `INVENTORY_PAGE_SLOTS`」;只有常量被改动之后才会暴露,而那时已经是线上事故。
 *   这里在**临时副本**里把导出值换成别的数(144 / 176),再让副本里的 `hitInventoryPanel` 去算第 0、1、2 页的第一格:
 *     命中取 `INVENTORY_PAGE_SLOTS` ⇒ 格号 = 页 × 新值;
 *     命中仍写死 160               ⇒ 格号 = 页 × 160,与新值对不上 ⇒ 红。
 *
 * 做法与边界:
 *   · 常量在模块加载期求值,同一进程里没法在不污染别的套件的前提下换掉它 ⇒ 用子进程跑副本。
 *   · 副本 = `panel_hit.ts` 的相对 import 闭包(当前 14 个文件、零裸模块),拷到 `/tmp/cg4fix_641_*`,
 *     只改副本里 `panel_layout.ts` 的那一行导出;产品文件一个字节不动,每次跑完整目录即删。
 *   · 只换 `INVENTORY_PAGE_SLOTS` 这一个导出,不动列数 / 行数 ⇒ 网格形状不变(探针里同时报 `cells` 以证明),
 *     变的只有「页容量」,因此格号的任何差异只能来自命中函数取的页容量。
 *   · 套件里的 `test()` 回调全是同步的:所有子进程在顶层先跑完、收集结果,再同步断言。
 *
 * 运行:`node tests/WS-FND-641-panel-hit-page-slots-behavior.test.ts`(Node 24 原生擦除类型)
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { SLOTS_PER_PAGE } from '../client/src/ui/inventory.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ENTRY = 'client/src/ui/panel_hit.ts';
const LAYOUT = 'client/src/ui/panel_layout.ts';
const ANCHOR = 'export const INVENTORY_PAGE_SLOTS = SLOTS_PER_PAGE;';

/**
 * 探针子进程用的 Node:必须能原生擦除类型(`--experimental-strip-types`)。
 * 整轮 `verify --all` 跑在 Node 22 上(better-sqlite3 只有 22 能加载),而 Debian 的 `/usr/bin/node` 22.22.1 没编进 TS 支持
 * (`process.features.typescript === false`),子进程一起就崩,于是「对照」那条断言红(2026-12-12 第五、六轮读数)。
 * 所以:当前进程自己能擦类型就用自己;否则退到 Node 24 的固定安装位。两个都不行时仍用 `process.execPath`,
 * 让子进程的真实报错原样进断言消息 —— 这里**没有**「没找到就跳过」的分支,断言一条没动。
 */
const FALLBACK_TS_NODE = '/opt/node24/bin/node';
const SELF_STRIPS_TYPES = Boolean((process.features as unknown as { typescript?: unknown }).typescript);
const PROBE_NODE = SELF_STRIPS_TYPES || !existsSync(FALLBACK_TS_NODE) ? process.execPath : FALLBACK_TS_NODE;

/** 入口的相对 import 闭包(只跟 `./`、`../` 开头的说明符;不存在的跳过,真缺文件时子进程会自己报错) */
function closureOf(entryRel: string): string[] {
  const seen = new Set<string>();
  const stack = [resolve(ROOT, entryRel)];
  while (stack.length > 0) {
    const f = stack.pop() as string;
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*['"](\.[^'"]*)['"]/g)) {
      stack.push(resolve(dirname(f), m[1] ?? ''));
    }
  }
  return [...seen].map((f) => relative(ROOT, f)).sort();
}

/** 探针是普通 JS 写进 .ts:副本里没有类型检查,只要能被擦除运行即可 */
const PROBE = `import { INVENTORY_PAGE_SLOTS, layoutInventoryPanel } from './client/src/ui/panel_layout.ts';
import { hitInventoryPanel } from './client/src/ui/panel_hit.ts';
const L = layoutInventoryPanel(1280, 720);
const hit = (page) => hitInventoryPanel(L, L.gridX + 1, L.gridY + 1, page, [null]);
console.log(JSON.stringify({ pageSlots: INVENTORY_PAGE_SLOTS, cells: L.cols * L.rows, hits: [0, 1, 2].map(hit) }));
`;

interface Hit {
  kind: string;
  indexInPage: number;
  slot: number;
}
interface Probe {
  pageSlots: number;
  cells: number;
  hits: Hit[];
}
interface Run {
  probe?: Probe;
  err?: string;
}

/** pageSlots 为 null = 不改副本(对照);否则把副本里的导出换成该数。 */
function runCopy(files: string[], pageSlots: number | null): Run {
  const dir = mkdtempSync(join(tmpdir(), 'cg4fix_641_'));
  try {
    for (const rel of files) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      copyFileSync(join(ROOT, rel), join(dir, rel));
    }
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
    if (pageSlots !== null) {
      const p = join(dir, LAYOUT);
      const text = readFileSync(p, 'utf8');
      const n = text.split(ANCHOR).length - 1;
      if (n !== 1) return { err: `副本里锚点「${ANCHOR}」命中 ${n} 次(必须恰 1 次),没有注入` };
      writeFileSync(p, text.replace(ANCHOR, `export const INVENTORY_PAGE_SLOTS = ${pageSlots};`));
    }
    writeFileSync(join(dir, 'probe.ts'), PROBE);
    const r = spawnSync(PROBE_NODE, ['--experimental-strip-types', 'probe.ts'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    if (r.status !== 0) return { err: `子进程退出码 ${r.status}:${(r.stderr || r.stdout).slice(0, 400)}` };
    const last = r.stdout.trim().split('\n').pop() ?? '';
    return { probe: JSON.parse(last) as Probe };
  } catch (e) {
    return { err: e instanceof Error ? e.message : String(e) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FILES = closureOf(ENTRY);
const control = runCopy(FILES, null);
const VALUES = [144, 176];
const variants = VALUES.map((n) => ({ n, run: runCopy(FILES, n) }));

const need = (r: Run, what: string): Probe => {
  ok(r.probe !== undefined, `${what}:没拿到探针读数(${r.err ?? '无错误信息'})`);
  return r.probe as Probe;
};

test('FND641-0 前提:闭包含 panel_hit / panel_layout / inventory,且无副本外的路径', () => {
  for (const must of [ENTRY, LAYOUT, 'client/src/ui/inventory.ts']) ok(FILES.includes(must), `闭包里没有 ${must}:[${FILES.join(', ')}]`);
  ok(FILES.every((f) => !f.startsWith('..')), `闭包越出了仓库根:[${FILES.join(', ')}]`);
});

test('FND641-1 对照(副本不改):页容量 = SLOTS_PER_PAGE,第 0、1、2 页第一格 = 页 × 页容量(证明探针本身可信)', () => {
  const p = need(control, '对照');
  eq(p.pageSlots, SLOTS_PER_PAGE, '未改动的副本里 INVENTORY_PAGE_SLOTS 应等于 inventory.ts#SLOTS_PER_PAGE');
  eq(p.cells, SLOTS_PER_PAGE, '一页格数(cols × rows)= SLOTS_PER_PAGE');
  p.hits.forEach((h, page) => {
    eq(h.kind, 'slot', `对照 第 ${page} 页:应命中格子`);
    eq(h.indexInPage, 0, `对照 第 ${page} 页:页内序号 0`);
    eq(h.slot, page * SLOTS_PER_PAGE, `对照 第 ${page} 页:线上格号`);
  });
});

test('FND641-2 把 INVENTORY_PAGE_SLOTS 改成 144 / 176:网格不变,线上格号 = 页 × 新值(命中必须取这个导出)', () => {
  for (const { n, run } of variants) {
    const p = need(run, `改成 ${n}`);
    eq(p.pageSlots, n, `改成 ${n}:副本里导出值确实换成了 ${n}(注入生效)`);
    eq(p.cells, SLOTS_PER_PAGE, `改成 ${n}:列数 × 行数不变,变的只有页容量`);
    p.hits.forEach((h, page) => {
      eq(h.kind, 'slot', `改成 ${n} 第 ${page} 页:应命中格子`);
      eq(h.indexInPage, 0, `改成 ${n} 第 ${page} 页:页内序号仍是 0(点的是网格左上角)`);
      eq(h.slot, page * n, `改成 ${n} 第 ${page} 页:线上格号应为 ${page} × ${n};命中里写死 160 会得到 ${page * SLOTS_PER_PAGE}`);
    });
  }
});

report('WS-FND-641');
