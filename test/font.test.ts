import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {fontAdapter} from '../src/adapters/fonts';
import {createRegistry} from '../src/adapters';

const ctx={maxRows:1500,maxArchiveEntries:2000};
const fixture=()=>readFile('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
test('TTF registry routing preserves real font bytes, including a sliced buffer',async()=>{
 const data=await fixture();
 const padded=Buffer.concat([Buffer.alloc(7),data,Buffer.alloc(4)]);
 const adapter=createRegistry().find('Example.TTF');
 assert.equal(adapter,fontAdapter);
 const preview=await adapter!.parse(padded.subarray(7,7+data.length),'Example.TTF',ctx);
 assert.equal(preview.kind,'font');assert.equal(preview.title,'Example.TTF');
 assert.deepEqual(Buffer.from(preview.font!.base64,'base64'),data);
});
test('TTF adapter rejects empty, unrelated and truncated font files',async()=>{
 const font=await fixture();
 for(const bytes of [Buffer.alloc(0),Buffer.from('not a font at all'),font.subarray(0,11),font.subarray(0,100),font.subarray(0,font.length-100)]){
  await assert.rejects(fontAdapter.parse(bytes,'bad.ttf',ctx),/Invalid or truncated TrueType/);
 }
});
test('TTF adapter checks table counts, offsets and lengths without overflow',async()=>{
 for(const change of [
  (b:Buffer)=>b.writeUInt16BE(0,4),
  (b:Buffer)=>b.writeUInt16BE(65535,4),
  (b:Buffer)=>b.writeUInt32BE(0,20),
  (b:Buffer)=>b.writeUInt32BE(0xffffffff,20),
  (b:Buffer)=>b.writeUInt32BE(0xffffffff,24)
 ]){
  const bytes=await fixture();change(bytes);
  await assert.rejects(fontAdapter.parse(bytes,'bad.ttf',ctx),/Invalid or truncated TrueType/);
 }
});
