/** Names that arrive over HTTP and end up in file paths are checked here. */
export function isSafeSpecFileName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9._-]*\.spec\.(ts|js)$/.test(value);
}
