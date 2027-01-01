/** Operator-only record of the two explicitly built and reviewed browser modules.
 * No implicit build or launch. Run only after both fixed recipes completed in
 * the reviewed clean checkout, then independently verify/pin the digest. */
import { closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  dawnBookmarkArtifactSha256,dawnCreekOrchardSugarOperatorManifestPath,describeDawnCreekOrchardSugarReviewedArtifacts,
  isDawnBookmarkSourceCommit,loadDawnCreekOrchardSugarOperatorBundles,
} from '../server/src/net/r2_dawn_creek_orchard_sugar_operator_bundles.ts';

export function recordDawnCreekOrchardSugarReviewedBuild(args:readonly string[]):number{
  if(args.length!==2||args[0]!=='--record-reviewed-build'||!isDawnBookmarkSourceCommit(args[1])){
    console.error('用法：node scripts/r2-dawn-creek-orchard-sugar-bundle-manifest.ts --record-reviewed-build <已复核的完整提交>');
    return 2;
  }
  try{
    const commit=args[1],path=dawnCreekOrchardSugarOperatorManifestPath,parent=dirname(path);
    const bytes=Buffer.from(describeDawnCreekOrchardSugarReviewedArtifacts(commit),'utf8');
    if(!constants.O_DIRECTORY||!constants.O_NOFOLLOW)throw Error('Native output custody flags required');
    const before=lstatSync(parent,{bigint:true});
    if(realpathSync(parent)!==parent||!before.isDirectory()||typeof process.getuid!=='function'||
      before.uid!==BigInt(process.getuid())||(before.mode&0o022n)!==0n||before.ino===0n)
      throw Error('Unverified output custody');
    const dir=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{
      const sameParent=()=>{
        const n=lstatSync(parent,{bigint:true});
        return n.isDirectory()&&n.dev===before.dev&&n.ino===before.ino&&n.mode===before.mode&&n.uid===before.uid&&
          realpathSync(parent)===parent;
      };
      const d=fstatSync(dir,{bigint:true});
      if(!d.isDirectory()||d.dev!==before.dev||d.ino!==before.ino||d.mode!==before.mode||d.uid!==before.uid||!sameParent())
        throw Error('Output custody changed');
      const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
      if(!sameParent())throw Error('Output custody changed after write');
      fsyncSync(dir);
    }finally{closeSync(dir);}
    const sha=dawnBookmarkArtifactSha256(bytes);
    loadDawnCreekOrchardSugarOperatorBundles(commit,sha);
    // This is the browser manifest digest for later independent operator review,
    // not approval, a browser-module digest or a substitute for real build provenance.
    console.log(sha);
    return 0;
  }catch{
    // Never overwrite or delete a record left by an uncertain write.
    console.error('未确认浏览器产物清单；现有文件未被重写。');
    return 1;
  }
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=recordDawnCreekOrchardSugarReviewedBuild(process.argv.slice(2));
