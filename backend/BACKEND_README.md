# Backend

Express and TypeScript backend of the Autonomous QA Agent. It reads test cases from Jira, generates Playwright scripts, runs and heals them, and publishes approved ones as pull requests. [ARCHITECTURE.md](../ARCHITECTURE.md) describes how it works, its routes and its known limitations.

## Quick start

You need Node.js 22.

```bash
npm install
cp -n .env.example .env      # then fill it in, see below
(cd ../pw-ai-agents && npm install && npx playwright install chromium)
npm run create-admin         # asks for a username and a password
npm run dev                  # http://localhost:3000
```

| Command | Purpose |
|---|---|
| `npm run dev` | Start from the source |
| `npm run create-admin` | Create an administrator, or reset a forgotten administrator password |
| `npm run type-check` | Type-check |
| `npm run test:unit` | Unit tests |
| `RUN_BROWSER_TESTS=true npm run test:unit` | Unit and browser tests. Needs `npx playwright install chromium` once, here and in `../pw-ai-agents` |

## Running it for a team

```bash
(cd ../frontend && npm ci && npm run build)
npm ci && npm run build
NODE_ENV=production npm start
```

The backend then also serves the app, at its own address. By default it answers only this computer. To let others use it:

1. Put a reverse proxy with https in front of it.
2. Set `APP_ORIGIN` to the address people open, such as `https://qa.example.com`.
3. Set `HOST` only if the proxy runs on another computer, and let only the proxy reach the port.
4. Create an account for each person in the app, under "Administration".

**Back up `backend/data/`**, which holds accounts, reviews, job history, the activity log and the signing key. Keep the backup private. Without `keys/record.key`, older records are shown as unverified.

## 📝 Environment Variables (`.env`)

For a new setup, copy the example and fill in the values. `-n` keeps an existing file:

```bash
cp -n .env.example .env
```

Git ignores `.env`. Never commit it. Restart the backend after every change; it lists at startup which environments and integrations are not available, and why, without showing any value.

### STAGE, UAT and GitHub

| Setting | Value |
|---|---|
| `STAGE_BASE_URL`, `UAT_BASE_URL` | Full address of the application, without a username or password. An environment without one cannot be selected |
| `STAGE_TEST_DATA_USERNAME`, `UAT_TEST_DATA_USERNAME` | Username the tests log in with in that environment |
| `STAGE_TEST_DATA_PASSWORD`, `UAT_TEST_DATA_PASSWORD` | Its password |
| `GITHUB_TOKEN` | Fine-grained personal access token |

- **Other test data:** `STAGE_TEST_DATA_<NAME>` is the value of `testData("<NAME>")` in a script. If a test needs a value that is not set, it is not run, and the message names the setting.
- **Shared test data:** `TEST_DATA_<NAME>` is used by every environment that does not set its own.

### Creating the GitHub token

1. Open [new fine-grained token](https://github.com/settings/personal-access-tokens/new) and choose an expiry date.
2. Under "Repository access", choose "Only select repositories" and select only `autonomous-qa-agent`.
3. Under "Permissions", give "Contents" and "Pull requests" **read and write** access.
4. Add it to `backend/.env` as `GITHUB_TOKEN`, and restart the backend.
5. In the app, select a test case and choose "Check GitHub access". This creates nothing on GitHub.

The app refuses classic tokens. It cannot see which repositories a token covers, so check step 2 on GitHub.

The other settings are described in `.env.example`. See also [Environments](../ARCHITECTURE.md#environments) and [Publishing to GitHub](../ARCHITECTURE.md#publishing-to-github).
