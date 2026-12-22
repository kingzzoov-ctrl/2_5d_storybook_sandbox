import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import {
  ORCHARD_EAST_DOCK_AUTHOR, ORCHARD_EAST_DOCK_AUTHOR_MAP, buildOrchardEastDockAuthorScene,
} from './r2-author-orchard-east-dock-scene.ts';
import {
  SALT_EAST_SHORE_AUTHOR, SALT_EAST_SHORE_AUTHOR_MAP, buildSaltEastShoreAuthorScene,
} from './r2-author-salt-river-bank-scene.ts';
import {
  SUGAR_COOL_RETURN_AUTHOR, SUGAR_COOL_RETURN_AUTHOR_MAP, buildSugarCoolReturnAuthorScene,
} from './r2-author-sugar-cool-service-scene.ts';
import {
  loadR2AuthorNativeGrid, r2AuthorFoot, reverseR2AuthorWalk, type R2AuthorCell, type R2AuthorTerrainLayout,
} from './r2-author-terrain-native.ts';

export const ORCHARD_COAST_AUTHOR_MAPS=Object.freeze([
  ORCHARD_EAST_DOCK_AUTHOR_MAP,SALT_EAST_SHORE_AUTHOR_MAP,SUGAR_COOL_RETURN_AUTHOR_MAP,
] as const);
type MapVersion=typeof ORCHARD_COAST_AUTHOR_MAPS[number];
export interface R2OrchardCoastTerrainOptions {
  readonly mode:'in-process-orchard-coast-terrain@1';
  readonly backend:'memory';
  readonly mapVersion:MapVersion;
}

type NamedWalk=readonly [name:string,anchors:readonly R2AuthorCell[]];
interface ServiceFootprint {
  readonly key:string; readonly foot:R2AuthorCell;
  readonly fixtures:readonly Readonly<{at:R2AuthorCell;obj:number}>[];
}
interface AuthoredSelection {
  readonly layout:R2AuthorTerrainLayout; readonly region:string; readonly underlay:string;
  readonly biome:string; readonly seed:number; readonly surface:BaseFluid;
  readonly hold:R2AuthorCell; readonly closure:readonly R2AuthorCell[];
  readonly main:NamedWalk; readonly alternate:NamedWalk; readonly more:readonly NamedWalk[];
  readonly services:readonly ServiceFootprint[];
}

function authored(mapVersion:MapVersion):AuthoredSelection {
  switch(mapVersion) {
    case ORCHARD_EAST_DOCK_AUTHOR_MAP: {
      const s=ORCHARD_EAST_DOCK_AUTHOR;
      return {...s,layout:buildOrchardEastDockAuthorScene(),biome:'VALLEY',seed:743,surface:BaseFluid.GRASS,
        main:['original-high-dike',s.ordinaryRetreat],alternate:['east-dock-shoulder',s.shoulderRetreat],
        more:[['original-farm-lane',s.farmRetreat]]};
    }
    case SALT_EAST_SHORE_AUTHOR_MAP: {
      const s=SALT_EAST_SHORE_AUTHOR;
      return {...s,layout:buildSaltEastShoreAuthorScene(),biome:'OASIS',seed:786,surface:BaseFluid.GRASS,
        main:['original-river-bank',s.ordinaryRetreat],alternate:['east-bank-shoulder',s.shoulderRetreat],
        more:[['post-to-gauge',s.postToGauge],['post-to-high-bank',s.postToHighBank],
          ['gauge-to-high-bank',s.gaugeToHighBank],['headland-to-archive-shore',s.headlandToArchive]]};
    }
    case SUGAR_COOL_RETURN_AUTHOR_MAP: {
      const s=SUGAR_COOL_RETURN_AUTHOR;
      return {...s,layout:buildSugarCoolReturnAuthorScene(),biome:'DESSERT',seed:751,surface:BaseFluid.GOLD_SAND,
        main:['original-north-quay-to-desk',s.ordinaryRetreat],alternate:['receiving-via-cool-outer-walk',s.receivingViaOuterWalk],
        more:[['receiving-via-original-shade',s.receivingViaOldShade],['receiving-via-original-backup',s.receivingViaOldBackup],
          ['original-fork-to-oven-foot',s.forkToOvenWorkFoot]]};
    }
  }
  throw Error('Unknown author coast map');
}

/** Export only a verified fixed terrain view. The two shores are separate
 * drafts; this tool cannot open a route, act at a station, or sign cargo. */
export function loadR2OrchardCoastTerrain(o:R2OrchardCoastTerrainOptions) {
  const keys=['mode','backend','mapVersion'] as const;
  if (!o || typeof o!=='object' || Object.keys(o).length!==keys.length || !keys.every(k=>Object.hasOwn(o,k)))
    throw Error('An exact author coast version is required');
  const {mode,backend,mapVersion}=o;
  if (mode!=='in-process-orchard-coast-terrain@1' || backend!=='memory' ||
      (mapVersion!==ORCHARD_EAST_DOCK_AUTHOR_MAP && mapVersion!==SALT_EAST_SHORE_AUTHOR_MAP &&
       mapVersion!==SUGAR_COOL_RETURN_AUTHOR_MAP)) throw Error('An exact author coast version is required');
  const {layout,region,underlay,biome,seed,surface,hold,closure,main,alternate,more,services}=authored(mapVersion);
  const grid=loadR2AuthorNativeGrid(layout,{mapVersion,region,biome,seed});
  if (!grid.readDryWalk([hold],surface) || !closure.every(grid.closedRockAt))
    throw Error('Original coast closure or new dry holding foot changed');
  function requiredWalk([name,anchors]:NamedWalk) {
    const cells=grid.readDryWalk(anchors,surface);
    if (!cells) throw Error('Unconfirmed coastal dry walk '+name);
    return Object.freeze({name,towardLand:cells,back:reverseR2AuthorWalk(cells)});
  }
  function requiredService({key,foot,fixtures}:ServiceFootprint) {
    if (!grid.readDryWalk([foot],surface) || !fixtures.every(({at:[x,y],obj})=>{
      const t=grid.cellAt(x,y);
      return t?.elev===Elevation.GROUND && t.base===surface && t.floor===2 && t.obj===obj && grid.amountAt(x,y)===0;
    })) throw Error('Unconfirmed original coastal station '+key);
    return Object.freeze({key,foot:r2AuthorFoot(foot),fixtures:Object.freeze(fixtures.map(({at,obj})=>Object.freeze({at,obj})))});
  }
  const primary=requiredWalk(main),secondary=requiredWalk(alternate);
  const coastLocal=Object.freeze({
    scope:'local-geometry-only' as const,holdFoot:r2AuthorFoot(hold),
    routes:Object.freeze([primary,secondary,...more.map(requiredWalk)]),
    serviceFootprints:Object.freeze(services.map(requiredService)),
  });
  const {width,height,engineSize}=layout;
  return Object.freeze({
    status:'isolated-native-terrain' as const,region,mapVersion,underlay,width,height,engineSize,
    standingFoot:r2AuthorFoot(primary.towardLand[0]!),toSafety:primary.towardLand,backToFoot:primary.back,
    auxiliaryWalk:secondary.towardLand,reverseAuxiliaryWalk:secondary.back,coastLocal,
    cellAt:grid.cellAt,amountAt:grid.amountAt,closedEdge:true as const,publicEntry:false as const,
  });
}
