/**
 * Says what kind of failure stopped a run. Only a locator failure may be healed: changing anything
 * else could make a test pass although the application is wrong.
 */
import { withoutCodeFrame } from '../agents/self-healing/error-parser';
import { RunReport } from './run-artifacts';

export type FailureCategory =
  /** An element to act on was not found, or more than one matched */
  | 'locator'
  /** An expected result was not met */
  | 'assertion'
  /** The application did not respond, returned a server error or blocked the action */
  | 'application'
  /** The test could not run as written */
  | 'script'
  | 'unknown';

export interface Failure {
  category: FailureCategory;
  message: string;
  canHeal: boolean;
}

const MAX_MESSAGE = 800;
const clean = (text: string) => withoutCodeFrame(text.replace(/\x1B\[[0-9;]*m/g, '')).replace(/^Error: /, '').trim();

export function classifyFailure(report: RunReport, fallbackErrors: string[] = []): Failure {
  const ran = report.specs.length > 0;
  const errors = [...report.errors, ...report.specs.flatMap((spec) => spec.errors)].map(clean).filter(Boolean);
  const all = errors.join('\n');
  // Playwright reports the timeout of the test first, and what it was waiting for second
  const main = errors.find((error) => !/^Test timeout/.test(error)) || errors[0] || fallbackErrors[0] || 'The run ended without an error message';
  const failure = (category: FailureCategory, message = main): Failure => ({
    category,
    message: message.replace(/\n\s+at .*/g, '').slice(0, MAX_MESSAGE).trim(),
    canHeal: category === 'locator',
  });

  if (!ran) return failure('script');
  if (/Test data is missing|^(Syntax|Reference|Type)Error:/m.test(all)) return failure('script');
  if ((report.httpStatus || 0) >= 500) return failure('application', `The application returned HTTP ${report.httpStatus}.\n${main}`);

  if (/\bexpect(\.\w+)?\(|AssertionError/.test(all)) {
    // The check never ran, but its locator is part of a business check, so a person has to correct it
    if (/strict mode violation/.test(all)) return { ...failure('locator'), canHeal: false };
    return failure('assertion');
  }
  if (/net::ERR_|page\.(goto|waitForURL|reload|goBack|waitForNavigation)\b|[Pp]age crashed|Target crashed/.test(all)) return failure('application');
  if (/strict mode violation/.test(all)) return failure('locator');
  if (/waiting for (locator|getBy|frameLocator)/.test(all)) {
    // The element is there, so another selector would only work around what the application does
    if (/element is not (enabled|editable)|intercepts pointer events/.test(all)) return failure('application');
    return failure('locator');
  }
  return failure('unknown');
}
