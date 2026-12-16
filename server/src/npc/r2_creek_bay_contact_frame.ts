/**
 * R2 Creek Bay: project the first authored workshop shift, not an NPC
 * spawner, scheduler, or authorizer. The in-process host must supply the
 * current clock and a coherent observation of its own resident, body,
 * and terrain. No legacy roster, client command, or guessed position.
 */
import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import type { R2NpcContactPerson, R2NpcContactSnapshot } from './r2_role_contact.ts';

export const R2_CREEK_BAY_ASHUN_ID = 'r2-creek-bay-ashun';
const APRON_RADIUS = 2;

/** Canonical, immutable chapter configuration, injected by the WorldSim host.
 * Keep the NPC dependency arrow out of world generation. No request fields here.
 */
export interface R2CreekBayWorkshopBinding {
  readonly chapter: 'creek-bay';
  readonly contentKey: string;
  readonly mapVersion: string;
  readonly anchorId: 'workshop';
  readonly standAt: readonly [number, number];
  readonly board: {
    readonly id: 'workshop-board';
    readonly roleId: 'workshop-guide';
    readonly anchor: 'workshop';
    readonly at: readonly [number, number];
    readonly obj: number;
  };
}

export interface R2CreekBayContactFrame {
  readonly contentKey: string;
  readonly mapVersion: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  /** Preview/process identity; another instance may have the same save key. */
  readonly instanceId: string;
  readonly frame: number;
  readonly publicRev: number;
}

type DaySegment = 'morning' | 'day' | 'dusk' | 'night';
type Stage = R2NpcContactPerson['stage'];

export interface R2CreekBayClock extends R2CreekBayContactFrame {
  readonly segment: DaySegment;
}

interface BodyRead {
  readonly personId: string;
  /** Authoritative R2 engine world coordinates, not v1 wire-grid offsets. */
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  /** Read under that body from the same engine frame, not a planned destination. */
  readonly ground: {
    readonly at: readonly [number, number];
    readonly tile: Pick<TileFields, 'elev' | 'base' | 'obj'>;
  };
}

interface PublishedBoardRead {
  readonly id: string;
  readonly at: readonly [number, number];
  readonly observedObjectId: number;
  /** An actually public, currently reachable board, independent of the incumbent. */
  readonly accessible: boolean;
}

export interface R2CreekBayContactObservation {
  readonly capture: R2CreekBayContactFrame;
  readonly appointments: readonly { readonly roleId: string; readonly personId: string }[];
  readonly residents: readonly { readonly personId: string; readonly stage: Stage; readonly alive: boolean }[];
  readonly bodies: readonly BodyRead[];
  readonly workshopSafeForDuty: boolean;
  readonly publishedBoard: PublishedBoardRead | null;
}

type WorkshopDuty =
  | 'on-duty' | 'vacant' | 'unrecognized-holder' | 'missing-resident' | 'ineligible-stage'
  | 'off-shift' | 'unsafe-post' | 'missing-body' | 'off-post';
type Rejection = 'invalid-context' | 'foreign-frame' | 'stale-frame' | 'ambiguous-record';

export type R2CreekBayContactProjection =
  | { readonly status: 'rejected'; readonly reason: Rejection }
  | { readonly status: 'projected'; readonly frame: number; readonly publicRev: number;
      readonly duty: WorkshopDuty; readonly snapshot: R2NpcContactSnapshot };

const validId = (s: string): boolean => typeof s === 'string' && s.length > 0 && s === s.trim();
const validRevision = (v: number): boolean => Number.isSafeInteger(v) && v >= 0;
const validSegment = (s: DaySegment): boolean => s === 'morning' || s === 'day' || s === 'dusk' || s === 'night';
const validStage = (s: Stage): boolean => s === 'CHILD' || s === 'TEEN' || s === 'ADULT' || s === 'RETIRED';
const sameDomain = (a: R2CreekBayContactFrame, b: R2CreekBayContactFrame): boolean =>
  a.contentKey === b.contentKey && a.mapVersion === b.mapVersion && a.worldSaveId === b.worldSaveId
  && a.saveEpoch === b.saveEpoch && a.instanceId === b.instanceId;

const validCell = (at: readonly [number, number]): boolean => at.length === 2 && at.every(validRevision);

function validBinding(binding: R2CreekBayWorkshopBinding): boolean {
  const { board, standAt } = binding;
  return binding.chapter === 'creek-bay' && binding.contentKey === 'storybook-r2-preview@1'
    && binding.mapVersion === 'creek-bay-graybox@1' && binding.anchorId === 'workshop'
    && board.id === 'workshop-board' && board.roleId === 'workshop-guide' && board.anchor === binding.anchorId
    && validCell(standAt) && validCell(board.at) && validRevision(board.obj) && board.obj > 0
    && Math.hypot(standAt[0] - board.at[0], standAt[1] - board.at[1]) <= 2.5;
}

function onWorkshopApron(body: BodyRead, standAt: readonly [number, number]): boolean {
  const { x, y, z } = body.position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || z !== 0) return false;
  const wx = Math.floor(x), wy = Math.floor(y);
  return Math.abs(wx - standAt[0]) <= APRON_RADIUS && Math.abs(wy - standAt[1]) <= APRON_RADIUS
    && body.ground.at[0] === wx && body.ground.at[1] === wy
    && body.ground.tile.elev === Elevation.GROUND && body.ground.tile.base === BaseFluid.GRASS && body.ground.tile.obj === 0;
}

function visibleBoard(read: PublishedBoardRead | null, board: R2CreekBayWorkshopBinding['board']): string | null {
  return read && read.id === board.id && read.at[0] === board.at[0] && read.at[1] === board.at[1]
    && read.observedObjectId === board.obj && read.accessible === true ? board.id : null;
}

/** Output feeds resolveR2NpcContact; it never carries private positions or grants. */
export function projectR2CreekBayWorkshopContact(
  clock: R2CreekBayClock, binding: R2CreekBayWorkshopBinding, read: R2CreekBayContactObservation,
): R2CreekBayContactProjection {
  const reject = (reason: Rejection): R2CreekBayContactProjection => ({ status: 'rejected', reason });
  if (!validBinding(binding) || clock.contentKey !== binding.contentKey || clock.mapVersion !== binding.mapVersion
    || !validId(clock.worldSaveId) || !validId(clock.saveEpoch) || !validId(clock.instanceId)
    || !validRevision(clock.frame) || !validRevision(clock.publicRev) || !validSegment(clock.segment)) {
    return reject('invalid-context');
  }
  if (!sameDomain(clock, read.capture)) return reject('foreign-frame');
  if (clock.frame !== read.capture.frame || clock.publicRev !== read.capture.publicRev) return reject('stale-frame');

  const { board, standAt } = binding;
  const seats = read.appointments.filter((entry) => entry.roleId === board.roleId);
  const residents = read.residents.filter((entry) => entry.personId === R2_CREEK_BAY_ASHUN_ID);
  const bodies = read.bodies.filter((entry) => entry.personId === R2_CREEK_BAY_ASHUN_ID);
  if (seats.length > 1 || residents.length > 1 || bodies.length > 1) return reject('ambiguous-record');
  const incumbent = seats[0]?.personId;
  const resident = residents[0];
  const body = bodies[0];
  if (resident && (!validStage(resident.stage) || typeof resident.alive !== 'boolean')) return reject('invalid-context');

  let duty: WorkshopDuty;
  if (incumbent === undefined) duty = 'vacant';
  else if (incumbent !== R2_CREEK_BAY_ASHUN_ID) duty = 'unrecognized-holder';
  else if (!resident || !resident.alive) duty = 'missing-resident';
  else if (resident.stage !== 'ADULT') duty = 'ineligible-stage';
  // The published chapter describes Ah-Sun's early shift. Do not infer
  // work, relocation or a whole clock policy from the other segments.
  else if (clock.segment !== 'morning') duty = 'off-shift';
  else if (read.workshopSafeForDuty !== true) duty = 'unsafe-post';
  else if (!body) duty = 'missing-body';
  else if (!onWorkshopApron(body, standAt)) duty = 'off-post';
  else duty = 'on-duty';

  return {
    status: 'projected', frame: clock.frame, publicRev: clock.publicRev, duty,
    snapshot: {
      people: resident?.alive ? [{
        personId: R2_CREEK_BAY_ASHUN_ID, displayName: '阿榫', stage: resident.stage,
        publicAnchorId: duty === 'on-duty' ? board.anchor : null,
      }] : [],
      seats: [{
        roleId: board.roleId, actingPersonId: incumbent === R2_CREEK_BAY_ASHUN_ID ? incumbent : null,
        publishedBoardId: visibleBoard(read.publishedBoard, board),
      }],
    },
  };
}
