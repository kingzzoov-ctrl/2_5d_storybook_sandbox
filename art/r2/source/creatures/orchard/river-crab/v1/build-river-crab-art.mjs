/**
 * Export exact authored static Orchard crab art; no client/server importer.
 * node build-river-crab-art.mjs NEW_SCRATCH_DIRECTORY [--proof]
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const here=path.dirname(fileURLToPath(import.meta.url));
const SOURCE='river-crab-originals-v1.svg';
const PNG='r2-orchard-river-crab-alpha-v1.png';
const JSON_FILE='r2-orchard-river-crab-v1.json';
const WIDTH=512,HEIGHT=256,SIDE=128,COLS=4;
const FEET={x:64,y:104};
const TAG='r2.orchard-crab.v1';
const VARIANTS=['3q-left','3q-right'];
const POSES=['idle','warning','recovery'];
const componentIds=['river-legs','river-shell','river-eyes','pincher-wide','pincher-rest'];
const XML='http://www.w3.org/2000/svg';
const XLINK='http://www.w3.org/1999/xlink';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const svg=(w,h,s)=>'<svg xmlns="'+XML+'" xmlns:xlink="'+XLINK+'" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">\n'+s+'\n</svg>\n';
const xform=(x,y,sx,sy,s)=>'<g transform="translate('+x+' '+y+') scale('+sx+' '+sy+')">'+s+'</g>';
const local=fs.readFileSync(path.join(here,SOURCE)), src=local.toString('utf8');
const safeTags=['svg','title','desc','defs','g','path','ellipse','use'];
if (/<!(?:DOCTYPE|ENTITY)|\bon\w+\s*=|url\s*\(/i.test(src)) throw new Error('Expected only local editable crab geometry');
for (const [,,tag] of src.matchAll(/<([/]?)([A-Za-z][A-Za-z0-9:_-]*)\b/g)) {
  if (!safeTags.includes(tag)) throw new Error('Unapproved SVG tag: '+tag);
}
for (const [,value] of src.matchAll(/\b(?:xlink:)?href\s*=\s*"([^"]+)"/gi)) {
  if (!value.startsWith('#') || !componentIds.includes(value.slice(1))) throw new Error('Foreign or stale editable art reference');
}
if (/\b(?:xlink:)?href\s*=\s*'/i.test(src)) throw new Error('Use reviewed local SVG reference form');
const idList=Array.from(src.matchAll(/\bid="([^"]+)"/g),m=>m[1]), ids=new Set(idList);
const known=[...componentIds,...POSES.map(x=>'pose-'+x)];
if (idList.length!==known.length || ids.size!==known.length || !known.every(k=>ids.has(k))) {
  throw new Error('Missing or unapproved editable part/pose');
}
const defs=src.match(/<defs>([\s\S]+?)<\/defs>/)?.[1];
if (!defs || !componentIds.every(k=>defs.includes('id="'+k+'"'))) throw new Error('Missing original ink definitions');
const poseSource=new Map();
for(const [,pose,ink] of src.matchAll(/<g id="pose-([a-z-]+)" transform="translate\(\d+ 0\)">([\s\S]+?)<\/g>/g)){
  if(!POSES.includes(pose)||poseSource.has(pose)||!ink.includes('href="#river-legs"')) throw new Error('Unexpected original pose');
  poseSource.set(pose,ink.trim());
}
if (poseSource.size!==3) throw new Error('Expected exactly three editable poses');

const frames=[], art=[];
for(const pose of POSES)for(const facing of VARIANTS){
  const i=frames.length, frame={x:i%COLS*SIDE,y:Math.floor(i/COLS)*SIDE,w:SIDE,h:SIDE};
  const flip=facing==='3q-right', shape=flip?xform(128,0,-1,1,poseSource.get(pose)):poseSource.get(pose);
  art.push('<clipPath id="crab-cell-'+i+'"><rect x="'+frame.x+'" y="'+frame.y+'" width="128" height="128"/></clipPath>');
  art.push('<g clip-path="url(#crab-cell-'+i+')">'+xform(frame.x,frame.y,1,1,shape)+'</g>');
  frames.push({
    key:TAG+'.'+pose+'.'+facing, pose, artFacing:facing, mirroredEditorial:flip, sourceGroup:'pose-'+pose,
    frame, sourceSize:{w:SIDE,h:SIDE}, footPx:FEET,
    threeSpriteCenter:{x:FEET.x/SIDE,y:1-FEET.y/SIDE},
    uv:{offsetU:frame.x/WIDTH,offsetV:1-(frame.y+SIDE)/HEIGHT,repeatU:SIDE/WIDTH,repeatV:SIDE/HEIGHT},
  });
}

if (!(process.argv.length===3 || (process.argv.length===4 && process.argv[3]==='--proof'))) throw new Error('Pass one new output directory and optional --proof');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out,{mode:0o700});
const write=(f,s)=>fs.writeFileSync(path.join(out,f),s,{flag:'wx'});
const raster=(source,target)=>{
  const r=spawnSync('inkscape',[source,'--export-filename='+target,'--export-background-opacity=0'],
    {cwd:out,encoding:'utf8'});
  if(r.status!==0)throw Error(r.error?.message??r.stderr??'Offline SVG art export failed');
};
write('river-crab-atlas-source.svg',svg(WIDTH,HEIGHT,'<defs>'+defs+'</defs>\n'+art.join('\n')));
raster('river-crab-atlas-source.svg',PNG);
const raw=fs.readFileSync(path.join(out,PNG));
const manifest={
  schema:'r2.orchard-river-crab.art-candidate@1',status:'source-and-atlas-only-no-engine-binding',
  source:{file:SOURCE,sha256:hash(local)},
  artContract:{subject:'orchard-ironclaw-art',worldActorId:null,authoritativeFacing:false,variants:VARIANTS,
    registeredBehavior:false,groundCue:'none-baked',size:{w:SIDE,h:SIDE},footPx:FEET,fallback:'none',
    poseMeanings:[
      {key:'idle',art:'low shell and resting claws',binding:'none'},
      {key:'warning',art:'raised separated claws',binding:'candidate-only-needs-authoritative-warning'},
      {key:'recovery',art:'tucked and lowered',binding:'art-staged-only-no-rehearsal-recovery-state'},
    ]},
  page:{file:PNG,w:WIDTH,h:HEIGHT,format:'RGBA8888',cols:COLS,rows:2,cell:{w:SIDE,h:SIDE},
    minTransparentRimPx:4,byteLength:raw.length,sha256:hash(raw),decodedRgbaBytes:WIDTH*HEIGHT*4,
    sampler:{mag:'nearest',min:'nearest',flipY:true,generateMipmaps:false,srgb:true,alpha:'straight'}},
  frames,
};
write(JSON_FILE,JSON.stringify(manifest,null,2)+'\n');
if(process.argv[3]==='--proof'){
  const label=(x,y,t,n=12)=>'<text x="'+x+'" y="'+y+'" font-family="sans-serif" font-size="'+n+'" fill="#4a372d">'+t+'</text>';
  const card=(x,y,w,h)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="14" fill="#fff7e8" stroke="#d7b994"/>';
  const sample=(f,x,y,size)=>xform(x,y,size/128,size/128,'<g clip-path="url(#proof-window)"><use href="#rgba-page" xlink:href="#rgba-page" x="'+(-f.frame.x)+'" y="'+(-f.frame.y)+'"/></g>');
  let board='<defs><clipPath id="proof-window"><rect x="0" y="0" width="128" height="128"/></clipPath>'
    +'<image id="rgba-page" x="0" y="0" width="512" height="256" image-rendering="optimizeSpeed" href="data:image/png;base64,'+raw.toString('base64')+'"/></defs>'
    +'<rect width="960" height="480" rx="18" fill="#ecddc5"/>'
    +label(25,37,'ORCHARD  /  IRONCLAW RIVER CRAB',25)
    +label(25,61,'Six original alpha crops. Compare the lifted claws with the low, tucked silhouettes.');
  for(const [i,name] of POSES.entries()){
    const x=23+i*304, a=frames[i*2], b=frames[i*2+1];
    board+=card(x,80,292,204)+label(x+12,107,name.toUpperCase()+(name==='recovery'?' · ART ONLY':''),15);
    board+=sample(a,x+12,126,120)+sample(b,x+153,126,120);
    board+=label(x+25,264,'3/4 left art')+label(x+168,264,'3/4 right art');
    board+=card(x,293,292,150)+label(x+12,317,'60 / 90 / 120 px visual samples',11);
    board+=sample(a,x+8,364,60)+sample(a,x+75,340,90)+sample(a,x+166,310,120);
  }
  board+=label(25,464,'No ground circle, encounter timing, actor facing or controls in the art. Foot pivot 64 / 104.');
  write('river-crab-scale-proof.svg',svg(960,480,board));
  raster('river-crab-scale-proof.svg','river-crab-scale-proof.png');
}
console.log('Orchard crab: '+frames.length+' RGBA art frames; SHA-256 '+manifest.page.sha256);
