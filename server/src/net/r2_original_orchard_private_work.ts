/** Complete selected own-local Orchard work. The leaves here are the original
 * native writers/readers, all bound to one genuine A file, actual Room, World
 * and live phone H. No generic area/transport, old-file or startup entry. */
import { ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_LOCAL_VISIT,ORCHARD_OWN_J_AFTERWORD,equalOriginalOrchardOwnCommand,
  readOriginalOrchardOwnCommand,type OrchardOwnCommand,type OrchardOwnOutcome,
  type OrchardOwnDutyDesk,type OrchardOwnDutyStatus,type OrchardOwnDutyView } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { isNight as isNightAtClock } from '../wiring/components.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { R2_REGION_NAMESPACE,R2_REGION_CONTENT_REVISION } from '../world/r2_region_content_registry.ts';
import { ORCHARD_CHAPTER,ORCHARD_MAP,ORCHARD_NODES,ORCHARD_SITES,type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { bindOriginalOrchardPersonalFullGeometry,isOriginalOrchardPersonalFullWorld,originalOrchardPersonalFullLayout,type OriginalOrchardStation } from '../world/r2_orchard_personal_full_geometry.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { createOriginalOrchardPersonalFullTerrain } from '../world/r2_orchard_personal_full_terrain.ts';
import { ownsOriginalOrchardPrivateWorldRoot,readOriginalOrchardPrivateFile } from '../db/r2_original_orchard_private_file.ts';
import { observePlayerLedger,RoomRole,RoomStatus } from '../db/repo.ts';
import { dawnCreekTransactionState,type FormalDawnCreekDomain,type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import { bindOrchardFirstWheat } from './r2_orchard_first_wheat.ts';
import { isActualNewOriginalJReserveReply } from './r2_orchard_j_reservation.ts';
import { r2RegionalResidentLifeFor } from '../npc/r2_regional_resident_life_content.ts';
import { bindNativeOrchardMillProduct } from './r2_orchard_native_mill_product.ts';
import { bindOriginalOrchardK } from './r2_orchard_native_k_custody.ts';
import { bindOriginalKDrySeal,ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL,type OriginalKDryRoot } from './r2_original_orchard_k_dry_seal.ts';
import { bindOriginalOrchardMillInventory,bindOriginalOrchardKInventory,type OriginalOrchardOwnColdSelection }
  from './r2_orchard_mill_inventory_scope.ts';
import { mountOrchardResidents,type OriginalOrchardColdResidents } from './r2_orchard_residents.ts';
import { ORCHARD_FIRST_ROSTER } from './r2_orchard_first_roster.ts';
import { bindOrchardOwnLocalJournalWork,holdOrchardOwnLocalJournalResume,type OrchardOwnLocalJournalResume }
  from './r2_orchard_own_local_journal_work.ts';
import type { OrchardObservationHost } from './r2_orchard_terraces.ts';
import { ownsOriginalOrchardPrivateActor,type OriginalOrchardOwnerHandle } from './r2_original_orchard_private_actor.ts';
import type { OriginalOwnOrchardNativeScope,OriginalOwnOrchardNativeWork } from './r2_original_orchard_private_composer.ts';

type H=OriginalOrchardOwnerHandle;
type Phase='idle'|'active';
type Mode='act'|'check'|'settle';
type Hold='crop'|'water'|'mill'|'custody'|'seal';
type Flight=Readonly<{h:H;command:OrchardOwnCommand;mode:Mode}>;
const unsure='unconfirmed' as const;
const productionTag='orchard-own-local-combined-production@1';
const stations:readonly (readonly [OriginalOrchardStation,OrchardCell])[]=[
  ['G',ORCHARD_NODES.gate],['H',ORCHARD_NODES.drying],['F',ORCHARD_NODES.floodedEdge],
  ['J',ORCHARD_NODES.farm],['M',ORCHARD_NODES.west],['N',ORCHARD_NODES.east],['K',ORCHARD_NODES.ferry],
];
// Existing original adjacent NPC work pads, not alternative player stations.
const rolePads:readonly OrchardCell[]=[[17,10],[9,8],[25,6],[35,10]];
const dutyStations:readonly (readonly [OriginalOrchardStation,OrchardOwnDutyDesk])[]=[
  ['J','farm'],['M','west'],['N','east'],['K','ferry'],
];
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const parsedProduction=(image:string):readonly [string,string,string]|null=>{
  try{
    const q:unknown=JSON.parse(image);
    return Array.isArray(q)&&q.length===4&&q[0]===productionTag&&q.slice(1).every(v=>typeof v==='string'&&v.length>0)&&
      JSON.stringify(q)===image?[q[1] as string,q[2] as string,q[3] as string]:null;
  }catch{return null;}
};

export function bindOriginalOrchardPrivateWork(scope:OriginalOwnOrchardNativeScope):OriginalOwnOrchardNativeWork{
  const {file,room,world,actor,clock}=scope,db=file.db,raw=file.raw;
  const selected=readOriginalOrchardPrivateFile(file.file);
  if(!selected||!ownsOriginalOrchardPrivateActor(actor,file.file,room,world)||selected.raw!==raw||room.db!==db||room.worldSaveHost!==world||
     room.id!==selected.roomId||room.ownerId!==selected.ownerId||
     file.installation!==selected.installation||file.ownerId!==selected.ownerId||
     !(file.mode==='create'?selected.installingRoomCurrent(room,world,'idle'):file.coldCurrent('idle')))
    throw Error('Original Orchard work requires its selected native room and file');
  const ownRoot=(root:object,operation:'capture'|'resume')=>file.ownsRoot(root,operation)&&
    ownsOriginalOrchardPrivateWorldRoot(root,operation,world,raw);
  const ownerId=file.ownerId,installation=file.installation,visit=ORCHARD_OWN_LOCAL_VISIT;
  const domain:FormalDawnCreekDomain=Object.freeze({worldNamespace:R2_REGION_NAMESPACE,
    worldSaveId:file.worldSaveId,saveEpoch:file.saveEpoch,contentRevision:R2_REGION_CONTENT_REVISION});
  const seat:TrustedDawnCreekSeat=Object.freeze({...domain,region:ORCHARD_CHAPTER,actorId:ownerId,visit});
  const terrain=createOriginalOrchardPersonalFullTerrain(world,db);
  const geometry=bindOriginalOrchardPersonalFullGeometry(world);
  let wheat:ReturnType<typeof bindOrchardFirstWheat<H>>|null=null;
  let production:ReturnType<typeof bindNativeOrchardMillProduct<H>>|null=null;
  let custody:ReturnType<typeof bindOriginalOrchardK<H>>|null=null;
  let drySeal:ReturnType<typeof bindOriginalKDrySeal<H>>|null=null;
  let residents:ReturnType<typeof mountOrchardResidents<H>>|null=null;
  type Journal=ReturnType<typeof bindOrchardOwnLocalJournalWork<H>>;
  let journal:Journal|null=null;
  let phone:ReturnType<Journal['bindPhoneWork']>|null=null;
  let ticket:OrchardOwnLocalJournalResume|null=null;
  let installed=false,shifted=false,completed=false,failed=false,retired=false;
  const holds=new Set<Hold>();
  let flight:Flight|null=null,nativeHeld:OrchardOwnCommand|null=null,poisoned=false;

  const phase=()=>dawnCreekTransactionState(raw);
  const live=(p:Phase)=>selected.current(p)&&file.current(p)&&selected.ownsRoom(room,world)&&
    room.db===db&&room.worldSaveHost===world&&phase()===p;
  const idleInstall=()=>file.mode==='create'&&selected.installingRoomCurrent(room,world,'idle')&&file.installingCurrent('idle')&&phase()==='idle'&&
    world.frame===0&&room.members.size===0&&world.playerCount===0;
  const emptyInstall=(p:Phase)=>file.mode==='create'&&selected.installingRoomCurrent(room,world,p)&&file.installingCurrent(p)&&phase()===p&&
    world.frame===0&&room.members.size===0&&world.playerCount===0;
  const selectedPhase=(p:Phase)=>live(p)||(file.mode==='create'?emptyInstall(p):file.coldCurrent(p))&&phase()===p;
  const seatOf=(h:H,p:Phase)=>live(p)&&actor.current(h,p)&&room.status===RoomStatus.OPEN&&
    room.members.size===1&&room.members.get(ownerId)?.role===RoomRole.OWNER&&
    room.members.get(ownerId)?.connected===true&&world.playerCount===1?seat:null;
  const currentSeat=(h:H)=>{const p=phase();return p==='idle'||p==='active'?seatOf(h,p):null;};
  // The original category-specific settle ports remain separate. The body
  // and C must remain the same, but legitimate native inventory mutations
  // need not keep their old bag hash. The native leaf itself proves its bag.
  const recovering=(h:H,k:Hold,recovery:boolean)=>recovery===holds.has(k)?currentSeat(h):null;
  function freezeNative(k:Hold,value:boolean){
    if(value){
      if(!flight||flight.mode==='check'||nativeHeld&&!equalOriginalOrchardOwnCommand(nativeHeld,flight.command)){
        poisoned=true;holds.add(k);return;
      }
      holds.add(k);
      nativeHeld=flight.command;
    }else{
      if(!holds.has(k))return;
      if(!flight||flight.mode==='check'||!nativeHeld||!equalOriginalOrchardOwnCommand(nativeHeld,flight.command)){
        poisoned=true;return;
      }
      holds.delete(k);
      if(holds.size===0&&!poisoned)nativeHeld=null;
    }
  }
  const free=()=>!poisoned&&holds.size===0&&nativeHeld===null&&production?.pending()!==true;
  const ready=()=>!failed&&!retired&&completed&&installed&&shifted&&phone!==null&&live('idle');
  const started=(p:Phase)=>!failed&&!retired&&completed&&installed&&shifted&&phone!==null&&live(p);
  function atStation(a:string,s:OriginalOrchardStation){
    return a===ownerId&&geometry.pinOwnStationFoot(a,s)?.current()===true;
  }
  function clearFoot(a:string,foot:OrchardCell){
    try{
      // Original stand()+padFree() asks whether a fixed pad is clear,
      // not whether the player stands on that pad. The role reader itself
      // separately requires the original player foot and actual NPC frame.
      if(a!==ownerId||![...stations.map(([,v])=>v),...rolePads].some(v=>v[0]===foot[0]&&v[1]===foot[1]))return false;
      const [x,y]=foot,{grid,fluid,physics,frame}=world,placed=physics.bodies.get(a),p=phase(),
        layout=originalOrchardPersonalFullLayout(),expected=layout.at(x,y,false);
      if((p!=='idle'&&p!=='active')||!live(p)||!placed||!isOriginalOrchardPersonalFullWorld(world)||
         !expected||!fluid.inBounds(x,y)||world.playerCount!==1)return false;
      const chunk=grid.getChunk(Math.floor(x/CHUNK_W),Math.floor(y/CHUNK_W)),slot=(y%CHUNK_W)*CHUNK_W+x%CHUNK_W;
      if(!chunk)return false;
      const version=chunk.version,cx=x+.5,cy=y+.5,i=fluid.index(x,y),cell=grid.fieldsAt(x,y);
      const unchanged=()=>world.grid===grid&&world.fluid===fluid&&world.physics===physics&&world.frame===frame&&
        physics.bodies.get(a)===placed&&grid.getChunk(Math.floor(x/CHUNK_W),Math.floor(y/CHUNK_W))===chunk&&
        chunk.version===version&&grid.cellAt(x,y)===expected.packed&&chunk.cells[slot]===expected.packed&&chunk.roofs[slot]===0&&
        fluid.amount[i]===expected.amount&&fluid.amount[i]===0&&fluid.base[i]===expected.base&&fluid.elev[i]===expected.elev&&
        fluid.solid[i]===0&&expected.solid===0&&!grid.isSolidAt(x,y)&&
        physics.groundZAt(cx,cy)===0&&!physics.isBlockedAt(cx,cy,RADIUS_PLAYER)&&live(p);
      if(cell.elev!==Elevation.GROUND||cell.base!==BaseFluid.GRASS||cell.floor!==2||cell.obj!==0||!unchanged())return false;
      for(const b of physics.bodies.values()){
        if(b===placed)continue;
        if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
           Math.floor(b.x)===x&&Math.floor(b.y)===y||
           Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-cx,b.y-cy)<RADIUS_PLAYER+b.radius)return false;
      }
      return unchanged();
    }catch{return false;}
  }
  function pin(h:H){
    if(!seatOf(h,'idle'))return null;
    const m=room.members.get(ownerId),b=world.physics.bodies.get(ownerId),physics=world.physics,
      native=room.pinOriginalDetachedLowlandsActor(db,world,ownerId),projection=room.playerState(ownerId),
      frame=world.frame,tick=room.state.meta.tick;
    if(!m||!b||!native||!projection||!number(frame)||!number(tick)||![b.x,b.y,b.z].every(Number.isFinite))return null;
    const {x,y,z}=b,current=()=>{
      const p=phase();
      return (p==='idle'||p==='active')&&!!seatOf(h,p)&&native()&&m.connected&&room.members.get(ownerId)===m&&
        room.playerState(ownerId)===projection&&room.state.meta.tick===tick&&world.frame===frame&&world.physics===physics&&
        physics.bodies.get(ownerId)===b&&b.x===x&&b.y===y&&b.z===z;
    };
    return current()?Object.freeze({actorId:ownerId,visit,frame,current}):null;
  }
  /** Optional current local read, not a business offer, a new shift or
   * a stored attendance receipt. Before the actual cold attachment is
   * live, or while a native hold exists, it cannot publish attendance. */
  function readOwnDuty(h:H):OrchardOwnDutyView|null{
    try{
      const p=pin(h);
      if(!p||!residents||!ready()||flight||!free()||world.hourOfDay!==WorldSim.prototype.hourOfDay)return null;
      const hour=world.hourOfDay(),night=isNightAtClock(hour);
      if(!Number.isFinite(hour)||hour<0||hour>=24)return null;
      const current=()=>ready()&&!flight&&free()&&phase()==='idle'&&p.current()&&
        world.hourOfDay===WorldSim.prototype.hourOfDay&&world.hourOfDay()===hour&&world.frame===p.frame;
      if(!current())return null;
      const feet=dutyStations.flatMap(([station,desk])=>{
        const at=geometry.pinOwnStationFoot(ownerId,station);
        return at?.frame===p.frame&&at.current()?[{at,desk}]:[];
      });
      if(!current()||feet.length>1)return null;
      if(feet.length===0)return Object.freeze({hour,night,desk:null,status:null});
      const {at,desk}=feet[0]!;
      if(!at.current()||!current())return null;
      const r=residents.readOwnedShiftConversation(h,desk,ownerId,visit);
      if(!at.current()||!current())return null;
      let status:OrchardOwnDutyStatus='unknown';
      if(r?.status==='on-duty'&&r.desk===desk&&r.visit===visit&&r.frame===p.frame&&r.revision===1&&!night)
        status='on-duty';
      else if(r?.status==='waiting'){
        if(r.reason==='night'&&night)status='night';
        else if(r.reason==='other-shift'&&!night)status='other-shift';
        else if(r.reason==='station-occupied')status='station-unconfirmed';
        else if(r.reason==='no-verified-attendance')status='attendance-unconfirmed';
      }
      return at.current()&&current()?Object.freeze({hour,night,desk,status}):null;
    }catch{return null;}
  }
  function ownBag(h:H){
    const p=pin(h);if(!p)return null;
    const hot=room.exportPlayerLedgers().get(ownerId),cold=observePlayerLedger(db,ownerId);
    if(!hot||(cold.kind!=='canonical-empty'&&cold.kind!=='canonical-positive')||!cold.ledger||
       hot.total!==cold.ledger.total||hot.counts.size!==cold.ledger.counts.size||
       [...hot.counts].some(([i,n])=>cold.ledger!.counts.get(i)!==n)||!p.current())return null;
    return Object.freeze({wheat:hot.counts.get(123)??0,flour:hot.counts.get(163)??0});
  }
  function pinCommand(h:H,mode:Mode,c:OrchardOwnCommand){
    if(!flight||flight.h!==h||flight.mode!==mode||!equalOriginalOrchardOwnCommand(flight.command,c)||
       (mode==='act'&&!free())||(mode==='settle'&&(poisoned||!nativeHeld||!equalOriginalOrchardOwnCommand(nativeHeld,c))))
      return null;
    const known=flight,p=pin(h);
    return p?Object.freeze({...p,current:()=>flight===known&&p.current()}):null;
  }
  /** One optional #943 afterword, from the actual newly successful reserve.
   * Same genuine selected File/Room, H, original listener foot and native
   * resident on both sides; never redispatch work or read an old receipt. */
  function pinFreshJListener(h:H,c:OrchardOwnCommand){
    try{
      const mounted=residents,p=pinCommand(h,'act',c),foot=geometry.pinOwnStationFoot(ownerId,'J'),
        body=world.physics.bodies.get(ownerId);
      if(c.op!=='reserve-j'||!mounted||!p||!foot||!body||foot.frame!==p.frame)return null;
      const current=()=>ready()&&free()&&phase()==='idle'&&p.current()&&foot.current()&&
        world.physics.bodies.get(ownerId)===body&&residents===mounted&&world.frame===p.frame;
      if(!current())return null;
      function afterword(receipt:unknown,request:string,frame:number):number|null{
        try{
          if(frame!==p!.frame||!current()||!isActualNewOriginalJReserveReply(raw,receipt)||
             typeof receipt!=='object'||receipt===null)return null;
          const r=receipt as Readonly<Record<string,unknown>>;
          if(r.status!=='own-orchard-j-reservation'||r.state!=='reserved'||r.request!==request||
             r.visit!==visit||r.frame!==frame||r.releaseRequest!==null)return null;
          const duty=mounted!.readOwnedShiftConversation(h,'farm',ownerId,visit);
          if(!duty||duty.status!=='on-duty'||duty.desk!=='farm'||duty.personId!=='r2-orchard-hezi'||
             duty.revision!==1||duty.visit!==visit||duty.frame!==frame||!current())return null;
          const speaker=mounted!.finalShiftConversation(duty,body!);
          if(!speaker||speaker.id!==duty.personId||!current())return null;
          const regional=r2RegionalResidentLifeFor(ORCHARD_CHAPTER,ORCHARD_MAP),site=ORCHARD_SITES.farmLedger;
          const card=regional?.rows.find(r=>r.role==='orchard-grain-keeper'&&r.person===speaker.id);
          return regional?.provenance==='original-seasonal-roster-only'&&card&&card.name===speaker.name&&
            card.name==='禾子'&&card.clock==='original-orchard-shift'&&card.task==='stage-two-loads'&&
            card.listener[0]===ORCHARD_NODES.farm[0]&&card.listener[1]===ORCHARD_NODES.farm[1]&&
            card.post[0]===Math.floor(duty.x)&&card.post[1]===Math.floor(duty.y)&&
            card.fixture[0]===site.at[0]&&card.fixture[1]===site.at[1]&&card.fixture[2]===site.obj&&
            card.afterOwnProof===ORCHARD_OWN_J_AFTERWORD&&current()?frame:null;
        }catch{return null;}
      }
      return Object.freeze({current,afterword});
    }catch{return null;}
  }
  function heldFor(h:H):OrchardOwnCommand|null|'unknown'{
    if(poisoned||!seatOf(h,'idle'))return 'unknown';
    return nativeHeld;
  }
  function allowedCategory(k:Hold,recovery:boolean, h:H){
    // The original K read path shares the same actual native person with
    // stage rendering. It supplies no emission capability to that reader.
    return recovering(h,k,recovery);
  }
  const ownLocalCold:OriginalOrchardOwnColdSelection=Object.freeze({edition:ORCHARD_OWN_LOCAL_EDITION,
    file:file.file,mode:file.mode==='create'?'fresh':'reopen',ownerId,installation,
    current:selectedPhase,ownsRoot:ownRoot});
  const observations:OrchardObservationHost<H>=Object.freeze({db:raw,world,installation,room:room.id,
    current:currentSeat,clearFoot});
  function bindLeaves(cold?:OriginalOrchardColdResidents){
    if(wheat||production||custody||drySeal||residents||journal||phone||
       !(cold?file.coldCurrent('idle')&&phase()==='idle':idleInstall())||
       world.playerCount!==0||room.members.size!==0)throw Error('Original private work already bound or no idle boot');
    // Every fixture/water watcher below is created only after the actual
    // selected terrain has been restored. Cold restore replaces old grids.
    residents=mountOrchardResidents(observations,db,Object.freeze({...domain,regionKey:ORCHARD_CHAPTER,
      mapVersion:ORCHARD_MAP,roomId:room.id}),ORCHARD_FIRST_ROSTER,clock.nowMs(),
      p=>p==='installing'?emptyInstall(phase()==='active'?'active':'idle'):
        live(phase()==='active'?'active':'idle')||emptyInstall(phase()==='active'?'active':'idle'),
      true,cold,Object.freeze({file:file.file,ownerId,room,ownsCaptureRoot:(root:object)=>ownRoot(root,'capture')}));
    wheat=bindOrchardFirstWheat<H>({store:db,domain,installation,room,world,
      seat:(s,recovery)=>recovering(s,'crop',recovery),
      atPlot:(a,plot=3)=>a===ownerId&&geometry.pinOwnPlotFoot(a,plot)?.current()===true,
      pause:value=>freezeNative('crop',value),revoked:()=>false,
      privateCold:Object.freeze({edition:ORCHARD_OWN_LOCAL_EDITION,file:file.file,actorId:ownerId,visit,owns:ownRoot}),
      grainReservation:{atJ(s,a){const current=currentSeat(s);return !!current&&current.actorId===a.actorId&&
        a.visit===current.visit&&atStation(a.actorId,'J');},
        keeper:(s,root)=>residents?.farmInOwnedRoot(s,root)??null},
      ownsNativeMillRoot:(s,root,side)=>production?.ownsDispatchRoot(root,s,side)===true||custody?.ownsReadRoot(s,root)===true,
      ownsStoryJRoot:(s,root,step,a)=>journal?.ownsChapterRoot(s,root,step,a)===true});
    production=bindNativeOrchardMillProduct<H>({db,room,installation,ownLocalCold,detached:()=>false,
      current:(s,recovery)=>allowedCategory('mill',recovery,s),
      currentJ(s,root,request,side){
        const j=wheat?.readJForNativeMill(s,root,request,side)??null;
        return j&&journal?.chapter.allowsOriginalPayment(s,j)===true?j:null;
      },
      ownsKReadRoot:(s,root)=>custody?.ownsReadRoot(s,root)===true,
      localKChapter:{
        currentJ:(s,root,request)=>wheat?.readJForNativeMill(s,root,request,'west')??null,
        ownsCompleted:(s,root,j,pair)=>journal?.chapter.ownsLocalKCompletion(s,root,j,pair)===true,
      },
      ownsChapterReadRoot:(s,root,a)=>journal?.ownsChapterRoot(s,root,4,a)===true,
      ownsChapterLoadRoot:(s,root,a)=>journal?.ownsChapterRoot(s,root,3,a)===true,
      chapterJ:(s,root,request)=>wheat?.readJForChapter(s,root,4,request)??null,
      currentScale(s,root,side){
        const who=currentSeat(s),station=side==='west'?'M':'N';
        if(!who||!atStation(who.actorId,station))return null;
        const duty=residents?.millInOwnedRoot(s,side,root);
        if(!duty||duty.personId!=='r2-orchard-laojiang'||duty.revision!==1||
           duty.frame!==world.frame||!atStation(who.actorId,station)||!currentSeat(s))return null;
        const [x,y]=(side==='west'?ORCHARD_SITES.westScale:ORCHARD_SITES.eastScale).at;
        return {frame:duty.frame,roleRevision:1,keeper:'r2-orchard-laojiang',x,y};
      },
      hold:value=>freezeNative('mill',value),
    });
    custody=bindOriginalOrchardK<H>({db,room,installation,ownLocalCold,detached:()=>false,
      current:(s,recovery)=>allowedCategory('custody',recovery,s),
      currentFerry(s,root){
        const who=currentSeat(s);
        if(!who||!atStation(who.actorId,'K'))return null;
        const duty=residents?.ferryInOwnedRoot(s,root);
        return duty?.personId==='r2-orchard-ferryman'&&duty.revision===1&&duty.frame===world.frame&&
          currentSeat(s)!==null&&atStation(who.actorId,'K')?
          {frame:duty.frame,personId:'r2-orchard-ferryman',revision:1}:null;
      },
      paidMills:(s,root,j)=>production?.readForOwnedK(s,root,j)??null,
      hold:value=>freezeNative('custody',value),
      packing:{
        ownsRoot:(s,root,request,p)=>drySeal?.ownsRoot(s,root as OriginalKDryRoot,request,p)===true,
        ownsHistoryRoot:(s,root,request)=>drySeal?.ownsHistoryRoot(s,root,request)===true,
        current:(s,recovery)=>recovering(s,'seal',recovery),
        ownsDetachedRoot:()=>false,
      },
    });
    drySeal=bindOriginalKDrySeal<H>({db,room,world,scope:Object.freeze({...domain,roomId:room.id,installation}),ownLocalCold,
      ownLocalColdDeposit:(root,op,request)=>custody?.ownLocalDepositInColdRoot?.(root,op,request)??null,
      opened(p){const now=phase();return (now==='idle'||now==='active')&&
        (p==='fresh-install'?emptyInstall(now):live(now));},
      current:(s,recovery)=>recovering(s,'seal',recovery),
      originalLocal:(s,root,request,p)=>custody?.readForOwnedPacking(s,root,request,p)??null,
      originalLocalDetached:()=>null,detached:()=>false,
      ownHistory:{original:(s,root,k)=>custody?.readForOwnPackingHistory(s,root,k)??null,
        writer(a,v){const h=actor.currentSessionOf(a),p=h?pin(h):null;
          return v===visit&&p?()=>actor.currentSessionOf(a)===h&&p.current():null;}},
      ferryman:(s,root)=>residents?.ferryInOwnedRoot(s,root)??null,
      holdWriters:()=>freezeNative('seal',true),writersPaused:()=>holds.has('seal'),
      releaseOriginalHeld(root,done){
        const attempt=flight;
        if(!attempt||attempt.mode==='check'||attempt.command.op!=='dry-seal-k'||!nativeHeld||
           !equalOriginalOrchardOwnCommand(nativeHeld,attempt.command)||poisoned||!holds.has('seal')||
           drySeal?.readyToRelease(root)!==true||!seatOf(attempt.h,'idle'))return false;
        done();
        holds.delete('seal');
        if(holds.size===0)nativeHeld=null;
        return true;
      },
    },ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL);
    journal=bindOrchardOwnLocalJournalWork<H>({file:file.file,mode:file.mode,nativeRoom:room,nativeWorld:world,
      contentRevision:domain.contentRevision,installingCurrent:emptyInstall,coldCurrent:file.coldCurrent,
      readOriginalGAdmission:actor.readOriginalGAdmission,seatOf,clearFoot,holdMillWater:value=>freezeNative('water',value),
      wheat,production,custody,seal:drySeal.actions});
    bindOriginalOrchardMillInventory(room,db,world,production.bagAuthority);
    bindOriginalOrchardKInventory(room,db,world,custody.bagAuthority);
    phone=journal.bindPhoneWork({pin,held:heldFor,ownBag,
      onDuty:(s,desk)=>residents?.readOwnedShiftConversation(s,desk,ownerId,visit)?.status==='on-duty',
      readFirstSource:s=>wheat?.privateCold?.readOwnFirstSource(s)??null,
      readCurrentJ:s=>wheat?.privateCold?.readOwnCurrentJ(s)??null,
    },{pin:pinCommand});
  }
  function startShifts(){
    if(!residents||!wheat||!production||!custody||!drySeal||shifted)return false;
    residents.startShifts(root=>wheat?.ownsActiveJRoot(root)===true,
      (root,side)=>production?.ownsAttendanceRoot(root,side)===true,
      root=>custody?.ownsAttendanceRoot(root)===true||drySeal?.ownsAttendanceRoot(root)===true);
    shifted=true;
    return true;
  }
  function installFreshOriginalLeaves(){
    if(failed||installed||!idleInstall())return false;
    try{
      bindLeaves();
      if(!wheat||!journal||!production||!custody||!drySeal)return false;
      raw.transaction(()=>{
        if(!emptyInstall('active'))throw Error('Changed original fresh work root');
        wheat!.install();production!.install();custody!.install();drySeal!.installInOwnerRoot();
        if(!journal!.installFreshInOwnerRoot()||!emptyInstall('active'))throw Error('Unconfirmed original local leaf tables');
      });
      if(!idleInstall()||!journal.attachNativeWheelIdle())throw Error('Unconfirmed original wheel');
      wheat.mount();
      installed=idleInstall();
      return installed;
    }catch{failed=true;return false;}
  }
  function mountInitialOriginalShifts(){
    try{return !failed&&installed&&idleInstall()&&startShifts()&&idleInstall();}
    catch{failed=true;return false;}
  }
  function finishFreshOriginalLeaves(){
    if(failed||file.mode!=='create'||!installed||!shifted||completed||!live('idle')||!drySeal)return false;
    try{
      drySeal.bindAfterOwnerReady();
      completed=live('idle');
      return completed;
    }catch{failed=true;return false;}
  }
  function restoreTerrainInOwnerRoot(root:object,image:string){
    return !failed&&!installed&&!wheat&&file.mode==='reopen'&&ownRoot(root,'resume')&&
      terrain.restoreInOwnerRoot(root,image)&&ownRoot(root,'resume');
  }
  function prepareOriginalChapterInOwnerRoot(root:object,image:string){
    if(failed||ticket||installed||wheat||file.mode!=='reopen'||!ownRoot(root,'resume'))return false;
    ticket=holdOrchardOwnLocalJournalResume(file.file,room,world,root,image);
    return ticket!==null&&ownRoot(root,'resume');
  }
  function attachColdPassiveOriginalLeaves(frame:number,image:string){
    if(failed||installed||!ticket||file.mode!=='reopen'||world.frame!==frame||!file.coldCurrent('idle'))return false;
    try{
      bindLeaves(Object.freeze({file:file.file,nativeRoom:room,ownerId,installation,frame,
        current:file.coldCurrent,image}));
      if(!journal||!journal.bindColdAfterPreparation(ticket)||!journal.attachNativeWheelIdle()||
         !startShifts()||!file.coldCurrent('idle')||world.frame!==frame)throw Error('Original passive cold work did not attach');
      installed=true;
      return true;
    }catch{failed=true;return false;}
  }
  function resumeOriginalWorkInOwnerRoot(root:object,sections:Parameters<OriginalOwnOrchardNativeWork['resumeOriginalWorkInOwnerRoot']>[1]){
    if(failed||!installed||!shifted||completed||file.mode!=='reopen'||!ownRoot(root,'resume'))return false;
    try{
      const p=parsedProduction(sections.production);
      if(!p||!wheat?.privateCold?.resumeInOwnerRoot(root,sections.crops)||
         !production?.privateCold?.resumeInOwnerRoot(root,p[0])||!custody?.privateCold?.resumeInOwnerRoot(root,p[1])||
         !drySeal?.privateCold?.resumeInOwnerRoot(root,p[2])||!journal?.confirmColdInOwnerRoot(root,sections.chapter)||
         !ownRoot(root,'resume'))throw Error('Unconfirmed original cold work image');
      completed=true;
      return true;
    }catch{failed=true;return false;}
  }
  function mayAdvanceNativeWork(){return ready()&&!flight&&free();}
  function mayBeginNativeAction(h:H,c:OrchardOwnCommand){
    return mayAdvanceNativeWork()&&!!readOriginalOrchardOwnCommand(c)&&!!pin(h);
  }
  function run(h:H,c:OrchardOwnCommand,mode:Mode,observeFreshJ?:(frame:number)=>void):OrchardOwnOutcome{
    if(!ready()||!phone||flight||!seatOf(h,'idle')||!readOriginalOrchardOwnCommand(c))return unsure;
    if(mode==='act'&&!free())return unsure;
    if(mode==='settle'&&(poisoned||!nativeHeld||!equalOriginalOrchardOwnCommand(nativeHeld,c)))return unsure;
    const next=Object.freeze({h,command:Object.freeze({...c}),mode});
    flight=next;
    try{
      const listener=mode==='act'&&c.op==='reserve-j'&&observeFreshJ?pinFreshJListener(h,c):null;
      const word:{frame:number|null}={frame:null};
      const result=mode==='act'?phone.dispatchOwn(h,c,listener?(receipt,request,frame)=>{
        word.frame=listener.afterword(receipt,request,frame);
      }:undefined):mode==='check'?phone.readOwnResult(h,c):phone.settleHeld(h,c);
      if(!poisoned&&flight===next&&seatOf(h,'idle')){
        try{
          if(result==='committed'&&listener&&word.frame!==null&&listener.current())observeFreshJ?.(word.frame);
        }catch{/* Display cannot change the old result. */}
        return result;
      }
      return unsure;
    }catch{return unsure;}
    finally{if(flight===next)flight=null;else poisoned=true;}
  }
  function canCapture(root:object){return started('active')&&!flight&&free()&&ownRoot(root,'capture');}
  function captureProductionInOwnerRoot(root:object){
    if(!canCapture(root))return null;
    const mill=production?.privateCold?.captureInOwnerRoot(root),k=custody?.privateCold?.captureInOwnerRoot(root),
      seal=drySeal?.privateCold?.captureInOwnerRoot(root);
    if(!mill||!k||!seal||!canCapture(root))return null;
    return JSON.stringify([productionTag,mill,k,seal]);
  }
  return Object.freeze({installFreshOriginalLeaves,mountInitialOriginalShifts,finishFreshOriginalLeaves,
    restoreTerrainInOwnerRoot,prepareOriginalChapterInOwnerRoot,attachColdPassiveOriginalLeaves,resumeOriginalWorkInOwnerRoot,
    ready,mayAdvanceNativeWork,mayBeginNativeAction,
    readOwnStage:(s:H)=>ready()&&!flight?phone?.readOwnStage(s)??null:null,
    readOwnDuty,
    dispatchOwn:(s:H,c:OrchardOwnCommand,observeFreshJ?:(frame:number)=>void)=>run(s,c,'act',observeFreshJ),
    readOwnResult:(s:H,c:OrchardOwnCommand)=>run(s,c,'check'),
    finishOriginalHeld:(s:H,c:OrchardOwnCommand)=>run(s,c,'settle'),
    captureTerrainInOwnerRoot:(root:object)=>canCapture(root)?terrain.captureInOwnerRoot(root,clock.nowMs()):null,
    captureCropsInOwnerRoot:(root:object)=>canCapture(root)?wheat?.privateCold?.captureInOwnerRoot(root)??null:null,
    captureChapterInOwnerRoot:(root:object)=>canCapture(root)?journal?.captureInOwnerRoot(root)??null:null,
    captureProductionInOwnerRoot,
    captureResidentsLastInOwnerRoot:(root:object)=>canCapture(root)?residents?.captureInOwnerRoot?.(root)??null:null,
    retireConfirmedNativeResidents(){
      if(retired||!file.terminalConfirmed()||!completed||!residents)throw Error('Original native residents did not reach confirmed terminal');
      residents.stop();retired=true;
    },
  });
}
