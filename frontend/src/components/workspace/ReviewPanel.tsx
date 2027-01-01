import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { useExecution } from '@/hooks/useExecution';
import { useCan } from '@/hooks/useSession';
import { ReviewSummary, useReviews } from '@/hooks/useReviews';
import { REVIEW_STATUS, ReviewView, UNVERIFIED } from './ReviewView';

const ReviewList = ({ reviews, onOpen }: { reviews: ReviewSummary[]; onOpen: (id: string) => void }) => (
  <ul className="max-h-64 overflow-y-auto divide-y divide-gray-700">
    {reviews.map((review) => (
      <li key={review.id}>
        <button onClick={() => onOpen(review.id)} className="w-full py-2 text-left hover:bg-gray-700/50">
          <span className="block font-bold text-blue-400 break-words">{review.issueKey || review.fileName}</span>
          <span className="block text-xs text-gray-400">
            <span className={REVIEW_STATUS[review.status].color}>{REVIEW_STATUS[review.status].label}</span>
            {' · '}
            {[review.environment, new Date(review.createdAt).toLocaleString()].filter(Boolean).join(' · ')}
            {review.unverified && UNVERIFIED}
          </span>
        </button>
      </li>
    ))}
  </ul>
);

/** Healed scripts that wait for a person, and the decisions so far. */
export const ReviewPanel = () => {
  const { pending, decided, current, isDeciding, error, load, open, close, decide } = useReviews();
  const { job, refresh } = useExecution();
  const canDecide = useCan('review');
  const dialog = useRef<HTMLDialogElement>(null);

  // A finished run may have added reviews
  const healed = job?.items.filter((item) => item.reviewId).length;
  useEffect(() => void load(), [load, job?.id, healed]);

  useEffect(() => {
    if (current && !dialog.current?.open) dialog.current?.showModal();
    if (!current) dialog.current?.close();
  }, [current]);

  const handleDecision = async (decision: 'approve' | 'reject', comment: string) => {
    if (!(await decide(decision, comment))) return;
    toast.success(decision === 'approve' ? 'Approved. The saved script was replaced' : 'Rejected. The saved script was not changed');
    await refresh();
  };

  return (
    <>
      {(pending.length > 0 || decided.length > 0 || error) && (
        <div className="flex flex-col gap-2 border-t border-gray-700 pt-4 text-sm text-gray-300">
          {pending.length > 0 && (
            <>
              <h3 className="font-bold text-white">Healed scripts to review ({pending.length})</h3>
              <ReviewList reviews={pending} onOpen={open} />
            </>
          )}
          {decided.length > 0 && (
            <details>
              <summary className="cursor-pointer font-bold text-white">Past reviews</summary>
              <ReviewList reviews={decided} onOpen={open} />
            </details>
          )}
          {error && !current && <p role="alert" className="text-red-300 break-words">{error}</p>}
        </div>
      )}

      <dialog
        ref={dialog}
        onClose={close}
        aria-labelledby="review-title"
        className="w-full max-w-4xl rounded-2xl border border-gray-700 bg-gray-800 p-0 backdrop:bg-black/60"
      >
        {current && <ReviewView key={current.id} review={current} canDecide={canDecide} isDeciding={isDeciding} error={error} onDecide={handleDecision} onClose={close} />}
      </dialog>
    </>
  );
};
