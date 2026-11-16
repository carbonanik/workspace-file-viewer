import assert from 'node:assert/strict';
import test from 'node:test';
import {pdfDefaults} from '../src/core/pdfSettings';

test('PDF defaults match the upstream view settings',()=>{
 assert.deepEqual(pdfDefaults((_key,fallback)=>fallback),{cursor:'select',scale:'auto',sidebar:false,scrollMode:'vertical',spreadMode:'none'});
});
test('PDF settings validate numeric scales and layout values',()=>{
 const read=(values:Record<string,unknown>)=><T>(key:string,fallback:T)=>(values[key]??fallback) as T;
 assert.deepEqual(pdfDefaults(read({'pdf.default.cursor':'hand','pdf.default.scale':'1.5','pdf.default.sidebar':true,'pdf.default.scrollMode':'horizontal','pdf.default.spreadMode':'odd'})),{cursor:'hand',scale:'1.5',sidebar:true,scrollMode:'horizontal',spreadMode:'odd'});
 const bad=pdfDefaults(read({'pdf.default.scale':'0','pdf.default.cursor':'invalid','pdf.default.scrollMode':'invalid','pdf.default.spreadMode':'invalid'}));
 assert.equal(bad.scale,'auto');assert.equal(bad.cursor,'select');assert.equal(bad.scrollMode,'vertical');assert.equal(bad.spreadMode,'none');
});
