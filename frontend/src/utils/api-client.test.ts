import { AxiosError } from 'axios';
import { expect, it, vi } from 'vitest';
import { reportAccessProblem, setAccessChangedHandler } from './api-client';

it('only answers about access make the page check the session again', async () => {
  const handler = vi.fn();
  setAccessChangedHandler(handler);
  const fail = (response?: object) => expect(reportAccessProblem({ response } as AxiosError)).rejects.toBeDefined();
  for (const code of ['signed-out', 'password-change-needed', 'not-allowed']) await fail({ data: { code } });
  expect(handler).toHaveBeenCalledTimes(3);
  await fail({ data: { error: 'Wrong password' } });
  await fail({ data: 'text' });
  await fail();
  expect(handler).toHaveBeenCalledTimes(3);
});
