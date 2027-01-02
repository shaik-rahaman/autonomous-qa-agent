/** A local server that answers like the GitHub REST API, with its own commits, branches and pull requests. */
import { createHash } from 'crypto';
import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';

const sha = (text: string) => createHash('sha1').update(text).digest('hex');
const blobSha = (content: string) => sha(`blob ${Buffer.byteLength(content)}\0${content}`);

interface Failure {
  status: number;
  body?: object;
  headers?: Record<string, string>;
  /** Do what was asked, and then lose the answer */
  afterwards?: boolean;
}

export class FakeGitHub {
  blobs = new Map<string, string>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<string, { tree: string; message: string; parents: string[] }>();
  branches = new Map<string, string>();
  pulls: { number: number; state: string; title: string; body: string; head: string; base: string; merged_at?: string; merged_by?: { login: string }; closed_at?: string }[] = [];
  requests: { method: string; path: string; authorization?: string }[] = [];
  /** By "POST /pulls". Each is used once */
  failures = new Map<string, Failure>();
  url = '';
  private server?: Server;

  constructor() {
    this.branches.set('main', this.commit(new Map([['README.md', 'hello']]), 'first', []));
  }

  commit(files: Map<string, string>, message: string, parents: string[]): string {
    const tree = new Map([...files].map(([path, content]) => [path, this.blob(content)]));
    return this.commitTree(this.tree(tree), message, parents);
  }

  /** Adds a commit with these files on top of a branch, as if someone pushed it. */
  push(branch: string, files: Record<string, string>): void {
    const from = this.branches.get(branch) || this.branches.get('main')!;
    const all = new Map(this.trees.get(this.commits.get(from)!.tree));
    Object.entries(files).forEach(([path, content]) => all.set(path, this.blob(content)));
    this.branches.set(branch, this.commitTree(this.tree(all), 'pushed', [from]));
  }

  read(branch: string, path: string): string | undefined {
    return this.blobs.get(this.trees.get(this.commits.get(this.branches.get(branch)!)!.tree)!.get(path)!);
  }

  get writes() {
    return this.requests.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`);
  }

  private blob(content: string) {
    const id = blobSha(content);
    this.blobs.set(id, content);
    return id;
  }
  private tree(entries: Map<string, string>) {
    const id = sha(JSON.stringify([...entries].sort()));
    this.trees.set(id, entries);
    return id;
  }
  private commitTree(tree: string, message: string, parents: string[]) {
    const id = sha(JSON.stringify([tree, message, parents, this.commits.size]));
    this.commits.set(id, { tree, message, parents });
    return id;
  }
  private changes(branch: string) {
    const filesOf = (name: string) => this.trees.get(this.commits.get(this.branches.get(name)!)!.tree)!;
    const main = filesOf('main');
    return [...filesOf(branch)].filter(([path, id]) => main.get(path) !== id).map(([filename, id]) => ({ filename, sha: id, status: main.has(filename) ? 'modified' : 'added' }));
  }

  async start(): Promise<void> {
    const app = express().use(express.json({ limit: '5mb' }));
    const repo = express.Router();
    app.use((req, res, next) => {
      const path = req.path.replace('/repos/owner/repo', '');
      this.requests.push({ method: req.method, path, authorization: req.get('authorization') });
      const failure = this.failures.get(`${req.method} ${path}`);
      if (!failure) return next();
      this.failures.delete(`${req.method} ${path}`);
      const fail = () => res.status(failure.status).set(failure.headers || {});
      if (!failure.afterwards) return fail().json(failure.body || { message: 'failed' });
      const json = res.json.bind(res);
      res.json = () => (fail(), json({ message: 'failed' }));
      next();
    });
    app.use('/repos/owner/repo', repo);

    repo.get('/git/ref/heads/*', (req, res) => {
      const id = this.branches.get((req.params as any)[0]);
      if (!id) return res.status(404).json({ message: 'Not Found' });
      res.json({ object: { sha: id, type: 'commit' } });
    });
    repo.get('/git/commits/:sha', (req, res) => res.json({ sha: req.params.sha, tree: { sha: this.commits.get(req.params.sha)!.tree } }));
    repo.get('/git/trees/:sha', (req, res) => res.json({ truncated: false, tree: [...this.trees.get(req.params.sha)!].map(([path, id]) => ({ path, sha: id, type: 'blob' })) }));
    repo.get('/git/blobs/:sha', (req, res) => res.json({ encoding: 'base64', content: Buffer.from(this.blobs.get(req.params.sha)!).toString('base64') }));
    repo.post('/git/trees', (req, res) => {
      const entries = new Map(this.trees.get(req.body.base_tree));
      req.body.tree.forEach(({ path, content }: any) => entries.set(path, this.blob(content)));
      res.status(201).json({ sha: this.tree(entries) });
    });
    repo.post('/git/commits', (req, res) => res.status(201).json({ sha: this.commitTree(req.body.tree, req.body.message, req.body.parents) }));
    repo.post('/git/refs', (req, res) => {
      if (!req.body.ref || !req.body.sha) return res.status(422).json({ message: 'Invalid request' });
      const branch = req.body.ref.replace('refs/heads/', '');
      if (this.branches.has(branch)) return res.status(422).json({ message: 'Reference already exists' });
      this.branches.set(branch, req.body.sha);
      res.status(201).json({});
    });
    repo.get('/compare/:range', (req, res) => res.json({ files: this.changes(req.params.range.split('...')[1]) }));
    const show = (pull: (typeof this.pulls)[number]) => ({ ...pull, html_url: `https://github.test/pull/${pull.number}`, head: { ref: pull.head }, base: { ref: pull.base } });
    repo.get('/pulls', (req, res) => {
      const { head, page, per_page: size } = req.query as Record<string, string>;
      const open = this.pulls.filter((pull) => pull.state === 'open' && (!head || `owner:${pull.head}` === head));
      res.json(open.slice((+page - 1) * +size, +page * +size).map(show));
    });
    repo.get('/pulls/:number', (req, res) => res.json(show(this.pulls.find((pull) => pull.number === +req.params.number)!)));
    repo.get('/pulls/:number/files', (req, res) => res.json(this.changes(this.pulls.find((pull) => pull.number === +req.params.number)!.head)));
    repo.post('/pulls', (req, res) => {
      const { head, base, title, body } = req.body;
      if (!head || !base || !title) return res.status(422).json({ message: 'Invalid request' });
      if (this.pulls.some((pull) => pull.state === 'open' && pull.head === head)) return res.status(422).json({ message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] });
      const pull = { number: this.pulls.length + 1, state: 'open', title, body, head, base };
      this.pulls.push(pull);
      res.status(201).json(show(pull));
    });
    await new Promise<void>((resolve) => (this.server = app.listen(0, '127.0.0.1', resolve)));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  stop(): Promise<unknown> {
    return new Promise((resolve) => this.server!.close(resolve));
  }
}
