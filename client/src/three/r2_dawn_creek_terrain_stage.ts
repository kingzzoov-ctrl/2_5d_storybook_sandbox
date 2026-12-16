// The optional Three package has no ambient declarations in this project.
// An explicit installer provides the real narrow CPU constructor surface.
interface TerrainMesh { name:string; readonly instanceMatrix:{needsUpdate:boolean}; setMatrixAt(i:number,m:TerrainMatrix):void;
  dispose():void; readonly geometry:TerrainGeometry; readonly material:TerrainMaterial }
interface TerrainGeometry { dispose():void; rotateX(angle:number):TerrainGeometry }
interface TerrainMaterial { dispose():void }
interface TerrainVector { set(x:number,y:number,z:number):TerrainVector }
interface TerrainMatrix { makeScale(x:number,y:number,z:number):TerrainMatrix; setPosition(v:TerrainVector):TerrainMatrix }
interface TerrainGroup {
  readonly isGroup:true; name:string;
  add(...objects:(TerrainGroup | TerrainMesh)[]):unknown;
  removeFromParent():unknown; clear():unknown;
}
interface TerrainThree {
  BoxGeometry:new (x:number,y:number,z:number)=>TerrainGeometry;
  CylinderGeometry:new (r1:number,r2:number,h:number,radial:number)=>TerrainGeometry;
  Group:new ()=>TerrainGroup;
  InstancedMesh:new (geometry:TerrainGeometry, material:TerrainMaterial,count:number)=>TerrainMesh;
  Matrix4:new ()=>TerrainMatrix;
  MeshBasicMaterial:new (o:{color:number})=>TerrainMaterial;
  Vector3:new ()=>TerrainVector;
}
function hasConstructors(value:unknown):value is TerrainThree {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string,unknown>;
  return ['BoxGeometry','CylinderGeometry','Group','InstancedMesh','Matrix4','MeshBasicMaterial','Vector3']
    .every(key=>typeof v[key]==='function');
}

const mountedRoots = new WeakSet<TerrainGroup>();
const PROFILE = 'r2-dawn-creek-baseline-terrain@1';
const marks = ['wall','plug','water','bridge-ns','bridge-ew','road','workbench','board','lamp','fountain'] as const;
type Mark = typeof marks[number];
const legal = new Set<string>(marks);
type Area = 'dawn-town' | 'creek-bay';
const authored = {
  'dawn-town': { width:32, height:24, version:'dawn-town-first-shift@1' },
  'creek-bay': { width:96, height:72, version:'creek-bay-graybox@2' },
} as const;
type Layout = Readonly<{ area:Area; width:number; height:number; marks:readonly Mark[] }>;
type Part = readonly [name:string, shape:'box'|'round', color:number, x:number, y:number, z:number, sx:number, sy:number, sz:number];
const walls: Part = ['wall','box',0x6e6d77,0,0,0.30,1,1,0.60];
const road: Part = ['road','box',0xab9383,0,0,-0.05,1,1,0.1];
const water: Part = ['water','box',0x4d819f,0,0,-0.23,1,1,0.08];
const legs: readonly Part[] = [
  ['bench-legs','box',0x624b3c,-0.23,0,0.15,0.10,0.38,0.30],
  ['bench-legs','box',0x624b3c,0.23,0,0.15,0.10,0.38,0.30],
];
const silhouette: Readonly<Record<Mark, readonly Part[]>> = {
  wall:[walls], plug:[['plug','box',0x5e5e65,0,0,-0.1,1,1,0.66]], water:[water],
  'bridge-ns':[water,['bridge','box',0xb38354,0,0,-0.06,0.78,1,0.12]],
  'bridge-ew':[water,['bridge','box',0xb38354,0,0,-0.06,1,0.78,0.12]],
  road:[road],
  workbench:[road,...legs,['bench-top','box',0xae7146,0,0,0.34,0.65,0.48,0.12]],
  board:[road,['board-post','box',0x795953,0,0,0.26,0.10,0.12,0.52],['board-panel','box',0xeee2ac,0,0,0.52,0.66,0.13,0.34]],
  lamp:[road,['lamp-post','round',0x574d63,0,0,0.29,0.09,0.09,0.58],['lamp-cap','box',0xffcf79,0,0,0.62,0.23,0.23,0.20]],
  fountain:[road,['fountain-basin','round',0x859094,0,0,0.12,0.78,0.78,0.24],
    ['fountain-rim','round',0xc6aba0,0,0,0.25,0.83,0.83,0.06]],
};
function layout(value: unknown, area: Area): Layout {
  if (!value || typeof value !== 'object') throw new Error('Expected authored R2 layout');
  const spec = authored[area];
  if (!('area' in value) || value.area !== area || !('version' in value) || value.version !== spec.version ||
      !('width' in value) || value.width !== spec.width || !('height' in value) || value.height !== spec.height ||
      !('marks' in value) || !Array.isArray(value.marks) || value.marks.length !== spec.width * spec.height) {
    throw new Error('Unexpected R2 authored rectangle/version');
  }
  const checked: Mark[] = [];
  for (let i = 0; i < value.marks.length; i++) {
    const mark: unknown = value.marks[i];
    if (typeof mark !== 'string' || !legal.has(mark)) throw new Error('Unexpected R2 terrain silhouette');
    checked.push(mark as Mark);
  }
  return {area,width:spec.width,height:spec.height, marks:checked};
}

/** Detached CPU Three assembly. Caller owns region roots, frame, camera,
 * visibility and lifecycle. This shows the authored baseline, not live water. */
export function mountDawnCreekTerrainStage(three: unknown, input: unknown, roots: Readonly<Record<Area, TerrainGroup>>) {
  if (!hasConstructors(three)) throw new Error('Detached Three constructors required');
  const {BoxGeometry,CylinderGeometry,Group,InstancedMesh,Matrix4,MeshBasicMaterial,Vector3} = three;
  if (!input || typeof input !== 'object' || !('profile' in input) || input.profile !== PROFILE ||
      !('town' in input) || !('creek' in input)) throw new Error('Explicit R2 terrain baseline required');
  const townRoot = roots?.['dawn-town'], creekRoot = roots?.['creek-bay'];
  if (!townRoot?.isGroup || !creekRoot?.isGroup || townRoot === creekRoot) throw new Error('Distinct authored terrain roots required');
  if (mountedRoots.has(townRoot) || mountedRoots.has(creekRoot)) throw new Error('Terrain root already has a baseline');
  // Both exact extents and both enums must validate before we allocate meshes.
  const town = layout(input.town,'dawn-town'), creek = layout(input.creek,'creek-bay');
  const owned: TerrainMesh[] = [];
  const terrainGroups: TerrainGroup[] = [];
  const matrix = new Matrix4(), offset = new Vector3();
  function region(map: Layout) {
    const group = new Group();
    terrainGroups.push(group);
    group.name = map.area + ':authored-baseline';
    const batches = new Map<string, {shape:Part[1]; color:number; entries:{x:number;y:number;part:Part}[]}>();
    for (let y=0; y<map.height; y++) for (let x=0; x<map.width; x++) {
      for (const part of silhouette[map.marks[y*map.width+x]!]) {
        const [name,shape,color] = part;
        let batch = batches.get(name);
        if (!batch) { batch = {shape,color,entries:[]}; batches.set(name,batch); }
        batch.entries.push({x,y,part});
      }
    }
    for (const [name,batch] of batches) {
      const geometry = batch.shape === 'box' ? new BoxGeometry(1,1,1)
        : new CylinderGeometry(0.5,0.5,1,12).rotateX(Math.PI/2);
      const material = new MeshBasicMaterial({color:batch.color});
      const mesh = new InstancedMesh(geometry, material, batch.entries.length);
      owned.push(mesh);
      mesh.name = name;
      batch.entries.forEach(({x,y,part},i) => {
        const [, , , dx,dy,z,sx,sy,sz] = part;
        matrix.makeScale(sx,sy,sz).setPosition(offset.set(x+0.5+dx,y+0.5+dy,z));
        mesh.setMatrixAt(i,matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }
    return group;
  }
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    mountedRoots.delete(townRoot);
    mountedRoots.delete(creekRoot);
    for (const group of terrainGroups) { group.removeFromParent(); group.clear(); }
    for (const mesh of owned) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  mountedRoots.add(townRoot);
  mountedRoots.add(creekRoot);
  try {
    const ownTown = region(town), ownCreek = region(creek);
    townRoot.add(ownTown);
    creekRoot.add(ownCreek);
    return Object.freeze({ dispose });
  } catch (failure) { dispose(); throw failure; }
}
