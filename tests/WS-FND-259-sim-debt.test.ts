/**
 * WS-FND-259 · 世界模拟两笔老债。
 *
 * ## A. `setPlayerPos` 对非有限坐标的处理
 *
 * 修前 `setPlayerPos(id, NaN, NaN)` 把 NaN 直接写进刚体,再把它交给 `emitRegionChange`:
 * 生产装配(`index.ts` 的 `regionIdAt`)里 NaN 绕过 `x < 0 || x >= size` 两道比较,
 * `ow.region[NaN]` 为 `undefined`,`REGION_DEFS[undefined]!.id` 抛
 * `Cannot read properties of undefined (reading 'id')` —— 同一个调用在缺省装配下不抛、却同样把坐标写脏。
 * 口径取同文件 `applyPlayerMove`:非有限一概拒收(那里记 `NON_FINITE` 回执并返回 `false`),
 * 这里是 `void` 的传送口,拒收的表现就是**保持原位置**(不搬、不发换区事实)。
 *
 * ## B. `WorldSim` 缺省构造带奇物解析器(见下方第二组判据)
 *
 * 判据走真装配(`assemble()`),夹具照 WS-FND-253 搬来(套件各自独立不互相 import)。不联网。
 */

import { assemble } from '../server/src/index.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore, StubLlmClient } from '../server/src/alchemy/cache.ts';
import { forgedItemIdOf, FORGED_ITEM_ID_BASE } from '../server/src/alchemy/forge_jobs.ts';

let total = 0;
let passed = 0;

function eq<T>(actual: T, expected: T, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${what}:期望 ${JSON.stringify(expected)},实得 ${JSON.stringify(actual)}`);
  }
}

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(what);
}

const asyncQueue: Array<{ name: string; fn: () => Promise<void> }> = [];
function ta(name: string, fn: () => Promise<void>): void {
  asyncQueue.push({ name, fn });
}
async function runAsyncQueue(): Promise<void> {
  console.log('[WS-FND-259] 世界模拟老债:setPlayerPos 非有限坐标 / 缺省奇物解析器');
  for (const { name, fn } of asyncQueue) {
    total += 1;
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
    }
  }
}

/* ───────────────────────── A. setPlayerPos 非有限坐标 ───────────────────────── */

type Mode = 'overworld' | 'default';

/** 两种装配:`overworld` 带生产 `regionIdAt`(NaN 会抛),`default` 走 `design.regionAt`(NaN 不抛但会写脏)。 */
function joined(mode: Mode): { sim: WorldSim; rt: ReturnType<typeof assemble>['runtime'] } {
  const a = assemble(
    mode === 'overworld'
      ? { overworld: true, memory: true, db: null, archiveSink: null }
      : { memory: true, db: null, archiveSink: null },
  );
  a.runtime.join({ userId: 'p1' });
  return { sim: a.host as unknown as WorldSim, rt: a.runtime };
}

/** 玩家刚体的当前坐标(模拟层的唯一真相;`physics` 是私有成员,判据读它而不是读某个会被裁剪的投影)。 */
function posOf(sim: WorldSim): { x: number; y: number } {
  const b = (sim as unknown as { physics: { bodies: Map<string, { x: number; y: number }> } }).physics.bodies.get('p1');
  ok(b !== undefined, '前置:p1 应有刚体');
  return { x: b!.x, y: b!.y };
}

const BAD: ReadonlyArray<readonly [string, number, number]> = [
  ['NaN / NaN', NaN, NaN],
  ['x=NaN', NaN, 10],
  ['y=NaN', 10, NaN],
  ['Infinity / Infinity', Infinity, Infinity],
  ['x=-Infinity', -Infinity, 5],
  ['y=Infinity', 5, Infinity],
  ['y=-Infinity', 5, -Infinity],
];

for (const mode of ['overworld', 'default'] as const) {
  for (const [label, x, y] of BAD) {
    ta(`[${mode}] setPlayerPos(${label}):不抛、坐标保持原位、后续 tick 不崩且坐标仍有限`, async () => {
      const { sim } = joined(mode);
      const before = posOf(sim);
      let threw: string | null = null;
      try {
        sim.setPlayerPos('p1', x, y);
      } catch (e) {
        threw = (e as Error).message;
      }
      eq(threw, null, '不应抛');
      const after = posOf(sim);
      eq(after.x, before.x, '坐标 x 应保持原位(被污染 = 非有限坐标写进了刚体)');
      eq(after.y, before.y, '坐标 y 应保持原位');
      for (let i = 0; i < 40; i += 1) sim.tick();
      const later = posOf(sim);
      ok(Number.isFinite(later.x) && Number.isFinite(later.y), `tick 之后坐标应仍有限,实得 (${later.x}, ${later.y})`);
    });
  }
}

ta('正对照:有限坐标仍能搬动(拒收只针对非有限,不是把 setPlayerPos 整个废了)', async () => {
  const { sim } = joined('default');
  sim.setPlayerPos('p1', 12.5, 9.5);
  const p = posOf(sim);
  eq(p.x, 12.5, '有限坐标 x 应写入');
  eq(p.y, 9.5, '有限坐标 y 应写入');
});

for (const mode of ['overworld', 'default'] as const) {
  ta(`[${mode}] 有限的负坐标不是坏数:照常写入(拒收只针对非有限,不能顺手把「出界」也拒了)`, async () => {
    const { sim } = joined(mode);
    sim.setPlayerPos('p1', -3.5, -2.5);
    const p = posOf(sim);
    eq(p.x, -3.5, '负 x 应写入');
    eq(p.y, -2.5, '负 y 应写入');
    for (let i = 0; i < 5; i += 1) sim.tick();
    const later = posOf(sim);
    ok(Number.isFinite(later.x) && Number.isFinite(later.y), `tick 之后坐标应仍有限,实得 (${later.x}, ${later.y})`);
  });
}

ta('拒收之后再传有限坐标仍然生效(拒收不留下坏状态)', async () => {
  const { sim } = joined('overworld');
  sim.setPlayerPos('p1', NaN, NaN);
  const start = posOf(sim);
  sim.setPlayerPos('p1', start.x + 1, start.y + 1);
  const p = posOf(sim);
  eq(p.x, start.x + 1, '后续有限传送 x');
  eq(p.y, start.y + 1, '后续有限传送 y');
});

/* ───────────────────────── B. 缺省构造带奇物解析器 ───────────────────────── */

const SAND = 108; /* 琉璃石英砂 */
const SAND2 = 112; /* 与 108 同价的另一种砂材:「108_112」是 253 套件也用的那条未知路线 */

/** 缺省构造:不传 `alchemy` / `alchemyStore`(离线套件与单机房间走的就是这条分支)。 */
function freshSim(): WorldSim {
  return new WorldSim({ sizeCells: 16, mobs: false });
}

/** 在 `sim` 里炼出一件奇物(108+112,缺省服务 = 内存配方库 + 离线降级桩),返回它的 id / 配方行名 / hash。 */
async function mintOddity(sim: WorldSim): Promise<{ id: number; name: string; hash: string }> {
  const r = await sim.alchemy.forge({ itemIds: [SAND, SAND2], playerName: '259' });
  if (!r.ok) throw new Error(`前置失败:缺省世界炼不出奇物(${r.stage}:${r.message})`);
  return { id: forgedItemIdOf(r.recipeHash), name: r.row.item_name, hash: r.recipeHash };
}

ta('前置:炼出的奇物 id 落在奇物段(≥ FORGED_ITEM_ID_BASE),不与内容表 id 相撞', async () => {
  const odd = await mintOddity(freshSim());
  ok(odd.id >= FORGED_ITEM_ID_BASE, `奇物 id 应 ≥ ${FORGED_ITEM_ID_BASE},实得 ${odd.id}`);
  ok(odd.name.length > 0, '配方行应带名字');
});

ta('缺省构造:forgeAlchemy 以已入库的奇物为材料 ⇒ 走通,扣掉奇物与砂,回执可读', async () => {
  const sim = freshSim();
  const odd = await mintOddity(sim);
  sim.dropItem(3, 3, odd.id, 1);
  sim.dropItem(3, 3, SAND, 1);
  const f = await sim.forgeAlchemy([odd.id, SAND], { playerName: '259', x: 3, y: 3 });
  if (!f.ok) throw new Error(`奇物当材料应走通,实得 ${f.stage}:${f.message}`);
  ok(f.result.recipeHash.split('_').includes(String(odd.id)), `配方 hash 应含奇物 id ${odd.id},实得 ${f.result.recipeHash}`);
  ok(f.consumed.some((c) => c.itemId === odd.id && c.count === 1), `应扣掉那 1 件奇物,实得 ${JSON.stringify(f.consumed)}`);
  ok(f.consumed.some((c) => c.itemId === SAND && c.count === 1), `应扣掉那 1 件砂,实得 ${JSON.stringify(f.consumed)}`);
  ok(f.result.row.item_name.length > 0 && !f.result.row.item_name.includes('未知物品'), `回执应带可读名字,实得「${f.result.row.item_name}」`);
});

ta('缺省构造:materialInfo 认得自己炼出的奇物(名字 = 配方行,带「奇物」标签,价值 > 0)', async () => {
  const sim = freshSim();
  const odd = await mintOddity(sim);
  const info = sim.alchemy.materialInfo(odd.id);
  ok(info !== undefined, '应认得这件奇物');
  eq(info!.name, odd.name, '名字取配方行');
  ok(info!.tags.includes('奇物'), `标签应含「奇物」,实得 ${info!.tags.join('、')}`);
  ok(info!.value > 0, `价值应 > 0(否则会被门禁当非材料),实得 ${info!.value}`);
});

ta('缺省构造:门禁预演奇物 + 砂 ⇒ 通过(不再是「投料含未知物品」)', async () => {
  const sim = freshSim();
  const odd = await mintOddity(sim);
  const g = sim.alchemy.preview([odd.id, SAND], false);
  ok(g.pass, `门禁应放行,实得:${g.message}`);
});

ta('缺省构造:奇物材料过了门禁、地面没有料 ⇒ INVENTORY 拒收,且不动地面(砂还在)', async () => {
  const sim = freshSim();
  const odd = await mintOddity(sim);
  sim.dropItem(3, 3, SAND, 1); /* 只放砂,不放奇物 */
  const f = await sim.forgeAlchemy([odd.id, SAND], { playerName: '259', x: 3, y: 3 });
  eq(f.ok, false, '地面没有奇物 ⇒ 不应成功');
  if (f.ok) return;
  eq(f.stage, 'INVENTORY', '应是库存拒收而不是门禁拒收(门禁已认得奇物)');
  ok(f.message.includes(String(odd.id)), `回执应点出缺的是哪件,实得:${f.message}`);
  eq(sim.takeGroundItemNear(3, 3, SAND, 3), true, '拒收不动世界:砂仍在地面');
});

ta('奇物链:二代奇物也能再当材料(解析器沿配方链反查)', async () => {
  const sim = freshSim();
  const o1 = await mintOddity(sim);
  const r2 = await sim.alchemy.forge({ itemIds: [o1.id, SAND], playerName: '259' });
  if (!r2.ok) throw new Error(`二代炼制应走通,实得 ${r2.stage}:${r2.message}`);
  const o2 = forgedItemIdOf(r2.recipeHash);
  ok(o2 !== o1.id, '二代奇物 id 应不同于一代');
  const r3 = await sim.alchemy.forge({ itemIds: [o2, SAND], playerName: '259' });
  ok(r3.ok, `三代炼制(以二代奇物为材料)应走通,实得 ${r3.ok ? '' : `${r3.stage}:${r3.message}`}`);
});

ta('跨实例不串味:A 炼出的奇物,另一个缺省构造的 B 不认;B 自己炼过才认', async () => {
  const a = freshSim();
  const odd = await mintOddity(a);
  ok(a.alchemy.materialInfo(odd.id) !== undefined, '前置:A 自己认得');
  const b = freshSim();
  eq(b.alchemy.recipeCount(), 0, 'B 的配方库应是空的(不与 A 共享)');
  eq(b.alchemy.materialInfo(odd.id), undefined, 'B 没炼过 ⇒ 不认 A 的奇物');
  const g = b.alchemy.preview([odd.id, SAND], false);
  eq(g.pass, false, 'B 的门禁应拒绝 A 的奇物');
  ok(g.message.includes('未知物品'), `拒收理由应是未知物品,实得:${g.message}`);
  const own = await mintOddity(b);
  eq(own.id, odd.id, '同一条路线的奇物 id 是确定性的');
  ok(b.alchemy.materialInfo(odd.id) !== undefined, 'B 自己炼过之后才认');
});

ta('内容表物品行为不变:缺省构造下 108 + 112 照常炼,hash 仍是「108_112」', async () => {
  const sim = freshSim();
  sim.dropItem(3, 3, SAND, 1);
  sim.dropItem(3, 3, SAND2, 1);
  const f = await sim.forgeAlchemy([SAND, SAND2], { playerName: '259', x: 3, y: 3 });
  if (!f.ok) throw new Error(`内容表物品应照常炼,实得 ${f.stage}:${f.message}`);
  eq(f.result.recipeHash, `${SAND}_${SAND2}`, '配方 hash');
});

ta('显式注入 alchemy 的世界原样使用注入的服务:缺省解析器不覆盖注入方的选择', async () => {
  const store = new MemoryRecipeStore();
  const svc = createAlchemyService({ store, llm: new StubLlmClient(), allowDegrade: true });
  const sim = new WorldSim({ sizeCells: 16, mobs: false, alchemy: svc });
  eq(sim.alchemy === svc, true, '应是注入的那个服务');
  const r = await svc.forge({ itemIds: [SAND, SAND2], playerName: '259' });
  if (!r.ok) throw new Error('前置:注入服务应能炼');
  eq(sim.alchemy.materialInfo(forgedItemIdOf(r.recipeHash)), undefined, '注入服务没带解析器 ⇒ 世界不替它补');
});

ta('只注入 alchemyStore(不注入 alchemy):缺省服务的解析器读的是它自己写入的库,不是注入的读口库', async () => {
  const injected = new MemoryRecipeStore();
  const sim = new WorldSim({ sizeCells: 16, mobs: false, alchemyStore: injected });
  const odd = await mintOddity(sim);
  ok(sim.alchemy.materialInfo(odd.id) !== undefined, '缺省服务写进哪个库,解析器就读哪个库');
});

runAsyncQueue().then(() => {
  console.log(`\n[WS-FND-259] ${passed}/${total} 通过`);
  if (passed !== total) process.exit(1);
});
