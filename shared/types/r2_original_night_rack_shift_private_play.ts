/** Presentation-only wire for the selected owner's original Night Kiln
 * rack/shift story. This leaf does not select a file, resolve an owner,
 * authorize a move or write a row. A shaped value is not native proof. */
export const NIGHT_OWN_LOCAL_EDITION='night-kiln-own-rack-shift-cold@1';
export const NIGHT_OWN_LOCAL_VISIT=0 as const;
export const NIGHT_OWN_MAP_VERSION='night-kiln-shift-story@1';
export const NIGHT_OWN_WIDTH=96, NIGHT_OWN_HEIGHT=64, NIGHT_OWN_ENGINE_SIZE=96;
export const NIGHT_OWN_ROUTE_PREFIX='/r2/night-rack-shift/';
export const NIGHT_OWN_ROOM_PREFIX='r2:night-rack-shift-own:';
export const NIGHT_OWN_PHONE_INPUT='r2-original-own-night-rack-shift-input@1';
export const NIGHT_OWN_PHONE_OUTPUT='r2-original-own-night-rack-shift-output@1';
export const NIGHT_OWN_STORY_KEY='night-kiln:shift-story-rehearsal';

const directions=['north','east','south','west'] as const;
const operations=[
  'accept-rack','inspect-dark-socket','inspect-well-signs','take-crate','mark-crate',
  'deliver-crate','confirm-return','read-manual','read-handoff','file-story',
] as const;
const tail:readonly NightOwnOperation[]=[
  'take-crate','mark-crate','deliver-crate','confirm-return','read-manual','read-handoff','file-story',
];
const answers=['confirm-return-first','ring-together'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;
const stages=['notice','trace','pick-up','safe-shift','return-to-well','compare-records','file-own-copy','filed'] as const;

export type NightOwnDirection=typeof directions[number];
export type NightOwnOperation=typeof operations[number];
export type NightOwnAnswer=typeof answers[number];
export type NightOwnOutcome=typeof outcomes[number];
export type NightOwnStage='unknown'|typeof stages[number];
export type NightOwnCrateState='stock'|'held'|'checked'|'rack';
export type NightOwnCommand=Readonly<
  {op:'file-story';ref:string;answer:NightOwnAnswer}|
  {op:Exclude<NightOwnOperation,'file-story'>;ref:string}
>;
export type NightOwnOffer=Readonly<{op:NightOwnOperation;offer:string}>;
export type NightOwnHold=Readonly<{command:NightOwnCommand;attemptEpoch:string|null}>;
export type NightOwnReceipt=Readonly<{op:NightOwnOperation;ref:string;attemptEpoch:string}>;
export type NightOwnKnownProgress=Readonly<{
  stage:Exclude<NightOwnStage,'unknown'>;crateState:NightOwnCrateState;
  receipts:readonly NightOwnReceipt[];
}>;
export type NightOwnUnknownProgress=Readonly<{
  stage:'unknown';crateState:null;receipts:readonly [];
}>;
export type NightOwnProgress=NightOwnKnownProgress|NightOwnUnknownProgress;
export type NightOwnPhoneView=Readonly<NightOwnProgress&{
  frame:number;x:number;y:number;move:boolean;terrain:string;notice:boolean;
  offers:readonly NightOwnOffer[];held:NightOwnHold|null;
}>;
export const ORIGINAL_NIGHT_OWN_UNKNOWN_PROGRESS:NightOwnUnknownProgress=Object.freeze({
  stage:'unknown',crateState:null,receipts:Object.freeze([] as const),
});

type InputEnvelope=Readonly<{type:typeof NIGHT_OWN_PHONE_INPUT;epoch:string;seq:number}>;
export type NightOwnPhoneInput=Readonly<
  {type:typeof NIGHT_OWN_PHONE_INPUT;kind:'hello'}|
  (InputEnvelope&(
    {kind:'view'}|{kind:'move';direction:NightOwnDirection}|
    {kind:'act';command:NightOwnCommand;offer:string}|
    {kind:'check';command:NightOwnCommand;attemptEpoch:string|null}
  ))
>;
/** scope belongs to this real selected owner/file, epoch to one physical
 * connection; seq=0 pairs HELLO only. These are correlation fields. */
type OutputEnvelope=Readonly<{
  type:typeof NIGHT_OWN_PHONE_OUTPUT;epoch:string;scope:string;actor:string;seq:number;
}>;
export type NightOwnPhoneOutput=Readonly<OutputEnvelope&(
  {kind:'welcome';seq:0;view:NightOwnPhoneView}|
  {kind:'view';view:NightOwnPhoneView}|{kind:'wait'}|
  {kind:'result';command:NightOwnCommand;attemptEpoch:string|null;outcome:NightOwnOutcome;view:NightOwnPhoneView|null}
)>;

type Row=Record<string,unknown>;
function row(x:unknown):Row|null {
  return x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype?x as Row:null;
}
/** A direct helper does not accept accessors, hidden/symbol keys, class
 * instances, sparse arrays or extra fields. Take actual own data values. */
function shape(x:unknown,expected:readonly string[]):Row|null {
  try {
    const a=row(x);
    if(!a||Reflect.ownKeys(a).length!==expected.length)return null;
    const out:Row=Object.create(null);
    for(const k of expected){
      const d=Object.getOwnPropertyDescriptor(a,k);
      if(d===undefined||!d.enumerable||!Object.hasOwn(d,'value'))return null;
      out[k]=d.value;
    }
    return out;
  }catch{return null;}
}
function list(x:unknown,max:number):unknown[]|null {
  try {
    if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype)return null;
    const d=Object.getOwnPropertyDescriptor(x,'length'), n:unknown=d?.value;
    if(!natural(n)||n>max||Reflect.ownKeys(x).length!==n+1)return null;
    const out:unknown[]=[];
    for(let i=0;i<n;i++){
      const entry=Object.getOwnPropertyDescriptor(x,String(i));
      if(!entry?.enumerable||!Object.hasOwn(entry,'value'))return null;
      out.push(entry.value);
    }
    return out;
  }catch{return null;}
}
function oneOf<T extends string>(x:unknown,values:readonly T[]):x is T {
  return typeof x==='string'&&(values as readonly string[]).includes(x);
}
function whole(x:unknown,pattern:RegExp):x is string {
  return typeof x==='string'&&pattern.exec(x)?.[0]===x;
}
const natural=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const position=(x:unknown,max:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<max;
const uint32=(x:unknown):x is number=>natural(x)&&x<=0xffff_ffff;
export const originalNightPhoneRef=(x:unknown):x is string=>
  whole(x,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const originalNightPhoneScope=(x:unknown):x is string=>whole(x,/^[0-9a-f]{64}$/);
export const originalNightPhoneActor=(x:unknown):x is string=>whole(x,/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const epochSelector=(x:unknown):x is string|null=>x===null||originalNightPhoneRef(x);

export function readOriginalNightOwnCommand(x:unknown):NightOwnCommand|null {
  const withAnswer=shape(x,['op','ref','answer']);
  if(withAnswer){
    const {op,ref,answer}=withAnswer;
    return op==='file-story'&&originalNightPhoneRef(ref)&&oneOf(answer,answers)?
      Object.freeze({op,ref,answer}):null;
  }
  const a=shape(x,['op','ref']);
  if(!a)return null;
  const {op,ref}=a;
  return oneOf(op,operations)&&op!=='file-story'&&originalNightPhoneRef(ref)?Object.freeze({op,ref}):null;
}
export function equalOriginalNightOwnCommand(a:NightOwnCommand,b:NightOwnCommand):boolean {
  return a.op===b.op&&a.ref===b.ref&&('answer' in a?('answer' in b&&a.answer===b.answer):!('answer' in b));
}
/** A by-value lookup key, not a lease or permission. */
export function originalNightOwnRequest(c:NightOwnCommand):string {
  return 'own-night-rack-shift:'+c.op+':'+c.ref+('answer' in c?':'+c.answer:'');
}
function json(raw:unknown,max:number):Row|null {
  if(typeof raw!=='string'||raw.length===0||raw.length>max)return null;
  try {
    const decoded:unknown=JSON.parse(raw);
    // Dedicated producers use JSON.stringify. Reject ambiguous or alternate
    // encodings (including duplicate fields) before reading the message.
    return JSON.stringify(decoded)===raw?row(decoded):null;
  }catch{return null;}
}
export function readOriginalNightPhoneInput(raw:unknown):NightOwnPhoneInput|null {
  const a=json(raw,768);
  if(!a||a.type!==NIGHT_OWN_PHONE_INPUT)return null;
  if(a.kind==='hello'&&shape(a,['type','kind']))return Object.freeze({type:NIGHT_OWN_PHONE_INPUT,kind:'hello'});
  const base=['type','kind','epoch','seq'];
  if(!originalNightPhoneRef(a.epoch)||!natural(a.seq,1))return null;
  const envelope={type:NIGHT_OWN_PHONE_INPUT,epoch:a.epoch,seq:a.seq} as const;
  if(a.kind==='view'&&shape(a,base))return Object.freeze({...envelope,kind:'view'});
  if(a.kind==='move'&&shape(a,[...base,'direction'])&&oneOf(a.direction,directions))
    return Object.freeze({...envelope,kind:'move',direction:a.direction});
  if(a.kind==='act'&&shape(a,[...base,'command','offer'])&&originalNightPhoneRef(a.offer)){
    const command=readOriginalNightOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'act',command,offer:a.offer});
  }
  if(a.kind==='check'&&shape(a,[...base,'command','attemptEpoch'])&&epochSelector(a.attemptEpoch)){
    const command=readOriginalNightOwnCommand(a.command);
    if(command)return Object.freeze({...envelope,kind:'check',command,attemptEpoch:a.attemptEpoch});
  }
  return null;
}

function readReceipt(x:unknown):NightOwnReceipt|null {
  const a=shape(x,['op','ref','attemptEpoch']);
  if(!a)return null;
  const {op,ref,attemptEpoch}=a;
  return oneOf(op,operations)&&originalNightPhoneRef(ref)&&originalNightPhoneRef(attemptEpoch)?
    Object.freeze({op,ref,attemptEpoch}):null;
}
function prep(op:NightOwnOperation|undefined):boolean {
  return op==='inspect-dark-socket'||op==='inspect-well-signs';
}
function nextOperation(rows:readonly NightOwnReceipt[],op:NightOwnOperation):boolean {
  const i=rows.length;
  if(i===0)return op==='accept-rack';
  if(i===1)return prep(op);
  if(i===2)return prep(op)&&op!==rows[1]?.op;
  return tail[i-3]===op;
}
const progressByLength:readonly Readonly<[Exclude<NightOwnStage,'unknown'>,NightOwnCrateState]>[]=[
  ['notice','stock'],['trace','stock'],['trace','stock'],['pick-up','stock'],
  ['safe-shift','held'],['safe-shift','checked'],['return-to-well','rack'],
  ['compare-records','rack'],['compare-records','rack'],['file-own-copy','rack'],['filed','rack'],
];
/** Only project positive lower-layer rows. An invalid input is not evidence
 * of a blank file or of an action that did not run. Both own prep reads can
 * be interleaved; every subsequent entry is the sole next original action. */
export function projectOriginalNightOwnProgress(x:unknown):NightOwnKnownProgress|null {
  const inputs=list(x,operations.length);
  if(inputs===null)return null;
  const receipts:NightOwnReceipt[]=[], used=new Set<string>();
  for(const input of inputs){
    const receipt=readReceipt(input);
    if(!receipt||used.has(receipt.ref)||!nextOperation(receipts,receipt.op))return null;
    used.add(receipt.ref);
    receipts.push(receipt);
  }
  const projected=progressByLength[receipts.length];
  return projected===undefined?null:Object.freeze({
    stage:projected[0],crateState:projected[1],receipts:Object.freeze(receipts),
  });
}
const progressKeys=['stage','crateState','receipts'] as const;
function decodeProgress(a:Row):NightOwnProgress|null {
  if(a.stage==='unknown'){
    const inputs=list(a.receipts,0);
    return inputs!==null&&a.crateState===null?ORIGINAL_NIGHT_OWN_UNKNOWN_PROGRESS:null;
  }
  const p=projectOriginalNightOwnProgress(a.receipts);
  return p&&p.stage===a.stage&&p.crateState===a.crateState?p:null;
}
export function readOriginalNightOwnProgress(x:unknown):NightOwnProgress|null {
  const a=shape(x,progressKeys);
  return a?decodeProgress(a):null;
}
export function originalNightOwnOperationOpen(p:NightOwnProgress,op:NightOwnOperation):boolean {
  return p.stage!=='unknown'&&nextOperation(p.receipts,op);
}
function readHold(x:unknown):NightOwnHold|null {
  const a=shape(x,['command','attemptEpoch']);
  if(!a||!epochSelector(a.attemptEpoch))return null;
  const command=readOriginalNightOwnCommand(a.command);
  return command?Object.freeze({command,attemptEpoch:a.attemptEpoch}):null;
}

/** Presentation vetoes use the original marker centers. A passed distance
 * is not a whole-body footing, line-of-sight, tile, file or action proof. */
const contact=(x:number,y:number,cx:number,cy:number,reach=2.4)=>Math.hypot(x-cx,y-cy)<=reach;
const loan=(x:number,y:number)=>contact(x,y,24.5,27.5);
const well=(x:number,y:number)=>contact(x,y,39.5,12.5)&&contact(x,y,37.5,14.5);
function originalOfferNear(op:NightOwnOperation,x:number,y:number,notice:boolean):boolean {
  switch(op){
    case 'accept-rack':return notice&&loan(x,y);
    case 'inspect-dark-socket':return contact(x,y,41.5,30.5)&&contact(x,y,41.5,32.5);
    case 'inspect-well-signs':case 'confirm-return':return well(x,y);
    case 'take-crate':return loan(x,y)&&contact(x,y,24.5,29.5);
    case 'mark-crate':return contact(x,y,43.5,32.5);
    case 'deliver-crate':
      return well(x,y)&&contact(x,y,36.5,12.5,2.5)&&Math.hypot(x-36.5,y-12.5)>=.85;
    case 'read-manual':return contact(x,y,67.5,22.5,1.7);
    case 'read-handoff':case 'file-story':return contact(x,y,71.5,24.5,1.7);
  }
}
const terrainAt=(t:string,x:number,y:number)=>t[y*NIGHT_OWN_WIDTH+x];
export function readOriginalNightPhoneView(x:unknown):NightOwnPhoneView|null {
  const a=shape(x,['frame','x','y','move','terrain','notice',...progressKeys,'offers','held']);
  if(!a||!uint32(a.frame)||!position(a.x,NIGHT_OWN_WIDTH)||!position(a.y,NIGHT_OWN_HEIGHT)||
    typeof a.move!=='boolean'||typeof a.notice!=='boolean'||typeof a.terrain!=='string'||
    a.terrain.length!==NIGHT_OWN_WIDTH*NIGHT_OWN_HEIGHT||/[^RD]/.test(a.terrain))return null;
  const offersInput=list(a.offers,1),p=decodeProgress(a),held=readHold(a.held);
  if(offersInput===null||!p||(a.held!==null&&!held)||(p.stage==='unknown'&&!held)||
    (held!==null&&(a.move||a.notice||offersInput.length>0)))return null;
  // R/D is static authored dry floor, not collision or crate state. The
  // two movable-prop pads remain authored D even when an actual prop exists.
  if(terrainAt(a.terrain,24,29)!=='D'||terrainAt(a.terrain,36,12)!=='D'||
    ((a.move||a.notice||offersInput.length>0)&&terrainAt(a.terrain,Math.floor(a.x),Math.floor(a.y))!=='D')||
    (a.notice&&!loan(a.x,a.y)))return null;
  const offers:NightOwnOffer[]=[];
  for(const entry of offersInput){
    const o=shape(entry,['op','offer']);
    if(!o||!oneOf(o.op,operations)||!originalNightPhoneRef(o.offer)||
      !originalNightOwnOperationOpen(p,o.op)||!originalOfferNear(o.op,a.x,a.y,a.notice))return null;
    offers.push(Object.freeze({op:o.op,offer:o.offer}));
  }
  return Object.freeze({frame:a.frame,x:a.x,y:a.y,move:a.move,terrain:a.terrain,notice:a.notice,...p,
    offers:Object.freeze(offers),held});
}

const sameReceipt=(a:NightOwnReceipt,b:NightOwnReceipt|undefined):boolean=>
  b!==undefined&&a.op===b.op&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
export function equalOriginalNightOwnProgress(a:NightOwnProgress,b:NightOwnProgress):boolean {
  return a.stage===b.stage&&a.crateState===b.crateState&&a.receipts.length===b.receipts.length&&
    a.receipts.every((r,i)=>sameReceipt(r,b.receipts[i]));
}
export function originalNightOwnProgressExtends(before:NightOwnProgress,after:NightOwnProgress):boolean {
  if(before.stage==='unknown'||after.stage==='unknown')return equalOriginalNightOwnProgress(before,after);
  return before.receipts.length<=after.receipts.length&&before.receipts.every((r,i)=>sameReceipt(r,after.receipts[i]));
}
const exactAnswer=(c:NightOwnCommand):boolean=>c.op!=='file-story'||c.answer==='confirm-return-first';
export function originalNightOwnProgressIsSingleCommit(before:NightOwnProgress,after:NightOwnProgress,
  command:NightOwnCommand,attemptEpoch:string):boolean {
  if(!originalNightPhoneRef(attemptEpoch)||!exactAnswer(command)||!originalNightOwnOperationOpen(before,command.op))return false;
  const expected=projectOriginalNightOwnProgress([...before.receipts,{op:command.op,ref:command.ref,attemptEpoch}]);
  return expected!==null&&equalOriginalNightOwnProgress(expected,after);
}
/** An actual native exact same-owner/file query has already occurred when
 * this result is built. A null selector asks for original unique history;
 * this predicate alone can never perform or authorize that lookup. */
export function originalNightOwnProgressHasCommandFact(p:NightOwnProgress,c:NightOwnCommand,
  attemptEpoch:string|null):boolean {
  return p.stage!=='unknown'&&exactAnswer(c)&&p.receipts.some(r=>
    r.op===c.op&&r.ref===c.ref&&(attemptEpoch===null||attemptEpoch===r.attemptEpoch));
}

// Exact original story notice, records and filed text from the old scene.
// They are not offered at an unrelated site or before the corresponding
// current own read. Wire output carries only the actual committed prefix.
const originalNotice=Object.freeze({
  title:'灯沿着谁的班次亮',by:'萤叔的值班簿',
  line:'上一班少一盏灯，不等于回井的人少了一个。先去数脚印，别追灯影。',
  rackLabel:'把空箱送上隔墙架',rackLine:'过分岔查右缺口，再把空箱放回井旁的架格。',
} as const);
const originalArchives=Object.freeze({
  manual:Object.freeze({
    kind:'original-manual',source:'old-roster-office',version:'coordinated-shift@1',
    text:'上一班回铃再交下一班；各地不必同刻。',
  } as const),
  handoff:Object.freeze({
    kind:'signed-handoff',source:'posted-archive-desk',confirms:'coordinated-shift@1',
    text:'同日井口与浅廊先后接班。复核章：先有人返回，再交下一班。',
  } as const),
});
export const originalNightOwnNotice=(v:NightOwnPhoneView)=>
  v.stage!=='unknown'&&v.held===null&&v.notice?originalNotice:null;
export function originalNightOwnArchiveAfterRead<K extends keyof typeof originalArchives>(
  p:NightOwnProgress,which:K):typeof originalArchives[K]|null {
  const op=which==='manual'?'read-manual':'read-handoff';
  return p.stage!=='unknown'&&p.receipts.some(r=>r.op===op)?originalArchives[which]:null;
}
export function originalNightOwnFiledStory(p:NightOwnProgress) {
  const leaf=p.receipts[p.receipts.length-1];
  if(p.stage!=='filed'||leaf?.op!=='file-story')return null;
  return Object.freeze({key:NIGHT_OWN_STORY_KEY,answer:'confirm-return-first' as const,
    by:'排班局公示档案席',line:'旧规矩是先确认上一班回井，再交下一班。不是一起听见钟，而是没有遗漏下一班。',
    ref:leaf.ref,attemptEpoch:leaf.attemptEpoch});
}

export function readOriginalNightPhoneOutput(raw:unknown):NightOwnPhoneOutput|null {
  const a=json(raw,16384),base=['type','kind','epoch','scope','actor','seq'];
  if(!a||a.type!==NIGHT_OWN_PHONE_OUTPUT||!originalNightPhoneRef(a.epoch)||!originalNightPhoneScope(a.scope)||
    !originalNightPhoneActor(a.actor)||!natural(a.seq))return null;
  const envelope={type:NIGHT_OWN_PHONE_OUTPUT,epoch:a.epoch,scope:a.scope,actor:a.actor,seq:a.seq} as const;
  if(a.kind==='wait'&&shape(a,base))return Object.freeze({...envelope,kind:'wait'});
  if(a.kind==='welcome'&&a.seq===0&&shape(a,[...base,'view'])){
    const view=readOriginalNightPhoneView(a.view);
    if(view)return Object.freeze({...envelope,seq:0 as const,kind:'welcome',view});
  }
  if(a.seq===0)return null;
  if(a.kind==='view'&&shape(a,[...base,'view'])){
    const view=readOriginalNightPhoneView(a.view);
    if(view)return Object.freeze({...envelope,kind:'view',view});
  }
  const {attemptEpoch,outcome}=a;
  if(a.kind==='result'&&shape(a,[...base,'command','attemptEpoch','outcome','view'])&&
    epochSelector(attemptEpoch)&&oneOf(outcome,outcomes)){
    const command=readOriginalNightOwnCommand(a.command),view=readOriginalNightPhoneView(a.view);
    if(!command||(a.view!==null&&!view))return null;
    if(outcome==='unconfirmed'){
      if(view&&(view.held===null||view.held.attemptEpoch!==attemptEpoch||
        !equalOriginalNightOwnCommand(view.held.command,command)))return null;
    }else{
      if(!view||view.held!==null||view.stage==='unknown')return null;
      if(outcome==='not-run'){
        if(attemptEpoch===null||view.receipts.some(r=>r.ref===command.ref))return null;
      }else{
        if(!originalNightOwnProgressHasCommandFact(view,command,attemptEpoch))return null;
        const leaf=view.receipts[view.receipts.length-1];
        if(outcome==='committed'&&(attemptEpoch!==a.epoch||leaf===undefined||leaf.op!==command.op||leaf.ref!==command.ref))return null;
      }
    }
    return Object.freeze({...envelope,kind:'result',command,attemptEpoch,outcome,view});
  }
  return null;
}
