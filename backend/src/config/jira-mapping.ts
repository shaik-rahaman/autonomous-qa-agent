/** Name or ID of the Jira custom field that holds the Application. Unset means there is no Application level. */
export function getApplicationField(): string | undefined {
  return process.env.JIRA_APPLICATION_FIELD?.trim() || undefined;
}

/** JQL that limits which issues are listed. Unset lists every issue, and the test steps in each one show whether it is a test case. */
export function getTestCaseJql(): string | undefined {
  return process.env.JIRA_TEST_CASE_JQL?.trim() || undefined;
}
