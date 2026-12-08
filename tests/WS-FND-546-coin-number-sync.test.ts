/**
 * WS-FND-546 · CR-33 数字同步对账:内容多了一件 755 之后,没有套件按名字钉住的那几处文字与基线要跟着变
 *
 * 为什么单拎出来测:加 755 让物品总数 329 → 330、追加区起点 755 → 756、可用号 3766 → 3765。
 * 已有套件钉住了代码里的字面量(WS-06 / 09 / 11 / FND-01 / 04 / 06 / 79 / 84 / 88),
 * 但下面这几处只有人读的文字或脚本演练参数,没有任何套件按名字提到它们,漏改了玩家与维护者都会读到过期数字:
 *   1 `README.md` 的「内容基线锁」一行:指纹要等于当前实测指纹,可用号 3765;
 *   2 `shared/contracts/FREEZE.md` 的物品表小节:330 项、号段 746-755、「320 原有 + 10 扩编」;
 *   3 `scripts/extension-drill.ts` 的演练参数:规模列表、追加区起点断言、两处演练 ids;
 *   4 两份基线 JSON:`scripts/items-baseline.json`(件数、3.11 分表)与
 *     `server/src/content/content.baseline.json`(件数、755 的槽位与名字、指纹分区)。
 *
 * 期望值全部手写字面量;指纹这一项只能对「当前实测」(内容还会随平衡调整变),所以读 `contentFingerprints()`。
 *
 * 运行:`tsx tests/WS-FND-546-coin-number-sync.test.ts`(Node 22 不能直接跑 .ts)
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { contentFingerprintLine, contentFingerprints, freeIdCount } from '../server/src/content/registry.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf8');

test('FND546-1 ★ README「内容基线锁」一行:指纹 = 当前实测指纹,可用号 3765(与 freeIdCount 同值)', () => {
  /* 怎么变红:指纹没刷新 ⇒ 对不上当前实测;可用号仍写 3766 ⇒ 第二条。 */
  const line = read('README.md').split('\n').find((l) => l.startsWith('内容基线锁'));
  ok(line !== undefined, 'README 里有「内容基线锁」行');
  ok(String(line).includes(`指纹 ${contentFingerprintLine()}`), `指纹要写当前实测 ${contentFingerprintLine()}(实际:${String(line)})`);
  ok(String(line).includes('可用号 3765'), `可用号写 3765(实际:${String(line)})`);
  eq(freeIdCount(), 3765, '前提:实测可用号 3765(330 件 + 追加区从 756 起)');
});

test('FND546-2 ★ FREEZE.md 物品表小节:330 项、TOTAL_ITEM_COUNT=330、号段 746-755、320 原有 + 10 扩编,不再出现 329', () => {
  const md = read('shared', 'contracts', 'FREEZE.md');
  for (const needle of ['330 项配表', '(330 条)', 'TOTAL_ITEM_COUNT=330', '746-755', '合计 **330 项 / 11 张分表**', '320 原有 + 10 扩编']) {
    ok(md.includes(needle), `FREEZE.md 必须含「${needle}」`);
  }
  ok(!md.includes('329'), 'FREEZE.md 不得再出现 329');
  ok(!md.includes('746-754'), 'FREEZE.md 不得再出现 746-754');
});

test('FND546-3 ★ extension-drill.ts 演练参数:规模 [330, 331, 400, 4095]、追加区起点 756、演练 ids [756, 757] 与 [756]', () => {
  const src = read('scripts', 'extension-drill.ts');
  ok(src.includes('DRILL_SCALES: readonly number[] = [330, 331, 400, 4095]'), '规模列表');
  ok(src.includes('APPEND_BASE !== 756'), '追加区起点断言 756');
  ok(src.includes('追加区起点应为 756'), '追加区起点断言的消息');
  ok(src.includes('ids: [756, 757]'), '演练:追加预留区物品');
  ok(src.includes("ids: [756], needsMigration: true, migrationNote: ''"), '演练:缺迁移提示');
  ok(!src.includes('APPEND_BASE !== 755'), '不再断言 755');
  ok(!src.includes('ids: [755'), '演练 ids 不再从 755 起(755 已是金币)');
});

test('FND546-4 ★ items-baseline.json:330 件、分表合计 330、3.11 分表 10 项', () => {
  const b = JSON.parse(read('scripts', 'items-baseline.json')) as {
    itemCount: number; tableCount: number; tableSum: number;
    tables: Record<string, { count: number; ids: number }>;
  };
  eq([b.itemCount, b.tableCount, b.tableSum], [330, 11, 330], '件数 / 分表数 / 合计');
  eq(b.tables['3.11'], { count: 10, ids: 10 }, '3.11 分表 10 项');
  eq(b.tables['3.10'], { count: 45, ids: 45 }, '3.10 不动');
});

test('FND546-5 ★ content.baseline.json:items 330、755 槽位 329、名字「金币」,指纹分区 = 当前实测', () => {
  const b = JSON.parse(read('server', 'src', 'content', 'content.baseline.json')) as {
    fingerprints: { version: number; items: string; mobs: string; overall: string };
    counts: { items: number; mobs: number };
    slots: Record<string, number>;
    names: Record<string, string>;
  };
  eq(b.counts.items, 330, 'counts.items');
  eq(b.counts.mobs, 24, 'counts.mobs 不变');
  eq(b.slots['755'], 329, '755 的槽位(第 330 件,从 0 起数 = 329)');
  eq(b.slots['754'], 328, '754 的槽位不动');
  eq(b.names['755'], '金币', '755 的名字');
  const f = contentFingerprints();
  eq([b.fingerprints.items, b.fingerprints.mobs, b.fingerprints.overall], [f.items, f.mobs, f.overall], '指纹三项 = 当前实测(基线已刷新)');
});

report('WS-FND-546');
