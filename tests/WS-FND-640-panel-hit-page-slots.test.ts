/**
 * WS-FND-640 · `ui/panel_hit.ts` 的「一页几格」必须来自 `panel_layout.ts#INVENTORY_PAGE_SLOTS`(源码文本钉)。
 *
 * 为什么要钉:`hitInventoryPanel` 返回线上格号 `slot = 页 × 一页格数 + 页内序号`。
 * 这个「一页格数」曾在这里写死成 160,而同一个数在 `panel_layout.ts` 里是导出常量
 * `INVENTORY_PAGE_SLOTS`(= `inventory.ts#SLOTS_PER_PAGE`)。两处相等时看不出问题,只改其一就会出现
 * 「第 2 页点第一格拿到第 1 页的物品」:布局与绘制按新页容量,命中仍按 160。
 * 573 的 FND573-5 以导入的 `SLOTS_PER_PAGE` 当期望,常量一改它才会红 —— 那是「改了才发现」;
 * 这里钉**源码形状**:命中函数里根本不再有这个字面量,并且引用的是 `panel_layout.ts` 的导出。
 * 「改常量后两处是否仍一致」的**行为**对拍在 641。
 *
 * 钉的是形状,不是运行读数:
 *   0 前提:读到了 `panel_hit.ts`,且其中有 `hitInventoryPanel`(否则下面的「不含」会对空串恒真)
 *   1 去注释后不再有 `* 160` / `160 *`;线上格号式子乘的是 `INVENTORY_PAGE_SLOTS`,全文只用它一次
 *   2 `INVENTORY_PAGE_SLOTS` 并进**现有**那条 `./panel_layout.ts` 的值 import(恰 1 条值 import、1 条 type import,
 *     旧名字都还在),全文只有这一条 import 语句带它 ⇒ 没有新开指向别处的 import,也不会引入新的跨目录边
 *
 * 不钉的:调色盘每行 8 列(`row * 8 + col`)与页容量不是同一概念,由 573 的行为判据守着,这里不碰。
 *
 * 运行:`node tests/WS-FND-640-panel-hit-page-slots.test.ts`(Node 24 原生擦除类型)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** 读不到就返回空串(让断言变红,而不是让整个套件在加载期抛)。 */
const raw = (rel: string): string => {
  try {
    return readFileSync(`${ROOT}${rel}`, 'utf8');
  } catch {
    return '';
  }
};
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

interface Imp {
  isType: boolean;
  names: string[];
  from: string;
}
const imports = (code: string): Imp[] =>
  [...code.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*'([^']+)'/g)].map((m) => ({
    isType: m[1] !== undefined,
    names: (m[2] ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0),
    from: m[3] ?? '',
  }));

const CODE = strip(raw('client/src/ui/panel_hit.ts'));
const NAME = 'INVENTORY_PAGE_SLOTS';

test('FND640-0 前提:读到了 panel_hit.ts 且含 hitInventoryPanel(下面的「不含」不是对空串恒真)', () => {
  ok(CODE.length > 500, `去注释后的源码长度 ${CODE.length} 太短,疑似没读到`);
  ok(/export function hitInventoryPanel\(/.test(CODE), '源码里找不到 hitInventoryPanel');
  ok(/kind: 'slot'/.test(CODE), '源码里找不到格子命中结果');
});

test('FND640-1 线上格号式子乘 INVENTORY_PAGE_SLOTS,去注释后不再有页容量字面量 160', () => {
  ok(!/\*\s*160\b/.test(CODE) && !/\b160\s*\*/.test(CODE), '去注释后的源码里还有写死的 `* 160`(页容量必须取自 INVENTORY_PAGE_SLOTS)');
  ok(
    /slot:\s*Math\.max\(0,\s*Math\.trunc\(page\)\)\s*\*\s*INVENTORY_PAGE_SLOTS\s*\+\s*i\b/.test(CODE),
    '线上格号式子应为 `Math.max(0, Math.trunc(page)) * INVENTORY_PAGE_SLOTS + i`',
  );
  const all = CODE.split(NAME).length - 1;
  const inImports = imports(CODE).filter((i) => i.names.includes(NAME)).length;
  eq(all - inImports, 1, `${NAME} 在 import 之外应恰好用 1 次(格号式子),实得 ${all - inImports}`);
});

test('FND640-2 INVENTORY_PAGE_SLOTS 并进现有的 ./panel_layout.ts 值 import,没有新开 import', () => {
  const all = imports(CODE);
  const fromLayout = all.filter((i) => i.from === './panel_layout.ts');
  const valueImps = fromLayout.filter((i) => !i.isType);
  const typeImps = fromLayout.filter((i) => i.isType);
  eq(valueImps.length, 1, `指向 ./panel_layout.ts 的值 import 应恰 1 条(并进现有的,不新开),实得 ${valueImps.length}`);
  eq(typeImps.length, 1, `指向 ./panel_layout.ts 的 type import 应仍是 1 条,实得 ${typeImps.length}`);
  const names = valueImps[0]?.names ?? [];
  ok(names.includes(NAME), `那条值 import 里应有 ${NAME},实得 [${names.join(', ')}]`);
  for (const old of ['layoutEaselPanel', 'layoutPartyPanel', 'panelRectOf', 'RECIPE_MAX_ROWS']) {
    ok(names.includes(old), `原有的 ${old} 不许从那条 import 里丢掉,实得 [${names.join(', ')}]`);
  }
  const carriers = all.filter((i) => i.names.includes(NAME));
  eq(carriers.length, 1, `全文带 ${NAME} 的 import 语句应恰 1 条,实得 ${carriers.length}`);
  eq(carriers[0]?.from, './panel_layout.ts', `${NAME} 必须取自 ./panel_layout.ts,而不是 ./inventory.ts 或别处`);
  eq(carriers[0]?.isType, false, `${NAME} 是值,不能放在 import type 里`);
});

report('WS-FND-640');
