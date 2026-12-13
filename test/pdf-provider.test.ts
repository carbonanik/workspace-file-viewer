import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {posix} from 'node:path';
import JSZip from 'jszip';

const require=createRequire(__filename);
const bundle=build({entryPoints:['src/extension.ts'],bundle:true,platform:'node',format:'cjs',write:false,external:['vscode','./sql-wasm.js']});
async function harness(filename='small.PDF'){
 const result=await bundle;
 let provider:any;let receive:(message:unknown)=>Promise<void>=async()=>{};
 let disposed=false;let size=1024;let reads=0;let stats=0;
 let fileData:Uint8Array=new TextEncoder().encode('BEGIN:VCALENDAR\nEND:VCALENDAR');const config=new Map<string,unknown>();const opened:string[]=[];
 const sent:any[]=[];const disposals:(()=>void)[]=[];
 const changes:Record<string,(value:any)=>void>={};let watcherDisposed=false;
 const writes:any[]=[];const commands:any[]=[];let saveTarget:any;let selected:any;
 const uri=(path:string)=>({path,fsPath:path,toString:()=>`file://${path}`});
 const vscode={
  env:{openExternal:async(uri:any)=>{opened.push(uri.path);return true;}},
  Uri:{parse:(value:string)=>uri(value),joinPath:(base:{path:string},...parts:string[])=>uri(posix.join(base.path,...parts))},
  RelativePattern:class {constructor(public base:any,public pattern:string){}},
  workspace:{
   createFileSystemWatcher:()=>({dispose(){watcherDisposed=true;},onDidChange:(cb:any)=>{changes.change=cb;return {dispose(){}};},onDidCreate:(cb:any)=>{changes.create=cb;return {dispose(){}};},onDidDelete:(cb:any)=>{changes.delete=cb;return {dispose(){}};}}),
   onDidChangeConfiguration:()=>({dispose(){}}),
   fs:{stat:async()=>{stats++;return {size};},readFile:async()=>{reads++;return fileData;},writeFile:async(...args:any[])=>{writes.push(args);}},getConfiguration:()=>({get:(key:string,fallback:unknown)=>config.get(key)??fallback})},
  window:{registerCustomEditorProvider:(_view:string,value:any)=>{provider=value;return {dispose(){}};},registerCommand(){},showSaveDialog:async()=>saveTarget,showOpenDialog:async()=>selected,showErrorMessage:(message:string)=>{sent.push({type:'hostError',message});}},
  commands:{registerCommand:()=>({dispose(){}}),executeCommand:async(...args:any[])=>commands.push(args)}
 };
 const module={exports:{} as any};
 const loaded:string[]=[];
 runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:(id:string)=>{loaded.push(id);if(id==='vscode')return vscode;if(id==='node:fs')return {...require(id),readFileSync:(file:string,...args:any[])=>String(file).endsWith('/pdfjs/web/viewer.html')?require('node:fs').readFileSync('vendor/pdfjs/web/viewer.html','utf8'):require(id).readFileSync(file,...args)};return require(id);},__dirname:'/extension/dist',Buffer,TextDecoder,TextEncoder,console,process,setTimeout,clearTimeout,setImmediate,clearImmediate});
 const extensionUri={...uri('/extension'),fsPath:process.cwd()};
 module.exports.activate({extensionUri,subscriptions:[]});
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
 return {webview,sent,loaded,writes,commands,uri,changes,opened,setData:(data:Uint8Array)=>{fileData=data;},setSetting:(key:string,value:unknown)=>config.set(key,value),setSaveTarget:(path:string)=>{saveTarget=uri(path);},select:(path:string)=>{selected=[uri(path)];},get watcherDisposed(){return watcherDisposed;},receive:(message:unknown)=>receive(message),setSize:(value:number)=>{size=value;},get reads(){return reads;},get stats(){return stats;},close(){disposals.forEach(fn=>fn());return disposed;}};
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

test('PDF viewer keeps reader controls and removes editing and layout options',async()=>{
 const h=await harness();
 for(const id of ['findInput','viewer','viewsManager','passwordDialog','documentPropertiesDialog','printServiceDialog'])assert.ok(h.webview.html.includes(`id="${id}"`),id);
 for(const id of ['thumbnailsViewMenu','outlinesViewMenu'])assert.match(h.webview.html,new RegExp(`id="${id}"[^>]*role="option"`),id);
 for(const id of ['attachmentsViewMenu','layersViewMenu'])assert.match(h.webview.html,new RegExp(`id="${id}"[^>]*hidden`),id);
 for(const id of ['editorModeButtons','editorHighlightButton','editorFreeTextButton','editorInkButton','editorStampButton','editorStampAddImage','pageRotateCw','pageRotateCcw','cursorSelectTool','cursorHandTool','scrollPage','scrollVertical','scrollHorizontal','scrollWrapped','spreadNone','spreadOdd','spreadEven','imageAltTextSettings','altTextSettingsDialog'])assert.doesNotMatch(h.webview.html,new RegExp(`id="${id}"`),id);
 assert.match(h.webview.html,/worker-src blob:/);
 assert.doesNotMatch(h.webview.html,/script-src[^;]*'unsafe-inline'/);
 await h.receive({type:'ready'});
 assert.equal(h.sent[0].defaults.scale,'auto');assert.equal(h.sent[0].defaults.sidebar,false);
});

test('PDF file watcher debounces changes, filters other files and is disposed',async()=>{
 const h=await harness();await h.receive({type:'ready'});
 h.changes.change(h.uri('/workspace/other.pdf'));
 await new Promise(resolve=>setTimeout(resolve,180));assert.equal(h.sent.length,1);
 h.changes.change(h.uri('/workspace/small.PDF'));h.changes.create(h.uri('/workspace/small.PDF'));
 await new Promise(resolve=>setTimeout(resolve,180));assert.equal(h.sent.length,2);
 h.changes.delete(h.uri('/workspace/small.PDF'));h.close();assert.equal(h.watcherDisposed,true);
 await new Promise(resolve=>setTimeout(resolve,180));assert.equal(h.sent.length,2);
});

test('PDF exports use a save dialog and never overwrite the source document',async()=>{
 const h=await harness();
 await h.receive({type:'pdfSave',name:'small.PDF',data:Buffer.from('pdf copy').toString('base64')});
 assert.equal(h.writes.length,0);
 h.setSaveTarget('/workspace/copy.pdf');
 await h.receive({type:'pdfSave',name:'small.PDF',data:Buffer.from('pdf copy').toString('base64')});
 assert.equal(h.writes[0][0].path,'/workspace/copy.pdf');assert.equal(h.writes[0][1].toString(),'pdf copy');
 h.setSaveTarget('/workspace/small.PDF');
 await h.receive({type:'pdfSave',name:'small.PDF',data:'cGRm'});
 assert.equal(h.writes.length,1);assert.match(h.sent.at(-1).message,/source PDF unchanged/);
 await h.receive({type:'pdfSave',name:'x',data:'invalid!'});
 assert.equal(h.writes.length,1);assert.match(h.sent.at(-1).message,/Invalid or oversized/);
});

test('PDF Open File and Reopen as Text route through VS Code',async()=>{
 const h=await harness();h.select('/workspace/another.pdf');
 await h.receive({type:'pdfOpenFile'});await h.receive({type:'pdfReopenAsText'});
 assert.equal(h.commands[0][0],'vscode.openWith');assert.equal(h.commands[0][1].path,'/workspace/another.pdf');assert.equal(h.commands[0][2],'workspaceViewer.preview');
 assert.equal(h.commands[1][1].path,'/workspace/small.PDF');assert.equal(h.commands[1][2],'default');
});


test('PowerPoint file changes reload the visual preview and respect autoReload configuration',async()=>{
 const zip=new JSZip();zip.file('ppt/presentation.xml','<p:presentation xmlns:p="urn:p"><p:sldIdLst/></p:presentation>');
 const h=await harness('deck.pptx');h.setData(await zip.generateAsync({type:'nodebuffer'}));await h.receive({type:'ready'});
 assert.equal(h.sent[0].type,'preview',h.sent[0].message);assert.equal(h.sent[0].preview.kind,'slides');assert.equal(h.sent[0].preview.resource,'file:///workspace/deck.pptx');
 h.changes.change(h.uri('/workspace/deck.pptx'));h.changes.create(h.uri('/workspace/deck.pptx'));
 await new Promise(r=>setTimeout(r,180));assert.equal(h.sent.length,2);
 h.setSetting('pptx.autoReload',false);h.changes.change(h.uri('/workspace/deck.pptx'));
 await new Promise(r=>setTimeout(r,180));assert.equal(h.sent.length,2);
 await h.receive({type:'reload'});assert.equal(h.sent.length,3);assert.equal(h.close(),true);assert.equal(h.watcherDisposed,true);
});

test('PowerPoint PNG save validates content, respects cancellation and protects the source',async()=>{
 const h=await harness('deck.pptx');const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
 await h.receive({type:'presentationSavePng',slide:2,data:data.toString('base64')});assert.equal(h.writes.length,0);
 h.setSaveTarget('/workspace/slide.png');await h.receive({type:'presentationSavePng',slide:2,data:data.toString('base64')});assert.equal(h.writes.length,1);assert.ok(h.writes[0][1].equals(data));
 h.setSaveTarget('/workspace/deck.pptx');await h.receive({type:'presentationSavePng',data:data.toString('base64')});assert.equal(h.writes.length,1);assert.match(h.sent.at(-1).message,/source presentation/);
 await h.receive({type:'presentationSavePng',data:Buffer.from('not PNG').toString('base64')});assert.equal(h.writes.length,1);assert.match(h.sent.at(-1).message,/Invalid slide PNG/);
 h.close();
});

test('PowerPoint hyperlinks route only explicit HTTP(S) URLs through VS Code',async()=>{
 const h=await harness('deck.pptx');for(const url of ['command:workbench.action.quit','javascript:alert(1)','file:///private/file','data:text/plain,hello'])await h.receive({type:'presentationLink',url});assert.equal(h.opened.length,0);
 await h.receive({type:'presentationLink',url:'https://example.com/reference'});assert.deepEqual(h.opened,['https://example.com/reference']);h.close();await h.receive({type:'presentationLink',url:'https://example.com/closed'});assert.equal(h.opened.length,1);
});

test('DOCX opens its isolated renderer, preserves bytes, validates links, and saves only an unchanged copy',async()=>{
 const h=await harness('Styled.DOCX');
 assert.match(h.webview.html,/docxViewer\.js/);assert.match(h.webview.html,/docx\.css/);assert.match(h.webview.html,/style-src 'nonce-/);
 assert.doesNotMatch(h.webview.html,/script-src[^;]*'unsafe-inline'/);
 assert.deepEqual(Array.from(h.webview.options.localResourceRoots,(uri:any)=>uri.path),['/extension/dist']);
 const zip=new JSZip();zip.file('word/document.xml','<document>Document</document>');
 const bytes=await zip.generateAsync({type:'uint8array'});h.setData(bytes);
 await h.receive({type:'ready'});
 assert.equal(h.sent[0].preview.kind,'document');assert.equal(h.sent[0].preview.docx.base64,Buffer.from(bytes).toString('base64'));
 await h.receive({type:'docxLink',url:'javascript:alert(1)'});await h.receive({type:'docxLink',url:'file:///etc/passwd'});assert.equal(h.opened.length,0);
 await h.receive({type:'docxLink',url:'https://example.com/doc'});assert.equal(h.opened.length,1);
 h.setSaveTarget('/workspace/Styled-copy.docx');await h.receive({type:'docxSaveCopy'});
 assert.equal(h.writes.length,1);assert.deepEqual(Buffer.from(h.writes[0][1]),Buffer.from(bytes));
 h.setSaveTarget('/workspace/Styled.DOCX');await h.receive({type:'docxSaveCopy'});assert.equal(h.writes.length,1);assert.equal(h.sent.at(-1).type,'hostError');
 h.changes.change(h.uri('/workspace/Styled.DOCX'));await new Promise(resolve=>setTimeout(resolve,200));assert.equal(h.sent.filter(m=>m.type==='preview').length,2);
 h.close();assert.equal(h.watcherDisposed,true);
});
