import { describe, expect, it, vi } from 'vitest';
import { AccessRequestError, AccessRequestInput, sendAccessRequest } from './access-request';

const input: AccessRequestInput = {
  name: 'Ana',
  from: 'login',
  company: 'Alba',
  email: 'ana@alba.com',
  phone: '',
  message: '',
  lang: 'es',
  website: '',
  elapsedMs: 5000,
};
const reply = (status: number) => vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch;

describe('sendAccessRequest', () => {
  it('manda el JSON a /api/access-request', async () => {
    const f = reply(201);
    await sendAccessRequest(input, f);
    expect(f).toHaveBeenCalledWith('/api/access-request', expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }));
  });
  it('traduce las respuestas a un motivo', async () => {
    await expect(sendAccessRequest(input, reply(429))).rejects.toEqual(new AccessRequestError('rate'));
    await expect(sendAccessRequest(input, reply(400))).rejects.toMatchObject({ code: 'invalid' });
    await expect(sendAccessRequest(input, reply(500))).rejects.toMatchObject({ code: 'send' });
    const offline = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    await expect(sendAccessRequest(input, offline)).rejects.toMatchObject({ code: 'send' });
  });
});
