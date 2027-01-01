/** Waypoint advice only for the two real installed Windpass adults. The
 * native resident movement engine walks; no teleport/logical skip occurs. */
import { packTile,unpackTile } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { windShiftActualClock,WIND_SHIFT_SITES } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import { originalWindShiftOrderLayout,WIND_SHIFT_ORDER_LAYOUT,WIND_SHIFT_ORDER_REST,
  WIND_SHIFT_ORDER_SIDE,WIND_SHIFT_ORDER_HEIGHT,WIND_SHIFT_ORDER_ROAD_WORD,
  type WindShiftCell } from '../world/r2_wind_own_shift_order_layout.ts';
export type WindShiftOrderNpc=keyof typeof WIND_SHIFT_ORDER_REST;
export type WindShiftOrderDutySite=keyof typeof WIND_SHIFT_ORDER_LAYOUT;
export const WIND_SHIFT_ORDER_DUTIES=Object.freeze({...WIND_SHIFT_SITES,
  bath:Object.freeze({person:'r2-windpass-feiyi',from:990,to:1020} as const),
});
export const WIND_SHIFT_ORDER_NPCS=Object.freeze(['r2-windpass-zhushao','r2-windpass-feiyi'] as const);
export const WIND_SHIFT_ORDER_SITE_LABELS=Object.freeze({shelf:'W1',bath:'W2',lower:'W4',upper:'W5',w8:'W8'} as const);
export const WIND_SHIFT_ORDER_NAMES=Object.freeze({'r2-windpass-zhushao':'竹哨','r2-windpass-feiyi':'绯衣'} as const);
const same=(a:WindShiftCell,b:WindShiftCell)=>a[0]===b[0]&&a[1]===b[1];

export function windShiftCurrentDuty(frame:number,site:WindShiftOrderDutySite,personRef:string){
  const c=windShiftActualClock(frame),a=WIND_SHIFT_ORDER_DUTIES[site];
  if(!c||c.minute<a.from||c.minute>=a.to||!personRef.startsWith(a.person+':'))return null;
  const appointmentId=site+':'+personRef;
  return Object.freeze({...c,appointmentId,dutyRef:appointmentId+':'+c.day});
}
function nextTerminal(id:WindShiftOrderNpc,minute:number):WindShiftCell{
  if(id==='r2-windpass-zhushao'){
    if(minute>=345&&minute<480)return WIND_SHIFT_ORDER_LAYOUT.shelf.post;
    if(minute>=480&&minute<660)return WIND_SHIFT_ORDER_LAYOUT.lower.post;
  }else{
    if(minute>=975&&minute<1020)return WIND_SHIFT_ORDER_LAYOUT.bath.post;
    if(minute>=1020&&minute<1200)return WIND_SHIFT_ORDER_LAYOUT.upper.post;
    if(minute>=1200&&minute<1320)return WIND_SHIFT_ORDER_LAYOUT.w8.post;
  }
  return WIND_SHIFT_ORDER_REST[id];
}
/**
 * The old actual native move-and-attend port is a cell-point port, not the
 * player's circle/walk permission. It permits the original dry blank road
 * and the two original non-solid #403 fixtures. The imported layout and
 * exact native word check still reject rocks, all actual solid markers and
 * unsupported tiles. This is NPC movement/state only, never duty evidence.
 */
export function isOriginalWindShiftOrderResidentWalkWord(word:number|null):boolean{
  if(word===WIND_SHIFT_ORDER_ROAD_WORD)return true;
  return word!==null&&!isSolidObj(403)&&word===packTile({...unpackTile(WIND_SHIFT_ORDER_ROAD_WORD),obj:403});
}
const SIDE=WIND_SHIFT_ORDER_SIDE,HEIGHT=WIND_SHIFT_ORDER_HEIGHT;
const key=(x:number,y:number)=>y*SIDE+x;
const point=(i:number):WindShiftCell=>Object.freeze([i%SIDE,Math.floor(i/SIDE)] as const);
const adjacent=Object.freeze([[0,-1],[1,0],[0,1],[-1,0]] as const);
type Recovery=Readonly<{towardsCore:Int32Array}>;
const recoveries=new Map<WindShiftOrderNpc,Recovery>();
function recovery(id:WindShiftOrderNpc):Recovery{
  const saved=recoveries.get(id);
  if(saved)return saved;
  const layout=originalWindShiftOrderLayout(),fei=id==='r2-windpass-feiyi';
  const core=fei?[...layout.core.fei,WIND_SHIFT_ORDER_LAYOUT.upper.post]:layout.core.zhu;
  const towardsCore=new Int32Array(SIDE*HEIGHT);towardsCore.fill(-1);
  const queue:number[]=[];
  for(const p of core){
    const i=key(...p);
    if(layout.at(...p)!==WIND_SHIFT_ORDER_ROAD_WORD||towardsCore[i]!==-1)
      throw Error('Original Windpass resident route root drift');
    towardsCore[i]=i;queue.push(i);
  }
  // Deterministic finite, multi-source cardinal recovery towards the
  // original core, not a new road. Each edge is on the existing selected
  // authored native walkable graph; no cell outside that graph is marked.
  for(let q=0;q<queue.length;q++){
    const i=queue[q]!,[x,y]=point(i);
    for(const [dx,dy] of adjacent){
      const px=x+dx,py=y+dy;
      if(px<0||px>=SIDE||py<0||py>=HEIGHT)continue;
      const n=key(px,py);
      if(towardsCore[n]!==-1||!isOriginalWindShiftOrderResidentWalkWord(layout.at(px,py)))continue;
      towardsCore[n]=i;queue.push(n);
    }
  }
  const result=Object.freeze({towardsCore});
  recoveries.set(id,result);return result;
}
function connectedCell(id:WindShiftOrderNpc,x:number,y:number):number|null{
  if(!WIND_SHIFT_ORDER_NPCS.includes(id)||!Number.isFinite(x)||!Number.isFinite(y)||x<.5||y<.5||
     x>SIDE-.5||y>=HEIGHT)return null;
  const i=key(Math.floor(x),Math.floor(y)),next=recovery(id).towardsCore[i];
  return next!==undefined&&next>=0?i:null;
}
/** The native brain persists its real cell-point coordinates rounded to a
 * hundredth. If that places a stored point exactly on the right/bottom
 * edge of an original reachable dry cell, the true native route may first
 * step into that cardinal neighbor. This is not a claimed occupied dry
 * body in a wall and never a teleport or duty proof. No wall interior or
 * diagonal-only escape is accepted. */
function roundedEdge(id:WindShiftOrderNpc,x:number,y:number):number|null{
  if(!WIND_SHIFT_ORDER_NPCS.includes(id)||!Number.isFinite(x)||!Number.isFinite(y)||
     x<.5||x>SIDE-.5||y<.5||y>=HEIGHT)return null;
  const r=recovery(id).towardsCore,fx=Math.floor(x),fy=Math.floor(y);
  if(x===fx&&fx>0){const i=key(fx-1,fy),n=r[i];if(n!==undefined&&n>=0)return i;}
  if(y===fy&&fy>0){const i=key(fx,fy-1),n=r[i];if(n!==undefined&&n>=0)return i;}
  return null;
}
export function windShiftOrderResidentCell(id:WindShiftOrderNpc,x:number,y:number){
  return connectedCell(id,x,y)!==null||roundedEdge(id,x,y)!==null;
}
export function windShiftOrderResidentNext(id:WindShiftOrderNpc,frame:number,x:number,y:number):WindShiftCell|null{
  const c=windShiftActualClock(frame);
  if(!c||!WIND_SHIFT_ORDER_NPCS.includes(id))return null;
  const cell=connectedCell(id,x,y);
  if(cell===null){
    const edge=roundedEdge(id,x,y);
    return edge===null?null:point(edge);
  }
  const toward=recovery(id).towardsCore[cell]!;
  if(toward!==cell)return point(toward);
  const here=point(cell),terminal=nextTerminal(id,c.minute);
  const fei=id==='r2-windpass-feiyi',core=originalWindShiftOrderLayout().core[fei?'fei':'zhu'];
  const spur=WIND_SHIFT_ORDER_LAYOUT.upper.post,joint=WIND_SHIFT_ORDER_LAYOUT.upper.foot;
  if(fei&&same(here,spur))return same(here,terminal)?spur:joint;
  const target=fei&&same(terminal,spur)?joint:terminal;
  if(fei&&same(here,joint)&&same(terminal,spur))return spur;
  const i=core.findIndex(p=>same(p,here)),j=core.findIndex(p=>same(p,target));
  return i<0||j<0?null:core[i+Math.sign(j-i)]??null;
}
