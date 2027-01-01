/** Signed-in sessions. They are held in memory, so a restart signs everyone out. */
import { createHash, randomBytes } from 'crypto';

export const IDLE_MS = 2 * 60 * 60 * 1000;
export const MAX_MS = 12 * 60 * 60 * 1000;

interface Session {
  userId: string;
  createdAt: number;
  usedAt: number;
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export class Sessions {
  private sessions = new Map<string, Session>();

  constructor(private now = Date.now) {}

  /** Returns the token for the cookie. Only its hash is kept. */
  start(userId: string): string {
    this.removeExpired();
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(digest(token), { userId, createdAt: this.now(), usedAt: this.now() });
    return token;
  }

  /** The user of a session that is still valid, and counts as using it. */
  find(token?: string): string | undefined {
    const session = token ? this.sessions.get(digest(token)) : undefined;
    if (!session || this.isExpired(session)) return undefined;
    session.usedAt = this.now();
    return session.userId;
  }

  end(token?: string): void {
    if (token) this.sessions.delete(digest(token));
  }

  endAllOf(userId: string): void {
    for (const [key, session] of this.sessions) if (session.userId === userId) this.sessions.delete(key);
  }

  private isExpired = ({ createdAt, usedAt }: Session) => this.now() - usedAt > IDLE_MS || this.now() - createdAt > MAX_MS;

  private removeExpired(): void {
    for (const [key, session] of this.sessions) if (this.isExpired(session)) this.sessions.delete(key);
  }
}
