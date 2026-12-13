import type {Adapter,Preview,ParseContext,TableData} from '../core/types';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import XLSX from 'xlsx';
function convertRows(name:string, data:unknown[][], limit:number):TableData {
  const cols=Math.max(0,...data.slice(0,limit+1).map(row=>row.length));
  const labels=Array.from({length:Math.min(cols,100)},(_,i)=>`Column ${i+1}`);
  return {name,columns:labels,rows:data.slice(0,limit).map(row=>labels.map((_,i)=>String(row[i]??'').slice(0,10000))),totalRows:data.length,truncated:data.length>limit || cols>100};
}
export const spreadsheetAdapter:Adapter={
 extensions:['.csv','.tsv','.xlsx','.xls','.xlsm'],
 async parse(data,name,ctx){
  const ext=name.toLowerCase().match(/\.[^.]+$/)?.[0];
  if(ext==='.csv'||ext==='.tsv'){
    const raw=new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/,'');
    const delimiter=ext==='.tsv'?'\t':'';
    const rows:string[][]=[];
    let totalRows=0;
    let errors=0;
    Papa.parse<string[]>(raw,{
      delimiter,
      skipEmptyLines:false,
      step(result){
        totalRows++;
        errors+=result.errors.length;
        if(rows.length<ctx.maxRows+1)rows.push(result.data);
      }
    });
    const sourceColumns=rows[0]??[];
    const dataRows=rows.slice(1);
    const table=convertRows('Data',dataRows,ctx.maxRows);
    const columnCount=Math.min(100,Math.max(sourceColumns.length,table.columns.length));
    table.columns=Array.from({length:columnCount},(_,i)=>sourceColumns[i]?.trim()||`Column ${i+1}`);
    table.rows=table.rows.map(row=>Array.from({length:columnCount},(_,i)=>row[i]??''));
    table.totalRows=Math.max(0,totalRows-1);
    table.truncated=table.totalRows>ctx.maxRows||sourceColumns.length>100||table.truncated;
    return {kind:'table',title:name,format:ext.slice(1).toUpperCase(),tables:[table],notice:errors?`Parser reported ${errors} issue(s).`:undefined};
  }
  if(ext==='.xls'){
    const wb=XLSX.read(data,{type:'array',bookVBA:false,cellFormula:false});
    return {kind:'table',title:name,format:'XLS',tables:wb.SheetNames.slice(0,30).map(sheet=>convertRows(sheet,XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet],{header:1,raw:false,defval:''}),ctx.maxRows)),notice:'Values only; formatting, formulas, and embedded objects are not reproduced.'};
  }
  const wb=new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(data) as never);
  const tables:TableData[]=[];
  wb.eachSheet((sheet)=>{
    if(tables.length>=30)return;
    const columns=Array.from({length:Math.min(sheet.columnCount,100)},(_,i)=>`Column ${i+1}`);
    const rows:string[][]=[];
    sheet.eachRow({includeEmpty:false},(row,rowNumber)=>{
      if(rowNumber>ctx.maxRows)return;
      rows.push(columns.map((_,i)=>{
        const c=row.getCell(i+1);
        if(c.text)return c.text.slice(0,10000);
        return String(c.value??'').slice(0,10000);
      }));
    });
    tables.push({name:sheet.name,columns,rows,totalRows:sheet.rowCount,truncated:sheet.rowCount>ctx.maxRows || sheet.columnCount>100});
  });
  return {kind:'table',title:name,format:ext==='.xlsm'?'XLSM':'XLSX',tables,notice:'Read-only values preview. Macros never run; advanced Excel layout/charts are not displayed.'};
 }
};
