/**
 * Product-list sheets (CSV text or Excel rows): read by the admin upload in the app and by the
 * server when it loads the starter lists.
 */
import type { CatalogRowInput } from './catalog';

export type Cell = string | number | boolean | Date | null;

/** Minimal CSV reader: commas or semicolons, quoted fields, "" inside quotes. Blank rows are dropped. */
export function parseCsv(text: string): Cell[][] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => (c ?? '').trim() !== ''));
}

/** Sheet columns, in order (the same for upload and download). */
export const CATALOG_COLUMNS = ['Category', 'Item', 'Brand', 'Size', 'Size unit', 'Sell unit', 'HSN', 'GST %', 'Other names', 'Notes'];

const str = (c: Cell | undefined) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).trim();
const num = (c: Cell | undefined) => {
  const s = str(c).replace(/%$/, '');
  return s === '' ? null : Number(s);
};

/** Reads an uploaded sheet: rows to send, and problems by row number. */
export function parseCatalogSheet(rows: Cell[][]): { rows: CatalogRowInput[]; problems: string[] } {
  const head = (rows[0] ?? []).map((c) => str(c).toLowerCase());
  const col = (name: string) => head.indexOf(name.toLowerCase());
  const missing = CATALOG_COLUMNS.slice(0, 8).filter((c) => col(c) < 0);
  if (missing.length) return { rows: [], problems: [`Missing columns: ${missing.join(', ')}`] };
  const out: CatalogRowInput[] = [];
  const problems: string[] = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (name: string) => r[col(name)];
    const item = str(get('Item'));
    if (!item) return;
    const size = num(get('Size'));
    const gst = num(get('GST %'));
    const hsn = str(get('HSN')).replace(/\s/g, '');
    const bad: string[] = [];
    if (!str(get('Category'))) bad.push('no category');
    if (!str(get('Sell unit'))) bad.push('no sell unit');
    if (size != null && !(size > 0)) bad.push('bad size');
    if (gst != null && ![0, 3, 5, 18, 28, 40].includes(gst) && !(gst >= 0 && gst <= 40)) bad.push('bad GST %');
    if (hsn && !/^\d{4,8}$/.test(hsn)) bad.push('HSN must be 4–8 digits');
    if (bad.length) {
      problems.push(`Row ${line} (${item}): ${bad.join(', ')}`);
      return;
    }
    const others = col('Other names') >= 0 ? str(get('Other names')) : '';
    out.push({
      category: str(get('Category')),
      item,
      brand: str(get('Brand')) || null,
      size,
      sizeUnit: size ? str(get('Size unit')) || null : null,
      sellUnit: str(get('Sell unit')),
      hsn: hsn || null,
      gstPct: gst,
      otherNames: others ? others.split(/[;|]/).map((s) => s.trim()).filter(Boolean) : [],
      notes: col('Notes') >= 0 ? str(get('Notes')) || null : null,
    });
  });
  return { rows: out, problems };
}
