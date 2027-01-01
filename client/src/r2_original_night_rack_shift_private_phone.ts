/** Selected owner's original Night Kiln empty-crate and shift archives.
 * This leaf renders one authenticated native view; it authenticates no actor,
 * authorizes no movement or work, and is not part of the ordinary client.
 */
import {
  NIGHT_OWN_HEIGHT, NIGHT_OWN_PHONE_INPUT, NIGHT_OWN_ROUTE_PREFIX, NIGHT_OWN_WIDTH,
  equalOriginalNightOwnCommand, equalOriginalNightOwnProgress,
  originalNightOwnArchiveAfterRead, originalNightOwnFiledStory, originalNightOwnNotice,
  originalNightOwnProgressExtends, originalNightOwnProgressHasCommandFact,
  originalNightOwnProgressIsSingleCommit, originalNightPhoneRef,
  readOriginalNightOwnCommand, readOriginalNightPhoneOutput,
  type NightOwnAnswer, type NightOwnCommand, type NightOwnCrateState, type NightOwnDirection,
  type NightOwnOffer, type NightOwnOperation, type NightOwnPhoneInput, type NightOwnPhoneView,
  type NightOwnProgress,
} from '../../shared/types/r2_original_night_rack_shift_private_play.ts';

const actionNames: Readonly<Record<NightOwnOperation, string>> = {
  'accept-rack': '接受原归架作业',
  'inspect-dark-socket': '亲看暗槽与空灯座',
  'inspect-well-signs': '亲看回井两处原标',
  'take-crate': '亲取原空箱',
  'mark-crate': '查原右缺口',
  'deliver-crate': '把同一空箱归原架',
  'confirm-return': '亲确认已回井',
  'read-manual': '亲读旧手册',
  'read-handoff': '亲读独立接收联',
  'file-story': '记下本人交班结论',
};
const answers = [
  ['confirm-return-first', '先确认上一班回井，再交下一班'],
  ['ring-together', '一起听铃，再交下一班'],
] as const satisfies readonly (readonly [NightOwnAnswer, string])[];

// Fixed original orientation marks are not proximity checks or proof of a visit.
const marks = [
  [14, 11, '起'], [24, 27, '台'], [41, 30, '槽'], [43, 32, '缺'],
  [39, 12, '井'], [67, 22, '手'], [71, 24, '联'],
] as const;
const stockCell = [24, 29] as const;
const rackCell = [36, 12] as const;
type Binding = Readonly<{ scope: string; actor: string; epoch: string }>;
type SavedAttempt = Readonly<{ scope: string; actor: string; command: NightOwnCommand; attemptEpoch: string }>;
type Ask = Readonly<
  { kind: 'view' } | { kind: 'move'; direction: NightOwnDirection } |
  { kind: 'act'; command: NightOwnCommand; offer: string } |
  { kind: 'check'; command: NightOwnCommand; attemptEpoch: string | null }
>;
type Flight = Readonly<Ask & { seq: number; before: NightOwnPhoneView }>;
type BoundView = Readonly<{ binding: Binding; view: NightOwnPhoneView }>;
type Motion = Readonly<{ direction: NightOwnDirection; pointer: number; button: HTMLButtonElement }>;

function savedText(a: SavedAttempt): string {
  return JSON.stringify({ scope: a.scope, actor: a.actor, command: a.command, attemptEpoch: a.attemptEpoch });
}

function readSavedAttempt(value: unknown, b: Binding): SavedAttempt | null {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const a = value as Record<string, unknown>;
  if (Object.keys(a).length !== 4 || !Object.hasOwn(a, 'scope') || a.scope !== b.scope ||
      !Object.hasOwn(a, 'actor') || a.actor !== b.actor || !Object.hasOwn(a, 'command') ||
      !Object.hasOwn(a, 'attemptEpoch') || !originalNightPhoneRef(a.attemptEpoch)) return null;
  const command = readOriginalNightOwnCommand(a.command);
  return command ? Object.freeze({ scope: b.scope, actor: b.actor, command, attemptEpoch: a.attemptEpoch }) : null;
}

function hasRead(v: NightOwnProgress, op: NightOwnOperation): boolean {
  return v.receipts.some(row => row.op === op);
}

function stageText(v: NightOwnProgress): string {
  switch (v.stage) {
    case 'notice': return '到原借还台亲读值班簿，选择隔墙架作业。';
    case 'trace': return '分别亲看暗槽与回井原标，先后不限。';
    case 'pick-up': return '两处原标已有本人记录。回原借还台亲取空箱。';
    case 'safe-shift': return v.crateState === 'checked'
      ? '右缺口已核，沿干路去回井旁把同一原空箱归架。'
      : '带同一原空箱到分岔处查右缺口。';
    case 'return-to-well': return '空箱已归架。请在回井两原标处另行确认返回。';
    case 'compare-records': return hasRead(v, 'read-manual')
      ? '旧手册已亲读。到独立接收联前核对。'
      : '本人回井已记。到档案走廊先亲读旧手册。';
    case 'file-own-copy': return '两份原册已有本人记录。请在接收联前选择并另行提交自己的结论。';
    case 'filed': return '本人原交班签记已核实。';
    case 'unknown': return '当前原单待核。';
  }
}

function crateText(crate: NightOwnCrateState | null): string {
  switch (crate) {
    case 'stock': return '原空箱在取箱位，原架格为空。';
    case 'held': return '取箱位已空。同一原空箱由本人持有，尚未核右缺口；原架格为空。';
    case 'checked': return '取箱位已空。右缺口已核，同一原空箱仍由本人持有；原架格为空。';
    case 'rack': return '取箱位仍空；同一原空箱已归原隔墙架。';
    case null: return '取箱位和归架格待核。';
  }
}

function mount(root: HTMLElement) {
  const selected = location.pathname, wsPath = root.dataset.socket;
  const slug = selected.slice(NIGHT_OWN_ROUTE_PREFIX.length);
  if (location.protocol !== 'https:' || location.search !== '' || location.hash !== '' ||
      !selected.startsWith(NIGHT_OWN_ROUTE_PREFIX) ||
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(slug)?.[0] !== slug ||
      wsPath !== selected + '/socket') {
    root.textContent = '未明确选中本人夜窑私档，未连接。';
    return;
  }
  const wsUrl = 'wss://' + location.host + wsPath;
  const cacheKey = (scope: string) => 'r2-original-own-night-rack-shift-pending@1:' + selected + ':' + scope;
  let socket: WebSocket | null = null, binding: Binding | null = null, full: BoundView | null = null;
  let verified: NightOwnProgress | null = null, flight: Flight | null = null, seq = 0, closing: string | null = null;
  let saved: SavedAttempt | null = null, storageBlocked = false, deadline: number | null = null;
  let motion: Motion | null = null, motionTimer: number | null = null, nextMotionAt = 0;
  // Additional client pacing; only the selected server can advance a native frame.
  const motionPeriod = 120, pairedMotionQuiet = 45;
  let banner = '正在核对本人夜窑原档。';

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, content?: string) {
    const e = document.createElement(tag);
    if (content !== undefined) e.textContent = content;
    return e;
  }
  function button(label: string, run: () => void) {
    const e = node('button', label);
    e.type = 'button';
    e.addEventListener('click', event => { if (event.isTrusted && !document.hidden) run(); });
    return e;
  }
  function section(label: string) {
    const e = node('section');
    e.setAttribute('aria-label', label);
    return e;
  }
  const title = node('h1', '夜窑 · 本人原交班');
  const intro = node('p', '只走本人原空箱归架和双册交班。空箱不进背包；标记不是实时灯火，也不开放交通或正式主线。');
  const status = node('p');
  status.setAttribute('role', 'status');
  const map = node('canvas'), mapNote = node('p'), legend = node('p');
  const scale = 8;
  map.width = NIGHT_OWN_WIDTH * scale;
  map.height = NIGHT_OWN_HEIGHT * scale;
  map.setAttribute('role', 'img');
  map.setAttribute('aria-label', '原地形示意和本人最近核实的脚点；标记不代表已经到访或可操作。');
  legend.textContent = '起：入口；台：借还台；槽／缺：暗槽与右缺口；井：回井原标；手／联：旧手册与接收联。方块仅标记已核原空箱。';
  const controls = section('沿原干路移动');
  controls.className = 'night-directions';
  const progress = section('本人原交班进度'), crate = section('同一原空箱');
  const bulletin = section('原借还台告示'), archive = section('本人亲读的两份原册');
  const actions = section('原现场操作'), checks = section('待核原号');
  const refresh = button('重读当前现场', () => {
    const f = latest();
    if (!f || flight || saved || f.view.held) return;
    stopMotion();
    send({ kind: 'view' });
  });
  const reconnect = button('重新连接本人私档', connect);
  const style = node('style');
  style.textContent =
    '#own-night-rack-shift-root{box-sizing:border-box;max-width:45rem;margin:auto;padding:1rem;color:#232730;font:16px/1.48 system-ui,sans-serif}' +
    '#own-night-rack-shift-root h1,#own-night-rack-shift-root h2,#own-night-rack-shift-root p{margin:.42rem 0}' +
    '#own-night-rack-shift-root h2{font-size:1.06rem}#own-night-rack-shift-root section{margin:.65rem 0}' +
    '#own-night-rack-shift-root [role="status"]{min-height:1.5em}#own-night-rack-shift-root section:empty{display:none}' +
    '#own-night-rack-shift-root canvas{width:100%;height:auto;image-rendering:pixelated}' +
    '#own-night-rack-shift-root button{min-height:44px;margin:.15rem;padding:.4rem .66rem;font:inherit;touch-action:manipulation}' +
    '#own-night-rack-shift-root .night-directions{display:flex;gap:.2rem;flex-wrap:wrap}' +
    '#own-night-rack-shift-root [data-direction]{min-width:50px;touch-action:none;user-select:none}' +
    '#own-night-rack-shift-root [aria-disabled="true"]{opacity:.57}' +
    '#own-night-rack-shift-root fieldset{margin:.5rem 0;padding:.4rem;min-width:0}' +
    '#own-night-rack-shift-root label{display:flex;align-items:center;gap:.5rem;min-height:44px;width:fit-content}';
  document.head.append(style);
  const screen = map.getContext('2d'), floor = node('canvas');
  floor.width = NIGHT_OWN_WIDTH;
  floor.height = NIGHT_OWN_HEIGHT;
  const floorContext = floor.getContext('2d');
  let lastTerrain: string | null = null;
  let lastPaint: Readonly<{ terrain: string; x: number; y: number; crate: NightOwnCrateState | null }> | null = null;

  function draw(v: NightOwnPhoneView | null, physical: NightOwnCrateState | null) {
    map.hidden = !v || !screen || !floorContext;
    if (!screen || !floorContext) return;
    const marker = physical === 'stock' || physical === 'rack' ? physical : null;
    if (!v) {
      if (lastPaint) screen.clearRect(0, 0, map.width, map.height);
      lastTerrain = null;
      lastPaint = null;
      return;
    }
    if (lastPaint && lastPaint.terrain === v.terrain && lastPaint.x === v.x &&
        lastPaint.y === v.y && lastPaint.crate === marker) return;
    lastPaint = Object.freeze({ terrain: v.terrain, x: v.x, y: v.y, crate: marker });
    screen.clearRect(0, 0, map.width, map.height);
    if (lastTerrain !== v.terrain) {
      for (let y = 0; y < NIGHT_OWN_HEIGHT; y++) for (let x = 0; x < NIGHT_OWN_WIDTH; x++) {
        floorContext.fillStyle = v.terrain[y * NIGHT_OWN_WIDTH + x] === 'D' ? '#e7dcc4' : '#424651';
        floorContext.fillRect(x, y, 1, 1);
      }
      lastTerrain = v.terrain;
    }
    screen.imageSmoothingEnabled = false;
    screen.drawImage(floor, 0, 0, map.width, map.height);
    const box = marker === 'stock' ? stockCell : marker === 'rack' ? rackCell : null;
    if (box) {
      screen.fillStyle = '#302319';
      screen.strokeStyle = '#fcde96';
      screen.lineWidth = 2;
      screen.fillRect(box[0] * scale - 2, box[1] * scale - 2, scale + 4, scale + 4);
      screen.strokeRect(box[0] * scale - 2, box[1] * scale - 2, scale + 4, scale + 4);
    }
    screen.font = 'bold 21px system-ui,sans-serif';
    screen.textAlign = 'center';
    screen.textBaseline = 'middle';
    screen.strokeStyle = '#f7ead0';
    screen.fillStyle = '#232730';
    screen.lineWidth = 5;
    for (const [x, y, label] of marks) {
      screen.strokeText(label, (x + .5) * scale, (y - 1) * scale);
      screen.fillText(label, (x + .5) * scale, (y - 1) * scale);
    }
    screen.fillStyle = '#ae381f';
    screen.strokeStyle = '#fff8e9';
    screen.lineWidth = 3;
    screen.beginPath();
    screen.arc(v.x * scale, v.y * scale, 7, 0, 2 * Math.PI);
    screen.fill();
    screen.stroke();
  }

  function loadSaved(b: Binding) {
    const memory = saved && saved.scope === b.scope && saved.actor === b.actor ? saved : null;
    saved = memory;
    storageBlocked = false;
    try {
      const raw = sessionStorage.getItem(cacheKey(b.scope));
      if (raw === null) {
        storageBlocked = memory !== null;
        return;
      }
      if (raw.length > 1024) {
        storageBlocked = true;
        return;
      }
      const cached = readSavedAttempt(JSON.parse(raw), b);
      if (!cached || savedText(cached) !== raw || (memory && savedText(memory) !== raw)) {
        storageBlocked = true;
        return;
      }
      saved = cached;
    } catch { storageBlocked = true; }
  }

  function remember(value: SavedAttempt): boolean {
    if (storageBlocked || saved || !binding || binding.scope !== value.scope || binding.actor !== value.actor) return false;
    try {
      const key = cacheKey(value.scope), raw = savedText(value);
      if (sessionStorage.getItem(key) !== null) {
        storageBlocked = true;
        return false;
      }
      sessionStorage.setItem(key, raw);
      if (sessionStorage.getItem(key) !== raw) {
        storageBlocked = true;
        return false;
      }
      saved = value;
      return true;
    } catch {
      storageBlocked = true;
      return false;
    }
  }

  function forget(command: NightOwnCommand, attemptEpoch: string | null): boolean {
    const old = saved;
    if (!old || !binding || old.scope !== binding.scope || old.actor !== binding.actor ||
        old.attemptEpoch !== attemptEpoch || !equalOriginalNightOwnCommand(old.command, command)) return true;
    try {
      const key = cacheKey(old.scope), raw = sessionStorage.getItem(key);
      if (raw !== null) {
        if (raw !== savedText(old)) return false;
        sessionStorage.removeItem(key);
        if (sessionStorage.getItem(key) !== null) return false;
      }
      saved = null;
      storageBlocked = false;
      return true;
    } catch { return false; }
  }

  function latest(): BoundView | null {
    return binding && full?.binding === binding && !closing && !document.hidden ? full : null;
  }
  function actionable(f: BoundView): boolean {
    return latest() === f && !flight && !saved && !storageBlocked && !f.view.held && f.view.stage !== 'unknown';
  }
  function stopMotion() {
    const old = motion;
    motion = null;
    if (motionTimer !== null) window.clearTimeout(motionTimer);
    motionTimer = null;
    if (old) {
      try {
        if (old.button.hasPointerCapture(old.pointer)) old.button.releasePointerCapture(old.pointer);
      } catch { /* The pointer may no longer be active. */ }
    }
  }
  function continueMotion() {
    if (!motion || flight || motionTimer !== null) return;
    const f = latest();
    if (!f?.view.move || !actionable(f)) {
      stopMotion();
      return;
    }
    const delay = nextMotionAt - performance.now();
    if (delay > 0) {
      motionTimer = window.setTimeout(() => { motionTimer = null; continueMotion(); }, Math.ceil(delay));
      return;
    }
    if (send({ kind: 'move', direction: motion.direction }) !== 'sent') stopMotion();
  }
  const directions = [
    ['north', '↑', '向北'], ['west', '←', '向西'], ['south', '↓', '向南'], ['east', '→', '向东'],
  ] as const;
  const stepButtons = directions.map(([direction, caption, name]) => {
    const e = node('button', caption);
    e.type = 'button';
    e.dataset.direction = direction;
    e.setAttribute('aria-label', name);
    e.addEventListener('pointerdown', event => {
      const f = latest();
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || !f?.view.move || !actionable(f) || motion) return;
      event.preventDefault();
      try { e.setPointerCapture(event.pointerId); } catch { return; }
      motion = Object.freeze({ direction, pointer: event.pointerId, button: e });
      continueMotion();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      e.addEventListener(name, event => { if (event.pointerId === motion?.pointer) stopMotion(); });
    }
    e.addEventListener('click', event => {
      const f = latest();
      if (event.isTrusted && event.detail === 0 && !motion && f?.view.move && actionable(f)) {
        send({ kind: 'move', direction });
      }
    });
    controls.append(e);
    return e;
  });

  function answerPanel(f: BoundView, offer: NightOwnOffer) {
    const row = node('fieldset');
    row.append(node('legend', '本人交班结论：先选择，再确认记下'));
    let answer: NightOwnAnswer | null = null;
    const submit = button(actionNames[offer.op], () => { if (answer !== null) act(f, offer, answer); });
    submit.disabled = true;
    for (const [value, caption] of answers) {
      const radio = node('input');
      radio.type = 'radio';
      radio.name = 'night-own-rack-shift-answer';
      radio.value = value;
      const label = node('label');
      label.append(radio, node('span', caption));
      row.append(label);
      // Choice alone never submits. Neither option starts selected.
      radio.addEventListener('change', event => {
        if (!event.isTrusted || !radio.checked || !actionable(f) || !f.view.offers.includes(offer)) {
          radio.checked = answer === value;
          return;
        }
        answer = value;
        submit.disabled = false;
      });
    }
    row.append(submit);
    return row;
  }

  root.replaceChildren(title, intro, status, map, mapNote, legend, controls, progress, crate, bulletin, archive,
    actions, checks, refresh, reconnect);

  let shownBusiness: NightOwnPhoneView | null | undefined;
  function renderBusiness(business: NightOwnPhoneView | null) {
    const previous = shownBusiness;
    if (previous === business || (previous && business && previous.notice === business.notice &&
        equalOriginalNightOwnProgress(previous, business))) return;
    shownBusiness = business;
    progress.replaceChildren(node('h2', '本人作业'), node('p', business ? stageText(business) : '当前原单待核。'));
    crate.replaceChildren(node('h2', '原空箱'), node('p', crateText(business?.crateState ?? null)));
    const post = business ? originalNightOwnNotice(business) : null;
    if (post) bulletin.replaceChildren(
      node('h2', post.title), node('p', post.by + '：' + post.line), node('p', post.rackLabel + '。' + post.rackLine),
    );
    else bulletin.replaceChildren();
    if (business) {
      if (hasRead(business, 'inspect-dark-socket')) progress.append(node('p', '本人已亲看原标：「无灯·横槽」。'));
      if (hasRead(business, 'inspect-well-signs')) progress.append(node('p', '本人已亲看原标：「回井灯·双风片」。'));
      if (hasRead(business, 'confirm-return')) progress.append(node('p', '本人回井已另外确认。'));
      const manual = originalNightOwnArchiveAfterRead(business, 'manual');
      const handoff = originalNightOwnArchiveAfterRead(business, 'handoff');
      const filed = originalNightOwnFiledStory(business);
      archive.replaceChildren(
        node('h2', '档案走廊 · 本人原读'),
        node('p', manual ? '旧手册：「' + manual.text + '」' : '旧手册尚无本人已核原读。'),
        node('p', handoff ? '接收联：「' + handoff.text + '」' : '独立接收联尚无本人已核原读。'),
        node('p', filed ? '本人签记：「' + filed.line + '」' : '尚无本人交班签记。'),
      );
    } else archive.replaceChildren();
  }

  function render() {
    const f = latest(), v = f?.view ?? null, canAct = !!f && actionable(f);
    const shown = v && v.stage !== 'unknown' ? v : null;
    // A pending business result may change the two physical slots. Do not show
    // a last-seen crate or archive field as current while that result is unknown.
    const business = shown && !saved && !shown.held && !storageBlocked &&
      flight?.kind !== 'act' && flight?.kind !== 'check' ? shown : null;
    draw(shown, business?.crateState ?? null);
    legend.hidden = shown === null;
    mapNote.textContent = shown ?
      '最近已核原帧 ' + shown.frame + '，脚点 ' + shown.x.toFixed(2) + ' / ' + shown.y.toFixed(2) + '。' +
        (flight ? ' 本次应答待核。' : '') : '当前原地形与本人脚点待核。';
    renderBusiness(business);
    const spoken = banner + (storageBlocked ? ' 浏览器原号未核实，不提交新作业。' : '');
    if (status.textContent !== spoken) status.textContent = spoken;
    refresh.disabled = !f || !!flight || !!saved || !!v?.held;
    reconnect.disabled = socket !== null;
    for (const e of stepButtons) e.setAttribute('aria-disabled', canAct && f?.view.move === true ? 'false' : 'true');

    const siteControls: HTMLElement[] = [], recoverControls: HTMLElement[] = [];
    if (f && !flight) {
      const h = f.view.held;
      if (h) recoverControls.push(button('仅查档内原号 · ' + actionNames[h.command.op], () => check(f, h.command, h.attemptEpoch)));
      else if (saved && saved.scope === f.binding.scope && saved.actor === f.binding.actor) {
        const a = saved;
        recoverControls.push(button('仅查保留原号 · ' + actionNames[a.command.op], () => check(f, a.command, a.attemptEpoch)));
      }
      if (canAct) for (const offer of f.view.offers) {
        if (offer.op === 'file-story') {
          if (originalNightOwnArchiveAfterRead(f.view, 'manual') && originalNightOwnArchiveAfterRead(f.view, 'handoff')) {
            siteControls.push(answerPanel(f, offer));
          }
        } else if (offer.op !== 'accept-rack' || originalNightOwnNotice(f.view)) {
          siteControls.push(button(actionNames[offer.op], () => act(f, offer)));
        }
      }
    }
    actions.replaceChildren(...siteControls);
    checks.replaceChildren(...recoverControls);
  }

  function clearDeadline() {
    if (deadline !== null) window.clearTimeout(deadline);
    deadline = null;
  }

  function takeFull(b: Binding, v: NightOwnPhoneView): boolean {
    if (v.stage !== 'unknown') {
      if (verified && !originalNightOwnProgressExtends(verified, v)) return false;
      verified = v;
    }
    full = Object.freeze({ binding: b, view: v });
    return true;
  }

  function hasPending(): boolean {
    return saved !== null || full?.view.held != null;
  }

  function retire(s: WebSocket, message: string) {
    if (socket !== s || closing !== null) return;
    stopMotion();
    clearDeadline();
    binding = null;
    full = null;
    verified = null;
    flight = null;
    banner = message;
    closing = message;
    try { s.close(); } catch { socket = null; closing = null; }
    render();
  }

  function arm(s: WebSocket) {
    clearDeadline();
    deadline = window.setTimeout(() => retire(s, hasPending() ?
      '原应答超时，保留原号。重连后只查该笔。' : '原现场应答超时，当前状态尚未核实。'), 12000);
  }

  function pacePaired() {
    nextMotionAt = Math.max(nextMotionAt, performance.now() + pairedMotionQuiet);
  }

  function send(ask: Ask): 'not-sent' | 'sent' | 'unknown' {
    const s = socket, f = latest(), next = seq + 1;
    if (!s || !f || s.readyState !== WebSocket.OPEN || flight || !Number.isSafeInteger(next)) return 'not-sent';
    if (ask.kind === 'move' && (!f.view.move || !actionable(f) || performance.now() < nextMotionAt)) return 'not-sent';
    if (ask.kind === 'act' && (storageBlocked || !saved || saved.scope !== f.binding.scope ||
        saved.actor !== f.binding.actor || saved.attemptEpoch !== f.binding.epoch ||
        !equalOriginalNightOwnCommand(saved.command, ask.command) || f.view.held || f.view.stage === 'unknown' ||
        !f.view.offers.some(o => o.op === ask.command.op && o.offer === ask.offer))) return 'not-sent';
    const input: NightOwnPhoneInput = { type: NIGHT_OWN_PHONE_INPUT, epoch: f.binding.epoch, seq: next, ...ask };
    let raw: string;
    try { raw = JSON.stringify(input); } catch { return 'not-sent'; }
    if (socket !== s || latest() !== f || s.readyState !== WebSocket.OPEN) return 'not-sent';
    flight = Object.freeze({ ...ask, seq: next, before: f.view });
    seq = next;
    try { s.send(raw); } catch {
      retire(s, hasPending() ?
        '原发送结果待核，保留原号，不重做。' : '当前连接的发送结果待核。');
      return 'unknown';
    }
    if (ask.kind === 'move') nextMotionAt = performance.now() + motionPeriod;
    arm(s);
    render();
    return 'sent';
  }

  function act(f: BoundView, offer: NightOwnOffer, answer?: NightOwnAnswer) {
    if (!actionable(f) || !f.view.offers.includes(offer) ||
        ((offer.op === 'file-story') !== (answer !== undefined))) return;
    if (offer.op === 'accept-rack' && !originalNightOwnNotice(f.view)) return;
    if (offer.op === 'file-story' &&
        (!originalNightOwnArchiveAfterRead(f.view, 'manual') || !originalNightOwnArchiveAfterRead(f.view, 'handoff'))) return;
    let command: NightOwnCommand | null = null;
    try {
      const ref = crypto.randomUUID();
      command = readOriginalNightOwnCommand(answer === undefined ? { op: offer.op, ref } : { op: offer.op, ref, answer });
    } catch { /* No exact attempt ref means no write request. */ }
    if (!command) {
      banner = '未能生成本次原号，未发送。';
      render();
      return;
    }
    const attempt = Object.freeze({
      scope: f.binding.scope, actor: f.binding.actor, command, attemptEpoch: f.binding.epoch,
    });
    if (!remember(attempt)) {
      stopMotion();
      banner = '未能保留本次原号，未发送。';
      render();
      return;
    }
    stopMotion();
    banner = '正在核对本次原操作。';
    if (send({ kind: 'act', command, offer: offer.offer }) === 'not-sent') {
      banner = forget(command, attempt.attemptEpoch) ?
        '本次请求未交给连接。' : '本次未发送，但浏览器仍留原号；只能查原号。';
      render();
    }
  }

  function check(f: BoundView, command: NightOwnCommand, attemptEpoch: string | null) {
    if (latest() !== f || flight) return;
    const h = f.view.held, old = saved;
    // The selected file's current hold wins. A browser hint is never authority.
    if (h ? h.attemptEpoch !== attemptEpoch || !equalOriginalNightOwnCommand(h.command, command) :
      !old || old.scope !== f.binding.scope || old.actor !== f.binding.actor ||
      old.attemptEpoch !== attemptEpoch || !equalOriginalNightOwnCommand(old.command, command)) return;
    stopMotion();
    banner = '只查这一笔原号，不重新执行。';
    if (send({ kind: 'check', command, attemptEpoch }) === 'not-sent') {
      banner = '未发送原号查询。';
      render();
    }
  }

  function connect() {
    if (socket !== null || document.hidden) return;
    let s: WebSocket;
    try { s = new WebSocket(wsUrl); } catch {
      banner = '无法连接本人夜窑私档，尚未入席。';
      render();
      return;
    }
    stopMotion();
    socket = s;
    binding = null;
    full = null;
    verified = null;
    flight = null;
    closing = null;
    seq = 0;
    banner = '正在核对本人夜窑原档。';
    arm(s);
    render();

    s.onopen = event => {
      if (socket !== s || closing !== null || !event.isTrusted) return;
      const hello: NightOwnPhoneInput = { type: NIGHT_OWN_PHONE_INPUT, kind: 'hello' };
      try { s.send(JSON.stringify(hello)); } catch { retire(s, '本人原连接未确认。'); }
    };
    s.onmessage = event => {
      if (socket !== s || closing !== null || !event.isTrusted) return;
      const m = readOriginalNightPhoneOutput(event.data);
      const bad = () => retire(s, hasPending() ?
        '应答与本人原记录不符，保留原号；重连后只查该笔。' : '应答与本人原连接不符，当前状态未核实。');
      if (!m) { bad(); return; }
      if (!binding) {
        if (m.kind !== 'welcome' || m.seq !== 0) {
          if (m.kind === 'wait' && m.seq === 0) retire(s, '本人原现场待核，请重新连接。');
          else bad();
          return;
        }
        binding = Object.freeze({ scope: m.scope, actor: m.actor, epoch: m.epoch });
        if (!takeFull(binding, m.view)) { bad(); return; }
        pacePaired();
        loadSaved(binding);
        clearDeadline();
        banner = saved || m.view.held ? '已连接本人原档，只查保留原号。' :
          m.view.stage === 'unknown' ? '已连接本人原档，当前原单仍待核。' : '已核对本人夜窑原帧。';
        render();
        return;
      }
      const b = binding, q = flight;
      if (!q || m.scope !== b.scope || m.actor !== b.actor || m.epoch !== b.epoch || m.seq !== q.seq ||
          m.kind === 'welcome' || !full || full.binding !== b || full.view !== q.before) { bad(); return; }
      if (m.kind === 'wait') {
        retire(s, hasPending() ? '原现场未确认，保留原号；重连后只查该笔。' : '原现场未确认，请重新连接。');
        return;
      }

      const v = m.view, prior = q.before;
      const pairedKnown = v !== null && prior.stage !== 'unknown' && v.stage !== 'unknown';
      const changedBody = v !== null && (v.x !== prior.x || v.y !== prior.y);
      // R/D is immutable footing presentation. The independently proven crate
      // state is not encoded into terrain. Valid known non-MOVE pairs advance
      // neither native frame nor body, even for a legitimate crate operation.
      if (v !== null && (v.terrain !== prior.terrain || v.frame < prior.frame ||
          (pairedKnown && q.kind !== 'move' && (changedBody || v.frame !== prior.frame)))) { bad(); return; }

      if (q.kind === 'move' || q.kind === 'view') {
        if (m.kind !== 'view') { bad(); return; }
        const view = m.view;
        if ((q.kind === 'move' && changedBody && view.frame <= prior.frame) ||
            (pairedKnown && !equalOriginalNightOwnProgress(prior, view)) || !takeFull(b, view)) { bad(); return; }
        flight = null;
        clearDeadline();
        pacePaired();
        if (!view.move || view.held || view.stage === 'unknown' || (q.kind === 'move' && !changedBody)) stopMotion();
        banner = view.held ? '档内保留待核原号，只查该笔。' :
          view.stage === 'unknown' ? '原单仍待核。' :
          q.kind === 'move' && !changedBody ? '脚点未变，停在当前已核位置。' : '已核对本人夜窑原帧。';
        render();
        continueMotion();
        return;
      }

      const attemptEpoch = q.kind === 'act' ? b.epoch : q.attemptEpoch;
      if (m.kind !== 'result' || !equalOriginalNightOwnCommand(m.command, q.command) || m.attemptEpoch !== attemptEpoch) {
        bad();
        return;
      }
      if (v === null) {
        retire(s, '原操作仍待核，保留原号；重连后只查该笔。');
        return;
      }
      const h = v.held;
      if (m.outcome === 'unconfirmed') {
        if (!h || !equalOriginalNightOwnCommand(h.command, q.command) || h.attemptEpoch !== attemptEpoch ||
            (pairedKnown && !equalOriginalNightOwnProgress(prior, v))) { bad(); return; }
      } else {
        if (h !== null || v.stage === 'unknown' ||
            (m.outcome === 'not-run' && (attemptEpoch === null || v.receipts.some(r => r.ref === q.command.ref)))) {
          bad();
          return;
        }
        if (q.kind === 'act') {
          if (m.outcome === 'historical' ||
              (m.outcome === 'committed' && !originalNightOwnProgressIsSingleCommit(prior, v, q.command, b.epoch)) ||
              (m.outcome === 'not-run' && !equalOriginalNightOwnProgress(prior, v))) { bad(); return; }
        } else {
          // CHECK only recovers exact history and the actual current view.
          // It cannot append work to a known state or acknowledge own execution.
          if (m.outcome === 'committed' || (pairedKnown && !equalOriginalNightOwnProgress(prior, v)) ||
              (m.outcome === 'historical' && !originalNightOwnProgressHasCommandFact(v, q.command, attemptEpoch))) {
            bad();
            return;
          }
        }
      }
      if (!takeFull(b, v)) { bad(); return; }
      flight = null;
      clearDeadline();
      pacePaired();
      const notes = {
        committed: '本次本人原操作已核实。',
        historical: '已核到这一原号的旧收条。当前状态以本帧原读为准。',
        'not-run': '已核实该原号未执行。',
        unconfirmed: '该原号仍待核，不重新执行。',
      } as const;
      banner = notes[m.outcome];
      if (q.kind === 'act' && m.outcome === 'not-run' &&
          q.command.op === 'file-story' && q.command.answer === 'ring-together' &&
          v.offers.some(o => o.op === 'file-story')) {
        banner += ' 可再核对两份已经亲读的原册。';
      }
      if (m.outcome !== 'unconfirmed' && !forget(q.command, attemptEpoch)) {
        banner += ' 浏览器仍留原号，不提交新作业。';
      }
      render();
    };
    s.onerror = () => retire(s, hasPending() ?
      '连接异常，保留原号；重连后只查。' : '连接异常，尚未核实本人原档。');
    s.onclose = () => {
      if (socket !== s) return;
      banner = closing ?? (hasPending() ?
        '连接已断，保留原号；重连后只查该笔。' : '连接已断，尚未重新核实本人原档。');
      stopMotion();
      clearDeadline();
      socket = null;
      binding = null;
      full = null;
      verified = null;
      flight = null;
      closing = null;
      seq = 0;
      render();
    };
  }

  window.addEventListener('blur', stopMotion);
  document.addEventListener('visibilitychange', () => { stopMotion(); render(); });
  window.addEventListener('pagehide', () => {
    stopMotion();
    if (socket) retire(socket, '已离开本人原页。回来后如留原号，只查该笔。');
  });
  render();
  connect();
}

const root = document.getElementById('own-night-rack-shift-root');
if (root instanceof HTMLElement) mount(root);
