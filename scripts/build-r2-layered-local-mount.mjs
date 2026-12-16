/** FND790: explicit local module package, no HTML, startup, listener or device launch. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';
import { r2BrowserModuleGuard } from './build-r2-browser-candidate.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
const root=join(repo,'preview/r2-browser');
const entry='layered-local-mount.mjs';
const targetArt='art/r2/source/humanoids/';
const assets=Object.freeze([
  ['assets/neutral-back.json',targetArt+'composition/v1/neutral-backing-front-v1.json',16958,'a0a650a2ddf5e9a98118637acdf3ac61e4fc4648cad4ae9c300332fc8c2e4101'],
  ['assets/neutral-back.png',targetArt+'composition/v1/neutral-backing-front-v1.png',60925,'2b1512cc8e7108e4212e51fb629d90374a1dd2f64ae9ef8a11c14f6c3a633aac'],
  ['assets/neutral-face.json',targetArt+'face-components/v1/r2-face-components-v1.json',38316,'dbdd10d2b2c43b87f0df1712631ca1b325d6bee939bdf493168b4792098a5d0b'],
  ['assets/neutral-face.png',targetArt+'face-components/v1/r2-face-components-alpha-v1.png',4821,'4c3bc18301e6b34862dd292357d70b0c73c75cd984835dfb202df3ab90c05a44'],
]);
const exportsExpected=['mountR2LayeredLocalPackage','probeR2LayeredLocalPackage'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const normal=id=>id.replaceAll('\\','/').split('?',1)[0];

export async function buildLayeredLocalPackage() {
  const files=new Map();
  for(const [name,source,size,expected] of assets) {
    const bytes=await readFile(join(repo,source));
    if(bytes.length!==size||hash(bytes)!==expected)throw new Error('R2 layered source differs from pinned bytes: '+name);
    files.set(name,bytes);
  }
  const result=await build({root,base:'./',configFile:false,envDir:false,publicDir:false,logLevel:'silent',
    cacheDir:join(tmpdir(),'r2-layered-vite-'+process.pid),plugins:[r2BrowserModuleGuard()],
    build:{target:'es2022',write:false,sourcemap:false,assetsInlineLimit:0,emptyOutDir:false,
      lib:{entry:join(root,entry),formats:['es'],fileName:()=>entry},
      rollupOptions:{output:{codeSplitting:false}}}});
  const outputs=(Array.isArray(result)?result:[result]).flatMap(r=>r.output??[]);
  const chunk=outputs[0];
  if(outputs.length!==1||chunk?.type!=='chunk'||chunk.fileName!==entry||!chunk.isEntry||
      chunk.imports.length||chunk.dynamicImports.length||(chunk.referencedFiles??[]).length||
      JSON.stringify([...chunk.exports].sort())!==JSON.stringify(exportsExpected)) {
    throw new Error('Expected single closed layered ESM export; no HTML or startup assets');
  }
  const included=new Set(Object.keys(chunk.modules).map(normal));
  for(const sub of [
    'preview/r2-browser/layered-local-mount.mjs',
    'client/src/three/r2_dawn_creek_layered_scene.ts','client/src/net/r2_dawn_creek_local_controls.ts',
    'client/src/three/r2_dawn_creek_terrain_stage.ts','client/src/three/r2_layered_actor_art.ts',
    'client/src/three/r2_actor_png_runtime_decode.ts','client/src/three/r2_face_components_png_runtime_decode.ts',
  ]) if(!included.has(normal(join(repo,sub))))throw new Error('Layered build missing required real module: '+sub);
  files.set(entry,Buffer.from(chunk.code));
  return {files,digests:Object.fromEntries([...files].map(([path,bytes])=>[path,hash(bytes)]))};
}

// VM verification only. Decode true pinned PNG bytes for a fixture bitmap;
// this is not a Chromium decoder, native graphics context, or device claim.
function rgba(bytes) {
  const b=Buffer.from(bytes),w=b.readUInt32BE(16),h=b.readUInt32BE(20);
  if(w!==512||(h!==512&&h!==256)||b[24]!==8||b[25]!==6||b[28]!==0)throw new Error('Fixture PNG profile mismatch');
  const chunks=[];
  for(let i=8;i+12<=b.length;) {
    const n=b.readUInt32BE(i),tag=b.toString('ascii',i+4,i+8);
    if(i+12+n>b.length)throw new Error('Truncated fixture PNG');
    if(tag==='IDAT')chunks.push(b.subarray(i+8,i+8+n));
    if(tag==='IEND')break;
    i+=n+12;
  }
  const stride=w*4,len=(stride+1)*h,filtered=inflateSync(Buffer.concat(chunks),{maxOutputLength:len});
  if(filtered.length!==len)throw new Error('Unexpected fixture scanlines');
  const data=new Uint8ClampedArray(stride*h), out=new Uint8Array(data.buffer);
  for(let y=0;y<h;y++)for(let x=0;x<stride;x++){
    const i=y*stride+x,r=y*(stride+1),f=filtered[r];
    const l=x<4?0:out[i-4],a=y===0?0:out[i-stride],c=y===0||x<4?0:out[i-stride-4];
    const dl=Math.abs(a-c),da=Math.abs(l-c),dc=Math.abs(l+a-2*c);
    const paeth=dl<=da&&dl<=dc?l:da<=dc?a:c;
    if(f>4)throw new Error('Unexpected PNG filter');
    out[i]=filtered[r+x+1]+(f===0?0:f===1?l:f===2?a:f===3?(l+a)>>1:paeth);
  }
  return {width:w,height:h,data};
}
function insist(ok,why){if(!ok)throw new Error('FND790 '+why);}
async function caught(fn){try{await fn();return false;}catch{return true;}}
export async function verifyExactEmittedPackage({files}) {
  if(typeof vm.SourceTextModule!=='function')throw new Error('Use --experimental-vm-modules for the emitted fixture');
  const host=new URL('https://r2-package-fixture.invalid/pkg/');
  const requests=[],profiles=[];
  let fault=null,bitmapClosed=0;
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(){let image;return {drawImage(bitmap){image=bitmap;},getImageData(){return image;}};}
  }
  const context=vm.createContext({
    URL,ArrayBuffer,DataView,Uint8Array,Uint8ClampedArray,Blob,AbortController,TextDecoder,
    setTimeout,clearTimeout,crypto:globalThis.crypto,isSecureContext:true,location:new URL(host),
    OffscreenCanvas:Canvas,
    createImageBitmap:async blob=>{
      const image=rgba(new Uint8Array(await blob.arrayBuffer()));
      profiles.push([image.width,image.height]);
      return {...image,close(){bitmapClosed++;}};
    },
    fetch:async(url,settings)=>{
      insist(url.href.startsWith(host.href)&&settings.mode==='same-origin'&&settings.credentials==='omit'&&
        settings.redirect==='error'&&settings.signal,'unexpected fixture fetch');
      const key=url.href.slice(host.href.length);
      insist(assets.some(([n])=>n===key),'unapproved asset fetch');
      requests.push(key);
      const b=Uint8Array.from(files.get(key));
      if(fault==='short'&&key==='assets/neutral-face.json')return new Response(b.subarray(1));
      if(fault==='long'&&key==='assets/neutral-face.png')return new Response(Buffer.concat([b,Buffer.from([0])]));
      if(fault==='tamper'&&key==='assets/neutral-face.png')b[b.length-1]^=1;
      return new Response(b);
    },
  });
  const mod=new vm.SourceTextModule(files.get(entry).toString('utf8'),{context,
    identifier:new URL(entry,host).href,initializeImportMeta(meta){meta.url=new URL(entry,host).href;}});
  await mod.link(()=>{throw new Error('Unexpected ESM dependency');});
  await mod.evaluate();
  insist(requests.length===0&&profiles.length===0,'import is not inert');
  const mount=mod.namespace.mountR2LayeredLocalPackage,probe=mod.namespace.probeR2LayeredLocalPackage;
  insist(await caught(()=>mount('wrong'))&&requests.length===0,'unbound module touched art');
  const report=await probe();
  const expected={kind:'art-probe',rgba:[96,66,54,255],size:[128,128],center:[.5,19/128],foot:[4.5,12.5,0]};
  insist(JSON.stringify(report)===JSON.stringify(expected),'wrong real composite pixel/foot');
  insist(requests.length===4&&JSON.stringify(profiles)==='[[512,512],[512,256]]'&&bitmapClosed===2,'wrong actual page routes');
  for(const f of ['short','long','tamper']) {
    fault=f;
    insist(await caught(probe)&&profiles.length===2,'wrong bounds or unsigned bytes reach codec: '+f);
  }
  context.location=new URL('https://other.invalid/');
  const before=requests.length;
  insist(await caught(probe)&&requests.length===before,'wrong origin reached fetch');
  return {fixture:'exact-emitted-ESM-plus-VM-canvas',pixel:report.rgba,profiles,negative:4};
}
async function destination(input) {
  if(!input||!isAbsolute(input))throw new Error('Use an absolute fresh temporary output directory');
  const requested=resolve(input),target=join(await realpath(dirname(requested)),basename(requested));
  const within=(base,path)=>{const r=relative(base,path);return r!==''&&!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);};
  const root=await realpath(repo);
  if(!within(await realpath(tmpdir()),target)||target===root||within(root,target))throw new Error('Output must be under temp, outside checkout');
  return target;
}
async function run(args) {
  const verify=args.at(-1)==='--verify-emitted';
  if(verify)args=args.slice(0,-1);
  const check=args.length===1&&args[0]==='--check';
  if(!check&&!(args.length===2&&args[0]==='--out-dir'))throw new Error('Use --check or --out-dir ABSOLUTE_NEW_DIRECTORY [--verify-emitted]');
  const folder=check?null:await destination(args[1]);
  const built=await buildLayeredLocalPackage();
  const evidence=verify?await verifyExactEmittedPackage(built):null;
  if(folder) {
    await mkdir(folder,{mode:0o700});
    await mkdir(join(folder,'assets'),{mode:0o700});
    // Writable names are exactly the closed module and four fixed safe paths.
    for(const [path,bytes] of built.files)await writeFile(join(folder,path),bytes,{flag:'wx'});
  }
  console.log(JSON.stringify({files:built.digests,wroteFiles:folder!==null,roomConnected:false,evidence}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error=>{console.error(error instanceof Error?error.message:'Layered package failed');process.exitCode=1;});
}
