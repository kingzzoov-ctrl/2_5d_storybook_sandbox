import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ARCHIVE_EVIDENCE_DOCKET, createArchiveEvidenceHearing, createSaltArchiveCasePassage, type ArchiveEvidenceHearingOptions,
} from '../server/src/sim/r2_salt_archive_case_passage.ts';
import {
  CLOCKWORK_CASE_RELAY_MAP, RELAY_PADS as p, RELAY_REHEARSAL,
} from '../server/src/sim/r2_clockwork_archive_relay_gallery.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES as a, ARCHIVE_ROADS as foyer } from '../server/src/world/chapters/clockwork_archive_scene.ts';
import { CASE_ORIGINALS, KILN_ARCHIVE_K9_MAP, KILN_ARCHIVE_WALK } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import { KILN_ARCHIVE_RECORDS, KILN_ROADS as cave } from '../server/src/world/chapters/night_kiln_scene.ts';
import { SALT_TIDE_ROADS as coast, type SaltTideCell } from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  SALT_ARCHIVE_LANDING_MAP, SALT_ARCHIVE_WALK,
} from '../server/src/world/chapters/salt_archive_landing_scene.ts';
import {
  SALT_BEACON_STORY_EVIDENCE, SALT_BEACON_STORY_ORIGINALS,
} from '../server/src/world/chapters/salt_tide_beacon_story_scene.ts';

const opts:ArchiveEvidenceHearingOptions={
  mode:'in-process-salt-archive-evidence-hearing@1',backend:'memory',contentKey:ARCHIVE_CONTENT,
  kilnMap:KILN_ARCHIVE_K9_MAP,foyerMap:CLOCKWORK_CASE_RELAY_MAP,saltMap:SALT_ARCHIVE_LANDING_MAP,
  worldSaveId:'archive-own-hearing-842',saveEpoch:'same-case',authorizedActors:['author','late'],invitedPair:null,
};
type Owner=ReturnType<typeof createArchiveEvidenceHearing>['members'][number]['local'];
type Visit=ReturnType<Owner['current']>;
type Kiln=Extract<Visit,{land:'kiln'}>;
type Foyer=Extract<Visit,{land:'foyer'}>;
type Salt=Extract<Visit,{land:'salt'}>;
type Walker={view():{status:string;position?:{x:number;y:number;z:number}|null};move(dx:number,dy:number):{status:string}};
const denied=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const reverse=(r:readonly SaltTideCell[])=>[...r].reverse();
const north=[a.foyer,[24,20],a.roster] as const;
const south=[a.foyer,[24,20],a.relief] as const;
function feet(v:Walker){
  const r=v.view();if(r.status!=='view'||!r.position)throw Error('No occupied local body');return r.position;
}
function walk(v:Walker,...road:SaltTideCell[]){
  for(const [gx,gy] of road){
    const tx=gx+.5,ty=gy+.5;
    for(let i=0;i<420;i++){
      const {x,y}=feet(v);if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)),dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      if(v.move(dx,dy).status!=='moved')throw Error('Real dry trail blocked: '+[x,y]+' to '+[tx,ty]);
    }
    eq(feet(v),{x:tx,y:ty,z:0});
  }
}
function kiln(m:Owner):Kiln{const v=m.current();if(v.land!=='kiln')throw Error('No local kiln');return v;}
function court(m:Owner):Foyer{const v=m.current();if(v.land!=='foyer')throw Error('No local foyer');return v;}
function shore(m:Owner):Salt{const v=m.current();if(v.land!=='salt')throw Error('No local shore');return v;}
function get(p:ReturnType<Visit['prepareCrossing']>){
  if(p.status!=='crossing-prepared')throw Error('Physical departure unavailable: '+p.reason);
  return p.ticket;
}
function cross(v:Visit,to:Visit['land']){
  const t=get(v.prepareCrossing());eq(t.cross(),{status:'arrived',land:to});return t;
}
function enterSalt(v:Foyer){
  walk(v,...reverse(foyer.landing));
  const t=get(v.prepareSaltLanding());eq(t.cross(),{status:'arrived',land:'salt'});return t;
}
function noNightPaper(v:Kiln){
  walk(v,...cave.creek,...cave.fork.slice(1),...cave.retreat.slice(1),...cave.archive.slice(1),...KILN_ARCHIVE_WALK.slice(1));
}
function nightPaper(v:Kiln){
  walk(v,...cave.creek);eq(v.accept('rack').status,'accepted');
  walk(v,...cave.fork);eq(v.inspect('dark-socket').status,'saw-empty-socket');
  walk(v,...cave.retreat);eq(v.inspect('well-signs').status,'saw-return-markers');
  walk(v,...cave.returnHigh);eq(v.takeCrate('solo').status,'carrying-empty-crate');
  walk(v,...cave.fork);eq(v.markCrate().status,'checked-empty-crate');
  walk(v,...cave.retreat);eq(v.deliver().status,'placed-real-crate');
  eq(v.confirmSafeReturn().status,'confirmed-own-return');
  walk(v,...cave.archive,[68,23]);eq(v.readArchive('manual').status,'read-physical-original');
  walk(v,[70,23]);eq(v.readArchive('handoff').status,'read-physical-original');
  eq(v.fileStory('confirm-return-first').status,'filed-own-shift-story');
  walk(v,...KILN_ARCHIVE_WALK);
}
function readFoyer(v:Foyer,which:'roster'|'returns'){
  const route=which==='roster'?north:south;
  walk(v,...route);eq(v.readOriginal(which).status,'read-own-local-original');walk(v,...reverse(route));
}
function saltPaper(v:Salt){
  walk(v,...reverse(SALT_ARCHIVE_WALK),...reverse(coast.headland).slice(1),...reverse(coast.highBank).slice(1));
  eq(v.accept('dials').status,'accepted');
  eq(v.start('solo'),denied('need-own-shore-readings'));
  walk(v,...coast.gauge);
  eq(v.readShore('closed-basin'),{status:'read-standing-water',amount:480});
  walk(v,...coast.gaugeRetreat);
  eq(v.readShore('dry-high-bank').status,'read-dry-high-bank');
  walk(v,...reverse(coast.highBank));
  eq(v.start('solo').status,'own-work-ready');
  walk(v,...coast.highBank,...coast.headland.slice(1));
  eq(v.send('triangle-back'),denied('wrong-shape'));
  eq(v.send('ring-out').status,'headland-ring-indexed');
  eq(v.readOriginal('outbound'),denied('need-own-modern-work'));
  walk(v,...coast.harbor,...coast.stoneInspection.slice(1));
  eq(v.receiveAtIsland().status,'island-read-actual-ring-index');
  eq(v.replyAtIsland('triangle-back').status,'island-triangle-indexed');
  walk(v,...reverse(coast.stoneInspection),...reverse(coast.harbor).slice(1));
  eq(v.readReplyAtHeadland().status,'checked-own-modern-reply');
  const first=v.readOriginal('outbound');
  if(first.status!=='read-authored-original')throw Error('Did not read the physical headland original');
  eq(first.record,SALT_BEACON_STORY_ORIGINALS.outbound);
  ok(Reflect.set(first.record,'day','falsified-display-copy'));
  walk(v,...coast.harbor,...coast.stoneInspection.slice(1));
  const second=v.readOriginal('island');
  if(second.status!=='read-authored-original')throw Error('Did not read own old tower counterfoil');
  eq(second.record,SALT_BEACON_STORY_ORIGINALS.island);
  ok(Reflect.set(second.record,'source','falsified-display-copy'));
  walk(v,...reverse(coast.stoneInspection),...reverse(coast.harbor).slice(1),
    ...reverse(coast.headland).slice(1),...reverse(coast.highBank).slice(1));
  eq(v.fileLog('message-stolen'),denied('read-the-two-stations-again'));
  const signed=v.fileLog('reply-window-denied');
  if(signed.status!=='filed-own-beacon-log')throw Error('No authentic #786 contribution');
  eq(signed.key,SALT_BEACON_STORY_EVIDENCE);ok(!Object.hasOwn(signed,'record'));
  eq(v.prepareCrossing(),denied('no-own-t10-footing')); // post is not the cut
  walk(v,...coast.highBank,...coast.headland.slice(1),...SALT_ARCHIVE_WALK.slice(1));
}


function relayReading(v:Foyer,terminal:'north'|'south',live:boolean){
  walk(v,[56,26],p[terminal]);
  const r=v.readRelay(terminal);
  if(r.status!=='local-observed-terminal')throw Error('No native own terminal reading');
  eq(r.live,live);
  walk(v,[56,26]);
}
function completeRelay(v:Foyer){
  walk(v,...foyer.outbound,p.throat,p.source);
  eq(v.startRelay().status,'coupled-source-driven');
  relayReading(v,'north',true);relayReading(v,'south',true);
  walk(v,p.breaker);eq(v.isolateRelay().status,'local-bridge-opened');
  relayReading(v,'north',true);relayReading(v,'south',false);
  walk(v,p.source);eq(v.selectOtherRelay().status,'local-south-driven');
  relayReading(v,'north',false);relayReading(v,'south',true);
  walk(v,p.source);eq(v.endRelay().status,'local-study-off');
  walk(v,p.source,p.throat,...foyer.protectedReturn);
  eq(v.fileRelayStudy(),{status:'private-relay-rehearsal',key:RELAY_REHEARSAL});
}
function beginCase(v:Foyer){
  walk(v,...foyer.freight);
  eq(v.openCase('roster').status,'own-case-open');
  readFoyer(v,'roster');eq(v.fileLead().status,'own-inquiry-slip');
}

test('FND842-1 one owner can walk three independent exhibits, choose a truthful working hearing and leave the case safely',()=>{
  const [a,b]=createArchiveEvidenceHearing(opts).members.map(m=>m.local);
  const k=kiln(a);nightPaper(k);cross(k,'foyer');
  const front=court(a);
  eq(front.holdHearing('independent-evidence'),denied('out-of-reach'));
  beginCase(front);
  eq(front.holdHearing('independent-evidence'),denied('need-own-night-presentation'));
  eq(front.holdHearing('same-day-proves-cause'),denied('records-do-not-establish-one-timeline-or-cause'));
  const night=front.compareNightShift('different-handoff-rules');
  if(night.status!=='own-night-handoff-comparison')throw Error('No carried actual K9 evidence');
  eq(front.holdHearing('independent-evidence'),denied('need-own-salt-presentation'));
  readFoyer(front,'returns');enterSalt(front);
  const salt=shore(a);eq(front.holdHearing('independent-evidence'),denied('stale-visit'));
  saltPaper(salt);cross(salt,'foyer');
  const v=court(a);
  eq(v.holdHearing('independent-evidence'),denied('out-of-reach'));
  walk(v,...foyer.landing);
  const report=v.fileSaltReplyNote('documented-reply-gap');
  if(report.status!=='own-salt-reply-case-note')throw Error('No carried own Salt source pair');
  eq(v.holdHearing('independent-evidence'),denied('need-own-relay-presentation'));
  completeRelay(v);
  eq(v.holdHearing('independent-evidence'),denied('need-own-relay-presentation')); // signing a test isn't presenting advice
  const observed=v.fileControlAdvice('return-mail');
  if(observed.status!=='own-control-recommendation')throw Error('No own real teaching relay presentation');
  eq(Reflect.apply(v.holdHearing,v,['independent-evidence',{cause:true,day:'falsified',peer:'late'}]),
    denied('unexpected-hearing-input'));
  eq(v.holdHearing('same-day-proves-cause'),denied('records-do-not-establish-one-timeline-or-cause'));
  const heard=v.holdHearing('independent-evidence');
  if(heard.status!=='own-independent-evidence-hearing')throw Error('No same owner private hearing');
  const d=heard.docket;
  eq(d.key,ARCHIVE_EVIDENCE_DOCKET);
  eq(d.night,{manual:KILN_ARCHIVE_RECORDS.manual.source,revision:KILN_ARCHIVE_RECORDS.manual.version,
    handoff:KILN_ARCHIVE_RECORDS.handoff.source,foyerRoster:CASE_ORIGINALS.roster.source});
  eq(d.salt,{outbound:SALT_BEACON_STORY_ORIGINALS.outbound.source,island:SALT_BEACON_STORY_ORIGINALS.island.source,
    dayWithinSalt:SALT_BEACON_STORY_ORIGINALS.outbound.day,foyerReturns:CASE_ORIGINALS.returns.source});
  eq(d.present,{rehearsal:RELAY_REHEARSAL,priority:'return-mail',scope:'local-rehearsal-only'});
  ok(d.finding.includes('不与夜窑并成一事')&&d.remaining.includes('不足以断定同日、同因或谁下令'));
  ok(Object.isFrozen(d)&&Object.isFrozen(d.night)&&Object.isFrozen(d.salt)&&Object.isFrozen(d.present));
  for(const key of ['actor','record','receipt','reward','unlock','publicRev','Cause','closedCase'])
    ok(!Object.hasOwn(d,key)&&!Object.hasOwn(heard,key));
  const same=v.holdHearing('independent-evidence');
  ok(same.status==='own-independent-evidence-hearing'&&same.docket===d);

  const bk=kiln(b);noNightPaper(bk);cross(bk,'foyer');
  const late=court(b);beginCase(late);readFoyer(late,'returns');
  eq(late.compareNightShift('different-handoff-rules'),denied('need-own-carried-night-copy'));
  eq(late.fileSaltReplyNote('documented-reply-gap'),denied('need-own-carried-salt-log'));
  eq(Reflect.apply(late.holdHearing,v,['independent-evidence',d]),denied('unexpected-hearing-input'));
  eq(late.holdHearing('independent-evidence'),denied('need-own-night-presentation'));

  walk(v,...reverse(foyer.freight));
  const pending=get(v.prepareCrossing());
  eq(v.holdHearing('independent-evidence'),denied('crossing-pending'));
  eq(pending.cancel(),{status:'cancelled'});
  eq(pending.cross(),denied('cancelled'));
  cross(v,'kiln');
  eq(v.holdHearing('independent-evidence'),denied('stale-visit'));
  cross(kiln(a),'foyer');
  const returned=court(a);
  walk(returned,...foyer.freight);
  const reread=returned.holdHearing('independent-evidence');
  ok(reread.status==='own-independent-evidence-hearing'&&reread.docket===d);
  eq(late.holdHearing('independent-evidence'),denied('need-own-night-presentation'));
});

test('FND842-2 independently earned Night and relay still cannot replace Salt; old #824 has no hearing outlet',()=>{
  const one=createArchiveEvidenceHearing({...opts,authorizedActors:['late'],saveEpoch:'own-new'}).members[0]!.local;
  const k=kiln(one);nightPaper(k);cross(k,'foyer');
  const v=court(one);beginCase(v);
  eq(v.compareNightShift('different-handoff-rules').status,'own-night-handoff-comparison');
  readFoyer(v,'returns');
  completeRelay(v);
  eq(v.fileControlAdvice('inspection').status,'own-control-recommendation');
  eq(v.holdHearing('independent-evidence'),denied('need-own-salt-presentation'));
  eq(v.fileSaltReplyNote('documented-reply-gap'),denied('need-own-carried-salt-log'));

  const standard=createSaltArchiveCasePassage({...opts,mode:'in-process-salt-archive-case-passage@1'});
  const old=standard.members[0]!.local;
  const nk=old.current();
  if(nk.land!=='kiln')throw Error('Legacy starts at its real Night body');
  walk(nk,...cave.creek,...cave.fork.slice(1),...cave.retreat.slice(1),...cave.archive.slice(1),...KILN_ARCHIVE_WALK.slice(1));
  const ready=nk.prepareCrossing();
  if(ready.status!=='crossing-prepared')throw Error('Legacy native K9 lost');
  eq(ready.ticket.cross(),{status:'arrived',land:'foyer'});
  ok(!Object.hasOwn(old.current(),'holdHearing'));
  let rejects=0;
  try{createArchiveEvidenceHearing({...opts,mode:'in-process-salt-archive-case-passage@1'} as never);}catch{rejects++;}
  try{createSaltArchiveCasePassage(opts as never);}catch{rejects++;}
  eq(rejects,2);
});
report('WS-FND-842');
