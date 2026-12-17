// Registration of real room and service instances, never an admission or a route grant.
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { DAWN_TOWN_VERSION } from './chapters/dawn_town_scene.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './chapters/creek_bay_hydraulics.ts';
import { ORCHARD_MAP } from './chapters/orchard_valley_scene.ts';

export const R2_REGION_CONTENT_REVISION='r2-region-content-set@1';
export const R2_REGION_NAMESPACE='storybook-r2';

export const R2_PRODUCTION_REGION_KEYS=Object.freeze([
  'dawn-town','creek-bay','orchard-valley','crimson-windpass','night-kiln','salt-tide-strait',
  'sugar-tide-shoal','cloud-cable-isles','clockwork-archive',
] as const);
export type R2ProductionRegion=typeof R2_PRODUCTION_REGION_KEYS[number];
// Only these reviewed geography versions are installable here. Adding more
// requires a named registered production map, not just an author scene ID.
const approved:Readonly<Partial<Record<R2ProductionRegion,string>>>=Object.freeze({
  'dawn-town':DAWN_TOWN_VERSION,'creek-bay':CREEK_BAY_HYDRAULIC_MAP_VERSION,'orchard-valley':ORCHARD_MAP,
});
const keys:ReadonlySet<unknown>=new Set(R2_PRODUCTION_REGION_KEYS);
export const isR2ProductionRegion=(v:unknown):v is R2ProductionRegion=>keys.has(v);
export type R2RegionServices=Readonly<Record<'fixedChapter'|'gameplay',()=>readonly string[]>>;
export type R2ProductionSave=Readonly<{worldNamespace:typeof R2_REGION_NAMESPACE;
  contentRevision:typeof R2_REGION_CONTENT_REVISION;worldSaveId:string;saveEpoch:string}>;
type RoomHeader=Readonly<R2ProductionSave&{region:R2ProductionRegion;mapVersion:string;roomId:string}>;
type RealRoom=Readonly<{
  /** Actual, still-open room metadata, not an author layout or a requester header. */
  current():Readonly<{db:SqlConnection;room:RoomHeader}>|null;
  services:R2RegionServices;
}>;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(v);
const same=(a:R2ProductionSave,b:R2ProductionSave)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

export function createR2ProductionRegions(db:SqlConnection,save:R2ProductionSave,
  opened:()=>Readonly<{db:SqlConnection;domain:R2ProductionSave}>|null){
  const pin=Object.freeze({...save});
  if(pin.worldNamespace!==R2_REGION_NAMESPACE||pin.contentRevision!==R2_REGION_CONTENT_REVISION||
     !id(pin.worldSaveId)||!id(pin.saveEpoch))throw Error('R2 world must bind a real versioned save');
  const rooms=new Map<R2ProductionRegion,{expected:RoomHeader;port:RealRoom;retired:boolean}>();
  const roomIds=new Set<string>();
  let closed=false;
  function saveStillOpen(){
    if(closed)return false;
    try{
      const s=opened();
      if(s?.db===db&&same(pin,s.domain))return true;
    }catch { /* Ambiguous realm is not usable. */ }
    closed=true;return false;
  }
  function live(expected:RoomHeader,port:RealRoom){
    if(!saveStillOpen())return false;
    try{
      const n=port.current();
      return n?.db===db&&same(n.room,pin)&&n.room.region===expected.region&&
        n.room.mapVersion===expected.mapVersion&&n.room.roomId===expected.roomId;
    }catch{return false;}
  }
  function current(region:R2ProductionRegion){
    const r=rooms.get(region);
    if(!r||r.retired)return null;
    if(!live(r.expected,r.port)){r.retired=true;return null;}
    return r;
  }
  const serviceKeys=(read:()=>readonly string[])=>{
    try{const result=read();return Object.freeze(Array.isArray(result)?[...new Set(result.filter(id))]:[]);}
    catch{return Object.freeze([] as string[]);}
  };
  return Object.freeze({
    register(region:R2ProductionRegion,mapVersion:string,roomId:string,port:RealRoom){
      if(!isR2ProductionRegion(region)||approved[region]!==mapVersion||!id(roomId)||rooms.has(region)||roomIds.has(roomId))return false;
      const expected=Object.freeze({...pin,region,mapVersion,roomId});
      if(!live(expected,port))return false;
      rooms.set(region,{expected,port,retired:false});roomIds.add(roomId);return true;
    },
    accepts(region:R2ProductionRegion,mapVersion:string){return current(region)?.expected.mapVersion===mapVersion;},
    /** Status only: never exposes raw witnesses, movement authority, or a room object. */
    regions(){
      return Object.freeze(R2_PRODUCTION_REGION_KEYS.map(region=>{
        const r=current(region);
        const fixedChapter=r?serviceKeys(r.port.services.fixedChapter):Object.freeze([] as string[]);
        const gameplay=r?serviceKeys(r.port.services.gameplay):Object.freeze([] as string[]);
        const requirements = !r ? ['production-room','fixed-chapter','gameplay'] :
          [...(!fixedChapter.length?['fixed-chapter']:[]),...(!gameplay.length?['gameplay']:[])];
        return Object.freeze({region,mapVersion:r?.expected.mapVersion??null,status:r?'room-registered':'closed',
          fixedChapter,gameplay,closedRequirements:Object.freeze(requirements),publicEntry:false as const});
      }));
    },
    retire(){closed=true;rooms.clear();roomIds.clear();},
  });
}
