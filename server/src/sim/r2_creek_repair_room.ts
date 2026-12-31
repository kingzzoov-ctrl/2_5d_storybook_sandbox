// Production host for D1. SQLite is the only durable commit owner for the
// held lot, FLV1 projection, hydraulic gate words and all three outbox facts.
import { BaseFluid, CHUNK_SIZE, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { isOriginalFormalD2NativeRaw, isOriginalFormalD2SelectedRaw, originalFormalClaimIsCurrent, pinClaimedOriginalFormalLowlandsScope,
  type FormalOriginalFileProof,type SqlConnection } from '../db/driver.sqlite.ts';
import { ORIGINAL_CREEK_OWN_D2_POST } from '../../../shared/types/r2_original_creek_own_d2_post.ts';
import { isActualOriginalSelectedCourierWaterPin,isActualOriginalSelectedD2WaterAuthority } from '../net/r2_lowlands_runtime.ts';
import { openCreekWorkshopSupply, type CreekSupplyPortion } from '../db/r2_creek_workshop_supply.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP, buildCreekBayHydraulicTerrain, createCreekBayEcologyHydraulicTrial, createCreekBayCourierHydraulicTrial, readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { CAP, FluidField, FluidKind, applyFluidAmounts, packFluidAmounts, readFluidAmounts } from '../world/fluid.ts';
import { WorldGrid } from '../world/grid.ts';
import { CREEK_POST_STATIONS, CREEK_POST_STATIONS_VERSION, formalPostFixtureAt,formalPostTrialInput } from '../world/chapters/creek_bay_post_stations.ts';
import { chunkKey } from '../world/chunk.ts';
import { creekSolverIdentity, installCreekRepairWorks, isCreekD1ControlStand, type CreekRepairWorksHost } from './r2_creek_repair_works.ts';
import { WorldSim } from './world_sim.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { hasCreekPostWorkVitals, hasOriginalFormalCreekPostSchema, type CreekPostValveProof } from './r2_creek_formal_post.ts';
import type { CreekEcologyWindow } from './r2_creek_beaver_shore.ts';
import { CREEK_PROTECTED_ADULT } from '../mobs/host.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';

type Save={worldNamespace:'storybook-r2';contentRevision:'r2-region-content-set@1';worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP};
type Runtime=Pick<WorldSim,'grid'|'fluid'|'playerPosition'>&Partial<Pick<WorldSim,'vitalsOf'>>;
export interface CreekLiveWater {
  readonly scope:Save;readonly world:Runtime;
  publicRevision:number;terrainRevision:number;minimumSupply:boolean;
}
export type OriginalSelectedCourierWaterPin=Readonly<{
  visit:1;
  current(active:boolean):boolean;
  published(publicRevision:number,terrainRevision:number):boolean;
  holdUnconfirmed():void;
}>;
export interface CreekRepairRoomAuthority<S> {
  // Same opened SQLite object that owns the R2 character and work stock.
  openedSave():{connection:SqlConnection;scope:Save}|null;
  // The registered, single-writer live room, not a client or copied header.
  room():CreekLiveWater|null;
  seatOf(session:S):{actorId:string;scope:Save;region:'creek-bay'}|null;
  ownRepairAccepted(actor:string):boolean;
  mayOperatePublicWater(actor:string):boolean;
  /** The same save's actual shore binding; never a client-provided window. */
  ownEcologyWindow?(session:S):CreekEcologyWindow|null;
  ownCourierValveReceipt?(session:S):CreekPostValveProof|null;
  mayOperateCourierSluice?(actor:string):boolean;
  /** Selected original private D2 only. Native current visit/command and the
   * actual claimed file are both required; never inferred from public water. */
  originalD2?:Readonly<{ownerId:string;file:FormalOriginalFileProof;
    pin(session:S,actor:string,active:boolean):OriginalSelectedCourierWaterPin|null}>;
  registeredPostFixtures?():boolean;
}
type Port=CreekRepairWorksHost<unknown>;
type Order=NonNullable<ReturnType<Port['ownOrder']>>;
type Receipt=NonNullable<ReturnType<Port['finishedOrder']>>;
type Commit<S>=Parameters<CreekRepairWorksHost<S>['commitWater']>[0];
type Gates=Commit<unknown>['image']['gates'];
const fixedGates={repair:[[51,11],[56,40]],ecology:[[55,8],[58,40]],courier:[[54,11],[57,39]]} as const;
type WaterRoute=keyof typeof fixedGates;
const minimumTables={repair:'r2_creek_d1_minimum_v1',courier:'r2_creek_d2_minimum_v1',ecology:'r2_creek_d3_minimum_v1'} as const;
const waterRoutes=Object.keys(minimumTables) as WaterRoute[];
const repairSchema=`
    CREATE TABLE IF NOT EXISTS r2_creek_d1_orders_v1 (
      save TEXT NOT NULL, epoch TEXT NOT NULL, actor TEXT NOT NULL, token TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('held','released','installed')), data TEXT NOT NULL,
      PRIMARY KEY(save,epoch,actor,token)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_creek_d1_one_active ON r2_creek_d1_orders_v1(save,epoch,actor) WHERE state='held';
    CREATE TABLE IF NOT EXISTS r2_creek_d1_minimum_v1 (
      save TEXT NOT NULL, epoch TEXT NOT NULL, actor TEXT NOT NULL, token TEXT NOT NULL,
      content TEXT NOT NULL, map TEXT NOT NULL, priorPublic INTEGER NOT NULL, nextPublic INTEGER NOT NULL CHECK(nextPublic=priorPublic+1),
      priorTerrain INTEGER NOT NULL, nextTerrain INTEGER NOT NULL CHECK(nextTerrain=priorTerrain+1),
      request TEXT NOT NULL, gates TEXT NOT NULL, water BLOB NOT NULL, outbox TEXT NOT NULL,
      PRIMARY KEY(save,epoch), FOREIGN KEY(save,epoch,actor,token) REFERENCES r2_creek_d1_orders_v1(save,epoch,actor,token)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_creek_d3_minimum_v1 (
      save TEXT NOT NULL, epoch TEXT NOT NULL, actor TEXT NOT NULL, token TEXT NOT NULL,
      content TEXT NOT NULL, map TEXT NOT NULL, priorPublic INTEGER NOT NULL, nextPublic INTEGER NOT NULL CHECK(nextPublic=priorPublic+1),
      priorTerrain INTEGER NOT NULL, nextTerrain INTEGER NOT NULL CHECK(nextTerrain=priorTerrain+1),
      request TEXT NOT NULL, gates TEXT NOT NULL, water BLOB NOT NULL, outbox TEXT NOT NULL,
      PRIMARY KEY(save,epoch)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_creek_d2_minimum_v1 (
      save TEXT NOT NULL, epoch TEXT NOT NULL, actor TEXT NOT NULL, token TEXT NOT NULL,
      content TEXT NOT NULL, map TEXT NOT NULL, priorPublic INTEGER NOT NULL, nextPublic INTEGER NOT NULL CHECK(nextPublic=priorPublic+1),
      priorTerrain INTEGER NOT NULL, nextTerrain INTEGER NOT NULL CHECK(nextTerrain=priorTerrain+1),
      request TEXT NOT NULL, gates TEXT NOT NULL, water BLOB NOT NULL, outbox TEXT NOT NULL,
      PRIMARY KEY(save,epoch)
    ) STRICT;`;

/** Only the three original first-water tables and their original D1 parent. */
export function hasOriginalCreekFirstWaterSchema(db:SqlConnection):boolean {
  try {
    const tables=['r2_creek_d1_orders_v1',...waterRoutes.map(route=>minimumTables[route])];
    const unique='r2_creek_d1_one_active';
    const auto=(name:string)=>'sqlite_autoindex_'+name+'_1';
    const names=[...tables,...tables.map(auto),unique], slots=names.map(()=>'?').join(',');
    const where=`name COLLATE NOCASE IN (${slots}) OR tbl_name COLLATE NOCASE IN (${slots})`;
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+where,[...names,...names]).length!==0)return false;
    const objects=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+where,[...names,...names]);
    if(objects.length!==names.length)return false;
    const normalize=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/;$/,'')
      .replace(/^CREATE (TABLE|UNIQUE INDEX) IF NOT EXISTS /,'CREATE $1 ');
    const ddl=repairSchema.split(';').map(normalize);
    for(const name of tables) {
      const known=db.all(`PRAGMA main.table_list('${name}')`,[]), found=known[0];
      const row=objects.find(r=>r.name===name&&r.type==='table'&&r.tbl_name===name);
      const pk=objects.find(r=>r.name===auto(name)&&r.type==='index'&&r.tbl_name===name);
      const exact=ddl.find(d=>d.startsWith(`CREATE TABLE ${name} (`));
      if(known.length!==1||found?.schema!=='main'||found.name!==name||found.type!=='table'||found.strict!==1||
        typeof row?.sql!=='string'||exact===undefined||normalize(row.sql)!==exact||pk?.sql!==null)return false;
    }
    const expected=ddl.find(d=>d.startsWith(`CREATE UNIQUE INDEX ${unique} `));
    const row=objects.find(r=>r.name===unique&&r.type==='index'&&r.tbl_name===tables[0]);
    return typeof row?.sql==='string'&&expected!==undefined&&normalize(row.sql)===expected;
  }catch{return false;}
}
// One snapshot of the three possible first commits. Never read a player's
// outbox or the saved fluid blob just to display the public instrument.
const meterQuery=waterRoutes.map(route=>
  "SELECT '"+route+"' AS route,content,map,priorPublic,nextPublic,priorTerrain,nextTerrain,gates FROM "+
  minimumTables[route]+" WHERE save=? AND epoch=?").join(' UNION ALL ');
type CourierSluiceRequest=Readonly<{requestId:string;expectedPublicRevision:number}>;
const ecologyStand=[73,29] as const;
const repairBench=[28,14] as const;
const id=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,90}$/.test(s);
const rev=(v:number)=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const reject=(reason:string)=>({status:'rejected' as const,reason});
const tie=(o:Order)=>o.tie==='rope'?'d1-rope' as const:'d1-stone' as const;
const material=(items:readonly CreekSupplyPortion[])=>{
  const out:Record<number,number>={};for(const p of items)out[p.item]=(out[p.item]??0)+p.count;return out;
};

export function bindFormalCreekRepairRoom<S>(db:SqlConnection,scope:Save,host:CreekRepairRoomAuthority<S>) {
  if(scope.worldNamespace!=='storybook-r2'||scope.contentRevision!=='r2-region-content-set@1'||
    scope.mapVersion!==MAP||!id(scope.worldSaveId)||!id(scope.saveEpoch))throw Error('Wrong formal D1 room namespace');
  const expected=Object.freeze({...scope}), initial=host.room(), key=[scope.worldSaveId,scope.saveEpoch];
  const originalFormalWaterPhase=pinClaimedOriginalFormalLowlandsScope(db,expected);
  const selectedD2=host.originalD2;
  let selectedD2Held=false;
  const d2FileCurrent=(active:boolean)=>selectedD2!==undefined&&initial!==null&&
    selectedD2.file.ownerId===selectedD2.ownerId&&selectedD2.file.d2Edition===ORIGINAL_CREEK_OWN_D2_POST&&
    originalFormalWaterPhase?.(active)===true&&isOriginalFormalD2NativeRaw(db)&&
    originalFormalClaimIsCurrent(db,selectedD2.file,active)&&
    isActualOriginalSelectedD2WaterAuthority(selectedD2,db,initial.world,initial,selectedD2.file,active);
  if(isOriginalFormalD2SelectedRaw(db)!==(selectedD2!==undefined)||
     (selectedD2!==undefined&&(!id(selectedD2.ownerId)||!d2FileCurrent(false))))
    throw Error('Original selected D2 requires its actual separately selected private file');
  const same=(r:Save)=>r.worldNamespace===scope.worldNamespace&&r.contentRevision===scope.contentRevision&&
    r.mapVersion===scope.mapVersion&&r.worldSaveId===scope.worldSaveId&&r.saveEpoch===scope.saveEpoch;
  const matches=()=>{
    const save=host.openedSave(),room=host.room();
    return room&&room===initial&&same(room.scope)&&save?.connection===db&&same(save.scope)?room:null;
  };
  const initialRoom=matches();
  if(!initialRoom||!rev(initialRoom.publicRevision)||!rev(initialRoom.terrainRevision)||
    initialRoom.world.grid.objIdAt(...repairBench)!==502)throw Error('D1 room needs exact opened save and installed #502');
  if(db.isTransactionActive?.()!==false)throw Error('D1 projection requires a verified outermost SQLite connection');
  // The selected private edition can install these existing source tables
  // only from its actual native Room/live wrapper, including inside each
  // original setup transaction. Keep both old nonselected calls unchanged.
  const supply=selectedD2===undefined?openCreekWorkshopSupply(db,expected):db.transaction(()=>{
    if(!d2FileCurrent(true))throw Error('Original selected D2 supply root unavailable');
    const original=openCreekWorkshopSupply(db,expected);
    if(!d2FileCurrent(true))throw Error('Original selected D2 supply root changed');
    return original;
  });
  if(selectedD2!==undefined&&!d2FileCurrent(false))throw Error('Original selected D2 supply root unconfirmed');
  db.transaction(()=>{
    if(selectedD2!==undefined&&!d2FileCurrent(true))throw Error('Original selected D2 first-water root unavailable');
    db.exec(repairSchema);
    if(selectedD2!==undefined&&!d2FileCurrent(true))throw Error('Original selected D2 first-water root changed');
  });
  if(selectedD2!==undefined&&!d2FileCurrent(false))throw Error('Original selected D2 first-water root unconfirmed');
  const board=buildCreekBayHydraulicTerrain(), side=board.engineSize;
  const baseline=(x:number,y:number)=>board.cells[y*side+x]!;
  const registeredPostFixtures=host.registeredPostFixtures?.()===true;
  const expectedClosed=(x:number,y:number)=>{
    const obj=x===repairBench[0]&&y===repairBench[1]?502:registeredPostFixtures?formalPostFixtureAt(x,y):null;
    const tile=baseline(x,y);return packTile(obj===null?tile:{...tile,obj});
  };
  const durable=()=>{
    const rows=waterRoutes.flatMap(route=>{
      const row=db.get('SELECT * FROM '+minimumTables[route]+' WHERE save=? AND epoch=?',key);
      return row?[Object.assign(row,{route})]:[];
    });
    if(rows.length>1)throw Error('Two minimum water commits in one Creek save');
    return rows[0]??null;
  };
  const ownOrder=(actor:string):Order|null=>{
    const o=db.get("SELECT state,data FROM r2_creek_d1_orders_v1 WHERE save=? AND epoch=? AND actor=? AND state='held'",[...key,actor]);
    if(!o)return null;
    const v=JSON.parse(String(o.data)) as Order;
    if(v.actorId!==actor||!id(v.id)||v.scope.worldSaveId!==scope.worldSaveId||v.scope.saveEpoch!==scope.saveEpoch||v.scope.mapVersion!==MAP)throw Error('Invalid stored D1 order');
    return {...v,phase:'held'};
  };
  const canonicalGates=(gates:Gates,route:WaterRoute)=>Array.isArray(gates)&&gates.length===fixedGates[route].length&&gates.every((g,i)=>{
    const [x,y]=fixedGates[route][i]!;
    const b=baseline(x,y),a=unpackTile(g.after);
    return g.at[0]===x&&g.at[1]===y&&g.before===packTile(b)&&b.obj===351&&a.obj===0&&
      a.elev===b.elev&&a.floor===b.floor&&a.meta===b.meta&&a.wire===b.wire&&a.base===BaseFluid.SHALLOW_WATER;
  });
  function applying(grid:WorldGrid,gates:Gates,route:WaterRoute){
    if(!canonicalGates(gates,route))return null;
    const image=new WorldGrid();
    for(const [key,chunk] of grid.chunks)image.chunks.set(key,chunk);
    const copied=new Set<string>();
    for(const g of gates){
      const [x,y]=g.at,cx=Math.floor(x/CHUNK_SIZE),cy=Math.floor(y/CHUNK_SIZE),k=chunkKey(cx,cy);
      const prev=image.getChunk(cx,cy);
      if(!prev||grid.cellAt(x,y)!==g.before)return null;
      if(!copied.has(k)){image.chunks.set(k,prev.clone());copied.add(k);}
      image.setCell(x,y,unpackTile(g.after));
    }
    return image;
  }
  function verifiedImage(grid:WorldGrid,gates:Gates,amounts:Uint8Array,route:WaterRoute) {
    const image=applying(grid,gates,route),blob=readFluidAmounts(amounts);
    if(!image||!blob||blob.width!==side||blob.height!==side)return null;
    const fluid=new FluidField(side,side),touched=new Map(gates.map(g=>[g.at.join('/'),g.after]));
    for(let i=0;i<board.cells.length;i++){
      const x=i%side,y=Math.floor(i/side),t=image.fieldsAt(x,y),n=blob.amount[i]!;
      if(image.cellAt(x,y)!==(touched.get(x+'/'+y)??expectedClosed(x,y))||grid.poweredAt(x,y)||
        n<0||n>CAP||(n>0&&(image.isSolidAt(x,y)||t.base!==BaseFluid.SHALLOW_WATER)))return null;
      fluid.setCell(x,y,{base:t.base,elev:t.elev,solid:image.isSolidAt(x,y)});
    }
    const applied=applyFluidAmounts(fluid,blob),g=readCreekBayHydraulicGauges(fluid);
    if(applied.skippedSolid||applied.outOfBounds||fluid.total()!==board.initialAmounts.reduce((a,n)=>a+n,0)||
      g.homes<330||g.homes>650||g.nursery<330||g.nursery>650||g.split<340||g.split>650||g.nest!==300||
      fluid.kindAt(57,40)!==FluidKind.WATER)return null;
    return {grid:image,fluid};
  }
  function recover(){
    const r=matches();if(!r)return false;
    const saved=durable();if(!saved)return true;
    if(saved.content!==scope.contentRevision||saved.map!==scope.mapVersion||!(saved.water instanceof Uint8Array))throw Error('Wrong permanent D1 water projection scope');
    const gates=JSON.parse(String(saved.gates)) as Gates;
    if(!canonicalGates(gates,saved.route))throw Error('Unknown committed Creek gate words');
    if(r.minimumSupply&&r.publicRevision===saved.nextPublic&&r.terrainRevision>=Number(saved.nextTerrain)&&
      gates.every(g=>r.world.grid.cellAt(...g.at)===g.after))return true; // do not rewind live stepping
    if((r.publicRevision!==saved.priorPublic&&r.publicRevision!==saved.nextPublic)||
      (r.terrainRevision!==saved.priorTerrain&&r.terrainRevision!==saved.nextTerrain))throw Error('Cannot rewind newer live water');
    const next=verifiedImage(r.world.grid,gates,saved.water,saved.route);
    if(!next)throw Error('Stored D1 water cannot apply to this loaded room');
    r.world.grid=next.grid;r.world.fluid=next.fluid;
    r.publicRevision=Number(saved.nextPublic);r.terrainRevision=Number(saved.nextTerrain);r.minimumSupply=true;
    return true;
  }
  if(selectedD2!==undefined){
    // This separate first-WEST personal source is fresh only. An already
    // committed/foreign winner is not a request to reapply old projection.
    if(!d2FileCurrent(false)||!hasOriginalCreekFirstWaterSchema(db)||!registeredPostFixtures||
       initialRoom.publicRevision!==0||initialRoom.minimumSupply||
       waterRoutes.some(route=>db.get('SELECT 1 FROM main.'+minimumTables[route]+' LIMIT 1',[])!==undefined))
      throw Error('Unknown original selected D2 initial first-water source');
  }
  if(!recover())throw Error('D1 room unavailable on reopen');
  const finishedOrder=(actor:string):Receipt|null=>{
    const r=durable();
    if(!r||r.actor!==actor||!matches())return null;
    return JSON.parse(String(r.outbox)) as Receipt;
  };
  const seatActor=(s:S)=>{
    const v=host.seatOf(s);return matches()&&v?.region==='creek-bay'&&same(v.scope)&&id(v.actorId)?v.actorId:null;
  };
  const station=CREEK_BAY_GRAYBOX.nodes.find(n=>n.domain==='public'&&n.id==='upper-gate')?.at;
  const meters=CREEK_BAY_GRAYBOX.water.recipients;
  const homes=meters.find(m=>m.id==='homes')?.at,nursery=meters.find(m=>m.id==='nursery')?.at;

  /** Local removal hint only. No DB, authority callback or permission to read. */
  function atWaterworks(actor:string) {
    if(!initial||!station)return false;
    const {grid,fluid}=initial.world,p=initial.world.playerPosition(actor);
    const [x,y]=station;
    return !!p&&p.z===0&&Math.floor(p.x)===x&&Math.floor(p.y)===y&&
      grid.cellAt(x,y)===expectedClosed(x,y)&&!grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0;
  }

  /** Explicit look at the communal U board. No trial, repair, chapter replay,
   * permission to operate a gate, or witness action is implied by this read. */
  function readWaterworks(s:S,expectedActor:string) {
    try {
      if(!station||!homes||!nursery||db.isTransactionActive?.()!==false)return null;
      const actor=seatActor(s),room=matches();
      if(!room||!actor||actor!==expectedActor||!rev(room.publicRevision)||!rev(room.terrainRevision)||
        typeof room.minimumSupply!=='boolean')return null;
      const {grid,fluid}=room.world;
      if(!atWaterworks(actor)||fluid.width!==side||fluid.height!==side||fluid.pendingObj.length!==0)return null;

      const rows=db.all(meterQuery,waterRoutes.flatMap(()=>key));
      if(rows.length!==Number(room.minimumSupply))return null;
      const saved=rows[0];
      const active=waterRoutes.find(route=>route===saved?.route);
      if(saved){
        if(!active||saved.content!==expected.contentRevision||saved.map!==MAP||
          saved.nextPublic!==room.publicRevision||saved.priorPublic!==0||saved.nextPublic!==1||
          typeof saved.nextTerrain!=='number'||!rev(saved.nextTerrain)||saved.nextTerrain<1||saved.nextTerrain>room.terrainRevision||
          saved.priorTerrain!==saved.nextTerrain-1||typeof saved.gates!=='string'||saved.gates.length>1024)return null;
        const gates=JSON.parse(saved.gates) as Gates;
        if(!canonicalGates(gates,active)||!gates.every(g=>grid.cellAt(...g.at)===g.after))return null;
      }else if(room.publicRevision!==0)return null;

      // A legitimate zero and missing data must stay distinct. Check the two
      // native projections agree, including covered water under the homes bridge.
      function amount([x,y]:readonly [number,number],word:number) {
        const i=y*side+x,t=unpackTile(word),n=fluid.amountAt(x,y);
        if(grid.cellAt(x,y)!==word||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
          fluid.solid[i]!==Number(grid.isSolidAt(x,y))||!Number.isInteger(n)||n<0||n>CAP||
          (n>0&&(fluid.solid[i]!==0||fluid.kindAt(x,y)!==FluidKind.WATER)))return null;
        return n;
      }
      function pair(route:WaterRoute){
        const gate=(at:readonly [number,number])=>{
          const tile=baseline(...at),open=route===active;
          const n=amount(at,open?packTile({...tile,obj:0,base:BaseFluid.SHALLOW_WATER}):packTile(tile));
          if(n===null||(!open&&n!==0))return null;
          return !open?'closed' as const:n===0?'open-empty' as const:'open-wet' as const;
        };
        const [inlet,outlet]=fixedGates[route],source=gate(inlet),tail=gate(outlet);
        return source&&tail?Object.freeze({source,tail}):null;
      }
      function meter(at:readonly [number,number]){
        const n=amount(at,expectedClosed(...at));
        if(n===null)return null;
        // The initial downstream bed holds 315 units. This is neither a
        // dry channel nor evidence of a commissioned supply.
        if(n===0)return 'dry' as const;
        if(n<330)return 'low' as const;
        if(n>650)return 'high' as const;
        return active?'supplied' as const:null;
      }
      const repair=pair('repair'),courier=pair('courier'),ecology=pair('ecology');
      const homeLevel=meter(homes),nurseryLevel=meter(nursery);
      if(!repair||!courier||!ecology||!homeLevel||!nurseryLevel||
        seatActor(s)!==actor||matches()!==room||db.isTransactionActive?.()!==false)return null;
      return Object.freeze({mapVersion:MAP,publicRevision:room.publicRevision,terrainRevision:room.terrainRevision,
        repair,courier,ecology,homes:homeLevel,nursery:nurseryLevel});
    }catch{return null;}
  }
  /** Only the already genuinely selected original formal file can admit
   * this new physical discipline. This read is not a public water grant:
   * every original route-specific permission/receipt check still runs.
   * Other memory/private editions retain their former physical behavior. */
  function pinFormalWaterFoot(s:S,r:CreekLiveWater,a:string,route:WaterRoute):((active:boolean)=>boolean)|null {
    if(!originalFormalWaterPhase)return ()=>true;
    try{
      const phase=originalFormalWaterPhase,w=r.world;
      if(!phase(false)||!(w instanceof WorldSim)||Object.getPrototypeOf(w)!==WorldSim.prototype||
         w.worldSeed!==0x7258||w.sizeCells!==96||!w.terrainCollision||
         !/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(w.roomId))return null;
      const {grid,fluid,physics,vitals,frame}=w,body=physics.bodies.get(a),life=vitals.get(a),at=w.playerPosition(a);
      if(!body||!life||life.id!==a||!at||!Number.isSafeInteger(frame)||frame<0)return null;
      const point=Object.freeze({x:at.x,y:at.y,z:at.z}),radius=RADIUS_PLAYER;
      const publicRevision=r.publicRevision,terrainRevision=r.terrainRevision,minimumSupply=r.minimumSupply;
      const current=(active:boolean)=>{
        try{
          if(!phase(active)||matches()!==r||seatActor(s)!==a)return false;
          const p=w.playerPosition(a),v=w.vitalsOf(a);
          if(r.world!==w||r.publicRevision!==publicRevision||r.terrainRevision!==terrainRevision||
             r.minimumSupply!==minimumSupply||w.grid!==grid||w.fluid!==fluid||w.physics!==physics||
             w.vitals!==vitals||vitals.get(a)!==life||w.frame!==frame||!w.terrainCollision||
             fluid.width!==96||fluid.height!==96||!p||![point.x,point.y,point.z].every(Number.isFinite)||
             p.x!==point.x||p.y!==point.y||p.z!==point.z||point.z!==0||physics.bodies.get(a)!==body||
             body.id!==a||body.x!==point.x||body.y!==point.y||body.z!==point.z||body.vz!==0||
             body.radius!==radius||body.state!==BodyState.NORMAL||w.bodyStateOf(a)!==BodyState.NORMAL||
             body.carriedBy!==null||body.carrying!==null||w.isPlayerAfk(a)||!v||v.downed!==false||
             !Number.isFinite(v.hp)||v.hp<=0||physics.groundZAt(point.x,point.y)!==0||
             physics.isBlockedAt(point.x,point.y,radius))return false;
          // Keep each original operating station range and D1 LOS. No
          // substitute meter, bridge, transported proof or new dry path.
          const [ux,uy]=CREEK_POST_STATIONS.receive.foot;
          if(route==='repair'?!isCreekD1ControlStand(point,grid,fluid,board):
             route==='courier'?Math.floor(point.x)!==ux||Math.floor(point.y)!==uy:
             !(Math.hypot(point.x-ecologyStand[0]-.5,point.y-ecologyStand[1]-.5)<=1.2))return false;
          for(let y=Math.floor(point.y-radius);y<=Math.floor(point.y+radius);y++)
            for(let x=Math.floor(point.x-radius);x<=Math.floor(point.x+radius);x++){
              const dx=Math.max(x-point.x,0,point.x-x-1),dy=Math.max(y-point.y,0,point.y-y-1);
              if(dx*dx+dy*dy>=radius*radius)continue;
              if(x<0||x>=96||y<0||y>=72)return false;
              const t=grid.fieldsAt(x,y),i=fluid.index(x,y);
              if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||t.wire!==0||
                 grid.isSolidAt(x,y)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||
                 fluid.amountAt(x,y)!==0||!canEnter(null,t,0)||physics.groundZAt(x+.5,y+.5)!==0)return false;
            }
          return phase(active);
        }catch{return false;}
      };
      return current(false)?current:null;
    }catch{return null;}
  }
  const livePublicWorker=(r:CreekLiveWater,a:string)=>
    selectedD2===undefined&&host.mayOperatePublicWater(a)===true&&hasCreekPostWorkVitals(r.world,a);
  function repairOperatorAtControl(s:S,r:CreekLiveWater,a:string){
    if(seatActor(s)!==a||host.ownRepairAccepted(a)!==true||!livePublicWorker(r,a)||seatActor(s)!==a)return false;
    const p=r.world.playerPosition(a);
    return !!p&&isCreekD1ControlStand(p,r.world.grid,r.world.fluid,board);
  }
  function commit(cmd:Commit<S>){
    if(db.isTransactionActive?.()!==false)return reject('room-water-cannot-publish-inside-ambient-transaction');
    const room=matches(),p=cmd.receipt.public;
    if(!room||!repairOperatorAtControl(cmd.session,room,cmd.actorId)||room.minimumSupply||
      room.publicRevision!==cmd.expectedPublicRevision||room.terrainRevision!==cmd.expectedTerrainRevision||
      p.priorRevision!==room.publicRevision||p.revision!==room.publicRevision+1||p.route!=='repair'||
      cmd.receipt.orderId!==cmd.order.id||cmd.order.actorId!==cmd.actorId)return reject('refresh-real-water-version');
    const foot=pinFormalWaterFoot(cmd.session,room,cmd.actorId,'repair');
    if(foot?.(false)!==true)return reject('need-original-settled-waterwork-foot');
    const blob=packFluidAmounts(cmd.image.field),image=verifiedImage(room.world.grid,cmd.image.gates,blob,'repair');
    if(!image)return reject('unsafe-canonical-water-image');
    if(foot?.(false)!==true)return reject('need-original-settled-waterwork-foot');
    const changed=supply.consumeForWork(cmd.actorId,cmd.order.id,tie(cmd.order),h=>{
      if(db.isTransactionActive?.()!==true||matches()!==room||room.minimumSupply||
        !repairOperatorAtControl(cmd.session,room,cmd.actorId)||
        room.publicRevision!==cmd.expectedPublicRevision||room.terrainRevision!==cmd.expectedTerrainRevision||
        !h.parts.some(t=>t.event===cmd.order.boardCraftEventId&&t.item===151&&t.count===2)||durable()||
        !cmd.image.gates.every(g=>room.world.grid.cellAt(...g.at)===g.before))return false;
      // The old material callback already staged its original used lot;
      // a lost true foot here unwinds the whole original same-root work.
      if(foot?.(true)!==true)throw Error('Original formal repair work foot lost');
      // consumeForWork has just staged 'used'. A mismatched raw order,
      // missing tie material or different board source must unwind it too.
      if(!hasOriginalCreekFirstWaterSchema(db)||!supply.matchesGuideBoard(cmd.order,'used'))return false;
      const n=db.run("UPDATE main.r2_creek_d1_orders_v1 SET state='installed' WHERE save=? AND epoch=? AND actor=? AND token=? AND state='held' AND data=?",
        [...key,cmd.actorId,cmd.order.id,JSON.stringify(cmd.order)]).changes;
      if(n!==1)return false;
      if(foot?.(true)!==true)throw Error('Original formal repair work foot lost');
      const write=db.run('INSERT INTO r2_creek_d1_minimum_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [...key,cmd.actorId,cmd.order.id,scope.contentRevision,MAP,cmd.expectedPublicRevision,p.revision,
          cmd.expectedTerrainRevision,cmd.expectedTerrainRevision+1,cmd.requestId,JSON.stringify(cmd.image.gates),blob,JSON.stringify(cmd.receipt)]);
      if(write.changes!==1)throw Error('Missing committed D1 public water');
      if(foot?.(true)!==true)throw Error('Original formal repair work foot lost');
      return true;
    });
    if(changed.status!=='consumed-by-authorized-work'||db.isTransactionActive?.()!==false)return reject('durable-water-transaction-refused');
    // No in-memory terrain/actor/receipt has been touched before COMMIT.
    room.world.grid=image.grid;room.world.fluid=image.fluid;
    room.publicRevision=p.revision;room.terrainRevision=cmd.expectedTerrainRevision+1;room.minimumSupply=true;
    return {status:'committed' as const,receipt:cmd.receipt};
  }
  function courierOperatorAtSluice(s:S,r:CreekLiveWater):string|null {
    const a=seatActor(s);
    if(!a||!registeredPostFixtures||host.registeredPostFixtures?.()!==true||
      (selectedD2!==undefined?(selectedD2Held||a!==selectedD2.ownerId||host.mayOperateCourierSluice?.(a)!==true):
        (host.mayOperateCourierSluice?.(a)??host.mayOperatePublicWater(a))!==true)||
      seatActor(s)!==a||!hasCreekPostWorkVitals(r.world,a))return null;
    const p=r.world.playerPosition(a),f=r.world.fluid,[x,y]=CREEK_POST_STATIONS.receive.foot;
    if(!p||p.z!==0||Math.floor(p.x)!==x||Math.floor(p.y)!==y)return null;
    const t=r.world.grid.fieldsAt(x,y);
    if(t.elev!==Elevation.GROUND||t.floor!==2||t.obj!==0||f.amountAt(x,y)!==0||
      r.world.grid.objIdAt(71,56)!==351||f.amountAt(71,56)!==0)return null;
    for(let yy=55;yy<=57;yy++)for(let xx=68;xx<=70;xx++){
      const n=f.amountAt(xx,yy);
      if(f.kindAt(xx,yy)!==FluidKind.WATER||n<280||n>650||r.world.grid.isSolidAt(xx,yy))return null;
    }
    return a;
  }
  function planCourierWater(r:CreekLiveWater){
    try{
      const before=r.world.fluid,beforeTerrain=r.terrainRevision;
      const inputField=formalPostTrialInput(before,true);
      if(!inputField)return reject('unverified-formal-post-overlay');
      const trial=createCreekBayCourierHydraulicTrial({...creekSolverIdentity(scope),mapVersion:MAP,mode:'in-process-hydraulics',
        backend:'memory',contentKey:CREEK_BAY_GRAYBOX.contentKey,route:'courier'},inputField,repairBench);
      // The trial clones the installed field. Its shared source check reads
      // all cells, the untouched branches, mass and pending fluid state.
      if(!trial?.openSource())return reject('unsafe-d2-inlet');
      while(trial.phase()==='source-flow')trial.step();
      if(!trial.openTail())return reject('unsafe-d2-tail');
      while(trial.phase()==='tail-flow')trial.step();
      const solved=trial.cloneObservedCandidate();
      if(!solved||!formalPostTrialInput(solved.field,true))return reject('actual-d2-flow-did-not-stabilize');
      const gates=solved.gates.map(g=>({at:g.at,before:packTile(g.before),after:packTile(g.after)}));
      const blob=packFluidAmounts(solved.field),image=verifiedImage(r.world.grid,gates,blob,'courier');
      const from=readCreekBayHydraulicGauges(before),to=readCreekBayHydraulicGauges(solved.field);
      if(!image||to.homes<=from.homes||to.nursery<=from.nursery||to.nest!==from.nest||before.total()!==solved.field.total())
        return reject('unsafe-d2-recipients');
      return {status:'courier-water-plan' as const,before,beforeTerrain,gates,blob,image};
    }catch{return reject('unable-to-build-d2-water-plan');}
  }
  /** Read the genuine one same-owner original custody row. Prior returned
   * parcels remain historical; neither a reclaimed stamp nor a second actor
   * can become this operation's material. No new item or debit is introduced. */
  function selectedParcel(actor:string,phase:'stamped'|'received'):number|null {
    try{
      if(!selectedD2||actor!==selectedD2.ownerId||!hasOriginalFormalCreekPostSchema(db)||
         db.get('SELECT 1 FROM main.r2_creek_post_reclaim LIMIT 1',[])!==undefined)return null;
      const installed=db.all('SELECT world_save,save_epoch,content_rev,map,station_pack FROM main.r2_creek_post_installation LIMIT 2',[]),install=installed[0];
      if(installed.length!==1||install?.world_save!==scope.worldSaveId||install.save_epoch!==scope.saveEpoch||
         install.content_rev!==scope.contentRevision||install.map!==MAP||install.station_pack!==CREEK_POST_STATIONS_VERSION)return null;
      if(db.get('SELECT 1 FROM main.r2_creek_post_consignment WHERE world_save!=? OR save_epoch!=? OR content_rev!=? OR actor!=? LIMIT 1',
          [...key,scope.contentRevision,actor])!==undefined)return null;
      const rows=db.all(`SELECT c.seq,c.world_save,c.save_epoch,c.content_rev,c.actor,c.phase,r.seq AS reclaimed
        FROM main.r2_creek_post_consignment c LEFT JOIN main.r2_creek_post_reclaim r ON r.seq=c.seq
        WHERE c.phase!='returned' LIMIT 2`,[]),row=rows[0];
      return rows.length===1&&row?.world_save===scope.worldSaveId&&row.save_epoch===scope.saveEpoch&&
        row.content_rev===scope.contentRevision&&row.actor===actor&&row.phase===phase&&row.reclaimed===null&&
        typeof row.seq==='number'&&Number.isSafeInteger(row.seq)&&row.seq>0?row.seq:null;
    }catch{return null;}
  }
  /** A new own first-water root has exactly zero winners before its native
   * operation; no foreign save, parallel repair or ecology row substitutes.
   * The post-commit read is the same original native D2 row, not a marker. */
  function selectedWinner(actor:string,receipt:Receipt|null,requestId:string,terrainRevision:number,
      gatesBytes:string,water:Uint8Array|null){
    try{
      if(!selectedD2||actor!==selectedD2.ownerId||!hasOriginalCreekFirstWaterSchema(db))return false;
      for(const route of waterRoutes){
        const rows=db.all('SELECT * FROM main.'+minimumTables[route]+' LIMIT 2',[]);
        if(!receipt||route!=='courier'){if(rows.length!==0)return false;continue;}
        const row=rows[0],saved=row?.water;
        if(rows.length!==1||row?.save!==scope.worldSaveId||row.epoch!==scope.saveEpoch||row.actor!==actor||
           row.token!==receipt.orderId||row.content!==scope.contentRevision||row.map!==MAP||
           row.priorPublic!==0||row.nextPublic!==1||row.priorTerrain!==terrainRevision||
           row.nextTerrain!==terrainRevision+1||row.request!==requestId||row.gates!==gatesBytes||
           row.outbox!==JSON.stringify(receipt)||!(saved instanceof Uint8Array)||!water||
           saved.length!==water.length||!saved.every((n,i)=>n===water[i]))return false;
      }
      return true;
    }catch{return false;}
  }
  /** Same exact bounded dry run as the real opening, on a clone and a
   * prospective image only. No receipt, water, inventory or job is changed. */
  function canBeginCourierCommission(s:S,actorId:string):boolean {
    try{
      const r=matches();
      if(!r||r.minimumSupply||!rev(r.publicRevision)||!rev(r.terrainRevision)||durable()||
        courierOperatorAtSluice(s,r)!==actorId)return false;
      const selected=selectedD2?.pin(s,actorId,true);
      // The existing RECEIVE invokes this dry run while its own native post
      // transaction is active and the same parcel is still truly stamped.
      const seq=selectedD2!==undefined?selectedParcel(actorId,'stamped'):null;
      const selectedCurrent=()=>selectedD2===undefined||(!selectedD2Held&&selected?.visit===1&&
        isActualOriginalSelectedCourierWaterPin(selected,db,r.world,actorId,s,r)&&selected.current(true)&&
        d2FileCurrent(true)&&r.publicRevision===0&&seq!==null&&selectedParcel(actorId,'stamped')===seq&&
        selectedWinner(actorId,null,'',0,'',null)&&selected.current(true)&&
        isActualOriginalSelectedCourierWaterPin(selected,db,r.world,actorId,s,r));
      if(!selectedCurrent())return false;
      const priorPublic=r.publicRevision,plan=planCourierWater(r);
      return plan.status==='courier-water-plan'&&matches()===r&&!r.minimumSupply&&r.publicRevision===priorPublic&&
        r.terrainRevision===plan.beforeTerrain&&r.world.fluid===plan.before&&hasCreekPostWorkVitals(r.world,actorId)&&
        selectedCurrent();
    }catch{return false;}
  }
  function courierProof(s:S,r:CreekLiveWater):CreekPostValveProof|null {
    const a=courierOperatorAtSluice(s,r);
    if(!a)return null;
    const d=host.ownCourierValveReceipt?.(s);
    if(!d||d.actorId!==a||!same(d.scope)||!id(d.eventId)||!Number.isSafeInteger(d.seq)||d.seq<=0||
      d.eventId!=='d2-formal:'+d.seq||d.kind!=='own-stamped-spare-at-sluice'||d.stationVersion!==CREEK_POST_STATIONS_VERSION||
      !hasCreekPostWorkVitals(r.world,a))
      return null;
    return d;
  }
  /** The normal room gates its intent before writing C1 preparation. No solver,
   * outbox or state change here; the real opening still checks again in SQLite. */
  function canOperateReceivedCourierSluice(s:S):boolean {
    try{
      const r=matches();
      if(!r||r.minimumSupply)return false;
      const d=courierProof(s,r);
      if(d===null||pinFormalWaterFoot(s,r,d.actorId,'courier')?.(false)!==true)return false;
      if(selectedD2===undefined)return true;
      const p=selectedD2.pin(s,d.actorId,false);
      return p?.visit===1&&isActualOriginalSelectedCourierWaterPin(p,db,r.world,d.actorId,s,r)&&
        p.current(false)&&d2FileCurrent(false)&&r.publicRevision===0&&selectedParcel(d.actorId,'received')===d.seq&&
        selectedWinner(d.actorId,null,'',0,'',null)&&p.current(false)&&isActualOriginalSelectedCourierWaterPin(p,db,r.world,d.actorId,s,r);
    }catch{return false;}
  }
  /** Read only; both the normal wrapper and the owner of the water commit
   * require this same outer boundary before performing either durable action. */
  function readCourierSluiceRequest(raw:unknown):CourierSluiceRequest|null {
    try{
      if(db.isTransactionActive?.()!==false||!raw||typeof raw!=='object'||Reflect.ownKeys(raw).length!==2)return null;
      const request=Object.getOwnPropertyDescriptor(raw,'requestId'),version=Object.getOwnPropertyDescriptor(raw,'expectedPublicRevision');
      if(!request?.enumerable||!version?.enumerable||!Object.hasOwn(request,'value')||!Object.hasOwn(version,'value'))return null;
      const requestId:unknown=request.value,expectedPublicRevision:unknown=version.value;
      if(typeof requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,90}$/.test(requestId)||
        typeof expectedPublicRevision!=='number'||!rev(expectedPublicRevision)||db.isTransactionActive?.()!==false)return null;
      return Object.freeze({requestId,expectedPublicRevision});
    }catch{return null;}
  }
  function openCourierSluice(session:S,raw:CourierSluiceRequest){
    const input=readCourierSluiceRequest(raw);
    if(!input)return reject('invalid-d2-water-request');
    const r=matches();
    if(!r||r.minimumSupply||r.publicRevision!==input.expectedPublicRevision||!rev(r.terrainRevision))
      return reject('refresh-real-water-version');
    const proof=courierProof(session,r);
    if(!proof)return reject('need-own-signed-spare-at-actual-sluice-and-water-permission');
    const selected=selectedD2?.pin(session,proof.actorId,false);
    const selectedCurrent=(active:boolean)=>{
      try{return selectedD2===undefined||(!selectedD2Held&&selected?.visit===1&&
        isActualOriginalSelectedCourierWaterPin(selected,db,r.world,proof.actorId,session,r,input.requestId)&&selected.current(active)&&
        d2FileCurrent(active)&&/^d2-own:[0-9a-f]{32}$/.test(input.requestId)&&input.expectedPublicRevision===0&&r.publicRevision===0&&
        selectedParcel(proof.actorId,'received')===proof.seq&&selected.current(active)&&
        isActualOriginalSelectedCourierWaterPin(selected,db,r.world,proof.actorId,session,r,input.requestId));}
      catch{return false;}
    };
    if(!selectedCurrent(false)||(selectedD2!==undefined&&!selectedWinner(proof.actorId,null,'',0,'',null)))
      return reject('need-actual-selected-d2-uncommissioned-own-parcel');
    const foot=pinFormalWaterFoot(session,r,proof.actorId,'courier');
    if(foot?.(false)!==true)return reject('need-original-settled-waterwork-foot');
    const plan=planCourierWater(r);
    if(plan.status!=='courier-water-plan')return plan;
    const {before,beforeTerrain,gates,blob,image}=plan;
    const event={scope:proof.scope,actorId:proof.actorId,eventId:proof.eventId,applied:true as const,route:'courier' as const};
    const receipt:Receipt={orderId:proof.eventId,
      prepare:{...event,stage:'prepare',kind:'seal-picked-up',mode:'original'},
      work:{...event,stage:'work',kind:'seal-checked-and-received',mode:'original'},
      public:{...event,action:'minimum-supply-applied',priorRevision:input.expectedPublicRevision,revision:input.expectedPublicRevision+1,
        homesSupplied:true,nurserySupplied:true,nestProtected:true}};
    const gatesBytes=JSON.stringify(gates);
    let attemptedWrite=false;
    const unconfirmed=()=>{
      if(selectedD2!==undefined){
        selectedD2Held=true;
        try{selected?.holdUnconfirmed();}catch{/* Local hold remains sticky. */}
      }
      return {status:'verify-room-ledger' as const};
    };
    try{
      if(foot?.(false)!==true||!selectedCurrent(false))return reject('need-original-settled-waterwork-foot');
      const done=db.transaction(()=>{
        if(db.isTransactionActive?.()!==true||matches()!==r||r.minimumSupply||!selectedCurrent(true)||
          r.publicRevision!==input.expectedPublicRevision||r.terrainRevision!==beforeTerrain||
          r.world.fluid!==before||durable()||!gates.every(g=>r.world.grid.cellAt(...g.at)===g.before))return false;
        const fresh=courierProof(session,r);
        if(!fresh||fresh.eventId!==proof.eventId||fresh.actorId!==proof.actorId||fresh.seq!==proof.seq)return false;
        // The received same-batch spares are already lodged at U; this single
        // outbox assignment uses them once without inventing a bag debit.
        const held=db.get("SELECT seq FROM r2_creek_post_consignment WHERE world_save=? AND save_epoch=? AND content_rev=? AND actor=? AND seq=? AND phase='received'",
          [...key,scope.contentRevision,proof.actorId,proof.seq]);
        if(held?.seq!==proof.seq)return false;
        if(foot?.(true)!==true||!selectedCurrent(true))throw Error('Original formal sluice work foot lost');
        if(selectedD2!==undefined&&!selectedWinner(proof.actorId,null,'',0,'',null))return false;
        attemptedWrite=true;
        const write=db.run('INSERT INTO r2_creek_d2_minimum_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [...key,proof.actorId,proof.eventId,scope.contentRevision,MAP,input.expectedPublicRevision,input.expectedPublicRevision+1,
            beforeTerrain,beforeTerrain+1,input.requestId,gatesBytes,blob,JSON.stringify(receipt)]);
        if(write.changes!==1)throw Error('Missing committed D2 public water');
        if(foot?.(true)!==true||!selectedCurrent(true)||(selectedD2!==undefined&&
           !selectedWinner(proof.actorId,receipt,input.requestId,beforeTerrain,gatesBytes,blob)))
          throw Error('Original formal sluice work foot or selected native write lost');
        return true;
      });
      if(!done||db.isTransactionActive?.()!==false){
        if(selectedD2!==undefined&&(attemptedWrite||!d2FileCurrent(false)))return unconfirmed();
        return reject('d2-minimum-transaction-refused');
      }
      if(selectedD2!==undefined&&(!attemptedWrite||foot?.(false)!==true||!selectedCurrent(false)||
        !selectedWinner(proof.actorId,receipt,input.requestId,beforeTerrain,gatesBytes,blob)))return unconfirmed();
      r.world.grid=image.grid;r.world.fluid=image.fluid;r.publicRevision=input.expectedPublicRevision+1;
      r.terrainRevision=beforeTerrain+1;r.minimumSupply=true;
      if(selectedD2!==undefined&&(!selected||
        !isActualOriginalSelectedCourierWaterPin(selected,db,r.world,proof.actorId,session,r,input.requestId)||!selected.published(r.publicRevision,r.terrainRevision)||
        !d2FileCurrent(false)||matches()!==r||r.world.grid!==image.grid||r.world.fluid!==image.fluid||
        selectedParcel(proof.actorId,'received')!==proof.seq||
        !selectedWinner(proof.actorId,receipt,input.requestId,beforeTerrain,gatesBytes,blob)||
        pinOriginalFirstCommissionImage('courier',proof.actorId,r.publicRevision,r.terrainRevision,input.requestId)?.(false)!==true||
        !selected.published(r.publicRevision,r.terrainRevision)||
        !isActualOriginalSelectedCourierWaterPin(selected,db,r.world,proof.actorId,session,r,input.requestId)))return unconfirmed();
      return {status:'courier-sluice-installed-and-flowing' as const,revision:r.publicRevision};
    }catch{
      if(selectedD2!==undefined&&!attemptedWrite){
        try{if(d2FileCurrent(false)&&selectedCurrent(false)&&selectedWinner(proof.actorId,null,'',0,'',null))
          return reject('d2-minimum-transaction-refused');}catch{/* Uncertain native source remains held. */}
      }
      return unconfirmed();
    }
  }
  /** Pure readback of the actual original courier opening. All external owner
   * callbacks in matches() finish before the returned root check can run. */
  function pinOriginalFirstCommissionImage(route:'courier'|'ecology',a:string,
      revision:number,terrainRevision:number,requestId:string) {
    if(db.isTransactionActive?.()!==false||!id(a)||!id(requestId)||!rev(revision)||revision<1||
       !rev(terrainRevision)||terrainRevision<1)return null;
    const r=matches();
    if(!r)return null;
    const {grid,fluid}=r.world;
    const exact=(inside:boolean)=>{
      try{
        if(selectedD2!==undefined&&(route!=='courier'||a!==selectedD2.ownerId||revision!==1||
          !/^d2-own:[0-9a-f]{32}$/.test(requestId)||!d2FileCurrent(inside)||
          !hasOriginalCreekFirstWaterSchema(db)||!hasOriginalFormalCreekPostSchema(db)||
          waterRoutes.some(other=>other!==route&&db.get('SELECT 1 FROM main.'+minimumTables[other]+' LIMIT 1',[])!==undefined)))return false;
        if(selectedD2!==undefined){
          const winners=db.all('SELECT save,epoch,actor,token FROM main.'+minimumTables.courier+' LIMIT 2',[]),winner=winners[0];
          const seq=selectedParcel(a,'received');
          if(winners.length!==1||winner?.save!==scope.worldSaveId||winner.epoch!==scope.saveEpoch||winner.actor!==a||
             seq===null||winner.token!=='d2-formal:'+seq)return false;
        }
        if(db.isTransactionActive?.()!==inside||!r.minimumSupply||r.publicRevision!==revision||
           r.terrainRevision!==terrainRevision||r.world.grid!==grid||r.world.fluid!==fluid||
           fluid.pendingObj.length!==0||!formalPostTrialInput(fluid,route==='courier'||registeredPostFixtures))return false;
        const row=db.get('SELECT priorPublic,priorTerrain,gates,water FROM main.'+minimumTables[route]+
          ' WHERE save=? AND epoch=? AND actor=? AND content=? AND map=? AND request=? AND nextPublic=? AND nextTerrain=?',
          [...key,a,expected.contentRevision,MAP,requestId,revision,terrainRevision]);
        if(row?.priorPublic!==revision-1||row.priorTerrain!==terrainRevision-1||
           typeof row.gates!=='string'||row.gates.length>1024||!(row.water instanceof Uint8Array))return false;
        const gates=JSON.parse(row.gates) as Gates;
        if(!canonicalGates(gates,route)||!gates.every(g=>grid.cellAt(...g.at)===g.after))return false;
        const g=readCreekBayHydraulicGauges(fluid),w=CREEK_BAY_GRAYBOX.water;
        if(g.homes<330||g.homes>650||g.nursery<330||g.nursery>650||g.split<340||g.split>650||
           g.nest!==300||fluid.kindAt(...w.split.at)!==FluidKind.WATER||
           !w.recipients.slice(0,2).every(s=>fluid.kindAt(...s.at)===FluidKind.WATER))return false;
        const measured=packFluidAmounts(fluid),saved=row.water;
        return measured.length===saved.length&&measured.every((n,i)=>n===saved[i])&&
          db.isTransactionActive?.()===inside;
      }catch{return false;}
    };
    return exact(false)?exact:null;
  }
  function ecologyProof(s:S,r:CreekLiveWater):CreekEcologyWindow|null{
    const a=seatActor(s);if(!a)return null;
    const w=host.ownEcologyWindow?.(s);
    if(!w||w.actorId!==a||w.kind!=='adult-relocated-shore-branch'||w.adultId!==CREEK_PROTECTED_ADULT||
      !id(w.eventId)||w.scope.worldSaveId!==scope.worldSaveId||w.scope.saveEpoch!==scope.saveEpoch||w.scope.mapVersion!==MAP||
      !rev(w.pickFrame)||!rev(w.doneFrame)||w.doneFrame<=w.pickFrame||w.waterRevision!==r.publicRevision||
      w.terrainRevision!==r.terrainRevision||!livePublicWorker(r,a)||seatActor(s)!==a)return null;
    const p=r.world.playerPosition(a),f=r.world.fluid;
    if(!p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y)||
      Math.hypot(p.x-ecologyStand[0]-.5,p.y-ecologyStand[1]-.5)>1.2)return null;
    const x=Math.floor(p.x),y=Math.floor(p.y),tile=r.world.grid.fieldsAt(x,y);
    if(tile.elev!==Elevation.GROUND||tile.obj!==0||tile.floor!==2||f.amountAt(x,y)!==0)return null;
    if(r.world.grid.objIdAt(71,56)!==351||f.amountAt(71,56)!==0||
      !Array.isArray(w.nestLevels)||w.nestLevels.length!==9||!w.nestLevels.every((n:number)=>Number.isSafeInteger(n)&&n>=280&&n<=650))return null;
    for(let y=55;y<=57;y++)for(let x=68;x<=70;x++){
      const n=f.amountAt(x,y);
      if(f.kindAt(x,y)!==FluidKind.WATER||n<280||n>650||r.world.grid.isSolidAt(x,y))return null;
    }
    return w;
  }
  function hasDurableShoreWindow(w:CreekEcologyWindow) {
    const j=db.get("SELECT detail FROM r2_creek_d3_shore_v1 WHERE save=? AND epoch=? AND actor=? AND token=? AND stage='relocated'",
      [...key,w.actorId,w.eventId]);
    const used=db.get("SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state='used'",
      [...key,w.actorId,w.eventId]);
    if(!j||!used)return false;
    const o=JSON.parse(String(j.detail)) as {actor:string;token:string;boardEvent:string;waterRevision:number;terrainRevision:number;pickFrame:number;doneFrame:number;levels:number[]};
    const parts=JSON.parse(String(used.parts)) as CreekSupplyPortion[];
    const m=material(parts);
    return o.actor===w.actorId&&o.token===w.eventId&&o.waterRevision===w.waterRevision&&o.terrainRevision===w.terrainRevision&&
      o.pickFrame===w.pickFrame&&o.doneFrame===w.doneFrame&&o.levels.length===9&&o.levels.every((n,i)=>n===w.nestLevels[i])&&
      Object.keys(m).length===2&&m[151]===2&&m[160]===1&&parts.some(p=>p.item===151&&p.count===2&&p.event===o.boardEvent);
  }
  const originalEcologyResults=new WeakMap<object,Readonly<{token:string;requestId:string}>>();
  function openEcologySpillway(session:S,input:{requestId:string;expectedPublicRevision:number}) {
    if(!input||Object.keys(input).length!==2||!id(input.requestId)||!rev(input.expectedPublicRevision)||
      db.isTransactionActive?.()!==false)return reject('invalid-d3-water-request');
    const room=matches();
    if(!room||room.minimumSupply||room.publicRevision!==input.expectedPublicRevision||!rev(room.terrainRevision))
      return reject('refresh-real-water-version');
    const w=ecologyProof(session,room);
    if(!w)return reject('need-own-safe-window-at-actual-spillway');
    const foot=pinFormalWaterFoot(session,room,w.actorId,'ecology');
    if(foot?.(false)!==true)return reject('need-original-settled-waterwork-foot');
    const before=room.world.fluid;
    const inputField=formalPostTrialInput(before,registeredPostFixtures);
    if(!inputField)return reject('unverified-formal-post-overlay');
    const trial=createCreekBayEcologyHydraulicTrial({...creekSolverIdentity(scope),mapVersion:MAP,
      mode:'in-process-hydraulics',backend:'memory',contentKey:CREEK_BAY_GRAYBOX.contentKey,route:'ecology'},inputField,repairBench);
    if(!trial?.openSource())return reject('unsafe-d3-inlet');
    while(trial.phase()==='source-flow')trial.step();
    if(!trial.openTail())return reject('unsafe-d3-tail');
    while(trial.phase()==='tail-flow')trial.step();
    const out=trial.cloneObservedEcology();
    if(!out||!formalPostTrialInput(out.field,registeredPostFixtures))return reject('actual-d3-flow-did-not-stabilize');
    const gates=out.gates.map(g=>({at:g.at,before:packTile(g.before),after:packTile(g.after)}));
    const blob=packFluidAmounts(out.field),image=verifiedImage(room.world.grid,gates,blob,'ecology');
    const old=readCreekBayHydraulicGauges(before),next=readCreekBayHydraulicGauges(out.field);
    if(!image||next.homes<=old.homes||next.nursery<=old.nursery||old.nest!==next.nest||before.total()!==out.field.total())
      return reject('unsafe-d3-recipients');
    const event={scope:w.scope,actorId:w.actorId,eventId:w.eventId,applied:true as const,route:'ecology' as const};
    const receipt:Receipt={orderId:w.eventId,
      prepare:{...event,stage:'prepare',kind:'branch-survey',mode:'original'},
      work:{...event,stage:'work',kind:'safe-branch-flow',mode:'original'},
      public:{...event,action:'minimum-supply-applied',priorRevision:w.waterRevision,revision:w.waterRevision+1,
        homesSupplied:true,nurserySupplied:true,nestProtected:true}};
    let acceptedRequest:string|null=null;
    try{
      if(foot?.(false)!==true)return reject('need-original-settled-waterwork-foot');
      const committed=db.transaction(()=>{
        if(db.isTransactionActive?.()!==true||matches()!==room||room.minimumSupply||room.world.fluid!==before||durable()||
          !gates.every(g=>room.world.grid.cellAt(...g.at)===g.before))return false;
        const now=ecologyProof(session,room);
        if(!now||now.actorId!==w.actorId||now.eventId!==w.eventId||now.waterRevision!==w.waterRevision||
          now.terrainRevision!==w.terrainRevision||!hasDurableShoreWindow(now))return false;
        if(foot?.(true)!==true)throw Error('Original formal spillway work foot lost');
        const requestId=input.requestId;
        const write=db.run('INSERT INTO r2_creek_d3_minimum_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [...key,w.actorId,w.eventId,scope.contentRevision,MAP,w.waterRevision,w.waterRevision+1,
            w.terrainRevision,w.terrainRevision+1,requestId,JSON.stringify(gates),blob,JSON.stringify(receipt)]);
        if(write.changes!==1)throw Error('Missing committed D3 public water');
        if(foot?.(true)!==true)throw Error('Original formal spillway work foot lost');
        acceptedRequest=requestId;
        return true;
      });
      if(!committed||db.isTransactionActive?.()!==false)return reject('d3-minimum-transaction-refused');
      room.world.grid=image.grid;room.world.fluid=image.fluid;room.publicRevision=w.waterRevision+1;
      room.terrainRevision=w.terrainRevision+1;room.minimumSupply=true;
      const result={status:'ecology-spillway-installed-and-flowing' as const,revision:room.publicRevision};
      if(id(acceptedRequest))originalEcologyResults.set(result,Object.freeze({token:w.eventId,requestId:acceptedRequest}));
      return result;
    }catch{return {status:'verify-room-ledger' as const};}
  }
  const works=installCreekRepairWorks<S>({...expected,registeredPostFixtures},{
    actorOf:seatActor,
    ownRepairAccepted:a=>host.ownRepairAccepted(a),
    mayOperatePublicWater(a){const r=matches();return !!r&&livePublicWorker(r,a);},
    position(a){const r=matches(),pos=r?.world.playerPosition(a);return pos?{region:'creek-bay',mapVersion:MAP,pos}:null;},
    currentWater(){const r=matches();return r?{scope:expected,grid:r.world.grid,field:r.world.fluid,
      terrainRevision:r.terrainRevision,publicRevision:r.publicRevision,minimumSupply:r.minimumSupply}:null;},
    sources(a){return matches()?supply.sources(a):null;},ownOrder,finishedOrder,
    reserveToOrder(order){
      if(!matches())return reject('wrong-live-save');
      return db.transaction(()=>{
        const d=supply.reserve(order.actorId,order.tie==='rope'?'d1-rope':'d1-stone',order.id,order.stockRevision,order.boardCraftEventId);
        if(d.status!=='held')return reject(d.reason);
        const held={...order,materials:material(d.hold.parts),phase:'held' as const};
        db.run("INSERT INTO r2_creek_d1_orders_v1 VALUES(?,?,?,?,'held',?)",
          [...key,order.actorId,order.id,JSON.stringify(held)]);
        return {status:'held' as const,order:held};
      });
    },
    releaseOrder({order}){
      if(!matches()||db.isTransactionActive?.()!==false)return reject('need-own-guide-board-transaction');
      const result=db.transaction(()=>{
        if(!hasOriginalCreekFirstWaterSchema(db)||!supply.matchesGuideBoard(order,'held'))
          return reject('need-original-guide-board-materials');
        const d=supply.release(order.actorId,order.id);
        if(d.status!=='released')return reject(d.reason);
        const n=db.run("UPDATE main.r2_creek_d1_orders_v1 SET state='released' WHERE save=? AND epoch=? AND actor=? AND token=? AND state='held' AND data=?",
          [...key,order.actorId,order.id,JSON.stringify(order)]).changes;
        if(n!==1||!supply.matchesGuideBoard(order,'released'))throw Error('Original D1 materials not returned to the same lots');
        return {status:'returned' as const,orderId:order.id,physicalReturn:order.materials};
      });
      if(db.isTransactionActive?.()!==false)throw Error('Unconfirmed D1 return');
      return result;
    },commitWater:commit,
  });
  return Object.freeze({
    atWaterworks,readWaterworks,
    actions:Object.freeze({fit:works.fit,install:works.install,refundUnused:works.refundUnused,openEcologySpillway,openCourierSluice}),
    canBeginCourierCommission,
    canOperateReceivedCourierSluice,
    pinOriginalCourierCommissionImage:(a:string,r:number,t:number,id:string)=>pinOriginalFirstCommissionImage('courier',a,r,t,id),
    pinOriginalEcologyCommissionImage:(a:string,r:number,t:number,id:string)=>pinOriginalFirstCommissionImage('ecology',a,r,t,id),
    originalEcologyOpening(result:object){return originalEcologyResults.get(result)??null;},
    /** A missing live projection is not evidence of an unused consignment.
     * Check every durable first-water winner in the caller's transaction. */
    canReclaimBeforeFirstWater(){
      const r=matches();
      return (selectedD2===undefined||!selectedD2Held)&&db.isTransactionActive?.()===true&&!!r&&!r.minimumSupply&&
        r.publicRevision===0&&durable()===null;
    },
    readCourierSluiceRequest,
    /** The C1 normal-room adapter reads only these server-owned facts. */
    ownCommittedWork(actor:string,route:'repair'|'courier'|'ecology',stage:'prepare'|'work'){
      if(!matches())return null;
      const r=finishedOrder(actor);
      if(route!=='repair')return r?.work.route===route?(stage==='prepare'?r.prepare:r.work):null;
      return r&&r.work.route!=='repair'?null:works.ownCommittedWork(actor,stage);
    },
    latestMinimumCommission(){
      const r=matches(),saved=durable();
      if(!r||!saved||!r.minimumSupply||r.publicRevision!==saved.nextPublic||r.terrainRevision<Number(saved.nextTerrain))return null;
      return finishedOrder(String(saved.actor))?.public??null;
    },
  });
}
