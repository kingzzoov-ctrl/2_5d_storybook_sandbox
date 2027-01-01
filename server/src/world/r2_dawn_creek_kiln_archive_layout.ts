/** Actual authored region words for one separately selected same-file
 * Dawn→Creek→Kiln→Archive journey. No ordinary map or exit is changed. */
import {BaseFluid,Elevation,packTile,unpackTile} from '../../../shared/types/tile.ts';
import {RADIUS_PLAYER} from '../../../shared/types/physics.ts';
import {BRIDGE_OBJS,canEnter,isSolidObj} from '../../../shared/world/passable.ts';
import {DAWN_CREEK_THRESHOLDS} from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import type {DawnCreekKilnArchiveCrossingActionName as Action,DawnCreekKilnArchiveRegion as Side}
  from '../db/r2_dawn_creek_kiln_archive_crossing_journal.ts';
import {losBlocked} from './vision.ts';
import type {CreekBayRoute} from './chapters/creek_bay_graybox.ts';
import {buildCreekBayHydraulicTerrain,CREEK_BAY_HYDRAULIC_MAP_VERSION} from './chapters/creek_bay_hydraulics.ts';
import {planFormalCreekPostStations} from './chapters/creek_bay_post_stations.ts';
import {planCreekSupplySites} from './chapters/creek_bay_supply_sites.ts';
import {buildDawnTownTwoWaterlinesScene,DAWN_TOWN_TWO_WATERLINES_VERSION} from './chapters/dawn_town_two_waterlines_scene.ts';
import {CREEK_EARLY_BRANCH_GEOGRAPHY} from './chapters/r2_creek_early_branch_geography.ts';
import {KILN_NODES,KILN_SITES} from './chapters/night_kiln_scene.ts';
import {buildKilnArchiveWalkScene,KILN_ARCHIVE_K9_MAP,KILN_ARCHIVE_WALK,KILN_ARCHIVE_EXIT}
  from './chapters/kiln_archive_case_scene.ts';
import {ARCHIVE_NODES,ARCHIVE_ROADS,ARCHIVE_SITES} from './chapters/clockwork_archive_scene.ts';
import {ARCHIVE_CASE_RELAY_BIOME,ARCHIVE_CASE_RELAY_MAP,ARCHIVE_CASE_RELAY_SEED,archiveCaseRelayTiles}
  from './r2_archive_own_case_relay_layout.ts';
import {NIGHT_OWN_RACK_SHIFT_SEED,NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME,
  NIGHT_OWN_RACK_SHIFT_STOCK,NIGHT_OWN_RACK_SHIFT_RACK,originalNightOwnRackShiftLayout,
  isOriginalNightOwnRackShiftStep,originalNightOwnRackShiftDryCircle,originalNightOwnRackShiftMarkerPoints,
  originalNightOwnRackShiftWithinStep,type NightOwnRackShiftStage,type NightOwnRackShiftMarker}
  from './r2_night_own_rack_shift_layout.ts';
type Cell=readonly[number,number];
type Foot=readonly[x:number,y:number,z:0];
type ReadWord=(x:number,y:number)=>number|null;
type OriginalNightOp=Parameters<typeof originalNightOwnRackShiftWithinStep>[0];
export type DCKANightOp=OriginalNightOp|'return-to-stock';
export type DCKANightTerrain=Readonly<{stage:NightOwnRackShiftStage;stockChanges:number;rackChanges:number}>;
const kilnSouth=CREEK_EARLY_BRANCH_GEOGRAPHY['kiln-south'];
const foot=([x,y]:Cell)=>Object.freeze({x:x+.5,y:y+.5,z:0 as const});
const pos=(a:Cell,w:number)=>a[1]*w+a[0];
const originalSide=(x:number,y:number,w:number,h:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<w&&y>=0&&y<h;
const same=(a:Cell,b:Cell)=>a[0]===b[0]&&a[1]===b[1];
export const DCKA_SITES=Object.freeze({
  dawn:Object.freeze({region:'dawn-town' as const,version:DAWN_TOWN_TWO_WATERLINES_VERSION,
    width:32,height:24,seed:740,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:[4,12] as const}),
  creek:Object.freeze({region:'creek-bay' as const,version:CREEK_BAY_HYDRAULIC_MAP_VERSION,
    width:96,height:72,seed:0x7258,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:DAWN_CREEK_THRESHOLDS.creek.crossing}),
  kiln:Object.freeze({region:'night-kiln' as const,version:KILN_ARCHIVE_K9_MAP,width:96,height:64,
    seed:NIGHT_OWN_RACK_SHIFT_SEED,biome:NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,localBiome:NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME,
    entry:KILN_NODES.creek}),
  archive:Object.freeze({region:'clockwork-archive' as const,version:ARCHIVE_CASE_RELAY_MAP,width:64,height:40,
    seed:ARCHIVE_CASE_RELAY_SEED,biome:ARCHIVE_CASE_RELAY_BIOME,localBiome:ARCHIVE_CASE_RELAY_BIOME,entry:ARCHIVE_NODES.freight}),
});
export const DCKA_PADS=Object.freeze({
  dawnWest:DAWN_CREEK_THRESHOLDS.town.crossing,creekWest:DAWN_CREEK_THRESHOLDS.creek.crossing,
  creekSouth:kilnSouth.creek.standingCell,kilnK0:kilnSouth.regional.standingCell,
  kilnK9:KILN_ARCHIVE_EXIT.anchor,archiveP0:ARCHIVE_NODES.freight,
});
const edge=(from:Side,to:Side,source:Cell,target:Cell)=>Object.freeze({from,to,foot:source,landing:foot(target)});
export const DCKA_PATHS=Object.freeze({
  'depart-west':edge('dawn','creek',DCKA_PADS.dawnWest,DCKA_PADS.creekWest),
  'depart-south':edge('creek','kiln',DCKA_PADS.creekSouth,DCKA_PADS.kilnK0),
  'depart-k9':edge('kiln','archive',DCKA_PADS.kilnK9,DCKA_PADS.archiveP0),
  'return-p0':edge('archive','kiln',DCKA_PADS.archiveP0,DCKA_PADS.kilnK9),
  'return-south':edge('kiln','creek',DCKA_PADS.kilnK0,DCKA_PADS.creekSouth),
  'return-west':edge('creek','dawn',DCKA_PADS.creekWest,DCKA_PADS.dawnWest),
} satisfies Record<Action,ReturnType<typeof edge>>);
export const DAWN_CREEK_KILN_ARCHIVE_NATIVE_LANDINGS=Object.freeze(Object.fromEntries(
  Object.entries(DCKA_PATHS).map(([a,p])=>[a,p.landing])) as Record<Action,ReturnType<typeof foot>>);
export const DCKA_GATES=Object.freeze({
  repair:[[51,11],[56,40]],courier:[[54,11],[57,39]],ecology:[[55,8],[58,40]],
} as const satisfies Record<CreekBayRoute,readonly[Cell,Cell]>);
export const DCKA_BED=packTile({elev:Elevation.DEEP,base:BaseFluid.SHALLOW_WATER,obj:0,floor:0,meta:0,wire:0});
const dryRoad=(base:BaseFluid)=>packTile({elev:Elevation.GROUND,base,obj:0,floor:2,meta:0,wire:0});
const grass=dryRoad(BaseFluid.GRASS),rock=dryRoad(BaseFluid.ROCK);
const wall=packTile({elev:Elevation.GROUND,base:BaseFluid.ROCK,obj:351,floor:0,meta:0,wire:0});
const bridge:ReadonlySet<number>=new Set([packTile({...unpackTile(DCKA_BED),obj:381}),
  packTile({...unpackTile(DCKA_BED),obj:381,meta:1<<2})]);
export const dckaOriginalBridge=(word:number)=>bridge.has(word);
export const dckaDryRoad=(side:Side,w:number)=>w===(side==='kiln'?rock:grass);
function expanded(segments:readonly Cell[]){
  const first=segments[0];if(!first)throw Error('Missing authored local walk');
  let [x,y]=first;const cells:Cell[]=[first];
  for(const [tx,ty] of segments.slice(1)){
    if(x!==tx&&y!==ty)throw Error('Original crossing path has no orthogonal bend');
    while(x!==tx||y!==ty){x+=Math.sign(tx-x);y+=Math.sign(ty-y);cells.push(Object.freeze([x,y] as const));}
  }
  return Object.freeze(cells);
}
export const DCKA_ORIGINAL_SEAMS=Object.freeze({
  creekSouth:Object.freeze({path:kilnSouth.creek.toSafety,walls:[kilnSouth.creek.firstRock,kilnSouth.creek.boundaryRock] as const}),
  kilnK0:Object.freeze({path:kilnSouth.regional.toSafety,walls:[[14,8] as const] as const,
    marker:[KILN_SITES.loanDesk.at,KILN_SITES.loanDesk.obj] as const}),
  kilnK9:Object.freeze({path:expanded(KILN_ARCHIVE_WALK),walls:[KILN_NODES.closedCoast,KILN_NODES.closedDeep,KILN_NODES.closedSweets] as const,
    marker:[KILN_ARCHIVE_EXIT.at,KILN_ARCHIVE_EXIT.obj] as const}),
  archiveP0:Object.freeze({path:expanded(ARCHIVE_ROADS.freight),walls:[ARCHIVE_NODES.closedDial] as const,
    marker:[ARCHIVE_SITES.freight.pos,ARCHIVE_SITES.freight.obj] as const}),
});
function authored(){
  const d=buildDawnTownTwoWaterlinesScene(),c=buildCreekBayHydraulicTerrain(),k=buildKilnArchiveWalkScene(),
    a=archiveCaseRelayTiles(),old=originalNightOwnRackShiftLayout();
  if(d.width!==32||d.height!==24||d.engineSize!==32||d.tiles.length!==1024||d.mapVersion!==DCKA_SITES.dawn.version||
     !same(d.entry,DCKA_SITES.dawn.entry)||c.width!==96||c.height!==72||c.engineSize!==96||c.cells.length!==9216||
     c.mapVersion!==DCKA_SITES.creek.version||
     c.initialAmounts.length!==9216||c.initialAmounts.reduce((x,y)=>x+y,0)!==117595||
     !c.initialAmounts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||k.width!==96||k.height!==64||
     k.engineSize!==96||k.tiles.length!==9216||k.mapVersion!==DCKA_SITES.kiln.version||!same(k.entry,KILN_NODES.creek)||
     a.length!==4096||!same(DCKA_PADS.creekSouth,[84,56])||!same(DCKA_PADS.kilnK0,[14,11])||
     !same(DCKA_PADS.kilnK9,[86,19])||!same(DCKA_PADS.archiveP0,[5,14]))
    throw Error('Original four-room map contracts changed');
  const peek=(x:number,y:number)=>originalSide(x,y,96,72)?c.cells[y*96+x]:undefined;
  const water=(x:number,y:number)=>c.initialAmounts[y*96+x]??-1;
  const shop=planCreekSupplySites(c.mapVersion,peek),post=planFormalCreekPostStations(c.mapVersion,peek,water,false);
  if(!shop||!post)throw Error('Missing original Creek private chapter stations');
  const cw=c.cells.map(packTile);
  const mount=(p:Cell,obj:number)=>{
    const i=pos(p,96),w=c.cells[i];
    if(!w||cw[i]!==grass||c.initialAmounts[i]!==0||w.obj!==0)throw Error('Original Creek fixture displaced');
    cw[i]=packTile({...w,obj});
  };
  mount(shop.bench.at,shop.bench.itemId);
  for(const s of Object.values(post))mount(s.marker,s.obj);
  const dawn=d.tiles.map(packTile),kiln=k.tiles.map(packTile),archive=a.map(packTile);
  for(let y=0;y<96;y++)for(let x=0;x<96;x++){
    const w=kiln[y*96+x]!,p=old.packedAt(x,y,'stock');
    if(w===p)continue;
    if(x<74||x>87||y<18||y>24||p!==wall||
       w!==rock&&!(same([x,y],KILN_ARCHIVE_EXIT.at)&&w===packTile({...unpackTile(rock),obj:KILN_ARCHIVE_EXIT.obj})))
      throw Error('K9 overlay altered a nonauthorized original Night tile');
  }
  const words=Object.freeze({dawn:Object.freeze(dawn),creek:Object.freeze(cw),
    kiln:Object.freeze(kiln),archive:Object.freeze(archive)});
  const check=(side:Side,s:typeof DCKA_ORIGINAL_SEAMS[keyof typeof DCKA_ORIGINAL_SEAMS])=>{
    const w=words[side],n=DCKA_SITES[side].width;
    if(!s.path.every(p=>dckaDryRoad(side,w[pos(p,n)]!))||!s.walls.every(p=>w[pos(p,n)]===wall))
      throw Error('Original selected dry feet or sealed edge changed');
    if('marker' in s&&unpackTile(w[pos(s.marker[0],n)]!).obj!==s.marker[1])
      throw Error('Original selected seam marker changed');
  };
  check('creek',DCKA_ORIGINAL_SEAMS.creekSouth);check('kiln',DCKA_ORIGINAL_SEAMS.kilnK0);
  check('kiln',DCKA_ORIGINAL_SEAMS.kilnK9);check('archive',DCKA_ORIGINAL_SEAMS.archiveP0);
  if(dawn[pos(DCKA_PADS.dawnWest,32)]!==grass||cw[pos(DCKA_PADS.creekWest,96)]!==grass||
     !DCKA_ORIGINAL_SEAMS.creekSouth.path.every(p=>c.initialAmounts[pos(p,96)]===0)||
     Object.values(DCKA_GATES).flat().some(p=>cw[pos(p,96)]!==packTile({...unpackTile(wall),elev:Elevation.DEEP})||c.initialAmounts[pos(p,96)]!==0))
    throw Error('Original threshold or first-water initial cut changed');
  return Object.freeze({words,shop,post,creekAmounts:c.initialAmounts});
}
let cache:ReturnType<typeof authored>|undefined;
export const dawnCreekKilnArchiveLayout=()=>cache??=authored();
export function dckaExpectedWord(side:Side,x:number,y:number,route:CreekBayRoute|null=null,stage:NightOwnRackShiftStage='stock'){
  const {width}=DCKA_SITES[side];
  if(!originalSide(x,y,width,width))return null;
  if(side==='creek'&&route&&DCKA_GATES[route].some(p=>same(p,[x,y])))return DCKA_BED;
  if(side==='kiln'&&(same([x,y],NIGHT_OWN_RACK_SHIFT_STOCK)||same([x,y],NIGHT_OWN_RACK_SHIFT_RACK)))
    return originalNightOwnRackShiftLayout().packedAt(x,y,stage);
  return dawnCreekKilnArchiveLayout().words[side][y*width+x]??null;
}
export type DCKANightEvidence=Readonly<{foot:Foot;markers:readonly NightOwnRackShiftMarker[]}>;
export function dckaNightSiteEvidence(op:DCKANightOp,stage:NightOwnRackShiftStage,x:number,y:number,z:number,read:ReadWord):DCKANightEvidence|null{
  if(!originalNightOwnRackShiftDryCircle(x,y,z,RADIUS_PLAYER,read))return null;
  const desk=KILN_SITES.loanDesk.at,stock=NIGHT_OWN_RACK_SHIFT_STOCK;
  if(op!=='return-to-stock'&&(!isOriginalNightOwnRackShiftStep(op)||!originalNightOwnRackShiftWithinStep(op,stage,x,y,read)))return null;
  const pts=op==='return-to-stock'?[desk,stock]:originalNightOwnRackShiftMarkerPoints(op);
  const result:NightOwnRackShiftMarker[]=[];
  for(const p of pts){
    const w=read(...p);
    if(w===null||w!==dckaExpectedWord('kiln',...p,null,stage))return null;
    result.push(Object.freeze([p[0],p[1],w,0] as const));
  }
  if(op==='return-to-stock'){
    if(stage!=='held'||Math.hypot(x-stock[0]-.5,y-stock[1]-.5)<.85)return null;
    for(const [a,b] of pts){
      if(Math.hypot(x-a-.5,y-b-.5)>2.4||losBlocked(x,y,a+.5,b+.5,(cx,cy)=>{
        if(cx===a&&cy===b)return false;
        const w=read(cx,cy);return w===null||isSolidObj(unpackTile(w).obj);
      }))return null;
    }
    if(!originalNightOwnRackShiftDryCircle(x,y,0,RADIUS_PLAYER,(a,b)=>
      same([a,b],stock)?dckaExpectedWord('kiln',a,b,null,'stock'):read(a,b)))return null;
  }
  return Object.freeze({foot:Object.freeze([x,y,0] as const),markers:Object.freeze(result)});
}
export function dckaAuthoredCreekAdultRange(max:number){
  const w=dawnCreekKilnArchiveLayout().words.creek;
  for(let i=0;i<w.length;i++){
    const tile=unpackTile(w[i]!);
    if(!canEnter(null,tile,0)||!((tile.floor===2&&tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS)||
       BRIDGE_OBJS.has(tile.obj)&&dckaOriginalBridge(w[i]!)))continue;
    const x=i%96,y=Math.floor(i/96),dx=Math.max(Math.abs(x-67.59),Math.abs(x+1-65.41)),
      dy=Math.max(Math.abs(y-53.59),Math.abs(y+1-52.41));
    if(Math.hypot(dx,dy)>max)return false;
  }
  return true;
}
