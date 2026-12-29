/** Actual original joint owner lease, now shared with the server-side
 * private proof verifier. No public/session serialization or file opening. */
import type { SqliteDb,SqlConnection,FreshR2TerrainAllocation } from '../db/driver.sqlite.ts';
import type { R2ProductionSave } from '../world/r2_production_regions.ts';
import { NIGHT_KILN_PRIVATE_JOINT_MODE,NIGHT_KILN_PRIVATE_JOINT_MAP } from '../world/chapters/r2_night_kiln_joint_layout.ts';
import { ORIGINAL_NIGHT_WHITE_BRICK_EDITION } from './r2_night_own_white_brick_contract.ts';

const jointCaps=['admit','read','move','heat','vent','bell','wildlife','presentation','scheduler','finish','white-brick'] as const;
export type NightKilnJointCap=(typeof jointCaps)[number];
export interface NightKilnJointOptions{
  readonly db:SqliteDb;
  readonly allocation:FreshR2TerrainAllocation;
  readonly domain:R2ProductionSave;
  readonly ownerId:string;
  readonly roomId:string;
  readonly mode:typeof NIGHT_KILN_PRIVATE_JOINT_MODE;
  readonly mapVersion:typeof NIGHT_KILN_PRIVATE_JOINT_MAP;
  readonly whiteBrickEdition?:typeof ORIGINAL_NIGHT_WHITE_BRICK_EDITION;
}
type JointSelection=Readonly<Omit<NightKilnJointOptions,'db'>&{db:SqlConnection}>;
declare const ownerBrand:unique symbol;
export type NightKilnJointOwner<S extends object>=Readonly<{[ownerBrand]:(session:S)=>S}>;
interface OwnerLease{
  readonly selection:JointSelection;
  readonly session:object;
  readonly caps:ReadonlySet<NightKilnJointCap>;
  revoked:boolean;
}
const ownerLeases=new WeakMap<object,OwnerLease>();
const sameDomain=(a:R2ProductionSave,b:R2ProductionSave)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

/** Same original trusted explicit selection, with one separately selected
 * optional capability. The caller still must build the real fresh room. */
export function selectNightKilnJointOwner<S extends object>(choice:NightKilnJointOptions,serverOwnedSession:S,
    caps:readonly NightKilnJointCap[]){
  if(!serverOwnedSession||typeof serverOwnedSession!=='object'||Array.isArray(serverOwnedSession)||
      caps.some(cap=>!jointCaps.includes(cap))||
      (choice.whiteBrickEdition!==undefined&&choice.whiteBrickEdition!==ORIGINAL_NIGHT_WHITE_BRICK_EDITION)||
      (caps.includes('white-brick')!==(choice.whiteBrickEdition===ORIGINAL_NIGHT_WHITE_BRICK_EDITION)))
    throw Error('No exact joint Night Kiln owner selection');
  const selection:JointSelection=Object.freeze({...choice,db:choice.db.connection(),domain:Object.freeze({...choice.domain})});
  const handle=Object.freeze({}) as NightKilnJointOwner<S>;
  const state:OwnerLease={selection,session:serverOwnedSession,caps:new Set(caps),revoked:false};
  ownerLeases.set(handle,state);
  return Object.freeze({handle,revoke(){state.revoked=true;}});
}

declare const pinBrand:unique symbol;
export type NightKilnJointOwnerPin=Readonly<{[pinBrand]:true;current():boolean;owns(s:unknown,cap:NightKilnJointCap):boolean}>;
type WhiteOwnerView=Readonly<{selection:JointSelection;current():boolean;owns(s:unknown,cap:NightKilnJointCap):boolean}>;
const pins=new WeakMap<object,WhiteOwnerView>();

/** Only an actual original server-held selection can pin its immutable
 * file/domain/room/owner. It is not another allocation or writer. */
export function pinNightKilnJointOwner<S extends object>(handle:NightKilnJointOwner<S>,choice:NightKilnJointOptions,db:SqlConnection){
  const lease=ownerLeases.get(handle),p=lease?.selection;
  const c=Object.freeze({...choice,domain:Object.freeze({...choice.domain})});
  const current=()=>!!lease&&!lease.revoked&&!!p&&p.db===db&&p.allocation===c.allocation&&p.roomId===c.roomId&&p.ownerId===c.ownerId&&
    p.mode===c.mode&&p.mapVersion===c.mapVersion&&p.whiteBrickEdition===c.whiteBrickEdition&&sameDomain(p.domain,c.domain);
  const owns=(s:unknown,cap:NightKilnJointCap)=>!!lease&&current()&&lease.session===s&&lease.caps.has(cap);
  if(!p||!current())return null;
  const pin=Object.freeze({current,owns}) as NightKilnJointOwnerPin;
  pins.set(pin,Object.freeze({selection:p,current,owns}));
  return pin;
}

/** A structural lookalike or an old #831 lease cannot select extra work. */
export function readOriginalNightWhiteBrickOwnerPin(pin:unknown){
  if(typeof pin!=='object'||pin===null)return null;
  const found=pins.get(pin);
  return found&&found.selection.whiteBrickEdition===ORIGINAL_NIGHT_WHITE_BRICK_EDITION&&found.current()?
    found:null;
}
