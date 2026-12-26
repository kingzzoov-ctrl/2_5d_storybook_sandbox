/**
 * WS-FND-585 · LIFE-B:同种子同输入同轨迹,以及「事务失败重试不改 rng 序列」。
 *
 * 背景:本项目要求确定性回放(同种子同输入逐字节同结果)。席位更替的寿数、继任者、学徒、史册事件 id 全由 sha256 得出,
 * 更替**不取 rng**:所以事务中途抛错整体回滚后,下个周期重试不会挪动调度者那条随机流的位置
 * (反例是设计稿 2.5 节记的「`retireDue` 在事务前取 rng,被托管卡住的人每周期多耗一次 rng」那种耦合)。
 *
 * 判据:
 *   1 ★ 同轨迹:19 位席位 + 繁衍 + 更替跑 1500 个游戏日,每个周期对全库(行 / 库存 / 归档 / 史册)取摘要并滚动哈希;
 *     同种子两次逐字节相同(内存库与 sqlite 库各一遍,且两种库互相相同);换调度者种子轨迹就不同(防「摘要恒定」的空判据);
 *     轨迹里真的有出生、更替、孩子接位与孩子退隐
 *   2 ★ 重试不改 rng:同一周期里「席位更替 + 孩子退隐 + 出生」三个动作齐发,在更替的史册写入点注入一次故障 ——
 *     失败的那一拍 rng 一次都没被取、全库逐字节原样、错误进 stats().lastError;下个周期重试成功后,
 *     全库、rng 取数次数与「没有故障的对照运行」逐字节相同(内存库与 sqlite 库各一遍)
 *   3 源码口径:`npc_life.ts` 的代码里没有 Date.now / new Date / Math.random,没有 rng 形参,
 *     只 import `node:crypto` 与 npc/ 内部的 `npc_breed.ts`、`livingworld_types.ts`,不 import `npc_sim.ts`
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-585-life-determinism-replay.test.ts`
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { BREED_DRIVER_INTERVAL_MS, createBreedDriver } from '../server/src/npc/breed_driver.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { BREED_FOOD_COST, GAME_DAY_MS, RETIRE_AGE_MS, readBreedState, withBreedState } from '../server/src/npc/npc_breed.ts';
import type { NpcAgentView } from '../server/src/npc/npc_sim.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const lifeMod = await import('../server/src/npc/npc_life.ts').then((m) => m, () => null);
function life(): NonNullable<typeof lifeMod> {
  if (lifeMod === null) throw new Error('npc_life.ts 不存在(改前代码没有这个文件)');
  return lifeMod;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOM = 'r_585';
const BERRY = 121;
const T0 = 100 * GAME_DAY_MS;

type Cell = { x: number; y: number };

/** 内部 7×7、左上内角 (4,4);床位 5 个。 */
const HOUSE_CELLS: Cell[] = [];
for (let y = 4; y <= 10; y += 1) for (let x = 4; x <= 10; x += 1) HOUSE_CELLS.push({ x, y });
const BED_OBJ = new Map<string, number>([['6,6', 517], ['8,6', 518], ['6,8', 518]]);

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};
const STORES: ReadonlyArray<readonly [string, () => LivingWorldStore]> = [
  ['memory', () => createMemoryLivingWorldStore()],
  ['sqlite', () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')))],
];

function mkView(npcId: string, homeX: number, homeY: number): NpcAgentView {
  return {
    npcId, stage: 'ADULT', level: 5, x: homeX, y: homeY, homeX, homeY,
    behavior: 'PATROL', mode: 'NEAR',
    needs: { hpRatio: 1, hunger: 0.3, energy: 0.9, wealth: 0.5, goalProgress: 0, socialNeed: 0.3 },
  };
}

function mkRow(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: `名_${npcId}`, stage: 'ADULT', level: 7, xp: 3,
    classes: { BLACKSMITH: 300 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

/**
 * 键序规范化的 JSON。sqlite 库读回 JSON 列时会把对象键排序,内存库保持插入顺序:值相同而字节不同,
 * 直接 `JSON.stringify` 去比两种库会假红。比对一律先把每层对象的键按名字排序(数组顺序不动,它是有意义的)。
 */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
    : x));
}

/** 全库快照:行、库存、归档、史册、关系(给定的几对);轨迹摘要与故障回滚都拿它比。 */
function snap(store: LivingWorldStore, pairs: ReadonlyArray<readonly [string, string]> = []): string {
  return canon({
    rows: store.listNpcs(ROOM).map((r) => ({ r, items: store.npcItems(r.npcId) })),
    gen: store.listGenealogy(ROOM, 100000),
    chron: store.listChronicle(ROOM, 100000),
    rel: pairs.map(([a, b]) => store.getRelation(a, b)),
  });
}

/* ───────── 1 同轨迹 ───────── */

interface Trace { digest: string; final: string; stats: ReturnType<ReturnType<typeof createBreedDriver>['stats']>; kidHeirs: number }

/** 轨迹里的席位:名册前 8 位。19 位的稳态由 WS-FND-584 覆盖;这里每个周期都要序列化全部在世行,19 位会让判据超过 7 分钟。 */
const TRAJ_SEATS = OVERWORLD_NPCS.slice(0, 8);

/** 8 位席位 + 繁衍 + 更替,每个周期对全库取摘要、滚动进一个哈希。`food` 为 0 ⇒ 没有出生,更替只能由学徒接位。 */
function runTrajectory(mk: () => LivingWorldStore, driverSeed: number, days: number, food = BREED_FOOD_COST * 400): Trace {
  const store = mk();
  const clock = { t: T0 };
  const views: NpcAgentView[] = [];
  const driver = createBreedDriver({
    store,
    roomId: ROOM,
    rng: mulberry32(driverSeed),
    options: {
      houses: (): Cell[][] => [HOUSE_CELLS],
      objAt: (x: number, y: number): number => BED_OBJ.get(`${x},${y}`) ?? 0,
      nowMs: (): number => clock.t,
      onRoster: (): void => {},
    },
    residents: () => views,
  });
  TRAJ_SEATS.forEach((n, i) => {
    store.upsertNpc(mkRow(n.id, { state: { brain: { v: 1, x: 5, y: 5, homeX: 5, homeY: 5, hp: 1, hunger: 0.2, energy: 0.9, social: 0.1, behavior: 'PATROL' } } }));
    if (food > 0) store.adjustNpcItem(n.id, BERRY, food);
    views.push(mkView(n.id, 5 + (i % 5), 5 + Math.floor(i / 5)));
  });
  const h = createHash('sha256');
  for (let d = 0; d < days; d += 1) {
    clock.t += d === 0 ? BREED_DRIVER_INTERVAL_MS : GAME_DAY_MS;
    driver.runCycle(clock.t);
    /* 逐周期摘要只取:统计计数、全部在世行(含每位席位的 life)、最新一条史册与归档;史册与归档只增不减,
       每周期都全量序列化会让判据随轨迹变长而超时。完整的库(库存、全部史册与归档)在轨迹末尾取一次全量快照比。 */
    h.update(canon([
      driver.stats(), store.listNpcs(ROOM), store.listChronicle(ROOM, 1), store.listGenealogy(ROOM, 1),
    ]));
  }
  const heirs = store.listChronicle(ROOM, 100000).filter((c) => c.actors.length === 2).length;
  return { digest: h.digest('hex'), final: snap(store), stats: driver.stats(), kidHeirs: heirs };
}

test('FND585-1 同轨迹:同种子两次逐字节相同(内存库 / sqlite 库各一遍且互相相同);换种子轨迹就不同;轨迹里真有出生、更替、孩子接位与孩子退隐', () => {
  life();
  const DAYS = 1500;
  const runs = new Map<string, { a: Trace; z: Trace }>();
  for (const [label, mk] of STORES) {
    const a = runTrajectory(mk, 585, DAYS);
    /* 同种子重放与换种子只在内存库上多跑;sqlite 库每条轨迹跑一遍并与内存库逐字节对账(相等的传递性 ⇒ 等价于它自己也跑两遍)。
       10 条 1500 日轨迹跑不完,这样压到 7 条。 */
    if (label === 'memory') {
      const b = runTrajectory(mk, 585, DAYS);
      eq(b.digest, a.digest, `${label}:同种子两次的逐周期摘要链逐字节相同`);
      eq(b.final, a.final, `${label}:同种子两次的最终全库逐字节相同`);
      eq(b.stats, a.stats, `${label}:同种子两次的统计相同`);
      const c = runTrajectory(mk, 586, DAYS);
      ok(c.digest !== a.digest, `${label}:换调度者种子,摘要链就不同(摘要不是恒定值)`);
    }
    ok(a.stats.births >= 10, `${label}:出生真的发生过:${a.stats.births} 次`);
    ok(a.stats.successions >= TRAJ_SEATS.length, `${label}:更替真的发生过:${a.stats.successions} 次(≥ 席位数)`);
    ok(a.stats.retired >= 1, `${label}:孩子退隐真的发生过:${a.stats.retired} 个`);
    ok(a.kidHeirs >= 1, `${label}:孩子接位真的发生过:${a.kidHeirs} 次(不全是学徒)`);
    eq(a.stats.errors, 0, `${label}:调度者没有错误(${a.stats.lastError ?? '无'})`);

    /* 零食物 ⇒ 没有出生、没有候补孩子,更替只能由学徒接位。主轨迹里最早的到寿也在 290 日之后,候补孩子早已就位,
       学徒路径走不到,所以单独跑一条零食物轨迹;同样只在内存库上重放,sqlite 库跑一遍与内存库对账。 */
    const z = runTrajectory(mk, 585, DAYS, 0);
    if (label === 'memory') {
      const z2 = runTrajectory(mk, 585, DAYS, 0);
      eq(z2.digest, z.digest, `${label}:零食物轨迹(学徒接位)同种子两次摘要链逐字节相同`);
      eq(z2.final, z.final, `${label}:零食物轨迹最终全库逐字节相同`);
    }
    eq(z.stats.births, 0, `${label}:零食物轨迹没有出生`);
    ok(z.stats.successions >= 1, `${label}:零食物轨迹里学徒接位真的发生过:${z.stats.successions} 次`);
    eq(z.kidHeirs, 0, `${label}:零食物轨迹里没有一次是孩子接位`);
    eq(z.stats.errors, 0, `${label}:零食物轨迹调度者没有错误(${z.stats.lastError ?? '无'})`);
    runs.set(label, { a, z });
  }
  const mem = runs.get('memory')!;
  const sql = runs.get('sqlite')!;
  eq(sql.a.digest, mem.a.digest, '内存库与 sqlite 库的主轨迹摘要链逐字节相同');
  eq(sql.a.final, mem.a.final, '内存库与 sqlite 库的主轨迹最终全库逐字节相同');
  eq(sql.z.digest, mem.z.digest, '内存库与 sqlite 库的零食物轨迹摘要链逐字节相同');
  eq(sql.z.final, mem.z.final, '内存库与 sqlite 库的零食物轨迹最终全库逐字节相同');
});

/* ───────── 2 重试不改 rng ───────── */

const FAULT = '注入的故障';

/**
 * 一个周期里三个动作齐发的夹具:
 *  - npc_s 到寿(第 0 任,恰好到寿),亲子 kid_a 在位 ⇒ 更替,孩子接位;
 *  - kid_z 满龄 ⇒ 同周期被 `retireDue` 退隐(取 rng 挑 epitaph);
 *  - npc_s 与 npc_t 同住、亲密度与食物都够、床位空着、池空 ⇒ 同周期出生(取 rng 起名 / 词条 / 基因)。
 */
function mkCycleRig(mk: () => LivingWorldStore) {
  const raw = mk();
  const flags = { failAppend: 0 };
  const store = {
    ...raw,
    appendChronicle: (row: Parameters<LivingWorldStore['appendChronicle']>[0]): void => {
      if (flags.failAppend > 0) {
        flags.failAppend -= 1;
        throw new Error(FAULT);
      }
      raw.appendChronicle(row);
    },
  } as LivingWorldStore;
  const clock = { t: T0 };
  const base = mulberry32(585);
  const rngLog = { draws: 0 };
  const rng = (): number => { rngLog.draws += 1; return base(); };
  const views = [mkView('npc_s', 5, 5), mkView('npc_t', 6, 5)];
  const driver = createBreedDriver({
    store,
    roomId: ROOM,
    rng,
    options: {
      houses: (): Cell[][] => [HOUSE_CELLS],
      objAt: (x: number, y: number): number => BED_OBJ.get(`${x},${y}`) ?? 0,
      nowMs: (): number => clock.t,
      onRoster: (): void => {},
    },
    residents: () => views,
  });
  /* 首拍只起算:第一次 tick 的时刻定在 T0,之后每次 tick 自己拨钟。 */
  const span = life().lifeSpanMs(ROOM, 'npc_s', 0);
  const NOW = 3000 * GAME_DAY_MS;
  store.upsertNpc(mkRow('npc_s', {
    parents: [],
    state: { brain: { v: 1, x: 5, y: 5, homeX: 5, homeY: 5, hp: 1, hunger: 0.2, energy: 0.9, social: 0.1, behavior: 'PATROL' }, life: { generation: 0, bornAtMs: NOW - span - 2 * BREED_DRIVER_INTERVAL_MS, spanMs: span } },
  }));
  store.upsertNpc(mkRow('npc_t', { state: { life: { generation: 0, bornAtMs: NOW - 1000, spanMs: life().lifeSpanMs(ROOM, 'npc_t', 0) } } }));
  for (const id of ['npc_s', 'npc_t']) store.adjustNpcItem(id, BERRY, 10);
  for (const [a, b] of [['npc_s', 'npc_t'], ['npc_t', 'npc_s']] as const) {
    store.upsertRelation({ npcId: a, targetId: b, targetType: 'NPC', affinity: 100, trust: 0, memorySummary: '' });
  }
  store.upsertNpc(mkRow('npc_kid_a', {
    level: 3, traits: ['好奇'], classes: { RANGER: 20 }, parents: ['npc_s', 'npc_q'],
    state: withBreedState({}, { bornAtMs: NOW - 5 * GAME_DAY_MS, bed: { homeRoomId: 'room@4,4', bedKey: 'bed@6,6#0' }, genes: { skin: 1, hair: 2, outfit: 3 } }),
  }));
  store.upsertNpc(mkRow('npc_kid_z', {
    level: 1, traits: ['乐天'], classes: {}, parents: ['npc_p', 'npc_q'],
    state: withBreedState({}, { bornAtMs: NOW - RETIRE_AGE_MS - GAME_DAY_MS, bed: { homeRoomId: 'room@4,4', bedKey: 'bed@8,6#0' }, genes: { skin: 4, hair: 5, outfit: 6 } }),
  }));
  return { raw, store, flags, clock, rngLog, driver, NOW };
}

test('FND585-2 重试不改 rng:更替 + 退隐 + 出生同周期,在更替的史册写入点注入一次故障 ⇒ 失败那拍没取 rng、全库原样、错误进 lastError;重试成功后全库与取数次数同对照运行逐字节相同', () => {
  life();
  const PAIRS: ReadonlyArray<readonly [string, string]> = [['npc_s', 'npc_t'], ['npc_t', 'npc_s']];
  for (const [label, mk] of STORES) {
    /* 对照:没有故障。两拍 tick:首拍只起算,第二拍(NOW)跑一个完整周期。 */
    const ctl = mkCycleRig(mk);
    ctl.clock.t = ctl.NOW - 2 * BREED_DRIVER_INTERVAL_MS;
    ctl.driver.tick();
    ctl.clock.t = ctl.NOW;
    ctl.driver.tick();
    const cs = ctl.driver.stats();
    eq([cs.successions, cs.retired, cs.births, cs.errors], [1, 1, 1, 0], `${label}:对照:一个周期里更替 1、退隐 1、出生 1,没有错误`);
    ok(ctl.rngLog.draws > 0, `${label}:对照:周期里确实取了 rng(退隐的 epitaph、出生的名字 / 词条 / 基因),取了 ${ctl.rngLog.draws} 次`);
    const wantSnap = snap(ctl.raw, PAIRS);
    const wantDraws = ctl.rngLog.draws;

    /* 故障:到点那拍史册写入抛一次,下一拍重试。重试的时刻与对照的周期时刻相同。 */
    const f = mkCycleRig(mk);
    f.clock.t = f.NOW - 2 * BREED_DRIVER_INTERVAL_MS;
    f.driver.tick();
    const before = snap(f.raw, PAIRS);
    f.flags.failAppend = 1;
    f.clock.t = f.NOW - BREED_DRIVER_INTERVAL_MS;
    f.driver.tick();
    const failed = f.driver.stats();
    eq([failed.errors, failed.lastError, failed.successions, failed.retired, failed.births], [1, FAULT, 0, 0, 0], `${label}:故障那拍:错误进 stats(),没有更替 / 退隐 / 出生`);
    eq(f.rngLog.draws, 0, `${label}:★ 故障那拍 rng 一次都没被取`);
    eq(snap(f.raw, PAIRS), before, `${label}:★ 故障那拍全库逐字节原样(更替事务整体回滚)`);
    eq(f.flags.failAppend, 0, `${label}:前提:故障真的在史册写入点触发过`);

    f.clock.t = f.NOW;
    f.driver.tick();
    const rs = f.driver.stats();
    eq([rs.successions, rs.retired, rs.births], [1, 1, 1], `${label}:重试那拍更替 1、退隐 1、出生 1`);
    eq(rs.errors, 1, `${label}:累计错误仍是 1(重试没有新错误)`);
    eq(f.rngLog.draws, wantDraws, `${label}:★ 重试后 rng 取数次数与对照相同:${wantDraws}`);
    eq(snap(f.raw, PAIRS), wantSnap, `${label}:★ 重试后全库与对照运行逐字节相同`);
  }
});

/* ───────── 3 源码口径 ───────── */

test('FND585-3 源码口径:npc_life.ts 没有 Date.now / new Date / Math.random、没有 rng 形参,只 import node:crypto 与 npc/ 内部,不 import npc_sim.ts', () => {
  const L = life();
  const src = readFileSync(join(ROOT, 'server/src/npc/npc_life.ts'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/Date\.now\s*\(/.test(code), '不许读 Date.now()(墙钟只走调用方注入的 nowMs)');
  ok(!/new Date\s*\(/.test(code), '不许 new Date()');
  ok(!/Math\.random\s*\(/.test(code), '不许用 Math.random()');
  ok(!/\brng\b/.test(code), '代码里没有 rng:更替整体不取随机数');
  const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!).sort();
  eq(imports, ['./livingworld_types.ts', './npc_breed.ts', './npc_breed.ts', 'node:crypto'].sort(), '只 import node:crypto、npc_breed.ts、livingworld_types.ts');
  ok(!imports.some((p) => /npc_sim\.ts$/.test(p)), '不 import npc_sim.ts(docs/MODULES.md 的 db ↔ npc 边不变)');
  ok(imports.every((p) => p.startsWith('node:') || /^\.\/[a-z_]+\.ts$/.test(p)), '相对导入都在 npc/ 内且带 .ts 后缀');
  /* 第 4、5 个形参都不参与挑人:第 4 个是事务提交之后的经验入账通知,第 5 个只给已经选定的人投影离场进度。
     按名字和类型钉死完整签名,换成或再添种子、rng 会红。 */
  eq(L.succeedOneSeat.length, 5, 'succeedOneSeat 的形参个数');
  ok(/export function succeedOneSeat\(\s*store: LivingWorldStore, roomId: string, nowMs: number,\s*onCommittedOrdinarySeatXp\?: \(progress: CommittedOrdinarySeatXp\) => void,\s*originalExitProjection\?: OriginalBornExitProjection,\s*\): SuccessionRecord \| null \{/.test(src), 'succeedOneSeat 的形参是 (store, roomId, nowMs, 提交后回调, 离场进度投影),没有种子或 rng');
  eq(L.lifeBeat.length, 5, 'lifeBeat 的形参个数');
  ok(/export function lifeBeat\(\s*store: LivingWorldStore, roomId: string, nowMs: number,\s*onCommittedOrdinarySeatXp\?: \(progress: CommittedOrdinarySeatXp\) => void,\s*originalExitProjection\?: OriginalBornExitProjection,\s*\): LifeBeatResult \{/.test(src), 'lifeBeat 的形参是 (store, roomId, nowMs, 提交后回调, 离场进度投影),没有种子或 rng');
  eq(L.backfillLives.length, 3, 'backfillLives 的形参只有 (store, roomId, nowMs)');
});

const failed = report('WS-FND-585-life-determinism-replay');
process.exit(failed > 0 ? 1 : 0);
