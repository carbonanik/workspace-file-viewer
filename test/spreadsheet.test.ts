import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {posix} from 'node:path';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import ExcelJS from 'exceljs';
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

test('extracts merges, theme tint colors, number formats, formulas, links, notes, frozen panes and hidden state',async()=>{
  const wb=new ExcelJS.Workbook();
  const ws=wb.addWorksheet('Summary',{
    views:[{state:'frozen',xSplit:1,ySplit:2,showGridLines:false}],
    properties:{tabColor:{argb:'FF1F4E78'}},
  });
  ws.getColumn(1).width=22;
  ws.getColumn(3).hidden=true;
  ws.getRow(1).height=30;
  ws.mergeCells('A1:C1');

  const title=ws.getCell('A1');
  title.value='Quarterly Report';
  title.font={bold:true,size:15,color:{argb:'FFFFFFFF'}};
  title.fill={type:'pattern',pattern:'solid',fgColor:{theme:4,tint:0.4} as unknown as Partial<ExcelJS.Color>};
  title.alignment={horizontal:'center',vertical:'middle'};
  ws.getCell('C1').border={right:{style:'medium',color:{argb:'FF1F4E78'}}};

  ws.getCell('A2').value='Item';
  ws.getCell('B2').value='Amount';
  ws.getCell('C2').value='Extra';
  ws.getCell('A3').value={text:'Docs',hyperlink:'https://example.com/docs'};
  ws.getCell('B3').value=12345.67;
  ws.getCell('B3').numFmt='$#,##0.00';
  ws.getCell('B3').note='Verified Q1 figure';
  ws.getCell('A4').value={text:'Unsafe',hyperlink:'javascript:alert(1)'};
  ws.getCell('B4').value={formula:'B3*1.1',result:13580.237};
  ws.getCell('B4').numFmt='$#,##0.00';
  ws.getCell('A5').value=new Date(Date.UTC(2026,2,15));
  ws.getCell('A5').numFmt='yyyy-mm-dd';
  ws.getCell('B5').value={error:'#DIV/0!'};
  ws.getCell('A6').value={richText:[{text:'Bold ',font:{bold:true}},{text:'Plain'}]};
  ws.getCell('B6').value=true;
  ws.getRow(6).hidden=true;

  const hiddenSheet=wb.addWorksheet('Internal',{state:'hidden'});
  hiddenSheet.getCell('A1').value='secret';

  const bytes=new Uint8Array(await wb.xlsx.writeBuffer());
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
  const wb=new ExcelJS.Workbook();
  wb.addWorksheet('Data').getCell('A1').value='hello';
  let fileBytes:Uint8Array=new Uint8Array(await wb.xlsx.writeBuffer());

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
  const wb2=new ExcelJS.Workbook();
  wb2.addWorksheet('Data').getCell('A1').value='updated';
  fileBytes=new Uint8Array(await wb2.xlsx.writeBuffer());
  const beforeCount=sent.length;
  changeCb?.(sourceUri);
  await new Promise(r=>setTimeout(r,260));
  assert.ok(sent.length>beforeCount);
  assert.equal(sent.at(-1)?.preview.workbook.sheets[0].cells[0].v,'updated');

  disposals.forEach(fn=>fn());
  assert.equal(watcherDisposed,true);
});
