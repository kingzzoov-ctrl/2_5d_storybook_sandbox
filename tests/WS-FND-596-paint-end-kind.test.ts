/**
 * WS-FND-596 · 圈地涂色终局播报的 kind 与出队顺序(cg2 发现 → 用户 2026-12-07 第七批裁决「改成 MODE_END」)。
 *
 * 修前:`settlePaintWar` 的终局播报用 `BROADCAST_KIND.PAINT`(优先级 7,队列里最后出队);
 * 造桥 / 果冻球 / 抢皇冠三个模式的终局用 `MODE_END`(优先级 0,最先出队)。
 * 后果:同一个播报队列里,涂色的「结束 — 1. 红队 …」会排在开局、阶段、比分之后才轮到,
 * 而另外三个模式的终局总是第一条 ⇒ 四个模式的终局横幅出队口径不一致。用户裁决:涂色终局与其他模式一样先播。
 *
 * 判据:
 *   1 ★ 涂色终局那一行的 `kind` / `priority` 是 `MODE_END` / 0(窥队列,不 drain)
 *   2 ★ 出队顺序:终局 > 开局 > 比分 > 涂色过程播报。终局播报的时刻(120 秒)晚于比分 / 过程播报的时刻,
 *     所以「只按时刻排」「优先级反转」「终局退回 PAINT」都会让这一条变红
 *   3 ★ 四个模式口径一致:各自结算后,与结算回执 `broadcastText` 同文的那条播报恰好一条,且都是 `MODE_END|0`、
 *     都是出队第一条
 *
 * 不钉:`PAINT` 这个 kind 本身还在不在(`WS-11` 的优先级用例直接 push 它);终局文案整行由 `WS-FND-561` 钉。
 * 期望值全部写字面量,不引被测常量当期望(`BROADCAST_KIND` 只用来构造输入)。
 *
 * 运行:`tsx tests/WS-FND-596-paint-end-kind.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { createManualClock } from '../server/src/coop/rush_order.ts';
import {
  createBridgeRun,
  createCrownRun,
  createJellyBall,
  createPaintWar,
  startPartyMode,
  throwPaintBall,
  tickPartyMode,
} from '../server/src/party/modes.ts';
import type { PartyModeRuntime } from '../server/src/party/modes.ts';
import { BROADCAST_KIND, TEAM_KEY, drainBroadcasts, pushBroadcast } from '../server/src/party/scoring.ts';

/** 红队一颗水球 9 格:9/576 = 1.5625% 进位成 1.6%;其余三队 0 格,并列按「蓝黄绿」。 */
const PAINT_END_LINE = '【圈地涂色大作战】结束 — 1. 红队 9 格(1.6%)  2. 蓝队 0 格(0.0%)  3. 黄队 0 格(0.0%)  4. 绿队 0 格(0.0%)';

test('FND596-1 ★ 涂色终局那一行的 kind 是 MODE_END、优先级 0', () => {
  const clock = createManualClock(0);
  const run = createPaintWar(clock, 'ref5');
  startPartyMode(run.mode);
  throwPaintBall(run, TEAM_KEY.RED, 3, 3);
  clock.advance(120);
  eq(tickPartyMode(run.mode), ['PHASE:SETTLED', 'PARTY_SETTLED'], '前置:120 秒期满 ⇒ 结算');
  eq(run.mode.settlement?.broadcastText, PAINT_END_LINE, '前置:终局横幅整行');
  eq(
    run.mode.broadcaster.queue.filter((b) => b.text === PAINT_END_LINE).map((b) => `${b.kind}|${b.priority}`),
    ['MODE_END|0'],
    '★ 队列里终局那一行恰好一条,且是 MODE_END|0(修前是 PAINT|7)',
  );
  /* 播报时刻读的是注入时钟的「当前」值(结算那一刻 = 120 秒);写死成 0 会让它在同优先级里错排到别的终局前面。 */
  eq(
    run.mode.broadcaster.queue.filter((b) => b.text === PAINT_END_LINE).map((b) => b.atSec),
    [120],
    '★ 终局播报的时刻是结算那一刻的时钟值 120(不是常量 0)',
  );
});

test('FND596-2 ★ 出队顺序:涂色终局先于开局、比分、涂色过程播报', () => {
  const clock = createManualClock(0);
  const run = createPaintWar(clock, 'ref5');
  startPartyMode(run.mode);
  throwPaintBall(run, TEAM_KEY.RED, 3, 3);
  /* 比分 / 过程播报的时刻(10、20 秒)早于终局(120 秒):只按时刻排的话它们会排在终局前面。 */
  pushBroadcast(run.mode.broadcaster, BROADCAST_KIND.SCORE, '红队 领先', 10);
  pushBroadcast(run.mode.broadcaster, BROADCAST_KIND.PAINT, '涂色进度 10%', 20);
  clock.advance(120);
  tickPartyMode(run.mode);
  eq(
    drainBroadcasts(run.mode.broadcaster).map((b) => `${b.kind}|${b.text}`),
    [
      `MODE_END|${PAINT_END_LINE}`,
      'MODE_START|【圈地涂色大作战】开始!裁判 ref5 吹响金哨。',
      'SCORE|红队 领先',
      'PAINT|涂色进度 10%',
    ],
    '★ 终局 > 开局 > 比分 > 涂色过程;四条各自逐字',
  );
});

/** 开一局、推到结算,返回模式状态。四个模式的时长取自冻结层的 PARTY_MODES:造桥 15+30、果冻球 180、抢皇冠 180、涂色 120。 */
function settledMode(kind: 'bridge' | 'jelly' | 'crown' | 'paint'): PartyModeRuntime {
  const clock = createManualClock(0);
  if (kind === 'bridge') {
    const run = createBridgeRun(clock, 'ref1');
    startPartyMode(run.mode);
    clock.advance(15);
    tickPartyMode(run.mode);
    clock.advance(30);
    tickPartyMode(run.mode);
    return run.mode;
  }
  const run = kind === 'jelly' ? createJellyBall(clock, 'ref2') : kind === 'crown' ? createCrownRun(clock, 'ref3') : createPaintWar(clock, 'ref5');
  startPartyMode(run.mode);
  clock.advance(kind === 'paint' ? 120 : 180);
  tickPartyMode(run.mode);
  return run.mode;
}

test('FND596-3 ★ 四个模式的终局口径一致:都是 MODE_END|0,且都是出队第一条', () => {
  for (const kind of ['bridge', 'jelly', 'crown', 'paint'] as const) {
    const mode = settledMode(kind);
    const text = mode.settlement?.broadcastText;
    eq(mode.settlement === null, false, `前置:${kind} 已结算`);
    eq(
      mode.broadcaster.queue.filter((b) => b.text === text).map((b) => `${b.kind}|${b.priority}`),
      ['MODE_END|0'],
      `★ ${kind}:与结算回执同文的播报恰好一条,是 MODE_END|0`,
    );
    eq(drainBroadcasts(mode.broadcaster)[0]?.text, text, `★ ${kind}:终局横幅是出队第一条`);
  }
});

report('WS-FND-596');
