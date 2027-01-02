/** Nominal selections and proof-bound transport for one explicit R2 edition.
 * Untrusted wire values cannot create an owner, peer, or terminal proof. */
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {basename,isAbsolute,normalize} from 'node:path';
import type {TLSSocket} from 'node:tls';
import {
  NINE_FORMAT,NINE_EDITION,NINE_FILE_BASENAME,NINE_LOCATIONS,nineText,nineExact,
  parseNineTerminalReceipt,type NineLocation,type NineTerminalReceipt,
} from '../db/r2_nine_region_contract.ts';
import {
  isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountObservation,
  type LocalAccountPrincipal,type LocalAuthSession,
} from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {
  chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer,type OwnedDirectPlayDrain,
} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type NineIdentity=Readonly<{
  format:typeof NINE_FORMAT;edition:typeof NINE_EDITION;worldSaveId:string;saveEpoch:string;
  roomIds:Readonly<Record<NineLocation,string>>;
}>;
export type NineOperatorChoice=NineIdentity&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:NineTerminalReceipt}
)>;
const fields=['format','edition','worldSaveId','saveEpoch','roomIds'] as const;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const pathOk=(v:unknown):v is string=>typeof v==='string'&&v.length<=4096&&isAbsolute(v)&&
  normalize(v)===v&&!/[\x00-\x1f\x7f]/u.test(v)&&basename(v)===NINE_FILE_BASENAME;
const pagePattern=/^\/r2\/nine-region-own\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
export const isNineOperatorPage=(v:unknown):v is string=>typeof v==='string'&&pagePattern.exec(v)?.[0]===v;

function parseIdentity(v:unknown):NineIdentity|null{
  if(!nineExact(v,fields)||v.format!==NINE_FORMAT||v.edition!==NINE_EDITION||
     !nineText(v.worldSaveId)||!nineText(v.saveEpoch)||!nineExact(v.roomIds,NINE_LOCATIONS))return null;
  const all=v.roomIds,member=(r:NineLocation)=>typeof all[r]==='string'&&
    (all[r] as string).startsWith('r2:nine:'+r+':')&&nineText(all[r]);
  if(!NINE_LOCATIONS.every(member)||new Set(NINE_LOCATIONS.map(r=>all[r])).size!==NINE_LOCATIONS.length)return null;
  const roomIds=Object.freeze(Object.fromEntries(NINE_LOCATIONS.map(r=>[r,all[r]]))) as NineIdentity['roomIds'];
  return Object.freeze({format:NINE_FORMAT,edition:NINE_EDITION,worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,roomIds});
}
export function parseNineOperatorChoice(v:unknown):NineOperatorChoice|null{
  try{
    const create=nineExact(v,[...fields,'path','mode','displayName'])&&v.mode==='create';
    if(!nineExact(v,[...fields,'path','mode',create?'displayName':'previousTerminal']))return null;
    const identity=parseIdentity({format:v.format,edition:v.edition,worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,roomIds:v.roomIds});
    if(!identity||!pathOk(v.path))return null;
    if(create){
      const name=v.displayName;
      if(typeof name!=='string'||name.length<1||name.length>120||name.trim()!==name||
         /[\x00-\x1f\x7f]/u.test(name)||Buffer.from(name,'utf8').toString('utf8')!==name)return null;
      return Object.freeze({...identity,path:v.path,mode:'create',displayName:name});
    }
    if(v.mode!=='reopen')return null;
    const receipt=parseNineTerminalReceipt(v.previousTerminal);
    if(!receipt||receipt.worldSaveId!==identity.worldSaveId||receipt.saveEpoch!==identity.saveEpoch)return null;
    return Object.freeze({...identity,path:v.path,mode:'reopen',previousTerminal:receipt});
  }catch{return null;}
}
export function nineCustodyScope(value:NineIdentity):string|null{
  const v=parseIdentity(value);
  return v?'r2-own-nine-'+digest(['storybook-r2',v.format,v.edition,v.worldSaveId,v.saveEpoch,
    NINE_LOCATIONS.map(r=>[r,v.roomIds[r]])]):null;
}

const selectedBrand:unique symbol=Symbol('genuine selected nine-region operator control');
const peerBrand:unique symbol=Symbol('selected nine-region physically admitted game peer');
const terminalBrand:unique symbol=Symbol('selected nine-region physically drained terminal handoff');
export type NineSelection=Readonly<{[selectedBrand]:true}>;
export type NinePeerProof=Readonly<{[peerBrand]:true}>;
export type NineTerminalProof=Readonly<{[terminalBrand]:true}>;
export type NineSelectedView=NineIdentity&Readonly<{
  ownerId:string;bindingDigest:string;scope:string;path:string;mode:'create'|'reopen';
  displayName:string|null;previousTerminal:NineTerminalReceipt|null;
  ownerCurrent():boolean;validBeforeTouch():boolean;markTouched():boolean;
  observeSameSession(s:LocalAuthSession):LocalAccountObservation|null;
}>;
type PeerView=Readonly<{current():boolean;local():boolean;closed():boolean}>;
type SelectedState={
  view:NineSelectedView;accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;
  session:LocalAuthSession;phase:'opening'|'sealed'|'held';touched:boolean;gamePrepared:boolean;
};
const selections=new WeakMap<NineSelection,SelectedState>();
const peers=new WeakMap<NinePeerProof,Readonly<{selection:NineSelection;view:PeerView}>>();
const terminals=new WeakMap<NineTerminalProof,Readonly<{selection:NineSelection;carrierCurrent():boolean}>>();

export function readNineSelection(selected:NineSelection):NineSelectedView|null{
  const s=selections.get(selected);
  return s&&s.phase!=='held'&&s.view.ownerCurrent()?s.view:null;
}
export function readNinePeerProof(selection:NineSelection,proof:NinePeerProof):PeerView|null{
  const p=peers.get(proof);return p&&p.selection===selection?p.view:null;
}
export function readNineTerminalProof(selection:NineSelection,proof:NineTerminalProof):boolean{
  const p=terminals.get(proof);
  try{return !!p&&p.selection===selection&&!!readNineSelection(selection)&&p.carrierCurrent();}
  catch{return false;}
}
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
const sameSession=(a:LocalAccountObservation,b:LocalAccountObservation)=>
  a.session==='authenticated'&&b.session==='authenticated'&&a.loginGeneration===b.loginGeneration&&
  a.entitlementRevision===b.entitlementRevision&&samePrincipal(a.principal,b.principal);
function identityOf(c:NineOperatorChoice):NineIdentity{
  return Object.freeze({format:c.format,edition:c.edition,roomIds:c.roomIds,worldSaveId:c.worldSaveId,saveEpoch:c.saveEpoch});
}
export function prepareNineControlSelection(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    origin:string,path:string){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Genuine existing local accounts required');
  const transport=chooseOwnedDirectPlayTransport({origin,path},accounts,controller);
  let selected:NineSelection|null=null;
  return Object.freeze({transport,
    confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown):NineSelection|null{
      if(selected)return null;
      try{
        const choice=parseNineOperatorChoice(value),session=peer.session,
          physical=()=>transport.ownsCurrentPeer(peer)&&ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
        if(!choice||!physical())return null;
        const identity=identityOf(choice),scope=nineCustodyScope(identity),first=accounts.inspectSession(session);
        if(!scope||first?.session!=='authenticated'||first.principal.issuer!==accounts.issuer||
           first.principal.audience!==accounts.audience)return null;
        const grant=accounts.readCharacterCustody(scope,first.principal);
        if(!grant||grant.scope!==scope||!grant.entitled||grant.role!=='owner'||!samePrincipal(grant.principal,first.principal)||
           !nineText(grant.actorId)||!nineText(grant.binding))return null;
        const bindingDigest=digest([NINE_FORMAT,NINE_EDITION,scope,first.principal,grant.actorId,grant.binding]);
        const observeSameSession=(s:LocalAuthSession):LocalAccountObservation|null=>{
          if(s!==session||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
          try{
            const before=accounts.inspectSession(s);
            if(!before||!sameSession(before,first))return null;
            const again=accounts.readCharacterCustody(scope,before.principal),after=accounts.inspectSession(s);
            return again?.scope===scope&&again.role==='owner'&&again.entitled&&again.actorId===grant.actorId&&
              again.binding===grant.binding&&samePrincipal(again.principal,first.principal)&&after&&sameSession(before,after)?after:null;
          }catch{return null;}
        };
        const ownerCurrent=()=>observeSameSession(session)!==null;
        if(!physical()||!ownerCurrent()||!physical())return null;
        const handle=Object.freeze({[selectedBrand]:true as const});
        const validBeforeTouch=()=>selections.get(handle)?.phase==='opening'&&ownerCurrent()&&physical();
        const markTouched=()=>{
          const state=selections.get(handle);
          if(!state||!validBeforeTouch())return false;
          state.touched=true;return validBeforeTouch();
        };
        const view:NineSelectedView=Object.freeze({...identity,scope,ownerId:grant.actorId,bindingDigest,path:choice.path,mode:choice.mode,
          displayName:choice.mode==='create'?choice.displayName:null,previousTerminal:choice.mode==='reopen'?choice.previousTerminal:null,
          ownerCurrent,validBeforeTouch,markTouched,observeSameSession});
        selections.set(handle,{view,accounts,controller,session,phase:'opening',touched:false,gamePrepared:false});
        selected=handle;return handle;
      }catch{return null;}
    },
    seal(s:NineSelection):boolean{
      const v=selections.get(s);
      if(s!==selected||!v||!v.touched||!v.view.validBeforeTouch())return false;
      v.phase='sealed';return v.view.ownerCurrent();
    },
    hold(s:NineSelection):void{
      const v=selections.get(s);if(s===selected&&v)v.phase='held';
    },
  });
}

export function prepareNineGameCustody(s:NineSelection,path:string,controlDrained:()=>boolean){
  const state=selections.get(s);
  if(!state||state.gamePrepared||state.phase!=='sealed'||!state.view.ownerCurrent()||
    !path.endsWith('/socket')||!isNineOperatorPage(path.slice(0,-7)))throw Error('Actual sealed selection required');
  state.gamePrepared=true;
  const transport=chooseOwnedDirectPlayTransport({origin:state.accounts.origin,path},state.accounts,state.controller);
  let stopped=false,admitted:OwnedDirectPlayPeer|null=null,gameDrain:OwnedDirectPlayDrain|null=null;
  const issued=new WeakMap<OwnedDirectPlayPeer,{closed:boolean;proof:NinePeerProof}>();
  const valid=()=>!stopped&&state.phase==='sealed'&&controlDrained()&&state.view.ownerCurrent();
  return Object.freeze({
    transport,session:state.session,current:valid,
    admit(peer:OwnedDirectPlayPeer):NinePeerProof|null{
      if(admitted||issued.has(peer)||peer.session!==state.session||!valid()||!transport.ownsCurrentPeer(peer))return null;
      const proof=Object.freeze({[peerBrand]:true as const}),c={closed:false,proof};
      const view:PeerView=Object.freeze({
        current:()=>!c.closed&&admitted===peer&&valid()&&transport.ownsCurrentPeer(peer),
        local:()=>!c.closed&&admitted===peer&&transport.ownsLocalPeer(peer),
        closed:()=>c.closed,
      });
      peers.set(proof,Object.freeze({selection:s,view}));
      issued.set(peer,c);admitted=peer;return proof;
    },
    observeClose(physical:TLSSocket,peer:OwnedDirectPlayPeer):boolean{
      const c=issued.get(peer);
      if(!c||c.closed||admitted!==peer||peer.physical!==physical||!physical.destroyed)return false;
      c.closed=true;admitted=null;return true;
    },
    stop(){
      stopped=true;
      transport.stopThisTransport();
    },
    proveDrained():OwnedDirectPlayDrain|null{
      if(!stopped||admitted!==null)return null;
      if(gameDrain&&transport.ownsCurrentDrain(gameDrain))return gameDrain;
      const proof=transport.proveEmptyAfterPhysicalDrain();
      if(!proof||!transport.ownsCurrentDrain(proof))return null;
      gameDrain=proof;return proof;
    },
    terminal(proof:OwnedDirectPlayDrain,carrierDrained:()=>boolean):NineTerminalProof|null{
      const carrierCurrent=()=>stopped&&admitted===null&&gameDrain===proof&&
        transport.ownsCurrentDrain(proof)&&controlDrained()&&carrierDrained();
      if(!state.view.ownerCurrent()||!carrierCurrent())return null;
      const token=Object.freeze({[terminalBrand]:true as const});
      terminals.set(token,Object.freeze({selection:s,carrierCurrent}));return token;
    },
  });
}
