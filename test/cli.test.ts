import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { run, type CliOptions } from '../src/cli.ts';
import { Store } from '../src/store.ts';
import { captureIO, FakeClock, localDate, makeTempHome } from './helpers.ts';

function setup(start: Date = localDate(2026, 1, 5, 9, 0)) {
  const temp = makeTempHome();
  const clock = new FakeClock(start);
  const runCli = (argv: string[], overrides: Partial<CliOptions> = {}) => {
    const capture = captureIO();
    const code = run(argv, capture.io, { clock, cwd: temp.home, home: temp.home, ...overrides });
    return { code, ...capture.read() };
  };
  return { home: temp.home, cleanup: temp.cleanup, clock, runCli };
}

test('--help prints usage and exits 0', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['--help']);
  assert.equal(result.code, 0);
  assert.match(result.out, /Usage:/);
  assert.match(result.out, /timetrack start <task>/);
});

test('start then status shows the running entry', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const start = ctx.runCli(['start', 'Write report', '--project', 'acme', '--tag', 'focus']);
  assert.equal(start.code, 0);
  assert.match(start.out, /Started "Write report" \[acme\] \([0-9a-f]{8}\) at 09:00\./);

  const status = ctx.runCli(['status']);
  assert.equal(status.code, 0);
  assert.match(status.out, /Running "Write report" \[acme\]/);
  assert.match(status.out, /elapsed/);
});

test('starting another task reports the stopped one', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'First']);
  ctx.clock.advance(10 * 60_000);
  const result = ctx.runCli(['start', 'Second']);
  assert.match(result.out, /Stopped "First" after 10m/);
  assert.match(result.out, /Started "Second"/);
});

test('resume restarts the last task with its project and tags', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Deep work', '--project', 'acme', '--tag', 'focus']);
  ctx.clock.advance(30 * 60_000);
  ctx.runCli(['stop']);
  ctx.clock.advance(30 * 60_000);

  const result = ctx.runCli(['resume']);
  assert.equal(result.code, 0);
  assert.match(result.out, /Resumed "Deep work" \[acme\] \([0-9a-f]{8}\) at 10:00\./);

  const status = ctx.runCli(['status']);
  assert.match(status.out, /Running "Deep work" \[acme\]/);
});

test('continue is an alias for resume', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(10 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['continue']);
  assert.equal(result.code, 0);
  assert.match(result.out, /Resumed "Task"/);
});

test('resume with an empty log exits 1', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['resume']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Nothing to resume/);
});

test('projects lists per-project totals and a grand total', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'A', '--project', 'acme']);
  ctx.clock.advance(60 * 60_000);
  ctx.runCli(['stop']);
  ctx.runCli(['start', 'B', '--project', 'acme']);
  ctx.clock.advance(30 * 60_000);
  ctx.runCli(['stop']);
  ctx.runCli(['start', 'C']);
  ctx.clock.advance(15 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['projects']);
  assert.equal(result.code, 0);
  assert.match(result.out, /acme +1h 30m +2 sessions/);
  assert.match(result.out, /\(no project\) +15m +1 session /);
  assert.match(result.out, /Total: 1h 45m across 3 sessions\./);
});

test('projects with an empty log says so', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.match(ctx.runCli(['projects']).out, /No projects yet\./);
});

test('stop ends the timer and status goes idle', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(25 * 60_000);
  const stop = ctx.runCli(['stop']);
  assert.match(stop.out, /Stopped "Task" after 25m/);

  const status = ctx.runCli(['status']);
  assert.match(status.out, /No timer running\. Today: 25m\./);
});

test('stop with nothing running exits 1', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['stop']);
  assert.equal(result.code, 1);
  assert.match(result.err, /No timer is running/);
});

test('log lists entries and a total', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task one']);
  ctx.clock.advance(30 * 60_000);
  ctx.runCli(['stop']);

  const log = ctx.runCli(['log', '--today']);
  assert.equal(log.code, 0);
  assert.match(log.out, /Task one/);
  assert.match(log.out, /Total: 30m across 1 entry/);
});

test('log with no entries says so', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.match(ctx.runCli(['log']).out, /No entries\./);
});

test('log rejects conflicting range flags', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['log', '--today', '--week']);
  assert.equal(result.code, 1);
  assert.match(result.err, /only one of/);
});

test('report --json emits a parseable report', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(60 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['report', '--json']);
  assert.equal(result.code, 0);
  const report = JSON.parse(result.out);
  assert.equal(report.totalMs, 3_600_000);
  assert.equal(report.sessionCount, 1);
  assert.equal(report.longestMs, 3_600_000);
  assert.equal(report.averageMs, 3_600_000);
  assert.deepEqual(report.byProject, [{ project: '(no project)', ms: 3_600_000 }]);
});

test('report prints totals, days and projects', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(60 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['report']);
  assert.equal(result.code, 0);
  assert.match(result.out, /All time/);
  assert.match(result.out, /Total: 1h across 1 session/);
  assert.match(result.out, /Average: 1h {3}Longest: 1h/);
  assert.match(result.out, /By day/);
  assert.match(result.out, /By project/);
});

test('report rejects --week together with --month', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['report', '--week', '--month']);
  assert.equal(result.code, 1);
  assert.match(result.err, /either --week or --month/);
});

test('export --csv writes CSV to stdout with escaping', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task, with comma']);
  ctx.clock.advance(30 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['export', '--csv']);
  assert.equal(result.code, 0);
  assert.match(result.out, /^id,task,project,tags,start,end,duration_seconds\n/);
  assert.match(result.out, /"Task, with comma"/);
});

test('export --csv --out writes a file', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(30 * 60_000);
  ctx.runCli(['stop']);

  const result = ctx.runCli(['export', '--csv', '--out', 'entries.csv']);
  assert.match(result.out, /Wrote 1 entry/);

  const csv = readFileSync(join(ctx.home, 'entries.csv'), 'utf8');
  assert.equal(csv.trim().split('\n').length, 2);
});

test('export requires --csv', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['export']);
  assert.equal(result.code, 1);
  assert.match(result.err, /needs --csv/);
});

test('edit and delete work end to end', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  ctx.clock.advance(60 * 60_000);
  ctx.runCli(['stop']);

  const id = new Store(ctx.home).load().entries[0]?.id;
  assert.ok(id);

  const edit = ctx.runCli(['edit', id, '--start', '2026-01-05 08:30', '--end', '2026-01-05 09:45']);
  assert.equal(edit.code, 0);
  assert.match(edit.out, /Updated/);
  assert.equal(new Store(ctx.home).load().entries[0]?.end, localDate(2026, 1, 5, 9, 45).toISOString());

  const removed = ctx.runCli(['delete', id]);
  assert.equal(removed.code, 0);
  assert.match(removed.out, /Deleted/);
  assert.equal(new Store(ctx.home).load().entries.length, 0);
});

test('edit rejects an invalid date', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.runCli(['start', 'Task']);
  const id = new Store(ctx.home).load().entries[0]?.id;
  assert.ok(id);

  const result = ctx.runCli(['edit', id, '--start', 'not a date']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Invalid date/);
});

test('commands reject stray positional arguments', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  for (const argv of [
    ['status', 'junk'],
    ['stop', 'junk'],
    ['log', 'junk'],
    ['report', 'junk'],
    ['export', '--csv', 'junk'],
  ]) {
    const result = ctx.runCli(argv);
    assert.equal(result.code, 1, argv.join(' '));
    assert.match(result.err, /Unexpected argument "junk"/, argv.join(' '));
  }
});

test('unknown command exits 1', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['frobnicate']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Unknown command "frobnicate"/);
});

test('start without a task prints usage and exits 1', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['start']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Usage: timetrack start/);
});

test('unknown options are rejected', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['start', 'Task', '--nope']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Unknown option --nope/);
});

test('a flag that needs a value errors when it is missing', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['start', 'Task', '--project']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Missing value for --project/);
});

test('delete with an unknown id exits 1', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['delete', 'deadbeef']);
  assert.equal(result.code, 1);
  assert.match(result.err, /No entry matches/);
});

test('TIMETRACK_HOME overrides the data location', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['start', 'Env task'], { home: undefined, env: { TIMETRACK_HOME: ctx.home } });
  assert.equal(result.code, 0);
  assert.equal(existsSync(join(ctx.home, 'timetrack.json')), true);
});
