/** Work behind the five-room owner's sole native File transaction. */
import {createHash,randomUUID} from 'node:crypto';
import {ITEM_BY_ID} from '../../../shared/constants/items.ts';
import type {DcosBusinessCommand,DcosOfferedWork} from '../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';
import {readOriginalNodeSqliteNativeTransactionActive,type SqlConnection} from '../db/driver.sqlite.ts';
import {observePlayerLedger,savePlayerLedgers} from '../db/repo.ts';
import {readDawnCreekOrchardSugarRoot,type DawnCreekOrchardSugarRoot,type DawnCreekOrchardSugarRootView}
  from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import {dcosCreekScope,parseDcosAnyBusinessCommand,prepareDcosBusinessAppend,prepareDcosSupplyAppend,readDcosBusinessReceipt,
  dcosBusinessParcel,dcosBusinessFreightAction,type DcosAnyBusinessCommand,type DcosBusinessImage}
  from '../db/r2_dawn_creek_orchard_sugar_business_journal.ts';
import {reduceSupplyFreight,type SupplyFreightEvent,type SupplyFreightAction} from '../db/r2_dawn_creek_orchard_sugar_freight.ts';
import {stageDcosSugarPhysical,stageDcosOrchardK,validDcosBusinessCut} from '../db/r2_dcos_supply_physical_cut.ts';
import type {OrchardOwnPlot} from '../../../shared/types/r2_original_orchard_private_play.ts';
import {prepareCreekOrchardChapterAppend} from '../db/r2_dawn_creek_orchard_chapter_ledger.ts';
import {parseCreekOrchardChapterCommand,isCreekOrchardNativeBeaverAction} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {advanceDcosOrchard,advanceDcosSugar,DCOS_SUGAR_ACTIONS,isDcosOrchardAction,
  isDcosSugarAction,isDcosFreightLocal,type DcosSupplyEvidence,type DcosSupplyCommand} from '../quests/r2_dcos_supply_business.ts';
import {pinDawnCreekOrchardSugarLocalAction,pinDawnCreekOrchardSugarSupplySite,pinDcosOrchardStation,pinDcosOrchardPlot,
  stageDawnCreekOrchardSugarFirstWheat} from '../sim/r2_dawn_creek_orchard_sugar_native.ts';
import {planDcosOrchardField,dcosOriginalBrake,prepareDcosOrchardShaft} from '../sim/r2_dcos_orchard_mechanics.ts';
import {advanceDcosSugarExposure,planDcosExposure,readDcosActualExposure} from '../sim/r2_dcos_supply_exposure.ts';
import {dcosOriginResidentDuty,advanceDcosOriginResidents} from '../npc/r2_dcos_origin_residents.ts';
import {SUGAR_FRESH_UNITS} from '../quests/r2_original_sugar_own_local.ts';
import {FIRST_WHEAT,ORCHARD_SITES} from '../world/chapters/orchard_valley_scene.ts';
import {SUGAR_SITES,SUGAR_ROUTES,SUGAR_ROOF} from '../world/r2_sugar_own_local_layout.ts';
import {readSugarOwnGauge,readSugarOwnPlayerFoot,ownsSugarOwnSite,observeSugarOwnFoot} from '../world/r2_sugar_own_local_footing.ts';
import {isDcosDawnOp,listDcosDawnOffers,projectDcosDawnGuide,stageDcosDawnWork} from './r2_dawn_creek_orchard_sugar_dawn_work.ts';
import {dawnCreekOrchardSugarCreekWork,readDawnCreekOrchardSugarWorkOffers,projectDcosCreekGuide,canSealDawnCreekOrchardSugarBeaver}
  from './r2_dawn_creek_orchard_sugar_creek_work.ts';
import {RoomRuntime} from './room.ts';
export {DCOS_BUSINESS_DECLARATIONS,bindDcosBusinessNative,captureDcosBusinessNative,inspectDcosBusinessNative,extractDcosDawnIncumbentSeal,
  validDcosBusinessCut} from '../db/r2_dcos_supply_physical_cut.ts';
export {checkDcosBusinessFreight} from '../db/r2_dawn_creek_orchard_sugar_business_journal.ts';
export {advanceDcosDawnIncumbentFrame,captureDcosDawnIncumbent} from '../npc/r2_dcos_dawn_incumbent.ts';
export {advanceDawnCreekOrchardSugarNativeFrame,readDawnCreekOrchardSugarNativeBeaverCommand,canSealDawnCreekOrchardSugarBeaver}
  from './r2_dawn_creek_orchard_sugar_creek_work.ts';
type Root=DawnCreekOrchardSugarRoot;
type View=DawnCreekOrchardSugarRootView;
type Phase='idle'|'active';
type Settle=(root:Root,outcome:'committed'|'rolled-back')=>boolean;
type Pin=NonNullable<ReturnType<typeof pinDawnCreekOrchardSugarLocalAction>>;
type Candidate=Readonly<{before:string;next:string;receipt:ReturnType<typeof readDcosBusinessReceipt>;settle:Settle;
  freight?:Readonly<{before:string;next:string;event:SupplyFreightEvent}>}>;
const noop:Settle=()=>true;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const deny=():never=>{throw Error('Unconfirmed original supply native work');};
const stock=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
const bearing=(p:Pin)=>Object.freeze([p.x,p.y] as const);
const at=(p:Pin,[x,y]:readonly[number,number])=>Math.floor(p.x)===x&&Math.floor(p.y)===y;
const bagTotal=(b:ReadonlyMap<number,number>)=>[...b.values()].reduce((a,n)=>a+n,0);
function bag(v:View,expected:ReadonlyMap<number,number>){
  const l=observePlayerLedger(v.db,v.ownerId);
  return (l.kind==='canonical-empty'||l.kind==='canonical-positive')&&l.ledger&&
    l.ledger.total===bagTotal(expected)&&stock(l.ledger.counts,expected)?l.ledger:null;
}
function changeBag(v:View,j:DcosBusinessImage){
  const from=v.business.playerBag,to=j.playerBag;
  if(stock(from,to))return true;
  const k=bag(v,from);
  if(!k||v.operation!=='chapter'||v.phase!=='active'||v.region!=='orchard'||v.visit!==2||!v.current())return false;
  const write=savePlayerLedgers(v.db,new Map([[v.ownerId,{...k,counts:to,total:bagTotal(to)}]]),v.nowMs);
  return write.saved===1&&write.rows===1&&write.dropped===0&&write.skipped===0&&!!bag(v,to)&&v.current();
}
const stations=Object.freeze({'file-g':'G','observe-h':'H','observe-f':'F','brake-m':'M','brake-n':'N',
  'file-survey':'J','reserve-j':'J','cancel-j':'J','file-j':'J','mill-m':'M','mill-n':'N','file-paid-pair':'J',
  'handoff-k':'K','dry-seal-k':'K'} as const);
type StationAction=keyof typeof stations;
const stationAction=(x:string):x is StationAction=>Object.hasOwn(stations,x);
type LocalProof=Readonly<{p:Pin;e:DcosSupplyEvidence;a:SupplyFreightAction|undefined;
  field:((()=>boolean)|null);side:'west'|'east'|null;duty:(()=>boolean)|null}>;
function evidence(p:Pin,c:DcosSupplyCommand,source:unknown,z?:Partial<Pick<DcosSupplyEvidence,'person'|'condition'|'binding'|'path'|'shade'>>):DcosSupplyEvidence{
  return Object.freeze({frame:p.frame,terrainEpochRef:p.view.terrainEpochRef,roomId:p.view.room.id,foot:bearing(p),
    source:hash(['dcos-real-supply@1',p.view.business.ownerFileKey,p.view.visit,p.bodyRef,p.frame,c,source]),
    person:z?.person??null,binding:z?.binding??null,condition:z?.condition??null,path:z?.path??null,shade:z?.shade??null});
}
function local(root:Root,raw:SqlConnection,c:DcosSupplyCommand,phase:Phase):LocalProof|null{
  const v=readDawnCreekOrchardSugarRoot(root,raw,phase);
  if(!v||!v.chapter||!v.current())return null;
  const op=c.op,j=v.business;
  const result=(p:Pin,e:DcosSupplyEvidence,field:(()=>boolean)|null=null,side:'west'|'east'|null=null,duty:(()=>boolean)|null=null)=>
    p.current()?Object.freeze({p,e,a:dcosBusinessFreightAction(op),field,side,duty}):null;
  if(isDcosFreightLocal(op)||op==='read-k-receipt'){
    const p=pinDawnCreekOrchardSugarSupplySite(root,raw,phase,op==='read-k-receipt'?'return-note':op);
    const saved=v.freight.source,batch=v.freight.batchId;
    if(!p||!saved||!batch||op==='read-k-receipt'&&(!j.sugar.received||j.returnRead))return null;
    return result(p,evidence(p,c,[saved.ref,saved.digest,v.freight.phase],{binding:batch}));
  }
  if(v.region==='orchard'&&v.visit===2&&isDcosOrchardAction(op)){
    const s=j.orchard;let p:Pin|null,field:(()=>boolean)|null=null,seed:unknown;
    let person:string|null=null,side:'west'|'east'|null=null,duty:(()=>boolean)|null=null;
    if(op==='take-first-wheat'){
      p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'orchard');
      const t=p?.exactTile(...FIRST_WHEAT.soil);
      if(!p||!t||!at(p,FIRST_WHEAT.foot)||!p.dry(p.x,p.y)||p.afk||t.tile.obj!==123)return null;
      seed=[FIRST_WHEAT.soil,t.word];
    }else if(op==='sow'||op==='harvest'||op==='pickup'){
      const plot=c.plot;
      if(plot===undefined)return null;
      const q=pinDcosOrchardPlot(root,raw,phase,plot);
      if(!q)return null;
      p=q;seed=[q.number,q.soil,q.exactTile(...q.soil)?.word];
      field=planDcosOrchardField(v.world,j,op,plot);
      if(!field)return null;
    }else if(stationAction(op)){
      const station=stations[op],q=pinDcosOrchardStation(root,raw,phase,station);
      if(!q)return null;
      p=q;
      const w=v.world;
      switch(op){
        case 'brake-m':case 'brake-n':case 'mill-m':case 'mill-n':
          side=op.endsWith('-m')?'west':'east';break;
      }
      const role=station==='J'?'farm':station==='K'?'ferry':op==='mill-m'?'west':op==='mill-n'?'east':null;
      if(role){
        person=dcosOriginResidentDuty(w,role,q.frame);if(!person)return null;
        const native=person;
        duty=()=>dcosOriginResidentDuty(w,role,q.frame)===native&&w.physics.bodies.get(v.ownerId)===q.body&&
          q.body.x===q.x&&q.body.y===q.y&&q.body.z===q.z;
      }
      if(op==='observe-h'||op==='observe-f'){
        const m=op==='observe-h'?ORCHARD_SITES.drySign:ORCHARD_SITES.wetSign;
        // Original H high pad and disconnected F standing read: actual terrace water, no opening/canal power.
        const edge=q.exactTile(22,18);
        if(!edge||edge.amount!==1000||q.exactTile(...m.at)?.tile.obj!==516)return null;
        seed=[station,m.at,q.exactTile(...m.at)?.word,edge.word,edge.amount];
      }else seed=[station,q.foot,s.h,s.f,s.j?.ref,s.k?.ref,person];
    }else return null;
    const e=evidence(p,c,seed,{person});
    return advanceDcosOrchard(s,c,e)?result(p,e,field,side,duty):null;
  }
  if(v.region==='sugar'&&v.visit===4&&isDcosSugarAction(op)){
    const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'sugar'),s=j.sugar, f=v.freight;
    if(!p||p.afk||!p.dry(p.x,p.y))return null;
    const foot=readSugarOwnPlayerFoot(v.world,v.ownerId,p.body),a=readDcosActualExposure(v.world,s,p.frame);
    if(!foot||!a)return null;
    let source:unknown,person:string|null=null,condition=a.condition,path:DcosSupplyEvidence['path']=null,shade:DcosSupplyEvidence['shade']=null;
    let binding=f.batchId;
    if(op==='read-low'||op==='read-north'){
      source=readSugarOwnGauge(v.world,foot,op==='read-low'?'low':'north');
      if(!source)return null;
      binding=null;
    }else{
      if(!binding||!f.source)return null;
      switch(op){
        case 'dispatch':
          if(f.phase!=='unloaded'||!ownsSugarOwnSite(v.world,foot,SUGAR_SITES.dispatch))return null;
          source=[SUGAR_SITES.dispatch,f.source.ref,f.source.digest,f.source.flour];break;
        case 'bake':{
          const recipe=ITEM_BY_ID.get(602)?.recipe;
          if(f.phase!=='dispatched'||f.source.flour!==2||!recipe||recipe[163]!==2||!ownsSugarOwnSite(v.world,foot,SUGAR_SITES.oven))return null;
          person=dcosOriginResidentDuty(v.world,'oven',p.frame);
          if(!person)return null;
          condition=Object.freeze({frame:p.frame,spent:0,wet:false});source=[SUGAR_SITES.oven,[163,2,508,602,1],person];break;
        }
        case 'choose-north':case 'choose-south':
          if(f.phase!=='baked'||!ownsSugarOwnSite(v.world,foot,SUGAR_SITES.oven))return null;
          shade=op==='choose-north'?'north':'south';source=[SUGAR_SITES.oven,SUGAR_ROUTES[shade].out];break;
        case 'place-north':case 'place-south':case 'take-north':case 'take-south':case 'sign-dry':{
          if(f.phase!=='baked')return null;
          shade=op==='sign-dry'?s.route:op.endsWith('-north')?'north':'south';
          if(!shade)return null;
          const site=SUGAR_ROUTES[shade].site,g=observeSugarOwnFoot(v.world,...site.cell);
          if(!ownsSugarOwnSite(v.world,foot,site)||!g||g.t.obj!==513||g.wet!==0||g.roof!==(shade==='north'?SUGAR_ROOF:0))return null;
          if(op==='sign-dry'){if(!a.out)return null;path='out';}
          if(op.startsWith('place-')){
            // Real shelf retention never manufactures a dry-path proof. If
            // the actual load or route is not eligible for ordinary park,
            // the same original physical slot becomes terminal isolation.
            if(a.out&&s.route===shade&&!s.signed&&condition&&!condition.wet&&condition.spent<SUGAR_FRESH_UNITS)path='out';
          }
          source=[site,shade,g.roof];break;
        }
        case 'receive':
          if(f.phase!=='baked'||!ownsSugarOwnSite(v.world,foot,SUGAR_SITES.receive)||
             !ownsSugarOwnSite(v.world,foot,SUGAR_SITES.receivingSign)||!a.delivery)return null;
          person=dcosOriginResidentDuty(v.world,'receive',p.frame);shade=s.route;path='delivery';
          if(!person||!shade)return null;
          source=[SUGAR_SITES.receive,SUGAR_SITES.receivingSign,SUGAR_ROUTES[shade].delivery,person];break;
        default:return null;
      }
    }
    const e=evidence(p,c,source,{person,condition,path,shade,binding});
    return advanceDcosSugar(s,c,e)?result(p,e):null;
  }
  return null;
}
export function prepareDcosBusinessWork(root:Root,raw:SqlConnection,input:DcosAnyBusinessCommand):Candidate|null{
  const c=parseDcosAnyBusinessCommand(input),v=readDawnCreekOrchardSugarRoot(root,raw,'active');
  if(!c||!v||v.operation!=='chapter'||!v.current()||v.seatRef!==c.attemptEpoch||
     readOriginalNodeSqliteNativeTransactionActive(raw)!==true||v.business.body.records.some(x=>x.command.ref===c.ref)||
     v.journal.receipts.some(x=>x.ref===c.ref||x.transferRef===c.ref)||!validDcosBusinessCut(v))return null;
  const j=v.business;
  const finish=(n:DcosBusinessImage|null,settle:Settle=noop,freight?:Candidate['freight']):Candidate|null=>{
    if(!n||!v.current())return null;
    const receipt=readDcosBusinessReceipt(n,c);
    if(!receipt&&!isCreekOrchardNativeBeaverAction(c.op))return null;
    return Object.freeze({before:j.raw,next:n.raw,receipt,settle,...(freight?{freight}:{})});
  };
  if(v.region==='dawn'&&v.visit===0&&isDcosDawnOp(c.op)){
    const stage=stageDcosDawnWork(root,raw,c as DcosBusinessCommand);
    return stage?finish(prepareDcosBusinessAppend(j,c,stage.section,stage.raw,stage.evidence,v.frame,0)):null;
  }
  if(v.region==='creek'&&v.visit===1){
    const held:{settle:Settle|null}={settle:null};
    const cmd=parseCreekOrchardChapterCommand({action:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch});
    if(!cmd)return null;
    const proof=dawnCreekOrchardSugarCreekWork(raw,cmd)(root,z=>{if(held.settle)return false;held.settle=z;return true;});
    const next=proof&&prepareCreekOrchardChapterAppend(dcosCreekScope(j.scope),j.body.chapter,cmd,proof);
    const done=next&&finish(prepareDcosBusinessAppend(j,c,'chapter',next.nextRaw,next.receipt,v.frame,1),held.settle??noop);
    if(!done&&held.settle)return deny();
    return done;
  }
  if(v.visit!==2&&v.visit!==4&&v.visit!==6||v.region!=='orchard'&&v.region!=='sugar'||
     isCreekOrchardNativeBeaverAction(c.op)||!bag(v,j.playerBag))return null;
  const cmd=c as DcosBusinessCommand, q=local(root,raw,cmd,'active');
  if(!q)return null;
  let e=q.e,shaft:ReturnType<typeof prepareDcosOrchardShaft>=null,brake=false;
  if(q.side){
    if(c.op==='brake-m'||c.op==='brake-n'){
      const s=dcosOriginalBrake(q.p,q.side);if(!s)return null;
      e=Object.freeze({...e,source:hash([e.source,s])});brake=true;
    }else{
      shaft=q.duty?prepareDcosOrchardShaft(root,raw,q.p,q.side,q.duty):null;
      if(!shaft)return null;e=Object.freeze({...e,source:hash([e.source,shaft.work])});
    }
  }
  const n=prepareDcosSupplyAppend(j,cmd,e,v.visit);
  if(!n)return shaft||brake?deny():null;
  let freg:Candidate['freight'];
  if(q.a){
    const rec=n.body.records.at(-1);
    if(!rec)return deny();
    const event=Object.freeze({action:q.a,ref:c.ref,attemptEpoch:c.attemptEpoch,visit:v.visit,roomId:e.roomId,
      terrainEpochRef:e.terrainEpochRef,frame:e.frame,evidence:Object.freeze({ref:c.ref,digest:rec.digest}),transferRef:null});
    const origin=q.a==='seal'?dcosBusinessParcel(n):undefined;
    if(q.a==='seal'&&!origin)return deny();
    const next=reduceSupplyFreight(v.freight,event,origin??undefined);
    if(!next)return shaft||brake?deny():null;
    freg=Object.freeze({before:v.freightRaw,next:JSON.stringify(next),event});
  }
  const wheat=c.op==='take-first-wheat'?stageDawnCreekOrchardSugarFirstWheat(root,raw):null;
  if(c.op==='take-first-wheat'&&!wheat)return null;
  const changed=!stock(j.playerBag,n.playerBag), exposure=v.region==='sugar'?planDcosExposure(v.world,j.sugar,n.sugar,c.op,v.frame):null;
  if(v.region==='sugar'&&!exposure||changed&&!changeBag(v,n))return deny();
  const k=c.op==='handoff-k'||c.op==='dry-seal-k'||c.op==='load'||c.op==='cancel-load';
  const custody=v.region==='sugar'?stageDcosSugarPhysical(v,n):k?stageDcosOrchardK(v,n):null;
  if((v.region==='sugar'||k)&&!custody||!v.current())return deny();
  const result=finish(n,(post,outcome)=>{
    const r=readDawnCreekOrchardSugarRoot(post,raw,'idle'),committed=outcome==='committed',right=committed?n:j;
    if(!r||r.operation!=='chapter-read'||!r.current()||r.world!==v.world||r.frame!==v.frame||
       r.seatRef!==v.seatRef||r.business.raw!==right.raw||!bag(r,right.playerBag))return false;
    if(shaft&&!shaft.settle(post,outcome))return false;
    if(wheat&&!(committed?wheat.publish(post):wheat.rollback(post)))return false;
    if(custody&&!custody(r,committed))return false;
    if(!committed)return true;
    if(q.field&&!q.field()||exposure&&!exposure())return false;
    if(changed&&!RoomRuntime.prototype.publishDawnCreekOrchardSugarBag.call(r.room,post,r.world,j.playerBag))return false;
    return validDcosBusinessCut(r)&&r.current();
  },freg);
  return result??deny();
}

function proposed(r:View):readonly DcosOfferedWork[]{
  const j=r.business,s=j.orchard;
  if(r.region==='orchard'&&r.visit===6)return [{op:'read-k-receipt'}];
  if(r.region==='sugar'&&r.visit===4)return [...DCOS_SUGAR_ACTIONS.filter(a=>a!=='read-k-receipt'), 'unload' as const].map(op=>({op}));
  if(r.region!=='orchard'||r.visit!==2)return [];
  const q:DcosOfferedWork[]=[{op:'file-g'},{op:'observe-h'},{op:'observe-f'},{op:'brake-m'},{op:'brake-n'},
    {op:'file-survey'},{op:'take-first-wheat'},{op:'reserve-j'},{op:'file-j'},{op:'file-paid-pair'},
    {op:'load'},{op:'cancel-load'}];
  for(const plot of [1,2,3,4,5] as const satisfies readonly OrchardOwnPlot[]){
    const f=s.fields.find(a=>a.plot===plot);
    if(f)q.push({op:f.harvest?'pickup':'harvest',plot,plant:f.plant});
    else q.push({op:'sow',plot});
  }
  if(s.j)q.push({op:'cancel-j',jRef:s.j.ref},{op:'mill-m',jRef:s.j.ref},{op:'mill-n',jRef:s.j.ref},{op:'handoff-k',jRef:s.j.ref});
  if(s.k)q.push({op:'dry-seal-k',kRef:s.k.ref});
  return q;
}
export function listDcosBusinessOffers(root:Root,raw:SqlConnection):readonly DcosOfferedWork[]{
  const v=readDawnCreekOrchardSugarRoot(root,raw,'idle');
  if(!v||!v.current()||!v.seatRef||!validDcosBusinessCut(v))return Object.freeze([]);
  if(v.region==='dawn'&&v.visit===0)return Object.freeze(listDcosDawnOffers(root,raw).map(op=>Object.freeze({op})));
  if(v.region==='creek'&&v.visit===1)return Object.freeze((readDawnCreekOrchardSugarWorkOffers(root,raw)??[]).map(op=>({op})));
  const ref=randomUUID(),attemptEpoch=v.seatRef;
  return Object.freeze(proposed(v).filter(off=>{const c=parseDcosAnyBusinessCommand({...off,ref,attemptEpoch});
    return !!c&&!isCreekOrchardNativeBeaverAction(c.op)&&!!local(root,raw,c as DcosBusinessCommand,'idle');}));
}
export function advanceDcosBusinessFrame(root:Root,raw:SqlConnection,advance:()=>boolean){
  const v=readDawnCreekOrchardSugarRoot(root,raw,'idle');
  if(!v||!v.current()||v.operation!=='move')return false;
  if(v.region==='orchard')return advanceDcosOriginResidents(v,advance);
  if(v.region==='sugar')return advanceDcosSugarExposure(root,raw,v.world,()=>advanceDcosOriginResidents(v,advance));
  return false;
}
export function projectDcosBusinessLines(j:DcosBusinessImage,side:'dawn'|'creek'|'orchard'|'sugar'|'ferry'):readonly string[]{
  if(side==='dawn')return projectDcosDawnGuide(j);
  if(side==='creek')return projectDcosCreekGuide(j.chapterImage.state);
  if(side==='ferry')return Object.freeze(['沿原渡路行至实际泊位。河原留下的原种不随船。']);
  if(side==='orchard')return Object.freeze(j.returnRead?['已核对糖汐实收原号；由原路经溪湾返镇。']:j.orchard.seal?
    ['河原原批已干封。原留种 #123×1 仍在本人背包；在 K 原脚可装同一批粉。']:
    ['依原 G/H/F 两处观察、M/N 两次空磨、J 田账、五田播收；J 实磨各用两粒，保留一粒，再到 K 交托并干封。']);
  return Object.freeze(j.sugar.received?['糖汐值席已实收这件 #602；乘原船返 K 核对原号。']:
    j.sugar.quarantined?['同批货已实际留在原槽隔离。不得再提取、签干或实收；可空手原路返回，未完成供应。']:
    [...(j.sugar.held==='carrier'?['实际持有的 #602 须原槽留托或实收完成才能空手返程；失格货仅能实际归槽隔离，不能签收。']:[]),
    '北岸卸同批货，读两原水尺；原炉耗此批 #163×2，按北阴棚或南干岸保鲜后交给实际当班人。当地的四株小麦不在本批内。']);
}

export function canSealDcosBusiness(root:Root,raw:SqlConnection){
  const v=readDawnCreekOrchardSugarRoot(root,raw);
  return !!v&&validDcosBusinessCut(v)&&canSealDawnCreekOrchardSugarBeaver(root,raw)&&v.current();
}
