import { createHash } from 'node:crypto';
import { CASE_ORIGINALS } from '../world/chapters/kiln_archive_case_scene.ts';
import { archiveCaseRelayPackedAt, archiveCaseRelayFoot, archiveCaseRelaySiteDistance, archiveCaseRelaySitesFor,
  type ArchiveCaseRelaySite } from '../world/r2_archive_own_case_relay_layout.ts';
import { WireColor, WIRE_BIT } from '../../../shared/types/tile.ts';

import { ARCHIVE_RELAY_OPS as archiveCaseRelayOperations, archiveCaseRelayCounter, type ArchiveRelayOp as ArchiveCaseRelayOperation }
  from '../../../shared/types/r2_original_archive_case_relay_private_play.ts';

// The shared codec owns the exact same ordered, literal operation vocabulary.
// Keep existing native consumer exports bound to that one real contract.
export { archiveCaseRelayOperations, archiveCaseRelayCounter };
export type { ArchiveCaseRelayOperation };
export type ArchiveCaseRelayCommand=Readonly<{op:ArchiveCaseRelayOperation;ref:string;attemptEpoch:string}>;
export const archiveCaseRelayUuid=(v:unknown):v is string=>typeof v==='string'&&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(v)?.[0]===v;
export const archiveCaseRelayScalar=(v:unknown):v is string=>typeof v==='string'&&
  /^[a-zA-Z0-9:_@.\/-]{1,160}$/.exec(v)?.[0]===v;
export const archiveCaseRelayHex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
export const archiveCaseRelayDigest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
export function archiveCaseRelayKeys(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))return false;
  const k=Reflect.ownKeys(v);
  return k.length===keys.length&&keys.every(key=>Object.hasOwn(v,key)&&
    Object.getOwnPropertyDescriptor(v,key)?.get===undefined&&Object.getOwnPropertyDescriptor(v,key)?.set===undefined);
}
export function parseArchiveCaseRelayCommand(v:unknown):ArchiveCaseRelayCommand|null{
  if(!archiveCaseRelayKeys(v,['op','ref','attemptEpoch'])||!archiveCaseRelayUuid(v.ref)||!archiveCaseRelayUuid(v.attemptEpoch)||
      v.attemptEpoch===v.ref||typeof v.op!=='string'||!archiveCaseRelayOperations.includes(v.op as ArchiveCaseRelayOperation))return null;
  return Object.freeze({op:v.op as ArchiveCaseRelayOperation,ref:v.ref,attemptEpoch:v.attemptEpoch});
}
export type ArchiveCaseRelayPhase='coupled'|'isolated'|'south'|'off'|'aborted'|'signed';
export type ArchiveCaseRelayGraph=Readonly<{wire:string;drive:string;live:string;ends:readonly [boolean,boolean]}>;
type Reads=readonly [boolean|null,boolean|null];
type Trial=Readonly<{ref:string;phase:ArchiveCaseRelayPhase;reads:Readonly<{coupled:Reads;isolated:Reads;south:Reads}>;signed:boolean}>;
type Side=keyof typeof CASE_ORIGINALS;
export type ArchiveCaseRelayProgress=Readonly<{
  seq:number;selected:Side|null;pages:Readonly<{roster:boolean;returns:boolean}>;lead:Side|null;trial:Trial|null;complete:boolean;
}>;
export const ARCHIVE_CASE_RELAY_EMPTY:ArchiveCaseRelayProgress=Object.freeze({seq:0,selected:null,
  pages:Object.freeze({roster:false,returns:false}),lead:null,trial:null,complete:false});
export type ArchiveCaseRelayEvidence=Readonly<{
  frame:number;tick:number;seatRef:string;x:number;y:number;z:0;site:ArchiveCaseRelaySite;
  originalSource:string|null;observation:boolean|null;graph:ArchiveCaseRelayGraph|null;
}>;
export type ArchiveCaseRelayReceipt=Readonly<{
  seq:number;op:ArchiveCaseRelayOperation;ref:string;attemptEpoch:string;frame:number;tick:number;
  site:ArchiveCaseRelaySite;observation:boolean|null;trialRef:string|null;
}>;
const emptyReads=Object.freeze([null,null] as const);
const blue=WIRE_BIT[WireColor.BLUE];
const at=(x:number,y:number)=>y*10+x;
const line=(y:number)=>Array.from({length:8},(_,i)=>at(i+1,y));
export const archiveCaseRelayBlueCells=Object.freeze([...line(1),...line(5),at(4,2),at(4,3),at(4,4)]);
const cut=at(4,3), north=at(1,1), south=at(1,5);
const flags=(s:ArchiveCaseRelayPhase):readonly [boolean,boolean]=>s==='coupled'?[true,true]:
  s==='isolated'?[true,false]:s==='south'?[false,true]:[false,false];
const graphKeys=['wire','drive','live','ends'] as const;
export function parseArchiveCaseRelayGraph(v:unknown,phase:ArchiveCaseRelayPhase):ArchiveCaseRelayGraph|null{
  if(!archiveCaseRelayKeys(v,graphKeys)||!Array.isArray(v.ends)||v.ends.length!==2)return null;
  const ends=flags(phase);
  if(v.ends[0]!==ends[0]||v.ends[1]!==ends[1])return null;
  for(const name of ['wire','drive','live'] as const)if(typeof v[name]!=='string'||!(/^[a-f0-9]{140}$/.test(v[name] as string)))return null;
  const wire=v.wire as string, drive=v.drive as string,live=v.live as string;
  for(let i=0;i<70;++i){
    // An abort before the first physical isolation leaves the real bridge in place.
    const has=archiveCaseRelayBlueCells.includes(i)&&(phase==='coupled'||i!==cut||
      (phase==='aborted'&&parseInt(wire.slice(i*2,i*2+2),16)===blue));
    const driven=(phase==='coupled'||phase==='isolated')?i===north:phase==='south'&&i===south;
    const lit=has&&(phase==='coupled'||phase==='isolated'&&(i<30)||phase==='south'&&(i>30));
    if(parseInt(wire.slice(i*2,i*2+2),16)!==(has?blue:0)||
       parseInt(drive.slice(i*2,i*2+2),16)!==(driven?blue:0)||
       parseInt(live.slice(i*2,i*2+2),16)!==(lit?blue:0))return null;
  }
  return Object.freeze({wire,drive,live,ends:Object.freeze([v.ends[0],v.ends[1]] as [boolean,boolean])});
}
export function archiveCaseRelayCanOffer(p:ArchiveCaseRelayProgress,op:ArchiveCaseRelayOperation):boolean{
  const t=p.trial, ph=t?.phase;
  switch(op){
    case 'open-roster':return p.lead===null&&p.selected!=='roster';
    case 'open-returns':return p.lead===null&&p.selected!=='returns';
    case 'read-roster':return p.selected!==null&&!p.pages.roster;
    case 'read-returns':return p.selected!==null&&!p.pages.returns;
    case 'file-lead':return p.selected!==null&&p.lead===null&&p.pages[p.selected];
    case 'relay-start':return t===null||ph==='aborted';
    case 'relay-read-north':return (ph==='coupled'||ph==='isolated'||ph==='south')&&t!.reads[ph][0]===null;
    case 'relay-read-south':return (ph==='coupled'||ph==='isolated'||ph==='south')&&t!.reads[ph][1]===null;
    case 'relay-isolate':return ph==='coupled'&&t!.reads.coupled.every(v=>v!==null);
    case 'relay-select-south':return ph==='isolated'&&t!.reads.isolated.every(v=>v!==null);
    case 'relay-end':return ph==='south'&&t!.reads.south.every(v=>v!==null);
    case 'relay-abort':return ph==='coupled'||ph==='isolated'||ph==='south'||ph==='off';
    case 'relay-sign':return ph==='off';
  }
}
export function archiveCaseRelayNextPhase(p:ArchiveCaseRelayProgress,op:ArchiveCaseRelayOperation):ArchiveCaseRelayPhase|null{
  switch(op){
    case 'relay-start':return 'coupled';case 'relay-isolate':return 'isolated';case 'relay-select-south':return 'south';
    case 'relay-end':return 'off';case 'relay-abort':return 'aborted';case 'relay-sign':return 'signed';
    default:return p.trial?.phase??null;
  }
}
const evKeys=['frame','tick','seatRef','x','y','z','site','originalSource','observation','graph'] as const;
export function advanceArchiveCaseRelayStory(p:ArchiveCaseRelayProgress,before:ArchiveCaseRelayGraph|null,
    command:ArchiveCaseRelayCommand,raw:unknown):Readonly<{progress:ArchiveCaseRelayProgress;evidence:ArchiveCaseRelayEvidence;receipt:ArchiveCaseRelayReceipt}>|null{
  const c=parseArchiveCaseRelayCommand(command);
  if(!c||!archiveCaseRelayCanOffer(p,c.op)||!archiveCaseRelayKeys(raw,evKeys)||!archiveCaseRelayCounter(raw.frame)||
    !archiveCaseRelayCounter(raw.tick)||!archiveCaseRelayScalar(raw.seatRef)||typeof raw.x!=='number'||typeof raw.y!=='number'||
    !Number.isFinite(raw.x)||!Number.isFinite(raw.y)||raw.z!==0||Object.is(raw.z,-0)||
    !archiveCaseRelaySitesFor(c.op).includes(raw.site as ArchiveCaseRelaySite)||
    !archiveCaseRelayFoot(raw.x,raw.y,raw.z,archiveCaseRelayPackedAt,true)||
    !archiveCaseRelaySiteDistance(raw.site as ArchiveCaseRelaySite,raw.x,raw.y))return null;
  const {op}=c,site=raw.site as ArchiveCaseRelaySite;
  const page=op==='read-roster'?'roster':op==='read-returns'?'returns':null;
  const source=page===null?null:CASE_ORIGINALS[page].source;
  if(raw.originalSource!==source)return null;
  const ph=archiveCaseRelayNextPhase(p,op),graph=ph?parseArchiveCaseRelayGraph(raw.graph,ph):null;
  if(ph?!graph:raw.graph!==null)return null;
  if(op!=='relay-start'&&op!=='relay-isolate'&&op!=='relay-select-south'&&op!=='relay-end'&&op!=='relay-abort'&&
     JSON.stringify(graph)!==JSON.stringify(before))return null;
  if(op==='relay-abort'&&graph?.wire!==before?.wire)return null;
  const i=op==='relay-read-north'?0:op==='relay-read-south'?1:null;
  const observation=i===null?null:graph!.ends[i];
  if(observation!==raw.observation)return null;
  const evidence=Object.freeze({frame:raw.frame,tick:raw.tick,seatRef:raw.seatRef,x:raw.x,y:raw.y,z:0 as const,site,
    originalSource:source,observation,graph});
  let {selected,pages,lead,trial}=p;
  if(op==='open-roster'||op==='open-returns')selected=op==='open-roster'?'roster':'returns';
  if(page!==null)pages=Object.freeze({...pages,[page]:true});
  if(op==='file-lead')lead=selected;
  if(op==='relay-start')trial=Object.freeze({ref:c.ref,phase:'coupled',reads:Object.freeze({
    coupled:emptyReads,isolated:emptyReads,south:emptyReads}),signed:false});
  else if(trial&&ph){
    let reads=trial.reads;
    if(i!==null&&(ph==='coupled'||ph==='isolated'||ph==='south')){
      const next:[boolean|null,boolean|null]=[...reads[ph]];
      next[i]=observation;reads=Object.freeze({...reads,[ph]:Object.freeze(next)});
    }
    trial=Object.freeze({ref:trial.ref,phase:ph,reads,signed:ph==='signed'});
  }
  const seq=p.seq+1,complete=lead!==null&&pages.roster&&pages.returns&&trial?.signed===true;
  const progress=Object.freeze({seq,selected,pages,lead,trial,complete});
  const receipt=Object.freeze({seq,op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:evidence.frame,tick:evidence.tick,site,observation,
    trialRef:trial?.ref??null});
  return Object.freeze({progress,evidence,receipt});
}
