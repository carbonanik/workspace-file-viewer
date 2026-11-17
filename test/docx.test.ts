import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {createRegistry} from '../src/adapters';

test('DOCX preview preserves the complete package, styles and images instead of extracting text',async()=>{
 const zip=new JSZip();
 zip.file('word/document.xml','<document>Styled content</document>');
 zip.file('word/styles.xml','<styles>Heading and paragraph styles</styles>');
 zip.file('word/media/image.png',new Uint8Array([137,80,78,71,13,10,26,10]));
 const bytes=await zip.generateAsync({type:'uint8array'});
 const padded=new Uint8Array(bytes.length+32);padded.set(bytes,11);
 const preview=await createRegistry().find('Styled.DOCX')!.parse(padded.subarray(11,11+bytes.length),'Styled.DOCX',{maxRows:1500,maxArchiveEntries:2000});
 assert.equal(preview.kind,'document');assert.equal(preview.title,'Styled.DOCX');assert.equal(preview.format,'DOCX');
 assert.equal(preview.text,undefined);assert.equal(preview.notice,undefined);
 assert.deepEqual(Buffer.from(preview.docx!.base64,'base64'),Buffer.from(bytes));
 const reopened=await JSZip.loadAsync(Buffer.from(preview.docx!.base64,'base64'));
 assert.ok(reopened.file('word/styles.xml'));assert.ok(reopened.file('word/media/image.png'));
});
