/**
 * WS-FND-500 · 主线进度「回退」判定(G36 方案 A 的纯函数半边,V7)。
 *
 * 问题:同页断线重连后,服务端若恢复了较早的存档(进程被杀丢最近存档窗口 / 整库备份恢复),主线卡片的步数会变小,
 * 而客户端没有任何地方记得「上一次是第几步」,玩家看到步数倒退却没有解释(G36 的后半)。
 * 做法:`client/src/net/progress_regress.ts`(零 import 的纯函数)记「上一份视图 / 主人 / 名次」,
 * 新视图名次更低、主人没换、且确实是新对象 ⇒ 给出一句话(`main.ts` 接进 `toastText`,那一半由 WS-FND-501 钉)。
 *
 * ## 范围边界(不是缺陷)
 * 记忆活在 `main.ts` 的闭包里:同页断线重连不会重建会话,记忆还在 ⇒ 提示;刷新页面整份丢失 ⇒ 首帧只记不报。
 *
 * ## 期望值不从被测实现取
 * 名次表、两句文案都是本文件里的字面量;`progressRankOf` 的值与 a7 设计稿 `done ? 7 : step`(六步世界)逐值对拍。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-500-progress-regress-judge.test.ts
 */

import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  PROGRESS_MEMORY_EMPTY, judgeProgressRegress, progressRankOf, regressNoticeOf,
  type ProgressMemory, type ProgressViewLike,
} from '../client/src/net/progress_regress.ts';

/** 造一份线上视图(每次都是新对象,与 `parseMainlineFrame` 每帧返回新对象一致)。 */
const w = (step: number, done = false): ProgressViewLike => ({ step, done });

type Frame = readonly [ProgressViewLike | null, string | null];

/** 依次喂帧,返回每帧的文案与最终记忆。 */
function run(frames: readonly Frame[], start: ProgressMemory = PROGRESS_MEMORY_EMPTY): { notices: (string | null)[]; memory: ProgressMemory } {
  let memory = start;
  const notices: (string | null)[] = [];
  for (const [view, owner] of frames) {
    const r = judgeProgressRegress(memory, view, owner);
    memory = r.memory;
    notices.push(r.notice);
  }
  return { notices, memory };
}

const NOTICE_4_TO_2 = '进度回到第 2 步(之前到过第 4 步),服务器可能恢复了较早的存档';
const NOTICE_DONE_TO_6 = '进度回到第 6 步(之前已全部通关),服务器可能恢复了较早的存档';

test('FND500-1 名次:六步世界逐值与设计稿一致;全通永远排在同一步的进行中之上;加步后仍单调', () => {
  const table: ReadonlyArray<readonly [number, boolean, number]> = [
    [1, false, 1], [2, false, 2], [3, false, 3], [4, false, 4], [5, false, 5], [6, false, 6], [6, true, 7],
  ];
  for (const [step, done, want] of table) eq(progressRankOf(w(step, done)), want, `step=${step} done=${done}`);
  /* 七步世界:服务端把步数加到 7 时,「全通(停在第 7 步)」不能与「第 7 步进行中」同名次。 */
  eq(progressRankOf(w(7, false)), 7, '七步世界进行中');
  eq(progressRankOf(w(7, true)), 8, '七步世界全通');
  for (let s = 1; s <= 9; s += 1) ok(progressRankOf(w(s, true)) > progressRankOf(w(s, false)), `step=${s}:全通名次 > 进行中名次`);
});

test('FND500-2 首帧(全新记忆 = 刷新页面之后)只记不报,哪怕是第 1 步', () => {
  for (const step of [1, 3, 6]) {
    const first = w(step);
    const r = judgeProgressRegress(PROGRESS_MEMORY_EMPTY, first, 'p1');
    eq(r.notice, null, `step=${step} 首帧不报`);
    ok(r.memory.view === first, '记忆里存的是这个对象');
    eq(r.memory.owner, 'p1', '记下主人');
    eq(r.memory.rank, step, '记下名次');
  }
});

test('FND500-3 同名次(内容相同的新对象)不报,但记忆换成最新那个对象', () => {
  const second = w(4);
  const r = run([[w(4), 'p1'], [second, 'p1']]);
  eq(r.notices, [null, null], '第 4 步 → 另一份第 4 步');
  ok(r.memory.view === second, '记忆指向最新对象(下一帧同对象才能被认出来)');
});

test('FND500-4 升级不报(包括升到全通)', () => {
  eq(run([[w(2), 'p1'], [w(3), 'p1'], [w(6), 'p1'], [w(6, true), 'p1']]).notices, [null, null, null, null], '2 → 3 → 6 → 全通');
});

test('FND500-5 降级报:文案含「回到」与「到过」两个名次,逐字等于字面量', () => {
  const r = run([[w(4), 'p1'], [w(2), 'p1']]);
  eq(r.notices, [null, NOTICE_4_TO_2], '第 4 步 → 第 2 步');
  const text = r.notices[1] ?? '';
  ok(text.includes('回到') && text.includes('到过'), '含「回到」「到过」');
  ok(text.includes('第 2 步') && text.includes('第 4 步'), '两个步号都在');
});

test('FND500-6 全通 → 第 6 步报(名次 7 → 6);全通一侧不硬写「六步」', () => {
  const r = run([[w(6, true), 'p1'], [w(6), 'p1']]);
  eq(r.notices, [null, NOTICE_DONE_TO_6], '全通 → 第 6 步');
  eq(run([[w(6), 'p1'], [w(6), 'p1']]).notices, [null, null], '对照:第 6 步 → 第 6 步不报(名次相同)');
  eq(run([[w(7, true), 'p1'], [w(7), 'p1']]).notices[1], '进度回到第 7 步(之前已全部通关),服务器可能恢复了较早的存档', '七步世界同样能报');
});

test('FND500-7 换人不比:记忆改成新主人,不报;新主人之后再降才报', () => {
  const r = run([[w(4), 'a'], [w(1), 'b']]);
  eq(r.notices, [null, null], 'a 的第 4 步 → b 的第 1 步');
  eq(r.memory.owner, 'b', '主人换成 b');
  eq(r.memory.rank, 1, '名次换成 b 的');
  eq(run([[w(4), 'a'], [w(3), 'b'], [w(1), 'b']]).notices, [null, null, '进度回到第 1 步(之前到过第 3 步),服务器可能恢复了较早的存档'], '换人之后 b 自己降了才报');
});

test('FND500-8 视图为 null(断线时 315 把视图清空)不读不写记忆:返回的就是同一个记忆对象', () => {
  const seeded = judgeProgressRegress(PROGRESS_MEMORY_EMPTY, w(4), 'p1').memory;
  const r = judgeProgressRegress(seeded, null, 'p1');
  eq(r.notice, null, 'null 不报');
  ok(r.memory === seeded, 'null 帧返回同一个记忆对象(不清、不换)');
  ok(judgeProgressRegress(PROGRESS_MEMORY_EMPTY, null, null).memory === PROGRESS_MEMORY_EMPTY, '空记忆喂 null 也原样返回');
});

test('FND500-9 同一对象逐帧重复喂:不报,且不分配新记忆(每帧 60Hz,不能每帧产生垃圾)', () => {
  const r1 = judgeProgressRegress(judgeProgressRegress(PROGRESS_MEMORY_EMPTY, w(4), 'p1').memory, w(1), 'p1');
  ok(r1.notice !== null, '前提:这一帧是回退');
  const again = judgeProgressRegress(r1.memory, r1.memory.view, 'p1');
  eq(again.notice, null, '同一对象再喂:不重复报');
  ok(again.memory === r1.memory, '同一对象再喂:记忆对象原样返回');
  const idle = judgeProgressRegress(PROGRESS_MEMORY_EMPTY, null, 'p1');
  ok(idle.memory === PROGRESS_MEMORY_EMPTY, '没有帧时记忆原样返回');
});

test('FND500-10 报后基线下移:再升不报,再降再报', () => {
  const r = run([[w(4), 'p1'], [w(2), 'p1'], [w(3), 'p1'], [w(1), 'p1']]);
  eq(r.notices, [null, NOTICE_4_TO_2, null, '进度回到第 1 步(之前到过第 3 步),服务器可能恢复了较早的存档'], '4 → 2(报) → 3(升不报) → 1(降再报,基线是 3)');
  eq(r.memory.rank, 1, '最终基线 = 1');
});

test('FND500-11 owner 为 null(身份未知)不比较,只记;之后身份变为 p1 视作换人', () => {
  const r = run([[w(4), 'p1'], [w(1), null]]);
  eq(r.notices, [null, null], '主人未知:不报');
  eq(r.memory.owner, null, '记忆主人变 null');
  eq(run([[w(4), null], [w(1), null]]).notices, [null, null], '两边都未知也不比(不拿「null === null」当同一个人)');
  eq(run([[w(4), null], [w(1), 'p1']]).notices, [null, null], '未知 → p1 视作换人');
});

test('FND500-12 完整断线重连序列(与 315 的清视图衔接):[第 4 步, null, null, 第 1 步] 只在最后一帧报,一次', () => {
  const r = run([[w(4), 'p1'], [null, 'p1'], [null, 'p1'], [w(1), 'p1']]);
  eq(r.notices, [null, null, null, '进度回到第 1 步(之前到过第 4 步),服务器可能恢复了较早的存档'], '断线期间记忆不丢');
  eq(r.notices.filter((n) => n !== null).length, 1, '一次');
  /* 没有任何一帧见过「断线」(后台标签页 rAF 暂停)也能报:判的是「新对象 + 名次更低」,不是「见过非 live」。 */
  eq(run([[w(4), 'p1'], [w(1), 'p1']]).notices[1], '进度回到第 1 步(之前到过第 4 步),服务器可能恢复了较早的存档', '没见过 null 帧也报');
});

test('FND500-13 文案宽度上界:任意「名次更低」的一对视图(步号 1..9,含全通),文案都 ≤ 40 个字符(320 宽 × 2 行的保守口径)且含「回到」', () => {
  const views: ProgressViewLike[] = [];
  for (let s = 1; s <= 9; s += 1) { views.push(w(s, false)); views.push(w(s, true)); }
  let pairs = 0;
  for (const from of views) {
    for (const to of views) {
      if (progressRankOf(to) >= progressRankOf(from)) continue;
      pairs += 1;
      const text = regressNoticeOf(from, to);
      ok(text.length <= 40, `from=${JSON.stringify(from)} to=${JSON.stringify(to)} 长 ${text.length}:${text}`);
      ok(text.includes('回到'), '含「回到」');
    }
  }
  ok(pairs > 100, `覆盖的组合数 ${pairs}(太少 ⇒ 循环是空转)`);
});

test('FND500-14 不改入参:冻结的记忆喂进去不抛、不变', () => {
  const frozen: ProgressMemory = Object.freeze({ owner: 'p1', view: Object.freeze(w(4)), rank: 4 });
  const r = judgeProgressRegress(frozen, Object.freeze(w(1)), 'p1');
  eq(r.notice, NOTICE_4_TO_2.replace('第 2 步', '第 1 步'), '冻结入参照常判定');
  eq(frozen.rank, 4, '入参记忆没被改');
  ok(PROGRESS_MEMORY_EMPTY.view === null && PROGRESS_MEMORY_EMPTY.owner === null && PROGRESS_MEMORY_EMPTY.rank === 0, '空记忆常量的形状');
});

test('FND500-16 换人但视图仍是同一个对象(旧主人的视图没来得及被清):名次不记在新主人名下,新主人的第一份新视图不被误判为回退', () => {
  const stale = w(4);
  const seeded = judgeProgressRegress(PROGRESS_MEMORY_EMPTY, stale, 'a').memory;
  const swapped = judgeProgressRegress(seeded, stale, 'b');
  eq(swapped.notice, null, '换人那一帧不报');
  eq(swapped.memory.owner, 'b', '主人换成 b');
  eq(swapped.memory.rank, 0, '同一个旧对象:名次不属于 b,记「无可信基线」(0)');
  const again = judgeProgressRegress(swapped.memory, stale, 'b');
  ok(again.memory === swapped.memory && again.notice === null, 'b 名下同一对象再喂:原样返回、不报');
  const first = judgeProgressRegress(swapped.memory, w(1), 'b');
  eq(first.notice, null, 'b 的第一份新视图(第 1 步):不被当成回退');
  eq(first.memory.rank, 1, '之后基线 = b 自己的名次');
  eq(judgeProgressRegress(first.memory, w(1, false), 'b').notice, null, '同名次仍不报');
});

test('FND500-15 文件零 import(放在 net/ 同目录,不新增任何跨目录依赖边;与 311 钉 mainline_feedback.ts 零 import 同一手法)', () => {
  const raw = readFileSync(new URL('../client/src/net/progress_regress.ts', import.meta.url), 'utf8');
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  ok(!/\bimport\b/.test(code), '去注释后没有 import');
  ok(!/\brequire\s*\(/.test(code), '没有 require');
  ok(!/\bfrom\s+['"]/.test(code), '没有 from "…"');
  ok(!raw.includes('\r'), '文件 LF');
});

report('WS-FND-500');
