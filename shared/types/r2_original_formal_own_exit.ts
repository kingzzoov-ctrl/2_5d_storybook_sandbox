/** The existing selected #939 owner-only exit has a separately correlated
 * optional browser display. A view epoch is only same-display correlation,
 * never a credential, room/character selector, or acknowledgement of C close. */
import { originalFirstChapterViewEpoch } from './r2_original_first_chapter_view.ts';

export const ORIGINAL_FORMAL_OWN_SAVE_EXIT='original-formal-current-own-save-exit@1';
export const ORIGINAL_FORMAL_OWN_EXIT_OFFER='original-formal-current-own-exit-offer@1';
export const ORIGINAL_FORMAL_OWN_EXIT_RESULT='original-formal-current-own-exit-result@1';
export type OriginalFormalOwnExitStatus='visit-saved'|'save-unconfirmed'|'unavailable';
export type OriginalFormalOwnExitFrame=Readonly<
  {type:typeof ORIGINAL_FORMAL_OWN_EXIT_OFFER;viewEpoch:string}|
  {type:typeof ORIGINAL_FORMAL_OWN_EXIT_RESULT;viewEpoch:string;status:OriginalFormalOwnExitStatus}
>;

function read(raw:unknown):Record<string,unknown>|null{
  if(typeof raw!=='string'||raw.length<2||raw.length>256)return null;
  try{
    const v:unknown=JSON.parse(raw);
    return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
  }catch{return null;}
}
/** Exact one-way shape. No identity, coordinates, alternate options or retry
 * parameters. Canonical bytes reject duplicate/extra fields at either end. */
export function originalFormalOwnExitRequest(viewEpoch:string):string|null{
  return originalFirstChapterViewEpoch(viewEpoch)?
    JSON.stringify({type:ORIGINAL_FORMAL_OWN_SAVE_EXIT,viewEpoch}):null;
}
export function readOriginalFormalOwnExitRequest(raw:unknown):string|null{
  const v=read(raw);
  return v?.type===ORIGINAL_FORMAL_OWN_SAVE_EXIT&&originalFirstChapterViewEpoch(v.viewEpoch)&&
    originalFormalOwnExitRequest(v.viewEpoch)===raw?v.viewEpoch:null;
}
export function readOriginalFormalOwnExitFrame(raw:unknown):OriginalFormalOwnExitFrame|null{
  const v=read(raw);
  if(!v||!originalFirstChapterViewEpoch(v.viewEpoch))return null;
  const {type,viewEpoch,status}=v;
  if(type===ORIGINAL_FORMAL_OWN_EXIT_OFFER){
    const frame=Object.freeze({type,viewEpoch});
    return JSON.stringify(frame)===raw?frame:null;
  }
  if(type===ORIGINAL_FORMAL_OWN_EXIT_RESULT&&
     (status==='visit-saved'||status==='save-unconfirmed'||status==='unavailable')){
    const frame=Object.freeze({type,viewEpoch,status});
    return JSON.stringify(frame)===raw?frame:null;
  }
  return null;
}
