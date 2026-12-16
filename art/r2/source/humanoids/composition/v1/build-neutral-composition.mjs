/**
 * Builds only the reviewed v2 face-free backing/foreground art page.
 * Usage: node build-neutral-composition.mjs NEW_SCRATCH_DIRECTORY
 * No runtime imports, wardrobe selection, network, or application output.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const here=path.dirname(fileURLToPath(import.meta.url));
const SRC='neutral-composition-source-v1.json', PNG='neutral-backing-front-v1.png';
const OUT='neutral-backing-front-v1.json';
const RIG='../../v2/r2-directional-layer-manifest-v2.json';
const RIG_SHA='0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457';
const STAGES=['ADULT','CHILD'], D4=['S','E','N','W'], STACK=['back','face','front'];
const PLANES={back:['body','head'],front:['hair','outer']};
const SRC_PX={w:128,h:128}, FOOT={x:64,y:109}, PAGE=512, CELL=128, COLS=4;
const SVG_NS='http://www.w3.org/2000/svg';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const xml=(w,h,c)=>'<svg xmlns="'+SVG_NS+'" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">\n'+c+'\n</svg>\n';
const tx=(x,y,s,c)=>'<g transform="translate('+x+' '+y+') scale('+s+')">'+c+'</g>';
const approvedPath=/^parts\/[a-z0-9-]+--[SENW]\.svg$/;

const original=fs.readFileSync(path.join(here,SRC));
const recipe=JSON.parse(original);
if (recipe.schema!=='r2.neutral-backing-authoring@1' || recipe.rig.file!==RIG || recipe.rig.sha256!==RIG_SHA
  || recipe.rig.version!=='r2.art.proof.directional.v2'
  || !same(recipe.dirs,D4) || !same(recipe.reservedStack,STACK) || !same(recipe.planes,PLANES)
  || !same(recipe.choices.map((c)=>c.stage),STAGES)) throw new Error('Art assembly scope differs');
const rigPath=path.resolve(here,RIG);
const rig=fs.readFileSync(rigPath);
if (sha(rig)!==RIG_SHA) throw new Error('Unreviewed original rig');
const v2=JSON.parse(rig);
if (v2.artRigVersion!==recipe.rig.version || !same(v2.cell,[128,128]) || !same(v2.pivot,[FOOT.x,FOOT.y])) {
  throw new Error('Unreviewed original source canvas or foot');
}
const pinned=new Map(recipe.svgInputs.map((p)=>[p.file,p.sha256]));
if (recipe.svgInputs.length!==32 || pinned.size!==32) throw new Error('Expected 32 unique frozen originals');
const touched=new Set();
const geometries=new Map();

function readOriginal(role,id,stage,dir) {
  const m=v2.parts[id];
  if (!m || m.slot!==role || !m.compatibleStages.includes(stage)) throw new Error('Wrong v2 part or stage: '+role);
  const file=m.variants[dir].file;
  if (!approvedPath.test(file) || !pinned.has(file)) throw new Error('Unapproved relative SVG: '+file);
  touched.add(file);
  if (geometries.has(file)) return geometries.get(file);
  const bytes=fs.readFileSync(path.join(path.dirname(rigPath),file));
  if (sha(bytes)!==pinned.get(file)) throw new Error('Pinned v2 SVG changed: '+file);
  const text=bytes.toString('utf8');
  const raw=text.match(/^<svg[^>]+><g [^>]+>([\s\S]+)<\/g><\/svg>\s*$/)?.[1];
  if (!raw || !text.includes('viewBox="0 0 128 128"') ||
      /<(?:image|script|foreignObject|style|iframe)\b|\b(?:href|on\w+)\s*=|url\s*\(/i.test(raw)) {
    throw new Error('Expected only editable local v2 vector geometry');
  }
  const out={file,raw};
  geometries.set(file,out);
  return out;
}
function planPart(role,p,stage,dir,v) {
  const id=p[role];
  if (role==='body' && id!==v.body) throw new Error('Incompatible stage body');
  const shape=readOriginal(role,id,stage,dir);
  const anchor=role==='body'?'source.canvas':role==='outer'?'wardrobe.chest':'neck';
  const [x,y]=role==='body'?[0,0]:v.anchors[anchor];
  const scale=role==='body'?1:role==='outer'?v.outerScale:v.headScale;
  return {markup:tx(x,y,scale,shape.raw),readback:{role,artRef:id,file:shape.file,anchor,at:{x,y},scale}};
}
const frames=[], pageDraw=[], planes=new Map();
for (const p of recipe.choices) {
  const {stage}=p, palette=v2.paletteIds[p.palette];
  if (!/^#[0-9a-f]{6}$/.test(palette ?? '')) throw new Error('Unknown original palette');
  for (const direction of D4) {
    const v=v2.roles[stage].idleDirections[direction];
    if (!same(v.anchors['foot.center'],[FOOT.x,FOOT.y])) throw new Error('Off-pivot original');
    for (const plane of ['back','front']) {
      const parts=PLANES[plane].map((role)=>planPart(role,p,stage,direction,v));
      const svg='<g color="'+palette+'">'+parts.map((a)=>a.markup).join('\n')+'</g>';
      const i=frames.length, frame={x:i%COLS*CELL,y:Math.floor(i/COLS)*CELL,w:CELL,h:CELL};
      const key='r2.neutralBacking.v1.'+stage+'.'+direction+'.'+plane;
      frames.push({key,stage,direction,plane,pose:'idle',palette:p.palette,sourceSize:SRC_PX,footPx:FOOT,frame,
        parts:parts.map((a)=>a.readback)});
      planes.set(stage+'.'+direction+'.'+plane,svg);
      pageDraw.push('<clipPath id="cell-'+i+'"><rect x="'+frame.x+'" y="'+frame.y+'" width="128" height="128"/></clipPath>');
      pageDraw.push('<g clip-path="url(#cell-'+i+')">'+tx(frame.x,frame.y,1,svg)+'</g>');
    }
  }
}
if (touched.size!==32 || frames.length!==16 || new Set(frames.map((a)=>a.key)).size!==16) {
  throw new Error('Unapproved original/frame coverage');
}
const artSource=xml(PAGE,PAGE,pageDraw.join('\n'));
// Scratch-only visual audit: look at each plane independently, then their
// combined silhouette (still with no face). This file is never packaged.
const label=(x,y,t,n=11)=>'<text x="'+x+'" y="'+y+'" font-family="sans-serif" font-size="'+n+'" fill="#493a31">'+t+'</text>';
let board='<rect width="970" height="442" rx="16" fill="#efe1ca"/>'
  +label(23,36,'R2  /  FACE-FREE BACKING + FOREGROUND',23)
  +label(24,59,'Back and front are separate. The blank middle is reserved for independent face layers.');
for (const [si,stage] of STAGES.entries()) for (const [di,d] of D4.entries()) {
  const x=20+di*234, y=80+si*172, v=planes.get(stage+'.'+d+'.back'), f=planes.get(stage+'.'+d+'.front');
  board+='<rect x="'+x+'" y="'+y+'" width="224" height="152" rx="11" fill="#fff8e9" stroke="#d9bf9c"/>'
    +label(x+12,y+19,(stage==='ADULT'?'Adult':'Child')+' · '+d);
  for (const [i,c] of [v,f,v+f].entries()) {
    board+=tx(x+5+72*i,y+31,.55,c)+label(x+9+72*i,y+132,['Back','Front','Blank rig'][i]);
  }
}
board+=label(24,428,'No face ink, portraits, hand gear, shadows or active scene. Pinned v2 feet at (64,109).');

if (process.argv.length!==3) throw new Error('Pass one new scratch output directory');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out,{mode:0o700});
const write=(f,data)=>fs.writeFileSync(path.join(out,f),data,{flag:'wx'});
write('neutral-art-source.svg',artSource);
write('neutral-art-proof.svg',xml(970,442,board));
const render=(source,target)=>{
  const r=spawnSync('inkscape',[source,'--export-filename='+target,'--export-background-opacity=0'],
     {cwd:out,encoding:'utf8'});
  if (r.status!==0) throw Error(r.error?.message??r.stderr??'Local SVG export failed');
};
render('neutral-art-source.svg',PNG);
const png=fs.readFileSync(path.join(out,PNG));
const manifest={
  schema:'r2.neutral-backing-front.candidate@1',status:'source-art-candidate-not-engine-integrated',
  source:{file:SRC,sha256:sha(original),originalSvgCount:touched.size},
  pinnedRig:recipe.rig,
  artContract:{stages:STAGES,directions:D4,pose:'idle',planes:['back','front'],stack:STACK,facePlane:'reserved-unfilled',
    identityAssignment:false,gear:false,fallback:'none',sourceSize:SRC_PX,footPx:FOOT},
  page:{file:PNG,w:PAGE,h:PAGE,cell:{w:CELL,h:CELL},cols:COLS,rows:COLS,format:'RGBA8888',
    minTransparentRimPx:4,byteLength:png.length,sha256:sha(png),decodedRgbaBytes:PAGE*PAGE*4,
    sampler:{mag:'nearest',min:'nearest',flipY:true,generateMipmaps:false,srgb:true,alpha:'straight'}},
  frames
};
write(OUT,JSON.stringify(manifest,null,2)+'\n');
console.log('R2 neutral backing: '+frames.length+' cells, '+touched.size+' pinned originals, PNG SHA256 '+manifest.page.sha256);
