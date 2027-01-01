import { adfToText } from '../adf';
import { JiraParser } from '../jira.parser';

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const li = (...content: any[]) => ({ type: 'listItem', content });
const doc = (...content: any[]) => ({ type: 'doc', version: 1, content });

describe('Jira description to test steps', () => {
  const description = doc(
    p('Check that a user can sign in.'),
    { type: 'orderedList', content: ['Open the login page', 'Enter the username', 'Enter the password', 'Click Login', 'Open the profile menu'].map((s) => li(p(s))) },
    p('Expected Result: The dashboard is displayed'),
  );

  it('keeps every step of an ordered list and the expected result', () => {
    expect(JiraParser.parseSteps(adfToText(description)).split('\n')).toEqual([
      '1. Open the login page',
      '2. Enter the username',
      '3. Enter the password',
      '4. Click Login',
      '5. Open the profile menu',
      '6. Expected Result: The dashboard is displayed',
    ]);
  });

  it('keeps bullet steps and the expected result', () => {
    const text = adfToText(doc({ type: 'bulletList', content: [li(p('Open the page')), li(p('Click Save'))] }, p('Expected Results: Saved')));
    expect(JiraParser.parseSteps(text)).toBe('1. Open the page\n2. Click Save\n3. Expected Result: Saved');
  });

  it('adds no expected result when the issue has none', () => {
    expect(JiraParser.parseSteps('1. Open the page\n2. Click Save')).toBe('1. Open the page\n2. Click Save');
  });

  it('renders nested lists, tables, links and line breaks', () => {
    const text = adfToText(doc(
      { type: 'orderedList', attrs: { order: 3 }, content: [li(p('Outer'), { type: 'bulletList', content: [li(p('Inner'))] })] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('A')] }, { type: 'tableCell', content: [p('B')] }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'x' }, { type: 'hardBreak' }, { type: 'inlineCard', attrs: { url: 'https://example.test' } }] },
    ));
    expect(text).toBe('3. Outer\n  - Inner\nA | B\nx\nhttps://example.test');
  });

  it('accepts plain text and empty values', () => {
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(null)).toBe('');
    expect(adfToText(undefined)).toBe('');
  });
});
