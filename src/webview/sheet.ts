import type {Preview} from '../core/types';
import {
  cellAddress,
  columnLabel,
  parseCellAddress,
  parseRangeAddress,
  sheetToCsv,
  sheetToJson,
  type SheetBorderSide,
  type SheetCell,
  type SheetCellStyle,
  type SheetMerge,
  type SheetView,
  type WorkbookPreview,
} from '../core/spreadsheet';

interface Api {
  postMessage(m:unknown):void;
  getState():unknown;
  setState(s:unknown):void;
}

interface SavedSheetState {
  resource:string;
  activeSheet:string;
  paperMode:boolean;
  showHidden:boolean;
  wrapMode:'auto'|'wrap'|'clip';
  gridLinesOverride?:boolean;
  zoom:number;
  colWidths:Record<string,Record<number,number>>;
}

interface Selection {
  anchorR:number;
  anchorC:number;
  focusR:number;
  focusC:number;
}

interface SearchMatch {
  r:number;
  c:number;
}

const VIRTUAL_THRESHOLD = 300;
const BUFFER_ROWS = 28;
const DEFAULT_ROW_HEIGHT = 24;
const ROW_HEADER_WIDTH = 50;
const EMPTY_GRID_ROWS = 20;
const EMPTY_GRID_COLS = 10;

const ICON_PATHS = {
  search: 'M7 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10z M11 11l3.5 3.5',
  previous: 'M10 3L5 8l5 5',
  next: 'M6 3l5 5-5 5',
  theme: 'M8 2v2 M8 12v2 M2 8h2 M12 8h2 M3.8 3.8l1.4 1.4 M10.8 10.8l1.4 1.4 M12.2 3.8l-1.4 1.4 M5.2 10.8l-1.4 1.4 M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  grid: 'M2 2.5h12v11H2z M2 6.5h12 M2 10h12 M6 2.5v11 M10 2.5v11',
  wrap: 'M2 4h12 M2 8h9a2 2 0 0 1 0 4H7 M9 10l-2 2 2 2 M2 12h3',
  eye: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  export: 'M8 10V2 M5 5l3-3 3 3 M3 9v5h10V9',
  refresh: 'M13 6a5 5 0 1 0 0 4 M13 2v4H9',
  copy: 'M6 5h8v9H6z M10 5V2H2v9h4',
  link: 'M6.5 9.5l3-3 M5.5 7L4 8.5a2.1 2.1 0 0 0 3 3L8.5 10 M10.5 9L12 7.5a2.1 2.1 0 0 0-3-3L7.5 6',
  inspect: 'M2.5 3.5h11v9h-11z M5 6.5h6 M5 9.5h4',
  text: 'M3.5 2.5h6.5l3 3v8h-9.5z M9.5 2.5v3.5h3 M5.5 8.5h5 M5.5 11h3.5',
};

function icon(name:keyof typeof ICON_PATHS):SVGSVGElement {
  const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
  s.setAttribute('viewBox','0 0 16 16');
  s.setAttribute('aria-hidden','true');
  s.classList.add('sheet-icon');
  const p=document.createElementNS(s.namespaceURI,'path');
  p.setAttribute('d',ICON_PATHS[name]);
  s.append(p);
  return s;
}

function el<K extends keyof HTMLElementTagNameMap>(tag:K, cls='', text?:string):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!==undefined)node.textContent=text;
  return node;
}

function button(label:string, action:()=>void, iconName?:keyof typeof ICON_PATHS, title?:string):HTMLButtonElement {
  const b=el('button','button sheet-btn');
  b.type='button';
  if(iconName)b.append(icon(iconName));
  b.append(el('span','',label));
  if(title)b.title=title;
  b.onclick=action;
  return b;
}

function hexLuminance(hex:string):number {
  const r=parseInt(hex.slice(1,3),16)/255;
  const g=parseInt(hex.slice(3,5),16)/255;
  const b=parseInt(hex.slice(5,7),16)/255;
  const lin=(v:number)=>v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;
  return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b);
}

function adjustDarkColor(hex:string, minLuminance:number):string {
  if(!/^#[0-9A-F]{6}$/i.test(hex))return hex;
  if(hexLuminance(hex)>=minLuminance)return hex;
  const r=parseInt(hex.slice(1,3),16)/255;
  const g=parseInt(hex.slice(3,5),16)/255;
  const b=parseInt(hex.slice(5,7),16)/255;
  const max=Math.max(r,g,b), min=Math.min(r,g,b);
  const l=(max+min)/2;
  let h=0, s=0;
  if(max!==min){
    const d=max-min;
    s=l>0.5?d/(2-max-min):d/(max+min);
    if(max===r)h=(g-b)/d+(g<b?6:0);
    else if(max===g)h=(b-r)/d+2;
    else h=(r-g)/d+4;
    h/=6;
  }
  const nl=Math.max(0.72, 1-l*0.75);
  const q=nl<0.5?nl*(1+s):nl+s-nl*s;
  const p=2*nl-q;
  const hue=(t:number)=>{
    let tn=t;
    if(tn<0)tn+=1;
    if(tn>1)tn-=1;
    if(tn<1/6)return p+(q-p)*6*tn;
    if(tn<1/2)return q;
    if(tn<2/3)return p+(q-p)*(2/3-tn)*6;
    return p;
  };
  const rgb=[hue(h+1/3),hue(h),hue(h-1/3)].map(v=>Math.round(Math.max(0,Math.min(255,v*255))));
  return `#${rgb.map(v=>v.toString(16).padStart(2,'0')).join('')}`;
}

function isDarkHostTheme():boolean {
  if(document.body.classList.contains('vscode-light'))return false;
  if(document.body.classList.contains('vscode-dark')||document.body.classList.contains('vscode-high-contrast'))return true;
  const bg=getComputedStyle(document.body).backgroundColor;
  const m=/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
  if(!m)return true;
  const lum=(0.2126*Number(m[1])+0.7152*Number(m[2])+0.0722*Number(m[3]))/255;
  return lum<0.45;
}

function borderCss(side:SheetBorderSide|undefined, darkAdaptive:boolean):string | undefined {
  if(!side)return undefined;
  let color=side.color;
  if(!color){
    color=darkAdaptive?'#9a9a9a':'#2b2b2b';
  }else if(darkAdaptive){
    color=adjustDarkColor(color,0.22);
  }
  switch(side.style){
    case 'thin': return `1px solid ${color}`;
    case 'medium': return `2px solid ${color}`;
    case 'thick': return `3px solid ${color}`;
    case 'dashed': return `1px dashed ${color}`;
    case 'dotted': return `1px dotted ${color}`;
    case 'double': return `3px double ${color}`;
  }
}

export function renderSpreadsheet(root:HTMLElement, preview:Preview, api:Api):{message:(m:unknown)=>void; dispose:()=>void} {
  const workbook:WorkbookPreview=preview.workbook??{sheets:[],totalSheets:0,truncatedSheets:false,hasMacros:false};
  const abort=new AbortController();
  const signal=abort.signal;

  const rawSaved=api.getState() as {sheet?:SavedSheetState} | undefined;
  const saved=rawSaved?.sheet?.resource===(preview.resource??preview.title)?rawSaved.sheet:undefined;

  let paperMode=saved?.paperMode??false;
  let showHidden=saved?.showHidden??false;
  let wrapMode:SavedSheetState['wrapMode']=saved?.wrapMode??'auto';
  let gridLinesOverride=saved?.gridLinesOverride;
  let zoom=saved?.zoom??1;
  const customWidths:Record<string,Record<number,number>>=saved?.colWidths??{};

  let activeIndex=0;
  if(saved?.activeSheet){
    const idx=workbook.sheets.findIndex(s=>s.name===saved.activeSheet);
    if(idx>=0)activeIndex=idx;
  }
  if(workbook.sheets[activeIndex]?.state!=='visible' && !showHidden){
    const firstVisible=workbook.sheets.findIndex(s=>s.state==='visible');
    if(firstVisible>=0)activeIndex=firstVisible;
  }

  let selection:Selection={anchorR:0,anchorC:0,focusR:0,focusC:0};
  let matches:SearchMatch[]=[];
  let matchIndex=-1;
  let matchSet=new Set<string>();
  let draggingSelection=false;
  let rafId=0;
  let renderedWinStart=-1;
  let renderedWinEnd=-1;

  // Per-sheet lookup indexes rebuilt when switching sheets.
  let cellMap=new Map<string,SheetCell>();
  let mergeAnchorMap=new Map<string,SheetMerge>();
  let mergeSlaveMap=new Map<string,SheetMerge>();
  let hiddenColSet=new Set<number>();
  let hiddenRowSet=new Set<number>();
  let visibleRowIndices:number[]=[];
  let visibleColIndices:number[]=[];
  let cumRowTop:number[]=[];
  let totalBodyHeight=0;
  let activeGridCols=0;
  let activeGridRows=0;
  let styleCssCache:string[]=[];

  // Build root DOM.
  const shell=el('main','sheet-workspace');
  root.replaceChildren(shell);

  // Toolbar
  const toolbar=el('header','sheet-toolbar');
  const formatPill=el('span','sheet-format-badge',preview.format);
  if(workbook.hasMacros)formatPill.title='Macros are disabled and never executed';

  const searchWrap=el('div','sheet-search-group');
  const searchInput=el('input','sheet-search');
  searchInput.type='search';
  searchInput.placeholder='Find in sheet… (Ctrl+F)';
  searchInput.setAttribute('aria-label','Find in sheet');
  const matchCount=el('span','sheet-match-count muted','');
  const prevMatchBtn=button('',()=>jumpMatch(-1),'previous','Previous match (Shift+Enter)');
  prevMatchBtn.classList.add('sheet-icon-only');
  prevMatchBtn.setAttribute('aria-label','Previous match');
  const nextMatchBtn=button('',()=>jumpMatch(1),'next','Next match (Enter)');
  nextMatchBtn.classList.add('sheet-icon-only');
  nextMatchBtn.setAttribute('aria-label','Next match');
  prevMatchBtn.disabled=true;
  nextMatchBtn.disabled=true;
  searchWrap.append(searchInput,matchCount,prevMatchBtn,nextMatchBtn);

  const controlsGroup=el('div','sheet-controls-group');
  const themeBtn=button(paperMode?'Light sheet':'Theme',()=>{
    paperMode=!paperMode;
    themeBtn.querySelector('span')!.textContent=paperMode?'Light sheet':'Theme';
    themeBtn.setAttribute('aria-pressed',String(paperMode));
    themeBtn.classList.toggle('selected',paperMode);
    applySheetThemeClass();
    rebuildStyleCache();
    renderTableFull();
    persist();
  },'theme','Toggle between Light Paper sheet and VS Code Theme');
  themeBtn.setAttribute('aria-pressed',String(paperMode));
  themeBtn.classList.toggle('selected',paperMode);

  const gridBtn=button('Gridlines',()=>{
    const cur=effectiveGridLines();
    gridLinesOverride=!cur;
    updateToggleButtons();
    gridWrap.classList.toggle('sheet-no-gridlines',!effectiveGridLines());
    persist();
  },'grid','Toggle gridlines');

  const wrapBtn=button('Wrap: Auto',()=>{
    wrapMode=wrapMode==='auto'?'wrap':wrapMode==='wrap'?'clip':'auto';
    updateToggleButtons();
    renderTableFull();
    persist();
  },'wrap','Cycle text wrapping (Auto / Wrap all / Clip)');

  const hasAnyHidden=workbook.sheets.some(s=>s.state!=='visible'||s.hiddenCols.length>0||s.hiddenRows.length>0);
  const hiddenBtn=button('Hidden',()=>{
    showHidden=!showHidden;
    updateToggleButtons();
    buildSheetModel();
    renderTabs();
    renderTableFull();
    persist();
  },'eye','Show or hide hidden sheets, rows, and columns');
  if(!hasAnyHidden)hiddenBtn.hidden=true;

  const zoomSelect=el('select','sheet-zoom');
  zoomSelect.setAttribute('aria-label','Zoom level');
  for(const z of [0.75,0.9,1,1.15,1.25,1.5,2]){
    const opt=el('option','',`${Math.round(z*100)}%`);
    opt.value=String(z);
    zoomSelect.append(opt);
  }
  zoomSelect.value=String(zoom);
  zoomSelect.onchange=()=>{
    zoom=Number(zoomSelect.value)||1;
    applyZoom();
    persist();
  };

  const exportHost=el('div','sheet-popover-host');
  const exportPopup=el('div','sheet-export-popup');
  exportPopup.hidden=true;
  const exportBtn=button('Export',()=>{
    const open=exportPopup.hidden;
    exportPopup.hidden=!open;
    exportBtn.setAttribute('aria-expanded',String(open));
    if(open)exportPopup.querySelector('button')?.focus();
  },'export','Export active sheet');
  exportBtn.setAttribute('aria-expanded','false');
  exportPopup.append(
    button('Export CSV',()=>triggerExport('csv')),
    button('Export JSON',()=>triggerExport('json')),
    el('small','muted','Exports the active sheet preview values.'),
  );
  exportHost.append(exportBtn,exportPopup);

  const refreshBtn=button('Refresh',()=>api.postMessage({type:'reload'}),'refresh','Reload workbook from disk');
  const openTextBtn=button('Open as Text',()=>api.postMessage({type:'reopenAsText'}),'text','Reopen file with VS Code default editor');
  controlsGroup.append(themeBtn,gridBtn,wrapBtn,hiddenBtn,zoomSelect,exportHost,refreshBtn,openTextBtn);
  toolbar.append(formatPill,searchWrap,controlsGroup);

  // Formula bar
  const formulaBar=el('div','sheet-formulabar');
  const nameBox=el('input','sheet-namebox');
  nameBox.type='text';
  nameBox.setAttribute('aria-label','Cell reference or range');
  nameBox.title='Current cell or range. Type an address (e.g. B4) and press Enter to jump.';
  const fxTag=el('span','sheet-fx-tag','fx');
  const fxInput=el('input','sheet-fx-input');
  fxInput.readOnly=true;
  fxInput.setAttribute('aria-label','Formula or cell value');
  const typeBadge=el('span','sheet-type-badge muted','');
  const openLinkBtn=button('Open link',()=>{
    const cell=activeCell();
    if(cell?.link)api.postMessage({type:'sheetLink',url:cell.link});
  },'link','Open cell hyperlink externally');
  openLinkBtn.hidden=true;
  const inspectBtn=button('Inspect',()=>openInspector(),'inspect','Inspect full cell details');
  formulaBar.append(nameBox,fxTag,fxInput,typeBadge,openLinkBtn,inspectBtn);

  // Notice bar
  const noticeBar=el('div','sheet-notice muted');
  noticeBar.setAttribute('role','status');
  noticeBar.setAttribute('aria-live','polite');

  // Grid container
  const gridWrap=el('div','sheet-grid-wrap');
  gridWrap.tabIndex=0;
  gridWrap.setAttribute('role','grid');
  gridWrap.setAttribute('aria-label','Spreadsheet grid. Use arrow keys to navigate, Shift+Arrow to select range, Enter to inspect, Ctrl/Cmd+C to copy.');

  const table=el('table','sheet-table');
  const colgroup=el('colgroup');
  const thead=el('thead');
  const tbody=el('tbody');
  table.append(colgroup,thead,tbody);
  gridWrap.append(table);

  // Footer (Sheet tabs + Selection statistics)
  const footer=el('footer','sheet-footer');
  const tabBar=el('nav','sheet-tabs');
  tabBar.setAttribute('aria-label','Workbook sheets');
  const statsBar=el('div','sheet-stats muted');
  footer.append(tabBar,statsBar);

  // Cell Inspector dialog
  const dialog=el('dialog','sheet-inspect');
  const inspectHeader=el('div','sheet-inspect-header');
  const inspectTitle=el('strong','','Cell');
  const inspectClose=button('Close',()=>dialog.close());
  inspectHeader.append(inspectTitle,inspectClose);
  const inspectMeta=el('dl','sheet-inspect-meta');
  const inspectBody=el('pre','sheet-inspect-value');
  const inspectActions=el('div','sheet-inspect-actions');
  const inspectCopy=button('Copy value',()=>{
    const cell=activeCell();
    if(cell)copyText(cell.v);
  },'copy');
  const inspectFormulaCopy=button('Copy formula',()=>{
    const cell=activeCell();
    if(cell?.f)copyText('=' + cell.f);
  },'copy');
  const inspectLinkBtn=button('Open hyperlink',()=>{
    const cell=activeCell();
    if(cell?.link)api.postMessage({type:'sheetLink',url:cell.link});
  },'link');
  inspectActions.append(inspectCopy,inspectFormulaCopy,inspectLinkBtn);
  dialog.append(inspectHeader,inspectMeta,inspectBody,inspectActions);

  shell.append(toolbar,formulaBar,noticeBar,gridWrap,footer,dialog);

  function currentSheet():SheetView | undefined {
    return workbook.sheets[activeIndex];
  }

  function effectiveGridLines():boolean {
    if(gridLinesOverride!==undefined)return gridLinesOverride;
    return currentSheet()?.showGridLines??true;
  }

  function applySheetThemeClass(){
    shell.classList.toggle('sheet-paper',paperMode);
    shell.classList.toggle('sheet-adaptive',!paperMode);
  }

  function applyZoom(){
    (table.style as CSSStyleDeclaration & {zoom?:string}).zoom=String(zoom);
  }

  function updateToggleButtons(){
    const gl=effectiveGridLines();
    gridBtn.setAttribute('aria-pressed',String(gl));
    gridBtn.classList.toggle('selected',gl);

    const wrapLabel=wrapMode==='wrap'?'Wrap: On':wrapMode==='clip'?'Wrap: Clip':'Wrap: Auto';
    wrapBtn.querySelector('span')!.textContent=wrapLabel;
    wrapBtn.setAttribute('aria-pressed',String(wrapMode!=='auto'));
    wrapBtn.classList.toggle('selected',wrapMode!=='auto');

    hiddenBtn.setAttribute('aria-pressed',String(showHidden));
    hiddenBtn.classList.toggle('selected',showHidden);
  }

  function persist(){
    const sheet=currentSheet();
    api.setState({
      ...(rawSaved??{}),
      sheet:{
        resource:preview.resource??preview.title,
        activeSheet:sheet?.name??'',
        paperMode,
        showHidden,
        wrapMode,
        gridLinesOverride,
        zoom,
        colWidths:customWidths,
      } satisfies SavedSheetState,
    });
  }

  function setNotice(text:string, isError=false){
    noticeBar.textContent=text;
    noticeBar.classList.toggle('sheet-notice-error',isError);
  }

  function updateNotice(){
    const s=currentSheet();
    const parts:string[]=[];
    if(preview.notice)parts.push(preview.notice);
    if(workbook.truncatedSheets)parts.push(`Showing first ${workbook.sheets.length} of ${workbook.totalSheets} sheets.`);
    if(s?.truncatedRows)parts.push(`Rows capped at ${s.renderedRows.toLocaleString()} of ${s.rowCount.toLocaleString()} (adjust workspaceViewer.maxRows).`);
    if(s?.truncatedCols)parts.push(`Columns capped at ${s.renderedCols} of ${s.colCount}.`);
    setNotice(parts.join(' '));
  }

  function cellCssString(style:SheetCellStyle | undefined):string {
    if(!style)return '';
    const darkAdaptive=!paperMode && isDarkHostTheme();
    const css:string[]=[];
    if(style.fontFamily)css.push(`font-family:${style.fontFamily},var(--vscode-font-family,sans-serif)`);
    if(style.fontSize)css.push(`font-size:${style.fontSize}pt`);
    if(style.bold)css.push('font-weight:700');
    if(style.italic)css.push('font-style:italic');
    if(style.underline && style.strike)css.push('text-decoration:underline line-through');
    else if(style.underline)css.push('text-decoration:underline');
    else if(style.strike)css.push('text-decoration:line-through');

    if(style.bgColor){
      css.push(`background-color:${style.bgColor}`);
      if(!style.color){
        css.push(`color:${hexLuminance(style.bgColor)>0.35?'#111111':'#ffffff'}`);
      }
    }
    if(style.color){
      let fg=style.color;
      if(!style.bgColor && darkAdaptive){
        fg=adjustDarkColor(fg,0.34);
      }else if(style.bgColor && Math.abs(hexLuminance(style.bgColor)-hexLuminance(fg))<0.18){
        fg=hexLuminance(style.bgColor)>0.35?'#111111':'#ffffff';
      }
      css.push(`color:${fg}`);
    }
    if(style.hAlign)css.push(`text-align:${style.hAlign}`);
    if(style.vAlign)css.push(`vertical-align:${style.vAlign}`);
    if(style.indent)css.push(`padding-left:${8+style.indent*10}px`);
    const bt=borderCss(style.borderTop,darkAdaptive);
    const br=borderCss(style.borderRight,darkAdaptive);
    const bb=borderCss(style.borderBottom,darkAdaptive);
    const bl=borderCss(style.borderLeft,darkAdaptive);
    if(bt)css.push(`border-top:${bt}`);
    if(br)css.push(`border-right:${br}`);
    if(bb)css.push(`border-bottom:${bb}`);
    if(bl)css.push(`border-left:${bl}`);
    return css.join(';');
  }

  function rebuildStyleCache(){
    const s=currentSheet();
    if(!s){styleCssCache=[];return;}
    styleCssCache=s.styles.map(st=>cellCssString(st));
  }

  function getColWidth(c:number):number {
    const s=currentSheet();
    if(!s)return 104;
    const savedW=customWidths[s.name]?.[c];
    if(savedW!==undefined)return savedW;
    return s.colWidths[c]??104;
  }

  function getRowHeight(r:number):number {
    const s=currentSheet();
    if(!s)return DEFAULT_ROW_HEIGHT;
    return s.rowHeights[r]??DEFAULT_ROW_HEIGHT;
  }

  function buildSheetModel(){
    const s=currentSheet();
    cellMap=new Map();
    mergeAnchorMap=new Map();
    mergeSlaveMap=new Map();
    hiddenColSet=new Set();
    hiddenRowSet=new Set();
    visibleRowIndices=[];
    visibleColIndices=[];
    cumRowTop=[0];
    totalBodyHeight=0;
    renderedWinStart=-1;
    renderedWinEnd=-1;

    if(!s){
      activeGridRows=0;
      activeGridCols=0;
      rebuildStyleCache();
      return;
    }

    activeGridRows=s.renderedRows>0?s.renderedRows:EMPTY_GRID_ROWS;
    activeGridCols=s.renderedCols>0?s.renderedCols:EMPTY_GRID_COLS;
    if(s.renderedRows>0 && s.renderedRows<15)activeGridRows=Math.max(s.renderedRows,12);
    if(s.renderedCols>0 && s.renderedCols<6)activeGridCols=Math.max(s.renderedCols,6);

    for(const cell of s.cells)cellMap.set(`${cell.r}:${cell.c}`,cell);
    for(const m of s.merges){
      mergeAnchorMap.set(`${m.sr}:${m.sc}`,m);
      for(let r=m.sr;r<=m.er;r++){
        for(let c=m.sc;c<=m.ec;c++){
          if(r!==m.sr || c!==m.sc)mergeSlaveMap.set(`${r}:${c}`,m);
        }
      }
    }

    if(!showHidden){
      for(const c of s.hiddenCols)hiddenColSet.add(c);
      for(const r of s.hiddenRows)hiddenRowSet.add(r);
    }

    for(let c=0;c<activeGridCols;c++){
      if(!hiddenColSet.has(c))visibleColIndices.push(c);
    }
    if(!visibleColIndices.length && activeGridCols>0){
      for(let c=0;c<activeGridCols;c++)visibleColIndices.push(c);
    }

    for(let r=0;r<activeGridRows;r++){
      if(hiddenRowSet.has(r))continue;
      if(r<s.frozenRows)continue;
      visibleRowIndices.push(r);
      totalBodyHeight+=getRowHeight(r);
      cumRowTop.push(totalBodyHeight);
    }

    rebuildStyleCache();
    selection={
      anchorR:Math.min(selection.anchorR,Math.max(0,activeGridRows-1)),
      anchorC:Math.min(selection.anchorC,Math.max(0,activeGridCols-1)),
      focusR:Math.min(selection.focusR,Math.max(0,activeGridRows-1)),
      focusC:Math.min(selection.focusC,Math.max(0,activeGridCols-1)),
    };
  }

  function activeCell():SheetCell | undefined {
    return cellMap.get(`${selection.focusR}:${selection.focusC}`);
  }

  function selectionBounds():{sr:number;sc:number;er:number;ec:number} {
    const base={
      sr:Math.min(selection.anchorR,selection.focusR),
      sc:Math.min(selection.anchorC,selection.focusC),
      er:Math.max(selection.anchorR,selection.focusR),
      ec:Math.max(selection.anchorC,selection.focusC),
    };
    if(base.sr===base.er && base.sc===base.ec){
      const m=mergeAnchorMap.get(`${base.sr}:${base.sc}`)??mergeSlaveMap.get(`${base.sr}:${base.sc}`);
      if(m)return m;
    }
    return base;
  }

  function updateFormulaBarAndStats(){
    const s=currentSheet();
    if(!s){
      nameBox.value='';
      fxInput.value='';
      typeBadge.textContent='';
      openLinkBtn.hidden=true;
      statsBar.textContent='No sheets';
      return;
    }

    const bounds=selectionBounds();
    const isSingle=bounds.sr===bounds.er && bounds.sc===bounds.ec;
    nameBox.value=isSingle
      ?cellAddress(bounds.sr,bounds.sc)
      :`${cellAddress(bounds.sr,bounds.sc)}:${cellAddress(bounds.er,bounds.ec)}`;

    const cell=cellMap.get(`${selection.focusR}:${selection.focusC}`);
    if(cell){
      fxInput.value=cell.f?`=${cell.f}`:cell.v;
      const tags:string[]=[];
      if(cell.f)tags.push('FORMULA');
      if(cell.t!=='empty' && cell.t!=='formula')tags.push(cell.t.toUpperCase());
      if(cell.nf)tags.push(cell.nf);
      if(cell.note)tags.push('NOTE');
      typeBadge.textContent=tags.join(' · ');
      openLinkBtn.hidden=!cell.link;
      if(cell.link)openLinkBtn.title=`Open ${cell.link}`;
    }else{
      fxInput.value='';
      typeBadge.textContent='';
      openLinkBtn.hidden=true;
    }

    // Sheet size + live selection statistics
    const dimText=s.rowCount===0 && s.colCount===0
      ?'0 rows × 0 columns (empty sheet)'
      :`${s.rowCount.toLocaleString()} rows × ${s.colCount.toLocaleString()} cols`;

    let nonEmpty=0;
    let numCount=0;
    let sum=0;
    let min=Infinity;
    let max=-Infinity;
    const totalSelected=(bounds.er-bounds.sr+1)*(bounds.ec-bounds.sc+1);
    if(totalSelected>1 && totalSelected<=50000){
      for(let r=bounds.sr;r<=bounds.er;r++){
        for(let c=bounds.sc;c<=bounds.ec;c++){
          const item=cellMap.get(`${r}:${c}`);
          if(!item || (item.v==='' && item.raw===undefined))continue;
          nonEmpty++;
          if(item.t==='number' && typeof item.raw==='number' && Number.isFinite(item.raw)){
            numCount++;
            sum+=item.raw;
            if(item.raw<min)min=item.raw;
            if(item.raw>max)max=item.raw;
          }
        }
      }
    }

    const statParts=[dimText];
    if(totalSelected>1){
      statParts.push(`Count: ${nonEmpty.toLocaleString()}`);
      if(numCount>0){
        const avg=sum/numCount;
        const fmt=(n:number)=>Number.isInteger(n)?n.toLocaleString():n.toLocaleString(undefined,{maximumFractionDigits:4});
        statParts.push(`Sum: ${fmt(sum)}`);
        statParts.push(`Avg: ${fmt(avg)}`);
        statParts.push(`Min: ${fmt(min)}`);
        statParts.push(`Max: ${fmt(max)}`);
      }
    }
    statsBar.textContent=statParts.join('  ·  ');
  }

  function applySelectionHighlight(){
    const bounds=selectionBounds();
    for(const td of tbody.querySelectorAll<HTMLElement>('td[data-r][data-c]')){
      const r=Number(td.dataset.r);
      const c=Number(td.dataset.c);
      const inside=r>=bounds.sr && r<=bounds.er && c>=bounds.sc && c<=bounds.ec;
      const isFocus=r===selection.focusR && c===selection.focusC;
      td.classList.toggle('sheet-selected',inside);
      td.classList.toggle('sheet-anchor',isFocus);
      td.setAttribute('aria-selected',String(inside));
      td.tabIndex=isFocus?0:-1;
    }
    for(const th of thead.querySelectorAll<HTMLElement>('th[data-col]')){
      const c=Number(th.dataset.col);
      th.classList.toggle('sheet-header-active',c>=bounds.sc && c<=bounds.ec);
    }
    for(const th of tbody.querySelectorAll<HTMLElement>('th[data-row]')){
      const r=Number(th.dataset.row);
      th.classList.toggle('sheet-header-active',r>=bounds.sr && r<=bounds.er);
    }
    updateFormulaBarAndStats();
  }

  function scrollCellIntoView(r:number, c:number){
    const s=currentSheet();
    if(!s)return;
    const existing=tbody.querySelector<HTMLElement>(`td[data-r="${r}"][data-c="${c}"]`);
    if(existing){
      existing.scrollIntoView({block:'nearest',inline:'nearest'});
      return;
    }
    // Row is outside current virtual window — jump scrollTop near target row first.
    const visIdx=visibleRowIndices.indexOf(r);
    if(visIdx>=0){
      const targetTop=cumRowTop[visIdx];
      const frozenH=Array.from({length:s.frozenRows},(_,i)=>getRowHeight(i)).reduce((a,b)=>a+b,0);
      gridWrap.scrollTop=Math.max(0,targetTop-frozenH-60);
      renderVisibleWindow(true);
    }
    const after=tbody.querySelector<HTMLElement>(`td[data-r="${r}"][data-c="${c}"]`);
    after?.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  function setSelection(next:Selection, focusGrid=false, ensureVisible=true){
    const maxR=Math.max(0,activeGridRows-1);
    const maxC=Math.max(0,activeGridCols-1);
    selection={
      anchorR:Math.max(0,Math.min(maxR,next.anchorR)),
      anchorC:Math.max(0,Math.min(maxC,next.anchorC)),
      focusR:Math.max(0,Math.min(maxR,next.focusR)),
      focusC:Math.max(0,Math.min(maxC,next.focusC)),
    };
    if(ensureVisible)scrollCellIntoView(selection.focusR,selection.focusC);
    applySelectionHighlight();
    if(focusGrid){
      const cellEl=tbody.querySelector<HTMLElement>(`td[data-r="${selection.focusR}"][data-c="${selection.focusC}"]`);
      if(cellEl)cellEl.focus({preventScroll:true});
      else gridWrap.focus({preventScroll:true});
    }
  }

  function createRowElement(r:number, s:SheetView, frozenTopPx:number|undefined, frozenLeftOffsets:Map<number,number>):HTMLTableRowElement {
    const tr=el('tr');
    const rowH=getRowHeight(r);
    tr.style.height=`${rowH}px`;
    const isFrozenRow=frozenTopPx!==undefined;
    const isLastFrozenRow=s.frozenRows>0 && r===s.frozenRows-1;
    if(isFrozenRow)tr.classList.add('sheet-frozen-row');
    if(isLastFrozenRow)tr.classList.add('sheet-freeze-row-edge');

    const rowTh=el('th','sheet-row-header',String(r+1));
    rowTh.scope='row';
    rowTh.dataset.row=String(r);
    if(hiddenRowSet.has(r))rowTh.classList.add('sheet-hidden-indicator');
    if(isFrozenRow)rowTh.style.top=`${frozenTopPx}px`;
    rowTh.onclick=e=>{
      e.preventDefault();
      setSelection({
        anchorR:e.shiftKey?selection.anchorR:r,
        anchorC:0,
        focusR:r,
        focusC:Math.max(0,activeGridCols-1),
      },true,false);
    };
    tr.append(rowTh);

    const bounds=selectionBounds();
    const activeMatch=matchIndex>=0?matches[matchIndex]:undefined;

    for(let vi=0;vi<visibleColIndices.length;vi++){
      const c=visibleColIndices[vi];
      const coord=`${r}:${c}`;
      if(mergeSlaveMap.has(coord))continue;

      const td=el('td','sheet-cell');
      td.dataset.r=String(r);
      td.dataset.c=String(c);

      const merge=mergeAnchorMap.get(coord);
      if(merge){
        // Count visible columns and visible rows inside the merge span.
        let colSpan=0;
        for(let mc=merge.sc;mc<=merge.ec;mc++){
          if(!hiddenColSet.has(mc))colSpan++;
        }
        let rowSpan=0;
        for(let mr=merge.sr;mr<=merge.er;mr++){
          if(!hiddenRowSet.has(mr))rowSpan++;
        }
        if(colSpan>1)td.colSpan=colSpan;
        if(rowSpan>1)td.rowSpan=rowSpan;
      }

      const frozenLeft=frozenLeftOffsets.get(c);
      if(frozenLeft!==undefined){
        td.classList.add('sheet-frozen-col');
        td.style.left=`${frozenLeft}px`;
        if(c===s.frozenCols-1)td.classList.add('sheet-freeze-col-edge');
      }
      if(isFrozenRow){
        td.style.top=`${frozenTopPx}px`;
      }

      const cell=cellMap.get(coord);
      if(cell){
        if(cell.s!==undefined && styleCssCache[cell.s]){
          td.style.cssText+=(td.style.cssText?';':'')+styleCssCache[cell.s];
        }
        const style=cell.s!==undefined?s.styles[cell.s]:undefined;
        // Default alignment by data type when no explicit hAlign is set.
        if(!style?.hAlign){
          if(cell.t==='number'||cell.t==='date')td.classList.add('sheet-align-right');
          else if(cell.t==='boolean'||cell.t==='error')td.classList.add('sheet-align-center');
        }
        if(cell.t==='error')td.classList.add('sheet-cell-error');

        const shouldWrap=wrapMode==='wrap' || (wrapMode==='auto' && Boolean(style?.wrapText));
        td.classList.toggle('sheet-wrap',shouldWrap);

        if(cell.link){
          td.classList.add('sheet-has-link');
          const a=el('a','sheet-link',cell.v||cell.link);
          a.href=cell.link;
          a.title=`${cell.link}\nClick to open externally`;
          a.onclick=e=>{
            e.preventDefault();
            e.stopPropagation();
            setSelection({anchorR:r,anchorC:c,focusR:r,focusC:c},false,false);
            api.postMessage({type:'sheetLink',url:cell.link});
          };
          td.append(a);
        }else{
          td.textContent=cell.v;
        }

        if(cell.note){
          td.classList.add('sheet-has-note');
          const marker=el('span','sheet-note-marker');
          marker.setAttribute('aria-label',`Note: ${cell.note}`);
          td.append(marker);
        }
        if(cell.f){
          td.classList.add('sheet-has-formula');
        }

        const tooltipParts:string[]=[];
        if(cell.f)tooltipParts.push(`=${cell.f}`);
        if(cell.note)tooltipParts.push(`Note: ${cell.note}`);
        if(cell.v.length>60)tooltipParts.push(cell.v);
        if(tooltipParts.length)td.title=tooltipParts.join('\n');
      }

      if(matchSet.has(coord)){
        td.classList.add('sheet-search-match');
        if(activeMatch && activeMatch.r===r && activeMatch.c===c)td.classList.add('sheet-search-active');
      }

      const inside=r>=bounds.sr && r<=bounds.er && c>=bounds.sc && c<=bounds.ec;
      const isFocus=r===selection.focusR && c===selection.focusC;
      if(inside)td.classList.add('sheet-selected');
      if(isFocus)td.classList.add('sheet-anchor');
      td.setAttribute('aria-selected',String(inside));
      td.tabIndex=isFocus?0:-1;

      tr.append(td);
    }

    return tr;
  }

  function computeFrozenOffsets(s:SheetView):{frozenTops:number[];frozenLefts:Map<number,number>} {
    const headerH=28;
    const frozenTops:number[]=[];
    let top=headerH;
    for(let r=0;r<s.frozenRows;r++){
      if(hiddenRowSet.has(r)){frozenTops.push(top);continue;}
      frozenTops.push(top);
      top+=getRowHeight(r);
    }
    const frozenLefts=new Map<number,number>();
    let left=ROW_HEADER_WIDTH;
    for(const c of visibleColIndices){
      if(c>=s.frozenCols)break;
      frozenLefts.set(c,left);
      left+=getColWidth(c);
    }
    return {frozenTops,frozenLefts};
  }

  function renderVisibleWindow(force=false){
    const s=currentSheet();
    if(!s){tbody.replaceChildren();return;}

    const {frozenTops,frozenLefts}=computeFrozenOffsets(s);
    const useVirtual=visibleRowIndices.length>VIRTUAL_THRESHOLD;
    let winStart=0;
    let winEnd=visibleRowIndices.length-1;

    if(useVirtual){
      const scrollTop=gridWrap.scrollTop;
      const viewH=Math.max(400,gridWrap.clientHeight);
      // Binary search first visible row >= scrollTop
      let lo=0, hi=visibleRowIndices.length-1;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(cumRowTop[mid+1]<scrollTop)lo=mid+1;
        else hi=mid;
      }
      const rawStart=Math.max(0,lo-BUFFER_ROWS);
      let endIdx=lo;
      while(endIdx<visibleRowIndices.length-1 && cumRowTop[endIdx]<scrollTop+viewH)endIdx++;
      const rawEnd=Math.min(visibleRowIndices.length-1,endIdx+BUFFER_ROWS);

      if(!force && renderedWinStart>=0 && rawStart>=renderedWinStart+8 && rawEnd<=renderedWinEnd-8){
        return;
      }
      winStart=rawStart;
      winEnd=rawEnd;

      // Expand window boundaries so merged cells spanning across the boundary stay intact.
      const startRowNum=visibleRowIndices[winStart];
      const endRowNum=visibleRowIndices[winEnd];
      for(const m of s.merges){
        if(m.sr<startRowNum && m.er>=startRowNum){
          const idx=visibleRowIndices.indexOf(m.sr);
          if(idx>=0 && idx<winStart)winStart=idx;
        }
        if(m.sr<=endRowNum && m.er>endRowNum){
          const idx=visibleRowIndices.indexOf(m.er);
          if(idx>winEnd)winEnd=idx;
        }
      }
    }else if(!force && renderedWinStart===0 && renderedWinEnd===winEnd){
      return;
    }

    renderedWinStart=winStart;
    renderedWinEnd=winEnd;

    const frag=document.createDocumentFragment();

    // Always render pinned frozen rows at top.
    for(let r=0;r<s.frozenRows;r++){
      if(hiddenRowSet.has(r))continue;
      frag.append(createRowElement(r,s,frozenTops[r],frozenLefts));
    }

    if(visibleRowIndices.length>0){
      const topPad=useVirtual?cumRowTop[winStart]:0;
      if(topPad>0){
        const spacer=el('tr','sheet-spacer');
        const td=el('td');
        td.colSpan=visibleColIndices.length+1;
        td.style.height=`${topPad}px`;
        spacer.append(td);
        frag.append(spacer);
      }

      for(let i=winStart;i<=winEnd;i++){
        const r=visibleRowIndices[i];
        frag.append(createRowElement(r,s,undefined,frozenLefts));
      }

      const bottomPad=useVirtual?Math.max(0,totalBodyHeight-cumRowTop[winEnd+1]):0;
      if(bottomPad>0){
        const spacer=el('tr','sheet-spacer');
        const td=el('td');
        td.colSpan=visibleColIndices.length+1;
        td.style.height=`${bottomPad}px`;
        spacer.append(td);
        frag.append(spacer);
      }
    }

    tbody.replaceChildren(frag);
  }

  function renderColgroupAndHeader(){
    const s=currentSheet();
    colgroup.replaceChildren();
    thead.replaceChildren();
    if(!s)return;

    const rowCol=el('col');
    rowCol.style.width=`${ROW_HEADER_WIDTH}px`;
    colgroup.append(rowCol);

    const {frozenLefts}=computeFrozenOffsets(s);
    const hr=el('tr');
    const corner=el('th','sheet-corner-header','');
    corner.title='Select all cells';
    corner.setAttribute('aria-label','Select all cells');
    corner.onclick=()=>{
      setSelection({anchorR:0,anchorC:0,focusR:Math.max(0,activeGridRows-1),focusC:Math.max(0,activeGridCols-1)},true,false);
    };
    hr.append(corner);

    for(let vi=0;vi<visibleColIndices.length;vi++){
      const c=visibleColIndices[vi];
      const w=getColWidth(c);
      const col=el('col');
      col.style.width=`${w}px`;
      colgroup.append(col);

      const th=el('th','sheet-col-header');
      th.scope='col';
      th.dataset.col=String(c);
      if(hiddenColSet.has(c))th.classList.add('sheet-hidden-indicator');
      const frozenLeft=frozenLefts.get(c);
      if(frozenLeft!==undefined){
        th.classList.add('sheet-frozen-col');
        th.style.left=`${frozenLeft}px`;
        if(c===s.frozenCols-1)th.classList.add('sheet-freeze-col-edge');
      }

      const labelBtn=el('button','sheet-col-label',columnLabel(c));
      labelBtn.type='button';
      labelBtn.title=`Select column ${columnLabel(c)}`;
      labelBtn.onclick=e=>{
        e.preventDefault();
        setSelection({
          anchorR:0,
          anchorC:e.shiftKey?selection.anchorC:c,
          focusR:Math.max(0,activeGridRows-1),
          focusC:c,
        },true,false);
      };

      const resize=el('span','sheet-col-resize');
      resize.tabIndex=0;
      resize.setAttribute('role','separator');
      resize.setAttribute('aria-label',`Resize column ${columnLabel(c)}`);
      resize.setAttribute('aria-orientation','vertical');
      const setWidth=(nextW:number)=>{
        const clamped=Math.max(36,Math.min(640,Math.round(nextW)));
        customWidths[s.name]??={};
        customWidths[s.name][c]=clamped;
        col.style.width=`${clamped}px`;
        // Re-sync frozen column offsets if a frozen column was resized.
        if(c<s.frozenCols)renderTableFull();
      };
      resize.onpointerdown=e=>{
        e.preventDefault();
        e.stopPropagation();
        resize.setPointerCapture(e.pointerId);
        const startX=e.clientX;
        const startW=getColWidth(c);
        resize.onpointermove=move=>setWidth(startW+(move.clientX-startX)/zoom);
        resize.onpointerup=()=>{resize.onpointermove=null;persist();};
      };
      resize.ondblclick=e=>{
        e.preventDefault();
        e.stopPropagation();
        let maxLen=4;
        for(const cell of s.cells){
          if(cell.c===c){
            const first=cell.v.split(/\r?\n/,1)[0]??'';
            if(first.length>maxLen)maxLen=first.length;
          }
        }
        setWidth(Math.min(480,Math.max(64,maxLen*8+24)));
        persist();
      };
      resize.onkeydown=e=>{
        if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
          e.preventDefault();
          setWidth(getColWidth(c)+(e.key==='ArrowRight'?16:-16));
          persist();
        }
      };

      th.append(labelBtn,resize);
      hr.append(th);
    }

    thead.append(hr);
  }

  function renderTableFull(){
    gridWrap.classList.toggle('sheet-no-gridlines',!effectiveGridLines());
    renderColgroupAndHeader();
    renderedWinStart=-1;
    renderedWinEnd=-1;
    renderVisibleWindow(true);
    applySelectionHighlight();
  }

  function renderTabs(){
    tabBar.replaceChildren();
    workbook.sheets.forEach((s,idx)=>{
      if(s.state!=='visible' && !showHidden)return;
      const tab=el('button',`tab sheet-tab ${idx===activeIndex?'selected':''}`);
      tab.type='button';
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-selected',String(idx===activeIndex));
      if(s.tabColor)tab.style.borderBottomColor=s.tabColor;
      const nameSpan=el('span','sheet-tab-name',s.name);
      tab.append(nameSpan);
      if(s.state!=='visible'){
        const badge=el('span','sheet-tab-hidden','hidden');
        tab.append(badge);
      }
      tab.onclick=()=>{
        if(idx===activeIndex)return;
        activeIndex=idx;
        selection={anchorR:0,anchorC:0,focusR:0,focusC:0};
        gridWrap.scrollTop=0;
        gridWrap.scrollLeft=0;
        buildSheetModel();
        updateSearchMatches(false);
        updateToggleButtons();
        updateNotice();
        renderTabs();
        renderTableFull();
        persist();
      };
      tabBar.append(tab);
    });
  }

  function updateSearchMatches(jumpToFirst=true){
    const s=currentSheet();
    const q=searchInput.value.trim().toLowerCase();
    matches=[];
    matchSet=new Set();
    matchIndex=-1;
    if(s && q){
      for(const cell of s.cells){
        if(hiddenRowSet.has(cell.r)||hiddenColSet.has(cell.c))continue;
        if(cell.v.toLowerCase().includes(q)||(cell.f && cell.f.toLowerCase().includes(q))){
          matches.push({r:cell.r,c:cell.c});
          matchSet.add(`${cell.r}:${cell.c}`);
        }
      }
      matches.sort((a,b)=>a.r===b.r?a.c-b.c:a.r-b.r);
    }
    prevMatchBtn.disabled=matches.length===0;
    nextMatchBtn.disabled=matches.length===0;
    if(matches.length>0 && jumpToFirst){
      matchIndex=0;
      const first=matches[0];
      setSelection({anchorR:first.r,anchorC:first.c,focusR:first.r,focusC:first.c},false,true);
    }
    matchCount.textContent=q?(matches.length?`${matchIndex+1} / ${matches.length}`:'0 / 0'):'';
    renderVisibleWindow(true);
  }

  function jumpMatch(delta:number){
    if(!matches.length)return;
    matchIndex=(matchIndex+delta+matches.length)%matches.length;
    matchCount.textContent=`${matchIndex+1} / ${matches.length}`;
    const m=matches[matchIndex];
    setSelection({anchorR:m.r,anchorC:m.c,focusR:m.r,focusC:m.c},false,true);
    renderVisibleWindow(true);
  }

  function copyText(text:string){
    api.postMessage({type:'sheetCopy',text});
    if(navigator.clipboard?.writeText){
      void navigator.clipboard.writeText(text).catch(()=>{});
    }
  }

  function copySelection(){
    const bounds=selectionBounds();
    const lines:string[]=[];
    let len=0;
    for(let r=bounds.sr;r<=bounds.er;r++){
      if(hiddenRowSet.has(r))continue;
      const rowVals:string[]=[];
      for(let c=bounds.sc;c<=bounds.ec;c++){
        if(hiddenColSet.has(c))continue;
        const val=cellMap.get(`${r}:${c}`)?.v??'';
        len+=val.length;
        if(len>6*1024*1024){
          setNotice('Selection too large to copy. Export the sheet instead.',true);
          return;
        }
        rowVals.push(val);
      }
      lines.push(rowVals.join('\t'));
    }
    copyText(lines.join('\n'));
  }

  function triggerExport(format:'csv'|'json'){
    exportPopup.hidden=true;
    exportBtn.setAttribute('aria-expanded','false');
    const s=currentSheet();
    if(!s)return;
    const content=format==='csv'?sheetToCsv(s):sheetToJson(s);
    api.postMessage({type:'sheetExport',format,sheetName:s.name,content});
  }

  function openInspector(){
    const s=currentSheet();
    if(!s)return;
    const addr=cellAddress(selection.focusR,selection.focusC);
    const cell=activeCell();
    inspectTitle.textContent=`${s.name} · ${addr}`;
    inspectMeta.replaceChildren();
    const addMeta=(label:string,val:string)=>{
      inspectMeta.append(el('dt','',label),el('dd','',val));
    };
    addMeta('Type',cell?cell.t.toUpperCase():'EMPTY');
    if(cell?.f)addMeta('Formula',`=${cell.f}`);
    if(cell?.nf)addMeta('Number format',cell.nf);
    if(cell?.raw!==undefined && String(cell.raw)!==cell.v)addMeta('Raw value',String(cell.raw));
    if(cell?.link)addMeta('Hyperlink',cell.link);
    if(cell?.note)addMeta('Comment / Note',cell.note);
    inspectBody.textContent=cell?.v||'(Empty cell)';
    inspectFormulaCopy.hidden=!cell?.f;
    inspectLinkBtn.hidden=!cell?.link;
    if(!dialog.open)dialog.showModal();
  }

  // Event listeners
  searchInput.oninput=()=>updateSearchMatches(true);
  searchInput.onkeydown=e=>{
    if(e.key==='Enter'){
      e.preventDefault();
      jumpMatch(e.shiftKey?-1:1);
    }else if(e.key==='Escape'){
      searchInput.value='';
      updateSearchMatches(false);
      gridWrap.focus();
    }
  };

  nameBox.onkeydown=e=>{
    if(e.key==='Enter'){
      e.preventDefault();
      const range=parseRangeAddress(nameBox.value);
      if(range){
        setSelection({anchorR:range.sr,anchorC:range.sc,focusR:range.er,focusC:range.ec},true,true);
      }else{
        const single=parseCellAddress(nameBox.value);
        if(single)setSelection({anchorR:single.r,anchorC:single.c,focusR:single.r,focusC:single.c},true,true);
        else updateFormulaBarAndStats();
      }
    }else if(e.key==='Escape'){
      updateFormulaBarAndStats();
      gridWrap.focus();
    }
  };

  gridWrap.addEventListener('scroll',()=>{
    if(visibleRowIndices.length<=VIRTUAL_THRESHOLD)return;
    if(rafId)return;
    rafId=requestAnimationFrame(()=>{
      rafId=0;
      renderVisibleWindow(false);
    });
  },{signal});

  gridWrap.addEventListener('wheel',e=>{
    if(!(e.ctrlKey||e.metaKey))return;
    e.preventDefault();
    const steps=[0.75,0.9,1,1.15,1.25,1.5,2];
    let idx=steps.findIndex(v=>Math.abs(v-zoom)<0.05);
    if(idx<0)idx=2;
    idx=Math.max(0,Math.min(steps.length-1,idx+(e.deltaY<0?1:-1)));
    zoom=steps[idx];
    zoomSelect.value=String(zoom);
    applyZoom();
    persist();
  },{passive:false,signal});

  tbody.addEventListener('pointerdown',e=>{
    const td=(e.target as HTMLElement).closest<HTMLElement>('td[data-r][data-c]');
    if(!td || e.button!==0)return;
    if((e.target as HTMLElement).closest('a.sheet-link'))return;
    const r=Number(td.dataset.r);
    const c=Number(td.dataset.c);
    draggingSelection=true;
    setSelection({
      anchorR:e.shiftKey?selection.anchorR:r,
      anchorC:e.shiftKey?selection.anchorC:c,
      focusR:r,
      focusC:c,
    },true,false);
  },{signal});

  tbody.addEventListener('pointermove',e=>{
    if(!draggingSelection)return;
    const td=(e.target as HTMLElement).closest<HTMLElement>('td[data-r][data-c]');
    if(!td)return;
    const r=Number(td.dataset.r);
    const c=Number(td.dataset.c);
    if(r===selection.focusR && c===selection.focusC)return;
    setSelection({...selection,focusR:r,focusC:c},false,false);
  },{signal});

  window.addEventListener('pointerup',()=>{draggingSelection=false;},{signal});

  tbody.addEventListener('dblclick',e=>{
    const td=(e.target as HTMLElement).closest<HTMLElement>('td[data-r][data-c]');
    if(!td)return;
    const r=Number(td.dataset.r);
    const c=Number(td.dataset.c);
    setSelection({anchorR:r,anchorC:c,focusR:r,focusC:c},false,false);
    openInspector();
  },{signal});

  gridWrap.addEventListener('keydown',e=>{
    if((e.target as HTMLElement).closest('thead'))return;
    const mod=e.ctrlKey||e.metaKey;
    if(mod && e.key.toLowerCase()==='c'){
      e.preventDefault();
      copySelection();
      return;
    }
    if(mod && e.key.toLowerCase()==='f'){
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if(mod && e.key==='0'){
      e.preventDefault();
      zoom=1;
      zoomSelect.value='1';
      applyZoom();
      persist();
      return;
    }
    if(e.key==='Enter'||e.key==='F2'){
      e.preventDefault();
      openInspector();
      return;
    }

    let dr=0, dc=0;
    if(e.key==='ArrowDown')dr=1;
    else if(e.key==='ArrowUp')dr=-1;
    else if(e.key==='ArrowRight')dc=1;
    else if(e.key==='ArrowLeft')dc=-1;
    else if(e.key==='Tab'){dc=e.shiftKey?-1:1;}
    else if(e.key==='PageDown')dr=20;
    else if(e.key==='PageUp')dr=-20;
    else if(e.key==='Home'){
      e.preventDefault();
      const targetR=mod?0:selection.focusR;
      const targetC=visibleColIndices[0]??0;
      setSelection({
        anchorR:e.shiftKey?selection.anchorR:targetR,
        anchorC:e.shiftKey?selection.anchorC:targetC,
        focusR:targetR,
        focusC:targetC,
      },true,true);
      return;
    }else if(e.key==='End'){
      e.preventDefault();
      const targetR=mod?Math.max(0,activeGridRows-1):selection.focusR;
      const targetC=visibleColIndices[visibleColIndices.length-1]??0;
      setSelection({
        anchorR:e.shiftKey?selection.anchorR:targetR,
        anchorC:e.shiftKey?selection.anchorC:targetC,
        focusR:targetR,
        focusC:targetC,
      },true,true);
      return;
    }else{
      return;
    }

    e.preventDefault();
    let nr=selection.focusR+dr;
    while(nr>=0 && nr<activeGridRows && hiddenRowSet.has(nr))nr+=dr>=0?1:-1;
    nr=Math.max(0,Math.min(activeGridRows-1,nr));

    let nc=selection.focusC+dc;
    while(nc>=0 && nc<activeGridCols && hiddenColSet.has(nc))nc+=dc>=0?1:-1;
    nc=Math.max(0,Math.min(activeGridCols-1,nc));

    setSelection({
      anchorR:e.shiftKey?selection.anchorR:nr,
      anchorC:e.shiftKey?selection.anchorC:nc,
      focusR:nr,
      focusC:nc,
    },true,true);
  },{signal});

  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='f'){
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }else if(e.key==='Escape'){
      exportPopup.hidden=true;
      exportBtn.setAttribute('aria-expanded','false');
    }
  },{signal});

  document.addEventListener('pointerdown',e=>{
    if(!exportHost.contains(e.target as Node)){
      exportPopup.hidden=true;
      exportBtn.setAttribute('aria-expanded','false');
    }
  },{signal});

  // Initial render
  applySheetThemeClass();
  applyZoom();
  buildSheetModel();
  updateToggleButtons();
  updateNotice();
  renderTabs();
  renderTableFull();

  function message(m:unknown){
    if(!m || typeof m!=='object')return;
    const msg=m as {type?:string;message?:string;error?:boolean};
    if(msg.type==='sheetNotice' && typeof msg.message==='string'){
      setNotice(msg.message,Boolean(msg.error));
    }
  }

  return {
    message,
    dispose:()=>{
      abort.abort();
      if(rafId)cancelAnimationFrame(rafId);
      if(dialog.open)dialog.close();
    },
  };
}
