/** Exact, read-only selection of existing custody for the new private Dawn
 * edition. Doesn't provision accounts, roles, rooms, credentials or files. */
import { createHash } from 'node:crypto';
import type { LocalAccountAuthenticator, LocalAccountObservation, LocalAccountPrincipal, LocalAuthSession } from './original_local_accounts.ts';
import type { LocalAccountHttpController } from './original_local_account_http.ts';
import {readOriginalDawnWestRoundtripOwner,type OriginalDawnWestRoundtripOwner} from './r2_original_dawn_west_roundtrip_owner.ts';

import {readOriginalDawnCreekOrchardOwner,type OriginalDawnCreekOrchardOwner} from './r2_original_dawn_creek_orchard_owner.ts';

export const DAWN_TWO_WATERLINES_EDITION = 'dawn-town-two-waterlines@1' as const;
export const DAWN_TWO_WATERLINES_ROOM_PREFIX = 'r2:dawn-own-two-waterlines:' as const;
export const DAWN_TWO_WATERLINES_FILE_BASENAME = 'dawn-own-two-waterlines.sqlite' as const;

const scopePart = (x: unknown): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0] === x;
const actorKey = (x: unknown): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0] === x;
export const originalDawnTwoWaterlinesRoomId = (x: unknown): x is string =>
  typeof x === 'string' && x.startsWith(DAWN_TWO_WATERLINES_ROOM_PREFIX) &&
  scopePart(x.slice(DAWN_TWO_WATERLINES_ROOM_PREFIX.length));
const ownerBrand: unique symbol = Symbol('original two-waterline selected Dawn owner');
export type OriginalDawnTwoWaterlinesOwner = Readonly<{[ownerBrand]:true}>;
export type OriginalDawnTwoWaterlinesOwnerChoice = Readonly<{
  edition: typeof DAWN_TWO_WATERLINES_EDITION;
  roomId: string;
  worldSaveId: string;
  saveEpoch: string;
}>;
function fixedChoice(x: OriginalDawnTwoWaterlinesOwnerChoice) {
  if (!x || typeof x !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(x))) return null;
  const descriptors = Object.getOwnPropertyDescriptors(x);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length !== 4 || ['edition','roomId','worldSaveId','saveEpoch'].some(key =>
    !Object.hasOwn(descriptors, key) || !Object.hasOwn(descriptors[key as keyof typeof descriptors], 'value'))) return null;
  const {edition,roomId,worldSaveId,saveEpoch} = descriptors;
  if (edition.value !== DAWN_TWO_WATERLINES_EDITION || !originalDawnTwoWaterlinesRoomId(roomId.value) ||
      !scopePart(worldSaveId.value) || !scopePart(saveEpoch.value)) return null;
  return Object.freeze({
    edition: DAWN_TWO_WATERLINES_EDITION, mapVersion: DAWN_TWO_WATERLINES_EDITION,
    namespace: 'storybook-r2' as const, revision: 'r2-region-content-set@1' as const,
    region: 'dawn-town' as const, visit: 0 as const, roomId: roomId.value,
    worldSaveId: worldSaveId.value, saveEpoch: saveEpoch.value,
  });
}
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
type Choice = NonNullable<ReturnType<typeof fixedChoice>>;
const scopeOf = (c: Choice) => 'r2-own-dawn-two-waterlines-' + digest([
  c.edition,c.namespace,c.revision,c.region,c.mapVersion,c.roomId,c.worldSaveId,c.saveEpoch,c.visit,
]);
export function originalDawnTwoWaterlinesCustodyScope(choice: OriginalDawnTwoWaterlinesOwnerChoice): string|null {
  try { const c=fixedChoice(choice); return c===null?null:scopeOf(c); } catch { return null; }
}
const samePrincipal = (a: LocalAccountPrincipal,b: LocalAccountPrincipal) =>
  a.issuer===b.issuer && a.audience===b.audience && a.subject===b.subject;
type View = Choice & Readonly<{
  ownerId: string; scope: string; bindingDigest: string; origin: string;
  current(): boolean;
  observeSameSession(session: LocalAuthSession): LocalAccountObservation|null;
  uses(auth: LocalAccountAuthenticator,controller: LocalAccountHttpController): boolean;
}>;
const selected = new WeakMap<OriginalDawnTwoWaterlinesOwner,View>();
export function readOriginalDawnTwoWaterlinesOwner(owner: OriginalDawnTwoWaterlinesOwner): View|null {
  const v=selected.get(owner);
  return v?.current()===true?v:null;
}
export async function selectOriginalDawnTwoWaterlinesOwner(choice: OriginalDawnTwoWaterlinesOwnerChoice,
    accounts: LocalAccountAuthenticator,controller: LocalAccountHttpController,session: LocalAuthSession
): Promise<OriginalDawnTwoWaterlinesOwner|null> {
  try {
    const c=fixedChoice(choice);
    if (!c) return null;
    const scope=scopeOf(c);
    const [{isOriginalLocalAccountAuthenticator},{isLocalAccountControllerOf}]=await Promise.all([
      import('./original_local_accounts.ts'), import('./original_local_account_http.ts'),
    ]);
    if (!isOriginalLocalAccountAuthenticator(accounts) || !isLocalAccountControllerOf(controller,accounts)) return null;
    const initial=accounts.inspectSession(session);
    if (!initial || initial.session!=='authenticated' || initial.principal.issuer!==accounts.issuer ||
        initial.principal.audience!==accounts.audience) return null;
    const cap=accounts.readCharacterCustody(scope,initial.principal);
    if (!cap || cap.scope!==scope || cap.role!=='owner' || cap.entitled!==true ||
        !actorKey(cap.actorId) || !samePrincipal(cap.principal,initial.principal)) return null;
    const bindingDigest=digest([
      c.edition,scope,cap.principal.issuer,cap.principal.audience,cap.principal.subject,cap.binding,cap.actorId,
    ]);
    const observeSameSession = (s: LocalAuthSession): LocalAccountObservation|null => {
      if (s!==session || !isOriginalLocalAccountAuthenticator(accounts) ||
          !isLocalAccountControllerOf(controller,accounts)) return null;
      try {
        const a=accounts.inspectSession(s);
        if (!a || a.session!=='authenticated' || a.loginGeneration!==initial.loginGeneration ||
            a.entitlementRevision!==initial.entitlementRevision || !samePrincipal(a.principal,initial.principal)) return null;
        const b=accounts.readCharacterCustody(scope,a.principal), end=accounts.inspectSession(s);
        return b?.scope===scope && b.actorId===cap.actorId && b.binding===cap.binding && b.role==='owner' &&
          b.entitled===true && samePrincipal(b.principal,initial.principal) && end?.session==='authenticated' &&
          end.loginGeneration===a.loginGeneration && end.entitlementRevision===a.entitlementRevision &&
          samePrincipal(end.principal,a.principal) ? end : null;
      } catch { return null; }
    };
    const current=()=>observeSameSession(session)!==null;
    if (!current()) return null;
    const owner=Object.freeze({[ownerBrand]:true as const});
    selected.set(owner,Object.freeze({...c,ownerId:cap.actorId,scope,bindingDigest,origin:accounts.origin,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts && b===controller && current(),
    }));
    return readOriginalDawnTwoWaterlinesOwner(owner)?owner:null;
  } catch { return null; }
}

const westOriginPairs=new WeakMap<OriginalDawnTwoWaterlinesOwner,OriginalDawnWestRoundtripOwner>();
const westOrigins=new WeakMap<OriginalDawnWestRoundtripOwner,OriginalDawnTwoWaterlinesOwner>();
/** Nominal identity only, even after revocation. The selected File uses it
 * to categorically refuse a pair origin at every @1–@3 format. */
export function isOriginalDawnTwoWaterlinesWestOriginOwner(origin:OriginalDawnTwoWaterlinesOwner,
    pair?:OriginalDawnWestRoundtripOwner):boolean{
  const actual=westOriginPairs.get(origin);
  return actual!==undefined&&(pair===undefined||actual===pair);
}
/** The existing Dawn native predecessor executor uses single-origin fields.
 * This view preserves the exact pair's scope and binding, not the old
 * single-room custody scope. Only an explicit @4 File ticket may consume it. */
export function selectOriginalDawnTwoWaterlinesWestOriginOwner(pair:OriginalDawnWestRoundtripOwner):
    OriginalDawnTwoWaterlinesOwner|null{
  const actual=readOriginalDawnWestRoundtripOwner(pair);
  if(!actual)return null;
  const retained=westOrigins.get(pair);
  if(retained)return readOriginalDawnTwoWaterlinesOwner(retained)?retained:null;
  const fields=fixedChoice({edition:actual.edition,roomId:actual.dawnRoomId,worldSaveId:actual.worldSaveId,saveEpoch:actual.saveEpoch});
  if(!fields||readOriginalDawnWestRoundtripOwner(pair)!==actual)return null;
  const current=()=>readOriginalDawnWestRoundtripOwner(pair)===actual;
  const origin=Object.freeze({[ownerBrand]:true as const});
  selected.set(origin,Object.freeze({...fields,scope:actual.scope,ownerId:actual.ownerId,
    bindingDigest:actual.bindingDigest,origin:actual.origin,current,
    observeSameSession:(session:LocalAuthSession)=>current()?actual.observeSameSession(session):null,
    uses:(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController)=>current()&&actual.uses(accounts,controller),
  }));
  westOriginPairs.set(origin,pair);
  westOrigins.set(pair,origin);
  return readOriginalDawnTwoWaterlinesOwner(origin)?origin:null;
}

const creekOrchardOriginGrants=new WeakMap<OriginalDawnTwoWaterlinesOwner,OriginalDawnCreekOrchardOwner>();
const creekOrchardOrigins=new WeakMap<OriginalDawnCreekOrchardOwner,OriginalDawnTwoWaterlinesOwner>();
/** Nominal identity only, even after revocation. The selected File uses it
 * to categorically refuse a journey origin at every other format. */
export function isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(origin:OriginalDawnTwoWaterlinesOwner,
    grant?:OriginalDawnCreekOrchardOwner):boolean{
  const actual=creekOrchardOriginGrants.get(origin);
  return actual!==undefined&&(grant===undefined||actual===grant);
}
/** The existing Dawn native predecessor executor uses single-origin fields.
 * This preserves the exact @5 three-room grant, not old single-room
 * or paired custody. Only an explicit @5 File ticket may consume it. */
export function selectOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(grant:OriginalDawnCreekOrchardOwner):
    OriginalDawnTwoWaterlinesOwner|null{
  const actual=readOriginalDawnCreekOrchardOwner(grant);
  if(!actual)return null;
  const retained=creekOrchardOrigins.get(grant);
  if(retained)return readOriginalDawnTwoWaterlinesOwner(retained)?retained:null;
  const fields=fixedChoice({edition:actual.edition,roomId:actual.dawnRoomId,worldSaveId:actual.worldSaveId,saveEpoch:actual.saveEpoch});
  if(!fields||readOriginalDawnCreekOrchardOwner(grant)!==actual)return null;
  const current=()=>readOriginalDawnCreekOrchardOwner(grant)===actual;
  const origin=Object.freeze({[ownerBrand]:true as const});
  selected.set(origin,Object.freeze({...fields,scope:actual.scope,ownerId:actual.ownerId,
    bindingDigest:actual.bindingDigest,origin:actual.origin,current,
    observeSameSession:(session:LocalAuthSession)=>current()?actual.observeSameSession(session):null,
    uses:(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController)=>current()&&actual.uses(accounts,controller),
  }));
  creekOrchardOriginGrants.set(origin,grant);
  creekOrchardOrigins.set(grant,origin);
  return readOriginalDawnTwoWaterlinesOwner(origin)?origin:null;
}
