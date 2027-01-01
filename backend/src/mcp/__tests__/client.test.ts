import { chromium } from 'playwright';
import { MCPClient } from '../client';

jest.mock('playwright', () => ({ chromium: { launch: jest.fn() } }));

it('fails when the page cannot be read, instead of inventing elements', async () => {
  (chromium.launch as jest.Mock).mockRejectedValue(new Error('no browser'));
  await expect(new MCPClient().getDomJson('https://example.test')).rejects.toThrow('no browser');
});
