/** View-only drawing for the separately selected original court. Never
 * predicts hits, phase transitions, movement, loot, expiry, or XP. */
import { ORDINARY_MEADOW_BOBO_P1,ORDINARY_MEADOW_BOBO_P1_SHOWN_INNER,ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER } from '../../shared/content/ordinary_meadow_bobo_first_ring.ts';
import { TICK_HZ } from '../../shared/types/physics.ts';
import { exactGrowthObject,isGrowthRef } from '../../shared/types/v1_original_meadow_bobo.ts';

type Position=Readonly<{x:number;y:number;z:number}>;
type Part=Readonly<Position&{slot:number;hp:number;maxHp:number}>;
type Warning=Readonly<{
  kind:'RING'|'SECTOR';cx:number;cy:number;radius:number;innerRadius:number;
  centerDeg:number;halfDeg:number;z:number;zTolerance:number;openedFrame:number;dueFrame:number
}>;
type Battle=Readonly<Position&{attemptId:string;frame:number;revision:number;phase:0|1|2;hp:number;maxHp:number;
  splitUntil:number|null;mergedHp:number|null;owner:Position|null;parts:readonly Part[];warning:Warning|null;
  exit:Readonly<{reason:'walked-out'|'respawned';frame:number}>|null
}>;
export type PrivateBoboBattleState=Readonly<{battle:Battle|null}>;
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const tick=(v:unknown):v is number=>number(v)&&Number.isSafeInteger(v)&&v>=0;
const positive=(v:unknown):v is number=>number(v)&&v>0;
const position=(v:Record<string,unknown>):Position|null=>
  number(v.x)&&v.x>=0&&v.x<=512&&number(v.y)&&v.y>=0&&v.y<=512&&number(v.z)?
    Object.freeze({x:v.x,y:v.y,z:v.z}):null;
function warning(v:unknown,frame:number):Warning|null{
  if(!exactGrowthObject(v,['geometry','openedFrame','dueFrame'])||!tick(v.openedFrame)||!tick(v.dueFrame)||
     v.openedFrame>frame||v.dueFrame<frame||v.dueFrame<=v.openedFrame)return null;
  const g=v.geometry;
  if(!exactGrowthObject(g,['kind','cx','cy','radius','innerRadius','centerDeg','halfDeg','halfLen','halfWidth','spinDegPerSec','z','zTolerance','warnSec'])||
     !number(g.cx)||!number(g.cy)||!positive(g.radius)||!number(g.innerRadius)||g.innerRadius<0||g.innerRadius>=g.radius||
     !number(g.z)||!number(g.zTolerance)||g.zTolerance<0||!number(g.halfDeg)||!number(g.centerDeg))return null;
  if(g.kind==='RING'&&(g.cx!==ORDINARY_MEADOW_BOBO_P1.x||g.cy!==ORDINARY_MEADOW_BOBO_P1.y||
     g.innerRadius!==ORDINARY_MEADOW_BOBO_P1.rawInner||g.radius!==ORDINARY_MEADOW_BOBO_P1.rawOuter))return null;
  if(g.kind==='SECTOR'&&(g.halfDeg<=0||g.halfDeg>=180))return null;
  return g.kind==='RING'||g.kind==='SECTOR'?Object.freeze({kind:g.kind,cx:g.cx,cy:g.cy,radius:g.radius,
    innerRadius:g.innerRadius,centerDeg:g.centerDeg,halfDeg:g.halfDeg,z:g.z,zTolerance:g.zTolerance,
    openedFrame:v.openedFrame,dueFrame:v.dueFrame}):null;
}
export function readPrivateBoboBattleState(input:unknown):PrivateBoboBattleState|null{
  if(!exactGrowthObject(input,['battle']))return null;
  if(input.battle===null)return Object.freeze({battle:null});
  const a=input.battle;
  if(!exactGrowthObject(a,['attemptId','frame','revision','phase','hp','maxHp','x','y','z','splitUntil','mergedHp','exit','parts','warning','owner'])||
    !isGrowthRef(a.attemptId)||!tick(a.frame)||!tick(a.revision)||(a.phase!==0&&a.phase!==1&&a.phase!==2)||
    !number(a.hp)||a.hp<0||!positive(a.maxHp)||a.hp>a.maxHp||a.splitUntil!==null&&!tick(a.splitUntil)||
    a.mergedHp!==null&&(!number(a.mergedHp)||a.mergedHp<0)||!Array.isArray(a.parts)||a.parts.length>6)return null;
  const spot=position(a),owner=a.owner===null?null:exactGrowthObject(a.owner,['x','y','z'])?position(a.owner):null;
  const hazard=a.warning===null?null:warning(a.warning,a.frame);
  if(!spot||a.owner!==null&&!owner||a.warning!==null&&!hazard)return null;
  const er=a.exit,exit=er===null?null:exactGrowthObject(er,['reason','frame'])&&
    (er.reason==='walked-out'||er.reason==='respawned')&&tick(er.frame)&&er.frame<=a.frame?
      Object.freeze({reason:er.reason,frame:er.frame}):null;
  if(er!==null&&!exit)return null;
  const parts:Part[]=[],seen=new Set<number>();
  for(const p of a.parts){
    if(!exactGrowthObject(p,['slot','x','y','z','hp','maxHp'])||!tick(p.slot)||p.slot>5||seen.has(p.slot)||
       !number(p.hp)||p.hp<0||!positive(p.maxHp)||p.hp>p.maxHp)return null;
    const here=position(p);if(!here)return null;
    seen.add(p.slot);parts.push(Object.freeze({...here,slot:p.slot,hp:p.hp,maxHp:p.maxHp}));
  }
  return Object.freeze({battle:Object.freeze({...spot,attemptId:a.attemptId,frame:a.frame,revision:a.revision,
    phase:a.phase,hp:a.hp,maxHp:a.maxHp,splitUntil:a.splitUntil,mergedHp:a.mergedHp,exit,
    parts:Object.freeze(parts),warning:hazard,owner})});
}
export function privateBoboIsActive(state:PrivateBoboBattleState|null):boolean{
  const b=state?.battle;return !!b&&b.hp>0;
}
const seconds=(n:number)=>(Math.max(0,n)/TICK_HZ).toFixed(1)+'秒';
const shown=(n:number)=>Number(n.toFixed(1));
const SVG='http://www.w3.org/2000/svg';
type At=Readonly<{x:number;y:number}>;
function arc(cx:number,cy:number,r:number,a:number):At{
  const rad=Math.PI/180*a;
  return {x:cx+Math.cos(rad)*r,y:cy+Math.sin(rad)*r};
}
export function paintPrivateBoboBattle(caption:HTMLElement,canvas:SVGSVGElement,state:PrivateBoboBattleState|null):void{
  const b=state?.battle;
  canvas.replaceChildren();canvas.style.display=!b?'none':'block';
  if(!b){caption.textContent=state?'当前没有本人活跃战场。':'草甸战场待核。';return;}
  const now=b.frame,parts=b.parts.filter(p=>p.hp>0);
  const phase=b.phase===0?'一相：原环击':b.phase===1?'二相：分裂和合体':'三相：固定扇面';
  const px=b.x-12,py=b.y-9;
  canvas.setAttribute('viewBox',[px,py,24,18].join(' '));
  const d=canvas.ownerDocument;
  function style(node:SVGElement,props:Record<string,string|number>){
    for(const [name,value] of Object.entries(props))node.setAttribute(name,String(value));canvas.append(node);
  }
  const field=d.createElementNS(SVG,'rect'); style(field,{x:px,y:py,width:24,height:18,rx:.6,fill:'#172425'});
  const w=b.warning;
  if(w?.kind==='RING'){
    const inner=ORDINARY_MEADOW_BOBO_P1_SHOWN_INNER,outer=ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER;
    style(d.createElementNS(SVG,'circle'),{cx:w.cx,cy:w.cy,r:(outer+inner)/2,'stroke-width':outer-inner,
      fill:'none',stroke:'#f38d61','stroke-opacity':.76});
  }else if(w?.kind==='SECTOR'){
    const a=arc(w.cx,w.cy,w.radius,w.centerDeg-w.halfDeg),z=arc(w.cx,w.cy,w.radius,w.centerDeg+w.halfDeg);
    style(d.createElementNS(SVG,'path'),{d:'M '+w.cx+' '+w.cy+' L '+a.x+' '+a.y+' A '+w.radius+' '+w.radius+
      ' 0 '+(w.halfDeg>90?'1':'0')+' 1 '+z.x+' '+z.y+' Z',fill:'#f38d61','fill-opacity':.62,stroke:'#fbd4ad','stroke-width':.07});
  }
  function marker(p:At,color:string,r:number,label:string){
    style(d.createElementNS(SVG,'circle'),{cx:p.x,cy:p.y,r,fill:color,stroke:'#fff','stroke-width':.08});
    const note=d.createElementNS(SVG,'text');note.textContent=label;
    style(note,{x:p.x+.35,y:p.y-.4,fill:'#fff','font-size':.65,'paint-order':'stroke',stroke:'#172425','stroke-width':.12});
  }
  if(b.hp>0)marker(b,'#c26394',.38,'波波');
  for(const p of parts)marker(p,'#81d3a4',.29,String(p.slot+1));
  if(b.owner)marker(b.owner,'#fbe580',.32,'本人');
  const still=b.exit?(b.exit.reason==='walked-out'?'已真出圈':'原复活已确认')+'，请选择交结，原祭品不返。':
    b.hp===0?'本体零血，正式战果以原回执与脚边实物为准。':
    '波波 '+shown(b.hp)+'/'+shown(b.maxHp)+' · '+phase+
    (b.splitUntil===null?'':' · 合体检查余 '+seconds(b.splitUntil-now))+
    (b.mergedHp===null?'':' · 已合并剩余 '+shown(b.mergedHp)+' HP');
  const bodies=parts.length?' · '+parts.map(p=>'团'+(p.slot+1)+' '+shown(p.hp)+'/'+shown(p.maxHp)).join(' / '):'';
  const hazard=w?' · '+(w.kind==='RING'?'原环警':'原固定扇警')+' '+seconds(w.dueFrame-now)+
    '（中心 '+shown(w.cx)+'，'+shown(w.cy)+'；高度 '+w.z+'±'+w.zTolerance+'）':'';
  const actor=b.owner?' · 本人 '+shown(b.owner.x)+'，'+shown(b.owner.y)+'，高 '+shown(b.owner.z):'';
  caption.textContent=still+bodies+hazard+actor;
}
