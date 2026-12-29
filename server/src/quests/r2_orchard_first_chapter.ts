/** Personal Orchard Valley first local milestones. No public entry or chapter-end grant. */
import { hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { ORCHARD_FIELDS, ORCHARD_MAP, ORCHARD_MILL_RACES, ORCHARD_NODES, type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { R2_REGION_CONTENT_REVISION } from '../world/r2_region_content_registry.ts';
import { bindOrchardOwnLocalWorkRoot,type OrchardOwnLocalWorkSelection } from '../net/r2_orchard_own_local_work_root.ts';
import type { TrustedDawnCreekSeat } from '../net/r2_dawn_creek_formal_host.ts';

export const ORCHARD_PERSONAL_FIRST_CHAPTER='orchard-valley-personal-first-chapter@1';
export const ORCHARD_PERSONAL_FIRST_MILESTONES=Object.freeze([
  'orchard-valley:arrive-at-g', 'orchard-valley:read-the-terraces',
  'orchard-valley:stage-two-loads', 'orchard-valley:own-first-mill-work',
] as const);
type Step=1|2|3|4;
type Phase='idle'|'active';
export type OrchardChapterPlace='gate'|'west'|'east'|'granary';
type Place=OrchardChapterPlace;
type Seat=Readonly<{actorId:string;visit:number}>;
type FootPin<S>=Readonly<{place:Place;still(s:S,a:Seat,phase:Phase):boolean}>;
export type OrchardChapterArrival=Readonly<Seat&{westId:number;request:string}>;
export type OrchardChapterSurvey=Readonly<Seat&{
  dry:string;flood:string;dryFrame:number;floodFrame:number;west:string;east:string;
  westFrame:number;eastFrame:number;day:number;westBraking:number;eastBraking:number;
}>;
export type OrchardChapterJ=Readonly<Seat&{
  request:string;firstPickupRequest:string;frame:number;bagBefore:string;releaseFrame:number|null;
  stock:readonly [string,string,string,string,string];
}>;
export type OrchardChapterMills=Readonly<Seat&{
  j:string;west:string;east:string;westFrame:number;eastFrame:number;westWork:number;eastWork:number;
  jFrame:number;jBefore:string;jStock:OrchardChapterJ['stock'];
}>;
export type OrchardChapterScope=Readonly<{
  worldNamespace:'storybook-r2';worldSaveId:string;saveEpoch:string;contentRevision:string;
  installation:string;roomId:string;mapVersion:typeof ORCHARD_MAP;
  fields:typeof ORCHARD_FIELDS;mills:typeof ORCHARD_MILL_RACES;
}>;
export const ORCHARD_CHAPTER_FEET:Readonly<Record<Place,OrchardCell>>=Object.freeze({
  gate:ORCHARD_NODES.gate,west:ORCHARD_NODES.west,east:ORCHARD_NODES.east,granary:ORCHARD_NODES.farm,
});
const mark:unique symbol=Symbol('Original Orchard personal chapter write root');
export type OrchardChapterRoot=Readonly<{[mark]:true}>;
type WritePin={db:SqlConnection;scope:OrchardChapterScope;session:unknown;seat:Seat;step:Step};
const active=new WeakMap<OrchardChapterRoot,WritePin>();
function ownNativePhase(db:SqlConnection,active:boolean):boolean{
  try{return db.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(db)===active;}
  catch{return false;}
}
export function ownsOrchardChapterRead(root:OrchardChapterRoot,db:SqlConnection,scope:OrchardChapterScope,
    session:unknown,wanted:Step,seat?:Seat):boolean{
  const pin=active.get(root);
  return pin?.db===db&&pin.scope===scope&&pin.session===session&&pin.step===wanted&&
    (seat===undefined||(pin.seat.actorId===seat.actorId&&pin.seat.visit===seat.visit))&&ownNativePhase(db,true);
}
type ChapterSource<S>=Readonly<{
  db:SqlConnection;scope:OrchardChapterScope;
  opened(phase:Phase):boolean;
  current(s:S,phase:Phase):Seat|null;
  captureFoot(s:S,a:Seat,step:Step):FootPin<S>|null;
  frame():number;
  survey(s:S,root:OrchardChapterRoot,side:'west'|'east'):OrchardChapterSurvey|null;
  ownJ(s:S,root:OrchardChapterRoot,request?:string):OrchardChapterJ|null;
  unpaid(s:S,root:OrchardChapterRoot,a:Seat,request:string):boolean;
  ownMills(s:S,root:OrchardChapterRoot,j:string):OrchardChapterMills|null;
  /** Only the explicitly selected local K edition's own live read root. */
  ownsLocalKReadRoot?(s:S,root:object,a:Seat):boolean;
}>;
type Source<S>=ChapterSource<S>&Readonly<{
  origin(s:S,root:OrchardChapterRoot,step:Step):OrchardChapterArrival|null;
}>;
export type OrchardOwnLocalArrival=Readonly<{
  actorId:string;visit:typeof ORCHARD_OWN_LOCAL_VISIT;request:string;frame:number;
}>;
/** The private runtime supplies this from the selected original native file
 * and the actual committed personal G landing. Not a browser/session input. */
export type OrchardOwnLocalChapterSelection<S>=OrchardOwnLocalWorkSelection&Readonly<{
  origin(s:S,root:OrchardChapterRoot,step:Step):OrchardOwnLocalArrival|null;
}>;
export type OrchardOwnLocalChapterColdProof=Readonly<{
  db:SqlConnection;scope:OrchardChapterScope;ownerId:string;
  /** Null only for the positively known not-yet-occupied local file. */
  arrival:OrchardOwnLocalArrival|null;
  /** The single selected runtime still owns the verified closed checkpoint. */
  current():boolean;
}>;
type LocalSource<S>=Omit<ChapterSource<S>,'current'>&Required<Pick<ChapterSource<S>,'ownsLocalKReadRoot'>>&
  Readonly<{current(s:S,phase:Phase):TrustedDawnCreekSeat|null}>;
type BoundLocal<S>=OrchardOwnLocalChapterSelection<S>&Readonly<{proof:ReturnType<typeof bindOrchardOwnLocalWorkRoot>}>;
type OldOriginProof=readonly [number,string];
type OwnLocalOriginProof=readonly ['own-local-g',string,number];
type OriginProof=OldOriginProof|OwnLocalOriginProof;
type SurveyProof=readonly ['west'|'east',string,string,number,number,string,string,number,number,number,number,number];
type JProof=readonly [string,string,number,string,...OrchardChapterJ['stock']];
type MillsProof=readonly ['west'|'east',string,string,string,number,number,number,number];
type Proof=OriginProof|SurveyProof|JProof|MillsProof;
type Event=Readonly<{step:Step;revision:number;request:string;frame:number;proof:Proof}>;
// Fresh dedicated chapter files only. Refiling an unpaid, released J
// appends a revision of step 3. Old request numbers remain receipts.
const legacyTable='r2_orchard_own_first_chapter_v2';
const ownLocalTable='r2_orchard_own_local_first_chapter_v1';
const chapterDdl=(table:string)=>'CREATE TABLE '+table+' ('+
  'installation TEXT NOT NULL, save TEXT NOT NULL, epoch TEXT NOT NULL, content TEXT NOT NULL, room TEXT NOT NULL,'+
  'map TEXT NOT NULL, fields TEXT NOT NULL, mills TEXT NOT NULL, actor TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit>=2),'+
  'step INTEGER NOT NULL CHECK(step BETWEEN 1 AND 4), revision INTEGER NOT NULL CHECK(revision=0 OR (step=3 AND revision>0)),'+
  'request TEXT NOT NULL, frame INTEGER NOT NULL CHECK(frame>=0), proof TEXT NOT NULL,'+
  'PRIMARY KEY(installation,save,epoch,content,room,map,fields,mills,actor,visit,step,revision)) STRICT, WITHOUT ROWID';
const prefix='installation=? AND save=? AND epoch=? AND content=? AND room=? AND map=? AND fields=? AND mills=? AND actor=?';
const mounts='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?';
const js=(x:unknown)=>JSON.stringify(x);
const valid=(x:unknown):x is string=>typeof x==='string'&&x.length>=1&&x.length<=128&&
  /^[A-Za-z0-9]/.test(x)&&!/[^A-Za-z0-9._:@-]/.test(x);
const int=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const finitePositive=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const side=(x:unknown):x is 'west'|'east'=>x==='west'||x==='east';
const step=(x:unknown):x is Step=>x===1||x===2||x===3||x===4;
const hash=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const same=(a:Seat|null,b:Seat)=>a?.actorId===b.actorId&&a.visit===b.visit;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
function grain(x:unknown,visit:number):boolean{
  if(typeof x!=='string'||x.length>512)return false;
  const a=JSON.parse(x) as unknown;
  return Array.isArray(a)&&a.length===5&&int(a[0],3)&&(a[1]===1||a[1]===2)&&valid(a[2])&&
    int(a[3],1)&&a[3]<a[0]&&a[4]===visit&&js(a)===x;
}
function unpack(v:unknown,k:Step,visit:number,frame:number,ownLocal:boolean):Proof {
  if(typeof v!=='string'||v.length>4096)throw Error('Malformed original Orchard milestone');
  const b=JSON.parse(v) as unknown;
  if(!Array.isArray(b)||js(b)!==v)throw Error('Noncanonical original Orchard milestone');
  switch(k){
    case 1:
      if(ownLocal){
        if(visit===ORCHARD_OWN_LOCAL_VISIT&&b.length===3&&b[0]==='own-local-g'&&
           valid(b[1])&&int(b[2])&&b[2]<=frame)return b as unknown as OwnLocalOriginProof;
      }else if(b.length===2&&int(b[0],1)&&valid(b[1]))return b as unknown as OldOriginProof;
      break;
    case 2:
      if(b.length===12&&side(b[0])&&valid(b[1])&&valid(b[2])&&b[1]!==b[2]&&
         int(b[3])&&int(b[4])&&valid(b[5])&&valid(b[6])&&b[5]!==b[6]&&int(b[7])&&int(b[8])&&b[7]!==b[8]&&
         Math.max(b[3],b[4])<=Math.min(b[7],b[8])&&Math.max(b[7],b[8])<=frame&&int(b[9])&&
         finitePositive(b[10])&&finitePositive(b[11])&&b[10]!==b[11])return b as unknown as SurveyProof;
      break;
    case 3: {
      const lots=b.slice(4);
      if(b.length===9&&valid(b[0])&&valid(b[1])&&int(b[2])&&b[2]<=frame&&hash(b[3])&&
         lots.every(x=>grain(x,visit))&&new Set(lots).size===5)return b as unknown as JProof;
      break;
    }
    case 4:
      if(b.length===8&&side(b[0])&&valid(b[1])&&valid(b[2])&&valid(b[3])&&b[2]!==b[3]&&int(b[4])&&int(b[5])&&
         b[4]!==b[5]&&Math.max(b[4],b[5])<=frame&&int(b[6],1)&&int(b[7],1))return b as unknown as MillsProof;
      break;
  }
  throw Error('Unconfirmed original Orchard milestone evidence');
}

export function bindOrchardPersonalFirstChapter<S>(source:Source<S>){
  return bindChapter(source,(s,root,step)=>source.origin(s,root,step),null).original;
}

export function bindOrchardOwnLocalFirstChapter<S>(source:LocalSource<S>,choice:OrchardOwnLocalChapterSelection<S>){
  if(choice?.edition!==ORCHARD_OWN_LOCAL_EDITION||!valid(choice.ownerId)||
     typeof choice.current!=='function'||typeof choice.origin!=='function'||
     typeof source.ownsLocalKReadRoot!=='function'||source.scope.contentRevision!==R2_REGION_CONTENT_REVISION)
    throw Error('No selected original own local Orchard chapter source');
  const {scope,db}=source;
  const nativeWorld=choice.nativeWorld;
  const selected=bindOrchardOwnLocalWorkRoot(db,scope.installation,scope.roomId,choice,scope,nativeWorld);
  const local=Object.freeze({...choice,proof:selected});
  const bound=Object.freeze({...source,frame:()=>nativeWorld.frame,
    current(s:S,p:Phase){const a=source.current(s,p);return selected.accepts(a)?a:null;}});
  const {original,reopened}=bindChapter(bound,null,local);
  return Object.freeze({...original,...reopened});
}

function bindChapter<S>(source:ChapterSource<S>,oldOrigin:Source<S>['origin']|null,
    local:BoundLocal<S>|null){
  const {db,scope}=source,table=local===null?legacyTable:ownLocalTable,ddl=chapterDdl(table);
  const scopeKey=[scope.installation,scope.worldSaveId,scope.saveEpoch,scope.contentRevision,scope.roomId,
    scope.mapVersion,scope.fields,scope.mills];
  if(scope.worldNamespace!=='storybook-r2'||scope.mapVersion!==ORCHARD_MAP||scope.fields!==ORCHARD_FIELDS||
     scope.mills!==ORCHARD_MILL_RACES||!scopeKey.every(valid))throw Error('Wrong original Orchard chapter scope');
  let schemaPin:number|undefined,busy=false;
  const ownNative=(active:boolean)=>ownNativePhase(db,active);
  const phase=(p:Phase)=>db.nativeTransactionStatusSupported===true&&ownNative(p==='active')&&
    (local===null||local.proof.current(p))&&source.opened(p)&&
    (local===null||local.proof.current(p))&&ownNative(p==='active');
  function currentSeat(s:S,p:Phase){
    const a=source.current(s,p);
    return local===null||(a?.actorId===local.ownerId&&a.visit===ORCHARD_OWN_LOCAL_VISIT)?a:null;
  }
  function nativeSchema(){
    if(db.get('SELECT 1 FROM temp.sqlite_schema WHERE '+mounts+' LIMIT 1',[table,table])!==undefined||
       (local!==null&&db.get('SELECT 1 FROM main.sqlite_schema WHERE '+mounts+' LIMIT 1',[legacyTable,legacyTable])!==undefined))
      return undefined;
    const rows=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+mounts+' LIMIT 2',[table,table]);
    const t=rows[0];
    return rows.length===1&&t?.name===table&&t.tbl_name===table&&t.type==='table'&&t.sql===ddl&&int(t.rootpage,1)?t.rootpage:undefined;
  }
  function ready(p:Phase){return phase(p)&&schemaPin!==undefined&&nativeSchema()===schemaPin&&phase(p);}
  function install(){
    const fresh=()=>local===null?phase('active'):db.nativeTransactionStatusSupported===true&&
      ownNative(true)&&local.proof.installing('active')&&source.opened('active')&&local.proof.installing('active')&&ownNative(true);
    if(!fresh()||schemaPin!==undefined)throw Error('No original Orchard chapter installation root');
    db.exec(ddl.replace('CREATE TABLE ','CREATE TABLE main.'));
    schemaPin=nativeSchema();
    if(local===null?!ready('active'):!fresh()||schemaPin===undefined||nativeSchema()!==schemaPin||!fresh())
      throw Error('Original Orchard chapter installation unavailable');
  }

  function localProof(o:OrchardOwnLocalArrival|null,a:Seat,frame:number):OwnLocalOriginProof|null{
    if(local===null||a.actorId!==local.ownerId||a.visit!==ORCHARD_OWN_LOCAL_VISIT||
       !o||!same(o,a)||!valid(o.request)||!int(o.frame)||o.frame>frame)return null;
    return ['own-local-g',o.request,o.frame];
  }

  /** Reattach the already-created journal only during a positively proven
   * native checkpoint reopen. Inspect every revision; no CREATE, migration,
   * retiming G, old visit import or synthetic progress occurs here. */
  function bindCold(p:OrchardOwnLocalChapterColdProof){
    if(local===null||busy||schemaPin!==undefined||p.db!==db||p.scope!==scope||
       p.ownerId!==local.ownerId||!hasOriginalNodeSqliteAdapter(db))return false;
    busy=true;
    try{
      const proof=()=>local.proof.cold({db,installation:scope.installation,room:scope.roomId,
        ownerId:local.ownerId,current:p.current.bind(p)});
      const current=()=>db.nativeTransactionStatusSupported===true&&ownNative(false)&&proof()&&
        source.opened('idle')&&proof()&&ownNative(false);
      if(!current()||db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive')return false;
      const mounted=db.all('PRAGMA database_list',[]);
      if(mounted.some(r=>r.name!=='main'&&r.name!=='temp')||
         mounted.filter(r=>r.name==='main'&&typeof r.file==='string'&&r.file.length>0).length!==1||
         db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)return false;
      const stamp=viewReadStamp(),root=nativeSchema(),frame=source.frame();
      if(stamp===null||root===undefined||!int(frame))return false;
      const a=Object.freeze({actorId:local.ownerId,visit:ORCHARD_OWN_LOCAL_VISIT});
      const arrival=p.arrival===null?null:localProof(p.arrival,a,frame);
      if(p.arrival!==null&&arrival===null)return false;
      const rows=db.all('SELECT installation,save,epoch,content,room,map,fields,mills,actor,visit,'+
        'step,revision,request,frame,proof FROM main.'+table+' ORDER BY step,revision',[]);
      let stage=0,previousFrame=-1,gateFrame=-1,revision=-1,latestJ:JProof|null=null;
      const requests=new Set<string>(),jRequests=new Set<string>();
      for(const row of rows){
        const keys=[row.installation,row.save,row.epoch,row.content,row.room,row.map,row.fields,row.mills];
        if(keys.some((v,i)=>v!==scopeKey[i])||row.actor!==a.actorId||row.visit!==a.visit||
           !step(row.step)||!int(row.revision)||!int(row.frame)||row.frame<previousFrame||row.frame>frame||
           !valid(row.request)||requests.has(row.request)||
           (row.step===3&&stage===3?row.revision!==revision+1:row.step!==stage+1||row.revision!==0))return false;
        const f=unpack(row.proof,row.step,a.visit,row.frame,true);
        if(row.step===1){
          if(arrival===null||js(f)!==js(arrival))return false;
          gateFrame=row.frame;
        }else if(row.step===2){
          const q=f as SurveyProof;
          if(Math.min(q[3],q[4])<gateFrame)return false;
        }else if(row.step===3){
          const j=f as JProof;
          if(j[2]<gateFrame||jRequests.has(j[0])||latestJ!==null&&
             (j[2]<latestJ[2]||j[1]!==latestJ[1]||js(j.slice(3))!==js(latestJ.slice(3))))return false;
          jRequests.add(j[0]);latestJ=j;
        }else{
          const paid=f as MillsProof;
          if(latestJ===null||paid[1]!==latestJ[0]||Math.min(paid[4],paid[5])<latestJ[2])return false;
        }
        requests.add(row.request);stage=row.step;revision=row.revision;previousFrame=row.frame;
      }
      if(!current()||js(p.arrival===null?null:localProof(p.arrival,a,frame))!==js(arrival)||
         viewReadStamp()!==stamp||nativeSchema()!==root||!ownNative(false))return false;
      schemaPin=root;
      return true;
    }catch{return false;}
    finally{busy=false;}
  }
  function events(a:Seat):readonly Event[]{
    // Keep a four-step view even after repeated explicit cancellations.
    const who=[...scopeKey,a.actorId,a.visit];
    const rows=db.all('SELECT step,revision,request,frame,proof FROM main.'+table+' WHERE '+prefix+
      ' AND visit=? AND (step<>3 OR revision=(SELECT MAX(revision) FROM main.'+table+' WHERE '+prefix+
      ' AND visit=? AND step=3)) ORDER BY step LIMIT 5',[...who,...who]);
    if(rows.length>4)throw Error('Ambiguous Orchard chapter state');
    const out:Event[]=[];
    let frame=-1;const requests=new Set<string>();
    for(const row of rows){
      if(!step(row.step)||row.step!==out.length+1||!int(row.revision)||(row.step!==3&&row.revision!==0)||
         !valid(row.request)||requests.has(row.request)||
         !int(row.frame)||row.frame<frame||row.frame>source.frame())throw Error('Unconfirmed Orchard chapter order');
      const proof=unpack(row.proof,row.step,a.visit,row.frame,local!==null);
      if(row.step===4&&((proof as MillsProof)[1]!==((out[2]?.proof as JProof|undefined)?.[0])||
         Math.min((proof as MillsProof)[4],(proof as MillsProof)[5])<Number((out[2]?.proof as JProof|undefined)?.[2])))
        throw Error('Orchard production did not come from its own J reservation');
      requests.add(row.request);frame=row.frame;
      out.push({step:row.step,revision:row.revision,request:row.request,frame:row.frame,proof});
    }
    return out;
  }
  function running(s:S,a:Seat,p:Phase){return same(currentSeat(s,p),a)&&phase(p);}
  function previousBest(a:Seat){
    if(local!==null)return null; // this selected file has one local visit, no imported history
    const prev=db.get('SELECT visit,step FROM main.'+table+' WHERE '+prefix+
      ' AND visit<? ORDER BY step DESC,visit DESC LIMIT 1',[...scopeKey,a.actorId,a.visit]);
    if(prev===undefined)return null;
    if(!int(prev.visit,2)||prev.visit>=a.visit||!step(prev.step))throw Error('Unconfirmed earlier Orchard history');
    const known=events({actorId:a.actorId,visit:prev.visit});
    if(known.length!==prev.step)throw Error('Incomplete earlier Orchard receipt');
    return Object.freeze({visit:prev.visit,completed:Object.freeze(known.map(e=>ORCHARD_PERSONAL_FIRST_MILESTONES[e.step-1]))});
  }
  // The current visit and the earlier best are two reads of one original
  // journal. Neither an intervening native change nor a later trusted
  // ownership callback may turn the earlier answer into a current receipt.
  function viewReadStamp():string|null{
    if(!ownNative(false))return null;
    const frame=source.frame(),data=db.get('PRAGMA main.data_version',[])?.data_version,
      schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
      changes=db.get('SELECT total_changes() AS n',[])?.n;
    return int(frame)&&int(data)&&int(schema)&&int(changes)&&ownNative(false)?
      js([frame,data,schema,changes]):null;
  }
  function view(s:S,a:Seat,history:readonly Event[]){
    // All three callers already have their respective original read or
    // post-commit proof. Re-read it under this single native display stamp.
    const before=viewReadStamp();
    if(before===null||js(events(a))!==js(history))return deny('personal-orchard-unavailable');
    const former=previousBest(a),completed=Object.freeze(history.map(e=>ORCHARD_PERSONAL_FIRST_MILESTONES[e.step-1]));
    return ready('idle')&&running(s,a,'idle')&&nativeSchema()===schemaPin&&viewReadStamp()===before?
      Object.freeze({status:'own-orchard-first-milestones' as const,visit:a.visit,
        completed:former!==null&&former.completed.length>completed.length?former.completed:completed,
        thisVisit:completed,earlierOwnBest:former,nextThisVisit:ORCHARD_PERSONAL_FIRST_MILESTONES[history.length]??null,
        chapterComplete:false as const,publicEntry:false as const}):deny('personal-orchard-unavailable');
  }
  function currentOrigin(s:S,a:Seat,root:OrchardChapterRoot,k:Step):OriginProof|null{
    if(local!==null)return localProof(local.origin(s,root,k),a,source.frame());
    const o=oldOrigin?.(s,root,k);
    return o&&same(o,a)&&int(o.westId,1)&&valid(o.request)?[o.westId,o.request]:null;
  }
  const jProof=(j:OrchardChapterJ):JProof=>[j.request,j.firstPickupRequest,j.frame,j.bagBefore,...j.stock];
  function sameUnpaidLoad(s:S,a:Seat,root:OrchardChapterRoot,prior:Event,next:OrchardChapterJ){
    const proof=prior.proof as JProof;
    if(prior.step!==3||proof[0]===next.request||proof[1]!==next.firstPickupRequest||
       proof[3]!==next.bagBefore||js(proof.slice(4))!==js(next.stock))return false;
    const old=source.ownJ(s,root,proof[0]);
    return old!==null&&same(old,a)&&js(jProof(old))===js(proof)&&int(old.releaseFrame,prior.frame)&&
      old.releaseFrame<=next.frame&&source.unpaid(s,root,a,old.request);
  }
  function facts(s:S,a:Seat,k:Step,loc:Place,root:OrchardChapterRoot,previous:readonly Event[],frame:number):Proof|null{
    const o=currentOrigin(s,a,root,k);
    if(o===null||(k!==1&&js(o)!==js(previous[0]?.proof)))return null;
    if(k===1)return o;
    if(k===2){
      if(!side(loc))return null;
      const q=source.survey(s,root,loc);
      if(!q||!same(q,a)||Math.min(q.dryFrame,q.floodFrame)<previous[0].frame)return null;
      return [loc,q.dry,q.flood,q.dryFrame,q.floodFrame,q.west,q.east,q.westFrame,q.eastFrame,q.day,q.westBraking,q.eastBraking];
    }
    if(k===3){
      const j=source.ownJ(s,root);
      if(!j||!same(j,a)||j.releaseFrame!==null||j.frame<previous[0].frame||
         (previous[2]&&!sameUnpaidLoad(s,a,root,previous[2],j)))return null;
      return jProof(j);
    }
    if(!side(loc))return null;
    const j=previous[2]?.proof as JProof|undefined;
    if(!j)return null;
    const m=source.ownMills(s,root,j[0]);
    if(!m||!same(m,a)||m.j!==j[0]||m.jFrame!==j[2]||m.jBefore!==j[3]||js(m.jStock)!==js(j.slice(4))||
       Math.min(m.westFrame,m.eastFrame)<j[2]||Math.max(m.westFrame,m.eastFrame)>frame)return null;
    return [loc,m.j,m.west,m.east,m.westFrame,m.eastFrame,m.westWork,m.eastWork];
  }
  function record(s:S,request:unknown,k:Step){
    if(busy||!valid(request))return deny('bad-personal-orchard-request');
    busy=true;
    try{
      if(!ready('idle'))return deny('personal-orchard-unavailable');
      const a=currentSeat(s,'idle');
      if(!a||!valid(a.actorId)||!int(a.visit,2)||!running(s,a,'idle'))return deny('no-current-own-orchard-visit');
      const before=events(a);
      const previous=db.all('SELECT step,visit FROM main.'+table+' WHERE '+prefix+' AND request=? LIMIT 2',
        [...scopeKey,a.actorId,request]);
      if(previous.length)return previous.length===1&&previous[0]?.step===k&&previous[0].visit===a.visit&&
        ready('idle')&&running(s,a,'idle')?view(s,a,before):deny('personal-orchard-request-conflict');
      const refiling=k===3&&before.length===3;
      if(!refiling&&before.length!==k-1)return deny('finish-own-prior-orchard-step');
      const revision=refiling?before[2].revision+1:0;
      if(!int(revision))return deny('personal-orchard-unavailable');
      const foot=source.captureFoot(s,a,k),frame=source.frame();
      if(foot===null||!int(frame)||!ready('idle')||!running(s,a,'idle')||!foot.still(s,a,'idle'))
        return deny('need-current-original-orchard-foot');
      const loc=foot.place;
      const expected=db.transaction(()=>{
        if(!ready('active')||!running(s,a,'active')||js(events(a))!==js(before)||
           source.frame()!==frame||db.get('SELECT 1 FROM main.'+table+' WHERE '+prefix+' AND request=? LIMIT 1',
             [...scopeKey,a.actorId,request])!==undefined||!foot.still(s,a,'active'))return null;
        const root=Object.freeze({[mark]:true as const});
        active.set(root,{db,scope,session:s,seat:a,step:k});
        try {
          const proof=facts(s,a,k,loc,root,before,frame);
          if(proof===null)return null;
          const packed=js(proof),wanted=[...before.slice(0,k-1),{step:k,revision,request,frame,proof}];
          unpack(packed,k,a.visit,frame,local!==null);
          // Complete every external/provenance check before comparing the
          // original exact world and seat pin. Only native SQL follows it.
          if(!ready('active')||!running(s,a,'active')||source.frame()!==frame||!foot.still(s,a,'active')||!ownNative(true))return null;
          const inserted=db.run('INSERT INTO main.'+table+' VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [...scopeKey,a.actorId,a.visit,k,revision,request,frame,packed]).changes;
          // Reread the genuine origin/work inside the same outer root. No
          // authority, source or actor callback follows the final pure seal.
          if(inserted!==1||js(events(a))!==js(wanted)||
             js(facts(s,a,k,loc,root,before,frame))!==packed||
             !ready('active')||!running(s,a,'active')||source.frame()!==frame||
             !foot.still(s,a,'active')||!ownNative(true))throw Error('Original Orchard milestone must roll back');
          return wanted;
        }finally{active.delete(root);}
      });
      return expected!==null&&ready('idle')&&running(s,a,'idle')&&js(events(a))===js(expected)&&
        ready('idle')&&running(s,a,'idle')?view(s,a,expected):deny('personal-orchard-needs-original-evidence');
    }catch{return deny('personal-orchard-recheck-own-request');}
    finally{busy=false;}
  }
  // A real G stamp can be filed after the player already read one of the
  // terraces. The narrow original reader may let this same actor actually
  // revisit that sign, not relabel the earlier ticket or reserve mill work.
  function pinLateGateSurvey(s:S,a:Seat){
    try {
      if(busy||!valid(a.actorId)||!int(a.visit,2)||!ready('idle')||!running(s,a,'idle'))return null;
      const known=events(a),g=known[0],frame=source.frame(),bytes=js(known);
      if(known.length!==1||g?.step!==1||!int(frame)||g.frame>frame)return null;
      const still=(p:Phase)=>{
        try{
          return !busy&&ready(p)&&running(s,a,p)&&source.frame()===frame&&
            js(events(a))===bytes&&source.frame()===frame&&db.isTransactionActive?.()===(p==='active');
        }catch{return false;}
      };
      return still('idle')?Object.freeze({actorId:a.actorId,visit:a.visit,gateFrame:g.frame,still}):null;
    }catch{return null;}
  }
  /** The combined fresh edition compares the active original J and both
   * paid scale records with this same visit's latest filed steps 3 and 4.
   * Read only in K's own active root; a historical completion is not cargo. */
  function ownsLocalKCompletion(s:S,root:object,j:OrchardChapterJ,m:OrchardChapterMills){
    try{
      const current=()=>!busy&&ready('active')&&running(s,j,'active')&&
        source.ownsLocalKReadRoot?.(s,root,j)===true&&ownNative(true);
      if(j.releaseFrame!==null||!valid(j.actorId)||!int(j.visit,2)||!same(m,j)||
         m.j!==j.request||m.jFrame!==j.frame||m.jBefore!==j.bagBefore||js(m.jStock)!==js(j.stock)||!current())return false;
      const history=events(j),load=history[2],filed=history[3];
      if(history.length!==4||load?.step!==3||filed?.step!==4||js(load.proof)!==js(jProof(j)))return false;
      const paid=[m.j,m.west,m.east,m.westFrame,m.eastFrame,m.westWork,m.eastWork];
      return js((filed.proof as MillsProof).slice(1))===js(paid)&&current()&&
        js(events(j))===js(history)&&ownNative(true);
    }catch{return false;}
  }
  /** Only new paid work, inside the original mill transaction. Receipt
   * reads and publication recovery must not depend on a live J or chapter. */
  function allowsOriginalPayment(s:S,j:OrchardChapterJ){
    try{
      if(busy||j.releaseFrame!==null||!ready('active')||!running(s,j,'active'))return false;
      const history=events(j),load=history[2];
      return history.length===3&&load?.step===3&&js(load.proof)===js(jProof(j))&&
        ready('active')&&running(s,j,'active');
    }catch{return false;}
  }
  /** Selected #845 only: pin this actor's finished first three milestones
   * and real current second-wheel work foot. Neither the mark nor the crop
   * count grants stock, a J row, shaft power or the ability to leave. */
  function pinOwnSecondMillAction(s:S,wheel:'west'|'east',chapterRequest:string){
    try{
      if(busy||!valid(chapterRequest)||!ready('idle'))return null;
      const a=currentSeat(s,'idle');
      if(!a||!valid(a.actorId)||!int(a.visit,2)||!running(s,a,'idle'))return null;
      const start=events(a),load=start[2],foot=source.captureFoot(s,a,4),frame=source.frame();
      if(start.length!==3||load?.step!==3||!foot||foot.place!==wheel||!int(frame))return null;
      const j=(load.proof as JProof)[0],prior=js(start);
      if(!valid(j)||j===chapterRequest)return null;
      const bodyCurrent=()=>ready('idle')&&running(s,a,'idle')&&source.frame()===frame&&foot.still(s,a,'idle');
      const current=()=>!busy&&bodyCurrent()&&js(events(a))===prior&&
        db.get('SELECT 1 FROM main.'+table+' WHERE '+prefix+' AND request=? LIMIT 1',
          [...scopeKey,a.actorId,chapterRequest])===undefined&&bodyCurrent();
      // Phase-aware last native check for the original grind transaction:
      // no authority call follows this body/room/pose pin.
      const nativeDuringDebit=()=>source.frame()===frame&&foot.still(s,a,'active')&&
        ownNative(true);
      return current()?Object.freeze({actorId:a.actorId,visit:a.visit,wheel,frame,j,current,bodyCurrent,nativeDuringDebit}):null;
    }catch{return null;}
  }
  /** Compare only named already-owned references for the selected local-K
   * display. This is not a discovery port, chapter root or payment proof. */
  function compareOwnLocalKDisplayRefs(s:S,refs:Readonly<{j?:string;west?:string;east?:string;jFrame?:number;jStock?:readonly string[];westFrame?:number;eastFrame?:number}>){
    try{
      if(!source.ownsLocalKReadRoot||busy||!ready('idle')||
         [refs.j,refs.west,refs.east].some(r=>r!==undefined&&!valid(r))||
         [refs.jFrame,refs.westFrame,refs.eastFrame].some(t=>t!==undefined&&!int(t))||
         (refs.jStock!==undefined&&(refs.jStock.length!==5||refs.jStock.some(g=>typeof g!=='string'||g.length>512))))return null;
      const a=currentSeat(s,'idle');
      if(!a||!valid(a.actorId)||!int(a.visit,2)||!running(s,a,'idle'))return null;
      const own=Object.freeze({actorId:a.actorId,visit:a.visit}),before=viewReadStamp();
      if(before===null)return null;
      const history=events(own),load=history[2],filed=history[3];
      const j=load?.step===3?load.proof as JProof:null;
      const mills=filed?.step===4?filed.proof as MillsProof:null;
      const matchesJ=refs.j!==undefined&&refs.jFrame!==undefined&&refs.jStock!==undefined&&j!==null&&
        j[0]===refs.j&&j[2]===refs.jFrame&&js(j.slice(4))===js(refs.jStock);
      const matchesMills=matchesJ&&refs.west!==undefined&&refs.east!==undefined&&
        refs.westFrame!==undefined&&refs.eastFrame!==undefined&&mills!==null&&
        mills[1]===refs.j&&mills[2]===refs.west&&mills[3]===refs.east&&
        mills[4]===refs.westFrame&&mills[5]===refs.eastFrame;
      if(!ready('idle')||!running(s,own,'idle')||nativeSchema()!==schemaPin||viewReadStamp()!==before)return null;
      return Object.freeze({visit:own.visit,steps:history.length,
        j:refs.j===undefined?'not-provided' as const:refs.jFrame===undefined||refs.jStock===undefined?'unknown' as const:
          matchesJ?'matched-current-filed' as const:'not-current-filed' as const,
        pair:refs.j===undefined||refs.west===undefined||refs.east===undefined?'not-provided' as const:
          refs.jFrame===undefined||refs.jStock===undefined||refs.westFrame===undefined||refs.eastFrame===undefined?'unknown' as const:
            matchesMills?'matched-current-filed' as const:'not-current-filed' as const});
    }catch{return null;}
  }
  /** Lookup never calls record(). Released step-3 revisions remain only
   * original history, not the current load and not authority to mill. */
  function readOwnLocalRequest(s:S,request:unknown,k:Step){
    if(local===null||busy||!valid(request)||!step(k))return null;
    busy=true;
    try{
      if(!ready('idle'))return null;
      const a=currentSeat(s,'idle');
      if(!a||!running(s,a,'idle'))return null;
      const before=viewReadStamp();
      if(before===null)return null;
      const found=db.all('SELECT step,revision,request,frame,proof FROM main.'+table+' WHERE '+prefix+
        ' AND visit=? AND request=? LIMIT 2',[...scopeKey,a.actorId,a.visit,request]),row=found[0];
      if(found.length!==1||row.step!==k||row.request!==request||!int(row.revision)||(k!==3&&row.revision!==0)||
         !int(row.frame)||row.frame>source.frame())return null;
      const proof=unpack(row.proof,k,a.visit,row.frame,true);
      const newest=events(a)[k-1];
      if(!newest||newest.step!==k)return null;
      const isNewest=newest.request===request&&newest.revision===row.revision&&
        newest.frame===row.frame&&js(proof)===js(newest.proof);
      if(!isNewest&&(k!==3||newest.revision<=row.revision))return null;
      const state=isNewest?'filed-current' as const:'filed-history' as const;
      return ready('idle')&&running(s,a,'idle')&&viewReadStamp()===before?
        Object.freeze({status:'own-local-orchard-filed-request' as const,request,step:k,visit:a.visit,frame:row.frame,state}):null;
    }catch{return null;}
    finally{busy=false;}
  }
  const original=Object.freeze({
    install,pinLateGateSurvey,pinOwnSecondMillAction,allowsOriginalPayment,ownsLocalKCompletion,compareOwnLocalKDisplayRefs,
    registered:()=>ready('idle')?ORCHARD_PERSONAL_FIRST_MILESTONES:Object.freeze([]),
    actions:Object.freeze({
      readOwn(s:S){
        try{
          if(busy||!ready('idle'))return deny('personal-orchard-unavailable');
          const a=currentSeat(s,'idle');
          if(!a||!valid(a.actorId)||!int(a.visit,2))return deny('no-current-own-orchard-visit');
          const r=events(a);
          return ready('idle')&&running(s,a,'idle')?view(s,a,r):deny('personal-orchard-unavailable');
        }catch{return deny('personal-orchard-unavailable');}
      },
      arrive:(s:S,request:string)=>record(s,request,1),
      registerSurvey:(s:S,request:string)=>record(s,request,2),
      registerOwnLoads:(s:S,request:string)=>record(s,request,3),
      witnessOwnMills:(s:S,request:string)=>record(s,request,4),
    }),
  });
  return Object.freeze({original,reopened:Object.freeze({bindCold,readOwnLocalRequest})});
}
