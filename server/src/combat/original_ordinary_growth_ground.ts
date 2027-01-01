/** Internal projection of the selected original WorldSim's one old mobGround
 * array. An original kill is tagged by the exact newly appended JS rows;
 * unrelated rows at the same point are not eligible substitutes. The cold
 * image is an ordinal map of one exact native V6 cut, not a new inventory. */
import {
  growthDropIdentity,growthDropItem,type GrowthDropIdentity,type GrowthNativePhase,
} from './original_ordinary_growth_combat.ts';

type RealStack={readonly id:number;readonly itemId?:number;readonly x:number;readonly y:number;count:number};
export type GrowthGroundObservation='present'|'gone'|'unknown';
export type GrowthGroundIndex = Readonly<{identity:GrowthDropIdentity;index:number|null}>;
export type GrowthGroundCut = readonly GrowthGroundIndex[];
export type GrowthGroundStaging=Readonly<{
  identity:GrowthDropIdentity;
  observe(phase?:GrowthNativePhase):GrowthGroundObservation;
  stageTake():boolean;
  after(phase:GrowthNativePhase):boolean;
  rollback():boolean;
}>;
type Fixed=Readonly<{identity:GrowthDropIdentity;stack:RealStack|null}>;
const index=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&!Object.is(n,-0);
const plain=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const sameIdentity=(a:GrowthDropIdentity,b:GrowthDropIdentity)=>a.ref===b.ref&&a.lifeRef===b.lifeRef&&
  a.itemId===b.itemId&&a.x===b.x&&a.y===b.y;
const stackWord=(s:RealStack|null,i:GrowthDropIdentity,count:number)=>s!==null&&plain(s)&&s.id===i.itemId&&
  s.itemId===i.itemId&&s.x===i.x&&s.y===i.y&&s.count===count;
// Larger archives must be inspected in a new closed scope, never silently forget a ref.
const MAX_GROUND_REFS=4096;
export class OriginalGrowthGroundRows {
  private readonly rows=new Map<string,Fixed>();
  private readonly actual:RealStack[];
  constructor(actual:RealStack[]){this.actual=actual;}
  observe(ref:string):GrowthGroundObservation{
    const row=this.rows.get(ref);
    if(!row)return 'unknown';
    const s=row.stack,i=row.identity;
    if(!s)return 'gone';
    let present=0;
    for(const item of this.actual)if(item===s)present++;
    if(present===1&&stackWord(s,i,1))return 'present';
    if(present===0&&stackWord(s,i,0))return 'gone';
    return 'unknown';
  }
  stockForPickup(identity:GrowthDropIdentity):RealStack|null{
    const r=this.rows.get(identity.ref);
    return r&&sameIdentity(r.identity,identity)&&this.observe(identity.ref)==='present'?r.stack:null;
  }
  identity(ref:string):GrowthDropIdentity|null{return this.rows.get(ref)?.identity??null;}
  canIndexKill():boolean{return this.rows.size<=MAX_GROUND_REFS-3;}
  /** Call only from WorldSim immediately after its real loop of old dropItem
   * calls; before is the old prefix and additions are exact returned indices. */
  stageAppend(before:readonly RealStack[],identities:readonly GrowthDropIdentity[]):boolean{
    if(identities.length!==3||!this.canIndexKill()||this.actual.length!==before.length+3||
      before.some((s,i)=>this.actual[i]!==s))return false;
    const seen=new Set<RealStack>(before);
    const refs=new Set<string>();
    const all=identities.map((d,i)=>({d,s:this.actual[before.length+i]}));
    if(!all.every(({d,s})=>{
      if(!s||!growthDropIdentity(d)||!growthDropItem(d.itemId)||!stackWord(s,d,1)||seen.has(s)||
        refs.has(d.ref)||this.rows.has(d.ref))return false;
      seen.add(s);refs.add(d.ref);return true;
    }))return false;
    for(const {d,s} of all)this.rows.set(d.ref,Object.freeze({identity:Object.freeze({...d}),stack:s!}));
    return true;
  }
  rollbackAppend(identities:readonly GrowthDropIdentity[],length:number):boolean{
    if(this.actual.length!==length+identities.length||identities.some((d,i)=>{
      const r=this.rows.get(d.ref);
      return !r||!sameIdentity(r.identity,d)||r.stack!==this.actual[length+i]||this.observe(d.ref)!=='present';
    }))return false;
    for(const d of identities)this.rows.delete(d.ref);
    this.actual.length=length;
    return true;
  }
  capture():GrowthGroundCut|null{
    const out:GrowthGroundIndex[]=[];
    for(const r of this.rows.values()){
      const at=this.observe(r.identity.ref);
      if(at==='unknown')return null;
      const i=at==='present'?this.actual.indexOf(r.stack!):null;
      if(i!==null&&i<0)return null;
      out.push(Object.freeze({identity:r.identity,index:i}));
    }
    return Object.freeze(out);
  }
  // The caller must independently prove the actual installed World, exact
  // durable V6 drops_json before/after authentication, and the same file.
  // Reconstruction uses an original V6 ordinal, not equal-looking coords.
  restore(cut:unknown):boolean{
    if(this.rows.size!==0||!Array.isArray(cut)||Object.getPrototypeOf(cut)!==Array.prototype||
      cut.length>MAX_GROUND_REFS||Reflect.ownKeys(cut).length!==cut.length+1)return false;
    const found=new Set<number>(),refs=new Set<string>(),staged:Fixed[]=[];
    for(let i=0;i<cut.length;i++){
      const row=Object.getOwnPropertyDescriptor(cut,i)?.value;
      if(!plain(row)||Reflect.ownKeys(row).length!==2||!Object.hasOwn(row,'identity')||
        !Object.hasOwn(row,'index')||!growthDropIdentity(row.identity)||refs.has(row.identity.ref))return false;
      refs.add(row.identity.ref);
      const n=row.index;
      if(n===null){staged.push({identity:Object.freeze({...row.identity}),stack:null});continue;}
      if(!index(n)||n>=this.actual.length||found.has(n))return false;
      const item=this.actual[n]!;
      if(!stackWord(item,row.identity,1)||this.actual.indexOf(item)!==n||this.actual.lastIndexOf(item)!==n)return false;
      found.add(n);staged.push({identity:Object.freeze({...row.identity}),stack:item});
    }
    for(const r of staged)this.rows.set(r.identity.ref,Object.freeze(r));
    return true;
  }
}
