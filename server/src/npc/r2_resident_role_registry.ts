// Server-authored service locations. A roleKey is neither a person nor a quest credential.
import { DAWN_TOWN_NODES, DAWN_TOWN_SITES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_BAY_WORKSHOP_BOARD } from '../world/chapters/creek_bay_terrain.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../world/chapters/creek_bay_hydraulics.ts';

import { R2_PRODUCTION_REGION_KEYS, type R2ProductionRegion } from '../world/r2_production_regions.ts';

export const R2_RESIDENT_REGIONS=R2_PRODUCTION_REGION_KEYS;
export type R2ResidentRegion=R2ProductionRegion;
export type R2ResidentRoleKey = `${R2ResidentRegion}:${string}`;
type Cell = readonly [number, number];

export interface R2ResidentRolePlan {
  readonly roleKey: R2ResidentRoleKey;
  /** Contact record's existing regional key, e.g. workshop-guide. */
  readonly roleId: string;
  readonly regionKey: R2ResidentRegion;
  readonly mapVersion: string;
  readonly anchorId: string;
  readonly at: Cell;
  /** Optional published guide, never a substitute turn-in or reward vendor. */
  readonly board: Readonly<{ id: string; at: Cell; obj: number }> | null;
  readonly fixed: readonly Readonly<{ stepKey: string; boardGuidance: boolean }>[];
}
export const isR2ResidentToken = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/.test(v);
const isCell = (v: Cell) => v.length === 2 && v.every(n => Number.isSafeInteger(n) && n >= 0);

function plan(r: R2ResidentRolePlan): R2ResidentRolePlan {
  const { roleKey, regionKey, roleId, mapVersion, anchorId, at, board, fixed } = r;
  if (!R2_RESIDENT_REGIONS.includes(regionKey) || !isR2ResidentToken(roleId) || roleId.includes(':') ||
    roleKey !== `${regionKey}:${roleId}` || !isR2ResidentToken(roleKey) || !isR2ResidentToken(mapVersion) ||
    !isR2ResidentToken(anchorId) || !isCell(at) || fixed.length === 0 ||
    new Set(fixed.map(s => s.stepKey)).size !== fixed.length ||
    fixed.some(s => !isR2ResidentToken(s.stepKey) || !s.stepKey.startsWith(regionKey + ':') ||
      typeof s.boardGuidance !== 'boolean' || (s.boardGuidance && !board)) ||
    (board && (!isR2ResidentToken(board.id) || !isCell(board.at) || !Number.isSafeInteger(board.obj) || board.obj <= 0)))
    throw Error('Invalid R2 resident role plan');
  const pin = (p: Cell): Cell => Object.freeze([p[0], p[1]] as const);
  return Object.freeze({ roleKey, regionKey, roleId, mapVersion, anchorId, at: pin(at),
    board: board ? Object.freeze({ id: board.id, at: pin(board.at), obj: board.obj }) : null,
    fixed: Object.freeze(fixed.map(s => Object.freeze({ stepKey: s.stepKey, boardGuidance: s.boardGuidance }))) });
}

const creekWorkshop = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === 'workshop')!;
const dawnBoard = DAWN_TOWN_SITES.returnBoard;
export const R2_LOWLANDS_RESIDENT_ROLES = Object.freeze([
  plan({
    roleKey: 'dawn-town:dawn-council-guide', roleId: 'dawn-council-guide', regionKey: 'dawn-town',
    mapVersion: DAWN_TOWN_VERSION, anchorId: 'fountain', at: DAWN_TOWN_NODES.fountain,
    board: { id: 'dawn-return-board', at: dawnBoard.at, obj: dawnBoard.obj },
    fixed: [{ stepKey: 'dawn-town:empty-bucket', boardGuidance: true }],
  }),
  plan({
    roleKey: 'creek-bay:workshop-guide', roleId: CREEK_BAY_WORKSHOP_BOARD.roleId, regionKey: 'creek-bay',
    mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION, anchorId: creekWorkshop.id, at: creekWorkshop.at,
    board: { id: CREEK_BAY_WORKSHOP_BOARD.id, at: CREEK_BAY_WORKSHOP_BOARD.at, obj: CREEK_BAY_WORKSHOP_BOARD.obj },
    fixed: [{ stepKey: 'creek-bay:prepare-a-route', boardGuidance: true }],
  }),
]);

/** Only server content authors add plans. Other regions are intentionally unassigned.
 * The formal assembly also checks each installed plan against its registered live map. */
export function createR2ResidentRoleRegistry(additional: readonly R2ResidentRolePlan[] = []) {
  const roles = [...R2_LOWLANDS_RESIDENT_ROLES, ...additional.map(plan)];
  const byKey = new Map<R2ResidentRoleKey, R2ResidentRolePlan>();
  for (const r of roles) {
    if (byKey.has(r.roleKey)) throw Error('Duplicate R2 resident role');
    byKey.set(r.roleKey, r);
  }
  return Object.freeze({
    role: (key: R2ResidentRoleKey) => byKey.get(key) ?? null,
  });
}
