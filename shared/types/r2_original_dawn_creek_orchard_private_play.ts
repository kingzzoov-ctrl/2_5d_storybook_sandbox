/** Wire-only contract for the explicitly selected @5 private journey.
 * Strict format and identity binding are not native room or writer authority. */
import {
  DAWN_OWN_BOOKMARK_OUTPUT,
  dawnOwnWaterActor,dawnOwnWaterRef,dawnOwnWaterScope,
  equalDawnOwnSelectedCommand,equalDawnOwnSelectedProgress,
  readDawnOwnBookmarkCommand,readDawnOwnBookmarkOutput,
  type DawnOwnBookmarkReceipt,type DawnOwnBookmarkView,type DawnOwnPostalReceipt,
  type DawnOwnSelectedCommand,type DawnOwnSelectedOp,type DawnOwnWaterDirection,
} from './r2_original_dawn_two_waterlines_private_play.ts';

export const DAWN_OWN_CREEK_ORCHARD_FORMAT='two-waterlines-postal-bookmark-creek-orchard-v1' as const;
export const DAWN_OWN_CREEK_ORCHARD_INPUT='r2-original-own-dawn-creek-orchard-input@5' as const;
export const DAWN_OWN_CREEK_ORCHARD_OUTPUT='r2-original-own-dawn-creek-orchard-output@5' as const;
export const DAWN_OWN_CREEK_ORCHARD_REGIONS=['dawn','creek','orchard'] as const;
const directions=['north','east','south','west'] as const;
const outcomes=['committed','historical','not-run','unconfirmed'] as const;
const crossingOps=['depart-west','depart-north','return-north','return-west'] as const;
export const DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS=[
  'observe-downstream','observe-intake','choose-repair','choose-courier','choose-ecology',
  'borrow-workshop-axe','return-workshop-axe',
  'gather-pine','gather-stones','gather-grass-west','gather-grass-east','craft-boards','craft-rope',
  'fit-rope','fit-stone','release-fit','repair-water',
  'take-post','stamp-post','receive-post','return-post','courier-water',
  'survey-beaver','offer-rack','release-rack','observe-beaver-relocated','ecology-water','witness-nursery',
] as const;
export type DawnOwnCreekOrchardVisit=0|1|2|3|4;
export type DawnOwnCreekOrchardRegion=typeof DAWN_OWN_CREEK_ORCHARD_REGIONS[number];
export type DawnOwnCreekOrchardCrossingOp=typeof crossingOps[number];
export type DawnOwnCreekOrchardChapterOp=typeof DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS[number];
export type DawnOwnCreekOrchardOp=DawnOwnSelectedOp|DawnOwnCreekOrchardCrossingOp|DawnOwnCreekOrchardChapterOp;
export type DawnOwnCreekOrchardCrossingCommand=Readonly<{op:DawnOwnCreekOrchardCrossingOp;ref:string}>;
export type DawnOwnCreekOrchardChapterCommand=Readonly<{op:DawnOwnCreekOrchardChapterOp;ref:string}>;
export type DawnOwnCreekOrchardCommand=DawnOwnSelectedCommand|DawnOwnCreekOrchardCrossingCommand|DawnOwnCreekOrchardChapterCommand;
export type DawnOwnCreekOrchardAttempt=Readonly<{command:DawnOwnCreekOrchardCommand;attemptEpoch:string}>;
export type DawnOwnCreekOrchardCrossingReceipt=Readonly<{
  action:DawnOwnCreekOrchardCrossingOp;ref:string;attemptEpoch:string;
  fromVisit:DawnOwnCreekOrchardVisit;toVisit:DawnOwnCreekOrchardVisit;
  fromRegion:DawnOwnCreekOrchardRegion;toRegion:DawnOwnCreekOrchardRegion;
}>;
type Waterline=Readonly<{ref:string;values:readonly[number,number]}>;
type ChapterWater=Readonly<{ref:string;terrainRevision:number;split:number;homes:number;nursery:number}>;
type ChapterCompletion=Readonly<{ref:string;digest:string}>;
const routes=['repair','courier','ecology'] as const;
const fits=['rope','stone'] as const;
const parcels=['sealed','stamped','received'] as const;
const shores=['surveyed','offered','carrying','deposited','home','relocated'] as const;
export type DawnOwnCreekOrchardChapterView=Readonly<{
  seq:number;digest:string;route:typeof routes[number]|null;
  downstream:Waterline|null;intake:Waterline|null;
  axe:'loaned'|null;fit:typeof fits[number]|null;parcel:typeof parcels[number]|null;shore:typeof shores[number]|null;
  water:ChapterWater|null;completed:ChapterCompletion|null;
}>;
export type DawnOwnCreekOrchardChapterReceipt=Readonly<{
  action:DawnOwnCreekOrchardChapterOp;ref:string;attemptEpoch:string;seq:number;digest:string;
}>;
export type DawnOwnCreekOrchardOffer=Readonly<{op:DawnOwnCreekOrchardOp;offer:string}>;
export type DawnOwnCreekOrchardView=Readonly<{
  visit:DawnOwnCreekOrchardVisit;region:DawnOwnCreekOrchardRegion;frame:number;x:number;y:number;move:boolean;
  opening:DawnOwnBookmarkView|null;held:DawnOwnCreekOrchardAttempt|null;offers:readonly DawnOwnCreekOrchardOffer[];
  crossings:readonly DawnOwnCreekOrchardCrossingReceipt[];chapter:DawnOwnCreekOrchardChapterView|null;
}>;
type InputHead=Readonly<{type:typeof DAWN_OWN_CREEK_ORCHARD_INPUT;epoch:string;visit:DawnOwnCreekOrchardVisit;seq:number}>;
export type DawnOwnCreekOrchardInput=Readonly<{type:typeof DAWN_OWN_CREEK_ORCHARD_INPUT;kind:'hello'}|InputHead&(
  {kind:'view'|'wait-office'|'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnCreekOrchardCommand;offer:string}|
  {kind:'check';command:DawnOwnCreekOrchardCommand;attemptEpoch:string}
)>;
type OutputHead=Readonly<{type:typeof DAWN_OWN_CREEK_ORCHARD_OUTPUT;scope:string;actor:string;epoch:string;
  visit:DawnOwnCreekOrchardVisit;seq:number}>;
export type DawnOwnCreekOrchardOutput=Readonly<OutputHead&(
  {kind:'welcome';seq:0;view:DawnOwnCreekOrchardView}|{kind:'view';view:DawnOwnCreekOrchardView}|{kind:'wait'}|
  {kind:'result';command:DawnOwnCreekOrchardCommand;attemptEpoch:string;outcome:typeof outcomes[number];
   view:DawnOwnCreekOrchardView|null;postalReceipt:DawnOwnPostalReceipt|null;bookmarkReceipt:DawnOwnBookmarkReceipt|null;
   crossingReceipt:DawnOwnCreekOrchardCrossingReceipt|null;chapterReceipt:DawnOwnCreekOrchardChapterReceipt|null}|
  {kind:'handoff';receipt:DawnOwnCreekOrchardCrossingReceipt}
)>;

type Row=Record<string,unknown>;
const plain=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const keys=(v:Row,names:readonly string[])=>Reflect.ownKeys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
const natural=(v:unknown,min=0,max=0xffff_ffff):v is number=>
  typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max&&!Object.is(v,-0);
const coord=(v:unknown,limit:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<limit&&!Object.is(v,-0);
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
function oneOf<T extends string>(v:unknown,list:readonly T[]):v is T{return typeof v==='string'&&(list as readonly string[]).includes(v);}
function json(raw:unknown,max:number):Row|null{
  if(typeof raw!=='string'||raw.length<1||raw.length>max)return null;
  try{const v:unknown=JSON.parse(raw);return plain(v)&&JSON.stringify(v)===raw?v:null;}catch{return null;}
}
export const isDawnOwnCreekOrchardVisit=(v:unknown):v is DawnOwnCreekOrchardVisit=>v===0||v===1||v===2||v===3||v===4;
export const isDawnOwnCreekOrchardCrossingOp=(v:unknown):v is DawnOwnCreekOrchardCrossingOp=>oneOf(v,crossingOps);
export const isDawnOwnCreekOrchardChapterOp=(v:unknown):v is DawnOwnCreekOrchardChapterOp=>oneOf(v,DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS);
export const isDawnOwnCreekOrchardCrossingCommand=(c:DawnOwnCreekOrchardCommand):c is DawnOwnCreekOrchardCrossingCommand=>
  isDawnOwnCreekOrchardCrossingOp(c.op);
export const isDawnOwnCreekOrchardChapterCommand=(c:DawnOwnCreekOrchardCommand):c is DawnOwnCreekOrchardChapterCommand=>
  isDawnOwnCreekOrchardChapterOp(c.op);
export function readDawnOwnCreekOrchardCommand(v:unknown):DawnOwnCreekOrchardCommand|null{
  if(plain(v)&&keys(v,['op','ref'])&&dawnOwnWaterRef(v.ref)){
    if(isDawnOwnCreekOrchardCrossingOp(v.op))return Object.freeze({op:v.op,ref:v.ref});
    if(isDawnOwnCreekOrchardChapterOp(v.op))return Object.freeze({op:v.op,ref:v.ref});
  }
  return readDawnOwnBookmarkCommand(v);
}
function local(c:DawnOwnCreekOrchardCommand):c is DawnOwnSelectedCommand{
  return !isDawnOwnCreekOrchardCrossingCommand(c)&&!isDawnOwnCreekOrchardChapterCommand(c);
}
export function equalDawnOwnCreekOrchardAttempt(a:DawnOwnCreekOrchardAttempt,b:DawnOwnCreekOrchardAttempt):boolean{
  const x=a.command,y=b.command;
  return a.attemptEpoch===b.attemptEpoch&&(local(x)&&local(y)?equalDawnOwnSelectedCommand(x,y):x.op===y.op&&x.ref===y.ref);
}
export function readDawnOwnCreekOrchardAttempt(v:unknown):DawnOwnCreekOrchardAttempt|null{
  if(!plain(v)||!keys(v,['command','attemptEpoch'])||!dawnOwnWaterRef(v.attemptEpoch))return null;
  const command=readDawnOwnCreekOrchardCommand(v.command);
  return command&&(local(command)||command.ref!==v.attemptEpoch)?Object.freeze({command,attemptEpoch:v.attemptEpoch}):null;
}
function actAt(op:DawnOwnCreekOrchardOp,visit:DawnOwnCreekOrchardVisit):boolean{
  if(isDawnOwnCreekOrchardChapterOp(op))return visit===1;
  switch(op){
    case 'depart-west':return visit===0;
    case 'depart-north':return visit===1;
    case 'return-north':return visit===2;
    case 'return-west':return visit===1||visit===3;
    default:return visit===0;
  }
}
function checkAt(op:DawnOwnCreekOrchardOp,visit:DawnOwnCreekOrchardVisit):boolean{
  if(isDawnOwnCreekOrchardCrossingOp(op))
    return actAt(op,visit)||(op==='depart-west'?visit>=1:op==='depart-north'||op==='return-west'?visit>=2:visit>=3);
  return isDawnOwnCreekOrchardChapterOp(op)?visit>=1:visit===0;
}
export function readDawnOwnCreekOrchardInput(raw:unknown):DawnOwnCreekOrchardInput|null{
  const v=json(raw,1024);
  if(!v||v.type!==DAWN_OWN_CREEK_ORCHARD_INPUT)return null;
  if(v.kind==='hello'&&keys(v,['type','kind']))return Object.freeze({type:DAWN_OWN_CREEK_ORCHARD_INPUT,kind:'hello'});
  if(!dawnOwnWaterRef(v.epoch)||!natural(v.seq,1)||!isDawnOwnCreekOrchardVisit(v.visit))return null;
  const base={type:DAWN_OWN_CREEK_ORCHARD_INPUT,epoch:v.epoch,visit:v.visit,seq:v.seq} as const;
  const h=['type','kind','epoch','visit','seq'];
  if(v.kind==='view'&&keys(v,h))return Object.freeze({...base,kind:v.kind});
  if((v.kind==='wait-office'||v.kind==='cancel-office-wait')&&v.visit===0&&keys(v,h))return Object.freeze({...base,kind:v.kind});
  if(v.kind==='move'&&keys(v,[...h,'direction'])&&oneOf(v.direction,directions))
    return Object.freeze({...base,kind:v.kind,direction:v.direction});
  if(v.kind==='act'&&keys(v,[...h,'command','offer'])&&dawnOwnWaterRef(v.offer)){
    const command=readDawnOwnCreekOrchardCommand(v.command);
    if(!command||!actAt(command.op,v.visit)||!local(command)&&command.ref===v.epoch)return null;
    return Object.freeze({...base,kind:v.kind,command,offer:v.offer});
  }
  if(v.kind==='check'&&keys(v,[...h,'command','attemptEpoch'])&&dawnOwnWaterRef(v.attemptEpoch)){
    const command=readDawnOwnCreekOrchardCommand(v.command);
    return command&&checkAt(command.op,v.visit)&&(local(command)||command.ref!==v.attemptEpoch)?
      Object.freeze({...base,kind:v.kind,command,attemptEpoch:v.attemptEpoch}):null;
  }
  return null;
}
export function readDawnOwnCreekOrchardCrossingReceipt(v:unknown):DawnOwnCreekOrchardCrossingReceipt|null{
  if(!plain(v)||!keys(v,['action','ref','attemptEpoch','fromVisit','toVisit','fromRegion','toRegion'])||
     !isDawnOwnCreekOrchardCrossingOp(v.action)||!dawnOwnWaterRef(v.ref)||!dawnOwnWaterRef(v.attemptEpoch)||v.ref===v.attemptEpoch||
     !isDawnOwnCreekOrchardVisit(v.fromVisit)||!isDawnOwnCreekOrchardVisit(v.toVisit)||v.toVisit!==v.fromVisit+1||
     !oneOf(v.fromRegion,DAWN_OWN_CREEK_ORCHARD_REGIONS)||!oneOf(v.toRegion,DAWN_OWN_CREEK_ORCHARD_REGIONS))return null;
  const {action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion}=v;
  const valid=action==='depart-west'?fromVisit===0&&fromRegion==='dawn'&&toRegion==='creek':
    action==='depart-north'?fromVisit===1&&fromRegion==='creek'&&toRegion==='orchard':
    action==='return-north'?fromVisit===2&&fromRegion==='orchard'&&toRegion==='creek':
    (fromVisit===1||fromVisit===3)&&fromRegion==='creek'&&toRegion==='dawn';
  return valid?Object.freeze({action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion}):null;
}
export function sameDawnOwnCreekOrchardCrossingReceipt(a:DawnOwnCreekOrchardCrossingReceipt|null|undefined,
    b:DawnOwnCreekOrchardCrossingReceipt|null|undefined):boolean{
  return a===b||!!a&&!!b&&a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch&&a.fromVisit===b.fromVisit&&
    a.toVisit===b.toVisit&&a.fromRegion===b.fromRegion&&a.toRegion===b.toRegion;
}
export function dawnOwnCreekOrchardReceiptMatches(r:DawnOwnCreekOrchardCrossingReceipt|DawnOwnCreekOrchardChapterReceipt|null,
    a:DawnOwnCreekOrchardAttempt):boolean{
  return r!==null&&r.action===a.command.op&&r.ref===a.command.ref&&r.attemptEpoch===a.attemptEpoch;
}
function crossingHistory(v:unknown,visit:DawnOwnCreekOrchardVisit,region:DawnOwnCreekOrchardRegion){
  if(!Array.isArray(v)||v.length!==visit)return null;
  const receipts:DawnOwnCreekOrchardCrossingReceipt[]=[],refs=new Set<string>(),epochs=new Set<string>();
  let side:DawnOwnCreekOrchardRegion='dawn';
  for(let i=0;i<v.length;i++){
    const r=readDawnOwnCreekOrchardCrossingReceipt(v[i]);
    if(!r||r.fromVisit!==i||r.fromRegion!==side||refs.has(r.ref)||refs.has(r.attemptEpoch)||epochs.has(r.ref)||epochs.has(r.attemptEpoch))return null;
    receipts.push(r);refs.add(r.ref);epochs.add(r.attemptEpoch);side=r.toRegion;
  }
  return side===region?Object.freeze(receipts):null;
}
function sample(v:unknown,wet:boolean):Waterline|null{
  if(!plain(v)||!keys(v,['ref','values'])||!dawnOwnWaterRef(v.ref)||!Array.isArray(v.values)||v.values.length!==2||
     !natural(v.values[0],wet?1:0)||!natural(v.values[1]))return null;
  return Object.freeze({ref:v.ref,values:Object.freeze([v.values[0],v.values[1]] as const)});
}
function waterOf(v:unknown):ChapterWater|null{
  if(!plain(v)||!keys(v,['ref','terrainRevision','split','homes','nursery'])||!dawnOwnWaterRef(v.ref)||
     !natural(v.terrainRevision,1)||!natural(v.split,1)||!natural(v.homes,1)||!natural(v.nursery,1))return null;
  return Object.freeze({ref:v.ref,terrainRevision:v.terrainRevision,split:v.split,homes:v.homes,nursery:v.nursery});
}
function completionOf(v:unknown):ChapterCompletion|null{
  if(!plain(v)||!keys(v,['ref','digest'])||!dawnOwnWaterRef(v.ref)||!digest(v.digest))return null;
  return Object.freeze({ref:v.ref,digest:v.digest});
}
export function readDawnOwnCreekOrchardChapterView(v:unknown):DawnOwnCreekOrchardChapterView|null{
  if(!plain(v)||!keys(v,['seq','digest','route','downstream','intake','axe','fit','parcel','shore','water','completed'])||
     !natural(v.seq,0,64)||!digest(v.digest)||v.route!==null&&!oneOf(v.route,routes)||
     v.axe!==null&&v.axe!=='loaned'||v.fit!==null&&!oneOf(v.fit,fits)||v.parcel!==null&&!oneOf(v.parcel,parcels)||v.shore!==null&&!oneOf(v.shore,shores))return null;
  const downstream=sample(v.downstream,false),intake=sample(v.intake,true),water=waterOf(v.water),completed=completionOf(v.completed);
  if(v.downstream!==null&&!downstream||v.intake!==null&&!intake||v.water!==null&&!water||v.completed!==null&&!completed)return null;
  const {seq,route,axe,fit,parcel,shore}=v;
  const refs=[downstream?.ref,intake?.ref,water?.ref,completed?.ref].filter((x):x is string=>x!==undefined);
  if(new Set(refs).size!==refs.length||seq<refs.length+(route===null?0:1)||route!==null&&(!downstream||!intake)||
     axe!==null&&route!=='repair'&&route!=='ecology'||fit!==null&&route!=='repair'||parcel!==null&&route!=='courier'||shore!==null&&route!=='ecology'||
     water!==null&&(route===null||route==='repair'&&fit===null||route==='courier'&&parcel!=='received'||
       route==='ecology'&&shore!=='relocated')||completed!==null&&(!water||completed.digest!==v.digest||axe!==null))return null;
  return Object.freeze({seq,digest:v.digest,route,downstream,intake,axe,fit,parcel,shore,water,completed});
}
export function readDawnOwnCreekOrchardChapterReceipt(v:unknown):DawnOwnCreekOrchardChapterReceipt|null{
  if(!plain(v)||!keys(v,['action','ref','attemptEpoch','seq','digest'])||!isDawnOwnCreekOrchardChapterOp(v.action)||
     !dawnOwnWaterRef(v.ref)||!dawnOwnWaterRef(v.attemptEpoch)||v.ref===v.attemptEpoch||!natural(v.seq,1,64)||!digest(v.digest))return null;
  return Object.freeze({action:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch,seq:v.seq,digest:v.digest});
}
const localBounds:Readonly<Record<DawnOwnCreekOrchardRegion,readonly[number,number]>>=Object.freeze({
  dawn:[32,24],creek:[96,72],orchard:[48,30],
});
function openingProof(v:unknown,h:OutputHead):DawnOwnBookmarkView|null{
  const m=readDawnOwnBookmarkOutput(JSON.stringify({type:DAWN_OWN_BOOKMARK_OUTPUT,scope:h.scope,actor:h.actor,
    epoch:h.epoch,seq:0,kind:'welcome',view:v}));
  return m?.kind==='welcome'?m.view:null;
}
const eachRoute:Readonly<Record<typeof routes[number],ReadonlySet<DawnOwnCreekOrchardChapterOp>>>={
  repair:new Set<DawnOwnCreekOrchardChapterOp>(['borrow-workshop-axe','return-workshop-axe','gather-pine','gather-stones','gather-grass-west','gather-grass-east','craft-boards','craft-rope',
    'fit-rope','fit-stone','release-fit','repair-water']),
  courier:new Set<DawnOwnCreekOrchardChapterOp>(['take-post','stamp-post','receive-post','return-post','courier-water']),
  ecology:new Set<DawnOwnCreekOrchardChapterOp>(['borrow-workshop-axe','return-workshop-axe','gather-pine','gather-grass-west','gather-grass-east','craft-boards','craft-rope',
    'survey-beaver','offer-rack','release-rack','observe-beaver-relocated','ecology-water']),
};
function chapterOffer(op:DawnOwnCreekOrchardChapterOp,v:DawnOwnCreekOrchardChapterView):boolean{
  if(v.completed)return false;
  if(op==='observe-downstream')return !v.downstream;
  if(op==='observe-intake')return !v.intake;
  if(op==='choose-repair'||op==='choose-courier'||op==='choose-ecology')return v.route===null&&!!v.downstream&&!!v.intake;
  if(op==='witness-nursery')return !!v.water;
  if(op==='observe-beaver-relocated')return v.route==='ecology'&&v.shore==='home'&&!v.water;
  if(op==='release-rack')return v.route==='ecology'&&v.shore==='offered'&&!v.water;
  if(op==='return-workshop-axe')return v.route!==null&&eachRoute[v.route].has(op)&&v.axe==='loaned';
  return v.route!==null&&!v.water&&eachRoute[v.route].has(op);
}
function crossingOffer(op:DawnOwnCreekOrchardCrossingOp,visit:DawnOwnCreekOrchardVisit,region:DawnOwnCreekOrchardRegion,
    x:number,y:number,opening:DawnOwnBookmarkView|null,chapter:DawnOwnCreekOrchardChapterView|null):boolean{
  const ix=Math.floor(x),iy=Math.floor(y);
  switch(op){
    case 'depart-west':return visit===0&&region==='dawn'&&!!opening?.returnBookmark.bookmark&&ix===2&&iy===12;
    case 'depart-north':return visit===1&&region==='creek'&&!!chapter?.completed&&ix===88&&iy===0;
    case 'return-north':return visit===2&&region==='orchard'&&ix===4&&iy===16;
    case 'return-west':return (visit===1||visit===3)&&region==='creek'&&ix===0&&iy===34;
  }
}
function viewOf(v:unknown,h:OutputHead):DawnOwnCreekOrchardView|null{
  const visit=h.visit;
  if(!plain(v)||!keys(v,['visit','region','frame','x','y','move','opening','held','offers','crossings','chapter'])||
     v.visit!==visit||!oneOf(v.region,DAWN_OWN_CREEK_ORCHARD_REGIONS)||!natural(v.frame)||
     !coord(v.x,localBounds[v.region][0])||!coord(v.y,localBounds[v.region][1])||typeof v.move!=='boolean'||
     !Array.isArray(v.offers)||v.offers.length>16)return null;
  const {region,frame,x,y,move}=v;
  const crossings=crossingHistory(v.crossings,visit,region);
  if(!crossings)return null;
  const chapter=visit===0?null:readDawnOwnCreekOrchardChapterView(v.chapter);
  if(visit===0?v.chapter!==null:!chapter||crossings.some(r=>r.action==='depart-north')&&!chapter.completed)return null;
  const opening=visit===0?openingProof(v.opening,h):null;
  if(visit===0?(!opening||opening.frame!==frame||opening.x!==x||opening.y!==y||opening.move!==move):v.opening!==null)return null;
  const held=readDawnOwnCreekOrchardAttempt(v.held);
  if(v.held!==null&&(!held||move||v.offers.length!==0||!actAt(held.command.op,visit)))return null;
  if(held&&local(held.command)){
    if(!opening?.held||!equalDawnOwnCreekOrchardAttempt(held,opening.held))return null;
  }else if(opening?.held)return null;
  if(held&&isDawnOwnCreekOrchardCrossingCommand(held.command)&&held.command.op==='return-north'&&region!=='orchard')return null;
  const offers:DawnOwnCreekOrchardOffer[]=[],seen=new Set<DawnOwnCreekOrchardOp>(),refs=new Set<string>();
  for(const o of v.offers){
    if(!plain(o)||!keys(o,['op','offer'])||!dawnOwnWaterRef(o.offer))return null;
    let op:DawnOwnCreekOrchardOp;
    if(isDawnOwnCreekOrchardCrossingOp(o.op)){
      op=o.op;if(!crossingOffer(op,visit,region,x,y,opening,chapter))return null;
    }else if(isDawnOwnCreekOrchardChapterOp(o.op)){
      op=o.op;if(visit!==1||region!=='creek'||!chapter||!chapterOffer(op,chapter))return null;
    }else{
      const match=opening?.offers.find(a=>a.op===o.op&&a.offer===o.offer);
      if(!match)return null;op=match.op;
    }
    if(seen.has(op)||refs.has(o.offer)||held)return null;
    seen.add(op);refs.add(o.offer);offers.push(Object.freeze({op,offer:o.offer}));
  }
  if(opening?.offers.some(o=>!offers.some(a=>a.op===o.op&&a.offer===o.offer)))return null;
  return Object.freeze({visit,region,frame,x,y,move,opening,held,chapter,crossings,offers:Object.freeze(offers)});
}
export function readDawnOwnCreekOrchardOutput(raw:unknown):DawnOwnCreekOrchardOutput|null{
  const v=json(raw,12288);
  if(!v||v.type!==DAWN_OWN_CREEK_ORCHARD_OUTPUT||!dawnOwnWaterScope(v.scope)||!dawnOwnWaterActor(v.actor)||
    !dawnOwnWaterRef(v.epoch)||!isDawnOwnCreekOrchardVisit(v.visit)||!natural(v.seq))return null;
  const h={type:DAWN_OWN_CREEK_ORCHARD_OUTPUT,scope:v.scope,actor:v.actor,epoch:v.epoch,visit:v.visit,seq:v.seq} as const;
  const names=['type','kind','scope','actor','epoch','visit','seq'];
  if(v.kind==='wait'&&keys(v,names))return Object.freeze({...h,kind:'wait'});
  if(v.kind==='welcome'&&v.seq===0&&keys(v,[...names,'view'])){
    const view=viewOf(v.view,h);return view?Object.freeze({...h,seq:0,kind:'welcome',view}):null;
  }
  if(v.seq===0)return null;
  if(v.kind==='view'&&keys(v,[...names,'view'])){
    const view=viewOf(v.view,h);return view?Object.freeze({...h,kind:'view',view}):null;
  }
  if(v.kind==='handoff'&&keys(v,[...names,'receipt'])){
    const receipt=readDawnOwnCreekOrchardCrossingReceipt(v.receipt);
    return receipt&&receipt.fromVisit===v.visit&&receipt.attemptEpoch===v.epoch?
      Object.freeze({...h,kind:'handoff',receipt}):null;
  }
  if(v.kind!=='result'||!keys(v,[...names,'command','attemptEpoch','outcome','view','postalReceipt','bookmarkReceipt','crossingReceipt','chapterReceipt'])||
     !dawnOwnWaterRef(v.attemptEpoch)||!oneOf(v.outcome,outcomes))return null;
  const command=readDawnOwnCreekOrchardCommand(v.command),view=viewOf(v.view,h);
  if(!command||!checkAt(command.op,v.visit)||!local(command)&&command.ref===v.attemptEpoch||(v.view!==null&&!view))return null;
  const wanted={command,attemptEpoch:v.attemptEpoch};
  let postalReceipt:DawnOwnPostalReceipt|null=null,bookmarkReceipt:DawnOwnBookmarkReceipt|null=null,
    crossingReceipt:DawnOwnCreekOrchardCrossingReceipt|null=null,chapterReceipt:DawnOwnCreekOrchardChapterReceipt|null=null;
  if(isDawnOwnCreekOrchardCrossingCommand(command)){
    if(v.postalReceipt!==null||v.bookmarkReceipt!==null||v.chapterReceipt!==null||v.outcome==='committed')return null;
    crossingReceipt=readDawnOwnCreekOrchardCrossingReceipt(v.crossingReceipt);
    if(v.outcome==='historical'){
      if(!crossingReceipt||!dawnOwnCreekOrchardReceiptMatches(crossingReceipt,wanted)||crossingReceipt.fromVisit>v.visit||
         view&&(!sameDawnOwnCreekOrchardCrossingReceipt(crossingReceipt,view.crossings[crossingReceipt.fromVisit])||
           view.held!==null&&!equalDawnOwnCreekOrchardAttempt(view.held,wanted)))return null;
    }else if(v.crossingReceipt!==null||v.outcome==='not-run'&&
      (!view||view.held||view.crossings.some(r=>r.ref===command.ref)))return null;
    if(v.outcome==='unconfirmed'&&view&&(!view.held||!equalDawnOwnCreekOrchardAttempt(view.held,wanted)))return null;
  }else if(isDawnOwnCreekOrchardChapterCommand(command)){
    if(v.postalReceipt!==null||v.bookmarkReceipt!==null||v.crossingReceipt!==null)return null;
    chapterReceipt=readDawnOwnCreekOrchardChapterReceipt(v.chapterReceipt);
    if(v.outcome==='committed'||v.outcome==='historical'){
      if(!chapterReceipt||!dawnOwnCreekOrchardReceiptMatches(chapterReceipt,wanted))return null;
      if(v.outcome==='committed'&&(v.visit!==1||v.epoch!==v.attemptEpoch||!view?.chapter||!!view.held||
        chapterReceipt.seq!==view.chapter.seq||chapterReceipt.digest!==view.chapter.digest))return null;
      if(v.outcome==='historical'&&view&&(!view.chapter||chapterReceipt.seq>view.chapter.seq||
        chapterReceipt.seq===view.chapter.seq&&chapterReceipt.digest!==view.chapter.digest||
        view.held!==null&&!equalDawnOwnCreekOrchardAttempt(view.held,wanted)))return null;
    }else if(v.chapterReceipt!==null||v.outcome==='not-run'&&(!view||view.held!==null))return null;
    if(v.outcome==='unconfirmed'&&view&&(!view.held||!equalDawnOwnCreekOrchardAttempt(view.held,wanted)))return null;
  }else{
    if(v.visit!==0||v.crossingReceipt!==null||v.chapterReceipt!==null)return null;
    const parsed=readDawnOwnBookmarkOutput(JSON.stringify({type:DAWN_OWN_BOOKMARK_OUTPUT,scope:h.scope,actor:h.actor,
      epoch:h.epoch,seq:h.seq,kind:'result',command,attemptEpoch:v.attemptEpoch,
      outcome:v.outcome,view:view?.opening??null,postalReceipt:v.postalReceipt,bookmarkReceipt:v.bookmarkReceipt}));
    if(parsed?.kind!=='result'||view?.held&&!local(view.held.command))return null;
    postalReceipt=parsed.postalReceipt;bookmarkReceipt=parsed.bookmarkReceipt;
  }
  return Object.freeze({...h,kind:'result',...wanted,outcome:v.outcome,view,postalReceipt,bookmarkReceipt,crossingReceipt,chapterReceipt});
}
export function equalDawnOwnCreekOrchardCrossings(a:DawnOwnCreekOrchardView,b:DawnOwnCreekOrchardView):boolean{
  return a.visit===b.visit&&a.region===b.region&&a.crossings.length===b.crossings.length&&
    a.crossings.every((r,i)=>sameDawnOwnCreekOrchardCrossingReceipt(r,b.crossings[i]));
}
export function equalDawnOwnCreekOrchardProgress(a:DawnOwnCreekOrchardView,b:DawnOwnCreekOrchardView):boolean{
  return equalDawnOwnCreekOrchardCrossings(a,b)&&JSON.stringify(a.chapter)===JSON.stringify(b.chapter)&&
    (a.opening===null?b.opening===null:b.opening!==null&&equalDawnOwnSelectedProgress(a.opening,b.opening));
}

/** Genuine current @5 display may advance the autonomous protected beaver's
 * three native checkpoints while the owner moves. These are observational
 * phases, not browser actions, and never substitute for the owner's later
 * separate observation. One real move can advance at most one phase. */
export function dawnOwnCreekOrchardNativeCheckpointProgress(a:DawnOwnCreekOrchardView,b:DawnOwnCreekOrchardView,
    maxSteps:1|3):boolean{
  if(!equalDawnOwnCreekOrchardCrossings(a,b)||a.visit!==1||a.region!=='creek'||a.opening!==null||b.opening!==null||
     a.held!==null||b.held!==null||!a.chapter||!b.chapter||!a.move||!b.move)return false;
  const x=a.chapter,y=b.chapter;
  if(x.route!=='ecology'||y.route!=='ecology'||x.water!==null||y.water!==null||x.completed!==null||y.completed!==null)return false;
  const phases:readonly (typeof shores[number]|null)[]=['offered','carrying','deposited','home'];
  const old=phases.indexOf(x.shore),next=phases.indexOf(y.shore),steps=next-old;
  if(old<0||next<0||steps<1||steps>maxSteps||y.seq-x.seq!==steps||y.digest===x.digest||b.frame-a.frame<steps)return false;
  const fixed=(v:DawnOwnCreekOrchardChapterView)=>[v.route,v.downstream,v.intake,v.axe,v.fit,v.parcel,v.water,v.completed];
  return JSON.stringify(fixed(x))===JSON.stringify(fixed(y));
}
