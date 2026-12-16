/* Production-format export of original SVG art. No runtime atlas, saves, or reference image is altered. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const root=path.dirname(fileURLToPath(import.meta.url));
const p=n=>path.join(root,n);
const read=n=>fs.readFileSync(p(n));
const write=(n,s)=>fs.writeFileSync(p(n),s);
const sha=b=>createHash('sha256').update(b).digest('hex');
const original=read('source/r2-directional-layer-manifest-v2.json');
const sourceHash=sha(original);
if(sourceHash!=='0fdcf90eaf24e50839fe384726372c2cf1ed0ae4361346a7401871a14ffc5457') throw Error('Reviewed art manifest did not match');
const S=JSON.parse(original);
const stages=['ADULT','CHILD'];
const directions=['S','E','N','W'];
const presets=['tide','kiln'];
const hands=['right','left'];
const size=128;
const pxAnchor={x:64,y:109};
const anchor={x:64/128,y:109/128};
const center={x:anchor.x,y:1-anchor.y};
const KEY='r2.private-art-import@1';
const PACK='r2.look.d4.idle.v2';
const flatName='r2-humanoid-d4-idle-flat-v2.png';
const overlayName='r2-humanoid-d4-idle-overlay-v2.png';
const sample='r2-import-nearest-scale-proof-v2.png';
const W=512, L=1024;
const ns='http://www.w3.org/2000/svg';
const svg=(w,h,c)=>'<svg xmlns="'+ns+'" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+c+'</svg>\n';
const cell=(i,w)=>({x:i%(w/size)*size,y:Math.floor(i/(w/size))*size,w:size,h:size});
const uv=(f,w,h=w)=>({offsetU:f.x/w,offsetV:1-(f.y+f.h)/h,repeatU:f.w/w,repeatV:f.h/h});
const rectOf=(i,w)=>{const f=cell(i,w);return {frame:f,uv:uv(f,w)}};
const shaFile=f=>sha(read(f));
const own=(o,k)=>Object.hasOwn(o,k);

const glyphs=[];
const oEntries={};
for (const id of S.stablePartIds) {
  const part=S.parts[id];
  for (const dir of directions) {
    const def=part.variants[dir];
    if (!def.file) continue; // rear faces hidden; hand gear has its single canonical S raster
    if(!/^parts\/[a-z0-9-]+--[SENW]\.svg$/.test(def.file)) throw Error('Unexpected editable SVG ref');
    const raw=read('source/'+def.file);
    const s=raw.toString('utf8');
    const match=s.match(/^<svg[^>]+>([\s\S]+)<\/svg>\s*$/);
    if(!match||!s.includes('viewBox="0 0 128 128"')||/<(?:image|script|foreignObject|text)|href=/.test(match[1])) throw Error('Not a local editable part: '+id);
    let shape=match[1].replace(/^(<g) id="[a-z0-9-]+--[SENW]"/,'$1');
    if (/ id=/.test(shape)||!shape.includes('style="color:#d79b71"')) throw Error('Original art wrapper changed: '+id);
    const colors=['body','head'].includes(part.slot)?Object.keys(S.paletteIds):['natural'];
    for (const color of colors) {
      const n=glyphs.length;
      const key=PACK+'.layer.'+id+'.'+dir+'.'+color;
      const symbol='o'+n;
      const inset=colors[0]==='natural'?shape:shape.replace('style="color:#d79b71"','style="color:'+S.paletteIds[color]+'"');
      glyphs.push({key,symbol,svg:inset});
      const {frame,uv:tex}=rectOf(n,L);
      oEntries[key]={
        page:'overlay',partId:id,slot:part.slot,direction:dir,palette:color,cellIndex:n,frame,uv:tex,
        sourceSize:{w:size,h:size},sourceOriginPx:def.origin,stageAllowlist:part.compatibleStages,
        originalEditablePath:'source/'+def.file,originalSvgSha256:sha(raw)
      };
    }
  }
}
if(glyphs.length!==59) throw Error('Overlay expected 59 cells, got '+glyphs.length);
const gByKey=new Map(glyphs.map(g=>[g.key,g]));
const defs='<defs>'+glyphs.map(g=>'<g id="'+g.symbol+'">'+g.svg+'</g>').join('\n')+'</defs>';
const layerKey=(part,dir,color)=>PACK+'.layer.'+part+'.'+dir+'.'+color;
const planKey=(stage,preset,dir,hand)=>stage+'.'+preset+'.'+dir+'.'+hand;
const flatKey=(stage,preset,dir)=>PACK+'.'+stage+'.'+preset+'.'+dir;
const frameDraw=(symbol,shift='')=>'<use href="#'+symbol+'" xlink:href="#'+symbol+'"'+(shift?' transform="'+shift+'"':'')+'/>';

function makePlan(stage,preset,dir,hand){
  const set=S.presets[preset];
  const rig=S.roles[stage].idleDirections[dir], a=rig.anchors;
  const held=set.gear==='gear-workshop-square-01';
  const far=held?rig.handDepth[hand]==='far':rig.equipmentVisibility.satchelDepth==='far';
  const entry=(slot,part,d,color,name,sc,fx=1,order='mid')=>{
    const id=layerKey(part,d,color);
    if(!own(oEntries,id)||!a[name]||!oEntries[id].stageAllowlist.includes(stage)) throw Error('Unshipped part/anchor '+id);
    return {slot,layer:id,anchorName:name,anchorPx:[...a[name]],scaleX:sc*fx,scaleY:sc,order};
  };
  const gear=held
    ? {...entry('gear',set.gear,'S','natural','grip.'+hand,rig.handScale,rig.carryOrientation[hand],far?'behind':'inFront'),physicalHand:hand}
    : {...entry('gear',set.gear,dir,'natural','back.attach',rig.outerScale,1,far?'behind':'inFront'),physicalHand:null};
  const composite=[...(far?[gear]:[]),entry('body',rig.body,dir,set.palette,'foot.center',1,1,'ground'),
    entry('head',set.head,dir,set.palette,'neck',rig.headScale)];
  if(dir!=='N') composite.push(entry('face',set.face,dir,'natural','neck',rig.headScale));
  composite.push(entry('hair',set.hair,dir,'natural','neck',rig.headScale),
    entry('outer',set.outer,dir,'natural','wardrobe.chest',rig.outerScale),...(!far?[gear]:[]));
  return {stage,rigKey:PACK+'.rig.'+stage,preset,direction:dir,pose:'idle',physicalHand:held?hand:null,footPx:[...a['foot.center']],layers:composite};
}
const plans={};
const frames={};
for(const [s,stage] of stages.entries()) for(const [t,preset] of presets.entries()) for(const [d,dir] of directions.entries()) {
  for(const hand of hands) plans[planKey(stage,preset,dir,hand)]=makePlan(stage,preset,dir,hand);
  const i=(s*presets.length+t)*directions.length+d;
  const {frame,uv:tex}=rectOf(i,W);
  const key=flatKey(stage,preset,dir);
  const right=plans[planKey(stage,preset,dir,'right')];
  frames[key]={page:'flat',...{stage,rigKey:right.rigKey,preset,direction:dir,pose:'idle',physicalHand:right.physicalHand},
    frame,uv:tex,cellIndex:i,sourceSize:{w:size,h:size},anchor,footPx:pxAnchor,
    threeSpriteCenter:center,fromLayerAssembly:planKey(stage,preset,dir,'right')};
}
function compose(plan){
  // No baked ground shadow: whichever renderer uses this sheet retains own contact-shadow pass.
  return plan.layers.map(a=>{
    const tile=oEntries[a.layer];
    const [ox,oy]=tile.sourceOriginPx;
    // Body pixels have absolute origins. Translate them via bottom-pivot, not via cell center.
    const [x,y]=a.slot==='body'?[a.anchorPx[0]-pxAnchor.x, a.anchorPx[1]-pxAnchor.y]:a.anchorPx;
    return frameDraw(gByKey.get(a.layer).symbol,'translate('+x+' '+y+') scale('+a.scaleX+' '+a.scaleY+') translate('+(-ox)+' '+(-oy)+')');
  }).join('');
}
const move=(f,content)=>'<g transform="translate('+f.x+' '+f.y+')">'+content+'</g>';
write('flat-atlas-source.svg',svg(W,W,defs+Object.values(frames).map(f=>move(f.frame,compose(plans[f.fromLayerAssembly]))).join('\n')));
write('overlay-atlas-source.svg',svg(L,L,defs+glyphs.map((g,i)=>move(cell(i,L),frameDraw(g.symbol))).join('\n')));
function exportPng(from,to) {
  const shot=spawnSync('inkscape',[from,'--export-filename='+to,'--export-background-opacity=0'],{cwd:root,encoding:'utf8'});
  if(shot.status!==0) throw Error('Vector source export failed: '+(shot.error??shot.stderr??shot.status));
}
exportPng('flat-atlas-source.svg',flatName);
exportPng('overlay-atlas-source.svg',overlayName);
const sampler={mag:'nearest',min:'nearest',generateMipmaps:false,srgb:true,flipY:true,alpha:'straight'};
const page=(name,width,cols,entries)=>({image:name,format:'RGBA8888',size:{w:width,h:width},cellSize:{w:size,h:size},
  cols,rows:cols,occupiedCells:Object.keys(entries).length,compressedBytes:read(name).length,
  sha256:shaFile(name),gpuRgbaBaseBytes:width*width*4,sampler});
const pack={
 schemaVersion:KEY, reviewStatus:'private-offline-import-candidate-not-engine-integrated',
 assetNamespace:PACK, sourceArtManifestSha256:sourceHash, rendererAuditCommit:'d1618e6c940c87f3b38bb60e4bacacd35bb44bff',
 units:{imageOrigin:'top-left', feetAnchorPx:pxAnchor, threeSpriteCenter:center, screenProofCss:[60,90,120],
   worldSize:'adapter supplies existing character world size independently of source texture dimensions'},
 runtime:{stageAllowlist:stages,directionAllowlist:directions,poseAllowlist:['idle'],stageFallback:'none',
    unknownStyleFallback:'none',stagedOnly:{measure:'authored proof in v2 source, intentionally absent from both active PNG pages'},
    loadPolicy:'select flat OR overlay for a renderer rollout phase; neither replaces v1 atlas',
    shadow:'none-baked; renderer-owned',database:false,model:false,liveContentIds:false},
 samplePresets:S.presets,
 pages:{flat:page(flatName,W,4,frames), overlay:page(overlayName,L,8,oEntries)},
 frames, layers:oEntries, plans,
};
write('r2-private-art-import-v2.json',JSON.stringify(pack,null,2)+'\n');

// Readability proof samples the *exported bitmap* under a nearest-speed image directive.
// The composed sheet itself above is direct original vector output.
const png='data:image/png;base64,'+read(flatName).toString('base64');
const css='<style>text{font-family:Noto Sans,sans-serif;fill:#4e3b30}.title{font-size:27px;font-weight:700}.subtitle{font-size:13px}.label{font-size:14px;font-weight:700}</style>';
const caption=(x,y,s,k='subtitle')=>'<text x="'+x+'" y="'+y+'" class="'+k+'">'+s+'</text>';
let board='<rect width="948" height="794" rx="14" fill="#f4ebd8"/><path d="M20 78H928" stroke="#c8b494"/>';
board+=caption(22,38,'R2 IMPORT CANDIDATE · NEAREST SAMPLE','title')+
       caption(22,61,'512×512 composed PNG | 128px cells | sample at 1×, same pixel feet | no live integration');
const records=[];
let clips="";
for(const [si,stage] of stages.entries()) {
 const y=97+si*324,preset=si===0?'kiln':'tide';
 board+=caption(16,y+18,stage,'label');
 for(const [j,dir] of directions.entries()) {
   const x=96+j*207;
   const back=j%2?'#e4d6b7':'#eee4d0';
   board+='<rect x="'+x+'" y="'+y+'" width="190" height="316" rx="10" fill="'+back+'" stroke="#c8b494"/>';
   board+=caption(x+10,y+19,dir+' · '+preset,'label');
   const key=flatKey(stage,preset,dir);
   const f=frames[key].frame;
   for(const [k,n] of [120,90,60].entries()){
     const px=x+Math.round((190-n)/2),py=y+[26,151,246][k];
     const clip='cut'+records.length;
     clips+='<clipPath id="'+clip+'" clipPathUnits="userSpaceOnUse"><rect x="'+px+'" y="'+py+'" width="'+n+'" height="'+n+'"/></clipPath>';
     board+='<g clip-path="url(#'+clip+')"><g transform="translate('+px+' '+py+') scale('+(n/128)+') translate('+(-f.x)+' '+(-f.y)+')"><use href="#bitmap" xlink:href="#bitmap"/></g></g>';
     board+=caption(x+10,py+18,n+'px');
     records.push({key,x:px,y:py,size:n,background:back});
   }
 }
}
board+=caption(22,772,'Independent offline asset gate. Runtime should keep sRGB + nearest, no mipmaps and exact per-page UV dimensions.');
write('r2-import-nearest-scale-proof-v2.svg',svg(948,794,'<defs>'+clips+'<image id="bitmap" x="0" y="0" width="512" height="512" href="'+png+'" xlink:href="'+png+'" style="image-rendering:optimizeSpeed" /></defs>'+css+board));
exportPng('r2-import-nearest-scale-proof-v2.svg',sample);
write('nearest-proof-samples.json',JSON.stringify(records,null,2)+'\n');

const summary={flat:{frames:Object.keys(frames).length,bytes:pack.pages.flat.compressedBytes,sha:pack.pages.flat.sha256},overlays:{frames:Object.keys(oEntries).length,bytes:pack.pages.overlay.compressedBytes,sha:pack.pages.overlay.sha256},overlayPlans:Object.keys(plans).length,
  previewSha:shaFile(sample)};
console.log(JSON.stringify(summary,null,2));
