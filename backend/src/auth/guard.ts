/** Decides for every request who sends it and whether they may. */
import { NextFunction, Request, Response } from 'express';
import { AuditLog } from '../audit/audit-log';
import { logger } from '../utils/logger';
import { findRule, Permission, PERMISSIONS } from './permissions';
import { Sessions } from './sessions';
import { User, UserStore } from './user-store';

const COOKIE = 'qa_session';

export function readToken(req: Request): string | undefined {
  const pair = (req.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

/** Scripts on a page cannot read the cookie, and other websites cannot make the browser send it. */
const cookieOptions = () => ({ httpOnly: true, sameSite: 'strict' as const, path: '/', secure: /^https:/.test(process.env.APP_ORIGIN?.trim() || '') });
export const setToken = (res: Response, token: string) => res.cookie(COOKIE, token, cookieOptions());
export const clearToken = (res: Response) => res.clearCookie(COOKIE, cookieOptions());

/** The user the guard let through. Throws when a route is used without the guard, so that nothing is recorded without a name. */
export function getUser(res: Response): User {
  const user = res.locals.user as User | undefined;
  if (!user) throw new Error('This request was not checked for a signed-in user');
  return user;
}
export const getActor = (res: Response): string => getUser(res).username;

export const can = (user: User, permission: Permission): boolean => PERMISSIONS[user.role].includes(permission);

/** What a request was about, without any script, password or comment. */
function describeTarget({ path, body }: Request): string {
  const { issueKeys, environment, fileName, username } = body || {};
  const parts = [path, Array.isArray(issueKeys) && issueKeys.slice(0, 50).join(', '), environment, fileName, username];
  return parts.filter((part) => typeof part === 'string' && part).join(' · ');
}

export class Guard {
  constructor(
    private users: UserStore,
    private sessions: Sessions,
    private audit: AuditLog
  ) {}

  /** Role and status are read each time, so a change applies at once. */
  findUser(req: Request): User | undefined {
    const id = this.sessions.find(readToken(req));
    const user = id ? this.users.get(id) : undefined;
    return user?.isActive ? user : undefined;
  }

  requireUser = (req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    const user = this.findUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in first', code: 'signed-out' });
    res.locals.user = user;
    next();
  };

  requirePermission = (req: Request, res: Response, next: NextFunction) => {
    const user = getUser(res);
    const { permission, action } = findRule(req.method, req.path);
    if (user.mustChangePassword && !/^\/auth\//i.test(req.path)) {
      return res.status(403).json({ error: 'Change your password first', code: 'password-change-needed' });
    }
    const target = describeTarget(req);
    try {
      if (!can(user, permission)) {
        this.audit.add({ actor: user.username, action: 'refused', target: `${req.method} ${target}`, details: `Needs "${permission}"` });
        return res.status(403).json({ error: 'Your role does not allow this', code: 'not-allowed' });
      }
      if (action) {
        this.audit.add({ actor: user.username, action, target });
        res.on('finish', () => this.addFailure(user, action, target, res.statusCode));
      }
    } catch (error) {
      logger.error('The activity log cannot be written', error instanceof Error ? error.message : error);
      return res.status(503).json({ error: 'The activity log cannot be written, so nothing was done. Check the free disk space' });
    }
    next();
  };

  private addFailure(user: User, action: string, target: string, status: number): void {
    if (status < 400) return;
    try {
      this.audit.add({ actor: user.username, action: `${action}-failed`, target, details: `Status ${status}` });
    } catch (error) {
      logger.error('The activity log cannot be written', error instanceof Error ? error.message : error);
    }
  }
}
