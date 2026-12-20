# timetrack

Local-first time tracking in your terminal. An open-source replacement for
Toggl Track's paid plans: no account, no subscription, no cloud - just one
JSON file on your machine.

```
$ timetrack start "Write release notes" --project acme --tag focus
Started "Write release notes" [acme] (7f3c1a9e) at 09:12.
$ timetrack status
Running "Write release notes" [acme] (7f3c1a9e) since 09:12 - 42m elapsed.
Today: 42m.
$ timetrack stop
Stopped "Write release notes" after 42m (7f3c1a9e).
```

## Features

- `start`, `resume`, `stop`, `status`, `log`, `report`, `projects`, `export`, `edit`, `delete`, `completions`
- Shell completions for bash, zsh, fish and PowerShell
- One running timer at a time - starting a new task stops and reports the previous one
- `resume` restarts the last task (or any entry by id) with its project and tags
- `projects` shows all-time time per project, with session counts and the last active day
- Per-day and per-project report totals, longest and average session
- CSV export to stdout or a file
- Editable history by short entry id (prefixes work)
- Zero dependencies, no build step: Node 24 runs the TypeScript directly
- Crash-safe storage: atomic writes, a lock around every update
- Optional encryption at rest (AES-256-GCM) with `encrypt`/`decrypt`

## Install

Requires Node 24 or newer.

```sh
git clone https://github.com/shivang-jindal/timetrack.git
cd timetrack
node src/cli.ts --help
```

To get the `timetrack` command on your PATH:

```sh
npm link
```

There is nothing to build and no `npm install` step - the package has no
dependencies.

## Usage

```sh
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
```

Examples:

```sh
timetrack start "Fix login bug" --project acme --tag urgent
timetrack status
timetrack stop
timetrack resume          # restart the last task with its project and tags
timetrack resume 7f3c1a9e # ...or any earlier entry

timetrack log --today
timetrack log --week --project acme

timetrack report            # all time
timetrack report --week
timetrack report --month --json
timetrack projects          # time per project, all time

timetrack export --csv
timetrack export --csv --out hours.csv

timetrack edit 7f3c1a9e --start "2026-12-19 09:00" --end "2026-12-19 10:15"
timetrack delete 7f3c1a9e
```

Dates accept ISO timestamps (`2026-12-19T09:30:00Z`), `2026-12-19 09:30`,
`2026-12-19`, `today`, `yesterday` and `now`. Entry ids may be abbreviated
to any unambiguous prefix.

Durations are shown rounded to the nearest minute once they pass a minute
(shorter values keep seconds); CSV exports contain exact seconds.

## Shell completions

`timetrack completions <shell>` prints a completion script for bash, zsh,
fish or PowerShell, with every command and its flags.

```sh
# bash
timetrack completions bash > ~/.local/share/bash-completion/completions/timetrack

# zsh (any directory on your $fpath)
timetrack completions zsh > "${fpath[1]}/_timetrack"

# fish
timetrack completions fish > ~/.config/fish/completions/timetrack.fish

# PowerShell (add to your profile)
timetrack completions powershell >> $PROFILE
```

## Storage

Data lives in a single JSON file, `timetrack.json`, in the per-user data
directory:

| OS      | Location                                                     |
| ------- | ------------------------------------------------------------ |
| Windows | `%APPDATA%\timetrack`                                         |
| macOS   | `~/Library/Application Support/timetrack`                     |
| Linux   | `${XDG_DATA_HOME:-~/.local/share}/timetrack`                  |

Set `TIMETRACK_HOME` to use a different directory:

```sh
TIMETRACK_HOME=~/work/time timetrack start "Client call"
```

Writes go to a temporary file, are fsynced, and are then renamed over the
old file, so a crash can never leave a half-written database. Updates are
guarded by a short-lived `timetrack.lock`, so two CLI invocations cannot
overwrite each other. A corrupt data file is reported and left untouched
rather than being silently replaced.

## Encryption at rest

The data file is plain JSON by default. Set `NEX_TIMETRACK_PASSPHRASE` and it
is written AES-256-GCM encrypted instead, with the key derived from the
passphrase via scrypt. Reads decrypt transparently; every other command works
the same.

```sh
export NEX_TIMETRACK_PASSPHRASE="a long passphrase"
timetrack encrypt --yes   # convert the existing file; the original is kept as timetrack.json.bak
timetrack start "Private work"
timetrack status

timetrack decrypt --yes   # convert back to plain JSON
```

Encrypted files start with a `NEXENC1` header, so they are recognisable and
never parsed as JSON. A wrong passphrase or a modified file fails the GCM
authentication check and the command errors out - it never falls back to
reading the file as plaintext. `encrypt` and `decrypt` ask for confirmation
(unless `--yes`), keep the original as `.bak` and never delete or overwrite an
existing `.bak`.

Honest limits:

- It protects a stolen file (a backup, a synced folder, a copied disk). It
  does not protect a compromised machine: while a command runs, the
  passphrase and the decrypted data are in memory.
- The passphrase is not stored anywhere. Lose it and the data is gone - there
  is no recovery.
- File size and modification times are still visible.
- The `.bak` left by `encrypt` holds the plaintext original; delete it once
  the conversion is verified.

## Limits

- Local only: no sync between machines, no teams, no web UI.
- One running timer at a time.
- Reports group sessions by their start time; a session that crosses
  midnight counts entirely on its start day.
- No billing rates, invoicing, Pomodoro timers, idle detection or Toggl
  import yet.
- Timestamps are stored as ISO 8601 (UTC) and displayed in local time.

## Development

```sh
node --test "test/*.test.ts"
```

The clock is injected (`src/types.ts`), so tests use a fake clock and never
depend on wall time. CI runs the suite on Node 24.

## License

MIT - see [LICENSE](LICENSE).
