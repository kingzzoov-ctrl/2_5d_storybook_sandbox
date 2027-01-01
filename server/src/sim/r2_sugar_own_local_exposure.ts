import {randomUUID} from 'node:crypto';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import type {SugarOwnJournal} from '../db/r2_original_sugar_own_local_journal.ts';
import {readSugarOwnLocalRoot,type SugarOwnLocalFile,type SugarOwnLocalRoot,type SugarOwnLocalView} from '../db/r2_original_sugar_own_local_private_file.ts';
import {SUGAR_FRESH_UNITS,parseSugarCondition,sugarFrame,validSugarConditionAdvance,
  type SugarCondition,type SugarLocalCommand,type SugarRoute} from '../quests/r2_original_sugar_own_local.ts';
import {advanceSugarOwnResidents} from '../npc/r2_sugar_own_local_residents.ts';
import {SUGAR_ROUTES,SUGAR_ROOF,type SugarCell} from '../world/r2_sugar_own_local_layout.ts';
import {observeSugarOwnFoot,readSugarOwnPlayerFoot,sweepSugarOwnFeet,type SugarFoot} from '../world/r2_sugar_own_local_footing.ts';

type Path=Readonly<{route:SugarRoute;stage:'out'|'delivery';index:number;spoiled:boolean}>;
type Image=Readonly<{frame:number;lot:string|null;condition:SugarCondition|null;path:Path|null}>;
type Live={image:Image;pending:SugarLocalCommand|null};
const hot=new WeakMap<SugarOwnLocalFile,Live>();
const deny=():never=>{throw Error('Sugar actual exposure cannot be proved');};
const distance=(p:SugarFoot,q:SugarCell)=>Math.hypot(p.x-q[0],p.y-q[1]);
function distanceToSegment(p:SugarFoot,[x,y]:SugarCell,[xx,yy]:SugarCell){
  const dx=xx-x,dy=yy-y,t=(dx*(p.x-x)+dy*(p.y-y))/(dx*dx+dy*dy);
  return distance(p,[x+dx*Math.min(1,Math.max(0,t)),y+dy*Math.min(1,Math.max(0,t))]);
}
function pathAfter(v:Path,p:SugarFoot):Path{
  if(v.spoiled)return v;
  const points=SUGAR_ROUTES[v.route][v.stage],start=points[v.index]!,j=v.index+1,end=points[j];
  if(!end)return distance(p,start)<=1.45?v:Object.freeze({...v,spoiled:true});
  // The next authored orthogonal leg cannot be credited by appearing at
  // its far fork. Every intervening real selected frame remains in-corridor.
  if(distance(p,end)<=.65)return Object.freeze({...v,index:j});
  if(distanceToSegment(p,start,end)<=1.3)return v;
  return Object.freeze({...v,spoiled:true});
}
function pathFits(p:unknown,j:SugarOwnJournal):p is Path|null{
  const s=j.state;
  if(p===null)return s.route===null||s.received!==null;
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.getPrototypeOf(p)!==Object.prototype||Object.keys(p).length!==4)return false;
  const v=p as Record<string,unknown>;
  if(v.route!=='north'&&v.route!=='south'||v.route!==s.route||v.stage!=='out'&&v.stage!=='delivery'||
    v.stage!==(s.signed?'delivery':'out')||typeof v.spoiled!=='boolean'||typeof v.index!=='number'||
    !Number.isSafeInteger(v.index)||v.index<0||v.index>=SUGAR_ROUTES[v.route][v.stage].length)return false;
  return !s.parked||!!s.signed||!v.spoiled&&v.index===SUGAR_ROUTES[v.route].out.length-1;
}
export function parseSugarOwnExposure(raw:unknown,j:SugarOwnJournal,frame:number):Image|null{
  try{
    if(typeof raw!=='string'||raw.length>768||!sugarFrame(frame))return null;
    const x=JSON.parse(raw),s=j.state;
    if(!x||Object.getPrototypeOf(x)!==Object.prototype||Object.keys(x).length!==4||
      x.frame!==frame||!Object.hasOwn(x,'lot')||x.lot!==s.lot||!Object.hasOwn(x,'condition')||!pathFits(x.path,j))return null;
    const c=parseSugarCondition(x.condition);
    if(s.condition===null?x.condition!==null:!c||c.frame!==frame||!validSugarConditionAdvance(s.condition,c,s.held)||
      c.wet!==s.condition.wet||c.spent===SUGAR_FRESH_UNITS&&s.condition.spent!==SUGAR_FRESH_UNITS)return null;
    const p:Path|null=x.path===null?null:Object.freeze({route:x.path.route,stage:x.path.stage,index:x.path.index,spoiled:x.path.spoiled});
    const y=Object.freeze({frame,lot:s.lot,condition:c,path:p});
    return JSON.stringify(y)===raw?y:null;
  }catch{return null;}
}
export function mountSugarOwnExposure(root:SugarOwnLocalRoot,raw:SqlConnection,sealed:string|null){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='install'&&r.operation!=='resume'||hot.has(r.file)||!r.current())return false;
  const initial=sealed===null&&r.operation==='install'&&r.frame===0&&r.chapterImage.state.seq===0
    ?Object.freeze({frame:0,lot:null,condition:null,path:null}):parseSugarOwnExposure(sealed,r.chapterImage,r.frame);
  if(!initial)return false;
  hot.set(r.file,{image:initial,pending:null});return true;
}
function selected(r:SugarOwnLocalView){
  const s=hot.get(r.file);
  return s&&s.image.frame===r.frame&&s.image.lot===r.chapterImage.state.lot&&r.current()?s:null;
}
export function advanceSugarOwnLocalNativeFrame(root:SugarOwnLocalRoot,raw:SqlConnection,move:()=>boolean):boolean{
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='move'||!r.body)return false;
  const live=selected(r),before=readSugarOwnPlayerFoot(r.world,r.ownerId,r.body);
  if(!live||live.pending!==null||!before||r.frame>=0xffffffff||r.attemptEpoch===null||r.attemptEpoch!==r.seatRef)return false;
  const attemptEpoch=r.attemptEpoch;
  const start=r.frame,old=live.image,{file,ownerId,body,world}=r;
  if(!advanceSugarOwnResidents(root,raw,move))return false;
  const n=readSugarOwnLocalRoot(root,raw,'idle'),after=readSugarOwnPlayerFoot(world,ownerId,body);
  if(!n||n.file!==file||n.world!==world||n.body!==body||n.frame!==start+1||hot.get(file)!==live||old!==live.image||!after)return false;
  const sweep=sweepSugarOwnFeet(world,before,after);
  if(!sweep)return false;
  const j=n.chapterImage.state;
  let c=old.condition,p=old.path;
  if(c&&j.held!=='receiving'){
    let q=4,wet=c.wet;
    if(j.held==='bag'){
      q=sweep.shade?1:4;wet||=sweep.wet;
      if(p&&(!j.parked||!!j.signed))p=pathAfter(p,after);
    }else if(j.held==='north'||j.held==='south'){
      const fixture=SUGAR_ROUTES[j.held].site,actual=observeSugarOwnFoot(world,...fixture.cell);
      if(!actual||actual.t.obj!==513||actual.wet!==0||actual.roof!==(j.held==='north'?SUGAR_ROOF:0))return false;
      q=actual.roof===SUGAR_ROOF?1:4;
    }else return false;
    const spent=Math.min(SUGAR_FRESH_UNITS,c.spent+q);
    if(wet&&!c.wet||spent===SUGAR_FRESH_UNITS&&c.spent<SUGAR_FRESH_UNITS){
      const action=wet&&!c.wet?'native-wet':'native-expired';
      const ref=randomUUID();if(ref===attemptEpoch)return false;
      live.pending=Object.freeze({action,ref,attemptEpoch});
    }
    c=Object.freeze({frame:n.frame,spent,wet});
  }else if(c)c=Object.freeze({...c,frame:n.frame});
  live.image=Object.freeze({frame:n.frame,lot:old.lot,condition:c,path:p});
  return n.current();
}
export function readSugarOwnLocalExposureCommand(root:SugarOwnLocalRoot,raw:SqlConnection):
  Readonly<{status:'none'}|{status:'ready';command:SugarLocalCommand}>|null{
  const r=readSugarOwnLocalRoot(root,raw,'idle')??readSugarOwnLocalRoot(root,raw,'active');
  const s=r&&selected(r);
  return !s?null:Object.freeze(s.pending===null?{status:'none'}:{status:'ready',command:s.pending});
}
export function readSugarOwnActualExposure(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active')??readSugarOwnLocalRoot(root,raw,'idle');
  const s=r&&selected(r);
  if(!s)return null;
  const p=s.image.path, condition=s.image.condition;
  return Object.freeze({condition,pending:s.pending,out:!!p&&!p.spoiled&&p.stage==='out'&&p.index===SUGAR_ROUTES[p.route].out.length-1,
    delivery:!!p&&!p.spoiled&&p.stage==='delivery'&&p.index===SUGAR_ROUTES[p.route].delivery.length-1});
}
type ExposureCommit=Readonly<{file:SugarOwnLocalFile;before:Image;after:Image;pending:SugarLocalCommand|null}>;
export function planSugarOwnExposure(root:SugarOwnLocalRoot,raw:SqlConnection,c:SugarLocalCommand,next:SugarOwnJournal):ExposureCommit{
  const r=readSugarOwnLocalRoot(root,raw,'active'),s=r&&selected(r);
  if(!r||!s||r.operation!=='chapter'&&r.operation!=='native-exposure')return deny();
  const prior=s.image,condition=next.state.condition;
  let path=prior.path;
  if(c.action==='choose-north'||c.action==='choose-south'||c.action==='sign-dry'){
    const route=next.state.route;
    if(!route)return deny();
    path=Object.freeze({route,stage:c.action==='sign-dry'?'delivery':'out',index:0,spoiled:false});
  }else if(c.action==='withdraw-sign'||c.action==='receive')path=null;
  const after=Object.freeze({frame:r.frame,lot:next.state.lot,condition,path});
  if(parseSugarOwnExposure(JSON.stringify(after),next,r.frame)===null)return deny();
  return Object.freeze({file:r.file,before:prior,after,pending:s.pending});
}
export function publishSugarOwnExposure(root:SugarOwnLocalRoot,raw:SqlConnection,plan:ExposureCommit){
  const r=readSugarOwnLocalRoot(root,raw,'idle'),s=r&&hot.get(r.file);
  if(!r||!s||r.file!==plan.file||s.image!==plan.before||s.pending!==plan.pending||plan.after.lot!==r.chapterImage.state.lot||
    plan.after.frame!==r.frame||!r.current())return false;
  s.image=plan.after;s.pending=null;return true;
}
export function captureSugarOwnExposure(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active'),s=r&&selected(r);
  if(!r||!s||r.operation!=='capture'||s.pending!==null)return deny();
  const rawImage=JSON.stringify(s.image);
  return parseSugarOwnExposure(rawImage,r.chapterImage,r.frame)?rawImage:deny();
}
