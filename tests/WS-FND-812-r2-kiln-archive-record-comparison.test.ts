import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ARCHIVE_NIGHT_COMPARISON, createKilnArchiveCaseArrival, createKilnArchiveNightComparison,
  type KilnArchiveCaseOptions, type KilnArchiveNightComparisonOptions,
} from '../server/src/sim/r2_kiln_archive_case_arrival.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES as a, ARCHIVE_ROADS as foyer } from '../server/src/world/chapters/clockwork_archive_scene.ts';
import {
  CASE_ORIGINALS, KILN_ARCHIVE_FOYER_MAP, KILN_ARCHIVE_K9_MAP, KILN_ARCHIVE_WALK,
} from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import {
  KILN_ARCHIVE_RECORDS, KILN_NODES as k, KILN_ROADS as cave, type KilnCell,
} from '../server/src/world/chapters/night_kiln_scene.ts';

const opts:KilnArchiveNightComparisonOptions = {
  mode:'in-process-kiln-archive-night-comparison@1',backend:'memory',contentKey:ARCHIVE_CONTENT,
  worldSaveId:'north-case-812',saveEpoch:'e1',kilnMap:KILN_ARCHIVE_K9_MAP,foyerMap:KILN_ARCHIVE_FOYER_MAP,
  authorizedActors:['a','late'],invitedPair:null,
};
type Local=ReturnType<typeof createKilnArchiveNightComparison>['members'][number]['local'];
type Visit=ReturnType<Local['current']>;
type Kiln=Extract<Visit,{land:'kiln'}>;
type Foyer=Extract<Visit,{land:'foyer'}>;
type Walker={
  view():{status:string;position?:{x:number;y:number;z:number}|null};
  move(dx:number,dy:number):{status:string};
};
const denied=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const reverse=(p:readonly KilnCell[])=>[...p].reverse();
const north=[a.foyer,[24,20],a.roster] as const;
const south=[a.foyer,[24,20],a.relief] as const;
function feet(v:Walker) {
  const f=v.view(); if(f.status!=='view'||!f.position)throw Error('Missing authoritative own position'); return f.position;
}
function walk(v:Walker,...road:KilnCell[]) {
  for(const [cx,cy] of road) {
    const tx=cx+.5, ty=cy+.5;
    for(let i=0;i<340;i++){
      const {x,y}=feet(v); if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)),dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      if(v.move(dx,dy).status!=='moved')throw Error('Actual authored trail blocked at '+[x,y]+' toward '+[tx,ty]);
    }
    eq(feet(v),{x:tx,y:ty,z:0});
  }
}
function kiln(m:Local):Kiln {const v=m.current();if(v.land!=='kiln')throw Error('Inactive Night');return v;}
function room(m:Local):Foyer {const v=m.current();if(v.land!=='foyer')throw Error('Inactive Archive');return v;}
function prepare(v:Visit){
  const t=v.prepareCrossing();if(t.status!=='crossing-prepared')throw Error('Not a real arrival: '+t.reason);return t.ticket;
}
function cross(v:Visit,land:Visit['land']){
  const t=prepare(v);eq(t.cross(),{status:'arrived',land});return t;
}
function firstK9(v:Walker){
  walk(v,...cave.creek,...cave.fork.slice(1),...cave.retreat.slice(1),...cave.archive.slice(1),...KILN_ARCHIVE_WALK.slice(1));
}
function marketAfterK9(v:Kiln){
  walk(v,...reverse(KILN_ARCHIVE_WALK).slice(1),...reverse(cave.archive).slice(1),...cave.returnHigh.slice(1));
}
function earn(v:Kiln,where:'rack'|'east') {
  eq(v.accept(where).status,'accepted');
  walk(v,...cave.fork);
  eq(v.inspect('dark-socket').status,'saw-empty-socket');
  walk(v,...cave.retreat);
  eq(v.inspect('well-signs').status,'saw-return-markers');
  walk(v,...cave.returnHigh);
  eq(v.takeCrate('solo').status,'carrying-empty-crate');
  walk(v,...cave.fork);
  if(where==='rack') {
    eq(v.markCrate().status,'checked-empty-crate');
    walk(v,...cave.retreat);
    eq(v.deliver().status,'placed-real-crate');
  }else{
    walk(v,...cave.west);
    eq(v.markCrate().status,'checked-empty-crate');
    walk(v,...reverse(cave.west),...cave.protectedEast.slice(1));
    eq(v.deliver().status,'placed-real-crate');
    walk(v,...reverse(cave.protectedEast).slice(1),...cave.retreat.slice(1));
  }
  eq(v.confirmSafeReturn().status,'confirmed-own-return');
  walk(v,...cave.archive,[68,23]);
  const old=v.readArchive('manual');
  if(old.status!=='read-physical-original')throw Error('No personally read Night original');
  eq(old.record,KILN_ARCHIVE_RECORDS.manual);
  ok(Reflect.set(old.record,'version','copied-guide@999') && Reflect.set(old.record,'source','a-other-desk'));
  walk(v,[70,23]);
  const second=v.readArchive('handoff');
  if(second.status!=='read-physical-original')throw Error('No verified Night receipt-stub');
  eq(second.record,KILN_ARCHIVE_RECORDS.handoff);
  ok(Reflect.set(second.record,'confirms','forged-after-read'));
  eq(v.fileStory('ring-together'),denied('read-the-previous-shift'));
  const signed=v.fileStory('confirm-return-first');
  if(signed.status!=='filed-own-shift-story')throw Error('Not the true signer');
  return signed;
}
function toNorth(v:Foyer){
  walk(v,...north);
  const b=v.readOriginal('roster');
  if(b.status!=='read-own-local-original')throw Error('No physically read Clockwork roster');
  eq(b.original.source,CASE_ORIGINALS.roster.source);
  ok(!Reflect.set(b.original,'source','impersonator@9'));
  walk(v,...reverse(north));
}
function toHall(v:Walker){walk(v,...foyer.freight);}
function out(v:Foyer){walk(v,...reverse(foyer.freight));cross(v,'kiln');}

test('FND812-1 the same actor’s original archived Night evidence reaches actual Clockwork footing, not a copied source or theory',()=>{
  const m=createKilnArchiveNightComparison(opts).members[0]!.local, v=kiln(m);
  walk(v,...cave.creek);
  const signed=earn(v,'rack');
  eq(v.readOwnStory({...signed.record}),denied('stale-story-record'));
  walk(v,...KILN_ARCHIVE_WALK);
  const stop=prepare(v);
  eq(v.fileStory('confirm-return-first'),denied('crossing-pending'));
  eq(stop.cancel(),{status:'cancelled'});
  eq(stop.cross(),denied('cancelled'));
  const ticket=cross(v,'foyer');
  eq(v.readOwnStory(signed.record),denied('stale-visit'));
  let f=room(m);
  eq(f.compareNightShift('different-handoff-rules'),denied('out-of-reach'));
  toHall(f);
  eq(f.compareNightShift('different-handoff-rules'),denied('need-own-case-and-roster'));
  eq(f.openCase('roster').status,'own-case-open');
  toNorth(f);
  eq(f.compareNightShift('different-handoff-rules'),denied('need-own-case-and-roster'));
  eq(f.fileLead().status,'own-inquiry-slip');
  eq(f.compareNightShift('same-morning-proves-cause'),denied('records-do-not-prove-cause'));
  const result=f.compareNightShift('different-handoff-rules');
  if(result.status!=='own-night-handoff-comparison')throw Error('Earned actual comparison was not recorded');
  const note=result.note;
  eq(note.key,ARCHIVE_NIGHT_COMPARISON);
  eq(note.manual,{source:KILN_ARCHIVE_RECORDS.manual.source,revision:KILN_ARCHIVE_RECORDS.manual.version});
  eq(note.handoff,{source:KILN_ARCHIVE_RECORDS.handoff.source,confirms:KILN_ARCHIVE_RECORDS.handoff.confirms});
  eq(note.rosterSource,CASE_ORIGINALS.roster.source);
  eq(note.firstLead,'roster');
  ok(note.line.includes('不记谁下令')&&note.next.includes('潮盐')&&Object.isFrozen(note.manual));
  ok(!Object.hasOwn(note,'record')&&!Object.hasOwn(note,'reward'));
  out(f);
  eq(f.compareNightShift('different-handoff-rules'),denied('stale-visit'));
  eq(ticket.cross(),{status:'arrived',land:'foyer'});
  const returned=kiln(m);
  eq(returned.readOwnStory(signed.record),signed);
  cross(returned,'foyer'); // true same feet still at K9, not the replayed ticket
  f=room(m);toHall(f);
  const repeat=f.compareNightShift('different-handoff-rules');
  ok(repeat.status==='own-night-handoff-comparison'&&repeat.note===note);
});

test('FND812-2 late filing does not inherit, reset or lose an alternate personal early case after their own legitimate work',()=>{
  const r=createKilnArchiveNightComparison(opts);
  const starter=r.members[0]!.local, late=r.members[1]!.local;
  const first=kiln(starter);walk(first,...cave.creek);const outsider=earn(first,'rack');
  walk(first,...KILN_ARCHIVE_WALK);cross(first,'foyer');
  const early=kiln(late);
  eq(early.readOwnStory(outsider.record),denied('stale-story-record'));
  firstK9(early);cross(early,'foyer');
  const before=room(late);toHall(before);
  eq(before.openCase('returns').status,'own-case-open');
  walk(before,...south);
  eq(before.readOriginal('returns').status,'read-own-local-original');
  walk(before,...reverse(south));
  eq(before.fileLead().status,'own-inquiry-slip');
  eq(before.compareNightShift('different-handoff-rules'),denied('need-own-case-and-roster'));
  toNorth(before);
  eq(Reflect.apply(before.compareNightShift,null,['different-handoff-rules',outsider.record]),
    denied('need-own-carried-night-copy')); // receipt parameter never accepted as authority
  const originalCase=late.caseBook();
  eq(originalCase.filed?.firstLead,'returns');
  out(before);
  const unfinished=kiln(late); marketAfterK9(unfinished);
  const rightful=earn(unfinished,'east');
  ok(rightful.record!==outsider.record);
  walk(unfinished,...KILN_ARCHIVE_WALK);cross(unfinished,'foyer');
  const arrived=room(late); toHall(arrived);
  eq(late.caseBook(),originalCase);
  const note=arrived.compareNightShift('different-handoff-rules');
  if(note.status!=='own-night-handoff-comparison')throw Error('Late player had their own records and earlier case');
  eq(note.note.firstLead,'returns');
  eq(starter.caseBook(),{lead:null,read:[],filed:null});
  out(arrived);
  const fresh=createKilnArchiveNightComparison({...opts,saveEpoch:'different-epoch'}).members[1]!.local;
  eq(fresh.caseBook(),{lead:null,read:[],filed:null});
  eq(kiln(fresh).readOwnStory(rightful.record),denied('stale-story-record'));
});

test('FND812-3 original #798 only opens its two cases, and the comparison mode cannot be smuggled into the legacy factory',()=>{
  const options:KilnArchiveCaseOptions = {...opts,mode:'in-process-kiln-archive-case@1'};
  const original=createKilnArchiveCaseArrival(options).members[0]!.local;
  const v=original.current(); if(v.land!=='kiln')throw Error('Wrong legacy entry');
  firstK9(v);
  const t=v.prepareCrossing();
  if(t.status!=='crossing-prepared')throw Error('Original route no longer works');
  eq(t.ticket.cross(),{status:'arrived',land:'foyer'});
  const f=original.current();
  if(f.land!=='foyer')throw Error('Missing old opening desk');
  ok(!Object.hasOwn(f,'compareNightShift'));
  toHall(f);
  eq(f.openCase('roster').status,'own-case-open');
  walk(f,...north);
  eq(f.readOriginal('roster').status,'read-own-local-original');
  walk(f,...reverse(north));
  eq(f.fileLead().status,'own-inquiry-slip');
  for(const [constructor,bad] of [
    [createKilnArchiveCaseArrival,opts],
    [createKilnArchiveNightComparison,options],
    [createKilnArchiveNightComparison,{...opts,carriedNight:{record:'synthetic'}}],
    [createKilnArchiveNightComparison,{...opts,backend:'existing-store'}],
  ] as const) {
    let reject=false;try {Reflect.apply(constructor,null,[bad]);} catch {reject=true;}
    ok(reject);
  }
});
report('WS-FND-812');
