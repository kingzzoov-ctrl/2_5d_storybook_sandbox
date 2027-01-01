import {
  advanceArchiveCaseRelayStory, ARCHIVE_CASE_RELAY_EMPTY, archiveCaseRelayDigest, archiveCaseRelayKeys,
  parseArchiveCaseRelayCommand, type ArchiveCaseRelayCommand, type ArchiveCaseRelayEvidence, type ArchiveCaseRelayGraph,
  type ArchiveCaseRelayProgress,type ArchiveCaseRelayReceipt,
} from '../quests/r2_original_archive_case_relay_story.ts';

export const ARCHIVE_CASE_RELAY_LEDGER_VERSION='archive-own-case-relay-journal@1';
export type ArchiveCaseRelayJournalScope=Readonly<{ownerId:string;roomId:string;worldSaveId:string;saveEpoch:string;installation:string}>;
type Entry=Readonly<{command:ArchiveCaseRelayCommand;evidence:ArchiveCaseRelayEvidence;receipt:ArchiveCaseRelayReceipt;prev:string;digest:string}>;
export type ArchiveCaseRelayJournal=Readonly<{
  progress:ArchiveCaseRelayProgress;graph:ArchiveCaseRelayGraph|null;head:string;entries:readonly Entry[];
}>;
const scopeKey=(s:ArchiveCaseRelayJournalScope)=>
  [s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.installation] as const;
const starting=(s:ArchiveCaseRelayJournalScope)=>archiveCaseRelayDigest(JSON.stringify([ARCHIVE_CASE_RELAY_LEDGER_VERSION,scopeKey(s)]));
const tail=(prev:string,command:ArchiveCaseRelayCommand,evidence:ArchiveCaseRelayEvidence,receipt:ArchiveCaseRelayReceipt)=>
  archiveCaseRelayDigest(JSON.stringify([prev,command,evidence,receipt]));
// Resource bound fails closed rather than truncating old trial or unknown receipts.
const MAX_BYTES=16_000_000,MAX_ROWS=16_384;
const freeze=(j:ArchiveCaseRelayJournal)=>Object.freeze(j);
export function encodeArchiveCaseRelayJournal(s:ArchiveCaseRelayJournalScope,j:ArchiveCaseRelayJournal):string{
  return JSON.stringify({version:ARCHIVE_CASE_RELAY_LEDGER_VERSION,scope:scopeKey(s),entries:j.entries});
}
export function emptyArchiveCaseRelayJournal(s:ArchiveCaseRelayJournalScope):string{
  return encodeArchiveCaseRelayJournal(s,freeze({progress:ARCHIVE_CASE_RELAY_EMPTY,graph:null,head:starting(s),entries:Object.freeze([])}));
}
const last=(j:ArchiveCaseRelayJournal)=>j.entries[j.entries.length-1];
export function readArchiveCaseRelayReceipt(j:ArchiveCaseRelayJournal,c:ArchiveCaseRelayCommand):ArchiveCaseRelayReceipt|null{
  const matched=j.entries.find(e=>e.command.ref===c.ref);
  return matched&&matched.command.attemptEpoch===c.attemptEpoch&&matched.command.op===c.op?matched.receipt:null;
}
export function appendArchiveCaseRelayJournal(s:ArchiveCaseRelayJournalScope,j:ArchiveCaseRelayJournal,
    c:ArchiveCaseRelayCommand,e:ArchiveCaseRelayEvidence):Readonly<{journal:ArchiveCaseRelayJournal;body:string;receipt:ArchiveCaseRelayReceipt}>|null{
  if(j.entries.length>=MAX_ROWS||j.entries.some(x=>x.command.ref===c.ref))return null;
  const p=last(j)?.evidence;
  if(p&&(e.frame<p.frame||e.tick<p.tick||e.frame===p.frame&&
    (e.x!==p.x||e.y!==p.y||e.z!==p.z||e.tick!==p.tick)))return null;
  const a=advanceArchiveCaseRelayStory(j.progress,j.graph,c,e);
  if(!a||a.evidence.frame!==a.evidence.tick)return null;
  const head=tail(j.head,c,a.evidence,a.receipt);
  const journal=freeze({progress:a.progress,graph:a.evidence.graph,head,entries:Object.freeze(
    [...j.entries,Object.freeze({command:c,evidence:a.evidence,receipt:a.receipt,prev:j.head,digest:head})])});
  const body=encodeArchiveCaseRelayJournal(s,journal);
  return body.length<=MAX_BYTES?Object.freeze({journal,body,receipt:a.receipt}):null;
}
export function parseArchiveCaseRelayJournal(s:ArchiveCaseRelayJournalScope,body:unknown):ArchiveCaseRelayJournal|null{
  if(typeof body!=='string'||body.length>MAX_BYTES)return null;
  try{
    const v:unknown=JSON.parse(body);
    if(!archiveCaseRelayKeys(v,['version','scope','entries'])||v.version!==ARCHIVE_CASE_RELAY_LEDGER_VERSION||
       JSON.stringify(v.scope)!==JSON.stringify(scopeKey(s))||!Array.isArray(v.entries)||v.entries.length>MAX_ROWS)return null;
    let progress=ARCHIVE_CASE_RELAY_EMPTY,graph:ArchiveCaseRelayGraph|null=null,head=starting(s);
    const entries:Entry[]=[],seen=new Set<string>();
    for(const item of v.entries){
      if(!archiveCaseRelayKeys(item,['command','evidence','receipt','prev','digest'])||item.prev!==head)return null;
      const c=parseArchiveCaseRelayCommand(item.command);
      if(!c||seen.has(c.ref))return null;
      const a=advanceArchiveCaseRelayStory(progress,graph,c,item.evidence);
      if(!a||a.evidence.frame!==a.evidence.tick)return null;
      const p=entries[entries.length-1]?.evidence;
      if(p&&(a.evidence.frame<p.frame||a.evidence.tick<p.tick||a.evidence.frame===p.frame&&
        (a.evidence.x!==p.x||a.evidence.y!==p.y||a.evidence.z!==p.z||a.evidence.tick!==p.tick)))return null;
      const digest=tail(head,c,a.evidence,a.receipt);
      if(digest!==item.digest||JSON.stringify(item.receipt)!==JSON.stringify(a.receipt))return null;
      entries.push(Object.freeze({command:c,evidence:a.evidence,receipt:a.receipt,prev:head,digest}));
      seen.add(c.ref);head=digest;progress=a.progress;graph=a.evidence.graph;
    }
    const j=freeze({progress,graph,head,entries:Object.freeze(entries)});
    return encodeArchiveCaseRelayJournal(s,j)===body?j:null;
  }catch{return null;}
}
export function hasArchiveCaseRelayExactJournalCas(s:ArchiveCaseRelayJournalScope,before:string,after:string,
    command:unknown,evidence:ArchiveCaseRelayEvidence):boolean{
  const c=parseArchiveCaseRelayCommand(command),j=parseArchiveCaseRelayJournal(s,before);
  return !!c&&!!j&&appendArchiveCaseRelayJournal(s,j,c,evidence)?.body===after;
}
