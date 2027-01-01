/** Private Sugar native immutable journal and exact-byte CAS checks. */
import {createHash} from 'node:crypto';
import {
  SUGAR_MAX_EVENTS,applySugarOwnReceipt,emptySugarOwnState,isSugarLocalPublicAction,parseSugarLocalCommand,
  parseSugarLocalScope,parseSugarOwnEvidence,sugarOwnedCounts,sugarFrame,sugarGrainIndex,
  type SugarLocalCommand,type SugarLocalPublicAction,type SugarLocalScope,type SugarOwnReceipt,type SugarOwnState,
  type SugarSlot,
} from '../quests/r2_original_sugar_own_local.ts';

export const sugarDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v),'utf8').digest('hex');
export type SugarOwnJournal=Readonly<{raw:string;digest:string;state:SugarOwnState;events:readonly SugarOwnReceipt[]}>;
export type SugarOwnPublicReceipt=Readonly<{action:SugarLocalPublicAction;ref:string;attemptEpoch:string;seq:number;frame:number;digest:string}>;
const maxBytes=131072;
const canonical=(v:unknown)=>JSON.stringify(v);
const digest=(scope:SugarLocalScope,events:readonly SugarOwnReceipt[])=>sugarDigest(['sugar-own-local-journal@1',scope,events]);
export function parseSugarOwnJournal(input:unknown,raw:unknown):SugarOwnJournal|null{
  try{
    const scope=parseSugarLocalScope(input);
    if(!scope||typeof raw!=='string'||raw.length<2||raw.length>maxBytes||/[^\x20-\x7e]/.test(raw))return null;
    const parsed:unknown=JSON.parse(raw);
    if(!Array.isArray(parsed)||parsed.length>SUGAR_MAX_EVENTS)return null;
    let state=emptySugarOwnState(scope);
    const refs=new Set<string>(),nativeRefs=new Set<string>(),epochs=new Set<string>(),events:SugarOwnReceipt[]=[];
    for(const v of parsed){
      if(!v||Object.getPrototypeOf(v)!==Object.prototype||Reflect.ownKeys(v).length!==3||
         !Object.hasOwn(v,'command')||!Object.hasOwn(v,'evidence')||!Object.hasOwn(v,'seq')||v.seq!==events.length+1)return null;
      const command=parseSugarLocalCommand(v.command),evidence=parseSugarOwnEvidence(v.evidence);
      if(!command||!evidence||refs.has(command.ref)||refs.has(command.attemptEpoch)||epochs.has(command.ref)||
         nativeRefs.has(evidence.nativeRef))return null;
      const event=Object.freeze({seq:v.seq as number,command,evidence}),next=applySugarOwnReceipt(state,event);
      if(!next)return null;
      state=next;events.push(event);refs.add(command.ref);epochs.add(command.attemptEpoch);nativeRefs.add(evidence.nativeRef);
    }
    return canonical(events)===raw?Object.freeze({raw,digest:digest(scope,events),state,events:Object.freeze(events)}):null;
  }catch{return null;}
}
export function lookupSugarOwnRequest(i:SugarOwnJournal,c:SugarLocalCommand){
  const r=i.events.find(e=>e.command.ref===c.ref);
  if(!r)return Object.freeze({status:'missing' as const});
  return r.command.action===c.action&&r.command.attemptEpoch===c.attemptEpoch?
    Object.freeze({status:'committed' as const,receipt:r}):Object.freeze({status:'conflict' as const});
}
export function prepareSugarOwnAppend(scope:unknown,old:unknown,c:unknown,e:unknown){
  const i=parseSugarOwnJournal(scope,old),command=parseSugarLocalCommand(c),evidence=parseSugarOwnEvidence(e);
  if(!i||!command||!evidence||lookupSugarOwnRequest(i,command).status!=='missing')return null;
  const raw=canonical([...i.events,{seq:i.events.length+1,command,evidence}]),image=parseSugarOwnJournal(i.state.scope,raw);
  return image?Object.freeze({raw,image,receipt:image.events[image.events.length-1]!}):null;
}
export function hasSugarOwnExactJournalCas(scope:unknown,old:unknown,next:unknown,c:unknown,e:unknown){
  return typeof next==='string'&&prepareSugarOwnAppend(scope,old,c,e)?.raw===next;
}
export function projectSugarOwnReceipt(i:SugarOwnJournal,c:SugarLocalCommand):SugarOwnPublicReceipt|null{
  if(!isSugarLocalPublicAction(c.action))return null;
  const r=lookupSugarOwnRequest(i,c);
  if(r.status!=='committed')return null;
  const {seq,evidence}=r.receipt;
  return Object.freeze({action:c.action,ref:c.ref,attemptEpoch:c.attemptEpoch,seq,frame:evidence.frame,
    digest:digest(i.state.scope,i.events.slice(0,seq))});
}
export const SUGAR_SLOT_KEYS=['north','south','receiving'] as const;
export type SugarOwnSlotImage=Readonly<{slot:1|2|3;kind:SugarSlot;sourceRef:string;revision:number;lot:string|null}>;
const selection=(s:SugarLocalScope)=>[s.worldSaveId,s.saveEpoch,s.ownerId,s.installation,s.roomId,s.terrainEpochRef];
export const sugarSlotSourceRef=(s:SugarLocalScope,k:SugarSlot)=>sugarDigest(['sugar-own-slot@1',selection(s),k,
  k==='north'?[57,16,513,0]:k==='south'?[61,48,513,0]:[74,32,513,0]]);
export const sugarOvenSourceRef=(s:SugarLocalScope)=>sugarDigest(['sugar-own-oven@1',selection(s),[47,26,508]]);
export function sugarOwnSlots(i:SugarOwnJournal):readonly SugarOwnSlotImage[]{
  const {events,state:s}=i;
  return Object.freeze(SUGAR_SLOT_KEYS.map((k,index)=>Object.freeze({
    slot:(index+1) as 1|2|3,kind:k,sourceRef:sugarSlotSourceRef(s.scope,k),
    revision:events.filter(x=>x.evidence.detail.kind==='custody'&&x.evidence.detail.slot===k&&
      (x.command.action==='park'||x.command.action==='retrieve'||x.command.action==='receive')).length,
    lot:s.held===k?s.lot:null,
  })));
}
export function projectSugarOwnProgress(i:SugarOwnJournal){
  const s=i.state;
  return Object.freeze({seq:s.seq,digest:i.digest,marker:!!s.lowMarker,low:s.low?.amount??null,north:s.north?.amount??null,
    survey:!!s.survey,harvest:Object.freeze(s.grains.map(g=>sugarGrainIndex(g.at))),mills:s.flour.length as 0|1|2,baked:s.lot!==null,
    route:s.route,held:s.held,signed:!!s.signed,received:!!s.received,
    bag:sugarOwnedCounts(s),condition:s.condition});
}
export function verifySugarJournalFrame(i:SugarOwnJournal,frame:unknown){
  return sugarFrame(frame)&&i.state.frame<=frame;
}
