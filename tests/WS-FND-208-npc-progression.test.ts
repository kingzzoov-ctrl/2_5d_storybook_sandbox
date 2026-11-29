/**
 * WS-FND-208 · NPC 无上限成长(纯函数层)。
 *
 * 守的是设计文档 §3.2:NPC 不套用玩家 Lv.30 天花板,但 30 级以后的经验与数值都必须
 * 「开放、有限、单调」—— 任何等级(测到 1e6)都不许出现 NaN / Infinity / 负数;
 * 一次大额经验可连升多级,且升级前后总经验守恒(不丢、不多发)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-208-npc-progression.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { MAX_LEVEL, TALENT_LEVELS, expToNext, statsAtLevel } from '../shared/types/entities.ts';
import { cumulativeExp } from '../server/src/combat/progression.ts';
import {
  NPC_MASTER_CAP_LEVEL, NPC_SECONDARY_CLASS_XP, NPC_SOFT_CAP_LEVEL,
  accrueClassXp, applyNpcXp, legendTitle, masteryTier, npcCumulativeXp, npcStatsAt, npcTotalXp,
  primaryClass, secondaryClasses, xpToNextLevel,
} from '../server/src/npc/npc_progression.ts';
import type { NpcClassId } from '../server/src/npc/livingworld_types.ts';

type Classes = Partial<Record<NpcClassId, number>>;

const ALL_CLASSES: readonly NpcClassId[] = ['ALCHEMIST', 'BLACKSMITH', 'MAGE', 'RANGER', 'SCHOLAR', 'SWORDSMAN'];

function only(c: NpcClassId, xp: number): Classes {
  const m: Classes = {};
  m[c] = xp;
  return m;
}

function throwsRange(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof RangeError;
  }
}

/* ═════════════════════ 经验曲线 ═════════════════════ */

test('FND208-1 常量与玩家曲线咬合:软帽 = 玩家 MAX_LEVEL,1..30 级逐级复用 expToNext', () => {
  eq(NPC_SOFT_CAP_LEVEL, MAX_LEVEL, '★ NPC 软帽必须等于玩家天花板(冻结层 MAX_LEVEL)');
  eq(NPC_SOFT_CAP_LEVEL, 30);
  eq(NPC_MASTER_CAP_LEVEL, 60);
  for (let l = 1; l <= 30; l += 1) eq(xpToNextLevel(l), expToNext(l), `${l} 级复用玩家曲线`);
  eq(npcCumulativeXp(30), cumulativeExp(30), '30 级累计经验 = 玩家曲线');
  eq(npcCumulativeXp(30), 449500);
});

test('FND208-2 xpToNextLevel:30 级后开放(不被玩家帽截断)、单调不减、正整数', () => {
  let prev = 0;
  for (let l = 1; l <= 5000; l += 1) {
    const need = xpToNextLevel(l);
    ok(Number.isSafeInteger(need) && need > 0, `${l} 级所需经验应是正整数,实得 ${need}`);
    ok(need >= prev, `${l} 级所需经验 ${need} 不得小于上一级 ${prev}`);
    prev = need;
  }
  eq(xpToNextLevel(30), 46500);
  eq(xpToNextLevel(31), 49500, '开放段每级 +3000(玩家曲线 29→30 级的增量)');
  eq(xpToNextLevel(60), 136500);
  ok(xpToNextLevel(31) > xpToNextLevel(29), '开放段仍在增长');
});

test('FND208-3 极端等级:1e6 / 1e9 / MAX_SAFE_INTEGER 都有限为正;非法等级抛 RangeError', () => {
  for (const l of [1e6, 1e9, Number.MAX_SAFE_INTEGER]) {
    const need = xpToNextLevel(l);
    ok(Number.isFinite(need) && need > 0, `★ ${l} 级所需经验应有限为正,实得 ${need}`);
  }
  ok(Number.isSafeInteger(xpToNextLevel(1e6)), '1e6 级所需经验仍是精确整数');
  for (const bad of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    ok(throwsRange(() => xpToNextLevel(bad)), `非法等级 ${bad} 必须抛 RangeError`);
  }
});

test('FND208-4 累计经验闭式 = 逐级累加;总经验 = 累计 + 级内进度', () => {
  let sum = 0;
  for (let l = 1; l <= 400; l += 1) {
    eq(npcCumulativeXp(l), sum, `${l} 级累计经验`);
    sum += xpToNextLevel(l);
  }
  eq(npcTotalXp(45, 123), npcCumulativeXp(45) + 123);
});

/* ═════════════════════ applyNpcXp ═════════════════════ */

test('FND208-5 applyNpcXp 边界:差 1 点不升级、恰好够升级、连升多级、零收益不动、非法收益抛错', () => {
  const need5 = xpToNextLevel(5);
  eq(applyNpcXp(5, 0, need5 - 1), { level: 5, xp: need5 - 1, events: [] }, '★ 差 1 点不升级');
  eq(applyNpcXp(5, 0, need5), { level: 6, xp: 0, events: [] }, '★ 恰好够升级');
  eq(applyNpcXp(5, need5 - 1, 1), { level: 6, xp: 0, events: [] }, '★ 已有进度再补 1 点');
  const gain = xpToNextLevel(1) + xpToNextLevel(2) + xpToNextLevel(3) + 7;
  eq(applyNpcXp(1, 0, gain), { level: 4, xp: 7, events: [] }, '★ 一次大额经验连升 3 级,余数留在级内');
  eq(applyNpcXp(12, 345, 0), { level: 12, xp: 345, events: [] }, '零收益原样返回');
  ok(throwsRange(() => applyNpcXp(5, 0, -1)), '负收益抛 RangeError');
  ok(throwsRange(() => applyNpcXp(5, 0, 1.5)), '小数收益抛 RangeError');
  ok(throwsRange(() => applyNpcXp(5, 0, Number.NaN)), 'NaN 收益抛 RangeError');
  ok(throwsRange(() => applyNpcXp(5, 0, Number.POSITIVE_INFINITY)), 'Infinity 收益抛 RangeError');
  ok(throwsRange(() => applyNpcXp(5, Number.MAX_SAFE_INTEGER, 1)), '总量越过安全整数抛 RangeError');
});

test('FND208-6 性质:升级前后总经验守恒(不丢、不多发),余数永远小于本级所需', () => {
  const rng = mulberry32(208);
  for (let i = 0; i < 3000; i += 1) {
    const level = 1 + Math.floor(rng() * 130);
    const xp = Math.floor(rng() * xpToNextLevel(level));
    const gain = rng() < 0.5
      ? Math.floor(rng() * 2 * xpToNextLevel(level))
      : Math.floor(rng() * 5_000_000);
    const out = applyNpcXp(level, xp, gain);
    eq(npcTotalXp(out.level, out.xp), npcTotalXp(level, xp) + gain, `★ #${i} Lv.${level}+${gain}:总经验必须守恒`);
    ok(out.level >= level, `#${i} 等级不得下降`);
    ok(out.xp >= 0 && out.xp < xpToNextLevel(out.level), `#${i} 余数 ${out.xp} 应在 [0, ${xpToNextLevel(out.level)})`);
  }
});

test('FND208-7 突破大境界事件:跨过 30 / 60 级各发一次,已在其上不重发', () => {
  const need29 = xpToNextLevel(29);
  eq(applyNpcXp(29, need29 - 1, 1).events, [{ type: 'REACHED_30', level: 30 }], '★ 29→30 发 REACHED_30');
  eq(applyNpcXp(29, 0, need29 - 1).events, [], '差 1 点没到 30,不发');
  const big = applyNpcXp(1, 0, npcCumulativeXp(65));
  eq(big.level, 65);
  eq(big.events, [{ type: 'REACHED_30', level: 30 }, { type: 'REACHED_60', level: 60 }], '★ 一口气跨两道门槛,按升序各一次');
  eq(applyNpcXp(30, 0, xpToNextLevel(30)).events, [], '已在 30 级,升到 31 不重发 REACHED_30');
  eq(
    applyNpcXp(45, 0, npcCumulativeXp(62) - npcCumulativeXp(45)).events,
    [{ type: 'REACHED_60', level: 60 }],
    '★ 45→62 只发 REACHED_60',
  );
  eq(applyNpcXp(60, 0, xpToNextLevel(60)).events, [], '60→61 不再发事件');
});

test('FND208-8 NPC 超过 30 级不被玩家帽截断,累计经验可逆', () => {
  const gain = xpToNextLevel(30) + xpToNextLevel(31) + xpToNextLevel(32) + 5;
  eq(applyNpcXp(30, 0, gain), { level: 33, xp: 5, events: [] }, '★ 30 级之上继续升级');
  for (const l of [31, 45, 60, 61, 90, 150, 500, 20000]) {
    const out = applyNpcXp(1, 0, npcCumulativeXp(l));
    eq([out.level, out.xp], [l, 0], `累计经验 → ${l} 级整数倍可逆`);
  }
});

/* ═════════════════════ 属性曲线 ═════════════════════ */

test('FND208-9 npcStatsAt:1..30 级线性,生命复用玩家曲线', () => {
  for (let l = 1; l <= 30; l += 1) eq(npcStatsAt(l).maxHp, statsAtLevel(l).maxHp, `${l} 级生命 = 玩家曲线`);
  eq(npcStatsAt(1), { maxHp: 100, attack: 10, defense: 5 });
  /* 攻 10 + 8×29、防 5 + 6×29:手算值而不是从实现里抄的;斜率取 8 / 6 的理由见 npc_progression.ts 的 STAT_CURVES。 */
  eq(npcStatsAt(30), { maxHp: 535, attack: 242, defense: 179 });
  for (const key of ['maxHp', 'attack', 'defense'] as const) {
    const step = npcStatsAt(2)[key] - npcStatsAt(1)[key];
    for (let l = 2; l <= 30; l += 1) {
      eq(npcStatsAt(l)[key] - npcStatsAt(l - 1)[key], step, `★ ${key} 在 ${l} 级的增量应恒定`);
    }
  }
});

test('FND208-10 性质(1..2000 级):三项数值不减,31 级起边际增量不增,且确实在递减', () => {
  for (const key of ['maxHp', 'attack', 'defense'] as const) {
    let prev = npcStatsAt(1)[key];
    let prevInc = Number.POSITIVE_INFINITY;
    for (let l = 2; l <= 2000; l += 1) {
      const cur = npcStatsAt(l)[key];
      ok(Number.isSafeInteger(cur), `${key} 在 ${l} 级应是整数,实得 ${cur}`);
      const inc = cur - prev;
      ok(inc >= 0, `★ ${key} 在 ${l} 级不得下降(增量 ${inc})`);
      if (l >= 31) ok(inc <= prevInc, `★ ${key} 在 ${l} 级增量 ${inc} 不得大于上一级 ${prevInc}`);
      prev = cur;
      prevInc = inc;
    }
    const inc = (l: number): number => npcStatsAt(l)[key] - npcStatsAt(l - 1)[key];
    ok(inc(60) < inc(31), `★ ${key}:大师阶内边际递减(${inc(31)} → ${inc(60)})`);
    ok(inc(100) < inc(61), `★ ${key}:传奇阶继续递减(${inc(61)} → ${inc(100)})`);
  }
});

test('FND208-11 极端等级数值有限、不减;非法等级抛 RangeError', () => {
  for (const key of ['maxHp', 'attack', 'defense'] as const) {
    const at = (l: number): number => npcStatsAt(l)[key];
    ok(Number.isSafeInteger(at(1e6)), `★ ${key} 在 1e6 级应是有限整数,实得 ${at(1e6)}`);
    ok(at(1e6) >= at(2000), `${key} 1e6 级不低于 2000 级`);
    ok(at(1e6) - at(1e6 - 1) >= 0, `${key} 在 1e6 级仍不减`);
  }
  for (const bad of [0, -2, 3.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    ok(throwsRange(() => npcStatsAt(bad)), `非法等级 ${bad} 必须抛 RangeError`);
  }
});

/* ═════════════════════ 阶位与称号 ═════════════════════ */

test('FND208-12 masteryTier 边界:30 / 31、60 / 61', () => {
  eq([1, 30, 31, 60, 61, 1e6].map((l) => masteryTier(l)), ['NORMAL', 'NORMAL', 'MASTER', 'MASTER', 'LEGEND', 'LEGEND']);
  ok(throwsRange(() => masteryTier(0)), '非法等级抛 RangeError');
});

test('FND208-13 legendTitle:61 级才有称号,表驱动,六个职业各有一个,由主职业决定', () => {
  eq(legendTitle(60, { MAGE: 9999 }), null, '★ 60 级(大师阶封顶)还没有称号');
  eq(legendTitle(61, {}), null, '没有任何职业经验就没有称号');
  const titles = ALL_CLASSES.map((c) => legendTitle(61, only(c, 100)));
  for (let i = 0; i < titles.length; i += 1) {
    ok(typeof titles[i] === 'string' && titles[i] !== '', `${ALL_CLASSES[i]} 应有称号`);
  }
  eq(new Set(titles).size, 6, '六个职业的称号互不相同');
  eq(legendTitle(61, { MAGE: 100 }), '大魔导师·星陨', '设计文档 §3.2 示例');
  eq(legendTitle(90, { BLACKSMITH: 100 }), '神匠·秘银重铸', '设计文档 §3.2 示例');
  eq(legendTitle(70, { MAGE: 500, BLACKSMITH: 900 }), '神匠·秘银重铸', '★ 称号由主职业(经验最高者)决定');
  eq(legendTitle(70, { MAGE: 300, ALCHEMIST: 300 }), legendTitle(70, { ALCHEMIST: 1 }), '★ 平手取字典序小者(ALCHEMIST)');
});

/* ═════════════════════ 跨职业兼修 ═════════════════════ */

test('FND208-14 accrueClassXp:返回新对象,不改入参(冻结入参也不抛),可累加新职业', () => {
  const base = Object.freeze({ SWORDSMAN: 500 }) as Classes;
  const out = accrueClassXp(base, 'ALCHEMIST', 120);
  eq(out, { SWORDSMAN: 500, ALCHEMIST: 120 });
  eq(base, { SWORDSMAN: 500 }, '★ 入参原样');
  ok(out !== base, '返回的是新对象');
  eq(accrueClassXp(out, 'ALCHEMIST', 30), { SWORDSMAN: 500, ALCHEMIST: 150 }, '同职业累加');
  eq(accrueClassXp(base, 'SWORDSMAN', 0), { SWORDSMAN: 500 }, '零收益不变');
  ok(throwsRange(() => accrueClassXp(base, 'MAGE', -1)), '负收益抛 RangeError');
  ok(throwsRange(() => accrueClassXp(base, 'MAGE', 0.5)), '小数收益抛 RangeError');
  ok(throwsRange(() => accrueClassXp(base, 'MAGE', Number.NaN)), 'NaN 收益抛 RangeError');
});

test('FND208-15 primaryClass 平手按 classId 字典序;secondaryClasses 阈值边界', () => {
  eq(primaryClass({}), null, '没有职业 ⇒ null');
  eq(primaryClass({ MAGE: 300, ALCHEMIST: 300 }), 'ALCHEMIST', '★ 平手取字典序小者');
  eq(primaryClass({ SWORDSMAN: 10, RANGER: 11 }), 'RANGER', '经验高者为主职业');
  eq(NPC_SECONDARY_CLASS_XP, cumulativeExp(TALENT_LEVELS[0]!), '阈值 = 玩家首个天赋解锁等级的累计经验');
  eq(NPC_SECONDARY_CLASS_XP, 2000);
  const t = NPC_SECONDARY_CLASS_XP;
  eq(
    secondaryClasses({ SWORDSMAN: 9000, RANGER: t, SCHOLAR: t - 1, MAGE: t + 50 }),
    ['MAGE', 'RANGER'],
    '★ 主职业不算次职业;阈值 - 1 不算;按经验降序',
  );
  eq(secondaryClasses({ SWORDSMAN: 9000, RANGER: 3000, MAGE: 3000 }), ['MAGE', 'RANGER'], '同经验按字典序');
  eq(secondaryClasses({ SWORDSMAN: 9000 }), [], '只有主职业 ⇒ 空');
  eq(secondaryClasses({}), [], '没有职业 ⇒ 空');
});

report('WS-FND-208');
