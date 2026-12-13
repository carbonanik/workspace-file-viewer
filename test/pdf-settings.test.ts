import assert from 'node:assert/strict';
import test from 'node:test';
import {pdfDefaults} from '../src/core/pdfSettings';

test('PDF defaults include only supported view settings',()=>{
 assert.deepEqual(pdfDefaults((_key,fallback)=>fallback),{scale:'auto',sidebar:false});
});
test('PDF settings validate numeric scales and sidebar values',()=>{
 const read=(values:Record<string,unknown>)=><T>(key:string,fallback:T)=>(values[key]??fallback) as T;
 assert.deepEqual(pdfDefaults(read({'pdf.default.scale':'1.5','pdf.default.sidebar':true})),{scale:'1.5',sidebar:true});
 const bad=pdfDefaults(read({'pdf.default.scale':'0','pdf.default.sidebar':'true'}));
 assert.equal(bad.scale,'auto');assert.equal(bad.sidebar,false);
});
