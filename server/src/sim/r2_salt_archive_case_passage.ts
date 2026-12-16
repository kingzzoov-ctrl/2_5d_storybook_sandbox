import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES, ARCHIVE_SITES, type ArchiveCell } from '../world/chapters/clockwork_archive_scene.ts';
import { CASE_ORIGINALS, CASE_SITES, KILN_ARCHIVE_K9_MAP } from '../world/chapters/kiln_archive_case_scene.ts';
import { SALT_ARCHIVE_LANDING_MAP } from '../world/chapters/salt_archive_landing_scene.ts';
import { SALT_BEACON_STORY_EVIDENCE, SALT_BEACON_STORY_ORIGINALS } from '../world/chapters/salt_tide_beacon_story_scene.ts';
import { buildClockworkCaseRelayScene, CLOCKWORK_CASE_RELAY_MAP, RELAY_REHEARSAL } from './r2_clockwork_archive_relay_gallery.ts';
import {
  ARCHIVE_NIGHT_COMPARISON, CLOCKWORK_CONTROL_ADVICE, createKilnArchiveCaseRelayWorkshop,
} from './r2_kiln_archive_case_arrival.ts';
import { createSaltBeaconArchiveLanding, type SaltBeaconStoryRecord, type SaltBeaconStorySeat } from './r2_salt_tide_beacon_story.ts';

export interface SaltArchiveCasePassageOptions {
  readonly mode:'in-process-salt-archive-case-passage@1';
  readonly backend:'memory';
  readonly contentKey:typeof ARCHIVE_CONTENT;
  readonly kilnMap:typeof KILN_ARCHIVE_K9_MAP;
  readonly foyerMap:typeof CLOCKWORK_CASE_RELAY_MAP;
  readonly saltMap:typeof SALT_ARCHIVE_LANDING_MAP;
  readonly worldSaveId:string;
  readonly saveEpoch:string;
  readonly authorizedActors:readonly string[];
  readonly invitedPair:readonly [string,string]|null;
}
const BASE_MODE='in-process-salt-archive-case-passage@1';
const HEARING_MODE='in-process-salt-archive-evidence-hearing@1';
export type ArchiveEvidenceHearingOptions=Readonly<Omit<SaltArchiveCasePassageOptions,'mode'>&{mode:typeof HEARING_MODE}>;
export const SALT_REPLY_CASE_NOTE='clockwork-archive:salt-reply-working-note';
export const ARCHIVE_EVIDENCE_DOCKET='clockwork-archive:independent-working-evidence-docket';
type LeanBody={x:number;y:number;z:number};
type Area='kiln'|'foyer'|'salt';
type Inner=ReturnType<typeof createKilnArchiveCaseRelayWorkshop>['members'][number]['local'];
type ArchiveVisit=ReturnType<Inner['current']>;
type Foyer=Extract<ArchiveVisit,{land:'foyer'}>;
type NightPresentation=Extract<ReturnType<Foyer['compareNightShift']>,{status:'own-night-handoff-comparison'}>['note'];
type RelayPresentation=Extract<ReturnType<Foyer['fileControlAdvice']>,{status:'own-control-recommendation'}>['note'];
type Answer='independent-evidence'|'same-day-proves-cause';
type InnerTicket=Extract<ReturnType<ArchiveVisit['prepareCrossing']>,{status:'crossing-prepared'}>['ticket'];
type Denial=Readonly<{status:'denied';reason:string}>;
type PassageReceipt=Readonly<{status:'arrived';land:Area}>;
type Crossing=Readonly<{
  cross():PassageReceipt|Denial;
  cancel():Readonly<{status:'cancelled'}>|Denial;
}>;
type Row=keyof typeof SALT_BEACON_STORY_ORIGINALS;
type Source=Readonly<{source:string;version:string;day:string}>;
type SaltPaper=Readonly<{record:SaltBeaconStoryRecord;outbound:Source;island:Source}>;
type SaltNote=Readonly<{
  key:typeof SALT_REPLY_CASE_NOTE;
  outbound:Source;island:Source;
  foyerSource:typeof CASE_ORIGINALS.returns.source;
  observed:string; boundary:string;
}>;
type Docket=Readonly<{
  key:typeof ARCHIVE_EVIDENCE_DOCKET;
  night:Readonly<{manual:string;revision:string;handoff:string;foyerRoster:typeof CASE_ORIGINALS.roster.source}>;
  salt:Readonly<{outbound:string;island:string;dayWithinSalt:string;foyerReturns:typeof CASE_ORIGINALS.returns.source}>;
  present:Readonly<{rehearsal:typeof RELAY_REHEARSAL;priority:RelayPresentation['priority'];scope:'local-rehearsal-only'}>;
  finding:string;remaining:string;
}>;
function hearingOnly<Enabled extends boolean,Actions extends object>(enabled:Enabled,actions:Actions) {
  return (enabled?actions:{}) as Enabled extends true ? Actions : Record<never,never>;
}
const onPad=(p:LeanBody|null,[x,y]:ArchiveCell)=>p!==null&&p.z===0&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&
  Math.abs(p.x-x-.5)<=.25&&Math.abs(p.y-y-.5)<=.25;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const fields=['mode','backend','contentKey','kilnMap','foyerMap','saltMap','worldSaveId','saveEpoch','authorizedActors','invitedPair'];

/** One explicit three-area local campaign. Both existing controllers stay
 * private; at P1 the real Archive body parks while its matched Salt body
 * walks. No map transfer, time, cargo, historical merger or gameplay award. */
export function createSaltArchiveCasePassage(o:SaltArchiveCasePassageOptions) {
  return assembleCase(o,false);
}

/** One private hearing from the two distinct originals and the owner's actual
 * two-terminal teaching rehearsal. Never a repaired public service, causal
 * finding, city control, formal case reward or new route.
 */
export function createArchiveEvidenceHearing(o:ArchiveEvidenceHearingOptions) {
  return assembleCase(o,true);
}
function assembleCase<Hearing extends boolean>(o:SaltArchiveCasePassageOptions|ArchiveEvidenceHearingOptions,hearing:Hearing) {
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==fields.length||!fields.every(key=>Object.hasOwn(o,key))||
      o.mode!==(hearing?HEARING_MODE:BASE_MODE)||o.backend!=='memory'||o.contentKey!==ARCHIVE_CONTENT||
      o.kilnMap!==KILN_ARCHIVE_K9_MAP||o.foyerMap!==CLOCKWORK_CASE_RELAY_MAP||o.saltMap!==SALT_ARCHIVE_LANDING_MAP||
      !Array.isArray(o.authorizedActors))throw Error('Explicit private Archive–Salt installation required');
  const authored=buildClockworkCaseRelayScene();
  const tile=([x,y]:ArchiveCell)=>authored.tiles[y*authored.engineSize+x];
  const landing=ARCHIVE_NODES.landing, pad=tile(landing), sign=ARCHIVE_SITES.landing;
  // This is the fixed, unchanging Foyer map which the case installer loads.
  // The point under the live feet and the native Salt cut are re-read per crossing.
  if(!pad||pad.elev!==Elevation.GROUND||pad.base!==BaseFluid.GRASS||pad.floor!==2||pad.obj!==0||
      tile(sign.pos)?.obj!==sign.obj)throw Error('Archive P1 was not the authored dry mooring');

  const shared={backend:o.backend,contentKey:o.contentKey,worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,
    authorizedActors:Array.from(o.authorizedActors),invitedPair:o.invitedPair};
  const archive=createKilnArchiveCaseRelayWorkshop({...shared,mode:'in-process-kiln-archive-case-relay-workshop@1',
    kilnMap:o.kilnMap,foyerMap:o.foyerMap});
  const salt=createSaltBeaconArchiveLanding({...shared,mode:'in-process-salt-beacon-archive-landing@1',
    entry:'archiveLanding',mapVersion:o.saltMap});
  const saltSeats=new Map(salt.story.seats.map(({actor,seat})=>[actor,seat] as const));
  if(archive.members.length!==saltSeats.size)throw Error('Unpaired local campaign actors');

  function register(inner:Inner, seat:SaltBeaconStorySeat) {
    let active:Area='kiln',rev=0,pending:Crossing|null=null;
    let outbound:Source|null=null,island:Source|null=null,signed:SaltPaper|null=null,carried:SaltPaper|null=null;
    let note:SaltNote|null=null,docket:Docket|null=null;
    let heardNight:NightPresentation|null=null,heardRelay:RelayPresentation|null=null;
    const unexpected=Object.freeze(deny('unexpected-hearing-input'));
    const stopped=(land:Area,stamp:number)=>
      active!==land||stamp!==rev ? deny('stale-visit') : pending ? deny('crossing-pending') : null;
    function coastGate() {
      const f=inner.current();
      if(f.land!=='foyer')return deny('no-own-p1-footing');
      const v=f.view();
      if(v.status!=='view'||!onPad(v.position,landing))return deny('no-own-p1-footing');
      if(salt.verifyOwnArchiveCut(seat).status!=='own-dry-t10-footing')return deny('no-own-t10-footing');
      return null;
    }
    function prepare(from:Area,to:Area,stamp:number,native?:InnerTicket) {
      let done:'cancelled'|PassageReceipt|null=null;
      const t:Crossing=Object.freeze({
        cross() {
          if(done==='cancelled')return deny('cancelled');
          if(done)return done;
          if(pending!==t||active!==from||rev!==stamp)return deny('stale-visit');
          if(native){
            const result=native.cross();
            if(result.status==='denied')return result;
            if(result.land!==to)throw Error('Inner Archive route drift');
          }else{
            const refused=coastGate();if(refused)return refused;
          }
          if(from==='salt'&&signed)carried=signed;
          done=Object.freeze({status:'arrived',land:to});
          pending=null;active=to;rev++;current=makeVisit(to,rev);
          return done;
        },
        cancel() {
          if(done==='cancelled')return {status:'cancelled' as const};
          if(done)return deny('already-crossed');
          if(pending!==t||active!==from||rev!==stamp)return deny('stale-visit');
          const result=native?.cancel();
          if(result?.status==='denied')return result;
          pending=null;done='cancelled';
          return {status:'cancelled' as const};
        },
      });
      pending=t;
      return {status:'crossing-prepared' as const,ticket:t};
    }
    function makeVisit(land:Area,stamp:number) {
      const act=<Args extends unknown[], R>(fn:(...args:Args)=>R)=>
        (...args:Args)=>stopped(land,stamp)??fn(...args);
      const acrossCoast=()=>{
        const refused=stopped(land,stamp)??coastGate();
        return refused??prepare(land,land==='salt'?'foyer':'salt',stamp);
      };
      if(land==='salt'){
        const s=salt.story;
        const bind=<Args extends unknown[],R>(fn:(owner:SaltBeaconStorySeat,...args:Args)=>R)=>
          act((...args:Args)=>fn(seat,...args));
        return Object.freeze({
          land,view:bind(s.view),move:bind(s.move),notice:bind(s.notice),accept:bind(s.accept),
          readShore:bind(s.readShore),optIn:bind(s.optIn),start:bind(s.start),cancelAtPost:bind(s.cancelAtPost),
          send:bind(s.send),stampPouch:bind(s.stampPouch),receiveAtIsland:bind(s.receiveAtIsland),
          replyAtIsland:bind(s.replyAtIsland),readReplyAtHeadland:bind(s.readReplyAtHeadland),
          readOriginal:act((which:Row)=>{
            const r=s.readOriginal(seat,which);
            if(r.status==='read-authored-original'){
              const old=SALT_BEACON_STORY_ORIGINALS[which], got=r.record;
              if(got.source===old.source&&got.version===old.version&&got.day===old.day){
                const snapshot=Object.freeze({source:got.source,version:got.version,day:got.day});
                if(which==='outbound')outbound=snapshot;else island=snapshot;
              }
            }
            return r; // display copy is separate from our source facts
          }),
          fileLog:act((reading:'reply-window-denied'|'message-stolen')=>{
            const r=s.fileLog(seat,reading);
            if(r.status!=='filed-own-beacon-log')return r;
            if(r.key===SALT_BEACON_STORY_EVIDENCE&&outbound&&island&&outbound.day===island.day&&outbound.source!==island.source)
              signed??=Object.freeze({record:r.record,outbound,island});
            return {status:r.status,key:r.key,notice:r.notice}; // no exported record handle
          }),
          prepareCrossing:acrossCoast,
        });
      }
      const v=inner.current();
      if(v.land!==land)throw Error('Archive visit lost ownership');
      const throughFreight=()=>{
        const refused=stopped(land,stamp);if(refused)return refused;
        const result=v.prepareCrossing();
        return result.status==='crossing-prepared'
          ?prepare(land,land==='kiln'?'foyer':'kiln',stamp,result.ticket):result;
      };
      if(v.land==='kiln'){
        return Object.freeze({
          land:v.land,view:act(v.view),move:act(v.move),notice:act(v.notice),accept:act(v.accept),inspect:act(v.inspect),
          optRelay:act(v.optRelay),leaveRelay:act(v.leaveRelay),takeCrate:act(v.takeCrate),markCrate:act(v.markCrate),
          readyRelay:act(v.readyRelay),passCrate:act(v.passCrate),deliver:act(v.deliver),returnToStock:act(v.returnToStock),
          confirmSafeReturn:act(v.confirmSafeReturn),readArchive:act(v.readArchive),fileStory:act(v.fileStory),
          readOwnStory:act(v.readOwnStory),prepareCrossing:throughFreight,
        });
      }
      const fileSaltReplyNote=act((reading:'documented-reply-gap'|'same-event',...extra:never[])=>{
        if(hearing&&extra.length)return unexpected;
        const body=v.view();
        if(body.status!=='view'||!onPad(body.position,CASE_SITES.petition.anchor))return deny('out-of-reach');
        const book=inner.caseBook();
        if(!book.filed||!book.read.includes('returns'))return deny('need-own-case-and-rejected-reply');
        if(!carried)return deny('need-own-carried-salt-log');
        if(reading!=='documented-reply-gap')return deny('records-do-not-share-case-date');
        const r=salt.story.readOwnLog(seat,carried.record);
        if(r.status!=='filed-own-beacon-log'||r.key!==SALT_BEACON_STORY_EVIDENCE||r.record!==carried.record)
          return deny('stale-own-salt-log');
        return {status:'own-salt-reply-case-note' as const,note:note??=Object.freeze({
          key:SALT_REPLY_CASE_NOTE,outbound:carried.outbound,island:carried.island,
          foyerSource:CASE_ORIGINALS.returns.source,
          observed:'两个潮盐原联同在节庆最后一轮：陆岬发了圆环哨，岛塔却没有获准回哨。',
          boundary:'回页的退信条另有所载，不能证明是同一天或同一事件，也不能证明今天的设施已打开。',
        } satisfies SaltNote)};
      });
      const compareNightShift=act((reading:Parameters<Foyer['compareNightShift']>[0],...extra:never[])=>{
        if(hearing&&extra.length)return unexpected;
        const r=v.compareNightShift(reading);
        if(hearing&&r.status==='own-night-handoff-comparison')heardNight=r.note;
        return r;
      });
      const fileControlAdvice=act((priority:RelayPresentation['priority'],...extra:never[])=>{
        if(hearing&&extra.length)return unexpected;
        const r=v.fileControlAdvice(priority);
        if(hearing&&r.status==='own-control-recommendation')heardRelay=r.note;
        return r;
      });
      const holdHearing=act((answer:Answer,...extra:never[])=>{
        if(extra.length)return unexpected;
        const body=v.view();
        if(body.status!=='view'||!onPad(body.position,CASE_SITES.petition.anchor))return deny('out-of-reach');
        if(answer!=='independent-evidence')return deny('records-do-not-establish-one-timeline-or-cause');
        if(!heardNight)return deny('need-own-night-presentation');
        if(!note)return deny('need-own-salt-presentation');
        if(!heardRelay)return deny('need-own-relay-presentation');
        // All three were explicitly presented earlier. These exact calls are
        // idempotent reads of the same existing notes and their native receipts,
        // not an alternate path for the hearing to sign earlier steps.
        const n=v.compareNightShift('different-handoff-rules');
        const s=fileSaltReplyNote('documented-reply-gap');
        const present=v.fileControlAdvice(heardRelay.priority);
        if(n.status!=='own-night-handoff-comparison'||n.note!==heardNight||
          n.note.key!==ARCHIVE_NIGHT_COMPARISON||n.note.rosterSource!==CASE_ORIGINALS.roster.source||
          s.status!=='own-salt-reply-case-note'||s.note!==note||
          s.note.foyerSource!==CASE_ORIGINALS.returns.source||s.note.outbound.source===s.note.island.source||
          s.note.outbound.day!==s.note.island.day||
          present.status!=='own-control-recommendation'||present.note!==heardRelay||
          present.note.key!==CLOCKWORK_CONTROL_ADVICE||present.note.reading!==n.note.key||
          present.note.exercise!==RELAY_REHEARSAL)return deny('own-hearing-source-unavailable');
        docket??=Object.freeze({
          key:ARCHIVE_EVIDENCE_DOCKET,
          night:Object.freeze({manual:n.note.manual.source,revision:n.note.manual.revision,handoff:n.note.handoff.source,
            foyerRoster:n.note.rosterSource}),
          salt:Object.freeze({outbound:s.note.outbound.source,island:s.note.island.source,
            dayWithinSalt:s.note.outbound.day,foyerReturns:s.note.foyerSource}),
          present:Object.freeze({rehearsal:present.note.exercise,priority:present.note.priority,scope:'local-rehearsal-only'}),
          finding:'夜窑交班守则与前庭名册不同；潮盐两联互相说明发出圆环哨却没获准回哨，不与夜窑并成一事。',
          remaining:'两路旧档不足以断定同日、同因或谁下令；继电教学仅为本人试验，不能证明当代设施已修复或城钟已接通。',
        } satisfies Docket);
        return Object.freeze({status:'own-independent-evidence-hearing' as const,docket});
      });
      return Object.freeze({
        land:v.land,view:act(v.view),move:act(v.move),notice:act(v.notice),openCase:act(v.openCase),
        readOriginal:act(v.readOriginal),fileLead:act(v.fileLead),compareNightShift,
        relayState:act(v.relayState),startRelay:act(v.startRelay),readRelay:act(v.readRelay),
        isolateRelay:act(v.isolateRelay),selectOtherRelay:act(v.selectOtherRelay),endRelay:act(v.endRelay),
        abortRelay:act(v.abortRelay),fileRelayStudy:act(v.fileRelayStudy),fileControlAdvice,
        prepareCrossing:throughFreight,prepareSaltLanding:acrossCoast,
        fileSaltReplyNote,...hearingOnly(hearing,{holdHearing}),
      });
    }
    let current=makeVisit(active,rev);
    return Object.freeze({current:()=>current,caseBook:inner.caseBook});
  }
  return Object.freeze({members:Object.freeze(archive.members.map(({actor,local})=>{
    const seat=saltSeats.get(actor);
    if(!seat)throw Error('No matching own Salt body');
    return Object.freeze({actor,local:register(local,seat)});
  }))});
}
