import esbuild from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
const watch = process.argv.includes('--watch');
await mkdir('dist', {recursive:true});
const host = {
 entryPoints:['src/extension.ts'],outfile:'dist/extension.js',bundle:true,platform:'node',format:'cjs',target:'node20',sourcemap:true,
 external:['vscode','./sql-wasm.js'],logLevel:'info'
};
const browser = {
 entryPoints:['src/webview/main.ts'],outfile:'dist/viewer.js',bundle:true,platform:'browser',format:'iife',target:'es2022',sourcemap:true,
 logLevel:'info'
};
if (watch) {
 const contexts=await Promise.all([esbuild.context(host),esbuild.context(browser)]);
 await Promise.all(contexts.map(c=>c.watch()));
} else await Promise.all([esbuild.build(host),esbuild.build(browser)]);
await copyFile('src/webview/styles.css','dist/styles.css');
const worker='node_modules/pdfjs-dist/build/pdf.worker.min.mjs';
const sqlRuntime='node_modules/sql.js/dist/sql-wasm.js';
const sqlWasm='node_modules/sql.js/dist/sql-wasm.wasm';
if(existsSync(sqlRuntime)) await copyFile(sqlRuntime,'dist/sql-wasm.js');
if(existsSync(sqlWasm)) await copyFile(sqlWasm,'dist/sql-wasm.wasm');
if (existsSync(worker)) await copyFile(worker,'dist/pdf.worker.min.mjs');
