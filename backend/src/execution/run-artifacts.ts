/**
 * Each run writes its report, JSON results and failure page to its own folder,
 * so that one run never shows or overwrites the output of another.
 */

import fs from 'fs';
import path from 'path';
import { DOMResponse } from '../types';
import { resolveRepoRootFrom } from '../utils/repo-utils';

const RUNS_DIR = path.join(resolveRepoRootFrom(__dirname), 'pw-ai-agents', 'runs');
const RUN_ID = /^exec-\d+-[a-z0-9]+$/;
const MAX_RUNS = 200;

export interface RunArtifacts {
  dir: string;
  reportDir: string;
  resultsDir: string;
  jsonFile: string;
  failurePageFile: string;
}

export function getRunArtifacts(executionId: string): RunArtifacts | null {
  if (!RUN_ID.test(executionId)) return null;
  const dir = path.join(RUNS_DIR, executionId);
  return {
    dir,
    reportDir: path.join(dir, 'report'),
    resultsDir: path.join(dir, 'test-results'),
    jsonFile: path.join(dir, 'results.json'),
    failurePageFile: path.join(dir, 'failure-page.json'),
  };
}

export function createRunArtifacts(executionId: string): RunArtifacts {
  const artifacts = getRunArtifacts(executionId);
  if (!artifacts) throw new Error(`Invalid execution ID: ${executionId}`);
  fs.mkdirSync(artifacts.dir, { recursive: true });
  removeOldRuns();
  return artifacts;
}

/** The page a failed run stopped on, or null when it was not recorded. */
export function readFailurePage(executionId: string): DOMResponse | null {
  const file = getRunArtifacts(executionId)?.failurePageFile;
  if (!file || !fs.existsSync(file)) return null;
  try {
    const page = JSON.parse(fs.readFileSync(file, 'utf-8')) as DOMResponse;
    return Array.isArray(page.elements) && page.elements.length > 0 ? page : null;
  } catch {
    return null;
  }
}

export interface RunReport {
  /** Errors outside any test, such as a spec that does not compile */
  errors: string[];
  specs: { title: string; file: string; errors: string[] }[];
  /** Status of the last page the browser opened, when the test failed */
  httpStatus?: number;
}

/** What Playwright recorded about a run. Empty when the run did not get that far. */
export function readRunReport(executionId: string): RunReport {
  const report: RunReport = { errors: [], specs: [] };
  const artifacts = getRunArtifacts(executionId);
  if (!artifacts) return report;

  const read = (file: string): any => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return {};
    }
  };
  const messages = (errors: any[] = []): string[] => errors.map((error) => error?.message).filter(Boolean);
  const visit = (suite: any): void => {
    for (const spec of suite.specs || []) {
      const last = (spec.tests || []).map((test: any) => test.results?.[test.results.length - 1]);
      report.specs.push({ title: spec.title, file: spec.file, errors: last.flatMap((result: any) => messages(result?.errors)) });
    }
    (suite.suites || []).forEach(visit);
  };

  const json = read(artifacts.jsonFile);
  report.errors = messages(json.errors);
  (json.suites || []).forEach(visit);
  report.httpStatus = read(artifacts.failurePageFile).httpStatus;
  return report;
}

/** Whether the HTML report of a run is still kept. */
export function hasReport(executionId: string): boolean {
  const reportDir = getRunArtifacts(executionId)?.reportDir;
  return !!reportDir && fs.existsSync(path.join(reportDir, 'index.html'));
}

/** Run IDs start with a timestamp, so sorting by name sorts by age. */
function removeOldRuns(): void {
  const runs = fs.readdirSync(RUNS_DIR).filter((name) => RUN_ID.test(name)).sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - MAX_RUNS))) {
    fs.rmSync(path.join(RUNS_DIR, name), { recursive: true, force: true });
  }
}
