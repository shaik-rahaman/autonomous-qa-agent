import fs from 'fs';

/** Writes beside the file and then renames, so a crash leaves either the old content or the new one. */
export function writeFileAtomically(file: string, content: string, mode?: number): void {
  const temporary = `${file}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf-8', mode });
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
