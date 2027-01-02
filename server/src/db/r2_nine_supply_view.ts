/** Narrow capability projection for the new lane. This constructs no Room,
 * crosses no seam, and never registers a token in an older edition. */
import type {SqlConnection} from './driver.sqlite.ts';
import {isCurrentNineRootView,isCurrentNineRoomLifecycleView} from './r2_nine_region_file.ts';
import type {NineLocation,NineNativeRoom,NineRootView,NineRoomLifecycleView,NineReceipt} from './r2_nine_region_contract.ts';
import {parseDcosBusiness,readNineSupplyCut,type DcosBusinessScope,type NineSupplyCut,type DcosBusinessImage} from './r2_nine_supply_business_journal.ts';
import {parseSupplyFreightJournal,type SupplyFreightJournal,type NineSupplyRoute,type NineSupplyRouteReceipt} from './r2_nine_supply_freight.ts';
import {archiveCaseRelayHex,archiveCaseRelayUuid,archiveCaseRelayKeys} from '../quests/r2_original_archive_case_relay_story.ts';

export type NineSupplyImage=Readonly<{business:DcosBusinessImage;freight:SupplyFreightJournal;freightRaw:string;
  nativeSeal:string|null;clockSeal:string|null}>;
export function nineSupplyScope(s:Pick<NineRoomLifecycleView,'worldSaveId'|'saveEpoch'|'ownerId'|'installation'|'roomIds'>):DcosBusinessScope{
  const {worldSaveId,saveEpoch,ownerId,installation,roomIds:r}=s;
  return Object.freeze({worldSaveId,saveEpoch,ownerId,installation,dawnRoomId:r.dawn,creekRoomId:r.creek,
    orchardRoomId:r.orchard,ferryRoomId:r.ferry,sugarRoomId:r.sugar});
}
export const nineSupplySection=(b:string,f:string,nativeSeal:string|null,clockSeal:string|null)=>
  JSON.stringify({version:'nine-supply-section@1',business:b,freight:f,nativeSeal,clockSeal});
export function readNineSupplyImage(s:Parameters<typeof nineSupplyScope>[0],raw:unknown):NineSupplyImage|null{
  try{
    if(typeof raw!=='string'||raw.length>22_000_000)return null;
    const a:unknown=JSON.parse(raw);
    if(!archiveCaseRelayKeys(a,['version','business','freight','nativeSeal','clockSeal'])||a.version!=='nine-supply-section@1'||
       typeof a.freight!=='string'||(a.nativeSeal!==null&&(typeof a.nativeSeal!=='string'||a.nativeSeal.length>200000))||
       (a.clockSeal!==null&&(typeof a.clockSeal!=='string'||a.clockSeal.length>512))||
       (a.nativeSeal===null)!==(a.clockSeal===null))return null;
    const business=parseDcosBusiness(nineSupplyScope(s),a.business),freight=parseSupplyFreightJournal(a.freight);
    return business&&freight&&nineSupplySection(business.raw,a.freight,a.nativeSeal as string|null,a.clockSeal as string|null)===raw?
      Object.freeze({business,freight,freightRaw:a.freight,nativeSeal:a.nativeSeal as string|null,clockSeal:a.clockSeal as string|null}):null;
  }catch{return null;}
}

type Phase='idle'|'active';
type Operation=NineRootView['operation']|'checkpoint'|'stage'|'settle'|'admit';
type Pin=NonNullable<ReturnType<NineRootView['pinOwner']>>&Readonly<{afk:boolean}>;
const authority=Symbol('nine-region-supply-lane-binding');
export type NineSupplyRoot=Readonly<{[authority]:true}>;
export type NineSupplyRootView=Omit<NineRoomLifecycleView,'current'|'mutationCurrent'>&Readonly<{
  host:NineRootView|null;file:SqlConnection;operation:Operation;visit:number;writerGeneration:number;
  frame:number;tick:number;seatRef:string|null;body:NineRootView['body']|null;
  business:DcosBusinessImage;chapterImage:DcosBusinessImage['chapterImage'];
  orchardWheat:boolean;playerBag:ReadonlyMap<number,number>;freight:SupplyFreightJournal;freightRaw:string;
  businessSeal:string|null;dawnIncumbentSeal:string|null;prior:DcosBusinessImage['prior'];
  chapter:DcosBusinessImage['chapter'];journal:NineSupplyRoute;cut:NineSupplyCut|null;
  current():boolean;moveLease():boolean;withChapterTerrainStage<T>(work:()=>T):T;
  pinOwner():Pin|null;publishBag(before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>):boolean;
}>;
const live=new WeakMap<NineSupplyRoot,NineSupplyRootView>();
const dawnSeal=(nativeSeal:string|null)=>{try{const v=JSON.parse(nativeSeal??'null');return Array.isArray(v)&&typeof v[1]==='string'?v[1]:null;}catch{return null;}};
export function nineSupplyRoute(v:NineRootView,extra?:NineReceipt):NineSupplyRoute|null{
  const receipts:NineSupplyRouteReceipt[]=[];
  for(const h of extra?[...v.history,extra]:v.history){
    if(h.lane!=='world'||!h.target)continue;
    const witness=h.crossing?.supply?.witness;
    const carrying=h.op==='board-k'||h.op==='land-north';
    if(!archiveCaseRelayHex(h.terrainEpochRef)||!archiveCaseRelayHex(h.targetTerrainEpochRef)||
       h.targetFrame===null||!archiveCaseRelayUuid(h.attemptEpoch))return null;
    if(carrying&&(!archiveCaseRelayUuid(witness?.parcelRef)||!archiveCaseRelayHex(witness?.parcelDigest)))return null;
    const parcel=carrying?Object.freeze({ref:witness!.parcelRef as string,digest:witness!.parcelDigest as string}):null;
    receipts.push(Object.freeze({action:h.op,ref:h.ref,attemptEpoch:h.attemptEpoch,transferRef:null,
      fromVisit:h.at.visit,toVisit:h.target.visit,toWriterGeneration:h.target.writerGeneration,
      fromRegion:h.at.region,toRegion:h.target.region,
      from:Object.freeze({roomId:v.roomIds[h.at.region],terrainEpochRef:h.terrainEpochRef,frame:h.frame}),
      to:Object.freeze({roomId:v.roomIds[h.target.region],terrainEpochRef:h.targetTerrainEpochRef,frame:h.targetFrame}),parcel}));
  }
  return Object.freeze({initialWriterGeneration:0,active:Object.freeze({visit:v.visit,region:v.region}),receipts:Object.freeze(receipts)});
}
const aliases:Readonly<Partial<Record<NineRootView['inboundSeam'],NineSupplyCut['stage']>>>=Object.freeze({
  'dawn-start':'dawn-work','west-out':'creek-work','orchard-out':'orchard-work',
  'land-north':'sugar-work','land-k':'orchard-receipt'});
const lanePosition={ 'dawn-work':'dawn','creek-work':'creek','orchard-work':'orchard',
  'sugar-work':'sugar','orchard-receipt':'orchard' } as const;
export function supplyCutOf(v:NineRootView):NineSupplyCut|null{
  const stage=aliases[v.inboundSeam];
  if(!stage||lanePosition[stage]!==v.region||
    stage==='orchard-work'&&v.history.some(r=>r.lane==='world'&&r.op==='land-k'&&r.target&&r.target.visit<v.visit))return null;
  if(stage!=='dawn-work'){
    const h=v.history.find(h=>h.ref===v.inboundRef);
    if(!h||h.lane!=='world'||h.op!==v.inboundSeam||h.target?.visit!==v.visit||
       h.target.writerGeneration!==v.writerGeneration||h.target.region!==v.region)return null;
  }
  return readNineSupplyCut({visit:v.visit,writerGeneration:v.writerGeneration,stage,inboundRef:v.inboundRef});
}
export function asNineSupply<T>(v:NineRoomLifecycleView,i:NineSupplyImage,operation:Operation,work:(r:NineSupplyRoot)=>T):T|null{
  const h=isCurrentNineRootView(v)?v:null;
  if(!h&&!isCurrentNineRoomLifecycleView(v)||!v.current()||(!h&&operation!=='install'&&operation!=='resume'&&operation!=='capture'))return null;
  const route=h?nineSupplyRoute(h):Object.freeze({initialWriterGeneration:0,active:{region:v.region,visit:0},receipts:[]});
  if(!route)return null;
  const r=Object.freeze({[authority]:true as const}),j=i.business;
  const local=Object.freeze({...v,host:h,file:v.raw,operation,visit:h?.visit??0,writerGeneration:h?.writerGeneration??0,
    frame:h?.frame??v.world.frame,tick:h?.tick??v.room.state.meta.tick,seatRef:h?.attemptEpoch??null,body:h?.body??null,
    business:j,chapterImage:j.chapterImage,orchardWheat:j.orchardWheat,playerBag:j.playerBag,freight:i.freight,
    freightRaw:i.freightRaw,businessSeal:i.nativeSeal,dawnIncumbentSeal:dawnSeal(i.nativeSeal),
    prior:j.prior,chapter:j.chapter,journal:route,cut:h?supplyCutOf(h):null,current:()=>v.current(),
    moveLease:()=>!!h&&h.operation==='move'&&h.mutationCurrent(),
    withChapterTerrainStage:<R,>(f:()=>R):R=>{
      if(!h)throw Error('Missing active nine-region terrain root');
      return h.withChapterTerrainStage(f);
    },
    pinOwner:()=>{const p=h?.pinOwner();return p?Object.freeze({...p,afk:v.world.isPlayerAfk(v.ownerId)}):null;},
    publishBag:(before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>)=>h?.publishBag(before,next)===true});
  live.set(r,local);
  try{return work(r);}finally{live.delete(r);}
}
export function readNineSupplyRoot(r:NineSupplyRoot,raw:SqlConnection,phase?:Phase){
  const v=live.get(r);
  return v?.raw===raw&&(phase===undefined||v.phase===phase)&&v.current()?v:null;
}
export function readNineSupplyRoomRoot(r:NineSupplyRoot,op:Operation,room:NineNativeRoom['room'],world:NineNativeRoom['world'],raw:SqlConnection,phase:Phase){
  const v=readNineSupplyRoot(r,raw,phase);
  return v?.room===room&&v.world===world&&(op==='pin'||v.operation===op)?v:null;
}
