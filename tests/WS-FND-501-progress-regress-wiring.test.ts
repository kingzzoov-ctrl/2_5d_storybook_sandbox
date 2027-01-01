/**
 * WS-FND-501 · 主线进度回退提示的接线(G36 方案 A 的 main.ts 半边,V7)。
 *
 * 500 钉纯函数;本套件钉「`main.ts` 真的把它接进了逐帧链」:摘 `main.ts` 的真源码段(与 WS-FND-315 同一写法:
 * `typescript.transpileModule` 去类型 + `new Function` 执行),从 315 的「非 live 清视图」那一句起,
 * 经 311 的 `mainlineLine.update(…)`,到本车道的接线句止。这样 315 的清视图与本车道的记忆**在同一段真代码里互动**,
 * 而不是各测各的。
 *
 * ## 玩家屏幕上多了什么(阶段 A 的可测口径,真浏览器留给阶段 C)
 * 帧序列 `[第 4 步, 断线(视图被清成 null)×2, 重连后第 1 步]` ⇒ `toastText` 变成一句含「第 1 步」「第 4 步」的话,
 * 交给 `game_hud`(新回执序号不变时按文字判定)后恰好弹一次;同一回退逐帧重复喂不再弹;
 * 升级 / 同名次 / 换人 / 刷新(全新记忆)都不弹。
 *
 * ⚠️ 诚实边界:全部读数来自 node 内的源码摘段 + 「`game_hud` 新旧判定」的字面复刻(判据 501-9 钉着真文件里还是那句),
 *    **没有真浏览器画面**;320 宽下那句话折几行没量(只在 500-13 钉了字符数上界)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-501-progress-regress-wiring.test.ts
 */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const readRepo = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const MAIN = readRepo('client/src/main.ts');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* 模块缺席时(基线树)改成断言级的红,而不是整套件因 ERR_MODULE_NOT_FOUND 崩掉。 */
type RegressMod = typeof import('../client/src/net/progress_regress.ts');
const mod: RegressMod | null = await import('../client/src/net/progress_regress.ts').catch(() => null);

/* ───────────────────────── 摘段夹具 ───────────────────────── */

const BEGIN = "if (st !== 'live') mainlineView = null;";
const JUDGE = 'const progressVerdict = judgeProgressRegress(progressMemory, mainlineView, playerId);';
const WRITEBACK = 'progressMemory = progressVerdict.memory;';
const TOAST = 'if (progressVerdict.notice !== null) toastText = progressVerdict.notice;';
const UPD = 'mainlineLine.update(mainlineView === null ? null : planMainlineHud(mainlineView, { touch: coarsePointer }));';
/** 摘段终点:悬赏轮询那一句之前。接线句与它之间新增的任何语句(例如没有回退时把飘字清空)都会进夹具被执行。 */
const POLL = 'if (bountyAvailable && bountyPollDue(';

function segment(): string {
  const a = MAIN.indexOf(BEGIN);
  const t = MAIN.indexOf(TOAST);
  const b = MAIN.indexOf(POLL);
  ok(a >= 0, `main.ts 里找得到摘取起点 \`${BEGIN}\``);
  ok(t > a, `main.ts 里找得到接线句 \`${TOAST}\`,且在起点之后`);
  ok(b > t, `main.ts 里找得到摘取终点 \`${POLL}\`,且在接线句之后`);
  return MAIN.slice(a, b);
}

interface Rig {
  frame(): void;
  feed(v: { step: number; done: boolean } | null): void;
  setState(s: string): void;
  setPlayer(p: string | null): void;
  setToast(t: string): void;
  toast(): string;
  memory(): unknown;
  updates: unknown[];
}

type Factory = (
  judge: unknown, empty: unknown,
  mainlineLine: { update(plan: unknown): void },
  planMainlineHud: (v: unknown, o: unknown) => unknown,
  coarsePointer: boolean,
) => Omit<Rig, 'updates'>;

function withRig(fn: (r: Rig) => void): void {
  ok(mod !== null, '新文件 client/src/net/progress_regress.ts 存在且可加载');
  const m = mod as RegressMod;
  const wrapped = [
    'function __rig(judgeProgressRegress, PROGRESS_MEMORY_EMPTY, mainlineLine, planMainlineHud, coarsePointer) {',
    "let st = 'live'; let mainlineView = null; let progressMemory = PROGRESS_MEMORY_EMPTY; let playerId = 'p1'; let toastText = '';",
    'const frame = () => {',
    segment(),
    '};',
    'return {',
    '  frame,',
    '  feed(v) { mainlineView = v; },',
    '  setState(s) { st = s; },',
    '  setPlayer(p) { playerId = p; },',
    '  setToast(t) { toastText = t; },',
    '  toast() { return toastText; },',
    '  memory() { return progressMemory; },',
    '};',
    '}',
  ].join('\n');
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as Factory;
  const updates: unknown[] = [];
  const line = { update: (plan: unknown): void => { updates.push(plan); } };
  const hud = (v: unknown): unknown => ({ step: (v as { step: number }).step });
  const built = factory(m.judgeProgressRegress, m.PROGRESS_MEMORY_EMPTY, line, hud, false);
  fn({ ...built, updates });
}

/** `game_hud` 的新旧判定(回退提示不更新回执序号，501-9 另核真实判定):文字变了才重新计时弹出,空串收起。 */
function hudShows(): { observe(toast: string): void; shown: string[] } {
  let last = '';
  const shown: string[] = [];
  return { shown, observe(toast) { if (toast !== last) { last = toast; if (toast !== '') shown.push(toast); } } };
}

const w = (step: number, done = false): { step: number; done: boolean } => ({ step, done });

/* ───────────────────────── 1-7 行为(真源码段) ───────────────────────── */

test('FND501-1 断线重连序列 [第 4 步, 断线, 断线, 重连后第 1 步]:只在最后一帧出现一句话,交给 HUD 恰好弹一次;断线期间 315 的清视图照旧', () => {
  withRig((r) => {
    const hud = hudShows();
    const step = (): void => { r.frame(); hud.observe(r.toast()); };
    r.feed(w(4)); step();
    eq(r.toast(), '', '第 4 步(首帧):不弹');
    r.setState('closed'); step(); step();
    eq(r.toast(), '', '断线两帧:不弹(视图被 315 清成 null,记忆不动)');
    eq(r.updates.slice(-2), [null, null], '断线期间主线卡片被传 null(315 的隐藏没被弄坏)');
    r.setState('live'); r.feed(w(1)); step();
    ok(r.toast().includes('第 1 步') && r.toast().includes('第 4 步'), `重连后第 1 步:出现回退文案,实际「${r.toast()}」`);
    eq(hud.shown.length, 1, '交给 HUD 后弹出次数');
    for (let i = 0; i < 60; i += 1) step();
    eq(hud.shown.length, 1, '同一视图再逐帧跑 60 帧(一秒):仍只弹一次');
  });
});

test('FND501-2 同名次的新对象不弹;升级不弹', () => {
  withRig((r) => {
    r.feed(w(4)); r.frame();
    r.feed(w(4)); r.frame();
    eq(r.toast(), '', '第 4 步 → 另一份第 4 步');
    r.feed(w(5)); r.frame();
    r.feed(w(6, true)); r.frame();
    eq(r.toast(), '', '升级到全通');
  });
});

test('FND501-3 同一回退视图逐帧重复:记忆对象不再分配(60Hz 不产生垃圾),文案不变', () => {
  withRig((r) => {
    r.feed(w(4)); r.frame();
    r.feed(w(2)); r.frame();
    const text = r.toast();
    const mem = r.memory();
    ok(text.includes('第 2 步'), `前提:这一帧是回退,实际「${text}」`);
    for (let i = 0; i < 120; i += 1) r.frame();
    eq(r.toast(), text, '文案不变');
    ok(r.memory() === mem, '记忆对象原样(同一对象)');
  });
});

test('FND501-4 刷新页面 = 全新记忆:首帧哪怕是第 1 步也不弹', () => {
  withRig((r) => {
    r.feed(w(1)); r.frame();
    eq(r.toast(), '', '首帧第 1 步');
  });
});

test('FND501-5 换人重连(`playerId` 先于首个主线帧更新):新主人的第 1 步不弹', () => {
  withRig((r) => {
    r.feed(w(4)); r.frame();
    r.setState('closed'); r.frame();
    r.setState('live'); r.setPlayer('p2'); r.feed(w(1)); r.frame();
    eq(r.toast(), '', 'p1 的第 4 步 → p2 的第 1 步');
    r.feed(w(3)); r.frame();
    r.feed(w(1)); r.frame();
    ok(r.toast().includes('第 1 步') && r.toast().includes('第 3 步'), `p2 自己降了才弹,实际「${r.toast()}」`);
  });
});

test('FND501-6 没见过任何断线帧(后台标签页 rAF 暂停)也报:判的是「新对象 + 名次更低」', () => {
  withRig((r) => {
    r.feed(w(4)); r.frame();
    r.feed(w(1)); r.frame();
    ok(r.toast().includes('第 1 步'), `实际「${r.toast()}」`);
  });
});

test('FND501-7 报后基线下移:先 4→1(弹),再升到 3(不弹),再 3→2(再弹),HUD 共弹两次且两句不同', () => {
  withRig((r) => {
    const hud = hudShows();
    const step = (): void => { r.frame(); hud.observe(r.toast()); };
    r.feed(w(4)); step();
    r.feed(w(1)); step();
    r.feed(w(3)); step();
    eq(hud.shown.length, 1, '升到 3:不新增');
    r.feed(w(2)); step();
    eq(hud.shown.length, 2, '3 → 2:再弹一次');
    ok(hud.shown[0] !== hud.shown[1], '两句文案不同(同名次逐字相同的第二次不会重新计时,a7 4.4 小坑;这里两次名次不同)');
  });
});

test('FND501-10 没有回退的帧不碰 toastText:别的来源(notice / talk / action / hit)的飘字不被本车道吞掉,断线 / 升级 / 同名次 / 换人逐帧都一样', () => {
  withRig((r) => {
    r.setToast('别处的飘字'); r.feed(w(4)); r.frame();
    eq(r.toast(), '别处的飘字', '首帧');
    r.feed(w(4)); r.frame();
    eq(r.toast(), '别处的飘字', '同名次');
    r.feed(w(5)); r.frame();
    eq(r.toast(), '别处的飘字', '升级');
    r.setState('closed'); r.frame(); r.frame();
    eq(r.toast(), '别处的飘字', '断线');
    r.setState('live'); r.setPlayer('p2'); r.feed(w(1)); r.frame();
    eq(r.toast(), '别处的飘字', '换人');
    for (let i = 0; i < 60; i += 1) r.frame();
    eq(r.toast(), '别处的飘字', '同一视图逐帧 60 帧');
  });
});

/* ───────────────────────── 8-9 源码钉 ───────────────────────── */

test('FND501-8 main.ts 源码钉:import 恰好一条(不含 mainline);记忆声明在 mainlineView 声明之后;接线句在 311 更新句之后、a11y 之前;不进 296 / 305 / 307 摘段;不动 315 / 311 / 239 / 249 钉着的行', () => {
  const main = strip(MAIN);
  const importLines = main.split('\n').filter((l) => l.includes('progress_regress'));
  eq(importLines.length, 1, '提到 progress_regress 的行恰好 1 条(就是 import)');
  eq(importLines[0], "import { PROGRESS_MEMORY_EMPTY, judgeProgressRegress, type ProgressMemory } from './net/progress_regress.ts';", 'import 整句(带 .ts)');
  ok(!/mainline/i.test(importLines[0] ?? ''), 'import 行不含 mainline(315-7 用 /^import .*mainline.*$/gm 钉着主线相关 import 恰好 3 行)');
  eq([...main.matchAll(/^import .*mainline.*$/gm)].length, 3, '含 mainline 的 import 行仍是 311 引入的那三条');

  const decl = 'let progressMemory: ProgressMemory = PROGRESS_MEMORY_EMPTY;';
  eq(count(main, decl), 1, '记忆声明恰好 1 处');
  const iView = main.indexOf('let mainlineView: MainlineWire | null = null;');
  const iMem = main.indexOf(decl);
  const iOnMainline = main.indexOf('onMainline: (view) => { mainlineView = view; },');
  ok(iView >= 0 && iMem > iView && iOnMainline > iMem, `记忆声明(${iMem})在 mainlineView 声明(${iView})之后、onMainline(${iOnMainline})之前`);

  eq([...main.matchAll(/\bmainlineView\s*=(?!=)/g)].length, 2, 'mainlineView 的赋值仍恰好 2 处(315-7 钉着;记忆变量另起名、本车道不对它赋值)');
  eq(count(main, 'onMainline: (view) => { mainlineView = view; },'), 1, '收帧回调不变');
  eq(count(main, BEGIN), 1, '315 的清视图那一句不变');
  eq(count(main, UPD), 1, '311 的更新句不变');
  eq(count(main, JUDGE), 1, '判定句恰好 1 处');
  eq(count(main, WRITEBACK), 1, '记忆回写恰好 1 处');
  eq(count(main, TOAST), 1, '飘字赋值句恰好 1 处');

  const iUpd = main.indexOf(UPD);
  const iJudge = main.indexOf(JUDGE);
  const iWrite = main.indexOf(WRITEBACK);
  const iToast = main.indexOf(TOAST);
  const iA11y = main.indexOf('a11y.update({');
  ok(iUpd < iJudge && iJudge < iWrite && iWrite < iToast && iToast < iA11y,
    `顺序:311 更新句(${iUpd}) < 判定(${iJudge}) < 回写(${iWrite}) < 飘字(${iToast}) < a11y.update(${iA11y})`);

  /* 飘字赋值落在 toast 链之外:维持通知、台词、操作、攻击的优先级，另核同字新回执。 */
  const chainFrom = main.indexOf('if (!toastPrimed) {');
  const chainTo = main.indexOf('gameHud.update({');
  ok(chainFrom >= 0 && chainTo > chainFrom, '找得到 toast 链的起止');
  ok(!/progress/i.test(main.slice(chainFrom, chainTo)), 'toast 链(toastPrimed … gameHud.update 之间)里没有本车道的东西');
  ok(iToast > chainTo, '飘字赋值在 gameHud.update 之后(下一帧才进 HUD;a7 4.4 记过晚一帧)');
  for (const line of [
    '} else if (cur.notice !== toastSeen.notice) {',
    'toastText = lastNotice;',
    'else if (cur.talk !== toastSeen.talk) toastText = cur.talk;',
    'else if (cur.action !== toastSeen.action) toastText = cur.action;',
    'else if (cur.hit !== toastSeen.hit || pendingHit === cur.hit) {',
    'toastText = cur.hit;',
    'if (pendingHit === cur.hit) toastRevision += 1;',
    'cur.action = toastActionOf(cur.action, coarsePointer);',
  ]) eq(count(main, line), 1, `钉着的行原样:${line}`);
  eq(count(main, 'toastActionOf('), 1, '去注释后 toastActionOf( 仍恰好 1 处(249 / 271 / 312 钉着)');
  eq(count(main, 'onOpened:'), 2, 'onOpened: 仍恰好 2 处(296 / 305 钉着)');

  /* 296 / 305 与 307 的摘取段、onWelcome 体里不许出现本车道的标识符。 */
  const seg = main.slice(main.indexOf('const alchemyPanel = createAlchemyPanel({'), main.indexOf('if (coarsePointer) bountyPanel.mount(root);'));
  ok(seg.length > 500 && !/progress(Memory|Verdict)|judgeProgressRegress/.test(seg), `296 / 305 摘取段(${seg.length} 字符)里没有本车道标识符`);
  const seg307 = main.slice(main.indexOf('const touchActions = createTouchActions({'), main.indexOf('handle.setBountyFactsSource('));
  ok(seg307.length > 500 && !/progress(Memory|Verdict)|judgeProgressRegress/.test(seg307), `307 摘取段(${seg307.length} 字符)里没有本车道标识符`);
  ok(!/from '\.\.\/server|from '\.\/server|server\/src/.test(main), 'main.ts 不 import 服务端');
});

test('FND501-9 钉住夹具复刻的两个外部事实:game_hud 的新旧判定还是那句;progress_regress.ts 与 mainline_feedback.ts 都零 import', () => {
  const hudSrc = strip(readRepo('client/src/ui/game_hud.ts'));
  ok(hudSrc.includes('if (view.toast !== lastToast || revision !== lastToastRevision) {'), '文字或选中回执序号变化才刷新，回退提示仍按文字变化');
  for (const f of ['client/src/net/progress_regress.ts', 'client/src/net/mainline_feedback.ts']) {
    const code = strip(readRepo(f));
    ok(!/\bimport\b/.test(code) && !/\bfrom\s+['"]/.test(code), `${f} 去注释后没有 import`);
  }
});

test('FND501-11 实际通知与命中选择链只重播新回执，断线或换人撤销未画消息', () => {
  const part = (begin: string, end: string) => {
    const a = MAIN.indexOf(begin), b = MAIN.indexOf(end, a);
    if (a < 0 || b <= a) throw Error('missing feedback wiring: ' + begin);
    return MAIN.slice(a, b);
  };
  const declarations = part("let lastHit = '还没打过';", 'let onAlchemyLinkLost:');
  const events = part('onAttackResult: (r) => {', 'onState: (s, detail) => {');
  const choose = part('const cur = { talk: lastNpcTalk', 'gameHud.update({');
  ok(/onState: \(s, detail\) => \{\s*retireFeedback\(\);/.test(strip(MAIN)));
  ok(MAIN.indexOf('const retireFeedback =') < MAIN.indexOf('session = createSession('));
  const body = [
    declarations,
    'const describeAttackFeedback = r => r, toastActionOf = s => s, coarsePointer = false;',
    'const handlers = {', events, '};',
    "return { ...handlers, retireFeedback, draw(lastNpcTalk = '', status = '') {",
    'const actionEntry = { status };', choose, 'return [toastText, toastRevision]; } };',
  ].join('\n');
  const js = ts.transpileModule('function make() {\n' + body + '\n}', {
    compilerOptions: { target: ts.ScriptTarget.ESNext },
  }).outputText;
  const r = new Function(js + '\nreturn make();')() as {
    draw(talk?: string, action?: string): [string, number];
    onAttackResult(text: string): void; onNotice(lines: string[]): void; retireFeedback(): void;
  };
  eq(r.draw(), ['', 0]);
  r.onAttackResult('命中');
  eq(r.draw(), ['命中', 1]);
  r.onAttackResult('');
  eq(r.draw(), ['命中', 1]);
  r.onAttackResult('命中');
  eq(r.draw(), ['命中', 2]);
  r.onNotice(['结算']); r.onAttackResult('击倒');
  eq(r.draw('台词', '操作'), ['结算', 3]);
  eq(r.draw('台词', '操作'), ['结算', 3], '同一帧落选的不补弹');
  r.onNotice(['结算']);
  eq(r.draw('台词', '操作'), ['结算', 4]);
  r.onAttackResult('击倒');
  eq(r.draw('新台词', '新操作'), ['新台词', 4]);
  r.onAttackResult('击倒');
  eq(r.draw('新台词', '再操作'), ['再操作', 4]);
  r.onNotice(['结算']); r.onAttackResult('旧线');
  r.retireFeedback();
  eq(r.draw('新台词', '再操作'), ['', 4]);
  r.onNotice(['结算']);
  eq(r.draw('新台词', '再操作'), ['结算', 5]);
});

report('WS-FND-501');
