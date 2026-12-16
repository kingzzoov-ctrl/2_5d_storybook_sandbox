#!/usr/bin/env node
// Standalone art-only exporter; reads only the two exact TEEN neutral references.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const here = fileURLToPath(new URL('.', import.meta.url));
const src = 'teen-face-originals-v1.svg';
const pngName = 'r2-teen-face-alpha-v1.png';
const jsonName = 'r2-teen-face-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const hash = data => createHash('sha256').update(data).digest('hex');
const stem = 'r2.teenFace.v1';
const w = 512, h = 256, cell = 64, rim = 10, size = 128;
const crop = { x:32, y:16, w:64, h:64 };
const foot = { x:64, y:109 };
const rigKey = 'r2.teen.neutral.d4.v1';
const families = ['arched','round'], visible = ['S','E','W'];
const cuts = ['eyes','brows','nose','mouth-rest','mouth-smile'];
const reference = {
  manifest: { file:'../../v1/r2-teen-neutral-v1.json', sha256:'f61b56055a1121bbdf58aa8f769039eb4c702d24aaf0798abdc9f37c1892e990' },
  page: { file:'../../v1/r2-teen-neutral-alpha-v1.png', sha256:'d93ba7385f9aaef9864aaba35e7752c7edfe5ead06527c65f774291693eb0b25' },
};
const requireArt = (cond, why) => { if (!cond) throw new Error(why); };

function boxes(index) {
  return { x:(index%8)*cell, y:Math.floor(index/8)*cell, w:cell, h:cell };
}
const plan = families.flatMap(family => visible.flatMap(direction => cuts.map(mode => ({
  family, direction, mode, slot: mode.startsWith('mouth-') ? 'mouth' : mode
})))).map((f,i) => ({ ...f, frame:boxes(i), sourceGroup:['teen',f.family,f.direction,f.mode].join('-') }));
function sockets(direction, slot) {
  if (slot !== 'eyes' && slot !== 'brows') return ['face.'+slot];
  return (direction === 'S' ? ['R','L'] : direction === 'E' ? ['R'] : ['L']).map(a=>'face.'+slot+'.'+a);
}

function verifyVectors(svg) {
  const head = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="256" viewBox="0 0 512 256">\n';
  requireArt(svg.startsWith(head) && svg.endsWith('</svg>\n') && svg.length <= 16_000, 'unexpected authored SVG root');
  const lines = svg.slice(head.length, -'</svg>\n'.length).trimEnd().split('\n');
  let p = 0;
  for (const f of plan) {
    const {x,y}=f.frame;
    requireArt(lines[p++] === '<g id="' + f.sourceGroup + '" transform="translate('+(x-crop.x)+' '+(y-crop.y)+')">', 'missing or misregistered SVG group: '+f.sourceGroup);
    let n = 0;
    while (p < lines.length && lines[p] !== '</g>') {
      const line = /^  <(path|ellipse)((?: [a-z-]+="[^"<>&\r\n]*")+)\/>$/.exec(lines[p++]);
      requireArt(line,'unowned shape or external SVG reference');
      const a = new Map();
      for (const [,key,val] of line[2].matchAll(/ ([a-z-]+)="([^"]*)"/g)) {
        requireArt(!a.has(key),'duplicate authored SVG field'); a.set(key,val);
      }
      const isPath = line[1]==='path';
      const allowed = isPath ? ['d','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin'] : ['cx','cy','rx','ry','fill'];
      requireArt([...a.keys()].every(k=>allowed.includes(k)),'external or non-vector SVG attribute');
      const paint = key => requireArt(a.get(key)==='none' || /^#[0-9a-f]{6}$/.test(a.get(key)??''),'unexpected literal paint');
      const value = (key,lo,hi) => requireArt(/^\d+(?:\.\d+)?$/.test(a.get(key)??'') && +a.get(key)>=lo && +a.get(key)<=hi,'unexpected SVG '+key);
      paint('fill');
      if (isPath) {
        requireArt(/^M[MmLlHhVvCcSsQqTtAaZz0-9 .,+-]{5,280}$/.test(a.get('d')??''),'unsupported local path');
        if (a.has('stroke')) {
          paint('stroke'); value('stroke-width',.45,1.6);
          requireArt(a.get('stroke-linecap')==='round'&&a.get('stroke-linejoin')==='round','bad authored contour cap');
        } else requireArt(![...a.keys()].some(k=>k.startsWith('stroke')),'orphan stroke fields');
      } else {
        value('cx',48,80); value('cy',31,47); value('rx',.22,2.8); value('ry',.22,2.2);
      }
      n++;
    }
    requireArt(n>=2 && n<=8 && lines[p++]==='</g>','incomplete group: '+f.sourceGroup);
  }
  requireArt(p===lines.length,'unexpected shapes outside the closed art allowlist');
}

// Only the two pinned offline art formats, never a browser or runtime decoder.
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let b=0;b<8;b++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
function crc(data) {
  let s=0xffffffff; for(const b of data) s=(s>>>8)^crcTable[(s^b)&255];
  return (s^0xffffffff)>>>0;
}
function readRgba(bytes,height) {
  requireArt(bytes.length<80_000 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'invalid offline RGBA page');
  const parts=[];
  let p=8, header=false, end=false;
  while(p<bytes.length) {
    requireArt(p+12<=bytes.length && !end,'invalid PNG chunk enclosure');
    const n=bytes.readUInt32BE(p), e=p+12+n, k=bytes.toString('ascii',p+4,p+8), c=bytes.subarray(p+8,e-4);
    requireArt(e<=bytes.length && crc(bytes.subarray(p+4,e-4))===bytes.readUInt32BE(e-4),'broken PNG chunk');
    if(p===8) {
      requireArt(k==='IHDR'&&n===13&&c.readUInt32BE()===w&&c.readUInt32BE(4)===height&&c.subarray(8).equals(Buffer.from([8,6,0,0,0])),'wrong color, page geometry or interlace');
      header=true;
    } else {
      requireArt(header,'missing RGBA header');
      if(k==='IDAT') parts.push(c);
      else if(k==='pHYs') requireArt(n===9,'bad pixel density metadata');
      else if(k==='tEXt') requireArt(c.equals(Buffer.from('Software\0www.inkscape.org')),'foreign PNG text');
      else if(k==='IEND') { requireArt(n===0&&parts.length>0,'invalid PNG end'); end=true; }
      else requireArt(false,'foreign PNG chunk: '+k);
    }
    p=e;
  }
  requireArt(end,'unfinished RGBA page');
  const stride=w*4, n=(stride+1)*height, rows=inflateSync(Buffer.concat(parts),{maxOutputLength:n}), b=Buffer.alloc(stride*height);
  requireArt(rows.length===n,'wrong RGBA scanline length');
  for(let y=0;y<height;y++){
    const start=y*(stride+1), filter=rows[start];
    requireArt(filter<=4,'unknown PNG filter');
    for(let x=0;x<stride;x++){
      const k=y*stride+x, a=x>=4?b[k-4]:0, u=y?b[k-stride]:0, c=y&&x>=4?b[k-stride-4]:0;
      const pa=a+u-c, da=Math.abs(pa-a),du=Math.abs(pa-u),dc=Math.abs(pa-c);
      const f=filter===0?0:filter===1?a:filter===2?u:filter===3?(a+u)>>1:da<=du&&da<=dc?a:du<=dc?u:c;
      b[k]=(rows[start+1+x]+f)&255;
    }
  }
  return b;
}
function openRig() {
  const get = r => {
    const bytes=readFileSync(join(here,r.file));
    requireArt(hash(bytes)===r.sha256,'authored TEEN reference drift: '+r.file);
    return bytes;
  };
  const metadata=JSON.parse(get(reference.manifest).toString('utf8'));
  const bytes=get(reference.page);
  requireArt(metadata.rig.stage==='TEEN'&&metadata.rig.pose==='idle'&&metadata.rig.artKey===rigKey&&
    metadata.rig.footPx.x===foot.x&&metadata.rig.footPx.y===foot.y&&metadata.page.sha256===reference.page.sha256,
    'unexpected source rig or phase');
  const frames=new Map(metadata.frames.map(f=>[f.direction+'.'+f.layer,f.frame]));
  const anchors=Object.fromEntries(Object.entries(metadata.directions).map(([d,x])=>[d,x.anchor]));
  for(const d of ['S','E','N','W']) for(const k of ['eyes.L','eyes.R','brows.L','brows.R','nose','mouth']) {
    const slot = k.split('.')[0], expected=d==='N'?false:sockets(d,slot).includes('face.'+k), a=anchors[d]['face.'+k];
    requireArt(expected ? a!==null && Number.isFinite(a.x) && Number.isFinite(a.y) : a===null,'hidden anatomy mismatch: '+d+' '+k);
  }
  return { pixels:readRgba(bytes,512), frames, anchors };
}
const off=(box,x,y)=>((box.y+y)*w+box.x+x)*4;
const alpha=(rgba,box,x,y)=>rgba[off(box,x,y)+3];

function inspectArt(face,rig) {
  const {pixels:body,frames,anchors}=rig;
  let visibleInk = 0;
  const fitted=plan.map(f=>{
    const {frame,direction:d,slot,sourceGroup}=f;
    const allowed=sockets(d,slot).map(k=>({key:k,...anchors[d][k]}));
    const nearby=allowed.map(()=>0), head=frames.get(d+'.head'), hair=frames.get(d+'.hair'), coat=frames.get(d+'.coat');
    let minX=64,minY=64,maxX=-1,maxY=-1,ink=0,golden=0;
    for(let y=0;y<cell;y++)for(let x=0;x<cell;x++){
      const a=alpha(face,frame,x,y);
      if(!a) continue;
      const rx=crop.x+x,ry=crop.y+y;
      const ax=rx+.5,ay=ry+.5;
      minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      ink++;
      requireArt(allowed.some(p=>Math.abs(ax-p.x)<=3.7 && Math.abs(ay-p.y)<=2.6),'art is outside the fitted slot: '+sourceGroup);
      if(a>=32){
        requireArt(alpha(body,head,rx,ry)>=250 && alpha(body,hair,rx,ry)<=18 && alpha(body,coat,rx,ry)===0,
          'ink lacks clean underlying skin or is hidden: '+sourceGroup+' source ('+rx+','+ry+')');
        golden++; allowed.forEach((p,i)=>{ if(Math.abs(ax-p.x)<=2.3&&Math.abs(ay-p.y)<=1.8)nearby[i]++; });
      }
    }
    const minRim = Math.min(minX,minY,63-maxX,63-maxY);
    requireArt(ink>5 && golden>=4 && minRim>=rim && nearby.every(n=>n>=3),'missing cut, side or transparent guard: '+sourceGroup);
    visibleInk+=golden;
    return {...f, anatomySockets:allowed, cropOnActor:crop, alphaBoundsPxInFrame:{ x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1,minimumRimPx:minRim,nonzeroPixels:ink,visiblePixels:golden }};
  });
  for(const i of [30,31]) {
    const frame=boxes(i);
    for(let y=0;y<cell;y++)for(let x=0;x<cell;x++)requireArt(alpha(face,frame,x,y)===0,'unapproved or clipped art in blank cell '+i);
  }

  const pick=(d,f,m)=>fitted.find(p=>p.direction===d&&p.family===f&&p.mode===m);
  function present(d,choice,smile=false) {
    return d==='N'?[]:['eyes','brows','nose',smile?'mouth-smile':'mouth-rest'].map((part,i)=>pick(d,choice[i],part));
  }
  const color=(rgba,b,x,y)=>rgba.subarray(off(b,x,y),off(b,x,y)+4);
  function over(dst,src) {
    const sa=src[3]/255,da=dst[3]/255,aa=sa+da*(1-sa);
    if(!aa) return [0,0,0,0];
    return [0,1,2].map(i=>Math.round((src[i]*sa+dst[i]*da*(1-sa))/aa)).concat(Math.round(aa*255));
  }
  function composite(d,choice,smile=false) {
    const ready=present(d,choice,smile), out=Buffer.alloc(size*size*4);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      let pixel=[0,0,0,0];
      for(const layer of ['body','head'])pixel=over(pixel,color(body,frames.get(d+'.'+layer),x,y));
      if(x>=crop.x&&x<crop.x+cell&&y>=crop.y&&y<crop.y+cell){
        for(const f of ready)pixel=over(pixel,color(face,f.frame,x-crop.x,y-crop.y));
      }
      for(const layer of ['hair','coat'])pixel=over(pixel,color(body,frames.get(d+'.'+layer),x,y));
      out.set(pixel,(y*size+x)*4);
    }
    return out;
  }
  function difference(a,b,allowed) {
    let delta=0;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const byte=(y*size+x)*4;
      if(a.subarray(byte,byte+4).equals(b.subarray(byte,byte+4)))continue;
      requireArt(x>=crop.x && x<crop.x+cell&&y>=crop.y&&y<crop.y+cell&&
        allowed.some(f=>alpha(face,f.frame,x-crop.x,y-crop.y)>0),'layer swap changed unrelated actor pixels');
      delta++;
    }
    return delta;
  }
  const onlyA=Array(4).fill('arched'), onlyB=Array(4).fill('round');
  const checks=visible.map(d=>{
    const a=composite(d,onlyA), b=composite(d,onlyB);
    const familiesOnly=present(d,onlyA).concat(present(d,onlyB));
    const fullLookPixels=difference(a,b,familiesOnly);
    requireArt(fullLookPixels>=15,'family looks collapsed at authored resolution');
    const slotDifferences=['eyes','brows','nose','mouth-rest'].map((part,i)=>{
      const mixture=onlyA.map((x,j)=>i===j?'round':x);
      const pa=pick(d,'arched',part),pb=pick(d,'round',part);
      let geometryDiff=0;
      for(let y=0;y<64;y++)for(let x=0;x<64;x++){
        const aa=alpha(face,pa.frame,x,y), bb=alpha(face,pb.frame,x,y);
        for(const threshold of [32,96,160]) if((aa>=threshold)!==(bb>=threshold))geometryDiff++;
      }
      const changedPixels=difference(a,composite(d,mixture),[pa,pb]);
      requireArt(changedPixels>=3&&geometryDiff>=3,'part is absent or just recolored: '+d+' '+part+' '+changedPixels+'/'+geometryDiff);
      return {part,changedPixels,differentShapeThresholdSamples:geometryDiff};
    });
    const smileOnly=families.map(family=>{
      const choice=Array(4).fill(family), original=family==='arched'?a:b,
        changedPixels=difference(original,composite(d,choice,true),
          [pick(d,family,'mouth-rest'),pick(d,family,'mouth-smile')]);
      requireArt(changedPixels>=5,'extra expression is not visibly different');
      return {family,changedPixels};
    });
    return {direction:d,fullLookPixels,slotDifferences,smileOnly};
  });
  requireArt(composite('N',onlyA).equals(composite('N',onlyB,true)), 'back view is not independent of hidden face selections');
  return { frames:fitted, evidence:{ fitAlphaThreshold:32,shapeThresholds:[32,96,160],visibleInkSamples:visibleInk,slotSwapsAndExpressions:checks,backViewAddedPixels:0 } };
}

function main() {
  const arg=process.argv.slice(2), check=arg.length===1&&arg[0]==='--check';
  const emit=arg.length===2&&arg[0]==='--emit'&&isAbsolute(arg[1]);
  requireArt(check||emit,'use --check or --emit /absolute/existing-empty-directory');
  if(emit)requireArt(lstatSync(arg[1]).isDirectory()&&readdirSync(arg[1]).length===0,'output must be a real empty directory');
  const origin=readFileSync(join(here,src));
  verifyVectors(origin.toString('utf8'));
  const inherited=openRig();
  const version=spawnSync('inkscape',['--version'],{encoding:'utf8',timeout:10_000});
  requireArt(version.status===0&&version.stdout.trim()===engine,'exact offline art export build required');
  const work=mkdtempSync(join(tmpdir(),'r2-teen-face-'));
  try{
    const a=join(work,src),p=join(work,pngName);writeFileSync(a,origin,{flag:'wx'});
    const render=spawnSync('inkscape',[a,'--export-area-page','--export-background-opacity=0','--export-filename='+p],{encoding:'utf8',timeout:30_000});
    requireArt(render.status===0,'Inkscape export failed: '+(render.stderr??'').trim());
    const bytes=readFileSync(p),{frames,evidence}=inspectArt(readRgba(bytes,h),inherited);
    const metadata={
      schema:'r2.teen-face-components.candidate@1',status:'offline-original-fit-candidate-only',
      source:{file:src,sha256:hash(origin),exporter:'build-teen-face-art.mjs',engine},
      rig:{key:rigKey,stage:'TEEN',sourceSize:{w:size,h:size},footPx:foot,cropOnActor:crop,...reference},
      art:{families,visualRoles:['eyes','brows','nose','mouth'],optionalMouthStudies:['rest','smile'],
        order:['body','head','eyes','brows','nose','mouth','hair','coat'],
        directions:{S:'both-anatomical-sides',E:'R-only',N:'no-face-frames',W:'L-only'},
        limits:'No skin or rig selection, no saved families, no gear or inheritance, no stage authority, no compatible live actor registry/loader.'},
      page:{file:pngName,size:{w,h},format:'RGBA8888',bytes:bytes.length,baseDecodeBytes:w*h*4,sha256:hash(bytes),
        minimumAlphaGuardPx:rim,unusedTransparentFrames:[30,31],samplerProposal:{mag:'nearest',min:'nearest',generateMipmaps:false,srgb:true,flipY:true,alpha:'straight'}},
      frames:frames.map(f=>({key:[stem,f.family,f.direction,f.mode].join('.'),stage:'TEEN',...f})),
      offlineFit:evidence,
    };
    const json=Buffer.from(JSON.stringify(metadata,null,2)+'\n');
    if(check){
      requireArt(readFileSync(join(here,pngName)).equals(bytes),'sealed face PNG no longer reproducible');
      requireArt(readFileSync(join(here,jsonName)).equals(json),'sealed face manifest no longer reproducible');
    }else{
      writeFileSync(join(arg[1],pngName),bytes,{flag:'wx'});
      writeFileSync(join(arg[1],jsonName),json,{flag:'wx'});
    }
    console.log('30 fitted independent TEEN RGBA layers; '+bytes.length+' B SHA '+hash(bytes));
    console.log(JSON.stringify(evidence));
  }finally{
    for(const name of [src,pngName])rmSync(join(work,name),{force:true});
    rmdirSync(work);
  }
}
try{main();}catch(e){console.error(String(e));process.exitCode=1;}
