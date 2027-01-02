/**
 * Publishes saved scripts as a pull request. Nothing is sent before a person has confirmed a preview,
 * and everything in the preview is worked out again when they do.
 */
import { createHash, randomUUID } from 'crypto';
import path from 'path';
import { GitHubSettings, BASE_BRANCH } from '../config/github';
import { inspectSpec } from '../execution/spec-inspector';
import { DiffLine, diffLines } from '../review/line-diff';
import { ReviewService } from '../review/review.service';
import { JobStore } from '../store/job-store';
import { RecordStore } from '../store/record-store';
import { Verifiable } from '../store/seal';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';
import { resolvePwAiAgentsGeneratedDir } from '../utils/repo-utils';
import { assessScript, Evidence } from './evidence';
import { BRANCH_PREFIX, GitHubApiError, GitHubClient, PullRequest, PullRequestState, TreeFile } from './github.client';
import { buildBody, buildCommitMessage, buildTitle, PublishedTest } from './pull-request-text';
import { findCredentialProblem, findSecrets, getKnownSecrets, SecretFinding } from './secret-scan';

const GENERATED_DIR = resolvePwAiAgentsGeneratedDir(__dirname);
const REPOSITORY_DIR = path.resolve(GENERATED_DIR, '..', '..', '..', '..');
const SYSTEM_ACTOR = 'system';
const MAX_REFRESHED = 100;

export interface PreviewFile {
  path: string;
  change: 'added' | 'changed' | 'unchanged';
  /** Left out when the file contains a credential */
  diff?: DiffLine[][];
  secrets: SecretFinding[];
}

export interface PreviewItem {
  issueKey: string;
  summary?: string;
  /** Why it cannot be published */
  problem?: string;
  outcome?: string;
  evidence?: Evidence;
  files: PreviewFile[];
}

export interface Preview {
  /** Stands for everything that would be published. Unset when nothing can be */
  id?: string;
  repository: string;
  baseBranch: string;
  items: PreviewItem[];
  branch?: string;
  title?: string;
  body?: string;
  commitMessage?: string;
  /** Why the publishable items together cannot be published */
  problem?: string;
  /** An open pull request that stands in the way */
  existing?: PullRequest;
}

export interface PublicationEvent {
  at: string;
  /** "system" for what happened without a person */
  actor: string;
  action: 'confirmed' | 'branch-created' | 'branch-reused' | 'pull-request-created' | 'merged' | 'closed' | 'reopened' | 'failed';
  comment?: string;
}

export interface Publication extends Verifiable {
  id: string;
  createdAt: string;
  status: 'running' | 'created' | 'failed';
  repository: string;
  branch: string;
  title: string;
  commit?: string;
  /** state is what GitHub said when it was last asked. Without one it was open */
  pullRequest?: { number: number; url: string; state?: PullRequestState };
  tests: PublishedTest[];
  history: PublicationEvent[];
}

/** Publishing is not possible, with the reason for the person who tried. */
export class PublicationError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 409 | 503,
    public readonly existing?: PullRequest
  ) {
    super(message);
  }
}

interface Plan {
  preview: Preview;
  base: string;
  tree: string;
  files: TreeFile[];
  tests: PublishedTest[];
}

/** The ID Git gives to a file with this content. */
const blobSha = (content: string) => createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest('hex');
const event = (actor: string, action: PublicationEvent['action'], comment?: string): PublicationEvent => ({ at: new Date().toISOString(), actor, action, comment });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const connect = ({ repository, token }: GitHubSettings) => (token ? new GitHubClient(repository, token) : undefined);

export class PublicationService {
  private isPublishing = false;
  private isReconciled = false;
  private client?: GitHubClient;

  constructor(
    private settings: GitHubSettings,
    private jobs: JobStore,
    private reviews: ReviewService,
    private store = new RecordStore<Publication>(),
    client = connect(settings)
  ) {
    this.client = client;
  }

  getStatus() {
    return { repository: this.settings.repository, baseBranch: BASE_BRANCH, isReady: !!this.client, problem: this.client ? undefined : this.settings.problem };
  }

  /** Asks GitHub whether the token works and has the permissions. Creates nothing */
  async checkAccess(): Promise<{ repository: string; isReady: boolean; problem?: string }> {
    const { repository } = this.settings;
    if (!this.client) throw new PublicationError(this.settings.problem || 'GitHub is not set up', 503);
    const missing = await this.client.findMissingPermissions();
    if (missing.length === 0) return { repository, isReady: true };
    return { repository, isReady: false, problem: `The token needs read and write access to ${missing.join(' and ')} in ${repository}` };
  }

  /** Newest first */
  list(): Publication[] {
    this.reconcile();
    return this.store.list();
  }

  /** Asks GitHub what became of the pull requests. A merged one stays merged, so it is not asked about again */
  async refresh(): Promise<Publication[]> {
    if (!this.client) throw new PublicationError(this.settings.problem || 'GitHub is not set up', 503);
    for (const record of this.list().slice(0, MAX_REFRESHED)) {
      const { pullRequest, unverified, repository } = record;
      // Saving signs a record, and one that was changed outside the app must not become trusted
      if (!pullRequest || unverified || pullRequest.state === 'merged' || repository !== this.settings.repository) continue;
      const { state, at, by } = await this.client.getPullRequestState(pullRequest.number);
      // Another check may have been faster
      const current = this.store.get(record.id)?.pullRequest?.state || 'open';
      if (state === current) continue;
      const entry = { ...event(SYSTEM_ACTOR, state === 'open' ? 'reopened' : state, by && `by ${by} on GitHub`), ...(at && { at }) };
      this.store.save({ ...record, pullRequest: { ...pullRequest, state }, history: [...record.history, entry] });
    }
    return this.list();
  }

  /** @param actor who would publish it. Their name is part of the text, so nobody else can confirm this preview */
  async preview(actor: string, keys: string[]): Promise<Preview> {
    return (await this.plan(actor, keys)).preview;
  }

  /** @param previewId the preview the person confirmed. It no longer fits when a file, an outcome or the text has changed */
  async publish(actor: string, keys: string[], previewId: string): Promise<Publication> {
    if (this.isPublishing) throw new PublicationError('Another pull request is being created. Wait until it is done', 409);
    this.isPublishing = true;
    try {
      const { preview, base, tree, files, tests } = await this.plan(actor, keys);
      const refused = preview.items.find(({ problem }) => problem);
      if (refused) throw new PublicationError(`${refused.issueKey} cannot be published: ${refused.problem}`, 409);
      if (preview.problem) throw new PublicationError(preview.problem, 409, preview.existing);
      if (preview.id !== previewId) throw new PublicationError('Something changed after this preview. Check the new preview', 409);

      // Written first, so nothing can reach GitHub without a record of who confirmed it
      this.list();
      const record: Publication = {
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        status: 'running',
        repository: this.settings.repository,
        branch: preview.branch!,
        title: preview.title!,
        tests,
        history: [event(actor, 'confirmed', `Preview ${previewId.slice(0, 12)}`)],
      };
      this.store.save(record);
      return await this.send(record, { base, tree, files, body: preview.body! });
    } finally {
      this.isPublishing = false;
    }
  }

  private async send(started: Publication, { base, tree, files, body }: { base: string; tree: string; files: TreeFile[]; body: string }): Promise<Publication> {
    const client = this.client!;
    let record = started;
    const update = (changes: Partial<Publication>, entry: PublicationEvent) => {
      record = { ...record, ...changes, history: [...record.history, entry] };
      try {
        this.store.save(record);
      } catch (error) {
        // The confirmation is on disk already. What GitHub did cannot be undone by failing here
        logger.error(`Pull request record ${record.id} could not be updated`, messageOf(error));
      }
    };

    try {
      const existing = await client.getBranch(record.branch);
      if (existing) {
        // Left by an earlier try that failed, or by a closed pull request
        const changes = await client.getBranchChanges(record.branch);
        const isSame = changes.size === files.length && files.every((file) => changes.get(file.path) === blobSha(file.content));
        if (!isSame) throw new PublicationError(`The branch ${record.branch} already exists with other content. Delete it on GitHub, then try again`, 409);
        update({ commit: existing }, event(SYSTEM_ACTOR, 'branch-reused', existing));
      } else {
        const commit = await client.createCommit(base, tree, files, buildCommitMessage(record.tests));
        await client.createBranch(record.branch, commit);
        update({ commit }, event(SYSTEM_ACTOR, 'branch-created', commit));
      }

      const pullRequest = await this.createPullRequest(record, body);
      update({ status: 'created', pullRequest: { number: pullRequest.number, url: pullRequest.url } }, event(SYSTEM_ACTOR, 'pull-request-created', `#${pullRequest.number}`));
      logger.info(`Pull request #${pullRequest.number} was created from ${record.branch}`);
      return record;
    } catch (error) {
      update({ status: 'failed' }, event(SYSTEM_ACTOR, 'failed', messageOf(error)));
      throw error;
    }
  }

  private async createPullRequest({ branch, title }: Publication, body: string): Promise<PullRequest> {
    try {
      return await this.client!.createPullRequest(branch, title, body);
    } catch (error) {
      // GitHub may have created it although the answer was lost
      if (!(error instanceof GitHubApiError) || (error.status !== 0 && error.status < 500 && error.status !== 422)) throw error;
      const [created] = await this.client!.listOpenPullRequests(branch).catch(() => []);
      if (created) return created;
      throw error;
    }
  }

  private async plan(actor: string, keys: string[]): Promise<Plan> {
    if (!this.client) throw new PublicationError(this.settings.problem || 'GitHub is not configured', 503);
    const known = getKnownSecrets(process.env, this.settings.token);

    // Each file is read once. What is checked, shown and sent is the same text
    const read = [...new Set(keys)].map((issueKey) => readItem(issueKey, this.jobs, this.reviews, known));

    const base = await this.client.getBranch(BASE_BRANCH);
    if (!base) throw new PublicationError(`The repository has no branch named ${BASE_BRANCH}`, 409);
    const { tree, blobs } = await this.client.getFiles(base);

    const files: TreeFile[] = [];
    const tests: PublishedTest[] = [];
    const items: PreviewItem[] = [];
    for (const { item, contents } of read) {
      for (const { path: filePath, content } of contents) {
        const published = blobs.get(filePath);
        const secrets = findSecrets(content, known);
        const change = !published ? 'added' : published === blobSha(content) ? 'unchanged' : 'changed';
        let diff: DiffLine[][] | undefined;
        if (secrets.length === 0 && change === 'added') diff = [content.replace(/\n$/, '').split('\n').map((text, i) => ({ type: 'added', text, line: i + 1 }))];
        if (secrets.length === 0 && change === 'changed') diff = diffLines(await this.client.getBlob(published!), content);
        item.files.push({ path: filePath, change, diff, secrets });
      }
      const changed = item.files.filter(({ change }) => change !== 'unchanged');
      item.problem = findCredentialProblem(contents.map(({ content }) => content), known) || item.problem;
      if (!item.problem && changed.length === 0) item.problem = `${BASE_BRANCH} already has this version`;
      items.push(item);
      if (item.problem) continue;
      files.push(...contents.filter(({ path: filePath }) => changed.some((file) => file.path === filePath)));
      tests.push({ issueKey: item.issueKey, summary: item.summary || '', evidence: item.evidence!, files: changed.map(({ path: filePath, change }) => ({ path: filePath, change: change as 'added' | 'changed' })) });
    }

    const preview: Preview = { repository: this.settings.repository, baseBranch: BASE_BRANCH, items };
    if (tests.length === 0) return { preview, base, tree, files, tests };

    const version = createHash('sha256').update(JSON.stringify(files.map(({ path: filePath, content }) => [filePath, content]))).digest('hex');
    preview.branch = `${BRANCH_PREFIX}${tests.length === 1 ? tests[0].issueKey : `${tests.length}-tests`}-${version.slice(0, 10)}`;
    preview.title = buildTitle(tests);
    preview.body = buildBody(tests, actor);
    preview.commitMessage = buildCommitMessage(tests);
    if (findSecrets(`${preview.title}\n${preview.body}\n${buildCommitMessage(tests)}`, known).length) {
      preview.problem = 'The Jira title of a test case contains a credential, and it would appear in the pull request';
    }
    const conflict = await this.findConflict(files, preview.branch);
    if (conflict) Object.assign(preview, conflict);

    const replaced = files.map((file) => blobs.get(file.path) || null);
    preview.id = createHash('sha256').update(JSON.stringify([version, replaced, preview.branch, preview.title, preview.body])).digest('hex');
    return { preview, base, tree, files, tests };
  }

  /** An open pull request of this app that changes one of the files. Two of them would conflict when merged. */
  private async findConflict(files: TreeFile[], branch: string): Promise<Pick<Preview, 'problem' | 'existing'> | undefined> {
    const open = (await this.client!.listOpenPullRequests()).filter((pull) => pull.branch?.startsWith(BRANCH_PREFIX));
    const same = open.find((pull) => pull.branch === branch);
    if (same) return { problem: `Pull request #${same.number} already contains exactly these changes`, existing: same };
    for (const pull of open) {
      const changed = new Set(await this.client!.listPullRequestFiles(pull.number));
      const file = files.find(({ path: filePath }) => changed.has(filePath));
      if (file) return { problem: `Pull request #${pull.number} already changes ${path.posix.basename(file.path)}. Merge or close it first`, existing: pull };
    }
    return undefined;
  }

  /** Closes what an earlier backend left unfinished. */
  private reconcile(): void {
    if (this.isReconciled) return;
    this.isReconciled = true;
    for (const record of this.store.list().filter(({ status, unverified }) => status === 'running' && !unverified)) {
      const comment = `The backend stopped during this. Check ${record.branch} on GitHub`;
      this.store.save({ ...record, status: 'failed', history: [...record.history, event(SYSTEM_ACTOR, 'failed', comment)] });
    }
  }
}

function readItem(issueKey: string, jobs: JobStore, reviews: ReviewService, known: string[]): { item: PreviewItem; contents: TreeFile[] } {
  const saved = FileManager.readCheckedTest(issueKey);
  if (!saved) return { item: { issueKey, problem: 'No script has been generated', files: [] }, contents: [] };

  const [title = ''] = inspectSpec(saved.code).titles;
  const summary = title.slice(issueKey.length + 1).trim();
  const toPath = (...parts: string[]) => path.relative(REPOSITORY_DIR, path.join(GENERATED_DIR, ...parts)).split(path.sep).join('/');
  const contents: TreeFile[] = [{ path: toPath('scripts', saved.fileName), content: saved.code }];
  if (saved.gherkin) contents.push({ path: toPath('gherkin', `${issueKey}.feature`), content: saved.gherkin });

  const assessment = assessScript(issueKey, saved.code, jobs, reviews);
  const item: PreviewItem = {
    issueKey,
    // The title is shown even when publishing is refused, but never with a credential in it
    summary: findSecrets(summary, known).length ? undefined : summary,
    problem: assessment.problem,
    outcome: assessment.evidence?.outcome || (assessment.problem ? (assessment as { outcome?: string }).outcome : undefined),
    evidence: assessment.evidence,
    files: [],
  };
  return { item, contents };
}
