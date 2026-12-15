// Small helpers shared by the sources: clean text from a register, dates, and settled parts of a combined answer.
import { z } from 'zod/v4';
import { nestedFailureText } from '../errors.js';

/** Text from a source as one clean line: no control characters, single spaces, at most `max` characters. */
export function clean(value: unknown, max = 300): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().replace(/\s+/g, ' ').slice(0, max);
}

/** Clean text, or null when there is none. */
export function textOrNull(value: unknown, max = 300): string | null {
  const text = clean(value, max);
  return text === '' ? null : text;
}

/** An ISO date (YYYY-MM-DD) from the start of a date or date-time, or null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? (match[1] as string) : null;
}

/** An integer, or null. */
export function intOrNull(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) ? number : null;
}

/** A finite number, or null. */
export function numberOrNull(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

/** A number rounded to `decimals` places for display (never used for money). */
export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** The nodes of a GraphQL connection under `root`, or an empty list. */
export function nodes(data: unknown, root: string): unknown[] {
  const value = (data as Record<string, { nodes?: unknown } | null> | null)?.[root]?.nodes;
  return Array.isArray(value) ? value : [];
}

/**
 * The value of a part of a combined answer, or null with a note in `failures` that says which part could not be
 * read and why (the HTTP status or a fixed text, never the source's own message).
 */
export function settled<T>(result: PromiseSettledResult<T>, part: string, failures: string[]): T | null {
  if (result.status === 'fulfilled') return result.value;
  failures.push(`${part}: ${nestedFailureText(result.reason)}`);
  return null;
}

/** Today's date in Danish time, as YYYY-MM-DD. */
export function todayInDenmark(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Whole days from one ISO date to another (inclusive count is `days + 1`). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** An ISO date plus a number of days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** True when `value` is YYYY-MM-DD and that day exists in the calendar (2026-02-30 does not). */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** A date input: YYYY-MM-DD, and a day that exists. */
export const calendarDate = () => z.string().refine(isCalendarDate, 'A date that exists, as YYYY-MM-DD.');
