/** Keeps records on disk, one JSON file each. They are an audit trail, so none is ever removed. */
import fs from 'fs';
import path from 'path';
import { writeFileAtomically } from '../utils/atomic-write';
import { logger } from '../utils/logger';

interface StoredRecord {
  id: string;
  createdAt: string;
  history: unknown[];
}

const RECORD_FILE = /^[0-9a-f-]{36}\.json$/;

export class RecordStore<T extends StoredRecord> {
  private records?: Map<string, T>;

  /** Without a folder, records are kept in memory only. */
  constructor(private folder?: string) {}

  /** Throws when the record cannot be written, because a decision without a record must not take effect. */
  save(record: T): void {
    const records = this.load();
    if (this.folder) writeFileAtomically(path.join(this.folder, `${record.id}.json`), JSON.stringify(record, null, 1), 0o600);
    records.set(record.id, record);
  }

  get(id: string): T | undefined {
    return this.load().get(id);
  }

  /** Newest first */
  list(): T[] {
    return [...this.load().values()].reverse();
  }

  private load(): Map<string, T> {
    if (this.records) return this.records;
    const found: T[] = [];
    if (this.folder) {
      fs.mkdirSync(this.folder, { recursive: true });
      for (const name of fs.readdirSync(this.folder).filter((file) => RECORD_FILE.test(file))) {
        try {
          const record = JSON.parse(fs.readFileSync(path.join(this.folder, name), 'utf-8')) as T;
          if (!Array.isArray(record.history) || `${record.id}.json` !== name) throw new Error('unexpected content');
          found.push(record);
        } catch (error) {
          logger.error(`Record ${name} could not be read and was skipped`, error instanceof Error ? error.message : error);
        }
      }
    }
    found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return (this.records = new Map(found.map((record) => [record.id, record])));
  }
}
