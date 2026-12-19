import type {Adapter, ParseContext, TableData} from '../core/types';
import {
  MAX_SHEETS,
  MAX_SHEET_COLS,
  type SheetBorderSide,
  type SheetCell,
  type SheetCellStyle,
  type SheetCellType,
  type SheetMerge,
  type SheetView,
  type WorkbookPreview,
} from '../core/spreadsheet';
import {
  DEFAULT_THEME_COLORS,
  MAX_CELL_TEXT,
  StyleInterner,
  clamp,
  estimateColumnWidths,
  formatWithNumFmt,
  isDateFormat,
  mapXlsBorderCode,
  resolveColor,
  sanitizeFontFamily,
  sanitizeUrl,
  type RawColor,
} from '../core/spreadsheetStyles';
import {parseOpenXmlWorkbook} from './ooxmlWorkbook';
import Papa from 'papaparse';
import XLSX from 'xlsx';

function convertRows(name: string, data: unknown[][], limit: number): TableData {
  const cols = Math.max(0, ...data.slice(0, limit + 1).map(row => row.length));
  const labels = Array.from({length: Math.min(cols, 100)}, (_, i) => `Column ${i + 1}`);
  return {
    name,
    columns: labels,
    rows: data.slice(0, limit).map(row => labels.map((_, i) => String(row[i] ?? '').slice(0, MAX_CELL_TEXT))),
    totalRows: data.length,
    truncated: data.length > limit || cols > 100,
  };
}

function extractSheetJsStyle(s: Record<string, unknown> | undefined, themePalette: readonly string[]): SheetCellStyle {
  if (!s || typeof s !== 'object') return {};
  const out: SheetCellStyle = {};

  const fill = (s.fill as Record<string, unknown> | undefined) ?? s;
  const pattern = fill.patternType;
  if (typeof pattern === 'string' && pattern !== 'none') {
    const bg = resolveColor(fill.fgColor as RawColor | undefined, themePalette, false);
    if (bg) out.bgColor = bg;
  }

  const font = s.font as Record<string, unknown> | undefined;
  if (font && typeof font === 'object') {
    if (typeof font.name === 'string' && font.name !== 'Calibri') out.fontFamily = sanitizeFontFamily(font.name);
    if (typeof font.sz === 'number' && font.sz !== 11) out.fontSize = font.sz;
    if (font.bold) out.bold = true;
    if (font.italic) out.italic = true;
    if (font.underline) out.underline = true;
    if (font.strike) out.strike = true;
    const fc = resolveColor(font.color as RawColor | undefined, themePalette, true);
    if (fc) out.color = fc;
  }

  const align = s.alignment as Record<string, unknown> | undefined;
  if (align && typeof align === 'object') {
    if (align.horizontal === 'left' || align.horizontal === 'center' || align.horizontal === 'right') out.hAlign = align.horizontal;
    if (align.vertical === 'top' || align.vertical === 'center' || align.vertical === 'bottom') {
      out.vAlign = align.vertical === 'center' ? 'middle' : align.vertical;
    }
    if (align.wrapText) out.wrapText = true;
  } else {
    const alc = s.alc;
    if (alc === 1) out.hAlign = 'left';
    else if (alc === 2) out.hAlign = 'center';
    else if (alc === 3) out.hAlign = 'right';
    const alcV = s.alcV;
    if (alcV === 0) out.vAlign = 'top';
    else if (alcV === 1) out.vAlign = 'middle';
    else if (alcV === 2) out.vAlign = 'bottom';
    if (s.fWrap) out.wrapText = true;
    if (typeof s.cIndent === 'number' && s.cIndent > 0) out.indent = s.cIndent;
  }

  const readXlsSide = (dg: unknown, icv: unknown): SheetBorderSide | undefined => {
    if (typeof dg !== 'number' || dg <= 0) return undefined;
    const style = mapXlsBorderCode(dg);
    if (!style) return undefined;
    const color = typeof icv === 'number' ? resolveColor({indexed: icv}, themePalette, true) : undefined;
    return color ? {style, color} : {style};
  };
  out.borderLeft = readXlsSide(s.dgLeft, s.icvLeft);
  out.borderRight = readXlsSide(s.dgRight, s.icvRight);
  out.borderTop = readXlsSide(s.dgTop, s.icvTop);
  out.borderBottom = readXlsSide(s.dgBottom, s.icvBottom);

  return out;
}

function parseLegacyXlsWorkbook(data: Uint8Array, ctx: ParseContext): WorkbookPreview {
  if (!data.length) throw new Error('Spreadsheet file is empty.');
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(data, {type: 'array', bookVBA: false, cellFormula: true, cellStyles: true, cellNF: true, cellHTML: false});
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot open XLS workbook: ${msg}`);
  }
  const totalSheets = wb.SheetNames.length;
  const metaSheets = wb.Workbook?.Sheets ?? [];
  const sheets: SheetView[] = [];

  for (let si = 0; si < Math.min(totalSheets, MAX_SHEETS); si++) {
    const name = wb.SheetNames[si];
    const ws = wb.Sheets[name];
    const meta = metaSheets[si];
    const hiddenFlag = meta?.Hidden ?? 0;
    const state = hiddenFlag === 2 ? 'veryHidden' : hiddenFlag === 1 ? 'hidden' : 'visible';

    const ref = ws?.['!ref'];
    const range = ref ? XLSX.utils.decode_range(ref) : undefined;
    const rowCount = range ? range.e.r + 1 : 0;
    const colCount = range ? range.e.c + 1 : 0;
    const renderedRows = Math.min(rowCount, ctx.maxRows);
    const renderedCols = Math.min(colCount, MAX_SHEET_COLS);

    const merges: SheetMerge[] = [];
    const mergeSlaves = new Set<string>();
    for (const m of ws?.['!merges'] ?? []) {
      if (m.s.r >= renderedRows || m.s.c >= renderedCols) continue;
      const clipped: SheetMerge = {
        sr: m.s.r,
        sc: m.s.c,
        er: Math.min(m.e.r, renderedRows - 1),
        ec: Math.min(m.e.c, renderedCols - 1),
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
    const hiddenCols: number[] = [];
    const colsMeta = ws?.['!cols'] ?? [];
    for (let c = 0; c < renderedCols; c++) {
      const cm = colsMeta[c];
      if (!cm) continue;
      if (typeof cm.wch === 'number' && cm.wch > 0) explicitWidths[c] = cm.wch * 7.8 + 14;
      else if (typeof cm.wpx === 'number' && cm.wpx > 0) explicitWidths[c] = cm.wpx;
      if (cm.hidden) hiddenCols.push(c);
    }

    const rowHeights: Record<number, number> = {};
    const hiddenRows: number[] = [];
    const rowsMeta = ws?.['!rows'] ?? [];
    for (let r = 0; r < renderedRows; r++) {
      const rm = rowsMeta[r];
      if (!rm) continue;
      if (typeof rm.hpx === 'number' && rm.hpx > 0) {
        const px = clamp(Math.round(rm.hpx), 18, 400);
        if (px !== 24) rowHeights[r] = px;
      } else if (typeof rm.hpt === 'number' && rm.hpt > 0) {
        const px = clamp(Math.round((rm.hpt * 96) / 72), 18, 400);
        if (px !== 24) rowHeights[r] = px;
      }
      if (rm.hidden) hiddenRows.push(r);
    }

    const interner = new StyleInterner();
    const cells: SheetCell[] = [];

    if (ws && range) {
      const startR = Math.max(0, range.s.r);
      const endR = Math.min(range.e.r, renderedRows - 1);
      const startC = Math.max(0, range.s.c);
      const endC = Math.min(range.e.c, renderedCols - 1);

      for (let r = startR; r <= endR; r++) {
        for (let c = startC; c <= endC; c++) {
          if (mergeSlaves.has(`${r}:${c}`)) continue;
          const addr = XLSX.utils.encode_cell({r, c});
          const cell = ws[addr] as XLSX.CellObject | undefined;
          if (!cell) continue;

          const rawStyle = extractSheetJsStyle(cell.s as Record<string, unknown> | undefined, DEFAULT_THEME_COLORS);
          const link = sanitizeUrl(cell.l?.Target);
          if (link && !rawStyle.underline) rawStyle.underline = true;
          const styleId = interner.intern(rawStyle);

          const note = Array.isArray(cell.c) && cell.c.length
            ? cell.c.map(item => (item.a ? `${item.a}: ${item.t}` : String(item.t ?? ''))).filter(Boolean).join('\n').slice(0, MAX_CELL_TEXT)
            : undefined;

          let type: SheetCellType = 'empty';
          let display = '';
          let rawVal: string | number | boolean | undefined;

          if (cell.t === 'n') {
            const num = typeof cell.v === 'number' ? cell.v : Number(cell.v);
            const nf = typeof cell.z === 'string' ? cell.z : undefined;
            type = isDateFormat(nf) ? 'date' : 'number';
            display = (typeof cell.w === 'string' && cell.w ? cell.w : formatWithNumFmt(num, nf)).slice(0, MAX_CELL_TEXT);
            rawVal = Number.isFinite(num) ? num : display;
          } else if (cell.t === 'b') {
            type = 'boolean';
            rawVal = Boolean(cell.v);
            display = rawVal ? 'TRUE' : 'FALSE';
          } else if (cell.t === 'd') {
            type = 'date';
            const d = cell.v instanceof Date ? cell.v : new Date(String(cell.v));
            display = (typeof cell.w === 'string' && cell.w ? cell.w : formatWithNumFmt(d, typeof cell.z === 'string' ? cell.z : 'yyyy-mm-dd')).slice(0, MAX_CELL_TEXT);
            rawVal = Number.isNaN(d.getTime()) ? display : d.toISOString();
          } else if (cell.t === 'e') {
            type = 'error';
            display = (typeof cell.w === 'string' && cell.w ? cell.w : String(cell.v ?? '#ERROR!')).slice(0, 128);
            rawVal = display;
          } else if (cell.t === 's') {
            type = 'string';
            display = String(cell.w ?? cell.v ?? '').slice(0, MAX_CELL_TEXT);
            rawVal = display;
          } else if (cell.t === 'z') {
            type = cell.f ? 'formula' : 'empty';
            display = '';
          }

          const formula = typeof cell.f === 'string' && cell.f ? cell.f.replace(/^=/, '').slice(0, MAX_CELL_TEXT) : undefined;
          if (type === 'empty' && !formula && !link && !note && styleId === undefined) continue;

          const outCell: SheetCell = {r, c, v: display, t: type};
          if (rawVal !== undefined) outCell.raw = rawVal;
          if (formula) outCell.f = formula;
          if (typeof cell.z === 'string' && cell.z !== 'General') outCell.nf = cell.z;
          if (link) outCell.link = link;
          if (note) outCell.note = note;
          if (styleId !== undefined) outCell.s = styleId;
          cells.push(outCell);
        }
      }
    }

    const colWidths = estimateColumnWidths(renderedCols, explicitWidths, cells, merges);
    sheets.push({
      name,
      state,
      showGridLines: true,
      rightToLeft: Boolean(wb.Workbook?.Views?.[0]?.RTL),
      frozenRows: 0,
      frozenCols: 0,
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
    hasMacros: false,
  };
}

export const spreadsheetAdapter: Adapter = {
  extensions: ['.csv', '.tsv', '.xlsx', '.xls', '.xlsm'],
  async parse(data, name, ctx) {
    const ext = name.toLowerCase().match(/\.[^.]+$/)?.[0];
    if (ext === '.csv' || ext === '.tsv') {
      const raw = new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/, '');
      const delimiter = ext === '.tsv' ? '\t' : '';
      const rows: string[][] = [];
      let totalRows = 0;
      let errors = 0;
      Papa.parse<string[]>(raw, {
        delimiter,
        skipEmptyLines: false,
        step(result) {
          totalRows++;
          errors += result.errors.length;
          if (rows.length < ctx.maxRows + 1) rows.push(result.data);
        },
      });
      const sourceColumns = rows[0] ?? [];
      const dataRows = rows.slice(1);
      const table = convertRows('Data', dataRows, ctx.maxRows);
      const columnCount = Math.min(100, Math.max(sourceColumns.length, table.columns.length));
      table.columns = Array.from({length: columnCount}, (_, i) => sourceColumns[i]?.trim() || `Column ${i + 1}`);
      table.rows = table.rows.map(row => Array.from({length: columnCount}, (_, i) => row[i] ?? ''));
      table.totalRows = Math.max(0, totalRows - 1);
      table.truncated = table.totalRows > ctx.maxRows || sourceColumns.length > 100 || table.truncated;
      return {
        kind: 'table',
        title: name,
        format: ext.slice(1).toUpperCase(),
        tables: [table],
        notice: errors ? `Parser reported ${errors} issue(s).` : undefined,
      };
    }
    if (ext === '.xls') {
      const workbook = parseLegacyXlsWorkbook(data, ctx);
      return {
        kind: 'spreadsheet',
        title: name,
        format: 'XLS',
        workbook,
        notice: 'Read-only preview. Formulas show cached values; macros and charts are not executed.',
      };
    }
    const workbook = await parseOpenXmlWorkbook(data, ext ?? '.xlsx', ctx);
    return {
      kind: 'spreadsheet',
      title: name,
      format: ext === '.xlsm' ? 'XLSM' : 'XLSX',
      workbook,
      notice: ext === '.xlsm'
        ? 'Read-only preview. VBA macros are disabled and never execute.'
        : 'Read-only preview. Cached formula values are shown; charts and embedded objects are omitted.',
    };
  },
};
