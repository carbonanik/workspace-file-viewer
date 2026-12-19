import {XMLParser} from 'fast-xml-parser';
import XLSX from 'xlsx';
import type {
  SheetBorderSide,
  SheetBorderStyle,
  SheetCell,
  SheetCellStyle,
  SheetMerge,
} from './spreadsheet';

export const MAX_CELL_TEXT = 10000;
export const DEFAULT_COL_WIDTH = 104;

// Standard ECMA-376 / Excel indexed colors (0..63).
export const INDEXED_COLORS: readonly string[] = [
  '#000000','#FFFFFF','#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF',
  '#000000','#FFFFFF','#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF',
  '#800000','#008000','#000080','#808000','#800080','#008080','#C0C0C0','#808080',
  '#9999FF','#993366','#FFFFCC','#CCFFFF','#660066','#FF8080','#0066CC','#CCCCFF',
  '#000080','#FF00FF','#FFFF00','#00FFFF','#800080','#800000','#008080','#0000FF',
  '#00CCFF','#CCFFFF','#CCFFCC','#FFFF99','#99CCFF','#FF99CC','#CC99FF','#FFCC99',
  '#3366FF','#33CCCC','#99CC00','#FFCC00','#FF9900','#FF6600','#666699','#969696',
  '#003366','#339966','#003300','#333300','#993300','#993366','#333399','#333333',
];

export const DEFAULT_THEME_COLORS: readonly string[] = [
  '#FFFFFF','#000000','#EEECE1','#1F497D','#4F81BD','#C0504D',
  '#9BBB59','#8064A2','#4BACC6','#F79646','#0000FF','#800080',
];

const SAFE_FONTS = /[^a-zA-Z0-9\s,'"-]/g;

export interface RawColor {
  argb?: string;
  rgb?: string;
  theme?: number;
  tint?: number;
  indexed?: number;
  auto?: boolean;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function sanitizeUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length >= 8192) return undefined;
  return /^(https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : undefined;
}

export function sanitizeFontFamily(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const clean = name.replace(SAFE_FONTS, '').trim();
  return clean ? clean.slice(0, 64) : undefined;
}

export function parseThemePalette(themeXml: unknown): string[] {
  const palette = [...DEFAULT_THEME_COLORS];
  if (typeof themeXml !== 'string' || !themeXml.trim()) return palette;
  if (/<!DOCTYPE|<!ENTITY/i.test(themeXml)) return palette;
  try {
    const parser = new XMLParser({ignoreAttributes: false, attributeNamePrefix: '@_'});
    const doc = parser.parse(themeXml);
    const root = doc?.['a:theme'] ?? doc?.theme;
    const elements = root?.['a:themeElements'] ?? root?.themeElements;
    const scheme = elements?.['a:clrScheme'] ?? elements?.clrScheme;
    if (!scheme || typeof scheme !== 'object') return palette;
    const readTag = (tag: string): string | undefined => {
      const node = scheme[`a:${tag}`] ?? scheme[tag];
      if (!node || typeof node !== 'object') return undefined;
      const srgb = node['a:srgbClr'] ?? node.srgbClr;
      const sys = node['a:sysClr'] ?? node.sysClr;
      const raw = srgb?.['@_val'] ?? sys?.['@_lastClr'];
      return typeof raw === 'string' && /^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw.toUpperCase()}` : undefined;
    };
    const keys = ['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'];
    keys.forEach((k, idx) => { const hex = readTag(k); if (hex) palette[idx] = hex; });
  } catch {
    // Fall back to default Office theme palette if theme XML is malformed.
  }
  return palette;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tn = t;
  if (tn < 0) tn += 1;
  if (tn > 1) tn -= 1;
  if (tn < 1 / 6) return p + (q - p) * 6 * tn;
  if (tn < 1 / 2) return q;
  if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hueToRgb(p, q, h + 1 / 3) * 255),
    Math.round(hueToRgb(p, q, h) * 255),
    Math.round(hueToRgb(p, q, h - 1 / 3) * 255),
  ];
}

export function applyTint(hex: string, tint: number): string {
  if (!tint || !Number.isFinite(tint)) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const [h, s, l] = rgbToHsl(r, g, b);
  const nl = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const [nr, ng, nb] = hslToRgb(h, s, clamp(nl, 0, 1));
  return `#${[nr, ng, nb].map(v => clamp(v, 0, 255).toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

export function resolveColor(
  c: RawColor | undefined,
  themePalette: readonly string[],
  treatDefaultDarkAsAuto = false,
): string | undefined {
  if (!c || c.auto) return undefined;
  let hex: string | undefined;
  if (typeof c.rgb === 'string' && /^[0-9a-fA-F]{6,8}$/.test(c.rgb)) {
    if (c.rgb.length === 8 && c.rgb.startsWith('00')) return undefined;
    const clean = c.rgb.length === 8 ? c.rgb.slice(2) : c.rgb;
    hex = `#${clean.toUpperCase()}`;
  } else if (typeof c.argb === 'string' && /^[0-9a-fA-F]{6,8}$/.test(c.argb)) {
    if (c.argb.length === 8 && c.argb.startsWith('00')) return undefined;
    const clean = c.argb.length === 8 ? c.argb.slice(2) : c.argb;
    hex = `#${clean.toUpperCase()}`;
  } else if (typeof c.theme === 'number' && c.theme >= 0 && c.theme < themePalette.length) {
    // Untinted theme=1 (dk1) is Excel's "Automatic" font color.
    if (treatDefaultDarkAsAuto && c.theme === 1 && (!c.tint || Math.abs(c.tint) < 0.001)) return undefined;
    hex = themePalette[c.theme];
  } else if (typeof c.indexed === 'number') {
    if (treatDefaultDarkAsAuto && (c.indexed === 64 || c.indexed === 8)) return undefined;
    if (c.indexed >= 0 && c.indexed < INDEXED_COLORS.length) hex = INDEXED_COLORS[c.indexed];
  }
  if (!hex) return undefined;
  if (typeof c.tint === 'number' && c.tint !== 0) hex = applyTint(hex, c.tint);
  return hex;
}

export function mapBorderStyle(style: unknown): SheetBorderStyle | undefined {
  if (typeof style !== 'string') return undefined;
  switch (style) {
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

export function mapXlsBorderCode(code: number): SheetBorderStyle | undefined {
  switch (code) {
    case 1: case 7: return 'thin';
    case 2: case 13: return 'medium';
    case 3: case 8: case 9: case 10: case 11: case 12: return 'dashed';
    case 4: return 'dotted';
    case 5: return 'thick';
    case 6: return 'double';
    default: return undefined;
  }
}

export function formatWithNumFmt(value: number | Date, numFmt: string | undefined, date1904 = false): string {
  if (numFmt && numFmt !== 'General' && numFmt !== '@') {
    try {
      return XLSX.SSF.format(numFmt, value, date1904 ? {date1904: true} : undefined);
    } catch {
      // Fall back to default representation if SSF cannot parse a custom mask.
    }
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  return String(value);
}

export function isDateFormat(numFmt: string | undefined): boolean {
  if (!numFmt || numFmt === 'General' || numFmt === '@') return false;
  try {
    return XLSX.SSF.is_date(numFmt);
  } catch {
    return false;
  }
}

export function excelSerialToIso(serial: number, date1904 = false): string | undefined {
  try {
    const parsed = XLSX.SSF.parse_date_code(serial, date1904 ? {date1904: true} : undefined);
    if (!parsed || !Number.isFinite(parsed.y)) return undefined;
    const ms = Date.UTC(parsed.y, (parsed.m || 1) - 1, parsed.d || 1, parsed.H || 0, parsed.M || 0, parsed.S || 0);
    return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
  } catch {
    return undefined;
  }
}

export function cleanStyle(style: SheetCellStyle): SheetCellStyle | undefined {
  const out: SheetCellStyle = {};
  if (style.fontFamily) out.fontFamily = style.fontFamily;
  if (style.fontSize && Number.isFinite(style.fontSize)) out.fontSize = clamp(Math.round(style.fontSize * 10) / 10, 6, 72);
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.underline) out.underline = true;
  if (style.strike) out.strike = true;
  if (style.color) out.color = style.color;
  if (style.bgColor) out.bgColor = style.bgColor;
  if (style.hAlign) out.hAlign = style.hAlign;
  if (style.vAlign) out.vAlign = style.vAlign;
  if (style.wrapText) out.wrapText = true;
  if (style.indent && style.indent > 0) out.indent = clamp(Math.round(style.indent), 1, 12);
  if (style.borderTop) out.borderTop = style.borderTop;
  if (style.borderRight) out.borderRight = style.borderRight;
  if (style.borderBottom) out.borderBottom = style.borderBottom;
  if (style.borderLeft) out.borderLeft = style.borderLeft;
  return Object.keys(out).length ? out : undefined;
}

export class StyleInterner {
  readonly styles: SheetCellStyle[] = [];
  private readonly index = new Map<string, number>();

  intern(raw: SheetCellStyle): number | undefined {
    const cleaned = cleanStyle(raw);
    if (!cleaned) return undefined;
    const key = JSON.stringify(cleaned);
    const existing = this.index.get(key);
    if (existing !== undefined) return existing;
    const id = this.styles.length;
    this.styles.push(cleaned);
    this.index.set(key, id);
    return id;
  }
}

export function estimateColumnWidths(
  renderedCols: number,
  explicitWidths: (number | undefined)[],
  cells: SheetCell[],
  merges: SheetMerge[],
): number[] {
  const mergedCols = new Set<string>();
  for (const m of merges) {
    if (m.ec > m.sc) {
      for (let c = m.sc; c <= m.ec; c++) mergedCols.add(`${m.sr}:${c}`);
    }
  }
  const widths = new Array<number>(renderedCols).fill(DEFAULT_COL_WIDTH);
  const autoMax = new Array<number>(renderedCols).fill(0);
  for (const cell of cells) {
    if (cell.c >= renderedCols || cell.r >= 150) continue;
    if (mergedCols.has(`${cell.r}:${cell.c}`)) continue;
    const firstLine = cell.v.split(/\r?\n/, 1)[0] ?? '';
    if (firstLine.length > autoMax[cell.c]) autoMax[cell.c] = firstLine.length;
  }
  for (let c = 0; c < renderedCols; c++) {
    const explicit = explicitWidths[c];
    if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
      widths[c] = clamp(Math.round(explicit), 36, 520);
    } else if (autoMax[c] > 0) {
      widths[c] = clamp(Math.round(autoMax[c] * 7.6 + 22), 76, 280);
    }
  }
  return widths;
}

export function propagateMergedBorders(
  merges: readonly SheetMerge[],
  cells: readonly SheetCell[],
  cellStyleMap: ReadonlyMap<string, SheetCellStyle>,
  interner: StyleInterner,
): void {
  if (!merges.length) return;
  const byAnchor = new Map<string, SheetCell>();
  for (const cell of cells) byAnchor.set(`${cell.r}:${cell.c}`, cell);
  for (const m of merges) {
    const anchorKey = `${m.sr}:${m.sc}`;
    const anchorStyle = {...(cellStyleMap.get(anchorKey) ?? {})};
    const rightStyle = cellStyleMap.get(`${m.sr}:${m.ec}`);
    const bottomStyle = cellStyleMap.get(`${m.er}:${m.sc}`);
    let changed = false;
    if (!anchorStyle.borderRight && rightStyle?.borderRight) {
      anchorStyle.borderRight = rightStyle.borderRight;
      changed = true;
    }
    if (!anchorStyle.borderBottom && bottomStyle?.borderBottom) {
      anchorStyle.borderBottom = bottomStyle.borderBottom;
      changed = true;
    }
    if (changed) {
      const anchorCell = byAnchor.get(anchorKey);
      const sid = interner.intern(anchorStyle);
      if (anchorCell && sid !== undefined) anchorCell.s = sid;
    }
  }
}

export function isOle2Header(data: Uint8Array): boolean {
  return data.length >= 8 &&
    data[0] === 0xD0 && data[1] === 0xCF && data[2] === 0x11 && data[3] === 0xE0 &&
    data[4] === 0xA1 && data[5] === 0xB1 && data[6] === 0x1A && data[7] === 0xE1;
}

export function makeBorderSide(
  styleName: unknown,
  color: RawColor | undefined,
  themePalette: readonly string[],
): SheetBorderSide | undefined {
  const bStyle = mapBorderStyle(styleName);
  if (!bStyle) return undefined;
  const resolved = resolveColor(color, themePalette, true);
  return resolved ? {style: bStyle, color: resolved} : {style: bStyle};
}
