/** What Playwright recorded about one run, for showing without opening its report. */
import fs from 'fs';
import path from 'path';
import { getRunArtifacts, hasReport } from './run-artifacts';

export interface RunStep {
  title: string;
  durationMs: number;
  failed: boolean;
}

export interface RunDetails {
  runId: string;
  reportUrl?: string;
  errors: string[];
  tests: { title: string; file: string; status: string; durationMs: number; startedAt?: string; steps: RunStep[]; errors: string[]; logs: string[] }[];
  /** Images, each fetched by its index */
  screenshots: { name: string; url: string }[];
}

interface Attachment {
  name: string;
  contentType: string;
  path: string;
}

const clean = (text: string) => text.replace(/\x1B\[[0-9;]*m/g, '');
const MAX_LOG = 20_000;

function read(runId: string) {
  const artifacts = getRunArtifacts(runId);
  if (!artifacts || !fs.existsSync(artifacts.jsonFile)) return undefined;
  const json = JSON.parse(fs.readFileSync(artifacts.jsonFile, 'utf-8'));
  const specs: any[] = [];
  const visit = (suite: any): void => {
    specs.push(...(suite.specs || []));
    (suite.suites || []).forEach(visit);
  };
  (json.suites || []).forEach(visit);
  const lastResult = (spec: any) => (spec.tests || []).flatMap((test: any) => (test.results || []).slice(-1))[0] || {};
  const images: Attachment[] = specs
    .flatMap((spec) => lastResult(spec).attachments || [])
    // The file name comes from the run, so a script could name any file
    .filter((item: Attachment) => /^image\/(png|jpeg)$/.test(item.contentType) && item.path && isInside(artifacts.dir, item.path));
  return { json, specs, images, lastResult };
}

function isInside(dir: string, file: string): boolean {
  try {
    return fs.realpathSync(file).startsWith(fs.realpathSync(dir) + path.sep);
  } catch {
    return false;
  }
}

/** @param redact removes test data, because Playwright prints typed values */
export function readRunDetails(runId: string, redact: (text: string) => string): RunDetails | undefined {
  const run = read(runId);
  if (!run) return undefined;
  const { json, specs, images, lastResult } = run;
  const messages = (errors: any[] = []) => errors.map((error) => error?.message).filter(Boolean).map((text: string) => redact(clean(text)));
  return {
    runId,
    reportUrl: hasReport(runId) ? `/report/${runId}/` : undefined,
    errors: messages(json.errors),
    tests: specs.map((spec) => {
      const result = lastResult(spec);
      return {
        title: spec.title,
        file: spec.file,
        status: result.status || 'not run',
        durationMs: result.duration || 0,
        startedAt: result.startTime,
        steps: (result.steps || []).map((step: any) => ({ title: redact(step.title), durationMs: step.duration, failed: !!step.error })),
        errors: messages(result.errors),
        logs: [...(result.stdout || []), ...(result.stderr || [])].map((entry: any) => redact(clean(entry.text || '')).slice(0, MAX_LOG)).filter(Boolean),
      };
    }),
    screenshots: images.map(({ name }, index) => ({ name, url: `/api/runs/${runId}/screenshots/${index}` })),
  };
}

export const findScreenshot = (runId: string, index: number): string | undefined => read(runId)?.images[index]?.path;
