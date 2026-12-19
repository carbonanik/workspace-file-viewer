import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {posix} from 'node:path';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import JSZip from 'jszip';
import {spreadsheetAdapter} from '../src/adapters/spreadsheets';
import {
  cellAddress,
  columnLabel,
  parseCellAddress,
  parseRangeAddress,
  sheetToCsv,
  sheetToJson,
} from '../src/core/spreadsheet';

const require=createRequire(__filename);

const context={maxRows:2,maxArchiveEntries:50};
const fullContext={maxRows:1500,maxArchiveEntries:2000};

test('renders CSV headers and multiline quoted fields while respecting the data row limit',async()=>{
  const data=new TextEncoder().encode('id,note\n001,"first, line\nsecond line"\n003,third\n004,fourth');
  const preview=await spreadsheetAdapter.parse(data,'sample.csv',context);
  const table=preview.tables?.[0];
  assert.equal(preview.kind,'table');
  assert.deepEqual(table?.columns,['id','note']);
  assert.deepEqual(table?.rows,[['001','first, line\nsecond line'],['003','third']]);
  assert.equal(table?.totalRows,3);
  assert.equal(table?.truncated,true);
});

test('renders TSV headers and values in the read-only delimited table',async()=>{
  const preview=await spreadsheetAdapter.parse(new TextEncoder().encode('left\tright\none\ttwo'),'sample.tsv',context);
  assert.equal(preview.format,'TSV');
  assert.deepEqual(preview.tables?.[0].columns,['left','right']);
  assert.deepEqual(preview.tables?.[0].rows,[['one','two']]);
  assert.equal(preview.tables?.[0].totalRows,1);
});

test('spreadsheet address, range, CSV and JSON helpers handle edge cases',()=>{
  assert.equal(columnLabel(0),'A');
  assert.equal(columnLabel(25),'Z');
  assert.equal(columnLabel(26),'AA');
  assert.equal(columnLabel(701),'ZZ');
  assert.equal(cellAddress(1,1),'B2');
  assert.deepEqual(parseCellAddress(' $AA$12 '),{r:11,c:26});
  assert.equal(parseCellAddress('invalid'),undefined);
  assert.deepEqual(parseRangeAddress('C4:A1'),{sr:0,sc:0,er:3,ec:2});

  const sampleSheet={
    name:'Sales',
    state:'visible' as const,
    showGridLines:true,
    frozenRows:0,
    frozenCols:0,
    rowCount:3,
    colCount:2,
    renderedRows:3,
    renderedCols:2,
    truncatedRows:false,
    truncatedCols:false,
    colWidths:[100,100],
    hiddenCols:[],
    rowHeights:{},
    hiddenRows:[],
    merges:[],
    styles:[],
    cells:[
      {r:0,c:0,v:'Item',raw:'Item',t:'string' as const},
      {r:0,c:1,v:'Item',raw:'Item',t:'string' as const},
      {r:1,c:0,v:'Widget, "A"',raw:'Widget, "A"',t:'string' as const},
      {r:1,c:1,v:'$1,200.50',raw:1200.5,t:'number' as const},
    ],
  };
  assert.equal(sheetToCsv(sampleSheet),'Item,Item\r\n"Widget, ""A""","$1,200.50"');
  assert.deepEqual(JSON.parse(sheetToJson(sampleSheet)),[{Item:'Widget, "A"',Item_2:1200.5}]);
});

test('parses real XLSX, XLS and XLSM sample fixtures with exact coordinates, fills, widths and empty sheets',async()=>{
  const xlsxData=await readFile('test-file/internet-sample.xlsx');
  const xlsxPreview=await spreadsheetAdapter.parse(xlsxData,'internet-sample.xlsx',fullContext);
  assert.equal(xlsxPreview.kind,'spreadsheet');
  assert.equal(xlsxPreview.format,'XLSX');
  assert.equal(xlsxPreview.workbook?.sheets.length,1);
  const s1=xlsxPreview.workbook!.sheets[0];
  assert.equal(s1.name,'Sheet1');
  assert.equal(s1.rowCount,7);
  assert.equal(s1.colCount,2);
  assert.equal(s1.cells.find(c=>c.r===0&&c.c===0)?.v,'delta');
  assert.equal(s1.cells.find(c=>c.r===0&&c.c===1)?.raw,0);
  assert.equal(s1.cells.find(c=>c.r===4&&c.c===1)?.raw,9);

  const xlsData=await readFile('test-file/internet-sample.xls');
  const xlsPreview=await spreadsheetAdapter.parse(xlsData,'internet-sample.xls',fullContext);
  assert.equal(xlsPreview.kind,'spreadsheet');
  assert.equal(xlsPreview.format,'XLS');
  assert.equal(xlsPreview.workbook?.sheets.length,3);
  const xlsS1=xlsPreview.workbook!.sheets[0];
  // B2 starts at (r=1, c=1) — row 0 and col 0 are preserved!
  const b2=xlsS1.cells.find(c=>c.r===1&&c.c===1);
  assert.equal(b2?.v,'Employee Info');
  assert.ok(b2?.s!==undefined);
  assert.equal(xlsS1.styles[b2!.s!].bgColor,'#FFFF00');
  assert.ok(xlsS1.colWidths[1]>100);
  assert.equal(xlsPreview.workbook!.sheets[1].rowCount,0);
  assert.equal(xlsPreview.workbook!.sheets[2].rowCount,0);

  const xlsmData=await readFile('test-file/internet-sample.xlsm');
  const xlsmPreview=await spreadsheetAdapter.parse(xlsmData,'internet-sample.xlsm',fullContext);
  assert.equal(xlsmPreview.kind,'spreadsheet');
  assert.equal(xlsmPreview.format,'XLSM');
  assert.equal(xlsmPreview.workbook?.hasMacros,true);
  assert.match(xlsmPreview.notice??'',/Macros are disabled/i);
  assert.deepEqual(xlsmPreview.workbook?.sheets.map(s=>s.name),['SheetA','SheetB','SheetC']);
});

async function makeReportWorkbookBytes():Promise<Uint8Array>{
  const zip=new JSZip();
  zip.file('[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/></Types>`);
  zip.file('_rels/.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Internal" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  zip.file('xl/sharedStrings.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7"><si><t>Quarterly Report</t></si><si><t>Item</t></si><si><t>Amount</t></si><si><t>Extra</t></si><si><t>Docs</t></si><si><t>Unsafe</t></si><si><r><rPr><b/></rPr><t xml:space="preserve">Bold </t></r><r><t>Plain</t></r></si></sst>`);
  zip.file('xl/styles.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="$#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.4"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/></border><border><left/><right style="medium"><color rgb="FF1F4E78"/></right><top/><bottom/></border></borders><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="middle"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  zip.file('xl/comments1.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>Author</author></authors><commentList><comment ref="B3" authorId="0"><text><t>Verified Q1 figure</t></text></comment></commentList></comments>`);
  zip.file('xl/worksheets/_rels/sheet1.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/docs" TargetMode="External"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/></Relationships>`);
  zip.file('xl/worksheets/sheet1.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><tabColor rgb="FF1F4E78"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="22" customWidth="1"/><col min="3" max="3" width="12" hidden="1"/></cols><sheetData><row r="1" ht="30" customHeight="1"><c r="A1" t="s" s="1"><v>0</v></c><c r="C1" s="2"/></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row><row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" s="3"><v>12345.67</v></c></row><row r="4"><c r="A4" t="s"><v>5</v></c><c r="B4" s="3"><f>B3*1.1</f><v>13580.237</v></c></row><row r="5"><c r="A5" t="d" s="4"><v>2026-03-15T00:00:00.000Z</v></c><c r="B5" t="e"><v>#DIV/0!</v></c></row><row r="6" hidden="1"><c r="A6" t="s"><v>6</v></c><c r="B6" t="b"><v>1</v></c><c r="C6" t="inlineStr"><is><t>Inline</t></is></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells><hyperlinks><hyperlink ref="A3" r:id="rId1"/><hyperlink ref="A4" r:id="rId2"/></hyperlinks></worksheet>`);
  zip.file('xl/worksheets/sheet2.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>secret</t></is></c></row></sheetData></worksheet>`);
  return zip.generateAsync({type:'uint8array'});
}

async function makeSimpleWorkbookBytes(value:string):Promise<Uint8Array>{
  const zip=new JSZip();
  zip.file('_rels/.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  zip.file('xl/worksheets/sheet1.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${value}</t></is></c></row></sheetData></worksheet>`);
  return zip.generateAsync({type:'uint8array'});
}

test('extracts merges, theme tint colors, number formats, formulas, links, notes, frozen panes and hidden state',async()=>{
  const bytes=await makeReportWorkbookBytes();
  const preview=await spreadsheetAdapter.parse(bytes,'report.xlsx',fullContext);
  assert.equal(preview.kind,'spreadsheet');
  assert.equal(preview.workbook?.sheets.length,2);

  const summary=preview.workbook!.sheets[0];
  assert.equal(summary.frozenRows,2);
  assert.equal(summary.frozenCols,1);
  assert.equal(summary.showGridLines,false);
  assert.equal(summary.tabColor,'#1F4E78');
  assert.deepEqual(summary.hiddenCols,[2]);
  assert.deepEqual(summary.hiddenRows,[5]);
  assert.equal(summary.rowHeights[0],40);
  assert.deepEqual(summary.merges,[{sr:0,sc:0,er:0,ec:2}]);

  const a1=summary.cells.find(c=>c.r===0&&c.c===0)!;
  assert.equal(a1.v,'Quarterly Report');
  const a1Style=summary.styles[a1.s!];
  assert.equal(a1Style.bgColor,'#95B3D7');
  assert.equal(a1Style.color,'#FFFFFF');
  assert.equal(a1Style.bold,true);
  assert.equal(a1Style.hAlign,'center');
  assert.equal(a1Style.borderRight?.style,'medium');

  const a3=summary.cells.find(c=>c.r===2&&c.c===0)!;
  assert.equal(a3.link,'https://example.com/docs');

  const a4=summary.cells.find(c=>c.r===3&&c.c===0)!;
  assert.equal(a4.link,undefined);

  const b3=summary.cells.find(c=>c.r===2&&c.c===1)!;
  assert.equal(b3.v,'$12,345.67');
  assert.equal(b3.raw,12345.67);
  assert.equal(b3.note,'Verified Q1 figure');

  const b4=summary.cells.find(c=>c.r===3&&c.c===1)!;
  assert.equal(b4.f,'B3*1.1');
  assert.equal(b4.v,'$13,580.24');
  assert.equal(b4.t,'number');

  const a5=summary.cells.find(c=>c.r===4&&c.c===0)!;
  assert.equal(a5.t,'date');
  assert.equal(a5.v,'2026-03-15');

  const b5=summary.cells.find(c=>c.r===4&&c.c===1)!;
  assert.equal(b5.t,'error');
  assert.equal(b5.v,'#DIV/0!');

  const a6=summary.cells.find(c=>c.r===5&&c.c===0)!;
  assert.equal(a6.v,'Bold Plain');

  const b6=summary.cells.find(c=>c.r===5&&c.c===1)!;
  assert.equal(b6.t,'boolean');
  assert.equal(b6.v,'TRUE');

  const c6=summary.cells.find(c=>c.r===5&&c.c===2)!;
  assert.equal(c6.v,'Inline');

  assert.equal(preview.workbook!.sheets[1].state,'hidden');

  // Verify maxRows truncation flag.
  const capped=await spreadsheetAdapter.parse(bytes,'report.xlsx',{maxRows:3,maxArchiveEntries:50});
  assert.equal(capped.workbook!.sheets[0].renderedRows,3);
  assert.equal(capped.workbook!.sheets[0].truncatedRows,true);
});

test('rejects empty, corrupted, and encrypted-looking spreadsheet files clearly',async()=>{
  await assert.rejects(spreadsheetAdapter.parse(new Uint8Array(),'empty.xlsx',fullContext),/empty/i);
  await assert.rejects(spreadsheetAdapter.parse(new TextEncoder().encode('not a workbook'),'bad.xlsx',fullContext),/Cannot open XLSX/);
  const ole2=new Uint8Array([0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1,0,0]);
  await assert.rejects(spreadsheetAdapter.parse(ole2,'encrypted.xlsx',fullContext),/Encrypted|password/i);
});

test('extension host handles spreadsheet links, clipboard, safe CSV/JSON export, and disk reload',async()=>{
  const result=await build({entryPoints:['src/extension.ts'],bundle:true,platform:'node',format:'cjs',write:false,external:['vscode']});
  let fileBytes:Uint8Array=await makeSimpleWorkbookBytes('hello');

  let provider:any;
  let receive:(message:unknown)=>Promise<void>=async()=>{};
  let changeCb:((uri:any)=>void)|undefined;
  let watcherDisposed=false;
  const sent:any[]=[];
  const opened:string[]=[];
  const copied:string[]=[];
  const writes:any[]=[];
  let saveTarget:any;
  const uri=(path:string)=>({path,fsPath:path,toString:()=>`file://${path}`});
  const sourceUri=uri('/workspace/budget.xlsx');

  const vscode={
    env:{
      openExternal:async(u:any)=>{opened.push(u.path);return true;},
      clipboard:{writeText:async(text:string)=>{copied.push(text);}},
    },
    Uri:{parse:(v:string)=>uri(v),joinPath:(base:{path:string},...parts:string[])=>uri(posix.join(base.path,...parts))},
    RelativePattern:class {constructor(public base:any,public pattern:string){}},
    workspace:{
      createFileSystemWatcher:()=>({
        dispose(){watcherDisposed=true;},
        onDidChange:(cb:any)=>{changeCb=cb;return {dispose(){}};},
        onDidCreate:()=>({dispose(){}}),
        onDidDelete:()=>({dispose(){}}),
      }),
      onDidChangeConfiguration:()=>({dispose(){}}),
      fs:{
        stat:async()=>({size:fileBytes.length}),
        readFile:async()=>fileBytes,
        writeFile:async(...args:any[])=>{writes.push(args);},
      },
      getConfiguration:()=>({get:(_k:string,fallback:unknown)=>fallback}),
    },
    window:{
      registerCustomEditorProvider:(_v:string,p:any)=>{provider=p;return {dispose(){}};},
      showSaveDialog:async()=>saveTarget,
      showOpenDialog:async()=>undefined,
      showErrorMessage:()=>{},
    },
    commands:{registerCommand:()=>({dispose(){}}),executeCommand:async()=>{}},
  };

  const mod={exports:{} as any};
  runInNewContext(result.outputFiles[0].text,{
    module:mod,
    exports:mod.exports,
    require:(id:string)=>id==='vscode'?vscode:id==='./spreadsheets.js'?{spreadsheetAdapter}:require(id),
    __dirname:'/extension/dist',
    global:globalThis,Buffer,TextDecoder,TextEncoder,console,process,setTimeout,clearTimeout,setImmediate,clearImmediate,
  });
  mod.exports.activate({extensionUri:{...uri('/extension'),fsPath:process.cwd()},subscriptions:[]});

  const disposals:(()=>void)[]=[];
  const panel={
    webview:{
      options:{},
      html:'',
      cspSource:'https://webview.example',
      asWebviewUri:(r:{path:string})=>`https://webview.example${r.path}`,
      postMessage:async(m:any)=>{sent.push(m);return true;},
      onDidReceiveMessage:(cb:typeof receive)=>{receive=cb;return {dispose(){}};},
    },
    onDidDispose:(cb:()=>void)=>disposals.push(cb),
  };

  const doc=provider.openCustomDocument(sourceUri);
  await provider.resolveCustomEditor(doc,panel);
  await receive({type:'ready'});
  assert.equal(sent.at(-1)?.type,'preview',JSON.stringify(sent.at(-1)));
  assert.equal(sent.at(-1)?.preview.kind,'spreadsheet');

  // Safe vs unsafe links
  await receive({type:'sheetLink',url:'https://example.com/ok'});
  await receive({type:'sheetLink',url:'javascript:alert(1)'});
  assert.deepEqual(opened,['https://example.com/ok']);

  // Clipboard copy
  await receive({type:'sheetCopy',text:'A\tB'});
  assert.deepEqual(copied,['A\tB']);
  assert.equal(sent.at(-1)?.type,'sheetNotice');

  // Export blocks overwriting source and writes chosen target
  saveTarget=sourceUri;
  await receive({type:'sheetExport',format:'csv',sheetName:'Data',content:'hello'});
  assert.equal(writes.length,0);
  assert.equal(sent.at(-1)?.error,true);

  saveTarget=uri('/workspace/budget-Data.csv');
  await receive({type:'sheetExport',format:'csv',sheetName:'Data',content:'hello'});
  assert.equal(writes.length,1);
  assert.equal(writes[0][0].path,'/workspace/budget-Data.csv');
  assert.equal(Buffer.from(writes[0][1]).toString('utf8'),'hello');

  // File change triggers debounced reload
  fileBytes=await makeSimpleWorkbookBytes('updated');
  const beforeCount=sent.length;
  changeCb?.(sourceUri);
  await new Promise(r=>setTimeout(r,260));
  assert.ok(sent.length>beforeCount);
  assert.equal(sent.at(-1)?.preview.workbook.sheets[0].cells[0].v,'updated');

  disposals.forEach(fn=>fn());
  assert.equal(watcherDisposed,true);
});
