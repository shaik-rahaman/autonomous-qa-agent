export interface TestStep {
  kind: 'action' | 'expected';
  text: string;
}

export interface TestCaseContent {
  /** Actions and expected results in Jira's order, with Jira's wording */
  steps: TestStep[];
  /** Everything else in the issue, such as preconditions and test data */
  notes: string;
}

const LIST_ITEM = /^(?:(\d+)[.)]|[-*+•])\s+(.+)$/;
const EXPECTED = /^expected(?:\s+(?:results?|outcomes?|behaviou?r))?\s*:\s*(.*)$/i;
const STEPS = /^(?:test\s+)?steps(?:\s+to\s+\w+)?\s*:?$/i;
const HEADING = /^[A-Za-z][\w /-]{0,40}:$/;

/**
 * Reads the listed steps and expected results without rewording, merging or dropping any.
 * JiraParser tidies text for a person to edit; this is for generating without review of each step.
 */
export function readTestSteps(content: string): TestCaseContent {
  const steps: TestStep[] = [];
  const notes: string[] = [];
  let section: 'steps' | 'expected' | 'notes' = 'steps';
  let lastItem: TestStep | undefined;

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    const item = line.match(LIST_ITEM);
    const text = item ? item[2].trim() : line;
    const expected = text.match(EXPECTED);

    if (expected) {
      lastItem = undefined;
      if (expected[1]) steps.push((lastItem = { kind: 'expected', text: expected[1].trim() }));
      else section = 'expected';
    } else if (!item && STEPS.test(line)) {
      section = 'steps';
      lastItem = undefined;
    } else if (!item && HEADING.test(line)) {
      section = 'notes';
      notes.push(line);
      lastItem = undefined;
    } else if (lastItem && /^\s/.test(raw) && !item) {
      // adfToText indents the further lines of a list item
      lastItem.text += ` ${line}`;
    } else if (section === 'expected') {
      // "2. ..." after one action continues the actions, as in "1. Do / Expected: / Result / 2. Do"
      const actions = steps.filter((step) => step.kind === 'action').length;
      const continuesActions = actions > 0 && Number(item?.[1]) === actions + 1;
      if (continuesActions) section = 'steps';
      steps.push((lastItem = { kind: continuesActions ? 'action' : 'expected', text }));
    } else if (section === 'steps' && item) {
      steps.push((lastItem = { kind: 'action', text }));
    } else {
      notes.push(line);
      lastItem = undefined;
    }
  }

  return { steps, notes: notes.join('\n') };
}

/** Steps that must check something, not only act. */
export function isCheck(step: TestStep): boolean {
  return step.kind === 'expected' || /^(verify|check that|confirm that|ensure|assert|validate)\b/i.test(step.text);
}
