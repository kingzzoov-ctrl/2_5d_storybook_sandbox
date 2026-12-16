import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { buildDawnCreekSceneArtData } from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import { mountDawnCreekTerrainStage } from '../client/src/three/r2_dawn_creek_terrain_stage.ts';

type RuntimeRoot = Parameters<typeof mountDawnCreekTerrainStage>[2]['dawn-town'];
type Disposable = { addEventListener(type:'dispose', listener:()=>void):void };
type FixtureMatrix = { readonly elements:readonly number[] };
type FixtureMesh = {readonly name:string; readonly count:number; getMatrixAt(i:number,m:FixtureMatrix):void;
  readonly geometry:Disposable & {readonly type:string}; readonly material:Disposable };
type FixtureRoot = RuntimeRoot & {
  getObjectByName(name:string):unknown;
  readonly children:readonly {readonly name:string; getObjectByName(name:string):unknown}[];
};
const name: string = 'three';
const three = await import(name) as { Group:new ()=>FixtureRoot; Matrix4:new ()=>FixtureMatrix; InstancedMesh:new ()=>FixtureMesh };
const {Group,Matrix4,InstancedMesh}=three;
const mount = (input:unknown, roots:Parameters<typeof mountDawnCreekTerrainStage>[2]) => mountDawnCreekTerrainStage(three,input,roots);

const data=buildDawnCreekSceneArtData();
type Region = typeof data.town | typeof data.creek;
const at = (r:Region,x:number,y:number)=>r.marks[y*r.width+x];
const roots = () => ({'dawn-town':new Group(),'creek-bay':new Group()});
function throws(fn:()=>unknown) {
  try { fn(); } catch { return; }
  throw new Error('Unrecognized terrain input was accepted');
}
function mesh(root:FixtureRoot,name:string) {
  const item=root.children.find(c=>c.name.endsWith(':authored-baseline'))?.getObjectByName(name);
  if (!(item instanceof InstancedMesh)) throw new Error('Missing actual terrain Three instances: '+name);
  return item;
}
function instance(batch:FixtureMesh,x:number,y:number) {
  const m=new Matrix4();
  for(let i=0;i<batch.count;i++) {
    batch.getMatrixAt(i,m);
    if (m.elements[12]===x && m.elements[13]===y) return [...m.elements];
  }
  throw new Error('Missing cell-centered instance '+batch.name+' '+x+','+y);
}
const closeTo = (v:number,target:number) => ok(Math.abs(v-target)<0.00001);
test('FND772-1 exact authored public rectangles strip pads and keep gate, bridge orientation, wet areas and real fixtures',()=>{
  eq([data.town.width,data.town.height,data.town.marks.length],[32,24,768]);
  eq([data.creek.width,data.creek.height,data.creek.marks.length],[96,72,6912]);
  eq([at(data.town,0,0),at(data.town,4,12),at(data.town,8,10),at(data.town,9,4),at(data.town,26,17)],
    ['wall','road','fountain','workbench','lamp']);
  for (const [x,y] of [[12,11],[26,4],[16,15],[3,11]]) eq(at(data.town,x!,y!),'board');
  for (let x=0;x<=6;x++) eq(at(data.creek,x,34),'road');
  eq([at(data.creek,36,48),at(data.creek,36,44),at(data.creek,58,23),at(data.creek,57,21)],
    ['board','lamp','board','road']);
  eq([at(data.creek,54,10),at(data.creek,54,11),at(data.creek,50,20),at(data.creek,55,15)],
    ['water','plug','bridge-ew','bridge-ns']);
  eq(data.creek.marks.filter(m=>m==='bridge-ew'||m==='bridge-ns').length,26);
  eq(data.creek.marks.filter(m=>m==='water').length,195);
  eq(Object.keys(data.creek).sort(),['area','height','marks','version','width']);
  ok(Object.isFrozen(data.creek.marks));
});

test('FND772-2 detached Three stage creates distinct silhouettes and aligned x/y/z instances, then releases only its own resources',()=>{
  const r=roots(), other=new Group();
  r['dawn-town'].add(other);
  const mounted=mount(data,r);
  const town=r['dawn-town'], creek=r['creek-bay'];
  throws(()=>mount(data,r));
  const road=mesh(town,'road'), wall=mesh(town,'wall'), board=mesh(town,'board-panel');
  const bench=mesh(town,'bench-top'), fountain=mesh(town,'fountain-rim'), lantern=mesh(creek,'lamp-cap');
  eq([mesh(town,'board-panel').count,bench.count,fountain.count,lantern.count],[4,1,1,1]);
  eq([bench.geometry.type,fountain.geometry.type],['BoxGeometry','CylinderGeometry']);
  closeTo(instance(road,4.5,12.5)[14]!,-0.05);
  closeTo(instance(wall,0.5,0.5)[14]!,0.30);
  closeTo(instance(board,3.5,11.5)[14]!,0.52);
  closeTo(instance(bench,9.5,4.5)[14]!,0.34);
  closeTo(instance(lantern,36.5,44.5)[14]!,0.62);
  const bridge=mesh(creek,'bridge');
  eq(bridge.count,26);
  const east=instance(bridge,50.5,20.5), north=instance(bridge,55.5,15.5);
  closeTo(east[0]!,1); closeTo(east[5]!,0.78);
  closeTo(north[0]!,0.78); closeTo(north[5]!,1);
  closeTo(instance(mesh(creek,'water'),50.5,20.5)[14]!,-0.23);
  let geometries=0,materials=0;
  board.geometry.addEventListener('dispose',()=>geometries++);
  board.material.addEventListener('dispose',()=>materials++);
  mounted.dispose();
  mounted.dispose();
  eq([geometries,materials],[1,1]);
  eq(town.children.length,1);
  ok(town.children[0]===other);
  eq(creek.children.length,0);
  const remounted=mount(data,r);
  remounted.dispose();
});

test('FND772-3 stage rejects wrong sizes, sparse/invalid marks, wrong map version and shared roots before attachment',()=>{
  const r=roots();
  throws(()=>mount({...data,creek:{...data.creek,width:97}},r));
  throws(()=>mount({...data,town:{...data.town,version:'town-other'}},r));
  const invalid=[...data.creek.marks];
  Reflect.deleteProperty(invalid,200);
  throws(()=>mount({...data,creek:{...data.creek,marks:invalid}},r));
  const extra=[...data.creek.marks.slice(0,-1),'live-actor-data'];
  throws(()=>mount({...data,creek:{...data.creek,marks:extra}},r));
  throws(()=>mount(data,{'dawn-town':r['dawn-town'],'creek-bay':r['dawn-town']}));
  eq([r['dawn-town'].children.length,r['creek-bay'].children.length],[0,0]);
});

report('WS-FND-772');
