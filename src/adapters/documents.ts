import type {Adapter} from '../core/types';
export {pptxAdapter} from './presentations';
export const docxAdapter:Adapter={extensions:['.docx'],async parse(data,name){
 // Keep OOXML intact; the browser renderer preserves layout, styles and media.
 return {kind:'document',title:name,format:'DOCX',docx:{base64:Buffer.from(data).toString('base64')}};
}};
