import {ITEM_BY_ID} from '../../../shared/constants/items.ts';
import type {KitchenState} from '../combat/cooking.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {sugarDigest,sugarOvenSourceRef,type SugarOwnJournal} from '../db/r2_original_sugar_own_local_journal.ts';
import {SUGAR_OWN_LOCAL_OVEN_TABLE as TABLE} from '../db/r2_original_sugar_own_local_schema.ts';
import {readSugarOwnLocalRoot,type SugarOwnLocalFile,type SugarOwnLocalRoot} from '../db/r2_original_sugar_own_local_private_file.ts';
import {WorldSim} from './world_sim.ts';
import {SUGAR_SITES} from '../world/r2_sugar_own_local_layout.ts';
import {observeSugarOwnFoot} from '../world/r2_sugar_own_local_footing.ts';
import {unpackTile} from '../../../shared/types/tile.ts';

const deny=():never=>{throw Error('Sugar original paid oven cannot be proved');};
function exactRecipe(output:163|602,station:509|508,input:123|163){
  const def=ITEM_BY_ID.get(output),recipe=def?.recipe;
  return !!recipe&&def.station===station&&Object.keys(recipe).length===1&&recipe[input]===2;
}
export const sugarOriginalMillRecipe=()=>exactRecipe(163,509,123);
const originalBake=()=>exactRecipe(602,508,163);
function anchored(w:WorldSim){
  const f=observeSugarOwnFoot(w,...SUGAR_SITES.oven.cell);
  if(!f||f.t.obj!==508||f.t.floor!==2||f.wet!==0||w.grid.chunks.size!==36)return false;
  let n=0;
  for(const c of w.grid.chunks.values())for(const v of c.cells)if(unpackTile(v).obj===508)n++;
  return n===1&&originalBake();
}
function burnerReady(k:KitchenState){
  return !k.fireOut&&k.fedTotal===0&&k.cooked===0&&k.lastItemId===0&&k.lastResult===null&&Object.keys(k.inputs).length===0;
}
type Live=Readonly<{world:WorldSim;kitchen:KitchenState;lot:string|null}>;
const hot=new WeakMap<SugarOwnLocalFile,Live>();
export function readSugarOwnOvenCut(raw:SqlConnection,i:SugarOwnJournal){
  const r=raw.all('SELECT slot,source_ref,state,lot_ref FROM main.'+TABLE,[]),v=r[0],source=sugarOvenSourceRef(i.state.scope);
  const lot=i.state.lot, state=lot===null?'ready':'spent';
  return r.length===1&&v?.slot===1&&v.source_ref===source&&v.state===state&&v.lot_ref===lot?
    sugarDigest(['sugar-native-oven@1',source,state,lot]):null;
}
export function installSugarOwnOven(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='install'||r.chapterImage.state.lot!==null||!anchored(r.world))return deny();
  if(raw.run('INSERT INTO main.'+TABLE+" (slot,source_ref,lot_ref,state) VALUES(1,?,NULL,'ready')",
    [sugarOvenSourceRef(r.scope)]).changes!==1)return deny();
  return readSugarOwnOvenCut(raw,r.chapterImage)??deny();
}
export function mountSugarOwnOven(root:SugarOwnLocalRoot,raw:SqlConnection,digest:string){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='install'&&r.operation!=='resume'||hot.has(r.file)||!anchored(r.world)
    ||readSugarOwnOvenCut(raw,r.chapterImage)!==digest)return false;
  const k=WorldSim.prototype.stationState.call(r.world,508);
  if(!burnerReady(k)||!r.current())return false;
  hot.set(r.file,Object.freeze({world:r.world,kitchen:k,lot:r.chapterImage.state.lot}));return true;
}
export function sugarOwnOvenReady(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active')??readSugarOwnLocalRoot(root,raw,'idle');
  if(!r)return false;
  const k=hot.get(r.file);
  return !!k&&k.world===r.world&&k.lot===null&&r.chapterImage.state.lot===null&&anchored(r.world)&&
    burnerReady(k.kitchen)&&k.kitchen===WorldSim.prototype.stationState.call(r.world,508)&&
    readSugarOwnOvenCut(raw,r.chapterImage)!==null&&r.current();
}
export function stageSugarOwnOven(root:SugarOwnLocalRoot,raw:SqlConnection,next:SugarOwnJournal){
  const r=readSugarOwnLocalRoot(root,raw,'active'),l=next.state.lot;
  if(!r||r.operation!=='chapter'||!l||!sugarOwnOvenReady(root,raw))return deny();
  const source=sugarOvenSourceRef(r.scope);
  if(raw.run('UPDATE main.'+TABLE+" SET state='spent',lot_ref=? WHERE slot=1 AND source_ref=? AND state='ready' AND lot_ref IS NULL",
    [l,source]).changes!==1)return deny();
  return readSugarOwnOvenCut(raw,next)??deny();
}
export function publishSugarOwnOven(root:SugarOwnLocalRoot,raw:SqlConnection,digest:string){
  const r=readSugarOwnLocalRoot(root,raw,'idle'),a=r&&hot.get(r.file);
  if(!r||!a||r.operation!=='chapter'||!r.chapterImage.state.lot||a.lot!==null||a.world!==r.world||
    !anchored(r.world)||!burnerReady(a.kitchen)||a.kitchen!==WorldSim.prototype.stationState.call(r.world,508)||
    readSugarOwnOvenCut(raw,r.chapterImage)!==digest||!r.current())return false;
  hot.set(r.file,Object.freeze({...a,lot:r.chapterImage.state.lot}));return true;
}
export function captureSugarOwnOven(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active'),a=r&&hot.get(r.file);
  if(!r||!a||r.operation!=='capture'||!r.current()||!anchored(r.world)||a.lot!==r.chapterImage.state.lot||
    a.world!==r.world||a.kitchen!==WorldSim.prototype.stationState.call(r.world,508)||!burnerReady(a.kitchen))return deny();
  return readSugarOwnOvenCut(raw,r.chapterImage)??deny();
}
