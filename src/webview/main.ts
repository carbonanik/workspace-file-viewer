import * as pdfjs from 'pdfjs-dist';
import type {Preview,TableData} from '../core/types';
declare const acquireVsCodeApi:()=>{postMessage(m:unknown):void};
declare global {interface Window {__PDF_WORKER__:string;}}
const vscode=acquireVsCodeApi();
const root=document.getElementById('app')!;
function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,text?:string):HTMLElementTagNameMap[K]{const v=document.createElement(tag);if(cls)v.className=cls;if(text!==undefined)v.textContent=text;return v;}
function add(parent:HTMLElement,...nodes:HTMLElement[]){parent.append(...nodes);}
function clear(){root.replaceChildren();}
function toolbar(title:string,sub:string,search=false):{bar:HTMLElement;body:HTMLElement;query?:HTMLInputElement}{
 clear();const bar=el('header','toolbar');const info=el('div','header-text');add(info,el('strong','title',title),el('span','subtitle',sub));bar.append(info);
 let query:HTMLInputElement|undefined;
 if(search){query=el('input','search');query.placeholder='Search preview…';query.type='search';bar.append(query);}
 const refresh=el('button','button','Reload');refresh.onclick=()=>vscode.postMessage({type:'reload'});bar.append(refresh);
 const body=el('main','workspace');add(root,bar,body);return {bar,body,query};
}
function note(parent:HTMLElement,text?:string){if(text)parent.append(el('p','note',text));}
function empty(parent:HTMLElement,message:string){parent.append(el('div','empty',message));}
function tabbed(body:HTMLElement,tables:TableData[],search?:HTMLInputElement){
 if(!tables.length){empty(body,'No tables or rows found.');return;}
 const tabs=el('nav','tabs');const outlet=el('section','table-section');add(body,tabs,outlet);
 let active=0;function render(){tabs.replaceChildren();tables.forEach((table,i)=>{const b=el('button',`tab ${active===i?'selected':''}`,table.name);b.onclick=()=>{active=i;render();};tabs.append(b);});
 const table=tables[active];outlet.replaceChildren();const count=el('p','muted',`${table.totalRows??table.rows.length} rows · ${table.columns.length} columns${table.truncated?' · preview truncated':''}`);outlet.append(count);
 const wrap=el('div','grid-scroll');const t=el('table','data-table');const thead=el('thead');const thr=el('tr');add(thr,el('th','index','#'),...table.columns.map(c=>el('th','colhead',c)));thead.append(thr);t.append(thead);const tbody=el('tbody');
 const q=(search?.value??'').toLowerCase();let shown=0;
 table.rows.forEach((row,i)=>{if(q&&!row.some(v=>v.toLowerCase().includes(q)))return;if(shown++>=1000)return;const tr=el('tr');tr.append(el('th','index',String(i+1)));row.forEach(value=>tr.append(el('td','',value)));tbody.append(tr);});
 t.append(tbody);wrap.append(t);outlet.append(wrap);if(shown>1000)note(outlet,'Showing the first 1000 matching preview rows.');}
 search?.addEventListener('input',render);render();
}
function preview(p:Preview){
 const {body,query}=toolbar(p.title,p.format+' · Read-only preview',p.kind==='table'||p.kind==='database');note(body,p.notice);
 if(p.kind==='table'||p.kind==='database'){tabbed(body,p.tables??[],query);return;}
 if(p.kind==='document'){body.append(el('article','document',p.text||'[Empty document]'));return;}
 if(p.kind==='slides'){const slides=p.slides??[];const nav=el('div','slide-list');const content=el('section','slide');add(body,nav,content);let current=0;function render(){content.replaceChildren();if(!slides.length){empty(content,'No slides found.');return;}const s=slides[current];add(content,el('span','muted',`Slide ${s.number} of ${slides.length}`),el('div','slide-text',s.text||'[No extractable text]'));Array.from(nav.children).forEach((b,i)=>b.classList.toggle('selected',i===current));}slides.forEach((s,i)=>{const b=el('button','slide-chip',String(s.number));b.onclick=()=>{current=i;render();};nav.append(b);});render();return;}
 if(p.kind==='archive'){const entries=p.entries??[];const list=el('div','file-list');entries.forEach(e=>{const row=el('div','file-row');add(row,el('span','',`${e.directory?'📁':'📄'} ${e.name}`),el('span','muted',e.directory?'Folder':humanSize(e.size)));list.append(row);});body.append(list);if(!entries.length)empty(body,'Empty archive.');return;}
 if(p.kind==='email'){const meta=el('dl','metadata');(p.fields??[]).forEach(f=>{add(meta,el('dt','',f.label),el('dd','',f.value));});add(body,meta,el('pre','message',p.text??''));return;}
 if(p.kind==='calendar'){const events=p.events??[];events.forEach(event=>{const card=el('article','event');add(card,el('strong','',event.summary||'Untitled event'),el('p','',`${event.start}  →  ${event.end}`),el('p','muted',event.location));body.append(card);});if(!events.length)empty(body,'No events found.');return;}
}
function humanSize(n:number){return n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(1)} KB`:`${(n/1024**2).toFixed(1)} MB`;}
function showError(error:string){const {body}=toolbar('Preview unavailable','Unable to open file');body.append(el('div','error',error));}
async function renderPdf(name:string,base64:string){
 try{
  const {body}=toolbar(name,'PDF · Read-only preview');
  const spinner=el('div','loading','Opening PDF…');body.append(spinner);
  pdfjs.GlobalWorkerOptions.workerSrc=window.__PDF_WORKER__;
  const decoded=atob(base64);const data=new Uint8Array(decoded.length);for(let i=0;i<decoded.length;i++)data[i]=decoded.charCodeAt(i);
  const doc=await pdfjs.getDocument({data,enableXfa:false,isEvalSupported:false}).promise;
  spinner.remove();const controls=el('div','pdf-controls');const prev=el('button','button','Previous');const next=el('button','button','Next');const label=el('span','muted');const zoom=el('select','zoom');for(const scale of [0.75,1,1.25,1.5,2]){const o=el('option');o.value=String(scale);o.textContent=`${Math.round(scale*100)}%`;if(scale===1.25)o.selected=true;zoom.append(o);}add(controls,prev,label,next,zoom);
  const canvas=el('canvas','pdf-canvas');const wrap=el('div','pdf-stage');wrap.append(canvas);add(body,controls,wrap);
  let pageNumber=1;let running=false;let pending=false;
  async function draw(){if(running){pending=true;return;}running=true;try{const page=await doc.getPage(pageNumber);const scale=Number(zoom.value);const viewport=page.getViewport({scale});canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas context unavailable');await page.render({canvas,canvasContext:ctx,viewport}).promise;label.textContent=`Page ${pageNumber} / ${doc.numPages}`;prev.disabled=pageNumber<=1;next.disabled=pageNumber>=doc.numPages;}finally{running=false;if(pending){pending=false;void draw();}}}
  prev.onclick=()=>{pageNumber=Math.max(1,pageNumber-1);void draw();};next.onclick=()=>{pageNumber=Math.min(doc.numPages,pageNumber+1);void draw();};zoom.onchange=()=>void draw();await draw();
 }catch(err){showError(err instanceof Error?err.message:String(err));}
}
window.addEventListener('message',(event:MessageEvent)=>{const m=event.data;if(!m||typeof m.type!=='string')return;if(m.type==='preview')preview(m.preview as Preview);else if(m.type==='error')showError(String(m.message));else if(m.type==='pdfInit')vscode.postMessage({type:'pdfRequest'});else if(m.type==='pdfData')void renderPdf(String(m.name),String(m.data));});
vscode.postMessage({type:'ready'});
