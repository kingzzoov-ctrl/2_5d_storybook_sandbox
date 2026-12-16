/** Optional embeddable package; import alone does not mount, read or fetch. */
import {
  BoxGeometry, CylinderGeometry, DataTexture, Group, InstancedMesh, Matrix4, MeshBasicMaterial,
  NearestFilter, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { mountDawnCreekLayeredScene } from '../../client/src/three/r2_dawn_creek_layered_scene.ts';
import { bindR2LayeredActorArt } from '../../client/src/three/r2_layered_actor_art.ts';
import { createR2ActorPngRuntimeDecoder } from '../../client/src/three/r2_actor_png_runtime_decode.ts';
import { createR2FaceComponentsPngRuntimeDecoder } from '../../client/src/three/r2_face_components_png_runtime_decode.ts';

const MODE='in-process-r2-layered-local-package@1';
const three=Object.freeze({BoxGeometry,CylinderGeometry,DataTexture,Group,InstancedMesh,Matrix4,MeshBasicMaterial,
  NearestFilter,Sprite,SpriteMaterial,SRGBColorSpace,Vector3});
const resources=[
  ['./assets/neutral-back.json',16958], ['./assets/neutral-back.png',60925],
  ['./assets/neutral-face.json',38316], ['./assets/neutral-face.png',4821],
];
const square=createR2ActorPngRuntimeDecoder(), rectangular=createR2FaceComponentsPngRuntimeDecoder();
function decode(png) {
  // #768 already pins all four exact asset hashes before calling the codec.
  if(png.byteLength===60925)return square(png);
  if(png.byteLength===4821)return rectangular(png);
  throw new Error('Unexpected R2 layered PNG profile');
}
function supportedOrigin() {
  if(globalThis.isSecureContext!==true||typeof globalThis.crypto?.subtle?.digest!=='function'||
      typeof globalThis.createImageBitmap!=='function'||typeof globalThis.OffscreenCanvas!=='function') {
    throw new Error('Native secure-context layered art is unavailable');
  }
  const base=new URL(import.meta.url);
  if(!['https:','http:'].includes(base.protocol)||base.origin!==globalThis.location?.origin||base.username||base.password) {
    throw new Error('Layered art requires the package module same-origin');
  }
  return base;
}
async function exactAsset(base,path,size,signal) {
  const url=new URL(path,base);
  const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',signal});
  if(!response.ok||!response.body)throw new Error('Layered package asset is unavailable');
  const bytes=new Uint8Array(size),reader=response.body.getReader();
  let use=0,complete=false;
  try {
    for(;;) {
      const part=await reader.read();
      if(part.done)break;
      if(!(part.value instanceof Uint8Array)||part.value.length>size-use)throw new Error('Layered asset exceeds its declared length');
      bytes.set(part.value,use);
      use+=part.value.length;
    }
    if(use!==size)throw new Error('Layered asset differs from its declared length');
    complete=true;
    return bytes;
  } finally {
    if(!complete)void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
async function packageFiles() {
  const base=supportedOrigin(), deadline=new AbortController();
  const timer=setTimeout(()=>deadline.abort(),12000);
  try {
    const [backJSON,backPNG,faceJSON,facePNG]=await Promise.all(resources.map(([path,size])=>exactAsset(base,path,size,deadline.signal)));
    return {back:{manifest:backJSON,png:backPNG},face:{manifest:faceJSON,png:facePNG}};
  } finally {clearTimeout(timer);deadline.abort();}
}

const touchContainers=new Set(['div','section','aside','main','article','nav']);
function currentTouchHost(host) {
  if (typeof host!=='object'||host===null) return false;
  const doc=globalThis.document,node=globalThis.Node?.prototype,element=globalThis.Element?.prototype;
  if (!doc||!node||!element||!['setPointerCapture','hasPointerCapture','releasePointerCapture']
      .every(name=>typeof element[name]==='function')) return false;
  // Invoke the platform getters directly. A lookalike object or its own
  // ownerDocument/isConnected getters cannot stand in for this page's node.
  const read=(prototype,name)=>Object.getOwnPropertyDescriptor(prototype,name)?.get?.call(host);
  try {
    return read(node,'ownerDocument')===doc&&read(node,'isConnected')===true&&
      read(element,'namespaceURI')==='http://www.w3.org/1999/xhtml'&&touchContainers.has(read(element,'localName'));
  } catch { return false; }
}

/** Existing trusted host supplies its port and roots; this module cannot open
 * a room. An optional own touchHost value is only a current HTML container
 * in this page, never room authority, dispatch timing or a reconnect signal. */
export async function mountR2LayeredLocalPackage(mode,options={}) {
  if(mode!==MODE)throw new Error('Explicit layered R2 package mount required');
  const {port,keyboard,roots,terrain}=options;
  const property=Object.getOwnPropertyDescriptor(options,'touchHost');
  if (property&&!Object.hasOwn(property,'value')) throw new Error('touchHost must be an explicit data option');
  const touchHost=property?.value;
  if (touchHost!==undefined&&!currentTouchHost(touchHost))
    throw new Error('touchHost must be a connected same-page HTML container with pointer capture');
  if(typeof port?.read!=='function'||typeof port.send!=='function'||typeof port.close!=='function'||
      typeof keyboard?.addEventListener!=='function'||typeof keyboard.removeEventListener!=='function'||
      !roots?.['dawn-town']?.isGroup||!roots?.['creek-bay']?.isGroup||roots['dawn-town']===roots['creek-bay']) {
    throw new Error('An already-bound local host and distinct roots are required');
  }
  const before=port.read();
  if(before.status!=='live')return null;
  const {visit,area}=before;
  const files=await packageFiles();
  if (touchHost!==undefined&&!currentTouchHost(touchHost)) return null;
  const after=port.read();
  if(after.status!=='live'||after.visit!==visit||after.area!==area)return null;
  const scene={three,port,keyboard,roots,terrain,files,decode};
  return mountDawnCreekLayeredScene('in-process-r2-dawn-creek-layered-scene@1',touchHost===undefined
    ?scene:{...scene,touchHost,touchHostStillCurrent:currentTouchHost});
}

/** An explicit art-only CPU diagnostic, not a browser/room connection or game. */
export async function probeR2LayeredLocalPackage() {
  const pack=await bindR2LayeredActorArt(three,await packageFiles(),decode);
  if(!pack)throw new Error('Layered package art approval or readback failed');
  try {
    const view=pack.createView({source:'r2-reviewed-layered-art@1',stage:'ADULT',direction:'S',pose:'idle',mouth:'rest-01'},
      {x:4.5,y:12.5,z:0},1);
    if(!view)throw new Error('Layered package adult candidate is unavailable');
    const {sprite:s}=view,img=s.material.map.image,i=4*(23*img.width+70);
    return {kind:'art-probe',rgba:[...img.data.slice(i,i+4)],size:[img.width,img.height],
      center:[s.center.x,s.center.y],foot:[s.position.x,s.position.y,s.position.z]};
  } finally {pack.dispose();}
}
