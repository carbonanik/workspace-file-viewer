import type {Adapter} from '../core/types';
import mammoth from 'mammoth';
export {pptxAdapter} from './presentations';
export const docxAdapter:Adapter={extensions:['.docx'],async parse(data,name){
 const result=await mammoth.extractRawText({buffer:Buffer.from(data)});
 return {kind:'document',title:name,format:'DOCX',text:result.value.slice(0,500000),notice:'Text-oriented preview. Layout, images and precise typography are not preserved.'};
}};
