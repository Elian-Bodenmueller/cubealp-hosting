// Cheap keyword scoring, run on every post. Only posts that score well get an
// AI draft, so the AI bill stays small even when the backfill reads thousands.
export const CATEGORIES = {
  hosting_choice: "Which host should I use?",
  setup_help: "How do I make a server / play with friends?",
  modpack_server: "Running a modpack on a server",
  performance: "Lag, RAM, crashes on a server",
  host_complaint: "Problems with their current host",
  other: "Other server questions",
} as const;
export type Category = keyof typeof CATEGORIES;

const HOSTS = /\b(aternos|apex ?hosting|shockbyte|bisect|minehut|exaroton|pebblehost|bloom\.host|sparked ?host|ggservers|scalacube|falix|godlike|nitrado|realms)\b/i;
const SERVER = /\b(servers?|host(ing)?|multiplayer|smp)\b/i;

const RULES: { category: Category; re: RegExp; points: number }[] = [
  { category: "hosting_choice", re: /\b(which|what|best|good|cheap|recommend(ed|ation)?s?|reliable|affordable)\b.{0,40}\b(host(ing)?|server provider)\b/i, points: 60 },
  { category: "hosting_choice", re: /\b(host(ing)? (recommendation|suggestion)s?|where (should|can|do) i host|looking for (a )?host)\b/i, points: 60 },
  { category: "setup_help", re: /\b(how (do|can|to)|help).{0,40}\b(make|set ?up|start|create|host|run)\b.{0,30}\bserver\b/i, points: 45 },
  { category: "setup_help", re: /\b(play|playing) with (my )?friends\b|\bport ?forward(ing)?\b|\bserver for (me and )?(my )?friends\b/i, points: 40 },
  { category: "modpack_server", re: /\bmod ?pack\b.{0,60}\bserver\b|\bserver\b.{0,60}\bmod ?pack\b|\bserver ?pack\b/i, points: 35 },
  { category: "performance", re: /\b(lag(gy|ging)?|tps|how much ram|ram (for|do i need)|out of memory|crash(es|ing)?)\b/i, points: 20 },
  { category: "host_complaint", re: /\b(aternos|apex|shockbyte|minehut|bisect)\b.{0,60}\b(queue|slow|lag|expensive|down|bad|terrible|alternative)\b/i, points: 50 },
];

export interface Classification {
  category: Category;
  score: number;
}

export function classify(title: string, body: string): Classification | null {
  const text = `${title}\n${body.slice(0, 3000)}`;
  if (!SERVER.test(text) && !HOSTS.test(text)) return null;
  const hits = new Map<Category, number>();
  for (const rule of RULES) {
    if (rule.re.test(text)) hits.set(rule.category, Math.max(hits.get(rule.category) || 0, rule.points));
  }
  let score = [...hits.values()].reduce((a, b) => a + b, 0);
  if (HOSTS.test(text)) score += 15;
  if (/\?/.test(title)) score += 10;
  if (/\b(cobblemon|pixelmon|create|better ?mc|all the mods|atm\d*|prominence|fabric|forge|neoforge)\b/i.test(text)) score += 10;
  if (!hits.size && score < 25) return null;
  const category = [...hits.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "other";
  return { category, score: Math.min(100, score) };
}
