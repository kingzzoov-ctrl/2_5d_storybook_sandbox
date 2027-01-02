/** Exact authored terrain composition for the explicit, private nine-region
 * edition. Leaf only: this module neither opens a door nor issues a receipt. */
import { BaseFluid, CHUNK_SIZE, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import type { NineLegId, NineLocation } from '../db/r2_nine_region_contract.ts';
import { EMPTY_TILE } from './chunk.ts';
import { CAP } from './fluid.ts';
import { DAWN_TOWN_TWO_WATERLINES } from './chapters/dawn_town_two_waterlines_scene.ts';
import type { CreekBayRoute } from './chapters/creek_bay_graybox.ts';
import { CREEK_EARLY_BRANCH_GEOGRAPHY } from './chapters/r2_creek_early_branch_geography.ts';
import { buildPrivateK8T1DryCliffPair, PRIVATE_K8_DRY_LIP_MAP } from './chapters/r2_kiln_salt_dry_cliff_pair.ts';
import { SALT_STORY_WATER } from './chapters/salt_tide_beacon_story_scene.ts';
import { buildCloudDockServiceCircuitsLayout, CLOUD_DOCK_NODES, CLOUD_DOCK_ROADS,
  CLOUD_DOCK_SERVICE_CIRCUITS_MAP, CLOUD_DOCK_SITES, CLOUD_WIND_SCREEN } from './chapters/cloud_cable_isles_scene.ts';
import { WINDPASS_NODES } from './chapters/crimson_windpass_scene.ts';
import { WIND_CLOUD_PATHS, WIND_CLOUD_GRATE, WIND_CLOUD_SITES } from './chapters/wind_cloud_passage_scene.ts';
import { DCKA_PADS, DCKA_SITES, DCKA_ORIGINAL_SEAMS, dckaExpectedWord,
  dawnCreekKilnArchiveLayout, dckaOriginalBridge } from './r2_dawn_creek_kiln_archive_layout.ts';
import { DOS_SITES, DOS_PADS, DOS_ORIGINAL_SEAMS, DOS_GATES, DOS_BED, dosExpectedWord,
  dosExpectedRoof, dosOriginalAmount, dawnCreekOrchardSugarLayout } from './r2_dawn_creek_orchard_sugar_layout.ts';
import { originalWindShiftOrderLayout, WIND_SHIFT_ORDER_MAP, WIND_SHIFT_ORDER_SEED } from './r2_wind_own_shift_order_layout.ts';
import { originalSaltOwnBeaconLayout, SALT_OWN_WORLD_FALLBACK_BIOME, SALT_OWN_WORLD_SEED,
  SALT_OWN_WORLD_SIDE, SALT_OWN_WORLD_HEIGHT, SALT_OWN_PADDING_WORD, SALT_OWN_DIAL_CUTS,
  saltOwnBeaconPairIndex, type SaltOwnBeaconPair } from './r2_salt_own_beacon_layout.ts';
import { NIGHT_OWN_RACK_SHIFT_STOCK, NIGHT_OWN_RACK_SHIFT_RACK,
  type NightOwnRackShiftStage } from './r2_night_own_rack_shift_layout.ts';

export type NineCell = readonly [x:number, y:number];
export type NineFoot = Readonly<{x:number;y:number;z:0}>;
export type NineTerrainState = Readonly<{
  creekRoute: CreekBayRoute | null;
  creekFluidDigest: string | null;
  orchardFirstWheat: boolean;
  night: Readonly<{stage:NightOwnRackShiftStage;stockChanges:number;rackChanges:number}>;
  saltDial: SaltOwnBeaconPair;
}>;
const cell = (x:number,y:number):NineCell => Object.freeze([x,y] as const);
export const nineFoot = ([x,y]:NineCell):NineFoot => Object.freeze({x:x+.5,y:y+.5,z:0 as const});
const same = (a:NineCell,b:NineCell) => a[0]===b[0] && a[1]===b[1];
const sameXY = (x:number,y:number,p:NineCell) => x===p[0] && y===p[1];
const inside = (x:number,y:number,w:number,h:number) => Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=0&&y>=0&&x<w&&y<h;
const road = (base:BaseFluid) => packTile({elev:Elevation.GROUND,base,obj:0,floor:2,meta:0,wire:0});
const grass = road(BaseFluid.GRASS), rock = road(BaseFluid.ROCK), sand = road(BaseFluid.GOLD_SAND);
const wall = packTile({elev:Elevation.GROUND,base:BaseFluid.ROCK,obj:351,floor:0,meta:0,wire:0});
const bridgeWest=cell(3,7), bridgeEast=cell(20,7);
const bridge = (region:'nine-wind-safe-bridge'|'nine-salt-safe-bridge', seed:number, localBiome:'SKYSEA'|'CAVERN') => Object.freeze({
  region,version:region+'@1',width:24,height:16,seed,biome:'MEADOW' as const,localBiome,entry:bridgeWest,
});
export const NINE_REGION_SITES = Object.freeze({
  dawn:DOS_SITES.dawn, creek:DOS_SITES.creek, orchard:DOS_SITES.orchard,
  wind:Object.freeze({region:'crimson-windpass',version:WIND_SHIFT_ORDER_MAP,width:80,height:64,
    seed:WIND_SHIFT_ORDER_SEED,biome:'MEADOW' as const,localBiome:'MEADOW' as const,entry:WINDPASS_NODES.creek}),
  kiln:Object.freeze({...DCKA_SITES.kiln,version:'night-kiln-unified-k8-k9@1'}),
  salt:Object.freeze({region:'salt-tide-strait',version:'salt-tide-strait-beacon-story@1',
    width:SALT_OWN_WORLD_SIDE,height:SALT_OWN_WORLD_HEIGHT,seed:SALT_OWN_WORLD_SEED,
    biome:SALT_OWN_WORLD_FALLBACK_BIOME,localBiome:'OASIS' as const,entry:cell(8,18)}),
  sugar:DOS_SITES.sugar,
  cloud:Object.freeze({region:'cloud-cable-isles',version:CLOUD_DOCK_SERVICE_CIRCUITS_MAP,
    width:64,height:40,seed:792,biome:'MEADOW' as const,localBiome:'SKYSEA' as const,entry:CLOUD_DOCK_NODES.windEntry}),
  archive:DCKA_SITES.archive,
  ferry:DOS_SITES.ferry,
  'wind-bridge':bridge('nine-wind-safe-bridge',0x6e77,'SKYSEA'),
  'salt-bridge':bridge('nine-salt-safe-bridge',0x6e73,'CAVERN'),
} as const satisfies Record<NineLocation,Readonly<{
  region:string;version:string;width:number;height:number;seed:number;biome:string;localBiome:string;entry:NineCell
}>>);
export const NINE_LOCATIONS = Object.freeze(Object.keys(NINE_REGION_SITES) as NineLocation[]);
export const NINE_INITIAL_TERRAIN: NineTerrainState = Object.freeze({
  creekRoute:null,creekFluidDigest:null,orchardFirstWheat:true,
  night:Object.freeze({stage:'stock',stockChanges:0,rackChanges:0}),saltDial:SALT_OWN_DIAL_CUTS[0]!,
});
const hash = (v:unknown):v is string => typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
export function validNineTerrainState(s:NineTerrainState):boolean {
  const n=s.night;
  return typeof s.orchardFirstWheat==='boolean' &&
    (s.creekRoute===null?s.creekFluidDigest===null:Object.hasOwn(DOS_GATES,s.creekRoute)&&hash(s.creekFluidDigest)) &&
    Number.isSafeInteger(n.stockChanges)&&n.stockChanges>=0&&n.stockChanges<=128 &&
    (n.stage==='stock' ? n.stockChanges%2===0&&n.rackChanges===0 :
      (n.stage==='held'||n.stage==='rack')&&n.stockChanges%2===1&&n.rackChanges===Number(n.stage==='rack')) &&
    saltOwnBeaconPairIndex(s.saltDial)>=0;
}
const windBranch=CREEK_EARLY_BRANCH_GEOGRAPHY['windpass-north'];
const kilnBranch=CREEK_EARLY_BRANCH_GEOGRAPHY['kiln-south'];
const k8=cell(89,43), t1=cell(8,18);
type NinePad = Readonly<{region:NineLocation;cell:NineCell;walk:readonly NineCell[];sealed:readonly NineCell[];
  marker:readonly [NineCell,number]|null}>;
function walk(...points:NineCell[]):readonly NineCell[] {
  const p=points[0];if(!p)throw Error('Missing selected nine-region walk');
  let [x,y]=p;const out=[p];
  for(const [tx,ty] of points.slice(1)){
    if(x!==tx&&y!==ty)throw Error('Nine-region path needs a cardinal bend');
    while(x!==tx||y!==ty){x+=Math.sign(tx-x);y+=Math.sign(ty-y);out.push(cell(x,y));}
  }
  return Object.freeze(out);
}
const pad=(region:NineLocation,at:NineCell,retreat:readonly NineCell[],sealed:readonly NineCell[]=[],
  marker:readonly[NineCell,number]|null=null):NinePad=>
    Object.freeze({region,cell:at,walk:Object.freeze(retreat.slice()),sealed:Object.freeze(sealed.slice()),marker});
const deckWalk=walk(bridgeWest,bridgeEast);
const k8Plan=()=>buildPrivateK8T1DryCliffPair();
let pads:Readonly<Record<NinePadId,NinePad>>|undefined;
type NinePadId='dawn-west'|'creek-west'|'creek-north'|'orchard-g'|'creek-wind'|'wind-w0'|
  'creek-south'|'kiln-k0'|'orchard-k'|'sugar-north'|'ferry-k'|'ferry-north'|'wind-w8'|'cloud-entry'|
  'wind-bridge-w'|'wind-bridge-e'|'kiln-k8'|'salt-t1'|'salt-bridge-w'|'salt-bridge-e'|'kiln-k9'|'archive-p0';
export function ninePads():Readonly<Record<NinePadId,NinePad>> {
  if(pads)return pads;
  const k=k8Plan(), s=DOS_ORIGINAL_SEAMS, a=DCKA_ORIGINAL_SEAMS;
  return pads=Object.freeze({
    'dawn-west':pad('dawn',DOS_PADS.dawnWest,walk(DOS_PADS.dawnWest,cell(7,12))),
    'creek-west':pad('creek',DOS_PADS.creekWest,walk(DOS_PADS.creekWest,cell(9,34))),
    'creek-north':pad('creek',DOS_PADS.creekNorth,s.creekNorth.path),
    'orchard-g':pad('orchard',DOS_PADS.orchardG,s.orchardG.path),
    'creek-wind':pad('creek',windBranch.creek.standingCell,windBranch.creek.toSafety,
      [windBranch.creek.firstRock,windBranch.creek.boundaryRock]),
    'wind-w0':pad('wind',windBranch.regional.standingCell,windBranch.regional.toSafety,[WINDPASS_NODES.closedBridge],
      [windBranch.regional.facility.at,windBranch.regional.facility.obj]),
    'creek-south':pad('creek',DCKA_PADS.creekSouth,a.creekSouth.path,a.creekSouth.walls),
    'kiln-k0':pad('kiln',DCKA_PADS.kilnK0,a.kilnK0.path,a.kilnK0.walls,a.kilnK0.marker),
    'orchard-k':pad('orchard',DOS_PADS.orchardK,s.orchardK.path,[],s.orchardK.marker),
    'sugar-north':pad('sugar',DOS_PADS.sugarNorth,s.sugarNorth.path),
    'ferry-k':pad('ferry',DOS_PADS.ferryK,s.ferry.path,[],s.ferry.marker),
    'ferry-north':pad('ferry',DOS_PADS.ferryNorth,s.ferry.path,[],s.ferry.marker),
    'wind-w8':pad('wind',WIND_CLOUD_W8_FOOT(),walk(...WIND_CLOUD_PATHS.shelter),WIND_CLOUD_GRATE.cells,
      [WIND_CLOUD_SITES.landing.at,WIND_CLOUD_SITES.landing.obj]),
    'cloud-entry':pad('cloud',CLOUD_DOCK_NODES.windEntry,walk(...CLOUD_DOCK_ROADS.windEntry),
      [CLOUD_WIND_SCREEN,CLOUD_DOCK_NODES.closedDescent,CLOUD_DOCK_NODES.closedWhale],
      [CLOUD_DOCK_SITES.windDock.at,CLOUD_DOCK_SITES.windDock.obj]),
    'wind-bridge-w':pad('wind-bridge',bridgeWest,deckWalk),
    'wind-bridge-e':pad('wind-bridge',bridgeEast,deckWalk),
    'kiln-k8':pad('kiln',k8,k.night.retreat,[cell(14,8)]),
    'salt-t1':pad('salt',t1,k.salt.retreat,[cell(70,12),cell(82,14)]),
    'salt-bridge-w':pad('salt-bridge',bridgeWest,deckWalk),
    'salt-bridge-e':pad('salt-bridge',bridgeEast,deckWalk),
    'kiln-k9':pad('kiln',DCKA_PADS.kilnK9,a.kilnK9.path,a.kilnK9.walls.filter(p=>!same(p,k8)),a.kilnK9.marker),
    'archive-p0':pad('archive',DCKA_PADS.archiveP0,a.archiveP0.path,a.archiveP0.walls,a.archiveP0.marker),
  });
}
const WIND_CLOUD_W8_FOOT=()=>WIND_CLOUD_SITES.landing.anchor;
const edge=(from:NinePadId,to:NinePadId)=>Object.freeze({from,to});
export const NINE_REGION_LEGS = Object.freeze({
  'west-out':edge('dawn-west','creek-west'), 'west-back':edge('creek-west','dawn-west'),
  'orchard-out':edge('creek-north','orchard-g'), 'orchard-back':edge('orchard-g','creek-north'),
  'wind-out':edge('creek-wind','wind-w0'), 'wind-back':edge('wind-w0','creek-wind'),
  'kiln-out':edge('creek-south','kiln-k0'), 'kiln-back':edge('kiln-k0','creek-south'),
  'archive-out':edge('kiln-k9','archive-p0'), 'archive-back':edge('archive-p0','kiln-k9'),
  'board-k':edge('orchard-k','ferry-k'), 'land-north':edge('ferry-north','sugar-north'),
  'board-north':edge('sugar-north','ferry-north'), 'land-k':edge('ferry-k','orchard-k'),
  'wind-bridge-from-w8':edge('wind-w8','wind-bridge-w'),
  'wind-bridge-to-cloud':edge('wind-bridge-e','cloud-entry'),
  'wind-bridge-from-cloud':edge('cloud-entry','wind-bridge-e'),
  'wind-bridge-to-w8':edge('wind-bridge-w','wind-w8'),
  'salt-bridge-from-k8':edge('kiln-k8','salt-bridge-w'),
  'salt-bridge-to-t1':edge('salt-bridge-e','salt-t1'),
  'salt-bridge-from-t1':edge('salt-t1','salt-bridge-e'),
  'salt-bridge-to-k8':edge('salt-bridge-w','kiln-k8'),
} as const satisfies Record<NineLegId,ReturnType<typeof edge>>);
export function nineLegPads(id:NineLegId):Readonly<{origin:NinePad;destination:NinePad}>|null {
  if(!Object.hasOwn(NINE_REGION_LEGS,id))return null;
  const {from,to}=NINE_REGION_LEGS[id],p=ninePads();return Object.freeze({origin:p[from],destination:p[to]});
}
const ownDryWord=(side:NineLocation)=>side==='kiln'||side==='salt-bridge'?rock:side==='sugar'?sand:grass;
export function nineRoadWord(side:NineLocation,w:number):boolean {return w===ownDryWord(side);}
export const isNineOriginalCreekBridge=dckaOriginalBridge;
let authored:Readonly<Record<NineLocation, readonly number[]>>|undefined;
export function nineRegionLayout(){
  if(authored)return authored;
  const dos=dawnCreekOrchardSugarLayout(),dcka=dawnCreekKilnArchiveLayout(),plan=k8Plan(),k=dcka.words.kiln.slice(),
    cloud=buildCloudDockServiceCircuitsLayout(),salt=originalSaltOwnBeaconLayout();
  if(dos.words.dawn.some((w,i)=>w!==dcka.words.dawn[i]) || dos.words.creek.some((w,i)=>w!==dcka.words.creek[i]) ||
      cloud.mapVersion!==CLOUD_DOCK_SERVICE_CIRCUITS_MAP || cloud.width!==64 || cloud.height!==40 ||
      cloud.engineSize!==64 || cloud.cells.length!==4096 || plan.night.mapVersion!==PRIVATE_K8_DRY_LIP_MAP ||
      plan.night.changed.length!==45 || !same(plan.night.foot,k8) || !same(plan.salt.foot,t1))
    throw Error('Old authored maps or preimages disagree in the selected nine-region composition');
  for(const [x,y] of plan.night.changed){
    const i=y*96+x,v=plan.night.tiles[i];
    if(k[i]!==wall || !v || packTile(v)!==rock)throw Error('K8 shoulder would overwrite occupied K9 source');
    k[i]=rock;
  }
  const newBridge=(p:NineLocation)=>Object.freeze(Array.from({length:24*24},(_,i)=>{
    const x=i%24,y=Math.floor(i/24);
    return x>=2&&x<=21&&y>=6&&y<=8?ownDryWord(p):wall;
  }));
  const words=Object.freeze({
    ...dos.words, wind:originalWindShiftOrderLayout().words,kiln:Object.freeze(k),
    salt:Object.freeze(Array.from({length:SALT_OWN_WORLD_SIDE**2},(_,i)=>
      salt.baselineAt(i%SALT_OWN_WORLD_SIDE,Math.floor(i/SALT_OWN_WORLD_SIDE))??-1)),
    cloud:Object.freeze(cloud.cells.map(packTile)),archive:dcka.words.archive,
    'wind-bridge':newBridge('wind-bridge'),'salt-bridge':newBridge('salt-bridge'),
  });
  for(const r of NINE_LOCATIONS)if(words[r].length!==NINE_REGION_SITES[r].width**2||words[r].includes(-1))
    throw Error('Incomplete nine-region authored terrain: '+r);
  for(const p of Object.values(ninePads())){
    const n=NINE_REGION_SITES[p.region].width, at=([x,y]:NineCell)=>words[p.region][y*n+x];
    if(!p.walk.some(q=>same(p.cell,q))||p.walk.some(q=>at(q)!==ownDryWord(p.region)) ||
       p.sealed.some(q=>at(q)!==wall)||p.marker&&unpackTile(at(p.marker[0])??0).obj!==p.marker[1])
      throw Error('Selected original landing, dry route or sealed marker drift: '+p.region+'/'+p.cell.join(','));
  }
  return authored=words;
}
export const nineLogicalCell=(r:NineLocation,x:number,y:number) => {
  const m=NINE_REGION_SITES[r];return inside(x,y,m.width,m.height);
};
export const ninePageAxis=(r:NineLocation) => Math.ceil(NINE_REGION_SITES[r].width/CHUNK_SIZE);
export function nineExpectedWord(r:NineLocation,x:number,y:number,s:NineTerrainState=NINE_INITIAL_TERRAIN): number|null {
  const n=NINE_REGION_SITES[r].width,full=ninePageAxis(r)*CHUNK_SIZE;
  if(!inside(x,y,full,full))return null;
  if(x>=n||y>=n)return r==='salt'?SALT_OWN_PADDING_WORD:EMPTY_TILE;
  if(r==='creek'&&s.creekRoute&&DOS_GATES[s.creekRoute].some(p=>sameXY(x,y,p)))return DOS_BED;
  if(r==='orchard'&&!s.orchardFirstWheat)return dosExpectedWord(r,x,y,null,false);
  if(r==='kiln'&&(sameXY(x,y,NIGHT_OWN_RACK_SHIFT_STOCK)||sameXY(x,y,NIGHT_OWN_RACK_SHIFT_RACK)))
    return dckaExpectedWord(r,x,y,null,s.night.stage);
  if(r==='salt')return originalSaltOwnBeaconLayout().packedAt(x,y,s.saltDial);
  return nineRegionLayout()[r][y*n+x]??null;
}
export const nineExpectedRoof=(r:NineLocation,x:number,y:number)=>r==='sugar'?dosExpectedRoof(r,x,y):0;
export function nineInitialFluid(r:NineLocation,x:number,y:number):number {
  const n=NINE_REGION_SITES[r].width;if(!inside(x,y,n,n))return 0;
  switch(r){
    case 'dawn':return sameXY(x,y,DAWN_TOWN_TWO_WATERLINES.A.cell)?250:sameXY(x,y,DAWN_TOWN_TWO_WATERLINES.B.cell)?350:0;
    case 'creek':case 'orchard':case 'ferry':case 'sugar':return dosOriginalAmount(r,x,y);
    case 'salt':return sameXY(x,y,SALT_STORY_WATER.at)?SALT_STORY_WATER.amount:0;
    default:return 0;
  }
}
export function nineFluidBase(r:NineLocation,x:number,y:number,base:number):number {
  // Exact native fluid underlays, distinct from visible packed terrain:
  // DCKA original Night/Archive, Wind and Cloud are entirely dry; Salt
  // retains only its original static basin. DOS Creek/Orchard/Sugar/ferry
  // keep their own authored fluid-base alignment.
  if(r==='kiln'||r==='archive'||r==='wind'||r==='cloud'||r==='wind-bridge'||r==='salt-bridge')return BaseFluid.VOID;
  if(r==='salt'&&!sameXY(x,y,SALT_STORY_WATER.at))return BaseFluid.VOID;
  if(r==='dawn'&&!sameXY(x,y,DAWN_TOWN_TWO_WATERLINES.A.cell)&&!sameXY(x,y,DAWN_TOWN_TWO_WATERLINES.B.cell))return BaseFluid.VOID;
  return base;
}
export function nineFluidShape(r:NineLocation,s:NineTerrainState,a:Int32Array):boolean {
  const n=NINE_REGION_SITES[r].width;
  if(a.length!==n*n)return false;
  const route=r==='creek'?s.creekRoute:null;
  if(!route)return !a.some((v,i)=>v!==nineInitialFluid(r,i%n,Math.floor(i/n)));
  const open=DOS_GATES[route].map(([x,y])=>y*n+x);
  return a.reduce((x,y)=>x+y,0)===117595 && a[56*n+71]===0 &&
    open.every(i=>a[i]!>=200) && !a.some((v,i)=>v<0||v>CAP||
      (nineInitialFluid(r,i%n,Math.floor(i/n))===0&&!open.includes(i)&&v!==0) ||
      (i%n>=68&&i%n<=70&&Math.floor(i/n)>=55&&Math.floor(i/n)<=57&&v!==nineInitialFluid(r,i%n,Math.floor(i/n))));
}
