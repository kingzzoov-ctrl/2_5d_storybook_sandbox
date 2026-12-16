import { WINDPASS_CONTENT } from '../world/chapters/crimson_windpass_scene.ts';
import { FOX_COURT_VERSION } from '../world/chapters/windpass_fox_court_scene.ts';
import {
  createWindCloudWalkedDispatch, type WindCloudWalkedDispatchOptions,
} from './r2_wind_cloud_walked_dispatch.ts';
import { createWindpassFoxGateP1Trial, FOX_GATE_W9_CELL, type FoxCounterSeat } from './r2_windpass_fox_counter_trial.ts';

const MODE='in-process-r2-wind-fox-trial-passage@1';
const WIND_PAD=Object.freeze([54,42] as const);
const ticketTag=Symbol('private-w9-passage');
const deny=<R extends string>(reason:R)=>Object.freeze({status:'denied' as const,reason});
const unexpected=deny('unexpected-passage-input');
export interface WindFoxTrialPassageOptions {
  readonly mode:typeof MODE;
  readonly dispatch:WindCloudWalkedDispatchOptions;
}
export interface WindFoxTrialTicket { readonly [ticketTag]:true }
type NativeMember=ReturnType<typeof createWindCloudWalkedDispatch>['members'][number];
type NativeVisit=ReturnType<NativeMember['local']['current']>;
type Wind=Extract<NativeVisit,{land:'wind'}>;
type NativeTicket=Extract<ReturnType<NativeVisit['prepareCrossing']>,{status:'crossing-prepared'}>['crossing'];
type Land=NativeVisit['land']|'fox-court';
type Fox=ReturnType<typeof createWindpassFoxGateP1Trial>;
type Feet=Readonly<{x:number;y:number;z:number}>;
type Pending=Readonly<{
  ticket:WindFoxTrialTicket; from:Land; to:Land; visit:number; native:NativeVisit; mail:NativeTicket|null;
}>;
const on=(p:Feet|null|undefined,[x,y]:readonly [number,number])=>p!=null&&p.z===0&&
  Math.abs(p.x-x-.5)<=.25&&Math.abs(p.y-y-.5)<=.25;

/**
 * Trusted installer for an explicit in-memory fold. W9 is a separate
 * training body, never a teleport or a replacement of the existing Wind
 * body. The Cloud body and all original mail custody stay native to #806.
 * No caller chooses an actor, a position, a receipt, or a native trial mode.
 */
export function createWindFoxTrialPassage(o:WindFoxTrialPassageOptions) {
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==2||
     !Object.hasOwn(o,'mode')||!Object.hasOwn(o,'dispatch')||o.mode!==MODE||
     !Array.isArray(o.dispatch?.authorizedActors)||o.dispatch.authorizedActors.length<1||o.dispatch.authorizedActors.length>2) {
    throw Error('Explicit isolated same-owner Wind–W9 passage required');
  }
  const source=Object.freeze({...o.dispatch,authorizedActors:Object.freeze([...o.dispatch.authorizedActors])});
  const dispatch=createWindCloudWalkedDispatch(source);
  const fox=createWindpassFoxGateP1Trial({mode:'in-process-windpass-fox-gate-p1@1',backend:'memory',
    mapVersion:FOX_COURT_VERSION,contentKey:WINDPASS_CONTENT,worldSaveId:source.worldSaveId,
    saveEpoch:source.saveEpoch,authorizedActors:source.authorizedActors});
  const foxByActor=new Map(fox.seats.map(({actor,seat})=>[actor,seat]));
  if(dispatch.members.length!==foxByActor.size)throw Error('W9 passage rosters differ');

  function bind(original:NativeMember,w9:Fox) {
    const seat=foxByActor.get(original.actor);
    if(!seat)throw Error('Expected the installed same-owner W9 body');
    const owned:FoxCounterSeat=seat;
    const native=()=>original.local.current();
    let land:Land='wind',revision=0,retired=false,pending:Pending|null=null;
    let parkedWind:Wind|null=null;
    const stopped=(where:Land,visit:number)=>retired?deny('closed'):
      where!==land||visit!==revision?deny('retired-visit'):null;
    const canAct=(where:Land,visit:number)=>stopped(where,visit)??(pending?deny('crossing-pending'):null);
    function pairedFeet(from:Land,n:NativeVisit) {
      if(n.land!=='wind'||native()!==n||(from==='fox-court'&&parkedWind!==n))return deny('wrong-world-lease');
      const a=n.view(),b=w9.view(owned);
      if(a.status!=='view'||!on(a.position,WIND_PAD))return deny('no-own-wind-gate');
      if(b.status!=='view'||!on(b.position,FOX_GATE_W9_CELL))return deny('no-own-w9-gate');
      if(b.stage==='active')return deny('trial-still-active');
      return null;
    }
    function reserve(from:Land,visit:number,wantsFox:boolean,n:NativeVisit) {
      const no=canAct(from,visit);
      if(no)return no;
      if(n!==native())return deny('wrong-world-lease');
      let to:Land,mail:NativeTicket|null=null;
      if(wantsFox){
        if(from!=='wind'&&from!=='fox-court')return deny('wrong-world-lease');
        const rejected=pairedFeet(from,n);
        if(rejected)return rejected;
        to=from==='wind'?'fox-court':'wind';
      }else{
        if(from!==n.land)return deny('wrong-world-lease');
        const nativeOffer=n.prepareCrossing();
        if(nativeOffer.status!=='crossing-prepared')return nativeOffer;
        mail=nativeOffer.crossing;
        to=from==='wind'?'cloud':'wind';
      }
      const ticket=Object.freeze({[ticketTag]:true as const});
      pending=Object.freeze({ticket,from,to,visit,native:n,mail});
      return Object.freeze({status:'crossing-ready' as const,ticket,destination:to});
    }
    function finish(from:Land,visit:number,ticket:unknown) {
      const no=stopped(from,visit);
      if(no)return no;
      const p=pending;
      if(!p||p.from!==from||p.visit!==visit||ticket!==p.ticket)return deny('wrong-or-retired-ticket');
      if(native()!==p.native)return deny('wrong-world-lease');
      if(p.mail){
        const stepped=p.mail.cross();
        if(stepped.status!=='arrived')return stepped;
        if(stepped.land!==p.to||native().land!==p.to)throw Error('Native W8 arrival differs');
      }else{
        const bad=pairedFeet(from,p.native);
        if(bad)return bad;
        if(p.to==='fox-court'){
          if(p.native.land!=='wind')throw Error('Missing original Wind body');
          parkedWind=p.native;
        }else parkedWind=null;
      }
      pending=null;land=p.to;revision++;current=makeVisit(land,revision);
      return Object.freeze({status:'arrived' as const,land});
    }
    function cancel(from:Land,visit:number,ticket:unknown) {
      const no=stopped(from,visit);
      if(no)return no;
      const p=pending;
      if(!p||p.from!==from||p.visit!==visit||ticket!==p.ticket)return deny('wrong-or-retired-ticket');
      const r=p.mail?.cancel();
      if(r?.status==='denied')return r;
      pending=null;
      return Object.freeze({status:'cancelled' as const});
    }
    function makeVisit(where:Land,visit:number) {
      const n=native();
      const act=<A extends unknown[],R>(arity:number,fn:(...args:A)=>R)=>(...args:A)=>
        canAct(where,visit)??(args.length===arity?fn(...args):unexpected);
      const cross=(...args:[ticket:unknown])=>args.length===1?finish(where,visit,args[0]):unexpected;
      const abandon=(...args:[ticket:unknown])=>args.length===1?cancel(where,visit,args[0]):unexpected;
      if(where==='fox-court')return Object.freeze({
        land:where,view:act(0,()=>w9.view(owned)),move:act(2,(dx:number,dy:number)=>w9.walk(owned,dx,dy)),
        begin:act(0,()=>w9.begin(owned)),
        step:act(3,(attempt:Parameters<Fox['step']>[1],dx:number,dy:number)=>w9.step(owned,attempt,dx,dy)),
        counter:act(1,(attempt:Parameters<Fox['counter']>[1])=>w9.counter(owned,attempt)),
        reset:act(0,()=>w9.reset(owned)),prepareReturn:act(0,()=>reserve(where,visit,true,n)),
        cross,cancel:abandon,
      });
      const prepareCrossing=act(0,()=>reserve(where,visit,false,n));
      if(n.land==='wind'&&where==='wind')return Object.freeze({
        land:where,view:act(0,n.view),move:act(2,n.move),borrowCalibrator:act(0,n.borrowCalibrator),
        readMarker:act(2,n.readMarker),calibrate:act(3,n.calibrate),
        confirmExteriorReturn:act(1,n.confirmExteriorReturn),returnUnusedCalibrator:act(1,n.returnUnusedCalibrator),
        fileOutgoing:act(1,n.fileOutgoing),fileReturnedReply:act(0,n.fileReturnedReply),
        prepareCrossing,prepareFoxTrial:act(0,()=>reserve(where,visit,true,n)),cross,cancel:abandon,
      });
      if(n.land==='cloud'&&where==='cloud')return Object.freeze({
        land:where,view:act(0,n.view),move:act(2,n.move),checkout:act(0,n.checkout),observeDock:act(2,n.observeDock),
        checkDock:act(3,n.checkDock),collectAtWindward:act(1,n.collectAtWindward),inspectAtLeeward:act(4,n.inspectAtLeeward),
        verifyShelteredLeg:act(2,n.verifyShelteredLeg),cancelAtWindward:act(1,n.cancelAtWindward),
        signAtWindward:act(2,n.signAtWindward),readOwnDispatch:act(1,n.readOwnDispatch),
        prepareCrossing,cross,cancel:abandon,
      });
      throw Error('Native visit differs from this private passage');
    }
    let current=makeVisit(land,revision);
    return Object.freeze({
      actor:original.actor,current:()=>current,
      journal:()=>retired?deny('closed'):land==='fox-court'||pending?deny('source-visit-parked'):original.local.journal(),
      close(...extra:never[]){
        if(extra.length)return unexpected;
        try{pending?.mail?.cancel();}finally{pending=null;parkedWind=null;retired=true;}
        return Object.freeze({status:'closed' as const});
      },
    });
  }
  return Object.freeze({members:Object.freeze(dispatch.members.map(m=>bind(m,fox)))});
}
