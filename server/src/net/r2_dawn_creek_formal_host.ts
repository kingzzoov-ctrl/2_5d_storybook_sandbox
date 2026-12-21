/** Callable by a verified R2 host only. No login, listener, default realm or preview seats.
 * The durable active visit is canonical. The room materializes/rebuilds a body from
 * that record before accepting input; an old body cannot mutate the destination. */
import { approach as gatePair,gateAt,type LowlandsArea } from './r2_lowlands_gates.ts';
import { CREEK_ORCHARD_PADS as north } from '../world/chapters/creek_orchard_thresholds.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { DAWN_TOWN_NODES } from '../world/chapters/dawn_town_scene.ts';
import { DAWN_CREEK_THRESHOLDS as pads } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { installFormalCreekChapter, FORMAL_CREEK_REGISTRATION, type FormalCreekHost } from '../quests/r2_creek_bay_chapter.ts';
import { bindR2RegionContent, R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE,
  type R2ContentHostPort, type R2OpenedContentDomain } from '../world/r2_region_content_registry.ts';

const town=pads.town.area, creek=pads.creek.area;
const orchard=north.orchard.area;
type Area=LowlandsArea;
const placement=Object.freeze({[town]:pads.town,[creek]:pads.creek,[orchard]:north.orchard});
type Foot=readonly [number,number];
type Position=Readonly<{x:number;y:number;z:number}>;
const ownKeys=['dawn-town:empty-bucket','dawn-town:first-shift','dawn-town:first-return-bookmark'] as const;
type DawnFact=typeof ownKeys[number];
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const area=(v:unknown):v is Area=>v===town||v===creek||v===orchard;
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
  /** C1 reads real water, committed work/outbox and completion-time party state. */
  creek:ChapterUpstream<S>;
}
type OpenedIdentity=Pick<R2OpenedContentDomain,'worldNamespace'|'contentRevision'|'worldSaveId'|'saveEpoch'>;
const sameSave=(a:OpenedIdentity,b:OpenedIdentity)=>
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

export function installR2FormalDawnCreek<S,J>(db:SqlConnection, scope:FormalDawnCreekDomain, host:TrustedDawnCreekRuntime<S,J>) {
  const domain=Object.freeze({...scope});
  if(domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION||
      !id(domain.worldSaveId)||!id(domain.saveEpoch)) throw Error('Expected the approved formal R2 save and revision');
  const approach=FORMAL_CREEK_REGISTRATION.approach;
  if(FORMAL_CREEK_REGISTRATION.mapVersion!==pads.creek.version||!sameFoot(approach.townFoot,pads.town.crossing)||
      !sameFoot(approach.creekFoot,pads.creek.crossing)||!sameFoot(approach.receivingStand,pads.creek.landmark)||
      approach.firstRoad!==pads.creek.road)throw Error('C1 and the formal threshold disagree');
  function binds(region:Area) {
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
  const areas=hasOrchard?"'dawn-town','creek-bay','orchard-valley'":"'dawn-town','creek-bay'";
  db.exec(`CREATE TABLE IF NOT EXISTS r2_dawn_creek_active_visit (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit >= 0), region TEXT NOT NULL CHECK(region IN (${areas})),
    map TEXT NOT NULL, foot_x INTEGER NOT NULL, foot_y INTEGER NOT NULL,
    PRIMARY KEY(world_save,save_epoch,content_rev,actor)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS r2_dawn_creek_physical_crossing (
    id INTEGER PRIMARY KEY, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL,
    actor TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit > 0), source TEXT NOT NULL,
    destination TEXT NOT NULL, old_map TEXT NOT NULL, new_map TEXT NOT NULL, request_id TEXT NOT NULL,
    UNIQUE(world_save,save_epoch,content_rev,actor,visit),
    UNIQUE(world_save,save_epoch,content_rev,actor,request_id)
  ) STRICT;`);
  if(hasOrchard)db.exec(`CREATE TABLE IF NOT EXISTS r2_lowlands_orchard_entry_v1(
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit>1), west_id INTEGER NOT NULL CHECK(west_id>0),
    request_id TEXT NOT NULL, evidence TEXT NOT NULL CHECK(evidence='creek-bay:return-water-witness'),
    route TEXT NOT NULL CHECK(route IN ('repair','courier','ecology')), via TEXT NOT NULL CHECK(via IN ('self','team')),
    PRIMARY KEY(world_save,save_epoch,content_rev,actor,visit),
    UNIQUE(world_save,save_epoch,content_rev,actor,request_id)) STRICT;`);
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
  function readVisit(actor:string) {
    const row=db.get('SELECT visit,region,map,foot_x,foot_y FROM r2_dawn_creek_active_visit WHERE '+where,self(actor));
    if(!row||!area(row.region)||typeof row.visit!=='number'||!Number.isSafeInteger(row.visit)||row.visit<0)return null;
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
    const found=onPad(v.returnPosition,north.creek.crossing)?{id:orchardOrigin(actor,v.visit-1)}:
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
    actorOf:(s)=>{
      const a=active(s);
      return a?.region===creek&&liveBody(a.actor)?a.actor:null;
    },
    bodyOf:liveBody,ownDawnBookmark:ownBookmark,ownCrossing:incoming,
    safeCellAt:(x,y)=>host.creek.safeCellAt(x,y), fluid:()=>host.creek.fluid(),
    ownCommittedWork:(a,r,s)=>host.creek.ownCommittedWork(a,r,s),
    latestMinimumCommission:()=>joint()?host.creek.latestMinimumCommission():null,
    routeChangeIsClear:(a,current,target)=>joint()&&host.creek.routeChangeIsClear?.(a,current,target)===true,
    reclaimReceivedMail:(s,a,seq)=>joint()&&host.creek.reclaimReceivedMail?.(s,a,seq)===true,
    partyFor:(a)=>host.creek.partyFor(a),partyCompletion:(e)=>host.creek.partyCompletion(e),
  });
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
