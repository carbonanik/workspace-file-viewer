export interface PdfWorkerHandle {worker:Worker;dispose():void;}

// Webview workers must contain their source in a blob, rather than import a
// vscode-resource URL from inside a worker (PDF.js's default CDN wrapper).
export async function createPdfWorker(url:string,signal:AbortSignal):Promise<PdfWorkerHandle>{
 const response=await fetch(url,{signal});
 if(!response.ok)throw new Error(`Unable to load PDF worker (${response.status}).`);
 const source=await response.text();signal.throwIfAborted();
 const blobUrl=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
 let worker:Worker;
 try{worker=new Worker(blobUrl,{type:'module',name:'Workspace PDF'});}
 catch(error){URL.revokeObjectURL(blobUrl);throw error;}
 let disposed=false;
 const dispose=()=>{if(disposed)return;disposed=true;worker.terminate();URL.revokeObjectURL(blobUrl);};
 try{
  await new Promise<void>((resolve,reject)=>{
   const finish=(error?:Error)=>{
    clearTimeout(timeout);worker.removeEventListener('message',onMessage);worker.removeEventListener('error',onError);signal.removeEventListener('abort',onAbort);
    if(error)reject(error);else resolve();
   };
   const onMessage=(event:MessageEvent)=>{const message=event.data;if(message?.sourceName==='worker'&&message?.targetName==='main'&&message?.action==='ready')finish();};
   const onError=(event:ErrorEvent)=>finish(new Error(`PDF worker failed to start: ${event.message||'Check the webview console for details.'}`));
   const onAbort=()=>finish(new DOMException('PDF worker startup cancelled.','AbortError'));
   const timeout=setTimeout(()=>finish(new Error('PDF worker did not become ready within 10 seconds. Check the webview console.')),10000);
   worker.addEventListener('message',onMessage);worker.addEventListener('error',onError);signal.addEventListener('abort',onAbort,{once:true});
   if(signal.aborted)onAbort();
  });
  signal.throwIfAborted();return {worker,dispose};
 }catch(error){dispose();throw error;}
}
