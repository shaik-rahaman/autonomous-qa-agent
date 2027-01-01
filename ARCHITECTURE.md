# Architecture

This document describes the Autonomous QA Agent as it works today, and the target design for the enterprise QA platform. The "Target architecture" section describes the whole platform; "Delivery phases" shows what is built.

The diagrams in [architecture/](architecture/) show the original design intent. Where they differ from this document, this document follows the code.

## Current architecture

```mermaid
flowchart TB
  UI["frontend/<br/>React + Vite, port 5173"] -->|/api| API["backend/<br/>Express, port 3000"]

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
```

### Folders

| Folder | Role |
|---|---|
| `frontend/` | React UI with three areas: Jira, Execute Script and Healing Lab. State is in Zustand |
| `backend/src/api/` | HTTP routes |
| `backend/src/jira/` | Jira client, issue mapper and step parser |
| `backend/src/providers/` | `TestManagementProvider` interface and its Jira implementation |
| `backend/src/agent/` | Generation from typed steps: Gherkin and Playwright code |
| `backend/src/jobs/` | Background generation and execution for one or more Jira test cases, and the checks on each script |
| `backend/src/store/` | Job history on disk |
| `backend/src/config/` | Environment, Jira mapping, healing and LLM settings |
| `backend/src/agents/self-healing/` | Error classification, selector suggestions and healing pipeline |
| `backend/src/orchestrator/` | Run, heal and retry sequence |
| `backend/src/execution/` | Runs Playwright and stores results |
| `backend/src/mcp/` | Reads page elements using a Playwright browser |
| `pw-ai-agents/` | Playwright project and generated tests. Also holds an older API server on port 3001 that the UI does not call |
| `shared/` | Types and a logger that no package currently imports |

### Main flows

1. **Select:** the UI lists projects, modules and test cases from Jira, and any number of test cases can be selected. The selection is held in `useWorkspace`.
2. **Fetch:** `POST /api/jira/fetch-issue` reads one issue and converts it to numbered steps.
3. **Generate:** `POST /api/jobs/generate` generates scripts for one or more Jira test cases, in the background. `POST /api/generate-test` still generates one script from typed steps: it creates Gherkin, reads the target page, generates Playwright code, validates it and saves both files.
4. **Execute:** `POST /api/jobs/execute` runs the scripts of one or more test cases in STAGE or UAT, in the background. `POST /api/execute` still runs one spec and responds when it has finished. Both use the same run, heal and retry sequence, described below.

Each run writes its report, results and failure page to `pw-ai-agents/runs/<execution-id>/`; the newest 50 are kept. The failure page is recorded by `pw-ai-agents/support/qa-test.ts`, which `tsconfig.run.json` puts in place of `@playwright/test` without changing the specs.

`runWithLangChain` is a fixed sequence. It uses LangChain tool wrappers, but no model decides the order of steps. `MCPClient` does not connect to an MCP server; `MCP_SERVER_URL` is stored but unused.

### Generating from Jira test cases

`POST /api/jobs/generate` takes issue keys and a start URL, and returns at once. `GenerationJobs` then handles one test case at a time, so a failure does not stop the others:

1. `readTestSteps` reads the listed steps and expected results, without rewording, merging or dropping any. A test case without listed steps fails.
2. `MCPClient` reads the start page once per job. If it cannot be read, nothing is generated.
3. The LLM writes only the code inside each step. `buildSpec` writes the rest: one `test.step` per Jira step, titled with Jira's wording.
4. `buildSpec` rejects the script if a step has no code, an expected result is not checked, a typed value is not in Jira, a failure could be hidden, or it does not compile against `pw-ai-agents`. The LLM gets one more attempt with the reasons.
5. Only an accepted script is saved, as `<issue key>.spec.ts`, with a `.feature` file built directly from the Jira steps. Each file ends with a checksum. If an existing file was edited since it was generated, it is first copied to a `.bak` file beside it, and the UI says so.

- **Test data:** a value Jira does not state, such as a password, becomes `testData("PASSWORD")`. It is read from `backend/.env` when the script runs; see [Environments](#environments).
- **Later pages:** only the start page is inspected. Steps that use elements not found there are listed for a person to check.

### Environments

STAGE and UAT are set up in `backend/.env`. Restart the backend after changing it.

| Setting | Meaning |
|---|---|
| `STAGE_BASE_URL`, `UAT_BASE_URL` | Address of the application. An environment without one cannot be selected |
| `STAGE_TEST_DATA_<NAME>`, `UAT_TEST_DATA_<NAME>` | Value of `testData("<NAME>")` in that environment only |
| `TEST_DATA_<NAME>` | Value used by every environment that does not set its own |

- **One script for both:** when a script is generated with an environment selected, its addresses are written relative to it, such as `./login`.
- **Secrets:** `GET /api/environments` returns names and addresses only. In an execution job, the test process receives neither the backend's own keys nor the other environment's data.
- **No default:** the UI never selects an environment by itself, and a script with relative addresses does not run without one.

### Running Jira test cases

`ExecutionJobs` runs one test case at a time and continues after a failure. Cancelling stops the test in progress.

Before a run, the script is refused if:

- it is missing, or contains a test for another test case
- it opens an address outside the selected environment, or one that cannot be checked
- test data it needs is not set

A pass is accepted only if Playwright's report shows that this test case was run.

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

**Healed copies:** healing writes a copy of the script with one selector replaced, named `temp-healed-<run id>-<script name>`, to the generated scripts folder, and runs it once. The saved script is never changed. The copy is not deleted afterwards and is not used in later runs, so the next run of the test case starts from the saved script again.

**Healed results:** when the copy passes, the item has the status `passed` and also records the failed original run, the healed run and both selectors. The UI shows it as "Passed after healing", counts it apart from the passed tests and asks a person to check the element. This is a provisional result, not an approval: there is no way to approve or reject it until Phase 5.

### Job history

`JobStore` writes each generation and execution job to `backend/data/jobs/<job id>.json`, which Git ignores. The newest 200 are kept. A job holds the actor, times, environment, issue keys, results, failures and run IDs. Test data values are replaced by their names, and scripts are not included. If the backend stops during a job, the job is shown as interrupted after the restart and its unfinished items as cancelled.

### Reusable services

| Service | Use |
|---|---|
| `JiraClient`, `JiraMapper`, `JiraParser` | Wrapped by the Jira provider |
| `AgentExecutor`, `GherkinService`, `LLMService`, `CodeValidator` | Remain for generation from typed steps |
| `runWithLangChain`, `executorService` | Called once per test case by the execution job |
| `classifyFailure` | Decides whether a failed run may be healed |
| Healing pipeline and `ErrorClassifier` | Suggest a new selector for a locator failure. Phase 5 will put these suggestions up for review |
| Existing UI panels, `useTestAgent`, `apiService` | Remain, with the Jira workspace beside them |

### Dependencies

| Area | In use |
|---|---|
| Backend | Express, axios, groq-sdk, LangChain (core and Groq), Playwright, zod, dotenv |
| Frontend | React 18, Vite, Zustand, axios, Tailwind |
| Tests | Playwright Test in `pw-ai-agents/`, Jest in `backend/`, Vitest in `frontend/` |
| External | Jira Cloud REST v3, Groq API |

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
- There is no "Test" issue type. Test cases are marked with a label instead, `test-case` by default; no issue had it when this was checked.

### Step extraction

`jira/adf.ts` converts the description to text and keeps every list item on its own line. `JiraParser` then turns it into numbered steps and adds the expected result as the last one. For GEN-28 this gives the five steps and the expected result.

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
| `JIRA_TEST_CASE_JQL` | JQL that identifies test cases | `labels = "test-case"` |

- A field that is missing, ambiguous or of an unsupported type is reported as an error.
- Application values are those in use on the project's test cases, because listing every option of a field needs Jira admin rights.
- The UI shows Application and Module only when Jira returns values for them.
- At most 500 test cases are listed. The UI says when there are more.

## Known limitations

| Area | Limitation |
|---|---|
| Generation jobs | An accepted script compiles and covers every step, but only running it proves that its selectors work |
| Healing | If a check does not find its element, it is reported as a failed check, even if its locator is what is wrong |
| Healing | A healed result needs a person to check it, but that decision cannot be recorded yet. Planned for Phase 5 |
| Healing | If neither the page nor the LLM gives an answer, rule-based guesses are still tried |
| Healing | A healed selector is not applied to the saved script, and healed copies stay in the generated scripts folder until someone deletes them |
| Execution | Single runs from Test Input, Execute Script and the Healing Lab still wait on one request, up to 15 minutes |
| Execution | A job interrupted by a restart is not resumed; its unfinished test cases can be run again |
| Reports | Full reports of the newest 50 runs are kept. They can contain typed test data, so they stay on this machine and out of Git |
| Storage | Results of single runs are held in memory, with a partial copy in `/tmp` |
| Generation from typed steps | If the page cannot be read, code is generated without page elements, so selectors may be wrong |
| Generation from typed steps | URLs and credentials are written into generated specs, and steps may be reworded |
| Access | There is no authentication. The service is suitable only for a trusted local machine |

### Tests

| Command in `backend/` | Covers |
|---|---|
| `npm run test:unit` | Unit tests; no network, LLM or browser |
| `RUN_BROWSER_TESTS=true npm run test:unit` | Also runs and heals real specs in Chromium against a local page |
| `RUN_LIVE_TESTS=true npm run test:unit` | Also calls the real LLM and a public website. LLM output varies, so these can fail intermittently |

CI (`.github/workflows/ci.yml`) type-checks the backend and `pw-ai-agents`, runs the unit and browser tests, and tests and builds the frontend. `npm test` in `frontend/` runs its unit tests.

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
  GEN -->|generated files| REV
  REV -->|approved only| GH[GitHub service] --> PR[Feature branch → commit → PR]

  Q --> STORE[(Run store)]
  REV --> STORE
  API --> CTX[Actor context: local user now, roles later]
```

### Design rules

1. Existing routes and screens keep working. New behaviour is added beside them.
2. Jira is the only provider. A TestRail provider would implement the same interface.
3. Jobs call the existing services once per test case, so one failure does not stop a batch.
4. An execution job runs its tests one at a time. Each run has its own output folder.
5. No mock data. If a page or service cannot be read, the item reports an error.
6. A healed test is shown apart from passed tests, for a person to check. From Phase 5, its fix is not accepted without a person's approval.
7. Failed assertions are never healed, because they may be real product defects.
8. The GitHub service refuses to write to `main` and never merges. Pull requests go to the `autonomous-qa-agent` repository.
9. Secrets stay in environment variables. Files are scanned for credentials before a commit.
10. Reviews and jobs record an actor. It is a fixed local user now, so real users and roles can be added without changing stored data.

### API routes

Routes added for the platform. Existing routes keep their paths.

| Built | Purpose |
|---|---|
| `GET /api/jira/projects` | List projects |
| `GET /api/jira/projects/:key/applications` | Values of the configured Application field |
| `GET /api/jira/projects/:key/modules` | Jira components |
| `GET /api/jira/test-cases` | Test cases, filtered by `project`, `application` and `module` |
| `GET /api/environments` | STAGE and UAT names and addresses, without test data |
| `POST /api/jobs/generate` | Generate scripts for one or more test cases |
| `POST /api/jobs/execute` | Run one or more test cases in STAGE or UAT |
| `GET /api/jobs` | The newest 50 generation and execution jobs, optionally for one `issueKey` |
| `GET /api/jobs/:id` | Progress and result of each test case in a job |
| `POST /api/jobs/:id/cancel` | Cancel a job |
| `GET /api/jobs/:id/scripts/:key` | Current script and Gherkin of a test case in a generation job |

| Planned | Phase | Purpose |
|---|---|---|
| `GET /api/reviews` | 5 | Items waiting for review |
| `POST /api/reviews/:id/approve` | 5 | Approve an item |
| `POST /api/reviews/:id/reject` | 5 | Reject an item |
| `POST /api/github/pull-requests` | 6 | Open a PR from approved items |

### Folder changes

```text
backend/src/
  providers/     TestManagementProvider interface and Jira provider
  config/        Environment, Jira mapping, healing and LLM settings
  jobs/          Generation and execution jobs
  store/         Job history. Reviews are added in Phase 5
  review/        Planned, Phase 5: approval workflow
  github/        Planned, Phase 6: credential scan, GitHub API client and pull requests
frontend/src/
  components/workspace/   Selectors, generation, execution and history panels.
                          Planned: review panel (Phase 5), PR dialog (Phase 6)
  hooks/                  State of the workspace, environments, jobs and history
```

No existing folder is moved or renamed.

## Delivery phases

| Phase | Status | Scope |
|---|---|---|
| 0 | Done | Discovery and this document |
| 1 | Done | Foundation: fixes that later phases depend on, and CI |
| 2 | Done | Jira provider and Project → Application → Module → Test case selection |
| 3 | Done | Bulk generation from Jira test cases |
| 4 | Built, in review | STAGE/UAT environments, individual and bulk execution with progress, cancel and retry, job history, and healing of locator failures only |
| 5 | Planned | Diffs, and human review of healed tests |
| 6 | Planned | GitHub branch, commit and pull request |
| 7 | Planned | Readiness for multiple users: authentication, roles and audit history |

Each phase starts only after the previous one is approved.
