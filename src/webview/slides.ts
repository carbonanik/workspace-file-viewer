import type {Presentation, PresentationSlide, SlideNode, SlideFill, SlideRun, SlideText} from '../core/presentation';
const NS='http://www.w3.org/2000/svg';
let sequence=0;
function svg<K extends keyof SVGElementTagNameMap>(tag:K,attributes:Record<string,string|number>={},text?:string):SVGElementTagNameMap[K]{
 const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attributes))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;
}
function element<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,text?:string){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
const canvas=document.createElement('canvas');const measure=canvas.getContext('2d');
function textWidth(text:string,run:SlideRun):number {
 if(!measure)return text.length*run.size*.55;
 measure.font=`${run.italic?'italic ':''}${run.bold?'bold ':''}${run.size}px ${JSON.stringify(run.font)}, Arial, sans-serif`;
 return measure.measureText(text).width+(run.spacing??0)*text.length;
}
interface Fragment {text:string;run:SlideRun;width:number}
interface Line {fragments:Fragment[];size:number;width:number;indent:number;align:string;before:number;after:number;height:number}
function renderText(text:SlideText,node:SlideNode,link?:(url:string)=>void):SVGGElement {
 const g=svg('g');const [left,top,right,bottom]=text.inset;const available=Math.max(1,node.width-left-right);const lines:Line[]=[];
 for(const p of text.paragraphs){
  const makeLine=(first:boolean):Line=>({fragments:[],size:Math.max(...p.runs.map(r=>r.size),1),width:0,indent:p.margin+(first?p.indent:0),align:p.align,before:first?p.before:0,after:0,height:0});
  let line=makeLine(true);const push=()=>{line.height=p.lineHeight<0?-p.lineHeight:line.size*p.lineHeight;lines.push(line);line=makeLine(false);};
  const runs=p.bullet?[{...p.runs[0],text:p.bullet+' '},...p.runs]:p.runs;
  for(const run of runs)for(const token of run.text.split(/(\n|\s+)/u).filter(Boolean)){
   if(token==='\n'){push();continue;}
   const add=(piece:string)=>{const width=textWidth(piece,run);line.fragments.push({text:piece,run,width});line.width+=width;line.size=Math.max(line.size,run.size);};
   const width=textWidth(token,run),limit=Math.max(1,available-line.indent);
   if(text.wrap&&line.width+width>limit&&line.fragments.length&&token.trim()){push();}
   if(text.wrap&&width>limit&&token.trim()){
    let chunk='';for(const character of token){if(chunk&&textWidth(chunk+character,run)>limit){add(chunk);push();chunk='';}chunk+=character;}if(chunk)add(chunk);
   }else if(line.fragments.length||token.trim()||!text.wrap)add(token);
  }
  line.after=p.after;push();
 }
 const height=lines.reduce((sum,l)=>sum+l.before+l.height+l.after,0);
 let y=top+(text.anchor==='ctr'?(node.height-top-bottom-height)/2:text.anchor==='b'?node.height-top-bottom-height:0);
 for(const line of lines){
  y+=line.before;let x=left+line.indent;
  if(line.align==='ctr')x+=(available-line.indent-line.width)/2;
  if(line.align==='r')x+=available-line.indent-line.width;
  const baseline=y+(line.height-line.size)/2+line.size*.8;
  for(const f of line.fragments){
   const n=svg('text',{x,y:baseline-(f.run.baseline??0)*f.run.size/100,fill:f.run.color,'font-family':`${JSON.stringify(f.run.font)}, Arial, sans-serif`,'font-size':f.run.size,'font-weight':f.run.bold?'700':'400','font-style':f.run.italic?'italic':'normal','letter-spacing':f.run.spacing??0,'text-decoration':[f.run.underline?'underline':'',f.run.strike?'line-through':''].filter(Boolean).join(' '),'xml:space':'preserve'},f.text);
   if(f.run.link&&link){n.classList.add('ppt-hyperlink');n.setAttribute('role','link');n.setAttribute('tabindex','0');n.addEventListener('click',()=>link(f.run.link!));n.addEventListener('keydown',e=>{if(e.key==='Enter')link(f.run.link!);});}
   g.append(n);x+=f.width;
  }y+=line.height+line.after;
 }
 return g;
}
function paint(fill:SlideFill|undefined,defs:SVGDefsElement):string {
 if(typeof fill==='string')return fill;
 if(!fill)return 'none';
 const id=`ppt-gradient-${++sequence}`,r=fill.angle*Math.PI/180;
 const gradient=svg('linearGradient',{id,x1:`${50-Math.cos(r)*50}%`,y1:`${50-Math.sin(r)*50}%`,x2:`${50+Math.cos(r)*50}%`,y2:`${50+Math.sin(r)*50}%`});
 for(const stop of fill.stops)gradient.append(svg('stop',{offset:Math.max(0,Math.min(1,stop.offset)),'stop-color':stop.color}));defs.append(gradient);return `url(#${id})`;
}
function geometry(n:SlideNode):SVGElement {
 const w=n.width,h=n.height;const polygon=(points:string)=>svg('polygon',{points});
 if(n.path)return svg('path',{d:n.path});
 switch(n.geometry){
  case 'ellipse':return svg('ellipse',{cx:w/2,cy:h/2,rx:Math.abs(w/2),ry:Math.abs(h/2)});
  case 'line':return svg('line',{x1:0,y1:0,x2:w,y2:h});
  case 'triangle':return polygon(`${w/2},0 ${w},${h} 0,${h}`);
  case 'rtTriangle':return polygon(`0,0 ${w},${h} 0,${h}`);
  case 'diamond':return polygon(`${w/2},0 ${w},${h/2} ${w/2},${h} 0,${h/2}`);
  case 'parallelogram':return polygon(`${w*.2},0 ${w},0 ${w*.8},${h} 0,${h}`);
  case 'trapezoid':return polygon(`${w*.2},0 ${w*.8},0 ${w},${h} 0,${h}`);
  case 'hexagon':return polygon(`${w*.25},0 ${w*.75},0 ${w},${h/2} ${w*.75},${h} ${w*.25},${h} 0,${h/2}`);
  case 'pentagon':return polygon(`${w/2},0 ${w},${h*.38} ${w*.8},${h} ${w*.2},${h} 0,${h*.38}`);
  case 'chevron':return polygon(`0,0 ${w*.7},0 ${w},${h/2} ${w*.7},${h} 0,${h} ${w*.3},${h/2}`);
  case 'rightArrow':return polygon(`0,${h*.25} ${w*.65},${h*.25} ${w*.65},0 ${w},${h/2} ${w*.65},${h} ${w*.65},${h*.75} 0,${h*.75}`);
  case 'leftArrow':return polygon(`0,${h/2} ${w*.35},0 ${w*.35},${h*.25} ${w},${h*.25} ${w},${h*.75} ${w*.35},${h*.75} ${w*.35},${h}`);
  case 'upArrow':return polygon(`${w/2},0 ${w},${h*.35} ${w*.75},${h*.35} ${w*.75},${h} ${w*.25},${h} ${w*.25},${h*.35} 0,${h*.35}`);
  case 'downArrow':return polygon(`${w*.25},0 ${w*.75},0 ${w*.75},${h*.65} ${w},${h*.65} ${w/2},${h} 0,${h*.65} ${w*.25},${h*.65}`);
  case 'plus':return polygon(`${w/3},0 ${w*2/3},0 ${w*2/3},${h/3} ${w},${h/3} ${w},${h*2/3} ${w*2/3},${h*2/3} ${w*2/3},${h} ${w/3},${h} ${w/3},${h*2/3} 0,${h*2/3} 0,${h/3} ${w/3},${h/3}`);
  case 'star5':return polygon(Array.from({length:10},(_,i)=>{const a=-Math.PI/2+i*Math.PI/5,r=i%2?.4:1;return `${w/2+Math.cos(a)*w/2*r},${h/2+Math.sin(a)*h/2*r}`;}).join(' '));
  default:return svg('rect',{width:Math.max(0,w),height:Math.max(0,h),rx:n.geometry==='roundRect'?Math.min(w,h)*.12:0});
 }
}
export function createSlideSvg(deck:Presentation,slide:PresentationSlide,link?:(url:string)=>void):SVGSVGElement {
 const root=svg('svg',{xmlns:NS,viewBox:`0 0 ${deck.width} ${deck.height}`,width:deck.width,height:deck.height,role:'img','aria-label':`Slide ${slide.number}: ${slide.title}`});
 const defs=svg('defs');root.append(defs,svg('rect',{width:deck.width,height:deck.height,fill:paint(slide.background,defs)}));
 function render(n:SlideNode):SVGGElement {
  const g=svg('g',{transform:`translate(${n.x} ${n.y}) rotate(${n.rotation} ${n.width/2} ${n.height/2}) translate(${n.flipH?n.width:0} ${n.flipV?n.height:0}) scale(${n.flipH?-1:1} ${n.flipV?-1:1})`});
  g.append(svg('title',{},n.name));
  if(n.kind==='group'){
   const [x,y,w,h]=n.viewBox??[0,0,n.width,n.height];const inside=svg('g',{transform:`scale(${w?n.width/w:1} ${h?n.height/h:1}) translate(${-x} ${-y})`});for(const c of n.children??[])inside.append(render(c));g.append(inside);
  }else if(n.kind==='image'&&n.image&&deck.images[n.image]){
   const [l,t,r,b]=n.crop??[0,0,0,0],w=n.width/Math.max(.01,1-l-r),h=n.height/Math.max(.01,1-t-b),id=`ppt-crop-${++sequence}`;
   const clip=svg('clipPath',{id});clip.append(svg('rect',{width:Math.max(0,n.width),height:Math.max(0,n.height)}));defs.append(clip);
   g.append(svg('image',{href:deck.images[n.image],x:-l*w,y:-t*h,width:w,height:h,preserveAspectRatio:'none','clip-path':`url(#${id})`,opacity:n.opacity??1}));
  }else if(n.kind==='unsupported'){
   g.append(svg('rect',{width:Math.max(0,n.width),height:Math.max(0,n.height),fill:'#fff4d6',stroke:'#b68a2c','stroke-dasharray':'5 3'}));
   g.append(svg('text',{x:8,y:18,'font-size':12,fill:'#795800'},n.name));
  }else{
   const s=geometry(n);s.setAttribute('fill',paint(n.fill,defs));s.setAttribute('stroke',n.stroke??'none');s.setAttribute('stroke-width',String(n.strokeWidth??1));
   if(n.dash)s.setAttribute('stroke-dasharray','6 4');
   if(n.head||n.tail){const id=`ppt-arrow-${++sequence}`,marker=svg('marker',{id,viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'});marker.append(svg('path',{d:'M 0 0 L 10 5 L 0 10 Z',fill:n.stroke??'#000000'}));defs.append(marker);if(n.head)s.setAttribute('marker-start',`url(#${id})`);if(n.tail)s.setAttribute('marker-end',`url(#${id})`);}
   if(n.shadow){const id=`ppt-shadow-${++sequence}`,filter=svg('filter',{id,x:'-50%',y:'-50%',width:'200%',height:'200%'});filter.append(svg('feDropShadow',{dx:n.shadow.x,dy:n.shadow.y,stdDeviation:n.shadow.blur,'flood-color':n.shadow.color}));defs.append(filter);s.setAttribute('filter',`url(#${id})`);}
   g.append(s);if(n.text)g.append(renderText(n.text,n,link));
  }
  if(n.link&&link){g.classList.add('ppt-hyperlink');g.setAttribute('role','link');g.setAttribute('tabindex','0');g.addEventListener('click',()=>link(n.link!));g.addEventListener('keydown',e=>{if(e.key==='Enter')link(n.link!);});}
  return g;
 }
 for(const node of slide.nodes)root.append(render(node));return root;
}
interface Api {postMessage(message:unknown):void;getState?():unknown;setState?(state:unknown):void}
interface ViewState {resource?:string;slide?:number;zoom?:number;sidebar?:boolean;notes?:boolean;text?:boolean}
type ToolbarIcon='slides'|'previous'|'next'|'zoom-out'|'fit'|'zoom-in'|'notes'|'text'|'save'|'copy'|'present'|'exit'|'reopen';
function toolbarIcon(name:ToolbarIcon):HTMLElement|SVGSVGElement {
 if(name==='fit'||name==='copy'||name==='reopen'){
  const icon=svg('svg',{viewBox:'0 0 16 16',class:'ppt-icon','aria-hidden':'true',focusable:'false',fill:'none',stroke:'currentColor','stroke-width':1.25,'stroke-linecap':'round','stroke-linejoin':'round'});
  if(name==='fit')icon.append(svg('path',{d:'M5 2H2v3m9-3h3v3M2 11v3h3m9-3v3h-3'}),svg('rect',{x:4.5,y:5,width:7,height:6,rx:.5}));
  else if(name==='copy')icon.append(svg('rect',{x:5.5,y:5.5,width:8,height:8,rx:1}),svg('path',{d:'M10.5 3.5v-1h-8v8h1'}));
  else icon.append(svg('path',{d:'M3.5 2.5h6.5l3 3v8h-9.5z M9.5 2.5v3.5h3 M5.5 8.5h5 M5.5 11h3.5'}));
  return icon;
 }
 const icon=element('span',`ppt-icon ppt-icon-${name}`);icon.setAttribute('aria-hidden','true');return icon;
}
export function renderSlides(body:HTMLElement,presentation:Presentation|undefined,resource:string,api:Api):()=>void {
 if(!presentation?.slides.length){body.append(element('p','empty','No slides found.'));return ()=>{};}
 const deck:Presentation=presentation;
 const saved=api.getState?.() as ViewState|undefined;const state:ViewState=saved?.resource===resource?saved:{resource};
 let current=Math.max(0,Math.min(deck.slides.length-1,state.slide??0)),zoom=state.zoom??0,sidebar=state.sidebar!==false,notes=state.notes??false,textMode=state.text??false,disposed=false;
 const urls=new Set<string>();const save=()=>api.setState?.({resource,slide:current,zoom,sidebar,notes,text:textMode});
 body.classList.add('ppt-workspace');const layout=element('div','ppt-layout'),side=element('aside','ppt-sidebar'),search=element('input','search');search.type='search';search.placeholder='Search slides…';search.setAttribute('aria-label','Search slide text');
 const list=element('nav','ppt-thumbnails');list.setAttribute('aria-label','Slides');side.append(search,list);
 const main=element('section','ppt-main'),controls=element('div','ppt-controls'),stage=element('div','ppt-stage'),surface=element('div','ppt-surface'),details=element('section','ppt-details');stage.tabIndex=0;stage.setAttribute('aria-label','Slide canvas. Arrow keys navigate; Ctrl plus or minus zooms.');stage.append(surface);main.append(controls,stage,details);layout.append(side,main);body.append(layout);
 const status=element('span','ppt-status');status.setAttribute('role','status');const page=element('input','ppt-page');page.type='number';page.min='1';page.max=String(deck.slides.length);page.setAttribute('aria-label','Slide number');
 const button=(label:string,icon:ToolbarIcon,action:()=>void,title=label)=>{const b=element('button','button ppt-icon-button');b.type='button';b.title=title;b.setAttribute('aria-label',label);b.append(toolbarIcon(icon));b.onclick=action;controls.append(b);return b;};
 const toggle=button('Slides','slides',()=>{sidebar=!sidebar;update();},'Show or hide slide thumbnails');
 const prev=button('Previous slide','previous',()=>go(current-1),'Previous slide (Left Arrow)');controls.append(page,element('span','muted',`/ ${deck.slides.length}`));const next=button('Next slide','next',()=>go(current+1),'Next slide (Right Arrow)');
 button('Zoom out','zoom-out',()=>setZoom((zoom||fitScale())/1.2),'Zoom out (Ctrl+-)');button('Fit slide','fit',()=>setZoom(0),'Fit slide (Ctrl+0)');
 const zoomLabel=element('span','ppt-zoom-value');zoomLabel.setAttribute('aria-label','Zoom level');controls.append(zoomLabel);
 button('Zoom in','zoom-in',()=>setZoom((zoom||fitScale())*1.2),'Zoom in (Ctrl++)');
 const notesButton=button('Notes','notes',()=>{notes=!notes;update();},'Show or hide speaker notes');const textButton=button('Text','text',()=>{textMode=!textMode;update();},'Show or hide extracted slide text');
 const exportButton=button('Save PNG','save',()=>{void exportPng(false);},'Save current slide as PNG');const copyButton=button('Copy PNG','copy',()=>{void exportPng(true);},'Copy current slide as PNG');button('Open as Text','reopen',()=>api.postMessage({type:'reopenAsText'}),'Reopen file with VS Code default editor');controls.append(status);
 let presenting=false,nativePresentation=false;
 const presentButton=button('Present','present',()=>{void startPresentation();},'Present current slide fullscreen');
 const presentationControls=element('nav','ppt-presentation-controls');presentationControls.hidden=true;presentationControls.setAttribute('aria-label','Presentation controls');
 const presentationButton=(icon:ToolbarIcon,title:string,action:()=>void)=>{const b=element('button','button ppt-icon-button');b.type='button';b.title=title;b.setAttribute('aria-label',title);b.append(toolbarIcon(icon));b.onclick=action;presentationControls.append(b);return b;};
 const presentationPrev=presentationButton('previous','Previous slide',()=>go(current-1));
 const presentationCount=element('span','ppt-presentation-count');presentationCount.setAttribute('aria-live','polite');presentationControls.append(presentationCount);
 const presentationNext=presentationButton('next','Next slide',()=>go(current+1));
 presentationButton('exit','Exit presentation (Esc)',stopPresentation);stage.append(presentationControls);
 async function startPresentation(){
  if(presenting||disposed)return;
  presenting=true;stage.classList.add('ppt-presenting');presentationControls.hidden=false;stage.focus({preventScroll:true});stage.scrollTo(0,0);resize();
  try{
   await stage.requestFullscreen();
   // A reload or Escape can dispose/close the presentation while the request is pending.
   if(disposed||!presenting){if(document.fullscreenElement===stage)await document.exitFullscreen();return;}
   nativePresentation=document.fullscreenElement===stage;resize();
  }catch{
   // Some editor webviews disallow the Fullscreen API. Keep a usable presentation
   // filling the webview, with the same navigation and Escape controls.
  }
 }
 function stopPresentation(){
  presenting=false;nativePresentation=false;stage.classList.remove('ppt-presenting');presentationControls.hidden=true;
  if(document.fullscreenElement===stage)void document.exitFullscreen().catch(()=>{});
  resize();if(!disposed)presentButton.focus({preventScroll:true});
 }
 const fullscreenChange=()=>{if(document.fullscreenElement===stage)nativePresentation=true;else if(nativePresentation)stopPresentation();};
 document.addEventListener('fullscreenchange',fullscreenChange);
 const thumbs=deck.slides.map((s,i)=>{const b=element('button','ppt-thumb');b.type='button';b.setAttribute('aria-label',`Slide ${i+1}: ${s.title}`);b.append(element('span','ppt-thumb-label',`${i+1}${s.hidden?' · hidden':''}  ${s.title}`));b.onclick=()=>go(i);list.append(b);return b;});
 const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const i=thumbs.indexOf(entry.target as HTMLButtonElement);if(i>=0){const image=createSlideSvg(deck,deck.slides[i]);image.setAttribute('aria-hidden','true');thumbs[i].prepend(image);observer.unobserve(entry.target);}}},{root:list,rootMargin:'150px'});thumbs.forEach(b=>observer.observe(b));
 const fitScale=()=>Math.max(.01,Math.min((stage.clientWidth-(presenting?0:48))/deck.width,(stage.clientHeight-(presenting?0:48))/deck.height));
 function resize(){if(disposed)return;const scale=presenting?fitScale():zoom||fitScale();surface.style.width=`${deck.width*scale}px`;surface.style.height=`${deck.height*scale}px`;zoomLabel.textContent=`${Math.round(scale*100)}%`;zoomLabel.title=zoom?'Zoom level':'Fit to available space';}
 const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(stage);
 function setZoom(value:number){zoom=value===0?0:Math.max(.1,Math.min(5,value));resize();save();}
 function update(){
  const s=deck.slides[current];side.hidden=!sidebar;layout.classList.toggle('ppt-with-sidebar',sidebar);toggle.setAttribute('aria-pressed',String(sidebar));notesButton.setAttribute('aria-pressed',String(notes));textButton.setAttribute('aria-pressed',String(textMode));
  page.value=String(current+1);prev.disabled=current===0;next.disabled=current===deck.slides.length-1;thumbs.forEach((b,i)=>{b.classList.toggle('selected',i===current);b.setAttribute('aria-current',String(i===current));});
  presentationPrev.disabled=prev.disabled;presentationNext.disabled=next.disabled;presentationCount.textContent=`${current+1} / ${deck.slides.length}`;
  surface.replaceChildren(createSlideSvg(deck,s,url=>api.postMessage({type:'presentationLink',url})));
  details.replaceChildren();if(s.warnings.length){const d=element('details','ppt-warnings');d.append(element('summary','',`${s.warnings.length} rendering notice${s.warnings.length>1?'s':''}`));const ul=element('ul');for(const warning of s.warnings)ul.append(element('li','',warning));d.append(ul);details.append(d);}
  if(notes)details.append(element('h3','','Speaker notes'),element('pre','ppt-extracted',s.notes||'No speaker notes.'));
  if(textMode)details.append(element('h3','','Slide text'),element('pre','ppt-extracted',s.text||'No extractable text.'));
  status.textContent=s.hidden?'Hidden slide':'';resize();save();
 }
 function go(i:number){current=Math.max(0,Math.min(deck!.slides.length-1,i));update();if(!presenting)thumbs[current].scrollIntoView({block:'nearest'});stage.scrollTo(0,0);}
 page.addEventListener('change',()=>{const n=Number(page.value);if(Number.isFinite(n))go(Math.trunc(n)-1);else page.value=String(current+1);});
 search.addEventListener('input',()=>{const q=search.value.toLocaleLowerCase();let count=0;thumbs.forEach((b,i)=>{b.hidden=!`${deck.slides[i].text}\n${deck.slides[i].notes}`.toLocaleLowerCase().includes(q);if(!b.hidden)count++;});status.textContent=q?`${count} matching slides`:'';});
 const keydown=(e:KeyboardEvent)=>{
  if(e.key==='Escape'&&presenting){e.preventDefault();stopPresentation();return;}
  if((e.target as HTMLElement).matches('input,textarea,select')||e.altKey)return;
  const mod=e.ctrlKey||e.metaKey;
  if(mod&&['+','=','-','0'].includes(e.key)){e.preventDefault();if(!presenting)setZoom(e.key==='0'?0:(zoom||fitScale())*(e.key==='-'?1/1.2:1.2));return;}
  if(mod)return;
  if(['ArrowRight','ArrowDown','PageDown',' '].includes(e.key)){e.preventDefault();go(current+1);}
  if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();go(current-1);}
  if(e.key==='Home'){e.preventDefault();go(0);}if(e.key==='End'){e.preventDefault();go(deck.slides.length-1);}
 };
 window.addEventListener('keydown',keydown);
 const wheel=(e:WheelEvent)=>{if(e.ctrlKey||e.metaKey){e.preventDefault();if(!presenting)setZoom((zoom||fitScale())*Math.exp(-e.deltaY*.002));}};stage.addEventListener('wheel',wheel,{passive:false});
 let drag:{x:number;y:number;left:number;top:number}|undefined;
 const down=(e:PointerEvent)=>{if(e.button!==1&&!(e.button===0&&e.shiftKey))return;e.preventDefault();stage.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,left:stage.scrollLeft,top:stage.scrollTop};stage.classList.add('ppt-panning');};
 const move=(e:PointerEvent)=>{if(drag){stage.scrollLeft=drag.left+drag.x-e.clientX;stage.scrollTop=drag.top+drag.y-e.clientY;}};
 const up=()=>{drag=undefined;stage.classList.remove('ppt-panning');};stage.addEventListener('pointerdown',down);stage.addEventListener('pointermove',move);stage.addEventListener('pointerup',up);stage.addEventListener('pointercancel',up);
 async function exportPng(copy:boolean){
  exportButton.disabled=copyButton.disabled=true;status.textContent='Rendering PNG…';let objectUrl:string|undefined;
  try{
   await document.fonts.ready;const rendered=createSlideSvg(deck!,deck!.slides[current]);
   const scale=Math.min(2,4096/deck!.width,4096/deck!.height);rendered.setAttribute('width',String(Math.round(deck!.width*scale)));rendered.setAttribute('height',String(Math.round(deck!.height*scale)));
   objectUrl=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(rendered)],{type:'image/svg+xml'}));urls.add(objectUrl);
   const image=new Image();const loaded=new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Could not rasterize slide.'));});image.src=objectUrl;await loaded;
   const output=document.createElement('canvas');output.width=Math.round(deck!.width*scale);output.height=Math.round(deck!.height*scale);const ctx=output.getContext('2d');if(!ctx)throw new Error('Canvas unavailable.');ctx.drawImage(image,0,0);
   const blob=await new Promise<Blob>((resolve,reject)=>output.toBlob(b=>b?resolve(b):reject(new Error('PNG export failed.')),'image/png'));
   if(disposed)return;
   if(copy){if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw new Error('Clipboard images are unavailable here. Use Save PNG.');await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);status.textContent='PNG copied.';}
   else {const data=output.toDataURL('image/png').split(',')[1];api.postMessage({type:'presentationSavePng',data,slide:current+1});status.textContent='PNG ready to save.';}
  }catch(error){if(!disposed)status.textContent=error instanceof Error?error.message:String(error);}
  finally{if(objectUrl){URL.revokeObjectURL(objectUrl);urls.delete(objectUrl);}exportButton.disabled=copyButton.disabled=false;}
 }
 update();
 return ()=>{disposed=true;document.removeEventListener('fullscreenchange',fullscreenChange);if(presenting)stopPresentation();observer.disconnect();resizeObserver.disconnect();window.removeEventListener('keydown',keydown);urls.forEach(u=>URL.revokeObjectURL(u));};
}
