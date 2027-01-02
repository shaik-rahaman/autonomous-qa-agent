/** The few GitHub REST calls that publishing needs. There is none for merging or for changing an existing branch. */
import axios, { AxiosInstance } from 'axios';
import { BASE_BRANCH } from '../config/github';

export const BRANCH_PREFIX = 'feature/qa-';
const PAGE_SIZE = 100;
const TIMEOUT_MS = 20_000;

/** Safe to show: it never holds the request, which contains the token. */
export class GitHubApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when GitHub did not answer */
    readonly status: number
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

export interface PullRequest {
  number: number;
  url: string;
  branch: string;
}

export type PullRequestState = 'open' | 'merged' | 'closed';

export interface TreeFile {
  path: string;
  content: string;
}

export class GitHubClient {
  private http: AxiosInstance;
  private owner: string;

  constructor(repository: string, token: string, baseURL = 'https://api.github.com') {
    this.owner = repository.split('/')[0];
    this.http = axios.create({
      baseURL: `${baseURL}/repos/${repository}`,
      timeout: TIMEOUT_MS,
      // A redirect means another repository, and the token must not follow it
      maxRedirects: 0,
      validateStatus: () => true,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'autonomous-qa-agent' },
    });
  }

  /** Commit at the tip of a branch, or undefined when the branch does not exist. */
  async getBranch(branch: string): Promise<string | undefined> {
    const data = await this.call('get', `/git/ref/heads/${branch}`, undefined, [404]);
    return data?.object.sha;
  }

  /** The tree of a commit, with the blob of every file by path. */
  async getFiles(commit: string): Promise<{ tree: string; blobs: Map<string, string> }> {
    const { tree } = await this.call('get', `/git/commits/${commit}`);
    const { tree: entries, truncated } = await this.call('get', `/git/trees/${tree.sha}?recursive=1`);
    if (truncated) throw new GitHubApiError('The repository has too many files for GitHub to list', 0);
    return { tree: tree.sha, blobs: new Map(entries.filter((entry: any) => entry.type === 'blob').map((entry: any) => [entry.path, entry.sha])) };
  }

  async getBlob(sha: string): Promise<string> {
    const { content } = await this.call('get', `/git/blobs/${sha}`);
    return Buffer.from(content, 'base64').toString('utf-8');
  }

  /** Adds one commit. It is on no branch until createBranch. */
  async createCommit(parent: string, baseTree: string, files: TreeFile[], message: string): Promise<string> {
    const tree = await this.call('post', '/git/trees', {
      base_tree: baseTree,
      tree: files.map(({ path, content }) => ({ path, mode: '100644', type: 'blob', content })),
    });
    return (await this.call('post', '/git/commits', { message, tree: tree.sha, parents: [parent] })).sha;
  }

  /** Creates a new branch. GitHub refuses when it exists, and nothing here can move an existing one. */
  async createBranch(branch: string, commit: string): Promise<void> {
    if (!branch.startsWith(BRANCH_PREFIX)) throw new Error(`Refused to create ${branch}. Branches must start with ${BRANCH_PREFIX}`);
    await this.call('post', '/git/refs', { ref: `refs/heads/${branch}`, sha: commit });
  }

  /** Files that a branch changes compared with the base branch, with their blobs. */
  async getBranchChanges(branch: string): Promise<Map<string, string>> {
    const { files } = await this.call('get', `/compare/${BASE_BRANCH}...${encodeURIComponent(branch)}`);
    return new Map((files || []).map((file: any) => [file.filename, file.status === 'removed' ? 'removed' : file.sha]));
  }

  /** Open pull requests, all of them or those of one branch. */
  async listOpenPullRequests(branch?: string): Promise<PullRequest[]> {
    const head = branch ? `&head=${encodeURIComponent(`${this.owner}:${branch}`)}` : '';
    return (await this.list(`/pulls?state=open&base=${BASE_BRANCH}${head}`)).map(toPullRequest);
  }

  /** Whether it was merged or closed, when, and by whom if GitHub says so. */
  async getPullRequestState(number: number): Promise<{ state: PullRequestState; at?: string; by?: string }> {
    const data = await this.call('get', `/pulls/${number}`);
    if (data.merged_at) return { state: 'merged', at: data.merged_at, by: data.merged_by?.login };
    return data.state === 'closed' ? { state: 'closed', at: data.closed_at } : { state: 'open' };
  }

  async listPullRequestFiles(number: number): Promise<string[]> {
    return (await this.list(`/pulls/${number}/files?`)).map((file) => file.filename);
  }

  async createPullRequest(branch: string, title: string, body: string): Promise<PullRequest> {
    return toPullRequest(await this.call('post', '/pulls', { title, body, head: branch, base: BASE_BRANCH }));
  }

  /**
   * What the token may not do. An empty request creates nothing: GitHub rejects it as invalid (422)
   * when the token has the permission, and as forbidden when it has not.
   */
  async findMissingPermissions(): Promise<string[]> {
    await this.call('get', `/git/ref/heads/${BASE_BRANCH}`);
    const missing: string[] = [];
    for (const [permission, url] of [['Contents', '/git/refs'], ['Pull requests', '/pulls']]) {
      try {
        await this.call('post', url, {});
        throw new GitHubApiError('GitHub gave an unexpected answer, so the access could not be checked', 0);
      } catch (error) {
        const status = error instanceof GitHubApiError ? error.status : 0;
        if (status === 403 || status === 404) missing.push(permission);
        else if (status !== 422) throw error;
      }
    }
    return missing;
  }

  private async list(path: string): Promise<any[]> {
    const found: any[] = [];
    for (let page = 1; ; page++) {
      const items = await this.call('get', `${path}&per_page=${PAGE_SIZE}&page=${page}`);
      found.push(...items);
      if (items.length < PAGE_SIZE) return found;
    }
  }

  private async call(method: 'get' | 'post', url: string, data?: unknown, allowed: number[] = []): Promise<any> {
    let response;
    try {
      response = await this.http.request({ method, url, data });
    } catch (error) {
      // The original error holds the request headers, so it is not passed on
      const code = axios.isAxiosError(error) ? error.code : undefined;
      throw new GitHubApiError(`GitHub did not answer${code ? ` (${code})` : ''}. Try again later`, 0);
    }
    if (response.status >= 200 && response.status < 300) return response.data;
    if (allowed.includes(response.status)) return undefined;
    throw new GitHubApiError(describe(response), isLimited(response) ? 429 : response.status);
  }
}

const toPullRequest = (data: any): PullRequest => ({ number: data.number, url: data.html_url, branch: data.head?.ref });

interface Answer {
  status: number;
  data: any;
  headers: any;
}

const isLimited = ({ status, headers }: Answer): boolean =>
  status === 429 || (status === 403 && (!!headers['retry-after'] || headers['x-ratelimit-remaining'] === '0'));

function describe(answer: Answer): string {
  const { status, data } = answer;
  if (isLimited(answer)) return 'GitHub is limiting requests. Wait a few minutes, then try again';
  if (status === 401) return 'GitHub did not accept the token. Check whether GITHUB_TOKEN in backend/.env has expired';
  if (status === 403) return 'The token may not do this. It needs "Contents" and "Pull requests" with read and write access';
  if (status === 404) return 'GitHub did not find this, or the token has no access to the repository';
  if (status >= 300 && status < 400) return 'The repository has moved. Update GITHUB_REPOSITORY in backend/.env';
  if (status >= 500) return `GitHub has a problem (${status}). Try again later`;
  const details = [data?.message, ...(Array.isArray(data?.errors) ? data.errors.map((error: any) => error?.message) : [])].filter(Boolean);
  return `GitHub refused the request (${status})${details.length ? `: ${details.join('. ')}` : ''}`;
}
