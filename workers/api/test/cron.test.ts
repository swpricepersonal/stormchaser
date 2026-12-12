import { describe, expect, it } from 'vitest';
import { dispatchIngest, dispatchRequest } from '../src/cron';

const env = { GITHUB_REPO: 'owner/repo', GITHUB_DISPATCH_TOKEN: 'tok' };

describe('ingest cron trigger', () => {
  it('dispatches the ingest workflow on main as a scheduled run', async () => {
    const req = dispatchRequest(env);
    expect(req.method).toBe('POST');
    expect(req.url).toBe(
      'https://api.github.com/repos/owner/repo/actions/workflows/ingest.yml/dispatches',
    );
    expect(req.headers.get('Authorization')).toBe('Bearer tok');
    expect(req.headers.get('User-Agent')).toBeTruthy();
    expect(await req.json()).toEqual({ ref: 'main', inputs: { scheduled: 'true' } });
  });

  it('does nothing without a token', async () => {
    let called = false;
    const status = await dispatchIngest({ GITHUB_REPO: 'o/r' }, (async () => {
      called = true;
      return new Response(null, { status: 204 });
    }) as typeof fetch);
    expect(status).toBe(0);
    expect(called).toBe(false);
  });

  it('reports the GitHub status', async () => {
    const status = await dispatchIngest(
      env,
      (async () => new Response('bad credentials', { status: 401 })) as typeof fetch,
    );
    expect(status).toBe(401);
  });
});
