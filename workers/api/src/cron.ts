/**
 * Ingest trigger. GitHub's own `schedule:` never fired for this repo, so the Worker's cron
 * (wrangler.jsonc "triggers") starts the ingest workflow every 10 minutes through the GitHub API.
 *
 * Needs the GITHUB_DISPATCH_TOKEN secret: a fine-grained token limited to this repository with
 * "Actions: read and write" (docs/SETUP.md). Without it the trigger logs and does nothing.
 */
export interface CronEnv {
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO: string;
}

export const INGEST_WORKFLOW = 'ingest.yml';

export function dispatchRequest(env: CronEnv): Request {
  return new Request(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${INGEST_WORKFLOW}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN ?? ''}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        // GitHub rejects API requests without a User-Agent.
        'User-Agent': 'stormchaser-api-cron',
        'Content-Type': 'application/json',
      },
      // `scheduled` tells the ingest this is a timed run, so it records cron drift.
      body: JSON.stringify({ ref: 'main', inputs: { scheduled: 'true' } }),
    },
  );
}

/** Starts one ingest run. Returns the GitHub status (204 = started), or 0 when not configured. */
export async function dispatchIngest(env: CronEnv, fetcher: typeof fetch = fetch): Promise<number> {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    console.warn('ingest trigger: GITHUB_DISPATCH_TOKEN is not set');
    return 0;
  }
  const res = await fetcher(dispatchRequest(env));
  if (res.status !== 204) {
    // Status only: the body can echo request details.
    console.error(`ingest trigger: GitHub returned ${res.status}`);
  }
  return res.status;
}
