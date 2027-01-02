import type { ExecutionItem } from '@/hooks/useExecution';

export interface ComparedScript {
  key: string;
  summary?: string;
  before?: ExecutionItem;
  after?: ExecutionItem;
  change: 'Now passes' | 'Now fails' | 'Different result' | 'Same result' | 'Only in this run' | 'Only in the other run';
}

const idOf = ({ source, key }: ExecutionItem) => `${source || ''} ${key}`;

/** Script by script. A healed pass differs from a plain one, because the saved script failed. */
export function compareRuns(before: ExecutionItem[], after: ExecutionItem[]): ComparedScript[] {
  const ids = [...new Set([...after, ...before].map(idOf))];
  return ids.map((id) => {
    const [a, b] = [before, after].map((items) => items.find((item) => idOf(item) === id));
    const change = !a ? 'Only in this run' : !b ? 'Only in the other run' : a.outcome === b.outcome ? 'Same result' : b.outcome === 'passed' ? 'Now passes' : b.status === 'failed' ? 'Now fails' : 'Different result';
    return { key: (b || a)!.key, summary: (b || a)!.summary, before: a, after: b, change };
  });
}
