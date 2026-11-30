/**
 * WS-FND-237 · Boss 击败后的掉落与经验结算(G10 剩余项,V7):把 Boss 打到 0 血,参战的人拿到经验、地上掉出战利品。
 *
 * 此前打到 0 血只会让 Boss 退场并记一条 `boss:defeated:<id>`,`bossRaid.rollLoot` 生产零调用 ⇒
 * 玩家打赢了什么也没有(没有经验、没有战利品),V7「打怪 → 变强」在 Boss 这一档断了。
 *
 * 守的是「玩家屏幕上多了什么」:Boss 倒下的地方旁边出现战利品立牌(地面帧已有下行),经验到账、升级。
 *   1 单人击败:经验 = Boss 的 `exp`(内容表 800),按升级曲线折成等级与升级通知;地上多出战利品三件(内容表 704 / 719 / 727),
 *     数量 = (1 + floor(份额 × 2)) × 手册数量,再加 35% 概率的翻倍抖动 ⇒ 单人份额 1 时每件 3..4
 *   2 两人按伤害份额分经验:打得多的拿得多,两人合计 = Boss 经验(不多发不少发)
 *   3 没资格的人不拿:站在范围内没出手的、出了手但已离开参战半径的、打盹的 ⇒ 一分没有,档案也不凭空建
 *   4 三人以上套用组队加成(×1.25),两人没有
 *   5 账随击败清零:第二只 Boss 只结算第二场的出手者,第一场的人站在旁边没出手就不再拿
 *   6 重置世界清账(世界世代的东西不能留到下一世代)
 *   7 没被击败不结算:打一刀没死 ⇒ 地上没战利品、没经验;账里记的是真掉的血;不带出手者的伤害不记账
 *   8 账记真落在护盾与血条上的数:全砸在护盾上的伤害也算出力
 *   9 没真造成伤害的不记账:零 / 负数 / 非有限伤害都不建账
 *  10 参战半径含边界:恰好 24 格也算
 *  11 战利品落在各人脚边(散布半径内),不堆在 Boss 脚下
 *  12 坐标不是有限数的玩家不拿,地上不出现 NaN 位置的货(结算里没有单独的「坐标有限」检查,靠半径判断挡住)
 *
 * ⚠️ 期望值不从被测实现取:Boss 的经验 / 战利品来自内容表,升级曲线用冻结层的 `expToNext`,组队加成与参战半径用冻结层常量。
 *
 * 运行:`tsx tests/WS-FND-237-boss-defeat-settle.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import { BOSS_BY_ID } from '../shared/constants/bosses.ts';
import { PARTY_BONUS, SHARE_EXP_RADIUS, expToNext } from '../shared/types/entities.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

const BOSS = 'boss_jelly_king';
const SWORD = 711;
const DEF = BOSS_BY_ID.get(BOSS)!;
const LOOT = [704, 719, 727];

let seq = 0;
function give(rt: Rt, who: string, itemId: number): void {
  seq += 1;
  const src = `seed:${itemId}:${seq}`;
  rt.grantItemSource(who, src);
  const r = rt.applyInventory(who, { ops: [{ itemId, delta: 1, source: src }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
}

function altar(): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === 'MEADOW');
  if (site === undefined) throw new Error('设计表里没有草甸祭坛');
  return { x: site.x, y: site.y };
}

/** 召出果冻国王;p1 拿木剑站在祭坛东侧 2 格。 */
function arena() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  rt.join({ userId: 'p1' });
  sim.setProfile('p1', { wearing: [SWORD] });
  const at = altar();
  give(rt, 'p1', 734);
  sim.setPlayerPos('p1', at.x + 1, at.y);
  const s = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
  if (!s.ok) throw new Error(`前置失败:召不出 Boss(${s.reason ?? ''})`);
  sim.setPlayerPos('p1', at.x + 2, at.y);
  return { rt, sim, at };
}

/** 再加一位玩家,站在 Boss 身边 `(dx, dy)` 处,拿木剑。 */
function addPlayer(rt: Rt, sim: WorldSim, id: string, dx: number, dy: number): void {
  rt.join({ userId: id });
  sim.setProfile(id, { wearing: [SWORD] });
  const st = sim.bossRaid.stateOf(BOSS)!;
  sim.setPlayerPos(id, st.x + dx, st.y + dy);
}

/** 让 `who` 补最后一刀:血量压到 1,真走 `attackMobAuthorized`(最后一刀的伤害截到剩余血量 1)。 */
function finish(sim: WorldSim, who: string): void {
  const st = sim.bossRaid.stateOf(BOSS)!;
  st.hp = 1;
  const out = sim.attackMobAuthorized(who, BOSS);
  ok(out.hit !== null && out.hit.events.includes(`boss:defeated:${BOSS}`), `前提:最后一刀击败了 Boss(实得 ${out.hit?.events.join('|') ?? 'null'})`);
}

/** 用冻结层的升级曲线把累计经验折成等级(期望值不从被测实现取)。 */
function levelAfter(total: number): { level: number; exp: number } {
  let level = 1;
  let exp = total;
  while (exp >= expToNext(level)) {
    exp -= expToNext(level);
    level += 1;
  }
  return { level, exp };
}

const totalExpOf = (sim: WorldSim, id: string): number => sim.progressSnapshotOf(id)?.totalExp ?? 0;

/** 祭坛周围 40 格内地面上各物品的合计(40 格盖得住 24 格参战半径 + 2.5 格散布)。 */
function groundTotals(sim: WorldSim, at: { x: number; y: number }): Map<number, number> {
  const m = new Map<number, number>();
  for (const g of sim.groundItemsNear(at.x, at.y, 40)) m.set(g.itemId, (m.get(g.itemId) ?? 0) + g.count);
  return m;
}
const gained = (after: Map<number, number>, before: Map<number, number>, id: number): number => (after.get(id) ?? 0) - (before.get(id) ?? 0);

test('FND237-1 单人击败:经验 = Boss 的 exp 并折成等级与升级通知;地上多出内容表里的三件战利品,每件 3..4 个', () => {
  const { sim, at } = arena();
  try {
    eq(DEF.exp, 800, '前提:果冻国王的经验来自内容表');
    eq(totalExpOf(sim, 'p1'), 0, '前提:还没拿过经验');
    const before = groundTotals(sim, at);
    finish(sim, 'p1');
    eq(totalExpOf(sim, 'p1'), 800, '经验 = Boss 的 exp(独自击败,份额 1,没有组队加成)');
    const want = levelAfter(800);
    eq(sim.progressSnapshotOf('p1')?.level, want.level, `等级按升级曲线折算(应为 ${want.level})`);
    eq(sim.progressSnapshotOf('p1')?.exp, want.exp, `等级内余量按升级曲线折算(应为 ${want.exp})`);
    const ups = sim.pendingLevelUps.get('p1') ?? [];
    eq(ups.length, want.level - 1, '每升一级一条升级通知');
    eq(ups.at(-1)?.to, want.level, '最后一条通知落在最终等级上');
    const after = groundTotals(sim, at);
    for (const id of LOOT) {
      const n = gained(after, before, id);
      ok(n >= 3 && n <= 4, `战利品 ${id} 多出 ${n} 个(应在 3..4:份额 1 ⇒ (1+2)×1,翻倍抖动最多再 +1)`);
    }
    eq(sim.bossRaid.size, 0, 'Boss 照旧退场');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-2 两人按伤害份额分经验:打得多的拿得多,合计 = Boss 经验', () => {
  const { rt, sim } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    const st = sim.bossRaid.stateOf(BOSS)!;
    ok(st.hp > 1000, `前提:Boss 血量够两人各打一轮(实得 ${st.hp})`);
    const a = sim.damageBoss(BOSS, 750, 'p1');
    const b = sim.damageBoss(BOSS, 150, 'p2');
    eq((a?.toShield ?? 0) + (a?.toHp ?? 0), 750, '前提:p1 的 750 点伤害全部结算');
    eq((b?.toShield ?? 0) + (b?.toHp ?? 0), 150, '前提:p2 的 150 点伤害全部结算');
    finish(sim, 'p2'); /* p2 补最后一刀:他的合计 = 150 + 最后一刀截到的 1 */
    const e1 = totalExpOf(sim, 'p1');
    const e2 = totalExpOf(sim, 'p2');
    near(e1, (DEF.exp * 750) / 901, 1, 'p1 的经验 = 800 × 750/901(四舍五入,容 1 点)');
    near(e2, (DEF.exp * 151) / 901, 1, 'p2 的经验 = 800 × 151/901');
    ok(e1 > e2 * 3, `打得多的拿得多(p1 ${e1} vs p2 ${e2})`);
    near(e1 + e2, DEF.exp, 1, '两人合计 = Boss 经验(不多发不少发)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-3 没资格的人不拿:没出手的、出了手但已离开参战半径的、打盹的 ⇒ 一分没有', () => {
  const { rt, sim } = arena();
  try {
    eq(SHARE_EXP_RADIUS, 24, '前提:参战半径 24 格(冻结层)');
    addPlayer(rt, sim, 'p2', 23.5, 0); /* 半径内,出了手 */
    addPlayer(rt, sim, 'p3', 24.5, 0); /* 半径外,出了手 */
    addPlayer(rt, sim, 'p4', 3, 0); /* 半径内,没出手 */
    addPlayer(rt, sim, 'p5', 3, 1); /* 半径内,出了手,但在打盹 */
    ok(sim.setPlayerAfk('p5', true), '前提:p5 进入打盹');
    sim.damageBoss(BOSS, 100, 'p2');
    sim.damageBoss(BOSS, 100, 'p3');
    sim.damageBoss(BOSS, 100, 'p5');
    finish(sim, 'p1');
    near(totalExpOf(sim, 'p1'), (DEF.exp * 1) / 101, 1, 'p1(补最后一刀,份额 1/101)拿到自己那一点');
    near(totalExpOf(sim, 'p2'), (DEF.exp * 100) / 101, 1, 'p2(23.5 格,半径内)拿到大头');
    eq(totalExpOf(sim, 'p3'), 0, 'p3 出了手但在 24.5 格外 ⇒ 没有经验');
    eq(totalExpOf(sim, 'p4'), 0, 'p4 站在旁边没出手 ⇒ 没有经验');
    eq(totalExpOf(sim, 'p5'), 0, 'p5 出了手但在打盹 ⇒ 没有经验');
    eq(sim.progressSnapshotOf('p4'), null, '没出手的人档案也不凭空建');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-4 三人以上套用组队加成(×1+PARTY_BONUS),两人不套', () => {
  const { rt, sim } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    addPlayer(rt, sim, 'p3', -2, 0);
    sim.damageBoss(BOSS, 300, 'p1');
    sim.damageBoss(BOSS, 300, 'p2');
    sim.damageBoss(BOSS, 300, 'p3');
    finish(sim, 'p1');
    const mul = 1 + PARTY_BONUS;
    near(totalExpOf(sim, 'p2'), DEF.exp * (300 / 901) * mul, 1, 'p2 的经验 = 800 × 300/901 × 1.25');
    near(totalExpOf(sim, 'p3'), DEF.exp * (300 / 901) * mul, 1, 'p3 同');
    near(totalExpOf(sim, 'p1') + totalExpOf(sim, 'p2') + totalExpOf(sim, 'p3'), DEF.exp * mul, 2, '三人合计 = Boss 经验 × 1.25');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-5 账随击败清零:第二只 Boss 只结算第二场的出手者,第一场的人站在旁边没出手就不再拿', () => {
  const { rt, sim, at } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    finish(sim, 'p1');
    eq(sim.bossDamageLedgerOf(BOSS).length, 0, '击败之后账是空的');
    eq(totalExpOf(sim, 'p1'), 800, '前提:第一场 p1 拿了 800');
    eq(totalExpOf(sim, 'p2'), 0, '前提:第一场 p2 没出手');

    give(rt, 'p1', 734);
    sim.setPlayerPos('p1', at.x + 1, at.y);
    const again = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
    eq(again.ok, true, `前提:能再召唤(${again.reason ?? ''})`);
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('p1', st.x + 2, st.y); /* p1 还站在旁边,但这场不出手 */
    sim.setPlayerPos('p2', st.x + 2, st.y + 1);
    const before = groundTotals(sim, at);
    finish(sim, 'p2');
    eq(totalExpOf(sim, 'p1'), 800, '第二场 p1 没出手 ⇒ 经验不变(账没有残留第一场的贡献)');
    eq(totalExpOf(sim, 'p2'), 800, '第二场 p2 独自击败 ⇒ 拿 800');
    const after = groundTotals(sim, at);
    for (const id of LOOT) {
      const n = gained(after, before, id);
      ok(n >= 3 && n <= 4, `第二场战利品 ${id} 只多出一份(${n} 个,应在 3..4;两份会落在 6..8)`);
    }
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-6 重置世界清账:世界世代的东西不留到下一世代', () => {
  const { sim } = arena();
  try {
    sim.damageBoss(BOSS, 100, 'p1');
    eq(sim.bossDamageLedgerOf(BOSS).length, 1, '前提:账里有 p1 的 100 点');
    sim.resetWorld({ seed: 7 });
    eq(sim.bossRaid.size, 0, '重置后 Boss 不在场');
    eq(sim.bossDamageLedgerOf(BOSS).length, 0, '重置后账也清了');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-7 没被击败不结算:打一刀没死 ⇒ 地上没战利品、没经验;账里记真掉的血;没有出手者的伤害不记账', () => {
  const { sim, at } = arena();
  try {
    const before = groundTotals(sim, at);
    const out = sim.attackMobAuthorized('p1', BOSS);
    ok(out.hit !== null && out.hit.hpLoss > 0, '前提:这一刀结算了伤害');
    ok(!out.hit!.events.includes(`boss:defeated:${BOSS}`), '前提:没打死');
    const after = groundTotals(sim, at);
    for (const id of LOOT) eq(gained(after, before, id), 0, `没击败 ⇒ 战利品 ${id} 不落地`);
    eq(totalExpOf(sim, 'p1'), 0, '没击败 ⇒ 没有经验');
    const ledger = sim.bossDamageLedgerOf(BOSS);
    eq(ledger.length, 1, '账里只有出手的 p1');
    eq(ledger[0]?.playerId, 'p1', '账记在出手者名下');
    near(ledger[0]?.damage ?? 0, out.hit!.hpLoss, 1e-9, '记的是真掉的血(无护盾时 = 回执的 hpLoss)');
    sim.damageBoss(BOSS, 10);
    eq(sim.bossDamageLedgerOf(BOSS).length, 1, '不带出手者的伤害不记账(没有名字可记)');
    near(sim.bossDamageLedgerOf(BOSS)[0]?.damage ?? 0, out.hit!.hpLoss, 1e-9, 'p1 名下的数没被无名伤害改动');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-8 账记真落在护盾与血条上的数:全砸在护盾上的伤害也算出力', () => {
  const { sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    st.shieldHp = 1_000_000;
    const hp0 = st.hp;
    const r = sim.damageBoss(BOSS, 100, 'p1');
    eq(r?.toShield, 100, '前提:100 点全落在护盾上');
    eq(st.hp, hp0, '前提:血量没动');
    const ledger = sim.bossDamageLedgerOf(BOSS);
    eq(ledger.length, 1, '护盾上的伤害也记账(否则只在护盾阶段出过力的人击败时拿不到份额)');
    eq(ledger[0]?.damage, 100, '记的是真落下的 100 点');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-9 没真造成伤害的不记账:零 / 负数 / 非有限伤害都不建账,也不会让人白拿份额与档案', () => {
  const { rt, sim } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) sim.damageBoss(BOSS, amount, 'p2');
    eq(sim.bossDamageLedgerOf(BOSS).length, 0, '零 / 负 / 非有限的伤害一条账都不建');
    finish(sim, 'p1');
    eq(totalExpOf(sim, 'p2'), 0, '没出过力的 p2 没有经验');
    eq(sim.progressSnapshotOf('p2'), null, '没出过力的 p2 档案也不凭空建');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-10 参战半径含边界:恰好 24 格也算参战', () => {
  const { rt, sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    eq((st.x + SHARE_EXP_RADIUS) - st.x, SHARE_EXP_RADIUS, '前提:这个站位到 Boss 恰好 24 格(浮点没有误差,否则边界判据不成立)');
    addPlayer(rt, sim, 'p2', SHARE_EXP_RADIUS, 0);
    sim.damageBoss(BOSS, 100, 'p2');
    finish(sim, 'p1');
    near(totalExpOf(sim, 'p2'), (DEF.exp * 100) / 101, 1, '恰好 24 格的 p2 拿到大头(半径是闭区间)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-11 战利品落在各人脚边(散布半径内),不堆在 Boss 脚下', () => {
  const { rt, sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    addPlayer(rt, sim, 'p2', 1, 0);
    sim.setPlayerPos('p1', st.x + 20, st.y); /* p1 站在 20 格外(半径内),只出力、不补最后一刀 */
    sim.damageBoss(BOSS, 300, 'p1');
    finish(sim, 'p2');
    const atP1 = sim.groundItemsNear(st.x + 20, st.y, 2.6); /* 散布半径 2.5 */
    const atBoss = sim.groundItemsNear(st.x, st.y, 4);
    const sumOf = (list: typeof atP1, id: number): number => list.filter((g) => g.itemId === id).reduce((s, g) => s + g.count, 0);
    for (const id of LOOT) {
      const n1 = sumOf(atP1, id);
      ok(n1 >= 2 && n1 <= 3, `p1 脚边的 ${id} 有 ${n1} 个(份额 300/301 ⇒ (1+1)×1,翻倍抖动最多再 +1,应在 2..3)`);
      const nb = sumOf(atBoss, id);
      ok(nb >= 1 && nb <= 2, `Boss 脚下只有出了最后一刀的 p2 那一份 ${id}(${nb} 个,应在 1..2;p1 那份若堆到这里会 ≥ 3)`);
    }
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND237-12 坐标不是有限数的玩家不拿,地上不出现 NaN 位置的货(结算里没有单独的「坐标有限」检查,靠半径判断挡住)', () => {
  const { rt, sim, at } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    sim.damageBoss(BOSS, 100, 'p2');
    /* 不走 setPlayerPos:它对 NaN 会先崩在区域判定(`index.ts` 的 regionIdAt,与结算无关);这里只要「物理体坐标是 NaN」这个状态。 */
    const body = (sim as unknown as { physics: { bodies: Map<string, { x: number; y: number }> } }).physics.bodies.get('p2')!;
    body.x = Number.NaN;
    body.y = Number.NaN;
    finish(sim, 'p1');
    eq(totalExpOf(sim, 'p2'), 0, '坐标是 NaN 的 p2 没有经验');
    eq(sim.progressSnapshotOf('p2'), null, '坐标是 NaN 的 p2 档案也不凭空建');
    const all = sim.groundItemsNear(at.x, at.y, 1e9);
    ok(all.length > 0, '前提:地上有 p1 的战利品');
    for (const g of all) ok(Number.isFinite(g.x) && Number.isFinite(g.y), `地上的货 ${g.itemId} 坐标有限(实得 ${g.x},${g.y})`);
  } finally {
    setActiveNpcs(NPCS);
  }
});

report('WS-FND-237');
