/** Canonical selected-nine same-file image. Independent one-route records
 * cannot be inserted; this codec replays the actual cross receipt chain. */
import {Buffer} from 'node:buffer';
import {NINE_LANES,NINE_LOCATIONS,nineCounter,nineDigest,nineExact,nineLane,nineLegId,nineLocation,nineRef,nineText,
  parseNineCheckpoint,parseNineCommand,parseNineReceiptData,
  type NineCheckpoint,type NineFoot,type NineLane,type NineLegId,type NineLocation,type NineReceipt,type NineReceiptData} from './r2_nine_region_contract.ts';
export type NineFrames=Readonly<Record<NineLocation,number>>;
export type NineSections=Readonly<Record<NineLane,string>>;
export type NineImage=Readonly<{revision:number;at:NineCheckpoint;sections:NineSections;frames:NineFrames;cut:string;
  history:readonly NineReceipt[]}>;
export const NINE_IMAGE_MAX=56*1024*1024;
const maxHistory=12000;
export const nineEdges:Readonly<Record<NineLegId,readonly [NineLocation,NineLocation]>>=Object.freeze({
  'west-out':['dawn','creek'],'west-back':['creek','dawn'],
  'orchard-out':['creek','orchard'],'orchard-back':['orchard','creek'],
  'wind-out':['creek','wind'],'wind-back':['wind','creek'],
  'kiln-out':['creek','kiln'],'kiln-back':['kiln','creek'],
  'archive-out':['kiln','archive'],'archive-back':['archive','kiln'],
  'board-k':['orchard','ferry'],'land-north':['ferry','sugar'],'board-north':['sugar','ferry'],'land-k':['ferry','orchard'],
  'wind-bridge-from-w8':['wind','wind-bridge'],'wind-bridge-to-cloud':['wind-bridge','cloud'],
  'wind-bridge-from-cloud':['cloud','wind-bridge'],'wind-bridge-to-w8':['wind-bridge','wind'],
  'salt-bridge-from-k8':['kiln','salt-bridge'],'salt-bridge-to-t1':['salt-bridge','salt'],
  'salt-bridge-from-t1':['salt','salt-bridge'],'salt-bridge-to-k8':['salt-bridge','kiln'],
});
export function nineRecord<T,K extends string>(keys:readonly K[],build:(k:K)=>T):Readonly<Record<K,T>>{
  return Object.freeze(Object.fromEntries(keys.map(k=>[k,build(k)]))) as Readonly<Record<K,T>>;
}
export const sameNine=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function parseNineFoot(v:unknown):NineFoot|null{
  if(!nineExact(v,['x','y','z']))return null;
  const {x,y,z}=v;
  if(typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1024||Object.is(x,-0)||
     typeof y!=='number'||!Number.isFinite(y)||Math.abs(y)>1024||Object.is(y,-0)||
     typeof z!=='number'||!Number.isFinite(z)||Math.abs(z)>1024||Object.is(z,-0))return null;
  return Object.freeze({x,y,z});
}
const receiptKeys=['ref','op','args','at','target','frame','tick','seatRef','attemptEpoch','targetFrame','targetTick',
  'terrainEpochRef','targetTerrainEpochRef','foot','targetFoot','lane','data','crossing'] as const;
export function parseNineReceipt(v:unknown):NineReceipt|null{
  if(!nineExact(v,receiptKeys)||!nineCounter(v.frame)||!nineCounter(v.tick)||v.frame!==v.tick||
    !nineText(v.terrainEpochRef)||!(v.lane==='world'||nineLane(v.lane))||
    !(v.seatRef===null&&v.attemptEpoch===null||nineRef(v.seatRef)&&nineRef(v.attemptEpoch)))return null;
  const cmd=parseNineCommand({ref:v.ref,op:v.op,args:v.args}),at=parseNineCheckpoint(v.at),data=parseNineReceiptData(v.data);
  const foot=parseNineFoot(v.foot),target=v.target===null?null:parseNineCheckpoint(v.target),
    targetFoot=v.targetFoot===null?null:parseNineFoot(v.targetFoot);
  if(!cmd||!at||!data||!foot||v.target!==null&&!target||v.targetFoot!==null&&!targetFoot)return null;
  let crossing:Partial<Record<NineLane,NineReceiptData>>|null=null;
  if(v.crossing!==null){
    if(!v.crossing||typeof v.crossing!=='object')return null;
    const keys=Object.keys(v.crossing);
    if(!nineExact(v.crossing,keys)||!keys.every(nineLane)||keys.length>NINE_LANES.length)return null;
    crossing={};
    for(const lane of NINE_LANES)if(Object.hasOwn(v.crossing,lane)){
      const d=parseNineReceiptData(v.crossing[lane]);if(!d)return null;crossing[lane]=d;
    }
    Object.freeze(crossing);
  }
  const movement=v.lane==='world'&&(cmd.op==='move'||nineLegId(cmd.op)),actualCross=movement&&nineLegId(cmd.op);
  if(movement){
    if(!targetFoot||!nineText(v.targetTerrainEpochRef)||!nineCounter(v.targetFrame)||!nineCounter(v.targetTick)||
      v.targetFrame!==v.targetTick||!crossing||
      !nineRef(v.seatRef)||!nineRef(v.attemptEpoch))return null;
    if(actualCross){
      if(!target||!nineLegId(cmd.op)||Object.keys(cmd.args).length!==0||data.kind!=='cross')return null;
      const edge=nineEdges[cmd.op];
      if(at.region!==edge[0]||target.region!==edge[1]||target.inboundSeam!==cmd.op||target.checkpoint!==cmd.op||target.inboundRef!==cmd.ref||
        target.visit!==at.visit+1||target.writerGeneration!==at.writerGeneration+1||target.bodyRef===at.bodyRef)return null;
    }else if(target||data.kind!=='move'||v.targetTerrainEpochRef!==v.terrainEpochRef||v.targetFrame<=v.frame||
      v.targetTick<=v.tick||Object.keys(crossing).length===0)return null;
  }else{
    if(!nineLane(v.lane)||target||targetFoot||v.targetFrame!==null||v.targetTick!==null||v.targetTerrainEpochRef!==null||
      crossing!==null||!nineRef(v.attemptEpoch)||!nineRef(v.seatRef))return null;
  }
  return Object.freeze({...cmd,at,target,frame:v.frame,tick:v.tick,seatRef:v.seatRef as string|null,attemptEpoch:v.attemptEpoch as string|null,
    targetFrame:v.targetFrame as number|null,targetTick:v.targetTick as number|null,terrainEpochRef:v.terrainEpochRef,
    targetTerrainEpochRef:v.targetTerrainEpochRef as string|null,foot,targetFoot,lane:v.lane,data,crossing});
}
export function parseNineFrames(v:unknown):NineFrames|null{
  if(!nineExact(v,NINE_LOCATIONS)||!NINE_LOCATIONS.every(r=>nineCounter(v[r])))return null;
  return nineRecord(NINE_LOCATIONS,r=>v[r] as number);
}
export function parseNineImage(raw:unknown,epochRefs:Readonly<Record<NineLocation,string>>):NineImage|null{
  try{
    if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>NINE_IMAGE_MAX)return null;
    const q:unknown=JSON.parse(raw);
    if(!nineExact(q,['revision','at','sections','frames','cut','history'])||!nineCounter(q.revision)||
      !nineExact(q.sections,NINE_LANES)||!NINE_LANES.every(l=>typeof (q.sections as Record<string,unknown>)[l]==='string'&&
        ((q.sections as Record<string,unknown>)[l] as string).length<=2_500_000)||
      typeof q.cut!=='string'||!q.cut||Buffer.byteLength(q.cut,'utf8')>24*1024*1024||
      !Array.isArray(q.history)||q.history.length>maxHistory||q.history.length>q.revision)return null;
    const at=parseNineCheckpoint(q.at),frames=parseNineFrames(q.frames);
    if(!at||!frames||at.writerGeneration!==at.visit)return null;
    const sections=nineRecord(NINE_LANES,l=>(q.sections as Record<string,string>)[l]);
    const byRef=new Set<string>(),bodies=new Set<string>(),history:NineReceipt[]=[],seenFrames=new Map<NineLocation,number>();
    let active:NineCheckpoint|null=null;
    for(const item of q.history){
      const r=parseNineReceipt(item);
      if(!r||byRef.has(r.ref)||r.at.writerGeneration!==r.at.visit)return null;
      if(!active){
        if(r.at.visit!==0)return null;
        active=r.at;bodies.add(active.bodyRef);
      }
      if(!sameNine(r.at,active)||r.terrainEpochRef!==epochRefs[active.region]||
        r.frame>frames[active.region]||r.frame<(seenFrames.get(active.region)??0))return null;
      seenFrames.set(active.region,r.frame);
      if(r.target){
        if(bodies.has(r.target.bodyRef)||r.targetTerrainEpochRef!==epochRefs[r.target.region]||
          r.targetFrame===null||r.targetFrame>frames[r.target.region]||r.targetFrame<(seenFrames.get(r.target.region)??0))return null;
        bodies.add(r.target.bodyRef);seenFrames.set(r.target.region,r.targetFrame);active=r.target;
      }else if(r.targetFoot){
        if(r.targetFrame===null||r.targetFrame>frames[active.region])return null;
        seenFrames.set(active.region,r.targetFrame);
      }
      byRef.add(r.ref);history.push(r);
    }
    if(active?!sameNine(active,at):at.visit!==0)return null;
    const parsed=Object.freeze({revision:q.revision,at,sections,frames,cut:q.cut,history:Object.freeze(history)});
    return JSON.stringify(parsed)===raw?parsed:null;
  }catch{return null;}
}
export function nineHashTextLooksBound(v:unknown):v is string{return nineDigest(v);}
