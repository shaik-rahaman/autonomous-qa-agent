import { chromium } from 'playwright';
import { fastPathHeal } from '../fast-path-healer';
import { FixRecommender } from '../recommender';
import { MCPClient } from '../../../mcp/client';

jest.mock('playwright', () => ({ chromium: { launch: jest.fn() } }));
const Groq = require('groq-sdk');

const failurePage: any = {
  url: 'https://example.test/step-2',
  title: 'Step 2',
  elements: [
    { selector: '[name="username"]', tag: 'input', role: 'input', name: 'username', attributes: { name: 'username', id: 'user', placeholder: '', 'aria-label': '', 'data-testid': '', class: 'form field' } },
    { selector: '[name="city"]', tag: 'input', role: 'input', name: 'city' },
    { selector: '#go', tag: 'button', role: 'button', name: 'Go' },
  ],
};

describe('healing uses the page the test failed on', () => {
  const handler = Groq.handler;
  afterEach(() => {
    Groq.handler = handler;
    jest.restoreAllMocks();
  });

  it('fast path', async () => {
    const fix = await fastPathHeal("[name='usernam']", 'https://example.test', undefined, failurePage);
    expect(fix?.selector).toContain('username');
    expect(chromium.launch).not.toHaveBeenCalled();
  });

  it('LLM path', async () => {
    const dom = jest.spyOn(MCPClient.prototype, 'getDomJson');
    let prompt = '';
    Groq.handler = async (request: any) => {
      prompt = JSON.stringify(request.messages);
      return { choices: [{ message: { content: '[name="username"]' } }] };
    };
    const error = "locator.fill: Timeout 5000ms exceeded.\nwaiting for locator('[name=\"zzz\"]')";
    await new FixRecommender().suggestAlternativeSelector(error, '[name="zzz"]', 'https://example.test', 'fill username', failurePage);
    expect(dom).not.toHaveBeenCalled();
    expect(prompt).toContain('username');
  });
});
