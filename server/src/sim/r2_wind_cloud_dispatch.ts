import { isProxy } from 'node:util/types';
import { createCrimsonWindpassPreview, createCrimsonWindpassW8Practice, type WindpassCalibrator, type WindpassSeat } from './r2_crimson_windpass_preview.ts';
import { createCloudDockPractice, type CloudDockKit, type CloudDockSeat } from './r2_cloud_cable_isles_preview.ts';
import { WINDPASS_CONTENT, WINDPASS_MAP, WINDPASS_SHIFT_MARKS } from '../world/chapters/crimson_windpass_scene.ts';
import { CLOUD_DOCK_CONTENT, CLOUD_DOCK_MAP } from '../world/chapters/cloud_cable_isles_scene.ts';
import { WIND_CLOUD_PASSAGE_MAP } from '../world/chapters/wind_cloud_passage_scene.ts';

export const WIND_CLOUD_REHEARSAL = 'crimson-windpass:cloud-dispatch-rehearsal';
export interface WindCloudDispatchOptions {
  readonly mode: 'in-process-wind-cloud-dispatch';
  readonly backend: 'memory';
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
export interface WindCloudWalkedInstallOptions extends Omit<WindCloudDispatchOptions, 'mode'> {
  readonly mode: 'in-process-wind-cloud-walked-dispatch@1';
  readonly windMap: typeof WIND_CLOUD_PASSAGE_MAP;
  readonly cloudMap: typeof CLOUD_DOCK_MAP;
}
const docketTag = Symbol('wind-cloud-docket'), replyTag = Symbol('wind-cloud-reply');
const receiptTag = Symbol('wind-cloud-receipt');
export interface WindCloudDocket { readonly [docketTag]: true }
export interface WindCloudReply { readonly [replyTag]: true }
export interface WindCloudReceipt { readonly [receiptTag]: true }
export type WindCloudSignedKitReturn = Readonly<{ action: 'return-signed-kit'; kit: CloudDockKit }>;
type TeachingLine = Readonly<{ lower: string; upper: string }>;
interface Delivery {
  readonly kit: CloudDockKit;
  readonly docket: WindCloudDocket;
  reply: WindCloudReply | null;
  sheltered: boolean;
}
interface Member {
  line: TeachingLine | null;
  delivery: Delivery | null;
  receipt: WindCloudReceipt | null;
}
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

function isSignedKitReturn(input: unknown, kit: CloudDockKit): boolean {
  // The visit guard already ran; do not execute accessors or Proxy traps
  // while interpreting a command that could reenter and change that visit.
  if (input === null || typeof input !== 'object' || isProxy(input)) return false;
  try {
    const keys = Reflect.ownKeys(input);
    if (keys.length !== 2 || !keys.includes('action') || !keys.includes('kit')) return false;
    const action = Object.getOwnPropertyDescriptor(input, 'action');
    const handle = Object.getOwnPropertyDescriptor(input, 'kit');
    return !!action && Object.hasOwn(action, 'value') && action.value === 'return-signed-kit' &&
      !!handle && Object.hasOwn(handle, 'value') && handle.value === kit;
  } catch {
    return false;
  }
}

/** Joins two separately walked dry scenes, not a route, clock or actual signal.
 * Only the owned fixture code may advance either end; raw rehearsal receipts
 * and caller-supplied site/actor claims are never inputs to the bridge. */
export function createWindCloudDispatch(o: WindCloudDispatchOptions) {
  const keys = ['mode', 'backend', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
  if (!o || typeof o !== 'object' || Object.keys(o).length !== keys.length || !keys.every(k => Object.hasOwn(o, k)) ||
      o.mode !== 'in-process-wind-cloud-dispatch' || o.backend !== 'memory' || !Array.isArray(o.authorizedActors)) {
    throw new Error('Explicit isolated Windpass–Cloud scope required');
  }
  const scope = identity(o);
  const wind = createCrimsonWindpassPreview({mode:'in-process-crimson-windpass', backend:'memory',
    ...scope, contentKey:WINDPASS_CONTENT, mapVersion:WINDPASS_MAP});
  return assembleDispatch(o.mode, scope, wind);
}

/** Trusted installation seam for one route. Same #765 proof owners and Cloud
 * engine; no requests can supply a view, parcel proof, identity or position. */
export function installWindCloudWalkedDispatch(o: WindCloudWalkedInstallOptions) {
  const keys = ['mode', 'backend', 'worldSaveId', 'saveEpoch', 'authorizedActors', 'windMap', 'cloudMap'];
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== keys.length || !keys.every(k => Object.hasOwn(o, k)) ||
      o.mode !== 'in-process-wind-cloud-walked-dispatch@1' || o.backend !== 'memory' || !Array.isArray(o.authorizedActors) ||
      o.windMap !== WIND_CLOUD_PASSAGE_MAP || o.cloudMap !== CLOUD_DOCK_MAP) throw Error('Explicit walked dispatch scope required');
  const scope = identity(o);
  const {practice, verifyOwnW8, verifyOwnWindDesk} = createCrimsonWindpassW8Practice({
    mode:'in-process-crimson-windpass-w8@1', backend:'memory', ...scope, contentKey:WINDPASS_CONTENT, mapVersion:o.windMap,
  });
  return Object.freeze({ relay:assembleDispatch(o.mode, scope, practice), verifyOwnW8, verifyOwnWindDesk });
}

function identity(o: WindCloudDispatchOptions | WindCloudWalkedInstallOptions) {
  const {worldSaveId,saveEpoch} = o, authorizedActors = Array.from(o.authorizedActors);
  return {worldSaveId,saveEpoch,authorizedActors};
}
type ActualWind = ReturnType<typeof createCrimsonWindpassPreview> | ReturnType<typeof createCrimsonWindpassW8Practice>['practice'];
function assembleDispatch<Mode extends string, Wind extends ActualWind>(mode:Mode, scope:ReturnType<typeof identity>, wind:Wind) {
  const {worldSaveId,saveEpoch,authorizedActors} = scope;
  const cloud = createCloudDockPractice({mode:'in-process-cloud-cable-isles', backend:'memory',
    worldSaveId, saveEpoch, authorizedActors, contentKey:CLOUD_DOCK_CONTENT, mapVersion:CLOUD_DOCK_MAP, entry:'windEntry'});
  const byActor = new Map<string, Member>(), windMembers = new Map<WindpassSeat, Member>();
  for (const { actor, seat } of wind.seats) {
    const member: Member = {line:null, delivery:null, receipt:null};
    byActor.set(actor, member);
    windMembers.set(seat, member);
  }
  const cloudMembers = new Map(cloud.seats.map(({actor, seat}) => [seat, byActor.get(actor)!] as const));
  const {signShiftRehearsal, readShiftRehearsal: _unpairedWind, ...windWalk} = wind;
  const {verifyCheckedDock, checkShelteredReturn, returnKit, returnSignedKit, signRehearsal,
    readRehearsal: _unpairedCloud, ...cloudWalk} = cloud;
  const receiptResult = (receipt: WindCloudReceipt) =>
    ({ status:'private-dispatch-rehearsal' as const, key:WIND_CLOUD_REHEARSAL, receipt });
  return Object.freeze({
    scope: Object.freeze({worldSaveId, saveEpoch, mode}),
    wind: Object.freeze(windWalk), cloud: Object.freeze(cloudWalk),
    fileAtWindDesk(seat: WindpassSeat, hold: WindpassCalibrator) {
      const member = windMembers.get(seat);
      if (!member) return deny('foreign-seat');
      const result = signShiftRehearsal(seat, hold);
      if (result.status !== 'private-shift-rehearsal') return result;
      // Signs only after actual independent observations, calibration and return.
      // Just the authored teaching glyphs survive this boundary, not a time reading.
      member.line ??= Object.freeze({lower:WINDPASS_SHIFT_MARKS.lower.motif, upper:WINDPASS_SHIFT_MARKS.upper.motif});
      return {status:'wind-teaching-note-filed' as const};
    },
    collectAtWindward(seat: CloudDockSeat, kit: CloudDockKit) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      if (!member.line) return deny('no-own-wind-note');
      if (member.receipt) return deny('already-signed');
      const end = verifyCheckedDock(seat, kit, 'windDock');
      if (end.status !== 'verified-checked-dock') return end;
      member.delivery ??= {kit, docket:Object.freeze({[docketTag]:true as const}), reply:null, sheltered:false};
      if (member.delivery.kit !== kit) return deny('stale-kit');
      return {status:'docket-collected' as const, docket:member.delivery.docket, line:{...member.line}};
    },
    inspectAtLeeward(seat: CloudDockSeat, kit: CloudDockKit, docket: WindCloudDocket, lower: string, upper: string) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      const d = member.delivery;
      if (!d || d.docket !== docket || d.kit !== kit || !member.line || member.receipt) return deny('stale-docket');
      const end = verifyCheckedDock(seat, kit, 'leeDock');
      if (end.status !== 'verified-checked-dock') return end;
      if (lower !== member.line.lower || upper !== member.line.upper) return deny('mismatched-note');
      d.reply ??= Object.freeze({[replyTag]:true as const});
      return {status:'docket-matched-at-leeward' as const, reply:d.reply};
    },
    verifyShelteredLeg(seat: CloudDockSeat, kit: CloudDockKit, reply: WindCloudReply) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      const d = member.delivery;
      if (!d || d.kit !== kit || d.reply === null || d.reply !== reply || member.receipt) return deny('stale-reply');
      const result = checkShelteredReturn(seat, kit);
      if (result.status === 'sheltered-marker-checked') d.sheltered = true;
      return result;
    },
    cancelAtWindward(seat: CloudDockSeat, input: CloudDockKit | WindCloudSignedKitReturn) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      const d = member.delivery;
      if (arguments.length === 2 && member.receipt && d && d.reply && d.sheltered && isSignedKitReturn(input, d.kit)) {
        // Leave the signed docket and original reply readable; this is not a cancellation.
        return returnSignedKit(seat, d.kit);
      }
      // The old native return compares the opaque handle by identity, never shape.
      const returned = returnKit(seat, input as CloudDockKit);
      if (returned.status === 'kit-returned') member.delivery = null;
      return returned;
    },
    signAtWindward(seat: CloudDockSeat, kit: CloudDockKit, reply: WindCloudReply) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      const d = member.delivery;
      if (!d || d.kit !== kit || d.reply === null || d.reply !== reply) return deny('stale-reply');
      if (!d.sheltered) return deny('missing-sheltered-leg');
      const result = signRehearsal(seat, kit);
      if (result.status !== 'private-two-dock-rehearsal') return result;
      member.receipt ??= Object.freeze({[receiptTag]:true as const});
      return receiptResult(member.receipt);
    },
    readReceipt(seat: CloudDockSeat, receipt: WindCloudReceipt) {
      const member = cloudMembers.get(seat);
      if (!member) return deny('foreign-seat');
      return member.receipt !== null && member.receipt === receipt ? receiptResult(member.receipt) : deny('stale-receipt');
    },
  });
}
