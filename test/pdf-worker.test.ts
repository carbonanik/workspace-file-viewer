import assert from 'node:assert/strict';
import test from 'node:test';
import {createPdfWorker} from '../src/webview/pdfWorker';

function harness(t:any,ready=true){
 let instance:FakeWorker|undefined;let blob:Blob|undefined;let revoked=0;
 class FakeWorker extends EventTarget {
  terminated=false;
  constructor(public url:string,public options:WorkerOptions){super();instance=this;
   if(ready)queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{sourceName:'worker',targetName:'main',action:'ready'}})));
  }
  terminate(){this.terminated=true;}
 }
 const original=Object.getOwnPropertyDescriptor(globalThis,'Worker');
 Object.defineProperty(globalThis,'Worker',{configurable:true,value:FakeWorker});
 t.after(()=>{if(original)Object.defineProperty(globalThis,'Worker',original);else Reflect.deleteProperty(globalThis,'Worker');});
 t.mock.method(globalThis,'fetch',async()=>new Response('/* complete worker source */'));
 t.mock.method(URL,'createObjectURL',(value:Blob)=>{blob=value;return 'blob:pdf-worker';});
 t.mock.method(URL,'revokeObjectURL',()=>{revoked++;});
 return {get worker(){return instance!;},get blob(){return blob!;},get revoked(){return revoked;}};
}
test('worker executes fetched source from a blob and completes the PDF.js ready handshake',async t=>{
 const h=harness(t);const handle=await createPdfWorker('https://webview.example/pdf.worker.min.mjs',new AbortController().signal);
 assert.equal(h.worker.url,'blob:pdf-worker');assert.equal(h.worker.options.type,'module');
 assert.equal(h.blob.type,'text/javascript');assert.equal(await h.blob.text(),'/* complete worker source */');
 assert.equal(handle.worker,h.worker as unknown);assert.equal(h.revoked,0);
 handle.dispose();handle.dispose();assert.equal(h.worker.terminated,true);assert.equal(h.revoked,1);
});
test('worker fetch failures report the HTTP status without creating a worker',async t=>{
 const h=harness(t);t.mock.method(globalThis,'fetch',async()=>new Response('',{status:401}));
 await assert.rejects(createPdfWorker('worker',new AbortController().signal),/401/);
 assert.equal(h.worker,undefined);assert.equal(h.revoked,0);
});
test('worker startup errors reject and release the worker and blob',async t=>{
 const h=harness(t,false);const pending=createPdfWorker('worker',new AbortController().signal);
 // Allow the mocked response body to resolve before simulating a worker error.
 while(!h.worker)await new Promise(resolve=>setImmediate(resolve));
 const event=new Event('error');Object.assign(event,{message:'Blocked worker script'});h.worker.dispatchEvent(event);
 await assert.rejects(pending,/Blocked worker script/);assert.equal(h.worker.terminated,true);assert.equal(h.revoked,1);
});
test('cancelling worker startup releases resources without waiting for the timeout',async t=>{
 const h=harness(t,false);const controller=new AbortController();const pending=createPdfWorker('worker',controller.signal);
 while(!h.worker)await new Promise(resolve=>setImmediate(resolve));
 controller.abort();await assert.rejects(pending,{name:'AbortError'});
 assert.equal(h.worker.terminated,true);assert.equal(h.revoked,1);
});
