import { readTestSteps } from '../test-steps';

const read = (content: string) => readTestSteps(content).steps.map((step) => `${step.kind}: ${step.text}`);

it('keeps every step and the expected result with their wording and order', () => {
  const content = 'Validate the login.\nSteps:\n1. Open the login page\n2. Enter valid username\n3. Click Login\nExpected Result:\nDashboard should load. No error is shown.';
  expect(read(content)).toEqual([
    'action: Open the login page',
    'action: Enter valid username',
    'action: Click Login',
    'expected: Dashboard should load. No error is shown.',
  ]);
  expect(readTestSteps(content).notes).toBe('Validate the login.');
});

it('keeps repeated, long and unusual steps', () => {
  const long = `Enter ${'x'.repeat(300)}`;
  expect(read(`1. Click Next\n2. ${long}\n3. Click Next\n4. Test the link\n5. Email field: enter a@b.c`)).toEqual([
    'action: Click Next', `action: ${long}`, 'action: Click Next', 'action: Test the link', 'action: Email field: enter a@b.c',
  ]);
});

it('keeps an expected result with the step it follows', () => {
  expect(read('1. Save\nExpected Result: Saved\n2. Delete\nExpected:\n- Gone\n- Count is 0')).toEqual([
    'action: Save', 'expected: Saved', 'action: Delete', 'expected: Gone', 'expected: Count is 0',
  ]);
  expect(read('1. Save\nExpected:\nSaved\n2. Delete')).toEqual(['action: Save', 'expected: Saved', 'action: Delete']);
});

it('keeps a step that spans lines, and does not treat preconditions as steps', () => {
  const content = 'Preconditions:\n- User exists\nTest Data: user = bob\nSteps\n- Open the page\n  - in a new tab\n  as bob';
  expect(read(content)).toEqual(['action: Open the page', 'action: in a new tab as bob']);
  expect(readTestSteps(content).notes).toContain('User exists');
  expect(readTestSteps(content).notes).toContain('user = bob');
});

it('finds no steps in a user story', () => {
  expect(read('As a nurse, I want to see my patients so that I can plan my day.')).toEqual([]);
});

it('reads numbered steps that were written in one paragraph', () => {
  const texts = (content: string) => readTestSteps(content).steps.map(({ text }) => text);
  expect(texts('1. Open the page 2. Enter 12. May 3. Click Save')).toEqual(['Open the page', 'Enter 12. May', 'Click Save']);
  expect(texts('1. Choose option 2. Then save')).toEqual(['Choose option 2. Then save']);
  expect(texts('1. Compare 1. and 2. and 3. entries\n2. Save')).toEqual(['Compare 1. and 2. and 3. entries', 'Save']);
});
