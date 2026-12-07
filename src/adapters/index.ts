import {pdfAdapter} from './pdf';
import {fontAdapter} from './fonts';
import {AdapterRegistry} from '../core/registry';
import type {Adapter} from '../core/types';
// Defer parser initialization until its format is actually opened.
function lazy(extensions:string[],load:()=>Promise<Adapter>):Adapter {
 return {extensions,async parse(data,name,ctx){return (await load()).parse(data,name,ctx);}};
}
export function createRegistry():AdapterRegistry {
 const r=new AdapterRegistry();
 for(const a of [
  pdfAdapter,
  fontAdapter,
  lazy(['.csv','.tsv','.xlsx','.xls','.xlsm'],async()=>(await import('./spreadsheets')).spreadsheetAdapter),
  lazy(['.docx'],async()=>(await import('./documents')).docxAdapter),
  lazy(['.pptx','.ppsx','.pptm','.ppsm','.potx','.potm'],async()=>(await import('./documents')).pptxAdapter),
  lazy(['.zip'],async()=>(await import('./other')).zipAdapter),
  lazy(['.eml'],async()=>(await import('./other')).emailAdapter),
  lazy(['.ics'],async()=>(await import('./other')).calendarAdapter),
  lazy(['.sqlite','.sqlite3','.db','.db3'],async()=>(await import('./database')).databaseAdapter)
 ])r.register(a);
 return r;
}
