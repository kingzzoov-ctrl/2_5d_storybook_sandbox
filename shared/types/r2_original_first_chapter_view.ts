/** Read-only UI framing for the already trusted original D0/C1 report.
 * Epochs order a display; they are not sessions, handle IDs or game authority.
 * Only the optional formal service with its verified original C/H may emit
 * these snapshots. This module does not add an incoming or outgoing route. */
export const ORIGINAL_FIRST_CHAPTER_VIEW='r2-original-first-chapter-view@1';
export const ORIGINAL_FIRST_CHAPTER_SEAT_STATE='r2-original-first-chapter-seat-state@1';
/** Formal sender control for the current verified physical peer only. */
export type OriginalFirstChapterSeatState=Readonly<{
  type:typeof ORIGINAL_FIRST_CHAPTER_SEAT_STATE;viewEpoch:string;state:'bound'|'cleared';
}>;
const dawnStages=[
  'inspect-bucket','confirm-bucket-at-desk','choose-shift','take-original-post',
  'carry-original-post','workshop-shift','review-workshop-order','read-return-lamp',
  'keep-own-bookmark','original-bookmark-recorded',
] as const;
const creekStages=[
  'observe-both-sites','observe-intake','observe-downstream','accept-route',
  'prepare-own-route','consult-intake-after-reclaim','do-own-route-work',
  'witness-at-own-meter','original-witness-recorded',
] as const;
const routes=['repair','courier','ecology'] as const;
const workModes=['self','team'] as const;
export type OriginalDawnView=Readonly<{
  status:'own-original-first-chapter';region:'dawn-town';stage:typeof dawnStages[number];workshopAvailable:boolean;
}>;
export type OriginalCreekView=Readonly<{
  status:'own-original-first-chapter';region:'creek-bay';stage:typeof creekStages[number];
  route:(typeof routes)[number]|null;work:(typeof workModes)[number]|null;recordedPublicSupply:boolean;
}>;
export type OriginalFirstChapterView=OriginalDawnView|OriginalCreekView;
export type OriginalFirstChapterFrame=Readonly<{
  type:typeof ORIGINAL_FIRST_CHAPTER_VIEW;viewEpoch:string;seq:number;current:OriginalFirstChapterView|null;
}>;
type Read=Readonly<{viewEpoch:string;seq:number;current:OriginalFirstChapterView|null}>;

const exact=(v:unknown,names:readonly string[]):v is Record<string,unknown>=>{
  if(v===null||typeof v!=='object'||Array.isArray(v))return false;
  const proto=Object.getPrototypeOf(v),keys=Reflect.ownKeys(v);
  return (proto===null||proto===Object.prototype)&&keys.length===names.length&&names.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&'value' in d&&d.enumerable===true;
  });
};
function includes<T extends string>(values:readonly T[],v:unknown):v is T {
  return typeof v==='string'&&values.some(x=>x===v);
}
export const originalFirstChapterViewEpoch=(v:unknown):v is string=>
  typeof v==='string'&&/^[A-Za-z0-9_-]{24,64}$/.exec(v)?.[0]===v;
export const originalDawnStage=(v:unknown):v is OriginalDawnView['stage']=>includes(dawnStages,v);
export const originalFirstChapterPath=(v:unknown):v is string=>
  typeof v==='string'&&/^\/r2-native\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(v)?.[0]===v;

function snapshot(v:unknown):OriginalFirstChapterView|null {
  if(exact(v,['status','region','stage','workshopAvailable'])&&v.status==='own-original-first-chapter'&&
     v.region==='dawn-town'&&includes(dawnStages,v.stage)&&typeof v.workshopAvailable==='boolean'){
    if(v.stage==='workshop-shift'&&!v.workshopAvailable)return null;
    return Object.freeze({status:v.status,region:v.region,stage:v.stage,workshopAvailable:v.workshopAvailable});
  }
  if(exact(v,['status','region','stage','route','work','recordedPublicSupply'])&&v.status==='own-original-first-chapter'&&
     v.region==='creek-bay'&&includes(creekStages,v.stage)&&(v.route===null||includes(routes,v.route))&&
     (v.work===null||includes(workModes,v.work))&&typeof v.recordedPublicSupply==='boolean'){
    if((v.stage==='consult-intake-after-reclaim'&&v.route!=='courier')||
       ((v.stage==='prepare-own-route'||v.stage==='do-own-route-work'||v.work!==null)&&v.route===null)||
       ((v.stage==='witness-at-own-meter'||v.stage==='original-witness-recorded')!==(v.work!==null)))return null;
    return Object.freeze({status:v.status,region:v.region,stage:v.stage,route:v.route,work:v.work,
      recordedPublicSupply:v.recordedPublicSupply});
  }
  return null;
}

/** Process only native messages of the selected formal socket. This strictly
 * checks data; it cannot decide whether a socket really owns a seat. */
export function readOriginalFirstChapterSeatState(raw:unknown):OriginalFirstChapterSeatState|null {
  if(typeof raw!=='string'||raw.length<1||raw.length>256)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['type','viewEpoch','state'])||v.type!==ORIGINAL_FIRST_CHAPTER_SEAT_STATE||
       !originalFirstChapterViewEpoch(v.viewEpoch)||(v.state!=='bound'&&v.state!=='cleared'))return null;
    return Object.freeze({type:ORIGINAL_FIRST_CHAPTER_SEAT_STATE,viewEpoch:v.viewEpoch,state:v.state});
  }catch{return null;}
}

/** Bad or unavailable data on a known envelope cannot keep an old objective
 * displayed. A different/invalid envelope is not evidence about this view. */
export function readOriginalFirstChapterFrame(raw:unknown):Read|null {
  if(typeof raw!=='string'||raw.length<1||raw.length>2048)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(v===null||typeof v!=='object'||Array.isArray(v))return null;
    const field=(key:string):unknown=>Object.getOwnPropertyDescriptor(v,key)?.value;
    const epoch=field('viewEpoch'),seq=field('seq');
    if(field('type')!==ORIGINAL_FIRST_CHAPTER_VIEW||!originalFirstChapterViewEpoch(epoch)||
       typeof seq!=='number'||!Number.isSafeInteger(seq)||seq<1)return null;
    const current=exact(v,['type','viewEpoch','seq','current'])?snapshot(v.current):null;
    return Object.freeze({viewEpoch:epoch,seq,current});
  }catch{return null;}
}
