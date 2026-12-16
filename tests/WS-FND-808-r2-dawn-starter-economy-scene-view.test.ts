/** Actual native SQLite, one real WorldSim actor and native CPU Three; no browser/GPU/device. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2StarterForageLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { dawnStarterEconomyVisualOf, installDawnStarterEconomy } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { mountDawnStarterEconomySceneView } from '../client/src/three/r2_dawn_starter_economy_scene_view.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP, buildDawnStarterEconomyScene } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:DAWN_STARTER_ECONOMY_MAP,worldSaveId:'starter-economy-808',saveEpoch:'first'} as const;
const actors=['ren','lin'] as const;
const reader=(path:string)=>({mode:'read-first-tool-foraging@2' as const,exactDisposablePath:path,scope,authorizedActors:actors});
const opts=(path:string)=>({mode:'in-process-r2-dawn-starter-economy@1' as const,
  ledger:{...reader(path),mode:'fresh-first-tool-foraging@2' as const},
  potionProvisions:[{actorId:'ren',jam:1,bottles:0},{actorId:'lin',jam:2,bottles:2}]});
type Port=ReturnType<typeof installDawnStarterEconomy>['seats'][number]['port'];
type Cell=readonly[number,number];
const gateBranch=[7,12] as const;
const berryVat=[12,5] as const;
const outerShoulder=[16,17] as const;
function open(path:string,readOnly=false):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(path:string,o:{readOnly:boolean})=>Native};
  return nodeSqliteConnection(new sqlite.DatabaseSync(path,{readOnly}));
}
function fixture(f:(db:SqlConnection,path:string,close:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'r2-dawn-economy-803-')), path=join(dir,'fresh-economy.sqlite'), db=open(path);
  let closed=false;
  const close=()=>{if(!closed){closed=true;db.close();}};
  try{f(db,path,close);}finally{close();unlinkSync(path);rmdirSync(dir);}
}
function rejects(proc:()=>unknown,part:string) {
  let found=false;
  try{proc();}catch(e){found=e instanceof Error&&e.message.includes(part);}
  ok(found,'Expected '+part);
}
function view(p:Port){
  const r=p.view();
  if(r.status!=='view')throw Error('Missing combined scope/body: '+JSON.stringify(r));
  return r;
}
function walk(p:Port,...points:Cell[]){
  let {x,y}=view(p).position;
  for(const [cx,cy] of points){
    const xx=cx+.5,yy=cy+.5;
    for(let max=640;x!==xx||y!==yy;){
      if(max--<=0)throw Error('One living body did not reach '+xx+','+yy);
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x)),dy=dx?0:Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y));
      const step=p.move(dx,dy);
      if(step.status!=='moved'||!step.position)throw Error('Collision or missing same-world seat at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
function pick(p:Port,site:Parameters<Port['gatherOwn']>[0],itemId:101|106) {
  eq(p.gatherOwn(site),{status:'gathered',receipt:{site,itemId,quantity:1}});
}

const mode = 'r2-dawn-starter-economy-visual@1';
type Vector = { x: number; y: number; z: number };
type Listenable = { addEventListener(kind: 'dispose', fn: () => void): void; dispose(): void };
type Node3 = {
  name: string; visible: boolean; position: Vector; scale: Vector; children: Node3[];
  isGroup?: true; isMesh?: true; isInstancedMesh?: true; count?: number;
  geometry?: Listenable; material?: Listenable; add(...nodes: Node3[]): unknown;
  getMatrixAt?(index: number, m: { elements: number[] }): void;
  addEventListener(kind: 'childadded', fn: () => void): void;
  removeEventListener(kind: 'childadded', fn: () => void): void;
};
const packageName: string = 'three';
const three = await import(packageName) as {
  Group: new () => Node3;
  BoxGeometry: new (x: number,y: number,z: number) => Listenable;
  MeshBasicMaterial: new (props: { color:number }) => Listenable;
  Mesh: new (geometry: Listenable,m: Listenable) => Node3;
  Matrix4: new () => { elements: number[] };
};
const vec = ({ x,y,z }: Vector) => [x,y,z];
function node(n: Node3, name: string) {
  const target = n.children.find(child => child.name === name);
  if (!target) throw Error('Missing owned Three node: ' + name);
  return target;
}
function stage(root: Node3) { return node(root,'dawn-starter-economy-view'); }
function ownBody(root: Node3) { return node(stage(root),'own-body'); }
function visibleMarks(root: Node3) {
  return stage(root).children.filter(n => n.name === 'own-unrecorded-source' && n.visible)
    .map(n => [n.position.x,n.position.y]);
}
function source(p: Port) {
  const v = dawnStarterEconomyVisualOf(p);
  if (!v) throw Error('Missing actual same-body view capability');
  return v;
}
const sqlWrites = (db: SqlConnection) => db.get('SELECT total_changes() AS count',[])?.count;

test('FND808-1 actual merged Dawn map renders bounded Three terrain and fixtures, without passing actor, inventory, action or authority identifiers', () => fixture((db,path) => {
  const [a,b] = installDawnStarterEconomy(opts(path),db).seats.map(s => s.port);
  const mine = source(a), other = source(b), map = mine.map;
  eq(Object.keys(mine).sort(),['map','read']);
  eq(dawnStarterEconomyVisualOf({ ...a }),null);
  eq(dawnStarterEconomyVisualOf(new Proxy(a,{})),null);
  eq(dawnStarterEconomyVisualOf('lin'),null);
  ok(mine !== other && mine.map === other.map && mine === source(a));
  ok(Object.isFrozen(map) && Object.isFrozen(map.fixtures) && Object.isFrozen(map.fixtures[0]));
  const made = mine.read();
  if(made.status!=='present') throw Error('Missing real body');
  eq(Object.keys(made).sort(),['carried','foot','health','sources','status']);
  ok(!/actorId|worldSaveId|saveEpoch|receipt|inventory|itemId|recipe|token/.test(JSON.stringify(mine.map)+JSON.stringify(made)));
  eq([map.width,map.height,map.mapVersion],[32,24,'dawn-town-starter-economy@1']);
  const actual = buildDawnStarterEconomyScene();
  eq(map.ground,Array.from({length:24},(_,y)=>actual.tiles.slice(y*32,y*32+32)
    .map(tile=>tile.obj===351?'wall':'road')).flat());
  const root = new three.Group();
  const oldChanges = sqlWrites(db);
  const handle = mountDawnStarterEconomySceneView(mode,three,root,mine);
  try {
    eq(handle.reconcile(),'present');
    const tree = stage(root), road = node(tree,'terrain-road'), wall = node(tree,'terrain-wall');
    ok(road.isInstancedMesh && wall.isInstancedMesh);
    eq([road.count,wall.count],[map.ground.filter(g=>g==='road').length,map.ground.filter(g=>g==='wall').length]);
    const i = map.ground.indexOf('road'), matrix = new three.Matrix4();
    if (!road.getMatrixAt) throw Error('Expected actual Three instance matrices');
    road.getMatrixAt(0,matrix);
    eq(matrix.elements.slice(12,14),[i%32+.5,Math.floor(i/32)+.5]);
    for (const [name,x,y] of [['workbench',9.5,4.5],['potion-vat',12.5,4.5],['practice-post',15.5,17.5]] as const) {
      const m = node(tree,name); ok(m.isMesh);
      eq([m.position.x,m.position.y],[x,y]);
    }
    eq(tree.children.filter(n=>n.name==='branch').map(n=>[n.position.x,n.position.y]),[[7.5,11.5],[17.5,17.5]]);
    eq(tree.children.filter(n=>n.name==='pebble').map(n=>[n.position.x,n.position.y]),[[11.5,13.5],[23.5,12.5]]);
    eq(vec(ownBody(root).position),[4.5,12.5,0]);
    eq(sqlWrites(db),oldChanges);
  } finally { handle.dispose(); }
}));

test('FND808-2 gathered branches, real axe and potion, and native health follow the SAME actor while the second actor stays unchanged', () => fixture((db,path,close) => {
  const [a,b] = installDawnStarterEconomy(opts(path),db).seats.map(s => s.port);
  const root = new three.Group(), otherRoot = new three.Group();
  const mine = source(a), other = source(b), beforeB = other.read();
  const show = mountDawnStarterEconomySceneView(mode,three,root,mine);
  const showB = mountDawnStarterEconomySceneView(mode,three,otherRoot,other);
  const body = ownBody(root), hp = node(body,'own-health'), axe = node(body,'own-first-axe'), potion = node(body,'own-berry-potion');
  try {
    eq([hp.scale.x,axe.visible,potion.visible],[1,false,false]);
    walk(a,n.gate,gateBranch);
    const nearWrites = sqlWrites(db);
    eq(show.reconcile(),'present');
    eq(vec(body.position),[7.5,12.5,0]);
    eq(visibleMarks(root),[[7.5,11.5]]);
    eq(show.reconcile(),'present'); eq(sqlWrites(db),nearWrites);
    pick(a,'gate-windfall',101);
    eq(show.reconcile(),'present');
    eq(visibleMarks(root),[]);
    walk(a,n.fountain,n.workshop,berryVat);
    eq(a.brewOwn().status,'brewed-own');
    eq(show.reconcile(),'present'); eq(potion.visible,true);
    walk(a,n.workshop,n.fountain,[11,12]); pick(a,'fountain-pebble',106);
    walk(a,n.fountain,[10,16],n.outer,outerShoulder);
    eq(a.choosePractice(true).status,'practice-opted-in');
    eq(a.tryPracticeOwn(),{status:'practice-hit-own',lostHp:35,hp:65,downed:false});
    eq(show.reconcile(),'present');
    eq(vec(body.position),[16.5,17.5,0]); eq(hp.scale.x,.65);
    pick(a,'outer-windfall',101);
    walk(a,n.outer,[10,16],n.fountain,[22,12]); pick(a,'express-pebble',106);
    walk(a,[22,5],n.workshop);
    eq(a.craftOwn().status,'crafted');
    eq(show.reconcile(),'present');
    eq([axe.visible,potion.visible,hp.scale.x],[true,true,.65]);
    const stayed = vec(body.position);
    eq(a.drinkOwn().status,'drank-own');
    eq(show.reconcile(),'present');
    eq(vec(body.position),stayed);
    eq([axe.visible,potion.visible,hp.scale.x],[true,false,1]);
    eq(showB.reconcile(),'present');
    eq(other.read(),beforeB);
    const otherBody = ownBody(otherRoot);
    eq(vec(otherBody.position),[4.75,12.5,0]);
    eq([node(otherBody,'own-first-axe').visible,node(otherBody,'own-berry-potion').visible],[false,false]);
    close();
    const ro = open(path,true);
    try {
      const [first,second] = reopenR2StarterForageLedger(ro,reader(path)).map(seat=>seat.readOwn());
      if (first.status!=='owned' || second.status!=='owned') throw Error('No native durable current-scope stock');
      eq([first.stock[201],second.stock[201]],[1,0]);
    } finally { ro.close(); }
  } finally { show.dispose(); showB.dispose(); }
}));

test('FND808-3 closing one actor hides all of its presentation; disposal releases only its own real Three resources and never closes the other port', () => fixture((db,path) => {
  const [a,b] = installDawnStarterEconomy(opts(path),db).seats.map(s => s.port);
  const root = new three.Group(), originalGeometry = new three.BoxGeometry(1,1,1);
  const originalMaterial = new three.MeshBasicMaterial({color:0xeeeeee});
  const unrelated = new three.Mesh(originalGeometry,originalMaterial);
  root.add(unrelated);
  let unrelatedReleased = 0, ownedReleased = 0;
  originalGeometry.addEventListener('dispose',()=>unrelatedReleased++);
  const mine = source(a), beforeB = source(b).read();
  const show = mountDawnStarterEconomySceneView(mode,three,root,mine);
  const own = ownBody(root), bench = node(stage(root),'workbench');
  const geom = bench.geometry;
  if (!geom) throw Error('Missing native owned geometry');
  geom.addEventListener('dispose',()=>ownedReleased++);
  try {
    rejects(()=>mountDawnStarterEconomySceneView(mode,three,root,mine),'already mounted');
    walk(a,n.gate,gateBranch); eq(show.reconcile(),'present'); eq(visibleMarks(root),[[7.5,11.5]]);
    eq(a.close(),true); eq(mine.read(),{status:'unavailable'});
    eq(show.reconcile(),'unavailable');
    eq([own.visible,vec(own.position),visibleMarks(root)],[false,[0,0,0],[]]);
    eq(source(b).read(),beforeB);
  } finally { show.dispose(); show.dispose(); }
  eq([ownedReleased,unrelatedReleased,root.children.length],[1,0,1]);
  ok(root.children[0] === unrelated);
  const second = mountDawnStarterEconomySceneView(mode,three,root,source(b));
  second.dispose();
  eq(b.move(.25,0).status,'moved');
  eq([show.reconcile(),unrelatedReleased],['closed',0]);
  originalGeometry.dispose(); originalMaterial.dispose();
}));

test('FND808-4 rejects wrong map and cleans partial scene on a real Three attach failure; invalid replacement view never exposes stale private data', () => fixture((db,path) => {
  const [a,b] = installDawnStarterEconomy(opts(path),db).seats.map(s => s.port);
  const mine = source(a), root = new three.Group(), initialB = source(b).read();
  const noScope = { ...mine, map: { ...mine.map, mapVersion: 'dawn-town-first-shift@1' } };
  rejects(()=>mountDawnStarterEconomySceneView(mode,three,root,noScope),'Wrong Dawn');
  eq(root.children.length,0);
  const listener = () => { throw Error('fixture interrupted root attachment'); };
  root.addEventListener('childadded',listener);
  rejects(()=>mountDawnStarterEconomySceneView(mode,three,root,mine),'interrupted');
  root.removeEventListener('childadded',listener);
  eq(root.children.length,0);
  eq(mine.read().status,'present');
  let bad = false;
  const handle = mountDawnStarterEconomySceneView(mode,three,root,
    { map: mine.map, read: () => bad ? { ...mine.read(), actorId: 'should-not-render' } : mine.read() });
  try {
    const body = ownBody(root);
    eq(handle.reconcile(),'present');
    ok(body.visible);
    bad = true;
    eq(handle.reconcile(),'unavailable');
    eq([body.visible,vec(body.position)],[false,[0,0,0]]);
    bad = false;
    eq(handle.reconcile(),'present');
    eq(source(b).read(),initialB);
  } finally { handle.dispose(); }
  eq(root.children.length,0);
  eq(mine.read().status,'present');
}));
report('WS-FND-808');
