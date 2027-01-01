/** Explicit own Windpass shift-order wire. This parses correlation and display only.
 * It never authorizes an account, room, duty, action, or file mutation. */
export const WIND_SHIFT_ORDER_FORMAT='crimson-own-local-shift-order-v1' as const;
export const WIND_SHIFT_ORDER_ROUTE='/r2/wind-shift-order/' as const;
export const WIND_SHIFT_ORDER_INPUT='r2-original-own-wind-shift-order-input@1' as const;
export const WIND_SHIFT_ORDER_OUTPUT='r2-original-own-wind-shift-order-output@1' as const;
export const WIND_SHIFT_ORDER_OPERATIONS=Object.freeze([
  'accept-order','read-lower','read-upper','submit-lower','submit-upper','verify-at-shelf',
  'record-lower-phase','record-upper-phase','file-at-w8',
] as const);
export const WIND_DIRECTIONS=Object.freeze(['north','east','south','west'] as const);
export const WIND_STATIONS=Object.freeze(['W1','W2','W4','W5','W8'] as const);
const outcomes=Object.freeze(['committed','historical','not-run','unconfirmed'] as const);
export type WindShiftOrderOperation=typeof WIND_SHIFT_ORDER_OPERATIONS[number];
// Original native appointment vocabulary and frame arithmetic, not a clock or duty grant.
export type WindShiftOrderScope=Readonly<{ownerId:string;roomId:string;worldSaveId:string;saveEpoch:string;installation:string;
  appointmentVersion:'wind-own-station-appointments@1'}>;
export const WIND_SHIFT_SITES=Object.freeze({
  shelf:Object.freeze({person:'r2-windpass-zhushao',from:360,to:480}),
  lower:Object.freeze({person:'r2-windpass-zhushao',from:540,to:660}),
  upper:Object.freeze({person:'r2-windpass-feiyi',from:1080,to:1200}),
  w8:Object.freeze({person:'r2-windpass-feiyi',from:1260,to:1320}),
} as const);
export const windShiftOrderFrame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
export function windShiftActualClock(frame:number){
  if(!windShiftOrderFrame(frame))return null;
  // WorldSim counts exactly 38400 genuine 32 Hz frames per 1200 s day,
  // with original 06:00 starting phase. Integer calculation avoids rounding
  // a near-boundary frame to the wrong side of a committed duty window.
  const t=frame+9600,day=Math.floor(t/38400),minute=Math.floor(t%38400*1440/38400);
  return Object.freeze({day,minute});
}
export type WindShiftOrderDirection=typeof WIND_DIRECTIONS[number];
export type WindShiftOrderStation=typeof WIND_STATIONS[number];
export type WindShiftOrderOutcome=typeof outcomes[number];
export type WindShiftOrderCommand=Readonly<{op:WindShiftOrderOperation;ref:string}>;
export type WindShiftOrderHold=Readonly<{command:WindShiftOrderCommand;attemptEpoch:string}>;
export type WindShiftOrderOffer=Readonly<{op:WindShiftOrderOperation;offer:string}>;
export type WindShiftOrderProgress=Readonly<{
  order:'none'|'held'|'filed';lowerRead:boolean;upperRead:boolean;lowerSigned:boolean;upperSigned:boolean;
  shelfVerified:boolean;lowerPhase:boolean;upperPhase:boolean;receiptCount:number;
}>;
export type WindShiftOrderDuty=Readonly<{station:WindShiftOrderStation;person:'竹哨'|'绯衣';onDuty:boolean}>;
export type WindShiftOrderView=Readonly<{
  x:number;y:number;frame:number;day:number;minute:number;waiting:boolean;move:boolean;
  sealed:WindShiftOrderSealed|null;duty:WindShiftOrderDuty|null;progress:WindShiftOrderProgress;offers:readonly WindShiftOrderOffer[];held:WindShiftOrderHold|null;
}>;
export type WindShiftOrderSealed=Readonly<{seq:number;day:number;minute:number;ref:string;digest:string}>;
export type WindShiftOrderReceipt=Readonly<{op:WindShiftOrderOperation;ref:string;attemptEpoch:string;seq:number;digest:string}>;
type InputHead=Readonly<{type:typeof WIND_SHIFT_ORDER_INPUT;epoch:string;seq:number}>;
export type WindShiftOrderInput=Readonly<{type:typeof WIND_SHIFT_ORDER_INPUT;kind:'hello'}|InputHead&(
  {kind:'view'|'wait'|'cancel-wait'}|{kind:'move';direction:WindShiftOrderDirection}|
  {kind:'act';command:WindShiftOrderCommand;offer:string}|{kind:'check';hold:WindShiftOrderHold}
)>;
type OutputHead=Readonly<{type:typeof WIND_SHIFT_ORDER_OUTPUT;scope:string;actor:string;epoch:string;seq:number}>;
export type WindShiftOrderOutput=Readonly<OutputHead&(
  {kind:'welcome';seq:0;view:WindShiftOrderView}|{kind:'view';view:WindShiftOrderView}|
  {kind:'result';hold:WindShiftOrderHold;outcome:WindShiftOrderOutcome;receipt:WindShiftOrderReceipt|null;view:WindShiftOrderView|null}
)>;
type Row=Record<string,unknown>;
const plain=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const keys=(v:Row,names:readonly string[])=>Reflect.ownKeys(v).length===names.length&&
  names.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
const natural=(v:unknown,min=0,max=0xffff_ffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max&&!Object.is(v,-0);
const coord=(v:unknown,limit:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<limit&&!Object.is(v,-0);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const actor=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]===v;
export const windShiftOrderRef=(v:unknown):v is string=>typeof v==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
function oneOf<T extends string>(v:unknown,items:readonly T[]):v is T{return typeof v==='string'&&(items as readonly string[]).includes(v);}
export const isWindShiftOrderOperation=(v:unknown):v is WindShiftOrderOperation=>oneOf(v,WIND_SHIFT_ORDER_OPERATIONS);
const decode=(raw:unknown,max:number):Row|null=>{
  if(typeof raw!=='string'||raw.length<2||raw.length>max)return null;
  try{const x:unknown=JSON.parse(raw);return plain(x)&&JSON.stringify(x)===raw?x:null;}catch{return null;}
};
export function readWindShiftOrderCommand(x:unknown):WindShiftOrderCommand|null{
  if(!plain(x)||!keys(x,['op','ref'])||!isWindShiftOrderOperation(x.op)||!windShiftOrderRef(x.ref))return null;
  return Object.freeze({op:x.op,ref:x.ref});
}
export function readWindShiftOrderHold(x:unknown):WindShiftOrderHold|null{
  if(!plain(x)||!keys(x,['command','attemptEpoch'])||!windShiftOrderRef(x.attemptEpoch))return null;
  const command=readWindShiftOrderCommand(x.command);
  return command&&command.ref!==x.attemptEpoch?Object.freeze({command,attemptEpoch:x.attemptEpoch}):null;
}
export const sameWindShiftOrderHold=(a:WindShiftOrderHold,b:WindShiftOrderHold)=>
  a.attemptEpoch===b.attemptEpoch&&a.command.op===b.command.op&&a.command.ref===b.command.ref;
export function readWindShiftOrderInput(raw:unknown):WindShiftOrderInput|null{
  const x=decode(raw,1024);
  if(!x||x.type!==WIND_SHIFT_ORDER_INPUT)return null;
  if(x.kind==='hello')return keys(x,['type','kind'])?Object.freeze({type:x.type,kind:x.kind}):null;
  if(!windShiftOrderRef(x.epoch)||!natural(x.seq,1))return null;
  const h={type:WIND_SHIFT_ORDER_INPUT,epoch:x.epoch,seq:x.seq}, k=['type','kind','epoch','seq'];
  if(x.kind==='view'||x.kind==='wait'||x.kind==='cancel-wait')return keys(x,k)?Object.freeze({...h,kind:x.kind}):null;
  if(x.kind==='move'&&keys(x,[...k,'direction'])&&oneOf(x.direction,WIND_DIRECTIONS))
    return Object.freeze({...h,kind:x.kind,direction:x.direction});
  if(x.kind==='act'&&keys(x,[...k,'command','offer'])&&windShiftOrderRef(x.offer)){
    const command=readWindShiftOrderCommand(x.command);
    return command&&command.ref!==x.epoch&&command.ref!==x.offer?Object.freeze({...h,kind:x.kind,command,offer:x.offer}):null;
  }
  if(x.kind==='check'&&keys(x,[...k,'hold'])){
    const hold=readWindShiftOrderHold(x.hold);
    return hold?Object.freeze({...h,kind:x.kind,hold}):null;
  }
  return null;
}
function readProgress(x:unknown):WindShiftOrderProgress|null{
  if(!plain(x)||!keys(x,['order','lowerRead','upperRead','lowerSigned','upperSigned','shelfVerified','lowerPhase','upperPhase','receiptCount'])||
    !oneOf(x.order,['none','held','filed'] as const)||
    typeof x.lowerRead!=='boolean'||typeof x.upperRead!=='boolean'||typeof x.lowerSigned!=='boolean'||typeof x.upperSigned!=='boolean'||
    typeof x.shelfVerified!=='boolean'||typeof x.lowerPhase!=='boolean'||typeof x.upperPhase!=='boolean'||!natural(x.receiptCount,0,64))return null;
  const {order,lowerRead,upperRead,lowerSigned,upperSigned,shelfVerified,lowerPhase,upperPhase,receiptCount}=x;
  if((lowerSigned&&!lowerRead)||(upperSigned&&!upperRead)||(shelfVerified&&(!lowerSigned||!upperSigned))||
    ((lowerPhase||upperPhase)&&!shelfVerified)||(order==='filed'&&(!lowerPhase||!upperPhase))||
    (order==='none'&&(lowerSigned||upperSigned||shelfVerified||lowerPhase||upperPhase))||
    (order==='none'&&receiptCount!==0)||(order!=='none'&&receiptCount<1))return null;
  return Object.freeze({order,lowerRead,upperRead,lowerSigned,upperSigned,shelfVerified,lowerPhase,upperPhase,receiptCount});
}
function readDuty(x:unknown):WindShiftOrderDuty|null{
  if(!plain(x)||!keys(x,['station','person','onDuty'])||
    !oneOf(x.station,WIND_STATIONS)||typeof x.onDuty!=='boolean')return null;
  const p=x.station==='W1'||x.station==='W4'?'竹哨':'绯衣';
  return x.person===p?Object.freeze({station:x.station,person:p,onDuty:x.onDuty}):null;
}
export function readWindShiftOrderView(x:unknown):WindShiftOrderView|null{
  if(!plain(x)||!keys(x,['x','y','frame','day','minute','waiting','move','sealed','duty','progress','offers','held'])||
    !coord(x.x,80)||!coord(x.y,64)||!natural(x.frame)||!natural(x.day,0,120000)||!natural(x.minute,0,1439)||
    typeof x.waiting!=='boolean'||typeof x.move!=='boolean'||!Array.isArray(x.offers)||x.offers.length>WIND_SHIFT_ORDER_OPERATIONS.length)return null;
  const progress=readProgress(x.progress),held=readWindShiftOrderHold(x.held),duty=readDuty(x.duty),r=x.sealed;
  const sealed=plain(r)&&keys(r,['seq','day','minute','ref','digest'])&&natural(r.seq,1,64)&&natural(r.day,0,120000)&&
    natural(r.minute,0,1439)&&windShiftOrderRef(r.ref)&&hex(r.digest)?
    Object.freeze({seq:r.seq,day:r.day,minute:r.minute,ref:r.ref,digest:r.digest}):null;
  if(!progress||x.held!==null&&!held||x.duty!==null&&!duty||x.sealed!==null&&!sealed||
     (progress.order==='filed')!==(sealed!==null)||sealed!==null&&sealed.seq!==progress.receiptCount||
     (held||x.waiting)&&(x.move||x.offers.length!==0))return null;
  const ops=new Set<string>(),nonces=new Set<string>(),offers:WindShiftOrderOffer[]=[];
  for(const o of x.offers){
    if(!plain(o)||!keys(o,['op','offer'])||!isWindShiftOrderOperation(o.op)||!windShiftOrderRef(o.offer)||
       ops.has(o.op)||nonces.has(o.offer))return null;
    ops.add(o.op);nonces.add(o.offer);offers.push(Object.freeze({op:o.op,offer:o.offer}));
  }
  return Object.freeze({x:x.x,y:x.y,frame:x.frame,day:x.day,minute:x.minute,waiting:x.waiting,move:x.move,
    sealed,duty,progress,offers:Object.freeze(offers),held});
}
export function readWindShiftOrderReceipt(x:unknown):WindShiftOrderReceipt|null{
  if(!plain(x)||!keys(x,['op','ref','attemptEpoch','seq','digest'])||!isWindShiftOrderOperation(x.op)||
    !windShiftOrderRef(x.ref)||!windShiftOrderRef(x.attemptEpoch)||x.ref===x.attemptEpoch||!natural(x.seq,1,64)||!hex(x.digest))return null;
  return Object.freeze({op:x.op,ref:x.ref,attemptEpoch:x.attemptEpoch,seq:x.seq,digest:x.digest});
}
export function readWindShiftOrderOutput(raw:unknown):WindShiftOrderOutput|null{
  const x=decode(raw,8192);
  if(!x||x.type!==WIND_SHIFT_ORDER_OUTPUT||!hex(x.scope)||!actor(x.actor)||!windShiftOrderRef(x.epoch)||!natural(x.seq))return null;
  const h={type:WIND_SHIFT_ORDER_OUTPUT,scope:x.scope,actor:x.actor,epoch:x.epoch,seq:x.seq},k=['type','scope','actor','epoch','seq','kind'];
  if((x.kind==='welcome'||x.kind==='view')&&keys(x,[...k,'view'])){
    const view=readWindShiftOrderView(x.view);
    if(!view)return null;
    return x.kind==='welcome'?(x.seq===0?Object.freeze({...h,seq:0,kind:x.kind,view}):null):
      x.seq>0?Object.freeze({...h,kind:x.kind,view}):null;
  }
  if(x.kind!=='result'||x.seq===0||!keys(x,[...k,'hold','outcome','receipt','view'])||!oneOf(x.outcome,outcomes))return null;
  const hold=readWindShiftOrderHold(x.hold),receipt=readWindShiftOrderReceipt(x.receipt),view=readWindShiftOrderView(x.view);
  if(!hold||x.receipt!==null&&!receipt||x.view!==null&&!view||
    (x.outcome==='committed'||x.outcome==='historical')!==(receipt!==null)||
    receipt&&(receipt.op!==hold.command.op||receipt.ref!==hold.command.ref||receipt.attemptEpoch!==hold.attemptEpoch)||
    x.outcome==='committed'&&!view||receipt&&view&&view.progress.receiptCount<receipt.seq)return null;
  return Object.freeze({...h,kind:x.kind,hold,outcome:x.outcome,receipt,view});
}
