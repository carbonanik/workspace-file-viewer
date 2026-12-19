import {renderAsync} from 'docx-preview';
import {prepareDocx,PAGE_TOKEN,PAGES_TOKEN,type PreparedDocx} from './docxPackage';
import type {Preview} from '../core/types';

declare const acquireVsCodeApi:()=>{postMessage(message:unknown):void;getState():unknown;setState(state:unknown):void};
const vscode=acquireVsCodeApi();
const app=document.getElementById('app')!;
const styleNonce=(document.currentScript as HTMLScriptElement|null)?.nonce??'';
type ViewState={resource:string;page:number;zoom:string;panel:string;changes:boolean;query:string;};
let dispose:(()=>void)|undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text?:string){const node=document.createElement(tag);node.className=cls;if(text!==undefined)node.textContent=text;return node;}
function button(label:string,run:()=>void,icon?:string){const b=el('button','docx-button',icon?undefined:label);b.type='button';b.title=label;b.setAttribute('aria-label',label);if(icon){const i=el('span',`docx-icon docx-icon-${icon}`);i.setAttribute('aria-hidden','true');b.append(i);}b.onclick=run;return b;}
function labelControl(label:string,control:HTMLElement){const node=el('label','docx-control');node.append(document.createTextNode(label),control);return node;}
function showError(message:string){dispose?.();dispose=undefined;const box=el('div','docx-error',message);box.setAttribute('role','alert');const actions=el('div','docx-error-actions');actions.append(button('Retry',()=>vscode.postMessage({type:'reload'})),button('Open as Text',()=>vscode.postMessage({type:'reopenAsText'})));box.append(actions);app.replaceChildren(box);}
function showPreview(preview:Preview){
 dispose?.();app.replaceChildren();
 const old=vscode.getState() as Partial<ViewState>|null;
 const resource=preview.resource??preview.title;
 const state:ViewState={resource,page:1,zoom:'fit-width',panel:'',changes:false,query:'',...(old?.resource===resource?old:{})};
 let dead=false;let prepared:PreparedDocx|undefined;let frameDoc:Document|undefined;let generation=0;let pages:HTMLElement[]=[];let currentPage=state.page;let searchGroups:HTMLElement[][]=[];let activeMatch=-1;let scrollTimer:ReturnType<typeof setTimeout>|undefined;
 const save=()=>{if(!dead)vscode.setState({...state,page:currentPage});};
 const layout=el('main','docx-layout');const toolbar=el('nav','docx-toolbar');toolbar.setAttribute('aria-label','Document viewer');
 const title=el('span','docx-title',preview.title);title.title=preview.title;
 const panel=el('aside','docx-panel');panel.hidden=true;
 const content=el('div','docx-content');const stage=el('div','docx-stage');
 const frame=el('iframe','docx-frame');frame.title='Read-only DOCX document';frame.setAttribute('sandbox','allow-same-origin');stage.append(frame);
 const status=el('div','docx-status');status.setAttribute('role','status');
 const details=el('span','docx-status-detail');const pageStatus=el('span','','Loading document…');status.append(pageStatus,details);
 const pageInput=el('input','docx-page');pageInput.type='number';pageInput.min='1';pageInput.value=String(currentPage);pageInput.setAttribute('aria-label','Page number');
 const total=el('span','docx-total','/ 0');
 const zoom=el('select','docx-select');zoom.setAttribute('aria-label','Zoom');
 for(const [value,text] of [['fit-width','Fit width'],['fit-page','Fit page'],['0.5','50%'],['0.75','75%'],['1','100%'],['1.25','125%'],['1.5','150%'],['2','200%'],['3','300%']]){const option=el('option','',text);option.value=value;zoom.append(option);}
 if(!Array.from(zoom.options).some(o=>o.value===state.zoom))state.zoom='fit-width';zoom.value=state.zoom;
 const searchBar=el('div','docx-searchbar');searchBar.hidden=true;
 const query=el('input','docx-search');query.type='search';query.placeholder='Find in document';query.setAttribute('aria-label','Find in document');query.value=state.query;
 const matchCount=el('span','docx-match-count');matchCount.setAttribute('aria-live','polite');
 const prevMatch=button('Previous match',()=>moveMatch(-1),'previous'),nextMatch=button('Next match',()=>moveMatch(1),'next');
 const closeSearch=button('Close search',()=>{searchBar.hidden=true;clearSearch();frame.focus();},'close');
 searchBar.append(query,matchCount,prevMatch,nextMatch,closeSearch);
 function goTo(page:number){if(!pages.length)return;currentPage=Math.max(1,Math.min(pages.length,Number.isFinite(page)?Math.round(page):1));pageInput.value=String(currentPage);pages[currentPage-1].scrollIntoView({block:'start'});updatePage();save();}
 function updatePage(){if(document.activeElement!==pageInput)pageInput.value=String(currentPage);pageInput.max=String(pages.length);total.textContent=`/ ${pages.length}`;previous.disabled=currentPage<=1;next.disabled=currentPage>=pages.length;pageStatus.textContent=`Page ${currentPage} of ${pages.length}`;}
 function openSearch(){searchBar.hidden=false;query.focus();query.select();if(query.value)find();}
 function setPanel(name:string){state.panel=state.panel===name?'':name;renderPanel();save();}
 const outline=button('Document outline',()=>setPanel('outline'),'outline');
 const comments=button('Comments',()=>setPanel('comments'),'comments');
 const info=button('Document information',()=>setPanel('info'),'info');
 const previous=button('Previous page',()=>goTo(currentPage-1),'previous'),next=button('Next page',()=>goTo(currentPage+1),'next');
 const changes=el('input');changes.type='checkbox';changes.checked=state.changes;
 const changesControl=labelControl('Show changes',changes);changesControl.hidden=true;
 toolbar.append(outline,comments,info,title,previous,pageInput,total,next,button('Zoom out',()=>stepZoom(-.25),'minus'),zoom,button('Zoom in',()=>stepZoom(.25),'plus'),button('Find',openSearch,'find'),changesControl,button('Save a copy',()=>vscode.postMessage({type:'docxSaveCopy'}),'save'),button('Reload document',()=>vscode.postMessage({type:'reload'}),'reload'),button('Open as Text',()=>vscode.postMessage({type:'reopenAsText'}),'text'));
 content.append(panel,stage);layout.append(toolbar,searchBar,content,status);app.append(layout);
 function applyZoom(){
  if(!frameDoc||!pages.length)return;
  const anchor=pages[Math.max(0,Math.min(pages.length-1,currentPage-1))];const top=anchor.getBoundingClientRect().top;
  pages.forEach(p=>p.style.zoom='1');
  const width=Math.max(...pages.map(p=>p.getBoundingClientRect().width));const height=Math.max(...pages.map(p=>p.getBoundingClientRect().height));
  const availableWidth=Math.max(100,frame.clientWidth-48),availableHeight=Math.max(100,frame.clientHeight-48);
  const scale=state.zoom==='fit-width'?Math.min(3,availableWidth/width):state.zoom==='fit-page'?Math.min(availableWidth/width,availableHeight/height):Number(state.zoom);
  pages.forEach(p=>p.style.zoom=String(Math.max(.1,Math.min(3,scale||1))));
  frameDoc.defaultView?.scrollBy(0,anchor.getBoundingClientRect().top-top);
 }
 function stepZoom(delta:number){const scale=pages.length?Number(pages[0].style.zoom)||1:1;const value=String(Math.max(.25,Math.min(3,Math.round((scale+delta)*100)/100)));if(!Array.from(zoom.options).some(o=>o.value===value)){const opt=el('option','',`${Math.round(Number(value)*100)}%`);opt.value=value;zoom.append(opt);}state.zoom=value;zoom.value=value;applyZoom();save();}
 zoom.onchange=()=>{state.zoom=zoom.value;applyZoom();goTo(currentPage);save();};
 pageInput.onchange=()=>goTo(Number(pageInput.value));
 pageInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();goTo(Number(pageInput.value));pageInput.blur();}};
 changes.onchange=()=>{state.changes=changes.checked;save();void render().catch(error);};
 function renderPanel(){
  panel.replaceChildren();panel.hidden=!state.panel;outline.setAttribute('aria-pressed',String(state.panel==='outline'));comments.setAttribute('aria-pressed',String(state.panel==='comments'));info.setAttribute('aria-pressed',String(state.panel==='info'));
  if(!state.panel||!prepared)return;
  const heading=el('div','docx-panel-heading');heading.append(el('strong','',state.panel==='outline'?'Document outline':state.panel==='comments'?'Comments':'Document information'),button('Close panel',()=>{state.panel='';renderPanel();save();},'close'));panel.append(heading);
  if(state.panel==='outline'){
   if(!prepared.headings.length)panel.append(el('p','docx-muted','No headings in this document.'));
   for(const entry of prepared.headings){const b=button(entry.text,()=>frameDoc?.getElementById(entry.id)?.scrollIntoView({block:'start'}));b.className='docx-heading-link';b.style.paddingInlineStart=`${12+(entry.level-1)*12}px`;panel.append(b);}
  }else if(state.panel==='comments'){
   if(!prepared.comments.length)panel.append(el('p','docx-muted','No comments in this document.'));
   for(const entry of prepared.comments){const card=el('article','docx-comment');card.append(el('strong','',entry.author||'Unknown author'),el('div','docx-muted',entry.date),el('p','',entry.text));panel.append(card);}
  }else{
   const list=el('dl','docx-properties');for(const entry of [{label:'File',value:preview.title},...prepared.properties,{label:'Rendering',value:'Page breaks follow the document’s explicit and saved break markers. Automatic Word pagination is not available.'},{label:'Fonts',value:'Uses embedded document fonts and fonts available on your computer.'}])list.append(el('dt','',entry.label),el('dd','',entry.value));panel.append(list);
  }
 }
 function clearSearch(){
  for(const group of searchGroups)for(const mark of group){const parent=mark.parentNode;mark.replaceWith(...Array.from(mark.childNodes));parent?.normalize();}
  searchGroups=[];activeMatch=-1;matchCount.textContent='';prevMatch.disabled=true;nextMatch.disabled=true;
 }
 function find(){
  clearSearch();state.query=query.value;save();if(!frameDoc||!query.value){return;}
  const term=query.value.toLocaleLowerCase();
  // Search across formatting runs, while respecting paragraph boundaries.
  for(const block of Array.from(frameDoc.querySelectorAll('section.docx p'))){
   const walker=frameDoc.createTreeWalker(block,NodeFilter.SHOW_TEXT);const nodes:{node:Text;start:number;end:number}[]=[];let text='';let node:Node|null;
   while(node=walker.nextNode()){const start=text.length;text+=node.textContent??'';nodes.push({node:node as Text,start,end:text.length});}
   const lower=text.toLocaleLowerCase();const hits:{start:number;end:number;index:number}[]=[];let offset=0;
   while(offset<=lower.length){const index=lower.indexOf(term,offset);if(index<0||searchGroups.length>=3000)break;const group=searchGroups.length;searchGroups.push([]);hits.push({start:index,end:index+term.length,index:group});offset=index+Math.max(1,term.length);}
   for(const {node,start,end} of nodes)for(const hit of hits.filter(h=>h.start<end&&h.end>start).reverse()){
    const from=Math.max(0,hit.start-start),to=Math.min(end-start,hit.end-start);const part=node.splitText(from);part.splitText(to-from);const mark=frameDoc.createElement('mark');mark.className='wfv-search-match';part.replaceWith(mark);mark.append(part);searchGroups[hit.index].unshift(mark);
   }
  }
  activeMatch=searchGroups.length?0:-1;updateMatch();
 }
 function updateMatch(){searchGroups.forEach((group,i)=>group.forEach(mark=>mark.classList.toggle('wfv-active-match',i===activeMatch)));matchCount.textContent=searchGroups.length?`${activeMatch+1} / ${searchGroups.length}${searchGroups.length===3000?'+':''}`:query.value?'No matches':'';prevMatch.disabled=nextMatch.disabled=!searchGroups.length;searchGroups[activeMatch]?.[0]?.scrollIntoView({block:'center'});}
 function moveMatch(direction:number){if(!searchGroups.length)return;activeMatch=(activeMatch+direction+searchGroups.length)%searchGroups.length;updateMatch();}
 query.oninput=find;query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();moveMatch(e.shiftKey?-1:1);}if(e.key==='Escape')closeSearch.click();};
 const keydown=(e:KeyboardEvent)=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();openSearch();return;}
  if(e.key==='Escape'&&!searchBar.hidden){closeSearch.click();return;}
  const target=e.target as HTMLElement;if(target.closest('input,select,textarea,button,a'))return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='PageDown'){e.preventDefault();goTo(currentPage+1);}if(e.key==='PageUp'){e.preventDefault();goTo(currentPage-1);}if(e.key==='Home'){e.preventDefault();goTo(1);}if(e.key==='End'){e.preventDefault();goTo(pages.length);}
 };
 window.addEventListener('keydown',keydown);
 const observer=new ResizeObserver(()=>applyZoom());observer.observe(stage);
 // Use DOM APIs for renderer output; document content never becomes host HTML.
 const h=(input:any):Node=>{
  if(input instanceof Node)return input;if(typeof input==='string')return document.createTextNode(input);
  const {tagName,ns,children,...props}=input;
  if(tagName==='#comment')return document.createComment(children?.join('')??'');
  const node=ns?document.createElementNS(ns,tagName):document.createElement(tagName);
  if(tagName==='style')node.setAttribute('nonce',styleNonce);
  for(const [key,value] of Object.entries(props)){
   if(value===null||value===undefined)continue;
   if(key==='style'){if(typeof value==='string')node.setAttribute('style',value);else Object.assign((node as HTMLElement).style,value);}
   else if(key==='className')node.setAttribute('class',String(value));
   else if(!key.startsWith('on'))node.setAttribute(key,String(value));
  }
  for(const child of children??[])if(child!==null&&child!==undefined)node.appendChild(h(child));
  return node;
 };
 async function render(){
  if(!prepared||dead)return;const request=++generation;pages=[];clearSearch();details.textContent='Rendering…';
  const target=frameDoc;if(!target)return;
  const body=document.createElement('div'),styles=document.createElement('div');
  await renderAsync(prepared.bytes,body,styles,{className:'docx',breakPages:true,ignoreLastRenderedPageBreak:false,renderHeaders:true,renderFooters:true,renderFootnotes:true,renderEndnotes:true,renderComments:false,renderAltChunks:false,renderChanges:state.changes,useBase64URL:true,experimental:true,h});
  if(dead||request!==generation)return;
  target.body.replaceChildren(styles,body);
  // Add fallback families without bundling fonts. Preserve the requested font first.
  for(const sheet of Array.from(target.styleSheets))for(const rule of Array.from(sheet.cssRules))if('style' in rule){const css=(rule as CSSStyleRule).style;const family=css.fontFamily;if(family)css.fontFamily=family+(/Courier|Consolas|Cousine/i.test(family)?', monospace':/Times|Cambria|Caladea|Tinos/i.test(family)?', serif':', Arial, sans-serif');}
  target.getElementById('wfv-viewer-style')?.remove();
  const sheet=target.createElement('style');sheet.id='wfv-viewer-style';sheet.nonce=styleNonce;sheet.textContent=`html{scroll-behavior:auto}body{margin:0;background:#7772;color:#000}.docx-wrapper{box-sizing:border-box;width:max-content;min-width:100%;padding:24px!important;background:transparent!important}section.docx{flex:none;color:#000;overflow:visible!important}.docx ins{color:#087f23;text-decoration:underline}.docx del{color:#ad2525}.wfv-search-match{background:#ffe458;color:#000}.wfv-active-match{background:#ff9f24;outline:2px solid #955000}a[href]{cursor:pointer}section.docx:focus{outline:2px solid #007acc}`;target.head.append(sheet);
  pages=Array.from(target.querySelectorAll<HTMLElement>('section.docx'));
  if(!pages.length)throw new Error('No document pages were rendered.');
  pages.forEach((p,i)=>{
   p.setAttribute('aria-label',`Page ${i+1}`);p.setAttribute('role','region');
   const walker=target.createTreeWalker(p,NodeFilter.SHOW_TEXT);let node:Node|null;while(node=walker.nextNode())if(node.textContent?.includes(PAGE_TOKEN)||node.textContent?.includes(PAGES_TOKEN))node.textContent=node.textContent!.replaceAll(PAGE_TOKEN,String(i+1)).replaceAll(PAGES_TOKEN,String(pages.length));
  });
  target.querySelectorAll<HTMLImageElement>('article img').forEach((image,i)=>{image.alt=prepared!.images[i]??'';});
  applyZoom();goTo(currentPage);renderPanel();changesControl.hidden=!prepared.changes;
  pageStatus.textContent=`Page ${currentPage} of ${pages.length}`;details.textContent='Read-only · Document page breaks';
  if(query.value&&!searchBar.hidden)find();
 }
 frame.onload=()=>{
  if(dead)return;frameDoc=frame.contentDocument!;
  frameDoc.addEventListener('keydown',keydown);
  frameDoc.addEventListener('click',event=>{
   const link=(event.target as Element).closest('a');if(!link)return;event.preventDefault();const href=link.getAttribute('href')??'';
   if(href.startsWith('#')){try{frameDoc?.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();}catch{}return;}
   if(/^(https?:\/\/|mailto:)/i.test(href))vscode.postMessage({type:'docxLink',url:href});
  });
  frameDoc.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{if(dead||!pages.length)return;const line=frame.clientHeight*.25;let page=1;for(let i=0;i<pages.length;i++){if(pages[i].getBoundingClientRect().top<=line)page=i+1;else break;}currentPage=page;updatePage();save();},80);});
  if(prepared)void render().catch(error);
 };
 frame.srcdoc='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data: blob:;"><title>Document pages</title></head><body></body></html>';
 function error(err:unknown){if(!dead){pageStatus.textContent='Preview unavailable';details.textContent='';stage.replaceChildren(el('div','docx-error',err instanceof Error?err.message:String(err)));}}
 if(!preview.docx?.base64){error(new Error('No DOCX data was received.'));}
 else void(async()=>{
  const binary=atob(preview.docx!.base64),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));prepared=await prepareDocx(bytes);if(dead)return;renderPanel();if(frameDoc)await render();
 })().catch(error);
 dispose=()=>{dead=true;generation++;clearTimeout(scrollTimer);observer.disconnect();window.removeEventListener('keydown',keydown);frame.onload=null;frame.remove();};
}
window.addEventListener('message',(event:MessageEvent)=>{const m=event.data;if(m?.type==='preview')showPreview(m.preview);else if(m?.type==='error')showError(String(m.message));});
vscode.postMessage({type:'ready'});
