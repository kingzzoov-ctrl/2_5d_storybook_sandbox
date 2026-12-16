import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ARCHIVE_NIGHT_COMPARISON, CLOCKWORK_CONTROL_ADVICE, createKilnArchiveCaseArrival, createKilnArchiveCaseRelayWorkshop,
  createKilnArchiveNightComparison, type KilnArchiveCaseRelayWorkshopOptions,
} from '../server/src/sim/r2_kiln_archive_case_arrival.ts';
import {
  CLOCKWORK_CASE_RELAY_MAP, RELAY_PADS as p, RELAY_REHEARSAL, RELAY_SOFT_APRONS,
  buildClockworkCaseRelayScene,
} from '../server/src/sim/r2_clockwork_archive_relay_gallery.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES as a, ARCHIVE_ROADS as foyer } from '../server/src/world/chapters/clockwork_archive_scene.ts';
import {
  KILN_ARCHIVE_FOYER_MAP, KILN_ARCHIVE_K9_MAP, KILN_ARCHIVE_WALK, buildArchiveOpeningScene,
} from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import { KILN_ROADS as cave, type KilnCell } from '../server/src/world/chapters/night_kiln_scene.ts';

const opts:KilnArchiveCaseRelayWorkshopOptions={
  mode:'in-process-kiln-archive-case-relay-workshop@1',backend:'memory',contentKey:ARCHIVE_CONTENT,
  worldSaveId:'case-relay-820',saveEpoch:'same-physical-case',kilnMap:KILN_ARCHIVE_K9_MAP,foyerMap:CLOCKWORK_CASE_RELAY_MAP,
  authorizedActors:['worker','late'],invitedPair:null,
};
type Member=ReturnType<typeof createKilnArchiveCaseRelayWorkshop>['members'][number]['local'];
type Visit=ReturnType<Member['current']>;
type Kiln=Extract<Visit,{land:'kiln'}>;
type Case=Extract<Visit,{land:'foyer'}>;
type Walker={
  view():{status:string;position?:{x:number;y:number;z:number}|null};
  move(dx:number,dy:number):{status:string};
};
const denied=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const back=(r:readonly KilnCell[])=>[...r].reverse();
const north=[a.foyer,[24,20],a.roster] as const;
const south=[a.foyer,[24,20],a.relief] as const;
function foot(v:Walker){
  const r=v.view();if(r.status!=='view'||!r.position)throw Error('Need real occupied footing');return r.position;
}
function walk(v:Walker,...road:KilnCell[]){
  for(const [cx,cy] of road){
    const tx=cx+.5,ty=cy+.5;
    for(let i=0;i<370;i++){
      const {x,y}=foot(v);if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)),dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      if(v.move(dx,dy).status!=='moved')throw Error('Authored movement blocked at '+[x,y]+' toward '+[tx,ty]);
    }
    eq(foot(v),{x:tx,y:ty,z:0});
  }
}
function k(m:Member):Kiln{const v=m.current();if(v.land!=='kiln')throw Error('No Night visit');return v;}
function c(m:Member):Case{const v=m.current();if(v.land!=='foyer')throw Error('No Archive visit');return v;}
function cross(v:Visit, to:Visit['land']){
  const r=v.prepareCrossing();
  if(r.status!=='crossing-prepared')throw Error('Not a safe cut: '+r.reason);
  eq(r.ticket.cross(),{status:'arrived',land:to});
  return r.ticket;
}
function enterWithoutPaper(m:Member){
  const w=k(m);
  walk(w,...cave.creek,...cave.fork.slice(1),...cave.retreat.slice(1),...cave.archive.slice(1),...KILN_ARCHIVE_WALK.slice(1));
  cross(w,'foyer');
  const v=c(m);walk(v,...foyer.freight);return v;
}
function earnNightCopy(v:Kiln){
  walk(v,...cave.creek);
  eq(v.accept('rack').status,'accepted');
  walk(v,...cave.fork);
  eq(v.inspect('dark-socket').status,'saw-empty-socket');
  walk(v,...cave.retreat);
  eq(v.inspect('well-signs').status,'saw-return-markers');
  walk(v,...cave.returnHigh);eq(v.takeCrate('solo').status,'carrying-empty-crate');
  walk(v,...cave.fork);eq(v.markCrate().status,'checked-empty-crate');
  walk(v,...cave.retreat);eq(v.deliver().status,'placed-real-crate');
  eq(v.confirmSafeReturn().status,'confirmed-own-return');
  walk(v,...cave.archive,[68,23]);
  eq(v.readArchive('manual').status,'read-physical-original');
  walk(v,[70,23]);eq(v.readArchive('handoff').status,'read-physical-original');
  eq(v.fileStory('confirm-return-first').status,'filed-own-shift-story');
  walk(v,...KILN_ARCHIVE_WALK);
}
function caseComparison(v:Case){
  walk(v,...foyer.freight);
  eq(v.openCase('roster').status,'own-case-open');
  walk(v,...north);eq(v.readOriginal('roster').status,'read-own-local-original');
  walk(v,...back(north));eq(v.fileLead().status,'own-inquiry-slip');
  eq(v.compareNightShift('different-handoff-rules').status,'own-night-handoff-comparison');
}
function toSource(v:Case){walk(v,...foyer.outbound,p.throat,p.source);}
function toDesk(v:Case){walk(v,p.source,p.throat,...foyer.protectedReturn);}
function readReal(v:Case,terminal:'north'|'south',expected:boolean,walkOff=false){
  walk(v,[56,26],p[terminal]);
  if(walkOff){
    const fixture=RELAY_SOFT_APRONS[terminal==='north'?0:1];
    eq(v.move(.25,0).status,'moved');eq(v.move(.25,0).status,'moved');
    eq(foot(v),{x:fixture.at[0],y:fixture.at[1]+.5,z:0});
    eq(v.readRelay(terminal),denied('out-of-reach')); // standing on lamp isn't a reading pad
    eq(v.move(-.25,0).status,'moved');
    walk(v,p[terminal]);
  }
  const r=v.readRelay(terminal);
  if(r.status!=='local-observed-terminal')throw Error('No genuine local relay reading');
  eq(r.live,expected);
  eq(r.label,terminal==='north'?'方记端':'环记端');
  walk(v,[56,26]);
}
function complete(v:Case){
  eq(v.isolateRelay(),denied('wrong-stage'));
  readReal(v,'north',true,true);
  readReal(v,'south',true,true);
  eq(v.isolateRelay(),denied('out-of-reach'));
  walk(v,p.breaker);eq(v.isolateRelay().status,'local-bridge-opened');
  eq(v.selectOtherRelay(),denied('wrong-stage'));
  readReal(v,'north',true);
  readReal(v,'south',false);
  walk(v,p.source);eq(v.selectOtherRelay().status,'local-south-driven');
  readReal(v,'north',false);
  readReal(v,'south',true);
  walk(v,p.source);eq(v.endRelay().status,'local-study-off');
  eq(v.fileRelayStudy(),denied('out-of-reach'));
  toDesk(v);
  const r=v.fileRelayStudy();
  eq(r,{status:'private-relay-rehearsal',key:RELAY_REHEARSAL});
  ok(!Object.hasOwn(r,'receipt')); // private attached case port never releases its opaque study token
}

test('FND820-1 same archive member earns a real prior lead, walks the original relay, then files only their own bounded advice',()=>{
  const crew=createKilnArchiveCaseRelayWorkshop(opts),worker=crew.members[0]!.local,late=crew.members[1]!.local;
  const original=k(worker);earnNightCopy(original);cross(original,'foyer');
  const mine=c(worker);caseComparison(mine);
  eq(mine.fileControlAdvice('return-mail'),denied('need-own-relay-study'));
  eq(mine.startRelay(),denied('out-of-reach'));
  toSource(mine);eq(mine.startRelay().status,'coupled-source-driven');
  const other=enterWithoutPaper(late);
  eq(other.relayState(),{phase:null,signed:false});
  toSource(other);eq(other.startRelay().status,'coupled-source-driven');
  complete(mine);
  eq(other.relayState(),{phase:'coupled',signed:false});
  eq(mine.relayState(),{phase:'deenergized',signed:true});
  const result=mine.fileControlAdvice('return-mail');
  if(result.status!=='own-control-recommendation')throw Error('Not same real case and local rehearsal');
  eq(result.note.key,CLOCKWORK_CONTROL_ADVICE);
  eq(result.note.reading,ARCHIVE_NIGHT_COMPARISON);
  eq(result.note.exercise,RELAY_REHEARSAL);
  eq(result.note.priority,'return-mail');
  ok(!Object.hasOwn(result.note,'cause')&&!Object.hasOwn(result.note,'reward')&&!Object.hasOwn(result.note,'publicRev'));
  eq(mine.fileControlAdvice('inspection'),denied('control-priority-filed'));
  const repeat=mine.fileControlAdvice('return-mail');
  ok(repeat.status==='own-control-recommendation'&&repeat.note===result.note);

  walk(other,p.throat,a.relay,a.relief);
  eq(other.abortRelay().status,'local-study-aborted');
  eq(other.relayState(),{phase:null,signed:false});
  walk(other,...back(south),...back(foyer.freight).slice(1));
  const ticket=cross(other,'kiln');
  eq(other.startRelay(),denied('stale-visit'));
  eq(ticket.cross(),{status:'arrived',land:'kiln'});
  eq(mine.relayState(),{phase:'deenergized',signed:true});
  eq(late.caseBook(),{lead:null,read:[],filed:null});
});

test('FND820-2 late investigator may return safely and finish a true rehearsal without gaining another person’s case credit',()=>{
  const m=createKilnArchiveCaseRelayWorkshop(opts).members[1]!.local;
  let v=enterWithoutPaper(m);
  eq(v.openCase('returns').status,'own-case-open');
  walk(v,...south);eq(v.readOriginal('returns').status,'read-own-local-original');walk(v,...back(south));
  eq(v.fileLead().status,'own-inquiry-slip');
  toSource(v);
  eq(v.startRelay().status,'coupled-source-driven');
  toDesk(v);
  walk(v,...back(foyer.freight));
  const pending=v.prepareCrossing();
  if(pending.status!=='crossing-prepared')throw Error('Optional rehearsal blocked safe retreat');
  eq(v.relayState(),denied('crossing-pending'));
  eq(pending.ticket.cancel(),{status:'cancelled'});
  eq(pending.ticket.cross(),denied('cancelled'));
  cross(v,'kiln');
  eq(v.endRelay(),denied('stale-visit'));
  const prior=m.caseBook();
  cross(k(m),'foyer');
  v=c(m);
  eq(v.relayState(),{phase:'coupled',signed:false}); // own unfinished fictional board, not a running city circuit
  walk(v,...foyer.freight);toSource(v);complete(v);
  eq(v.fileControlAdvice('inspection'),denied('need-own-case-comparison'));
  eq(m.caseBook(),prior);
  walk(v,...back(foyer.freight));cross(v,'kiln');
});

test('FND820-3 overlay contains only the known teaching annex; the city dial and legacy constructors are untouched',()=>{
  const combined=buildClockworkCaseRelayScene(), old=buildArchiveOpeningScene();
  const index=([x,y]:KilnCell)=>y*old.engineSize+x;
  eq(combined.tiles[index(a.closedDial)]?.obj,351);
  for(const f of RELAY_SOFT_APRONS)eq(combined.tiles[index(f.at)]?.obj,522);
  for(let y=0;y<old.height;y++)for(let x=0;x<old.width;x++){
    if((y===26&&x>=43&&x<46)||(x>=46&&x<=60&&y>=22&&y<=31))continue;
    eq(combined.tiles[index([x,y])],old.tiles[index([x,y])]);
  }
  for(const old of [
    createKilnArchiveCaseArrival({...opts,mode:'in-process-kiln-archive-case@1',foyerMap:KILN_ARCHIVE_FOYER_MAP}),
    createKilnArchiveNightComparison({...opts,mode:'in-process-kiln-archive-night-comparison@1',foyerMap:KILN_ARCHIVE_FOYER_MAP}),
  ]){
    const person=old.members[0]!.local,w=person.current();
    walk(w,...cave.creek,...cave.fork.slice(1),...cave.retreat.slice(1),...cave.archive.slice(1),...KILN_ARCHIVE_WALK.slice(1));
    const t=w.prepareCrossing();
    if(t.status!=='crossing-prepared')throw Error('Legacy passage changed');
    eq(t.ticket.cross(),{status:'arrived',land:'foyer'});
    const v=person.current();
    for(const flag of ['startRelay','fileControlAdvice','world','commission','power','clock','relayReceipt'])
      ok(!Object.hasOwn(v,flag));
  }
  for(const patch of [{foyerMap:KILN_ARCHIVE_FOYER_MAP},{actor:'worker'},{post:[46,26]},{backend:'data'},{mode:'in-process-kiln-archive-case@1'}]){
    let stopped=false;
    try{createKilnArchiveCaseRelayWorkshop({...opts,...patch} as KilnArchiveCaseRelayWorkshopOptions);}
    catch{stopped=true;}
    ok(stopped);
  }
});
report('WS-FND-820');
