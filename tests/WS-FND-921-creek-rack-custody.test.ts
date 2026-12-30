/** D3. Real workshop, handoff and shore transactions in memory. Movement
 * and terrain are controlled inputs, not evidence of playable pathfinding. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import { openCreekWorkshopSupply } from '../server/src/db/r2_creek_workshop_supply.ts';
import { CREEK_PROTECTED_ADULT } from '../server/src/mobs/host.ts';
import { bindCreekBeaverShore, D3_BEAVER_SHORE, type CreekBeaverShoreHost } from '../server/src/sim/r2_creek_beaver_shore.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import { FluidKind } from '../server/src/world/fluid.ts';

const scope = { worldNamespace: 'storybook-r2', contentRevision: 'r2-region-content-set@1',
  worldSaveId: 'rack921', saveEpoch: 'winter', mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION } as const;
const actor = 'dawn921';
const { adultHome: HOME, adultPickup: TAKE, adultDeposits: TURN } = D3_BEAVER_SHORE;
type Scene = NonNullable<ReturnType<CreekBeaverShoreHost<string>['room']>>;

function makeRack() {
  const store = openNodeSqlite(':memory:');
  const db = store.connection();
  const supply = openCreekWorkshopSupply(db, scope);
  const adult = { alive: true, def: { id: 'mob_beaver' }, x: HOME[0] + .5, y: HOME[1] + .5, z: 0 };
  let eligible = true;
  const world = {
    frame: 10,
    mobHost: { runtimeOf: (id: string) => id === CREEK_PROTECTED_ADULT ? adult : null, installCreekAdult: () => true },
    physics: { bodies: new Map([[CREEK_PROTECTED_ADULT, adult]]) },
    vitalsOf: () => ({ hp: 5, downed: false }),
    playerPosition: () => ({ x: 65.5, y: 51.5, z: 0 }),
    grid: {
      isSolidAt: () => false, objIdAt: () => 351,
      fieldsAt: (x: number, y: number) => ({ elev: Elevation.GROUND, floor: 2,
        obj: x === 67 && y === 55 ? 351 : 0, base: BaseFluid.ROCK }),
    },
    fluid: { kindAt: () => FluidKind.WATER,
      amountAt: (x: number, y: number) => x >= 68 && x <= 70 && y >= 55 && y <= 57 ? 400 : 0 },
  };
  const scene: Scene = { scope, world: world as unknown as Scene['world'],
    publicRevision: 0, terrainRevision: 0, minimumSupply: false };
  const mount = () => bindCreekBeaverShore<string>(db, scope, {
    openedSave: () => ({ scope, connection: db }), room: () => scene,
    seatOf: s => s === actor ? { actorId: actor, region: 'creek-bay', scope } : null,
    ownEcologyAccepted: a => eligible && a === actor, mayOperatePublicWater: () => false,
    ownsActiveCarry: (a, inside) => eligible && a === actor && db.isTransactionActive?.() === inside,
  });
  let shore = mount();
  for (const site of ['pine', 'grassWest', 'grassEast'] as const) {
    eq(supply.gather(actor, site, site).status, 'gathered-work-material', site);
  }
  eq(supply.craft(actor, 160, 'rope').status, 'crafted-work-material');
  eq(supply.craft(actor, 151, 'boards').status, 'crafted-work-material');
  eq(shore.observe(actor, 'survey').status, 'own-bank-survey');
  eq(shore.offerRack(actor).status, 'rack-at-rock-with-held-materials');
  const snapshot = () => {
    const order = db.get('SELECT stage,detail FROM r2_creek_d3_shore_v1 WHERE actor=?', [actor]);
    const h = db.get('SELECT parts,stockRevision,state FROM r2_creek_supply_handoff WHERE actor=?', [actor]);
    if (!order || !h || typeof h.parts !== 'string') throw Error('missing rack');
    return { stage: order.stage, detail: order.detail, state: h.state, parts: h.parts,
      heldAt: h.stockRevision, revision: supply.read(actor).stockRevision };
  };
  return {
    db, snapshot, close: () => store.close(), reopen: () => { shore = mount(); },
    eligibility: (next: boolean) => { eligible = next; },
    offer: () => shore.offerRack(actor),
    gather: () => supply.gather(actor, 'stones', 'later'),
    arrive: ([x, y]: readonly [number, number], advance = true) => {
      if (advance) world.frame++;
      adult.x = x + .5;
      adult.y = y + .5;
      return shore.afterMobTick();
    },
  };
}

test('FND921-1 两站分帧、同批，期间另采石不作废，重访不再消费', () => {
  const r = makeRack();
  try {
    const original = r.snapshot();
    r.arrive(TAKE);
    const carrying = r.snapshot();
    eq(carrying.stage, 'carrying');
    eq(carrying.state, 'held');
    r.arrive(TURN, false);
    eq(r.snapshot(), carrying, '同帧不能交');
    eq(r.gather().status, 'gathered-work-material');
    const before = r.snapshot();
    r.arrive(TURN);
    const done = r.snapshot();
    eq(done.stage, 'relocated');
    eq(done.state, 'used');
    eq(done.parts, original.parts);
    eq(done.revision, before.revision + 1);
    r.arrive(TURN);
    r.reopen();
    r.arrive(TURN);
    eq(r.snapshot(), done, '完成单不重做');
  } finally { r.close(); }
});

test('FND921-2 TAKE 必须确有托管，且两件成品都已从各自原批扣尽', () => {
  const r = makeRack();
  try {
    r.db.run("UPDATE r2_creek_supply_handoff SET state='released' WHERE actor=?", [actor]);
    const missing = r.snapshot();
    r.arrive(TAKE);
    eq(r.snapshot(), missing, '无托管不能起运');
    r.db.run("UPDATE r2_creek_supply_handoff SET state='held' WHERE actor=?", [actor]);
    r.db.run('UPDATE r2_creek_supply_lot SET remaining=1 WHERE actor=? AND item=160', [actor]);
    const held = r.snapshot();
    r.arrive(TAKE);
    eq(r.snapshot(), held, '绳仍在库存');
    r.db.run('UPDATE r2_creek_supply_lot SET remaining=0 WHERE actor=? AND item=160', [actor]);
    r.arrive(TAKE);
    eq(r.snapshot().stage, 'carrying');
  } finally { r.close(); }
});

test('FND921-3 TURN 拒绝等量换绳、额外物件和批次异常，失败保留原单与修订', () => {
  const r = makeRack();
  try {
    r.arrive(TAKE);
    const picked = r.snapshot();
    eq(picked.stage, 'carrying');
    const parts = JSON.parse(picked.parts) as { event: string; item: number; count: number }[];
    const changed = parts.map(p => p.item === 160 ? { ...p, event: 'another-rope' } : p);
    const extra = [...parts, { event: 'extra', item: 106, count: 1 }];
    for (const replacement of [changed, extra]) {
      r.db.run('UPDATE r2_creek_supply_handoff SET parts=? WHERE actor=?', [JSON.stringify(replacement), actor]);
      const before = r.snapshot();
      eq(r.arrive(TURN), { status: 'denied', reason: 'work-not-committed' }, '已进入托管事务并拒绝');
      eq(r.snapshot(), before, '不认等量或多余材料');
    }
    r.db.run('UPDATE r2_creek_supply_handoff SET parts=? WHERE actor=?', [picked.parts, actor]);
    r.db.run('UPDATE r2_creek_supply_lot SET remaining=1 WHERE actor=? AND item=151', [actor]);
    eq(r.arrive(TURN), { status: 'denied', reason: 'work-not-committed' }, '复核时原批已有余量');
    eq(r.snapshot(), picked, '交料时也须复核已扣尽的原板批');
    r.db.run('UPDATE r2_creek_supply_lot SET remaining=0 WHERE actor=? AND item=151', [actor]);
    eq(r.gather().status, 'gathered-work-material');
    r.db.run('UPDATE r2_creek_supply_handoff SET stockRevision=stockRevision+1 WHERE actor=?', [actor]);
    const swapped = r.snapshot();
    eq(swapped.heldAt, swapped.revision, '新修订仍落在当前库存修订范围内');
    eq(r.arrive(TURN), { status: 'denied', reason: 'work-not-committed' }, '托管修订已变');
    eq(r.snapshot(), swapped, '不允许用当前总修订代替本次托管');
    r.db.run('UPDATE r2_creek_supply_handoff SET stockRevision=stockRevision-1 WHERE actor=?', [actor]);
    r.arrive(TURN);
    eq(r.snapshot().stage, 'relocated', '原批恢复可在后一帧重核');
  } finally { r.close(); }
});

test('FND921-4 失去资格回窝暂存，重挂及重装后都得重新取料', () => {
  const r = makeRack();
  try {
    const held = r.snapshot();
    r.arrive(TAKE);
    r.eligibility(false);
    r.arrive(TURN);
    eq(r.snapshot().stage, 'carrying', '失权不交料');
    r.arrive(HOME);
    const parked = r.snapshot();
    eq(parked.state, 'held');
    ok(JSON.parse(String(parked.detail)).parked === true, '原单暂存');
    r.eligibility(true);
    eq(r.offer().status, 'rack-at-rock-with-held-materials');
    r.arrive(TURN);
    eq(r.snapshot().stage, 'offered');
    r.arrive(TAKE);
    eq(r.snapshot().stage, 'carrying');
    r.reopen();
    r.arrive(TURN);
    eq(r.snapshot().stage, 'offered', '重装不得继承上次取料');
    r.arrive(TAKE);
    r.arrive(TURN);
    const done = r.snapshot();
    eq(done.stage, 'relocated');
    eq(done.parts, held.parts);
    eq(done.revision, held.revision + 1, '只实际结算一次');
  } finally { r.close(); }
});

report('WS-FND-921');
