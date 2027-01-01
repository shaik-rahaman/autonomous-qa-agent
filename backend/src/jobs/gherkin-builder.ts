import { isCheck, TestStep } from '../jira/test-steps';

/** Writes the steps as Gherkin with Jira's exact wording, so nothing can be lost or reworded. */
export function buildGherkin(key: string, summary: string, steps: TestStep[]): string {
  const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
  let previous = '';
  const lines = steps.map((step, index) => {
    const phase = isCheck(step) ? 'Then' : index === 0 ? 'Given' : 'When';
    const keyword = phase === previous ? 'And' : phase;
    previous = phase;
    return `    ${keyword} ${oneLine(step.text)}`;
  });
  return [`@${key}`, `Feature: ${oneLine(summary)}`, '', `  Scenario: ${key} ${oneLine(summary)}`, ...lines].join('\n');
}
