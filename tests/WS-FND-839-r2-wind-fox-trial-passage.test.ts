import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createWindFoxTrialPassage } from '../server/src/sim/r2_wind_fox_trial_passage.ts';
import { WIND_CLOUD_REHEARSAL } from '../server/src/sim/r2_wind_cloud_dispatch.ts';
import { WINDPASS_NODES as wn, WINDPASS_ROADS as wr, type WindpassCell } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import { CLOUD_DOCK_MAP, CLOUD_DOCK_NODES as cn, CLOUD_DOCK_ROADS as cr, CLOUD_DOCK_SITES as cs }
  from '../server/src/world/chapters/cloud_cable_isles_scene.ts';
import { WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_PATHS as passage } from '../server/src/world/chapters/wind_cloud_passage_scene.ts';

const opts={mode:'in-process-r2-wind-fox-trial-passage@1',dispatch:{
  mode:'in-process-wind-cloud-walked-dispatch@1',backend:'memory',worldSaveId:'wind-fox-own-839',saveEpoch:'sealed1',
  windMap:WIND_CLOUD_PASSAGE_MAP,cloudMap:CLOUD_DOCK_MAP,authorizedActors:['moss','quill'],
}} as const;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const back=(p:readonly WindpassCell[])=>[...p].reverse();
type Member=ReturnType<typeof createWindFoxTrialPassage>['members'][number];
type Visit=ReturnType<Member['current']>;
type Wind=Extract<Visit,{land:'wind'}>;
type Cloud=Extract<Visit,{land:'cloud'}>;
type Fox=Extract<Visit,{land:'fox-court'}>;
type Walker={
  view():{status:string;position?:{x:number;y:number;z:number}|null};move(dx:number,dy:number):{status:string};
};
const blank={windFiled:false,outgoingCrossed:false,replySigned:false,replyAcrossW8:false,atWindDesk:null};
const atWind=(m:Member)=>{const v=m.current();if(v.land!=='wind')throw Error('Expected live original Wind');return v;};
const atFox=(m:Member)=>{const v=m.current();if(v.land!=='fox-court')throw Error('Expected live separate W9');return v;};
const atCloud=(m:Member)=>{const v=m.current();if(v.land!=='cloud')throw Error('Expected live original Cloud');return v;};
const feet=(v:Walker)=>{
  const r=v.view();if(r.status!=='view'||!r.position)throw Error('Expected actual own body');
  return r.position;
};
function walk(v:Walker,...marks:WindpassCell[]){
  for(const [cx,cy] of marks){
    const tx=cx+.5,ty=cy+.5;
    for(let i=0;i<280;i++){
      const {x,y}=feet(v);
      if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)),dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      if(v.move(dx,dy).status!=='moved')throw Error('Native route blocked at '+[x,y]+' to '+[tx,ty]);
    }
    eq(feet(v),{x:tx,y:ty,z:0});
  }
}
function ticket(r:ReturnType<Wind['prepareFoxTrial']>|ReturnType<Wind['prepareCrossing']>|
  ReturnType<Fox['prepareReturn']>|ReturnType<Cloud['prepareCrossing']>){
  if(r.status!=='crossing-ready')throw Error('Needs paired actual pads: '+r.reason);
  return r.ticket;
}
function arrive(v:Visit,t:Parameters<Visit['cross']>[0],land:Visit['land']){
  eq(v.cross(t),{status:'arrived',land});
}
function beforeGate(v:Wind){walk(v,...wr.creek,...wr.lower,[54,42]);}
function oldMail(a:Member,w:Wind,hold:Extract<ReturnType<Wind['borrowCalibrator']>,{status:'borrowed-for-rehearsal'}>['hold']){
  walk(w,wn.lower);
  eq(w.calibrate(hold,'lower','double-point').status,'locally-aligned');
  walk(w,...back(wr.lower),...wr.bath.slice(1),...wr.exterior.slice(1));
  eq(w.readMarker(hold,'upper').status,'observed-shape-and-text');
  eq(w.calibrate(hold,'upper','triple-circle').status,'locally-aligned');
  walk(w,[39,20],wn.exterior);
  eq(w.confirmExteriorReturn(hold).status,'exterior-confirmed');
  walk(w,[39,38],wn.bath,...back(wr.bath).slice(1));
  eq(w.fileOutgoing(hold).status,'wind-teaching-note-filed');
  walk(w,...wr.bath,...wr.exterior.slice(1),...passage.shelter.slice(1));
  arrive(w,ticket(w.prepareCrossing()),'cloud');
  const c=atCloud(a);
  walk(c,...cr.windEntry);
  const k=c.checkout();
  if(k.status!=='empty-practice-checkout')throw Error('Original Cloud checkout lost');
  eq(c.observeDock(k.kit,'windDock').status,'observed-posted-indicator');
  eq(c.checkDock(k.kit,'windDock','fan-arrow').status,'local-empty-check');
  const issue=c.collectAtWindward(k.kit);
  if(issue.status!=='docket-collected')throw Error('Original private outgoing note lost');
  walk(c,...cr.guardedBackbone);
  eq(c.observeDock(k.kit,'leeDock').status,'observed-posted-indicator');
  eq(c.checkDock(k.kit,'leeDock','stone-square').status,'local-empty-check');
  const match=c.inspectAtLeeward(k.kit,issue.docket,'double-point','triple-circle');
  if(match.status!=='docket-matched-at-leeward')throw Error('Missing physically inspected Cloud note');
  walk(c,[48,29],cn.returnBay);
  const [lx,ly]=cs.returnBay.at;
  walk(c,[lx,ly-1],[lx,ly],[lx,ly-1],cn.returnBay);
  eq(c.verifyShelteredLeg(k.kit,match.reply).status,'sheltered-marker-checked');
  walk(c,[12,29],cn.windDock);
  const signed=c.signAtWindward(k.kit,match.reply);
  if(signed.status!=='private-dispatch-rehearsal')throw Error('Missing actual private reply');
  walk(c,...back(cr.windEntry));arrive(c,ticket(c.prepareCrossing()),'wind');
  const home=atWind(a);eq(feet(home),{x:70.5,y:13.5,z:0});
  eq(home.fileReturnedReply(),deny('out-of-reach'));
  walk(home,...back(passage.shelter).slice(1),...back(wr.exterior).slice(1),...back(wr.bath).slice(1));
  const filed=home.fileReturnedReply();
  if(filed.status!=='own-return-letter-filed')throw Error('Real return was not filed');
  eq(filed.key,WIND_CLOUD_REHEARSAL);ok(filed.receipt===signed.receipt);
  return filed;
}

test('FND839 actual two-foot W9 handoff suspends a live own Wind loan; physical P1 retreat restores the old Wind body and native W8 correspondence',()=>{
  const g=createWindFoxTrialPassage(opts),a=g.members[0]!,b=g.members[1]!,w=atWind(a),peer=atWind(b);
  const bStart=feet(peer);
  eq(w.prepareFoxTrial(),deny('no-own-wind-gate'));
  walk(w,...wr.creek);
  const ownLoan=w.borrowCalibrator();
  if(ownLoan.status!=='borrowed-for-rehearsal')throw Error('Missing live original Wind loan');
  walk(w,...wr.lower);
  eq(w.readMarker(ownLoan.hold,'lower').status,'observed-shape-and-text');
  walk(w,[54,42]);
  eq(feet(w),{x:54.5,y:42.5,z:0});
  const prepared=ticket(w.prepareFoxTrial());
  eq(w.move(.25,0),deny('crossing-pending'));eq(w.prepareCrossing(),deny('crossing-pending'));
  eq(peer.cross(prepared),deny('wrong-or-retired-ticket'));
  eq(w.cancel(prepared),{status:'cancelled'});eq(w.cross(prepared),deny('wrong-or-retired-ticket'));
  const journey=ticket(w.prepareFoxTrial());
  arrive(w,journey,'fox-court');
  eq(w.readMarker(ownLoan.hold,'lower'),deny('retired-visit'));
  eq(a.journal(),deny('source-visit-parked'));
  const f=atFox(a);
  eq(feet(f),{x:55.5,y:42.5,z:0});
  ok(!Object.hasOwn(f,'viewPhases')&&!Object.hasOwn(f,'prepareCrossing'));
  eq(f.begin(),deny('not-at-practice-mark'));
  let blocked=0;
  for(let i=0;i<4;i++)if(f.move(-.25,0).status==='blocked')blocked++;
  ok(blocked>0&&feet(f).x>=55,'real W9 collider keeps the old body separate');
  walk(f,[66,42]);
  eq(f.prepareReturn(),deny('no-own-w9-gate'));
  const attempt=f.begin();
  if(attempt.status!=='started-p1-trial')throw Error('Own physical W9 body did not start legacy P1');
  eq(attempt.frame.boss,{hp:7500,maxHp:7500,phase:0});
  const startHp=attempt.frame.vitals?.hp??0;
  let warned=false,hurt=false;
  for(let i=0;i<56;i++){
    const r=f.step(attempt.attempt,0,0);
    if(r.status==='denied')throw Error(r.reason);
    warned ||= r.frame.warning!==null;
    if(warned&&(r.frame.vitals?.hp??0)<startHp){hurt=true;break;}
  }
  ok(warned&&hurt,'actually started existing trial and remained in a native danger sector');
  for(let i=0;i<32&&feet(f).x>55.5;i++){
    const active=f.view();
    if(active.status!=='view')throw Error('Own W9 body not present');
    const movement=active.stage==='active'?f.step(attempt.attempt,-.5,0):f.move(-.5,0);
    eq(movement.status,'moved');
  }
  eq(feet(f),{x:55.5,y:42.5,z:0});
  const out=ticket(f.prepareReturn());
  eq(f.move(.25,0),deny('crossing-pending'));
  arrive(f,out,'wind');
  eq(f.step(attempt.attempt,0,0),deny('retired-visit'));
  const own=atWind(a);
  eq(feet(own),{x:54.5,y:42.5,z:0});
  eq(own.cross(journey),deny('wrong-or-retired-ticket'));
  eq(own.cross(out),deny('wrong-or-retired-ticket'));
  eq(feet(peer),bStart);eq(b.journal(),blank);eq(a.journal(),blank);
  ok(oldMail(a,own,ownLoan.hold).line.includes('回信'));
  eq(b.journal(),blank);
});

test('FND839 no visitor can forge a pad or another room ticket; cancellation, return and close do not activate a stale visit',()=>{
  const r=createWindFoxTrialPassage(opts),a=r.members[0]!,b=r.members[1]!,w=atWind(a),peer=atWind(b);
  eq(Reflect.apply(w.prepareFoxTrial,null,[{x:54.5,y:42.5,z:0}]),deny('unexpected-passage-input'));
  beforeGate(w);beforeGate(peer);
  const one=ticket(w.prepareFoxTrial());
  const other=ticket(peer.prepareFoxTrial());
  eq(peer.cross(one),deny('wrong-or-retired-ticket'));eq(w.cross(other),deny('wrong-or-retired-ticket'));
  eq(w.cross({...one}),deny('wrong-or-retired-ticket'));
  arrive(w,one,'fox-court');eq(peer.cancel(other),{status:'cancelled'});
  eq(feet(peer),{x:54.5,y:42.5,z:0});
  const f=atFox(a),p=ticket(f.prepareReturn());
  eq(f.cancel(p),{status:'cancelled'});eq(f.cross(p),deny('wrong-or-retired-ticket'));
  const live=ticket(f.prepareReturn());
  eq(a.close(),{status:'closed'});
  eq(f.cross(live),deny('closed'));eq(f.view(),deny('closed'));eq(w.move(0,0),deny('closed'));
  eq(feet(peer),{x:54.5,y:42.5,z:0});eq(b.journal(),blank);
});
test('FND839 a real knockout does not auto-cross; W9 recovery is inside a marked refuge and must physically return',()=>{
  const r=createWindFoxTrialPassage({...opts,dispatch:{...opts.dispatch,authorizedActors:['moss']}});
  const a=r.members[0]!,w=atWind(a);
  beforeGate(w);arrive(w,ticket(w.prepareFoxTrial()),'fox-court');
  const f=atFox(a);walk(f,[66,42]);
  const started=f.begin();
  if(started.status!=='started-p1-trial')throw Error('Missing own P1 practice after authored entry');
  let down=false;
  for(let i=0;i<144;i++){
    const beat=f.step(started.attempt,0,0);
    if(beat.status==='denied')throw Error(beat.reason);
    if(beat.frame.last?.outcome==='knocked-out'){down=true;break;}
  }
  ok(down);eq(f.prepareReturn(),deny('no-own-w9-gate'));eq(a.journal(),deny('source-visit-parked'));
  const recovery=f.reset();eq(recovery.status,'recovered-at-entrance');
  eq(feet(f),{x:66.5,y:39.5,z:0});
  eq(f.step(started.attempt,0,0),deny('wrong-or-retired-attempt'));
  eq(f.prepareReturn(),deny('no-own-w9-gate'));
  walk(f,[66,42],[55,42]);arrive(f,ticket(f.prepareReturn()),'wind');
  eq(feet(atWind(a)),{x:54.5,y:42.5,z:0});eq(a.journal(),blank);
});
report('WS-FND-839');
