/** Data only, never the original formal owner grant, native file or action
 * authority. Only the separately selected first Creek D2 host emits these
 * same-visit records. Browser requests carry no actor, coordinates, native
 * consignment sequence, water revision, material or role. */
import { originalFirstChapterViewEpoch,type OriginalCreekView } from './r2_original_first_chapter_view.ts';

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
/** Pure consistency predicates for the same native selected C1 frame.
 * An inconsistent known view is not evidence of a route, new permission or
 * a result transition. The actual host still owns every current read. */
export function originalCreekD2KnownView(v:OriginalCreekD2View|null):v is OriginalCreekD2View{
  if(!v||v.stage==='unknown'||v.parcel==='unknown'||v.publicRevision===null)return false;
  const seq=v.consignmentSeq,rev=v.publicRevision;
  if(v.offers.some(a=>a!==v.stage&&!(a==='post-return-unused'&&
      (v.stage==='post-stamp'||v.stage==='post-receive'))))return false;
  switch(v.stage){
    case 'observe':case 'accept-courier':return v.parcel==='none'&&seq===null&&rev===0;
    case 'post-pickup':return (v.parcel==='none'||v.parcel==='returned')&&seq===null&&rev===0;
    case 'post-stamp':return v.parcel==='carried'&&seq!==null&&rev===0;
    case 'post-receive':return v.parcel==='stamped'&&seq!==null&&rev===0;
    case 'post-open-sluice':return v.parcel==='received'&&seq!==null&&
      (rev===0||rev===1&&v.offers.length===0);
    case 'witness-minimum':case 'complete':return v.parcel==='received'&&seq!==null&&rev===1;
    default:return false;
  }
}
export function originalCreekD2MatchesChapter(v:OriginalCreekD2View|null,c:OriginalCreekView):boolean{
  if(!originalCreekD2KnownView(v))return false;
  if(v.stage==='observe'||v.stage==='accept-courier'){
    if(c.route!==null||c.work!==null||c.recordedPublicSupply)return false;
    return v.stage==='observe'?c.stage==='observe-both-sites'||c.stage==='observe-intake'||c.stage==='observe-downstream':
      c.stage==='accept-route';
  }
  if(c.route!=='courier')return false;
  switch(v.stage){
    case 'post-pickup':case 'post-stamp':case 'post-receive':
      return c.stage==='prepare-own-route'&&c.work===null&&!c.recordedPublicSupply;
    case 'post-open-sluice':
      return v.publicRevision===0?c.work===null&&!c.recordedPublicSupply&&
        (c.stage==='do-own-route-work'||c.stage==='prepare-own-route'&&v.offers.length===0):
        v.offers.length===0&&(c.stage==='do-own-route-work'&&c.work===null&&!c.recordedPublicSupply||
          c.stage==='witness-at-own-meter'&&c.work==='self'&&!c.recordedPublicSupply);
    case 'witness-minimum':return c.stage==='witness-at-own-meter'&&c.work==='self'&&c.recordedPublicSupply;
    case 'complete':return c.stage==='original-witness-recorded'&&c.work==='self'&&c.recordedPublicSupply;
    default:return false;
  }
}
export function originalCreekD2MatchesResult(before:OriginalCreekD2View,after:OriginalCreekD2View|null,
    action:OriginalCreekD2Action,status:Exclude<OriginalCreekD2Outcome,'held'>,
    beforeChapter:OriginalCreekView,afterChapter:OriginalCreekView):boolean{
  if(!originalCreekD2KnownView(before)||!originalCreekD2KnownView(after)||after.frame<before.frame||after.tick<before.tick||
     !originalCreekD2MatchesChapter(before,beforeChapter)||!originalCreekD2MatchesChapter(after,afterChapter))return false;
  if(status==='not-run')return after.stage===before.stage&&after.parcel===before.parcel&&
    after.consignmentSeq===before.consignmentSeq&&after.publicRevision===before.publicRevision&&
    afterChapter.stage===beforeChapter.stage&&afterChapter.route===beforeChapter.route&&afterChapter.work===beforeChapter.work&&
    afterChapter.recordedPublicSupply===beforeChapter.recordedPublicSupply;
  switch(action){
    case 'accept-courier':return before.stage==='accept-courier'&&after.stage==='post-pickup'&&(after.parcel==='none'||after.parcel==='returned');
    case 'post-pickup':return before.stage==='post-pickup'&&after.stage==='post-stamp'&&after.parcel==='carried';
    case 'post-stamp':return before.stage==='post-stamp'&&after.stage==='post-receive'&&after.parcel==='stamped'&&after.consignmentSeq===before.consignmentSeq;
    case 'post-receive':return before.stage==='post-receive'&&after.stage==='post-open-sluice'&&after.parcel==='received'&&
      after.consignmentSeq===before.consignmentSeq&&after.publicRevision===0&&afterChapter.stage==='do-own-route-work'&&
      afterChapter.route==='courier'&&afterChapter.work===null&&!afterChapter.recordedPublicSupply;
    case 'post-open-sluice':return before.stage==='post-open-sluice'&&before.publicRevision===0&&after.stage==='witness-minimum'&&
      after.parcel==='received'&&after.consignmentSeq===before.consignmentSeq&&after.publicRevision===1&&
      afterChapter.stage==='witness-at-own-meter'&&afterChapter.route==='courier'&&afterChapter.work==='self'&&afterChapter.recordedPublicSupply;
    case 'witness-minimum':return before.stage==='witness-minimum'&&after.stage==='complete'&&after.parcel==='received'&&
      after.consignmentSeq===before.consignmentSeq&&after.publicRevision===1;
    case 'post-return-unused':return (before.stage==='post-stamp'||before.stage==='post-receive')&&
      after.stage==='post-pickup'&&after.parcel==='returned';
  }
}

export function readOriginalCreekD2SelectionView(v:unknown):OriginalCreekD2SelectionView|null {
  if(!exact(v,['edition','view'])||v.edition!==ORIGINAL_CREEK_OWN_D2_POST)return null;
  const view=v.view===null?null:readOriginalCreekD2View(v.view);
  return v.view!==null&&view===null?null:Object.freeze({edition:ORIGINAL_CREEK_OWN_D2_POST,view});
}
