import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Clock } from '../src/types.ts';

/** Clock whose time only moves when a test moves it. */
export class FakeClock implements Clock {
  private current: Date;

  constructor(value: Date | string) {
    this.current = typeof value === 'string' ? new Date(value) : new Date(value.getTime());
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(value: Date | string): void {
    this.current = typeof value === 'string' ? new Date(value) : new Date(value.getTime());
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export interface TempHome {
  home: string;
  cleanup(): void;
}

export function makeTempHome(): TempHome {
  const home = mkdtempSync(join(tmpdir(), 'timetrack-test-'));
  return {
    home,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

export interface CapturedIO {
  out: string;
  err: string;
}

export function captureIO(): {
  io: { out(text: string): void; err(text: string): void };
  read(): CapturedIO;
} {
  let out = '';
  let err = '';
  return {
    io: {
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
    },
    read: () => ({ out, err }),
  };
}

/** Local wall-clock date, so tests do not depend on the machine timezone. */
export function localDate(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): Date {
  return new Date(year, month - 1, day, hour, minute, second, 0);
}
