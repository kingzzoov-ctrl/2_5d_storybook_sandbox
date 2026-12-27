/**
 * WS-FND-870 —— 居民面板走开后收起。
 *
 * 修前:面板只在「别的面板展开 / 按关」时收起。手机上接完差事走远,它一直盖着带方向的指路行,
 * 还写着「点提示卡」,而此时屏幕上已经没有提示卡。
 */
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

function rig(away: { d: number | null }) {
  const asked: string[] = [];
  const panel = createNpcPanel({
    itemName: () => '暖松原木', have: () => 0, npcs: () => [],
    offerOf: () => ({ canAccept: false, canTurnIn: false }),
    touch: true, othersOpen: () => false, onShow: () => {},
    distanceTo: (id) => { asked.push(id); return away.d; },
  });
  panel.mount(new El() as unknown as HTMLElement);
  ok(panel.onTalk(TALK), '搭话回执要弹出面板');
  return { panel, asked };
}

test('FND870-1 站在身边或居民走开两步不收;走远才收,收了不自己弹回', () => {
  const away = { d: 1.8 as number | null };
  const r = rig(away);
  r.panel.update();
  eq(r.panel.isOpen(), true, '身边');
  away.d = NPC_PANEL_LEAVE_CELLS;
  r.panel.update();
  eq(r.panel.isOpen(), true, '含边界');
  eq(r.asked[0], 'npc_carpenter', '量的是面板上这位居民');
  away.d = NPC_PANEL_LEAVE_CELLS + 0.01;
  r.panel.update();
  eq(r.panel.isOpen(), false, '走开后收起');
  away.d = 1;
  r.panel.update();
  eq(r.panel.isOpen(), false, '走回来要再点一次说话');
});

test('FND870-2 距离读不到不收', () => {
  const r = rig({ d: null });
  r.panel.update();
  eq(r.panel.isOpen(), true);
});

test('FND870-3 收起距离宽过说话半径', () => {
  ok(NPC_PANEL_LEAVE_CELLS > 2.5, `收起距离 ${NPC_PANEL_LEAVE_CELLS}`);
});

test('FND870-4 装配根接了距离读口:权威位置到下发的居民位置', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  const at = main.indexOf('createNpcPanel({');
  const block = main.slice(at, main.indexOf('npcPanel.mount(root)', at));
  ok(at >= 0 && /distanceTo:/.test(block), '面板入参里要有 distanceTo');
  ok(/authoritativeCenter\(\)/.test(block) && /npcList\.find/.test(block), '用权威位置和居民表');
});

report('WS-FND-870');
