// A company in the Danish business register (CVR), from Datafordeler's GraphQL service CVR/v2, as one answer.
//
// Datafordeler allows one root field per query, so the answer is a few targeted calls: the company (by CVR number, or
// first the production unit by P-number), then its names, addresses, industries, company form, advertising
// protection, employment and production units, and the production units' addresses. Each part after the company may
// fail on its own: the rest is returned and `failures` says what could not be read. No people: the free CVR data on
// Datafordeler has no owners or management, and this server reads none.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { clean, intOrNull, isoDate, nodes, settled, textOrNull } from '../common.js';

export const CVR_SERVICE = 'CVR/v2';
export const CVR_SOURCE = 'Kilde: CVR, Erhvervsstyrelsen, via Datafordeleren';
const MAX_UNITS = 50;

const WEIGHTS = [2, 7, 6, 5, 4, 3, 2, 1] as const;

/** A CVR number as eight digits, or null. Spaces, dots, hyphens and a leading "DK" are allowed; modulus 11 must hold. */
export function normalizeCvr(value: string): string | null {
  const digits = value.replace(/[\s.-]/g, '').replace(/^dk/i, '');
  if (!/^[1-9][0-9]{7}$/.test(digits)) return null;
  const sum = WEIGHTS.reduce((acc, weight, i) => acc + weight * Number(digits[i]), 0);
  return sum % 11 === 0 ? digits : null;
}

export const companyInputShape = {
  cvr: z.string().trim().max(20).optional().describe('CVR number (8 digits; "DK" and spaces are allowed).'),
  pNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'A P-number has 10 digits.')
    .optional()
    .describe('P-number of a production unit (10 digits): the company it belongs to is looked up.'),
};

const codeText = z.strictObject({ code: z.string(), text: z.string().nullable() });

export const companyOutputShape = {
  cvr: z.string(),
  name: z.string().nullable(),
  status: z.string().nullable(),
  active: z.boolean(),
  warnings: z.array(z.string()).describe('Bankruptcy, compulsory dissolution, liquidation or closure, in plain words.'),
  companyForm: codeText.nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  address: z.string().nullable().describe('The registered address (beliggenhedsadresse).'),
  postalAddress: z.string().nullable(),
  municipality: z.string().nullable(),
  mainIndustry: codeText.nullable(),
  otherIndustries: z.array(codeText),
  employees: z
    .strictObject({
      count: z.number().nullable(),
      range: z.string().nullable(),
      kind: z.string().nullable(),
      from: z.string().nullable(),
      to: z.string().nullable(),
    })
    .nullable()
    .describe('The latest employment figure the register has.'),
  advertisingProtected: z
    .boolean()
    .nullable()
    .describe('True: the company has asked not to be contacted for marketing (CVR Act § 19).'),
  productionUnits: z.array(
    z.strictObject({ pNumber: z.string(), active: z.boolean(), status: z.string().nullable(), address: z.string().nullable() }),
  ),
  moreProductionUnits: z.boolean(),
  requestedPNumber: z.string().nullable(),
  lastRegistered: z.string().nullable().describe('When the register last recorded a change to the company (ISO date).'),
  failures: z.array(z.string()).describe('Parts that could not be read; everything else is complete.'),
  source: z.string(),
};

export type CompanyAnswer = z.infer<z.ZodObject<typeof companyOutputShape>>;

const UNIT_BY_PNUMBER = `query ($p: Long!, $t: DafDateTime!) {
  CVR_Produktionsenhed(first: 1, virkningstid: $t, where: { pNummer: { eq: $p } }) { nodes { tilknyttetVirksomhedsCVRNummer } }
}`;
const COMPANY = `query ($cvr: Long!, $t: DafDateTime!) {
  CVR_Virksomhed(first: 1, virkningstid: $t, where: { CVRNummer: { eq: $cvr } }) {
    nodes { id CVRNummer status virksomhedStartdato virksomhedOphoersdato registreringFra }
  }
}`;
const NAMES = `query ($id: String!, $t: DafDateTime!) {
  CVR_Navn(first: 20, virkningstid: $t, where: { CVREnhedsId: { eq: $id } }) { nodes { vaerdi sekvens } }
}`;
const ADDRESSES = `query ($ids: [String!]!, $t: DafDateTime!) {
  CVR_Adressering(first: 200, virkningstid: $t, where: { CVREnhedsId: { in: $ids } }) {
    nodes {
      CVREnhedsId AdresseringAnvendelse CVRAdresse_vejnavn CVRAdresse_husnummerFra CVRAdresse_husnummerTil
      CVRAdresse_etagebetegnelse CVRAdresse_doerbetegnelse CVRAdresse_postboks CVRAdresse_postnummer
      CVRAdresse_postdistrikt CVRAdresse_adresseFritekst CVRAdresse_kommunenavn coNavn
    }
  }
}`;
const INDUSTRIES = `query ($id: String!, $t: DafDateTime!) {
  CVR_Branche(first: 20, virkningstid: $t, where: { CVREnhedsId: { eq: $id } }) { nodes { vaerdi vaerdiTekst sekvens } }
}`;
const FORM = `query ($id: String!, $t: DafDateTime!) {
  CVR_Virksomhedsform(first: 5, virkningstid: $t, where: { CVREnhedsId: { eq: $id } }) { nodes { vaerdi vaerdiTekst } }
}`;
const PROTECTION = `query ($id: String!, $t: DafDateTime!) {
  CVR_Reklamebeskyttelse(first: 5, virkningstid: $t, where: { CVREnhedsId: { eq: $id } }) { nodes { vaerdi } }
}`;
const EMPLOYMENT = `query ($id: String!) {
  CVR_Beskaeftigelse(first: 1000, where: { CVREnhedsId: { eq: $id } }) {
    nodes { antal beskaeftigelsestalstype datoFra datoTil intervalFra intervalTil }
  }
}`;
const UNITS = `query ($cvr: Long!, $t: DafDateTime!) {
  CVR_Produktionsenhed(first: ${MAX_UNITS + 1}, virkningstid: $t, where: { tilknyttetVirksomhedsCVRNummer: { eq: $cvr } }) {
    nodes { id pNummer status produktionsenhedOphoersdato tilknyttetTilVirksomhedOphoersdato }
  }
}`;

/** The plain-words warnings a status and a closing date give. */
export function companyWarnings(status: string | null, endDate: string | null, today: string): string[] {
  const warnings: string[] = [];
  const s = (status ?? '').toLowerCase();
  if (/konkurs/.test(s)) warnings.push(/oph(ø|oe)rt|opl(ø|oe)st/.test(s) ? 'Dissolved after bankruptcy.' : 'Under bankruptcy proceedings.');
  if (/tvangsopl/.test(s)) warnings.push(/under/.test(s) ? 'Under compulsory dissolution.' : 'Compulsorily dissolved.');
  if (/likvidation/.test(s)) warnings.push('In liquidation.');
  if (/rekonstruktion/.test(s)) warnings.push('Under reconstruction.');
  if (/oph(ø|oe)rt|opl(ø|oe)st|slettet/.test(s) && !/konkurs|tvangsopl/.test(s)) warnings.push('Ceased.');
  if (endDate !== null && endDate <= today && warnings.length === 0) warnings.push(`Ceased on ${endDate}.`);
  return warnings;
}

/** One CVR address as one line: "Søndergade 12B, 2. th., 7100 Vejle". */
export function formatCvrAddress(node: unknown): string {
  if (typeof node !== 'object' || node === null) return '';
  const a = node as Record<string, unknown>;
  const first = clean(a.CVRAdresse_husnummerFra, 10);
  const last = clean(a.CVRAdresse_husnummerTil, 10);
  const house = first && last && last !== first ? `${first}-${last}` : first;
  const road = clean(a.CVRAdresse_vejnavn, 100);
  const street = road ? [road, house].filter(Boolean).join(' ') : '';
  const floor = clean(a.CVRAdresse_etagebetegnelse, 10);
  const door = clean(a.CVRAdresse_doerbetegnelse, 10);
  const unit = [floor ? `${floor}.` : '', door ? `${door}.` : ''].filter(Boolean).join(' ');
  const boxNumber = clean(a.CVRAdresse_postboks, 10);
  const box = boxNumber ? `Postboks ${boxNumber}` : '';
  const co = clean(a.coNavn, 100);
  const place = [clean(a.CVRAdresse_postnummer, 10), clean(a.CVRAdresse_postdistrikt, 80)].filter(Boolean).join(' ');
  const parts = street ? [co ? `c/o ${co}` : '', street, unit, box, place] : [clean(a.CVRAdresse_adresseFritekst, 200), box, place];
  return parts.filter(Boolean).join(', ').slice(0, 300);
}

function usage(node: unknown): string {
  return clean((node as { AdresseringAnvendelse?: unknown } | null)?.AdresseringAnvendelse).toUpperCase();
}

function addressOf(all: unknown[], id: string, kind: 'BELIGGENHED' | 'POST'): unknown {
  return all.find(n => (n as { CVREnhedsId?: unknown }).CVREnhedsId === id && usage(n).includes(kind));
}

function sortedBySequence(list: unknown[]): Array<Record<string, unknown>> {
  return (list as Array<Record<string, unknown>>).filter(Boolean).sort((a, b) => Number(a.sekvens ?? 99) - Number(b.sekvens ?? 99));
}

function industryCode(node: Record<string, unknown>) {
  return { code: clean(node.vaerdi, 20).replace(/[.\s]/g, ''), text: textOrNull(node.vaerdiTekst, 200) };
}

/** The latest employment row: the one with the latest end date, then the latest start date. */
export function latestEmployment(list: unknown[]): CompanyAnswer['employees'] {
  const rows = (list as Array<Record<string, unknown>>).filter(r => r && isoDate(r.datoTil) !== null);
  rows.sort((a, b) => `${isoDate(b.datoTil)}${isoDate(b.datoFra)}`.localeCompare(`${isoDate(a.datoTil)}${isoDate(a.datoFra)}`));
  const row = rows[0];
  if (!row) return null;
  const lower = intOrNull(row.intervalFra);
  const upper = intOrNull(row.intervalTil);
  return {
    count: intOrNull(row.antal),
    range: lower !== null && upper !== null ? `${lower}-${upper}` : lower !== null ? `${lower}+` : null,
    kind: textOrNull(row.beskaeftigelsestalstype, 60),
    from: isoDate(row.datoFra),
    to: isoDate(row.datoTil),
  };
}

export class CompanyNotFoundError extends Error {
  constructor(what: string) {
    super(`No company in CVR has that ${what}.`);
    this.name = 'CompanyNotFoundError';
  }
}

export async function getCompany(
  client: UpstreamClient,
  input: { cvr?: string; pNumber?: string },
  now: Date = new Date(),
): Promise<CompanyAnswer> {
  if ((input.cvr === undefined) === (input.pNumber === undefined)) {
    throw new Error('Give either cvr or pNumber.');
  }
  const t = now.toISOString();
  const today = t.slice(0, 10);
  let cvr: string | null;
  if (input.pNumber !== undefined) {
    const unit = nodes(await client.graphql(CVR_SERVICE, UNIT_BY_PNUMBER, { p: Number(input.pNumber), t }), 'CVR_Produktionsenhed')[0];
    cvr = normalizeCvr(String((unit as { tilknyttetVirksomhedsCVRNummer?: unknown } | undefined)?.tilknyttetVirksomhedsCVRNummer ?? ''));
    if (!cvr) throw new CompanyNotFoundError('P-number');
  } else {
    cvr = normalizeCvr(input.cvr as string);
    if (!cvr) throw new Error('That is not a valid CVR number (8 digits that pass the modulus 11 check).');
  }

  const company = nodes(await client.graphql(CVR_SERVICE, COMPANY, { cvr: Number(cvr), t }), 'CVR_Virksomhed')[0] as
    | Record<string, unknown>
    | undefined;
  if (!company || typeof company.id !== 'string' || String(company.CVRNummer) !== cvr) throw new CompanyNotFoundError('CVR number');
  const id = company.id;

  const [names, industries, forms, protection, employment, units] = await Promise.allSettled([
    client.graphql(CVR_SERVICE, NAMES, { id, t }),
    client.graphql(CVR_SERVICE, INDUSTRIES, { id, t }),
    client.graphql(CVR_SERVICE, FORM, { id, t }),
    client.graphql(CVR_SERVICE, PROTECTION, { id, t }),
    client.graphql(CVR_SERVICE, EMPLOYMENT, { id }),
    client.graphql(CVR_SERVICE, UNITS, { cvr: Number(cvr), t }),
  ]);
  const failures: string[] = [];
  const nameList = nodes(settled(names, 'name', failures), 'CVR_Navn');
  const industryList = sortedBySequence(nodes(settled(industries, 'industries', failures), 'CVR_Branche'));
  const form = nodes(settled(forms, 'company form', failures), 'CVR_Virksomhedsform')[0] as Record<string, unknown> | undefined;
  const protectionNode = nodes(settled(protection, 'advertising protection', failures), 'CVR_Reklamebeskyttelse')[0] as
    | { vaerdi?: unknown }
    | undefined;
  const employmentData = settled(employment, 'employees', failures);
  const unitList = nodes(settled(units, 'production units', failures), 'CVR_Produktionsenhed') as Array<Record<string, unknown>>;
  const shownUnits = unitList.slice(0, MAX_UNITS).filter(u => typeof u.id === 'string');

  // The company's own addresses and its production units' addresses, in one call.
  const addressIds = [id, ...shownUnits.map(u => u.id as string)];
  const [addresses] = await Promise.allSettled([client.graphql(CVR_SERVICE, ADDRESSES, { ids: addressIds, t })]);
  const addressList = nodes(settled(addresses, 'addresses', failures), 'CVR_Adressering');

  const name = sortedBySequence(nameList).map(n => clean(n.vaerdi))[0] || null;
  const status = textOrNull(company.status, 80);
  const endDate = isoDate(company.virksomhedOphoersdato);
  const warnings = companyWarnings(status, endDate, today);
  const office = addressOf(addressList, id, 'BELIGGENHED');
  const postal = addressOf(addressList, id, 'POST');
  const officeLine = office ? formatCvrAddress(office) : '';
  const postalLine = postal ? formatCvrAddress(postal) : '';

  return {
    cvr,
    name,
    status,
    active: warnings.length === 0,
    warnings,
    companyForm: form ? { code: clean(form.vaerdi, 20), text: textOrNull(form.vaerdiTekst, 200) } : null,
    startDate: isoDate(company.virksomhedStartdato),
    endDate,
    address: officeLine || null,
    postalAddress: postalLine && postalLine !== officeLine ? postalLine : null,
    municipality: textOrNull((office as { CVRAdresse_kommunenavn?: unknown } | undefined)?.CVRAdresse_kommunenavn, 80),
    mainIndustry: industryList[0] ? industryCode(industryList[0]) : null,
    otherIndustries: industryList.slice(1).map(industryCode),
    employees: latestEmployment(nodes(employmentData, 'CVR_Beskaeftigelse')),
    advertisingProtected: typeof protectionNode?.vaerdi === 'boolean' ? protectionNode.vaerdi : null,
    productionUnits: shownUnits.map(unit => {
      const ended = isoDate(unit.produktionsenhedOphoersdato) ?? isoDate(unit.tilknyttetTilVirksomhedOphoersdato);
      const line = formatCvrAddress(addressOf(addressList, unit.id as string, 'BELIGGENHED'));
      return {
        pNumber: clean(unit.pNummer, 12),
        active: ended === null || ended > today,
        status: textOrNull(unit.status, 80),
        address: line || null,
      };
    }),
    moreProductionUnits: unitList.length > MAX_UNITS,
    requestedPNumber: input.pNumber ?? null,
    lastRegistered: isoDate(company.registreringFra),
    failures,
    source: CVR_SOURCE,
  };
}
