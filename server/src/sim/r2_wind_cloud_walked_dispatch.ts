import { CLOUD_DOCK_NODES } from '../world/chapters/cloud_cable_isles_scene.ts';
import { type WindpassCalibrator, type WindpassSeat } from './r2_crimson_windpass_preview.ts';
import { type CloudDockKit, type CloudDockSeat } from './r2_cloud_cable_isles_preview.ts';
import {
  installWindCloudWalkedDispatch, WIND_CLOUD_REHEARSAL, type WindCloudReceipt, type WindCloudReply,
  type WindCloudWalkedInstallOptions,
} from './r2_wind_cloud_dispatch.ts';

export type WindCloudWalkedDispatchOptions = WindCloudWalkedInstallOptions;
type Land = 'wind' | 'cloud';
const deny = <R extends string>(reason: R) => ({status:'denied' as const, reason});
type Landing = Readonly<{status:'arrived'; land:Land}>;
type GateFailure = ReturnType<typeof deny<'no-own-w8' | 'no-own-cloud-entry'>>;
type Crossing = Readonly<{
  cross(): Landing | GateFailure | ReturnType<typeof deny<'retired-visit' | 'cancelled'>>;
  cancel(): {status:'cancelled'} | ReturnType<typeof deny<'retired-visit' | 'already-crossed'>>;
}>;
type DeskReply = Readonly<{
  status: 'own-return-letter-filed';
  key: typeof WIND_CLOUD_REHEARSAL;
  receipt: WindCloudReceipt;
  line: string;
}>;
const returnLine = '回信留在本人的值班页：迎风认扇旗，背风认石锚。不用拨成同一个时刻，也能认出谁该回铃。';
const tooFar = (dx:number,dy:number) =>
  !Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx,dy) > .25;

/** Explicit in-memory chapter, built around the actual Wind and Cloud actors
 * already owned by one #765 installation. One local visit is controllable at
 * a time; the installer chooses a member capability, never a network seat.
 * There is no additional WorldSim, map source, transport or reward. */
export function createWindCloudWalkedDispatch(o: WindCloudWalkedDispatchOptions) {
  const install = installWindCloudWalkedDispatch(o), relay = install.relay;
  const cloudByActor = new Map(relay.cloud.seats.map(({ actor, seat }) => [actor, seat] as const));
  if (relay.wind.seats.length !== cloudByActor.size) throw Error('Different dispatch actor rosters');

  function register(windSeat: WindpassSeat, cloudSeat: CloudDockSeat) {
    let active: Land = 'wind', serial = 0, locked: Crossing | null = null;
    let windFiled = false, outgoingCrossed = false;
    let signed: WindCloudReceipt | null = null, returned: WindCloudReceipt | null = null, filed: DeskReply | null = null;
    const atActive = (land: Land, revision: number) => active === land && serial === revision;
    const stopped = (land: Land, revision: number) =>
      !atActive(land,revision) ? deny('retired-visit') : locked ? deny('crossing-pending') : null;
    function physicalGate(): GateFailure | null {
      if (install.verifyOwnW8(windSeat).status !== 'own-dry-w8') return deny('no-own-w8');
      // This is the installed #753 authoritative view for this exact occupant,
      // not a caller's point. That scene is the fixed dry windEntry variant,
      // with no action that changes its map. Its initial roster offsets are
      // at most a quarter-cell on each axis inside the same landing tile.
      const frame = relay.cloud.view(cloudSeat), [x,y] = CLOUD_DOCK_NODES.windEntry;
      if (frame.status !== 'view' || !frame.position || frame.position.z !== 0 ||
          !Number.isFinite(frame.position.x) || !Number.isFinite(frame.position.y) ||
          Math.abs(frame.position.x - x - .5) > .25 || Math.abs(frame.position.y - y - .5) > .25)
        return deny('no-own-cloud-entry');
      return null;
    }
    function prepare(land: Land, revision: number) {
      const refusal = stopped(land,revision) ?? physicalGate();
      if (refusal) return refusal;
      let done: Landing | 'cancelled' | null = null;
      const crossing: Crossing = Object.freeze({
        cross() {
          if (done === 'cancelled') return deny('cancelled');
          if (done) return done; // old reply only; no change to the current visit
          if (locked !== crossing || !atActive(land,revision)) return deny('retired-visit');
          const refusal = physicalGate(); if (refusal) return refusal;
          if (land === 'wind' && windFiled) outgoingCrossed = true;
          if (land === 'cloud' && signed) returned = signed;
          active = land === 'wind' ? 'cloud' : 'wind';
          serial++; locked = null; visit = makeVisit(active,serial);
          done = Object.freeze({status:'arrived',land:active});
          return done;
        },
        cancel() {
          if (done === 'cancelled') return {status:'cancelled' as const};
          if (done) return deny('already-crossed');
          if (locked !== crossing || !atActive(land,revision)) return deny('retired-visit');
          locked = null; done = 'cancelled';
          return {status:'cancelled' as const};
        },
      });
      locked = crossing;
      return {status:'crossing-prepared' as const, crossing};
    }
    function makeVisit(land: Land, revision: number) {
      const owner = () => stopped(land,revision);
      if (land === 'wind') {
        const w = relay.wind;
        const act = <Args extends unknown[], Result>(fn:(seat:WindpassSeat,...args:Args)=>Result) =>
          (...args:Args) => owner() ?? fn(windSeat,...args);
        return Object.freeze({
          land, prepareCrossing:() => prepare(land,revision),
          view:() => !atActive(land,revision) ? deny('retired-visit') : w.view(windSeat),
          move(dx:number,dy:number) {
            return owner() ?? (tooFar(dx,dy) ? deny('invalid-step') : w.move(windSeat,dx,dy));
          },
          borrowCalibrator:act(w.borrowCalibrator), readMarker:act(w.readMarker), calibrate:act(w.calibrate),
          confirmExteriorReturn:act(w.confirmExteriorReturn), returnUnusedCalibrator:act(w.returnUnusedCalibrator),
          fileOutgoing(hold:WindpassCalibrator) {
            const refusal = owner(); if (refusal) return refusal;
            const res = relay.fileAtWindDesk(windSeat,hold);
            if (res.status === 'wind-teaching-note-filed') windFiled = true;
            return res;
          },
          fileReturnedReply() {
            const refusal = owner(); if (refusal) return refusal;
            if (install.verifyOwnWindDesk(windSeat).status !== 'own-wind-desk') return deny('out-of-reach');
            if (!returned) return deny('no-own-return-letter');
            // The dormant seat is used only to re-read its own original
            // signed result, never to move or perform another Cloud action.
            const res = relay.readReceipt(cloudSeat,returned);
            if (res.status !== 'private-dispatch-rehearsal') return res;
            return filed ??= Object.freeze({
              status:'own-return-letter-filed', key:WIND_CLOUD_REHEARSAL, receipt:res.receipt, line:returnLine,
            } satisfies DeskReply);
          },
        });
      }
      const c = relay.cloud;
      const act = <Args extends unknown[], Result>(fn:(seat:CloudDockSeat,...args:Args)=>Result) =>
        (...args:Args) => owner() ?? fn(cloudSeat,...args);
      return Object.freeze({
        land, prepareCrossing:() => prepare(land,revision),
        view:() => !atActive(land,revision) ? deny('retired-visit') : c.view(cloudSeat),
        move(dx:number,dy:number) {
          return owner() ?? (tooFar(dx,dy) ? deny('invalid-step') : c.move(cloudSeat,dx,dy));
        },
        checkout:act(c.checkout), observeDock:act(c.observeDock), checkDock:act(c.checkDock),
        collectAtWindward(kit:CloudDockKit) {
          const refusal = owner(); if (refusal) return refusal;
          if (!outgoingCrossed) return deny('no-own-wind-note');
          return relay.collectAtWindward(cloudSeat,kit);
        },
        inspectAtLeeward:act(relay.inspectAtLeeward), verifyShelteredLeg:act(relay.verifyShelteredLeg),
        cancelAtWindward:act(relay.cancelAtWindward),
        signAtWindward(kit:CloudDockKit,reply:WindCloudReply) {
          const refusal = owner(); if (refusal) return refusal;
          const res = relay.signAtWindward(cloudSeat,kit,reply);
          if (res.status === 'private-dispatch-rehearsal') signed = res.receipt;
          return res;
        },
        readOwnDispatch:act(relay.readReceipt),
      });
    }
    let visit = makeVisit(active,serial);
    return Object.freeze({
      current:() => visit,
      journal:() => ({windFiled,outgoingCrossed,replySigned:signed!==null,replyAcrossW8:returned!==null,atWindDesk:filed}),
    });
  }

  const members = Object.freeze(relay.wind.seats.map(({actor,seat}) => {
    const cloudSeat = cloudByActor.get(actor);
    if (!cloudSeat) throw Error('Missing matching Cloud body');
    return Object.freeze({actor,local:register(seat,cloudSeat)});
  }));
  return Object.freeze({members});
}
