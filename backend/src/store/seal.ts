/** Signs records on disk, so that a record edited outside the app is recognised and not trusted. */
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import fs from 'fs';
import path from 'path';

/** Set while reading, never written: the record was changed, or was not written by this app. */
export interface Verifiable {
  unverified?: true;
}

/** Reads the signing key, and creates it on first use. */
export function loadKey(folder: string): Buffer {
  const file = path.join(folder, 'record.key');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const key = Buffer.from(fs.readFileSync(file, 'utf-8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`${file} is damaged. Restore it from a backup`);
  return key;
}

export class Sealer {
  /** @param kind keeps a record of one kind from being passed off as another */
  constructor(
    private key: Buffer,
    private kind: string
  ) {}

  sign(text: string): string {
    return createHmac('sha256', this.key).update(`${this.kind}\n${text}`).digest('hex');
  }

  isValid(text: string, seal: unknown): boolean {
    const expected = Buffer.from(this.sign(text));
    const given = Buffer.from(typeof seal === 'string' ? seal : '');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}

type Replacer = (key: string, value: unknown) => unknown;

/** An unverified record is written without a seal, so saving it again never makes it trusted. */
export function toFile(record: Verifiable, sealer?: Sealer, replacer: Replacer = (_key, value) => value): string {
  const { unverified, ...content } = record;
  const plain = JSON.parse(JSON.stringify(content, replacer));
  return JSON.stringify(sealer && !unverified ? { ...plain, seal: sealer.sign(JSON.stringify(plain)) } : plain, null, 1);
}

export function fromFile<T extends object>(text: string, sealer?: Sealer): T & Verifiable {
  const { seal, unverified: _claimed, ...record } = JSON.parse(text);
  if (sealer && !sealer.isValid(JSON.stringify(record), seal)) record.unverified = true;
  return record;
}
