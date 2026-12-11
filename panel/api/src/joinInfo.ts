import * as agent from "./agentClient";

interface ServerRow {
  name: string;
  slug: string;
  hostname: string;
  type: string;
  version: string;
  modpack_source: "modrinth" | "curseforge" | null;
  modpack_slug: string | null;
  modpack_name: string | null;
}

const fileUrlCache = new Map<string, string | null>();

// Direct .mrpack download for the exact version the server installed, so
// players can import it into any launcher.
async function modrinthPackUrl(versionId: string): Promise<string | null> {
  if (fileUrlCache.has(versionId)) return fileUrlCache.get(versionId)!;
  try {
    const res = await fetch(`https://api.modrinth.com/v2/version/${encodeURIComponent(versionId)}`, {
      headers: { "User-Agent": "mc-hosting-panel/0.1" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { files: { url: string; primary: boolean }[] };
    const file = body.files.find((f) => f.primary) || body.files[0];
    const url = file && new URL(file.url).hostname === "cdn.modrinth.com" ? file.url : null;
    fileUrlCache.set(versionId, url);
    return url;
  } catch {
    return null;
  }
}

export async function joinInfo(server: ServerRow) {
  const base = {
    name: server.name,
    hostname: server.hostname,
    type: server.type,
    version: server.version,
  };
  if (!server.modpack_source || !server.modpack_slug) return { ...base, modpack: null };

  const info = await agent.modpackInfo(server.slug).catch(() => ({ installed: false }) as agent.InstalledModpack);
  const slug = encodeURIComponent(server.modpack_slug);
  const versionId = info.versionId ? encodeURIComponent(info.versionId) : null;

  const pageUrl =
    server.modpack_source === "modrinth"
      ? `https://modrinth.com/modpack/${slug}`
      : `https://www.curseforge.com/minecraft/modpacks/${slug}`;
  const versionUrl =
    server.modpack_source === "modrinth"
      ? versionId ? `${pageUrl}/version/${versionId}` : `${pageUrl}/versions`
      : versionId ? `${pageUrl}/files/${versionId}` : `${pageUrl}/files`;
  const downloadUrl =
    server.modpack_source === "modrinth" && info.versionId ? await modrinthPackUrl(info.versionId) : null;

  return {
    ...base,
    modpack: {
      source: server.modpack_source,
      name: info.name || server.modpack_name,
      version: info.version || null,
      installed: info.installed,
      loader: info.loader || null,
      pageUrl,
      versionUrl,
      downloadUrl,
    },
  };
}
