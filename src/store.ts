import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Db, Entry } from './types.ts';

export interface EnvLike {
  TIMETRACK_HOME?: string;
  XDG_DATA_HOME?: string;
  APPDATA?: string;
}

const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 2_000;
const LOCK_RETRY_MS = 25;

/**
 * Where the data lives: `TIMETRACK_HOME` when set, otherwise the
 * platform's per-user data directory.
 */
export function resolveHome(
  env: EnvLike = process.env,
  platform: string = process.platform,
  home: string = homedir(),
): string {
  const override = env.TIMETRACK_HOME?.trim();
  if (override) return resolve(override);

  if (platform === 'win32') {
    const base = env.APPDATA?.trim() || join(home, 'AppData', 'Roaming');
    return join(base, 'timetrack');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'timetrack');
  }
  const base = env.XDG_DATA_HOME?.trim() || join(home, '.local', 'share');
  return join(base, 'timetrack');
}

function emptyDb(): Db {
  return { version: 1, entries: [] };
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function assertEntry(value: unknown, index: number): Entry {
  const fail = (detail: string): never => {
    throw new Error(`Entry ${index} in the data file is invalid: ${detail}`);
  };
  if (typeof value !== 'object' || value === null) fail('expected an object.');
  const raw = value as Record<string, unknown>;

  if (typeof raw.id !== 'string' || raw.id === '') fail('"id" must be a non-empty string.');
  if (typeof raw.task !== 'string' || raw.task.trim() === '') fail('"task" must be a non-empty string.');
  if (raw.project !== undefined && raw.project !== null && typeof raw.project !== 'string') {
    fail('"project" must be a string or null.');
  }
  if (
    raw.tags !== undefined &&
    (!Array.isArray(raw.tags) || raw.tags.some((tag) => typeof tag !== 'string'))
  ) {
    fail('"tags" must be an array of strings.');
  }
  if (typeof raw.start !== 'string' || Number.isNaN(Date.parse(raw.start))) {
    fail('"start" must be an ISO timestamp.');
  }
  if (raw.end !== undefined && raw.end !== null && (typeof raw.end !== 'string' || Number.isNaN(Date.parse(raw.end)))) {
    fail('"end" must be an ISO timestamp or null.');
  }

  return {
    id: raw.id as string,
    task: raw.task as string,
    project: typeof raw.project === 'string' ? raw.project : null,
    tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
    start: new Date(raw.start as string).toISOString(),
    end: typeof raw.end === 'string' ? new Date(raw.end).toISOString() : null,
  };
}

/**
 * JSON-file persistence with atomic replacement (write temp file, fsync,
 * rename) and a short-lived lock file around read-modify-write updates so
 * two CLI invocations cannot overwrite each other's entries.
 */
export class Store {
  readonly home: string;
  readonly file: string;
  readonly lockFile: string;

  constructor(home: string) {
    this.home = home;
    this.file = join(home, 'timetrack.json');
    this.lockFile = join(home, 'timetrack.lock');
  }

  load(): Db {
    let raw: string;
    try {
      raw = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return emptyDb();
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(`${this.file} is not valid JSON (${(error as Error).message}). It was left untouched; fix or remove it.`);
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error(`${this.file} does not contain a timetrack database.`);
    }
    const entries = (parsed as { entries?: unknown }).entries;
    if (entries === undefined) return emptyDb();
    if (!Array.isArray(entries)) {
      throw new Error(`${this.file} is invalid: "entries" must be an array.`);
    }
    return { version: 1, entries: entries.map(assertEntry) };
  }

  save(db: Db): void {
    this.writeAtomic(`${JSON.stringify(db, null, 2)}\n`);
  }

  /** Locked read-modify-write. Nothing is saved if `mutate` throws. */
  update<T>(mutate: (db: Db) => T): T {
    const release = this.acquireLock();
    try {
      const db = this.load();
      const result = mutate(db);
      this.save(db);
      return result;
    } finally {
      release();
    }
  }

  private writeAtomic(contents: string): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = join(dirname(this.file), `.timetrack.${process.pid}.${randomUUID()}.tmp`);
    const fd = openSync(temp, 'w', 0o600);
    try {
      try {
        writeSync(fd, contents);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.file);
    } catch (error) {
      try {
        unlinkSync(temp);
      } catch {
        // The temp file may already be gone; nothing else to clean up.
      }
      throw error;
    }

    try {
      const dir = openSync(dirname(this.file), 'r');
      try {
        fsyncSync(dir);
      } finally {
        closeSync(dir);
      }
    } catch {
      // Directory fsync is not supported everywhere (notably Windows).
      // The rename above is still atomic.
    }
  }

  private acquireLock(): () => void {
    mkdirSync(this.home, { recursive: true });
    const deadline = Date.now() + LOCK_TIMEOUT_MS;

    for (;;) {
      try {
        const fd = openSync(this.lockFile, 'wx', 0o600);
        try {
          writeSync(fd, `${process.pid}\n`);
        } finally {
          closeSync(fd);
        }
        return () => {
          try {
            unlinkSync(this.lockFile);
          } catch {
            // Already released.
          }
        };
      } catch (error) {
        if ((error as { code?: string }).code !== 'EEXIST') throw error;

        try {
          const info = statSync(this.lockFile);
          if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
            unlinkSync(this.lockFile);
            continue;
          }
        } catch {
          // The lock disappeared between the failed open and the stat; retry.
        }

        if (Date.now() >= deadline) {
          throw new Error(
            `Timed out waiting for the data lock at ${this.lockFile}. Remove it if no timetrack process is running.`,
          );
        }
        sleepSync(LOCK_RETRY_MS);
      }
    }
  }
}
