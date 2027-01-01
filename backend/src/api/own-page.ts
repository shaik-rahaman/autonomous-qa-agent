import { NextFunction, Request, Response } from 'express';

/** Other websites open in the same browser must not be able to decide or publish. Requests without an origin do not come from a page. */
export function requireOwnPage(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const { host, hostname } = new URL(origin);
    if (host === req.get('host') || ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return next();
  } catch {
    // "null" and other values that are not an address
  }
  res.status(403).json({ error: 'This can only be done in the app itself' });
}
