import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { R2_BIRTH_LOOK_RULE, type R2BirthPalette } from '../server/src/npc/r2_birth_appearance.ts';
import { type R2AppearanceManifest, type R2PartReview, type R2RigReview } from '../server/src/npc/r2_appearance_projection.ts';
import { type BedRef, type BreedWorldPort } from '../server/src/npc/npc_breed.ts';
import { installR2FamilyBirthFixture, reopenR2FamilyBirthFixture, type R2FamilyBirthScope } from '../server/src/npc/r2_family_birth_preview.ts';

// Explicitly synthetic application catalogue, NOT accepted release art.
const ref={id:'synthetic-birth-783',version:'test1'};
const anchors={body:['foot.center'],skin:['foot.center'],head:['neck','head.center'],hair:['hairline'],
  eyes:['eye.left','eye.right'],brows:['eye.left','eye.right'],nose:['head.center'],mouth:['mouth'],
  outfit:['wardrobe.chest','wardrobe.waist'],hand:['grip.right']} as const;
const neutral={body:'neutral.body',skin:'neutral.skin',head:'neutral.head',hair:'neutral.hair',
  eyes:'neutral.eyes',brows:'neutral.brows',nose:'neutral.nose',mouth:'neutral.mouth',outfit:'neutral.outfit'} as const;
const rig:R2RigReview={id:'synthetic-child',stage:'CHILD',anchors,neutral};
const parts=['body','skin','head','hair','eyes','brows','nose','mouth'] as const;
const map=(slot:keyof typeof neutral,family:string):R2PartReview=>
  ({stage:'CHILD',rigId:rig.id,slot,family,visualKey:rig.id+'.'+family,anchors:anchors[slot]});
const allowed={body:['body.a','body.b'],skin:['skin.a','skin.b'],head:['head.a','head.b'],hair:['hair.a','hair.b'],
  eyes:['eyes.a','eyes.b'],brows:['brows.a','brows.b'],nose:['nose.a','nose.b'],mouth:['mouth.a','mouth.b']} as const;
const manifest:R2AppearanceManifest={...ref,rigs:[rig],neutralRig:{CHILD:rig.id},
  parts:[...Object.keys(neutral).map(k=>k as keyof typeof neutral).map(k=>map(k,neutral[k])),
    ...parts.flatMap(k=>allowed[k].map(family=>map(k,family)))],portraits:[]};
const palette:R2BirthPalette={manifest:ref,ruleVersion:R2_BIRTH_LOOK_RULE,allowed};
const catalogue={mode:'synthetic-teaching-catalogue' as const,manifest,palette};
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const parentIds=['reed','alder'] as const;
function scope(file:string):R2FamilyBirthScope {
  return {mode:'in-process-r2-family-birth-fixture@1',exactDisposablePath:file,worldSaveId:'family-783',
    saveEpoch:'first',parents:parentIds};
}
function open(path:string,readOnly=false) {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const lib=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(name:string,o:{readOnly:boolean})=>Native};
  return nodeSqliteConnection(new lib.DatabaseSync(path,{readOnly}));
}
function fixture(run:(d:SqlConnection, file:string, close:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'dot-family-783-')), file=join(dir,'fresh-family.sqlite');
  const conn=open(file);
  let closed=false;
  const close=()=>{if(!closed){closed=true;conn.close();}};
  try {run(conn,file,close);} finally {close();unlinkSync(file);rmdirSync(dir);}
}
function bedWorld() {
  const bed:BedRef={homeRoomId:'fictional-private-cottage',bedKey:'teaching-bed'};
  let taken=false,reservations=0,releases=0;
  const port:BreedWorldPort={
    findFreeBed:()=>taken?null:bed,
    reserveBed(b){if(taken||b!==bed)return false; taken=true;reservations++;return true;},
    releaseBed(b){if(b===bed&&taken){taken=false;releases++;}},
    isHealthy:()=>true,isInCombat:()=>false,lastPlayerInteractionMs:()=>null,
  };
  return {port,counts:()=>[taken,reservations,releases]};
}
function shouldReject(fn:()=>unknown) {
  try {fn();} catch {return;}
  throw Error('Foreign or nonfresh family file was accepted');
}
const now=120_000_000;
const rows=(db:SqlConnection)=>({
  npc:db.all('SELECT * FROM main.npcs ORDER BY npc_id',[]),
  stock:db.all('SELECT * FROM main.npc_inventory ORDER BY npc_id, item_id',[]),
});
test('FND783-1 actual staged family birth saves deterministic child families with food and parents; genuine readonly reopen does not reroll',()=>fixture((db,file,close)=>{
  const o=scope(file), bed=bedWorld(), a=installR2FamilyBirthFixture(o,db,catalogue,bed.port);
  const p=a.seats[0]!.seat, q=a.seats[1]!.seat;
  eq(a.readOwn(p),{status:'own-family',children:[]});
  eq(a.readOwn({...p}),deny('foreign-seat'));
  eq(a.attemptBirth(now),{status:'birth-committed'});
  eq(bed.counts(),[true,1,0]);
  const own=a.readOwn(p);
  if(own.status!=='own-family') throw Error('No authorized child record');
  eq(own,a.readOwn(q));
  const child=own.children[0];
  if(!child) throw Error('No actual stored newborn');
  eq([child.stage,child.appearance,child.families.length],['CHILD','synthetic-teaching-selection',8]);
  eq(child.birthReceiptId,'birth-'+child.residentId);
  eq(own.children.length,1);
  ok(child.families.every((f,i)=>allowed[parts[i]!].some(k=>f===k)));
  const committed=rows(db);
  eq(committed.stock,[]);
  eq(committed.npc.length,3);
  ok(committed.npc.some(row=>row.stage==='CHILD' && typeof row.state_json==='string' &&
    row.state_json.includes('r2FixtureBirthLook') && row.state_json.includes(child.residentId)));
  for(const key of ['reed','alder','fictional-private-cottage','genes','equipment','privateSeed']) ok(!JSON.stringify(own).includes(key));
  eq(a.attemptBirth(now),deny('COOLDOWN'));
  eq(rows(db),committed);
  close();
  const reopened=open(file,true);
  try {
    const b=reopenR2FamilyBirthFixture(o,reopened);
    eq(b.readOwn(b.seats[0]!.seat),own);
    eq(b.readOwn(p),deny('foreign-seat'));
    eq(rows(reopened),committed);
    shouldReject(()=>reopenR2FamilyBirthFixture({...o,saveEpoch:'foreign'},reopened));
    shouldReject(()=>reopenR2FamilyBirthFixture({...o,parents:['stranger','alder']},reopened));
  } finally {reopened.close();}
}));

test('FND783-2 incomplete CHILD palette rolls back native food, child, parent and external bed reservation together',()=>fixture((db,file)=>{
  const o=scope(file), bed=bedWorld(), partial={...palette,allowed:{...allowed,eyes:[]}};
  const a=installR2FamilyBirthFixture(o,db,{...catalogue,palette:partial},bed.port);
  const before=rows(db);
  eq(a.attemptBirth(now),deny('family-unavailable'));
  eq(rows(db),before);
  eq(bed.counts(),[false,1,1]);
  eq(a.readOwn(a.seats[0]!.seat),{status:'own-family',children:[]});
}));

test('FND783-3 exact file and no pre-existing tables; independent fresh replay of deterministic facts matches looked-up shell',()=>{
  fixture((db,file)=>{
    const o=scope(file), bed=bedWorld();
    shouldReject(()=>installR2FamilyBirthFixture({...o,exactDisposablePath:file+'.other'},db,catalogue,bed.port));
    eq(db.all('SELECT name FROM sqlite_schema',[]),[]);
    db.exec("CREATE TABLE old_record(value TEXT); INSERT INTO old_record VALUES('untouched')");
    shouldReject(()=>installR2FamilyBirthFixture(o,db,catalogue,bed.port));
    eq(db.all('SELECT value FROM old_record',[]),[{value:'untouched'}]);
  });
  fixture((d1,one)=>fixture((d2,two)=>{
    const a=installR2FamilyBirthFixture(scope(one),d1,catalogue,bedWorld().port);
    const b=installR2FamilyBirthFixture(scope(two),d2,catalogue,bedWorld().port);
    eq(a.attemptBirth(now),{status:'birth-committed'});
    eq(b.attemptBirth(now),{status:'birth-committed'});
    eq(a.readOwn(a.seats[0]!.seat),b.readOwn(b.seats[0]!.seat));
  }));
});
report('WS-FND-783');
