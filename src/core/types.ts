export type PreviewKind = 'pdf' | 'font' | 'table' | 'spreadsheet' | 'document' | 'slides' | 'archive' | 'email' | 'calendar' | 'database';
export interface TableData { name: string; columns: string[]; rows: string[][]; totalRows?: number; truncated?: boolean; }
export interface Preview {
  kind: PreviewKind;
  title: string;
  resource?: string;
  format: string;
  description?: string;
  notice?: string;
  text?: string;
  docx?: {base64:string};
  font?: {base64:string};
  tables?: TableData[];
  workbook?: import('./spreadsheet').WorkbookPreview;
  presentation?: import('./presentation').Presentation;
  entries?: {name:string;size:number;directory:boolean}[];
  fields?: {label:string;value:string}[];
  events?: {summary:string;start:string;end:string;location:string}[];
}
export interface ParseContext { maxRows:number; maxArchiveEntries:number; }
export interface Adapter { readonly extensions: readonly string[]; parse(data:Uint8Array, name:string, ctx:ParseContext):Promise<Preview>; }
export function extensionOf(file:string):string { return (file.match(/\.[^.\\/]+$/)?.[0] || '').toLowerCase(); }
export function previewLimit(bytes:number, maxMB:number, setting='workspaceViewer.maxFileMB'):void {
  if(bytes>maxMB*1024*1024) throw new Error(`File exceeds ${maxMB} MB preview limit. Change ${setting} to allow larger files.`);
}
export function safeText(s:unknown):string { return String(s??'').slice(0,100000); }
