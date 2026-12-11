"""Finish Stripe setup after the owner has put a live key into panel/api/.env.

Usage (from the repo root):   python infra/stripe_setup.py
Then deploy:                   bash infra/deploy-panel.sh

- Shows which Stripe account the key belongs to (so you can confirm it's right).
- Points the hosting webhook at https://<PANEL_WEB_URL>/api/billing/webhook:
  updates the existing one if this account already has it, otherwise creates it
  and stores its signing secret in .env.
- Clears a portal configuration ID that belongs to a different account (the API
  then creates its own on first use).
Never prints secret values.
"""
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ENV = Path(__file__).resolve().parent.parent / "panel" / "api" / ".env"
API_VERSION = "2026-09-30.endive"  # must match the installed Stripe Node SDK
EVENTS = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "customer.subscription.paused",
    "customer.subscription.resumed",
    "invoice.payment_failed",
    "invoice.paid",
]


def read_env():
    values = {}
    for line in ENV.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^([A-Z_]+)=(.*)$", line)
        if m:
            values[m.group(1)] = m.group(2).strip()
    return values


def set_env(key, value):
    lines = ENV.read_text(encoding="utf-8").splitlines()
    out, done = [], False
    for line in lines:
        if line.startswith(f"{key}="):
            out.append(f"{key}={value}")
            done = True
        else:
            out.append(line)
    if not done:
        out.append(f"{key}={value}")
    ENV.write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")


def stripe(key, method, path, params=None):
    data = urllib.parse.urlencode(params or [], doseq=True).encode() if params else None
    req = urllib.request.Request(f"https://api.stripe.com/v1{path}", data=data, method=method)
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("Stripe-Version", API_VERSION)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return json.load(res)
    except urllib.error.HTTPError as err:
        body = json.load(err)
        raise SystemExit(f"Stripe error on {path}: {body.get('error', {}).get('message', err)}")


def main():
    env = read_env()
    key = env.get("STRIPE_SECRET_KEY", "")
    if not key:
        sys.exit("STRIPE_SECRET_KEY is empty in panel/api/.env - paste the key there first.")
    live = env.get("STRIPE_MODE") == "live"
    if live and not re.match(r"^(sk|rk)_live_", key):
        sys.exit("STRIPE_MODE=live but the key isn't a live key (sk_live_/rk_live_).")
    if not live and not re.match(r"^(sk|rk)_test_", key):
        sys.exit("STRIPE_MODE isn't 'live' but the key isn't a test key.")

    account = stripe(key, "GET", "/account")
    name = (account.get("business_profile") or {}).get("name") or (account.get("settings") or {}).get(
        "dashboard", {}).get("display_name")
    print(f"Stripe account: {account['id']}  name: {name!r}  charges enabled: {account.get('charges_enabled')}")

    url = env.get("PANEL_WEB_URL", "").rstrip("/") + "/api/billing/webhook"
    if not url.startswith("https://"):
        sys.exit(f"PANEL_WEB_URL must be https, got webhook URL {url!r}")

    endpoints = stripe(key, "GET", "/webhook_endpoints?limit=100")["data"]
    ours = [e for e in endpoints if e["url"].endswith("/api/billing/webhook")
            and ("nip.io" in e["url"] or e["url"] == url)]
    params = [("url", url)] + [("enabled_events[]", e) for e in EVENTS]

    if ours and env.get("STRIPE_WEBHOOK_SECRET"):
        endpoint = ours[0]
        stripe(key, "POST", f"/webhook_endpoints/{endpoint['id']}", params)
        print(f"Updated existing webhook {endpoint['id']} -> {url} (signing secret unchanged)")
    else:
        endpoint = stripe(key, "POST", "/webhook_endpoints",
                          params + [("api_version", API_VERSION),
                                    ("description", "Cubealp hosting billing")])
        set_env("STRIPE_WEBHOOK_SECRET", endpoint["secret"])
        print(f"Created webhook {endpoint['id']} -> {url}; signing secret saved to .env")

    portal = env.get("STRIPE_PORTAL_CONFIGURATION_ID", "")
    if portal:
        try:
            stripe(key, "GET", f"/billing_portal/configurations/{portal}")
            print("Customer portal configuration found in this account - kept.")
        except SystemExit:
            set_env("STRIPE_PORTAL_CONFIGURATION_ID", "")
            print("Portal configuration belonged to another account - cleared (recreated on first use).")

    print("\nDone. Now deploy:  bash infra/deploy-panel.sh")


if __name__ == "__main__":
    main()
