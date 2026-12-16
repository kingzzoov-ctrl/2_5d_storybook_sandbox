/**
 * Read-only shelf and price preview for the current room's 515 depot.
 * Called by trusted in-process code with an already admitted MemberSession;
 * this does not authenticate/route a client, reserve stock, or place orders.
 * Every amount is a count of virtual item 755, never real currency.
 */
import { types } from 'node:util';
import { COIN_ITEM_ID, ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { RoomStatus } from '../db/repo.ts';
import { listable, priceOf } from '../systems/depot.ts';
import { MAX_ITEM_DELTA_PER_TICK } from './anticheat.ts';
import { RoomAction, RoomRuntime, type MemberSession, type WorldSaveHost } from './room.ts';

const DEPOT = 515;
const VIEW_REACH = 2;
const CATALOG_LIMIT = 24;
const QUANTITY_LIMIT = 64;
type Cell = readonly [x: number, y: number];
/** Read-only optional capability of the *already bound* room world. Do not
 * depend on a simulation class or let the caller supply a different host. */
type DepotHost = Pick<WorldSaveHost, 'playerPosition' | 'materials' | 'purchaseQuote'> &
  Readonly<{ stallStockOf?(): Readonly<Record<number, number>> }>;
type CatalogEntry = Readonly<{ itemId: number; name: string; unitGameCoins: number; stockNow: number }>;
type Common = Readonly<{ basis: 'observed-not-reserved'; currencyItemId: typeof COIN_ITEM_ID; ownGameCoins: number }>;
type Denial = 'NO_ACCESS' | 'STALL_NOT_NEAR' | 'UNAVAILABLE' | 'INVALID_REQUEST' | 'NOT_LISTED' | 'INSUFFICIENT_STOCK';
type Query = Readonly<{ kind: 'catalog' }> | Readonly<{ kind: 'estimate'; itemId: number; qty: number }>;
export type MerchantRead =
  | (Common & Readonly<{ status: 'catalog'; rows: readonly CatalogEntry[]; truncated: boolean }>)
  | (Common & Readonly<{
    status: 'estimate'; item: CatalogEntry; qty: number; estimatedGameCoins: number;
    enoughGameCoinsNow: boolean; withinBatchLimit: boolean;
  }>)
  | Readonly<{ status: 'denied'; reason: Denial }>;
const denied = (reason: Denial): MerchantRead => Object.freeze({ status: 'denied', reason });
const whole = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
function field(value: object, key: PropertyKey): unknown {
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
}
function queryOf(value: unknown): Query | null {
  if (typeof value !== 'object' || value === null || types.isProxy(value) || Array.isArray(value)) return null;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const count = Reflect.ownKeys(value).length;
  const kind = field(value, 'kind');
  if (kind === 'catalog' && count === 1) return { kind };
  const id = field(value, 'itemId'), qty = field(value, 'qty');
  return kind === 'estimate' && count === 3 && whole(id) && id > 0 && whole(qty) && qty > 0 && qty <= QUANTITY_LIMIT
    ? { kind, itemId: id, qty } : null;
}

function cellOf(value: unknown): Cell | null {
  if (typeof value !== 'object' || value === null || types.isProxy(value) || !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== 3 ||
    field(value, 'length') !== 2) return null;
  const x = field(value, '0'), y = field(value, '1');
  return whole(x) && whole(y) && x >= 0 && y >= 0 ? [x, y] : null;
}

function entry(id: number, current: Readonly<Record<number, number>>): CatalogEntry | null {
  const def = ITEM_BY_ID.get(id);
  if (!def || !listable(id).ok) return null;
  const price = priceOf(id);
  if (price.kind !== 'PRICED' || !whole(price.price) || price.price <= 0) return null;
  const stock = current[id] ?? 0;
  if (!whole(stock) || stock < 0) return null;
  return Object.freeze({ itemId: id, name: def.name, unitGameCoins: price.price, stockNow: stock });
}

/** The admitted member and room references come from the same trusted caller;
 * no actor id in the request, no lookup of another room or member's balance.
 * Proximity is only a display constraint, not a claim of walkability, line of
 * sight or buy authorization. Multiple 515s still share existing room stock.
 */
export function readMerchantQuote(room: RoomRuntime, member: MemberSession, stall: unknown, request: unknown): MerchantRead {
  // Reject exotic input before reflection or access to any trusted world or
  // session. Node checks proxies (including revoked ones) without using traps.
  const query = queryOf(request);
  if (query === null) return denied('INVALID_REQUEST');
  const cell = cellOf(stall);
  if (cell === null) return denied('STALL_NOT_NEAR');
  if (!(room instanceof RoomRuntime) || room.status !== RoomStatus.OPEN || !member ||
    room.members.get(member.userId) !== member || !member.connected ||
    !room.authorize(member.userId, RoomAction.BUY_ITEM).allowed) return denied('NO_ACCESS');

  // Only the world actually attached to this room, not a separately supplied
  // host, fallback balance, stored browser position or cross-room shelf.
  const world: DepotHost | null = room.worldSaveHost;
  if (world === null || typeof world.playerPosition !== 'function' || typeof world.materials !== 'function' ||
    typeof world.stallStockOf !== 'function' || typeof world.purchaseQuote !== 'function') return denied('UNAVAILABLE');
  const [x, y] = cell;
  const at = world.playerPosition(member.userId);
  if (at === null || !Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z) ||
    Math.hypot(at.x - (x + 0.5), at.y - (y + 0.5)) > VIEW_REACH) {
    return denied('STALL_NOT_NEAR');
  }
  const physical = world.materials();
  if (!physical || typeof physical.blockAt !== 'function') return denied('UNAVAILABLE');
  if (physical.blockAt(x, y) !== DEPOT) return denied('STALL_NOT_NEAR');
  const current = world.stallStockOf();
  const coins = room.authoritativeItemCount(member.userId, COIN_ITEM_ID);
  if (!whole(coins) || coins < 0) return denied('UNAVAILABLE');
  const common = { basis: 'observed-not-reserved', currencyItemId: COIN_ITEM_ID, ownGameCoins: coins } as const;

  if (query.kind === 'catalog') {
    const rows: CatalogEntry[] = [];
    let truncated = false;
    for (const id of Object.keys(current).map(Number).filter(n => whole(n) && n > 0).sort((a, b) => a - b)) {
      const item = entry(id, current);
      if (item === null || item.stockNow === 0) continue;
      if (rows.length === CATALOG_LIMIT) { truncated = true; break; }
      rows.push(item);
    }
    return Object.freeze({ status: 'catalog', ...common, rows: Object.freeze(rows), truncated });
  }

  const item = entry(query.itemId, current);
  if (item === null) return denied('NOT_LISTED');
  if (query.qty > item.stockNow) return denied('INSUFFICIENT_STOCK');
  // Use the same production pricing calculation, but do not publish its
  // simulated post-buy stock. Nothing here holds the displayed price or stock.
  const estimate = world.purchaseQuote(query.itemId, query.qty);
  if (!estimate.ok || !whole(estimate.cost) || estimate.cost <= 0 ||
    estimate.cost !== query.qty * item.unitGameCoins) return denied('UNAVAILABLE');
  return Object.freeze({
    status: 'estimate', ...common, item, qty: query.qty, estimatedGameCoins: estimate.cost,
    enoughGameCoinsNow: coins >= estimate.cost,
    withinBatchLimit: Math.abs(query.qty - estimate.cost) <= MAX_ITEM_DELTA_PER_TICK,
  });
}
