/** Name or ID of the Jira custom field that holds the Application. Unset means there is no Application level. */
export function getApplicationField(): string | undefined {
  return process.env.JIRA_APPLICATION_FIELD?.trim() || undefined;
}

/** JQL that tells test cases apart from other issues. */
export function getTestCaseJql(): string {
  return process.env.JIRA_TEST_CASE_JQL?.trim() || 'labels = "test-case"';
}
