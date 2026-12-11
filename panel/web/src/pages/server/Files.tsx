import { useEffect, useState } from "react";
import { api, formatBytes, uploadUrl, type FileEntry } from "../../api";

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function join(dir: string, name: string) {
  return dir ? `${dir}/${name}` : name;
}

export default function Files({ serverId }: { serverId: string }) {
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [editing, setEditing] = useState<{ path: string; content: string; original: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  async function load(path = dir) {
    setError(null);
    try {
      setEntries((await api.listFiles(serverId, path)).entries);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    load(dir);
  }, [dir, serverId]);

  async function open(entry: FileEntry) {
    const path = join(dir, entry.name);
    if (entry.isDir) {
      setDir(path);
      return;
    }
    setError(null);
    try {
      const { content } = await api.readFile(serverId, path);
      setEditing({ path, content, original: content });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      await api.writeFile(serverId, editing.path, editing.content);
      setEditing({ ...editing, original: editing.content });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(entry: FileEntry) {
    if (!confirm(`Delete ${entry.isDir ? "folder" : "file"} "${entry.name}"${entry.isDir ? " and everything in it" : ""}?`)) return;
    try {
      await api.deleteFile(serverId, join(dir, entry.name));
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function upload(fileList: FileList | null) {
    if (!fileList?.length) return;
    const tooBig = [...fileList].find((f) => f.size > MAX_UPLOAD_BYTES);
    if (tooBig) {
      setError(`"${tooBig.name}" is larger than 200 MB.`);
      return;
    }
    const form = new FormData();
    for (const f of fileList) form.append("file", f, f.name);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl(serverId, dir));
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      setProgress(null);
      if (xhr.status >= 200 && xhr.status < 300) {
        load();
      } else {
        let msg = `upload failed (${xhr.status})`;
        try {
          const body = JSON.parse(xhr.responseText);
          msg = body.error || body.message || msg;
        } catch {
          // keep generic message
        }
        setError(msg);
      }
    };
    xhr.onerror = () => {
      setProgress(null);
      setError("upload failed - check your connection");
    };
    setError(null);
    setProgress(0);
    xhr.send(form);
  }

  async function create(kind: "file" | "folder") {
    const name = prompt(kind === "file" ? "New file name:" : "New folder name:")?.trim();
    if (!name || name.includes("/")) return;
    try {
      if (kind === "folder") await api.makeDir(serverId, join(dir, name));
      else await api.writeFile(serverId, join(dir, name), "");
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (editing) {
    const dirty = editing.content !== editing.original;
    return (
      <div className="card">
        <div className="row-between">
          <code>/{editing.path}</code>
          <div className="button-row">
            <button className="secondary" onClick={() => (!dirty || confirm("Discard unsaved changes?")) && setEditing(null)}>
              Close
            </button>
            <button onClick={save} disabled={!dirty || saving}>
              {saving ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <textarea
          className="editor"
          spellCheck={false}
          value={editing.content}
          onChange={(e) => setEditing({ ...editing, content: e.target.value })}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "s") {
              e.preventDefault();
              save();
            }
          }}
        />
        <p className="muted small">Most changes take effect after a restart.</p>
      </div>
    );
  }

  const crumbs = dir ? dir.split("/") : [];
  return (
    <div className="card">
      <div className="row-between">
        <div className="breadcrumbs">
          <button className="link" onClick={() => setDir("")}>
            /
          </button>
          {crumbs.map((c, i) => (
            <span key={i}>
              <button className="link" onClick={() => setDir(crumbs.slice(0, i + 1).join("/"))}>
                {c}
              </button>
              /
            </span>
          ))}
        </div>
        <div className="button-row">
          <label className={`button upload-button ${progress !== null ? "disabled" : ""}`}>
            {progress !== null ? `Uploading ${progress}%` : "Upload files"}
            <input
              type="file"
              multiple
              hidden
              disabled={progress !== null}
              onChange={(e) => {
                upload(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
          <button className="secondary" onClick={() => create("file")}>
            New file
          </button>
          <button className="secondary" onClick={() => create("folder")}>
            New folder
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Size</th>
            <th>Modified</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {dir && (
            <tr className="clickable" onClick={() => setDir(crumbs.slice(0, -1).join("/"))}>
              <td>📁 ..</td>
              <td />
              <td />
              <td />
            </tr>
          )}
          {entries?.map((e) => (
            <tr key={e.name} className="clickable" onClick={() => open(e)}>
              <td>
                {e.isDir ? "📁" : "📄"} {e.name}
              </td>
              <td className="muted">{e.isDir ? "" : formatBytes(e.size)}</td>
              <td className="muted">{e.modified ? new Date(e.modified).toLocaleString() : ""}</td>
              <td className="right">
                <button
                  className="link danger-text"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    remove(e);
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries?.length === 0 && <p className="muted">This folder is empty.</p>}
    </div>
  );
}
