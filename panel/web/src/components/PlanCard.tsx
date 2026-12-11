import type { ReactNode } from "react";
import type { PlanDefinition } from "@mc-hosting/shared";
import { formatChf } from "../api";

export default function PlanCard({ plan, action, trialDays }: { plan: PlanDefinition; action: ReactNode; trialDays?: number }) {
  return (
    <div className={`card plan-card ${plan.id === "standard" ? "featured" : ""}`}>
      {plan.id === "standard" && <div className="ribbon">Most popular</div>}
      {trialDays ? <div className="trial-badge">{trialDays} days free</div> : null}
      <h2>{plan.name}</h2>
      <p className="muted small plan-desc">{plan.description}</p>
      <div className="price">
        {formatChf(plan.priceChfCents)}
        <span className="muted small"> / month</span>
      </div>
      <ul className="specs">
        <li>
          <strong>{plan.memoryMb / 1024} GB</strong> RAM
        </li>
        <li>
          <strong>{plan.cpuCores}</strong> vCPU
        </li>
        <li>
          <strong>{plan.diskGb} GB</strong> disk per server
        </li>
        <li>
          Up to <strong>{plan.maxServers}</strong> server{plan.maxServers > 1 ? "s" : ""}
        </li>
      </ul>
      <div className={`plan-modpacks ${plan.modpacksSupported ? "" : "no-modpacks"}`}>
        <span className="plan-modpacks-label">{plan.modpacksSupported ? "📦 One-click modpacks" : "📦 Modpacks"}</span>
        <span>{plan.modpacks}</span>
      </div>
      {action}
      {trialDays ? (
        <p className="trial-note">
          Free for {trialDays} days, then {formatChf(plan.priceChfCents)}/month. Card required - cancel any time before
          and you pay nothing. One free trial per customer and card.
        </p>
      ) : null}
    </div>
  );
}
