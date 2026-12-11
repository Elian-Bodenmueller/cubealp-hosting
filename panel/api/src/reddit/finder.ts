// Finds Reddit posts where people ask for Minecraft hosting/server help.
// - backfill: searches each subreddit's full history once (Reddit returns up to
//   ~1000 results per search), for the stats in the admin dashboard
// - poll: reads each subreddit's newest posts every 10 minutes
// - drafts: recent, answerable, high-scoring posts get an AI draft (daily cap)
import type { FastifyBaseLogger } from "fastify";
import { pool } from "../db";
import { classify } from "./classify";
import { newPosts, redditConfigured, searchSubreddit, type RedditPost } from "./client";
import { aiConfigured, draftReply } from "./drafts";

export const SUBREDDITS = (
  process.env.REDDIT_SUBREDDITS ||
  "admincraft,feedthebeast,Cobblemon,MinecraftServer,Minecraft,CreateMod,allthemods,MinecraftMod,technicalminecraft,Modrinth"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const QUERIES = [
  "host OR hosting",
  "\"server host\" OR \"server hosting\"",
  "\"which host\" OR \"best host\" OR \"good host\"",
  "aternos OR minehut OR \"apex hosting\" OR shockbyte OR bisect",
  "\"server for friends\" OR \"play with friends\"",
  "\"modpack server\" OR \"server pack\"",
  "\"how to make a server\" OR \"set up a server\" OR \"host a server\"",
  "\"port forward\" OR \"port forwarding\"",
  "\"how much ram\" server",
];

const MAX_PAGES = 10;
const DRAFT_MIN_SCORE = 40;
const DRAFT_MAX_AGE_DAYS = 30;
const NOTIFY_MAX_AGE_HOURS = 48;
export const AI_DAILY_LIMIT = Number(process.env.REDDIT_AI_DAILY_LIMIT || 40);
const DISCORD_WEBHOOK = process.env.REDDIT_DISCORD_WEBHOOK_URL || process.env.ALERT_DISCORD_WEBHOOK_URL || "";

const ageMs = (createdUtc: number) => Date.now() - createdUtc * 1000;

async function savePosts(posts: RedditPost[], query: string | null): Promise<RedditPost[]> {
  const inserted: RedditPost[] = [];
  for (const p of posts) {
    if (p.over_18 || p.stickied) continue;
    const hit = classify(p.title, p.selftext || "");
    if (!hit) continue;
    // Reddit archives posts after ~6 months; those can't get replies any more.
    const archived = p.archived || ageMs(p.created_utc) > 180 * 86400_000;
    const res = await pool.query(
      `INSERT INTO reddit_posts (id, subreddit, title, body, author, permalink, posted_at, num_comments, score,
                                 matched_query, category, keyword_score, archived, locked)
       VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO UPDATE SET num_comments = EXCLUDED.num_comments, score = EXCLUDED.score,
         archived = EXCLUDED.archived, locked = EXCLUDED.locked
       RETURNING (xmax = 0) AS inserted`,
      [p.id, p.subreddit, p.title.slice(0, 500), (p.selftext || "").slice(0, 8000), p.author,
       `https://www.reddit.com${p.permalink}`, p.created_utc, p.num_comments, p.score,
       query, hit.category, hit.score, archived, p.locked]
    );
    if (res.rows[0]?.inserted) inserted.push(p);
  }
  return inserted;
}

async function ping(text: string) {
  if (!DISCORD_WEBHOOK) return;
  await fetch(DISCORD_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }),
  }).catch(() => undefined);
}

// One page of the history search for the next unfinished subreddit/query pair.
async function backfillStep(): Promise<boolean> {
  const keys = SUBREDDITS.flatMap((s) => QUERIES.map((q) => `${s}|${q}`));
  const done = await pool.query("SELECT key, after, pages, done FROM reddit_backfill WHERE key = ANY($1)", [keys]);
  const state = new Map(done.rows.map((r) => [r.key as string, r]));
  const key = keys.find((k) => !state.get(k)?.done);
  if (!key) return false;
  const [sub, query] = key.split("|");
  const prev = state.get(key);
  const page = await searchSubreddit(sub, query, prev?.after);
  const inserted = await savePosts(page.posts, query);
  const pages = (prev?.pages || 0) + 1;
  const finished = !page.after || pages >= MAX_PAGES || page.posts.length === 0;
  await pool.query(
    `INSERT INTO reddit_backfill (key, after, pages, found, done, updated_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (key) DO UPDATE SET after = $2, pages = $3, found = reddit_backfill.found + $4, done = $5, updated_at = now()`,
    [key, page.after, pages, inserted.length, finished]
  );
  return true;
}

async function pollNew(log: FastifyBaseLogger) {
  for (const sub of SUBREDDITS) {
    try {
      const fresh = await savePosts((await newPosts(sub)).posts, null);
      // Without AI drafts, still ping about strong fresh matches.
      if (!aiConfigured()) {
        for (const p of fresh) {
          const hit = classify(p.title, p.selftext || "");
          if (hit && hit.score >= 70 && ageMs(p.created_utc) < NOTIFY_MAX_AGE_HOURS * 3600_000) {
            await ping(`🔎 **r/${p.subreddit}**: ${p.title}\nhttps://www.reddit.com${p.permalink}`);
          }
        }
      }
    } catch (err) {
      log.warn({ err, sub }, "reddit poll failed");
    }
  }
}

export async function draftsToday(): Promise<number> {
  const r = await pool.query("SELECT COUNT(*) AS n FROM reddit_posts WHERE draft_at > now() - interval '1 day'");
  return Number(r.rows[0].n);
}

export async function writeDraft(id: string): Promise<void> {
  const r = await pool.query("SELECT subreddit, title, body, posted_at FROM reddit_posts WHERE id = $1", [id]);
  const post = r.rows[0];
  if (!post) throw new Error("post not found");
  const d = await draftReply(post);
  await pool.query(
    "UPDATE reddit_posts SET ai_relevance = $2, ai_summary = $3, ai_mention = $4, draft = $5, draft_at = now() WHERE id = $1",
    [id, d.relevance, d.summary.slice(0, 300), d.mention, d.reply]
  );
  const fresh = Date.now() - new Date(post.posted_at).getTime() < NOTIFY_MAX_AGE_HOURS * 3600_000;
  if (fresh && d.relevance >= 70) {
    await ping(`🔎 **r/${post.subreddit}** (${d.relevance}% match): ${post.title}\n${d.summary}\nDraft ready: ${process.env.PANEL_WEB_URL || ""}/admin/reddit`);
  }
}

async function draftNext(log: FastifyBaseLogger) {
  if (!aiConfigured() || (await draftsToday()) >= AI_DAILY_LIMIT) return;
  const next = await pool.query(
    `SELECT id FROM reddit_posts
     WHERE draft IS NULL AND status = 'new' AND NOT archived AND NOT locked
       AND keyword_score >= $1 AND posted_at > now() - make_interval(days => $2)
     ORDER BY posted_at DESC LIMIT 1`,
    [DRAFT_MIN_SCORE, DRAFT_MAX_AGE_DAYS]
  );
  if (!next.rowCount) return;
  try {
    await writeDraft(next.rows[0].id);
  } catch (err) {
    log.warn({ err, id: next.rows[0].id }, "reddit draft failed");
    // Don't retry the same post forever.
    await pool.query("UPDATE reddit_posts SET draft = '', draft_at = now() WHERE id = $1", [next.rows[0].id]);
  }
}

export function startRedditFinder(log: FastifyBaseLogger): () => void {
  if (!redditConfigured()) {
    log.info("reddit finder off (REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET not set)");
    return () => undefined;
  }
  let stopped = false;
  const timers: NodeJS.Timeout[] = [];

  const backfillLoop = async () => {
    while (!stopped) {
      const more = await backfillStep().catch((err) => {
        log.warn({ err }, "reddit backfill step failed");
        return true;
      });
      await new Promise((r) => setTimeout(r, more ? 3000 : 6 * 3600_000));
    }
  };
  backfillLoop();

  const poll = () => pollNew(log).catch((err) => log.warn({ err }, "reddit poll failed"));
  timers.push(setInterval(poll, 10 * 60_000));
  setTimeout(poll, 30_000);
  timers.push(setInterval(() => draftNext(log).catch(() => undefined), 90_000));

  return () => {
    stopped = true;
    timers.forEach(clearInterval);
  };
}
