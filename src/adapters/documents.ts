import type {Adapter} from '../core/types';
import mammoth from 'mammoth';
import JSZip from 'jszip';
const xmlUnescape=(s:string)=>s.replace(/&#(x[0-9a-f]+|\d+);|&(?:amp|lt|gt|quot|apos);/gi,(m,num:string)=>{
 if(num){const n=num[0].toLowerCase()==='x'?parseInt(num.slice(1),16):parseInt(num,10);return n<=0x10ffff?String.fromCodePoint(n):'';}
 return ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"} as Record<string,string>)[m]??m;
});
export const docxAdapter:Adapter={extensions:['.docx'],async parse(data,name){
 const result=await mammoth.extractRawText({buffer:Buffer.from(data)});
 return {kind:'document',title:name,format:'DOCX',text:result.value.slice(0,500000),notice:'Text-oriented preview. Layout, images and precise typography are not preserved.'};
}};
export const pptxAdapter:Adapter={extensions:['.pptx'],async parse(data,name){
 const zip=await JSZip.loadAsync(data);
 const files=Object.keys(zip.files).filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>Number(a.match(/slide(\d+)/)?.[1])-Number(b.match(/slide(\d+)/)?.[1]));
 const slides=[];
 for(const [i,file] of files.slice(0,300).entries()){
  const xml=await zip.file(file)!.async('string');
  const texts=[...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map(x=>xmlUnescape(x[1]));
  slides.push({number:i+1,text:texts.join('\n').slice(0,30000)});
 }
 return {kind:'slides',title:name,format:'PPTX',slides,notice:'Slide text preview only; shapes, charts, images and slide layout are not rendered.'};
}};
