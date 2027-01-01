/**
 * WS-FND-522 · 任务面板三个文件「真的接进了生产路径」,且登记表对得上实测(L? / pnl 车道)。
 *
 * 守的是 `scripts/orphan-audit.ts` 的**真输出**(不读源码文本、不另造扫描器):
 *  1 审计跑得起来、退出码 0、有机读行(跑不起来就什么都证明不了)
 *  2 `ui/npc_panel.ts`、`ui/npc_quest_targets.ts`、`ui/npc_panel_shell.ts` 都不再出现在「生产零引用」名单里
 *    (修前前两个是孤儿:有判据钉着、生产没有任何一处引用 ⇒ 玩家永远看不到任务面板)
 *  3 没有任何**未登记**的孤儿或死文件(新增的生产零引用文件必须有人写明理由,不许悄悄多出来)
 *  4 互校:实测 orphan + 死文件 == 登记条数,登记里没有实测不支持的条目,没有过期条目
 *  5 `server/src/gm/gm_server.ts`:既有 play CLI 真引用 ⇒ 保留文件,由审计给出真实消费边而不是标死文件
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-522-npc-panel-reachable.test.ts
 * (子进程沿用本进程的 execArgv:本机 node 无内建 TypeScript 支持时靠 tsx 的加载钩子,Node 24 下它是空数组。)
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

interface AuditJson {
  measured: number;
  dead: number;
  deadFiles: string[];
  cliOnlyRefs: { file: string; consumers: string[] }[];
  registered: number;
  unlisted: number;
  unlistedDead: number;
  registeredNotMeasured: string[];
  stale: number;
}
interface AuditRun { status: number; out: string; json: AuditJson | null }

let cached: AuditRun | null = null;
/** 跑一次真审计(三百多个文件的扫描,整个套件只跑一遍)。 */
function audit(): AuditRun {
  if (cached !== null) return cached;
  const r = spawnSync(process.execPath, [...process.execArgv, 'scripts/orphan-audit.ts'], {
    cwd: ROOT, encoding: 'utf8', timeout: 180_000,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const m = /__ORPHAN_AUDIT_JSON__(\{[^\n]*\})/.exec(out);
  let json: AuditJson | null = null;
  if (m !== null) {
    try { json = JSON.parse(m[1]!) as AuditJson; } catch { json = null; }
  }
  cached = { status: r.status ?? -1, out, json };
  return cached;
}

function J(): AuditJson {
  const j = audit().json;
  if (j === null) throw new Error(`审计没有打印机读行(退出码 ${audit().status}):${audit().out.slice(0, 400)}`);
  return j;
}

test('FND522-1 审计跑得起来:退出码 0、有机读行', () => {
  const a = audit();
  ok(a.json !== null, `没有机读行 __ORPHAN_AUDIT_JSON__(退出码 ${a.status}):${a.out.slice(0, 400)}`);
  eq(a.status, 0, `orphan-audit 必须退出 0:${a.out.slice(-400)}`);
});

test('FND522-2 任务面板三个文件不再是「生产零引用」', () => {
  const out = audit().out;
  const hit = out.split('\n').filter((l) => /client\/src\/ui\/(npc_panel|npc_quest_targets|npc_panel_shell)\.ts/.test(l));
  eq(hit, [], `这几个文件还在审计的孤儿 / 死文件名单里(没接进 main.ts 的 import 链):\n${hit.join('\n')}`);
});

test('FND522-3 没有未登记的孤儿或死文件', () => {
  const j = J();
  eq(j.unlisted, 0, `未登记的生产零引用模块 ${j.unlisted} 个(接线,或写明理由登记)`);
  eq(j.unlistedDead, 0, `未登记的死文件 ${j.unlistedDead} 个(接线,或登记并写明删留条件)`);
});

test('FND522-4 登记与实测互校一致:实测 orphan + 死文件 == 登记,无失真', () => {
  const j = J();
  eq(j.measured + j.dead, j.registered, `互校:实测 ${j.measured} + 死文件 ${j.dead} 应等于登记 ${j.registered}`);
  eq(j.registeredNotMeasured, [], '登记里不许有实测不支持的条目');
  eq(j.stale, 0, '登记表不许有过期条目');
  ok(/互校:实测 \d+ \+ 死文件 \d+ = \d+ \/ 登记 \d+ ✓/.test(audit().out), '审计自己的互校行必须带 ✓');
});

test('FND522-5 gm_server.ts 保留不删:真实 play CLI 消费,不算死文件', () => {
  const j = J();
  ok(existsSync(join(ROOT, 'server', 'src', 'gm', 'gm_server.ts')), '用户没批准删除 ⇒ 文件必须还在(scripts/play.ts 还在 import 它,删了试玩脚本直接崩)');
  ok(!j.deadFiles.includes('server/src/gm/gm_server.ts'), '真实 CLI 消费的模块不能仍在死文件名单');
  ok(Array.isArray(j.cliOnlyRefs), '审计必须给出实际 CLI 消费边,不能只把死文件隐藏');
  ok(j.cliOnlyRefs.some((r) => r.file === 'server/src/gm/gm_server.ts' && r.consumers.includes('scripts/play.ts')),
    '必须有代码扫描所得 scripts/play.ts → gm_server.ts 的消费边');
});

report('WS-FND-522');
