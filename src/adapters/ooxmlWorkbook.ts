import JSZip from 'jszip';
import {XMLParser, XMLValidator} from 'fast-xml-parser';
import {posix} from 'node:path';
import type {ParseContext} from '../core/types';
import {
  MAX_SHEETS,
  MAX_SHEET_COLS,
  parseCellAddress,
  parseRangeAddress,
  type SheetCell,
  type SheetCellStyle,
  type SheetCellType,
  type SheetMerge,
  type SheetView,
  type WorkbookPreview,
} from '../core/spreadsheet';
import {
  MAX_ZIP_EXPANDED_BYTES,
  MAX_ZIP_PART_BYTES,
  checkZipDeclaredBudget,
  readZipEntryBounded,
  verifyZipStreamBudget,
  type ZipBudgetTracker,
} from '../core/zipBudget';
import {
  MAX_CELL_TEXT,
  clamp,
  estimateColumnWidths,
  excelSerialToIso,
  formatWithNumFmt,
  isDateFormat,
  isOle2Header,
  makeBorderSide,
  parseThemePalette,
  propagateMergedBorders,
  resolveColor,
  sanitizeFontFamily,
  sanitizeUrl,
  StyleInterner,
  type RawColor,
} from '../core/spreadsheetStyles';

const ARRAY_TAGS = new Set([
  'sheet', 'row', 'c', 'col', 'mergeCell', 'hyperlink',
  'comment', 'author', 'si', 'r', 'numFmt', 'font', 'fill',
  'border', 'xf', 'Relationship', 'pane',
]);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  isArray: name => ARRAY_TAGS.has(name),
});

const BUILTIN_NUM_FMTS: Readonly<Record<number, string>> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  14: 'mm-dd-yy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
  37: '#,##0 ;(#,##0)',
  38: '#,##0 ;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mmss.0',
  48: '##0.0E+0',
  49: '@',
};

interface RelTarget {
  target: string;
  type: string;
  external: boolean;
}

interface ParsedXf {
  numFmt?: string;
  style: SheetCellStyle;
}

interface SharedFormulaEntry {
  baseR: number;
  baseC: number;
  formula: string;
}

type XmlObj = Record<string, unknown>;

function asArray<T>(val: unknown): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? (val as T[]) : [val as T];
}

function asObj(val: unknown): XmlObj | undefined {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as XmlObj) : undefined;
}

function attr(node: XmlObj | undefined, name: string): string | undefined {
  const val = node?.[`@_${name}`];
  return typeof val === 'string' ? val : undefined;
}

function unescapeExcelXml(text: string): string {
  return text.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function xmlPlainText(node: unknown): string {
  if (typeof node === 'string') return unescapeExcelXml(node);
  if (Array.isArray(node)) return node.map(xmlPlainText).join('');
  const obj = asObj(node);
  if (!obj) return '';
  if (typeof obj['#text'] === 'string') return unescapeExcelXml(obj['#text']);
  if ('r' in obj) return asArray(obj.r).map(run => xmlPlainText(asObj(run)?.t ?? run)).join('');
  if ('t' in obj) return xmlPlainText(obj.t);
  return '';
}

function xmlBoolProp(node: unknown): boolean {
  if (node === undefined || node === null) return false;
  if (typeof node === 'string') return node !== '0' && node !== 'false';
  const obj = asObj(node);
  if (!obj) return false;
  const v = attr(obj, 'val');
  return v === undefined ? true : v !== '0' && v !== 'false';
}

function parseColorNode(node: unknown): RawColor | undefined {
  const obj = asObj(node);
  if (!obj) return undefined;
  const autoAttr = attr(obj, 'auto');
  const rgb = attr(obj, 'rgb');
  const theme = attr(obj, 'theme');
  const tint = attr(obj, 'tint');
  const indexed = attr(obj, 'indexed');
  return {
    auto: autoAttr === '1' || autoAttr === 'true',
    rgb,
    theme: theme !== undefined && Number.isFinite(Number(theme)) ? Number(theme) : undefined,
    tint: tint !== undefined && Number.isFinite(Number(tint)) ? Number(tint) : undefined,
    indexed: indexed !== undefined && Number.isFinite(Number(indexed)) ? Number(indexed) : undefined,
  };
}

function parseXmlDocument(source: string): XmlObj {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
    throw new Error('Document type declarations are not supported in workbooks.');
  }
  if (XMLValidator.validate(source) !== true) {
    throw new Error('Workbook contains invalid XML.');
  }
  return (asObj(xmlParser.parse(source)) ?? {});
}

class WorkbookZipReader {
  private readonly budget: ZipBudgetTracker = {expanded: 0};
  private readonly decoder = new TextDecoder('utf-8');

  constructor(private readonly zip: JSZip) {}

  file(path: string): JSZip.JSZipObject | undefined {
    const clean = path.replace(/^\/+/, '');
    const exact = this.zip.file(clean);
    if (exact) return exact;
    const lower = clean.toLowerCase();
    const match = Object.keys(this.zip.files).find(k => !this.zip.files[k].dir && k.toLowerCase() === lower);
    return match ? this.zip.files[match] : undefined;
  }

  async readText(path: string): Promise<string | undefined> {
    const entry = this.file(path);
    if (!entry) return undefined;
    const bytes = await readZipEntryBounded(entry, this.budget, {
      maxPartBytes: MAX_ZIP_PART_BYTES,
      maxExpandedBytes: MAX_ZIP_EXPANDED_BYTES,
      label: 'Workbook',
    });
    return this.decoder.decode(bytes);
  }

  async readXml(path: string): Promise<XmlObj | undefined> {
    const text = await this.readText(path);
    return text !== undefined ? parseXmlDocument(text) : undefined;
  }

  async readRels(partPath: string): Promise<Map<string, RelTarget>> {
    const dir = posix.dirname(partPath);
    const relPath = dir === '.' ? `_rels/${posix.basename(partPath)}.rels` : posix.join(dir, '_rels', `${posix.basename(partPath)}.rels`);
    const doc = await this.readXml(relPath);
    const map = new Map<string, RelTarget>();
    const list = asObj(doc?.Relationships)?.Relationship;
    for (const rel of asArray<XmlObj>(list)) {
      const id = attr(rel, 'Id');
      const rawTarget = attr(rel, 'Target');
      const type = (attr(rel, 'Type') ?? '').split('/').pop() ?? '';
      const external = attr(rel, 'TargetMode') === 'External';
      if (!id || rawTarget === undefined) continue;
      let target = rawTarget;
      if (!external) {
        try {
          target = decodeURIComponent(rawTarget);
        } catch {
          throw new Error('Invalid workbook relationship.');
        }
        target = target.startsWith('/')
          ? posix.normalize(target.slice(1))
          : posix.normalize(dir === '.' ? target : posix.join(dir, target));
        if (target.startsWith('../') || target.includes('\\') || target.includes('\0') || /^[a-z]+:/i.test(target)) {
          throw new Error('Invalid workbook relationship path.');
        }
      }
      map.set(id, {target, type, external});
    }
    return map;
  }
}

function parseSharedStrings(doc: XmlObj | undefined): string[] {
  const sst = asObj(doc?.sst);
  if (!sst) return [];
  return asArray<XmlObj>(sst.si).map(si => xmlPlainText(si));
}

function parseStyles(doc: XmlObj | undefined, themePalette: readonly string[]): ParsedXf[] {
  const root = asObj(doc?.styleSheet);
  if (!root) return [{style: {}}];

  const numFmts = new Map<number, string>();
  for (const [id, code] of Object.entries(BUILTIN_NUM_FMTS)) numFmts.set(Number(id), code);
  for (const nf of asArray<XmlObj>(asObj(root.numFmts)?.numFmt)) {
    const id = Number(attr(nf, 'numFmtId'));
    const code = attr(nf, 'formatCode');
    if (Number.isInteger(id) && code !== undefined) numFmts.set(id, unescapeExcelXml(code));
  }

  const fonts: SheetCellStyle[] = asArray<XmlObj>(asObj(root.fonts)?.font).map(f => {
    const out: SheetCellStyle = {};
    const name = attr(asObj(f.name), 'val');
    if (name && name !== 'Calibri') out.fontFamily = sanitizeFontFamily(name);
    const sz = Number(attr(asObj(f.sz), 'val'));
    if (Number.isFinite(sz) && sz !== 11) out.fontSize = sz;
    if (xmlBoolProp(f.b)) out.bold = true;
    if (xmlBoolProp(f.i)) out.italic = true;
    if (xmlBoolProp(f.u)) out.underline = true;
    if (xmlBoolProp(f.strike)) out.strike = true;
    const color = resolveColor(parseColorNode(f.color), themePalette, true);
    if (color) out.color = color;
    return out;
  });

  const fills: SheetCellStyle[] = asArray<XmlObj>(asObj(root.fills)?.fill).map(fill => {
    const pattern = asObj(fill.patternFill);
    const patternType = attr(pattern, 'patternType');
    if (!pattern || !patternType || patternType === 'none') return {};
    const bgColor = resolveColor(parseColorNode(pattern.fgColor), themePalette, false);
    return bgColor ? {bgColor} : {};
  });

  const borders: SheetCellStyle[] = asArray<XmlObj>(asObj(root.borders)?.border).map(b => {
    const readSide = (sideName: string) => {
      const side = asObj(b[sideName]);
      if (!side) return undefined;
      return makeBorderSide(attr(side, 'style'), parseColorNode(side.color), themePalette);
    };
    const out: SheetCellStyle = {};
    const top = readSide('top');
    const right = readSide('right');
    const bottom = readSide('bottom');
    const left = readSide('left');
    if (top) out.borderTop = top;
    if (right) out.borderRight = right;
    if (bottom) out.borderBottom = bottom;
    if (left) out.borderLeft = left;
    return out;
  });

  const xfs = asArray<XmlObj>(asObj(root.cellXfs)?.xf);
  if (!xfs.length) return [{style: {}}];

  return xfs.map(xf => {
    const style: SheetCellStyle = {};
    const fontId = Number(attr(xf, 'fontId'));
    const applyFont = attr(xf, 'applyFont');
    if (Number.isInteger(fontId) && fontId >= 0 && fontId < fonts.length && applyFont !== '0' && applyFont !== 'false') {
      Object.assign(style, fonts[fontId]);
    }
    const fillId = Number(attr(xf, 'fillId'));
    const applyFill = attr(xf, 'applyFill');
    if (Number.isInteger(fillId) && fillId >= 0 && fillId < fills.length && applyFill !== '0' && applyFill !== 'false') {
      Object.assign(style, fills[fillId]);
    }
    const borderId = Number(attr(xf, 'borderId'));
    const applyBorder = attr(xf, 'applyBorder');
    if (Number.isInteger(borderId) && borderId >= 0 && borderId < borders.length && applyBorder !== '0' && applyBorder !== 'false') {
      Object.assign(style, borders[borderId]);
    }
    const align = asObj(xf.alignment);
    if (align) {
      const h = attr(align, 'horizontal');
      if (h === 'left' || h === 'center' || h === 'right') style.hAlign = h;
      else if (h === 'justify' || h === 'distributed') style.hAlign = 'left';
      const v = attr(align, 'vertical');
      if (v === 'top' || v === 'center' || v === 'bottom') {
        style.vAlign = v === 'center' ? 'middle' : v;
      }
      const wrap = attr(align, 'wrapText');
      if (wrap === '1' || wrap === 'true') style.wrapText = true;
      const indent = Number(attr(align, 'indent'));
      if (Number.isFinite(indent) && indent > 0) style.indent = indent;
    }
    const numFmtId = Number(attr(xf, 'numFmtId'));
    const numFmt = Number.isInteger(numFmtId) ? numFmts.get(numFmtId) : undefined;
    return {numFmt, style};
  });
}

function parseComments(doc: XmlObj | undefined): Map<string, string> {
  const map = new Map<string, string>();
  const root = asObj(doc?.comments);
  if (!root) return map;
  for (const comment of asArray<XmlObj>(asObj(root.commentList)?.comment)) {
    const ref = attr(comment, 'ref');
    if (!ref) continue;
    const addr = parseCellAddress(ref);
    if (!addr) continue;
    const text = xmlPlainText(comment.text).trim();
    if (text) map.set(`${addr.r}:${addr.c}`, text.slice(0, MAX_CELL_TEXT));
  }
  return map;
}

function shiftSharedFormula(formula: string, dr: number, dc: number): string {
  if (dr === 0 && dc === 0) return formula;
  let out = '';
  let i = 0;
  while (i < formula.length) {
    if (formula[i] === '"') {
      const end = formula.indexOf('"', i + 1);
      if (end < 0) {
        out += formula.slice(i);
        break;
      }
      out += formula.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const tail = formula.slice(i);
    const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)(?!\s*\()/i.exec(tail);
    if (m && (i === 0 || !/[A-Za-z0-9_.]/.test(formula[i - 1]))) {
      const [, colLock, colStr, rowLock, rowStr] = m;
      const parsed = parseCellAddress(`${colStr}${rowStr}`);
      if (parsed) {
        const nextR = rowLock ? parsed.r : parsed.r + dr;
        const nextC = colLock ? parsed.c : parsed.c + dc;
        if (nextR >= 0 && nextC >= 0) {
          let c = nextC + 1;
          let colLabel = '';
          while (c > 0) {
            const rem = (c - 1) % 26;
            colLabel = String.fromCharCode(65 + rem) + colLabel;
            c = Math.floor((c - 1) / 26);
          }
          out += `${colLock}${colLabel}${rowLock}${nextR + 1}`;
          i += m[0].length;
          continue;
        }
      }
    }
    out += formula[i++];
  }
  return out;
}

export async function parseOpenXmlWorkbook(
  data: Uint8Array,
  ext: string,
  ctx: ParseContext,
): Promise<WorkbookPreview> {
  if (!data.length) throw new Error('Spreadsheet file is empty.');
  if (isOle2Header(data)) {
    throw new Error('Encrypted or legacy binary workbook detected; password-protected files cannot be previewed.');
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot open ${ext.slice(1).toUpperCase()} workbook: ${msg}`);
  }
  checkZipDeclaredBudget(zip, {label: 'Workbook'});
  await verifyZipStreamBudget(zip, {label: 'Workbook'});

  const reader = new WorkbookZipReader(zip);
  let workbookPath = 'xl/workbook.xml';
  if (reader.file('_rels/.rels')) {
    const rootRels = await reader.readRels('.rels');
    const docRel = [...rootRels.values()].find(r => r.type === 'officeDocument' && !r.external);
    if (docRel) workbookPath = docRel.target;
  }

  const workbookDoc = await reader.readXml(workbookPath);
  const workbookEl = asObj(workbookDoc?.workbook);
  if (!workbookEl) {
    throw new Error(`Cannot open ${ext.slice(1).toUpperCase()} workbook: missing xl/workbook.xml.`);
  }

  const workbookRels = await reader.readRels(workbookPath);
  const date1904Attr = attr(asObj(workbookEl.workbookPr), 'date1904');
  const date1904 = date1904Attr === '1' || date1904Attr === 'true';

  const themeRel = [...workbookRels.values()].find(r => r.type === 'theme' && !r.external);
  const themeXml = await reader.readText(themeRel?.target ?? 'xl/theme/theme1.xml');
  const themePalette = parseThemePalette(themeXml);

  const sstRel = [...workbookRels.values()].find(r => r.type === 'sharedStrings' && !r.external);
  const sharedStrings = parseSharedStrings(await reader.readXml(sstRel?.target ?? 'xl/sharedStrings.xml'));

  const stylesRel = [...workbookRels.values()].find(r => r.type === 'styles' && !r.external);
  const xfs = parseStyles(await reader.readXml(stylesRel?.target ?? 'xl/styles.xml'), themePalette);

  const sheetDefs = asArray<XmlObj>(asObj(workbookEl.sheets)?.sheet);
  const totalSheets = sheetDefs.length;
  const sheets: SheetView[] = [];

  for (const sheetDef of sheetDefs.slice(0, MAX_SHEETS)) {
    const name = attr(sheetDef, 'name') ?? 'Sheet';
    const rawState = attr(sheetDef, 'state');
    const state: SheetView['state'] = rawState === 'hidden' || rawState === 'veryHidden' ? rawState : 'visible';
    const rId = attr(sheetDef, 'id');
    const rel = rId ? workbookRels.get(rId) : undefined;
    if (!rel || rel.external) continue;

    const sheetDoc = await reader.readXml(rel.target);
    const ws = asObj(sheetDoc?.worksheet);
    if (!ws) continue;

    const sheetRels = await reader.readRels(rel.target);
    const commentsRel = [...sheetRels.values()].find(r => r.type === 'comments' && !r.external);
    const notesMap = commentsRel ? parseComments(await reader.readXml(commentsRel.target)) : new Map<string, string>();

    const hyperlinkMap = new Map<string, string>();
    for (const hl of asArray<XmlObj>(asObj(ws.hyperlinks)?.hyperlink)) {
      const ref = attr(hl, 'ref');
      const hlRelId = attr(hl, 'id');
      const targetRel = hlRelId ? sheetRels.get(hlRelId) : undefined;
      const safeUrl = targetRel?.external ? sanitizeUrl(targetRel.target) : undefined;
      if (!ref || !safeUrl) continue;
      const range = parseRangeAddress(ref);
      if (!range) continue;
      for (let r = range.sr; r <= Math.min(range.er, ctx.maxRows - 1); r++) {
        for (let c = range.sc; c <= Math.min(range.ec, MAX_SHEET_COLS - 1); c++) {
          hyperlinkMap.set(`${r}:${c}`, safeUrl);
        }
      }
    }

    const sheetPr = asObj(ws.sheetPr);
    const tabColor = resolveColor(parseColorNode(sheetPr?.tabColor), themePalette, false);

    const sheetViews = asArray<XmlObj>(asObj(ws.sheetViews)?.sheetView);
    const primaryView = sheetViews[0];
    const showGridLinesAttr = attr(primaryView, 'showGridLines');
    const showGridLines = showGridLinesAttr !== '0' && showGridLinesAttr !== 'false';
    const rtlAttr = attr(primaryView, 'rightToLeft');
    const rightToLeft = rtlAttr === '1' || rtlAttr === 'true';
    const pane = asArray<XmlObj>(primaryView?.pane)[0];
    const paneState = attr(pane, 'state');
    const isFrozen = paneState === 'frozen' || paneState === 'frozenSplit';
    const xSplit = isFrozen ? Number(attr(pane, 'xSplit') ?? 0) : 0;
    const ySplit = isFrozen ? Number(attr(pane, 'ySplit') ?? 0) : 0;

    const rawRows = asArray<XmlObj>(asObj(ws.sheetData)?.row);
    const rawMerges = asArray<XmlObj>(asObj(ws.mergeCells)?.mergeCell);

    let maxRowIdx = -1;
    let maxColIdx = -1;
    let seqRow = 0;
    for (const row of rawRows) {
      const rAttr = attr(row, 'r');
      const rNum = rAttr !== undefined ? Number(rAttr) : seqRow + 1;
      seqRow = rNum;
      const rIdx = rNum - 1;
      if (rIdx > maxRowIdx) maxRowIdx = rIdx;
      let seqCol = 0;
      for (const cell of asArray<XmlObj>(row.c)) {
        const ref = attr(cell, 'r');
        const cIdx = ref ? (parseCellAddress(ref)?.c ?? seqCol) : seqCol;
        seqCol = cIdx + 1;
        if (cIdx > maxColIdx) maxColIdx = cIdx;
      }
    }
    for (const m of rawMerges) {
      const parsed = attr(m, 'ref') ? parseRangeAddress(attr(m, 'ref')!) : undefined;
      if (!parsed) continue;
      if (parsed.er > maxRowIdx) maxRowIdx = parsed.er;
      if (parsed.ec > maxColIdx) maxColIdx = parsed.ec;
    }

    const rowCount = maxRowIdx >= 0 ? maxRowIdx + 1 : 0;
    const colCount = maxColIdx >= 0 ? maxColIdx + 1 : 0;
    const renderedRows = Math.min(rowCount, ctx.maxRows);
    const renderedCols = Math.min(colCount, MAX_SHEET_COLS);
    const frozenRows = isFrozen && Number.isFinite(ySplit) ? clamp(Math.floor(ySplit), 0, renderedRows) : 0;
    const frozenCols = isFrozen && Number.isFinite(xSplit) ? clamp(Math.floor(xSplit), 0, renderedCols) : 0;

    const merges: SheetMerge[] = [];
    const mergeSlaves = new Set<string>();
    for (const m of rawMerges) {
      const ref = attr(m, 'ref');
      const parsed = ref ? parseRangeAddress(ref) : undefined;
      if (!parsed) continue;
      if (parsed.sr >= renderedRows || parsed.sc >= renderedCols) continue;
      const clipped: SheetMerge = {
        sr: parsed.sr,
        sc: parsed.sc,
        er: Math.min(parsed.er, renderedRows - 1),
        ec: Math.min(parsed.ec, renderedCols - 1),
      };
      if (clipped.er === clipped.sr && clipped.ec === clipped.sc) continue;
      merges.push(clipped);
      for (let r = clipped.sr; r <= clipped.er; r++) {
        for (let c = clipped.sc; c <= clipped.ec; c++) {
          if (r !== clipped.sr || c !== clipped.sc) mergeSlaves.add(`${r}:${c}`);
        }
      }
    }

    const explicitWidths: (number | undefined)[] = new Array(renderedCols).fill(undefined);
    const hiddenColsSet = new Set<number>();
    for (const col of asArray<XmlObj>(asObj(ws.cols)?.col)) {
      const min = clamp(Number(attr(col, 'min') ?? 1) - 1, 0, renderedCols - 1);
      const max = clamp(Number(attr(col, 'max') ?? 1) - 1, 0, renderedCols - 1);
      const width = Number(attr(col, 'width'));
      const hidden = attr(col, 'hidden') === '1' || attr(col, 'hidden') === 'true';
      for (let c = min; c <= max; c++) {
        if (Number.isFinite(width) && width > 0) explicitWidths[c] = width * 7.5 + 12;
        if (hidden) hiddenColsSet.add(c);
      }
    }
    const hiddenCols = [...hiddenColsSet].sort((a, b) => a - b);

    const rowHeights: Record<number, number> = {};
    const hiddenRows: number[] = [];
    const interner = new StyleInterner();
    const cells: SheetCell[] = [];
    const cellStyleMap = new Map<string, SheetCellStyle>();
    const sharedFormulas = new Map<string, SharedFormulaEntry>();

    let rowSeq = 0;
    for (const row of rawRows) {
      const rAttr = attr(row, 'r');
      const rNum = rAttr !== undefined ? Number(rAttr) : rowSeq + 1;
      rowSeq = rNum;
      const r = rNum - 1;
      if (r < 0 || r >= renderedRows) continue;

      const ht = Number(attr(row, 'ht'));
      if (Number.isFinite(ht) && ht > 0) {
        const px = clamp(Math.round((ht * 96) / 72), 18, 400);
        if (px !== 24) rowHeights[r] = px;
      }
      const rowHidden = attr(row, 'hidden') === '1' || attr(row, 'hidden') === 'true';
      if (rowHidden) hiddenRows.push(r);

      let colSeq = 0;
      for (const cell of asArray<XmlObj>(row.c)) {
        const ref = attr(cell, 'r');
        const c = ref ? (parseCellAddress(ref)?.c ?? colSeq) : colSeq;
        colSeq = c + 1;
        if (c < 0 || c >= renderedCols) continue;

        const xfIdx = Number(attr(cell, 's') ?? 0);
        const xf = Number.isInteger(xfIdx) && xfIdx >= 0 && xfIdx < xfs.length ? xfs[xfIdx] : xfs[0];
        const rawStyle: SheetCellStyle = {...xf.style};
        const coord = `${r}:${c}`;

        if (mergeSlaves.has(coord)) {
          if (rawStyle.borderTop || rawStyle.borderRight || rawStyle.borderBottom || rawStyle.borderLeft) {
            cellStyleMap.set(coord, rawStyle);
          }
          continue;
        }

        const fNode = cell.f;
        let formula: string | undefined;
        if (fNode !== undefined && fNode !== null) {
          const fObj = asObj(fNode);
          const fType = attr(fObj, 't');
          const fSi = attr(fObj, 'si');
          const fText = xmlPlainText(fNode).trim();
          if (fText) {
            formula = fText.replace(/^=/, '').slice(0, MAX_CELL_TEXT);
            if (fType === 'shared' && fSi !== undefined) {
              sharedFormulas.set(fSi, {baseR: r, baseC: c, formula});
            }
          } else if (fType === 'shared' && fSi !== undefined) {
            const base = sharedFormulas.get(fSi);
            if (base) {
              formula = shiftSharedFormula(base.formula, r - base.baseR, c - base.baseC).slice(0, MAX_CELL_TEXT);
            }
          }
        }

        const tAttr = attr(cell, 't') ?? 'n';
        const vRaw = cell.v !== undefined && cell.v !== null ? xmlPlainText(cell.v) : undefined;
        const nf = xf.numFmt;

        let type: SheetCellType = 'empty';
        let display = '';
        let rawVal: string | number | boolean | undefined;

        if (tAttr === 's') {
          const idx = Number(vRaw);
          const s = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
          type = 'string';
          display = s.slice(0, MAX_CELL_TEXT);
          rawVal = display;
        } else if (tAttr === 'inlineStr') {
          const s = xmlPlainText(cell.is);
          type = 'string';
          display = s.slice(0, MAX_CELL_TEXT);
          rawVal = display;
        } else if (tAttr === 'str') {
          const s = vRaw ?? '';
          type = 'string';
          display = s.slice(0, MAX_CELL_TEXT);
          rawVal = display;
        } else if (tAttr === 'b') {
          if (vRaw !== undefined) {
            type = 'boolean';
            rawVal = vRaw === '1' || vRaw.toLowerCase() === 'true';
            display = rawVal ? 'TRUE' : 'FALSE';
          }
        } else if (tAttr === 'e') {
          type = 'error';
          display = (vRaw || '#ERROR!').slice(0, 128);
          rawVal = display;
        } else if (tAttr === 'd') {
          if (vRaw !== undefined && vRaw !== '') {
            type = 'date';
            const d = new Date(vRaw);
            display = (Number.isNaN(d.getTime())
              ? vRaw
              : formatWithNumFmt(d, nf && isDateFormat(nf) ? nf : 'yyyy-mm-dd', date1904)
            ).slice(0, MAX_CELL_TEXT);
            rawVal = Number.isNaN(d.getTime()) ? display : d.toISOString();
          }
        } else if (vRaw !== undefined && vRaw !== '') {
          const num = Number(vRaw);
          if (Number.isFinite(num)) {
            const isDate = isDateFormat(nf);
            type = isDate ? 'date' : 'number';
            display = formatWithNumFmt(num, nf, date1904).slice(0, MAX_CELL_TEXT);
            rawVal = isDate ? (excelSerialToIso(num, date1904) ?? num) : num;
          } else {
            type = 'string';
            display = vRaw.slice(0, MAX_CELL_TEXT);
            rawVal = display;
          }
        }

        if (type === 'empty' && formula) {
          type = 'formula';
        }

        const link = hyperlinkMap.get(coord);
        const note = notesMap.get(coord);
        if (link && !rawStyle.color && !rawStyle.underline) {
          rawStyle.underline = true;
        }

        const styleId = interner.intern(rawStyle);
        if (type === 'empty' && !formula && !link && !note && styleId === undefined) continue;

        const outCell: SheetCell = {r, c, v: display, t: type};
        if (rawVal !== undefined) outCell.raw = rawVal;
        if (formula) outCell.f = formula;
        if (nf && nf !== 'General') outCell.nf = nf;
        if (link) outCell.link = link;
        if (note) outCell.note = note;
        if (styleId !== undefined) outCell.s = styleId;
        cells.push(outCell);
        cellStyleMap.set(coord, rawStyle);
      }
    }

    propagateMergedBorders(merges, cells, cellStyleMap, interner);
    const colWidths = estimateColumnWidths(renderedCols, explicitWidths, cells, merges);

    sheets.push({
      name,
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
      truncatedRows: rowCount > ctx.maxRows,
      truncatedCols: colCount > MAX_SHEET_COLS,
      colWidths,
      hiddenCols,
      rowHeights,
      hiddenRows,
      merges,
      styles: interner.styles,
      cells,
    });
  }

  return {
    sheets,
    totalSheets,
    truncatedSheets: totalSheets > MAX_SHEETS,
    hasMacros: ext === '.xlsm' || Boolean(reader.file('xl/vbaProject.bin')),
  };
}
