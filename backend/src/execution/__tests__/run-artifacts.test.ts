import fs from 'fs';
import { executorService } from '../executor-service';
import { createRunArtifacts, getRunArtifacts, readFailurePage } from '../run-artifacts';

describe('run artifacts', () => {
  it.each(['..', '../../etc', 'exec-1', 'exec-1-a/../..'])('rejects the run ID %p', (id) => {
    expect(getRunArtifacts(id)).toBeNull();
    expect(readFailurePage(id)).toBeNull();
  });

  it('gives each run its own folder and reads its failure page', () => {
    const run = createRunArtifacts(`exec-${Date.now()}-unittest`);
    try {
      expect(run.dir).not.toBe(getRunArtifacts('exec-1-other')!.dir);
      const id = run.dir.split('/').pop()!;
      expect(readFailurePage(id)).toBeNull();
      fs.writeFileSync(run.failurePageFile, '{broken');
      expect(readFailurePage(id)).toBeNull();
      const page = { url: 'https://example.test', title: 'T', elements: [{ selector: '#a', tag: 'input' }] };
      fs.writeFileSync(run.failurePageFile, JSON.stringify(page));
      expect(readFailurePage(id)).toEqual(page);
    } finally {
      fs.rmSync(run.dir, { recursive: true, force: true });
    }
  });
});

it('reports a missing test file and never runs another one', async () => {
  const result = await executorService.executeTest('does-not-exist.spec.ts');
  expect(result.status).toBe('error');
  expect(result.testFile).toBe('does-not-exist.spec.ts');
  expect(JSON.stringify(result.errors)).toContain('Test file not found: does-not-exist.spec.ts');
});
