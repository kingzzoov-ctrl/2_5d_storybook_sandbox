/** Pure original Cloud diagram. This file never imports a selected World,
 * DB, Room, actor, transport or composition service. Authored plausibility is
 * not a live or historical person's receipt. */
import { BaseFluid, CHUNK_SIZE, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import {
  buildCloudCableIslesScene, CLOUD_DOCK_CHAPTER, CLOUD_DOCK_CONTENT, CLOUD_DOCK_MAP,
  CLOUD_DOCK_NODES, CLOUD_DOCK_SITES, CLOUD_WIND_SCREEN,
} from './chapters/cloud_cable_isles_scene.ts';
import { losBlocked } from './vision.ts';

export const CLOUD_OWN_WORLD_SIDE = 64, CLOUD_OWN_WORLD_HEIGHT = 40, CLOUD_OWN_WORLD_SEED = 753;
export const CLOUD_OWN_WORLD_PAGE_AXIS = 4, CLOUD_OWN_WORLD_PAGES = 16;
export const CLOUD_OWN_WORLD_FALLBACK_BIOME = 'MEADOW', CLOUD_OWN_WORLD_LOCAL_BIOME = 'SKYSEA';
export const CLOUD_OWN_EMPTY_KIT_ROOM_PREFIX = 'r2:cloud-empty-kit-own:';
export const CLOUD_OWN_EMPTY_KIT_MAP = CLOUD_DOCK_MAP;
export const CLOUD_OWN_EMPTY_KIT_CHAPTER = CLOUD_DOCK_CHAPTER;
export const CLOUD_OWN_EMPTY_KIT_SITES = CLOUD_DOCK_SITES;
export const CLOUD_OWN_EMPTY_KIT_LANDING = Object.freeze({
  x: CLOUD_DOCK_NODES.windEntry[0] + 0.5,
  y: CLOUD_DOCK_NODES.windEntry[1] + 0.5,
  z: 0 as const,
});

export type CloudOwnEmptyKitSite = keyof typeof CLOUD_DOCK_SITES;
export type CloudOwnEmptyKitSiteMarker = readonly [x: number, y: number, packedWord: number, roof: 0];
export type CloudOwnEmptyKitFoot = readonly [x: number, y: number, z: 0];
type PackedReader = (x: number, y: number) => number | null;
type Layout = Readonly<{
  map: typeof CLOUD_DOCK_MAP;
  content: typeof CLOUD_DOCK_CONTENT;
  packedAt: PackedReader;
  mapRows: readonly string[];
}>;

const SIDE = CLOUD_OWN_WORLD_SIDE, HEIGHT = CLOUD_OWN_WORLD_HEIGHT, REACH = 2.35;
const inRect = (x: number, y: number, h: number) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIDE && y < h;
export const originalCloudOwnEmptyKitEngineCell = (x: number, y: number) => inRect(x, y, SIDE);
export const originalCloudOwnEmptyKitLogicalCell = (x: number, y: number) => inRect(x, y, HEIGHT);
export function isOriginalCloudOwnEmptyKitRoomId(v: unknown): v is string {
  return typeof v === 'string' && /^r2:cloud-empty-kit-own:[A-Za-z0-9._-]{1,88}$/.exec(v)?.[0] === v;
}
export function isOriginalCloudOwnEmptyKitSite(v: unknown): v is CloudOwnEmptyKitSite {
  return v === 'windDock' || v === 'leeDock' || v === 'returnBay';
}

function dry(word: number | null, center: boolean): boolean {
  if (word === null) return false;
  const { elev, base, floor, obj } = unpackTile(word);
  return elev === Elevation.GROUND && base === BaseFluid.GRASS && floor === 2 &&
    (center ? obj === 0 : !isSolidObj(obj));
}

let cached: Layout | undefined;
export function originalCloudOwnEmptyKitLayout(): Layout {
  if (cached) return cached;
  const source = buildCloudCableIslesScene();
  if (source.width !== SIDE || source.height !== HEIGHT || source.engineSize !== SIDE ||
      source.tiles.length !== SIDE * SIDE || CHUNK_SIZE * CLOUD_OWN_WORLD_PAGE_AXIS !== SIDE ||
      CLOUD_DOCK_MAP !== 'cloud-cable-isles-two-dock-study@1' ||
      CLOUD_DOCK_CONTENT !== 'storybook-r2-preview@1' || CLOUD_DOCK_CHAPTER !== 'cloud-cable-isles' ||
      CLOUD_OWN_EMPTY_KIT_LANDING.x !== 6.5 || CLOUD_OWN_EMPTY_KIT_LANDING.y !== 14.5) {
    throw Error('Changed original Cloud empty-kit authored layout');
  }
  const packed = source.tiles.map(t => packTile(t));
  const packedAt: PackedReader = (x, y) => originalCloudOwnEmptyKitEngineCell(x, y) ? (packed[y * SIDE + x] ?? null) : null;
  const wind = CLOUD_DOCK_SITES.windDock, lee = CLOUD_DOCK_SITES.leeDock, bay = CLOUD_DOCK_SITES.returnBay;
  if (wind.anchor !== 'windDock' || wind.obj !== 516 || wind.at[0] !== 13 || wind.at[1] !== 13 ||
      lee.anchor !== 'leeDock' || lee.obj !== 516 || lee.at[0] !== 49 || lee.at[1] !== 23 ||
      bay.anchor !== 'returnBay' || bay.obj !== 522 || bay.at[0] !== 34 || bay.at[1] !== 30 ||
      packedAt(...wind.at) !== 0x02040085 || packedAt(...lee.at) !== 0x02040085 ||
      packedAt(...bay.at) !== 0x020a0085 || packedAt(...CLOUD_DOCK_NODES.windEntry) !== 0x85 ||
      packedAt(...CLOUD_WIND_SCREEN) !== 0x015f0011 ||
      packedAt(...CLOUD_DOCK_NODES.closedDescent) !== 0x015f0011 ||
      packedAt(...CLOUD_DOCK_NODES.closedWhale) !== 0x015f0011 ||
      packedAt(51, 22) !== 0x015f0011 || packedAt(51, 26) !== 0x015f0011 ||
      !packed.slice(SIDE * HEIGHT).every(word => word === 0x015f0011)) {
    throw Error('Changed original Cloud authored fixture or sealed cell');
  }
  const mapRows = Array.from({ length: HEIGHT }, (_, y) =>
    Array.from({ length: SIDE }, (_, x) => dry(packedAt(x, y), true) ? 'D' : 'R').join(''));
  // The rows are a center-cell illustration, not swept-body path authority.
  cached = Object.freeze({ map: CLOUD_DOCK_MAP, content: CLOUD_DOCK_CONTENT, packedAt,
    mapRows: Object.freeze(mapRows) });
  return cached;
}

export function originalCloudOwnEmptyKitMapRows(): readonly string[] {
  return originalCloudOwnEmptyKitLayout().mapRows;
}

/** Old dry center plus the true player's full circular footprint. The
 * injected reader is either a pure authored image or a separately qualified
 * genuine current image, never a runtime permission by itself. */
export function originalCloudOwnEmptyKitDryCircle(
    x: number, y: number, z: number, radius: number, readWord: PackedReader): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || z !== 0 || radius !== RADIUS_PLAYER ||
      !originalCloudOwnEmptyKitLogicalCell(Math.floor(x), Math.floor(y)) ||
      !dry(readWord(Math.floor(x), Math.floor(y)), true)) return false;
  for (let cy = Math.floor(y - radius); cy <= Math.floor(y + radius); cy += 1) {
    for (let cx = Math.floor(x - radius); cx <= Math.floor(x + radius); cx += 1) {
      const nx = Math.min(Math.max(x, cx), cx + 1), ny = Math.min(Math.max(y, cy), cy + 1);
      if (Math.hypot(x - nx, y - ny) >= radius) continue;
      if (!originalCloudOwnEmptyKitLogicalCell(cx, cy) || !dry(readWord(cx, cy), false)) return false;
    }
  }
  return true;
}

/** Old named anchor/range and LOS, with the exact authenticated endpoint
 * exception only. No literal position alone can create a site proof. */
export function originalCloudOwnEmptyKitWithinStation(
    site: CloudOwnEmptyKitSite, x: number, y: number, readWord: PackedReader): boolean {
  if (!isOriginalCloudOwnEmptyKitSite(site) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const px = Math.floor(x), py = Math.floor(y), { anchor, at: [mx, my], obj } = CLOUD_DOCK_SITES[site];
  const [ax, ay] = CLOUD_DOCK_NODES[anchor];
  if (!originalCloudOwnEmptyKitLogicalCell(px, py) || Math.abs(px - ax) > 2 || Math.abs(py - ay) > 2 ||
      !dry(readWord(px, py), true) || Math.hypot(x - mx - 0.5, y - my - 0.5) > REACH) return false;
  const target = readWord(mx, my);
  if (target === null || target !== originalCloudOwnEmptyKitLayout().packedAt(mx, my) ||
      unpackTile(target).obj !== obj) return false;
  return !losBlocked(x, y, mx + 0.5, my + 0.5, (cx, cy) => {
    if (cx === mx && cy === my) return false;
    if (!originalCloudOwnEmptyKitLogicalCell(cx, cy)) return true;
    const word = readWord(cx, cy);
    return word === null || isSolidObj(unpackTile(word).obj);
  });
}

/** Historical journal validation must also prove the authentic sealed
 * actor/operation elsewhere. This only excludes physically impossible data. */
export function matchesOriginalCloudOwnEmptyKitSiteEvidence(
    site: unknown, foot: unknown, marker: unknown): boolean {
  if (!isOriginalCloudOwnEmptyKitSite(site) || !Array.isArray(foot) || foot.length !== 3 ||
      !Array.isArray(marker) || marker.length !== 4) return false;
  const [mx, my] = CLOUD_DOCK_SITES[site].at;
  const { packedAt } = originalCloudOwnEmptyKitLayout();
  const [x, y, z] = foot;
  return marker[0] === mx && marker[1] === my && marker[2] === packedAt(mx, my) && marker[3] === 0 &&
    typeof x === 'number' && typeof y === 'number' && z === 0 &&
    originalCloudOwnEmptyKitDryCircle(x, y, z, RADIUS_PLAYER, packedAt) &&
    originalCloudOwnEmptyKitWithinStation(site, x, y, packedAt);
}
