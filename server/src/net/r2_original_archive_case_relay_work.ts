/** One private, disposable circuit. No WorldSim wiring/terrain writer. */
import { Buffer } from 'node:buffer';
import { BodyState,RADIUS_PLAYER,MASS_PLAYER } from '../../../shared/types/physics.ts';
import { WireColor } from '../../../shared/types/tile.ts';
import { SignalGraph } from '../wiring/graph.ts';
import { CASE_ORIGINALS } from '../world/chapters/kiln_archive_case_scene.ts';
import { archiveCaseRelayDryFoot,archiveCaseRelayNativeSite } from '../world/r2_archive_own_case_relay_footing.ts';
import { archiveCaseRelaySitesFor } from '../world/r2_archive_own_case_relay_layout.ts';
import {
  readArchiveCaseRelayRoot, type OriginalArchiveCaseRelayFile, type ArchiveCaseRelayRootView,
} from '../db/r2_original_archive_case_relay_private_file.ts';
import {
  archiveCaseRelayBlueCells,archiveCaseRelayCanOffer,archiveCaseRelayNextPhase,archiveCaseRelayOperations,
  parseArchiveCaseRelayGraph,type ArchiveCaseRelayGraph,type ArchiveCaseRelayPhase,type ArchiveCaseRelayProgress,
  type ArchiveCaseRelayOperation,type ArchiveCaseRelayCommand,type ArchiveCaseRelayEvidence,
} from '../quests/r2_original_archive_case_relay_story.ts';
const color=WireColor.BLUE,p=SignalGraph.prototype;
type State=Readonly<{graph:SignalGraph|null;phase:ArchiveCaseRelayPhase|null;bytes:ArchiveCaseRelayGraph|null}>;
const held=new WeakMap<OriginalArchiveCaseRelayFile,State>();
const candidates=new WeakMap<object,Readonly<{file:OriginalArchiveCaseRelayFile;previous:State;next:State;evidence:ArchiveCaseRelayEvidence}>>();
export function getOriginalArchiveCaseRelayPageText(k:'roster'|'returns'):string{
  const p=CASE_ORIGINALS[k];return [p.label,p.excerpt,p.next].join('\n');
}
const hex=(a:Uint8Array)=>Buffer.from(a).toString('hex');
const same=(a:ArchiveCaseRelayGraph|null,b:ArchiveCaseRelayGraph|null)=>JSON.stringify(a)===JSON.stringify(b);
function freezeImage(g:SignalGraph,phase:ArchiveCaseRelayPhase):ArchiveCaseRelayGraph|null{
  if(Object.getPrototypeOf(g)!==p||g.width!==10||g.height!==7||g.components.size!==0||
    g.channelManual.size!==0||g.channelBroadcast.size!==0||
    g.wireBits.length!==70||g.driveBits.length!==70||g.liveBits.length!==70)return null;
  return parseArchiveCaseRelayGraph({wire:hex(g.wireBits),drive:hex(g.driveBits),live:hex(g.liveBits),
    ends:[p.liveAt.call(g,8,1,color),p.liveAt.call(g,8,5,color)]},phase);
}
function feed(g:SignalGraph,mode:'north'|'south'|'off'){
  p.drive.call(g,1,1,color,mode==='north');p.drive.call(g,1,5,color,mode==='south');p.tick.call(g);
}
function original(connected:boolean):SignalGraph|null{
  const g=new SignalGraph(10,7);
  for(const i of archiveCaseRelayBlueCells)if(!p.addWire.call(g,i%10,Math.floor(i/10),color))return null;
  if(!connected&&!p.removeWire.call(g,4,3,color))return null;
  return g;
}
function rebuild(phase:ArchiveCaseRelayPhase|null,bytes:ArchiveCaseRelayGraph|null):State|null{
  if(!phase)return bytes===null?Object.freeze({graph:null,phase:null,bytes:null}):null;
  if(!bytes||!parseArchiveCaseRelayGraph(bytes,phase))return null;
  const g=original(bytes.wire.slice(68,70)!=='00');
  if(!g)return null;
  feed(g,phase==='coupled'||phase==='isolated'?'north':phase==='south'?'south':'off');
  const image=freezeImage(g,phase);
  return image&&same(image,bytes)?Object.freeze({graph:g,phase,bytes:image}):null;
}
function stateCurrent(st:State):boolean{
  return st.graph&&st.phase?same(freezeImage(st.graph,st.phase),st.bytes):st.graph===null&&st.phase===null&&st.bytes===null;
}
export function bindArchiveCaseRelayStoredGraph(root:object,operation:'install'|'resume',
    progress:ArchiveCaseRelayProgress,bytes:ArchiveCaseRelayGraph|null):boolean{
  const r=readArchiveCaseRelayRoot(root);
  if(!r||r.operation!==operation||r.phase!=='active'||held.has(r.file)||!r.current())return false;
  const st=rebuild(progress.trial?.phase??null,bytes);
  if(!st||!r.current())return false;
  held.set(r.file,st);return true;
}
export function archiveCaseRelayStoredGraphCurrent(file:OriginalArchiveCaseRelayFile,progress:ArchiveCaseRelayProgress,
    graph:ArchiveCaseRelayGraph|null):boolean{
  const st=held.get(file);
  return !!st&&st.phase===(progress.trial?.phase??null)&&stateCurrent(st)&&same(st.bytes,graph);
}
export function archiveCaseRelayColdGraphVerifiable(progress:ArchiveCaseRelayProgress,bytes:ArchiveCaseRelayGraph|null):boolean{
  return rebuild(progress.trial?.phase??null,bytes)!==null;
}
function body(r:ArchiveCaseRelayRootView){
  const b=r.body;
  return b&&b.id===r.ownerId&&r.world.physics.bodies.get(r.ownerId)===b&&b.state===BodyState.NORMAL&&
    b.stateTimer===0&&b.carriedBy===null&&b.carrying===null&&b.radius===RADIUS_PLAYER&&b.mass===MASS_PLAYER&&
    b.z===0&&b.vz===0&&r.frame===r.tick&&r.current()?b:null;
}
export function canOriginalArchiveCaseRelayMove(root:object,x:number,y:number):boolean{
  const r=readArchiveCaseRelayRoot(root);
  if(!r||r.operation!=='move'||r.phase!=='idle'||!Number.isFinite(x)||!Number.isFinite(y))return false;
  const b=body(r);
  if(!b||!archiveCaseRelayDryFoot(r.world,b.x,b.y,b.z))return false;
  const sx=b.x,sy=b.y,dx=x-sx,dy=y-sy,n=Math.ceil(Math.hypot(dx,dy)/(RADIUS_PLAYER/4));
  if(n<=0||Math.hypot(dx,dy)>.5)return false;
  for(let k=1;k<=n;k++)if(!archiveCaseRelayDryFoot(r.world,sx+dx*k/n,sy+dy*k/n,b.z))return false;
  return body(r)===b&&b.x===sx&&b.y===sy;
}
export function readOriginalArchiveCaseRelayOffers(root:object,progress:ArchiveCaseRelayProgress):readonly ArchiveCaseRelayOperation[]{
  const r=readArchiveCaseRelayRoot(root);
  if(!r||r.operation!=='pin'||!r.current())return Object.freeze([]);
  const b=body(r);if(!b)return Object.freeze([]);
  const {x,y,z}=b;
  const offers=archiveCaseRelayOperations.filter(op=>archiveCaseRelayCanOffer(progress,op)&&
    archiveCaseRelaySitesFor(op).some(s=>archiveCaseRelayNativeSite(r.world,s,x,y,z)));
  return body(r)===b&&b.x===x&&b.y===y&&b.z===z?Object.freeze(offers):Object.freeze([]);
}
export function stageOriginalArchiveCaseRelayWork(root:object,progress:ArchiveCaseRelayProgress,
    before:ArchiveCaseRelayGraph|null,c:ArchiveCaseRelayCommand):Readonly<{stage:object;evidence:ArchiveCaseRelayEvidence}>|null{
  const r=readArchiveCaseRelayRoot(root);
  if(!r||r.operation!=='turn'||r.phase!=='active'||r.attemptEpoch!==c.attemptEpoch||
    !archiveCaseRelayCanOffer(progress,c.op)||!archiveCaseRelayStoredGraphCurrent(r.file,progress,before))return null;
  const b=body(r),st=held.get(r.file);
  if(!b||!st)return null;
  const {x,y,z}=b;
  const site=archiveCaseRelaySitesFor(c.op).find(s=>archiveCaseRelayNativeSite(r.world,s,x,y,z));
  if(!site||z!==0||!r.current())return null;
  const phase=archiveCaseRelayNextPhase(progress,c.op);
  // Do not mutate the committed live graph. Stage against a re-proved
  // identical private graph and publish only on the known native commit.
  let g=st.graph;
  if(c.op==='relay-start'){
    g=original(true);if(!g)return null;feed(g,'north');
  }else if(c.op==='relay-isolate'||c.op==='relay-select-south'||c.op==='relay-end'||c.op==='relay-abort'){
    const clone=rebuild(st.phase,st.bytes);
    g=clone?.graph??null;if(!g)return null;
    if(c.op==='relay-isolate'){
      if(!p.removeWire.call(g,4,3,color))return null;
      p.tick.call(g);
    }else feed(g,c.op==='relay-select-south'?'south':'off');
  }
  const image=phase&&g?freezeImage(g,phase):null;
  if((phase!==null&&(!g||!image))||(phase===null&&g!==null)||!r.current()||
    body(r)!==b||b.x!==x||b.y!==y||b.z!==z||held.get(r.file)!==st||!stateCurrent(st))return null;
  const page=c.op==='read-roster'?'roster':c.op==='read-returns'?'returns':null;
  const observation=c.op==='relay-read-north'&&g?p.liveAt.call(g,8,1,color):
    c.op==='relay-read-south'&&g?p.liveAt.call(g,8,5,color):null;
  const evidence=Object.freeze({frame:r.frame,tick:r.tick,seatRef:r.seatRef,x,y,z:0 as const,site,
    originalSource:page===null?null:CASE_ORIGINALS[page].source,observation,graph:image});
  const stage=Object.freeze({});
  candidates.set(stage,Object.freeze({file:r.file,previous:st,next:Object.freeze({graph:g,phase,bytes:image}),evidence}));
  return Object.freeze({stage,evidence});
}
export function publishArchiveCaseRelayCommittedGraph(file:OriginalArchiveCaseRelayFile,stage:object,
    progress:ArchiveCaseRelayProgress,graph:ArchiveCaseRelayGraph|null):boolean{
  const p=candidates.get(stage);
  if(!p||p.file!==file||held.get(file)!==p.previous||!stateCurrent(p.previous)||
    p.next.phase!==(progress.trial?.phase??null)||!same(p.next.bytes,graph)||!stateCurrent(p.next))return false;
  candidates.delete(stage);held.set(file,p.next);return true;
}
