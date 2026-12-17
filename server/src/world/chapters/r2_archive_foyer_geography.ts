import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter,isSolidObj } from '../../../../shared/world/passable.ts';
import { losBlocked } from '../vision.ts';
import { ARCHIVE_CHAPTER,ARCHIVE_MAP,ARCHIVE_NODES,ARCHIVE_ROADS,ARCHIVE_SITES,type ArchiveCell } from './clockwork_archive_scene.ts';
import { NIGHT_KILN_CHAPTER } from './night_kiln_scene.ts';
import { KILN_ARCHIVE_EXIT,KILN_ARCHIVE_K9_MAP,KILN_ARCHIVE_FOYER_MAP,KILN_ARCHIVE_WALK } from './kiln_archive_case_scene.ts';
import { SALT_TIDE_CHAPTER } from './salt_tide_strait_scene.ts';
import { SALT_ARCHIVE_CUT,SALT_ARCHIVE_LANDING_MAP,SALT_ARCHIVE_POST,SALT_ARCHIVE_WALK } from './salt_archive_landing_scene.ts';
import type { R2ProductionSave } from '../r2_production_regions.ts';

export const ARCHIVE_PUBLIC_ACCESS='clockwork-foyer-public-return@1';
type Area=typeof ARCHIVE_CHAPTER|typeof NIGHT_KILN_CHAPTER|typeof SALT_TIDE_CHAPTER;
type Foot=Readonly<{x:number;y:number;z:number}>;
type Scope=R2ProductionSave;
export type ArchiveWalkGrid=Readonly<{
  chapter:Area;mapVersion:string;
  cellAt(x:number,y:number):Readonly<TileFields>|null|undefined;
  amountAt(x:number,y:number):number;
}>;
type DockRoom=Scope & ArchiveWalkGrid & Readonly<{arrivalClearAt(actor:string,pos:Foot):boolean}>;
export type ArchivePublicDoor='freight'|'landing';
export const ARCHIVE_ENTRY_PAIRS=Object.freeze({
  'kiln-freight':Object.freeze({origin:NIGHT_KILN_CHAPTER,originMap:KILN_ARCHIVE_K9_MAP,archiveDoor:'freight',
    at:KILN_ARCHIVE_EXIT.anchor,notice:KILN_ARCHIVE_EXIT.at,object:KILN_ARCHIVE_EXIT.obj}),
  'salt-landing':Object.freeze({origin:SALT_TIDE_CHAPTER,originMap:SALT_ARCHIVE_LANDING_MAP,archiveDoor:'landing',
    at:SALT_ARCHIVE_CUT,notice:SALT_ARCHIVE_POST.at,object:SALT_ARCHIVE_POST.obj}),
});
export type ArchiveEntryPair=keyof typeof ARCHIVE_ENTRY_PAIRS;
type DockVisit=Scope & Readonly<{actorId:string;area:Area;mapVersion:string;visit:number;position:Foot;
  /** Owning host's last committed arrival for this SAME visit; not a pass or client claim. */
  previousArrival?:Readonly<{actorId:string;visit:number;route:ArchiveEntryPair;originMap:string;committed:true}>}>;
const caseRelay='clockwork-archive-case-relay-workshop@1';
const archiveMaps=new Set([ARCHIVE_MAP,KILN_ARCHIVE_FOYER_MAP,caseRelay,'clockwork-archive-relay-gallery-study@1']);
const foot=(p:ArchiveCell):Foot=>Object.freeze({x:p[0]+.5,y:p[1]+.5,z:0});
const near=(a:Foot,b:Foot)=>a.z===0&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&Math.abs(a.x-b.x)<=.25&&Math.abs(a.y-b.y)<=.25;
const id=(p:ArchiveCell)=>p.join(',');
const sameScope=(a:Scope,b:Scope)=>!!(a.worldNamespace&&a.contentRevision&&a.worldSaveId&&a.saveEpoch)&&
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
const no=<R extends string>(reason:R)=>Object.freeze({status:'unavailable' as const,reason});
const isFoyer=(g:ArchiveWalkGrid)=>g.chapter===ARCHIVE_CHAPTER&&archiveMaps.has(g.mapVersion);
const closedDial=(g:ArchiveWalkGrid)=>g.cellAt(...ARCHIVE_NODES.closedDial)?.obj===351;
const r=ARCHIVE_ROADS;
const galleryMaps=new Set([caseRelay,'clockwork-archive-relay-gallery-study@1']);
const galleryFoot:ArchiveCell=Object.freeze([46,26] as const);
const gallerySource:ArchiveCell=Object.freeze([46,25] as const);
const galleryApproach=Object.freeze([ARCHIVE_NODES.relay,galleryFoot]);
export type ArchivePublicLeg='tour'|'protected-return'|'inspection-gallery';
const reversed=(r:readonly ArchiveCell[])=>Object.freeze([...r].reverse());
function expandArchiveWalks(parts:readonly (readonly ArchiveCell[])[]) {
  const cells:ArchiveCell[]=[];
  const one=(x:number,y:number):ArchiveCell=>Object.freeze([x,y] as const);
  for (const line of parts) {
    let [x,y]=line[0]!;
    if (!cells.length) cells.push(one(x,y));
    else if (cells.at(-1)!.join(',')!==one(x,y).join(',')) throw Error('Archive path segments no longer meet');
    for(const [nx,ny] of line.slice(1)){
      if(nx!==x&&ny!==y)throw Error('Archive path needs its true orthogonal bends');
      while(nx!==x||ny!==y){x+=Math.sign(nx-x);y+=Math.sign(ny-y);cells.push(one(x,y));}
    }
  }
  return Object.freeze(cells);
}

const toured=Object.freeze({
  freight:expandArchiveWalks([r.freight,r.outbound]),
  landing:expandArchiveWalks([r.landing,r.outbound]),
});
const protectedBack=Object.freeze({
  freight:expandArchiveWalks([r.protectedReturn,reversed(r.freight)]),
  landing:expandArchiveWalks([r.protectedReturn,reversed(r.landing)]),
});
const outside=Object.freeze({
  'kiln-freight':Object.freeze([expandArchiveWalks([reversed(KILN_ARCHIVE_WALK)])]),
  'salt-landing':Object.freeze([expandArchiveWalks([reversed(SALT_ARCHIVE_WALK)])]),
});
const requirements=Object.freeze({boss:false as const,ticket:false as const,evidence:false as const});
/** Serializable coordinates, not runtime-installed rooms, permissions, or dynamic Open flags.
 * Source coordinates are those of the audited local variants, not the base region maps. */
export const ARCHIVE_FOYER_GEOGRAPHY=Object.freeze({
  contract:ARCHIVE_PUBLIC_ACCESS,
  foyerPads:Object.freeze({freight:foot(ARCHIVE_NODES.freight),landing:foot(ARCHIVE_NODES.landing)}),
  approachPairs:ARCHIVE_ENTRY_PAIRS,
  tour:toured,protectedReturn:protectedBack,
  noProductionTransportation:true as const,
  missingCloudLanding:true as const,
});


function dry(g:ArchiveWalkGrid,c:ArchiveCell,obj=0){
  const t=g.cellAt(...c);
  return t?.elev===Elevation.GROUND&&t.base===(g.chapter===NIGHT_KILN_CHAPTER?BaseFluid.ROCK:BaseFluid.GRASS)&&
    t.floor===2&&t.obj===obj&&g.amountAt(...c)===0?t:null;
}
function clear(g:ArchiveWalkGrid,cells:readonly ArchiveCell[]){
  let previous:Readonly<TileFields>|null=null;
  for(const c of cells){
    const t=dry(g,c);
    if(!t||(previous&&(!canEnter(previous,t,0)||!canEnter(t,previous,0))))return false;
    previous=t;
  }
  return true;
}
function seen(g:ArchiveWalkGrid,stand:ArchiveCell,mark:ArchiveCell,obj:number){
  const a=foot(stand),b=foot(mark);
  return !!dry(g,stand)&&!!dry(g,mark,obj)&&Math.hypot(a.x-b.x,a.y-b.y)<=2.4&&
    !losBlocked(a.x,a.y,b.x,b.y,(x,y)=>{
      const t=g.cellAt(x,y);
      return !t||((x!==mark[0]||y!==mark[1])&&isSolidObj(t.obj));
    });
}
const site=(g:ArchiveWalkGrid,key:keyof typeof ARCHIVE_SITES)=>{
  const s=ARCHIVE_SITES[key];return seen(g,ARCHIVE_NODES[s.anchor],s.pos,s.obj);
};

/** Read the existing public hall only. Workshop reach is not workshop operation or an inner-city unlock. */
export function readArchiveFoyerWalk(g:ArchiveWalkGrid,door:ArchivePublicDoor,leg:ArchivePublicLeg){
  if(!isFoyer(g)||!Object.hasOwn(toured,door)||(leg!=='tour'&&leg!=='protected-return'&&leg!=='inspection-gallery'))return no('wrong-foyer-route');
  if(!closedDial(g))return no('uncertified-inner-boundary');
  const gallery=leg==='inspection-gallery';
  if(gallery&&(!galleryMaps.has(g.mapVersion)||!seen(g,galleryFoot,gallerySource,502)))return no('inspection-gallery-not-installed');
  const cells=gallery?expandArchiveWalks([r[door],r.outbound,galleryApproach]):
    leg==='tour'?toured[door]:protectedBack[door];
  if(!clear(g,cells))return no('public-route-blocked');
  const required=leg!=='protected-return'?[door,'roster','reading','relay'] as const:[door,'relief'] as const;
  if(required.some(k=>!site(g,k)))return no('public-foot-facility-missing');
  return Object.freeze({status:'current-public-foyer-walk' as const,contract:ARCHIVE_PUBLIC_ACCESS,door,leg,
    cells,back:reversed(cells),steps:cells.length-1,requirements,innerCityOpen:false as const});
}

/** Public rooms still have two branches. Choose only a reachable existing centerline to get back to a named entrance.
 * This takes no evidence and does not require the workshop or reading desk to still be installed. */
export function readArchiveFoyerReturn(g:ArchiveWalkGrid,pos:Foot,door:ArchivePublicDoor){
  if(!isFoyer(g)||!Object.hasOwn(toured,door)||!closedDial(g)||pos.z!==0||!Number.isFinite(pos.x)||!Number.isFinite(pos.y))
    return no('wrong-foyer-route');
  const origin:ArchiveCell=[Math.floor(pos.x),Math.floor(pos.y)];
  if(!dry(g,origin)||!site(g,door))return no('blocked-foot-or-return-door');
  const adj=new Map<string,Map<string,ArchiveCell>>();
  const add=(from:ArchiveCell,to:ArchiveCell)=>{
    let nx=adj.get(id(from));if(!nx)adj.set(id(from),nx=new Map());
    nx.set(id(to),to);
  };
  for(const line of [toured.freight,toured.landing,protectedBack.freight,protectedBack.landing]){
    for(let i=1;i<line.length;i++){
      const a=line[i-1]!,b=line[i]!;add(a,b);add(b,a);
    }
  }
  if(galleryMaps.has(g.mapVersion)){
    // The already-authored practice gallery's room box and narrow throat; never add Dial or other city floor.
    for(const c of [[40,26],[41,26],[42,26],[43,26],[44,26],[45,26]] as const){
      const d=[c[0]+1,c[1]] as const;add(c,d);add(d,c);
    }
    for(let y=22;y<=31;y++)for(let x=46;x<=60;x++){
      const c=[x,y] as const;
      if(y<31){const n=[x,y+1] as const;add(c,n);add(n,c);}
      if(x<60){const n=[x+1,y] as const;add(c,n);add(n,c);}
    }
  }
  const source=id(origin),target=id(ARCHIVE_NODES[door]),queue=[origin];
  const prior=new Map<string,ArchiveCell|null>([[source,null]]);
  const joins=adj.has(source)?null:[[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dy])=>[origin[0]+dx!,origin[1]+dy!] as const)
    .filter(p=>adj.has(id(p)));
  for(let i=0;i<queue.length;i++){
    const cur=queue[i]!,key=id(cur);
    if(key===target){
      const route=[cur];for(let before=prior.get(key);before;before=prior.get(id(before)))route.push(before);
      return Object.freeze({status:'current-foyer-return' as const,contract:ARCHIVE_PUBLIC_ACCESS,
        door,cells:Object.freeze(route.reverse()),steps:route.length-1,requirements,transportAuthorized:false as const});
    }
    for(const next of (i===0&&joins?joins:adj.get(key)?.values()??[])){
      const k=id(next);
      if(prior.has(k)||!clear(g,[cur,next]))continue;
      prior.set(k,cur);queue.push(next);
    }
  }
  return no('no-dry-foyer-return-from-foot');
}

/** Formal host must provide a live authenticated body and retained rooms inside its own writer. We do not open the door.
 * A return uses the current actor's most recent real arrival. Cloud has no accepted source on main. */
export function inspectArchiveDryLanding(origin:DockRoom,court:DockRoom,own:DockVisit,pairKey:ArchiveEntryPair,direction:'to-foyer'|'to-origin'){
  if((direction!=='to-foyer'&&direction!=='to-origin')||!Object.hasOwn(ARCHIVE_ENTRY_PAIRS,pairKey))return no('unknown-foyer-approach');
  const pair=ARCHIVE_ENTRY_PAIRS[pairKey],door=pair.archiveDoor;
  const match=pairKey==='salt-landing'?court.mapVersion===caseRelay:court.mapVersion===KILN_ARCHIVE_FOYER_MAP||court.mapVersion===caseRelay;
  if(!isFoyer(court)||!match||origin.chapter!==pair.origin||origin.mapVersion!==pair.originMap||
    !sameScope(origin,court)||!sameScope(origin,own)||!closedDial(court))return no('wrong-world-or-foyer-variant');
  const inbound=direction==='to-foyer';
  const from=inbound?origin:court,to=inbound?court:origin;
  const originFoot=foot(pair.at),foyerFoot=foot(ARCHIVE_NODES[door]),fromFoot=inbound?originFoot:foyerFoot,arrival=inbound?foyerFoot:originFoot;
  if(!own.actorId||!Number.isSafeInteger(own.visit)||own.visit<0||own.area!==from.chapter||own.mapVersion!==from.mapVersion||
    !near(own.position,fromFoot))return no('not-at-current-arrival-foot');
  const entry=own.previousArrival;
  if(!inbound&&(entry?.committed!==true||entry.actorId!==own.actorId||entry.visit!==own.visit||
    entry.route!==pairKey||entry.originMap!==pair.originMap))return no('does-not-return-to-own-approach');
  if(!seen(origin,pair.at,pair.notice,pair.object)||!site(court,door))return no('missing-wet-or-blocked-landing');
  if(!to.arrivalClearAt(own.actorId,arrival))return no('arrival-occupied');
  if(!outside[pairKey].some(path=>clear(origin,path)))return no('no-origin-landward-exit');
  if(inbound&&!clear(court,expandArchiveWalks([ARCHIVE_ROADS[door]])))return no('no-public-foyer-apron');
  return Object.freeze({status:'physical-foyer-landing-ready' as const,contract:ARCHIVE_PUBLIC_ACCESS,pair:pairKey,
    from:from.chapter,destination:to.chapter,source:fromFoot,arrival,requirements,
    innerCityOpen:false as const,transportAuthorized:false as const});
}
