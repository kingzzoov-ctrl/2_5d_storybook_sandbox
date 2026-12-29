/** Only a selected original same-owner first WEST D0 -> C1 -> Dawn2 carrier.
 * These are data envelopes, never authentication, a seat, a crossing grant,
 * a room writer, or a transport permission. */
import { ORIGINAL_FIRST_CHAPTER_VIEW,readOriginalFirstChapterFrame,originalFirstChapterViewEpoch,
  type OriginalFirstChapterView } from './r2_original_first_chapter_view.ts';
import { readOriginalCreekD2SelectionView,type OriginalCreekD2SelectionView } from './r2_original_creek_own_d2_post.ts';

export const ORIGINAL_WEST_ROUND_TRIP='original-formal-own-west-first-roundtrip@1' as const;
export const ORIGINAL_WEST_SCENE='original-formal-own-west-scene@1' as const;
export const ORIGINAL_WEST_INPUT='original-formal-own-west-input@1' as const;
export const ORIGINAL_WEST_RESULT='original-formal-own-west-result@1' as const;
/** A separate, explicitly selected two-observation edition. This is a data label, never authority. */
export const ORIGINAL_CREEK_FIRST_OBSERVATIONS='original-formal-own-creek-first-observations@1' as const;
export const ORIGINAL_WEST_OBSERVATION_RESULT='original-formal-own-west-observation-result@1' as const;
export type OriginalWestObservationMark='downstream'|'intake';
export type OriginalWestObservationStatus='recorded'|'already-recorded'|'not-recorded'|'denied'|'held';
export type OriginalWestRoundTripLocation=Readonly<{region:'dawn-town';visit:0|2}|{region:'creek-bay';visit:1}>;
type Point=Readonly<{x:number;y:number}>;
export type OriginalWestRoundTripScene=Readonly<{
  region:'dawn-town'|'creek-bay';visit:0|1|2;
  mapRevision:'dawn-town-first-shift@1'|'creek-bay-graybox@2';
  frame:number;tick:number;x:number;y:number;z:number;
  condition:'alive'|'downed';canMove:boolean;atWest:boolean;
  width:32|96;height:24|72;terrain:string;
  crossing:Point;retreat:Point;
}>;
export type OriginalWestRoundTripSceneObservation=Readonly<{value:OriginalWestRoundTripScene;current():boolean}>;
type BaseInput=Readonly<{type:typeof ORIGINAL_WEST_INPUT;viewEpoch:string;seq:number;ref:string}>;
export type OriginalWestRoundTripInput=BaseInput&(
  Readonly<{op:'move';direction:'up'|'right'|'down'|'left'}>|
  Readonly<{op:'cross'}>|
  Readonly<{op:'reconcile';priorRef:string}>|
  Readonly<{op:'observe';mark:OriginalWestObservationMark}>|
  Readonly<{op:'observe-readback';mark:OriginalWestObservationMark;priorRef:string}>);
export type OriginalWestRoundTripAck=Readonly<{
  ref:string;seq:number;outcome:'applied'|'blocked'|'not-ready'|'unavailable'|'denied';
}>;
export type OriginalWestRoundTripFrame=Readonly<{
  type:typeof ORIGINAL_WEST_SCENE;viewEpoch:string;seq:number;
  current:OriginalWestRoundTripScene;ownChapter:OriginalFirstChapterView|null;ack:OriginalWestRoundTripAck|null;
  observationEdition?:typeof ORIGINAL_CREEK_FIRST_OBSERVATIONS;
  /** Only a separately selected truthful same-visit D2 projection. */
  d2Own?:OriginalCreekD2SelectionView;
}>;
type Terminal=Readonly<{type:typeof ORIGINAL_WEST_RESULT;viewEpoch:string;seq:number;ref:string;from:OriginalWestRoundTripLocation}>;
export type OriginalWestRoundTripResult=Terminal&(
  Readonly<{status:'crossed';to:OriginalWestRoundTripLocation}>|
  Readonly<{status:'held'|'not-crossed'}>);
export type OriginalWestObservationResult=Readonly<{type:typeof ORIGINAL_WEST_OBSERVATION_RESULT;
  viewEpoch:string;seq:number;ref:string;mark:OriginalWestObservationMark;status:OriginalWestObservationStatus}>;
export type OriginalWestRoundTripOutput=Readonly<{kind:'frames';frames:readonly [OriginalWestRoundTripFrame]}>|
  Readonly<{kind:'crossed'|'held'|'not-crossed';result:OriginalWestRoundTripResult}>|
  Readonly<{kind:'observation';result:OriginalWestObservationResult}>;

const exact=(v:unknown,names:readonly string[]):v is Record<string,unknown>=>{
  if(v===null||typeof v!=='object'||Array.isArray(v))return false;
  const proto=Object.getPrototypeOf(v),keys=Reflect.ownKeys(v);
  return (proto===null||proto===Object.prototype)&&keys.length===names.length&&names.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&'value' in d&&d.enumerable===true;
  });
};
const seq=(v:unknown,min=1):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
export const originalWestRoundTripRef=(v:unknown):v is string=>
  typeof v==='string'&&/^[0-9a-f]{32}$/.exec(v)?.[0]===v;
const point=(v:unknown,x:number,y:number):v is Point=>exact(v,['x','y'])&&v.x===x&&v.y===y;
function location(v:unknown):OriginalWestRoundTripLocation|null{
  if(!exact(v,['region','visit']))return null;
  if(v.region==='dawn-town'&&(v.visit===0||v.visit===2))return Object.freeze({region:v.region,visit:v.visit});
  if(v.region==='creek-bay'&&v.visit===1)return Object.freeze({region:v.region,visit:v.visit});
  return null;
}
export function readOriginalWestRoundTripScene(v:unknown):OriginalWestRoundTripScene|null{
  if(!exact(v,['region','visit','mapRevision','frame','tick','x','y','z','condition','canMove','atWest','width','height',
      'terrain','crossing','retreat'])||!seq(v.frame,0)||!seq(v.tick,0)||!finite(v.x)||!finite(v.y)||!finite(v.z)||
      (v.condition!=='alive'&&v.condition!=='downed')||typeof v.canMove!=='boolean'||typeof v.atWest!=='boolean'||
      (v.condition==='downed'&&(v.canMove||v.atWest))||typeof v.terrain!=='string')return null;
  if(v.region==='dawn-town'&&(v.visit===0||v.visit===2)&&v.mapRevision==='dawn-town-first-shift@1'&&
      v.width===32&&v.height===24&&point(v.crossing,2,12)&&point(v.retreat,7,12)){
    if(v.visit===2&&v.atWest)return null;
  }else if(!(v.region==='creek-bay'&&v.visit===1&&v.mapRevision==='creek-bay-graybox@2'&&
      v.width===96&&v.height===72&&point(v.crossing,0,34)&&point(v.retreat,9,34)))return null;
  if(v.x<0||v.y<0||v.x>=v.width||v.y>=v.height||v.terrain.length!==v.width*v.height||
      /[^drwou]/.test(v.terrain)||v.atWest&&(!v.canMove||v.z!==0||
        Math.floor(v.x)!==v.crossing.x||Math.floor(v.y)!==v.crossing.y))return null;
  return Object.freeze({region:v.region,visit:v.visit,mapRevision:v.mapRevision,frame:v.frame,tick:v.tick,
    x:v.x,y:v.y,z:v.z,condition:v.condition,canMove:v.canMove,atWest:v.atWest,width:v.width,height:v.height,
    terrain:v.terrain,crossing:Object.freeze({...v.crossing}),retreat:Object.freeze({...v.retreat})});
}
function parse(raw:unknown,max:number):unknown{
  if(typeof raw!=='string'||raw.length<1||raw.length>max)return null;
  try{return JSON.parse(raw);}catch{return null;}
}
export function readOriginalWestRoundTripInput(raw:unknown):OriginalWestRoundTripInput|null{
  const v=parse(raw,512);
  const base=['type','viewEpoch','seq','ref','op'];
  if(exact(v,[...base,'direction'])&&v.op==='move'&&
      (v.direction==='up'||v.direction==='right'||v.direction==='down'||v.direction==='left')){}
  else if(exact(v,base)&&v.op==='cross'){}
  else if(exact(v,[...base,'priorRef'])&&v.op==='reconcile'&&originalWestRoundTripRef(v.priorRef)){}
  else if(exact(v,[...base,'mark'])&&v.op==='observe'&&observationMark(v.mark)){}
  else if(exact(v,[...base,'mark','priorRef'])&&v.op==='observe-readback'&&observationMark(v.mark)&&
      originalWestRoundTripRef(v.priorRef)){}
  else return null;
  if(v.type!==ORIGINAL_WEST_INPUT||!originalFirstChapterViewEpoch(v.viewEpoch)||!seq(v.seq)||
      !originalWestRoundTripRef(v.ref))return null;
  const b={type:ORIGINAL_WEST_INPUT,viewEpoch:v.viewEpoch,seq:v.seq,ref:v.ref} as const;
  if(v.op==='move'&&(v.direction==='up'||v.direction==='right'||v.direction==='down'||v.direction==='left'))
    return Object.freeze({...b,op:'move',direction:v.direction});
  if(v.op==='cross')return Object.freeze({...b,op:'cross'});
  if(v.op==='reconcile'&&originalWestRoundTripRef(v.priorRef)&&v.priorRef!==v.ref)
    return Object.freeze({...b,op:'reconcile',priorRef:v.priorRef});
  if(v.op==='observe'&&observationMark(v.mark))return Object.freeze({...b,op:'observe',mark:v.mark});
  if(v.op==='observe-readback'&&observationMark(v.mark)&&originalWestRoundTripRef(v.priorRef)&&v.priorRef!==v.ref)
    return Object.freeze({...b,op:'observe-readback',mark:v.mark,priorRef:v.priorRef});
  return null;
}
const observationMark=(v:unknown):v is OriginalWestObservationMark=>v==='downstream'||v==='intake';
const observationStatus=(v:unknown):v is OriginalWestObservationStatus=>v==='recorded'||v==='already-recorded'||
  v==='not-recorded'||v==='denied'||v==='held';
function readAck(v:unknown):OriginalWestRoundTripAck|null{
  if(!exact(v,['ref','seq','outcome'])||!originalWestRoundTripRef(v.ref)||!seq(v.seq)||
      (v.outcome!=='applied'&&v.outcome!=='blocked'&&v.outcome!=='not-ready'&&v.outcome!=='unavailable'&&v.outcome!=='denied'))return null;
  return Object.freeze({ref:v.ref,seq:v.seq,outcome:v.outcome});
}
export function readOriginalWestRoundTripFrame(raw:unknown):OriginalWestRoundTripFrame|null{
  const v=parse(raw,10000);
  const keys=['type','viewEpoch','seq','current','ownChapter','ack'];
  if((!exact(v,keys)&&!exact(v,[...keys,'observationEdition'])&&
      !exact(v,[...keys,'observationEdition','d2Own']))||v.type!==ORIGINAL_WEST_SCENE||
      !originalFirstChapterViewEpoch(v.viewEpoch)||!seq(v.seq))return null;
  const current=readOriginalWestRoundTripScene(v.current),ack=v.ack===null?null:readAck(v.ack);
  if(!current||(v.ack!==null&&!ack))return null;
  const chapter=v.ownChapter===null?null:readOriginalFirstChapterFrame(JSON.stringify({
    type:ORIGINAL_FIRST_CHAPTER_VIEW,viewEpoch:v.viewEpoch,seq:v.seq,current:v.ownChapter,
  }))?.current??null;
  if((v.ownChapter!==null&&!chapter)||(chapter!==null&&chapter.region!==current.region)||
      current.visit===0&&!(chapter?.region==='dawn-town'&&chapter.stage==='original-bookmark-recorded'))return null;
  const observes=Object.hasOwn(v,'observationEdition');
  if(observes&&(v.observationEdition!==ORIGINAL_CREEK_FIRST_OBSERVATIONS||current.region!=='creek-bay'||
      current.visit!==1||chapter?.region!=='creek-bay'))return null;
  const selectedD2=Object.hasOwn(v,'d2Own'),d2=selectedD2?readOriginalCreekD2SelectionView(v.d2Own):null;
  if(selectedD2&&(!observes||!d2||current.region!=='creek-bay'||current.visit!==1||
      d2.view!==null&&(d2.view.frame!==current.frame||d2.view.tick!==current.tick)))return null;
  return Object.freeze({type:ORIGINAL_WEST_SCENE,viewEpoch:v.viewEpoch,seq:v.seq,current,ownChapter:chapter,ack,
    ...(observes?{observationEdition:ORIGINAL_CREEK_FIRST_OBSERVATIONS}:{}),...(d2?{d2Own:d2}:{})});
}
/** Exact private observation result; never the crossing terminal/close signal. */
export function readOriginalWestObservationResult(raw:unknown):OriginalWestObservationResult|null{
  const v=parse(raw,700);
  if(!exact(v,['type','viewEpoch','seq','ref','mark','status'])||v.type!==ORIGINAL_WEST_OBSERVATION_RESULT||
      !originalFirstChapterViewEpoch(v.viewEpoch)||!seq(v.seq)||!originalWestRoundTripRef(v.ref)||
      !observationMark(v.mark)||!observationStatus(v.status))return null;
  return Object.freeze({type:ORIGINAL_WEST_OBSERVATION_RESULT,viewEpoch:v.viewEpoch,seq:v.seq,ref:v.ref,
    mark:v.mark,status:v.status});
}
export function readOriginalWestRoundTripResult(raw:unknown):OriginalWestRoundTripResult|null{
  const v=parse(raw,700),keys=['type','viewEpoch','seq','ref','from','status'];
  if(!exact(v,keys)&&!exact(v,[...keys,'to']))return null;
  if(v.type!==ORIGINAL_WEST_RESULT||!originalFirstChapterViewEpoch(v.viewEpoch)||!seq(v.seq)||
      !originalWestRoundTripRef(v.ref))return null;
  const from=location(v.from);
  if(!from||from.visit===2)return null;
  const b={type:ORIGINAL_WEST_RESULT,viewEpoch:v.viewEpoch,seq:v.seq,ref:v.ref,from} as const;
  if(v.status==='crossed'&&Object.hasOwn(v,'to')){
    const to=location(v.to);
    return to&&to.visit===from.visit+1&&to.region!==from.region?Object.freeze({...b,status:'crossed',to}):null;
  }
  return (v.status==='held'||v.status==='not-crossed')&&!Object.hasOwn(v,'to')?Object.freeze({...b,status:v.status}):null;
}
