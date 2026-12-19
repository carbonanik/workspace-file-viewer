import esbuild from 'esbuild';
import { mkdir, copyFile, cp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
const watch = process.argv.includes('--watch');
await mkdir('dist', {recursive:true});
const host = {
 entryPoints:{extension:'src/extension.ts',spreadsheets:'src/adapters/spreadsheets.ts',documents:'src/adapters/documents.ts',other:'src/adapters/other.ts',database:'src/adapters/database.ts',sqliteWorker:'src/sqlite/worker.ts',parseWorker:'src/adapters/worker.ts'},outdir:'dist',bundle:true,platform:'node',format:'cjs',target:'node20',sourcemap:true,
 external:['vscode','node-sqlite3-wasm'],logLevel:'info',
 plugins:[{name:'defer-format-parsers',setup(build){
  build.onResolve({filter:/^node-sqlite3-wasm$/},()=>({path:'./sqlite/node-sqlite3-wasm.js',external:true}));
  // Keep heavy format parsers out of the extension activation bundle entirely.
  build.onResolve({filter:/^\.\/(spreadsheets|documents|other|database)$/},args=>{
   if(args.kind==='dynamic-import' && /[/\\]adapters[/\\](index|worker)\.ts$/.test(args.importer))return {path:args.path+'.js',external:true};
  });
 }}]
};
const browser = {
 entryPoints:{viewer:'src/webview/main.ts',pdfViewer:'src/webview/pdf.ts'},outdir:'dist',minify:true,bundle:true,platform:'browser',format:'iife',target:'es2022',sourcemap:true,
 logLevel:'info'
};
// DOCX has its own small bundle and no shipped source maps or font collection.
const docxBrowser={entryPoints:{docxViewer:'src/webview/docx.ts'},outdir:'dist',minify:true,bundle:true,platform:'browser',format:'iife',target:'es2022',sourcemap:false,logLevel:'info'};
if (watch) {
 const contexts=await Promise.all([esbuild.context(host),esbuild.context(browser),esbuild.context(docxBrowser)]);
 await Promise.all(contexts.map(c=>c.watch()));
} else await Promise.all([esbuild.build(host),esbuild.build(browser),esbuild.build(docxBrowser)]);
await copyFile('src/webview/docx.css','dist/docx.css');
await mkdir('dist/docx-licenses',{recursive:true});
await copyFile('node_modules/docx-preview/LICENSE','dist/docx-licenses/docx-preview-LICENSE');
await copyFile('node_modules/jszip/LICENSE.markdown','dist/docx-licenses/JSZip-LICENSE');
await mkdir('dist/licenses',{recursive:true});
await copyFile('node_modules/papaparse/LICENSE','dist/licenses/papaparse-LICENSE');
await copyFile('node_modules/postal-mime/LICENSE.txt','dist/licenses/postal-mime-LICENSE');
if (existsSync('node_modules/xlsx/LICENSE')) await copyFile('node_modules/xlsx/LICENSE','dist/licenses/xlsx-LICENSE');
else await rm('dist/licenses/xlsx-LICENSE',{force:true});
await rm('dist/licenses/exceljs-LICENSE',{force:true});
await copyFile('src/webview/styles.css','dist/styles.css');
await copyFile('src/webview/pdf.css','dist/pdf.css');
await cp('vendor/pdfjs/web','dist/pdfjs/web',{recursive:true});
const pdfVersion=JSON.parse(await readFile('node_modules/pdfjs-dist/package.json','utf8')).version;
if(pdfVersion!=='6.5.438')throw new Error('Update vendor/pdfjs alongside pdfjs-dist; the full viewer and API must match (expected 6.5.438).');
const worker='node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
await mkdir('dist/sqlite',{recursive:true});
await copyFile('node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.js','dist/sqlite/node-sqlite3-wasm.js');
await copyFile('node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.wasm','dist/sqlite/node-sqlite3-wasm.wasm');
await copyFile('node_modules/node-sqlite3-wasm/LICENSE','dist/sqlite/LICENSE');
// Remove obsolete assets from previous builds so incremental packages stay lean.
await Promise.all(['sql-wasm.js','sql-wasm.wasm'].map(file=>rm('dist/'+file,{force:true})));
if (existsSync(worker)) await copyFile(worker,'dist/pdf.worker.min.mjs');

for(const directory of ['cmaps','standard_fonts','wasm','iccs']) await cp(`node_modules/pdfjs-dist/${directory}`,`dist/pdfjs/${directory}`,{recursive:true});
await copyFile('node_modules/pdfjs-dist/LICENSE','dist/pdfjs/LICENSE');
