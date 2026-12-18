// Addresses and properties against Datafordeler's DAR, BBR, MAT and VUR GraphQL services as stubs. The shapes are those
// of Datafordeler's published schemas (DAR.graphql, BBR.graphql, MAT.graphql, VUR.graphql).
import { describe, expect, it } from 'vitest';
import { normalizeAddressText } from '../src/dkdata/property/property.js';
import { gateway, gql, type Routes, type SeenRequest } from './helpers.js';

const ADDRESS_ID = '0a3f5089-1111-32b8-e044-0003ba298018';
const HOUSE = {
  id_lokalId: ADDRESS_ID,
  adgangsadressebetegnelse: 'Eksempelvej 12, 8000 Aarhus C',
  husnummertekst: '12',
  vejmidte: '0751-1234',
  status: '3',
  jordstykke: 'parcel-1',
};

function byText(request: SeenRequest) {
  const variables = request.body?.variables as { text?: string; id?: string };
  if (variables.id === ADDRESS_ID) return gql('DAR_Husnummer', [HOUSE]);
  const all = [
    HOUSE,
    { ...HOUSE, id_lokalId: '0a3f5089-2222-32b8-e044-0003ba298018', adgangsadressebetegnelse: 'Eksempelvej 120, 8000 Aarhus C', husnummertekst: '120' },
    { ...HOUSE, id_lokalId: '0a3f5089-3333-32b8-e044-0003ba298018', adgangsadressebetegnelse: 'Eksempelvej 14, 8000 Aarhus C', status: '4' },
  ];
  return gql('DAR_Husnummer', all.filter(h => variables.text !== undefined && h.adgangsadressebetegnelse.startsWith(variables.text)));
}

function routes(overrides: Routes = {}): Routes {
  return {
    'graphql DAR_Husnummer': byText,
    'graphql BBR_Bygning': gql('BBR_Bygning', [
      {
        byg007Bygningsnummer: 1,
        byg021BygningensAnvendelse: '321',
        byg026Opfoerelsesaar: 1978,
        byg027OmTilbygningsaar: 2004,
        byg038SamletBygningsareal: 1240,
        byg039BygningensSamledeBoligAreal: 0,
        byg040BygningensSamledeErhvervsAreal: 1240,
        byg041BebyggetAreal: 620,
        byg054AntalEtager: 2,
        byg032YdervaeggensMateriale: '1',
        byg033Tagdaekningsmateriale: '1',
        byg056Varmeinstallation: '1',
        byg057Opvarmningsmiddel: null,
        byg058SupplerendeVarme: null,
        status: '6',
      },
      { byg007Bygningsnummer: 2, byg021BygningensAnvendelse: '910', status: '10' },
    ]),
    'graphql MAT_Jordstykke': gql('MAT_Jordstykke', [
      { matrikelnummer: '12a', ejerlavLokalId: 'district-1', registreretAreal: 2400, vejareal: 0, samletFastEjendomLokalId: '100200300' },
    ]),
    'graphql MAT_Ejerlav': gql('MAT_Ejerlav', [{ ejerlavsnavn: 'Eksempel By, Testsogn', ejerlavskode: 1234567 }]),
    'graphql VUR_BFEKrydsreference': gql('VUR_BFEKrydsreference', [{ fkEjendomsvurderingID: 11 }, { fkEjendomsvurderingID: 12 }]),
    'graphql VUR_Ejendomsvurdering': gql('VUR_Ejendomsvurdering', [
      { aar: 2022, ejendomvaerdiBeloeb: 9_000_000, grundvaerdiBeloeb: 1_500_000, juridiskKategoriTekst: 'Erhverv', aendringDato: '2024-02-01' },
      { aar: 2024, ejendomvaerdiBeloeb: 9_800_000, grundvaerdiBeloeb: 1_650_000, juridiskKategoriTekst: 'Erhverv', aendringDato: '2026-03-01' },
    ]),
    ...overrides,
  };
}

describe('dkdata_address', () => {
  it('finds current addresses by the start of their text, with the municipality from the road code', async () => {
    const { gw, fetchImpl } = gateway(routes());
    const result = await gw.callTool('address', { address: 'Eksempelvej 12' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toEqual({
      matches: [
        {
          addressId: ADDRESS_ID,
          address: 'Eksempelvej 12, 8000 Aarhus C',
          street: 'Eksempelvej',
          houseNumber: '12',
          postalCode: '8000',
          city: 'Aarhus C',
          municipalityCode: '0751',
          municipality: 'Aarhus',
        },
        expect.objectContaining({ address: 'Eksempelvej 120, 8000 Aarhus C' }),
      ],
      more: false,
      source: 'Kilde: Danmarks Adresseregister (DAR), via Datafordeleren',
    });
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/DAR/v2');
  });

  it('tries again with a capital letter, and leaves out retired addresses', async () => {
    const { gw, fetchImpl } = gateway(routes());
    const result = await gw.callTool('address', { address: 'eksempelvej 14' });
    expect(result.structuredContent).toMatchObject({ matches: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('writes the text as DAR does', () => {
    expect(normalizeAddressText('  Eksempelvej   12 8000 Aarhus C ')).toBe('Eksempelvej 12, 8000 Aarhus C');
    expect(normalizeAddressText('Eksempelvej 12 ,8000 Aarhus C')).toBe('Eksempelvej 12, 8000 Aarhus C');
  });
});

describe('dkdata_property', () => {
  it('gathers buildings, parcel and valuation for one address', async () => {
    const { gw } = gateway(routes());
    const result = await gw.callTool('property', { addressId: ADDRESS_ID });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      address: { address: 'Eksempelvej 12, 8000 Aarhus C', municipality: 'Aarhus' },
      buildings: [
        {
          buildingNumber: 1,
          use: { code: '321', text: 'Bygning til kontor' },
          yearBuilt: 1978,
          yearRebuilt: 2004,
          totalAreaM2: 1240,
          commercialAreaM2: 1240,
          floors: 2,
          roof: { code: '1', text: 'Tagpap med lille hældning' },
          outerWalls: { code: '1', text: 'Mursten' },
          heatingInstallation: { code: '1', text: 'Fjernvarme/blokvarme' },
          heatingFuel: null,
          status: 'Opført',
        },
      ],
      moreBuildings: false,
      parcel: {
        cadastralNumber: '12a',
        cadastralDistrict: 'Eksempel By, Testsogn',
        cadastralDistrictCode: '1234567',
        registeredAreaM2: 2400,
        propertyNumber: '100200300',
      },
      valuation: { year: 2024, propertyValue: '9800000.00', landValue: '1650000.00', currency: 'DKK', category: 'Erhverv', changed: '2026-03-01' },
      failures: [],
    });
  });

  it('asks the versions of DAR, BBR, MAT and VUR that Datafordeler has in operation', async () => {
    // DAR, MAT and VUR answer 404 at v1: the services are v2, as CVR is.
    const { gw, fetchImpl } = gateway(routes());
    await gw.callTool('property', { addressId: ADDRESS_ID });
    const paths = new Set(fetchImpl.mock.calls.map(call => new URL(String(call[0])).pathname));
    expect([...paths].sort()).toEqual(['/BBR/v2', '/DAR/v2', '/MAT/v2', '/VUR/v2']);
  });

  it('asks for what is valid now in both time dimensions, as Datafordeler requires for current data', async () => {
    // Without registreringstid Datafordeler answers every registration of an address, so one address came back several
    // times and a property by text found "2 addresses". CVR is the only register without the argument.
    const { gw, fetchImpl } = gateway(routes());
    await gw.callTool('property', { addressId: ADDRESS_ID });
    for (const call of fetchImpl.mock.calls) {
      const url = new URL(String(call[0]));
      if (url.pathname === '/VUR/v2') continue;
      const body = JSON.parse(String((call[1] as RequestInit).body)) as { query: string };
      expect(body.query, url.pathname).toContain('registreringstid: $t, virkningstid: $t');
    }
  });

  it('takes an address once when Datafordeler answers several registrations of it', async () => {
    const { gw } = gateway(routes({ 'graphql DAR_Husnummer': gql('DAR_Husnummer', [HOUSE, { ...HOUSE }]) }));
    const result = await gw.callTool('property', { address: 'Eksempelvej 12, 8000 Aarhus C' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ address: { addressId: ADDRESS_ID } });
  });

  it('takes an address as text when it gives exactly one', async () => {
    const { gw } = gateway(routes());
    expect((await gw.callTool('property', { address: 'Eksempelvej 12, 8000 Aarhus C' })).structuredContent).toMatchObject({
      address: { addressId: ADDRESS_ID },
    });
    const several = await gw.callTool('property', { address: 'Eksempelvej 1' });
    expect(several.isError).toBe(true);
    expect(several.content[0]?.text).toMatch(/2 addresses start with that text/);
  });

  it('returns the rest when a register fails, and says which', async () => {
    const { gw } = gateway(routes({ 'graphql VUR_BFEKrydsreference': { status: 500, body: {} } }));
    const result = await gw.callTool('property', { addressId: ADDRESS_ID });
    expect(result.structuredContent).toMatchObject({
      valuation: null,
      failures: ['valuation: Datafordeler request failed with HTTP 500'],
      parcel: { cadastralNumber: '12a' },
    });
  });

  it('refuses an address id that is not a UUID', async () => {
    const { gw, fetchImpl } = gateway(routes());
    expect((await gw.callTool('property', { addressId: 'abc' })).isError).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
