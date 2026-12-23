/** Evidence only. A true per-person native maintenance action is not a
 * party enrollment, shared completion, chapter witness or permission. */
export type CreekNativeMaintenanceKind = 'd1-filter-install' | 'd3-shore-sign';
type Scope = Readonly<{
  worldNamespace: string; worldSaveId: string; saveEpoch: string; contentRevision: string; mapVersion: string;
}>;
type Work = Readonly<{
  kind: CreekNativeMaintenanceKind; scope: Scope; actorId: string; workId: string;
  waterId: string; waterRevision: number; terrainRevision: number;
}>;
export type CreekMaintenanceVisitAuthority<S> = Readonly<{
  roomId: string;
  /** The native host verifies the durable visit, original writer and live body. */
  ownVisit(session:S, actorId:string, phase:'idle'|'active'):Readonly<{visit:number;frame:number}>|null;
}>;
type Stamp = readonly [
  format:1, kind:CreekNativeMaintenanceKind, roomId:string, namespace:string,
  save:string, epoch:string, content:string, map:string, actor:string, visit:number,
  work:string, water:string, waterRevision:number, terrainRevision:number, frame:number,
];
export type CreekNativeMaintenanceFact = Work & Readonly<{roomId:string;visit:number;frame:number}>;
const key=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._/@-]{0,127}$/.test(x);
const integer=(x:unknown,min:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;

function stamp(roomId:string,work:Work,visit:unknown,frame:unknown):Stamp|null {
  const s=work.scope;
  if((work.kind!=='d1-filter-install'&&work.kind!=='d3-shore-sign')||
     s.worldNamespace!=='storybook-r2'||!key(roomId)||!key(s.worldSaveId)||!key(s.saveEpoch)||
     !key(s.contentRevision)||!key(s.mapVersion)||!key(work.actorId)||!key(work.workId)||!key(work.waterId)||
     !integer(visit,1)||!integer(work.waterRevision,1)||!integer(work.terrainRevision,0)||!integer(frame,0))return null;
  return Object.freeze([1,work.kind,roomId,s.worldNamespace,s.worldSaveId,s.saveEpoch,s.contentRevision,s.mapVersion,
    work.actorId,visit,work.workId,work.waterId,work.waterRevision,work.terrainRevision,frame] as const);
}

/** Invoked only beside the original successful write, inside its own root.
 * Unknown optional provenance never blocks that original solo operation. */
export function captureCreekMaintenanceVisit<S>(
  authority:CreekMaintenanceVisitAuthority<S>|undefined,session:S,work:Work,
):Stamp|null {
  try {
    const active=authority?.ownVisit(session,work.actorId,'active');
    return authority===undefined||!active?null:stamp(authority.roomId,work,active.visit,active.frame);
  } catch {return null;}
}

/** Read a committed recorded visit. Current visit is only compared against
 * the saved visit; it is never a substitute for an absent historical field. */
export function readCreekMaintenanceVisit<S>(
  authority:CreekMaintenanceVisitAuthority<S>|undefined,session:S,work:Work,raw:unknown,phase:'idle'|'active'='idle',
):CreekNativeMaintenanceFact|null {
  try {
    if(authority===undefined||!Array.isArray(raw)||!integer(raw[14],0))return null;
    const frame=raw[14],active=authority.ownVisit(session,work.actorId,phase);
    if(active===null)return null;
    const {visit}=active,expected=stamp(authority.roomId,work,visit,frame);
    if(expected===null||raw.length!==expected.length||expected.some((part,i)=>part!==raw[i]))return null;
    return Object.freeze({...work,scope:Object.freeze({...work.scope}),roomId:authority.roomId,visit,frame});
  } catch {return null;}
}
