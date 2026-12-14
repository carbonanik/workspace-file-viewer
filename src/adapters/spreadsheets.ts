import type {Adapter,Preview,ParseContext,TableData} from '../core/types';
import {
  MAX_SHEETS,
  MAX_SHEET_COLS,
  parseRangeAddress,
  type SheetBorderSide,
  type SheetBorderStyle,
  type SheetCell,
  type SheetCellStyle,
  type SheetCellType,
  type SheetMerge,
  type SheetView,
  type WorkbookPreview,
} from '../core/spreadsheet';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import XLSX from 'xlsx';
import {XMLParser} from 'fast-xml-parser';

const MAX_CELL_TEXT = 10000;
const DEFAULT_COL_WIDTH = 104;

// Standard ECMA-376 / Excel indexed colors (0..63).
const INDEXED_COLORS: readonly string[] = [
  '#000000','#FFFFFF','#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF',
  '#000000','#FFFFFF','#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF',
  '#800000','#008000','#000080','#808000','#800080','#008080','#C0C0C0','#808080',
  '#9999FF','#993366','#FFFFCC','#CCFFFF','#660066','#FF8080','#0066CC','#CCCCFF',
  '#000080','#FF00FF','#FFFF00','#00FFFF','#800080','#800000','#008080','#0000FF',
  '#00CCFF','#CCFFFF','#CCFFCC','#FFFF99','#99CCFF','#FF99CC','#CC99FF','#FFCC99',
  '#3366FF','#33CCCC','#99CC00','#FFCC00','#FF9900','#FF6600','#666699','#969696',
  '#003366','#339966','#003300','#333300','#993300','#993366','#333399','#333333',
];

const DEFAULT_THEME_COLORS: readonly string[] = [
  '#FFFFFF','#000000','#EEECE1','#1F497D','#4F81BD','#C0504D',
  '#9BBB59','#8064A2','#4BACC6','#F79646','#0000FF','#800080',
];

const SAFE_FONTS = /[^a-zA-Z0-9\s,'"-]/g;

function convertRows(name:string, data:unknown[][], limit:number):TableData {
  const cols=Math.max(0,...data.slice(0,limit+1).map(row=>row.length));
  const labels=Array.from({length:Math.min(cols,100)},(_,i)=>`Column ${i+1}`);
  return {name,columns:labels,rows:data.slice(0,limit).map(row=>labels.map((_,i)=>String(row[i]??'').slice(0,MAX_CELL_TEXT))),totalRows:data.length,truncated:data.length>limit || cols>100};
}

function clamp(n:number, min:number, max:number):number {
  return Math.max(min, Math.min(max, n));
}

function sanitizeUrl(url:unknown):string | undefined {
  if(typeof url!=='string')return undefined;
  const trimmed=url.trim();
  if(!trimmed || trimmed.length>=8192)return undefined;
  return /^(https?:\/\/|mailto:)/i.test(trimmed)?trimmed:undefined;
}

function sanitizeFontFamily(name:unknown):string | undefined {
  if(typeof name!=='string')return undefined;
  const clean=name.replace(SAFE_FONTS,'').trim();
  return clean?clean.slice(0,64):undefined;
}

function parseThemePalette(themeXml:unknown):string[] {
  const palette=[...DEFAULT_THEME_COLORS];
  if(typeof themeXml!=='string' || !themeXml.trim())return palette;
  try{
    const parser=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@_'});
    const doc=parser.parse(themeXml);
    const root=doc?.['a:theme']??doc?.theme;
    const elements=root?.['a:themeElements']??root?.themeElements;
    const scheme=elements?.['a:clrScheme']??elements?.clrScheme;
    if(!scheme || typeof scheme!=='object')return palette;
    const readTag=(tag:string):string | undefined=>{
      const node=scheme[`a:${tag}`]??scheme[tag];
      if(!node || typeof node!=='object')return undefined;
      const srgb=node['a:srgbClr']??node.srgbClr;
      const sys=node['a:sysClr']??node.sysClr;
      const raw=srgb?.['@_val']??sys?.['@_lastClr'];
      return typeof raw==='string' && /^[0-9a-fA-F]{6}$/.test(raw)?`#${raw.toUpperCase()}`:undefined;
    };
    const keys=['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'];
    keys.forEach((k,idx)=>{const hex=readTag(k);if(hex)palette[idx]=hex;});
  }catch{
    // Fall back to default Office theme palette if theme XML is malformed.
  }
  return palette;
}

function rgbToHsl(r:number, g:number, b:number):[number,number,number] {
  const rn=r/255, gn=g/255, bn=b/255;
  const max=Math.max(rn,gn,bn), min=Math.min(rn,gn,bn);
  const l=(max+min)/2;
  if(max===min)return [0,0,l];
  const d=max-min;
  const s=l>0.5?d/(2-max-min):d/(max+min);
  let h=0;
  if(max===rn)h=(gn-bn)/d+(gn<bn?6:0);
  else if(max===gn)h=(bn-rn)/d+2;
  else h=(rn-gn)/d+4;
  return [h/6,s,l];
}

function hueToRgb(p:number, q:number, t:number):number {
  let tn=t;
  if(tn<0)tn+=1;
  if(tn>1)tn-=1;
  if(tn<1/6)return p+(q-p)*6*tn;
  if(tn<1/2)return q;
  if(tn<2/3)return p+(q-p)*(2/3-tn)*6;
  return p;
}

function hslToRgb(h:number, s:number, l:number):[number,number,number] {
  if(s===0){const v=Math.round(l*255);return [v,v,v];}
  const q=l<0.5?l*(1+s):l+s-l*s;
  const p=2*l-q;
  return [
    Math.round(hueToRgb(p,q,h+1/3)*255),
    Math.round(hueToRgb(p,q,h)*255),
    Math.round(hueToRgb(p,q,h-1/3)*255),
  ];
}

function applyTint(hex:string, tint:number):string {
  if(!tint || !Number.isFinite(tint))return hex;
  const r=parseInt(hex.slice(1,3),16);
  const g=parseInt(hex.slice(3,5),16);
  const b=parseInt(hex.slice(5,7),16);
  const [h,s,l]=rgbToHsl(r,g,b);
  const nl=tint<0?l*(1+tint):l*(1-tint)+tint;
  const [nr,ng,nb]=hslToRgb(h,s,clamp(nl,0,1));
  return `#${[nr,ng,nb].map(v=>clamp(v,0,255).toString(16).padStart(2,'0').toUpperCase()).join('')}`;
}

interface RawColor {
  argb?:string;
  rgb?:string;
  theme?:number;
  tint?:number;
  indexed?:number;
  auto?:boolean;
}

function resolveColor(c:RawColor|undefined, themePalette:readonly string[], treatDefaultDarkAsAuto=false):string | undefined {
  if(!c || c.auto)return undefined;
  let hex:string | undefined;
  if(typeof c.rgb==='string' && /^[0-9a-fA-F]{6,8}$/.test(c.rgb)){
    if(c.rgb.length===8 && c.rgb.startsWith('00'))return undefined;
    const clean=c.rgb.length===8?c.rgb.slice(2):c.rgb;
    hex=`#${clean.toUpperCase()}`;
  }else if(typeof c.argb==='string' && /^[0-9a-fA-F]{6,8}$/.test(c.argb)){
    if(c.argb.length===8 && c.argb.startsWith('00'))return undefined;
    const clean=c.argb.length===8?c.argb.slice(2):c.argb;
    hex=`#${clean.toUpperCase()}`;
  }else if(typeof c.theme==='number' && c.theme>=0 && c.theme<themePalette.length){
    // Untinted theme=1 (dk1) is Excel's "Automatic" font color.
    if(treatDefaultDarkAsAuto && c.theme===1 && (!c.tint || Math.abs(c.tint)<0.001))return undefined;
    hex=themePalette[c.theme];
  }else if(typeof c.indexed==='number'){
    if(treatDefaultDarkAsAuto && (c.indexed===64 || c.indexed===8))return undefined;
    if(c.indexed>=0 && c.indexed<INDEXED_COLORS.length)hex=INDEXED_COLORS[c.indexed];
  }
  if(!hex)return undefined;
  if(typeof c.tint==='number' && c.tint!==0)hex=applyTint(hex,c.tint);
  return hex;
}

function mapBorderStyle(style:unknown):SheetBorderStyle | undefined {
  if(typeof style!=='string')return undefined;
  switch(style){
    case 'thin':
    case 'hair':
      return 'thin';
    case 'medium':
    case 'slantDashDot':
      return 'medium';
    case 'thick':
      return 'thick';
    case 'dashed':
    case 'mediumDashed':
    case 'dashDot':
    case 'mediumDashDot':
    case 'dashDotDot':
    case 'mediumDashDotDot':
      return 'dashed';
    case 'dotted':
      return 'dotted';
    case 'double':
      return 'double';
    default:
      return undefined;
  }
}

function mapXlsBorderCode(code:number):SheetBorderStyle | undefined {
  switch(code){
    case 1: case 7: return 'thin';
    case 2: case 13: return 'medium';
    case 3: case 8: case 9: case 10: case 11: case 12: return 'dashed';
    case 4: return 'dotted';
    case 5: return 'thick';
    case 6: return 'double';
    default: return undefined;
  }
}

function formatWithNumFmt(value:number | Date, numFmt:string | undefined):string {
  if(numFmt && numFmt!=='General' && numFmt!=='@'){
    try{
      return XLSX.SSF.format(numFmt,value);
    }catch{
      // Fall back to default representation if SSF cannot parse a custom mask.
    }
  }
  if(value instanceof Date){
    return Number.isNaN(value.getTime())?'':value.toISOString().slice(0,10);
  }
  return String(value);
}

function isDateFormat(numFmt:string | undefined):boolean {
  if(!numFmt || numFmt==='General' || numFmt==='@')return false;
  try{
    return XLSX.SSF.is_date(numFmt);
  }catch{
    return false;
  }
}

function cleanStyle(style:SheetCellStyle):SheetCellStyle | undefined {
  const out:SheetCellStyle={};
  if(style.fontFamily)out.fontFamily=style.fontFamily;
  if(style.fontSize && Number.isFinite(style.fontSize))out.fontSize=clamp(Math.round(style.fontSize*10)/10,6,72);
  if(style.bold)out.bold=true;
  if(style.italic)out.italic=true;
  if(style.underline)out.underline=true;
  if(style.strike)out.strike=true;
  if(style.color)out.color=style.color;
  if(style.bgColor)out.bgColor=style.bgColor;
  if(style.hAlign)out.hAlign=style.hAlign;
  if(style.vAlign)out.vAlign=style.vAlign;
  if(style.wrapText)out.wrapText=true;
  if(style.indent && style.indent>0)out.indent=clamp(Math.round(style.indent),1,12);
  if(style.borderTop)out.borderTop=style.borderTop;
  if(style.borderRight)out.borderRight=style.borderRight;
  if(style.borderBottom)out.borderBottom=style.borderBottom;
  if(style.borderLeft)out.borderLeft=style.borderLeft;
  return Object.keys(out).length?out:undefined;
}

class StyleInterner {
  readonly styles:SheetCellStyle[]=[];
  private readonly index=new Map<string,number>();

  intern(raw:SheetCellStyle):number | undefined {
    const cleaned=cleanStyle(raw);
    if(!cleaned)return undefined;
    const key=JSON.stringify(cleaned);
    const existing=this.index.get(key);
    if(existing!==undefined)return existing;
    const id=this.styles.length;
    this.styles.push(cleaned);
    this.index.set(key,id);
    return id;
  }
}

function estimateColumnWidths(
  renderedCols:number,
  explicitWidths:(number | undefined)[],
  cells:SheetCell[],
  merges:SheetMerge[],
):number[] {
  const mergedCols=new Set<string>();
  for(const m of merges){
    if(m.ec>m.sc){
      for(let c=m.sc;c<=m.ec;c++)mergedCols.add(`${m.sr}:${c}`);
    }
  }
  const widths=new Array<number>(renderedCols).fill(DEFAULT_COL_WIDTH);
  const autoMax=new Array<number>(renderedCols).fill(0);
  for(const cell of cells){
    if(cell.c>=renderedCols || cell.r>=150)continue;
    if(mergedCols.has(`${cell.r}:${cell.c}`))continue;
    const firstLine=cell.v.split(/\r?\n/,1)[0]??'';
    if(firstLine.length>autoMax[cell.c])autoMax[cell.c]=firstLine.length;
  }
  for(let c=0;c<renderedCols;c++){
    const explicit=explicitWidths[c];
    if(explicit!==undefined && Number.isFinite(explicit) && explicit>0){
      widths[c]=clamp(Math.round(explicit),36,520);
    }else if(autoMax[c]>0){
      widths[c]=clamp(Math.round(autoMax[c]*7.6+22),76,280);
    }
  }
  return widths;
}

function isOle2Header(data:Uint8Array):boolean {
  return data.length>=8 &&
    data[0]===0xD0 && data[1]===0xCF && data[2]===0x11 && data[3]===0xE0 &&
    data[4]===0xA1 && data[5]===0xB1 && data[6]===0x1A && data[7]===0xE1;
}

function extractNote(note:unknown):string | undefined {
  if(typeof note==='string'){
    const t=note.trim();
    return t?t.slice(0,MAX_CELL_TEXT):undefined;
  }
  if(note && typeof note==='object' && Array.isArray((note as {texts?:unknown[]}).texts)){
    const joined=(note as {texts:Array<{text?:unknown}>}).texts.map(t=>String(t?.text??'')).join('').trim();
    return joined?joined.slice(0,MAX_CELL_TEXT):undefined;
  }
  return undefined;
}

function extractExcelJsStyle(cell:ExcelJS.Cell, themePalette:readonly string[]):SheetCellStyle {
  const s=cell.style;
  if(!s)return {};
  const out:SheetCellStyle={};
  if(s.font){
    if(s.font.name && s.font.name!=='Calibri')out.fontFamily=sanitizeFontFamily(s.font.name);
    if(typeof s.font.size==='number' && s.font.size!==11)out.fontSize=s.font.size;
    if(s.font.bold)out.bold=true;
    if(s.font.italic)out.italic=true;
    if(s.font.underline && String(s.font.underline)!=='none')out.underline=true;
    if(s.font.strike)out.strike=true;
    const fc=resolveColor(s.font.color as RawColor|undefined,themePalette,true);
    if(fc)out.color=fc;
  }
  if(s.fill && s.fill.type==='pattern' && s.fill.pattern && s.fill.pattern!=='none'){
    const bg=resolveColor((s.fill as ExcelJS.FillPattern).fgColor as RawColor|undefined,themePalette,false);
    if(bg)out.bgColor=bg;
  }
  if(s.alignment){
    if(s.alignment.horizontal==='left'||s.alignment.horizontal==='center'||s.alignment.horizontal==='right'){
      out.hAlign=s.alignment.horizontal;
    }else if(s.alignment.horizontal==='justify'||s.alignment.horizontal==='distributed'){
      out.hAlign='left';
    }
    if(s.alignment.vertical==='top'||s.alignment.vertical==='middle'||s.alignment.vertical==='bottom'){
      out.vAlign=s.alignment.vertical;
    }
    if(s.alignment.wrapText)out.wrapText=true;
    if(typeof s.alignment.indent==='number' && s.alignment.indent>0)out.indent=s.alignment.indent;
  }
  if(s.border){
    const readBorder=(side:Partial<ExcelJS.Border>|undefined):SheetBorderSide | undefined=>{
      const bStyle=mapBorderStyle(side?.style);
      if(!bStyle)return undefined;
      const color=resolveColor(side?.color as RawColor|undefined,themePalette,true);
      return color?{style:bStyle,color}:{style:bStyle};
    };
    out.borderTop=readBorder(s.border.top);
    out.borderRight=readBorder(s.border.right);
    out.borderBottom=readBorder(s.border.bottom);
    out.borderLeft=readBorder(s.border.left);
  }
  return out;
}

function formatExcelJsCell(cell:ExcelJS.Cell):{v:string;raw?:string|number|boolean;t:SheetCellType;f?:string;link?:string} {
  const nf=typeof cell.numFmt==='string'?cell.numFmt:undefined;
  const val=cell.value;
  if(val===null || val===undefined)return {v:'',t:'empty'};

  if(typeof val==='number'){
    const isDate=isDateFormat(nf);
    const v=formatWithNumFmt(val,nf).slice(0,MAX_CELL_TEXT);
    return {v,raw:val,t:isDate?'date':'number'};
  }
  if(typeof val==='boolean'){
    return {v:val?'TRUE':'FALSE',raw:val,t:'boolean'};
  }
  if(val instanceof Date){
    const v=formatWithNumFmt(val,nf && isDateFormat(nf)?nf:'yyyy-mm-dd').slice(0,MAX_CELL_TEXT);
    return {v,raw:val.toISOString(),t:'date'};
  }
  if(typeof val==='string'){
    return {v:val.slice(0,MAX_CELL_TEXT),raw:val.slice(0,MAX_CELL_TEXT),t:'string'};
  }
  if(typeof val==='object'){
    if('richText' in val && Array.isArray(val.richText)){
      const text=val.richText.map(part=>part?.text??'').join('').slice(0,MAX_CELL_TEXT);
      return {v:text,raw:text,t:'string'};
    }
    if('hyperlink' in val){
      const text=(typeof val.text==='string' && val.text?val.text:String(val.hyperlink??'')).slice(0,MAX_CELL_TEXT);
      return {v:text,raw:text,t:'string',link:sanitizeUrl(val.hyperlink)};
    }
    if('error' in val){
      const err=String(val.error??'#ERROR!').slice(0,128);
      return {v:err,raw:err,t:'error'};
    }
    if('formula' in val || 'sharedFormula' in val){
      const formula=typeof cell.formula==='string'?cell.formula:typeof val.formula==='string'?val.formula:undefined;
      const cleanFormula=formula?formula.replace(/^=/,'').slice(0,MAX_CELL_TEXT):undefined;
      const res=(val as ExcelJS.CellFormulaValue).result;
      if(res===undefined || res===null){
        return {v:'',t:'formula',f:cleanFormula};
      }
      if(typeof res==='number'){
        const isDate=isDateFormat(nf);
        return {v:formatWithNumFmt(res,nf).slice(0,MAX_CELL_TEXT),raw:res,t:isDate?'date':'number',f:cleanFormula};
      }
      if(typeof res==='boolean'){
        return {v:res?'TRUE':'FALSE',raw:res,t:'boolean',f:cleanFormula};
      }
      if(res instanceof Date){
        const v=formatWithNumFmt(res,nf && isDateFormat(nf)?nf:'yyyy-mm-dd').slice(0,MAX_CELL_TEXT);
        return {v,raw:res.toISOString(),t:'date',f:cleanFormula};
      }
      if(typeof res==='object' && 'error' in res){
        const err=String((res as {error:unknown}).error??'#ERROR!').slice(0,128);
        return {v:err,raw:err,t:'error',f:cleanFormula};
      }
      const s=String(res).slice(0,MAX_CELL_TEXT);
      return {v:s,raw:s,t:'string',f:cleanFormula};
    }
  }
  const fallback=String(cell.text??'').slice(0,MAX_CELL_TEXT);
  return {v:fallback,raw:fallback,t:fallback?'string':'empty'};
}

async function parseOpenXmlWorkbook(data:Uint8Array, ext:string, ctx:ParseContext):Promise<WorkbookPreview> {
  if(!data.length)throw new Error('Spreadsheet file is empty.');
  if(isOle2Header(data)){
    throw new Error('Encrypted or legacy binary workbook detected; password-protected files cannot be previewed.');
  }
  const wb=new ExcelJS.Workbook();
  try{
    await wb.xlsx.load(Buffer.from(data) as never);
  }catch(err){
    const msg=err instanceof Error?err.message:String(err);
    throw new Error(`Cannot open ${ext.slice(1).toUpperCase()} workbook: ${msg}`);
  }
  const themeXml=(wb.model as unknown as {themes?:Record<string,string>} | undefined)?.themes?.theme1;
  const themePalette=parseThemePalette(themeXml);
  const totalSheets=wb.worksheets.length;
  const sheets:SheetView[]=[];

  for(const sheet of wb.worksheets.slice(0,MAX_SHEETS)){
    const rowCount=sheet.rowCount;
    const colCount=sheet.columnCount;
    const renderedRows=Math.min(rowCount,ctx.maxRows);
    const renderedCols=Math.min(colCount,MAX_SHEET_COLS);
    const view=sheet.views?.[0];
    const frozenRows=view?.state==='frozen' && typeof view.ySplit==='number'?clamp(Math.floor(view.ySplit),0,renderedRows):0;
    const frozenCols=view?.state==='frozen' && typeof view.xSplit==='number'?clamp(Math.floor(view.xSplit),0,renderedCols):0;
    const showGridLines=view?.showGridLines!==false;
    const rightToLeft=Boolean(view?.rightToLeft);
    const tabColor=resolveColor(sheet.properties?.tabColor as RawColor|undefined,themePalette,false);

    const merges:SheetMerge[]=[];
    const mergeSlaves=new Set<string>();
    const rawMerges=(sheet.model as {merges?:string[]} | undefined)?.merges??[];
    for(const mStr of rawMerges){
      const parsed=parseRangeAddress(mStr);
      if(!parsed)continue;
      if(parsed.sr>=renderedRows || parsed.sc>=renderedCols)continue;
      const clipped:SheetMerge={
        sr:parsed.sr,
        sc:parsed.sc,
        er:Math.min(parsed.er,renderedRows-1),
        ec:Math.min(parsed.ec,renderedCols-1),
      };
      if(clipped.er===clipped.sr && clipped.ec===clipped.sc)continue;
      merges.push(clipped);
      for(let r=clipped.sr;r<=clipped.er;r++){
        for(let c=clipped.sc;c<=clipped.ec;c++){
          if(r!==clipped.sr || c!==clipped.sc)mergeSlaves.add(`${r}:${c}`);
        }
      }
    }

    const explicitWidths:(number | undefined)[]=new Array(renderedCols).fill(undefined);
    const hiddenCols:number[]=[];
    const sheetCols=(sheet as unknown as {_columns?:Array<Partial<ExcelJS.Column> | undefined>})._columns??sheet.columns??[];
    for(let c=0;c<renderedCols;c++){
      const col=sheetCols[c];
      if(!col)continue;
      if(typeof col.width==='number' && col.width>0)explicitWidths[c]=col.width*7.5+12;
      if(col.hidden)hiddenCols.push(c);
    }

    const rowHeights:Record<number,number>={};
    const hiddenRows:number[]=[];
    const interner=new StyleInterner();
    const cells:SheetCell[]=[];
    const cellStyleMap=new Map<string,SheetCellStyle>();

    sheet.eachRow({includeEmpty:false},(row,rowNumber)=>{
      const r=rowNumber-1;
      if(r<0 || r>=renderedRows)return;
      if(typeof row.height==='number' && row.height>0){
        const px=clamp(Math.round(row.height*96/72),18,400);
        if(px!==24)rowHeights[r]=px;
      }
      if(row.hidden)hiddenRows.push(r);

      row.eachCell({includeEmpty:true},(cell,colNumber)=>{
        const c=colNumber-1;
        if(c<0 || c>=renderedCols)return;
        const coord=`${r}:${c}`;
        const rawStyle=extractExcelJsStyle(cell,themePalette);
        if(mergeSlaves.has(coord)){
          // Remember slave edge borders so merged boxes preserve outer borders.
          if(rawStyle.borderTop||rawStyle.borderRight||rawStyle.borderBottom||rawStyle.borderLeft){
            cellStyleMap.set(coord,rawStyle);
          }
          return;
        }
        const formatted=formatExcelJsCell(cell);
        const link=formatted.link??sanitizeUrl(cell.hyperlink);
        const note=extractNote(cell.note);
        if(link && !rawStyle.color && !rawStyle.underline){
          rawStyle.underline=true;
        }
        const styleId=interner.intern(rawStyle);
        if(formatted.t==='empty' && !formatted.f && !link && !note && styleId===undefined)return;

        const outCell:SheetCell={r,c,v:formatted.v,t:formatted.t};
        if(formatted.raw!==undefined)outCell.raw=formatted.raw;
        if(formatted.f)outCell.f=formatted.f;
        if(typeof cell.numFmt==='string' && cell.numFmt!=='General')outCell.nf=cell.numFmt;
        if(link)outCell.link=link;
        if(note)outCell.note=note;
        if(styleId!==undefined)outCell.s=styleId;
        cells.push(outCell);
        cellStyleMap.set(coord,rawStyle);
      });
    });

    // Propagate outer borders from merged perimeter cells onto the merge anchor cell.
    if(merges.length){
      const byAnchor=new Map<string,SheetCell>();
      for(const cell of cells)byAnchor.set(`${cell.r}:${cell.c}`,cell);
      for(const m of merges){
        const anchorKey=`${m.sr}:${m.sc}`;
        const anchorStyle={...(cellStyleMap.get(anchorKey)??{})};
        const rightStyle=cellStyleMap.get(`${m.sr}:${m.ec}`);
        const bottomStyle=cellStyleMap.get(`${m.er}:${m.sc}`);
        let changed=false;
        if(!anchorStyle.borderRight && rightStyle?.borderRight){anchorStyle.borderRight=rightStyle.borderRight;changed=true;}
        if(!anchorStyle.borderBottom && bottomStyle?.borderBottom){anchorStyle.borderBottom=bottomStyle.borderBottom;changed=true;}
        if(changed){
          const anchorCell=byAnchor.get(anchorKey);
          const sid=interner.intern(anchorStyle);
          if(anchorCell && sid!==undefined)anchorCell.s=sid;
        }
      }
    }

    const colWidths=estimateColumnWidths(renderedCols,explicitWidths,cells,merges);
    const state=sheet.state==='hidden'||sheet.state==='veryHidden'?sheet.state:'visible';

    sheets.push({
      name:sheet.name,
      state,
      tabColor,
      showGridLines,
      rightToLeft,
      frozenRows,
      frozenCols,
      rowCount,
      colCount,
      renderedRows,
      renderedCols,
      truncatedRows:rowCount>ctx.maxRows,
      truncatedCols:colCount>MAX_SHEET_COLS,
      colWidths,
      hiddenCols,
      rowHeights,
      hiddenRows,
      merges,
      styles:interner.styles,
      cells,
    });
  }

  return {
    sheets,
    totalSheets,
    truncatedSheets:totalSheets>MAX_SHEETS,
    hasMacros:ext==='.xlsm',
  };
}

function extractSheetJsStyle(s:Record<string,unknown> | undefined, themePalette:readonly string[]):SheetCellStyle {
  if(!s || typeof s!=='object')return {};
  const out:SheetCellStyle={};

  // Fill color (XLS sets patternType + fgColor directly on cell.s)
  const fill=(s.fill as Record<string,unknown>|undefined)??s;
  const pattern=fill.patternType;
  if(typeof pattern==='string' && pattern!=='none'){
    const bg=resolveColor(fill.fgColor as RawColor|undefined,themePalette,false);
    if(bg)out.bgColor=bg;
  }

  // Font (when present on XF)
  const font=s.font as Record<string,unknown>|undefined;
  if(font && typeof font==='object'){
    if(typeof font.name==='string' && font.name!=='Calibri')out.fontFamily=sanitizeFontFamily(font.name);
    if(typeof font.sz==='number' && font.sz!==11)out.fontSize=font.sz;
    if(font.bold)out.bold=true;
    if(font.italic)out.italic=true;
    if(font.underline)out.underline=true;
    if(font.strike)out.strike=true;
    const fc=resolveColor(font.color as RawColor|undefined,themePalette,true);
    if(fc)out.color=fc;
  }

  // Alignment (XLS uses alc/alcV/fWrap/cIndent or alignment object)
  const align=s.alignment as Record<string,unknown>|undefined;
  if(align && typeof align==='object'){
    if(align.horizontal==='left'||align.horizontal==='center'||align.horizontal==='right')out.hAlign=align.horizontal;
    if(align.vertical==='top'||align.vertical==='center'||align.vertical==='bottom'){
      out.vAlign=align.vertical==='center'?'middle':align.vertical;
    }
    if(align.wrapText)out.wrapText=true;
  }else{
    const alc=s.alc;
    if(alc===1)out.hAlign='left';
    else if(alc===2)out.hAlign='center';
    else if(alc===3)out.hAlign='right';
    const alcV=s.alcV;
    if(alcV===0)out.vAlign='top';
    else if(alcV===1)out.vAlign='middle';
    else if(alcV===2)out.vAlign='bottom';
    if(s.fWrap)out.wrapText=true;
    if(typeof s.cIndent==='number' && s.cIndent>0)out.indent=s.cIndent;
  }

  // Borders (XLS uses dgLeft/dgRight/dgTop/dgBottom + icvLeft/Right/Top/Bottom)
  const readXlsSide=(dg:unknown, icv:unknown):SheetBorderSide | undefined=>{
    if(typeof dg!=='number' || dg<=0)return undefined;
    const style=mapXlsBorderCode(dg);
    if(!style)return undefined;
    const color=typeof icv==='number'?resolveColor({indexed:icv},themePalette,true):undefined;
    return color?{style,color}:{style};
  };
  out.borderLeft=readXlsSide(s.dgLeft,s.icvLeft);
  out.borderRight=readXlsSide(s.dgRight,s.icvRight);
  out.borderTop=readXlsSide(s.dgTop,s.icvTop);
  out.borderBottom=readXlsSide(s.dgBottom,s.icvBottom);

  return out;
}

function parseLegacyXlsWorkbook(data:Uint8Array, ctx:ParseContext):WorkbookPreview {
  if(!data.length)throw new Error('Spreadsheet file is empty.');
  let wb:XLSX.WorkBook;
  try{
    wb=XLSX.read(data,{type:'array',bookVBA:false,cellFormula:true,cellStyles:true,cellNF:true,cellHTML:false});
  }catch(err){
    const msg=err instanceof Error?err.message:String(err);
    throw new Error(`Cannot open XLS workbook: ${msg}`);
  }
  const totalSheets=wb.SheetNames.length;
  const metaSheets=wb.Workbook?.Sheets??[];
  const sheets:SheetView[]=[];

  for(let si=0;si<Math.min(totalSheets,MAX_SHEETS);si++){
    const name=wb.SheetNames[si];
    const ws=wb.Sheets[name];
    const meta=metaSheets[si];
    const hiddenFlag=meta?.Hidden??0;
    const state=hiddenFlag===2?'veryHidden':hiddenFlag===1?'hidden':'visible';

    const ref=ws?.['!ref'];
    const range=ref?XLSX.utils.decode_range(ref):undefined;
    const rowCount=range?range.e.r+1:0;
    const colCount=range?range.e.c+1:0;
    const renderedRows=Math.min(rowCount,ctx.maxRows);
    const renderedCols=Math.min(colCount,MAX_SHEET_COLS);

    const merges:SheetMerge[]=[];
    const mergeSlaves=new Set<string>();
    for(const m of ws?.['!merges']??[]){
      if(m.s.r>=renderedRows || m.s.c>=renderedCols)continue;
      const clipped:SheetMerge={
        sr:m.s.r,
        sc:m.s.c,
        er:Math.min(m.e.r,renderedRows-1),
        ec:Math.min(m.e.c,renderedCols-1),
      };
      if(clipped.er===clipped.sr && clipped.ec===clipped.sc)continue;
      merges.push(clipped);
      for(let r=clipped.sr;r<=clipped.er;r++){
        for(let c=clipped.sc;c<=clipped.ec;c++){
          if(r!==clipped.sr || c!==clipped.sc)mergeSlaves.add(`${r}:${c}`);
        }
      }
    }

    const explicitWidths:(number | undefined)[]=new Array(renderedCols).fill(undefined);
    const hiddenCols:number[]=[];
    const colsMeta=ws?.['!cols']??[];
    for(let c=0;c<renderedCols;c++){
      const cm=colsMeta[c];
      if(!cm)continue;
      if(typeof cm.wch==='number' && cm.wch>0)explicitWidths[c]=cm.wch*7.8+14;
      else if(typeof cm.wpx==='number' && cm.wpx>0)explicitWidths[c]=cm.wpx;
      if(cm.hidden)hiddenCols.push(c);
    }

    const rowHeights:Record<number,number>={};
    const hiddenRows:number[]=[];
    const rowsMeta=ws?.['!rows']??[];
    for(let r=0;r<renderedRows;r++){
      const rm=rowsMeta[r];
      if(!rm)continue;
      if(typeof rm.hpx==='number' && rm.hpx>0){
        const px=clamp(Math.round(rm.hpx),18,400);
        if(px!==24)rowHeights[r]=px;
      }else if(typeof rm.hpt==='number' && rm.hpt>0){
        const px=clamp(Math.round(rm.hpt*96/72),18,400);
        if(px!==24)rowHeights[r]=px;
      }
      if(rm.hidden)hiddenRows.push(r);
    }

    const interner=new StyleInterner();
    const cells:SheetCell[]=[];

    if(ws && range){
      const startR=Math.max(0,range.s.r);
      const endR=Math.min(range.e.r,renderedRows-1);
      const startC=Math.max(0,range.s.c);
      const endC=Math.min(range.e.c,renderedCols-1);

      for(let r=startR;r<=endR;r++){
        for(let c=startC;c<=endC;c++){
          if(mergeSlaves.has(`${r}:${c}`))continue;
          const addr=XLSX.utils.encode_cell({r,c});
          const cell=ws[addr] as XLSX.CellObject | undefined;
          if(!cell)continue;

          const rawStyle=extractSheetJsStyle(cell.s as Record<string,unknown>|undefined,DEFAULT_THEME_COLORS);
          const link=sanitizeUrl(cell.l?.Target);
          if(link && !rawStyle.underline)rawStyle.underline=true;
          const styleId=interner.intern(rawStyle);

          const note=Array.isArray(cell.c) && cell.c.length
            ? cell.c.map(item=>item.a?`${item.a}: ${item.t}`:String(item.t??'')).filter(Boolean).join('\n').slice(0,MAX_CELL_TEXT)
            : undefined;

          let type:SheetCellType='empty';
          let display='';
          let rawVal:string | number | boolean | undefined;

          if(cell.t==='n'){
            const num=typeof cell.v==='number'?cell.v:Number(cell.v);
            const nf=typeof cell.z==='string'?cell.z:undefined;
            type=isDateFormat(nf)?'date':'number';
            display=(typeof cell.w==='string' && cell.w?cell.w:formatWithNumFmt(num,nf)).slice(0,MAX_CELL_TEXT);
            rawVal=Number.isFinite(num)?num:display;
          }else if(cell.t==='b'){
            type='boolean';
            rawVal=Boolean(cell.v);
            display=rawVal?'TRUE':'FALSE';
          }else if(cell.t==='d'){
            type='date';
            const d=cell.v instanceof Date?cell.v:new Date(String(cell.v));
            display=(typeof cell.w==='string' && cell.w?cell.w:formatWithNumFmt(d,typeof cell.z==='string'?cell.z:'yyyy-mm-dd')).slice(0,MAX_CELL_TEXT);
            rawVal=Number.isNaN(d.getTime())?display:d.toISOString();
          }else if(cell.t==='e'){
            type='error';
            display=(typeof cell.w==='string' && cell.w?cell.w:String(cell.v??'#ERROR!')).slice(0,128);
            rawVal=display;
          }else if(cell.t==='s'){
            type='string';
            display=String(cell.w??cell.v??'').slice(0,MAX_CELL_TEXT);
            rawVal=display;
          }else if(cell.t==='z'){
            type=cell.f?'formula':'empty';
            display='';
          }

          const formula=typeof cell.f==='string' && cell.f?cell.f.replace(/^=/,'').slice(0,MAX_CELL_TEXT):undefined;
          if(type==='empty' && !formula && !link && !note && styleId===undefined)continue;

          const outCell:SheetCell={r,c,v:display,t:type};
          if(rawVal!==undefined)outCell.raw=rawVal;
          if(formula)outCell.f=formula;
          if(typeof cell.z==='string' && cell.z!=='General')outCell.nf=cell.z;
          if(link)outCell.link=link;
          if(note)outCell.note=note;
          if(styleId!==undefined)outCell.s=styleId;
          cells.push(outCell);
        }
      }
    }

    const colWidths=estimateColumnWidths(renderedCols,explicitWidths,cells,merges);
    sheets.push({
      name,
      state,
      showGridLines:true,
      rightToLeft:Boolean(wb.Workbook?.Views?.[0]?.RTL),
      frozenRows:0,
      frozenCols:0,
      rowCount,
      colCount,
      renderedRows,
      renderedCols,
      truncatedRows:rowCount>ctx.maxRows,
      truncatedCols:colCount>MAX_SHEET_COLS,
      colWidths,
      hiddenCols,
      rowHeights,
      hiddenRows,
      merges,
      styles:interner.styles,
      cells,
    });
  }

  return {
    sheets,
    totalSheets,
    truncatedSheets:totalSheets>MAX_SHEETS,
    hasMacros:false,
  };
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
    const workbook=parseLegacyXlsWorkbook(data,ctx);
    return {
      kind:'spreadsheet',
      title:name,
      format:'XLS',
      workbook,
      notice:'Read-only preview. Formulas show cached values; macros and charts are not executed.',
    };
  }
  const workbook=await parseOpenXmlWorkbook(data,ext??'.xlsx',ctx);
  return {
    kind:'spreadsheet',
    title:name,
    format:ext==='.xlsm'?'XLSM':'XLSX',
    workbook,
    notice:ext==='.xlsm'
      ?'Read-only preview. VBA macros are disabled and never execute.'
      :'Read-only preview. Cached formula values are shown; charts and embedded objects are omitted.',
  };
 }
};
