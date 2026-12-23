/** Explicit isolated bundle for the protected original Dawn page.
 * The ordinary Vite entry, scripts, sprite art and default deployment stay
 * untouched. Use only for the optional authenticated server selection. */
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  publicDir:false,
  build:{
    outDir:'dist/r2-dawn',
    emptyOutDir:true,
    target:'es2022',
    sourcemap:false,
    lib:{
      entry:fileURLToPath(new URL('./client/src/formal/r2_original_dawn_page.ts',import.meta.url)),
      formats:['es'],
      fileName:()=> 'assets/r2-dawn.js',
    },
  },
});
