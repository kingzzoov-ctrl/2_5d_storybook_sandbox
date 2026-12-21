/** D3's non-combat, physically moving adult and independently durable shore
 * work. Opening the hydraulic spillway is a separate public transaction. */
import {createHash} from 'node:crypto';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { openCreekWorkshopSupply } from '../db/r2_creek_workshop_supply.ts';
import type { CreekActionEvidence, CreekPublicCommission } from '../quests/r2_creek_bay_chapter.ts';
import { CREEK_PROTECTED_ADULT } from '../mobs/host.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP,readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { FluidKind } from '../world/fluid.ts';
import type { WorldSim } from './world_sim.ts';

const H=[65,51] as const, HOME=[65,52] as const, TURN=[65,53] as const;
const TAKE=[67,53] as const, RACK=[67,55] as const, VALVE=[71,56] as const, OPERATE=[73,29] as const;
export const D3_BEAVER_SHORE=Object.freeze({rack:RACK,view:H,adultHome:HOME,adultPickup:TAKE,adultDeposits:TURN,control:OPERATE});
type Cell=readonly[number,number];
type Save={worldNamespace:'storybook-r2';contentRevision:'r2-region-content-set@1';worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP};
type Body=Readonly<{x:number;y:number;z:number}>;
type World=Pick<WorldSim,'grid'|'fluid'|'mobHost'|'physics'|'frame'|'playerPosition'|'vitalsOf'|'addMob'>;
type Scene={scope:Save;world:World;publicRevision:number;terrainRevision:number;minimumSupply:boolean};
export interface CreekEcologyWindow {
  readonly scope:{worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP};
  readonly actorId:string;readonly eventId:string;readonly kind:'adult-relocated-shore-branch';
  readonly waterRevision:number;readonly terrainRevision:number;readonly adultId:typeof CREEK_PROTECTED_ADULT;
  readonly pickFrame:number;readonly doneFrame:number;readonly nestLevels:readonly number[];
}
export interface CreekBeaverShoreHost<S>{
  openedSave():{scope:Save;connection:SqlConnection}|null;
  room():Scene|null; // stable live object, not a new or copied snapshot
  seatOf(session:S):{actorId:string;scope:Save;region:'creek-bay'}|null;
  ownEcologyAccepted(actorId:string):boolean;
  /** A same-token C1 preparation check, never a hydraulic authorization. */
  ownsActiveCarry?(actorId:string,insideTransaction:boolean,expectedToken:string):boolean;
  mayOperatePublicWater(actorId:string):boolean;
  /** Already committed public result, from this room's one water authority. */
  latestMinimumCommission?():CreekPublicCommission|null;
}
type Job={actor:string;token:string;stage:'surveyed'|'offered'|'carrying'|'relocated'|'withdrawn';
  boardEvent:string|null;terrainRevision:number;waterRevision:number;surveyFrame:number;pickFrame:number|null;
  levels:readonly number[];doneFrame:number|null;
  parked?:true;maintenanceAgainst?:string|null;maintenanceSigned?:true;};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(v);
const deny=(reason:string)=>({status:'denied' as const,reason});
const center=([x,y]:Cell)=>({x:x+.5,y:y+.5});
const near=(p:{x:number;y:number},[x,y]:Cell,reach:number)=>Math.hypot(p.x-x-.5,p.y-y-.5)<=reach;
export function bindCreekBeaverShore<S>(db:SqlConnection,input:Save,host:CreekBeaverShoreHost<S>){
  const realm=Object.freeze({...input}), scope={worldSaveId:realm.worldSaveId,saveEpoch:realm.saveEpoch,mapVersion:realm.mapVersion};
  if(realm.worldNamespace!=='storybook-r2'||realm.contentRevision!=='r2-region-content-set@1'||realm.mapVersion!==MAP||
    !id(realm.worldSaveId)||!id(realm.saveEpoch)||db.isTransactionActive?.()!==false)throw Error('Missing exact formal D3 save');
  const base=host.room(),key=[realm.worldSaveId,realm.saveEpoch];
  const same=(s:Save)=>s.worldNamespace===realm.worldNamespace&&s.contentRevision===realm.contentRevision&&s.mapVersion===realm.mapVersion&&
    s.worldSaveId===realm.worldSaveId&&s.saveEpoch===realm.saveEpoch;
  const room=()=>{const r=host.room(),s=host.openedSave();return r&&r===base&&same(r.scope)&&s?.connection===db&&same(s.scope)?r:null;};
  const start=room();
  if(!start)throw Error('D3 room and save must be joined by the normal host');
  const world=start.world,supply=openCreekWorkshopSupply(db,scope);
  db.exec(`CREATE TABLE IF NOT EXISTS r2_creek_d3_shore_v1(
    save TEXT NOT NULL,epoch TEXT NOT NULL,actor TEXT NOT NULL,token TEXT NOT NULL,
    stage TEXT NOT NULL CHECK(stage IN ('surveyed','offered','carrying','relocated','withdrawn')),
    detail TEXT NOT NULL, PRIMARY KEY(save,epoch,actor), UNIQUE(save,epoch,token)) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_creek_d3_one_active ON r2_creek_d3_shore_v1(save,epoch)
      WHERE stage IN ('offered','carrying');
    CREATE INDEX IF NOT EXISTS r2_creek_d3_history ON r2_creek_d3_shore_v1(save,epoch,actor)
      WHERE stage='relocated';`);
  const stmt=' FROM r2_creek_d3_shore_v1 WHERE save=? AND epoch=?';
  function read(row:Record<string,unknown>|undefined):Job|null{
    if(!row)return null;
    const d=JSON.parse(String(row.detail)) as Job;
    if((d.parked!==undefined&&(d.parked!==true||d.stage!=='surveyed'||!id(d.boardEvent)||
          d.pickFrame!==null||d.doneFrame!==null))||
      (d.stage==='surveyed'&&!d.parked&&d.boardEvent!==null)||
      (d.maintenanceAgainst!=null&&!id(d.maintenanceAgainst))||
      (d.maintenanceSigned!==undefined&&(d.maintenanceSigned!==true||!d.maintenanceAgainst||d.stage!=='relocated'))||
      row.actor!==d.actor||row.token!==d.token||row.stage!==d.stage||!id(d.actor)||!id(d.token)||
      !Array.isArray(d.levels)||d.levels.length!==9||!d.levels.every(n=>Number.isSafeInteger(n)&&n>=280&&n<=650))
      throw Error('Bad durable D3 ecological record');
    return d;
  }
  const own=(a:string)=>read(db.get('SELECT *'+stmt+' AND actor=?',[...key,a]));
  const active=()=>read(db.get('SELECT *'+stmt+" AND stage IN ('offered','carrying')",key));
  const surveyHistory='r2_creek_d3_survey_supersession_v1';
  const surveyHandoff=(a:string,token:string)=>db.get(
    'SELECT purpose,state FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=?',
    [...key,a,token]);
  const revision=(v:number)=>Number.isSafeInteger(v)&&v>=0;
  const bareSurvey=(j:Job)=>j.stage==='surveyed'&&j.parked===undefined&&j.boardEvent===null&&
    j.pickFrame===null&&j.doneFrame===null&&j.maintenanceSigned===undefined&&/^d3:[a-f0-9]{64}$/.test(j.token)&&
    revision(j.waterRevision)&&revision(j.terrainRevision)&&revision(j.surveyFrame);
  function wasSuperseded(a:string,token:string){
    const schema=db.get('SELECT type FROM sqlite_schema WHERE name=?',[surveyHistory]);
    if(schema===undefined)return false;
    if(schema.type!=='table')throw Error('Unconfirmed D3 survey supersession table');
    return db.get('SELECT old_token FROM '+surveyHistory+' WHERE save=? AND epoch=? AND actor=? AND old_token=?',
      [...key,a,token])!==undefined;
  }
  function committedSurveyRevision(a:Job,b:Job,p:CreekPublicCommission){
    if(!id(p.actorId)||!id(p.eventId)||a.maintenanceAgainst!==null||b.maintenanceAgainst!==p.eventId||
       p.priorRevision!==a.waterRevision||p.revision!==b.waterRevision||
       b.waterRevision!==a.waterRevision+1||b.terrainRevision!==a.terrainRevision+1)return false;
    const table=p.route==='repair'?'r2_creek_d1_minimum_v1':p.route==='courier'?'r2_creek_d2_minimum_v1':
      p.route==='ecology'?'r2_creek_d3_minimum_v1':null;
    if(!table)return false;
    const row=db.get('SELECT actor,token,content,map,priorPublic,nextPublic,priorTerrain,nextTerrain FROM '+table+
      ' WHERE save=? AND epoch=?',key);
    return !!row&&row.actor===p.actorId&&row.token===p.eventId&&row.content===realm.contentRevision&&row.map===MAP&&
      row.priorPublic===a.waterRevision&&row.nextPublic===b.waterRevision&&
      row.priorTerrain===a.terrainRevision&&row.nextTerrain===b.terrainRevision;
  }
  function replaceBareSurvey(a:Job,oldDetail:string,b:Job,p:CreekPublicCommission){
    if(db.isTransactionActive?.()!==true||a.actor!==b.actor||a.token===b.token)throw Error('No own survey replacement transaction');
    db.exec('CREATE TABLE IF NOT EXISTS '+surveyHistory+' ('+
      'save TEXT NOT NULL,epoch TEXT NOT NULL,actor TEXT NOT NULL,old_token TEXT NOT NULL,new_token TEXT NOT NULL,'+
      'content TEXT NOT NULL,map TEXT NOT NULL,old_detail TEXT NOT NULL,new_detail TEXT NOT NULL,'+
      'commission_route TEXT NOT NULL,commission_actor TEXT NOT NULL,commission_token TEXT NOT NULL,'+
      'PRIMARY KEY(save,epoch,actor,old_token),UNIQUE(save,epoch,actor,new_token),CHECK(old_token<>new_token)) STRICT;');
    const detail=JSON.stringify(b);
    const changed=db.run("UPDATE r2_creek_d3_shore_v1 SET token=?,detail=? WHERE save=? AND epoch=? AND actor=? AND token=? AND stage='surveyed' AND detail=?",
      [b.token,detail,...key,a.actor,a.token,oldDetail]);
    if(changed.changes!==1||db.get("SELECT detail"+stmt+" AND actor=? AND token=? AND stage='surveyed'",
      [...key,b.actor,b.token])?.detail!==detail)throw Error('Unconfirmed D3 survey replacement');
    const proof=[...key,a.actor,a.token,b.token,realm.contentRevision,MAP,oldDetail,detail,p.route,p.actorId,p.eventId];
    const receipt=db.run('INSERT INTO '+surveyHistory+'(save,epoch,actor,old_token,new_token,content,map,old_detail,new_detail,'+
      'commission_route,commission_actor,commission_token) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',proof);
    if(receipt.changes!==1||db.get('SELECT 1 AS exact FROM '+surveyHistory+
      ' WHERE save=? AND epoch=? AND actor=? AND old_token=? AND new_token=? AND content=? AND map=? AND old_detail=? AND new_detail=?'+
      ' AND commission_route=? AND commission_actor=? AND commission_token=?',proof)?.exact!==1)
      throw Error('Unconfirmed D3 survey supersession evidence');
  }
  // Only cache the absence of work in this single-owner installation.
  // Set dirty BEFORE any write, including a savepoint which may roll back.
  // A positive hint never grants permission, and only a committed read can clear it.
  let mayHaveWork=true,needsRecovery=true;
  function moving(){
    if(!mayHaveWork||needsRecovery||db.isTransactionActive?.()!==false)return null;
    const j=active();
    if(!j&&db.isTransactionActive?.()===false)mayHaveWork=false;
    return j;
  }
  function update(j:Job){
    if(db.isTransactionActive?.()!==true)throw Error('No D3 transaction');
    if(j.stage==='offered'||j.stage==='carrying'||j.stage==='relocated'||j.stage==='withdrawn')mayHaveWork=true;
    const detail=JSON.stringify(j);
    const result=db.run(`INSERT INTO r2_creek_d3_shore_v1 VALUES(?,?,?,?,?,?) ON CONFLICT(save,epoch,actor)
      DO UPDATE SET token=excluded.token,stage=excluded.stage,detail=excluded.detail`,
      [...key,j.actor,j.token,j.stage,detail]);
    if(result.changes!==1||db.get('SELECT detail'+stmt+' AND actor=? AND token=? AND stage=?',
        [...key,j.actor,j.token,j.stage])?.detail!==detail)throw Error('Unconfirmed D3 work');
  }
  const actor=(s:S)=>{const v=host.seatOf(s);return room()&&v?.region==='creek-bay'&&same(v.scope)&&id(v.actorId)?v.actorId:null;};
  function pool():number[]|null {
    const f=world.fluid, levels:number[]=[];
    for(let y=55;y<=57;y++)for(let x=68;x<=70;x++){
      const n=f.amountAt(x,y);
      if(f.kindAt(x,y)!==FluidKind.WATER||n<280||n>650||world.grid.isSolidAt(x,y))return null;
      levels.push(n);
    }
    return world.grid.objIdAt(...VALVE)===351&&f.amountAt(...VALVE)===0?levels:null;
  }
  function dry([x,y]:Cell) {
    const tile=world.grid.fieldsAt(x,y);
    return tile.elev===Elevation.GROUND&&tile.floor===2&&tile.obj===0&&world.fluid.amountAt(x,y)===0;
  }
  function ready(levels=pool()) {
    const rock=world.grid.fieldsAt(...RACK);
    return !!room()&&rock.obj===351&&rock.base===BaseFluid.ROCK&&rock.elev===Elevation.GROUND&&world.fluid.amountAt(...RACK)===0&&
      ([H,HOME,TURN,[66,53] as const,TAKE] as const).every(dry)&&levels!==null;
  }
  function verifiedPublic(r:Scene) {
    const e=r.minimumSupply?host.latestMinimumCommission?.():null;
    if(!e||!e.applied||e.action!=='minimum-supply-applied'||!id(e.eventId)||e.revision!==r.publicRevision||
        e.revision!==e.priorRevision+1||e.scope.worldSaveId!==realm.worldSaveId||e.scope.saveEpoch!==realm.saveEpoch||
        e.scope.mapVersion!==MAP||e.homesSupplied!==true||e.nurserySupplied!==true||e.nestProtected!==true)return null;
    const f=r.world.fluid,g=readCreekBayHydraulicGauges(f);
    return g.homes>0&&g.nursery>0&&g.split>0&&
      f.kindAt(48,43)===FluidKind.WATER&&f.kindAt(61,48)===FluidKind.WATER&&
      f.kindAt(57,40)===FluidKind.WATER?e:null;
  }
  const ownStand=(a:string,where:Cell)=>{
    const p=world.playerPosition(a);
    return !!p&&p.z===0&&near(p,where,1.2)&&dry([Math.floor(p.x),Math.floor(p.y)]);
  };
  function physicalAdult():Body|null{
    const r=world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT), p=world.physics.bodies.get(CREEK_PROTECTED_ADULT);
    return r&&r===adultRuntime&&r.alive&&r.def.id==='mob_beaver'&&p&&p===adultBody&&p.z===0&&Math.hypot(r.x-p.x,r.y-p.y)<.01?p:null;
  }
  if(!ready())throw Error('D3 approved bank and protected 9-cell pool required');
  if(!world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT)){
    if(world.physics.bodies.has(CREEK_PROTECTED_ADULT))throw Error('Conflicting animal body');
    const p=center(HOME);world.addMob(CREEK_PROTECTED_ADULT,'VALLEY',p.x,p.y,{...p,leash:4});
  }
  const adultRuntime=world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT);
  const adultBody=world.physics.bodies.get(CREEK_PROTECTED_ADULT);
  if(!adultRuntime||!adultBody)throw Error('Missing real adult Creek beaver');
  function currentPreparation(j:Job,inside:boolean){
    try {
      return db.isTransactionActive?.()===inside&&host.ownsActiveCarry?.(j.actor,inside,j.token)===true&&
        db.isTransactionActive?.()===inside;
    } catch {return false;}
  }
  function currentFoot(session:S,a:string,r:Scene,body:Body|undefined,where:Cell,inside:boolean){
    try {
      return body!==undefined&&r.world===world&&room()===r&&actor(session)===a&&
        world.physics.bodies.get(a)===body&&ownStand(a,where)&&db.isTransactionActive?.()===inside;
    } catch {return false;}
  }
  function permitted(j:Job,r:Scene,inside:boolean){
    const v=world.vitalsOf(j.actor);
    return !!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&
      db.isTransactionActive?.()===inside&&r.terrainRevision===j.terrainRevision&&r.publicRevision===j.waterRevision&&
      (host.ownsActiveCarry?currentPreparation(j,inside):host.ownEcologyAccepted(j.actor))===true&&
      (!r.minimumSupply||!!j.maintenanceAgainst&&verifiedPublic(r)?.eventId===j.maintenanceAgainst);
  }
  // This is called only by the ordinary authority's mob update. It has no
  // recipe/write authority and returns a nearby waypoint, never a teleport.
  if(!world.mobHost.installCreekAdult(p=>{
    try {
      if(!mayHaveWork&&near(p,HOME,.01))return null;
      const j=moving(),current=room();
      if(!current||!ready()||!physicalAdult())return null;
      if(j&&permitted(j,current,false)){
        if(j.stage==='offered'){
          if(p.y<53.49)return {x:65.5,y:53.5};
          return center(TAKE);
        }
        if(j.stage==='carrying')return center(TURN);
      }
      if(p.x>65.51)return center(TURN);
      return center(HOME);
    } catch {return null;}
  }))throw Error('Cannot install adult Creek actor policy');
  // A half-finished transfer is not a completed independent event. On a
  // reopened room replay the dry approach with the same held lot and token;
  // stored completed work is never moved backwards or charged a second time.
  function reconcile(){
    try {
      if(db.isTransactionActive?.()!==false||!room())return false;
      if(needsRecovery){
        db.transaction(()=>{
          const j=active();
          if(j)update({...j,stage:'offered',surveyFrame:world.frame,pickFrame:null,doneFrame:null});
        });
      }
      if(db.isTransactionActive?.()!==false)return false;
      const j=active();
      if(db.isTransactionActive?.()!==false)return false;
      mayHaveWork=!!j;
      needsRecovery=false;
      return true;
    } catch {return false;}
  }
  reconcile();
  // A temporarily unavailable worker cannot monopolize the animal. Only
  // after the real adult returns home may we park the job. The original
  // custody remains held. Never consume, refund or select another lot here.
  function holdsOriginal(j:Job){
    if(!id(j.boardEvent))return false;
    const h=db.get(`SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=?
      AND id=? AND purpose='d3-branch-rack' AND state='held'`,[...key,j.actor,j.token]);
    if(typeof h?.parts!=='string')return false;
    const parts:unknown=JSON.parse(h.parts);
    return Array.isArray(parts)&&parts.length===2&&
      parts.some(p=>p?.item===151&&p.count===2&&p.event===j.boardEvent)&&
      parts.some(p=>p?.item===160&&p.count===1&&id(p.event)&&p.event!==j.boardEvent);
  }
  function withdrawalParts(a:string,token:string){
    return db.get("SELECT d.returned_parts FROM r2_creek_d3_shore_withdraw_v1 d JOIN r2_creek_supply_handoff h ON h.save=d.save AND h.epoch=d.epoch AND h.actor=d.actor AND h.id=d.token WHERE d.save=? AND d.epoch=? AND d.actor=? AND d.token=? AND d.map_version=? AND h.purpose='d3-branch-rack' AND h.state='released' AND h.parts=d.returned_parts",[...key,a,token,MAP])?.returned_parts;
  }
  function returnedHome(j:Job,inside:boolean){
    const adult=physicalAdult(),r=room();
    return !!adult&&!!r&&near(adult,HOME,.07)&&dry(HOME)&&db.isTransactionActive?.()===inside&&
      !permitted(j,r,inside);
  }
  function station(j:Job,where:Cell,inside:boolean){
    const p=physicalAdult(),r=room();
    if(!p||!r||!near(p,where,.07)||!permitted(j,r,inside))return null;
    const levels=pool();
    return levels&&ready(levels)?levels:null;
  }
  function verifyStation(j:Job,where:Cell,frame:number){
    const saved=own(j.actor);
    return saved&&JSON.stringify(saved)===JSON.stringify(j)&&world.frame===frame
      ?station(saved,where,true):null;
  }
  return Object.freeze({
    reconcile,
    observe(session:S,request:string){
      const a=actor(session),r=room(),adult=physicalAdult(),levels=pool();
      if(!a||!r||!id(request)||!host.ownEcologyAccepted(a)||!ready(levels)||!adult||!near(adult,HOME,.25)||!levels||
        !ownStand(a,H))return deny('observe-living-adult-from-own-safe-bank');
      try{
        const root=db.isTransactionActive?.()===false,body=world.physics.bodies.get(a);
        let replaced=false;
        const result=db.transaction(()=>{
          if(db.isTransactionActive?.()!==true)return deny('shore-work-unconfirmed');
          const raw=db.get('SELECT *'+stmt+' AND actor=?',[...key,a]),j=read(raw),existing=verifiedPublic(r);
          if(r.minimumSupply&&!existing)return deny('need-real-existing-public-flow');
          let stale:Job|null=null;
          if(j&&j.stage!=='withdrawn'){
            if(j.parked||j.stage!=='surveyed')return deny('already-assigned-shore-work');
            const old=surveyHandoff(a,j.token);
            if(old){
              // A released key can be corrected, but does not prove an unheld survey revision.
              if(old.purpose!=='d3-branch-rack'||old.state!=='released'||
                j.boardEvent!==null||j.pickFrame!==null||j.doneFrame!==null||supply.hasHeldHandoff(a))
                return deny('already-assigned-shore-work');
            }else{
              if(wasSuperseded(a,j.token))return deny('shore-work-unconfirmed');
              if(j.terrainRevision===r.terrainRevision&&j.waterRevision===r.publicRevision)
                return {status:'own-bank-survey' as const};
              stale=j;
            }
          }
          const token='d3:'+createHash('sha256').update(JSON.stringify([...key,a,request,r.publicRevision,r.terrainRevision])).digest('hex');
          if((j?.stage==='withdrawn'&&j.token===token)||surveyHandoff(a,token)||wasSuperseded(a,token))
            return deny('survey-needs-new-request');
          const next:Job={actor:a,token,stage:'surveyed',boardEvent:null,terrainRevision:r.terrainRevision,waterRevision:r.publicRevision,
            surveyFrame:world.frame,pickFrame:null,doneFrame:null,levels,maintenanceAgainst:existing?.eventId??null};
          if(!stale){
            update(next);
            return {status:'own-bank-survey' as const};
          }
          const prior=stale,oldDetail=raw?.detail,p=existing,measured=pool(),grid=world.grid,fluid=world.fluid;
          if(!root||typeof oldDetail!=='string'||!p||!measured||prior.token===token||!bareSurvey(prior))
            return deny('recheck-own-ecology-survey-revision');
          const b:Job={...next,levels:measured};
          if(!bareSurvey(b))return deny('recheck-own-ecology-survey-revision');
          const ownsActualChange=()=>{
            if(!currentFoot(session,a,r,body,H,true)||!host.ownEcologyAccepted(a)||
               r.publicRevision!==b.waterRevision||r.terrainRevision!==b.terrainRevision||world.frame!==b.surveyFrame||
               world.grid!==grid||world.fluid!==fluid)return false;
            const actual=pool(),beaver=physicalAdult(),water=verifiedPublic(r);
            return !!actual&&ready(actual)&&actual.every((n,i)=>n===b.levels[i])&&!!beaver&&near(beaver,HOME,.25)&&
              !!water&&water.eventId===p.eventId&&water.actorId===p.actorId&&water.route===p.route&&
              committedSurveyRevision(prior,b,water)&&!surveyHandoff(a,prior.token)&&!surveyHandoff(a,b.token)&&
              !supply.hasHeldHandoff(a)&&currentFoot(session,a,r,body,H,true);
          };
          if(!ownsActualChange())return deny('recheck-own-ecology-survey-revision');
          replaceBareSurvey(prior,oldDetail,b,p);
          if(!ownsActualChange())throw Error('Lost own D3 survey replacement proof');
          replaced=true;
          return {status:'own-bank-survey' as const};
        });
        return replaced&&!currentFoot(session,a,r,body,H,false)?deny('shore-work-unconfirmed'):result;
      }catch{return deny('shore-work-unconfirmed');}
    },
    offerRack(session:S){
      if(needsRecovery&&!reconcile())return deny('shore-work-unconfirmed');
      const a=actor(session),r=room();
      if(!a||!r||!host.ownEcologyAccepted(a)||!ready()||!ownStand(a,H)||!physicalAdult())
        return deny('return-to-safe-nest-lookout');
      const checkPreparation=host.ownsActiveCarry!==undefined,body=world.physics.bodies.get(a);
      let expectedToken:string|null=null;
      if(checkPreparation){
        try{
          if(db.isTransactionActive?.()!==false)return deny('recheck-current-route');
          const ownJob=own(a);
          if(!ownJob||!currentPreparation(ownJob,false)||!currentFoot(session,a,r,body,H,false))
            return deny('return-to-safe-nest-lookout');
          expectedToken=ownJob.token;
        }catch{return deny('recheck-current-route');}
      }
      return db.transaction(()=>{
        const j=own(a);
        if(!j||j.stage!=='surveyed'||active()||r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision)
          return deny('no-current-observation-or-bank-in-use');
        if(r.minimumSupply&&(!j.maintenanceAgainst||verifiedPublic(r)?.eventId!==j.maintenanceAgainst))
          return deny('need-real-existing-public-flow');
        if(checkPreparation&&(j.token!==expectedToken||!currentPreparation(j,true)||
          !currentFoot(session,a,r,body,H,true)))return deny('recheck-current-route');
        if(j.parked){
          const adult=physicalAdult();
          if(!adult||!near(adult,HOME,.07)||!holdsOriginal(j)||!permitted(j,r,true)||actor(session)!==a||
             !ownStand(a,H))return deny('recheck-original-rack');
          const resumed={...j};
          delete resumed.parked;
          update({...resumed,stage:'offered',surveyFrame:world.frame});
          return {status:'rack-at-rock-with-held-materials' as const};
        }
        const sources=supply.sources(a);
        if(!sources)return deny('no-current-observation-or-bank-in-use');
        const held=supply.reserve(a,'d3-branch-rack',j.token,sources.stockRevision,sources.boards.eventId);
        if(held.status!=='held')return deny(held.reason);
        update({...j,stage:'offered',boardEvent:sources.boards.eventId});return {status:'rack-at-rock-with-held-materials' as const};
      });
    },
    readParked(session:S){
      try {
        if(db.isTransactionActive?.()!==false)return null;
        const a=actor(session),j=a?own(a):null;
        if(!a||!j?.parked||!holdsOriginal(j)||actor(session)!==a||db.isTransactionActive?.()!==false)return null;
        return Object.freeze({status:'own-parked-rack' as const,request:j.token,boards:2,rope:1});
      } catch {return null;}
    },
    releaseUnused(session:S){
      try {
        const a=actor(session);
        if(!a||!ownStand(a,H))return deny('return-to-own-bank');
        // The supply release nests on this connection. Only this outer commit
        // makes both the original handoff and the original shore row final.
        if(db.isTransactionActive?.()!==false)return deny('shore-return-unconfirmed');
        const result=db.transaction(()=>{
          if(db.isTransactionActive?.()!==true)throw Error('No shore return transaction');
          const row=db.get('SELECT *'+stmt+' AND actor=?',[...key,a]);
          const j=read(row),r=room(),adult=physicalAdult();
          if(!j||!r||typeof row?.detail!=='string')return deny('rack-not-unused');
          const staleCarry=j.stage==='carrying'&&adult&&near(adult,HOME,.25)&&
            (j.waterRevision!==r.publicRevision||j.terrainRevision!==r.terrainRevision);
          if(j.stage!=='offered'&&!j.parked&&!staleCarry)return deny('rack-not-unused');

          const partsAt=(state:'held'|'released')=>db.get(
            "SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state=?",
            [...key,a,j.token,state])?.parts;
          const held=partsAt('held');
          if(typeof held!=='string'||!id(j.boardEvent))return deny('no-returnable-own-material');
          const parts:unknown=JSON.parse(held);
          if(!Array.isArray(parts)||parts.length!==2)return deny('no-returnable-own-material');
          const board=parts.find(p=>p?.item===151),rope=parts.find(p=>p?.item===160);
          if(board?.count!==2||board.event!==j.boardEvent||rope?.count!==1||!id(rope.event)||rope.event===board.event)
            return deny('no-returnable-own-material');
          const remaining=(event:string,item:number,kind:string)=>db.get(
            'SELECT remaining FROM r2_creek_supply_lot WHERE save=? AND epoch=? AND actor=? AND event=? AND item=? AND kind=?',
            [...key,a,event,item,kind])?.remaining;
          // Both original craft lots were reserved in full (two boards, one rope).
          if(remaining(board.event,151,'craft-two-boards')!==0||remaining(rope.event,160,'craft-rope')!==0)
            return deny('no-returnable-own-material');

          const out=supply.release(a,j.token);
          if(out.status!=='released')return deny(out.reason);
          const detail=JSON.stringify({...j,parked:undefined,stage:'withdrawn'});
          const changed=db.run("UPDATE r2_creek_d3_shore_v1 SET stage='withdrawn',detail=? WHERE save=? AND epoch=? AND actor=? AND token=? AND stage=? AND detail=?",
            [detail,...key,a,j.token,j.stage,row.detail]);
          if(changed.changes!==1||db.get("SELECT detail"+stmt+" AND actor=? AND token=? AND stage='withdrawn'",
              [...key,a,j.token])?.detail!==detail||partsAt('released')!==held||
              remaining(board.event,151,'craft-two-boards')!==2||remaining(rope.event,160,'craft-rope')!==1||
              room()!==r||actor(session)!==a||!ownStand(a,H)||db.isTransactionActive?.()!==true)
            throw Error('Unconfirmed original shore return');
          db.exec(`CREATE TABLE IF NOT EXISTS r2_creek_d3_shore_withdraw_v1(
            save TEXT NOT NULL, epoch TEXT NOT NULL, actor TEXT NOT NULL, token TEXT NOT NULL,
            map_version TEXT NOT NULL, returned_parts TEXT NOT NULL,
            PRIMARY KEY(save,epoch,actor,token)) STRICT;`);
          const receipt=db.run('INSERT INTO r2_creek_d3_shore_withdraw_v1(save,epoch,actor,token,map_version,returned_parts) VALUES(?,?,?,?,?,?)',
            [...key,a,j.token,MAP,held]);
          if(receipt.changes!==1||withdrawalParts(a,j.token)!==held||db.isTransactionActive?.()!==true)
            throw Error('Unconfirmed original D3 shore withdrawal receipt');
          return {status:'rack-withdrawn-materials-returned' as const};
        });
        return db.isTransactionActive?.()===false?result:deny('shore-return-unconfirmed');
      } catch {
        // A rollback or an unknown outer result is not a return receipt.
        return deny('shore-return-unconfirmed');
      }
    },
    // Call after ordinary WorldSim updates AOI + physical position. No seat,
    // target coordinates, synthetic event, or client time enters this function.
    afterMobTick(){
      if(!mayHaveWork)return;
      if(needsRecovery){reconcile();return;}
      try {
        const j=moving(),frame=world.frame;
        if(!j)return;
        if(returnedHome(j,false)){
          db.transaction(()=>{
            const saved=active();
            if(!saved||JSON.stringify(saved)!==JSON.stringify(j)||world.frame!==frame||
               !holdsOriginal(saved)||!returnedHome(saved,true))return;
            update({...saved,stage:'surveyed',parked:true,pickFrame:null,doneFrame:null});
          });
          return;
        }
        if(j.stage==='offered'&&frame>j.surveyFrame&&station(j,TAKE,false)){
          db.transaction(()=>{
            const levels=verifyStation(j,TAKE,frame);
            if(!levels)throw Error('Changed Creek pickup');
            update({...j,stage:'carrying',pickFrame:frame,levels});
          });
          return;
        }
        if(j.stage!=='carrying'||j.pickFrame===null||frame<=j.pickFrame||!station(j,TURN,false))return;
        // Independent durable ecology fact: the same adult crossed two real dry
        // stations on different authority ticks. Never consumes a D1 hold.
        return supply.consumeForWork(j.actor,j.token,'d3-branch-rack',h=>{
          const levels=verifyStation(j,TURN,frame);
          if(!levels||!h.parts.some(x=>x.item===151&&x.count===2&&x.event===j.boardEvent)||
            h.parts.filter(x=>x.item===160).reduce((sum,x)=>sum+x.count,0)!==1)return false;
          update({...j,stage:'relocated',levels,doneFrame:frame});
          return true;
        });
      } catch {
        // A failed D3 journal or stock read cannot abort the whole room tick.
        // Keep the hint dirty. Re-read the single durable job on the next step.
        mayHaveWork=true;
        return deny('shore-work-unconfirmed');
      }
    },
    installedBranchFrame(){
      const hasFrame=moving()??read(db.get('SELECT *'+stmt+" AND stage='relocated' ORDER BY actor LIMIT 1",key));
      return room()&&hasFrame?{kind:'shore-branch-rack' as const,at:RACK,scope}:null;
    },
    // Presentation only: same logical branch transitions from rack to the
    // living adult's physical body to the dry stash. It is never loot.
    branchBody(){
      if(!room())return null;
      const j=moving();
      if(j?.stage==='offered')return {phase:'on-frame' as const,at:center(RACK)};
      if(j?.stage==='carrying'){
        const p=physicalAdult();return p?{phase:'with-adult' as const,at:{x:p.x,y:p.y}}:null;
      }
      const done=read(db.get('SELECT *'+stmt+" AND stage='relocated' ORDER BY actor LIMIT 1",key));
      return done?{phase:'stashed-on-dry-bank' as const,at:center(TURN)}:null;
    },
    ownPreparation(actorId:string):(CreekActionEvidence & {
      readonly freshEcologySurvey?:Readonly<{waterRevision:number;terrainRevision:number}>;
    })|null {
      const r=room(),j=r?own(actorId):null;
      if(!r||!j||j.stage==='withdrawn')return null;
      const fact:CreekActionEvidence={scope,actorId,eventId:j.token,applied:true,route:'ecology',
        stage:'prepare',kind:'branch-survey',mode:'original'};
      try{
        if(bareSurvey(j)&&!surveyHandoff(actorId,j.token)&&!wasSuperseded(actorId,j.token)&&room()===r&&
           r.publicRevision===j.waterRevision&&r.terrainRevision===j.terrainRevision)
          return {...fact,freshEcologySurvey:{waterRevision:j.waterRevision,terrainRevision:j.terrainRevision}};
      }catch{ /* An unreadable freshness check cannot create a new preparation. */ }
      return fact;
    },
    /** The owner's durable paid work is signed at the genuine inspection stand,
     * against the already commissioned water. This path owns zero public writes. */
    signMaintenance(session:S) {
      try{
        if(db.isTransactionActive?.()!==false)return deny('maintenance-ledger-unavailable');
        const a=actor(session),r=room();
        if(!a||!r||!host.ownEcologyAccepted(a)||!ready()||!ownStand(a,OPERATE))
          return deny('inspect-own-maintained-shore-at-control');
        const body=world.physics.bodies.get(a);
        const result=db.transaction(()=>{
          if(db.isTransactionActive?.()!==true)return deny('maintenance-ledger-unavailable');
          const j=own(a),p=verifiedPublic(r);
          if(!p||!j||!j.maintenanceAgainst||j.maintenanceAgainst!==p.eventId||
            j.stage!=='relocated'||j.pickFrame===null||j.doneFrame===null||j.pickFrame>=j.doneFrame||
            r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision)return deny('need-own-adult-transfer-on-current-flow');
          const used=db.get("SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state='used'",
            [...key,a,j.token]);
          if(!used)return deny('need-own-used-rack');
          // A prior signature is a readback. Only a new signature needs a new precommit check.
          if(j.maintenanceSigned!==true){
            if(!currentPreparation(j,true)||!currentFoot(session,a,r,body,OPERATE,true)||
              r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision||
              JSON.stringify(own(a))!==JSON.stringify(j))return deny('recheck-own-shore-preparation');
            update({...j,maintenanceSigned:true});
            if(!currentFoot(session,a,r,body,OPERATE,true))throw Error('Unconfirmed own shore signature');
          }
          return Object.freeze({status:'own-shore-maintenance-signed' as const});
        });
        return db.isTransactionActive?.()===false?result:deny('maintenance-ledger-unavailable');
      }catch{return deny('maintenance-ledger-unavailable');}
    },
    ownMaintenance(actorId:string):CreekActionEvidence|null {
      const j=room()?own(actorId):null;
      return j?.stage==='relocated'&&j.maintenanceSigned===true
        ?{scope,actorId,eventId:j.token,applied:true,route:'ecology',stage:'work',kind:'safe-branch-flow',mode:'equivalent'}:null;
    },
    /** Paid shore work stays in history. Opening water additionally needs
     * the current living owner, still on this route and at the real control. */
    ownSafeWindow(session:S):CreekEcologyWindow|null{
      try{
        const inside=db.isTransactionActive?.();
        if(inside!==false&&inside!==true)return null;
        const a=actor(session),r=room();
        if(!a||!r||r.minimumSupply||!ownStand(a,OPERATE))return null;
        const body=world.physics.bodies.get(a),v=world.vitalsOf(a);
        if(!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||
          host.ownEcologyAccepted(a)!==true||host.mayOperatePublicWater(a)!==true||!ready())return null;
        const j=own(a);
        if(!j||j.stage!=='relocated'||j.pickFrame===null||j.doneFrame===null||j.doneFrame<=j.pickFrame||
          r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision||room()!==r)return null;
        if(!currentPreparation(j,inside)||!currentFoot(session,a,r,body,OPERATE,inside)||
          r.minimumSupply||r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision)return null;
        return Object.freeze({scope:Object.freeze({worldSaveId:realm.worldSaveId,saveEpoch:realm.saveEpoch,mapVersion:realm.mapVersion}),
          actorId:a,eventId:j.token,kind:'adult-relocated-shore-branch' as const,waterRevision:j.waterRevision,
          terrainRevision:j.terrainRevision,adultId:CREEK_PROTECTED_ADULT,pickFrame:j.pickFrame,
          doneFrame:j.doneFrame,nestLevels:Object.freeze([...j.levels])});
      }catch{return null;} // Fail this window read only; do not stall another worker or rewrite history.
    },
  });
}
