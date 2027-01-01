import { NextFunction, Request, Response } from 'express';
import { Role } from '../permissions';

/** Stands in for the guard in tests of single routers. app.test.ts covers the guard itself. */
export const signedIn = (username = 'tester', role: Role = 'administrator') => (_req: Request, res: Response, next: NextFunction) => {
  res.locals.user = { id: username, username, name: username, role, isActive: true, mustChangePassword: false };
  next();
};
