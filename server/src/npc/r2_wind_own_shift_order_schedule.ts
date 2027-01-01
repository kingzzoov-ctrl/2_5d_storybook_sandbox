/** Waypoint advice only for the two real installed Windpass adults. The
 * native resident movement engine walks; no teleport/logical skip occurs. */
import { windShiftActualClock,WIND_SHIFT_SITES } from '../quests/r2_original_wind_shift_order_story.ts';
import { originalWindShiftOrderLayout,WIND_SHIFT_ORDER_LAYOUT,WIND_SHIFT_ORDER_REST,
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
export function windShiftOrderResidentCell(id:WindShiftOrderNpc,x:number,y:number){
  if(!Number.isFinite(x)||!Number.isFinite(y))return false;
  const here=[Math.floor(x),Math.floor(y)] as const;
  const core=originalWindShiftOrderLayout().core[id==='r2-windpass-zhushao'?'zhu':'fei'];
  return core.some(p=>same(p,here))||id==='r2-windpass-feiyi'&&same(here,WIND_SHIFT_ORDER_LAYOUT.upper.post);
}
export function windShiftOrderResidentNext(id:WindShiftOrderNpc,frame:number,x:number,y:number):WindShiftCell|null{
  if(!windShiftOrderResidentCell(id,x,y))return null;
  const c=windShiftActualClock(frame);
  if(!c)return null;
  const here=[Math.floor(x),Math.floor(y)] as const,terminal=nextTerminal(id,c.minute);
  const fei=id==='r2-windpass-feiyi',core=originalWindShiftOrderLayout().core[fei?'fei':'zhu'];
  const spur=WIND_SHIFT_ORDER_LAYOUT.upper.post,joint=WIND_SHIFT_ORDER_LAYOUT.upper.foot;
  if(fei&&same(here,spur))return same(here,terminal)?spur:joint;
  const target=fei&&same(terminal,spur)?joint:terminal;
  if(fei&&same(here,joint)&&same(terminal,spur))return spur;
  const i=core.findIndex(p=>same(p,here)),j=core.findIndex(p=>same(p,target));
  return i<0||j<0?null:core[i+Math.sign(j-i)]??null;
}
