// Anonymous search used by udbud.dk's public website, observed 18 December 2026.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { clean } from '../common.js';
import { decimalString } from '../ted/tenders.js';

export const nationalTendersInputShape = {
  text: z.string().trim().max(100).optional().describe('Search words for national procurement notices on udbud.dk.'),
  includeInactive: z.boolean().optional().describe('Include inactive notices. Default false. Active results may include procurement plans.'),
  limit: z.number().int().min(1).max(50).optional().describe('At most this many notices, newest first (default 20).'),
};

export const nationalTendersOutputShape = {
  notices: z.array(z.strictObject({
    id: z.string(),
    version: z.string(),
    title: z.string().nullable(),
    buyer: z.string().nullable(),
    published: z.string().nullable(),
    noticeType: z.string().nullable(),
    cpv: z.string().nullable(),
    cpvLabel: z.string().nullable(),
    deadlines: z.array(z.string()).describe('Dates supplied by the search feed; their purpose is not labelled.'),
    estimatedValue: z.string().nullable(),
    currency: z.string().nullable(),
    link: z.string(),
  })),
  total: z.number().nullable(),
  source: z.string(),
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function searchNationalTenders(client: UpstreamClient, input: z.infer<z.ZodObject<typeof nationalTendersInputShape>>) {
  const answer = await client.search<Record<string, unknown>>('udbud', '/soegning/public/soegeresultat', {
    fritekstQuery: input.text,
    pagineringDto: { maksElementer: input.limit ?? 20, aktuelSide: 1, sorteringFelt: 'PUBLIKATION_DATO', retning: 'Desc' },
    filterDto: { formularType: [], opgaveType: [], procedureType: [], smvVenligType: [] },
    udbudStatusFilter: input.includeInactive ? 'ALLE' : 'AKTIV',
  });
  const rows = Array.isArray(answer?.resultatElementDtoList) ? answer.resultatElementDtoList : [];
  return {
    notices: rows.map(value => {
      const row = record(value);
      const data = record(row.dataDa ?? row.dataEn);
      const text = (key: string) => clean(data[key], 2000) || null;
      const id = clean(row.noticeId, 100);
      const version = clean(row.noticeVersion, 20);
      const publicationNumber = clean(row.noticePublicationNumber, 30);
      const date = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text('publiceringsdato') ?? '');
      const query = new URLSearchParams({ noticeId: id, noticeVersion: version, noticePublicationNumber: publicationNumber });
      return {
        id, version,
        title: text('titel'),
        buyer: text('ordregiver'),
        published: date ? `${date[3]}-${date[2]}-${date[1]}` : null,
        noticeType: text('bkSubType') ?? text('formulartype'),
        cpv: text('cpvKode'),
        cpvLabel: text('cpvTitel'),
        deadlines: Array.isArray(data.tidsfrister) ? data.tidsfrister.map(v => clean(v, 50)).filter(Boolean) : [],
        estimatedValue: decimalString(data.anslaaetVaerdi),
        currency: text('anslaaetVaerdiValuta'),
        link: `https://udbud.dk/detaljevisning?${query}`,
      };
    }),
    total: typeof answer?.totaltAntalResultater === 'number' ? answer.totaltAntalResultater : null,
    source: 'Kilde: udbud.dk, Konkurrence- og Forbrugerstyrelsen',
  };
}
