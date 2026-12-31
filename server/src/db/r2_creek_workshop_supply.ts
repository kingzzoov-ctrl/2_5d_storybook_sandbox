import { randomUUID } from 'node:crypto';
import { ITEM_BY_ID,matchRecipeByTags } from '../../../shared/constants/items.ts';
import { originalFormalClaimIsCurrent,readOriginalNodeSqliteNativeTransactionActive,
  type FormalOriginalFileProof,type SqlConnection } from './driver.sqlite.ts';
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
/** Only the already selected formal runtime supplies this current owner/body turn.
 * Its phase check is not a new writer grant. The genuine claimed file is
 * independently checked here, and no turn can change an ordinary bag. */
export type OriginalFormalCreekWorkshopTurn=Readonly<{actorId:string;
  current(active:boolean):boolean;holdUnconfirmed():void}>;
type OriginalFormalWorkshopRoot=Readonly<{file:FormalOriginalFileProof;owns(turn:OriginalFormalCreekWorkshopTurn):boolean}>;
type NativeWork=Readonly<{kind:'gather';site:CreekWorkSite}>|Readonly<{kind:'craft';out:CreekSupplyProduct}>;
type NativeLot=Readonly<{save:string;epoch:string;actor:string;event:string;request:string;kind:string;
  item:number;remaining:number;source:string;rev:number;inputs_json:string}>;
const nonnegative=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const gatherKind=(item:number)=>item===101?'gather-warm-pine':item===106?'gather-round-stone':'gather-fibre';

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
export function openCreekWorkshopSupply(db:SqlConnection,scope:CreekSupplyScope,formal?:OriginalFormalWorkshopRoot){
  const {worldSaveId,saveEpoch,mapVersion}=scope,key=[worldSaveId,saveEpoch] as const;
  if(mapVersion!==CREEK_BAY_HYDRAULIC_MAP_VERSION||!id(worldSaveId)||!id(saveEpoch))throw new Error('Unknown Creek supply scope');
  if(formal&&(formal.file.choice.worldSaveId!==worldSaveId||formal.file.choice.saveEpoch!==saveEpoch||
      !originalFormalClaimIsCurrent(db,formal.file,false)||readOriginalNodeSqliteNativeTransactionActive(db)!==false||
      db.isTransactionActive?.()!==false))throw Error('Unknown original formal Creek workshop native root');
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
  function bump(actor:string,active?:()=>void){
    active?.();
    const n=db.run(`INSERT INTO r2_creek_supply_revision(save,epoch,actor,rev) VALUES(?,?,?,1)
      ON CONFLICT(save,epoch,actor) DO UPDATE SET rev=rev+1`,[...key,actor]).changes;
    if(active&&n!==1)throw Error('Original Creek workshop revision changed');
    active?.();return rev(actor);
  }
  function take(actor:string,p:CreekSupplyPortion,active?:()=>void){
    active?.();
    if(db.run('UPDATE r2_creek_supply_lot SET remaining=remaining-? WHERE save=? AND epoch=? AND actor=? AND event=? AND remaining>=?',
      [p.count,...key,actor,p.event,p.count]).changes!==1)throw new Error('Creek source changed');
    active?.();
  }
  function parts(actor:string,item:number,n:number){
    const out:CreekSupplyPortion[]=[];
    for(const r of db.all(q+' AND item=? AND remaining>0 ORDER BY rev,event',[...key,actor,item]) as unknown as Lot[]){
      const count=Math.min(r.remaining,n);n-=count;out.push({event:r.event,count,item});if(n===0)return out;
    }
    return null;
  }
  function add(actor:string,request:string,kind:string,item:number,n:number,source:string|null,used:readonly CreekSupplyPortion[],active?:()=>void){
    const event=randomUUID(),stockRevision=bump(actor,active);
    active?.();
    const added=db.run('INSERT INTO r2_creek_supply_lot VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [...key,actor,event,request,kind,item,n,source,stockRevision,JSON.stringify(used)]).changes;
    if(active&&added!==1)throw Error('Original Creek workshop output lot changed');
    active?.();return {eventId:event,stockRevision,itemId:item,count:n};
  }
  /** The original registered recipes and original private pocket grant, not
   * ordinary GATHER or an object removal. Reuse these exact bodies for the
   * selected formal writer and the unchanged legacy transactions. */
  function gatherCore(actor:string,site:CreekWorkSite,request:string,active?:()=>void){
    const prev=one(actor,' AND request=?',[request]),def=CREEK_SUPPLY_SITES[site],kind=gatherKind(def.itemId);
    if(prev)return prev.kind===kind&&prev.source===site?{status:'already-gathered' as const,eventId:prev.event}:deny('request-conflict');
    if(draws(actor,site)>=def.count)return deny('own-pocket-empty');
    return {status:'gathered-work-material' as const,...add(actor,request,kind,def.itemId,1,site,[],active)};
  }
  function craftCore(actor:string,out:CreekSupplyProduct,request:string,active?:()=>void){
    const kind=out===151?'craft-two-boards':'craft-rope',prev=one(actor,' AND request=?',[request]);
    if(prev)return prev.kind===kind?{status:'already-crafted' as const,eventId:prev.event}:deny('request-conflict');
    const [item,n,yieldCount]=RECIPE[out],used=parts(actor,item,n);
    if(!used)return deny('missing-local-material');
    for(const p of used)take(actor,p,active);
    return {status:'crafted-work-material' as const,...add(actor,request,kind,out,yieldCount,used[0]!.event,used,active)};
  }
  /** The formal writer and D1 material checks verify this existing native
   * revision table. No schema or item is created by a material action. */
  function revisionSchema(){
    const table='r2_creek_supply_revision',pk='sqlite_autoindex_'+table+'_1',names=[table,pk],
      query='name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)';
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+query,[...names,...names]).length!==0)return false;
    const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE '+query,[...names,...names]);
    const listed=db.all("PRAGMA main.table_list('r2_creek_supply_revision')",[]),t=listed[0];
    const norm=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
    const expected=supplyDdl.split(';').map(norm).find(s=>s.startsWith('CREATE TABLE '+table+'('));
    const actual=rows.find(r=>r.type==='table'&&r.name===table&&r.tbl_name===table);
    return rows.length===2&&listed.length===1&&t?.schema==='main'&&t.name===table&&t.type==='table'&&
      t.strict===1&&t.wr===0&&t.ncol===4&&expected!==undefined&&typeof actual?.sql==='string'&&norm(actual.sql)===expected&&
      rows.some(r=>r.type==='index'&&r.name===pk&&r.tbl_name===table&&r.sql===null);
  }
  function nativeImage(actor:string){
    if(!revisionSchema()||!hasOriginalCreekSupplyLotSchema(db)||!hasOriginalCreekSupplyHandoffSchema(db))return null;
    const revisions=db.all('SELECT save,epoch,actor,rev FROM main.r2_creek_supply_revision WHERE save=? AND epoch=? AND actor=? LIMIT 2',[...key,actor]);
    const r=revisions[0],revision=r?.rev??0;
    if(revisions.length>1||!nonnegative(revision)||(r&&(r.save!==worldSaveId||r.epoch!==saveEpoch||r.actor!==actor||revision<1)))return null;
    // Real original finite per-person pockets: 8 gathered units, at most
    // 2 plank batches and 2 rope batches. Hold/release changes remaining,
    // not a lot's identity or its original production revision.
    const rows=db.all('SELECT save,epoch,actor,event,request,kind,item,remaining,source,rev,inputs_json FROM main.r2_creek_supply_lot'+
      ' WHERE save=? AND epoch=? AND actor=? ORDER BY rev,event LIMIT 13',[...key,actor]);
    if(rows.length>12||rows.length&&!r)return null;
    const lots:NativeLot[]=[],events=new Set<string>(),requests=new Set<string>(),revisionsSeen=new Set<number>(),drawn=new Map<string,number>();
    for(const x of rows){
      if(x.save!==worldSaveId||x.epoch!==saveEpoch||x.actor!==actor||!id(x.event)||!id(x.request)||events.has(x.event)||
        requests.has(x.request)||!nonnegative(x.rev)||x.rev<1||x.rev>revision||revisionsSeen.has(x.rev)||
        !nonnegative(x.item)||!nonnegative(x.remaining)||typeof x.kind!=='string'||
        typeof x.source!=='string'||typeof x.inputs_json!=='string')return null;
      const def=Object.hasOwn(CREEK_SUPPLY_SITES,x.source)?CREEK_SUPPLY_SITES[x.source as CreekWorkSite]:null;
      if(def&&x.kind===gatherKind(def.itemId)&&x.item===def.itemId){
        const n=(drawn.get(x.source)??0)+1;
        if(n>def.count||x.remaining>1||x.inputs_json!=='[]')return null;drawn.set(x.source,n);
      }else if(!((x.kind==='craft-two-boards'&&x.item===151&&x.remaining<=2)||(x.kind==='craft-rope'&&x.item===160&&x.remaining<=1)))return null;
      events.add(x.event);requests.add(x.request);revisionsSeen.add(x.rev);
      lots.push(Object.freeze({save:worldSaveId,epoch:saveEpoch,actor,event:x.event,request:x.request,kind:x.kind,
        item:x.item,remaining:x.remaining,source:x.source,rev:x.rev,inputs_json:x.inputs_json}));
    }
    const byEvent=new Map(lots.map(x=>[x.event,x])),spent=new Map<string,number>();
    for(const lot of lots){
      if(lot.kind!=='craft-two-boards'&&lot.kind!=='craft-rope')continue;
      const [input,need]=RECIPE[lot.item as CreekSupplyProduct];
      let used:unknown;try{used=JSON.parse(lot.inputs_json);}catch{return null;}
      if(!Array.isArray(used)||used.length<1||used.length>need||JSON.stringify(used)!==lot.inputs_json)return null;
      const seen=new Set<string>();let n=0;
      for(const u of used){
        if(!u||Object.getPrototypeOf(u)!==Object.prototype||Reflect.ownKeys(u).length!==3||
          !Object.hasOwn(u,'event')||!Object.hasOwn(u,'item')||!Object.hasOwn(u,'count')||
          !id(u.event)||seen.has(u.event)||u.item!==input||u.count!==1)return null;
        const prior=byEvent.get(u.event);
        if(!prior||prior.item!==input||prior.kind!==gatherKind(input)||prior.rev>=lot.rev)return null;
        seen.add(u.event);n+=u.count;spent.set(u.event,(spent.get(u.event)??0)+u.count);
      }
      if(n!==need||used[0]?.event!==lot.source)return null;
    }
    // Raw pine/fibre are never held or returned by a work order. Every one
    // is either still in this private material stock or belongs to one
    // original output batch. Stones/planks/rope may be in the old handoff.
    if(lots.some(x=>(x.item===101||x.item===118)&&x.remaining+(spent.get(x.event)??0)!==1))return null;
    return Object.freeze({revision,lots:Object.freeze(lots)});
  }
  function nativeWork(actor:string,request:string,work:NativeWork,turn:OriginalFormalCreekWorkshopTurn|undefined){
    const selected=formal;
    if(!turn||turn.actorId!==actor||!selected||selected.file.ownerId!==actor||!selected.owns(turn))return deny('need-current-formal-workshop-turn');
    const unknown=()=>{turn.holdUnconfirmed();return Object.freeze({status:'own-work-outcome-unconfirmed' as const,retry:false as const});};
    const current=(active:boolean)=>selected.owns(turn)&&originalFormalClaimIsCurrent(db,selected.file,active)&&
      readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active&&turn.current(active)&&
      selected.owns(turn)&&readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active;
    const stamp=()=>[db.get('PRAGMA main.schema_version',[])?.schema_version,db.get('PRAGMA main.data_version',[])?.data_version,
      db.get('SELECT total_changes() AS n',[])?.n] as const;
    try{
      if(!current(false))return unknown();
      const before=nativeImage(actor),start=stamp();
      if(!before||!start.every(nonnegative)||!current(false))return unknown();
      const stable=(delta:number)=>{
        const now=stamp();return now[0]===start[0]&&now[1]===start[1]&&now[2]===(start[2] as number)+delta;
      };
      const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
      const prove=(active:boolean,image:unknown,delta:number)=>current(active)&&stable(delta)&&same(nativeImage(actor),image)&&current(active)&&stable(delta);
      const known=<T>(answer:T):T|ReturnType<typeof unknown>=>prove(false,before,0)?answer:unknown();
      const prev=before.lots.find(x=>x.request===request);
      const de=work.kind==='gather'?CREEK_SUPPLY_SITES[work.site]:null;
      const out=work.kind==='craft'?work.out:de!.itemId,kind=work.kind==='gather'?gatherKind(out):out===151?'craft-two-boards':'craft-rope';
      if(prev)return known(prev.kind!==kind||(work.kind==='gather'&&prev.source!==work.site)?deny('request-conflict'):
        work.kind==='gather'?{status:'already-gathered' as const,eventId:prev.event}:{status:'already-crafted' as const,eventId:prev.event});
      let used:readonly CreekSupplyPortion[]=[],quantity=1,source:string;
      if(work.kind==='gather'){
        if(before.lots.filter(x=>x.kind===kind&&x.source===work.site).length>=de!.count)return known(deny('own-pocket-empty'));
        source=work.site;
      }else{
        const [item,n,yieldCount]=RECIPE[work.out],want=parts(actor,item,n);
        if(!want)return known(deny('missing-local-material'));
        used=want;quantity=yieldCount;source=want[0]!.event;
        if(used.length!==n||used.some(p=>p.item!==item||p.count!==1||!before.lots.some(x=>x.event===p.event&&x.item===item&&x.remaining===1))||
          new Set(used.map(x=>x.event)).size!==used.length)return unknown();
      }
      if(before.revision>=Number.MAX_SAFE_INTEGER||Number(start[2])>Number.MAX_SAFE_INTEGER-4||!prove(false,before,0))return unknown();
      let expected:unknown=null;
      const delta=2+used.length,guard=()=>{if(!current(true))throw Error('Lost original Creek workshop active root');};
      const result=db.transaction(()=>{
        if(!prove(true,before,0))throw Error('Original Creek workshop native preimage changed');
        const actual=work.kind==='gather'?gatherCore(actor,work.site,request,guard):craftCore(actor,work.out,request,guard);
        if((actual.status!=='gathered-work-material'&&actual.status!=='crafted-work-material')||
          actual.itemId!==out||actual.count!==quantity||actual.stockRevision!==before.revision+1||
          !id(actual.eventId)||before.lots.some(x=>x.event===actual.eventId))throw Error('Original Creek workshop exact output not established');
        const lot:NativeLot={save:worldSaveId,epoch:saveEpoch,actor,event:actual.eventId,request,kind,item:out,
          remaining:quantity,source,rev:actual.stockRevision,inputs_json:JSON.stringify(used)};
        const lots=before.lots.map(x=>used.some(p=>p.event===x.event)?
          {...x,remaining:x.remaining-used.filter(p=>p.event===x.event).reduce((n,p)=>n+p.count,0)}:x);
        expected={revision:actual.stockRevision,lots:[...lots,lot]};
        if(!prove(true,expected,delta))throw Error('Original Creek workshop input/output and revision not commit ready');
        return actual;
      });
      return expected&&prove(false,expected,delta)?result:unknown();
    }catch{return unknown();}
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
    gather(actor:string,site:CreekWorkSite,request:string,turn?:OriginalFormalCreekWorkshopTurn){
      if(!id(actor)||!id(request)||!Object.hasOwn(CREEK_SUPPLY_SITES,site))return deny('invalid-harvest');
      return formal?nativeWork(actor,request,{kind:'gather',site},turn):db.transaction(()=>gatherCore(actor,site,request));
    },
    craft(actor:string,out:CreekSupplyProduct,request:string,turn?:OriginalFormalCreekWorkshopTurn){
      if(!id(actor)||!id(request)||(out!==151&&out!==160))return deny('invalid-craft');
      return formal?nativeWork(actor,request,{kind:'craft',out},turn):db.transaction(()=>craftCore(actor,out,request));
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
    /** D1 explicit return/install only. Check the original reserved revision
     * against the order, not against the latest stock: gathering may continue.
     * Each whole output is either in stock or belongs to one held/used batch.
     * The two pine draws cap these batches at two. Never replay released jobs. */
    matchesGuideBoard(order:Readonly<{actorId:string;id:string;tie:'stone'|'rope';stockRevision:number;
      boardCraftEventId:string;harvestEventId:string}>,state:Hold['state']):boolean {
      const {actorId:actor,id:token}=order;
      if(db.isTransactionActive?.()!==true||!id(actor)||!id(token)||!nonnegative(order.stockRevision)||
         !id(order.boardCraftEventId)||!id(order.harvestEventId))return false;
      const stock=nativeImage(actor);
      if(!stock||stock.revision>=Number.MAX_SAFE_INTEGER)return false;
      const rows=db.all("SELECT id,purpose,stockRevision,parts,state FROM main.r2_creek_supply_handoff "+
        "WHERE save=? AND epoch=? AND actor=? AND (state!='released' OR id=?) LIMIT 3",[...key,actor,token]);
      const own=rows.find(r=>r.id===token);
      if(!own||own.state!==state||own.purpose!==(order.tie==='rope'?'d1-rope':'d1-stone')||
          own.stockRevision!==order.stockRevision+1||rows.length>2)return false;
      const unavailable=new Set<string>();
      for(const row of rows){
        const revision=row.stockRevision;
        if(!nonnegative(revision)||revision>stock.revision||typeof row.parts!=='string'||
           typeof row.purpose!=='string'||!Object.hasOwn(CREEK_SUPPLY_KINDS,row.purpose)||
           (row!==own&&row.state!=='used'))return false;
        const need:Parts=CREEK_SUPPLY_KINDS[row.purpose as CreekWorkKind];
        const parts:unknown=JSON.parse(row.parts);
        if(!Array.isArray(parts)||parts.length!==(need[106]?3:2)||JSON.stringify(parts)!==row.parts)return false;
        const seen=new Set<string>();
        let boards=0;
        for(const p of parts){
          if(!p||!id(p.event)||seen.has(p.event)||Object.keys(p).length!==3)return false;
          const lot=stock.lots.find(l=>l.event===p.event);
          if(!lot||lot.rev>=revision||lot.item!==p.item||p.count!==(lot.item===151?2:1)||
              (lot.item!==151&&lot.item!==(need[106]?106:160)))return false;
          if(lot.item===151){
            ++boards;
            if(row===own&&(lot.event!==order.boardCraftEventId||lot.source!==order.harvestEventId))return false;
          }
          if(row.state!=='released'){
            if(unavailable.has(lot.event))return false;
            unavailable.add(lot.event);
          }else if(lot.remaining!==p.count)return false;
          seen.add(lot.event);
        }
        if(boards!==1)return false;
      }
      return stock.lots.every(lot=>lot.item===101||lot.item===118||
        lot.remaining===(unavailable.has(lot.event)?0:lot.item===151?2:1));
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
