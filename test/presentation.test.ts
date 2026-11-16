import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {pptxAdapter} from '../src/adapters/presentations';
import {createRegistry} from '../src/adapters';
const ns='xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const relationships=(entries:[string,string,string,string?][])=>`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(([id,type,path,mode])=>`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${path}"${mode?` TargetMode="${mode}"`:''}/>`).join('')}</Relationships>`;
const shape=(text:string,extra='',props='<a:xfrm><a:off x="95250" y="190500"/><a:ext cx="1905000" cy="952500"/></a:xfrm>')=>`<p:sp><p:nvSpPr><p:cNvPr id="1" name="Example"/><p:nvPr>${extra}</p:nvPr></p:nvSpPr><p:spPr>${props}<a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2400"/><a:t>${text}</a:t></a:r><a:br/><a:r><a:rPr sz="1200" b="1"/><a:t>Second run</a:t></a:r></a:p></p:txBody></p:sp>`;
const slide=(objects:string)=>`<p:sld ${ns}><p:cSld><p:spTree>${objects}</p:spTree></p:cSld></p:sld>`;
async function fixture(){
 const zip=new JSZip();
 zip.file('ppt/presentation.xml',`<p:presentation ${ns}><p:sldIdLst><p:sldId id="10" r:id="b"/><p:sldId id="11" r:id="a"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`);
 zip.file('ppt/_rels/presentation.xml.rels',relationships([['a','slide','slides/slide1.xml'],['b','slide','slides/slide9.xml']]));
 zip.file('ppt/slides/slide9.xml',slide(shape('First &amp; &lt;script&gt;')));
 zip.file('ppt/slides/slide1.xml',slide(shape('Second')));
 return zip;
}
async function parse(zip:JSZip){return (await pptxAdapter.parse(await zip.generateAsync({type:'uint8array'}),'test.pptx',{maxRows:100,maxArchiveEntries:100})).presentation!;}
test('uses presentation relationships for slide order, converts EMUs, preserves runs and escaped text',async()=>{
 const p=await parse(await fixture());assert.equal(p.width,960);assert.equal(p.height,540);assert.equal(p.slides.length,2);
 assert.match(p.slides[0].text,/First & <script>/);assert.match(p.slides[1].text,/Second/);
 const n=p.slides[0].nodes[0];assert.equal(n.x,10);assert.equal(n.y,20);assert.equal(n.width,200);assert.equal(n.text?.paragraphs[0].runs[0].size,32);assert.equal(n.text?.paragraphs[0].runs[1].text,'\n');assert.equal(n.text?.paragraphs[0].runs[2].bold,true);
});
test('inherits placeholder bounds and fonts, resolves master theme, backgrounds and decoration, extracts notes',async()=>{
 const z=await fixture();z.file('ppt/slides/slide9.xml',slide(shape('Title','<p:ph type="title"/>','')));
 z.file('ppt/slides/_rels/slide9.xml.rels',relationships([['layout','slideLayout','../slideLayouts/layout.xml'],['notes','notesSlide','../notesSlides/notes.xml']]));
 z.file('ppt/slideLayouts/layout.xml',`<p:sldLayout ${ns}><p:cSld><p:spTree>${shape('Not slide text','<p:ph type="title"/>')}</p:spTree></p:cSld></p:sldLayout>`);
 z.file('ppt/slideLayouts/_rels/layout.xml.rels',relationships([['master','slideMaster','../slideMasters/master.xml']]));
 z.file('ppt/slideMasters/master.xml',`<p:sldMaster ${ns}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:bgPr></p:bg><p:spTree>${shape('Master footer')}</p:spTree></p:cSld></p:sldMaster>`);
 z.file('ppt/slideMasters/_rels/master.xml.rels',relationships([['theme','theme','../theme/theme.xml']]));
 z.file('ppt/theme/theme.xml',`<a:theme ${ns}><a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="AABBCC"/></a:accent1></a:clrScheme><a:fontScheme><a:minorFont><a:latin typeface="Test Sans"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`);
 z.file('ppt/notesSlides/notes.xml',`<p:notes ${ns}><p:cSld><p:spTree>${shape('Presenter notes','<p:ph type="body"/>')}${shape('999','<p:ph type="sldNum"/>')}</p:spTree></p:cSld></p:notes>`);
 const p=await parse(z),s=p.slides[0];assert.equal(s.background,'#112233');assert.equal(s.nodes.length,2);assert.match(s.nodes[0].text!.paragraphs[0].runs[0].text,/Master footer/);
 assert.equal(s.nodes[1].x,10);assert.equal(s.nodes[1].fill,'#aabbcc');assert.equal(s.nodes[1].text!.paragraphs[0].runs[0].font,'Test Sans');assert.match(s.notes,/Presenter notes/);assert.doesNotMatch(s.notes,/999/);assert.doesNotMatch(s.text,/Not slide text/);
});
test('embedded raster images are deduplicated and external images are not fetched',async()=>{
 const z=await fixture();const picture=(id:string)=>`<p:pic><p:nvPicPr><p:cNvPr name="Picture"/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:srcRect l="10000"/></p:blipFill><p:spPr><a:xfrm><a:ext cx="952500" cy="952500"/></a:xfrm></p:spPr></p:pic>`;
 z.file('ppt/slides/slide9.xml',slide(picture('img')+picture('img')+picture('remote')));
 z.file('ppt/slides/_rels/slide9.xml.rels',relationships([['img','image','../media/image.png'],['remote','image','https://example.com/image.png','External']]));
 z.file('ppt/media/image.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'));
 const p=await parse(z),nodes=p.slides[0].nodes;assert.equal(Object.keys(p.images).length,1);assert.equal(nodes[0].image,nodes[1].image);assert.equal(nodes[0].crop?.[0],.1);assert.equal(nodes[2].kind,'unsupported');assert.ok(p.slides[0].warnings.length);
});
test('malformed, missing, unsafe and encrypted-like inputs fail explicitly',async()=>{
 await assert.rejects(()=>pptxAdapter.parse(new Uint8Array([1,2,3]),'x.pptx',{maxRows:1,maxArchiveEntries:1}),/unencrypted/);
 let z=await fixture();z.file('ppt/slides/slide9.xml','<broken>');await assert.rejects(()=>parse(z),/Invalid presentation XML/);
 z=await fixture();z.remove('ppt/slides/slide9.xml');await assert.rejects(()=>parse(z),/Missing presentation part/);
 z=await fixture();z.file('ppt/_rels/presentation.xml.rels',relationships([['b','slide','../../outside.xml']]));await assert.rejects(()=>parse(z),/relationship path/);
 z=await fixture();z.file('ppt/slides/slide9.xml','<!DOCTYPE x [<!ENTITY test "oops">]><x/>');await assert.rejects(()=>parse(z),/type declarations/);
});
test('all six OOXML presentation extensions route case insensitively',()=>{
 const r=createRegistry();for(const ext of pptxAdapter.extensions)assert.ok(r.find('Deck'+ext.toUpperCase()));assert.equal(r.find('Deck.ppt'),undefined);
});
test('groups retain their child coordinate system and object stacking order',async()=>{
 const z=await fixture();z.file('ppt/slides/slide9.xml',slide(`<p:grpSp><p:grpSpPr><a:xfrm rot="5400000" flipH="1"><a:off x="95250" y="190500"/><a:ext cx="1905000" cy="952500"/><a:chOff x="9525" y="19050"/><a:chExt cx="952500" cy="476250"/></a:xfrm></p:grpSpPr>${shape('Back')}${shape('Front')}</p:grpSp>`));
 const n=(await parse(z)).slides[0].nodes[0];assert.equal(n.kind,'group');assert.deepEqual(n.viewBox,[1,2,100,50]);assert.equal(n.rotation,90);assert.equal(n.flipH,true);assert.equal(n.children![0].text!.paragraphs[0].runs[0].text,'Back');assert.equal(n.children![1].text!.paragraphs[0].runs[0].text,'Front');
});

test('tables preserve spans and chart series use cached values while unsupported charts stay visible',async()=>{
 const z=await fixture();const frame=(data:string)=>`<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="3810000" cy="1905000"/></p:xfrm><a:graphic><a:graphicData>${data}</a:graphicData></a:graphic></p:graphicFrame>`;
 const table=`<a:tbl><a:tblGrid><a:gridCol w="952500"/><a:gridCol w="952500"/></a:tblGrid><a:tr h="476250"><a:tc gridSpan="2"><a:txBody><a:bodyPr/><a:p><a:r><a:t>Merged</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc hMerge="1"><a:tcPr/></a:tc></a:tr></a:tbl>`;
 z.file('ppt/slides/slide9.xml',slide(frame(table)+frame('<c:chart xmlns:c="urn:c" r:id="chart"/>')+frame('<c:chart xmlns:c="urn:c" r:id="unsupported"/>')));
 z.file('ppt/slides/_rels/slide9.xml.rels',relationships([['chart','chart','../charts/chart.xml'],['unsupported','chart','../charts/unsupported.xml']]));
 z.file('ppt/charts/chart.xml',`<c:chartSpace xmlns:c="urn:c"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>42</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`);
 z.file('ppt/charts/unsupported.xml','<c:chartSpace xmlns:c="urn:c"><c:chart><c:plotArea><c:radarChart/></c:plotArea></c:chart></c:chartSpace>');
 const s=(await parse(z)).slides[0];assert.equal(s.nodes[0].children!.length,1);assert.equal(s.nodes[0].children![0].width,200);assert.equal(s.nodes[0].children![0].text!.paragraphs[0].runs[0].text,'Merged');assert.ok(s.nodes[1].children!.some(n=>n.fill==='#4472c4'&&n.height>0));assert.equal(s.nodes[2].kind,'unsupported');assert.ok(s.warnings.some(w=>w.includes('cached values')));
});
