import { randomUUID } from 'node:crypto';
import { addDays, addMonths, dayKey, startOfDay, startOfMonth, startOfWeek } from './dates.ts';
import { entryDurationMs } from './duration.ts';
import type { Clock, Entry } from './types.ts';
import type { Store } from './store.ts';

export class TrackerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackerError';
  }
}

export interface StartInput {
  task: string;
  project?: string | null;
  tags?: readonly string[];
}

export interface StartResult {
  entry: Entry;
  /** Running entries that were closed by this start. */
  stopped: Entry[];
}

export interface LogFilter {
  today?: boolean;
  week?: boolean;
  since?: Date;
  project?: string;
}

export type ReportPeriod = 'all' | 'week' | 'month';

export interface DayTotal {
  day: string;
  ms: number;
}

export interface ProjectTotal {
  project: string;
  ms: number;
}

export interface Report {
  label: string;
  from: string | null;
  to: string | null;
  totalMs: number;
  sessionCount: number;
  longestMs: number;
  averageMs: number;
  byDay: DayTotal[];
  byProject: ProjectTotal[];
}

export interface Status {
  running: Entry | null;
  elapsedMs: number;
  todayMs: number;
}

export interface EditChanges {
  start?: Date;
  end?: Date;
}

export interface ProjectSummary {
  project: string;
  ms: number;
  sessions: number;
  /** Start of the most recent session in this project. */
  lastStart: string;
}

function newId(taken: Set<string>): string {
  for (;;) {
    const id = randomUUID().replaceAll('-', '').slice(0, 8);
    if (!taken.has(id)) return id;
  }
}

function cloneEntry(entry: Entry): Entry {
  return { ...entry, tags: [...entry.tags] };
}

function inRange(entry: Entry, from: Date | null, to: Date | null): boolean {
  const at = Date.parse(entry.start);
  return (from === null || at >= from.getTime()) && (to === null || at < to.getTime());
}

/** Resolves a full id or an unambiguous prefix. */
export function resolveEntry(entries: readonly Entry[], ref: string): Entry {
  const needle = ref.trim().toLowerCase();
  if (needle === '') throw new TrackerError('Expected an entry id.');

  const exact = entries.find((entry) => entry.id.toLowerCase() === needle);
  if (exact) return exact;

  const matches = entries.filter((entry) => entry.id.toLowerCase().startsWith(needle));
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) throw new TrackerError(`No entry matches id "${ref}".`);
  throw new TrackerError(`Id "${ref}" is ambiguous: ${matches.map((entry) => entry.id).join(', ')}.`);
}

export class Tracker {
  private readonly store: Store;
  private readonly clock: Clock;

  constructor(store: Store, clock: Clock) {
    this.store = store;
    this.clock = clock;
  }

  /** Starts a new entry, closing anything already running. */
  start(input: StartInput): StartResult {
    const task = input.task.trim();
    if (task === '') throw new TrackerError('Task cannot be empty.');

    return this.store.update((db) => {
      const now = this.clock.now().toISOString();
      const stopped = db.entries.filter((entry) => entry.end === null);
      for (const entry of stopped) entry.end = now;

      const entry: Entry = {
        id: newId(new Set(db.entries.map((existing) => existing.id))),
        task,
        project: input.project?.trim() || null,
        tags: [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))],
        start: now,
        end: null,
      };
      db.entries.push(entry);
      return { entry: cloneEntry(entry), stopped: stopped.map(cloneEntry) };
    });
  }

  /** Stops every running entry (normally exactly one). */
  stop(): Entry[] {
    return this.store.update((db) => {
      const running = db.entries.filter((entry) => entry.end === null);
      if (running.length === 0) throw new TrackerError('No timer is running.');
      const now = this.clock.now().toISOString();
      for (const entry of running) entry.end = now;
      return running.map(cloneEntry);
    });
  }

  status(): Status {
    const db = this.store.load();
    const now = this.clock.now();
    const running = [...db.entries].reverse().find((entry) => entry.end === null) ?? null;

    const todayStart = startOfDay(now);
    const tomorrow = addDays(todayStart, 1);
    const todayMs = db.entries
      .filter((entry) => inRange(entry, todayStart, tomorrow))
      .reduce((sum, entry) => sum + entryDurationMs(entry, now), 0);

    return {
      running: running ? cloneEntry(running) : null,
      elapsedMs: running ? entryDurationMs(running, now) : 0,
      todayMs,
    };
  }

  /** Entries matching the filters, newest first. */
  list(filter: LogFilter = {}): Entry[] {
    const now = this.clock.now();
    let from: Date | null = null;
    let to: Date | null = null;

    if (filter.today) {
      from = startOfDay(now);
      to = addDays(from, 1);
    } else if (filter.week) {
      from = startOfWeek(now);
      to = addDays(from, 7);
    }
    if (filter.since) {
      from = filter.since;
      to = null;
    }

    const project = filter.project?.trim().toLowerCase();
    return this.store
      .load()
      .entries.filter((entry) => inRange(entry, from, to))
      .filter((entry) => !project || (entry.project ?? '').toLowerCase() === project)
      .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  }

  /** All entries, oldest first (export order). */
  allEntries(): Entry[] {
    return this.store.load().entries.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  /**
   * All-time totals per project, longest first. Unlike `report`, this is
   * not limited to a period, which makes it the overview of where time goes.
   */
  projects(): ProjectSummary[] {
    const now = this.clock.now();
    const totals = new Map<string, ProjectSummary>();
    for (const entry of this.store.load().entries) {
      const project = entry.project ?? '(no project)';
      const ms = entryDurationMs(entry, now);
      const summary = totals.get(project);
      if (summary === undefined) {
        totals.set(project, { project, ms, sessions: 1, lastStart: entry.start });
        continue;
      }
      summary.ms += ms;
      summary.sessions += 1;
      if (Date.parse(entry.start) > Date.parse(summary.lastStart)) summary.lastStart = entry.start;
    }
    return [...totals.values()].sort((a, b) => b.ms - a.ms || a.project.localeCompare(b.project));
  }

  report(period: ReportPeriod = 'all'): Report {
    const now = this.clock.now();
    let from: Date | null = null;
    let to: Date | null = null;
    let label = 'All time';

    if (period === 'week') {
      from = startOfWeek(now);
      to = addDays(from, 7);
      label = 'This week';
    } else if (period === 'month') {
      from = startOfMonth(now);
      to = addMonths(from, 1);
      label = 'This month';
    }

    const entries = this.store.load().entries.filter((entry) => inRange(entry, from, to));
    const dayTotals = new Map<string, number>();
    const projectTotals = new Map<string, number>();
    let totalMs = 0;
    let longestMs = 0;

    for (const entry of entries) {
      const ms = entryDurationMs(entry, now);
      totalMs += ms;
      longestMs = Math.max(longestMs, ms);
      const day = dayKey(new Date(entry.start));
      dayTotals.set(day, (dayTotals.get(day) ?? 0) + ms);
      const project = entry.project ?? '(no project)';
      projectTotals.set(project, (projectTotals.get(project) ?? 0) + ms);
    }

    const byDay = [...dayTotals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, ms]) => ({ day, ms }));
    const byProject = [...projectTotals.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([project, ms]) => ({ project, ms }));

    return {
      label,
      from: from?.toISOString() ?? null,
      to: to?.toISOString() ?? null,
      totalMs,
      sessionCount: entries.length,
      longestMs,
      averageMs: entries.length > 0 ? Math.round(totalMs / entries.length) : 0,
      byDay,
      byProject,
    };
  }

  edit(ref: string, changes: EditChanges): Entry {
    if (changes.start === undefined && changes.end === undefined) {
      throw new TrackerError('Nothing to change: pass --start and/or --end.');
    }

    return this.store.update((db) => {
      const entry = resolveEntry(db.entries, ref);
      const start = changes.start ?? new Date(entry.start);
      const end = changes.end !== undefined ? changes.end : entry.end === null ? null : new Date(entry.end);
      if (end !== null && end.getTime() < start.getTime()) {
        throw new TrackerError('End time cannot be before start time.');
      }
      entry.start = start.toISOString();
      entry.end = end === null ? null : end.toISOString();
      return cloneEntry(entry);
    });
  }

  remove(ref: string): Entry {
    return this.store.update((db) => {
      const entry = resolveEntry(db.entries, ref);
      db.entries = db.entries.filter((candidate) => candidate.id !== entry.id);
      return cloneEntry(entry);
    });
  }

  /**
   * Starts a new entry with the task, project and tags of the most recent
   * entry (or of `ref`), so a repeated task does not have to be retyped.
   */
  resume(ref?: string): StartResult {
    const entries = this.allEntries();
    if (entries.length === 0) throw new TrackerError('Nothing to resume: no entries yet.');
    const source = ref === undefined ? entries[entries.length - 1] : resolveEntry(entries, ref);
    return this.start({ task: source.task, project: source.project, tags: source.tags });
  }
}
