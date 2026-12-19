import assert from 'node:assert/strict';
import test from 'node:test';
import { run } from '../src/cli.ts';
import { COMMANDS, completionScript, SHELLS } from '../src/completions.ts';
import { captureIO, FakeClock, localDate, makeTempHome } from './helpers.ts';

function setup() {
  const temp = makeTempHome();
  const clock = new FakeClock(localDate(2026, 1, 5, 9, 0));
  const runCli = (argv: string[]) => {
    const capture = captureIO();
    const code = run(argv, capture.io, { clock, cwd: temp.home, home: temp.home });
    return { code, ...capture.read() };
  };
  return { cleanup: temp.cleanup, runCli };
}

const ALL_WORDS = COMMANDS.flatMap((command) => [command.name, ...(command.aliases ?? [])]);

test('every shell script names the program and every command', () => {
  for (const shell of SHELLS) {
    const script = completionScript(shell);
    assert.match(script, /timetrack/, `${shell} names the program`);
    for (const word of ALL_WORDS) {
      assert.ok(script.includes(word), `${shell} completes "${word}"`);
    }
    for (const command of COMMANDS) {
      for (const flag of command.flags ?? []) {
        const expected = shell === 'fish' ? `-l ${flag.slice(2)}` : flag;
        assert.ok(script.includes(expected), `${shell} completes ${flag} for ${command.name}`);
      }
    }
  }
});

test('each shell gets its own idiomatic script', () => {
  assert.match(completionScript('bash'), /^# bash completion for timetrack\n_timetrack\(\)/);
  assert.match(completionScript('bash'), /complete -F _timetrack timetrack\n$/);
  assert.match(completionScript('zsh'), /^#compdef timetrack\n/);
  assert.match(completionScript('zsh'), /_describe 'command' commands/);
  assert.match(completionScript('fish'), /^# fish completion for timetrack\n/);
  assert.match(completionScript('fish'), /complete -c timetrack -n '__fish_use_subcommand' -a start/);
  assert.match(completionScript('powershell'), /Register-ArgumentCompleter -Native -CommandName timetrack/);
});

test('continue and resume share the same completion case', () => {
  assert.match(completionScript('bash'), /resume\|continue\)/);
  assert.match(completionScript('zsh'), /resume\|continue\)/);
});

test('completions prints the script and exits 0', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['completions', 'bash']);
  assert.equal(result.code, 0);
  assert.match(result.out, /complete -F _timetrack timetrack/);
  assert.equal(result.err, '');
});

test('an unknown shell is a usage error that lists the supported shells', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['completions', 'tcsh']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Unknown shell "tcsh"\. Supported: bash, zsh, fish, powershell\./);
});

test('completions without a shell prints usage', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  const result = ctx.runCli(['completions']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Usage: timetrack completions <bash\|zsh\|fish\|powershell>/);
});

test('completions rejects extra arguments and unknown flags', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  assert.equal(ctx.runCli(['completions', 'bash', 'zsh']).code, 1);
  assert.equal(ctx.runCli(['completions', 'bash', '--nope']).code, 1);
});

test('help lists the completions command', (t) => {
  const ctx = setup();
  t.after(ctx.cleanup);

  assert.match(ctx.runCli(['--help']).out, /timetrack completions <bash\|zsh\|fish\|powershell>/);
});
