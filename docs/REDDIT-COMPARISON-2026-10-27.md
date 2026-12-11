# Linux / physical browser comparison — 2026-10-27

Latest continuation of REDDIT-HTML-COLLECTOR.md. The laptop running this chat is **ELIAN**;
the physical Windows PC accessed through the owner's custom ElianPC Console MCP is **ELIANPC**.

## Verified results

- Linux plain HTTP: 200, 8425-byte shell, zero cards, visible text only `Reddit`.
- Linux Chromium now launches with the sandbox enabled. Its actual rendered response was
  `you've been blocked by network security` with a `file a ticket` link. **No CAPTCHA was offered.**
  Evidence: `/home/you/cubealp-scout/data/linux-browser-comparison.json`.
- Dashboard status now reflects this verified block, replacing the old sandbox-startup failure.
  Normal six-hour access backoff applies. Search-index discovery remains active.
- ElianPC Edge initially displayed `Reddit - Prove your humanity`. Owner completed verification
  manually. The same session then displayed seven Cobblemon cards; two real scrolls expanded this
  to 14 and 21. This proves lazy loading, not exhaustive weekly coverage.
- MinecraftServer's host query displayed 14 mostly recruitment ads. Minecraft's server-host query
  displayed seven cards, including the conditional thread below.

Reviewed https://www.reddit.com/r/Minecraft/comments/1xe7c27/ — “How do you guys play Minecraft with
5–10 friends?” OP compares home hosting, Aternos, Realms and paid servers and asks about availability
when the host is offline. Added to scout: score 50, **needs_source_check**, no draft. Help-first:
compare the options fairly, then check edition/region/budget and current rules before a disclosed
CubeAlp mention. Source `physical_browser_accessibility`, publication precision `relative_day`
(about three days old, +/-1 day); three representative comment excerpts retained, 23 reported.
Collapsed comments are not claimed as checked. Existing answered/dismissed decisions preserved.

https://www.reddit.com/r/cobblemon/comments/1xflyqt/ was rejected in manual review: a player wants
an existing server to join. No comment, message, vote or other outreach was sent.

## Runtime changes

- `reddit_collect.resource_guard`: customer priority still stops browser work; RAM/load checks
  and browser cap of 512 MB / 0.25 CPU remain. During pack tests the browser requires an extra
  512 MB reserve beyond the configured 4500 MB RAM floor. The 3 GB AI model still fully pauses
  on the pack-lab flag. This avoids starving a small browser because tests run continuously.
- `opportunity.free_only`: comparing free and paid hosting no longer means free-only. Scout
  ingestion and compatibility use the same helper. The real reviewed post passes; explicit
  cannot-pay requests remain excluded. Focused read-only checks and Python compilation passed.
- `reddit_browser.py`: optional headed diagnostic/progress output and better access-failure
  evidence. Default Linux renderer remains sandboxed/headless. No challenge-solving automation.

Backups: `data/scout-before-comparison-review-*.sqlite3`, `data/code-before-comparison-review/`.
Only the scout bridge restarted for these source updates; no customer or pack-lab service changes.

## Physical browser reader

Source: `tools/reddit-scout/pc_physical_browser.ps1`.
Runtime: `C:\Users\you\Documents\ElianPC-MCP-Workspace\cubealp-reddit-compare-20261027`.
Modes Observe/Scroll/Open/OpenPostLink/RejectOptionalCookies operate on one Edge window whose
address bar verifies an HTTPS `www.reddit.com/r/...` page. Open accepts only searches, feeds and
canonical posts. Post links are exact previously observed titles (allowing duplicate title anchors).
There are no posting, voting, DM, login or challenge-solving modes. It is an on-demand MCP reader,
not an added unattended Windows scheduled task. The MCP command tool requires local approval.

Snapshots: `physical-browser-last.json`, UTF-8. Read with the MCP read_text_file tool: console
encoding can turn en-dashes into hyphens and break exact matching. Select windows by verified URL,
not title: thread titles often omit the word Reddit. Do not copy cookies/tokens between machines.

`pc_compare.py` and optional headed Playwright mode were staged as separate fresh-session diagnostics
but were not launched on ElianPC. No Playwright dependency was installed there. The working check
reused the physical Edge session the owner manually verified, via Windows accessibility.

## Owner-requested power change

Laptop ELIAN active scheme: AC standby and hibernate timeouts set to zero (never), verified with
powercfg. Battery settings unchanged. ElianPC was targeted first and also has AC sleep/hibernate
disabled; its previous AC values were not captured, so do not claim an exact restoration.
