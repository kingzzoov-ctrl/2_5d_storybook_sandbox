/**
 * WS-FND-483 · 「攻」指定目标:选中优先、失效回落(G10 / V5 剩项:点「攻」打的是离玩家最近的怪,不是玩家点的那只)。
 *
 * 纯逻辑在 `client/src/stage/boss_places.ts#resolveSelection`:给「选中的目标 id + 快照里的怪 + Boss 站位 + 玩家位置」,
 * 回答三种结局之一:没选中(照旧打最近)/ 选中仍有效(打它)/ 选中失效(回落最近,并带一句人话)。
 * 守三件事:
 *   1 选中有效时,返回的目标就是选中的那只,哪怕别的怪更近;距离按真实欧氏距离,含边界(与 `pickAttackTarget` 同口径);
 *   2 选中失效的三种原因(不在快照里 / 血量归零 / 离得太远)各一句不同的话,点名目标,不漏 undefined / NaN;
 *   3 没选中时与基线逐项相同:返回 `none`,调用方走原来的 `pickAttackTarget`。
 *
 * 改前(基线):`resolveSelection` 不存在 ⇒ 本套件红(顶层动态 import 收集,红成 ✗ 行而不是崩溃)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-483-selected-target.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { BOSS_BY_ID } from '../shared/constants/bosses.ts';
import { BOSS_TARGET_RANGE, pickAttackTarget, type BossPlaceWire } from '../client/src/stage/boss_places.ts';
import { describeAttackSent } from '../client/src/net/attack_feedback.ts';

interface Mob { id: string; x: number; y: number; hp: number }
interface Target { id: string; d: number; boss: boolean }
type Verdict = { kind: 'none' } | { kind: 'keep'; target: Target } | { kind: 'drop'; reason: string };
interface Api {
  resolveSelection?: (sel: string | null, mobs: readonly Mob[], bosses: readonly BossPlaceWire[], from: { x: number; y: number }, range?: number) => Verdict;
  targetLabelOf?: (id: string) => string;
}
const api: Api = await import('../client/src/stage/boss_places.ts').then((m) => m as Api);
const resolve = (sel: string | null, mobs: readonly Mob[], bosses: readonly BossPlaceWire[], from = FROM): Verdict => {
  if (api.resolveSelection === undefined) throw new Error('boss_places.ts 没有导出 resolveSelection(改前代码没有指定目标)');
  return api.resolveSelection(sel, mobs, bosses, from);
};

const FROM = { x: 10, y: 10 };
const SHEEP = MOB_BY_ID.get('mob_sheep')!.name;
const JELLY = BOSS_BY_ID.get('boss_jelly_king')!.name;
const mob = (id: string, x: number, y: number, hp = 20): Mob => ({ id, x, y, hp });
const boss = (bossId: string, x: number, y: number): BossPlaceWire => ({ bossId, x, y });
const dropReason = (v: Verdict): string => (v.kind === 'drop' ? v.reason : '');
const BAD_TEXT = /undefined|NaN|Infinity|null/;

test('FND483-1 没选中 ⇒ none(调用方照旧走 pickAttackTarget,与基线逐项相同)', () => {
  eq(resolve(null, [mob('mob_sheep#1', 12, 10)], []), { kind: 'none' }, '选中为 null');
  eq(resolve(null, [], []), { kind: 'none' }, '没怪也没选中');
  /* 对照:基线选择器对同一份输入的结局没被改动(它仍打最近的小怪)。 */
  eq(pickAttackTarget({ id: 'mob_sheep#1', d: 2 }, [], FROM), { id: 'mob_sheep#1', d: 2, boss: false }, '基线 pickAttackTarget 不变');
});

test('FND483-2 选中的小怪有效 ⇒ 打它,哪怕别的怪更近(距离是到玩家的欧氏距离)', () => {
  const mobs = [mob('mob_sheep#1', 15, 10), mob('mob_sheep#2', 11, 10)];
  eq(resolve('mob_sheep#1', mobs, []), { kind: 'keep', target: { id: 'mob_sheep#1', d: 5, boss: false } }, '选中较远的 #1');
  eq(resolve('mob_sheep#2', mobs, []), { kind: 'keep', target: { id: 'mob_sheep#2', d: 1, boss: false } }, '选中较近的 #2');
  const diag = resolve('mob_sheep#1', [mob('mob_sheep#1', 13, 14)], []);
  eq(diag.kind === 'keep' ? diag.target.d : -1, 5, '斜向 hypot(3,4) = 5,不是 x / y 各自比');
});

test('FND483-3 选中的 Boss 有效 ⇒ 打它(id 带 boss: 前缀、boss 标记为真),哪怕有更近的小怪', () => {
  const v = resolve('boss:boss_jelly_king', [mob('mob_sheep#1', 11, 10)], [boss('boss_jelly_king', 20, 10)]);
  eq(v, { kind: 'keep', target: { id: 'boss:boss_jelly_king', d: 10, boss: true } }, '选 Boss');
  /* 多只 Boss:只认被选中的那只,不取最近的。 */
  const two = resolve('boss:boss_jelly_king', [], [boss('boss_other', 11, 10), boss('boss_jelly_king', 25, 10)]);
  eq(two.kind === 'keep' ? two.target.id : '', 'boss:boss_jelly_king', '两只 Boss 时认选中的那只');
});

test('FND483-4 失效一:不在快照里(小怪 / Boss)⇒ drop,理由点名且说「不在了」', () => {
  const gone = resolve('mob_sheep#9', [mob('mob_sheep#1', 12, 10)], []);
  eq(gone.kind, 'drop', '小怪不在快照里');
  ok(dropReason(gone).includes(SHEEP), `点名「${SHEEP}」(实得「${dropReason(gone)}」)`);
  ok(dropReason(gone).includes('不在了'), `说「不在了」(实得「${dropReason(gone)}」)`);
  const bossGone = resolve('boss:boss_jelly_king', [], []);
  eq(bossGone.kind, 'drop', 'Boss 不在站位表里');
  ok(dropReason(bossGone).includes(JELLY) && dropReason(bossGone).includes('不在了'), `Boss 同理(实得「${dropReason(bossGone)}」)`);
});

test('FND483-5 失效二:血量归零(快照里还有一行但已死)⇒ drop,与「不在了」同一句', () => {
  const dead = resolve('mob_sheep#1', [mob('mob_sheep#1', 12, 10, 0)], []);
  eq(dead.kind, 'drop', 'hp = 0');
  eq(dropReason(dead), dropReason(resolve('mob_sheep#9', [], [])), '与「不在了」同一句(玩家眼里它都是「没了」)');
  eq(resolve('mob_sheep#1', [mob('mob_sheep#1', 12, 10, -3)], []).kind, 'drop', 'hp < 0 同理');
  eq(resolve('mob_sheep#1', [mob('mob_sheep#1', 12, 10, Number.NaN)], []).kind, 'drop', 'hp 非有限同理');
});

test('FND483-6 失效三:离得太远 ⇒ drop,理由点名、带实际距离与上限;正好 32 格含边界', () => {
  eq(BOSS_TARGET_RANGE, 32, '前提:范围常量仍是 32(与服务端 AOI 唤醒半径同值,231 钉着)');
  const edge = resolve('mob_sheep#1', [mob('mob_sheep#1', 42, 10)], []);
  eq(edge.kind, 'keep', '正好 32 格 ⇒ 仍有效(含边界)');
  const far = resolve('mob_sheep#1', [mob('mob_sheep#1', 43, 10)], []);
  eq(far.kind, 'drop', '33 格 ⇒ 失效');
  const r = dropReason(far);
  ok(r.includes(SHEEP) && r.includes('太远'), `点名并说「太远」(实得「${r}」)`);
  ok(r.includes('33.0') && r.includes('32'), `带实际距离 33.0 与上限 32(实得「${r}」)`);
  const farBoss = resolve('boss:boss_jelly_king', [], [boss('boss_jelly_king', 50, 10)]);
  eq(farBoss.kind, 'drop', 'Boss 40 格 ⇒ 失效');
  ok(dropReason(farBoss).includes(JELLY) && dropReason(farBoss).includes('太远'), `Boss 同理(实得「${dropReason(farBoss)}」)`);
});

test('FND483-7 三种理由两两不同、读得懂、不漏 undefined / NaN;内容表里没有的目标如实写号', () => {
  const gone = dropReason(resolve('mob_sheep#9', [], []));
  const far = dropReason(resolve('mob_sheep#1', [mob('mob_sheep#1', 60, 10)], []));
  const bossGone = dropReason(resolve('boss:boss_jelly_king', [], []));
  eq(new Set([gone, far, bossGone]).size, 3, '小怪不在 / 小怪太远 / Boss 不在 三句两两不同');
  for (const r of [gone, far, bossGone]) {
    ok(r.length >= 8, `读得懂(实得「${r}」)`);
    ok(!BAD_TEXT.test(r), `不漏 undefined / NaN(实得「${r}」)`);
  }
  ok(dropReason(resolve('mob_not_in_table#2', [], [])).includes('mob_not_in_table#2'), '内容表里没有 ⇒ 如实写号,不编名字');
  ok(dropReason(resolve('boss:boss_not_in_table', [], [])).includes('boss:boss_not_in_table'), 'Boss 表里没有 ⇒ 如实写号');
});

test('FND483-8 名字口径与「已发攻击」那句同一份:targetLabelOf 的结果都出现在 describeAttackSent 里', () => {
  if (api.targetLabelOf === undefined) throw new Error('boss_places.ts 没有导出 targetLabelOf');
  for (const id of ['mob_sheep#1', 'mob_sheep#12', 'boss:boss_jelly_king', 'boss_jelly_king', 'mob_not_in_table#2', 'boss:boss_not_in_table']) {
    const label = api.targetLabelOf(id);
    ok(describeAttackSent('tap', id, 1).includes(`「${label}」`), `${id} ⇒「${label}」与 describeAttackSent 一致`);
  }
});

test('FND483-9 坏数据不猜:玩家位置非有限 ⇒ none;怪坐标非有限 ⇒ 当作不在了;入参不被修改', () => {
  eq(resolve('mob_sheep#1', [mob('mob_sheep#1', 12, 10)], [], { x: Number.NaN, y: 10 }), { kind: 'none' }, '玩家位置 NaN ⇒ none(不猜,调用方走基线)');
  eq(resolve('mob_sheep#1', [mob('mob_sheep#1', Number.NaN, 10)], []).kind, 'drop', '怪坐标 NaN ⇒ 失效');
  eq(resolve('boss:boss_jelly_king', [], [boss('boss_jelly_king', Number.POSITIVE_INFINITY, 10)]).kind, 'drop', 'Boss 坐标无穷 ⇒ 失效');
  const mobs = Object.freeze([Object.freeze(mob('mob_sheep#1', 12, 10))]);
  const bosses = Object.freeze([Object.freeze(boss('boss_jelly_king', 20, 10))]);
  eq(resolve('mob_sheep#1', mobs, bosses).kind, 'keep', '入参被冻结也照常工作(不就地修改)');
});

report('WS-FND-483');
