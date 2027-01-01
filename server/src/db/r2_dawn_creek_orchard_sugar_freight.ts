/** One physical K parcel, never player inventory or an ordinary Room grant.
 * A canonical journal alone is data. The newly selected native File owns the
 * sole writer and must prove each non-crossing event against true native work. */
import {createHash} from 'node:crypto';
import type {DawnCreekOrchardSugarCrossingJournal,DawnCreekOrchardSugarCrossingReceipt,DawnCreekOrchardSugarRegion as Side,
  DawnCreekOrchardSugarVisit as Visit} from './r2_dawn_creek_orchard_sugar_crossing_journal.ts';

export const SUPPLY_FREIGHT_TABLE='r2_dawn_own_creek_orchard_sugar_freight_v1';
export const SUPPLY_FREIGHT_DDL=
  'CREATE TABLE r2_dawn_own_creek_orchard_sugar_freight_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,body TEXT NOT NULL) STRICT';
export const SUPPLY_FREIGHT_EMPTY='{"source":null,"batchId":null,"phase":"none","events":[]}';
export const supplyFreightActions=Object.freeze([
  'seal','load','cancel-load','board-k','land-north','unload','dispatch','bake','receive','return-note',
] as const);
export type SupplyFreightAction=typeof supplyFreightActions[number];
export type SupplyFreightPhase='none'|'at-k'|'loaded'|'outbound'|'north-landing'|'unloaded'|'dispatched'|'baked'|'received'|'returned-receipt';
// seed is the original one retained by the owner; only the two flour units enter escrow and ship custody.
export type SupplyParcelSource=Readonly<{ref:string;digest:string;ownerId:string;saveEpoch:string;installation:string;
  roomId:string;terrainEpochRef:string;frame:number;seed:1;flour:2}>;
export type SupplyFreightFact=Readonly<{ref:string;digest:string}>;
export type SupplyFreightEvent=Readonly<{action:SupplyFreightAction;ref:string;attemptEpoch:string;visit:Visit;
  roomId:string;terrainEpochRef:string;frame:number;evidence:SupplyFreightFact;transferRef:string|null}>;
export type SupplyFreightJournal=Readonly<{source:SupplyParcelSource|null;batchId:string|null;phase:SupplyFreightPhase;
  events:readonly SupplyFreightEvent[]}>;
export type SupplyFreightScope=Readonly<{ownerId:string;saveEpoch:string;installation:string;source:SupplyParcelSource|null;
  rooms:Readonly<Record<Side,Readonly<{roomId:string;terrainEpochRef:string;frame:number}>>>;
  crossings:DawnCreekOrchardSugarCrossingJournal;
  verifyLocal(event:SupplyFreightEvent,journal:SupplyFreightJournal):boolean}>;
const uuids=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const shas=/^[a-f0-9]{64}$/;
const words=/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,159}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuids.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&shas.exec(v)?.[0]===v;
const word=(v:unknown):v is string=>typeof v==='string'&&words.exec(v)?.[0]===v;
const frame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  return !!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&
    Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
}
const sourceKeys=['ref','digest','ownerId','saveEpoch','installation','roomId','terrainEpochRef','frame','seed','flour'] as const;
function source(v:unknown):SupplyParcelSource|null{
  if(!exact(v,sourceKeys))return null;
  const {ref,digest,ownerId,saveEpoch,installation,roomId,terrainEpochRef,frame:f,seed,flour}=v;
  return uuid(ref)&&hex(digest)&&word(ownerId)&&word(saveEpoch)&&word(installation)&&word(roomId)&&hex(terrainEpochRef)&&
    frame(f)&&seed===1&&flour===2?Object.freeze({ref,digest,ownerId,saveEpoch,installation,roomId,terrainEpochRef,frame:f,seed,flour}):null;
}
function fact(v:unknown):SupplyFreightFact|null{
  return exact(v,['ref','digest'])&&uuid(v.ref)&&hex(v.digest)?Object.freeze({ref:v.ref,digest:v.digest}):null;
}
const eventKeys=['action','ref','attemptEpoch','visit','roomId','terrainEpochRef','frame','evidence','transferRef'] as const;
const phaseByAction=Object.freeze({
  seal:['none','at-k',2,'orchard'],load:['at-k','loaded',2,'orchard'], 'cancel-load':['loaded','at-k',2,'orchard'],
  'board-k':['loaded','outbound',2,'orchard'],'land-north':['outbound','north-landing',4,'sugar'],
  unload:['north-landing','unloaded',4,'sugar'],dispatch:['unloaded','dispatched',4,'sugar'],
  bake:['dispatched','baked',4,'sugar'],receive:['baked','received',4,'sugar'],
  'return-note':['received','returned-receipt',6,'orchard'],
} as const satisfies Record<SupplyFreightAction,readonly[SupplyFreightPhase,SupplyFreightPhase,Visit,Side]>);
function event(v:unknown):SupplyFreightEvent|null{
  if(!exact(v,eventKeys))return null;
  const {ref,attemptEpoch,roomId,terrainEpochRef,frame:f,transferRef}=v,proof=fact(v.evidence),
    action=supplyFreightActions.find(k=>k===v.action);
  if(!action||!uuid(ref)||!uuid(attemptEpoch)||ref===attemptEpoch||!word(roomId)||!hex(terrainEpochRef)||!frame(f)||!proof)return null;
  const transport=action==='board-k'||action==='land-north',visit=phaseByAction[action][2];
  if(v.visit!==visit||(transport?!uuid(transferRef)||transferRef===ref||transferRef===attemptEpoch:transferRef!==null)||
     transport&&proof.ref!==ref)return null;
  return Object.freeze({action,ref,attemptEpoch,visit,roomId,terrainEpochRef,frame:f,evidence:proof,transferRef:transferRef as string|null});
}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v),'utf8').digest('hex');
export function supplyFreightCrossingFact(r:DawnCreekOrchardSugarCrossingReceipt):SupplyFreightFact{
  return Object.freeze({ref:r.ref,digest:hash(['supply-owned-native-crossing@1',r])});
}
const pristine=new WeakSet<SupplyFreightJournal>();
export function parseSupplyFreightJournal(raw:unknown):SupplyFreightJournal|null{
  try{
    if(typeof raw!=='string'||raw.length>32768)return null;
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['source','batchId','phase','events'])||!Array.isArray(v.events)||v.events.length>32)return null;
    const origin=source(v.source);
    if(v.source!==null&&!origin||!!origin!==(v.events.length>0))return null;
    const batchId=origin?hash(['supply-owner-K-original-parcel@1',origin]):null;
    if(v.batchId!==batchId)return null;
    let phase:SupplyFreightPhase='none';
    const events:SupplyFreightEvent[]=[],refs=new Set<string>(),seals=new Set<string>(),epochs=new Set<string>(),pins=new Map<Side,SupplyFreightEvent>();
    for(const row of v.events as unknown[]){
      const e=event(row);if(!origin||!e)return null;
      const [before,after,,side]=phaseByAction[e.action],old=pins.get(side),keys=[e.ref,...(e.transferRef?[e.transferRef]:[])];
      // Multiple real commands on one visit share the same H epoch; only
      // command/evidence/transfer refs are one-use. Epochs cannot be used as refs.
      if(before!==phase||refs.has(e.attemptEpoch)||seals.has(e.attemptEpoch)||keys.some(k=>refs.has(k)||seals.has(k)||epochs.has(k))||
         e.evidence.ref!==e.ref&&(refs.has(e.evidence.ref)||seals.has(e.evidence.ref)||epochs.has(e.evidence.ref))||
         e.evidence.ref===e.attemptEpoch||e.evidence.ref===e.transferRef||
         old&&(e.roomId!==old.roomId||e.terrainEpochRef!==old.terrainEpochRef||e.frame<old.frame)||
         side==='orchard'&&(e.roomId!==origin.roomId||e.terrainEpochRef!==origin.terrainEpochRef||e.frame<origin.frame)||
         e.action==='seal'&&(e.evidence.ref!==origin.ref||e.evidence.digest!==origin.digest||e.frame!==origin.frame))return null;
      for(const [k,p] of pins)if(k!==side&&(p.roomId===e.roomId||p.terrainEpochRef===e.terrainEpochRef))return null;
      for(const k of keys)refs.add(k);
      epochs.add(e.attemptEpoch);
      if(e.evidence.ref!==e.ref)seals.add(e.evidence.ref);
      pins.set(side,e);phase=after;events.push(e);
    }
    if(v.phase!==phase)return null;
    const j=Object.freeze({source:origin,batchId,phase,events:Object.freeze(events)});
    if(JSON.stringify(j)!==raw)return null;
    pristine.add(j);return j;
  }catch{return null;}
}
export function reduceSupplyFreight(j:SupplyFreightJournal,input:unknown,origin?:SupplyParcelSource):SupplyFreightJournal|null{
  const e=event(input);
  if(!pristine.has(j)||!e||phaseByAction[e.action][0]!==j.phase||(j.source===null)!==(origin!==undefined))return null;
  const K=j.source??source(origin);
  if(!K)return null;
  return parseSupplyFreightJournal(JSON.stringify({source:K,batchId:hash(['supply-owner-K-original-parcel@1',K]),
    phase:phaseByAction[e.action][1],events:[...j.events,e]}));
}
export function hasSupplyFreightExactCas(beforeRaw:unknown,nextRaw:unknown,req:unknown):boolean{
  const b=parseSupplyFreightJournal(beforeRaw),n=parseSupplyFreightJournal(nextRaw),e=n?.events.at(-1),c=event(req);
  if(!b||!n||!e||!c||JSON.stringify(c)!==JSON.stringify(e))return false;
  const r=reduceSupplyFreight(b,e,b.source===null?n.source??undefined:undefined);
  return !!r&&JSON.stringify(r)===nextRaw;
}
export function lookupSupplyFreight(j:SupplyFreightJournal,ref:string,attemptEpoch:string){
  if(!pristine.has(j)||!uuid(ref)||!uuid(attemptEpoch)||ref===attemptEpoch)return null;
  const e=j.events.find(x=>x.ref===ref);
  if(e?.attemptEpoch===attemptEpoch)return Object.freeze({status:'committed' as const,event:e});
  return Object.freeze({status:e||j.events.some(x=>x.transferRef===ref||x.evidence.ref===ref||x.attemptEpoch===ref)?'conflict' as const:'missing' as const});
}
export function checkSupplyFreightScope(j:SupplyFreightJournal,s:SupplyFreightScope):boolean{
  try{
    if(!pristine.has(j)||JSON.stringify(j.source)!==JSON.stringify(s.source))return false;
    const r=j.source,rooms=s.rooms,x=s.crossings;
    if(r&&(r.ownerId!==s.ownerId||r.saveEpoch!==s.saveEpoch||r.installation!==s.installation||
      r.roomId!==rooms.orchard.roomId||r.terrainEpochRef!==rooms.orchard.terrainEpochRef||r.frame>rooms.orchard.frame))return false;
    const board=x.receipts.find(a=>a.action==='board-k'),land=x.receipts.find(a=>a.action==='land-north');
    if(!!board!==j.events.some(a=>a.action==='board-k')||!!land!==j.events.some(a=>a.action==='land-north'))return false;
    const prior=x.receipts.find(a=>a.action==='depart-north'),home=x.receipts.find(a=>a.action==='land-k'),
      northLeave=x.receipts.find(a=>a.action==='board-north'),
      earlyNorth=x.receipts.find(a=>a.action==='return-north'&&a.fromVisit===2);
    // Return ferry is physically empty. The exact same batch must first
    // have moved off the deck into the original northern berth custody.
    if(northLeave&&!j.events.some(e=>e.action==='unload')||earlyNorth&&j.phase==='loaded')return false;
    return j.events.every(e=>{
      const side=phaseByAction[e.action][3],room=rooms[side];
      if(e.roomId!==room.roomId||e.terrainEpochRef!==room.terrainEpochRef||e.frame>room.frame||e.visit>x.active.visit)return false;
      if(e.action==='board-k'||e.action==='land-north'){
        const c=e.action==='board-k'?board:land, p=e.action==='board-k'?c?.from:c?.to;
        return !!c&&!!p&&e.ref===c.ref&&e.attemptEpoch===c.attemptEpoch&&e.transferRef===c.transferRef&&
          c.parcel?.ref===r?.ref&&c.parcel?.digest===r?.digest&&
          e.roomId===p.roomId&&e.terrainEpochRef===p.terrainEpochRef&&e.frame===p.frame&&
          JSON.stringify(e.evidence)===JSON.stringify(supplyFreightCrossingFact(c));
      }
      if(x.receipts.some(c=>[c.ref,c.transferRef].some(ref=>ref===e.ref||ref===e.attemptEpoch||ref===e.evidence.ref)||
         c.attemptEpoch===e.ref||c.attemptEpoch===e.evidence.ref||
         c.attemptEpoch===e.attemptEpoch&&(c.fromVisit!==e.visit||c.fromRegion!==side)))return false;
      if(side==='orchard'){
        const a=e.visit===6?home:prior;
        if(!a||a.to.roomId!==e.roomId||a.to.terrainEpochRef!==e.terrainEpochRef||a.to.frame>e.frame||
          e.visit===2&&(board||earlyNorth)&&e.frame>(board??earlyNorth)!.from.frame)return false;
      }else if(!land||land.to.roomId!==e.roomId||land.to.terrainEpochRef!==e.terrainEpochRef||
        e.frame<land.to.frame||northLeave&&e.frame>northLeave.from.frame)return false;
      return s.verifyLocal(e,j)===true;
    });
  }catch{return false;}
}

/** The File calls this inside the *same* transaction as native crossing.
 * Backward passenger crossings do not move or reissue the original parcel. */
export function stageSupplyFreightCrossing(j:SupplyFreightJournal,r:DawnCreekOrchardSugarCrossingReceipt){
  if(!pristine.has(j))return null;
  if(r.action!=='board-k'&&r.action!=='land-north')return null;
  const p=r.action==='board-k'?r.from:r.to,visit=r.action==='board-k'?2:4, origin=j.source;
  if(!origin||r.parcel?.ref!==origin.ref||r.parcel.digest!==origin.digest)return null;
  const event=Object.freeze({action:r.action,ref:r.ref,attemptEpoch:r.attemptEpoch,visit,
    roomId:p.roomId,terrainEpochRef:p.terrainEpochRef,frame:p.frame,evidence:supplyFreightCrossingFact(r),transferRef:r.transferRef});
  const next=reduceSupplyFreight(j,event);
  return next?Object.freeze({before:JSON.stringify(j),next:JSON.stringify(next),event}):null;
}

export function supplyFreightRefSeen(j:SupplyFreightJournal,ref:string):boolean{
  return j.source?.ref===ref||j.events.some(e=>e.ref===ref||e.attemptEpoch===ref||e.transferRef===ref||e.evidence.ref===ref);
}
