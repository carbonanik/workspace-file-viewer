import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {posix} from 'node:path';

const require=createRequire(__filename);
const bundle=build({entryPoints:['src/extension.ts'],bundle:true,platform:'node',format:'cjs',write:false,external:['vscode','./sql-wasm.js']});
async function harness(filename='small.PDF'){
 const result=await bundle;
 let provider:any;let receive:(message:unknown)=>Promise<void>=async()=>{};
 let disposed=false;let size=1024;let reads=0;let stats=0;
 const sent:any[]=[];const disposals:(()=>void)[]=[];
 const uri=(path:string)=>({path,toString:()=>`file://${path}`});
 const vscode={
  Uri:{joinPath:(base:{path:string},...parts:string[])=>uri(posix.join(base.path,...parts))},
  workspace:{fs:{stat:async()=>{stats++;return {size};},readFile:async()=>{reads++;return new TextEncoder().encode('BEGIN:VCALENDAR\nEND:VCALENDAR');}},getConfiguration:()=>({get:(_key:string,fallback:unknown)=>fallback})},
  window:{registerCustomEditorProvider:(_view:string,value:any)=>{provider=value;return {dispose(){}};},registerCommand(){},},
  commands:{registerCommand:()=>({dispose(){}})}
 };
 const module={exports:{} as any};
 const loaded:string[]=[];
 runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>{loaded.push(id);if(id==='vscode')return vscode;return require(id);},__dirname:'/extension/dist',Buffer,TextDecoder,TextEncoder,console,process,setTimeout,clearTimeout});
 module.exports.activate({extensionUri:uri('/extension'),subscriptions:[]});
 const webview={options:{} as any,html:'',cspSource:'https://webview.example',asWebviewUri:(resource:{path:string})=>`https://webview.example${resource.path}`,postMessage:async(message:any)=>{
  if(message.type==='pdfOpen'){
   const resource=decodeURIComponent(new URL(message.url).pathname);
   // Match VS Code: a root itself is denied; only its descendants are allowed.
   assert.ok(webview.options.localResourceRoots.some((root:any)=>resource!==root.path&&resource.startsWith(root.path.replace(/\/$/,'')+'/')),'PDF resource would receive 401: it must be a descendant of an allowed root');
  }
  sent.push(message);return true;
 },onDidReceiveMessage:(listener:typeof receive)=>{receive=listener;return {dispose(){disposed=true;}};}};
 const panel={webview,onDidDispose:(callback:()=>void)=>disposals.push(callback)};
 const document=provider.openCustomDocument(uri(`/workspace/${filename}`));
 await provider.resolveCustomEditor(document,panel);
 return {webview,sent,loaded,receive:(message:unknown)=>receive(message),setSize:(value:number)=>{size=value;},get reads(){return reads;},get stats(){return stats;},close(){disposals.forEach(fn=>fn());return disposed;}};
}
test('PDF startup authorizes its parent directory and uses a resource URL without reading PDF bytes',async()=>{
 const h=await harness('small file.PDF');
 assert.match(h.webview.html,/pdfViewer\.js/);
 assert.deepEqual(Array.from(h.webview.options.localResourceRoots,(uri:any)=>uri.path),['/extension/dist','/workspace']);
 assert.equal(h.sent.length,0);
 await h.receive({type:'ready'});
 assert.equal(h.sent[0].type,'pdfOpen');
 assert.equal(h.sent[0].url,'https://webview.example/workspace/small file.PDF');
 assert.equal(h.sent[0].data,undefined);assert.equal(h.reads,0);assert.equal(h.stats,1);
 // Database and other Node parser dependencies must stay uninitialized on PDF startup.
 assert.ok(h.loaded.every(id=>id==='vscode'||id.startsWith('node:')));
 await h.receive({type:'reload'});assert.equal(h.sent.length,2);assert.equal(h.reads,0);
 assert.equal(h.close(),true);
 await h.receive({type:'reload'});assert.equal(h.sent.length,2);
});
test('oversized PDFs are rejected before a file URL is sent, including on reload',async()=>{
 const h=await harness();h.setSize(26*1024*1024);
 await h.receive({type:'ready'});
 assert.equal(h.sent[0].type,'error');assert.match(h.sent[0].message,/25 MB preview limit/);
 assert.equal(h.reads,0);
 h.setSize(1024);await h.receive({type:'reload'});assert.equal(h.sent[1].type,'pdfOpen');
 h.setSize(26*1024*1024);await h.receive({type:'reload'});assert.equal(h.sent[2].type,'error');
});
test('non-PDF previews keep the normal reader and initialize their parser on demand',async()=>{
 const h=await harness('events.ics');
 assert.match(h.webview.html,/\/viewer\.js/);assert.doesNotMatch(h.webview.html,/pdfViewer\.js/);
 assert.deepEqual(Array.from(h.webview.options.localResourceRoots,(uri:any)=>uri.path),['/extension/dist']);
 await h.receive({type:'ready'});
 assert.equal(h.reads,1);assert.equal(h.sent[0].type,'preview');assert.equal(h.sent[0].preview.kind,'calendar');
});

test('PDFs in nested directories with spaces pass the webview resource permission check',async()=>{
 const h=await harness('vscode ext/test-file/Sheikh Mahfuz Islam Anik - Flutter Developer.pdf');
 assert.deepEqual(Array.from(h.webview.options.localResourceRoots,(uri:any)=>uri.path),['/extension/dist','/workspace/vscode ext/test-file']);
 await h.receive({type:'ready'});
 assert.equal(h.sent[0].type,'pdfOpen');assert.equal(h.reads,0);
});
