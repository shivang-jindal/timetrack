import assert from 'node:assert/strict';
import test from 'node:test';
import { entryDurationMs, formatDuration } from '../src/duration.ts';
import type { Entry } from '../src/types.ts';

function entry(start: string, end: string | null): Entry {
  return { id: 'a1b2c3d4', task: 'Task', project: null, tags: [], start, end };
}

test('formatDuration keeps seconds for durations under a minute', () => {
  assert.equal(formatDuration(42_000), '42s');
  assert.equal(formatDuration(0), '0s');
});

test('formatDuration rounds to the nearest minute from one minute up', () => {
  assert.equal(formatDuration(90_000), '2m');
  assert.equal(formatDuration(89_000), '1m');
  assert.equal(formatDuration(59_000), '59s');
});

test('formatDuration shows hours with padded minutes', () => {
  assert.equal(formatDuration(3_661_000), '1h 01m');
  assert.equal(formatDuration(7_800_000), '2h 10m');
});

test('formatDuration omits a zero minute part', () => {
  assert.equal(formatDuration(3_600_000), '1h');
});

test('formatDuration can skip rounding', () => {
  assert.equal(formatDuration(95_000, { round: false }), '1m 35s');
});

test('formatDuration clamps negative values to zero', () => {
  assert.equal(formatDuration(-5_000), '0s');
});

test('entryDurationMs measures a running entry against now', () => {
  const now = new Date('2026-01-05T10:30:00.000Z');
  assert.equal(entryDurationMs(entry('2026-01-05T10:00:00.000Z', null), now), 1_800_000);
});

test('entryDurationMs uses the end time of a finished entry and ignores now', () => {
  const now = new Date('2026-01-05T23:00:00.000Z');
  assert.equal(entryDurationMs(entry('2026-01-05T10:00:00.000Z', '2026-01-05T10:45:00.000Z'), now), 2_700_000);
});
