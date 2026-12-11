import type { ReactNode } from "react";

// Drafts written from what the platform actually does (2026-10-28). Not legal advice: have them
// checked, replace every [[PLACEHOLDER]], then set PUBLISHED to true and redeploy panel-web.
// Until then the pages show "This document is being prepared"; /impressum?draft=1 (etc.) previews.
//
// Facts these drafts rely on - update the text if any of them change:
// - Panel/website/database: Hetzner, Nuremberg (Germany). Minecraft servers: Hetzner (Germany) or
//   the operator's own server in Switzerland, linked privately via Tailscale.
// - Payments: Stripe (card data never reaches us). Plans CHF 6 / 12 / 24 per month, auto-renewing;
//   No trial since 2026-10-29; Starter can't run modpacks (refused by panel/API); cancel in the Stripe portal.
// - Non-payment: servers are suspended (stopped), not deleted.
// - Backups: in-game backups (newest 5) plus an off-site copy every 6 h, removed when the server is
//   deleted; nightly database dump kept 14 days.
// - Only a login session cookie; no analytics or ad trackers. Signup stores the referring source (?ref=).
// - The players page loads skin avatars from mc-heads.net (the browser sends player names there).
export const PUBLISHED = false;

export interface LegalPage {
  title: string;
  body: ReactNode | null;
}

const Impressum = (
  <>
    <p>
      <strong>[[YOUR FULL NAME OR COMPANY NAME]]</strong>
      <br />
      [[STREET AND NUMBER]]
      <br />
      [[POSTCODE AND TOWN]]
      <br />
      Switzerland
    </p>
    <p>
      Email: <a href="mailto:[[CONTACT EMAIL]]">[[CONTACT EMAIL]]</a>
    </p>
    <p>[[OPTIONAL: Commercial register entry / UID / VAT number, if you have one - otherwise delete this line]]</p>
    <p>
      CubeAlp is an independent hosting service. It is not an official Minecraft product and is not approved by or
      associated with Mojang or Microsoft.
    </p>
  </>
);

const Terms = (
  <>
    <p className="muted small">Last updated: [[DATE]]</p>

    <h2>1. Who you contract with</h2>
    <p>
      CubeAlp ("we") is operated by [[YOUR FULL NAME OR COMPANY NAME]], [[POSTCODE AND TOWN]], Switzerland (see the
      Impressum). These terms apply to every account and server on cubealp.com. By creating an account you accept them.
    </p>

    <h2>2. The service</h2>
    <p>
      We rent you Minecraft: Java Edition servers. Each plan includes the RAM, CPU and disk space shown on the plans page
      at the time you order. You can install plain server software or a modpack from the list; we install and configure
      it automatically, but modpacks are made by third parties and we can't guarantee that every pack or version works.
      Packs we know can't run on a server are not offered.
    </p>
    <p>
      To save resources, a server goes to sleep after a period without players and starts again when someone joins.
      Starting can take a few minutes, especially for large modpacks.
    </p>

    <h2>3. Prices and billing</h2>
    <p>
      Plans are billed monthly in advance in Swiss francs (CHF) through our payment provider Stripe and renew
      automatically each month until cancelled. Prices include [[ "VAT" / "no VAT - not VAT-registered" ]].
    </p>
    <p>
      There is no free trial. Modpacks need the Standard or Pro plan; Starter runs plain servers only (its memory is
      too small for modpacks). The plan page and the server builder show this before you pay.
    </p>

    <h2>4. Cancellation and refunds</h2>
    <p>
      You can cancel at any time in your account's billing settings. The plan then stays active until the end of the
      period you've already paid for. [[REFUND POLICY - e.g. "Payments already made are not refunded, except where the law
      requires it." - or your own rule]]
    </p>

    <h2>5. Non-payment, cancellation and your files</h2>
    <p>
      If a payment fails or a subscription ends, your servers are suspended (stopped) and can be resumed by paying again.
      [[RETENTION RULE - e.g. "If an account stays without an active plan for 30 days, we may delete its servers and
      files."]] Deleting a server deletes its files and backups. You are responsible for keeping your own copies of
      anything important; you can download backups from the server page.
    </p>

    <h2>6. Acceptable use</h2>
    <p>You may not use the service to:</p>
    <ul>
      <li>break the law, or host or share illegal content;</li>
      <li>attack, scan or overload other systems, or run anything other than a Minecraft server (e.g. crypto mining);</li>
      <li>harm other customers or interfere with the platform;</li>
      <li>break Mojang's EULA or commercial usage guidelines (for example on selling in-game advantages).</li>
    </ul>
    <p>
      If you do, we may stop the affected server immediately and close the account. We will tell you why unless the law
      prevents it.
    </p>

    <h2>7. Availability</h2>
    <p>
      We work to keep servers available but can't promise uninterrupted service; maintenance, failures and problems
      with third parties (hosting provider, Mojang, modpack sites) can cause downtime.
    </p>

    <h2>8. Liability</h2>
    <p>
      As far as the law allows, we are only liable for damage we cause intentionally or through gross negligence. We are
      not liable for lost worlds or files, lost profits, or problems caused by modpacks, mods or plugins you install.
    </p>

    <h2>9. Minors</h2>
    <p>
      You must be at least [[MINIMUM AGE - e.g. 18]] to order a paid plan, or have permission from a parent or guardian
      who agrees to these terms.
    </p>

    <h2>10. Changes</h2>
    <p>
      We may change these terms or prices for the future. We'll tell you by email at least 30 days before a change
      affects you; if you don't agree, you can cancel before it applies.
    </p>

    <h2>11. Law and court</h2>
    <p>
      Swiss law applies. The courts at [[YOUR TOWN / CANTON]] have jurisdiction, unless mandatory consumer law says
      otherwise.
    </p>
  </>
);

const Privacy = (
  <>
    <p className="muted small">Last updated: [[DATE]]</p>

    <h2>Who is responsible</h2>
    <p>
      [[YOUR FULL NAME OR COMPANY NAME]], [[STREET AND NUMBER]], [[POSTCODE AND TOWN]], Switzerland, email
      [[CONTACT EMAIL]]. This policy follows the Swiss Federal Act on Data Protection (FADP) and, for customers in the EU,
      the GDPR.
    </p>

    <h2>What we process and why</h2>
    <ul>
      <li>
        <strong>Account:</strong> your email address, a hashed password, when you accepted the terms, and where you came
        from when you signed up (e.g. a referral link). Needed to provide your account (contract) and to understand which
        channels bring customers (legitimate interest).
      </li>
      <li>
        <strong>Payments:</strong> handled by Stripe. We receive your subscription status and payment confirmations, never
        your full card details.
      </li>
      <li>
        <strong>Your servers:</strong> the files you upload or create (worlds, configs, mods) and server logs, which contain
        player names and their IP addresses as Minecraft records them. Needed to run the servers you rent.
      </li>
      <li>
        <strong>Technical logs:</strong> IP addresses and requests to the website, kept briefly for security and to fix
        errors.
      </li>
      <li>
        <strong>Emails:</strong> service emails such as password resets, sent through [[EMAIL PROVIDER]].
      </li>
    </ul>

    <h2>Who receives data</h2>
    <ul>
      <li>Hetzner Online GmbH (Germany) - hosts the website, database and some Minecraft servers.</li>
      <li>Some Minecraft servers run on our own server in Switzerland.</li>
      <li>Stripe (Ireland/USA) - payments.</li>
      <li>[[EMAIL PROVIDER and its country]] - service emails.</li>
      <li>
        When you open the players page, your browser loads skin pictures from mc-heads.net, which receives the player
        names shown.
      </li>
      <li>
        Modpacks and mods are downloaded from Modrinth (USA); this sends our server's address, not your personal data.
      </li>
    </ul>
    <p>
      Where data goes to countries without an adequate level of data protection (e.g. the USA), it is protected by the
      provider's standard contractual clauses or certification.
    </p>

    <h2>How long we keep it</h2>
    <ul>
      <li>Account data: while you have an account, then deleted unless the law requires us to keep it (e.g. accounting records for 10 years).</li>
      <li>Server files and backups: until you delete the server, or as described in the terms after an account ends.</li>
      <li>Database backups: 14 days.</li>
    </ul>

    <h2>Cookies</h2>
    <p>We only use one cookie, which keeps you logged in. We don't use analytics, advertising or tracking cookies.</p>

    <h2>Your rights</h2>
    <p>
      You can ask what data we have about you, have it corrected or deleted, receive a copy, and object to processing based
      on legitimate interest. Email [[CONTACT EMAIL]]. You may also complain to the Swiss Federal Data Protection and
      Information Commissioner (FDPIC) or, in the EU, to your local data protection authority.
    </p>
  </>
);

export const LEGAL: Record<"impressum" | "terms" | "privacy", LegalPage> = {
  impressum: { title: "Impressum", body: PUBLISHED ? Impressum : null },
  terms: { title: "Terms of Service", body: PUBLISHED ? Terms : null },
  privacy: { title: "Privacy Policy", body: PUBLISHED ? Privacy : null },
};

// Owner preview of the unpublished drafts (/impressum?draft=1).
export const DRAFTS: Record<keyof typeof LEGAL, ReactNode> = { impressum: Impressum, terms: Terms, privacy: Privacy };
