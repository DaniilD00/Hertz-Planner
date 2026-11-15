// GitHub Pages version only: asking for current trips on demand.
//
// The website has no server. A GitHub Action ("Update the map") fetches the trips and publishes them, but GitHub
// starts scheduled jobs when it suits GitHub: for this map that has meant every few hours rather than every few
// minutes. The only way to get current trips sooner is to start that job, which GitHub only lets the repository's
// owner do. So the owner can connect once with a personal token (kept in this browser only), and from then on the
// refresh button and every new trip search start the job, and the page shows the new trips as soon as they're
// published, about a minute later.

import { tr } from './i18n';

const TOKEN_KEY = 'free-car-trips.github-token';
const ASKED_KEY = 'free-car-trips.github-asked';
const WORKFLOW = 'deploy.yml';
const API = 'https://api.github.com';

export interface Repo {
  owner: string;
  name: string;
  /** branch the update job runs on */
  ref: string;
}

/**
 * Which repository publishes this page: "owner/name" baked in by the GitHub Action when it builds the site, or
 * read from a github.io address (https://owner.github.io/name/). Null anywhere else.
 */
export function parseRepo(built: string | undefined, hostname: string, pathname: string, ref = 'main'): Repo | null {
  const fromBuild = /^([\w.-]+)\/([\w.-]+)$/.exec((built || '').trim());
  if (fromBuild) return { owner: fromBuild[1], name: fromBuild[2], ref };
  const host = /^([\w-]+)\.github\.io$/i.exec(hostname);
  const first = pathname.split('/').filter(Boolean)[0];
  if (host && first && !first.includes('.')) return { owner: host[1], name: first, ref };
  return null;
}

export function liveRepo(): Repo | null {
  const env = import.meta.env as Record<string, string | undefined>;
  return parseRepo(env.VITE_GITHUB_REPOSITORY, location.hostname, location.pathname, env.VITE_GITHUB_REF_NAME || 'main');
}

export const repoLabel = (r: Repo) => `${r.owner}/${r.name}`;
export const actionsUrl = (r: Repo) => `https://github.com/${r.owner}/${r.name}/actions/workflows/${WORKFLOW}`;

/** GitHub's "new token" page with the name and the one permission already filled in. */
export function newTokenUrl(r: Repo): string {
  const q = new URLSearchParams({
    name: `Free car trips refresh`,
    description: `Lets the Free car trips map start its own update job in ${repoLabel(r)}.`,
    target_name: r.owner,
    expires_in: '366',
    actions: 'write',
  });
  return `https://github.com/settings/personal-access-tokens/new?${q}`;
}

// ---------- the token (this browser only) ----------

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function saveToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable: the connection lasts until the page is closed */
  }
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ASKED_KEY);
  } catch {
    /* nothing stored */
  }
}

// ---------- talking to GitHub ----------

export class LiveError extends Error {
  constructor(
    message: string,
    /** the token itself is the problem (wrong, expired or missing a permission), so it's worth fixing in the dialog */
    readonly tokenProblem: boolean,
  ) {
    super(message);
  }
}

/** Why GitHub refused, in words someone setting this up can act on. */
export function dispatchProblem(status: number, repo: string): LiveError {
  if (status === 401) {
    return new LiveError(
      tr('GitHub didn’t accept that token. Check that you copied all of it and that it hasn’t expired.', 'GitHub godtog inte den token. Kontrollera att du kopierade hela och att den inte har gått ut.'),
      true,
    );
  }
  if (status === 403) {
    return new LiveError(
      tr(
        `That token isn’t allowed to start the update. It needs the permission “Actions: Read and write” for ${repo}.`,
        `Den token får inte starta uppdateringen. Den behöver behörigheten ”Actions: Read and write” för ${repo}.`,
      ),
      true,
    );
  }
  if (status === 404) {
    return new LiveError(
      tr(
        `GitHub couldn’t find ${repo} with that token. Under “Repository access”, choose “Only select repositories” and pick ${repo}.`,
        `GitHub hittade inte ${repo} med den token. Under ”Repository access” väljer du ”Only select repositories” och sedan ${repo}.`,
      ),
      true,
    );
  }
  if (status === 422) {
    return new LiveError(
      tr(
        'GitHub refused to start the update. The update job may be switched off: open the Actions tab on GitHub and press “Enable workflow”.',
        'GitHub vägrade starta uppdateringen. Uppdateringsjobbet kan vara avstängt: öppna fliken Actions på GitHub och tryck på ”Enable workflow”.',
      ),
      false,
    );
  }
  if (status === 429) return new LiveError(tr('GitHub says that was too many requests. Try again in a few minutes.', 'GitHub säger att det blev för många förfrågningar. Försök igen om några minuter.'), false);
  return new LiveError(tr(`GitHub answered ${status}, so the update didn’t start.`, `GitHub svarade ${status}, så uppdateringen startade inte.`), false);
}

const headers = (token: string) => ({
  accept: 'application/vnd.github+json',
  authorization: `Bearer ${token}`,
  'x-github-api-version': '2022-11-28',
});

/** Start the update job. Resolves once GitHub has accepted it; the new trips are published about a minute later. */
export async function requestUpdate(repo: Repo, token: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API}/repos/${repo.owner}/${repo.name}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: { ...headers(token), 'content-type': 'application/json' },
      body: JSON.stringify({ ref: repo.ref }),
    });
  } catch {
    throw new LiveError(tr('Couldn’t reach GitHub. Check your internet connection and try again.', 'Kunde inte nå GitHub. Kontrollera internetanslutningen och försök igen.'), false);
  }
  if (!res.ok) throw dispatchProblem(res.status, repoLabel(repo));
  try {
    sessionStorage.setItem(ASKED_KEY, String(Date.now()));
  } catch {
    /* only used to avoid asking twice in a row */
  }
}

/** When this browser last started the update job (so a reload doesn't start a second one straight away). */
export function lastAskedAt(): number {
  try {
    return Number(sessionStorage.getItem(ASKED_KEY)) || 0;
  } catch {
    return 0;
  }
}

export type RunState = 'waiting' | 'running' | 'done' | 'failed' | 'unknown';

/** How the newest on-demand update is doing (asked every now and then while the page waits for the new trips). */
export async function latestRunState(repo: Repo, token: string, startedAfter: number): Promise<RunState> {
  try {
    const res = await fetch(`${API}/repos/${repo.owner}/${repo.name}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=1`, { headers: headers(token) });
    if (!res.ok) return 'unknown';
    const run = ((await res.json()) as { workflow_runs?: { status?: string; conclusion?: string | null; created_at?: string }[] }).workflow_runs?.[0];
    // a minute of slack: this device's clock and GitHub's may disagree
    if (!run?.created_at || Date.parse(run.created_at) < startedAfter - 60000) return 'unknown';
    if (run.status !== 'completed') return run.status === 'in_progress' ? 'running' : 'waiting';
    return run.conclusion === 'success' ? 'done' : 'failed';
  } catch {
    return 'unknown';
  }
}
