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

/** The extended source is an explicit second private selection. Nothing in
 * this grammar can admit an owner, attest a station or authorize a write. */
export const DAWN_OWN_POSTAL_FORMAT='two-waterlines-postal-v1';
export const DAWN_OWN_POSTAL_FIXED='dawn-town:first-shift';
export const DAWN_OWN_POSTAL_INPUT='r2-original-own-dawn-two-waterlines-input@2';
export const DAWN_OWN_POSTAL_OUTPUT='r2-original-own-dawn-two-waterlines-output@2';
const postalOps=['choose-postal','take-postal','deliver-postal','return-postal'] as const;
const custodyStates=['none','dispatch','owner','relay'] as const;
export type DawnOwnPostalOp=typeof postalOps[number];
export type DawnOwnWaterlineCommand=DawnOwnWaterCommand;
export type DawnOwnPostalCommand=Readonly<{op:DawnOwnPostalOp;ref:string}>;
export type DawnOwnPostalSupportedOp=DawnOwnWaterOp|DawnOwnPostalOp;
export type DawnOwnPostalSupportedCommand=DawnOwnWaterCommand|DawnOwnPostalCommand;
export type DawnOwnPostalAttempt=Readonly<{command:DawnOwnPostalSupportedCommand;attemptEpoch:string}>;
export type DawnOwnPostalOffer=Readonly<{op:DawnOwnPostalSupportedOp;offer:string}>;
export type DawnOwnSelectedOp=DawnOwnPostalSupportedOp|DawnOwnBookmarkOp;
export type DawnOwnSelectedCommand=DawnOwnPostalSupportedCommand|DawnOwnBookmarkCommand;
export type DawnOwnSelectedAttempt=Readonly<{command:DawnOwnSelectedCommand;attemptEpoch:string}>;
export type DawnOwnSelectedOffer=Readonly<{op:DawnOwnSelectedOp;offer:string}>;
type PostalReceiptHead=Receipt&Readonly<{officeReceiptRef:string;stationRef:string}>;
export type DawnOwnPostalReceipt=Readonly<PostalReceiptHead&(
  {action:'choose-postal';station:'office';letterRef:null}|
  {action:'take-postal'|'return-postal';station:'dispatch';letterRef:string}|
  {action:'deliver-postal';station:'relay';letterRef:string}
)>;
export type DawnOwnPostalProgress=Readonly<{
  chosen:boolean;letterRef:string|null;custody:typeof custodyStates[number];
  firstShiftComplete:boolean;last:DawnOwnPostalReceipt|null;
}>;
export type DawnOwnPostalView=Readonly<Omit<DawnOwnWaterView,'offers'|'held'>&{
  offers:readonly DawnOwnPostalOffer[];held:DawnOwnPostalAttempt|null;postal:DawnOwnPostalProgress;
}>;
export type DawnOwnSelectedView=DawnOwnWaterView|DawnOwnPostalView|DawnOwnBookmarkView;
type PostalInputHead=Readonly<{type:typeof DAWN_OWN_POSTAL_INPUT;epoch:string;seq:number}>;
export type DawnOwnPostalInput=Readonly<
  {type:typeof DAWN_OWN_POSTAL_INPUT;kind:'hello'}|PostalInputHead&(
    {kind:'view'}|{kind:'wait-office'}|{kind:'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
    {kind:'act';command:DawnOwnPostalSupportedCommand;offer:string}|
    {kind:'check';command:DawnOwnPostalSupportedCommand;attemptEpoch:string}
  )
>;
type PostalOutputHead=Readonly<{type:typeof DAWN_OWN_POSTAL_OUTPUT;scope:string;actor:string;epoch:string;seq:number}>;
export type DawnOwnPostalOutput=Readonly<PostalOutputHead&(
  {kind:'welcome';seq:0;view:DawnOwnPostalView}|{kind:'view';view:DawnOwnPostalView}|{kind:'wait'}|
  {kind:'result';command:DawnOwnPostalSupportedCommand;attemptEpoch:string;outcome:typeof outcomes[number];
   view:DawnOwnPostalView|null;postalReceipt:DawnOwnPostalReceipt|null}
)>;
export type DawnOwnSelectedInput=DawnOwnWaterInput|DawnOwnPostalInput|DawnOwnBookmarkInput;
export type DawnOwnSelectedOutput=DawnOwnWaterOutput|DawnOwnPostalOutput|DawnOwnBookmarkOutput;

export const dawnOwnPostalOp=(x:unknown):x is DawnOwnPostalOp=>oneOf(x,postalOps);
export const isDawnOwnPostalCommand=(c:DawnOwnSelectedCommand):c is DawnOwnPostalCommand=>dawnOwnPostalOp(c.op);
export function readDawnOwnSelectedCommand(v:unknown):DawnOwnPostalSupportedCommand|null{
  if(plain(v)&&keys(v,['op','ref'])&&dawnOwnPostalOp(v.op)&&dawnOwnWaterRef(v.ref))
    return Object.freeze({op:v.op,ref:v.ref});
  return readDawnOwnWaterCommand(v);
}
export function equalDawnOwnSelectedCommand(a:DawnOwnSelectedCommand,b:DawnOwnSelectedCommand):boolean{
  if(isDawnOwnPostalCommand(a)||isDawnOwnPostalCommand(b)||isDawnOwnBookmarkCommand(a)||isDawnOwnBookmarkCommand(b))
    return a.op===b.op&&a.ref===b.ref;
  return equalDawnOwnWaterCommand(a,b);
}
export function readDawnOwnPostalInput(raw:unknown):DawnOwnPostalInput|null{
  const v=json(raw,1024);
  if(!v||v.type!==DAWN_OWN_POSTAL_INPUT)return null;
  if(v.kind==='hello'&&keys(v,['type','kind']))return Object.freeze({type:DAWN_OWN_POSTAL_INPUT,kind:'hello'});
  if(!dawnOwnWaterRef(v.epoch)||!natural(v.seq,1))return null;
  const base={type:DAWN_OWN_POSTAL_INPUT,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','epoch','seq'];
  if(v.kind==='view'&&keys(v,head))return Object.freeze({...base,kind:'view'});
  if(v.kind==='wait-office'&&keys(v,head))return Object.freeze({...base,kind:'wait-office'});
  if(v.kind==='cancel-office-wait'&&keys(v,head))return Object.freeze({...base,kind:'cancel-office-wait'});
  if(v.kind==='move'&&keys(v,[...head,'direction'])&&oneOf(v.direction,dirs))
    return Object.freeze({...base,kind:'move',direction:v.direction});
  if(v.kind==='act'&&keys(v,[...head,'command','offer'])&&dawnOwnWaterRef(v.offer)){
    const command=readDawnOwnSelectedCommand(v.command);
    return command?Object.freeze({...base,kind:'act',command,offer:v.offer}):null;
  }
  if(v.kind==='check'&&keys(v,[...head,'command','attemptEpoch'])&&dawnOwnWaterRef(v.attemptEpoch)){
    const command=readDawnOwnSelectedCommand(v.command);
    return command?Object.freeze({...base,kind:'check',command,attemptEpoch:v.attemptEpoch}):null;
  }
  return null;
}
function postalReceipt(v:unknown):DawnOwnPostalReceipt|null{
  if(!plain(v)||!keys(v,['action','ref','attemptEpoch','frame','officeReceiptRef','stationRef','station','letterRef']))return null;
  const r=receipt(v);
  if(!r||!dawnOwnWaterRef(v.officeReceiptRef)||v.officeReceiptRef===r.ref||
     !whole(v.stationRef,/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/))return null;
  const head={...r,officeReceiptRef:v.officeReceiptRef,stationRef:v.stationRef};
  const {action,station,letterRef}=v;
  if(action==='choose-postal'&&station==='office'&&letterRef===null)
    return Object.freeze({...head,action,station,letterRef});
  if(!dawnOwnWaterRef(letterRef)||letterRef===r.ref||letterRef===head.officeReceiptRef)return null;
  if((action==='take-postal'||action==='return-postal')&&station==='dispatch')
    return Object.freeze({...head,action,station,letterRef});
  if(action==='deliver-postal'&&station==='relay')
    return Object.freeze({...head,action,station,letterRef});
  return null;
}
function postalReceiptAt(v:DawnOwnWaterProgress,at:number,r:DawnOwnPostalReceipt):boolean{
  return !!v.office&&r.officeReceiptRef===v.office.ref&&
    (r.frame>v.office.frame||r.action==='choose-postal'&&r.frame===v.office.frame)&&r.frame<=at&&
    r.ref!==v.a?.ref&&r.ref!==v.b?.ref&&r.letterRef!==v.a?.ref&&r.letterRef!==v.b?.ref;
}
function postalProgress(v:unknown,wat:DawnOwnWaterView):DawnOwnPostalProgress|null{
  if(!plain(v)||!keys(v,['chosen','letterRef','custody','firstShiftComplete','last'])||
     typeof v.chosen!=='boolean'||!oneOf(v.custody,custodyStates)||(v.letterRef!==null&&!dawnOwnWaterRef(v.letterRef))||
     ((v.custody==='none')!==(v.letterRef===null))||v.firstShiftComplete!==(v.custody==='relay'))return null;
  const last=v.last===null?null:postalReceipt(v.last);
  if(v.last!==null&&!last)return null;
  if(!last){
    if(v.chosen||v.custody!=='none')return null;
  }else{
    if(!postalReceiptAt(wat,wat.frame,last))return null;
    switch(last.action){
      case 'choose-postal':
        if(!v.chosen||(v.custody!=='none'&&v.custody!=='dispatch'))return null;
        break;
      case 'take-postal':
        if(!v.chosen||v.custody!=='owner'||v.letterRef!==last.letterRef)return null;
        break;
      case 'return-postal':
        if(v.chosen||v.custody!=='dispatch'||v.letterRef!==last.letterRef)return null;
        break;
      case 'deliver-postal':
        if(!v.chosen||v.custody!=='relay'||v.letterRef!==last.letterRef)return null;
        break;
    }
  }
  return Object.freeze({chosen:v.chosen,letterRef:v.letterRef,custody:v.custody,
    firstShiftComplete:v.custody==='relay',last});
}
function postalOfferAt(op:DawnOwnPostalOp,v:DawnOwnWaterView,s:DawnOwnPostalProgress):boolean{
  if(!v.office||v.officeWait!=='unavailable'||s.firstShiftComplete)return false;
  const x=Math.floor(v.x),y=Math.floor(v.y);
  switch(op){
    case 'choose-postal':return !s.chosen&&(s.custody==='none'||s.custody==='dispatch')&&x===11&&y===10;
    case 'take-postal':return s.chosen&&(s.custody==='none'||s.custody==='dispatch')&&x===25&&y===5;
    case 'deliver-postal':return s.chosen&&s.custody==='owner'&&x===16&&y===16;
    case 'return-postal':return s.chosen&&s.custody==='owner'&&x===25&&y===5;
  }
}
function readPostalView(v:unknown):DawnOwnPostalView|null{
  if(!plain(v)||!keys(v,['map','fixed','visit','frame','x','y','move','officeWait','offers','held','a','b','office','postal'])||
     !Array.isArray(v.offers)||v.offers.length>7)return null;
  const {postal,offers,held,...water}=v;
  let actualHeld:DawnOwnPostalAttempt|null=null,waterHeld:unknown=held;
  if(plain(held)&&keys(held,['command','attemptEpoch'])&&dawnOwnWaterRef(held.attemptEpoch)){
    const cmd=readDawnOwnSelectedCommand(held.command);
    if(cmd&&isDawnOwnPostalCommand(cmd)){
      if(offers.length!==0||v.move!==false||v.officeWait!=='unavailable')return null;
      actualHeld=Object.freeze({command:cmd,attemptEpoch:held.attemptEpoch});waterHeld=null;
    }
  }
  const base=readView({...water,offers:offers.filter(x=>!(plain(x)&&dawnOwnPostalOp(x.op))),held:waterHeld});
  if(!base||actualHeld&&!base.office)return null;
  const status=postalProgress(postal,base);
  if(!status)return null;
  const shown:DawnOwnPostalOffer[]=[],seen=new Set<DawnOwnPostalSupportedOp>(),offerRefs=new Set<string>();
  for(const x of offers){
    if(!plain(x)||!keys(x,['op','offer'])||!dawnOwnWaterRef(x.offer)||
       (!oneOf(x.op,ops)&&!dawnOwnPostalOp(x.op))||seen.has(x.op)||offerRefs.has(x.offer)||
       (dawnOwnPostalOp(x.op)&&!postalOfferAt(x.op,base,status)))return null;
    seen.add(x.op);offerRefs.add(x.offer);shown.push(Object.freeze({op:x.op,offer:x.offer}));
  }
  return Object.freeze({...base,offers:Object.freeze(shown),held:actualHeld??base.held,postal:status});
}
export function dawnOwnPostalReceiptMatches(r:DawnOwnPostalReceipt|null,c:DawnOwnPostalCommand,epoch:string):boolean{
  return r!==null&&r.action===c.op&&r.ref===c.ref&&r.attemptEpoch===epoch;
}
function samePostalReceipt(a:DawnOwnPostalReceipt|null,b:DawnOwnPostalReceipt|null):boolean{
  return a===b||(a!==null&&b!==null&&sameReceipt(a,b)&&a.action===b.action&&a.station===b.station&&
    a.stationRef===b.stationRef&&a.officeReceiptRef===b.officeReceiptRef&&a.letterRef===b.letterRef);
}
export function equalDawnOwnPostalProgress(a:DawnOwnPostalProgress,b:DawnOwnPostalProgress):boolean{
  return a.chosen===b.chosen&&a.custody===b.custody&&a.letterRef===b.letterRef&&
    a.firstShiftComplete===b.firstShiftComplete&&samePostalReceipt(a.last,b.last);
}
export function equalDawnOwnSelectedProgress(a:DawnOwnSelectedView,b:DawnOwnSelectedView):boolean{
  if(!equalDawnOwnWaterProgress(a,b))return false;
  if('returnBookmark' in a?
     !('returnBookmark' in b)||!equalDawnOwnBookmarkProgress(a.returnBookmark,b.returnBookmark):'returnBookmark' in b)
    return false;
  return 'postal' in a?'postal' in b&&equalDawnOwnPostalProgress(a.postal,b.postal):!('postal' in b);
}
/** Both exact replies can occur on one native frame only at the same
 * physical dispatch, first taking and then returning the durable original. */
function sameFrameReturn(take:DawnOwnPostalReceipt,returned:DawnOwnPostalReceipt):boolean{
  return take.action==='take-postal'&&returned.action==='return-postal'&&take.frame===returned.frame&&
    take.ref!==returned.ref&&take.station==='dispatch'&&returned.station==='dispatch'&&
    take.stationRef===returned.stationRef&&take.letterRef===returned.letterRef&&
    take.officeReceiptRef===returned.officeReceiptRef;
}
type PostalReceiptContext=Pick<DawnOwnPostalView,'a'|'b'|'office'|'frame'|'postal'>;
export function dawnOwnPostalSingleCommit(a:PostalReceiptContext,b:PostalReceiptContext,c:DawnOwnPostalCommand,
    epoch:string,r:DawnOwnPostalReceipt|null):boolean{
  if(!equalDawnOwnWaterProgress(a,b)||!r||!dawnOwnPostalReceiptMatches(r,c,epoch)||!samePostalReceipt(r,b.postal.last)||
     (a.postal.last!==null&&r.frame<=a.postal.last.frame&&!sameFrameReturn(a.postal.last,r)))return false;
  const old=a.postal,next=b.postal;
  switch(c.op){
    case 'choose-postal':return !old.chosen&&(old.custody==='none'||old.custody==='dispatch')&&
      next.chosen&&next.custody===old.custody&&next.letterRef===old.letterRef;
    case 'take-postal':return old.chosen&&(old.custody==='none'||old.custody==='dispatch')&&
      next.chosen&&next.custody==='owner'&&(old.letterRef===null||next.letterRef===old.letterRef);
    case 'deliver-postal':return old.chosen&&old.custody==='owner'&&next.chosen&&next.custody==='relay'&&
      next.letterRef===old.letterRef;
    case 'return-postal':return old.chosen&&old.custody==='owner'&&!next.chosen&&next.custody==='dispatch'&&
      next.letterRef===old.letterRef;
  }
}
function listedPostalResult(view:PostalReceiptContext,r:DawnOwnPostalReceipt,outcome:'committed'|'historical'):boolean{
  const last=view.postal.last;
  if(!last||!postalReceiptAt(view,view.frame,r)||(r.letterRef!==null&&r.letterRef!==view.postal.letterRef))return false;
  if(samePostalReceipt(r,last))return true;
  // A former receipt is checked independently by the original native
  // journal. The latest display is not rewritten to imitate this lookup.
  return outcome==='historical'&&r.ref!==last.ref&&(r.frame<last.frame||sameFrameReturn(r,last))&&
    r.action!=='deliver-postal'&&view.postal.letterRef!==null;
}
/** Full positive proof must correlate to the exact selected view, not merely
 * to its last action or to a caller's claimed reference. The native caller
 * must still have observed the exact already-committed same-file event. */
export function dawnOwnPostalResultMatches(view:PostalReceiptContext,proof:unknown,c:DawnOwnPostalCommand,
    epoch:string,outcome:'committed'|'historical'):boolean{
  const r=postalReceipt(proof);
  return r!==null&&dawnOwnPostalReceiptMatches(r,c,epoch)&&listedPostalResult(view,r,outcome);
}
export function readDawnOwnPostalOutput(raw:unknown):DawnOwnPostalOutput|null{
  const v=json(raw,8192);
  if(!v||v.type!==DAWN_OWN_POSTAL_OUTPUT||!dawnOwnWaterScope(v.scope)||!dawnOwnWaterActor(v.actor)||
     !dawnOwnWaterRef(v.epoch)||!natural(v.seq))return null;
  const base={type:DAWN_OWN_POSTAL_OUTPUT,scope:v.scope,actor:v.actor,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','scope','actor','epoch','seq'];
  if(v.kind==='wait'&&keys(v,head))return Object.freeze({...base,kind:'wait'});
  if(v.kind==='welcome'&&v.seq===0&&keys(v,[...head,'view'])){
    const view=readPostalView(v.view);
    return view?Object.freeze({...base,kind:'welcome',seq:0,view}):null;
  }
  if(v.seq===0)return null;
  if(v.kind==='view'&&keys(v,[...head,'view'])){
    const view=readPostalView(v.view);
    return view?Object.freeze({...base,kind:'view',view}):null;
  }
  if(v.kind!=='result'||!keys(v,[...head,'command','attemptEpoch','outcome','view','postalReceipt'])||
     !dawnOwnWaterRef(v.attemptEpoch)||!oneOf(v.outcome,outcomes))return null;
  const command=readDawnOwnSelectedCommand(v.command);
  if(!command)return null;
  const view=readPostalView(v.view),proof=v.postalReceipt===null?null:postalReceipt(v.postalReceipt);
  if(v.postalReceipt!==null&&!proof)return null;
  if(v.outcome==='unconfirmed'){
    if(proof!==null||(v.view!==null&&(!view?.held||!equalDawnOwnSelectedCommand(view.held.command,command)||
       view.held.attemptEpoch!==v.attemptEpoch)))return null;
  }else{
    if(!view||view.held)return null;
    if(v.outcome==='not-run'){
      if(proof!==null||[view.a?.ref,view.b?.ref,view.office?.ref,view.postal.last?.ref].includes(command.ref))return null;
    }else if(isDawnOwnPostalCommand(command)){
      if(!proof||!dawnOwnPostalReceiptMatches(proof,command,v.attemptEpoch)||!listedPostalResult(view,proof,v.outcome))return null;
    }else if(proof!==null||!dawnOwnWaterReceiptMatches(view,command,v.attemptEpoch))return null;
  }
  return Object.freeze({...base,kind:'result',command,attemptEpoch:v.attemptEpoch,outcome:v.outcome,view,postalReceipt:proof});
}

/** Third explicit selection: original relay receipt, then two local manual
 * actions. Position is presentation only; the native writer independently
 * proves the original physical foot and committed receipt on every turn. */
export const DAWN_OWN_BOOKMARK_FORMAT='two-waterlines-postal-bookmark-v1';
export const DAWN_OWN_BOOKMARK_INPUT='r2-original-own-dawn-two-waterlines-input@3';
export const DAWN_OWN_BOOKMARK_OUTPUT='r2-original-own-dawn-two-waterlines-output@3';
const bookmarkOps=['read-lamp','keep-bookmark'] as const;
export type DawnOwnBookmarkOp=typeof bookmarkOps[number];
export type DawnOwnBookmarkCommand=Readonly<{op:DawnOwnBookmarkOp;ref:string}>;
type BookmarkReceiptHead=Receipt&Readonly<{
  officeReceiptRef:string;deliveryReceiptRef:string;letterRef:string;relayStationRef:string;siteRef:string;
}>;
export type DawnOwnLampReceipt=Readonly<BookmarkReceiptHead&{action:'read-lamp';site:'lamp'}>;
export type DawnOwnKeptBookmarkReceipt=Readonly<BookmarkReceiptHead&{action:'keep-bookmark';site:'west';lampRef:string}>;
export type DawnOwnBookmarkReceipt=DawnOwnLampReceipt|DawnOwnKeptBookmarkReceipt;
export type DawnOwnBookmarkProgress=Readonly<{lamp:DawnOwnLampReceipt|null;bookmark:DawnOwnKeptBookmarkReceipt|null}>;
export type DawnOwnBookmarkView=Readonly<Omit<DawnOwnPostalView,'offers'|'held'>&{
  offers:readonly DawnOwnSelectedOffer[];held:DawnOwnSelectedAttempt|null;returnBookmark:DawnOwnBookmarkProgress;
}>;
type BookmarkInputHead=Readonly<{type:typeof DAWN_OWN_BOOKMARK_INPUT;epoch:string;seq:number}>;
export type DawnOwnBookmarkInput=Readonly<
  {type:typeof DAWN_OWN_BOOKMARK_INPUT;kind:'hello'}|BookmarkInputHead&(
    {kind:'view'}|{kind:'wait-office'}|{kind:'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
    {kind:'act';command:DawnOwnSelectedCommand;offer:string}|
    {kind:'check';command:DawnOwnSelectedCommand;attemptEpoch:string}
  )
>;
type BookmarkOutputHead=Readonly<{type:typeof DAWN_OWN_BOOKMARK_OUTPUT;scope:string;actor:string;epoch:string;seq:number}>;
export type DawnOwnBookmarkOutput=Readonly<BookmarkOutputHead&(
  {kind:'welcome';seq:0;view:DawnOwnBookmarkView}|{kind:'view';view:DawnOwnBookmarkView}|{kind:'wait'}|
  {kind:'result';command:DawnOwnSelectedCommand;attemptEpoch:string;outcome:typeof outcomes[number];
   view:DawnOwnBookmarkView|null;postalReceipt:DawnOwnPostalReceipt|null;bookmarkReceipt:DawnOwnBookmarkReceipt|null}
)>;

export const dawnOwnBookmarkOp=(x:unknown):x is DawnOwnBookmarkOp=>oneOf(x,bookmarkOps);
export const isDawnOwnBookmarkCommand=(c:DawnOwnSelectedCommand):c is DawnOwnBookmarkCommand=>dawnOwnBookmarkOp(c.op);
export function readDawnOwnBookmarkCommand(v:unknown):DawnOwnSelectedCommand|null{
  if(plain(v)&&keys(v,['op','ref'])&&dawnOwnBookmarkOp(v.op)&&dawnOwnWaterRef(v.ref))
    return Object.freeze({op:v.op,ref:v.ref});
  return readDawnOwnSelectedCommand(v);
}
export function readDawnOwnBookmarkInput(raw:unknown):DawnOwnBookmarkInput|null{
  const v=json(raw,1024);
  if(!v||v.type!==DAWN_OWN_BOOKMARK_INPUT)return null;
  if(v.kind==='hello'&&keys(v,['type','kind']))return Object.freeze({type:DAWN_OWN_BOOKMARK_INPUT,kind:'hello'});
  if(!dawnOwnWaterRef(v.epoch)||!natural(v.seq,1))return null;
  const base={type:DAWN_OWN_BOOKMARK_INPUT,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','epoch','seq'];
  if(v.kind==='view'&&keys(v,head))return Object.freeze({...base,kind:'view'});
  if(v.kind==='wait-office'&&keys(v,head))return Object.freeze({...base,kind:'wait-office'});
  if(v.kind==='cancel-office-wait'&&keys(v,head))return Object.freeze({...base,kind:'cancel-office-wait'});
  if(v.kind==='move'&&keys(v,[...head,'direction'])&&oneOf(v.direction,dirs))
    return Object.freeze({...base,kind:'move',direction:v.direction});
  if(v.kind==='act'&&keys(v,[...head,'command','offer'])&&dawnOwnWaterRef(v.offer)){
    const command=readDawnOwnBookmarkCommand(v.command);
    return command?Object.freeze({...base,kind:'act',command,offer:v.offer}):null;
  }
  if(v.kind==='check'&&keys(v,[...head,'command','attemptEpoch'])&&dawnOwnWaterRef(v.attemptEpoch)){
    const command=readDawnOwnBookmarkCommand(v.command);
    return command?Object.freeze({...base,kind:'check',command,attemptEpoch:v.attemptEpoch}):null;
  }
  return null;
}
function bookmarkTerrain(site:'lamp'|'west',ref:unknown):string|null{
  const prefix='dawn-return-'+site+':';
  if(typeof ref!=='string'||!ref.startsWith(prefix))return null;
  const terrain=ref.slice(prefix.length);
  return dawnOwnWaterScope(terrain)?terrain:null;
}
function bookmarkReceipt(v:unknown):DawnOwnBookmarkReceipt|null{
  if(!plain(v))return null;
  const names=['action','ref','attemptEpoch','frame','site','siteRef','officeReceiptRef','deliveryReceiptRef',
    'letterRef','relayStationRef'];
  const lampShape=keys(v,names);
  if(!lampShape&&!keys(v,[...names,'lampRef']))return null;
  const r=receipt(v);
  if(!r||!dawnOwnBookmarkOp(v.action)||lampShape!==(v.action==='read-lamp')||Object.is(r.frame,-0)||
     !dawnOwnWaterRef(v.officeReceiptRef)||!dawnOwnWaterRef(v.deliveryReceiptRef)||
     !dawnOwnWaterRef(v.letterRef)||!dawnOwnWaterRef(v.relayStationRef)||
     new Set([r.ref,v.officeReceiptRef,v.deliveryReceiptRef,v.letterRef]).size!==4)return null;
  const {action,site,siteRef,officeReceiptRef,deliveryReceiptRef,letterRef,relayStationRef}=v;
  if(typeof siteRef!=='string')return null;
  const head={...r,siteRef,officeReceiptRef,deliveryReceiptRef,letterRef,relayStationRef};
  if(action==='read-lamp'&&site==='lamp'&&bookmarkTerrain(site,siteRef)!==null)return Object.freeze({...head,action,site});
  if(action==='keep-bookmark'&&site==='west'&&bookmarkTerrain(site,siteRef)!==null&&
     dawnOwnWaterRef(v.lampRef)&&![r.ref,officeReceiptRef,deliveryReceiptRef,letterRef].includes(v.lampRef))
    return Object.freeze({...head,action,site,lampRef:v.lampRef});
  return null;
}
function bookmarkReceiptAt(v:PostalReceiptContext,r:DawnOwnBookmarkReceipt):boolean{
  const prior=v.postal.last;
  return prior?.action==='deliver-postal'&&v.postal.firstShiftComplete&&v.postal.custody==='relay'&&
    r.officeReceiptRef===v.office?.ref&&r.officeReceiptRef===prior.officeReceiptRef&&
    r.deliveryReceiptRef===prior.ref&&r.letterRef===prior.letterRef&&r.letterRef===v.postal.letterRef&&
    r.relayStationRef===prior.stationRef&&r.frame>prior.frame&&r.frame<=v.frame&&
    r.ref!==v.a?.ref&&r.ref!==v.b?.ref;
}
function readBookmarkProgress(raw:unknown,base:PostalReceiptContext):DawnOwnBookmarkProgress|null{
  if(!plain(raw)||!keys(raw,['lamp','bookmark']))return null;
  const lamp=raw.lamp===null?null:bookmarkReceipt(raw.lamp);
  if(raw.lamp!==null&&(lamp?.action!=='read-lamp'||!bookmarkReceiptAt(base,lamp)))return null;
  const bookmark=raw.bookmark===null?null:bookmarkReceipt(raw.bookmark);
  if(raw.bookmark!==null&&(!lamp||bookmark?.action!=='keep-bookmark'||!bookmarkReceiptAt(base,bookmark)||
     bookmark.lampRef!==lamp.ref||bookmark.frame<=lamp.frame||
     bookmarkTerrain('west',bookmark.siteRef)!==bookmarkTerrain('lamp',lamp.siteRef)))return null;
  return Object.freeze({lamp:lamp?.action==='read-lamp'?lamp:null,bookmark:bookmark?.action==='keep-bookmark'?bookmark:null});
}
function bookmarkOfferAt(op:DawnOwnBookmarkOp,base:DawnOwnPostalView,s:DawnOwnBookmarkProgress):boolean{
  const prior=base.postal.last;
  if(prior?.action!=='deliver-postal'||base.officeWait!=='unavailable'||base.held||s.bookmark||
     !base.postal.firstShiftComplete||base.postal.custody!=='relay')return false;
  const x=Math.floor(base.x),y=Math.floor(base.y);
  return op==='read-lamp'?s.lamp===null&&base.frame>prior.frame&&x===25&&y===16:
    s.lamp!==null&&base.frame>s.lamp.frame&&x===4&&y===12;
}
function readBookmarkView(v:unknown):DawnOwnBookmarkView|null{
  if(!plain(v)||!keys(v,['map','fixed','visit','frame','x','y','move','officeWait',
     'offers','held','a','b','office','postal','returnBookmark'])||!Array.isArray(v.offers)||v.offers.length>9)return null;
  const {returnBookmark,offers,held,...postal}=v;
  let actualHeld:DawnOwnSelectedAttempt|null=null,postalHeld:unknown=held;
  if(plain(held)&&keys(held,['command','attemptEpoch'])&&dawnOwnWaterRef(held.attemptEpoch)){
    const cmd=readDawnOwnBookmarkCommand(held.command);
    if(cmd&&isDawnOwnBookmarkCommand(cmd)){
      if(offers.length!==0||v.move!==false||v.officeWait!=='unavailable')return null;
      actualHeld=Object.freeze({command:cmd,attemptEpoch:held.attemptEpoch});postalHeld=null;
    }
  }
  const base=readPostalView({...postal,offers:offers.filter(x=>!(plain(x)&&dawnOwnBookmarkOp(x.op))),held:postalHeld});
  if(!base||actualHeld&&!base.postal.firstShiftComplete)return null;
  const status=readBookmarkProgress(returnBookmark,base);
  if(!status)return null;
  const shown:DawnOwnSelectedOffer[]=[],seen=new Set<DawnOwnSelectedOp>(),offerRefs=new Set<string>();
  for(const x of offers){
    if(!plain(x)||!keys(x,['op','offer'])||!dawnOwnWaterRef(x.offer)||
       (!oneOf(x.op,ops)&&!dawnOwnPostalOp(x.op)&&!dawnOwnBookmarkOp(x.op))||
       seen.has(x.op)||offerRefs.has(x.offer)||(dawnOwnBookmarkOp(x.op)&&!bookmarkOfferAt(x.op,base,status))||
       (base.held!==null&&offers.length!==0))return null;
    seen.add(x.op);offerRefs.add(x.offer);shown.push(Object.freeze({op:x.op,offer:x.offer}));
  }
  return Object.freeze({...base,offers:Object.freeze(shown),held:actualHeld??base.held,returnBookmark:status});
}
function sameBookmarkReceipt(a:DawnOwnBookmarkReceipt|null,b:DawnOwnBookmarkReceipt|null):boolean{
  return a===b||(a!==null&&b!==null&&sameReceipt(a,b)&&a.action===b.action&&a.site===b.site&&a.siteRef===b.siteRef&&
    a.officeReceiptRef===b.officeReceiptRef&&a.deliveryReceiptRef===b.deliveryReceiptRef&&
    a.letterRef===b.letterRef&&a.relayStationRef===b.relayStationRef&&
    (a.action!=='keep-bookmark'||b.action==='keep-bookmark'&&a.lampRef===b.lampRef));
}
export function equalDawnOwnBookmarkProgress(a:DawnOwnBookmarkProgress,b:DawnOwnBookmarkProgress):boolean{
  return sameBookmarkReceipt(a.lamp,b.lamp)&&sameBookmarkReceipt(a.bookmark,b.bookmark);
}
type BookmarkReceiptContext=PostalReceiptContext&Pick<DawnOwnBookmarkView,'returnBookmark'>;
export function dawnOwnBookmarkResultMatches(view:BookmarkReceiptContext,proof:unknown,c:DawnOwnBookmarkCommand,
    epoch:string,outcome:'committed'|'historical'):boolean{
  const r=bookmarkReceipt(proof);
  if(!r||r.action!==c.op||r.ref!==c.ref||r.attemptEpoch!==epoch||!bookmarkReceiptAt(view,r))return false;
  const state=readBookmarkProgress(view.returnBookmark,view);
  if(!state)return false;
  if(r.action==='read-lamp')return (outcome==='historical'||state.bookmark===null)&&sameBookmarkReceipt(r,state.lamp);
  return sameBookmarkReceipt(r,state.bookmark);
}
export function dawnOwnBookmarkSingleCommit(a:BookmarkReceiptContext,b:BookmarkReceiptContext,
    c:DawnOwnBookmarkCommand,epoch:string,r:DawnOwnBookmarkReceipt|null):boolean{
  if(!equalDawnOwnWaterProgress(a,b)||!equalDawnOwnPostalProgress(a.postal,b.postal)||
     !dawnOwnBookmarkResultMatches(b,r,c,epoch,'committed')||a.returnBookmark.bookmark!==null)return false;
  if(c.op==='read-lamp')return a.returnBookmark.lamp===null;
  return a.returnBookmark.lamp!==null&&sameBookmarkReceipt(a.returnBookmark.lamp,b.returnBookmark.lamp);
}
export function readDawnOwnBookmarkOutput(raw:unknown):DawnOwnBookmarkOutput|null{
  const v=json(raw,8192);
  if(!v||v.type!==DAWN_OWN_BOOKMARK_OUTPUT||!dawnOwnWaterScope(v.scope)||!dawnOwnWaterActor(v.actor)||
     !dawnOwnWaterRef(v.epoch)||!natural(v.seq))return null;
  const base={type:DAWN_OWN_BOOKMARK_OUTPUT,scope:v.scope,actor:v.actor,epoch:v.epoch,seq:v.seq} as const;
  const head=['type','kind','scope','actor','epoch','seq'];
  if(v.kind==='wait'&&keys(v,head))return Object.freeze({...base,kind:'wait'});
  if(v.kind==='welcome'&&v.seq===0&&keys(v,[...head,'view'])){
    const view=readBookmarkView(v.view);
    return view?Object.freeze({...base,kind:'welcome',seq:0,view}):null;
  }
  if(v.seq===0)return null;
  if(v.kind==='view'&&keys(v,[...head,'view'])){
    const view=readBookmarkView(v.view);
    return view?Object.freeze({...base,kind:'view',view}):null;
  }
  if(v.kind!=='result'||!keys(v,[...head,'command','attemptEpoch','outcome','view','postalReceipt','bookmarkReceipt'])||
     !dawnOwnWaterRef(v.attemptEpoch)||!oneOf(v.outcome,outcomes))return null;
  const command=readDawnOwnBookmarkCommand(v.command);
  if(!command)return null;
  const view=readBookmarkView(v.view),post=v.postalReceipt===null?null:postalReceipt(v.postalReceipt),
    mark=v.bookmarkReceipt===null?null:bookmarkReceipt(v.bookmarkReceipt);
  if(v.postalReceipt!==null&&!post||v.bookmarkReceipt!==null&&!mark)return null;
  if(v.outcome==='unconfirmed'){
    if(post||mark||(v.view!==null&&(!view?.held||!equalDawnOwnSelectedCommand(view.held.command,command)||
       view.held.attemptEpoch!==v.attemptEpoch)))return null;
  }else{
    if(!view||view.held)return null;
    if(v.outcome==='not-run'){
      if(post||mark||[view.a?.ref,view.b?.ref,view.office?.ref,view.postal.last?.ref,view.postal.letterRef,
         view.returnBookmark.lamp?.ref,view.returnBookmark.bookmark?.ref].includes(command.ref))return null;
    }else if(isDawnOwnBookmarkCommand(command)){
      if(post||!dawnOwnBookmarkResultMatches(view,mark,command,v.attemptEpoch,v.outcome))return null;
    }else if(isDawnOwnPostalCommand(command)){
      if(mark||!post||!dawnOwnPostalReceiptMatches(post,command,v.attemptEpoch)||!listedPostalResult(view,post,v.outcome))return null;
    }else if(post||mark||!dawnOwnWaterReceiptMatches(view,command,v.attemptEpoch))return null;
  }
  return Object.freeze({...base,kind:'result',command,attemptEpoch:v.attemptEpoch,outcome:v.outcome,
    view,postalReceipt:post,bookmarkReceipt:mark});
}
