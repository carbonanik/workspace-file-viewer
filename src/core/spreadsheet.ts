export type SheetCellType = 'empty' | 'string' | 'number' | 'boolean' | 'date' | 'error' | 'formula';

export type SheetBorderStyle = 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double';

export interface SheetBorderSide {
  style: SheetBorderStyle;
  color?: string;
}

export interface SheetCellStyle {
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  bgColor?: string;
  hAlign?: 'left' | 'center' | 'right';
  vAlign?: 'top' | 'middle' | 'bottom';
  wrapText?: boolean;
  indent?: number;
  borderTop?: SheetBorderSide;
  borderRight?: SheetBorderSide;
  borderBottom?: SheetBorderSide;
  borderLeft?: SheetBorderSide;
}

export interface SheetCell {
  r: number;
  c: number;
  v: string;
  raw?: string | number | boolean;
  t: SheetCellType;
  f?: string;
  nf?: string;
  link?: string;
  note?: string;
  s?: number;
}

export interface SheetMerge {
  sr: number;
  sc: number;
  er: number;
  ec: number;
}

export interface SheetView {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  tabColor?: string;
  showGridLines: boolean;
  rightToLeft?: boolean;
  frozenRows: number;
  frozenCols: number;
  rowCount: number;
  colCount: number;
  renderedRows: number;
  renderedCols: number;
  truncatedRows: boolean;
  truncatedCols: boolean;
  colWidths: number[];
  hiddenCols: number[];
  rowHeights: Record<number, number>;
  hiddenRows: number[];
  merges: SheetMerge[];
  styles: SheetCellStyle[];
  cells: SheetCell[];
}

export interface WorkbookPreview {
  sheets: SheetView[];
  totalSheets: number;
  truncatedSheets: boolean;
  hasMacros: boolean;
}

export const MAX_SHEET_COLS = 256;
export const MAX_SHEETS = 50;

/** Convert a 0-based column index to an Excel column label (0 -> A, 25 -> Z, 26 -> AA). */
export function columnLabel(index: number): string {
  if (index < 0) return '';
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

/** Convert 0-based row and column indices to an Excel cell address (e.g. B2). */
export function cellAddress(r: number, c: number): string {
  return `${columnLabel(c)}${r + 1}`;
}

/** Parse an Excel cell address like "AA12" into 0-based { r, c }, or undefined if invalid. */
export function parseCellAddress(ref: string): { r: number; c: number } | undefined {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!match) return undefined;
  const colStr = match[1].toUpperCase();
  const rowNum = Number(match[2]);
  if (!Number.isSafeInteger(rowNum) || rowNum < 1) return undefined;
  let col = 0;
  for (let i = 0; i < colStr.length; i++) {
    col = col * 26 + (colStr.charCodeAt(i) - 64);
  }
  return { r: rowNum - 1, c: col - 1 };
}

/** Parse an Excel range string like "A1:C5" or "B2" into a normalized 0-based SheetMerge. */
export function parseRangeAddress(range: string): SheetMerge | undefined {
  const parts = range.split(':');
  if (parts.length === 1) {
    const p = parseCellAddress(parts[0]);
    return p ? { sr: p.r, sc: p.c, er: p.r, ec: p.c } : undefined;
  }
  if (parts.length !== 2) return undefined;
  const a = parseCellAddress(parts[0]);
  const b = parseCellAddress(parts[1]);
  if (!a || !b) return undefined;
  return {
    sr: Math.min(a.r, b.r),
    sc: Math.min(a.c, b.c),
    er: Math.max(a.r, b.r),
    ec: Math.max(a.c, b.c),
  };
}

/** Escape a value for RFC 4180 CSV export. */
function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

/** Serialize a SheetView's rendered grid as CSV. */
export function sheetToCsv(sheet: SheetView): string {
  const grid = new Map<string, string>();
  let maxR = -1;
  let maxC = -1;
  for (const cell of sheet.cells) {
    if (cell.v === '') continue;
    grid.set(`${cell.r}:${cell.c}`, cell.v);
    if (cell.r > maxR) maxR = cell.r;
    if (cell.c > maxC) maxC = cell.c;
  }
  if (maxR < 0 || maxC < 0) return '';
  const lines: string[] = [];
  for (let r = 0; r <= maxR; r++) {
    const row: string[] = [];
    for (let c = 0; c <= maxC; c++) {
      row.push(csvField(grid.get(`${r}:${c}`) ?? ''));
    }
    lines.push(row.join(','));
  }
  return lines.join('\r\n');
}

/** Serialize a SheetView's rendered rows as JSON records (first non-empty row used as keys, or column letters). */
export function sheetToJson(sheet: SheetView): string {
  const byRow = new Map<number, Map<number, SheetCell>>();
  let maxR = -1;
  let maxC = -1;
  for (const cell of sheet.cells) {
    if (cell.v === '' && cell.raw === undefined) continue;
    let row = byRow.get(cell.r);
    if (!row) {
      row = new Map();
      byRow.set(cell.r, row);
    }
    row.set(cell.c, cell);
    if (cell.r > maxR) maxR = cell.r;
    if (cell.c > maxC) maxC = cell.c;
  }
  if (maxR < 0 || maxC < 0) return '[]';
  const rows: Record<string, unknown>[] = [];
  const headerRow = byRow.get(0);
  const useHeader = Boolean(headerRow && [...headerRow.values()].some(c => c.v.trim() !== ''));
  const usedKeys = new Set<string>();
  const keys: string[] = [];
  for (let c = 0; c <= maxC; c++) {
    const rawKey = useHeader ? headerRow?.get(c)?.v.trim() : '';
    let key = rawKey || columnLabel(c);
    if (usedKeys.has(key)) {
      let suffix = 2;
      while (usedKeys.has(`${key}_${suffix}`)) suffix++;
      key = `${key}_${suffix}`;
    }
    usedKeys.add(key);
    keys.push(key);
  }
  const startRow = useHeader ? 1 : 0;
  for (let r = startRow; r <= maxR; r++) {
    const rowMap = byRow.get(r);
    if (!rowMap) continue;
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    for (let c = 0; c <= maxC; c++) {
      const cell = rowMap.get(c);
      if (!cell || (cell.v === '' && cell.raw === undefined)) continue;
      hasValue = true;
      obj[keys[c]] = cell.raw !== undefined ? cell.raw : cell.v;
    }
    if (hasValue) rows.push(obj);
  }
  return JSON.stringify(rows, null, 2);
}
