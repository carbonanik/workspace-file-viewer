import JSZip from 'jszip';
import {checkZipDeclaredBudget,readZipEntryBounded} from '../core/zipBudget';

const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WP='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const PAGE_TOKEN='\uE000WORKSPACE_VIEWER_PAGE\uE001';
export const PAGES_TOKEN='\uE000WORKSPACE_VIEWER_PAGES\uE001';
export interface DocxHeading {id:string;text:string;level:number;}
export interface DocxComment {id:string;author:string;date:string;text:string;}
export interface PreparedDocx {bytes:Uint8Array;headings:DocxHeading[];comments:DocxComment[];images:string[];properties:{label:string;value:string}[];changes:number;}
const children=(node:Element|undefined,name:string):Element[]=>node?Array.from(node.children).filter(e=>e.namespaceURI===W&&e.localName===name):[];
const child=(node:Element|undefined,name:string)=>children(node,name)[0];
const value=(node:Element|undefined,name='val')=>node?.getAttributeNS(W,name)??'';
const elements=(node:XMLDocument|Element,name:string)=>Array.from(node.getElementsByTagNameNS(W,name));
const plain=(node:Element)=>elements(node,'t').map(t=>t.textContent??'').join('');
function parseXml(text:string):XMLDocument {
 const xml=new DOMParser().parseFromString(text,'application/xml');
 if(xml.getElementsByTagName('parsererror').length)throw new Error('This DOCX contains invalid XML.');
 return xml;
}
function mergeProperties(target:Element,base:Element|undefined){
 if(!base)return;
 for(const prop of Array.from(base.children)){
  const own=Array.from(target.children).find(e=>e.localName===prop.localName&&e.namespaceURI===prop.namespaceURI);
  if(!own)target.append(prop.cloneNode(true));
  else for(const attr of Array.from(prop.attributes))if(!own.hasAttributeNS(attr.namespaceURI,attr.localName))own.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
 }
}
function normalizeStyles(xml:XMLDocument){
 const styles=elements(xml,'style');
 const defaultStyle=styles.find(s=>value(s,'type')==='paragraph'&&['1','true','on'].includes(value(s,'default')));
 const defaults=elements(xml,'rPrDefault')[0];
 // docx-preview applies run defaults to spans, where they incorrectly outrank
 // inherited paragraph typography. Put them on the default paragraph instead.
 if(defaultStyle&&defaults){
  let props=child(defaultStyle,'rPr');
  if(!props){props=xml.createElementNS(W,'w:rPr');defaultStyle.append(props);}
  mergeProperties(props,child(defaults,'rPr'));defaults.replaceChildren();
 }
 for(const style of styles){
  // Linked character styles are alternatives for text selected in Word;
  // they must not override the paragraph's explicitly configured properties.
  for(const link of children(style,'link'))link.remove();
 }
 // The renderer resolves base styles in source order; OOXML does not require
 // that order. Sort them so multi-level inheritance works deterministically.
 const byId=new Map(styles.map(s=>[value(s,'styleId'),s]));const seen=new Set<Element>();const visiting=new Set<Element>();
 const visit=(s:Element)=>{if(seen.has(s)||visiting.has(s))return;visiting.add(s);const base=byId.get(value(child(s,'basedOn')));if(base)visit(base);visiting.delete(s);seen.add(s);xml.documentElement.append(s);};
 styles.forEach(visit);
}
function normalizeFonts(xml:XMLDocument){
 for(const fonts of elements(xml,'rFonts')){
  for(const [explicit,theme] of [['ascii','asciiTheme'],['hAnsi','hAnsiTheme'],['eastAsia','eastAsiaTheme'],['cs','cstheme']])if(value(fonts,explicit))fonts.removeAttributeNS(W,theme);
 }
}
function normalizeBullets(xml:XMLDocument){
 for(const level of elements(xml,'lvl')){
  if(value(child(level,'numFmt'))!=='bullet')continue;
  const text=child(level,'lvlText');if(!text||!/[\uE000-\uF8FF]/u.test(value(text)))continue;
  text.setAttributeNS(W,'w:val','•');
  const fonts=child(child(level,'rPr'),'rFonts');
  if(fonts){fonts.setAttributeNS(W,'w:ascii','Arial');fonts.setAttributeNS(W,'w:hAnsi','Arial');}
 }
}
function fieldToken(instruction:string){
 const name=instruction.trim().split(/\s+/)[0]?.toUpperCase();
 return name==='PAGE'?PAGE_TOKEN:name==='NUMPAGES'?PAGES_TOKEN:undefined;
}
function normalizeFields(xml:XMLDocument){
 for(const field of elements(xml,'fldSimple')){
  const token=fieldToken(value(field,'instr'));if(!token)continue;
  const run=xml.createElementNS(W,'w:r'),text=xml.createElementNS(W,'w:t');text.textContent=token;run.append(text);field.replaceWith(run);
 }
 // Handle the common begin/instruction/separate/cached-result/end form too.
 for(const paragraph of elements(xml,'p')){
  let group:Element[]=[];let instruction='';let depth=0;
  for(const run of Array.from(paragraph.children)){
   const chars=elements(run,'fldChar');
   if(chars.some(c=>value(c,'fldCharType')==='begin')){if(depth===0){group=[];instruction='';}depth++;}
   if(depth){group.push(run);instruction+=elements(run,'instrText').map(e=>e.textContent??'').join('');}
   if(chars.some(c=>value(c,'fldCharType')==='end')&&depth){depth--;if(depth===0){const token=fieldToken(instruction);if(token){const replacement=xml.createElementNS(W,'w:r'),text=xml.createElementNS(W,'w:t');text.textContent=token;replacement.append(text);group[0].before(replacement);group.forEach(e=>e.remove());}}}
  }
 }
}
/** Normalize a temporary package only. The source file is never rewritten. */
export async function prepareDocx(data:Uint8Array):Promise<PreparedDocx>{
 let zip:JSZip;
 try{zip=await JSZip.loadAsync(data);}catch{throw new Error('Cannot open this DOCX. It may be damaged, encrypted, or not a DOCX file.');}
 if(!zip.file('word/document.xml'))throw new Error('This file does not contain a Word document.');
 checkZipDeclaredBudget(zip,{label:'Document'});
 const budget={expanded:0};
 const decoder=new TextDecoder('utf-8');
 const readXmlText=async(path:string,limit=16*1024*1024)=>{
  const bytes=await readZipEntryBounded(zip.file(path)!,budget,{maxPartBytes:limit,label:'Document'});
  return decoder.decode(bytes);
 };
 const result:PreparedDocx={bytes:data,headings:[],comments:[],images:[],properties:[],changes:0};
 const xmlFiles=new Map<string,XMLDocument>();
 const paths=Object.keys(zip.files).filter(path=>/^word\/(document|styles|numbering|header\d*|footer\d*|comments|footnotes|endnotes)\.xml$/.test(path)||path==='docProps/core.xml');
 for(const path of paths){const text=await readXmlText(path);xmlFiles.set(path,parseXml(text));}
 const styles=xmlFiles.get('word/styles.xml');
 const outlineLevels=new Map<string,number>();
 if(styles){
  const byId=new Map(elements(styles,'style').map(s=>[value(s,'styleId'),s]));
  const level=(id:string,seen=new Set<string>()):number=>{if(seen.has(id))return 9;seen.add(id);const s=byId.get(id);const outline=child(child(s,'pPr'),'outlineLvl');return outline?Number(value(outline)):byId.has(value(child(s,'basedOn')))?level(value(child(s,'basedOn')),seen):9;};
  byId.forEach((_,id)=>outlineLevels.set(id,level(id)));normalizeStyles(styles);
 }
 for(const [path,xml] of xmlFiles){
  normalizeFonts(xml);normalizeFields(xml);
  if(path==='word/numbering.xml')normalizeBullets(xml);
  if(path==='word/document.xml'){
   const existing=new Set(elements(xml,'bookmarkStart').map(e=>value(e,'name')));
   for(const p of elements(xml,'p')){
    const props=child(p,'pPr');const explicit=child(props,'outlineLvl');const level=explicit?Number(value(explicit)):outlineLevels.get(value(child(props,'pStyle')))??9;
    const text=plain(p).trim();
    if(level<9&&text){let id=`__workspace_viewer_heading_${result.headings.length}`;while(existing.has(id))id+='_';existing.add(id);
     const mark=xml.createElementNS(W,'w:bookmarkStart');mark.setAttributeNS(W,'w:name',id);mark.setAttributeNS(W,'w:id',String(100000+result.headings.length));p.insertBefore(mark,props?.nextSibling??p.firstChild);
     result.headings.push({id,text,level:level+1});
    }
   }
   result.images=Array.from(xml.getElementsByTagNameNS(WP,'docPr')).map(e=>e.getAttribute('descr')||e.getAttribute('title')||'');
   result.changes=elements(xml,'ins').length+elements(xml,'del').length;
  }
  if(path==='word/comments.xml')for(const comment of elements(xml,'comment'))result.comments.push({id:value(comment,'id'),author:value(comment,'author'),date:value(comment,'date'),text:elements(comment,'p').map(plain).join('\n')});
  if(path==='docProps/core.xml')for(const [name,label] of [['title','Title'],['subject','Subject'],['creator','Author'],['description','Description'],['created','Created'],['modified','Modified']]){
   const node=Array.from(xml.documentElement.children).find(e=>e.localName===name);if(node?.textContent)result.properties.push({label,value:node.textContent});
  }
  zip.file(path,new XMLSerializer().serializeToString(xml));
 }
 // Block external media and unsafe relationship schemes. Approved hyperlinks
 // are intercepted by the viewer and opened through VS Code's host API.
 for(const path of Object.keys(zip.files).filter(p=>p.endsWith('.rels'))){
  const xml=parseXml(await readXmlText(path));
  for(const rel of Array.from(xml.documentElement.children))if(rel.getAttribute('TargetMode')==='External'){
   if(!rel.getAttribute('Type')?.endsWith('/hyperlink')||! /^(https?:\/\/|mailto:)/i.test(rel.getAttribute('Target')??''))rel.setAttribute('Target','');
  }
  zip.file(path,new XMLSerializer().serializeToString(xml));
 }
 result.bytes=await zip.generateAsync({type:'uint8array',compression:'STORE'});return result;
}
