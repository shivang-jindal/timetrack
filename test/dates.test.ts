import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  addMonths,
  dayKey,
  formatDateTime,
  formatDayLabel,
  formatTime,
  parseDateInput,
  startOfMonth,
  startOfWeek,
} from '../src/dates.ts';
import { localDate } from './helpers.ts';

test('parseDateInput reads ISO timestamps with an offset', () => {
  assert.equal(parseDateInput('2026-01-05T10:00:00Z').toISOString(), '2026-01-05T10:00:00.000Z');
});

test('parseDateInput treats a date-only value as local midnight', () => {
  const date = parseDateInput('2026-01-05');
  assert.deepEqual(
    [date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()],
    [2026, 0, 5, 0, 0],
  );
});

test('parseDateInput reads local date-times', () => {
  const date = parseDateInput('2026-01-05 09:30');
  assert.equal(date.getHours(), 9);
  assert.equal(date.getMinutes(), 30);

  const withSeconds = parseDateInput('2026-01-05T09:30:45');
  assert.equal(withSeconds.getSeconds(), 45);
});

test('parseDateInput supports now, today and yesterday', () => {
  const now = localDate(2026, 1, 7, 15, 30);
  assert.equal(parseDateInput('now', now).getTime(), now.getTime());

  const today = parseDateInput('today', now);
  assert.deepEqual([today.getDate(), today.getHours()], [7, 0]);

  const yesterday = parseDateInput('yesterday', now);
  assert.deepEqual([yesterday.getDate(), yesterday.getHours()], [6, 0]);
});

test('parseDateInput rejects impossible calendar dates', () => {
  assert.throws(() => parseDateInput('2026-02-31'), /Invalid date/);
  assert.throws(() => parseDateInput('2026-13-01'), /Invalid date/);
});

test('parseDateInput rejects garbage', () => {
  assert.throws(() => parseDateInput('definitely not a date'), /Invalid date/);
  assert.throws(() => parseDateInput(''), /empty/);
});

test('startOfWeek returns the Monday of the current week', () => {
  // 2026-01-07 is a Wednesday.
  const monday = startOfWeek(localDate(2026, 1, 7, 15, 42));
  assert.deepEqual(
    [monday.getFullYear(), monday.getMonth(), monday.getDate(), monday.getHours()],
    [2026, 0, 5, 0],
  );
});

test('startOfWeek rolls a Sunday back to the previous Monday', () => {
  // 2026-01-04 is a Sunday.
  const monday = startOfWeek(localDate(2026, 1, 4, 12));
  assert.deepEqual([monday.getFullYear(), monday.getMonth(), monday.getDate()], [2025, 11, 29]);
});

test('startOfWeek keeps a Monday at midnight of the same day', () => {
  const monday = startOfWeek(localDate(2026, 1, 5, 8));
  assert.deepEqual([monday.getDate(), monday.getHours()], [5, 0]);
});

test('startOfMonth and addMonths move on month boundaries', () => {
  const month = startOfMonth(localDate(2026, 1, 31, 10));
  assert.deepEqual([month.getMonth(), month.getDate()], [0, 1]);
  const next = addMonths(month, 1);
  assert.deepEqual([next.getMonth(), next.getDate()], [1, 1]);
  const december = addMonths(new Date(2026, 0, 1), -1);
  assert.deepEqual([december.getFullYear(), december.getMonth()], [2025, 11]);
});

test('addDays crosses month boundaries and keeps the time of day', () => {
  const next = addDays(localDate(2026, 1, 31, 10, 15), 1);
  assert.deepEqual([next.getMonth(), next.getDate(), next.getHours(), next.getMinutes()], [1, 1, 10, 15]);
});

test('dayKey, formatTime and formatDateTime use the local calendar', () => {
  const date = localDate(2026, 2, 3, 9, 5);
  assert.equal(dayKey(date), '2026-02-03');
  assert.equal(formatTime(date), '09:05');
  assert.equal(formatDateTime(date), '2026-02-03 09:05');
});

test('formatDayLabel adds the weekday', () => {
  assert.equal(formatDayLabel('2026-01-05'), 'Mon 2026-01-05');
});
