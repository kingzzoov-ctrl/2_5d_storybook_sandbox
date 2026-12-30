/**
 * 顶着阻挡物时的一行提示(G34)。只读预测位置与推杆方向,挡不挡仍由原移动规则决定。
 * 独立元素,不占飘字条:战斗、居民、制作的回执不会被它盖掉。
 */
import { screenToMap } from '../stage/assembly_math.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isDeepWater, type CellReader } from '../../../shared/world/passable.ts';

/** 推着却几乎没挪动超过这么久才提示(贴墙滑动会一直在挪,不会触发)。 */
export const BLOCKED_AFTER_MS = 400;
const MOVED = 0.15;

export interface BlockedInput {
  now: number;
  /** 本人预测位置;未连上、未同步或被定身时传 `null`。 */
  pos: { x: number; y: number } | null;
  /** 摇杆(已是地图方向)。 */
  stick: { x: number; y: number; magnitude: number };
  /** 键盘(屏幕方向)。 */
  keys: { moveX: number; moveY: number };
  cellAt: CellReader;
}

export function createBlockedHint(root: HTMLElement): { update(v: BlockedInput): void; dispose(): void } {
  const el = root.ownerDocument.createElement('div');
  el.id = 'blocked_hint';
  el.setAttribute('role', 'status');
  /* 竖屏落在飘字条上方、右侧钮列左边;矮屏(横屏)降到半屏,免得顶进左上角血条。层级低于各面板。 */
  el.style.cssText = 'position:fixed;z-index:19;pointer-events:none;display:none;'
    + 'left:calc(8px + env(safe-area-inset-left,0px));bottom:min(308px,calc(50vh - 12px));'
    + 'max-width:min(230px,calc(100vw - 148px));background:rgba(255,248,236,.94);color:#3e2723;'
    + 'border:2px solid #3e2723;border-radius:14px;padding:6px 10px;font:700 14px/18px system-ui,sans-serif;';
  root.appendChild(el);
  let anchor: { x: number; y: number; at: number } | null = null;
  return {
    update(v): void {
      const dir = v.stick.magnitude > 0 ? v.stick : screenToMap(v.keys.moveX, v.keys.moveY);
      const len = Math.hypot(dir.x, dir.y);
      let text = '';
      if (v.pos === null || !(len > 0)) anchor = null;
      else if (anchor === null || Math.hypot(v.pos.x - anchor.x, v.pos.y - anchor.y) > MOVED) {
        anchor = { x: v.pos.x, y: v.pos.y, at: v.now };
      } else if (v.now - anchor.at >= BLOCKED_AFTER_MS) {
        /* 按轴分开探:斜推时只看对角线上一个点,会落回自己脚下那格。 */
        const at = v.pos, axis = (d: number): number => (Math.abs(d) > len * 0.38 ? Math.sign(d) * (RADIUS_PLAYER + 0.2) : 0);
        const ax = axis(dir.x), ay = axis(dir.y);
        const water = [[ax, 0], [0, ay], [ax, ay]].some(([ox, oy]) => {
          if (ox === 0 && oy === 0) return false;
          const c = v.cellAt(Math.floor(at.x + ox!), Math.floor(at.y + oy!));
          return c !== null && isDeepWater(c);
        });
        text = water ? '前面是深水,走不过去,找桥或渡口' : '前面挡住了,换个方向绕过去';
      }
      if (el.textContent !== text) el.textContent = text;
      const display = text === '' ? 'none' : 'block';
      if (el.style.display !== display) el.style.display = display;
    },
    dispose(): void { el.remove(); },
  };
}
