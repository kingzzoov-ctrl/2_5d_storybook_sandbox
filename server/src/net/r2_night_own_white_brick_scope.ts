/** Selected original Night first white brick. No generic inventory writer,
 * public route, old-file upgrade or cold reopening. Only a real fresh
 * allocation can mint its one private installation capability. */
import { createHash } from 'node:crypto';
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,claimFreshR2TerrainAllocation,
  hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,
  type FreshR2TerrainAllocation,type SqlConnection,SqliteDb } from '../db/driver.sqlite.ts';
import { RoomStatus } from '../db/repo.ts';
import { pinPrivateRegionalNativeSchema } from '../db/r2_private_regional_native_schema.ts';
import type { R2ProductionSave } from '../world/r2_production_regions.ts';
import { ITEM_BY_ID,matchRecipeByTags } from '../../../shared/constants/items.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

import { ORIGINAL_NIGHT_WHITE_BRICK_EDITION,ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE } from './r2_night_own_white_brick_contract.ts';
import { readOriginalNightWhiteBrickOwnerPin } from './r2_night_kiln_joint_owner.ts';
import { claimOriginalNativeNightWhiteBrickSite } from './r2_night_kiln_native_workshop.ts';
export { ORIGINAL_NIGHT_WHITE_BRICK_EDITION,ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE };
const map='night-kiln-private-heat-and-west-annex-native@1';
const scalar=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(v);
const identity=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const digest=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type Raw=SqlConnection;
type OwnerChoice=Readonly<{
  edition:typeof ORIGINAL_NIGHT_WHITE_BRICK_EDITION;allocation:FreshR2TerrainAllocation;raw:Raw;
  installation:string;roomId:string;ownerId:string;mapVersion:string
}>&R2ProductionSave;
export type OriginalNightWhiteBrickReceipt=Readonly<{
  edition:typeof ORIGINAL_NIGHT_WHITE_BRICK_EDITION;installation:string;roomId:string;actorId:string;visit:1;
  request:string;thermalRequest:string;heatFrame:number;ventFrame:number;returnFrame:number;frame:number;roomTick:number;
  itemId:306;consumedItemId:106;consumed:2;produced:1;bagBefore:string;bagAfter:string
}>;
type Receipt=OriginalNightWhiteBrickReceipt;
type Root=Readonly<{
  room:RoomRuntime;store:SqliteDb;actorId:string;current:(active:boolean)=>boolean;
  moveMethod:RoomRuntime['applyMove'];stepMethod:RoomRuntime['step'];
  beforeWrite:()=>boolean;prepareReceipt:(before:string,after:string)=>Receipt|null;
  beforePublish:()=>boolean;
}>;
const roots=new WeakMap<object,{scope:Root;claimed:boolean}>();

/** One true content recipe; no free forge, alternate station or supplied
 * material list. A held pair is ordinary owned material, not a grant. */
export function originalNightWhiteBrickRecipe(counts:ReadonlyMap<number,number>):boolean {
  const d=ITEM_BY_ID.get(306),stock:Record<number,number>={};
  for(const [id,n] of counts)stock[id]=n;
  const m=matchRecipeByTags(306,stock);
  return d?.station===503&&d.recipeAnyTag===undefined&&(d.output??1)===1&&
    d.recipe!==undefined&&Object.keys(d.recipe).length===1&&d.recipe[106]===2&&
    m.ok&&Object.keys(m.consumed).length===1&&m.consumed[106]===2;
}

/** This factory replaces (never repeats) the ordinary allocation claim
 * only for the separately selected first-white-brick file. The genuine
 * allocator's current native identity is kept in this private closure. */
export function claimOriginalNightWhiteBrickSelection(choice:OwnerChoice,ownerPin:unknown){
  const c=Object.freeze({...choice}),raw=c.raw,ownerView=readOriginalNightWhiteBrickOwnerPin(ownerPin);
  if(!ownerView||ownerView.selection.db!==raw||ownerView.selection.allocation!==c.allocation||
     ownerView.selection.ownerId!==c.ownerId||ownerView.selection.roomId!==c.roomId||
     ownerView.selection.mapVersion!==c.mapVersion||ownerView.selection.domain.worldNamespace!==c.worldNamespace||
     ownerView.selection.domain.contentRevision!==c.contentRevision||ownerView.selection.domain.worldSaveId!==c.worldSaveId||
     ownerView.selection.domain.saveEpoch!==c.saveEpoch)return null;
  if(c.edition!==ORIGINAL_NIGHT_WHITE_BRICK_EDITION||c.mapVersion!==map||
     c.worldNamespace!=='storybook-r2'||c.contentRevision!=='r2-region-content-set@1'||
     !identity(c.installation)||!identity(c.worldSaveId)||!identity(c.saveEpoch)||!identity(c.ownerId)||
     !/^r2:kiln-joint:[A-Za-z0-9._-]{1,72}$/.test(c.roomId)||
     !hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)return null;
  const allocationPin=claimFreshR2TerrainAllocation(c.allocation,raw);
  if(!allocationPin)return null;
  const table='main.'+ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE,
    selectedSchema=pinPrivateRegionalNativeSchema(raw,ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE);
  const marker=[c.installation,c.worldNamespace,c.contentRevision,c.worldSaveId,c.saveEpoch,c.roomId,c.ownerId,c.mapVersion,c.edition];
  let selected:Readonly<{room:RoomRuntime;store:SqliteDb;world:WorldSim}>|null=null;
  let currentRoot:object|null=null;
  function native(active:boolean){
    try{return ownerView!.current()&&allocationPin!()&&hasOriginalNodeSqliteAdapter(raw)&&
      raw.nativeTransactionStatusSupported===true&&raw.isTransactionActive?.()===active&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===active&&
      raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
      raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&selectedSchema.known(true,active)&&
      raw.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(raw)===active;}
    catch{return false;}
  }
  function row(active:boolean){
    if(!native(active))return null;
    const format=raw.all('SELECT singleton,map_version FROM main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' LIMIT 2',[]);
    const records=raw.all('SELECT * FROM '+table+' WHERE slot=1 AND installation=? AND namespace=? AND content_rev=? AND world_save=? AND save_epoch=? AND room_id=? AND actor_id=? AND map_version=? AND edition=? LIMIT 2',marker);
    return format.length===1&&format[0]?.singleton===1&&format[0].map_version===map&&records.length===1&&native(active)?records[0]!:null;
  }
  function bindRoom(room:RoomRuntime,store:SqliteDb,world:WorldSim){
    try{
      const r=row(false);
      if(selected!==null||!r||r.phase!=='ready'||r.visit!==null||r.receipt_json!==null||
         room.db!==store||SqliteDb.prototype.connection.call(store)!==raw||room.worldSaveHost!==world||
         room.id!==c.roomId||room.ownerId!==c.ownerId||world.roomId!==c.roomId||room.status!==RoomStatus.OPEN||
         room.state.roomId!==c.roomId||room.members.size!==0||world.playerCount!==0||world.frame!==0)return false;
      selected=Object.freeze({room,store,world});return true;
    }catch{return false;}
  }
  function begin(session:unknown,request:string,proof:unknown){
    try{
      if(!selected||currentRoot!==null||!key(request)||!ownerView!.owns(session,'white-brick')||!native(true))return null;
      const {room,store,world}=selected,pin=room.pinPrivateNativeVisitBody(store,world,c.ownerId),root=Object.freeze({});
      const site=claimOriginalNativeNightWhiteBrickSite(proof,ownerPin,session,room,store,c.ownerId);
      if(!site||!key(site.request)||![site.heatFrame,site.ventFrame,site.frame,site.roomTick,site.returnFrame].every(scalar)||
         site.heatFrame>=site.ventFrame||site.ventFrame>=site.returnFrame||site.returnFrame>site.frame)return null;
      if(!pin||pin.member!==site.member||pin.body!==site.body)return null;
      const current=(active:boolean)=>{
        try{const r=row(active);return currentRoot===root&&!!r&&r.phase==='occupied'&&r.visit===1&&
          selected?.room===room&&room.db===store&&SqliteDb.prototype.connection.call(store)===raw&&
          room.worldSaveHost===world&&room.status===RoomStatus.OPEN&&room.id===c.roomId&&
          room.state.roomId===c.roomId&&world.roomId===c.roomId&&room.ownerId===c.ownerId&&
          room.members.size===1&&world.playerCount===1&&pin.current()&&
          pin.member===site.member&&pin.body===site.body&&world.frame===site.frame&&room.state.meta.tick===site.roomTick&&
          ownerView!.owns(session,'white-brick')&&site.current(active)&&native(active);}
        catch{return false;}
      };
      const beforeWrite=()=>current(true)&&row(true)?.receipt_json===null&&current(true);
      let receipt:Receipt|null=null;
      const scope:Root=Object.freeze({room,store,actorId:c.ownerId,moveMethod:site.moveMethod,stepMethod:site.stepMethod,current,beforeWrite,
        prepareReceipt(before:string,after:string){
          if(receipt||!beforeWrite()||before===after||
             raw.get('SELECT inventory_json FROM main.users WHERE id=?',[c.ownerId])?.inventory_json!==before)return null;
          receipt=Object.freeze({edition:c.edition,installation:c.installation,roomId:c.roomId,actorId:c.ownerId,visit:1 as const,
            request,thermalRequest:site.request,heatFrame:site.heatFrame,ventFrame:site.ventFrame,returnFrame:site.returnFrame,
            frame:site.frame,roomTick:site.roomTick,itemId:306 as const,consumedItemId:106 as const,consumed:2 as const,produced:1 as const,
            bagBefore:digest(before),bagAfter:digest(after)});
          return receipt;
        },
        beforePublish(){
          if(!receipt||!current(false)||row(false)?.receipt_json!==JSON.stringify(receipt))return false;
          const saved=raw.get('SELECT inventory_json FROM main.users WHERE id=?',[c.ownerId])?.inventory_json;
          return typeof saved==='string'&&digest(saved)===receipt.bagAfter&&current(false);
        },
      });
      currentRoot=root;
      if(!beforeWrite()){currentRoot=null;return null;}
      roots.set(root,{scope,claimed:false});
      return Object.freeze({root,retire(){roots.delete(root);if(currentRoot===root)currentRoot=null;}});
    }catch{currentRoot=null;return null;}
  }
  return Object.freeze({allocationPin,bindRoom,begin});
}

/** Actual private staged Room method is the only consumer. A structural
 * callback/object, another actor or a second call cannot substitute. */
export function claimOriginalNightWhiteBrickInventory(room:RoomRuntime,store:SqliteDb,actorId:string,root:object){
  const r=roots.get(root);
  if(!r||r.claimed||r.scope.room!==room||r.scope.store!==store||r.scope.actorId!==actorId||
     !r.scope.beforeWrite())return null;
  r.claimed=true;return r.scope;
}
