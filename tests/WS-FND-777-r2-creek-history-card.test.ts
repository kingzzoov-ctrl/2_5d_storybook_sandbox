/** Engineering-only DOM doubles. The exact supplied shape is from #766;
 * do not interpret these display tests as device UX or an auth transport.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { installR2CreekStoryResume } from '../server/src/sim/r2_creek_bay_story_resume.ts';
import { mountR2CreekHistoryCard, type R2CreekHistoryReadPort } from '../client/src/ui/r2_creek_history_card.ts';

type Grant = ReturnType<typeof installR2CreekStoryResume>[number];
type ReadSession = Extract<ReturnType<Grant['open']>, { status: 'history-connected' }>['session'];
type View = Extract<ReturnType<ReadSession['read']>, { status: 'story-history' }>;
type Milestone = View['milestones'][number];
const token = Object.freeze({ testOnlyInternalMarker: 'DO-NOT-RENDER' }) as unknown as View['token'];

class TestDocument {
  createElement(tag: string) { return new TestElement(tag, this); }
}
class TestElement {
  tagName: string;
  ownerDocument: TestDocument;
  readonly attributes = new Map<string, string>();
  readonly children: TestElement[] = [];
  parent: TestElement | null = null;
  tabIndex = -1;
  private chars = '';
  constructor(tag: string, doc: TestDocument) { this.tagName = tag.toUpperCase(); this.ownerDocument = doc; }
  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  append(...nodes: TestElement[]) {
    for (const n of nodes) { n.remove(); n.parent = this; this.children.push(n); }
  }
  replaceChildren(...nodes: TestElement[]) {
    for (const n of [...this.children]) n.remove();
    this.chars = '';
    this.append(...nodes);
  }
  remove() {
    const p = this.parent;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parent = null;
  }
  get textContent(): string { return this.chars + this.children.map(n => n.textContent).join(''); }
  set textContent(chars: string) { this.replaceChildren(); this.chars = chars; }
}
function find(parent: TestElement, tag: string): TestElement[] {
  return parent.children.flatMap(child => [
    ...(child.tagName === tag.toUpperCase() ? [child] : []), ...find(child, tag),
  ]);
}
function texts(host: TestElement, tag: string) { return find(host, tag).map(v => v.textContent); }
const asHost = (host: TestElement) => host as unknown as HTMLElement;
function fixture() {
  const doc = new TestDocument(), host = doc.createElement('div'), sibling = doc.createElement('p');
  sibling.textContent = 'unowned';
  host.append(sibling);
  const card = mountR2CreekHistoryCard(asHost(host));
  return { host, sibling, card };
}
function history(count: number, workMode: 'original' | 'equivalent' = 'original', acknowledged = false): View {
  const all: readonly Milestone[] = [
    { stage: 'accepted', route: 'courier', workMode: null },
    { stage: 'prepared-checkpoint', route: 'courier', workMode: null },
    { stage: 'work', route: 'courier', workMode },
    { stage: 'witnessed', route: 'courier', workMode },
  ];
  return { status: 'story-history', source: 'creek-bay-private-journal', mode: 'history-only',
    milestones: all.slice(0, count), acknowledged, token };
}
function port(snapshot: unknown): R2CreekHistoryReadPort {
  return { read: (...calls: unknown[]) => { eq(calls.length, 0, 'caller must not pass an actor or token'); return snapshot; } };
}

test('FND777-1 opt-in keyboard focus, visible read-only text and chronological accessible own history', () => {
  const { card, host, sibling } = fixture();
  const section = find(host, 'section')[0]!;
  eq(section.tabIndex, 0);
  eq(section.attributes.get('aria-label'), '我的溪湾手账');
  const status = find(section, 'p').find(p => p.attributes.get('role') === 'status')!;
  eq(status.attributes.get('aria-live'), 'polite');
  eq(status.attributes.get('aria-atomic'), 'true');
  eq(texts(section, 'h2'), ['我的溪湾手账']);
  ok(section.textContent.includes('只读历史。不恢复现场，也不表示可以领奖。'));
  eq(card.show(port(history(0))), 'empty');
  eq(status.textContent, '还没有个人历史记录。');
  eq(texts(section, 'li'), []);
  const all = ['已接护送工单', '已在现场核对准备', '已完成本人的交件工作', '已写下本人的水势见证'];
  for (let n = 1; n <= 4; n++) {
    eq(card.show(port(history(n))), 'history');
    eq(status.textContent, '已核验 ' + n + ' 条个人记录。');
    eq(texts(section, 'li'), all.slice(0, n));
  }
  const ol = find(section, 'ol')[0]!;
  eq(ol.attributes.get('aria-label'), '本人已核验的记录，按发生顺序');
  eq(texts(section, 'button'), []);
  ok(!section.textContent.includes('DO-NOT-RENDER'));
  eq(sibling.textContent, 'unowned');
  card.dispose();
});

test('FND777-2 changing actor scrubs previous DOM before the next reader runs, including held old rows', () => {
  const { card, host } = fixture();
  let ackCalls = 0, closeCalls = 0;
  const mine = { read: () => history(4, 'equivalent', true),
    acknowledge() { ackCalls++; }, close() { closeCalls++; } };
  eq(card.show(mine), 'history');
  eq(texts(host, 'li')[2], '已完成等价复查');
  const oldRows = find(host, 'li');
  const theirs = { read() {
    eq(find(host, 'li'), []);
    eq(oldRows.map(n => n.textContent), ['', '', '', '']);
    ok(!host.textContent.includes('水势见证'));
    return history(1);
  } };
  eq(card.show(theirs), 'history');
  eq(texts(host, 'li'), ['已接护送工单']);
  eq([ackCalls, closeCalls], [0, 0]);
  eq(card.show({ read() { throw new Error('hidden reader detail'); } }), 'unavailable');
  eq(texts(host, 'li'), []);
  ok(!host.textContent.includes('hidden reader detail'));
  card.dispose();
  eq([ackCalls, closeCalls], [0, 0]);
});

test('FND777-3 distinguishes denied, unbound and malformed data without showing attacker text or old steps', () => {
  const { card, host } = fixture();
  eq(card.show(port(history(4))), 'history');
  eq(card.show(port({ status: 'denied', reason: 'STORY_HISTORY_CLOSED' })), 'closed');
  ok(host.textContent.includes('这份手账已关闭。'));
  eq(texts(host, 'li'), []);
  eq(card.show(port({ status: 'denied', reason: 'STORY_JOURNAL_UNAVAILABLE' })), 'unavailable');
  ok(host.textContent.includes('暂时无法读取这份手账。'));
  eq(card.show(null), 'idle');
  ok(host.textContent.includes('手账尚未连接。'));

  const clean = history(4);
  let invoked = false;
  const poisoned = { ...clean.milestones[0], get workMode() { invoked = true; return null; } };
  const injected = '<b>pretend another player finished</b>';
  const invalid = [
    { ...clean, source: injected },
    { ...clean, mode: 'current-room' },
    { ...clean, actorId: injected },
    { ...clean, milestones: [clean.milestones[2]] },
    { ...clean, milestones: [...clean.milestones.slice(0, 3), { ...clean.milestones[3], workMode: 'equivalent' }] },
    { ...clean, milestones: [{ ...clean.milestones[0], route: injected }] },
    { ...clean, milestones: [poisoned] },
    { ...clean, milestones: new Array(1) },
    { status: 'denied', reason: injected },
  ];
  for (const malformed of invalid) {
    eq(card.show(port(malformed)), 'invalid');
    eq(texts(host, 'li'), []);
    ok(host.textContent.includes('手账格式不兼容，暂不显示。'));
    ok(!host.textContent.includes(injected));
  }
  ok(!invoked, 'own accessor must not get called');
  card.dispose();
});

test('FND777-4 reentrant read cannot resurrect the previous actor, disposal owns only the card, no default DOM', () => {
  const { card, host, sibling } = fixture();
  let deniedDuplicate = false;
  try { mountR2CreekHistoryCard(asHost(host)); } catch { deniedDuplicate = true; }
  ok(deniedDuplicate);
  eq(card.show({ read() {
    eq(card.show(port(history(1))), 'history');
    return history(4);
  } }), 'superseded');
  eq(texts(host, 'li'), ['已接护送工单']);
  const prior = find(host, 'li')[0]!;
  card.dispose();
  card.dispose();
  eq(prior.textContent, '');
  eq(host.children.length, 1);
  ok(host.children[0] === sibling);
  eq(card.show({ read() { throw new Error('Closed card read'); } }), 'closed');
  const next = mountR2CreekHistoryCard(asHost(host));
  eq(next.show(port(history(0, 'equivalent', true))), 'empty', 'acknowledged history is not a quest milestone');
  next.clear();
  eq(texts(host, 'li'), []);
  next.dispose();
  eq(host.textContent, 'unowned');
});

report('WS-FND-777');
