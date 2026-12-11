// First-touch marketing attribution: remembers which link (?ref=tiktok1) or
// which site brought a visitor, so signup can report it to the admin overview.
const KEY = "cubealp-ref";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const REF_RE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;

function referrerSite(): string | null {
  try {
    if (!document.referrer) return null;
    const host = new URL(document.referrer).hostname.toLowerCase();
    if (host === location.hostname) return null;
    return host.replace(/^(www|m|l|lm)\./, "");
  } catch {
    return null;
  }
}

export function captureRef(): void {
  try {
    const fromLink = new URLSearchParams(location.search).get("ref");
    const saved = JSON.parse(localStorage.getItem(KEY) || "null") as { ref: string; at: number } | null;
    if (saved && Date.now() - saved.at < MAX_AGE_MS && !fromLink) return;
    const ref = fromLink && REF_RE.test(fromLink) ? fromLink.toLowerCase() : referrerSite();
    if (ref) localStorage.setItem(KEY, JSON.stringify({ ref, at: Date.now() }));
  } catch {
    // storage blocked - attribution is optional
  }
}

export function savedRef(): string | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null") as { ref: string; at: number } | null;
    return saved && Date.now() - saved.at < MAX_AGE_MS ? saved.ref : undefined;
  } catch {
    return undefined;
  }
}
