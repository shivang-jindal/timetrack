import type { Entry } from './types.ts';

/** Duration of an entry; a running entry is measured against `now`. */
export function entryDurationMs(entry: Entry, now: Date): number {
  const start = Date.parse(entry.start);
  const end = entry.end === null ? now.getTime() : Date.parse(entry.end);
  return Math.max(0, end - start);
}

export interface FormatDurationOptions {
  /** Round to the nearest minute once the duration is at least a minute. Default true. */
  round?: boolean;
}

/**
 * Human readable duration. With rounding (the default), anything from one
 * minute up is shown to the nearest minute; shorter values keep seconds.
 */
export function formatDuration(ms: number, options: FormatDurationOptions = {}): string {
  const round = options.round ?? true;
  let totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (round && totalSeconds >= 60) totalSeconds = Math.round(totalSeconds / 60) * 60;

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return minutes > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${minutes}m`;
  return `${seconds}s`;
}
