"""Creates infra/luminblox/.env for a fresh LuminBlox deployment. Prints no secrets.

- Generates DB password, session secret and a new advice admin code (the code
  itself goes to admin-code.txt next to this file, git-ignored; only its
  SHA-256 goes into .env).
- Uses the Stripe key from panel/api/.env (same Stripe account as Cubealp).
- Replaces the LuminBlox webhook endpoint (its old signing secret was lost with
  the old server): creates a new one for the same URL and events, disables the old one.
- Reads the Illuminate Pro customer-portal login URL from Stripe, if one exists.
Re-running keeps existing generated values and won't create a second webhook.
"""
import hashlib
import json
import re
import secrets
import sys
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENV = HERE / ".env"
CUBEALP_ENV = HERE.parent.parent / "panel" / "api" / ".env"
WEBHOOK_URL = "https://luminblox.com/api/billing/stripe/webhook"


def read_env(path):
    if not path.exists():
        return {}
    return dict(re.match(r"^([A-Z0-9_]+)=(.*)$", l).groups() for l in path.read_text(encoding="utf-8").splitlines()
                if re.match(r"^[A-Z0-9_]+=", l))


def stripe(key, method, path, params=None):
    data = urllib.parse.urlencode(params or [], doseq=True).encode() if params is not None else None
    req = urllib.request.Request(f"https://api.stripe.com/v1{path}", data=data, method=method,
                                 headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.load(res)


def main():
    old = read_env(ENV)
    key = read_env(CUBEALP_ENV)["STRIPE_SECRET_KEY"]
    env = {
        "NODE_ENV": "production",
        "BASE_URL": "https://luminblox.com",
        "LUMINBLOX_DB_PASSWORD": old.get("LUMINBLOX_DB_PASSWORD") or secrets.token_hex(24),
        "SESSION_SECRET": old.get("SESSION_SECRET") or secrets.token_hex(32),
        "STRIPE_SECRET_KEY": key,
        "PRO_BILLING_ENABLED": "true",
        # The app constructs these clients at startup and crashes without values.
        # Placeholders keep it running with email / Google login switched off.
        "RESEND_API_KEY": old.get("RESEND_API_KEY") or "re_placeholder_email_disabled",
        "EMAIL_FROM": old.get("EMAIL_FROM", ""),
        "GOOGLE_CLIENT_ID": old.get("GOOGLE_CLIENT_ID") or "placeholder-google-login-disabled",
        "GOOGLE_CLIENT_SECRET": old.get("GOOGLE_CLIENT_SECRET") or "placeholder-google-login-disabled",
        "GOOGLE_CALLBACK_URL": "https://luminblox.com/api/auth/google/callback",
        "R2_ENDPOINT": old.get("R2_ENDPOINT", ""),
        "R2_ACCESS_KEY": old.get("R2_ACCESS_KEY", ""),
        "R2_SECRET_KEY": old.get("R2_SECRET_KEY", ""),
        "R2_BUCKET": old.get("R2_BUCKET", ""),
        "ADVICE_DISCORD_WEBHOOK_URL": old.get("ADVICE_DISCORD_WEBHOOK_URL", ""),
    }

    if old.get("ADVICE_ADMIN_CODE_SHA256"):
        env["ADVICE_ADMIN_CODE_SHA256"] = old["ADVICE_ADMIN_CODE_SHA256"]
    else:
        code = secrets.token_urlsafe(18)
        (HERE / "admin-code.txt").write_text(
            "LuminBlox advice owner login code (keep private):\n" + code + "\n", encoding="utf-8")
        env["ADVICE_ADMIN_CODE_SHA256"] = hashlib.sha256(code.encode()).hexdigest()
        print("New advice admin code written to infra/luminblox/admin-code.txt")

    endpoints = stripe(key, "GET", "/webhook_endpoints?limit=100")["data"]
    ours = [e for e in endpoints if e["url"] == WEBHOOK_URL]
    mine = [e for e in ours if e.get("metadata", {}).get("deployed_by") == "cubealp-infra"]
    if "--replace-webhook" not in sys.argv:
        # Changing the live Stripe account needs the owner's explicit go-ahead.
        env["ILL_STRIPE_WEBHOOK_SECRET"] = old.get("ILL_STRIPE_WEBHOOK_SECRET", "")
        print("Stripe webhook left unchanged (run with --replace-webhook, or paste the existing "
              "endpoint's signing secret into ILL_STRIPE_WEBHOOK_SECRET). Pro billing stays off until then.")
    elif mine and old.get("ILL_STRIPE_WEBHOOK_SECRET"):
        env["ILL_STRIPE_WEBHOOK_SECRET"] = old["ILL_STRIPE_WEBHOOK_SECRET"]
        print(f"Webhook {mine[0]['id']} already set up - kept")
    else:
        events = sorted({ev for e in ours for ev in e["enabled_events"]}) or [
            "checkout.session.completed", "customer.subscription.created", "customer.subscription.updated",
            "customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"]
        params = [("url", WEBHOOK_URL), ("description", "LuminBlox Illuminate Pro (Hetzner)"),
                  ("metadata[deployed_by]", "cubealp-infra")] + [("enabled_events[]", ev) for ev in events]
        if ours and ours[0].get("api_version"):
            params.append(("api_version", ours[0]["api_version"]))
        created = stripe(key, "POST", "/webhook_endpoints", params)
        env["ILL_STRIPE_WEBHOOK_SECRET"] = created["secret"]
        print(f"Created webhook {created['id']} for {WEBHOOK_URL} ({len(events)} events)")
        for e in ours:
            stripe(key, "POST", f"/webhook_endpoints/{e['id']}", [("disabled", "true")])
            print(f"Disabled old webhook {e['id']} (its signing secret was lost with the old server)")

    portal = ""
    for c in stripe(key, "GET", "/billing_portal/configurations?limit=100")["data"]:
        lp = c.get("login_page") or {}
        if c.get("active") and lp.get("enabled") and lp.get("url"):
            portal = lp["url"]
            print(f"Customer portal login URL found (config {c['id']})")
            break
    env["PRO_CUSTOMER_PORTAL_URL"] = portal or old.get("PRO_CUSTOMER_PORTAL_URL", "")
    if not env["PRO_CUSTOMER_PORTAL_URL"]:
        print("No customer portal login URL found in Stripe - members won't see a 'manage subscription' link")

    ENV.write_text("\n".join(f"{k}={v}" for k, v in env.items()) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {ENV} ({len(env)} settings)")


if __name__ == "__main__":
    main()
