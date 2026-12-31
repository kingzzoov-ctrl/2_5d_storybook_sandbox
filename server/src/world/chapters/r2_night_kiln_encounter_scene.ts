/** Night Kiln's optional combat underlay; never a replacement for the sealed room. */
import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter } from '../../../../shared/world/passable.ts';
import { buildNightKilnMaintenanceAuthorScene, KILN_ARCHIVE_EXIT, NIGHT_KILN_MAINTENANCE_AUTHOR_MAP } from './kiln_archive_case_scene.ts';
import { KILN_NODES, type KilnCell } from './night_kiln_scene.ts';
import { withR2AuthorCoastPaving } from './r2_local_dry_retreat.ts';

export const NIGHT_KILN_ENCOUNTER_MAP = 'night-kiln-west-annex-encounters@1';
/** One source for the joint private host and both local gameplay consumers. */
export const NIGHT_KILN_PRIVATE_JOINT_MAP = 'night-kiln-private-heat-and-west-annex-native@1';
export const NIGHT_KILN_PRIVATE_JOINT_SEED = 2779;
export const NIGHT_KILN_ENCOUNTER_SEED = 779;
export const NIGHT_KILN_ENCOUNTER_BIOME = 'CAVERN';
const cell = (x: number, y: number): KilnCell => Object.freeze([x, y]);
type Rect = readonly [number, number, number, number];
const box = (left: number, top: number, right: number, bottom: number): Rect => Object.freeze([left, top, right, bottom]);
const inBox = (x: number, y: number, [left, top, right, bottom]: Rect) =>
  x >= left && x <= right && y >= top && y <= bottom;

export const NIGHT_KILN_BELL_ARENA = box(60, 27, 72, 36);
export const NIGHT_KILN_BELL_CROSSING = cell(61, 31);
export const NIGHT_KILN_BELL_ANCHOR = cell(66, 31);
export const NIGHT_KILN_ANNEX_FALLBACK = cell(54, 31);
const annex = Object.freeze([
  box(45, 17, 56, 21), box(49, 22, 56, 23), box(52, 24, 53, 25), // loft, gallery, first dogleg
  box(52, 26, 56, 26), box(55, 27, 56, 28),                     // second dogleg, west-station side
  box(57, 30, 59, 32), NIGHT_KILN_BELL_ARENA,                  // dry exit throat and bell-yard
]);
const openEdges = Object.freeze([cell(55, 29), cell(56, 29), cell(56, 30), cell(56, 31), cell(56, 32)]);
const closeRocks = Object.freeze([cell(14, 8), KILN_NODES.closedCoast, KILN_NODES.closedDeep, KILN_NODES.closedSweets]);
const adjacent = Object.freeze([cell(-1, 0), cell(1, 0), cell(0, -1), cell(0, 1)]);
const tileKey = (x: number, y: number) => x + ',' + y;
export const inNightKilnBellArena = (x: number, y: number) => inBox(Math.floor(x), Math.floor(y), NIGHT_KILN_BELL_ARENA);
export const nightKilnDryFloor = (f: Readonly<TileFields> | undefined): boolean =>
  f?.elev === Elevation.GROUND && f.base === BaseFluid.ROCK && f.floor === 2 &&
  f.obj === 0 && f.wire === 0 && f.meta === 0 && canEnter(null, f, 0);

export const NIGHT_KILN_WILD_SPECIES = Object.freeze([
  'mob_glow_frog', 'mob_bat_sonic', 'mob_beetle_crystal',
] as const);
export type NightKilnWildSpecies = typeof NIGHT_KILN_WILD_SPECIES[number];

/** Scene data has the same structural camp contract; the native host consumes it at assembly. */
type AuthoredNightKilnCamp = {
  id: string;
  tier: 0 | 1 | 2;
  region: string;
  biome: string;
  x: number;
  y: number;
  radius: number;
  leash: number;
  roster: readonly { mobId: string; count: number }[];
  cells: readonly (readonly [number, number])[];
};

function camp(key: string, tier: AuthoredNightKilnCamp['tier'], species: NightKilnWildSpecies,
  home: KilnCell, leash: number, cells: readonly KilnCell[]): Readonly<AuthoredNightKilnCamp> {
  return Object.freeze({
    id: 'camp_night_kiln_west_' + key, region: 'night-kiln', biome: NIGHT_KILN_ENCOUNTER_BIOME,
    tier, x: home[0] + .5, y: home[1] + .5, radius: 1, leash,
    cells: Object.freeze(cells.slice()), roster: Object.freeze([Object.freeze({ mobId: species, count: 1 })]),
  });
}
export const NIGHT_KILN_WEST_CAMPS: readonly Readonly<AuthoredNightKilnCamp>[] = Object.freeze([
  camp('lamp', 0, 'mob_glow_frog', cell(52, 22), 2, [cell(51, 22), cell(52, 22), cell(53, 22)]),
  camp('echo', 1, 'mob_bat_sonic', cell(50, 17), 2.5, [cell(49, 17), cell(50, 17), cell(51, 17)]),
  camp('shell', 2, 'mob_beetle_crystal', cell(54, 18), 2.5, [cell(53, 18), cell(54, 18), cell(55, 18)]),
]);

export const NIGHT_KILN_BELL_GUARD = Object.freeze({
  kind: 'night-kiln-bell-keeper', name: '守夜窑铃', level: 9, maxHp: 208, secondPhaseAt: .45,
  hint: '铃先响，踏开热纹。回铃歇气再近身。退到西站干路可以另开一轮。',
});

export function buildNightKilnWestEncounters() {
  const base = buildNightKilnMaintenanceAuthorScene();
  const { width, height, engineSize } = base;
  if (base.mapVersion !== NIGHT_KILN_MAINTENANCE_AUTHOR_MAP || width !== 96 || height !== 64 || engineSize !== 96)
    throw Error('Unexpected Night Kiln west annex underlay');
  const source = { width, height, engineSize, tiles: base.cells };
  const cells = withR2AuthorCoastPaving(source, annex, BaseFluid.ROCK, 228);
  const at = (x: number, y: number) => cells[y * engineSize + x];
  const cut = (x: number, y: number) => annex.some(rect => inBox(x, y, rect));
  const expected = new Set(openEdges.map(([x, y]) => tileKey(x, y)));
  const met = new Set<string>();
  for (const [left, top, right, bottom] of annex) {
    for (let y = top; y <= bottom; ++y) for (let x = left; x <= right; ++x) {
      const here = at(x, y);
      if (!here || !nightKilnDryFloor(here)) throw Error('Missing dry west annex cell');
      for (const [dx, dy] of adjacent) {
        const tx = x + dx, ty = y + dy, t = at(tx, ty);
        if (cut(tx, ty) || !t || !canEnter(here, t, 0) || !canEnter(t, here, 0)) continue;
        const key = tileKey(tx, ty);
        if (!expected.has(key) || !nightKilnDryFloor(t)) throw Error('West annex would open another original path');
        met.add(key);
      }
    }
  }
  if (met.size !== expected.size || closeRocks.some(p => at(...p)?.obj !== 351) ||
      ![base.entry, KILN_NODES.fork, KILN_ARCHIVE_EXIT.anchor, NIGHT_KILN_ANNEX_FALLBACK,
        NIGHT_KILN_BELL_CROSSING, NIGHT_KILN_BELL_ANCHOR].every(p => nightKilnDryFloor(at(...p))))
    throw Error('Original Night Kiln foot, rock, or lateral retreat changed');
  for (const c of NIGHT_KILN_WEST_CAMPS) {
    if (c.cells.some(([x, y]) => !cut(x, y) || inNightKilnBellArena(x, y) || !nightKilnDryFloor(at(x, y))))
      throw Error('A Night Kiln camp escaped the dry loft');
  }
  return Object.freeze({ width, height, engineSize, cells, entry: base.entry,
    mapVersion: NIGHT_KILN_ENCOUNTER_MAP, underlay: base.mapVersion });
}
