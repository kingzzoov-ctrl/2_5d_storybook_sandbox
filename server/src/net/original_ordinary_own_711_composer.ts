/** Explicit selected owner-local ordinary #711 composition. Importing this
 * source opens no route/listener/file and changes no ordinary/default play.
 * It accepts an already genuine scoped character custody and an exact
 * pre-selected browser module, never a player id from a URL or browser. */
import { createHash } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { selectOriginalOwn711NativeFile,ownsOriginalOwn711FileRoot,readOriginalNodeSqliteNativeTransactionActive,readOriginalOwn711NativeAssetMode } from '../db/driver.sqlite.ts';
import { migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,migrateStartingInventory } from '../db/repo.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type RoomRuntimeOptions } from './room.ts';
import { bindOriginalOwn711ProvisionalRoom,finishOriginalOwn711PlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { prepareOriginalOwn711Transport,selectAuthenticOriginalOwn711Play,originalOwn711CustodyDigest,
  ORIGINAL_ORDINARY_PLAY_PAGE,ORIGINAL_ORDINARY_PLAY_TLS_PATH } from './original_ordinary_play_actor.ts';
import { installOriginalOwn711Slot,readOriginalOwn711TerminalSlotSection,readOriginalOwn711GrantAbsence } from './original_ordinary_wooden_sword_slot.ts';
import { prepareOriginalOwn711TerminalAssetCheckpoint,type Own711AssetCheckpoint } from './original_ordinary_wooden_sword_inventory.ts';
import { ORIGINAL_OWN_711_MAINHAND } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import { overworld,overworldCell,WORLD_SIZE,WORLD_CENTER,REGION_SEA,REGION_DEFS,SPAWN_POINT } from '../../../shared/world/overworld.ts';
import { planCamps } from '../mobs/camps.ts';
import { OVERWORLD_REGROW_SEC } from '../index.ts';

const modulePath='/assets/v1-own-711.js';
const digest=(s:Uint8Array)=>createHash('sha256').update(s).digest('hex');
const key=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(s);
type Choice=Readonly<{edition:typeof ORIGINAL_OWN_711_MAINHAND;path:string;worldSaveId:string;saveEpoch:string;
  browserModule:Uint8Array;browserModuleSha256:string;assetMode?:'original-acquisition-v1'}&
  ({mode:'create';displayName:string}|{mode:'reopen';installation:string})>;
type SelectedFile=Awaited<ReturnType<typeof selectOriginalOwn711NativeFile>>;
export function originalOwn711CustodyScope(worldSaveId:string,saveEpoch:string):string{
  if(!key(worldSaveId)||!key(saveEpoch))throw Error('Original 711 requires explicit distinct save/epoch selection');
  return 'ordinary-own-711:'+digest(Buffer.from(JSON.stringify([ORIGINAL_OWN_711_MAINHAND,worldSaveId,saveEpoch]),'utf8'));
}
function sameHeaders(req:IncomingMessage,name:string):string|null{
  const a=req.headersDistinct[name];
  return a?.length===1&&typeof a[0]==='string'?a[0]:null;
}
/** Actual original selected ordinary template (frozen V1 512 square map,
 * original seed, authored camps and ordinary wildlife). No live NPC, AI
 * provider, crafting/automation, external world writer, legacy restore,
 * generic original host factory or old private sword source. */
export function createOriginalOwn711NativeWorld(file:SelectedFile){
  const map=overworld('v1');
  const regionAt=(x:number,y:number):string|null=>{
    if(x<0||y<0||x>=map.size||y>=map.size)return null;
    const r=map.region[y*map.size+x];
    return r===undefined||r===REGION_SEA?null:REGION_DEFS[r]?.id??null;
  };
  const biomeAt=(x:number,y:number):string|null=>{
    if(x<0||y<0||x>=map.size||y>=map.size)return null;
    const r=map.region[y*map.size+x];
    return r===undefined||r===REGION_SEA?null:REGION_DEFS[r]?.biome??null;
  };
  if(map.size!==512||WORLD_SIZE!==512)throw Error('Selected own 711 original V1 map changed');
  const world=new WorldSim({roomId:'play',sizeCells:WORLD_SIZE,seed:0x5eed,biome:'MEADOW',mobs:true,wiring:false,
    ordinaryAssetTransactionActive:db=>db===file.db?(readOriginalNodeSqliteNativeTransactionActive(file.raw)??undefined):undefined,
    regionAt,biomeAt,townCenter:{x:WORLD_CENTER,y:WORLD_CENTER},collision:true,camps:planCamps(map),
    altars:map.sites.filter(s=>s.kind==='altar').map(s=>({id:s.id,x:s.x,y:s.y,biome:REGION_DEFS.find(r=>r.id===s.region)!.biome})),
    soloRespawnSec:5,respawnPoint:{x:SPAWN_POINT.x+0.5,y:SPAWN_POINT.y+0.5},
    regrowSec:OVERWORLD_REGROW_SEC,nativeObjAt:(x,y)=>overworldCell(map,x,y)?.obj??0,archiveSink:null});
  if(file.mode==='create'){
    for(let y=0;y<map.size;y++)for(let x=0;x<map.size;x++){
      const cell=overworldCell(map,x,y);
      if(!cell)throw Error('Original 711 map cell unavailable');
      world.setCell(x,y,{elev:cell.elev,base:cell.base,floor:cell.floor,obj:cell.obj});
    }
  }
  return world;
}
/** Explicit operator-selected current account, prior real entitlement for
 * the exact separate original #711 save, and the same native browser
 * module/parser preflight before any physical file or marker. */
export async function chooseOriginalOwn711NativePlay(choice:Choice,accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,selectedSession:LocalAuthSession,clock:RoomRuntimeOptions['clock']){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts)||
     choice.assetMode!==undefined&&choice.assetMode!=='original-acquisition-v1'||
     choice.edition!==ORIGINAL_OWN_711_MAINHAND||(choice.mode!=='create'&&choice.mode!=='reopen')||
     !(choice.browserModule instanceof Uint8Array)||choice.browserModule.byteLength<1||
     choice.browserModule.byteLength>512*1024||!(/^[a-f0-9]{64}$/).test(choice.browserModuleSha256))
    throw Error('Explicit actual own 711 browser/account selection required');
  const fixed=Object.freeze({...choice}),script=Buffer.from(fixed.browserModule),origin=new URL(accounts.origin);
  if(digest(script)!==fixed.browserModuleSha256||origin.protocol!=='https:'||origin.origin!==accounts.origin)
    throw Error('Original 711 exact chosen same-origin module changed');
  const scope=originalOwn711CustodyScope(fixed.worldSaveId,fixed.saveEpoch),login=accounts.inspectSession(selectedSession);
  const grant=login?.session==='authenticated'?accounts.readCharacterCustody(scope,login.principal):null;
  if(!login||login.session!=='authenticated'||!grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||
      grant.principal.issuer!==login.principal.issuer||grant.principal.audience!==login.principal.audience||
      grant.principal.subject!==login.principal.subject||login.principal.issuer!==accounts.issuer||login.principal.audience!==accounts.audience)
    throw Error('No pre-existing authenticated own 711 custody in this selected native file domain');
  const ownerId=grant.actorId,bindingDigest=originalOwn711CustodyDigest(grant);
  function account(session:LocalAuthSession){
    try{
      const o=accounts.inspectSession(session);
      const c=o?.session==='authenticated'?accounts.readCharacterCustody(scope,o.principal):null;
      return o?.session==='authenticated'&&!!c&&c.actorId===ownerId&&c.scope===scope&&c.entitled===true&&c.role==='owner'&&
        c.principal.issuer===o.principal.issuer&&c.principal.audience===o.principal.audience&&c.principal.subject===o.principal.subject&&
        originalOwn711CustodyDigest(c)===bindingDigest?o:null;
    }catch{return null;}
  }
  function selectedCurrent(){
    const o=account(selectedSession);
    return !!o&&o.loginGeneration===login!.loginGeneration&&o.entitlementRevision===login!.entitlementRevision;
  }
  const prepared=prepareOriginalOwn711Transport(accounts,controller);
  if(!selectedCurrent())throw Error('Original 711 actual selected account changed before native file');
  const acquisition=fixed.assetMode==='original-acquisition-v1';
  const sameMode=(phase:'installing'|'live'|'terminal',inside:boolean)=>
    readOriginalOwn711NativeAssetMode(file.raw,ownerId,phase,inside)===(acquisition?'original-acquisition-v1':'mainhand-core');
  const common=Object.freeze({edition:ORIGINAL_OWN_711_MAINHAND,path:fixed.path,identityScope:scope,ownerId,bindingDigest,
    accounts,selectedSession,...(acquisition?{assetMode:'original-acquisition-v1' as const}:{})});
  const file=fixed.mode==='create'?await selectOriginalOwn711NativeFile({...common,mode:'create',displayName:fixed.displayName,nowMs:clock.nowMs()}):
    await selectOriginalOwn711NativeFile({...common,mode:'reopen',installation:fixed.installation});
  try{
    if(!selectedCurrent()||!sameMode(file.mode==='create'?'installing':'terminal',false))
      throw Error('Original 711 selected account or private file mode changed before actual native mount');
    if(file.mode==='create'){
      const now=clock.nowMs();if(!Number.isSafeInteger(now)||now<0||!file.installingCurrent('idle'))
        throw Error('Original 711 new native root unavailable for original migrations');
      // Only the newly, explicitly selected acquisition file may install
      // the original v3 table. No grant here, no noop admission on reopen.
      if(acquisition){
        if(readOriginalOwn711GrantAbsence(file.raw,ownerId)!=='absent-v3'||!sameMode('installing',false))
          throw Error('Original 711 newly selected v3 source is not empty');
        file.raw.transaction(()=>{
          if(!sameMode('installing',true)||!selectedCurrent()||readOriginalOwn711GrantAbsence(file.raw,ownerId)!=='absent-v3')
            throw Error('Original 711 fresh v3 active native install unavailable');
          const starter=migrateStartingInventory(file.db,now);
          if(starter.drift||!starter.applied||readOriginalOwn711GrantAbsence(file.raw,ownerId)!=='empty-v3'||
              !sameMode('installing',true)||!selectedCurrent())throw Error('Original 711 exact fresh v3 starter source unconfirmed');
        });
        if(!sameMode('installing',false)||!selectedCurrent()||readOriginalOwn711GrantAbsence(file.raw,ownerId)!=='empty-v3')
          throw Error('Original 711 actual fresh v3 starter source commit unconfirmed');
      }
      // The core remains original v4/v5/v6 only; no old-file migration,
      // NPC/Alchemy or earlier private sword schema in either edition.
      if(migrateRoomSystems(file.db,now).drift||!file.installingCurrent('idle')||
        migrateWorldPersistence(file.db,now).drift||!file.installingCurrent('idle')||
        migrateRoomRuntime(file.db,now).drift||!file.installingCurrent('idle'))
        throw Error('Original 711 actual native original schema unavailable');
      file.raw.transaction(()=>{
        if(!file.installingCurrent('active')||!installOriginalOwn711Slot(file.raw,ownerId)||!file.installingCurrent('active'))
          throw Error('Original 711 fresh native count-reference slot unconfirmed');
      });
      if(!file.installingCurrent('idle'))throw Error('Original 711 slot install not positively committed');
    }
    const world=createOriginalOwn711NativeWorld(file);
    const room=new RoomRuntime({roomId:'play',ownerId,name:'原本人木剑私档',clock,requireJoinToken:true,
      maxPlayers:1,worldSeed:0x5eed,spawnOrigin:{x:SPAWN_POINT.x,y:SPAWN_POINT.y},host:world},file.db);
    if(!await bindOriginalOwn711ProvisionalRoom(room,world,file.db,file.provisionalWriter,file.mode==='create'?'installing':'terminal')||
        !selectedCurrent())throw Error('Original 711 actual provisional native room/world unavailable');
    const lease=file.mode==='create'?
      file.sealFreshAfterNativeMount(phase=>file.installingCurrent(phase)&&selectedCurrent()):
      (file.prepareColdInOwnerRoot((token,cut)=>ownsOriginalOwn711FileRoot(token,file.raw,'resume')&&
        world.restoreOriginalOwn711TerminalAssetsInOwnerRoot(token,file.db,'play',cut.sections.world)&&world.frame===cut.frame&&
        ownsOriginalOwn711FileRoot(token,file.raw,'resume'))&&selectedCurrent()?
        file.resumeInOwnerRoot((token,cut)=>ownsOriginalOwn711FileRoot(token,file.raw,'resume')&&
          world.frame===cut.frame&&room.restoreOriginalOwn711TerminalPlayerInOwnerRoot(token,cut.sections.player)&&
          ownsOriginalOwn711FileRoot(token,file.raw,'resume')):null);
    if(!lease||!selectedCurrent()||!sameMode('live',false)||!finishOriginalOwn711PlayWriterRoom(room,lease)||!file.current('idle'))
      throw Error('Original 711 actual selected same-file owner root unavailable');
    const actor=selectAuthenticOriginalOwn711Play(room,accounts,controller,prepared);
    let stopping=false,closed:'pending'|'confirmed'|'unknown'='pending';
    const ready=()=>!stopping&&closed==='pending'&&file.current('idle');
    const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<title>原本人木剑私档</title><script type="module" src="'+modulePath+'"></script></head>'+
      '<body><main id="own-711-root" data-page="'+ORIGINAL_ORDINARY_PLAY_PAGE+'" data-socket="'+ORIGINAL_ORDINARY_PLAY_TLS_PATH+'">'+
      '<p>正在核对原本人私档。</p></main></body></html>';
    const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin',
      'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "+
      "connect-src wss://"+origin.host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
    function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
      if(req.url!==ORIGINAL_ORDINARY_PLAY_PAGE&&req.url!==modulePath)return false;
      if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
      const module=req.url===modulePath;
      let allowed=false;
      try{
        const c=req.socket;
        if(ready()&&req.method==='GET'&&c instanceof TLSSocket&&isOriginalDirectTlsHttp1Socket(c)){
          if(module){
            allowed=req.httpVersionMajor===1&&req.httpVersionMinor===1&&sameHeaders(req,'host')?.toLowerCase()===origin.host.toLowerCase()&&
              sameHeaders(req,'sec-fetch-site')==='same-origin'&&sameHeaders(req,'sec-fetch-mode')==='cors'&&
              sameHeaders(req,'sec-fetch-dest')==='script'&&(req.headersDistinct.origin===undefined||sameHeaders(req,'origin')===origin.origin);
          }else{
            const session=controller.localPageSession(req,c,ORIGINAL_ORDINARY_PLAY_PAGE);
            allowed=!!session&&!!account(session)&&file.raw.get('SELECT id FROM main.users WHERE id=?',[ownerId])?.id===ownerId;
          }
          allowed=allowed&&req.socket===c&&!c.destroyed&&ready();
        }
      }catch{/* Do not publish an unknown native or account path. */}
      if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
      if(!allowed){res.writeHead(ready()?401:503,{...headers,'content-type':'text/plain; charset=utf-8'});
        res.end('未确认当前账号与原本人木剑私档，未入席。');return true;}
      res.writeHead(200,{...headers,'content-type':module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
      res.end(module?script:html);return true;
    }
    function stop():boolean{
      if(stopping||closed!=='pending')return false;
      if(!actor.beginOriginalOwn711TerminalDrain())return false;
      stopping=true;return true;
    }
    function finish(){
      if(closed!=='pending'||!stopping)return closed;
      const drain=actor.readOriginalOwn711TerminalDrain();
      if(!drain)return closed; // Real physical C must already have retired.
      let participant:Own711AssetCheckpoint|null=null;
      try{
        const sealed=file.captureTerminalInOwnerRoot(lease!,world.frame,drain,token=>{
          if(!ownsOriginalOwn711FileRoot(token,file.raw,'capture')||!room.stageOriginalOwn711TerminalMaxHpInOwnerRoot(token))return null;
          const input=room.readOriginalOwn711AssetInput(ownerId,token);
          participant=prepareOriginalOwn711TerminalAssetCheckpoint(room,ownerId,token);
          if(!input||!participant)return null;
          const now=clock.nowMs();
          const terrain=world.stageOriginalOwn711TerminalAssetsInOwnerRoot(token,file.db,'play',now,input,participant);
          const player=terrain&&room.captureOriginalOwn711TerminalPlayerInOwnerRoot(token,now);
          const slot=player&&readOriginalOwn711TerminalSlotSection(file.db,file.raw,ownerId,token,'capture',file.provisionalWriter);
          return terrain&&player&&slot&&ownsOriginalOwn711FileRoot(token,file.raw,'capture')?
            Object.freeze({world:terrain,player,slot}):null;
        });
        if(!sealed||!participant||!file.terminalConfirmed()){closed='unknown';return closed;}
        // The original terminal participant confirms after the real marker
        // commit, while its same offline native body/Map is still retained.
        (participant as Own711AssetCheckpoint).confirm();
        closed=file.terminalConfirmed()&&file.closeConfirmedTerminalFile()?'confirmed':'unknown';
      }catch{closed='unknown';}
      return closed;
    }
    if(!selectedCurrent()){
      // No published carrier on failure; do not fake a terminal cut or
      // reinterpret the now-live writer as an untouched cold file.
      throw Error('Original 711 selected account changed before actual private publication');
    }
    return Object.freeze({installation:file.installation,edition:ORIGINAL_OWN_711_MAINHAND,handlePage,
      handleUpgrade:actor.onUpgrade,advanceNativeFrame:()=>ready()&&actor.advanceOriginalRoom(),stop,finish});
  }catch(error){
    if(file.mode==='reopen'){try{file.releaseUnpublishedColdFile();}catch{/* Preserve original failure/quarantine. */}}
    throw error;
  }
}
