import type {Adapter} from '../core/types';
export const pdfAdapter:Adapter={extensions:['.pdf'],async parse(_data,name){return {kind:'pdf',title:name,format:'PDF'};}};
