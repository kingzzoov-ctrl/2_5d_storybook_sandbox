/** Presentation protocol for one explicitly selected original Dawn office
 * run. This leaf proves no authority, authenticates no account, selects no
 * file/route and never substitutes its parsing for a native committed read.
 * No old Dawn @1 action, public client or formal route imports this leaf. */
export const DAWN_OWN_WATER_MAP='dawn-town-two-waterlines@1';
export const DAWN_OWN_WATER_FIXED='dawn-town:empty-bucket';
export const DAWN_OWN_WATER_VISIT=0 as const;
export const DAWN_OWN_WATER_INPUT='r2-original-own-dawn-two-waterlines-input@1';
export const DAWN_OWN_WATER_OUTPUT='r2-original-own-dawn-two-waterlines-output@1';

const ops=['read-a','read-b','report-at-office'] as const;
const dirs=['north','east','south','west'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;
const officeWaitStates=['available','priming','waiting','unavailable'] as const;
export type DawnOwnWaterOfficeWait=typeof officeWaitStates[number];
export type DawnOwnWaterOp=typeof ops[number];
export type DawnOwnWaterDirection=typeof dirs[number];
export type DawnOwnWaterCommand=Readonly<
  {op:'read-a'|'read-b';ref:string}|
  {op:'report-at-office';ref:string;aWet:boolean;bWet:boolean}
>;
export type DawnOwnWaterAttempt=Readonly<{command:DawnOwnWaterCommand;attemptEpoch:string}>;
export type DawnOwnWaterOffer=Readonly<{op:DawnOwnWaterOp;offer:string}>;
type Receipt=Readonly<{ref:string;attemptEpoch:string;frame:number}>;
export type DawnOwnWaterReading=Readonly<Receipt&{amount:number;threshold:200|600;wet:boolean}>;
export type DawnOwnWaterOffice=Readonly<Receipt&{aRef:string;bRef:string;firstShiftEligible:true}>;
export type DawnOwnWaterProgress=Readonly<{a:DawnOwnWaterReading|null;b:DawnOwnWaterReading|null;office:DawnOwnWaterOffice|null}>;
export type DawnOwnWaterView=Readonly<DawnOwnWaterProgress&{
  map:typeof DAWN_OWN_WATER_MAP;fixed:typeof DAWN_OWN_WATER_FIXED;visit:typeof DAWN_OWN_WATER_VISIT;
  frame:number;x:number;y:number;move:boolean;officeWait:DawnOwnWaterOfficeWait;
  offers:readonly DawnOwnWaterOffer[];held:DawnOwnWaterAttempt|null;
}>;
type InputHead=Readonly<{type:typeof DAWN_OWN_WATER_INPUT;epoch:string;seq:number}>;
export type DawnOwnWaterInput=Readonly<
  {type:typeof DAWN_OWN_WATER_INPUT;kind:'hello'}|InputHead&(
    {kind:'view'}|{kind:'wait-office'}|{kind:'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
    {kind:'act';command:DawnOwnWaterCommand;offer:string}|
    {kind:'check';command:DawnOwnWaterCommand;attemptEpoch:string}
  )
>;
type OutputHead=Readonly<{type:typeof DAWN_OWN_WATER_OUTPUT;scope:string;actor:string;epoch:string;seq:number}>;
export type DawnOwnWaterOutput=Readonly<OutputHead&(
  {kind:'welcome';seq:0;view:DawnOwnWaterView}|{kind:'view';view:DawnOwnWaterView}|{kind:'wait'}|
  {kind:'result';command:DawnOwnWaterCommand;attemptEpoch:string;outcome:typeof outcomes[number];view:DawnOwnWaterView|null}
)>;

type Row=Record<string,unknown>;
const plain=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
function keys(x:Row,names:readonly string[]):boolean{
  return Reflect.ownKeys(x).length===names.length&&names.every(k=>{
    const d=Object.getOwnPropertyDescriptor(x,k);
    return d!==undefined&&d.enumerable&&Object.hasOwn(d,'value');
  });
}
function oneOf<const T extends string>(x:unknown,list:readonly T[]):x is T{
  return typeof x==='string'&&(list as readonly string[]).includes(x);
}
const whole=(x:unknown,r:RegExp):x is string=>typeof x==='string'&&r.exec(x)?.[0]===x;
export const dawnOwnWaterRef=(x:unknown):x is string=>
  whole(x,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const dawnOwnWaterScope=(x:unknown):x is string=>whole(x,/^[0-9a-f]{64}$/);
export const dawnOwnWaterActor=(x:unknown):x is string=>whole(x,/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const natural=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const frame=(x:unknown):x is number=>natural(x)&&x<=0xffff_ffff;
const coord=(x:unknown,limit:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<limit;
function json(raw:unknown,max:number):Row|null{
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try{const v:unknown=JSON.parse(raw);return plain(v)&&JSON.stringify(v)===raw?v:null;}catch{return null;}
}
export function readDawnOwnWaterCommand(v:unknown):DawnOwnWaterCommand|null{
  if(!plain(v)||!dawnOwnWaterRef(v.ref))return null;
  if((v.op==='read-a'||v.op==='read-b')&&keys(v,['op','ref']))return Object.freeze({op:v.op,ref:v.ref});
  if(v.op==='report-at-office'&&keys(v,['op','ref','aWet','bWet'])&&
     typeof v.aWet==='boolean'&&typeof v.bWet==='boolean')
    return Object.freeze({op:v.op,ref:v.ref,aWet:v.aWet,bWet:v.bWet});
  return null;
}
export function equalDawnOwnWaterCommand(a:DawnOwnWaterCommand,b:DawnOwnWaterCommand):boolean{
  return a.ref===b.ref&&a.op===b.op&&(a.op!=='report-at-office'||
    (b.op==='report-at-office'&&a.aWet===b.aWet&&a.bWet===b.bWet));
}
export function readDawnOwnWaterInput(raw:unknown):DawnOwnWaterInput|null{
  const v=json(raw,1024);
  if(!v||v.type!==DAWN_OWN_WATER_INPUT)return null;
  if(v.kind==='hello'&&keys(v,['type','kind']))return Object.freeze({type:DAWN_OWN_WATER_INPUT,kind:'hello'});
  if(!dawnOwnWaterRef(v.epoch)||!natural(v.seq,1))return null;
  const base={type:DAWN_OWN_WATER_INPUT,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','epoch','seq'];
  if(v.kind==='view'&&keys(v,head))return Object.freeze({...base,kind:'view'});
  if(v.kind==='wait-office'&&keys(v,head))return Object.freeze({...base,kind:'wait-office'});
  if(v.kind==='cancel-office-wait'&&keys(v,head))return Object.freeze({...base,kind:'cancel-office-wait'});
  if(v.kind==='move'&&keys(v,[...head,'direction'])&&oneOf(v.direction,dirs))
    return Object.freeze({...base,kind:'move',direction:v.direction});
  if(v.kind==='act'&&keys(v,[...head,'command','offer'])&&dawnOwnWaterRef(v.offer)){
    const command=readDawnOwnWaterCommand(v.command);
    return command?Object.freeze({...base,kind:'act',command,offer:v.offer}):null;
  }
  if(v.kind==='check'&&keys(v,[...head,'command','attemptEpoch'])&&dawnOwnWaterRef(v.attemptEpoch)){
    const command=readDawnOwnWaterCommand(v.command);
    return command?Object.freeze({...base,kind:'check',command,attemptEpoch:v.attemptEpoch}):null;
  }
  return null;
}
function receipt(v:Row):Receipt|null{
  return dawnOwnWaterRef(v.ref)&&dawnOwnWaterRef(v.attemptEpoch)&&frame(v.frame)?
    {ref:v.ref,attemptEpoch:v.attemptEpoch,frame:v.frame}:null;
}
function reading(v:unknown,threshold:200|600):DawnOwnWaterReading|null{
  if(!plain(v)||!keys(v,['ref','attemptEpoch','frame','amount','threshold','wet']))return null;
  const r=receipt(v);
  return r&&natural(v.amount,1)&&v.amount<=1000&&v.threshold===threshold&&
    typeof v.wet==='boolean'&&v.wet===(v.amount>=threshold)?
    Object.freeze({...r,amount:v.amount,threshold,wet:v.wet}):null;
}
function office(v:unknown,a:DawnOwnWaterReading,b:DawnOwnWaterReading):DawnOwnWaterOffice|null{
  if(!plain(v)||!keys(v,['ref','attemptEpoch','frame','aRef','bRef','firstShiftEligible']))return null;
  const r=receipt(v);
  return r&&v.aRef===a.ref&&v.bRef===b.ref&&dayRefsDifferent(r,a,b)&&v.firstShiftEligible===true?
    Object.freeze({...r,aRef:a.ref,bRef:b.ref,firstShiftEligible:true}):null;
}
function dayRefsDifferent(r:Receipt,a:Receipt,b:Receipt):boolean{
  return r.ref!==a.ref&&r.ref!==b.ref&&a.ref!==b.ref;
}
function readView(v:unknown):DawnOwnWaterView|null{
  if(!plain(v)||!keys(v,['map','fixed','visit','frame','x','y','move','officeWait','offers','held','a','b','office'])||
     v.map!==DAWN_OWN_WATER_MAP||v.fixed!==DAWN_OWN_WATER_FIXED||v.visit!==DAWN_OWN_WATER_VISIT||
     !frame(v.frame)||!coord(v.x,32)||!coord(v.y,24)||typeof v.move!=='boolean'||
     !oneOf(v.officeWait,officeWaitStates)||
     !Array.isArray(v.offers)||v.offers.length>3)return null;
  // This selected native world advances on each actual move and restores the
  // same captured frame on cold resume. The 3 original feet are distinct.
  const a=reading(v.a,200),b=reading(v.b,600);
  if((v.a!==null&&!a)||(v.b!==null&&!b)||(a&&a.frame>v.frame)||(b&&b.frame>v.frame)||
     (a&&b&&(a.ref===b.ref||a.frame===b.frame)))return null;
  const o=a&&b?office(v.office,a,b):null;
  if(v.office!==null&&(!o||!a||!b||o.frame>v.frame||o.frame<=Math.max(a.frame,b.frame)))return null;
  const offers:DawnOwnWaterOffer[]=[];
  const seen=new Set<DawnOwnWaterOp>(),offerRefs=new Set<string>();
  for(const x of v.offers){
    if(!plain(x)||!keys(x,['op','offer'])||!oneOf(x.op,ops)||!dawnOwnWaterRef(x.offer)||
       seen.has(x.op)||offerRefs.has(x.offer)||
       (x.op==='read-a'?a!==null:x.op==='read-b'?b!==null:(!a||!b||o!==null)))return null;
    seen.add(x.op);offerRefs.add(x.offer);
    offers.push(Object.freeze({op:x.op,offer:x.offer}));
  }
  let held:DawnOwnWaterAttempt|null=null;
  if(v.held!==null){
    if(!plain(v.held)||!keys(v.held,['command','attemptEpoch'])||!dawnOwnWaterRef(v.held.attemptEpoch)||
       offers.length!==0||v.move)return null;
    const command=readDawnOwnWaterCommand(v.held.command);
    if(!command)return null;
    held=Object.freeze({command,attemptEpoch:v.held.attemptEpoch});
  }
  // Office waiting is a transient physical admission state only, never
  // an implied incumbent or committed journal operation. No claims or
  // movement are allowed during the actual confirmed waiting period.
  if(v.officeWait!=='unavailable'&&(!a||!b||o||held||offers.length!==0||
     Math.floor(v.x)!==11||Math.floor(v.y)!==10||
     ((v.officeWait==='waiting'||v.officeWait==='priming')&&v.move)))return null;
  return Object.freeze({map:DAWN_OWN_WATER_MAP,fixed:DAWN_OWN_WATER_FIXED,visit:DAWN_OWN_WATER_VISIT,
    frame:v.frame,x:v.x,y:v.y,move:v.move,officeWait:v.officeWait,offers:Object.freeze(offers),held,a,b,office:o});
}
export function dawnOwnWaterReceiptMatches(v:DawnOwnWaterProgress,c:DawnOwnWaterCommand,attemptEpoch:string):boolean{
  const r=c.op==='read-a'?v.a:c.op==='read-b'?v.b:v.office;
  if(!r||r.ref!==c.ref||r.attemptEpoch!==attemptEpoch)return false;
  return c.op!=='report-at-office'||(v.a?.wet===c.aWet&&v.b?.wet===c.bWet);
}
function sameReceipt(x:Receipt,y:Receipt):boolean{
  return x.ref===y.ref&&x.attemptEpoch===y.attemptEpoch&&x.frame===y.frame;
}
function sameReading(x:DawnOwnWaterReading|null,y:DawnOwnWaterReading|null):boolean{
  return x===y||(x!==null&&y!==null&&sameReceipt(x,y)&&
    x.amount===y.amount&&x.threshold===y.threshold&&x.wet===y.wet);
}
function sameOffice(x:DawnOwnWaterOffice|null,y:DawnOwnWaterOffice|null):boolean{
  return x===y||(x!==null&&y!==null&&sameReceipt(x,y)&&x.aRef===y.aRef&&x.bRef===y.bRef);
}
export function equalDawnOwnWaterProgress(a:DawnOwnWaterProgress,b:DawnOwnWaterProgress):boolean{
  return sameReading(a.a,b.a)&&sameReading(a.b,b.b)&&sameOffice(a.office,b.office);
}
export function dawnOwnWaterSingleCommit(a:DawnOwnWaterProgress,b:DawnOwnWaterProgress,c:DawnOwnWaterCommand,epoch:string):boolean{
  if(!dawnOwnWaterReceiptMatches(b,c,epoch))return false;
  if(c.op==='read-a')return a.a===null&&sameReading(a.b,b.b)&&sameOffice(a.office,b.office);
  if(c.op==='read-b')return a.b===null&&sameReading(a.a,b.a)&&sameOffice(a.office,b.office);
  return a.office===null&&sameReading(a.a,b.a)&&sameReading(a.b,b.b);
}
export function readDawnOwnWaterOutput(raw:unknown):DawnOwnWaterOutput|null{
  const v=json(raw,8192);
  if(!v||v.type!==DAWN_OWN_WATER_OUTPUT||!dawnOwnWaterScope(v.scope)||!dawnOwnWaterActor(v.actor)||
     !dawnOwnWaterRef(v.epoch)||!natural(v.seq))return null;
  const base={type:DAWN_OWN_WATER_OUTPUT,scope:v.scope,actor:v.actor,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','scope','actor','epoch','seq'];
  if(v.kind==='wait'&&keys(v,head))return Object.freeze({...base,kind:'wait'});
  if(v.kind==='welcome'&&v.seq===0&&keys(v,[...head,'view'])){
    const view=readView(v.view);
    return view?Object.freeze({...base,kind:'welcome',seq:0,view}):null;
  }
  if(v.seq===0)return null;
  if(v.kind==='view'&&keys(v,[...head,'view'])){
    const view=readView(v.view);
    return view?Object.freeze({...base,kind:'view',view}):null;
  }
  if(v.kind==='result'&&keys(v,[...head,'command','attemptEpoch','outcome','view'])&&
     dawnOwnWaterRef(v.attemptEpoch)&&oneOf(v.outcome,outcomes)){
    const command=readDawnOwnWaterCommand(v.command);
    if(!command)return null;
    const view=readView(v.view);
    if(v.outcome==='unconfirmed'){
      if(v.view!==null&&(!view?.held||!equalDawnOwnWaterCommand(view.held.command,command)||
                        view.held.attemptEpoch!==v.attemptEpoch))return null;
    }else{
      if(!view||view.held)return null;
      const exists=dawnOwnWaterReceiptMatches(view,command,v.attemptEpoch);
      if(exists!==(v.outcome!=='not-run'))return null;
      // Same ref with mismatched payload/epoch is not a valid negative.
      if(v.outcome==='not-run'&&[view.a?.ref,view.b?.ref,view.office?.ref].includes(command.ref))return null;
    }
    return Object.freeze({...base,kind:'result',command,attemptEpoch:v.attemptEpoch,outcome:v.outcome,view});
  }
  return null;
}
