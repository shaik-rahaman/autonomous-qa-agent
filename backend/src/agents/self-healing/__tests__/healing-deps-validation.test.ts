import { validateHealingDependencies } from '../recommender';

// Missing settings only switch off the parts that need them; heuristic healing still works
describe('Healing Dependency Validation', () => {
  const env = { ...process.env };
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env.GROQ_API_KEY = 'dummy';
    process.env.MCP_SERVER_URL = 'dummy';
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
    process.env = { ...env };
  });

  it.each(['GROQ_API_KEY', 'MCP_SERVER_URL'])('warns and continues if %s is missing', async (name) => {
    delete process.env[name];
    await expect(validateHealingDependencies()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${name} is not set`));
  });

  it('does not warn when everything is configured', async () => {
    await validateHealingDependencies();
    expect(warn).not.toHaveBeenCalled();
  });
});
