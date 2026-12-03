import { db } from './db';
import { tableToExcel } from './exportTable';
import { buildGstr1 } from './gstr1';
import { REPORTS, type ReportId } from './reports';
import { buildTallyXml } from './tally';
import { makeZip, type ZipEntry } from './zip';

const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

/**
 * R13 CA pack: one zip for the month with everything a CA asks for: GSTR-1 JSON (and its check
 * sheet), GSTR-3B, sales and purchase registers, HSN summary, and the Tally XML.
 */
export async function buildCaPack(businessId: string, month: string): Promise<{ blob: Blob; fileName: string; problems: string[] }> {
  const from = `${month}-01`;
  const to = lastDay(month);
  const ctx = { businessId, from, to };
  const g1 = await buildGstr1(businessId, month);
  const entries: ZipEntry[] = [
    { name: `GSTR-1 ${month}.json`, data: JSON.stringify(g1.json, null, 1) },
    { name: `GSTR-1 ${month} (check).xlsx`, data: await tableToExcel(g1.table) },
  ];
  const reports: [ReportId, string][] = [
    ['gstr3b', 'GSTR-3B'],
    ['salesRegister', 'Sales register'],
    ['purchaseRegister', 'Purchase register'],
    ['hsn', 'HSN summary'],
    ['gstSummary', 'GST summary'],
  ];
  for (const [id, name] of reports) {
    const r = REPORTS.find((x) => x.id === id);
    if (r) entries.push({ name: `${name} ${month}.xlsx`, data: await tableToExcel(await r.run(ctx)) });
  }
  const tally = await buildTallyXml(businessId, from, to, true);
  entries.push({ name: `Tally ${month}.xml`, data: tally.xml });
  const store = await db.profiles.get(businessId);
  const notes = [
    `${store?.name ?? 'Store'}${store?.taxIdValue ? ` (GSTIN ${store.taxIdValue})` : ''}: books for ${month}.`,
    `Sales ${tally.counts.sales}, returns ${tally.counts.returns}, purchases ${tally.counts.purchases}.`,
    ...(g1.problems.length ? ['', 'Please check:', ...g1.problems] : []),
    '',
    'Made by ApnaGalla.',
  ];
  entries.push({ name: 'Read me.txt', data: notes.join('\r\n') });
  const safe = (store?.name ?? 'Store').replace(/[^\w -]+/g, '').trim() || 'Store';
  return { blob: await makeZip(entries), fileName: `${safe} CA pack ${month}.zip`, problems: g1.problems };
}
