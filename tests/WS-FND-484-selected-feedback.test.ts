/**
 * WS-FND-484 · 选中态的可见反馈(G10 / V5 剩项:玩家点中一只怪 / Boss 之后,屏幕上要看得出「选的是它」)。
 *
 * ## 判什么
 *   1 怪头顶牌(`stage/nameplates.ts#planMobPlates`):选中的怪,牌名前加「◎ 」、强制画血条、排到最前、
 *     不受 14 格范围限制、候选上限 `MOB_PLATE_SCAN_MAX` 仍守;未选中(或选中的 id 无效)时输出与改前**逐字段相同**;
 *   2 HUD(`ui/game_hud.ts`):目标卡的名字、手持行在「选中 / 点放模式」下各有一句人话;
 *     不选中、不在点放模式时与改前逐字一致(WS-FND-278 钉着手持行的文字);
 *   3 接线:`game_hud.update` 里这两个纯函数各只调一次(注入验证:改回原写法,判据必须转红)。
 *
 * ## 为什么选中态走模块级读口,而不是 `planMobPlates` 的第四个参数
 * `three/boot.ts`(cbatch 车道占着,本车道不碰)每帧只调一次 `planMobPlates(wildlife, origin, posOf)`,
 * 三个参数的形状被 WS-FND-331 钉着;选中 id 只能经 `nameplates.ts` 的读口进去:`main.ts` 每 tick 写、`planMobPlates` 读。
 * 代价:模块级状态(单页面单会话,与 `main.ts` 的 `let` 同寿命);测试每条都先清掉,互不串味。
 *
 * 判据读源码时先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。
 */
import { readFileSync } from 'node:fs';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

interface Src { id: string; mobId: string; hp: number; maxHp: number; tameOwnerId: string }
interface Plate { id: string; text: string; hostile: boolean; ratio: number | null; dist: number }
type Pos = { x: number; y: number } | null;
interface NP {
  planMobPlates: (list: readonly Src[], origin: { x: number; y: number }, posOf: (id: string) => Pos) => Plate[];
  MOB_PLATE_RANGE: number;
  MOB_PLATE_BAR_NEAR: number;
  MOB_PLATE_SCAN_MAX: number;
  MOB_PLATE_SELECTED_PREFIX?: string;
  setSelectedMob?: (id: string | null) => void;
  selectedMob?: () => string | null;
}
interface HUD {
  TARGET_SELECTED_PREFIX?: string;
  targetNameOf?: (name: string, selected: boolean) => string;
  heldLineOf?: (name: string, placeMode: boolean) => string;
}

const NP_PATH = '../client/src/stage/nameplates.ts';
const HUD_PATH = '../client/src/ui/game_hud.ts';
const np = (await import(NP_PATH)) as unknown as NP;
const hud = (await import(HUD_PATH)) as unknown as HUD;
const hudRaw = readFileSync(new URL(HUD_PATH, import.meta.url), 'utf8');
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const hudCode = strip(hudRaw);

const MOB = MOB_BY_ID.has('mob_sheep') ? 'mob_sheep' : [...MOB_BY_ID.keys()][0]!;
const NAME = MOB_BY_ID.get(MOB)!.name;
const PREFIX = '◎ ';
const ORIGIN = { x: 0, y: 0 };
const BAD_TEXT = /undefined|NaN|Infinity|null/;

const src = (id: string, hp = 10, maxHp = 10): Src => ({ id, mobId: MOB, hp, maxHp, tameOwnerId: '' });
/** 怪沿 x 轴站在给定格距处;表里没有的 id 没有立牌(`posOf` 给 null)。 */
const posOfLine = (dists: Readonly<Record<string, number>>) => (id: string): Pos => (id in dists ? { x: dists[id]!, y: 0 } : null);
const plan = (list: readonly Src[], dists: Readonly<Record<string, number>>): Plate[] => np.planMobPlates(list, ORIGIN, posOfLine(dists));
/** 清选中:读口还不存在(改前)时不抛,让后面的断言去报红,而不是整套崩溃。 */
const clear = (): void => { np.setSelectedMob?.(null); };
const select = (id: string | null): void => {
  if (typeof np.setSelectedMob !== 'function') throw new Error('stage/nameplates.ts 没有导出 setSelectedMob(改前没有选中态)');
  np.setSelectedMob(id);
};
/** 同一只怪在未选中时的 hostile 读数:选中态不许改它(敌对与否由内容表定,不由选中定)。 */
const HOSTILE = (() => { clear(); return plan([src('h')], { h: 1 })[0]!.hostile; })();

test('FND484-1 导出:选中读口与前缀常量存在,前缀就是「◎ 」,与 HUD 那份一致', () => {
  clear();
  eq(np.MOB_PLATE_SELECTED_PREFIX, PREFIX, 'nameplates 的选中前缀');
  eq(typeof np.setSelectedMob, 'function', 'setSelectedMob');
  eq(typeof np.selectedMob, 'function', 'selectedMob');
  eq(hud.TARGET_SELECTED_PREFIX, PREFIX, 'game_hud 的选中前缀(两处各写一份是因为 ui 不 import stage 的牌规则;这条钉住两份同值)');
});

test('FND484-2 未选中:输出与改前逐字段相同(无前缀、血条规则不变、14 格外无牌)', () => {
  clear();
  const out = plan([src('a'), src('b'), src('far')], { a: 2, b: 12, far: 20 });
  eq(out, [
    { id: 'a', text: NAME, hostile: HOSTILE, ratio: 1, dist: 2 },
    { id: 'b', text: NAME, hostile: HOSTILE, ratio: null, dist: 12 },
  ], '近的满血怪画血条(≤8 格),12 格外的满血怪只有字;20 格外的没有牌');
});

test('FND484-3 选中:牌名前加「◎ 」,其余字段与未选中一致;别的怪不受影响', () => {
  select('a');
  const out = plan([src('a'), src('b')], { a: 2, b: 5 });
  eq(out, [
    { id: 'a', text: `${PREFIX}${NAME}`, hostile: HOSTILE, ratio: 1, dist: 2 },
    { id: 'b', text: NAME, hostile: HOSTILE, ratio: 1, dist: 5 },
  ], '只有 a 带前缀');
  clear();
});

test('FND484-4 选中:满血且远(超过 8 格)的怪也强制画血条;未选中的同款没有血条', () => {
  clear();
  eq(plan([src('c')], { c: 12 })[0]!.ratio, null, '前提:未选中、满血、12 格 ⇒ 无血条');
  select('c');
  eq(plan([src('c')], { c: 12 })[0]!.ratio, 1, '选中 ⇒ 画血条,满血为 1');
  eq(plan([src('c', 4, 10)], { c: 12 })[0]!.ratio, 0.4, '选中的受伤怪:比例照常');
  clear();
});

test('FND484-5 选中:排到最前,不论它比别的怪远多少', () => {
  select('b');
  eq(plan([src('a'), src('b')], { a: 2, b: 12 }).map((p) => p.id), ['b', 'a'], '远的 b 被选中 ⇒ 排第一');
  clear();
  eq(plan([src('a'), src('b')], { a: 2, b: 12 }).map((p) => p.id), ['a', 'b'], '取消选中后回到由近到远');
});

test('FND484-6 选中:超出 14 格仍给牌(玩家点中的怪走远了,牌不能凭空消失);未选中同位置无牌', () => {
  clear();
  eq(plan([src('far')], { far: 20 }), [], '前提:未选中、20 格 ⇒ 无牌');
  select('far');
  const out = plan([src('far')], { far: 20 });
  eq(out.length, 1, '选中 ⇒ 有牌');
  eq(out[0]!.text, `${PREFIX}${NAME}`, '带前缀');
  ok(np.MOB_PLATE_RANGE < 20, '前提:20 格确实在 MOB_PLATE_RANGE 之外');
  clear();
});

test('FND484-7 候选上限仍守:20 只近怪 + 1 只选中的 13.9 格怪 ⇒ 共 MOB_PLATE_SCAN_MAX 只,选中的排第一,被挤掉的是最远的那只', () => {
  const list: Src[] = [];
  const dists: Record<string, number> = { sel: 13.9 };
  for (let i = 0; i < 20; i++) {
    const id = `n${String(i).padStart(2, '0')}`;
    list.push(src(id));
    dists[id] = 1 + i * 0.1;
  }
  list.push(src('sel'));
  clear();
  const base = plan(list, dists).map((p) => p.id);
  eq(base.length, np.MOB_PLATE_SCAN_MAX, '前提:未选中时正好取满上限');
  ok(!base.includes('sel'), '前提:13.9 格那只在未选中时被近处的挤掉');
  select('sel');
  const out = plan(list, dists).map((p) => p.id);
  eq(out.length, np.MOB_PLATE_SCAN_MAX, '选中后总数不变(没有绕过上限)');
  eq(out[0], 'sel', '选中的排第一');
  eq(out.slice(1), base.slice(0, np.MOB_PLATE_SCAN_MAX - 1), '其余是最近的那几只,被挤掉的是未选中里最远的');
  clear();
});

test('FND484-8 选中的 id 无效 ⇒ 与未选中完全相同:不在册 / 已死 / 驯养的 / 没有立牌,各一条', () => {
  clear();
  const list = [src('a'), src('dead', 0, 10), src('pet'), src('ghost')];
  list[2]!.tameOwnerId = 'u1';
  const dists = { a: 3, dead: 3, pet: 3 };
  const baseline = plan(list, dists);
  eq(baseline.map((p) => p.id), ['a'], '前提:只有 a 出牌');
  for (const id of ['nobody', 'dead', 'pet', 'ghost']) {
    select(id);
    eq(plan(list, dists), baseline, `选中 ${id} ⇒ 输出与未选中逐字段相同`);
  }
  clear();
});

test('FND484-9 读口:读回写入的 id;null 与空串都算「没选」;不改入参', () => {
  clear();
  eq(np.selectedMob?.(), null, '清空后读回 null');
  select('x');
  eq(np.selectedMob?.(), 'x', '读回 x');
  select('');
  eq(np.selectedMob?.(), null, '空串 ⇒ null');
  select('y');
  select(null);
  eq(np.selectedMob?.(), null, 'null ⇒ null');
  const frozen = Object.freeze([Object.freeze(src('a')), Object.freeze(src('b'))]);
  select('b');
  const out = plan(frozen, { a: 2, b: 3 });
  eq(out.map((p) => p.id), ['b', 'a'], '冻结的入参也能算(不写入参)');
  clear();
});

test('FND484-10 HUD 纯函数:目标卡名 / 手持行;不选中、不点放时与改前逐字一致,且不漏出 undefined / NaN', () => {
  eq(hud.targetNameOf?.('小羊', false), '小羊', '未选中:名字原样');
  eq(hud.targetNameOf?.('小羊', true), `${PREFIX}小羊`, '选中:前缀 + 名字');
  eq(hud.heldLineOf?.('木板', false), '手持:木板', '不在点放模式:与改前同一写法(WS-FND-278 钉着)');
  eq(hud.heldLineOf?.('木板', true), '手持:木板(点地放置中)', '点放模式:一句人话');
  eq(hud.heldLineOf?.('木板·7881', true), '手持:木板·7881(点地放置中)', '同名奇物的后缀照留(WS-FND-278)');
  for (const s of [hud.targetNameOf?.('小羊', true), hud.heldLineOf?.('木板', true), hud.heldLineOf?.('木板', false)]) {
    ok(typeof s === 'string' && !BAD_TEXT.test(s), `「${String(s)}」不漏出 undefined / NaN / null`);
  }
});

test('FND484-11 接线:game_hud.update 里目标卡名与手持行各经这两个纯函数一次;视图类型声明了新字段;注入后判据转红', () => {
  const mustCall: ReadonlyArray<readonly [string, string]> = [
    ['目标卡名', 'els.targetName.textContent = targetNameOf(view.target.name, view.target.selected === true);'],
    ['手持行', 'heldLineOf(shownNames.get(view.heldItemId)!, view.placeMode === true)'],
  ];
  const detector = (c: string): boolean => mustCall.every(([, s]) => c.split(s).length - 1 === 1)
    && /selected\?: boolean/.test(c) && /placeMode\?: boolean/.test(c);
  ok(detector(hudCode), '源码里两处调用各恰好一次,且视图类型声明了 selected? / placeMode?');
  for (const [label, s] of mustCall) {
    ok(hudCode.includes(s), `前提:源码里有「${label}」那一句`);
    ok(!detector(hudCode.split(s).join('XX_removed_XX')), `注入(删掉「${label}」)后判据必须转红`);
  }
  ok(!detector(hudCode.replace('selected?: boolean', 'selectedX?: boolean')), '注入(视图类型漏声明 selected?)后判据必须转红');
});

report('WS-FND-484');
