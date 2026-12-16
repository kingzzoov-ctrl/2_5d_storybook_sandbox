import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createWindCloudDispatch, type WindCloudDispatchOptions } from '../server/src/sim/r2_wind_cloud_dispatch.ts';
import { type WindpassSeat } from '../server/src/sim/r2_crimson_windpass_preview.ts';
import { type CloudDockSeat } from '../server/src/sim/r2_cloud_cable_isles_preview.ts';
import { CLOUD_DOCK_NODES as cn, CLOUD_DOCK_ROADS as cr } from '../server/src/world/chapters/cloud_cable_isles_scene.ts';
import { WINDPASS_NODES as wn, WINDPASS_ROADS as wr } from '../server/src/world/chapters/crimson_windpass_scene.ts';

const options: WindCloudDispatchOptions = {
  mode:'in-process-wind-cloud-dispatch', backend:'memory', worldSaveId:'wind-cloud-study',
  saveEpoch:'test-epoch', authorizedActors:['lead','late'],
};
type Study = ReturnType<typeof createWindCloudDispatch>;
type Cell = readonly [number,number];
type Pos = {x:number; y:number};
type Course<S> = {
  view(seat:S): {status:'view'; position: Pos | null} | {status:'denied'};
  move(seat:S,dx:number,dy:number): {status:'moved'|'blocked'; position:Pos | null} | {status:'denied'};
};
const deny = <R extends string>(reason:R) => ({status:'denied' as const, reason});
const back = (path: readonly Cell[]) => [...path].reverse();

function walk<S>(p:Course<S>,s:S,...path:Cell[]) {
  const v=p.view(s);
  if (v.status!=='view' || !v.position) throw new Error('No authorized body');
  let {x,y}=v.position;
  for (const [cx,cy] of path) {
    const tx=cx+0.5, ty=cy+0.5;
    let limit=400;
    while (x!==tx || y!==ty) {
      if (!limit--) throw new Error('Safe route did not arrive');
      const dx=Math.sign(tx-x)*Math.min(0.25,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(0.25,Math.abs(ty-y));
      const step=p.move(s,dx,dy);
      if (step.status!=='moved' || !step.position) throw new Error('Physical path blocked at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
function fileWind(p:Study,s:WindpassSeat) {
  walk(p.wind,s,...wr.creek);
  const borrowed=p.wind.borrowCalibrator(s);
  if (borrowed.status!=='borrowed-for-rehearsal') throw new Error('No authorized Wind kit');
  const hold=borrowed.hold;
  eq(p.fileAtWindDesk(s,hold),deny('incomplete-rehearsal'));
  walk(p.wind,s,...wr.lower);
  eq(p.wind.readMarker(s,hold,'lower').status,'observed-shape-and-text');
  eq(p.wind.calibrate(s,hold,'lower','double-point').status,'locally-aligned');
  walk(p.wind,s,...back(wr.lower),...wr.bath,...wr.exterior);
  eq(p.wind.readMarker(s,hold,'upper').status,'observed-shape-and-text');
  eq(p.wind.calibrate(s,hold,'upper','triple-circle').status,'locally-aligned');
  walk(p.wind,s,[39,20],wn.exterior);
  eq(p.wind.confirmExteriorReturn(s,hold).status,'exterior-confirmed');
  eq(p.fileAtWindDesk(s,hold),deny('out-of-reach'));
  walk(p.wind,s,[39,38],wn.bath,...back(wr.bath));
  eq(p.fileAtWindDesk(s,{...hold}),deny('stale-calibrator'));
  eq(p.fileAtWindDesk(s,hold),{status:'wind-teaching-note-filed'});
}
function cloudKit(p:Study,s:CloudDockSeat) {
  walk(p.cloud,s,...cr.windEntry);
  const result=p.cloud.checkout(s);
  if (result.status!=='empty-practice-checkout') throw new Error('No authorized Cloud kit');
  return result.kit;
}

test('FND765-1 actual verified marks at both ends carry an own private docket through the required guarded return', () => {
  const p=createWindCloudDispatch(options), w=p.wind.seats[0]!.seat, s=p.cloud.seats[0]!.seat, b=p.cloud.seats[1]!.seat;
  const kit=cloudKit(p,s), other=cloudKit(p,b);
  eq(p.collectAtWindward(s,kit),deny('no-own-wind-note'));
  fileWind(p,w);
  eq(p.collectAtWindward(b,other),deny('no-own-wind-note'));
  eq(p.collectAtWindward(s,kit),deny('not-checked'));
  eq(p.cloud.observeDock(s,kit,'windDock').status,'observed-posted-indicator');
  eq(p.cloud.checkDock(s,kit,'windDock','fan-arrow').status,'local-empty-check');
  const collected=p.collectAtWindward(s,kit);
  if (collected.status!=='docket-collected') throw new Error('Own Wind note did not reach checked windward desk');
  eq(collected.line,{lower:'double-point',upper:'triple-circle'});
  const retry=p.collectAtWindward(s,kit);
  ok(retry.status==='docket-collected' && retry.docket===collected.docket);
  const d=collected.docket;
  eq(p.inspectAtLeeward(b,other,d,'double-point','triple-circle'),deny('stale-docket'));
  eq(p.inspectAtLeeward(s,kit,d,'double-point','triple-circle'),deny('out-of-reach'));
  walk(p.cloud,s,...cr.guardedBackbone);
  eq(p.inspectAtLeeward(s,kit,d,'double-point','triple-circle'),deny('not-checked'));
  eq(p.cloud.observeDock(s,kit,'leeDock').status,'observed-posted-indicator');
  eq(p.cloud.checkDock(s,kit,'leeDock','stone-square').status,'local-empty-check');
  eq(p.inspectAtLeeward(s,kit,{...d},'double-point','triple-circle'),deny('stale-docket'));
  Reflect.set(collected.line,'lower','bad');
  eq(p.inspectAtLeeward(s,kit,d,collected.line.lower,collected.line.upper),deny('mismatched-note'));
  eq(p.inspectAtLeeward(s,kit,d,'triple-circle','double-point'),deny('mismatched-note'));
  const matched=p.inspectAtLeeward(s,kit,d,'double-point','triple-circle');
  if (matched.status!=='docket-matched-at-leeward') throw new Error('Own note did not match opposite dock');
  eq(p.signAtWindward(s,kit,matched.reply),deny('missing-sheltered-leg'));
  eq(p.verifyShelteredLeg(s,kit,matched.reply),deny('out-of-reach'));
  walk(p.cloud,s,[48,29],cn.returnBay);
  eq(p.verifyShelteredLeg(s,kit,{...matched.reply}),deny('stale-reply'));
  eq(p.verifyShelteredLeg(s,kit,matched.reply).status,'sheltered-marker-checked');
  eq(p.signAtWindward(s,kit,matched.reply),deny('out-of-reach'));
  walk(p.cloud,s,[12,29],cn.windDock);
  const signed=p.signAtWindward(s,kit,matched.reply);
  if (signed.status!=='private-dispatch-rehearsal') throw new Error('No actual windward receipt');
  eq(signed.key,'crimson-windpass:cloud-dispatch-rehearsal');
  const repeated=p.signAtWindward(s,kit,matched.reply);
  ok(repeated.status==='private-dispatch-rehearsal' && repeated.receipt===signed.receipt);
  eq(p.readReceipt(b,signed.receipt),deny('stale-receipt'));
  const outside=createWindCloudDispatch({...options,saveEpoch:'other'});
  eq(outside.readReceipt(outside.cloud.seats[0]!.seat,signed.receipt),deny('stale-receipt'));
  for (const name of ['signRehearsal','readRehearsal','verifyCheckedDock','checkShelteredReturn','returnKit']) ok(!Object.hasOwn(p.cloud,name));
  for (const name of ['signShiftRehearsal','readShiftRehearsal','transport','clock','unlock']) ok(!Object.hasOwn(p.wind,name));
});

test('FND765-2 checked dock behind a real wall and reissued kit cannot reuse prior stages or receipts', () => {
  const p=createWindCloudDispatch(options), w=p.wind.seats[0]!.seat, s=p.cloud.seats[0]!.seat;
  fileWind(p,w);
  const kit=cloudKit(p,s);
  eq(p.cloud.observeDock(s,kit,'windDock').status,'observed-posted-indicator');
  eq(p.cloud.checkDock(s,kit,'windDock','fan-arrow').status,'local-empty-check');
  walk(p.cloud,s,[11,14],[11,13]);
  eq(p.collectAtWindward(s,kit),deny('out-of-reach'));
  walk(p.cloud,s,[11,14],cn.windDock);
  const old=p.collectAtWindward(s,kit);
  if (old.status!=='docket-collected') throw new Error('No clear-location pickup');
  eq(p.cancelAtWindward(s,kit).status,'kit-returned');
  const later=p.cloud.checkout(s);
  if (later.status!=='empty-practice-checkout') throw new Error('No new kit');
  ok(later.kit!==kit);
  eq(p.collectAtWindward(s,kit),deny('stale-kit'));
  eq(p.collectAtWindward(s,later.kit),deny('not-checked'));
  eq(p.inspectAtLeeward(s,later.kit,old.docket,'double-point','triple-circle'),deny('stale-docket'));
});

test('FND765-3 null before Leeward matching is not an authoritative reply even after both checks', () => {
  const p=createWindCloudDispatch(options), w=p.wind.seats[0]!.seat, s=p.cloud.seats[0]!.seat;
  fileWind(p,w);
  const kit=cloudKit(p,s);
  eq(p.cloud.observeDock(s,kit,'windDock').status,'observed-posted-indicator');
  eq(p.cloud.checkDock(s,kit,'windDock','fan-arrow').status,'local-empty-check');
  eq(p.collectAtWindward(s,kit).status,'docket-collected');
  walk(p.cloud,s,...cr.guardedBackbone);
  eq(p.cloud.observeDock(s,kit,'leeDock').status,'observed-posted-indicator');
  eq(p.cloud.checkDock(s,kit,'leeDock','stone-square').status,'local-empty-check');
  walk(p.cloud,s,[48,29],cn.returnBay);
  eq(Reflect.apply(p.verifyShelteredLeg,p,[s,kit,null]),deny('stale-reply'));
  walk(p.cloud,s,[12,29],cn.windDock);
  eq(Reflect.apply(p.signAtWindward,p,[s,kit,null]),deny('stale-reply'));
  const view=p.cloud.view(s);
  ok(view.status==='view' && !view.receiptSigned);
});

report('WS-FND-765');
