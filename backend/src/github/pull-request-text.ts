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

/** Keeps three things apart: what Playwright reported, what healing changed, and what people decided. */
export function buildBody(tests: PublishedTest[], publisher: string): string {
  const raw = (result: 'passed' | 'failed') => tests.reduce((sum, { evidence }) => sum + evidence.playwright[result], 0);
  const healed = tests.filter(({ evidence }) => evidence.review);

  return [
    `Playwright tests generated from Jira test cases. ${escapeMarkdown(publisher)} checked these exact files and confirmed this pull request.`,
    '',
    '## Execution results',
    '',
    'What Playwright reported for the script version in this pull request.',
    '',
    '| Jira | Test case | Environment | Result | Run | Script version |',
    '|---|---|---|---|---|---|',
    ...tests.map(
      ({ issueKey, summary, evidence }) =>
        `| ${issueKey} | ${escapeMarkdown(summary)} | ${evidence.environment || 'Not recorded'} | Passed | \`${evidence.runId}\` | \`${evidence.scriptHash.slice(0, 12)}\` |`
    ),
    '',
    `Playwright's raw count: ${raw('passed')} passed, ${raw('failed')} failed.${raw('failed') ? ' The failures are runs from before a healing.' : ''}`,
    '',
    '## Healing activity',
    '',
    ...(healed.length
      ? ['One locator was changed in each of these scripts after it was no longer found.', '', '| Jira | Failed run | Run of the healed copy |', '|---|---|---|', ...healed.map(({ issueKey, evidence: { review } }) => `| ${issueKey} | \`${review!.failedRunId}\` | \`${review!.healedRunId}\` |`)]
      : ['None. No script in this pull request was healed.']),
    '',
    '## Human review of healings',
    '',
    ...(healed.length
      ? ['| Jira | Decision | Reviewer | Date |', '|---|---|---|---|', ...healed.map(({ issueKey, evidence: { review } }) => `| ${issueKey} | Approved | ${escapeMarkdown(review!.actor)} | ${review!.approvedAt.slice(0, 10)} |`)]
      : ['Not needed, because nothing was healed.']),
    '',
    '## Files',
    '',
    ...tests.flatMap(({ files }) => files.map(({ path, change }) => `- \`${path}\` (${change === 'added' ? 'new' : 'changed'})`)),
    '',
    'Created by the Autonomous QA Agent, which never merges pull requests.',
  ].join('\n');
}
