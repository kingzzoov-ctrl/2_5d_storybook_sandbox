/** Narrow text protocol for the selected formal Dawn opening only.
 * The client supplies an intent, never a coordinate, actor, role or duration. */
import { originalDawnStage,originalFirstChapterViewEpoch,type OriginalDawnView } from './r2_original_first_chapter_view.ts';

export const ORIGINAL_DAWN_INPUT='r2-original-dawn-input@1';
export const ORIGINAL_DAWN_SCENE='r2-original-dawn-scene@1';
export const ORIGINAL_DAWN_WIDTH=32, ORIGINAL_DAWN_HEIGHT=24;
const directions=['up','right','down','left'] as const;
export type OriginalDawnDirection=typeof directions[number];
export const ORIGINAL_DAWN_SITES=['bucket','briefing','dispatch','relay','lamp','returnBoard'] as const;
type Site=typeof ORIGINAL_DAWN_SITES[number];
export type OriginalDawnSite=Site;
export const ORIGINAL_DAWN_ACTION_SITE=Object.freeze({
  'inspect-bucket':'bucket','confirm-at-desk':'briefing','choose-postal':'briefing',
  'take-post':'dispatch','return-post':'dispatch','deliver-post':'relay',
  'read-lamp':'lamp','keep-bookmark':'returnBoard',
} satisfies Record<string,Site>);
export type OriginalDawnInteraction=keyof typeof ORIGINAL_DAWN_ACTION_SITE;
export function originalDawnActions(stage:OriginalDawnView['stage']):readonly OriginalDawnInteraction[]{
  switch(stage){
    case 'inspect-bucket':return ['inspect-bucket'];
    case 'confirm-bucket-at-desk':return ['confirm-at-desk'];
    case 'choose-shift':case 'workshop-shift':return ['choose-postal'];
    case 'take-original-post':return ['take-post'];
    case 'carry-original-post':return ['deliver-post','return-post'];
    case 'read-return-lamp':return ['read-lamp'];
    case 'keep-own-bookmark':return ['keep-bookmark'];
    default:return [];
  }
}
const outcomes=['applied','blocked','out-of-reach','wrong-step','not-ready','unavailable'] as const;
export type OriginalDawnOutcome=typeof outcomes[number];
export type OriginalDawnInput=Readonly<{type:typeof ORIGINAL_DAWN_INPUT;viewEpoch:string;seq:number}&(
  {op:'move';direction:OriginalDawnDirection}|{op:OriginalDawnInteraction})>;
export type OriginalDawnFoot=Readonly<{tick:number;x:number;y:number;canAct:boolean;reachable:readonly Site[]}>;
export type OriginalDawnBoard=Readonly<{terrain:string;sites:readonly Readonly<{site:Site;x:number;y:number}>[]}>;
export type OriginalDawnScene=Readonly<OriginalDawnFoot&OriginalDawnBoard&{stage:OriginalDawnView['stage']}>;
export type OriginalDawnAck=Readonly<{seq:number;outcome:OriginalDawnOutcome}>;
export type OriginalDawnFrame=Readonly<{type:typeof ORIGINAL_DAWN_SCENE;viewEpoch:string;seq:number;
  current:OriginalDawnScene|null;ack:OriginalDawnAck|null}>;

const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&
  keys.every(k=>Object.hasOwn(v,k));
const isWord=<T extends string>(words:readonly T[],v:unknown):v is T=>typeof v==='string'&&words.some(w=>w===v);
const seq=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const tick=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const inRange=(n:unknown,max:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<max;
function json(raw:unknown,limit:number):unknown {
  if(typeof raw!=='string'||raw.length<1||raw.length>limit)return null;
  try{return JSON.parse(raw);}catch{return null;}
}
const scope=['type','viewEpoch','seq'] as const;
export function readOriginalDawnInput(raw:unknown):OriginalDawnInput|null{
  const p=json(raw,256);
  if(!obj(p)||p.type!==ORIGINAL_DAWN_INPUT||!originalFirstChapterViewEpoch(p.viewEpoch)||!seq(p.seq))return null;
  const head={type:ORIGINAL_DAWN_INPUT,viewEpoch:p.viewEpoch,seq:p.seq} as const;
  if(p.op==='move'&&exact(p,[...scope,'op','direction'])&&isWord(directions,p.direction))
    return Object.freeze({...head,op:'move',direction:p.direction});
  if(typeof p.op==='string'&&Object.hasOwn(ORIGINAL_DAWN_ACTION_SITE,p.op)&&exact(p,[...scope,'op']))
    return Object.freeze({...head,op:p.op as OriginalDawnInteraction});
  return null;
}
function scene(p:unknown):OriginalDawnScene|null {
  if(!obj(p)||!exact(p,['tick','x','y','canAct','reachable','terrain','sites','stage'])||
     !tick(p.tick)||!inRange(p.x,ORIGINAL_DAWN_WIDTH)||!inRange(p.y,ORIGINAL_DAWN_HEIGHT)||
     typeof p.canAct!=='boolean'||!originalDawnStage(p.stage)||
     typeof p.terrain!=='string'||p.terrain.length!==ORIGINAL_DAWN_WIDTH*ORIGINAL_DAWN_HEIGHT||
     /[^drwo]/.test(p.terrain)||!Array.isArray(p.sites)||p.sites.length>ORIGINAL_DAWN_SITES.length||
     !Array.isArray(p.reachable)||p.reachable.length>ORIGINAL_DAWN_SITES.length)return null;
  const sites:OriginalDawnBoard['sites'][number][]=[],known=new Set<Site>(),pos=new Set<string>();
  for(const one of p.sites){
    if(!obj(one)||!exact(one,['site','x','y'])||!isWord(ORIGINAL_DAWN_SITES,one.site)||
       !inRange(one.x,ORIGINAL_DAWN_WIDTH)||!inRange(one.y,ORIGINAL_DAWN_HEIGHT)||
       !Number.isInteger(one.x)||!Number.isInteger(one.y)||known.has(one.site)||pos.has(one.x+','+one.y))return null;
    known.add(one.site);pos.add(one.x+','+one.y);
    sites.push(Object.freeze({site:one.site,x:one.x,y:one.y}));
  }
  const reachable:Site[]=[];
  for(const site of p.reachable){
    if(!isWord(ORIGINAL_DAWN_SITES,site)||!known.has(site)||reachable.includes(site))return null;
    reachable.push(site);
  }
  return Object.freeze({tick:p.tick,x:p.x,y:p.y,canAct:p.canAct,reachable:Object.freeze(reachable),
    terrain:p.terrain,sites:Object.freeze(sites),stage:p.stage});
}
export function readOriginalDawnFrame(raw:unknown):OriginalDawnFrame|null{
  const p=json(raw,4096);
  if(!obj(p)||!exact(p,[...scope,'current','ack'])||p.type!==ORIGINAL_DAWN_SCENE||
     !originalFirstChapterViewEpoch(p.viewEpoch)||!seq(p.seq))return null;
  let ack:OriginalDawnAck|null=null;
  if(p.ack!==null){
    const r=p.ack;
    if(!obj(r)||!exact(r,['seq','outcome'])||!seq(r.seq)||!isWord(outcomes,r.outcome))return null;
    ack=Object.freeze({seq:r.seq,outcome:r.outcome});
  }
  // A bad current image for this exact envelope clears a previous drawing.
  return Object.freeze({type:ORIGINAL_DAWN_SCENE,viewEpoch:p.viewEpoch,seq:p.seq,current:scene(p.current),ack});
}
