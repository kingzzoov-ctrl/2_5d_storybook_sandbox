/**
 * WS-FND-330 · G37:名牌层抬到主线行之上,但仍低于 HUD 根与各面板层(V7)。
 *
 * 修前:`#nameplates`(`three/boot.ts`)是 `z-index:15`,主线那一行(`ui/mainline_line.ts`)是 `z-index:19`,
 * 两者相交时 `elementFromPoint` 顶层是 `mainline_line`,NPC 名牌被盖(`lane/evid-g27` 自报,相交面积 76~1372.8 px²)。
 *
 * 修后的层序(整数层号下 19 与 20 之间没有空位,所以是「主线 18、名牌 19」):
 *   主线行 18 < 名牌 19 < HUD 根 20 = `#ui_overlay` 画布 20 < 合成 / 炼金 / 悬赏面板 22 < 摇杆 25 < 触屏按钮条 26。
 * 名牌不能再高:高过 20 就会盖住血条卡 / 目标卡 / 飘字 / 快捷栏 / 背包等画在 canvas 上的面板。
 *
 * 判据怎么取数(优先真 DOM,不拿源码文本糊弄):
 *   - 主线层:`createMainlineLine().mount(假根)` 之后读 DOM 节点上真写进去的 `style.cssText`(与 311 同一套假 DOM);
 *   - 名牌层:`boot()` 要 three + WebGL,node 里起不来,所以读 `boot.ts` 里 `nameplateLayer.style.cssText = …` 那一条赋值语句,
 *     赋的是字面量就从字面量取 `z-index`,赋的是 `stage/nameplates.ts` 的具名常量就从常量取(两种写法都认,判的是**数**不是写法);
 *   - 其余层(HUD 根 / `#ui_overlay` / 面板层 / 摇杆 / 按钮条):读各自源码里的层声明,不在本文件里再抄一份数字。
 * 没有 `elementFromPoint` 的真页面读数——那一条在真浏览器取证里量(见 findings),本套件只钉层序与注释。
 *
 * ⚠️ `harness.test()` 不等待 async 回调:async 的判据失败会变成进程末尾的未捕获 rejection、并被记成「通过」。
 * 所以本文件的 `test(...)` 回调全部同步,要动态加载的模块放在顶层 `await import`(写法同 311 的 `lineMod`)。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMainlineLine } from '../client/src/ui/mainline_line.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字 / 数字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* 变量路径:改前没有这个模块,tsc 不去解析它;运行期不存在 ⇒ 模块读不到,依赖它的判据红(而不是整个套件崩)。 */
const NAMEPLATES_PATH = '../client/src/stage/nameplates.ts';
const nameplatesMod: Record<string, unknown> | null =
  await import(NAMEPLATES_PATH).then((m) => m as Record<string, unknown>, () => null);

/* ───────────────────────── 假 DOM(沿用 311 的 FEl) ───────────────────────── */

class FEl {
  id = '';
  style: Record<string, string> = {};
  children: FEl[] = [];
  parentNode: FEl | null = null;
  attrs: Record<string, string> = {};
  textContent = '';
  appendChild(c: FEl): FEl { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: FEl): FEl { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
}
function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FEl() };
  try { return fn(); } finally { g.document = saved; }
}

/* ───────────────────────── 取数 ───────────────────────── */

function zOf(css: string, what: string): number {
  const m = /z-index:\s*(\d+)/.exec(css);
  ok(m !== null, `${what} 的样式里没有 z-index:${css}`);
  return Number(m![1]);
}

/** 主线行:真走 `mount` 建出 DOM,读节点上写进去的 cssText。 */
function mainlineZ(): number {
  return withDoc(() => {
    const root = new FEl();
    const line = createMainlineLine();
    line.mount(root as unknown as HTMLElement);
    const layer = root.children[0];
    ok(layer !== undefined, 'mount 之后根下没有主线层');
    return zOf(layer!.style.cssText ?? '', '主线层 #mainline_layer');
  });
}

/** 名牌层:读 boot.ts 里那条赋值语句;字面量直接取,具名常量去 `stage/nameplates.ts` 取。 */
function nameplateLayer(): { css: string; z: number; form: string } {
  const boot = src('client/src/three/boot.ts');
  const at = boot.indexOf('nameplateLayer.style.cssText =');
  ok(at >= 0, 'boot.ts 里找不到 nameplateLayer.style.cssText 赋值');
  const line = boot.slice(at, boot.indexOf('\n', at));
  if (/z-index:\s*\d+/.test(line)) return { css: line, z: zOf(line, '名牌层(字面量)'), form: '字面量' };
  const id = /nameplateLayer\.style\.cssText\s*=\s*([A-Za-z_$][\w$]*)\s*;/.exec(line);
  ok(id !== null, `名牌层样式既不是带 z-index 的字面量也不是具名常量:${line}`);
  ok(nameplatesMod !== null, 'stage/nameplates.ts 不存在');
  const css = nameplatesMod![id![1]!];
  ok(typeof css === 'string', `stage/nameplates.ts 没有导出字符串常量 ${id![1]}`);
  return { css: css as string, z: zOf(css as string, `名牌层(常量 ${id![1]})`), form: `常量 ${id![1]}` };
}

/** 其余层:读各自源码里的层声明(`const S_ROOT / S_LAYER = '…z-index:N…'`,或 `#ui_overlay` 画布的 cssText)。 */
const OTHER_LAYERS: readonly { name: string; file: string; re: RegExp }[] = [
  { name: 'HUD 根 #gamehud', file: 'client/src/ui/game_hud.ts', re: /const S_ROOT = '[^']*z-index:(\d+)/ },
  { name: '#ui_overlay 画布(背包 / 配方等 canvas 面板)', file: 'client/src/three/ui_binding.ts', re: /this\.canvas\.style\.cssText = '[^']*z-index:(\d+)/ },
  { name: '触屏合成 / 放置面板', file: 'client/src/ui/touch_actions.ts', re: /const S_ROOT = '[^']*z-index:(\d+)/ },
  { name: '悬赏面板', file: 'client/src/ui/bounty_panel.ts', re: /const S_LAYER = '[^']*z-index:(\d+)/ },
  { name: '炼金面板', file: 'client/src/ui/alchemy_panel.ts', re: /const S_LAYER = '[^']*z-index:(\d+)/ },
  { name: '摇杆层', file: 'client/src/ui/joystick_ui.ts', re: /const S_LAYER = '[^']*z-index:(\d+)/ },
  { name: '触屏按钮条', file: 'client/src/ui/touch_bar.ts', re: /const S_LAYER = '[^']*z-index:(\d+)/ },
];
function otherZ(l: { name: string; file: string; re: RegExp }): number {
  const m = l.re.exec(src(l.file));
  ok(m !== null, `${l.name}:在 ${l.file} 里没读到层声明(声明写法变了就改这里的正则,别删这条判据)`);
  return Number(m![1]);
}

/* ───────────────────────── 判据 ───────────────────────── */

test('FND330-1 G37 核心:名牌层 z-index 高于主线行(相交时名牌在上)', () => {
  const np = nameplateLayer();
  const main = mainlineZ();
  ok(np.z > main, `名牌层 ${np.z}(${np.form})必须高于主线层 ${main},否则相交处 elementFromPoint 顶层仍是 mainline_line、NPC 名牌被盖`);
});

test('FND330-2 名牌层仍低于 HUD 根 / #ui_overlay / 面板层 / 摇杆 / 按钮条(只高过主线行,不盖别的东西)', () => {
  const np = nameplateLayer();
  for (const l of OTHER_LAYERS) {
    const z = otherZ(l);
    ok(np.z < z, `名牌层 ${np.z} 必须低于 ${l.name}(${z}):名牌盖住它就是回归(血条卡 / 面板 / 按钮被名字压住)`);
  }
});

test('FND330-3 主线行仍低于 HUD 根与各面板层(面板打开时盖住主线行,不是它盖住面板)', () => {
  const main = mainlineZ();
  for (const l of OTHER_LAYERS) {
    const z = otherZ(l);
    ok(main < z, `主线层 ${main} 必须低于 ${l.name}(${z})`);
  }
});

test('FND330-4 名牌层改了层号没带坏别的:整层固定定位、铺满、不吃指针、裁切', () => {
  const { css } = nameplateLayer();
  ok(/position:fixed/.test(css), '名牌层必须 position:fixed');
  ok(/inset:0/.test(css), '名牌层必须 inset:0(铺满视口,标签按屏幕像素定位)');
  ok(/pointer-events:none/.test(css), '名牌层必须 pointer-events:none(摇杆起手 / 按钮命中不受影响)');
  ok(/overflow:hidden/.test(css), '名牌层必须 overflow:hidden(夹屏之外的半个字不外溢)');
});

test('FND330-5 boot.ts 里名牌层的样式只在创建处写一次(后面没有别处把 z-index 改回去)', () => {
  const code = strip(src('client/src/three/boot.ts'));
  eq(count(code, 'nameplateLayer.style'), 1, 'nameplateLayer.style 恰好 1 处(创建时的 cssText);再有第二处就是有人在运行期改层号');
  ok(!/nameplateLayer\.style\.zIndex|nameplateLayer\.style\.setProperty\(\s*'z-index'/.test(code), '不许用 zIndex / setProperty 另改名牌层的层号');
});

test('FND330-6 注释与现实一致:不再留着「主线层 19」「名牌(层 15)被盖」的旧说法', () => {
  const line = src('client/src/ui/mainline_line.ts');
  const boot = src('client/src/three/boot.ts');
  ok(!/z-index:\s*19/.test(line), 'mainline_line.ts 里不许再出现 z-index:19(层号已改,注释与代码都要改)');
  ok(!/名牌\s*\(\s*层\s*15\s*\)/.test(line), 'mainline_line.ts 不许再写「NPC 名牌(层 15)与本行相交时被本行盖住」');
  ok(/G37/.test(line), 'mainline_line.ts 头注释要写明这一条是 G37 / 名牌现在在本行之上(留下为什么是 18)');
  ok(!/z-index:\s*15/.test(boot), 'boot.ts 里不许再出现 z-index:15');
});

report('WS-FND-330');
