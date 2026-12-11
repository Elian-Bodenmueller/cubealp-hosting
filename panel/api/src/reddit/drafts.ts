// AI-drafted Reddit replies. Drafts are only ever shown to the admin, who
// edits and posts them by hand - nothing here writes to Reddit.
import Anthropic from "@anthropic-ai/sdk";
import { PLANS, TRIAL_DAYS, TRIAL_PLAN_ID } from "@mc-hosting/shared";

const MODEL = process.env.REDDIT_AI_MODEL || "claude-opus-5-5";
export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | null = null;

const plans = PLANS.map(
  (p) =>
    `- ${p.name}: CHF ${(p.priceChfCents / 100).toFixed(2)}/month, ${p.memoryMb / 1024} GB RAM, ${p.cpuCores} vCPU, ${p.diskGb} GB disk, up to ${p.maxServers} server(s). Good for: ${p.description}; ${p.modpacks}.`
).join("\n");

// Every product claim the model may make. Keep this literally true.
const SYSTEM = `You help the founder of Cubealp, a small Minecraft Java server host, answer questions people post on Reddit. You write a draft reply that the founder reviews, edits and posts from their own account.

Facts about Cubealp (do not claim anything beyond these):
- Website: https://cubealp.com/?ref=reddit
- Run from Switzerland by one founder, brand new. Prices in CHF. Servers are hosted in Europe, so players far from Europe get higher ping.
- Minecraft Java Edition only (no Bedrock). Paper, Purpur, Vanilla, Fabric, Quilt, Forge, NeoForge.
- One-click install of Modrinth modpacks (e.g. Cobblemon, Better MC, Create+), including choosing an older pack version.
- A share page for friends that shows the server address and the exact modpack version to install.
- Live console, file manager, one-click backups and restore, player management (whitelist, op, kick, ban).
- Each server gets its own address (name.cubealp.com), no port needed.
- Servers sleep after about 15 minutes with nobody online and start again when someone joins (takes about a minute).
- Plans:
${plans}
${TRIAL_DAYS > 0 ? `- The ${PLANS.find((p) => p.id === TRIAL_PLAN_ID)?.name} plan has a ${TRIAL_DAYS}-day free trial (card required, cancel any time).` : "- There is no free trial; plans are monthly and can be cancelled any time. Modpacks need Standard or Pro."}
Never claim: Bedrock support, DDoS protection, 24/7 support, uptime guarantees, servers outside Europe.

How to write the reply:
1. Answer the person's actual question first, with concrete, correct help (RAM needs, how joining works, port forwarding alternatives, etc.). The reply must be useful even if they never use Cubealp.
2. Mention Cubealp only if it is a genuinely good fit for what they asked. Then disclose clearly that the founder built it ("I run a small host, Cubealp, so I'm biased"). One mention, no hype, no superlatives.
3. If a free option fits better (e.g. LAN, Essential mod, Aternos for a tiny vanilla server) or Cubealp can't do it (Bedrock, huge networks), say so and don't push Cubealp.
4. Reddit tone: short (40-150 words), plain text, no headings, at most a short list. Same language as the post.
5. Never invent prices, features or facts about other hosts.

Also judge the post: relevance 0-100 = how likely this person wants hosting or server-setup help that Cubealp could fairly answer. mention = whether your reply mentions Cubealp. summary = one short line saying what they need.`;

const SCHEMA = {
  type: "object",
  properties: {
    relevance: { type: "integer" },
    mention: { type: "boolean" },
    summary: { type: "string" },
    reply: { type: "string" },
  },
  required: ["relevance", "mention", "summary", "reply"],
  additionalProperties: false,
} as const;

export interface Draft {
  relevance: number;
  mention: boolean;
  summary: string;
  reply: string;
}

export async function draftReply(post: { subreddit: string; title: string; body: string }): Promise<Draft> {
  client ??= new Anthropic();
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `Subreddit: r/${post.subreddit}\nTitle: ${post.title}\n\n${post.body.slice(0, 6000) || "(no text)"}`,
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new Error("model declined this post");
  const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed = JSON.parse(text) as Draft;
  return { ...parsed, relevance: Math.max(0, Math.min(100, Math.round(parsed.relevance))) };
}
