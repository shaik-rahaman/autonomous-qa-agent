import { Evidence } from '../evidence';
import { buildBody, buildCommitMessage, buildTitle, PublishedTest } from '../pull-request-text';

const entry = (issueKey: string, summary: string, evidence: Partial<Evidence> = {}): PublishedTest => ({
  issueKey, summary, files: [{ path: `x/${issueKey}.spec.ts`, change: 'added' }],
  evidence: { outcome: 'passed', scriptHash: 'a'.repeat(64), environment: 'UAT', runId: `exec-${issueKey}`, playwright: { passed: 1, failed: 0 }, ...evidence },
});

it('traces every test to Jira, its run and its version, and keeps approvals apart from the raw count', () => {
  const healed = entry('GEN-2', 'Healed', { outcome: 'passed-approved', playwright: { passed: 1, failed: 1 }, review: { id: 'r', approvedAt: '2027-01-02T10:00:00Z', actor: 'rita', comment: 'private note', failedRunId: 'exec-old', healedRunId: 'exec-GEN-2' } });
  const body = buildBody([entry('GEN-1', 'Plain'), healed], 'paul');
  expect(body).toContain(`| GEN-1 | Plain | UAT | Passed | \`exec-GEN-1\` | \`${'a'.repeat(12)}\` |`);
  const section = (title: string) => body.split('## ').find((part) => part.startsWith(title))!;
  expect(body).toContain('paul checked these exact files');
  expect(section('Execution results')).toContain('2 passed, 1 failed');
  expect(section('Execution results')).not.toContain('Approved');
  expect(section('Healing activity')).toContain('| GEN-2 | `exec-old` | `exec-GEN-2` |');
  expect(section('Human review')).toContain('| GEN-2 | Approved | rita | 2027-01-02 |');
  expect(section('Human review')).not.toContain('GEN-1');
  expect(body).not.toContain('private note');
  expect(buildCommitMessage([healed])).toContain('GEN-2: Passed – Approved (run exec-GEN-2)');
});

it('shows Jira titles as plain text', () => {
  const nasty = 'Ask @octocat | fixes #1 [x](https://evil.test) <img src=x>\n## Heading';
  const row = buildBody([entry('GEN-1', nasty)], 'paul').split('\n').find((line) => line.startsWith('| GEN-1'))!;
  expect(row).not.toMatch(/@octocat|[^\\]#1|\]\(|[^\\]<img/);
  expect(row.match(/[^\\]\|/g)).toHaveLength(6);
  expect(buildTitle([entry('GEN-1', nasty)])).not.toMatch(/@octocat|\n/);
});

it('keeps titles short', () => {
  expect(buildTitle([entry('GEN-1', 'x'.repeat(500))]).length).toBeLessThanOrEqual(120);
  expect(buildTitle(Array.from({ length: 8 }, (_, i) => entry(`GEN-${i}`, '')))).toBe('Tests for GEN-0, GEN-1, GEN-2, GEN-3, GEN-4 and 3 more');
});

it('says plainly when nothing was healed', () => {
  const body = buildBody([entry('GEN-1', 'Plain')], 'paul');
  expect(body).toContain('None. No script in this pull request was healed.');
  expect(body).toContain('Not needed, because nothing was healed.');
  expect(body).not.toMatch(/Approved|before a healing/);
});
