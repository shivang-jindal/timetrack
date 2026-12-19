import assert from 'node:assert/strict';
import test from 'node:test';
import { assertFlags, lastFlag, parseArgs } from '../src/args.ts';

test('parseArgs reads value flags in both forms', () => {
  const parsed = parseArgs(['start', 'Task', '--project', 'acme', '--tag=focus'], new Set(['project', 'tag']));
  assert.deepEqual(parsed.positionals, ['start', 'Task']);
  assert.equal(lastFlag(parsed, 'project'), 'acme');
  assert.deepEqual(parsed.flags.get('tag'), ['focus']);
});

test('parseArgs collects repeated flags', () => {
  const parsed = parseArgs(['--tag', 'a', '--tag', 'b'], new Set(['tag']));
  assert.deepEqual(parsed.flags.get('tag'), ['a', 'b']);
});

test('parseArgs treats -- as the end of flags', () => {
  const parsed = parseArgs(['--', '--not-a-flag']);
  assert.deepEqual(parsed.positionals, ['--not-a-flag']);
  assert.equal(parsed.flags.size, 0);
});

test('parseArgs rejects a flag instead of taking it as a value', () => {
  assert.throws(
    () => parseArgs(['--project', '--tag', 'x'], new Set(['project', 'tag'])),
    /Missing value for --project/,
  );
});

test('parseArgs rejects a value on a boolean flag', () => {
  assert.throws(() => parseArgs(['--today=1']), /does not take a value/);
});

test('assertFlags rejects unknown flags', () => {
  assert.throws(() => assertFlags(parseArgs(['--nope']), ['today']), /Unknown option --nope/);
});
