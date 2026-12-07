/**
 * WS-FND-512 · 伤害管线里「没有任何套件按名字提到」的小出口:
 * `knockbackDirection`、`skillZeroResult`、`healFloat` / `reflectFloat`、`PVP_REJECT` 的判定次序与 fail-closed。
 *
 * 为什么单拎出来测:它们都只在 `hitKnockbackOf` / `world_sim.ts` 的编排里间接跑到,WS-10 / 152 / 71 只断言
 * 「大数」(击退格数、飘字几档、PvP 三档),没有一条直接钉住下面这些玩家屏幕上看得见的口径:
 *   - 击退方向:单位向量、「远离攻击者」(不是朝向攻击者)、两点重合 / 非有限时没有方向(len=0,由调用方判不施加);
 *   - 辅助技(治疗 / 眩晕 / 冰冻)不进伤害管线:`skillZeroResult` 必须是 0 伤害、来源 SKILL、反伤 / 击退 / 护盾伤害全 0,
 *     否则「治疗技会补刀、挂灼烧、结算击杀经验」(见 damage.ts 里该函数的注释);
 *   - 飘字:治疗绿 `+N`、反伤紫 `-N`,颜色与字号写死给客户端用,六色互不相同;
 *   - PvP:空目标先于自打自、自打自先于开关、开关必须严格 `=== true`(缺省 / 字符串 'yes' 都算关)。
 *
 * 运行:`tsx tests/WS-FND-512-damage-small-exports.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  createTarget, DamageSource, FloatColor, healFloat, hitKnockbackOf, knockbackDirection, PVP_REJECT, pvpVerdict,
  reflectFloat, skillZeroResult,
} from '../server/src/combat/damage.ts';
import { skillOf } from '../server/src/combat/weapons.ts';

/* ═════════════════════ knockbackDirection ═════════════════════ */

test('FND512-1 knockbackDirection:单位向量、远离攻击者、len 是距离;解析值与平移不变', () => {
  const a = knockbackDirection(0, 0, 3, 4);
  near(a.dirX, 0.6, 1e-12, '★ (0,0)→(3,4):dirX 0.6');
  near(a.dirY, 0.8, 1e-12, '★ (0,0)→(3,4):dirY 0.8');
  near(a.len, 5, 1e-12, '★ len = 距离 5');
  /* 参数是 (fromX, fromY, toX, toY) = (攻击者, 受击者):方向 = 受击者 − 攻击者,即「推开」。写反就变成「拉过来」。 */
  const b = knockbackDirection(5, 5, 2, 9);
  near(b.dirX, -0.6, 1e-12, '★ 攻击者在 (5,5)、受击者在 (2,9):向左上推 dirX -0.6');
  near(b.dirY, 0.8, 1e-12, '★ dirY 0.8');
  near(b.len, 5, 1e-12, 'len 5');
  const c = knockbackDirection(100, -50, 100, -60);
  eq(c.dirX, 0, '正下方:dirX 0');
  eq(c.dirY, -1, '★ 正下方:dirY -1(远离在上方的攻击者)');
  eq(c.len, 10, 'len 10');
});

test('FND512-2 knockbackDirection:两点重合 / 非有限 ⇒ 没有方向(len=0、方向零),不编造一个', () => {
  const same = knockbackDirection(7, 7, 7, 7);
  eq(same.len, 0, '★ 重合:len 0');
  eq(same.dirX, 0, '重合:dirX 0(不是默认朝某个方向)');
  eq(same.dirY, 0, '重合:dirY 0');
  for (const [label, args] of [
    ['NaN 终点', [0, 0, Number.NaN, 1]],
    ['NaN 起点', [Number.NaN, 0, 1, 1]],
  ] as const) {
    /* 只钉 NaN:`!(len > 0)` 恰好把 NaN 挡成「没有方向」。Infinity 终点现在会漏过去(len=Infinity、dirX=NaN),
       生产里是否到得了没有验证过(物理层有 `FINITE_LIMIT` 兜底,但攻击者坐标的来路没逐条查),
       属潜在缺口,记在 b3_findings 的「发现但没动」,这里不把它钉成契约。 */
    const r = knockbackDirection(args[0], args[1], args[2], args[3]);
    eq(r.len, 0, `★[${label}] len 0(NaN 不外泄成方向)`);
    eq(r.dirX, 0, `[${label}] dirX 0`);
    eq(r.dirY, 0, `[${label}] dirY 0`);
  }
});

test('FND512-3 knockbackDirection(随机 600 对):恒为单位向量、与「受击者 − 攻击者」同向、len = 距离', () => {
  const rnd = mulberry32(512);
  let bad = '';
  for (let i = 0; i < 600; i += 1) {
    const fx = (rnd() - 0.5) * 400;
    const fy = (rnd() - 0.5) * 400;
    const tx = fx + (rnd() - 0.5) * 80;
    const ty = fy + (rnd() - 0.5) * 80;
    const r = knockbackDirection(fx, fy, tx, ty);
    const dist = Math.hypot(tx - fx, ty - fy);
    if (Math.abs(Math.hypot(r.dirX, r.dirY) - 1) > 1e-9) bad ||= `#${i} 不是单位向量:${Math.hypot(r.dirX, r.dirY)}`;
    if (Math.abs(r.len - dist) > 1e-9) bad ||= `#${i} len ${r.len} ≠ 距离 ${dist}`;
    if (r.dirX * (tx - fx) + r.dirY * (ty - fy) <= 0) bad ||= `#${i} 方向与「受击者 − 攻击者」反向`;
  }
  eq(bad, '', `★ 随机点对上单位性 / 同向 / len 全部成立(首个违例:${bad || '无'})`);
});

/* ═════════════════════ hitKnockbackOf 的入口护栏(经 knockbackDirection 与 dmg 清洗) ═════════════════════ */

test('FND512-4 hitKnockbackOf:非有限 / 负伤害 ⇒ 不施加(零副作用);20 点伤害恰好 1 格、方向与 knockbackDirection 一致', () => {
  const base = { targetMass: 1, fromX: 0, fromY: 0, toX: 1, toY: 0 } as const;
  for (const [label, damage] of [['NaN', Number.NaN], ['Infinity', Number.POSITIVE_INFINITY], ['负数', -30]] as const) {
    const p = hitKnockbackOf({ ...base, damage });
    eq(p.applied, false, `★[${label}] 伤害 ⇒ 不施加`);
    eq(p.cells, 0, `[${label}] cells 0`);
    eq(p.dirX, 0, `[${label}] dirX 0(零副作用:方向也清零)`);
  }
  const one = hitKnockbackOf({ ...base, damage: 20, toX: 3, toY: 4 });
  eq(one.applied, true, '20 点伤害 ⇒ 施加');
  near(one.cells, 1, 1e-12, '★ 每 20 点伤害 1 格(20/20)');
  const d = knockbackDirection(0, 0, 3, 4);
  near(one.dirX, d.dirX, 1e-12, '方向取自 knockbackDirection:dirX');
  near(one.dirY, d.dirY, 1e-12, '方向取自 knockbackDirection:dirY');
  near(hitKnockbackOf({ ...base, damage: 30 }).cells, 1.5, 1e-12, '30 点 ⇒ 1.5 格(未封顶线性段)');
  near(hitKnockbackOf({ ...base, damage: 40 }).cells, 2, 1e-12, '40 点 ⇒ 2 格(恰好到上界)');
  near(hitKnockbackOf({ ...base, damage: 41 }).cells, 2, 1e-12, '★ 41 点 ⇒ 仍是 2 格(封顶)');
  /* 攻击者与受击者重合:伤害再大也没有「远离」的方向,必须不施加(而不是推向 NaN / 默认方向)。 */
  const overlap = hitKnockbackOf({ ...base, damage: 40, toX: 0, toY: 0 });
  eq(overlap.applied, false, '★ 两点重合且伤害 40 ⇒ 不施加(没有方向)');
  eq(overlap.cells, 0, '重合 ⇒ cells 0');
});

/* ═════════════════════ skillZeroResult ═════════════════════ */

test('FND512-5 skillZeroResult:辅助技不进伤害管线 ⇒ 0 伤害、来源 SKILL、反伤 / 击退 / 护盾伤害全 0', () => {
  const skill = skillOf(722);
  ok(skill !== null, '前置:722 号武器有技能');
  if (skill === null) return;
  const target = createTarget({ id: 'dummy-1', name: '木桩', hp: 80, maxHp: 100, takenMul: 1.2 });
  const r = skillZeroResult(target, skill, '治疗类技能只施加治疗');
  eq(r.targetId, 'dummy-1', 'targetId 取自目标');
  eq(r.finalDamage, 0, '★ finalDamage 0(不是 MIN_DAMAGE 抬出来的 1 点:1 点伤害会补刀、挂灼烧、结算击杀经验)');
  eq(r.base, 0, 'base 0');
  eq(r.afterElement, 0, 'afterElement 0');
  eq(r.shieldDamage, 0, '★ 护盾伤害 0');
  eq(r.shieldBroken, false, '没破盾');
  eq(r.reflectDamage, 0, '★ 反伤 0(没打出伤害就没有反伤)');
  eq(r.knockbackImpulse, 0, '★ 击退冲量 0');
  eq(r.dodged, false, '不是闪避');
  eq(r.outOfReach, false, '不是够不着');
  eq(r.critRolled, false, '没掷暴击');
  eq(r.source, DamageSource.SKILL, '★ 来源是 SKILL');
  eq(r.takenMul, 1.2, '★ takenMul 原样带回目标的结算乘区');
  for (const k of ['levelMul', 'weaponMul', 'elementMulValue', 'crystalMul', 'shieldBreakMul', 'critMul', 'mitigationMul', 'externalMul'] as const) {
    eq(r[k], 1, `乘区 ${k} 恒等 1(不引入任何放大 / 缩小)`);
  }
  eq(r.float.text, '0', '飘字文本 0');
  eq(r.float.color, FloatColor.NULLIFIED, '★ 飘字灰色(NULLIFIED)');
  eq(r.float.sizeScale, 0.9, '飘字字号 0.9');
  eq(r.steps.length, 1, '只有一步说明');
  eq(r.steps[0].step, `技能 ${skill.key}`, '★ 说明里带技能键');
  eq(r.steps[0].value, 0, '说明的值 0');
  eq(r.steps[0].detail, '治疗类技能只施加治疗', '★ 原因由调用方传入、原样保留');
});

test('FND512-6 skillZeroResult:每次返回全新对象(改一个不污染下一个),不改目标', () => {
  const skill = skillOf(722);
  if (skill === null) throw new Error('前置:722 号武器有技能');
  const target = createTarget({ id: 'dummy-2', name: '木桩', hp: 60, maxHp: 100 });
  const hpBefore = target.hp;
  const a = skillZeroResult(target, skill, 'x');
  const b = skillZeroResult(target, skill, 'y');
  ok(a !== b && a.steps !== b.steps && a.float !== b.float, '★ 两次调用的对象、steps、float 都不是同一个引用');
  a.steps[0].detail = '被改了';
  a.float.text = '被改了';
  eq(b.steps[0].detail, 'y', '改 a 不影响 b 的 steps');
  eq(b.float.text, '0', '改 a 不影响 b 的飘字');
  eq(target.hp, hpBefore, '不改目标血量');
});

/* ═════════════════════ healFloat / reflectFloat / FloatColor ═════════════════════ */

test('FND512-7 healFloat / reflectFloat:文本带符号、颜色与字号写死;六种飘字颜色互不相同', () => {
  const h = healFloat(25);
  eq(h.text, '+25', '★ 治疗飘字带 +');
  eq(h.color, FloatColor.HEAL, '★ 治疗用治疗绿');
  eq(h.color, '7CF29A', '治疗绿的取值 7CF29A(客户端按这个串染色)');
  eq(h.sizeScale, 1.0, '治疗字号 1.0');
  const r = reflectFloat(30);
  eq(r.text, '-30', '★ 反伤飘字带 -');
  eq(r.color, FloatColor.REFLECT, '★ 反伤用反伤紫');
  eq(r.color, 'C08CFF', '反伤紫的取值 C08CFF');
  eq(r.sizeScale, 1.15, '★ 反伤字号 1.15(比普通伤害大一点,区分「你被反伤了」)');
  eq(healFloat(0).text, '+0', '0 点治疗也带符号,不吞成空串');
  const colors = Object.values(FloatColor);
  eq(colors.length, 6, '飘字颜色一共 6 种');
  eq(new Set(colors).size, 6, '★ 六种颜色互不相同(两种撞色玩家就分不清暴击 / 破盾 / 治疗)');
  for (const c of colors) ok(/^[0-9A-F]{6}$/.test(c), `颜色 ${c} 是六位大写十六进制(客户端不带 #)`);
});

/* ═════════════════════ pvpVerdict / PVP_REJECT ═════════════════════ */

test('FND512-8 PVP_REJECT 三个取值写死;判定次序:空目标 > 自打自 > 开关;开关必须严格 === true', () => {
  eq(PVP_REJECT.SELF, 'PVP_SELF', 'SELF 取值');
  eq(PVP_REJECT.OFF, 'PVP_OFF', 'OFF 取值');
  eq(PVP_REJECT.NO_TARGET, 'PVP_NO_TARGET', 'NO_TARGET 取值');
  const v = (pvpEnabled: unknown, attackerId: unknown, targetId: unknown) =>
    pvpVerdict({ pvpEnabled, attackerId, targetId } as unknown as { pvpEnabled: boolean; attackerId: string; targetId: string });
  eq(v(true, '', '').reason, PVP_REJECT.NO_TARGET, '★ 空目标 + 空攻击者(两者相等):先报 NO_TARGET,不是 SELF');
  eq(v(false, 'a', '').reason, PVP_REJECT.NO_TARGET, '★ 空目标 + 开关关:先报 NO_TARGET,不是 OFF');
  eq(v(true, 'a', 42).reason, PVP_REJECT.NO_TARGET, '★ 目标不是字符串(数字)⇒ NO_TARGET');
  eq(v(true, 'a', undefined).reason, PVP_REJECT.NO_TARGET, '目标 undefined ⇒ NO_TARGET');
  eq(v(false, 'a', 'a').reason, PVP_REJECT.SELF, '★ 自打自 + 开关关:先报 SELF,不是 OFF');
  eq(v('yes', 'a', 'b').reason, PVP_REJECT.OFF, '★ 开关是真值字符串 \'yes\' ⇒ 仍算关(fail-closed:只认 true)');
  eq(v(1, 'a', 'b').reason, PVP_REJECT.OFF, '★ 开关是数字 1 ⇒ 仍算关');
  eq(v(undefined, 'a', 'b').reason, PVP_REJECT.OFF, '开关缺失 ⇒ 关');
  for (const bad of [v(true, '', ''), v(false, 'a', ''), v(false, 'a', 'a'), v('yes', 'a', 'b')]) {
    eq(bad.allowed, false, '所有拒绝档 allowed 都是 false');
  }
  const okv = v(true, 'a', 'b');
  eq(okv.allowed, true, '开关严格为 true、两个不同的非空 id ⇒ 放行');
  eq(okv.reason, null, '放行时 reason 为 null');
});

report('WS-FND-512');
