/** Keeps records on disk, one JSON file each. They are an audit trail, so none is ever removed. */
import fs from 'fs';
import path from 'path';
import { writeFileAtomically } from '../utils/atomic-write';
import { logger } from '../utils/logger';
import { fromFile, Sealer, toFile, Verifiable } from './seal';

interface StoredRecord extends Verifiable {
  id: string;
  createdAt: string;
  history: unknown[];
}

const RECORD_FILE = /^[0-9a-f-]{36}\.json$/;

export class RecordStore<T extends StoredRecord> {
  private records?: Map<string, T>;

  /** Without a folder, records are kept in memory only. With a sealer, records changed outside the app are marked as unverified. */
  constructor(
    private folder?: string,
    private sealer?: Sealer
  ) {}

  /** Throws when the record cannot be written, because a decision without a record must not take effect. */
  save(record: T): void {
    const records = this.load();
    if (record.unverified) throw new Error('This record was changed outside the app, so it cannot be used');
    if (this.folder) writeFileAtomically(path.join(this.folder, `${record.id}.json`), toFile(record, this.sealer), 0o600);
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
          const record = fromFile<T>(fs.readFileSync(path.join(this.folder, name), 'utf-8'), this.sealer);
          if (!Array.isArray(record.history) || `${record.id}.json` !== name) throw new Error('unexpected content');
          if (record.unverified) logger.warn(`Record ${name} was changed outside the app and is not trusted`);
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
