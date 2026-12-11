// Static, crawlable landing pages per modpack (/modpack-hosting/<pack>/) plus
// sitemap.xml and robots.txt. Runs after `vite build` and writes into dist/.
// The SPA is invisible to most crawlers' first pass, so these are plain HTML.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { PLANS, TRIAL_DAYS, TRIAL_PLAN_ID } = require("@mc-hosting/shared");

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, "dist");
const SITE = "https://cubealp.com";
const packs = JSON.parse(fs.readFileSync(path.join(root, "seo", "packs.json"), "utf8"));

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const chf = (cents) => `CHF ${(cents / 100).toFixed(2)}`;
const plan = (id) => PLANS.find((p) => p.id === id);
// Modpack pages quote the cheapest plan that can run modpacks (Starter can't).
const cheapest = Math.min(...PLANS.filter((p) => p.modpacksSupported).map((p) => p.priceChfCents));

function page({ title, description, canonical, body, jsonLd }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${canonical}" />
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta name="theme-color" content="#3a7bd5" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Cubealp" />
<meta property="og:url" content="${canonical}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${SITE}/og-image.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="stylesheet" href="/seo.css" />
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : ""}
</head>
<body>
<header class="nav"><div class="wrap nav-inner">
  <a class="brand" href="/"><span class="mark">▣</span> Cubealp</a>
  <nav><a href="/modpack-hosting/">Modpacks</a><a href="/#plans">Plans</a><a class="button" href="/create">Create your server</a></nav>
</div></header>
<main class="wrap">
${body}
</main>
<footer class="wrap footer">
  <a href="/">Cubealp</a> · <a href="/modpack-hosting/">All modpacks</a> · <a href="/impressum">Impressum</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a>
  <p>Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft. Modpacks belong to their authors and are downloaded from Modrinth.</p>
</footer>
<script>
// A visitor who arrived with ?ref=… (e.g. a YouTube description link) keeps that source on signup,
// instead of this page's own "seo-…" ref; the app's attribution.ts stores it on /create.
(function () {
  var ref = new URLSearchParams(location.search).get("ref");
  if (!ref || !/^[a-z0-9][a-z0-9._-]{0,59}$/i.test(ref)) return;
  document.querySelectorAll('a[href^="/create"], a[href^="/signup"]').forEach(function (a) {
    var url = new URL(a.getAttribute("href"), location.origin);
    url.searchParams.set("ref", ref.toLowerCase());
    a.href = url.pathname + url.search;
  });
})();
</script>
</body>
</html>
`;
}

// The builder (/create) sets the server up first and pays last; a pack page pre-searches its pack.
function createLink(ref, pack, plan) {
  return `/create?${plan ? `plan=${plan.id}&` : ""}${pack ? `pack=${encodeURIComponent(pack.name)}&` : ""}ref=${ref}`;
}

function planBox(p, ref, pack) {
  const trial = TRIAL_DAYS > 0 && p.id === TRIAL_PLAN_ID;
  const noModpacks = pack && !p.modpacksSupported;
  return `<div class="card plan${p.id === "standard" ? " featured" : ""}">
  <h3>${esc(p.name)}</h3>
  <div class="price">${chf(p.priceChfCents)}<span> / month</span></div>
  <ul><li><b>${p.memoryMb / 1024} GB</b> RAM</li><li><b>${p.cpuCores}</b> vCPU</li><li><b>${p.diskGb} GB</b> disk</li><li>${esc(p.description)}</li></ul>
  ${noModpacks
    ? `<p class="small">Not for modpacks: ${p.memoryMb / 1024} GB is too little (packs need 2.5-3.5 GB).</p>`
    : `<a class="button" href="${createLink(ref, pack, p)}">${trial ? `Try ${TRIAL_DAYS} days free` : `Choose ${esc(p.name)}`}</a>`}
</div>`;
}

function packPage(pack) {
  const rec = plan(pack.plan);
  const ref = `seo-${pack.path}`;
  const packPlan = PLANS.find((p) => p.id === (pack.plan === "pro" ? "pro" : "standard"));
  const title = `${pack.name} Server Hosting - one-click install | Cubealp`;
  const description = `Host your own ${pack.name} Minecraft server. One-click install of ${pack.packName} (${pack.loader}, MC ${pack.mc}), online in minutes, share link for friends. From ${chf(packPlan.priceChfCents)}/month.`;
  const canonical = `${SITE}/modpack-hosting/${pack.path}/`;
  const others = packs.filter((p) => p.path !== pack.path);
  const faq = [
    [`How much RAM does a ${pack.name} server need?`,
      `We recommend the ${rec.name} plan (${rec.memoryMb / 1024} GB RAM) for ${pack.name} with a small group of friends. Bigger groups or many extra mods need more.`],
    [`How do my friends join my ${pack.name} server?`,
      `They install the same pack version in their launcher (for example Modrinth App, Prism Launcher or CurseForge app). Your server's share page shows the exact version and a download link. Then they add your server address under Multiplayer.`],
    [`Can I add more mods to ${pack.name}?`,
      `Yes. Upload mods into the mods folder with the file manager and restart. Your friends need the same mods on their side.`],
    [`Which version of ${pack.packName} do you install?`,
      `The newest one by default. When you create the server you can also choose an older version, so it matches what your friends have.`],
  ];
  const body = `
<section class="hero">
  <img class="pack-icon" src="${esc(pack.icon)}" alt="${esc(pack.name)} modpack icon" width="96" height="96" />
  <div>
    <p class="eyebrow">Minecraft modpack hosting</p>
    <h1>${esc(pack.keyword.replace(/^./, (c) => c.toUpperCase()))}</h1>
    <p class="lead">${esc(pack.intro)}</p>
    <p class="meta">${esc(pack.packName)} · ${esc(pack.loader)} · Minecraft ${esc(pack.mc)}</p>
    <a class="button big" href="${createLink(ref, pack, packPlan)}">Start your ${esc(pack.name)} server</a>
    <p class="small">Runs on ${esc(packPlan.name)} (${chf(packPlan.priceChfCents)}/month) · set up first, pay at the end · cancel any time</p>
  </div>
</section>

<section class="card">
  <h2>Set up ${esc(pack.name)} in three steps</h2>
  <ol class="steps">
    <li><b>Create an account</b> and pick a plan. For ${esc(pack.name)} we recommend <b>${esc(rec.name)}</b> (${rec.memoryMb / 1024} GB RAM).</li>
    <li><b>Create a server</b>, choose "Modpack", search for <b>${esc(pack.packName)}</b> and click install. We set up ${esc(pack.loader)}, the mods and the configs.</li>
    <li><b>Send your friends the share link.</b> It tells them which pack version to install and the address to join.</li>
  </ol>
</section>

<section class="card">
  <h2>Why host ${esc(pack.name)} on Cubealp</h2>
  <ul class="check">${pack.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}<li>Servers sleep when nobody is online and wake up when someone joins</li></ul>
</section>

<section>
  <h2 class="section">Plans</h2>
  <div class="plans">${PLANS.map((p) => planBox(p, ref, pack)).join("")}</div>
</section>

<section class="card">
  <h2>Questions about ${esc(pack.name)} servers</h2>
  ${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}
</section>

<section>
  <h2 class="section">Other modpacks</h2>
  <div class="packs">${others.map(tile).join("")}</div>
</section>
`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  return page({ title, description, canonical, body, jsonLd });
}

function tile(p) {
  return `<a class="card tile" href="/modpack-hosting/${p.path}/"><img src="${esc(p.icon)}" alt="" width="48" height="48" loading="lazy" /><span><b>${esc(p.name)}</b><small>${esc(p.loader)} · MC ${esc(p.mc)}</small></span></a>`;
}

function hubPage() {
  const body = `
<section class="hero hub">
  <div>
    <p class="eyebrow">Minecraft modpack hosting</p>
    <h1>Modpack server hosting</h1>
    <p class="lead">Install a Modrinth modpack on your own Minecraft server in one click. These are some of the most popular ones - thousands more are a search away in the panel.</p>
    <a class="button big" href="/create?ref=seo-hub">Create your server</a>
  </div>
</section>
<div class="packs">${packs.map(tile).join("")}</div>
`;
  return page({
    title: "Modpack Server Hosting - Cobblemon, Pixelmon, Create & more | Cubealp",
    description: `Host Minecraft modpacks like Cobblemon, Pixelmon and Create+ with a one-click install. From ${chf(cheapest)}/month, run from Switzerland.`,
    canonical: `${SITE}/modpack-hosting/`,
    body,
  });
}

function write(rel, content) {
  const file = path.join(dist, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

write("modpack-hosting/index.html", hubPage());
for (const pack of packs) write(`modpack-hosting/${pack.path}/index.html`, packPage(pack));
fs.copyFileSync(path.join(root, "seo", "seo.css"), path.join(dist, "seo.css"));
fs.cpSync(path.join(root, "seo", "icons"), path.join(dist, "modpack-hosting", "icons"), { recursive: true });

const urls = ["/", "/modpack-hosting/", ...packs.map((p) => `/modpack-hosting/${p.path}/`), "/impressum", "/terms", "/privacy"];
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${SITE}${u}</loc></url>`)
    .join("\n")}\n</urlset>\n`
);
write(
  "robots.txt",
  `User-agent: *\nDisallow: /api/\nDisallow: /dashboard\nDisallow: /servers/\nDisallow: /admin\nDisallow: /plans\nDisallow: /join/\n\nSitemap: ${SITE}/sitemap.xml\n`
);
console.log(`seo: ${packs.length} modpack pages, sitemap with ${urls.length} urls`);
