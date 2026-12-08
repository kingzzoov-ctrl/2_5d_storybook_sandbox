/**
 * WS-FND-561 · 派对开局 / 终局播报文案与抢皇冠名次(cg2 覆盖缺口 #2)。
 *
 * 缺口:`party/scoring.ts` 的 `modeStartLine` / `modeEndLine` / `rankByDescending`
 * 在全部套件里零提及(b4 的 86 个零提及值符号里的三个),而它们产出的字符串与名次直接到玩家手上:
 *   - `room.ts:6835-6838` 把各 `settle*` 的 `broadcastText` 作为 `partyEnd` 放进动作回执 ⇒ 终局横幅就是这行字;
 *   - `startPartyMode` 把 `modeStartLine` 推进播报队列 ⇒ 开局横幅;
 *   - 抢皇冠的个人名次由 `rankByDescending` 排出,`personalRewards` 按名次发经验与奖励 ⇒ 名次排错 = 经验发错人(存档)。
 * WS-11 / 120 / 123 断的是播报的 `kind` 与「有一条」,不断文案本身;WS-11 的 `scoreLine` / `crownLine` /
 * `paintStandingLine` 各只有一条片段断言,没有一条覆盖到「拼进终局横幅之后」的整行。
 *
 * 判据:
 *   1 两个纯函数的字面格式(全角括号、「 — 」破折号、句号),以及四个模式的真实开局播报(模式名取自冻结层)
 *   2 ★ `rankByDescending`:数值降序;并列按 id 的 UTF-16 码元序(大写先于小写);名次连续不并列;不改输入;空输入
 *   3 ★ 造桥夺旗:终局横幅整行、夺旗 / 建造结束两条过程播报的文案,以及出队顺序(终局 > 阶段 > 开局 > 夺旗)
 *   4 ★ 果冻球 0:0 超时终局:横幅整行,四队并列时按「红蓝黄绿」排名
 *   5 ★ 抢皇冠超时终局:队伍名次(按持冠秒数)与横幅里的队伍顺序(按固定的红蓝黄绿)是两套顺序;
 *     个人名次并列按 id、个人奖励按名次发(600 / 400 / 250 / 150 经验)
 *   6 ★ 抢皇冠持冠满 60 秒:终局横幅整行;拾冠 / 掉冠的过程播报文案
 *   7 ★ 圈地涂色:终局横幅整行(含占比保留一位小数),且结算里的 `broadcastText` 与队列里那条是同一行字;
 *     队列里那条的 `kind` 是 `MODE_END`,出队时排在开局播报之前(用户 2026-12-07 第七批裁决,见下)
 *
 * 期望值全部写字面量(来自对真实导出的探测),不引被测常量当期望:引了就是同义反复。
 *
 * 涂色终局播报的 `kind` 的来龙去脉:修前 `settlePaintWar` 用 `PAINT`(优先级 7,最后出队),另外三个模式的终局用
 * `MODE_END`(优先级 0,最先出队)。cg2 写本套件时文档没说这是有意还是疏忽,所以当时只钉文案、不替它定性,
 * 记入 cg2 findings 待裁决;用户 2026-12-07 第七批裁决「改成 MODE_END」,现已改并在用例 7 钉死 `kind`;
 * 出队顺序(先于比分、开局)与 `PAINT` 不再被终局占用,另由 `WS-FND-596` 钉。
 *
 * 运行:`tsx tests/WS-FND-561-party-broadcast-lines-and-ranks.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createManualClock } from '../server/src/coop/rush_order.ts';
import {
  bridgeCapture,
  bridgePlace,
  createBridgeRun,
  createCrownRun,
  createJellyBall,
  createPaintWar,
  crownAssignTeam,
  crownDrop,
  crownPickup,
  startPartyMode,
  throwPaintBall,
  tickCrown,
  tickPartyMode,
} from '../server/src/party/modes.ts';
import { TEAM_KEY, drainBroadcasts, modeEndLine, modeStartLine, rankByDescending } from '../server/src/party/scoring.ts';
import type { PartySettlement } from '../server/src/party/modes.ts';

/** 取非空的结算;空 ⇒ 抛错(让用例红在这一行,而不是后面一串 undefined)。 */
function must(st: PartySettlement | null, what: string): PartySettlement {
  if (st === null) throw new Error(`${what}:结算为空`);
  return st;
}

/** 把名次行压成字符串,便于整体比较。 */
function standingText(st: PartySettlement): string[] {
  return st.standing.map((r) => `${r.rank}:${r.label}:${r.value}`);
}

test('FND561-1 两个纯函数的字面格式 + 四个模式的真实开局播报', () => {
  eq(modeStartLine('X', 'r'), '【X】开始!裁判 r 吹响金哨。', '开局行:全角方括号 + 「开始!裁判 … 吹响金哨。」');
  eq(modeEndLine('X', 'y'), '【X】结束 — y', '终局行:「结束 — 」(破折号两侧各一个空格)');

  /* 时钟从 12.5 起而不是 0:播报时刻读的是注入时钟的「当前」值,从 0 起的时钟分不出它和常量 0。 */
  const clock = createManualClock(12.5);
  const runs = [
    { run: createBridgeRun(clock, 'ref1'), line: '【边建边坑·造桥夺旗赛】开始!裁判 ref1 吹响金哨。' },
    { run: createJellyBall(clock, 'ref2'), line: '【4v4 果冻球大乱斗】开始!裁判 ref2 吹响金哨。' },
    { run: createCrownRun(clock, 'ref3'), line: '【金皇冠全镇大逃杀】开始!裁判 ref3 吹响金哨。' },
    { run: createPaintWar(clock, 'ref5'), line: '【圈地涂色大作战】开始!裁判 ref5 吹响金哨。' },
  ];
  for (const { run, line } of runs) {
    const b = startPartyMode(run.mode);
    eq(b.text, line, `★ ${run.mode.key} 的开局播报整行`);
    eq(b.kind, 'MODE_START', `${run.mode.key} 的开局播报种类`);
    eq(b.atSec, 12.5, `${run.mode.key} 的开局播报时刻 = 注入时钟的当前时刻(12.5,不是常量 0)`);
  }
});

test('FND561-2 ★ rankByDescending:降序 / 并列按 id 码元序 / 名次连续 / 不改输入', () => {
  const rows = [
    { id: 'b', value: 3 },
    { id: 'a', value: 3 },
    { id: 'c', value: 5 },
    { id: 'd', value: 3 },
  ];
  const before = JSON.stringify(rows);
  eq(
    rankByDescending(rows).map((r) => `${r.rank}:${r.id}:${r.value}`),
    ['1:c:5', '2:a:3', '3:b:3', '4:d:3'],
    '★ 5 分第一;三个 3 分并列按 id 升序 a < b < d,且名次连续(2、3、4)而不是并列的 2、2、2',
  );
  eq(JSON.stringify(rows), before, '★ 输入数组没有被原地排序(调用方的顺序还要用)');

  /* 码元序:'B'(66) < 'a'(97) < 'b'(98)。用 localeCompare 会把 a 排到 B 前面,且随 locale 漂。 */
  eq(
    rankByDescending([{ id: 'b', value: 1 }, { id: 'B', value: 1 }, { id: 'a', value: 1 }]).map((r) => r.id),
    ['B', 'a', 'b'],
    '★ 并列按 UTF-16 码元序:大写先于小写',
  );
  eq(
    rankByDescending([{ id: 'x', value: 0 }, { id: 'y', value: -1 }, { id: 'z', value: 2 }]).map((r) => r.id),
    ['z', 'x', 'y'],
    '0 排在负数前、正数后',
  );
  eq(rankByDescending([]), [], '空输入 ⇒ 空输出');
});

test('FND561-3 ★ 造桥夺旗:终局横幅整行、过程播报文案、出队顺序', () => {
  const clock = createManualClock(0);
  const run = createBridgeRun(clock, 'ref1');
  startPartyMode(run.mode);
  for (let i = 0; i < 12; i += 1) bridgePlace(run, TEAM_KEY.RED);
  for (let i = 0; i < 5; i += 1) bridgePlace(run, TEAM_KEY.BLUE);
  clock.advance(15);
  eq(tickPartyMode(run.mode), ['PHASE:RACE'], '15 秒建造期满 ⇒ 进入冲刺');
  ok(bridgeCapture(run, TEAM_KEY.RED), '红队 12 块桥板 ⇒ 夺旗成功');
  clock.advance(30);
  eq(tickPartyMode(run.mode), ['PHASE:SETTLED', 'PARTY_SETTLED'], '再 30 秒 ⇒ 结算');

  const st = must(run.mode.settlement, '造桥夺旗');
  eq(standingText(st), ['1:红队:100', '2:蓝队:10', '3:黄队:0', '4:绿队:0'],
    '前置:红队夺旗 100 分;蓝队没夺旗、5 块桥板折 10 分安慰分');
  eq(st.broadcastText, '【边建边坑·造桥夺旗赛】结束 — 红队 以 100 分获胜', '★ 终局横幅整行(玩家屏幕上的大字)');

  eq(
    drainBroadcasts(run.mode.broadcaster).map((b) => `${b.kind}|${b.text}`),
    [
      'MODE_END|【边建边坑·造桥夺旗赛】结束 — 红队 以 100 分获胜',
      'PHASE|建造阶段结束,冲向对岸夺旗!',
      'MODE_START|【边建边坑·造桥夺旗赛】开始!裁判 ref1 吹响金哨。',
      'SCORE|红队 夺旗成功!',
    ],
    '★ 出队顺序按优先级:终局 > 阶段提示 > 开局 > 夺旗比分;四行文案各自逐字',
  );
});

test('FND561-4 ★ 果冻球 0:0 超时终局:横幅整行,四队并列按「红蓝黄绿」', () => {
  const clock = createManualClock(0);
  const run = createJellyBall(clock, 'ref2');
  startPartyMode(run.mode);
  clock.advance(180);
  eq(tickPartyMode(run.mode), ['PHASE:SETTLED', 'PARTY_SETTLED'], '180 秒期满 ⇒ 结算');

  const st = must(run.mode.settlement, '果冻球');
  eq(standingText(st), ['1:红队:0', '2:蓝队:0', '3:黄队:0', '4:绿队:0'], '★ 0:0 全并列 ⇒ 按固定的队伍顺序排名');
  eq(st.broadcastText, '【4v4 果冻球大乱斗】结束 — 最终比分 红队 0  ·  蓝队 0  ·  黄队 0  ·  绿队 0',
    '★ 终局横幅整行(队伍之间是「两空格 · 两空格」)');
  eq(
    JSON.stringify(st.rewards.map((r) => [r.rank, r.exp, r.rewards])),
    JSON.stringify([[1, 600, { 130: 3 }], [2, 400, { 130: 2 }], [3, 250, { 130: 1 }], [4, 150, {}]]),
    '★ 团队奖励按名次:经验 600 / 400 / 250 / 150,梦境露水 3 / 2 / 1 / 0',
  );
});

/** 抢皇冠:四人轮流持冠(红 p_b 20 秒、红 p_a 20 秒、蓝 p_c 20 秒、绿 p_z 5 秒),每次掉冠后等满 5 秒冷却,再空等 180 秒超时。 */
function crownTimeoutRun() {
  const clock = createManualClock(0);
  const run = createCrownRun(clock, 'ref3');
  startPartyMode(run.mode);
  crownAssignTeam(run, 'p_b', TEAM_KEY.RED);
  crownAssignTeam(run, 'p_a', TEAM_KEY.RED);
  crownAssignTeam(run, 'p_c', TEAM_KEY.BLUE);
  crownAssignTeam(run, 'p_z', TEAM_KEY.GREEN);
  const hold = (id: string, sec: number): void => {
    ok(crownPickup(run, id), `${id} 拾冠成功(上一次掉冠的 5 秒冷却已过)`);
    tickCrown(run, sec);
    clock.advance(sec);
    ok(crownDrop(run), `${id} 掉冠`);
    tickCrown(run, 5);
    clock.advance(5);
  };
  hold('p_b', 20);
  hold('p_a', 20);
  hold('p_c', 20);
  hold('p_z', 5);
  clock.advance(180);
  const ev = tickPartyMode(run.mode);
  return { run, ev };
}

test('FND561-5 ★ 抢皇冠超时终局:队伍名次 ≠ 横幅里的队伍顺序;个人名次并列按 id、奖励按名次发', () => {
  const { run, ev } = crownTimeoutRun();
  eq(ev, ['PHASE:SETTLED', 'PARTY_SETTLED'], '超时 ⇒ 结算');
  const st = must(run.mode.settlement, '抢皇冠');

  eq(standingText(st), ['1:红队:40', '2:蓝队:20', '3:绿队:5', '4:黄队:0'],
    '★ 队伍名次按持冠秒数:绿队 5 秒排在 0 秒的黄队前面');
  eq(st.broadcastText, '【金皇冠全镇大逃杀】结束 — 红队 40.0s  蓝队 20.0s  黄队 0.0s  绿队 5.0s',
    '★ 横幅里的队伍顺序是固定的红蓝黄绿(不随名次变),秒数保留一位小数');

  eq(st.personal.map((p) => `${p.rank}:${p.playerId}:${p.elapsedMs}`),
    ['1:p_a:20000', '2:p_b:20000', '3:p_c:20000', '4:p_z:5000'],
    '★ 个人名次:p_a / p_b / p_c 各持冠 20 秒并列,按 id 码元序排 a < b < c;p_z 5 秒垫底');
  eq(
    JSON.stringify(st.personalRewards.map((r) => [r.rank, r.playerId, r.exp, r.rewards])),
    JSON.stringify([[1, 'p_a', 600, { 130: 3 }], [2, 'p_b', 400, { 130: 2 }], [3, 'p_c', 250, { 130: 1 }], [4, 'p_z', 150, {}]]),
    '★ 个人奖励按名次发到具体的人(并列里 id 小的拿高档):经验 600 / 400 / 250 / 150',
  );
});

test('FND561-6 ★ 抢皇冠:持冠满 60 秒的终局横幅;拾冠 / 掉冠过程播报文案', () => {
  const clock = createManualClock(0);
  const win = createCrownRun(clock, 'ref4');
  startPartyMode(win.mode);
  crownAssignTeam(win, 'w1', TEAM_KEY.YELLOW);
  ok(crownPickup(win, 'w1'), '前置:w1 拾冠');
  for (let i = 0; i < 60; i += 1) {
    tickCrown(win, 1);
    clock.advance(1);
  }
  eq(win.winner, 'YELLOW', '前置:黄队持冠满 60 秒获胜');
  eq(
    drainBroadcasts(win.mode.broadcaster).map((b) => `${b.kind}|${b.text}`),
    [
      'MODE_END|【金皇冠全镇大逃杀】结束 — 黄队 持冠满 60 秒获胜!',
      'CROWN|w1(黄队)举起了金皇冠!',
      'MODE_START|【金皇冠全镇大逃杀】开始!裁判 ref4 吹响金哨。',
    ],
    '★ 终局横幅整行 + 拾冠播报「X(队)举起了金皇冠!」',
  );

  /* 掉冠播报:走超时场景里的四次掉冠,按时间顺序(同优先级先到先出)。 */
  const { run } = crownTimeoutRun();
  eq(
    drainBroadcasts(run.mode.broadcaster).filter((b) => b.kind === 'CROWN').map((b) => b.text),
    [
      'p_b(红队)举起了金皇冠!', 'p_b 被撞飞,皇冠落地!',
      'p_a(红队)举起了金皇冠!', 'p_a 被撞飞,皇冠落地!',
      'p_c(蓝队)举起了金皇冠!', 'p_c 被撞飞,皇冠落地!',
      'p_z(绿队)举起了金皇冠!', 'p_z 被撞飞,皇冠落地!',
    ],
    '★ 四轮持冠的过程播报:拾冠带队名、掉冠只带人名',
  );
});

test('FND561-7 ★ 圈地涂色:终局横幅整行(占比保留一位小数),结算与队列里是同一行字', () => {
  const clock = createManualClock(0);
  const run = createPaintWar(clock, 'ref5');
  startPartyMode(run.mode);
  for (let i = 0; i < 4; i += 1) throwPaintBall(run, TEAM_KEY.RED, 3 + i * 3, 3);
  throwPaintBall(run, TEAM_KEY.BLUE, 20, 20);
  clock.advance(120);
  eq(tickPartyMode(run.mode), ['PHASE:SETTLED', 'PARTY_SETTLED'], '120 秒期满 ⇒ 结算');

  const st = must(run.mode.settlement, '涂色');
  eq(standingText(st), ['1:红队:36', '2:蓝队:9', '3:黄队:0', '4:绿队:0'], '前置:红队 4 颗水球 36 格、蓝队 1 颗 9 格');
  const line = '【圈地涂色大作战】结束 — 1. 红队 36 格(6.3%)  2. 蓝队 9 格(1.6%)  3. 黄队 0 格(0.0%)  4. 绿队 0 格(0.0%)';
  eq(st.broadcastText, line, '★ 终局横幅整行:36/576 = 6.25% 进位成 6.3%,9/576 = 1.5625% 进位成 1.6%');
  /* 先窥队列再 drain:下面那条 `some(...)` 会把队列清空。用户 2026-12-07 第七批裁决:涂色终局与另三个模式一样是 MODE_END。 */
  eq(
    run.mode.broadcaster.queue.filter((b) => b.text === line).map((b) => `${b.kind}|${b.priority}`),
    ['MODE_END|0'],
    '★ 终局那一行的 kind 是 MODE_END、优先级 0(与造桥 / 果冻球 / 抢皇冠的终局同口径,不再是 PAINT|7)',
  );
  ok(
    drainBroadcasts(run.mode.broadcaster).some((b) => b.text === line),
    '★ 队列里确有同一行字(横幅与结算回执不会各说各的)',
  );
});

report('WS-FND-561');
