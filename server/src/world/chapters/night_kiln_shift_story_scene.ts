import { BaseFluid, Elevation } from '../../../../shared/types/tile.ts';
import { buildNightKilnScene, KILN_ROADS, KILN_SITES, type KilnCell } from './night_kiln_scene.ts';

export const KILN_SHIFT_STORY_MAP = 'night-kiln-shift-story@1';
export const KILN_SHIFT_STORY_KEY = 'night-kiln:shift-story-rehearsal';
export const KILN_SHIFT_CRATE = 513; // existing storage-box object, empty isolated prop, not item stock.
const cell = (x: number, y: number): KilnCell => Object.freeze([x, y] as const);
export const KILN_SHIFT_CRATES = Object.freeze({
  stock: Object.freeze([cell(24,29), cell(26,27), cell(26,29)]),
  rack: Object.freeze([cell(36,12), cell(36,14), cell(38,15)]),
  east: Object.freeze([cell(73,40), cell(74,42), cell(77,40)]),
});
export const KILN_SHIFT_RELAY = Object.freeze({ from: cell(42,31), to: cell(43,31) });

export const KILN_SHIFT_TEXT = Object.freeze({
  title: '灯沿着谁的班次亮',
  bulletin: Object.freeze({
    by: '萤叔的值班簿', line: '上一班少一盏灯，不等于回井的人少了一个。先去数脚印，别追灯影。',
  }),
  discover: Object.freeze({
    by: '蘑宝的菌棚便签', line: '空灯座少一条光，回井灯却还有两片风标。先把不同的地方记下来。',
  }),
  routes: Object.freeze({
    rack: Object.freeze({ label: '把空箱送上隔墙架', line: '过分岔查右缺口，再把空箱放回井旁的架格。' }),
    east: Object.freeze({ label: '沿隔墙道交到东台', line: '西站核箱封，东站接箱；平时走干路，不踩轨。' }),
  }),
  origin: Object.freeze({
    by: '排班局公示索引', line: '先读旧手册，再对接收联。手册没有把两地写成同一个时刻。',
  }),
  conclusion: Object.freeze({
    by: '排班局公示档案席', line: '旧规矩是先确认上一班回井，再交下一班。不是一起听见钟，而是没有遗漏下一班。',
  }),
});

/** Distinct authored local candidate: old dry fixture is untouched. Real
 * crate cells are off the authored walking center lines and initially only
 * the three stock cells contain boxes. No powered rail/light is added. */
export function buildNightKilnShiftStoryScene() {
  const base = buildNightKilnScene(), tiles = base.tiles.slice();
  const ix = ([x, y]: KilnCell) => y * base.engineSize + x;
  const centers = new Set<number>();
  for (const road of Object.values(KILN_ROADS)) {
    let [x,y] = road[0]!;
    for (const [xx, yy] of road) {
      while (x !== xx || y !== yy) {
        centers.add(ix([x,y]));
        x += Math.sign(xx-x); y += Math.sign(yy-y);
      }
      centers.add(ix([x,y]));
    }
  }
  const used = new Set<number>();
  for (const point of Object.values(KILN_SHIFT_CRATES).flat()) {
    const i = ix(point), t = tiles[i];
    if (!t || centers.has(i) || used.has(i) || t.elev !== Elevation.GROUND || t.base !== BaseFluid.ROCK ||
        t.obj !== 0 || t.floor !== 2) throw new Error('Night Kiln story crate not on a distinct dry side pad');
    used.add(i);
  }
  for (const p of KILN_SHIFT_CRATES.stock) tiles[ix(p)] = Object.freeze({ ...tiles[ix(p)]!, obj: KILN_SHIFT_CRATE });
  for (const point of [KILN_SHIFT_RELAY.from, KILN_SHIFT_RELAY.to]) {
    const i = ix(point), t = tiles[i];
    if (!t || !centers.has(i) || t.obj !== 0 || t.floor !== 2) throw new Error('Night Kiln relay must stay on real walking ground');
  }
  if (KILN_SITES.loanDesk.anchor !== 'market' || KILN_SITES.manual.anchor !== 'archive') {
    throw new Error('Night Kiln story anchor mismatch');
  }
  return Object.freeze({ ...base, mapVersion: KILN_SHIFT_STORY_MAP, tiles: Object.freeze(tiles) });
}
