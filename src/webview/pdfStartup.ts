// The generic PDF.js viewer dispatches webviewerloaded on parent.document
// when that document is accessible. VS Code nests its content in an iframe.
export function listenForPdfViewerLoaded(viewer:Window,onLoaded:()=>void):()=>void {
 const targets=new Set<EventTarget>([viewer.document]);
 try{targets.add(viewer.parent.document);}catch{/* Cross-origin parent: PDF.js uses the viewer document. */}
 const dispose=()=>{for(const target of targets)target.removeEventListener('webviewerloaded',loaded);};
 const loaded=(event:Event)=>{
  if((event as CustomEvent).detail?.source!==viewer)return;
  dispose();onLoaded();
 };
 for(const target of targets)target.addEventListener('webviewerloaded',loaded);
 return dispose;
}
