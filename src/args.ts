export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string[]>;
}

/**
 * Minimal argument parser: `--name value`, `--name=value`, and bare
 * `--flag` for anything not listed in `valueFlags`. `-h` is aliased to
 * `--help`; `--` ends flag parsing.
 */
export function parseArgs(argv: readonly string[], valueFlags: ReadonlySet<string> = new Set()): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();

  const add = (name: string, value: string): void => {
    const values = flags.get(name);
    if (values) values.push(value);
    else flags.set(name, [value]);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === '-h') {
      add('help', 'true');
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const equals = token.indexOf('=');
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
    if (name === '') throw new UsageError('Invalid flag "--".');

    if (valueFlags.has(name)) {
      let value: string | undefined;
      if (equals !== -1) value = token.slice(equals + 1);
      else {
        const next = argv[i + 1];
        // A flag-shaped token is a forgotten value, not a value: without this
        // check `--project --tag x` would set the project to "--tag".
        if (next === undefined || next === '' || next.startsWith('--') || next === '-h') {
          throw new UsageError(`Missing value for --${name}.`);
        }
        value = next;
        i += 1;
      }
      if (value === '') throw new UsageError(`Missing value for --${name}.`);
      add(name, value);
    } else {
      if (equals !== -1) throw new UsageError(`--${name} does not take a value.`);
      add(name, 'true');
    }
  }

  return { positionals, flags };
}

export function hasFlag(parsed: ParsedArgs, name: string): boolean {
  return parsed.flags.has(name);
}

export function lastFlag(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name);
  return values && values.length > 0 ? values[values.length - 1] : undefined;
}

export function assertFlags(parsed: ParsedArgs, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const name of parsed.flags.keys()) {
    if (!allowedSet.has(name)) throw new UsageError(`Unknown option --${name}.`);
  }
}

/** Rejects bare arguments for commands that take none. */
export function assertNoPositionals(parsed: ParsedArgs): void {
  const [first] = parsed.positionals;
  if (first !== undefined) throw new UsageError(`Unexpected argument "${first}".`);
}
