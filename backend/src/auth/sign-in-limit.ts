/** Slows down guessing of passwords. */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10_000;

export class SignInLimit {
  private failures = new Map<string, number[]>();

  constructor(private now = Date.now) {}

  /** Seconds to wait, or 0. An address is allowed more failures than a username, because people share addresses. */
  getWait(username: string, address: string): number {
    return Math.max(this.waitFor(`user ${username}`, 5), this.waitFor(`address ${address}`, 30));
  }

  /** Counted before the password is checked, so that many requests at once do not get around it. */
  count(username: string, address: string): void {
    if (this.failures.size > MAX_ENTRIES) for (const key of this.failures.keys()) if (this.recent(key).length === 0) this.failures.delete(key);
    for (const key of [`user ${username}`, `address ${address}`]) this.failures.set(key, [...this.recent(key), this.now()]);
  }

  clear(username: string, address: string): void {
    this.failures.delete(`user ${username}`);
    this.failures.set(`address ${address}`, this.recent(`address ${address}`).slice(0, -1));
  }

  private recent = (key: string) => (this.failures.get(key) || []).filter((at) => this.now() - at < WINDOW_MS);

  private waitFor(key: string, allowed: number): number {
    const recent = this.recent(key);
    return recent.length < allowed ? 0 : Math.ceil((recent[recent.length - allowed] + WINDOW_MS - this.now()) / 1000);
  }
}
