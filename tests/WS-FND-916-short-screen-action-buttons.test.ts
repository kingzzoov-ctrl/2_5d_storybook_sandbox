/**
 * WS-FND-916:很矮的横屏上,右侧五个动作钮要整个在屏内、不压顶部按钮栏、同列不叠。
 *
 * 这几个钮原本按 bottom 摆,屏一矮,上面的钮就顶进顶栏甚至顶出屏幕,所以矮屏改按 top 摆。
 * 原来的偏移和钮高从源码读,不照抄量到的数。
 * 宽 480~559px、高 292~343px 时拆除钮另有一条样式(FND916-4、916-5)。
 * 没覆盖:屏宽不到 480px 时拆除钮仍按 game_hud 里的 bottom 摆;窄横屏那条离下沿不取 116px,
 * 是因为会压主线提示行(见 index.html 里的样式注释),提示行的位置这里没有钉。
 */
import { readFileSync } from 'node:fs';
import { eq, report, test } from '../shared/testing/harness.ts';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const HTML = read('client/index.html');
const HUD = read('client/src/ui/game_hud.ts');
const ACTIONS = read('client/src/ui/touch_actions.ts');

const num = (text: string, re: RegExp): number => {
  const hit = re.exec(text)?.[1];
  if (hit === undefined) throw new Error(`源码里读不到 ${re.source}`);
  return Number(hit);
};

/* 顶部按钮栏的下沿,手机尺寸下浏览器实量值。 */
const TOP_BAR_BOTTOM = 52;

const rule = /@media \(max-height: (\d+)px\) \{([\s\S]*?)\n  \}/.exec(HTML);
const LIMIT = Number(rule?.[1]);
const LINES = (rule?.[2] ?? '').split('\n');
const topOf = (selector: string): number =>
  num(LINES.find((line) => line.includes(selector)) ?? '', /top: calc\((\d+)px/);

const actionSize = num(ACTIONS.slice(ACTIONS.indexOf('const btnCss')), /;height:(\d+)px/);
const hudSize = num(HUD, /bottom:\$\{d\.bottom\}px;width:\d+px;height:(\d+)px/);
const dismantleSize = num(HUD.slice(HUD.indexOf("b.id = 'gh_dismantle'")), /(?<![-\w])height:(\d+)px/);

interface Button { name: string; column: 'inner' | 'edge'; h: number; bottom: number; top: number }
const BUTTONS: readonly Button[] = [
  { name: '合成', column: 'inner', h: actionSize,
    bottom: num(ACTIONS, /btnCss\(\d+, (\d+)\), layer, '合成'/), top: topOf('data-touch-action="craft"') },
  { name: '放置', column: 'inner', h: actionSize,
    bottom: num(ACTIONS, /btnCss\(\d+, (\d+)\), layer, '放置'/), top: topOf('data-touch-action="place"') },
  { name: '拾取', column: 'edge', h: hudSize,
    bottom: num(HUD, /text: '拾取', bottom: (\d+)/), top: topOf('data-action-key="f"') },
  { name: '采集', column: 'edge', h: hudSize,
    bottom: num(HUD, /text: '采集', bottom: (\d+)/), top: topOf('data-action-key="e"') },
  /* 拆除钮取宽屏(≥560px)那条样式的偏移。 */
  { name: '拆除', column: 'edge', h: dismantleSize,
    bottom: num(HTML, /#gh_dismantle \{ bottom: (\d+)px/), top: topOf('#gh_dismantle') },
];

/* 270 是实测机位里最矮的一档,LIMIT 是这条规则管到的最高一档。 */
test('FND916-1 矮屏上五个钮都在顶栏之下、屏幕之内', () => {
  const bad = [270, LIMIT].flatMap((height) => BUTTONS
    .filter((b) => b.top < TOP_BAR_BOTTOM || b.top + b.h > height)
    .map((b) => `${b.name}@${height}`));
  eq(bad, [], '顶进顶栏或掉出屏幕的钮');
});

test('FND916-2 同一列的钮互不重叠', () => {
  const bad = BUTTONS.flatMap((a, i) => BUTTONS.slice(i + 1)
    .filter((b) => a.column === b.column && a.top < b.top + b.h && b.top < a.top + a.h)
    .map((b) => `${a.name}×${b.name}`));
  eq(bad, [], '叠在一起的钮');
});

test('FND916-3 断点上方 1px 回到按 bottom 摆,也不顶进顶栏', () => {
  const bad = BUTTONS.filter((b) => LIMIT + 1 - b.bottom - b.h < TOP_BAR_BOTTOM).map((b) => b.name);
  eq(bad, [], '断点定低了');
});

/* 宽 480~559、高 292~343 这一档单独摆拆除钮。它按离屏幕下沿定位,所以最矮的 292px 上沿最靠上。
   样式取不到时两个数是 NaN,下面两条都会红。 */
const NARROW = /@media \(min-width: 480px\) and \(max-width: 559px\) and \(min-height: 292px\) and \(max-height: 343px\) \{\s*#gh_dismantle \{ right: calc\((\d+)px[^;]*; bottom: calc\((\d+)px/.exec(HTML);
const narrowRight = Number(NARROW?.[1]);
const narrowBottom = Number(NARROW?.[2]);

test('FND916-4 窄横屏上拆除钮的上沿不顶进顶部按钮栏', () => {
  eq(292 - narrowBottom - dismantleSize >= TOP_BAR_BOTTOM, true, '292px 高时仍在顶栏下面');
});

test('FND916-5 窄横屏上拆除钮让开右侧两列动作钮', () => {
  const innerRight = num(ACTIONS, /btnCss\((\d+), \d+\), layer, '合成'/);
  eq(narrowRight >= innerRight + actionSize, true, '拆除钮整个在内列左侧');
});

report('WS-FND-916');
