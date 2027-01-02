import {createHash} from 'node:crypto';
import type {SqlConnection} from './driver.sqlite.ts';
import {readNineSupplyRoot,type NineSupplyRoot,type NineSupplyRootView}
  from './r2_nine_supply_view.ts';
import {type DcosBusinessImage}
  from './r2_nine_supply_business_journal.ts';
import {DCOS_DAWN_INCUMBENT_TABLE,DCOS_DAWN_INCUMBENT_DDL,DCOS_DAWN_NPC_DDL,
  bindDcosDawnIncumbent,inspectDcosDawnIncumbent} from '../npc/r2_nine_supply_dawn_incumbent.ts';
import {DCOS_ORIGIN_RESIDENTS_TABLE,DCOS_ORIGIN_RESIDENTS_DDL,bindDcosOriginResidents,
  captureDcosOriginResidents,inspectDcosOriginResidents,verifyDcosHistoricalOriginDuty} from '../npc/r2_nine_supply_origin_residents.ts';
import {initializeDawnCreekOrchardSugarBeaver,parseNineSupplyCreekAdultCut,readNineSupplyCreekAdultCut} from '../net/r2_nine_supply_creek_work.ts';
import {captureDcosOrchardMechanics,DCOS_ORCHARD_FRESH,dcosOrchardCut,dcosOrchardSaved,mountDcosOrchardMechanics}
  from '../sim/r2_nine_supply_orchard_mechanics.ts';
import {dcosBlankExposure,mountDcosExposure,parseDcosExposure,readDcosActualExposure} from '../sim/r2_nine_supply_exposure.ts';
import {ITEM_BY_ID} from '../../../shared/constants/items.ts';
import {unpackTile} from '../../../shared/types/tile.ts';
import {WorldSim} from '../sim/world_sim.ts';
import {ORCHARD_SITES} from '../world/chapters/orchard_valley_scene.ts';
import {originalOrchardPersonalFullLayout} from '../world/r2_orchard_personal_full_geometry.ts';
import {SUGAR_SITES,SUGAR_ROOF} from '../world/r2_sugar_own_local_layout.ts';
import {observeSugarOwnFoot} from '../world/r2_sugar_own_local_footing.ts';

const CROP='r2_nine_supply_orchard_crop_cut_v1', EXP='r2_nine_supply_sugar_exposure_v1',
  SLOTS='r2_nine_supply_sugar_slots_v1',OVEN='r2_nine_supply_sugar_oven_v1',K='r2_nine_supply_orchard_k_slot_v1',
  ADULT='r2_nine_supply_creek_adult_cut_v1';
const cropDDL='CREATE TABLE r2_nine_supply_orchard_crop_cut_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL) STRICT';
const exposureDDL='CREATE TABLE r2_nine_supply_sugar_exposure_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL) STRICT';
const slotsDDL='CREATE TABLE r2_nine_supply_sugar_slots_v1(slot INTEGER PRIMARY KEY,fixture_ref TEXT NOT NULL,revision INTEGER NOT NULL,lot TEXT) STRICT';
const ovenDDL='CREATE TABLE r2_nine_supply_sugar_oven_v1(slot INTEGER PRIMARY KEY,fixture_ref TEXT NOT NULL,state TEXT NOT NULL,lot TEXT) STRICT';
const kDDL='CREATE TABLE r2_nine_supply_orchard_k_slot_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),fixture_ref TEXT NOT NULL,state TEXT NOT NULL,lot TEXT) STRICT';
const adultDDL='CREATE TABLE r2_nine_supply_creek_adult_cut_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL) STRICT';
export const DCOS_BUSINESS_DECLARATIONS=Object.freeze([
  [DCOS_DAWN_INCUMBENT_TABLE,DCOS_DAWN_INCUMBENT_DDL],['npcs',DCOS_DAWN_NPC_DDL!],
  [DCOS_ORIGIN_RESIDENTS_TABLE,DCOS_ORIGIN_RESIDENTS_DDL],[CROP,cropDDL],[EXP,exposureDDL],[SLOTS,slotsDDL],[OVEN,ovenDDL],[K,kDDL],[ADULT,adultDDL],
].map(([name,sql])=>Object.freeze({name:name!,sql:sql!})));
type View=NineSupplyRootView;
type SugarState=DcosBusinessImage['sugar'];
const key='nine-supply-native-business-cut@1',json=(v:unknown)=>JSON.stringify(v);
const digest=(v:unknown)=>createHash('sha256').update(json(v)).digest('hex');
const bin=(n:number)=>n===1?SUGAR_SITES.shade:n===2?SUGAR_SITES.backup:SUGAR_SITES.receive;
const station=(s:DcosBusinessScope,n:number)=>digest(['dcos-original-sugar-custody@1',s.installation,s.sugarRoomId,n,
  n===0?SUGAR_SITES.oven:bin(n)]);
const freshExposure=json(dcosBlankExposure(0));
const rawOne=(raw:SqlConnection,t:string)=>{
  const arr=raw.all('SELECT slot,body FROM main.'+t+' LIMIT 2',[]),x=arr[0];
  return arr.length===1&&x?.slot===1&&typeof x.body==='string'?x.body:null;
};
const installOne=(raw:SqlConnection,t:string,value:string)=>{
  return raw.run('INSERT INTO main.'+t+' (slot,body) VALUES(1,?)',[value]).changes===1&&rawOne(raw,t)===value;
};
const reviseOne=(raw:SqlConnection,t:string,value:string)=>{
  const p=rawOne(raw,t);
  return p!==null&&(p===value||raw.run('UPDATE main.'+t+' SET body=? WHERE slot=1 AND body=?',[value,p]).changes===1)&&rawOne(raw,t)===value;
};
const shelfRows=(j:DcosBusinessImage)=>[1,2,3].map(n=>{
  const s=j.sugar,rev=j.body.supply.filter(a=>n===1?['place-north','take-north'].includes(a.command.op):
    n===2?['place-south','take-south'].includes(a.command.op):a.command.op==='receive').length;
  return {slot:n,fixture_ref:station(j.scope,n),revision:rev,
    lot:(n===1&&s.held==='north'||n===2&&s.held==='south'||n===3&&s.held==='receiving')?s.batch:null};
});
const ovenRow=(j:DcosBusinessImage)=>({slot:1,fixture_ref:station(j.scope,0),state:j.sugar.baked?'spent':'ready',lot:j.sugar.baked?j.sugar.batch:null});
function storage(raw:SqlConnection,j:DcosBusinessImage){
  const shelves=raw.all('SELECT slot,fixture_ref,revision,lot FROM main.'+SLOTS+' ORDER BY slot LIMIT 4',[]),
    oven=raw.all('SELECT slot,fixture_ref,state,lot FROM main.'+OVEN+' LIMIT 2',[]), rows=shelfRows(j),o=ovenRow(j);
  if(shelves.length!==3||oven.length!==1||!oven[0]||oven[0].slot!==1||oven[0].fixture_ref!==o.fixture_ref||oven[0].state!==o.state||oven[0].lot!==o.lot||
     rows.some((r,i)=>{const a=shelves[i];return !a||a.slot!==r.slot||a.fixture_ref!==r.fixture_ref||a.revision!==r.revision||a.lot!==r.lot;}))return null;
  const count=Number(j.sugar.held==='carrier')+rows.filter(q=>q.lot!==null).length;
  return count===Number(!!j.sugar.baked)?digest([rows,o]):null;
}
function anchored(w:WorldSim){
  if(Object.getPrototypeOf(w)!==WorldSim.prototype||w.grid.chunks.size!==36)return false;
  const def=ITEM_BY_ID.get(602),recipe=def?.recipe;
  if(!recipe||def.station!==508||Object.keys(recipe).length!==1||recipe[163]!==2)return false;
  const a=observeSugarOwnFoot(w,...SUGAR_SITES.oven.cell);
  if(!a||a.t.obj!==508||a.t.floor!==2||a.wet!==0)return false;
  let count=0;for(const c of w.grid.chunks.values())for(const p of c.cells)if(unpackTile(p).obj===508)count++;
  if(count!==1)return false;
  return [1,2,3].every(n=>{
    const p=observeSugarOwnFoot(w,...bin(n).cell);
    return p&&p.t.obj===513&&p.wet===0&&p.roof===(n===1?SUGAR_ROOF:0);
  });
}
type Kitchen=ReturnType<WorldSim['stationState']>;
const ready=(k:Kitchen)=>!k.fireOut&&k.fedTotal===0&&k.cooked===0&&k.lastItemId===0&&k.lastResult===null&&Object.keys(k.inputs).length===0;
type Hot=Readonly<{native:Kitchen;image:string}>;
const hot=new WeakMap<WorldSim,Hot>();
function liveSugar(v:View){
  const w=v.rooms.sugar.world,a=hot.get(w);
  return a&&anchored(w)&&a.native===WorldSim.prototype.stationState.call(w,508)&&ready(a.native)&&
    a.image===storage(v.raw,v.business)&&v.current()?a:null;
}
export function stageDcosSugarPhysical(v:View,j:DcosBusinessImage){
  const w=v.rooms.sugar.world,a=liveSugar(v),from=ovenRow(v.business),to=ovenRow(j),
    b=shelfRows(v.business),n=shelfRows(j);
  if(!a||v.phase!=='active'||v.operation!=='chapter'||v.region!=='sugar')return null;
  if(from.lot!==to.lot&&
     (from.lot!==null||to.lot===null||v.raw.run('UPDATE main.'+OVEN+' SET state=?,lot=? WHERE slot=1 AND fixture_ref=? AND state=? AND lot IS NULL',
      [to.state,to.lot,from.fixture_ref,from.state]).changes!==1))throw Error('Original #508 supply lot write unconfirmed');
  for(let i=0;i<n.length;i++){
    const a=b[i]!,c=n[i]!;
    if(a.lot===c.lot&&a.revision===c.revision)continue;
    if(a.revision+1!==c.revision||v.raw.run('UPDATE main.'+SLOTS+
      ' SET lot=?,revision=? WHERE slot=? AND fixture_ref=? AND revision=? AND lot IS ?',
       [c.lot,c.revision,c.slot,c.fixture_ref,a.revision,a.lot]).changes!==1)throw Error('Original #513 supply lot write unconfirmed');
  }
  const image=storage(v.raw,j);
  if(!image||!v.current())throw Error('Original physical custody read-back changed');
  return (after:View,commit:boolean)=>{
    if(after.rooms.sugar.world!==w||hot.get(w)!==a||!after.current()||!anchored(w)||!ready(a.native)||
       a.native!==WorldSim.prototype.stationState.call(w,508)||storage(v.raw,after.business)!==(commit?image:a.image))return false;
    if(commit)hot.set(w,Object.freeze({...a,image}));return true;
  };
}
type KRow=Readonly<{fixture_ref:string;state:'empty'|'handed'|'sealed'|'left-k';lot:string|null}>;
const kFixture=(j:DcosBusinessImage)=>digest(['dcos-original-orchard-k-slot@1',j.scope.installation,j.scope.orchardRoomId,ORCHARD_SITES.ferryLedger]);
function kImage(j:DcosBusinessImage):KRow{
  const local=j.body.supply.filter(x=>x.command.op==='load'||x.command.op==='cancel-load').at(-1);
  const k=j.orchard.k,sealed=j.orchard.seal,out=local?.command.op==='load';
  return Object.freeze({fixture_ref:kFixture(j),state:out?'left-k':sealed?'sealed':k?'handed':'empty',
    lot:out?null:sealed??k?.ref??null});
}
function readK(raw:SqlConnection,j:DcosBusinessImage){
  const a=raw.all('SELECT slot,fixture_ref,state,lot FROM main.'+K+' LIMIT 2',[]),r=a[0],s=kImage(j);
  return a.length===1&&r?.slot===1&&r.fixture_ref===s.fixture_ref&&r.state===s.state&&r.lot===s.lot?digest(s):null;
}
function physicalK(w:WorldSim){
  const [x,y]=ORCHARD_SITES.ferryLedger.at,t=originalOrchardPersonalFullLayout().at(x,y,false);
  return !!t&&w.grid.chunks.size===9&&w.biomeOfCell(x,y)==='VALLEY'&&w.grid.cellAt(x,y)===t.packed&&
    w.grid.objIdAt(x,y)===516&&w.fluid.amountAt(x,y)===0;
}
const hotK=new WeakMap<WorldSim,string>();
export function stageDcosOrchardK(v:View,j:DcosBusinessImage){
  const w=v.world,old=kImage(v.business),n=kImage(j),live=hotK.get(w);
  if(v.region!=='orchard'||v.operation!=='chapter'||v.phase!=='active'||!v.current()||!physicalK(w)||!live||
     readK(v.raw,v.business)!==live||old.fixture_ref!==n.fixture_ref||old.state===n.state)return null;
  if(v.raw.run('UPDATE main.'+K+' SET state=?,lot=? WHERE slot=1 AND fixture_ref=? AND state=? AND lot IS ?',
     [n.state,n.lot,old.fixture_ref,old.state,old.lot]).changes!==1)throw Error('Original K slot custody CAS failed');
  const next=readK(v.raw,j);
  if(!next||!v.current())throw Error('Original K custody readback changed');
  return (after:View,commit:boolean)=>{
    if(after.world!==w||!after.current()||hotK.get(w)!==live||!physicalK(w)||
       readK(v.raw,after.business)!==(commit?next:live))return false;
    if(commit)hotK.set(w,next);return true;
  };
}
type Frames=Readonly<Record<'dawn'|'creek'|'orchard'|'ferry'|'sugar',number>>;
export function inspectDcosBusinessNative(raw:SqlConnection,j:DcosBusinessImage,frames:Frames):string|null{
  try{
    for(const {name,sql} of DCOS_BUSINESS_DECLARATIONS){
      const a=raw.get('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name=?',[name]);
      if(!a||a.type!=='table'||a.name!==name||a.tbl_name!==name||a.sql!==sql)return null;
    }
    const scope=j.scope;
    if(!j)return null;
    const incumbent=inspectDcosDawnIncumbent(raw,scope,j),c=rawOne(raw,CROP),e=rawOne(raw,EXP),npcs=inspectDcosOriginResidents(raw,scope),
      fixtures=storage(raw,j),k=readK(raw,j),adult=rawOne(raw,ADULT);
    if(!incumbent||!c||!e||!npcs||!fixtures||!k||!adult||!parseNineSupplyCreekAdultCut(adult,j,frames.creek)||
       !verifyDcosHistoricalOriginDuty(raw,j)||!dcosOrchardSaved(c,j,frames.orchard)||!parseDcosExposure(e,j.sugar,frames.sugar))return null;
    return json([key,incumbent,c,e,npcs,fixtures,k,adult]);
  }catch{return null;}
}
export function extractDcosDawnIncumbentSeal(raw:unknown):string|null{
  try{
    const x:unknown=typeof raw==='string'&&raw.length<200000?JSON.parse(raw):null;
    return Array.isArray(x)&&x.length===8&&x[0]===key&&x.slice(1).every(v=>typeof v==='string'&&v.length>0)&&json(x)===raw?x[1]:null;
  }catch{return null;}
}
export function bindDcosBusinessNative(root:NineSupplyRoot,raw:SqlConnection,mode:'install'|'resume'){
  try{
    const v=readNineSupplyRoot(root,raw,'active');
    if(!v||v.operation!==mode||!v.current())return false;
    switch(v.region){
      case 'ferry':return true;
      case 'dawn':return bindDcosDawnIncumbent(root,raw,mode);
      case 'creek':{
        const saved=mode==='resume'?rawOne(raw,ADULT):undefined;
        if(mode==='resume'&&!saved||!initializeDawnCreekOrchardSugarBeaver(root,raw,mode,saved??undefined))return false;
        const actual=readNineSupplyCreekAdultCut(root,raw);
        return !!actual&&(mode==='install'?installOne(raw,ADULT,actual):saved===actual);
      }
      case 'orchard':{
        if(mode==='install'){
          const init=kImage(v.business);
          if(init.state!=='empty'||init.lot!==null||raw.run('INSERT INTO main.'+K+
             ' (slot,fixture_ref,state,lot) VALUES(1,?,?,NULL)',[init.fixture_ref,init.state]).changes!==1)return false;
          if(!installOne(raw,CROP,DCOS_ORCHARD_FRESH))return false;
        }
        const saved=dcosOrchardSaved(rawOne(raw,CROP),v.business,v.frame),custody=readK(raw,v.business);
        if(!saved||!custody||hotK.has(v.world)||!physicalK(v.world)||!mountDcosOrchardMechanics(root,raw,mode,saved)||
           !bindDcosOriginResidents(root,raw,'orchard',mode)||!v.current())return false;
        hotK.set(v.world,custody);return true;
      }
      case 'sugar':{
        const w=v.world;
        if(!anchored(w)||hot.has(w))return false;
        if(mode==='install'){
          if(!installOne(raw,EXP,freshExposure))return false;
          for(const q of shelfRows(v.business)){
            if(q.revision!==0||q.lot!==null||raw.run('INSERT INTO main.'+SLOTS+
               ' (slot,fixture_ref,revision,lot) VALUES(?,?,0,NULL)',[q.slot,q.fixture_ref]).changes!==1)return false;
          }
          const o=ovenRow(v.business);
          if(o.lot!==null||raw.run('INSERT INTO main.'+OVEN+' (slot,fixture_ref,state,lot) VALUES(1,?,?,NULL)',[o.fixture_ref,o.state]).changes!==1)return false;
        }
        const image=storage(raw,v.business),native=WorldSim.prototype.stationState.call(w,508),ex=rawOne(raw,EXP);
        if(!image||!ready(native)||!ex||!mountDcosExposure(w,v.frame,v.business.sugar,ex)||
           !bindDcosOriginResidents(root,raw,'sugar',mode)||!v.current())return false;
        hot.set(w,Object.freeze({native,image}));return true;
      }
    }
  }catch{return false;}
}
export function validDcosBusinessCut(v:View){
  try{
    const w=v.rooms.orchard.world,s=v.rooms.sugar.world;
    return v.current()&&!(v.journal.active.region!=='sugar'&&v.business.sugar.held==='carrier')&&physicalK(w)&&hotK.get(w)===readK(v.raw,v.business)&&dcosOrchardCut(w,v.business)&&!!liveSugar(v)&&
      !!readDcosActualExposure(s,v.business.sugar,s.frame)&&v.current();
  }catch{return false;}
}
export function captureDcosBusinessNative(root:NineSupplyRoot,raw:SqlConnection,dawnSeal:string){
  const v=readNineSupplyRoot(root,raw,'active');
  if(!v||v.operation!=='capture'||!dawnSeal||!validDcosBusinessCut(v))return null;
  const frames={dawn:v.rooms.dawn.world.frame,creek:v.rooms.creek.world.frame,orchard:v.rooms.orchard.world.frame,
    ferry:v.rooms.ferry.world.frame,sugar:v.rooms.sugar.world.frame};
  const c=captureDcosOrchardMechanics(root,v.rooms.orchard.world,v.business),
    e=readDcosActualExposure(v.rooms.sugar.world,v.business.sugar,frames.sugar),adult=readNineSupplyCreekAdultCut(root,raw);
  if(!c||!e||!adult||!captureDcosOriginResidents(v)||!reviseOne(raw,CROP,c)||!reviseOne(raw,EXP,e.raw)||
     !reviseOne(raw,ADULT,adult)||readNineSupplyCreekAdultCut(root,raw)!==adult||!v.current())return null;
  const n=inspectDcosBusinessNative(raw,v.business,frames);
  return n&&extractDcosDawnIncumbentSeal(n)===dawnSeal?n:null;
}
