import fs from 'fs';
import path from 'path';
import { scriptExecutor } from '../../../services/script-executor';

describe('ScriptExecutor Self-Healing Lab injections', () => {
  const tmpDir = path.join('.', '..', 'pw-ai-agents', 'tests', 'ui', 'generated', 'scripts');

  const created: string[] = [];
  const mapFile = path.join(tmpDir, '.script-map.json');
  const originalMap = fs.existsSync(mapFile) ? fs.readFileSync(mapFile) : null;

  // Remove only what these tests wrote: the folder also holds tracked temp-* specs
  afterAll(() => {
    for (const fileName of created) fs.rmSync(path.join(tmpDir, fileName), { force: true });
    if (originalMap) fs.writeFileSync(mapFile, originalMap);
    else fs.rmSync(mapFile, { force: true });
  });

  test('injects waitForLoadState after page.goto', async () => {
    const script = `import { test, expect } from '@playwright/test';\n\ntest('go', async ({ page }) => {\n  await page.goto('https://example.com');\n});`;
    const res = await scriptExecutor.executeSelfHealingLabScript({ script, failureType: 'NONE' } as any);
    expect(res.success).toBe(true);
    created.push(res.fileName);
    const filePath = path.join(tmpDir, res.fileName);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toMatch(/waitForLoadState\("domcontentloaded"/);
  });

  test('localLocatorTest corrupts only locator calls', async () => {
    const script = `import { test, expect } from '@playwright/test';\n\ntest('loc', async ({ page }) => {\n  const L = page.locator('[name="password"]');\n  const other = getByText('[name="username"]');\n  await page.goto('https://example.com');\n});`;
    const res = await scriptExecutor.executeSelfHealingLabScript({ script, failureType: 'ELEMENT_NOT_FOUND', url: 'https://example.com', localLocatorTest: true } as any);
    expect(res.success).toBe(true);
    created.push(res.fileName);
    const filePath = path.join(tmpDir, res.fileName);
    const content = fs.readFileSync(filePath, 'utf-8').replace(/\\"/g, '"');
    // locator attribute should contain the original attribute name/value (normalized)
    expect(content).toMatch(/\[name=\"password\"\]/);
    // other attribute should remain unchanged
    expect(content).toMatch(/\[name=\"username\"\]/);
  });
});
