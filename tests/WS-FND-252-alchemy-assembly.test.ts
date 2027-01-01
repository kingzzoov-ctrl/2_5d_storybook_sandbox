/**
 * WS-FND-252 · 炼金服务的生产装配:配方库落 SQLite、LLM 客户端走环境变量(V7 玩法循环 / 「AI 万物炼金」支柱;GAME-VISION §4 覆盖表里「手册 §5 炼金炉」那一行:零件都有、生产没人接的缺口)。
 *
 * 背景:246(`SqliteRecipeStore`)、247(`HttpLlmClient` + 提示词)、250(`SqliteDb.connection()`)都各自验过,
 * 但生产里没人接 —— `WorldSim` 缺省仍是 `MemoryRecipeStore + StubLlmClient`,于是「首次合成之后路线固定」只在进程内成立,
 * 重启即忘,而且没有任何东西会红(每个零件的套件都是绿的)。本套件只守「接起来之后」的那几件事:
 *
 *   装配函数  1 无连接 + 无环境变量 ⇒ 内存库 + Stub(与修前逐位相同),同进程内第二次命中缓存
 *             2 有连接 ⇒ SQLite 库;装配零副作用(不建表),第一次合成后恰好多 `alchemy_recipe` 一张
 *             3 环境变量齐 ⇒ HTTP 客户端、描述不含 key;缺项 ⇒ Stub 且描述点名缺哪项
 *             4 端到端跨重启(装配函数直连真文件库 + 假网关):重开后同一材料组合(顺序颠倒)0 次外呼、同一件、冠名仍是首发现者
 *   生产装配  5 `assemble({ dbPath })` 造出的世界:关掉重来后同一组合 `fromCache`、0 次外呼;外发请求里没有玩家名
 *             6 对照:`memory: true` ⇒ 重来后又外呼一次(证明持久化来自库,不是来自别的缓存)
 *             7 注入的 `MemoryDb`(没有底层连接)⇒ 内存库,不碰库、不抛
 *   启动摘要  8 摘要里能一眼看出配方库是 SQLite 还是内存、LLM 是网关还是 Stub,且不含 key
 *   环境变量  9 不传 `alchemyEnv` 时读 `process.env`(外呼与摘要一致),显式传 `{}` 赢过它
 *   落盘装配 10 `createHost` 只拿到 `deps.db`(没有第二个参数,B 路 / 直接调用的形态)时也落库:关库重开后同一组合命中缓存
 *   已知路线 11 世界的「已知路线」读口(`alchemyForgePort().lookupKnown`)读的是 `alchemy` 背后**同一个**配方库:内存模式 forge 后命中,
 *             落盘模式重开后不必 forge 就命中(合并 248 时发现装配只传了 `alchemy`、漏传 `alchemyStore` ⇒ 世界没有已知路线,每次都走异步 `forge()`)
 *
 * 全部走 127.0.0.1 随机端口的 `node:http` 假网关,不外呼。
 *
 * 运行:`tsx tests/WS-FND-252-alchemy-assembly.test.ts`
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq, ok, report, results } from '../shared/testing/harness.ts';
import { alchemySummary, assembleAlchemy } from '../server/src/alchemy/assembly.ts';
import type { AlchemyService, ForgeRequest, ForgeSuccess } from '../server/src/alchemy/index.ts';
import { FEW_SHOTS } from '../server/src/alchemy/prompt.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { createUser, migrate } from '../server/src/db/repo.ts';
import { assemble, createHost, createServer } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const OWNER = 'u_owner';
const KEY = 'sk-test-SECRET-252a8d41';
const PLAYER_A = '测试玩家甲';
const PLAYER_B = '测试玩家乙';
const SHOT = FEW_SHOTS[0]!;

/** 异步版 `test`(`harness.test()` 不 await ⇒ 传 async 进去会静默假绿)。 */
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

async function forgeOk(svc: AlchemyService, req: ForgeRequest): Promise<ForgeSuccess> {
  const r = await svc.forge(req);
  if (!r.ok) throw new Error(`forge 失败:${r.stage} ${r.message}`);
  return r;
}

/* ══════════════ 假网关 ══════════════ */

interface Fake {
  baseUrl: string;
  bodies: string[];
  calls(): number;
  close(): Promise<void>;
}

/** 每次都回同一份合法产物(`FEW_SHOTS[0].output`),并记下收到的请求体。 */
async function startFake(): Promise<Fake> {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      bodies.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(SHOT.output) }, finish_reason: 'stop' }],
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    bodies,
    calls: () => bodies.length,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

function envFor(fake: Fake): Record<string, string> {
  return { ALCHEMY_LLM_BASE_URL: fake.baseUrl, ALCHEMY_LLM_MODEL: 'test-model', ALCHEMY_LLM_API_KEY: KEY };
}

async function withTmp(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ws252-'));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ══════════════ 装配函数 ══════════════ */

/** G73 之后 Stub 不再出降级品:只是要「成功一炉」的判据改接本地假网关。 */
async function withFake(run: (env: Record<string, string>) => Promise<void>): Promise<void> {
  const fake = await startFake();
  try {
    await run(envFor(fake));
  } finally {
    await fake.close();
  }
}

await atest('FND252-1 无连接 + 无环境变量:内存库 + Stub,拿不到合格结果就明确失败、不入库(G73)', async () => {
  const a = assembleAlchemy({ conn: null, env: {} });
  eq(a.store, 'memory', '没有连接 ⇒ 内存库');
  eq(a.llm.kind, 'stub', '没有环境变量 ⇒ Stub');
  /* G73(用户裁决):拿不到合格结果就明确失败,降级产物不入库。原先这里断言「降级出货、第二次命中缓存」。 */
  const r1 = await a.service.forge({ itemIds: SHOT.inputIds, playerName: PLAYER_A });
  eq([r1.ok, r1.ok ? '' : r1.stage], [false, 'LLM'], 'Stub 拿不到合格结果 ⇒ 明确失败,不出降级品');
  const r2 = await a.service.forge({ itemIds: SHOT.inputIds, playerName: PLAYER_B });
  eq([r2.ok, r2.ok ? '' : r2.stage], [false, 'LLM'], '第一次没进配方库:同一组合再投仍是失败,不是缓存命中');
});

await atest('FND252-2 有连接:SQLite 库;装配零副作用(表数不变),第一次合成后恰好多 alchemy_recipe 一张', () => withFake(async (env) => {
  const db = openNodeSqlite(':memory:');
  try {
    db.bootstrap(T0);
    const before = db.tableNames().slice();
    eq(before.length, 9, '前提:bootstrap 之后是 9 张表');
    const a = assembleAlchemy({ conn: db.connection(), env });
    eq(a.store, 'sqlite', '有连接 ⇒ SQLite 库');
    eq(db.tableNames().slice(), before, '★ 装配不建表(165 / 156 / 168 钉着装配后的表数)');
    await forgeOk(a.service, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
    eq(db.tableNames().slice().sort(), [...before, 'alchemy_recipe'].sort(), '★ 第一次合成后恰好多 alchemy_recipe 一张,别的表一张不多');
  } finally {
    db.close();
  }
}));

await atest('FND252-3 环境变量齐 ⇒ HTTP 客户端且描述不含 key;缺项 ⇒ Stub 且描述点名缺哪项', async () => {
  const full = assembleAlchemy({
    conn: null,
    env: { ALCHEMY_LLM_BASE_URL: 'http://127.0.0.1:9/v1', ALCHEMY_LLM_MODEL: 'test-model', ALCHEMY_LLM_API_KEY: KEY },
  });
  eq(full.llm.kind, 'http', '三个必需项齐 ⇒ HTTP');
  ok(full.llm.description.includes('127.0.0.1:9/v1') && full.llm.description.includes('test-model'), `描述里有网关与模型:${full.llm.description}`);
  ok(!full.llm.description.includes(KEY), '描述不含 key');

  const partial = assembleAlchemy({
    conn: null,
    env: { ALCHEMY_LLM_BASE_URL: 'http://127.0.0.1:9/v1', ALCHEMY_LLM_MODEL: 'test-model' },
  });
  eq(partial.llm.kind, 'stub', '缺 key ⇒ Stub');
  ok(partial.llm.description.includes('ALCHEMY_LLM_API_KEY'), `描述点名缺哪项:${partial.llm.description}`);
});

await atest('FND252-4 端到端跨重启(装配函数 + 真文件库 + 假网关):重开后同一组合(顺序颠倒)0 次外呼、同一件、冠名仍是首发现者', async () => {
  const fake = await startFake();
  try {
    await withTmp(async (dir) => {
      const path = join(dir, 'recipes.db');
      const db1 = openNodeSqlite(path);
      db1.bootstrap(T0);
      const a1 = assembleAlchemy({ conn: db1.connection(), env: envFor(fake) });
      eq(a1.llm.kind, 'http', '前提:走的是网关');
      const r1 = await forgeOk(a1.service, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
      eq([r1.degraded, r1.fromCache, fake.calls()], [false, false, 1], '第一次:不降级、不是缓存、恰好外呼 1 次');
      db1.close();

      const db2 = openNodeSqlite(path);
      try {
        const a2 = assembleAlchemy({ conn: db2.connection(), env: envFor(fake) });
        const reversed = [...SHOT.inputIds].reverse();
        const r2 = await forgeOk(a2.service, { itemIds: reversed, playerName: PLAYER_B });
        eq(r2.fromCache, true, '★ 关库重开后命中缓存');
        eq(fake.calls(), 1, '★ 外呼次数没有增加');
        eq(r2.llmTokensUsed, 0, '纯缓存命中 ⇒ 0 Token');
        eq(r2.recipeHash, r1.recipeHash, '材料顺序颠倒也是同一条路线');
        eq(r2.row.item_name, r1.row.item_name, '同一件:名称相同');
        eq(r2.row.llm_schema_json, r1.row.llm_schema_json, '同一件:定性内容逐字相同');
        eq(r2.row.discoverer_name, PLAYER_A, '冠名仍是首发现者,不被后来者覆盖');
      } finally {
        db2.close();
      }
    });
  } finally {
    await fake.close();
  }
});

/* ══════════════ 生产装配(assemble) ══════════════ */

type Booted = ReturnType<typeof assemble>;

function bootWithFile(path: string, env: Record<string, string>): Booted {
  return assemble({
    roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, dbPath: path, alchemyEnv: env,
  } as Parameters<typeof assemble>[0]);
}

const simOf = (b: Booted): WorldSim => b.host as unknown as WorldSim;

await atest('FND252-5 assemble({ dbPath }):重来后同一组合命中缓存、0 次外呼;外发请求里没有玩家名', async () => {
  const fake = await startFake();
  try {
    await withTmp(async (dir) => {
      const path = join(dir, 'world.db');
      const a = bootWithFile(path, envFor(fake));
      const r1 = await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
      eq([r1.degraded, r1.fromCache, fake.calls()], [false, false, 1], '第一次走网关');
      a.runtime.close();

      const b = bootWithFile(path, envFor(fake));
      const r2 = await forgeOk(simOf(b).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_B });
      eq(r2.fromCache, true, '★ 重来后命中缓存');
      eq(fake.calls(), 1, '★ 重来后 0 次外呼');
      eq(r2.row.discoverer_name, PLAYER_A, '冠名仍是首发现者');
      b.runtime.close();

      for (const body of fake.bodies) {
        ok(!body.includes(PLAYER_A) && !body.includes(PLAYER_B), '外发请求体里没有玩家名');
        ok(!body.includes(KEY), '外发请求体里没有 key');
      }
    });
  } finally {
    await fake.close();
  }
});

await atest('FND252-6 对照:memory: true ⇒ 重来后又外呼一次(持久化来自库,不是别的缓存)', async () => {
  const fake = await startFake();
  try {
    const boot = (): Booted => assemble({
      roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, memory: true, alchemyEnv: envFor(fake),
    } as Parameters<typeof assemble>[0]);
    const a = boot();
    await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
    eq(fake.calls(), 1, '第一次外呼 1 次');
    a.runtime.close();
    const b = boot();
    const r2 = await forgeOk(simOf(b).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
    eq(r2.fromCache, false, '内存模式重来后没有缓存');
    eq(fake.calls(), 2, '内存模式重来后又外呼一次');
    b.runtime.close();
  } finally {
    await fake.close();
  }
});

await atest('FND252-7 注入的 MemoryDb(没有底层连接):内存库,不碰库、不抛', () => withFake(async (env) => {
  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: OWNER, displayName: 'O', nowMs: T0 });
  const before = db.tableNames().slice();
  const a = assemble({
    roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, mobs: false, db, alchemyEnv: env,
  } as Parameters<typeof assemble>[0]);
  const r1 = await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
  const r2 = await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_B });
  eq([r1.fromCache, r2.fromCache], [false, true], '同进程内仍有缓存');
  eq(db.tableNames().slice(), before, '★ 没有底层连接 ⇒ 不往库里建配方表');
  a.runtime.close();
}));

/* ══════════════ 启动摘要 ══════════════ */

await atest('FND252-8 启动摘要:一眼看出配方库是 SQLite 还是内存、LLM 是网关还是 Stub,且不含 key', async () => {
  const env = { ALCHEMY_LLM_BASE_URL: 'http://127.0.0.1:9/v1', ALCHEMY_LLM_MODEL: 'test-model', ALCHEMY_LLM_API_KEY: KEY };
  const s1 = alchemySummary(true, env);
  ok(s1.includes('SQLite') && s1.includes('test-model') && s1.includes('127.0.0.1:9/v1'), `落盘 + 网关:${s1}`);
  ok(!s1.includes(KEY), '摘要不含 key');
  const s2 = alchemySummary(false, {});
  ok(s2.includes('内存') && s2.includes('ALCHEMY_LLM_BASE_URL'), `内存 + Stub 点名缺项:${s2}`);
  ok(!s2.includes('SQLite'), '内存模式的摘要里不出现 SQLite');

  await withTmp(async (dir) => {
    const withFile = createServer({
      roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8,
      dbPath: join(dir, 'w.db'), alchemyEnv: env,
    } as Parameters<typeof createServer>[0]);
    ok(withFile.summary.includes('炼金配方库:SQLite'), `createServer 的摘要里炼金配方库一行写 SQLite:${withFile.summary}`);
    ok(withFile.summary.includes('127.0.0.1:9/v1') && withFile.summary.includes('test-model'), `★ 摘要读的是注入的 alchemyEnv(网关与模型都在):${withFile.summary}`);
    ok(!withFile.summary.includes(KEY), 'createServer 摘要不含 key');
    withFile.assembled.runtime.close();
  });
  const mem = createServer({
    roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, memory: true, alchemyEnv: {},
  } as Parameters<typeof createServer>[0]);
  ok(mem.summary.includes('炼金配方库:内存') && !mem.summary.includes('炼金配方库:SQLite'), `★ 内存模式的摘要里炼金配方库一行写内存、不写 SQLite(「数据库:null(内存模式…)」那一行不算证据):${mem.summary}`);
  mem.assembled.runtime.close();
});

await atest('FND252-9 缺省读 process.env:不传 alchemyEnv 时进程环境变量里的网关生效(外呼与摘要都看得到);显式传 {} 则不读', async () => {
  const fake = await startFake();
  const names = ['ALCHEMY_LLM_BASE_URL', 'ALCHEMY_LLM_MODEL', 'ALCHEMY_LLM_API_KEY'] as const;
  const saved = names.map((n) => [n, process.env[n]] as const);
  const boot = (extra: Record<string, unknown>): Booted => assemble({
    roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, memory: true, ...extra,
  } as Parameters<typeof assemble>[0]);
  try {
    const e = envFor(fake);
    for (const n of names) process.env[n] = e[n]!;

    const a = boot({});
    const r1 = await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
    eq([r1.degraded, fake.calls()], [false, 1], '★ 不传 alchemyEnv ⇒ 读 process.env ⇒ 走网关、外呼 1 次');
    a.runtime.close();

    const srv = createServer({
      roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, memory: true,
    } as Parameters<typeof createServer>[0]);
    ok(srv.summary.includes(fake.baseUrl) && srv.summary.includes('test-model'), `★ 摘要读的也是 process.env:${srv.summary}`);
    ok(!srv.summary.includes(KEY), '摘要不含 key');
    srv.assembled.runtime.close();

    const off = boot({ alchemyEnv: {} });
    const r2 = await simOf(off).alchemy.forge({ itemIds: SHOT.inputIds, playerName: PLAYER_A });
    eq([r2.ok, r2.ok ? '' : r2.stage, fake.calls()], [false, 'LLM', 1], '★ 显式传 {} 赢过 process.env ⇒ Stub、不外呼(G73:明确失败)');
    off.runtime.close();
  } finally {
    for (const [n, v] of saved) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
    await fake.close();
  }
});

await atest('FND252-10 createHost 只拿到 deps.db(没有第二个参数)时也落库:关库重开后同一组合命中缓存、0 次外呼', async () => {
  const fake = await startFake();
  try {
    await withTmp(async (dir) => {
      const path = join(dir, 'host.db');
      const boot = (): { sim: WorldSim; close: () => void } => {
        const db = openNodeSqlite(path);
        db.bootstrap(T0);
        const host = createHost({ sizeCells: 8, mobs: false, db, alchemyEnv: envFor(fake) });
        return { sim: host as unknown as WorldSim, close: () => db.close() };
      };
      const a = boot();
      const r1 = await forgeOk(a.sim.alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
      eq([r1.degraded, r1.fromCache, fake.calls()], [false, false, 1], '第一次走网关');
      a.close();
      const b = boot();
      const r2 = await forgeOk(b.sim.alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_B });
      eq(r2.fromCache, true, '★ 只给 deps.db 也落库:重开后命中缓存');
      eq(fake.calls(), 1, '★ 重开后 0 次外呼');
      eq(r2.row.discoverer_name, PLAYER_A, '冠名仍是首发现者');
      b.close();
    });
  } finally {
    await fake.close();
  }
});

await atest('FND252-11 世界的「已知路线」读口读的是同一个配方库:forge 入库后 lookupKnown 命中;落盘时关库重开后仍命中(不必再 forge)', async () => {
  const fake = await startFake();
  try {
    /* 内存模式:`memory: true` 没有连接 ⇒ 内存配方库;读口与 `alchemy` 必须是同一个实例,
       只把 `alchemy` 交给世界、不交配方库 ⇒ 世界没有已知路线,每次都走异步 `forge()`(WS-FND-248)。 */
    const m = assemble({
      roomId: 'room_fnd252', ownerId: OWNER, clock: fixedClock(T0).clock, sizeCells: 8, memory: true, alchemyEnv: envFor(fake),
    } as Parameters<typeof assemble>[0]);
    eq(simOf(m).alchemyForgePort().lookupKnown(SHOT.inputIds), null, '前提:还没合成过 ⇒ 读口未命中');
    const r1 = await forgeOk(simOf(m).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
    const hit = simOf(m).alchemyForgePort().lookupKnown(SHOT.inputIds);
    ok(hit !== null, '★ 内存模式:forge 入库后世界读口命中(读口与 alchemy 是同一个配方库)');
    eq(hit?.itemName, r1.row.item_name, '★ 读口给的名字就是 forge 入库的那件');
    m.runtime.close();

    /* 落盘模式:读口读的是同一条连接上的 `alchemy_recipe`,重开后无需 forge 就命中。 */
    await withTmp(async (dir) => {
      const path = join(dir, 'known.db');
      const a = bootWithFile(path, envFor(fake));
      const r2 = await forgeOk(simOf(a).alchemy, { itemIds: SHOT.inputIds, playerName: PLAYER_A });
      a.runtime.close();
      const b = bootWithFile(path, envFor(fake));
      const hit2 = simOf(b).alchemyForgePort().lookupKnown(SHOT.inputIds);
      ok(hit2 !== null, '★ 落盘模式:重开后没有 forge 过,世界读口仍命中');
      eq(hit2?.itemName, r2.row.item_name, '★ 重开后读口给的名字 = 第一次入库的那件');
      b.runtime.close();
    });
  } finally {
    await fake.close();
  }
});

report('WS-FND-252');
