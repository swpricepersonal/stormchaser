import { handleProxy, type ProxyEnv } from './proxy';

export interface Env extends ProxyEnv {
  DATA: R2Bucket;
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  WINDY_API_KEY?: string;
  YOUTUBE_API_KEY?: string;
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
  const ok =
    allowed.includes(origin) || /^https:\/\/[a-z0-9-]+\.stormchaser\.pages\.dev$/.test(origin);
  return ok
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
    : {};
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('method not allowed', { status: 405 });
  }

  switch (pathname) {
    case '/health':
      return json({ ok: true, service: 'stormchaser-api', time: new Date().toISOString() });

    case '/proxy':
      return handleProxy(request, env, ctx);

    case '/status': {
      // Written by the ingest pipeline after each run (see ingest/).
      const obj = await env.DATA.get('status.json');
      if (!obj) return json({ ok: false, message: 'no ingest run yet' }, { status: 404 });
      return new Response(obj.body, {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' },
      });
    }

    default: {
      // Published ingest output, e.g. /data/events/latest.json
      if (pathname.startsWith('/data/')) {
        const key = pathname.slice('/data/'.length);
        if (!/^[\w./-]+$/.test(key) || key.includes('..')) {
          return new Response('bad key', { status: 400 });
        }
        const obj = await env.DATA.get(key);
        if (!obj) return new Response('not found', { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set('ETag', obj.httpEtag);
        headers.set('Cache-Control', 'public, max-age=60');
        return new Response(obj.body, { headers });
      }
      return new Response('not found', { status: 404 });
    }
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const res = await route(request, env, ctx);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Env>;
