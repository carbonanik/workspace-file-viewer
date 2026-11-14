import type {Adapter} from '../core/types';

export const fontAdapter:Adapter={extensions:['.ttf'],async parse(data,name){
 // Check the sfnt directory before sending font data to Chromium's font decoder.
 const invalid=()=>new Error('Invalid or truncated TrueType font file.');
 if(data.byteLength<12)throw invalid();
 const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
 const signature=view.getUint32(0);
 if(signature!==0x00010000&&signature!==0x74727565)throw invalid();
 const tables=view.getUint16(4);
 const directoryEnd=12+tables*16;
 if(!tables||directoryEnd>data.byteLength)throw invalid();
 for(let i=0;i<tables;i++){
  const record=12+i*16;
  const offset=view.getUint32(record+8),length=view.getUint32(record+12);
  if(offset<directoryEnd||offset>data.byteLength||length>data.byteLength-offset)throw invalid();
 }
 return {kind:'font',title:name,format:'TrueType font',font:{base64:Buffer.from(data).toString('base64')}};
}};
