/** Server-only adapter for an already authenticated, serialized transport.
 * Neither a connection nor a handle may be read from a browser payload. */
import { randomUUID } from 'node:crypto';
import { dawnBenchRequest } from './r2_dawn_bench.ts';
import { ORIGINAL_FIRST_CHAPTER_SEAT_STATE,ORIGINAL_FIRST_CHAPTER_VIEW,
  type OriginalDawnView,type OriginalFirstChapterFrame,type OriginalFirstChapterSeatState } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { BASE_MOVE_SPEED,TICK_MS } from '../../../shared/types/physics.ts';
import { ORIGINAL_DAWN_ACTION_SITE,ORIGINAL_DAWN_HEIGHT,ORIGINAL_DAWN_SCENE,ORIGINAL_DAWN_WIDTH,
  originalDawnActions,readOriginalDawnInput,type OriginalDawnAck,type OriginalDawnBoard,type OriginalDawnFoot,
  type OriginalDawnFrame,type OriginalDawnInteraction,type OriginalDawnOutcome } from '../../../shared/types/r2_original_dawn_play.ts';
import { pinOriginalLowlandsVerifiedTransport } from './r2_lowlands_verified_provider.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { claimFreshOriginalFormalLowlandsFile, type FormalOriginalFileProof,
  type FreshOriginalFormalLowlandsFile } from '../db/driver.sqlite.ts';
import { selectOriginalFormalDirectMiddleware,originalFormalMiddlewarePolicy,type OriginalFormalSelectedMiddleware } from './r2_lowlands_trusted_upgrade_bridge.ts';
import type { TLSSocket } from 'node:tls';
import { assembleOriginalFormalExclusiveLowlandsRuntime, assembleR2LowlandsRuntime,assembleR2LowlandsCreekKilnSouth,type R2LowlandsAuthority,
  type CreekKilnSouthAuthority,type CreekKilnSouthSelection } from './r2_lowlands_runtime.ts';
import type { FormalDawnCreekDomain, TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import type { OriginalCreekMeterGuideObservation,OriginalOwnFormalLiveStatus,OriginalOwnFormalStatusObservation } from './r2_original_own_native_status.ts';
import { ORIGINAL_CREEK_WORKING_METER_GUIDE,type OriginalCreekWorkingMeterGuideFrame } from '../../../shared/types/r2_original_creek_working_meter_guide.ts';
import { describeOriginalOwnFormalCampaignWork } from './r2_original_own_campaign_work.ts';
import { ORIGINAL_WEST_ROUND_TRIP,ORIGINAL_WEST_SCENE,ORIGINAL_WEST_RESULT,ORIGINAL_CREEK_FIRST_OBSERVATIONS,
  ORIGINAL_WEST_OBSERVATION_RESULT,readOriginalWestRoundTripInput,readOriginalWestRoundTripScene,
  type OriginalWestRoundTripAck,type OriginalWestRoundTripFrame,type OriginalWestRoundTripSceneObservation,
  type OriginalWestRoundTripLocation,type OriginalWestRoundTripInput,type OriginalWestRoundTripOutput,
  type OriginalWestRoundTripResult,type OriginalWestObservationMark,type OriginalWestObservationStatus,
  type OriginalWestObservationResult } from '../../../shared/types/r2_original_west_round_trip.ts';

export type LowlandsGrant=Readonly<FormalDawnCreekDomain & {actorId:string;grantId:string}>;
type Presence<C>=Readonly<{state:'live';connection:C}>|Readonly<{state:'grace'|'revoked'|'unknown'}>;
/** A grant is stable across reconnects, unique per authorization, and revoked
 * permanently on expiration. Connection identity must be unique per socket. */
export interface LowlandsConnectionHost<C extends object> extends Omit<R2LowlandsAuthority<C,C>,
    'admissionOf'|'seatOf'|'currentSessionOf'|'detachedVisit'|'displayBound'|'originalAdmissionTransportClosed'|
    'originalAdmissionAwaitingPhysicalClose'> {
  resolve(connection:C):LowlandsGrant|null;
  presence(grant:LowlandsGrant):Presence<C>;
}
declare const marker:unique symbol;
export type LowlandsHandle=Readonly<{[marker]:true}>;
type Binding<C>={connection:C;handle:LowlandsHandle};
type Slot<C>={grant:LowlandsGrant;seat:TrustedDawnCreekSeat;binding:Binding<C>|null;parked:boolean};
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(v);
const handle=()=>Object.freeze({}) as LowlandsHandle;

type ConnectionOptions=Omit<Parameters<typeof assembleR2LowlandsRuntime>[0],'recoverCreekRouteIndex'|'orchardPersonalChapter'>;
type SouthProvider<C extends object>=LowlandsConnectionHost<C>&Pick<CreekKilnSouthAuthority<C,C>,
  'openedCreekKilnSouth'|'mayDepartToKilnSouth'>;
type SouthIngress<C extends object>=Readonly<{choice:CreekKilnSouthSelection;host:SouthProvider<C>}>;
export function assembleR2LowlandsConnections<C extends object>(options:ConnectionOptions,host:LowlandsConnectionHost<C>){
  return assembleR2LowlandsConnectionsCore(options,host,null);
}
/** An explicit, already verified server-side connection provider for the new
 * local K0 scope. This function is not a network listener or message route. */
export function assembleR2LowlandsCreekKilnSouthConnections<C extends object>(
    options:ConnectionOptions,host:SouthProvider<C>,choice:CreekKilnSouthSelection){
  return assembleR2LowlandsConnectionsCore(options,host,Object.freeze({host,choice:Object.freeze({...choice})}));
}
/** Explicit server-only native assembly. No default owner file, middleware,
 * listener, restart or transport is chosen here. Old adapters never use it. */
export function assembleOriginalFormalLowlandsConnections(options:ConnectionOptions,
    host:LowlandsConnectionHost<TLSSocket>,file:FreshOriginalFormalLowlandsFile,exactMiddleware:object,
    selectedFirstOwnWestRoundtrip?:typeof ORIGINAL_WEST_ROUND_TRIP,
    selectedFirstOwnCreekObservations?:typeof ORIGINAL_CREEK_FIRST_OBSERVATIONS){
  if(selectedFirstOwnWestRoundtrip!==undefined&&selectedFirstOwnWestRoundtrip!==ORIGINAL_WEST_ROUND_TRIP)
    throw Error('Unknown original first WEST selection');
  if(selectedFirstOwnCreekObservations!==undefined&&(selectedFirstOwnWestRoundtrip!==ORIGINAL_WEST_ROUND_TRIP||
      selectedFirstOwnCreekObservations!==ORIGINAL_CREEK_FIRST_OBSERVATIONS))
    throw Error('Unknown original first Creek observation selection');
  const ingress=selectOriginalFormalDirectMiddleware(exactMiddleware,options.db,options.domain,host);
  if(!ingress)throw Error('No configured original formal direct middleware on the selected file');
  const owner=claimFreshOriginalFormalLowlandsFile(file,options.db,options.ownerId,options.domain);
  if(!owner)throw Error('No fresh original formal owner claim on this connection');
  return assembleR2LowlandsConnectionsCore(options,host,null,Object.freeze({owner,ingress,
    westFirst:selectedFirstOwnWestRoundtrip===ORIGINAL_WEST_ROUND_TRIP,
    westObserve:selectedFirstOwnCreekObservations===ORIGINAL_CREEK_FIRST_OBSERVATIONS}));
}
function assembleR2LowlandsConnectionsCore<C extends object>(
    options:ConnectionOptions,host:LowlandsConnectionHost<C>,south:SouthIngress<C>|null,
    formal:Readonly<{owner:FormalOriginalFileProof;ingress:OriginalFormalSelectedMiddleware;
      westFirst:boolean;westObserve:boolean}>|null=null){
  const domain=Object.freeze({...options.domain}),selectedOwner=south===null?null:options.ownerId;
  const originalRaw=options.db;
  const directPolicy=formal===null?null:originalFormalMiddlewarePolicy(formal.ingress);
  if(formal!==null&&!directPolicy)throw Error('No exact original formal provider policy');
  // Only the explicit TLSSocket-typed factory can set formal; read() also
  // checks the real socket. Keep the original policy functions, not wrappers.
  const verification:Pick<LowlandsConnectionHost<C>,'resolve'|'presence'|'hasOwnCharacter'>=
    directPolicy===null?host:directPolicy as unknown as Pick<LowlandsConnectionHost<C>,'resolve'|'presence'|'hasOwnCharacter'>;
  const slots=new Map<string,Slot<C>>();
  const index=new WeakMap<LowlandsHandle,Slot<C>>();
  // Reverse ownership is only by the actual in-process connection object.
  const physicalBindings=new WeakMap<C,Slot<C>>();
  const closed=new WeakSet<C>();
  // A deliberate, confirmed departure holds this exact C until its actual
  // physical close. This is separate from revocation and ordinary grace.
  const originalOwnDepartures=new WeakMap<C,Readonly<{actor:string;handle:LowlandsHandle;current():boolean}>>();
  const originalOwnPending=new Map<string,C>();
  let originalOwnDepartureHeld=false;
  // A genuine committed original first Dawn arrival may lose C before H
  // exists. Its unbound slot is not a physical close receipt by itself.
  type FirstDawnClose=Readonly<{connection:C;slot:Slot<C>;grant:LowlandsGrant;seat:TrustedDawnCreekSeat;current():boolean}>;
  let firstDawnAwaitingClose:FirstDawnClose|null=null,firstDawnCloseHeld=false;
  // Only the explicitly selected first original WEST carrier. A known
  // target is not an input handle; a held transfer is never a new attempt.
  const westSelected=formal?.westFirst===true;
  const westObserveSelected=westSelected&&formal?.westObserve===true;
  type ObservationNativeResult=Readonly<{status:OriginalWestObservationStatus;
    readback?:()=>Readonly<{status:OriginalWestObservationStatus}>}>;
  type ObservationFlight={slot:Slot<C>;binding:Binding<C>;grant:LowlandsGrant;seat:TrustedDawnCreekSeat;
    viewEpoch:string;ref:string;mark:OriginalWestObservationMark;phase:'invoking'|'held';
    readback?:ObservationNativeResult['readback'];knownDenial?:true;knownStatus?:KnownObservationStatus};
  type KnownObservationStatus=Exclude<OriginalWestObservationStatus,'held'>;
  // The last known receipt belongs to only this exact old physical binding.
  // It is a read-only recovery hint, never another observation or writer.
  let lastObservation:Readonly<{flight:ObservationFlight;status:KnownObservationStatus}>|null=null;
  // Not a crossing, new grant, or general recovery API. Only an actual prior
  // selected observation whose result is unknown may hold this old C/H.
  let observationFlight:ObservationFlight|null=null;
  type WestFlight={slot:Slot<C>;binding:Binding<C>;grant:LowlandsGrant;from:TrustedDawnCreekSeat;
    ref:string;request:string;phase:'invoking'|'held'|'closing';target?:TrustedDawnCreekSeat};
  let westFlight:WestFlight|null=null,westCloseHeld=false;
  // Only a positively known no-crossing on the original actual C/H and
  // view epoch. A lost negative reply never runs the crossing again.
  type KnownWestNoCross=Readonly<{attempt:WestFlight;viewEpoch:string}>;
  let lastWestNoCross:KnownWestNoCross|null=null;
  let westRetained:Readonly<{grantId:string;seat:TrustedDawnCreekSeat}>|null=null;
  const westAttemptRefs=new Set<string>();
  function westLocation(seat:TrustedDawnCreekSeat):OriginalWestRoundTripLocation|null{
    return seat.region==='dawn-town'&&(seat.visit===0||seat.visit===2)?Object.freeze({region:seat.region,visit:seat.visit}):
      seat.region==='creek-bay'&&seat.visit===1?Object.freeze({region:seat.region,visit:seat.visit}):null;
  }
  let busy=false,draining=false;
  let joining:{connection:C;grant:LowlandsGrant}|null=null;
  function read(c:C):LowlandsGrant|null {
    try {
      if(!c||typeof c!=='object'||closed.has(c)||(formal!==null&&(!isOriginalDirectTlsHttp1Socket(c)||
          originalOwnDepartureHeld||originalOwnDepartures.has(c)||firstDawnCloseHeld||firstDawnAwaitingClose!==null||
          westCloseHeld||westFlight!==null&&(westFlight.phase==='closing'||westFlight.binding.connection!==c)||
          observationFlight!==null&&(observationFlight.phase!=='invoking'||!busy||observationFlight.binding.connection!==c))))return null;
      const a=verification.resolve(c);
      if(!a||!key(a.actorId)||!key(a.grantId)||(selectedOwner!==null&&a.actorId!==selectedOwner)||
          westSelected&&a.actorId!==formal?.owner.ownerId||a.worldNamespace!==domain.worldNamespace||
          a.worldSaveId!==domain.worldSaveId||a.saveEpoch!==domain.saveEpoch||
          a.contentRevision!==domain.contentRevision)return null;
      if(formal!==null&&originalOwnPending.has(a.actorId))return null;
      const grant=Object.freeze({...domain,actorId:a.actorId,grantId:a.grantId});
      const p=verification.presence(grant);
      return p.state==='live'&&p.connection===c&&!closed.has(c)?grant:null;
    } catch {return null;}
  }
  function matches(c:C,g:LowlandsGrant) {
    const a=read(c);
    return !!a&&a.actorId===g.actorId&&a.grantId===g.grantId;
  }
  function online(slot:Slot<C>|undefined) {
    if(!slot||slots.get(slot.grant.actorId)!==slot)return null;
    const b=slot.binding;
    return b&&matches(b.connection,slot.grant)&&slot.binding===b?b:null;
  }
  function owner(h:LowlandsHandle) {
    const slot=index.get(h);
    return slot&&online(slot)?.handle===h?slot:null;
  }
  function detach(slot:Slot<C>) {
    const b=slot.binding;
    if(b){
      index.delete(b.handle);
      if(physicalBindings.get(b.connection)===slot)physicalBindings.delete(b.connection);
    }
    slot.binding=null;
  }
  function bind(slot:Slot<C>,connection:C) {
    detach(slot);
    const h=handle();
    slot.binding={connection,handle:h};
    slot.parked=false;
    index.set(h,slot);
    physicalBindings.set(connection,slot);
    return h;
  }
  function detached(slot:Slot<C>):'grace'|'revoked'|'unknown' {
    if(slot.binding||slots.get(slot.grant.actorId)!==slot)return 'unknown';
    try {
      const p=verification.presence(slot.grant);
      return p.state==='revoked'||p.state==='grace'?p.state:'unknown';
    } catch {return 'unknown';}
  }
  // Delegate explicitly so hosts can implement their verifier and policy
  // methods on a prototype. No optional capability is implicitly enabled.
  const ownerAuthority:R2LowlandsAuthority<LowlandsHandle,C>={
    opened:()=>host.opened(),
    ...(host.openedCreekWindpassFirstLoop?{
      openedCreekWindpassFirstLoop:()=>host.openedCreekWindpassFirstLoop?.()??null,
    }:{}),
    ...(host.mayDepartToWindpass?{
      mayDepartToWindpass:(h:LowlandsHandle,seat:TrustedDawnCreekSeat)=>{
        const slot=owner(h),binding=slot?.binding;
        return !!slot&&!!binding&&slot.seat.actorId===seat.actorId&&slot.seat.region===seat.region&&
          slot.seat.visit===seat.visit&&host.mayDepartToWindpass?.(binding.connection,seat)===true&&owner(h)===slot;
      },
    }:{}),
    ...(host.openedWindpassBambooWalk?{
      openedWindpassBambooWalk:()=>host.openedWindpassBambooWalk?.()??null,
    }:{}),
    ...(host.mayWalkWindpassBamboo?{
      mayWalkWindpassBamboo:(h:LowlandsHandle,seat:TrustedDawnCreekSeat)=>{
        const slot=owner(h),binding=slot?.binding;
        return !!slot&&!!binding&&slot.seat.actorId===seat.actorId&&slot.seat.region===seat.region&&
          slot.seat.visit===seat.visit&&host.mayWalkWindpassBamboo?.(binding.connection,seat)===true&&owner(h)===slot;
      },
    }:{}),
    ...(host.maySealOriginalOrchardK?{
      maySealOriginalOrchardK:(h:LowlandsHandle,seat:TrustedDawnCreekSeat)=>{
        const slot=owner(h),binding=slot?.binding;
        return !!slot&&!!binding&&slot.seat.actorId===seat.actorId&&slot.seat.region===seat.region&&
          slot.seat.visit===seat.visit&&host.maySealOriginalOrchardK?.(binding.connection,seat)===true&&owner(h)===slot;
      },
    }:{}),
    displayBound:h=>index.get(h)?.binding?.handle===h,
    admissionOf(c) {
      const ticket=joining;
      return ticket&&ticket.connection===c&&matches(c,ticket.grant)?ticket.grant:null;
    },
    originalAdmissionTransportClosed(c,actor) {
      return joining?.connection===c&&joining.grant.actorId===actor&&closed.has(c);
    },
    ...(formal===null?{}:{originalAdmissionAwaitingPhysicalClose(c:C,actor:string){
      // joining is created only from read()'s same genuinely verified C.
      // Node may enter native destruction before its actual close event.
      return actor===formal.owner.ownerId&&joining?.connection===c&&joining.grant.actorId===actor&&
        !closed.has(c)&&!slots.has(actor)&&!physicalBindings.has(c)&&(c as unknown as TLSSocket).destroyed===true;
    }}),
    seatOf:h=>owner(h)?.seat??null,
    currentSessionOf:actor=>online(slots.get(actor))?.handle??null,
    detachedVisit(actor,region,visit) {
      const slot=slots.get(actor);
      return slot&&slot.seat.region===region&&slot.seat.visit===visit?detached(slot):'unknown';
    },
    hasOwnCharacter:a=>verification.hasOwnCharacter(a),
    mayOperatePublicWater:a=>host.mayOperatePublicWater(a),
    hasActiveAxeLoan:a=>host.hasActiveAxeLoan(a),
    partyFor:a=>host.partyFor(a),
    partyCompletion:e=>host.partyCompletion(e),
    mayInstallFormalPost:()=>host.mayInstallFormalPost?.()===true,
    ...(host.mayOperateCourierSluice?{
      mayOperateCourierSluice:(a:string)=>host.mayOperateCourierSluice!(a),
    }:{}),
    courierRecoveryStatus(h,seat,seq) {
      const b=owner(h)?.binding;
      return b?host.courierRecoveryStatus?.(b.connection,seat,seq)??'unknown':'unknown';
    },
    mayCraftDawn(h,actor,visit,product) {
      const b=owner(h)?.binding;
      return !!b&&host.mayCraftDawn?.(b.connection,actor,visit,product)===true;
    },
  };
  const runtime=formal?assembleOriginalFormalExclusiveLowlandsRuntime<LowlandsHandle,C>(
      options,ownerAuthority,formal.owner,formal.ingress,formal.westFirst,formal.westObserve):
    south===null?assembleR2LowlandsRuntime<LowlandsHandle,C>(options,ownerAuthority):
    assembleR2LowlandsCreekKilnSouth<LowlandsHandle,C>(options,{
      ...ownerAuthority,
      openedCreekKilnSouth:()=>south.host.openedCreekKilnSouth(),
      mayDepartToKilnSouth(h,seat){
        const slot=owner(h),binding=slot?.binding;
        return !!slot&&!!binding&&seat.actorId===selectedOwner&&slot.seat.actorId===seat.actorId&&
          slot.seat.region===seat.region&&slot.seat.visit===seat.visit&&
          south.host.mayDepartToKilnSouth(binding.connection,seat)===true&&owner(h)===slot;
      },
    },south.choice);
  type FirstLoopPort=NonNullable<typeof runtime.creekWindpassFirstLoop>;
  type SouthLoopPort=NonNullable<typeof runtime.creekKilnSouthFirstLoop>;
  function moveBinding(slot:Slot<C>,result:ReturnType<typeof runtime.crossOwn>|ReturnType<FirstLoopPort['crossOwn']>|
      ReturnType<SouthLoopPort['crossOwn']>) {
    if(result.status==='crossed'&&result.visit!==slot.seat.visit){
      // Keep the new visit even if the transport disappears before handshake.
      // The old handle is never promoted into the next region.
      detach(slot);
      slot.parked=false;
      slot.seat=Object.freeze({...domain,actorId:slot.grant.actorId,region:result.region,visit:result.visit});
    }
  }
  function rememberFirstDawnAwaitingClose(slot:Slot<C>,c:C,grant:LowlandsGrant){
    try{
      if(formal===null||firstDawnAwaitingClose!==null||firstDawnCloseHeld||
          grant.actorId!==formal.owner.ownerId||slot.grant!==grant||slot.seat.actorId!==grant.actorId||
          slot.seat.region!=='dawn-town'||slot.seat.visit!==0||slot.binding!==null||
          slot.parked||slots.get(grant.actorId)!==slot||physicalBindings.has(c)||closed.has(c)||
          (c as unknown as TLSSocket).destroyed!==true)return false;
      const opened=runtime.readOriginalFormalInstallation?.();
      if(!opened||opened.raw!==originalRaw||opened.ownerId!==grant.actorId)return false;
      const seat=slot.seat,native=runtime.pinOriginalPublishedCharacterWriter(seat,opened.installation);
      const live=native?.ownLiveState();
      if(!native||!live||live.value.region!=='dawn-town'||live.value.visit!==0)return false;
      const current=()=>slot.grant===grant&&slot.seat===seat&&slots.get(grant.actorId)===slot&&
        slot.binding===null&&!slot.parked&&!physicalBindings.has(c)&&
        (c as unknown as TLSSocket).destroyed===true&&native()&&live.current();
      if(!current())return false;
      firstDawnAwaitingClose=Object.freeze({connection:c,slot,grant,seat,current});
      return true;
    }catch{return false;}
  }
  function settle(slot:Slot<C>) {
    const {actorId:actor,region,visit}=slot.seat;
    if(slot.binding){
      if(online(slot))return 'live' as const;
      // An unreadable verifier blocks actions, but cannot tear down a member.
      let p:Presence<C>;
      try {p=verification.presence(slot.grant);} catch {return 'unknown' as const;}
      if(p.state!=='grace'&&p.state!=='revoked')return 'unknown' as const;
      detach(slot);
    }
    const mode=detached(slot);
    if(mode==='unknown')return mode;
    if(mode==='grace'&&slot.parked)return 'parked' as const;
    if(mode==='revoked'){
      const outcome=runtime.settleRevokedCrossing(actor,region,visit);
      if(outcome?.status==='crossing-commit-unconfirmed'||outcome?.status==='windpass-crossing-unconfirmed'||
          outcome?.status==='creek-kiln-south-crossing-unconfirmed')return 'pending' as const;
      // Bind only the durable visit for cleanup. No live handle is issued.
      // A failed final save must retain this exact visit for the next sweep.
      if(outcome?.status==='crossed')moveBinding(slot,outcome);
    }
    if(!runtime.settleDetached(actor,slot.seat.region,slot.seat.visit,mode))return 'pending' as const;
    if(mode==='revoked'){
      slots.delete(actor);
      return 'released' as const;
    }
    slot.parked=true;
    return 'parked' as const;
  }
  /** An old handle is not evidence that a new/other socket closed.
   * The original device event may separately supply its exact object. */
  function settleClosedBinding(slot:Slot<C>,b:Binding<C>){
    if(slot.binding!==b||index.get(b.handle)!==slot)return 'stale' as const;
    closed.add(b.connection);
    detach(slot);
    if(busy)return 'pending' as const;
    busy=true;
    try {return settle(slot);} catch {return 'pending' as const;}
    finally {busy=false;}
  }

  function westRetainedHistory(seat:TrustedDawnCreekSeat):(()=>boolean)|null{
    if(!westSelected||seat.actorId!==formal?.owner.ownerId||!westLocation(seat)||
        (seat.region!=='dawn-town'&&seat.region!=='creek-bay'))return null;
    return runtime.pinOriginalWestFirstRetainedVisit?.(seat.actorId,seat.region,seat.visit)??null;
  }
  /** Capture the actual new native writer, not the old live H or a durable
   * visit row alone. Refetch for the real close; a frame may have advanced. */
  function westTargetCurrent(seat:TrustedDawnCreekSeat):boolean{
    try{
      const opened=runtime.readOriginalFormalInstallation?.(),history=westRetainedHistory(seat);
      if(!opened||opened.raw!==originalRaw||opened.ownerId!==seat.actorId||!history?.())return false;
      const native=runtime.pinOriginalPublishedCharacterWriter(seat,opened.installation),live=native?.ownLiveState();
      return !!live&&live.value.region===seat.region&&live.value.visit===seat.visit&&
        native?.()===true&&live.current()&&history();
    }catch{return false;}
  }
  function settleWestPhysicalClose(connection:C,p:WestFlight){
    const hold=()=>{westCloseHeld=true;return 'pending' as const;};
    // A real lost unresolved C must never be substituted by a new H or a
    // fake grace. Only the known committed target can use this close path.
    if(westFlight!==p||p.binding.connection!==connection||p.phase!=='closing'||!p.target||
        busy||closed.has(connection)||(connection as unknown as TLSSocket).destroyed!==true){
      if((connection as unknown as TLSSocket).destroyed===true){
        closed.add(connection);
        if(p.slot.binding===p.binding)detach(p.slot);
      }
      return hold();
    }
    closed.add(connection);busy=true;
    try{
      const t=p.target,own=()=>westFlight===p&&p.slot.grant===p.grant&&p.slot.seat===t&&
        slots.get(p.grant.actorId)===p.slot&&p.slot.binding===null&&!p.slot.parked&&
        !physicalBindings.has(connection)&&!index.has(p.binding.handle)&&
        westRetained?.grantId===p.grant.grantId&&westRetained.seat===t;
      if(!own()||!westTargetCurrent(t)||!own())return hold();
      // Provider observation happened first on the actual closed C. The old
      // settle path alone obtains grace or permanent revoke and saves target.
      const settled=settle(p.slot);
      if((settled!=='parked'&&settled!=='released')||westFlight!==p||p.slot.binding!==null||
          physicalBindings.has(connection)||index.has(p.binding.handle)||
          (settled==='parked'?slots.get(p.grant.actorId)!==p.slot||!p.slot.parked:slots.has(p.grant.actorId)))return hold();
      westFlight=null;
      return settled;
    }catch{return hold();}finally{busy=false;}
  }
  /** Trusted transport lifecycle only. The event carries the actual native
   * connection even before a handle is published or in the interval after
   * a committed crossing when its old handle is deliberately invalid. */
  function observePhysicalConnectionClosed(connection:C){
    if(!connection||typeof connection!=='object')return 'stale' as const;
    if(formal!==null){
      if(westSelected){
        const observed=observationFlight;
        if(observed?.binding.connection===connection){
          // Preserve the exact unknown operation. The real old physical loss
          // is not a rollback, readback, new H, or authority to begin again.
          if((connection as unknown as TLSSocket).destroyed===true){closed.add(connection);observed.phase='held';}
          return 'pending' as const;
        }
        if(lastObservation?.flight.binding.connection===connection&&
            (connection as unknown as TLSSocket).destroyed===true)lastObservation=null;
        if(lastWestNoCross?.attempt.binding.connection===connection&&
            (connection as unknown as TLSSocket).destroyed===true)lastWestNoCross=null;
        if(westCloseHeld){closed.add(connection);return 'pending' as const;}
        const p=westFlight;
        if(p!==null&&p.binding.connection===connection)return settleWestPhysicalClose(connection,p);
      }
      if(originalOwnDepartureHeld||firstDawnCloseHeld){closed.add(connection);return 'pending' as const;}
      const departure=originalOwnDepartures.get(connection);
      if(departure){
        // This internal callback must be from the one true accepted native
        // TLS socket. "No binding" alone is never this receipt.
        if((connection as unknown as TLSSocket).destroyed!==true||
            originalOwnPending.get(departure.actor)!==connection||slots.has(departure.actor)||
            physicalBindings.has(connection)||index.has(departure.handle)||!departure.current()){
          originalOwnDepartureHeld=true;return 'pending' as const;
        }
        closed.add(connection);originalOwnDepartures.delete(connection);originalOwnPending.delete(departure.actor);
        return 'released' as const;
      }
      const first=firstDawnAwaitingClose;
      if(first?.connection===connection){
        const hold=()=>{firstDawnCloseHeld=true;return 'pending' as const;};
        // This is the real accepted C's actual close notification. The
        // original provider must independently report grace or true revoke;
        // a destroyed flag, absence or an unbound slot alone cannot settle.
        if(busy||closed.has(connection)||(connection as unknown as TLSSocket).destroyed!==true)return hold();
        closed.add(connection);
        busy=true;
        try{
          if(firstDawnAwaitingClose!==first||!first.current())return hold();
          const result=settle(first.slot);
          if(result!=='parked'&&result!=='released')return hold();
          if(firstDawnAwaitingClose!==first||first.slot.binding!==null||physicalBindings.has(connection)||
             (result==='parked'?slots.get(first.grant.actorId)!==first.slot||!first.slot.parked:
              slots.has(first.grant.actorId)))return hold();
          firstDawnAwaitingClose=null;
          return result;
        }catch{return hold();}finally{busy=false;}
      }
    }
    closed.add(connection);
    const slot=physicalBindings.get(connection),b=slot?.binding;
    if(!slot||!b||b.connection!==connection)return 'unbound-connection-closed' as const;
    return settleClosedBinding(slot,b);
  }
  type Recovery=Readonly<{kind:'bench'|'crossing'|'wheat'|'crop'|'mill'|'windpass-first-loop'|'orchard-k'|
    'orchard-k-dry-seal'|'creek-kiln-south-first-loop';request:string}>;
  function attach(c:C,recovery?:Recovery) {
    if(draining)return deny('rooms-closing');
    if(busy)return deny('connection-busy');
    busy=true;
    try {
      const grant=read(c);
      if(!grant)return deny('no-verified-connection');
      const actor=grant.actorId;
      let slot=slots.get(actor);
      // This first carrier never accepts an arbitrary old recovery, actor,
      // later visit or new login as a substitute for its original grant.
      if(westSelected){
        const expected=westRetained?.seat;
        if(recovery!==undefined||westCloseHeld||westFlight!==null||observationFlight!==null||actor!==formal?.owner.ownerId||
            westRetained!==null&&westRetained.grantId!==grant.grantId||
            slot!==undefined&&(slot.grant.grantId!==grant.grantId||!westLocation(slot.seat)||
              (expected?slot.seat.region!==expected.region||slot.seat.visit!==expected.visit:slot.seat.visit!==0))||
            (expected??slot?.seat)!==undefined&&!westRetainedHistory((expected??slot?.seat)!)?.())
          return deny('no-verified-connection');
      }
      // Replacing a grant requires explicit final revocation and saving its
      // visit first. Loss of verification, a timeout or a new login cannot do it.
      if(slot&&slot.grant.grantId!==grant.grantId){
        if(settle(slot)!=='released')return deny('previous-grant-not-retired');
        slot=undefined;
      }
      if(!matches(c,grant))return deny('changed-connection');
      if(recovery){
        if(!slot||!(recovery.kind==='bench'||recovery.kind==='wheat'||recovery.kind==='crop'||
            (recovery.kind==='mill'&&runtime.firstMill!==undefined)||
            (recovery.kind==='orchard-k'&&runtime.firstK!==undefined)||
            (recovery.kind==='orchard-k-dry-seal'&&runtime.firstKDrySeal!==undefined)?dawnBenchRequest(recovery.request):
            (recovery.kind==='crossing'||recovery.kind==='windpass-first-loop'&&runtime.creekWindpassFirstLoop!==undefined||
             recovery.kind==='creek-kiln-south-first-loop'&&south!==null&&runtime.creekKilnSouthFirstLoop!==undefined)&&key(recovery.request)))
          return deny('no-previous-visit');
        // A temporary identity may only reconcile the original durable request.
        // Never expose it to the transport or turn it into the input handle.
        const temp=bind(slot,c);
        try {
          if(recovery.kind==='crossing')moveBinding(slot,runtime.reconcileCrossing(temp,recovery.request));
          else if(recovery.kind==='windpass-first-loop'){
            const report=runtime.creekWindpassFirstLoop?.reconcileOwn(temp,recovery.request);
            if(report)moveBinding(slot,report);
          }
          else if(recovery.kind==='creek-kiln-south-first-loop'){
            const report=south===null?null:runtime.creekKilnSouthFirstLoop?.reconcileOwn(temp,recovery.request);
            if(report)moveBinding(slot,report);
          }
          else if(recovery.kind==='crop')runtime.firstWheat?.crops.reconcile(temp,recovery.request);
          else if(recovery.kind==='mill'){
            runtime.firstMill?.reconcile(temp,recovery.request);
            const cold=runtime.firstMill?.readOwn(temp,recovery.request);
            if(cold?.status==='own-orchard-mill-cold-only')return cold;
          }
          else if(recovery.kind==='orchard-k'){
            runtime.firstK?.reconcile(temp,recovery.request);
            const cold=runtime.firstK?.readOwn(temp,recovery.request);
            if(cold?.status==='own-orchard-k-cold-only')return cold;
          }
          else if(recovery.kind==='orchard-k-dry-seal')runtime.firstKDrySeal?.reconcile(temp,recovery.request);
          else if(recovery.kind==='wheat')runtime.firstWheat?.reconcile(temp,recovery.request);
          else runtime.dawn.reconcileBench(temp,recovery.request);
        } finally {detach(slot);}
      }
      joining={connection:c,grant};
      // A retained slot already proved its visit. A confirmed recovery above
      // may update it; neither the socket payload nor a new row may replace it.
      const joined=runtime.materializeOwn(c,slot?.seat??(westSelected?westRetained?.seat:undefined));
      if(joined.status==='committed-unbound-member'){
        // Keep only the current captured original grant and no input handle.
        // The same provider still decides grace or permanent revocation.
        const seat=Object.freeze({...domain,actorId:actor,region:joined.region,visit:joined.visit});
        const retained:Slot<C>={grant,seat,binding:null,parked:false};
        slots.set(actor,retained);
        // The runtime mints this claim solely after its complete #881
        // native cold+hot first-arrival proof under formal owner scope.
        // All other committed-unbound / already observed cases stay old.
        if(runtime.claimOriginalFormalFirstDawnAwaitingClose?.(joined,c,actor)===true&&
            (slot!==undefined||!rememberFirstDawnAwaitingClose(retained,c,grant)))firstDawnCloseHeld=true;
        return deny('changed-visit-or-connection');
      }
      if(joined.status!=='live-member')return joined;
      if(!slot){
        const seat=Object.freeze({...domain,actorId:actor,region:joined.region,visit:joined.visit});
        slot={grant,seat,binding:null,parked:false};
        slots.set(actor,slot);
      }
      if(westSelected){
        // Actual native joined result and existing first WEST history are
        // independently proved prior to publishing any new physical H.
        const retained=westRetained?.seat;
        if(!westLocation(slot.seat)||(retained?retained.region!==joined.region||retained.visit!==joined.visit:
            joined.region!=='dawn-town'||joined.visit!==0)||!westRetainedHistory(slot.seat)?.()){
          westCloseHeld=true;detach(slot);return deny('changed-visit-or-connection');
        }
      }
      if(slot.seat.region!==joined.region||slot.seat.visit!==joined.visit||!matches(c,grant)){
        detach(slot);
        return deny('changed-visit-or-connection');
      }
      // A repeated attach on the same verified physical connection keeps
      // its published close handle. The normal arrival checks still run.
      const previous=slot.binding;
      const h=!recovery&&previous&&previous.connection===c&&index.get(previous.handle)===slot
        ?previous.handle:bind(slot,c);
      if(westSelected)westRetained=Object.freeze({grantId:grant.grantId,seat:slot.seat});
      return Object.freeze({status:'bound' as const,handle:h,region:joined.region,visit:joined.visit});
    } catch {return deny('connection-unavailable');}
    finally {joining=null;busy=false;}
  }
  const pilot=runtime.creekWindpassFirstLoop;
  const creekWindpassFirstLoop=pilot?Object.freeze({
    status:pilot.status,
    // This namespace is for the existing verified in-process connection
    // scheduler. No new browser message or normal world route is registered.
    crossOwn(h:LowlandsHandle,request:unknown){
      if(draining||busy)return deny('connection-busy');
      busy=true;
      try{
        const slot=owner(h);
        if(!slot)return deny('no-current-connection');
        const result=pilot.crossOwn(h,request);
        moveBinding(slot,result);
        return result;
      }finally{busy=false;}
    },
  }):null;
  const southPort=south===null?null:runtime.creekKilnSouthFirstLoop;
  const creekKilnSouthFirstLoop=southPort?Object.freeze({
    status:southPort.status,
    readK0(h:LowlandsHandle){
      if(draining||busy||!owner(h))return null;
      busy=true;
      try{return southPort.readK0(h);}finally{busy=false;}
    },
    crossOwn(h:LowlandsHandle,request:unknown){
      if(draining||busy)return deny('connection-busy');
      busy=true;
      try{
        const slot=owner(h);
        if(!slot)return deny('no-current-connection');
        const result=southPort.crossOwn(h,request);
        moveBinding(slot,result);
        return result;
      }finally{busy=false;}
    },
  }):null;
  const bamboo=runtime.windpassBambooWalk;
  const windpassBambooWalk=bamboo?Object.freeze({
    move(h:LowlandsHandle,intent:unknown){
      if(draining||busy||!owner(h))return deny('no-current-private-bamboo-connection');
      busy=true;
      try{return bamboo.move(h,intent);}finally{busy=false;}
    },
    read(h:LowlandsHandle){
      if(draining||busy||!owner(h))return deny('no-current-private-bamboo-connection');
      busy=true;
      try{return bamboo.read(h);}finally{busy=false;}
    },
    // Same existing selected in-process C/H only. No wire registration.
    inspectOwn(h:LowlandsHandle){
      const unavailable=deny('no-current-private-bamboo-connection');
      if(draining||busy)return unavailable;
      busy=true;
      try{
        const slot=owner(h),binding=slot?.binding,seat=slot?.seat,grant=slot?.grant;
        if(!slot||!binding||binding.handle!==h||!seat||!grant)return unavailable;
        const local=()=>!draining&&!closed.has(binding.connection)&&!slot.parked&&
          slot.binding===binding&&slot.seat===seat&&slot.grant===grant&&slots.get(grant.actorId)===slot&&
          physicalBindings.get(binding.connection)===slot&&index.get(h)===slot;
        if(!local())return unavailable;
        // The runtime repeats actual current S and the old permission, then
        // finishes at its own purely native tail. No new provider callback
        // after that tail can substitute a different C, member or visit.
        const value=bamboo.inspectOwn(h);
        return local()?value:unavailable;
      }catch{return unavailable;}finally{busy=false;}
    },
  }):null;
  /** Current original member and writer only. The original Boolean has no
   * consumer. A private report is produced before a second wholly local tail,
   * never a transferable grant. No caller supplies an actor or a method. */
  function onOriginalPublished<T>(h:LowlandsHandle,c:C,unavailable:T,verified:T,
      read?:((seat:TrustedDawnCreekSeat,native:NonNullable<ReturnType<typeof runtime.pinOriginalPublishedCharacterWriter>>)=>T),
      nativeTail?:((value:T)=>boolean)):T {
    if(draining||busy||originalOwnDepartureHeld||firstDawnCloseHeld||firstDawnAwaitingClose!==null||
        westCloseHeld||westFlight!==null||observationFlight!==null||!isOriginalDirectTlsHttp1Socket(c))return unavailable;
    const slot=index.get(h),binding=slot?.binding,seat=slot?.seat,g=slot?.grant;
    if(!slot||!binding||!seat||!g||binding.connection!==c||binding.handle!==h)return unavailable;
    const local=()=>!draining&&!closed.has(c)&&isOriginalDirectTlsHttp1Socket(c)&&
      slot.binding===binding&&slot.seat===seat&&slot.grant===g&&!slot.parked&&slots.get(g.actorId)===slot&&
      physicalBindings.get(c)===slot&&index.get(h)===slot;
    if(!local())return unavailable;
    busy=true;
    try{
      const authenticated=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,g);
      if(!authenticated||!local())return unavailable;
      const native=runtime.pinOriginalPublishedCharacterWriter(seat,authenticated.installation);
      const current=()=>authenticated.current()&&native?.()===true&&local();
      if(!native||!current())return unavailable;
      if(!read)return verified;
      const changes=originalRaw.get('SELECT total_changes() AS observed',[])?.observed;
      if(typeof changes!=='number'||!Number.isSafeInteger(changes)||changes<0)return unavailable;
      const answer=read(seat,native);
      // A report itself may consult authorized providers. Reaffirm current
      // physical S/role/custody afterwards, then finish purely native/local.
      const last=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,g);
      return last!==null&&last.installation===authenticated.installation&&last.current()&&current()&&
        originalRaw.get('SELECT total_changes() AS observed',[])?.observed===changes&&
        (nativeTail===undefined||nativeTail(answer))?answer:unavailable;
    }catch{return unavailable;}finally{busy=false;}
  }

  /** Exact private owner transport; no payload-supplied actor, visit,
   * release/placement permission, or fake physical disconnect. */
  function releaseOriginalFormalOwn(h:LowlandsHandle,c:C){
    const unavailable=()=>Object.freeze({status:'unavailable' as const});
    const unknown=()=>{originalOwnDepartureHeld=true;return Object.freeze({status:'unknown' as const});};
    if(formal===null||busy||draining||originalOwnDepartureHeld||firstDawnCloseHeld||firstDawnAwaitingClose!==null||
        westCloseHeld||westFlight!==null||observationFlight!==null||!isOriginalDirectTlsHttp1Socket(c))return unavailable();
    const slot=index.get(h),binding=slot?.binding,seat=slot?.seat,g=slot?.grant;
    if(!slot||!binding||!seat||!g||binding.connection!==c||binding.handle!==h||
        g.actorId!==formal.owner.ownerId)return unavailable();
    const local=()=>!draining&&!originalOwnDepartureHeld&&!closed.has(c)&&isOriginalDirectTlsHttp1Socket(c)&&
      slot.binding===binding&&slot.seat===seat&&slot.grant===g&&!slot.parked&&slots.get(g.actorId)===slot&&
      physicalBindings.get(c)===slot&&index.get(h)===slot&&!originalOwnPending.has(g.actorId);
    if(!local())return unavailable();
    busy=true;
    let began=false;
    try{
      const initial=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,g);
      if(!initial||!initial.current()||!local()||!runtime.pinOriginalPublishedCharacterWriter(seat,initial.installation)?.())
        return unavailable();
      began=true;
      const result=runtime.releaseOriginalFormalOwn?.(h,seat,local);
      if(result?.status==='unavailable')return unavailable();
      if(result?.status!=='released')return unknown();
      const last=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,g);
      if(!last||last.installation!==initial.installation||!last.current()||!local()||!result.current()||!local())
        return unknown();
      // Keep exact original leave proof until the true native C closes. The
      // two old binding indexes now cannot issue again; new C waits here.
      originalOwnDepartures.set(c,Object.freeze({actor:g.actorId,handle:h,current:result.current}));
      originalOwnPending.set(g.actorId,c);
      detach(slot);slots.delete(g.actorId);
      return Object.freeze({status:'saved' as const});
    }catch{return began?unknown():unavailable();}
    finally{busy=false;}
  }

  // Display ordering only. A true reattach keeps the same private binding;
  // a crossing/new visit or C must start a different view, never a new grant.
  const firstChapterDisplays=new WeakMap<Binding<C>,{readonly viewEpoch:string;seq:number}>();
  const firstChapterUnavailable=()=>deny('original-first-chapter-unavailable');
  function originalFirstChapter(h:LowlandsHandle,seat:TrustedDawnCreekSeat) {
    if(seat.region==='dawn-town'){
      // The selected first WEST return has its own actual current native
      // bookmark reader. It is not an active visit-0 opening or new work.
      if(westSelected&&seat.visit===2){
        const own=runtime.originalWestRoundTripBookmark?.(h);
        return own?.status==='own-original-first-chapter'&&own.region==='dawn-town'&&
          own.stage==='original-bookmark-recorded'?own:firstChapterUnavailable();
      }
      const own=runtime.dawn.read(h);
      if(own.status!=='own-dawn-opening')return firstChapterUnavailable();
      let stage:'inspect-bucket'|'confirm-bucket-at-desk'|'choose-shift'|'take-original-post'|
        'carry-original-post'|'workshop-shift'|'review-workshop-order'|'read-return-lamp'|
        'keep-own-bookmark'|'original-bookmark-recorded';
      if(own.bookmark)stage='original-bookmark-recorded';
      else if(own.lamp)stage='keep-own-bookmark';
      else if(own.shift!==null)stage='read-return-lamp';
      else if(own.workshopReview)stage='review-workshop-order';
      else if(!own.observed){
        // Cannot guess phase zero when the original native reader did not
        // distinguish a true repeat visit from a new character.
        if(!('bucketStep' in own))return firstChapterUnavailable();
        if(own.bucketStep==='inspect-original-bucket')stage='inspect-bucket';
        else if(own.bucketStep==='confirm-at-original-desk')stage='confirm-bucket-at-desk';
        else return firstChapterUnavailable();
      }else if(own.route==='postal')stage=own.holdingPostal?'carry-original-post':'take-original-post';
      else if(own.route==='workshop'&&own.workshopAvailable)stage='workshop-shift';
      else stage='choose-shift';
      return Object.freeze({status:'own-original-first-chapter' as const,region:'dawn-town' as const,stage,
        workshopAvailable:own.workshopAvailable});
    }
    if(seat.region!=='creek-bay')return firstChapterUnavailable();
    const own=runtime.creek.read(h);
    if(own.status!=='own-creek-journal')return firstChapterUnavailable();
    const {conditions:c,route}=own;
    let stage:'observe-both-sites'|'observe-intake'|'observe-downstream'|'accept-route'|
      'prepare-own-route'|'consult-intake-after-reclaim'|'do-own-route-work'|'witness-at-own-meter'|
      'original-witness-recorded';
    if(c.completed&&c.work!==null)stage='original-witness-recorded';
    else if(c.work!==null)stage='witness-at-own-meter';
    else if(!c.downstreamSeen&&!c.intakeSeen)stage='observe-both-sites';
    else if(!c.downstreamSeen)stage='observe-downstream';
    else if(!c.intakeSeen)stage='observe-intake';
    else if(route===null)stage='accept-route';
    else if(route==='courier'&&c.courierReclaimed)stage='consult-intake-after-reclaim';
    else stage=c.prepared?'do-own-route-work':'prepare-own-route';
    return Object.freeze({status:'own-original-first-chapter' as const,region:'creek-bay' as const,
      stage,route,work:c.work,recordedPublicSupply:own.publicSupply.restored});
  }

  /** Internal current-status composition for fixed stories, not a transport
   * command, authority token, save, route, reward, or stale cached body.
   * The later return still proves the exact same body/frame after external
   * session/role and chapter reads. Unknown chapter stays explicitly null. */
  function readOriginalOwnFormalStatus(h:LowlandsHandle,c:C):OriginalOwnFormalLiveStatus|null{
    if(formal===null||!runtime.originalFirstChapterScope())return null;
    type Reading=Readonly<{observation:OriginalOwnFormalStatusObservation;status:OriginalOwnFormalLiveStatus}>|null;
    return onOriginalPublished<Reading>(h,c,null,null,(seat,native)=>{
      const observation=native.ownLiveState();
      if(!observation||observation.value.region!==seat.region||observation.value.visit!==seat.visit)return null;
      const own=originalFirstChapter(h,seat);
      if(!observation.current())return null;
      return Object.freeze({observation,status:Object.freeze({status:'own-original-live-state' as const,
        where:observation.value,ownChapter:own.status==='own-original-first-chapter'?own:null})});
    },value=>value!==null&&value.observation.current())?.status??null;
  }

  /** Optional formal sender's source, not a socket or RPC method exposed
   * to a browser. Only an existing attached native C/H can order its own
   * display. A trusted current seat with uncertain chapter data yields null
   * data; an unverified/stale seat yields no frame at all. */
  function originalFirstChapterDisplayFrame(h:LowlandsHandle,c:C):OriginalFirstChapterFrame|null{
    if(formal===null||!runtime.originalFirstChapterScope())return null;
    const slot=index.get(h),binding=slot?.binding;
    if(!binding||binding.connection!==c||binding.handle!==h)return null;
    const report=onOriginalPublished<Readonly<{current:OriginalFirstChapterFrame['current']}>|null>(
      h,c,null,null,seat=>{
        const r=originalFirstChapter(h,seat);
        return Object.freeze({current:r.status==='own-original-first-chapter'?r:null});
      });
    if(!report||index.get(h)!==slot||slot?.binding!==binding||
       physicalBindings.get(c)!==slot||closed.has(c))return null;
    return nextFirstChapterDisplayFrame(binding,report.current);
  }
  function nextFirstChapterDisplayFrame(binding:Binding<C>,
      current:OriginalFirstChapterFrame['current']):OriginalFirstChapterFrame|null{
    try{
      let display=firstChapterDisplays.get(binding);
      if(!display){
        display={viewEpoch:randomUUID().replace(/-/g,''),seq:0};
        firstChapterDisplays.set(binding,display);
      }
      if(display.seq>=Number.MAX_SAFE_INTEGER)return null;
      display.seq++;
      return Object.freeze({type:ORIGINAL_FIRST_CHAPTER_VIEW,viewEpoch:display.viewEpoch,seq:display.seq,current});
    }catch{return null;}
  }
  const boundView=(frame:OriginalFirstChapterFrame):OriginalFirstChapterSeatState=>
    Object.freeze({type:ORIGINAL_FIRST_CHAPTER_SEAT_STATE,viewEpoch:frame.viewEpoch,state:'bound'});

  type CreekMeterFrames=readonly [OriginalFirstChapterSeatState,OriginalFirstChapterFrame]|
    readonly [OriginalFirstChapterSeatState,OriginalFirstChapterFrame,OriginalCreekWorkingMeterGuideFrame];
  /** Optional output for an already verified and published Original C1 peer.
   * This is not an input method: it does not attach, cross, move, ask for
   * public water, take a witness or send bytes. The caller must actually
   * own this same accepted C/H and send in this order on that peer. */
  function originalCreekWorkingMeterPhoneFrames(h:LowlandsHandle,c:C):CreekMeterFrames|null{
    if(formal===null||!runtime.originalFirstChapterScope())return null;
    const slot=index.get(h),binding=slot?.binding;
    if(!slot||!binding||binding.connection!==c||binding.handle!==h)return null;
    type Read=Readonly<{observation:OriginalOwnFormalStatusObservation;
      view:NonNullable<OriginalFirstChapterFrame['current']>;guide:OriginalCreekMeterGuideObservation|null}>;
    const known=onOriginalPublished<Read|null>(h,c,null,null,(seat,native)=>{
      if(seat.region!=='creek-bay'||seat.visit!==1)return null;
      const observation=native.ownLiveState();
      if(!observation||observation.value.region!=='creek-bay'||observation.value.visit!==1)return null;
      const view=originalFirstChapter(h,seat);
      if(view.status!=='own-original-first-chapter'||view.region!=='creek-bay'||!observation.current())return null;
      const guide=view.stage==='witness-at-own-meter'?observation.readCreekMeterGuide?.()??null:null;
      return observation.current()&&(guide===null||guide.current())?Object.freeze({observation,view,guide}):null;
    },r=>r!==null&&r.observation.current()&&(r.guide===null||r.guide.current()));
    if(!known||index.get(h)!==slot||slot.binding!==binding||physicalBindings.get(c)!==slot||
        closed.has(c)||!known.observation.current()||known.guide?.current()===false)return null;
    const chapter=nextFirstChapterDisplayFrame(binding,known.view);
    if(!chapter||!known.observation.current()||known.guide?.current()===false)return null;
    const seat=boundView(chapter);
    if(known.guide===null)return Object.freeze([seat,chapter] as const);
    const guide:OriginalCreekWorkingMeterGuideFrame=Object.freeze({
      type:ORIGINAL_CREEK_WORKING_METER_GUIDE,viewEpoch:chapter.viewEpoch,seq:chapter.seq,state:known.guide.state,
    });
    return Object.freeze([seat,chapter,guide] as const);
  }

  type DawnRead=Readonly<{view:OriginalDawnView;foot:OriginalDawnFoot;board:OriginalDawnBoard|null}>;
  type DawnInputState={viewEpoch:string;lastSeq:number;lastMoveTick:number;lastUseTick:number};
  type DawnReply=Readonly<{ack:OriginalDawnAck;prior?:OriginalDawnFoot;stage?:OriginalDawnView['stage']}>;
  type DawnFrames=readonly [OriginalFirstChapterSeatState,OriginalFirstChapterFrame,OriginalDawnFrame];
  const dawnInputStates=new WeakMap<Binding<C>,DawnInputState>();
  function readDawnPhone(h:LowlandsHandle,c:C,withBoard:boolean):DawnRead|null{
    if(formal===null||!runtime.originalFirstChapterScope()||!runtime.originalDawnPhoneState)return null;
    return onOriginalPublished<DawnRead|null>(h,c,null,null,seat=>{
      if(seat.region!=='dawn-town'||seat.visit!==0)return null;
      const view=originalFirstChapter(h,seat),state=runtime.originalDawnPhoneState?.(h,withBoard);
      if(!state||view.status!=='own-original-first-chapter'||view.region!=='dawn-town')return null;
      // The original dispatch desk accepts returns only from the first
      // visit's file owner. Keep ordinary pickup and relay delivery intact.
      // Filter the interaction target in both display and fresh input reads.
      if(view.stage==='carry-original-post'&&seat.actorId!==formal.owner.ownerId){
        const reachable=Object.freeze(state.foot.reachable.filter(site=>site!=='dispatch'));
        const board=state.board===null?null:Object.freeze({...state.board,
          sites:Object.freeze(state.board.sites.filter(point=>point.site!=='dispatch'))});
        return Object.freeze({view,foot:Object.freeze({...state.foot,reachable}),board});
      }
      return Object.freeze({...state,view});
    });
  }
  function originalDawnPhoneFrames(h:LowlandsHandle,c:C,reply?:DawnReply):DawnFrames|null{
    const slot=index.get(h),binding=slot?.binding;
    if(!binding||binding.connection!==c||binding.handle!==h)return null;
    const state=readDawnPhone(h,c,true);
    if(!state?.board||index.get(h)!==slot||slot?.binding!==binding||physicalBindings.get(c)!==slot||closed.has(c))return null;
    const chapter=nextFirstChapterDisplayFrame(binding,state.view);
    if(!chapter)return null;
    if(!dawnInputStates.has(binding))
      dawnInputStates.set(binding,{viewEpoch:chapter.viewEpoch,lastSeq:0,lastMoveTick:state.foot.tick,lastUseTick:state.foot.tick-1});
    let ack=reply?.ack??null;
    if(ack?.outcome==='applied'&&reply){
      if(reply.stage!==undefined&&state.view.stage!==reply.stage)
        ack=Object.freeze({seq:ack.seq,outcome:'unavailable' as const});
      else if(reply.prior!==undefined&&state.foot.x===reply.prior.x&&state.foot.y===reply.prior.y)
        ack=Object.freeze({seq:ack.seq,outcome:'blocked' as const});
    }
    const scene:OriginalDawnFrame=Object.freeze({type:ORIGINAL_DAWN_SCENE,viewEpoch:chapter.viewEpoch,seq:chapter.seq,
      current:Object.freeze({...state.foot,...state.board,stage:state.view.stage}),ack});
    return Object.freeze([boundView(chapter),chapter,scene] as const);
  }

  const directions=Object.freeze({up:[0,-1],right:[1,0],down:[0,1],left:[-1,0]} as const);
  const nextDawnStage:Readonly<Record<OriginalDawnInteraction,OriginalDawnView['stage']>>=Object.freeze({
    'inspect-bucket':'confirm-bucket-at-desk','confirm-at-desk':'choose-shift','choose-postal':'take-original-post',
    'take-post':'carry-original-post','return-post':'choose-shift','deliver-post':'read-return-lamp',
    'read-lamp':'keep-own-bookmark','keep-bookmark':'original-bookmark-recorded',
  });
  function runOriginalDawnPhoneInput(h:LowlandsHandle,c:C,text:unknown):DawnFrames|null{
    const input=readOriginalDawnInput(text);
    if(!input||formal===null||busy||draining)return null;
    const slot=index.get(h),binding=slot?.binding;
    const lane=binding&&dawnInputStates.get(binding);
    if(!binding||binding.connection!==c||binding.handle!==h||!lane||lane.viewEpoch!==input.viewEpoch||
       input.seq<=lane.lastSeq)return null;
    // This is an independent fresh authenticated read, not the old painted
    // position, region, client clock, claimed target or display credentials.
    const state=readDawnPhone(h,c,false);
    if(!state||index.get(h)!==slot||slot?.binding!==binding||physicalBindings.get(c)!==slot||closed.has(c))return null;
    lane.lastSeq=input.seq;
    const foot=state.foot;
    const respond=(outcome:OriginalDawnOutcome,prior?:OriginalDawnFoot,stage?:OriginalDawnView['stage'])=>
      originalDawnPhoneFrames(h,c,{ack:{seq:input.seq,outcome},prior,stage});
    if(foot.tick<=lane.lastUseTick)return respond('not-ready');
    lane.lastUseTick=foot.tick;
    if(!foot.canAct)return respond('unavailable');
    if(input.op==='move'){
      if(foot.tick<=lane.lastMoveTick)return respond('not-ready');
      lane.lastMoveTick=foot.tick;
      // The original AC grants one move tick, even across a slow RTT/hold.
      // Never convert skipped Room ticks into a longer absolute position.
      const [dx,dy]=directions[input.direction],pace=BASE_MOVE_SPEED*TICK_MS/1000;
      const x=foot.x+dx*pace,y=foot.y+dy*pace;
      if(x<0||y<0||x>=ORIGINAL_DAWN_WIDTH||y>=ORIGINAL_DAWN_HEIGHT)return respond('blocked');
      let outcome:OriginalDawnOutcome='unavailable';
      busy=true;
      try{
        const moved=runtime.moveOwn(h,{tick:foot.tick,x,y,z:0,speedMul:1});
        if(moved)outcome=moved.allowed?'applied':'blocked';
      }catch{/* Unknown output stays unavailable. */}finally{busy=false;}
      return respond(outcome,foot);
    }
    const op=input.op;
    if(!originalDawnActions(state.view.stage).includes(op))return respond('wrong-step');
    if(!foot.reachable.includes(ORIGINAL_DAWN_ACTION_SITE[op]))return respond('out-of-reach');
    let outcome:OriginalDawnOutcome='unavailable';
    busy=true;
    try{
      const result=op==='inspect-bucket'?runtime.dawn.inspect(h):
        op==='confirm-at-desk'?runtime.dawn.confirm(h):
        op==='choose-postal'?runtime.dawn.choose(h,'postal'):
        op==='take-post'?runtime.dawn.take(h):op==='return-post'?runtime.dawn.return(h):
        op==='deliver-post'?runtime.dawn.deliver(h):op==='read-lamp'?runtime.dawn.lamp(h):runtime.dawn.bookmark(h);
      if(result.status==='own-dawn-opening')outcome='applied';
    }catch{/* Original transaction outcome must not be guessed. */}finally{busy=false;}
    return respond(outcome,undefined,nextDawnStage[op]);
  }

  type WestRead=Readonly<{observation:OriginalWestRoundTripSceneObservation;
    chapter:OriginalFirstChapterFrame['current']}>;
  type WestInputLane={viewEpoch:string;displaySeq:number;lastSeq:number;lastUseTick:number;lastMoveTick:number};
  const westInputStates=new WeakMap<Binding<C>,WestInputLane>();
  function readWestOwn(h:LowlandsHandle,c:C):WestRead|null{
    if(!westSelected||westCloseHeld||westFlight!==null||observationFlight!==null||!runtime.originalFirstChapterScope())return null;
    return onOriginalPublished<WestRead|null>(h,c,null,null,(seat,native)=>{
      if(seat.actorId!==formal?.owner.ownerId||!westLocation(seat))return null;
      const state=native.ownLiveState(),observation=state?.readOriginalWestRoundTripScene?.();
      if(!state||!observation||observation.value.region!==seat.region||observation.value.visit!==seat.visit||
          !readOriginalWestRoundTripScene(observation.value))return null;
      const chapter=seat.region==='dawn-town'?runtime.originalWestRoundTripBookmark?.(h)??null:
        originalFirstChapter(h,seat);
      const current=chapter!==null&&chapter.status==='own-original-first-chapter'?chapter:null;
      if(seat.visit===0&&!(current?.region==='dawn-town'&&current.stage==='original-bookmark-recorded'))return null;
      if(!state.current()||!observation.current())return null;
      return Object.freeze({observation,chapter:current});
    },v=>v!==null&&v.observation.current());
  }
  function originalWestRoundTripPhoneFrames(h:LowlandsHandle,c:C,reply?:OriginalWestRoundTripAck,
      prior?:OriginalWestRoundTripSceneObservation['value']):OriginalWestRoundTripFrame|null{
    const slot=index.get(h),binding=slot?.binding;
    if(!slot||!binding||binding.handle!==h||binding.connection!==c)return null;
    const read=readWestOwn(h,c),scene=read?.observation.value;
    if(!read||!scene||index.get(h)!==slot||slot.binding!==binding||physicalBindings.get(c)!==slot||
        closed.has(c)||!read.observation.current())return null;
    let lane=westInputStates.get(binding);
    if(!lane){
      const old=scene.visit===0?dawnInputStates.get(binding):null;
      if(scene.visit===0&&!old)return null; // selected Dawn's old physical epoch was emitted first
      const viewEpoch=old?.viewEpoch??randomUUID().replace(/-/g,'');
      lane={viewEpoch,displaySeq:0,lastSeq:0,lastUseTick:scene.tick-1,lastMoveTick:scene.tick};
      westInputStates.set(binding,lane);
    }
    if(lane.displaySeq>=Number.MAX_SAFE_INTEGER)return null;
    const ack=reply?.outcome==='applied'&&prior&&scene.x===prior.x&&scene.y===prior.y?
      Object.freeze({...reply,outcome:'blocked' as const}):reply??null;
    if(!read.observation.current())return null;
    return Object.freeze({type:ORIGINAL_WEST_SCENE,viewEpoch:lane.viewEpoch,seq:++lane.displaySeq,
      current:scene,ownChapter:read.chapter,ack,
      ...(westObserveSelected&&scene.region==='creek-bay'&&scene.visit===1&&read.chapter?.region==='creek-bay'&&
        runtime.observeOriginalFormalCreekFirstOwn?{observationEdition:ORIGINAL_CREEK_FIRST_OBSERVATIONS}:{})});
  }
  function westLocal(p:WestFlight,h:LowlandsHandle,c:C):boolean{
    return westSelected&&!draining&&!westCloseHeld&&!closed.has(c)&&isOriginalDirectTlsHttp1Socket(c)&&
      westFlight===p&&p.binding.handle===h&&p.binding.connection===c&&p.slot.binding===p.binding&&
      p.slot.grant===p.grant&&p.slot.seat===p.from&&!p.slot.parked&&slots.get(p.grant.actorId)===p.slot&&
      physicalBindings.get(c)===p.slot&&index.get(h)===p.slot&&p.grant.actorId===formal?.owner.ownerId;
  }
  function confirmOriginalWestRoundTripHeld(h:LowlandsHandle,c:C,priorRef:string):boolean{
    const p=westFlight;
    if(!p||p.phase!=='held'||p.ref!==priorRef||busy||!westLocal(p,h,c))return false;
    try{
      const real=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,p.grant);
      return real?.current()===true&&westLocal(p,h,c);
    }catch{return false;}
  }
  function knownWestNoCrossLocal(k:KnownWestNoCross,h:LowlandsHandle,c:C):boolean{
    const p=k.attempt,lane=westInputStates.get(p.binding),location=westLocation(p.from);
    return westSelected&&!draining&&!westCloseHeld&&!closed.has(c)&&isOriginalDirectTlsHttp1Socket(c)&&
      westFlight===null&&observationFlight===null&&p.binding.handle===h&&p.binding.connection===c&&
      p.slot.binding===p.binding&&p.slot.grant===p.grant&&p.slot.seat===p.from&&!p.slot.parked&&
      slots.get(p.grant.actorId)===p.slot&&physicalBindings.get(c)===p.slot&&index.get(h)===p.slot&&
      p.grant.actorId===formal?.owner.ownerId&&p.from.actorId===p.grant.actorId&&location!==null&&location.visit!==2&&
      lane?.viewEpoch===k.viewEpoch;
  }
  function knownWestSource(k:KnownWestNoCross,h:LowlandsHandle,c:C):boolean{
    if(!knownWestNoCrossLocal(k,h,c))return false;
    try{
      const real=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,k.attempt.grant);
      return real?.current()===true&&knownWestNoCrossLocal(k,h,c)&&westTargetCurrent(k.attempt.from)&&
        real.current()&&knownWestNoCrossLocal(k,h,c);
    }catch{return false;}
  }
  /** Recovery of the last actually established no-cross reply, not an
   * alternate crossing path and not a receipt from a closed/replaced C. */
  function confirmOriginalWestRoundTripReadback(h:LowlandsHandle,c:C,priorRef:string):boolean{
    if(westFlight!==null)return confirmOriginalWestRoundTripHeld(h,c,priorRef);
    const known=lastWestNoCross;
    return !!known&&known.attempt.ref===priorRef&&!busy&&knownWestSource(known,h,c)&&lastWestNoCross===known;
  }
  function rememberKnownWestNoCross(p:WestFlight):boolean{
    const lane=westInputStates.get(p.binding);
    if(!lane)return false;
    const known=Object.freeze({attempt:p,viewEpoch:lane.viewEpoch});
    if(!knownWestSource(known,p.binding.handle,p.binding.connection))return false;
    lastWestNoCross=known;
    return true;
  }
  function westTerminal(input:OriginalWestRoundTripInput,p:WestFlight,status:'crossed'|'held'|'not-crossed',
      target?:OriginalWestRoundTripLocation):OriginalWestRoundTripOutput|null{
    const from=westLocation(p.from);
    if(!from||from.visit===2)return null;
    const base={type:ORIGINAL_WEST_RESULT,viewEpoch:input.viewEpoch,seq:input.seq,ref:input.ref,from} as const;
    const result:OriginalWestRoundTripResult=status==='crossed'&&target?Object.freeze({...base,status,to:target}):
      Object.freeze({...base,status:status==='crossed'?'held':status});
    return Object.freeze({kind:result.status,result});
  }
  type WestCrossingResult=ReturnType<NonNullable<typeof runtime.crossOriginalFormalWestFirstOwn>>|ReturnType<typeof runtime.reconcileCrossing>;
  function finishWestAttempt(input:OriginalWestRoundTripInput,p:WestFlight,result:WestCrossingResult|null,
      recovering:boolean):OriginalWestRoundTripOutput|null{
    const h=p.binding.handle,c=p.binding.connection;
    const held=()=>{p.phase='held';return westTerminal(input,p,'held');};
    if(westFlight!==p||westCloseHeld||closed.has(c))return held();
    if(result?.status==='crossed'){
      const from=westLocation(p.from),region=p.from.region==='dawn-town'?'creek-bay':'dawn-town';
      const sameOld=()=>westFlight===p&&!westCloseHeld&&!closed.has(c)&&p.slot.grant===p.grant&&
        p.slot.seat===p.from&&p.slot.binding===p.binding&&slots.get(p.grant.actorId)===p.slot&&
        physicalBindings.get(c)===p.slot&&index.get(h)===p.slot;
      if(!from||from.visit===2||result.region!==region||result.visit!==from.visit+1||!sameOld()){
        westCloseHeld=true;return held();
      }
      // This call already returned a native committed result. The actual
      // target writer and first history have to agree before old H ends.
      const target=Object.freeze({...domain,actorId:p.grant.actorId,region,visit:result.visit});
      const targetLocation=westLocation(target);
      if(!targetLocation||!westTargetCurrent(target)||!sameOld()){
        westCloseHeld=true;return held();
      }
      // Never promote the old H. Keep only its verified physical-close
      // correlation and actual target visit, until the provider settles C.
      detach(p.slot);p.slot.seat=target;p.slot.parked=false;
      westRetained=Object.freeze({grantId:p.grant.grantId,seat:target});
      p.target=target;p.phase='closing';
      return westTerminal(input,p,'crossed',targetLocation);
    }
    if(result?.status==='denied'&&result.reason==='crossing-rolled-back'){
      if(!westLocal(p,h,c)||!westTargetCurrent(p.from)||!westLocal(p,h,c))return held();
      westFlight=null;
      // The native rollback is already positive. Retain its exact old C
      // for a pure read if the known terminal/scene was not delivered.
      rememberKnownWestNoCross(p);
      return westTerminal(input,p,'not-crossed');
    }
    // A reconciliation denial never proves rollback. A fresh denial only
    // retires this attempt when the original source writer/history still prove.
    if(!recovering&&result?.status==='denied'&&westLocal(p,h,c)&&westTargetCurrent(p.from)&&westLocal(p,h,c)){
      westFlight=null;
      rememberKnownWestNoCross(p);
      const frame=originalWestRoundTripPhoneFrames(h,c,{ref:input.ref,seq:input.seq,outcome:'denied'});
      return frame?Object.freeze({kind:'frames',frames:Object.freeze([frame] as const)}):null;
    }
    return held();
  }
  type ObservationInput=Extract<OriginalWestRoundTripInput,{op:'observe'|'observe-readback'}>;
  function observationTerminal(input:ObservationInput,status:OriginalWestObservationStatus):OriginalWestRoundTripOutput{
    const result:OriginalWestObservationResult=Object.freeze({type:ORIGINAL_WEST_OBSERVATION_RESULT,
      viewEpoch:input.viewEpoch,seq:input.seq,ref:input.ref,mark:input.mark,status});
    return Object.freeze({kind:'observation',result});
  }
  function observationSeatLocal(p:ObservationFlight,h:LowlandsHandle,c:C):boolean{
    return westObserveSelected&&!draining&&!westCloseHeld&&westFlight===null&&!closed.has(c)&&
      isOriginalDirectTlsHttp1Socket(c)&&p.binding.handle===h&&p.binding.connection===c&&
      p.slot.binding===p.binding&&p.slot.grant===p.grant&&p.slot.seat===p.seat&&!p.slot.parked&&
      slots.get(p.grant.actorId)===p.slot&&physicalBindings.get(c)===p.slot&&index.get(h)===p.slot&&
      p.grant.actorId===formal?.owner.ownerId&&p.seat.actorId===p.grant.actorId&&p.seat.region==='creek-bay'&&p.seat.visit===1;
  }
  function observationLocal(p:ObservationFlight,h:LowlandsHandle,c:C):boolean{
    return observationFlight===p&&observationSeatLocal(p,h,c);
  }
  function confirmOriginalWestObservationHeld(h:LowlandsHandle,c:C,priorRef:string,mark:OriginalWestObservationMark):boolean{
    const p=observationFlight;
    if(!p||p.phase!=='held'||p.ref!==priorRef||p.mark!==mark||busy||!observationLocal(p,h,c))return false;
    try{
      const real=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,p.grant);
      return real?.current()===true&&observationLocal(p,h,c);
    }catch{return false;}
  }
  function confirmOriginalWestObservationReadback(h:LowlandsHandle,c:C,priorRef:string,mark:OriginalWestObservationMark):boolean{
    if(observationFlight!==null)return confirmOriginalWestObservationHeld(h,c,priorRef,mark);
    const last=lastObservation,p=last?.flight;
    if(!p||p.ref!==priorRef||p.mark!==mark||busy||!observationSeatLocal(p,h,c))return false;
    try{
      const real=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,p.grant);
      return real?.current()===true&&lastObservation===last&&observationFlight===null&&observationSeatLocal(p,h,c);
    }catch{return false;}
  }
  function finishObservation(input:ObservationInput,p:ObservationFlight,result:ObservationNativeResult|null):OriginalWestRoundTripOutput{
    const h=p.binding.handle,c=p.binding.connection;
    const held=()=>{p.phase='held';return observationTerminal(input,'held');};
    if(typeof result?.readback==='function')p.readback=result.readback;
    const status=result?.status;
    if(input.op==='observe'&&status==='denied')p.knownDenial=true;
    if(p.phase!=='invoking'||!observationLocal(p,h,c)||(status!=='recorded'&&status!=='already-recorded'&&
        status!=='not-recorded'&&status!=='denied')||input.op==='observe-readback'&&status==='denied'&&!p.knownDenial||
        p.knownStatus!==undefined&&status!==p.knownStatus)return held();
    // The first exact native terminal classification cannot be rewritten by
    // a later missing/changed immutable observation. It becomes held instead.
    p.knownStatus=status;
    try{
      const real=pinOriginalLowlandsVerifiedTransport(verification,originalRaw,c,p.grant);
      if(!real?.current()||!observationLocal(p,h,c)||!westTargetCurrent(p.seat)||!real.current()||
          !observationLocal(p,h,c)||p.phase!=='invoking')return held();
      // A known terminal may have been committed but its actual wire reply
      // lost. Retain just this exact last same-C receipt for manual readonly
      // priorRef recovery. No receipt survives a new observation or new H.
      lastObservation=Object.freeze({flight:p,status});observationFlight=null;
      return observationTerminal(input,status);
    }catch{return held();}
  }
  function originalWestRoundTripPhoneInput(h:LowlandsHandle,c:C,text:unknown):OriginalWestRoundTripOutput|null{
    const input=readOriginalWestRoundTripInput(text);
    if(!input||!westSelected||busy||draining||westCloseHeld||
        (input.op==='observe'||input.op==='observe-readback')&&!westObserveSelected)return null;
    const slot=index.get(h),binding=slot?.binding,lane=binding&&westInputStates.get(binding);
    if(!slot||!binding||binding.handle!==h||binding.connection!==c||!lane||
        lane.viewEpoch!==input.viewEpoch||input.seq<=lane.lastSeq)return null;
    if(observationFlight!==null||input.op==='observe-readback'){
      const p=observationFlight??lastObservation?.flight;
      if(input.op!=='observe-readback'||!p||p.viewEpoch!==input.viewEpoch||
          !confirmOriginalWestObservationReadback(h,c,input.priorRef,input.mark))return null;
      lane.lastSeq=input.seq;lastObservation=null;observationFlight=p;p.phase='invoking';busy=true;
      try{
        let result:ObservationNativeResult|null=null;
        // Only the actual prior private readback closure, or a previously
        // known no-write denial rechecked against the same current writer.
        try{result=p.knownDenial?{status:'denied'}:p.readback?.()??null;}
        catch{/* exact old read only, never observe again */}
        return finishObservation(input,p,result);
      }finally{busy=false;}
    }
    if(westFlight!==null){
      const p=westFlight;
      if(input.op!=='reconcile'||!confirmOriginalWestRoundTripHeld(h,c,input.priorRef))return null;
      lane.lastSeq=input.seq;busy=true;
      let result:WestCrossingResult|null=null;
      try{result=runtime.reconcileCrossing(h,p.request);}catch{/* no second crossing */}finally{busy=false;}
      return finishWestAttempt(input,p,result,true);
    }
    if(input.op==='reconcile'){
      const known=lastWestNoCross;
      if(!known||known.viewEpoch!==input.viewEpoch||!confirmOriginalWestRoundTripReadback(h,c,input.priorRef))return null;
      lane.lastSeq=input.seq;
      // Same actual old C only; no call to the native crossing or reconcile
      // writer. This is an already established, bounded negative fact.
      return lastWestNoCross===known&&knownWestSource(known,h,c)?
        westTerminal(input,known.attempt,'not-crossed'):null;
    }
    const read=readWestOwn(h,c),scene=read?.observation.value;
    if(!read||!scene||index.get(h)!==slot||slot.binding!==binding||physicalBindings.get(c)!==slot||
        closed.has(c)||!read.observation.current())return null;
    lane.lastSeq=input.seq;
    const respond=(outcome:OriginalWestRoundTripAck['outcome'],prior?:OriginalWestRoundTripSceneObservation['value'])=>{
      const frame=originalWestRoundTripPhoneFrames(h,c,{ref:input.ref,seq:input.seq,outcome},prior);
      return frame?Object.freeze({kind:'frames' as const,frames:Object.freeze([frame] as const)}):null;
    };
    const old=scene.visit===0?dawnInputStates.get(binding):null;
    if(scene.visit===0&&(!old||old.viewEpoch!==lane.viewEpoch))return null;
    if(input.op==='observe'){
      const observe=runtime.observeOriginalFormalCreekFirstOwn;
      if(!observe||scene.region!=='creek-bay'||scene.visit!==1||(read.chapter!==null&&read.chapter.region!=='creek-bay'))return null;
      // A repeated ref is never a new known denial that could hide an old
      // original observation. Its only recovery is the original pure read.
      if(westAttemptRefs.has(input.ref)||lastObservation?.flight.ref===input.ref)return null;
      const capped=westAttemptRefs.size>=1024;
      const p:ObservationFlight={slot,binding,grant:slot.grant,seat:slot.seat,viewEpoch:input.viewEpoch,
        ref:input.ref,mark:input.mark,phase:'invoking'};
      // At a full register no native operation is entered, but the same C/H
      // may still read the one positively established no-dispatch receipt.
      lastObservation=null;observationFlight=p;
      if(!capped)westAttemptRefs.add(input.ref);
      busy=true;
      try{
        // A missing current chapter is also a known no-write preflight, with
        // the same bounded exact priorRef available after a lost response.
        if(capped||read.chapter===null||scene.tick<=lane.lastUseTick||!scene.canMove)return finishObservation(input,p,{status:'denied'});
        lane.lastUseTick=scene.tick;
        let result:ObservationNativeResult|null=null;
        try{result=observe(h,input.mark);}catch{/* native outcome may not be guessed */}
        return finishObservation(input,p,result);
      }finally{busy=false;}
    }
    if(input.op==='move'){
      // Move retains its old one-tick decisions; only a cross has an exact
      // selected negative receipt. The old Dawn v0 lane stays unchanged.
      if(scene.tick<=lane.lastUseTick||(old&&scene.tick<=old.lastUseTick))return respond('not-ready');
      if(!scene.canMove)return respond('unavailable');
      // Dawn v0 keeps its actual original controls and one-tick action lane.
      if(scene.visit===0)return respond('denied');
      if(scene.tick<=lane.lastMoveTick)return respond('not-ready');
      lane.lastMoveTick=lane.lastUseTick=scene.tick;
      const [dx,dy]=directions[input.direction],pace=BASE_MOVE_SPEED*TICK_MS/1000;
      const x=scene.x+dx*pace,y=scene.y+dy*pace;
      if(x<0||y<0||x>=scene.width||y>=scene.height)return respond('blocked');
      let outcome:OriginalWestRoundTripAck['outcome']='unavailable';
      busy=true;
      try{
        const moved=runtime.moveOwn(h,{tick:scene.tick,x,y,z:scene.z,speedMul:1});
        if(moved)outcome=moved.allowed?'applied':'blocked';
      }catch{/* no absolute movement or retries */}finally{busy=false;}
      return respond(outcome,scene);
    }
    const cross=runtime.crossOriginalFormalWestFirstOwn;
    if(scene.visit===2)return respond('denied');
    // An already admitted ref cannot become another crossing or a fabricated
    // negative fact. Only the original exact readback may be requested.
    if(westAttemptRefs.has(input.ref)||lastWestNoCross?.attempt.ref===input.ref)return null;
    const capped=westAttemptRefs.size>=1024;
    const p:WestFlight={slot,binding,grant:slot.grant,from:slot.seat,ref:input.ref,
      request:'original-west-first:'+scene.visit+':'+input.ref,phase:'invoking'};
    lastWestNoCross=null;
    if(!capped)westAttemptRefs.add(input.ref);
    const noDispatch=(outcome:'denied'|'not-ready'|'unavailable')=>{
      // The old source is still proven and no crossing call was made for
      // this distinct ref. Preserve the known negative for its old C/H.
      rememberKnownWestNoCross(p);
      return respond(outcome);
    };
    if(scene.tick<=lane.lastUseTick||(old&&scene.tick<=old.lastUseTick))return noDispatch('not-ready');
    if(!scene.canMove)return noDispatch('unavailable');
    if(capped||!cross||!scene.atWest)return noDispatch('denied');
    lane.lastUseTick=scene.tick;
    if(old)old.lastUseTick=scene.tick;
    // The selected form supplies only a distinct request ref. It cannot name
    // a destination, actor, position, item, chapter event or another method.
    westFlight=p;busy=true;
    let result:WestCrossingResult|null=null;
    try{result=cross(h,p.request);}catch{/* outcome not inferred */}finally{busy=false;}
    return finishWestAttempt(input,p,result,false);
  }

  return Object.freeze({
    normalEntry:false as const,
    ...(creekWindpassFirstLoop?{creekWindpassFirstLoop}:{}),
    ...(creekKilnSouthFirstLoop?{creekKilnSouthFirstLoop}:{}),
    ...(windpassBambooWalk?{windpassBambooWalk}:{}),
    attach,
    ...(formal===null?{}:{readOriginalFormalInstallation:()=>runtime.readOriginalFormalInstallation?.()??null,
      readOriginalOwnFormalStatus,
      /** Same already published H/C and original file/body proof as the
       * live status; describing a fixed card adds no send or action route. */
      readOriginalOwnFormalCampaignWork(h:LowlandsHandle,c:C){
        const own=readOriginalOwnFormalStatus(h,c);
        return own===null?null:describeOriginalOwnFormalCampaignWork(own);
      },
      releaseOriginalFormalOwn}),
    /** An inert server-only read over this already-issued handle and matching
     * real direct-TLS connection. It is not a cacheable writer permission. */
    confirmOriginalPublishedCharacterWriter(h:LowlandsHandle,c:C):boolean {
      return onOriginalPublished(h,c,false,true);
    },
    /** Existing D0/C1 facts only, for the future actual private server reader.
     * Never serialize this adapter, add it to old /ws, or take IDs from clients. */
    readOriginalFirstChapter(h:LowlandsHandle,c:C) {
      const unavailable=firstChapterUnavailable();
      if(!runtime.originalFirstChapterScope())return unavailable;
      return onOriginalPublished<ReturnType<typeof originalFirstChapter>>(h,c,unavailable,unavailable,
        seat=>originalFirstChapter(h,seat));
    },
    originalFirstChapterDisplayFrame,
    ...(formal===null?{}:{originalFirstChapterTransportFrames(h:LowlandsHandle,c:C):
        readonly [OriginalFirstChapterSeatState,OriginalFirstChapterFrame]|null{
      // The transport already owns the physical accepted peer for c. This
      // supplies only read-only text frame data for that peer, not a send
      // callback, a new handle, a registration or a dispatch method.
      const view=originalFirstChapterDisplayFrame(h,c);
      return view===null?null:Object.freeze([boundView(view),view] as const);
    },
    ...(formal===null?{}:{originalCreekWorkingMeterPhoneFrames}),
    /** Only a verified accepted peer for this exact C/H owns the caller.
     * These are finite original D0 server frame data, not wire registration. */
    originalDawnPhoneFrames:(h:LowlandsHandle,c:C)=>originalDawnPhoneFrames(h,c),
    originalDawnPhoneInput:runOriginalDawnPhoneInput,
    ...(westSelected?{originalWestRoundTripPhoneFrames:(h:LowlandsHandle,c:C)=>originalWestRoundTripPhoneFrames(h,c),
      originalWestRoundTripPhoneInput,confirmOriginalWestRoundTripHeld,confirmOriginalWestRoundTripReadback,
      ...(westObserveSelected?{confirmOriginalWestObservationHeld,confirmOriginalWestObservationReadback}:{})}:{}),
    }),
    /** Stop transport admission first. Revoke grants at the provider and
     * sweep or explicitly leave each visit before starting the final saves.
     * Refuse to discard an unknown or still-held character. */
    ...(formal===null?{}:{
      // Only the selected physical carrier may call the existing close
      // after its actual drain. This does not turn a parked slot into a void.
      originalFormalClosureVacancy:()=>!busy&&!draining&&!originalOwnDepartureHeld&&!firstDawnCloseHeld&&
        firstDawnAwaitingClose===null&&!westCloseHeld&&westFlight===null&&observationFlight===null&&originalOwnPending.size===0&&
        slots.size===0&&runtime.provesVacantOriginalFormalPair?.()===true,
      closeProvedVacantOriginalFormalPair(){
        if(busy||draining||originalOwnDepartureHeld||firstDawnCloseHeld||firstDawnAwaitingClose!==null||
            westCloseHeld||westFlight!==null||observationFlight!==null||originalOwnPending.size!==0||slots.size!==0||
            runtime.provesVacantOriginalFormalPair?.()!==true)return null;
        draining=busy=true;
        try{return runtime.closeProvedVacantOriginalFormalPair?.()??null;}
        finally{busy=false;}
      },
      readOriginalFormalClosedRoomSet:()=>slots.size===0&&!busy&&!firstDawnCloseHeld&&firstDawnAwaitingClose===null&&
        !westCloseHeld&&westFlight===null&&observationFlight===null?
        runtime.readOriginalFormalClosedRoomSet?.()??null:null,
    }),
    closeVacant(){
      if(busy||slots.size)return null;
      if(formal!==null&&(originalOwnDepartureHeld||originalOwnPending.size!==0||firstDawnCloseHeld||
          firstDawnAwaitingClose!==null||westCloseHeld||westFlight!==null||observationFlight!==null))return null;
      draining=busy=true;
      try {return runtime.closeVacant();} finally {busy=false;}
    },
    /** Pass this exact binding, not a user id, when the transport closes. */
    disconnect(h:LowlandsHandle) {
      // The selected WEST carrier's only close evidence is its real C.
      if(westSelected)return 'stale' as const;
      const slot=index.get(h),b=slot?.binding;
      return slot&&b?.handle===h?settleClosedBinding(slot,b):'stale' as const;
    },
    // This is not an RPC. Only the transport which owns that concrete object
    // can deliver its close event; a request never names a socket or seat.
    observePhysicalConnectionClosed,
    /** Called by the serialized server scheduler after verifier changes, even
     * for unbound destinations. Return counts only, never grant identifiers. */
    sweep(){
      if(busy||(formal!==null&&(originalOwnDepartureHeld||firstDawnCloseHeld||firstDawnAwaitingClose!==null||
          westCloseHeld||westFlight!==null||observationFlight!==null)))return null;
      const totals={live:0,parked:0,released:0,unknown:0,pending:0};
      busy=true;
      try {
        for(const slot of slots.values()){
          try {totals[settle(slot)]++;}
          catch {totals.pending++;}
        }
        return Object.freeze(totals);
      } finally {busy=false;}
    },
    crossOwn(h:LowlandsHandle,request:unknown){
      if(westSelected)return deny('selected-original-west-carrier-only');
      if(busy)return deny('connection-busy');
      busy=true;
      try {
        const slot=owner(h);
        if(!slot)return deny('no-current-connection');
        const result=runtime.crossOwn(h,request);
        moveBinding(slot,result);
        return result;
      } finally {busy=false;}
    },
    leaveOwn(h:LowlandsHandle){
      // The selected carrier must use its existing witnessed physical leave.
      if(westSelected||busy)return false;
      busy=true;
      try {
        const slot=owner(h);
        if(!slot||!runtime.leaveOwn(h))return false;
        detach(slot);
        slots.delete(slot.grant.actorId);
        return true;
      } finally {busy=false;}
    },
    /** Server-only, dispatch current verified intents. Never serialize this
     * object or provide a generic RPC from untrusted action or method names. */
    shifts:runtime.shifts,
    nearbyResidents:runtime.nearbyResidents,
    mills:runtime.mills,terraces:runtime.terraces,firstWheat:runtime.firstWheat,
    ...(runtime.firstMill?{firstMill:runtime.firstMill}:{}),
    ...(runtime.firstK?{firstK:runtime.firstK}:{}),
    ...(runtime.firstKDrySeal?{firstKDrySeal:Object.freeze({
      sealAtK(h:LowlandsHandle,k:unknown,request:unknown){
        if(busy||draining)return deny('connection-busy');
        busy=true;
        try{return owner(h)?runtime.firstKDrySeal!.sealAtK(h,k,request):deny('no-current-connection');}
        finally{busy=false;}
      },
      reconcile(h:LowlandsHandle,request:unknown){
        if(busy||draining)return deny('connection-busy');
        busy=true;
        try{return owner(h)?runtime.firstKDrySeal!.reconcile(h,request):deny('no-current-connection');}
        finally{busy=false;}
      },
      readOwn(h:LowlandsHandle,k:unknown){
        if(busy||draining)return deny('connection-busy');
        busy=true;
        try{return owner(h)?runtime.firstKDrySeal!.readOwn(h,k):deny('no-current-connection');}
        finally{busy=false;}
      },
    })}:{}),
    moveOwn:runtime.moveOwn,dawn:runtime.dawn,creek:runtime.creek,
    advance:()=>!draining&&!busy&&!(formal!==null&&(originalOwnDepartureHeld||firstDawnCloseHeld||
      firstDawnAwaitingClose!==null||westCloseHeld||westFlight!==null||observationFlight!==null))&&runtime.advance(),
  });
}
