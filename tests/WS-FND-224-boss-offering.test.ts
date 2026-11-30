/**
 * WS-FND-224 · 祭品召唤 Boss 的玩家入口(G10 第一刀):站在祭坛旁对着祭品按「使用」,Boss 在祭坛上出现。
 *
 * 此前召唤链三层(raid / runtime / world_sim.summonBoss)都在,但没有任何玩家动作能走到它:
 * `RoomAction` 里没有召唤,`itemUseKind(734..741)` 恒为 null ⇒ 「使用」祭品被语义门拒掉 ⇒ 主线第 6 步无人能走到。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 站在草甸祭坛旁用【祭品】皇家十倍甜莓布丁(734)⇒ 果冻国王出现在祭坛上,背包里的祭品被扣 1 件
 *   2 离祭坛远(出生点)⇒ 拒,祭品一件不少,没有 Boss(先扣后生效,失败必须退回)
 *   3 站在别的群系的祭坛用草甸祭品 ⇒ 拒(祭品只认自己群系的祭坛),祭品不少
 *   4 同一个 Boss 已在场 ⇒ 再用一件被拒,第二件不被吞(与 `BOSS_ALIVE` 的幂等语义一致)
 *   5 八件祭品 × 八座祭坛一一对应:每件祭品在自己的祭坛上召出自己的 Boss
 *   6 没有祭坛的世界(默认小世界)⇒ 拒,祭品不少
 *   7 召出来之后 Boss 进了房间快照(客户端血条的来源 `state.bosses`),而不是只存在于服务端内存里
 *   8 「在祭坛旁」按真实欧氏距离判:同 x 或同 y 但隔得远 ⇒ 拒;斜着 4.24 格 ⇒ 拒;恰好 4 格 ⇒ 成;4.5 格 ⇒ 拒
 *   9 参与人数只算祭坛旁的人:另一位玩家远在出生点 ⇒ 按 1 人缩放血量;两人都在祭坛旁 ⇒ 按 2 人
 *
 * ⚠️ 期望值不从被测实现取:祭坛坐标与群系来自世界设计表(`overworld().sites` + `REGION_DEFS`),
 *    Boss 与祭品的对应来自内容表 `BOSS_LIST`。
 *
 * 运行:`tsx tests/WS-FND-224-boss-offering.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { BOSS_LIST } from '../shared/constants/bosses.ts';
import { bossScaledHp } from '../shared/types/entities.ts';
import { REGION_DEFS, SPAWN_POINT, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

let seq = 0;
/** 给 p1 塞 `n` 件道具(总量守恒 ⇒ 每件都要先登记一次性来源)。 */
function give(rt: Rt, itemId: number, n = 1): void {
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    const src = `seed:${itemId}:${seq}`;
    rt.grantItemSource('p1', src);
    const r = rt.applyInventory('p1', { ops: [{ itemId, delta: 1, source: src }] });
    if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
  }
}

function world() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  a.runtime.join({ userId: 'p1' });
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}

/** 世界设计表里某个群系的祭坛(独立于被测实现:直接读设计表)。 */
function altarOfBiome(biome: string): { id: string; x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === biome);
  if (site === undefined) throw new Error(`设计表里没有 ${biome} 群系的祭坛`);
  return { id: site.id, x: site.x, y: site.y };
}

const use = (rt: Rt, itemId: number) => rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId });

test('FND224-1 站在草甸祭坛旁用 734 ⇒ 果冻国王出现在祭坛上,祭品被扣 1 件', () => {
  const { rt, sim } = world();
  try {
    const altar = altarOfBiome('MEADOW');
    give(rt, 734);
    sim.setPlayerPos('p1', altar.x + 2, altar.y);
    eq(rt.authoritativeItemCount('p1', 734), 1, '前提:背包里有 1 件 734');
    const r = use(rt, 734);
    eq(r.ok, true, `召唤应成功(${r.reason ?? ''})`);
    eq(rt.authoritativeItemCount('p1', 734), 0, '祭品被扣 1 件');
    const boss = sim.bossRaid.stateOf('boss_jelly_king');
    ok(boss !== undefined, 'bossRaid 里出现了 boss_jelly_king');
    eq([boss!.x, boss!.y], [altar.x, altar.y], 'Boss 落在祭坛上(不是 (0,0))');
    ok(boss!.maxHp > 0 && boss!.hp === boss!.maxHp, 'Boss 满血登场');
    eq(r.effect?.bossId, 'boss_jelly_king', '回执里报是哪个 Boss');
    eq(r.effect?.altarId, altar.id, '回执里报是哪座祭坛');
    eq(r.effect?.maxHp, boss!.maxHp, '回执里的血量 = Boss 的满血');
    eq(r.effect?.players, 1, '祭坛旁只有 1 个人');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND224-2 离祭坛远(出生点)用 734 ⇒ 拒,祭品一件不少,没有 Boss', () => {
  const { rt, sim } = world();
  try {
    give(rt, 734);
    sim.setPlayerPos('p1', SPAWN_POINT.x, SPAWN_POINT.y);
    const r = use(rt, 734);
    eq(r.ok, false, '远离祭坛不能召唤');
    ok((r.reason ?? '').includes('祭坛'), `拒因要指向祭坛(实得:${r.reason ?? ''})`);
    eq(rt.authoritativeItemCount('p1', 734), 1, '失败必须退回祭品(先扣后生效)');
    eq(sim.bossRaid.size, 0, '没有 Boss');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND224-3 站在别的群系的祭坛用草甸祭品 ⇒ 拒,祭品不少', () => {
  const { rt, sim } = world();
  try {
    const valley = altarOfBiome('VALLEY');
    give(rt, 734);
    sim.setPlayerPos('p1', valley.x + 1, valley.y);
    const r = use(rt, 734);
    eq(r.ok, false, '草甸祭品在河谷祭坛不能用');
    eq(rt.authoritativeItemCount('p1', 734), 1, '祭品不少');
    eq(sim.bossRaid.size, 0, '没有 Boss');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND224-4 同一个 Boss 已在场 ⇒ 再用一件被拒,第二件不被吞', () => {
  const { rt, sim } = world();
  try {
    const altar = altarOfBiome('MEADOW');
    give(rt, 734, 2);
    sim.setPlayerPos('p1', altar.x, altar.y + 1);
    eq(use(rt, 734).ok, true, '第一次召唤成功');
    eq(rt.authoritativeItemCount('p1', 734), 1, '扣了 1 件');
    const again = use(rt, 734);
    eq(again.ok, false, 'Boss 在场时不能再召唤');
    ok((again.reason ?? '').includes('已经在场'), `拒因要说清是「已经在场」(实得:${again.reason ?? ''})`);
    eq(rt.authoritativeItemCount('p1', 734), 1, '第二件还在(不白丢祭品)');
    eq(sim.bossRaid.size, 1, '仍是 1 只');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND224-5 八件祭品 × 八座祭坛一一对应:每件祭品在自己的祭坛上召出自己的 Boss', () => {
  eq(BOSS_LIST.length, 8, '前提:八个 Boss');
  for (const def of BOSS_LIST) {
    const { rt, sim } = world();
    try {
      const altar = altarOfBiome(def.biome);
      give(rt, def.summonItem);
      sim.setPlayerPos('p1', altar.x + 1, altar.y + 1);
      const r = use(rt, def.summonItem);
      eq(r.ok, true, `${def.id}:在 ${altar.id} 用 ${def.summonItem} 应成功(${r.reason ?? ''})`);
      const boss = sim.bossRaid.stateOf(def.id);
      ok(boss !== undefined, `${def.id} 出现了`);
      eq([boss!.x, boss!.y], [altar.x, altar.y], `${def.id} 落在 ${altar.id}`);
      eq(sim.bossRaid.size, 1, `${def.id}:只召出一只`);
    } finally {
      setActiveNpcs(NPCS);
    }
  }
});

test('FND224-6 没有祭坛的世界(默认小世界)用祭品 ⇒ 拒,祭品不少', () => {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 });
  a.runtime.join({ userId: 'p1' });
  give(a.runtime, 734);
  const sim = a.host as unknown as WorldSim;
  const r = use(a.runtime, 734);
  eq(r.ok, false, '没有祭坛 ⇒ 不能召唤');
  eq(a.runtime.authoritativeItemCount('p1', 734), 1, '祭品不少');
  eq(sim.bossRaid.size, 0, '没有 Boss');
});

test('FND224-7 召出来之后 Boss 进了房间快照(客户端血条的来源),不只存在于服务端内存', () => {
  const { rt, sim } = world();
  try {
    const altar = altarOfBiome('MEADOW');
    give(rt, 734);
    sim.setPlayerPos('p1', altar.x + 1, altar.y);
    eq(use(rt, 734).ok, true, '召唤成功');
    let prev: ReturnType<Rt['cloneState']> | null = null;
    for (let i = 0; i < 64; i += 1) { rt.step(prev); prev = rt.cloneState(); }
    const snap = rt.cloneState().bosses.map((b) => b.bossId);
    eq(snap, ['boss_jelly_king'], '房间快照里有且仅有 boss_jelly_king');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND224-8 「在祭坛旁」按真实欧氏距离判:同 x / 同 y 隔得远、斜着 4.24 格 ⇒ 拒;恰好 4 格 ⇒ 成;4.5 格 ⇒ 拒', () => {
  const altar = altarOfBiome('MEADOW');
  const at = (dx: number, dy: number): { ok: boolean; boss: boolean; left: number } => {
    const { rt, sim } = world();
    try {
      give(rt, 734);
      sim.setPlayerPos('p1', altar.x + dx, altar.y + dy);
      const r = use(rt, 734);
      return { ok: r.ok, boss: sim.bossRaid.size === 1, left: rt.authoritativeItemCount('p1', 734) };
    } finally {
      setActiveNpcs(NPCS);
    }
  };
  const refused = [false, false, 1];
  const pack = (r: { ok: boolean; boss: boolean; left: number }): unknown[] => [r.ok, r.boss, r.left];
  eq(pack(at(0, 30)), refused, '与祭坛同 x、南北隔 30 格 ⇒ 拒(只比 x 会放行)');
  eq(pack(at(30, 0)), refused, '与祭坛同 y、东西隔 30 格 ⇒ 拒(只比 y 会放行)');
  eq(pack(at(3, 3)), refused, '斜着 (3,3) = 4.24 格 ⇒ 拒(按棋盘距离 / 曼哈顿距离判会放行)');
  eq(pack(at(4.5, 0)), refused, '4.5 格 ⇒ 拒(半径被放大)');
  eq(pack(at(4, 0)), [true, true, 0], '恰好 4 格(含边界)⇒ 成(半径被缩小 / 边界写成开区间都会红)');
  eq(pack(at(2.8, 2.8)), [true, true, 0], '斜着 (2.8,2.8) = 3.96 格 ⇒ 成(欧氏 ≤ 4;按曼哈顿距离 5.6 判会误拒)');
});

test('FND224-9 参与人数只算祭坛旁的人:另一位玩家远在出生点 ⇒ 按 1 人缩放血量;两人都在祭坛旁 ⇒ 按 2 人', () => {
  const def = BOSS_LIST.find((b) => b.id === 'boss_jelly_king')!;
  const altar = altarOfBiome('MEADOW');
  const summonWith = (p2Near: boolean): { ok: boolean; players: unknown; maxHp: unknown } => {
    const { rt, sim } = world();
    try {
      rt.join({ userId: 'p2' });
      give(rt, 734);
      sim.setPlayerPos('p1', altar.x + 1, altar.y);
      if (p2Near) sim.setPlayerPos('p2', altar.x, altar.y + 1);
      else sim.setPlayerPos('p2', SPAWN_POINT.x, SPAWN_POINT.y);
      const r = use(rt, 734);
      return { ok: r.ok, players: r.effect?.players, maxHp: r.effect?.maxHp };
    } finally {
      setActiveNpcs(NPCS);
    }
  };
  const lone = summonWith(false);
  eq(lone.ok, true, '召唤成功');
  eq(lone.players, 1, '另一位玩家离祭坛很远 ⇒ 只算 1 人');
  eq(lone.maxHp, bossScaledHp(def.baseHp, 1), '血量按 1 人缩放');
  const pair = summonWith(true);
  eq(pair.ok, true, '两人都在祭坛旁时召唤成功');
  eq(pair.players, 2, '两人都在祭坛旁 ⇒ 算 2 人');
  eq(pair.maxHp, bossScaledHp(def.baseHp, 2), '血量按 2 人缩放');
  ok(Number(pair.maxHp) > Number(lone.maxHp), '两人的 Boss 比一人的血厚');
});

test('FND224-10 祭坛落在城镇安全区内 ⇒ 拒,祭品不少(与刷怪同一条安全区规则)', () => {
  const { rt, sim } = world();
  try {
    /* 设计表里没有一座祭坛建在镇里,所以这道闸平时碰不到。这里把世界的祭坛表换成一座建在出生点上的,
       专门验「安全区内不许召 Boss」(Boss 也是怪,安全区禁刷怪)。 */
    (sim as unknown as { altarList: { id: string; x: number; y: number; biome: string }[] }).altarList = [
      { id: 'altar_in_town', x: SPAWN_POINT.x, y: SPAWN_POINT.y, biome: 'MEADOW' },
    ];
    give(rt, 734);
    sim.setPlayerPos('p1', SPAWN_POINT.x, SPAWN_POINT.y);
    const r = use(rt, 734);
    eq(r.ok, false, '祭坛在安全区内 ⇒ 不能召唤');
    ok((r.reason ?? '').includes('安全区'), `拒因要说清是安全区(实得:${r.reason ?? ''})`);
    eq(rt.authoritativeItemCount('p1', 734), 1, '祭品不少');
    eq(sim.bossRaid.size, 0, '没有 Boss');
  } finally {
    setActiveNpcs(NPCS);
  }
});

report('WS-FND-224');
