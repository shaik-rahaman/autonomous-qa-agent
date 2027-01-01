import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { formatDate, LINK, Status, TABLE } from '@/components/ui';
import { useExecution } from '@/hooks/useExecution';
import { useCan } from '@/hooks/useSession';
import { ReviewSummary, useReviews } from '@/hooks/useReviews';
import { REVIEW_STATUS, ReviewView, UNVERIFIED } from './ReviewView';

export const ReviewList = ({ reviews, onOpen }: { reviews: ReviewSummary[]; onOpen: (id: string) => void }) => (
  <div className="overflow-x-auto">
    <table className={TABLE}>
      <thead><tr><th>Script</th><th>Status</th><th>Locator change</th><th>Environment</th><th>Date</th></tr></thead>
      <tbody>
        {reviews.map((review) => (
          <tr key={review.id}>
            <td><button type="button" onClick={() => onOpen(review.id)} className={`${LINK} break-words text-left`}>{review.issueKey || review.fileName}</button></td>
            <td><Status {...REVIEW_STATUS[review.status]} />{review.unverified && <p className="text-xs text-yellow-400">{UNVERIFIED.replace(' · ', '')}</p>}</td>
            <td className="min-w-60 break-all text-xs"><code>{review.originalSelector}</code> → <code>{review.newSelector}</code></td>
            <td>{review.environment || '–'}</td>
            <td className="whitespace-nowrap">{formatDate(review.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/** Shows the review that is open, on every page. */
export const ReviewDialog = () => {
  const { current, isDeciding, error, load, open, close, decide } = useReviews();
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
      <dialog
        ref={dialog}
        onClose={close}
        aria-labelledby="review-title"
        className="w-full max-w-4xl rounded-2xl border border-gray-700 bg-gray-800 p-0 backdrop:bg-black/60"
      >
        {current && <ReviewView key={current.id} review={current} canDecide={canDecide} isDeciding={isDeciding} error={error} onDecide={handleDecision} onClose={close} />}
      </dialog>
  );
};
