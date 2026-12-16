/**
 * Reproducible R2 face-component art candidate (not a game importer).
 *
 * Usage: node build-face-components.mjs NEW_OUTPUT_DIRECTORY
 * Requires Node 24 and Inkscape 1.4 for the pinned export bytes.
 * Original v2 is a read-only proof substrate. Nothing is written there.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const NS = 'http://www.w3.org/2000/svg';
const SVG_NAME = 'face-parts.svg';
const PNG_NAME = 'r2-face-components-alpha-v1.png';
const MANIFEST_NAME = 'r2-face-components-v1.json';
const PROOF_NAME = 'r2-face-components-proof-v1.svg';
const RIG_FILE = '../../v2/r2-directional-layer-manifest-v2.json';
const RIG_SHA = '0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457';
const STAGES = ['ADULT','CHILD'];
const D4 = ['S','E','N','W'];
const VISIBLE = ['S','E','W'];
const SIZE = 64, COLUMNS = 8, ROWS = 4, PAGE_W = SIZE*COLUMNS, PAGE_H = SIZE*ROWS;
const FOOT = {x:64,y:109};
const CROPS = { ADULT: {x:32,y:4}, CHILD: {x:32,y:20} };
const EYE_NAMES = ['eye.left','eye.right'];
const PARTS = [
  {slot:'eyes', family:'open-01', anchors:EYE_NAMES},
  {slot:'brows', family:'steady-01', anchors:EYE_NAMES},
  {slot:'nose', family:'soft-01', anchors:['head.center']},
  {slot:'mouth', family:'rest-01', anchors:['mouth']},
  {slot:'mouth', family:'smile-01', anchors:['mouth']},
];
const SOURCE_SIZE = {w:128,h:128};
const CLOSE = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const fmt = (n) => Number(n.toFixed(6));
const svg = (w,h,content) => '<svg xmlns="'+NS+'" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">\n'+content+'\n</svg>\n';
const transform = (x,y,sx,sy,markup) => '<g transform="translate('+fmt(x)+' '+fmt(y)+') scale('+fmt(sx)+' '+fmt(sy)+')">'+markup+'</g>';

const rigPath = path.resolve(here,RIG_FILE);
const rigDir = path.dirname(rigPath);
const rigBytes = fs.readFileSync(rigPath);
if (sha(rigBytes) !== RIG_SHA) throw new Error('v2 rig changed; review and pin a new face bundle instead');
const rig = JSON.parse(rigBytes);
if (rig.artRigVersion !== 'r2.art.proof.directional.v2' || !CLOSE(rig.cell,[128,128]) || !CLOSE(rig.pivot,[FOOT.x,FOOT.y])) {
  throw new Error('Incompatible foot or source rig');
}
const faceBytes = fs.readFileSync(path.join(here,SVG_NAME));
const source = faceBytes.toString('utf8');
// Review the local geometry, never executable/extensible SVG or external URL.
if (/<(?:image|script|style|foreignObject|use|a|iframe)\b|(?:href|on\w+)\s*=|url\s*\(/i.test(source)) throw new Error('Nonlocal face SVG');
const wanted = PARTS.flatMap(({slot,family}) => ['front','side'].map((d) => slot+'-'+family+'-'+d));
const groups = new Map();
for (const g of source.matchAll(/<g id="([a-z0-9-]+)" transform="translate\([\d.\- ]+\)">([\s\S]*?)<\/g>/g)) {
  const [,id,markup] = g;
  if (!wanted.includes(id) || groups.has(id) || !markup.trim()) throw new Error('Unexpected source group '+id);
  if (markup.replace(/<(?:path|ellipse)\s+[a-zA-Z0-9. #",=\-\/]+\/>/g,'').trim()) throw new Error('Unsupported drawing primitive '+id);
  groups.set(id,markup.trim());
}
if (groups.size !== wanted.length) throw new Error('A named editable art group is missing');

const partKey = (stage,slot,family) => 'r2.face.v1.'+stage+'.'+slot+'.'+family;
const frameKey = (stage,slot,family,dir) => partKey(stage,slot,family)+'.'+dir;
function drawSpec(stage,dir) {
  const v = rig.roles[stage].idleDirections[dir], a = v.anchors;
  if (!CLOSE(a['foot.center'],[FOOT.x,FOOT.y]) ||
      v.headScale !== (stage === 'CHILD' ? .91 : 1) ||
      Boolean(a['eye.left']) !== (dir === 'S' || dir === 'W') ||
      Boolean(a['eye.right']) !== (dir === 'S' || dir === 'E') ||
      Boolean(a.mouth) !== (dir !== 'N')) throw new Error('Unexpected stage anchor coverage');
  return v;
}
function makeLayer(stage,dir,part) {
  if (!VISIBLE.includes(dir)) throw new Error('Rear-facing art must be hidden, never reused');
  const v=drawSpec(stage,dir), a=v.anchors, s=v.headScale;
  const sample = part.slot+'-'+part.family+'-'+(dir === 'S' ? 'front' : 'side');
  const placements = part.anchors.filter((name) => a[name] !== null).map((bind) => {
    // Brows bind to the actual eyes and have an artist-specified rise. The
    // nose binds head.center; only the small artist offsets are new.
    const [dx,dy] = part.slot === 'brows' ? [0,-4.25]
      : part.slot === 'nose' ? (dir === 'S' ? [0,3.15] : [dir === 'E' ? 10.1 : -10.1,2.65]) : [0,0];
    const reflect = dir === 'W' || (dir === 'S' && part.slot === 'brows' && bind === 'eye.right') ? -1 : 1;
    const [x,y] = a[bind], ox=fmt(dx*s), oy=fmt(dy*s);
    return {anchor:bind,anchorPx:{x,y},artOffsetPx:{x:ox,y:oy},
      originPx:{x:fmt(x+ox),y:fmt(y+oy)},scale:{x:fmt(reflect*s),y:s}};
  });
  if (!placements.length) throw new Error('No approved visible anchor');
  const markup = placements.map((p) => transform(p.originPx.x,p.originPx.y,p.scale.x,p.scale.y,groups.get(sample))).join('\n');
  return {sourceGroup:sample,placements,markup};
}

const roster = [], frames = [], art = new Map(), pageDraw = [];
for (const stage of STAGES) for (const p of PARTS) {
  const key=partKey(stage,p.slot,p.family);
  roster.push({key,stage,slot:p.slot,family:p.family,semanticAnchors:[...p.anchors]});
  for (const dir of VISIBLE) {
    const layer=makeLayer(stage,dir,p), i=frames.length;
    const frame={x:(i%COLUMNS)*SIZE,y:Math.floor(i/COLUMNS)*SIZE,w:SIZE,h:SIZE};
    const c=CROPS[stage], crop={x:c.x,y:c.y,w:SIZE,h:SIZE}, id=frameKey(stage,p.slot,p.family,dir);
    frames.push({key:id,partKey:key,stage,slot:p.slot,family:p.family,direction:dir,sourceSize:SOURCE_SIZE,crop,frame,
      footPx:FOOT,sourceGroup:layer.sourceGroup,placements:layer.placements});
    art.set(id,layer.markup);
    pageDraw.push('<clipPath id="cell-'+i+'"><rect x="'+frame.x+'" y="'+frame.y+'" width="64" height="64"/></clipPath>');
    pageDraw.push('<g clip-path="url(#cell-'+i+')">'+transform(frame.x-c.x,frame.y-c.y,1,1,layer.markup)+'</g>');
  }
}
if (frames.length !== 30 || new Set(frames.map((f) => f.key)).size !== 30) throw new Error('Invalid closed frame set');

function fromV2(id,stage,dir,x,y,scale,palette) {
  const name=rig.parts[id].variants[dir].file;
  if (!/^parts\/[a-z0-9-]+--[SENW]\.svg$/.test(name) || !rig.parts[id].compatibleStages.includes(stage)) throw new Error('Bad proof substrate');
  const source=fs.readFileSync(path.join(rigDir,name),'utf8');
  const raw=source.match(/^<svg[^>]+><g [^>]+>([\s\S]+)<\/g><\/svg>\s*$/)?.[1];
  if (!raw || /<[/]?(?:image|script|foreignObject)\b|href=/.test(raw)) throw new Error('Expected plain vector proof substrate');
  return '<g color="'+palette+'">'+transform(x,y,scale,scale,raw)+'</g>';
}
function sample(stage,dir,family) {
  const v=drawSpec(stage,dir), [nx,ny]=v.anchors.neck, [ox,oy]=v.anchors['wardrobe.chest'];
  const head = stage === 'ADULT' ? 'head-oval-01' : 'head-round-01';
  const hair = stage === 'ADULT' ? 'hair-pinesweep-01' : 'hair-sidecap-01';
  const coat = stage === 'ADULT' ? 'outer-tide-jacket-01' : 'outer-gold-apron-01';
  const palette = rig.paletteIds[stage === 'ADULT' ? 'skin-sand-a' : 'skin-clay-b'];
  const face = dir === 'N' ? '' : PARTS.filter((p) => p.slot !== 'mouth' || p.family === family)
    .map((p) => art.get(frameKey(stage,p.slot,p.family,dir))).join('\n');
  return fromV2(v.body,stage,dir,0,0,1,palette)+fromV2(head,stage,dir,nx,ny,v.headScale,palette)
    +face+fromV2(hair,stage,dir,nx,ny,v.headScale,palette)
    +fromV2(coat,stage,dir,ox,oy,v.outerScale,palette);
}

const title = (x,y,s,px,color='#493a30') =>
  '<text x="'+x+'" y="'+y+'" fill="'+color+'" font-family="sans-serif" font-size="'+px+'">'+s+'</text>';
const label = (x,y,s) => title(x,y,s,12,'#604b3d');
const card = (x,y,w,h) => '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="12" fill="#fff7e7" stroke="#d7b790"/>';
let board='<rect width="764" height="651" rx="20" fill="#edddc2"/>'+title(26,34,'R2  /  EDITABLE FACE COMPONENTS',24)
  +label(27,60,'Eyes, brows, nose and mouth are separate; north deliberately has no face.')
  +'<path d="M26 72H737" stroke="#ccb18e"/>';
for (const [row,st] of STAGES.entries()) for (const [i,dir] of D4.entries()) {
  const x=22+i*180, y=86+row*171, scale=120/128;
  board+=card(x,y,168,158)+label(x+12,y+18,(st==='ADULT'?'Adult ':'Child ')+dir+(dir==='N'?' · hidden':''))
    +transform(x+24,y+22,scale,scale,sample(st,dir,'rest-01'))
    +'<path d="M'+(x+77)+' '+fmt(y+22+FOOT.y*scale)+'h14" stroke="#416f6a" opacity=".65"/>';
}
board+=title(26,464,'Same child rig, only the mouth changes',18);
for (const [i,size] of [60,90,120].entries()) {
  const x=24+i*244, y=477, scale=size/128, a=x+14+(96-size)/2, b=x+119+(96-size)/2;
  board+=card(x,y,232,148)+label(x+12,y+20,size+' px  ·  rest / smile')
    +transform(a,y+23,scale,scale,sample('CHILD','S','rest-01'))
    +transform(b,y+23,scale,scale,sample('CHILD','S','smile-01'));
}
board+=label(26,642,'Art proof only  ·  same pinned feet  ·  no live renderer or portrait assignment');

if (process.argv.length !== 3) throw new Error('Pass one new disposable output directory');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out,{mode:0o700}); // Fails if it already exists. Do not overwrite source or approved packs.
const write=(f,text)=>fs.writeFileSync(path.join(out,f),text,{flag:'wx'});
const raster=(source,target)=>{
  const run=spawnSync('inkscape',[source,'--export-filename='+target,'--export-background-opacity=0'],{cwd:out,encoding:'utf8'});
  if(run.status!==0)throw Error(run.error?.message ?? run.stderr ?? 'Inkscape export failed');
};
write('atlas-source.svg',svg(PAGE_W,PAGE_H,pageDraw.join('\n')));
raster('atlas-source.svg',PNG_NAME);
write(PROOF_NAME,svg(764,651,board));
for (const f of ['rest-01','smile-01']) {
  write('mouth-'+f+'-check.svg',svg(128,128,sample('CHILD','S',f)));
  raster('mouth-'+f+'-check.svg','mouth-'+f+'-check.png');
}
const page=fs.readFileSync(path.join(out,PNG_NAME));
const stageAnchors=Object.fromEntries(STAGES.map((stage)=>[stage,Object.fromEntries(D4.map((dir)=>{
  const v=drawSpec(stage,dir), keys=['foot.center','neck','head.center','eye.left','eye.right','mouth'];
  return [dir,{face:dir==='N'?'hidden':'visible',headScale:v.headScale,
    anchors:Object.fromEntries(keys.map((k)=>[k,v.anchors[k]]))}];
}))]));
const data={
  schema:'r2.face-components.candidate@1', status:'art-source-and-rgba-candidate-not-engine-integrated',
  source:{file:SVG_NAME,sha256:sha(faceBytes)},
  inheritOnlyArtRig:{file:RIG_FILE,version:rig.artRigVersion,sha256:RIG_SHA,sourceSize:SOURCE_SIZE,footPx:FOOT,stageAnchors},
  groupPolicy:{stages:STAGES,visibleDirections:VISIBLE,hiddenDirections:['N'],pose:'idle',
    fallback:'none',preservesExistingAtlases:true,authorIdentityAssignment:false},
  page:{file:PNG_NAME,w:PAGE_W,h:PAGE_H,format:'RGBA8888',cell:{w:SIZE,h:SIZE},cols:COLUMNS,rows:ROWS,
    minTransparentRimPx:4,byteLength:page.length,sha256:sha(page),decodedRgbaBytes:PAGE_W*PAGE_H*4,
    sampler:{mag:'nearest',min:'nearest',flipY:true,generateMipmaps:false,srgb:true,alpha:'straight'}},
  roster, frames
};
write(MANIFEST_NAME,JSON.stringify(data,null,2)+'\n');
console.log('R2 face art: '+frames.length+' layers, '+PAGE_W+'x'+PAGE_H+' true RGBA, SHA256 '+data.page.sha256);
