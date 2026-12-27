/**
 * WS-FND-305(a) · 蓝图选区「落指记迁移序号 / 每帧比较并清」的行为判据(给 WS-FND-298 的 FND298-9 / 10 / 11 补牙)
 *
 * ## 为什么要补
 * WS-FND-298 的 FND298-9 / 10 / 11 全是 `boot.ts` 的**文本钉**(strip + fold 之后比字符串与偏移),没有一处执行 boot.ts 的源码:
 * 把 `if (bpDrag !== null && uiFsm.transitionSeq !== bpDragSeq) bpDrag = null;` 与 `bpDragSeq = uiFsm.transitionSeq;`
 * 一起挪进一个永不被调用的函数、或包进 `if (false) { … }`,文本钉仍绿,而玩家那边「切面板后悬着一个框」「抬手后照样收集」已经回来了
 * (code-review `/root/review/.tools/codereview298_findings.md`「判据缺牙清单」)。
 *
 * ## 做法(与 WS-FND-299 / 301 同一写法:摘真源码 + `typescript.transpileModule` 去类型 + `new Function` 执行)
 * 从 `boot.ts` 摘**真的**五段,拼成一个闭包夹具(`bpDrag` / `bpDragSeq` / `drag` 由夹具声明,与 boot.ts 里同名同义):
 *   - `setPanel`          整个函数(面板切换:CLOSED→open / 同面板 toggle-off / A→B 先关再开);
 *   - 落指                `onUiPointerDown` 里「面板外:开始世界拖动」那一段(`drag = …; bpDragSeq = …; bpDrag = …`);
 *   - 拖动                `onUiPointerMove` 里更新 `bpDrag` 的开头;
 *   - 抬手                `onUiPointerUp` 从头到「无条件 `bpDrag = null;`」;
 *   - 每帧                主循环里 `st.telegraphInner = tg.inner;` 到 `ui.draw(st);`(含「迁移序号变了就清」与「算轮廓」)。
 * 配**真** `UiStateMachine`(序号语义、OPENING→OPEN 自动迁移都是真的);`collectBlueprint` / `screenRectToWorldRect` 等下游换成记数桩,
 * 只看「有没有收集 / 轮廓画了几个点」。
 *
 * ★ 摘取的是**每帧真走的那条路径**(两个锚点之间),不是「文件里哪儿出现过这句」:
 *   守卫被挪进永不被调用的函数 ⇒ 两个锚点之间就没有它 ⇒ 夹具里选区不再被清 ⇒ 判据变红;文本钉做不到这一点。
 *
 * ## 判据
 *  FND305-1 夹具自检:五段真源码都能摘到(锚点各恰好 1 处),真 UiStateMachine 的序号语义(open +1、tick 完成 +1、toggle-off +1、A→B +2);
 *  FND305-2 面板 OPEN 稳态落指,100 帧不清、轮廓每帧都画,抬手收集恰好 1 次、不重复;
 *  FND305-3 面板切换(开→关 / A→B)后**下一帧**清、轮廓不画、抬手不收集,清后可重新落指;
 *  FND305-4 OPENING 动画期间落指:**钉现状**(F298-1 已知轻微缺陷),不是期望;
 *  FND305-5 点击(落指后不动就抬手)也清选区,不留悬着的框。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { UiPanel, UiStateMachine } from '../client/src/ui/state_machine.ts';
import { isDrag, normalizeScreenRect } from '../client/src/ui/blueprint.ts';

const BOOT = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 摘 boot.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────────────── */

interface Segs { setPanel: string; down: string; move: string; up: string; frame: string }

/** 摘 [start, end) 或 [start, end] 的原文;起点锚点必须恰好 1 处,终点锚点必须在起点之后 */
function cut(label: string, start: string, end: string, includeEnd: boolean): string {
  eq(count(BOOT, start), 1, `boot.ts 里「${label}」起点锚点必须恰好 1 处:${JSON.stringify(start)}`);
  const a = BOOT.indexOf(start);
  const b = BOOT.indexOf(end, a + start.length);
  ok(b > a, `boot.ts 里「${label}」终点锚点必须在起点之后:${JSON.stringify(end)}`);
  return BOOT.slice(a, includeEnd ? b + end.length : b);
}

let segCache: Segs | null = null;
function segs(): Segs {
  if (segCache !== null) return segCache;
  const setPanel = cut('setPanel', '  const setPanel = (panel: UiPanel): void => {\n', '\n  };', true);
  const down = cut('落指(面板外开始世界拖动)', '    /* 面板外:开始世界拖动,同时记录蓝图框选起点 */\n', '\n  };\n', false);
  const moveHead = '  const onUiPointerMove = (e: PointerEvent): void => {\n';
  const move = cut('拖动', moveHead, '    /* 背包打开时同步悬停高亮 */', false).slice(moveHead.length);
  const up = `${cut('抬手', '  const onUiPointerUp = (): void => {\n', '\n    /* ── ★ 第六轮审计 P1', false).trimEnd()}\n  };`;
  const frame = cut('每帧', '    st.telegraphInner = tg.inner;\n', '    ui.draw(st);\n', true);
  segCache = { setPanel, down, move, up, frame };
  return segCache;
}

/* ───────────────────── 夹具:真源码 + 真 UiStateMachine + 记数桩 ───────────────────── */

type Rect = { x0: number; y0: number; x1: number; y1: number };
type Pt = { x: number; y: number };

interface Rig {
  readonly fsm: UiStateMachine;
  setPanel(panel: string): void;
  down(x: number, y: number): void;
  move(x: number, y: number): void;
  up(): void;
  /** 一帧 = 真 `uiFsm.tick(dt)`(boot 主循环里在这段之前推进)+ 摘出来的「每帧」那段 */
  frame(dt?: number): void;
  readonly bpDrag: Rect | null;
  readonly bpDragSeq: number;
  readonly bpSummary: string;
  /** 抬手时 `collectBlueprint` 被调了几次 */
  readonly collects: number;
  /** 每次 `ui.draw(st)` 时 `st.blueprintOutline` 的点数(没有选区 ⇒ 0) */
  readonly outlines: number[];
}

type Raw = {
  setPanel: (p: string) => void; down: (e: unknown) => void; move: (e: unknown) => void; up: () => void; frame: () => void;
  readonly bpDrag: Rect | null; readonly bpDragSeq: number; readonly bpSummary: string;
};

const PARAMS = [
  'uiFsm', 'UiPanel', 'clickSound', 'refreshInventory', 'isDrag', 'normalizeScreenRect', 'cameraAtFocus',
  'screenRectToWorldRect', 'clampCellRange', 'collectBlueprint', 'tileAt', 'blueprintSummary',
  'dragOutlineScreen', 'ui', 'uiState', 'telegraphGeometry',
  'originalValleyCrabPolygons',
] as const;

function makeRig(): Rig {
  const s = segs();
  const wrapped = [
    `function __rig(${PARAMS.join(', ')}) {`,
    'let drag = null; let bpDrag = null; let bpDragSeq = 0; let bpSummary = \'\'; let bpCells = 0;',
    s.setPanel,
    `const onUiPointerDown = (e) => {\n${s.down}\n};`,
    `const onUiPointerMove = (e) => {\n${s.move}\n};`,
    s.up,
    `const frame = () => {\nconst st = uiState(); const tg = telegraphGeometry();\nst.telegraphRing = tg.outer;\n${s.frame}\n};`,
    'return { setPanel, down: onUiPointerDown, move: onUiPointerMove, up: onUiPointerUp, frame,'
      + ' get bpDrag() { return bpDrag; }, get bpDragSeq() { return bpDragSeq; }, get bpSummary() { return bpSummary; } };',
    '}',
  ].join('\n');
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => Raw;

  const fsm = new UiStateMachine();
  const rec = { collects: 0, outlines: [] as number[] };
  const env: Record<(typeof PARAMS)[number], unknown> = {
    uiFsm: fsm,
    UiPanel,
    clickSound: (): number => 0,
    refreshInventory: (): void => {},
    isDrag,
    normalizeScreenRect,
    cameraAtFocus: (): object => ({ cam: true }),
    screenRectToWorldRect: (r: Rect): Rect => r,
    clampCellRange: (w: Rect): Rect => w,
    collectBlueprint: (): { filled: number } => { rec.collects += 1; return { filled: 7 }; },
    tileAt: (): number => 0,
    blueprintSummary: (): string => `收集#${rec.collects}`,
    /** 有选区 ⇒ 1 个点(够判「画没画」),没有 ⇒ [](与真 `dragOutlineScreen(null, …)` 同口径) */
    dragOutlineScreen: (r: Rect | null): Pt[] => (r === null ? [] : [{ x: r.x0, y: r.y0 }]),
    ui: { draw: (st: { blueprintOutline: Pt[] }): void => { rec.outlines.push(st.blueprintOutline.length); } },
    uiState: (): object => ({}),
    telegraphGeometry: (): object => ({ outer: [], inner: [] }),
    originalValleyCrabPolygons: (): Pt[][] => [],
  };
  const raw = factory(...PARAMS.map((n) => env[n]));
  const ev = (x: number, y: number): object => ({ clientX: x, clientY: y });
  return {
    fsm,
    setPanel: (p) => raw.setPanel(p),
    down: (x, y) => raw.down(ev(x, y)),
    move: (x, y) => raw.move(ev(x, y)),
    up: () => raw.up(),
    frame: (dt = 0.016) => { fsm.tick(dt); raw.frame(); },
    get bpDrag() { return raw.bpDrag; },
    get bpDragSeq() { return raw.bpDragSeq; },
    get bpSummary() { return raw.bpSummary; },
    get collects() { return rec.collects; },
    get outlines() { return rec.outlines; },
  };
}

/** 面板已打开且动画走完(与 boot.ts 截图路径 `uiFsm.open(...); uiFsm.tick(1)` 同一做法) */
function openSteady(r: Rig, panel: string): void {
  r.setPanel(panel);
  r.fsm.tick(1);
}

/* ───────────────────── 判据 ───────────────────── */

test('FND305-1 夹具自检:五段真源码都摘得到(锚点各恰好 1 处)、真 UiStateMachine 的序号语义(open +1 / tick 完成 +1 / toggle-off +1 / A→B +2)', () => {
  const s = segs();
  for (const [k, v] of Object.entries(s)) ok(v.length > 20, `摘出的「${k}」段不应为空`);
  const r = makeRig();
  eq(r.fsm.transitionSeq, 0, '初始序号 0');
  r.setPanel(UiPanel.INVENTORY);
  eq([r.fsm.state, r.fsm.transitionSeq].join('/'), 'OPENING/1', 'setPanel 开面板:CLOSED→OPENING,序号 1');
  r.fsm.tick(1);
  eq([r.fsm.state, r.fsm.transitionSeq].join('/'), 'OPEN/2', 'tick 走完动画:OPENING→OPEN,序号 2(自动迁移也让序号 +1,F298-1 的根)');
  r.setPanel(UiPanel.INVENTORY);
  eq([r.fsm.state, r.fsm.transitionSeq].join('/'), 'CLOSED/3', '同一面板再按:toggle-off,序号 3');
  openSteady(r, UiPanel.INVENTORY);
  const before = r.fsm.transitionSeq;
  r.setPanel(UiPanel.RECIPE_TREE);
  eq(r.fsm.transitionSeq - before, 2, '换面板(A→B)= 先关再开,序号 +2');
  eq(r.fsm.activePanel, UiPanel.RECIPE_TREE, 'A→B 之后当前面板是 B');
});

test('FND305-2 面板 OPEN 稳态落指:100 帧选区不被清、每帧都画轮廓;抬手收集恰好 1 次且不重复', () => {
  const r = makeRig();
  openSteady(r, UiPanel.INVENTORY);
  r.down(100, 100);
  eq(r.bpDragSeq, r.fsm.transitionSeq, '落指必须把当时的 uiFsm.transitionSeq 记进 bpDragSeq(记序号那句在落指路径上)');
  ok(r.bpDrag !== null, '落指建起选区');
  r.move(180, 190);
  for (let i = 1; i <= 100; i += 1) r.frame(0.016);
  ok(r.bpDrag !== null, '稳态下 100 帧后选区还在(守卫不能误清)');
  eq(r.outlines.length, 100, '每帧 ui.draw 一次');
  eq(r.outlines.every((n) => n === 1), true, '100 帧每帧都带着轮廓画出');
  r.up();
  eq(r.collects, 1, '抬手收集恰好 1 次');
  eq(r.bpSummary, '收集#1', '收集结果写进 bpSummary');
  eq(r.bpDrag === null, true, '抬手后选区清空');
  r.up();
  eq(r.collects, 1, '再抬一次不重复收集');
});

test('FND305-3 面板切换(开→关 toggle-off / A→B)后下一帧清选区、轮廓不画、抬手不收集;清后可重新落指', () => {
  const cases: [string, (r: Rig) => void][] = [
    ['开→关(toggle-off)', (r) => r.setPanel(UiPanel.INVENTORY)],
    ['A→B(INVENTORY→RECIPE_TREE)', (r) => r.setPanel(UiPanel.RECIPE_TREE)],
  ];
  for (const [name, doSwitch] of cases) {
    const r = makeRig();
    openSteady(r, UiPanel.INVENTORY);
    r.down(100, 100);
    r.move(180, 190);
    r.frame(0.016);
    ok(r.bpDrag !== null, `${name}:切换前一帧选区在`);
    eq(r.outlines[r.outlines.length - 1], 1, `${name}:切换前一帧轮廓画出`);
    doSwitch(r);
    r.frame(0.016);
    eq(r.bpDrag === null, true, `${name}:切换后下一帧 bpDrag 必须被清(迁移序号变了 ⇒ 选区作废)`);
    eq(r.outlines[r.outlines.length - 1], 0, `${name}:清掉的这一帧轮廓是空的(守卫在算轮廓之前)`);
    for (let i = 0; i < 5; i += 1) r.frame(0.016);
    eq(r.bpDrag === null, true, `${name}:之后的帧仍是空`);
    r.move(200, 210);
    r.up();
    eq(r.collects, 0, `${name}:选区作废后抬手不收集`);
    eq(r.bpSummary, '', `${name}:bpSummary 不被改写`);
    /* 清后重新落指:新选区以新的序号为准,不会被立刻再清 */
    r.fsm.tick(1);
    r.down(50, 60);
    eq(r.bpDragSeq, r.fsm.transitionSeq, `${name}:重新落指重新记序号`);
    r.move(120, 140);
    for (let i = 0; i < 10; i += 1) r.frame(0.016);
    ok(r.bpDrag !== null, `${name}:重新落指后选区稳定存活`);
    r.up();
    eq(r.collects, 1, `${name}:重新落指的拖拽可以正常收集`);
  }
});

test('FND305-4 钉现状·OPENING 动画期间落指:打开动画自动完成(OPENING→OPEN)让序号 +1,选区在第 8 帧被清、抬手不收集(F298-1 已知轻微缺陷)', () => {
  const r = makeRig();
  r.setPanel(UiPanel.INVENTORY);
  eq(r.fsm.state, 'OPENING', '前提:面板在 OPENING');
  r.down(100, 100);
  r.move(180, 190);
  let clearedAt = -1;
  let stateAtClear = '';
  for (let i = 1; i <= 20; i += 1) {
    r.frame(0.016);
    if (clearedAt < 0 && r.bpDrag === null) { clearedAt = i; stateAtClear = r.fsm.state; }
  }
  /* ⚠ 这条钉的是「现状如此」,不是「期望如此」:
     F298-1(/root/review/.tools/codereview298_findings.md)—— 没有任何人操作面板,仅因为 0.12 s 的打开动画自动完成,
     约 8 帧(16 ms/帧)内落指的拖拽就被清掉。轻微缺陷;修它要用户拍板并改 boot.ts(例如只在「面板迁移到 CLOSED / 换面板」时才算作废),
     本车道只记录现状,不改产品代码。将来真修了,这条断言应随修复同步改为「不清」,不是放宽。 */
  eq(clearedAt, 8, 'F298-1(已知轻微缺陷,现状):OPENING 期间落指,在第 8 帧(0.016 s/帧)被动画自动迁移清掉');
  eq(stateAtClear, 'OPEN', 'F298-1(现状):被清的那一帧面板刚好 OPENING→OPEN');
  r.up();
  eq(r.collects, 0, 'F298-1(现状):被清掉的拖拽抬手不收集');
});

test('FND305-5 点击也清选区:落指后不动就抬手 ⇒ bpDrag 清空、下一帧轮廓不画、不收集(不留悬着的框)', () => {
  const r = makeRig();
  openSteady(r, UiPanel.INVENTORY);
  r.down(100, 100);
  r.frame(0.016);
  eq(r.outlines[r.outlines.length - 1], 1, '落指后(未抬手)那帧有轮廓');
  r.up();
  eq(r.bpDrag === null, true, '点击抬手:bpDrag 必须清空(在 if (bpDrag) 块之外无条件清)');
  eq(r.collects, 0, '点击不足 MIN_DRAG_PX ⇒ 不收集');
  r.frame(0.016);
  eq(r.outlines[r.outlines.length - 1], 0, '抬手后下一帧不再画轮廓');
});

report('WS-FND-305-bpdrag-seq');
