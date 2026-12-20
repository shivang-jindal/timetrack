import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { decryptText, encryptText, isEncrypted } from '../src/crypto.ts';
import { Store } from '../src/store.ts';
import type { Entry } from '../src/types.ts';
import { captureIO, FakeClock, makeTempHome } from './helpers.ts';
import { run } from '../src/cli.ts';

const PASSPHRASE = 'correct horse battery staple';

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

function setup(t: { after(fn: () => void): void }, passphrase?: string): Store {
  const temp = makeTempHome();
  t.after(temp.cleanup);
  return new Store(temp.home, { passphrase });
}

test('crypto: encrypt then decrypt round-trips', () => {
  const data = encryptText('{"entries":[]}', PASSPHRASE);
  assert.equal(isEncrypted(data), true);
  assert.equal(decryptText(data, PASSPHRASE), '{"entries":[]}');
});

test('crypto: a wrong passphrase fails closed', () => {
  assert.throws(() => decryptText(encryptText('secret', PASSPHRASE), 'wrong'), /decryption failed: wrong passphrase/);
});

test('crypto: tampered ciphertext fails authentication', () => {
  const tampered = Buffer.from(encryptText('secret', PASSPHRASE));
  const last = tampered.length - 1;
  tampered.writeUInt8(tampered.readUInt8(last) ^ 0xff, last);
  assert.throws(() => decryptText(tampered, PASSPHRASE), /decryption failed/);
});

test('store: without a passphrase the file stays plain JSON', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  const raw = readFileSync(store.file, 'utf8');
  assert.match(raw, /^\{\n  "version": 1/);
  assert.equal(store.encrypted, false);
  assert.equal(store.load().entries.length, 1);
});

test('store: with a passphrase the file is encrypted and reads decrypt', (t) => {
  const store = setup(t, PASSPHRASE);
  store.save({ version: 1, entries: [entry({ task: 'private' })] });
  const data = readFileSync(store.file);
  assert.equal(isEncrypted(data), true);
  assert.ok(!data.toString('utf8').includes('private'));
  assert.equal(store.load().entries[0]?.task, 'private');
  // A fresh store still reads it.
  const reopened = new Store(store.home, { passphrase: PASSPHRASE });
  assert.equal(reopened.load().entries[0]?.task, 'private');
});

test('store: an encrypted file without a passphrase is an error', (t) => {
  const store = setup(t, PASSPHRASE);
  store.save({ version: 1, entries: [entry()] });
  const plain = new Store(store.home);
  assert.throws(() => plain.load(), /no passphrase: set NEX_TIMETRACK_PASSPHRASE/);
});

test('store: a plaintext file is refused while a passphrase is set', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  assert.throws(
    () => new Store(store.home, { passphrase: PASSPHRASE }).load(),
    /is not encrypted but NEX_TIMETRACK_PASSPHRASE is set/,
  );
});

test('store: a wrong passphrase never falls back to plaintext', (t) => {
  const store = setup(t, PASSPHRASE);
  store.save({ version: 1, entries: [entry()] });
  assert.throws(() => new Store(store.home, { passphrase: 'wrong' }).load(), /decryption failed/);
});

test('store: convert encrypts an existing file and keeps a .bak', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  const migrator = new Store(store.home, { passphrase: PASSPHRASE });
  assert.equal(migrator.convert('encrypt'), 'converted');
  assert.equal(isEncrypted(readFileSync(store.file)), true);
  assert.match(readFileSync(`${store.file}.bak`, 'utf8'), /"entries"/);
  assert.equal(migrator.load().entries.length, 1);
  assert.equal(migrator.convert('encrypt'), 'already');
});

test('store: convert decrypts back and keeps the encrypted original', (t) => {
  const store = setup(t, PASSPHRASE);
  store.save({ version: 1, entries: [entry()] });
  assert.equal(store.convert('decrypt'), 'converted');
  assert.match(readFileSync(store.file, 'utf8'), /"entries"/);
  assert.equal(isEncrypted(readFileSync(`${store.file}.bak`)), true);
  assert.equal(new Store(store.home).load().entries.length, 1);
});

test('store: convert refuses to overwrite an existing .bak', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  writeFileSync(`${store.file}.bak`, 'keep me');
  assert.throws(
    () => new Store(store.home, { passphrase: PASSPHRASE }).convert('encrypt'),
    /backup already exists/,
  );
  assert.equal(readFileSync(`${store.file}.bak`, 'utf8'), 'keep me');
});

test('store: convert with no data file reports missing', (t) => {
  const store = setup(t, PASSPHRASE);
  assert.equal(store.convert('encrypt'), 'missing');
});

test('store: convert without a passphrase is an error', (t) => {
  const store = setup(t);
  store.save({ version: 1, entries: [entry()] });
  assert.throws(() => store.convert('encrypt'), /no passphrase: set NEX_TIMETRACK_PASSPHRASE/);
});

test('cli: encrypt --yes converts the data file and decrypt --yes restores it', (t) => {
  const temp = makeTempHome();
  t.after(temp.cleanup);
  const clock = new FakeClock('2026-01-05T09:00:00.000Z');
  const io = () => captureIO();
  const runCli = (argv: string[], env: Record<string, string> = {}) => {
    const capture = io();
    const code = run(argv, capture.io, { clock, cwd: temp.home, home: temp.home, env });
    return { code, ...capture.read() };
  };

  assert.equal(runCli(['start', 'Write report']).code, 0);
  const refused = runCli(['encrypt'], { NEX_TIMETRACK_PASSPHRASE: PASSPHRASE });
  assert.equal(refused.code, 1);
  assert.match(refused.err, /Aborted/);

  const converted = runCli(['encrypt', '--yes'], { NEX_TIMETRACK_PASSPHRASE: PASSPHRASE });
  assert.equal(converted.code, 0);
  assert.match(converted.out, /Encrypted/);
  assert.equal(existsSync(join(temp.home, 'timetrack.json.bak')), true);

  const locked = runCli(['status']);
  assert.equal(locked.code, 1);
  assert.match(locked.err, /no passphrase/);

  const status = runCli(['status'], { NEX_TIMETRACK_PASSPHRASE: PASSPHRASE });
  assert.equal(status.code, 0);
  assert.match(status.out, /Write report/);

  // A .bak is never overwritten: clear the one from the encrypt step first.
  rmSync(join(temp.home, 'timetrack.json.bak'));
  const back = runCli(['decrypt', '--yes'], { NEX_TIMETRACK_PASSPHRASE: PASSPHRASE });
  assert.equal(back.code, 0);
  assert.match(back.out, /Decrypted/);
  assert.equal(runCli(['status']).code, 0);
});
