/** Original arms A/B, 阿岭, postal custody and return bookmark in the
 * selected five-room owner file only. No normal inventory/room writer. */
import {randomUUID} from 'node:crypto';
import {RADIUS_PLAYER} from '../../../shared/types/physics.ts';
import {BaseFluid,Elevation} from '../../../shared/types/tile.ts';
import {isSolidObj} from '../../../shared/world/passable.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import type {DcosBusinessCommand} from '../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';
import type {DcosBusinessImage} from '../db/r2_dawn_creek_orchard_sugar_business_journal.ts';
import type {DawnCreekOrchardSugarRoot} from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import {appendDawnTwoWaterlinePreparedJournal,prepareDawnTwoWaterlineJournal} from '../db/r2_dawn_two_waterline_journal.ts';
import {appendDawnPostalPreparedJournal,prepareDawnPostalJournal,projectDawnPostalProgress} from '../db/r2_dawn_postal_shift_journal.ts';
import {appendDawnBookmarkPreparedJournal,prepareDawnBookmarkJournal,readDawnBookmarkPostalDelivery,dawnBookmarkSiteRef}
  from '../db/r2_dawn_return_bookmark_journal.ts';
import {readDcosDawnOffice,checkDcosDawnHistoricalOffice} from '../npc/r2_dcos_dawn_incumbent.ts';
import {pinDawnCreekOrchardSugarLocalAction} from '../sim/r2_dawn_creek_orchard_sugar_native.ts';
import {DAWN_TOWN_NODES,DAWN_TOWN_SITES} from '../world/chapters/dawn_town_scene.ts';
import {DAWN_TOWN_TWO_WATERLINES,DAWN_TOWN_TWO_WATERLINES_OFFICE} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {FluidKind,CAP} from '../world/fluid.ts';
import {losBlocked} from '../world/vision.ts';

type Phase='idle'|'active';
type Pin=NonNullable<ReturnType<typeof pinDawnCreekOrchardSugarLocalAction>>;
type P=readonly [number,number];
const original=DAWN_TOWN_TWO_WATERLINES;
const office=DAWN_TOWN_TWO_WATERLINES_OFFICE;
const sites=Object.freeze({
  office:{at:office.notice.at,foot:office.playerFoot,obj:516},
  dispatch:{at:DAWN_TOWN_SITES.dispatch.at,foot:DAWN_TOWN_NODES.post,obj:516},
  relay:{at:DAWN_TOWN_SITES.relay.at,foot:DAWN_TOWN_NODES.outer,obj:516},
  lamp:{at:DAWN_TOWN_SITES.lamp.at,foot:DAWN_TOWN_NODES.lamp,obj:522},
  west:{at:DAWN_TOWN_SITES.returnBoard.at,foot:DAWN_TOWN_NODES.gate,obj:516},
});
type Site=keyof typeof sites;
export const dcosDawnOps=Object.freeze(['read-a','read-b','report-at-office','choose-postal','take-postal',
  'deliver-postal','return-postal','read-lamp','keep-bookmark'] as const);
export type DcosDawnOp=typeof dcosDawnOps[number];
export function isDcosDawnOp(v:unknown):v is DcosDawnOp{return (dcosDawnOps as readonly unknown[]).includes(v);}
function nativeDry(p:Pin,at:P,obj:number,originalSite=false){
  const [x,y]=at,e=p.exactTile(x,y);
  return !!e&&e.tile.obj===obj&&e.tile.elev===Elevation.GROUND&&e.amount===0&&e.kind===FluidKind.NONE&&
    (!originalSite||e.tile.base===BaseFluid.GRASS&&e.tile.floor===2&&e.tile.wire===0&&e.tile.meta===0)&&
    p.view.world.fluid.base[p.view.world.fluid.index(x,y)]===BaseFluid.VOID&&p.view.world.physics.isSolidCell(x,y)===isSolidObj(obj);
}
function foot(p:Pin,[fx,fy]:P,inside:boolean){
  if(p.z!==0||Math.floor(p.x)!==fx||Math.floor(p.y)!==fy||!p.dry(p.x,p.y)||!nativeDry(p,[fx,fy],0))return false;
  return !inside||p.x>=fx+RADIUS_PLAYER&&p.x<=fx+1-RADIUS_PLAYER&&p.y>=fy+RADIUS_PLAYER&&p.y<=fy+1-RADIUS_PLAYER;
}
function siteShape(p:Pin,name:Site) {
  const s=sites[name],[tx,ty]=s.at,[fx,fy]=s.foot;
  return nativeDry(p,s.at,s.obj,true)&&nativeDry(p,s.foot,0,true)&&
    (tx===fx||ty===fy||nativeDry(p,[tx,fy],0,true)&&nativeDry(p,[fx,ty],0,true));
}
function see(p:Pin,[tx,ty]:P){
  return !losBlocked(p.x,p.y,tx+.5,ty+.5,(x,y)=>(x!==tx||y!==ty)&&
    (!p.exactTile(x,y)||p.view.world.physics.isSolidCell(x,y)));
}
function atSite(p:Pin,name:Site){
  return siteShape(p,name)&&foot(p,sites[name].foot,true)&&see(p,sites[name].at)&&p.current();
}
function amount(p:Pin,line:'A'|'B'){
  const {cell:[x,y]}=original[line],e=p.exactTile(x,y),f=p.view.world.fluid,i=f.index(x,y);
  return e&&i===y*32+x&&e.tile.elev===Elevation.DEEP&&e.tile.base===BaseFluid.SHALLOW_WATER&&
    e.tile.obj===0&&e.tile.floor===0&&f.base[i]===BaseFluid.SHALLOW_WATER&&f.solid[i]===0&&
    e.kind===FluidKind.WATER&&Number.isSafeInteger(e.amount)&&e.amount>0&&e.amount<=CAP?e.amount:null;
}
function source(p:Pin,line:'A'|'B'){
  const n=amount(p,line),s=original[line];
  return n!==null&&foot(p,s.foot,false)&&see(p,s.cell)&&p.current()?
    Object.freeze({amount:n,threshold:s.threshold,wet:n>=s.threshold,sourceRef:line+':'+s.cell[0]+':'+s.cell[1]}):null;
}
function read(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'dawn'),r=p?.view;
  if(!p||!r||r.visit!==0||r.operation!==(phase==='idle'?'chapter-read':'chapter')||
     r.terrainEpochRef!==r.business.body.registry.dawnTerrainEpochRef||amount(p,'A')===null||amount(p,'B')===null||
     !checkDcosDawnHistoricalOffice(root,raw,phase)||!p.current())return null;
  return p;
}
const stationFor=(op:DcosDawnOp):'office'|'dispatch'|'relay'|null=>
  op==='choose-postal'?'office':op==='take-postal'||op==='return-postal'?'dispatch':op==='deliver-postal'?'relay':null;
function offered(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,p:Pin,op:DcosDawnOp){
  const r=p.view,j=r.business;
  if(!p.current()||j.bookmark.bookmark!==null)return false;
  if(op==='read-a'||op==='read-b')return j.curtain.office===null&&
    (op==='read-a'?j.curtain.a===null:j.curtain.b===null)&&!!source(p,op==='read-a'?'A':'B');
  if(op==='report-at-office')return j.curtain.office===null&&!!j.curtain.a&&!!j.curtain.b&&
    atSite(p,'office')&&readDcosDawnOffice(root,raw,phase,p.body)!==null;
  const station=stationFor(op);
  if(station){
    if(!j.curtain.office||!atSite(p,station)||!(['office','dispatch','relay'] as const).every(k=>siteShape(p,k)))return false;
    const last=j.postal.events.at(-1),o=j.curtain.office,grade=projectDawnPostalProgress(j.postal);
    const monotonic=!last?op==='choose-postal'&&(r.frame>o.frame||r.frame===o.frame&&p.bodyRef===o.bodyRef):
      r.frame>last.frame||r.frame===last.frame&&op==='return-postal'&&last.action==='take-postal'&&
      last.stationRef===j.stations.dispatch&&p.bodyRef===last.bodyRef;
    return !!grade&&monotonic&&!grade.firstShiftComplete&&(op==='choose-postal'?!grade.chosen:
      op==='take-postal'?grade.chosen&&(grade.custody==='none'||grade.custody==='dispatch'):
      grade.chosen&&grade.custody==='owner'&&grade.letterRef!==null);
  }
  const delivery=readDawnBookmarkPostalDelivery(j.body.curtain,j.body.postal,{frame:r.frame,tick:r.tick,
    terrainEpochRef:r.terrainEpochRef,dispatchStationRef:j.stations.dispatch,relayStationRef:j.stations.relay});
  return !!delivery&&j.postal.slot.custody==='relay'&&j.postal.slot.letterRef===delivery.letterRef&&
    siteShape(p,'lamp')&&siteShape(p,'west')&&
    (op==='read-lamp'?j.bookmark.lamp===null&&atSite(p,'lamp'):op==='keep-bookmark'&&j.bookmark.lamp!==null&&atSite(p,'west'));
}
export function listDcosDawnOffers(root:DawnCreekOrchardSugarRoot,raw:SqlConnection):readonly DcosDawnOp[]{
  const p=read(root,raw,'idle');
  if(!p)return Object.freeze([]);
  const list=dcosDawnOps.filter(o=>offered(root,raw,'idle',p,o));
  return p.current()?Object.freeze(list):Object.freeze([]);
}
export function stageDcosDawnWork(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,c:DcosBusinessCommand){
  const p=read(root,raw,'active'),op=c.op,r=p?.view;
  if(!p||!r||!isDcosDawnOp(op)||r.seatRef!==c.attemptEpoch||!offered(root,raw,'active',p,op))return null;
  const j=r.business;
  const common={ref:c.ref,attemptEpoch:c.attemptEpoch,frame:r.frame,tick:r.tick,turnRef:randomUUID(),
    bodyRef:p.bodyRef,terrainEpochRef:r.terrainEpochRef};
  if(op==='read-a'||op==='read-b'||op==='report-at-office'){
    const officeReport=op==='report-at-office',line=op==='read-a'?'A':'B';
    const proof=officeReport?null:source(p,line),e=officeReport?readDcosDawnOffice(root,raw,'active',p.body):null;
    const a=j.curtain.a,b=j.curtain.b;
    const value=officeReport?e&&a&&b&&'aWet' in c&&'bWet' in c&&c.aWet===a.wet&&c.bWet===b.wet?
      {action:op,...common,aRef:a.ref,bRef:b.ref,aWet:c.aWet,bWet:c.bWet,
       issuerPersonRef:e.issuerPersonRef,assignmentRef:e.assignmentRef,assignmentGeneration:e.assignmentGeneration,
       dutyRef:e.dutyRef,officeRef:e.officeRef}:null:proof?{action:op,...common,line,...proof}:null;
    const prepared=value&&prepareDawnTwoWaterlineJournal(j.curtain,value),next=prepared&&appendDawnTwoWaterlinePreparedJournal(prepared);
    const again=officeReport?readDcosDawnOffice(root,raw,'active',p.body):source(p,line);
    return next&&prepared?.pending&&p.current()&&JSON.stringify(again)===JSON.stringify(officeReport?e:proof)?
      Object.freeze({section:'curtain' as const,raw:JSON.stringify(next),evidence:prepared.pending}):null;
  }
  const station=stationFor(op);
  if(station){
    const officeReceiptRef=j.curtain.office?.ref;
    if(!officeReceiptRef)return null;
    let letterRef=op==='choose-postal'?null:j.postal.slot.letterRef;
    if(op==='take-postal'&&letterRef===null){
      do{letterRef=randomUUID();}while(letterRef===c.ref||letterRef===c.attemptEpoch||
        j.body.records.some(e=>e.command.ref===letterRef));
    }
    const pending=prepareDawnPostalJournal(j.postal,{action:op,...common,officeReceiptRef,stationRef:j.stations[station],station,letterRef});
    const next=pending&&appendDawnPostalPreparedJournal(pending);
    return next&&pending?.pending&&p.current()&&offered(root,raw,'active',p,op)?
      Object.freeze({section:'postal' as const,raw:JSON.stringify(next),evidence:pending.pending}):null;
  }
  const delivery=readDawnBookmarkPostalDelivery(j.body.curtain,j.body.postal,{frame:r.frame,tick:r.tick,
    terrainEpochRef:r.terrainEpochRef,dispatchStationRef:j.stations.dispatch,relayStationRef:j.stations.relay});
  const site=op==='read-lamp'?'lamp':'west',siteRef=dawnBookmarkSiteRef(r.terrainEpochRef,site);
  if(!delivery||!siteRef)return null;
  const pending=prepareDawnBookmarkJournal(j.bookmark,{action:op,...common,site,siteRef,officeReceiptRef:delivery.officeReceiptRef,
    deliveryReceiptRef:delivery.ref,letterRef:delivery.letterRef,relayStationRef:j.stations.relay,
    ...(site==='west'?{lampRef:j.bookmark.lamp?.ref}:{})});
  const next=pending&&appendDawnBookmarkPreparedJournal(pending);
  return next&&pending?.pending&&p.current()&&offered(root,raw,'active',p,op)?
    Object.freeze({section:'bookmark' as const,raw:JSON.stringify(next),evidence:pending.pending}):null;
}

/** Navigation is authored geography, never permission. Each handset still
 * receives an actionable button only from the live native work pin. */
export function projectDcosDawnGuide(j:DcosBusinessImage):readonly string[]{
  const at=([x,y]:P)=>'（'+x+'，'+y+'）';
  if(j.prior)return Object.freeze(['归灯与西门的本人书签已存；后续原路往返以同档过口回执为准。']);
  if(!j.curtain.a||!j.curtain.b)return Object.freeze([
    ...(!j.curtain.a?['水线 A：到原干脚'+at(original.A.foot)+'观察。']:['水线 A 已观察：'+(j.curtain.a.wet?'达线':'未达线')+'。']),
    ...(!j.curtain.b?['水线 B：到原干脚'+at(original.B.foot)+'观察。']:['水线 B 已观察：'+(j.curtain.b.wet?'达线':'未达线')+'。']),
  ]);
  if(!j.curtain.office)return Object.freeze([
    '本人水线 A：'+(j.curtain.a.wet?'达线':'未达线')+'；B：'+(j.curtain.b.wet?'达线':'未达线')+'。',
    '到公所原脚点'+at(sites.office.foot)+'，清晨 6–10 时找当班阿岭；可原地等候真实时辰。']);
  const grade=projectDawnPostalProgress(j.postal);
  if(!grade)return Object.freeze([]);
  if(!grade.chosen)return Object.freeze(['到公所'+at(sites.office.foot)+'选本人原邮班。']);
  if(!grade.firstShiftComplete)return Object.freeze(grade.custody==='owner'?
    ['原邮件由本人持有；到外圈站'+at(sites.relay.foot)+'亲交，若撤回则回出班台'+at(sites.dispatch.foot)+'归还原件。']:
    ['到出班台'+at(sites.dispatch.foot)+'取原班件。']);
  return Object.freeze([j.bookmark.lamp===null?'到归灯原脚点'+at(sites.lamp.foot)+'读回执。':
    '到西门原脚点'+at(sites.west.foot)+'保留本人书签。']);
}
