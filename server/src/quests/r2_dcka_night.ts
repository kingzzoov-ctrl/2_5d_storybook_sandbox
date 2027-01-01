/** Four-room Night journal: original positive facts only, with a distinct
 * original stock return. Returning releases that work order but never erases
 * its durable prior receipt, duplicates its physical slot, or funds anyone. */
import type {NightOwnRackShiftFoot,NightOwnRackShiftMarker,NightOwnRackShiftStage} from '../world/r2_night_own_rack_shift_layout.ts';
import {originalNightOwnRackShiftLayout} from '../world/r2_night_own_rack_shift_layout.ts';
import {dckaNightSiteEvidence} from '../world/r2_dawn_creek_kiln_archive_layout.ts';
import {archiveCaseRelayDigest,archiveCaseRelayKeys,archiveCaseRelayUuid} from './r2_original_archive_case_relay_story.ts';
import {isR2NightOldAction,r2NightOldActionFact,reduceR2NightOldStory,type R2NightOldAction,type R2NightOldStoryFact}
  from './r2_original_night_rack_shift_story.ts';

export type DckaNightOp=R2NightOldAction|'return-to-stock';
export type DckaNightTerrain=Readonly<{stage:NightOwnRackShiftStage;stockChanges:number;rackChanges:number}>;
export type DckaNightEntry=Readonly<{seq:number;visit:2;op:DckaNightOp;ref:string;attemptEpoch:string;frame:number;roomTick:number;
  foot:NightOwnRackShiftFoot;markers:readonly NightOwnRackShiftMarker[];fact:R2NightOldStoryFact|null;origin:string|null}>;
export type DckaNightRead=Readonly<{entries:readonly DckaNightEntry[];active:readonly DckaNightEntry[];
  progress:NonNullable<ReturnType<typeof reduceR2NightOldStory>>;terrain:DckaNightTerrain;
  complete:Readonly<{ref:string;digest:string}>|null}>;
const keys=['seq','visit','op','ref','attemptEpoch','frame','roomTick','foot','markers','fact','origin'] as const;
const tick=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const isDckaNightOp=(v:unknown):v is DckaNightOp=>v==='return-to-stock'||isR2NightOldAction(v);
const nextStage=(stage:NightOwnRackShiftStage,op:DckaNightOp):NightOwnRackShiftStage=>
  op==='take-crate'?'held':op==='deliver-crate'?'rack':op==='return-to-stock'?'stock':stage;
export function dckaNightOpOffered(j:DckaNightRead,op:DckaNightOp):boolean {
  return op==='return-to-stock'?j.terrain.stage==='held'&&j.active.some(e=>e.op==='take-crate'):j.progress.operations.includes(op);
}
export function readDckaNight(ownerFileKey:string,value:unknown):DckaNightRead|null {
  try {
    if(!Array.isArray(value)||value.length>128)return null;
    let stage:NightOwnRackShiftStage='stock',stockChanges=0,rackChanges=0;
    let progress=reduceR2NightOldStory([])!;
    const entries:DckaNightEntry[]=[],seen=new Set<string>();
    let active:DckaNightEntry[]=[],taken:string|null=null;
    const layout=originalNightOwnRackShiftLayout();
    for(const e of value) {
      const last=entries.at(-1);
      if(!archiveCaseRelayKeys(e,keys)||e.seq!==entries.length+1||e.visit!==2||!isDckaNightOp(e.op)||
         !archiveCaseRelayUuid(e.ref)||!archiveCaseRelayUuid(e.attemptEpoch)||e.ref===e.attemptEpoch||seen.has(e.ref)||
         !tick(e.frame)||e.roomTick!==e.frame||!Array.isArray(e.foot)||e.foot.length!==3||
         last!==undefined&&(e.frame<last.frame||e.frame===last.frame&&!same(e.foot,last.foot)))return null;
      const op=e.op, [x,y,z]=e.foot;
      if(typeof x!=='number'||typeof y!=='number'||z!==0||Object.is(z,-0))return null;
      const witness=dckaNightSiteEvidence(op,stage,x,y,z,(cx,cy)=>layout.packedAt(cx,cy,stage));
      const isReturn=op==='return-to-stock';
      if(!witness||!same(e.foot,witness.foot)||!same(e.markers,witness.markers)||
         (isReturn?(stage!=='held'||!taken):!progress.operations.includes(op)))return null;
      const fact=isReturn?null:r2NightOldActionFact(op);
      const origin=op==='take-crate'?e.ref:taken;
      if(!same(e.fact,fact)||e.origin!==origin)return null;
      const exact=Object.freeze({seq:entries.length+1,visit:2 as const,op,ref:e.ref,attemptEpoch:e.attemptEpoch,
        frame:e.frame,roomTick:e.frame,foot:witness.foot,markers:witness.markers,fact,origin});
      if(!same(e,exact))return null;
      entries.push(exact);seen.add(exact.ref);
      if(isReturn){
        // Original returnToStock releases the held job/readiness only,
        // not the already chosen route or firsthand socket/well observations.
        const take=active.findIndex(a=>a.op==='take-crate');
        if(take<0)return null;
        active=active.slice(0,take);taken=null;stockChanges++;
      }
      else{active.push(exact);if(op==='take-crate'){taken=e.ref;stockChanges++;}if(op==='deliver-crate')rackChanges++;}
      stage=nextStage(stage,op);
      const updated=reduceR2NightOldStory(active.map(a=>a.fact));
      if(!updated||(updated.crateState==='checked'?'held':updated.crateState)!==stage)return null;
      progress=updated;
    }
    const last=active.at(-1);
    const complete=last?.op==='file-story'&&stage==='rack'&&progress.manual&&progress.handoff&&progress.returnConfirmed?
      Object.freeze({ref:last.ref,digest:archiveCaseRelayDigest(JSON.stringify(['dcka-night-complete@1',ownerFileKey,entries]))}):null;
    return Object.freeze({entries:Object.freeze(entries),active:Object.freeze(active),progress,
      terrain:Object.freeze({stage,stockChanges,rackChanges}),complete});
  }catch{return null;}
}
export function appendDckaNight(ownerFileKey:string,j:DckaNightRead,c:Readonly<{op:DckaNightOp;ref:string;attemptEpoch:string}>,
    frame:number,proof:Readonly<{foot:NightOwnRackShiftFoot;markers:readonly NightOwnRackShiftMarker[]}>):DckaNightRead|null {
  if(!dckaNightOpOffered(j,c.op)||j.complete)return null;
  const op=c.op,origin=op==='take-crate'?c.ref:j.active.find(e=>e.op==='take-crate')?.ref??null;
  const fact=op==='return-to-stock'?null:r2NightOldActionFact(op);
  return readDckaNight(ownerFileKey,[...j.entries,{seq:j.entries.length+1,visit:2,op,ref:c.ref,
    attemptEpoch:c.attemptEpoch,frame,roomTick:frame,foot:proof.foot,markers:proof.markers,fact,origin}]);
}
