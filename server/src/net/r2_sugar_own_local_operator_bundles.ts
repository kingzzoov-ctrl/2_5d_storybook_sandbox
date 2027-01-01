import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync,constants,fstatSync,lstatSync,openSync,readSync,readdirSync,realpathSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const maxArtifact=256*1024,maxManifest=4096;
const root=fileURLToPath(new URL('../../../',import.meta.url)).replace(/[\\/]$/,'');
type Role='control'|'phone';
type Recipe=Readonly<{file:string;entry:string;recipe:string}>;
type BundleSpec=Readonly<{kind:string;format:string;outDir:string;manifestFile:string;slots:Readonly<Record<Role,Recipe>>}>;
type Artifact=Readonly<{bytes:Uint8Array;sha256:string}>;
type Pair=Readonly<Record<Role,Artifact>>;
type ArtifactRecord=Readonly<{entry:string;recipe:string;artifact:string;bytes:number;sha256:string}>;
type Manifest=Readonly<{kind:string;format:string;sourceCommit:string;control:ArtifactRecord;phone:ArtifactRecord}>;
export const sugarOwnLocalOperatorSourceRoot=root;
export const sugarOwnLocalArtifactSha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
export const isSugarOwnLocalSourceCommit=(x:unknown):x is string=>
  typeof x==='string'&&/^[0-9a-f]{40}$/.exec(x)?.[0]===x;
export const isSugarOwnLocalArtifactDigest=(x:unknown):x is string=>
  typeof x==='string'&&/^[0-9a-f]{64}$/.exec(x)?.[0]===x;
const ownerUid=()=>{
  if(process.platform==='win32'||typeof process.getuid!=='function')throw Error('Verified native local artifact custody required');
  return BigInt(process.getuid());
};
function sameStat(a:BigIntStats,b:BigIntStats):boolean{
  return a.dev===b.dev&&a.ino!==0n&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode&&a.nlink===b.nlink&&
    a.size===b.size&&a.ctimeNs===b.ctimeNs&&a.mtimeNs===b.mtimeNs;
}
function directory(path:string):BigIntStats{
  const d=lstatSync(path,{bigint:true});
  if(!d.isDirectory()||d.ino===0n||d.uid!==ownerUid()||(d.mode&0o022n)!==0n||realpathSync(path)!==path)
    throw Error('Unverified selected bundle directory');
  return d;
}
function expectedNames(path:string,names:readonly string[]):void{
  const start=directory(path),entries=readdirSync(path).sort(),after=directory(path);
  if(!sameStat(start,after)||entries.length!==names.length||[...names].sort().some((name,i)=>entries[i]!==name))
    throw Error('Selected Sugar bundle directory contains unknown or missing output');
}
function stableFile(path:string,max:number):Buffer{
  if(!constants.O_NOFOLLOW||!constants.O_NONBLOCK)throw Error('Native selected bundle read flags unavailable');
  const uid=ownerUid(),before=lstatSync(path,{bigint:true});
  if(!before.isFile()||before.ino===0n||before.nlink!==1n||before.uid!==uid||(before.mode&0o022n)!==0n||
    before.size<1n||before.size>BigInt(max)||realpathSync(path)!==path)throw Error('Unverified selected bundle file');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const start=fstatSync(fd,{bigint:true});
    if(!start.isFile()||!sameStat(before,start))throw Error('Selected bundle changed before read');
    const bytes=Buffer.alloc(Number(start.size));
    let used=0;
    while(used<bytes.length){
      const n=readSync(fd,bytes,used,bytes.length-used,used);
      if(n===0)throw Error('Selected bundle cut short');
      used+=n;
    }
    const end=fstatSync(fd,{bigint:true}),named=lstatSync(path,{bigint:true});
    if(!sameStat(start,end)||!sameStat(start,named)||realpathSync(path)!==path)
      throw Error('Selected bundle changed during read');
    return bytes;
  }finally{closeSync(fd);}
}
/** Invoked only by the explicit operator/manifest CLI, not by the carrier,
 * ordinary game or a browser. No shell and no inherited Git override which
 * can substitute an alternate working tree, config or index. */
export function assertCleanSugarOwnLocalSource(sourceCommit:string):void{
  if(!isSugarOwnLocalSourceCommit(sourceCommit))throw Error('Pin the reviewed full source commit');
  directory(root);
  const env:NodeJS.ProcessEnv={...process.env};
  for(const k of Object.keys(env))if(k.startsWith('GIT_'))delete env[k];
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_OPTIONAL_LOCKS:'0',LC_ALL:'C'});
  const git=(args:readonly string[])=>execFileSync('git',['-C',root,'-c','core.fsmonitor=false','-c',
    'core.untrackedCache=false',...args],{cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:5000,maxBuffer:4*1024*1024});
  if(git(['rev-parse','--show-toplevel'])!==root+'\n'||git(['rev-parse','--verify','HEAD^{commit}'])!==sourceCommit+'\n')
    throw Error('Installed source is not the reviewed Sugar bundle commit');
  const indexed=git(['ls-files','-v','-z']).split('\0');
  if(indexed.pop()!==''||!indexed.length||indexed.some(x=>!x.startsWith('H '))||
     git(['status','--porcelain=v1','-z','--untracked-files=all','--ignore-submodules=none'])!==''||
     git(['rev-parse','--verify','HEAD^{commit}'])!==sourceCommit+'\n')
    throw Error('Selected source is dirty, partial or unverified');
}
const strictUtf8=(b:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(b);
const manifestText=(m:Manifest)=>JSON.stringify(m)+'\n';
function describe(role:Role,bytes:Uint8Array,p:Recipe):ArtifactRecord{
  strictUtf8(bytes);
  return Object.freeze({entry:p.entry,recipe:p.recipe,artifact:role+'/'+p.file,bytes:bytes.byteLength,
    sha256:sugarOwnLocalArtifactSha256(bytes)});
}
function snapshot(sourceCommit:string,hasManifest:boolean,spec:BundleSpec){
  const {outDir,slots}=spec;
  directory(root);
  directory(join(root,'dist'));
  const before=directory(outDir);
  expectedNames(outDir,hasManifest?['control','phone','manifest.json']:['control','phone']);
  const read=(role:Role)=>{
    const dir=join(outDir,role),p=slots[role],cut=directory(dir);
    expectedNames(dir,[p.file]);
    const bytes=stableFile(join(dir,p.file),maxArtifact),record=describe(role,bytes,p);
    expectedNames(dir,[p.file]);
    if(!sameStat(cut,directory(dir)))throw Error('Selected browser artifact directory changed');
    return Object.freeze({bytes,record});
  };
  const control=read('control'),phone=read('phone');
  if(control.record.sha256===phone.record.sha256)throw Error('Distinct control and game modules are required');
  const m:Manifest=Object.freeze({kind:spec.kind,format:spec.format,sourceCommit,control:control.record,phone:phone.record});
  expectedNames(outDir,hasManifest?['control','phone','manifest.json']:['control','phone']);
  if(!sameStat(before,directory(outDir)))throw Error('Selected bundle root changed');
  return Object.freeze({m,control,phone});
}
function loadApprovedPair(sourceCommit:string,approvedManifestSha256:string,spec:BundleSpec):Pair{
  const {outDir,manifestFile}=spec;
  if(!isSugarOwnLocalArtifactDigest(approvedManifestSha256))throw Error('Independently approved artifact manifest digest required');
  assertCleanSugarOwnLocalSource(sourceCommit);
  directory(join(root,'dist'));
  const beforeRoot=directory(outDir),first=stableFile(manifestFile,maxManifest);
  if(sugarOwnLocalArtifactSha256(first)!==approvedManifestSha256)throw Error('Unapproved Sugar artifact manifest');
  const fresh=snapshot(sourceCommit,true,spec),after=stableFile(manifestFile,maxManifest);
  if(!first.equals(after)||!sameStat(beforeRoot,directory(outDir))||!first.equals(Buffer.from(manifestText(fresh.m),'utf8')))
    throw Error('Manifest does not prove these exact fixed browser artifacts');
  assertCleanSugarOwnLocalSource(sourceCommit);
  return Object.freeze({
    control:Object.freeze({bytes:new Uint8Array(fresh.control.bytes),sha256:fresh.control.record.sha256}),
    phone:Object.freeze({bytes:new Uint8Array(fresh.phone.bytes),sha256:fresh.phone.record.sha256}),
  });
}
function copyPair(pair:Pair|undefined):Pair|null{
  return !pair?null:Object.freeze({
    control:Object.freeze({...pair.control,bytes:new Uint8Array(pair.control.bytes)}),
    phone:Object.freeze({...pair.phone,bytes:new Uint8Array(pair.phone.bytes)}),
  });
}

/** Exact fixed Sugar @1 artifacts; never served by an ordinary carrier. */
const sugarOutDir=join(root,'dist','r2-sugar-own-local-v1');
const sugarSpec:BundleSpec=Object.freeze({
  kind:'r2-sugar-own-local-bundle-manifest@1',
  format:'sugar-own-local-dry-custody-v1',
  outDir:sugarOutDir,manifestFile:join(sugarOutDir,'manifest.json'),
  slots:Object.freeze({
    control:Object.freeze({file:'control.js',entry:'client/src/r2_original_sugar_own_local_control.ts',
      recipe:'vite.r2-sugar-own-local-control.config.ts'}),
    phone:Object.freeze({file:'phone.js',entry:'client/src/r2_original_sugar_own_local_private_phone.ts',
      recipe:'vite.r2-sugar-own-local-phone.config.ts'}),
  }),
});
const sugarBundleBrand:unique symbol=Symbol('verified fixed Sugar pair artifacts');
export type SugarOwnLocalOperatorBundles=Readonly<{[sugarBundleBrand]:true}>;
const sugarBundlesByProof=new WeakMap<SugarOwnLocalOperatorBundles,Pair>();
export const sugarOwnLocalOperatorManifestPath=sugarSpec.manifestFile;
export function describeSugarOwnLocalReviewedArtifacts(sourceCommit:string):string{
  assertCleanSugarOwnLocalSource(sourceCommit);
  const s=snapshot(sourceCommit,false,sugarSpec);
  assertCleanSugarOwnLocalSource(sourceCommit);
  return manifestText(s.m);
}
export function loadSugarOwnLocalOperatorBundles(sourceCommit:string,approvedManifestSha256:string):SugarOwnLocalOperatorBundles{
  const pair=loadApprovedPair(sourceCommit,approvedManifestSha256,sugarSpec);
  const proof:SugarOwnLocalOperatorBundles=Object.freeze({[sugarBundleBrand]:true as const});
  sugarBundlesByProof.set(proof,pair);return proof;
}
export function readSugarOwnLocalOperatorBundles(proof:SugarOwnLocalOperatorBundles):Pair|null{
  return copyPair(sugarBundlesByProof.get(proof));
}
