/** Original selected Windpass two-column local work order. Pure replay never
 * mints native evidence, people, a world clock, cargo, an opening or a writer. */
export const WIND_SHIFT_ORDER_ACTIONS=Object.freeze([
  'accept-order','read-lower','read-upper','submit-lower','submit-upper','verify-at-shelf',
  'record-lower-phase','record-upper-phase','file-at-w8',
] as const);
export type WindShiftOrderAction=typeof WIND_SHIFT_ORDER_ACTIONS[number];
export type WindShiftOrderSite='shelf'|'lower'|'upper'|'w8';
export type WindShiftOrderCommand=Readonly<{action:WindShiftOrderAction;ref:string;attemptEpoch:string}>;
export type WindShiftOrderScope=Readonly<{ownerId:string;roomId:string;worldSaveId:string;saveEpoch:string;installation:string;
  appointmentVersion:'wind-own-station-appointments@1'}>;
export type WindShiftOrderEvidence=Readonly<{
  frame:number;tick:number;nativeRef:string;site:WindShiftOrderSite;bodyRef:string;personRef:string;
  appointmentId:string;day:number;minute:number;dutyRef:string;orderId:string;
}>;
export type WindShiftOrderReceipt=Readonly<{seq:number;command:WindShiftOrderCommand;evidence:WindShiftOrderEvidence}>;
export type WindShiftOrderState=Readonly<{scope:WindShiftOrderScope;seq:number;lastFrame:number;orderId:string|null;
  accepted:WindShiftOrderReceipt|null;lowerRead:WindShiftOrderReceipt|null;upperRead:WindShiftOrderReceipt|null;
  lowerSigned:WindShiftOrderReceipt|null;upperSigned:WindShiftOrderReceipt|null;shelfVerified:WindShiftOrderReceipt|null;
  lowerPhase:WindShiftOrderReceipt|null;upperPhase:WindShiftOrderReceipt|null;filed:WindShiftOrderReceipt|null}>;
export const WIND_SHIFT_ORDER_SITE:Readonly<Record<WindShiftOrderAction,WindShiftOrderSite>>=Object.freeze({
  'accept-order':'shelf','read-lower':'lower','read-upper':'upper','submit-lower':'lower','submit-upper':'upper',
  'verify-at-shelf':'shelf','record-lower-phase':'lower','record-upper-phase':'upper','file-at-w8':'w8',
});
export const WIND_SHIFT_APPOINTMENT_VERSION='wind-own-station-appointments@1' as const;
export const WIND_SHIFT_SITES=Object.freeze({
  shelf:Object.freeze({person:'r2-windpass-zhushao',from:360,to:480}),
  lower:Object.freeze({person:'r2-windpass-zhushao',from:540,to:660}),
  upper:Object.freeze({person:'r2-windpass-feiyi',from:1080,to:1200}),
  w8:Object.freeze({person:'r2-windpass-feiyi',from:1260,to:1320}),
} as const);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const safe=/^[a-zA-Z0-9][a-zA-Z0-9._:@#-]{0,127}$/;
const hex=/^[a-f0-9]{64}$/;
const same=(r:RegExp,v:unknown):v is string=>typeof v==='string'&&r.exec(v)?.[0]===v;
export const windShiftOrderRef=(v:unknown):v is string=>same(uuid,v);
export const windShiftOrderFrame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const combined=Object.freeze({
  'accept-order':'accepted','read-lower':'lowerRead','read-upper':'upperRead','submit-lower':'lowerSigned',
  'submit-upper':'upperSigned','verify-at-shelf':'shelfVerified','record-lower-phase':'lowerPhase',
  'record-upper-phase':'upperPhase','file-at-w8':'filed',
} as const);
export function exactWindShiftObject(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const p=Object.getPrototypeOf(value);
  return (p===Object.prototype||p===null)&&Reflect.ownKeys(value).length===keys.length&&keys.every(k=>
    Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},'value'));
}
export function parseWindShiftOrderScope(v:unknown):WindShiftOrderScope|null{
  try{
    if(!exactWindShiftObject(v,['ownerId','roomId','worldSaveId','saveEpoch','installation','appointmentVersion'])||
       !same(safe,v.ownerId)||!same(safe,v.roomId)||!v.roomId.startsWith('r2:wind-own-shift-order:')||
       !same(safe,v.worldSaveId)||!same(safe,v.saveEpoch)||!windShiftOrderRef(v.installation)||
       v.appointmentVersion!==WIND_SHIFT_APPOINTMENT_VERSION)return null;
    return Object.freeze({ownerId:v.ownerId,roomId:v.roomId,worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,
      installation:v.installation,appointmentVersion:v.appointmentVersion});
  }catch{return null;}
}
export function parseWindShiftOrderCommand(v:unknown):WindShiftOrderCommand|null{
  try{
    if(!exactWindShiftObject(v,['action','ref','attemptEpoch'])||typeof v.action!=='string'||
       !(WIND_SHIFT_ORDER_ACTIONS as readonly string[]).includes(v.action)||!windShiftOrderRef(v.ref)||
       !windShiftOrderRef(v.attemptEpoch)||v.ref===v.attemptEpoch)return null;
    return Object.freeze({action:v.action as WindShiftOrderAction,ref:v.ref,attemptEpoch:v.attemptEpoch});
  }catch{return null;}
}
export function windShiftActualClock(frame:number){
  if(!windShiftOrderFrame(frame))return null;
  // WorldSim counts exactly 38400 genuine 32 Hz frames per 1200 s day,
  // with original 06:00 starting phase. Integer calculation avoids rounding
  // a near-boundary frame to the wrong side of a committed duty window.
  const t=frame+9600,day=Math.floor(t/38400),minute=Math.floor(t%38400*1440/38400);
  return Object.freeze({day,minute});
}
function evidenceOf(v:unknown):WindShiftOrderEvidence|null{
  if(!exactWindShiftObject(v,['frame','tick','nativeRef','site','bodyRef','personRef','appointmentId','day','minute','dutyRef','orderId'])||
     !windShiftOrderFrame(v.frame)||v.tick!==v.frame||!same(hex,v.nativeRef)||!same(safe,v.bodyRef)||
     typeof v.site!=='string'||!Object.hasOwn(WIND_SHIFT_SITES,v.site)||!same(safe,v.personRef)||
     !same(safe,v.appointmentId)||!same(safe,v.dutyRef)||!windShiftOrderRef(v.orderId))return null;
  const site=v.site as WindShiftOrderSite,def=WIND_SHIFT_SITES[site],clock=windShiftActualClock(v.frame);
  if(!clock||v.day!==clock.day||v.minute!==clock.minute||clock.minute<def.from||clock.minute>=def.to||
     !v.personRef.startsWith(def.person+':')||!windShiftOrderRef(v.personRef.slice(def.person.length+1))||
     v.appointmentId!==site+':'+v.personRef||v.dutyRef!==v.appointmentId+':'+clock.day)return null;
  return Object.freeze({frame:v.frame,tick:v.frame,nativeRef:v.nativeRef,site,bodyRef:v.bodyRef,personRef:v.personRef,
    appointmentId:v.appointmentId,day:clock.day,minute:clock.minute,dutyRef:v.dutyRef,orderId:v.orderId});
}
export function parseWindShiftOrderReceipt(v:unknown):WindShiftOrderReceipt|null{
  try{
    if(!exactWindShiftObject(v,['seq','command','evidence'])||!windShiftOrderFrame(v.seq)||v.seq<1||
       v.seq>WIND_SHIFT_ORDER_ACTIONS.length)return null;
    const command=parseWindShiftOrderCommand(v.command),evidence=evidenceOf(v.evidence);
    return command&&evidence&&evidence.site===WIND_SHIFT_ORDER_SITE[command.action]?
      Object.freeze({seq:v.seq,command,evidence}):null;
  }catch{return null;}
}
export function emptyWindShiftOrder(scope:WindShiftOrderScope):WindShiftOrderState{
  return Object.freeze({scope,seq:0,lastFrame:0,orderId:null,accepted:null,lowerRead:null,upperRead:null,
    lowerSigned:null,upperSigned:null,shelfVerified:null,lowerPhase:null,upperPhase:null,filed:null});
}
export function canAttemptWindShiftOrder(s:WindShiftOrderState,a:WindShiftOrderAction):boolean{
  if(s[combined[a]]!==null||s.filed!==null)return false;
  switch(a){
    case 'accept-order':return s.orderId===null;
    case 'read-lower':case 'read-upper':return s.orderId!==null;
    case 'submit-lower':return s.lowerRead!==null;
    case 'submit-upper':return s.upperRead!==null;
    case 'verify-at-shelf':return s.lowerSigned!==null&&s.upperSigned!==null;
    case 'record-lower-phase':case 'record-upper-phase':return s.shelfVerified!==null;
    case 'file-at-w8':return s.lowerPhase!==null&&s.upperPhase!==null;
  }
}
export function applyWindShiftOrderReceipt(s:WindShiftOrderState,r:WindShiftOrderReceipt):WindShiftOrderState|null{
  const a=r.command.action,e=r.evidence,prev=Object.values(combined)
    .map(k=>s[k]).find(q=>q?.seq===s.seq);
  if(r.seq!==s.seq+1||!canAttemptWindShiftOrder(s,a)||e.frame<s.lastFrame||e.site!==WIND_SHIFT_ORDER_SITE[a]||
     e.orderId!==(s.orderId??r.command.ref)||prev&&prev.evidence.site!==e.site&&e.frame<=prev.evidence.frame)return null;
  // A role cannot be replaced mid-file. A distinct authorized appointment
  // may belong to that same actual person; never accept a name as evidence.
  for(const prior of [s.accepted,s.lowerRead,s.upperRead,s.lowerSigned,s.upperSigned,s.shelfVerified,s.lowerPhase,s.upperPhase]){
    if(prior&&WIND_SHIFT_SITES[prior.evidence.site].person===WIND_SHIFT_SITES[e.site].person&&
      prior.evidence.personRef!==e.personRef)return null;
  }
  if((a==='record-lower-phase'||a==='record-upper-phase')&&e.frame<=(s.shelfVerified?.evidence.frame??Infinity))return null;
  if(a==='file-at-w8'&&(!s.lowerPhase||!s.upperPhase||
    s.lowerPhase.evidence.dutyRef===s.upperPhase.evidence.dutyRef||
    e.frame<=Math.max(s.lowerPhase.evidence.frame,s.upperPhase.evidence.frame)))return null;
  return Object.freeze({...s,[combined[a]]:r,seq:r.seq,lastFrame:e.frame,orderId:e.orderId});
}
