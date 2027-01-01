/** Presentation only for the explicitly selected private WEST round trip.
 * This codec is not an actor or file authority. It never selects a destination,
 * creates a connection, or substitutes an envelope for a native readback. */
import {
  DAWN_OWN_BOOKMARK_OUTPUT,DAWN_OWN_WATER_MAP,
  dawnOwnWaterActor,dawnOwnWaterRef,dawnOwnWaterScope,
  equalDawnOwnSelectedCommand,equalDawnOwnSelectedProgress,
  readDawnOwnBookmarkCommand,readDawnOwnBookmarkOutput,
  type DawnOwnBookmarkReceipt,type DawnOwnBookmarkView,type DawnOwnPostalReceipt,
  type DawnOwnSelectedCommand,type DawnOwnSelectedOp,type DawnOwnWaterDirection,
} from './r2_original_dawn_two_waterlines_private_play.ts';

export const DAWN_OWN_WEST_FORMAT='two-waterlines-postal-bookmark-west-roundtrip-v1' as const;
export const DAWN_OWN_WEST_INPUT='r2-original-own-dawn-west-roundtrip-input@4' as const;
export const DAWN_OWN_WEST_OUTPUT='r2-original-own-dawn-west-roundtrip-output@4' as const;
export const DAWN_OWN_WEST_CREEK_MAP='creek-bay-graybox@2' as const;
const directions=['north','east','south','west'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;

export type DawnOwnWestVisit=0|1|2;
export type DawnOwnWestMap=typeof DAWN_OWN_WATER_MAP|typeof DAWN_OWN_WEST_CREEK_MAP;
export type DawnOwnWestOp='depart-west'|'return-west';
export type DawnOwnWestCommand=Readonly<{op:DawnOwnWestOp;ref:string}>;
export type DawnOwnWestSelectedCommand=DawnOwnSelectedCommand|DawnOwnWestCommand;
export type DawnOwnWestSelectedOp=DawnOwnSelectedOp|DawnOwnWestOp;
export type DawnOwnWestAttempt=Readonly<{command:DawnOwnWestSelectedCommand;attemptEpoch:string}>;
export type DawnOwnWestReceipt=Readonly<{ref:string;attemptEpoch:string}&(
  {action:'depart-west';fromVisit:0;toVisit:1}|{action:'return-west';fromVisit:1;toVisit:2}
)>;
export type DawnOwnWestOffer=Readonly<{op:DawnOwnWestSelectedOp;offer:string}>;
export type DawnOwnWestView=Readonly<{
  visit:DawnOwnWestVisit;map:DawnOwnWestMap;frame:number;x:number;y:number;move:boolean;
  opening:DawnOwnBookmarkView|null;held:DawnOwnWestAttempt|null;offers:readonly DawnOwnWestOffer[];
  outbound:DawnOwnWestReceipt|null;returning:DawnOwnWestReceipt|null;
}>;
type InputHead=Readonly<{type:typeof DAWN_OWN_WEST_INPUT;epoch:string;visit:DawnOwnWestVisit;seq:number}>;
export type DawnOwnWestInput=Readonly<{type:typeof DAWN_OWN_WEST_INPUT;kind:'hello'}|InputHead&(
  {kind:'view'|'wait-office'|'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnWestSelectedCommand;offer:string}|
  {kind:'check';command:DawnOwnWestSelectedCommand;attemptEpoch:string}
)>;
type OutputHead=Readonly<{type:typeof DAWN_OWN_WEST_OUTPUT;scope:string;actor:string;epoch:string;visit:DawnOwnWestVisit;seq:number}>;
export type DawnOwnWestOutput=Readonly<OutputHead&(
  {kind:'welcome';seq:0;view:DawnOwnWestView}|{kind:'view';view:DawnOwnWestView}|{kind:'wait'}|
  {kind:'result';command:DawnOwnWestSelectedCommand;attemptEpoch:string;outcome:typeof outcomes[number];
   view:DawnOwnWestView|null;postalReceipt:DawnOwnPostalReceipt|null;bookmarkReceipt:DawnOwnBookmarkReceipt|null;
   westReceipt:DawnOwnWestReceipt|null}|
  {kind:'handoff';receipt:DawnOwnWestReceipt}
)>;
type Row=Record<string,unknown>;
const plain=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const keys=(v:Row,names:readonly string[])=>Reflect.ownKeys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
const natural=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&!Object.is(v,-0);
const coord=(v:unknown,limit:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<limit&&!Object.is(v,-0);
function oneOf<T extends string>(v:unknown,list:readonly T[]):v is T{return typeof v==='string'&&(list as readonly string[]).includes(v);}
function json(raw:unknown,max:number):Row|null{
  if(typeof raw!=='string'||raw.length<1||raw.length>max)return null;
  try{const v:unknown=JSON.parse(raw);return plain(v)&&JSON.stringify(v)===raw?v:null;}catch{return null;}
}
export const isDawnOwnWestVisit=(v:unknown):v is DawnOwnWestVisit=>v===0||v===1||v===2;
export const isDawnOwnWestOp=(v:unknown):v is DawnOwnWestOp=>v==='depart-west'||v==='return-west';
export const isDawnOwnWestCommand=(c:DawnOwnWestSelectedCommand):c is DawnOwnWestCommand=>isDawnOwnWestOp(c.op);
export function readDawnOwnWestCommand(v:unknown):DawnOwnWestSelectedCommand|null{
  if(plain(v)&&keys(v,['op','ref'])&&isDawnOwnWestOp(v.op)&&dawnOwnWaterRef(v.ref))
    return Object.freeze({op:v.op,ref:v.ref});
  return readDawnOwnBookmarkCommand(v);
}
export function equalDawnOwnWestAttempt(a:DawnOwnWestAttempt,b:DawnOwnWestAttempt):boolean{
  if(a.attemptEpoch!==b.attemptEpoch)return false;
  const x=a.command,y=b.command;
  if(isDawnOwnWestCommand(x)||isDawnOwnWestCommand(y))return x.op===y.op&&x.ref===y.ref;
  return equalDawnOwnSelectedCommand(x,y);
}
export function readDawnOwnWestAttempt(v:unknown):DawnOwnWestAttempt|null{
  if(!plain(v)||!keys(v,['command','attemptEpoch'])||!dawnOwnWaterRef(v.attemptEpoch))return null;
  const command=readDawnOwnWestCommand(v.command);
  return command&&(!isDawnOwnWestCommand(command)||command.ref!==v.attemptEpoch)?Object.freeze({command,attemptEpoch:v.attemptEpoch}):null;
}
export function readDawnOwnWestReceipt(v:unknown):DawnOwnWestReceipt|null{
  if(!plain(v)||!keys(v,['action','ref','attemptEpoch','fromVisit','toVisit'])||
     !dawnOwnWaterRef(v.ref)||!dawnOwnWaterRef(v.attemptEpoch)||v.ref===v.attemptEpoch)return null;
  if(v.action==='depart-west'&&v.fromVisit===0&&v.toVisit===1)
    return Object.freeze({action:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch,fromVisit:0,toVisit:1} as const);
  if(v.action==='return-west'&&v.fromVisit===1&&v.toVisit===2)
    return Object.freeze({action:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch,fromVisit:1,toVisit:2} as const);
  return null;
}
export function sameDawnOwnWestReceipt(a:DawnOwnWestReceipt|null,b:DawnOwnWestReceipt|null):boolean{
  return a===b||a!==null&&b!==null&&a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch&&
    a.fromVisit===b.fromVisit&&a.toVisit===b.toVisit;
}
export function dawnOwnWestReceiptMatches(r:DawnOwnWestReceipt|null,a:DawnOwnWestAttempt):boolean{
  return r!==null&&r.action===a.command.op&&r.ref===a.command.ref&&r.attemptEpoch===a.attemptEpoch;
}
export function readDawnOwnWestInput(raw:unknown):DawnOwnWestInput|null{
  const v=json(raw,1024);
  if(!v||v.type!==DAWN_OWN_WEST_INPUT)return null;
  if(v.kind==='hello'&&keys(v,['type','kind']))return Object.freeze({type:DAWN_OWN_WEST_INPUT,kind:'hello'});
  if(!dawnOwnWaterRef(v.epoch)||!natural(v.seq,1)||v.seq>0xffff_ffff||!isDawnOwnWestVisit(v.visit))return null;
  const base={type:DAWN_OWN_WEST_INPUT,epoch:v.epoch,visit:v.visit,seq:v.seq} as const;
  const h=['type','kind','epoch','visit','seq'];
  if(v.kind==='view'&&keys(v,h))return Object.freeze({...base,kind:v.kind});
  if((v.kind==='wait-office'||v.kind==='cancel-office-wait')&&v.visit===0&&keys(v,h))
    return Object.freeze({...base,kind:v.kind});
  if(v.kind==='move'&&keys(v,[...h,'direction'])&&oneOf(v.direction,directions))
    return Object.freeze({...base,kind:v.kind,direction:v.direction});
  if(v.kind==='act'&&keys(v,[...h,'command','offer'])&&dawnOwnWaterRef(v.offer)){
    const command=readDawnOwnWestCommand(v.command);
    if(!command||isDawnOwnWestCommand(command)&&command.ref===v.epoch||
       (command.op==='depart-west'?v.visit!==0:command.op==='return-west'?v.visit!==1:v.visit!==0))return null;
    return Object.freeze({...base,kind:v.kind,command,offer:v.offer});
  }
  if(v.kind==='check'&&keys(v,[...h,'command','attemptEpoch'])&&dawnOwnWaterRef(v.attemptEpoch)){
    const command=readDawnOwnWestCommand(v.command);
    return command&&(isDawnOwnWestCommand(command)?command.ref!==v.attemptEpoch:v.visit===0)?
      Object.freeze({...base,kind:v.kind,command,attemptEpoch:v.attemptEpoch}):null;
  }
  return null;
}
/** Reuse the original pure local proof grammar *inside* v4. No @3 message
 * is accepted on the network or emitted by this selected transport. */
function openingProof(v:unknown,h:OutputHead):DawnOwnBookmarkView|null{
  const m=readDawnOwnBookmarkOutput(JSON.stringify({type:DAWN_OWN_BOOKMARK_OUTPUT,
    scope:h.scope,actor:h.actor,epoch:h.epoch,seq:0,kind:'welcome',view:v}));
  return m?.kind==='welcome'?m.view:null;
}
function viewOf(v:unknown,h:OutputHead):DawnOwnWestView|null{
  const visit=h.visit,map=visit===1?DAWN_OWN_WEST_CREEK_MAP:DAWN_OWN_WATER_MAP;
  if(!plain(v)||!keys(v,['visit','map','frame','x','y','move','opening','held','offers','outbound','returning'])||
     v.visit!==visit||v.map!==map||!natural(v.frame)||v.frame>0xffff_ffff||
     !coord(v.x,visit===1?96:32)||!coord(v.y,visit===1?72:24)||typeof v.move!=='boolean'||
     !Array.isArray(v.offers)||v.offers.length>10)return null;
  const opening=visit===0?openingProof(v.opening,h):null;
  if(visit===0?(!opening||opening.frame!==v.frame||opening.x!==v.x||opening.y!==v.y||
      opening.move!==v.move):v.opening!==null)return null;
  const held=readDawnOwnWestAttempt(v.held);
  if(v.held!==null&&(!held||v.move||v.offers.length!==0))return null;
  if(held&&isDawnOwnWestCommand(held.command)?opening?.held!=null:
     opening?.held!=null?!held||!equalDawnOwnWestAttempt(opening.held,held):held!==null)return null;
  if(held&&!isDawnOwnWestCommand(held.command)&&visit!==0)return null;
  if(held&&isDawnOwnWestCommand(held.command)&&
     (held.command.op==='depart-west'?visit!==0:visit!==1))return null;
  const outbound=readDawnOwnWestReceipt(v.outbound),returning=readDawnOwnWestReceipt(v.returning);
  if(visit===0?(v.outbound!==null||v.returning!==null):
     outbound?.action!=='depart-west'||(visit===1?v.returning!==null:
       returning?.action!=='return-west'||outbound.ref===returning.ref))return null;
  const offers:DawnOwnWestOffer[]=[],seen=new Set<DawnOwnWestSelectedOp>(),refs=new Set<string>();
  for(const o of v.offers){
    if(!plain(o)||!keys(o,['op','offer'])||!dawnOwnWaterRef(o.offer))return null;
    let op:DawnOwnWestSelectedOp;
    if(isDawnOwnWestOp(o.op)){
      op=o.op;
      if(op==='depart-west'?(visit!==0||!opening?.returnBookmark.bookmark||Math.floor(v.x)!==2||Math.floor(v.y)!==12):
         visit!==1||Math.floor(v.x)!==0||Math.floor(v.y)!==34)return null;
    }else{
      const match=opening?.offers.find(a=>a.op===o.op&&a.offer===o.offer);
      if(!match)return null;
      op=match.op;
    }
    if(seen.has(op)||refs.has(o.offer)||held)return null;
    seen.add(op);refs.add(o.offer);
    offers.push(Object.freeze({op,offer:o.offer}));
  }
  if(opening?.offers.some(o=>!offers.some(a=>a.op===o.op&&a.offer===o.offer)))return null;
  return Object.freeze({visit,map,frame:v.frame,x:v.x,y:v.y,move:v.move,opening,held,
    offers:Object.freeze(offers),outbound,returning});
}
export function readDawnOwnWestOutput(raw:unknown):DawnOwnWestOutput|null{
  const v=json(raw,8192);
  if(!v||v.type!==DAWN_OWN_WEST_OUTPUT||!dawnOwnWaterScope(v.scope)||!dawnOwnWaterActor(v.actor)||
     !dawnOwnWaterRef(v.epoch)||!isDawnOwnWestVisit(v.visit)||!natural(v.seq)||v.seq>0xffff_ffff)return null;
  const h={type:DAWN_OWN_WEST_OUTPUT,scope:v.scope,actor:v.actor,epoch:v.epoch,visit:v.visit,seq:v.seq} as const;
  const names=['type','kind','scope','actor','epoch','visit','seq'];
  if(v.kind==='wait'&&keys(v,names))return Object.freeze({...h,kind:'wait'});
  if(v.kind==='welcome'&&v.seq===0&&keys(v,[...names,'view'])){
    const view=viewOf(v.view,h);return view?Object.freeze({...h,seq:0,kind:'welcome',view}):null;
  }
  if(v.seq===0)return null;
  if(v.kind==='view'&&keys(v,[...names,'view'])){
    const view=viewOf(v.view,h);return view?Object.freeze({...h,kind:'view',view}):null;
  }
  if(v.kind==='handoff'&&keys(v,[...names,'receipt'])){
    const receipt=readDawnOwnWestReceipt(v.receipt);
    return receipt&&receipt.fromVisit===v.visit&&receipt.attemptEpoch===v.epoch?
      Object.freeze({...h,kind:'handoff',receipt}):null;
  }
  if(v.kind!=='result'||!keys(v,[...names,'command','attemptEpoch','outcome','view','postalReceipt','bookmarkReceipt','westReceipt'])||
    !dawnOwnWaterRef(v.attemptEpoch)||!oneOf(v.outcome,outcomes))return null;
  const command=readDawnOwnWestCommand(v.command),view=viewOf(v.view,h);
  if(!command||isDawnOwnWestCommand(command)&&command.ref===v.attemptEpoch||(v.view!==null&&!view))return null;
  const wanted={command,attemptEpoch:v.attemptEpoch};
  let postalReceipt:DawnOwnPostalReceipt|null=null,bookmarkReceipt:DawnOwnBookmarkReceipt|null=null,westReceipt:DawnOwnWestReceipt|null=null;
  if(isDawnOwnWestCommand(command)){
    if(v.postalReceipt!==null||v.bookmarkReceipt!==null||v.outcome==='committed')return null;
    westReceipt=readDawnOwnWestReceipt(v.westReceipt);
    if(v.outcome==='historical'){
      // A positive native journal read may prove only the receipt while
      // the live writer/arrival remains held. No view is not arrival.
      if(!westReceipt||!dawnOwnWestReceiptMatches(westReceipt,wanted)||westReceipt.fromVisit>v.visit||
         view&&(!sameDawnOwnWestReceipt(westReceipt,command.op==='depart-west'?view.outbound:view.returning)||
           (view.held!==null&&!equalDawnOwnWestAttempt(view.held,wanted))))return null;
    }else if(v.westReceipt!==null||v.outcome==='not-run'&&
      (!view||view.held||[view.outbound?.ref,view.returning?.ref].includes(command.ref)))return null;
    if(v.outcome==='unconfirmed'&&view&&(!view.held||!equalDawnOwnWestAttempt(view.held,wanted)))return null;
  }else{
    if(v.visit!==0||v.westReceipt!==null)return null;
    const parsed=readDawnOwnBookmarkOutput(JSON.stringify({type:DAWN_OWN_BOOKMARK_OUTPUT,
      scope:h.scope,actor:h.actor,epoch:h.epoch,seq:h.seq,kind:'result',command,attemptEpoch:v.attemptEpoch,
      outcome:v.outcome,view:view?.opening??null,postalReceipt:v.postalReceipt,bookmarkReceipt:v.bookmarkReceipt}));
    if(parsed?.kind!=='result'||view?.held&&isDawnOwnWestCommand(view.held.command))return null;
    postalReceipt=parsed.postalReceipt;bookmarkReceipt=parsed.bookmarkReceipt;
  }
  return Object.freeze({...h,kind:'result',...wanted,outcome:v.outcome,view,postalReceipt,bookmarkReceipt,westReceipt});
}
export function equalDawnOwnWestProgress(a:DawnOwnWestView,b:DawnOwnWestView):boolean{
  return a.visit===b.visit&&a.map===b.map&&sameDawnOwnWestReceipt(a.outbound,b.outbound)&&
    sameDawnOwnWestReceipt(a.returning,b.returning)&&
    (a.opening===null?b.opening===null:b.opening!==null&&equalDawnOwnSelectedProgress(a.opening,b.opening));
}
