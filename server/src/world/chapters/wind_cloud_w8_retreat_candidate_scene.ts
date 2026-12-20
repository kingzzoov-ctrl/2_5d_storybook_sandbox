import type { TileFields } from '../../../../shared/types/tile.ts';
import { WINDPASS_NODES } from './crimson_windpass_scene.ts';
import {
  buildWindCloudPassageScene, WIND_CLOUD_GRATE, WIND_CLOUD_GRATE_TILES,
  WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_SITES, WIND_CLOUD_W8,
} from './wind_cloud_passage_scene.ts';

type Cell = readonly [x: number, y: number];
type Tile = Readonly<TileFields>;

const cell = (x: number, y: number): Cell => Object.freeze([x, y] as const);
const shoulder = Object.freeze([cell(62, 15), cell(62, 16), cell(62, 17)]);
const rejoin = Object.freeze([cell(61, 15), cell(61, 17)]);
// An audit case, not a tile mutation or a command to close anything.
const assumedNorthCut = Object.freeze([cell(59, 16), cell(60, 16), cell(61, 16)]);
const returnViaShoulder = Object.freeze([
  WIND_CLOUD_W8, cell(70, 10), cell(60, 10), cell(60, 15),
  shoulder[0], shoulder[2], cell(60, 17), cell(60, 20), WINDPASS_NODES.upper,
]);

export const W8_RETREAT_SHOULDER_STUDY = Object.freeze({
  sourceMapVersion: 'crimson-windpass-w8-passage@1',
  mapVersion: 'crimson-windpass-w8-guarded-return-study@1',
  shoulder, rejoin, assumedNorthCut, returnViaShoulder,
  transportAuthorized: false as const,
});

const ground = WIND_CLOUD_GRATE_TILES.open;
const rock = WIND_CLOUD_GRATE_TILES.closed;
const fields = ['elev', 'base', 'floor', 'obj', 'wire', 'meta'] as const;

export function buildW8RetreatShoulderStudy() {
  const s = W8_RETREAT_SHOULDER_STUDY;
  const base = buildWindCloudPassageScene();
  if (WIND_CLOUD_PASSAGE_MAP !== s.sourceMapVersion ||
      base.width !== 80 || base.height !== 64 || base.engineSize !== 80 ||
      base.tiles.length !== 80 * 80) {
    throw new Error('W8 retreat source changed');
  }

  const index = ([x, y]: Cell) => {
    if (x < 1 || y < 1 || x >= base.width - 1 || y >= base.height - 1) {
      throw new Error(`W8 study cell outside authored bounds: ${x},${y}`);
    }
    return y * base.engineSize + x;
  };
  const expect = (at: Cell, wanted: Tile): number => {
    const i = index(at);
    const old = base.tiles[i];
    if (!old || fields.some(k => old[k] !== wanted[k])) {
      throw new Error(`W8 study source tile changed at ${at.join(',')}`);
    }
    return i;
  };

  const grate = WIND_CLOUD_GRATE.cells;
  if (grate.length !== 3 || !grate.every(([x, y], i) => x === 65 && y === 19 + i)) {
    throw new Error('W8 short grate moved');
  }
  for (const at of grate) expect(at, rock);
  expect(WINDPASS_NODES.closedBridge, rock);
  expect(WINDPASS_NODES.closedShrine, rock);
  for (const site of Object.values(WIND_CLOUD_SITES)) {
    expect(site.at, { ...ground, obj: site.obj });
  }

  // The shoulder may touch only the old shelter lane on its west.
  for (let y = 15; y <= 17; y++) expect(cell(61, y), ground);
  for (let y = 14; y <= 18; y++) expect(cell(63, y), rock);
  expect(cell(62, 14), rock);
  expect(cell(62, 18), rock);
  const changed = new Set(s.shoulder.map(at => expect(at, rock)));
  const blocked = new Set(s.assumedNorthCut.map(at => expect(at, ground)));
  if (changed.size !== 3) throw new Error('W8 shoulder footprint changed');

  // Check each cardinal cell of the proposed retreat against its source tile.
  // A shoulder cell must still be original rock until the copy is painted.
  let edges = 0;
  for (let i = 1; i < s.returnViaShoulder.length; i++) {
    const [x, y] = s.returnViaShoulder[i - 1]!;
    const [tx, ty] = s.returnViaShoulder[i]!;
    const dx = tx - x, dy = ty - y;
    if (dx !== 0 && dy !== 0) throw new Error('W8 retreat needs cardinal bends');
    const length = Math.abs(dx) + Math.abs(dy);
    edges += length;
    for (let d = 0; d <= length; d++) {
      const at = cell(x + d * Math.sign(dx), y + d * Math.sign(dy));
      const j = index(at);
      if (blocked.has(j)) throw new Error('W8 retreat reuses the assumed cut');
      expect(at, changed.has(j) ? rock : ground);
    }
  }
  if (edges !== 29) throw new Error('W8 retreat length changed');

  const tiles = base.tiles.slice();
  for (const i of changed) tiles[i] = ground;
  return Object.freeze({
    ...base, sourceMapVersion: s.sourceMapVersion, mapVersion: s.mapVersion,
    tiles: Object.freeze(tiles), geometry: s, transportAuthorized: false as const,
  });
}
