/**
 * A value the Jira test case needs but does not state, such as a username.
 * Set it as TEST_DATA_<NAME> in backend/.env, so that it is never written into a script.
 */
export function testData(name: string): string {
  const value = process.env[`TEST_DATA_${name}`];
  if (!value) throw new Error(`Test data is missing. Set TEST_DATA_${name} in backend/.env`);
  return value;
}
