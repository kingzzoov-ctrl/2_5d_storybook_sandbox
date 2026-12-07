/**
 * WS-FND-575 · 手机浏览器外壳(`ui/mobile_shell.ts`)里 WS-FND-166 用「假目标 / 恒真假 matchMedia」没有钉死的部分。
 *
 * 为什么单拎出来测:166 对手势抑制与 reduced-motion 各有断言,但它们用的夹具都**回避了会出事的地方**:
 *   · `prefersReducedMotion` 的假 view 是 `() => ({ matches: true })`:不看查询串、不看 `this`。
 *     于是把查询串改成别的偏好(例如 `no-preference`),或把 `mm.call(view, q)` 改成裸调 `mm(q)` 都不红;
 *     而真浏览器里 `window.matchMedia` 脱离 `window` 调用会抛 `Illegal invocation`,被 `catch` 吞成 false ⇒
 *     reduced-motion 偏好静默失效,前庭敏感用户照样被面板动画晃到;
 *   · 卸载只断言「摘了哪三个事件名」,没断言**摘的是注册时的同一个函数**;摘错函数 ⇒ 卸载是空操作,监听泄漏;
 *     也没用真 `EventTarget` 走一遍「注册 → 取消 → 卸载 → 放行」;
 *   · `panelAnimAlpha` 只钉了进度 0 / 0.5 / 1 三点,缓动曲线(例如 smoothstep)在这三点上与线性重合,改了也不红;
 *   · 传 `undefined` 的 view(`null` 才有断言)会在 `try` 之外抛 TypeError,把启动打挂。
 *
 * 守住的是七条语义(括号里是玩家屏幕上会错成什么):
 *   1 用真 `EventTarget` 走一遍:三个手势被取消,点按 / 触摸 / 键盘 / 滚轮等一律不取消,卸载后全部放行(长按弹原生菜单 / 触摸被吞)
 *   2 注册的是导出的那同一个 `gestureHandler`,顺序固定;卸载摘的正是注册时的那一对(类型, 函数)(监听泄漏)
 *   3 目标没有 `removeEventListener` 时卸载不抛(可选方法)
 *   4 `gestureHandler` 只碰 `preventDefault`,不 `stopPropagation`(别的处理器收不到事件)
 *   5 `panelAnimAlpha`:0.25 / 0.75 两点按线性(0.5125 / 0.8375);全程单调不减且落在 [0.35, 1];坏进度(NaN / ±Infinity)仍是有限值
 *     且不低于最淡值;reduced-motion 对任何进度(含坏数)都恒为 1(面板整块消失 / 晃动)
 *   6 `prefersReducedMotion`:问的是 `(prefers-reduced-motion: reduce)` 且以 view 为 `this` 调用;`undefined` / `null` / 没有
 *     matchMedia / matchMedia 抛错 / 返回 null 一律 false 而不抛;返回值恒为布尔(前庭敏感用户的偏好失效)
 *   7 `matches` 为非布尔的假值(0 / 空串 / null / undefined / NaN)一律 false:缺失不能被当成「请求了减少动效」
 *
 * 读真实导出:全部来自 `ui/mobile_shell.ts`;目标是 Node 的真 `EventTarget` 与真 `Event`,不是手写假对象
 * (需要记录调用顺序的那几条才用记录型目标)。期望值一律是字面量,不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · `panelAnimAlpha(+Infinity, false)` 的具体值:源码的 `clamp01` 把非有限数一律归 0(得 0.35),而注释写「越界值夹到 [0,1]」,
 *     +Infinity 按注释应是 1。两种读法都合理,本判据只要求它是有限值且在 [0.35, 1] 内(见 cg4_findings.md);
 *   · `matches` 为非布尔真值(1、'true')时返回 true 还是 false:只要求返回布尔。
 *
 * 运行:`tsx tests/WS-FND-575-mobile-shell-contract.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  PANEL_ALPHA_MIN,
  SUPPRESSED_GESTURES,
  gestureHandler,
  panelAnimAlpha,
  prefersReducedMotion,
  suppressNativeGestures,
  type GestureTarget,
  type MediaView,
} from '../client/src/ui/mobile_shell.ts';

const THREE_GESTURES = ['contextmenu', 'selectstart', 'dragstart'] as const;
const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';

test('FND575-1 真 EventTarget 走一遍:三个手势被取消;其它输入事件一律不取消;卸载后全部放行', () => {
  const target = new EventTarget();
  const detach = suppressNativeGestures(target);
  const cancelled = (type: string): boolean => {
    const ev = new Event(type, { cancelable: true });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  for (const t of THREE_GESTURES) eq(cancelled(t), true, `${t} 被取消(长按不弹原生菜单 / 不选中文本 / 不拖拽)`);
  /* 抑制不许把正常输入也关掉:取消 touchmove / wheel / keydown 会让滚动与键盘失灵 */
  const innocents = [
    'click', 'dblclick', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
    'touchstart', 'touchmove', 'touchend', 'mousedown', 'keydown', 'keyup', 'wheel', 'scroll', 'resize', 'gesturestart',
  ];
  for (const t of innocents) eq(cancelled(t), false, `${t} 不许被取消`);
  detach();
  for (const t of THREE_GESTURES) eq(cancelled(t), false, `卸载后 ${t} 全部放行(摘的必须是注册时的那个函数)`);
  /* 卸载后可以再装:抑制是可逆的、没有留下全局状态 */
  const detach2 = suppressNativeGestures(target);
  eq(cancelled('contextmenu'), true, '重新注册后又生效');
  detach2();
  eq(cancelled('contextmenu'), false, '再卸载又放行');
});

test('FND575-2 注册的是导出的同一个 gestureHandler,顺序固定;卸载摘的正是注册时的那一对(类型, 函数)', () => {
  const added: Array<[string, unknown]> = [];
  const removed: Array<[string, unknown]> = [];
  const target: GestureTarget = {
    addEventListener(type, fn): void { added.push([type, fn]); },
    removeEventListener(type, fn): void { removed.push([type, fn]); },
  };
  const detach = suppressNativeGestures(target);
  eq(added.map((a) => a[0]), [...THREE_GESTURES], '按固定顺序注册三个事件');
  eq([...SUPPRESSED_GESTURES], [...THREE_GESTURES], '导出的清单与实际注册的一致(顺序即注册顺序)');
  ok(added.every(([, fn]) => fn === gestureHandler), '三个事件注册的都是导出的那一个 gestureHandler(唯一的处理器)');
  eq(removed.length, 0, '注册阶段不摘任何东西');
  detach();
  eq(removed.length, 3, '卸载摘三次');
  for (let i = 0; i < 3; i += 1) {
    eq(removed[i]![0], added[i]![0], `第 ${i} 次摘的事件类型 = 注册的事件类型`);
    ok(removed[i]![1] === added[i]![1], `第 ${i} 次摘的函数 = 注册时的那个函数(摘错函数 ⇒ 卸载是空操作)`);
  }
});

test('FND575-3 目标没有 removeEventListener(可选方法)时,卸载不抛', () => {
  let adds = 0;
  const bare: GestureTarget = { addEventListener(): void { adds += 1; } };
  const detach = suppressNativeGestures(bare);
  eq(adds, 3, '前提:三个事件照常注册');
  detach();
  detach();
  eq(adds, 3, '卸载(含重复卸载)不抛、也不再注册');
});

test('FND575-4 gestureHandler 只碰 preventDefault:不 stopPropagation / 不改 returnValue,别的处理器照常收到事件', () => {
  const touched: string[] = [];
  let prevented = 0;
  const ev = new Proxy(
    { preventDefault(): void { prevented += 1; } },
    { get(t, k, r): unknown { touched.push(String(k)); return Reflect.get(t, k, r); } },
  );
  const ret = gestureHandler(ev);
  eq(prevented, 1, 'preventDefault 恰好一次');
  eq(ret, undefined, '不返回值(返回 false 在部分浏览器里等价于再取消一次)');
  eq(touched, ['preventDefault'], '只读过 preventDefault 这一个成员');
  /* 真事件:同一目标上排在后面的监听器仍然收到(没有被 stopImmediatePropagation 掐掉) */
  const target = new EventTarget();
  suppressNativeGestures(target);
  let later = 0;
  target.addEventListener('contextmenu', () => { later += 1; });
  target.dispatchEvent(new Event('contextmenu', { cancelable: true }));
  eq(later, 1, '后注册的监听器照常触发');
});

test('FND575-5 panelAnimAlpha:0.25 / 0.75 按线性;单调不减且落在 [0.35, 1];坏进度是有限值;reduced-motion 恒 1', () => {
  near(panelAnimAlpha(0.25, false), 0.5125, 1e-9, '进度 0.25 ⇒ 0.35 + 0.65 × 0.25 = 0.5125(缓动曲线在 0 / 0.5 / 1 与线性重合,在这里才分得开)');
  near(panelAnimAlpha(0.75, false), 0.8375, 1e-9, '进度 0.75 ⇒ 0.35 + 0.65 × 0.75 = 0.8375');
  near(panelAnimAlpha(0.1, false), 0.415, 1e-9, '进度 0.1 ⇒ 0.415');
  near(panelAnimAlpha(1, false), 1, 1e-9, '进度 1 ⇒ 1');
  near(panelAnimAlpha(0, false), 0.35, 1e-9, '进度 0 ⇒ 0.35(面板从半透明浮现,不是从看不见开始)');

  let prev = -1;
  for (let i = 0; i <= 100; i += 1) {
    const a = panelAnimAlpha(i / 100, false);
    ok(a >= 0.35 - 1e-12 && a <= 1 + 1e-12, `进度 ${i / 100}:alpha ${a} 必须落在 [0.35, 1]`);
    ok(a >= prev - 1e-12, `进度 ${i / 100}:alpha ${a} 不得小于上一点 ${prev}(淡入不许回头)`);
    prev = a;
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1e9, 1e9, -0]) {
    const a = panelAnimAlpha(bad, false);
    ok(Number.isFinite(a), `进度 ${bad}:alpha 必须是有限值(NaN 会让 globalAlpha 失效、整块面板消失),实得 ${a}`);
    ok(a >= 0.35 - 1e-12 && a <= 1 + 1e-12, `进度 ${bad}:alpha ${a} 必须落在 [0.35, 1]`);
  }
  for (const p of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, 0, 0.3, 1, 9]) {
    eq(panelAnimAlpha(p, true), 1, `reduced-motion:进度 ${p} 也恒为 1(直接出现,没有淡入)`);
  }
  eq(PANEL_ALPHA_MIN, 0.35, '最淡值是设计档 0.35');
});

test('FND575-6 prefersReducedMotion:问的是 reduce 查询、以 view 为 this;缺失 / 抛错 / 返回 null 都是 false 且不抛;返回值恒为布尔', () => {
  const asked: string[] = [];
  const view: MediaView = {
    matchMedia(this: unknown, query: string): { matches: boolean } {
      /* 真浏览器里 window.matchMedia 脱离 window 调用会抛 Illegal invocation */
      if (this !== view) throw new TypeError('Illegal invocation');
      asked.push(query);
      return { matches: query === REDUCE_QUERY };
    },
  };
  eq(prefersReducedMotion(view), true, '问对了查询、以 view 为 this ⇒ true');
  eq(asked, [REDUCE_QUERY], '恰好问了一次,问的是 (prefers-reduced-motion: reduce)');

  /* 只有「别的偏好」为真的 view:不许当成 reduce */
  const other: MediaView = {
    matchMedia: (q: string) => ({ matches: q === '(prefers-reduced-motion: no-preference)' || q === '(prefers-color-scheme: dark)' }),
  };
  eq(prefersReducedMotion(other), false, '只有 no-preference / dark 为真 ⇒ 不是 reduce');

  eq(prefersReducedMotion(undefined), false, 'view 是 undefined ⇒ false(不抛;null 之外 undefined 也是「拿不到」)');
  eq(prefersReducedMotion(null), false, 'view 是 null ⇒ false');
  eq(prefersReducedMotion({}), false, '没有 matchMedia ⇒ false');
  eq(prefersReducedMotion({ matchMedia: 'nope' as unknown as MediaView['matchMedia'] }), false, 'matchMedia 不是函数 ⇒ false');
  eq(prefersReducedMotion({ matchMedia: (): never => { throw new Error('boom'); } }), false, 'matchMedia 抛错 ⇒ false(不把启动打挂)');
  eq(prefersReducedMotion({ matchMedia: () => null as unknown as { matches: boolean } }), false, 'matchMedia 返回 null ⇒ false');
  eq(prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false, 'matches 为 false ⇒ false');

  for (const m of [true, false, 1, 0, 'true', '', {}, null, undefined] as unknown[]) {
    const r = prefersReducedMotion({ matchMedia: () => ({ matches: m as boolean }) });
    eq(typeof r, 'boolean', `matches=${String(m)}:返回值必须是布尔(调用方拿它当开关,不是真假值)`);
  }
});

test('FND575-7 matches 为非布尔的假值(0 / 空串 / null / undefined / NaN)一律 false:缺失不能被当成请求了减少动效', () => {
  for (const m of [0, '', null, undefined, Number.NaN] as unknown[]) {
    eq(prefersReducedMotion({ matchMedia: () => ({ matches: m as boolean }) }), false, `matches=${String(m)} ⇒ false`);
  }
});

report('WS-FND-575');
