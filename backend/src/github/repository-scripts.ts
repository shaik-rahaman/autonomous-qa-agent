/** The Playwright scripts on the base branch of the GitHub repository. They are only read, and run from a copy. */
import fs from 'fs';
import path from 'path';
import { BASE_BRANCH, GitHubSettings } from '../config/github';
import { inspectSpec } from '../execution/spec-inspector';
import { resolveRepoRootFrom } from '../utils/repo-utils';
import { GitHubApiError, GitHubClient } from './github.client';

const PROJECT = 'pw-ai-agents/';
const LOCAL_PROJECT = path.join(resolveRepoRootFrom(__dirname), 'pw-ai-agents');
export const SCRIPT_PATH = /^pw-ai-agents\/tests\/[\w@./-]+\.spec\.ts$/;
/** What a test run can need. Images and documents are left out */
const PROJECT_FILE = /^pw-ai-agents\/(?!node_modules\/|runs\/|src\/|dist\/)[\w@./-]+\.(ts|js|json|csv)$/;
/** These belong to the app and record the page of a failed test */
const APP_FILES = ['support/qa-test.ts', 'tsconfig.run.json'];
const PARALLEL = 8;

export interface RepositoryScript {
  path: string;
  titles: string[];
  kind: 'generated' | 'written' | 'temporary';
  /** The Jira issue a generated script is for */
  issueKey?: string;
  /** Fixed addresses it opens. They must be in the chosen environment */
  addresses: string[];
  /** Why it cannot be run from here */
  problem?: string;
}

export class RepositoryScripts {
  private blobs = new Map<string, string>();
  private files?: { commit: string; blobs: Map<string, string> };

  constructor(
    private settings: GitHubSettings,
    private client?: GitHubClient,
    private folder = path.join(resolveRepoRootFrom(__dirname), 'backend', 'data', 'repository')
  ) {}

  async list(): Promise<{ repository: string; branch: string; commit: string; scripts: RepositoryScript[]; temporaryCount: number }> {
    const { commit, blobs } = await this.readFiles();
    const paths = [...blobs.keys()].filter((name) => SCRIPT_PATH.test(name) && isSafe(name)).sort();
    const contents = await this.readAll(paths, blobs);
    const all = paths.map((name) => describe(name, contents.get(name)!));
    // Copies that the Healing Lab once left behind. They are not tests anyone would run
    const scripts = all.filter(({ kind }) => kind !== 'temporary');
    return { repository: this.settings.repository, branch: BASE_BRANCH, commit, scripts, temporaryCount: all.length - scripts.length };
  }

  /** One script, or undefined when the repository does not have it. */
  async get(name: string): Promise<(RepositoryScript & { code: string; commit: string }) | undefined> {
    const { commit, blobs } = await this.readFiles();
    const sha = SCRIPT_PATH.test(name) && isSafe(name) ? blobs.get(name) : undefined;
    if (!sha) return undefined;
    const code = await this.readBlob(sha);
    return { ...describe(name, code), code, commit };
  }

  /** Writes the project as it is on the base branch into a folder of its own. Runs are queued, so no other run uses an older copy. */
  async checkOut(): Promise<{ dir: string; commit: string }> {
    const { commit, blobs } = await this.readFiles();
    const dir = path.join(this.folder, commit);
    if (!fs.existsSync(dir)) {
      const names = [...blobs.keys()].filter((name) => PROJECT_FILE.test(name) && isSafe(name));
      const contents = await this.readAll(names, blobs);
      fs.rmSync(this.folder, { recursive: true, force: true });
      const partial = `${dir}.partial`;
      const write = (name: string, content: string) => {
        const file = path.join(partial, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      };
      contents.forEach((content, name) => write(name.slice(PROJECT.length), content));
      APP_FILES.forEach((name) => write(name, fs.readFileSync(path.join(LOCAL_PROJECT, name), 'utf-8')));
      fs.symlinkSync(path.join(LOCAL_PROJECT, 'node_modules'), path.join(partial, 'node_modules'));
      fs.renameSync(partial, dir);
    }
    return { dir, commit };
  }

  private async readFiles() {
    if (!this.client) throw new GitHubApiError(this.settings.problem || 'GitHub is not set up', 503);
    const commit = await this.client.getBranch(BASE_BRANCH);
    if (!commit) throw new GitHubApiError(`The repository has no branch named ${BASE_BRANCH}`, 404);
    if (this.files?.commit !== commit) this.files = { commit, blobs: (await this.client.getFiles(commit)).blobs };
    return this.files;
  }

  private async readAll(names: string[], blobs: Map<string, string>): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (let i = 0; i < names.length; i += PARALLEL) {
      await Promise.all(names.slice(i, i + PARALLEL).map(async (name) => found.set(name, await this.readBlob(blobs.get(name)!))));
    }
    return found;
  }

  /** The content of a blob never changes, so each is fetched once. */
  private async readBlob(sha: string): Promise<string> {
    if (!this.blobs.has(sha)) this.blobs.set(sha, await this.client!.getBlob(sha));
    return this.blobs.get(sha)!;
  }
}

const isSafe = (name: string) => !name.split('/').some((part) => part === '..' || part === '.' || part === '');

function describe(name: string, code: string): RepositoryScript {
  const { titles, urls, hasUnknownUrl } = inspectSpec(code);
  const file = path.posix.basename(name);
  const issueKey = file.match(/^([A-Z][A-Z0-9_]+-\d+)\.spec\.ts$/)?.[1];
  let problem: string | undefined;
  if (titles.length === 0) problem = 'It contains no test';
  else if (hasUnknownUrl) problem = 'It opens an address that is set in a variable, so it cannot be checked against the environment';
  return {
    path: name,
    titles,
    kind: /^temp-/.test(file) ? 'temporary' : name.includes('/generated/') ? 'generated' : 'written',
    issueKey,
    addresses: [...new Set(urls.filter((url) => /^https?:/i.test(url)))],
    problem,
  };
}
