/** The explicitly selected owner-only Orchard phone. No normal-play action,
 * coordinate, identity, epoch, reward or room selector enters through this wire. */
export const ORCHARD_OWN_LOCAL_EDITION='orchard-valley-own-local-cold@1';
export const ORCHARD_OWN_LOCAL_VISIT=2 as const; // Original ledger shape, not a crossing or earlier visit.
export const ORCHARD_OWN_PHONE_INPUT='r2-original-own-orchard-input@1';
export const ORCHARD_OWN_PHONE_OUTPUT='r2-original-own-orchard-output@1';
// The one already authored and previously published #943 J receipt sentence.
// This is only a display word, never a role or receipt authority.
export const ORCHARD_OWN_J_AFTERWORD='这是你的原分签，留种袋量不算西、东两磨的进料。';
export const ORCHARD_OWN_WIDTH=48,ORCHARD_OWN_HEIGHT=30;
const dir=['north','east','south','west'] as const;
const plain=['file-g','observe-h','observe-f','brake-m','brake-n','file-survey','take-first-wheat',
  'reserve-j','file-j','file-paid-pair'] as const;
const useJ=['cancel-j','mill-m','mill-n','handoff-k'] as const;
const stages=['unknown','arrival','survey','grow','reserve','mill','mill-stopped','handoff','dry-seal','sealed'] as const;
const conditions=['unknown','empty','growing','ripe','cut'] as const;
const statuses=['committed','historical','not-run','unconfirmed'] as const;

export type OrchardOwnDirection=typeof dir[number];
export type OrchardOwnPlot=1|2|3|4|5;
export type OrchardOwnWork=Readonly<
  {op:typeof plain[number]}|{op:'sow';plot:OrchardOwnPlot}|
  {op:'harvest'|'pickup';plot:OrchardOwnPlot;plant:number}|
  {op:typeof useJ[number];jRef:string}|{op:'dry-seal-k';kRef:string}
>;
export type OrchardOwnOperation=OrchardOwnWork['op'];
export type OrchardOwnCommand=Readonly<OrchardOwnWork&{ref:string}>;
export type OrchardOwnOutcome=typeof statuses[number];
const dutyDesks=['farm','west','east','ferry'] as const;
const dutyStatuses=['on-duty','night','other-shift','station-unconfirmed','attendance-unconfirmed','unknown'] as const;
export type OrchardOwnDutyDesk=typeof dutyDesks[number];
export type OrchardOwnDutyStatus=typeof dutyStatuses[number];
/** Original live logical clock. A desk/status needs its own current
 * native player foot and role read; null never means NPC absence. */
export type OrchardOwnDutyView=Readonly<{hour:number;night:boolean}&(
  {desk:null;status:null}|{desk:OrchardOwnDutyDesk;status:OrchardOwnDutyStatus})>;
export type OrchardOwnPhoneView=Readonly<{
  frame:number;x:number;y:number;move:boolean;terrain:string;stage:typeof stages[number];
  fields:readonly Readonly<{plot:OrchardOwnPlot;condition:typeof conditions[number];plant:number|null}>[];
  bag:Readonly<{wheat:number;flour:number}>|null;
  offers:readonly OrchardOwnWork[];held:OrchardOwnCommand|null;
  duty?:OrchardOwnDutyView|null;
}>;
type Envelope=Readonly<{type:typeof ORCHARD_OWN_PHONE_INPUT;epoch:string;seq:number}>;
export type OrchardOwnPhoneInput=Readonly<{type:typeof ORCHARD_OWN_PHONE_INPUT;kind:'hello'}|
  (Envelope&({kind:'view'}|{kind:'move';direction:OrchardOwnDirection}|
    {kind:'act'|'settle';command:OrchardOwnCommand}|
    {kind:'check';command:OrchardOwnCommand;attemptEpoch:string|null}))>;
export type OrchardOwnPhoneOutput=Readonly<{type:typeof ORCHARD_OWN_PHONE_OUTPUT;epoch:string}&(
  {kind:'view';view:OrchardOwnPhoneView}|{kind:'wait'}|
  {kind:'result';ref:string;op:OrchardOwnOperation;outcome:OrchardOwnOutcome;jAfterwordFrame?:number})>;

function keys(x:Record<string,unknown>,expected:readonly string[]){
  const present=Object.keys(x);
  return present.length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
}
function row(x:unknown):Record<string,unknown>|null {
  return typeof x==='object'&&x!==null&&Object.getPrototypeOf(x)===Object.prototype?x as Record<string,unknown>:null;
}
function member<T extends string>(x:unknown,values:readonly T[]):x is T {
  return typeof x==='string'&&(values as readonly string[]).includes(x);
}
const natural=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const pos=(x:unknown,limit:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<limit;
const plot=(x:unknown):x is OrchardOwnPlot=>natural(x,1)&&x<=5;
export const originalOrchardPhoneRef=(x:unknown):x is string=>typeof x==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;

function work(x:Record<string,unknown>,extra:readonly string[]):OrchardOwnWork|null {
  const op=x.op,match=(...params:string[])=>keys(x,['op',...extra,...params]);
  if(member(op,plain)&&match())return Object.freeze({op});
  if(op==='sow'&&match('plot')&&plot(x.plot))return Object.freeze({op,plot:x.plot});
  if((op==='harvest'||op==='pickup')&&match('plot','plant')&&plot(x.plot)&&natural(x.plant,1))
    return Object.freeze({op,plot:x.plot,plant:x.plant});
  if(member(op,useJ)&&match('jRef')&&originalOrchardPhoneRef(x.jRef))
    return Object.freeze({op,jRef:x.jRef});
  if(op==='dry-seal-k'&&match('kRef')&&originalOrchardPhoneRef(x.kRef))
    return Object.freeze({op,kRef:x.kRef});
  return null;
}
export function readOriginalOrchardOwnCommand(x:unknown):OrchardOwnCommand|null {
  const rr=row(x);
  if(!rr||!originalOrchardPhoneRef(rr.ref))return null;
  const command=work(rr,['ref']);
  return command?Object.freeze({...command,ref:rr.ref}):null;
}
export function equalOriginalOrchardOwnCommand(a:OrchardOwnCommand,b:OrchardOwnCommand):boolean {
  return a.ref===b.ref&&a.op===b.op&&('plot' in a?'plot' in b&&a.plot===b.plot:!('plot' in b))&&
    ('plant' in a?'plant' in b&&a.plant===b.plant:!('plant' in b))&&
    ('jRef' in a?'jRef' in b&&a.jRef===b.jRef:!('jRef' in b))&&
    ('kRef' in a?'kRef' in b&&a.kRef===b.kRef:!('kRef' in b));
}
/** Pass only the operation-scoped original key to native work. Matching its
 * arguments and writer remains the job of that native action/receipt. */
export function originalOrchardOwnRequest(c:Pick<OrchardOwnCommand,'op'|'ref'>):string {
  return 'own-orchard:'+c.op+':'+c.ref;
}
function json(raw:unknown,max:number):Record<string,unknown>|null {
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try{return row(JSON.parse(raw));}catch{return null;}
}
export function readOriginalOrchardPhoneInput(raw:unknown):OrchardOwnPhoneInput|null {
  const a=json(raw,768);
  if(!a||a.type!==ORCHARD_OWN_PHONE_INPUT)return null;
  if(a.kind==='hello'&&keys(a,['type','kind']))return Object.freeze({type:ORCHARD_OWN_PHONE_INPUT,kind:'hello'});
  const base=['type','kind','epoch','seq'];
  if(!originalOrchardPhoneRef(a.epoch)||!natural(a.seq,1))return null;
  const envelope=Object.freeze({type:ORCHARD_OWN_PHONE_INPUT,epoch:a.epoch,seq:a.seq});
  if(a.kind==='view'&&keys(a,base))return Object.freeze({...envelope,kind:'view'});
  if(a.kind==='move'&&keys(a,[...base,'direction'])&&member(a.direction,dir))
    return Object.freeze({...envelope,kind:'move',direction:a.direction});
  if((a.kind==='act'||a.kind==='settle')&&keys(a,[...base,'command'])){
    const command=readOriginalOrchardOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:a.kind,command});
  }
  // Read-only selector for a server-known denial from the original C.
  // A null selector allows only the existing native receipt lookup.
  if(a.kind==='check'&&keys(a,[...base,'command','attemptEpoch'])&&
     (a.attemptEpoch===null||originalOrchardPhoneRef(a.attemptEpoch))){
    const command=readOriginalOrchardOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'check',command,attemptEpoch:a.attemptEpoch});
  }
  return null;
}
const isOp=(x:unknown):x is OrchardOwnOperation=>member(x,plain)||member(x,useJ)||
  x==='sow'||x==='harvest'||x==='pickup'||x==='dry-seal-k';
export function readOriginalOrchardPhoneView(x:unknown):OrchardOwnPhoneView|null {
  const a=row(x),base=['frame','x','y','move','terrain','stage','fields','bag','offers','held'];
  if(!a||(!keys(a,base)&&!keys(a,[...base,'duty']))||
      !natural(a.frame)||!pos(a.x,ORCHARD_OWN_WIDTH)||!pos(a.y,ORCHARD_OWN_HEIGHT)||
      typeof a.move!=='boolean'||typeof a.terrain!=='string'||
      a.terrain.length!==ORCHARD_OWN_WIDTH*ORCHARD_OWN_HEIGHT||/[^RDFWS]/.test(a.terrain)||
      !member(a.stage,stages)||!Array.isArray(a.fields)||a.fields.length!==5||
      !Array.isArray(a.offers)||a.offers.length>40)return null;
  let bag:OrchardOwnPhoneView['bag']=null;
  if(a.bag!==null){
    const b=row(a.bag);
    if(!b||!keys(b,['wheat','flour'])||!natural(b.wheat)||!natural(b.flour))return null;
    bag=Object.freeze({wheat:b.wheat,flour:b.flour});
  }
  let duty:OrchardOwnDutyView|null|undefined;
  if(Object.hasOwn(a,'duty')){
    if(a.duty===null)duty=null;
    else{
      const v=row(a.duty);
      if(!v||!keys(v,['hour','night','desk','status'])||!pos(v.hour,24)||typeof v.night!=='boolean')return null;
      if(v.desk===null&&v.status===null)
        duty=Object.freeze({hour:v.hour,night:v.night,desk:null,status:null});
      else{
        if(!member(v.desk,dutyDesks)||!member(v.status,dutyStatuses)||
           (v.status==='night'&&!v.night)||((v.status==='other-shift'||v.status==='on-duty')&&v.night))return null;
        duty=Object.freeze({hour:v.hour,night:v.night,desk:v.desk,status:v.status});
      }
    }
  }
  const fields:OrchardOwnPhoneView['fields'][number][]=[],offers:OrchardOwnWork[]=[];
  const seen=new Set<string>();
  for(const f of a.fields){
    const b=row(f);
    if(!b||!keys(b,['plot','condition','plant'])||!plot(b.plot)||b.plot!==fields.length+1||
       !member(b.condition,conditions)||
       ((b.condition==='empty'||b.condition==='unknown')?b.plant!==null:!natural(b.plant,1)))return null;
    fields.push(Object.freeze({plot:b.plot,condition:b.condition,plant:b.plant as number|null}));
  }
  for(const each of a.offers){
    const b=row(each),next=b?work(b,[]):null;
    if(!next)return null;
    const key=JSON.stringify(next);
    if(seen.has(key))return null;
    seen.add(key);offers.push(next);
  }
  const held=a.held===null?null:readOriginalOrchardOwnCommand(a.held);
  if(a.held!==null&&!held)return null;
  if(held&&(a.move||offers.length!==0)||a.stage==='unknown'&&offers.length!==0||
     a.stage==='mill-stopped'&&offers.some(work=>work.op!=='sow'&&work.op!=='harvest'&&work.op!=='pickup'))return null;
  return Object.freeze({frame:a.frame,x:a.x,y:a.y,move:a.move,terrain:a.terrain,stage:a.stage,
    fields:Object.freeze(fields),bag,offers:Object.freeze(offers),held,
    ...(duty===undefined?{}:{duty})});
}
export function readOriginalOrchardPhoneOutput(raw:unknown):OrchardOwnPhoneOutput|null {
  const a=json(raw,32768),base=['type','kind','epoch'];
  if(!a||a.type!==ORCHARD_OWN_PHONE_OUTPUT||!originalOrchardPhoneRef(a.epoch))return null;
  const envelope={type:ORCHARD_OWN_PHONE_OUTPUT,epoch:a.epoch} as const;
  if(a.kind==='wait'&&keys(a,base))return Object.freeze({...envelope,kind:'wait'});
  if(a.kind==='view'&&keys(a,[...base,'view'])){
    const view=readOriginalOrchardPhoneView(a.view);
    if(view)return Object.freeze({...envelope,kind:'view',view});
  }
  if(a.kind==='result'&&originalOrchardPhoneRef(a.ref)&&isOp(a.op)&&member(a.outcome,statuses)){
    const result={...envelope,kind:'result' as const,ref:a.ref,op:a.op,outcome:a.outcome};
    if(keys(a,[...base,'ref','op','outcome']))return Object.freeze(result);
    if(keys(a,[...base,'ref','op','outcome','jAfterwordFrame'])&&a.op==='reserve-j'&&
       a.outcome==='committed'&&natural(a.jAfterwordFrame))
      return Object.freeze({...result,jAfterwordFrame:a.jAfterwordFrame});
  }
  return null;
}
