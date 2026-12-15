// Electricity from Energi Data Service (Energinet's open data): day-ahead spot prices per price area, and the CO2
// emission of the electricity consumed. Spot prices are per quarter hour from 1 October 2025 (DayAheadPrices) and per
// hour before (Elspotprices); a period across the change reads both.
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { addDays, calendarDate, clean, daysBetween, numberOrNull, round } from '../common.js';

export const ENERGY_SOURCE = 'Kilde: Energi Data Service, Energinet';
const QUARTER_HOURS_FROM = '2025-10-01';
const MAX_DAYS = 31;

const period = {
  area: z.enum(['DK1', 'DK2']).describe('Price area: DK1 is Jutland and Funen, DK2 is Zealand and the islands east of the Great Belt.'),
  from: calendarDate().describe('First day, YYYY-MM-DD (Danish time).'),
  to: calendarDate().describe(`Last day, YYYY-MM-DD (at most ${MAX_DAYS} days in all). Tomorrow's prices come out in the early afternoon.`),
};

export const electricityPricesInputShape = { ...period };

const priceRow = z.strictObject({
  time: z.string().describe('Start of the period, Danish time.'),
  timeUtc: z.string().describe('Start of the period, UTC. Tells the two 02:00 hours apart on the night the clocks go back.'),
  dkkPerMwh: z.number().nullable(),
  eurPerMwh: z.number().nullable(),
  dkkPerKwh: z.number().nullable().describe('Spot price only, without tariffs, taxes and VAT.'),
});

export const electricityPricesOutputShape = {
  area: z.string(),
  from: z.string(),
  to: z.string(),
  resolution: z.string().describe('"15 minutes", "1 hour", or both across 1 October 2025.'),
  prices: z.array(priceRow),
  cheapest: priceRow.nullable(),
  mostExpensive: priceRow.nullable(),
  averageDkkPerKwh: z.number().nullable(),
  source: z.string(),
};

export const co2InputShape = { ...period };

export const co2OutputShape = {
  area: z.string(),
  from: z.string(),
  to: z.string(),
  hours: z.array(
    z.strictObject({
      time: z.string().describe('Start of the hour, Danish time.'),
      timeUtc: z.string().describe('Start of the hour, UTC.'),
      gramsPerKwh: z.number(),
    }),
  ),
  days: z.array(z.strictObject({ date: z.string(), gramsPerKwh: z.number() })),
  averageGramsPerKwh: z.number().nullable(),
  source: z.string(),
};

function checkedPeriod(from: string, to: string): void {
  const span = daysBetween(from, to);
  if (Number.isNaN(span) || span < 0) throw new Error('`from` must be on or before `to`.');
  if (span >= MAX_DAYS) throw new Error(`At most ${MAX_DAYS} days at a time.`);
}

interface Records {
  records?: Array<Record<string, unknown>>;
}

async function records(client: UpstreamClient, dataset: string, area: string, from: string, toExclusive: string, sort: string) {
  const answer = await client.get<Records>('energy', `/dataset/${dataset}`, {
    start: from,
    end: toExclusive,
    filter: JSON.stringify({ PriceArea: [area] }),
    sort: `${sort} asc`,
    limit: 10_000,
  });
  return Array.isArray(answer?.records) ? answer.records : [];
}

export async function electricityPrices(client: UpstreamClient, input: z.infer<z.ZodObject<typeof electricityPricesInputShape>>) {
  checkedPeriod(input.from, input.to);
  const end = addDays(input.to, 1);
  const rows: Array<z.infer<typeof priceRow>> = [];
  const resolutions: string[] = [];
  if (input.from < QUARTER_HOURS_FROM) {
    const until = end < QUARTER_HOURS_FROM ? end : QUARTER_HOURS_FROM;
    for (const r of await records(client, 'Elspotprices', input.area, input.from, until, 'HourUTC')) {
      rows.push(price(r.HourDK, r.HourUTC, r.SpotPriceDKK, r.SpotPriceEUR));
    }
    resolutions.push('1 hour');
  }
  if (end > QUARTER_HOURS_FROM) {
    const since = input.from > QUARTER_HOURS_FROM ? input.from : QUARTER_HOURS_FROM;
    for (const r of await records(client, 'DayAheadPrices', input.area, since, end, 'TimeUTC')) {
      rows.push(price(r.TimeDK, r.TimeUTC, r.DayAheadPriceDKK, r.DayAheadPriceEUR));
    }
    resolutions.push('15 minutes');
  }
  // Over more than two days, quarter hours are averaged per hour, so the answer stays readable.
  const shown = daysBetween(input.from, input.to) > 1 ? perHour(rows) : rows;
  if (shown !== rows) resolutions.splice(0, resolutions.length, '1 hour (quarter hours averaged)');
  const priced = shown.filter(r => r.dkkPerKwh !== null);
  const byPrice = [...priced].sort((a, b) => (a.dkkPerKwh as number) - (b.dkkPerKwh as number));
  return {
    area: input.area,
    from: input.from,
    to: input.to,
    resolution: resolutions.join(' and '),
    prices: shown,
    cheapest: byPrice[0] ?? null,
    mostExpensive: byPrice[byPrice.length - 1] ?? null,
    averageDkkPerKwh: priced.length ? round(priced.reduce((s, r) => s + (r.dkkPerKwh as number), 0) / priced.length, 4) : null,
    source: ENERGY_SOURCE,
  };
}

/** Rows averaged per hour, grouped by UTC so the night the clocks go back has 25 hours and the one they go forward 23. */
function perHour(rows: Array<z.infer<typeof priceRow>>): Array<z.infer<typeof priceRow>> {
  const hours = new Map<string, Array<z.infer<typeof priceRow>>>();
  for (const row of rows) {
    const hour = row.timeUtc.slice(0, 13);
    hours.set(hour, [...(hours.get(hour) ?? []), row]);
  }
  const avg = (list: Array<number | null>, decimals: number) => {
    const values = list.filter((v): v is number => v !== null);
    return values.length ? round(values.reduce((s, v) => s + v, 0) / values.length, decimals) : null;
  };
  return [...hours.entries()].map(([hour, list]) => ({
    time: `${(list[0]?.time ?? '').slice(0, 13)}:00:00`,
    timeUtc: `${hour}:00:00`,
    dkkPerMwh: avg(list.map(r => r.dkkPerMwh), 2),
    eurPerMwh: avg(list.map(r => r.eurPerMwh), 2),
    dkkPerKwh: avg(list.map(r => r.dkkPerKwh), 4),
  }));
}

function price(time: unknown, timeUtc: unknown, dkk: unknown, eur: unknown): z.infer<typeof priceRow> {
  const dkkMwh = numberOrNull(dkk);
  const eurMwh = numberOrNull(eur);
  return {
    time: clean(time, 25),
    timeUtc: clean(timeUtc, 25),
    dkkPerMwh: dkkMwh === null ? null : round(dkkMwh, 2),
    eurPerMwh: eurMwh === null ? null : round(eurMwh, 2),
    dkkPerKwh: dkkMwh === null ? null : round(dkkMwh / 1000, 4),
  };
}

export async function co2Emissions(client: UpstreamClient, input: z.infer<z.ZodObject<typeof co2InputShape>>) {
  checkedPeriod(input.from, input.to);
  const list = await records(client, 'CO2Emis', input.area, input.from, addDays(input.to, 1), 'Minutes5UTC');
  // Five-minute values, averaged per hour (grouped by UTC, so the night the clocks go back has 25 hours) and per
  // Danish day.
  const hours = new Map<string, { time: string; values: number[] }>();
  const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}/;
  for (const r of list) {
    const time = clean(r.Minutes5DK, 25);
    const utc = clean(r.Minutes5UTC, 25);
    const value = numberOrNull(r.CO2Emission);
    if (!pattern.test(time) || !pattern.test(utc) || value === null) continue;
    const hour = hours.get(utc.slice(0, 13)) ?? { time: `${time.slice(0, 13)}:00:00`, values: [] };
    hour.values.push(value);
    hours.set(utc.slice(0, 13), hour);
  }
  const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;
  const hourly = [...hours.entries()].map(([utc, { time, values }]) => ({ time, timeUtc: `${utc}:00:00`, gramsPerKwh: round(mean(values), 1) }));
  const days = new Map<string, number[]>();
  for (const { time, values } of hours.values()) days.set(time.slice(0, 10), [...(days.get(time.slice(0, 10)) ?? []), ...values]);
  const all = [...hours.values()].flatMap(hour => hour.values);
  return {
    area: input.area,
    from: input.from,
    to: input.to,
    hours: hourly,
    days: [...days.entries()].map(([date, values]) => ({ date, gramsPerKwh: round(mean(values), 1) })),
    averageGramsPerKwh: all.length ? round(mean(all), 1) : null,
    source: ENERGY_SOURCE,
  };
}
