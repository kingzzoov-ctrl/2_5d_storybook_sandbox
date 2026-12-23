import { randomUUID } from 'node:crypto';
import { ITEM_BY_ID,matchRecipeByTags } from '../../../shared/constants/items.ts';
import type { SqlConnection } from './driver.sqlite.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../world/chapters/creek_bay_hydraulics.ts';
import { CREEK_SUPPLY_BENCH,CREEK_SUPPLY_SITES,CREEK_SUPPLY_KINDS } from '../world/chapters/creek_bay_supply_sites.ts';

export type CreekWorkSite=keyof typeof CREEK_SUPPLY_SITES;
export type CreekWorkKind=keyof typeof CREEK_SUPPLY_KINDS;
export type CreekSupplyProduct=151|160;
export type CreekSupplyScope={
  readonly worldSaveId:string; readonly saveEpoch:string; readonly mapVersion:typeof CREEK_BAY_HYDRAULIC_MAP_VERSION;
};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(v);
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const RECIPE={151:[101,1,2],160:[118,2,1]} as const;
const PARTS=[106,151,160] as const;
type Lot={event:string;remaining:number;item:number;source:string|null;rev:number;kind:string};
export type CreekSupplyPortion=Readonly<{event:string;count:number;item:number}>;
type Hold=Readonly<{id:string;purpose:CreekWorkKind;state:'held'|'released'|'used';parts:readonly CreekSupplyPortion[];stockRevision:number}>;
type Parts=Readonly<Partial<Record<(typeof PARTS)[number],number>>>;

const supplyDdl=`
    CREATE TABLE IF NOT EXISTS r2_creek_supply_revision(save TEXT,epoch TEXT,actor TEXT,rev INTEGER NOT NULL,
      PRIMARY KEY(save,epoch,actor)) STRICT;
    CREATE TABLE IF NOT EXISTS r2_creek_supply_lot(save TEXT,epoch TEXT,actor TEXT,event TEXT,request TEXT,kind TEXT NOT NULL,
      item INTEGER NOT NULL,remaining INTEGER NOT NULL CHECK(remaining>=0),source TEXT,rev INTEGER NOT NULL,inputs_json TEXT NOT NULL,
      PRIMARY KEY(save,epoch,actor,event), UNIQUE(save,epoch,actor,request)) STRICT;
    CREATE TABLE IF NOT EXISTS r2_creek_supply_handoff(save TEXT,epoch TEXT,actor TEXT,id TEXT,purpose TEXT NOT NULL,
      parts TEXT NOT NULL,stockRevision INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('held','released','used')),
      PRIMARY KEY(save,epoch,actor,id)) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_creek_supply_one_hold ON r2_creek_supply_handoff(save,epoch,actor) WHERE state='held';
  `;

/** Read-only exact original custody layout used to verify a signed D3 root. */
export function hasOriginalCreekSupplyHandoffSchema(db:SqlConnection):boolean {
  try {
    const table='r2_creek_supply_handoff', active='r2_creek_supply_one_hold', pk='sqlite_autoindex_'+table+'_1';
    const key=[table,active,pk], selection='name COLLATE NOCASE IN (?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?)';
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+selection,[...key,...key]).length!==0)return false;
    const rows=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+selection,[...key,...key]);
    const listed=db.all("PRAGMA main.table_list('r2_creek_supply_handoff')",[]), native=listed[0];
    if(rows.length!==3||listed.length!==1||native?.schema!=='main'||native.name!==table||
       native.type!=='table'||native.strict!==1)return false;
    const normalize=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/;$/,'')
      .replace(/^CREATE (TABLE|UNIQUE INDEX) IF NOT EXISTS /,'CREATE $1 ');
    const known=supplyDdl.split(';').map(normalize);
    const matches=(name:string,type:string,prefix:string)=>{
      const row=rows.find(o=>o.name===name&&o.type===type&&o.tbl_name===table);
      const expect=known.find(sql=>sql.startsWith(prefix));
      return typeof row?.sql==='string'&&expect!==undefined&&normalize(row.sql)===expect;
    };
    return matches(table,'table','CREATE TABLE '+table+'(')&&
      matches(active,'index','CREATE UNIQUE INDEX '+active+' ON ')&&
      rows.find(o=>o.name===pk&&o.type==='index'&&o.tbl_name===table)?.sql===null;
  } catch {return false;}
}

/** Read only the original physical materials lot and its two canonical indices. */
export function hasOriginalCreekSupplyLotSchema(db:SqlConnection):boolean {
  try {
    const table='r2_creek_supply_lot',pk='sqlite_autoindex_'+table+'_1',request='sqlite_autoindex_'+table+'_2';
    const names=[table,pk,request],where='name COLLATE NOCASE IN (?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?)';
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+where,[...names,...names]).length!==0)return false;
    const schema=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+where,[...names,...names]);
    const rows=db.all("PRAGMA main.table_list('r2_creek_supply_lot')",[]), found=rows[0];
    if(schema.length!==3||rows.length!==1||found?.name!==table||found.schema!=='main'||found.type!=='table'||found.strict!==1||found.wr!==0)return false;
    const norm=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
    const baseline=supplyDdl.split(';').map(norm).find(sql=>sql.startsWith('CREATE TABLE '+table+'('));
    const entry=schema.find(o=>o.name===table&&o.tbl_name===table&&o.type==='table');
    return typeof entry?.sql==='string'&&baseline!==undefined&&norm(entry.sql)===baseline&&
      [pk,request].every(n=>schema.some(o=>o.name===n&&o.tbl_name===table&&o.type==='index'&&o.sql===null));
  }catch{return false;}
}

/** Keep this port on the server. World proximity and identity are verified by
 * the assembly adapter; the settlement callback uses this same connection. */
export function openCreekWorkshopSupply(db:SqlConnection,scope:CreekSupplyScope){
  const {worldSaveId,saveEpoch,mapVersion}=scope,key=[worldSaveId,saveEpoch] as const;
  if(mapVersion!==CREEK_BAY_HYDRAULIC_MAP_VERSION||!id(worldSaveId)||!id(saveEpoch))throw new Error('Unknown Creek supply scope');
  for(const out of [151,160] as const){
    const [item,n,yieldCount]=RECIPE[out],d=ITEM_BY_ID.get(out),m=matchRecipeByTags(out,{[item]:n});
    if(!m.ok||Object.keys(m.consumed).length!==1||m.consumed[item]!==n||d?.station!==502||(d.output??1)!==yieldCount||
      Object.keys(d.recipe??{}).length!==1||d.recipeAnyTag?.length)throw new Error('Creek workshop recipe drift');
  }
  db.transaction(()=>db.exec(supplyDdl));
  const lotTable=' FROM r2_creek_supply_lot WHERE save=? AND epoch=? AND actor=?';
  const q='SELECT event,item,remaining,source,rev,kind'+lotTable;
  const one=(actor:string,extra:string,values:readonly (string|number)[])=>db.get(q+extra,[...key,actor,...values]) as unknown as Lot|undefined;
  const draws=(actor:string,site:string)=>Number(db.get('SELECT COUNT(*) AS n'+lotTable+" AND kind LIKE 'gather-%' AND source=?",[...key,actor,site])?.n);
  const rev=(actor:string)=>Number(db.get('SELECT rev FROM r2_creek_supply_revision WHERE save=? AND epoch=? AND actor=?',[...key,actor])?.rev??0);
  function bump(actor:string){
    db.run(`INSERT INTO r2_creek_supply_revision(save,epoch,actor,rev) VALUES(?,?,?,1)
      ON CONFLICT(save,epoch,actor) DO UPDATE SET rev=rev+1`,[...key,actor]);return rev(actor);
  }
  function take(actor:string,p:CreekSupplyPortion){
    if(db.run('UPDATE r2_creek_supply_lot SET remaining=remaining-? WHERE save=? AND epoch=? AND actor=? AND event=? AND remaining>=?',
      [p.count,...key,actor,p.event,p.count]).changes!==1)throw new Error('Creek source changed');
  }
  function parts(actor:string,item:number,n:number){
    const out:CreekSupplyPortion[]=[];
    for(const r of db.all(q+' AND item=? AND remaining>0 ORDER BY rev,event',[...key,actor,item]) as unknown as Lot[]){
      const count=Math.min(r.remaining,n);n-=count;out.push({event:r.event,count,item});if(n===0)return out;
    }
    return null;
  }
  function add(actor:string,request:string,kind:string,item:number,n:number,source:string|null,used:readonly CreekSupplyPortion[]){
    const event=randomUUID(),stockRevision=bump(actor);
    db.run('INSERT INTO r2_creek_supply_lot VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [...key,actor,event,request,kind,item,n,source,stockRevision,JSON.stringify(used)]);
    return {eventId:event,stockRevision,itemId:item,count:n};
  }
  const owned=(actorId:string)=>({actorId,scope:{worldSaveId,saveEpoch,mapVersion}});
  const stored=(actor:string,where:string,args:readonly string[]=[]):Hold|null=>{
    const r=db.get('SELECT id,purpose,parts,stockRevision,state FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=?'+where,
      [...key,actor,...args]);
    return r?{id:String(r.id),purpose:r.purpose as CreekWorkKind,state:r.state as Hold['state'],stockRevision:Number(r.stockRevision),
      parts:Object.freeze((JSON.parse(String(r.parts)) as CreekSupplyPortion[]).map(p=>Object.freeze(p)))}:null;
  };
  return Object.freeze({
    read(actor:string){
      const pockets=Object.entries(CREEK_SUPPLY_SITES).map(([sourceKey,site])=>{
        const remaining=site.count-draws(actor,sourceKey);
        return {sourceKey,at:site.at,itemId:site.itemId,remaining,state:remaining>0?'available' as const:'depleted' as const};
      });
      const items=Object.fromEntries(db.all('SELECT item,SUM(remaining) AS n'+lotTable+' GROUP BY item',[...key,actor]).map(r=>[r.item,r.n]));
      return {...owned(actor),pockets,items,stockRevision:rev(actor)};
    },
    /** Read-only server check before changing an unstarted fixed route. */
    hasHeldHandoff(actor:string){return !id(actor)||stored(actor," AND state='held'")!==null;},
    sources(actor:string){
      const board=one(actor," AND kind='craft-two-boards' AND remaining=2 ORDER BY rev DESC LIMIT 1",[]);
      const pine=board?.source?one(actor," AND kind='gather-warm-pine' AND event=?",[board.source]):null;
      if(!pine||!board)return null;
      return {
        harvest:{...owned(actor),kind:'gather-warm-pine' as const,eventId:pine.event,naturalObj:101 as const,actualGain:1,applied:true as const},
        boards:{...owned(actor),kind:'craft-two-boards' as const,eventId:board.event,stationObj:502 as const,
          stationAt:CREEK_SUPPLY_BENCH.at,itemId:151 as const,output:2,logConsumed:1,applied:true as const},
        stockRevision:rev(actor),
      };
    },
    gather(actor:string,site:CreekWorkSite,request:string){
      if(!id(actor)||!id(request)||!Object.hasOwn(CREEK_SUPPLY_SITES,site))return deny('invalid-harvest');
      return db.transaction(()=>{
        const prev=one(actor,' AND request=?',[request]),def=CREEK_SUPPLY_SITES[site];
        const kind=def.itemId===101?'gather-warm-pine':def.itemId===106?'gather-round-stone':'gather-fibre';
        if(prev)return prev.kind===kind&&prev.source===site?{status:'already-gathered' as const,eventId:prev.event}:deny('request-conflict');
        if(draws(actor,site)>=def.count)return deny('own-pocket-empty');
        return {status:'gathered-work-material' as const,...add(actor,request,kind,def.itemId,1,site,[])};
      });
    },
    craft(actor:string,out:CreekSupplyProduct,request:string){
      if(!id(actor)||!id(request)||(out!==151&&out!==160))return deny('invalid-craft');
      return db.transaction(()=>{
        const kind=out===151?'craft-two-boards':'craft-rope',prev=one(actor,' AND request=?',[request]);
        if(prev)return prev.kind===kind?{status:'already-crafted' as const,eventId:prev.event}:deny('request-conflict');
        const [item,n,yieldCount]=RECIPE[out],used=parts(actor,item,n);
        if(!used)return deny('missing-local-material');
        for(const p of used)take(actor,p);
        return {status:'crafted-work-material' as const,...add(actor,request,kind,out,yieldCount,used[0]!.event,used)};
      });
    },
    reserve(actor:string,purpose:CreekWorkKind,request:string,expectedRev:number,boardEvent:string){
      if(!id(actor)||!id(request)||!id(boardEvent)||!Object.hasOwn(CREEK_SUPPLY_KINDS,purpose))return deny('invalid-handoff');
      return db.transaction(()=>{
        const before=stored(actor,' AND id=?',[request]);
        if(before)return before.purpose===purpose&&before.state==='held'&&before.parts.some(p=>p.item===151&&p.event===boardEvent)
          ?{status:'held' as const,hold:before}:deny('handoff-conflict');
        if(stored(actor," AND state='held'"))return deny('release-active-handoff-first');
        if(rev(actor)!==expectedRev)return deny('materials-changed');
        const need:Parts=CREEK_SUPPLY_KINDS[purpose],out:CreekSupplyPortion[]=[];
        for(const item of PARTS){
          const n=need[item];if(!n)continue;
          if(item===151){
            if(!one(actor," AND event=? AND kind='craft-two-boards' AND remaining>=?",[boardEvent,n]))return deny('wrong-plank-lot');
            out.push({event:boardEvent,item,count:n});
          } else {
            const have=parts(actor,item,n);if(!have)return deny('missing-handoff-material');out.push(...have);
          }
        }
        for(const p of out)take(actor,p);
        const stockRevision=bump(actor);
        db.run("INSERT INTO r2_creek_supply_handoff VALUES(?,?,?,?,?,?,?,'held')",[...key,actor,request,purpose,JSON.stringify(out),stockRevision]);
        return {status:'held' as const,hold:stored(actor,' AND id=?',[request])!};
      });
    },
    release(actor:string,request:string){
      return db.transaction(()=>{
        const h=stored(actor,' AND id=?',[request]);
        if(!h||h.state==='used')return deny('no-returnable-own-material');
        if(h.state==='released')return {status:'released' as const};
        for(const p of h.parts)if(db.run('UPDATE r2_creek_supply_lot SET remaining=remaining+? WHERE save=? AND epoch=? AND actor=? AND event=?',
          [p.count,...key,actor,p.event]).changes!==1)throw new Error('Creek original lot missing');
        db.run("UPDATE r2_creek_supply_handoff SET state='released' WHERE save=? AND epoch=? AND actor=? AND id=?",[...key,actor,request]);
        bump(actor);return {status:'released' as const};
      });
    },
    /** Host only. Run actual durable work on this SAME connection, before
     * broadcasting any field mutation. Refusal rolls back the entire callback. */
    consumeForWork(actor:string,request:string,purpose:CreekWorkKind,apply:(materials:Hold)=>boolean){
      const refused=Symbol('work-refused');
      try {
        return db.transaction(()=>{
          const h=stored(actor,' AND id=?',[request]);if(!h||h.purpose!==purpose||h.state==='released')return deny('no-matching-own-material');
          if(h.state==='used')return {status:'already-consumed' as const};
          if(db.run("UPDATE r2_creek_supply_handoff SET state='used' WHERE save=? AND epoch=? AND actor=? AND id=? AND state='held'",
            [...key,actor,request]).changes!==1)throw new Error('Creek material was used during work');
          if(!apply(Object.freeze(h)))throw refused;
          bump(actor);return {status:'consumed-by-authorized-work' as const};
        });
      } catch(e) {
        if(e===refused)return deny('work-not-committed');
        throw e;
      }
    },
  });
}
