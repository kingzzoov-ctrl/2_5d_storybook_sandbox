/**
 * Ordinary #515 shelf view. The app supplies the currently acknowledged actor
 * and the actual loaded nearby counter; this view never authorizes a purchase.
 */
import {
  isMerchantRequestRef, type MerchantCatalogInput, type MerchantShelfBuyInput,
} from '../net/action_entry.ts';
import { COIN_ITEM_ID } from '../../../shared/constants/items.ts';

export interface MerchantShelfOwner {
  readonly session: object;
  readonly epoch: number;
  readonly roomId: string;
  readonly playerId: string;
}

export interface MerchantShelfCounter {
  readonly x: number;
  readonly y: number;
}

export interface MerchantShelfView {
  readonly owner: MerchantShelfOwner;
  /** No current server-backed counter candidate when null. */
  readonly counter: MerchantShelfCounter | null;
}

export interface MerchantShelfPorts {
  current(): MerchantShelfView | null;
  catalog(input: MerchantCatalogInput): boolean;
  buy(input: MerchantShelfBuyInput): boolean;
  notice?(text: string): void;
}

export interface MerchantShelfPanel {
  mount(root: HTMLElement): void;
  /** Use the view captured when painting the actual "查看货架" control. */
  open(shown: MerchantShelfView): boolean;
  update(): void;
  /** True only for requestRef-tagged storefront replies, including stale ones. */
  onActionResult(frame: unknown): boolean;
  subscribeOpened(listener: () => void): void;
  isOpen(): boolean;
  close(): void;
  hitAt(x: number, y: number): boolean;
  dispose(): void;
}

type Scope = { owner: MerchantShelfOwner; counter: MerchantShelfCounter };
type CatalogRow = { itemId: number; name: string; unitGameCoins: number; stockNow: number };
type Catalog = { coins: number; rows: CatalogRow[]; truncated: boolean };
type Reading = { scope: Scope; ref: string };
type Order = Reading & { row: CatalogRow; uncertain: boolean };

const CATALOG_LIMIT = 24;
const WAIT_MS = 10_000;
const REJECTIONS = new Set(['INVALID', 'PERMISSION', 'THROTTLED', 'NOT_IMPLEMENTED', 'ROOM_CLOSED']);
const UNCONFIRMED = '这单结果未确认。请先核对背包和金币；不会自动重发。';
const READ_UNKNOWN = '未确认当前货架。可以手动刷新，不会购买。';
const VIEW_NOTE = '仅显示查价时的金币和库存，不预留；成交以柜台实际回执为准。';

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
const whole = (v: unknown, min: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min;

function sameOwner(a: MerchantShelfOwner, b: MerchantShelfOwner | undefined): boolean {
  return b !== undefined && a.session === b.session && a.epoch === b.epoch &&
    a.roomId === b.roomId && a.playerId === b.playerId;
}

function sameIdentity(a: MerchantShelfOwner, b: MerchantShelfOwner): boolean {
  return a.roomId === b.roomId && a.playerId === b.playerId;
}

function atScope(a: Scope, b: MerchantShelfView | null): boolean {
  return b !== null && b.counter !== null && sameOwner(a.owner, b.owner) &&
    a.counter.x === b.counter.x && a.counter.y === b.counter.y;
}

function effectAt(e: Record<string, unknown>, s: Scope): boolean {
  return e.roomId === s.owner.roomId && e.stallX === s.counter.x && e.stallY === s.counter.y;
}

function catalogOf(e: Record<string, unknown> | null, scope: Scope): Catalog | null {
  if (e === null || e.kind !== 'merchant-catalog' || !effectAt(e, scope) ||
      e.basis !== 'observed-not-reserved' || e.currencyItemId !== COIN_ITEM_ID ||
      !whole(e.ownGameCoins, 0) || typeof e.truncated !== 'boolean' ||
      !Array.isArray(e.rows) || e.rows.length > CATALOG_LIMIT) return null;
  const rows: CatalogRow[] = [];
  const seen = new Set<number>();
  for (const value of e.rows as unknown[]) {
    const r = record(value);
    if (r === null || !whole(r.itemId, 1) || seen.has(r.itemId) ||
        typeof r.name !== 'string' || r.name.trim() === '' || r.name.length > 128 ||
        !whole(r.unitGameCoins, 1) || !whole(r.stockNow, 1)) return null;
    seen.add(r.itemId);
    rows.push({ itemId: r.itemId, name: r.name, unitGameCoins: r.unitGameCoins, stockNow: r.stockNow });
  }
  return { coins: e.ownGameCoins, rows, truncated: e.truncated };
}

function confirmedPurchase(e: Record<string, unknown> | null, order: Order): string | null {
  if (e === null || e.kind !== 'merchant-purchase' || !effectAt(e, order.scope) ||
      e.orderId !== order.ref || e.itemId !== order.row.itemId || e.qty !== 1 ||
      e.charged !== true || e.roomKey !== 'CLOUD_DEPOT' || e.cost !== order.row.unitGameCoins || !whole(e.stock, 0)) return null;
  const bought = '买到了 ' + order.row.name + ' ×1，实扣 ' + e.cost + ' 枚金币。';
  return e.stock === 0 ? bought + '这单买走了这款商品的最后一件现货。' : bought;
}

function freshRef(): string | null {
  try {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
  } catch { return null; } // no timestamp or shared fallback order id
}

const reasonOf = (v: unknown): string => typeof v === 'string' ? v.trim().slice(0, 180) : '';

function button(text: string, act: () => void): HTMLButtonElement {
  const e = document.createElement('button');
  e.type = 'button';
  e.textContent = text;
  e.style.cssText = 'min-width:48px;min-height:48px;font:inherit;touch-action:pan-y;'
    + 'color:#3e2723;background:#f6d9a8;border:0;border-radius:8px;padding:6px 10px;';
  const keepActivationLocal = (ev: KeyboardEvent): void => {
    if (ev.key === ' ' || ev.key === 'Enter' || ev.code === 'Space') ev.stopPropagation();
  };
  e.addEventListener('keydown', keepActivationLocal);
  e.addEventListener('keyup', keepActivationLocal);
  e.addEventListener('click', (ev) => { ev.stopPropagation(); act(); });
  return e;
}

export function createMerchantShelf(ports: MerchantShelfPorts): MerchantShelfPanel {
  let scope: Scope | null = null;
  let reading: Reading | null = null;
  let order: Order | null = null;
  let interrupted: MerchantShelfOwner | null = null;
  let catalog: Catalog | null = null;
  let selected: number | null = null;
  let readText = '';
  let orderText = '';
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let orderTimer: ReturnType<typeof setTimeout> | undefined;
  const opened = new Set<() => void>();
  let els: {
    layer: HTMLElement; card: HTMLElement; status: HTMLElement; balance: HTMLElement;
    rows: HTMLElement; buy: HTMLElement; refresh: HTMLButtonElement;
  } | null = null;

  function stopRead(): void {
    if (readTimer !== undefined) clearTimeout(readTimer);
    readTimer = undefined;
    reading = null;
  }

  function stopOrderTimer(): void {
    if (orderTimer !== undefined) clearTimeout(orderTimer);
    orderTimer = undefined;
  }

  function close(): void {
    scope = null;
    stopRead();
    catalog = null;
    selected = null;
    readText = '';
    orderText = '';
    render();
  }

  function synchronize(): MerchantShelfView | null {
    const view = ports.current();
    if (order !== null && !sameOwner(order.scope.owner, view?.owner)) {
      interrupted = order.scope.owner;
      order = null;
      stopOrderTimer();
      if (view === null || sameIdentity(interrupted, view.owner)) ports.notice?.(UNCONFIRMED);
    }
    if (scope !== null && !atScope(scope, view)) {
      const wasWaiting = order !== null && atScope(order.scope, scope);
      close();
      if (wasWaiting) ports.notice?.('暂时无法确认你还在原柜台。' + UNCONFIRMED);
    }
    return view;
  }

  function selection(): CatalogRow | null {
    return catalog?.rows.find((row) => row.itemId === selected) ?? null;
  }

  function render(): void {
    if (els === null) return;
    els.card.hidden = scope === null;
    if (scope === null) return;
    const relevantOrder = order !== null && sameOwner(order.scope.owner, scope.owner) ? order : null;
    const pending = relevantOrder === null ? '' : relevantOrder.uncertain ? UNCONFIRMED : '等待这单的柜台回执…';
    els.status.textContent = [pending || orderText, readText].filter(Boolean).join(' ');
    els.balance.textContent = catalog === null ? '' : '查价时有 ' + catalog.coins + ' 枚金币';
    const drawnAt = scope;
    const displayed = catalog;
    els.rows.replaceChildren(...(displayed?.rows ?? []).map((row) => {
      const control = button(row.name + ' · ' + row.unitGameCoins + ' 金币 · 库存 ' + row.stockNow, () => {
        synchronize();
        if (displayed !== catalog || drawnAt !== scope || order !== null) return;
        selected = row.itemId;
        render();
      });
      control.setAttribute('aria-pressed', String(selected === row.itemId));
      control.style.cssText += 'display:block;width:100%;margin:0 0 4px;text-align:left;overflow-wrap:anywhere;';
      if (selected === row.itemId) control.style.outline = '2px solid #a4d7a2';
      control.disabled = order !== null;
      return control;
    }));
    const row = selection();
    const label = row === null ? '先选择商品' :
      displayed !== null && displayed.coins < row.unitGameCoins ? '查价时金币不够' : '买 1 件 · ' + row.unitGameCoins + ' 金币';
    // This particular button can never charge for a newly painted row or counter.
    const commit = button(label, () => {
      if (row !== null && displayed !== null) buySelected(drawnAt, displayed, row);
    });
    commit.disabled = row === null || order !== null || displayed === null || displayed.coins < row.unitGameCoins;
    els.refresh.disabled = reading !== null;
    els.buy.replaceChildren(commit);
  }

  function readCatalog(): void {
    synchronize();
    if (scope === null || reading !== null) return;
    catalog = null;
    selected = null;
    const ref = freshRef();
    if (ref === null) {
      readText = READ_UNKNOWN;
      render();
      return;
    }
    const next: Reading = { scope, ref };
    reading = next;
    readText = '正在查看柜台…';
    render();
    let sent = false;
    try { sent = ports.catalog({ ...next.scope.counter, requestRef: ref }); } catch { /* read is safe to request manually again */ }
    if (reading !== next) return;
    if (!sent) {
      stopRead();
      readText = READ_UNKNOWN;
      render();
      return;
    }
    readTimer = setTimeout(() => {
      if (reading !== next) return;
      stopRead();
      readText = READ_UNKNOWN;
      render();
    }, WAIT_MS);
  }

  function buySelected(armedAt: Scope, armedCatalog: Catalog, row: CatalogRow): void {
    synchronize();
    if (scope !== armedAt || order !== null || catalog !== armedCatalog ||
        selection() !== row || armedCatalog.coins < row.unitGameCoins) return;
    const ref = freshRef();
    if (ref === null) {
      orderText = '无法生成购单编号，未送出购买。';
      render();
      return;
    }
    const next: Order = { scope, ref, row, uncertain: false };
    order = next; // before invoking the port; no second click can send this order
    orderText = '';
    render();
    try {
      if (!ports.buy({
        ...next.scope.counter, requestRef: ref, orderId: ref,
        itemId: row.itemId, expectedUnitCoins: row.unitGameCoins,
      }) && order === next) {
        order = null;
        orderText = '购买没有送出。';
        render();
        return;
      }
    } catch {
      if (order === next) { next.uncertain = true; render(); }
      return;
    }
    if (order !== next) return;
    orderTimer = setTimeout(() => {
      if (order !== next) return;
      orderTimer = undefined;
      next.uncertain = true;
      render();
      if (scope === null) ports.notice?.(UNCONFIRMED);
    }, WAIT_MS);
  }

  function mount(root: HTMLElement): void {
    if (els !== null) return;
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:22;color:#fff8ec;';
    const card = document.createElement('section');
    card.setAttribute('aria-label', '自助货架');
    card.style.cssText = 'position:absolute;left:calc(8px + env(safe-area-inset-left,0px));'
      + 'top:calc(56px + env(safe-area-inset-top,0px));width:min(340px,calc(100vw - 160px));'
      + 'max-height:calc(100vh - 140px);overflow:auto;pointer-events:auto;touch-action:pan-y;'
      + 'box-sizing:border-box;border:2px solid #f6d9a8;border-radius:14px;padding:8px;'
      + 'background:rgba(62,39,35,.96);font:15px system-ui,sans-serif;';
    card.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
    const title = document.createElement('strong');
    title.textContent = '自助货架';
    const note = document.createElement('p');
    note.textContent = VIEW_NOTE;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const balance = document.createElement('p');
    const rows = document.createElement('div');
    const tools = document.createElement('div');
    tools.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;';
    const buy = document.createElement('div');
    const refresh = button('刷新', readCatalog);
    tools.append(buy, refresh, button('关闭', close));
    card.append(title, note, status, balance, rows, tools);
    layer.append(card);
    root.append(layer);
    els = { layer, card, status, balance, rows, buy, refresh };
    render();
  }

  function onActionResult(raw: unknown): boolean {
    const frame = record(raw);
    if (frame === null || frame.t !== 'actionResult' || frame.action !== 'BUY_ITEM' ||
        !isMerchantRequestRef(frame.requestRef)) return false;
    const live = synchronize();
    const e = record(frame.effect);
    if (reading !== null && frame.requestRef === reading.ref && atScope(reading.scope, live)) {
      catalog = frame.ok === true && frame.kind === 'OK' ? catalogOf(e, reading.scope) : null;
      stopRead();
      const why = frame.ok === false ? reasonOf(frame.reason) : '';
      readText = catalog === null ? (why || READ_UNKNOWN) : catalog.rows.length === 0 ? '柜台现在没货。' :
        catalog.truncated ? '这里只显示部分现货。' : '';
      render();
    } else if (order !== null && frame.requestRef === order.ref && sameOwner(order.scope.owner, live?.owner)) {
      const completed = frame.ok === true && frame.kind === 'OK' ? confirmedPurchase(e, order) : null;
      const why = frame.ok === false && typeof frame.kind === 'string' && REJECTIONS.has(frame.kind)
        ? reasonOf(frame.reason) : '';
      stopOrderTimer();
      if (completed === null && why === '') {
        order.uncertain = true; // remains the only outstanding order; no inferred refund
        render();
        if (scope === null) ports.notice?.(UNCONFIRMED);
      } else {
        const sameCounter = scope !== null && atScope(order.scope, scope);
        order = null;
        if (sameCounter) {
          stopRead(); // a pre-settlement catalogue can no longer overwrite the new one
          catalog = null;
          selected = null;
          readText = completed === null ? '请先核对背包，刷新货架后可重新选择。' : '';
          orderText = completed ?? why;
          if (completed !== null) readCatalog(); // read only, never re-send a purchase
          else render();
        } else {
          render();
          ports.notice?.(completed ?? why);
        }
      }
    }
    // The native transport marks only storefront requests. Never pass stale catalog to generic "购买 ✓".
    return true;
  }

  return {
    mount,
    open(shown) {
      const live = synchronize();
      if (els === null || shown.counter === null) return false;
      const openedAt: Scope = { owner: { ...shown.owner }, counter: { ...shown.counter } };
      if (!atScope(openedAt, live)) return false;
      if (scope !== null) return true;
      scope = openedAt;
      orderText = interrupted !== null && sameIdentity(interrupted, scope.owner) ? UNCONFIRMED : '';
      if (orderText !== '') interrupted = null;
      render();
      for (const listener of opened) listener();
      readCatalog();
      return true;
    },
    update() { synchronize(); },
    onActionResult,
    subscribeOpened(listener) { opened.add(listener); },
    isOpen() { return scope !== null; },
    close,
    hitAt(x, y) {
      if (els === null || scope === null) return false;
      const r = els.card.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    },
    dispose() {
      close();
      stopOrderTimer();
      order = null;
      interrupted = null;
      els?.layer.remove();
      els = null;
      opened.clear();
    },
  };
}
