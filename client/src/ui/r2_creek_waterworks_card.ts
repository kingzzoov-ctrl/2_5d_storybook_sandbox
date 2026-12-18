/** Trusted, private room mount. No transport, URL loading, identity or game action. */
type Gate = 'closed' | 'open-empty' | 'open-wet';
type Level = 'dry' | 'low' | 'supplied' | 'high';
type Pair = Readonly<{ source: Gate; tail: Gate }>;
type Reading = Readonly<{
  profile: 'r2-creek-waterworks@1'; mapVersion: 'creek-bay-graybox@2';
  visit: number; publicRevision: number; terrainRevision: number;
  repair: Pair; courier: Pair; ecology: Pair; homes: Level; nursery: Level;
}>;
type Reader = { read(): unknown; present(): boolean; close(): void };
type ArtPage = { manifest: Uint8Array; png: Uint8Array };
const labels = {
  closed: '闸板合拢', 'open-empty': '开闸 · 无水', 'open-wet': '开闸 · 有水',
  dry: '干槽', low: '水位偏低', supplied: '水位合宜', high: '水位偏高',
} as const;
const routes = [['repair', '修渠'], ['courier', '邮路'], ['ecology', '护巢']] as const;
const revision = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const gate = (s: unknown): s is Gate => s === 'closed' || s === 'open-empty' || s === 'open-wet';
const level = (s: unknown): s is Level => s === 'dry' || s === 'low' || s === 'supplied' || s === 'high';

function fields(value: unknown, names: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== names.length) return false;
  return names.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor;
  });
}

function isReading(v: unknown): v is Reading {
  if (!fields(v, ['profile', 'mapVersion', 'visit', 'publicRevision', 'terrainRevision',
    'repair', 'courier', 'ecology', 'homes', 'nursery']) ||
      v.profile !== 'r2-creek-waterworks@1' || v.mapVersion !== 'creek-bay-graybox@2' ||
      !revision(v.visit) || !v.visit || !revision(v.terrainRevision) ||
      (v.publicRevision !== 0 && v.publicRevision !== 1) || v.terrainRevision < v.publicRevision ||
      !level(v.homes) || !level(v.nursery)) return false;
  let open = 0;
  for (const [key] of routes) {
    const pair = v[key];
    if (!fields(pair, ['source', 'tail']) || !gate(pair.source) || !gate(pair.tail) ||
        (pair.source === 'closed') !== (pair.tail === 'closed')) return false;
    if (pair.source !== 'closed') open++;
  }
  return open === v.publicRevision && (open > 0 || (v.homes !== 'supplied' && v.nursery !== 'supplied'));
}

// Pin both the crop contract and the actual decode input. Never trust a filename.
const manifestHash = 'd8960066e6f463b8c90f97cb47fcb08f93585afed469c75cedfe263742765578';
const pngHash = 'c89925903591b54fa243d53e4fe78950bab055b8f95fd6008718059bbd7a3c2b';
async function digest(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
async function decode(input: ArtPage, stopped: () => boolean): Promise<ImageBitmap | null> {
  if (!(input.manifest instanceof Uint8Array) || !(input.png instanceof Uint8Array) ||
      input.manifest.byteLength !== 2250 || input.png.byteLength !== 71676) return null;
  const metadata = Uint8Array.from(input.manifest), png = Uint8Array.from(input.png);
  if (await digest(metadata) !== manifestHash || await digest(png) !== pngHash || stopped()) return null;
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
  if (stopped() || bitmap.width !== 512 || bitmap.height !== 512) {
    bitmap.close();
    return null;
  }
  return bitmap;
}

// A wet gate does not prove directional flow. Keep gate-flowing unused until
// a verified per-gate flux is available. Low/high readings also stay textual.
const frames: Partial<Record<Gate | Level, [number, number]>> = {
  closed: [0, 0], dry: [0, 256], supplied: [256, 256],
};

/** The host aborts lifetime on loss of the visit, station, or view permission.
 * The card is a point-in-time reading, never a subscription to the simulation. */
export function mountR2CreekWaterworksCard(
  host: HTMLElement, port: Reader, lifetime: AbortSignal, art?: ArtPage,
) {
  const doc = host.ownerDocument;
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = '') {
    const node = doc.createElement(tag);
    node.style.cssText = css;
    node.textContent = text;
    return node;
  }
  const root = element('section', 'box-sizing:border-box;width:min(100%,420px);max-height:85dvh;overflow:auto;' +
    'background:#121a2b;color:#ffedc4;border:2px solid #bb8950;border-radius:18px;padding:12px;' +
    'font:15px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px #09112255;pointer-events:auto');
  root.setAttribute('aria-label', '溪湾上闸水情');
  const readings = element('div', 'display:grid;gap:6px');
  readings.setAttribute('aria-live', 'polite');
  readings.setAttribute('aria-atomic', 'true');
  const actions = element('div', 'display:flex;gap:10px;margin-top:12px');
  const button = 'min-width:44px;min-height:44px;border:0;border-radius:12px;font:inherit;font-weight:bold;cursor:pointer;';
  const refresh = element('button', button + 'flex:2;background:#94e4cc;color:#102c2c', '再读一次');
  const dismiss = element('button', button + 'flex:1;background:#34435b;color:#ffedc4', '收起');
  refresh.type = dismiss.type = 'button';
  actions.append(refresh, dismiss);
  root.append(element('h2', 'font-size:19px;margin:0', '溪湾 · 上闸水情'),
    element('p', 'color:#d3deee;margin:4px 0 10px', '这里记着上次读数。水位会变，可随时再读。'), readings, actions);
  let bitmap: ImageBitmap | null = null;
  let closed = false;
  let prior: Reading | null = null;
  const view = doc.defaultView;
  let frame: number | undefined;
  function stopped() {
    if (closed || lifetime.aborted || !host.isConnected || doc.hidden || !view) return true;
    try { return port.present() !== true; } catch { return true; }
  }
  // This only checks local presence before paint. It never requests a new
  // gauge reading, advances the room or accesses the visit journal.
  function beforePaint() {
    if (!view || stopped() || root.parentNode !== host) return close();
    try { frame = view.requestAnimationFrame(beforePaint); } catch { close(); }
  }
  function clearReadings() {
    readings.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 0; });
    readings.replaceChildren();
  }
  function close() {
    if (closed) return;
    closed = true;
    if (frame !== undefined) view?.cancelAnimationFrame(frame);
    lifetime.removeEventListener('abort', close);
    doc.removeEventListener('visibilitychange', visibility);
    doc.defaultView?.removeEventListener('pagehide', close);
    dismiss.removeEventListener('click', close);
    refresh.removeEventListener('click', read);
    root.remove();
    clearReadings();
    bitmap?.close();
    bitmap = null;
    prior = null;
    try { port.close(); } catch { /* The local view stays retired. */ }
  }
  function visibility() { if (doc.hidden) close(); }

  function cell(title: string, value: Gate | Level) {
    const node = element('div', 'display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px;padding:4px');
    const crop = frames[value];
    if (bitmap && crop) {
      const canvas = element('canvas', 'width:48px;height:48px;image-rendering:pixelated');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bitmap, crop[0], crop[1], 256, 256, 0, 0, 96, 96);
        node.append(canvas);
      }
    }
    const color = value === 'supplied' ? '#94e4cc' : value === 'high' || value === 'low' ? '#ffb69c' : '#ffedc4';
    const label = element('div', 'text-align:center');
    label.append(element('div', 'color:#cfdbec;font-size:13px', title), element('strong', 'color:' + color, labels[value]));
    node.append(label);
    return node;
  }
  function draw(sample: Reading) {
    clearReadings();
    const base = 'display:grid;align-items:center;gap:4px;background:#213049;border-radius:12px;';
    const meters = element('div', base + 'grid-template-columns:1fr 1fr');
    meters.append(cell('民居水尺', sample.homes), cell('苗圃水尺', sample.nursery));
    const parts = [meters];
    for (const [key, title] of routes) {
      const row = element('div', base + 'grid-template-columns:3em 1fr 1fr');
      row.append(element('strong', 'text-align:center;color:#f6d18b', title),
        cell('上闸', sample[key].source), cell('下闸', sample[key].tail));
      parts.push(row);
    }
    readings.append(...parts);
  }
  function read() {
    try {
      if (stopped()) return close();
      const value = port.read();
      if (stopped() || !isReading(value) || (prior && (value.visit !== prior.visit ||
          value.publicRevision < prior.publicRevision || value.terrainRevision < prior.terrainRevision ||
          routes.some(([k]) => prior?.[k].source !== 'closed' && value[k].source === 'closed')))) return close();
      prior = value;
      try { draw(value); }
      catch {
        bitmap?.close();
        bitmap = null;
        draw(value);
      }
    } catch { close(); }
  }
  read();
  if (closed) return null;
  lifetime.addEventListener('abort', close, { once: true });
  doc.addEventListener('visibilitychange', visibility);
  doc.defaultView?.addEventListener('pagehide', close, { once: true });
  dismiss.addEventListener('click', close);
  refresh.addEventListener('click', read);
  host.append(root);
  beforePaint();
  if (closed) return null;
  if (art) {
    void decode(art, stopped).catch(() => null).then(page => {
      if (stopped()) { page?.close(); close(); return; }
      bitmap = page;
      read(); // Recheck the current seat and meters before the first pixel.
    });
  }
  return Object.freeze({ close, refresh: read });
}
