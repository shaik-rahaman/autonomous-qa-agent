import { ErrorClassifier } from '../error-classifier';
import { extractFailedLocator } from '../error-parser';

const failure = (error: string) => `${error}

  4 |   await page.goto('https://example.test', { timeout: 60000 });
  5 |   await page.waitForURL('**/home');
> 6 |   await page.locator("[name='usernam']").fill('x');
    |                                          ^
`;

describe('failures next to a page.goto() with a timeout', () => {
  it('a missing element is still healable', () => {
    const message = failure("Error: locator.fill: Timeout 2000ms exceeded.\n  - waiting for locator('[name=\\'usernam\\']')");
    expect(ErrorClassifier.classify(message)).toMatchObject({ type: 'element_not_found', isHealable: true });
    expect(ErrorClassifier.classify({ stdout: message })).toMatchObject({ type: 'element_not_found' });
    expect(extractFailedLocator(message)).toBe("[name='usernam']");
  });

  it('a real navigation timeout is still not healed', () => {
    expect(ErrorClassifier.classify(failure('Error: page.goto: Timeout 60000ms exceeded.'))).toMatchObject({
      type: 'navigation_failure',
      isHealable: false,
    });
  });
});
