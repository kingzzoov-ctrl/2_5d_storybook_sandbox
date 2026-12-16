/**
 * Export the new original R2 gear art using the exact reviewed v2 anchors.
 * node build-gear-candidates.mjs NEW_OUTPUT_DIRECTORY [--proof]
 * --proof only makes a local board over the pinned #767 neutral plates.
 * No game, world, item, network, provider, or live asset registration.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const here=path.dirname(fileURLToPath(import.meta.url)), D4=['S','E','N','W'], STAGES=['ADULT','CHILD'];
const HANDS=['left','right'], SIDE=64, PAGE=256, F={x:64,y:109};
const XML='http://www.w3.org/2000/svg', XLINK='http://www.w3.org/1999/xlink';
const SOURCE='gear-originals-v1.svg', RIG='../../v2/r2-directional-layer-manifest-v2.json';
const RIG_SHA='0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457';
const PAGE_NAME='r2-gear-alpha-v1.png', MANIFEST='r2-gear-candidate-v1.json';
const STACK=['far-gear','back','face','front','near-gear'];
const SLING='post-roll-01', SPANNER='valve-spanner-01';
const digest=b=>createHash('sha256').update(b).digest('hex');
const fmt=n=>Number(n.toFixed(6));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const xml=(w,h,c)=>'<svg xmlns="'+XML+'" xmlns:xlink="'+XLINK+'" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">\n'+c+'\n</svg>\n';
const dxf=(x,y,sx,sy,markup)=>'<g transform="translate('+fmt(x)+' '+fmt(y)+') scale('+fmt(sx)+' '+fmt(sy)+')">'+markup+'</g>';

const rigBytes=fs.readFileSync(path.resolve(here,RIG));
if (digest(rigBytes)!==RIG_SHA) throw new Error('Unreviewed v2 gear rig');
const rig=JSON.parse(rigBytes);
if (rig.artRigVersion!=='r2.art.proof.directional.v2'||!same(rig.cell,[128,128])||!same(rig.pivot,[F.x,F.y])) {
  throw new Error('Wrong reviewed source canvas or foot');
}
const source=fs.readFileSync(path.join(here,SOURCE));
const text=source.toString('utf8');
if (/<(?:image|script|style|foreignObject|iframe|use|a)\b|\b(?:href|on\w+)\s*=|url\s*\(/i.test(text)) {
  throw new Error('Only original local SVG geometry is supported');
}
const allowed=[...D4.map(d=>SLING+'--'+d),SPANNER+'--hand'];
const shapes=new Map();
for(const [,id,inner] of text.matchAll(/<g id="([a-zA-Z0-9-]+)" transform="translate\([\d.\- ]+\)">([\s\S]*?)<\/g>/g)){
  if (!allowed.includes(id)||shapes.has(id)||!inner.trim()) throw new Error('Unapproved editable art group');
  if (inner.replace(/<path\s+[a-zA-Z0-9. #",=\-\/]+\/>/g,'').trim()) throw new Error('Unapproved SVG primitive');
  shapes.set(id,inner.trim());
}
if (shapes.size!==allowed.length) throw new Error('Missing original SVG drawing');

const boxes=[], strokes=[], paintings=new Map();
const clampCrop=n=>Math.max(0,Math.min(128-SIDE,Math.floor(n)-SIDE/2));
function draw(st,dir,kind,hand){
  const v=rig.roles[st].idleDirections[dir], carried=kind===SPANNER;
  if (carried ? (st!=='ADULT'||!HANDS.includes(hand)) : hand!==null) throw new Error('Wrong stage or anatomy');
  const slot=carried?'hand':'back';
  const link=carried?'grip.'+hand:'back.attach';
  const raw=v.anchors[link];
  if (!Array.isArray(raw)||raw.length!==2||raw.some(n=>!Number.isFinite(n))
    || !same(v.anchors['foot.center'],[F.x,F.y])) throw new Error('Authored anchor mismatch');
  const [x,y]=raw, depth=carried?v.handDepth[hand]:v.equipmentVisibility.satchelDepth;
  const orientation=carried?v.carryOrientation[hand]:1;
  const scale=carried?v.handScale:v.outerScale;
  if (!['near','far'].includes(depth)||![-1,1].includes(orientation)||!Number.isFinite(scale)||scale<=0) {
    throw new Error('Missing reviewed stage depth or scale');
  }
  const group=carried?SPANNER+'--hand':SLING+'--'+dir;
  const k='r2.gear.v1.'+kind+'.'+st+'.'+dir+'.'+(hand??'back');
  const mark=dxf(x,y,orientation*scale,scale,shapes.get(group));
  const i=boxes.length, frame={x:i%4*SIDE,y:Math.floor(i/4)*SIDE,w:SIDE,h:SIDE};
  const crop={x:clampCrop(x),y:clampCrop(y),w:SIDE,h:SIDE};
  boxes.push({key:k,artRef:kind,stage:st,direction:dir,pose:'idle',slot,physicalHand:hand,
    anchor:link,anchorPx:{x,y},localCropAnchor:{x:fmt(x-crop.x),y:fmt(y-crop.y)},
    orientation,scale:{x:fmt(orientation*scale),y:scale},depth,sourceGroup:group,
    sourceSize:{w:128,h:128},footPx:F,frame,crop});
  paintings.set(k,mark);
  strokes.push('<clipPath id="pack-cell-'+i+'"><rect x="'+frame.x+'" y="'+frame.y+'" width="64" height="64"/></clipPath>');
  strokes.push('<g clip-path="url(#pack-cell-'+i+')">'+dxf(frame.x-crop.x,frame.y-crop.y,1,1,mark)+'</g>');
}
for(const st of STAGES)for(const d of D4)draw(st,d,SLING,null);
for(const d of D4)for(const h of HANDS)draw('ADULT',d,SPANNER,h);
if (boxes.length!==16||new Set(boxes.map(x=>x.key)).size!==16) throw new Error('Unexpected gear coverage');

if (!(process.argv.length===3 || (process.argv.length===4 && process.argv[3]==='--proof'))) {
  throw new Error('Pass one new scratch directory and optional --proof');
}
const wantProof=process.argv[3]==='--proof';
let board;
if (wantProof) {
  // This optional scratch-only proof composes if, and only if, the exact
  // separately approved neutral art is present. It never edits that art.
  const neutralDir=path.resolve(here,'../../composition/v1');
  const png=fs.readFileSync(path.join(neutralDir,'neutral-backing-front-v1.png'));
  const json=fs.readFileSync(path.join(neutralDir,'neutral-backing-front-v1.json'));
  if (digest(png)!=='2b1512cc8e7108e4212e51fb629d90374a1dd2f64ae9ef8a11c14f6c3a633aac'
    || digest(json)!=='a0a650a2ddf5e9a98118637acdf3ac61e4fc4648cad4ae9c300332fc8c2e4101') {
    throw new Error('Unreviewed neutral proof substrate');
  }
  const plate=JSON.parse(json);
  const substrate=(stage,dir,plane)=>{
    const r=plate.frames.find(x=>x.stage===stage&&x.direction===dir&&x.plane===plane).frame;
    return '<g clip-path="url(#neutral-window)"><use href="#neutral-page" xlink:href="#neutral-page" x="'
      +(-r.x)+'" y="'+(-r.y)+'"/></g>';
  };
  const sample=(st,d,hand)=>{
    const list=boxes.filter(f=>f.stage===st&&f.direction===d&&(f.physicalHand===null||f.physicalHand===hand));
    const gear=depth=>list.filter(f=>f.depth===depth).map(f=>paintings.get(f.key)).join('');
    return gear('far')+substrate(st,d,'back')+substrate(st,d,'front')+gear('near');
  };
  const label=(x,y,t,n=11)=>'<text x="'+x+'" y="'+y+'" font-family="sans-serif" font-size="'+n+'" fill="#4d3a2f">'+t+'</text>';
  const card=(x,y,w,h)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="12" fill="#fff8e8" stroke="#d7ba94"/>';
  board='<defs><clipPath id="neutral-window"><rect x="0" y="0" width="128" height="128"/></clipPath><image id="neutral-page" x="0" y="0" width="512" height="512" href="data:image/png;base64,'+png.toString('base64')
    +'"/></defs><rect width="970" height="432" rx="15" fill="#ecdbc0"/>'
    +label(22,36,'R2  /  POST ROLL + VALVE SPANNER',24)
    +label(22,61,'Face-free art proof. Far items hide behind the body; near items draw above the coat.');
  for(const [i,d] of D4.entries()){
    const x=20+i*234;
    board+=card(x,78,222,164)+label(x+11,98,'ADULT  ·  '+d);
    board+=dxf(x+5,103,.66,.66,sample('ADULT',d,'left'))+dxf(x+110,103,.66,.66,sample('ADULT',d,'right'));
    board+=label(x+10,226,'Anatomical left')+label(x+115,226,'Anatomical right');
    board+=card(x,254,222,147)+label(x+11,276,'CHILD  ·  '+d+'  ·  COSMETIC SLING');
    board+=dxf(x+65,280,.68,.68,sample('CHILD',d,null));
    board+=label(x+55,389,'No child hand-tool asset');
  }
  board+=label(20,419,'Source art only. Pinned v2 grip, pivot and depth; no identity, stock or gameplay.');
  board=xml(970,432,board);
}

const out=path.resolve(process.argv[2]);
fs.mkdirSync(out,{mode:0o700});
const write=(name,text)=>fs.writeFileSync(path.join(out,name),text,{flag:'wx'});
const raster=(from,to)=>{
  const r=spawnSync('inkscape',[from,'--export-filename='+to,'--export-background-opacity=0'],{cwd:out,encoding:'utf8'});
  if(r.status!==0)throw Error(r.error?.message??r.stderr??'Offline art export failed');
};
write('gear-atlas-source.svg',xml(PAGE,PAGE,strokes.join('\n')));
raster('gear-atlas-source.svg',PAGE_NAME);
if(board){
  write('gear-working-proof.svg',board);
  raster('gear-working-proof.svg','gear-working-proof.png');
}
const bytes=fs.readFileSync(path.join(out,PAGE_NAME));
const pack={
  schema:'r2.gear-art.candidate@1', status:'source-art-only-no-engine-or-item-identity',
  source:{file:SOURCE,sha256:digest(source)},
  reviewedRig:{file:RIG,version:rig.artRigVersion,sha256:RIG_SHA,sourceSize:{w:128,h:128},footPx:F},
  artContract:{directions:D4,pose:'idle',depthStack:STACK,assignment:'none',inheritance:false,fallback:'none',
    scopedParts:[{ref:SLING,slot:'back',stages:STAGES,physicalHand:null},
    {ref:SPANNER,slot:'hand',stages:['ADULT'],physicalHands:HANDS}]},
  page:{file:PAGE_NAME,w:PAGE,h:PAGE,cell:{w:SIDE,h:SIDE},cols:4,rows:4,
    format:'RGBA8888',minTransparentRimPx:4,byteLength:bytes.length,sha256:digest(bytes),decodedRgbaBytes:PAGE*PAGE*4,
    sampler:{mag:'nearest',min:'nearest',flipY:true,generateMipmaps:false,srgb:true,alpha:'straight'}},
  frames:boxes,
};
write(MANIFEST,JSON.stringify(pack,null,2)+'\n');
console.log('R2 gear: '+pack.frames.length+' art frames; SHA-256 '+pack.page.sha256);
