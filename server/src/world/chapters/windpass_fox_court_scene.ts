import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { buildCrimsonWindpassScene, WINDPASS_NODES } from './crimson_windpass_scene.ts';

export const FOX_COURT_VERSION='crimson-windpass-fox-court-study@1';
export type FoxCourtCell=readonly [number,number];
const point=(x:number,y:number):FoxCourtCell=>Object.freeze([x,y]);
export const FOX_COURT_NODES=Object.freeze({
  lowerClock:WINDPASS_NODES.lower, threshold:point(61,42), practice:point(66,42),
  focus:WINDPASS_NODES.closedShrine, northRefuge:point(66,39), southRefuge:point(66,45),
});
const n=FOX_COURT_NODES;
const EAST_START=55, COURT_WEST=62, COURT_EAST=77, COURT_NORTH=34, COURT_SOUTH=50;
export const FOX_COURT_ROAD=Object.freeze([n.lowerClock,n.threshold,n.practice]);
export const FOX_COURT_SIGNS=Object.freeze([point(61,41),point(61,43)]);
const dry: Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GRASS,floor:2,obj:0,wire:0,meta:0});
const torii=Object.freeze({...dry,obj:516});

/** Clone the shipped rehearsal substrate. W9 is opened only in this detached
 * optional study. All existing coordinates including W6/W8 remain untouched. */
export function buildWindpassFoxCourtScene() {
  const base=buildCrimsonWindpassScene();
  const tiles=base.tiles.slice();
  const at=(x:number,y:number)=>y*base.engineSize+x;
  if (tiles[at(...n.focus)]?.obj!==351 || tiles[at(EAST_START-1,n.threshold[1])]?.floor!==2) {
    throw new Error('Unexpected original Windpass shrine boundary');
  }
  function paint(x:number,y:number,t:Readonly<TileFields>) {
    if(x<EAST_START || x>=base.width-1 || y<=0 || y>=base.height-1 || tiles[at(x,y)]?.obj!==351) {
      throw new Error('Fox court would overwrite previous scene geometry');
    }
    tiles[at(x,y)]=t;
  }
  for(let y=COURT_NORTH;y<=COURT_SOUTH;y++) for(let x=COURT_WEST;x<=COURT_EAST;x++) paint(x,y,dry);
  for(let x=EAST_START;x<COURT_WEST;x++) paint(x,n.threshold[1],dry);
  for(const [x,y] of FOX_COURT_SIGNS) paint(x,y,torii);
  return Object.freeze({...base,mapVersion:FOX_COURT_VERSION,tiles:Object.freeze(tiles)});
}
