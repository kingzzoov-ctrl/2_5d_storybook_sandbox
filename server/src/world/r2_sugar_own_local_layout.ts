import { BaseFluid, Elevation, packTile, type TileFields } from '../../../shared/types/tile.ts';
import { buildSugarTideShoalScene, SHOAL_NODES, SHOAL_ROADS, SHOAL_SITES } from './chapters/sugar_tide_shoal_scene.ts';

export const SUGAR_SIDE=88, SUGAR_HEIGHT=64, SUGAR_PAGES=6, SUGAR_ROOF=373;
export type SugarCell=readonly [number,number];
const at=(x:number,y:number):SugarCell=>Object.freeze([x,y] as const);
const center=([x,y]:SugarCell)=>at(x+.5,y+.5);
const site=(obj:number,cell:SugarCell,foot:SugarCell)=>Object.freeze({obj,cell,foot:center(foot)});
export const SUGAR_LANDING=center(SHOAL_NODES.orchardQuay);
export const SUGAR_LOW_SOURCE=Object.freeze({cell:at(54,30),amount:260,elev:Elevation.GROUND,base:BaseFluid.SHALLOW_WATER,id:'original-low-water'});
export const SUGAR_NORTH_SOURCE=Object.freeze({cell:at(14,28),amount:180,elev:Elevation.DEEP,base:BaseFluid.SHALLOW_WATER,id:'original-north-water'});
export const SUGAR_GRAINS=Object.freeze([site(123,at(18,31),at(19,31)),site(123,at(18,32),at(19,31)),site(123,at(22,31),at(21,31)),site(123,at(22,32),at(21,31))]);
export const SUGAR_SITES=Object.freeze({
  dispatch:site(516,SHOAL_SITES.dispatch.at,SHOAL_NODES.desk),marker:site(516,SHOAL_SITES.gauge.at,SHOAL_NODES.gauge),
  low:site(516,at(52,29),at(52,30)),north:site(516,at(16,27),at(16,28)),
  mill:site(509,at(52,31),at(52,30)),oven:site(508,SHOAL_SITES.oven.at,SHOAL_NODES.oven),
  shade:site(513,SHOAL_SITES.shade.at,SHOAL_NODES.shade),backup:site(513,SHOAL_SITES.backup.at,SHOAL_NODES.backup),
  receive:site(513,at(74,32),SHOAL_NODES.receiving),receivingSign:site(516,SHOAL_SITES.receiving.at,SHOAL_NODES.receiving),
});
export type SugarSite=typeof SUGAR_SITES[keyof typeof SUGAR_SITES];
export const SUGAR_ROUTES=Object.freeze({
  north:Object.freeze({out:Object.freeze(SHOAL_ROADS.shade.map(center)),delivery:Object.freeze(SHOAL_ROADS.shadeDelivery.map(center)),slot:1,site:SUGAR_SITES.shade}),
  south:Object.freeze({out:Object.freeze(SHOAL_ROADS.backup.map(center)),delivery:Object.freeze(SHOAL_ROADS.backupDelivery.map(center)),slot:2,site:SUGAR_SITES.backup}),
});
export const SUGAR_RESIDENTS=Object.freeze([
  Object.freeze({label:'糖霜',home:center(at(45,28)),work:center(at(45,27)),visit:SUGAR_SITES.oven.foot,windows:Object.freeze([[420,690],[960,1140]] as const)}),
  Object.freeze({label:'可可',home:center(at(72,34)),work:center(at(72,33)),visit:SUGAR_SITES.receive.foot,windows:Object.freeze([[810,1080]] as const)}),
]);
const bank:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GOLD_SAND,obj:0,floor:2,wire:0,meta:0});
const idx=(x:number,y:number)=>y*SUGAR_SIDE+x;
type Layout=Readonly<{planned:readonly Readonly<TileFields>[];amounts:Uint16Array;roofs:Uint16Array;cropByIndex:Map<number,number>}>;
let mounted:Layout|undefined;
function readLayout():Layout {
  if(mounted)return mounted;
  const base=buildSugarTideShoalScene();
  if(base.width!==SUGAR_SIDE||base.height!==SUGAR_HEIGHT||base.engineSize!==SUGAR_SIDE||base.tiles.length!==SUGAR_SIDE*SUGAR_SIDE)
    throw Error('Original Sugar tiles changed');
  const planned=base.tiles.slice();
  const amounts=new Uint16Array(planned.length),roofs=new Uint16Array(planned.length);
  for(const source of base.initialWater)amounts[idx(...source.at)]=source.amount;
  const exactRock=(t:Readonly<TileFields>)=>t.obj===351&&t.base===BaseFluid.ROCK&&t.elev===Elevation.GROUND&&t.floor===0&&t.wire===0&&t.meta===0;
  for(let y=27;y<=29;y++)for(let x=16;x<=17;x++){
    const i=idx(x,y); if(!exactRock(planned[i]!))throw Error('Original north spur changed'); planned[i]=bank;
  }
  const basin=idx(...SUGAR_NORTH_SOURCE.cell);
  if(!exactRock(planned[basin]!))throw Error('Original north basin changed');
  planned[basin]=Object.freeze({...bank,elev:Elevation.DEEP,base:SUGAR_NORTH_SOURCE.base,floor:0});
  amounts[basin]=SUGAR_NORTH_SOURCE.amount;
  for(const s of [SUGAR_SITES.low,SUGAR_SITES.north,SUGAR_SITES.mill,SUGAR_SITES.receive,...SUGAR_GRAINS]){
    const i=idx(...s.cell),old=planned[i]!;
    if(old.obj!==0||old.floor!==2||old.base!==BaseFluid.GOLD_SAND)throw Error('Original dry fixture cell changed');
    planned[i]=Object.freeze({...old,obj:s.obj});
  }
  for(let y=16;y<=18;y++)for(let x=57;x<=59;x++){
    const i=idx(x,y);if(planned[i]!.floor!==2||planned[i]!.base!==BaseFluid.GOLD_SAND)throw Error('Original shade floor changed');
    roofs[i]=SUGAR_ROOF;
  }
  if(amounts.filter(v=>v>0).length!==10||amounts.reduce((a,b)=>a+b,0)!==2520
    ||!exactRock(planned[idx(10,0)]!)||!exactRock(planned[idx(82,47)]!)||!exactRock(planned[idx(81,10)]!))
    throw Error('Original Sugar water or closed ridge changed');
  const cropByIndex=new Map<number,number>(SUGAR_GRAINS.map((g,i)=>[idx(...g.cell),i]));
  mounted=Object.freeze({planned:Object.freeze(planned),amounts,roofs,cropByIndex});
  return mounted;
}
export function sugarOwnLocalCell(x:number,y:number,removedMask:number):Readonly<TileFields>|null {
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=SUGAR_SIDE||y>=SUGAR_SIDE)return null;
  const {cropByIndex,planned}=readLayout(),i=idx(x,y),g=cropByIndex.get(i),cell=planned[i]!;
  return g!==undefined&&(removedMask&(1<<g))!==0?bank:cell;
}
export function sugarOwnLocalWater(x:number,y:number):number{return readLayout().amounts[idx(x,y)]??0;}
export function sugarOwnLocalRoof(x:number,y:number):number{return readLayout().roofs[idx(x,y)]??0;}
export function sugarOwnLocalWord(x:number,y:number,removedMask:number):number|null {
  const t=sugarOwnLocalCell(x,y,removedMask);return t===null?null:packTile(t);
}
