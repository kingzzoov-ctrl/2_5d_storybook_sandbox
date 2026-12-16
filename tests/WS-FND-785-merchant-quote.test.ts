/** Actual assembled memory rooms and world/depot/item ledgers, not a payment
 * integration or live room. Setup coins are test-only content item 755. */
import { eq, ok, report, test, mulberry32 } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { AccessMode } from '../server/src/db/repo.ts';
import { readMerchantQuote, type MerchantRead } from '../server/src/net/merchant_quote.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const COIN = 755, RELIC = 704, DEPOT = 515, stall = [1, 1] as const;
const alice = 'test-shop-one', bob = 'test-shop-two', visitor = 'test-other-room';
const shelf = { kind: 'catalog' } as const;
const estimate = (qty: number, itemId = RELIC) => ({ kind: 'estimate', qty, itemId });
type Denied = Extract<MerchantRead, { status: 'denied' }>;
const denied = (reason: Denied['reason']): Denied => ({ status: 'denied', reason });
let sequence = 0;
function fixture(ownerId = alice, ...other: string[]) {
  const a = assemble({ roomId: 'merchant-fixture-' + ++sequence, ownerId, memory: true,
    sizeCells: 32, mobs: false, clock: { nowMs: () => 0 }, rng: mulberry32(785) });
  const room = a.runtime, sim = room.worldSaveHost;
  if (!(sim instanceof WorldSim)) throw Error('Need actual assembled WorldSim');
  eq(room.db, null, 'fixture must not open a file/database');
  for (const user of [ownerId, ...other]) ok(room.join({ userId: user, asGuest: user !== ownerId }).ok);
  sim.setCell(stall[0], stall[1], { obj: DEPOT });
  function member(user = ownerId) {
    const seat = room.members.get(user);
    if (!seat) throw Error('Need admitted real member');
    return seat;
  }
  function giveGameCoins(user: string, n: number) {
    for (let left = n; left > 0; left -= 60) {
      const source = 'fixture-coin-grant-' + ++sequence;
      room.grantItemSource(user, source);
      ok(room.applyInventory(user, { ops: [{ itemId: COIN, delta: Math.min(left, 60), source }] }).allowed);
    }
  }
  const read = (request: unknown = shelf, user = ownerId) => readMerchantQuote(room, member(user), stall, request);
  const baseline = () => ({
    stall: sim.stallStockOf(), settlement: sim.exportRoomSystemsSnapshot(), tick: room.state.meta.tick,
    activity: room.lastActivityMs, saveCount: room.saveCount,
    inventories: [ownerId, ...other].map(id => room.authoritativeItemIds(id)
      .map(itemId => [itemId, room.authoritativeItemCount(id, itemId)])),
  });
  return { room, sim, member, giveGameCoins, read, baseline };
}

test('FND785-1 offers actual room stock and frozen item price; two admitted viewers get only their own virtual game coin checks', () => {
  const f = fixture(alice, bob);
  f.giveGameCoins(alice, 100); f.giveGameCoins(bob, 49);
  const before = f.baseline();
  const listed = f.read();
  if (listed.status !== 'catalog') throw Error('No genuine nearby virtual shelf');
  const crown = { itemId: RELIC, name: '果冻王凝露皇冠', unitGameCoins: 25, stockNow: 5 };
  eq(listed.rows.find(p => p.itemId === RELIC), crown);
  eq([listed.basis, listed.currencyItemId, listed.ownGameCoins, listed.truncated],
    ['observed-not-reserved', 755, 100, false]);
  ok(!listed.rows.some(p => p.itemId === COIN));
  const saw = (coins: number): Extract<MerchantRead, { status: 'estimate' }> => ({
    status: 'estimate', basis: 'observed-not-reserved', currencyItemId: 755, ownGameCoins: coins,
    item: crown, qty: 2, estimatedGameCoins: 50, enoughGameCoinsNow: coins >= 50, withinBatchLimit: true,
  });
  eq(f.read(estimate(2), bob), saw(49));
  eq(f.read(estimate(2), alice), saw(100));
  eq(f.read(estimate(2), alice), saw(100), 'repeat must not reserve, charge, or change available stock');
  eq(f.read(estimate(3)), { ...saw(100), qty: 3, estimatedGameCoins: 75, withinBatchLimit: false });
  ok(Object.isFrozen(listed) && Object.isFrozen(listed.rows) && Object.isFrozen(listed.rows[0]));
  for (const key of ['token', 'actorId', 'orderId', 'charged', 'receipt', 'buy', 'currencyAmount']) {
    ok(!Object.hasOwn(listed, key));
  }
  eq(f.baseline(), before, 'stock, settlement ledger, clock/activity/save facts and both item inventories unchanged');
});

test('FND785-2 inaccessible, foreign, copied, offline and closed seat are indistinguishable and do not inspect shop or money', () => {
  const a = fixture(alice, bob), b = fixture(visitor, alice);
  const aa = a.member(), bb = b.member(alice);
  b.giveGameCoins(visitor, 30);
  b.sim.setStallStock({ [RELIC]: 2 });
  const otherShelf = b.read();
  if (otherShelf.status !== 'catalog') throw Error('Need distinct genuine room shelf');
  eq([otherShelf.ownGameCoins, otherShelf.rows.map(row => row.stockNow)], [30, [2]]);
  ok(a.room.setAccess(alice, AccessMode.PASSWORD, 'fixture-lock').ok);
  eq(a.room.join({ userId: visitor }).ok, false);
  let privateReads = 0;
  const realStock = a.sim.stallStockOf.bind(a.sim), realCount = a.room.authoritativeItemCount.bind(a.room);
  a.sim.stallStockOf = () => { privateReads++; return realStock(); };
  a.room.authoritativeItemCount = (actor, item) => { privateReads++; return realCount(actor, item); };
  eq(readMerchantQuote(a.room, b.member(), stall, shelf), denied('NO_ACCESS'));
  eq(readMerchantQuote(a.room, bb, stall, shelf), denied('NO_ACCESS'), 'same actor string in another room is not its admitted seat here');
  eq(readMerchantQuote(a.room, { ...aa }, stall, shelf), denied('NO_ACCESS'));
  a.room.disconnect(bob);
  eq(readMerchantQuote(a.room, a.member(bob), stall, estimate(2)), denied('NO_ACCESS'));
  eq(privateReads, 0);
  // A valid existing member can read what this room actually exposes, not the foreign shelf.
  const own = a.read();
  if (own.status !== 'catalog') throw Error('Need original genuine room shelf');
  eq([own.ownGameCoins, own.rows.find(row => row.itemId === RELIC)?.stockNow], [0, 5]);
  eq(privateReads, 2);
  a.room.close();
  privateReads = 0;
  eq(readMerchantQuote(a.room, aa, stall, shelf), denied('NO_ACCESS'));
  eq(privateReads, 0);
});

test('FND785-3 current physical stall and exact quantity required; changed stock renders newly and never invents prices', () => {
  const f = fixture();
  const before = f.baseline();
  const invalid = [estimate(0), estimate(-1), estimate(1.5), estimate(65), estimate(NaN), estimate(1, Infinity),
    { qty: 2, itemId: RELIC }, { ...estimate(1), actorId: bob }, { ...shelf, quantity: 1 }];
  for (const request of invalid) eq(f.read(request), denied('INVALID_REQUEST'));
  eq(f.read(estimate(6)), denied('INSUFFICIENT_STOCK'));
  eq(f.read(estimate(1, 101)), denied('NOT_LISTED'));
  eq(f.read(estimate(1, COIN)), denied('NOT_LISTED'));
  eq(f.baseline(), before);

  const far = [20, 20] as const;
  f.sim.setCell(far[0], far[1], { obj: DEPOT });
  eq(readMerchantQuote(f.room, f.member(), far, shelf), denied('STALL_NOT_NEAR'));
  eq(readMerchantQuote(f.room, f.member(), [1.25, 1], shelf), denied('STALL_NOT_NEAR'));
  f.sim.setCell(stall[0], stall[1], { obj: 0 });
  eq(f.read(), denied('STALL_NOT_NEAR'));

  f.sim.setCell(stall[0], stall[1], { obj: DEPOT });
  f.sim.setStallStock({ [RELIC]: 1, 101: 20, [COIN]: 43 }); // valid world admin setup, not a quote operation
  const newBaseline = f.baseline();
  const now = f.read();
  if (now.status !== 'catalog') throw Error('Need current room shelf');
  eq(now.rows.map(p => [p.itemId, p.stockNow]), [[RELIC, 1]]);
  eq(f.read(estimate(2)), denied('INSUFFICIENT_STOCK'));
  const one = f.read(estimate(1));
  if (one.status !== 'estimate') throw Error('Need one item nonbinding estimate');
  eq([one.estimatedGameCoins, one.item.stockNow, one.enoughGameCoinsNow], [25, 1, false]);
  eq(f.baseline(), newBaseline);
});

test('FND785-4 departed seat and absent bound world fail closed; request getters are not run', () => {
  const f = fixture(alice, bob), old = f.member(bob);
  let getterReads = 0;
  eq(f.read({ kind: 'estimate', itemId: RELIC, get qty() { getterReads++; return 1; } }), denied('INVALID_REQUEST'));
  eq(getterReads, 0);
  ok(f.room.leave(bob));
  ok(f.room.join({ userId: bob }).ok);
  eq(readMerchantQuote(f.room, old, stall, shelf), denied('NO_ACCESS'));
  const trueHost = f.sim;
  f.room.worldSaveHost = null;
  try { eq(f.read(), denied('UNAVAILABLE')); } finally { f.room.worldSaveHost = trueHost; }
  const locate = trueHost.playerPosition.bind(trueHost);
  let positionReads = 0;
  trueHost.playerPosition = (id) => { positionReads++; return locate(id); };
  Object.defineProperty(trueHost, 'stallStockOf', { value: undefined, configurable: true });
  try {
    eq(f.read(), denied('UNAVAILABLE'), 'host without the actual shelf read cap cannot invent a quote');
    eq(positionReads, 0);
  } finally { Reflect.deleteProperty(trueHost, 'stallStockOf'); }
  eq(f.read().status, 'catalog');
});
test('FND785-5 only ordinary data shapes pass; proxy/revoked cells and requests never reach reflection or room reads', () => {
  const f = fixture(), admitted = f.member(), before = f.baseline();
  let reflected = 0, readTotal = 0, accessChecked = 0, getterReads = 0;
  const handlers: ProxyHandler<object> = {
    getPrototypeOf(target) { reflected++; return Reflect.getPrototypeOf(target); },
    ownKeys(target) { reflected++; return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, prop) { reflected++; return Reflect.getOwnPropertyDescriptor(target, prop); },
  };
  const q = estimate(1);
  const revokedRequest = Proxy.revocable(q, {});
  const revokedCell = Proxy.revocable([...stall], {});
  revokedRequest.revoke();
  revokedCell.revoke();
  const authorize = f.room.authorize.bind(f.room), position = f.sim.playerPosition.bind(f.sim);
  const stock = f.sim.stallStockOf.bind(f.sim), coins = f.room.authoritativeItemCount.bind(f.room);
  f.room.authorize = (id, op) => { accessChecked++; return authorize(id, op); };
  f.sim.playerPosition = (id) => { readTotal++; return position(id); };
  f.sim.stallStockOf = () => { readTotal++; return stock(); };
  f.room.authoritativeItemCount = (id, item) => { readTotal++; return coins(id, item); };
  const accessorCell: unknown[] = [...stall];
  Object.defineProperty(accessorCell, '0', { get() { getterReads++; return stall[0]; } });
  class SpecialArray extends Array<number> {}
  const nonDataRequests = [new Proxy(q, handlers), revokedRequest.proxy, new Date(0),
    { kind: 'estimate', itemId: RELIC, get qty() { getterReads++; return 1; } }];
  const nonDataCells = [new Proxy([...stall], handlers), revokedCell.proxy, accessorCell,
    new SpecialArray(1, 1), Object.assign([...stall], { extra: true })];
  for (const candidate of nonDataRequests) eq(f.read(candidate), denied('INVALID_REQUEST'));
  for (const cell of nonDataCells) eq(readMerchantQuote(f.room, admitted, cell, q), denied('STALL_NOT_NEAR'));
  eq([reflected, accessChecked, readTotal, getterReads], [0, 0, 0, 0]);
  eq(f.baseline(), before);
  eq(f.read(q).status, 'estimate');
  ok(accessChecked > 0 && readTotal > 0);
});
report('WS-FND-785');
