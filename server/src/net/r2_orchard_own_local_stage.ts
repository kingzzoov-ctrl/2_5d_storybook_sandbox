/** Same-frame, read-only stage and work offers for the selected original
 * Orchard owner. These are not credentials or completion claims. The real
 * G/H/F/J/M/N/K and crop writers independently own each operation. */
import { ORCHARD_OWN_LOCAL_VISIT, originalOrchardOwnRequest, originalOrchardPhoneRef, readOriginalOrchardOwnCommand,
  type OrchardOwnCommand,type OrchardOwnOperation,type OrchardOwnPhoneView,type OrchardOwnPlot,type OrchardOwnWork }
  from '../../../shared/types/r2_original_orchard_private_play.ts';
import type { bindOriginalOrchardPersonalFullGeometry,OriginalOrchardStation } from '../world/r2_orchard_personal_full_geometry.ts';
import type { bindOrchardOwnLocalFirstChapter } from '../quests/r2_orchard_first_chapter.ts';
import type { bindOrchardFirstWheat } from './r2_orchard_first_wheat.ts';
import type { bindOrchardOwnLocalTerraces } from './r2_orchard_terraces.ts';
import type { bindOrchardOwnLocalMills } from './r2_orchard_mills.ts';
import type { bindNativeOrchardMillProduct } from './r2_orchard_native_mill_product.ts';
import type { bindOriginalOrchardK } from './r2_orchard_native_k_custody.ts';
import type { bindOriginalKDrySeal } from './r2_original_orchard_k_dry_seal.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { bindOrchardOwnLocalWorkRoot,ownLocalWorkInt,ownLocalWorkReadStamp,type OrchardOwnLocalWorkSelection }
  from './r2_orchard_own_local_work_root.ts';

type Chapter<S>=Pick<ReturnType<typeof bindOrchardOwnLocalFirstChapter<S>>,'actions'|'compareOwnLocalKDisplayRefs'>;
type Farm<S>=ReturnType<typeof bindOrchardFirstWheat<S>>['actions']['crops'];
type J<S>=ReturnType<NonNullable<Farm<S>['grainReservation']>['lookup']>;
type Held=OrchardOwnCommand|null|'unknown';
type Field=OrchardOwnPhoneView['fields'][number];
type Projection=Pick<OrchardOwnPhoneView,'frame'|'stage'|'held'|'fields'|'offers'>;
type KRead<S>=ReturnType<ReturnType<typeof bindOriginalOrchardK<S>>['actions']['readOwn']>;
type PaidRead<S>=ReturnType<ReturnType<typeof bindNativeOrchardMillProduct<S>>['readOwn']>;
type Fields=readonly Field[];
type Side='west'|'east';

export type OrchardOwnLocalStageHost<S>=Readonly<{
  db:SqlConnection;installation:string;room:string;selection:OrchardOwnLocalWorkSelection;
  frame():number;
  /** Actual current selected session/body/file and same native world frame. */
  pin(s:S):Readonly<{actorId:string;visit:typeof ORCHARD_OWN_LOCAL_VISIT;frame:number;current():boolean}>|null;
  /** The actual recorded outstanding command, never a browser claim. */
  held(s:S):Held;
  geometry:ReturnType<typeof bindOriginalOrchardPersonalFullGeometry>;
  ownBag(s:S):OrchardOwnPhoneView['bag'];
  /** Original current-frame attendance, used only to suggest a work button. */
  onDuty(s:S,desk:'farm'|'west'|'east'|'ferry'):boolean;
  readFirstSource(s:S):'verified-ready'|'verified-taken'|null;
  readCurrentJ(s:S):J<S>|null;
  chapter:Chapter<S>;
  terraces:Pick<ReturnType<typeof bindOrchardOwnLocalTerraces<S>>,'actions'>;
  brakes:Pick<ReturnType<typeof bindOrchardOwnLocalMills<S>>,'readOwnTrialSlots'>;
  crops:Farm<S>;
  paid:Pick<ReturnType<typeof bindNativeOrchardMillProduct<S>>,'readOwn'>;
  custody:Pick<ReturnType<typeof bindOriginalOrchardK<S>>['actions'],'readOwn'>;
  seal:Pick<ReturnType<typeof bindOriginalKDrySeal<S>>['actions'],'readOwn'>;
}>;
const plots=[1,2,3,4,5] as const;
const unknownFields:Fields=Object.freeze(plots.map(plot=>Object.freeze({plot,condition:'unknown' as const,plant:null})));
const emptyFields:Fields=Object.freeze(plots.map(plot=>Object.freeze({plot,condition:'empty' as const,plant:null})));
function refFrom(op:OrchardOwnOperation, request:unknown){
  if(typeof request!=='string')return null;
  const ref=request.slice(('own-orchard:'+op+':').length);
  return originalOrchardPhoneRef(ref)&&originalOrchardOwnRequest({op,ref})===request?ref:null;
}
const scopedNativeRef=(op:OrchardOwnOperation,ref:string)=>originalOrchardOwnRequest({op,ref});
function sameOffer(a:OrchardOwnWork,c:OrchardOwnCommand){
  return a.op===c.op&&('plot' in a?'plot' in c&&a.plot===c.plot:!('plot' in c))&&
    ('plant' in a?'plant' in c&&a.plant===c.plant:!('plant' in c))&&
    ('jRef' in a?'jRef' in c&&a.jRef===c.jRef:!('jRef' in c))&&
    ('kRef' in a?'kRef' in c&&a.kRef===c.kRef:!('kRef' in c));
}

export function bindOrchardOwnLocalStage<S>(host:OrchardOwnLocalStageHost<S>){
  const {db,room,installation,chapter,terraces,brakes,crops,paid,custody,seal}=host;
  const root=bindOrchardOwnLocalWorkRoot(db,installation,room,host.selection);
  let busy=false;
  function scope(s:S){
    if(!root.current('idle'))return null;
    const p=host.pin(s);
    if(!p||p.actorId!==root.ownerId||p.visit!==ORCHARD_OWN_LOCAL_VISIT||!ownLocalWorkInt(p.frame))return null;
    const stamp=ownLocalWorkReadStamp(db,host.frame());
    const current=()=>root.current('idle')&&p.current()&&host.frame()===p.frame&&
      root.current('idle')&&stamp!==null&&ownLocalWorkReadStamp(db,host.frame())===stamp;
    return current()?Object.freeze({actor:p.actorId,frame:p.frame,current}):null;
  }

  /** Candidate request keys from the one actual MAIN owner's leaf tables.
   * Match each with the old native reader under the same root before using
   * it, and only invert keys issued by this exact private phone namespace. */
  function known(s:S,frame:number){
    const args=[installation,room,root.ownerId,ORCHARD_OWN_LOCAL_VISIT];
    const j=host.readCurrentJ(s);
    const activeRows=db.all('SELECT request FROM main.r2_orchard_j_first_grain_reservation_v1 '+
      'WHERE installation=? AND room=? AND actor=? AND visit=? AND release_request IS NULL LIMIT 2',args);
    let active:null|Readonly<{ref:string;row:Extract<J<S>,{status:'own-orchard-j-reservation'}>}> = null;
    if(activeRows.length!==0){
      const ref=refFrom('reserve-j',activeRows[0]?.request);
      if(activeRows.length!==1||!ref||!j||j.status!=='own-orchard-j-reservation'||j.state!=='reserved'||
         j.visit!==ORCHARD_OWN_LOCAL_VISIT||j.request!==activeRows[0]?.request||!ownLocalWorkInt(j.frame)||j.frame>frame)return null;
      active=Object.freeze({ref,row:j});
    }else if(j!==null)return null;

    const rows=db.all('SELECT j,side,request FROM main.r2_orchard_first_mill_scale_receipt_v1 '+
      'WHERE installation=? AND room=? AND actor=? AND visit=? ORDER BY frame LIMIT 3',args);
    if(rows.length>2)return null;
    type Mill=Readonly<{ref:string;jRef:string;row:Extract<PaidRead<S>,{status:'own-orchard-mill-scale-receipt'}>}>;
    const items:Partial<Record<Side,Mill>>={};
    for(const selected of rows){
      const side=selected.side;
      if(side!=='west'&&side!=='east'||items[side]!==undefined)return null;
      const ref=refFrom(side==='west'?'mill-m':'mill-n',selected.request),jRef=refFrom('reserve-j',selected.j);
      if(!ref||!jRef)return null;
      const r=paid.readOwn(s,scopedNativeRef(side==='west'?'mill-m':'mill-n',ref));
      if(r.status!=='own-orchard-mill-scale-receipt'||r.request!==selected.request||r.j!==selected.j||
         r.visit!==ORCHARD_OWN_LOCAL_VISIT||r.side!==side||r.itemId!==163||r.produced!==1||
         !ownLocalWorkInt(r.frame)||r.frame>frame)return null;
      items[side]=Object.freeze({ref,jRef,row:r});
    }
    if(items.west&&items.east&&items.west.jRef!==items.east.jRef)return null;

    const found=db.all('SELECT j,request,frame FROM main.r2_orchard_first_k_custody_v1 '+
      'WHERE installation=? AND room=? AND actor=? AND visit=? LIMIT 2',args);
    let handed:null|Readonly<{
      ref:string;jRef:string;frame:number;row:Extract<KRead<S>,{status:'own-orchard-k-receipt'}>;
    }>=null;
    if(found.length!==0){
      const x=found[0],ref=refFrom('handoff-k',x?.request),jRef=refFrom('reserve-j',x?.j);
      if(found.length!==1||!ref||!jRef||!ownLocalWorkInt(x.frame)||x.frame>frame||
         items.west?.jRef!==jRef||items.east?.jRef!==jRef)return null;
      const r=custody.readOwn(s,scopedNativeRef('handoff-k',ref));
      if(r.status!=='own-orchard-k-receipt'||r.request!==x.request||r.j!==x.j||r.visit!==ORCHARD_OWN_LOCAL_VISIT||
         r.custody!=='held-at-k'||r.itemId!==163||r.count!==2)return null;
      handed=Object.freeze({ref,jRef,frame:x.frame,row:r});
    }
    return Object.freeze({active,mills:Object.freeze(items),handed});
  }

  function readOwnReferences(s:S){
    if(busy)return null;
    busy=true;
    try{
      const at=scope(s);
      if(!at||host.held(s)!==null)return null;
      const refs=known(s,at.frame);
      return refs&&host.held(s)===null&&at.current()?Object.freeze({
        jRef:refs.active?.ref??null,westRef:refs.mills.west?.ref??null,
        eastRef:refs.mills.east?.ref??null,kRef:refs.handed?.ref??null,
      }):null;
    }catch{return null;}
    finally{busy=false;}
  }

  function readOwnStage(s:S):Projection|null{
    if(busy)return null;
    busy=true;
    try{
      const captured=scope(s);
      if(!captured)return null;
      const at=captured,held=host.held(s);
      if(held==='unknown')return null;
      const result=(stage:Projection['stage'],fields:Fields,offers:readonly OrchardOwnWork[],pending:OrchardOwnCommand|null=null)=>
        Object.freeze({frame:at.frame,stage,fields,offers:Object.freeze(offers.map(x=>Object.freeze({...x}))),held:pending});
      if(held!==null){
        const exact=readOriginalOrchardOwnCommand(held);
        return exact&&at.current()?result('unknown',unknownFields,[],exact):null;
      }

      const leases:(()=>boolean)[]=[];
      function see(station:OriginalOrchardStation){
        const p=host.geometry.pinOwnStationFoot(at.actor,station);
        if(!p||p.frame!==at.frame||!p.current())return false;
        leases.push(p.current);
        return true;
      }
      function field(plot:OrchardOwnPlot){
        const p=host.geometry.pinOwnPlotFoot(at.actor,plot);
        if(!p||p.frame!==at.frame||!p.current())return false;
        leases.push(p.current);
        return true;
      }
      function finish(stage:Projection['stage'],fields:Fields,offers:readonly OrchardOwnWork[]){
        return host.held(s)===null&&at.current()&&leases.every(check=>check())?
          result(stage,fields,offers):null;
      }

      const story=chapter.actions.readOwn(s),first=host.readFirstSource(s);
      if(story.status!=='own-orchard-first-milestones'||story.visit!==ORCHARD_OWN_LOCAL_VISIT)
        return finish('unknown',unknownFields,[]);
      const count=story.thisVisit.length;
      if(count>4)return finish('unknown',unknownFields,[]);
      let fields=first==='verified-ready'?emptyFields:unknownFields;
      const supply=first==='verified-taken'?crops.inspect(s):null;
      if(supply?.status==='own-crops'){
        const seen=new Set<number>(),q:Field[]=[];
        for(const row of supply.plots){
          if(!plots.includes(row.plot as OrchardOwnPlot)||seen.has(row.plot)||!ownLocalWorkInt(row.plant,1)||
             (row.ground!==0&&row.ground!==2)||row.ground===2&&row.progress!==null||
             row.ground===0&&(typeof row.progress!=='number'||!Number.isFinite(row.progress)||row.progress<0||row.progress>1))
            return finish('unknown',unknownFields,[]);
          seen.add(row.plot);
          q.push(Object.freeze({plot:row.plot as OrchardOwnPlot,plant:row.plant,
            condition:row.ground===2?'cut' as const:row.progress===1?'ripe' as const:'growing' as const}));
        }
        fields=Object.freeze(plots.map((plot,i)=>q.find(p=>p.plot===plot)??emptyFields[i]!));
      }

      if(count===0)return finish('arrival',fields,see('G')?[{op:'file-g'}]:[]);
      if(count===1){
        const survey=terraces.actions.read(s);
        if(survey.status!=='own-terrace-readings'||survey.visit!==ORCHARD_OWN_LOCAL_VISIT)return finish('unknown',fields,[]);
        if(survey.next==='dry')return finish('survey',fields,see('H')?[{op:'observe-h'}]:[]);
        if(survey.next==='flood')return finish('survey',fields,see('F')?[{op:'observe-f'}]:[]);
        if(!survey.compared)return finish('unknown',fields,[]);
        const trials=brakes.readOwnTrialSlots(s);
        if(!trials||trials.visit!==ORCHARD_OWN_LOCAL_VISIT)return finish('unknown',fields,[]);
        const m=see('M'),n=see('N');
        if(trials.bothTested)return finish('survey',fields,m||n?[{op:'file-survey'}]:[]);
        return finish('survey',fields,m&&trials.westUnused?[{op:'brake-m'}]:
          n&&trials.eastUnused?[{op:'brake-n'}]:[]);
      }

      const refs=known(s,at.frame),bag=host.ownBag(s);
      if(!refs||!bag||!ownLocalWorkInt(bag.wheat)||!ownLocalWorkInt(bag.flour))return finish('unknown',fields,[]);
      const {active,mills,handed}=refs;
      const wheatNow=bag.wheat,west=mills.west,east=mills.east;
      function cropOnlyOffers(){
        const candidates:OrchardOwnWork[]=[];
        for(const q of fields){
          if(!field(q.plot))continue;
          if(q.condition==='empty'&&wheatNow>0)candidates.push({op:'sow',plot:q.plot});
          else if(q.condition==='ripe'&&q.plant!==null)candidates.push({op:'harvest',plot:q.plot,plant:q.plant});
          else if(q.condition==='cut'&&q.plant!==null)candidates.push({op:'pickup',plot:q.plot,plant:q.plant});
        }
        return candidates;
      }
      if(handed){
        if(count!==4||!west||!east)return finish('unknown',fields,[]);
        if(!see('K')){
          // The original K parcel is no longer in the bag. The old J
          // cancellation can release its retained seed, never refund flour
          // or supply a new source. Do not infer off-foot seal history.
          const originalJ=scopedNativeRef('reserve-j',handed.jRef),j=crops.grainReservation?.lookup(s,originalJ);
          if(!j||j.status!=='own-orchard-j-reservation'||j.visit!==ORCHARD_OWN_LOCAL_VISIT||
             j.request!==originalJ||!ownLocalWorkInt(j.frame)||j.frame>handed.frame)
            return finish('dry-seal',fields,[]);
          if(j.state==='reserved'&&active?.ref===handed.jRef)
            return finish('dry-seal',fields,see('J')?[{op:'cancel-j',jRef:handed.jRef}]:[]);
          if(j.state!=='released'||active!==null||!refFrom('cancel-j',j.releaseRequest)||
             first!=='verified-taken'||supply?.status!=='own-crops')return finish('dry-seal',fields,[]);
          return finish('dry-seal',fields,cropOnlyOffers());
        }
        const r=seal.readOwn(s,handed.row.request);
        if(r.status==='own-original-k-dry-seal-read'&&r.originalK===handed.row.request&&
           refFrom('dry-seal-k',r.request)&&r.scope==='local-record-only'&&r.sealedLots===2&&
           ownLocalWorkInt(r.frame,handed.frame+1)&&r.frame<=at.frame)return finish('sealed',fields,[]);
        return finish('dry-seal',fields,r.status==='own-original-k-dry-seal-not-recorded'&&
          r.originalK===handed.row.request&&r.scope==='local-record-only'&&at.frame>handed.frame&&host.onDuty(s,'ferry')?
          [{op:'dry-seal-k',kRef:handed.ref}]:[]);
      }

      if(!active){
        if((west||east)&&count===3&&!handed){
          // One real original paid side plus a later real release of *that*
          // filed J permanently stops the other side this visit. Only the
          // original cultivation commands for the actual remaining bag stay.
          const one=west??east;
          if(!one||west&&east)return finish('unknown',fields,[]);
          const originalJ=scopedNativeRef('reserve-j',one.jRef),j=crops.grainReservation?.lookup(s,originalJ);
          if(!j||j.status!=='own-orchard-j-reservation'||j.visit!==ORCHARD_OWN_LOCAL_VISIT||
             j.request!==originalJ||j.state!=='released'||!refFrom('cancel-j',j.releaseRequest)||
             !ownLocalWorkInt(j.frame)||j.frame>one.row.frame)return finish('unknown',fields,[]);
          const release=db.all('SELECT frame,release_request,release_frame FROM main.r2_orchard_j_first_grain_reservation_v1 '+
            'WHERE installation=? AND room=? AND actor=? AND visit=? AND request=? LIMIT 2',
            [installation,room,at.actor,ORCHARD_OWN_LOCAL_VISIT,originalJ]);
          const r=release[0];
          if(release.length!==1||r.frame!==j.frame||r.release_request!==j.releaseRequest||
             !ownLocalWorkInt(r.release_frame,one.row.frame)||r.release_frame>at.frame)return finish('unknown',fields,[]);
          const sameFile=chapter.compareOwnLocalKDisplayRefs(s,{
            j:j.request,jFrame:j.frame,jStock:[...j.west,...j.east,j.seed]
              .map(g=>JSON.stringify([g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit])),
          });
          if(sameFile?.visit!==ORCHARD_OWN_LOCAL_VISIT||sameFile.steps!==3||sameFile.j!=='matched-current-filed')
            return finish('unknown',fields,[]);
          return finish('mill-stopped',fields,first==='verified-taken'&&supply?.status==='own-crops'?cropOnlyOffers():[]);
        }
        if(west||east||count===4)return finish('unknown',fields,[]); // no substituting an old paid reservation
        if(first==='verified-ready')return finish('grow',fields,field(3)?[{op:'take-first-wheat'}]:[]);
        if(first!=='verified-taken'||supply?.status!=='own-crops')return finish('unknown',fields,[]);
        const wantsFive=bag.wheat===5&&supply.ownGrownStock?.visit===ORCHARD_OWN_LOCAL_VISIT&&
          supply.ownGrownStock.units.length===5;
        const candidates:OrchardOwnWork[]=[];
        if(wantsFive&&see('J')&&host.onDuty(s,'farm'))candidates.push({op:'reserve-j'});
        for(const q of fields){
          if(!field(q.plot))continue;
          if(q.condition==='empty'&&bag.wheat>0&&!wantsFive)candidates.push({op:'sow',plot:q.plot});
          else if(q.condition==='ripe'&&q.plant!==null)candidates.push({op:'harvest',plot:q.plot,plant:q.plant});
          else if(q.condition==='cut'&&q.plant!==null)candidates.push({op:'pickup',plot:q.plot,plant:q.plant});
        }
        return finish(wantsFive?'reserve':'grow',fields,candidates);
      }

      const j=active.row;
      if((west&&west.jRef!==active.ref)||(east&&east.jRef!==active.ref))return finish('unknown',fields,[]);
      const filed=chapter.compareOwnLocalKDisplayRefs(s,{
        j:j.request,jFrame:j.frame,jStock:[...j.west,...j.east,j.seed]
          .map(g=>JSON.stringify([g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit])),
        ...(west?{west:west.row.request,westFrame:west.row.frame}:{}),
        ...(east?{east:east.row.request,eastFrame:east.row.frame}:{}),
      });
      if(!filed||filed.visit!==ORCHARD_OWN_LOCAL_VISIT||filed.steps!==count)return finish('unknown',fields,[]);
      if(count===2||count===3&&filed.j==='not-current-filed'){
        if(west||east)return finish('unknown',fields,[]);
        return finish('reserve',fields,see('J')?[{op:'file-j'},{op:'cancel-j',jRef:active.ref}]:[]);
      }
      if(filed.j!=='matched-current-filed')return finish('unknown',fields,[]);
      if(count===3){
        const m=see('M'),n=see('N');
        if(west&&east)return finish('mill',fields,m||n?[{op:'file-paid-pair'}]:[]);
        if(bag.wheat!==(west||east?3:5))return finish('unknown',fields,[]);
        if(m&&!west&&host.onDuty(s,'west'))return finish('mill',fields,[{op:'mill-m',jRef:active.ref}]);
        if(n&&!east&&host.onDuty(s,'east'))return finish('mill',fields,[{op:'mill-n',jRef:active.ref}]);
        return finish('mill',fields,see('J')?[{op:'cancel-j',jRef:active.ref}]:[]);
      }
      if(!west||!east||filed.pair!=='matched-current-filed')return finish('unknown',fields,[]);
      return finish('handoff',fields,bag.wheat===1&&bag.flour>=2&&see('K')&&host.onDuty(s,'ferry')?
        [{op:'handoff-k',jRef:active.ref}]:[]);
    }catch{return null;}
    finally{busy=false;}
  }
  return Object.freeze({
    readOwnStage,readOwnReferences,
    offered(s:S,c:OrchardOwnCommand){return readOwnStage(s)?.offers.some(a=>sameOffer(a,c))===true;},
  });
}
