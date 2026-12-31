/** Wire shapes for the selected owner's original Cloud empty-kit practice.
 * This leaf chooses no file, session, owner, route or writer. Parsed data is
 * presentation only: the genuine native owner, body, site, lease and receipt
 * remain the responsibility of the selected Host and its one native journal. */
export const CLOUD_OWN_LOCAL_EDITION='cloud-cable-own-empty-kit-cold@1';
export const CLOUD_OWN_LOCAL_VISIT=0 as const;
export const CLOUD_OWN_MAP_VERSION='cloud-cable-isles-two-dock-study@1';
export const CLOUD_OWN_WIDTH=64, CLOUD_OWN_HEIGHT=40, CLOUD_OWN_ENGINE_SIZE=64;
export const CLOUD_OWN_PHONE_INPUT='r2-original-own-cloud-empty-kit-input@1';
export const CLOUD_OWN_PHONE_OUTPUT='r2-original-own-cloud-empty-kit-output@1';
export const CLOUD_OWN_REHEARSAL_KEY='cloud-cable-isles:two-dock-rehearsal';

const directions=['north','east','south','west'] as const;
const operations=[
  'borrow','observe-wind','check-wind','observe-lee','check-lee',
  'check-return-lamp','sign-local','return-signed-kit',
] as const;
const stages=['unknown','arrival','borrowed','signed-held','signed-returned'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;
const shapes=['fan-arrow','stone-square'] as const;
// Exact OLD posted signs from cloud_cable_isles_scene.ts. These constants
// veto mismatched projections. Neither is revealed by an offer or counts as a read.
const originals=Object.freeze({
  wind:Object.freeze({shape:'fan-arrow',label:'扇旗箭头 · 迎风码头'} as const),
  lee:Object.freeze({shape:'stone-square',label:'石锚方框 · 背风码头'} as const),
});

export type CloudOwnDirection=typeof directions[number];
export type CloudOwnOperation=typeof operations[number];
export type CloudOwnCheckOperation='check-wind'|'check-lee';
export type CloudOwnShape=typeof shapes[number];
export type CloudOwnStage=typeof stages[number];
export type CloudOwnOutcome=typeof outcomes[number];
export type CloudOwnCommand=Readonly<
  {op:CloudOwnCheckOperation;ref:string;shape:CloudOwnShape}|
  {op:Exclude<CloudOwnOperation,CloudOwnCheckOperation>;ref:string}
>;
export type CloudOwnOffer=Readonly<{op:CloudOwnOperation;offer:string}>;
export type CloudOwnHold=Readonly<{command:CloudOwnCommand;attemptEpoch:string|null}>;
export type CloudOwnDockReading=typeof originals[keyof typeof originals];
export type CloudOwnDockView=Readonly<{observed:CloudOwnDockReading|null;checked:boolean}>;
export type CloudOwnSignedReceipt=Readonly<{
  key:typeof CLOUD_OWN_REHEARSAL_KEY;ref:string;attemptEpoch:string;
}>;
export type CloudOwnReturnedReceipt=Readonly<{ref:string;attemptEpoch:string;signRef:string}>;
export type CloudOwnProgress=Readonly<{
  stage:CloudOwnStage;wind:CloudOwnDockView;lee:CloudOwnDockView;returnLampChecked:boolean;
  signed:CloudOwnSignedReceipt|null;returned:CloudOwnReturnedReceipt|null;
}>;
export type CloudOwnPhoneView=Readonly<CloudOwnProgress&{
  frame:number;x:number;y:number;move:boolean;terrain:string;
  offers:readonly CloudOwnOffer[];held:CloudOwnHold|null;
}>;

type InputEnvelope=Readonly<{type:typeof CLOUD_OWN_PHONE_INPUT;epoch:string;seq:number}>;
export type CloudOwnPhoneInput=Readonly<
  {type:typeof CLOUD_OWN_PHONE_INPUT;kind:'hello'}|
  (InputEnvelope&(
    {kind:'view'}|{kind:'move';direction:CloudOwnDirection}|
    {kind:'act';command:CloudOwnCommand;offer:string}|
    {kind:'check';command:CloudOwnCommand;attemptEpoch:string|null}
  ))
>;
/** scope is a server-selected opaque owner/file binding. epoch is only this
 * physical link. seq=0 is paired to HELLO, subsequent responses echo a request. */
type OutputEnvelope=Readonly<{
  type:typeof CLOUD_OWN_PHONE_OUTPUT;epoch:string;scope:string;actor:string;seq:number;
}>;
export type CloudOwnPhoneOutput=Readonly<OutputEnvelope&(
  {kind:'welcome';seq:0;view:CloudOwnPhoneView}|
  {kind:'view';view:CloudOwnPhoneView}|{kind:'wait'}|
  {kind:'result';command:CloudOwnCommand;attemptEpoch:string|null;outcome:CloudOwnOutcome;view:CloudOwnPhoneView|null}
)>;

type Row=Record<string,unknown>;
function row(x:unknown):Row|null {
  return x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype?x as Row:null;
}
function keys(x:Row,expected:readonly string[]):boolean {
  return Reflect.ownKeys(x).length===expected.length&&expected.every(k=>{
    const d=Object.getOwnPropertyDescriptor(x,k);
    return d!==undefined&&d.enumerable&&Object.hasOwn(d,'value');
  });
}
function oneOf<T extends string>(x:unknown,values:readonly T[]):x is T {
  return typeof x==='string'&&(values as readonly string[]).includes(x);
}
function whole(x:unknown,pattern:RegExp):x is string {
  return typeof x==='string'&&pattern.exec(x)?.[0]===x;
}
const natural=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const pos=(x:unknown,limit:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<limit;
const uint32=(x:unknown):x is number=>natural(x)&&x<=0xffff_ffff;
export const originalCloudPhoneRef=(x:unknown):x is string=>
  whole(x,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const originalCloudPhoneScope=(x:unknown):x is string=>whole(x,/^[0-9a-f]{64}$/);
export const originalCloudPhoneActor=(x:unknown):x is string=>whole(x,/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const epochSelector=(x:unknown):x is string|null=>x===null||originalCloudPhoneRef(x);

/** Only the two shape operations accept a choice. Either original literal is
 * representable, so a wrong manual choice can receive an exact no-run result. */
export function readOriginalCloudOwnCommand(x:unknown):CloudOwnCommand|null {
  const a=row(x);
  if(!a)return null;
  const shaped=keys(a,['op','ref','shape']);
  if(!shaped&&!keys(a,['op','ref']))return null;
  const {op,ref}=a;
  if(!oneOf(op,operations)||!originalCloudPhoneRef(ref))return null;
  if(op==='check-wind'||op==='check-lee'){
    if(!shaped)return null;
    const shape=a.shape;
    return oneOf(shape,shapes)?Object.freeze({op,ref,shape}):null;
  }
  return shaped?null:Object.freeze({op,ref});
}
export function equalOriginalCloudOwnCommand(a:CloudOwnCommand,b:CloudOwnCommand):boolean {
  return a.op===b.op&&a.ref===b.ref&&('shape' in a?('shape' in b&&a.shape===b.shape):!('shape' in b));
}
/** A by-value correlation key only, never a native permit or receipt. */
export function originalCloudOwnRequest(c:CloudOwnCommand):string {
  return 'own-cloud-empty-kit:'+c.op+':'+c.ref+('shape' in c?':'+c.shape:'');
}
function json(raw:unknown,max:number):Row|null {
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try{
    const value:unknown=JSON.parse(raw);
    // This dedicated page and server use compact JSON.stringify. The round
    // trip rejects duplicate members/alternate raw forms instead of accepting
    // an ambiguous command that the shape decoder only sees after collapse.
    return JSON.stringify(value)===raw?row(value):null;
  }catch{return null;}
}

export function readOriginalCloudPhoneInput(raw:unknown):CloudOwnPhoneInput|null {
  const a=json(raw,768);
  if(!a||a.type!==CLOUD_OWN_PHONE_INPUT)return null;
  if(a.kind==='hello'&&keys(a,['type','kind']))return Object.freeze({type:CLOUD_OWN_PHONE_INPUT,kind:'hello'});
  const base=['type','kind','epoch','seq'];
  if(!originalCloudPhoneRef(a.epoch)||!natural(a.seq,1))return null;
  const envelope={type:CLOUD_OWN_PHONE_INPUT,epoch:a.epoch,seq:a.seq} as const;
  if(a.kind==='view'&&keys(a,base))return Object.freeze({...envelope,kind:'view'});
  if(a.kind==='move'&&keys(a,[...base,'direction'])&&oneOf(a.direction,directions))
    return Object.freeze({...envelope,kind:'move',direction:a.direction});
  if(a.kind==='act'&&keys(a,[...base,'command','offer'])&&originalCloudPhoneRef(a.offer)){
    const command=readOriginalCloudOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'act',command,offer:a.offer});
  }
  // CHECK queries the complete old command. A null selector is only an
  // exact positive unique-history lookup at the genuine native lower layer.
  if(a.kind==='check'&&keys(a,[...base,'command','attemptEpoch'])&&epochSelector(a.attemptEpoch)){
    const command=readOriginalCloudOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'check',command,attemptEpoch:a.attemptEpoch});
  }
  return null;
}

function readDock(x:unknown,dock:keyof typeof originals):CloudOwnDockView|null {
  const a=row(x);
  if(!a||!keys(a,['observed','checked'])||typeof a.checked!=='boolean')return null;
  if(a.observed===null)return a.checked?null:Object.freeze({observed:null,checked:false});
  const m=row(a.observed),expected=originals[dock];
  return m&&keys(m,['shape','label'])&&m.shape===expected.shape&&m.label===expected.label?
    Object.freeze({observed:expected,checked:a.checked}):null;
}
function readSigned(x:unknown):CloudOwnSignedReceipt|null {
  const a=row(x);
  return a&&keys(a,['key','ref','attemptEpoch'])&&a.key===CLOUD_OWN_REHEARSAL_KEY&&
    originalCloudPhoneRef(a.ref)&&originalCloudPhoneRef(a.attemptEpoch)?
    Object.freeze({key:CLOUD_OWN_REHEARSAL_KEY,ref:a.ref,attemptEpoch:a.attemptEpoch}):null;
}
function readReturned(x:unknown):CloudOwnReturnedReceipt|null {
  const a=row(x);
  return a&&keys(a,['ref','attemptEpoch','signRef'])&&originalCloudPhoneRef(a.ref)&&
    originalCloudPhoneRef(a.attemptEpoch)&&originalCloudPhoneRef(a.signRef)&&a.ref!==a.signRef?
    Object.freeze({ref:a.ref,attemptEpoch:a.attemptEpoch,signRef:a.signRef}):null;
}
function readHold(x:unknown):CloudOwnHold|null {
  const a=row(x);
  if(!a||!keys(a,['command','attemptEpoch'])||!epochSelector(a.attemptEpoch))return null;
  const command=readOriginalCloudOwnCommand(a.command);
  return command?Object.freeze({command,attemptEpoch:a.attemptEpoch}):null;
}
const progressKeys=['stage','wind','lee','returnLampChecked','signed','returned'] as const;
function projectProgress(a:Row):CloudOwnProgress|null {
  const {stage,returnLampChecked}=a;
  if(!oneOf(stage,stages)||typeof returnLampChecked!=='boolean')return null;
  const wind=readDock(a.wind,'wind'),lee=readDock(a.lee,'lee');
  const signed=readSigned(a.signed),returned=readReturned(a.returned);
  if(!wind||!lee||(a.signed!==null&&!signed)||(a.returned!==null&&!returned))return null;
  if(returnLampChecked&&(!wind.checked||!lee.checked))return null;
  if((stage==='unknown'||stage==='arrival')&&(wind.observed!==null||lee.observed!==null||returnLampChecked))return null;
  if(stage==='signed-held'||stage==='signed-returned'){
    if(!returnLampChecked||signed===null)return null;
    if(stage==='signed-held'?returned!==null:returned===null||returned.signRef!==signed.ref)return null;
  }else if(signed!==null||returned!==null)return null;
  return Object.freeze({stage,wind,lee,returnLampChecked,signed,returned});
}
export function readOriginalCloudOwnProgress(x:unknown):CloudOwnProgress|null {
  const a=row(x);
  return a&&keys(a,progressKeys)?projectProgress(a):null;
}
function operationOpen(p:CloudOwnProgress,op:CloudOwnOperation):boolean {
  if(p.stage==='arrival')return op==='borrow';
  if(p.stage==='signed-held')return op==='return-signed-kit';
  if(p.stage!=='borrowed')return false;
  switch(op){
    case 'observe-wind':return p.wind.observed===null;
    case 'check-wind':return p.wind.observed!==null&&!p.wind.checked;
    case 'observe-lee':return p.lee.observed===null;
    case 'check-lee':return p.lee.observed!==null&&!p.lee.checked;
    case 'check-return-lamp':return p.wind.checked&&p.lee.checked&&!p.returnLampChecked;
    case 'sign-local':return p.returnLampChecked;
    default:return false;
  }
}
export function readOriginalCloudPhoneView(x:unknown):CloudOwnPhoneView|null {
  const a=row(x),shape=['frame','x','y','move','terrain',...progressKeys,'offers','held'];
  if(!a||!keys(a,shape)||!uint32(a.frame)||!pos(a.x,CLOUD_OWN_WIDTH)||!pos(a.y,CLOUD_OWN_HEIGHT)||
     typeof a.move!=='boolean'||typeof a.terrain!=='string'||
     a.terrain.length!==CLOUD_OWN_WIDTH*CLOUD_OWN_HEIGHT||/[^RD]/.test(a.terrain)||
     !Array.isArray(a.offers)||a.offers.length>1||Reflect.ownKeys(a.offers).length!==a.offers.length+1)return null;
  // D is only a possible original dry center cell. The genuine lower proof
  // still checks the native map, footing, whole radius, station and current frame.
  if((a.move||a.offers.length!==0)&&a.terrain[Math.floor(a.y)*CLOUD_OWN_WIDTH+Math.floor(a.x)]!=='D')return null;
  const progress=projectProgress(a),held=readHold(a.held);
  if(!progress||(a.held!==null&&!held)||(progress.stage==='unknown'&&!held)||
     (held!==null&&(a.move||a.offers.length!==0)))return null;
  const offers:CloudOwnOffer[]=[];
  for(const x of a.offers){
    const o=row(x);
    if(!o||!keys(o,['op','offer'])||!oneOf(o.op,operations)||!originalCloudPhoneRef(o.offer)||
       !operationOpen(progress,o.op))return null;
    offers.push(Object.freeze({op:o.op,offer:o.offer}));
  }
  return Object.freeze({frame:a.frame,x:a.x,y:a.y,move:a.move,terrain:a.terrain,...progress,
    offers:Object.freeze(offers),held});
}

function sameMark(a:CloudOwnDockReading|null,b:CloudOwnDockReading|null):boolean {
  return a===null||b===null?a===b:a.shape===b.shape&&a.label===b.label;
}
function sameSigned(a:CloudOwnSignedReceipt|null,b:CloudOwnSignedReceipt|null):boolean {
  return a===null||b===null?a===b:a.key===b.key&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
}
function sameReturned(a:CloudOwnReturnedReceipt|null,b:CloudOwnReturnedReceipt|null):boolean {
  return a===null||b===null?a===b:a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch&&a.signRef===b.signRef;
}
/** Progress comparators are consistency checks on decoded data, not receipts. */
export function equalOriginalCloudOwnProgress(a:CloudOwnProgress,b:CloudOwnProgress):boolean {
  return a.stage===b.stage&&sameMark(a.wind.observed,b.wind.observed)&&a.wind.checked===b.wind.checked&&
    sameMark(a.lee.observed,b.lee.observed)&&a.lee.checked===b.lee.checked&&a.returnLampChecked===b.returnLampChecked&&
    sameSigned(a.signed,b.signed)&&sameReturned(a.returned,b.returned);
}
export function originalCloudOwnProgressExtends(before:CloudOwnProgress,after:CloudOwnProgress):boolean {
  if(before.stage==='unknown'||after.stage==='unknown')return equalOriginalCloudOwnProgress(before,after);
  return stages.indexOf(before.stage)<=stages.indexOf(after.stage)&&
    (before.wind.observed===null||sameMark(before.wind.observed,after.wind.observed))&&(!before.wind.checked||after.wind.checked)&&
    (before.lee.observed===null||sameMark(before.lee.observed,after.lee.observed))&&(!before.lee.checked||after.lee.checked)&&
    (!before.returnLampChecked||after.returnLampChecked)&&
    (before.signed===null||sameSigned(before.signed,after.signed))&&
    (before.returned===null||sameReturned(before.returned,after.returned));
}
/** Compare a freshly paired ACT against exactly one allowed business delta,
 * including identity of the new sign or return receipt. */
export function originalCloudOwnProgressIsSingleCommit(before:CloudOwnProgress,after:CloudOwnProgress,
  command:CloudOwnCommand,attemptEpoch:string):boolean {
  if(!originalCloudPhoneRef(attemptEpoch)||!operationOpen(before,command.op))return false;
  let expected:CloudOwnProgress;
  switch(command.op){
    case 'borrow':expected={...before,stage:'borrowed'};break;
    case 'observe-wind':expected={...before,wind:{observed:originals.wind,checked:false}};break;
    case 'observe-lee':expected={...before,lee:{observed:originals.lee,checked:false}};break;
    case 'check-wind':
      if(command.shape!==originals.wind.shape)return false;
      expected={...before,wind:{...before.wind,checked:true}};break;
    case 'check-lee':
      if(command.shape!==originals.lee.shape)return false;
      expected={...before,lee:{...before.lee,checked:true}};break;
    case 'check-return-lamp':expected={...before,returnLampChecked:true};break;
    case 'sign-local':
      expected={...before,stage:'signed-held',signed:{key:CLOUD_OWN_REHEARSAL_KEY,ref:command.ref,attemptEpoch}};break;
    case 'return-signed-kit':
      if(before.signed===null||command.ref===before.signed.ref)return false;
      expected={...before,stage:'signed-returned',returned:{ref:command.ref,attemptEpoch,signRef:before.signed.ref}};break;
    default:return false;
  }
  return equalOriginalCloudOwnProgress(expected,after);
}
/** Structural veto for a paired ACT/CHECK result. Real historic proof always
 * needs the exact native same-owner/file ref, op, shape and attempt selector. */
export function originalCloudOwnProgressHasCommandFact(p:CloudOwnProgress,c:CloudOwnCommand,
  attemptEpoch:string|null):boolean {
  if(p.stage==='unknown'||p.stage==='arrival')return false;
  switch(c.op){
    case 'borrow':return true;
    case 'observe-wind':return sameMark(p.wind.observed,originals.wind);
    case 'observe-lee':return sameMark(p.lee.observed,originals.lee);
    case 'check-wind':return p.wind.checked&&c.shape===originals.wind.shape;
    case 'check-lee':return p.lee.checked&&c.shape===originals.lee.shape;
    case 'check-return-lamp':return p.returnLampChecked;
    case 'sign-local':return p.signed!==null&&p.signed.ref===c.ref&&
      (attemptEpoch===null||attemptEpoch===p.signed.attemptEpoch);
    case 'return-signed-kit':return p.returned!==null&&p.returned.ref===c.ref&&
      (attemptEpoch===null||attemptEpoch===p.returned.attemptEpoch);
    default:return false;
  }
}
function committedStage(p:CloudOwnProgress,c:CloudOwnCommand):boolean {
  return c.op==='sign-local'?p.stage==='signed-held':
    c.op==='return-signed-kit'?p.stage==='signed-returned':p.stage==='borrowed';
}

export function readOriginalCloudPhoneOutput(raw:unknown):CloudOwnPhoneOutput|null {
  const a=json(raw,16384),base=['type','kind','epoch','scope','actor','seq'];
  if(!a||a.type!==CLOUD_OWN_PHONE_OUTPUT||!originalCloudPhoneRef(a.epoch)||!originalCloudPhoneScope(a.scope)||
     !originalCloudPhoneActor(a.actor)||!natural(a.seq))return null;
  const envelope={type:CLOUD_OWN_PHONE_OUTPUT,epoch:a.epoch,scope:a.scope,actor:a.actor,seq:a.seq} as const;
  if(a.kind==='wait'&&keys(a,base))return Object.freeze({...envelope,kind:'wait'});
  if(a.kind==='welcome'&&a.seq===0&&keys(a,[...base,'view'])){
    const view=readOriginalCloudPhoneView(a.view);
    if(view)return Object.freeze({...envelope,seq:0 as const,kind:'welcome',view});
  }
  if(a.seq===0)return null;
  if(a.kind==='view'&&keys(a,[...base,'view'])){
    const view=readOriginalCloudPhoneView(a.view);
    if(view)return Object.freeze({...envelope,kind:'view',view});
  }
  const {attemptEpoch,outcome}=a;
  if(a.kind==='result'&&keys(a,[...base,'command','attemptEpoch','outcome','view'])&&
     epochSelector(attemptEpoch)&&oneOf(outcome,outcomes)){
    const command=readOriginalCloudOwnCommand(a.command),view=readOriginalCloudPhoneView(a.view);
    if(!command||(a.view!==null&&!view))return null;
    if(outcome==='unconfirmed'){
      if(view&&(view.held===null||!equalOriginalCloudOwnCommand(view.held.command,command)||
        view.held.attemptEpoch!==attemptEpoch))return null;
    }else if(!view||view.held!==null||view.stage==='unknown'||
        (outcome==='not-run'?attemptEpoch===null:!originalCloudOwnProgressHasCommandFact(view,command,attemptEpoch))||
        (outcome==='committed'&&(attemptEpoch!==a.epoch||!committedStage(view,command))))return null;
    return Object.freeze({...envelope,kind:'result',command,attemptEpoch,outcome,view});
  }
  return null;
}
