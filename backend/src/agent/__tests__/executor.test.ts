import { AgentExecutor } from '../executor';
import { LLMService } from '../../llm/llm-service';
import { MCPClient } from '../../mcp/client';

describe('test generation', () => {
  afterEach(() => jest.restoreAllMocks());

  it('reports invalid generated code instead of replacing it with a passing test', async () => {
    jest.spyOn(MCPClient.prototype, 'getDomJson').mockRejectedValue(new Error('unreachable'));
    jest.spyOn(LLMService, 'processTestStepsWithDOM').mockResolvedValue({ message: 'not a test' } as any);
    await expect(new AgentExecutor('Open the page', 'https://example.test').execute()).rejects.toThrow(/not a valid Playwright test/);
  });
});
