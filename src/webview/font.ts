import type {Preview} from '../core/types';

let nextFont=0;
const sentence='The quick brown fox jumps over the lazy dog. 0123456789';
function element<K extends keyof HTMLElementTagNameMap>(tag:K,cls:string,text?:string){
 const node=document.createElement(tag);node.className=cls;if(text!==undefined)node.textContent=text;return node;
}

export function renderFont(body:HTMLElement,font:Preview['font']):()=>void{
 let disposed=false;
 let face:FontFace|undefined;
 const status=element('p','muted','Loading font…');status.setAttribute('role','status');body.append(status);
 const content=element('section','font-preview');content.hidden=true;body.append(content);
 const family=`WorkspacePreviewFont${++nextFont}`;
 const controls=element('div','font-controls');
 const sizeLabel=element('label','','Font size');
 const size=element('input','font-size');size.type='range';size.min='12';size.max='120';size.value='36';
 const sizeValue=element('output','','36 px');
 sizeLabel.append(size,sizeValue);controls.append(sizeLabel);
 const textLabel=element('label','font-text-label','Sample text');
 const sample=element('textarea','font-sample');sample.rows=4;sample.value=sentence;sample.spellcheck=false;
 sample.style.fontFamily=family;sample.style.fontSize='36px';
 textLabel.append(sample);
 size.oninput=()=>{sample.style.fontSize=`${size.value}px`;sizeValue.textContent=`${size.value} px`;};
 const characters=element('p','font-characters','ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789\n!@#$%^&*()_+-=[]{};:\'",.<>/?');
 characters.style.fontFamily=family;
 const specimens=element('div','font-specimens');
 for(const pixels of [12,18,24,36,48,60,72]){
  const row=element('div','font-specimen');
  const label=element('span','muted',`${pixels} px`);
  const text=element('p','font-specimen-text',sentence);text.style.fontFamily=family;text.style.fontSize=`${pixels}px`;
  row.append(label,text);specimens.append(row);
 }
 content.append(controls,textLabel,characters,specimens);
 // Loading from bytes keeps font access local and avoids widening resource roots.
 void (async()=>{
  try{
   if(!font?.base64)throw new Error('No font data was received.');
   const bytes=Uint8Array.from(atob(font.base64),char=>char.charCodeAt(0));
   face=new FontFace(family,bytes.buffer);
   await face.load();
   if(disposed)return;
   document.fonts.add(face);
   status.textContent='Type your own text below. Preview changes do not modify the font file.';
   content.hidden=false;
  }catch{
   if(disposed)return;
   status.className='error';status.setAttribute('role','alert');
   status.textContent='Unable to load this TrueType font. The file may be damaged or unsupported by the viewer.';
  }
 })();
 return ()=>{disposed=true;if(face)document.fonts.delete(face);};
}
