// Addresses and properties from Datafordeler: the official address (DAR), the buildings at it (BBR), the cadastral
// parcel (MAT) and the latest public valuation (VUR), as one answer.
//
// An address is looked up by the start of its official text ("Eksempelvej 12, 8000 Aarhus C"), the only text search
// DAR's GraphQL service has. A property answer is a short chain of targeted calls: the address, then the buildings and
// the parcel, then the parcel's cadastral district and the property's valuations. Each part after the address may fail
// on its own: the rest is returned and `failures` says what could not be read.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { clean, intOrNull, isoDate, nodes, settled, textOrNull } from '../common.js';
import { findMunicipality } from '../municipalities.js';
import {
  BBR_STATUS,
  BUILDING_USE,
  HEATING_FUEL,
  HEATING_INSTALLATION,
  ROOF_MATERIAL,
  SUPPLEMENTARY_HEATING,
  WALL_MATERIAL,
} from './codes.js';

/** Datafordeler's GraphQL services and versions. DAR, MAT and VUR no longer answer at v1 (404); v2 is in operation for all four, as for CVR (Datafordeler's list of service versions, December 2026). */
export const SERVICES = { DAR: 'DAR/v2', BBR: 'BBR/v2', MAT: 'MAT/v2', VUR: 'VUR/v2' } as const;
export const ADDRESS_SOURCE = 'Kilde: Danmarks Adresseregister (DAR), via Datafordeleren';
export const PROPERTY_SOURCE =
  'Kilde: Danmarks Adresseregister (DAR), Bygnings- og Boligregistret (BBR), Matriklen og Ejendomsvurderingen, via Datafordeleren';

const MAX_ADDRESSES = 10;
const MAX_BUILDINGS = 20;
/** DAR statuses of an address that no longer exists or never came into force (4 nedlagt, 5 henlagt). */
const GONE_ADDRESS = new Set(['4', '5']);
/** BBR statuses of a building that is not there (sagsgrund, historisk, fejlregistreret, henlagt). */
const GONE_BUILDING = new Set(['4', '10', '11', '14']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const addressInputShape = {
  address: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .describe('The address as written on a letter, or its start: "Eksempelvej 12, 8000 Aarhus C" or "Eksempelvej 12".'),
};

const addressMatch = z.strictObject({
  addressId: z.string().describe('Id of the address (DAR); give it to dkdata_property.'),
  address: z.string().describe('The official spelling.'),
  street: z.string().nullable(),
  houseNumber: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  municipalityCode: z.string().nullable(),
  municipality: z.string().nullable(),
});

export const addressOutputShape = {
  matches: z.array(addressMatch),
  more: z.boolean().describe('More addresses start with the text; write more of it to narrow down.'),
  source: z.string(),
};

export const propertyInputShape = {
  addressId: z.string().trim().regex(UUID, 'An address id is a UUID from dkdata_address.').optional().describe('Id from dkdata_address.'),
  address: z.string().trim().min(3).max(200).optional().describe('The address, when it gives exactly one match.'),
};

const codeText = z.strictObject({ code: z.string(), text: z.string().nullable() });

export const propertyOutputShape = {
  address: addressMatch,
  buildings: z.array(
    z.strictObject({
      buildingNumber: z.number().nullable(),
      use: codeText.nullable(),
      yearBuilt: z.number().nullable(),
      yearRebuilt: z.number().nullable(),
      totalAreaM2: z.number().nullable(),
      residentialAreaM2: z.number().nullable(),
      commercialAreaM2: z.number().nullable(),
      builtUpAreaM2: z.number().nullable(),
      floors: z.number().nullable(),
      roof: codeText.nullable(),
      outerWalls: codeText.nullable(),
      heatingInstallation: codeText.nullable(),
      heatingFuel: codeText.nullable(),
      supplementaryHeating: codeText.nullable(),
      status: z.string().nullable(),
    }),
  ),
  moreBuildings: z.boolean(),
  parcel: z
    .strictObject({
      cadastralNumber: z.string().nullable(),
      cadastralDistrict: z.string().nullable(),
      cadastralDistrictCode: z.string().nullable(),
      registeredAreaM2: z.number().nullable(),
      roadAreaM2: z.number().nullable(),
      propertyNumber: z.string().nullable().describe('BFE number of the property.'),
    })
    .nullable(),
  valuation: z
    .strictObject({
      year: z.number(),
      propertyValue: z.string().nullable().describe('Decimal string, DKK.'),
      landValue: z.string().nullable().describe('Decimal string, DKK.'),
      currency: z.literal('DKK'),
      category: z.string().nullable(),
      changed: z.string().nullable(),
    })
    .nullable()
    .describe('The latest public property valuation the register has.'),
  failures: z.array(z.string()).describe('Parts that could not be read; everything else is complete.'),
  source: z.string(),
};

type AddressMatch = z.infer<typeof addressMatch>;
export type PropertyAnswer = z.infer<z.ZodObject<typeof propertyOutputShape>>;

const HOUSE_FIELDS = 'id_lokalId adgangsadressebetegnelse husnummertekst vejmidte status jordstykke';
const ADDRESS_BY_TEXT = `query ($text: String!, $t: DafDateTime!) {
  DAR_Husnummer(first: ${MAX_ADDRESSES * 2}, registreringstid: $t, virkningstid: $t, where: { adgangsadressebetegnelse: { startsWith: $text } }) {
    nodes { ${HOUSE_FIELDS} }
  }
}`;
const ADDRESS_BY_ID = `query ($id: String!, $t: DafDateTime!) {
  DAR_Husnummer(first: 1, registreringstid: $t, virkningstid: $t, where: { id_lokalId: { eq: $id } }) { nodes { ${HOUSE_FIELDS} } }
}`;
const BUILDINGS = `query ($id: String!, $t: DafDateTime!) {
  BBR_Bygning(first: ${MAX_BUILDINGS + 1}, registreringstid: $t, virkningstid: $t, where: { husnummer: { eq: $id } }) {
    nodes {
      byg007Bygningsnummer byg021BygningensAnvendelse byg026Opfoerelsesaar byg027OmTilbygningsaar
      byg038SamletBygningsareal byg039BygningensSamledeBoligAreal byg040BygningensSamledeErhvervsAreal
      byg041BebyggetAreal byg054AntalEtager byg032YdervaeggensMateriale byg033Tagdaekningsmateriale
      byg056Varmeinstallation byg057Opvarmningsmiddel byg058SupplerendeVarme status
    }
  }
}`;
const PARCEL = `query ($id: String!, $t: DafDateTime!) {
  MAT_Jordstykke(first: 1, registreringstid: $t, virkningstid: $t, where: { id_lokalId: { eq: $id } }) {
    nodes { matrikelnummer ejerlavLokalId registreretAreal vejareal samletFastEjendomLokalId }
  }
}`;
const DISTRICT = `query ($id: String!, $t: DafDateTime!) {
  MAT_Ejerlav(first: 1, registreringstid: $t, virkningstid: $t, where: { id_lokalId: { eq: $id } }) { nodes { ejerlavsnavn ejerlavskode } }
}`;
const VALUATION_REFS = `query ($bfe: Long!) {
  VUR_BFEKrydsreference(first: 50, where: { BFEnummer: { eq: $bfe } }) { nodes { fkEjendomsvurderingID } }
}`;
const VALUATIONS = `query ($ids: [Long!]!) {
  VUR_Ejendomsvurdering(first: 50, where: { id: { in: $ids } }) {
    nodes { aar ejendomvaerdiBeloeb grundvaerdiBeloeb juridiskKategoriTekst aendringDato }
  }
}`;

/** The text as DAR writes the start of an address: single spaces, and a comma before the postal code when missing. */
export function normalizeAddressText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/([0-9A-Za-zÆØÅæøå]) (\d{4} )/, '$1, $2')
    .trim();
}

function match(node: Record<string, unknown>): AddressMatch {
  const address = clean(node.adgangsadressebetegnelse, 200);
  const parts = address.split(', ');
  const place = /^(\d{4}) (.+)$/.exec(parts[parts.length - 1] ?? '');
  const houseNumber = textOrNull(node.husnummertekst, 10);
  const first = parts[0] ?? '';
  const street = houseNumber && first.endsWith(` ${houseNumber}`) ? first.slice(0, -houseNumber.length - 1) : null;
  const code = /^(\d{4})-/.exec(clean(node.vejmidte, 20))?.[1] ?? null;
  return {
    addressId: clean(node.id_lokalId, 40),
    address,
    street,
    houseNumber,
    postalCode: place?.[1] ?? null,
    city: place?.[2] ?? null,
    municipalityCode: code,
    municipality: code ? (findMunicipality(code)?.name ?? null) : null,
  };
}

/**
 * The addresses that exist, each once. Every query asks for registreringstid and virkningstid both, so Datafordeler
 * answers one registration per address; should it still answer several, the first of each id is kept.
 */
function current(list: unknown[]): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  return (list as Array<Record<string, unknown>>).filter(n => {
    if (!n || typeof n.id_lokalId !== 'string' || GONE_ADDRESS.has(clean(n.status, 4)) || seen.has(n.id_lokalId)) return false;
    seen.add(n.id_lokalId);
    return true;
  });
}

async function addressesStartingWith(client: UpstreamClient, text: string, t: string): Promise<Array<Record<string, unknown>>> {
  const normalized = normalizeAddressText(text);
  let found = current(nodes(await client.graphql(SERVICES.DAR, ADDRESS_BY_TEXT, { text: normalized, t }), 'DAR_Husnummer'));
  const capitalised = normalized.charAt(0).toUpperCase() + normalized.slice(1);
  if (found.length === 0 && capitalised !== normalized) {
    found = current(nodes(await client.graphql(SERVICES.DAR, ADDRESS_BY_TEXT, { text: capitalised, t }), 'DAR_Husnummer'));
  }
  return found;
}

export async function findAddresses(client: UpstreamClient, input: { address: string }, now: Date = new Date()) {
  const found = await addressesStartingWith(client, input.address, now.toISOString());
  return { matches: found.slice(0, MAX_ADDRESSES).map(match), more: found.length > MAX_ADDRESSES, source: ADDRESS_SOURCE };
}

function coded(table: Readonly<Record<string, string>>, value: unknown): { code: string; text: string | null } | null {
  const code = clean(value, 10);
  if (!code) return null;
  const text = table[code];
  return { code, text: text ? text.replace(/^\(UDFASES\) /, '') : null };
}

/** Whole kroner as a decimal string with two decimals, or null. */
function kroner(value: unknown): string | null {
  const amount = intOrNull(value);
  return amount === null ? null : `${amount}.00`;
}

export class AddressNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AddressNotFoundError';
  }
}

export async function getProperty(
  client: UpstreamClient,
  input: { addressId?: string; address?: string },
  now: Date = new Date(),
): Promise<PropertyAnswer> {
  if ((input.addressId === undefined) === (input.address === undefined)) throw new Error('Give either addressId or address.');
  const t = now.toISOString();
  let house: Record<string, unknown> | undefined;
  if (input.addressId !== undefined) {
    house = current(nodes(await client.graphql(SERVICES.DAR, ADDRESS_BY_ID, { id: input.addressId, t }), 'DAR_Husnummer'))[0];
    if (!house) throw new AddressNotFoundError('No current address has that id.');
  } else {
    const found = await addressesStartingWith(client, input.address as string, t);
    const wanted = normalizeAddressText(input.address as string).toLowerCase();
    const exact = found.filter(n => clean(n.adgangsadressebetegnelse, 200).toLowerCase() === wanted);
    house = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined;
    if (!house) {
      throw new AddressNotFoundError(
        found.length === 0
          ? 'No address starts with that text. Check the spelling, or find it with dkdata_address.'
          : `${found.length > MAX_ADDRESSES ? 'More than 10' : found.length} addresses start with that text. Pick one with dkdata_address and give its addressId.`,
      );
    }
  }
  const address = match(house);
  const parcelId = textOrNull(house.jordstykke, 40);
  const failures: string[] = [];

  const [buildings, parcels] = await Promise.allSettled([
    client.graphql(SERVICES.BBR, BUILDINGS, { id: address.addressId, t }),
    parcelId ? client.graphql(SERVICES.MAT, PARCEL, { id: parcelId, t }) : Promise.resolve(null),
  ]);
  const buildingList = (nodes(settled(buildings, 'buildings', failures), 'BBR_Bygning') as Array<Record<string, unknown>>).filter(
    b => b && !GONE_BUILDING.has(clean(b.status, 4)),
  );
  const parcel = nodes(settled(parcels, 'parcel', failures), 'MAT_Jordstykke')[0] as Record<string, unknown> | undefined;
  const districtId = textOrNull(parcel?.ejerlavLokalId, 40);
  const bfe = intOrNull(parcel?.samletFastEjendomLokalId);

  const [districts, refs] = await Promise.allSettled([
    districtId ? client.graphql(SERVICES.MAT, DISTRICT, { id: districtId, t }) : Promise.resolve(null),
    bfe !== null ? client.graphql(SERVICES.VUR, VALUATION_REFS, { bfe }) : Promise.resolve(null),
  ]);
  const district = nodes(settled(districts, 'cadastral district', failures), 'MAT_Ejerlav')[0] as Record<string, unknown> | undefined;
  const valuationIds = [
    ...new Set(
      nodes(settled(refs, 'valuation', failures), 'VUR_BFEKrydsreference')
        .map(n => intOrNull((n as { fkEjendomsvurderingID?: unknown }).fkEjendomsvurderingID))
        .filter((id): id is number => id !== null),
    ),
  ];
  let valuation: PropertyAnswer['valuation'] = null;
  if (valuationIds.length > 0) {
    const [valuations] = await Promise.allSettled([client.graphql(SERVICES.VUR, VALUATIONS, { ids: valuationIds })]);
    const latest = (nodes(settled(valuations, 'valuation', failures), 'VUR_Ejendomsvurdering') as Array<Record<string, unknown>>)
      .filter(v => v && intOrNull(v.aar) !== null)
      .sort((a, b) => (intOrNull(b.aar) ?? 0) - (intOrNull(a.aar) ?? 0) || String(b.aendringDato ?? '').localeCompare(String(a.aendringDato ?? '')))[0];
    if (latest) {
      valuation = {
        year: intOrNull(latest.aar) as number,
        propertyValue: kroner(latest.ejendomvaerdiBeloeb),
        landValue: kroner(latest.grundvaerdiBeloeb),
        currency: 'DKK',
        category: textOrNull(latest.juridiskKategoriTekst, 120),
        changed: isoDate(latest.aendringDato),
      };
    }
  }

  return {
    address,
    buildings: buildingList.slice(0, MAX_BUILDINGS).map(b => ({
      buildingNumber: intOrNull(b.byg007Bygningsnummer),
      use: coded(BUILDING_USE, b.byg021BygningensAnvendelse),
      yearBuilt: intOrNull(b.byg026Opfoerelsesaar),
      yearRebuilt: intOrNull(b.byg027OmTilbygningsaar),
      totalAreaM2: intOrNull(b.byg038SamletBygningsareal),
      residentialAreaM2: intOrNull(b.byg039BygningensSamledeBoligAreal),
      commercialAreaM2: intOrNull(b.byg040BygningensSamledeErhvervsAreal),
      builtUpAreaM2: intOrNull(b.byg041BebyggetAreal),
      floors: intOrNull(b.byg054AntalEtager),
      roof: coded(ROOF_MATERIAL, b.byg033Tagdaekningsmateriale),
      outerWalls: coded(WALL_MATERIAL, b.byg032YdervaeggensMateriale),
      heatingInstallation: coded(HEATING_INSTALLATION, b.byg056Varmeinstallation),
      heatingFuel: coded(HEATING_FUEL, b.byg057Opvarmningsmiddel),
      supplementaryHeating: coded(SUPPLEMENTARY_HEATING, b.byg058SupplerendeVarme),
      status: coded(BBR_STATUS, b.status)?.text ?? null,
    })),
    moreBuildings: buildingList.length > MAX_BUILDINGS,
    parcel: parcel
      ? {
          cadastralNumber: textOrNull(parcel.matrikelnummer, 20),
          cadastralDistrict: textOrNull(district?.ejerlavsnavn, 120),
          cadastralDistrictCode: textOrNull(district?.ejerlavskode, 12),
          registeredAreaM2: intOrNull(parcel.registreretAreal),
          roadAreaM2: intOrNull(parcel.vejareal),
          propertyNumber: bfe === null ? null : String(bfe),
        }
      : null,
    valuation,
    failures,
    source: PROPERTY_SOURCE,
  };
}
