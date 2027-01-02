import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ReviewDetails } from '@/hooks/useReviews';
import { ReviewView } from './ReviewView';

const base: ReviewDetails = {
  id: 'r1', status: 'pending', createdAt: '2027-01-01T10:00:00Z', fileName: 'GEN-1.spec.ts', issueKey: 'GEN-1', failure: 'not found',
  originalSelector: '#a', newSelector: '#b', history: [{ at: '2027-01-01T10:00:00Z', actor: 'system', action: 'created' }],
  diff: [[{ type: 'removed', text: 'click #a', line: 7 }, { type: 'added', text: 'click #b', line: 7 }]],
};
const render = (changes: Partial<ReviewDetails> = {}) =>
  renderToStaticMarkup(<ReviewView canDecide review={{ ...base, ...changes }} isDeciding={false} error={null} onDecide={() => {}} onClose={() => {}} />);
const button = (html: string, text: string) => html.match(new RegExp(`<button[^>]*>${text}</button>`))?.[0];

it('shows the change and offers a decision, with rejection only after a reason', () => {
  const html = render();
  expect(html).toContain('   7 - click #a');
  expect(html).toContain('   7 + click #b');
  expect(html).toContain('Awaiting review');
  expect(button(html, 'Approve and replace script')).not.toContain('disabled=""');
  expect(button(html, 'Reject')).toContain('disabled=""');
});

it('does not offer approval when the saved script was changed since', () => {
  const html = render({ obstacle: 'GEN-1.spec.ts was changed' });
  expect(html).toContain('GEN-1.spec.ts was changed');
  expect(button(html, 'Approve and replace script')).toContain('disabled=""');
});

it('shows who decided and the backup, and offers no second decision', () => {
  const html = render({
    status: 'approved',
    history: [...base.history, { at: '2027-01-01T11:00:00Z', actor: 'local', action: 'approved', comment: 'same field' }, { at: '2027-01-01T11:00:00Z', actor: 'system', action: 'applied', backup: 'GEN-1.spec.ts.x.bak' }],
  });
  expect(html).toContain('Local user');
  expect(html).toContain('same field');
  expect(html).toContain('GEN-1.spec.ts.x.bak');
  expect(button(html, 'Approve and replace script')).toBeUndefined();
  expect(button(html, 'Reject')).toBeUndefined();
});
