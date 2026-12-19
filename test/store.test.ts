import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { resolveHome, Store } from '../src/store.ts';
import type { Entry } from '../src/types.ts';
import { makeTempHome } from './helpers.ts';

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: 'a1b2c3d4',
    task: 'Task',
    project: null,
    tags: [],
    start: '2026-01-05T09:00:00.000Z',
    end: '2026-01-05T10:00:00.000Z',
    ...overrides,
  };
}

function setup(t: { after(fn: () => void): void }): Store {
  const temp = makeTempHome();
  t.after(temp.cleanup);
  return new Store(temp.home);
}

test('resolveHome prefers TIMETRACK_HOME', () => {
  assert.equal(resolveHome({ TIMETRACK_HOME: 'E:/data/tt' }, 'linux', '/home/me'), resolve('E:/data/tt'));
});

test('resolveHome uses APPDATA on Windows', () => {
  assert.equal(
    resolveHome({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me'),
    join('C:\\Users\\me\\AppData\\Roaming', 'timetrack'),
  );
});

test('resolveHome falls back to the home directory on Windows', () => {
  assert.equal(
    resolveHome({}, 'win32', 'C:\\Users\\me'),
    join('C:\\Users\\me', 'AppData', 'Roaming', 'timetrack'),
  );
});

test('resolveHome uses Application Support on macOS', () => {
  assert.equal(
    resolveHome({}, 'darwin', '/Users/me'),
    join('/Users/me', 'Library', 'Application Support', 'timetrack'),
  );
});

test('resolveHome uses XDG_DATA_HOME on Linux when set', () => {
  assert.equal(resolveHome({ XDG_DATA_HOME: '/data' }, 'linux', '/home/me'), join('/data', 'timetrack'));
});

test('resolveHome falls back to ~/.local/share on Linux', () => {
  assert.equal(
    resolveHome({}, 'linux', '/home/me'),
    join('/home/me', '.local', 'share', 'timetrack'),
  );
});

test('load returns an empty database when the file does not exist', (t) => {
  const store = setup(t);
  assert.deepEqual(store.load(), { version: 1, entries: [] });
});

test('save and load round-trip entries', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry({ tags: ['focus'], project: 'acme' })] });
  assert.deepEqual(store.load().entries, [entry({ tags: ['focus'], project: 'acme' })]);
  assert.equal(existsSync(join(store.home, 'timetrack.json')), true);
});

test('load normalizes timestamps to ISO strings', (t) => {
  const store = setup(t);
  store.save({
    version: 1,
    entries: [entry({ start: '2026-01-05T09:00:00Z', end: '2026-01-05T10:00:00Z' })],
  });
  const [loaded] = store.load().entries;
  assert.equal(loaded?.start, '2026-01-05T09:00:00.000Z');
  assert.equal(loaded?.end, '2026-01-05T10:00:00.000Z');
});

test('update persists the change and releases the lock', (t) => {
  const store = setup(t);
  store.update((db) => {
    db.entries.push(entry());
  });
  assert.equal(store.load().entries.length, 1);
  assert.equal(existsSync(join(store.home, 'timetrack.lock')), false);
});

test('update does not save when the mutation throws', (t) => {
  const store = setup(t);
  const seed = { version: 1 as const, entries: [entry()] };
  store.save(seed);
  assert.throws(
    () =>
      store.update((db) => {
        db.entries.push(entry({ id: 'ffffffff' }));
        throw new Error('boom');
      }),
    /boom/,
  );
  assert.deepEqual(store.load(), seed);
});

test('sequential updates keep every entry', (t) => {
  const store = setup(t);
  store.update((db) => {
    db.entries.push(entry({ id: 'aaaaaaaa' }));
  });
  store.update((db) => {
    db.entries.push(entry({ id: 'bbbbbbbb' }));
  });
  assert.deepEqual(
    store.load().entries.map((item) => item.id),
    ['aaaaaaaa', 'bbbbbbbb'],
  );
});

test('a corrupt data file throws and is left untouched', (t) => {
  const store = setup(t);
  mkdirSync(store.home, { recursive: true });
  writeFileSync(store.file, '{ this is not json');
  assert.throws(() => store.load(), /not valid JSON/);
  assert.equal(readFileSync(store.file, 'utf8'), '{ this is not json');
});

test('an invalid entry is rejected with its index', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  const raw = JSON.parse(readFileSync(store.file, 'utf8'));
  raw.entries[0] = { id: 'x' };
  writeFileSync(store.file, JSON.stringify(raw));
  assert.throws(() => store.load(), /Entry 0/);
});

test('a stale lock file is recovered', (t) => {
  const store = setup(t);
  mkdirSync(store.home, { recursive: true });
  writeFileSync(store.lockFile, '999999');
  const old = new Date(Date.now() - 60_000);
  utimesSync(store.lockFile, old, old);

  store.update((db) => {
    db.entries.push(entry());
  });
  assert.equal(store.load().entries.length, 1);
  assert.equal(existsSync(store.lockFile), false);
});

test('saving leaves no temporary files behind', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  assert.deepEqual(readdirSync(store.home), ['timetrack.json']);
});
