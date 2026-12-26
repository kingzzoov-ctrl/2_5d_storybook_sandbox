import { isSolidObj } from '../../../shared/world/passable.ts';
import type { FormalOriginalFileProof,SqlConnection } from '../db/driver.sqlite.ts';
import { openCreekWorkshopSupply,type CreekSupplyProduct,type CreekWorkSite,type CreekSupplyScope,type OriginalFormalCreekWorkshopTurn } from '../db/r2_creek_workshop_supply.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP } from '../world/chapters/creek_bay_hydraulics.ts';
import { CREEK_SUPPLY_VERSION,CREEK_SUPPLY_BENCH,CREEK_SUPPLY_SITES,isCreekWorkFloor,planCreekSupplySites } from '../world/chapters/creek_bay_supply_sites.ts';
import { losBlocked } from '../world/vision.ts';
import type { WorldSim } from './world_sim.ts';

type Domain=CreekSupplyScope&{
  readonly regionKey:'creek-bay';readonly worldNamespace:'storybook-r2';
  readonly contentRevision:'r2-region-content-set@1';readonly supplyVersion:typeof CREEK_SUPPLY_VERSION;
};
type World=Pick<WorldSim,'playerPosition'|'grid'|'fluid'>;
type Room={domain:Domain;world:World};
export interface CreekWorkshopSupplyHost<Session>{
  room():Room|null;
  save():Domain|null;
  /** Authenticated member and actual tool or approved active public loan; never a client-reported item ID. */
  actorOf(session:Session):{actorId:string;canCutPine:boolean}|null;
  /** Only the explicitly selected original formal runtime uses this turn.
   * The original personal work pockets remain separate from ordinary bags. */
  originalFormal?:Readonly<{file:FormalOriginalFileProof;
    pin(session:Session,actorId:string,needAxe:boolean):OriginalFormalCreekWorkshopTurn|null}>;
}
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(x);
const valid=(d:Domain|null):d is Domain=>!!d&&d.regionKey==='creek-bay'&&d.worldNamespace==='storybook-r2'&&
  d.contentRevision==='r2-region-content-set@1'&&d.mapVersion===MAP&&d.supplyVersion===CREEK_SUPPLY_VERSION&&id(d.worldSaveId)&&id(d.saveEpoch);

export function bindCreekWorkshopSupply<S>(db:SqlConnection,host:CreekWorkshopSupplyHost<S>){
  const initial=host.room(), saved=host.save();
  if(!initial||!valid(initial.domain)||!valid(saved))return deny('workshop-host-not-ready');
  const w=initial.world,{worldSaveId,saveEpoch,mapVersion}=initial.domain;
  const match=(d:Domain|null)=>valid(d)&&d.worldSaveId===worldSaveId&&d.saveEpoch===saveEpoch&&d.mapVersion===mapVersion;
  const current=()=>{
    const r=host.room();return r&&r.world===w&&match(r.domain)&&match(host.save())?r:null;
  };
  const dry=(x:number,y:number)=>w.fluid.amountAt(x,y)===0&&isCreekWorkFloor(w.grid.fieldsAt(x,y));
  const obj=(x:number,y:number)=>w.grid.objIdAt(x,y);
  if(!current()||obj(...CREEK_SUPPLY_BENCH.at)!==502||!planCreekSupplySites(MAP,(x,y)=>w.grid.fieldsAt(x,y)))
    return deny('missing-verified-workshop-overlay');
  const formal=host.originalFormal,actualTurns=new WeakSet<OriginalFormalCreekWorkshopTurn>(),
    ledger=openCreekWorkshopSupply(db,{worldSaveId,saveEpoch,mapVersion},formal?
      Object.freeze({file:formal.file,owns:(turn:OriginalFormalCreekWorkshopTurn)=>actualTurns.has(turn)}):undefined);
  function actor(s:S){
    if(!current()||obj(...CREEK_SUPPLY_BENCH.at)!==502||!dry(...CREEK_SUPPLY_BENCH.at))return null;
    const a=host.actorOf(s);return a&&id(a.actorId)?a:null;
  }
  function present(a:string,[x,y]:readonly[number,number],expected:number){
    const p=w.playerPosition(a);
    if(!p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y)||!dry(x,y)||obj(x,y)!==expected)return false;
    const u=Math.floor(p.x),v=Math.floor(p.y);
    return dry(u,v)&&obj(u,v)===0&&Math.hypot(p.x-x-.5,p.y-y-.5)<=2.5&&
      !losBlocked(p.x,p.y,x+.5,y+.5,(cx,cy)=>(cx!==x||cy!==y)&&(!dry(cx,cy)||isSolidObj(obj(cx,cy))));
  }
  /** Keep the original worksite/range/LOS unchanged. Recheck that very
   * actual dry site and same native body before and inside the true root,
   * then after COMMIT. Only the admitted formal runtime gives the phase pin. */
  function originalTurn(s:S,actorId:string,point:readonly[number,number],expected:number,needAxe:boolean){
    if(!formal)return null;
    const pin=formal.pin(s,actorId,needAxe);
    if(!pin||pin.actorId!==actorId)return null;
    const current=(active:boolean)=>pin.current(active)&&present(actorId,point,expected)&&pin.current(active);
    return current(false)?Object.freeze({actorId,current,holdUnconfirmed:()=>pin.holdUnconfirmed()}):null;
  }
  function inOriginalTurn<T>(turn:OriginalFormalCreekWorkshopTurn,action:()=>T):T{
    // Only this actually admitted command can supply the private turn to
    // its selected ledger; never trust a shape handed to an authority view.
    actualTurns.add(turn);try{return action();}finally{actualTurns.delete(turn);}
  }
  return Object.freeze({
    status:'workshop-bound' as const,
    /** In-process assembly only. Never put this member on a player action registry. */
    authority:ledger,
    actions:Object.freeze({
      read(s:S){const a=actor(s);return a&&w.playerPosition(a.actorId)?{
        status:'workshop-source-view' as const,version:CREEK_SUPPLY_VERSION,...ledger.read(a.actorId),
      }:deny('workshop-closed');},
      gather(s:S,site:CreekWorkSite,request:string){
        const a=actor(s), def=Object.hasOwn(CREEK_SUPPLY_SITES,site)?CREEK_SUPPLY_SITES[site]:null;
        if(!a||!def||!present(a.actorId,def.at,0))return deny('need-own-dry-gather-pocket');
        if(def.itemId===101&&!a.canCutPine)return deny('need-owned-or-borrowed-axe');
        if(formal){
          const turn=originalTurn(s,a.actorId,def.at,0,def.itemId===101);
          return turn?inOriginalTurn(turn,()=>ledger.gather(a.actorId,site,request,turn)):deny('need-own-dry-gather-pocket');
        }
        return ledger.gather(a.actorId,site,request);
      },
      craft(s:S,out:CreekSupplyProduct,request:string){
        const a=actor(s);if(!a||!present(a.actorId,CREEK_SUPPLY_BENCH.at,502))return deny('need-own-workbench');
        if(formal){
          const turn=originalTurn(s,a.actorId,CREEK_SUPPLY_BENCH.at,502,false);
          return turn?inOriginalTurn(turn,()=>ledger.craft(a.actorId,out,request,turn)):deny('need-own-workbench');
        }
        return ledger.craft(a.actorId,out,request);
      },
    }),
  });
}
