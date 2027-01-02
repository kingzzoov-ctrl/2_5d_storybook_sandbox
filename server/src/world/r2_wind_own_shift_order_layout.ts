/** Authored W8 layout only; never a connection or public gate. */
import { BaseFluid,Elevation,packTile } from '../../../shared/types/tile.ts';
import { WINDPASS_NODES,WINDPASS_ROADS,WINDPASS_SITES } from './chapters/crimson_windpass_scene.ts';
import { WIND_CLOUD_PASSAGE_MAP,WIND_CLOUD_PATHS,WIND_CLOUD_GRATE,WIND_CLOUD_SITES,buildWindCloudPassageScene }
  from './chapters/wind_cloud_passage_scene.ts';
export { WIND_CLOUD_PASSAGE_MAP as WIND_SHIFT_ORDER_MAP };
export const WIND_SHIFT_ORDER_FORMAT='crimson-own-local-shift-order-v1' as const;
export const WIND_SHIFT_ORDER_EDITION='crimson-windpass-own-shift-order@1' as const;
export const WIND_SHIFT_ORDER_REGION='crimson-windpass' as const;
export const WIND_SHIFT_ORDER_SEED=745;
export const WIND_SHIFT_ORDER_SIDE=80,WIND_SHIFT_ORDER_HEIGHT=64;
export const WIND_SHIFT_ORDER_PAGES=25;
export const WIND_SHIFT_ORDER_LANDING=Object.freeze({x:18.5,y:55.5,z:0 as const});
export const WIND_SHIFT_ORDER_ROOM_PREFIX='r2:wind-own-shift-order:';
export type WindShiftCell=readonly [number,number];
export const WIND_SHIFT_ORDER_LAYOUT=Object.freeze({
  shelf:Object.freeze({foot:WINDPASS_NODES.shelf,at:WINDPASS_SITES.loanDesk.at,obj:516,post:Object.freeze([22,44] as const)}),
  lower:Object.freeze({foot:WINDPASS_NODES.lower,at:WINDPASS_SITES.lowerMarker.at,obj:516,post:Object.freeze([52,43] as const)}),
  upper:Object.freeze({foot:WINDPASS_NODES.upper,at:WINDPASS_SITES.upperMarker.at,obj:516,post:Object.freeze([58,21] as const)}),
  w8:Object.freeze({foot:WINDPASS_NODES.closedCloud,at:WIND_CLOUD_SITES.landing.at,obj:516,post:Object.freeze([70,14] as const)}),
  bath:Object.freeze({foot:WINDPASS_NODES.bath,at:WINDPASS_SITES.bathLandmark.at,obj:526,post:Object.freeze([37,38] as const)}),
});
export const WIND_SHIFT_ORDER_REST=Object.freeze({
  'r2-windpass-zhushao':Object.freeze([20,44] as const),
  'r2-windpass-feiyi':Object.freeze([37,39] as const),
});
const dry=packTile({elev:Elevation.GROUND,base:BaseFluid.GRASS,obj:0,floor:2,wire:0,meta:0});
const rock=packTile({elev:Elevation.GROUND,base:BaseFluid.ROCK,obj:351,floor:0,wire:0,meta:0});
export const WIND_SHIFT_ORDER_ROAD_WORD=dry;
export const isOriginalWindShiftOrderRoomId=(x:unknown):x is string=>typeof x==='string'&&
  /^r2:wind-own-shift-order:[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
export const windShiftOrderEngineCell=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&
  x<WIND_SHIFT_ORDER_SIDE&&y<WIND_SHIFT_ORDER_SIDE;
export const windShiftOrderLogicalCell=(x:number,y:number)=>windShiftOrderEngineCell(x,y)&&y<WIND_SHIFT_ORDER_HEIGHT;
const cell=(x:number,y:number)=>Object.freeze([x,y] as const);
const same=(a:WindShiftCell,b:WindShiftCell)=>a[0]===b[0]&&a[1]===b[1];
function axes(points:readonly WindShiftCell[]):readonly WindShiftCell[]{
  const out:WindShiftCell[]=[];
  for(const p of points){
    const q=out.at(-1);
    if(!q){out.push(p);continue;}
    let [x,y]=q;
    if(x!==p[0]&&y!==p[1])throw Error('Original Windpass needs an axis path');
    while(x!==p[0]||y!==p[1]){x+=Math.sign(p[0]-x);y+=Math.sign(p[1]-y);out.push(cell(x,y));}
  }
  if(out.some((p,i)=>out.slice(0,i).some(q=>same(p,q))))throw Error('Original Windpass path loops');
  return Object.freeze(out);
}
function authored(){
  const a=buildWindCloudPassageScene();
  if(a.width!==80||a.height!==64||a.engineSize!==80||a.tiles.length!==6400||a.entry[0]!==18||a.entry[1]!==55)
    throw Error('Original W8 layout drift');
  const words=Object.freeze(a.tiles.map(t=>packTile(t)));
  const at=(x:number,y:number)=>words[y*80+x]!;
  const fixture=(s:(typeof WIND_SHIFT_ORDER_LAYOUT)[keyof typeof WIND_SHIFT_ORDER_LAYOUT])=>{
    const [x,y]=s.at;
    return at(x,y)===packTile({elev:Elevation.GROUND,base:BaseFluid.GRASS,obj:s.obj,floor:2,wire:0,meta:0})&&
      at(s.foot[0],s.foot[1])===dry&&at(s.post[0],s.post[1])===dry;
  };
  if(!Object.values(WIND_SHIFT_ORDER_LAYOUT).every(fixture)||at(...WINDPASS_NODES.closedBridge)!==rock||
     at(...WINDPASS_NODES.closedShrine)!==rock||!WIND_CLOUD_GRATE.cells.every(p=>at(...p)===rock)||
     at(...WIND_CLOUD_SITES.west.at)!==packTile({elev:Elevation.GROUND,base:BaseFluid.GRASS,obj:403,floor:2,wire:0,meta:0})||
     at(...WIND_CLOUD_SITES.east.at)!==packTile({elev:Elevation.GROUND,base:BaseFluid.GRASS,obj:403,floor:2,wire:0,meta:0}))
    throw Error('Original W8 station/grate preimage drift');
  // Original roads plus the approved distinct real resident apron feet.
  // Concatenate segments between consecutive posts, with branches modeled
  // separately; the NPC never jumps from one canonical station to another.
  const core={
    zhu:axes([WIND_SHIFT_ORDER_REST['r2-windpass-zhushao'],WIND_SHIFT_ORDER_LAYOUT.shelf.post,cell(22,43),
      ...WINDPASS_ROADS.lower.slice(1),WIND_SHIFT_ORDER_LAYOUT.lower.post]),
    fei:axes([WIND_SHIFT_ORDER_REST['r2-windpass-feiyi'],WIND_SHIFT_ORDER_LAYOUT.bath.post,WINDPASS_NODES.bath,
      ...WINDPASS_ROADS.exterior.slice(1),...WIND_CLOUD_PATHS.shelter.slice(1),WIND_SHIFT_ORDER_LAYOUT.w8.post]),
  };
  const apron=[WIND_SHIFT_ORDER_LAYOUT.shelf.foot,WIND_SHIFT_ORDER_LAYOUT.lower.foot,WIND_SHIFT_ORDER_LAYOUT.upper.foot];
  if(![...core.zhu,...core.fei,...apron].every(p=>at(...p)===dry))throw Error('Windpass authored resident dry route is not intact');
  return Object.freeze({words,at,core:Object.freeze(core)});
}
let loaded:ReturnType<typeof authored>|undefined;
export function originalWindShiftOrderLayout(){return loaded??=authored();}
