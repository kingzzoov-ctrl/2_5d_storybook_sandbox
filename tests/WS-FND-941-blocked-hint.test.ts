/** WS-FND-941(G34):顶着阻挡物推杆要有提示;离开、松手、沿墙滑动时不提示。 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createBlockedHint, type BlockedInput } from '../client/src/ui/blocked_hint.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { stripCommentsForAudit } from '../server/src/combat/wiring_ledger.ts';

const land = { elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0, obj: 0 };
const water = { elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0, obj: 0 };
function rig() {
  const el = { id: '', textContent: '', style: { cssText: '', display: 'none' }, setAttribute() {}, remove() {} };
  const root = { ownerDocument: { createElement: () => el }, appendChild() {} };
  const hint = createBlockedHint(root as unknown as HTMLElement);
  const step = (now: number, over: Partial<BlockedInput> = {}) => {
    hint.update({ now, pos: { x: 5.7, y: 5.5 }, stick: { x: 1, y: 0, magnitude: 1 },
      keys: { moveX: 0, moveY: 0 }, cellAt: () => land, ...over });
    return el.style.display === 'none' ? '' : el.textContent;
  };
  return { el, step };
}

test('FND941-1 持续顶住超过 0.4 秒才出提示', () => {
  const r = rig();
  eq(r.step(0), '', '刚推');
  eq(r.step(300), '', '不到时间');
  eq(r.step(500), '前面挡住了,换个方向绕过去', '顶住');
  eq(r.el.id, 'blocked_hint', '独立元素,不占飘字条');
});

test('FND941-2 松手、离开、定身/未同步都解除', () => {
  for (const over of [{ stick: { x: 0, y: 0, magnitude: 0 } }, { pos: { x: 4, y: 5.5 } }, { pos: null }]) {
    const r = rig();
    r.step(0); ok(r.step(500) !== '', '前提:已出提示');
    eq(r.step(600, over), '', JSON.stringify(over));
  }
});

test('FND941-3 沿墙滑动一直在挪,不提示', () => {
  const r = rig();
  for (let i = 0; i < 20; i += 1) eq(r.step(i * 100, { pos: { x: 5.7, y: 5.5 + i * 0.3 } }), '', `第 ${i} 拍`);
});

test('FND941-4 键盘按屏幕方向探格,深水给专门的话', () => {
  const r = rig();
  /* 屏幕右键 = 地图西南;只有西边是水。 */
  const over = { stick: { x: 0, y: 0, magnitude: 0 }, keys: { moveX: 1, moveY: 0 }, pos: { x: 5.3, y: 5.5 },
    cellAt: (x: number) => (x < 5 ? water : land) };
  r.step(0, over);
  eq(r.step(500, over), '前面是深水,走不过去,找桥或渡口', '深水');
});

test('FND941-5 主入口接线且收尾清掉定时器', () => {
  const main = stripCommentsForAudit(readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8'));
  ok(main.includes('createBlockedHint(root)') && main.includes('blockedHint.update('), '要接线');
  ok(main.includes('clearInterval(blockedLoop)'), '要清定时器');
});

report('WS-FND-941-blocked-hint');
