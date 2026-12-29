/** Data only, never the original formal owner grant, native file or action
 * authority. Only the separately selected first Creek D2 host emits these
 * same-visit records. Browser requests carry no actor, coordinates, native
 * consignment sequence, water revision, material or role. */
import { originalFirstChapterViewEpoch } from './r2_original_first_chapter_view.ts';

export const ORIGINAL_CREEK_OWN_D2_POST='creek-bay-own-original-d2-post@1' as const;
export const ORIGINAL_CREEK_D2_INPUT='original-formal-own-creek-d2-input@1' as const;
export const ORIGINAL_CREEK_D2_RESULT='original-formal-own-creek-d2-result@1' as const;
const actions=['accept-courier','post-pickup','post-stamp','post-receive','post-open-sluice',
  'witness-minimum','post-return-unused'] as const;
export type OriginalCreekD2Action=(typeof actions)[number];
export type OriginalCreekD2Outcome='committed'|'historical'|'not-run'|'held';
export type OriginalCreekD2View=Readonly<{
  frame:number;tick:number;stage:'observe'|OriginalCreekD2Action|'complete'|'unknown';
  parcel:'none'|'carried'|'stamped'|'received'|'returned'|'unknown';
  consignmentSeq:number|null;publicRevision:number|null;offers:readonly OriginalCreekD2Action[];
}>;
export type OriginalCreekD2SelectionView=Readonly<{
  edition:typeof ORIGINAL_CREEK_OWN_D2_POST;view:OriginalCreekD2View|null;
}>;
type Base=Readonly<{type:typeof ORIGINAL_CREEK_D2_INPUT;viewEpoch:string;seq:number;ref:string;action:OriginalCreekD2Action}>;
export type OriginalCreekD2Input=Base&(Readonly<{op:'act'}>|Readonly<{op:'readback'|'settle';priorRef:string}>);
export type OriginalCreekD2Result=Readonly<{
  type:typeof ORIGINAL_CREEK_D2_RESULT;viewEpoch:string;seq:number;ref:string;action:OriginalCreekD2Action;
  originalRef:string;status:OriginalCreekD2Outcome;canSettle?:true;
}>;
const exact=(value:unknown,names:readonly string[]):value is Record<string,unknown>=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value),keys=Reflect.ownKeys(value);
  return (proto===null||proto===Object.prototype)&&keys.length===names.length&&names.every(name=>{
    const d=Object.getOwnPropertyDescriptor(value,name);
    return d!==undefined&&'value' in d&&d.enumerable===true;
  });
};
const natural=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{32}$/.exec(v)?.[0]===v;
export const originalCreekD2Action=(v:unknown):v is OriginalCreekD2Action=>
  typeof v==='string'&&(actions as readonly string[]).includes(v);
const outcome=(v:unknown):v is OriginalCreekD2Outcome=>v==='committed'||v==='historical'||v==='not-run'||v==='held';
const stage=(v:unknown):v is OriginalCreekD2View['stage']=>v==='observe'||v==='complete'||v==='unknown'||originalCreekD2Action(v);
const parcel=(v:unknown):v is OriginalCreekD2View['parcel']=>
  v==='none'||v==='carried'||v==='stamped'||v==='received'||v==='returned'||v==='unknown';
function parse(raw:unknown,max:number):unknown {
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try{return JSON.parse(raw);}catch{return null;}
}
export function readOriginalCreekD2Input(raw:unknown):OriginalCreekD2Input|null {
  const v=parse(raw,512),keys=['type','viewEpoch','seq','ref','op','action'];
  if(!exact(v,keys)&&!exact(v,[...keys,'priorRef']))return null;
  if(v.type!==ORIGINAL_CREEK_D2_INPUT||!originalFirstChapterViewEpoch(v.viewEpoch)||!natural(v.seq,1)||
      !ref(v.ref)||!originalCreekD2Action(v.action))return null;
  const base={type:ORIGINAL_CREEK_D2_INPUT,viewEpoch:v.viewEpoch,seq:v.seq,ref:v.ref,action:v.action} as const;
  if(v.op==='act'&&!Object.hasOwn(v,'priorRef'))return Object.freeze({...base,op:'act'});
  if((v.op==='readback'||v.op==='settle')&&ref(v.priorRef)&&v.priorRef!==v.ref)
    return Object.freeze({...base,op:v.op,priorRef:v.priorRef});
  return null;
}
export function readOriginalCreekD2Result(raw:unknown):OriginalCreekD2Result|null {
  const v=parse(raw,700),keys=['type','viewEpoch','seq','ref','action','originalRef','status'];
  if((!exact(v,keys)&&!exact(v,[...keys,'canSettle']))||v.type!==ORIGINAL_CREEK_D2_RESULT||
      !originalFirstChapterViewEpoch(v.viewEpoch)||!natural(v.seq,1)||!ref(v.ref)||!ref(v.originalRef)||
      !originalCreekD2Action(v.action)||!outcome(v.status)||
      Object.hasOwn(v,'canSettle')&&(v.canSettle!==true||v.status!=='held'))return null;
  return Object.freeze({type:ORIGINAL_CREEK_D2_RESULT,viewEpoch:v.viewEpoch,seq:v.seq,ref:v.ref,
    action:v.action,originalRef:v.originalRef,status:v.status,...(v.canSettle===true?{canSettle:true as const}:{})});
}
export function readOriginalCreekD2View(v:unknown):OriginalCreekD2View|null {
  if(!exact(v,['frame','tick','stage','parcel','consignmentSeq','publicRevision','offers'])||
      !natural(v.frame)||!natural(v.tick)||!stage(v.stage)||!parcel(v.parcel)||
      (v.consignmentSeq!==null&&!natural(v.consignmentSeq,1))||
      (v.publicRevision!==null&&!natural(v.publicRevision))||!Array.isArray(v.offers)||
      v.offers.length>actions.length||!v.offers.every(originalCreekD2Action)||
      new Set(v.offers).size!==v.offers.length||
      (v.stage==='unknown'||v.parcel==='unknown'||v.publicRevision===null||v.stage==='complete'||v.stage==='observe')&&v.offers.length!==0)
    return null;
  return Object.freeze({frame:v.frame,tick:v.tick,stage:v.stage,parcel:v.parcel,
    consignmentSeq:v.consignmentSeq,publicRevision:v.publicRevision,offers:Object.freeze([...v.offers])});
}
export function readOriginalCreekD2SelectionView(v:unknown):OriginalCreekD2SelectionView|null {
  if(!exact(v,['edition','view'])||v.edition!==ORIGINAL_CREEK_OWN_D2_POST)return null;
  const view=v.view===null?null:readOriginalCreekD2View(v.view);
  return v.view!==null&&view===null?null:Object.freeze({edition:ORIGINAL_CREEK_OWN_D2_POST,view});
}
