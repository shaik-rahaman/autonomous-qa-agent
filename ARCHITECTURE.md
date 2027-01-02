# Architecture

This document describes the Autonomous QA Agent as it works today, and the target design for the enterprise QA platform. The "Target architecture" section describes the whole platform; "Delivery phases" shows what is built.

The diagrams in [architecture/](architecture/) show the original design intent. Where they differ from this document, this document follows the code.

## Current architecture

```mermaid
flowchart TB
  UI["frontend/<br/>React + Vite, port 5173"] -->|/api| GUARD["Guard<br/>session, role, activity log"] --> API["backend/<br/>Express, port 3000"]
  GUARD --> ACCESS[("Accounts and activity log<br/>backend/data/users, audit")]

  API --> JR[jira-routes] --> JC[JiraClient] --> Jira[(Jira Cloud)]
  JR --> JM[JiraMapper + JiraParser]

  API --> AE[AgentExecutor]
  AE --> GS[GherkinService] --> Groq[(Groq LLM)]
  AE --> MCP["MCPClient<br/>launches Chromium directly"]
  AE --> LLM[LLMService] --> Groq
  AE --> FM[CodeValidator + FileManager]
  FM --> FILES["pw-ai-agents/tests/ui/generated"]

  API --> JOBS["GenerationJobs and ExecutionJobs"] --> STORE[("Job history<br/>backend/data/jobs")]
  JOBS -->|generate| TCG["Test case generator"] --> FILES
  TCG --> Groq
  TCG --> JC
  JOBS -->|start page| MCP
  JOBS -->|execute| ORCH

  API -->|single run| ORCH[runWithLangChain] --> EXE[executorService] --> PW["Playwright CLI<br/>run in pw-ai-agents/"]
  PW --> FILES
  ORCH -->|locator failure only| HEAL[Self-healing] --> MCP
  HEAL --> Groq
  HEAL -->|retry with healed copy| EXE
  JOBS -->|healed copy passed| REV["ReviewService<br/>a person approves or rejects"] --> RSTORE[("Reviews<br/>backend/data/reviews")]
  API --> REV
  REV -->|approved only| FILES
  API --> PUB["PublicationService<br/>a person confirms a preview"] -->|branch, commit, pull request| GH[(GitHub)]
  FILES --> PUB
  PUB --> PSTORE[("Pull request records<br/>backend/data/publications")]
```

### Folders

| Folder | Role |
|---|---|
| `frontend/` | React UI with one page per step of the work: Jira & Test Cases, Script Generation, Test Execution, Self-Healing, Reports, GitHub Integration and Administration. State is in Zustand |
| `backend/src/api/` | HTTP routes |
| `backend/src/auth/` | Accounts, passwords, sessions, roles and the guard in front of every route |
| `backend/src/audit/` | Activity log |
| `backend/src/jira/` | Jira client, issue mapper and step parser |
| `backend/src/providers/` | `TestManagementProvider` interface and its Jira implementation |
| `backend/src/agent/` | Generation from typed steps: Gherkin and Playwright code |
| `backend/src/jobs/` | Background generation and execution for one or more Jira test cases, and the checks on each script |
| `backend/src/store/` | Job history, reviews and pull request records on disk, with their signatures |
| `backend/src/review/` | Review of healed scripts: differences, decisions and replacement of the saved script |
| `backend/src/github/` | Pull requests: publishing rules, credential scan, GitHub client and pull request text |
| `backend/src/config/` | Environment, Jira mapping, healing and LLM settings |
| `backend/src/agents/self-healing/` | Error classification, selector suggestions and healing pipeline |
| `backend/src/orchestrator/` | Run, heal and retry sequence |
| `backend/src/execution/` | Runs Playwright and stores results |
| `backend/src/mcp/` | Reads page elements using a Playwright browser |
| `pw-ai-agents/` | Playwright project and generated tests. Also holds an older API server on port 3001 that the UI does not call. It has no sign-in, so do not start it |
| `shared/` | Types and a logger that no package currently imports |

### Main flows

1. **Select:** the UI lists projects, modules and every issue of the project from Jira. Issues with test steps can be selected, in any number. The selection is held in `useWorkspace`, and survives filtering, changing pages and reloading the tab.
2. **Fetch:** `POST /api/jira/fetch-issue` reads one issue and converts it to numbered steps.
3. **Generate:** `POST /api/jobs/generate` generates scripts for one or more Jira test cases, in the background. `POST /api/generate-test` still generates one script from typed steps: it creates Gherkin, reads the target page, generates Playwright code, validates it and saves both files.
4. **Execute:** `POST /api/jobs/execute` runs generated scripts, scripts from the GitHub repository, or both, in STAGE or UAT, in the background. `POST /api/execute` still runs one spec and responds when it has finished. Both use the same run, heal and retry sequence, described below.
5. **Review:** a person compares the healed copy with the saved script, then approves or rejects it. See [Reviewing healed scripts](#reviewing-healed-scripts).
6. **Publish:** a person previews tested scripts and confirms a pull request. See [Publishing to GitHub](#publishing-to-github).

Each run writes its report, results and failure page to `pw-ai-agents/runs/<execution-id>/`; the newest 200 are kept. The failure page is recorded by `pw-ai-agents/support/qa-test.ts`, which `tsconfig.run.json` puts in place of `@playwright/test` without changing the specs.

`runWithLangChain` is a fixed sequence. It uses LangChain tool wrappers, but no model decides the order of steps. `MCPClient` does not connect to an MCP server; `MCP_SERVER_URL` is stored but unused.

### Generating from Jira test cases

`POST /api/jobs/generate` takes issue keys and a start URL, and returns at once. `GenerationJobs` then handles one test case at a time, so a failure does not stop the others:

1. `readTestSteps` reads the listed steps and expected results, without rewording, merging or dropping any. A test case without listed steps fails.
2. `PageExplorer` reads the start page once per job. If it cannot be read, nothing is generated. If that page has a sign-in form and the environment has `USERNAME` and `PASSWORD` test data, it signs in once and also reads the page behind it and up to three pages whose links the steps name. It presses no other button and sends no other form.
3. `readProjectContext` reads the Playwright project: configuration, helpers, page objects and fixtures. Scripts use them where they fit. Helpers that wait for a fixed time, open a fixed address or need a CSS selector are left out, and the UI says why.
4. The LLM writes only the code inside each step, with locators in this order: role, label, placeholder, test ID, ID or name, other CSS. XPath is refused. `buildSpec` writes the rest: one `test.step` per Jira step, titled with Jira's wording.
5. If Jira states the same result twice in a row, and both steps have the same check, they become one `test.step` titled with both texts. The `.feature` file keeps both lines.
6. `buildSpec` rejects the script if a step has no code, a sign-in step does not sign in, an expected result is not checked, a typed value is not in Jira, a failure could be hidden, or it does not compile against `pw-ai-agents`. The LLM gets one more attempt with the reasons.
7. Only an accepted script is saved, as `<issue key>.spec.ts`, with a `.feature` file built directly from the Jira steps. Each file ends with a checksum. If an existing file was edited since it was generated, it is first copied to a `.bak` file beside it, and the UI says so.

- **Test data:** a value Jira does not state, such as a password, becomes `testData("PASSWORD")`. It is read from `backend/.env` when the script runs; see [Environments](#environments).
- **Pages that were not read:** steps that use elements found on none of the inspected pages are listed for a person to check.
- **Editing:** a person can edit both files in the UI. `findScriptProblems` refuses code that leaves the browser page, such as file or process access, and the earlier version is kept as a `.bak` file. An edited script has to pass a run before it can be published.

### Environments

STAGE and UAT are set up in `backend/.env`; `backend/.env.example` lists every setting. Restart the backend after changing it. At startup it logs what is not available, and why, without showing any value.

| Setting | Meaning |
|---|---|
| `STAGE_BASE_URL`, `UAT_BASE_URL` | Address of the application. An environment without one cannot be selected |
| `STAGE_TEST_DATA_<NAME>`, `UAT_TEST_DATA_<NAME>` | Value of `testData("<NAME>")` in that environment only |
| `TEST_DATA_<NAME>` | Value used by every environment that does not set its own |

- **One script for both:** when a script is generated with an environment selected, its addresses are written relative to it, such as `./login`.
- **Secrets:** `GET /api/environments` returns names and addresses only. A test process receives neither the backend's own keys nor the data of another environment.
- **No default:** the UI never selects an environment by itself, and a script with relative addresses does not run without one.

### Running Jira test cases

`ExecutionJobs` runs one test case at a time and continues after a failure. Cancelling stops the test in progress.

Before a run, the script is refused if:

- it is missing, or contains a test for another test case
- it opens an address outside the selected environment, or one that cannot be checked
- test data it needs is not set

A pass is accepted only if Playwright's report shows that this test case was run.

### Running scripts from GitHub

`RepositoryScripts` reads the base branch of the configured repository into `backend/data/repository/`, which Git ignores. A script runs from that copy, so neither the repository nor the local Playwright project changes. It is refused, with the reason, if it opens an address outside the environment or one that cannot be checked. When one of its locators is healed, the result shows the change, but it is not put up for review: change the script in the repository.

### Failure types and healing

`classifyFailure` reads Playwright's report and names the kind of failure. This applies to every run, including single runs and the Healing Lab.

| Type | Meaning | Healed |
|---|---|---|
| `locator` | An element to act on was not found, or several matched | Yes, once |
| `assertion` | An expected result was not met: a possible application defect | Never |
| `application` | The page did not open, returned HTTP 5xx, or blocked the action, for example with a disabled button | Never |
| `script` | The test could not run as written | Never |
| `unknown` | Anything else | Never |

Two locator failures are not healed, because healing would change a check:

- a check in the test uses the same selector as the failed step
- the ambiguous locator is inside a check

The result says why a locator failure was not healed. `getBy…()` locators are healed by `semantic-healer.ts`: the closest element by its text, or else the one the LLM picks from the elements on the page.

**Healed copies:** healing writes a copy of the script with one selector replaced, named `temp-healed-<run id>-<script name>`, to the generated scripts folder, and runs it once. The copy is deleted after that run. Healing never changes the saved script, so the next run starts from the saved script again unless the change was approved.

**Healed results:** when the copy passes, the item has the status `passed` and also records the failed original run, the healed run and both selectors. The status says only how the run went. Whether a person accepted the change is recorded separately, in a review.

### Reviewing healed scripts

`ReviewService` creates a review when the healed copy of a saved script passes, in an execution job or a single run. Pasted scripts and the Healing Lab get no review, because they have no saved script to update. The review keeps both versions of the script, the failure and the two run IDs.

| Review status | Meaning |
|---|---|
| `pending` | Waiting for a person. The saved script is unchanged |
| `approved` | A person accepted the change, and the saved script was replaced |
| `rejected` | A person refused the change and gave a reason. The saved script is unchanged |
| `superseded` | A newer run of the same script was healed, so only the newer review can be decided |

**Showing both statuses:** the run status and the review status are stored apart, and a review never changes the run status. Job, execution and history responses return `status`, `review` and an `outcome` that combines them. The UI, the history counts and the top of the run's report show the outcome. Where Playwright's own count is also shown for a healed test, it is labelled as the raw count, because it says nothing about approval:

| Run status | Review | `outcome` | Shown as |
|---|---|---|---|
| `passed` without healing | None | `passed` | Passed |
| `passed` after healing | `pending` | `passed-awaiting-review` | Passed – Awaiting Review |
| `passed` after healing | `approved` | `passed-approved` | Passed – Approved |
| `passed` after healing | `rejected` | `passed-rejected` | Passed – Rejected |
| `passed` after healing | `superseded` | `passed-superseded` | Passed – Superseded |
| `passed` after healing | None: a pasted script, the Healing Lab, or a run from before Phase 5 | `passed-not-reviewed` | Passed – Not Reviewed |
| Any other | None | Same as the run status | Same as the run status |

Approving follows these steps:

1. It is refused if the saved script is missing or differs from the version that was healed, so later edits are never overwritten. The test must be run again.
2. The decision is written to disk. If that fails, the script is not changed.
3. The saved script is copied to a `.bak` file beside it and replaced with the healed version. If that fails, the review goes back to `pending`.
4. The replacement is added to the audit trail. If the backend stops before this step, the record is completed after the restart.

An approved script counts as edited, so generating it again backs it up first.

**Audit trail:** each review lists its events with time, actor and comment. A replacement also records the backup name and the checksums of the script before and after it. Decisions carry the username of the person who made them, and automatic events `system`. Records from before Phase 7 say `local`. Reviews are stored in `backend/data/reviews/<review id>.json`, which Git ignores, and the app never deletes them.

**Keeping healed copies and backups out of Git:** `.gitignore` excludes `temp-healed-*` and `*.bak`, and CI fails if such a file is committed. The copies that the Healing Lab runs (`temp-*` in the generated scripts folder) and their list `.script-map.json` are excluded too, and the GitHub page leaves such files out. Backups stay on disk until someone deletes them.

### Publishing to GitHub

`PublicationService` publishes saved Jira test scripts, with their Gherkin files, as a pull request into `main`. Pasted scripts and scripts from typed steps cannot be published.

**Setup:** create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) and add it to `backend/.env`, then restart the backend.

| Setting | Value |
|---|---|
| `GITHUB_TOKEN` | The token. Under "Repository access", select only `autonomous-qa-agent`. Under "Permissions", give "Contents" and "Pull requests" read and write access |
| `GITHUB_REPOSITORY` | Optional, `owner/name`. The default is `shaik-rahaman/autonomous-qa-agent` |

"Check GitHub access" sends GitHub two empty requests that it must reject, and reads from the answers whether the token has both permissions. Nothing is created. GitHub does not tell an app which repositories a fine-grained token covers, so a person has to check that on GitHub.

The backend removes the token from its environment when it starts, so no test process inherits it. Responses, logs, records and error messages never contain it. Classic tokens are refused, because they cannot be limited to one repository.

**What may be published:** every execution job records a fingerprint (SHA-256) of the script it ran. `assessScript` compares it with the script as it is now:

| Current version of the script | Result |
|---|---|
| Its latest run passed without healing | Allowed, as Passed |
| It is exactly the text of an approved healing, and no later run failed | Allowed, as Passed – Approved |
| It equals a healed copy whose review is pending, rejected or superseded | Refused, even if it was copied in by hand and passed |
| Only a healed copy of it passed | Refused |
| Its latest run failed, it was not run, or it changed since | Refused until it is run again |
| It contains a credential | Refused until the script is generated again or changed, and run again. The script list says so before anyone runs it |

**Preview and confirmation:** the preview shows each changed line, the branch, the title and the text of the pull request, and sends nothing. Its ID stands for all of these and for the person, so each publisher has to open the preview themselves. When the person confirms it, the backend works everything out again from the files and refuses if the ID differs. The text that was checked is the text that is sent.

**Steps after confirmation:**

1. The confirmation is written to `backend/data/publications/<id>.json`. If that fails, nothing is sent.
2. One commit is created on top of the current `main`.
3. A new branch `feature/qa-<issue key or count>-<version>` is created for it. The client has no call that moves, overwrites or merges a branch, and refuses any other branch name.
4. The pull request is opened. Its text has separate sections for execution results with Playwright's raw count, healing activity, human review of healings, and files. It names the publisher and the reviewers by username.

**Duplicates and conflicts:** publishing is refused if an open pull request created by the app already changes one of the files, or if the branch exists with other content. A branch left by an attempt that failed at the last step is used again. If GitHub's answer is lost, the service looks for the pull request before it reports a failure. Only one pull request is created at a time.

**Passwords in Jira steps:** when a step states a password that is configured for the chosen environment, generation writes `<PASSWORD>` in the Gherkin and the step title and `testData("PASSWORD")` in the code, and the LLM never sees the value. Any other password stays as written, because a step may test a wrong one. Such a script cannot be published until the value is replaced with `testData("NAME")`.

**Credential scan:** `findSecrets` looks for known key formats, logins in addresses, passwords in text or typed into a password field, and the passwords and keys set in `backend/.env`. It reports the line and the kind, never the value.

**Audit history:** each record holds the actor, the time, the files, the evidence for each test, the commit and the pull request, and every step including failures. Git ignores the records, and the app never deletes them.

### Access and accounts

Every request needs a signed-in user, except `GET /`, `GET /api/health`, `GET /api/auth/session` and `POST /api/auth/login`. The backend checks each request; the UI only hides what a role cannot do.

| Role | May |
|---|---|
| Administrator | Everything, including accounts, the activity log, pasted scripts and the Healing Lab |
| QA engineer | View, generate and run tests |
| Reviewer | View, approve or reject healed scripts, and create pull requests |

- **Separation:** whoever runs a test does not also approve its healing, unless they are an administrator. Pasted scripts are limited to administrators because they run as code on the backend's computer.
- **Rules:** `auth/permissions.ts` lists what each request needs. A route that is not listed can be read by anyone signed in, and needs an administrator for anything else.
- **First account:** `npm run create-admin` in `backend/`. It also resets a forgotten administrator password.
- **Accounts:** they are deactivated, never deleted, so names in records stay unique. There is always an active administrator. A password set by an administrator must be changed at the first sign-in.
- **Passwords:** at least 12 characters, stored as salted scrypt hashes. After 5 failed attempts for a username, or 30 from one address, signing in is blocked for 15 minutes.
- **Sessions:** they end after 2 hours without use, after 12 hours, when the password is reset, when the account is deactivated, and when the backend restarts. Role changes apply at once. The cookie is `HttpOnly` and `SameSite=Strict`, and `Secure` when `APP_ORIGIN` uses https.
- **Other websites:** requests that change something are accepted only from the app's own address. That is `localhost:5173` in development, or `APP_ORIGIN`.
- **Network:** the backend listens on this computer only, unless `HOST` is set.

**Activity log:** sign-ins, runs, decisions, pull requests, account changes and refused requests are written to `backend/data/audit/activity.jsonl`. An action is logged before it starts, and does not start if that fails. Each line is signed together with the line before it, so the check finds changed, removed or inserted lines. Administrators see the log and the result of the check in the app.

**Signed records:** jobs, reviews and pull request records are signed with the key in `backend/data/keys/record.key`. A record that was changed outside the app, or has no signature, stays visible as "Unverified record". It cannot be approved and does not count as evidence for publishing.

### Job history

`JobStore` writes each generation and execution job to `backend/data/jobs/<job id>.json`, which Git ignores. The newest 200 are kept. A job holds the actor, times, environment, issue keys, results, failures and run IDs. Test data values are replaced by their names, and scripts are not included. If the backend stops during a job, the job is shown as interrupted after the restart and its unfinished items as cancelled.

### Reusable services

| Service | Use |
|---|---|
| `JiraClient`, `JiraMapper`, `JiraParser` | Wrapped by the Jira provider |
| `AgentExecutor`, `GherkinService`, `LLMService`, `CodeValidator` | Remain for generation from typed steps |
| `runWithLangChain`, `executorService` | Called once per test case by the execution job |
| `classifyFailure` | Decides whether a failed run may be healed |
| Healing pipeline and `ErrorClassifier` | Suggest a new selector for a locator failure |
| `ReviewService` | Records decisions on healed scripts and applies approved ones |
| `PublicationService` | Checks, previews and publishes saved scripts |
| Existing UI panels, `useTestAgent`, `apiService` | Remain, with the Jira workspace beside them |

### Dependencies

| Area | In use |
|---|---|
| Backend | Express, axios, groq-sdk, LangChain (core and Groq), Playwright, zod, dotenv |
| Frontend | React 18, Vite, Zustand, axios, Tailwind |
| Tests | Playwright Test in `pw-ai-agents/`, Jest in `backend/`, Vitest in `frontend/` |
| External | Jira Cloud REST v3, Groq API, GitHub REST API |

## Jira configuration

Checked read-only against the configured Jira site on 2027-01-01.

### Where test content is stored

| Content | Location today |
|---|---|
| Title | Issue summary |
| Test steps | A numbered list inside the **description** |
| Expected result | A paragraph in the **description** starting `Expected Result:` |
| Acceptance criteria | No such field exists |

- `JIRA_ACCEPTANCE_CRITERIA_FIELD` can name an acceptance criteria field by ID, for example `customfield_12345`. When set and filled in, it is used before the description.
- No Xray, Zephyr or other test-step field exists.
- Issues GEN-28, GEN-29 and GEN-30 contain structured steps. GEN-1 to GEN-25 are one-sentence user stories.
- There is no "Test" issue type. An issue counts as a test case when its description lists steps. `JIRA_TEST_CASE_JQL` can narrow the list, for example to a label.

### Step extraction

`jira/adf.ts` converts the description to text and keeps every list item on its own line. `JiraParser` then turns it into numbered steps and adds the expected result as the last one. For GEN-28 this gives the five steps and the expected result.

### Issues without steps

A script can only be generated from listed steps. In the project GEN this applied to 4 of 30 issues on 2027-01-01:

| Issues | Steps | Why |
|---|---|---|
| GEN-27 to GEN-30 | 5 to 7 | The description has a numbered list |
| GEN-1 to GEN-25 | None | A user story in one sentence ("As a user, I want to …"), with no list |
| GEN-26 | None | The description is empty |

All 30 are listed, each with its reason. "Prepare" shows the description and takes steps that a person writes. They are copied into the Jira issue by hand, because the app never changes Jira and does not make up steps. They can also be tried without Jira, but such a script cannot be published.

### Project, Application and Module

| Level | Finding | Mapping |
|---|---|---|
| Project | Four projects; only GEN has issues | Jira project |
| Application | No suitable custom field exists | Configurable field, see below |
| Module | GEN has no components. SUP has three, but no issues | Jira Components |

These are settings in `backend/.env`, never hardcoded. Restart the backend after changing them.

| Setting | Meaning | When unset |
|---|---|---|
| `JIRA_APPLICATION_FIELD` | Name or ID of the custom field that holds the Application. It must be a select list or labels field | There is no Application level |
| `JIRA_TEST_CASE_JQL` | JQL that limits which issues are listed | All issues of the project are listed |

- A field that is missing, ambiguous or of an unsupported type is reported as an error.
- Application values are those in use on the project's test cases, because listing every option of a field needs Jira admin rights.
- When Jira has no values for Application or Module, the UI says so and shows all issues of the project.
- At most 5,000 issues are listed. The UI says when there are more.

## Known limitations

| Area | Limitation |
|---|---|
| Generation jobs | An accepted script compiles and covers every step, but only running it proves that its selectors work |
| Generation jobs | Pages that are only reached by pressing a button, or with a second sign-in step, are not read |
| Healing | If a check does not find its element, it is reported as a failed check, even if its locator is what is wrong |
| Healing | `status` is `passed` for every healed pass, whatever its review says. Anything that reads results should use `outcome` |
| Healing | The confidence is how closely the texts or attributes match. A replacement chosen by the LLM has none, and the page says so |
| Healing | If neither the page nor the LLM gives an answer, rule-based guesses are still tried |
| Reviews | A review holds the full script, including any credentials written into it, so the files stay out of Git |
| Reviews | Healed runs from before Phase 5 have no review. Run the test again to get one |
| Execution | Single runs from Test Input, Execute Script and the Healing Lab still wait on one request, up to 15 minutes |
| Execution | Healed scripts from GitHub cannot be approved or published in the app |
| Execution | A job interrupted by a restart is not resumed; its unfinished test cases can be run again |
| Reports | Full reports of the newest 200 runs are kept. They can contain typed test data, so they stay on this machine and out of Git. Links in older reviews stop working when a report is removed |
| Storage | Results of single runs are held in memory, with a partial copy in `/tmp` |
| GitHub | The app cannot check that the token is limited to one repository. That is set on GitHub |
| GitHub | A record shows that a pull request was created, not whether it was merged or closed later |
| GitHub | The credential scan finds common forms. A password in an unusual place can be missed, so the preview still has to be read |
| GitHub | The repository is public, and scripts contain the Jira title, the steps and the start page address |
| GitHub | Runs from before Phase 7 are not signed. Run the test again before publishing it |
| Generation from typed steps | If the page cannot be read, code is generated without page elements, so selectors may be wrong |
| Generation from typed steps | URLs and credentials are written into generated specs, and steps may be reworded |
| Access | Test scripts run with the rights of the backend's operating system user, so a script could read `backend/.env` or the signing key. Generated scripts are checked, pasted ones are not |
| Access | Signatures find edits by someone who does not have the key. Someone with full access to the computer can also replace the key. Deleting the whole log together with its count, or single records, is not noticed |
| Access | Accounts are local to one backend. There is no single sign-on, second factor or password reset by email |
| Access | Without https, passwords cross the network unencrypted. Use a reverse proxy with https before setting `HOST` |
| Access | Usernames of reviewers and publishers appear in public pull requests |

### Tests

| Command in `backend/` | Covers |
|---|---|
| `npm run test:unit` | Unit tests; no network, LLM or browser |
| `RUN_BROWSER_TESTS=true npm run test:unit` | Also runs and heals real specs in Chromium against a local page |
| `RUN_LIVE_TESTS=true npm run test:unit` | Also calls the real LLM and a public website. LLM output varies, so these can fail intermittently |

Browser and live tests need Chromium. Install it once, and again after Playwright is updated:

```bash
(cd backend && npm ci && npx playwright install chromium)
(cd pw-ai-agents && npm ci && npx playwright install chromium)
```

On Linux, add `--with-deps`. Each folder has its own Playwright: the backend uses it to read pages, and `pw-ai-agents` to run scripts. While both have the same version, they share one download. To keep the browsers elsewhere, set `PLAYWRIGHT_BROWSERS_PATH` both when installing and when running. `jest.browser-setup.js` starts Chromium before the first test and stops with these steps if it cannot.

CI (`.github/workflows/ci.yml`) type-checks the backend and `pw-ai-agents`, runs the unit and browser tests, and tests and builds the frontend. It also fails if a healed copy or a backup is committed. `npm test` in `frontend/` runs its unit tests.

## Target architecture

```mermaid
flowchart TB
  UI["React workspace<br/>Project → Application → Module → Test cases → STAGE/UAT"] --> API[Express API]

  API --> TMP[TestManagementProvider] --> JP[JiraProvider] --> JC[Existing Jira services]
  TMP -.future.-> TR[TestRail]

  API --> Q[Job queue]
  Q --> GEN[Test case generator]
  Q --> RUN[Existing runWithLangChain]

  API --> REV[Review service]
  RUN -->|proposed fix| REV
  REV -->|approved only| GH[GitHub service] --> PR[Feature branch → commit → PR]

  Q --> STORE[(Run store)]
  REV --> STORE
  API --> CTX[Guard: user, role, activity log]
```

### Design rules

1. Existing routes and screens keep working. New behaviour is added beside them.
2. Jira is the only provider. A TestRail provider would implement the same interface.
3. Jobs call the existing services once per test case, so one failure does not stop a batch.
4. An execution job runs its tests one at a time. Each run has its own output folder.
5. No mock data. If a page or service cannot be read, the item reports an error.
6. A healed test is shown apart from passed tests. Its fix reaches the saved script only after a person approves it.
7. Failed assertions are never healed, because they may be real product defects.
8. The GitHub service refuses to write to `main` and never merges. Pull requests go to the `autonomous-qa-agent` repository.
9. Secrets stay in environment variables. Files are scanned for credentials before they are published.
10. Jobs, reviews and pull request records carry the username of the person who acted. Every new route gets a rule in `auth/permissions.ts`.

### API routes

Routes added for the platform. Existing routes keep their paths.

| Built | Purpose |
|---|---|
| `GET /api/jira/projects` | List projects |
| `GET /api/jira/projects/:key/applications` | Values of the configured Application field |
| `GET /api/jira/projects/:key/modules` | Jira components |
| `GET /api/jira/test-cases` | Issues with their steps counted, filtered by `project`, `application` and `module` |
| `GET /api/environments` | STAGE and UAT: address, status (`ready`, `incomplete`, `not-set-up`) and the names of settings that are missing, never a value |
| `POST /api/jobs/generate` | Generate scripts for one or more test cases |
| `POST /api/jobs/execute` | Run test cases (`issueKeys`), GitHub scripts (`repositoryPaths`) or both in STAGE or UAT |
| `GET /api/jobs` | The newest 200 generation and execution jobs, optionally for one `issueKey` |
| `GET /api/healings` | Scripts that failed at first, with the original and new locator, confidence, retry, result and review. The newest 500 |
| `GET /api/jobs/:id` | Progress and result of each test case in a job |
| `POST /api/jobs/:id/cancel` | Cancel a job |
| `GET /api/jobs/:id/scripts/:key` | Current script and Gherkin of a test case in a generation job |
| `GET /api/scripts`, `GET /api/scripts/:key` | Scripts on this computer, with their latest result and whether they can be published. The list also has the latest result of each GitHub script |
| `POST /api/scripts/:key` | Save an edit, if it passes the checks |
| `GET /api/project-context` | What generated scripts reuse from the Playwright project |
| `GET /api/repository/scripts`, `GET /api/repository/script` | Scripts on the base branch in GitHub |
| `GET /api/runs/:id` | Steps, errors, log and screenshots of a run |
| `GET /api/settings` | Configuration for administrators: names and addresses, never a secret |
| `GET /api/reviews` | Pending reviews, and the newest 200 decided ones |
| `GET /api/reviews/:id` | Changed lines, audit trail and report links of a review |
| `POST /api/reviews/:id/approve` | Approve, and replace the saved script. The comment is optional |
| `POST /api/reviews/:id/reject` | Reject. A comment is required |
| `GET /api/github` | Whether pull requests can be created, without the token |
| `POST /api/github/check` | Whether GitHub accepts the token and its permissions. Creates nothing |
| `POST /api/github/preview` | What a pull request for these test cases would contain. Sends nothing |
| `POST /api/github/pull-requests` | Create the pull request of a confirmed preview |
| `GET /api/github/pull-requests` | Records of the newest 100 pull requests |
| `POST /api/github/pull-requests/refresh` | Ask GitHub which of them were merged or closed, and add that to the records |
| `GET /api/auth/session` | Who is signed in, and whether the first account is still missing |
| `POST /api/auth/login`, `POST /api/auth/logout` | Sign in and out |
| `POST /api/auth/password` | Change one's own password, which signs out everywhere else |
| `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id` | List, create and change accounts |
| `GET /api/audit` | The newest 200 entries of the activity log, and the result of its check |

### Folder changes

```text
backend/src/
  providers/     TestManagementProvider interface and Jira provider
  config/        Environment, Jira mapping, healing and LLM settings
  jobs/          Generation and execution jobs
  store/         Job history, reviews and pull request records
  review/        Review of healed scripts
  github/        Publishing rules, credential scan, GitHub client and pull requests
  auth/          Accounts, sessions, roles and the guard
  audit/         Activity log
frontend/src/
  pages/                  One file per page
  components/layout/      Navigation
  components/workspace/   Results, reviews and pull requests
  components/account/     Sign-in, account menu and administration
  hooks/                  State of the workspace, environments, jobs, reviews and history
```

No existing folder is moved or renamed.

## Delivery phases

| Phase | Status | Scope |
|---|---|---|
| 0 | Done | Discovery and this document |
| 1 | Done | Foundation: fixes that later phases depend on, and CI |
| 2 | Done | Jira provider and Project → Application → Module → Test case selection |
| 3 | Done | Bulk generation from Jira test cases |
| 4 | Done | STAGE/UAT environments, individual and bulk execution with progress, cancel and retry, job history, and healing of locator failures only |
| 5 | Done | Human review of healed scripts: differences, approval or rejection, audit trail and clean-up of healed copies |
| 6 | Done | Pull requests for tested scripts: preview, confirmation, credential scan, branch, commit, duplicate prevention and audit history |
| 7 | Built, in review | Accounts, sessions, roles, reviewer identity, activity log and signed records |
| 8 | Built, in review | Multi-page UI, all issues of a project, editing of scripts, project-aware generation, inspection behind the sign-in, scripts from GitHub, healing of `getBy…()` locators, run details and comparison, healing history, preparation of issues without steps |

Each phase starts only after the previous one is approved.
