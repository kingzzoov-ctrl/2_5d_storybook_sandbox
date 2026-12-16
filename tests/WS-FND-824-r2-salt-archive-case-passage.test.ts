import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import {
  createSaltArchiveCasePassage, SALT_REPLY_CASE_NOTE, type SaltArchiveCasePassageOptions,
} from '../server/src/sim/r2_salt_archive_case_passage.ts';
import { CLOCKWORK_CASE_RELAY_MAP } from '../server/src/sim/r2_clockwork_archive_relay_gallery.ts';
import { createSaltBeaconStory, type SaltBeaconStoryOptions } from '../server/src/sim/r2_salt_tide_beacon_story.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES as a, ARCHIVE_ROADS as foyer } from '../server/src/world/chapters/clockwork_archive_scene.ts';
import { CASE_ORIGINALS, KILN_ARCHIVE_K9_MAP, KILN_ARCHIVE_WALK } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import { KILN_ROADS as cave } from '../server/src/world/chapters/night_kiln_scene.ts';
import { SALT_TIDE_NODES as n, SALT_TIDE_ROADS as coast, type SaltTideCell } from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  SALT_ARCHIVE_CUT, SALT_ARCHIVE_LANDING_MAP, SALT_ARCHIVE_POST, SALT_ARCHIVE_WALK, buildSaltArchiveLandingScene,
} from '../server/src/world/chapters/salt_archive_landing_scene.ts';
import {
  buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_EVIDENCE, SALT_BEACON_STORY_MAP, SALT_BEACON_STORY_ORIGINALS,
} from '../server/src/world/chapters/salt_tide_beacon_story_scene.ts';

const opts:SaltArchiveCasePassageOptions={
  mode:'in-process-salt-archive-case-passage@1',backend:'memory',contentKey:ARCHIVE_CONTENT,
  kilnMap:KILN_ARCHIVE_K9_MAP,foyerMap:CLOCKWORK_CASE_RELAY_MAP,saltMap:SALT_ARCHIVE_LANDING_MAP,
  worldSaveId:'salt-archive-824',saveEpoch:'same-case',authorizedActors:['author','late'],invitedPair:null,
};
type Owner=ReturnType<typeof createSaltArchiveCasePassage>['members'][number]['local'];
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

test('FND824-1 K9 and T10 are different real cuts; the same owner brings an independently earned Salt record into their original case',()=>{
  const g=createSaltArchiveCasePassage(opts), a0=g.members[0]!.local, late=g.members[1]!.local;
  const w=kiln(a0);nightPaper(w);
  const original=cross(w,'foyer');
  const f=court(a0);
  eq(feet(f),{x:5.5,y:14.5,z:0});
  eq(f.prepareSaltLanding(),denied('no-own-p1-footing')); // P0 is not P1
  walk(f,...foyer.freight);
  eq(f.openCase('roster').status,'own-case-open');
  readFoyer(f,'roster');eq(f.fileLead().status,'own-inquiry-slip');
  eq(f.compareNightShift('different-handoff-rules').status,'own-night-handoff-comparison');
  readFoyer(f,'returns');
  eq(f.fileSaltReplyNote('documented-reply-gap'),denied('need-own-carried-salt-log'));
  const oldCase=a0.caseBook();
  const coastal=enterSalt(f), s=shore(a0);
  eq(feet(s),{x:82.5,y:14.5,z:0});
  eq(f.openCase('returns'),denied('stale-visit'));
  eq(original.cross(),{status:'arrived',land:'foyer'});
  eq(shore(a0),s); // old success only replays a reply
  eq(s.notice(),denied('out-of-reach'));
  saltPaper(s);
  const stop=get(s.prepareCrossing());
  eq(s.move(0,.25),denied('crossing-pending'));
  eq(stop.cancel(),{status:'cancelled'});
  eq(stop.cross(),denied('cancelled'));
  cross(s,'foyer');
  const back=court(a0);
  eq(feet(back),{x:5.5,y:26.5,z:0});
  eq(back.prepareCrossing(),denied('no-own-freight-footing'));
  eq(back.fileSaltReplyNote('documented-reply-gap'),denied('out-of-reach'));
  eq(s.fileLog('reply-window-denied'),denied('stale-visit'));
  walk(back,...foyer.landing);
  eq(a0.caseBook(),oldCase);
  eq(back.fileSaltReplyNote('same-event'),denied('records-do-not-share-case-date'));
  const result=back.fileSaltReplyNote('documented-reply-gap');
  if(result.status!=='own-salt-reply-case-note')throw Error('No actual brought own ledger comparison');
  const note=result.note, H=SALT_BEACON_STORY_ORIGINALS.outbound, I=SALT_BEACON_STORY_ORIGINALS.island;
  eq(note.key,SALT_REPLY_CASE_NOTE);
  eq(note.outbound,{source:H.source,version:H.version,day:H.day});
  eq(note.island,{source:I.source,version:I.version,day:I.day});
  eq(note.foyerSource,CASE_ORIGINALS.returns.source);
  ok(note.boundary.includes('不能证明是同一天或同一事件'));
  ok(!Object.hasOwn(note,'record')&&!Object.hasOwn(note,'cause')&&!Object.hasOwn(note,'reward'));
  eq(back.fileControlAdvice('return-mail'),denied('need-own-relay-study')); // this is not the distinct #820 rehearsal
  eq(late.caseBook(),{lead:null,read:[],filed:null});
  walk(back,...reverse(foyer.freight));cross(back,'kiln');
  eq(back.fileSaltReplyNote('documented-reply-gap'),denied('stale-visit'));
  eq(coastal.cross(),{status:'arrived',land:'salt'});
  cross(kiln(a0),'foyer');
  const revisit=court(a0);walk(revisit,...foyer.freight);
  const duplicate=revisit.fileSaltReplyNote('documented-reply-gap');
  ok(duplicate.status==='own-salt-reply-case-note'&&duplicate.note===note);
});

test('FND824-2 unstarted late visits can return from the coast and can never substitute copied same-session evidence',()=>{
  const g=createSaltArchiveCasePassage(opts), first=g.members[0]!.local, late=g.members[1]!.local;
  const w=kiln(first);noNightPaper(w);cross(w,'foyer');
  const firstF=court(first);walk(firstF,...foyer.freight);enterSalt(firstF);
  const own=shore(first);saltPaper(own);cross(own,'foyer');
  const prior=kiln(late);noNightPaper(prior);cross(prior,'foyer');
  const later=court(late);walk(later,...foyer.freight);
  eq(later.openCase('returns').status,'own-case-open');readFoyer(later,'returns');
  eq(later.fileLead().status,'own-inquiry-slip');
  enterSalt(later);
  const portable=shore(late);
  const b=feet(portable);ok(b.x>=82.5&&b.x<=82.75&&b.y===14.5);
  eq(portable.readOriginal('island'),denied('need-own-modern-work'));
  const pending=get(portable.prepareCrossing());
  eq(portable.view(),denied('crossing-pending'));
  eq(pending.cancel(),{status:'cancelled'});
  cross(portable,'foyer');
  const f=court(late);walk(f,...foyer.landing);
  eq(Reflect.apply(f.fileSaltReplyNote,null,['documented-reply-gap',{key:SALT_BEACON_STORY_EVIDENCE,actor:'author',day:'节庆最后一轮'}]),
    denied('need-own-carried-salt-log'));
  eq(f.compareNightShift('different-handoff-rules'),denied('need-own-case-and-roster'));
  ok(late.caseBook().filed?.firstLead==='returns');
  // The original witness retains access despite the other visitor’s route.
  const earlier=court(first);walk(earlier,...foyer.landing);eq(earlier.openCase('returns').status,'own-case-open');
  readFoyer(earlier,'returns');eq(earlier.fileLead().status,'own-inquiry-slip');
  eq(earlier.fileSaltReplyNote('documented-reply-gap').status,'own-salt-reply-case-note');
  const fresh=createSaltArchiveCasePassage({...opts,saveEpoch:'fresh'}).members[0]!.local;
  eq(fresh.caseBook(),{lead:null,read:[],filed:null});
});

test('FND824-3 only the visible dry cliff strip is opted in; legacy Salt and other entrances stay closed',()=>{
  const old=buildSaltTideBeaconStoryScene(), scene=buildSaltArchiveLandingScene();
  const pos=([x,y]:SaltTideCell)=>y*old.engineSize+x;
  eq(old.tiles[pos(SALT_ARCHIVE_CUT)]?.obj,351);
  eq(scene.tiles[pos(SALT_ARCHIVE_CUT)]?.obj,0);
  eq(scene.tiles[pos(SALT_ARCHIVE_POST.at)]?.obj,SALT_ARCHIVE_POST.obj);
  eq(scene.tiles[pos(n.cloudClosed)]?.obj,351);eq(scene.tiles[pos(n.arenaClosed)]?.obj,351);
  let delta=0;
  for(let y=0;y<old.height;y++)for(let x=0;x<old.width;x++){
    if(packTile(old.tiles[pos([x,y])]!)===packTile(scene.tiles[pos([x,y])]!))continue;
    delta++;ok(x>=67&&x<=83&&y>=13&&y<=22);
  }
  ok(delta>0);
  const legacy:SaltBeaconStoryOptions={...opts,mode:'in-process-salt-beacon-story',mapVersion:SALT_BEACON_STORY_MAP,entry:'riverBank'};
  const oldGame=createSaltBeaconStory({
    mode:legacy.mode,backend:legacy.backend,contentKey:legacy.contentKey,mapVersion:legacy.mapVersion,
    entry:legacy.entry,worldSaveId:legacy.worldSaveId,saveEpoch:legacy.saveEpoch,authorizedActors:legacy.authorizedActors,invitedPair:legacy.invitedPair,
  });
  const state=oldGame.view(oldGame.seats[0]!.seat);
  if(state.status!=='view')throw Error('Legacy body missing');
  eq(state.position,{x:10.5,y:35.5,z:0});
  ok(!Object.hasOwn(oldGame,'verifyOwnArchiveCut'));
  for(const patch of [{saltMap:SALT_BEACON_STORY_MAP},{worldSaveId:''},{requestedActor:'author'},{coords:[82,14]},{backend:'data'}]){
    let failed=false;try{createSaltArchiveCasePassage({...opts,...patch} as SaltArchiveCasePassageOptions);}catch{failed=true;}
    ok(failed);
  }
});
report('WS-FND-824');
