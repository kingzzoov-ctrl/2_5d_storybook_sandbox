/**
 * WS-FND-223 · 居民立牌的平滑:下行最多 5Hz、居民 8Hz 走位 ⇒ 立牌若直接摆到下行的坐标,
 * 每 200ms 一跳,最多一跳 0.8 格(跑步 4 格/秒 × 0.2 秒)。屏幕上就是「一顿一顿地瞬移」,而不是走路。
 *
 * 守的是「玩家屏幕上多了什么」:居民在眼前是**走**过去的,不是一格一格闪过去的。
 *   1 不再一跳一跳:下行每 200ms 给一个跳 0.8 格的新目标,60Hz 渲染下立牌每帧位移 ≤ 0.15 格;
 *     且追得上(5 秒后落后真实位置不超过 1.1 格),不是停在原地
 *   2 居民停下后收敛到目标,并且**恰好**落在目标上(不留 0.001 格的残差让立牌永远在抖)
 *   3 远距离(传送 / 读档 / 世界重置)直接到位,不在半张地图上滑过去
 *   4 与帧率无关:1 个 0.1 秒的大帧 ≈ 6 个 1/60 秒的小帧(掉帧的手机与 144Hz 的屏幕走得一样快)
 *   5 坏读数(NaN / Infinity / 负时间)不毒化立牌当前位置
 *   6 boot.ts 真的消费它:每帧滑一次、立牌与步态读的是滑过的位置,更新帧到达时不再直接摆位
 *
 * ⚠️ 断言右侧一律是字面量,不从被测模块取期望值(取了就是自证)。
 *
 * 运行:`tsx tests/WS-FND-223-npc-glide.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { glideNpcInto } from '../client/src/stage/npc_glide.ts';

const DT = 1 / 60;

/** 居民以 4 格/秒沿 x 轴跑,服务端每 200ms 把当下位置下发一次;渲染 60Hz,返回逐帧的位移与终局。 */
function runAlongX(seconds: number): { maxStep: number; maxTargetJump: number; shownX: number; trueX: number } {
  const shown = { x: 10, y: 5 };
  let target = { x: 10, y: 5 };
  let nextAt = 0.2;
  let prev = shown.x;
  let maxStep = 0;
  let maxTargetJump = 0;
  const frames = Math.round(seconds * 60);
  for (let i = 1; i <= frames; i += 1) {
    const t = i * DT;
    if (t >= nextAt - 1e-9) {
      const next = { x: 10 + 4 * t, y: 5 };
      maxTargetJump = Math.max(maxTargetJump, Math.abs(next.x - target.x));
      target = next;
      nextAt += 0.2;
    }
    glideNpcInto(shown, target.x, target.y, DT);
    maxStep = Math.max(maxStep, Math.abs(shown.x - prev));
    prev = shown.x;
  }
  return { maxStep, maxTargetJump, shownX: shown.x, trueX: 10 + 4 * (frames * DT) };
}

test('FND223-1 不再一跳一跳:目标每 200ms 跳 0.8 格,立牌每帧位移 ≤ 0.15 格,且追得上', () => {
  const r = runAlongX(5);
  ok(r.maxTargetJump >= 0.79, `前提:不平滑时每次要跳 0.8 格(实得 ${r.maxTargetJump.toFixed(3)})`);
  ok(r.maxStep <= 0.15, `立牌单帧最大位移 ${r.maxStep.toFixed(3)} 格 > 0.15 ⇒ 屏幕上还是一顿一顿的瞬移`);
  ok(r.maxStep > 0.02, `立牌单帧最大位移 ${r.maxStep.toFixed(3)} 格太小 ⇒ 立牌几乎没动`);
  ok(r.trueX - r.shownX <= 1.1, `5 秒后立牌落后真实位置 ${(r.trueX - r.shownX).toFixed(2)} 格 > 1.1 ⇒ 追不上(滑得太慢,居民会「拖着尾巴」)`);
  ok(r.shownX > 28, `5 秒后立牌在 x=${r.shownX.toFixed(2)},应已走出 18 格以上`);
});

test('FND223-2 居民停下后收敛,并且恰好落在目标上', () => {
  const shown = { x: 10, y: 5 };
  for (let i = 0; i < 120; i += 1) glideNpcInto(shown, 10.7, 5.3, DT);
  eq([shown.x, shown.y], [10.7, 5.3], '2 秒后恰好在目标上(不留残差)');
  glideNpcInto(shown, 10.7, 5.3, DT);
  eq([shown.x, shown.y], [10.7, 5.3], '已在目标上再滑一帧 ⇒ 原地不动');
});

test('FND223-3 远距离直接到位:超过 6 格按传送处理,不滑过半张地图;6 格以内仍是滑', () => {
  const far = { x: 10, y: 5 };
  glideNpcInto(far, 40, 5, DT);
  eq([far.x, far.y], [40, 5], '30 格外 ⇒ 一帧到位');
  const edge = { x: 10, y: 5 };
  glideNpcInto(edge, 16.1, 5, DT);
  eq([edge.x, edge.y], [16.1, 5], '6.1 格 ⇒ 到位(超过 6 格)');
  const inside = { x: 10, y: 5 };
  glideNpcInto(inside, 15.9, 5, DT);
  ok(inside.x > 10 && inside.x < 11, `5.9 格 ⇒ 仍是滑(这一帧只走了一小段),实得 x=${inside.x}`);
});

test('FND223-4 与帧率无关:1 个 0.1 秒的大帧 ≈ 6 个 1/60 秒的小帧', () => {
  const big = { x: 10, y: 5 };
  glideNpcInto(big, 12, 4, 0.1);
  const small = { x: 10, y: 5 };
  for (let i = 0; i < 6; i += 1) glideNpcInto(small, 12, 4, 0.1 / 6);
  near(big.x, small.x, 1e-9, '大帧与小帧的 x 一致');
  near(big.y, small.y, 1e-9, '大帧与小帧的 y 一致');
  ok(big.x > 10.5 && big.x < 12, `前提:0.1 秒内走了一部分但没到位(x=${big.x})`);
});

test('FND223-5 坏读数不毒化立牌:目标 / 时间是 NaN、Infinity、负数 ⇒ 立牌留在原地', () => {
  const bads: [number, number, number][] = [
    [Number.NaN, 5, DT], [10, Number.NaN, DT], [Infinity, 5, DT], [10, -Infinity, DT],
    [11, 5, Number.NaN], [11, 5, -0.5], [11, 5, 0], [11, 5, Infinity],
  ];
  for (const [tx, ty, dt] of bads) {
    const shown = { x: 10, y: 5 };
    glideNpcInto(shown, tx, ty, dt);
    eq([shown.x, shown.y], [10, 5], `目标 (${tx}, ${ty}) dt=${dt} ⇒ 不动`);
  }
  const poisoned = { x: Number.NaN, y: 5 };
  glideNpcInto(poisoned, 11, 5, DT);
  eq([poisoned.x, poisoned.y], [11, 5], '立牌当前位置已是坏数 ⇒ 直接落到目标(自愈,不一直 NaN)');
});

test('FND223-6 boot.ts 真的消费它(注入验证):删掉任一接线点,判据必须转红', () => {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  /* 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const must: readonly RegExp[] = [
    /import \{[^}]*glideNpcInto[^}]*\} from '\.\.\/stage\/npc_glide\.ts'/,
    /glideNpcInto\(\s*shown,\s*n\.x,\s*n\.y,\s*frameDtSec\s*\)/,
    /spriteFx\.step\(`npc:\$\{n\.id\}`,\s*sp,\s*shown\.x,\s*shown\.y,/,
    /* 锚在居民的滑行语句之后:Boss 循环(WS-FND-243)里有一行逐字相同的摆位,只认「滑行 → 取地面高度 → 摆位」这一串,
       否则删掉 / 改坏居民那一行时,Boss 那一行会让判据继续成立(注入没牙)。 */
    /glideNpcInto\(\s*shown,\s*n\.x,\s*n\.y,\s*frameDtSec\s*\);\s*const gz = [^;]*;\s*sp\.position\.set\(\s*shown\.x \+ 0\.5,\s*shown\.y \+ 0\.5,\s*gz\s*\)/,
    /npcShown\.delete\(/,
    /npcShown\.clear\(\)/,
  ];
  /* 旧形态:`if (sp === undefined) {…}` 收尾的 `}` 紧跟着 `const z = …; sp.position.set(p.x + 0.5, …)` ⇒ 每次更新帧到达都重摆一次。
     新建分支里保留的那一句初始摆位在 `}` 之前,不会命中。 */
  const mustNot: readonly RegExp[] = [
    /\}\s*const z = zAt\.get\(`\$\{Math\.floor\(p\.x\)\},\$\{Math\.floor\(p\.y\)\}`\) \?\? 0;\s*sp\.position\.set\(p\.x \+ 0\.5,/,
    /spriteFx\.step\(`npc:\$\{n\.id\}`,\s*sp,\s*n\.x,\s*n\.y,/,
  ];
  const detector = (code: string): boolean => must.every((r) => r.test(code)) && mustNot.every((r) => !r.test(code));
  ok(detector(src), 'boot.ts 应当每帧滑一次、立牌与步态读滑过的位置、更新帧到达时不再直接摆位、删立牌时清掉滑行记录');
  const calls = [
    'glideNpcInto(shown, n.x, n.y, frameDtSec)',
    'sp.position.set(shown.x + 0.5, shown.y + 0.5, gz)',
    'npcShown.delete(',
    'npcShown.clear()',
  ];
  for (const victim of calls) {
    ok(src.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(src.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  const stepCall = 'spriteFx.step(`npc:${n.id}`, sp, shown.x, shown.y,';
  ok(src.includes(stepCall), `前提:源码里有 \`${stepCall}\``);
  ok(!detector(src.replace(stepCall, 'spriteFx.step(`npc:${n.id}`, sp, n.x, n.y,')), '注入(步态改回读下行坐标)后判据必须转红');
  const writeBack = 'sp.position.set(shown.x + 0.5, shown.y + 0.5, gz)';
  ok(!detector(src.replace(writeBack, 'sp.position.set(shown.x + 0.5, shown.x + 0.5, gz)')), '注入(立牌的 y 写成 x)后判据必须转红');
  const oldShape = '}\nconst z = zAt.get(`${Math.floor(p.x)},${Math.floor(p.y)}`) ?? 0;\nsp.position.set(p.x + 0.5, p.y + 0.5, z);';
  ok(!detector(`${src}\n${oldShape}`), '注入(更新帧到达时又在分支外直接摆位:旧形态)后判据必须转红');
});

report('WS-FND-223');
