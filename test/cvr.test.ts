// The company answer, against Datafordeler's CVR/v2 GraphQL service as a stub (the real one answers only from the IP
// addresses of the operator's IT system). The shapes are those of Datafordeler's published schema (CVR.graphql).
import { describe, expect, it } from 'vitest';
import { companyWarnings, formatCvrAddress, latestEmployment, normalizeCvr } from '../src/dkdata/cvr/company.js';
import { DKDATA_TOOLS } from '../src/tools/dkdata.js';
import { gateway, gql, type Routes, TEST_KEY } from './helpers.js';

// A made-up company with a valid CVR number (modulus 11).
const CVR = '12345674';
const COMPANY_ID = 'company-1';

function routes(overrides: Routes = {}): Routes {
  return {
    'graphql CVR_Virksomhed': gql('CVR_Virksomhed', [
      { id: COMPANY_ID, CVRNummer: Number(CVR), status: 'NORMAL', virksomhedStartdato: '2004-03-01', virksomhedOphoersdato: null, registreringFra: '2026-05-02T10:00:00Z' },
    ]),
    'graphql CVR_Navn': gql('CVR_Navn', [
      { vaerdi: 'Eksempel Byg ApS', sekvens: 0 },
      { vaerdi: 'Gammelt Navn ApS', sekvens: 1 },
    ]),
    'graphql CVR_Branche': gql('CVR_Branche', [
      { vaerdi: '412000', vaerdiTekst: 'Opførelse af bygninger', sekvens: 0 },
      { vaerdi: '433200', vaerdiTekst: 'Tømrer- og bygningssnedkervirksomhed', sekvens: 1 },
    ]),
    'graphql CVR_Virksomhedsform': gql('CVR_Virksomhedsform', [{ vaerdi: '80', vaerdiTekst: 'Anpartsselskab' }]),
    'graphql CVR_Reklamebeskyttelse': gql('CVR_Reklamebeskyttelse', [{ vaerdi: true }]),
    'graphql CVR_Beskaeftigelse': gql('CVR_Beskaeftigelse', [
      { antal: 18, beskaeftigelsestalstype: 'AARSVAERK', datoFra: '2025-01-01', datoTil: '2025-12-31', intervalFra: 10, intervalTil: 19 },
      { antal: 23, beskaeftigelsestalstype: 'ANTAL_ANSATTE', datoFra: '2026-09-01', datoTil: '2026-09-30', intervalFra: 20, intervalTil: 49 },
      { antal: 21, beskaeftigelsestalstype: 'ANTAL_ANSATTE', datoFra: '2026-08-01', datoTil: '2026-08-31', intervalFra: 20, intervalTil: 49 },
    ]),
    'graphql CVR_Produktionsenhed': request =>
      request.body?.variables && 'p' in (request.body.variables as object)
        ? gql('CVR_Produktionsenhed', [{ tilknyttetVirksomhedsCVRNummer: Number(CVR) }])
        : gql('CVR_Produktionsenhed', [
            { id: 'unit-1', pNummer: 1012345678, status: 'Aktiv', produktionsenhedOphoersdato: null, tilknyttetTilVirksomhedOphoersdato: null },
            { id: 'unit-2', pNummer: 1012345679, status: 'Ophørt', produktionsenhedOphoersdato: '2020-01-01', tilknyttetTilVirksomhedOphoersdato: null },
          ]),
    'graphql CVR_Adressering': gql('CVR_Adressering', [
      { CVREnhedsId: COMPANY_ID, AdresseringAnvendelse: 'BELIGGENHEDSADRESSE', CVRAdresse_vejnavn: 'Eksempelvej', CVRAdresse_husnummerFra: '12', CVRAdresse_postnummer: '8000', CVRAdresse_postdistrikt: 'Aarhus C', CVRAdresse_kommunenavn: 'AARHUS' },
      { CVREnhedsId: COMPANY_ID, AdresseringAnvendelse: 'POSTADRESSE', CVRAdresse_postboks: '40', CVRAdresse_postnummer: '8100', CVRAdresse_postdistrikt: 'Aarhus C' },
      { CVREnhedsId: 'unit-1', AdresseringAnvendelse: 'BELIGGENHEDSADRESSE', CVRAdresse_vejnavn: 'Prøvegade', CVRAdresse_husnummerFra: '3', CVRAdresse_postnummer: '7100', CVRAdresse_postdistrikt: 'Vejle' },
    ]),
    ...overrides,
  };
}

describe('CVR numbers', () => {
  it('accepts eight digits that pass modulus 11, with DK and spaces', () => {
    expect(normalizeCvr(CVR)).toBe(CVR);
    expect(normalizeCvr(`DK ${CVR.slice(0, 4)} ${CVR.slice(4)}`)).toBe(CVR);
    expect(normalizeCvr('12345678')).toBeNull();
    expect(normalizeCvr('0234567')).toBeNull();
  });
});

describe('dkdata_company', () => {
  it('answers one company from targeted calls, with the key in the query string only', async () => {
    const { gw, fetchImpl } = gateway(routes());
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      cvr: CVR,
      name: 'Eksempel Byg ApS',
      status: 'NORMAL',
      active: true,
      warnings: [],
      companyForm: { code: '80', text: 'Anpartsselskab' },
      startDate: '2004-03-01',
      endDate: null,
      address: 'Eksempelvej 12, 8000 Aarhus C',
      postalAddress: 'Postboks 40, 8100 Aarhus C',
      municipality: 'AARHUS',
      mainIndustry: { code: '412000', text: 'Opførelse af bygninger' },
      otherIndustries: [{ code: '433200', text: 'Tømrer- og bygningssnedkervirksomhed' }],
      employees: { count: 23, range: '20-49', kind: 'ANTAL_ANSATTE', from: '2026-09-01', to: '2026-09-30' },
      advertisingProtected: true,
      productionUnits: [
        { pNumber: '1012345678', active: true, status: 'Aktiv', address: 'Prøvegade 3, 7100 Vejle' },
        { pNumber: '1012345679', active: false, status: 'Ophørt', address: null },
      ],
      moreProductionUnits: false,
      requestedPNumber: null,
      lastRegistered: '2026-05-02',
      failures: [],
      source: 'Kilde: CVR, Erhvervsstyrelsen, via Datafordeleren',
    });
    const urls = fetchImpl.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.every(url => url.origin === 'https://graphql.datafordeler.dk' && url.pathname === '/CVR/v2')).toBe(true);
    expect(urls.every(url => url.searchParams.get('apiKey') === TEST_KEY)).toBe(true);
    expect(fetchImpl.mock.calls.every(([, init]) => init?.method === 'POST' && init.redirect === 'manual')).toBe(true);
    // One root field per query, as Datafordeler requires.
    for (const [, init] of fetchImpl.mock.calls) {
      const query = String(JSON.parse(String(init?.body)).query);
      expect(query.match(/\bCVR_[A-Za-z]+\s*\(/g)).toHaveLength(1);
    }
  });

  it('finds the company of a P-number', async () => {
    const { gw } = gateway(routes());
    const result = await gw.callTool('company', { pNumber: '1012345678' });
    expect(result.structuredContent).toMatchObject({ cvr: CVR, requestedPNumber: '1012345678' });
  });

  it('gives a clear warning for a bankrupt company', async () => {
    const { gw } = gateway(
      routes({
        'graphql CVR_Virksomhed': gql('CVR_Virksomhed', [
          { id: COMPANY_ID, CVRNummer: Number(CVR), status: 'UNDER KONKURS', virksomhedStartdato: '2004-03-01', virksomhedOphoersdato: null },
        ]),
      }),
    );
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.structuredContent).toMatchObject({ active: false, warnings: ['Under bankruptcy proceedings.'] });
  });

  it('returns what it could read when a part fails, and says which part', async () => {
    const { gw } = gateway(routes({ 'graphql CVR_Beskaeftigelse': { status: 503, body: { message: 'down' } } }));
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      name: 'Eksempel Byg ApS',
      employees: null,
      failures: ['employees: Datafordeler request failed with HTTP 503'],
    });
  });

  it('refuses an invalid CVR number before asking anything, and says when there is no such company', async () => {
    const { gw, fetchImpl } = gateway(routes({ 'graphql CVR_Virksomhed': gql('CVR_Virksomhed', []) }));
    expect((await gw.callTool('company', { cvr: '12345678' })).content[0]?.text).toMatch(/not a valid CVR number/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await gw.callTool('company', { cvr: CVR })).content[0]?.text).toBe('No company in CVR has that CVR number.');
    expect((await gw.callTool('company', {})).content[0]?.text).toBe('Give either cvr or pNumber.');
  });

  it('keeps only Datafordeler’s own code from a GraphQL error', async () => {
    const { gw } = gateway({
      'graphql CVR_Virksomhed': { body: { errors: [{ message: `bad query ${TEST_KEY}`, extensions: { code: 'DAF-GQL-0010' } }] } },
    });
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('Datafordeler refused the query (DAF-GQL-0010).');
  });

  it('answers with a fixed text, and asks nothing, without a key', async () => {
    const { gw, fetchImpl } = gateway(routes(), { datafordelerApiKey: undefined });
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('Datafordeler key not configured: company and property lookups are not available on this server.');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('no people', () => {
  it('never shows a c/o name, which is often a person, and never asks for one', async () => {
    const { gw, fetchImpl } = gateway(
      routes({
        'graphql CVR_Adressering': gql('CVR_Adressering', [
          { CVREnhedsId: COMPANY_ID, AdresseringAnvendelse: 'BELIGGENHEDSADRESSE', coNavn: 'Hanne Testesen', CVRAdresse_vejnavn: 'Eksempelvej', CVRAdresse_husnummerFra: '12', CVRAdresse_postnummer: '8000', CVRAdresse_postdistrikt: 'Aarhus C' },
          { CVREnhedsId: COMPANY_ID, AdresseringAnvendelse: 'POSTADRESSE', coNavn: 'Hanne Testesen', CVRAdresse_postboks: '40', CVRAdresse_postnummer: '8100', CVRAdresse_postdistrikt: 'Aarhus C' },
        ]),
      }),
    );
    const result = await gw.callTool('company', { cvr: CVR });
    expect(result.structuredContent).toMatchObject({ address: 'Eksempelvej 12, 8000 Aarhus C', postalAddress: 'Postboks 40, 8100 Aarhus C' });
    expect(JSON.stringify(result)).not.toMatch(/Testesen|c\/o/);
    for (const [, init] of fetchImpl.mock.calls) expect(String(init?.body)).not.toContain('coNavn');
  });
});

describe('the parts of the answer', () => {
  it('writes the address as on a letter', () => {
    expect(
      formatCvrAddress({ CVRAdresse_vejnavn: 'Søndergade', CVRAdresse_husnummerFra: '12B', CVRAdresse_etagebetegnelse: '2', CVRAdresse_doerbetegnelse: 'th', CVRAdresse_postnummer: '7100', CVRAdresse_postdistrikt: 'Vejle' }),
    ).toBe('Søndergade 12B, 2. th., 7100 Vejle');
    expect(formatCvrAddress({ CVRAdresse_vejnavn: 'Vej', CVRAdresse_husnummerFra: '2', CVRAdresse_husnummerTil: '6' })).toBe('Vej 2-6');
  });

  it('names closures in plain words', () => {
    expect(companyWarnings('OPLØST EFTER KONKURS', '2024-01-01', '2026-12-15')).toEqual(['Dissolved after bankruptcy.']);
    expect(companyWarnings('UNDER TVANGSOPLØSNING', null, '2026-12-15')).toEqual(['Under compulsory dissolution.']);
    expect(companyWarnings('UNDER FRIVILLIG LIKVIDATION', null, '2026-12-15')).toEqual(['In liquidation.']);
    expect(companyWarnings('NORMAL', '2025-06-30', '2026-12-15')).toEqual(['Ceased on 2025-06-30.']);
    expect(companyWarnings('NORMAL', '2027-06-30', '2026-12-15')).toEqual([]);
  });

  it('takes the latest employment figure', () => {
    expect(latestEmployment([])).toBeNull();
    expect(latestEmployment([{ antal: null, datoFra: '2026-01-01', datoTil: '2026-03-31', intervalFra: 50 }])).toEqual({
      count: null,
      range: '50+',
      kind: null,
      from: '2026-01-01',
      to: '2026-03-31',
    });
  });

  it('declares the request in the catalog', () => {
    expect(DKDATA_TOOLS.find(t => t.name === 'dkdata_company')?.upstream).toEqual([
      { access: 'read', source: 'datafordeler', method: 'POST', path: '/CVR/v2' },
    ]);
  });
});
