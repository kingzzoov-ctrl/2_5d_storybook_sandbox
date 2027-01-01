/**
 * Original private @5 Creek personal chapter: finite local work, one original
 * first-water winner, then the owner's own nursery witness. This deterministic
 * reducer never grants a tool, moves water, creates a parcel or simulates a
 * beaver. Each accepted event records the corresponding genuine native effect
 * in the selected file's single transaction; display/wire data never supplies it.
 */
export const CREEK_ORCHARD_CHAPTER_HANDOFF='creek-bay:return-water-witness' as const;
export const CREEK_ORCHARD_CHAPTER_MAX_EVENTS=64;
export const CREEK_ORCHARD_CHAPTER_ACTIONS=Object.freeze([
  'observe-downstream','observe-intake','choose-repair','choose-courier','choose-ecology',
  'borrow-workshop-axe','return-workshop-axe','gather-pine','gather-stones','gather-grass-west','gather-grass-east','craft-boards','craft-rope',
  'fit-rope','fit-stone','release-fit','repair-water','take-post','stamp-post','receive-post','return-post',
  'courier-water','survey-beaver','offer-rack','release-rack','observe-beaver-relocated','ecology-water','witness-nursery',
] as const);
export type CreekOrchardPlayerChapterAction=typeof CREEK_ORCHARD_CHAPTER_ACTIONS[number];
// These three commands can originate only from the actual native actor's
// post-frame work and File's distinct ecology turn, never the phone codec.
export const CREEK_ORCHARD_NATIVE_BEAVER_ACTIONS=Object.freeze([
  'native-beaver-pick','native-beaver-deposit','native-beaver-home',
] as const);
export type CreekOrchardNativeBeaverAction=typeof CREEK_ORCHARD_NATIVE_BEAVER_ACTIONS[number];
export type CreekOrchardChapterAction=CreekOrchardPlayerChapterAction|CreekOrchardNativeBeaverAction;
export function isCreekOrchardNativeBeaverAction(a:unknown):a is CreekOrchardNativeBeaverAction{
  return typeof a==='string'&&(CREEK_ORCHARD_NATIVE_BEAVER_ACTIONS as readonly string[]).includes(a);
}
export type CreekOrchardChapterCommand=Readonly<{action:CreekOrchardChapterAction;ref:string;attemptEpoch:string}>;
export type CreekOrchardChapterScope=Readonly<{
  worldSaveId:string;saveEpoch:string;ownerId:string;installation:string;creekRoomId:string;
}>;
export type CreekOrchardChapterRoute='repair'|'courier'|'ecology';
type Site='pine'|'stones'|'grassWest'|'grassEast';
type Item=101|106|118|151|160;
type Part=Readonly<{lot:string;count:1|2}>;
type Sample=readonly [number,number];
type ParcelPhase='sealed'|'stamped'|'received';
type ShorePhase='surveyed'|'offered'|'carrying'|'deposited'|'home'|'relocated'|'withdrawn';
type AnimalStage='pick'|'deposit'|'home';
type AnimalPoint=readonly [number,number];
const animalWaypoints=Object.freeze({pick:[67.5,53.5],deposit:[65.5,53.5],home:[65.5,52.5]} as const);
/** Existing original immutable protected adult id, not a new mob type or spawn grant. */
const adultId='mob_beaver#r2-creek-protected-adult' as const;
type WaterValues=Readonly<{token:string;terrainRevision:number;fluidDigest:string;split:number;homes:number;nursery:number}>;
export type CreekOrchardChapterDetail=
  |Readonly<{kind:'sample';values:Sample}>
  |Readonly<{kind:'choice'}>
  |Readonly<{kind:'axe-loan';token:string;phase:'loaned'|'returned';seatRef:string}>
  |Readonly<{kind:'source';item:101|106|118;quantity:1;toolRef?:string;loanSeatRef?:string}>
  |Readonly<{kind:'craft';item:151|160;quantity:1|2;parts:readonly Part[]}>
  |Readonly<{kind:'fit'|'rack';token:string;parts:readonly Part[]}>
  |Readonly<{kind:'release';token:string}>
  |Readonly<{kind:'parcel';token:string;phase:ParcelPhase|'returned'}>
  |Readonly<{kind:'survey';token:string;adultId:typeof adultId;nest:readonly number[]}>
  |Readonly<{kind:'beaver-stage';token:string;adultId:typeof adultId;stage:AnimalStage;at:AnimalPoint}>
  |Readonly<{kind:'relocated';token:string;adultId:typeof adultId;pickFrame:number;depositFrame:number;homeFrame:number}>
  |(WaterValues&Readonly<{kind:'water';nestProtected:true}>)
  |(WaterValues&Readonly<{kind:'witness'}>);
export type CreekOrchardChapterEvidence=Readonly<{
  frame:number;visit:1;nativeRef:string;detail:CreekOrchardChapterDetail;
}>;
export type CreekOrchardChapterReceipt=Readonly<{
  seq:number;command:CreekOrchardChapterCommand;evidence:CreekOrchardChapterEvidence;
}>;
type Seen=Readonly<{ref:string;values:Sample;frame:number}>;
type Axe=Readonly<{token:string;phase:'loaned'|'returned';seatRef:string}>;
type Lot=Readonly<{ref:string;site:Site|null;item:Item;remaining:number}>;
type Fit=Readonly<{token:string;tie:'rope'|'stone';parts:readonly Part[];frame:number}>;
type Parcel=Readonly<{token:string;phase:ParcelPhase;frame:number}>;
type Shore=Readonly<{
  token:string;adultId:typeof adultId;phase:ShorePhase;nest:readonly number[];
  parts:readonly Part[];frame:number;
  pickFrame:number|null;depositFrame:number|null;homeFrame:number|null;animalAt:AnimalPoint|null;
}>;
type Water=WaterValues&Readonly<{ref:string;frame:number;route:CreekOrchardChapterRoute}>;
export type CreekOrchardChapterState=Readonly<{
  scope:CreekOrchardChapterScope;seq:number;lastFrame:number;route:CreekOrchardChapterRoute|null;
  downstream:Seen|null;intake:Seen|null;axe:Axe|null;lots:readonly Lot[];fit:Fit|null;parcel:Parcel|null;
  shore:Shore|null;water:Water|null;completed:Readonly<{ref:string;key:typeof CREEK_ORCHARD_CHAPTER_HANDOFF}>|null;
}>;
export type CreekOrchardChapterCompletion=Readonly<{ref:string;digest:string}>;

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const id=/^[A-Za-z0-9][A-Za-z0-9._:@#/-]{0,127}$/;
const hex=/^[0-9a-f]{64}$/;
const d1=/^d1:[0-9a-f]{64}$/;
const d3=/^d3:[0-9a-f]{64}$/;
const d2=/^d2-formal:([1-9][0-9]{0,15})$/;
const match=(p:RegExp,x:unknown):x is string=>typeof x==='string'&&p.exec(x)?.[0]===x;
const isD2=(x:unknown):x is string=>match(d2,x)&&Number.isSafeInteger(Number(x.slice('d2-formal:'.length)));
const whole=(x:unknown,lo:number,hi:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&!Object.is(x,-0)&&x>=lo&&x<=hi;
const framePart=(x:unknown):x is number=>whole(x,0,0xffffffff);
// Original FluidField CAP. First-water and witness ranges are narrower below.
const amount=(x:unknown):x is number=>whole(x,0,1000);
const actionSet:ReadonlySet<string>=new Set([...CREEK_ORCHARD_CHAPTER_ACTIONS,...CREEK_ORCHARD_NATIVE_BEAVER_ACTIONS]);
const evidenceKeys=['frame','visit','nativeRef','detail'] as const;
const scopeKeys=['worldSaveId','saveEpoch','ownerId','installation','creekRoomId'] as const;
const nativeSource=Object.freeze({
  'gather-pine':['pine',101],'gather-stones':['stones',106],
  'gather-grass-west':['grassWest',118],'gather-grass-east':['grassEast',118],
} as const);
const choices=Object.freeze({'choose-repair':'repair','choose-courier':'courier','choose-ecology':'ecology'} as const);
type SourceAction=keyof typeof nativeSource;
type ChoiceAction=keyof typeof choices;
const isSource=(a:CreekOrchardChapterAction):a is SourceAction=>Object.hasOwn(nativeSource,a);
const isChoice=(a:CreekOrchardChapterAction):a is ChoiceAction=>Object.hasOwn(choices,a);

function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const p=Object.getPrototypeOf(value);
  return (p===Object.prototype||p===null)&&Reflect.ownKeys(value).length===keys.length&&keys.every(k=>
    Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},'value'));
}
function plainArray(v:unknown,min:number,max:number):v is unknown[]{
  return Array.isArray(v)&&Object.getPrototypeOf(v)===Array.prototype&&whole(v.length,min,max)&&
    Reflect.ownKeys(v).length===v.length+1&&
    Array.from({length:v.length},(_,i)=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,String(i))??{},'value')).every(Boolean);
}
export function parseCreekOrchardChapterScope(v:unknown):CreekOrchardChapterScope|null {
  try{
    if(!exact(v,scopeKeys)||!match(id,v.worldSaveId)||!match(id,v.saveEpoch)||!match(id,v.ownerId)||
       !match(uuid,v.installation)||!match(id,v.creekRoomId))return null;
    return Object.freeze({worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,ownerId:v.ownerId,installation:v.installation,creekRoomId:v.creekRoomId});
  }catch{return null;}
}
export function parseCreekOrchardChapterCommand(v:unknown):CreekOrchardChapterCommand|null {
  try{
    if(!exact(v,['action','ref','attemptEpoch'])||typeof v.action!=='string'||!actionSet.has(v.action)||
       !match(uuid,v.ref)||!match(uuid,v.attemptEpoch)||v.ref===v.attemptEpoch)return null;
    return Object.freeze({action:v.action as CreekOrchardChapterAction,ref:v.ref,attemptEpoch:v.attemptEpoch});
  }catch{return null;}
}
function partsOf(v:unknown):readonly Part[]|null{
  if(!plainArray(v,1,3))return null;
  const seen=new Set<string>(),p:Part[]=[];
  for(const x of v){
    if(!exact(x,['lot','count'])||!match(id,x.lot)||(x.count!==1&&x.count!==2)||seen.has(x.lot))return null;
    seen.add(x.lot);p.push(Object.freeze({lot:x.lot,count:x.count}));
  }
  return Object.freeze(p);
}
const waterKeys=['kind','token','terrainRevision','fluidDigest','split','homes','nursery'] as const;
function detailOf(v:unknown):CreekOrchardChapterDetail|null {
  if(exact(v,['kind','values'])&&v.kind==='sample'){
    const a=v.values;
    if(!plainArray(a,2,2)||!amount(a[0])||!amount(a[1]))return null;
    return Object.freeze({kind:'sample',values:Object.freeze([a[0],a[1]] as const)});
  }
  if(exact(v,['kind'])&&v.kind==='choice')return Object.freeze({kind:'choice'});
  if(exact(v,['kind','token','phase','seatRef'])&&v.kind==='axe-loan'&&
     match(id,v.token)&&(v.phase==='loaned'||v.phase==='returned')&&match(id,v.seatRef))
    return Object.freeze({kind:'axe-loan',token:v.token,phase:v.phase,seatRef:v.seatRef});
  if(exact(v,['kind','item','quantity','toolRef','loanSeatRef'])&&v.kind==='source'&&
     v.item===101&&v.quantity===1&&match(id,v.toolRef)&&match(id,v.loanSeatRef)){
    return Object.freeze({kind:'source',item:101,quantity:1,toolRef:v.toolRef,loanSeatRef:v.loanSeatRef});
  }
  if(exact(v,['kind','item','quantity'])&&v.kind==='source'&&(v.item===106||v.item===118)&&v.quantity===1)
    return Object.freeze({kind:'source',item:v.item,quantity:1});
  if(exact(v,['kind','item','quantity','parts'])&&v.kind==='craft'&&(v.item===151||v.item===160)&&
     (v.quantity===1||v.quantity===2)){
    const parts=partsOf(v.parts);
    return parts?Object.freeze({kind:'craft',item:v.item,quantity:v.quantity,parts}):null;
  }
  if(exact(v,['kind','token','parts'])&&(v.kind==='fit'||v.kind==='rack')&&match(id,v.token)){
    const parts=partsOf(v.parts);
    return parts?Object.freeze({kind:v.kind,token:v.token,parts}):null;
  }
  if(exact(v,['kind','token'])&&v.kind==='release'&&match(id,v.token))return Object.freeze({kind:'release',token:v.token});
  if(exact(v,['kind','token','phase'])&&v.kind==='parcel'&&isD2(v.token)&&
     (v.phase==='sealed'||v.phase==='stamped'||v.phase==='received'||v.phase==='returned'))
    return Object.freeze({kind:'parcel',token:v.token,phase:v.phase});
  if(exact(v,['kind','token','adultId','nest'])&&v.kind==='survey'&&match(d3,v.token)&&v.adultId===adultId&&
     plainArray(v.nest,9,9)&&v.nest.every(x=>whole(x,280,650)))
    return Object.freeze({kind:'survey',token:v.token,adultId,nest:Object.freeze([...v.nest] as number[])});
  if(exact(v,['kind','token','adultId','stage','at'])&&v.kind==='beaver-stage'&&match(d3,v.token)&&v.adultId===adultId&&
     (v.stage==='pick'||v.stage==='deposit'||v.stage==='home')&&plainArray(v.at,2,2)){
    const [x,y]=v.at,q=animalWaypoints[v.stage];
    if(typeof x!=='number'||!Number.isFinite(x)||typeof y!=='number'||!Number.isFinite(y)||
       Math.hypot(x-q[0],y-q[1])>.07)return null;
    return Object.freeze({kind:'beaver-stage',token:v.token,adultId,stage:v.stage,at:Object.freeze([x,y] as const)});
  }
  if(exact(v,['kind','token','adultId','pickFrame','depositFrame','homeFrame'])&&v.kind==='relocated'&&match(d3,v.token)&&v.adultId===adultId&&
     framePart(v.pickFrame)&&framePart(v.depositFrame)&&framePart(v.homeFrame)&&v.pickFrame<v.depositFrame&&v.depositFrame<v.homeFrame)
    return Object.freeze({kind:'relocated',token:v.token,adultId,pickFrame:v.pickFrame,depositFrame:v.depositFrame,homeFrame:v.homeFrame});
  if((exact(v,waterKeys)||exact(v,[...waterKeys,'nestProtected']))&&
     match(id,v.token)&&whole(v.terrainRevision,1,0xffffffff)&&match(hex,v.fluidDigest)&&
     whole(v.split,340,650)&&whole(v.homes,330,650)&&whole(v.nursery,330,650)){
    const w={token:v.token,terrainRevision:v.terrainRevision,fluidDigest:v.fluidDigest,split:v.split,homes:v.homes,nursery:v.nursery};
    if(v.kind==='water'&&v.nestProtected===true)return Object.freeze({kind:'water',...w,nestProtected:true});
    if(v.kind==='witness'&&!Object.hasOwn(v,'nestProtected'))return Object.freeze({kind:'witness',...w});
  }
  return null;
}
export function parseCreekOrchardChapterEvidence(v:unknown):CreekOrchardChapterEvidence|null{
  try{
    if(!exact(v,evidenceKeys)||v.visit!==1||!framePart(v.frame)||!match(id,v.nativeRef))return null;
    const detail=detailOf(v.detail);
    return detail?Object.freeze({frame:v.frame,visit:1,nativeRef:v.nativeRef,detail}):null;
  }catch{return null;}
}
export function parseCreekOrchardChapterReceipt(v:unknown):CreekOrchardChapterReceipt|null{
  try{
    if(!exact(v,['seq','command','evidence'])||!whole(v.seq,1,CREEK_ORCHARD_CHAPTER_MAX_EVENTS))return null;
    const command=parseCreekOrchardChapterCommand(v.command),evidence=parseCreekOrchardChapterEvidence(v.evidence);
    return command&&evidence?Object.freeze({seq:v.seq,command,evidence}):null;
  }catch{return null;}
}
export function emptyCreekOrchardChapter(scope:CreekOrchardChapterScope):CreekOrchardChapterState{
  return Object.freeze({scope,seq:0,lastFrame:0,route:null,downstream:null,intake:null,axe:null,lots:Object.freeze([]),fit:null,
    parcel:null,shore:null,water:null,completed:null});
}

/** The place/body, work-slot and physical image checks belong to the native
 * authority, not to this quick phase filter. It does not authorize a mutation. */
export function canAttemptCreekOrchardChapterAction(s:CreekOrchardChapterState,a:CreekOrchardChapterAction):boolean{
  if(s.completed||s.seq>=CREEK_ORCHARD_CHAPTER_MAX_EVENTS)return false;
  if(a==='observe-downstream')return !s.downstream&&!s.route;
  if(a==='observe-intake')return !s.intake&&!s.route;
  if(isChoice(a))return !!s.downstream&&!!s.intake&&!s.route;
  if(a==='witness-nursery')return !!s.water;
  if(!s.route)return false;
  if(a==='return-workshop-axe')return s.seq<63&&s.axe?.phase==='loaned';
  if(s.water)return false;
  const preWork=s.route==='repair'?!s.fit:s.route==='ecology'&&(!s.shore||s.shore.phase==='surveyed'||s.shore.phase==='withdrawn');
  if(a==='borrow-workshop-axe')return preWork&&s.seq<40&&s.lots.filter(l=>l.site==='pine').length<2;
  if(isSource(a))return preWork&&
    (a!=='gather-stones'||s.route==='repair')&&(a!=='gather-pine'||s.axe?.phase==='loaned')&&s.seq<50&&s.lots.filter(l=>l.site===nativeSource[a][0]).length<2;
  if(a==='craft-boards'||a==='craft-rope'){
    if(s.seq>=51||!preWork)return false;
    const [input,need]=a==='craft-boards'?[101,1]:[118,2];
    return s.lots.filter(l=>l.item===input).reduce((n,l)=>n+l.remaining,0)>=need;
  }
  if(s.route==='repair'){
    if(a==='fit-rope'||a==='fit-stone')return !s.fit&&s.seq<=60;
    if(a==='release-fit')return !!s.fit;
    return a==='repair-water'&&!!s.fit;
  }
  if(s.route==='courier'){
    if(a==='take-post')return !s.parcel&&s.seq<=59;
    if(a==='stamp-post')return s.parcel?.phase==='sealed';
    if(a==='receive-post')return s.parcel?.phase==='stamped';
    if(a==='return-post')return s.parcel?.phase==='sealed'||s.parcel?.phase==='stamped';
    return a==='courier-water'&&s.parcel?.phase==='received';
  }
  if(a==='survey-beaver')return s.seq<=55&&(!s.shore||s.shore.phase==='withdrawn');
  // Reserve capacity for the three autonomous native checkpoints, later
  // owner's original observation, water, witness and optional loan return.
  if(a==='offer-rack')return s.seq<=56&&s.shore?.phase==='surveyed';
  if(a==='release-rack')return s.shore?.phase==='offered';
  if(a==='native-beaver-pick')return s.shore?.phase==='offered';
  if(a==='native-beaver-deposit')return s.shore?.phase==='carrying';
  if(a==='native-beaver-home')return s.shore?.phase==='deposited';
  if(a==='observe-beaver-relocated')return s.shore?.phase==='home';
  return a==='ecology-water'&&s.shore?.phase==='relocated';
}
function deduct(lots:readonly Lot[],parts:readonly Part[],need:Readonly<Partial<Record<Item,number>>>):readonly Lot[]|null{
  const totals:Partial<Record<Item,number>>={},held=new Map(parts.map(p=>[p.lot,p.count]));
  if(held.size!==parts.length)return null;
  for(const p of parts){
    const l=lots.find(q=>q.ref===p.lot);
    if(!l||l.remaining<p.count||!Object.hasOwn(need,l.item))return null;
    totals[l.item]=(totals[l.item]??0)+p.count;
  }
  for(const k of Object.keys(need)){
    const item=Number(k) as Item;
    if(totals[item]!==need[item])return null;
  }
  return Object.freeze(lots.map(l=>held.has(l.ref)?Object.freeze({...l,remaining:l.remaining-held.get(l.ref)!}):l));
}
const oneBoardBatch=(lots:readonly Lot[],parts:readonly Part[]):boolean=>{
  const boards=parts.filter(p=>lots.find(l=>l.ref===p.lot)?.item===151);
  return boards.length===1&&boards[0]?.count===2;
};
function released(lots:readonly Lot[],parts:readonly Part[]):readonly Lot[] {
  const held=new Map(parts.map(p=>[p.lot,p.count]));
  return Object.freeze(lots.map(l=>held.has(l.ref)?Object.freeze({...l,remaining:l.remaining+held.get(l.ref)!}):l));
}
// This private @5 room advances actors, not ambient fluid. Its real one-shot
// original solver publishes exactly the journaled V5/FLV; no post-commission
// operation mutates water. The later, independently pinned nursery observation
// must still read that committed physical image and positive working water.
function sameWater(w:Water,d:WaterValues):boolean {
  return w.token===d.token&&w.terrainRevision===d.terrainRevision&&w.fluidDigest===d.fluidDigest&&
    w.split===d.split&&w.homes===d.homes&&w.nursery===d.nursery;
}
/** Deterministic replay of already-authorized immutable facts. Nothing here
 * consults the old file/ordinary bag, a client, or another player's progress. */
export function applyCreekOrchardChapterReceipt(s:CreekOrchardChapterState,r:CreekOrchardChapterReceipt):CreekOrchardChapterState|null{
  const {seq,command:{action:a,ref},evidence:{detail:d,frame,nativeRef}}=r;
  if(seq!==s.seq+1||frame<s.lastFrame||!canAttemptCreekOrchardChapterAction(s,a))return null;
  const next=(change:Partial<Omit<CreekOrchardChapterState,'scope'|'seq'|'lastFrame'>>)=>
    Object.freeze({...s,...change,seq,lastFrame:frame});
  if(a==='observe-downstream'||a==='observe-intake'){
    if(d.kind!=='sample'||a==='observe-intake'&&d.values[0]===0)return null;
    const other=a==='observe-intake'?s.downstream:s.intake;
    if(other&&frame<=other.frame)return null;
    const seen=Object.freeze({ref,values:d.values,frame});
    return a==='observe-downstream'?next({downstream:seen}):next({intake:seen});
  }
  if(isChoice(a))return d.kind==='choice'?next({route:choices[a]}):null;
  if(a==='borrow-workshop-axe'||a==='return-workshop-axe'){
    if(d.kind!=='axe-loan')return null;
    const live=s.axe;
    // A stale loan in history cannot authorize after disconnect/reconnect.
    // Genuine new seat provenance is independently checked by native work.
    if(a==='borrow-workshop-axe'){
      if(d.phase!=='loaned'||live?.token===d.token||live?.phase==='loaned'&&live.seatRef===d.seatRef)return null;
    }else if(d.phase!=='returned'||!live||live.token!==d.token||live.seatRef!==d.seatRef)return null;
    return next({axe:Object.freeze({token:d.token,phase:d.phase,seatRef:d.seatRef})});
  }
  if(isSource(a)){
    const [site,item]=nativeSource[a];
    if(d.kind!=='source'||d.item!==item||d.quantity!==1||item===101&&
       (!s.axe||s.axe.phase!=='loaned'||s.axe.token!==d.toolRef||s.axe.seatRef!==d.loanSeatRef))return null;
    return next({lots:Object.freeze([...s.lots,Object.freeze({ref:nativeRef,site,item,remaining:1})])});
  }
  if(a==='craft-boards'||a==='craft-rope'){
    const boards=a==='craft-boards';
    if(d.kind!=='craft'||d.item!==(boards?151:160)||d.quantity!==(boards?2:1))return null;
    const lots=deduct(s.lots,d.parts,boards?{101:1}:{118:2});
    return lots?next({lots:Object.freeze([...lots,Object.freeze({ref:nativeRef,site:null,item:d.item,remaining:d.quantity})])}):null;
  }
  if(a==='fit-rope'||a==='fit-stone'){
    if(d.kind!=='fit'||!match(d1,d.token))return null;
    const rope=a==='fit-rope',lots=deduct(s.lots,d.parts,rope?{151:2,160:1}:{151:2,106:2});
    // Real stone alternative requires two separately drawn one-unit lots.
    if(!lots||!oneBoardBatch(s.lots,d.parts)||(!rope&&d.parts.filter(p=>s.lots.find(l=>l.ref===p.lot)?.item===106).length!==2))return null;
    return next({lots,fit:Object.freeze({token:d.token,tie:rope?'rope':'stone',parts:d.parts,frame})});
  }
  if(a==='release-fit'){
    return s.fit&&d.kind==='release'&&d.token===s.fit.token?next({lots:released(s.lots,s.fit.parts),fit:null}):null;
  }
  if(a==='take-post'||a==='stamp-post'||a==='receive-post'||a==='return-post'){
    if(d.kind!=='parcel')return null;
    if(a==='take-post')return d.phase==='sealed'?next({parcel:Object.freeze({token:d.token,phase:d.phase,frame})}):null;
    const p=s.parcel;
    if(!p||p.token!==d.token||frame<p.frame||
       (frame===p.frame&&!(a==='return-post'&&p.phase==='sealed')))return null;
    if(a==='return-post')return d.phase==='returned'?next({parcel:null}):null;
    if(d.phase!==(a==='stamp-post'?'stamped':'received'))return null;
    return next({parcel:Object.freeze({token:d.token,phase:d.phase,frame})});
  }
  if(a==='survey-beaver'){
    if(d.kind!=='survey')return null;
    return next({shore:Object.freeze({token:d.token,adultId:d.adultId,phase:'surveyed',nest:d.nest,parts:Object.freeze([]),frame,pickFrame:null,depositFrame:null,homeFrame:null,animalAt:null})});
  }
  if(a==='offer-rack'){
    const h=s.shore;
    if(!h||d.kind!=='rack'||h.token!==d.token)return null;
    const lots=deduct(s.lots,d.parts,{151:2,160:1});
    return lots&&oneBoardBatch(s.lots,d.parts)?next({lots,shore:Object.freeze({...h,phase:'offered',parts:d.parts,frame})}):null;
  }
  if(a==='release-rack'){
    const h=s.shore;
    return h&&d.kind==='release'&&d.token===h.token?next({lots:released(s.lots,h.parts),
      shore:Object.freeze({...h,phase:'withdrawn',parts:Object.freeze([]),frame})}):null;
  }
  if(isCreekOrchardNativeBeaverAction(a)){
    const h=s.shore;
    if(!h||d.kind!=='beaver-stage'||d.token!==h.token||d.adultId!==h.adultId||frame<=h.frame)return null;
    // These are separate, physically proved checkpoints of the same stable
    // adult and exact original held rack. The reservation remains unavailable
    // while carrying; deposit irrevocably consumes it (no later release).
    // Cold can resume only from the last durable actual animal coordinate.
    if(a==='native-beaver-pick')return d.stage==='pick'&&h.pickFrame===null&&h.depositFrame===null&&h.homeFrame===null
      ?next({shore:Object.freeze({...h,phase:'carrying',pickFrame:frame,animalAt:d.at,frame})}):null;
    if(a==='native-beaver-deposit')return d.stage==='deposit'&&h.pickFrame!==null&&h.depositFrame===null&&h.homeFrame===null
      ?next({shore:Object.freeze({...h,phase:'deposited',depositFrame:frame,animalAt:d.at,frame})}):null;
    return d.stage==='home'&&h.pickFrame!==null&&h.depositFrame!==null&&h.homeFrame===null
      ?next({shore:Object.freeze({...h,phase:'home',homeFrame:frame,animalAt:d.at,frame})}):null;
  }
  if(a==='observe-beaver-relocated'){
    const h=s.shore;
    if(!h||d.kind!=='relocated'||d.token!==h.token||d.adultId!==h.adultId||
       d.pickFrame!==h.pickFrame||d.depositFrame!==h.depositFrame||d.homeFrame!==h.homeFrame||d.homeFrame>frame)return null;
    return next({shore:Object.freeze({...h,phase:'relocated',frame})});
  }
  if(a==='repair-water'||a==='courier-water'||a==='ecology-water'){
    const route=s.route,work=a==='repair-water'?s.fit:a==='courier-water'?s.parcel:s.shore;
    // The original courier receives and operates at the same U foot. Two
    // distinct native transactions may share a frame only for that pair.
    if(!route||!work||d.kind!=='water'||d.token!==work.token||frame<work.frame||
       frame===work.frame&&a!=='courier-water'||d.terrainRevision!==1)return null;
    const {token,terrainRevision,fluidDigest,split,homes,nursery}=d;
    return next({water:Object.freeze({token,terrainRevision,fluidDigest,split,homes,nursery,ref,frame,route})});
  }
  if(a==='witness-nursery'){
    const w=s.water;
    if(!w||d.kind!=='witness'||frame<=w.frame||!sameWater(w,d))return null;
    return next({completed:Object.freeze({ref,key:CREEK_ORCHARD_CHAPTER_HANDOFF})});
  }
  return null;
}
