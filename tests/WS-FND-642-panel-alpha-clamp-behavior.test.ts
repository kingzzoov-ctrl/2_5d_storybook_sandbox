/**
 * WS-FND-642 · `ui/mobile_shell.ts#panelAnimAlpha` 对「进度不是有限数」与「进度越界」两类输入的**实际取值**。
 *
 * 为什么单拎出来钉:内部的 `clamp01` 对两类输入走的是**不同的分支**:
 *   非有限数(NaN / +Infinity / -Infinity) ⇒ 一律归 0 ⇒ alpha = 最淡值 0.35
 *   越界的有限数(2、-1、1e9 …)            ⇒ 才夹到端点 ⇒ 2 得 1、-1 得 0.35
 * 所以 `+Infinity` 得到的是 0.35 而不是 1(它**不是**「越界、夹到上界」)。
 * 575 对坏进度只要求「有限且落在 [0.35, 1]」,这两个读数它分不出:把 `clamp01` 改成
 * 「非有限数按符号夹端点」(+Infinity ⇒ 1)575 仍然全绿。这里把读数钉死。
 *
 * 这条判据在改动前的基线上本来就绿(行为没改,只订正了注释),有牙只靠变异:
 *   · 去掉非有限数的守卫 ⇒ NaN 进来 alpha 变 NaN                  ⇒ 红
 *   · 非有限数改成归 1 / 按符号夹端点                              ⇒ 红
 *   · 越界有限数不再夹取                                          ⇒ 红
 *
 * 运行:`node tests/WS-FND-642-panel-alpha-clamp-behavior.test.ts`(Node 24 原生擦除类型)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { PANEL_ALPHA_MIN, panelAnimAlpha } from '../client/src/ui/mobile_shell.ts';

const alpha = (p: number): number => panelAnimAlpha(p, false);

test('FND642-0 前提:最淡值是 0.35,进度 0 / 1 的两端读数', () => {
  eq(PANEL_ALPHA_MIN, 0.35, '最淡值是设计档 0.35');
  eq(alpha(0), PANEL_ALPHA_MIN, '进度 0 ⇒ 最淡值');
  near(alpha(1), 1, 1e-12, '进度 1 ⇒ 1');
});

test('FND642-1 非有限进度(NaN / +Infinity / -Infinity)一律得最淡值 0.35,不是 NaN、也不是 1', () => {
  for (const [label, p] of [
    ['NaN', Number.NaN],
    ['+Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ] as const) {
    const a = alpha(p);
    ok(Number.isFinite(a), `进度 ${label}:alpha 必须是有限值(NaN 会让 globalAlpha 失效、整块面板消失),实得 ${a}`);
    eq(a, PANEL_ALPHA_MIN, `进度 ${label} ⇒ 最淡值 ${PANEL_ALPHA_MIN}(clamp01 把非有限数归 0),实得 ${a}`);
  }
});

test('FND642-2 越界的有限进度夹到端点:2 得 1、-1 得 0.35(与非有限数是两条不同的分支)', () => {
  near(alpha(2), 1, 1e-12, '进度 2 ⇒ 夹到上界 ⇒ 1');
  near(alpha(1e9), 1, 1e-12, '进度 1e9 ⇒ 1');
  near(alpha(Number.MAX_VALUE), 1, 1e-12, '进度 MAX_VALUE(有限)⇒ 1');
  eq(alpha(-1), PANEL_ALPHA_MIN, '进度 -1 ⇒ 夹到下界 ⇒ 0.35');
  eq(alpha(-1e9), PANEL_ALPHA_MIN, '进度 -1e9 ⇒ 0.35');
  eq(alpha(-Number.MAX_VALUE), PANEL_ALPHA_MIN, '进度 -MAX_VALUE(有限)⇒ 0.35');
  eq(alpha(-0), PANEL_ALPHA_MIN, '进度 -0 ⇒ 0.35');
});

test('FND642-3 「非有限」与「越界」不能混为一谈:+Infinity 比任何越界的上界值都淡', () => {
  ok(
    alpha(Number.POSITIVE_INFINITY) < alpha(1e9),
    `+Infinity(${alpha(Number.POSITIVE_INFINITY)})应严格小于 1e9(${alpha(1e9)}):前者走归 0 分支,后者走夹上界分支`,
  );
  ok(
    alpha(Number.POSITIVE_INFINITY) < alpha(Number.MAX_VALUE),
    '+Infinity 应严格小于 MAX_VALUE 的读数:有限与非有限在这里必须分家',
  );
});

report('WS-FND-642');
