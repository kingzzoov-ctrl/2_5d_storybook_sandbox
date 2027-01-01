/** Fixed and independent supply-journey artifact provenance. Never resolves legacy or ordinary bundles. */
import { Buffer } from 'node:buffer';
import { closeSync,constants,fstatSync,lstatSync,openSync,readSync,readdirSync,realpathSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { join } from 'node:path';
import {assertCleanDawnBookmarkSource,dawnBookmarkArtifactSha256,dawnBookmarkOperatorSourceRoot,isDawnBookmarkArtifactDigest,isDawnBookmarkSourceCommit} from './r2_dawn_bookmark_operator_bundles.ts';

const format='dawn-creek-orchard-sugar-v1' as const;
const maxArtifact=256*1024,maxManifest=4096,root=dawnBookmarkOperatorSourceRoot;
const outDir=join(root,'dist','r2-dawn-creek-orchard-sugar-v1'),manifestFile=join(outDir,'manifest.json');
const slots=Object.freeze({
  control:Object.freeze({file:'control.js',entry:'client/src/r2_original_dawn_creek_orchard_sugar_control.ts',recipe:'vite.r2-dawn-creek-orchard-sugar-control.config.ts'}),
  phone:Object.freeze({file:'phone.js',entry:'client/src/r2_original_dawn_creek_orchard_sugar_private_phone.ts',recipe:'vite.r2-dawn-creek-orchard-sugar-phone.config.ts'}),
});
type Role=keyof typeof slots;
type Recipe=Readonly<{file:string;entry:string;recipe:string}>;
type BundleSpec=Readonly<{kind:string;format:string;outDir:string;manifestFile:string;slots:Readonly<Record<Role,Recipe>>}>;
const dcosSpec:BundleSpec=Object.freeze({kind:'r2-dawn-creek-orchard-sugar-bundle-manifest@1',format,outDir,manifestFile,slots});
type Artifact=Readonly<{bytes:Uint8Array;sha256:string}>;
type Pair=Readonly<Record<Role,Artifact>>;
type ArtifactRecord=Readonly<{entry:string;recipe:string;artifact:string;bytes:number;sha256:string}>;
type Manifest=Readonly<{kind:string;format:string;sourceCommit:string;control:ArtifactRecord;phone:ArtifactRecord}>;
const brand:unique symbol=Symbol('verified fixed supply-journey connected mainline artifacts');
export type DawnCreekOrchardSugarOperatorBundles=Readonly<{[brand]:true}>;
const proofs=new WeakMap<DawnCreekOrchardSugarOperatorBundles,Pair>();
export const dawnCreekOrchardSugarOperatorManifestPath=manifestFile;
export {dawnBookmarkArtifactSha256,dawnBookmarkOperatorSourceRoot,isDawnBookmarkArtifactDigest,isDawnBookmarkSourceCommit};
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
    throw Error('Selected supply-journey bundle directory contains unknown or missing output');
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
const strictUtf8=(b:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(b);
const manifestText=(m:Manifest)=>JSON.stringify(m)+'\n';
function describe(role:Role,bytes:Uint8Array,p:Recipe):ArtifactRecord{
  strictUtf8(bytes);
  return Object.freeze({entry:p.entry,recipe:p.recipe,artifact:role+'/'+p.file,bytes:bytes.byteLength,
    sha256:dawnBookmarkArtifactSha256(bytes)});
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
  if(!isDawnBookmarkArtifactDigest(approvedManifestSha256))throw Error('Independently approved artifact manifest digest required');
  assertCleanDawnBookmarkSource(sourceCommit);
  directory(join(root,'dist'));
  const beforeRoot=directory(outDir),first=stableFile(manifestFile,maxManifest);
  if(dawnBookmarkArtifactSha256(first)!==approvedManifestSha256)throw Error('Unapproved supply-journey artifact manifest');
  const fresh=snapshot(sourceCommit,true,spec),after=stableFile(manifestFile,maxManifest);
  if(!first.equals(after)||!sameStat(beforeRoot,directory(outDir))||!first.equals(Buffer.from(manifestText(fresh.m),'utf8')))
    throw Error('Manifest does not prove these exact fixed browser artifacts');
  assertCleanDawnBookmarkSource(sourceCommit);
  return Object.freeze({
    control:Object.freeze({bytes:new Uint8Array(fresh.control.bytes),sha256:fresh.control.record.sha256}),
    phone:Object.freeze({bytes:new Uint8Array(fresh.phone.bytes),sha256:fresh.phone.record.sha256}),
  });
}
export function describeDawnCreekOrchardSugarReviewedArtifacts(sourceCommit:string):string{
  assertCleanDawnBookmarkSource(sourceCommit); const s=snapshot(sourceCommit,false,dcosSpec);
  assertCleanDawnBookmarkSource(sourceCommit); return manifestText(s.m);
}
export function loadDawnCreekOrchardSugarOperatorBundles(sourceCommit:string,approvedManifestSha256:string):DawnCreekOrchardSugarOperatorBundles{
  const p=loadApprovedPair(sourceCommit,approvedManifestSha256,dcosSpec), proof=Object.freeze({[brand]:true as const});
  proofs.set(proof,p);return proof;
}
export function readDawnCreekOrchardSugarOperatorBundles(proof:DawnCreekOrchardSugarOperatorBundles):Pair|null{
  const p=proofs.get(proof);
  return !p?null:Object.freeze({control:Object.freeze({...p.control,bytes:new Uint8Array(p.control.bytes)}),
    phone:Object.freeze({...p.phone,bytes:new Uint8Array(p.phone.bytes)})});
}
