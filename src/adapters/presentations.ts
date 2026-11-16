import JSZip from 'jszip';
import {XMLParser, XMLValidator} from 'fast-xml-parser';
import {posix} from 'node:path';
import type {Adapter} from '../core/types';
import type {Presentation, PresentationSlide, SlideNode, SlideFill, SlideText, SlideRun} from '../core/presentation';

interface X {tag:string; a:Record<string,string>; children:X[]; value:string}
interface Rel {path:string;type:string;external:boolean}
interface Part {path:string;root:X;rels:Map<string,Rel>}
interface Theme {colors:Record<string,string>;map:Record<string,string>;major:string;minor:string;root?:X}
const parser=new XMLParser({preserveOrder:true,ignoreAttributes:false,attributeNamePrefix:'',removeNSPrefix:true,parseTagValue:false,parseAttributeValue:false,trimValues:false,processEntities:true});
const nil:X={tag:'',a:{},children:[],value:''};
const child=(n:X|undefined,tag:string):X=>n?.children.find(c=>c.tag===tag)??nil;
const children=(n:X|undefined,tag:string)=>n?.children.filter(c=>c.tag===tag)??[];
const at=(n:X|undefined,...tags:string[]):X=>tags.reduce((a,t)=>child(a,t),n??nil);
const descendants=(n:X,tag:string):X[]=>[...(n.tag===tag?[n]:[]),...n.children.flatMap(c=>descendants(c,tag))];
const num=(s:string|undefined,fallback=0)=>{const n=Number(s);return s!==undefined&&Number.isFinite(n)?n:fallback;};
const px=(s:string|undefined,fallback=0)=>num(s,fallback*9525)/9525;
const bool=(s:string|undefined)=>s==='1'||s==='true';
const plain=(n:X):string=>n.tag==='t'?n.value:n.children.map(plain).join(n.tag==='txBody'?'\n':'');
function xml(source:string):X {
 if(/<!DOCTYPE|<!ENTITY/i.test(source))throw new Error('Document type declarations are not supported in presentations.');
 if(XMLValidator.validate(source)!==true)throw new Error('Invalid presentation XML.');
 // The ordered representation preserves mixed runs and the original object stacking order.
 function convert(entries:Record<string,unknown>[],depth=0):X[]{
  if(depth>100)throw new Error('Presentation XML is nested too deeply.');
  return entries.flatMap(entry=>Object.entries(entry).filter(([tag])=>tag!==':@'&&tag!=='#text'&&!tag.startsWith('?')).map(([tag,value])=>{
   const content=value as Record<string,unknown>[];
   return {tag,a:(entry[':@']??{}) as Record<string,string>,children:convert(content,depth+1),value:content.map(c=>String(c['#text']??'')).join('')};
  }));
 }
 return convert(parser.parse(source))[0]??nil;
}
const defaultTheme=():Theme=>({colors:{dk1:'#000000',lt1:'#ffffff',dk2:'#44546a',lt2:'#e7e6e6',accent1:'#4472c4',accent2:'#ed7d31',accent3:'#a5a5a5',accent4:'#ffc000',accent5:'#5b9bd5',accent6:'#70ad47',hlink:'#0563c1'},map:{bg1:'lt1',tx1:'dk1',bg2:'lt2',tx2:'dk2'},major:'Arial',minor:'Arial'});
function color(n:X,t:Theme,fallback='#000000'):string {
 const c=n.children.find(c=>['srgbClr','schemeClr','sysClr','scrgbClr','prstClr'].includes(c.tag))??(n.tag.endsWith('Clr')?n:nil);
 let value=fallback;
 if(c.tag==='srgbClr')value=/^[\da-f]{6}$/i.test(c.a.val)?'#'+c.a.val:fallback;
 if(c.tag==='sysClr')value=/^[\da-f]{6}$/i.test(c.a.lastClr)?'#'+c.a.lastClr:fallback;
 if(c.tag==='schemeClr')value=t.colors[t.map[c.a.val]??c.a.val]??fallback;
 if(c.tag==='prstClr')value=({black:'#000000',white:'#ffffff',red:'#ff0000',blue:'#0000ff',green:'#008000',yellow:'#ffff00',gray:'#808080'} as Record<string,string>)[c.a.val]??fallback;
 if(c.tag==='scrgbClr')value='#'+['r','g','b'].map(k=>Math.round(Math.max(0,Math.min(1,num(c.a[k])/100000))*255).toString(16).padStart(2,'0')).join('');
 let rgb=/^#[\da-f]{6}$/i.test(value)?[1,3,5].map(i=>parseInt(value.slice(i,i+2),16)):[0,0,0];let alpha=1;
 for(const mod of c.children){const amount=num(mod.a.val)/100000;
  if(mod.tag==='tint')rgb=rgb.map(v=>v+(255-v)*amount);
  if(mod.tag==='shade'||mod.tag==='lumMod')rgb=rgb.map(v=>v*amount);
  if(mod.tag==='lumOff')rgb=rgb.map(v=>v+255*amount);
  if(mod.tag==='alpha')alpha=amount;
 }
 const channels=rgb.map(v=>Math.round(Math.max(0,Math.min(255,v))));
 return alpha===1?'#'+channels.map(v=>v.toString(16).padStart(2,'0')).join(''):`rgba(${channels.join(',')},${Math.max(0,Math.min(1,alpha))})`;
}
function fill(n:X,t:Theme,fallback:SlideFill='none'):SlideFill {
 if(child(n,'noFill')!==nil)return 'none';
 if(n.tag==='solidFill')return color(n,t);
 if(child(n,'solidFill')!==nil)return color(child(n,'solidFill'),t);
 const g=n.tag==='gradFill'?n:child(n,'gradFill');if(g!==nil)return {angle:num(child(g,'lin').a.ang)/60000,stops:children(child(g,'gsLst'),'gs').map(s=>({offset:num(s.a.pos)/100000,color:color(s,t)}))};
 return fallback;
}
function box(n:X):Pick<SlideNode,'x'|'y'|'width'|'height'|'rotation'|'flipH'|'flipV'> {
 const off=child(n,'off'),ext=child(n,'ext');return {x:px(off.a.x),y:px(off.a.y),width:px(ext.a.cx),height:px(ext.a.cy),rotation:num(n.a.rot)/60000,flipH:bool(n.a.flipH),flipV:bool(n.a.flipV)};
}
function placeholder(n:X):X{return at(n,'nvSpPr','nvPr','ph');}
function matchPlaceholder(n:X,part?:Part):X {
 const ph=placeholder(n);if(ph===nil||!part)return nil;
 const shapes=children(at(part.root,'cSld','spTree'),'sp');
 return shapes.find(s=>placeholder(s)!==nil&&placeholder(s).a.idx===ph.a.idx&&ph.a.idx!==undefined)
 ??shapes.find(s=>placeholder(s)!==nil&&(placeholder(s).a.type??'body')===(ph.a.type??'body'))??nil;
}
class DeckReader {
 private cache=new Map<string,Promise<Part>>();private imageCache=new Map<string,Promise<string|undefined>>();
 private expanded=0;private nodes=0;private defaultTextStyle:X=nil;
 readonly images:Record<string,string>={};
 constructor(private zip:JSZip){}
 private async read(path:string):Promise<Uint8Array> {
  const file=this.zip.file(path);if(!file)throw new Error(`Missing presentation part: ${path}`);
  // JSZip exposes central-directory sizes; also check the actual decompressed bytes.
  const declared=(file as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize??0;
  if(declared>32*1024*1024||this.expanded+declared>128*1024*1024)throw new Error('Presentation exceeds the 128 MB expanded preview budget or 32 MB part limit.');
  const data=await file.async('uint8array');this.expanded+=data.length;
  if(data.length>32*1024*1024||this.expanded>128*1024*1024)throw new Error('Presentation exceeds the expanded preview budget.');
  return data;
 }
 part(path:string):Promise<Part> {
  let cached=this.cache.get(path);if(cached)return cached;
  cached=(async()=>{
   const root=xml(Buffer.from(await this.read(path)).toString('utf8'));
   const relPath=posix.join(posix.dirname(path),'_rels',posix.basename(path)+'.rels');
   const rels=new Map<string,Rel>();
   if(this.zip.file(relPath))for(const r of children(xml(Buffer.from(await this.read(relPath)).toString('utf8')),'Relationship')){
    const external=r.a.TargetMode==='External';let target=r.a.Target;
    if(!external){try{target=decodeURIComponent(target);}catch{throw new Error('Invalid presentation relationship.');}
     target=target.startsWith('/')?posix.normalize(target.slice(1)):posix.normalize(posix.join(posix.dirname(path),target));
     if(target.startsWith('../')||target.includes('\\')||target.includes('\0')||/^[a-z]+:/i.test(target))throw new Error('Invalid presentation relationship path.');
    }
    rels.set(r.a.Id,{path:target,type:r.a.Type.split('/').pop()??'',external});
   }
   return {path,root,rels};
  })();this.cache.set(path,cached);return cached;
 }
 async related(part:Part,type:string):Promise<Part|undefined>{const r=[...part.rels.values()].find(r=>r.type===type&&!r.external);return r?this.part(r.path):undefined;}
 link(n:X,part:Part):string|undefined {
  const h=descendants(n,'hlinkClick')[0];const rel=h&&part.rels.get(h.a.id);
  return rel?.external&&/^https?:\/\//i.test(rel.path)?rel.path:undefined;
 }
 async image(part:Part,id:string):Promise<string|undefined> {
  const r=part.rels.get(id);if(!r||r.external)return;
  let promise=this.imageCache.get(r.path);if(promise)return promise;
  promise=(async()=>{
   const ext=posix.extname(r.path).toLowerCase();const mime=({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.bmp':'image/bmp'} as Record<string,string>)[ext];
   // SVG, WMF and EMF require a separate safe decoder, so never inject their markup.
   if(!mime)return;
   const data=await this.read(r.path);const key='image'+this.imageCache.size+'-'+Object.keys(this.images).length;
   this.images[key]=`data:${mime};base64,${Buffer.from(data).toString('base64')}`;return key;
  })();this.imageCache.set(r.path,promise);return promise;
 }
 text(body:X,inherited:X[],t:Theme,part:Part,baseStyle:X=nil,fontReference:X=nil):SlideText|undefined {
  if(body===nil)return;
  const bodyPr=Object.assign({},...inherited.slice().reverse().map(n=>child(n,'bodyPr').a),child(body,'bodyPr').a);
  const paragraphs=children(body,'p').map((p,index)=>{
   const level=num(child(p,'pPr').a.lvl);const key=`lvl${level+1}pPr`;
   const defaults=[child(this.defaultTextStyle,key),child(baseStyle,key),...inherited.slice().reverse().flatMap(b=>[at(b,'lstStyle',key),child(children(b,'p')[index]??children(b,'p')[0],'pPr')]),at(body,'lstStyle',key),child(p,'pPr')];
   const pa=Object.assign({},...defaults.map(n=>n.a));
   const defaultRun=Object.assign({},...defaults.map(n=>child(n,'defRPr').a),child(p,'endParaRPr').a);
   const defaultFill=defaults.map(n=>at(n,'defRPr','solidFill')).filter(n=>n!==nil).pop();
   const fontRef=fontReference;
   const run=(n:X):SlideRun=>{
    const rp=child(n,'rPr'),a={...defaultRun,...rp.a};const latin=child(rp,'latin')!==nil?child(rp,'latin'):defaults.map(d=>at(d,'defRPr','latin')).filter(n=>n!==nil).pop()??nil;
    let font=latin.a.typeface??(fontRef.a.idx==='major'?t.major:t.minor);if(font.startsWith('+mj'))font=t.major;else if(font.startsWith('+mn'))font=t.minor;
    return {text:n.tag==='br'?'\n':plain(n),size:Math.max(1,num(a.sz,1800)/100*96/72)*num(child(child(body,'bodyPr'),'normAutofit').a.fontScale,100000)/100000,
     font,color:color(child(rp,'solidFill')!==nil?child(rp,'solidFill'):defaultFill??nil,t,'#000000'),bold:bool(a.b),italic:bool(a.i),underline:a.u!==undefined&&a.u!=='none',strike:a.strike!==undefined&&a.strike!=='noStrike',spacing:num(a.spc)/100*96/72,baseline:num(a.baseline)/1000,link:this.link(rp,part)};
   };
   const runs=p.children.filter(n=>['r','fld','br'].includes(n.tag)).map(run);
   if(!runs.length)runs.push(run(nil));
   const setting=(tag:string)=>defaults.map(n=>child(n,tag)).filter(n=>n!==nil).pop()??nil;
   const spacing=(n:X)=>child(n,'spcPts')!==nil?num(child(n,'spcPts').a.val)/100*96/72:0;
   const ln=setting('lnSpc');const bulletNode=defaults.flatMap(n=>n.children.filter(c=>['buNone','buChar','buAutoNum'].includes(c.tag))).pop()??nil;const bullet=bulletNode.tag==='buChar'?bulletNode.a.char:bulletNode.tag==='buAutoNum'?`${num(bulletNode.a.startAt,1)+index}.`:undefined;
   return {runs,align:pa.algn??'l',before:spacing(setting('spcBef')),after:spacing(setting('spcAft')),lineHeight:child(ln,'spcPct')!==nil?num(child(ln,'spcPct').a.val)/100000:child(ln,'spcPts')!==nil?-spacing(ln):1.15,margin:px(pa.marL),indent:px(pa.indent),bullet};
  });
  return {paragraphs,inset:[px(bodyPr.lIns,9.6),px(bodyPr.tIns,4.8),px(bodyPr.rIns,9.6),px(bodyPr.bIns,4.8)],anchor:bodyPr.anchor??'t',wrap:bodyPr.wrap!=='none',vertical:bodyPr.vert==='vert'||bodyPr.vert==='vert270'};
 }
 async nodesFor(part:Part,t:Theme,warnings:Set<string>,layout?:Part,master?:Part,decorative=false,depth=0,tree=at(part.root,'cSld','spTree')):Promise<SlideNode[]> {
  if(depth>30)throw new Error('Presentation groups are nested too deeply.');
  const result:SlideNode[]=[];
  for(const n of tree.children){
   if(!['sp','pic','cxnSp','grpSp','graphicFrame','AlternateContent'].includes(n.tag))continue;
   if(++this.nodes>30000)throw new Error('Presentation exceeds the 30,000 object preview budget.');
   if(n.tag==='AlternateContent') {warnings.add('Alternate content is not rendered.');continue;}
   if(decorative&&placeholder(n)!==nil)continue;
   const l=matchPlaceholder(n,layout),m=matchPlaceholder(l!==nil?l:n,master);
   const ownProps=child(n,'spPr'),inheritedProps=[child(l,'spPr'),child(m,'spPr')];
   const props:X={...ownProps,children:[...ownProps.children,...inheritedProps.flatMap(p=>p.children.filter(c=>!ownProps.children.some(o=>o.tag===c.tag)))]};
   const style=child(n,'style')!==nil?child(n,'style'):child(l,'style')!==nil?child(l,'style'):child(m,'style');
   let xf=child(props,'xfrm');if(xf===nil)xf=child(n,'xfrm');if(xf===nil)xf=at(n,'grpSpPr','xfrm');
   if(xf===nil)xf=at(l,'spPr','xfrm');if(xf===nil)xf=at(m,'spPr','xfrm');
   const node:SlideNode={kind:'shape',name:descendants(n,'cNvPr')[0]?.a.name??n.tag,...box(xf),link:this.link(child(n,n.tag==='pic'?'nvPicPr':'nvSpPr'),part)};
   if(n.tag==='grpSp'){
    node.kind='group';node.viewBox=[px(child(xf,'chOff').a.x),px(child(xf,'chOff').a.y),px(child(xf,'chExt').a.cx,node.width),px(child(xf,'chExt').a.cy,node.height)];
    node.children=await this.nodesFor(part,t,warnings,layout,master,false,depth+1,n);result.push(node);continue;
   }
   if(n.tag==='pic'){
    node.kind='image';node.image=await this.image(part,at(n,'blipFill','blip').a.embed);
    const crop=at(n,'blipFill','srcRect');node.crop=[num(crop.a.l)/100000,num(crop.a.t)/100000,num(crop.a.r)/100000,num(crop.a.b)/100000];
    node.opacity=num(at(n,'blipFill','blip','alphaModFix').a.amt,100000)/100000;
    if(!node.image){node.kind='unsupported';warnings.add('An image is missing, external, or uses an unsupported format (such as SVG/EMF/WMF).');}
    result.push(node);continue;
   }
   if(n.tag==='graphicFrame'){
    const data=at(n,'graphic','graphicData');const table=child(data,'tbl'),chart=child(data,'chart');
    if(table!==nil){warnings.add('Table theme styles and individual edge borders are approximated.');result.push(...this.table(table,node,t,part));continue;}
    if(chart!==nil){const r=part.rels.get(chart.a.id);if(r&&!r.external){const rendered=this.chart((await this.part(r.path)).root,node,t,warnings);if(rendered){result.push(rendered);continue;}}}
    node.kind='unsupported';node.name=chart!==nil?'Unsupported chart':'SmartArt, media or embedded object';warnings.add(`${node.name} shown as a placeholder.`);result.push(node);continue;
   }
   node.geometry=child(props,'prstGeom').a.prst??'rect';
   const fmt=at(t.root,'themeElements','fmtScheme');
   const themedFill=child(fmt,'fillStyleLst').children[num(child(style,'fillRef').a.idx)-1]??nil;
   const fillTheme={...t,colors:{...t.colors,phClr:color(child(style,'fillRef'),t)}};
   node.fill=fill(props,fillTheme,fill(themedFill,fillTheme));
   const line=child(props,'ln')!==nil?child(props,'ln'):child(fmt,'lnStyleLst').children[num(child(style,'lnRef').a.idx)-1]??nil;
   const strokeFill=fill(line,{...t,colors:{...t.colors,phClr:color(child(style,'lnRef'),t)}},'none');
   node.stroke=typeof strokeFill==='string'?strokeFill:'none';node.strokeWidth=px(line.a.w,1);node.dash=child(line,'prstDash').a.val!==undefined&&child(line,'prstDash').a.val!=='solid';
   node.head=!!child(line,'headEnd').a.type&&child(line,'headEnd').a.type!=='none';node.tail=!!child(line,'tailEnd').a.type&&child(line,'tailEnd').a.type!=='none';
   if(n.tag==='cxnSp')node.geometry='line';
   const custom=at(props,'custGeom','pathLst');if(custom!==nil){warnings.add('Custom shape geometry is approximated by its bounding box.');}
   const shadow=at(props,'effectLst','outerShdw');if(shadow!==nil){const direction=num(shadow.a.dir)/60000*Math.PI/180,dist=px(shadow.a.dist);node.shadow={color:color(shadow,t,'#777777'),blur:px(shadow.a.blurRad)/2,x:Math.cos(direction)*dist,y:Math.sin(direction)*dist};}
   const type=placeholder(n)===nil?'other':placeholder(n).a.type??'body';const base=child(child(master?.root,'txStyles'),type==='title'||type==='ctrTitle'?'titleStyle':type==='body'||type==='subTitle'?'bodyStyle':'otherStyle');
   node.text=this.text(child(n,'txBody'),[child(l,'txBody'),child(m,'txBody')],t,part,base,child(style,'fontRef'));
   if(node.text?.vertical)warnings.add('Vertical text is approximated.');
   const supported=['rect','roundRect','ellipse','line','triangle','rtTriangle','diamond','parallelogram','trapezoid','hexagon','pentagon','chevron','rightArrow','leftArrow','upArrow','downArrow','plus','star5'];
   if(!supported.includes(node.geometry))warnings.add(`Shape ${node.geometry} is approximated by a rectangle.`);
   if(child(props,'scene3d')!==nil||child(props,'sp3d')!==nil)warnings.add('3D effects are not rendered.');
   result.push(node);
  }
  return result;
 }
 table(table:X,frame:SlideNode,t:Theme,part:Part):SlideNode[] {
  const columns=children(child(table,'tblGrid'),'gridCol').map(c=>px(c.a.w));const rows=children(table,'tr');const nodes:SlideNode[]=[];let y=0;
  rows.forEach((row,rowIndex)=>{let x=0;const h=px(row.a.h);children(row,'tc').forEach((cell,colIndex)=>{
   const w=columns[colIndex]??0,cp=child(cell,'tcPr');
   if(!bool(cell.a.hMerge)&&!bool(cell.a.vMerge)){
    if(++this.nodes>30000)throw new Error('Presentation exceeds the 30,000 object preview budget.');
    const width=columns.slice(colIndex,colIndex+num(cell.a.gridSpan,1)).reduce((a,b)=>a+b,0),height=rows.slice(rowIndex,rowIndex+num(cell.a.rowSpan,1)).reduce((a,r)=>a+px(r.a.h),0);
    const text=this.text(child(cell,'txBody'),[],t,part);
    if(text){text.anchor=cp.a.anchor??text.anchor;text.inset=[px(cp.a.marL,9.6),px(cp.a.marT,4.8),px(cp.a.marR,9.6),px(cp.a.marB,4.8)];}
    nodes.push({kind:'shape',name:`Cell ${rowIndex+1}, ${colIndex+1}`,x,y,width:width||w,height:height||h,rotation:0,geometry:'rect',fill:fill(cp,t,'#ffffff'),stroke:'#b7b7b7',strokeWidth:0.6,text});
   }x+=w;
  });y+=h;});
  return [{...frame,kind:'group',viewBox:[0,0,columns.reduce((a,b)=>a+b,0),y],children:nodes}];
 }
 chart(root:X,frame:SlideNode,t:Theme,warnings:Set<string>):SlideNode|undefined {
  const plot=at(root,'chart','plotArea');const types=plot.children.filter(n=>n.tag.endsWith('Chart'));
  if(types.length!==1)return;
  const chart=types[0],type=chart.tag;if(!['barChart','lineChart','pieChart','doughnutChart'].includes(type))return;
  if(['stacked','percentStacked'].includes(child(chart,'grouping').a.val))return;
  const series=children(chart,'ser');if(series.length>32)return;const nodes:SlideNode[]=[];const W=frame.width,H=frame.height;
  const shape=(x:number,y:number,width:number,height:number,fill:string,geometry='rect',text?:string)=>{
   if(++this.nodes>30000)throw new Error('Presentation exceeds the 30,000 object preview budget.');
   const n:SlideNode={kind:'shape',name:text??'Chart mark',x,y,width,height,rotation:0,geometry,fill,stroke:'none'};
   if(text)n.text={paragraphs:[{runs:[{text,size:12,font:t.minor,color:'#333333'}],align:'ctr',before:0,after:0,lineHeight:1.15,margin:0,indent:0}],inset:[0,0,0,0],anchor:'ctr',wrap:true};nodes.push(n);return n;
  };
  const values=(n:X)=>descendants(n,'pt').sort((a,b)=>num(a.a.idx)-num(b.a.idx)).map(p=>child(p,'v').value);
  const data=series.map((s,i)=>({name:plain(child(s,'tx'))||descendants(child(s,'tx'),'v')[0]?.value||`Series ${i+1}`,values:values(child(s,'val')).map(v=>num(v)),labels:values(child(s,'cat')),color:color(at(s,'spPr','solidFill'),t,t.colors['accent'+(i%6+1)])}));
  if(!data.length||!data.some(d=>d.values.length)||data.some(d=>d.values.length>500)||data.reduce((sum,d)=>sum+d.values.length,0)>5000)return;
  warnings.add('Charts use cached values with simplified axes, labels and styling.');
  const title=descendants(at(root,'chart','title'),'t').map(n=>n.value).join(' ');if(title)shape(0,0,W,25,'none','rect',title);
  if(type==='pieChart'||type==='doughnutChart'){
   const vals=data[0].values,total=vals.reduce((a,b)=>a+Math.max(0,b),0);if(total<=0)return;
   const r=Math.max(1,Math.min(W-120,H-40)/2),cx=W/2-40,cy=H/2;let angle=-Math.PI/2;
   vals.forEach((v,i)=>{const end=angle+Math.max(0,v)/total*Math.PI*2;const x=cx+r*Math.cos(angle),y=cy+r*Math.sin(angle),ex=cx+r*Math.cos(end),ey=cy+r*Math.sin(end);const n=shape(0,0,W,H,t.colors['accent'+(i%6+1)]);n.path=v===total?`M ${cx-r} ${cy} a ${r} ${r} 0 1 0 ${r*2} 0 a ${r} ${r} 0 1 0 ${-r*2} 0`:`M ${cx} ${cy} L ${x} ${y} A ${r} ${r} 0 ${end-angle>Math.PI?1:0} 1 ${ex} ${ey} Z`;angle=end;
    shape(W-110,35+i*23,12,12,t.colors['accent'+(i%6+1)]);shape(W-95,30+i*23,90,22,'none','rect',data[0].labels[i]??String(i+1));
   });if(type==='doughnutChart')shape(cx-r*.5,cy-r*.5,r,r,'#ffffff','ellipse');
  }else{
   const flat=data.flatMap(d=>d.values),min=Math.min(0,...flat),max=Math.max(1,...flat),count=Math.max(...data.map(d=>d.values.length)),left=45,top=35,bottom=H-60,right=W-15;const range=max-min;
   const vertical=child(chart,'barDir').a.val!=='bar',mapY=(v:number)=>bottom-(v-min)/range*(bottom-top),mapX=(v:number)=>left+(v-min)/range*(right-left);
   for(let i=0;i<=4;i++){const value=min+range*i/4;shape(0,mapY(value)-8,left-5,16,'none','rect',Number(value.toPrecision(3)).toString());const line=shape(left,mapY(value),right-left,0,'none','line');line.stroke='#dddddd';line.strokeWidth=.5;}
   data.forEach((d,si)=>{let previous:[number,number]|undefined;d.values.forEach((v,i)=>{
    if(type==='lineChart'){const x=left+(i+.5)/count*(right-left),y=mapY(v);shape(x-2,y-2,4,4,d.color,'ellipse');if(previous){const line=shape(previous[0],previous[1],x-previous[0],y-previous[1],'none','line');line.stroke=d.color;line.strokeWidth=2;}previous=[x,y];}
    else if(vertical){const band=(right-left)/count,bar=band*.75/data.length;shape(left+i*band+band*.12+si*bar,Math.min(mapY(v),mapY(0)),bar,Math.abs(mapY(v)-mapY(0)),d.color);}
    else{const band=(bottom-top)/count,bar=band*.75/data.length;shape(Math.min(mapX(v),mapX(0)),top+i*band+band*.12+si*bar,Math.abs(mapX(v)-mapX(0)),bar,d.color);}
   });shape(left+si*100,H-22,12,12,d.color);shape(left+15+si*100,H-27,85,22,'none','rect',d.name);});
   data[0].labels.forEach((label,i)=>{if(vertical)shape(left+i/count*(right-left),bottom+3,(right-left)/count,22,'none','rect',label);});
  }
  return {...frame,kind:'group',viewBox:[0,0,W,H],children:nodes};
 }
 async render():Promise<Presentation> {
  let presentationPath='ppt/presentation.xml';
  if(this.zip.file('_rels/.rels')){const root=xml(Buffer.from(await this.read('_rels/.rels')).toString('utf8'));const main=children(root,'Relationship').find(n=>n.a.Type.endsWith('/officeDocument')&&n.a.TargetMode!=='External');if(main)presentationPath=posix.normalize(main.a.Target.replace(/^\//,''));}
  const presentation=await this.part(presentationPath);if(presentation.root.tag!=='presentation')throw new Error('This file is not an OOXML presentation. Encrypted or legacy PowerPoint files are unsupported.');
  this.defaultTextStyle=child(presentation.root,'defaultTextStyle');
  const size=child(presentation.root,'sldSz');const width=px(size.a.cx,960),height=px(size.a.cy,540);
  if(width<=0||height<=0||width>20000||height>20000)throw new Error('Invalid slide dimensions.');
  const ids=children(child(presentation.root,'sldIdLst'),'sldId');const slides:PresentationSlide[]=[];
  for(const [index,id] of ids.slice(0,300).entries()){
   const rel=presentation.rels.get(id.a.id);if(!rel||rel.external||rel.type!=='slide')throw new Error(`Missing relationship for slide ${index+1}.`);
   const part=await this.part(rel.path),layout=await this.related(part,'slideLayout'),master=layout&&await this.related(layout,'slideMaster'),themePart=master&&await this.related(master,'theme');
   const t=defaultTheme();t.root=themePart?.root;
   if(themePart){for(const c of at(themePart.root,'themeElements','clrScheme').children)t.colors[c.tag]=color(c,t);t.major=at(themePart.root,'themeElements','fontScheme','majorFont','latin').a.typeface??t.major;t.minor=at(themePart.root,'themeElements','fontScheme','minorFont','latin').a.typeface??t.minor;}
   Object.assign(t.map,child(master?.root,'clrMap').a,at(layout?.root,'clrMapOvr','overrideClrMapping').a,at(part.root,'clrMapOvr','overrideClrMapping').a);
   const warnings=new Set<string>();const nodes:SlideNode[]=[];
   for(const p of [master,layout,part])if(p&&descendants(p.root,'blipFill').some(n=>!descendants(p.root,'pic').some(pic=>descendants(pic,'blipFill').includes(n))))warnings.add('Picture fills are not rendered.');
   if([master,layout,part].some(p=>p&&descendants(p.root,'pattFill').length))warnings.add('Pattern fills are not rendered.');
   if(this.zip.file('ppt/vbaProject.bin'))warnings.add('Macros are ignored; this is a read-only preview.');
   if(ids.length>300)warnings.add('Preview limited to the first 300 slides.');
   if(child(presentation.root,'embeddedFontLst')!==nil)warnings.add('Embedded fonts are not loaded; installed fonts or substitutes are used.');
   if(child(part.root,'timing')!==nil||child(part.root,'transition')!==nil)warnings.add('Animations and transitions are shown as a static slide.');
   if(master&&part.root.a.showMasterSp!=='0'&&layout?.root.a.showMasterSp!=='0')nodes.push(...await this.nodesFor(master,t,warnings,undefined,undefined,true));
   if(layout)nodes.push(...await this.nodesFor(layout,t,warnings,undefined,master,true));
   nodes.push(...await this.nodesFor(part,t,warnings,layout,master));
   let bg:SlideFill='#ffffff';
   for(const p of [master,layout,part]){const b=at(p?.root,'cSld','bg');if(b!==nil){bg=fill(child(b,'bgPr'),t,color(child(b,'bgRef'),t,'#ffffff'));const ref=child(b,'bgRef'),idx=num(ref.a.idx)-1001;if(ref!==nil){const f=at(t.root,'themeElements','fmtScheme','bgFillStyleLst').children[idx];if(f)bg=fill(f,{...t,colors:{...t.colors,phClr:color(ref,t,'#ffffff')}},bg);}}}
   const note=await this.related(part,'notesSlide');const notes=note?descendants(note.root,'sp').filter(n=>!['sldImg','sldNum','dt','hdr','ftr'].includes(placeholder(n).a.type)).map(n=>plain(child(n,'txBody'))).join('\n'):'';
   const text=descendants(part.root,'txBody').map(plain).join('\n');
   const titleShape=children(at(part.root,'cSld','spTree'),'sp').find(n=>['title','ctrTitle'].includes(placeholder(n).a.type));
   slides.push({number:index+1,title:(titleShape?plain(child(titleShape,'txBody')):text.split('\n').find(Boolean))?.slice(0,160)??`Slide ${index+1}`,text:text.slice(0,100000),notes:notes.slice(0,100000),hidden:part.root.a.show==='0',background:bg,nodes,warnings:[...warnings]});
  }
  return {width,height,slides,images:this.images};
 }
}
export const pptxAdapter:Adapter={extensions:['.pptx','.ppsx','.pptm','.ppsm','.potx','.potm'],async parse(data,name){
 let zip:JSZip;try{zip=await JSZip.loadAsync(data);}catch{throw new Error('Unable to open presentation. Use an unencrypted OOXML PowerPoint file (.pptx); legacy .ppt files are unsupported.');}
 if(Object.keys(zip.files).length>10000)throw new Error('Presentation contains too many ZIP entries (limit: 10,000).');
 const presentation=await new DeckReader(zip).render();
 return {kind:'slides',title:name,format:name.split('.').pop()!.toUpperCase(),presentation};
}};
