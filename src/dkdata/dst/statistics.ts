// Statistics Denmark (Danmarks Statistik), through its open Statbank API (api.statbank.dk/v1). Three tools: adjust an
// amount by a price or cost index, find a table, and read a table with a cap on the number of cells.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { clean, numberOrNull } from '../common.js';

const MAX_CELLS = 2000;
const MAX_TABLE_HITS = 20;

/** The indices an amount can be adjusted by: the table, the series in it, and whether it is monthly or quarterly. */
export const INDICES = {
  nettoprisindeks: { table: 'PRIS04', name: 'Nettoprisindeks', series: { VAREGR: '000005', ENHED: '100' }, period: 'month' },
  forbrugerprisindeks: { table: 'PRIS01', name: 'Forbrugerprisindeks', series: { VAREGR: '000000', ENHED: '100' }, period: 'month' },
  byggeomkostningsindeks: {
    table: 'BYG43',
    name: 'Byggeomkostningsindeks for boliger, i alt',
    series: { HINDEKS: '01', DINDEKS: '10000', ART: '1002', TAL: '100' },
    period: 'quarter',
  },
} as const;

export type IndexName = keyof typeof INDICES;

export function dstSource(table: string): string {
  return `Kilde: Danmarks Statistik, tabel ${table}`;
}

export const indexAdjustInputShape = {
  amount: z
    .union([z.string().trim(), z.number()])
    .describe('The amount to adjust, e.g. "12400.00" or 12400 (a decimal comma is fine).'),
  index: z
    .enum(Object.keys(INDICES) as [IndexName, ...IndexName[]])
    .describe('nettoprisindeks (most rent and contract clauses), forbrugerprisindeks, or byggeomkostningsindeks (housing construction, quarterly).'),
  from: z.string().trim().max(10).describe('The period the amount was fixed in: a month as 2025-10 (or 2025M10), a quarter as 2025-Q3 (or 2025K3).'),
  to: z.string().trim().max(10).describe('The period to adjust to, in the same form.'),
};

export const indexAdjustOutputShape = {
  amount: z.string().describe('The amount as given, decimal string.'),
  adjustedAmount: z.string().describe('The adjusted amount, decimal string, rounded to two decimals (half up).'),
  index: z.string(),
  table: z.string(),
  from: z.strictObject({ period: z.string(), value: z.string() }),
  to: z.strictObject({ period: z.string(), value: z.string() }),
  changePercent: z.string().describe('Change from `from` to `to` in percent, two decimals.'),
  source: z.string(),
};

export const statisticsFindInputShape = {
  text: z.string().trim().min(2).max(100).describe('Words to look for in the table titles, e.g. "lønindeks" or "konkurser".'),
  language: z.enum(['da', 'en']).optional().describe('Language of the titles (default da).'),
};

export const statisticsFindOutputShape = {
  tables: z.array(
    z.strictObject({
      id: z.string(),
      title: z.string(),
      unit: z.string().nullable(),
      updated: z.string().nullable(),
      firstPeriod: z.string().nullable(),
      latestPeriod: z.string().nullable(),
      variables: z.array(z.string()),
    }),
  ),
  more: z.boolean(),
  source: z.string(),
};

export const statisticsGetInputShape = {
  table: z.string().trim().regex(/^[A-Za-z0-9_]{2,20}$/, 'A table id such as PRIS01.').describe('Table id from dkdata_statistics_find.'),
  select: z
    .record(z.string().regex(/^[A-Za-z0-9_æøåÆØÅ-]{1,40}$/), z.array(z.string().trim().min(1).max(40)).min(1).max(200))
    .optional()
    .describe('Values per variable code, e.g. {"Tid": ["2026M10"], "OMRÅDE": ["000"]}. "*" means every value. A variable left out gets its first value (often the total).'),
  language: z.enum(['da', 'en']).optional(),
};

export const statisticsGetOutputShape = {
  table: z.string(),
  title: z.string().nullable(),
  unit: z.string().nullable(),
  updated: z.string().nullable(),
  variables: z.array(z.strictObject({ code: z.string(), name: z.string(), values: z.array(z.string()) })),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
  source: z.string(),
};

interface TableInfo {
  id?: unknown;
  text?: unknown;
  unit?: unknown;
  updated?: unknown;
  variables?: Array<{ id?: unknown; text?: unknown; time?: unknown; values?: Array<{ id?: unknown; text?: unknown }> }>;
}

/** A period as Statistics Denmark writes it (2025M10, 2025K3), or null. */
export function dstPeriod(value: string, kind: 'month' | 'quarter'): string | null {
  const text = value.trim().toUpperCase();
  if (kind === 'month') {
    const m = /^(\d{4})(?:-|M)(\d{1,2})$/.exec(text);
    const month = m ? Number(m[2]) : 0;
    return m && month >= 1 && month <= 12 ? `${m[1]}M${String(month).padStart(2, '0')}` : null;
  }
  const q = /^(\d{4})-?(?:Q|K)([1-4])$/.exec(text);
  return q ? `${q[1]}K${q[2]}` : null;
}

/** A decimal amount as an integer number of hundredths, or null (at most two decimals; a decimal comma is allowed). */
export function hundredths(value: string | number): bigint | null {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : value.replace(',', '.');
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const whole = BigInt(`${m[2]}${(m[3] ?? '').padEnd(2, '0')}`);
  return m[1] === '-' ? -whole : whole;
}

function asDecimal(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** a * b / c, rounded half up (away from zero), in integers. */
function mulDivRound(a: bigint, b: bigint, c: bigint): bigint {
  const n = a * b;
  const negative = n < 0n !== c < 0n;
  const absN = n < 0n ? -n : n;
  const absC = c < 0n ? -c : c;
  const q = (absN * 2n + absC) / (absC * 2n);
  return negative ? -q : q;
}

async function tableInfo(client: UpstreamClient, table: string, language: 'da' | 'en' = 'da'): Promise<TableInfo> {
  return client.get<TableInfo>('dst', `/v1/tableinfo/${encodeURIComponent(table)}`, { format: 'JSON', lang: language });
}

function timeValues(info: TableInfo): string[] {
  const time = info.variables?.find(v => v.time === true) ?? info.variables?.find(v => String(v.id).toLowerCase() === 'tid');
  return (time?.values ?? []).map(v => clean(v.id, 20)).filter(Boolean);
}

type Dimension = { label?: string; category?: { index?: Record<string, number>; label?: Record<string, string> } };

/** A JSON-stat 1.0 answer as Statistics Denmark gives it: `id` and `size` sit in `dimension`. */
interface JsonStat {
  dataset?: {
    value?: Array<number | null>;
    dimension?: Record<string, Dimension> & { id?: string[]; size?: number[] };
  };
}

/** One value of a JSON-stat answer, by the code of each dimension. A dimension with one value needs no code. */
function valueAt(stat: JsonStat, codes: Record<string, string>): number | null {
  const ds = stat?.dataset;
  const ids = ds?.dimension?.id;
  const sizes = ds?.dimension?.size;
  if (!ds?.value || !Array.isArray(ids) || !Array.isArray(sizes)) return null;
  let offset = 0;
  for (const [i, dim] of ids.entries()) {
    const index = (ds.dimension?.[dim] as Dimension | undefined)?.category?.index ?? {};
    const position = codes[dim] !== undefined ? index[codes[dim] as string] : Object.values(index).length === 1 ? 0 : undefined;
    if (typeof position !== 'number') return null;
    offset = offset * (sizes[i] ?? 1) + position;
  }
  return numberOrNull(ds.value[offset]);
}

export class PeriodNotPublishedError extends Error {
  constructor(period: string, periods: string[]) {
    // The periods come from Statistics Denmark, so the text names only the period the caller asked for.
    const first = periods[0];
    super(
      first && period < first
        ? `${period} is before the index starts. Choose a later period.`
        : `${period} is not published yet. Choose an earlier period, or read the table with dkdata_statistics_get to see the latest.`,
    );
    this.name = 'PeriodNotPublishedError';
  }
}

export async function adjustByIndex(client: UpstreamClient, input: z.infer<z.ZodObject<typeof indexAdjustInputShape>>) {
  const index = INDICES[input.index];
  const amount = hundredths(input.amount);
  if (amount === null) throw new Error('The amount must be a number with at most two decimals.');
  const from = dstPeriod(input.from, index.period);
  const to = dstPeriod(input.to, index.period);
  if (!from || !to) {
    throw new Error(index.period === 'month' ? 'Give the periods as months, e.g. 2025-10.' : 'Give the periods as quarters, e.g. 2025-Q3.');
  }
  const periods = timeValues(await tableInfo(client, index.table));
  for (const period of [from, to]) if (!periods.includes(period)) throw new PeriodNotPublishedError(period, periods);

  const stat = await client.search<JsonStat>('dst', '/v1/data', {
    table: index.table,
    format: 'JSONSTAT',
    lang: 'da',
    variables: [
      ...Object.entries(index.series).map(([code, value]) => ({ code, values: [value] })),
      { code: 'Tid', values: [...new Set([from, to])] },
    ],
  });
  const fromValue = valueAt(stat, { ...index.series, Tid: from });
  const toValue = valueAt(stat, { ...index.series, Tid: to });
  if (fromValue === null || toValue === null || fromValue <= 0) throw new Error('Statistics Denmark gave no index value for one of the periods.');
  const fromH = hundredths(fromValue.toFixed(2));
  const toH = hundredths(toValue.toFixed(2));
  if (fromH === null || toH === null) throw new Error('Statistics Denmark gave an index value that could not be read.');
  return {
    amount: asDecimal(amount),
    adjustedAmount: asDecimal(mulDivRound(amount, toH, fromH)),
    index: index.name,
    table: index.table,
    from: { period: from, value: asDecimal(fromH) },
    to: { period: to, value: asDecimal(toH) },
    changePercent: asDecimal(mulDivRound(toH - fromH, 10_000n, fromH)),
    source: dstSource(index.table),
  };
}

interface TableListEntry {
  id?: unknown;
  text?: unknown;
  unit?: unknown;
  updated?: unknown;
  firstPeriod?: unknown;
  latestPeriod?: unknown;
  variables?: unknown;
}

export async function findTables(client: UpstreamClient, input: { text: string; language?: 'da' | 'en' }) {
  const list = await client.get<TableListEntry[]>('dst', '/v1/tables', { format: 'JSON', lang: input.language ?? 'da' });
  const words = input.text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (Array.isArray(list) ? list : []).filter(t => {
    const haystack = `${clean(t.id, 20)} ${clean(t.text, 300)}`.toLowerCase();
    return words.every(w => haystack.includes(w));
  });
  return {
    tables: hits.slice(0, MAX_TABLE_HITS).map(t => ({
      id: clean(t.id, 20),
      title: clean(t.text, 300),
      unit: clean(t.unit, 60) || null,
      updated: clean(t.updated, 30) || null,
      firstPeriod: clean(t.firstPeriod, 20) || null,
      latestPeriod: clean(t.latestPeriod, 20) || null,
      variables: Array.isArray(t.variables) ? t.variables.map(v => clean(v, 60)).filter(Boolean) : [],
    })),
    more: hits.length > MAX_TABLE_HITS,
    source: 'Kilde: Danmarks Statistik',
  };
}

export async function getTable(
  client: UpstreamClient,
  input: { table: string; select?: Record<string, string[]>; language?: 'da' | 'en' },
) {
  const language = input.language ?? 'da';
  const table = input.table.toUpperCase();
  const info = await tableInfo(client, table, language);
  const variables = (info.variables ?? []).map(v => ({
    code: clean(v.id, 40),
    name: clean(v.text, 100),
    all: (v.values ?? []).map(x => ({ id: clean(x.id, 40), text: clean(x.text, 200) })),
  }));
  const select = input.select ?? {};
  for (const code of Object.keys(select)) {
    if (!variables.some(v => v.code.toLowerCase() === code.toLowerCase())) throw new Error(`The table has no variable ${code}.`);
  }
  const chosen = variables.map(v => {
    const wanted = Object.entries(select).find(([code]) => code.toLowerCase() === v.code.toLowerCase())?.[1];
    const values = wanted === undefined ? v.all.slice(0, 1) : wanted.includes('*') ? v.all : v.all.filter(x => wanted.includes(x.id));
    if (wanted !== undefined && values.length === 0) throw new Error(`None of the values given for ${v.code} are in the table.`);
    return { ...v, values };
  });
  const cells = chosen.reduce((n, v) => n * Math.max(v.values.length, 1), 1);
  if (cells > MAX_CELLS) throw new Error(`That selection is ${cells} cells; at most ${MAX_CELLS} can be read at once. Choose fewer values.`);

  const stat = await client.search<JsonStat>('dst', '/v1/data', {
    table,
    format: 'JSONSTAT',
    lang: language,
    variables: chosen.map(v => ({ code: v.code, values: v.values.map(x => x.id) })),
  });
  const rows: Array<Record<string, string | number | null>> = [];
  const walk = (i: number, codes: Record<string, string>, labels: Record<string, string>) => {
    if (i === chosen.length) {
      rows.push({ ...labels, value: valueAt(stat, codes) });
      return;
    }
    const v = chosen[i] as (typeof chosen)[number];
    for (const value of v.values) walk(i + 1, { ...codes, [v.code]: value.id }, { ...labels, [v.name || v.code]: value.text || value.id });
  };
  walk(0, {}, {});
  return {
    table,
    title: clean(info.text, 300) || null,
    unit: clean(info.unit, 60) || null,
    updated: clean(info.updated, 30) || null,
    variables: chosen.map(v => ({ code: v.code, name: v.name, values: v.values.map(x => x.id) })),
    rows,
    source: dstSource(table),
  };
}
