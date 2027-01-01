/** Native ordinal projection of selected boss loot, separated from the
 * original hunt-one-item identities but on the same actual V6 array. */
import { boboLootCut,boboLootIdentity,type BoboLootCut,type BoboLootIdentity } from './original_ordinary_meadow_bobo.ts';

type Stack={readonly id:number;readonly itemId?:number;readonly x:number;readonly y:number;count:number};
type Row=Readonly<{identity:BoboLootIdentity;stack:Stack}>;
const match=(s:Stack,i:BoboLootIdentity)=>s.id===i.itemId&&s.itemId===i.itemId&&s.x===i.x&&s.y===i.y;
const same=(a:BoboLootIdentity,b:BoboLootIdentity)=>a.ref===b.ref&&a.attemptId===b.attemptId&&a.itemId===b.itemId&&
  a.x===b.x&&a.y===b.y&&a.originalCount===b.originalCount;
export class OriginalBoboLootRows {
  private readonly rows=new Map<string,Row|null>();
  private readonly gone=new Map<string,BoboLootIdentity>();
  private readonly ground:Stack[];constructor(ground:Stack[]){this.ground=ground;}
  ownsStack(stack:Stack):boolean{
    for(const row of this.rows.values())if(row?.stack===stack)return true;
    return false;
  }
  canAppend():boolean{return this.rows.size<=4092;}
  append(prior:readonly Stack[],drops:readonly BoboLootIdentity[]):boolean{
    if(!this.canAppend()||drops.length!==3||this.ground.length!==prior.length+3||
      prior.some((s,i)=>this.ground[i]!==s))return false;
    const picked=new Set<string>(),objects=new Set<Stack>(prior),entries:Row[]=[];
    for(let i=0;i<drops.length;i++){
      const d=drops[i]!,s=this.ground[prior.length+i];
      if(!boboLootIdentity(d)||!s||picked.has(d.ref)||this.rows.has(d.ref)||objects.has(s)||
         !match(s,d)||s.count!==d.originalCount)return false;
      picked.add(d.ref);objects.add(s);entries.push(Object.freeze({identity:d,stack:s}));
    }
    for(const e of entries)this.rows.set(e.identity.ref,e);
    return true;
  }
  rollbackAppend(prior:readonly Stack[],drops:readonly BoboLootIdentity[]):boolean{
    if(prior.some((s,i)=>this.ground[i]!==s)||this.ground.length!==prior.length+drops.length)return false;
    for(let i=0;i<drops.length;i++){
      const d=drops[i]!,r=this.rows.get(d.ref);
      if(!r||!same(r.identity,d)||r.stack!==this.ground[prior.length+i]||r.stack.count!==d.originalCount)return false;
    }
    for(const d of drops)this.rows.delete(d.ref);
    this.ground.splice(prior.length);
    return this.ground.length===prior.length&&prior.every((s,i)=>this.ground[i]===s);
  }
  capture():BoboLootCut|null{
    const out:Array<BoboLootCut[number]>=[],seen=new Set<number>();
    for(const [ref,r] of this.rows){
      if(r===null){
        const identity=this.gone.get(ref);
        if(!identity)return null;
        out.push(Object.freeze({identity,index:null,remaining:0}));continue;
      }
      const {stack:s,identity}=r,i=this.ground.indexOf(s);
      if(!match(s,identity)||!Number.isSafeInteger(s.count)||s.count<0||s.count>identity.originalCount)return null;
      if(s.count===0){
        if(i!==-1)return null;
        out.push(Object.freeze({identity,index:null,remaining:0}));
      }else{
        if(i<0||this.ground.lastIndexOf(s)!==i||seen.has(i))return null;
        seen.add(i);out.push(Object.freeze({identity,index:i,remaining:s.count}));
      }
    }
    out.sort((a,b)=>a.identity.ref===b.identity.ref?0:a.identity.ref<b.identity.ref?-1:1);
    return boboLootCut(out)?Object.freeze(out):null;
  }
  restore(cut:BoboLootCut):boolean{
    if(this.rows.size!==0||!boboLootCut(cut))return false;
    const candidate:Array<Readonly<[string,Row|null,BoboLootIdentity]>>=[];
    for(const {identity,index,remaining} of cut){
      const id=identity.ref;
      if(index===null)candidate.push([id,null,identity]);
      else{
        const stack=this.ground[index];
        if(!stack||!match(stack,identity)||stack.count!==remaining||
          this.ground.indexOf(stack)!==index||this.ground.lastIndexOf(stack)!==index)return false;
        candidate.push([id,Object.freeze({identity,stack}),identity]);
      }
    }
    for(const [id,r,d] of candidate){this.rows.set(id,r);if(r===null)this.gone.set(id,d);}
    return JSON.stringify(this.capture())===JSON.stringify(cut);
  }
  pick(identity:BoboLootIdentity){
    if(!boboLootIdentity(identity))return null;
    const r=this.rows.get(identity.ref);
    if(!r||!same(identity,r.identity))return null;
    const {stack:s}=r,i=this.ground.indexOf(s),count=s.count;
    if(i<0||this.ground.lastIndexOf(s)!==i||!match(s,identity)||!Number.isSafeInteger(count)||
      count<1||count>identity.originalCount)return null;
    let moved=false,undone=false;
    const prior=()=>this.rows.get(identity.ref)===r&&this.ground[i]===s&&this.ground.lastIndexOf(s)===i&&
      match(s,identity)&&s.count===count;
    const after=()=>moved&&!undone&&this.rows.get(identity.ref)===r&&match(s,identity)&&s.count===count-1&&
      (count===1?this.ground.indexOf(s)===-1:this.ground[i]===s&&this.ground.lastIndexOf(s)===i);
    return Object.freeze({count,x:s.x,y:s.y,after,
      take:()=>{
        if(moved||undone||!prior())return false;
        moved=true;s.count--;
        if(s.count===0)this.ground.splice(i,1);
        return after();
      },
      rollback:()=>{
        if(undone||!moved)return prior();
        if(!after())return false;
        s.count=count;if(count===1)this.ground.splice(i,0,s);
        undone=true;return prior();
      },
    });
  }
}
