/**
 * Compose only reviewed R2 neutral artwork into an owned, detached Three
 * sprite. Serving art, browser decoding, actor identity, authorization and
 * scene activation are deliberately outside this module.
 */
import type {
  R2AtlasMaterial, R2AtlasPngDecoder, R2AtlasSprite, R2AtlasTexture,
} from './r2_actor_atlas.ts';

const RIG = '0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457';
const STAGES = ['ADULT','CHILD'] as const;
const DIRECTIONS = ['S','E','N','W'] as const;
const VISIBLE = ['S','E','W'] as const;
const MOUTHS = ['rest-01','smile-01'] as const;
const FACE_CHOICES = [
  ['eyes','open-01'],['brows','steady-01'],['nose','soft-01'],['mouth','rest-01'],['mouth','smile-01'],
] as const;
const DRAW_SOURCE = 'r2-reviewed-layered-art@1';
const FOOT = {x:64,y:109};
const SIDE = 128;
const PINS = {
  back: {
    w:512,h:512, jsonSize:16958, pngSize:60925,
    jsonSha:'a0a650a2ddf5e9a98118637acdf3ac61e4fc4648cad4ae9c300332fc8c2e4101',
    pngSha:'2b1512cc8e7108e4212e51fb629d90374a1dd2f64ae9ef8a11c14f6c3a633aac',
  },
  face: {
    w:512,h:256, jsonSize:38316, pngSize:4821,
    jsonSha:'dbdd10d2b2c43b87f0df1712631ca1b325d6bee939bdf493168b4792098a5d0b',
    pngSha:'4c3bc18301e6b34862dd292357d70b0c73c75cd984835dfb202df3ab90c05a44',
  },
} as const;
type Page = keyof typeof PINS;
type Stage = typeof STAGES[number];
type Direction = typeof DIRECTIONS[number];
type Mouth = typeof MOUTHS[number];
type Row = Record<string,unknown>;
interface Rect { readonly x:number; readonly y:number; readonly w:number; readonly h:number }
interface FaceFrame { readonly rect:Rect; readonly crop:Rect }
interface Indexed {
  readonly neutral:ReadonlyMap<string,Rect>;
  readonly face:ReadonlyMap<string,FaceFrame>;
}

export interface R2LayeredFilePair { readonly manifest:Uint8Array; readonly png:Uint8Array }
export interface R2LayeredArtFiles { readonly back:R2LayeredFilePair; readonly face:R2LayeredFilePair }
/** Art choice only. No person, inventory, saved descriptor, or actor revision. */
export interface R2LayeredArtDraw {
  readonly source:'r2-reviewed-layered-art@1';
  readonly stage:string;
  readonly direction:string;
  readonly pose:string;
  readonly mouth:string|null;
}
export interface R2LayeredArtFoot { readonly x:number; readonly y:number; readonly z:number }

interface LayeredSprite extends R2AtlasSprite {
  readonly position:{set(x:number,y:number,z:number):unknown};
  removeFromParent():unknown;
}
interface ThreeArt {
  readonly NearestFilter:number;
  readonly SRGBColorSpace:'srgb';
  readonly DataTexture:new(pixels:Uint8Array,w:number,h:number)=>R2AtlasTexture;
  readonly SpriteMaterial:new(options:{map:R2AtlasTexture;transparent:true})=>R2AtlasMaterial;
  readonly Sprite:new(material:R2AtlasMaterial)=>LayeredSprite;
}
export interface R2LayeredArtView {
  readonly sprite:LayeredSprite;
  /** Detach this sprite only. The pack still owns its shared material. */
  detach():void;
}
export interface R2LayeredActorArt {
  createView(spec:R2LayeredArtDraw, foot:R2LayeredArtFoot, worldSize:number):R2LayeredArtView|null;
  /** Detach only this pack's views; release material/texture once per prepared variant. */
  dispose():void;
}
const row = (v:unknown):Row|null =>
  typeof v==='object' && v!==null && !Array.isArray(v) ? v as Row : null;
function oneOf<const T extends readonly string[]>(v:T,x:unknown):x is T[number] {
  return typeof x==='string' && v.some(a=>a===x);
}
function threeArt(v:unknown):v is ThreeArt {
  const t=row(v);
  return !!t && Number.isInteger(t.NearestFilter) && t.SRGBColorSpace==='srgb'
    && typeof t.DataTexture==='function' && typeof t.SpriteMaterial==='function' && typeof t.Sprite==='function';
}
function tuple(v:unknown, want:readonly string[]):boolean {
  return Array.isArray(v) && v.length===want.length && v.every((q,i)=>q===want[i]);
}
function exactPair(v:unknown,x:number,y:number):boolean {
  const p=row(v); return !!p && p.x===x && p.y===y;
}
function sized(v:unknown,w:number,h:number):boolean {
  const p=row(v); return !!p && p.w===w && p.h===h;
}
function rectAt(v:unknown,r:Rect):boolean {
  return exactPair(v,r.x,r.y) && sized(v,r.w,r.h);
}
function realFrame(v:Row,stage:Stage,direction:Direction):boolean {
  return v.stage===stage && v.direction===direction && sized(v.sourceSize,SIDE,SIDE) && exactPair(v.footPx,FOOT.x,FOOT.y);
}
const rect = (i:number,span:number,cols:number):Rect => ({
  x:i%cols*span,y:Math.floor(i/cols)*span,w:span,h:span,
});
const backKey = (s:Stage,d:Direction,p:'back'|'front')=>'r2.neutralBacking.v1.'+s+'.'+d+'.'+p;
const faceKey = (s:Stage,d:Direction,slot:string,family:string) => 'r2.face.v1.'+s+'.'+slot+'.'+family+'.'+d;

function pageRecord(v:unknown,k:Page):boolean {
  const r=row(v),p=PINS[k];
  return !!r && sized(r,p.w,p.h) && r.sha256===p.pngSha && r.byteLength===p.pngSize
    && r.format==='RGBA8888' && r.minTransparentRimPx===4;
}
function indexManifests(back:unknown, face:unknown):Indexed|null {
  const b=row(back), f=row(face);
  if (!b || !f || b.schema!=='r2.neutral-backing-front.candidate@1' || f.schema!=='r2.face-components.candidate@1'
    || row(b.pinnedRig)?.sha256!==RIG || row(f.inheritOnlyArtRig)?.sha256!==RIG
    || !pageRecord(b.page,'back') || !pageRecord(f.page,'face')) return null;
  const contract=row(b.artContract), policy=row(f.groupPolicy);
  if (!contract || !policy || !tuple(contract.stack,['back','face','front']) || contract.facePlane!=='reserved-unfilled'
    || !tuple(policy.visibleDirections,VISIBLE) || !tuple(policy.hiddenDirections,['N'])
    || !Array.isArray(b.frames) || b.frames.length!==16 || !Array.isArray(f.frames) || f.frames.length!==30) return null;
  const neutral = new Map<string,Rect>(), parts = new Map<string,FaceFrame>();
  for (const stage of STAGES) for (const dir of DIRECTIONS) for (const plane of ['back','front'] as const) {
    const key=backKey(stage,dir,plane), r=rect(neutral.size,128,4), item=row(b.frames[neutral.size]);
    if (!item || item.key!==key || !realFrame(item,stage,dir) || item.pose!=='idle'
      || item.plane!==plane || !rectAt(item.frame,r)) return null;
    neutral.set(key,r);
  }
  for (const stage of STAGES) for (const [slot,family] of FACE_CHOICES) for (const dir of VISIBLE) {
    const key=faceKey(stage,dir,slot,family), frame=rect(parts.size,64,8), item=row(f.frames[parts.size]);
    const crop={x:32,y:stage==='ADULT'?4:20,w:64,h:64};
    if (!item || item.key!==key || !realFrame(item,stage,dir) || item.slot!==slot || item.family!==family
      || !rectAt(item.frame,frame) || !rectAt(item.crop,crop)) return null;
    parts.set(key,{rect:frame,crop});
  }
  return {neutral,face:parts};
}
function approvedHeader(bytes:Uint8Array,page:Page):boolean {
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength), p=PINS[page];
  return [137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((n,i)=>bytes[i]===n)
    && v.getUint32(16)===p.w && v.getUint32(20)===p.h
    && bytes[24]===8 && bytes[25]===6 && bytes[26]===0 && bytes[27]===0 && bytes[28]===0;
}
function owned(v:unknown,size:number):Uint8Array<ArrayBuffer>|null {
  return v instanceof Uint8Array && v.byteLength===size ? Uint8Array.from(v) : null;
}
function visibleGuard(pixels:Uint8Array,width:number,frames:Iterable<Rect>):boolean {
  for (const r of frames) {
    let visible=false;
    for (let y=0;y<r.h;y++) for (let x=0;x<r.w;x++) {
      const a=pixels[((r.y+y)*width+r.x+x)*4+3]!;
      if (!a) continue;
      if (x<4 || y<4 || x>=r.w-4 || y>=r.h-4) return false;
      visible ||= a>=128;
    }
    if (!visible) return false;
  }
  return true;
}
function emptyFaceSlots(pixels:Uint8Array):boolean {
  for (let y=192;y<256;y++) for (let x=384;x<512;x++) if (pixels[(y*512+x)*4+3]!==0) return false;
  return true;
}
// Source-over on straight sRGB sample bytes. All layers use the very same
// 128x128 top-left canvas. The crop is placed, not scaled or pre-flipped.
function over(out:Uint8Array,src:Uint8Array,width:number,r:Rect,dx:number,dy:number):void {
  for (let y=0;y<r.h;y++) for (let x=0;x<r.w;x++) {
    const i=((r.y+y)*width+r.x+x)*4, o=((dy+y)*SIDE+dx+x)*4;
    const sa=src[i+3]!;
    if (!sa) continue;
    const da=out[o+3]!, keep=255-sa, a=sa*255+da*keep;
    for (let c=0;c<3;c++) out[o+c]=Math.round((src[i+c]!*sa*255+out[o+c]!*da*keep)/a);
    out[o+3]=Math.round(a/255);
  }
}

function select(v:unknown):{stage:Stage;direction:Direction;mouth:Mouth|null}|null {
  const p=row(v);
  if (!p || Object.keys(p).length!==5 || !['source','stage','direction','pose','mouth'].every(k=>Object.hasOwn(p,k)) || p.source!==DRAW_SOURCE || p.pose!=='idle'
    || !oneOf(STAGES,p.stage) || !oneOf(DIRECTIONS,p.direction)) return null;
  if (p.direction==='N') return p.mouth===null ? {stage:p.stage,direction:'N',mouth:null} : null;
  return oneOf(MOUTHS,p.mouth) ? {stage:p.stage,direction:p.direction,mouth:p.mouth} : null;
}
const finite = (n:number)=>Number.isFinite(n) && Number.isFinite(Math.fround(n));
const tryRelease = (fn:()=>unknown)=>{ try { fn(); } catch { /* still release all other owned handles */ } };

export async function bindR2LayeredActorArt(
  three:unknown, files:R2LayeredArtFiles, decode:R2AtlasPngDecoder,
):Promise<R2LayeredActorArt|null> {
  const subtle=globalThis.crypto?.subtle;
  if (!threeArt(three) || !subtle) return null;
  let frames:Indexed|null;
  let backing:Uint8Array, face:Uint8Array;
  try {
    // Own all four buffers before the first await; approve every byte
    // before invoking either codec. A failure never builds a Three view.
    const bm=owned(files?.back?.manifest,PINS.back.jsonSize), fm=owned(files?.face?.manifest,PINS.face.jsonSize);
    const bp=owned(files?.back?.png,PINS.back.pngSize), fp=owned(files?.face?.png,PINS.face.pngSize);
    if (!bm || !fm || !bp || !fp || !approvedHeader(bp,'back') || !approvedHeader(fp,'face')) return null;
    const digest=async (bytes:Uint8Array<ArrayBuffer>)=>Array.from(new Uint8Array(await subtle.digest('SHA-256',bytes)),
      b=>b.toString(16).padStart(2,'0')).join('');
    const got=await Promise.all([bm,bp,fm,fp].map(digest));
    if (!tuple(got,[PINS.back.jsonSha,PINS.back.pngSha,PINS.face.jsonSha,PINS.face.pngSha])) return null;
    const text=new TextDecoder('utf-8',{fatal:true});
    frames=indexManifests(JSON.parse(text.decode(bm)) as unknown, JSON.parse(text.decode(fm)) as unknown);
    if (!frames) return null;
    const page=async (key:Page, png:Uint8Array):Promise<Uint8Array|null>=>{
      const expect=PINS[key], p=await decode(png);
      return p.width===expect.w && p.height===expect.h ? owned(p.rgba,expect.w*expect.h*4) : null;
    };
    const a=await page('back',bp);
    if (!a) return null;
    const b=await page('face',fp);
    if (!b || !visibleGuard(a,512,frames.neutral.values())
      || !visibleGuard(b,512,Array.from(frames.face.values(),v=>v.rect)) || !emptyFaceSlots(b)) return null;
    backing=a; face=b;
  } catch { return null; }

  const index=frames;
  // At most 14 material/texture pairs: two stages × (3 visible × two mouths + one rear).
  const variants = new Map<string,{texture:R2AtlasTexture;material:R2AtlasMaterial}>();
  const views = new Set<LayeredSprite>();
  let disposed=false;
  return {
    createView(draw,foot,worldSize) {
      if (disposed || !foot || !finite(foot.x) || !finite(foot.y) || !finite(foot.z)
        || !finite(worldSize) || Math.fround(worldSize)<=0) return null;
      const choice=select(draw);
      if (!choice) return null;
      const {stage,direction,mouth}=choice, key=stage+'.'+direction+'.'+(mouth??'none');
      let cached=variants.get(key);
      if (!cached) {
        const back=index.neutral.get(backKey(stage,direction,'back')), front=index.neutral.get(backKey(stage,direction,'front'));
        if (!back || !front) return null;
        const rgba=new Uint8Array(SIDE*SIDE*4);
        over(rgba,backing,512,back,0,0);
        if (mouth!==null) {
          for (const [slot,family] of [['eyes','open-01'],['brows','steady-01'],['nose','soft-01'],['mouth',mouth]] as const) {
            const part=index.face.get(faceKey(stage,direction,slot,family));
            if (!part) return null;
            over(rgba,face,512,part.rect,part.crop.x,part.crop.y);
          }
        }
        over(rgba,backing,512,front,0,0);
        let texture:R2AtlasTexture|undefined;
        try {
          texture=new three.DataTexture(rgba,SIDE,SIDE);
          texture.magFilter=three.NearestFilter; texture.minFilter=three.NearestFilter;
          texture.generateMipmaps=false; texture.flipY=true; texture.premultiplyAlpha=false;
          texture.colorSpace=three.SRGBColorSpace; texture.needsUpdate=true;
          cached={texture,material:new three.SpriteMaterial({map:texture,transparent:true})};
          variants.set(key,cached);
        } catch { const failed=texture; if (failed) tryRelease(()=>failed.dispose()); return null; }
      }
      try {
        const sprite=new three.Sprite(cached.material);
        sprite.center.set(FOOT.x/SIDE,1-FOOT.y/SIDE);
        sprite.scale.set(worldSize,worldSize,1);
        sprite.position.set(foot.x,foot.y,foot.z);
        views.add(sprite);
        return {sprite,detach(){ if (views.delete(sprite)) tryRelease(()=>sprite.removeFromParent()); }};
      } catch { return null; }
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      for (const view of views) tryRelease(()=>view.removeFromParent());
      views.clear();
      for (const {material,texture} of variants.values()) {
        tryRelease(()=>material.dispose());
        tryRelease(()=>texture.dispose());
      }
      variants.clear();
      backing=new Uint8Array(0); face=new Uint8Array(0);
    },
  };
}
