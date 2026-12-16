#!/usr/bin/env node
// Closed, offline vector-to-RGBA exporter for four independent art-only props.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const dir = fileURLToPath(new URL('.', import.meta.url));
const sourceName = 'cloud-dock-originals-v1.svg';
const imageName = 'r2-cloud-dock-alpha-v1.png';
const manifestName = 'r2-cloud-dock-art-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const size = 512, cell = 256, rim = 12;
const visualAnchor = { x:128, y:208 };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const plan = [
  ['windward-fan-board',0,0,['twin-post-footing','suspended-sail-shape','rope-trims'],'tall twin posts and folded sail crest, no active signal'],
  ['leeward-stone-board',256,0,['squared-stone-base','stone-square-plaque','fixed-anchor-relief'],'squat square stone board with anchor carving'],
  ['low-rope-return-lamp',0,256,['low-round-footing','wrapped-rope-and-cap','quiet-frosted-glass'],'low rope-wrapped floor lantern, no light effect'],
  ['fixed-wind-screen',256,256,['stone-weight-feet','unbroken-slat-wall','cap-and-ties'],'solid slatted wind screen with no door'],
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
        paint('stroke');number('stroke-width',1.2,3.4);
        requireArt(attrs.get('stroke-linecap')==='round'&&attrs.get('stroke-linejoin')==='round','unknown stroke boundary');
      } else requireArt(![...attrs.keys()].some(key=>key.startsWith('stroke')),'orphan stroke attribute');
    } else {
      for (const key of ['cx','cy']) number(key,12,244);
      for (const key of ['rx','ry']) number(key,1,4);
    }
  }
  const frames=plan.map(([id,x,y,roles,brief])=>{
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
    return { id, brief, frame:{x,y,w:cell,h:cell}, components };
  });
  requireArt(at===lines.length,'unexpected art beyond the four original cells');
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

function verifyPixels(pixels,frames) {
  const threshold=192;
  const alpha=(p,x,y)=>pixels[((p.frame.y+y)*size+p.frame.x+x)*4+3];
  function connected(mask) {
    const a=mask.findIndex(n=>n===1);
    requireArt(a>=0,'absent solid silhouette');
    const seen=new Uint8Array(mask.length), stack=[a]; seen[a]=1; let n=0;
    while (stack.length) {
      const p=stack.pop(), x=p%cell, y=Math.floor(p/cell); n++;
      const around=[]; if(x)around.push(p-1);if(x<cell-1)around.push(p+1);
      if(y)around.push(p-cell);if(y<cell-1)around.push(p+cell);
      for(const i of around) if(mask[i]&&!seen[i]){seen[i]=1;stack.push(i);}
    }
    return n;
  }
  for (const frame of frames) {
    const low=frame.id==='low-rope-return-lamp';
    let minX=cell,minY=cell,maxX=-1,maxY=-1, ink=0,solid=0, contact=0;
    const mask=new Uint8Array(cell*cell);
    for(let y=0;y<cell;y++)for(let x=0;x<cell;x++){
      const a=alpha(frame,x,y);
      if(!a)continue;
      minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      ink++;
      if(a>=threshold) {
        solid++;mask[y*cell+x]=1;
        if(y===205 && x>=51 && x<=205) contact++;
      }
    }
    const guard=Math.min(minX,minY,cell-1-maxX,cell-1-maxY);
    const height=maxY-minY+1;
    requireArt(solid>(low?1700:9000)&&solid<ink&&guard>=rim&&contact>=15&&maxY>=207&&maxY<=211,
      'missing base, alpha outlines or guarded tile: '+frame.id);
    const sameComponent=connected(mask);
    requireArt(sameComponent>=solid-1,'prop art has detached silhouettes: '+frame.id);
    if(low)requireArt(minY>=149&&height<=64&&maxX-minX<=78,'return lantern art implies a tall obstruction');
    else requireArt(height>=100,'original height family has collapsed: '+frame.id);
    frame.alphaBoundsPxInFrame={x:minX,y:minY,w:maxX-minX+1,h:height,marginPx:guard,nonzeroPixels:ink,solidPixels:solid,connectedPixels:sameComponent};
    frame.paintedBaseSample=contact;
  }
  const fan=frames[0],screen=frames[3];
  let fanTwinPostTransparentPixels=0, screenOpaqueFacePixels=0;
  for(let y=161;y<192;y++)for(let x=116;x<140;x++)if(alpha(fan,x,y)===0)fanTwinPostTransparentPixels++;
  for(let y=112;y<157;y++)for(let x=73;x<182;x++)if(alpha(screen,x,y)===255)screenOpaqueFacePixels++;
  requireArt(fanTwinPostTransparentPixels>=600,'windward sign lost its negative-space twin posts');
  requireArt(screenOpaqueFacePixels===4905,'screen acquired an unintended opening through the face');
  const bySize=[60,90,120].map(framePixels=>{
    const masks=frames.map(f=>new Uint8Array(framePixels*framePixels));
    for(let y=0;y<framePixels;y++)for(let x=0;x<framePixels;x++){
      const px=Math.floor((x+.5)*cell/framePixels),py=Math.floor((y+.5)*cell/framePixels);
      frames.forEach((p,i)=>{ masks[i][y*framePixels+x]=alpha(p,px,py)>=threshold?1:0; });
    }
    const pairs=[];
    for(let a=0;a<frames.length;a++)for(let b=a+1;b<frames.length;b++){
      let union=0,xor=0;
      for(let i=0;i<masks[a].length;i++) {union+=masks[a][i]|masks[b][i];xor+=masks[a][i]^masks[b][i];}
      requireArt(union>=120&&xor/union>=.35,'monochrome prop silhouettes became interchangeable at '+framePixels+'px');
      pairs.push({a:frames[a].id,b:frames[b].id,differentPixels:xor,unionPixels:union});
    }
    return {framePixels,alphaSolidThreshold:threshold,pairs};
  });
  return {bySize,fanTwinPostTransparentPixels,screenOpaqueFacePixels};
}
function main() {
  const a=process.argv.slice(2), check=a.length===1&&a[0]==='--check',
    emit=a.length===2&&a[0]==='--emit'&&isAbsolute(a[1]);
  requireArt(check||emit,'use --check or --emit /absolute/existing-empty-directory');
  if(emit)requireArt(lstatSync(a[1]).isDirectory()&&readdirSync(a[1]).length===0,'require a genuinely empty output directory');
  const bytes=readFileSync(join(dir,sourceName)),plan=verifyVectors(bytes.toString('utf8'));
  const v=spawnSync('inkscape',['--version'],{encoding:'utf8',timeout:10_000});
  requireArt(v.status===0&&v.stdout.trim()===engine,'exact offline compiler is required');
  const d=mkdtempSync(join(tmpdir(),'r2-cloud-dock-art-'));
  try {
    const svg=join(d,sourceName),png=join(d,imageName);
    writeFileSync(svg,bytes,{flag:'wx'});
    const out=spawnSync('inkscape',[svg,'--export-area-page','--export-background-opacity=0','--export-filename='+png],
      {encoding:'utf8',timeout:30_000});
    requireArt(out.status===0,'Inkscape export failed: '+(out.stderr??'').trim());
    const raster=readFileSync(png);
    const measures=verifyPixels(rasterPixels(raster),plan);
    const report={
      schema:'r2.cloud-dock-landmark-art.candidate@1',
      status:'original-region-art-candidate-only',
      source:{file:sourceName,sha256:digest(bytes),exporter:'build-cloud-dock-art.mjs',engine,provenance:'project-original vector; no external art inputs or baked sources'},
      page:{file:imageName,size:{w:size,h:size},format:'RGBA8888',bytes:raster.length,baseDecodeBytes:size*size*4,sha256:digest(raster),alphaTransparentRimMinPx:rim,coordinates:'top-left-pixels',
        samplerProposal:{mag:'nearest',min:'nearest',generateMipmaps:false,srgb:true,flipY:true,alpha:'straight'}},
      art:{frameSize:{w:cell,h:cell},visualAnchorPx:visualAnchor,authorPalette:'salt-air-blue-pale-sail-weathered-wood',
        constraints:'No route direction authority, registered IDs, coordinates, hit geometry, collision, obstruction changes, gate state, switch, wind, weather, timetable, light emitter or renderer attachment. Art only.'},
      frames:plan.map(({id,...frame})=>({key:'r2.cloudDock.art.v1.'+id,visualAnchorPx:visualAnchor,...frame})),
      offlineSilhouetteChecks:measures,
    };
    const metadata=Buffer.from(JSON.stringify(report,null,2)+'\n');
    if(check){
      requireArt(readFileSync(join(dir,imageName)).equals(raster),'sealed PNG reproduction mismatch');
      requireArt(readFileSync(join(dir,manifestName)).equals(metadata),'sealed manifest reproduction mismatch');
    }else{
      writeFileSync(join(a[1],imageName),raster,{flag:'wx'});
      writeFileSync(join(a[1],manifestName),metadata,{flag:'wx'});
    }
    console.log('4 original transparent Cloud Cable art frames, '+raster.length+' B SHA '+digest(raster));
    console.log(JSON.stringify({bounds:plan.map(p=>[p.id,p.alphaBoundsPxInFrame]), postsAndScreen:[measures.fanTwinPostTransparentPixels,measures.screenOpaqueFacePixels],nearestMask:measures.bySize.map(z=>[z.framePixels,Math.min(...z.pairs.map(p=>p.differentPixels/p.unionPixels))])}));
  }finally{
    for(const q of [sourceName,imageName])rmSync(join(d,q),{force:true});
    rmdirSync(d);
  }
}
try{main();}catch(e){console.error(String(e));process.exitCode=1;}
