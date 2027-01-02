/** Owner-selected real Orchard crops and original loaded water-driven shafts. */
import {ITEM_BY_ID} from '../../../shared/constants/items.ts';
import {TICK_HZ} from '../../../shared/types/physics.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readNineSupplyRoot,type NineSupplyRoot}
  from '../db/r2_nine_supply_view.ts';
import type {DcosBusinessImage} from '../db/r2_nine_supply_business_journal.ts';
import type {OrchardCropColdCell} from '../net/r2_orchard_private_crop_checkpoint.ts';
import {dcosFrame} from '../quests/r2_dcos_supply_business.ts';
import {ORCHARD_PLOTS} from '../world/chapters/orchard_valley_scene.ts';
import {CAP} from '../world/fluid.ts';
import {pinDawnCreekOrchardSugarLocalAction,restoreDcosOrchardCrops} from './r2_nine_supply_native.ts';
import {brakeLoad,mountOrchardRaces,type OrchardWheel} from './r2_orchard_mill_race.ts';
import {ORCHARD_LOADED_SHAFT,type OrchardShaftAuthority,type OrchardShaftColdPaid,type OrchardShaftLoad} from './r2_orchard_loaded_shaft.ts';
import {WorldSim} from './world_sim.ts';

type Pin=NonNullable<ReturnType<typeof pinDawnCreekOrchardSugarLocalAction>>;
type Crop=NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
type Ground=NonNullable<ReturnType<Crop['harvest']>>;
type Handle=Readonly<{crop?:Crop;lot?:Ground}>;
type Verdict='committed'|'rolled-back'|'unknown';
type T=Readonly<{root:NineSupplyRoot;side:OrchardWheel;load:OrchardShaftLoad;active:()=>boolean;operator:()=>boolean}>;
type Saved=Readonly<{cells:readonly OrchardCropColdCell[];race:string}>;
type Drive=ReturnType<typeof mountOrchardRaces>;
const live=new WeakMap<WorldSim,Readonly<{
  crops:Map<number,Handle>;drive:Drive;hold():boolean;
  prepare(root:NineSupplyRoot,raw:SqlConnection,p:Pin,side:OrchardWheel,incumbent:()=>boolean):
    Readonly<{work:NonNullable<ReturnType<NonNullable<Drive['loaded']>['stage']>>;settle(t:NineSupplyRoot,v:Verdict):boolean}>|null;
  capture(root:NineSupplyRoot,j:DcosBusinessImage):string|null;
}>>();
const code=(x:unknown)=>JSON.stringify(x);
// The old pure shaft kernel's isolated actuator slot is a local invariant, not a world visit.
// All authorizing records use the real global cut and incoming Orchard seam.
const shaftPartition=2 as const;
const liveField=(i:DcosBusinessImage,plot:number)=>i.orchard.fields.find(x=>x.plot===plot);
function units(j:DcosBusinessImage,pair:readonly string[]):OrchardShaftLoad['units']|null{
  if(pair.length!==2||pair[0]===pair[1])return null;
  const cards=j.body.supply.filter(x=>['sow','harvest','pickup'].includes(x.command.op));
  const a=pair.map(k=>{
    const [pickupRequest,n,...rest]=k.split(':'),i=cards.findIndex(x=>x.command.op==='pickup'&&x.command.ref===pickupRequest);
    const p=cards[i]?.command;
    if(!p||p.op!=='pickup'||(n!=='1'&&n!=='2')||rest.length||!pickupRequest||i+1<=p.plant)return null;
    return Object.freeze({issue:i+1,ordinal:n==='1'?1 as const:2 as const,pickupRequest,plant:p.plant,visit:shaftPartition});
  });
  return a[0]&&a[1]?Object.freeze([a[0],a[1]] as const):null;
}
function paid(j:DcosBusinessImage):readonly OrchardShaftColdPaid[]|null{
  const v:OrchardShaftColdPaid[]=[];
  for(const side of ['west','east'] as const){
    const r=j.orchard[side];if(!r)continue;
    const order=j.orchard.j, keys=units(j,r.units);
    if(!order||!keys)return null;
    v.push(Object.freeze({side,j:order.ref,frame:r.frame,units:code(keys.map(u=>[u.issue,u.ordinal,u.pickupRequest,u.plant,u.visit])),from:0,to:16}));
  }
  return Object.freeze(v.sort((a,b)=>a.frame-b.frame));
}
export function dcosOrchardRecipe(){
  const def=ITEM_BY_ID.get(163),recipe=def?.recipe;
  return !!recipe&&def.station===509&&Object.keys(recipe).length===1&&recipe[123]===2;
}
export function dcosOrchardSaved(raw:unknown,j:DcosBusinessImage,frame:number):Saved|null{
  try{
    if(typeof raw!=='string'||raw.length>32768||!dcosFrame(frame))return null;
    const v:unknown=JSON.parse(raw);if(!Array.isArray(v)||v.length!==3||v[0]!=='nine-supply-crop-cut@1'||
        !Array.isArray(v[1])||typeof v[2]!=='string'||v[1].length!==j.orchard.fields.length||code(v)!==raw)return null;
    for(let i=0;i<v[1].length;i++){
      const field=j.orchard.fields[i],x=v[1][i];
      if(!field||!Array.isArray(x)||x.length!==3||x[0]!==field.plot||x[1]!==field.plant||
         (field.harvest!==null?x[2]!==null:!Array.isArray(x[2])||x[2].length!==2||
           x[2].some(a=>typeof a!=='number'||!Number.isFinite(a)||a<0||a>1||Object.is(a,-0))))return null;
    }
    const race:unknown=JSON.parse(v[2]);if(!Array.isArray(race)||race.length!==6||race[0]!=='orchard-mill-race-cut@1'||
      race[1]!==frame||race[2]!==-1&&(!dcosFrame(race[2])||race[2]>frame)||!dcosFrame(race[3])||
      !dcosFrame(race[4])||[race[3],race[4]].some(n=>n>frame+TICK_HZ)||typeof race[5]!=='string'||code(race)!==v[2])return null;
    const proofs=paid(j),actual:unknown=JSON.parse(race[5]);if(!proofs||!Array.isArray(actual)||actual.length!==6||
       actual[0]!=='orchard-loaded-shaft-cut@1'||actual[1]!==frame||actual[2]!==Number(!!j.orchard.west)*16||
       actual[3]!==Number(!!j.orchard.east)*16||!Array.isArray(actual[4])||!Array.isArray(actual[5])||code(actual)!==race[5])return null;
    const orders=proofs.map(p=>code([j.scope.ownerId,shaftPartition,p.side,p.j])).sort();
    const rows=proofs.flatMap(p=>JSON.parse(p.units).map(([i,o,k,n]:[number,1|2,string,number])=>code([j.scope.ownerId,shaftPartition,i,o,k,n]))).sort();
    if(code(actual[4])!==code(orders)||code(actual[5])!==code(rows))return null;
    if(race[2]===-1?race[3]!==0||race[4]!==0||proofs.length!==0:
        Math.max(race[3],race[4])!==race[2]+TICK_HZ||race[3]===race[4]||
        [race[3],race[4]].some(n=>n!==0&&n<TICK_HZ))return null;
    for(const side of ['west','east'] as const){
      const terminal=j.body.supply.filter(e=>e.command.op===(side==='west'?'brake-m':'brake-n')||e.command.op===(side==='west'?'mill-m':'mill-n')).at(-1);
      if(terminal&&(race[2]<terminal.evidence.frame||race[side==='west'?3:4]<terminal.evidence.frame+TICK_HZ))return null;
    }
    return Object.freeze({cells:v[1] as OrchardCropColdCell[],race:v[2]});
  }catch{return null;}
}
export const DCOS_ORCHARD_FRESH=code(['nine-supply-crop-cut@1',[],code(['orchard-mill-race-cut@1',0,-1,0,0,
  code(['orchard-loaded-shaft-cut@1',0,0,0,[],[]])])]);
function actualCells(w:WorldSim,j:DcosBusinessImage,handles:ReadonlyMap<number,Handle>):readonly OrchardCropColdCell[]|null{
  if(handles.size!==j.orchard.fields.length)return null;
  const crops=WorldSim.prototype.crops.call(w),cells:OrchardCropColdCell[]=[];
  let expected=0,ground=0;
  for(const f of j.orchard.fields){
    const h=handles.get(f.plot), [x,y]=ORCHARD_PLOTS[f.plot-1]!.soil, state=WorldSim.prototype.cropAt.call(w,x,y);
    if(f.harvest){if(!h?.lot?.present()||h.crop||state)return null;ground++;cells.push(Object.freeze([f.plot,f.plant,null] as const));}
    else{
      if(!h?.crop?.current()||h.lot||!state||state.cropId!==123||state.x!==x||state.y!==y||
         state.progress!==h.crop.progress()||!Number.isFinite(state.moisture))return null;
      expected++;
      cells.push(Object.freeze([f.plot,f.plant,Object.freeze([state.progress,state.moisture] as const)] as const));
    }
  }
  return crops.length===expected&&w.groundItems.length===ground?Object.freeze(cells):null;
}
export function mountDcosOrchardMechanics(root:NineSupplyRoot,raw:SqlConnection,mode:'install'|'resume',saved:Saved){
  const r=readNineSupplyRoot(root,raw,'active'),w=r?.rooms.orchard.world;
  if(!r||!w||!r.current()||r.operation!==mode||live.has(w)||w.playerCount!==0||!dcosOrchardRecipe())return false;
  const restored=mode==='resume'?restoreDcosOrchardCrops(root,raw,saved.cells):saved.cells.length===0?new Map<number,Handle>():null;
  if(!restored)return false;
  const crops=new Map<number,Handle>(restored);
  let token:T|null=null,outcome:Verdict='unknown',coldTurn:Readonly<{root:object;op:'capture'|'resume';rows:readonly OrchardShaftColdPaid[]}>|null=null;
  let waterHeld=false;
  const owned:OrchardShaftAuthority={
    version:ORCHARD_LOADED_SHAFT,
    readLoadedRoot(t,side){const a=token;return a&&a.root===t&&side===a.side&&a.active()?Object.freeze({
      load:a.load,sameActiveRoot:a.active,sameLiveOperator:a.operator,
    }):null;},
    readOwnedOutcome(t,l,m){return token?.root===t&&token.load===l&&token.side===m.side?outcome:'unknown';},
    privateCold:Object.freeze<NonNullable<OrchardShaftAuthority['privateCold']>>({mode:mode==='resume'?'reopen':'fresh',ownerId:r.ownerId,visit:shaftPartition,
      paid(t,op){return coldTurn&&coldTurn.root===t&&coldTurn.op===op?coldTurn.rows:null;}}),
  };
  const drive=mountOrchardRaces(w,v=>{waterHeld=v;},owned),rows=paid(r.business);
  if(!rows||!drive.loaded?.privateCold)return false;
  if(mode==='resume'){
    coldTurn=Object.freeze({root,op:'resume',rows});
    try{if(!drive.loaded.privateCold.resumeInOwnerRoot(root,saved.race))return false;}finally{coldTurn=null;}
  }
  const loaded=drive.loaded;
  live.set(w,Object.freeze({
    crops,drive,hold:()=>waterHeld||loaded.blocked()||token!==null,
    prepare(tokenRoot,conn,p,side,incumbent){
      const j=p.view.business,s=j.orchard,order=s.j, pair=order&&units(j,order.units.slice(side==='west'?0:2,side==='west'?2:4));
      if(token||waterHeld||loaded.blocked()||!order?.filed||!pair||s[side]||!incumbent()||!p.current())return null;
      const active=()=>p.current()&&readNineSupplyRoot(tokenRoot,conn,'active')?.world===w;
      const a=Object.freeze({root:tokenRoot,side,load:Object.freeze({actorId:r.ownerId,visit:shaftPartition,side,reservationRequest:order.ref,units:pair}),
        active,operator:incumbent});
      token=a;outcome='unknown';
      const work=loaded.stage(tokenRoot,side);
      if(!work){
        if(waterHeld||loaded.blocked())throw Error('Unconfirmed original mill pulse');
        token=null;return null;
      }
      if(!work.revolution||!loaded.recheckPrepared(tokenRoot,work)){
        outcome='rolled-back';
        if(loaded.finish(tokenRoot)?.status!=='shaft-work-rolled-back')throw Error('Unconfirmed non-product shaft release');
        token=null;return null;
      }
      return Object.freeze({work,settle(idle,v){
        const q=readNineSupplyRoot(idle,conn,'idle');
        if(token!==a||!q||q.world!==w||q.frame!==work.frame||q.operation!=='chapter-read'||!q.current())return false;
        outcome=v;
        const finish=loaded.finish(tokenRoot);
        if(finish?.status!==(v==='committed'?'shaft-work-published':'shaft-work-rolled-back'))return false;
        token=null;return true;
      }});
    },
    capture(t,j){
      const cells=actualCells(w,j,crops),rows=paid(j);
      if(!cells||!rows||waterHeld||loaded.blocked()||token||coldTurn)return null;
      coldTurn=Object.freeze({root:t,op:'capture',rows});
      try{
        const race=loaded.privateCold?.captureInOwnerRoot(t), val=race&&code(['nine-supply-crop-cut@1',cells,race]);
        return val&&dcosOrchardSaved(val,j,w.frame)?val:null;
      }finally{coldTurn=null;}
    },
  }));
  return !!actualCells(w,r.business,crops)&&r.current();
}
export function dcosOrchardCut(w:WorldSim,j:DcosBusinessImage){
  const a=live.get(w);return !!a&&!a.hold()&&!!actualCells(w,j,a.crops);
}
export function captureDcosOrchardMechanics(root:NineSupplyRoot,w:WorldSim,j:DcosBusinessImage){
  return live.get(w)?.capture(root,j)??null;
}
export function dcosOriginalBrake(p:Pin,side:OrchardWheel){
  const a=live.get(p.view.world);
  if(!a||a.hold()||!a.drive.original(side)||!p.current())return null;
  const pulse=a.drive.stroke(side),brake=brakeLoad(side);
  return pulse&&pulse.frame===p.frame&&pulse.flow===Math.floor(CAP/2)&&pulse.drop===1&&pulse.flow%brake===0&&p.current()?
    Object.freeze({...pulse,brake,teeth:pulse.flow/brake}):null;
}
export function prepareDcosOrchardShaft(root:NineSupplyRoot,raw:SqlConnection,p:Pin,side:OrchardWheel,incumbent:()=>boolean){
  return live.get(p.view.world)?.prepare(root,raw,p,side,incumbent)??null;
}
export function planDcosOrchardField(w:WorldSim,j:DcosBusinessImage,op:'sow'|'harvest'|'pickup',plot:number){
  const a=live.get(w),site=ORCHARD_PLOTS[plot-1], h=a?.crops.get(plot),f=liveField(j,plot);
  if(!a||!site||a.hold()||!actualCells(w,j,a.crops)||(op==='sow'?h||f:
       op==='harvest'?!h?.crop?.ripe()||f?.harvest:!f?.harvest||!h?.lot?.present()))return null;
  return ()=>{
    if(a.hold()||live.get(w)!==a||a.crops.get(plot)!==h)return false;
    if(op==='sow'){
      const crop=WorldSim.prototype.plantHandWheat.call(w,...site.soil);
      if(!crop?.current())return false;
      a.crops.set(plot,Object.freeze({crop}));return true;
    }
    if(op==='harvest'){
      const lot=h?.crop?.harvest();
      if(!lot?.present())return false;
      a.crops.set(plot,Object.freeze({lot}));return true;
    }
    return h?.lot?.take()===true&&a.crops.delete(plot);
  };
}
