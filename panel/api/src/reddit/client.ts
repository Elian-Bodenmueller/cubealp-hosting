// Read-only Reddit Data API client (application-only OAuth, "script" app).
// Requests are serialized and paced to stay well inside Reddit's rate limit.
const CLIENT_ID = process.env.REDDIT_CLIENT_ID || "";
const CLIENT_SECRET = process.env.REDDIT_CLIENT_SECRET || "";
const USERNAME = process.env.REDDIT_USERNAME || "cubealp";
const USER_AGENT = `server:cubealp-finder:1.0 (by /u/${USERNAME})`;
const MIN_GAP_MS = 1100;

export const redditConfigured = () => Boolean(CLIENT_ID && CLIENT_SECRET);

export interface RedditPost {
  id: string;
  subreddit: string;
  title: string;
  selftext: string;
  author: string;
  permalink: string;
  created_utc: number;
  num_comments: number;
  score: number;
  archived: boolean;
  locked: boolean;
  over_18: boolean;
  stickied: boolean;
}

export interface Listing {
  posts: RedditPost[];
  after: string | null;
}

let token: { value: string; expiresAt: number } | null = null;
let queue: Promise<unknown> = Promise.resolve();
let nextAt = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function accessToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt - 60_000) return token.value;
  const res = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`reddit token: HTTP ${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return token.value;
}

async function rawGet(path: string, params: Record<string, string>): Promise<unknown> {
  const wait = nextAt - Date.now();
  if (wait > 0) await sleep(wait);
  const url = `https://oauth.reddit.com${path}?${new URLSearchParams({ ...params, raw_json: "1" })}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken()}`, "User-Agent": USER_AGENT },
  });
  const remaining = Number(res.headers.get("x-ratelimit-remaining") ?? 100);
  const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0);
  nextAt = Date.now() + (remaining < 5 ? (reset + 1) * 1000 : MIN_GAP_MS);
  if (res.status === 401) token = null;
  if (res.status === 404 || res.status === 403) return null; // banned/private/missing subreddit
  if (!res.ok) throw new Error(`reddit ${path}: HTTP ${res.status}`);
  return res.json();
}

// One request at a time across the whole process.
function get(path: string, params: Record<string, string>): Promise<unknown> {
  const job = queue.then(() => rawGet(path, params));
  queue = job.catch(() => undefined);
  return job;
}

function toListing(body: unknown): Listing {
  const data = (body as { data?: { children?: { data: RedditPost }[]; after?: string | null } } | null)?.data;
  return { posts: (data?.children || []).map((c) => c.data), after: data?.after ?? null };
}

export async function searchSubreddit(subreddit: string, query: string, after?: string | null): Promise<Listing> {
  const params: Record<string, string> = {
    q: query,
    restrict_sr: "1",
    sort: "new",
    t: "all",
    type: "link",
    limit: "100",
  };
  if (after) params.after = after;
  return toListing(await get(`/r/${encodeURIComponent(subreddit)}/search`, params));
}

export async function newPosts(subreddit: string): Promise<Listing> {
  return toListing(await get(`/r/${encodeURIComponent(subreddit)}/new`, { limit: "100" }));
}
