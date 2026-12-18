// The open sources (TED, Statistics Denmark, DMI, Energi Data Service) against stubs in the shape of their real answers
// (recorded 15.12.2026 and cut down). No network in CI.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decimalString, safeWords, tendersQuery } from '../src/dkdata/ted/tenders.js';
import { dstPeriod, hundredths } from '../src/dkdata/dst/statistics.js';
import { findMunicipality, nearestMunicipality } from '../src/dkdata/municipalities.js';
import { gateway, type SeenRequest } from './helpers.js';

const TED_NOTICE = {
  'publication-number': '832597-2026',
  'notice-type': 'can-standard',
  'publication-date': '2026-12-01+01:00',
  'title-proc': { dan: 'Vintertjeneste med lastbil' },
  'buyer-name': { dan: ['Eksempel Kommune'] },
  'buyer-city': { mul: ['Eksempelby'] },
  'classification-cpv': ['90620000', '90630000', '90620000'],
  'place-of-performance': ['DK022', 'DNK'],
  'winner-name': { dan: ['Vognmand A/S'] },
  'winner-identifier': ['12345674'],
  'winner-country': ['DNK'],
  'tender-value': ['234200'],
  'tender-value-cur': ['DKK'],
  'result-value-notice': '234200',
  'result-value-cur-notice': 'DKK',
  'contract-conclusion-date': ['2026-09-10Z'],
  'description-lot': { dan: ['Ruter i kommunen.'] },
  links: { html: { DAN: 'https://ted.europa.eu/da/notice/-/detail/832597-2026' } },
};

describe('TED', () => {
  it('builds the expert query from checked parts only', () => {
    expect(tendersQuery({ text: 'rengøring") OR (x', cpv: ['90910000-9'], region: 'dk01' }, '2026-12-15')).toBe(
      'buyer-country=DNK AND FT~("rengøring") AND FT~("OR") AND FT~("x") AND classification-cpv IN (90910000) AND place-of-performance IN (DK01) AND ' +
        'notice-type IN (cn-standard cn-social cn-desg) AND (deadline-receipt-tender-date-lot>=20261215 OR deadline-receipt-request-date-lot>=20261215) ' +
        'SORT BY publication-number DESC',
    );
    expect(tendersQuery({ kind: 'awarded', country: 'se', publishedFrom: '2026-01-01' }, '2026-12-15')).toBe(
      'buyer-country=SWE AND publication-date>=20260101 AND notice-type IN (can-standard can-social can-desg) SORT BY publication-number DESC',
    );
    expect(() => tendersQuery({ country: 'XX' }, '2026-12-15')).toThrow(/Unknown country/);
    expect(safeWords('a"b\\c(d)')).toBe('a b c d');
  });

  it('maps notices into the fixed form, Danish first', async () => {
    let body: Record<string, unknown> | undefined;
    const { gw } = gateway({
      'POST /v3/notices/search': (request: SeenRequest) => {
        body = request.body;
        return { body: { notices: [TED_NOTICE], totalNoticeCount: 1 } };
      },
    });
    const result = await gw.callTool('tenders', { kind: 'awarded', limit: 5 });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(body).toMatchObject({ limit: 5, page: 1 });
    expect(result.structuredContent).toEqual({
      notices: [
        {
          publicationNumber: '832597-2026',
          title: 'Vintertjeneste med lastbil',
          buyer: 'Eksempel Kommune',
          buyerCity: 'Eksempelby',
          published: '2026-12-01',
          deadline: null,
          deadlines: { tenders: [], requestsToParticipate: [], additionalInformation: [], marketConsultationAnswers: [] },
          buyerContact: { emails: [], phones: [], websites: [] },
          documentsLinks: [],
          submissionLinks: [],
          procedureType: null,
          pdfLinkDa: null,
          estimatedValue: null,
          currency: null,
          winners: ['Vognmand A/S'],
          awardedValue: '234200.00',
          awardedCurrency: 'DKK',
          cpv: ['90620000', '90630000'],
          placeOfPerformance: ['DK022', 'DNK'],
          link: 'https://ted.europa.eu/da/notice/-/detail/832597-2026',
        },
      ],
      total: 1,
      source: 'Kilde: TED (Tenders Electronic Daily), Den Europæiske Unions Publikationskontor',
    });
  });

  it('gives one notice with the award lists as TED gives them, never paired by position', async () => {
    const { gw } = gateway({ 'POST /v3/notices/search': { body: { notices: [TED_NOTICE], totalNoticeCount: 1 } } });
    const result = await gw.callTool('tender', { publicationNumber: '832597-2026' });
    expect(result.structuredContent).toMatchObject({
      description: 'Ruter i kommunen.',
      winners: ['Vognmand A/S'],
      winnerIds: ['12345674'],
      winnerCountries: ['DNK'],
      tenderValues: [{ value: '234200.00', currency: 'DKK' }],
      contractDates: ['2026-09-10'],
    });
    const empty = gateway({ 'POST /v3/notices/search': { body: { notices: [], totalNoticeCount: 0 } } });
    expect((await empty.gw.callTool('tender', { publicationNumber: '1-2026' })).content[0]?.text).toBe(
      'TED has no notice with that publication number.',
    );
  });

  // Recorded 18 December 2026; contacts anonymised, unused link languages removed.
  const actionable = JSON.parse(readFileSync(new URL('./fixtures/ted-actionable.json', import.meta.url), 'utf8')) as Array<Record<string, unknown>>;

  it('provides action fields in one list call and requests no person-name fields', async () => {
    const { gw, fetchImpl } = gateway({
      'POST /v3/notices/search': (request: SeenRequest) => {
        const fields = request.body?.fields as string[];
        expect(fields).toEqual(expect.arrayContaining([
          'document-url-lot', 'submission-url-lot', 'deadline-date-lot', 'deadline-receipt-answers-date-lot',
          'organisation-email-buyer', 'organisation-tel-buyer', 'organisation-internet-address-buyer',
          'touchpoint-email-buyer', 'touchpoint-tel-buyer', 'touchpoint-internet-address-buyer', 'links',
        ]));
        expect(fields.some(f => /person|contact-point|touchpoint-name/.test(f))).toBe(false);
        return { body: { notices: actionable, totalNoticeCount: 3 } };
      },
    });
    const result = await gw.callTool('tenders', {});
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const rows = ((result.structuredContent as Record<string, unknown> | undefined)?.notices) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      deadlines: { requestsToParticipate: ['2027-01-22T13:00:00Z'] },
      procedureType: 'restricted',
      buyerContact: { emails: ['procurement@example.org'], phones: ['+45 00000000'] },
      pdfLinkDa: 'https://ted.europa.eu/da/notice/881763-2026/pdf',
    });
    expect(rows[2]).toMatchObject({
      deadlines: { tenders: ['2027-02-01T11:00:00Z'], additionalInformation: ['2027-01-20T22:30:00Z'], marketConsultationAnswers: [] },
      cpv: ['60000000', '34711300', '60400000', '60424000'],
      documentsLinks: ['https://eu.eu-supply.com/app/rfq/rwlentrance_s.asp?PID=450123&TID=200411111&B='],
      submissionLinks: ['https://eu.eu-supply.com/app/rfq/rwlentrance_s.asp?PID=450123&TID=200411111&B='],
    });
    expect(rows[0]).not.toHaveProperty('lots');
  });

  it('keeps lot titles, deadlines and links unpaired for matching and unequal arrays', async () => {
    const route = (raw: unknown) => gateway({ 'POST /v3/notices/search': { body: { notices: [raw] } } });
    const aligned = route(actionable[1]);
    const result = await aligned.gw.callTool('tender', { publicationNumber: '884087-2026' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    const rows = ((result.structuredContent as Record<string, unknown> | undefined)?.lots) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(['LOT-0001', 'LOT-0002', 'LOT-0003'].map(id => ({ id, title: null })));
    expect(result.structuredContent).toMatchObject({
      lotTitles: ['Comman Material', 'Indkøb af åbne kuvøser - reservedele og tilbehør', 'Indkøb af lukkede kuvøser - reservedele og tilbehør'],
      deadlines: { tenders: ['2027-01-18T11:00:00Z'] },
      documentsLinks: ['https://eu.eu-supply.com/app/rfq/rwlentrance_s.asp?PID=464213&TID=200424384&B='],
    });
    const uneven = await route(actionable[0]).gw.callTool('tender', { publicationNumber: '881763-2026' });
    expect(((uneven.structuredContent as Record<string, unknown> | undefined)?.lots)).toEqual([
      { id: 'LOT-0001', title: null },
      { id: 'LOT-0002', title: null },
    ]);
    expect(((uneven.structuredContent as Record<string, unknown> | undefined)?.documentsLinks)).toHaveLength(1);
    expect(((uneven.structuredContent as Record<string, unknown> | undefined)?.deadlines)).toMatchObject({ requestsToParticipate: ['2027-01-22T13:00:00Z'] });
  });

  it('does not infer lot ownership from equal lengths when both values belong to the first lot', async () => {
    // Both documents, submission channels and deadline rounds belong to LOT-0001;
    // LOT-0002 has none. Search flattens them and loses that ownership information.
    const raw = {
      ...TED_NOTICE,
      'identifier-lot': ['LOT-0001', 'LOT-0002'],
      'title-lot': { dan: ['First lot', 'Second lot'] },
      'document-url-lot': ['https://example.org/lot-1/specification', 'https://example.org/lot-1/appendix'],
      'submission-url-lot': ['https://example.org/lot-1/round-1', 'https://example.org/lot-1/round-2'],
      'deadline-receipt-tender-date-lot': ['2027-01-20Z', '2027-02-01Z'],
      'deadline-receipt-request-date-lot': ['2027-01-01Z', '2027-01-02Z'],
      'deadline-date-lot': ['2027-01-10Z', '2027-01-11Z'],
      'deadline-receipt-answers-date-lot': ['2026-12-20Z', '2026-12-21Z'],
    };
    const { gw } = gateway({ 'POST /v3/notices/search': { body: { notices: [raw] } } });
    const result = await gw.callTool('tender', { publicationNumber: '832597-2026' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      lots: [{ id: 'LOT-0001', title: null }, { id: 'LOT-0002', title: null }],
      lotTitles: ['First lot', 'Second lot'],
      documentsLinks: raw['document-url-lot'],
      submissionLinks: raw['submission-url-lot'],
      deadlines: {
        tenders: ['2027-01-20', '2027-02-01'],
        requestsToParticipate: ['2027-01-01', '2027-01-02'],
        additionalInformation: ['2027-01-10', '2027-01-11'],
        marketConsultationAnswers: ['2026-12-20', '2026-12-21'],
      },
    });
    expect(((result.structuredContent as Record<string, unknown> | undefined)?.lots)).toEqual([{ id: 'LOT-0001', title: null }, { id: 'LOT-0002', title: null }]);
  });

  it('handles multilingual contacts, all deadline categories, offsets and missing Danish PDFs', async () => {
    const raw = {
      ...TED_NOTICE,
      'title-proc': { eng: 'English title', dan: 'Dansk titel' },
      'organisation-email-buyer': ['procurement@example.org'],
      'touchpoint-email-buyer': { mul: ['procurement@example.org', 'tenders@example.org'] },
      'touchpoint-tel-buyer': ['+45 11111111'],
      'touchpoint-internet-address-buyer': ['https://example.org/buyer', 'javascript:alert(1)'],
      'organisation-person-buyer': ['Never return this person'],
      'deadline-receipt-tender-date-lot': ['2027-02-01+01:00'],
      'deadline-receipt-tender-time-lot': ['12:00:00+01:00'],
      'deadline-receipt-answers-date-lot': ['2027-01-25Z'],
      'deadline-receipt-answers-time-lot': ['10:00:00Z'],
      'deadline-date-lot': ['2027-01-15Z'],
      'deadline-time-lot': ['09:00:00Z'],
      links: { pdf: { ENG: 'https://example.org/en.pdf' } },
    };
    const { gw } = gateway({ 'POST /v3/notices/search': { body: { notices: [raw] } } });
    const result = await gw.callTool('tender', { publicationNumber: '832597-2026' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      title: 'Dansk titel', pdfLinkDa: null, lots: [],
      buyerContact: { emails: ['procurement@example.org', 'tenders@example.org'], phones: ['+45 11111111'], websites: ['https://example.org/buyer'] },
      deadlines: { tenders: ['2027-02-01T12:00:00+01:00'], additionalInformation: ['2027-01-15T09:00:00Z'], marketConsultationAnswers: ['2027-01-25T10:00:00Z'] },
    });
    expect(JSON.stringify(result)).not.toContain('Never return this person');
  });

  it('preserves full upstream timestamps and does not pair unequal date/time arrays', async () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/ted-answers.json', import.meta.url), 'utf8'));
    raw['deadline-receipt-tender-date-lot'] = ['2027-01-20Z', '2027-02-01Z'];
    raw['deadline-receipt-tender-time-lot'] = ['10:00:00Z'];
    delete raw['deadline-receipt-answers-time-lot'];
    const { gw } = gateway({ 'POST /v3/notices/search': { body: { notices: [raw] } } });
    const result = await gw.callTool('tenders', {});
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(((result.structuredContent as Record<string, unknown> | undefined)?.notices)).toEqual([expect.objectContaining({
      deadlines: {
        tenders: ['2027-01-20', '2027-02-01'],
        requestsToParticipate: [], additionalInformation: [],
        marketConsultationAnswers: ['2026-12-15T23:59:00+01:00'],
      },
    })]);
  });

  it('never rounds an amount', () => {
    expect(decimalString('73500000.00')).toBe('73500000.00');
    expect(decimalString('16400000')).toBe('16400000.00');
    expect(decimalString('12.5')).toBe('12.50');
    expect(decimalString('12.555')).toBeNull();
    expect(decimalString('1e9')).toBeNull();
  });
});

describe('udbud.dk', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/udbud-search.json', import.meta.url), 'utf8'));
  it('searches national notices anonymously with labels, values, deadlines and links', async () => {
    const { gw, fetchImpl } = gateway({
      'POST /soegning/public/soegeresultat': (request: SeenRequest) => {
        expect(request.host).toBe('udbud.dk');
        expect(request.body).toMatchObject({ fritekstQuery: 'rådgivning', udbudStatusFilter: 'AKTIV', pagineringDto: { maksElementer: 3, retning: 'Desc' } });
        return { body: fixture };
      },
    });
    const result = await gw.callTool('national_tenders', { text: 'rådgivning', limit: 3 });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.structuredContent).toMatchObject({ total: fixture.totaltAntalResultater,
      notices: [expect.objectContaining({ currency: 'GBP', deadlines: [] }), expect.anything(), expect.objectContaining({
        cpv: '79411100', cpvLabel: 'Rådgivning i forbindelse med virksomhedsudvikling',
        published: '2026-12-18', estimatedValue: '675000.00', deadlines: ['2027-02-07T23:59:00+01:00'],
        link: 'https://udbud.dk/detaljevisning?noticeId=f97f8a4b-795a-4ec9-b938-11f8ae637c10&noticeVersion=01&noticePublicationNumber=',
      })],
    });
    expect(JSON.stringify(result)).not.toContain('beskrivelse');
  });

  it('supports inactive notices, missing fields and empty results', async () => {
    const { gw } = gateway({ 'POST /soegning/public/soegeresultat': (request: SeenRequest) => {
      expect(request.body?.udbudStatusFilter).toBe('ALLE');
      return { body: { resultatElementDtoList: [{ noticeId: 'id', noticeVersion: '01', dataEn: { titel: 'Title' } }] } };
    } });
    const result = await gw.callTool('national_tenders', { includeInactive: true });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ total: null, notices: [expect.objectContaining({ title: 'Title', buyer: null, published: null, cpvLabel: null, deadlines: [] })] });
    const empty = gateway({ 'POST /soegning/public/soegeresultat': { body: {} } });
    expect((await empty.gw.callTool('national_tenders', {})).structuredContent).toMatchObject({ notices: [], total: null });
  });
});

const PRIS04_INFO = {
  id: 'PRIS04',
  text: 'Nettoprisindeks',
  variables: [
    { id: 'VAREGR', text: 'varegruppe', values: [{ id: '000005', text: '00 Nettoprisindeks i alt' }] },
    { id: 'ENHED', text: 'enhed', values: [{ id: '100', text: 'Indeks' }] },
    { id: 'Tid', text: 'tid', time: true, values: [{ id: '2025M10', text: '2025M10' }, { id: '2026M10', text: '2026M10' }, { id: '2026M11', text: '2026M11' }] },
  ],
};

function jsonStat(values: number[], times: string[]) {
  return {
    dataset: {
      dimension: {
        VAREGR: { category: { index: { '000005': 0 } } },
        ENHED: { category: { index: { '100': 0 } } },
        ContentsCode: { category: { index: { PRIS04: 0 } } },
        Tid: { category: { index: Object.fromEntries(times.map((t, i) => [t, i])), label: Object.fromEntries(times.map(t => [t, t])) } },
        id: ['VAREGR', 'ENHED', 'ContentsCode', 'Tid'],
        size: [1, 1, 1, times.length],
      },
      value: values,
    },
  };
}

describe('Statistics Denmark', () => {
  it('adjusts an amount exactly, with both index values and the change', async () => {
    let asked: Record<string, unknown> | undefined;
    const { gw } = gateway({
      'GET /v1/tableinfo/PRIS04': { body: PRIS04_INFO },
      'POST /v1/data': (request: SeenRequest) => {
        asked = request.body;
        return { body: jsonStat([100.93, 103.9], ['2025M10', '2026M10']) };
      },
    });
    const result = await gw.callTool('index_adjust', { amount: '12400', index: 'nettoprisindeks', from: '2025-10', to: '2026M10' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toEqual({
      amount: '12400.00',
      adjustedAmount: '12764.89',
      index: 'Nettoprisindeks',
      table: 'PRIS04',
      from: { period: '2025M10', value: '100.93' },
      to: { period: '2026M10', value: '103.90' },
      changePercent: '2.94',
      source: 'Kilde: Danmarks Statistik, tabel PRIS04',
    });
    expect(asked).toMatchObject({
      table: 'PRIS04',
      format: 'JSONSTAT',
      variables: [
        { code: 'VAREGR', values: ['000005'] },
        { code: 'ENHED', values: ['100'] },
        { code: 'Tid', values: ['2025M10', '2026M10'] },
      ],
    });
  });

  it('says which period is the latest when one is not published yet', async () => {
    const { gw } = gateway({ 'GET /v1/tableinfo/PRIS04': { body: PRIS04_INFO } });
    const result = await gw.callTool('index_adjust', { amount: 100, index: 'nettoprisindeks', from: '2025-10', to: '2027-01' });
    expect(result.content[0]?.text).toBe(
      '2027M01 is not published yet. Choose an earlier period, or read the table with dkdata_statistics_get to see the latest.',
    );
  });

  it('reads periods and amounts without floating point', () => {
    expect(dstPeriod('2025-3', 'month')).toBe('2025M03');
    expect(dstPeriod('2025-Q3', 'quarter')).toBe('2025K3');
    expect(dstPeriod('2025K5', 'quarter')).toBeNull();
    expect(hundredths('1000,5')).toBe(100050n);
    expect(hundredths(0.1)).toBe(10n);
    expect(hundredths('1.005')).toBeNull();
  });

  it('reads a table as rows, and refuses a selection over the cap', async () => {
    const { gw } = gateway({
      'GET /v1/tableinfo/PRIS04': { body: PRIS04_INFO },
      'POST /v1/data': { body: jsonStat([100.93, 103.9, 104.1], ['2025M10', '2026M10', '2026M11']) },
    });
    const result = await gw.callTool('statistics_get', { table: 'pris04', select: { Tid: ['*'] } });
    expect(result.structuredContent).toMatchObject({
      table: 'PRIS04',
      rows: [
        { varegruppe: '00 Nettoprisindeks i alt', enhed: 'Indeks', tid: '2025M10', value: 100.93 },
        { tid: '2026M10', value: 103.9 },
        { tid: '2026M11', value: 104.1 },
      ],
    });
    const unknown = await gw.callTool('statistics_get', { table: 'PRIS04', select: { OMRÅDE: ['000'] } });
    expect(unknown.content[0]?.text).toBe('The table has no variable OMRÅDE.');
  });

  it('finds tables by every word in the title', async () => {
    const { gw } = gateway({
      'GET /v1/tables': {
        body: [
          { id: 'SBLON10', text: 'Standardberegnet lønindeks', unit: '-', updated: '2026-11-30T08:00:00', firstPeriod: '2016K1', latestPeriod: '2026K3', variables: ['sektor', 'tid'] },
          { id: 'FOLK1A', text: 'Befolkningen den 1. i kvartalet', variables: ['område'] },
        ],
      },
    });
    const result = await gw.callTool('statistics_find', { text: 'Lønindeks standardberegnet' });
    expect(result.structuredContent).toMatchObject({ tables: [{ id: 'SBLON10', variables: ['sektor', 'tid'] }], more: false });
  });
});

function feature(date: string, value: number) {
  return { properties: { from: `${date}T00:00:00.001000+01:00`, value } };
}

describe('DMI', () => {
  it('counts frost, rain and windy days from one request per parameter', async () => {
    const values: Record<string, Array<[string, number]>> = {
      min_temp: [['2026-11-01', 2.1], ['2026-11-02', -1.5], ['2026-11-03', -0.1]],
      acc_precip: [['2026-11-01', 12.4], ['2026-11-02', 0], ['2026-11-03', 10]],
      max_wind_speed_10min: [['2026-11-01', 11.2], ['2026-11-02', 4], ['2026-11-03', 6]],
      snow_depth: [['2026-11-03', 2]],
    };
    const asked: string[] = [];
    const { gw } = gateway({
      'GET /v2/climateData/collections/municipalityValue/items': (request: SeenRequest) => {
        const parameter = request.query.get('parameterId') ?? '';
        asked.push(`${request.query.get('municipalityId')} ${parameter}`);
        return { body: { type: 'FeatureCollection', features: (values[parameter] ?? []).map(([d, v]) => feature(d, v)) } };
      },
    });
    const result = await gw.callTool('weather_history', { municipality: 'Vejle Kommune', from: '2026-11-01', to: '2026-11-03' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      municipality: { code: '0630', name: 'Vejle' },
      summary: { days: 3, daysWithData: 3, frostDays: 2, rainDays: 2, windyDays: 1, snowDays: 1, totalPrecipitationMm: 22.4 },
    });
    expect((result.structuredContent as { days: unknown[] }).days[0]).toMatchObject({
      date: '2026-11-01',
      minTempC: 2.1,
      precipitationMm: 12.4,
      maxWindMs: 11.2,
      maxTempC: null,
    });
    expect(asked).toHaveLength(7);
    expect(asked.every(a => a.startsWith('0630 '))).toBe(true);
  });

  it('refuses periods over a year and unknown places', async () => {
    const { gw, fetchImpl } = gateway({});
    expect((await gw.callTool('weather_history', { municipality: 'Vejle', from: '2024-01-01', to: '2025-06-01' })).content[0]?.text).toBe(
      'At most 366 days at a time.',
    );
    expect((await gw.callTool('weather_history', { municipality: 'Atlantis', from: '2024-01-01', to: '2024-01-02' })).isError).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('turns the forecast into °C and precipitation per hour', async () => {
    const { gw } = gateway({
      'GET /v1/forecastedr/collections/harmonie_dini_sf/position': {
        body: {
          type: 'Coverage',
          domain: { axes: { t: { values: ['2026-12-15T06:00:00.000Z', '2026-12-15T07:00:00.000Z', '2026-12-16T00:00:00.000Z'] } } },
          ranges: {
            'temperature-2m': { values: [273.15, 275.65, 271.15] },
            'wind-speed-10m': { values: [2.66, 3.1, 8] },
            'gust-wind-speed-10m': { values: [4.8, 5.8, 14] },
            'total-precipitation': { values: [0, 0.4, 1.4] },
          },
        },
      },
    });
    const result = await gw.callTool('weather_forecast', { latitude: 55.7, longitude: 9.53 });
    expect(result.structuredContent).toMatchObject({
      place: { municipality: 'Vejle' },
      hours: [
        { time: '2026-12-15T06:00:00Z', temperatureC: 0, windMs: 2.7, gustMs: 4.8, precipitationMm: 0 },
        { time: '2026-12-15T07:00:00Z', temperatureC: 2.5, precipitationMm: 0.4 },
        { time: '2026-12-16T00:00:00Z', temperatureC: -2, precipitationMm: 1 },
      ],
      days: [
        { date: '2026-12-15', minTempC: 0, maxTempC: 2.5, maxWindMs: 3.1, precipitationMm: 0.4 },
        { date: '2026-12-16', minTempC: -2, maxGustMs: 14, precipitationMm: 1 },
      ],
    });
  });

  it('knows the municipalities by name, code and position', () => {
    expect(findMunicipality('høje taastrup')?.code).toBe('0169');
    expect(findMunicipality('630')?.name).toBe('Vejle');
    expect(nearestMunicipality(55.676, 12.568).name).toMatch(/København|Frederiksberg/);
  });
});

describe('Energi Data Service', () => {
  it('reads hourly prices before 1 October 2025 and quarter hours after, averaged per hour over more than two days', async () => {
    const asked: string[] = [];
    const { gw } = gateway({
      'GET /dataset/Elspotprices': (request: SeenRequest) => {
        asked.push(`Elspotprices ${request.query.get('start')} ${request.query.get('end')} ${request.query.get('filter')}`);
        return { body: { records: [{ HourUTC: '2025-09-30T21:00:00', HourDK: '2025-09-30T23:00:00', PriceArea: 'DK2', SpotPriceDKK: 750, SpotPriceEUR: 100.5 }] } };
      },
      'GET /dataset/DayAheadPrices': (request: SeenRequest) => {
        asked.push(`DayAheadPrices ${request.query.get('start')} ${request.query.get('end')}`);
        return {
          body: {
            records: [
              { TimeUTC: '2025-09-30T22:00:00', TimeDK: '2025-10-01T00:00:00', DayAheadPriceDKK: 1000, DayAheadPriceEUR: 134 },
              { TimeUTC: '2025-09-30T22:15:00', TimeDK: '2025-10-01T00:15:00', DayAheadPriceDKK: 1200, DayAheadPriceEUR: 160.8 },
            ],
          },
        };
      },
    });
    const result = await gw.callTool('electricity_prices', { area: 'DK2', from: '2025-09-30', to: '2025-10-02' });
    expect(asked).toEqual(['Elspotprices 2025-09-30 2025-10-01 {"PriceArea":["DK2"]}', 'DayAheadPrices 2025-10-01 2025-10-03']);
    expect(result.structuredContent).toMatchObject({
      resolution: '1 hour (quarter hours averaged)',
      prices: [
        { time: '2025-09-30T23:00:00', dkkPerMwh: 750, dkkPerKwh: 0.75 },
        { time: '2025-10-01T00:00:00', dkkPerMwh: 1100, dkkPerKwh: 1.1 },
      ],
      cheapest: { time: '2025-09-30T23:00:00' },
      mostExpensive: { time: '2025-10-01T00:00:00' },
      averageDkkPerKwh: 0.925,
    });
  });

  it('averages five-minute CO2 values per hour and per day', async () => {
    const { gw } = gateway({
      'GET /dataset/CO2Emis': {
        body: {
          records: [
            { Minutes5UTC: '2026-12-13T23:00:00', Minutes5DK: '2026-12-14T00:00:00', CO2Emission: 250 },
            { Minutes5UTC: '2026-12-13T23:05:00', Minutes5DK: '2026-12-14T00:05:00', CO2Emission: 248 },
            { Minutes5UTC: '2026-12-14T00:00:00', Minutes5DK: '2026-12-14T01:00:00', CO2Emission: 200 },
          ],
        },
      },
    });
    const result = await gw.callTool('co2_emissions', { area: 'DK1', from: '2026-12-14', to: '2026-12-14' });
    expect(result.structuredContent).toMatchObject({
      hours: [
        { time: '2026-12-14T00:00:00', gramsPerKwh: 249 },
        { time: '2026-12-14T01:00:00', gramsPerKwh: 200 },
      ],
      days: [{ date: '2026-12-14', gramsPerKwh: 232.7 }],
      averageGramsPerKwh: 232.7,
    });
  });

  it('gives the night the clocks go back 25 hours, the two 02:00 hours apart', async () => {
    // 25 October 2026: 02:00-03:00 Danish time comes twice, first in summer time (00:00 UTC), then in winter time (01:00 UTC).
    const quarters: Array<Record<string, unknown>> = [];
    for (let h = 0; h < 25; h += 1) {
      for (let q = 0; q < 4; q += 1) {
        const utc = new Date(Date.UTC(2026, 9, 24, 22 + h, q * 15));
        const offset = utc < new Date(Date.UTC(2026, 9, 25, 1)) ? 2 : 1;
        const dk = new Date(utc.getTime() + offset * 3_600_000);
        quarters.push({ TimeUTC: utc.toISOString().slice(0, 19), TimeDK: dk.toISOString().slice(0, 19), DayAheadPriceDKK: h * 10, DayAheadPriceEUR: h });
      }
    }
    const { gw } = gateway({
      'GET /dataset/DayAheadPrices': (request: SeenRequest) => {
        expect(request.query.get('sort')).toBe('TimeUTC asc');
        return { body: { records: quarters } };
      },
      'GET /dataset/CO2Emis': {
        body: {
          records: [
            { Minutes5UTC: '2026-10-25T00:00:00', Minutes5DK: '2026-10-25T02:00:00', CO2Emission: 100 },
            { Minutes5UTC: '2026-10-25T01:00:00', Minutes5DK: '2026-10-25T02:00:00', CO2Emission: 300 },
          ],
        },
      },
    });
    const prices = (await gw.callTool('electricity_prices', { area: 'DK1', from: '2026-10-24', to: '2026-10-26' })).structuredContent as {
      prices: Array<{ time: string; timeUtc: string; dkkPerMwh: number }>;
    };
    const day = prices.prices.filter(p => p.time.startsWith('2026-10-25'));
    expect(day).toHaveLength(25);
    expect(day.filter(p => p.time === '2026-10-25T02:00:00')).toEqual([
      { time: '2026-10-25T02:00:00', timeUtc: '2026-10-25T00:00:00', dkkPerMwh: 20, eurPerMwh: 2, dkkPerKwh: 0.02 },
      { time: '2026-10-25T02:00:00', timeUtc: '2026-10-25T01:00:00', dkkPerMwh: 30, eurPerMwh: 3, dkkPerKwh: 0.03 },
    ]);
    const co2 = await gw.callTool('co2_emissions', { area: 'DK1', from: '2026-10-25', to: '2026-10-25' });
    expect(co2.structuredContent).toMatchObject({
      hours: [
        { time: '2026-10-25T02:00:00', timeUtc: '2026-10-25T00:00:00', gramsPerKwh: 100 },
        { time: '2026-10-25T02:00:00', timeUtc: '2026-10-25T01:00:00', gramsPerKwh: 300 },
      ],
      days: [{ date: '2026-10-25', gramsPerKwh: 200 }],
    });
  });

  it('refuses more than 31 days', async () => {
    const { gw } = gateway({});
    expect((await gw.callTool('co2_emissions', { area: 'DK1', from: '2026-01-01', to: '2026-03-01' })).content[0]?.text).toBe(
      'At most 31 days at a time.',
    );
  });
});

describe('dates', () => {
  it('refuses a day that does not exist in the calendar, before anything is asked', async () => {
    const { gw, fetchImpl } = gateway({});
    const calls: Array<[string, Record<string, string>]> = [
      ['weather_history', { municipality: 'Vejle', from: '2026-02-30', to: '2026-03-02' }],
      ['electricity_prices', { area: 'DK1', from: '2026-04-31', to: '2026-05-01' }],
      ['co2_emissions', { area: 'DK1', from: '2026-01-01', to: '2026-13-01' }],
      ['tenders', { publishedFrom: '2025-02-29' }],
      ['tenders', { deadlineFrom: '2026-1-5' }],
    ];
    for (const [tool, input] of calls) {
      const result = await gw.callTool(tool, input);
      expect(result.isError, tool).toBe(true);
      expect(result.content[0]?.text, tool).toMatch(/A date that exists, as YYYY-MM-DD/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a leap day', async () => {
    const { isCalendarDate } = await import('../src/dkdata/common.js');
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-29')).toBe(false);
  });
});
