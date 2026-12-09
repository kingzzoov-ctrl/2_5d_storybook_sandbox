/**
 * WS-FND-643 · `ui/mobile_shell.ts#panelAnimAlpha` 的文档注释必须与 `clamp01` 的**实际行为**一致(源码文本钉)。
 *
 * 为什么要钉注释:注释是契约的一部分(AGENTS.md §2)。旧注释写「越界值一律夹到 [0,1]」,
 * 读者据此会以为 `+Infinity` 得 1;而 `clamp01` 对**非有限数**(NaN / +Infinity / -Infinity)走的是
 * 归 0 分支 ⇒ alpha = 最淡值 0.35,只有**越界的有限数**才夹到端点。注释与行为分家,
 * 下一个人按注释「修」代码,就会把一个合理的降级(坏进度 ⇒ 最淡但仍可见)改成别的行为。
 * 行为本身由 642 钉死;这里钉「注释说的是真话,并且原有的『为什么』没被删」。
 *
 * 钉的是形状,不是运行读数:
 *   0 前提:读到了 `mobile_shell.ts`,并取到了紧贴在 `export function panelAnimAlpha(` 之前的那一块文档注释(头部不能写出注释的收尾记号,否则本文件会被提前截断)
 *   1 那块注释区分「非有限数」与「越界的有限数」:出现「非有限」「+Infinity」「0.35」,且不再出现旧的笼统说法「越界值一律夹到」
 *   2 原有的「为什么」仍在(只订正、不删):reduced-motion 恒 1、「NaN」负对照、`globalAlpha` 失效 ⇒ 面板消失的后果
 *   3 注释里的两句**事实主张**不许说假话(变异 S12 / S13 曾放过它们,所以补这一条):
 *     · 「+Infinity 也是 0.35,不是 1」:钉原句,并禁止出现「+Infinity 得 1」一类的反话;
 *     · 可达性:先用状态机的**真实行为**立住事实(`tick(NaN)` 产出 NaN、`tick(+Infinity)` 被夹成 1),
 *       再要求注释写明「能产出 NaN ⇒ 守卫不能删」,且不许说 NaN 不可达。事实哪天变了,这条会红,提醒同步改注释
 *
 * 运行:`node tests/WS-FND-643-mobile-shell-alpha-comment.test.ts`(Node 24 原生擦除类型)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { UiPanel, UiStateMachine } from '../client/src/ui/state_machine.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** 读不到就返回空串(让断言变红,而不是让整个套件在加载期抛)。 */
const raw = (rel: string): string => {
  try {
    return readFileSync(`${ROOT}${rel}`, 'utf8');
  } catch {
    return '';
  }
};

const SRC = raw('client/src/ui/mobile_shell.ts');
const HEAD = 'export function panelAnimAlpha(';

/** 紧贴在 `panelAnimAlpha` 之前的那一块文档注释(取最后一个 `/**` 到 `*\/`);取不到返回空串。 */
function docOfPanelAnimAlpha(src: string): string {
  const at = src.indexOf(HEAD);
  if (at < 0) return '';
  const open = src.lastIndexOf('/**', at);
  if (open < 0) return '';
  const close = src.indexOf('*/', open);
  if (close < 0 || close > at) return '';
  return src.slice(open, close + 2);
}
const DOC = docOfPanelAnimAlpha(SRC);

test('FND643-0 前提:读到了 mobile_shell.ts,并取到 panelAnimAlpha 之前的文档注释', () => {
  ok(SRC.length > 1000, `mobile_shell.ts 长度 ${SRC.length} 太短,疑似没读到`);
  ok(SRC.split(HEAD).length - 1 === 1, `${HEAD} 在源码里应恰好出现 1 次`);
  ok(DOC.length > 100, `取到的文档注释长度 ${DOC.length} 太短,疑似取错了块`);
  ok(DOC.includes('reduceMotion'), '取到的注释块应是 panelAnimAlpha 的(含 reduceMotion 说明),不是别的函数的');
});

test('FND643-1 注释区分「非有限数 ⇒ 最淡值」与「越界有限数 ⇒ 夹到端点」,不再笼统说「越界值一律夹到」', () => {
  ok(!DOC.includes('越界值一律夹到'), '旧说法「越界值一律夹到 [0,1]」对 +Infinity 不成立(clamp01 把它归 0),不许保留');
  ok(DOC.includes('非有限'), '注释应点明「非有限数」走的是另一条分支');
  ok(DOC.includes('+Infinity'), '注释应点名 +Infinity(它是最容易被读成「越界上界 ⇒ 1」的那个值)');
  ok(DOC.includes('0.35'), '注释应写明非有限数得到的读数是最淡值 0.35');
});

test('FND643-2 原有的「为什么」仍在:reduced-motion 恒 1、NaN 负对照、globalAlpha 失效 ⇒ 面板消失', () => {
  ok(/reduced-motion|reduceMotion/.test(DOC), '注释里 reduced-motion 的说明被删了');
  ok(DOC.includes('恒 1'), '注释里「reduceMotion = true ⇒ 恒 1」被删了');
  ok(DOC.includes('NaN'), '注释里 NaN 的负对照被删了');
  ok(DOC.includes('globalAlpha'), '注释里「globalAlpha = NaN 会让面板消失」的后果说明被删了');
});

/** 状态机在「非有限输入」下的真实读数(注释里的可达性主张以它为据;同步,无子进程) */
function progressAfterTick(dt: number): { state: string; progress: number } {
  const m = new UiStateMachine();
  m.open(UiPanel.INVENTORY);
  m.tick(dt);
  return { state: m.state, progress: m.openingProgress };
}

test('FND643-3 注释里的两句事实主张不说假话:+Infinity 得最淡值而不是 1;NaN 可达所以非有限数守卫不能删', () => {
  /* 事实一:+Infinity 在 clamp01 里走归 0 分支(642 钉了读数),注释必须照实写 */
  ok(/\+Infinity 也是 0\.35.{0,2}不是 1/.test(DOC), '注释应照实写明「+Infinity 也是 0.35,不是 1」');
  ok(!/Infinity\s*得\s*1/.test(DOC), '注释不许说「+Infinity 得 1」:clamp01 对非有限数一律归 0');
  /* 事实二:状态机的真实行为。这是注释里「+Infinity 不可达、NaN 可达」两句话的依据 */
  const inf = progressAfterTick(Number.POSITIVE_INFINITY);
  eq(inf.progress, 1, '前提:tick(+Infinity) 被 Math.min(1, …) 夹成 1,进度不会是 +Infinity');
  const nan = progressAfterTick(Number.NaN);
  ok(Number.isNaN(nan.progress), `前提:tick(NaN) 会让进度变成 NaN(状态机没有挡住),实得 ${nan.progress}`);
  eq(nan.state, 'OPENING', '前提:进度为 NaN 时状态仍停在 OPENING,面板会带着 NaN 进度被绘制');
  /* 注释对这两个事实的转述 */
  ok(DOC.includes('`+Infinity` 不可达'), '注释应写明 +Infinity 不可达(tick 里 Math.min(1, …) 已夹取)');
  ok(DOC.includes('能产出 NaN'), '注释应写明 dt 为 NaN 时 tick 能产出 NaN(NaN 可达)');
  ok(DOC.includes('守卫不能删'), '注释应写明「非有限数的守卫不能删」这条约束');
  ok(!/NaN[^\n,。;]*不可达/.test(DOC), '注释不许说 NaN 不可达:上面的前提读数证明它可达');
});

report('WS-FND-643');
