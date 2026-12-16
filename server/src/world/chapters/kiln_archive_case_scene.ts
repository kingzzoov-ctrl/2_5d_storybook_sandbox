import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { ARCHIVE_NODES, buildClockworkArchiveScene } from './clockwork_archive_scene.ts';
import { KILN_NODES, type KilnCell } from './night_kiln_scene.ts';
import { buildNightKilnShiftStoryScene } from './night_kiln_shift_story_scene.ts';

export const KILN_ARCHIVE_K9_MAP = 'night-kiln-k9-walking-study@1';
export const KILN_ARCHIVE_FOYER_MAP = 'clockwork-archive-case-opening@1';
export const ARCHIVE_FIRST_CASE = 'clockwork-archive:open-a-case';
const cell = (x: number, y: number): KilnCell => Object.freeze([x, y]);
const site = (anchor: KilnCell, at: KilnCell, obj: number) => Object.freeze({ anchor, at, obj });
export const KILN_ARCHIVE_WALK = Object.freeze([
  KILN_NODES.archive, cell(75, 23), cell(81, 23), cell(81, 19), KILN_NODES.closedForecourt,
]);
export const KILN_ARCHIVE_EXIT = site(KILN_NODES.closedForecourt, cell(85, 18), 516);
export const CASE_SITES = Object.freeze({
  petition: site(ARCHIVE_NODES.foyer, cell(17, 19), 516),
  roster: site(ARCHIVE_NODES.roster, cell(23, 13), 516),
  returns: site(ARCHIVE_NODES.relief, cell(23, 27), 516),
});
export type ArchiveLead = 'roster' | 'returns';

export const CASE_NOTICE = Object.freeze({
  title: '钟只记得今天',
  signedBy: '档案席·公示页',
  line: '墙上四地的牌都盖成清晨。哪怕你没带证词，也可以开一份调查，沿原货道返回。',
});
// Two different originals kept by Clockwork workplaces. Neither is a copy of
// the Night Kiln manual or of Salt Tide's beacon log, or proof a service works now.
export const CASE_ORIGINALS = Object.freeze({
  roster: Object.freeze({
    source: 'old-roster-office/dispatch-stamping-book@1', label: '北阅览台·出班盖印原簿',
    excerpt: '井口、陆岬、甜炉、石桥四列，原各留一空格等回铃。最后一页四格皆被填作「清晨」。',
    next: '到夜窑问：确认上一班有人返回以后，才交班的空格是谁划掉的？',
  }),
  returns: Object.freeze({
    source: 'relief-post/rejected-reply-slip@1', label: '南歇脚台·退信簿原条',
    excerpt: '回信落到柜里，收件时格却被合上；退件理由写着「不在同一个清晨」。',
    next: '到潮盐海隘找独立的出信和收信记录，分清没发信，还是发了却不让回。',
  }),
} satisfies Readonly<Record<ArchiveLead, Readonly<{source: string; label: string; excerpt: string; next: string}>>>);

const kilnFloor: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 2, obj: 0, wire: 0, meta: 0,
});

export function buildKilnArchiveWalkScene() {
  const old = buildNightKilnShiftStoryScene(), tiles = old.tiles.slice();
  const k = (x: number, y: number) => y * old.engineSize + x;
  const [ex, ey] = KILN_ARCHIVE_EXIT.anchor;
  if (tiles[k(ex, ey)]?.obj !== 351) throw new Error('Night Kiln K9 was not a closed exit');
  const center = new Set<number>();
  function paint(x: number, y: number) {
    center.add(k(x, y));
    for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
      if (xx < 74 || xx > 87 || yy < 18 || yy > 24) throw new Error('K9 walk exceeds authored apron');
      const i = k(xx, yy), f = tiles[i];
      if (f?.obj === 351 && f.floor === 0 && f.base === BaseFluid.ROCK) tiles[i] = kilnFloor;
      else if (!f || f.obj !== 0 || f.floor !== 2 || f.base !== BaseFluid.ROCK) {
        throw new Error('K9 walk would displace a Night Kiln work fixture');
      }
    }
  }
  // Segment K6→(75,23) uses the existing Night Kiln east-return floor verbatim.
  let [x, y] = KILN_ARCHIVE_WALK[1]!;
  paint(x, y);
  for (const [tx, ty] of KILN_ARCHIVE_WALK.slice(2)) {
    if (x !== tx && y !== ty) throw new Error('K9 walk requires explicit bends');
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x); y += Math.sign(ty - y); paint(x, y);
    }
  }
  const i = k(...KILN_ARCHIVE_EXIT.at);
  if (tiles[i] !== kilnFloor || center.has(i)) throw new Error('Missing posted exit alcove');
  tiles[i] = Object.freeze({ ...kilnFloor, obj: KILN_ARCHIVE_EXIT.obj });
  return Object.freeze({ ...old, mapVersion: KILN_ARCHIVE_K9_MAP, tiles: Object.freeze(tiles) });
}

export function buildArchiveOpeningScene() {
  const old = buildClockworkArchiveScene(), tiles = old.tiles.slice();
  for (const { at: [x, y], obj } of Object.values(CASE_SITES)) {
    const i = y * old.engineSize + x, f = tiles[i];
    if (f?.elev !== Elevation.GROUND || f.base !== BaseFluid.GRASS || f.floor !== 2 || f.obj !== 0)
      throw new Error('Missing dry case alcove, cannot place original');
    tiles[i] = Object.freeze({ ...f, obj });
  }
  if (tiles[ARCHIVE_NODES.closedDial[1] * old.engineSize + ARCHIVE_NODES.closedDial[0]]?.obj !== 351)
    throw new Error('First case cannot open the Clockwork dial');
  return Object.freeze({ ...old, mapVersion: KILN_ARCHIVE_FOYER_MAP, tiles: Object.freeze(tiles) });
}
