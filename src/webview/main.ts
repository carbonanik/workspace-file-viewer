import type {Preview,TableData} from '../core/types';
import {renderFont} from './font';
import {renderSlides} from './slides';
import {renderSqlite} from './sqlite';
import {renderSpreadsheet} from './sheet';
declare const acquireVsCodeApi:()=>{postMessage(m:unknown):void;getState():unknown;setState(s:unknown):void};
const vscode=acquireVsCodeApi();
const root=document.getElementById('app')!;
function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,text?:string):HTMLElementTagNameMap[K]{const v=document.createElement(tag);if(cls)v.className=cls;if(text!==undefined)v.textContent=text;return v;}
function add(parent:HTMLElement,...nodes:HTMLElement[]){parent.append(...nodes);}
let disposePreview:(()=>void)|undefined;
function clear(){disposePreview?.();disposePreview=undefined;root.replaceChildren();}
function workspace(search=false):{body:HTMLElement;query?:HTMLInputElement}{
 clear();const body=el('main','workspace');root.append(body);
 let query:HTMLInputElement|undefined;
 if(search){query=el('input','search table-search');query.placeholder='Search preview…';query.type='search';query.setAttribute('aria-label','Search preview');body.append(query);}
 return {body,query};
}
function note(parent:HTMLElement,text?:string){if(text)parent.append(el('p','note',text));}
function empty(parent:HTMLElement,message:string){parent.append(el('div','empty',message));}
function delimitedColumnType(rows:string[][],column:number):string{
 const values=rows.slice(0,100).map(row=>row[column]??'').filter(value=>value.trim()!=='');
 if(!values.length)return 'text';
 if(values.every(value=>/^(true|false)$/i.test(value)))return 'boolean';
 if(values.every(value=>/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.+-Z]+)?$/.test(value)))return 'date';
 if(values.every(value=>/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))){
  return values.some(value=>value.includes('.'))?'decimal':'integer';
 }
 return values.some(value=>value.length>24||value.includes('\n'))?'long-text':'text';
}
function tabbed(body:HTMLElement,tables:TableData[],search?:HTMLInputElement,delimited=false){
 if(!tables.length){empty(body,'No tables or rows found.');return;}
 const tabs=delimited?undefined:el('nav','tabs');const outlet=el('section',delimited?'table-section delimited-table-section':'table-section');
 if(tabs)add(body,tabs,outlet);else body.append(outlet);
 let active=0;function render(){
  if(tabs){tabs.replaceChildren();tables.forEach((table,i)=>{const b=el('button',`tab ${active===i?'selected':''}`,table.name);b.onclick=()=>{active=i;render();};tabs.append(b);});}
  const table=tables[active];outlet.replaceChildren();
  if(!delimited){const count=el('p','muted',`${table.totalRows??table.rows.length} rows · ${table.columns.length} columns${table.truncated?' · preview truncated':''}`);outlet.append(count);}
  const wrap=el('div',delimited?'grid-scroll delimited-grid-scroll':'grid-scroll');
  const t=el('table',delimited?'data-table delimited-data-table':'data-table');
  const types=table.columns.map((_,i)=>delimited?delimitedColumnType(table.rows,i):'');
  const thead=el('thead');const thr=el('tr');add(thr,el('th','index','#'),...table.columns.map((c,i)=>el('th',delimited?`colhead delimited-${types[i]}`:'colhead',c)));thead.append(thr);t.append(thead);const tbody=el('tbody');
  const q=(search?.value??'').toLowerCase();let shown=0;
  table.rows.forEach((row,i)=>{if(q&&!row.some(v=>v.toLowerCase().includes(q)))return;if(shown++>=1000)return;const tr=el('tr');tr.append(el('th','index',String(i+1)));row.forEach((value,j)=>{const type=types[j]??'text';tr.append(el('td',delimited?`delimited-${type}${type==='long-text'?' delimited-wrap':''}`:'',value));});tbody.append(tr);});
  t.append(tbody);wrap.append(t);outlet.append(wrap);
  if(!delimited&&shown>1000)note(outlet,'Showing the first 1000 matching preview rows.');
 }
 search?.addEventListener('input',render);render();
}
interface ArchiveNode {name:string;directory:boolean;size:number;children:Map<string,ArchiveNode>;}
function renderArchive(body:HTMLElement,entries:NonNullable<Preview['entries']>){
 if(!entries.length){empty(body,'Empty archive.');return;}
 const roots=new Map<string,ArchiveNode>();
 for(const entry of entries){
  const parts=entry.name.split('/').filter(Boolean);let siblings=roots;
  parts.forEach((name,index)=>{
   const directory=index<parts.length-1||entry.directory;
   let node=siblings.get(name);
   if(!node){node={name,directory,size:entry.size,children:new Map()};siblings.set(name,node);}
   else if(directory)node.directory=true;
   if(directory){node.size=entry.size;siblings=node.children;}
  });
 }
 const tree=el('div','archive-tree');
 function renderNodes(nodes:Map<string,ArchiveNode>,parent:HTMLElement){
  const ordered=[...nodes.values()].sort((a,b)=>a.directory===b.directory?a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}):a.directory?-1:1);
  for(const node of ordered){
   if(node.directory){
    const item=el('div','archive-node');const toggle=el('button','archive-row archive-folder');
    toggle.setAttribute('aria-expanded','true');toggle.setAttribute('aria-label',`Collapse ${node.name}`);
    const twisty=el('span','archive-twisty');twisty.setAttribute('aria-hidden','true');
    const icon=el('span','archive-folder-icon');icon.setAttribute('aria-hidden','true');
    add(toggle,twisty,icon,el('span','archive-name',node.name));item.append(toggle);
    const children=el('div','archive-children');renderNodes(node.children,children);item.append(children);
    toggle.onclick=()=>{const expanded=toggle.getAttribute('aria-expanded')!=='true';toggle.setAttribute('aria-expanded',String(expanded));toggle.setAttribute('aria-label',`${expanded?'Collapse':'Expand'} ${node.name}`);children.hidden=!expanded;};
    parent.append(item);
   }else{
    const row=el('div','archive-row archive-file');const icon=el('span','archive-file-icon');icon.setAttribute('aria-hidden','true');
    add(row,icon,el('span','archive-name',node.name),el('span','archive-size muted',humanSize(node.size)));parent.append(row);
   }
  }
 }
 renderNodes(roots,tree);body.append(tree);
}
function preview(p:Preview){
 if(p.kind==='spreadsheet'){clear();const ctrl=renderSpreadsheet(root,p,vscode);sheetController=ctrl;disposePreview=()=>{ctrl.dispose();sheetController=undefined;};return;}
 const isDelimited=p.kind==='table'&&(p.format==='CSV'||p.format==='TSV');
 const {body,query}=workspace((p.kind==='table'||p.kind==='database')&&!isDelimited);
 if(isDelimited)body.classList.add('delimited-workspace');
 if(!isDelimited)note(body,p.notice);
 if(p.kind==='font'){disposePreview=renderFont(body,p.font);return;}
 if(p.kind==='table'||p.kind==='database'){tabbed(body,p.tables??[],query,isDelimited);return;}
 if(p.kind==='document'){body.append(el('article','document',p.text||'[Empty document]'));return;}
 if(p.kind==='slides'){disposePreview=renderSlides(body,p.presentation,p.resource??p.title,vscode);return;}
 if(p.kind==='archive'){renderArchive(body,p.entries??[]);return;}
 if(p.kind==='email'){const meta=el('dl','metadata');(p.fields??[]).forEach(f=>{add(meta,el('dt','',f.label),el('dd','',f.value));});add(body,meta,el('pre','message',p.text??''));return;}
 if(p.kind==='calendar'){const events=p.events??[];events.forEach(event=>{const card=el('article','event');add(card,el('strong','',event.summary||'Untitled event'),el('p','',`${event.start}  →  ${event.end}`),el('p','muted',event.location));body.append(card);});if(!events.length)empty(body,'No events found.');return;}
}
function humanSize(n:number){return n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(1)} KB`:`${(n/1024**2).toFixed(1)} MB`;}
function showError(error:string){const {body}=workspace();body.append(el('div','error',error));}
let sqlite:ReturnType<typeof renderSqlite>|undefined;
let sheetController:ReturnType<typeof renderSpreadsheet>|undefined;
window.addEventListener('message',(event:MessageEvent)=>{const m=event.data;if(!m||typeof m.type!=='string')return;if(m.type.startsWith('sqlite')){if(!sqlite){clear();sqlite=renderSqlite(root,vscode);disposePreview=sqlite.dispose;}sqlite.message(m);return;}if(m.type.startsWith('sheet')){sheetController?.message(m);return;}if(m.type==='preview')preview(m.preview as Preview);else if(m.type==='error')showError(String(m.message));});
vscode.postMessage({type:'ready'});
