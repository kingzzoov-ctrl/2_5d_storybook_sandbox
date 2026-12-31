/** D1 work orders on a real in-memory connection, grid and water field.
 * Position, quest acceptance and permission are inputs. No network or
 * selected private file is exercised here. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import { openCreekWorkshopSupply } from '../server/src/db/r2_creek_workshop_supply.ts';
import { bindFormalCreekRepairRoom, type CreekLiveWater } from '../server/src/sim/r2_creek_repair_room.ts';
import { buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import { WorldGrid } from '../server/src/world/grid.ts';
import { FluidField } from '../server/src/world/fluid.ts';

const actor = 'repair923';
const scope = { worldNamespace: 'storybook-r2', contentRevision: 'r2-region-content-set@1',
  worldSaveId: 'guide923', saveEpoch: 'winter', mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION } as const;

function guide(tie: 'rope' | 'stone') {
  const file = openNodeSqlite(':memory:');
  const db = file.connection();
  const supply = openCreekWorkshopSupply(db, scope);
  const terrain = buildCreekBayHydraulicTerrain(), side = terrain.engineSize;
  const grid = new WorldGrid(), fluid = new FluidField(side, side);
  terrain.cells.forEach((t, i) => {
    const x = i % side, y = Math.floor(i / side);
    grid.setCell(x, y, x === 28 && y === 14 ? { ...t, obj: 502 } : t);
    fluid.setCell(x, y, { elev: t.elev, base: t.base, solid: grid.isSolidAt(x, y), amount: terrain.initialAmounts[i] });
  });
  let control = false;
  const world = { grid, fluid,
    playerPosition: () => control ? { x: 54.5, y: 21.5, z: 0 } : { x: 28.5, y: 15.5, z: 0 },
    vitalsOf: () => ({ hp: 4, downed: false }),
  } as unknown as CreekLiveWater['world'];
  const room: CreekLiveWater = { world, scope, publicRevision: 0, terrainRevision: 0, minimumSupply: false };
  const mount = () => bindFormalCreekRepairRoom<string>(db, scope, {
    openedSave: () => ({ scope, connection: db }), room: () => room,
    seatOf: s => s === actor ? { actorId: actor, scope, region: 'creek-bay' } : null,
    ownRepairAccepted: a => a === actor, mayOperatePublicWater: a => a === actor,
  });
  let repair = mount();
  eq(supply.gather(actor, 'pine', 'log').status, 'gathered-work-material');
  if (tie === 'rope') {
    eq(supply.gather(actor, 'grassWest', 'west').status, 'gathered-work-material');
    eq(supply.gather(actor, 'grassEast', 'east').status, 'gathered-work-material');
    eq(supply.craft(actor, 160, 'rope').status, 'crafted-work-material');
  } else {
    eq(supply.gather(actor, 'stones', 'first').status, 'gathered-work-material');
    eq(supply.gather(actor, 'stones', 'second').status, 'gathered-work-material');
  }
  eq(supply.craft(actor, 151, 'boards').status, 'crafted-work-material');
  const fit = (requestId: string) => repair.actions.fit(actor, tie, requestId);
  const held = fit('fit1');
  if (held.status !== 'guide-board-held') throw Error('D1 must actually hold the materials');
  const orderId = held.orderId;
  const handoff = () => db.get('SELECT state,parts,purpose,stockRevision FROM main.r2_creek_supply_handoff WHERE id=?', [orderId])!;
  const snapshot = () => JSON.stringify({
    rows: db.all('SELECT token,state,data FROM main.r2_creek_d1_orders_v1 ORDER BY token', []),
    lots: db.all('SELECT event,remaining FROM main.r2_creek_supply_lot ORDER BY rev', []),
    handoff: handoff(), revision: supply.read(actor).stockRevision,
    first: db.get('SELECT COUNT(*) AS n FROM main.r2_creek_d1_minimum_v1', [])!.n,
    water: [room.publicRevision, room.terrainRevision, room.minimumSupply],
  });
  const setParts = (parts: unknown) => db.run('UPDATE main.r2_creek_supply_handoff SET parts=? WHERE id=?', [JSON.stringify(parts), orderId]);
  const parts = JSON.parse(String(handoff().parts)) as { item: number; count: number; event: string }[];
  return { db, supply, room, handoff, snapshot, parts, setParts, fit, orderId,
    rebind: () => { repair = mount(); }, close: () => file.close(),
    refund: (id = orderId) => {
      control = false;
      return repair.actions.refundUnused(actor, { orderId: id, requestId: 'refund-' + id });
    },
    install: () => {
      control = true;
      return repair.actions.install(actor, { requestId: 'install', expectedPublicRevision: 0, direction: 'south-then-east' });
    },
  };
}

test('FND923-1 原两种配方都能退回、再领，重挂和后采集不影响原单，旧号不退新单', () => {
  for (const tie of ['rope', 'stone'] as const) {
    const g = guide(tie);
    try {
      eq(g.supply.gather(actor, 'pine', 'later').status, 'gathered-work-material');
      g.rebind();
      const before = g.snapshot();
      eq(g.db.transaction(() => g.refund()).status, 'denied');
      eq(g.snapshot(), before);
      const r = g.refund();
      if (r.status !== 'materials-returned') throw Error('no physical refund');
      eq(r.returned[151], 2);
      eq(tie === 'stone' ? r.returned[106] : r.returned[160], tie === 'stone' ? 2 : 1);
      for (const p of g.parts) {
        eq(g.db.get('SELECT remaining FROM main.r2_creek_supply_lot WHERE event=?', [p.event])!.remaining, p.count);
      }
      eq(g.handoff().state, 'released');
      eq(g.refund().status, 'denied');
      const next = g.fit('fit2');
      if (next.status !== 'guide-board-held') throw Error('cannot reuse returned lots');
      ok(next.orderId !== g.orderId);
      const again = g.snapshot();
      eq(g.refund().status, 'denied');
      eq(g.snapshot(), again);
      eq(g.refund(next.orderId).status, 'materials-returned');
    } finally { g.close(); }
  }
});

test('FND923-2 石料缺件、同粒复用、数量或预留修订异常均原样保留', () => {
  const g = guide('stone');
  try {
    const [a, b] = g.parts.filter(p => p.item === 106), board = g.parts.find(p => p.item === 151)!;
    for (const bad of [[a, board], [a, a, board], [a, b, { ...board, count: 1 }]]) {
      g.setParts(bad);
      const before = g.snapshot();
      eq(g.refund().status, 'denied');
      eq(g.snapshot(), before);
    }
    g.setParts(g.parts);
    g.db.run('UPDATE main.r2_creek_supply_handoff SET stockRevision=stockRevision-1 WHERE id=?', [g.orderId]);
    const before = g.snapshot();
    eq(g.refund().status, 'denied');
    eq(g.snapshot(), before);
  } finally { g.close(); }
});

test('FND923-3 不退别的工序，不向已在库的绳重复加料', () => {
  const g = guide('rope');
  try {
    g.db.run("UPDATE main.r2_creek_supply_handoff SET purpose='d3-branch-rack' WHERE id=?", [g.orderId]);
    const other = g.snapshot();
    eq(g.refund().status, 'denied');
    eq(g.snapshot(), other);
    g.db.run("UPDATE main.r2_creek_supply_handoff SET purpose='d1-rope' WHERE id=?", [g.orderId]);
    g.db.run('UPDATE main.r2_creek_supply_lot SET remaining=1 WHERE item=160', []);
    const duplicate = g.snapshot();
    eq(g.refund().status, 'denied');
    eq(g.snapshot(), duplicate);
  } finally { g.close(); }
});

test('FND923-4 安装缺绳时撤销暂扣且不换水场，原件齐全才可一次开水', () => {
  const g = guide('rope');
  try {
    const { grid, fluid } = g.room.world;
    g.setParts(g.parts.filter(p => p.item !== 160));
    const before = g.snapshot();
    // SQLite counts even the UPDATE undone by the outer rollback.
    const changes = () => Number(g.db.get('SELECT total_changes() AS n', [])!.n);
    const attempts = changes();
    const refused = g.install();
    eq(changes() - attempts, 1, '已暂记 used，不能用写前拒绝冒充回滚');
    if (refused.status !== 'denied') throw Error('damaged order escaped');
    eq(refused.reason, 'durable-water-transaction-refused');
    eq(g.snapshot(), before);
    ok(g.room.world.grid === grid && g.room.world.fluid === fluid);
    g.setParts(g.parts);
    eq(g.install().status, 'installed-and-flowing');
    eq(g.handoff().state, 'used');
    eq(g.room.minimumSupply, true);
    eq(g.room.publicRevision, 1);
    ok(g.room.world.grid !== grid && g.room.world.fluid !== fluid);
    const after = g.snapshot();
    eq(g.refund().status, 'denied');
    eq(g.install().status, 'denied');
    eq(g.snapshot(), after);
  } finally { g.close(); }
});

report('WS-FND-923');
