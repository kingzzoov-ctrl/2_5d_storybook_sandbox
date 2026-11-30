/**
 * WS-FND-225 · 玩家打得到 Boss(G10 第二刀):召唤出来之后,`attack` 报文能落到 Boss 身上,血条会掉,主线第 6 步会触发。
 *
 * 此前 `attackMobAuthorized` 用 `mobHost.runtimeOf(mobId)` 取目标,Boss 不在生物宿主里 ⇒ 取到 null ⇒
 * 回「没有这只生物」(`hit: null, rejected: null`)⇒ 玩家怎么点都打不到 Boss;`damageBoss` 生产零调用,主线第 6 步无人能走到。
 *
 * 守的是「玩家屏幕上多了什么」:Boss 的血条真的会往下掉。
 *   1 站在祭坛旁砍 Boss ⇒ 结算了一次伤害,Boss 血量减少的数 = 回执里的 hpLoss
 *   2 Boss 的目标名可以写 `boss_jelly_king`,也可以写快照里的 `boss:boss_jelly_king`(客户端从 `state.bosses[].id` 取的就是后者)
 *   3 血量打到一半以下 ⇒ 主线事件 `mainline_boss_progress` 带着玩家 id 与比值发出(V7 第 6 步)
 *   4 护盾优先吃伤害(克洛诺斯 P2):有护盾时血量不动、护盾在掉
 *   5 够不着(超武器射程)⇒ 落空,Boss 血量不动、主线不发事件;离得更远(超 AOI)⇒ 显式拒
 *   6 隔着墙 ⇒ LOS_BLOCKED,血量不动(与打生物同一道视线闸)
 *   7 Boss 不在场 ⇒ 没有伤害(不凭空造伤害)
 *   8 打到 0 血 ⇒ Boss 退场并报击败;退场后能再召唤(否则 0 血的 Boss 会永远占着名额)
 *   9 按 [Q] 技打 Boss ⇒ 显式拒(Boss 战暂不支持技能,不静默退化成普攻)
 *  10 走房间层(`applyAttack`)同样结算,冷却水位被提交
 *  11 致盲只打得到贴身的(0.9 格内):致盲 + 2 格 ⇒ 落空,致盲 + 0.5 格 ⇒ 命中
 *  12 连段只在真的打中时提交:命中后有连段记录,落空没有
 *  13 射程按真实距离:木剑 1.6 + 容差 1.5 = 3.1 格,3.0 格命中、3.2 格落空;只隔南北也按距离算(不是只比 x)
 *
 * ⚠️ 期望值不从被测实现取:祭坛坐标来自世界设计表,血量与主线事件名来自内容表 / 主线接线表。
 *
 * 运行:`tsx tests/WS-FND-225-boss-attackable.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

const BOSS = 'boss_jelly_king';
const SWORD = 711;

let seq = 0;
function give(rt: Rt, itemId: number, n = 1): void {
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    const src = `seed:${itemId}:${seq}`;
    rt.grantItemSource('p1', src);
    const r = rt.applyInventory('p1', { ops: [{ itemId, delta: 1, source: src }] });
    if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
  }
}

function altar(): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === 'MEADOW');
  if (site === undefined) throw new Error('设计表里没有草甸祭坛');
  return { x: site.x, y: site.y };
}

/** 召出果冻国王,玩家拿木剑站在祭坛东侧 `dx` 格。 */
function arena(dx = 2) {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  rt.join({ userId: 'p1' });
  sim.setProfile('p1', { wearing: [SWORD] });
  const at = altar();
  give(rt, 734);
  sim.setPlayerPos('p1', at.x + 1, at.y);
  const s = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
  if (!s.ok) throw new Error(`前置失败:召不出 Boss(${s.reason ?? ''})`);
  sim.setPlayerPos('p1', at.x + dx, at.y);
  return { rt, sim, at };
}

/* 事件总线「emit 只入队,tick 才投递」(`events/bus.ts` 的契约,189 同写法):读历史前先走一个快帧,
   否则读到的永远是空的,「没发事件」的判据会恒真。 */
const bossProgress = (sim: WorldSim) => {
  sim.tick();
  return sim.bus.history().filter((r) => r.event.kind === MAINLINE_BUS_KIND.bossProgress);
};

test('FND225-1 站在祭坛旁砍 Boss:结算了伤害,Boss 血量减少的数 = 回执里的 hpLoss;主世界之外的名字(boss:前缀)也认', () => {
  const { sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    const before = st.hp;
    const out = sim.attackMobAuthorized('p1', BOSS);
    eq(out.rejected, null, '没有被闸拒绝');
    ok(out.hit !== null, '结算了一次攻击(不是「没有这只生物」)');
    ok(out.hit!.hpLoss > 0, `掉血应 > 0(实得 ${out.hit!.hpLoss})`);
    eq(out.hit!.result.outOfReach, false, '站得够近,不落空');
    near(before - st.hp, out.hit!.hpLoss, 1e-9, 'Boss 少掉的血 = 回执里的 hpLoss');
    ok(st.hp < st.maxHp, 'Boss 不再是满血');
    eq(out.hit!.result.effectiveDef, 14, 'Boss 的防御 = 6 + 2×(5−1) = 14(按 Boss 自己的等级 5 算,不是按 1 级)');
    eq(out.hit!.segments, 1, '普攻 1 段(回执写 0 ⇒ 客户端读成「没有结算」)');
    near(out.hit!.totalDamage, before - st.hp, 1e-9, '回执的总伤害 = Boss 实际少掉的血(无护盾时伤害全落在血条上)');
    const second = sim.attackMobAuthorized('p1', `boss:${BOSS}`);
    eq(second.rejected, null, '快照里的 id 写法(boss:xxx)也能打');
    ok(second.hit !== null && second.hit.hpLoss > 0, '带前缀的 id 同样掉血');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-3 血量打到一半以下 ⇒ 主线事件 mainline_boss_progress 带着玩家 id 与比值发出', () => {
  const { sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    eq(bossProgress(sim).length, 0, '前提:还没发过 Boss 进度事件');
    /* 把血量放到刚好在一半之上一点点,一刀下去必定跨过 0.5。 */
    st.hp = st.maxHp * 0.5 + 1;
    const out = sim.attackMobAuthorized('p1', BOSS);
    ok(out.hit !== null && out.hit.hpLoss > 1, '这一刀掉的血超过 1');
    const recs = bossProgress(sim);
    eq(recs.length, 1, '发了 1 条 Boss 进度事件');
    eq(recs[0]!.event.payload.userId, 'p1', '事件里带着出手的玩家');
    eq(recs[0]!.event.payload.bossId, BOSS, '事件里带着 Boss id');
    ok(Number(recs[0]!.event.payload.hpRatio) <= 0.5, `比值 ≤ 0.5(实得 ${String(recs[0]!.event.payload.hpRatio)})`);
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-4 护盾优先吃伤害:有护盾时血量不动,护盾在掉', () => {
  const { sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    st.shieldHp = 1_000_000;
    const hp0 = st.hp;
    const out = sim.attackMobAuthorized('p1', BOSS);
    ok(out.hit !== null && out.hit.result.finalDamage > 0, '结算了伤害');
    eq(st.hp, hp0, '血量没动');
    near(1_000_000 - st.shieldHp, out.hit!.result.finalDamage, 1e-9, '护盾少掉的数 = 这一刀的伤害');
    eq(out.hit!.hpLoss, 0, '回执的 hpLoss 只算真掉的血(护盾不算)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-5 够不着:超武器射程 ⇒ 落空,血量不动、主线不发事件;超 AOI ⇒ 显式拒', () => {
  const { sim, at } = arena(10);
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    const hp0 = st.hp;
    const miss = sim.attackMobAuthorized('p1', BOSS);
    eq(miss.rejected, null, '10 格:没被闸拒绝(在 AOI 内)');
    eq(miss.hit?.result.outOfReach, true, '木剑够不着 10 格外 ⇒ 落空');
    eq(miss.hit?.hpLoss, 0, '落空不掉血');
    eq(st.hp, hp0, 'Boss 血量不动');
    eq(bossProgress(sim).length, 0, '落空不发主线事件');
    sim.setPlayerPos('p1', at.x + 40, at.y);
    const far = sim.attackMobAuthorized('p1', BOSS);
    eq(far.rejected, 'OUT_OF_AOI', '40 格外 ⇒ OUT_OF_AOI');
    eq(far.hit, null, '没有结算');
    eq(st.hp, hp0, 'Boss 血量仍不动');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-6 隔着墙打不到:LOS_BLOCKED,血量不动(与打生物同一道视线闸)', () => {
  const { sim, at } = arena(3);
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    const hp0 = st.hp;
    sim.setCell(at.x + 1, at.y, { obj: 351 });
    const out = sim.attackMobAuthorized('p1', BOSS);
    eq(out.rejected, 'LOS_BLOCKED', '隔墙 ⇒ LOS_BLOCKED');
    eq(out.hit, null, '没有结算');
    eq(st.hp, hp0, '血量不动');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-7 Boss 不在场 ⇒ 没有伤害(不凭空造伤害)', () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  try {
    const at = altar();
    sim.setPlayerPos('p1', at.x + 2, at.y);
    const out = sim.attackMobAuthorized('p1', BOSS);
    eq(out.hit, null, '没有结算');
    eq(out.rejected, null, '也不是被闸拒绝(只是没有这个目标)');
    eq(bossProgress(sim).length, 0, '没有主线事件');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-8 打到 0 血 ⇒ Boss 退场并报击败;退场后能再召唤', () => {
  const { rt, sim, at } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    st.hp = 1;
    const out = sim.attackMobAuthorized('p1', BOSS);
    ok(out.hit !== null && out.hit.hpLoss > 0, '最后一刀结算了');
    ok(out.hit!.events.includes(`boss:defeated:${BOSS}`), `事件里有击败记录(实得 ${out.hit!.events.join('|')})`);
    eq(sim.bossRaid.size, 0, 'Boss 已退场(否则 0 血的 Boss 永远占着名额)');
    const last = bossProgress(sim).at(-1);
    eq(Number(last?.event.payload.hpRatio), 0, '击败那一刀的主线比值是 0');
    eq(sim.attackMobAuthorized('p1', BOSS).hit, null, '退场后再砍 ⇒ 没有目标');
    give(rt, 734);
    sim.setPlayerPos('p1', at.x + 1, at.y);
    const again = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
    eq(again.ok, true, `退场后能再召唤(${again.reason ?? ''})`);
    eq(sim.bossRaid.size, 1, '又有一只');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-9 按 [Q] 技打 Boss ⇒ 显式拒,血量不动(不静默退化成普攻)', () => {
  const { sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    const hp0 = st.hp;
    const out = sim.attackMobAuthorized('p1', BOSS, { useSkill: true });
    eq(out.rejected, 'BOSS_NO_SKILL', '木剑有技能,但 Boss 战暂不支持 ⇒ 显式拒');
    eq(out.hit, null, '没有结算');
    eq(st.hp, hp0, '血量不动');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-10 走房间层 applyAttack 同样结算:回执 hit=true、结算位为真、Boss 掉血', () => {
  const { rt, sim } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    const hp0 = st.hp;
    const v = rt.applyAttack('p1', 0, BOSS);
    eq(v.allowed, true, '反作弊放行');
    eq(rt.lastAttackReport?.hit, true, '回执:打中了');
    eq(rt.lastAttackReport?.rejected, null, '回执:没被拒');
    eq(rt.lastAttackSettled, true, '真的结算了(冷却水位被提交)');
    ok(st.hp < hp0, 'Boss 掉血');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-11 致盲只打得到贴身的:致盲 + 2 格 ⇒ 落空,致盲 + 0.5 格 ⇒ 命中', () => {
  const blindAt = (dx: number): { out: boolean | undefined; hp: number; hp0: number } => {
    const { sim, at } = arena(dx);
    try {
      (sim as unknown as { vitals: { applyBlind(id: string, sec: number): number } }).vitals.applyBlind('p1', 5);
      const st = sim.bossRaid.stateOf(BOSS)!;
      const hp0 = st.hp;
      sim.setPlayerPos('p1', at.x + dx, at.y);
      const r = sim.attackMobAuthorized('p1', BOSS);
      return { out: r.hit?.result.outOfReach, hp: st.hp, hp0 };
    } finally {
      setActiveNpcs(NPCS);
    }
  };
  const far = blindAt(2);
  eq(far.out, true, '致盲 + 2 格(超过 0.9 格)⇒ 落空');
  eq(far.hp, far.hp0, '落空不掉血');
  const near1 = blindAt(0.5);
  eq(near1.out, false, '致盲 + 0.5 格(贴身)⇒ 打得到');
  ok(near1.hp < near1.hp0, '贴身打中掉血');
});

test('FND225-12 连段只在真的打中时提交:命中后有连段记录,落空没有', () => {
  const combosOf = (sim: WorldSim): Map<string, unknown> => (sim as unknown as { combos: Map<string, unknown> }).combos;
  const hit = arena(2);
  try {
    eq(combosOf(hit.sim).has('p1'), false, '前提:还没出过手');
    ok(hit.sim.attackMobAuthorized('p1', BOSS).hit!.hpLoss > 0, '命中');
    eq(combosOf(hit.sim).has('p1'), true, '命中 ⇒ 提交连段');
  } finally {
    setActiveNpcs(NPCS);
  }
  const miss = arena(10);
  try {
    eq(miss.sim.attackMobAuthorized('p1', BOSS).hit?.result.outOfReach, true, '前提:落空');
    eq(combosOf(miss.sim).has('p1'), false, '落空 ⇒ 不提交连段(落空不该把连段数推上去)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND225-13 射程按真实距离:木剑 3.1 格;3.0 格命中、3.2 格落空;只隔南北也按距离算', () => {
  const missAt = (dx: number, dy: number): boolean | undefined => {
    const { sim, at } = arena();
    try {
      sim.setPlayerPos('p1', at.x + dx, at.y + dy);
      return sim.attackMobAuthorized('p1', BOSS).hit?.result.outOfReach;
    } finally {
      setActiveNpcs(NPCS);
    }
  };
  eq(missAt(3.0, 0), false, '3.0 格 ⇒ 命中(木剑射程 1.6 + 容差 1.5 = 3.1)');
  eq(missAt(3.2, 0), true, '3.2 格 ⇒ 落空(射程若按无武器的 1.8 算,3.3 会放行)');
  eq(missAt(0, 3.0), false, '正南 3.0 格 ⇒ 命中');
  eq(missAt(0, 10), true, '正南 10 格(与 Boss 同 x)⇒ 落空(只比 x 会放行)');
  eq(missAt(10, 0), true, '正东 10 格(与 Boss 同 y)⇒ 落空(只比 y 会放行)');
});

report('WS-FND-225');
