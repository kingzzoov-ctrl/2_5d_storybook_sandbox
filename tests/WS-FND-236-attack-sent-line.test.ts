/**
 * WS-FND-236 · 「已发攻击」那句话点名目标(G10 剩余项):点「攻」打 Boss 时,飘字条读到
 * `已发攻击(button) → 「果冻国王·波波大帝」(1.4 格)`,而不是 `已发攻击(button) → boss:boss_jelly_king(1.4 格)`。
 *
 * 真浏览器取证(WS-FND-235,`e2e_attack_miss.py`)近处点「攻」时飘字条读到的是原始目标 id:
 * 小怪是 `mob_sheep#1`、Boss 是 `boss:boss_jelly_king`,都是线上口径的内部键,玩家读不懂。
 * 名字的查法与「够不着」那句同一份(`attack_feedback.ts` 的 `targetName`),不再各写一份。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 文案:Boss(带 / 不带 `boss:` 前缀)、小怪实例 id、内容表之外的 id 各一句;来源 `(mouse|tap|button)` 与距离(一位小数)都留着;
 *     认得的目标不再出现内部键(`boss:` / `mob_`)
 *   2 与「够不着」同名:八只 Boss 的名字在两句话里是同一个字符串(不会一句叫「果冻国王」、一句叫别的)
 *   3 `main.ts` 真的用它(注入验证):发出攻击之后 `lastHit` 来自它;改回原始 id / 漏传距离 / 漏传来源,判据必须转红
 *
 * ⚠️ 期望值不从被测实现取:文案模板、示例名字都是本文件里的字面量(名字另与内容表对账)。
 *
 * 运行:`tsx tests/WS-FND-236-attack-sent-line.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { describeAttackMiss, describeAttackSent } from '../client/src/net/attack_feedback.ts';
import { BOSS_BY_ID, BOSS_LIST } from '../shared/constants/bosses.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const JELLY = '果冻国王·波波大帝';
const SHEEP = '云朵绵羊';

test('FND236-1 文案:点名目标,留着来源与一位小数的距离;认得的目标不再露内部键', () => {
  eq(BOSS_BY_ID.get('boss_jelly_king')?.name, JELLY, '前提:Boss 名来自内容表');
  eq(MOB_BY_ID.get('mob_sheep')?.name, SHEEP, '前提:小怪名来自内容表');

  eq(describeAttackSent('button', 'boss:boss_jelly_king', 1.39), `已发攻击(button) → 「${JELLY}」(1.4 格)`, 'Boss:id 带 boss: 前缀');
  eq(describeAttackSent('button', 'boss_jelly_king', 1.39), `已发攻击(button) → 「${JELLY}」(1.4 格)`, 'Boss:不带前缀的 boss_* 同样认得');
  eq(describeAttackSent('tap', 'mob_sheep#1', 3), `已发攻击(tap) → 「${SHEEP}」(3.0 格)`, '小怪:实例 id 去掉 #序号 再查表;整数距离也带一位小数');
  eq(describeAttackSent('mouse', 'mob_sheep#12', 2.26), `已发攻击(mouse) → 「${SHEEP}」(2.3 格)`, '两位数序号同理;距离四舍五入到一位');
  eq(describeAttackSent('mouse', 'mob_sheep#1', 12.04), `已发攻击(mouse) → 「${SHEEP}」(12.0 格)`, '两位数距离');
  eq(describeAttackSent('mouse', 'mob_not_in_table#2', 0.04), '已发攻击(mouse) → 「mob_not_in_table#2」(0.0 格)', '内容表里没有 ⇒ 如实写号,不编名字');
  eq(describeAttackSent('tap', 'boss:boss_not_in_table', 5), '已发攻击(tap) → 「boss:boss_not_in_table」(5.0 格)', 'Boss 表里没有 ⇒ 如实写号');

  for (const known of ['boss:boss_jelly_king', 'boss_jelly_king', 'mob_sheep#1']) {
    const line = describeAttackSent('button', known, 1);
    ok(!line.includes('boss:') && !line.includes('boss_') && !line.includes('mob_'), `认得的目标不露内部键(实得:${line})`);
  }
  for (const [source, tag] of [['mouse', '(mouse)'], ['tap', '(tap)'], ['button', '(button)']] as const) {
    ok(describeAttackSent(source, 'mob_sheep#1', 1).includes(tag), `来源 ${source} 留在句子里(${tag})`);
  }
});

test('FND236-2 与「够不着」同名:八只 Boss 与小怪的名字在两句话里是同一个字符串', () => {
  eq(BOSS_LIST.length, 8, '前提:八个 Boss');
  for (const b of BOSS_LIST) {
    const sent = describeAttackSent('button', `boss:${b.id}`, 1);
    ok(sent.includes(`「${b.name}」`), `${b.id}:已发攻击那句点名「${b.name}」(实得:${sent})`);
    const miss = describeAttackMiss({ mobId: `boss:${b.id}`, report: { hit: true, outOfReach: true, rejected: null } });
    ok(miss.includes(`「${b.name}」`), `${b.id}:够不着那句点名同一个名字(实得:${miss})`);
  }
  const mobSent = describeAttackSent('tap', 'mob_sheep#3', 1);
  const mobMiss = describeAttackMiss({ mobId: 'mob_sheep#3', report: { hit: true, outOfReach: true, rejected: null } });
  ok(mobSent.includes(`「${SHEEP}」`) && mobMiss.includes(`「${SHEEP}」`), '小怪:两句话同名');
});

test('FND236-3 main.ts 真的用它(注入验证):发出攻击之后 lastHit 来自它;删掉 / 改回原始 id / 漏传参数,判据必须转红', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*describeAttackSent[^}]*\} from '\.\/net\/attack_feedback\.ts'/,
    /session\.sendAttack\(\{ mobId: target\.id \}\);\s*lastHit = describeAttackSent\(source,\s*target\.id,\s*target\.d\);/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:导入 describeAttackSent、发出攻击后 lastHit = describeAttackSent(来源, 目标 id, 距离)');
  for (const victim of ['describeAttackSent(source, target.id, target.d)', 'lastHit = describeAttackSent(']) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(code.replace('describeAttackSent(source, target.id, target.d)', 'describeAttackSent(source, target.id, 0)')), '注入(漏传真实距离)后判据必须转红');
  ok(!detector(code.replace('describeAttackSent(source, target.id, target.d)', "describeAttackSent('mouse', target.id, target.d)")), '注入(来源写死)后判据必须转红');
  ok(!detector(code.replace('describeAttackSent(source, target.id, target.d)', 'describeAttackSent(source, w.id, target.d)')), '注入(点名的不是发出去的目标)后判据必须转红');
  ok(
    !detector(code.replace(/lastHit = describeAttackSent\(source, target\.id, target\.d\);/, 'lastHit = `已发攻击(${source}) → ${target.id}(${target.d.toFixed(1)} 格)`;')),
    '注入(改回原始目标 id)后判据必须转红',
  );
});

report('WS-FND-236');
