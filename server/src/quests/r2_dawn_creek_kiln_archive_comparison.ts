/** Original different-rules comparison. The new native file, its own
 * committed Night and Archive journals, and exact outbound crossing provide
 * real provenance, never a prior rehearsal receipt or an imported claim. */
import type {DckaNightRead} from './r2_dcka_night.ts';
import type {ArchiveCaseRelayJournal} from '../db/r2_original_archive_case_relay_journal.ts';
import {CASE_ORIGINALS} from '../world/chapters/kiln_archive_case_scene.ts';
import {KILN_ARCHIVE_RECORDS} from '../world/chapters/night_kiln_scene.ts';
import {archiveCaseRelayDigest,archiveCaseRelayHex,archiveCaseRelayKeys,archiveCaseRelayUuid} from './r2_original_archive_case_relay_story.ts';

export const DCKA_COMPARISON_KEY='clockwork-archive:night-handoff-working-note' as const;
export const DCKA_COMPARISON_LINE='夜窑先等上一班回铃，回页末页却把四处一律填作清晨。只记两份规矩不同，不记谁下令。';
export const DCKA_COMPARISON_NEXT='还要找潮盐自己留下的发、收两联，再实查一项今天可用的修复。';
export type DckaComparison=Readonly<{
  key:typeof DCKA_COMPARISON_KEY;ref:string;attemptEpoch:string;visit:3;frame:number;answer:'different-handoff-rules';
  foot:readonly [number,number,0];nightRef:string;nightDigest:string;manualRef:string;handoffRef:string;
  crossingRef:string;crossingDigest:string;rosterRef:string;fileLeadRef:string;relaySignRef:string;
  firstLead:'roster'|'returns';archiveHead:string;line:typeof DCKA_COMPARISON_LINE;next:typeof DCKA_COMPARISON_NEXT;
}>;
const keys=['key','ref','attemptEpoch','visit','frame','answer','foot','nightRef','nightDigest','manualRef','handoffRef',
  'crossingRef','crossingDigest','rosterRef','fileLeadRef','relaySignRef','firstLead','archiveHead','line','next'] as const;
export const dckaComparisonDigest=(v:DckaComparison)=>archiveCaseRelayDigest(JSON.stringify(v));
export function dckaComparisonSources(night:DckaNightRead,archive:ArchiveCaseRelayJournal){
  const manual=night.active.find(e=>e.op==='read-manual'),handoff=night.active.find(e=>e.op==='read-handoff');
  const roster=archive.entries.find(e=>e.command.op==='read-roster'),
    lead=archive.entries.find(e=>e.command.op==='file-lead'),
    sign=archive.entries.find(e=>e.command.op==='relay-sign');
  if(!night.complete||!archive.progress.complete||!archive.progress.lead||
     manual?.fact?.op!=='read-manual'||handoff?.fact?.op!=='read-handoff'||
     manual.fact.payload.source!==KILN_ARCHIVE_RECORDS.manual.source||
     handoff.fact.payload.source!==KILN_ARCHIVE_RECORDS.handoff.source||
     manual.fact.payload.version!==handoff.fact.payload.confirms||
     !roster||roster.evidence.originalSource!==CASE_ORIGINALS.roster.source||!lead||!sign)return null;
  return Object.freeze({nightRef:night.complete.ref,nightDigest:night.complete.digest,manualRef:manual.ref,handoffRef:handoff.ref,
    rosterRef:roster.command.ref,fileLeadRef:lead.command.ref,relaySignRef:sign.command.ref,firstLead:archive.progress.lead,
    archiveHead:archive.head});
}
export function parseDckaComparison(value:unknown,night:DckaNightRead,archive:ArchiveCaseRelayJournal,
    historicalSite:(x:number,y:number,z:0)=>boolean):DckaComparison|null {
  try{
    const s=dckaComparisonSources(night,archive);
    if(!s||!archiveCaseRelayKeys(value,keys)||value.key!==DCKA_COMPARISON_KEY||value.visit!==3||
       !archiveCaseRelayUuid(value.ref)||!archiveCaseRelayUuid(value.attemptEpoch)||value.ref===value.attemptEpoch||
       typeof value.frame!=='number'||!Number.isInteger(value.frame)||value.frame<0||value.frame>0xffffffff||Object.is(value.frame,-0)||
       value.answer!=='different-handoff-rules'||!Array.isArray(value.foot)||value.foot.length!==3||
       typeof value.foot[0]!=='number'||!Number.isFinite(value.foot[0])||typeof value.foot[1]!=='number'||
       !Number.isFinite(value.foot[1])||value.foot[2]!==0||Object.is(value.foot[2],-0)||
       !historicalSite(value.foot[0],value.foot[1],0)||
       !archiveCaseRelayUuid(value.crossingRef)||!archiveCaseRelayHex(value.crossingDigest)||
       value.line!==DCKA_COMPARISON_LINE||value.next!==DCKA_COMPARISON_NEXT||
       Object.entries(s).some(([k,v])=>value[k]!==v)||value.frame<(archive.entries.at(-1)?.evidence.frame??0))return null;
    return Object.freeze({key:DCKA_COMPARISON_KEY,ref:value.ref,attemptEpoch:value.attemptEpoch,visit:3,
      frame:value.frame,answer:'different-handoff-rules',foot:Object.freeze([value.foot[0],value.foot[1],0] as const),
      nightRef:s.nightRef,nightDigest:s.nightDigest,manualRef:s.manualRef,handoffRef:s.handoffRef,crossingRef:value.crossingRef,
      crossingDigest:value.crossingDigest,rosterRef:s.rosterRef,fileLeadRef:s.fileLeadRef,relaySignRef:s.relaySignRef,
      firstLead:s.firstLead,archiveHead:s.archiveHead,line:DCKA_COMPARISON_LINE,next:DCKA_COMPARISON_NEXT});
  }catch{return null;}
}
