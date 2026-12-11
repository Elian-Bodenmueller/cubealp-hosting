// Modpack rulebook: how to install a Modrinth pack correctly on a dedicated server, applied by the
// agent at create time instead of waiting for a crash and repairing it. The learned part comes from
// the pack lab (tools/pack-lab/export_rules.py); manual rules below win over learned ones.
import { LEARNED_PACK_RULES } from "./packRules.generated";

export interface PackRule {
  /** Set when the pack can't run on a server; the panel hides it and refuses to create it. */
  unsupported?: string;
  /** Jar name parts to leave out (client-only mods the pack marks server-compatible). */
  exclude?: string[];
  /** Files the pack wrongly marks client-only that server mods need. */
  forceInclude?: string[];
  /** Container memory the pack lab measured at a 4 GB heap, and the plan that fits it. */
  measuredMb?: number;
  plan?: "standard" | "pro";
  /** Pack version / Minecraft version / date the rule was verified on. */
  verified?: string;
}

const MANUAL_PACK_RULES: Record<string, PackRule> = {
  // 2.3-Fix ships client mods as server-compatible, CIT Resewn even in overrides.
  "zombie-invade-100-days": { exclude: ["Hide-Key-Binding-", "citresewn-", "jecharacters-", "IMBlocker-"] },
  // Broken upstream: the pack's own mods crash a server on startup.
  "mustard-virus": { unsupported: "one of its mods crashes the server on startup" },
  "mythical-network-cobblemon": { unsupported: "one of its mods crashes the server on startup" },
  "minedave": { unsupported: "it crashes on startup without a database it doesn't ship" },
  // libjf loads Minecraft classes in preLaunch, so one mod after another fails "loaded too early".
  "undertale": { unsupported: "one of its libraries breaks other mods on startup" },
  // Ships two incompatible CraftStudioAPI versions; removing either leaves mods without theirs.
  "supernova-empires-2": { unsupported: "it ships two conflicting versions of a required library" },
  // Create Big Cannons needs Flywheel, which the pack marks client-only.
  "mcf": { forceInclude: ["flywheel"] },
  // Litematica Printer is a client tool whose client-only library the server never gets.
  "mods-for-lucky-block-race": { exclude: ["litematica-printer", "litematica_printer"] },
  // Distant Horizons' server entrypoint crashes on its missing config screen in these packs
  // (it only adds far-away rendering for players).
  "horizons1": { exclude: ["DistantHorizons-"] },
  "dbs-minecraft-plus": { exclude: ["DistantHorizons-"] },
  "dbs-minecraft-refined": { exclude: ["DistantHorizons-"] },
  // The pack file itself is damaged (the installer can't unpack it).
  "cobblemon-ori-starlight": { unsupported: "its pack file is damaged and can't be installed" },
  "low-spec-integration-package": { unsupported: "its pack file is damaged and can't be installed" },
  "twd": { unsupported: "its pack file is damaged and can't be installed" },
  // FPS/launcher tweak bundles for players, not server packs.
  "feather-boost": { unsupported: "it's a client-side performance pack, not meant for servers" },
  "feather-launch-fix": { unsupported: "it's a client-side performance pack, not meant for servers" },
  "optifine-for-fabric": { unsupported: "it's a client-side performance pack, not meant for servers" },
  // A mod pins projectile_damage 3.2.2 while the pack ships 3.2.3; only the pack author can fix it.
  "jojos-pack": { unsupported: "two of its mods require different versions of the same library" },
  // A mod needs Forge 47.4+ but the pack pins Forge 47.1.106.
  "terrafirmacraftmodpack": { unsupported: "one of its mods needs a newer Forge than the pack uses" },
};

export const PACK_RULES: Record<string, PackRule> = { ...LEARNED_PACK_RULES, ...MANUAL_PACK_RULES };

export function packRule(source: string, slug: string): PackRule | undefined {
  return source === "modrinth" && Object.prototype.hasOwnProperty.call(PACK_RULES, slug) ? PACK_RULES[slug] : undefined;
}
