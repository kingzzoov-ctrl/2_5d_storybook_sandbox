/** CPU DOM engineering doubles with genuine #778 and #780 in-process views.
 * No device, assistive-technology acceptance, live world or browser startup. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { mountR2RehearsalWarningCard, type R2RehearsalWarningReadSource } from '../client/src/ui/r2_rehearsal_warning_card.ts';
import { createOrchardBankEncounter, ORCHARD_CRAB_TRIAL } from '../server/src/sim/r2_orchard_bank_encounter.ts';
import { ORCHARD_CONTENT, ORCHARD_MAP } from '../server/src/world/chapters/orchard_valley_scene.ts';
import { createWindpassFoxCourt } from '../server/src/sim/r2_windpass_fox_court.ts';
import { WINDPASS_CONTENT, WINDPASS_ROADS } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import { FOX_COURT_ROAD, FOX_COURT_VERSION } from '../server/src/world/chapters/windpass_fox_court_scene.ts';

class DocumentDouble {
  createElement(tag: string) { return new ElementDouble(tag, this); }
}
class ElementDouble {
  readonly attrs = new Map<string, string>();
  readonly children: ElementDouble[] = [];
  readonly tag: string;
  readonly ownerDocument: DocumentDouble;
  parent: ElementDouble | null = null;
  hidden = false;
  tabIndex = -1;
  textWrites = 0;
  private text = '';
  constructor(tag: string, doc: DocumentDouble) { this.tag = tag; this.ownerDocument = doc; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  append(...children: ElementDouble[]) {
    for (const child of children) { child.remove(); child.parent = this; this.children.push(child); }
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  get textContent(): string { return this.text + this.children.map(c => c.textContent).join(''); }
  set textContent(value: string) { this.textWrites++; this.text = value; }
}
function frame() {
  const doc = new DocumentDouble(), host = doc.createElement('div'), outside = doc.createElement('p');
  outside.textContent = 'unowned-node';
  host.append(outside);
  const handle = mountR2RehearsalWarningCard(host as unknown as HTMLElement);
  const section = host.children[1]!;
  const [heading, status, moves] = section.children;
  if (!heading || !status || !moves) throw Error('No compact heading/status/action count');
  return { host, handle, outside, section, heading, status, moves };
}
type Cell = readonly [number, number];
type Point = Readonly<{ x: number; y: number }>;
function walk(read: () => Point | null, step: (dx: number, dy: number) => string, ...cells: Cell[]) {
  for (const [x, y] of cells) {
    let budget = 220;
    for (;;) {
      const p = read();
      if (!p || budget-- <= 0) throw Error('Expected actual rehearsal position');
      if (p.x === x + 0.5 && p.y === y + 0.5) break;
      const dx = Math.sign(x + 0.5 - p.x) * Math.min(0.5, Math.abs(x + 0.5 - p.x));
      const dy = dx ? 0 : Math.sign(y + 0.5 - p.y) * Math.min(0.5, Math.abs(y + 0.5 - p.y));
      eq(step(dx, dy), 'moved', 'practice approach crosses actual walkable cells');
    }
  }
}
function orchard() {
  return createOrchardBankEncounter({ mode: 'in-process-orchard-bank-encounter@1',
    backend: 'memory', contentKey: ORCHARD_CONTENT, mapVersion: ORCHARD_MAP });
}
function fox() {
  return createWindpassFoxCourt({ mode: 'in-process-windpass-fox-court@1', backend: 'memory',
    contentKey: WINDPASS_CONTENT, mapVersion: FOX_COURT_VERSION, authorizedActors: ['pilot', 'late-join'] });
}

test('FND784-1 native crab circle needs no color; live status changes once while genuine action count changes 5 to 1 then clears', () => {
  const { handle, heading, section, status, moves, outside } = frame(), p = orchard();
  let reads = 0, simulatedControlCalls = 0;
  const source = {
    kind: 'orchard-bank' as const,
    read(...args: unknown[]) { eq(args.length, 0); reads++; return p.view(); },
    step() { simulatedControlCalls++; }, close() { simulatedControlCalls++; },
  };
  eq([section.tag, heading.tag, section.tabIndex, section.attrs.get('aria-label')], ['section', 'h2', 0, '战斗演练提示']);
  eq([status.attrs.get('role'), status.attrs.get('aria-live'), status.attrs.get('aria-atomic')],
    ['status', 'polite', 'true']);
  eq(moves.attrs.get('aria-live'), 'off');
  eq(handle.show(source), 'idle');
  ok(moves.hidden);
  walk(() => p.view().position, (dx, dy) => p.step(dx, dy).status, [4, 22], [31, 22], ORCHARD_CRAB_TRIAL.lookout);
  eq(p.begin().status, 'begun');
  eq(handle.show(source), 'waiting');
  eq(p.step(0, 0).status, 'waited');
  const before = p.view();
  eq(handle.show(source), 'warning');
  eq(status.textContent, '铁钳圈：圆形预警，尝试向圆外侧步。');
  eq(moves.textContent, '剩 5 次演练动作（等候、受阻也计；不是实时倒数）。');
  ok(!moves.hidden);
  const marks = status.textWrites;
  eq(handle.show(source), 'warning');
  eq(p.view(), before, 'display reads cannot spend a simulated action');
  for (let i = 0; i < 4; i++) {
    eq(p.step(0, 0.5).status, 'moved');
    eq(handle.show(source), 'warning');
    eq(status.textWrites, marks, 'no consecutive countdown announcements');
    ok(moves.textContent.startsWith('剩 ' + (4 - i) + ' 次'));
  }
  eq(p.step(0, 0).status, 'waited');
  eq(handle.show(source), 'result');
  eq(status.textContent, '预警结束时，已离开铁钳圈。');
  eq([moves.hidden, moves.textContent, status.textWrites], [true, '', marks + 1]);
  eq([simulatedControlCalls, reads, outside.textContent], [0, 9, 'unowned-node']);
  handle.dispose();
});

test('FND784-2 native three locked fans name attack bearings not escape directions; late and foreign seats cannot see retained warning', () => {
  const { handle, status, moves, section } = frame(), p = fox();
  const a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  const source = Object.freeze({ kind: 'windpass-fox' as const, read: () => p.view(a) });
  const late = { kind: 'windpass-fox' as const, read: () => p.view(b) };
  const foreign = { kind: 'windpass-fox' as const, read: () => p.view({ ...a }) };
  const idleBefore = p.view(b);
  walk(() => { const v = p.view(a); return v.status === 'view' ? v.position : null; },
    (dx, dy) => p.step(a, dx, dy).status, ...WINDPASS_ROADS.creek, ...WINDPASS_ROADS.lower, ...FOX_COURT_ROAD);
  eq(p.begin(a).status, 'started-p1-practice');
  eq(handle.show(source), 'waiting');
  for (let i = 0; i < 32; i++) eq(p.step(a, 0, 0).status, 'waited');
  const correct = p.view(a);
  eq(handle.show(source), 'warning');
  eq(status.textContent, '三道纸扇：尝试从扇缘侧步。攻击朝向：西南、西、西北，不是撤退路线。');
  ok(moves.textContent.startsWith('剩 8 次'));
  for (const secret of ['69.5', '42.5', 'pilot', 'late-join', '155', '180', '205']) {
    ok(!section.textContent.includes(secret));
  }
  eq(handle.show(late), 'idle');
  eq([moves.hidden, moves.textContent], [true, '']);
  ok(!status.textContent.includes('西北'));
  eq(handle.show(source), 'warning');
  eq(handle.show(foreign), 'unavailable');
  eq([moves.hidden, moves.textContent], [true, '']);
  ok(!status.textContent.includes('纸扇'));
  eq([p.view(a), p.view(b)], [correct, idleBefore]);
  eq(handle.show(source), 'warning');
  const marks = status.textWrites;
  for (let i = 0; i < 7; i++) {
    eq(p.step(a, 0, 0).status, 'waited');
    eq(handle.show(source), 'warning');
    eq(status.textWrites, marks);
  }
  eq(p.step(a, 0, 0).status, 'waited');
  eq(handle.show(source), 'result');
  eq(status.textContent, '预警结束时，仍在纸扇范围内。');
  eq([moves.hidden, moves.textContent], [true, '']);
  handle.dispose();
});

const box = (value: unknown, kind: R2RehearsalWarningReadSource['kind'] = 'orchard-bank') =>
  ({ kind, read: () => value }) as R2RehearsalWarningReadSource;

test('FND784-3 rejecting crossed, unsupported, expired, accessor and injected shapes scrubs old advice', () => {
  const { handle, section, status, moves } = frame();
  const point = { x: 31.5, y: 21.5, z: 0 };
  const warning = { x: point.x, y: point.y, radius: 1, ticksRemaining: 5, label: '铁钳圈 · 侧步避开' };
  const visible = { position: point, outcome: null, crab: { x: 30.5, y: 21.5 }, warning };
  const fakeDirections = [155, 180, 205].map((degrees, i) => ({
    kind: 'sector', x: 69.5, y: 42.5, radius: 8, degrees, arcDegrees: 30, direction: ['西南', '西', '西北'][i],
  }));
  const fanWarning = { remaining: 8, label: '三道纸扇；从扇缘侧步', fans: fakeDirections };
  const fanView = { status: 'view', position: point, active: true, outcome: null, warning: fanWarning };
  const malicious = '<b>safe route!</b>';
  let invoked = false;
  const bogus = [
    box(visible, 'windpass-fox'), box({ ...visible, position: null }),
    box({ ...visible, crab: null }), box({ ...visible, outcome: 'cleared-circle' }),
    box({ ...visible, warning: { ...warning, ticksRemaining: 0 } }),
    box({ ...visible, warning: { ...warning, ticksRemaining: 6 } }),
    box({ ...visible, warning: { ...warning, radius: 2 } }),
    box({ ...visible, warning: { ...warning, x: Infinity } }),
    box({ ...visible, warning: { ...warning, label: malicious } }),
    box({ ...visible, get warning() { invoked = true; return warning; } }),
    box({ ...fanView, active: false }, 'windpass-fox'),
    box({ ...fanView, warning: { ...fanWarning, fans: fakeDirections.slice(1) } }, 'windpass-fox'),
    box({ ...fanView, warning: { ...fanWarning, remaining: 9 } }, 'windpass-fox'),
    box({ ...fanView, warning: { ...fanWarning, fans: [{ ...fakeDirections[0], direction: '东' }, ...fakeDirections.slice(1)] } }, 'windpass-fox'),
  ];
  for (const source of bogus) {
    eq(handle.show(box(visible)), 'warning');
    eq(handle.show(source), 'unavailable');
    eq([status.textContent, moves.hidden, moves.textContent], ['暂时没有可显示的演练信息。', true, '']);
  }
  ok(!section.textContent.includes(malicious));
  ok(!invoked);
  eq(handle.show({ kind: 'orchard-bank', read() { throw Error(malicious); } }), 'unavailable');
  ok(!section.textContent.includes(malicious));
  handle.dispose();
});

test('FND784-4 a superseded read/close cannot repopulate the previous warning; disposal owns only this section', () => {
  const { host, handle, section, status, moves, outside } = frame();
  const waiting = box({ position: { x: 31.5, y: 21.5, z: 0 }, outcome: null, crab: { x: 30.5, y: 21.5 }, warning: null });
  eq(handle.show(waiting), 'waiting');
  let threw = false;
  try { mountR2RehearsalWarningCard(host as unknown as HTMLElement); } catch { threw = true; }
  ok(threw);
  eq(handle.show({ kind: 'orchard-bank', read() {
    eq(handle.show(null), 'unbound');
    if (waiting.kind !== 'orchard-bank') throw Error('unexpected fixture');
    return waiting.read();
  } }), 'superseded');
  eq([status.textContent, moves.hidden, moves.textContent], ['尚未连接演练。', true, '']);
  eq(handle.show(waiting), 'waiting');
  handle.clear();
  eq(status.textContent, '尚未连接演练。');
  eq(handle.show({ kind: 'orchard-bank', read() {
    handle.dispose();
    if (waiting.kind !== 'orchard-bank') throw Error('unexpected fixture');
    return waiting.read();
  } }), 'superseded');
  eq([section.parent, host.children.length, outside.textContent], [null, 1, 'unowned-node']);
  ok(host.children[0] === outside);
  eq(handle.show(waiting), 'closed');
  const newHandle = mountR2RehearsalWarningCard(host as unknown as HTMLElement);
  eq(newHandle.show(null), 'unbound');
  newHandle.dispose();
});
report('WS-FND-784');
