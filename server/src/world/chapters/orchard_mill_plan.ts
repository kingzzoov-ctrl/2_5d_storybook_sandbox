import { ITEM_BY_ID } from '../../../../shared/constants/items.ts';
import { BaseFluid, Elevation } from '../../../../shared/types/tile.ts';
import {
  buildOrchardValleyScene, ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES,
  type OrchardCell,
} from './orchard_valley_scene.ts';

export const ORCHARD_FIXED_MILLS_VERSION = 'orchard-valley-fixed-mills@1';
const s = ORCHARD_SITES, n = ORCHARD_NODES;
const stations = Object.freeze({
  westMill: Object.freeze({
    key: 'westMill', machine: s.westMill, scaleKey: 'westScale', scale: s.westScale,
    stand: n.west, portion: 'west',
  } as const),
  eastMill: Object.freeze({
    key: 'eastMill', machine: s.eastMill, scaleKey: 'eastScale', scale: s.eastScale,
    stand: n.east, portion: 'east',
  } as const),
});
export type OrchardFixedMillKey = keyof typeof stations;
const denied = <T extends string>(reason: T) => ({ status: 'denied' as const, reason });

/** Author layout only. No live room, water, occupancy, machinery or receipt. */
export function planOrchardFixedMills(mapVersion: unknown) {
  if (mapVersion !== ORCHARD_MAP) return denied('wrong-orchard-map');
  const item = ITEM_BY_ID.get(163);
  const input = item?.recipe;
  const out = item?.output ?? 1;
  if (!item || item.station !== 509 || !input || !Object.hasOwn(input, 123) ||
      Object.keys(input).length !== 1 || input[123] !== 2 ||
      (item.recipeAnyTag?.length ?? 0) !== 0 || out !== 1) {
    return denied('first-mill-recipe-mismatch');
  }

  try {
    const scene = buildOrchardValleyScene();
    const seen = new Set<number>();
    function fits([x, y]: OrchardCell, obj: number) {
      if (!Number.isInteger(x) || !Number.isInteger(y) ||
          x < 0 || y < 0 || x >= scene.width || y >= scene.height) return false;
      const i = y * scene.engineSize + x;
      if (seen.has(i)) return false;
      seen.add(i);
      const tile = scene.tiles[i];
      return !!tile && tile.elev === Elevation.GROUND && tile.base === BaseFluid.GRASS &&
        tile.floor === 2 && tile.obj === obj;
    }
    for (const slot of Object.values(stations)) {
      const { machine, scale, stand, portion } = slot;
      if (machine.anchor !== portion || scale.anchor !== portion ||
          machine.obj !== item.station || scale.obj !== 516 ||
          !fits(machine.at, machine.obj) || !fits(scale.at, scale.obj) || !fits(stand, 0)) {
        return denied('fixed-mill-layout-mismatch');
      }
    }
  } catch {
    return denied('authored-mill-layout-unavailable');
  }

  return Object.freeze({
    status: 'authored-layout-only' as const,
    region: ORCHARD_CHAPTER, mapVersion: ORCHARD_MAP, version: ORCHARD_FIXED_MILLS_VERSION,
    recipe: Object.freeze({
      input: Object.freeze({ itemId: 123 as const, count: input[123] }),
      output: Object.freeze({ itemId: 163 as const, count: out }),
    }),
    at(key: unknown) {
      return key === 'westMill' || key === 'eastMill' ? stations[key] : null;
    },
  });
}
