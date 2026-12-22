import { withR2AuthorCoastPaving } from './r2_local_dry_retreat.ts';
import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { buildSaltTideBeaconStoryScene, SALT_STORY_WATER } from './salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_NODES, type SaltTideCell } from './salt_tide_strait_scene.ts';

export const SALT_ARCHIVE_LANDING_MAP = 'salt-tide-strait-archive-walk@1';
const cell=(x:number,y:number):SaltTideCell=>Object.freeze([x,y] as const);
export const SALT_ARCHIVE_CUT = SALT_TIDE_NODES.archiveClosed;
export const SALT_ARCHIVE_WALK = Object.freeze([
  SALT_TIDE_NODES.headland, cell(68,21), cell(68,15), cell(82,15), SALT_ARCHIVE_CUT,
]);
export const SALT_ARCHIVE_POST = Object.freeze({at:cell(83,13),obj:516});
const walk:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GRASS,floor:2,obj:0,wire:0,meta:0});

/** T5 to T10 on the opted-in dry cliff apron. The first leg is the existing
 * harbour road. No ramp in the old scene, coast/weather change or new craft. */
export function buildSaltArchiveLandingScene() {
  const base=buildSaltTideBeaconStoryScene(), tiles=base.tiles.slice();
  const k=(x:number,y:number)=>y*base.engineSize+x;
  if(tiles[k(...SALT_ARCHIVE_CUT)]?.obj!==351)throw Error('Legacy T10 should be a wall');
  const centers=new Set<number>();
  function paint(x:number,y:number) {
    centers.add(k(x,y));
    for(let yy=y-1;yy<=y+1;yy++)for(let xx=x-1;xx<=x+1;xx++){
      if(xx<67||xx>83||yy<13||yy>22)throw Error('T10 exceeds the dry cliff strip');
      const i=k(xx,yy),tile=tiles[i];
      if(tile?.elev===Elevation.GROUND&&tile.obj===351&&tile.base===BaseFluid.ROCK&&tile.floor===0)tiles[i]=walk;
      else if(!tile||tile.elev!==Elevation.GROUND||tile.obj!==0||tile.base!==BaseFluid.GRASS||tile.floor!==2)
        throw Error('Would overwrite a Salt road fixture');
    }
  }
  let [x,y]=SALT_ARCHIVE_WALK[1]!;
  paint(x,y);
  for(const [tx,ty] of SALT_ARCHIVE_WALK.slice(2)){
    if(x!==tx&&y!==ty)throw Error('T10 needs explicit bends');
    while(x!==tx||y!==ty){x+=Math.sign(tx-x);y+=Math.sign(ty-y);paint(x,y);}
  }
  const i=k(...SALT_ARCHIVE_POST.at);
  if(tiles[i]!==walk||centers.has(i))throw Error('T10 author plaque needs a side pad');
  tiles[i]=Object.freeze({...walk,obj:SALT_ARCHIVE_POST.obj});
  if([SALT_TIDE_NODES.cloudClosed,SALT_TIDE_NODES.arenaClosed].some(([x,y])=>tiles[k(x,y)]?.obj!==351))
    throw Error('T10 never opens Cloud or the arena');
  return Object.freeze({...base,mapVersion:SALT_ARCHIVE_LANDING_MAP,tiles:Object.freeze(tiles)});
}

export const SALT_EAST_SHORE_AUTHOR_MAP='salt-tide-strait-east-bank-shoulder-study@1';
/** One stable Salt map can retain the already-authored T10 interior dry
 * path; the added eastern local walk cannot mount a ferry or an archive gate. */
export function buildSaltEastShoreAuthorScene() {
  const base=buildSaltArchiveLandingScene();
  if (base.width!==104 || base.height!==72 || base.engineSize!==104 || base.mapVersion!==SALT_ARCHIVE_LANDING_MAP)
    throw Error('Unexpected Salt coastal underlay');
  const cells=withR2AuthorCoastPaving(base,[[13,34,19,36],[17,31,19,33],[20,31,23,33]],BaseFluid.GRASS,42);
  const initialAmounts=new Array<number>(cells.length).fill(0);
  const [x,y]=SALT_STORY_WATER.at;
  initialAmounts[y*base.engineSize+x]=SALT_STORY_WATER.amount;
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,initialAmounts:Object.freeze(initialAmounts),
    mapVersion:SALT_EAST_SHORE_AUTHOR_MAP,underlay:SALT_ARCHIVE_LANDING_MAP,
  });
}

export const SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP='salt-tide-strait-high-bank-maintenance-study@1';
/** Two off-line dry recesses and a dry western rise. The original deep
 * basin, its separating rock, source amount and marker readings do not change. */
export function buildSaltHighBankMaintenanceAuthorScene() {
  const base=buildSaltEastShoreAuthorScene();
  if (base.width!==104 || base.height!==72 || base.engineSize!==104 || base.mapVersion!==SALT_EAST_SHORE_AUTHOR_MAP)
    throw Error('Unexpected Salt maintenance underlay');
  const [x,y]=SALT_STORY_WATER.at,i=y*base.engineSize+x,t=base.cells[i];
  if (t?.elev!==Elevation.DEEP || t.base!==BaseFluid.SHALLOW_WATER || t.floor!==0 || t.obj!==0 ||
      base.initialAmounts[i]!==SALT_STORY_WATER.amount) throw Error('Missing original Salt standing basin');
  const cells=withR2AuthorCoastPaving({...base,tiles:base.cells},[
    [33,29,35,43], // western dry rise, 45
    [37,48,39,50], // T3 empty service recess, 9
    [70,33,70,35], // T6 freight layby, only old inland rock, 3
  ],BaseFluid.GRASS,57);
  return Object.freeze({...base,mapVersion:SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,underlay:SALT_EAST_SHORE_AUTHOR_MAP,cells});
}
