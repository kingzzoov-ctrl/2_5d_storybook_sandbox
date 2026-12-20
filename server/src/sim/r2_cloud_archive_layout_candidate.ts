import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import {
  CLOUD_DOCK_MAP, CLOUD_DOCK_NODES, CLOUD_DOCK_SITES, buildCloudCableIslesScene,
} from '../world/chapters/cloud_cable_isles_scene.ts';
import { ARCHIVE_NODES, ARCHIVE_SITES } from '../world/chapters/clockwork_archive_scene.ts';
import { buildClockworkCaseRelayScene } from './r2_clockwork_archive_relay_gallery.ts';

type Cell = readonly [x: number, y: number];
type Strip = readonly [left: number, right: number, top: number, bottom: number];
type Tile = Readonly<TileFields>;
type Scene = Readonly<{
  width: number; height: number; engineSize: number; tiles: readonly Tile[];
}>;
type Side = Readonly<{
  sourceMap: string; mapVersion: string; strip: Strip;
  pad: Cell; notice: Cell; retreat: Cell;
}>;
type Pin = readonly [at: Cell, tile: Tile];

const cell = (x: number, y: number): Cell => Object.freeze([x, y] as const);
const strip = (l: number, r: number, t: number, b: number): Strip =>
  Object.freeze([l, r, t, b] as const);

const cloud = Object.freeze({
  sourceMap: 'cloud-cable-isles-two-dock-study@1',
  mapVersion: 'cloud-cable-isles-archive-approach-study@1',
  strip: strip(26, 28, 6, 14),
  pad: cell(27, 7), notice: cell(28, 6), retreat: cell(27, 17),
} satisfies Side);

const archive = Object.freeze({
  sourceMap: 'clockwork-archive-case-relay-workshop@1',
  mapVersion: 'clockwork-archive-case-relay-upper-landing-study@1',
  strip: strip(15, 17, 7, 12),
  pad: cell(16, 8), notice: cell(17, 7), retreat: cell(16, 20),
} satisfies Side);

export const CLOUD_ARCHIVE_LAYOUT_CANDIDATE = Object.freeze({
  cloud, archive, transportAuthorized: false as const,
});

const rock: Tile = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});
const road: Tile = Object.freeze({ ...rock, base: BaseFluid.GRASS, floor: 2, obj: 0 });
const plaque: Tile = Object.freeze({ ...road, obj: 516 });
const fields = ['elev', 'base', 'floor', 'obj', 'wire', 'meta'] as const;

function overlay(base: Scene, version: string, side: Side, keep: readonly Pin[]) {
  if (version !== side.sourceMap || base.width !== 64 || base.height !== 40 ||
      base.engineSize !== 64 || base.tiles.length !== 64 * 64) {
    throw new Error('Cloud/Archive study base changed');
  }

  const [l, r, t, b] = side.strip;
  const [px, py] = side.pad;
  const [rx, ry] = side.retreat;
  const inside = ([x, y]: Cell) => x >= l && x <= r && y >= t && y <= b;
  const index = ([x, y]: Cell) => {
    if (x < 1 || y < 1 || x >= base.width - 1 || y >= base.height - 1) {
      throw new Error(`Study cell outside authored bounds: ${x},${y}`);
    }
    return y * base.engineSize + x;
  };
  const expect = (at: Cell, want: Tile) => {
    const old = base.tiles[index(at)];
    if (!old || fields.some(k => old[k] !== want[k])) {
      throw new Error(`Unexpected source tile at ${at.join(',')}`);
    }
  };

  if (r - l !== 2 || px !== l + 1 || py !== t + 1 ||
      !inside(side.pad) || !inside(side.notice) ||
      side.notice[0] === px || side.notice[1] !== t || rx !== px || ry <= b) {
    throw new Error('Study pad, notice and retreat must meet on the intended strip');
  }
  for (const [at, want] of keep) {
    if (inside(at)) throw new Error(`Study would overwrite a protected tile at ${at.join(',')}`);
    expect(at, want);
  }
  for (let y = b + 1; y <= ry; y++) expect(cell(px, y), road);

  const tiles = base.tiles.slice();
  for (let y = t; y <= b; y++) {
    for (let x = l; x <= r; x++) {
      const at = cell(x, y);
      expect(at, rock);
      tiles[index(at)] = road;
    }
  }
  tiles[index(side.notice)] = plaque;
  return Object.freeze({
    ...base, sourceMapVersion: version, mapVersion: side.mapVersion,
    tiles: Object.freeze(tiles),
    landingFoot: Object.freeze({ x: px + 0.5, y: py + 0.5, z: 0 }),
    transportAuthorized: false as const,
  });
}

export function buildCloudArchiveApproachStudy() {
  return overlay(buildCloudCableIslesScene(), CLOUD_DOCK_MAP, cloud, [
    [CLOUD_DOCK_NODES.closedWhale, rock],
    [CLOUD_DOCK_SITES.windDock.at, plaque],
    [CLOUD_DOCK_SITES.leeDock.at, plaque],
  ]);
}

export function buildArchiveUpperLandingStudy() {
  const base = buildClockworkCaseRelayScene();
  return overlay(base, base.mapVersion, archive, [
    [ARCHIVE_NODES.closedDial, rock],
    [ARCHIVE_SITES.freight.pos, plaque],
    [ARCHIVE_SITES.landing.pos, plaque],
    [cell(46, 25), Object.freeze({ ...road, obj: 502 })],
  ]);
}
