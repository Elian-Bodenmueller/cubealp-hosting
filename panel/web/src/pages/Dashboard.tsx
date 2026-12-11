import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { PlanDefinition, ServerRecord } from "@mc-hosting/shared";
import { api, MC_VERSIONS, packPayload, SOFTWARE_OPTIONS, versionLabel, type SelectedModpack } from "../api";
import ModpackPicker from "../components/ModpackPicker";
import { useAuth } from "../AuthContext";
import Layout, { StatusBadge } from "../components/Layout";


export default function Dashboard() {
  const { user } = useAuth();
  const [servers, setServers] = useState<ServerRecord[] | null>(null);
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [{ servers }, { plans }] = await Promise.all([api.listServers(), api.plans()]);
      setServers(servers);
      setPlans(plans);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const userPlan = plans.find((p) => p.id === user?.plan_id);
  const canCreate = user?.is_admin || !!userPlan;

  return (
    <Layout>
      <div className="page-head">
        <div>
          <h1>Your servers</h1>
          <p className="muted">
            {user?.is_admin
              ? "Admin account - you can create servers on any plan."
              : userPlan
                ? `${userPlan.name} plan · up to ${userPlan.maxServers} server(s)`
                : "No active plan yet."}
          </p>
        </div>
        {canCreate ? (
          <button onClick={() => setShowCreate(!showCreate)}>{showCreate ? "Cancel" : "+ New server"}</button>
        ) : (
          <Link className="button" to="/plans">
            Choose a plan
          </Link>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {showCreate && (
        <CreateServerForm
          plans={plans}
          isAdmin={!!user?.is_admin}
          userPlanMb={userPlan?.memoryMb}
          onCreated={() => {
            setShowCreate(false);
            load();
          }}
          onError={setError}
        />
      )}

      {servers === null ? (
        <p className="muted">Loading…</p>
      ) : servers.length === 0 ? (
        <div className="card empty">
          <h3>No servers yet</h3>
          <p className="muted">
            {canCreate ? "Create your first server - it's ready in about two minutes." : "Pick a plan to get started."}
          </p>
        </div>
      ) : (
        <div className="server-grid">
          {servers.map((s) => (
            <Link key={s.id} to={`/servers/${s.id}`} className="card server-card">
              <div className="row-between">
                <strong>{s.name}</strong>
                <StatusBadge status={s.status} />
              </div>
              <div className="muted small">
                {s.modpack_name ? `${s.modpack_name} (modpack)` : s.type} · {s.version} ·{" "}
                {plans.find((p) => p.id === s.plan_id)?.name || ""}
              </div>
              <code className="address">{s.hostname}</code>
            </Link>
          ))}
        </div>
      )}
    </Layout>
  );
}

function CreateServerForm({
  plans,
  isAdmin,
  userPlanMb,
  onCreated,
  onError,
}: {
  plans: PlanDefinition[];
  isAdmin: boolean;
  userPlanMb?: number;
  onCreated: () => void;
  onError: (msg: string) => void;
}) {
  const [mode, setMode] = useState<"plain" | "modpack">("plain");
  const [name, setName] = useState("");
  const [type, setType] = useState("PAPER");
  const [version, setVersion] = useState(MC_VERSIONS[0]);
  const [planId, setPlanId] = useState(plans[0]?.id || "starter");
  const [pack, setPack] = useState<SelectedModpack | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "modpack" && !pack) {
      onError("Pick a modpack first.");
      return;
    }
    setSubmitting(true);
    onError("");
    try {
      await api.createServer({
        name,
        planId: isAdmin ? planId : undefined,
        ...(mode === "modpack" && pack
          ? { modpack: packPayload(pack) }
          : { type, version }),
      });
      onCreated();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const planMb = isAdmin ? plans.find((p) => p.id === planId)?.memoryMb : userPlanMb;

  return (
    <form className="card create-form" onSubmit={onSubmit}>
      <div className="tabs inline-tabs">
        <button type="button" className={mode === "plain" ? "tab active" : "tab"} onClick={() => setMode("plain")}>
          Plain server
        </button>
        <button type="button" className={mode === "modpack" ? "tab active" : "tab"} onClick={() => setMode("modpack")}>
          Modpack
        </button>
      </div>

      <div className="form-grid">
        <label>
          Server name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={mode === "modpack" ? "Our Modded World" : "My Survival World"}
            maxLength={64}
            required
          />
        </label>
        {mode === "plain" && (
          <>
            <label>
              Software
              <select value={type} onChange={(e) => setType(e.target.value)}>
                {SOFTWARE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Minecraft version
              <select value={version} onChange={(e) => setVersion(e.target.value)}>
                {MC_VERSIONS.map((v) => (
                  <option key={v} value={v}>
                    {versionLabel(v)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {isAdmin && (
          <label>
            Plan (admin)
            <select value={planId} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} - {p.memoryMb / 1024} GB
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {mode === "modpack" && <ModpackPicker selected={pack} onSelect={setPack} planMb={planMb} />}

      <div className="form-actions">
        <button type="submit" disabled={submitting || (mode === "modpack" && !pack)}>
          {submitting ? "Creating…" : mode === "modpack" && pack ? `Install ${pack.name}` : "Create server"}
        </button>
      </div>
    </form>
  );
}
