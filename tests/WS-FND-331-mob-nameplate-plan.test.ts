/**
 * WS-FND-331 · 怪头顶名字 + 一条小血条(V4 / V7 客户端画面车道)。
 *
 * 修前:`boot.ts#updateNameplates` 只给「你」、NPC、其他玩家画名牌;怪没有头顶名牌也没有血条,
 * 玩家只能靠 HUD 目标卡(`main.ts` 的 `nearestWildlife`,10 格内最近一只)看怪的血。
 *
 * 修后:纯模块 `client/src/stage/nameplates.ts` 的 `planMobPlates(...)` 决定「画谁、画什么字、血条多满」,
 * `boot.ts` 把它的结果并进**同一个**名牌队列(「你」先摆、防重叠、夹进屏幕、快捷栏下沿不画)。本套件守两半:
 *   1-9   纯函数(范围 / 封顶 / 最近优先 / 敌对分类 / 宠物与死怪不画 / 血条何时出现与多满 / 配色与 HUD 同源);
 *   10-13 boot.ts 接线(源码文本,先去注释再判):走同一队列、不另起摆放、不碰 Boss、封顶按「真画出来的」算。
 *
 * 取舍(都是我定的、没有手册依据,findings 里标「待裁」):范围 14 格、最多画 6 个、血条在「受伤或 8 格内」出现、
 * 淘气 / 宝箱怪按非敌对画(服务端 `mobs/behaviors.ts#isHostile` 只认 HOSTILE / HOSTILE_ELITE)。
 *
 * ⚠️ `harness.test()` 不等待 async 回调(async 的失败会变成未捕获 rejection、并被记成通过),所以本文件的回调全部同步;
 * 要动态加载的模块放顶层 `await import`(改前没有这个文件 ⇒ 读不到时每条判据各自红,而不是整个套件崩)。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { hpRatio } from '../client/src/ui/game_hud.ts';

type NP = typeof import('../client/src/stage/nameplates.ts');
const NP_PATH = '../client/src/stage/nameplates.ts';
const npMod: NP | null = await import(NP_PATH).then((m) => m as NP, () => null);
function need(): NP {
  if (npMod === null) throw new Error('client/src/stage/nameplates.ts 不存在(改前代码没有这个文件)');
  return npMod;
}

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

/* ───────────────────────── 夹具 ───────────────────────── */

interface W { id: string; mobId: string; hp: number; maxHp: number; tameOwnerId: string }
const w = (id: string, mobId: string, hp = 30, maxHp = 30, tameOwnerId = ''): W => ({ id, mobId, hp, maxHp, tameOwnerId });
/** 位置表:`id → 离玩家的距离`(玩家在原点,怪放在 x 轴上)。 */
const posTable = (d: Record<string, number>) => (id: string): { x: number; y: number } | null =>
  (id in d ? { x: d[id]!, y: 0 } : null);
const ORIGIN = { x: 0, y: 0 };

/* ───────────────────────── 纯函数 ───────────────────────── */

test('FND331-1 常量:范围 / 近距 / 封顶(期望值写字面量,不从实现取)', () => {
  const m = need();
  eq([m.MOB_PLATE_RANGE, m.MOB_PLATE_BAR_NEAR, m.MOB_PLATE_MAX, m.MOB_PLATE_SCAN_MAX], [14, 8, 6, 12],
    '范围 14 格 / 血条近距 8 格 / 画出来最多 6 个 / 每帧最多投影 12 个');
  ok(m.MOB_PLATE_MAX <= m.MOB_PLATE_SCAN_MAX, '画出来的上限不能超过每帧扫描上限');
});

test('FND331-2 名字取内容表中文名;敌对 = HOSTILE / HOSTILE_ELITE(与服务端 isHostile 同口径);未知 mobId 退回 mobId 且不敌对', () => {
  const m = need();
  const hostile = new Set<string>();
  for (const [id, def] of MOB_BY_ID) {
    const plates = m.planMobPlates([w('x', id)], ORIGIN, posTable({ x: 1 }));
    eq(plates.length, 1, `${id} 应画 1 个牌`);
    eq(plates[0]!.text, def.name, `${id} 的字取内容表名`);
    const want = def.behavior === 'HOSTILE' || def.behavior === 'HOSTILE_ELITE';
    eq(plates[0]!.hostile, want, `${id}(${def.behavior})敌对分类`);
    if (want) hostile.add(id);
  }
  eq(hostile.size, 11, '内容表 24 种怪里 8 HOSTILE + 3 HOSTILE_ELITE = 11 种敌对');
  const unk = m.planMobPlates([w('x', 'mob_not_in_table')], ORIGIN, posTable({ x: 1 }));
  eq([unk[0]!.text, unk[0]!.hostile], ['mob_not_in_table', false], '未知 mobId:字退回 mobId、按非敌对画');
});

test('FND331-3 范围:14 格内(含 14)画,超过不画;坏坐标 / 没有立牌(位置表给 null)不画', () => {
  const m = need();
  const list = [w('in', 'mob_boar'), w('edge', 'mob_boar'), w('out', 'mob_boar'), w('nan', 'mob_boar'), w('nosprite', 'mob_boar')];
  const pos = (id: string): { x: number; y: number } | null =>
    id === 'in' ? { x: 13.9, y: 0 } : id === 'edge' ? { x: 14, y: 0 } : id === 'out' ? { x: 14.1, y: 0 }
      : id === 'nan' ? { x: Number.NaN, y: 0 } : null;
  eq(m.planMobPlates(list, ORIGIN, pos).map((p) => p.id).sort(), ['edge', 'in'], '只剩 14 格内的两只');
  /* 距离是二维的:(10,10) 距 14.14 > 14 ⇒ 不画;(9,9) 距 12.73 ⇒ 画。 */
  const diag = m.planMobPlates([w('a', 'mob_boar'), w('b', 'mob_boar')], ORIGIN,
    (id) => (id === 'a' ? { x: 10, y: 10 } : { x: 9, y: 9 }));
  eq(diag.map((p) => p.id), ['b'], '距离按欧氏距离算(不是 x / y 各自比)');
});

test('FND331-4 封顶 + 最近优先:怪很多时每帧只留最近的 MOB_PLATE_SCAN_MAX 个,由近到远;同距离按 id 排(逐帧稳定)', () => {
  const m = need();
  const many: W[] = [];
  const d: Record<string, number> = {};
  for (let i = 0; i < 300; i += 1) { many.push(w(`m${i}`, 'mob_boar')); d[`m${i}`] = 1 + (i * 37) % 13; }
  const out = m.planMobPlates(many, ORIGIN, posTable(d));
  eq(out.length, m.MOB_PLATE_SCAN_MAX, '300 只怪只留扫描上限个');
  for (let i = 1; i < out.length; i += 1) ok(out[i - 1]!.dist <= out[i]!.dist, '由近到远');
  const keptMax = Math.max(...out.map((p) => p.dist));
  const dropped = many.filter((x) => !out.some((p) => p.id === x.id));
  ok(dropped.every((x) => d[x.id]! >= keptMax), '被丢掉的都不比留下的更近');
  const tie = m.planMobPlates([w('b', 'mob_boar'), w('a', 'mob_boar'), w('c', 'mob_boar')], ORIGIN, posTable({ a: 5, b: 5, c: 5 }));
  eq(tie.map((p) => p.id), ['a', 'b', 'c'], '同距离按 id 升序(不随输入顺序抖)');
  const rev = m.planMobPlates([w('c', 'mob_boar'), w('a', 'mob_boar'), w('b', 'mob_boar')], ORIGIN, posTable({ a: 5, b: 5, c: 5 }));
  eq(rev.map((p) => p.id), ['a', 'b', 'c'], '输入倒序结果相同');
  eq(m.planMobPlates([], ORIGIN, posTable({})), [], '空表 ⇒ 空');
});

test('FND331-5 已驯养的(tameOwnerId 非空,立牌键是 pet:)与已死的(hp <= 0)不画;maxHp 坏了仍画名字、不画血条', () => {
  const m = need();
  const out = m.planMobPlates([
    w('wild', 'mob_sheep'), w('pet', 'mob_sheep', 10, 10, 'u1'), w('dead', 'mob_boar', 0, 30), w('negative', 'mob_boar', -5, 30),
    w('badmax', 'mob_boar', 10, 0), w('nanhp', 'mob_boar', Number.NaN, 30),
  ], ORIGIN, posTable({ wild: 2, pet: 2, dead: 2, negative: 2, badmax: 2, nanhp: 2 }));
  eq(out.map((p) => p.id).sort(), ['badmax', 'wild'], '野怪与 maxHp 坏的画;宠物 / 死怪 / 坏血量不画');
  eq(out.find((p) => p.id === 'badmax')!.ratio, null, 'maxHp <= 0 ⇒ 不画血条(不除零、不画满)');
});

test('FND331-6 血条何时出现:受伤(hp < maxHp)任何距离都出现;满血只在 MOB_PLATE_BAR_NEAR 格内出现;远处满血只画名字', () => {
  const m = need();
  const r = (id: string, hp: number, dist: number): number | null =>
    m.planMobPlates([w(id, 'mob_boar', hp, 30)], ORIGIN, posTable({ [id]: dist }))[0]!.ratio;
  eq(r('a', 30, 13), null, '满血 + 13 格(远)⇒ 没有血条');
  eq(r('b', 30, 8.1), null, '满血 + 8.1 格 ⇒ 没有血条');
  eq(r('c', 30, 8), 1, '满血 + 8 格(含)⇒ 满条');
  eq(r('d', 30, 2), 1, '满血 + 2 格 ⇒ 满条');
  ok(r('e', 29, 13)! < 1, '受伤 + 13 格 ⇒ 有血条且不满');
  ok(r('f', 1, 13)! > 0, '1 点血也要有一小截(不被舍成 0 宽)');
});

test('FND331-7 血条比例:方向对(血越少越短)、与 HUD 的 hpRatio 逐点同值、夹在 [0,1]', () => {
  const m = need();
  ok(m.mobHpRatio(10, 30) < m.mobHpRatio(20, 30), '血少的条更短(比例方向没反)');
  for (const [hp, mx] of [[30, 30], [15, 30], [1, 30], [0, 30], [45, 30], [-3, 30], [10, 0], [10, -5], [Number.NaN, 30], [Number.POSITIVE_INFINITY, 30]] as const) {
    eq(m.mobHpRatio(hp, mx), hpRatio(hp, mx), `mobHpRatio(${hp}, ${mx}) 与 ui/game_hud.hpRatio 同值(两份口径不许漂)`);
  }
  const out = m.planMobPlates([w('x', 'mob_boar', 15, 30)], ORIGIN, posTable({ x: 3 }));
  eq(out[0]!.ratio, 0.5, '15/30 ⇒ 0.5');
});

test('FND331-8 样式同一家族:字色 / 底色与 me / npc 牌一致,敌对与友好的边框不同且不撞 me / player / npc 的边框', () => {
  const m = need();
  const boot = src('client/src/three/boot.ts');
  const borderOf = (css: string): string => /border-color:(#[0-9a-fA-F]{3,8})/.exec(css)?.[1] ?? '';
  for (const [name, css] of [['hostile', m.MOB_PLATE_STYLE.hostile], ['calm', m.MOB_PLATE_STYLE.calm]] as const) {
    ok(/color:#fff8ec/.test(css), `${name} 字色与 me / npc 牌同为 #fff8ec`);
    ok(/background:rgba\(62,39,35,\.78\)/.test(css), `${name} 底色与 me / npc 牌同为 rgba(62,39,35,.78)`);
    ok(borderOf(css) !== '', `${name} 有边框色`);
  }
  const used = ['#ffd166', '#9bd3ff', '#f6d9a8']; /* me / player / npc(boot.ts NAMEPLATE_STYLE)*/
  for (const c of used) ok(boot.includes(`border-color:${c};`), `前提:boot.ts 的 NAMEPLATE_STYLE 里确有 ${c}`);
  const bh = borderOf(m.MOB_PLATE_STYLE.hostile);
  const bc = borderOf(m.MOB_PLATE_STYLE.calm);
  ok(bh !== bc, '敌对与友好边框不同(一眼分得出)');
  ok(!used.includes(bh) && !used.includes(bc), '怪牌边框不与 me / player / npc 撞色');
});

test('FND331-9 血条配色与 HUD 同源:轨道 rgba(0,0,0,.35)(game_hud 的 S_BAR),填充 #ffb347(目标卡的怪血条)', () => {
  const m = need();
  const hud = src('client/src/ui/game_hud.ts');
  ok(/const S_BAR = '[^']*background:rgba\(0,0,0,\.35\)/.test(hud), '前提:HUD 的 S_BAR 轨道色是 rgba(0,0,0,.35)');
  ok(/targetFill = mk\('[^']*background:#ffb347/.test(hud), '前提:HUD 目标卡的填充色是 #ffb347');
  ok(m.MOB_PLATE_BAR_TRACK_CSS.includes('background:rgba(0,0,0,.35)'), '怪牌血条轨道色与 HUD 一致');
  ok(m.MOB_PLATE_BAR_FILL_CSS.includes('background:#ffb347'), '怪牌血条填充色与 HUD 目标卡一致');
});

/* ───────────────────────── boot.ts 接线(源码文本,先去注释再判) ───────────────────────── */

const bootCode = (): string => strip(src('client/src/three/boot.ts'));
/** `updateNameplates` 里「怪」那一段:从 `planMobPlates(` 到统一排序的 `nameplateQueue.sort(`。 */
function mobRegion(): string {
  const code = bootCode();
  const a = code.indexOf('planMobPlates(');
  const b = code.indexOf('nameplateQueue.sort(');
  ok(a >= 0, 'boot.ts 没有调用 planMobPlates(怪还是没有头顶名牌)');
  ok(b > a, 'planMobPlates 的调用必须在统一排序 nameplateQueue.sort 之前(并进同一个队列)');
  return code.slice(a, b);
}

test('FND331-10 boot.ts 从 stage/nameplates.ts 取纯函数;只调用一次;怪牌走 placeNameplate(同一队列),不另建 DOM / 不另起摆放', () => {
  const code = bootCode();
  ok(/from '\.\.\/stage\/nameplates\.ts'/.test(code), 'boot.ts 要 import ../stage/nameplates.ts');
  eq(code.split('planMobPlates(').length - 1, 1, 'planMobPlates 每帧只调一次');
  const region = mobRegion();
  ok(region.includes('placeNameplate('), '怪牌必须走 placeNameplate(防重叠 / 夹屏 / 快捷栏下沿都在它之后的统一队列里)');
  ok(!/createElement|appendChild/.test(region), '怪那一段不许自己建 DOM(元素由 placeNameplate 建)');
  eq(code.split('nameplateQueue.sort(').length - 1, 1, '统一排序只有一处(没有另起一套摆放)');
  eq(code.split('translate(-50%,-100%)').length - 1, 1, '最终定位只有一处(没有另起一套摆放)');
});

test('FND331-11 不碰 Boss:怪那一段只认 mob: 立牌键,不读 bossSprites / boss: 键(Boss 另有 boss_hud 血条)', () => {
  const region = mobRegion();
  ok(/`mob:\$\{/.test(region) || /'mob:'/.test(region), '怪那一段按 mob: 前缀取立牌');
  ok(!/bossSprites|'boss:|`boss:/.test(region), '怪那一段不许碰 Boss 的立牌表 / 键');
});

test('FND331-12 封顶按「真画出来的」算:placeNameplate 返回是否进了队列,怪那一段数到 MOB_PLATE_MAX 就停', () => {
  const code = bootCode();
  ok(/const placeNameplate = \([^)]*\)\s*:\s*boolean\s*=>/.test(code), 'placeNameplate 要返回 boolean(画没画出来)');
  const region = mobRegion();
  ok(region.includes('MOB_PLATE_MAX'), '怪那一段要引用 MOB_PLATE_MAX');
  ok(/break/.test(region), '到上限要 break(不是画完再裁)');
});

test('FND331-13 既有语义没丢:「你」先摆(排序里 me 在前)、落在快捷栏后面的不画、层号常量取自 stage/nameplates.ts', () => {
  const code = bootCode();
  ok(/nameplateQueue\.sort\(\(a, b\) => Number\(b\.me\) - Number\(a\.me\)\)/.test(code), '「你」先摆的排序还在');
  eq(code.split('y > nameplateBottomLimit').length - 1, 1, '快捷栏下沿判断仍只有一处(在 placeNameplate 里,怪也经过它)');
  ok(/nameplateLayer\.style\.cssText = NAMEPLATE_LAYER_CSS;/.test(code), '名牌层样式取自具名常量 NAMEPLATE_LAYER_CSS');
});

test('FND331-14 玩家立牌没摆好(权威没到,playerMarker 不可见)时不画怪牌:planMobPlates 的调用被 playerMarker.visible 守着', () => {
  const code = bootCode();
  const at = code.indexOf('planMobPlates(');
  ok(at >= 0, 'boot.ts 没有调用 planMobPlates');
  /* 调用前面最近的一个 if 就是 playerMarker.visible:此时 playerMarker.position 只是默认值,拿它算距离会把整张图的怪都标错。 */
  const head = code.slice(Math.max(0, at - 160), at);
  ok(/if \(playerMarker\.visible\) \{[^}]*$/.test(head), `planMobPlates 调用必须在 if (playerMarker.visible) { 里:${head}`);
});

test('FND331-15 摘牌时一并清怪牌的子元素索引(nameplateParts),DOM 与索引表不分叉', () => {
  const code = bootCode();
  const at = code.indexOf('nameplates.delete(key);');
  ok(at >= 0, 'boot.ts 里找不到摘牌处的 nameplates.delete(key)');
  eq(code.split('nameplates.delete(key);').length - 1, 1, '摘牌处只有一处');
  ok(code.slice(at, at + 80).includes('nameplateParts.delete(key);'), '摘牌处紧跟 nameplateParts.delete(key)(否则怪死了 / 走远了索引表只增不减)');
});

test('FND331-16 立牌不可见的怪不参与距离计算:mobPlatePosOf 对 undefined 或 !sp.visible 都回 null', () => {
  const code = bootCode();
  const at = code.indexOf('const mobPlatePosOf');
  ok(at >= 0, 'boot.ts 里找不到 mobPlatePosOf');
  const body = code.slice(at, code.indexOf('};', at));
  ok(/if \(sp === undefined \|\| !sp\.visible\) return null;/.test(body), `mobPlatePosOf 必须在立牌缺失或不可见时返回 null:${body}`);
  ok(body.includes('`mob:${id}`'), '只按 mob: 键取立牌');
});

report('WS-FND-331');
