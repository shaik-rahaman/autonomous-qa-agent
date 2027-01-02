import { randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const derive = promisify<string, Buffer, number, { N: number; r: number; p: number; maxmem: number }, Buffer>(scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3 };
const LENGTH = 32;
export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 128;

export function findPasswordProblem(password: unknown, username: string): string | undefined {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters`;
  if (password.length > MAX_PASSWORD) return `The password can have at most ${MAX_PASSWORD} characters`;
  if (password.toLowerCase().includes(username.toLowerCase())) return 'The password must not contain the username';
  if (new Set(password).size < 5) return 'The password needs at least 5 different characters';
  return undefined;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password.normalize('NFKC'), salt, LENGTH, { ...COST, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

// Checked for unknown usernames, so that an answer takes as long as for known ones
let dummy: Promise<string> | undefined;

export async function isPasswordCorrect(password: unknown, hash?: string): Promise<boolean> {
  const given = typeof password === 'string' ? password.slice(0, MAX_PASSWORD) : '';
  const [, N, r, p, salt, key] = (hash || (await (dummy ??= hashPassword(randomBytes(16).toString('hex'))))).split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(given.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, expected) && !!hash && given === password;
}
