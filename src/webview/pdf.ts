import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createPdfWorker,type PdfWorkerHandle} from './pdfWorker';

declare const acquireVsCodeApi:()=>{postMessage(message:unknown):void};
declare global {interface Window {__PDF_WORKER__:string;__PDF_ASSETS__:string;}}
const vscode=acquireVsCodeApi();
const root=document.getElementById('app')!;
pdfjs.GlobalWorkerOptions.workerSrc=window.__PDF_WORKER__;
let generation=0;
let startup:AbortController|undefined;
let workerHandle:PdfWorkerHandle|undefined;
let pdfWorker:pdfjs.PDFWorker|undefined;
let loading:pdfjs.PDFDocumentLoadingTask|undefined;
let rendering:pdfjs.RenderTask|undefined;
function element<K extends keyof HTMLElementTagNameMap>(tag:K,cls:string,text?:string):HTMLElementTagNameMap[K]{
 const node=document.createElement(tag);node.className=cls;if(text!==undefined)node.textContent=text;return node;
}
function shell(name:string){
 const header=element('header','toolbar');const info=element('div','header-text');
 info.append(element('strong','title',name),element('span','subtitle','PDF · Read-only preview'));
 const reload=element('button','button','Reload');reload.onclick=()=>{reset();root.replaceChildren(element('div','loading','Opening PDF…'));vscode.postMessage({type:'reload'});};
 header.append(info,reload);const body=element('main','workspace');root.replaceChildren(header,body);return body;
}
function reset(){
 generation++;startup?.abort();startup=undefined;rendering?.cancel();rendering=undefined;
 const previous=loading;loading=undefined;
 const previousWorker=pdfWorker;const previousHandle=workerHandle;pdfWorker=undefined;workerHandle=undefined;
 if(previous)void previous.destroy().catch(console.error).finally(()=>{previousWorker?.destroy();previousHandle?.dispose();});
 else{previousWorker?.destroy();previousHandle?.dispose();}
}
function error(message:string){const body=shell('Preview unavailable');body.append(element('div','error',message));}
async function open(name:string,url:string){
 reset();const current=generation;const started=performance.now();const body=shell(name);
 const spinner=element('div','loading','Opening PDF…');body.append(spinner);
 try{
  const controller=new AbortController();startup=controller;
  const handle=await createPdfWorker(window.__PDF_WORKER__,controller.signal);
  if(current!==generation){handle.dispose();return;}
  workerHandle=handle;pdfWorker=pdfjs.PDFWorker.create({port:handle.worker});
  const workerReady=performance.now();
  console.info('[Workspace Viewer PDF worker]',{mode:'web-worker',workerReadyMs:Math.round(workerReady-started)});
  // Let PDF.js fetch the webview resource directly: no base64 or host message copies.
  const task=pdfjs.getDocument({url,worker:pdfWorker,enableXfa:false,useWorkerFetch:false,
   cMapUrl:window.__PDF_ASSETS__+'cmaps/',cMapPacked:true,
   standardFontDataUrl:window.__PDF_ASSETS__+'standard_fonts/',wasmUrl:window.__PDF_ASSETS__+'wasm/'});
  loading=task;
  const doc=await task.promise;if(current!==generation)return;
  const parsed=performance.now();
  const controls=element('div','pdf-controls');
  const prev=element('button','button','Previous');const next=element('button','button','Next');
  const label=element('span','muted');const zoom=element('select','zoom');zoom.setAttribute('aria-label','Zoom');
  for(const scale of [0.75,1,1.25,1.5,2]){const option=element('option','',`${scale*100}%`);option.value=String(scale);option.selected=scale===1.25;zoom.append(option);}
  controls.append(prev,label,next,zoom);
  const canvas=element('canvas','pdf-canvas');const stage=element('div','pdf-stage');stage.append(canvas);body.append(controls,stage);
  let pageNumber=1;let running=false;let pending=false;let first=true;
  async function draw(){
   if(current!==generation)return;
   if(running){pending=true;return;}running=true;
   try{
    const requested=pageNumber;const scale=Number(zoom.value);
    const page=await doc.getPage(requested);if(current!==generation)return;
    const viewport=page.getViewport({scale});canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas context unavailable');
    const render=page.render({canvas,canvasContext:ctx,viewport});rendering=render;
    await render.promise;if(current!==generation)return;
    spinner.remove();label.textContent=`Page ${requested} / ${doc.numPages}`;prev.disabled=requested<=1;next.disabled=requested>=doc.numPages;
    if(first){first=false;console.info('[Workspace Viewer PDF]',{workerMode:'web-worker',workerReadyMs:Math.round(workerReady-started),viewerStartupMs:Math.round(started),documentReadyMs:Math.round(parsed-started),firstPageMs:Math.round(performance.now()-started),navigationToFirstPageMs:Math.round(performance.now())});}
   }catch(err){if(current===generation){reset();error(err instanceof Error?err.message:String(err));}}
   finally{running=false;if(current===generation){rendering=undefined;if(pending){pending=false;void draw();}}}
  }
  prev.disabled=true;next.disabled=doc.numPages<=1;
  prev.onclick=()=>{pageNumber=Math.max(1,pageNumber-1);void draw();};
  next.onclick=()=>{pageNumber=Math.min(doc.numPages,pageNumber+1);void draw();};zoom.onchange=()=>void draw();
  await draw();
 }catch(err){if(current===generation){reset();error(err instanceof Error?err.message:String(err));}}
}
window.addEventListener('message',(event:MessageEvent)=>{
 const message=event.data;
 if(message?.type==='pdfOpen')void open(String(message.name),String(message.url));
 else if(message?.type==='error'){reset();error(String(message.message));}
});
window.addEventListener('pagehide',reset);
vscode.postMessage({type:'ready'});
