/** Read-only companion to one matching original C1 chapter frame. Not a
 * command, chart, entity ID, entry permission or claim that water was witnessed. */
import { originalFirstChapterViewEpoch } from './r2_original_first_chapter_view.ts';

export const ORIGINAL_CREEK_WORKING_METER_GUIDE='r2-original-creek-working-meter-guide@1';
const states=['reference-route','at-reference-foot','steady-first','recover-first','reference-unconfirmed'] as const;
export type OriginalCreekWorkingMeterGuideState=typeof states[number];
export type OriginalCreekWorkingMeterGuideFrame=Readonly<{
  type:typeof ORIGINAL_CREEK_WORKING_METER_GUIDE;viewEpoch:string;seq:number;state:OriginalCreekWorkingMeterGuideState;
}>;

export function readOriginalCreekWorkingMeterGuideFrame(raw:unknown):OriginalCreekWorkingMeterGuideFrame|null {
  if(typeof raw!=='string'||raw.length<1||raw.length>512)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(v===null||typeof v!=='object'||Object.getPrototypeOf(v)!==Object.prototype)return null;
    const keys=['type','viewEpoch','seq','state'];
    if(Reflect.ownKeys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k)))return null;
    const x=v as Record<string,unknown>,state=states.find(s=>s===x.state);
    if(x.type!==ORIGINAL_CREEK_WORKING_METER_GUIDE||!originalFirstChapterViewEpoch(x.viewEpoch)||
        typeof x.seq!=='number'||!Number.isSafeInteger(x.seq)||x.seq<1||state===undefined)return null;
    return Object.freeze({type:ORIGINAL_CREEK_WORKING_METER_GUIDE,viewEpoch:x.viewEpoch,seq:x.seq,state});
  }catch{return null;}
}
