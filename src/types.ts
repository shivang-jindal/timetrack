export interface Entry {
  /** Short hex id, unique within the database. */
  id: string;
  task: string;
  project: string | null;
  tags: string[];
  /** ISO 8601 timestamp. */
  start: string;
  /** ISO 8601 timestamp, or null while the entry is running. */
  end: string | null;
}

export interface Db {
  version: 1;
  entries: Entry[];
}

export interface Clock {
  now(): Date;
}
