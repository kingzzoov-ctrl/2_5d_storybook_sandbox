import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import {
  loadR2AuthorNativeGrid, r2AuthorFoot, reverseR2AuthorWalk, type R2AuthorCell,
} from './r2-author-terrain-native.ts';
import type { R2LateTerrainDraft, R2LateWalk } from './r2-author-late-terrain-data.ts';
import { buildR2WindpassGuardedService, WINDPASS_GUARDED_SERVICE_MAP } from './r2-author-windpass-guarded-service-scene.ts';
import { buildR2CloudDockServiceCircuits, CLOUD_DOCK_SERVICE_CIRCUITS_MAP } from './r2-author-cloud-dock-service-circuits-scene.ts';
import { buildR2ArchiveFoyerServiceCircuit, ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP } from './r2-author-archive-foyer-service-circuit-scene.ts';

export const R2_LATE_SERVICE_AUTHOR_MAPS=Object.freeze([
  WINDPASS_GUARDED_SERVICE_MAP,CLOUD_DOCK_SERVICE_CIRCUITS_MAP,ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP,
] as const);
type MapVersion=typeof R2_LATE_SERVICE_AUTHOR_MAPS[number];
const recipes:Readonly<Record<MapVersion,Readonly<{build:()=>R2LateTerrainDraft;biome:string;seed:number}>>>=Object.freeze({
  [WINDPASS_GUARDED_SERVICE_MAP]:{build:buildR2WindpassGuardedService,biome:'SAKURA',seed:792},
  [CLOUD_DOCK_SERVICE_CIRCUITS_MAP]:{build:buildR2CloudDockServiceCircuits,biome:'SKYSEA',seed:792},
  [ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP]:{build:buildR2ArchiveFoyerServiceCircuit,biome:'RUINS',seed:791},
});
export interface R2LateServiceAuthorOptions {
  readonly mode:'in-process-late-service-terrain@1';
  readonly backend:'memory';
  readonly mapVersion:MapVersion;
}

const same=([x,y]:R2AuthorCell,[a,b]:R2AuthorCell)=>x===a&&y===b;

/** Immutable readback of ONE separate authored layout; no player, switch,
 * door, cargo, trial, NPC, case or electrical state is installed. */
export function loadR2LateServiceTerrain(o:R2LateServiceAuthorOptions){
  if(o?.mode!=='in-process-late-service-terrain@1'||o.backend!=='memory'||
      !R2_LATE_SERVICE_AUTHOR_MAPS.includes(o.mapVersion)) throw Error('Unknown late service author map');
  const {build,biome,seed}=recipes[o.mapVersion], d=build();
  if(d.mapVersion!==o.mapVersion) throw Error('Unexpected late service overlay');
  const g=loadR2AuthorNativeGrid(d.layout,{region:d.region,mapVersion:d.mapVersion,biome,seed});
  const walk=(anchors:readonly R2AuthorCell[])=>g.readDryWalk(anchors,BaseFluid.GRASS);
  function verifiedPair(anchors:readonly R2AuthorCell[],id:string){
    const outward=walk(anchors), back=walk(reverseR2AuthorWalk(anchors));
    if(!outward||!back||outward.length!==back.length||outward.some((c,i)=>!same(c,back[back.length-1-i]!)))
      throw Error('Late service dry walk changed: '+id);
    return {outward,back};
  }
  function readLine(s:R2LateWalk){
    const {outward,back}=verifiedPair(s.anchors,s.id);
    if(outward.length!==s.edges+1||
        s.avoids.some(c=>!walk([c])||outward.some(p=>same(c,p))))
      throw Error('Late service original cut or route length changed: '+s.id);
    return Object.freeze({id:s.id,edges:s.edges,outward,back,avoids:Object.freeze([...s.avoids])});
  }
  const primary=readLine(d.primary), alternate=readLine(d.alternate);
  if(!same(primary.outward[0]!,alternate.outward[0]!)||
      !same(primary.outward.at(-1)!,alternate.outward.at(-1)!))
    throw Error('Late service alternative no longer rejoins the original feet');
  const local=Object.freeze(d.local.map(readLine));
  const corridors=[primary,alternate,...local];
  const inCorridor=(c:R2AuthorCell)=>corridors.some(r=>r.outward.some(p=>same(c,p)));
  const waiting=Object.freeze(d.waiting.map(s=>{
    const route=verifiedPair([s.from,s.cell],s.id);
    if(!inCorridor(s.from)||inCorridor(s.cell)) throw Error('Late service waiting foot blocks a corridor: '+s.id);
    return Object.freeze({id:s.id,cell:s.cell,foot:r2AuthorFoot(s.cell),...route});
  }));
  const used:R2AuthorCell[]=waiting.map(s=>s.cell);
  const reservations=Object.freeze(d.reserves.map(s=>{
    const {outward,back}=verifiedPair(s.approach,s.id), start=outward[0]!, worker=outward.at(-1)!;
    const physical=walk([worker,s.empty]);
    if((!inCorridor(start)&&!waiting.some(p=>same(start,p.cell)))||
        !physical||physical.length!==2||inCorridor(worker)||inCorridor(s.empty)||
        used.some(c=>same(c,worker)||same(c,s.empty)))
      throw Error('Late service reservation is not a separate dry pair: '+s.id);
    used.push(worker,s.empty);
    return Object.freeze({id:s.id,worker:r2AuthorFoot(worker),empty:r2AuthorFoot(s.empty),outward,back});
  }));
  if(!d.closed.some(c=>same(c,d.closedEdge))||d.closed.some(c=>!g.closedRockAt(c)))
    throw Error('Late service inherited closed rock changed');
  const fixtures=Object.freeze(d.fixtures.map(s=>{
    const t=g.cellAt(...s.at);
    if(!t||t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==s.obj||
        t.wire!==0||t.meta!==0||g.amountAt(...s.at)!==0) throw Error('Late service original fixture changed: '+s.id);
    return Object.freeze({...s});
  }));
  return Object.freeze({
    region:d.region,mapVersion:d.mapVersion,underlay:d.underlay,
    width:d.layout.width,height:d.layout.height,engineSize:d.layout.engineSize,
    standingFoot:r2AuthorFoot(primary.outward[0]!),toSafety:primary.outward,backToFoot:primary.back,
    auxiliaryWalk:alternate.outward,reverseAuxiliaryWalk:alternate.back,closedEdge:true as const,publicEntry:false as const,
    cellAt:g.cellAt,amountAt:g.amountAt,
    lateServiceLocal:Object.freeze({
      primary,alternate,local,waiting,reservations,fixtures,closedEdgeCell:d.closedEdge,closedRocks:Object.freeze([...d.closed]),
      addedDryCells:d.addedDryCells,carriedUnderlays:Object.freeze([...d.carriedUnderlays]),
      transportAuthorized:false as const,workAuthorized:false as const,
    }),
  });
}
