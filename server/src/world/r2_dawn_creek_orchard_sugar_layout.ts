/** Fresh same-file supply maps: the authored land banks stay fixed.
 * The independent ferry deck is a new product-approved intermediary.
 * Neither tile data nor an originated fixture grants any ingress. */
import {BaseFluid,Elevation,packTile,unpackTile} from '../../../shared/types/tile.ts';
import {BRIDGE_OBJS,canEnter} from '../../../shared/world/passable.ts';
import {DAWN_CREEK_THRESHOLDS} from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import {CAP} from './fluid.ts';
import {EMPTY_TILE} from './chunk.ts';
import type {DawnCreekOrchardSugarCrossingActionName as Action,DawnCreekOrchardSugarRegion as Side}
  from '../db/r2_dawn_creek_orchard_sugar_crossing_journal.ts';
import type {CreekBayRoute} from './chapters/creek_bay_graybox.ts';
import {buildCreekBayHydraulicTerrain,CREEK_BAY_HYDRAULIC_MAP_VERSION} from './chapters/creek_bay_hydraulics.ts';
import {planFormalCreekPostStations} from './chapters/creek_bay_post_stations.ts';
import {planCreekSupplySites} from './chapters/creek_bay_supply_sites.ts';
import {buildDawnTownTwoWaterlinesScene,DAWN_TOWN_TWO_WATERLINES_VERSION} from './chapters/dawn_town_two_waterlines_scene.ts';
import {CREEK_ORCHARD_PADS,creekNorthPath,orchardDryGatePath} from './chapters/creek_orchard_thresholds.ts';
import {ORCHARD_NODES,ORCHARD_SITES,FIRST_WHEAT} from './chapters/orchard_valley_scene.ts';
import {SHOAL_NODES,SHOAL_ROADS,SUGAR_TIDE_MAP} from './chapters/sugar_tide_shoal_scene.ts';
import {originalOrchardPersonalFullLayout} from './r2_orchard_personal_full_geometry.ts';
import {SUGAR_SIDE,SUGAR_HEIGHT,SUGAR_NORTH_SOURCE,sugarOwnLocalWord,sugarOwnLocalRoof,sugarOwnLocalWater} from './r2_sugar_own_local_layout.ts';
type Cell=readonly[number,number];
const foot=([x,y]:Cell)=>Object.freeze({x:x+.5,y:y+.5,z:0 as const});
const pos=([x,y]:Cell,w:number)=>y*w+x;
const originalSide=(x:number,y:number,w:number,h:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<w&&y>=0&&y<h;
const same=(a:Cell,b:Cell)=>a[0]===b[0]&&a[1]===b[1];
export const DOS_FERRY_CELLS=Object.freeze({orchard:[3,7] as const,sugar:[12,7] as const,hold:[7,5] as const});
export const DOS_SITES=Object.freeze({
  dawn:Object.freeze({region:'dawn-town' as const,version:DAWN_TOWN_TWO_WATERLINES_VERSION,
    width:32,height:24,seed:740,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:[4,12] as const}),
  creek:Object.freeze({region:'creek-bay' as const,version:CREEK_BAY_HYDRAULIC_MAP_VERSION,
    width:96,height:72,seed:0x7258,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:DAWN_CREEK_THRESHOLDS.creek.crossing}),
  orchard:Object.freeze({region:'orchard-valley' as const,version:'orchard-mill-races@1' as const, width:48,height:30,seed:743,
    biome:'MEADOW' as const,localBiome:'VALLEY' as const,entry:ORCHARD_NODES.gate}),
  ferry:Object.freeze({region:'orchard-sugar-owner-ferry' as const,version:'orchard-sugar-owner-ferry-deck@1' as const,
    width:16,height:16,seed:0x6f73,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:DOS_FERRY_CELLS.orchard}),
  sugar:Object.freeze({region:'sugar-tide-shoal' as const,version:SUGAR_TIDE_MAP,width:SUGAR_SIDE,height:SUGAR_HEIGHT,
    seed:751,biome:'DESSERT' as const,localBiome:'DESSERT' as const,entry:SHOAL_NODES.orchardQuay}),
});
export const DOS_PADS=Object.freeze({
  dawnWest:DAWN_CREEK_THRESHOLDS.town.crossing,creekWest:DAWN_CREEK_THRESHOLDS.creek.crossing,
  creekNorth:CREEK_ORCHARD_PADS.creek.crossing,orchardG:CREEK_ORCHARD_PADS.orchard.crossing,
  orchardK:ORCHARD_NODES.ferry,sugarNorth:SHOAL_NODES.orchardQuay,
  ferryK:DOS_FERRY_CELLS.orchard,ferryNorth:DOS_FERRY_CELLS.sugar,
});
const edge=(from:Side,to:Side,source:Cell,target:Cell)=>Object.freeze({from,to,foot:source,landing:foot(target)});
export const DOS_PATHS=Object.freeze({
  'depart-west':edge('dawn','creek',DOS_PADS.dawnWest,DOS_PADS.creekWest),
  'depart-north':edge('creek','orchard',DOS_PADS.creekNorth,DOS_PADS.orchardG),
  'board-k':edge('orchard','ferry',DOS_PADS.orchardK,DOS_PADS.ferryK),
  'land-north':edge('ferry','sugar',DOS_PADS.ferryNorth,DOS_PADS.sugarNorth),
  'board-north':edge('sugar','ferry',DOS_PADS.sugarNorth,DOS_PADS.ferryNorth),
  'land-k':edge('ferry','orchard',DOS_PADS.ferryK,DOS_PADS.orchardK),
  'return-north':edge('orchard','creek',DOS_PADS.orchardG,DOS_PADS.creekNorth),
  'return-west':edge('creek','dawn',DOS_PADS.creekWest,DOS_PADS.dawnWest),
} satisfies Record<Action,ReturnType<typeof edge>>);
export const DAWN_CREEK_ORCHARD_SUGAR_NATIVE_LANDINGS=Object.freeze(Object.fromEntries(
  Object.entries(DOS_PATHS).map(([a,p])=>[a,p.landing])) as Record<Action,ReturnType<typeof foot>>);
export const DOS_GATES=Object.freeze({
  repair:[[51,11],[56,40]],courier:[[54,11],[57,39]],ecology:[[55,8],[58,40]],
} as const satisfies Record<CreekBayRoute,readonly[Cell,Cell]>);
export const DOS_BED=packTile({elev:Elevation.DEEP,base:BaseFluid.SHALLOW_WATER,obj:0,floor:0,meta:0,wire:0});
const dryRoad=(base:BaseFluid)=>packTile({elev:Elevation.GROUND,base,obj:0,floor:2,meta:0,wire:0});
const grass=dryRoad(BaseFluid.GRASS),shoalRoad=dryRoad(BaseFluid.GOLD_SAND),sea=DOS_BED;
const bridge:ReadonlySet<number>=new Set([packTile({...unpackTile(DOS_BED),obj:381}),
  packTile({...unpackTile(DOS_BED),obj:381,meta:1<<2})]);
export const dosOriginalBridge=(word:number)=>bridge.has(word);
export const dosDryRoad=(side:Side,w:number)=>w===(side==='sugar'?shoalRoad:grass);
function expanded(segments:readonly Cell[]){
  const first=segments[0];if(!first)throw Error('Missing authored local walk');
  let [x,y]=first;const cells:Cell[]=[first];
  for(const [tx,ty] of segments.slice(1)){
    if(x!==tx&&y!==ty)throw Error('Original crossing path has no orthogonal bend');
    while(x!==tx||y!==ty){x+=Math.sign(tx-x);y+=Math.sign(ty-y);cells.push(Object.freeze([x,y] as const));}
  }
  return Object.freeze(cells);
}
export const DOS_ORIGINAL_SEAMS=Object.freeze({
  creekNorth:Object.freeze({side:'creek',path:creekNorthPath}),
  orchardG:Object.freeze({side:'orchard',path:orchardDryGatePath}),
  orchardK:Object.freeze({side:'orchard',path:expanded([[30,10],DOS_PADS.orchardK]),marker:[ORCHARD_SITES.ferryLedger.at,516] as const}),
  ferry:Object.freeze({side:'ferry',path:expanded([DOS_PADS.ferryK,DOS_PADS.ferryNorth]),marker:[DOS_FERRY_CELLS.hold,513] as const}),
  sugarNorth:Object.freeze({side:'sugar',path:expanded(SHOAL_ROADS.orchardQuay).slice(0,-1)}),
} as const);
function authored(){
  const d=buildDawnTownTwoWaterlinesScene(),c=buildCreekBayHydraulicTerrain(),o=originalOrchardPersonalFullLayout();
  if(d.width!==32||d.height!==24||d.engineSize!==32||d.tiles.length!==1024||d.mapVersion!==DOS_SITES.dawn.version||
     !same(d.entry,DOS_SITES.dawn.entry)||c.width!==96||c.height!==72||c.engineSize!==96||c.cells.length!==9216||
     c.mapVersion!==DOS_SITES.creek.version||c.initialAmounts.length!==9216||
     c.initialAmounts.reduce((x,y)=>x+y,0)!==117595||!c.initialAmounts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||
     o.seed!==DOS_SITES.orchard.seed||o.side!==48||o.height!==30||o.pages!==9||
     !same(DOS_PADS.creekNorth,[88,0])||!same(DOS_PADS.orchardG,[4,16])||!same(DOS_PADS.orchardK,[34,10])||!same(DOS_PADS.sugarNorth,[10,18]))
    throw Error('Original supply map contracts changed');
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
  const dawn=d.tiles.map(packTile);
  const orchard=Array.from({length:48*48},(_,i)=>o.at(i%48,Math.floor(i/48),true)?.packed??-1);
  const sugar=Array.from({length:SUGAR_SIDE*SUGAR_SIDE},(_,i)=>sugarOwnLocalWord(i%SUGAR_SIDE,Math.floor(i/SUGAR_SIDE),0)??-1);
  // Reuse the reviewed original water word; the supply selection must not repair or replace any original cell.
  const north=pos(SUGAR_NORTH_SOURCE.cell,SUGAR_SIDE),oldNorth=unpackTile(sugar[north]!);
  if(oldNorth.base!==SUGAR_NORTH_SOURCE.base||oldNorth.elev!==Elevation.DEEP||oldNorth.obj!==0||oldNorth.floor!==0||
     sugarOwnLocalWater(...SUGAR_NORTH_SOURCE.cell)!==180)throw Error('Original Sugar northern source requires review');
  const ferry=Array.from({length:256},(_,i)=>{
    const x=i%16,y=i>>4;
    return x>=2&&x<=13&&y>=5&&y<=9?(same([x,y],DOS_FERRY_CELLS.hold)?packTile({...unpackTile(grass),obj:513}):grass):sea;
  });
  const words=Object.freeze({dawn:Object.freeze(dawn),creek:Object.freeze(cw),orchard:Object.freeze(orchard),
    ferry:Object.freeze(ferry),sugar:Object.freeze(sugar)});
  if(orchard.includes(-1)||sugar.includes(-1)||dawn[pos(DOS_PADS.dawnWest,32)]!==grass||
     cw[pos(DOS_PADS.creekWest,96)]!==grass||c.initialAmounts[pos(DOS_PADS.creekWest,96)]!==0||
     Object.values(DOS_GATES).flat().some(p=>unpackTile(cw[pos(p,96)]!).obj!==351||c.initialAmounts[pos(p,96)]!==0))
    throw Error('Original supply thresholds changed');
  for(const s of Object.values(DOS_ORIGINAL_SEAMS)){
    const w=words[s.side],n=DOS_SITES[s.side].width;
    if(!s.path.every(p=>dosDryRoad(s.side,w[pos(p,n)]!))||
       ('marker'in s&&unpackTile(w[pos(s.marker[0],n)]!).obj!==s.marker[1]))
      throw Error('Original supply dry route or exact berth marker changed');
  }
  return Object.freeze({words,shop,post,creekAmounts:c.initialAmounts});
}
let cache:ReturnType<typeof authored>|undefined;
export const dawnCreekOrchardSugarLayout=()=>cache??=authored();
export function dosExpectedWord(side:Side,x:number,y:number,route:CreekBayRoute|null=null,orchardWheat=true){
  const {width}=DOS_SITES[side];
  if(!originalSide(x,y,Math.ceil(width/16)*16,Math.ceil(width/16)*16))return null;
  if(x>=width||y>=width)return EMPTY_TILE; // Real original Sugar padded V5 page.
  if(side==='creek'&&route&&DOS_GATES[route].some(p=>same(p,[x,y])))return DOS_BED;
  if(side==='orchard'&&!orchardWheat&&same([x,y],FIRST_WHEAT.soil))
    return originalOrchardPersonalFullLayout().at(x,y,false)?.packed??null;
  return dawnCreekOrchardSugarLayout().words[side][y*width+x]??null;
}
export function dosExpectedRoof(side:Side,x:number,y:number){
  return side==='sugar'&&x>=0&&y>=0&&x<SUGAR_SIDE&&y<SUGAR_SIDE?sugarOwnLocalRoof(x,y):0;
}
export function dosOriginalAmount(side:Exclude<Side,'dawn'>,x:number,y:number){
  if(side==='creek')return dawnCreekOrchardSugarLayout().creekAmounts[pos([x,y],96)]??0;
  if(side==='orchard')return originalOrchardPersonalFullLayout().at(x,y,true)?.amount??0;
  if(side==='sugar')return sugarOwnLocalWater(x,y);
  return dosExpectedWord('ferry',x,y)===sea?CAP:0;
}
export function dosAuthoredCreekAdultRange(max:number){
  const w=dawnCreekOrchardSugarLayout().words.creek;
  for(let i=0;i<w.length;i++){
    const tile=unpackTile(w[i]!);
    if(!canEnter(null,tile,0)||!((tile.floor===2&&tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS)||
       BRIDGE_OBJS.has(tile.obj)&&dosOriginalBridge(w[i]!)))continue;
    const x=i%96,y=Math.floor(i/96),dx=Math.max(Math.abs(x-67.59),Math.abs(x+1-65.41)),
      dy=Math.max(Math.abs(y-53.59),Math.abs(y+1-52.41));
    if(Math.hypot(dx,dy)>max)return false;
  }
  return true;
}
