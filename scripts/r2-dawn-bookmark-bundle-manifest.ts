/** Operator-only record of the two explicitly built and reviewed browser modules.
 * No implicit build or launch. Run only after both fixed recipes completed in
 * the reviewed clean checkout, then independently verify/pin the digest. */
import { closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  dawnBookmarkArtifactSha256,dawnBookmarkOperatorManifestPath,describeDawnBookmarkReviewedArtifacts,
  isDawnBookmarkSourceCommit,loadDawnBookmarkOperatorBundles,
  dawnWestRoundtripOperatorManifestPath,describeDawnWestRoundtripReviewedArtifacts,loadDawnWestRoundtripOperatorBundles,
} from '../server/src/net/r2_dawn_bookmark_operator_bundles.ts';

function record(args:readonly string[],west=false):number{
  if(args.length!==2||args[0]!=='--record-reviewed-build'||!isDawnBookmarkSourceCommit(args[1])){
    console.error(west?'用法：node scripts/r2-dawn-west-roundtrip-bundle-manifest.ts --record-reviewed-build <已复核的完整提交>':
      '用法：node scripts/r2-dawn-bookmark-bundle-manifest.ts --record-reviewed-build <已复核的完整提交>');
    return 2;
  }
  try{
    const commit=args[1],path=west?dawnWestRoundtripOperatorManifestPath:dawnBookmarkOperatorManifestPath,parent=dirname(path);
    const bytes=Buffer.from(west?describeDawnWestRoundtripReviewedArtifacts(commit):describeDawnBookmarkReviewedArtifacts(commit),'utf8');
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
    if(west)loadDawnWestRoundtripOperatorBundles(commit,sha);
    else loadDawnBookmarkOperatorBundles(commit,sha);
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

/** Dedicated v4 script is the only caller selecting the WEST manifest. */
export function recordDawnWestRoundtripReviewedBuild(args:readonly string[]):number{return record(args,true);}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=record(process.argv.slice(2));
