import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createPdfWorker,type PdfWorkerHandle} from './pdfWorker';
import type {PdfDefaults} from '../core/pdfSettings';
import {listenForPdfViewerLoaded} from './pdfStartup';

interface ViewState {
 resource:string;page:number;scale:string;left:number;top:number;rotation:number;
 scrollMode:number;spreadMode:number;sidebar:number;cursor:number;
}
interface OpenMessage {type:'pdfOpen';resource:string;name:string;url:string;defaults:PdfDefaults;}
// The generic viewer is a separately vendored JavaScript application. Keep its
// integration at this boundary; the public rendering API remains typed above.
declare global {interface Window {
 __PDF_CONFIG__:{worker:string;assets:string};
 PDFViewerApplication:any;
 PDFViewerApplicationOptions:{set(name:string,value:unknown):void;setAll(values:Record<string,unknown>):void};
}}
declare const acquireVsCodeApi:()=>{postMessage(message:unknown):void;getState():ViewState|undefined;setState(state:ViewState):void};
const vscode=acquireVsCodeApi();
const config=window.__PDF_CONFIG__;
if(!config){
 const message='The PDF viewer was updated while VS Code was running. Run Developer: Reload Window from the Command Palette, then reopen the PDF.';
 const root=document.getElementById('app');if(root)root.textContent=message;
 throw new Error(message);
}
let app:any;
let handle:PdfWorkerHandle|undefined;
let worker:pdfjs.PDFWorker|undefined;
let startup:AbortController|undefined;
let current:OpenMessage|undefined;
let state:ViewState|undefined=vscode.getState();
let restoring=true;
let revision=0;
let queue=Promise.resolve();
let pending=0;
let started=0;
let workerReady=0;
let firstPage=true;

function notice(message:string){
 let box=document.getElementById('workspacePdfNotice');
 if(!box){box=document.createElement('div');box.id='workspacePdfNotice';box.setAttribute('role','alert');document.body.append(box);}
 box.replaceChildren(document.createTextNode(message));
 const retry=document.createElement('button');retry.textContent='Reload';retry.onclick=()=>vscode.postMessage({type:'reload'});box.append(retry);
}
function saveState(location?:any){
 if(restoring||!app?.pdfDocument||!current)return;
 const viewer=app.pdfViewer;
 const previous=state?.resource===current.resource?state:undefined;
 state={resource:current.resource,page:location?.pageNumber??viewer.currentPageNumber,
  scale:String(location?.scale??(Number.isFinite(Number(viewer.currentScaleValue))?viewer.currentScale*100:viewer.currentScaleValue)),left:location?.left??previous?.left??0,top:location?.top??previous?.top??0,
  rotation:viewer.pagesRotation,scrollMode:viewer.scrollMode,spreadMode:viewer.spreadMode,
  sidebar:app.viewsManager.visibleView,cursor:app.pdfCursorTools.activeTool};
 vscode.setState(state);
}
function savedView(resource:string):ViewState|undefined {
 if(!state||state.resource!==resource)return;
 // Only accept the small numeric/hash vocabulary understood by PDF.js.
 if(!Number.isInteger(state.page)||state.page<1||! /^(\d+(?:\.\d+)?|auto|page-actual|page-fit|page-width)$/.test(state.scale))return;
 if(![state.left,state.top,state.rotation,state.scrollMode,state.spreadMode,state.sidebar,state.cursor].every(Number.isFinite))return;
 return state;
}
function bytes(data:Uint8Array){
 // Chunk conversion avoids overflowing the JavaScript argument stack on PDFs.
 let binary='';for(let offset=0;offset<data.length;offset+=32768)binary+=String.fromCharCode(...data.subarray(offset,offset+32768));
 return btoa(binary);
}
function download(data:Uint8Array,name:string){vscode.postMessage({type:'pdfSave',name,data:bytes(data)});}
async function release(){
 await app?.close();
 worker?.destroy();worker=undefined;handle?.dispose();handle=undefined;
}
async function open(message:OpenMessage,request:number){
 if(request!==pending)return;
 await ready;
 if(request!==pending)return;
 saveState();restoring=true;
 const saved=savedView(message.resource);
 current=message;started=performance.now();firstPage=true;
 document.getElementById('workspacePdfNotice')?.remove();
 try{
  await release();
  if(request!==pending)return;
  const controller=startup=new AbortController();
  handle=await createPdfWorker(config.worker,controller.signal);
  if(request!==pending){handle.dispose();handle=undefined;return;}
  worker=pdfjs.PDFWorker.create({port:handle.worker});workerReady=performance.now();
  const defaults=message.defaults;
  window.PDFViewerApplicationOptions.setAll({
   defaultZoomValue:saved?(Number.isFinite(Number(saved.scale))?String(Number(saved.scale)/100):saved.scale):defaults.scale,
   cursorToolOnLoad:saved?.cursor??(defaults.cursor==='hand'?1:0),
   scrollModeOnLoad:saved?.scrollMode??{vertical:0,horizontal:1,wrapped:2,page:3}[defaults.scrollMode],
   spreadModeOnLoad:saved?.spreadMode??{none:0,odd:1,even:2}[defaults.spreadMode],
   sidebarViewOnLoad:saved?.sidebar??(defaults.sidebar?1:0),viewOnLoad:1,
  });
  app.initialBookmark=saved?`page=${saved.page}&zoom=${saved.scale},${saved.left},${saved.top}`:'';
  const initialized=()=>{
   if(saved){
    app.pdfViewer.pagesRotation=saved.rotation;
    app.pdfLinkService.setHash(`page=${Math.min(saved.page,app.pdfDocument.numPages)}&zoom=${saved.scale},${saved.left},${saved.top}`);
   }
   app.pdfCursorTools.switchTool(saved?.cursor??(defaults.cursor==='hand'?1:0));
   restoring=false;
   app.eventBus.off('documentinit',initialized);
  };
  app.eventBus.on('documentinit',initialized);
  const url=new URL(message.url);url.searchParams.set('_workspaceViewerRevision',String(++revision));
  try{await app.open({url:url.href,originalUrl:message.name,worker,
   enableXfa:false,isEvalSupported:false,useWorkerFetch:false,
   cMapUrl:config.assets+'cmaps/',cMapPacked:true,
   standardFontDataUrl:config.assets+'standard_fonts/',wasmUrl:config.assets+'wasm/',iccUrl:config.assets+'iccs/'});}
  catch(error){app.eventBus.off('documentinit',initialized);throw error;}
 }catch(error){
  if(request===pending){notice(error instanceof Error?error.message:String(error));console.error('[Workspace Viewer PDF]',error);}
 }
}

// This event is dispatched before the generic viewer initializes. Register
// before its module script runs, so the sample PDF and PDF scripting never load.
const ready=new Promise<void>((resolve,reject)=>{
 listenForPdfViewerLoaded(window,()=>{
  app=window.PDFViewerApplication;
  window.PDFViewerApplicationOptions.setAll({defaultUrl:'',disablePreferences:true,disableHistory:true,
   enableScripting:false,enableFakeMLManager:false,enableGuessAltText:false,enableAltTextModelDownload:false,
   externalLinkTarget:2,workerSrc:config.worker,imageResourcesPath:config.assets+'web/images/'});
  app.initializedPromise.then(()=>{
   app.downloadManager.download=(data:Uint8Array|undefined,_url:string,name:string)=>{
    if(data)download(data,name);else void app.pdfDocument.getData().then((value:Uint8Array)=>download(value,name));
   };
   app.downloadManager.downloadData=(data:Uint8Array,name:string)=>download(data,name);
   app.downloadManager.openOrDownloadData=(data:Uint8Array,name:string)=>{download(data,name);return false;};
   app.eventBus.on('updateviewarea',({location}:any)=>saveState(location));
   for(const event of ['rotationchanging','scrollmodechanged','spreadmodechanged','sidebarviewchanged','cursortoolchanged'])app.eventBus.on(event,()=>saveState());
   app.eventBus.on('pagerendered',()=>{
    if(!firstPage)return;firstPage=false;
    console.info('[Workspace Viewer PDF]',{workerMode:'web-worker',workerReadyMs:Math.round(workerReady-started),firstPageMs:Math.round(performance.now()-started),navigationToFirstPageMs:Math.round(performance.now())});
   });
   app.eventBus.on('documenterror',({message}:any)=>notice(String(message)));
   const menu=document.getElementById('secondaryToolbarButtonContainer')??document.getElementById('secondaryToolbar');
   if(menu){
    for(const [label,type] of [['Reload PDF','reload'],['Reopen as Text','pdfReopenAsText']]){
     const button=document.createElement('button');button.type='button';button.className='toolbarButton labeled workspacePdfAction';button.textContent=label;
     button.onclick=()=>vscode.postMessage({type});menu.append(button);
    }
   }
   resolve();
  }).catch((error:Error)=>{notice(error.message);reject(error);});
 });
});

document.addEventListener('click',event=>{
 const target=(event.target as Element).closest('#secondaryOpenFile');
 if(target){event.preventDefault();event.stopImmediatePropagation();vscode.postMessage({type:'pdfOpenFile'});}
},true);
document.addEventListener('keydown',event=>{
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='o'){
  event.preventDefault();event.stopImmediatePropagation();vscode.postMessage({type:'pdfOpenFile'});
 }
},true);
window.addEventListener('message',(event:MessageEvent)=>{
 const message=event.data;
 if(message?.type==='pdfOpen'){
  const request=++pending;startup?.abort();
  queue=queue.then(()=>open(message,request)).catch(error=>notice(String(error)));
 }else if(message?.type==='error'){
  ++pending;startup?.abort();
  queue=queue.then(async()=>{saveState();restoring=true;await release();notice(String(message.message));});
 }
});
window.addEventListener('pagehide',()=>{saveState();startup?.abort();void release();});
vscode.postMessage({type:'ready'});
