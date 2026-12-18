// Public tenders from TED (Tenders Electronic Daily, the EU's Publications Office), through its anonymous Search API
// v3 (POST /v3/notices/search). The query is built from fixed parts only: the caller's words are reduced to letters,
// digits, spaces and hyphens before they go into the expert query.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { calendarDate, clean, isoDate, todayInDenmark } from '../common.js';

export const TED_SOURCE = 'Kilde: TED (Tenders Electronic Daily), Den Europæiske Unions Publikationskontor';
const SEARCH_PATH = '/v3/notices/search';
const OPEN_TYPES = 'cn-standard cn-social cn-desg';
const AWARD_TYPES = 'can-standard can-social can-desg';

/** EU and EEA countries by their two-letter code, for a caller who writes "DK". */
const ALPHA2: Readonly<Record<string, string>> = {
  AT: 'AUT', BE: 'BEL', BG: 'BGR', CY: 'CYP', CZ: 'CZE', DE: 'DEU', DK: 'DNK', EE: 'EST', ES: 'ESP', FI: 'FIN',
  FR: 'FRA', GR: 'GRC', HR: 'HRV', HU: 'HUN', IE: 'IRL', IS: 'ISL', IT: 'ITA', LI: 'LIE', LT: 'LTU', LU: 'LUX',
  LV: 'LVA', MT: 'MLT', NL: 'NLD', NO: 'NOR', PL: 'POL', PT: 'PRT', RO: 'ROU', SE: 'SWE', SI: 'SVN', SK: 'SVK',
  CH: 'CHE', GB: 'GBR',
};

const isoDateInput = calendarDate();

export const tendersInputShape = {
  text: z.string().trim().max(100).optional().describe('Words that must all occur in the notice (anywhere in it), e.g. "rengøring" or "vinduespudsning skoler". At most 8 words.'),
  cpv: z
    .array(z.string().trim().regex(/^\d{8}(-\d)?$/, 'A CPV code has 8 digits.'))
    .max(20)
    .optional()
    .describe('CPV codes of the work, e.g. 90910000 (cleaning) or 45000000 (construction work). Sub-codes are not included automatically.'),
  country: z.string().trim().regex(/^[A-Za-z]{2,3}$/).optional().describe('Buyer country, ISO code (DNK or DK). Default DNK.'),
  region: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}[0-9A-Za-z]{0,3}$/, 'A NUTS code such as DK01 (Hovedstaden) or DK042.')
    .optional()
    .describe('Place of performance as a NUTS code: DK01 Hovedstaden, DK02 Sjælland, DK03 Syddanmark, DK04 Midtjylland, DK05 Nordjylland.'),
  kind: z.enum(['open', 'awarded']).optional().describe('"open": tenders you can still bid on (default). "awarded": contract award notices.'),
  publishedFrom: isoDateInput.optional().describe('Only notices published on or after this date.'),
  deadlineFrom: isoDateInput.optional().describe('Open tenders only: deadline on or after this date. Default today.'),
  limit: z.number().int().min(1).max(50).optional().describe('At most this many notices (default 20, newest first).'),
};

const deadlines = z.strictObject({
  tenders: z.array(z.string()),
  requestsToParticipate: z.array(z.string()),
  questions: z.array(z.string()),
  additionalInformation: z.array(z.string()),
}).describe('All dates supplied by TED, including time and offset when unambiguously paired.');

const notice = z.strictObject({
  publicationNumber: z.string(),
  title: z.string().nullable(),
  buyer: z.string().nullable(),
  buyerCity: z.string().nullable(),
  published: z.string().nullable(),
  deadline: z.string().nullable().describe('Deadline for tenders (or for requests to participate), ISO date.'),
  estimatedValue: z.string().nullable().describe('Decimal string in `currency`.'),
  currency: z.string().nullable(),
  winners: z.array(z.string()).describe('Award notices: the winning companies.'),
  awardedValue: z.string().nullable().describe('Award notices: the total value, decimal string in `awardedCurrency`.'),
  awardedCurrency: z.string().nullable(),
  buyerContact: z.strictObject({ emails: z.array(z.string()), phones: z.array(z.string()), websites: z.array(z.string()) })
    .describe('Buyer organisation and touchpoint channels; independent lists, no person names.'),
  deadlines,
  documentsLinks: z.array(z.string()),
  submissionLinks: z.array(z.string()),
  procedureType: z.string().nullable(),
  pdfLinkDa: z.string().nullable(),
  cpv: z.array(z.string()).describe('CPV codes; TED Search supplies no labels.'),
  placeOfPerformance: z.array(z.string()),
  link: z.string(),
});

export const tendersOutputShape = {
  notices: z.array(notice),
  total: z.number().nullable().describe('How many notices match in all.'),
  source: z.string(),
};

export const tenderInputShape = {
  publicationNumber: z.string().trim().regex(/^\d{1,8}-\d{4}$/, 'A publication number such as 832269-2026.').describe('TED publication number, e.g. 832269-2026.'),
};

export const tenderOutputShape = {
  ...notice.shape,
  noticeType: z.string().nullable(),
  contractNature: z.string().nullable(),
  description: z.string().nullable(),
  lotTitles: z.array(z.string()),
  lots: z.array(z.strictObject({
    id: z.string(),
    title: z.string().nullable(),
    deadlines,
    documentsLinks: z.array(z.string()),
    submissionLinks: z.array(z.string()),
  })),
  lotDataNote: z.string().describe('TED returns separate arrays. Lot fields are associated only when their cardinality matches the lot identifiers; otherwise consult the notice-level lists and original notice.'),
  winnerIds: z.array(z.string()).describe('The winners\' identifiers (such as CVR numbers), as TED lists them. TED does not pair them with `winners`, so the order says nothing.'),
  winnerCountries: z.array(z.string()).describe('The winners\' countries, as TED lists them (not paired with `winners`).'),
  tenderValues: z.array(z.strictObject({ value: z.string(), currency: z.string().nullable() })).describe('The values of the winning tenders, decimal strings, as TED lists them (not paired with `winners`). The currency is given only when TED gives one for all of them.'),
  contractDates: z.array(z.string()).describe('Dates the contracts were concluded, as TED lists them (not paired with `winners`).'),
  source: z.string(),
};

const LIST_FIELDS = [
  'publication-number', 'notice-type', 'publication-date', 'title-proc', 'buyer-name', 'buyer-city',
  'deadline-receipt-tender-date-lot', 'deadline-receipt-request-date-lot', 'estimated-value-proc', 'estimated-value-cur-proc',
  'classification-cpv', 'place-of-performance', 'winner-name', 'result-value-notice', 'result-value-cur-notice',
  'document-url-lot', 'submission-url-lot', 'procedure-type', 'links',
  'deadline-receipt-tender-time-lot', 'deadline-receipt-request-time-lot',
  'deadline-date-lot', 'deadline-time-lot', 'deadline-receipt-answers-date-lot', 'deadline-receipt-answers-time-lot',
  'organisation-email-buyer', 'organisation-tel-buyer', 'organisation-internet-address-buyer',
  'touchpoint-email-buyer', 'touchpoint-tel-buyer', 'touchpoint-internet-address-buyer',
];
const DETAIL_FIELDS = [
  ...LIST_FIELDS, 'identifier-lot', 'contract-nature-main-proc', 'description-proc', 'description-lot', 'title-lot',
  'winner-identifier', 'winner-country', 'tender-value', 'tender-value-cur', 'contract-conclusion-date',
];

/** The caller's words as they may go into TED's expert query: letters, digits, spaces and hyphens. */
export function safeWords(text: string): string {
  return text.normalize('NFC').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

/** A three-letter country code for TED, or null. */
export function countryCode(value: string | undefined): string | null {
  const code = (value ?? 'DNK').trim().toUpperCase();
  if (code.length === 2) return ALPHA2[code] ?? null;
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

const compact = (date: string) => date.replaceAll('-', '');

/** The expert query for a search. Every part is fixed text or a checked value. */
export function tendersQuery(input: z.infer<z.ZodObject<typeof tendersInputShape>>, today: string): string {
  const country = countryCode(input.country);
  if (!country) throw new Error('Unknown country code. Use an ISO code such as DNK or DK.');
  const parts = [`buyer-country=${country}`];
  const words = input.text ? safeWords(input.text) : '';
  for (const word of words ? words.split(' ').slice(0, 8) : []) parts.push(`FT~("${word}")`);
  if (input.cpv?.length) parts.push(`classification-cpv IN (${input.cpv.map(c => c.slice(0, 8)).join(' ')})`);
  if (input.region) parts.push(`place-of-performance IN (${input.region.toUpperCase()})`);
  if (input.publishedFrom) parts.push(`publication-date>=${compact(input.publishedFrom)}`);
  if ((input.kind ?? 'open') === 'open') {
    parts.push(`notice-type IN (${OPEN_TYPES})`);
    const from = compact(input.deadlineFrom ?? today);
    parts.push(`(deadline-receipt-tender-date-lot>=${from} OR deadline-receipt-request-date-lot>=${from})`);
  } else {
    parts.push(`notice-type IN (${AWARD_TYPES})`);
  }
  return `${parts.join(' AND ')} SORT BY publication-number DESC`;
}

/** A multilingual TED value: Danish first, then English, then the first language given. */
export function inLanguage(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (typeof value === 'string' || typeof value === 'number') return [clean(value, 2000)].filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(inLanguage);
  if (typeof value === 'object') {
    const byLanguage = value as Record<string, unknown>;
    const chosen = byLanguage.dan ?? byLanguage.eng ?? byLanguage.mul ?? Object.values(byLanguage)[0];
    return inLanguage(chosen);
  }
  return [];
}

function first(value: unknown): string | null {
  return inLanguage(value)[0] ?? null;
}

function unique(values: string[], max: number): string[] {
  return [...new Set(values.filter(Boolean))].slice(0, max);
}

/** An amount from TED as a decimal string with two decimals, or null; never rounded. */
export function decimalString(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^(-?\d{1,15})(?:\.(\d{1,2})0*)?$/.exec(text);
  if (!match) return null;
  return `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
}

/** The earliest deadline on or after today, else the latest one; as an ISO date. */
function deadline(raw: Record<string, unknown>, today: string): string | null {
  const dates = [...inLanguage(raw['deadline-receipt-tender-date-lot']), ...inLanguage(raw['deadline-receipt-request-date-lot'])]
    .map(isoDate)
    .filter((d): d is string => d !== null)
    .sort();
  return dates.find(d => d >= today) ?? dates[dates.length - 1] ?? null;
}

// Keep raw positions until after association: deduplication would shift repeated per-lot values.
function datedValues(raw: Record<string, unknown>, dateField: string, timeField: string): string[] {
  const dates = inLanguage(raw[dateField]);
  const times = inLanguage(raw[timeField]);
  return dates.map((value, i) => {
    const date = isoDate(value);
    if (!date) return '';
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})?$/.test(value)) return value;
    const time = times.length === dates.length ? times[i] : undefined;
    return time && /^\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})?$/.test(time) ? `${date}T${time}` : date;
  });
}

const DEADLINE_FIELDS = {
  tenders: ['deadline-receipt-tender-date-lot', 'deadline-receipt-tender-time-lot'],
  requestsToParticipate: ['deadline-receipt-request-date-lot', 'deadline-receipt-request-time-lot'],
  questions: ['deadline-date-lot', 'deadline-time-lot'],
  additionalInformation: ['deadline-receipt-answers-date-lot', 'deadline-receipt-answers-time-lot'],
} as const;

function allDeadlines(raw: Record<string, unknown>): z.infer<typeof deadlines> {
  return {
    tenders: unique(datedValues(raw, ...DEADLINE_FIELDS.tenders), Infinity),
    requestsToParticipate: unique(datedValues(raw, ...DEADLINE_FIELDS.requestsToParticipate), Infinity),
    questions: unique(datedValues(raw, ...DEADLINE_FIELDS.questions), Infinity),
    additionalInformation: unique(datedValues(raw, ...DEADLINE_FIELDS.additionalInformation), Infinity),
  };
}

function urls(value: unknown): string[] {
  return unique(inLanguage(value).filter(value => {
    try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
  }), Infinity);
}

function danishPdf(raw: Record<string, unknown>): string | null {
  const links = raw.links as { pdf?: { DAN?: unknown } } | undefined;
  return urls(links?.pdf?.DAN)[0] ?? null;
}

function lots(raw: Record<string, unknown>) {
  const ids = inLanguage(raw['identifier-lot']);
  const at = (values: string[], index: number) => values.length === ids.length ? values[index] ?? null : null;
  return ids.map((id, i) => {
    const lotDeadlines = (fields: readonly [string, string]) => {
      const value = at(datedValues(raw, ...fields), i);
      return value ? [value] : [];
    };
    const lotLinks = (field: string) => urls(at(inLanguage(raw[field]), i));
    return {
      id,
      title: at(inLanguage(raw['title-lot']), i),
      deadlines: {
        tenders: lotDeadlines(DEADLINE_FIELDS.tenders),
        requestsToParticipate: lotDeadlines(DEADLINE_FIELDS.requestsToParticipate),
        questions: lotDeadlines(DEADLINE_FIELDS.questions),
        additionalInformation: lotDeadlines(DEADLINE_FIELDS.additionalInformation),
      },
      documentsLinks: lotLinks('document-url-lot'),
      submissionLinks: lotLinks('submission-url-lot'),
    };
  });
}

function toNotice(raw: Record<string, unknown>, today: string): z.infer<typeof notice> {
  const number = clean(raw['publication-number'], 20);
  return {
    publicationNumber: number,
    title: first(raw['title-proc']),
    buyer: first(raw['buyer-name']),
    buyerCity: first(raw['buyer-city']),
    published: isoDate(first(raw['publication-date'])),
    deadline: deadline(raw, today),
    estimatedValue: decimalString(first(raw['estimated-value-proc'])),
    currency: first(raw['estimated-value-cur-proc']),
    winners: unique(inLanguage(raw['winner-name']), 20),
    awardedValue: decimalString(first(raw['result-value-notice'])),
    awardedCurrency: first(raw['result-value-cur-notice']),
    buyerContact: {
      emails: unique([...inLanguage(raw['organisation-email-buyer']), ...inLanguage(raw['touchpoint-email-buyer'])], Infinity),
      phones: unique([...inLanguage(raw['organisation-tel-buyer']), ...inLanguage(raw['touchpoint-tel-buyer'])], Infinity),
      websites: urls([...inLanguage(raw['organisation-internet-address-buyer']), ...inLanguage(raw['touchpoint-internet-address-buyer'])]),
    },
    deadlines: allDeadlines(raw),
    documentsLinks: urls(raw['document-url-lot']),
    submissionLinks: urls(raw['submission-url-lot']),
    procedureType: first(raw['procedure-type']),
    pdfLinkDa: danishPdf(raw),
    cpv: unique(inLanguage(raw['classification-cpv']), Infinity),
    placeOfPerformance: unique(inLanguage(raw['place-of-performance']), Infinity),
    link: `https://ted.europa.eu/da/notice/-/detail/${encodeURIComponent(number)}`,
  };
}

interface SearchAnswer {
  notices?: unknown;
  totalNoticeCount?: unknown;
}

export async function searchTenders(client: UpstreamClient, input: z.infer<z.ZodObject<typeof tendersInputShape>>, now = new Date()) {
  const today = todayInDenmark(now);
  const answer = await client.search<SearchAnswer>('ted', SEARCH_PATH, {
    query: tendersQuery(input, today),
    fields: LIST_FIELDS,
    limit: input.limit ?? 20,
    page: 1,
  });
  const list = Array.isArray(answer?.notices) ? (answer.notices as Array<Record<string, unknown>>) : [];
  return {
    notices: list.filter(n => n && typeof n === 'object').map(n => toNotice(n, today)),
    total: typeof answer?.totalNoticeCount === 'number' ? answer.totalNoticeCount : null,
    source: TED_SOURCE,
  };
}

export class TenderNotFoundError extends Error {
  constructor() {
    super('TED has no notice with that publication number.');
    this.name = 'TenderNotFoundError';
  }
}

export async function getTender(client: UpstreamClient, input: { publicationNumber: string }, now = new Date()) {
  const today = todayInDenmark(now);
  const answer = await client.search<SearchAnswer>('ted', SEARCH_PATH, {
    query: `publication-number=${input.publicationNumber}`,
    fields: DETAIL_FIELDS,
    limit: 1,
    page: 1,
  });
  const raw = Array.isArray(answer?.notices) ? (answer.notices[0] as Record<string, unknown> | undefined) : undefined;
  if (!raw || typeof raw !== 'object') throw new TenderNotFoundError();
  const currencies = unique(inLanguage(raw['tender-value-cur']), 5);
  const currency = currencies.length === 1 ? (currencies[0] ?? null) : null;
  const tenderValues = inLanguage(raw['tender-value'])
    .slice(0, 50)
    .map(value => decimalString(value))
    .filter((value): value is string => value !== null)
    .map(value => ({ value, currency }));
  return {
    ...toNotice(raw, today),
    noticeType: first(raw['notice-type']),
    contractNature: first(raw['contract-nature-main-proc']),
    description: first(raw['description-proc']) ?? first(raw['description-lot']),
    lotTitles: unique(inLanguage(raw['title-lot']), Infinity),
    lots: lots(raw),
    lotDataNote: 'TED supplies separate arrays in notice order, without lot keys. Only arrays matching the lot count are associated; other values remain in the notice-level lists. Verify lot associations in the original notice.',
    winnerIds: unique(inLanguage(raw['winner-identifier']), 50),
    winnerCountries: unique(inLanguage(raw['winner-country']), 50),
    tenderValues,
    contractDates: unique(inLanguage(raw['contract-conclusion-date']).map(isoDate).filter((d): d is string => d !== null), 50),
    source: TED_SOURCE,
  };
}
