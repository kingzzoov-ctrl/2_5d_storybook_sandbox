/**
 * WS-FND-580 · LIFE-A 内核收口:「原居民不被归档」是内核契约,不是接线行为。
 *
 * 背景:用户 12-07 第五批裁决「初始居民也不隐退」。此前这条只靠两处接线成立 ——
 * 调度者的端口对原居民恒回 null(互动墙钟只记孩子),内核里「没有起点就不退」是 `retireReasonOf` 的一个副作用。
 * 端口一旦回了数(别的接线、别的车道),被搭过话的原居民 14 个游戏日后就会被退隐(旧 WS-FND-509-2 守的正是这个)。
 * LIFE-A 把「无人搭话即退隐」整体删除,并把契约写在内核函数上:`retireDue` 只处理带 `state.breed.bornAtMs` 的行。
 *
 * 判据:
 *   1 ★ 契约:没有可用 bornAtMs 的行(缺失 / 脏值),在任意「现在时刻」和任意互动记录下,`retireDue` 都不归档、行不变、不放床
 *   2 ★ 内核不读互动记录:端口的 `lastPlayerInteractionMs` 一被调用就抛错,`retireDue` 照常工作且一次都没调它
 *   3 带 bornAtMs 的行只因年龄退隐:未满龄不退(含越过旧 14 游戏日线、互动记录再旧),满龄退隐且原因是 AGE
 *   4 同一批里原居民与满龄孩子并存:只退孩子、原居民不占 `MAX_RETIRE_PER_CALL` 名额,限流照旧
 *   5 ★ 旧档兼容:带残留 `engagedAt` 字段的旧行(两种落点、含脏值)读出不报错、不退隐、行原样保留;
 *     `withBreedState` 不吞未知键;满龄的旧行照常退隐。内存库与 sqlite 库各跑一遍,不升 `$v`、不改 DDL
 *   6 ★ 删除不复活:`RETIRE_IDLE_MS` 不再导出;内核代码里没有 `'IDLE'` 与对 `lastPlayerInteractionMs` 的调用;
 *     调度者与接线层的代码里没有 `noteEngage` / `engagedAt`
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-580-retire-kernel-contract.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { LIVING_WORLD_DDL } from '../server/src/db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import * as kernel from '../server/src/npc/npc_breed.ts';
import {
  GAME_DAY_MS, MAX_RETIRE_PER_CALL, RETIRE_AGE_MS, readBreedState, retireDue, withBreedState,
  type BedRef, type BreedWorldPort,
} from '../server/src/npc/npc_breed.ts';

const ROOM = 'room_580';
const NOW = 100 * GAME_DAY_MS;
/** 已删除的「无人搭话即退隐」规则的旧门槛(14 个游戏日);只用来钉「越过旧线也不退」。 */
const OLD_IDLE_LINE_MS = 14 * GAME_DAY_MS;

/** 只服务 `retireDue` 的假世界:床位全不相干,互动记录可随意给,并数着它被问了几次。 */
class FakePort implements BreedWorldPort {
  readonly interaction = new Map<string, number>();
  interactionCalls = 0;
  releaseCalls = 0;
  findFreeBed(_roomId: string): BedRef | null { return null; }
  reserveBed(_bed: BedRef): boolean { return false; }
  releaseBed(_bed: BedRef): void { this.releaseCalls += 1; }
  isHealthy(_npcId: string): boolean { return true; }
  isInCombat(_npcId: string): boolean { return false; }
  lastPlayerInteractionMs(npcId: string): number | null {
    this.interactionCalls += 1;
    return this.interaction.get(npcId) ?? null;
  }
}

/** 一问就抛:内核若还在读互动记录,`retireDue` 会当场炸。 */
class ThrowingPort extends FakePort {
  lastPlayerInteractionMs(_npcId: string): number | null {
    this.interactionCalls += 1;
    throw new Error('内核不该读互动记录');
  }
}

function mkNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

function kid(npcId: string, ageMs: number, extraBreed: Record<string, unknown> = {}): NpcRow {
  return mkNpc(npcId, { state: { breed: { bornAtMs: NOW - ageMs, ...extraBreed } } });
}

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

const STORES: ReadonlyArray<readonly [string, () => LivingWorldStore]> = [
  ['memory', () => createMemoryLivingWorldStore()],
  ['sqlite', () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')))],
];

/* ───────── 1 契约:没有可用 bornAtMs 的行永不归档 ───────── */

test('FND580-1 契约:没有可用 bornAtMs 的行,任意现在时刻、任意互动记录下 retireDue 都不归档(行不变、不放床)', () => {
  const states: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['空 state', {}],
    ['只有快脑', { brain: { need: { hunger: 0.5 }, action: 'IDLE' } }],
    ['breed 是空对象', { breed: {} }],
    ['breed 有冷却与子女、没有出生时刻', { breed: { lastBredAtMs: 5 * GAME_DAY_MS, children: ['npc_kid_x'] } }],
    ['bornAtMs 是字符串(脏值)', { breed: { bornAtMs: '123' } }],
    ['bornAtMs 是 null(脏值)', { breed: { bornAtMs: null } }],
    ['breed 不是对象(脏值)', { breed: 'oops' }],
  ];
  const nows = [0, NOW, 10_000 * GAME_DAY_MS, Number.MAX_SAFE_INTEGER];
  const regimes: ReadonlyArray<number | undefined> = [undefined, 0, NOW];
  let checked = 0;
  for (const [label, state] of states) {
    for (const nowMs of nows) {
      for (const interaction of regimes) {
        const store = createMemoryLivingWorldStore();
        const port = new FakePort();
        store.upsertNpc(mkNpc('npc_old', { state }));
        if (interaction !== undefined) port.interaction.set('npc_old', interaction);
        const before = store.getNpc('npc_old');
        const where = `${label} / now=${nowMs} / 互动=${interaction === undefined ? '从未' : interaction}`;
        eq(retireDue(store, port, ROOM, nowMs, mulberry32(1)), { retired: [], skipped: [] }, `${where}:不退`);
        eq(store.getNpc('npc_old'), before, `${where}:行原样`);
        eq(store.listGenealogy(ROOM, 100), [], `${where}:没有归档`);
        eq(port.releaseCalls, 0, `${where}:没有放床`);
        checked += 1;
      }
    }
  }
  eq(checked, states.length * nows.length * regimes.length, '所有组合都真的跑了(防空转)');
});

/* ───────── 2 内核不读互动记录 ───────── */

test('FND580-2 内核不读互动记录:端口的 lastPlayerInteractionMs 一调就抛,retireDue 照常退满龄的孩子、一次都没问它', () => {
  const store = createMemoryLivingWorldStore();
  const port = new ThrowingPort();
  store.upsertNpc(mkNpc('npc_a', { state: { breed: { lastBredAtMs: 1 } } }));
  store.upsertNpc(kid('npc_b', 5 * GAME_DAY_MS));
  store.upsertNpc(kid('npc_c', RETIRE_AGE_MS));
  const r = retireDue(store, port, ROOM, NOW, mulberry32(1));
  eq(r.retired.map((x) => x.npcId), ['npc_c'], '只退满龄的孩子');
  eq(port.interactionCalls, 0, '端口的互动读口一次都没被问');
  eq(store.getNpc('npc_a')?.stage, 'ADULT', '原居民在');
  eq(store.getNpc('npc_b')?.stage, 'ADULT', '未满龄的孩子在');
});

/* ───────── 3 带 bornAtMs 的行只因年龄退隐 ───────── */

test('FND580-3 带 bornAtMs 的行只因年龄退隐:未满龄一律不退(含越过旧 14 游戏日线、互动记录再旧),满龄退隐且原因是 AGE', () => {
  const regimes: ReadonlyArray<readonly [string, number | undefined]> = [
    ['从未互动', undefined], ['互动记录是 0(再旧不过)', 0], ['刚互动过', NOW],
  ];
  const ages = [
    0, 1, 2 * GAME_DAY_MS, OLD_IDLE_LINE_MS - 1, OLD_IDLE_LINE_MS, OLD_IDLE_LINE_MS + 1, 20 * GAME_DAY_MS,
    RETIRE_AGE_MS - 1, RETIRE_AGE_MS, RETIRE_AGE_MS + 1, RETIRE_AGE_MS + 5 * GAME_DAY_MS,
  ];
  let checked = 0;
  for (const age of ages) {
    for (const [label, interaction] of regimes) {
      const store = createMemoryLivingWorldStore();
      const port = new FakePort();
      store.upsertNpc(kid('npc_x', age));
      if (interaction !== undefined) port.interaction.set('npc_x', interaction);
      const r = retireDue(store, port, ROOM, NOW, mulberry32(1));
      const where = `出生 ${age} 毫秒前 / ${label}`;
      if (age >= RETIRE_AGE_MS) {
        eq(r.retired.map((x) => x.npcId), ['npc_x'], `${where}:满龄退隐`);
        eq(r.retired[0]!.reason, 'AGE', `${where}:原因是 AGE`);
        ok(store.getGenealogy('npc_x') !== null, `${where}:进了冷归档`);
      } else {
        eq(r, { retired: [], skipped: [] }, `${where}:未满龄不退`);
        eq(store.getNpc('npc_x')?.stage, 'ADULT', `${where}:仍在`);
      }
      checked += 1;
    }
  }
  eq(checked, ages.length * regimes.length, '所有组合都真的跑了(防空转)');
});

/* ───────── 4 原居民不占名额 ───────── */

test('FND580-4 同一批里原居民与满龄孩子并存:只退孩子、原居民不占 MAX_RETIRE_PER_CALL 名额,限流照旧', () => {
  const store = createMemoryLivingWorldStore();
  const port = new FakePort();
  store.upsertNpc(mkNpc('npc_a'));
  port.interaction.set('npc_a', 0);
  for (const id of ['npc_b', 'npc_c', 'npc_d']) store.upsertNpc(kid(id, RETIRE_AGE_MS));
  eq(MAX_RETIRE_PER_CALL, 2, '前置:每次至多退 2 个');
  eq(retireDue(store, port, ROOM, NOW, mulberry32(1)).retired.map((x) => x.npcId), ['npc_b', 'npc_c'], '第一轮:字典序最前的两个孩子(npc_a 排在最前也不被选中)');
  eq(retireDue(store, port, ROOM, NOW, mulberry32(1)).retired.map((x) => x.npcId), ['npc_d'], '第二轮:剩下那个孩子');
  eq(retireDue(store, port, ROOM, NOW, mulberry32(1)), { retired: [], skipped: [] }, '第三轮:没有可退的了');
  eq(store.getNpc('npc_a')?.stage, 'ADULT', '原居民一直在');
});

/* ───────── 5 旧档兼容:残留 engagedAt ───────── */

test('FND580-5 旧档兼容:带残留 engagedAt 的旧行读出不报错、不退隐、行原样保留;满龄的旧行照常退隐(内存库与 sqlite 库)', () => {
  for (const [storeName, open] of STORES) {
    const store = open();
    const port = new FakePort();
    const bed = { homeRoomId: 'room@4,4', bedKey: 'bed@6,6#0' };
    /* 旧代码从不把 engagedAt 写进库;这里把它手写进两处落点,模拟「别处 / 以后的写入」留下的残留字段。 */
    store.upsertNpc(mkNpc('npc_young', {
      state: { engagedAt: NOW - 1, breed: { bornAtMs: NOW - 5 * GAME_DAY_MS, bed, engagedAt: NOW - 2 * GAME_DAY_MS } },
    }));
    store.upsertNpc(mkNpc('npc_roster', { state: { engagedAt: 0, brain: { n: 1 } } }));
    store.upsertNpc(mkNpc('npc_junk', {
      state: { engagedAt: { a: 1 }, breed: { bornAtMs: NOW - 5 * GAME_DAY_MS, engagedAt: 'x' } },
    }));
    store.upsertNpc(mkNpc('npc_oldkid', { state: { engagedAt: NOW, breed: { bornAtMs: NOW - RETIRE_AGE_MS, engagedAt: NOW } } }));
    const before = new Map(['npc_young', 'npc_roster', 'npc_junk'].map((id) => [id, store.getNpc(id)]));
    for (const [id, row] of before) ok(row !== null, `${storeName}:${id} 写进去了`);

    for (const id of ['npc_young', 'npc_roster', 'npc_junk', 'npc_oldkid']) {
      const row = store.getNpc(id)!;
      let read: ReturnType<typeof readBreedState> | null = null;
      try { read = readBreedState(row.state); } catch (e) { ok(false, `${storeName}:${id} 读 breed 状态不该抛:${String(e)}`); }
      ok(read !== null && !('engagedAt' in read), `${storeName}:${id} 读出的 BreedState 不带 engagedAt`);
    }
    eq(readBreedState(store.getNpc('npc_young')!.state), { bornAtMs: NOW - 5 * GAME_DAY_MS, bed }, `${storeName}:npc_young 读出只认自己的键`);
    eq(readBreedState(store.getNpc('npc_roster')!.state), {}, `${storeName}:npc_roster 没有出生记录`);

    const patched = withBreedState(store.getNpc('npc_young')!.state, { lastBredAtMs: 7 });
    eq((patched.breed as Record<string, unknown>).engagedAt, NOW - 2 * GAME_DAY_MS, `${storeName}:withBreedState 保留 breed 内的未知键`);
    eq(patched.engagedAt, NOW - 1, `${storeName}:withBreedState 保留 state 顶层的未知键`);

    const r = retireDue(store, port, ROOM, NOW, mulberry32(1));
    eq(r.retired.map((x) => x.npcId), ['npc_oldkid'], `${storeName}:只退满龄的旧行`);
    eq(r.retired[0]!.reason, 'AGE', `${storeName}:原因是 AGE`);
    eq(port.interactionCalls, 0, `${storeName}:没读互动记录`);
    for (const [id, row] of before) eq(store.getNpc(id), row, `${storeName}:${id} 行原样保留(含残留字段)`);
    const g = store.getGenealogy('npc_oldkid');
    ok(g !== null && !JSON.stringify(g).includes('engagedAt'), `${storeName}:归档行里没有残留字段`);
  }
  ok(!LIVING_WORLD_DDL.includes('engaged'), 'DDL 里没有互动相关列:不改 DDL,旧库原样可读');
});

/* ───────── 6 删除不复活 ───────── */

/** 去掉块注释与行注释,只留代码(与 WS-FND-264 同一做法)。 */
function codeOf(rel: string): string {
  const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
}

test('FND580-6 删除不复活:RETIRE_IDLE_MS 不再导出;内核无 IDLE 与互动读取;调度者与接线层无 noteEngage / engagedAt', () => {
  ok(!('RETIRE_IDLE_MS' in kernel), 'npc_breed.ts 不再导出 RETIRE_IDLE_MS');
  const breed = codeOf('server/src/npc/npc_breed.ts');
  ok(!/RETIRE_IDLE_MS/.test(breed), '内核代码里没有 RETIRE_IDLE_MS');
  ok(!/'IDLE'/.test(breed), "内核代码里没有退隐原因 'IDLE'");
  ok(!/\.lastPlayerInteractionMs\s*\(/.test(breed), '内核代码里没有对 lastPlayerInteractionMs 的调用');
  for (const rel of ['server/src/npc/breed_driver.ts', 'server/src/npc/npc_live.ts']) {
    const code = codeOf(rel);
    ok(!/noteEngage/.test(code), `${rel} 里没有 noteEngage`);
    ok(!/engagedAt/.test(code), `${rel} 里没有 engagedAt`);
  }
});

report('WS-FND-580-retire-kernel-contract');
