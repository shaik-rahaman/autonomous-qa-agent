/** Writes the commit message and the pull request. Everything here becomes public with the repository. */
import { getOutcomeLabel } from '../review/outcome';
import { Evidence } from './evidence';

export interface PublishedTest {
  issueKey: string;
  summary: string;
  files: { path: string; change: 'added' | 'changed' }[];
  evidence: Evidence;
}

const MAX_TITLE = 120;

/** Jira text as plain text in Markdown, without mentions, references to issues or links. */
function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_{}[\]()<>|#~!]/g, '\\$&')
    .replace(/@/g, '@\u200b')
    .replace(/:\/\//g, ':\u200b//');
}

const shorten = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text);
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/@/g, '@\u200b').trim();

function listKeys(tests: PublishedTest[]): string {
  const keys = tests.map(({ issueKey }) => issueKey);
  return keys.length > 5 ? `${keys.slice(0, 5).join(', ')} and ${keys.length - 5} more` : keys.join(', ');
}

export function buildTitle(tests: PublishedTest[]): string {
  if (tests.length === 1) return shorten(`Test for ${tests[0].issueKey}: ${plain(tests[0].summary)}`, MAX_TITLE);
  return `Tests for ${listKeys(tests)}`;
}

export function buildCommitMessage(tests: PublishedTest[]): string {
  const lines = tests.map(({ issueKey, evidence }) => `${issueKey}: ${getOutcomeLabel(evidence.outcome)} (run ${evidence.runId})`);
  return [buildTitle(tests), '', ...lines].join('\n');
}

export function buildBody(tests: PublishedTest[]): string {
  const count = (outcome: Evidence['outcome']) => tests.filter(({ evidence }) => evidence.outcome === outcome).length;
  const raw = (result: 'passed' | 'failed') => tests.reduce((sum, { evidence }) => sum + evidence.playwright[result], 0);
  const healed = tests.filter(({ evidence }) => evidence.review);

  return [
    'Playwright tests generated from Jira test cases. A person checked these exact files before this pull request was created.',
    '',
    '## Tests',
    '',
    '| Jira | Test case | Outcome | Environment | Run | Script version |',
    '|---|---|---|---|---|---|',
    ...tests.map(
      ({ issueKey, summary, evidence }) =>
        `| ${issueKey} | ${escapeMarkdown(summary)} | ${getOutcomeLabel(evidence.outcome)} | ${evidence.environment || 'Not recorded'} | \`${evidence.runId}\` | \`${evidence.scriptHash.slice(0, 12)}\` |`
    ),
    '',
    '## Review outcomes',
    '',
    `- **Passed without healing:** ${count('passed')}`,
    `- **Passed – Approved:** ${count('passed-approved')} (a person approved the healed locator)`,
    ...(healed.length ? ['', ...healed.map(({ issueKey, evidence: { review } }) => `- ${issueKey}: healing approved by ${review!.actor === 'local' ? 'the local user' : escapeMarkdown(review!.actor)} on ${review!.approvedAt.slice(0, 10)}`)] : []),
    '',
    "## Playwright's raw result",
    '',
    `${raw('passed')} passed, ${raw('failed')} failed. This counts runs, including the failed run before a healing. It does not show whether a healing was approved.`,
    '',
    '## Files',
    '',
    ...tests.flatMap(({ files }) => files.map(({ path, change }) => `- \`${path}\` (${change === 'added' ? 'new' : 'changed'})`)),
    '',
    'Created by the Autonomous QA Agent, which never merges pull requests.',
  ].join('\n');
}
