/** Physical, deliberately selected original V1 private meadow-bobo file.
 * Same genuine native #711 shell, separate fixed device/inode marker mode,
 * basename, account entitlement, route, receipts and checkpoint section. */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { MEADOW_BOBO_FORMAT,meadowBoboSha256 } from '../auth/original_ordinary_meadow_bobo_owner.ts';
import { MEADOW_BOBO_EDITION } from '../../../shared/types/v1_original_meadow_bobo.ts';
import { ORIGINAL_OWN_711_MAINHAND } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import { SPAWN_POINT } from '../../../shared/world/overworld.ts';
import { selectOriginalOwn711NativeFile,ownsOriginalOwn711FileRoot,readOriginalMeadowBoboGrowthIdentity,
  type OriginalOwn711TerminalCut } from '../db/driver.sqlite.ts';
import { migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,migrateStartingInventory } from '../db/repo.ts';
import { RoomRuntime,type RoomRuntimeOptions } from './room.ts';
import { bindOriginalOwn711ProvisionalRoom,finishOriginalOwn711PlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { createOriginalOwn711NativeWorld } from './original_ordinary_own_711_composer.ts';
import { prepareOriginalMeadowBoboTransport,selectAuthenticOriginalMeadowBoboPlay,originalOwn711CustodyDigest }
  from './original_ordinary_play_actor.ts';
import { installOriginalOwn711Slot,readOriginalOwn711TerminalSlotSection,readOriginalOwn711GrantAbsence } from './original_ordinary_wooden_sword_slot.ts';
import { prepareOriginalOwn711TerminalAssetCheckpoint,type Own711AssetCheckpoint } from './original_ordinary_wooden_sword_inventory.ts';
import { makeOriginalMeadowBoboStore } from './original_ordinary_meadow_bobo_store.ts';
import { bindOriginalMeadowBoboBridge } from './original_ordinary_meadow_bobo_actor.ts';
import { consumeMeadowBoboControlSelection,type MeadowBoboSelection } from './original_ordinary_meadow_bobo_operator_selection.ts';

export type OriginalMeadowBoboNativeDrain=object;
type Phone=Readonly<{format:typeof MEADOW_BOBO_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string}>;
type GrowthTerminal=Readonly<{format:typeof MEADOW_BOBO_FORMAT;edition:typeof MEADOW_BOBO_EDITION;roomId:'play';
  worldSaveId:string;saveEpoch:string;installation:string;frame:number;cutDigest:string}>;
const cutDigest=(cut:OriginalOwn711TerminalCut)=>meadowBoboSha256(JSON.stringify(cut));
const one=(r:IncomingMessage,k:string)=>r.headersDistinct[k]?.length===1?r.headersDistinct[k]![0]:undefined;

export async function selectMeadowBoboOperatorPrivatePlay(selection:MeadowBoboSelection,phone:Phone){
  const selectionView=consumeMeadowBoboControlSelection(selection);
  if(!selectionView||!selectionView.current()||phone.format!==MEADOW_BOBO_FORMAT||
     /^\/v1\/meadow-bobo\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(phone.pagePath)?.[0]!==phone.pagePath||
     !(phone.browserModule instanceof Uint8Array)||phone.browserModule.length===0||phone.browserModule.length>4*1024*1024)
    throw Error('Actual original meadow-bobo control selection and verified module required');
  const c=selectionView;
  const script=Buffer.from(phone.browserModule),origin=new URL(c.accounts.origin);
  if(meadowBoboSha256(script)!==phone.browserModuleSha256||origin.protocol!=='https:'||origin.origin!==c.accounts.origin)
    throw Error('Original meadow-bobo phone bytes or authority changed');
  const page=phone.pagePath,modulePath=page+'/module',socketPath=page+'/socket';
  const prepared=prepareOriginalMeadowBoboTransport(c.accounts,c.controller,socketPath),choice=c.choice,owner=c.owner.ownerId;
  const clock:RoomRuntimeOptions['clock']=Object.freeze({nowMs:()=>Date.now()});
  const common=Object.freeze({edition:ORIGINAL_OWN_711_MAINHAND,assetMode:'original-meadow-bobo-v1' as const,
    path:choice.path,identityScope:c.scope,ownerId:owner,bindingDigest:originalOwn711CustodyDigest(c.owner.custody),
    accounts:c.accounts,selectedSession:c.session,meadowBoboSelection:c.nativeSelection});
  if(!c.current())throw Error('Actual meadow-bobo chooser lost its physical control');
  const file=choice.mode==='create'?await selectOriginalOwn711NativeFile({...common,mode:'create',displayName:choice.displayName,nowMs:clock.nowMs()}):
    await selectOriginalOwn711NativeFile({...common,mode:'reopen',installation:choice.previousTerminal.installation});
  try{
    const currentSelection=()=>c.current()&&!!c.owner.observe(c.session);
    const native=(phase:'installing'|'live'|'terminal',inside:boolean)=>
      readOriginalMeadowBoboGrowthIdentity(file.raw,owner,phase,inside)?.installation===file.installation;
    if(!currentSelection()||!native(choice.mode==='create'?'installing':'terminal',false))
      throw Error('Selected actual meadow-bobo file no longer matches');
    if(choice.mode==='create'){
      const now=clock.nowMs();
      if(!Number.isSafeInteger(now)||now<0||!native('installing',false)||
         readOriginalOwn711GrantAbsence(file.raw,owner)!=='absent-v3')throw Error('Actual meadow-bobo fresh v3 unavailable');
      file.raw.transaction(()=>{
        if(!native('installing',true)||!currentSelection()||readOriginalOwn711GrantAbsence(file.raw,owner)!=='absent-v3')
          throw Error('Not the new original meadow-bobo root');
        const v3=migrateStartingInventory(file.db,now);
        if(v3.drift||!v3.applied||readOriginalOwn711GrantAbsence(file.raw,owner)!=='empty-v3'||!native('installing',true))
          throw Error('Original meadow-bobo v3 source did not settle');
      });
      if(!native('installing',false)||!currentSelection()||readOriginalOwn711GrantAbsence(file.raw,owner)!=='empty-v3'||
         migrateRoomSystems(file.db,now).drift||!native('installing',false)||
         migrateWorldPersistence(file.db,now).drift||!native('installing',false)||
         migrateRoomRuntime(file.db,now).drift||!native('installing',false))throw Error('Actual meadow-bobo native migration source unknown');
      file.raw.transaction(()=>{
        if(!native('installing',true)||!installOriginalOwn711Slot(file.raw,owner)||!native('installing',true))
          throw Error('Actual meadow-bobo empty original mainhand root unknown');
      });
    }
    const world=createOriginalOwn711NativeWorld(file);
    const room=new RoomRuntime({roomId:'play',ownerId:owner,name:'原本人草甸首王与成长',clock,requireJoinToken:true,
      maxPlayers:1,worldSeed:0x5eed,spawnOrigin:{x:SPAWN_POINT.x,y:SPAWN_POINT.y},host:world},file.db);
    if(!await bindOriginalOwn711ProvisionalRoom(room,world,file.db,file.provisionalWriter,file.mode==='create'?'installing':'terminal')||
        !currentSelection())throw Error('Actual meadow-bobo original native room/world unavailable');
    const store=makeOriginalMeadowBoboStore(room,randomUUID(),clock.nowMs);
    let lease=null;
    if(file.mode==='create'){
      if(!store.install()||!currentSelection())throw Error('Native meadow-bobo initial action ledger unconfirmed');
      lease=file.sealFreshAfterNativeMount(phase=>native('installing',phase==='active')&&store.catalog()&&currentSelection());
    }else{
      if(choice.mode!=='reopen')throw Error('Original meadow-bobo terminal selection mismatch');
      const before=choice.previousTerminal;
      if(!file.prepareColdInOwnerRoot((token,cut)=>ownsOriginalOwn711FileRoot(token,file.raw,'resume')&&
        cut.installation===before.installation&&cut.frame===before.frame&&cutDigest(cut)===before.cutDigest&&
        typeof cut.sections.growth==='string'&&store.checkCut(cut.sections.growth,cut.frame)&&
        world.restoreOriginalOwn711TerminalAssetsInOwnerRoot(token,file.db,'play',cut.sections.world)&&world.frame===cut.frame&&
        ownsOriginalOwn711FileRoot(token,file.raw,'resume'))||!currentSelection())
        throw Error('Original meadow-bobo untouched cold source unavailable');
      lease=file.resumeInOwnerRoot((token,cut)=>ownsOriginalOwn711FileRoot(token,file.raw,'resume')&&
        cutDigest(cut)===before.cutDigest&&world.frame===cut.frame&&typeof cut.sections.growth==='string'&&
        store.prepareRestore(token,cut.sections.growth,cut.frame)&&room.restoreOriginalOwn711TerminalPlayerInOwnerRoot(token,cut.sections.player)&&
        store.restore(token,cut.sections.growth,cut.frame)&&ownsOriginalOwn711FileRoot(token,file.raw,'resume'));
    }
    if(!lease||!native('live',false)||!currentSelection()||!finishOriginalOwn711PlayWriterRoom(room,lease)||
       !file.current('idle'))throw Error('Actual live meadow-bobo root unavailable');
    const bridge=bindOriginalMeadowBoboBridge(room,store);
    const actor=selectAuthenticOriginalMeadowBoboPlay(room,c.accounts,c.controller,prepared,bridge);
    let stopping=false,closed:'pending'|'confirmed'|'unknown'='pending',lastProof:object|null=null;
    let published:GrowthTerminal|null=null;
    const ready=()=>!stopping&&closed==='pending'&&file.current('idle')&&!!c.owner.observe(c.session);
    const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>草甸首王与成长</title>'+
      '<script type="module" src="'+modulePath+'"></script></head>'+
      '<body><main id="own-meadow-bobo-root" data-page="'+page+'" data-socket="'+socketPath+'"><p>正在核对本人原普通首王档。</p></main></body></html>';
    const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin',
      'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "+
      "connect-src wss://"+origin.host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
    function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
      if(req.url!==page&&req.url!==modulePath)return false;
      if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
      const module=req.url===modulePath,cx=req.socket;
      let allowed=false;
      try{
        if(ready()&&cx instanceof TLSSocket&&isOriginalDirectTlsHttp1Socket(cx)&&req.method==='GET'&&
           req.httpVersionMajor===1&&req.httpVersionMinor===1&&one(req,'host')?.toLowerCase()===origin.host.toLowerCase()){
          if(module)allowed=one(req,'sec-fetch-site')==='same-origin'&&one(req,'sec-fetch-mode')==='cors'&&
            one(req,'sec-fetch-dest')==='script'&&(req.headersDistinct.origin===undefined||one(req,'origin')===origin.origin);
          else{
            const session=c.controller.localPageSession(req,cx,page);
            allowed=session===c.session&&!!c.owner.observe(session)&&
              file.raw.get('SELECT id FROM main.users WHERE id=?',[owner])?.id===owner;
          }
          allowed=allowed&&req.socket===cx&&!cx.destroyed&&ready();
        }
      }catch{/* Unknown is never a game publication. */}
      if(!allowed){res.writeHead(ready()?401:503,{...headers,'content-type':'text/plain; charset=utf-8'});
        res.end('未确认当前本人原普通首王档。');return true;}
      res.writeHead(200,{...headers,'content-type':module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
      res.end(module?script:html);return true;
    }
    function stop(){
      if(stopping)return true;
      if(closed!=='pending'||!actor.beginOriginalOwn711TerminalDrain())return false;
      stopping=true;return true;
    }
    function ownsCurrentPhysicalDrain(p:object){
      return stopping&&lastProof===p&&(closed==='confirmed'||closed==='pending'&&actor.readOriginalOwn711TerminalDrain()===p);
    }
    function provePhysicalDrain(){
      if(!stopping)return null;
      const p=actor.readOriginalOwn711TerminalDrain();
      if(!p)return null;
      if(lastProof!==null&&lastProof!==p)return null;
      lastProof=p;return p;
    }
    function finish(proof:object){
      if(closed!=='pending')return closed;
      if(!ownsCurrentPhysicalDrain(proof))return closed;
      let participant:Own711AssetCheckpoint|null=null,cutWord:string|null=null,worldWord:string|null=null,
        playerWord:string|null=null,slotWord:string|null=null;
      try{
        const ok=file.captureTerminalInOwnerRoot(lease!,world.frame,proof,token=>{
          if(!ownsOriginalOwn711FileRoot(token,file.raw,'capture')||!room.stageOriginalOwn711TerminalMaxHpInOwnerRoot(token))return null;
          const input=room.readOriginalOwn711AssetInput(owner,token);
          participant=prepareOriginalOwn711TerminalAssetCheckpoint(room,owner,token);
          if(!input||!participant)return null;
          const now=clock.nowMs();
          worldWord=world.stageOriginalOwn711TerminalAssetsInOwnerRoot(token,file.db,'play',now,input,participant);
          cutWord=worldWord?store.capture(token,world.frame,now):null;
          playerWord=cutWord?room.captureOriginalOwn711TerminalPlayerInOwnerRoot(token,now):null;
          slotWord=playerWord?readOriginalOwn711TerminalSlotSection(file.db,file.raw,owner,token,'capture',file.provisionalWriter):null;
          return worldWord&&playerWord&&slotWord&&cutWord&&ownsOriginalOwn711FileRoot(token,file.raw,'capture')?
            Object.freeze({world:worldWord,player:playerWord,slot:slotWord,growth:cutWord}):null;
        });
        if(!ok||!participant||!worldWord||!playerWord||!slotWord||!cutWord||!file.terminalConfirmed()||
           !store.checkCut(cutWord,world.frame)){closed='unknown';return closed;}
        (participant as Own711AssetCheckpoint).confirm();
        const cut=Object.freeze({format:'own-711-terminal@1' as const,installation:file.installation,ownerId:owner,
          frame:world.frame,sections:Object.freeze({world:worldWord,player:playerWord,slot:slotWord,growth:cutWord})});
        if(!file.terminalConfirmed()||!file.closeConfirmedTerminalFile()){closed='unknown';return closed;}
        published=Object.freeze({format:MEADOW_BOBO_FORMAT,edition:MEADOW_BOBO_EDITION,roomId:'play',
          worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,installation:file.installation,
          frame:world.frame,cutDigest:cutDigest(cut)});
        closed='confirmed';return closed;
      }catch{closed='unknown';return closed;}
    }
    if(!currentSelection())throw Error('Unconfirmed meadow-bobo physical control before publication');
    const service=Object.freeze({entryReady:ready,handlePage,handleUpgrade:actor.onUpgrade,
      advance:()=>ready()&&actor.advanceOriginalRoom(),canStop:actor.canBeginOriginalOwn711TerminalDrain,stop,finish,
      ownsCurrentPhysicalDrain,provePhysicalDrain,confirmedTerminalAfterPhysicalDrain:(proof:object)=>
        closed==='confirmed'&&proof===lastProof&&published!==null});
    return Object.freeze({service,closeConfirmedOperatorTerminal(proof:object){
      return service.confirmedTerminalAfterPhysicalDrain(proof)?published:null;
    }});
  }catch(e){
    if(file.mode==='reopen'){try{file.releaseUnpublishedColdFile();}catch{/* No unproven release. */}}
    throw e;
  }
}
