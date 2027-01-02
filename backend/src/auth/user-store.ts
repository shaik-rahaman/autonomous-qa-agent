/** Accounts, in one file that only the owner of the backend can read. Passwords are stored as scrypt hashes. */
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { writeFileAtomically } from '../utils/atomic-write';
import { findPasswordProblem, hashPassword } from './password';
import { isRole, Role, ROLES } from './permissions';

export interface User {
  id: string;
  /** Written into records and pull requests. It never changes, and an account is never deleted, so it always means the same person */
  username: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  passwordHash: string;
}

export class UserError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
  }
}

// Used in records for something other than a person
const RESERVED = ['local', 'system', 'unknown'];

export class UserStore {
  private memory: User[] = [];

  /** Without a folder, accounts are kept in memory only. */
  constructor(private folder?: string) {}

  /** Read each time, because create-admin writes the file while the backend runs. */
  list(): User[] {
    if (!this.folder) return this.memory;
    const file = this.file();
    if (!fs.existsSync(file)) return [];
    const users = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!Array.isArray(users)) throw new Error(`${file} is damaged. Restore it from a backup`);
    return users;
  }

  get = (id: string): User | undefined => this.list().find((user) => user.id === id);
  findByUsername = (username: unknown): User | undefined => this.list().find((user) => user.username === String(username).trim().toLowerCase());

  async create(input: { username?: unknown; name?: unknown; role?: unknown; password?: unknown }, mustChangePassword = true): Promise<User> {
    const username = String(input.username ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,38}[a-z0-9]$/.test(username)) throw new UserError('The username needs 3 to 40 letters, digits, dots, dashes or underscores, and no @');
    if (RESERVED.includes(username)) throw new UserError(`The username ${username} is reserved`);
    const role = readRole(input.role);
    const name = readName(input.name);
    const passwordHash = await hashNew(input.password, username);
    const user: User = { id: randomUUID(), username, name, role, isActive: true, mustChangePassword, createdAt: new Date().toISOString(), passwordHash };
    // Read after waiting for the hash, so that two requests cannot both add the same username
    const users = this.list();
    if (users.some((other) => other.username === username)) throw new UserError(`The username ${username} is taken`, 409);
    this.write([...users, user]);
    return user;
  }

  async change(id: string, input: { name?: unknown; role?: unknown; isActive?: unknown; password?: unknown }, mustChangePassword = true): Promise<User> {
    const found = this.get(id);
    if (!found) throw new UserError('The account was not found', 404);
    const changes: Partial<User> = {};
    if (input.name !== undefined) changes.name = readName(input.name);
    if (input.role !== undefined) changes.role = readRole(input.role);
    if (input.isActive !== undefined) {
      if (typeof input.isActive !== 'boolean') throw new UserError('isActive must be true or false');
      changes.isActive = input.isActive;
    }
    if (input.password !== undefined) Object.assign(changes, { passwordHash: await hashNew(input.password, found.username), mustChangePassword });
    if (Object.keys(changes).length === 0) throw new UserError('Nothing to change');

    const users = this.list().map((user) => (user.id === id ? { ...user, ...changes } : user));
    if (!users.some((user) => user.role === 'administrator' && user.isActive)) throw new UserError('At least one active administrator is needed', 409);
    this.write(users);
    return users.find((user) => user.id === id)!;
  }

  private file = () => path.join(this.folder!, 'users.json');

  private write(users: User[]): void {
    this.memory = users;
    if (!this.folder) return;
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    writeFileAtomically(this.file(), JSON.stringify(users, null, 1), 0o600);
  }
}

function readRole(value: unknown): Role {
  if (!isRole(value)) throw new UserError(`The role must be one of ${ROLES.join(', ')}`);
  return value;
}

function readName(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > 80) throw new UserError('The name needs 1 to 80 characters');
  return name;
}

async function hashNew(password: unknown, username: string): Promise<string> {
  const problem = findPasswordProblem(password, username);
  if (problem) throw new UserError(problem);
  return hashPassword(password as string);
}
