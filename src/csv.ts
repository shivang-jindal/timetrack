import { entryDurationMs } from './duration.ts';
import type { Entry } from './types.ts';

function field(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export const CSV_HEADER = 'id,task,project,tags,start,end,duration_seconds';

/** Renders entries as CSV. Running entries get their duration up to `now`. */
export function toCsv(entries: readonly Entry[], now: Date): string {
  const rows = entries.map((entry) =>
    [
      entry.id,
      entry.task,
      entry.project ?? '',
      entry.tags.join(';'),
      entry.start,
      entry.end ?? '',
      String(Math.round(entryDurationMs(entry, now) / 1000)),
    ]
      .map(field)
      .join(','),
  );
  return [CSV_HEADER, ...rows].join('\n') + '\n';
}
