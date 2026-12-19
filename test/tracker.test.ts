import assert from 'node:assert/strict';
import test from 'node:test';
import { Tracker } from '../src/tracker.ts';
import { Store } from '../src/store.ts';
import type { Entry } from '../src/types.ts';
import { FakeClock, localDate, makeTempHome } from './helpers.ts';

function setup(start: Date = localDate(2026, 1, 5, 9, 0)) {
  const temp = makeTempHome();
  const clock = new FakeClock(start);
  const store = new Store(temp.home);
  const tracker = new Tracker(store, clock);
  return { home: temp.home, cleanup: temp.cleanup, store, clock, tracker };
}

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: 'a1b2c3d4',
    task: 'Task',
    project: null,
    tags: [],
    start: localDate(2026, 1, 5, 9).toISOString(),
    end: localDate(2026, 1, 5, 10).toISOString(),
    ...overrides,
  };
}

function seed(store: Store, entries: Entry[]): void {
  store.save({ version: 1, entries });
}

const HOUR = 3_600_000;

test('start creates a running entry with defaults', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.tracker.start({ task: 'Write report' });
  assert.equal(result.entry.task, 'Write report');
  assert.equal(result.entry.project, null);
  assert.deepEqual(result.entry.tags, []);
  assert.equal(result.entry.end, null);
  assert.match(result.entry.id, /^[0-9a-f]{8}$/);
  assert.deepEqual(result.stopped, []);
  assert.equal(ctx.tracker.status().running?.id, result.entry.id);
});

test('start trims fields and de-duplicates tags', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const { entry: started } = ctx.tracker.start({
    task: '  Deep work  ',
    project: ' acme ',
    tags: ['focus', ' focus ', '', 'deep'],
  });
  assert.equal(started.task, 'Deep work');
  assert.equal(started.project, 'acme');
  assert.deepEqual(started.tags, ['focus', 'deep']);
});

test('starting a new task stops the previous one', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const first = ctx.tracker.start({ task: 'First' }).entry;
  ctx.clock.advance(15 * 60_000);
  const second = ctx.tracker.start({ task: 'Second' });

  assert.equal(second.stopped.length, 1);
  assert.equal(second.stopped[0]?.id, first.id);
  assert.equal(second.stopped[0]?.end, second.entry.start);
  assert.equal(ctx.tracker.status().running?.id, second.entry.id);
  assert.equal(ctx.store.load().entries.filter((item) => item.end === null).length, 1);
});

test('stop closes the running entry at the current time', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const started = ctx.tracker.start({ task: 'Task' }).entry;
  ctx.clock.advance(30 * 60_000);

  const [stopped] = ctx.tracker.stop();
  assert.equal(stopped?.id, started.id);
  assert.equal(stopped?.end, localDate(2026, 1, 5, 9, 30).toISOString());
  assert.equal(ctx.tracker.status().running, null);
});

test('stop fails when nothing is running', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.throws(() => ctx.tracker.stop(), /No timer is running/);
});

test('status reports elapsed time and the day total', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.tracker.start({ task: 'Task' });
  ctx.clock.advance(90 * 60_000);

  const status = ctx.tracker.status();
  assert.equal(status.elapsedMs, 90 * 60_000);
  assert.equal(status.todayMs, 90 * 60_000);
});

test('status is idle when no timer runs', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  ctx.tracker.start({ task: 'Task' });
  ctx.clock.advance(HOUR);
  ctx.tracker.stop();
  ctx.clock.advance(HOUR);

  const status = ctx.tracker.status();
  assert.equal(status.running, null);
  assert.equal(status.elapsedMs, 0);
  assert.equal(status.todayMs, HOUR);
});

test('log filters by today', (t) => {
  const ctx = setup(localDate(2026, 1, 5, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'aaaa0001', task: 'Old', start: localDate(2026, 1, 4, 10).toISOString() }),
    entry({ id: 'aaaa0002', task: 'New', start: localDate(2026, 1, 5, 8).toISOString() }),
  ]);

  assert.deepEqual(
    ctx.tracker.list({ today: true }).map((item) => item.task),
    ['New'],
  );
});

test('log filters by week and excludes the previous Sunday', (t) => {
  const ctx = setup(localDate(2026, 1, 7, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'aaaa0001', task: 'Sunday', start: localDate(2026, 1, 4, 10).toISOString() }),
    entry({ id: 'aaaa0002', task: 'Monday', start: localDate(2026, 1, 5, 10).toISOString() }),
    entry({ id: 'aaaa0003', task: 'Tuesday', start: localDate(2026, 1, 6, 10).toISOString() }),
  ]);

  assert.deepEqual(
    ctx.tracker.list({ week: true }).map((item) => item.task),
    ['Tuesday', 'Monday'],
  );
});

test('log filters by project, ignoring case', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'aaaa0001', task: 'A', project: 'Acme' }),
    entry({ id: 'aaaa0002', task: 'B', project: 'beta' }),
  ]);

  assert.deepEqual(
    ctx.tracker.list({ project: 'acme' }).map((item) => item.task),
    ['A'],
  );
});

test('log filters by since', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'aaaa0001', task: 'Before', start: localDate(2026, 1, 3, 10).toISOString() }),
    entry({ id: 'aaaa0002', task: 'After', start: localDate(2026, 1, 5, 10).toISOString() }),
  ]);

  assert.deepEqual(
    ctx.tracker.list({ since: localDate(2026, 1, 4) }).map((item) => item.task),
    ['After'],
  );
});

test('report totals per day and per project', (t) => {
  const ctx = setup(localDate(2026, 1, 6, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({
      id: 'r1',
      task: 'a',
      project: 'alpha',
      start: localDate(2026, 1, 5, 9).toISOString(),
      end: localDate(2026, 1, 5, 10).toISOString(),
    }),
    entry({
      id: 'r2',
      task: 'b',
      project: 'beta',
      start: localDate(2026, 1, 5, 11).toISOString(),
      end: localDate(2026, 1, 5, 12, 30).toISOString(),
    }),
    entry({
      id: 'r3',
      task: 'c',
      project: null,
      start: localDate(2026, 1, 6, 9).toISOString(),
      end: localDate(2026, 1, 6, 9, 30).toISOString(),
    }),
  ]);

  const report = ctx.tracker.report();
  assert.equal(report.totalMs, 3 * HOUR);
  assert.equal(report.sessionCount, 3);
  assert.deepEqual(report.byDay, [
    { day: '2026-01-05', ms: 2.5 * HOUR },
    { day: '2026-01-06', ms: 0.5 * HOUR },
  ]);
  assert.deepEqual(report.byProject, [
    { project: 'beta', ms: 1.5 * HOUR },
    { project: 'alpha', ms: HOUR },
    { project: '(no project)', ms: 0.5 * HOUR },
  ]);
});

test('report computes the longest and average session', (t) => {
  const ctx = setup(localDate(2026, 1, 6, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({
      id: 'r1',
      start: localDate(2026, 1, 5, 9).toISOString(),
      end: localDate(2026, 1, 5, 10).toISOString(),
    }),
    entry({
      id: 'r2',
      start: localDate(2026, 1, 5, 11).toISOString(),
      end: localDate(2026, 1, 5, 12, 30).toISOString(),
    }),
  ]);

  const report = ctx.tracker.report();
  assert.equal(report.longestMs, 1.5 * HOUR);
  assert.equal(report.averageMs, 1.25 * HOUR);
});

test('report --week only counts the current week', (t) => {
  const ctx = setup(localDate(2026, 1, 7, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({
      id: 'r1',
      start: localDate(2025, 12, 25, 9).toISOString(),
      end: localDate(2025, 12, 25, 10).toISOString(),
    }),
    entry({
      id: 'r2',
      start: localDate(2026, 1, 5, 9).toISOString(),
      end: localDate(2026, 1, 5, 10).toISOString(),
    }),
  ]);

  const report = ctx.tracker.report('week');
  assert.equal(report.totalMs, HOUR);
  assert.equal(report.sessionCount, 1);
  assert.equal(report.from, localDate(2026, 1, 5).toISOString());
});

test('report on an empty database returns zeros', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const report = ctx.tracker.report();
  assert.equal(report.totalMs, 0);
  assert.equal(report.sessionCount, 0);
  assert.equal(report.averageMs, 0);
  assert.equal(report.longestMs, 0);
  assert.deepEqual(report.byDay, []);
  assert.deepEqual(report.byProject, []);
});

test('report counts a running entry up to now', (t) => {
  const ctx = setup(localDate(2026, 1, 5, 9));
  t.after(ctx.cleanup);

  ctx.tracker.start({ task: 'Running' });
  ctx.clock.advance(90 * 60_000);

  assert.equal(ctx.tracker.report().totalMs, 1.5 * HOUR);
});

test('edit updates start and end', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const started = ctx.tracker.start({ task: 'Task' }).entry;
  ctx.clock.advance(HOUR);
  ctx.tracker.stop();

  const updated = ctx.tracker.edit(started.id, {
    start: localDate(2026, 1, 5, 8, 30),
    end: localDate(2026, 1, 5, 10, 15),
  });
  assert.equal(updated.start, localDate(2026, 1, 5, 8, 30).toISOString());
  assert.equal(updated.end, localDate(2026, 1, 5, 10, 15).toISOString());
});

test('edit accepts an unambiguous id prefix', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const started = ctx.tracker.start({ task: 'Task' }).entry;
  ctx.clock.advance(HOUR);
  ctx.tracker.stop();

  const updated = ctx.tracker.edit(started.id.slice(0, 3), { end: localDate(2026, 1, 5, 11) });
  assert.equal(updated.id, started.id);
  assert.equal(updated.end, localDate(2026, 1, 5, 11).toISOString());
});

test('edit rejects an end before the start and leaves the entry unchanged', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const started = ctx.tracker.start({ task: 'Task' }).entry;
  ctx.clock.advance(HOUR);
  ctx.tracker.stop();
  const before = ctx.store.load().entries[0];

  assert.throws(() => ctx.tracker.edit(started.id, { end: localDate(2026, 1, 5, 8) }), /before start/);
  assert.deepEqual(ctx.store.load().entries[0], before);
});

test('edit rejects an unknown id', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.throws(() => ctx.tracker.edit('deadbeef', { end: new Date() }), /No entry matches/);
});

test('edit rejects an ambiguous prefix', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  seed(ctx.store, [entry({ id: 'abcd1111' }), entry({ id: 'abcd2222' })]);
  assert.throws(() => ctx.tracker.edit('abcd', { end: localDate(2026, 1, 5, 11) }), /ambiguous/);

  const exact = ctx.tracker.edit('abcd2222', { end: localDate(2026, 1, 5, 11) });
  assert.equal(exact.id, 'abcd2222');
});

test('delete removes the entry', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const started = ctx.tracker.start({ task: 'Task' }).entry;
  const deleted = ctx.tracker.remove(started.id);
  assert.equal(deleted.id, started.id);
  assert.deepEqual(ctx.store.load().entries, []);
});

test('delete rejects an unknown id', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.throws(() => ctx.tracker.remove('deadbeef'), /No entry matches/);
});

test('allEntries is sorted oldest first', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'cccccccc', start: localDate(2026, 1, 7, 9).toISOString() }),
    entry({ id: 'aaaaaaaa', start: localDate(2026, 1, 5, 9).toISOString() }),
    entry({ id: 'bbbbbbbb', start: localDate(2026, 1, 6, 9).toISOString() }),
  ]);
  assert.deepEqual(
    ctx.tracker.allEntries().map((item) => item.id),
    ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'],
  );
});

test('resume restarts the most recent task with its project and tags', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const first = ctx.tracker.start({ task: 'Deep work', project: 'acme', tags: ['focus'] }).entry;
  ctx.clock.advance(HOUR);
  ctx.tracker.stop();
  ctx.clock.advance(HOUR);

  const resumed = ctx.tracker.resume();
  assert.equal(resumed.entry.task, 'Deep work');
  assert.equal(resumed.entry.project, 'acme');
  assert.deepEqual(resumed.entry.tags, ['focus']);
  assert.equal(resumed.entry.end, null);
  assert.notEqual(resumed.entry.id, first.id);
  assert.equal(ctx.tracker.status().running?.id, resumed.entry.id);
});

test('resume accepts an entry id and stops a running timer', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({ id: 'aaaa0001', task: 'Older', start: localDate(2026, 1, 5, 9).toISOString() }),
    entry({ id: 'aaaa0002', task: 'Newer', start: localDate(2026, 1, 5, 11).toISOString() }),
  ]);
  const running = ctx.tracker.start({ task: 'Running now' }).entry;

  const resumed = ctx.tracker.resume('aaaa0001');
  assert.equal(resumed.entry.task, 'Older');
  assert.deepEqual(
    resumed.stopped.map((item) => item.id),
    [running.id],
  );
});

test('resume fails on an empty log', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);
  assert.throws(() => ctx.tracker.resume(), /Nothing to resume/);
});

test('projects totals time and sessions per project, longest first', (t) => {
  const ctx = setup(localDate(2026, 1, 6, 12));
  t.after(ctx.cleanup);

  seed(ctx.store, [
    entry({
      id: 'p1',
      project: 'alpha',
      start: localDate(2026, 1, 5, 9).toISOString(),
      end: localDate(2026, 1, 5, 10).toISOString(),
    }),
    entry({
      id: 'p2',
      project: 'beta',
      start: localDate(2026, 1, 5, 11).toISOString(),
      end: localDate(2026, 1, 5, 12, 30).toISOString(),
    }),
    entry({
      id: 'p3',
      project: 'alpha',
      start: localDate(2026, 1, 6, 9).toISOString(),
      end: localDate(2026, 1, 6, 9, 30).toISOString(),
    }),
    entry({
      id: 'p4',
      project: null,
      start: localDate(2026, 1, 6, 10).toISOString(),
      end: localDate(2026, 1, 6, 10, 15).toISOString(),
    }),
  ]);

  assert.deepEqual(ctx.tracker.projects(), [
    { project: 'alpha', ms: 1.5 * HOUR, sessions: 2, lastStart: localDate(2026, 1, 6, 9).toISOString() },
    { project: 'beta', ms: 1.5 * HOUR, sessions: 1, lastStart: localDate(2026, 1, 5, 11).toISOString() },
    { project: '(no project)', ms: 0.25 * HOUR, sessions: 1, lastStart: localDate(2026, 1, 6, 10).toISOString() },
  ]);
});
