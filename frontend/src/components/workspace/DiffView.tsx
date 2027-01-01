export interface DiffLine {
  type: 'same' | 'removed' | 'added';
  text: string;
  line: number;
}

const LINE = { same: 'text-gray-400', removed: 'bg-red-900/40 text-red-200', added: 'bg-green-900/40 text-green-200' };
const SIGN = { same: ' ', removed: '-', added: '+' };

/** Changed lines, one block per changed place. */
export const DiffView = ({ diff }: { diff: DiffLine[][] }) => (
  <div className="mt-1 max-h-80 overflow-auto rounded-xl border border-gray-700 bg-gray-900 font-mono text-xs">
    {diff.map((place, i) => (
      <div key={i} className={`w-max min-w-full py-2 ${i ? 'border-t border-gray-700' : ''}`}>
        {place.map(({ type, text, line }, j) => (
          <div key={j} className={`whitespace-pre px-3 ${LINE[type]}`}>
            {`${String(line).padStart(4)} ${SIGN[type]} ${text}`}
          </div>
        ))}
      </div>
    ))}
  </div>
);
