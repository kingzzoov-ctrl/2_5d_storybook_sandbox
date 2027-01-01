/** One private, disposable circuit. No WorldSim wiring/terrain writer. */
import { Buffer } from 'node:buffer';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { pinDawnCreekKilnArchiveLocalAction } from '../sim/r2_dawn_creek_kiln_archive_native.ts';
import { WireColor } from '../../../shared/types/tile.ts';
import { SignalGraph } from '../wiring/graph.ts';
import { CASE_ORIGINALS } from '../world/chapters/kiln_archive_case_scene.ts';
import { archiveCaseRelayNativeSite } from '../world/r2_archive_own_case_relay_footing.ts';
import { archiveCaseRelaySites,archiveCaseRelaySitesFor } from '../world/r2_archive_own_case_relay_layout.ts';
import {readDawnCreekKilnArchiveRoot,type DawnCreekKilnArchiveRoot} from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import {
  archiveCaseRelayBlueCells,archiveCaseRelayCanOffer,archiveCaseRelayNextPhase,archiveCaseRelayOperations,
  parseArchiveCaseRelayGraph,type ArchiveCaseRelayGraph,type ArchiveCaseRelayPhase,type ArchiveCaseRelayProgress,
  type ArchiveCaseRelayOperation,type ArchiveCaseRelayCommand,type ArchiveCaseRelayEvidence,
} from '../quests/r2_original_archive_case_relay_story.ts';
const color=WireColor.BLUE,p=SignalGraph.prototype;
type State=Readonly<{graph:SignalGraph|null;phase:ArchiveCaseRelayPhase|null;bytes:ArchiveCaseRelayGraph|null}>;
const held=new WeakMap<WorldSim,State>();
const candidates=new WeakMap<object,Readonly<{world:WorldSim;previous:State;next:State;evidence:ArchiveCaseRelayEvidence}>>();
export function dckaArchivePageText(k:'roster'|'returns'):string{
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
export function bindDckaArchiveGraph(root:DawnCreekKilnArchiveRoot,raw:SqlConnection,op:'install'|'resume'):boolean{
  const r=readDawnCreekKilnArchiveRoot(root,raw,'active'),room=r?.rooms.archive;
  if(!r||!room||r.operation!==op||!r.current()||held.has(room.world))return false;
  const j=r.business.archive,st=rebuild(j.progress.trial?.phase??null,j.graph);
  if(!st||!r.current())return false;
  held.set(room.world,st);return true;
}
export function dckaArchiveGraphCurrent(world:WorldSim,progress:ArchiveCaseRelayProgress,graph:ArchiveCaseRelayGraph|null):boolean{
  const st=held.get(world);
  return !!st&&st.phase===(progress.trial?.phase??null)&&stateCurrent(st)&&same(st.bytes,graph);
}
export function dckaArchiveGraphCanLeave(world:WorldSim,progress:ArchiveCaseRelayProgress,graph:ArchiveCaseRelayGraph|null):boolean{
  const ph=progress.trial?.phase??null;
  return (ph===null||ph==='off'||ph==='aborted'||ph==='signed')&&dckaArchiveGraphCurrent(world,progress,graph);
}
export function listDckaArchiveOffers(root:DawnCreekKilnArchiveRoot,raw:SqlConnection,
    progress:ArchiveCaseRelayProgress):readonly ArchiveCaseRelayOperation[]{
  const p=pinDawnCreekKilnArchiveLocalAction(root,raw,'idle','archive');
  if(!p||p.view.visit!==3||!p.current())return Object.freeze([]);
  const {x,y,z,view:{world}}=p;
  const offers=archiveCaseRelayOperations.filter(op=>archiveCaseRelayCanOffer(progress,op)&&
    archiveCaseRelaySitesFor(op).some(s=>archiveCaseRelayNativeSite(world,s,x,y,z)));
  return p.current()?Object.freeze(offers):Object.freeze([]);
}
export function stageDckaArchiveWork(root:DawnCreekKilnArchiveRoot,raw:SqlConnection,progress:ArchiveCaseRelayProgress,
    before:ArchiveCaseRelayGraph|null,c:ArchiveCaseRelayCommand):Readonly<{stage:object;evidence:ArchiveCaseRelayEvidence}>|null{
  const pin=pinDawnCreekKilnArchiveLocalAction(root,raw,'active','archive'),r=pin?.view;
  if(!pin||!r||r.operation!=='chapter'||r.visit!==3||r.seatRef!==c.attemptEpoch||
    !archiveCaseRelayCanOffer(progress,c.op)||!dckaArchiveGraphCurrent(r.world,progress,before))return null;
  const st=held.get(r.world);
  if(!st)return null;
  const {x,y,z}=pin;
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
    !pin.current()||held.get(r.world)!==st||!stateCurrent(st))return null;
  const page=c.op==='read-roster'?'roster':c.op==='read-returns'?'returns':null;
  const observation=c.op==='relay-read-north'&&g?p.liveAt.call(g,8,1,color):
    c.op==='relay-read-south'&&g?p.liveAt.call(g,8,5,color):null;
  const evidence=Object.freeze({frame:r.frame,tick:r.tick,seatRef:c.attemptEpoch,x,y,z:0 as const,site,
    originalSource:page===null?null:CASE_ORIGINALS[page].source,observation,graph:image});
  const stage=Object.freeze({});
  candidates.set(stage,Object.freeze({world:r.world,previous:st,next:Object.freeze({graph:g,phase,bytes:image}),evidence}));
  return Object.freeze({stage,evidence});
}
export function publishDckaArchiveGraph(world:WorldSim,stage:object,
    progress:ArchiveCaseRelayProgress,graph:ArchiveCaseRelayGraph|null):boolean{
  const p=candidates.get(stage);
  if(!p||p.world!==world||held.get(world)!==p.previous||!stateCurrent(p.previous)||
    p.next.phase!==(progress.trial?.phase??null)||!same(p.next.bytes,graph)||!stateCurrent(p.next))return false;
  candidates.delete(stage);held.set(world,p.next);return true;
}

const caseLabel:Readonly<Record<ArchiveCaseRelayOperation,string>>=Object.freeze({
  'open-roster':'在请愿台选值班原案','open-returns':'在请愿台选交还原案','read-roster':'亲读值班原案',
  'read-returns':'亲读交还原案','file-lead':'按亲读原案存首线索','relay-start':'从源台开始真实继电试验',
  'relay-read-north':'亲读北端','relay-read-south':'亲读南端','relay-isolate':'在断点分离原接线',
  'relay-select-south':'回源台选南路','relay-end':'回源台断流','relay-abort':'安全停止原试验','relay-sign':'按已读端子签原记录',
});
export function projectDckaArchiveGuide(progress:ArchiveCaseRelayProgress):readonly string[]{
  return Object.freeze(archiveCaseRelayOperations.filter(op=>archiveCaseRelayCanOffer(progress,op)).map(op=>
    caseLabel[op]+'；原脚点'+archiveCaseRelaySitesFor(op).map(k=>archiveCaseRelaySites[k].anchor).
      map(([x,y])=>'（'+x+'，'+y+'）').join('、')+'。'));
}
