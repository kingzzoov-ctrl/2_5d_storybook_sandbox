/** Own only the reviewed static Dawn props. No file/URL loader, action,
 * inventory, collider, visibility hint, or publish authority lives here.
 */
import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';

const PROFILE = 'r2-dawn-starter-detached-prop-art@1';
const SCHEMA = 'r2.dawn-starter-economy-art.candidate@1';
const SIDE = 512, GUARD = 12;
const MANIFEST = { size:12654, sha:'eb815153c17276d256d95417268b7abdcce90f44cfd6605c0b49c0dbb869b922' };
const PNG = { size:59287, sha:'0bdcea95dc81f6c2a91c93dc047ed29640438c48228b4d13dc47b679da94dac9' };
const PREFIX = 'r2.dawnStarter.art.v1.';
type Frame = readonly [key:string,x:number,y:number,cell:number,footY:number,left:number,top:number,width:number,height:number,count:number,solid:number];
const REVIEWED = {
  workbench: ['wood-bench',0,0,256,208,40,73,173,137,15939,15214],
  'potion-vat': ['berry-vat',256,0,256,208,53,93,153,117,13846,13481],
  branch: ['forked-windfall',0,256,128,104,17,66,92,40,1477,1254],
  pebble: ['mica-pebbles',128,256,128,104,22,70,80,38,2130,1983],
  'practice-post': ['soft-practice-post',256,256,128,104,39,27,50,80,2609,2440],
} as const satisfies Readonly<Record<string,Frame>>;
type PropKind = keyof typeof REVIEWED;
type Crop = Readonly<{ cell:number; footY:number; paintedW:number; paintedH:number; rgbaBottomUp:Uint8Array }>;
export type R2DawnStarterPropArt = Readonly<{ profile:typeof PROFILE }>;
const packs = new WeakMap<R2DawnStarterPropArt,ReadonlyMap<PropKind,Crop>>();
const isKind = (k:string): k is PropKind => Object.hasOwn(REVIEWED,k);

type Row = Record<string,unknown>;
const row = (value:unknown): Row | null =>
  typeof value==='object' && value!==null && !Array.isArray(value) ? value as Row : null;
function validManifest(value:unknown):boolean {
  const m=row(value), p=row(m?.page), size=row(p?.size);
  if (m?.schema!==SCHEMA || p?.file!=='r2-dawn-starter-economy-alpha-v1.png' || p.format!=='RGBA8888'
    || p.sha256!==PNG.sha || p.bytes!==PNG.size || p.minimumRimPx!==GUARD || p.coordinates!=='top-left-pixels'
    || size?.w!==SIDE || size.h!==SIDE || !Array.isArray(m.frames) || m.frames.length!==6) return false;
  const entries: unknown[] = m.frames;
  const byKey = new Map<unknown,Row>();
  for (const value of entries) {
    const entry=row(value);
    if (!entry || byKey.has(entry.key)) return false;
    byKey.set(entry.key,entry);
  }
  // The sixth authored frame is an editorial bottle, not a world prop.
  byKey.delete(PREFIX+'berry-editorial-bottle');
  return byKey.size===5 && Object.values(REVIEWED).every(([suffix,x,y,cell,footY,bx,by,w,h,count,solid])=>{
    const f=byKey.get(PREFIX+suffix), r=row(f?.frame), anchor=row(f?.anchorPx), alpha=row(f?.alphaBoundsPxInFrame);
    return f?.anchorRole==='visual-placement-only' && r?.x===x && r.y===y && r.w===cell && r.h===cell
      && anchor?.x===cell/2 && anchor.y===footY && alpha?.x===bx && alpha.y===by
      && alpha.w===w && alpha.h===h && alpha.nonzeroPixels===count && alpha.solidPixels===solid;
  });
}
function header(bytes:Uint8Array):boolean {
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return [137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b) && v.getUint32(8)===13
    && v.getUint32(12)===0x49484452 && v.getUint32(16)===SIDE && v.getUint32(20)===SIDE
    && bytes[24]===8 && bytes[25]===6 && bytes[26]===0 && bytes[27]===0 && bytes[28]===0;
}
function crop(page:Uint8Array,[,x,y,cell,footY,bx,by,w,h,expectedCount,expectedSolid]:Frame):Crop|null {
  const rgbaBottomUp=new Uint8Array(cell*cell*4);
  let count=0,solid=0,left=cell,top=cell,right=-1,bottom=-1;
  for(let j=0;j<cell;j++) {
    const start=((y+j)*SIDE+x)*4;
    const line=page.subarray(start,start+cell*4);
    // The manifest uses top-left coordinates. Upload bottom row first, so
    // lower-left texture UV works without relying on unpack-flip for typed arrays.
    rgbaBottomUp.set(line,(cell-1-j)*cell*4);
    for(let i=0;i<cell;i++) {
      const a=line[i*4+3]!;
      if (a===0) continue;
      if (i<GUARD || j<GUARD || i>=cell-GUARD || j>=cell-GUARD) return null;
      count++; if(a>=192) solid++;
      left=Math.min(left,i);top=Math.min(top,j);right=Math.max(right,i);bottom=Math.max(bottom,j);
    }
  }
  if(left!==bx || top!==by || right-left+1!==w || bottom-top+1!==h || count!==expectedCount || solid!==expectedSolid) return null;
  return {cell,footY,paintedW:w,paintedH:h,rgbaBottomUp};
}

/** Validate and own the actual original bytes before any Three allocation.
 * Callers supply a PNG decoder of top-down straight RGBA; no global loader.
 */
export async function bindR2DawnStarterPropArt(
  manifest:Uint8Array,png:Uint8Array,decode:R2AtlasPngDecoder,
):Promise<R2DawnStarterPropArt|null> {
  const subtle=globalThis.crypto?.subtle;
  if(!subtle || typeof decode!=='function' || !(manifest instanceof Uint8Array) || !(png instanceof Uint8Array)
    || manifest.byteLength!==MANIFEST.size || png.byteLength!==PNG.size) return null;
  try {
    const manifestBytes=Uint8Array.from(manifest), pngBytes=Uint8Array.from(png);
    const sha=async (b:Uint8Array<ArrayBuffer>)=>Array.from(new Uint8Array(await subtle.digest('SHA-256',b)),
      v=>v.toString(16).padStart(2,'0')).join('');
    if(!header(pngBytes)) return null;
    const [mh,ph]=await Promise.all([sha(manifestBytes),sha(pngBytes)]);
    if(mh!==MANIFEST.sha || ph!==PNG.sha
      || !validManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifestBytes)))) return null;
    const decoded=await decode(pngBytes);
    const rgba=decoded.rgba;
    if(decoded.width!==SIDE || decoded.height!==SIDE || !(rgba instanceof Uint8Array) || rgba.byteLength!==SIDE*SIDE*4) return null;
    const owned=Uint8Array.from(rgba);
    const crops=new Map<PropKind,Crop>();
    for(const k of Object.keys(REVIEWED).filter(isKind)) {
      const result=crop(owned,REVIEWED[k]);
      if(!result) return null;
      crops.set(k,result);
    }
    const handle:R2DawnStarterPropArt=Object.freeze({profile:PROFILE});
    packs.set(handle,crops);
    return handle;
  } catch { return null; }
}

type Disposable = { dispose():void };
type Texture = Disposable & {
  flipY:boolean; generateMipmaps:boolean; premultiplyAlpha:boolean;
  minFilter:number; magFilter:number; colorSpace:string; needsUpdate:boolean;
};
type Vector = { set(x:number,y:number,z:number):unknown };
type Sprite = {
  name:string; position:Vector; scale:Vector; visible:boolean;
  center:{set(x:number,y:number):unknown}; removeFromParent():unknown;
};
type Backend = {
  NearestFilter:number; SRGBColorSpace:'srgb';
  DataTexture:new (rgba:Uint8Array,w:number,h:number)=>Texture;
  SpriteMaterial:new (p:{map:Texture;transparent:true;depthWrite:false})=>Disposable;
  Sprite:new (m:Disposable)=>Sprite;
};
function isBackend(value:unknown):value is Backend {
  const t=row(value);
  return !!t && Number.isInteger(t.NearestFilter) && t.SRGBColorSpace==='srgb'
    && typeof t.DataTexture==='function' && typeof t.SpriteMaterial==='function' && typeof t.Sprite==='function';
}
const safely=(fn:()=>unknown)=>{ try {fn();} catch { /* release the remaining owned handles */ } };

/** Each mounted scene owns five or fewer cropped texture/material pairs. */
export function makeR2DawnStarterPropSprites(three:unknown,pack:R2DawnStarterPropArt) {
  const crops=packs.get(pack);
  if(!crops || !isBackend(three)) throw new Error('Reviewed Dawn prop art and explicit Three sprite backend required');
  const t=three, materials=new Map<PropKind,Disposable>(), resources:Disposable[]=[], sprites:Sprite[]=[];
  let disposed=false;
  return Object.freeze({
    create(kind:string,x:number,y:number,oldWidth:number,oldHeight:number):Sprite|null {
      if(disposed || !isKind(kind)) return null;
      if(!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(oldWidth) || !Number.isFinite(oldHeight)
        || oldWidth<=0 || oldHeight<=0) throw new Error('Invalid detached prop envelope');
      const crop=crops.get(kind)!;
      let material=materials.get(kind);
      if(!material) {
        const texture=new t.DataTexture(Uint8Array.from(crop.rgbaBottomUp),crop.cell,crop.cell);
        resources.push(texture);
        texture.magFilter=t.NearestFilter; texture.minFilter=t.NearestFilter;
        texture.generateMipmaps=false; texture.flipY=false; texture.premultiplyAlpha=false;
        texture.colorSpace=t.SRGBColorSpace; texture.needsUpdate=true;
        material=new t.SpriteMaterial({map:texture,transparent:true,depthWrite:false});
        resources.push(material);
        materials.set(kind,material);
      }
      const sprite=new t.Sprite(material);
      sprites.push(sprite);
      // Keep the drawing within the old marker's width/height envelope,
      // without stretching the authored painted silhouette or moving its anchor.
      const scale=crop.cell*Math.min(oldWidth/crop.paintedW,oldHeight/crop.paintedH);
      sprite.name=kind; sprite.position.set(x,y,0); sprite.scale.set(scale,scale,1);
      sprite.center.set(.5,1-crop.footY/crop.cell);
      return sprite;
    },
    dispose() {
      if(disposed) return;
      disposed=true;
      for(const sprite of sprites) safely(()=>sprite.removeFromParent());
      for(const resource of resources.reverse()) safely(()=>resource.dispose());
      sprites.length=0;resources.length=0;materials.clear();
    },
  });
}
