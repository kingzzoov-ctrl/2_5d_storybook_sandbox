import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { createSqliteLivingWorldStore } from '../db/livingworld_sqlite_store.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { LivingWorldStore, NpcRow } from './livingworld_types.ts';
import { readBreedState, tryBreed, type BreedWorldPort } from './npc_breed.ts';
import type { R2AppearanceManifest } from './r2_appearance_projection.ts';
import { planR2BirthAppearance, R2_BIRTH_LOOK_RULE, type R2BirthLookKey, type R2BirthPalette } from './r2_birth_appearance.ts';

const MODE='in-process-r2-family-birth-fixture@1';
const SLOTS=['body','skin','head','hair','eyes','brows','nose','mouth'] as const;
const familySeatTag=Symbol('r2-family-birth-seat');
export interface R2FamilyBirthSeat { readonly [familySeatTag]: true }
export interface R2FamilyBirthScope {
  readonly mode:typeof MODE;
  readonly exactDisposablePath:string;
  readonly worldSaveId:string;
  readonly saveEpoch:string;
  readonly parents:readonly [string,string];
}
interface FixtureCatalogue {
  readonly mode:'synthetic-teaching-catalogue';
  readonly manifest:R2AppearanceManifest;
  readonly palette:R2BirthPalette;
}
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const id=(x:unknown):x is string=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x);
function checked(o:R2FamilyBirthScope, database:SqlConnection) {
  if (!o || typeof o!=='object' || Reflect.ownKeys(o).length!==5 ||
      !['mode','exactDisposablePath','worldSaveId','saveEpoch','parents'].every(k=>Object.hasOwn(o,k)) ||
      o.mode!==MODE || typeof o.exactDisposablePath!=='string' || !isAbsolute(o.exactDisposablePath) ||
      o.exactDisposablePath.includes('\0') || !id(o.worldSaveId) || !id(o.saveEpoch) ||
      !Array.isArray(o.parents) || o.parents.length!==2 || !Array.from(o.parents).every(id) || o.parents[0]===o.parents[1]) {
    throw new Error('Explicit isolated R2 family DB scope required');
  }
  const files=database.all('PRAGMA database_list',[]);
  if(files.length!==1 || files[0]?.name!=='main' || files[0]?.file!==o.exactDisposablePath) {
    throw new Error('Foreign R2 family file');
  }
  const [a,b]=[...o.parents].sort() as [string,string];
  return Object.freeze({ worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,parents:Object.freeze([a,b] as const),
    roomId:JSON.stringify([MODE,o.worldSaveId,o.saveEpoch,a,b]) });
}
type BoundScope=ReturnType<typeof checked>;
const plain=(x:unknown):x is Record<string,unknown>=>x!==null && typeof x==='object' && !Array.isArray(x);
function parse(data:unknown):unknown {
  if(typeof data!=='string') return null;
  try {return JSON.parse(data);} catch {return null;}
}
function birthKey(c:BoundScope,residentId:string):R2BirthLookKey {
  // A lossless alias within a scoped, unique NPC primary key (not a lossy hash).
  return {edition:'r2',worldSaveId:c.worldSaveId,saveEpoch:c.saveEpoch,residentId,birthReceiptId:'birth-'+residentId};
}
function pairOf(value:unknown,c:BoundScope) {
  return Array.isArray(value) && value.length===2 && value[0]===c.parents[0] && value[1]===c.parents[1];
}
function rngFrom(text:string) {
  let x=createHash('sha256').update(text).digest().readUInt32LE(0);
  return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};
}
function ownerViews(c:BoundScope,db:SqlConnection) {
  const parentIds=new Map<R2FamilyBirthSeat,string>();
  for(const parent of c.parents) {
    const row=db.get('SELECT room_id,stage,state_json FROM main.npcs WHERE npc_id=?',[parent]);
    const state=parse(row?.state_json);
    if(row?.room_id!==c.roomId || row.stage!=='ADULT' || !plain(state) || state.r2FamilyFixture!==MODE) {
      throw new Error('Not the authorized R2 family fixture');
    }
    parentIds.set(Object.freeze({[familySeatTag]:true as const}),parent);
  }
  const seats=Object.freeze([...parentIds].map(([seat,actorId])=>Object.freeze({actorId,seat})));
  return Object.freeze({
    seats,
    readOwn(seat:R2FamilyBirthSeat) {
      if(!parentIds.has(seat)) return deny('foreign-seat');
      try {
        // SELECT only; no catalogue is consulted and no seed/genes/parents,
        // residence, gear or unreviewed texture escapes the private view.
        const rows=db.all(`SELECT npc_id,stage,parents_json,state_json
          FROM main.npcs WHERE room_id=? AND stage='CHILD' ORDER BY npc_id`,[c.roomId]);
        const children=[];
        for(const row of rows) {
          if(!pairOf(parse(row.parents_json),c) || !id(row.npc_id)) return deny('family-unavailable');
          const state=parse(row.state_json);
          const stored=plain(state) ? state.r2FixtureBirthLook : null;
          if(!plain(stored) || !plain(stored.birth) || !plain(stored.descriptor) ||
              stored.ruleVersion!==R2_BIRTH_LOOK_RULE || stored.birth.edition!=='r2') return deny('family-unavailable');
          const k=birthKey(c,row.npc_id);
          if(stored.birth.worldSaveId!==k.worldSaveId || stored.birth.saveEpoch!==k.saveEpoch ||
              stored.birth.residentId!==k.residentId || stored.birth.birthReceiptId!==k.birthReceiptId) return deny('family-unavailable');
          const kept=stored.descriptor.kept;
          if(!plain(kept) || kept.kind!=='modular' || !plain(kept.families)) return deny('family-unavailable');
          const families:string[]=[];
          for(const slot of SLOTS) {
            const family=kept.families[slot];
            if(!id(family)) return deny('family-unavailable');
            families.push(family);
          }
          children.push(Object.freeze({residentId:k.residentId,birthReceiptId:k.birthReceiptId,stage:'CHILD' as const,
            appearance:'synthetic-teaching-selection' as const,families:Object.freeze(families)}));
        }
        return Object.freeze({status:'own-family' as const,children:Object.freeze(children)});
      } catch {return deny('family-unavailable');}
    },
  });
}

/** Trusted, explicitly fresh R2 test room. The native core owns cooldown,
 * beds, food and row/parent updates; the birth look is joined to its one write. */
export function installR2FamilyBirthFixture(
  o:R2FamilyBirthScope,db:SqlConnection,catalogue:FixtureCatalogue,world:BreedWorldPort,
) {
  const c=checked(o,db);
  if(catalogue?.mode!=='synthetic-teaching-catalogue' || db.all('SELECT name FROM main.sqlite_schema',[]).length!==0) {
    throw new Error('Expected fresh disposable first family and synthetic catalogue');
  }
  const manifest=structuredClone(catalogue.manifest), palette=structuredClone(catalogue.palette);
  const store=createSqliteLivingWorldStore(db);
  store.atomic(()=>{
    for(const parent of c.parents) {
      const npc:NpcRow={npcId:parent,roomId:c.roomId,name:parent,stage:'ADULT',level:1,xp:0,
        classes:{},traits:[],parents:[],homeRoomId:null,state:{r2FamilyFixture:MODE}};
      store.upsertNpc(npc);
      store.adjustNpcItem(parent,121,3); // approved isolated starter fixture, not gathered stock
    }
    const [a,b]=c.parents;
    for(const [from,to] of [[a,b],[b,a]] as const) {
      store.upsertRelation({npcId:from,targetId:to,targetType:'NPC',affinity:80,trust:0,memorySummary:''});
    }
  });
  const views=ownerViews(c,db);
  return Object.freeze({
    ...views,
    attemptBirth(nowMs:number) {
      if(!Number.isSafeInteger(nowMs) || nowMs<0) return deny('invalid-tick');
      let active=false, inserted=false;
      const tx:LivingWorldStore={
        ...store,
        atomic(fn) {return store.atomic(()=>{
          active=true;
          try {return fn();} finally {active=false;}
        });},
        upsertNpc(row) {
          if(!active || row.roomId!==c.roomId) throw new Error('Outside authoritative family transaction');
          if(row.stage!=='CHILD') return store.upsertNpc(row);
          if(inserted || !pairOf(row.parents,c) || readBreedState(row.state).bornAtMs!==nowMs ||
              store.getNpc(row.npcId)!==null || store.getGenealogy(row.npcId)!==null) throw new Error('Wrong or duplicate birth');
          const birth=birthKey(c,row.npcId);
          // The scoped receipt is an injective encoding of this exact NPC
          // primary key, so both aliases are absent in this same transaction.
          const result=planR2BirthAppearance({ birth,authorized:true,birthStage:'CHILD',
            privateSeed:createHash('sha256').update(JSON.stringify([c.roomId,row.npcId])).digest('hex'),
            ruleVersion:R2_BIRTH_LOOK_RULE,manifest:{id:manifest.id,version:manifest.version} },
          { birth,byResident:{status:'absent'},byReceipt:{status:'absent'} },manifest,palette,null);
          if(result.status!=='write-intent') throw new Error('Birth look unavailable');
          store.upsertNpc({...row,state:{...row.state,r2FixtureBirthLook:result.record}});
          inserted=true;
        },
      };
      try {
        const result=tryBreed(tx,world,{roomId:c.roomId,aId:c.parents[0],bId:c.parents[1],nowMs,
          rng:rngFrom(JSON.stringify([c.roomId,nowMs]))});
        if(!result.ok) return deny(result.reason);
        if(!inserted) return deny('family-unavailable');
        return Object.freeze({status:'birth-committed' as const});
      } catch {return deny('family-unavailable');}
    },
  });
}

/** Reopen uses only real SELECTs against the exact scoped fixture, no schema
 * creation, time advancement, registry reroll or world recreation. */
export function reopenR2FamilyBirthFixture(o:R2FamilyBirthScope, db:SqlConnection) {
  return ownerViews(checked(o,db),db);
}
