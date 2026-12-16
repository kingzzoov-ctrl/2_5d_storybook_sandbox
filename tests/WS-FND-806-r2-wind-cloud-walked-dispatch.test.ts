import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createWindCloudWalkedDispatch, type WindCloudWalkedDispatchOptions } from '../server/src/sim/r2_wind_cloud_walked_dispatch.ts';
import { createWindCloudDispatch, WIND_CLOUD_REHEARSAL } from '../server/src/sim/r2_wind_cloud_dispatch.ts';
import {
  WINDPASS_MAP, WINDPASS_NODES as wn, WINDPASS_ROADS as wr, type WindpassCell,
} from '../server/src/world/chapters/crimson_windpass_scene.ts';
import {
  CLOUD_DOCK_MAP, CLOUD_DOCK_NODES as cn, CLOUD_DOCK_ROADS as cr, CLOUD_DOCK_SITES as cs,
} from '../server/src/world/chapters/cloud_cable_isles_scene.ts';
import {
  WIND_CLOUD_GRATE, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_PATHS as passage,
} from '../server/src/world/chapters/wind_cloud_passage_scene.ts';

const opts:WindCloudWalkedDispatchOptions = {
  mode:'in-process-wind-cloud-walked-dispatch@1', backend:'memory', worldSaveId:'wind-walked-806',
  saveEpoch:'own-e1', windMap:WIND_CLOUD_PASSAGE_MAP, cloudMap:CLOUD_DOCK_MAP, authorizedActors:['first','late'],
};
type Local = ReturnType<typeof createWindCloudWalkedDispatch>['members'][number]['local'];
type Visit = ReturnType<Local['current']>;
type Wind = Extract<Visit,{land:'wind'}>;
type Cloud = Extract<Visit,{land:'cloud'}>;
type Walker = {
  view(): {status:string; position?:{x:number;y:number;z:number}|null};
  move(dx:number,dy:number): {status:string};
};
const back = (p:readonly WindpassCell[]) => [...p].reverse();
const deny = <R extends string>(reason:R) => ({status:'denied' as const,reason});
function present(v:Walker) {
  const p = v.view(); if (p.status !== 'view' || !p.position) throw Error('No active authorized body');
  return p.position;
}
function walk(v:Walker,...path:WindpassCell[]) {
  for (const [gx,gy] of path) {
    const tx=gx+.5, ty=gy+.5;
    for (let i=0;i<240;i++) {
      const {x,y}=present(v);
      if (x===tx && y===ty) break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)), dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      const r=v.move(dx,dy);
      if (r.status!=='moved') throw Error('Actual route blocked: '+[x,y]+' toward '+[tx,ty]+' '+r.status);
    }
    eq(present(v),{x:tx,y:ty,z:0});
  }
}
function onWind(m:Local):Wind { const v=m.current(); if(v.land!=='wind')throw Error('No current Wind');return v; }
function onCloud(m:Local):Cloud { const v=m.current(); if(v.land!=='cloud')throw Error('No current Cloud');return v; }
function prepare(v:Visit) {
  const p=v.prepareCrossing();
  if(p.status!=='crossing-prepared')throw Error('Missing physical crossing: '+p.reason);
  return p.crossing;
}
function cross(v:Visit,to:Visit['land']) {
  const p=prepare(v);eq(p.cross(),{status:'arrived',land:to});return p;
}
function shelf(v:Wind) { walk(v,...wr.creek); }
function shelteredW8(v:Wind) { walk(v,...wr.bath,...wr.exterior.slice(1),...passage.shelter.slice(1)); }
function home(v:Wind) { walk(v,...back(passage.shelter).slice(1),...back(wr.exterior).slice(1),...back(wr.bath).slice(1)); }
function fileWind(v:Wind) {
  const b=v.borrowCalibrator();
  if(b.status!=='borrowed-for-rehearsal')throw Error('No own loan at Wind desk');
  const hold=b.hold;
  eq(v.fileOutgoing(hold),deny('incomplete-rehearsal'));
  walk(v,...wr.lower);
  eq(v.readMarker(hold,'lower').status,'observed-shape-and-text');
  eq(v.calibrate(hold,'lower','double-point').status,'locally-aligned');
  walk(v,...back(wr.lower),...wr.bath.slice(1),...wr.exterior.slice(1));
  eq(v.readMarker(hold,'upper').status,'observed-shape-and-text');
  eq(v.calibrate(hold,'upper','double-point'),deny('wrong-shape'));
  eq(v.calibrate(hold,'upper','triple-circle').status,'locally-aligned');
  walk(v,[39,20],wn.exterior);
  eq(v.confirmExteriorReturn(hold).status,'exterior-confirmed');
  eq(v.fileOutgoing(hold),deny('out-of-reach'));
  walk(v,[39,38],wn.bath,...back(wr.bath).slice(1));
  eq(v.fileOutgoing({...hold}),deny('stale-calibrator'));
  eq(v.fileOutgoing(hold).status,'wind-teaching-note-filed');
}
function kitAtWindward(v:Cloud) {
  walk(v,...cr.windEntry);
  const k=v.checkout();
  if(k.status!=='empty-practice-checkout')throw Error('No own Cloud practice kit');
  eq(v.observeDock(k.kit,'windDock').status,'observed-posted-indicator');
  eq(v.checkDock(k.kit,'windDock','fan-arrow').status,'local-empty-check');
  return k.kit;
}
function cloudBack(v:Cloud) { walk(v,...back(cr.windEntry)); }
const empty = {windFiled:false,outgoingCrossed:false,replySigned:false,replyAcrossW8:false,atWindDesk:null};

test('FND806-1 authored Wind letter and actual Cloud reply cross the permanent real trail; the final desk requires an actual second walk',()=>{
  const r=createWindCloudWalkedDispatch(opts), a=r.members[0]!.local, late=r.members[1]!.local;
  const w=onWind(a), b=onWind(late);
  eq(w.prepareCrossing(),deny('no-own-w8'));
  eq(w.move(0,50),deny('invalid-step'));
  shelf(w); eq(w.fileReturnedReply(),deny('no-own-return-letter'));
  fileWind(w);
  eq(a.journal(),{...empty,windFiled:true});
  walk(w,...wr.bath,...wr.exterior.slice(1),[64,20]);
  let closed=false;
  for(let i=0;i<5;i++) { const r=w.move(.25,0); if(r.status==='blocked')closed=true; }
  ok(closed && present(w).x < WIND_CLOUD_GRATE.x);
  walk(w,[60,20],...passage.shelter.slice(2));
  const stop=prepare(w);
  eq(w.move(0,-.25),deny('crossing-pending'));
  eq(b.move(0,.25).status,'moved'); // independent later actor isn't held
  eq(stop.cancel(),{status:'cancelled'});
  eq(stop.cross(),deny('cancelled'));
  eq(a.journal().outgoingCrossed,false);
  const departed=cross(w,'cloud');
  eq(w.fileReturnedReply(),deny('retired-visit'));
  eq(a.journal().outgoingCrossed,true);
  const c=onCloud(a);
  const kit=kitAtWindward(c);
  eq(c.prepareCrossing(),deny('no-own-cloud-entry'));
  const req=c.collectAtWindward(kit);
  if(req.status!=='docket-collected')throw Error('Own physically carried first message missing');
  eq(req.line,{lower:'double-point',upper:'triple-circle'});
  eq(c.inspectAtLeeward(kit,req.docket,'double-point','triple-circle'),deny('out-of-reach'));
  walk(c,...cr.guardedBackbone);
  eq(c.inspectAtLeeward(kit,req.docket,'double-point','triple-circle'),deny('not-checked'));
  eq(c.observeDock(kit,'leeDock').status,'observed-posted-indicator');
  eq(c.checkDock(kit,'leeDock','stone-square').status,'local-empty-check');
  eq(c.inspectAtLeeward(kit,{...req.docket},'double-point','triple-circle'),deny('stale-docket'));
  eq(c.inspectAtLeeward(kit,req.docket,'triple-circle','double-point'),deny('mismatched-note'));
  const backLetter=c.inspectAtLeeward(kit,req.docket,'double-point','triple-circle');
  if(backLetter.status!=='docket-matched-at-leeward')throw Error('Own true second message missing');
  eq(c.signAtWindward(kit,backLetter.reply),deny('missing-sheltered-leg'));
  walk(c,[48,29],cn.returnBay);
  const [lx,ly]=cs.returnBay.at;
  walk(c,[lx,ly-1],[lx,ly],[lx,ly-1],cn.returnBay); // original soft lamp never pins the real visitor
  eq(c.verifyShelteredLeg(kit,backLetter.reply).status,'sheltered-marker-checked');
  walk(c,[12,29],cn.windDock);
  eq(c.signAtWindward(kit,{...backLetter.reply}),deny('stale-reply'));
  const signed=c.signAtWindward(kit,backLetter.reply);
  if(signed.status!=='private-dispatch-rehearsal')throw Error('Reply lacks original Cloud receipt');
  ok(a.journal().replySigned && !a.journal().replyAcrossW8 && a.journal().atWindDesk===null);
  eq(late.journal(),empty);
  cloudBack(c);
  const p=prepare(c);
  eq(p.cancel(),{status:'cancelled'});
  eq(p.cross(),deny('cancelled'));
  eq(a.journal().replyAcrossW8,false);
  cross(c,'wind');
  eq(c.readOwnDispatch(signed.receipt),deny('retired-visit'));
  eq(departed.cross(),{status:'arrived',land:'cloud'});
  const w2=onWind(a);
  eq(present(w2),{x:70.5,y:13.5,z:0});
  eq(w2.fileReturnedReply(),deny('out-of-reach'));
  home(w2);
  const reply=w2.fileReturnedReply();
  if(reply.status!=='own-return-letter-filed')throw Error('Missing returned paper after real desk approach');
  eq(reply.key,WIND_CLOUD_REHEARSAL);
  ok(reply.receipt===signed.receipt && reply.line.includes('回信') && w2.fileReturnedReply()===reply);
  eq(a.journal().atWindDesk,reply);
  eq(late.journal(),empty);
});

test('FND806-2 no one inherits another player’s letters; late visitor can finish after keeping their own partial Cloud notes',()=>{
  const r=createWindCloudWalkedDispatch(opts), a=r.members[0]!.local, b=r.members[1]!.local;
  const wa=onWind(a), wb=onWind(b);
  shelf(wa); fileWind(wa); shelteredW8(wa); cross(wa,'cloud');
  const ca=onCloud(a), ka=kitAtWindward(ca), da=ca.collectAtWindward(ka);
  if(da.status!=='docket-collected')throw Error('First actor not prepared');
  walk(ca,...cr.guardedBackbone);
  eq(ca.observeDock(ka,'leeDock').status,'observed-posted-indicator');
  eq(ca.checkDock(ka,'leeDock','stone-square').status,'local-empty-check');
  const ra=ca.inspectAtLeeward(ka,da.docket,'double-point','triple-circle');
  if(ra.status!=='docket-matched-at-leeward')throw Error('First actor reply missing');

  shelf(wb); shelteredW8(wb); cross(wb,'cloud'); // actual second landing starts at the installed seat offset
  const cb=onCloud(b), kb=kitAtWindward(cb);
  eq(cb.collectAtWindward(kb),deny('no-own-wind-note'));
  walk(cb,...cr.guardedBackbone);
  eq(cb.observeDock(kb,'leeDock').status,'observed-posted-indicator');
  eq(cb.checkDock(kb,'leeDock','stone-square').status,'local-empty-check');
  eq(cb.inspectAtLeeward(kb,da.docket,'double-point','triple-circle'),deny('stale-docket'));
  eq(cb.verifyShelteredLeg(kb,ra.reply),deny('stale-reply'));
  walk(cb,...back(cr.shelteredWalk)); cloudBack(cb); cross(cb,'wind');
  const wb2=onWind(b); home(wb2);
  eq(wb2.fileReturnedReply(),deny('no-own-return-letter'));
  fileWind(wb2); shelteredW8(wb2); cross(wb2,'cloud');
  const cb2=onCloud(b); walk(cb2,...cr.windEntry);
  const own=cb2.collectAtWindward(kb); // checked docks kept on their actual Cloud actor
  if(own.status!=='docket-collected')throw Error('Late owner lost their own work');
  ok(own.docket!==da.docket);
  walk(cb2,...cr.guardedBackbone);
  const rb=cb2.inspectAtLeeward(kb,own.docket,'double-point','triple-circle');
  if(rb.status!=='docket-matched-at-leeward')throw Error('Missing late owner reply');
  ok(rb.reply!==ra.reply);
  walk(cb2,[48,29],cn.returnBay);
  eq(cb2.verifyShelteredLeg(kb,rb.reply).status,'sheltered-marker-checked');
  walk(cb2,[12,29],cn.windDock);
  const signed=cb2.signAtWindward(kb,rb.reply);
  if(signed.status!=='private-dispatch-rehearsal')throw Error('Missing late owner Cloud receipt');
  eq(ca.readOwnDispatch(signed.receipt),deny('stale-receipt'));
  const fresh=createWindCloudWalkedDispatch({...opts,saveEpoch:'e2'}).members[1]!.local;
  eq(fresh.journal(),empty);
  ok(a.journal().outgoingCrossed && !a.journal().replySigned);
  cloudBack(cb2); cross(cb2,'wind');
  const wb3=onWind(b);home(wb3);
  eq(wb3.fileReturnedReply().status,'own-return-letter-filed');
  eq(a.journal().atWindDesk,null);
});

test('FND806-3 authentic cancellation drops only the carried Cloud dossier; never consumes Wind work and retreat remains open',()=>{
  const a=createWindCloudWalkedDispatch(opts).members[0]!.local, w=onWind(a);
  shelf(w);fileWind(w);shelteredW8(w);cross(w,'cloud');
  const c=onCloud(a), k=kitAtWindward(c), d=c.collectAtWindward(k);
  if(d.status!=='docket-collected')throw Error('No owned signed Wind packet');
  eq(c.cancelAtWindward(k).status,'kit-returned');
  eq(c.collectAtWindward(k),deny('stale-kit'));
  const newKit=kitAtWindward(c);
  ok(newKit!==k);
  eq(c.inspectAtLeeward(newKit,d.docket,'double-point','triple-circle'),deny('stale-docket'));
  const fresh=c.collectAtWindward(newKit);
  ok(fresh.status==='docket-collected' && fresh.docket!==d.docket);
  cloudBack(c);cross(c,'wind');
  const backWind=onWind(a);home(backWind);
  eq(backWind.fileReturnedReply(),deny('no-own-return-letter'));
  eq(a.journal(),{...empty,windFiled:true,outgoingCrossed:true});
});

test('FND806-4 explicit connected scope rejects mismatched maps and never changes old #765 map, methods or permission surface',()=>{
  for(const patch of [{mode:'in-process-wind-cloud-dispatch'},{windMap:WINDPASS_MAP},{cloudMap:'other'}, {backend:'db'},
    {authorizedActors:['first','first']},{position:[70,13]},{saveEpoch:''},{worldSaveId:''}]) {
    let stopped=false;
    try { createWindCloudWalkedDispatch({...opts,...patch} as WindCloudWalkedDispatchOptions); } catch {stopped=true;}
    ok(stopped);
  }
  const p=createWindCloudDispatch({
    mode:'in-process-wind-cloud-dispatch',backend:'memory',worldSaveId:opts.worldSaveId,saveEpoch:opts.saveEpoch,authorizedActors:opts.authorizedActors,
  }), s=p.wind.seats[0]!.seat;
  eq(p.wind.scope.mapVersion,WINDPASS_MAP);
  for(const k of ['verifyOwnW8','verifyOwnWindDesk','prepareCrossing','fileReturnedReply'])ok(!Object.hasOwn(p.wind,k));
  const v={view:()=>p.wind.view(s),move:(dx:number,dy:number)=>p.wind.move(s,dx,dy)};
  walk(v,...wr.creek,...wr.bath.slice(1),...wr.exterior.slice(1),[60,20]);
  for(let i=0;i<6;i++)v.move(.25,0);
  ok(present(v).x<61);
  const now=createWindCloudWalkedDispatch(opts), m=now.members[0]!.local, w=onWind(m);
  for(const k of ['wind','cloud','seat','world','transport','advance','teleport','reward','publish','confirmWorld','listen'])
    ok(!Object.hasOwn(now,k)&&!Object.hasOwn(m,k)&&!Object.hasOwn(w,k));
});
report('WS-FND-806');
