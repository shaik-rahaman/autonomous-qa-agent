/**
 * Signing in, accounts and the activity log
 */
import { Request, Response, Router } from 'express';
import { AuditLog } from '../audit/audit-log';
import { clearToken, getActor, getUser, Guard, readToken, setToken } from '../auth/guard';
import { isPasswordCorrect } from '../auth/password';
import { PERMISSIONS } from '../auth/permissions';
import { Sessions } from '../auth/sessions';
import { SignInLimit } from '../auth/sign-in-limit';
import { User, UserError, UserStore } from '../auth/user-store';
import { logger } from '../utils/logger';

const LISTED_ENTRIES = 200;

export interface AuthServices {
  users: UserStore;
  sessions: Sessions;
  audit: AuditLog;
  guard: Guard;
  limit: SignInLimit;
}

const toPublic = ({ passwordHash: _hash, ...user }: User) => user;
const toSession = (user: User) => ({ ...toPublic(user), permissions: PERMISSIONS[user.role] });

const handle = (action: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    await action(req, res);
  } catch (error) {
    if (error instanceof UserError) return res.status(error.status).json({ error: error.message });
    logger.error('Account request failed', error instanceof Error ? error.message : error);
    res.status(500).json({ error: 'The request failed. See the log of the backend' });
  }
};

/** Routes that work without being signed in. */
export function createSignInRouter({ users, sessions, audit, guard, limit }: AuthServices): Router {
  const router = Router();

  /** GET /auth/session - who is signed in */
  router.get('/auth/session', (req: Request, res: Response) => {
    const user = guard.findUser(req);
    res.set('Cache-Control', 'no-store').json({ user: user && toSession(user), needsSetup: !user && users.list().length === 0 });
  });

  /** POST /auth/login { username, password } */
  router.post('/auth/login', handle(async (req, res) => {
    const username = String(req.body?.username ?? '').trim().toLowerCase().slice(0, 60);
    const address = req.ip || '';
    const wait = limit.getWait(username, address);
    if (wait) return res.status(429).set('Retry-After', String(wait)).json({ error: `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minutes` });
    limit.count(username, address);

    const user = users.findByUsername(username);
    const isCorrect = await isPasswordCorrect(req.body?.password, user?.passwordHash);
    if (!user || !isCorrect || !user.isActive) {
      // What was typed as an unknown username can be a password, so it is not recorded
      audit.add({ actor: user ? user.username : 'unknown', action: 'sign-in-failed', target: address });
      return res.status(401).json({ error: 'The username or password is wrong' });
    }
    limit.clear(username, address);
    audit.add({ actor: user.username, action: 'sign-in', target: address });
    sessions.end(readToken(req));
    setToken(res, sessions.start(user.id));
    res.json({ user: toSession(user) });
  }));

  return router;
}

/** Routes behind the guard. */
export function createAccountRouter({ users, sessions, audit, limit }: AuthServices): Router {
  const router = Router();

  router.post('/auth/logout', handle(async (req, res) => {
    sessions.end(readToken(req));
    clearToken(res);
    audit.add({ actor: getActor(res), action: 'sign-out' });
    res.json({});
  }));

  /** POST /auth/password { currentPassword, newPassword } - signs out everywhere else */
  router.post('/auth/password', handle(async (req, res) => {
    const user = getUser(res);
    const { currentPassword, newPassword } = req.body || {};
    const address = req.ip || '';
    if (limit.getWait(user.username, address)) throw new UserError('Too many failed attempts. Try again later');
    limit.count(user.username, address);
    if (!(await isPasswordCorrect(currentPassword, user.passwordHash))) throw new UserError('The current password is wrong');
    limit.clear(user.username, address);
    if (currentPassword === newPassword) throw new UserError('Choose a password that differs from the current one');
    const changed = await users.change(user.id, { password: newPassword }, false);
    audit.add({ actor: user.username, action: 'change-own-password' });
    sessions.endAllOf(user.id);
    setToken(res, sessions.start(user.id));
    res.json({ user: toSession(changed) });
  }));

  router.get('/users', handle(async (_req, res) => res.json({ users: users.list().map(toPublic) })));

  /** POST /users { username, name, role, password } - the password must be changed at the first sign-in */
  router.post('/users', handle(async (req, res) => res.status(201).json(toPublic(await users.create(req.body || {})))));

  /** PATCH /users/:id { name?, role?, isActive?, password? } */
  router.patch('/users/:id', handle(async (req, res) => {
    const { name, role, isActive, password } = req.body || {};
    if (password !== undefined && req.params.id === getUser(res).id) throw new UserError('Change your own password in the account menu');
    const user = await users.change(req.params.id, { name, role, isActive, password });
    const changes = [role && `role ${role}`, isActive !== undefined && (isActive ? 'activated' : 'deactivated'), password && 'password reset', name && 'name'].filter(Boolean);
    audit.add({ actor: getActor(res), action: 'changed-user', target: user.username, details: changes.join(', ') });
    if (password !== undefined || isActive === false) sessions.endAllOf(user.id);
    res.json(toPublic(user));
  }));

  /** GET /audit - the newest entries, and whether the log is complete */
  router.get('/audit', handle(async (_req, res) => res.json(audit.read(LISTED_ENTRIES))));

  return router;
}
