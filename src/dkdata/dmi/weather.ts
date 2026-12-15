// Weather from DMI's open data (no key since 2025): the weather day by day in a municipality (climate data,
// municipality values), for documenting weather delays on a building site, and the forecast for a place (the
// HARMONIE DINI model through DMI's forecast EDR service).
import { z } from 'zod/v4';
import type { UpstreamClient } from '../client.js';
import { addDays, daysBetween, isoDate, numberOrNull, round, todayInDenmark } from '../common.js';
import { findMunicipality, nearestMunicipality, type Municipality } from '../municipalities.js';

export const DMI_CLIMATE_SOURCE = 'Kilde: DMI, klimadata (kommuneværdier)';
export const DMI_FORECAST_SOURCE = 'Kilde: DMI, prognose (HARMONIE DINI)';
const MAX_DAYS = 366;
const ZERO_C_IN_K = 273.15;

/** The daily parameters read, one request each (DMI takes one parameter per request). */
const DAILY = {
  minTempC: 'min_temp',
  maxTempC: 'max_temp_w_date',
  meanTempC: 'mean_temp',
  precipitationMm: 'acc_precip',
  maxWindMs: 'max_wind_speed_10min',
  maxGustMs: 'max_wind_speed_3sec',
  snowDepthCm: 'snow_depth',
} as const;

type DailyField = keyof typeof DAILY;

const place = {
  municipality: z.string().trim().min(2).max(40).optional().describe('Municipality name or four-digit code, e.g. "Vejle" or "0630".'),
  latitude: z.number().min(54).max(58).optional().describe('Latitude, with longitude, instead of a municipality.'),
  longitude: z.number().min(7).max(16).optional(),
};

export const weatherHistoryInputShape = {
  ...place,
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('First day, YYYY-MM-DD.'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Last day, YYYY-MM-DD (at most 366 days after `from`).'),
  rainThresholdMm: z.number().min(0.1).max(100).optional().describe('A day counts as a rain day at this much precipitation or more (default 10 mm).'),
  windThresholdMs: z.number().min(1).max(50).optional().describe('A day counts as a windy day when the strongest 10-minute mean wind reaches this (default 10.8 m/s, strong breeze).'),
};

const dayShape = z.strictObject({
  date: z.string(),
  minTempC: z.number().nullable(),
  maxTempC: z.number().nullable(),
  meanTempC: z.number().nullable(),
  precipitationMm: z.number().nullable(),
  maxWindMs: z.number().nullable(),
  maxGustMs: z.number().nullable(),
  snowDepthCm: z.number().nullable(),
});

export const weatherHistoryOutputShape = {
  municipality: z.strictObject({ code: z.string(), name: z.string() }),
  from: z.string(),
  to: z.string(),
  summary: z.strictObject({
    days: z.number(),
    daysWithData: z.number(),
    frostDays: z.number().describe('Days with a minimum below 0 °C.'),
    rainDays: z.number().describe('Days with at least rainThresholdMm.'),
    windyDays: z.number().describe('Days with a 10-minute mean wind of at least windThresholdMs.'),
    snowDays: z.number().describe('Days with snow on the ground.'),
    totalPrecipitationMm: z.number(),
    rainThresholdMm: z.number(),
    windThresholdMs: z.number(),
  }),
  days: z.array(dayShape),
  source: z.string(),
};

export const weatherForecastInputShape = { ...place };

export const weatherForecastOutputShape = {
  place: z.strictObject({ latitude: z.number(), longitude: z.number(), municipality: z.string().nullable() }),
  hours: z.array(
    z.strictObject({
      time: z.string().describe('UTC.'),
      temperatureC: z.number().nullable(),
      windMs: z.number().nullable(),
      gustMs: z.number().nullable(),
      precipitationMm: z.number().nullable().describe('Precipitation in the hour before `time`.'),
    }),
  ),
  days: z.array(
    z.strictObject({
      date: z.string().describe('UTC date.'),
      minTempC: z.number().nullable(),
      maxTempC: z.number().nullable(),
      maxWindMs: z.number().nullable(),
      maxGustMs: z.number().nullable(),
      precipitationMm: z.number(),
    }),
  ),
  source: z.string(),
};

/** The municipality a call is about: by name or code, or the nearest one to a position. */
export function resolvePlace(input: { municipality?: string; latitude?: number; longitude?: number }): {
  municipality: Municipality;
  latitude: number;
  longitude: number;
} {
  const hasPosition = input.latitude !== undefined || input.longitude !== undefined;
  if (input.municipality !== undefined && hasPosition) throw new Error('Give a municipality or a position, not both.');
  if (input.municipality !== undefined) {
    const municipality = findMunicipality(input.municipality);
    if (!municipality) throw new Error('Unknown municipality. Give one of the 98 Danish municipalities by name or code.');
    return { municipality, latitude: municipality.lat, longitude: municipality.lon };
  }
  if (input.latitude === undefined || input.longitude === undefined) throw new Error('Give a municipality, or both latitude and longitude.');
  return { municipality: nearestMunicipality(input.latitude, input.longitude), latitude: input.latitude, longitude: input.longitude };
}

interface FeatureCollection {
  features?: Array<{ properties?: { from?: unknown; value?: unknown } }>;
}

export async function weatherHistory(client: UpstreamClient, input: z.infer<z.ZodObject<typeof weatherHistoryInputShape>>, now = new Date()) {
  const { municipality } = resolvePlace(input);
  const today = todayInDenmark(now);
  const to = input.to > today ? today : input.to;
  const span = daysBetween(input.from, to);
  if (Number.isNaN(span) || span < 0) throw new Error('`from` must be on or before `to` (and not in the future).');
  if (span >= MAX_DAYS) throw new Error(`At most ${MAX_DAYS} days at a time.`);
  const rainThreshold = input.rainThresholdMm ?? 10;
  const windThreshold = input.windThresholdMs ?? 10.8;

  // Day values are stamped from local midnight; asking from the previous noon to the last day's noon covers them.
  const datetime = `${addDays(input.from, -1)}T12:00:00Z/${to}T12:00:00Z`;
  const fields = Object.keys(DAILY) as DailyField[];
  const answers = await Promise.all(
    fields.map(field =>
      client.get<FeatureCollection>('dmi', '/v2/climateData/collections/municipalityValue/items', {
        municipalityId: municipality.code,
        timeResolution: 'day',
        parameterId: DAILY[field],
        datetime,
        limit: 1000,
      }),
    ),
  );
  const byDate = new Map<string, Record<DailyField, number | null>>();
  for (let date = input.from; date <= to; date = addDays(date, 1)) {
    byDate.set(date, Object.fromEntries(fields.map(f => [f, null])) as Record<DailyField, number | null>);
  }
  fields.forEach((field, i) => {
    for (const feature of answers[i]?.features ?? []) {
      const date = isoDate(feature.properties?.from);
      const value = numberOrNull(feature.properties?.value);
      const day = date ? byDate.get(date) : undefined;
      if (day && value !== null) day[field] = round(value, 1);
    }
  });
  const days = [...byDate.entries()].map(([date, values]) => ({ date, ...values }));
  const withData = days.filter(d => fields.some(f => d[f] !== null));
  return {
    municipality: { code: municipality.code, name: municipality.name },
    from: input.from,
    to,
    summary: {
      days: days.length,
      daysWithData: withData.length,
      frostDays: days.filter(d => d.minTempC !== null && d.minTempC < 0).length,
      rainDays: days.filter(d => d.precipitationMm !== null && d.precipitationMm >= rainThreshold).length,
      windyDays: days.filter(d => d.maxWindMs !== null && d.maxWindMs >= windThreshold).length,
      snowDays: days.filter(d => d.snowDepthCm !== null && d.snowDepthCm > 0).length,
      totalPrecipitationMm: round(days.reduce((sum, d) => sum + (d.precipitationMm ?? 0), 0), 1),
      rainThresholdMm: rainThreshold,
      windThresholdMs: windThreshold,
    },
    days,
    source: DMI_CLIMATE_SOURCE,
  };
}

interface Coverage {
  domain?: { axes?: { t?: { values?: unknown[] } } };
  ranges?: Record<string, { values?: unknown[] }>;
}

const FORECAST_PARAMETERS = ['temperature-2m', 'wind-speed-10m', 'gust-wind-speed-10m', 'total-precipitation'];

export async function weatherForecast(client: UpstreamClient, input: z.infer<z.ZodObject<typeof weatherForecastInputShape>>) {
  const where = resolvePlace(input);
  const coverage = await client.get<Coverage>('dmi', '/v1/forecastedr/collections/harmonie_dini_sf/position', {
    coords: `POINT(${where.longitude.toFixed(4)} ${where.latitude.toFixed(4)})`,
    crs: 'crs84',
    'parameter-name': FORECAST_PARAMETERS.join(','),
    f: 'CoverageJSON',
  });
  const times = (coverage?.domain?.axes?.t?.values ?? []).map(v => (typeof v === 'string' ? v : ''));
  const series = (name: string) => (coverage?.ranges?.[name]?.values ?? []).map(numberOrNull);
  const temperature = series('temperature-2m');
  const wind = series('wind-speed-10m');
  const gust = series('gust-wind-speed-10m');
  const accumulated = series('total-precipitation');
  const hours = times.map((time, i) => {
    const total = accumulated[i] ?? null;
    const before = i === 0 ? 0 : (accumulated[i - 1] ?? null);
    return {
      time: time.replace('.000Z', 'Z'),
      temperatureC: temperature[i] == null ? null : round((temperature[i] as number) - ZERO_C_IN_K, 1),
      windMs: wind[i] == null ? null : round(wind[i] as number, 1),
      gustMs: gust[i] == null ? null : round(gust[i] as number, 1),
      // The model gives precipitation accumulated since the run started.
      precipitationMm: total === null || before === null ? null : round(Math.max(total - before, 0), 1),
    };
  });
  const byDay = new Map<string, typeof hours>();
  for (const hour of hours) {
    const date = hour.time.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    byDay.set(date, [...(byDay.get(date) ?? []), hour]);
  }
  const extreme = (list: Array<number | null>, pick: (...v: number[]) => number) => {
    const values = list.filter((v): v is number => v !== null);
    return values.length ? pick(...values) : null;
  };
  return {
    place: { latitude: where.latitude, longitude: where.longitude, municipality: where.municipality.name },
    hours,
    days: [...byDay.entries()].map(([date, list]) => ({
      date,
      minTempC: extreme(list.map(h => h.temperatureC), Math.min),
      maxTempC: extreme(list.map(h => h.temperatureC), Math.max),
      maxWindMs: extreme(list.map(h => h.windMs), Math.max),
      maxGustMs: extreme(list.map(h => h.gustMs), Math.max),
      precipitationMm: round(list.reduce((sum, h) => sum + (h.precipitationMm ?? 0), 0), 1),
    })),
    source: DMI_FORECAST_SOURCE,
  };
}
