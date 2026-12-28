/**
 * WS-FND-903 —— 居民自己走开不收面板,玩家自己走开才收。
 *
 * 居民按日程到处走(2026-12-27 实测:90 秒里离起点最远 16.87 格)。WS-FND-870 只看两者当前距离,
 * 玩家站着看面板,面板也会被走开的居民带走。搭面板的那段与 870 相同,只多一个玩家位置读口。
 */
import { NPC_PANEL_OWN_STEP_CELLS } from '../client/src/ui/npc_panel_shell.ts';
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createNpcPanel, NPC_PANEL_LEAVE_CELLS } from '../client/src/ui/npc_panel_shell.ts';

/* 面板壳只用到 `createElement` / `append` / `style` 这几样。 */
class El {
  id = ''; className = ''; textContent = ''; type = '';
  style: Record<string, string> & { cssText: string } = { cssText: '' };
  children: El[] = [];
  append(...kids: El[]): void { this.children.push(...kids); }
  appendChild(kid: El): El { this.children.push(kid); return kid; }
  replaceChildren(...kids: El[]): void { this.children = kids; }
  addEventListener(): void {}
  setAttribute(): void {}
  remove(): void {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0 }; }
}
(globalThis as unknown as { document: unknown }).document = { createElement: () => new El(), head: new El() };

const TALK = { npcId: 'npc_carpenter', npc: '木匠·阿榫', line: '来了' };

function rig(away: { d: number | null }, me: { p: { x: number; y: number } | null }) {
  const asked: string[] = [];
  const panel = createNpcPanel({
    itemName: () => '暖松原木', have: () => 0, npcs: () => [],
    offerOf: () => ({ canAccept: false, canTurnIn: false }),
    touch: true, othersOpen: () => false, onShow: () => {},
    distanceTo: (id) => { asked.push(id); return away.d; },
    playerAt: () => me.p,
  });
  panel.mount(new El() as unknown as HTMLElement);
  ok(panel.onTalk(TALK), '搭话回执要弹出面板');
  return { panel, asked };
}

const FAR = 9;

test('FND903-1 ★ 玩家站着不动,居民走远:面板留着', () => {
  const away = { d: 1 as number | null };
  const r = rig(away, { p: { x: 10, y: 10 } });
  away.d = FAR;
  r.panel.update();
  eq(r.panel.isOpen(), true);
});

test('FND903-2 ★ 玩家自己走出去:照旧收起', () => {
  const away = { d: 1 as number | null };
  const me = { p: { x: 10, y: 10 } };
  const r = rig(away, me);
  me.p = { x: 15, y: 10 };
  away.d = FAR;
  r.panel.update();
  eq(r.panel.isOpen(), false);
});

test('FND903-3 位置读口原地改写同一个对象,走开照样收', () => {
  const away = { d: 1 as number | null };
  const at = { x: 10, y: 10 };
  const r = rig(away, { p: at });
  at.x = 15;
  away.d = FAR;
  r.panel.update();
  eq(r.panel.isOpen(), false);
});

test('FND903-4 只挪了一小步不算走开', () => {
  const away = { d: 1 as number | null };
  const me = { p: { x: 10, y: 10 } };
  const r = rig(away, me);
  me.p = { x: 10 + NPC_PANEL_OWN_STEP_CELLS, y: 10 };
  away.d = FAR;
  r.panel.update();
  eq(r.panel.isOpen(), true);
});

test('FND903-5 装配根接了玩家位置读口', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  ok(/playerAt:\s*authoritativeCenter,/.test(main), '面板入参里要有 playerAt');
});

report('WS-FND-903');
