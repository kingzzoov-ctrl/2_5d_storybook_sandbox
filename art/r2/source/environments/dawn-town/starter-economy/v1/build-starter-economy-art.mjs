#!/usr/bin/env node
// Closed, offline vector-to-RGBA exporter for the original Dawn starter art only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const dir = fileURLToPath(new URL('.', import.meta.url));
const sourceName = 'starter-economy-originals-v1.svg';
const imageName = 'r2-dawn-starter-economy-alpha-v1.png';
const manifestName = 'r2-dawn-starter-economy-art-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const size = 512;

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const baseWide={x:128,y:208},baseSmall={x:64,y:104},iconOrigin={x:64,y:64};
const plan = [
  ['wood-bench',0,0,256,['trestle-and-legs','table-and-apron','workshop-clamp'],'wooden craft desk, not a forge',baseWide],
  ['berry-vat',256,0,256,['wet-work-base','staved-pot','recessed-berry-rim'],'rounded open dye vat; illustration, not potion state',baseWide],
  ['forked-windfall',0,256,128,['branch-outline','grain-specks'],'loose branch visual, not living tree',baseSmall],
  ['mica-pebbles',128,256,128,['overlapping-stones','mica-faces'],'barehand round stones, not ore',baseSmall],
  ['soft-practice-post',256,256,128,['wood-footing','wrapped-soft-pad'],'static padded cloth atop a post',baseSmall],
  ['berry-editorial-bottle',384,256,128,['blown-glass','stopper-and-blank-band'],'standalone sample illustration, not a recipe or reward',iconOrigin]
];
function requireArt(ok, why) { if (!ok) throw new Error(why); }

function verifyVectors(svg) {
  const root = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">\n';
  requireArt(svg.startsWith(root) && svg.endsWith('</svg>\n') && svg.length <= 18_000, 'unexpected atlas root');
  const lines = svg.slice(root.length,-'</svg>\n'.length).trimEnd().split('\n');
  let at=0;
  function checkShape(row) {
    const fit = /^    <(path|ellipse)((?: [a-z-]+="[^"<>&\r\n]*")+)\/>$/.exec(row);
    requireArt(fit,'foreign shape, text, action or external reference');
    const attrs = new Map();
    for (const [,key,val] of fit[2].matchAll(/ ([a-z-]+)="([^"]*)"/g)) {
      requireArt(!attrs.has(key),'duplicate SVG attribute'); attrs.set(key,val);
    }
    const isPath=fit[1]==='path';
    const fields=isPath?['d','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin']:['cx','cy','rx','ry','fill'];
    requireArt([...attrs.keys()].every(key=>fields.includes(key)),'unapproved vector attribute');
    const paint=key=>requireArt(attrs.get(key)==='none'||/^#[0-9a-f]{6}$/.test(attrs.get(key)??''),'nonliteral art paint');
    const number=(key,min,max)=>requireArt(/^\d+(?:\.\d+)?$/.test(attrs.get(key)??'')&&+attrs.get(key)>=min&&+attrs.get(key)<=max,'invalid '+key);
    paint('fill');
    if (isPath) {
      requireArt(/^M[MmLlHhVvCcSsQqTtAaZz0-9 .,+-]{5,650}$/.test(attrs.get('d')??''),'invalid local path');
      if (attrs.has('stroke')) {
        paint('stroke');number('stroke-width',.87,3.4);
        requireArt(attrs.get('stroke-linecap')==='round'&&attrs.get('stroke-linejoin')==='round','unknown stroke boundary');
      } else requireArt(![...attrs.keys()].some(key=>key.startsWith('stroke')),'orphan stroke attribute');
    } else {
      for (const key of ['cx','cy']) number(key,12,244);
      for (const key of ['rx','ry']) number(key,1,4);
    }
  }
  const frames=plan.map(([id,x,y,side,roles,brief,anchor])=>{
    requireArt(lines[at++]==='<g id="'+id+'" transform="translate('+x+' '+y+')">','missing or shifted prop cell: '+id);
    const components=roles.map(role=>{
      const key=id+'-'+role;
      requireArt(lines[at++]==='  <g id="'+key+'">','unowned or missing editable material group: '+key);
      let shapes=0;
      while(at<lines.length&&lines[at]!=='  </g>'){checkShape(lines[at++]);shapes++;}
      requireArt(lines[at++]==='  </g>'&&shapes>=4&&shapes<=12,'incomplete component: '+key);
      return { role, sourceGroup:key, shapes };
    });
    requireArt(lines[at++]==='</g>','unbound art in '+id);
    return { id, brief, frame:{x,y,w:side,h:side}, anchor, components };
  });
  requireArt(at===lines.length,'unexpected art beyond the six original cells');
  return frames;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let b = 0; b < 8; b++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function crc32(bytes) {
  let acc = 0xffffffff;
  for (const b of bytes) acc = (acc >>> 8) ^ crcTable[(acc ^ b) & 255];
  return (acc ^ 0xffffffff) >>> 0;
}
function rasterPixels(bytes) {
  requireArt(bytes.length >= 2000 && bytes.length <= 205_000 &&
    bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'invalid PNG header or encoded limit');
  const idat = [];
  let cursor = 8, ihdr = false, ended = false;
  while (cursor < bytes.length) {
    requireArt(cursor + 12 <= bytes.length && !ended, 'truncated or extra PNG chunks');
    const len = bytes.readUInt32BE(cursor), end = cursor + 12 + len;
    requireArt(end <= bytes.length, 'truncated PNG payload');
    const type = bytes.toString('ascii', cursor + 4, cursor + 8), c = bytes.subarray(cursor + 8, end - 4);
    requireArt(crc32(bytes.subarray(cursor + 4, end - 4)) === bytes.readUInt32BE(end - 4), 'PNG chunk CRC mismatch');
    if (type === 'IHDR' && cursor === 8) {
      requireArt(len === 13 && c.readUInt32BE() === size && c.readUInt32BE(4) === size &&
        c.subarray(8).equals(Buffer.from([8,6,0,0,0])), 'expected non-interlaced 8-bit RGBA');
      ihdr = true;
    } else {
      requireArt(ihdr, 'unexpected PNG chunk before IHDR');
      if (type === 'IDAT') idat.push(c);
      else if (type === 'pHYs') requireArt(len === 9, 'bad pixel density metadata');
      else if (type === 'tEXt') requireArt(c.equals(Buffer.from('Software\0www.inkscape.org')), 'unexpected PNG text');
      else if (type === 'IEND') { requireArt(len === 0 && idat.length, 'invalid PNG ending'); ended = true; }
      else requireArt(false, 'unreviewed metadata: ' + type);
    }
    cursor = end;
  }
  requireArt(ended && cursor === bytes.length, 'incomplete PNG');
  const stride = size * 4, length = size * (stride + 1);
  const rows = inflateSync(Buffer.concat(idat), { maxOutputLength: length });
  requireArt(rows.length === length, 'invalid RGBA scanlines');
  const rgba = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const root = y * (stride + 1), kind = rows[root];
    requireArt(kind <= 4, 'unknown PNG filter');
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x, a = x >= 4 ? rgba[i-4] : 0, b = y ? rgba[i-stride] : 0, c = y && x >= 4 ? rgba[i-stride-4] : 0;
      const p = a + b - c, pa = Math.abs(p-a), pb = Math.abs(p-b), pc = Math.abs(p-c);
      const guess = kind === 0 ? 0 : kind === 1 ? a : kind === 2 ? b : kind === 3 ? (a+b) >> 1 :
        pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      rgba[i] = (rows[root + x + 1] + guess) & 255;
    }
  }
  return rgba;
}


function verifyArt(pixels,frames) {
  const alpha=(p,x,y)=>pixels[((p.frame.y+y)*size+p.frame.x+x)*4+3];
  const solid=192;
  const [bench,vat,branch,pebbles,post,icon]=frames;
  function walk(mask,n) {
    const start=mask.findIndex(x=>x);
    requireArt(start>=0,'missing silhouette');
    const visited=new Uint8Array(mask.length), stack=[start]; visited[start]=1;
    let seen=0;
    while(stack.length){
      const i=stack.pop(),x=i%n,y=Math.floor(i/n); seen++;
      const next=[];
      if(x)next.push(i-1);if(x<n-1)next.push(i+1);
      if(y)next.push(i-n);if(y<n-1)next.push(i+n);
      for(const j of next)if(mask[j]&&!visited[j]){visited[j]=1;stack.push(j);}
    }
    return seen;
  }
  for (const f of frames) {
    const n=f.frame.w, mask=new Uint8Array(n*n);
    let x0=n,y0=n,x1=-1,y1=-1,ink=0,heavy=0,contact=0;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const a=alpha(f,x,y);
      if(!a)continue;
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);ink++;
      if(a>=solid){
        mask[y*n+x]=1;heavy++;
        if(f!==icon&&y===(n===256?205:103))contact++;
      }
    }
    const guard=Math.min(x0,y0,(n-1)-x1,(n-1)-y1), connected=walk(mask,n);
    requireArt(guard>=12&&heavy>900&&ink>heavy&&connected>=heavy-2,'art cell clipped, empty or has a detached shape: '+f.id);
    if(f!==icon)requireArt(contact>=18&& y1>=f.anchor.y-1&&y1<=f.anchor.y+3,'painted base does not meet the visual foot line: '+f.id);
    if(f===branch||f===pebbles) requireArt(y1-y0+1<=42&&x1-x0+1>=68,'loose resource is not a low ground shape: '+f.id);
    if(f===post)requireArt(y1-y0+1>=66&&x1-x0+1<=54,'practice prop must be a narrow soft upright, not a new obstacle');
    if(f===bench||f===vat)requireArt(y1-y0+1>=100&&x1-x0+1>=140,'workstation primary shape collapsed');
    if(f===icon)requireArt(Math.abs((x0+x1)/2-f.anchor.x)<=4&&Math.abs((y0+y1)/2-f.anchor.y)<=4,'bottle glyph no longer has its art-only central origin');
    f.alphaBoundsPxInFrame={x:x0,y:y0,w:x1-x0+1,h:y1-y0+1,guardPx:guard,nonzeroPixels:ink,solidPixels:heavy,connectedPixels:connected};
    if(f!==icon)f.paintedBaseSample=contact;
  }
  for(let y=384;y<size;y++) for(let x=0;x<size;x++)
    requireArt(pixels[(y*size+x)*4+3]===0,'unexpected art in intentionally empty row');
  const atSize=(frame, span)=>{
    const n=frame.frame.w, mask=new Uint8Array(span*span);
    for(let y=0;y<span;y++)for(let x=0;x<span;x++)
      mask[y*span+x]=alpha(frame,Math.floor((x+.5)*n/span),Math.floor((y+.5)*n/span))>=solid?1:0;
    return mask;
  };
  const props=frames.filter(p=>p!==icon);
  const worldFeatureProof=[60,90,120].map(framePixels=>{
    const masks=props.map(p=>atSize(p,framePixels)), pairs=[];
    for(let i=0;i<props.length;i++) for(let j=i+1;j<props.length;j++){
      let xor=0,union=0;
      for(let k=0;k<masks[i].length;k++){xor+=masks[i][k]^masks[j][k];union+=masks[i][k]|masks[j][k];}
      requireArt(union>=220&&xor/union>=.36,'monochrome world-prop silhouette not distinct');
      pairs.push({a:props[i].id,b:props[j].id,shapeDifferencePixels:xor,unionPixels:union});
    }
    return {framePixels,pairs};
  });
  const iconShapeProof=[24,32,48].map(framePixels=>{
    const m=atSize(icon,framePixels), opaque=m.reduce((n,b)=>n+b,0);
    const width=y=>{
      const row=Math.round(y*framePixels/128-.5);
      return m.subarray(row*framePixels,(row+1)*framePixels).reduce((n,b)=>n+b,0);
    };
    const neckWidthPx=width(29),bellyWidthPx=width(84);
    requireArt(opaque>=framePixels*framePixels*.22&&neckWidthPx>=3&&bellyWidthPx>=neckWidthPx*2,'bottle silhouette not retained as a small static icon');
    return {framePixels,opaque,neckWidthPx,bellyWidthPx};
  });
  return {solidAlphaThreshold:solid,worldFeatureProof,iconShapeProof};
}
function main() {
  const args=process.argv.slice(2), check=args.length===1&&args[0]==='--check',
    emit=args.length===2&&args[0]==='--emit'&&isAbsolute(args[1]);
  requireArt(check||emit,'use --check or --emit /absolute/existing-empty-directory');
  if(emit) requireArt(lstatSync(args[1]).isDirectory()&&readdirSync(args[1]).length===0,'require a genuinely empty output path');
  const src=readFileSync(join(dir,sourceName)),parts=verifyVectors(src.toString('utf8'));
  const v=spawnSync('inkscape',['--version'],{encoding:'utf8',timeout:10_000});
  requireArt(v.status===0&&v.stdout.trim()===engine,'exact offline compiler is required');
  const inner=mkdtempSync(join(tmpdir(),'r2-dawn-starter-art-'));
  try{
    const svg=join(inner,sourceName),png=join(inner,imageName);
    writeFileSync(svg,src,{flag:'wx'});
    const x=spawnSync('inkscape',[svg,'--export-area-page','--export-background-opacity=0','--export-filename='+png],
      {encoding:'utf8',timeout:30_000});
    requireArt(x.status===0,'Inkscape export failed: '+(x.stderr??'').trim());
    const rgba=readFileSync(png),proof=verifyArt(rasterPixels(rgba),parts);
    const metadata=Buffer.from(JSON.stringify({
      schema:'r2.dawn-starter-economy-art.candidate@1', status:'project-original-offline-art-candidate',
      source:{file:sourceName,sha256:digest(src),exporter:'build-starter-economy-art.mjs',engine,provenance:'original editable vector; no existing image or external art inputs'},
      page:{file:imageName,format:'RGBA8888',size:{w:size,h:size},bytes:rgba.length,sha256:digest(rgba),baseDecodeBytes:size*size*4,
        coordinates:'top-left-pixels',layout:'2x256 north row; 4x128 below; last 128px fully transparent',minimumRimPx:12,
        samplerProposal:{mag:'nearest',min:'nearest',generateMipmaps:false,srgb:true,flipY:true,alpha:'straight'}},
      art:{palette:'sunlit-pine-blue-glaze-starter',limits:'No current stock/resource hints, gatherable quantities, active ID, position, match, UI or game assignment; nothing grants availability, crafting, recipe, health, combat, permission, animation, terrain or persistence.'},
      frames:parts.map(({id,anchor,...f})=>({key:'r2.dawnStarter.art.v1.'+id,anchorPx:anchor,anchorRole:id==='berry-editorial-bottle'?'static-icon-center-only':'visual-placement-only',...f})),
      offlineShapeChecks:proof,
    },null,2)+'\n');
    if(check){
      requireArt(readFileSync(join(dir,imageName)).equals(rgba),'sealed PNG does not match offline rebuild');
      requireArt(readFileSync(join(dir,manifestName)).equals(metadata),'sealed manifest does not match offline rebuild');
    }else{
      writeFileSync(join(args[1],imageName),rgba,{flag:'wx'});
      writeFileSync(join(args[1],manifestName),metadata,{flag:'wx'});
    }
    console.log('5 world-origin originals + 1 standalone bottle art icon, '+rgba.length+' B SHA '+digest(rgba));
    console.log(JSON.stringify({bounds:parts.map(f=>[f.id,f.alphaBoundsPxInFrame]),worldMin:proof.worldFeatureProof.map(d=>[d.framePixels,Math.min(...d.pairs.map(p=>p.shapeDifferencePixels/p.unionPixels))]),icon:proof.iconShapeProof}));
  }finally{
    for(const name of [sourceName,imageName])rmSync(join(inner,name),{force:true});
    rmdirSync(inner);
  }
}
try{main();}catch(error){console.error(String(error));process.exitCode=1;}
