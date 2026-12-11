CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  plan_id TEXT NOT NULL DEFAULT 'none',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL,
  version TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  port INTEGER UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'provisioning',
  hostname TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  status TEXT NOT NULL DEFAULT 'inactive',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS servers_owner_idx ON servers(owner_id);

-- Incremental migrations (this file re-runs on every startup).
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ALTER COLUMN plan_id SET DEFAULT 'none';
UPDATE users SET plan_id = 'none' WHERE plan_id IN ('free', 'basic');
ALTER TABLE servers ADD COLUMN IF NOT EXISTS host_memory_mb INTEGER NOT NULL DEFAULT 1024;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS modpack_source TEXT;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS modpack_slug TEXT;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS modpack_name TEXT;

-- Billing state is independent of the observed Docker state. Reserved memory
-- continues to count while suspended, so resuming cannot oversubscribe the node.
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_suspended_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_checkout_id TEXT;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS billing_suspended BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS billing_resume BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS subscriptions_stripe_id_idx ON subscriptions(stripe_subscription_id);
CREATE TABLE IF NOT EXISTS billing_events (
  stripe_event_id TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Accounts: terms acceptance, password reset tokens, case-insensitive emails.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets(user_id);

-- Waitlist for when plans are sold out.
CREATE TABLE IF NOT EXISTS waitlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  plan_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_email_idx ON waitlist (lower(email));

-- Multi-node: which machine a server runs on (see src/nodes.ts).
ALTER TABLE servers ADD COLUMN IF NOT EXISTS node_id TEXT NOT NULL DEFAULT 'home';

-- Addresses the owner chose: <address_name>.<BASE_DOMAIN> and an own domain (verified via DNS before
-- it is saved). Both route to the server next to its permanent <slug> address; deleted servers free them.
ALTER TABLE servers ADD COLUMN IF NOT EXISTS address_name TEXT;
ALTER TABLE servers ADD COLUMN IF NOT EXISTS custom_domain TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS servers_address_name_uniq ON servers (address_name)
  WHERE address_name IS NOT NULL AND status <> 'deleted';
CREATE UNIQUE INDEX IF NOT EXISTS servers_custom_domain_uniq ON servers (custom_domain)
  WHERE custom_domain IS NOT NULL AND status <> 'deleted';

-- Free trial: one per account and per card (see billing.ts).
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_used_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_card_fingerprint TEXT;
CREATE INDEX IF NOT EXISTS users_trial_card_idx ON users(trial_card_fingerprint);

-- Marketing attribution: which link (?ref=...) or site brought a signup.
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ref TEXT;

-- Reddit finder (src/reddit/): posts where people ask for hosting/server help,
-- with an AI-drafted reply the admin reviews and posts by hand.
CREATE TABLE IF NOT EXISTS reddit_posts (
  id TEXT PRIMARY KEY,
  subreddit TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  author TEXT,
  permalink TEXT NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL,
  num_comments INT NOT NULL DEFAULT 0,
  score INT NOT NULL DEFAULT 0,
  matched_query TEXT,
  category TEXT NOT NULL,
  keyword_score INT NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT false,
  locked BOOLEAN NOT NULL DEFAULT false,
  ai_relevance INT,
  ai_summary TEXT,
  ai_mention BOOLEAN,
  draft TEXT,
  draft_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'new',
  status_at TIMESTAMPTZ,
  found_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reddit_posts_posted_idx ON reddit_posts(posted_at DESC);
CREATE INDEX IF NOT EXISTS reddit_posts_status_idx ON reddit_posts(status);
CREATE TABLE IF NOT EXISTS reddit_backfill (
  key TEXT PRIMARY KEY,
  after TEXT,
  pages INT NOT NULL DEFAULT 0,
  found INT NOT NULL DEFAULT 0,
  done BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
