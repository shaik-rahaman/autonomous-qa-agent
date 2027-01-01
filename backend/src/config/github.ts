/**
 * GitHub access, configured in backend/.env:
 *   GITHUB_TOKEN       fine-grained personal access token, limited to the repository below
 *   GITHUB_REPOSITORY  optional, owner/name
 */
const DEFAULT_REPOSITORY = 'shaik-rahaman/autonomous-qa-agent';

/** Pull requests go into this branch. The app never writes to it */
export const BASE_BRANCH = 'main';

export interface GitHubSettings {
  repository: string;
  token?: string;
  /** Why pull requests cannot be created. Never contains the token */
  problem?: string;
}

/** Reads the settings and removes the token from the environment, so that no test or other child process inherits it. */
export function takeGitHubSettings(env: NodeJS.ProcessEnv = process.env): GitHubSettings {
  const token = env.GITHUB_TOKEN?.trim();
  delete env.GITHUB_TOKEN;
  const repository = env.GITHUB_REPOSITORY?.trim() || DEFAULT_REPOSITORY;
  if (!/^[\w-]+\/[\w.-]+$/.test(repository)) return { repository: '', problem: 'GITHUB_REPOSITORY must look like owner/name' };
  if (!token) return { repository, problem: 'Set GITHUB_TOKEN in backend/.env, then restart the backend' };
  if (!/^github_pat_\w+$/.test(token)) return { repository, problem: 'GITHUB_TOKEN must be a fine-grained token, which starts with github_pat_' };
  return { repository, token };
}
