/**
 * Allowlisted, edge-cached proxy for data sources that do not send CORS headers
 * (see docs/data-access.md). Only hosts listed here can be fetched, so the Worker cannot be
 * used as an open proxy.
 */
export interface ProxyRule {
  /** Edge cache lifetime in seconds. */
  ttl: number;
  /** Extra request headers for this upstream. */
  headers?: (env: ProxyEnv) => Record<string, string>;
}

export interface ProxyEnv {
  NWS_USER_AGENT_CONTACT?: string;
}

const nwsHeaders = (env: ProxyEnv) => ({
  // api.weather.gov rejects requests without a User-Agent.
  'User-Agent': `Stormchaser/0.1 (personal project${env.NWS_USER_AGENT_CONTACT ? `; ${env.NWS_USER_AGENT_CONTACT}` : ''})`,
  Accept: 'application/geo+json, application/json;q=0.9, */*;q=0.5',
});

export const PROXY_RULES: Record<string, ProxyRule> = {
  'api.weather.gov': { ttl: 60, headers: nwsHeaders },
  'www.spc.noaa.gov': { ttl: 120 },
  'mesonet.agron.iastate.edu': { ttl: 120 },
  'www.ndbc.noaa.gov': { ttl: 300 },
  'www.nhc.noaa.gov': { ttl: 300 },
  // NOAA/Unidata S3 buckets send `Access-Control-Allow-Origin: *`, so the browser reads them
  // directly. They are listed only as a fallback. NOTE: the Level II archive lives in
  // `unidata-nexrad-level2`; the old `noaa-nexrad-level2` bucket now returns 403.
  'unidata-nexrad-level2.s3.amazonaws.com': { ttl: 3600 },
  'unidata-nexrad-level2-chunks.s3.amazonaws.com': { ttl: 30 },
  'unidata-nexrad-level3.s3.amazonaws.com': { ttl: 60 },
  'noaa-mrms-pds.s3.amazonaws.com': { ttl: 60 },
};

export function proxyRuleFor(target: URL): ProxyRule | undefined {
  if (target.protocol !== 'https:') return undefined;
  return PROXY_RULES[target.hostname];
}

export async function handleProxy(
  request: Request,
  env: ProxyEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const raw = new URL(request.url).searchParams.get('url');
  if (!raw) return new Response('missing ?url=', { status: 400 });
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response('invalid url', { status: 400 });
  }
  const rule = proxyRuleFor(target);
  if (!rule) return new Response('host not allowed', { status: 403 });

  const cache = caches.default;
  const cacheKey = new Request(target.toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return withHeader(hit, 'X-Stormchaser-Cache', 'HIT');

  const upstream = await fetch(target.toString(), { headers: rule.headers?.(env) ?? {} });
  const res = new Response(upstream.body, upstream);
  res.headers.set('Cache-Control', `public, max-age=${rule.ttl}`);
  res.headers.delete('Set-Cookie');
  if (upstream.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return withHeader(res, 'X-Stormchaser-Cache', 'MISS');
}

function withHeader(res: Response, k: string, v: string): Response {
  const out = new Response(res.body, res);
  out.headers.set(k, v);
  return out;
}
