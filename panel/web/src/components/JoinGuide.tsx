import { useState } from "react";
import type { JoinInfo } from "../api";

const LOADER_NAMES: Record<string, string> = { FABRIC: "Fabric", QUILT: "Quilt", FORGE: "Forge", NEOFORGE: "NeoForge" };

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copy-field">
      <code>{value}</code>
      <button
        type="button"
        className="secondary small-button"
        onClick={() =>
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? "Copied!" : "Copy"}
      </button>
    </span>
  );
}

function Guide({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`guide ${open ? "open" : ""}`}>
      <button type="button" className="guide-q" onClick={() => setOpen(!open)} aria-expanded={open}>
        {title} <span>{open ? "−" : "+"}</span>
      </button>
      {open && <div className="guide-a">{children}</div>}
    </div>
  );
}

export default function JoinGuide({ info }: { info: JoinInfo }) {
  const pack = info.modpack;

  if (!pack) {
    return (
      <div className="card">
        <h3>How to join</h3>
        <ol className="steps">
          <li>
            Open Minecraft <strong>Java Edition {info.version === "LATEST" ? "(latest release)" : info.version}</strong>.
          </li>
          <li>Multiplayer → Add Server.</li>
          <li>
            Server address: <CopyField value={info.hostname} />
          </li>
          <li>Save and join - no port number needed.</li>
        </ol>
        {["FABRIC", "QUILT", "FORGE", "NEOFORGE"].includes(info.type) && (
          <p className="muted small">
            This is a {LOADER_NAMES[info.type]} server: if the owner added mods that players need
            too, install the same mods in your own {LOADER_NAMES[info.type]} {info.version === "LATEST" ? "" : info.version}{" "}
            profile first.
          </p>
        )}
      </div>
    );
  }

  const sourceName = pack.source === "modrinth" ? "Modrinth" : "CurseForge";
  const versionLabel = pack.version ? `version ${pack.version}` : "the same version as the server";

  return (
    <div className="card join-guide">
      <h3>How to join</h3>
      <p>
        This server runs the modpack <strong>{pack.name}</strong>
        {pack.version && (
          <>
            {" "}
            (<strong>{versionLabel}</strong>)
          </>
        )}
        . Every player needs the <strong>same pack and version</strong> on their own PC - otherwise Minecraft refuses
        to connect.
      </p>

      {!pack.installed && (
        <p className="muted small">The server is still installing the pack - links will show the exact version once it's done.</p>
      )}

      <div className="join-steps">
        <div className="join-step">
          <div className="step-badge">1</div>
          <div>
            <strong>Install the modpack</strong>
            <div className="button-row join-buttons">
              {pack.downloadUrl && (
                <a className="button" href={pack.downloadUrl} rel="noopener noreferrer">
                  Download .mrpack ({pack.version})
                </a>
              )}
              <a className="button secondary-button" href={pack.versionUrl} target="_blank" rel="noopener noreferrer">
                Open this version on {sourceName}
              </a>
              <a className="button secondary-button" href={pack.pageUrl} target="_blank" rel="noopener noreferrer">
                Modpack page
              </a>
            </div>
          </div>
        </div>
        <div className="join-step">
          <div className="step-badge">2</div>
          <div>
            <strong>Start it once</strong>
            <p className="muted small">Launch the pack from your launcher and wait until you reach the main menu.</p>
          </div>
        </div>
        <div className="join-step">
          <div className="step-badge">3</div>
          <div>
            <strong>Add the server</strong>
            <p className="muted small">Multiplayer → Add Server → address:</p>
            <CopyField value={info.hostname} />
          </div>
        </div>
      </div>

      <h3 className="guides-title">Step-by-step guides</h3>
      {pack.source === "modrinth" && (
        <Guide title="Modrinth App (easiest)">
          <ol>
            <li>Install the free Modrinth App from modrinth.com/app.</li>
            <li>
              Click <em>Open this version on Modrinth</em> above and press Install - choose to open it in the Modrinth
              App.
            </li>
            <li>Or: download the .mrpack, then in the app create a new instance and import that file.</li>
            <li>Press Play, then add the server address under Multiplayer.</li>
          </ol>
        </Guide>
      )}
      {pack.source === "curseforge" && (
        <Guide title="CurseForge App (easiest)">
          <ol>
            <li>Install the free CurseForge App and open Minecraft in it.</li>
            <li>
              Search for <strong>{pack.name}</strong> and install it.
            </li>
            <li>
              In the profile's version settings, pick <strong>{pack.version || "the server's version"}</strong> if it
              isn't selected already.
            </li>
            <li>Press Play, then add the server address under Multiplayer.</li>
          </ol>
        </Guide>
      )}
      <Guide title="Prism Launcher (free, works with both)">
        <ol>
          <li>Install Prism Launcher from prismlauncher.org and log in with your Microsoft account.</li>
          <li>
            {pack.source === "modrinth"
              ? "Download the .mrpack above."
              : `Download ${versionLabel} of the pack from the CurseForge page (the .zip file).`}
          </li>
          <li>Add Instance → Import → choose the downloaded file.</li>
          <li>Launch the instance, then add the server address under Multiplayer.</li>
        </ol>
      </Guide>
      <Guide title="The game crashes or is very slow">
        <ul>
          <li>
            Give Minecraft more memory: in your launcher's instance/profile settings set the maximum memory to{" "}
            <strong>6-8 GB</strong> (keep at least 4 GB free for your PC).
          </li>
          <li>Make sure the pack version matches the server ({versionLabel}).</li>
          <li>Don't add or remove mods - the server and every player need the exact same set.</li>
        </ul>
      </Guide>
      <Guide title={'"Mod rejections" or "incompatible" when joining'}>
        <p>Your pack version doesn't match the server's. Reinstall {versionLabel} using the buttons above.</p>
      </Guide>
    </div>
  );
}
