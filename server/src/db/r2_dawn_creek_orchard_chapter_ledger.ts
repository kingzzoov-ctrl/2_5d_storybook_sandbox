/**
 * One canonical immutable owner/episode chapter journal in the explicitly
 * selected @5 physical file. This module validates bytes and produces an exact
 * CAS intent. It neither opens the file nor grants a transaction, an actor or
 * a crossing. The File alone owns writer admission, COMMIT and recovery.
 */
import {createHash} from 'node:crypto';
import {
  applyCreekOrchardChapterReceipt,CREEK_ORCHARD_CHAPTER_MAX_EVENTS,emptyCreekOrchardChapter,isCreekOrchardNativeBeaverAction,
  parseCreekOrchardChapterCommand,parseCreekOrchardChapterEvidence,parseCreekOrchardChapterReceipt,
  parseCreekOrchardChapterScope,
  type CreekOrchardChapterCommand,type CreekOrchardChapterCompletion,type CreekOrchardChapterEvidence,
  type CreekOrchardChapterReceipt,type CreekOrchardChapterScope,type CreekOrchardChapterState,
} from '../quests/r2_dawn_creek_orchard_chapter.ts';

export const CREEK_ORCHARD_CHAPTER_TABLE='r2_dawn_creek_orchard_chapter_v1' as const;
export const CREEK_ORCHARD_CHAPTER_DDL=
  'CREATE TABLE r2_dawn_creek_orchard_chapter_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,creek_room TEXT NOT NULL,body TEXT NOT NULL) STRICT';
export const CREEK_ORCHARD_CHAPTER_EMPTY_BODY='[]' as const;
const maxBytes=65536;
const table=CREEK_ORCHARD_CHAPTER_TABLE;
const digestOf=(scope:CreekOrchardChapterScope,raw:string)=>createHash('sha256')
  .update(JSON.stringify(['dawn-creek-orchard-own-chapter@1',scope,raw]),'utf8').digest('hex');
const sameCommand=(a:CreekOrchardChapterCommand,b:CreekOrchardChapterCommand)=>
  a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
export type CreekOrchardChapterImage=Readonly<{
  raw:string;digest:string;state:CreekOrchardChapterState;receipts:readonly CreekOrchardChapterReceipt[];
}>;
export type CreekOrchardChapterLookup=Readonly<{status:'missing'|'conflict'}>|
  Readonly<{status:'committed';receipt:CreekOrchardChapterReceipt}>;
export type CreekOrchardChapterAppend=Readonly<{nextRaw:string;receipt:CreekOrchardChapterReceipt;image:CreekOrchardChapterImage}>;

/** A native token can be consumed/read by several actions in one chain.
 * Creating a second parcel, rack, fit or loan under a prior token is not an
 * independent success. D2 uses original positive, monotonically allocated seq. */
function freshToken(r:CreekOrchardChapterReceipt):string|null{
  const a=r.command.action,d=r.evidence.detail;
  if((a==='fit-rope'||a==='fit-stone')&&d.kind==='fit')return d.token;
  if(a==='survey-beaver'&&d.kind==='survey')return d.token;
  if(a==='take-post'&&d.kind==='parcel')return d.token;
  if(a==='borrow-workshop-axe'&&d.kind==='axe-loan')return d.token;
  return null;
}
export function parseCreekOrchardChapterJournal(input:unknown,raw:unknown):CreekOrchardChapterImage|null{
  try{
    const scope=parseCreekOrchardChapterScope(input);
    if(!scope||typeof raw!=='string'||raw.length<2||raw.length>maxBytes||/[^\x20-\x7e]/.test(raw))return null;
    const parsed:unknown=JSON.parse(raw);
    if(!Array.isArray(parsed)||parsed.length>CREEK_ORCHARD_CHAPTER_MAX_EVENTS)return null;
    let state=emptyCreekOrchardChapter(scope),postSeq=0;
    const refs=new Set<string>(),proofs=new Set<string>(),created=new Set<string>();
    const receipts:CreekOrchardChapterReceipt[]=[];
    for(const v of parsed){
      const r=parseCreekOrchardChapterReceipt(v);
      if(!r||refs.has(r.command.ref)||proofs.has(r.evidence.nativeRef))return null;
      const token=freshToken(r);
      if(token){
        if(created.has(token))return null;
        if(r.command.action==='take-post'){
          const next=Number(token.slice('d2-formal:'.length));
          if(!Number.isSafeInteger(next)||next<=postSeq)return null;
          postSeq=next;
        }
        created.add(token);
      }
      const next=applyCreekOrchardChapterReceipt(state,r);
      if(!next)return null;
      state=next;receipts.push(r);refs.add(r.command.ref);proofs.add(r.evidence.nativeRef);
    }
    if(JSON.stringify(receipts)!==raw)return null;
    return Object.freeze({raw,digest:digestOf(scope,raw),state,receipts:Object.freeze(receipts)});
  }catch{return null;}
}
export function lookupCreekOrchardChapterRequest(image:CreekOrchardChapterImage,input:unknown):CreekOrchardChapterLookup{
  const command=parseCreekOrchardChapterCommand(input);
  if(!command)return Object.freeze({status:'conflict'});
  const receipt=image.receipts.find(r=>r.command.ref===command.ref);
  if(!receipt)return Object.freeze({status:'missing'});
  return sameCommand(receipt.command,command)?Object.freeze({status:'committed',receipt}):Object.freeze({status:'conflict'});
}
export function prepareCreekOrchardChapterAppend(input:unknown,beforeRaw:unknown,c:unknown,e:unknown):CreekOrchardChapterAppend|null{
  const before=parseCreekOrchardChapterJournal(input,beforeRaw),command=parseCreekOrchardChapterCommand(c);
  const evidence=parseCreekOrchardChapterEvidence(e);
  if(!before||!command||!evidence||before.state.seq>=CREEK_ORCHARD_CHAPTER_MAX_EVENTS||
     lookupCreekOrchardChapterRequest(before,command).status!=='missing')return null;
  const nextRaw=JSON.stringify([...before.receipts,{seq:before.state.seq+1,command,evidence}]);
  const image=parseCreekOrchardChapterJournal(before.state.scope,nextRaw);
  const receipt=image?.receipts[before.state.seq];
  return image&&receipt?Object.freeze({nextRaw,receipt,image}):null;
}
export function hasDawnCreekOrchardExactChapterJournalCas(input:unknown,beforeRaw:unknown,nextRaw:unknown,c:unknown,e:unknown):boolean{
  return typeof nextRaw==='string'&&prepareCreekOrchardChapterAppend(input,beforeRaw,c,e)?.nextRaw===nextRaw;
}
export function projectCreekOrchardChapterReceipt(image:CreekOrchardChapterImage,command:unknown){
  const found=lookupCreekOrchardChapterRequest(image,command);
  if(found.status!=='committed')return null;
  const {seq,command:{action,ref,attemptEpoch}}=found.receipt;
  if(isCreekOrchardNativeBeaverAction(action))return null;
  const raw=JSON.stringify(image.receipts.slice(0,seq));
  // Historical receipts identify the exact prefix at their actual commit,
  // never silently borrow today's digest or expose the private native record.
  return Object.freeze({action,ref,attemptEpoch,seq,digest:digestOf(image.state.scope,raw)});
}
export function projectCreekOrchardChapterCompletion(image:CreekOrchardChapterImage):CreekOrchardChapterCompletion|null{
  const c=image.state.completed,r=image.receipts[image.receipts.length-1];
  return c&&r?.command.action==='witness-nursery'&&r.command.ref===c.ref&&r.seq===image.state.seq
    ?Object.freeze({ref:c.ref,digest:image.digest}):null;
}
/** Projection stays observational, never exposing a material token, FLV
 * digest, native proof id, session/seat reference or authorizing any offer. */
export function projectCreekOrchardChapter(image:CreekOrchardChapterImage){
  const s=image.state,w=s.water;
  const sample=(x:typeof s.downstream)=>x?Object.freeze({ref:x.ref,values:x.values}):null;
  return Object.freeze({seq:s.seq,digest:image.digest,route:s.route,downstream:sample(s.downstream),intake:sample(s.intake),
    fit:s.fit?.tie??null,parcel:s.parcel?.phase??null,shore:s.shore?.phase==='withdrawn'?null:s.shore?.phase??null,
    axe:!s.completed&&s.axe?.phase==='loaned'?'loaned' as const:null,
    water:w?Object.freeze({ref:w.ref,terrainRevision:w.terrainRevision,split:w.split,homes:w.homes,nursery:w.nursery}):null,
    completed:projectCreekOrchardChapterCompletion(image)});
}
