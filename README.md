# Enterprise Agentic AI Platform

### Reference Implementation: Autonomous QA Agent

> **An enterprise-grade Agentic AI platform that transforms natural language business requirements into autonomous workflows using AI agents, LLM orchestration, Retrieval-Augmented Generation (RAG), Browser Intelligence, and Intelligent Execution Pipelines.**

### Overview

This repository showcases an **Agentic AI-powered Autonomous QA Agent** that transforms Jira user stories into executable Playwright tests, performs intelligent execution, AI-assisted locator self-healing using Playwright MCP, and generates actionable execution reports.

It serves as a reference implementation of an enterprise AI Quality Engineering platform built using **LLMs, LangChain, RAG, Playwright MCP, DeepEval, TypeScript, and Python**.

---

## 📖 Documentation

| Resource | Link |
|----------|------|
| 💻 GitHub Repository | [Repository](https://github.com/shaik-rahaman/autonomous-qa-agent) |
| 📄 Case Study | [Read Online](docs/CASE_STUDY.md) |
| 📥 Professional PDF | [Download PDF](docs/Autonomous_QA_Agent_Case_Study_Professional.pdf) |
| 🌐 Live Demo | [Launch Demo](http://autonomousqa.ddns.net/) |

---

## 🏗️ Enterprise Architecture

<p align="center">
  <img src="architecture/enterprise-agentic-ai-platform.png" width="100%">
</p>

---

# 🚀 Reference Implementation

This repository demonstrates an **Autonomous QA Agent** built on the Enterprise Agentic AI Platform.

The solution converts natural language requirements into executable Playwright automation, intelligently executes tests, detects failures, performs AI-assisted locator self-healing using Playwright MCP, and generates execution reports.

The platform has been designed to be modular and extensible, enabling future AI agents across multiple business domains including:

- Customer Support
- Healthcare
- Finance
- DevOps
- Compliance
- Intelligent Document Processing

---

# ⚙️ Setup

You need Node.js 22, a Groq API key and a Jira Cloud account.

```bash
(cd backend && npm install && cp -n .env.example .env)
(cd pw-ai-agents && npm install && npx playwright install chromium)
(cd frontend && npm install)
```

Fill in `backend/.env` and create the first administrator. The command asks for a username and a password:

```bash
(cd backend && npm run create-admin)
```

Then start both parts in separate terminals, and sign in at http://localhost:5173:

```bash
cd backend && npm run dev
cd frontend && npm run dev
```

The administrator creates the other accounts in the app under "Administration":

| Role | May |
|---|---|
| Administrator | Everything, including accounts and pasted scripts |
| QA engineer | Generate and run tests |
| Reviewer | Approve healed scripts and create pull requests |

To run tests and create pull requests, `backend/.env` also needs:

| Setting | Value |
|---|---|
| `STAGE_BASE_URL`, `UAT_BASE_URL` | Full address of the application, without a username or password. An environment without one cannot be selected |
| `STAGE_TEST_DATA_USERNAME`, `UAT_TEST_DATA_USERNAME` | Username the tests log in with in that environment |
| `STAGE_TEST_DATA_PASSWORD`, `UAT_TEST_DATA_PASSWORD` | Its password |
| `STAGE_TEST_DATA_<NAME>`, `UAT_TEST_DATA_<NAME>` | Any other value a script asks for. The Script Generation page lists the names |
| `GITHUB_TOKEN` | Fine-grained personal access token |

- **Environments:** STAGE and UAT are independent. Leave one empty if you do not use it.
- **Token:** limit it to this repository, with read and write access to "Contents" and "Pull requests". Classic tokens are refused.
- **Secrets:** Git ignores `backend/.env`. Never commit it or share its values.

See the [backend setup guide](backend/BACKEND_README.md#-environment-variables-env) for the steps.

---

# ✨ Core Capabilities

- 🤖 Agentic AI & Multi-Agent Orchestration
- 🧠 LLM Orchestration
- 📚 Retrieval-Augmented Generation (RAG)
- 🎭 Natural Language → Playwright Test Generation
- 🔄 Autonomous Test Execution
- 🛠 AI-Assisted Locator Self-Healing
- 🌐 Browser Intelligence using Playwright MCP
- 📊 Intelligent Execution Reporting
- ☁️ Cloud Deployment

---

# 🛠️ Technology Stack

| Area | Technologies |
|------|--------------|
| AI | Agentic AI, LLMs |
| Orchestration | LangChain |
| Retrieval | RAG |
| Browser Automation | Playwright, Playwright MCP |
| Languages | TypeScript, Python |
| Runtime | Node.js |
| Evaluation | DeepEval |
| Deployment | Oracle Cloud |
| Version Control | GitHub |

---

# 📸 Platform Showcase

## Dashboard

One page per step: Jira & Test Cases, Script Generation, Test Execution, Self-Healing, Reports, GitHub Integration and Administration.

![Test Execution](screenshots/dashboard.png)

![Self-Healing with the original and the new locator](screenshots/healing.png)

![A run with a healed and approved script](screenshots/report.png)

![GitHub Integration](screenshots/github.png)

---

## Gherkin Generation

![Gherkin](screenshots/Gherkin-script.png)

---

## Playwright Test Generation

![Playwright Script](screenshots/playwright-script.png)

---

## Test Execution

![Execution](screenshots/test-execution.png)

---

## Execution Logs

![Execution Logs](screenshots/execution-lab.png)

---

## AI-Assisted Self-Healing

![Self-Healing](screenshots/healinglab.png)

---

## Test Results

![Test Results](screenshots/test-result.png)

---

# 🎯 Business Value

The Autonomous QA Agent helps engineering teams:

- Reduce manual automation maintenance
- Improve regression stability
- Accelerate software delivery
- Reduce flaky UI test failures
- Improve engineering productivity
- Increase confidence in CI/CD pipelines

---

# 🔗 Related AI Projects

- AI Test Case Generation using RAG *(Coming Soon)*
- LLM Evaluation Framework *(Coming Soon)*

---

# 👨‍💻 Author

**Khaleelur Rahaman**

AI Quality Engineering Leader

Ex-SAP Ariba | Yahoo

LinkedIn: https://www.linkedin.com/in/shaikrahaman/

GitHub: https://github.com/shaik-rahaman

---

> **This repository demonstrates how Agentic AI, Large Language Models, Retrieval-Augmented Generation (RAG), and browser automation can be combined to build enterprise-grade AI Quality Engineering solutions.**
