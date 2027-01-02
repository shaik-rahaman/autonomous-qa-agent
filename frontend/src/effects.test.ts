import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>('./**/*.tsx', { query: '?raw', import: 'default', eager: true });

describe('effects', () => {
  // React calls whatever an effect returns. Browser functions may start to return something:
  // scrollIntoView returns a promise in newer versions of Chrome, which left the page blank after signing in
  it('return nothing by accident', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    const risky = Object.entries(sources).flatMap(([file, text]) => (text.match(/use(?:Layout)?Effect\(\(\) => (?!\{|void ).*/g) || []).map((line) => `${file}: ${line}`));
    expect(risky).toEqual([]);
  });
});
