import { BaseFluid, Elevation, faceDir, packTile } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import { FluidKind } from '../world/fluid.ts';
import { SALT_TIDE_CHAPTER, SALT_TIDE_CONTENT, SALT_TIDE_NODES, SALT_TIDE_SITES, type SaltTideCell } from '../world/chapters/salt_tide_strait_scene.ts';
import {
  buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_MAP, SALT_BEACON_STORY_EVIDENCE, SALT_BEACON_STORY_ORIGINALS,
  SALT_BEACON_STORY_SITES, SALT_BEACON_STORY_TEXT, SALT_STORY_DIAL, SALT_STORY_WATER,
} from '../world/chapters/salt_tide_beacon_story_scene.ts';
import {
  buildSaltArchiveLandingScene, SALT_ARCHIVE_CUT, SALT_ARCHIVE_LANDING_MAP, SALT_ARCHIVE_POST,
} from '../world/chapters/salt_archive_landing_scene.ts';
import { WorldSim } from './world_sim.ts';

const seatTag: unique symbol = Symbol('owned salt beacon story');
const recordTag: unique symbol = Symbol('owned independent beacon log');
export interface SaltBeaconStorySeat { readonly [seatTag]:true }
export interface SaltBeaconStoryRecord { readonly [recordTag]:true }
type Entry = 'riverBank' | 'cliffPath';
type Route = 'dials' | 'pouch';
type Phase = 'prepared' | 'outbound' | 'seen-island' | 'reply' | 'closed';
type Tower = 'headland' | 'island';
type Archive = 'outbound' | 'island';
type OwnWork = 'island-reply' | 'headland-return';
type StoryJob = {
  readonly route:Route; readonly sender:string; readonly other:string|null; readonly slot:number;
  phase:Phase; stamps: number;
};
type Member = {
  readonly actor:string; readonly slot:number;
  route:Route|null; gauge:boolean; bank:boolean; opt:boolean; job:StoryJob|null; contributed:boolean;
  ownWork:OwnWork|null;
  outboundRead:string|null; islandRead:string|null; record:SaltBeaconStoryRecord|null;
};
export interface SaltBeaconStoryOptions {
  readonly mode:'in-process-salt-beacon-story';
  readonly backend:'memory';
  readonly contentKey:typeof SALT_TIDE_CONTENT;
  readonly mapVersion:typeof SALT_BEACON_STORY_MAP;
  readonly worldSaveId:string;
  readonly saveEpoch:string;
  readonly entry:Entry;
  readonly authorizedActors:readonly string[];
  /** Optional invitation only. Both parties must still explicitly opt in, work, and read their own sources. */
  readonly invitedPair:readonly [string,string] | null;
}
export interface SaltBeaconArchiveLandingOptions extends Omit<SaltBeaconStoryOptions, 'mode' | 'mapVersion' | 'entry'> {
  readonly mode:'in-process-salt-beacon-archive-landing@1';
  readonly mapVersion:typeof SALT_ARCHIVE_LANDING_MAP;
  readonly entry:'archiveLanding';
}
const KEYS=['mode','backend','contentKey','mapVersion','worldSaveId','saveEpoch','entry','authorizedActors','invitedPair'];
const key=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(x);
const denied=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const text = SALT_BEACON_STORY_TEXT, ideals = SALT_BEACON_STORY_ORIGINALS, sites = SALT_BEACON_STORY_SITES;

/** Actual dry-bank positions, standing basin, and installed local dials;
 * this opt-in story is never tide/weather, optics, a live NPC or old save.
 * There is no listener, clock, public route/quest write, transport grant,
 * party batch credit, combined Clockwork evidence or persistence. */
export function createSaltBeaconStory(o:SaltBeaconStoryOptions) {
  return installBeaconStory(o,false).story;
}

/** The paired case installer parks this exact body at the dry T10 cut. */
export function createSaltBeaconArchiveLanding(o:SaltBeaconArchiveLandingOptions) {
  return Object.freeze(installBeaconStory(o,true));
}

function installBeaconStory<O extends SaltBeaconStoryOptions|SaltBeaconArchiveLandingOptions>(o:O, landing:boolean) {
  if (!o || typeof o!=='object' || Reflect.ownKeys(o).length!==KEYS.length || KEYS.some(k=>!Object.hasOwn(o,k)) ||
      o.mode!==(landing?'in-process-salt-beacon-archive-landing@1':'in-process-salt-beacon-story') || o.backend!=='memory' || o.contentKey!==SALT_TIDE_CONTENT ||
      o.mapVersion!==(landing?SALT_ARCHIVE_LANDING_MAP:SALT_BEACON_STORY_MAP) ||
      (landing?o.entry!=='archiveLanding':o.entry!=='riverBank'&&o.entry!=='cliffPath') || !key(o.worldSaveId) || !key(o.saveEpoch) ||
      !Array.isArray(o.authorizedActors) || o.authorizedActors.length<1 || o.authorizedActors.length>3 ||
      !Array.from(o.authorizedActors).every(key) || new Set(o.authorizedActors).size!==o.authorizedActors.length) {
    throw new Error('Explicit isolated Salt Beacon story required');
  }
  const actors=Array.from(o.authorizedActors);
  const pair = o.invitedPair===null?null:Array.isArray(o.invitedPair)?[...o.invitedPair]:[];
  if(pair!==null&&(pair.length!==2||pair[0]===pair[1]||!pair.every(actor=>actors.includes(actor)))) throw new Error('Wrong local Salt Beacon invitation');
  const scope=Object.freeze({contentKey:o.contentKey,mapVersion:o.mapVersion as O['mapVersion'],worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,
    entry:o.entry as O['entry'],chapter:SALT_TIDE_CHAPTER});
  const scene=landing?buildSaltArchiveLandingScene():buildSaltTideBeaconStoryScene();
  const inside=(x:number,y:number)=>x>=0&&y>=0&&x<scene.width&&y<scene.height;
  const world=new WorldSim({
    sizeCells:scene.engineSize,roomId:JSON.stringify([o.mode,scope.worldSaveId,scope.saveEpoch,scope.entry]),seed:786,
    collision:true,mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,
    regionAt:(x,y)=>inside(x,y)?SALT_TIDE_CHAPTER:null,biomeAt:(x,y)=>inside(x,y)?'OASIS':null,
  });
  for(let y=0;y<scene.engineSize;y++)for(let x=0;x<scene.engineSize;x++)world.setCell(x,y,scene.tiles[y*scene.engineSize+x]!);
  world.fluid.setCell(...SALT_STORY_WATER.at,{base:BaseFluid.SHALLOW_WATER,amount:SALT_STORY_WATER.amount});
  const members=new Map<SaltBeaconStorySeat,Member>(), byActor=new Map<string,Member>();
  const entry:SaltBeaconStoryOptions['entry']|SaltBeaconArchiveLandingOptions['entry']=scope.entry;
  const [sx,sy]=entry==='archiveLanding'?SALT_ARCHIVE_CUT:SALT_TIDE_NODES[entry];
  const seats=Object.freeze(actors.map((actor,slot)=>{
    const seat=Object.freeze({[seatTag]:true as const});
    const m:Member={actor,slot,route:null,gauge:false,bank:false,opt:false,job:null,contributed:false,ownWork:null,outboundRead:null,islandRead:null,record:null};
    world.addPlayer(actor,sx+.5+(slot%2)*.25,sy+.5+Math.floor(slot/2)*.25);
    members.set(seat,m);byActor.set(actor,m);return Object.freeze({actor,seat});
  }));
  function dry(x:number,y:number) {
    if(!inside(x,y))return false;
    const t=world.grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&world.fluid.amountAt(x,y)===0;
  }
  const position=(m:Member)=>world.playerPosition(m.actor);
  function near(m:Member,[x,y]:SaltTideCell,obj:number,reach=2.35) {
    const p=position(m);
    if(!p||p.z!==0)return false;
    const px=Math.floor(p.x),py=Math.floor(p.y);
    return dry(px,py)&&world.blockAt(px,py)===0&&dry(x,y)&&world.blockAt(x,y)===obj&&Math.hypot(p.x-x-.5,p.y-y-.5)<=reach&&
      !losBlocked(p.x,p.y,x+.5,y+.5,(cx,cy)=>(cx!==x||cy!==y)&&(!inside(cx,cy)||isSolidObj(world.blockAt(cx,cy))));
  }
  function post(m:Member) { const a=SALT_TIDE_SITES.notice;return near(m,a.at,a.obj); }
  function partner(m:Member) {
    if(!pair||!pair.includes(m.actor))return null;
    return byActor.get(pair.find(x=>x!==m.actor)!)??null;
  }
  const point=(j:StoryJob,t:Tower)=> (t==='headland'?sites.headDials:sites.islandDials)[j.slot]!;
  function mark(j:StoryJob,t:Tower) {
    const p=point(j,t), found=world.grid.fieldsAt(...p);
    return found.obj===SALT_STORY_DIAL&&dry(...p)&&(found.meta&3)===0?faceDir(packTile(found)):null;
  }
  function turn(j:StoryJob,t:Tower,before:number,next:number) {
    const p=point(j,t),tile=world.grid.fieldsAt(...p);
    if(mark(j,t)!==before)return false;
    world.setCell(...p,{...tile,meta:next<<2}); // orientation only; never physical power.
    return mark(j,t)===next;
  }
  function atWork(m:Member,j:StoryJob,t:Tower) {
    const historicLamp=SALT_TIDE_SITES[t];
    return near(m,historicLamp.at,historicLamp.obj)&&near(m,point(j,t),SALT_STORY_DIAL);
  }
  function stage(m:Member) {
    if(m.record)return 'filed';
    if(m.ownWork)return !m.outboundRead||!m.islandRead?'read-originals':'file-own-log';
    return m.route===null?'notice':!m.gauge||!m.bank?'read-shore':!m.job?'choose-work':m.job.phase;
  }
  const story=Object.freeze({
    scope,seats,
    view(seat:SaltBeaconStorySeat){
      const m=members.get(seat);
      if(!m)return denied('foreign-seat');
      const j=m.job;
      return {status:'view' as const,title:text.title,position:position(m),story:{stage:stage(m),route:m.route,gauge:m.gauge,bank:m.bank,
        opted:m.opt,contributed:m.contributed,ownWork:m.ownWork,outboundRead:m.outboundRead!==null,islandRead:m.islandRead!==null,
        ownDials:j?{head:mark(j,'headland'),island:mark(j,'island')}:null,stamps:j?.route==='pouch'?j.stamps:null}};
    },
    move(seat:SaltBeaconStorySeat,dx:number,dy:number){
      const m=members.get(seat);
      if(!m)return denied('foreign-seat');
      if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)>.25)return denied('invalid-probe');
      const p=position(m)!;
      const moved=world.applyPlayerMove(m.actor,p.x+dx,p.y+dy);
      return {status:moved?'moved' as const:'blocked' as const,position:position(m)!};
    },
    notice(seat:SaltBeaconStorySeat) {
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      return post(m)?{status:'posted-story' as const,title:text.title,notice:text.notice,choices:[text.dials,text.pouch]}:denied('out-of-reach');
    },
    accept(seat:SaltBeaconStorySeat,route:Route){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(route!=='dials'&&route!=='pouch')return denied('invalid-route');
      if(!post(m))return denied('out-of-reach');
      if(m.route===route)return {status:'already-accepted' as const};
      if(m.job!==null||m.ownWork!==null)return denied('work-already-started');
      m.route=route; m.opt=false; // safe local switch before shared or personal custody starts.
      return {status:'accepted' as const,guide:route==='dials'?text.dials:text.pouch};
    },
    readShore(seat:SaltBeaconStorySeat,which:'closed-basin'|'dry-high-bank'){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(m.route===null)return denied('accept-first');
      if(which==='closed-basin'){
        const a=SALT_TIDE_SITES.gauge;
        if(!near(m,a.at,a.obj))return denied('out-of-reach');
        const p=SALT_STORY_WATER.at, f=world.grid.fieldsAt(...p), amount=world.fluid.amountAt(...p);
        if(f.elev!==Elevation.DEEP||f.base!==BaseFluid.SHALLOW_WATER||amount!==SALT_STORY_WATER.amount||
          world.fluid.kindAt(...p)!==FluidKind.WATER)return denied('basin-unverified');
        m.gauge=true;
        return {status:'read-standing-water' as const,amount};
      }
      if(which!=='dry-high-bank')return denied('invalid-marker');
      const a=SALT_TIDE_SITES.highBank;
      if(!near(m,a.at,a.obj))return denied('out-of-reach');
      m.bank=true;
      return {status:'read-dry-high-bank' as const};
    },
    optIn(seat:SaltBeaconStorySeat,wanted:boolean){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(typeof wanted!=='boolean'||m.route!=='dials'||m.job!==null||m.ownWork!==null||!partner(m))return denied('no-fresh-invitation');
      if(!post(m))return denied('out-of-reach');
      m.opt=wanted;
      return {status:wanted?'opted-in' as const:'declined' as const};
    },
    start(seat:SaltBeaconStorySeat,style:'solo'|'pair'){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(style!=='solo'&&style!=='pair')return denied('invalid-style');
      if(m.ownWork!==null)return denied('own-work-already-earned');
      if(m.route===null||!m.gauge||!m.bank||m.job!==null)return denied('need-own-shore-readings');
      if(!post(m))return denied('out-of-reach');
      const h=style==='pair'?partner(m):null;
      if(style==='pair'&&(m.route!=='dials'||!m.opt||!h?.opt||h.route!=='dials'||!h.gauge||!h.bank||h.job!==null||h.ownWork!==null||!post(h)))return denied('pair-not-ready');
      const j:StoryJob={route:m.route,sender:m.actor,other:h?.actor??null,slot:m.slot,phase:'prepared',stamps:0};
      if(mark(j,'headland')!==0||mark(j,'island')!==0)return denied('dial-unavailable');
      m.job=j;if(h)h.job=j;
      return {status:'own-work-ready' as const,route:j.route};
    },
    cancelAtPost(seat:SaltBeaconStorySeat){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||j.phase==='closed')return denied('no-unconfirmed-work');
      if(!post(m))return denied('out-of-reach');
      const a=mark(j,'headland'),b=mark(j,'island');
      if(a===null||b===null)return denied('dial-unavailable');
      if(!turn(j,'headland',a,0)||!turn(j,'island',b,0))return denied('dial-unavailable');
      for(const p of [byActor.get(j.sender),j.other===null?undefined:byActor.get(j.other)]){
        // Release the current apparatus only. Another actor may already
        // have earned their own role and read a historical original.
        if(p?.job===j){p.job=null;p.opt=false;}
      }
      return {status:'returned-to-safe-post' as const};
    },
    send(seat:SaltBeaconStorySeat,symbol:'ring-out'|'triangle-back'){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||j.sender!==m.actor||j.phase!=='prepared')return denied('not-current-sender');
      if(symbol!=='ring-out')return denied('wrong-shape');
      if(!atWork(m,j,'headland'))return denied('out-of-reach');
      if(!turn(j,'headland',0,1))return denied('dial-unavailable');
      j.phase='outbound';m.contributed=true;
      return {status:'headland-ring-indexed' as const};
    },
    stampPouch(seat:SaltBeaconStorySeat){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||j.route!=='pouch'||j.sender!==m.actor)return denied('no-own-pouch');
      if(!near(m,sites.harborStamp,516))return denied('out-of-reach');
      if(j.phase==='outbound'&&j.stamps===0)j.stamps=1;
      else if(j.phase==='reply'&&j.stamps===1)j.stamps=2;
      else return denied('wrong-leg');
      return {status:'harbor-stamped-own-pouch' as const,leg:j.stamps};
    },
    receiveAtIsland(seat:SaltBeaconStorySeat){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||(j.other??j.sender)!==m.actor||j.phase!=='outbound')return denied('not-current-island-reader');
      if(!atWork(m,j,'island'))return denied('out-of-reach');
      if(j.route==='pouch'&&j.stamps!==1)return denied('need-harbor-stamp');
      if(mark(j,'headland')!==1||!turn(j,'island',0,1))return denied('dial-unavailable');
      j.phase='seen-island';m.contributed=true;
      return {status:'island-read-actual-ring-index' as const};
    },
    replyAtIsland(seat:SaltBeaconStorySeat,symbol:'ring-out'|'triangle-back'){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||(j.other??j.sender)!==m.actor||j.phase!=='seen-island')return denied('not-current-island-reader');
      if(symbol!=='triangle-back')return denied('wrong-shape');
      if(!atWork(m,j,'island'))return denied('out-of-reach');
      if(mark(j,'headland')!==1||!turn(j,'island',1,2))return denied('dial-unavailable');
      j.phase='reply';
      // The explicitly assigned helper personally read the outgoing ring
      // and set this actual reply. That own role is complete even if the
      // sender later abandons the shared test. Solo/sender still check H.
      if(j.other===m.actor)m.ownWork??='island-reply';
      return {status:'island-triangle-indexed' as const};
    },
    readReplyAtHeadland(seat:SaltBeaconStorySeat){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      const j=m.job;
      if(!j||j.sender!==m.actor||j.phase!=='reply')return denied('not-current-sender');
      if(!atWork(m,j,'headland'))return denied('out-of-reach');
      if(j.route==='pouch'&&j.stamps!==2)return denied('need-harbor-return-stamp');
      if(mark(j,'island')!==2||!turn(j,'headland',1,3))return denied('dial-unavailable');
      j.phase='closed';m.ownWork??='headland-return';
      return {status:'checked-own-modern-reply' as const};
    },
    readOriginal(seat:SaltBeaconStorySeat,which:Archive){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(which!=='outbound'&&which!=='island')return denied('invalid-original');
      if(m.ownWork===null)return denied('need-own-modern-work');
      const p=which==='outbound'?sites.outboundArchive:sites.islandArchive;
      if(!near(m,p,516,1.7))return denied('out-of-reach');
      if(which==='outbound')m.outboundRead=ideals.outbound.version;
      else m.islandRead=ideals.island.version;
      return {status:'read-authored-original' as const,record:{...ideals[which]}};
    },
    fileLog(seat:SaltBeaconStorySeat,conclusion:'reply-window-denied'|'message-stolen'){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      if(m.ownWork===null||m.outboundRead!==ideals.outbound.version||m.islandRead!==ideals.island.version||
        ideals.outbound.day!==ideals.island.day)return denied('need-both-own-originals');
      if(!post(m))return denied('out-of-reach');
      if(conclusion!=='reply-window-denied')return denied('read-the-two-stations-again');
      m.record??=Object.freeze({[recordTag]:true as const});
      return {status:'filed-own-beacon-log' as const,key:SALT_BEACON_STORY_EVIDENCE,record:m.record,notice:text.conclusion};
    },
    readOwnLog(seat:SaltBeaconStorySeat,record:SaltBeaconStoryRecord){
      const m=members.get(seat);if(!m)return denied('foreign-seat');
      return m.record!==null&&m.record===record?
        {status:'filed-own-beacon-log' as const,key:SALT_BEACON_STORY_EVIDENCE,record:m.record,notice:text.conclusion}:denied('stale-beacon-log');
    },
  });
  function verifyOwnArchiveCut(seat:SaltBeaconStorySeat) {
    const member=members.get(seat);
    if(!landing||!member)return denied('foreign-seat');
    const p=position(member),[x,y]=SALT_ARCHIVE_CUT;
    if(!p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y)||
      Math.abs(p.x-x-.5)>.25||Math.abs(p.y-y-.5)>.25||
      !near(member,SALT_ARCHIVE_POST.at,SALT_ARCHIVE_POST.obj))return denied('out-of-reach');
    return {status:'own-dry-t10-footing' as const};
  }
  return {story,verifyOwnArchiveCut};
}
