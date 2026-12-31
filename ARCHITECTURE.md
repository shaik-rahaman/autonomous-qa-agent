# Architecture

This document describes the Autonomous QA Agent as it works today, and the target design for the enterprise QA platform. Everything under "Target architecture" is proposed and not yet built.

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

  API --> ORCH[runWithLangChain] --> EXE[executorService] --> PW["Playwright CLI<br/>run in pw-ai-agents/"]
  PW --> FILES
  ORCH -->|on failure| HEAL[Self-healing] --> MCP
  HEAL --> Groq
  HEAL -->|retry with healed copy| EXE
```

### Folders

| Folder | Role |
|---|---|
| `frontend/` | React UI with three areas: Jira, Execute Script and Healing Lab. State is in Zustand |
| `backend/src/api/` | HTTP routes |
| `backend/src/jira/` | Jira client, issue mapper and step parser |
| `backend/src/agent/` | Generation: steps to Gherkin and Playwright code |
| `backend/src/agents/self-healing/` | Error classification, selector suggestions and healing pipeline |
| `backend/src/orchestrator/` | Run, heal and retry sequence |
| `backend/src/execution/` | Runs Playwright and stores results |
| `backend/src/mcp/` | Reads page elements using a Playwright browser |
| `pw-ai-agents/` | Playwright project and generated tests. Also holds an older API server on port 3001 that the UI does not call |
| `shared/` | Types and a logger that no package currently imports |

### Main flows

1. **Fetch:** `POST /api/jira/fetch-issue` reads one issue and converts it to numbered steps.
2. **Generate:** `POST /api/generate-test` creates Gherkin, reads the target page, generates Playwright code, validates it and saves both files.
3. **Execute:** `POST /api/execute` runs one spec and responds when it has finished. If a locator fails, it asks the healing code for a new selector, writes a `temp-healed-*` copy and retries once.

`runWithLangChain` is a fixed sequence. It uses LangChain tool wrappers, but no model decides the order of steps. `MCPClient` does not connect to an MCP server; `MCP_SERVER_URL` is stored but unused.

### Reusable services

| Service | Use in the target platform |
|---|---|
| `JiraClient`, `JiraMapper`, `JiraParser` | Wrapped by the Jira provider |
| `AgentExecutor`, `GherkinService`, `LLMService`, `CodeValidator` | Called once per test case by the generation job |
| `runWithLangChain`, `executorService` | Called once per test case by the execution job |
| Healing pipeline and `ErrorClassifier` | Supply proposed fixes for review |
| Existing UI panels, `useTestAgent`, `apiService` | Remain, with a new workspace beside them |

### Dependencies

| Area | In use |
|---|---|
| Backend | Express, axios, groq-sdk, LangChain (core and Groq), Playwright, zod, dotenv |
| Frontend | React 18, Vite, Zustand, axios, Tailwind |
| Tests | Playwright Test in `pw-ai-agents/`, Jest in `backend/` |
| External | Jira Cloud REST v3, Groq API |

`uuid` is imported by `backend/src/services/script-executor.ts` but is not declared in `backend/package.json`.

## Jira configuration

Checked read-only against the configured Jira site on 2027-01-01.

### Where test content is stored

| Content | Location today |
|---|---|
| Title | Issue summary |
| Test steps | A numbered list inside the **description** |
| Expected result | A paragraph in the **description** starting `Expected Result:` |
| Acceptance criteria | No such field exists |

- The code treats `customfield_10000` as acceptance criteria. On this site that field is Jira's **Development** field.
- No Xray, Zephyr or other test-step field exists.
- Issues GEN-28, GEN-29 and GEN-30 contain structured steps. GEN-1 to GEN-25 are one-sentence user stories.
- There is no "Test" issue type, so nothing marks which issues are test cases.

### Step extraction

`JiraClient` reads only the first level of the description, so list items are dropped. For GEN-28, Jira holds five steps. The current code returns two lines: the introduction, and the expected result.

The parser itself already supports numbered lists. The fix belongs in the client's text conversion, and should keep the output for plain paragraphs unchanged.

### Project, Application and Module

| Level | Finding | Mapping |
|---|---|---|
| Project | Four projects; only GEN has issues | Jira project |
| Application | No suitable custom field exists | Configurable field, see below |
| Module | GEN has no components. SUP has three, but no issues | Jira Components |

Application is set through configuration and never hardcoded:

- `JIRA_APPLICATION_FIELD` holds a field name or ID.
- The backend looks it up through Jira's field list and reports an error if it is missing or ambiguous.
- If it is unset, the UI hides the Application level and goes from Project to Module.
- `JIRA_TEST_CASE_JQL` holds the extra filter that identifies test cases. From phase 2 this is the label `test-case`. Existing user stories are not treated as test cases.
- The Application field and Components are set up in Jira in phase 2. Until then the UI must not show placeholder values.

## Known limitations

| Area | Limitation |
|---|---|
| Jira | `searchIssues` calls `/rest/api/3/search`, which returns 410. Errors are reported as an empty result |
| Jira | Steps in lists are lost, as described above |
| Healing | `npm run dev` loads the committed `self-healing/index.js`; a build uses `index.ts`. The two behave differently |
| Healing | The built version needs `HEALING_ENABLED=true` for full healing. The dev version ignores the setting |
| Healing | The Jira screen does not send the target URL, so healing cannot open the page |
| Healing | If a page cannot be read, `MCPClient` returns built-in sample elements, in both generation and healing |
| Healing | It inspects the start page, not the page where the test failed |
| Healing | Healed scripts are temporary copies; the original is not updated |
| Execution | A missing spec file falls back to the newest temporary script |
| Execution | File names come from step keywords, so different tests can overwrite each other |
| Execution | All runs share one report path, and the command line disables the HTML reporter |
| Execution | The UI request times out after 60 seconds |
| Storage | Results are held in memory, with a partial copy in `/tmp` |
| Generation | URLs and credentials are written into generated specs |
| Access | There is no authentication. The service is suitable only for a trusted local machine |

Test baseline: all three packages type-check. The configured Jest suite passes 103 of 106 tests. There is no CI workflow.

## Target architecture

```mermaid
flowchart TB
  UI["React workspace<br/>Project → Application → Module → Test cases → STAGE/UAT"] --> API[Express API]

  API --> TMP[TestManagementProvider] --> JP[JiraProvider] --> JC[Existing Jira services]
  TMP -.future.-> TR[TestRail]

  API --> Q[Job queue]
  Q --> GEN[Existing AgentExecutor]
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
4. Tests run one at a time until each run has its own output folder.
5. No mock data. If a page or service cannot be read, the item reports an error.
6. A healed test is shown as needing review, and is not accepted without a person's approval.
7. Failed assertions are not healed automatically, because they may be real product defects.
8. The GitHub service refuses to write to `main` and never merges. Pull requests go to the `autonomous-qa-agent` repository.
9. Secrets stay in environment variables. Files are scanned for credentials before a commit.
10. Reviews and jobs record an actor. It is a fixed local user now, so real users and roles can be added without changing stored data.

### API changes

Existing routes keep their paths. All of these are new:

| Route | Purpose |
|---|---|
| `GET /api/jira/projects` | List projects |
| `GET /api/jira/projects/:key/applications` | Values of the configured Application field |
| `GET /api/jira/projects/:key/modules` | Jira components |
| `GET /api/jira/test-cases` | Filtered, paged test cases |
| `GET /api/environments` | STAGE and UAT names and URLs, without secrets |
| `POST /api/jobs/generate` | Generate for one or more test cases |
| `POST /api/jobs/execute` | Run one or more specs |
| `GET /api/jobs/:id` | Progress for each test case |
| `POST /api/jobs/:id/cancel` | Cancel a job |
| `GET /api/reviews` | Items waiting for review |
| `POST /api/reviews/:id/approve` and `/reject` | Record a decision |
| `POST /api/github/pull-requests` | Open a PR from approved items |

### Folder changes

```text
backend/src/
  providers/     TestManagementProvider interface and Jira provider
  config/        Environment, Jira mapping and LLM settings
  jobs/          Queue, generation job and execution job
  store/         Run, review and job storage
  review/        Approval workflow and credential scan
  github/        GitHub API client and pull request service
frontend/src/
  components/workspace/   Selectors, bulk panel, review panel and PR dialog
  hooks/useWorkspace.ts
```

No existing folder is moved or renamed.

## Delivery phases

| Phase | Scope |
|---|---|
| 0 | Discovery and this document |
| 1 | Foundation: fix the known limitations that block later phases; add CI |
| 2 | Jira provider and Project → Application → Module → Test case selection |
| 3 | STAGE/UAT environments, run store and bulk generation |
| 4 | Individual and bulk execution, with progress, cancel and retry |
| 5 | Healing classification, diffs and human review |
| 6 | GitHub branch, commit and pull request |
| 7 | Readiness for multiple users: authentication, roles and audit history |

Each phase starts only after the previous one is approved.
