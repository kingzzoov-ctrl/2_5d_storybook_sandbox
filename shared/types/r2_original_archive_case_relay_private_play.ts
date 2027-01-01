/** Exact wire for the selected Clockwork Archive private operator control. */
export const ARCHIVE_CASE_RELAY_CONTROL_INPUT='r2-archive-case-relay-private-control-input@1' as const;
export const ARCHIVE_CASE_RELAY_CONTROL_OUTPUT='r2-archive-case-relay-private-control-output@1' as const;
export type ArchiveCaseRelayControlMode='create'|'reopen';
export type ArchiveCaseRelayControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type ArchiveCaseRelayControlInput=Readonly<
  {type:typeof ARCHIVE_CASE_RELAY_CONTROL_INPUT;kind:'hello'}|
  {type:typeof ARCHIVE_CASE_RELAY_CONTROL_INPUT;kind:'status'}|
  {type:typeof ARCHIVE_CASE_RELAY_CONTROL_INPUT;kind:'confirm';nonce:string}
>;
export type ArchiveCaseRelayControlOutput=Readonly<
  {type:typeof ARCHIVE_CASE_RELAY_CONTROL_OUTPUT;kind:'choice';mode:ArchiveCaseRelayControlMode;nonce:string}|
  {type:typeof ARCHIVE_CASE_RELAY_CONTROL_OUTPUT;kind:'state';state:ArchiveCaseRelayControlState}
>;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const noncePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isArchiveCaseRelayChoiceNonce=(v:unknown):v is string=>
  typeof v==='string'&&noncePattern.exec(v)?.[0]===v;
const isMode=(v:unknown):v is ArchiveCaseRelayControlMode=>v==='create'||v==='reopen';
export const isArchiveCaseRelayControlState=(v:unknown):v is ArchiveCaseRelayControlState=>
  v==='selecting'||v==='draining-control'||v==='game-ready'||v==='held'||v==='unavailable';
function parse(raw:unknown):Record<string,unknown>|null{
  // All valid messages contain ASCII literals and a fixed-width nonce;
  // UTF-16 bound therefore also bounds the valid wire. Reject extra fields.
  if(typeof raw!=='string'||raw.length===0||raw.length>512)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return null;
    // Both shipped consumers emit compact JSON. Round-trip rejects duplicate
    // keys and alternate encodings; it cannot grant a nonce or a session.
    return JSON.stringify(v)===raw?v as Record<string,unknown>:null;
  }catch{return null;}
}
export function readArchiveCaseRelayControlInput(raw:unknown):ArchiveCaseRelayControlInput|null{
  const v=parse(raw);if(!v||v.type!==ARCHIVE_CASE_RELAY_CONTROL_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))
    return Object.freeze({type:ARCHIVE_CASE_RELAY_CONTROL_INPUT,kind:'hello'});
  if(v.kind==='status'&&exact(v,['type','kind']))
    return Object.freeze({type:ARCHIVE_CASE_RELAY_CONTROL_INPUT,kind:'status'});
  if(v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&isArchiveCaseRelayChoiceNonce(v.nonce))
    return Object.freeze({type:ARCHIVE_CASE_RELAY_CONTROL_INPUT,kind:v.kind,nonce:v.nonce});
  return null;
}
export function readArchiveCaseRelayControlOutput(raw:unknown):ArchiveCaseRelayControlOutput|null{
  const v=parse(raw);if(!v||v.type!==ARCHIVE_CASE_RELAY_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','mode','nonce'])&&isMode(v.mode)&&isArchiveCaseRelayChoiceNonce(v.nonce))
    return Object.freeze({type:ARCHIVE_CASE_RELAY_CONTROL_OUTPUT,kind:v.kind,mode:v.mode,nonce:v.nonce});
  if(v.kind==='state'&&exact(v,['type','kind','state'])&&isArchiveCaseRelayControlState(v.state))
    return Object.freeze({type:ARCHIVE_CASE_RELAY_CONTROL_OUTPUT,kind:v.kind,state:v.state});
  return null;
}

/** Game grammar is independent of control. A request key is not a permit. */
export const ARCHIVE_RELAY_IN='r2-archive-case-relay-game-input@1' as const;
export const ARCHIVE_RELAY_OUT='r2-archive-case-relay-game-output@1' as const;
export const ARCHIVE_RELAY_OPS=Object.freeze([
  'open-roster','open-returns','read-roster','read-returns','file-lead','relay-start',
  'relay-read-north','relay-read-south','relay-isolate','relay-select-south','relay-end','relay-abort','relay-sign',
] as const);
export type ArchiveRelayOp=typeof ARCHIVE_RELAY_OPS[number];
export type ArchiveRelayDir='north'|'east'|'south'|'west';
export type ArchiveRelayRequest=Readonly<{op:ArchiveRelayOp;ref:string;attemptEpoch:string}>;
export type ArchiveRelayOffer=Readonly<{op:ArchiveRelayOp;key:string}>;
export type ArchiveRelaySample=readonly [boolean|null,boolean|null];
export type ArchiveRelayView=Readonly<{frame:number;x:number;y:number;seq:number;
  selected:'roster'|'returns'|null;roster:string|null;returns:string|null;lead:'roster'|'returns'|null;
  phase:'coupled'|'isolated'|'south'|'off'|'aborted'|'signed'|null;
  samples:readonly [ArchiveRelaySample,ArchiveRelaySample,ArchiveRelaySample]|null;complete:boolean;
  offers:readonly ArchiveRelayOffer[]}>;
export type ArchiveRelayReceipt=Readonly<ArchiveRelayRequest&{seq:number;frame:number;tick:number;site:string;
  observation:boolean|null;trialRef:string|null}>;
export type ArchiveRelayInput=Readonly<
  {type:typeof ARCHIVE_RELAY_IN;kind:'hello'}|
  {type:typeof ARCHIVE_RELAY_IN;kind:'view';seq:number}|
  {type:typeof ARCHIVE_RELAY_IN;kind:'move';seq:number;direction:ArchiveRelayDir}|
  {type:typeof ARCHIVE_RELAY_IN;kind:'act';seq:number;command:ArchiveRelayRequest;offer:string}|
  {type:typeof ARCHIVE_RELAY_IN;kind:'lookup';seq:number;command:ArchiveRelayRequest}>;
export type ArchiveRelayOutput=Readonly<
  {type:typeof ARCHIVE_RELAY_OUT;kind:'ready';scope:string;actor:string;attemptEpoch:string;map:string;view:ArchiveRelayView}|
  {type:typeof ARCHIVE_RELAY_OUT;kind:'view';seq:number;view:ArchiveRelayView}|
  {type:typeof ARCHIVE_RELAY_OUT;kind:'move';seq:number;result:'moved'|'blocked';view:ArchiveRelayView}|
  {type:typeof ARCHIVE_RELAY_OUT;kind:'result';seq:number;command:ArchiveRelayRequest;
    result:'committed'|'recorded'|'denied'|'uncertain'|'absent';receipt:ArchiveRelayReceipt|null;view:ArchiveRelayView|null}>;
const uuid=isArchiveCaseRelayChoiceNonce;
const scalarKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const hex64=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.exec(x)?.[0]===x;
export const archiveCaseRelayCounter=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const seq=(v:unknown):v is number=>archiveCaseRelayCounter(v)&&v<=0xffffffff;
const point=(v:unknown,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<max&&!Object.is(v,-0);
const paper=(v:unknown)=>v===null||(typeof v==='string'&&v.length>0&&v.length<=2048&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v));
const pageKey=(v:unknown)=>v===null||v==='roster'||v==='returns';
const lamp=(v:unknown)=>v===null||typeof v==='boolean';
const direction=(v:unknown)=>v==='north'||v==='east'||v==='south'||v==='west';
const operation=(v:unknown):v is ArchiveRelayOp=>typeof v==='string'&&(ARCHIVE_RELAY_OPS as readonly string[]).includes(v);
function request(v:unknown):v is ArchiveRelayRequest{
  return exact(v,['op','ref','attemptEpoch'])&&operation(v.op)&&uuid(v.ref)&&uuid(v.attemptEpoch)&&v.ref!==v.attemptEpoch;
}
export const equalArchiveRelayRequest=(a:ArchiveRelayRequest,b:ArchiveRelayRequest)=>
  a.op===b.op&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
function shapeView(v:unknown):v is ArchiveRelayView{
  return exact(v,['frame','x','y','seq','selected','roster','returns','lead','phase','samples','complete','offers'])&&
    seq(v.frame)&&point(v.x,64)&&point(v.y,40)&&seq(v.seq)&&pageKey(v.selected)&&pageKey(v.lead)&&
    paper(v.roster)&&paper(v.returns)&&(v.lead===null||(v.lead==='roster'?v.roster!==null:v.returns!==null))&&
    (v.phase===null||v.phase==='coupled'||v.phase==='isolated'||v.phase==='south'||v.phase==='off'||v.phase==='aborted'||v.phase==='signed')&&
    (v.phase===null?v.samples===null:Array.isArray(v.samples)&&v.samples.length===3&&
      v.samples.every(x=>Array.isArray(x)&&x.length===2&&x.every(lamp)))&&typeof v.complete==='boolean'&&
    (!v.complete||v.phase==='signed')&&Array.isArray(v.offers)&&v.offers.length<=ARCHIVE_RELAY_OPS.length&&
    v.offers.every(o=>exact(o,['op','key'])&&operation(o.op)&&uuid(o.key))&&
    new Set(v.offers.map((o:ArchiveRelayOffer)=>o.op)).size===v.offers.length;
}
function receipt(v:unknown,c:ArchiveRelayRequest):v is ArchiveRelayReceipt{
  return exact(v,['seq','op','ref','attemptEpoch','frame','tick','site','observation','trialRef'])&&
    v.op===c.op&&v.ref===c.ref&&v.attemptEpoch===c.attemptEpoch&&seq(v.seq)&&v.seq>0&&
    seq(v.frame)&&v.tick===v.frame&&scalarKey(v.site)&&lamp(v.observation)&&(v.trialRef===null||uuid(v.trialRef));
}
function gameParse(raw:unknown){
  if(typeof raw!=='string'||raw.length>16384)return null;
  try{const v:unknown=JSON.parse(raw);return v!==null&&typeof v==='object'&&!Array.isArray(v)&&JSON.stringify(v)===raw?
    v as Record<string,unknown>:null;}catch{return null;}
}
export function readArchiveRelayInput(raw:unknown):ArchiveRelayInput|null{
  const v=gameParse(raw);if(v?.type!==ARCHIVE_RELAY_IN)return null;
  if(v.kind==='hello')return exact(v,['type','kind'])?v as ArchiveRelayInput:null;
  if(!seq(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq'])||
     v.kind==='move'&&exact(v,['type','kind','seq','direction'])&&direction(v.direction)||
     v.kind==='act'&&exact(v,['type','kind','seq','command','offer'])&&request(v.command)&&uuid(v.offer)||
     v.kind==='lookup'&&exact(v,['type','kind','seq','command'])&&request(v.command))return v as ArchiveRelayInput;
  return null;
}
export function readArchiveRelayOutput(raw:unknown):ArchiveRelayOutput|null{
  const v=gameParse(raw);if(v?.type!==ARCHIVE_RELAY_OUT)return null;
  if(v.kind==='ready')return exact(v,['type','kind','scope','actor','attemptEpoch','map','view'])&&
    hex64(v.scope)&&scalarKey(v.actor)&&uuid(v.attemptEpoch)&&typeof v.map==='string'&&v.map.length===2560&&/^[01]+$/.test(v.map)&&shapeView(v.view)?v as ArchiveRelayOutput:null;
  if(!seq(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq','view'])&&shapeView(v.view)||
     v.kind==='move'&&exact(v,['type','kind','seq','result','view'])&&(v.result==='moved'||v.result==='blocked')&&shapeView(v.view))
    return v as ArchiveRelayOutput;
  if(v.kind!=='result'||!exact(v,['type','kind','seq','command','result','receipt','view'])||!request(v.command)||
    v.view!==null&&!shapeView(v.view))return null;
  if(v.result==='committed'||v.result==='recorded')return receipt(v.receipt,v.command)&&
    (v.view===null||v.receipt.seq<=v.view.seq&&v.receipt.frame<=v.view.frame)?v as ArchiveRelayOutput:null;
  return (v.result==='denied'||v.result==='uncertain'||v.result==='absent')&&v.receipt===null?v as ArchiveRelayOutput:null;
}
