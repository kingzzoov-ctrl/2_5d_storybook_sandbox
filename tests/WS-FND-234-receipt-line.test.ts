/**
 * WS-FND-234 · 召唤回执的人话(G10 剩余项):献祭成功后飘字条读到「献上祭品,「果冻国王·波波大帝」现身了」,
 * 而不是 `使用道具 ✓ (bossId=boss_jelly_king altarId=altar_meadow maxHp=2500 players=1 itemId=734 consumed=1)`。
 *
 * 此前 `describeEntryReceipt` 把回执 `effect` 的每个标量原样拼成 `k=v`:对「合成 / 派对」这类回执还凑合,
 * 对召唤就是一串玩家读不懂的内部键值,而且飘字条两行封顶,真正有用的一句(谁现身了)根本排不进去。
 * 客户端 `action_entry.ts` 刻意零依赖(不能为了 Boss 名去引内容表),所以名字由服务端在召唤回执里带出来:
 * 约定 `effect.line` = 一句给玩家读的话;客户端有它就**只**显示它,没有就照旧拼键值(合成 / 派对 / 评级的老行为不变)。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 服务端:八件祭品各自召唤成功 ⇒ 回执 `effect.line` = 「献上祭品,「<Boss 名>」现身了」(名字来自内容表);原有键不丢
 *   2 服务端:被拒的召唤(离祭坛远)⇒ 没有 `effect.line`(失败不能说「现身了」)
 *   3 客户端:有 `line` ⇒ 一行就是 `使用道具 ✓ <line>`,不含 `bossId=` / `altarId=` / `consumed=` 等内部键值
 *   4 客户端:`line` 不是字符串 / 是空串 / 只有空白 ⇒ 退回老行为(照旧拼键值),不吞回执
 *   5 客户端:失败回执带 `line` 也不显示它(失败只说失败原因);无 `line` 的成功回执老行为不变
 *   6 端到端:真服务端召唤回执 → `describeEntryReceipt` ⇒ 一行里没有内部键、有 Boss 名、长度在两行封顶之内
 *
 * ⚠️ 期望值不从被测实现取:文案模板、示例名字都是本文件里的字面量(Boss 名取自内容表,不取自被测代码)。
 *
 * 运行:`tsx tests/WS-FND-234-receipt-line.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { BOSS_LIST } from '../shared/constants/bosses.ts';
import { REGION_DEFS, SPAWN_POINT, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { describeEntryReceipt } from '../client/src/net/action_entry.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

let seq = 0;
function give(rt: Rt, itemId: number): void {
  seq += 1;
  const src = `seed:${itemId}:${seq}`;
  rt.grantItemSource('p1', src);
  const r = rt.applyInventory('p1', { ops: [{ itemId, delta: 1, source: src }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
}

function world() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  a.runtime.join({ userId: 'p1' });
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}

function altarOfBiome(biome: string): { id: string; x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === biome);
  if (site === undefined) throw new Error(`设计表里没有 ${biome} 群系的祭坛`);
  return { id: site.id, x: site.x, y: site.y };
}

const use = (rt: Rt, itemId: number) => rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId });

/** 原始内部键:玩家不该在飘字条里读到的东西。 */
const RAW_KEYS = ['bossId=', 'altarId=', 'maxHp=', 'players=', 'itemId=', 'consumed='] as const;

test('FND234-1 服务端:八件祭品各自召唤成功 ⇒ 回执 effect.line = 「献上祭品,「<Boss 名>」现身了」,原有键不丢', () => {
  eq(BOSS_LIST.length, 8, '前提:八个 Boss');
  for (const def of BOSS_LIST) {
    const { rt, sim } = world();
    try {
      const altar = altarOfBiome(String(def.biome));
      give(rt, def.summonItem);
      sim.setPlayerPos('p1', altar.x + 1, altar.y + 1);
      const r = use(rt, def.summonItem);
      eq(r.ok, true, `${def.id}:召唤应成功(${r.reason ?? ''})`);
      eq(r.effect?.line, `献上祭品,「${def.name}」现身了`, `${def.id}:回执里有一句人话`);
      eq(r.effect?.bossId, def.id, `${def.id}:原有的 bossId 键还在(224 钉着)`);
      eq(r.effect?.altarId, altar.id, `${def.id}:原有的 altarId 键还在`);
    } finally {
      setActiveNpcs(NPCS);
    }
  }
  /* 字面量对照:不靠内容表也能看出模板长什么样 */
  const { rt, sim } = world();
  try {
    const altar = altarOfBiome('MEADOW');
    give(rt, 734);
    sim.setPlayerPos('p1', altar.x + 2, altar.y);
    eq(use(rt, 734).effect?.line, '献上祭品,「果冻国王·波波大帝」现身了', '草甸:字面量文案');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND234-2 服务端:被拒的召唤(离祭坛远)⇒ 没有 effect.line(失败不能说「现身了」)', () => {
  const { rt, sim } = world();
  try {
    give(rt, 734);
    sim.setPlayerPos('p1', SPAWN_POINT.x, SPAWN_POINT.y);
    const r = use(rt, 734);
    eq(r.ok, false, '前提:被拒');
    eq(r.effect?.line, undefined, '被拒的回执不带 line');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND234-3 客户端:有 line ⇒ 一行就是「使用道具 ✓ <line>」,不含内部键值', () => {
  const line = describeEntryReceipt({
    action: 'USE_ITEM', ok: true, kind: 'OK',
    effect: {
      bossId: 'boss_jelly_king', altarId: 'altar_meadow', maxHp: 2500, players: 1, itemId: 734, consumed: 1,
      line: '献上祭品,「果冻国王·波波大帝」现身了',
    },
  });
  eq(line, '使用道具 ✓ 献上祭品,「果冻国王·波波大帝」现身了', '整行 = 动作名 + ✓ + 那句人话');
  for (const k of RAW_KEYS) ok(!line.includes(k), `不该出现内部键 ${k}(实得:${line})`);
});

test('FND234-4 客户端:line 不是字符串 / 空串 / 只有空白 ⇒ 退回老行为(照旧拼键值),不吞回执', () => {
  for (const bad of [5, '', '   ', null, true]) {
    const line = describeEntryReceipt({
      action: 'USE_ITEM', ok: true, kind: 'OK', effect: { itemId: 734, consumed: 1, line: bad },
    });
    ok(line.startsWith('使用道具 ✓'), `line=${JSON.stringify(bad)}:仍是成功行(实得:${line})`);
    ok(line.includes('itemId=734') && line.includes('consumed=1'), `line=${JSON.stringify(bad)}:退回拼键值(实得:${line})`);
  }
});

test('FND234-5 客户端:失败回执带 line 也不显示;无 line 的成功回执老行为不变', () => {
  const failed = describeEntryReceipt({
    action: 'USE_ITEM', ok: false, kind: 'INVALID', reason: '要站在祭坛旁', effect: { line: '献上祭品,「果冻国王·波波大帝」现身了' },
  });
  eq(failed, '使用道具 ✗ 要站在祭坛旁', '失败只说失败原因');
  const craft = describeEntryReceipt({ action: 'CRAFT', ok: true, kind: 'OK', effect: { itemId: 151, produced: 2 } });
  eq(craft, '合成 ✓ (itemId=151 produced=2)', '无 line ⇒ 合成回执一字不变');
  const rush = describeEntryReceipt({ action: 'START_PARTY', ok: true, kind: 'OK', effect: { rushGrade: 'A', rushScore: 120 } });
  eq(rush, '派对开局 ✓ (rushGrade=A rushScore=120)', '无 line ⇒ 急单评级回执一字不变');
});

test('FND234-6 端到端:真服务端召唤回执 → describeEntryReceipt ⇒ 无内部键、有 Boss 名、两行封顶放得下', () => {
  for (const def of BOSS_LIST) {
    const { rt, sim } = world();
    try {
      const altar = altarOfBiome(String(def.biome));
      give(rt, def.summonItem);
      sim.setPlayerPos('p1', altar.x + 1, altar.y + 1);
      const r = use(rt, def.summonItem);
      eq(r.ok, true, `${def.id}:前提:召唤成功`);
      const text = describeEntryReceipt({ action: 'USE_ITEM', ok: r.ok, kind: r.kind, effect: r.effect });
      for (const k of RAW_KEYS) ok(!text.includes(k), `${def.id}:不该出现 ${k}(实得:${text})`);
      ok(text.includes(def.name), `${def.id}:要读到 Boss 名「${def.name}」(实得:${text})`);
      /* 飘字条 13px、最大宽约 92vw、两行封顶:单行 ≈ 24 个全角字(390 宽屏),两行 ≈ 48;留余量取 40 */
      ok([...text].length <= 40, `${def.id}:一行话不超过 40 字,否则会被两行封顶裁掉(实得 ${[...text].length} 字:${text})`);
    } finally {
      setActiveNpcs(NPCS);
    }
  }
});

report('WS-FND-234');
