import { handleBuoys } from './buoys';
import { type CronEnv, dispatchIngest } from './cron';
import { handleEvents, handleLightning, handleSwaths, handleWind } from './events';
import { handleProxy, type ProxyEnv } from './proxy';
import { handleTxImage } from './dotcams';
import { handleWebcams } from './webcams';

export interface Env extends ProxyEnv, CronEnv {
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
    allowed.includes(origin) || /^https:\/\/[a-z0-9-]+\.stormchaser-25e\.pages\.dev$/.test(origin);
  return ok
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
    : {};
}

/**
 * Serves an R2 object with its stored metadata. Ingest uploads JSON gzip-compressed with
 * `Content-Encoding: gzip`, so the body is passed through as-is (`encodeBody: 'manual'`);
 * without that the runtime would send compressed bytes the browser cannot read.
 */
function serveObject(obj: R2ObjectBody, cacheSeconds: number): Response {
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Cache-Control', `public, max-age=${cacheSeconds}`);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return new Response(obj.body, {
    headers,
    encodeBody: headers.has('Content-Encoding') ? 'manual' : 'automatic',
  });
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

    case '/webcams':
      return handleWebcams(request, env, ctx);

    case '/webcams/tx-image':
      return handleTxImage(request, ctx);

    case '/status': {
      // Written by the ingest pipeline after each run (see ingest/).
      const obj = await env.DATA.get('status.json');
      if (!obj) return json({ ok: false, message: 'no ingest run yet' }, { status: 404 });
      return serveObject(obj, 30);
    }

    default: {
      if (pathname === '/events' || pathname.startsWith('/events/')) {
        return handleEvents(new URL(request.url), env.DATA);
      }
      if (pathname === '/lightning') return handleLightning(new URL(request.url), env.DATA);
      if (pathname === '/swaths') return handleSwaths(new URL(request.url), env.DATA);
      if (pathname === '/wind') return handleWind(new URL(request.url), env.DATA);
      if (pathname === '/buoys' || pathname.startsWith('/buoys/')) return handleBuoys(request, ctx);
      // Published ingest output, e.g. /data/events/latest.json
      if (pathname.startsWith('/data/')) {
        const key = pathname.slice('/data/'.length);
        if (!/^[\w./-]+$/.test(key) || key.includes('..')) {
          return new Response('bad key', { status: 400 });
        }
        const obj = await env.DATA.get(key);
        if (!obj) return new Response('not found', { status: 404 });
        // Swath and wind images are written once and never change.
        return serveObject(obj, /^(swaths|wind)\//.test(key) ? 86400 : 60);
      }
      return new Response('not found', { status: 404 });
    }
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Every route returns a Response it built itself (mutable headers). Setting CORS headers in
    // place, instead of copying the Response, keeps `encodeBody: 'manual'` intact.
    const res = await route(request, env, ctx);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },

  /** Cron trigger (wrangler.jsonc): start the ingest workflow. */
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(dispatchIngest(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
