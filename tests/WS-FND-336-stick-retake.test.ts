/**
 * WS-FND-336 —— G42:重连后仍按着的摇杆,手指不抬就一直不动 ⇒ 复位前的那一根手指下一次 `pointermove` 时重新接管。
 *
 * ## 病灶
 *
 * `main.ts#resetLocalChain`(WS-FND-113 第 4 处)在新连接 open 时把 `stickPointerId` 置空并 `stick.end()`,
 * 初衷是「指针也不再认作第一根手指(否则第二根手指点不动)」与「`stickTap` 也要清(否则重连后抬手白挥一刀)」。
 * 可 `onStickMove` 首行是 `if (stickPointerId !== ev.pointerId) return;` ⇒ 仍按在屏幕上的那根手指,
 * 它此后所有的 `pointermove` 都被挡掉,摇杆是死的,必须抬手再按才恢复(真页面读数:findings 节 17 / 18)。
 *
 * ## 修法(不改 113:515 与 166:584 钉的字面)
 *
 * 1 `resetLocalChain` 保留 `stickPointerId = null` / `stickTap = null` / `stick.end()` / `stickUI.hide()`,
 *   另把复位前的指针号记进 `stickRetakeId`;
 * 2 `onStickMove`:没在摇杆上、也没有别的手指占着摇杆、且这根指针正是 `stickRetakeId` ⇒ 清掉资格后**走 `onStickDown`**
 *   (所以 UI 互斥闸、鼠标过滤、`stickUI.show` / `stick.begin` 仍各只有一处,60 / 166-14 钉的计数不变),
 *   并把 `stickTap` 置空(接管不是一次新的落指,抬手不许判成轻点);
 * 3 `onStickEnd`:`pointerup` / `pointercancel` 到来时,若是 `stickRetakeId` 就清掉资格(指针号可能被复用,迟到的 move 不许接管)。
 *
 * ## 判据分工
 *
 *   1~2 对照:正常按住拖动抬手 / 快速轻点 ⇒ 攻击(证明夹具能观察到「摇杆活着」与「轻点攻击」);
 *   3   ★★ 复位后同一根手指的下一次 move 重新接管:摇杆活、手柄可见、基点 = 接管点(向量为零)、继续推 ⇒ 命令往推的方向;
 *   4   只接管复位前那一根;第二根手指仍点得动(113 的初衷),旧手指不抢走新摇杆;
 *   5   不吞 UI 上的手指:复位后那根手指挪到 UI 上 ⇒ 不接管、不再尝试;
 *   6   抬手 / 取消清掉资格;
 *   7   不白挥一刀:接管后立刻抬手不判轻点;
 *   8   连续两次重连、手指一直没动,资格不丢;
 *   9   鼠标不参与;
 *  10   源码钉。
 *
 * 做法与 WS-FND-261 / 295 / 300 / 334 同一写法:摘 main.ts 的真源码,`typescript.transpileModule` 去类型,`new Function` 执行;
 * `AnalogStick` / `tapAttackVerdict` / `mergeCmd` 是真的,UI 判定 / 手柄 UI / 攻击出口是桩。
 * ⚠️ 诚实边界:指针事件是测试合成的(真浏览器读数另见 findings),`pointerId` 复用规则取的是「抬手 / 取消事件带同一个 id」。
 *
 * 运行:`tsx tests/WS-FND-336-stick-retake.test.ts`(Node 22 不能直接跑 .ts)
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { AnalogStick, STICK_RADIUS_PX, mergeCmd } from '../client/src/net/joystick.ts';
import { tapAttackVerdict } from '../client/src/net/touch_intent.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mainRaw = readFileSync(join(ROOT, 'client/src/main.ts'), 'utf8').replace(/\r\n/g, '\n');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const mainCode = strip(mainRaw);

/* ═══════════════════════════ 摘 main.ts 的真代码 ═══════════════════════════ */

/** 摇杆三个指针处理器:从 `const onStickDown = ` 摘到第一条 `addEventListener` 之前。 */
function stickHandlersSource(): string {
  const head = 'const onStickDown = ';
  const i = mainRaw.indexOf(head);
  ok(i >= 0 && mainRaw.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const onStickDown');
  const tail = "window.addEventListener('pointerdown', onStickDown);";
  const j = mainRaw.indexOf(tail, i);
  ok(j > i, '前提:三个处理器之后有 addEventListener(摘取终点)');
  return mainRaw.slice(i, j);
}

/** `resetLocalChain`:从声明到它自己的收尾 `\n  };`。 */
function resetLocalChainSource(): string {
  const head = 'const resetLocalChain = ';
  const i = mainRaw.indexOf(head);
  ok(i >= 0 && mainRaw.indexOf(head, i + 1) < 0, '前提:main.ts 里恰有一处 const resetLocalChain');
  const end = '\n  };';
  const j = mainRaw.indexOf(end, i);
  ok(j > i, '前提:resetLocalChain 有收尾');
  return mainRaw.slice(i, j + end.length);
}

const tsOpts = { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } };
const chainJs = ts.transpileModule(`${stickHandlersSource()}\n${resetLocalChainSource()}`, tsOpts).outputText;

interface Ev {
  type: string;
  pointerType: string;
  pointerId: number;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}
interface Peek {
  stickPointerId: number | null;
  stickTap: unknown;
  uiSuppressions: number;
  tapAttacks: number;
}
interface Raw {
  onStickDown: (e: Ev) => void;
  onStickMove: (e: Ev) => void;
  onStickEnd: (e: Ev) => void;
  resetLocalChain: () => void;
  peek: () => Peek;
}

const ev = (type: string, id: number, x: number, y: number, kind = 'touch'): Ev => ({
  type, pointerType: kind, pointerId: id, clientX: x, clientY: y, preventDefault: (): void => {},
});

class Env {
  readonly stick = new AnalogStick({ maxRadius: STICK_RADIUS_PX });
  /** 手柄 UI 桩:只记可见性与调用次数。 */
  readonly ui = {
    visible: false,
    shows: 0,
    hides: 0,
    show: (): void => { this.ui.visible = true; this.ui.shows += 1; },
    moveTo: (): void => {},
    hide: (): void => { this.ui.visible = false; this.ui.hides += 1; },
  };
  /** 这一点是不是被 UI 吃掉(测试按需换)。 */
  uiBlocks: (x: number, y: number) => boolean = () => false;
  clock = 1000;
  readonly attacks: string[] = [];
  private readonly raw: Raw;

  constructor() {
    const predictor = { pos: { x: 0, y: 0, z: 0 }, reset: (): void => {} };
    const input = { reset: (): void => {} };
    const factory = new Function(
      'stick', 'stickUI', 'pointerConsumedByUi', 'nowMs', 'tapAttackVerdict', 'attackNearest', 'predictor', 'input',
      `let stickPointerId = null; let stickRetakeId = null; let stickTap = null;
let uiPointerSuppressions = 0; let lastTouchIntent = ''; let tapAttacks = 0; let seeded = true;
${chainJs}
return { onStickDown, onStickMove, onStickEnd, resetLocalChain,
  peek: () => ({ stickPointerId, stickTap, uiSuppressions: uiPointerSuppressions, tapAttacks }) };`,
    );
    this.raw = factory(
      this.stick,
      this.ui,
      (x: number, y: number): boolean => this.uiBlocks(x, y),
      (): number => this.clock,
      tapAttackVerdict,
      (src: string): void => { this.attacks.push(src); },
      predictor,
      input,
    ) as Raw;
  }

  down(id: number, x: number, y: number, kind = 'touch'): void { this.raw.onStickDown(ev('pointerdown', id, x, y, kind)); }
  move(id: number, x: number, y: number, kind = 'touch'): void { this.raw.onStickMove(ev('pointermove', id, x, y, kind)); }
  up(id: number, x: number, y: number): void { this.raw.onStickEnd(ev('pointerup', id, x, y)); }
  cancel(id: number, x: number, y: number): void { this.raw.onStickEnd(ev('pointercancel', id, x, y)); }
  reset(): void { this.raw.resetLocalChain(); }
  peek(): Peek { return this.raw.peek(); }
}

const idle = { seq: 1, moveX: 0, moveY: 0, jump: false };

/* ═══════════════════════════ 1~2 对照 ═══════════════════════════ */

test('FND336-1 对照:按住拖动 ⇒ 摇杆活、手柄可见;长按后抬手 ⇒ 归零、手柄隐藏、不判轻点', () => {
  const e = new Env();
  e.down(7, 195, 520);
  eq(e.stick.active, true, '落指 ⇒ 摇杆活');
  eq(e.ui.visible, true, '手柄可见');
  e.move(7, 265, 520);
  ok(e.stick.vector().magnitude > 0, '拖动 ⇒ 有读数');
  e.clock += 2000;
  e.up(7, 265, 520);
  eq(e.stick.active, false, '抬手 ⇒ 归零');
  eq(e.ui.visible, false, '手柄隐藏');
  eq(e.attacks.length, 0, '长按拖动后抬手不是轻点');
});

test('FND336-2 对照:快速轻点 ⇒ 判成轻点攻击一次(证明夹具观察得到「轻点」,下面 7 的「不白挥」不是恒真)', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.clock += 80;
  e.up(7, 195, 520);
  eq(e.attacks, ['tap'], '轻点 ⇒ attackNearest(tap) 一次');
  eq(e.peek().tapAttacks, 1, 'tapAttacks 计数 1');
});

/* ═══════════════════════════ 3 重新接管 ═══════════════════════════ */

test('FND336-3 ★★★ 重连复位后,同一根手指的下一次 pointermove 重新接管:摇杆活、手柄可见、基点 = 接管点,继续推 ⇒ 命令往推的方向', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.move(7, 265, 520);
  eq(e.stick.active, true, '前置:复位前摇杆活');
  e.reset();
  /* 113:515 / 166:584 钉的字面保持:复位仍把摇杆与指针清零。 */
  eq(e.stick.active, false, '复位:逻辑归零');
  eq(e.ui.visible, false, '复位:手柄隐藏');
  eq(e.peek().stickPointerId, null, '复位:指针不再认作第一根手指');
  eq(e.peek().stickTap, null, '复位:落指读数清空');

  e.move(7, 266, 520);
  eq(e.stick.active, true, '★★★ 同一根手指的下一次 move ⇒ 重新接管(修前整段死到抬手再按)');
  eq(e.ui.visible, true, '★ 手柄重新可见');
  eq(e.peek().stickPointerId, 7, '摇杆重新认这一根');
  eq(e.stick.vector().magnitude, 0, '★ 基点 = 接管点 ⇒ 向量为零(不是旧基点的偏移,否则重连瞬间角色猛冲一下)');

  e.move(7, 336, 520);
  const v = e.stick.vector();
  ok(v.magnitude > 0 && v.x > 0, '继续往右推 ⇒ 读数往右');
  ok(mergeCmd(idle, v).moveX > 0, '★ 合并后的命令往右(摇杆是主输入,不是只剩一个亮着的手柄)');
});

/* ═══════════════════════════ 4 只接管复位前那一根 ═══════════════════════════ */

test('FND336-4 只接管复位前那一根:别的指针的 move 不接管;第二根手指仍点得动;旧手指不抢走新摇杆', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.reset();
  e.move(9, 300, 520);
  eq(e.stick.active, false, '没落过指的指针 9 的 move 不接管');

  /* 113 的初衷:复位后指针不再认作第一根手指,新落的手指点得动。 */
  e.down(9, 100, 520);
  eq(e.peek().stickPointerId, 9, '★ 复位后第二根手指落下仍点得动');
  e.move(7, 300, 520);
  eq(e.peek().stickPointerId, 9, '★ 摇杆已被手指 9 占着 ⇒ 旧手指 7 的 move 不抢');
  eq(e.stick.origin, { x: 100, y: 520 }, '基点仍是手指 9 的落点');
  e.move(9, 160, 520);
  ok(e.stick.vector().magnitude > 0, '手指 9 照常推');
});

test('FND336-4b ★ 旧手指的 move 不许清掉别的手指的落指读数:手指 9 占着摇杆时手指 7 动一下,手指 9 快速轻点仍判成攻击(变异 M25 曾因此存活)', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.reset();
  e.down(9, 100, 520);
  eq(e.peek().stickPointerId, 9, '前置:手指 9 占着摇杆');
  ok(e.peek().stickTap !== null, '前置:手指 9 的落指读数在');
  e.move(7, 300, 520);
  ok(e.peek().stickTap !== null, '★ 手指 7 的 move 没有动手指 9 的落指读数(接管分支只在摇杆空着时才进)');
  e.clock += 80;
  e.up(9, 100, 520);
  eq(e.attacks, ['tap'], '★ 手指 9 的轻点攻击没丢(接管分支误进会把落指读数清成 null ⇒ 0 次攻击)');
});

/* ═══════════════════════════ 5 不吞 UI 上的手指 ═══════════════════════════ */

test('FND336-5 不吞 UI 上的手指:复位后那根手指的下一次 move 落在 UI 上 ⇒ 不接管、计一次被 UI 吃掉,并且此后不再尝试', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.reset();
  e.uiBlocks = (_x, y) => y < 100;
  e.move(7, 200, 50);
  eq(e.stick.active, false, '★ 落在 UI 上 ⇒ 不接管');
  eq(e.ui.visible, false, '手柄不出现');
  eq(e.peek().uiSuppressions, 1, '走的是同一道 UI 互斥闸(计一次)');
  e.uiBlocks = () => false;
  e.move(7, 200, 520);
  eq(e.stick.active, false, '★ 已放弃:挪回空地也不接管(要抬手再按;不是每次 move 都去试)');
  eq(e.peek().uiSuppressions, 1, '不再重复计数');
});

/* ═══════════════════════════ 6 抬手 / 取消清掉资格 ═══════════════════════════ */

for (const kind of ['pointerup', 'pointercancel'] as const) {
  test(`FND336-6 [${kind}] 复位后手指抬起 / 被取消 ⇒ 清掉接管资格(指针号可能被复用,迟到的 move 不许接管),也不判轻点`, () => {
    const e = new Env();
    e.down(7, 195, 520);
    e.clock += 2000;
    e.reset();
    if (kind === 'pointerup') e.up(7, 195, 520); else e.cancel(7, 195, 520);
    eq(e.attacks.length, 0, '抬起 / 取消不攻击(落指读数在复位时已清)');
    e.move(7, 300, 520);
    eq(e.stick.active, false, '★ 资格已清:之后同号的 move 不接管');
    e.down(7, 120, 520);
    eq(e.stick.active, true, '同号再落指仍是一次正常落指');
  });
}

/* ═══════════════════════════ 7 不白挥一刀 ═══════════════════════════ */

test('FND336-7 ★ 不白挥一刀:接管不是一次新落指,接管后立刻抬手(≤ 260ms、位移 < 12px)不判轻点', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.clock += 3000;
  e.move(7, 265, 520);
  e.reset();
  e.clock += 50;
  e.move(7, 266, 520);
  eq(e.stick.active, true, '前置:已重新接管');
  eq(e.peek().stickTap, null, '★ 接管不记落指读数');
  e.clock += 100;
  e.up(7, 266, 520);
  eq(e.attacks.length, 0, '★ 抬手不触发攻击(与 2 的轻点对照:同样的耗时与位移,正常落指会攻击)');
  eq(e.peek().tapAttacks, 0, 'tapAttacks 仍为 0');
  eq(e.stick.active, false, '抬手 ⇒ 摇杆归零');
  eq(e.ui.visible, false, '手柄隐藏');
});

/* ═══════════════════════════ 8 连续两次重连 ═══════════════════════════ */

test('FND336-8 连续两次重连、手指一直没动:接管资格不丢(第二次复位时摇杆已经是空的,不能把记下的指针号覆盖成 null)', () => {
  const e = new Env();
  e.down(7, 195, 520);
  e.reset();
  e.reset();
  e.move(7, 266, 520);
  eq(e.stick.active, true, '★ 两次复位之后同一根手指仍能接管');
});

/* ═══════════════════════════ 9 鼠标不参与 ═══════════════════════════ */

test('FND336-9 鼠标不参与:鼠标左键不弹摇杆,复位后鼠标的 move 也不接管', () => {
  const e = new Env();
  e.down(1, 195, 520, 'mouse');
  eq(e.stick.active, false, '鼠标落点不开摇杆(桌面用 WASD)');
  e.reset();
  e.move(1, 200, 520, 'mouse');
  eq(e.stick.active, false, '鼠标的 move 不接管');
});

/* ═══════════════════════════ 10 源码钉 ═══════════════════════════ */

test('FND336-10 源码钉:113 / 166 / 60 钉的字面仍在;落指 show / begin / moveTo 仍各一处(接管走 onStickDown);资格变量单点声明', () => {
  eq((mainCode.match(/stickUI\.show\(/g) ?? []).length, 1, '落指只有一处 show(WS-FND-60 / 166-14 的口径)');
  eq((mainCode.match(/stickUI\.moveTo\(/g) ?? []).length, 1, '拖动只有一处 moveTo');
  eq((mainCode.match(/stick\.begin\(/g) ?? []).length, 1, '基点只有一处 begin');
  ok(/stickPointerId = null;/.test(mainCode), '113:515 的字面');
  ok(/stick\.end\(\);\s*stickUI\.hide\(\)/.test(mainCode), '166:584 的字面');
  const reset = /const resetLocalChain = \(\): void => \{([\s\S]*?)\n  \};/.exec(mainCode);
  ok(reset !== null, '找得到 resetLocalChain');
  ok(/stickPointerId = null;/.test(reset![1]!) && /stickTap = null;/.test(reset![1]!) && /stick\.end\(\);/.test(reset![1]!), 'resetLocalChain 里仍清指针 / 落指读数 / 摇杆');
  eq((mainCode.match(/let stickRetakeId: number \| null = null;/g) ?? []).length, 1, '接管资格变量恰好一处声明');
  const move = /const onStickMove = \(ev: PointerEvent\): void => \{([\s\S]*?)\n  \};/.exec(mainCode);
  ok(move !== null && /onStickDown\(ev\)/.test(move[1]!), '★ 接管走 onStickDown(UI 互斥闸 / 鼠标过滤 / show / begin 单点)');
});

report('WS-FND-336');
