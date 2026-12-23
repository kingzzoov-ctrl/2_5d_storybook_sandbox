/**
 * Salt Tide T4 annex. A separate explicit author edition, not a replacement
 * for T3, a claim about a real tide, a harbour route, or the sealed map.
 */
import { BaseFluid, Elevation, type TileFields } from '../../shared/types/tile.ts';
import { canEnter } from '../../shared/world/passable.ts';
import type { MobCamp } from '../../server/src/mobs/camps.ts';
import {
  SALT_ARCHIVE_CUT, SALT_ARCHIVE_POST, SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
  buildSaltHighBankMaintenanceAuthorScene,
} from '../../server/src/world/chapters/salt_archive_landing_scene.ts';
import { SALT_STORY_WATER } from '../../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_NODES, type SaltTideCell } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';
import { withR2AuthorCoastPaving } from '../../server/src/world/chapters/r2_local_dry_retreat.ts';

export const SALT_T4_ANNEX_MAP = 'salt-tide-t4-sluice-annex-native@1';
export const SALT_T4_ANNEX_BIOME = 'OASIS';
const c = (x: number, y: number): SaltTideCell => Object.freeze([x, y]);
type Box = readonly [number, number, number, number];
const box = (l: number, t: number, r: number, b: number): Box => Object.freeze([l, t, r, b]);
const on = (x: number, y: number, [l, t, r, b]: Box) => x >= l && x <= r && y >= t && y <= b;

export const SALT_T4_DUEL = box(55, 25, 64, 34);
export const SALT_T4_GUARD = Object.freeze({ kind: 'salt-catch-keeper', title: '潮签守望',
  token: c(55, 31), anchor: c(61, 32), level: 9, hp: 144 });
export const SALT_T4_WATER = Object.freeze({
  source: c(60, 27), receiver: c(61, 27),
  rim: Object.freeze([c(59, 27), c(62, 27), c(60, 26), c(61, 26), c(60, 28), c(61, 28)]),
  prompt: c(58, 29), foot: c(58, 30), obj: 403, charged: 384, stroke: 128, maxStrokes: 3,
});
const annex = Object.freeze([
  box(49, 25, 50, 26), box(45, 27, 53, 27), box(45, 28, 52, 33),
  box(53, 28, 54, 31), SALT_T4_DUEL,
]);
export const SALT_T4_REFUGE = SALT_TIDE_NODES.cliffPath;
const contact = new Set(['49,24', '50,24']);
const dirs = [c(-1, 0), c(1, 0), c(0, -1), c(0, 1)] as const;
const key = (x: number, y: number) => x + ',' + y;
const wall: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});
const basin: Readonly<TileFields> = Object.freeze({
  elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0, obj: 0, wire: 0, meta: 0,
});
export const saltAnnexDry = (t: Readonly<TileFields> | undefined): boolean =>
  t?.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 && t.obj === 0 &&
  t.wire === 0 && t.meta === 0 && canEnter(null, t, 0);
export const saltAnnexArena = (x: number, y: number) => on(Math.floor(x), Math.floor(y), SALT_T4_DUEL);
export const SALT_T4_SPECIES = Object.freeze(['mob_pangolin', 'mob_scorpion'] as const);
const home = (id: string, tier: 0 | 1 | 2, species: typeof SALT_T4_SPECIES[number], [x, y]: SaltTideCell,
  cells: readonly SaltTideCell[], leash: number): Readonly<MobCamp> => Object.freeze({
  id, tier, region: 'salt-tide-strait', biome: SALT_T4_ANNEX_BIOME, x:x+.5, y:y+.5, radius:1, leash,
  cells: Object.freeze(cells.slice()), roster: Object.freeze([Object.freeze({mobId:species, count:1})]),
});
export const SALT_T4_CAMPS: readonly Readonly<MobCamp>[] = Object.freeze([
  home('camp_salt_t4_roundstone', 1, 'mob_pangolin', c(46, 32), [c(45, 32), c(46, 32), c(47, 32)], 2.5),
  home('camp_salt_t4_night_sand', 2, 'mob_scorpion', c(51, 32), [c(50, 32), c(51, 32), c(52, 32)], 2.5),
]);

export function buildSaltT4SluiceAnnex() {
  const base = buildSaltHighBankMaintenanceAuthorScene(), w = base.engineSize;
  const { width, height } = base;
  if (base.mapVersion !== SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP || w !== 104 || width !== 104 || height !== 72 ||
      base.initialAmounts.length !== base.cells.length) throw Error('Changed Salt Tide maintenance underlay');
  const cells = withR2AuthorCoastPaving({...base, tiles:base.cells}, annex, BaseFluid.GRASS, 169).slice();
  const amounts = base.initialAmounts.slice();
  const index = (x: number, y: number) => y * w + x;
  const at = (x: number, y: number) => cells[index(x, y)];
  const cut = (x: number, y: number) => annex.some(b => on(x, y, b));
  const met = new Set<string>();
  for (const [l, t, r, b] of annex) for (let y = t; y <= b; ++y) for (let x = l; x <= r; ++x) {
    const dry = at(x, y);
    if (!dry || !saltAnnexDry(dry)) throw Error('Non-dry Salt Tide annex foot');
    for (const [dx, dy] of dirs) {
      const tx = x + dx, ty = y + dy, other = at(tx, ty);
      if (!other || cut(tx, ty) || !canEnter(dry, other, 0) || !canEnter(other, dry, 0)) continue;
      const id = key(tx, ty);
      if (!contact.has(id) || !saltAnnexDry(other)) throw Error('Annex would connect another old Salt Tide trail');
      met.add(id);
    }
  }
  const a = SALT_T4_WATER;
  const wet = [a.source, a.receiver];
  for (const p of [...wet, ...a.rim, a.prompt]) {
    if (!cut(...p) || !saltAnnexDry(at(...p)) || amounts[index(...p)] !== 0)
      throw Error('Would reuse old terrain/water for the separate annex channel');
  }
  for (const p of a.rim) cells[index(...p)] = wall;
  for (const p of wet) cells[index(...p)] = basin;
  cells[index(...a.prompt)] = Object.freeze({...cells[index(...a.prompt)]!, obj: a.obj});
  amounts[index(...a.source)] = a.charged;
  if (met.size !== contact.size || ![a.foot, SALT_T4_GUARD.token, SALT_T4_GUARD.anchor,
      SALT_TIDE_NODES.highBank, SALT_T4_REFUGE, SALT_ARCHIVE_CUT].every(p=>saltAnnexDry(at(...p))) ||
      [SALT_TIDE_NODES.cloudClosed, SALT_TIDE_NODES.arenaClosed, SALT_ARCHIVE_POST.at, SALT_STORY_WATER.at].some(p=>
        at(...p) !== base.cells[index(...p)] || amounts[index(...p)] !== base.initialAmounts[index(...p)]) ||
      SALT_T4_CAMPS.some(p=>p.cells.some(q=>!cut(...q)||!saltAnnexDry(at(...q))||saltAnnexArena(...q))))
    throw Error('A Salt Tide shelf, retreat foot, sealed link, or old basin changed');
  return Object.freeze({width,height,engineSize:w,cells:Object.freeze(cells),initialAmounts:Object.freeze(amounts),
    camps:SALT_T4_CAMPS,mapVersion:SALT_T4_ANNEX_MAP,underlay:base.mapVersion,entry:SALT_TIDE_NODES.highBank});
}
