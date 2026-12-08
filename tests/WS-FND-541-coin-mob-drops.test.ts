/**
 * WS-FND-541 · CR-33 币来源之一:野怪掉落表挂 755「金币」
 *
 * 为什么单拎出来测:CR-33 之前全仓没有任何产出金币的地方(a4b 第 9 节)。币来源选「D + Q 两者都做」,
 * D = 怪掉落表。掉落判定(`rollMobDrops`)被两处共用:玩家击杀落地面(`settleKill`)与居民摘怪(`slayMob`),
 * 所以只改 `shared/constants/mobs.ts` 一张表,两条路自动同源。本套件钉住:
 *   1 表里每只**可击杀**的怪都挂 755,件数 = ceil(等级 / 3),必掉(不写 `dropChance`);
 *   2 打不死的水豚(`PASSIVE_UNKILLABLE`)不挂,它本来就掉不了东西;
 *   3 判定侧:`rollMobDrops` 真的掷出币,且不同种子、不同击杀键下都掷出(必掉);
 *   4 玩家屏幕上多了什么:真打死一只怪,击杀点的地面上多出这几枚币。
 *
 * 期望值全部手写字面量(等级取自手册 §4.2 的怪物表手算),不取自被测导出的新符号。
 *
 * 运行:`tsx tests/WS-FND-541-coin-mob-drops.test.ts`(Node 22 不能直接跑 .ts)
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { MOB_LIST, MOB_BY_ID, type MobDropRow } from '../shared/constants/mobs.ts';
import { rollMobDrops } from '../server/src/mobs/drops.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { DamageKind } from '../server/src/mobs/behaviors.ts';

const COIN = 755;

/** 每只可击杀怪的币数 = ceil(level / 3),逐只手算(23 只;水豚不在表内)。 */
const COIN_COUNT: Readonly<Record<string, number>> = {
  mob_sheep: 1, mob_slime_green: 1, mob_boar: 2,
  mob_squirrel: 1, mob_beaver: 2, mob_crab_river: 2,
  mob_tanuki: 3, mob_samurai_bamboo: 4, mob_glow_frog: 3,
  mob_bat_sonic: 4, mob_beetle_crystal: 5,
  mob_chocobo: 4, mob_pangolin: 5, mob_scorpion: 5,
  mob_ginger_imp: 4, mob_pudding_mage: 6, mob_choco_golem: 6,
  mob_sky_manta: 5, mob_harpy_harp: 7, mob_thunder_sprite: 7,
  mob_mimic_cog: 7, mob_lava_elem: 8, mob_clock_knight: 9,
};

const SIZE = 32;
const SEED = 4242;
const KILL_X = 10.5;
const KILL_Y = 12.5;

/** 只有一只怪的击杀世界(`mobs: false` ⇒ 没有随机刷怪干扰地面账)。 */
function killWorld(mobId: string, biome: string): WorldSim {
  const sim = new WorldSim({ sizeCells: SIZE, mobs: false, wiring: false, seed: SEED });
  sim.addMob(`${mobId}#1`, biome, KILL_X, KILL_Y);
  return sim;
}

function groundAtKill(sim: WorldSim): Record<number, number> {
  const out: Record<number, number> = {};
  for (const g of sim.groundItemsNear(KILL_X, KILL_Y, 0.01)) {
    out[g.itemId] = (out[g.itemId] ?? 0) + g.count;
  }
  return out;
}

test('FND541-1 ★ 表里 24 只怪:23 只可击杀的各挂 755(件数逐只手算),水豚不挂', () => {
  /* 怎么变红:没挂 ⇒ drops[755] 为 undefined;件数不对 ⇒ 对不上字面量;漏挂某只 ⇒ 该 id 报错。 */
  eq(MOB_LIST.length, 24, '前提:怪物表 24 只');
  eq(Object.keys(COIN_COUNT).length, 23, '前提:字面量表 23 只(水豚除外)');
  for (const m of MOB_LIST) {
    const got = m.drops[COIN];
    if (m.id === 'mob_capybara') {
      eq(got, undefined, '水豚打不死,不挂币');
      continue;
    }
    eq(got, COIN_COUNT[m.id], `${m.id} 的币数`);
  }
});

test('FND541-2 ★ 件数口径 = ceil(等级 / 3),且每只怪除了币之外仍保留原有掉落(没有把币当唯一掉落)', () => {
  for (const m of MOB_LIST) {
    if (m.id === 'mob_capybara') continue;
    eq(m.drops[COIN], Math.ceil(m.level / 3), `${m.id}(L${m.level})`);
    const others = Object.keys(m.drops).map(Number).filter((id) => id !== COIN);
    ok(others.length >= 1, `${m.id} 还有币之外的掉落`);
  }
});

test('FND541-3 ★ 币必掉:`dropChance` 里没有 755 的键(稀有档只给 753 / 751)', () => {
  for (const m of MOB_LIST) {
    eq((m as MobDropRow).dropChance?.[COIN], undefined, `${m.id} 不给币写概率`);
  }
  eq((MOB_BY_ID.get('mob_squirrel') as MobDropRow | undefined)?.dropChance, { 753: 0.15 }, '松鼠的稀有概率原样(只有 753)');
  eq((MOB_BY_ID.get('mob_choco_golem') as MobDropRow | undefined)?.dropChance, { 751: 0.15 }, '巧克力盾卫的稀有概率原样(只有 751)');
});

test('FND541-4 ★ 判定侧:rollMobDrops 在 50 组种子 × 击杀键下每次都掷出币,件数不变', () => {
  /* 怎么变红:表里没挂 ⇒ 掷不出;把币当稀有给了概率 ⇒ 某些种子掷不出;件数被判定侧改写 ⇒ 对不上。 */
  for (const [mobId, n] of [['mob_boar', 2], ['mob_sheep', 1], ['mob_clock_knight', 9]] as const) {
    for (let i = 0; i < 50; i += 1) {
      const rolled = rollMobDrops(mobId, 1000 + i, `${mobId}#${i + 1}`);
      const coin = rolled.filter((d) => d.itemId === COIN);
      eq(coin.length, 1, `${mobId} 第 ${i} 组恰好掷出一条币`);
      eq(coin[0]!.count, n, `${mobId} 第 ${i} 组币数`);
      eq(coin[0]!.chance, 1, `${mobId} 币的概率读数 = 1(必掉)`);
    }
  }
  eq(rollMobDrops('mob_capybara', SEED, 'mob_capybara#1').some((d) => d.itemId === COIN), false, '水豚掷不出币');
});

test('FND541-5 ★ 玩家屏幕上多了什么:真打死一只野猪,击杀点地面上多出 2 枚金币(与原有两件掉落并列)', () => {
  const sim = killWorld('mob_boar', 'MEADOW');
  const r = sim.damageMob('mob_boar#1', 9999, DamageKind.PHYSICAL, 0);
  ok(r !== null && r.hpLoss > 0, '前提:这一次伤害必须真的打死');
  eq(groundAtKill(sim), { 701: 2, 702: 2, [COIN]: 2 }, '★ 地面 = 原有 701×2 + 702×2,外加 755×2');
  const coins = sim.groundItemsNear(KILL_X, KILL_Y, 0.01).filter((g) => g.itemId === COIN);
  eq(coins.length, 1, '币落成一条地面物品(不是拆成两条)');
  eq({ x: coins[0]!.x, y: coins[0]!.y }, { x: KILL_X, y: KILL_Y }, '币落在击杀点');
});

test('FND541-6 ★ 另一只怪:果冻怪(L2)打死掉 1 枚币;同一实例二次结算不再给第二份', () => {
  const sim = killWorld('mob_slime_green', 'MEADOW');
  const r = sim.damageMob('mob_slime_green#1', 9999, DamageKind.PHYSICAL, 0);
  ok(r !== null && r.hpLoss > 0, '前提:打死');
  eq(groundAtKill(sim)[COIN], 1, '果冻怪 L2 ⇒ ceil(2/3) = 1 枚');
  /* 同一实例 id 被 `addMob` 覆盖后再打死,经验 / 掉落都去重(`deduped`),币不能多出一份。 */
  sim.addMob('mob_slime_green#1', 'MEADOW', KILL_X, KILL_Y);
  sim.damageMob('mob_slime_green#1', 9999, DamageKind.PHYSICAL, 0);
  eq(groundAtKill(sim)[COIN], 1, '★ 二次结算后地面上的币仍是 1 枚');
});

report('WS-FND-541');
