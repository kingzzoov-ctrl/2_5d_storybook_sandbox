import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

export const ARCHIVE_CONTENT = 'storybook-r2-preview@1';
export const ARCHIVE_CHAPTER = 'clockwork-archive';
export const ARCHIVE_MAP = 'clockwork-archive-foyer-study@1';
export const ARCHIVE_REHEARSAL = 'clockwork-archive:foyer-sorting-rehearsal';
export type ArchiveCell = readonly [number, number];
const cell = (x: number, y: number): ArchiveCell => Object.freeze([x, y]);
const road = (...v: ArchiveCell[]) => Object.freeze(v);
// X/Y layout for the late-region author brief. "Upper landing" is a place
// name, not simulated elevation, and neither entrance connects to a region.
export const ARCHIVE_NODES = Object.freeze({
  freight: cell(5, 14), landing: cell(5, 26), foyer: cell(16, 20), roster: cell(24, 14),
  reading: cell(40, 14), relay: cell(40, 26), relief: cell(24, 26), closedDial: cell(48, 20),
});
const n = ARCHIVE_NODES;
export const ARCHIVE_ROADS = Object.freeze({
  freight: road(n.freight, cell(16, 14), n.foyer),
  landing: road(n.landing, cell(16, 26), n.foyer),
  outbound: road(n.foyer, cell(24, 20), n.roster, n.reading, n.relay),
  protectedReturn: road(n.relay, n.relief, cell(24, 20), n.foyer),
});
const site = (anchor: keyof typeof n, pos: ArchiveCell, obj: number) => Object.freeze({ anchor, pos, obj });
export const ARCHIVE_SITES = Object.freeze({
  freight: site('freight', cell(6, 13), 516), landing: site('landing', cell(6, 25), 516),
  roster: site('roster', cell(25, 13), 516), reading: site('reading', cell(41, 13), 516),
  relay: site('relay', cell(41, 27), 502), relief: site('relief', cell(25, 27), 522),
});
export const ARCHIVE_SCREEN = cell(24, 13);
// Explicitly modern public teaching patterns, not records of any named person,
// historical incident, world time, original source or cross-region action.
export const ARCHIVE_SAMPLES = Object.freeze({
  roster: Object.freeze({ heading: '旧排班局 · 公开样页 A', first: 'square', second: 'ring', label: '方印 → 环印' } as const),
  reading: Object.freeze({ heading: '阅览台 · 公开样页 B', first: 'ring', second: 'square', label: '环印 → 方印' } as const),
});
const SIZE = 64, HEIGHT = 40;
const WALL: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0 });
const FLOOR: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GRASS, obj: 0, floor: 2 });

export function buildClockworkArchiveScene() {
  const tiles = new Array<Readonly<TileFields>>(SIZE * SIZE).fill(WALL);
  const center = new Set<number>();
  const at = (x: number, y: number) => {
    if (x <= 0 || y <= 0 || x >= SIZE - 1 || y >= HEIGHT - 1) throw new Error('Archive walk exceeds packed bounds');
    return y * SIZE + x;
  };
  function paint(x: number, y: number, r: number) {
    for (let a=x-r; a<=x+r; a++) for (let b=y-r; b<=y+r; b++) tiles[at(a,b)] = FLOOR;
  }
  for (const path of Object.values(ARCHIVE_ROADS)) {
    let [x,y] = path[0]!;
    paint(x,y,1); center.add(at(x,y));
    for (const [a,b] of path.slice(1)) {
      if (a!==x && b!==y) throw new Error('Archive requires explicit bends');
      while (a!==x || b!==y) {
        x += Math.sign(a-x); y += Math.sign(b-y);
        paint(x,y,1); center.add(at(x,y));
      }
    }
  }
  for (const p of [n.freight,n.landing,n.foyer,n.roster,n.reading,n.relay,n.relief]) paint(p[0],p[1],2);
  const screen = at(...ARCHIVE_SCREEN);
  if (tiles[screen] !== FLOOR || center.has(screen)) throw new Error('Archive screen blocks the protected route');
  tiles[screen] = WALL;
  for (const { pos, obj } of Object.values(ARCHIVE_SITES)) {
    const i = at(...pos);
    if (tiles[i] !== FLOOR || center.has(i)) throw new Error('Archive fixture obstructs the protected route');
    tiles[i] = Object.freeze({ ...FLOOR, obj });
  }
  if (tiles[at(...n.closedDial)] !== WALL) throw new Error('Foyer does not open the dial');
  return Object.freeze({ width: SIZE, height: HEIGHT, engineSize: SIZE, tiles: Object.freeze(tiles) });
}
