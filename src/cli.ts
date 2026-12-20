#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertFlags, assertNoPositionals, hasFlag, lastFlag, parseArgs, UsageError } from './args.ts';
import { systemClock } from './clock.ts';
import { completionScript } from './completions.ts';
import { toCsv } from './csv.ts';
import { dayKey, formatDateTime, formatDayLabel, formatTime, parseDateInput } from './dates.ts';
import { entryDurationMs, formatDuration } from './duration.ts';
import { confirm, PASSPHRASE_ENV, promptPassphrase } from './passphrase.ts';
import { resolveHome, Store, type EnvLike } from './store.ts';
import { Tracker, type Report, type ReportPeriod, type StartResult } from './tracker.ts';
import type { Clock } from './types.ts';

const HELP = `timetrack - local time tracking with no account

Usage:
  timetrack start <task> [--project <name>] [--tag <tag>]...
  timetrack resume [id]
  timetrack stop
  timetrack status
  timetrack log [--today | --week | --since <date>] [--project <name>]
  timetrack report [--week | --month] [--json]
  timetrack projects
  timetrack export --csv [--out <file>]
  timetrack edit <id> [--start <date>] [--end <date>]
  timetrack delete <id>
  timetrack completions <bash|zsh|fish|powershell>
  timetrack encrypt [--yes]
  timetrack decrypt [--yes]
  timetrack --help

Starting a task while another one runs stops the previous entry.

Dates accept ISO timestamps (2026-12-19T09:30:00Z), "2026-12-19 09:30",
2026-12-19, "today" and "yesterday". Entry ids may be abbreviated to an
unambiguous prefix.

Data is a JSON file in $TIMETRACK_HOME, or in the per-user data directory
when that variable is not set. Set NEX_TIMETRACK_PASSPHRASE to encrypt that
file at rest (AES-256-GCM); timetrack encrypt/decrypt convert an existing file
and keep the original as <file>.bak.
`;

export interface CliIO {
  out(text: string): void;
  err(text: string): void;
}

const processIO: CliIO = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

export interface CliOptions {
  clock?: Clock;
  home?: string;
  env?: EnvLike;
  platform?: string;
  cwd?: string;
}

function quote(value: string): string {
  return `"${value}"`;
}

function printReport(report: Report, io: CliIO): void {
  const range =
    report.from !== null && report.to !== null
      ? ` (${formatDayLabel(dayKey(new Date(report.from)))} - ${formatDayLabel(dayKey(new Date(Date.parse(report.to) - 1)))})`
      : '';
  io.out(`${report.label}${range}\n`);
  io.out(
    `Total: ${formatDuration(report.totalMs)} across ${report.sessionCount} ${
      report.sessionCount === 1 ? 'session' : 'sessions'
    }\n`,
  );
  if (report.sessionCount === 0) return;

  io.out(`Average: ${formatDuration(report.averageMs)}   Longest: ${formatDuration(report.longestMs)}\n`);

  io.out('\nBy day\n');
  for (const { day, ms } of report.byDay) {
    io.out(`${formatDayLabel(day).padEnd(14)} ${formatDuration(ms)}\n`);
  }

  io.out('\nBy project\n');
  const width = Math.max(...report.byProject.map(({ project }) => project.length));
  for (const { project, ms } of report.byProject) {
    io.out(`${project.padEnd(width)}  ${formatDuration(ms)}\n`);
  }
}

function printStarted(result: StartResult, label: 'Started' | 'Resumed', io: CliIO): void {
  for (const stopped of result.stopped) {
    io.out(`Stopped ${quote(stopped.task)} after ${formatDuration(entryDurationMs(stopped, new Date(0)))} (${stopped.id}).\n`);
  }
  const project = result.entry.project ? ` [${result.entry.project}]` : '';
  io.out(
    `${label} ${quote(result.entry.task)}${project} (${result.entry.id}) at ${formatTime(new Date(result.entry.start))}.\n`,
  );
}

function cmdStart(tracker: Tracker, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest, new Set(['project', 'tag']));
  assertFlags(parsed, ['project', 'tag']);
  const task = parsed.positionals.join(' ').trim();
  if (task === '') throw new UsageError('Usage: timetrack start <task> [--project <name>] [--tag <tag>]');

  printStarted(
    tracker.start({
      task,
      project: lastFlag(parsed, 'project'),
      tags: parsed.flags.get('tag') ?? [],
    }),
    'Started',
    io,
  );
}

function cmdResume(tracker: Tracker, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest);
  assertFlags(parsed, []);
  if (parsed.positionals.length > 1) throw new UsageError('Usage: timetrack resume [id]');
  printStarted(tracker.resume(parsed.positionals[0]), 'Resumed', io);
}

function cmdStop(tracker: Tracker, io: CliIO): void {
  for (const entry of tracker.stop()) {
    io.out(`Stopped ${quote(entry.task)} after ${formatDuration(entryDurationMs(entry, new Date(0)))} (${entry.id}).\n`);
  }
}

function cmdStatus(tracker: Tracker, io: CliIO): void {
  const status = tracker.status();
  if (status.running === null) {
    io.out(`No timer running. Today: ${formatDuration(status.todayMs)}.\n`);
    return;
  }
  const project = status.running.project ? ` [${status.running.project}]` : '';
  io.out(
    `Running ${quote(status.running.task)}${project} (${status.running.id}) since ${formatTime(
      new Date(status.running.start),
    )} - ${formatDuration(status.elapsedMs, { round: false })} elapsed.\n`,
  );
  io.out(`Today: ${formatDuration(status.todayMs)}.\n`);
}

function cmdLog(tracker: Tracker, clock: Clock, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest, new Set(['project', 'since']));
  assertFlags(parsed, ['today', 'week', 'project', 'since']);
  assertNoPositionals(parsed);

  const rangeFlags = ['today', 'week', 'since'].filter((name) => hasFlag(parsed, name));
  if (rangeFlags.length > 1) throw new UsageError('Use only one of --today, --week or --since.');

  const since = lastFlag(parsed, 'since');
  const entries = tracker.list({
    today: hasFlag(parsed, 'today'),
    week: hasFlag(parsed, 'week'),
    since: since === undefined ? undefined : parseDateInput(since, clock.now()),
    project: lastFlag(parsed, 'project'),
  });

  if (entries.length === 0) {
    io.out('No entries.\n');
    return;
  }

  const now = clock.now();
  let total = 0;
  for (const entry of entries) {
    const ms = entryDurationMs(entry, now);
    total += ms;
    const end = entry.end === null ? 'now' : formatTime(new Date(entry.end));
    const project = entry.project ? ` [${entry.project}]` : '';
    const tags = entry.tags.map((tag) => ` #${tag}`).join('');
    io.out(
      `${entry.id}  ${formatDateTime(new Date(entry.start))} - ${end}  ${formatDuration(ms).padStart(6)}  ${entry.task}${project}${tags}\n`,
    );
  }
  io.out(`\nTotal: ${formatDuration(total)} across ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}.\n`);
}

function cmdReport(tracker: Tracker, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest);
  assertFlags(parsed, ['week', 'month', 'json']);
  assertNoPositionals(parsed);
  if (hasFlag(parsed, 'week') && hasFlag(parsed, 'month')) {
    throw new UsageError('Use either --week or --month, not both.');
  }

  const period: ReportPeriod = hasFlag(parsed, 'week') ? 'week' : hasFlag(parsed, 'month') ? 'month' : 'all';
  const report = tracker.report(period);

  if (hasFlag(parsed, 'json')) {
    io.out(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  printReport(report, io);
}

function cmdExport(tracker: Tracker, clock: Clock, rest: readonly string[], io: CliIO, cwd: string): void {
  const parsed = parseArgs(rest, new Set(['out']));
  assertFlags(parsed, ['csv', 'out']);
  assertNoPositionals(parsed);
  if (!hasFlag(parsed, 'csv')) throw new UsageError('export needs --csv (only CSV is supported).');

  const entries = tracker.allEntries();
  const csv = toCsv(entries, clock.now());
  const out = lastFlag(parsed, 'out');
  if (out === undefined) {
    io.out(csv);
    return;
  }
  const target = resolve(cwd, out);
  writeFileSync(target, csv);
  io.out(`Wrote ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} to ${target}.\n`);
}

function cmdEdit(tracker: Tracker, clock: Clock, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest, new Set(['start', 'end']));
  assertFlags(parsed, ['start', 'end']);
  if (parsed.positionals.length !== 1) {
    throw new UsageError('Usage: timetrack edit <id> [--start <date>] [--end <date>]');
  }
  const start = lastFlag(parsed, 'start');
  const end = lastFlag(parsed, 'end');
  if (start === undefined && end === undefined) {
    throw new UsageError('Nothing to change: pass --start and/or --end.');
  }

  const now = clock.now();
  const entry = tracker.edit(parsed.positionals[0], {
    start: start === undefined ? undefined : parseDateInput(start, now),
    end: end === undefined ? undefined : parseDateInput(end, now),
  });
  io.out(
    `Updated ${entry.id}: ${formatDateTime(new Date(entry.start))} - ${
      entry.end === null ? 'running' : formatDateTime(new Date(entry.end))
    }  ${entry.task}\n`,
  );
}

function cmdProjects(tracker: Tracker, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest);
  assertFlags(parsed, []);
  assertNoPositionals(parsed);

  const projects = tracker.projects();
  if (projects.length === 0) {
    io.out('No projects yet.\n');
    return;
  }
  const width = Math.max(...projects.map(({ project }) => project.length));
  let totalMs = 0;
  let totalSessions = 0;
  for (const { project, ms, sessions, lastStart } of projects) {
    totalMs += ms;
    totalSessions += sessions;
    const last = formatDayLabel(dayKey(new Date(lastStart)));
    io.out(
      `${project.padEnd(width)}  ${formatDuration(ms).padStart(7)}  ${String(sessions).padStart(3)} ${
        sessions === 1 ? 'session ' : 'sessions'
      }  last ${last}\n`,
    );
  }
  io.out(`\nTotal: ${formatDuration(totalMs)} across ${totalSessions} ${totalSessions === 1 ? 'session' : 'sessions'}.\n`);
}

function cmdDelete(tracker: Tracker, clock: Clock, rest: readonly string[], io: CliIO): void {
  const parsed = parseArgs(rest);
  assertFlags(parsed, []);
  if (parsed.positionals.length !== 1) throw new UsageError('Usage: timetrack delete <id>');

  const entry = tracker.remove(parsed.positionals[0]);
  io.out(`Deleted ${entry.id} ${quote(entry.task)} (${formatDuration(entryDurationMs(entry, clock.now()))}).\n`);
}

function cmdConvert(store: Store, rest: readonly string[], io: CliIO, direction: 'encrypt' | 'decrypt'): void {
  const parsed = parseArgs(rest);
  assertFlags(parsed, ['yes']);
  assertNoPositionals(parsed);
  // Resolve the passphrase first: no point asking for confirmation without a key.
  store.requirePassphrase();
  const verb = direction === 'encrypt' ? 'Encrypt' : 'Decrypt';
  const question = `${verb} ${store.file}? The original is kept as ${store.file}.bak. [y/N] `;
  if (!hasFlag(parsed, 'yes') && !(process.stdin.isTTY && confirm(question))) {
    throw new UsageError('Aborted, nothing changed (pass --yes to convert without confirmation).');
  }
  const result = store.convert(direction);
  if (result === 'missing') {
    io.out('No data file yet; nothing to convert.\n');
  } else if (result === 'already') {
    io.out(direction === 'encrypt' ? 'The data file is already encrypted.\n' : 'The data file is already plain JSON.\n');
  } else {
    io.out(
      `${direction === 'encrypt' ? 'Encrypted' : 'Decrypted'} ${store.file} (original kept as ${store.file}.bak).\n`,
    );
  }
}

function dispatch(argv: readonly string[], tracker: Tracker, store: Store, clock: Clock, io: CliIO, cwd: string): number {
  const [command, ...rest] = argv;
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    io.out(HELP);
    return 0;
  }

  switch (command) {
    case 'start':
      cmdStart(tracker, rest, io);
      return 0;
    case 'resume':
    case 'continue':
      cmdResume(tracker, rest, io);
      return 0;
    case 'stop': {
      const parsed = parseArgs(rest);
      assertFlags(parsed, []);
      assertNoPositionals(parsed);
      cmdStop(tracker, io);
      return 0;
    }
    case 'status': {
      const parsed = parseArgs(rest);
      assertFlags(parsed, []);
      assertNoPositionals(parsed);
      cmdStatus(tracker, io);
      return 0;
    }
    case 'log':
      cmdLog(tracker, clock, rest, io);
      return 0;
    case 'report':
      cmdReport(tracker, rest, io);
      return 0;
    case 'projects':
      cmdProjects(tracker, rest, io);
      return 0;
    case 'export':
      cmdExport(tracker, clock, rest, io, cwd);
      return 0;
    case 'edit':
      cmdEdit(tracker, clock, rest, io);
      return 0;
    case 'delete':
      cmdDelete(tracker, clock, rest, io);
      return 0;
    case 'completions': {
      const parsed = parseArgs(rest);
      assertFlags(parsed, []);
      if (parsed.positionals.length !== 1) {
        throw new UsageError('Usage: timetrack completions <bash|zsh|fish|powershell>');
      }
      io.out(completionScript(parsed.positionals[0]));
      return 0;
    }
    case 'encrypt':
      cmdConvert(store, rest, io, 'encrypt');
      return 0;
    case 'decrypt':
      cmdConvert(store, rest, io, 'decrypt');
      return 0;
    default:
      throw new UsageError(`Unknown command "${command}".`);
  }
}

/** Runs the CLI. Returns the process exit code. */
export function run(argv: readonly string[], io: CliIO = processIO, options: CliOptions = {}): number {
  const clock = options.clock ?? systemClock;
  try {
    const env = options.env ?? process.env;
    const home = options.home ?? resolveHome(env, options.platform ?? process.platform);
    const store = new Store(home, {
      passphrase: env[PASSPHRASE_ENV]?.trim() || undefined,
      prompt: promptPassphrase,
      stdinIsTTY: Boolean(process.stdin.isTTY),
    });
    const tracker = new Tracker(store, clock);
    return dispatch(argv, tracker, store, clock, io, options.cwd ?? process.cwd());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`error: ${message}\n`);
    if (error instanceof UsageError) io.err('Run "timetrack --help" for usage.\n');
    return 1;
  }
}

const invokedDirectly =
  (import.meta as ImportMeta & { main?: boolean }).main ??
  (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (invokedDirectly) {
  process.exitCode = run(process.argv.slice(2));
}
