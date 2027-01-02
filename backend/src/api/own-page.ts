import { NextFunction, Request, Response } from 'express';

const DEVELOPMENT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** Address of the UI, when the backend does not serve it itself. */
export const getAppOrigins = (): string[] => (process.env.APP_ORIGIN?.trim() ? [process.env.APP_ORIGIN.trim().replace(/\/+$/, '')] : DEVELOPMENT_ORIGINS);

/** Other websites open in the same browser must not be able to change anything. Requests without an origin do not come from a page. */
export function requireOwnPage(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (!origin || getAppOrigins().includes(origin)) return next();
  try {
    if (new URL(origin).host === req.get('host')) return next();
  } catch {
    // "null" and other values that are not an address
  }
  res.status(403).json({ error: 'This can only be done in the app itself' });
}
