/**
 * The activity log: one line per event, each signed together with the signature of the line before.
 * A changed, removed or inserted line is therefore found when the log is checked.
 */
import fs from 'fs';
import path from 'path';
import { Sealer } from '../store/seal';
import { writeFileAtomically } from '../utils/atomic-write';

export interface AuditEntry {
  at: string;
  /** Username, or "unknown" before signing in */
  actor: string;
  action: string;
  /** What it was done to, such as a review or the issue keys */
  target?: string;
  details?: string;
}

interface Line extends AuditEntry {
  number: number;
  previous: string;
  seal: string;
}

const MAX_TEXT = 300;
const shorten = (text?: string) => (text && text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
const content = ({ seal: _seal, ...rest }: Line) => JSON.stringify(rest);

export class AuditLog {
  private memory: string[] = [];

  /** Without a folder, the log is kept in memory only. */
  constructor(
    private sealer: Sealer,
    private folder?: string
  ) {}

  /** Throws when the entry cannot be written, so that nothing happens without a record. */
  add(entry: Omit<AuditEntry, 'at'>): void {
    // Read each time, because create-admin writes to the same log
    const lines = this.readLines();
    let last: Partial<Line> = {};
    try {
      last = JSON.parse(lines[lines.length - 1] || '{}');
    } catch {
      // Cut off by a crash. The check reports it
    }
    const line: Omit<Line, 'seal'> = {
      number: this.getNextNumber(lines.length),
      at: new Date().toISOString(),
      actor: entry.actor,
      action: entry.action,
      target: shorten(entry.target),
      details: shorten(entry.details),
      previous: last.seal || '',
    };
    const plain = JSON.parse(JSON.stringify(line));
    const text = JSON.stringify({ ...plain, seal: this.sealer.sign(JSON.stringify(plain)) });
    if (!this.folder) {
      this.memory.push(text);
      return;
    }
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const file = this.file();
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
    fs.appendFileSync(file, `${existing && !existing.endsWith('\n') ? '\n' : ''}${text}\n`, { mode: 0o600 });
    // Lets the check notice when lines are cut off at the end
    const count = String(line.number);
    writeFileAtomically(this.countFile(), JSON.stringify({ count, seal: this.sealer.sign(count) }), 0o600);
  }

  /** Newest first, with the first problem that was found. */
  read(limit: number): { entries: AuditEntry[]; total: number; problem?: string } {
    const lines = this.readLines();
    const parsed: AuditEntry[] = [];
    let problem: string | undefined;
    let previous = '';
    lines.forEach((text, index) => {
      try {
        const line = JSON.parse(text) as Line;
        const isValid = this.sealer.isValid(content(line), line.seal) && line.previous === previous && line.number === index + 1;
        if (!isValid) problem ??= `Entry ${index + 1} or the one before it was changed outside the app`;
        previous = line.seal;
        const { at, actor, action, target, details } = line;
        parsed.push({ at, actor, action, target, details });
      } catch {
        problem ??= `Entry ${index + 1} cannot be read`;
        previous = '';
      }
    });
    return { entries: parsed.slice(-limit).reverse(), total: lines.length, problem: problem || this.findMissing(lines.length) };
  }

  /** Missing entries leave a gap in the numbers, so the check keeps finding them after new entries. */
  private getNextNumber(total: number): number {
    if (!this.folder || !this.findMissing(total)) return total + 1;
    try {
      return Math.max(total + 1, Number(JSON.parse(fs.readFileSync(this.countFile(), 'utf-8')).count) || 0) + 1;
    } catch {
      return total + 2;
    }
  }

  private findMissing(total: number): string | undefined {
    if (!this.folder) return undefined;
    try {
      const { count, seal } = JSON.parse(fs.readFileSync(this.countFile(), 'utf-8'));
      if (!this.sealer.isValid(count, seal)) return 'The number of entries was changed outside the app';
      // A crash can leave the log one entry ahead, never behind
      return total < Number(count) ? `${Number(count) - total} entries are missing at the end` : undefined;
    } catch {
      return total > 0 ? 'The number of entries cannot be checked' : undefined;
    }
  }

  private file = () => path.join(this.folder!, 'activity.jsonl');
  private countFile = () => path.join(this.folder!, 'count.json');
  private readLines(): string[] {
    if (!this.folder) return this.memory;
    return fs.existsSync(this.file()) ? fs.readFileSync(this.file(), 'utf-8').split('\n').filter(Boolean) : [];
  }
}
