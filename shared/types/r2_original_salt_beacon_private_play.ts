/** Owner-local, cold-resumable selection of the original Salt solo dials.
 * Importing this module selects no file, live owner, room, trip or writer.
 * These are wire shapes only. A parsed offer, coordinate, stage, archive or
 * result is not native authority; the bound server proves those separately. */
export const SALT_OWN_LOCAL_EDITION='salt-tide-own-beacon-dials-cold@1';
export const SALT_OWN_LOCAL_VISIT=0 as const; // Fixed local visit, not an arrival by transport.
export const SALT_OWN_MAP_VERSION='salt-tide-strait-beacon-story@1';
export const SALT_OWN_WIDTH=104, SALT_OWN_HEIGHT=72, SALT_OWN_ENGINE_SIZE=104;
export const SALT_OWN_PHONE_INPUT='r2-original-own-salt-beacon-input@1';
export const SALT_OWN_PHONE_OUTPUT='r2-original-own-salt-beacon-output@1';

const directions=['north','east','south','west'] as const;
const operations=[
  'accept-dials','read-closed-basin','read-dry-high-bank','prepare-dials',
  'send-ring-out','receive-island-ring','send-triangle-back','check-headland-reply',
  'read-outbound-original','read-island-original','file-beacon-log',
] as const;
const stages=['unknown','arrival','accepted','prepared','outbound','seen-island','reply','closed','filed'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;
const zero=Object.freeze([0,0] as const), closed=Object.freeze([3,2] as const);
const pairs=Object.freeze({
  arrival:zero, accepted:zero, prepared:zero,
  outbound:Object.freeze([1,0] as const),
  'seen-island':Object.freeze([1,1] as const),
  reply:Object.freeze([1,2] as const),
  closed, filed:closed,
});

// Exact author text for the two distinct original paper sources and T2
// conclusion. These constants constrain the decoder, not availability.
const day='节庆最后一轮';
const originals=Object.freeze({
  outbound:Object.freeze({
    source:'headland-outbound-register', version:'salt-original-outbound@1', day,
    text:'陆岬当班已发圆环哨，派送簿记：已发；截至本班结束，未接对向回令。',
  }),
  island:Object.freeze({
    source:'old-island-duty-counterfoil', version:'salt-island-counterfoil@1', day,
    text:'岛塔巡哨抄联：已看见圆环哨，旧回窗牌未允许应答。三角回令没有发送。',
  }),
});
const originalLog=Object.freeze({
  conclusion:'reply-window-denied' as const, key:'salt-tide-strait:independent-beacon-log' as const,
  notice:'两个独立本页都写着同一天。陆岬确实发哨，岛塔却等不到获准回哨的窗口。',
});

export type SaltOwnDirection=typeof directions[number];
export type SaltOwnOperation=typeof operations[number];
export type SaltOwnStage=typeof stages[number];
export type SaltOwnOutcome=typeof outcomes[number];
export type SaltOwnWork=Readonly<{op:SaltOwnOperation}>;
export type SaltOwnCommand=Readonly<SaltOwnWork&{ref:string}>;
export type SaltOwnOffer=Readonly<SaltOwnWork&{offer:string}>;
export type SaltOwnHold=Readonly<{command:SaltOwnCommand;attemptEpoch:string|null}>;
export type SaltOwnArchiveReading=Readonly<{source:string;version:string;day:string;text:string}>;
export type SaltOwnFiledLog=Readonly<{
  conclusion:'reply-window-denied';key:'salt-tide-strait:independent-beacon-log';notice:string;
}>;
export type SaltOwnShoreView=Readonly<{closedBasin:480|null;dryHighBank:boolean}>;
export type SaltOwnDialPair=readonly [0|1|2|3,0|1|2|3];
export type SaltOwnArchiveView=Readonly<{outbound:SaltOwnArchiveReading|null;island:SaltOwnArchiveReading|null}>;
export type SaltOwnPhoneView=Readonly<{
  frame:number;x:number;y:number;move:boolean;terrain:string;stage:SaltOwnStage;
  shore:SaltOwnShoreView;dials:SaltOwnDialPair|null;archives:SaltOwnArchiveView;filed:SaltOwnFiledLog|null;
  offers:readonly SaltOwnOffer[];held:SaltOwnHold|null;
}>;

type InputEnvelope=Readonly<{type:typeof SALT_OWN_PHONE_INPUT;epoch:string;seq:number}>;
export type SaltOwnPhoneInput=Readonly<
  {type:typeof SALT_OWN_PHONE_INPUT;kind:'hello'}|
  (InputEnvelope&(
    {kind:'view'}|{kind:'move';direction:SaltOwnDirection}|
    {kind:'act';command:SaltOwnCommand;offer:string}|
    {kind:'check';command:SaltOwnCommand;attemptEpoch:string|null}
  ))
>;
/** All bodies are paired at the envelope's current server-selected opaque
 * scope, actor and physical epoch. seq=0 means the initial hello only; later
 * output echoes the actual request seq. One result carries its own full view. */
type OutputEnvelope=Readonly<{
  type:typeof SALT_OWN_PHONE_OUTPUT;epoch:string;scope:string;actor:string;seq:number;
}>;
export type SaltOwnPhoneOutput=Readonly<OutputEnvelope&(
  {kind:'welcome';seq:0;view:SaltOwnPhoneView}|
  {kind:'view';view:SaltOwnPhoneView}|{kind:'wait'}|
  {kind:'result';ref:string;op:SaltOwnOperation;attemptEpoch:string|null;outcome:SaltOwnOutcome;view:SaltOwnPhoneView|null}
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
export const originalSaltPhoneRef=(x:unknown):x is string=>
  whole(x,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const originalSaltPhoneScope=(x:unknown):x is string=>whole(x,/^[0-9a-f]{64}$/);
export const originalSaltPhoneActor=(x:unknown):x is string=>whole(x,/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const epochSelector=(x:unknown):x is string|null=>x===null||originalSaltPhoneRef(x);

export function readOriginalSaltOwnCommand(x:unknown):SaltOwnCommand|null {
  const a=row(x);
  return a&&keys(a,['op','ref'])&&oneOf(a.op,operations)&&originalSaltPhoneRef(a.ref)?
    Object.freeze({op:a.op,ref:a.ref}):null;
}
export function equalOriginalSaltOwnCommand(a:SaltOwnCommand,b:SaltOwnCommand):boolean {
  return a.op===b.op&&a.ref===b.ref;
}
/** A request key is a comparison value, not admission or a receipt. */
export function originalSaltOwnRequest(c:SaltOwnCommand):string {
  return 'own-salt-beacon:'+c.op+':'+c.ref;
}
function json(raw:unknown,max:number):Row|null {
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try{return row(JSON.parse(raw));}catch{return null;}
}

export function readOriginalSaltPhoneInput(raw:unknown):SaltOwnPhoneInput|null {
  const a=json(raw,768);
  if(!a||a.type!==SALT_OWN_PHONE_INPUT)return null;
  if(a.kind==='hello'&&keys(a,['type','kind']))return Object.freeze({type:SALT_OWN_PHONE_INPUT,kind:'hello'});
  const base=['type','kind','epoch','seq'];
  if(!originalSaltPhoneRef(a.epoch)||!natural(a.seq,1))return null;
  const envelope={type:SALT_OWN_PHONE_INPUT,epoch:a.epoch,seq:a.seq} as const;
  if(a.kind==='view'&&keys(a,base))return Object.freeze({...envelope,kind:'view'});
  if(a.kind==='move'&&keys(a,[...base,'direction'])&&oneOf(a.direction,directions))
    return Object.freeze({...envelope,kind:'move',direction:a.direction});
  if(a.kind==='act'&&keys(a,[...base,'command','offer'])&&originalSaltPhoneRef(a.offer)){
    const command=readOriginalSaltOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'act',command,offer:a.offer});
  }
  // CHECK is a read-only query about the original op/ref. The optional old
  // epoch selects an exact proof, never an ACT or today's binding. In
  // particular, querying check-headland-reply cannot turn the headland dial.
  if(a.kind==='check'&&keys(a,[...base,'command','attemptEpoch'])&&epochSelector(a.attemptEpoch)){
    const command=readOriginalSaltOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'check',command,attemptEpoch:a.attemptEpoch});
  }
  return null;
}

function readArchive(x:unknown,slot:keyof typeof originals):SaltOwnArchiveReading|null {
  const a=row(x), expected=originals[slot];
  return a&&keys(a,['source','version','day','text'])&&a.source===expected.source&&a.version===expected.version&&
    a.day===expected.day&&a.text===expected.text?expected:null;
}
function readFiled(x:unknown):SaltOwnFiledLog|null {
  const a=row(x);
  return a&&keys(a,['conclusion','key','notice'])&&a.conclusion===originalLog.conclusion&&
    a.key===originalLog.key&&a.notice===originalLog.notice?originalLog:null;
}
function readHold(x:unknown):SaltOwnHold|null {
  const a=row(x);
  if(!a||!keys(a,['command','attemptEpoch'])||!epochSelector(a.attemptEpoch))return null;
  const command=readOriginalSaltOwnCommand(a.command);
  return command?Object.freeze({command,attemptEpoch:a.attemptEpoch}):null;
}
function fitsStage(op:SaltOwnOperation,stage:SaltOwnStage,shore:SaltOwnShoreView,archives:SaltOwnArchiveView):boolean {
  switch(stage){
    case 'arrival':return op==='accept-dials';
    case 'accepted':
      return op==='read-closed-basin'&&shore.closedBasin===null||
        op==='read-dry-high-bank'&&!shore.dryHighBank||
        op==='prepare-dials'&&shore.closedBasin===480&&shore.dryHighBank;
    case 'prepared':return op==='send-ring-out';
    case 'outbound':return op==='receive-island-ring';
    case 'seen-island':return op==='send-triangle-back';
    case 'reply':return op==='check-headland-reply';
    case 'closed':
      return op==='read-outbound-original'&&archives.outbound===null||
        op==='read-island-original'&&archives.island===null||
        op==='file-beacon-log'&&archives.outbound!==null&&archives.island!==null;
    default:return false;
  }
}
export function readOriginalSaltPhoneView(x:unknown):SaltOwnPhoneView|null {
  const a=row(x), shape=['frame','x','y','move','terrain','stage','shore','dials','archives','filed','offers','held'];
  if(!a||!keys(a,shape)||!natural(a.frame)||!pos(a.x,SALT_OWN_WIDTH)||!pos(a.y,SALT_OWN_HEIGHT)||
     typeof a.move!=='boolean'||!oneOf(a.stage,stages)||typeof a.terrain!=='string'||
     a.terrain.length!==SALT_OWN_WIDTH*SALT_OWN_HEIGHT||/[^RDW]/.test(a.terrain)||
     !Array.isArray(a.offers)||a.offers.length>2)return null;
  // This is a display-only grid: R exposed rock, D dry grade, W deep/wet.
  // A D glyph alone does not prove walking, current terrain or sufficient reach.
  if(a.move&&a.terrain[Math.floor(a.y)*SALT_OWN_WIDTH+Math.floor(a.x)]!=='D')return null;
  const s=row(a.shore), archivesRaw=row(a.archives);
  if(!s||!keys(s,['closedBasin','dryHighBank'])||(s.closedBasin!==null&&s.closedBasin!==480)||
     typeof s.dryHighBank!=='boolean'||!archivesRaw||!keys(archivesRaw,['outbound','island']))return null;
  const shore:SaltOwnShoreView=Object.freeze({closedBasin:s.closedBasin,dryHighBank:s.dryHighBank});
  const outbound=readArchive(archivesRaw.outbound,'outbound'),island=readArchive(archivesRaw.island,'island');
  const filed=readFiled(a.filed),held=readHold(a.held),stage=a.stage;
  if((archivesRaw.outbound!==null&&!outbound)||(archivesRaw.island!==null&&!island)||
     (a.filed!==null&&!filed)||(a.held!==null&&!held))return null;
  const archives=Object.freeze({outbound,island});
  if((stage==='unknown'||stage==='arrival')&&(shore.closedBasin!==null||shore.dryHighBank))return null;
  if(stage!=='unknown'&&stage!=='arrival'&&stage!=='accepted'&&
     (shore.closedBasin!==480||!shore.dryHighBank))return null;
  if(stage!=='closed'&&stage!=='filed'&&(outbound!==null||island!==null))return null;
  if(stage==='filed'?filed===null||outbound===null||island===null:filed!==null)return null;
  let dials:SaltOwnDialPair|null=null;
  if(stage==='unknown'){
    if(a.dials!==null)return null;
  }else{
    const pair=a.dials, expected=pairs[stage];
    if(!Array.isArray(pair)||pair.length!==2||pair[0]!==expected[0]||pair[1]!==expected[1])return null;
    dials=expected;
  }
  if((stage==='unknown'||held!==null)&&(a.move||a.offers.length!==0))return null;
  const offers:SaltOwnOffer[]=[],usedOps=new Set<SaltOwnOperation>(),usedOffers=new Set<string>();
  for(const x of a.offers){
    const o=row(x);
    if(!o||!keys(o,['op','offer'])||!oneOf(o.op,operations)||!originalSaltPhoneRef(o.offer)||
       !fitsStage(o.op,stage,shore,archives)||usedOps.has(o.op)||usedOffers.has(o.offer))return null;
    usedOps.add(o.op);usedOffers.add(o.offer);offers.push(Object.freeze({op:o.op,offer:o.offer}));
  }
  return Object.freeze({frame:a.frame,x:a.x,y:a.y,move:a.move,terrain:a.terrain,stage,shore,dials,archives,
    filed,offers:Object.freeze(offers),held});
}

/** A consistency veto only: no projection can establish an actual
 * operation receipt. The producer still proves the exact op/ref/attempt on
 * the actual same owner, native root and current authenticated physical link. */
function resultHasFact(view:SaltOwnPhoneView,op:SaltOwnOperation):boolean {
  const order=stages.indexOf(view.stage);
  switch(op){
    case 'accept-dials':return order>=stages.indexOf('accepted');
    case 'read-closed-basin':return view.shore.closedBasin===480;
    case 'read-dry-high-bank':return view.shore.dryHighBank;
    case 'prepare-dials':return order>=stages.indexOf('prepared');
    case 'send-ring-out':return order>=stages.indexOf('outbound');
    case 'receive-island-ring':return order>=stages.indexOf('seen-island');
    case 'send-triangle-back':return order>=stages.indexOf('reply');
    case 'check-headland-reply':return order>=stages.indexOf('closed');
    case 'read-outbound-original':return view.archives.outbound!==null;
    case 'read-island-original':return view.archives.island!==null;
    case 'file-beacon-log':return view.stage==='filed'&&view.filed!==null;
  }
}

export function readOriginalSaltPhoneOutput(raw:unknown):SaltOwnPhoneOutput|null {
  const a=json(raw,32768),base=['type','kind','epoch','scope','actor','seq'];
  if(!a||a.type!==SALT_OWN_PHONE_OUTPUT||!originalSaltPhoneRef(a.epoch)||!originalSaltPhoneScope(a.scope)||
    !originalSaltPhoneActor(a.actor)||!natural(a.seq))return null;
  const envelope={type:SALT_OWN_PHONE_OUTPUT,epoch:a.epoch,scope:a.scope,actor:a.actor,seq:a.seq} as const;
  if(a.kind==='wait'&&keys(a,base))return Object.freeze({...envelope,kind:'wait'});
  if(a.kind==='welcome'&&a.seq===0&&keys(a,[...base,'view'])){
    const view=readOriginalSaltPhoneView(a.view);
    if(view)return Object.freeze({...envelope,seq:0 as const,kind:'welcome',view});
  }
  if(a.seq===0)return null;
  if(a.kind==='view'&&keys(a,[...base,'view'])){
    const view=readOriginalSaltPhoneView(a.view);
    if(view)return Object.freeze({...envelope,kind:'view',view});
  }
  if(a.kind==='result'&&keys(a,[...base,'ref','op','attemptEpoch','outcome','view'])&&
     originalSaltPhoneRef(a.ref)&&oneOf(a.op,operations)&&epochSelector(a.attemptEpoch)&&oneOf(a.outcome,outcomes)){
    const view=readOriginalSaltPhoneView(a.view);
    if(a.view!==null&&!view)return null;
    if(a.outcome==='unconfirmed'){
      if(view&&(view.held===null||!equalOriginalSaltOwnCommand(view.held.command,{ref:a.ref,op:a.op})||
        a.attemptEpoch!==view.held.attemptEpoch))return null;
    }else if(!view||view.held!==null||view.stage==='unknown'||
        (a.outcome==='not-run'?a.attemptEpoch===null:!resultHasFact(view,a.op))||
        (a.outcome==='committed'&&a.attemptEpoch!==a.epoch))return null;
    return Object.freeze({...envelope,kind:'result',ref:a.ref,op:a.op,attemptEpoch:a.attemptEpoch,outcome:a.outcome,view});
  }
  return null;
}
