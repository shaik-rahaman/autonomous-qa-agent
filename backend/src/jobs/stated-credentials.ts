/** Passwords that people wrote into Jira steps. Scripts take them from the test data of the environment instead. */
import { isSecretName } from '../github/secret-scan';

const MIN_LENGTH = 4;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Stands for a value in a step, such as "Enter password <PASSWORD>". */
export const PLACEHOLDER = /^<([A-Z][A-Z0-9_]*)>$/;

/**
 * Replaces configured passwords with their name. Other values stay as they are: a step
 * such as "Enter the wrong password abc123" must not become the right password.
 */
export function hideStatedCredentials(text: string, testData: Record<string, string>): string {
  return Object.entries(testData)
    .filter(([name, value]) => isSecretName(name) && value.length >= MIN_LENGTH)
    .sort(([, a], [, b]) => b.length - a.length)
    .reduce((result, [name, value]) => {
      const whole = `(?<![\\w])${escape(value)}(?![\\w])`;
      return result.replace(new RegExp(`(["'\x60])${whole}\\1|“${whole}”|‘${whole}’|${whole}`, 'g'), () => `<${name}>`);
    }, text);
}
