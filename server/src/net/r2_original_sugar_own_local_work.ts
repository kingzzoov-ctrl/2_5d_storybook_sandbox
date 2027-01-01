import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readSugarOwnLocalRoot,type SugarOwnLocalRoot,type SugarOwnLocalView} from '../db/r2_original_sugar_own_local_private_file.ts';
import {prepareSugarOwnAppend,projectSugarOwnProgress,sugarDigest,type SugarOwnJournal} from '../db/r2_original_sugar_own_local_journal.ts';
import {SUGAR_LOCAL_PUBLIC,SUGAR_FRESH_UNITS,sugarCanAttempt,sugarGrain,sugarGrainIndex,sugarUnusedGrains,
  isSugarLocalExposureAction,type SugarLocalCommand,type SugarLocalAction,type SugarLocalPublicAction,type SugarOwnEvidence,type SugarOwnDetail}
  from '../quests/r2_original_sugar_own_local.ts';
import {SUGAR_GRAINS,SUGAR_ROUTES,SUGAR_SITES} from '../world/r2_sugar_own_local_layout.ts';
import {ownsSugarOwnSite,readSugarOwnGauge,readSugarOwnPlayerFoot,observeSugarOwnFoot} from '../world/r2_sugar_own_local_footing.ts';
import {stageSugarOwnBag,stageSugarOwnSlots,publishSugarOwnBag,readSugarOwnBagCut,readSugarOwnSlotsCut} from './r2_original_sugar_own_local_inventory.ts';
import {sugarOriginalMillRecipe,sugarOwnOvenReady,stageSugarOwnOven,publishSugarOwnOven,readSugarOwnOvenCut} from '../sim/r2_sugar_own_local_oven.ts';
import {readSugarOwnDuty} from '../npc/r2_sugar_own_local_residents.ts';
import {readSugarOwnActualExposure,planSugarOwnExposure,publishSugarOwnExposure} from '../sim/r2_sugar_own_local_exposure.ts';
import {readSugarOwnTerrainCut,stageSugarOwnCrop,publishSugarOwnCrop} from '../world/r2_sugar_own_local_terrain.ts';

const deny=():never=>{throw Error('Sugar original local chapter exact stage not proved');};
type Block='wet'|'expired'|'duty'|'footing';
function proof(r:SugarOwnLocalView,root:SugarOwnLocalRoot,raw:SqlConnection,a:SugarLocalAction):
    Readonly<{detail:SugarOwnDetail;condition:SugarOwnEvidence['condition']}|{blocked:Block}>|null{
  const s=r.chapterImage.state,ex=readSugarOwnActualExposure(root,raw);
  if(!ex||!sugarCanAttempt(s,a))return null;
  const condition=ex.condition,ok=(detail:SugarOwnDetail)=>Object.freeze({detail,condition});
  if(isSugarLocalExposureAction(a))return ex.pending?.action===a&&s.lot&&condition?ok({kind:'exposure',lot:s.lot}):null;
  if(ex.pending||!r.body)return null;
  const p=readSugarOwnPlayerFoot(r.world,r.ownerId,r.body);
  if(!p)return null;
  const at=(site:typeof SUGAR_SITES[keyof typeof SUGAR_SITES])=>ownsSugarOwnSite(r.world,p,site);
  const not=(blocked:Block='footing')=>Object.freeze({blocked});
  if(a==='read-low-marker')return at(SUGAR_SITES.marker)?ok({kind:'site'}):not();
  if(a==='read-low-gauge'||a==='read-north-gauge'){
    const key=a==='read-low-gauge'?'low':'north',read=readSugarOwnGauge(r.world,p,key),fixture=SUGAR_SITES[key];
    if(!read)return not();
    return ok({kind:'gauge',amount:read.amount,fixtureRef:sugarDigest(['sugar-true-gauge@1',r.scope,fixture.cell,read.cell,read.id])});
  }
  if(a==='file-survey')return at(SUGAR_SITES.dispatch)&&s.north&&r.frame>s.north.frame?ok({kind:'site'}):not();
  if(sugarGrain(a))return at(SUGAR_GRAINS[sugarGrainIndex(a)]!)?ok({kind:'grain',grain:a}):not();
  if(a==='mill'){
    const input=sugarUnusedGrains(s),wet=observeSugarOwnFoot(r.world,53,31);
    return at(SUGAR_SITES.mill)&&sugarOriginalMillRecipe()&&wet?.wet===260&&input.length>=2?
      ok({kind:'mill',grains:[input[0]!,input[1]!]}):not();
  }
  if(a==='bake'){
    if(!at(SUGAR_SITES.oven)||!sugarOwnOvenReady(root,raw))return not();
    const duty=readSugarOwnDuty(root,raw,0);
    return duty?Object.freeze({detail:Object.freeze({kind:'bake' as const,flour:[s.flour[0]!.ref,s.flour[1]!.ref] as const,duty}),
      condition:Object.freeze({frame:r.frame,spent:0,wet:false})}):not('duty');
  }
  if(!s.lot||!condition)return null;
  const route=a==='choose-north'?'north':a==='choose-south'?'south':s.route;
  if(!route)return null;
  const slot=SUGAR_ROUTES[route].site;
  const custody=(slotId:'north'|'south'|'receiving',travel:boolean,duty:string|null=null)=>ok({kind:'custody',route,lot:s.lot!,slot:slotId,travel,duty});
  if(a==='choose-north'||a==='choose-south')return at(SUGAR_SITES.oven)?custody(route,false):not();
  if(a==='park')return at(slot)&&ex.out?custody(route,true):not();
  if(a==='retrieve')return at(slot)?custody(route,false):not();
  if(a==='withdraw-sign')return at(slot)?custody(route,false):not();
  if(a==='sign-dry'||a==='receive'){
    if(condition.wet)return not('wet');
    if(condition.spent>=SUGAR_FRESH_UNITS)return not('expired');
    if(a==='sign-dry')return at(slot)&&ex.out?custody(route,true):not();
    if(!at(SUGAR_SITES.receive)||!at(SUGAR_SITES.receivingSign)||!ex.delivery)return not();
    const duty=readSugarOwnDuty(root,raw,1);
    return duty?custody('receiving',true,duty):not('duty');
  }
  return null;
}
export function readSugarOwnLocalOffers(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='chapter-read'||!r.current()||r.attemptEpoch===null)return null;
  const exp=readSugarOwnActualExposure(root,raw);if(!exp||exp.pending)return null;
  const enabled:SugarLocalPublicAction[]=[],s=r.chapterImage.state;
  let blocked:Block|null=null;
  for(const a of SUGAR_LOCAL_PUBLIC){
    const f=proof(r,root,raw,a);
    if(f&&'detail' in f)enabled.push(a);
    else if(f&&'blocked' in f&&(f.blocked!=='footing'||blocked===null))blocked=f.blocked;
  }
  const status=projectSugarOwnProgress(r.chapterImage);
  const phase=s.received?'received':s.signed?'signed':s.held==='north'||s.held==='south'?'parked':s.lot?'carry':
    s.flour.length===2?'bake':sugarUnusedGrains(s).length>=2?'mill':s.survey?'harvest':'survey';
  return r.current()?Object.freeze({progress:Object.freeze({...status,condition:exp.condition}),enabled:Object.freeze(enabled),attemptEpoch:r.attemptEpoch,blocked,phase}):null;
}
export type SugarNativeStage='crop'|'bag'|'slot'|'oven';
export type SugarChapterStaging=Readonly<{
  journal(r:SugarOwnLocalView,before:string,after:string,c:SugarLocalCommand,e:SugarOwnEvidence):boolean;
  withStage<T>(kind:SugarNativeStage,work:()=>T):T;
}>;
export function prepareSugarOwnLocalChapter(root:SugarOwnLocalRoot,raw:SqlConnection,c:SugarLocalCommand){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!==(isSugarLocalExposureAction(c.action)?'native-exposure':'chapter')||!r.current())return null;
  const e=proof(r,root,raw,c.action),ex=readSugarOwnActualExposure(root,raw);
  if(!e||!('detail' in e)||!ex)return null;
  if(isSugarLocalExposureAction(c.action)?ex.pending!==c:c.attemptEpoch!==r.attemptEpoch||ex.pending!==null)return null;
  const evidence:SugarOwnEvidence=Object.freeze({frame:r.frame,nativeRef:sugarDigest(['sugar-original-local-report@1',r.scope,r.frame,
    r.seatRef,r.chapterImage.digest,c,e.detail]),condition:e.condition,detail:e.detail});
  const append=prepareSugarOwnAppend(r.scope,r.chapterImage.raw,c,evidence);
  return append&&r.current()?Object.freeze({append,evidence}):null;
}
export function stageSugarOwnLocalChapter(root:SugarOwnLocalRoot,raw:SqlConnection,c:SugarLocalCommand,
    prepared:NonNullable<ReturnType<typeof prepareSugarOwnLocalChapter>>,staging:SugarChapterStaging){
  const r=readSugarOwnLocalRoot(root,raw,'active'),again=prepareSugarOwnLocalChapter(root,raw,c);
  if(!r||!again||again.append.raw!==prepared.append.raw||!r.current())return deny();
  const {append,evidence}=prepared,next=append.image,a=c.action;
  const oldTerrain=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage),oldBag=readSugarOwnBagCut(raw,r.chapterImage),
    oldSlot=readSugarOwnSlotsCut(raw,r.chapterImage),oldOven=readSugarOwnOvenCut(raw,r.chapterImage);
  if(!oldTerrain||oldBag===null||oldSlot===null||oldOven===null)return deny();
  const crop=sugarGrain(a)?staging.withStage('crop',()=>stageSugarOwnCrop(root,raw,next,sugarGrainIndex(a))):null;
  const bag=r.operation==='chapter'&&oldBag!==null&&
    (sugarGrain(a)||a==='mill'||a==='bake'||a==='park'||a==='retrieve'||a==='receive')?
    staging.withStage('bag',()=>stageSugarOwnBag(root,raw,next,a)):null;
  if((sugarGrain(a)||a==='mill'||a==='bake'||a==='park'||a==='retrieve'||a==='receive')&&!bag)return deny();
  const oven=a==='bake'?staging.withStage('oven',()=>stageSugarOwnOven(root,raw,next)):null;
  const slots=a==='park'||a==='retrieve'||a==='receive'?
    staging.withStage('slot',()=>stageSugarOwnSlots(root,raw,next,a)):oldSlot;
  const exposure=planSugarOwnExposure(root,raw,c,next);
  if(!staging.journal(r,r.chapterImage.raw,append.raw,c,evidence))return deny();
  if(readSugarOwnTerrainCut(raw,r.room.id,next)?.digest!==(crop?.next.digest??oldTerrain.digest)||
    readSugarOwnBagCut(raw,next)!==(bag?.bytes??oldBag)||readSugarOwnSlotsCut(raw,next)!==slots||
    readSugarOwnOvenCut(raw,next)!==(oven??oldOven)||!r.current())return deny();
  return Object.freeze({crop,bag,oven,slots,exposure,image:next});
}
export type SugarChapterCommit=ReturnType<typeof stageSugarOwnLocalChapter>;
export function publishSugarOwnLocalChapter(root:SugarOwnLocalRoot,raw:SqlConnection,stage:SugarChapterCommit){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.chapterImage.raw!==stage.image.raw||!r.current())return false;
  return (!stage.crop||publishSugarOwnCrop(root,raw,stage.crop))&&(!stage.bag||publishSugarOwnBag(root,raw,stage.bag))&&
    (!stage.oven||publishSugarOwnOven(root,raw,stage.oven))&&publishSugarOwnExposure(root,raw,stage.exposure)&&
    readSugarOwnSlotsCut(raw,stage.image)===stage.slots&&r.current();
}
