/**
 * WS-FND-560 · 急单结算的奖励表 / 计时加成,与订单板的数值公式(cg2 覆盖缺口 #1)。
 *
 * 缺口:`coop/rush_order.ts` 里 `REWARD_TABLE`(评级 ⇒ 掉落物)、`settleRushOrder` 的 1.15 计时加成、
 * `generateOrderBoard` 的 `weight` / `points` / `need` 公式,全套件只有「范围」断言:
 *   - WS-11 A2 只断 `need ∈ [1,4]`、`points > 0`;K 组钉的是订单位数与交付计分不变量,不钉单个订单的分值;
 *   - `gradeOf` 的四档阈值有边界断言,但「某一档拿到什么」没有任何一条字面断言;
 *   - WS-FND-120-11 只断「回执等级是 S/A/B/C 之一」。
 * 这些是玩家看得见 / 带得走的东西:
 *   - `world_sim.ts` 收工时把 `receipt.rewards` 逐项 `dropItem` 到工位格地面 ⇒ 掉落的物品号与件数就是**存档里多出来的东西**;
 *   - `room.ts` 把 `receipt.score` 作为 `rushScore` 放进动作回执 ⇒ 前 90 秒收工的 1.15 倍加成会显示在屏幕上;
 *   - 生产里订单板固定 `RUSH_ENTRY_ROOM_LEVEL = 1`、`stock = {}`(`RUSH_STOCK_WIRING` 台账自述)⇒ 订单面板上的每一单分值 = 物品原价。
 *
 * 判据:
 *   1 固定种子的订单板读数(物品号 / 需求量 / 满分分值 / 合计)——后面所有按比例交付的用例都建在这块板上
 *   2 ★ 四档评级各自拿到的奖励(S / A / B / C),且与收工用时无关
 *   3 ★ 计时加成:前 90 秒收工 ×1.15,第 90 秒整起不再加成;分值 = round(合计 × 完成度 × 加成)
 *   4 回执里的 `rewards` 是副本:调用方改它不能污染奖励表(否则第二局奖励会被改写)
 *   5 ★ 会话层(`settleSession`,生产实际走的路径)同口径:S 档 / 62 分 / 90 秒边界
 *   6 ★ 生产形状的订单板(房间等级 1、空库存):两单、每单 1 件、分值 = 物品原价、权重 = 价 × 2
 *   7 (潜伏口径)库存压力:持有越多权重越低,夹在 [0,10] 之间;负库存与超大库存不越界
 *   8 (潜伏口径)等级轴:等级系数 1 + 0.08(Lv−1)、需求量上界随等级阶梯上升并被 4 封顶、等级归一
 *
 * 为什么 7、8 也钉:生产今天只会跑到等级 1 / 空库存(`rush_actions.ts` 写明「真实等级由房间持有」),
 * 这两条是**潜伏口径**——等级与库存一接上,订单面板的数就由它们决定;公式出处是 `docs/WS-11-coop-prank-party.md`
 * 订单生成一节(`need = clamp(1 + floor(rng × (floor(min(lv,12)/3)+1)), 1, 4)`)。
 *
 * 期望值全部写字面量(来自对真实导出的探测),不引被测常量当期望:引了就是同义反复。
 *
 * 运行:`tsx tests/WS-FND-560-rush-settle-and-board.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import {
  createManualClock,
  createRushOrderSession,
  deliverItem,
  generateOrderBoard,
  settleRushOrder,
  settleSession,
  startRushOrder,
  submitDelivery,
} from '../server/src/coop/rush_order.ts';
import type { RushOrderBoard } from '../server/src/coop/rush_order.ts';

const SEED = 7;

/** 房间等级 12、空库存、固定种子:四单,需求量合计 10(1+4+3+2),满分合计 783。 */
function board12(): RushOrderBoard {
  return generateOrderBoard(mulberry32(SEED), 12, {}, SEED);
}

/** 按「第几单交几件」交付后结算;用单号而不是物品号,物品号在用例 1 里钉死。 */
function settleWith(parts: ReadonlyArray<readonly [number, number]>, elapsedSec: number) {
  const b = board12();
  for (const [idx, qty] of parts) deliverItem(b, b.slots[idx]!.itemId, qty);
  return settleRushOrder(b, elapsedSec);
}

/* 完成度:10/10、8/10、5/10、3/10、0/10 ⇒ S / A / B / C / C。 */
const FULL: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 4], [2, 3], [3, 2]];
const EIGHT: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 4], [2, 3]];
const FIVE: ReadonlyArray<readonly [number, number]> = [[1, 4], [2, 1]];
const THREE: ReadonlyArray<readonly [number, number]> = [[1, 3]];
const NONE: ReadonlyArray<readonly [number, number]> = [];

test('FND560-1 固定种子的订单板读数:物品号 / 需求量 / 满分分值 / 合计', () => {
  const b = board12();
  eq(
    b.slots.map((s) => [s.itemId, s.need, s.points]),
    [[101, 1, 19], [162, 4, 331], [154, 3, 305], [153, 2, 128]],
    '房间等级 12 的四单:暖松原木×1=19、高弹果冻胶×4=331、全透琉璃板×3=305、窑烧红砖块×2=128',
  );
  eq(b.totalPoints, 783, '满分合计 = 四单分值之和');
  eq(b.slots.reduce((a, s) => a + s.need, 0), 10, '需求量合计 10(后面的完成度 0.8 / 0.5 / 0.3 都按它算)');
});

test('FND560-2 ★ 四档评级各自拿到的奖励(与收工用时无关)', () => {
  const table: Array<[string, ReadonlyArray<readonly [number, number]>, string, Record<number, number>]> = [
    ['全交 10/10', FULL, 'S', { 130: 3, 601: 2 }],
    ['交 8/10', EIGHT, 'A', { 130: 2, 601: 1 }],
    ['交 5/10', FIVE, 'B', { 130: 1 }],
    ['交 3/10', THREE, 'C', {}],
    ['一件不交', NONE, 'C', {}],
  ];
  for (const [name, parts, grade, rewards] of table) {
    for (const elapsed of [0, 89.999, 90, 179]) {
      const st = settleWith(parts, elapsed);
      eq(st.grade, grade, `${name} @${elapsed}s ⇒ 评级 ${grade}`);
      eq(st.rewards, rewards, `★ ${name} @${elapsed}s ⇒ 奖励 ${JSON.stringify(rewards)}(奖励只看评级,不看用时)`);
    }
  }
  /* 奖励物品号必须是冻结层里真有的物品:掉落一个不存在的号,地上会出现一件没有名字的东西。 */
  for (const id of [130, 601]) ok(ITEM_BY_ID.has(id), `奖励物品 ${id} 在冻结层物品表里`);
});

test('FND560-3 ★ 计时加成:前 90 秒收工 ×1.15,第 90 秒整起不加成', () => {
  /* 分值 = round(合计 783 × 完成度 × 加成)。每行 [用时 0, 89.999, 90, 179] 的分值。 */
  const table: Array<[string, ReadonlyArray<readonly [number, number]>, number[]]> = [
    ['全交', FULL, [900, 900, 783, 783]],
    ['交 8/10', EIGHT, [720, 720, 626, 626]],
    ['交 5/10', FIVE, [450, 450, 392, 392]],
    ['交 3/10', THREE, [270, 270, 235, 235]],
    ['一件不交', NONE, [0, 0, 0, 0]],
  ];
  const elapsedList = [0, 89.999, 90, 179];
  for (const [name, parts, want] of table) {
    eq(elapsedList.map((e) => settleWith(parts, e).score), want, `★ ${name}:四个收工时刻的分值`);
  }
  /* 完成度本身也要读得对(score 的第二个因子):0.8 / 0.5 / 0.3。 */
  near(settleWith(EIGHT, 0).progress, 0.8, 1e-12, '交 8/10 ⇒ 完成度 0.8');
  near(settleWith(FIVE, 0).progress, 0.5, 1e-12, '交 5/10 ⇒ 完成度 0.5');
  near(settleWith(THREE, 0).progress, 0.3, 1e-12, '交 3/10 ⇒ 完成度 0.3');
});

test('FND560-4 回执里的 rewards 是副本:改它不污染奖励表', () => {
  const b = board12();
  for (const s of b.slots) deliverItem(b, s.itemId, s.need);
  const first = settleRushOrder(b, 0);
  first.rewards[130] = 99;
  delete first.rewards[601];
  first.rewards[777] = 1;
  eq(settleRushOrder(b, 0).rewards, { 130: 3, 601: 2 }, '★ 第二次结算拿到的仍是原奖励表(第一次回执被改过)');
  const c = settleRushOrder(board12(), 0);
  c.rewards[130] = 5;
  eq(settleRushOrder(board12(), 0).rewards, {}, '★ C 档的空奖励表也不会被写脏');
});

test('FND560-5 ★ 会话层(生产走的 settleSession)同口径:S 档 / 62 分 / 90 秒边界', () => {
  const run = (advanceSec: number) => {
    /* 时钟从 100 起而不是 0:用时 = 当前时刻 − 开工时刻,从 0 起的时钟分不出「少减了开工时刻」。 */
    const clock = createManualClock(100);
    const ses = createRushOrderSession({ clock, roomLevel: 1, rng: mulberry32(SEED), stock: {} });
    startRushOrder(ses);
    for (const s of ses.board.slots) submitDelivery(ses, s.itemId, s.need);
    clock.advance(advanceSec);
    return { ses, st: settleSession(ses) };
  };
  const early = run(10);
  eq(early.ses.board.totalPoints, 54, '前置:等级 1 空库存的订单板满分合计 54(10 + 44)');
  eq(early.st.grade, 'S', '全交 ⇒ S');
  eq(early.st.score, 62, '★ 10 秒收工:round(54 × 1.15) = 62(这就是回执里的 rushScore)');
  eq(early.st.rewards, { 130: 3, 601: 2 }, '★ S 档奖励经 settleSession 原样带出');
  eq(run(89).st.score, 62, '89 秒仍在加成窗口里');
  eq(run(90).st.score, 54, '★ 90 秒整:加成消失,分值 = 合计 54');
  eq(run(150).st.score, 54, '150 秒:同上');
});

test('FND560-6 ★ 生产形状的订单板(等级 1、空库存):两单、每单 1 件、分值 = 物品原价', () => {
  const lo = generateOrderBoard(() => 0, 1, {}, 0);
  eq(lo.slots.map((s) => [s.itemId, s.need, s.points]), [[101, 1, 10], [103, 1, 20]], 'rng 恒 0:池里头两个');
  eq(lo.slots.map((s) => s.weight), [20, 40], '★ 权重 = 价 × 稀缺系数 2(空库存)× 等级系数 1');
  eq(lo.totalPoints, 30, '合计 = 10 + 20');

  const hi = generateOrderBoard(() => 0.999999, 1, {}, 0);
  eq(hi.slots.map((s) => [s.itemId, s.need, s.points]), [[162, 1, 44], [161, 1, 52]], 'rng 近 1:池里最后两个');
  eq(hi.slots.map((s) => s.weight), [88, 104], '★ 权重同口径');
  eq(hi.totalPoints, 96, '合计 = 44 + 52');

  /* 等级系数 = 1 ⇒ 每单分值恰为物品原价 × 件数(这是订单面板上玩家读到的数)。 */
  for (const board of [lo, hi]) {
    for (const s of board.slots) {
      eq(s.points, ITEM_BY_ID.get(s.itemId)!.value * s.need, `${s.itemId} 的分值 = 原价 × ${s.need}`);
    }
  }

  /* 等级归一:0 / 负数 ⇒ 1;小数四舍五入(2.5 ⇒ 3)。 */
  eq(generateOrderBoard(mulberry32(1), 0, {}, 1).roomLevel, 1, '等级 0 ⇒ 1');
  eq(generateOrderBoard(mulberry32(1), -3, {}, 1).roomLevel, 1, '等级 −3 ⇒ 1');
  eq(generateOrderBoard(mulberry32(1), 2.5, {}, 1).roomLevel, 3, '等级 2.5 ⇒ 3');
});

test('FND560-7 (潜伏)库存压力:持有越多权重越低,夹在 [0,10] 之间', () => {
  const weightOf101 = (stock: Record<number, number>): number => {
    const b = generateOrderBoard(() => 0, 1, stock, 0);
    return b.slots.find((s) => s.itemId === 101)!.weight;
  };
  near(weightOf101({}), 20, 1e-9, '没有库存条目 ⇒ 按 0 件:价 10 × 2');
  near(weightOf101({ 101: 0 }), 20, 1e-9, '0 件 ⇒ ×2');
  near(weightOf101({ 101: 5 }), 15, 1e-9, '★ 5 件 ⇒ ×1.5');
  near(weightOf101({ 101: 10 }), 10, 1e-9, '10 件 ⇒ ×1');
  near(weightOf101({ 101: 99 }), 10, 1e-9, '★ 超过 10 件不再继续压低(夹在 ×1)');
  near(weightOf101({ 101: -5 }), 20, 1e-9, '★ 负库存按 0 件算(不会把权重抬到 ×2 以上)');
});

test('FND560-8 (潜伏)等级轴:等级系数、需求量阶梯与封顶、等级 30 不越界', () => {
  /* 等级 6、rng 恒 0:三单、每单 1 件;暖松原木 价 10 ⇒ 权重 10×2×1.4 = 28、分值 round(10×1.4) = 14。 */
  const lv6 = generateOrderBoard(() => 0, 6, {}, 0);
  const s101 = lv6.slots.find((s) => s.itemId === 101)!;
  near(s101.weight, 28, 1e-9, '★ 等级 6:等级系数 1 + 0.08×5 = 1.4 ⇒ 权重 28');
  eq(s101.points, 14, '★ 等级 6:分值 round(10 × 1 × 1.4) = 14');

  /* rng 近 1:每单需求量取到当前等级的上界 1 + floor(min(lv,12)/3)。 */
  const maxNeed = (lv: number): number => generateOrderBoard(() => 0.999999, lv, {}, 0).slots[0]!.need;
  const want: Array<[number, number]> = [[1, 1], [2, 1], [3, 2], [5, 2], [6, 3], [8, 3], [9, 4], [12, 4], [30, 4]];
  for (const [lv, need] of want) eq(maxNeed(lv), need, `★ 等级 ${lv} 的需求量上界 = ${need}`);

  /* 等级 12 的满需求单:等级系数 1 + 0.08×11 = 1.88,分值 = round(价 × 4 × 1.88):
     高弹果冻胶 44 ⇒ 330.88 ⇒ 331;蓬松云朵布 52 ⇒ 391.04 ⇒ 391;结实风草绳 18 ⇒ 135.36 ⇒ 135;四色魔能线芯 90 ⇒ 676.8 ⇒ 677。
     (676.8 取整到 677 这一条是四舍五入的真读数,不是截断:截断会得 676。) */
  const lv12 = generateOrderBoard(() => 0.999999, 12, {}, 0);
  eq(lv12.slots.map((s) => [s.itemId, s.need, s.points]),
    [[162, 4, 331], [161, 4, 391], [160, 4, 135], [159, 4, 677]], '等级 12、rng 近 1:四单全是 4 件');

  /* 等级 30、rng 取中:需求量按 min(lv,12) 归一(= 3 件),不是按 30 算出 6 再被 4 截成 4。 */
  const lv30 = generateOrderBoard(() => 0.5, 30, {}, 0);
  eq(lv30.slots.map((s) => [s.itemId, s.need, s.points]),
    [[154, 3, 538], [155, 3, 319], [153, 3, 339], [156, 3, 448]], '★ 等级 30、rng 0.5:需求量 3(等级按 12 封顶后再取),分值带 1+0.08×29 的系数');
});

report('WS-FND-560');
