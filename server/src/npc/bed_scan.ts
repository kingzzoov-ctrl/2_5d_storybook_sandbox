/**
 * 床位扫描:把「一间含床的闭合房间」读成一组确定、可排序的床位(纯函数,不 import 任何东西)。
 *
 * 繁衍内核的世界端口(`BreedWorldPort`,见 npc_breed.ts)要的是 `{ homeRoomId, bedKey }`:
 * 内核不挑床,「同一世界状态下 `findFreeBed` 必须返回同一张床」由世界侧保证,
 * 这里的做法是把床位按 `bedKey` 字符串升序排好,端口取第一张空床即可。
 *
 * 世界数据(房间格集、格内物品)由调用方经形参交进来:`npc/` 不依赖 `sim/`(模块边界 244)。
 */

/**
 * 物品 id → 床位数。出处 `shared/constants/items.ts:300,301`:
 * 517「云端软绵绵单人床」= 1 床位,518「双层上下铺木床」= 2 床位。
 * 只认这两种,其余带「睡眠」标签的物品(睡袋之类)不算民居床位。
 */
export const BED_SLOTS: Readonly<Record<number, number>> = { 517: 1, 518: 2 };

/** 房间内部的一格。 */
export interface BedCell {
  x: number;
  y: number;
}

/** 一个床位。双层床只占一格,所以同一格展开成 `#0` / `#1` 两个床位。 */
export interface BedSpot {
  /** 所在民居的 id,见 `houseIdOf`。 */
  homeRoomId: string;
  /** `bed@x,y#槽号`,字符串升序即端口的取床顺序。 */
  bedKey: string;
  x: number;
  y: number;
}

/**
 * 民居 id = `room@x,y`,取格集里「先 y 后 x 最小」的那一格。
 * 同一间屋、同一批格 ⇒ 同一个 id,与格的枚举顺序、房间在 `rooms()` 里的下标都无关。
 * 格集为空 ⇒ null(没有房间)。
 */
export function houseIdOf(cells: readonly BedCell[]): string | null {
  let best: BedCell | null = null;
  for (const c of cells) {
    if (best === null || c.y < best.y || (c.y === best.y && c.x < best.x)) best = c;
  }
  return best === null ? null : `room@${best.x},${best.y}`;
}

/**
 * 扫一间屋的全部床位,按 `bedKey` 字符串升序返回(字典序:`bed@10` 排在 `bed@6` 前面,
 * 与 WS-FND-212 假世界「字典序取第一张」同口径)。`objAt` 读格内物品 id,0 = 空。
 * 只看传进来的格集:床不在格集里(摆在墙上 / 屋外)不算。
 */
export function scanHouseBeds(
  cells: readonly BedCell[],
  objAt: (x: number, y: number) => number,
): BedSpot[] {
  const homeRoomId = houseIdOf(cells);
  if (homeRoomId === null) return [];
  const spots: BedSpot[] = [];
  for (const c of cells) {
    const slots = BED_SLOTS[objAt(c.x, c.y)] ?? 0;
    for (let i = 0; i < slots; i += 1) {
      spots.push({ homeRoomId, bedKey: `bed@${c.x},${c.y}#${i}`, x: c.x, y: c.y });
    }
  }
  spots.sort((a, b) => (a.bedKey < b.bedKey ? -1 : a.bedKey > b.bedKey ? 1 : 0));
  return spots;
}

const BED_KEY_RE = /^bed@(\d+),(\d+)#(\d+)$/;

/** 反解 `bedKey`;不是本模块产出的格式 ⇒ null。 */
export function parseBedKey(key: string): { x: number; y: number; slot: number } | null {
  const m = BED_KEY_RE.exec(key);
  if (m === null) return null;
  return { x: Number(m[1]), y: Number(m[2]), slot: Number(m[3]) };
}
