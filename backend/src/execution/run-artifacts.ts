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
const MAX_RUNS = 50;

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

/** Run IDs start with a timestamp, so sorting by name sorts by age. */
function removeOldRuns(): void {
  const runs = fs.readdirSync(RUNS_DIR).filter((name) => RUN_ID.test(name)).sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - MAX_RUNS))) {
    fs.rmSync(path.join(RUNS_DIR, name), { recursive: true, force: true });
  }
}
