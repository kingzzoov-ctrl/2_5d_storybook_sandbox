/**
 * WS-FND-582 · LIFE-B:`state.life` 的初值、旧档补写,以及「回滚到旧代码」与「内存居民路径永生」。
 *
 * 背景:用户 12-07 第六批裁决——居民做到 B 世代更替,寿命基准 960 游戏日,年龄按墙钟计。
 * 本车道只做「席位 + 在位者」:席位行永不归档,在位者的代数、出生时刻、寿数记在 `state.life`,
 * 零迁移(不升 `$v`、不改 DDL、不加阶段值)。旧档里的 19 位席位没有 `life`,首个周期按哈希补初值并固定。
 *
 * 判据:
 *   1 ★ 寿数哈希:基准 = 960 游戏日;寿数落在基准的 0.7~1.3 倍;确定;换居民 / 代数 / 房间会变;
 *     三个金值钉住配方 sha256(roomId|npcId|代数|'life'),补初值的年龄也有金值
 *   2 ★ 旧档补写(内存库与 sqlite 库各跑一遍):19 位席位补到 generation 0、寿数 = 哈希寿数、年龄错开在 0~0.6 个寿命内;
 *     `state.brain` 原样、不凭空长出 `state.breed`、孩子行不被补;补后固定,换个更晚的时钟再补也不改任何人
 *   3 脏的 `state.life`(多种形态)当缺失重补,不抛错
 *   4 ★ 回滚到旧代码:带 `life` 的席位行,旧内核(`readBreedState` / `retireDue` / `listBredChildren`)读不出孩子身份、
 *     极晚的时刻也不归档;`withBreedState` 不吞 `life` 键
 *   5 ★ 内存居民路径(无驱动)无任何更替:不带库 / 带库不带 breed 的 `createNpcLive` 跑很久,行里没有 `life`、全员仍在;
 *     且全仓只有 `breed_driver.ts` 一处 import `npc_life.ts`
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-582-life-state-backfill.test.ts`
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { stripCommentsForAudit } from '../server/src/combat/wiring_ledger.ts';
import { listBredChildren } from '../server/src/npc/breed_driver.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import {
  GAME_DAY_MS, readBreedState, retireDue, withBreedState, type BedRef, type BreedWorldPort,
} from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const lifeMod = await import('../server/src/npc/npc_life.ts').then((m) => m, () => null);
function life(): NonNullable<typeof lifeMod> {
  if (lifeMod === null) throw new Error('npc_life.ts 不存在(改前代码没有这个文件)');
  return lifeMod;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOM = 'room_582';
const NOW = 100 * GAME_DAY_MS;

/** 主世界 19 位 OVERWORLD 居民(`overworld_npcs.ts` 的名册顺序;只有他们在 `npcs` 里有行)。 */
const SEAT_IDS: readonly string[] = [
  'npc_mayor', 'npc_carpenter', 'npc_smith', 'npc_cook', 'npc_merchant', 'npc_alchemist', 'npc_farmer',
  'npc_fisher', 'npc_hermit', 'npc_innkeeper', 'npc_miko', 'npc_captain', 'npc_caravan', 'npc_tamer',
  'npc_ruins_guard', 'npc_scholar', 'npc_baker', 'npc_miner', 'npc_geologist',
];

const BRAIN = { v: 1, x: 10.5, y: 20.5, homeX: 10.5, homeY: 20.5, hp: 1, hunger: 0.2, energy: 0.9, social: 0.1, behavior: 'PATROL' };

function mkSeat(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: `名_${npcId}`, stage: 'ADULT', level: 7, xp: 3,
    classes: { BLACKSMITH: 300 }, traits: [], parents: [], homeRoomId: null, state: { brain: { ...BRAIN } }, ...over,
  };
}

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};
const STORES: ReadonlyArray<readonly [string, () => LivingWorldStore]> = [
  ['memory', () => createMemoryLivingWorldStore()],
  ['sqlite', () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')))],
];

/** 旧内核只问这几件事;床位与互动都不相干。 */
const oldPort: BreedWorldPort = {
  findFreeBed: (): BedRef | null => null,
  reserveBed: (): boolean => false,
  releaseBed: (): void => {},
  isHealthy: (): boolean => true,
  isInCombat: (): boolean => false,
  lastPlayerInteractionMs: (): number | null => null,
};

/* ───────── 1 寿数哈希 ───────── */

test('FND582-1 寿数哈希:基准 960 游戏日、落在 0.7~1.3 倍、确定、随居民 / 代数 / 房间变,三个金值钉住配方', () => {
  const L = life();
  eq(L.LIFE_SPAN_BASE_MS, 960 * GAME_DAY_MS, '基准 = 960 游戏日(用户第六批裁决,没选推荐的 480)');
  eq(L.LIFE_SPAN_MIN_FACTOR, 0.7, '下限系数');
  eq(L.LIFE_SPAN_SPREAD_FACTOR, 0.6, '跨度系数');
  const seen = new Set<number>();
  for (const id of SEAT_IDS) {
    for (let g = 0; g < 6; g += 1) {
      const s = L.lifeSpanMs(ROOM, id, g);
      ok(s >= L.LIFE_SPAN_BASE_MS * 0.7 && s < L.LIFE_SPAN_BASE_MS * 1.3, `${id} 第 ${g} 任寿数 ${s} 在 0.7~1.3 倍内`);
      eq(L.lifeSpanMs(ROOM, id, g), s, `${id} 第 ${g} 任寿数是确定的`);
      ok(Number.isSafeInteger(s), '寿数是整数毫秒');
      seen.add(s);
    }
  }
  ok(seen.size > 100, `114 个(居民 × 代数)寿数基本各不相同,实得 ${seen.size} 个不同值`);
  ok(L.lifeSpanMs('room_other', 'npc_mayor', 0) !== L.lifeSpanMs(ROOM, 'npc_mayor', 0), '换房间寿数会变');
  eq(L.lifeSpanMs(ROOM, 'npc_mayor', 0), 1089698453, '金值:镇长第 0 任');
  eq(L.lifeSpanMs(ROOM, 'npc_mayor', 1), 1107152827, '金值:镇长第 1 任');
  eq(L.lifeSpanMs(ROOM, 'npc_carpenter', 0), 893200459, '金值:木匠第 0 任');
  eq(L.lifeSpanMs(ROOM, 'npc_smith', 0), 1118735040, '金值:铁匠第 0 任');
  eq(NOW - L.initialLife(ROOM, 'npc_mayor', NOW).bornAtMs, 309783839, '金值:镇长补初值时的年龄');
  eq(NOW - L.initialLife(ROOM, 'npc_carpenter', NOW).bornAtMs, 523091477, '金值:木匠补初值时的年龄');
  eq(NOW - L.initialLife(ROOM, 'npc_smith', NOW).bornAtMs, 500585893, '金值:铁匠补初值时的年龄');
  const lf = L.initialLife(ROOM, 'npc_mayor', NOW);
  ok(!L.isLifeDue(lf, NOW) && !L.isElder(lf, NOW), '补出来的年龄在暮年线以下');
  const exact = { generation: 0, bornAtMs: 0, spanMs: 1000 };
  ok(!L.isLifeDue(exact, 999) && L.isLifeDue(exact, 1000) && L.isLifeDue(exact, 1001), '到寿是 ≥:差 1 毫秒不到,恰好到');
  ok(!L.isElder(exact, 849) && L.isElder(exact, 850), '暮年线 = 0.85 个寿命,恰好算');
});

/* ───────── 2 旧档补写 ───────── */

test('FND582-2 旧档补写:19 位席位补到第 0 任、年龄错开、brain 原样、不碰孩子;补后固定,换更晚的时钟再补也不改(内存库与 sqlite 库)', () => {
  const L = life();
  for (const [label, mk] of STORES) {
    const store = mk();
    for (const id of SEAT_IDS) store.upsertNpc(mkSeat(id));
    const kid = mkSeat('npc_kid_582', {
      stage: 'CHILD', level: 1, xp: 0, classes: {}, traits: ['慷慨'], parents: ['npc_mayor', 'npc_smith'],
      state: withBreedState({}, { bornAtMs: NOW - GAME_DAY_MS, bed: { homeRoomId: 'room@4,4', bedKey: 'bed@6,6#0' } }),
    });
    store.upsertNpc(kid);
    const before = new Map(store.listNpcs(ROOM).map((r) => [r.npcId, structuredClone(r)]));

    const done = L.backfillLives(store, ROOM, NOW);
    eq(done, [...SEAT_IDS].sort(), `${label}:19 位席位都补了(升序),孩子没补`);
    eq(store.getNpc('npc_kid_582'), kid, `${label}:孩子行原样`);
    const ages = new Set<number>();
    for (const id of SEAT_IDS) {
      const row = store.getNpc(id)!;
      const was = before.get(id)!;
      const lf = L.readLifeState(row.state);
      ok(lf !== undefined, `${label}:${id} 有 life`);
      if (lf === undefined) continue;
      eq(lf.generation, 0, `${label}:${id} 补到第 0 任`);
      eq(lf.spanMs, L.lifeSpanMs(ROOM, id, 0), `${label}:${id} 寿数 = 哈希寿数`);
      const age = NOW - lf.bornAtMs;
      ok(age >= 0 && age <= L.LIFE_BACKFILL_MAX_AGE_RATIO * lf.spanMs, `${label}:${id} 年龄 ${age} 在 0~0.6 个寿命内`);
      ages.add(age);
      eq(row.state.brain, was.state.brain, `${label}:${id} brain 原样`);
      eq(row.state.breed, undefined, `${label}:${id} 不凭空长出 breed`);
      eq({ ...row, state: {} }, { ...was, state: {} }, `${label}:${id} state 之外的列原样`);
      eq(Object.keys(row.state).sort(), ['brain', 'life'], `${label}:${id} state 里只多了 life 一个键`);
    }
    eq(ages.size, SEAT_IDS.length, `${label}:19 位的年龄各不相同(错开)`);
    eq(L.succeedOneSeat(store, ROOM, NOW), null, `${label}:补完当刻没有人到寿`);

    /* 补后固定:重启(换一个更晚的时钟再补)不改任何人的 life。 */
    const frozen = store.listNpcs(ROOM).map((r) => JSON.stringify(r));
    eq(L.backfillLives(store, ROOM, NOW), [], `${label}:第二次补什么都不补`);
    eq(L.backfillLives(store, ROOM, NOW + 7 * GAME_DAY_MS), [], `${label}:换更晚的时钟再补也什么都不补`);
    eq(store.listNpcs(ROOM).map((r) => JSON.stringify(r)), frozen, `${label}:重启不改任何人的年龄与寿数`);
  }
});

/* ───────── 3 脏值 ───────── */

test('FND582-3 脏的 state.life(缺字段 / 类型错 / 越界 / 非对象)当缺失重补,不抛错;合法的不动', () => {
  const L = life();
  const dirty: ReadonlyArray<readonly [string, unknown]> = [
    ['代数为负', { generation: -1, bornAtMs: 5, spanMs: 100 }],
    ['代数非整数', { generation: 1.5, bornAtMs: 5, spanMs: 100 }],
    ['出生时刻是字符串', { generation: 0, bornAtMs: '5', spanMs: 100 }],
    ['寿数为 0', { generation: 0, bornAtMs: 5, spanMs: 0 }],
    ['寿数为负', { generation: 0, bornAtMs: 5, spanMs: -3 }],
    ['缺寿数', { generation: 0, bornAtMs: 5 }],
    ['是数组', [1, 2, 3]],
    ['是字符串', 'oops'],
    ['是 null', null],
  ];
  for (const [label, mk] of STORES) {
    const store = mk();
    dirty.forEach(([, v], i) => store.upsertNpc(mkSeat(`npc_d${i}`, { state: { brain: { ...BRAIN }, life: v } })));
    const good = { generation: 4, bornAtMs: 123, spanMs: 456_000 };
    store.upsertNpc(mkSeat('npc_good', { state: { brain: { ...BRAIN }, life: good } }));
    dirty.forEach(([name, v]) => eq(L.readLifeState({ life: v }), undefined, `${label}:${name} 读成缺失`));
    const done = L.backfillLives(store, ROOM, NOW);
    eq(done, dirty.map((_, i) => `npc_d${i}`).sort(), `${label}:脏的都重补,合法的不补`);
    eq(L.readLifeState(store.getNpc('npc_good')!.state), good, `${label}:合法的 life 一个字不动`);
    for (let i = 0; i < dirty.length; i += 1) {
      eq(L.readLifeState(store.getNpc(`npc_d${i}`)!.state)?.generation, 0, `${label}:${dirty[i]![0]} 重补成第 0 任`);
    }
  }
});

/* ───────── 4 回滚到旧代码 ───────── */

test('FND582-4 回滚兼容:带 life 的席位行在旧内核眼里仍是普通原居民(不是孩子、极晚也不归档),withBreedState 不吞 life', () => {
  const L = life();
  const genes = { skin: 11, hair: 22, outfit: 33 };
  const lf = { generation: 3, bornAtMs: 1000, spanMs: 2000 };
  const seat = mkSeat('npc_x', { state: { brain: { ...BRAIN }, breed: { lastBredAtMs: 5, genes }, life: lf } });
  eq(readBreedState(seat.state), { lastBredAtMs: 5, genes }, '旧内核读 breed:不认 life,没有出生时刻与床位');
  for (const [label, mk] of STORES) {
    const store = mk();
    store.upsertNpc(seat);
    for (const now of [0, NOW, 10_000 * GAME_DAY_MS, Number.MAX_SAFE_INTEGER]) {
      eq(retireDue(store, oldPort, ROOM, now, mulberry32(1)), { retired: [], skipped: [] }, `${label}:旧内核 now=${now} 不归档席位`);
    }
    eq(store.getNpc('npc_x'), seat, `${label}:行原样`);
    eq(store.listGenealogy(ROOM, 10), [], `${label}:没有归档`);
    eq(listBredChildren(store, ROOM), [], `${label}:不被列进孩子名册(没有出生时刻与床位)`);
    eq(store.getNpc('npc_x')!.stage, 'ADULT', `${label}:阶段仍是 ADULT(没有旧代码读不懂的值)`);
  }
  eq(withBreedState(seat.state, { lastBredAtMs: 9 }).life, lf, '旧内核写回 breed 时 life 键被带着走');
  eq(L.readLifeState(withBreedState(seat.state, { lastBredAtMs: 9 })), lf, '带着走之后新代码仍读得出');
  /* 旧档(没有 life)被新代码读:不抛、算缺失、仍是席位。 */
  const old = mkSeat('npc_old');
  eq(L.readLifeState(old.state), undefined, '旧档行没有 life:读成缺失');
  const store = createMemoryLivingWorldStore();
  store.upsertNpc(old);
  eq(L.seatRows(store, ROOM).map((r) => r.npcId), ['npc_old'], '旧档行是席位');
});

/* ───────── 5 内存居民路径永生 ───────── */

const WSIZE = 200;
const DEFS: readonly NpcDef[] = [['npc_w_a', 105, 105], ['npc_w_b', 111, 107], ['npc_w_c', 107, 113]].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
function mkWorld(): NpcLiveWorld {
  return {
    mapSize: () => WSIZE,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
    },
  };
}

test('FND582-5 内存居民路径(无驱动)无任何更替:不带库 / 带库不带 breed 跑很久,行里没有 life、全员仍在;更替入口只在 breed_driver.ts 手里', () => {
  const rigs: ReadonlyArray<readonly [string, LivingWorldStore | undefined]> = [
    ['内存库(不传库)', undefined],
    ['持久库、不传 breed', createMemoryLivingWorldStore()],
  ];
  for (const [label, store] of rigs) {
    const live = createNpcLive(mkWorld(), DEFS, ROOM, 7, store);
    for (let f = 1; f <= 2000; f += 1) live.tick(f);
    eq(live.breedStats(), null, `${label}:没有调度者`);
    const rows = live.livingStore().listNpcs(ROOM);
    eq(rows.map((r) => r.npcId).sort(), DEFS.map((d) => d.id).sort(), `${label}:全员仍在`);
    for (const r of rows) {
      eq(r.stage, 'ADULT', `${label}:${r.npcId} 仍是 ADULT`);
      eq(r.state.life, undefined, `${label}:${r.npcId} 没有 life`);
    }
    eq(live.livingStore().listChronicle(ROOM, 10), [], `${label}:史册空`);
    eq(live.livingStore().listGenealogy(ROOM, 10), [], `${label}:没有归档`);
  }
  const importers: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts') && /from\s+'[^']*npc_life\.ts'/.test(readFileSync(p, 'utf8'))) importers.push(p.slice(ROOT.length + 1).split('\\').join('/'));
    }
  };
  walk(join(ROOT, 'server/src'));
  /* 「只有调度者引入」已过时:npc_live 读行里的 life,npc_sim 只引类型。要守的仍是「没有调度者就没有更替」,
     所以引入方逐一登记,除调度者外逐名放行:只许纯读取函数或类型,新引入方、新名字一律红。 */
  eq(importers.sort(), ['server/src/npc/breed_driver.ts', 'server/src/npc/npc_live.ts', 'server/src/npc/npc_sim.ts'], '引入 npc_life.ts 的文件逐一登记');
  const values = (rel: string): string[] => {
    const out: string[] = [];
    for (const m of stripCommentsForAudit(readFileSync(join(ROOT, rel), 'utf8')).matchAll(/^(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+'[^']*npc_life\.ts'/gm)) {
      if (m[1] !== undefined) continue;
      const clause = m[2]!.trim();
      if (!/^\{[^}]*\}$/.test(clause)) { out.push(clause); continue; }
      out.push(...clause.slice(1, -1).split(',').map((x) => x.trim()).filter((x) => x !== '' && !x.startsWith('type ')));
    }
    return out.sort();
  };
  eq(values('server/src/npc/npc_live.ts'), ['readLifeState'], 'npc_live 只拿纯读取函数,拿不到更替入口');
  eq(values('server/src/npc/npc_sim.ts'), [], 'npc_sim 只引类型');
  const liveSrc = readFileSync(join(ROOT, 'server/src/npc/npc_live.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(/persistent\s*&&\s*breed\s*!==\s*undefined/.test(liveSrc), '调度者仍只在「持久库 + breed」两者齐备时才建');
});

const failed = report('WS-FND-582-life-state-backfill');
process.exit(failed > 0 ? 1 : 0);
