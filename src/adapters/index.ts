import {pdfAdapter} from './pdf';
import {AdapterRegistry} from '../core/registry';
import {spreadsheetAdapter} from './spreadsheets';
import {docxAdapter,pptxAdapter} from './documents';
import {zipAdapter,emailAdapter,calendarAdapter} from './other';
import {databaseAdapter} from './database';
export function createRegistry():AdapterRegistry {const r=new AdapterRegistry();for(const a of [pdfAdapter,spreadsheetAdapter,docxAdapter,pptxAdapter,zipAdapter,emailAdapter,calendarAdapter,databaseAdapter])r.register(a);return r;}
