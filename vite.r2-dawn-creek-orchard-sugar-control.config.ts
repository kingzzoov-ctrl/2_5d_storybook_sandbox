/** Explicit single-file browser recipe for the selected private five-room supply journey control.
 * Not loaded by Vite's ordinary entry, not a server, and no artwork or public
 * directory is copied. Run only as a separately authorized operator build. */
import { lstatSync,readdirSync,realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig,type Plugin } from 'vite';

const root=fileURLToPath(new URL('.',import.meta.url)).replace(/[\\/]$/,'');
const entry=join(root,'client/src/r2_original_dawn_creek_orchard_sugar_control.ts');
const outDir=join(root,'dist','r2-dawn-creek-orchard-sugar-v1','control');
const file='control.js';
const isolated:Plugin={
  name:'r2-dawn-creek-orchard-sugar-control-strict-single-es-module',
  buildStart(){
    if(realpathSync(root)!==root)throw Error('Explicit real repository root required');
    for(const path of [join(root,'dist'),join(root,'dist','r2-dawn-creek-orchard-sugar-v1'),outDir]){
      const s=lstatSync(path,{throwIfNoEntry:false});
      if(s&&(!s.isDirectory()||realpathSync(path)!==path))throw Error('Unverified bundle output directory');
    }
    if(lstatSync(outDir,{throwIfNoEntry:false})&&readdirSync(outDir).length!==0)
      throw Error('Use a fresh dedicated bundle output directory; existing output was not touched');
  },
  generateBundle(options,bundle){
    const entries=Object.values(bundle),chunk=entries[0];
    if(options.format!=='es'||entries.length!==1||!chunk||chunk.type!=='chunk'||!chunk.isEntry||
      chunk.fileName!==file||chunk.facadeModuleId!==entry||chunk.imports.length!==0||chunk.dynamicImports.length!==0||
      chunk.referencedFiles.length!==0)
      throw Error('Selected browser recipe must emit only its self-contained ESM entry');
  },
};

export default defineConfig({
  root,base:'./',envDir:false,publicDir:false,plugins:[isolated],
  build:{
    outDir,emptyOutDir:false,copyPublicDir:false,target:'es2022',sourcemap:false,
    lib:{entry,formats:['es'],fileName:()=>file},
  },
});
