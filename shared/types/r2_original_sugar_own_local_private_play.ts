/** Separate Sugar @1 text wire. A wire value is never a native grant. */
export const SUGAR_OWN_LOCAL_GAME_FORMAT='sugar-own-local-dry-custody-v1' as const;
export const SUGAR_OWN_LOCAL_GAME_IN='r2-sugar-own-local@1:in' as const;
export const SUGAR_OWN_LOCAL_GAME_OUT='r2-sugar-own-local@1:out' as const;
export const SUGAR_OWN_LOCAL_ACTIONS=Object.freeze([
  'read-low-marker','read-low-gauge','read-north-gauge','file-survey',
  'gather-nw','gather-sw','gather-ne','gather-se','mill','bake','choose-north','choose-south',
  'park','retrieve','sign-dry','withdraw-sign','receive',
] as const);
export type SugarOwnLocalAction=(typeof SUGAR_OWN_LOCAL_ACTIONS)[number];
// Original native grain ordering and file-scope shape: values only, never authority.
export type SugarGrain='gather-nw'|'gather-sw'|'gather-ne'|'gather-se';
export type SugarLocalScope=Readonly<{worldSaveId:string;saveEpoch:string;ownerId:string;
  installation:string;roomId:string;terrainEpochRef:string}>;
export const SUGAR_GRAIN_ACTIONS=Object.freeze(['gather-nw','gather-sw','gather-ne','gather-se'] as const);
export function sugarGrainIndex(v:SugarGrain):0|1|2|3{return SUGAR_GRAIN_ACTIONS.indexOf(v) as 0|1|2|3;}
export const isSugarOwnLocalAction=(x:unknown):x is SugarOwnLocalAction=>
  typeof x==='string'&&(SUGAR_OWN_LOCAL_ACTIONS as readonly string[]).includes(x);
export const SUGAR_DIRECTIONS=Object.freeze(['north','east','south','west'] as const);
export type SugarDirection=(typeof SUGAR_DIRECTIONS)[number];
const isDirection=(x:unknown):x is SugarDirection=>typeof x==='string'&&(SUGAR_DIRECTIONS as readonly string[]).includes(x);
export const sugarRef=(x:unknown):x is string=>typeof x==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
export const sugarDigest=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.exec(x)?.[0]===x;
const actor=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const frame=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const coord=(x:unknown,limit:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&!Object.is(x,-0)&&x<limit;
function bag(x:unknown,keys:readonly string[]):x is Record<string,unknown>{
  return !!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&
    Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
}
function from(raw:string):unknown{
  if(typeof raw!=='string'||raw.length<2||raw.length>16384)return null;
  try{
    const x:unknown=JSON.parse(raw);
    return JSON.stringify(x)===raw?x:null;
  }catch{return null;}
}

export type SugarOwnLocalAttempt=Readonly<{op:SugarOwnLocalAction;ref:string;attemptEpoch:string}>;
function attempt(x:unknown):x is SugarOwnLocalAttempt{
  return bag(x,['op','ref','attemptEpoch'])&&isSugarOwnLocalAction(x.op)&&sugarRef(x.ref)&&sugarRef(x.attemptEpoch)&&x.ref!==x.attemptEpoch;
}
type Seq=Readonly<{type:typeof SUGAR_OWN_LOCAL_GAME_IN;seq:number}>;
export type SugarOwnLocalInput=
  Readonly<{type:typeof SUGAR_OWN_LOCAL_GAME_IN;kind:'hello'}>|
  (Seq&Readonly<{kind:'refresh'|'wait'}>)|
  (Seq&Readonly<{kind:'move';dir:SugarDirection}>)|
  (Seq&Readonly<{kind:'act';offer:string;attempt:SugarOwnLocalAttempt}>)|
  (Seq&Readonly<{kind:'check';attempt:SugarOwnLocalAttempt}>);
const inBase=['type','kind','seq'] as const;
export function readSugarOwnLocalInput(raw:string):SugarOwnLocalInput|null{
  const x=from(raw);
  if(!x||typeof x!=='object'||!Object.hasOwn(x,'type')||!Object.hasOwn(x,'kind'))return null;
  const k=x as {type:unknown;kind:unknown;seq?:unknown};
  if(k.type!==SUGAR_OWN_LOCAL_GAME_IN)return null;
  if(k.kind==='hello')return bag(x,['type','kind'])?x as SugarOwnLocalInput:null;
  if(!frame(k.seq)||k.seq===0)return null;
  if(k.kind==='refresh'||k.kind==='wait')return bag(x,inBase)?x as SugarOwnLocalInput:null;
  if(k.kind==='move')return bag(x,[...inBase,'dir'])&&isDirection(x.dir)?x as SugarOwnLocalInput:null;
  if(k.kind==='act')return bag(x,[...inBase,'offer','attempt'])&&sugarRef(x.offer)&&attempt(x.attempt)&&
    x.offer!==x.attempt.ref&&x.offer!==x.attempt.attemptEpoch?x as SugarOwnLocalInput:null;
  if(k.kind==='check')return bag(x,[...inBase,'attempt'])&&attempt(x.attempt)?x as SugarOwnLocalInput:null;
  return null;
}

export type SugarOwnLocalReceipt=Readonly<{action:SugarOwnLocalAction;ref:string;attemptEpoch:string;seq:number;frame:number;digest:string}>;
const receiptKey=['action','ref','attemptEpoch','seq','frame','digest'] as const;
export function readSugarOwnLocalPublicReceipt(x:unknown):SugarOwnLocalReceipt|null{
  return bag(x,receiptKey)&&isSugarOwnLocalAction(x.action)&&sugarRef(x.ref)&&sugarRef(x.attemptEpoch)&&x.ref!==x.attemptEpoch&&
    frame(x.seq)&&x.seq>0&&frame(x.frame)&&sugarDigest(x.digest)?x as SugarOwnLocalReceipt:null;
}
export type SugarOwnLocalProgress=Readonly<{
  seq:number;digest:string;marker:boolean;low:number|null;north:number|null;survey:boolean;
  harvest:readonly (0|1|2|3)[];mills:0|1|2;baked:boolean;route:'north'|'south'|null;
  held:'empty'|'bag'|'north'|'south'|'receiving';signed:boolean;received:boolean;
  bag:readonly [number,number,number];condition:Readonly<{frame:number;spent:number;wet:boolean}>|null;
}>;
const proKeys=['seq','digest','marker','low','north','survey','harvest','mills','baked','route','held',
  'signed','received','bag','condition'] as const;
function progress(x:unknown):x is SugarOwnLocalProgress{
  return bag(x,proKeys)&&frame(x.seq)&&sugarDigest(x.digest)&&
    [x.marker,x.survey,x.baked,x.signed,x.received].every(v=>typeof v==='boolean')&&
    [x.low,x.north].every(v=>v===null||whole(v)&&v<=65535)&&Array.isArray(x.harvest)&&x.harvest.length<=4&&
    new Set(x.harvest).size===x.harvest.length&&x.harvest.every(k=>k===0||k===1||k===2||k===3)&&
    (x.mills===0||x.mills===1||x.mills===2)&&(x.route===null||x.route==='north'||x.route==='south')&&
    typeof x.held==='string'&&['empty','bag','north','south','receiving'].includes(x.held)&&
    Array.isArray(x.bag)&&x.bag.length===3&&x.bag.every((v,i)=>whole(v)&&v<=[4,2,1][i])&&
    (x.condition===null||bag(x.condition,['frame','spent','wet'])&&frame(x.condition.frame)&&
      whole(x.condition.spent)&&typeof x.condition.wet==='boolean');
}
export type SugarOwnLocalOffer=Readonly<{op:SugarOwnLocalAction;offer:string}>;
export type SugarOwnLocalView=Readonly<{
  x:number;y:number;frame:number;dir:number;hp:number;move:boolean;chapter:SugarOwnLocalProgress;
  offers:readonly SugarOwnLocalOffer[];held:SugarOwnLocalAttempt|null;
}>;
function view(x:unknown):x is SugarOwnLocalView {
  return bag(x,['x','y','frame','dir','hp','move','chapter','offers','held'])&&coord(x.x,88)&&coord(x.y,64)&&
    frame(x.frame)&&whole(x.dir)&&x.dir<=3&&whole(x.hp)&&x.hp>0&&typeof x.move==='boolean'&&progress(x.chapter)&&
    Array.isArray(x.offers)&&x.offers.length<=SUGAR_OWN_LOCAL_ACTIONS.length&&
    x.offers.every(o=>bag(o,['op','offer'])&&isSugarOwnLocalAction(o.op)&&sugarRef(o.offer))&&
    new Set(x.offers.map(o=>o.op)).size===x.offers.length&&new Set(x.offers.map(o=>o.offer)).size===x.offers.length&&
    (x.held===null||attempt(x.held)&&x.move===false&&x.offers.length===0);
}
type Envelope=Readonly<{type:typeof SUGAR_OWN_LOCAL_GAME_OUT;scope:string;actor:string;epoch:string;seq:number}>;
export type SugarOwnLocalOutput=Envelope&(
  Readonly<{kind:'welcome'|'view';view:SugarOwnLocalView}>|
  Readonly<{kind:'result';status:'committed'|'historical'|'not-run'|'unknown';attempt:SugarOwnLocalAttempt;receipt:SugarOwnLocalReceipt|null}>|
  Readonly<{kind:'held'}>);
const outBase=['type','scope','actor','epoch','seq','kind'] as const;
export function readSugarOwnLocalOutput(raw:string):SugarOwnLocalOutput|null{
  const x=from(raw);
  if(!x||typeof x!=='object')return null;
  const y=x as Partial<Record<typeof outBase[number],unknown>>;
  if(y.type!==SUGAR_OWN_LOCAL_GAME_OUT||!sugarDigest(y.scope)||!actor(y.actor)||!sugarRef(y.epoch)||!frame(y.seq))return null;
  if(y.kind==='held')return bag(x,outBase)?x as SugarOwnLocalOutput:null;
  if(y.kind==='welcome'||y.kind==='view')
    return bag(x,[...outBase,'view'])&&view(x.view)&&(y.kind!=='welcome'||y.seq===0)?x as SugarOwnLocalOutput:null;
  if(y.kind!=='result'||!bag(x,[...outBase,'status','attempt','receipt'])||!attempt(x.attempt))return null;
  if((x.status==='committed'||x.status==='not-run')&&x.attempt.attemptEpoch!==y.epoch)return null;
  const a=x.attempt;
  if(x.status==='unknown'||x.status==='not-run')return x.receipt===null?x as SugarOwnLocalOutput:null;
  const r=readSugarOwnLocalPublicReceipt(x.receipt);
  return (x.status==='committed'||x.status==='historical')&&r&&r.action===a.op&&r.ref===a.ref&&r.attemptEpoch===a.attemptEpoch?
    x as SugarOwnLocalOutput:null;
}

/** Exact wire for the selected private Sugar @1 operator control, not the
 * game protocol and not a permission to create/reopen a database. No caller
 * actor, path, format, installation, session or grant enters these messages.
 * An actual native peer/current owner and the lexical selected-choice nonce
 * are checked by the operator composition before any physical file I/O. */
export const SUGAR_OWN_LOCAL_CONTROL_INPUT='r2-sugar-own-local-private-control-input@1' as const;
export const SUGAR_OWN_LOCAL_CONTROL_OUTPUT='r2-sugar-own-local-private-control-output@1' as const;
export type SugarOwnLocalControlMode='create'|'reopen';
export type SugarOwnLocalControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type SugarOwnLocalControlInput=Readonly<
  {type:typeof SUGAR_OWN_LOCAL_CONTROL_INPUT;kind:'hello'}|
  {type:typeof SUGAR_OWN_LOCAL_CONTROL_INPUT;kind:'status'}|
  {type:typeof SUGAR_OWN_LOCAL_CONTROL_INPUT;kind:'confirm';nonce:string}
>;
export type SugarOwnLocalControlOutput=Readonly<
  {type:typeof SUGAR_OWN_LOCAL_CONTROL_OUTPUT;kind:'choice';mode:SugarOwnLocalControlMode;nonce:string}|
  {type:typeof SUGAR_OWN_LOCAL_CONTROL_OUTPUT;kind:'state';state:SugarOwnLocalControlState}
>;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const noncePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isSugarOwnLocalChoiceNonce=(v:unknown):v is string=>
  typeof v==='string'&&noncePattern.exec(v)?.[0]===v;
const isMode=(v:unknown):v is SugarOwnLocalControlMode=>v==='create'||v==='reopen';
export const isSugarOwnLocalControlState=(v:unknown):v is SugarOwnLocalControlState=>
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
export function readSugarOwnLocalControlInput(raw:unknown):SugarOwnLocalControlInput|null{
  const v=parse(raw);if(!v||v.type!==SUGAR_OWN_LOCAL_CONTROL_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))
    return Object.freeze({type:SUGAR_OWN_LOCAL_CONTROL_INPUT,kind:'hello'});
  if(v.kind==='status'&&exact(v,['type','kind']))
    return Object.freeze({type:SUGAR_OWN_LOCAL_CONTROL_INPUT,kind:'status'});
  if(v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&isSugarOwnLocalChoiceNonce(v.nonce))
    return Object.freeze({type:SUGAR_OWN_LOCAL_CONTROL_INPUT,kind:v.kind,nonce:v.nonce});
  return null;
}
export function readSugarOwnLocalControlOutput(raw:unknown):SugarOwnLocalControlOutput|null{
  const v=parse(raw);if(!v||v.type!==SUGAR_OWN_LOCAL_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','mode','nonce'])&&isMode(v.mode)&&isSugarOwnLocalChoiceNonce(v.nonce))
    return Object.freeze({type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:v.kind,mode:v.mode,nonce:v.nonce});
  if(v.kind==='state'&&exact(v,['type','kind','state'])&&isSugarOwnLocalControlState(v.state))
    return Object.freeze({type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:v.kind,state:v.state});
  return null;
}
