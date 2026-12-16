/** Explicit detached rendering of four existing public Creek landmarks.
 * Never reads or alters the running map, water, orders, actors or controls.
 */
import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';
import { mountDawnCreekTerrainStage } from './r2_dawn_creek_terrain_stage.ts';

const MODE='r2-creek-courier-detached-wayfinding@1';
const BASELINE='r2-dawn-creek-baseline-terrain@1';
const PREFIX='r2.creekCourier.art.v1.';
const PNG='394c0b9f4a1d5ece0fe2f35f9cbf776dbaa22bf59e70b8b910f954827b0da92e';
const MANIFEST='9d99a4ba0d6776ae39760dc96fef7d51fd7887f34e57d79e9dba28b15095f4e4';
const SIDE=512, CELL=256, FOOT_Y=208, RIM=12;
const marks=new Set(['wall','plug','water','bridge-ns','bridge-ew','road','workbench','board','lamp','fountain']);

// X/Y are the existing #772 authored *display* cells. Width/height are
// the prior shape's world envelope, never a collider or gameplay position.
type Waymark={
  readonly id:string; readonly x:number; readonly y:number; readonly mark:'board'|'lamp';
  readonly ax:number; readonly ay:number; readonly maxWidth:number; readonly maxHeight:number;
  readonly ink:readonly [left:number,top:number,width:number,height:number,nonzero:number,solid:number];
};
const WAYMARKS=[
  {id:'workshop-board',x:26,y:15,mark:'board',ax:0,ay:0,maxWidth:.66,maxHeight:.69,ink:[39,48,180,164,18858,18283]},
  {id:'echo-post-board',x:36,y:48,mark:'board',ax:256,ay:0,maxWidth:.66,maxHeight:.69,ink:[39,92,183,119,19409,18906]},
  {id:'fork-lantern',x:36,y:44,mark:'lamp',ax:0,ay:256,maxWidth:.23,maxHeight:.72,ink:[85,147,88,64,3528,3273]},
  {id:'upper-gate-handoff-board',x:58,y:23,mark:'board',ax:256,ay:256,maxWidth:.66,maxHeight:.69,ink:[79,63,105,148,10831,10344]},
] as const satisfies readonly Waymark[];

type Row=Record<string,unknown>;
const row=(value:unknown):Row|null=>
  typeof value==='object' && value!==null && !Array.isArray(value) ? value as Row : null;
function own(value:object,k:PropertyKey):unknown {
  const d=Object.getOwnPropertyDescriptor(value,k);
  return d && Object.hasOwn(d,'value') ? d.value : undefined;
}
function record(v:unknown,keys:readonly string[]):v is object {
  if(!row(v)) return false;
  const o=v as object,p:unknown=Object.getPrototypeOf(o);
  return (p===Object.prototype||p===null)&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>own(o,k)!==undefined);
}
type Area='dawn-town'|'creek-bay';
function layout<A extends Area>(v:unknown,area:A,version:string,width:number,height:number) {
  if(!record(v,['area','version','width','height','marks'])||own(v,'area')!==area||own(v,'version')!==version
    ||own(v,'width')!==width||own(v,'height')!==height) throw new Error('Wrong authored Creek wayfinding rectangle');
  const source=own(v,'marks');
  const length=width*height;
  if(!Array.isArray(source)||own(source,'length')!==length||Reflect.ownKeys(source).length!==length+1)
    throw new Error('Wrong authored terrain marks');
  const out:string[]=[];
  for(let i=0;i<length;i++){
    const m=own(source,String(i));
    if(typeof m!=='string'||!marks.has(m))throw new Error('Wrong authored terrain mark');
    out.push(m);
  }
  return {area,version,width,height,marks:out};
}
function displayOnly(input:unknown) {
  if(!record(input,['profile','town','creek'])||own(input,'profile')!==BASELINE)
    throw new Error('Explicit public Dawn–Creek terrain baseline required');
  const town=layout(own(input,'town'),'dawn-town','dawn-town-first-shift@1',32,24);
  const creek=layout(own(input,'creek'),'creek-bay','creek-bay-graybox@2',96,72);
  for(const p of WAYMARKS) {
    const i=p.y*creek.width+p.x;
    if(creek.marks[i]!==p.mark)throw new Error('Missing authored Creek wayfinding marker');
    // #772's board and lamp both already contain the same underlying road.
    // Only this rendering copy loses the generic board/lamp mesh on that cell.
    creek.marks[i]='road';
  }
  return {profile:BASELINE,town,creek};
}

function hasHeader(p:Uint8Array) {
  const d=new DataView(p.buffer,p.byteOffset,p.byteLength);
  return [137,80,78,71,13,10,26,10].every((b,i)=>p[i]===b)&&d.getUint32(8)===13&&d.getUint32(12)===0x49484452
    &&d.getUint32(16)===SIDE&&d.getUint32(20)===SIDE&&p[24]===8&&p[25]===6&&p[26]===0&&p[27]===0&&p[28]===0;
}
function knownManifest(input:unknown) {
  const m=row(input), page=row(m?.page), size=row(page?.size);
  if(m?.schema!=='r2.creek-courier-wayfinding-art.candidate@1' || page?.file!=='r2-creek-courier-alpha-v1.png'
    ||page.format!=='RGBA8888'||page.coordinates!=='top-left-pixels'||page.sha256!==PNG||page.bytes!==51087
    ||page.alphaTransparentRimMinPx!==RIM||size?.w!==SIDE||size.h!==SIDE
    ||!Array.isArray(m.frames)||m.frames.length!==WAYMARKS.length) return false;
  const entries:unknown[]=m.frames;
  return WAYMARKS.every((p,i)=>{
    const f=row(entries[i]), rect=row(f?.frame), anchor=row(f?.visualAnchorPx), alpha=row(f?.alphaBoundsPxInFrame);
    const [x,y,w,h,nonzero,solid]=p.ink;
    return f?.key===PREFIX+p.id&&rect?.x===p.ax&&rect.y===p.ay&&rect.w===CELL&&rect.h===CELL
      &&anchor?.x===CELL/2&&anchor.y===FOOT_Y&&alpha?.x===x&&alpha.y===y&&alpha.w===w&&alpha.h===h
      &&alpha.nonzeroPixels===nonzero&&alpha.solidPixels===solid;
  });
}
function crop(rgba:Uint8Array,p:Waymark) {
  const pixels=new Uint8Array(CELL*CELL*4);
  let left=CELL,top=CELL,right=-1,bottom=-1,count=0,solid=0;
  for(let y=0;y<CELL;y++) {
    const start=((p.ay+y)*SIDE+p.ax)*4, line=rgba.subarray(start,start+CELL*4);
    // Encode lower-left Texture UV explicitly; no driver unpack flip needed.
    pixels.set(line,(CELL-1-y)*CELL*4);
    for(let x=0;x<CELL;x++) {
      const a=line[x*4+3]!;
      if(a===0)continue;
      if(x<RIM||y<RIM||x>=CELL-RIM||y>=CELL-RIM)throw new Error('Unexpected Creek art alpha rim');
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
      count++;if(a>=192)solid++;
    }
  }
  const actual=[left,top,right-left+1,bottom-top+1,count,solid];
  if(!actual.every((value,i)=>value===p.ink[i]))throw new Error('Unexpected Creek art alpha frame');
  return pixels;
}

type Disposable={dispose():void};
type Texture=Disposable&{
  magFilter:number;minFilter:number;generateMipmaps:boolean;flipY:boolean;premultiplyAlpha:boolean;colorSpace:string;needsUpdate:boolean;
};
type Position={set(x:number,y:number,z:number):unknown};
type Sprite={
  name:string;position:Position;scale:Position;center:{set(x:number,y:number):unknown};
};
type TerrainRoot=Parameters<typeof mountDawnCreekTerrainStage>[2][Area];
type Group=TerrainRoot&{add(sprite:Sprite):unknown};
type Backend={
  Group:new()=>Group; DataTexture:new(data:Uint8Array,w:number,h:number)=>Texture;
  SpriteMaterial:new(params:{map:Texture;transparent:true;depthWrite:false})=>Disposable;
  Sprite:new(material:Disposable)=>Sprite; NearestFilter:number; SRGBColorSpace:'srgb';
};
function backend(value:unknown):value is Backend {
  const b=row(value);
  return !!b&&typeof b.Group==='function'&&typeof b.DataTexture==='function'&&typeof b.SpriteMaterial==='function'
    &&typeof b.Sprite==='function'&&Number.isInteger(b.NearestFilter)&&b.SRGBColorSpace==='srgb';
}
const safe=(fn:()=>unknown)=>{try{fn();}catch{/* keep releasing other owned handles */}};

export async function buildR2CreekCourierWayfindingStage(
  mode:typeof MODE,three:unknown,baseline:unknown,manifest:Uint8Array,png:Uint8Array,decode:R2AtlasPngDecoder,
) {
  if(mode!==MODE||!backend(three)||typeof decode!=='function')throw new Error('Explicit detached Creek wayfinding backend required');
  const terrainInput=displayOnly(baseline);
  if(!(manifest instanceof Uint8Array)||manifest.byteLength!==9251||!(png instanceof Uint8Array)||png.byteLength!==51087)
    throw new Error('Expected the reviewed Creek art original bytes');
  const pngBytes=Uint8Array.from(png), manifestBytes=Uint8Array.from(manifest), subtle=globalThis.crypto?.subtle;
  if(!subtle||!hasHeader(pngBytes))throw new Error('Expected the reviewed Creek art PNG profile');
  const digest=async(b:Uint8Array<ArrayBuffer>)=>Array.from(new Uint8Array(await subtle.digest('SHA-256',b)),
    v=>v.toString(16).padStart(2,'0')).join('');
  const [m,p]=await Promise.all([digest(manifestBytes),digest(pngBytes)]);
  if(m!==MANIFEST||p!==PNG)throw new Error('Creek art original digest mismatch');
  if(!knownManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifestBytes))))
    throw new Error('Creek art manifest geometry mismatch');
  const decoded=await decode(pngBytes), raw=decoded.rgba;
  if(decoded.width!==SIDE||decoded.height!==SIDE||!(raw instanceof Uint8Array)||raw.byteLength!==SIDE*SIDE*4)
    throw new Error('Wrong Creek art RGBA decode');
  const rgba=Uint8Array.from(raw), crops=WAYMARKS.map(p=>crop(rgba,p));

  const t=three, town=new t.Group(), creek=new t.Group(), overlay=new t.Group(), resources:Disposable[]=[];
  const roots=Object.freeze({'dawn-town':town,'creek-bay':creek});
  overlay.name='creek-bay:courier-wayfinding';
  let terrain:ReturnType<typeof mountDawnCreekTerrainStage>|null=null,disposed=false;
  function dispose() {
    if(disposed)return;
    disposed=true;
    safe(()=>terrain?.dispose());terrain=null;
    safe(()=>overlay.removeFromParent());safe(()=>overlay.clear());
    for(const o of resources.reverse())safe(()=>o.dispose());
    resources.length=0;
    safe(()=>town.removeFromParent());safe(()=>creek.removeFromParent());
  }
  try {
    for(const [i,p] of WAYMARKS.entries()) {
      const texture=new t.DataTexture(crops[i]!,CELL,CELL);
      resources.push(texture);
      texture.minFilter=t.NearestFilter;texture.magFilter=t.NearestFilter;
      texture.generateMipmaps=false;texture.premultiplyAlpha=false;texture.flipY=false;
      texture.colorSpace=t.SRGBColorSpace;texture.needsUpdate=true;
      const material=new t.SpriteMaterial({map:texture,transparent:true,depthWrite:false});
      resources.push(material);
      const sprite=new t.Sprite(material);
      const scale=CELL*Math.min(p.maxWidth/p.ink[2],p.maxHeight/p.ink[3]);
      sprite.name=p.id;sprite.position.set(p.x+.5,p.y+.5,0);
      sprite.center.set(.5,1-FOOT_Y/CELL);sprite.scale.set(scale,scale,1);
      overlay.add(sprite);
    }
    terrain=mountDawnCreekTerrainStage(three,terrainInput,roots);
    creek.add(overlay);
    return Object.freeze({roots,dispose});
  } catch(error){dispose();throw error;}
}
