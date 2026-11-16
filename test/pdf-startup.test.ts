import assert from 'node:assert/strict';
import test from 'node:test';
import {listenForPdfViewerLoaded} from '../src/webview/pdfStartup';

function frame(sameOrigin=true){
 const document=new EventTarget();const parentDocument=new EventTarget();
 const viewer={document,get parent(){if(!sameOrigin)throw new Error('Cross-origin access denied');return {document:parentDocument};}} as unknown as Window;
 const dispatch=(target:EventTarget,source:unknown=viewer)=>target.dispatchEvent(new CustomEvent('webviewerloaded',{detail:{source}}));
 return {document,parentDocument,viewer,dispatch};
}

test('PDF startup receives the event from the parent document in a VS Code iframe',()=>{
 const h=frame();let initialized=0;
 listenForPdfViewerLoaded(h.viewer,()=>initialized++);
 h.dispatch(h.parentDocument);assert.equal(initialized,1);
 h.dispatch(h.document);h.dispatch(h.parentDocument);assert.equal(initialized,1);
});

test('PDF startup supports a cross-origin parent and top-level pages',()=>{
 for(const sameOrigin of [true,false]){
  const h=frame(sameOrigin);let initialized=0;
  listenForPdfViewerLoaded(h.viewer,()=>initialized++);
  h.dispatch(h.document);assert.equal(initialized,1);
 }
});

test('PDF startup ignores other viewers sharing its parent document',()=>{
 const h=frame();let initialized=0;
 listenForPdfViewerLoaded(h.viewer,()=>initialized++);
 h.dispatch(h.parentDocument,{});assert.equal(initialized,0);
 h.dispatch(h.parentDocument);assert.equal(initialized,1);
});

test('PDF startup listeners can be disposed before the event arrives',()=>{
 const h=frame();let initialized=0;
 const dispose=listenForPdfViewerLoaded(h.viewer,()=>initialized++);dispose();
 h.dispatch(h.document);h.dispatch(h.parentDocument);assert.equal(initialized,0);
});
