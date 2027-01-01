import fs from 'fs';
import { FileManager } from '../file-manager';
import { isSafeSpecFileName } from '../safe-names';
import { scriptExecutor } from '../../services/script-executor';

describe('spec file names', () => {
  it.each(['login-1a2b3c4d.spec.ts', 'temp_1.spec.js'])('accepts %s', (name) => {
    expect(isSafeSpecFileName(name)).toBe(true);
  });

  it.each(['../secret.spec.ts', 'a/b.spec.ts', 'a\\b.spec.ts', '.env', 'login.ts', '-x.spec.ts', 'a b.spec.ts', '', undefined, ['a.spec.ts']])(
    'rejects %p',
    (name) => {
      expect(isSafeSpecFileName(name)).toBe(false);
      expect(FileManager.getTestFile(name as string)).toBeNull();
      expect(() => scriptExecutor.resolveGeneratedTestPath(name as string)).toThrow();
    },
  );
});

it('does not save code that is not a Playwright test', () => {
  const write = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined);
  try {
    expect(() => FileManager.saveTestScript('x.spec.ts', 'Sorry, I cannot help.', 'steps', 'https://example.test')).toThrow(/invalid Playwright test/);
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});
