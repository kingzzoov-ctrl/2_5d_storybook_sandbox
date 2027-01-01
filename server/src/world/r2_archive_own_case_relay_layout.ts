import { BaseFluid, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter,isSolidObj } from '../../../shared/world/passable.ts';
import { ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP, buildArchiveFoyerServiceCircuitLayout, CASE_SITES,
  CLOCKWORK_RELAY_FIXTURES } from './chapters/kiln_archive_case_scene.ts';
import type { ArchiveCaseRelayOperation } from '../quests/r2_original_archive_case_relay_story.ts';

export const ARCHIVE_CASE_RELAY_MAP=ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP;
export const ARCHIVE_CASE_RELAY_SIDE=64, ARCHIVE_CASE_RELAY_HEIGHT=40, ARCHIVE_CASE_RELAY_SEED=798;
export const ARCHIVE_CASE_RELAY_LANDING=Object.freeze({x:16.5,y:20.5,z:0});
export const ARCHIVE_CASE_RELAY_BIOME='MEADOW' as const;
const soft=new Set([CLOCKWORK_RELAY_FIXTURES.relief,CLOCKWORK_RELAY_FIXTURES.north,
  CLOCKWORK_RELAY_FIXTURES.south].map(s=>s.at[1]*64+s.at[0]));
export const archiveCaseRelaySites=Object.freeze({...CASE_SITES,source:CLOCKWORK_RELAY_FIXTURES.source,
  breaker:CLOCKWORK_RELAY_FIXTURES.breaker,north:CLOCKWORK_RELAY_FIXTURES.north,
  south:CLOCKWORK_RELAY_FIXTURES.south,relief:CLOCKWORK_RELAY_FIXTURES.relief});
export type ArchiveCaseRelaySite=keyof typeof archiveCaseRelaySites;
const byOperation={
  'open-roster':['petition'],'open-returns':['petition'],'read-roster':['roster'],
  'read-returns':['returns'],'file-lead':['petition'],'relay-start':['source'],
  'relay-read-north':['north'],'relay-read-south':['south'],'relay-isolate':['breaker'],
  'relay-select-south':['source'],'relay-end':['source'],'relay-abort':['source','relief','petition'],
  'relay-sign':['petition'],
} as const satisfies Record<ArchiveCaseRelayOperation,readonly ArchiveCaseRelaySite[]>;
export const archiveCaseRelaySitesFor=(op:ArchiveCaseRelayOperation):readonly ArchiveCaseRelaySite[]=>byOperation[op];
export const archiveCaseRelayEngineCell=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<64&&y>=0&&y<64;
export const archiveCaseRelayLogicalCell=(x:number,y:number)=>archiveCaseRelayEngineCell(x,y)&&y<40;
type AuthoredLayout=ReturnType<typeof buildArchiveFoyerServiceCircuitLayout>;
let selectedLayout:Readonly<{cells:AuthoredLayout['cells'];words:readonly number[]}>|null=null;
function ownLayout(){
  if(selectedLayout)return selectedLayout;
  const authored=buildArchiveFoyerServiceCircuitLayout();
  if(authored.width!==64||authored.height!==40||authored.engineSize!==64||authored.cells.length!==4096||
    authored.mapVersion!==ARCHIVE_CASE_RELAY_MAP)throw Error('Wrong authored archive service layout');
  const words=Object.freeze(authored.cells.map(f=>packTile(f)));
  for(const site of Object.values(archiveCaseRelaySites)){
    const word=words[site.at[1]*64+site.at[0]],ground=words[site.anchor[1]*64+site.anchor[0]];
    if(unpackTile(word!).obj!==site.obj||unpackTile(ground!).obj!==0)throw Error('Original archive fixture or footing changed');
  }
  selectedLayout=Object.freeze({cells:authored.cells,words});
  return selectedLayout;
}
export const archiveCaseRelayPackedAt=(x:number,y:number):number|null=>archiveCaseRelayEngineCell(x,y)?ownLayout().words[y*64+x]!:null;
export const archiveCaseRelayTiles=()=>ownLayout().cells;
export function archiveCaseRelayFoot(x:number,y:number,z:number,
    read:(x:number,y:number)=>number|null,empty=false):boolean{
  if(!Number.isFinite(x)||!Number.isFinite(y)||z!==0||!archiveCaseRelayLogicalCell(Math.floor(x),Math.floor(y)))return false;
  const r=RADIUS_PLAYER;
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);++cy)for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);++cx){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));
    if(dx*dx+dy*dy>r*r)continue;
    const w=read(cx,cy);
    if(w===null||!archiveCaseRelayLogicalCell(cx,cy))return false;
    const {base,elev,floor,obj,wire,meta}=unpackTile(w);
    if(base!==BaseFluid.GRASS||elev!==Elevation.GROUND||floor!==2||wire!==0||meta!==0||
        (obj!==0&&(empty||obj!==522||!soft.has(cy*64+cx)||isSolidObj(obj)||!canEnter(null,unpackTile(w),z))))return false;
  }
  return true;
}
export function archiveCaseRelaySiteDistance(s:ArchiveCaseRelaySite,x:number,y:number):boolean{
  const {at:[tx,ty],anchor:[ax,ay]}=archiveCaseRelaySites[s];
  return Math.hypot(x-ax-.5,y-ay-.5)<=1.25&&Math.hypot(x-tx-.5,y-ty-.5)<=2.35;
}
