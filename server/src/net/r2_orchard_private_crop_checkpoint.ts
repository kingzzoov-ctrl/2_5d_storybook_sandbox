// Crop-only capsule for the separately selected native Orchard owner file.
// The outer file lifecycle owns the transaction, seal, retirement and admission.
// This module does not select the edition, create a file or write an SQL row.
import { createHash } from 'node:crypto';
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER, readOriginalNodeSqliteNativeTransactionActive, SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { RoomRuntime } from './room.ts';

export const PRIVATE_ORCHARD_COLD_CROP_EDITION='orchard-valley-own-local-cold@1';
export type OrchardPrivateCropPhase='capture'|'resume';
export type OrchardPrivateColdCropBinding=Readonly<{
  edition:typeof PRIVATE_ORCHARD_COLD_CROP_EDITION;
  actorId:string;
  visit:2;
  owns(root:object,phase:OrchardPrivateCropPhase):boolean;
}>;
type PrivateCropTerrain=Readonly<{
  db:SqlConnection;room:RoomRuntime;world:WorldSim;binding:OrchardPrivateColdCropBinding;installation:string;
}>;
export const privateCropKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
export const privateCropHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const privateCropInt=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
export const privateCropFraction=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;

function privateOrchardFileBoundary(src:PrivateCropTerrain,phase:OrchardPrivateCropPhase|'read'){
  const {db,room,world,binding,installation}=src,frame=world.frame,adapter=room.db,active=phase!=='read';
  try{
    if(binding.edition!==PRIVATE_ORCHARD_COLD_CROP_EDITION||binding.visit!==2||!privateCropKey(binding.actorId)||
       !Object.isFrozen(binding)||!privateCropKey(installation)||!privateCropInt(frame)||world.sizeCells!==48||world.worldSeed!==743||
       !world.terrainCollision||world.roomId!==room.id||!/^r2:orchard:[A-Za-z0-9._-]{1,88}$/.test(room.id)||
       room.ownerId!==binding.actorId||room.worldSaveHost!==world||!(adapter instanceof SqliteDb)||
       SqliteDb.prototype.connection.call(adapter)!==db||
       readOriginalNodeSqliteNativeTransactionActive(db)!==active||db.isTransactionActive?.()!==active||
       db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined||
       db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive'||
       db.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'||db.get('PRAGMA main.synchronous',[])?.synchronous!==2||
       db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||db.get('PRAGMA writable_schema',[])?.writable_schema!==0||
       db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return false;
    const databases=db.all('PRAGMA database_list',[]);
    if(databases.filter(r=>r.name==='main'&&typeof r.file==='string'&&r.file!=='').length!==1||
       databases.some(r=>r.name!=='main'&&r.name!=='temp'))return false;
    const marker=db.get('SELECT map_version FROM main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' WHERE singleton=1',[]);
    const owner=db.get('SELECT edition,installation,owner_id,room_id,state,frame FROM main.r2_original_orchard_own_local_file_v1 WHERE slot=1',[]);
    if(marker?.map_version!==binding.edition||owner?.edition!==binding.edition||owner.installation!==installation||
       owner.owner_id!==binding.actorId||owner.room_id!==room.id||owner.state!==(phase==='resume'?'terminal':'live')||
       (phase==='resume'&&owner.frame!==frame))return false;
    return room.worldSaveHost===world&&room.db===adapter&&SqliteDb.prototype.connection.call(adapter)===db&&
      world.frame===frame&&readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active;
  }catch{return false;}
}

export function ownsPrivateOrchardCropRoot(src:PrivateCropTerrain,root:object,phase:OrchardPrivateCropPhase){
  try{
    const frame=src.world.frame;
    return privateOrchardFileBoundary(src,phase)&&src.binding.owns(root,phase)===true&&
      src.world.frame===frame&&privateOrchardFileBoundary(src,phase);
  }catch{return false;}
}

// Status only. Actual active-owner seat is checked by the enclosing original
// wheat/J reader. This does not authorize an action or a restoration root.
export function mayReadPrivateOrchardCropFile(src:PrivateCropTerrain){
  return privateOrchardFileBoundary(src,'read');
}

export function privateOrchardCropSchema(db:SqlConnection,table:string,ddl:string,unique:number):string|null {
  if(!/^[a-z0-9_]+$/.test(table)||!privateCropInt(unique)||unique>3)return null;
  const found=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+
    'name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? ORDER BY name COLLATE BINARY',[table,table]);
  const declaration=db.all(`PRAGMA main.table_list('${table}')`,[]);
  if(found.length!==unique+1||declaration.length!==1||declaration[0]?.schema!=='main'||
     declaration[0]?.name!==table||declaration[0]?.strict!==1||declaration[0]?.wr!==0)return null;
  const explicit=found.find(row=>row.name===table);
  if(explicit?.type!=='table'||explicit.tbl_name!==table||explicit.sql!==ddl||!privateCropInt(explicit.rootpage,1))
    return null;
  for(let i=1;i<=unique;i++){
    const row=found.find(r=>r.name===`sqlite_autoindex_${table}_${i}`);
    if(row?.type!=='index'||row.tbl_name!==table||row.sql!==null||!privateCropInt(row.rootpage,1))return null;
  }
  return createHash('sha256').update(JSON.stringify(found.map(r=>[r.type,r.name,r.rootpage,r.sql]))).digest('hex');
}

// A null growth pair is one old unpaid-to-bag harvest already on the ground,
// not raw coordinates or an item amount chosen by the caller.
export type OrchardCropColdCell=readonly [
  plot:number,plant:number,growth:readonly [progress:number,moisture:number]|null,
];
export type OrchardCropColdState=Readonly<{
  schema:string;journal:string;head:number;lots:boolean;pair:boolean;stock:boolean;j:string;
  cells:readonly OrchardCropColdCell[];
}>;
type Natural=readonly [request:string,before:string,after:string];
export type OrchardCropColdImage=Readonly<{
  installation:string;room:string;actor:string;visit:2;frame:number;bag:string;schema:string;
  natural:Natural|null;single:boolean;initialLots:boolean;crops:OrchardCropColdState;
}>;
const tag='orchard-private-crop-checkpoint@1';

export function writePrivateOrchardCropImage(v:OrchardCropColdImage):string {
  const c=v.crops;
  return JSON.stringify([tag,v.installation,v.room,v.actor,v.visit,v.frame,v.bag,v.schema,v.natural,
    v.single,v.initialLots,[c.schema,c.journal,c.head,c.lots,c.pair,c.stock,c.j,c.cells]]);
}

export function readPrivateOrchardCropImage(raw:unknown):OrchardCropColdImage|null {
  if(typeof raw!=='string'||raw.length>4096)return null;
  try{
    const tuple:unknown=JSON.parse(raw);
    if(!Array.isArray(tuple)||tuple.length!==12)return null;
    const [v,installation,room,actor,visit,frame,bag,schema,natural,single,initialLots,crops]=tuple as unknown[];
    if(v!==tag||!privateCropKey(installation)||!privateCropKey(room)||!privateCropKey(actor)||
       visit!==2||!privateCropInt(frame)||!privateCropHash(bag)||!privateCropHash(schema)||
       typeof single!=='boolean'||typeof initialLots!=='boolean'||(initialLots&&!single)||
       !Array.isArray(crops)||crops.length!==8)return null;
    let origin:Natural|null=null;
    if(natural!==null){
      if(!Array.isArray(natural)||natural.length!==3||!privateCropKey(natural[0])||
         !privateCropHash(natural[1])||!privateCropHash(natural[2])||natural[1]===natural[2])return null;
      origin=Object.freeze([natural[0],natural[1],natural[2]] as const);
    }else if(single||initialLots)return null;
    const [cropSchema,journal,head,lots,pair,stock,j,rawCells]=crops as unknown[];
    if(!privateCropHash(cropSchema)||!privateCropHash(journal)||!privateCropInt(head)||
       typeof lots!=='boolean'||typeof pair!=='boolean'||typeof stock!=='boolean'||!privateCropHash(j)||
       ((pair||stock)&&(!lots||head<3))||(lots&&(!single||head<1))||(!origin&&head!==0)||
       !Array.isArray(rawCells)||rawCells.length>5)return null;
    const cells:OrchardCropColdCell[]=[];
    const plants=new Set<number>();
    let lastPlot=0;
    for(const rawCell of rawCells as unknown[]){
      if(!Array.isArray(rawCell)||rawCell.length!==3)return null;
      const [plot,plant,growth]=rawCell as unknown[];
      if(!privateCropInt(plot,1)||plot>5||plot<=lastPlot||!privateCropInt(plant,1)||plant>head||
         plants.has(plant))return null;
      if(growth===null)cells.push(Object.freeze([plot,plant,null] as const));
      else{
        if(!Array.isArray(growth)||growth.length!==2||!privateCropFraction(growth[0])||
           !privateCropFraction(growth[1]))return null;
        cells.push(Object.freeze([plot,plant,Object.freeze([growth[0],growth[1]] as const)] as const));
      }
      lastPlot=plot;
      plants.add(plant);
    }
    const out=Object.freeze({installation,room,actor,visit,frame,bag,schema,natural:origin,single,initialLots,
      crops:Object.freeze({schema:cropSchema,journal,head,lots,pair,stock,j,cells:Object.freeze(cells)})});
    return writePrivateOrchardCropImage(out)===raw?out:null;
  }catch{return null;}
}

export const projectOriginalOrchardColdCrops=Symbol('private confirmed Orchard crop world restore');
const preparedCropWorlds=new WeakMap<object,Readonly<{
  src:PrivateCropTerrain;root:object;frame:number;cells:readonly OrchardCropColdCell[];
}>>();
export function takeOriginalOrchardColdCropPlan(world:WorldSim,token:object):readonly OrchardCropColdCell[]|null {
  const pending=preparedCropWorlds.get(token);
  preparedCropWorlds.delete(token);
  return pending?.src.world===world&&pending.frame===world.frame&&
    ownsPrivateOrchardCropRoot(pending.src,pending.root,'resume')?pending.cells:null;
}

// Called by the already verified crop journal only; the WorldSim primitive
// receives an in-process single-use token, not a record from the wire.
export function restoreOriginalOrchardColdCropWorld(src:PrivateCropTerrain,root:object,cells:readonly OrchardCropColdCell[]){
  if(!ownsPrivateOrchardCropRoot(src,root,'resume'))return null;
  const token=Object.freeze({});
  preparedCropWorlds.set(token,Object.freeze({src,root,frame:src.world.frame,cells}));
  try{return src.world[projectOriginalOrchardColdCrops](token);}
  finally{preparedCropWorlds.delete(token);}
}
