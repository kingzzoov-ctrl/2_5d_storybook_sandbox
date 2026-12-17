// Only formal first-chapter content. Outside author maps are not admissible.
import { R2_CAMPAIGN_BOOK, r2ChapterOrders } from '../../../shared/content/r2_campaign_book.ts';
import { DAWN_TOWN_VERSION } from './chapters/dawn_town_scene.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './chapters/creek_bay_hydraulics.ts';

import { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE } from './r2_production_regions.ts';
export { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE };
const MAP=Object.freeze({'dawn-town':DAWN_TOWN_VERSION,'creek-bay':CREEK_BAY_HYDRAULIC_MAP_VERSION});
export const R2_REGISTERED_REGION_KEYS=Object.freeze(['dawn-town','creek-bay'] as const);
type Region=typeof R2_REGISTERED_REGION_KEYS[number];
function known(raw:unknown):raw is Region { return typeof raw==='string'&&Object.hasOwn(MAP,raw); }

const catalog=new Map(R2_REGISTERED_REGION_KEYS.map(key=>[key,Object.freeze({
  regionKey:key, mapVersion:MAP[key], title:R2_CAMPAIGN_BOOK[key].title,
  fixedOrderIds:Object.freeze(r2ChapterOrders(key).map(b=>b.fixedId)),
  normalEntry:false as const,
})] as const));

/** Installation-owned identity of an already opened world, not a client request.
 * These fields describe the accepted save header; no lookup by browser actor id. */
export interface R2OpenedContentDomain {
  readonly worldNamespace:string; readonly contentRevision:string;
  readonly worldSaveId:string; readonly saveEpoch:string;
  readonly regionKey:string; readonly mapVersion:string;
}
export interface R2ContentHostPort {
  /** Both getters are provided by trusted host installation, not a transport.
   * Missing store/host is a real absence. Neither reader may fabricate a header. */
  readRoomDomain():Readonly<R2OpenedContentDomain>|null;
  readOpenedSaveDomain():Readonly<R2OpenedContentDomain>|null;
}
const token=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
function supports(d:R2OpenedContentDomain|null):d is R2OpenedContentDomain {
  return !!d && d.worldNamespace===R2_REGION_NAMESPACE && d.contentRevision===R2_REGION_CONTENT_REVISION
    && token(d.worldSaveId) && token(d.saveEpoch) && known(d.regionKey) && d.mapVersion===MAP[d.regionKey];
}
function same(a:R2OpenedContentDomain,b:R2OpenedContentDomain) {
  return a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId
    &&a.saveEpoch===b.saveEpoch&&a.regionKey===b.regionKey&&a.mapVersion===b.mapVersion;
}
const refused=(reason:'no-host-or-save'|'unknown-content'|'domain-mismatch'|'retired')=>
  Object.freeze({status:'unbound' as const, reason, normalEntry:false as const});

/** Static first-chapter metadata is not a player admission. */
export function r2RegionContentFor(key:unknown) { return known(key)?catalog.get(key)!:null; }

/** Pin room and save from their own read ports. Revalidate on every use;
 * an old binding cannot silently start describing a replacement world or region. */
export function bindR2RegionContent(host:R2ContentHostPort) {
  function read() {
    try {
      const room=host.readRoomDomain(),save=host.readOpenedSaveDomain();
      if (!room||!save) return refused('no-host-or-save');
      if (!supports(room)||!supports(save)) return refused('unknown-content');
      if (!same(room,save)) return refused('domain-mismatch');
      return {status:'matched' as const,domain:Object.freeze({
        worldNamespace:room.worldNamespace,contentRevision:room.contentRevision,worldSaveId:room.worldSaveId,
        saveEpoch:room.saveEpoch,regionKey:room.regionKey,mapVersion:room.mapVersion})};
    } catch { return refused('no-host-or-save'); }
  }
  const first=read();
  if (first.status!=='matched') return first;
  let retired=false;
  return Object.freeze({ status:'content-bound' as const, normalEntry:false as const,
    current() {
      if (retired) return refused('retired');
      const next=read();
      if (next.status!=='matched' || !same(first.domain,next.domain)) {retired=true;return refused('retired');}
      const region=r2RegionContentFor(next.domain.regionKey)!;
      return Object.freeze({status:'current-content' as const, region,normalEntry:false as const});
    },
    retire() {retired=true;},
  });
}
