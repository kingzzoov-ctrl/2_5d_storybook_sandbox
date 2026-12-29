/** Callable by a verified R2 host only. No login, listener, default realm or preview seats.
 * The durable active visit is canonical. The room materializes/rebuilds a body from
 * that record before accepting input; an old body cannot mutate the destination. */
import { SqliteDb, assertNotK8T1DryAllocationForOldLowlands,isOriginalFormalD2NativeRaw,readOriginalNodeSqliteNativeTransactionActive,
  mustHoldOriginalFormalLowlandsOutsideService } from '../db/driver.sqlite.ts';
import { advanceOriginalFormalRoomConstruction,type OriginalFormalVisitConstruction } from './r2_original_formal_install_window.ts';
import { AccessMode, getRoom, RoomStatus } from '../db/repo.ts';
import type { RoomRuntime, TrustedVisitLanding } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { CREEK_EARLY_BRANCH_GEOGRAPHY } from '../world/chapters/r2_creek_early_branch_geography.ts';
import { WINDPASS_NODES, WINDPASS_ROADS } from '../world/chapters/crimson_windpass_scene.ts';
import { approach as gatePair,gateAt,type LowlandsArea } from './r2_lowlands_gates.ts';
import { CREEK_ORCHARD_PADS as north } from '../world/chapters/creek_orchard_thresholds.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import { CREEK_KILN_SOUTH_ACTIVE_DDL,CREEK_KILN_SOUTH_LOOP_DDL,readOriginalCreekKilnSouthWestArrival } from './r2_creek_kiln_south_first_loop.ts';
import { CREEK_KILN_SOUTH_FIRST_LOOP,CREEK_KILN_SOUTH_LANDINGS } from './r2_lowlands_creek_kiln_terrain.ts';
import type { OrchardChapterRoot } from '../quests/r2_orchard_first_chapter.ts';
import { DAWN_TOWN_NODES } from '../world/chapters/dawn_town_scene.ts';
import { DAWN_CREEK_THRESHOLDS as pads } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { installFormalCreekChapter, FORMAL_CREEK_REGISTRATION, type FormalCreekHost,
  type CreekNativeStoryBodyOperation,type CreekOwnD2SelectedPin } from '../quests/r2_creek_bay_chapter.ts';
import { bindR2RegionContent, R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE,
  type R2ContentHostPort, type R2OpenedContentDomain } from '../world/r2_region_content_registry.ts';

const town=pads.town.area, creek=pads.creek.area;
const orchard=north.orchard.area,kiln='night-kiln';
type Area=LowlandsArea;
type OriginalArea=Exclude<Area,'crimson-windpass'|'night-kiln'>;
const placement=Object.freeze({[town]:pads.town,[creek]:pads.creek,[orchard]:north.orchard});
type Foot=readonly [number,number];
type Position=Readonly<{x:number;y:number;z:number}>;
const ownKeys=['dawn-town:empty-bucket','dawn-town:first-shift','dawn-town:first-return-bookmark'] as const;
type DawnFact=typeof ownKeys[number];
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const area=(v:unknown):v is OriginalArea=>v===town||v===creek||v===orchard;
const reason=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const center=([x,y]:Foot)=>Object.freeze({x:x+.5,y:y+.5,z:0});
const onPad=(p:Position,[x,y]:Foot)=>p.z===0&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.floor(p.x)===x&&Math.floor(p.y)===y;
const sameFoot=(a:Foot,b:Foot)=>a[0]===b[0]&&a[1]===b[1];
const UNCONFIRMED_CROSSING=Object.freeze({status:'crossing-commit-unconfirmed' as const});
const ORCHARD_WORLD_SAVE_HELD=reason('orchard-world-save-unconfirmed');

/** Do not interpret a missing or unreadable engine status as an idle connection. */
export function dawnCreekTransactionState(db:SqlConnection):'idle'|'active'|'unknown' {
  try {
    const state=db.isTransactionActive?.();
    return state===false?'idle':state===true?'active':'unknown';
  } catch {return 'unknown';}
}

export interface FormalDawnCreekDomain {
  readonly worldNamespace:typeof R2_REGION_NAMESPACE;
  readonly contentRevision:typeof R2_REGION_CONTENT_REVISION;
  readonly worldSaveId:string;
  readonly saveEpoch:string;
}
export interface TrustedDawnCreekSeat extends FormalDawnCreekDomain {
  readonly actorId:string;
  readonly region:Area;
  /** Initial install visit is zero; each committed crossing advances it. */
  readonly visit:number;
}
export interface FormalDawnWorkReceipt extends FormalDawnCreekDomain {
  readonly actorId:string; readonly mapVersion:typeof pads.town.version;
  readonly fact:DawnFact; readonly eventId:string; readonly committed:true;
}
type ActiveBody=Readonly<{region:Area;mapVersion:string;visit:number;position:Position}>;
type ChapterUpstream<S> = Omit<FormalCreekHost<S>,'actorOf'|'bodyOf'|'ownDawnBookmark'|'ownCrossing'>;
export interface TrustedDawnCreekRuntime<S,J> {
  /** An outstanding action may pause both rooms without closing their content. */
  readonly actionPaused?:()=>boolean;
  /** The explicit two-room host adds its character writes to these existing
   * transactions. Hooks must throw on any missing receipt to abort the visit. */
  readonly characterWrites?: {
    begin(actor:string):void;
    transfer(actor:string,region:Area,visit:number,destination:Area):void;
    verify(actor:string,region:Area,visit:number):void;
  };
  /** Existing normal admission grants a character before an active visit lease.
   * This is separate from action sessions, which cannot reissue themselves. */
  admissionOf(join:J):Readonly<FormalDawnCreekDomain & {actorId:string}>|null;
  /** Metadata must describe the very connection used by the two writing adapters. */
  openedSave():Readonly<{connection:SqlConnection;domain:FormalDawnCreekDomain}>|null;
  /** Dedicated room locks and opened save headers, not browser-claimed metadata. */
  roomContent(region:Area):R2ContentHostPort|null;
  /** Existing verifier maps an opaque server session/lease to its current actor, or null. */
  seatOf(session:S):TrustedDawnCreekSeat|null;
  /** An actor already owns a verifiable durable R2 character before a route can exist. */
  hasOwnCharacter(actorId:string):boolean;
  authoritativeBody(actorId:string):ActiveBody|null;
  committedDawnWork(actorId:string,fact:DawnFact):FormalDawnWorkReceipt|null;
  /** Actual authoritative stands/collision and current loader are all required.
   * Same-room turn queues must serialize input, realm revoke and collision changes
   * with these synchronous calls; do not call from a transport/async effect. */
  canStand(region:Area,version:string,foot:Foot,actorId:string):boolean;
  /** Installed only with the third room and the same guarded character writer. */
  orchardBanksClear?(actor:string,returningFromOrchard?:boolean):boolean;
  /** Separate local read proof. The original route never supplies it. */
  ownsOrchardChapterOrigin?(s:S,root:OrchardChapterRoot,step:1|2|3|4):boolean;
  /** Only the separately approved fresh active variant, never #777 sealed-only. */
  readonly firstWindpassLoop?:Readonly<{revision:typeof CREEK_WINDPASS_FIRST_LOOP;installation:string}>;
  /** Distinct cold Lowlands installation, never an older regional selector. */
  readonly firstKilnSouthLoop?:Readonly<{revision:typeof CREEK_KILN_SOUTH_FIRST_LOOP;installation:string}>;
  /** C1 reads real water, committed work/outbox and completion-time party state. */
  creek:ChapterUpstream<S>;
}
type OpenedIdentity=Pick<R2OpenedContentDomain,'worldNamespace'|'contentRevision'|'worldSaveId'|'saveEpoch'>;
const sameSave=(a:OpenedIdentity,b:OpenedIdentity)=>
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

export function installR2FormalDawnCreek<S,J>(db:SqlConnection, scope:FormalDawnCreekDomain, host:TrustedDawnCreekRuntime<S,J>,
    exclusiveConstruction?:OriginalFormalVisitConstruction) {
  const domain=Object.freeze({...scope});
  const originalOwnerFileAllowed=(stage:'enter-visits'|'write-visits')=>exclusiveConstruction===undefined?
    !mustHoldOriginalFormalLowlandsOutsideService(db):
    advanceOriginalFormalRoomConstruction(db,domain,exclusiveConstruction.ticket,
      {stage,dawn:exclusiveConstruction.dawn,creek:exclusiveConstruction.creek});
  if(!originalOwnerFileAllowed('enter-visits'))
    throw Error('Original formal owner format requires its own installed visit service');
  assertNotK8T1DryAllocationForOldLowlands(db);
  if(domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION||
      !id(domain.worldSaveId)||!id(domain.saveEpoch)) throw Error('Expected the approved formal R2 save and revision');
  const approach=FORMAL_CREEK_REGISTRATION.approach;
  if(FORMAL_CREEK_REGISTRATION.mapVersion!==pads.creek.version||!sameFoot(approach.townFoot,pads.town.crossing)||
      !sameFoot(approach.creekFoot,pads.creek.crossing)||!sameFoot(approach.receivingStand,pads.creek.landmark)||
      approach.firstRoad!==pads.creek.road)throw Error('C1 and the formal threshold disagree');
  function binds(region:OriginalArea) {
    const port=host.roomContent(region);
    const real=(d:R2OpenedContentDomain|null)=>d&&sameSave(d,domain)&&d.regionKey===region&&
      d.mapVersion===placement[region].version?d:null;
    return port?bindR2RegionContent({
      readRoomDomain:()=>real(port.readRoomDomain()),
      readOpenedSaveDomain:()=>real(port.readOpenedSaveDomain()),
    }):null;
  }
  function connectedSave() {
    const opened=host.openedSave();
    return !!opened&&opened.connection===db&&sameSave(opened.domain,domain);
  }
  if(!connectedSave())throw Error('The selected database is not the approved opened save');
  const home=binds(town),away=binds(creek);
  if(home?.status!=='content-bound'||away?.status!=='content-bound') throw Error('Must bind both approved rooms to the same opened save');
  const left=home,right=away;
  let pendingCrossing:typeof UNCONFIRMED_CROSSING|null=null;
  let attempt:{actor:string;region:Area;destination:Area;visit:number;request:string}|null=null;
  function holdUnconfirmedCrossing() {
    pendingCrossing=UNCONFIRMED_CROSSING;
    return UNCONFIRMED_CROSSING;
  }
  function joint() {
    // An unresolved commit blocks this installation, without retiring its content.
    if(pendingCrossing!==null||host.actionPaused?.()===true)return false;
    try {
      if(connectedSave()&&left.current().status==='current-content'&&right.current().status==='current-content')return true;
    } catch { /* Losing the opened store revokes this adapter, not just this request. */ }
    left.retire();right.retire();
    return false;
  }
  const key=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision];
  const hasOrchard=!!host.orchardBanksClear&&!!host.characterWrites;
  const windBoot=host.firstWindpassLoop,southBoot=host.firstKilnSouthLoop;
  if(southBoot&&(windBoot||hasOrchard||!host.characterWrites||southBoot.revision!==CREEK_KILN_SOUTH_FIRST_LOOP||
      !id(southBoot.installation)||dawnCreekTransactionState(db)!=='idle'||db.get(
        "SELECT 1 FROM main.sqlite_schema WHERE name IN ('r2_dawn_creek_active_visit','r2_dawn_creek_physical_crossing','r2_lowlands_creek_kiln_south_loop_v1') LIMIT 1",[])))
    throw Error('Creek South needs its own verified new Lowlands session ledger');
  if(windBoot&&(!hasOrchard||windBoot.revision!==CREEK_WINDPASS_FIRST_LOOP||!id(windBoot.installation)||
      dawnCreekTransactionState(db)!=='idle'||db.get(
        "SELECT 1 FROM main.sqlite_schema WHERE name IN ('r2_dawn_creek_active_visit','"+loopTable+"') LIMIT 1",[])))
    throw Error('First Windpass visit requires a fresh separately approved Lowlands writer schema');
  const areas=windBoot?"'dawn-town','creek-bay','orchard-valley','crimson-windpass'":
    hasOrchard?"'dawn-town','creek-bay','orchard-valley'":"'dawn-town','creek-bay'";
  const activeVisitDdl=southBoot?CREEK_KILN_SOUTH_ACTIVE_DDL:`CREATE TABLE IF NOT EXISTS r2_dawn_creek_active_visit (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit >= 0), region TEXT NOT NULL CHECK(region IN (${areas})),
    map TEXT NOT NULL, foot_x INTEGER NOT NULL, foot_y INTEGER NOT NULL,
    PRIMARY KEY(world_save,save_epoch,content_rev,actor)
  ) STRICT`;
  const physicalCrossingDdl=`CREATE TABLE IF NOT EXISTS r2_dawn_creek_physical_crossing (
    id INTEGER PRIMARY KEY, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL,
    actor TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit > 0), source TEXT NOT NULL,
    destination TEXT NOT NULL, old_map TEXT NOT NULL, new_map TEXT NOT NULL, request_id TEXT NOT NULL,
    UNIQUE(world_save,save_epoch,content_rev,actor,visit),
    UNIQUE(world_save,save_epoch,content_rev,actor,request_id)
  ) STRICT`;
  const installNativeVisits=()=>{
    if(!originalOwnerFileAllowed('write-visits'))
      throw Error('Original formal owner format cannot use the old visit schema');
    assertNotK8T1DryAllocationForOldLowlands(db);
    db.exec(`${activeVisitDdl};\n  ${physicalCrossingDdl};`);
  };
  if(southBoot){
    db.transaction(()=>{
      if(dawnCreekTransactionState(db)!=='active'||!connectedSave())throw Error('No original Creek South visit installation root');
      installNativeVisits();
      db.exec(CREEK_KILN_SOUTH_LOOP_DDL.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true)||
          !exactOriginalCreekWitnessTable(db,'r2_lowlands_creek_kiln_south_loop_v1',CREEK_KILN_SOUTH_LOOP_DDL,true,true)||
          dawnCreekTransactionState(db)!=='active'||!connectedSave())throw Error('Unconfirmed selected Creek South visit schema');
    });
    if(dawnCreekTransactionState(db)!=='idle'||!connectedSave())throw Error('Unconfirmed Creek South visit installation');
  }else installNativeVisits();
  if(hasOrchard)db.exec(`CREATE TABLE IF NOT EXISTS r2_lowlands_orchard_entry_v1(
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit>1), west_id INTEGER NOT NULL CHECK(west_id>0),
    request_id TEXT NOT NULL, evidence TEXT NOT NULL CHECK(evidence='creek-bay:return-water-witness'),
    route TEXT NOT NULL CHECK(route IN ('repair','courier','ecology')), via TEXT NOT NULL CHECK(via IN ('self','team')),
    PRIMARY KEY(world_save,save_epoch,content_rev,actor,visit),
    UNIQUE(world_save,save_epoch,content_rev,actor,request_id)) STRICT;`);
  if(windBoot)db.exec(CREEK_WINDPASS_FIRST_LOOP_SCHEMA);
  const self=(actor:string)=>[...key,actor];
  const where='world_save=? AND save_epoch=? AND content_rev=? AND actor=?';
  function orchardOrigin(actor:string,visit:number){
    if(!hasOrchard||visit<2)return null;
    const proof=db.get('SELECT west_id,request_id,evidence,route,via FROM r2_lowlands_orchard_entry_v1 WHERE '+
      where+' AND visit=?',[...self(actor),visit]);
    if(!proof||typeof proof.west_id!=='number'||!Number.isSafeInteger(proof.west_id)||proof.west_id<=0||
        !id(proof.request_id)||proof.evidence!=='creek-bay:return-water-witness'||
        !['repair','courier','ecology'].includes(String(proof.route))||
        !(proof.via==='self'||proof.via==='team'))return null;
    const entry=crossingRow(actor,proof.request_id);
    if(entry?.visit!==visit||entry.source!==creek||entry.destination!==orchard||
        entry.old_map!==north.creek.version||entry.new_map!==north.orchard.version)return null;
    const original=db.get('SELECT id FROM r2_dawn_creek_physical_crossing WHERE '+where+
      ' AND id=? AND visit<? AND source=? AND destination=? AND old_map=? AND new_map=?',
      [...self(actor),proof.west_id,visit,town,creek,pads.town.version,pads.creek.version]);
    return original?.id===proof.west_id?proof.west_id:null;
  }
  function windpassArrival(actor:string,region:'creek-bay'|'crimson-windpass',visit:number){
    if(!windBoot||!Number.isSafeInteger(visit))return null;
    const row=db.get('SELECT * FROM main.'+loopTable+' WHERE '+where,self(actor));
    if(!row||row.installation!==windBoot.installation||!Number.isSafeInteger(row.from_visit)||
        typeof row.from_visit!=='number'||row.from_visit<1||row.from_visit>Number.MAX_SAFE_INTEGER-2||
        !id(row.out_request)||typeof row.west_id!=='number'||!Number.isSafeInteger(row.west_id)||row.west_id<=0)
      return null;
    const west=db.get('SELECT id,source,destination,old_map,new_map FROM main.r2_dawn_creek_physical_crossing WHERE '+
      where+' AND visit=?',[...self(actor),row.from_visit]);
    const out=crossingRow(actor,row.out_request);
    if(west?.id!==row.west_id||west.source!==town||west.destination!==creek||
        west.old_map!==pads.town.version||west.new_map!==pads.creek.version||out?.source!==creek||
        out.destination!==firstWind||out.visit!==row.from_visit+1||
        out.old_map!==pads.creek.version||out.new_map!==WINDPASS_FIRST_VISIT_MAP)return null;
    if(region===firstWind)return visit===row.from_visit+1&&row.return_request===null?row.west_id:null;
    if(visit!==row.from_visit+2||!id(row.return_request)||row.return_request===row.out_request)return null;
    const back=crossingRow(actor,row.return_request);
    return back?.source===firstWind&&back.destination===creek&&back.visit===visit&&
      back.old_map===WINDPASS_FIRST_VISIT_MAP&&back.new_map===pads.creek.version?row.west_id:null;
  }
  function readVisit(actor:string) {
    const row=db.get('SELECT visit,region,map,foot_x,foot_y FROM r2_dawn_creek_active_visit WHERE '+where,self(actor));
    if(!row||typeof row.visit!=='number'||!Number.isSafeInteger(row.visit)||row.visit<0)return null;
    if(southBoot&&(row.region===kiln||(row.region===creek&&
        row.foot_x===CREEK_KILN_SOUTH_LANDINGS[creek].at[0]&&row.foot_y===CREEK_KILN_SOUTH_LANDINGS[creek].at[1]))){
      const region=row.region,pad=CREEK_KILN_SOUTH_LANDINGS[region];
      return row.map===pad.map&&row.foot_x===pad.at[0]&&row.foot_y===pad.at[1]&&
        readOriginalCreekKilnSouthWestArrival(db,domain,southBoot.installation,actor,region,row.visit)!==null?
        Object.freeze({region,mapVersion:pad.map,visit:row.visit,returnPosition:center(pad.at)}):null;
    }
    if(windBoot&&(row.region===firstWind||(row.region===creek&&
        row.foot_x===creekBranch.standingCell[0]&&row.foot_y===creekBranch.standingCell[1]))){
      const region=row.region, pad=CREEK_WINDPASS_FIRST_FEET[region];
      return row.map===pad.map&&row.foot_x===pad.foot[0]&&row.foot_y===pad.foot[1]&&
        windpassArrival(actor,region,row.visit)!==null?
        Object.freeze({region,mapVersion:pad.map,visit:row.visit,returnPosition:center(pad.foot)}):null;
    }
    if(!area(row.region))return null;
    const map=placement[row.region];
    let designated:Foot=DAWN_TOWN_NODES.gate;
    if(row.visit===0){
      if(row.region!==town)return null;
    }else{
      const arrival=db.get('SELECT source,destination,old_map,new_map FROM r2_dawn_creek_physical_crossing WHERE '+
        where+' AND visit=?',[...self(actor),row.visit]);
      if(!area(arrival?.source)||arrival?.destination!==row.region)return null;
      const pair=gatePair(arrival.source,row.region);
      if(!pair||pair.source.version!==arrival.old_map||pair.target.version!==arrival.new_map)return null;
      if(row.region===orchard&&!orchardOrigin(actor,row.visit))return null;
      if(arrival.source===orchard&&!orchardOrigin(actor,row.visit-1))return null;
      designated=pair.target.crossing;
    }
    if(row.map!==map.version||row.foot_x!==designated[0]||row.foot_y!==designated[1])return null;
    return Object.freeze({region:row.region,mapVersion:map.version,visit:row.visit,returnPosition:center(designated)});
  }
  function active(s:S) {
    if(!joint())return null;
    const claim=host.seatOf(s);
    if(!claim||!sameSave(claim,domain)||!id(claim.actorId)||!host.hasOwnCharacter(claim.actorId))return null;
    const v=readVisit(claim.actorId);
    return v&&claim.visit===v.visit&&v.region===claim.region?{actor:claim.actorId,...v}:null;
  }
  function crossingRow(actor:string,request:string) {
    return db.get('SELECT visit,source,destination,old_map,new_map FROM r2_dawn_creek_physical_crossing WHERE '+
      where+' AND request_id=?',[...self(actor),request]);
  }
  function confirmed(actor:string,request:string) {
    const row=crossingRow(actor,request);
    if(!row)return null;
    const v=readVisit(actor);
    if(!v||v.visit<1||row.visit!==v.visit||row.destination!==v.region||row.new_map!==v.mapVersion||
       !area(row.source)||row.source===v.region||row.old_map!==placement[row.source].version)
      return reason('request-from-another-visit');
    return Object.freeze({status:'crossed' as const,...v});
  }
  function ownBookmark(actor:string) {
    const facts=ownKeys.map(f=>host.committedDawnWork(actor,f));
    if(!facts.every((r,i)=>r&&sameSave(r,domain)&&r.actorId===actor&&r.mapVersion===pads.town.version&&
      r.fact===ownKeys[i]&&r.committed===true&&id(r.eventId)))return false;
    return new Set(facts.map(r=>r!.eventId)).size===ownKeys.length;
  }
  function liveBody(actor:string) {
    const v=readVisit(actor),b=host.authoritativeBody(actor);
    return v&&b&&v.visit===b.visit&&v.region===b.region&&v.mapVersion===b.mapVersion?b:null;
  }
  function incoming(actor:string) {
    const v=readVisit(actor);if(v?.region!==creek)return null;
    const returnedFromWindpass=windBoot&&onPad(v.returnPosition,creekBranch.standingCell);
    const returnedFromSouth=southBoot&&onPad(v.returnPosition,CREEK_KILN_SOUTH_LANDINGS[creek].at);
    const found=returnedFromWindpass?{id:windpassArrival(actor,creek,v.visit)}:
      returnedFromSouth?{id:readOriginalCreekKilnSouthWestArrival(db,domain,southBoot.installation,actor,creek,v.visit)}:
      onPad(v.returnPosition,north.creek.crossing)?{id:orchardOrigin(actor,v.visit-1)}:
      db.get('SELECT id FROM r2_dawn_creek_physical_crossing WHERE '+where+
      ' AND visit=? AND source=? AND destination=? AND old_map=? AND new_map=?',
      [...self(actor),v.visit,town,creek,pads.town.version,pads.creek.version]);
    return found&&typeof found.id==='number'&&Number.isSafeInteger(found.id)&&found.id>0
      ?{id:'r2-cross:'+found.id,westId:found.id,from:town,to:creek,townFoot:pads.town.crossing,creekFoot:pads.creek.crossing,actual:true as const}:null;
  }
  const creekChapter=installFormalCreekChapter<S>({
    worldNamespace:domain.worldNamespace,worldSaveId:domain.worldSaveId,saveEpoch:domain.saveEpoch,mapVersion:pads.creek.version,
  },db,{
    ...(host.creek.routeIndex?{routeIndex:host.creek.routeIndex}:{}),
    ...(host.creek.nativePair===undefined?{}:{nativePair:host.creek.nativePair}),
    actorOf:(s)=>{
      const a=active(s);
      return a?.region===creek&&liveBody(a.actor)?a.actor:null;
    },
    bodyOf:liveBody,ownDawnBookmark:ownBookmark,ownCrossing:incoming,
    safeCellAt:(x,y)=>host.creek.safeCellAt(x,y), fluid:()=>host.creek.fluid(),
    ownCommittedWork:(a,r,s)=>host.creek.ownCommittedWork(a,r,s),
    latestMinimumCommission:()=>joint()?host.creek.latestMinimumCommission():null,
    pinOwnD2Recovery:(s,pin,revision)=>joint()?host.creek.pinOwnD2Recovery?.(s,pin,revision)??null:null,
    ...(host.creek.pinOwnStandaloneJournalRead?{
      pinOwnStandaloneJournalRead(s:S,a:string){
        if(!joint())return null;
        const native=host.creek.pinOwnStandaloneJournalRead?.(s,a);
        if(!native)return null;
        const current=()=>exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true)&&native();
        return current()?current:null;
      },
    }:{}),
    ...(host.creek.pinOwnD1JournalRetry?{
      pinOwnD1JournalRetry(s:S,a:string){
        if(dawnCreekTransactionState(db)!=='idle'||!joint())return null;
        const visit=readVisit(a),west=incoming(a),native=host.creek.pinOwnD1JournalRetry?.(s,a);
        if(visit?.region!==creek||!west||!native||native.visit!==visit.visit)return null;
        const current=(inside:boolean)=>{
          if(!native.current(inside)||!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
          const now=readVisit(a),original=incoming(a);
          return now?.region===creek&&now.visit===visit.visit&&now.mapVersion===visit.mapVersion&&
            now.returnPosition.x===visit.returnPosition.x&&now.returnPosition.y===visit.returnPosition.y&&
            original?.westId===west.westId&&native.current(inside);
        };
        return current(false)?Object.freeze({visit:native.visit,current}):null;
      },
    }:{}),
    ...(host.creek.pinOwnD2JournalRetry?{
      pinOwnD2JournalRetry(s:S,a:string){
        if(dawnCreekTransactionState(db)!=='idle'||!joint())return null;
        const visit=readVisit(a),west=incoming(a),native=host.creek.pinOwnD2JournalRetry?.(s,a);
        if(visit?.region!==creek||!west||!native||native.visit!==visit.visit)return null;
        const current=(inside:boolean)=>{
          if(!native.current(inside)||!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
          const now=readVisit(a),original=incoming(a);
          return now?.region===creek&&now.visit===visit.visit&&now.mapVersion===visit.mapVersion&&
            now.returnPosition.x===visit.returnPosition.x&&now.returnPosition.y===visit.returnPosition.y&&
            original?.westId===west.westId&&native.current(inside);
        };
        return current(false)?Object.freeze({visit:native.visit,current}):null;
      },
    }:{}),
    ...(host.creek.pinOwnD2Selected?{
      pinOwnD2Selected(s:S,a:string):CreekOwnD2SelectedPin|null{
        // A genuine separately selected native file is required before the
        // optional upstream callback is even observed. No old WEST/host
        // structural callback can substitute for this private edition.
        if(hasOrchard||windBoot||southBoot||dawnCreekTransactionState(db)!=='idle'||
           !isOriginalFormalD2NativeRaw(db)||!joint())return null;
        const seat=active(s),visit=readVisit(a),west=incoming(a);
        if(seat?.actor!==a||seat.region!==creek||seat.visit!==1||visit?.region!==creek||visit.visit!==1||
           visit.mapVersion!==pads.creek.version||!onPad(visit.returnPosition,pads.creek.crossing)||!west||
           west.from!==town||west.to!==creek||west.actual!==true)return null;
        // Exactly the same authored original first crossing table and both
        // unique indexes as the old physical first WEST history reader.
        function tableKnown(){
          const name='r2_dawn_creek_physical_crossing',k1='sqlite_autoindex_'+name+'_1',k2='sqlite_autoindex_'+name+'_2';
          const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? OR name COLLATE NOCASE=? OR name COLLATE NOCASE=?',
            [name,name,k1,k2]),table=rows.find(r=>r.type==='table'&&r.name===name&&r.tbl_name===name);
          const norm=(text:string)=>text.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
          const declared=db.all(`PRAGMA main.table_list('${name}')`,[]),one=declared[0];
          if(rows.length!==3||declared.length!==1||one?.name!==name||one.schema!=='main'||one.type!=='table'||one.strict!==1||one.wr!==0||
             typeof table?.sql!=='string'||norm(table.sql)!==norm(physicalCrossingDdl))return false;
          const indexes=db.all(`PRAGMA main.index_list('${name}')`,[]);
          return indexes.length===2&&([[k1,'visit'],[k2,'request_id']] as const).every(([key,last])=>{
            if(!rows.some(r=>r.name===key&&r.tbl_name===name&&r.type==='index'&&r.sql===null)||
               !indexes.some(r=>r.name===key&&r.unique===1&&r.origin==='u'&&r.partial===0))return false;
            const cols=db.all(`PRAGMA main.index_info('${key}')`,[]),expected=['world_save','save_epoch','content_rev','actor',last];
            return cols.length===expected.length&&cols.every((c,i)=>c.seqno===i&&c.name===expected[i]);
          });
        }
        const visitImage=visit,westImage=west;
        const history=(inside:boolean)=>{
          try{
            if(pendingCrossing!==null||attempt!==null||dawnCreekTransactionState(db)!==(inside?'active':'idle')||
               readOriginalNodeSqliteNativeTransactionActive(db)!==inside||!isOriginalFormalD2NativeRaw(db)||
               db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined||
               !exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true)||!tableKnown())return null;
            const rows=db.all('SELECT id,visit,source,destination,old_map,new_map,request_id FROM main.r2_dawn_creek_physical_crossing WHERE '+
              where+' ORDER BY visit LIMIT 2',self(a)),row=rows[0],now=readVisit(a),arrival=incoming(a);
            if(rows.length!==1||!row||row.id!==westImage.westId||row.visit!==1||row.source!==town||row.destination!==creek||
               row.old_map!==pads.town.version||row.new_map!==pads.creek.version||!id(row.request_id)||
               now?.region!==creek||now.visit!==1||now.mapVersion!==visitImage.mapVersion||
               now.returnPosition.x!==visitImage.returnPosition.x||now.returnPosition.y!==visitImage.returnPosition.y||
               arrival?.westId!==westImage.westId||!isOriginalFormalD2NativeRaw(db)||readOriginalNodeSqliteNativeTransactionActive(db)!==inside)return null;
            return JSON.stringify([row.id,row.visit,row.source,row.destination,row.old_map,row.new_map,row.request_id]);
          }catch{return null;}
        };
        const before=history(false),native=host.creek.pinOwnD2Selected?.(s,a);
        if(before===null||native?.visit!==1||!native.current(false)||history(false)!==before)return null;
        const current=(inside:boolean)=>{
          try{return history(inside)===before&&native.current(inside)&&history(inside)===before;}
          catch{return false;}
        };
        return current(false)?Object.freeze({visit:1 as const,token:native.token,current}):null;
      },
    }:{}),
    ...(host.creek.pinOwnD3JournalRetry?{
      pinOwnD3JournalRetry(s:S,a:string,token:string,revision:number,terrainRevision:number){
        if(dawnCreekTransactionState(db)!=='idle'||!joint())return null;
        const visit=readVisit(a),west=incoming(a),native=host.creek.pinOwnD3JournalRetry?.(s,a,token,revision,terrainRevision);
        if(visit?.region!==creek||!west||!native||native.visit!==visit.visit)return null;
        const current=(inside:boolean)=>{
          if(!native.current(inside)||!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
          const now=readVisit(a),original=incoming(a);
          return now?.region===creek&&now.visit===visit.visit&&now.mapVersion===visit.mapVersion&&
            now.returnPosition.x===visit.returnPosition.x&&now.returnPosition.y===visit.returnPosition.y&&
            original?.westId===west.westId&&native.current(inside);
        };
        return current(false)?Object.freeze({visit:native.visit,current}):null;
      },
    }:{}),
    ...(host.creek.pinOwnMinimumWitness?{
      pinOwnMinimumWitness(s:S,a:string){
        if(!joint())return null;
        const native=host.creek.pinOwnMinimumWitness?.(s,a);
        if(!native)return null;
        const current=(inside:boolean)=>
          exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true)&&native.current(inside);
        return current(false)?Object.freeze({revision:native.revision,current}):null;
      },
    }:{}),
    ...(host.creek.pinOwnEarlyChapterAction?{
      pinOwnEarlyChapterAction(s:S,a:string,operation:CreekNativeStoryBodyOperation){
        if(dawnCreekTransactionState(db)!=='idle'||!joint())return null;
        const visit=readVisit(a),west=incoming(a);
        const native=host.creek.pinOwnEarlyChapterAction?.(s,a,operation);
        if(visit?.region!==creek||!west||!native||native.visit!==visit.visit)return null;
        const current=(inside:boolean)=>{
          if(!native.current(inside)||!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
          // Existing personal West origin, including original return checks, never a teammate's pass.
          const live=readVisit(a),original=incoming(a);
          return live?.region===creek&&live.visit===visit.visit&&live.mapVersion===visit.mapVersion&&
            live.returnPosition.x===visit.returnPosition.x&&live.returnPosition.y===visit.returnPosition.y&&
            original?.westId===west.westId&&native.current(inside);
        };
        return current(false)?Object.freeze({...native,current}):null;
      },
    }:{}),
    pinOwnD3Recovery:(s,pin,fact)=>joint()?host.creek.pinOwnD3Recovery?.(s,pin,fact)??null:null,
    ownD3C1Stamp:s=>joint()?host.creek.ownD3C1Stamp?.(s)??null:null,
    routeChangeIsClear:(a,current,target)=>joint()&&host.creek.routeChangeIsClear?.(a,current,target)===true,
    ...(host.creek.ownNativeSwitchAccess?{
      ownNativeSwitchAccess:(s,a,from,to)=>dawnCreekTransactionState(db)==='idle'&&joint()
        ?host.creek.ownNativeSwitchAccess?.(s,a,from,to)??null:null,
    }:{}),
    ...(exclusiveConstruction!==undefined&&host.creek.pinOwnOriginalCourierReclaim?{
      pinOwnOriginalCourierReclaim(s:S,a:string,seq:number){
        if(dawnCreekTransactionState(db)!=='idle'||!joint())return null;
        const visit=readVisit(a),west=incoming(a);
        const native=host.creek.pinOwnOriginalCourierReclaim?.(s,a,seq);
        if(visit?.region!==creek||!west||!native||native.visit!==visit.visit)return null;
        const current=(inside:boolean)=>{
          if(!native.current(inside)||!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
          const now=readVisit(a),original=incoming(a);
          return now?.region===creek&&now.visit===visit.visit&&now.mapVersion===visit.mapVersion&&
            now.returnPosition.x===visit.returnPosition.x&&now.returnPosition.y===visit.returnPosition.y&&
            original?.westId===west.westId&&native.current(inside);
        };
        return current(false)?Object.freeze({visit:native.visit,current,
          moveReceivedToReturnOnly:(lastPurePreimage:()=>boolean)=>
            native.moveReceivedToReturnOnly(()=>current(true)&&lastPurePreimage()&&current(true))}):null;
      },
    }:{}),
    reclaimReceivedMail:(s,a,seq)=>joint()&&host.creek.reclaimReceivedMail?.(s,a,seq)===true,
    partyFor:(a)=>host.creek.partyFor(a),partyCompletion:(e)=>host.creek.partyCompletion(e),
  });
  if(exclusiveConstruction!==undefined&&
      !advanceOriginalFormalRoomConstruction(db,domain,exclusiveConstruction.ticket,
        {stage:'finish-visits',dawn:exclusiveConstruction.dawn,creek:exclusiveConstruction.creek,ddl:activeVisitDdl,crossingDdl:physicalCrossingDdl}))
    throw Error('Unconfirmed original formal native visit construction');
  return Object.freeze({
    normalEntry:false as const,
    // Server-only: the prior trusted admission owns this new character. A
    // retained transport slot can require a saved visit, but never authorize it.
    provisionOrRestoreOwn(join:J,expectedActor?:string,savedSeat?:TrustedDawnCreekSeat) {
      if(pendingCrossing!==null)return reason('crossing-commit-unconfirmed');
      if(savedSeat!==undefined&&dawnCreekTransactionState(db)!=='idle')return reason('arrival-needs-own-transaction');
      try { return db.transaction(()=>{
        if(!joint())return reason('closed-world');
        const s=host.admissionOf(join);
        if(!s||!sameSave(s,domain)||!id(s.actorId)||(expectedActor!==undefined&&expectedActor!==s.actorId)||
            !host.hasOwnCharacter(s.actorId))return reason('no-trusted-character');
        const v=readVisit(s.actorId);
        if(savedSeat!==undefined){
          if(dawnCreekTransactionState(db)!=='active')return reason('arrival-needs-own-transaction');
          if(!v||!sameSave(savedSeat,domain)||savedSeat.actorId!==s.actorId||
              savedSeat.region!==v.region||savedSeat.visit!==v.visit)
            return reason('changed-visit-or-connection');
        }
        if(v) {
          const p=v.returnPosition;
          if(!host.canStand(v.region,v.mapVersion,[Math.floor(p.x),Math.floor(p.y)],s.actorId))return reason('no-safe-restore');
          return Object.freeze({status:'restored' as const,active:v});
        }
        if(db.get('SELECT 1 FROM r2_dawn_creek_active_visit WHERE '+where,self(s.actorId))||
            !host.canStand(town,pads.town.version,DAWN_TOWN_NODES.gate,s.actorId))return reason('no-safe-first-entry');
        db.run('INSERT INTO r2_dawn_creek_active_visit VALUES(?,?,?,?,?,?,?,?,?)',
          [...self(s.actorId),0,town,pads.town.version,...DAWN_TOWN_NODES.gate]);
        const first=readVisit(s.actorId);if(!first)throw Error('Visit not persisted');
        host.characterWrites?.begin(s.actorId);
        return Object.freeze({status:'created' as const,active:first});
      }); } catch {return reason('store-unavailable');}
    },
    /** Read-only recheck. A missing visit during placement must never be recreated.
     * readVisit validates the map and derives the exact foot from the persisted visit. */
    matchesArrival(join:J,actor:string,region:Area,visit:number) {
      try {
        if(!joint())return false;
        const a=host.admissionOf(join);
        if(!a||a.actorId!==actor||!sameSave(a,domain)||!host.hasOwnCharacter(actor))return false;
        const current=readVisit(actor);
        return current?.region===region&&current.visit===visit;
      } catch {return false;}
    },
    /** Post-commit read for a disconnected first Dawn materialization only.
     * This is not transport admission, a new visit, or a replacement body. */
    matchesCommittedOriginalDawnArrival(actor:string,foot:Position) {
      try{
        if(dawnCreekTransactionState(db)!=='idle'||!id(actor)||!joint()||!host.hasOwnCharacter(actor)||
            !exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
        const v=readVisit(actor);
        return v?.region===town&&v.visit===0&&v.mapVersion===pads.town.version&&
          v.returnPosition.x===foot.x&&v.returnPosition.y===foot.y&&v.returnPosition.z===foot.z&&
          dawnCreekTransactionState(db)==='idle';
      }catch{return false;}
    },
    /** Internal read for an explicitly selected personal Orchard journal. The
     * admitted native crossing and independently bound current original body
     * are required; no receipt is issued and no path is opened here. */
    ownOrchardChapterOrigin(session:S,root:OrchardChapterRoot,step:1|2|3|4) {
      try{
        if(dawnCreekTransactionState(db)!=='active'||host.ownsOrchardChapterOrigin?.(session,root,step)!==true)return null;
        const a=active(session);
        if(!a||a.region!==orchard||a.mapVersion!==north.orchard.version||!liveBody(a.actor))return null;
        const westId=orchardOrigin(a.actor,a.visit);
        if(westId===null)return null;
        const row=db.get('SELECT request_id FROM main.r2_lowlands_orchard_entry_v1 WHERE '+where+' AND visit=?',
          [...self(a.actor),a.visit]);
        const again=active(session);
        return id(row?.request_id)&&again?.actor===a.actor&&again.visit===a.visit&&again.region===orchard&&
          dawnCreekTransactionState(db)==='active'&&host.ownsOrchardChapterOrigin?.(session,root,step)===true&&
          orchardOrigin(a.actor,a.visit)===westId?
          Object.freeze({actorId:a.actor,visit:a.visit,westId,request:row.request_id}):null;
      }catch{return null;}
    },
    /** Gate live room inputs with this before dispatch. Restoring a durable visit
     * is separate from actually materializing its currently authorized body. */
    allowsLiveBody(session:S) {
      try {const a=active(session);return a!==null&&liveBody(a.actor)!==null;}
      catch {return false;}
    },
    readOwn(session:S) {
      try {
        const a=active(session);
        if(!a)return reason('no-current-seat');
        return Object.freeze({status:'own-visit' as const,region:a.region,visit:a.visit,returnPosition:a.returnPosition,
          dawn:a.region===town?Object.freeze({bookmark:ownBookmark(a.actor)}):null,
          creek:a.region===creek?creekChapter.readOwn(session):null});
      } catch {return reason('store-unavailable');}
    },
    // The composition also pauses simulation and admission while this is unresolved.
    unconfirmedCrossing:()=>pendingCrossing,
    /** Original committed visit/landing only, with no joint()/host callback.
     * This internal read cannot create a visit, membership or action right. */
    pinOriginalPublishedVisit(actor:string,region:OriginalArea,visit:number,map:string) {
      if(windBoot||southBoot||pendingCrossing!==null||attempt!==null||!id(actor)||
          dawnCreekTransactionState(db)!=='idle')return null;
      try{
        if(!exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return null;
        const prior=readVisit(actor);
        if(prior?.region!==region||prior.visit!==visit||prior.mapVersion!==map)return null;
        const current=()=>{
          try{
            if(pendingCrossing!==null||attempt!==null||dawnCreekTransactionState(db)!=='idle'||
                !exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true))return false;
            const row=readVisit(actor);
            return row?.region===region&&row.visit===visit&&row.mapVersion===map&&
              row.returnPosition.x===prior.returnPosition.x&&row.returnPosition.y===prior.returnPosition.y&&
              pendingCrossing===null&&attempt===null&&dawnCreekTransactionState(db)==='idle';
          }catch{return false;}
        };
        return current()?current:null;
      }catch{return null;}
    },
    /** First original WEST history, not a grant, movement or new receipt. The
     * first carrier must not describe a later or alternate path as its return. */
    pinOriginalWestFirstHistory(actor:string,region:typeof town|typeof creek,visit:number) {
      if(hasOrchard||windBoot||southBoot||!id(actor)||
          (region===town?visit!==0&&visit!==2:region!==creek||visit!==1))return null;
      const tableKnown=()=>{
        const name='r2_dawn_creek_physical_crossing',k1='sqlite_autoindex_'+name+'_1',k2='sqlite_autoindex_'+name+'_2';
        const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? OR name COLLATE NOCASE=? OR name COLLATE NOCASE=?',
          [name,name,k1,k2]),table=rows.find(r=>r.type==='table'&&r.name===name&&r.tbl_name===name);
        const norm=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
        const declared=db.all(`PRAGMA main.table_list('${name}')`,[]),one=declared[0];
        if(rows.length!==3||declared.length!==1||one?.name!==name||one.schema!=='main'||one.type!=='table'||one.strict!==1||one.wr!==0||
            typeof table?.sql!=='string'||norm(table.sql)!==norm(physicalCrossingDdl))return false;
        const idx=db.all(`PRAGMA main.index_list('${name}')`,[]);
        if(idx.length!==2)return false;
        const prefix=['world_save','save_epoch','content_rev','actor'];
        return ([[k1,'visit'],[k2,'request_id']] as const).every(([key,last])=>{
          if(!rows.some(r=>r.name===key&&r.tbl_name===name&&r.type==='index'&&r.sql===null)||
              !idx.some(r=>r.name===key&&r.unique===1&&r.origin==='u'&&r.partial===0))return false;
          const cols=db.all(`PRAGMA main.index_info('${key}')`,[]),expected=[...prefix,last];
          return cols.length===expected.length&&cols.every((c,i)=>c.seqno===i&&c.name===expected[i]);
        });
      };
      const snapshot=(request?:string)=>{
        try{
          const inside=request!==undefined,phase=inside?'active':'idle',inFlight=attempt;
          if(pendingCrossing!==null||dawnCreekTransactionState(db)!==phase||
              (inside?(!id(request)||!inFlight||inFlight.actor!==actor||inFlight.region!==region||inFlight.visit!==visit||
                inFlight.destination!==(region===town?creek:town)||inFlight.request!==request):inFlight!==null)||
              !exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',activeVisitDdl,true,true)||!tableKnown())return null;
          const current=readVisit(actor);
          if(current?.region!==region||current.visit!==visit||current.mapVersion!==placement[region].version)return null;
          const rows=db.all('SELECT id,visit,source,destination,old_map,new_map,request_id FROM main.r2_dawn_creek_physical_crossing WHERE '+
            where+' ORDER BY visit LIMIT 3',self(actor));
          if(rows.length!==visit||rows.some((row,i)=>{
            const from=i===0?town:creek,to=i===0?creek:town;
            return typeof row.id!=='number'||!Number.isSafeInteger(row.id)||row.id<=0||
              row.visit!==i+1||row.source!==from||row.destination!==to||row.old_map!==placement[from].version||
              row.new_map!==placement[to].version||!id(row.request_id);
          })||new Set(rows.map(r=>r.id)).size!==visit||new Set(rows.map(r=>r.request_id)).size!==visit||
              dawnCreekTransactionState(db)!==phase)return null;
          return JSON.stringify(rows.map(r=>[r.id,r.visit,r.source,r.destination,r.old_map,r.new_map,r.request_id]));
        }catch{return null;}
      };
      const before=snapshot();
      if(before===null)return null;
      const current=()=>snapshot()===before;
      return current()?Object.freeze(Object.assign(current,{beforeTransfer:(request:string)=>snapshot(request)===before})):null;
    },
    /** A retried request may acknowledge only the current physical arrival.
     * Never reposition a member who already walked away from that foot. */
    replayOwn(session:S,request:string) {
      if(!id(request)||dawnCreekTransactionState(db)!=='idle')return reason('bad-replay');
      try {
        const a=active(session);
        if(!a||!liveBody(a.actor))return reason('no-current-seat');
        return confirmed(a.actor,request);
      } catch {return reason('store-unavailable');}
    },
    /** Server-only readback after the root transaction has ended. Only a
     * positively identified source OR the exact recorded arrival can unfreeze
     * the bridge, and only if the native room also accepts that outcome. */
    reconcileCrossing(actor:string,region:Area,visit:number,request:string,
        settle:(committed:boolean)=>boolean) {
      if(!host.characterWrites||!attempt||attempt.actor!==actor||attempt.region!==region||
         attempt.visit!==visit||attempt.request!==request||dawnCreekTransactionState(db)!=='idle')
        return holdUnconfirmedCrossing();
      const destination=attempt.destination;
      try {
        const outcome=db.transaction(()=>{
          if(dawnCreekTransactionState(db)!=='active')throw Error('Missing read boundary');
          const r=confirmed(actor,request);
          if(r?.status==='crossed'&&r.visit===visit+1&&r.region===destination&&
             crossingRow(actor,request)?.source===region)return r;
          const v=readVisit(actor);
          if(r||v?.visit!==visit||v.region!==region||db.get(
            'SELECT 1 FROM r2_dawn_creek_physical_crossing WHERE '+where+' AND visit=?',[...self(actor),visit+1]))
            throw Error('Crossing proof unavailable');
          if(hasOrchard&&db.get('SELECT 1 FROM r2_lowlands_orchard_entry_v1 WHERE '+where+
              ' AND (visit=? OR request_id=?)',[...self(actor),visit+1,request]))
            throw Error('Unmatched Orchard proof');
          return reason('crossing-rolled-back');
        });
        if(dawnCreekTransactionState(db)!=='idle'||!settle(outcome.status==='crossed'))
          return holdUnconfirmedCrossing();
        pendingCrossing=null;
        attempt=null;
        return outcome;
      } catch {return holdUnconfirmedCrossing();}
    },
    /** Only network intent needed is a stable requestId. Neither a client map,
     * coordinate nor party member can specify arrival or create permission.
     * The optional hold check is owner-local, never part of the request. */
    crossOwn(session:S,requestId:unknown,originalOrchardHold?:()=>'not-held'|'held'|'unavailable') {
      if(pendingCrossing!==null)return pendingCrossing;
      if(!id(requestId))return reason('bad-request-id');
      if(dawnCreekTransactionState(db)!=='idle')return reason('crossing-needs-own-transaction');
      let admission:{actor:string;visit:number;proof:NonNullable<ReturnType<typeof creekChapter.ownHandoff>>}|null=null;
      try {
        if(hasOrchard){
          const a=active(session);
          const b=a?.region===creek?liveBody(a.actor):null;
          if(a&&b&&onPad(b.position,north.creek.crossing)){
            const proof=creekChapter.ownHandoff(session);
            if(!proof)return reason('own-creek-witness-required');
            admission={actor:a.actor,visit:a.visit,proof};
          }
        }
      } catch {return reason('creek-witness-unavailable');}
      let writeStarted=false, readyToCommit=false;
      const writeCrossing=()=>{
        const a=active(session);
        if(!a)return reason('no-current-seat');
        if(db.get('SELECT 1 FROM r2_dawn_creek_physical_crossing WHERE '+where+' AND request_id=?',[...self(a.actor),requestId]))
          return reason('repeat-request');
        const b=liveBody(a.actor),pair=b?gateAt(a.region,b.position):null;
        if(!pair)return reason('physical-crossing-unavailable');
        const {source:from,target:to}=pair,dest=to.area;
        if((dest===orchard||a.region===orchard)&&
            (!hasOrchard||!host.orchardBanksClear?.(a.actor,a.region===orchard&&dest===creek)))
          return reason('north-banks-unavailable');
        if(a.visit>=Number.MAX_SAFE_INTEGER||!b||!onPad(b.position,from.crossing)||
          !host.canStand(a.region,from.version,from.crossing,a.actor)||
          !host.canStand(dest,to.version,to.crossing,a.actor))return reason('physical-crossing-unavailable');
        // D0 admits the outward visit. Return requires that Creek visit's own inbound record.
        if(a.region===town&&!ownBookmark(a.actor))return reason('own-dawn-work-required');
        const original=a.region===creek?incoming(a.actor):null;
        if(a.region===creek&&!original)return reason('own-original-crossing-required');
        if(dest===orchard&&(!admission||admission.actor!==a.actor||admission.visit!==a.visit||
            !creekChapter.verifiesDeparture(session,admission.proof)))return reason('own-creek-witness-required');
        if(a.region===orchard&&!orchardOrigin(a.actor,a.visit))return reason('own-orchard-entry-required');
        if(dawnCreekTransactionState(db)!=='active')return reason('crossing-needs-own-transaction');
        // All original departure proof precedes this optional denial. Neither
        // negative outcome can begin a visit write or claim an uncertain crossing.
        if(a.region===creek&&dest===orchard&&originalOrchardHold){
          const hold=originalOrchardHold();
          if(hold==='held')return ORCHARD_WORLD_SAVE_HELD;
          if(hold!=='not-held')return reason('store-unavailable');
        }
        writeStarted=true;
        attempt={actor:a.actor,region:a.region,destination:dest,visit:a.visit,request:requestId};
        host.characterWrites?.transfer(a.actor,a.region,a.visit,dest);
        // A dual-room host stages the target member in verify() before COMMIT.
        const changed=db.run('UPDATE r2_dawn_creek_active_visit SET visit=?,region=?,map=?,foot_x=?,foot_y=? WHERE '+where+
          ' AND visit=? AND region=?',[a.visit+1,dest,to.version,...to.crossing,...self(a.actor),a.visit,a.region]);
        if(changed.changes!==1)throw Error('Stale active visit');
        const recorded=db.run('INSERT INTO r2_dawn_creek_physical_crossing(world_save,save_epoch,content_rev,actor,visit,source,destination,old_map,new_map,request_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
          [...self(a.actor),a.visit+1,a.region,dest,from.version,to.version,requestId]);
        if(recorded.changes!==1)throw Error('Crossing not recorded');
        if(dest===orchard){
          if(!admission||!original||db.run('INSERT INTO r2_lowlands_orchard_entry_v1 VALUES(?,?,?,?,?,?,?,?,?,?)',
            [...self(a.actor),a.visit+1,original.westId,requestId,admission.proof.key,
              admission.proof.route,admission.proof.work]).changes!==1)throw Error('Missing north entry proof');
        }
        host.characterWrites?.verify(a.actor,dest,a.visit+1);
        const proof=confirmed(a.actor,requestId);
        if(proof?.status!=='crossed'||proof.visit!==a.visit+1||proof.region!==dest||
            dawnCreekTransactionState(db)!=='active')throw Error('Crossing receipt mismatch');
        const result=Object.freeze({status:'crossed' as const,region:dest,mapVersion:to.version,
          visit:a.visit+1,returnPosition:center(to.crossing)});
        readyToCommit=true;
        return result;
      };
      try {
        const outcome=db.transaction(writeCrossing);
        if(outcome===ORCHARD_WORLD_SAVE_HELD&&dawnCreekTransactionState(db)!=='idle')
          return reason('store-unavailable');
        const crossed=outcome.status==='crossed';
        if(crossed!==readyToCommit||(crossed&&dawnCreekTransactionState(db)!=='idle'))return holdUnconfirmedCrossing();
        return outcome;
      }catch{
        // Before COMMIT, an idle connection after an abort proves no visit change.
        // Once COMMIT may have begun, an idle connection alone proves neither result.
        if(writeStarted&&(readyToCommit||dawnCreekTransactionState(db)!=='idle'))return holdUnconfirmedCrossing();
        return reason('store-unavailable');
      }
    },
    /** Server-only semantic C1 operations; committed receipts come from host
     * outboxes. No nested transaction wrapping these chapter operations. */
    creek:creekChapter,
    retire(){home.retire();away.retire();},
  });
}

/** Separate first-loop candidate. A sealed-only #777 host MUST NOT call this. */
export const CREEK_WINDPASS_FIRST_LOOP='private-creek-windpass-first-loop@1';
export const WINDPASS_FIRST_VISIT_MAP='crimson-windpass-first-visit-native@1';
const firstWind='crimson-windpass';
type Side=typeof creek|typeof firstWind;
type Realm=Area|typeof firstWind;
type Bodies=WorldSim['physics']['bodies'];
type NativeBody=NonNullable<ReturnType<Bodies['get']>>;
type LiveEntry=Readonly<{region:Realm;visit:number;body:object}>;
type SidePort=Readonly<{room:RoomRuntime;world:WorldSim;store:SqliteDb}>;
type ChapterHandoff=Readonly<{chapter:'creek-bay';key:'creek-bay:return-water-witness';
  route:'repair'|'courier'|'ecology';work:'self'|'team'}>;
type WindpassSeat=FormalDawnCreekDomain&Readonly<{actorId:string;region:Realm;visit:number}>;

const creekBranch=CREEK_EARLY_BRANCH_GEOGRAPHY['windpass-north'].creek;
export const CREEK_WINDPASS_FIRST_FEET=Object.freeze({
  [creek]:Object.freeze({foot:creekBranch.standingCell,map:pads.creek.version}),
  [firstWind]:Object.freeze({foot:WINDPASS_NODES.creek,map:WINDPASS_FIRST_VISIT_MAP}),
});
const loopTable='r2_lowlands_creek_windpass_first_loop_v1';
const heldWindpass=Object.freeze({status:'windpass-crossing-unconfirmed' as const});

/** Run only from a separately approved, dedicated first-loop boot. The
 * existing active_visit schema is also explicitly versioned by that boot. */
export const CREEK_WINDPASS_FIRST_LOOP_SCHEMA=`CREATE TABLE ${loopTable}(
  world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
  installation TEXT NOT NULL, from_visit INTEGER NOT NULL CHECK(from_visit>0),
  west_id INTEGER NOT NULL CHECK(west_id>0), out_request TEXT NOT NULL, return_request TEXT,
  route TEXT NOT NULL CHECK(route IN ('repair','courier','ecology')),
  performed TEXT NOT NULL CHECK(performed IN ('self','team')),
  PRIMARY KEY(world_save,save_epoch,content_rev,actor),
  CHECK(return_request IS NULL OR return_request<>out_request)
) STRICT`;

interface CreekWindpassFirstLoopHost<S>{
  /** Real scope of the NEW active-visit installation, not the sealed terrain
   * option, a browser claim, a different DB connection or a role exercise. */
  opened():Readonly<{
    db:SqlConnection;domain:FormalDawnCreekDomain;installation:string;revision:typeof CREEK_WINDPASS_FIRST_LOOP;
    creek:SidePort;windpass:SidePort;
  }>|null;
  idleOtherTransfers():boolean;
  seatOf(s:S):WindpassSeat|null;
  currentSessionOf(actor:string):S|null;
  hasOwnCharacter(actor:string):boolean;
  sourceVisitRevoked(actor:string,region:Side,visit:number):boolean;
  mayDepart(s:S):boolean;
  /** Exact native mail/crop/work holds for the existing room; unknown refuses. */
  departureClear(s:S):boolean;
  originalOwnHandoff(s:S):ChapterHandoff|null;
  verifiesDepartureInOriginalRoot(s:S,proof:ChapterHandoff):boolean;
  nativeSaveKnown(side:Side):boolean;
  /** A moving private variant has a present frame beyond its last save.
   * Check the original source's fresh durable checkpoint before issuing a visit. */
  nativeSourceCheckpointConfirmed?(side:Side):boolean;
  otherNativeRoomsEmptyFor(actor:string):boolean;
  /** The SAME mounted actor table and original guarded character writer used
   * by the other visits. Fresh startup never creates a second owner lease. */
  readonly bodies:Map<string,LiveEntry>;
  readonly writers:Readonly<{
    current(actor:string,r:Realm,visit:number):boolean;
    move(actor:string,r:Realm,visit:number,to:Realm):void;
    reserve(actor:string,from:Realm,visit:number,to:Realm):Readonly<{profileRoom:string;restore:()=>boolean}>;
    verify(actor:string,r:Realm,visit:number):void;
  }>;
}
export function bindCreekWindpassFirstLoop<S>(db:SqlConnection,scope:FormalDawnCreekDomain,
    installation:string,host:CreekWindpassFirstLoopHost<S>){
  const domain=Object.freeze({...scope}), bound=host.opened();
  const where='world_save=? AND save_epoch=? AND content_rev=? AND actor=?';
  const key=(a:string)=>[domain.worldSaveId,domain.saveEpoch,domain.contentRevision,a];
  if(!bound||bound.db!==db||!sameSave(bound.domain,domain)||!id(installation)||bound.installation!==installation||
      bound.revision!==CREEK_WINDPASS_FIRST_LOOP||bound.creek.room.id===bound.windpass.room.id||
      dawnCreekTransactionState(db)!=='idle'||db.nativeTransactionStatusSupported!==true)
    throw Error('First-loop needs its separately approved real installation');
  const ports=Object.freeze({[creek]:bound.creek,[firstWind]:bound.windpass});
  for(const side of [creek,firstWind] as const){
    const p=ports[side];
    if(!(p.store instanceof SqliteDb)||p.store.connection()!==db||p.room.db!==p.store||
        p.room.worldSaveHost!==p.world||p.room.id!==p.world.roomId)throw Error('First-loop native room mismatch');
  }
  const activeSchema=db.get("SELECT sql FROM main.sqlite_schema WHERE type='table' AND name='r2_dawn_creek_active_visit'",[]);
  if(typeof activeSchema?.sql!=='string'||!activeSchema.sql.includes("'crimson-windpass'")||
      !db.get('SELECT 1 FROM main.sqlite_schema WHERE type=\'table\' AND name=?',[loopTable]))
    throw Error('First-loop requires its new visit schema; never alter a sealed-only save');
  let running=false, writingNative=false, pending:Passage|null=null;
  type Passage={
    actor:string;from:Side;to:Side;visit:number;request:string;body:NativeBody;writerOwner:string;old:LiveEntry;
    west:number;proof:ChapterHandoff|null;lease:(()=>boolean)|null;release:(()=>boolean)|null;
    cleanup:(()=>boolean)|null;target:NativeBody|null;targetMember:object|null;snapshot:Uint8Array|null;
    startingSleep:number|null;releaseAttempted:boolean;
  };
  const row=(a:string)=>db.get('SELECT visit,region,map,foot_x,foot_y FROM main.r2_dawn_creek_active_visit WHERE '+where,key(a));
  const cross=(a:string,v:number)=>db.get('SELECT id,source,destination,old_map,new_map,request_id FROM '+
    'main.r2_dawn_creek_physical_crossing WHERE '+where+' AND visit=?',[...key(a),v]);
  const loop=(a:string)=>db.get('SELECT * FROM main.'+loopTable+' WHERE '+where,key(a));
  const writer=(a:string)=>db.get('SELECT owner,room_id,region,map,visit,profile_room FROM '+
    'main.r2_lowlands_character_writer_v1 WHERE '+where,key(a));
  function open(){
    const o=host.opened();
    return !!o&&o.db===db&&sameSave(o.domain,domain)&&o.installation===installation&&
      o.revision===CREEK_WINDPASS_FIRST_LOOP&&o.creek===ports[creek]&&o.windpass===ports[firstWind];
  }
  function actual(side:Side){
    const p=ports[side],s=getRoom(p.store,p.room.id),w=p.world;
    if(p.room.worldSaveHost!==w||p.room.db!==p.store||p.store.connection()!==db||p.room.id!==w.roomId||
        p.room.requireJoinToken||p.room.accessMode!==AccessMode.PUBLIC||!s||s.id!==p.room.id||
        s.owner_id!==p.room.ownerId||p.room.status===RoomStatus.CLOSED||
        (side===firstWind&&(s.status!==RoomStatus.CLOSED||p.room.status!==RoomStatus.OPEN))||
        (side===creek&&s.status!==p.room.status))return false;
    return host.nativeSaveKnown(side);
  }
  function dry(side:Side,[x,y]:Foot){
    const w=ports[side].world,t=w.grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.floor===2&&t.obj===0&&w.fluid.amountAt(x,y)===0&&canEnter(null,t,0)?t:null;
  }
  function blocked(side:Side,f:Foot,allowed?:NativeBody,at?:Position){
    const w=ports[side].world,x=at?.x??f[0]+.5,y=at?.y??f[1]+.5;
    if(!dry(side,f)||w.physics.isBlockedAt(x,y,RADIUS_PLAYER))return true;
    for(const b of w.physics.bodies.values()){
      if(b===allowed)continue;
      if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
          (Math.floor(b.x)===f[0]&&Math.floor(b.y)===f[1])||
          (Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-x,b.y-y)<RADIUS_PLAYER+b.radius))
        return true;
    }
    return false;
  }
  function rock(side:Side,[x,y]:Foot){
    const w=ports[side].world,t=w.grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&t.floor===0&&t.obj===351&&w.fluid.amountAt(x,y)===0;
  }
  function geometry(){
    const a=creekBranch.toSafety,b=WINDPASS_ROADS.creek,steps:Foot[]=[];
    for(let i=1;i<b.length;i++){
      let [x,y]=b[i-1]!;const [tx,ty]=b[i]!;
      if(i===1)steps.push([x,y]);
      if(x!==tx&&y!==ty)return false;
      while(x!==tx||y!==ty){x+=Math.sign(tx-x);y+=Math.sign(ty-y);steps.push([x,y]);}
    }
    return a.length===8&&steps.length===17&&a.every(f=>!!dry(creek,f))&&steps.every(f=>!!dry(firstWind,f))&&
      rock(creek,creekBranch.firstRock)&&rock(creek,creekBranch.boundaryRock)&&rock(firstWind,[18,62]);
  }
  function absent(a:string,side:Side){
    const {room,world}=ports[side];
    return !room.members.has(a)&&!room.playerState(a)&&!world.physics.bodies.has(a)&&!world.vitalsOf(a);
  }
  function nativeBody(a:string,side:Side,body:NativeBody,member?:object,centered=false){
    const {room,world}=ports[side],f=CREEK_WINDPASS_FIRST_FEET[side].foot;
    const m=room.members.get(a),v=world.vitalsOf(a),tol=centered?0:.25;
    return !!m?.connected&&(!member||member===m)&&world.physics.bodies.get(a)===body&&body.id===a&&
      body.radius===RADIUS_PLAYER&&body.z===0&&Math.abs(body.x-(f[0]+.5))<=tol&&Math.abs(body.y-(f[1]+.5))<=tol&&
      !!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&!blocked(side,f,body,body);
  }
  /** Fresh requests in the selected #806 round trip must leave from the
   * actual settled original foot. A native jump updates vz before z moves.
   * Keep nativeBody unchanged for already committed/reconciling passages. */
  function settledSourceFoot(a:string,side:Side,body:NativeBody){
    const {world}=ports[side],{grid,fluid,physics}=world,frame=world.frame;
    const {x,y}=body;
    const still=()=>Number.isSafeInteger(frame)&&frame>=0&&world.frame===frame&&world.grid===grid&&
      world.fluid===fluid&&world.physics===physics&&body.x===x&&body.y===y&&body.z===0&&body.vz===0&&
      body.state===BodyState.NORMAL&&world.bodyStateOf(a)===BodyState.NORMAL&&
      body.carriedBy===null&&body.carrying===null&&nativeBody(a,side,body)&&physics.groundZAt(x,y)===0;
    if(!still())return false;
    const cx=Math.floor(x),cy=Math.floor(y);
    // At a pad's old permitted edge the real player's circle may touch a
    // neighboring tile. It must have the same genuine dry native support.
    for(let gy=cy-1;gy<=cy+1;gy++)for(let gx=cx-1;gx<=cx+1;gx++){
      const nx=Math.min(Math.max(x,gx),gx+1),ny=Math.min(Math.max(y,gy),gy+1);
      if(Math.hypot(x-nx,y-ny)>=RADIUS_PLAYER)continue;
      if(gx<0||gy<0||gx>=world.sizeCells||gy>=world.sizeCells)return false;
      const t=dry(side,[gx,gy]),i=fluid.index(gx,gy);
      if(!t||grid.isSolidAt(gx,gy)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
          fluid.solid[i]!==0||fluid.amountAt(gx,gy)!==0)return false;
    }
    return still();
  }
  function active(a:string,side:Side,visit:number,initialWest=false){
    const r=row(a),slot=CREEK_WINDPASS_FIRST_FEET[side],f=initialWest?pads.creek.crossing:slot.foot;
    return r?.visit===visit&&r.region===side&&r.map===slot.map&&r.foot_x===f[0]&&r.foot_y===f[1];
  }
  function typedCross(r:ReturnType<typeof cross>,from:Side,to:Side,request:unknown){
    return r?.source===from&&r.destination===to&&r.old_map===CREEK_WINDPASS_FIRST_FEET[from].map&&
      r.new_map===CREEK_WINDPASS_FIRST_FEET[to].map&&r.request_id===request;
  }
  function ownWest(a:string,westVisit:number){
    const r=cross(a,westVisit);
    return r?.source===town&&r.destination===creek&&r.old_map===pads.town.version&&r.new_map===pads.creek.version&&
      typeof r.id==='number'&&Number.isSafeInteger(r.id)&&r.id>0?r.id:null;
  }
  function origin(a:string,windVisit:number){
    const o=loop(a);
    return o?.installation===installation&&o.from_visit===windVisit-1&&ownWest(a,windVisit-1)===o.west_id&&
      typeof o.west_id==='number'&&typedCross(cross(a,windVisit),creek,firstWind,o.out_request)?o:null;
  }
  function writerAt(p:Passage,side:Side,visit:number,sourceProfile=false){
    const r=writer(p.actor);
    return r?.owner===p.writerOwner&&r.room_id===ports[side].room.id&&r.region===side&&
      r.map===CREEK_WINDPASS_FIRST_FEET[side].map&&r.visit===visit&&
      (!sourceProfile||r.profile_room===ports[p.from].room.id)&&host.writers.current(p.actor,side,visit);
  }
  function currentSession(s:S,p:Passage,settling=false){
    const a=host.seatOf(s);
    return !!a&&a.actorId===p.actor&&sameSave(a,domain)&&host.currentSessionOf(a.actorId)===s&&
      host.hasOwnCharacter(a.actorId)&&
      ((a.region===p.from&&a.visit===p.visit)||(settling&&a.region===p.to&&a.visit===p.visit+1));
  }
  function targetExact(p:Passage){
    const {to,actor,target,targetMember,snapshot}=p, {room,store}=ports[to],f=CREEK_WINDPASS_FIRST_FEET[to].foot;
    const ps=room.playerState(actor),blob=store.get('room_players',{room_id:room.id,user_id:actor})?.snapshot_blob;
    return !!target&&!!targetMember&&!!snapshot&&nativeBody(actor,to,target,targetMember,true)&&
      ps?.x===f[0]+.5&&ps.y===f[1]+.5&&ps.z===0&&blob instanceof Uint8Array&&blob.length===snapshot.length&&
      blob.every((v,i)=>v===snapshot[i])&&writerAt(p,to,p.visit+1,true);
  }
  function readOutcome(p:Passage){
    const next=cross(p.actor,p.visit+1),o=origin(p.actor,p.from===creek?p.visit+1:p.visit);
    if(active(p.actor,p.to,p.visit+1)&&typedCross(next,p.from,p.to,p.request)&&writerAt(p,p.to,p.visit+1,true)&&
        o?.west_id===p.west&&(p.from===creek?(o.out_request===p.request&&o.return_request===null):
          o.return_request===p.request))return 'arrival';
    if(active(p.actor,p.from,p.visit,p.from===creek)&&!next&&writer(p.actor)?.owner===p.writerOwner&&
        (p.from===creek?!loop(p.actor):o?.west_id===p.west&&o.return_request===null))return 'source';
    return null;
  }
  function settle(p:Passage,current:(allowArrival:boolean)=>boolean){
    if(!open()||!host.idleOtherTransfers()||!current(true)||!host.otherNativeRoomsEmptyFor(p.actor)||
        dawnCreekTransactionState(db)!=='idle')return heldWindpass;
    const result=db.transaction(()=>{
      if(dawnCreekTransactionState(db)!=='active'||!open())return null;
      return readOutcome(p);
    });
    if(dawnCreekTransactionState(db)!=='idle'||!open()||!current(true))return heldWindpass;
    if(result==='arrival'){
      if(!targetExact(p)||host.bodies.get(p.actor)!==p.old)return heldWindpass;
      if(!absent(p.actor,p.from)){
        if(!nativeBody(p.actor,p.from,p.body)||!p.release)return heldWindpass;
        p.releaseAttempted=true;
        if(!p.release())return heldWindpass;
      }
      if(!p.releaseAttempted||!absent(p.actor,p.from)||!open()||!current(true)||
          !host.otherNativeRoomsEmptyFor(p.actor))return heldWindpass;
      host.bodies.set(p.actor,{region:p.to,visit:p.visit+1,body:p.target!});
      pending=null;
      return Object.freeze({status:'crossed' as const,region:p.to,visit:p.visit+1,
        mapVersion:CREEK_WINDPASS_FIRST_FEET[p.to].map,returnPosition:center(CREEK_WINDPASS_FIRST_FEET[p.to].foot)});
    }
    if(result!=='source'||host.bodies.get(p.actor)!==p.old||!current(false)||!nativeBody(p.actor,p.from,p.body))
      return heldWindpass;
    if(p.lease){if(!p.lease())return heldWindpass;p.lease=null;}
    if(!writerAt(p,p.from,p.visit))return heldWindpass;
    if(!absent(p.actor,p.to)){
      // A successful private join may have failed before obtaining the
      // cancellation handle. Reacquire it only for this proven rollback and
      // the exact provisional member/body that this landing already recorded.
      if(!p.cleanup){
        if(!p.target||!p.targetMember||!nativeBody(p.actor,p.to,p.target,p.targetMember,true))return heldWindpass;
        const {room,store}=ports[p.to];
        p.cleanup=room.prepareVisitRemoval(store,p.actor,'cancel-reservation');
      }
      if(!current(false)||(!p.cleanup()&&!absent(p.actor,p.to)))return heldWindpass;
    }
    if(!absent(p.actor,p.to))return heldWindpass;
    p.cleanup=null;
    if(p.startingSleep!==null){
      const {room,store}=ports[p.to];
      if(p.to!==creek||getRoom(store,room.id)?.status!==RoomStatus.SLEEPING||room.status===RoomStatus.CLOSED)
        return heldWindpass;
      room.status=RoomStatus.SLEEPING;room.touch(p.startingSleep);
    }
    if(!open()||!current(false))return heldWindpass;
    pending=null;
    return reason('windpass-crossing-rolled-back');
  }

  return Object.freeze({
    blocked:()=>running||pending!==null,
    held:()=>pending!==null,
    // A mounted adapter may write only in this synchronous original root.
    // Later outcome reads and reconciliation never create another write window.
    nativeWriteWindow:()=>running&&writingNative,
    reconcileOwn(s:S,request:unknown){
      const p=pending;
      if(running||!p||request!==p.request)return heldWindpass;
      running=true;
      try{return settle(p,arrival=>currentSession(s,p,arrival));}catch{return heldWindpass;}finally{running=false;}
    },
    settleRevoked(actor:string,from:Realm,visit:number){
      const p=pending;
      if(!p||p.actor!==actor||p.from!==from||p.visit!==visit)return null;
      if(running)return heldWindpass;
      const revoked=()=>pending===p&&host.hasOwnCharacter(actor)&&host.currentSessionOf(actor)===null&&
        host.sourceVisitRevoked(actor,p.from,p.visit)&&host.currentSessionOf(actor)===null;
      running=true;
      // Exact readback only: never open a new writer window or grant a seat.
      try{return settle(p,revoked);}catch{return heldWindpass;}finally{running=false;}
    },
    crossOwn(s:S,request:unknown){
      if(running||pending)return heldWindpass;
      if(!id(request)||dawnCreekTransactionState(db)!=='idle'||!host.idleOtherTransfers())return reason('need-first-loop-root');
      running=true;
      try{
        const a=host.seatOf(s);
        if(!open()||!a||!sameSave(a,domain)||(a.region!==creek&&a.region!==firstWind)||
            !id(a.actorId)||!Number.isSafeInteger(a.visit)||a.visit<=0||a.visit>=Number.MAX_SAFE_INTEGER||
            host.currentSessionOf(a.actorId)!==s||!host.hasOwnCharacter(a.actorId))return reason('no-current-first-loop-actor');
        const from=a.region,to=from===creek?firstWind:creek,old=host.bodies.get(a.actorId),w=writer(a.actorId);
        if(!host.otherNativeRoomsEmptyFor(a.actorId)||(from===creek&&a.visit>Number.MAX_SAFE_INTEGER-2))
          return reason('need-single-first-loop-body-and-return-visit');
        const oldLoop=loop(a.actorId),prior=origin(a.actorId,a.visit);
        if(oldLoop&&(request===oldLoop.out_request||request===oldLoop.return_request)){
          const b=ports[from].world.physics.bodies.get(a.actorId),v=oldLoop.from_visit;
          const live=old?.region===from&&old.visit===a.visit&&old.body===b&&!!b&&nativeBody(a.actorId,from,b)&&
            actual(from)&&active(a.actorId,from,a.visit)&&host.writers.current(a.actorId,from,a.visit);
          const arrived=typeof v==='number'&&Number.isSafeInteger(v)&&
            (from===firstWind?a.visit===v+1&&prior?.return_request===null&&prior.out_request===request:
              a.visit===v+2&&oldLoop.return_request===request&&!!origin(a.actorId,v+1)&&
              typedCross(cross(a.actorId,a.visit),firstWind,creek,request));
          return live&&arrived?Object.freeze({status:'crossed' as const,region:from,visit:a.visit,
            mapVersion:CREEK_WINDPASS_FIRST_FEET[from].map,returnPosition:center(CREEK_WINDPASS_FIRST_FEET[from].foot)}):
            reason('first-loop-request-from-another-visit');
        }
        const west=from===creek?ownWest(a.actorId,a.visit):prior?.west_id;
        const proof=from===creek?host.originalOwnHandoff(s):null;
        const b=ports[from].world.physics.bodies.get(a.actorId);
        if(typeof west!=='number'||(from===creek?(oldLoop||!proof||!host.mayDepart(s)||!host.departureClear(s)):
            (!prior||prior.return_request!==null))||!old||old.region!==from||old.visit!==a.visit||!b||old.body!==b||
            !w||!id(w.owner)||!active(a.actorId,from,a.visit,from===creek)||!actual(from)||!actual(to)||!geometry()||
            !settledSourceFoot(a.actorId,from,b)||!absent(a.actorId,to)||blocked(to,CREEK_WINDPASS_FIRST_FEET[to].foot))
          return reason('need-original-first-loop-proof');
        const p:Passage={actor:a.actorId,from,to,visit:a.visit,request,body:b,writerOwner:w.owner,old,west,proof,
          lease:null,release:null,cleanup:null,target:null,targetMember:null,snapshot:null,
          startingSleep:null,releaseAttempted:false};
        const src=ports[from],dst=ports[to],f=CREEK_WINDPASS_FIRST_FEET[to].foot,pos=center(f);
        if(!writerAt(p,from,p.visit)||!src.room.saveWorldNow('manual')||dawnCreekTransactionState(db)!=='idle'||
            (host.nativeSourceCheckpointConfirmed&&host.nativeSourceCheckpointConfirmed(from)!==true))
          return reason('need-original-source-checkpoint');
        pending=p;
        writingNative=true;
        try{
          db.transaction(()=>{
            if(dawnCreekTransactionState(db)!=='active'||!open()||!currentSession(s,p)||!actual(from)||!actual(to)||
                !geometry()||!nativeBody(p.actor,from,p.body)||!writerAt(p,from,p.visit)||!absent(p.actor,to)||
                !host.otherNativeRoomsEmptyFor(p.actor)||blocked(to,f)||!active(p.actor,from,p.visit,from===creek)||
                db.get('SELECT 1 FROM main.r2_dawn_creek_physical_crossing WHERE '+where+' AND request_id=?',[...key(p.actor),request])||
                (from===creek?(!proof||!host.mayDepart(s)||!host.departureClear(s)||!host.verifiesDepartureInOriginalRoot(s,proof)):
                  origin(p.actor,p.visit)?.return_request!==null)||!settledSourceFoot(p.actor,from,p.body))
              throw Error('Original first-loop source changed');
            p.release=src.room.checkpointVisit(src.store,p.actor);
            host.writers.move(p.actor,from,p.visit,to);
            const target=CREEK_WINDPASS_FIRST_FEET[to], source=CREEK_WINDPASS_FIRST_FEET[from],v=p.visit+1;
            if(db.run('UPDATE main.r2_dawn_creek_active_visit SET visit=?,region=?,map=?,foot_x=?,foot_y=? WHERE '+where+
                ' AND visit=? AND region=? AND map=?',[v,to,target.map,...f,...key(p.actor),p.visit,from,source.map]).changes!==1||
                db.run('INSERT INTO main.r2_dawn_creek_physical_crossing'+
                  '(world_save,save_epoch,content_rev,actor,visit,source,destination,old_map,new_map,request_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
                  [...key(p.actor),v,from,to,source.map,target.map,request]).changes!==1)throw Error('Missing first-loop active visit proof');
            if(from===creek){
              if(!proof||db.run('INSERT INTO main.'+loopTable+' VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                  [...key(p.actor),installation,p.visit,p.west,request,null,proof.route,proof.work]).changes!==1)
                throw Error('Missing original first-loop ancestry');
            }else if(db.run('UPDATE main.'+loopTable+' SET return_request=? WHERE '+where+
                ' AND installation=? AND from_visit=? AND return_request IS NULL',[request,...key(p.actor),installation,p.visit-1]).changes!==1)
              throw Error('Missing exact original Windpass return');
            const lease=host.writers.reserve(p.actor,from,p.visit,to);
            p.lease=lease.restore;
            if(lease.profileRoom!==src.room.id)throw Error('First-loop profile crossed from the wrong room');
            let persisted=false;
            if(dst.room.status===RoomStatus.SLEEPING){
              if(to!==creek||!Number.isFinite(dst.room.lastActivityMs))throw Error('Unproved original room sleep');
              p.startingSleep=dst.room.lastActivityMs;
            }
            const landing:TrustedVisitLanding={
              actorId:p.actor,x:pos.x,y:pos.y,profileRoom:src.room.id,
              holdUncertainGrant(){/* pending stays private until exact readback */},
              check(stage){
                if(dawnCreekTransactionState(db)!=='active'||!open()||!currentSession(s,p)||
                    !writerAt(p,to,v,true)||!dry(to,f)||!settledSourceFoot(p.actor,from,p.body))return false;
                if(stage==='empty')return absent(p.actor,to)&&!blocked(to,f);
                const q=dst.world.physics.bodies.get(p.actor),member=dst.room.members.get(p.actor);
                if(!q||!member?.connected||q.x!==pos.x||q.y!==pos.y||q.z!==0||q.radius!==RADIUS_PLAYER||
                    (p.target&&p.target!==q)||(p.targetMember&&p.targetMember!==member)||blocked(to,f,q))return false;
                p.target=q;p.targetMember=member;
                if(stage==='written')persisted=true;
                return true;
              },
            };
            const arrived=dst.room.join({userId:p.actor},landing);
            if(!arrived.ok)throw Error('First-loop native join blocked');
            p.snapshot=arrived.snapshot?Uint8Array.from(arrived.snapshot):null;
            p.cleanup=dst.room.prepareVisitRemoval(dst.store,p.actor,'cancel-reservation');
            if(!persisted||arrived.resumed||!p.snapshot?.length||!targetExact(p)||readOutcome(p)!=='arrival')
              throw Error('First-loop target snapshot did not read back');
            host.writers.verify(p.actor,to,v);
            if(!settledSourceFoot(p.actor,from,p.body))throw Error('Original first-loop source foot changed before commit');
          });
        }catch{/* Even an idle connection after a write is not the outcome. */}
        finally{writingNative=false;}
        return settle(p,arrival=>currentSession(s,p,arrival));
      }catch{return pending?heldWindpass:reason('first-loop-unavailable');}
      finally{running=false;}
    },
  });
}
