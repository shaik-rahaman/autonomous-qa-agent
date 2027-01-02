import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Preview, PreviewItem, Publication } from '@/hooks/useGitHub';
import { AccessCheck, PublicationEntry, Publications } from './PullRequestPanel';
import { PullRequestView } from './PullRequestView';

const good: PreviewItem = {
  issueKey: 'GEN-1', summary: 'Log in', outcome: 'passed-approved',
  evidence: { environment: 'STAGE', runId: 'r', playwright: { passed: 1, failed: 1 } },
  files: [{ path: 'x/GEN-1.spec.ts', change: 'changed', secrets: [], diff: [[{ type: 'removed', text: 'old', line: 3 }, { type: 'added', text: 'new', line: 3 }]] }],
};
const bad: PreviewItem = { issueKey: 'GEN-2', outcome: 'passed-rejected', problem: 'Passed – Rejected. Only an approved healing can be published', files: [{ path: 'x/GEN-2.spec.ts', change: 'added', secrets: [{ line: 7, kind: 'a password' }] }] };
const base: Preview = { id: 'p1', repository: 'o/r', baseBranch: 'main', branch: 'feature/qa-GEN-1-abc', title: 'Test for GEN-1', body: 'the body', items: [good, bad] };
const render = (changes: Partial<Preview> = {}) =>
  renderToStaticMarkup(<PullRequestView preview={{ ...base, ...changes }} excluded={[]} isLoading={false} isPublishing={false} error={null} onToggle={() => {}} onPublish={() => {}} onClose={() => {}} />);

it('shows the exact changes, the text, and each review outcome apart from the raw count', () => {
  const html = render();
  for (const text of ['   3 - old', '   3 + new', 'feature/qa-GEN-1-abc', 'the body', 'Passed – Approved']) expect(html).toContain(text);
  expect(html).toContain('raw count: 1 passed, 1 failed');
});

it('says why a test is not included, and where a credential is', () => {
  const html = render();
  expect(html).toContain('Not included: Passed – Rejected. Only an approved healing can be published');
  expect(html).toContain('Line 7: a password');
});

it('cannot be published before it is confirmed', () => {
  expect(render()).toMatch(/<button disabled=""[^>]*>Create pull request with 1 test<\/button>/);
});

it('offers no publishing when nothing is allowed or a pull request is in the way', () => {
  expect(render({ id: undefined, items: [bad] })).toContain('None of these tests can be published yet');
  const html = render({ problem: 'Pull request #4 already contains exactly these changes', existing: { number: 4, url: 'https://github.test/4' } });
  expect(html).toContain('href="https://github.test/4"');
  expect(html).not.toContain('Create pull request');
});

it('lists the history of a pull request', () => {
  const publication: Publication = {
    id: 'a', createdAt: 'x', status: 'created', branch: 'feature/qa-x', title: 'T', commit: 'abcdef1234', pullRequest: { number: 9, url: 'https://github.test/9' },
    tests: [{ issueKey: 'GEN-1', files: [{ path: 'x/GEN-1.spec.ts' }], evidence: { outcome: 'passed-approved' } }],
    history: [{ at: '2027-01-01T10:00:00Z', actor: 'local', action: 'confirmed' }, { at: '2027-01-01T10:00:01Z', actor: 'system', action: 'pull-request-created', comment: '#9' }],
  };
  const html = renderToStaticMarkup(<PublicationEntry publication={publication} />);
  for (const text of ['https://github.test/9', 'abcdef1', 'GEN-1: Passed – Approved · GEN-1.spec.ts', 'Local user', 'Pull request created']) expect(html).toContain(text);
});

it('says whether the token works, and what only GitHub can show', () => {
  const show = (access: { isReady: boolean; problem?: string } | null) => renderToStaticMarkup(<AccessCheck repository="o/r" access={access} isChecking={false} onCheck={() => undefined} />);
  expect(show(null)).toContain('Check GitHub access');
  expect(show({ isReady: true })).toContain('check there that only this one is selected');
  expect(show({ isReady: false, problem: 'The token needs read and write access to Contents' })).toContain('access to Contents');
});

it('keeps merged and closed pull requests apart from those that wait', () => {
  const entry = (number: number, state?: 'open' | 'merged' | 'closed') => ({ id: `${number}`, createdAt: 'x', status: 'created', branch: 'b', title: `T${number}`, pullRequest: { number, url: 'u', state }, tests: [], history: [] }) as Publication;
  const html = renderToStaticMarkup(<Publications publications={[entry(1, 'merged'), entry(2), entry(3, 'closed')]} />);
  expect(html).toMatch(/T2<.*Open<.*Finished \(2\).*T1<.*Merged<.*T3<.*Closed without merging</s);
  expect(renderToStaticMarkup(<Publications publications={[entry(1, 'merged')]} />)).toContain('No pull request is waiting to be merged');
});
