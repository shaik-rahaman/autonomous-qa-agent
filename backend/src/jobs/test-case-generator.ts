import { readTestSteps } from '../jira/test-steps';
import { readStepCode, writeStepCode } from '../llm/step-code.service';
import { TestManagementProvider } from '../providers/test-management.provider';
import { DOMResponse } from '../types';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';
import { buildGherkin } from './gherkin-builder';
import { readProjectContext } from './project-context';
import { buildSpec } from './spec-builder';
import { hideStatedCredentials } from './stated-credentials';

export interface GeneratedTestCase {
  summary: string;
  fileName: string;
  gherkin: string;
  code: string;
  stepCount: number;
  testData: string[];
  unconfirmedSteps: number[];
  /** Copies of files that had been edited since they were generated */
  backups: string[];
}

const ATTEMPTS = 2;

/** Generates and saves one test case. Throws, and saves nothing, unless the script passes every check. */
export async function generateTestCase(
  key: string,
  url: string,
  page: DOMResponse,
  provider: TestManagementProvider,
  baseUrl?: string,
  /** Reads the pages after the start page that the steps name */
  readLater: (steps: string[]) => Promise<DOMResponse[]> = async () => [],
  /** Values of the environment. Passwords among them are never copied from Jira into the files */
  testData: Record<string, string> = {}
): Promise<GeneratedTestCase> {
  const testCase = await provider.getTestCase(key);
  if (!testCase) throw new Error(`${key} was not found in Jira`);

  const hide = (text: string) => hideStatedCredentials(text, testData);
  const summary = hide(testCase.summary);
  const read = readTestSteps(testCase.content);
  const steps = read.steps.map((step) => ({ ...step, text: hide(step.text) }));
  const notes = hide(read.notes);
  if (!steps.some((step) => step.kind === 'action')) {
    throw new Error('No test steps found. Add them to the Jira description as a numbered or bulleted list');
  }

  const project = readProjectContext();
  const laterPages = await readLater(steps.map(({ text }) => text));
  const elements = [page, ...laterPages].flatMap(({ elements: found }) => found);
  let rejected: { answer: string; problems: string[] } | undefined;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const answer = await writeStepCode({ summary, notes, url, steps, page, laterPages, project, rejected });
    const spec = buildSpec({ key, summary, notes, url, baseUrl, steps, elements, blocks: readStepCode(answer), project });
    if (spec.problems.length === 0) {
      const gherkin = buildGherkin(key, summary, steps);
      const { fileName, code, backups } = FileManager.saveCheckedTest(key, spec.code, gherkin);
      return {
        summary,
        fileName,
        gherkin,
        code,
        stepCount: steps.length,
        testData: spec.testData,
        unconfirmedSteps: spec.unconfirmedSteps,
        backups,
      };
    }
    logger.warn(`${key}: attempt ${attempt} rejected`, spec.problems);
    rejected = { answer, problems: spec.problems };
  }
  throw new Error(`The generated script was rejected. ${rejected!.problems.slice(0, 3).join('. ')}`);
}
