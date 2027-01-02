/** Creates an administrator, or gives an existing account a new password. Run with "npm run create-admin". */
import 'dotenv/config';
import path from 'path';
import readline from 'readline';
import { dataFolder } from './api/job-routes';
import { AuditLog } from './audit/audit-log';
import { UserError, UserStore } from './auth/user-store';
import { loadKey, Sealer } from './store/seal';

const input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = input[Symbol.asyncIterator]();

async function ask(question: string, isHidden = false): Promise<string> {
  process.stdout.write(question);
  // readline repeats what is typed, which must not show a password
  const output = input as unknown as { _writeToOutput: (text: string) => void };
  const write = output._writeToOutput;
  if (isHidden) output._writeToOutput = () => undefined;
  const { value } = await lines.next();
  output._writeToOutput = write;
  if (isHidden) process.stdout.write('\n');
  return value ?? '';
}

async function main() {
  const folder = dataFolder('');
  const users = new UserStore(path.join(folder, 'users'));
  const audit = new AuditLog(new Sealer(loadKey(path.join(folder, 'keys')), 'audit'), path.join(folder, 'audit'));

  const username = await ask('Username (shown in records and pull requests, no email address): ');
  const existing = users.findByUsername(username);
  if (existing) console.log(`${existing.username} exists. It becomes an active administrator with the new password.`);
  const name = existing ? existing.name : await ask('Name: ');
  const password = await ask('Password (at least 12 characters, not shown): ', true);
  if ((await ask('Password again: ', true)) !== password) throw new UserError('The passwords differ');

  const user = existing
    ? await users.change(existing.id, { password, role: 'administrator', isActive: true }, false)
    : await users.create({ username, name, role: 'administrator', password }, false);
  audit.add({ actor: 'system', action: existing ? 'reset-administrator' : 'create-administrator', target: user.username, details: 'With create-admin on this computer' });
  console.log(`${user.username} can sign in now.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => input.close());
