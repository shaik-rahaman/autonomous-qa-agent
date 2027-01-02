/** Needs Chromium. Run with RUN_BROWSER_TESTS=true. */
import http from 'http';
import { AddressInfo } from 'net';
import { preferredLocator } from '../../execution/semantic-locator';
import { PageExplorer } from '../page-explorer';

jest.setTimeout(60_000);

const menu = '<nav><a href="/app/people">People</a> <a href="/app/delete-all">Delete all</a> <a href="/other">Other</a> <a href="/app/reports">Reports</a></nav>';
const pages: Record<string, string> = {
  '/app/': '<title>Sign in</title><form method="post" action="/app/session"><input name="user"><input name="pass" type="password"><button>Sign in</button></form>',
  '/app/home': `<title>Home</title>${menu}<h1>Welcome</h1><button onclick="location='/app/pressed'">Save people</button>`,
  '/app/people': `<title>People</title>${menu}
    <div class="group"><div><label>Full name</label></div><div><input class="field" placeholder="Type here"></div></div>
    <div class="group"><div><label>Manager</label></div><div><input class="field" placeholder="Type here" value="Jane Private"></div></div>
    <div role="table"><div role="row">Jane Private</div></div>`,
};
const visited: string[] = [];
let server: http.Server;
let baseUrl = '';
let accepts = true;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    visited.push(`${req.method} ${req.url}`);
    if (req.method === 'POST') return void req.resume().on('end', () => res.writeHead(303, { Location: accepts ? '/app/home' : '/app/' }).end());
    res.writeHead(pages[req.url!] ? 200 : 404, { 'Content-Type': 'text/html' }).end(pages[req.url!] || 'none');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  visited.length = 0;
  accepts = true;
  process.env.STAGE_TEST_DATA_USERNAME = 'rita';
  process.env.STAGE_TEST_DATA_PASSWORD = 'pass';
});
afterEach(() => {
  delete process.env.STAGE_TEST_DATA_USERNAME;
  delete process.env.STAGE_TEST_DATA_PASSWORD;
});

const explore = async (steps: string[]) => {
  const explorer = new PageExplorer(baseUrl, { name: 'STAGE', baseUrl });
  try {
    await explorer.readStart();
    const pages = await explorer.readLater(steps);
    await explorer.readLater(steps);
    return pages;
  } finally {
    await explorer.close();
  }
};

it('signs in once and opens only the safe links that the steps name', async () => {
  const found = await explore(['Sign in', 'Open People, delete all, other', 'Save people']);
  expect(found.map(({ title }) => title)).toEqual(['Home', 'People']);
  expect(visited.filter((request) => request.startsWith('POST'))).toEqual(['POST /app/session']);
  expect(visited.filter((request) => /people/.test(request))).toHaveLength(1);
  expect(visited.join()).not.toMatch(/delete-all|other|reports|pressed/);
});

it('finds fields by the label next to them, and reads no values', async () => {
  const people = (await explore(['Open People']))[1];
  const locators = people.elements.map((element) => preferredLocator(element, people.elements));
  expect(locators).toEqual(expect.arrayContaining(['.group:has-text("Full name") input', '.group:has-text("Manager") input', 'getByRole("table")']));
  expect(JSON.stringify(people)).not.toContain('Private');
});

it('reads only the start page when the sign-in is refused or there is no account', async () => {
  accepts = false;
  expect(await explore(['Open People'])).toEqual([]);
  expect(visited.filter((request) => request.startsWith('POST'))).toHaveLength(1);
  delete process.env.STAGE_TEST_DATA_PASSWORD;
  visited.length = 0;
  expect(await explore(['Open People'])).toEqual([]);
  expect(visited.filter((request) => request.startsWith('POST'))).toHaveLength(0);
});
