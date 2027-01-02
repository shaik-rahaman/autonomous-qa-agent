/** Looks for credentials before anything is sent to GitHub. A finding never contains the value itself. */
import ts from 'typescript';

export interface SecretFinding {
  line: number;
  /** What was found, such as "a GitHub token" */
  kind: string;
}

const PATTERNS: [kind: string, pattern: RegExp][] = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g],
  ['a Groq or OpenAI key', /\b(?:gsk_|sk-)[\w-]{20,}/g],
  ['an Atlassian token', /\bATATT[\w=-]{20,}/g],
  ['an AWS key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['a Google key', /\bAIza[\w-]{35}/g],
  ['a Slack token', /\bxox[abeoprs]-[\w-]{10,}/g],
  ['a signed token', /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g],
  ['an authorization header', /\b(?:Bearer|Basic)\s+(?=\S*\d)[\w+/=.-]{16,}/gi],
  ['a login in an address', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`]+:[^\s/@"'`]+@/gi],
  ['a secret in an address', /[?&](?:\w*token|api_?key|password|passwd|pwd|secret|client_secret|signature)=[^\s&"'`]+/gi],
  // "password: x" and "password admin123". Ordinary words after "password" are not values
  ['a password', /\b(?:password|passwd|pwd|passcode|secret|api[_ -]?key|access[_ -]?token)\b["'`]?\s*(?::|=(?![=>]))\s*(?!["'`]?\s*(?:testData|process\.env)\b)["'`]?[\w$!@#%&*][^\s"'`]{2,}/gi],
  ['a password', /\b(?:password|passwd|pwd|passcode)\s+(?:is\s+|as\s+|of\s+)?["'`“]?(?=[^\s"'`”]*\d)(?=[^\s"'`”]*[a-z])[^\s"'`”]{5,}/gi],
  ['a password', /\b(?:password|passwd|pwd|passcode)\s+(?:is\s+|as\s+|of\s+)?\\?["“'](?!\s)[^"”'\n]{3,}["”']/gi],
];
const SECRET_FIELD = /pass(?:word|wd|code)?\b|\bpwd\b|secret|token|api[_ -]*key|\botp\b|\bpin\b/i;
const INPUT_METHODS = new Set(['fill', 'type', 'pressSequentially']);
const MIN_KNOWN_LENGTH = 4;

/** @param known values that must never be published, such as configured passwords and keys */
export function findSecrets(text: string, known: string[] = []): SecretFinding[] {
  const found = new Map<string, SecretFinding>();
  const report = (index: number, kind: string) => {
    const line = text.slice(0, index).split('\n').length;
    found.set(`${line} ${kind}`, { line, kind });
  };

  for (const [kind, pattern] of PATTERNS) for (const match of text.matchAll(pattern)) report(match.index!, kind);

  const typed = findTypedSecrets(text);
  typed.forEach(({ index }) => report(index, 'a value typed into a password field'));
  const values = new Set([...known, ...typed.map(({ value }) => value)].filter((value) => value.length >= MIN_KNOWN_LENGTH));
  for (const value of values) {
    for (const form of new Set([value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)])) {
      for (let index = text.indexOf(form); index !== -1; index = text.indexOf(form, index + 1)) {
        if (known.includes(value)) report(index, 'a configured password or key');
        else if (!typed.some((entry) => index >= entry.index && index <= entry.index + 2)) report(index, 'a value that is also typed into a password field');
      }
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}

/** Text typed into an element whose locator names a password, token or similar. */
function findTypedSecrets(code: string): { value: string; index: number }[] {
  const found: { value: string; index: number }[] = [];
  const source = ts.createSourceFile('spec.ts', code, ts.ScriptTarget.Latest, true);
  const variables = new Map<string, string>();
  const describe = (node: ts.Node): string => node.getText().replace(/\b[A-Za-z_$][\w$]*\b/g, (name) => `${name} ${variables.get(name) || ''}`);

  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) variables.set(node.name.text, node.initializer.getText());
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && INPUT_METHODS.has(node.expression.name.text)) {
      // locator.fill(value), or page.fill(selector, value)
      const value = [...node.arguments].filter((argument) => !ts.isObjectLiteralExpression(argument)).pop();
      const target = `${describe(node.expression.expression)} ${node.arguments.length > 1 ? describe(node.arguments[0]) : ''}`;
      if (value && ts.isStringLiteralLike(value) && value.text && SECRET_FIELD.test(target)) found.push({ value: value.text, index: value.getStart() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Whether a setting or test data of this name holds a secret. */
export const isSecretName = (name: string) => /PASS|PWD|SECRET|TOKEN|KEY|OTP|(?:^|_)PIN(?:_|$)/.test(name);

/** Why a saved test must not be published, or undefined. */
export function findCredentialProblem(contents: string[], known: string[]): string | undefined {
  return contents.some((content) => findSecrets(content, known).length)
    ? 'It contains a password or another credential, which must not be in GitHub. Generate it again to use the test data of the environment, or write testData("PASSWORD") in its place, then run it again'
    : undefined;
}

/** Configured values that must never be published. Usernames are left out, because they are often ordinary words. */
export function getKnownSecrets(env: NodeJS.ProcessEnv = process.env, token?: string): string[] {
  const secrets = Object.entries(env)
    .filter(([name]) => isSecretName(name) && /^(?:JIRA|GROQ|OPENAI|GITHUB|GH|LLM|(?:STAGE_|UAT_)?TEST_DATA)_/.test(name))
    .map(([, value]) => value!);
  return [...secrets, token].filter((value): value is string => !!value);
}
