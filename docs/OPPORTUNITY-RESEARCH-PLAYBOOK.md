# Evidence-led CubeAlp opportunity research — 2026-10-27

The owner requested that Codex perform research itself, remember the procedure, and implement a
similar smart system. This is the actual research ledger and the decisions learned from it.

## Method used

1. Start from buyer language: small friend group, paid hosting, cannot keep PC on, installing a
   Modrinth/Fabric pack, moving worlds, switching providers. Search globally and by community.
2. Search separate acquisition lanes: direct demand, modpack/creator partnership requests,
   publisher contribution/sponsorship policies, and hosting-provider listings.
3. Open primary sources. Read the request/policy rather than using a result title as permission.
   Distinguish publication date from index crawl date and later comment activity.
4. Compare against CubeAlp's real offering. Features are Java/Modrinth setup, friend join guidance,
   console/files/backups. Do not assume capacity, world upload size, Bedrock support, support hours,
   performance guarantees, free trials for every plan, or functioning checkout.
5. Check whether the result represents a potential CUSTOMER/CHANNEL. A rival host's partnership
   program is usually competitor research, not an advertising prospect. A player server directory
   accepting server IPs is not necessarily a hosting-company directory.
6. Verify the permitted next step: public helpful answer, author partnership research, editorial
   proposal, or directory submission research. Public contact information is not consent to spam.
7. Keep fit, freshness and permission separate. An evergreen publisher policy can be current without
   a recent posting date; a three-month-old sponsorship request is not current demand without a new check.
8. Record URL, exact excerpt, verification time, why it may fit, constraints and next action.
   Missing evidence means a held candidate, not a fabricated fact or automatic rejection as irrelevant.
9. Deduplicate by canonical post/source URL and known author/crosspost; never re-contact the seven
   already answered threads. Don't fill a quota with low-quality or stale matches.

## Actual research ledger

| Source inspected | Decision / lesson |
| --- | --- |
| https://www.reddit.com/r/Minecraft/comments/1xc8pmk/completely_new_to_minecraft_hosting_looking_for/ | Beginner explicitly asks for hosting advice. Indexed publication Oct 22; re-opened original page. Qualify pack, region and players; their security questions do not justify claiming CubeAlp has DDoS protection. |
| https://www.reddit.com/r/Minecraft/comments/1xe62aj/help_our_server_keeps_crashing/ | Oct 24 world upload/restart-loop question. Helpful technical conversation, weaker sales intent. Diagnose first; changing hosts is not established as the fix. |
| https://www.reddit.com/r/cobblemon/comments/1xdz9yk/whats_the_best_modpack_going_around_right_now/ | Oct 24, 7–8 friends choosing a pack. Pack selection is the stated need; hosting purchase is inferred and should score lower. |
| https://boiiiclient.com/write-for-us/ | Explicit Minecraft/server-hosting guide and sponsored-content policy. Potential editorial channel; verify audience, quality, current policy and rates. It is not a guaranteed backlink or approved advertisement. |
| https://modpackengineer.com/ | Describes server/hosting integration with supported partners. Possible professional referral research; already has supported partners, so openness to CubeAlp is unconfirmed. No performance/audience numbers independently verified. |
| https://github.com/GeyserMC/GeyserWebsite/blob/master/HOSTING_PROVIDERS.md | Genuine provider submission instructions, but requires tested Geyser setup. CubeAlp's Geyser/UDP readiness is not established: hold as a capability-dependent future channel, not an immediate listing. |
| https://mclist.co/server/submit | Accepts game-server addresses, not an established hosting-company submission route. Reject for the requested provider listing. |
| https://minecraftatlas.com/submit | Also player-server listings. Same rejection; directory title alone is insufficient. |
| https://www.coalhosting.com/partners/modpack-authors | Competing host's author program. Not a customer seeking a CubeAlp sponsor; use only as competitor context, not an outreach lead. |
| https://alpenglowhosting.com/partners | Competing hosting offer, not independent demand. Same exclusion. |
| https://www.reddit.com/r/mcstaff/comments/1uunjqr/seeking_minecraft_hosting_sponsor/ | Genuine offer of promotion in exchange for hosting, but published July 12, 2026. Too old to call a current lead; don't bypass freshness simply because the fit looks attractive. |
| https://www.reddit.com/r/MinecraftServer/comments/1xfusw6/help_finding_host/ | Fresh, but asks for free hosting and 2 GB world transfer; poor match to documented pricing/upload limits. |
| https://www.reddit.com/r/mcstaff/comments/1xfzbbe/have_you_ever_wanted_to_be_part_of_building_a/ | Recruiting people to build a competing host, not buying hosting. Exclude. |
| Generic creator/business contact results | Many are unrelated gaming/business audiences. Require Minecraft audience evidence and a relevant published commercial/contact policy. A contact page alone is not a strong lead. |

## Query lessons implemented

- Generic "Minecraft hosting partnership" returns hosts marketing THEIR partner programs.
  Prefer "modpack author seeking hosting sponsor" and "community looking for hosting partner".
- "Minecraft server submit" mainly returns player-server directories. Search "hosting provider
  directory submit company" and inspect submission requirements.
- "Minecraft creator business contact" drifts into unrelated creators. Anchor with Minecraft content
  and a stated sponsorship/partnership need, not just an email address.
- Date operators and search recency are retrieval hints, not proof. Store source confidence separately.
- Broad searches are still useful for discovery, but use balanced lanes so sales pages do not dominate.

## Implemented server workflow

`research.py` now rotates demand/partner/editorial/listing lanes and uses a bounded local Ollama
query-planning call at most daily, sharing the hourly model-call budget with classification.
Search uses private SearXNG on wulis, currently the working Bing engine. Search results and readable
primary pages feed the same SQLite queue. Generic external opportunities carry platform, type and
next-action fields. Source/date/policy uncertainty stays visible; it never grants promotional approval.

Research is every four hours; local screening is hourly. Default maximum: six searches, six primary
page inspection attempts and fifteen new candidates per research run; three total model calls/hour.
Search service binds only localhost, 256 MB/0.25 CPU cap; existing services are unchanged.
No browser session/cookies, proxy rotation or CAPTCHA solving. Access denial causes a hold/backoff.

The model is now the already installed general-purpose `gemma3:4b`; earlier stages used a coder
model. The next budgeted production run will establish its behavior; don't claim a model evaluation
that hasn't happened. Planner and classifier share an atomic rolling-hour call budget and file lock.
Irrelevant results may have empty evidence; relevant results must quote the input exactly.

Raw/unscored hits appear under Awaiting AI, not as qualified review items. The live broader run
initially admitted 15 weak hits; applying the research-derived source rules excluded those records
without deletion. This includes rival partner programs, articles mistaken for customer requests,
official product pages, a Reddit mirror and a Q&A site unsuitable for promotional outreach.

Five supplementary evidence-backed records were researched and curated by Codex: three dated
Reddit questions and two channel prospects. Four meet the review-pool rules/threshold; one lower-fit
referral prospect remains in All records. These curated scores are agent judgments, not measured
conversion probabilities, owner policy approval or proof that a partnership is available.

The Codex desktop search automation created during the intermediate approach is PAUSED. The active
research program runs on wulis independently of Codex/the Windows PC. See the server handoff for
current status, real additions and limitations. No program is guaranteed to find "any" opportunity;
search coverage and source access remain bounded and visible.

## Research round 2 — 2026-10-27 afternoon (Claude)

Owner asked for substantially better, fresher opportunities rather than more results. Research was done
by hand first through the private SearXNG on wulis, then encoded in `opportunity.py`/`research.py`.

### Search sources: what actually works from wulis

| Source | Result | Decision |
| --- | --- | --- |
| Brave (via SearXNG) | Returns `publishedDate` and honours `time_range=week/month`. Fresh Reddit posts appear. Rate-limits after ~6 quick queries ("too many requests", SearXNG suspends it for 1 h). | **Only engine used for fresh demand.** Max 3 queries/run, 12 s apart, automatic 3 h backoff when it pushes back. |
| Bing | Works, but ignores the time filter; `site:reddit.com` demand queries returned only evergreen threads (0 of ~20 Reddit hits younger than 21 days across 8 queries). | Used for evergreen lanes (partner/editorial/listing) only. |
| Yahoo | Works, few results, no time filter. | Second evergreen engine. |
| Google, DuckDuckGo, Qwant | Access denied / CAPTCHA. | Disabled in SearXNG (`keep_only: [bing, brave, yahoo]`). No bypass. |
| minecraftforum.net, planetminecraft.com, spigotmc.org | HTTP 403 (Cloudflare) for a read-only client. | Not used. No bypass. |
| Bluesky `public.api.bsky.app` search | HTTP 403 from wulis. Another Bluesky host answered, but switching hosts after a refusal would be circumvention. | Not used. |
| Modrinth API (`api.modrinth.com/v2`) | Official public API, works, rich metadata. | **New partnership lane** (below). |
| Reddit pages / JSON API | API needs approval (see Responsible Builder Policy). | Not fetched any more. Dates come from post IDs instead. |

### Dating Reddit posts without fetching them

Reddit post IDs are sequential base36 numbers. 34 posts with known publication dates were used to
check linear interpolation: leave-one-out error was 0–1 day for all recent ranges (2–4 days only in
sparsely anchored 2024/2025 ranges). `opportunity.reddit_id_date` uses 15 seed anchors plus anchors
learned from Brave dates that agree with the ID model within 3 days (crawl dates that disagree are
ignored). Effect: every Reddit hit gets a real age, stale threads are skipped before storage, and
search-index "unverified date" records are no longer needed for Reddit.

### Demand queries tried (Brave, last month) and what they returned

| Query | Lesson |
| --- | --- |
| `site:reddit.com minecraft server host recommendation friends` | 11 results, mostly off-topic subs; the only Minecraft one (`r/MinecraftServer 1x5e4lw` "Looking for a minecraft server") is a **player wanting to join a server** → new hard filter. |
| `site:reddit.com looking for minecraft server hosting` | Same player post plus a host's own subreddit (`r/GodlikeHosting`) → host-brand communities filtered. |
| `site:reddit.com cobblemon server hosting` | Brave drifts to other games' "server hosting" threads → strict Minecraft-context check stays mandatory. |
| `site:reddit.com aternos alternative` | Drifted completely ("Starlink alternative") → the word "alternative" needs Minecraft anchors; demand queries are generated as need × context. |
| `site:reddit.com best minecraft host for modpack` | r/feedthebeast (blocked community) and pack lists → pack-choice is a lower intent class. |

Accepted by hand before this round (unchanged): r/Minecraft 1xc8pmk (owner since answered), 1xe62aj, r/cobblemon 1xdz9yk.

### Partnership research via Modrinth

Sample of the 60 most-followed server-capable modpacks (2026-10-27): many already advertise a hosting
partner in their description (BisectHosting, Kinetic, Nodecraft, bloom.host; discount codes such as
"code LUNAPIXEL"). That is evidence the channel exists. Active packs with an audience and **no visible
partner** at check time included Homestead (821k downloads, updated Oct 23), Cobblemon Delta
(1.7M, Oct 21), Sensible MC, ArdaCraft, Conquest Reforged, Farming Experience. Client-only performance
packs (Sodium Plus, Vanilla Perfected) appeared in the first automated run and were excluded by
requiring `server_side: required`. Cobblemon Delta, Cobblemon Official and COBBLEVERSE were test-installed
on CubeAlp the same day (about 2.5 GB RAM each); Prominence II boots but needs Pro (5.2 GB).
These are **speculative** leads: no author asked for a host; partners may be named on Discord/CurseForge.

### Qualification rules added

- Explicit intent (`purchase`, `switching`) is separated from support (`setup_help`, `troubleshooting`,
  `pack_choice`) and speculative channels (`partnership`, `editorial`, `listing`); the dashboard labels them.
- Hard exclusions before any model call: players looking for a server to join, server-finder
  communities, host-brand communities/pages, provider ads and promo codes, tutorials, resolved threads,
  blocked communities, reposts with the same title.
- Fit (`compat`): Java only, Europe-hosted, Modrinth one-click; Bedrock/free-only/large networks are poor,
  non-European, CurseForge-only, >20 players or budgets under CHF 6 are "check first".
- Rank = intent weight × fit × freshness (half-life 3 days for time-sensitive requests) × owner-feedback
  penalty, blended 65/35 with the model score when the model output validates.

### Automatically discovered vs. curated

Records with `lane`/`query` set were found by the program. Records without them were curated by an agent
(Codex's five, and the eight seeded answered threads). The dashboard shows "via …" only for program finds.
