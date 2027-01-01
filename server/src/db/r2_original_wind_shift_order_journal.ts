/** Canonical, finite replay of one selected original Windpass chapter. No database writer. */
import { createHash } from 'node:crypto';
import { applyWindShiftOrderReceipt, emptyWindShiftOrder, parseWindShiftOrderScope, parseWindShiftOrderReceipt,
  WIND_SHIFT_ORDER_ACTIONS, type WindShiftOrderScope, type WindShiftOrderState, type WindShiftOrderReceipt,
  type WindShiftOrderCommand, type WindShiftOrderEvidence } from '../quests/r2_original_wind_shift_order_story.ts';

export type WindShiftOrderJournal=Readonly<{raw:string;digest:string;scope:WindShiftOrderScope;
  state:WindShiftOrderState;receipts:readonly WindShiftOrderReceipt[]}>;
export type WindShiftOrderJournalAppend=Readonly<{prior:string;next:string;receipt:WindShiftOrderReceipt}>;
const digest=(scope:WindShiftOrderScope,raw:string)=>createHash('sha256')
  .update(JSON.stringify(['r2-wind-shift-order-journal-v1',scope,raw])).digest('hex');

export function parseOriginalWindShiftOrderJournal(scopeValue:unknown,raw:unknown):WindShiftOrderJournal|null{
  try{
    const scope=parseWindShiftOrderScope(scopeValue);
    if(!scope||typeof raw!=='string'||raw.length>25000)return null;
    const rows:unknown=JSON.parse(raw);
    if(!Array.isArray(rows)||rows.length>WIND_SHIFT_ORDER_ACTIONS.length)return null;
    const refs=new Set<string>(),proofs=new Set<string>(),receipts:WindShiftOrderReceipt[]=[];
    let state=emptyWindShiftOrder(scope);
    for(const row of rows){
      const r=parseWindShiftOrderReceipt(row);
      if(!r||refs.has(r.command.ref)||proofs.has(r.evidence.nativeRef))return null;
      const next=applyWindShiftOrderReceipt(state,r);
      if(!next)return null;
      refs.add(r.command.ref);proofs.add(r.evidence.nativeRef);receipts.push(r);state=next;
    }
    if(JSON.stringify(receipts)!==raw)return null;
    return Object.freeze({raw,digest:digest(scope,raw),scope,state,receipts:Object.freeze(receipts)});
  }catch{return null;}
}
export function prepareOriginalWindShiftOrderAppend(j:WindShiftOrderJournal,command:WindShiftOrderCommand,
  evidence:WindShiftOrderEvidence):WindShiftOrderJournalAppend|null{
  const receipt=parseWindShiftOrderReceipt({seq:j.state.seq+1,command,evidence});
  if(!receipt)return null;
  const next=JSON.stringify([...j.receipts,receipt]);
  return parseOriginalWindShiftOrderJournal(j.scope,next)?Object.freeze({prior:j.raw,next,receipt}):null;
}
/** The one stored row must advance by exactly one valid receipt without changing a prefix. */
export function isOriginalWindShiftOrderAppend(scope:unknown,prior:unknown,next:unknown):boolean{
  const a=parseOriginalWindShiftOrderJournal(scope,prior),b=parseOriginalWindShiftOrderJournal(scope,next);
  return !!a&&!!b&&b.receipts.length===a.receipts.length+1&&JSON.stringify(b.receipts.slice(0,-1))===a.raw;
}
export function originalWindShiftOrderReceiptAt(j:WindShiftOrderJournal,command:WindShiftOrderCommand):
  WindShiftOrderReceipt|null{
  return j.receipts.find(r=>r.command.ref===command.ref&&r.command.action===command.action&&
    r.command.attemptEpoch===command.attemptEpoch)??null;
}
