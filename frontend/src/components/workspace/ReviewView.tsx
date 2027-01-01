import { useState } from 'react';
import { ReviewDetails, ReviewEvent, ReviewStatus } from '@/hooks/useReviews';

export const REVIEW_STATUS: Record<ReviewStatus, { label: string; color: string }> = {
  pending: { label: 'Waiting for review', color: 'text-yellow-400' },
  approved: { label: 'Healing approved', color: 'text-green-400' },
  rejected: { label: 'Healing rejected', color: 'text-red-400' },
  superseded: { label: 'Replaced by a newer run', color: 'text-gray-400' },
};

const ACTION: Record<ReviewEvent['action'], string> = {
  created: 'Put up for review',
  approved: 'Approved',
  applied: 'Saved script replaced',
  'not-applied': 'Saved script not replaced',
  rejected: 'Rejected',
  superseded: 'Replaced by a newer run',
};

const ACTOR: Record<string, string> = { local: 'Local user', system: 'System' };
const LINE = { same: 'text-gray-400', removed: 'bg-red-900/40 text-red-200', added: 'bg-green-900/40 text-green-200' };
const SIGN = { same: ' ', removed: '-', added: '+' };

interface ReviewViewProps {
  review: ReviewDetails;
  isDeciding: boolean;
  error: string | null;
  onDecide: (decision: 'approve' | 'reject', comment: string) => void;
  onClose: () => void;
}

export const ReviewView = ({ review, isDeciding, error, onDecide, onClose }: ReviewViewProps) => {
  const [comment, setComment] = useState('');
  const isPending = review.status === 'pending';
  const reports = [
    { label: 'Report of the failed run', url: review.originalReportUrl },
    { label: 'Report of the healed run', url: review.healedReportUrl },
  ].filter((report) => report.url);

  return (
    <div className="flex flex-col gap-4 p-6 text-sm text-gray-200">
      <div className="flex items-start gap-4">
        <div className="min-w-0">
          <h2 id="review-title" className="text-lg font-bold text-white break-words">
            Healed script: {review.issueKey || review.fileName}
          </h2>
          <p className="text-gray-400">
            {[review.fileName, review.environment, new Date(review.createdAt).toLocaleString()].filter(Boolean).join(' · ')}
          </p>
          <p className={`font-bold ${REVIEW_STATUS[review.status].color}`}>{REVIEW_STATUS[review.status].label}</p>
        </div>
        <button onClick={onClose} className="ml-auto font-bold text-gray-300 underline">Close</button>
      </div>

      <section>
        <h3 className="font-bold text-white">Why the saved script failed</h3>
        <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words text-xs text-red-300">{review.failure}</pre>
        {reports.map(({ label, url }) => (
          <a key={label} href={url} target="_blank" rel="noreferrer" className="mr-4 text-xs font-bold text-blue-400 underline">{label}</a>
        ))}
      </section>

      <section>
        <h3 className="font-bold text-white">Change to the saved script</h3>
        <div className="mt-1 max-h-80 overflow-auto rounded-xl border border-gray-700 bg-gray-900 font-mono text-xs">
          {review.diff.map((place, i) => (
            <div key={i} className={`w-max min-w-full py-2 ${i ? 'border-t border-gray-700' : ''}`}>
              {place.map(({ type, text, line }, j) => (
                <div key={j} className={`whitespace-pre px-3 ${LINE[type]}`}>
                  {`${String(line).padStart(4)} ${SIGN[type]} ${text}`}
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-red-700 bg-red-900/30 p-3 text-red-300 break-words">{error}</p>}

      {isPending && (
        <section className="flex flex-col gap-3">
          <p className="text-gray-300">
            Check in the healed run’s report that <code>{review.newSelector}</code> is the element this step means. Approving replaces the
            saved script and keeps the old one as a backup. Rejecting changes nothing.
          </p>
          {review.obstacle && <p className="text-yellow-400">This cannot be approved: {review.obstacle}.</p>}
          <label className="flex flex-col gap-1.5 font-bold text-white">
            Comment
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Needed to reject, optional to approve"
              className="w-full rounded-xl border border-gray-700 bg-gray-900 px-3 py-2 font-normal text-gray-200 placeholder-gray-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </label>
          <div className="flex gap-3">
            <button
              onClick={() => onDecide('approve', comment)}
              disabled={isDeciding || !!review.obstacle}
              className="rounded-xl bg-green-700 px-4 py-2.5 font-bold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400"
            >
              Approve and replace script
            </button>
            <button
              onClick={() => onDecide('reject', comment)}
              disabled={isDeciding || !comment.trim()}
              className="rounded-xl bg-red-800 px-4 py-2.5 font-bold text-white hover:bg-red-900 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400"
            >
              Reject
            </button>
          </div>
        </section>
      )}

      <section>
        <h3 className="font-bold text-white">Audit trail</h3>
        <ol className="mt-1 flex flex-col gap-1.5 text-xs text-gray-300">
          {review.history.map((entry, i) => (
            <li key={i} className="break-words">
              <span className="text-gray-400">{new Date(entry.at).toLocaleString()}</span> · {ACTOR[entry.actor] || entry.actor} ·{' '}
              <span className="font-bold">{ACTION[entry.action]}</span>
              {entry.comment && <>: {entry.comment}</>}
              {entry.backup && <span className="block text-gray-400">Backup: {entry.backup}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
};
