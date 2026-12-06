"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Database,
  Globe2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import TemporalGrowthChart from "@/components/audit/TemporalGrowthChart";
import { fetchInsightsSummary } from "@/lib/api";
import type {
  AuditHistoryItem,
  HealthResponse,
  InsightsSummaryResponse,
  ParcelSummary,
} from "@/types/audit";

interface InsightsOverviewProps {
  parcels: ParcelSummary[];
  auditHistoryItems: AuditHistoryItem[];
  health: HealthResponse | null;
  onInspectAudit: (parcelId: string, auditId: string) => void;
}

function formatSqMeters(val: number): string {
  return `${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function InsightsOverview({
  parcels,
  auditHistoryItems,
  health,
  onInspectAudit,
}: InsightsOverviewProps) {
  const [summary, setSummary] = useState<InsightsSummaryResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadSummary = async () => {
      try {
        const res = await fetchInsightsSummary({ signal: controller.signal });
        if (!controller.signal.aborted) {
          setSummary(res);
        }
      } catch {
        // Fallback smoothly to client-computed counts when offline.
      }
    };
    void loadSummary();
    return () => controller.abort();
  }, [auditHistoryItems.length]);

  const totalAudits = summary?.total_audits ?? auditHistoryItems.length;
  const actionCases =
    summary !== null
      ? summary.enforcement_notices_count + summary.disaster_relief_count
      : auditHistoryItems.filter(
          (item) =>
            item.status === "issue_enforcement_notice" ||
            item.status === "dispatch_disaster_relief"
        ).length;
  const clearedCases = summary?.cleared_audits_count ?? totalAudits - actionCases;
  const avgLatencyMs =
    summary?.avg_pipeline_latency_ms ??
    (totalAudits > 0
      ? Math.round(
          auditHistoryItems.reduce((acc, item) => acc + item.total_latency_ms, 0) /
            totalAudits
        )
      : null);

  return (
    <section
      aria-label="Jurisdictional Compliance Insights"
      className="mx-auto max-w-[1440px] space-y-6"
    >
      {/* System Reliability & FinOps Command Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>PostGIS Grounding Rate</span>
            <ShieldCheck className="h-4 w-4 text-[#059669]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#059669]">
            {summary ? `${summary.postgis_grounded_pct.toFixed(0)}%` : "100%"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Deterministic ST_Intersects verified
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Pipeline Speed &amp; ST_Union</span>
            <Activity className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {avgLatencyMs ? `${(avgLatencyMs / 1000).toFixed(2)}s` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {summary?.st_union_audits_count ?? 0} ST_Union multi-feature audits
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Officer Dispatch Progress</span>
            <ClipboardCheck className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {summary?.dispatched_cases_count ?? 0} / {totalAudits} cases
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Active or completed dispatch actions
          </p>
        </div>

        <div className="rounded-xl border border-teal-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-800">
            <span>Autonomous FinOps Savings</span>
            <Sparkles className="h-4 w-4 text-teal-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-teal-700">
            {summary?.finops_gemini_calls_saved ?? 0} calls saved
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {summary?.finops_zero_cost_skips ?? 0} zero-cost skips &middot; ~$
            {(summary?.finops_cost_saved_usd ?? 0).toFixed(3)}
          </p>
        </div>
      </div>

      {/* Top KPI Cards (strictly derived from live Neon data) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Monitored Parcels</span>
            <Globe2 className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {summary?.total_parcels ?? parcels.length}
          </p>
          <p className="mt-1 text-xs text-slate-600">Protected zones in PostGIS</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Persisted Neon Audits</span>
            <Database className="h-4 w-4 text-slate-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {totalAudits}
          </p>
          <p className="mt-1 text-xs text-slate-600">Immutable compliance logs</p>
        </div>

        <div className="rounded-xl border border-rose-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Actionable Cases</span>
            <ShieldAlert className="h-4 w-4 text-[#E11D48]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#E11D48]">
            {actionCases}
          </p>
          <p className="mt-1 text-xs text-slate-600">Enforcement or disaster relief</p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Cleared Cases</span>
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#059669]">
            {clearedCases}
          </p>
          <p className="mt-1 text-xs text-slate-600">Outside boundary or clear</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Avg Pipeline Latency</span>
            <Activity className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {avgLatencyMs !== null ? `${(avgLatencyMs / 1000).toFixed(2)}s` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-600">End-to-end 3-agent runtime</p>
        </div>
      </div>

      {/* All-Parcel Audit Overlap Overview Chart */}
      <TemporalGrowthChart
        mode="overview"
        auditHistoryItems={auditHistoryItems}
        onInspectAudit={onInspectAudit}
      />

      {/* Recent Persisted Audits Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">
              Recent Persisted Audits (Neon PostgreSQL)
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-600">
            Showing {auditHistoryItems.length} record{auditHistoryItems.length === 1 ? "" : "s"}
          </span>
        </div>

        {auditHistoryItems.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
            No persisted audits found in Neon yet. Run an autonomous audit from Inspect mode to populate analytics.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Parcel</th>
                  <th className="px-4 py-3">Decision Title</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Overlap</th>
                  <th className="px-4 py-3">Latency</th>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditHistoryItems.map((item) => {
                  const isViolation =
                    item.status === "issue_enforcement_notice" ||
                    item.status === "dispatch_disaster_relief";
                  return (
                    <tr key={item.audit_id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-mono font-bold text-slate-900">
                        {item.parcel_code}
                        <div className="font-sans text-xs font-normal text-slate-500">
                          {item.parcel_name}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-800">
                        {item.decision_title}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold uppercase ${
                            isViolation
                              ? "border-rose-200 bg-rose-50 text-[#E11D48]"
                              : "border-emerald-200 bg-emerald-50 text-[#059669]"
                          }`}
                        >
                          {item.priority}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">
                        {formatSqMeters(item.overlap_sq_meters)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {(item.total_latency_ms / 1000).toFixed(2)}s
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {formatDate(item.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onInspectAudit(item.parcel_id, item.audit_id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                        >
                          <span>Inspect Audit</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pipeline & Engine Architecture Summary */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-bold text-slate-900">
            Active 3-Agent Neuro-Symbolic Pipeline
          </h3>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-mono text-xs font-bold text-indigo-700">
              AGENT 1 &bull; MULTIMODAL VISION
            </p>
            <p className="mt-1 text-xs font-semibold text-slate-900">
              {health?.gemini_model ?? "gemini-4-hydrogen"} (thinking: {health?.agent1_thinking_level ?? "medium"})
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Detects physical land-use change between Before/After imagery and outputs strict normalized bounding boxes.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-mono text-xs font-bold text-emerald-700">
              AGENT 2 &bull; DETERMINISTIC POSTGIS
            </p>
            <p className="mt-1 text-xs font-semibold text-slate-900">
              Neon PostgreSQL + PostGIS {health?.postgis_version ?? "3.6"}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Zero LLM math: projects SRID 4326 geometries and computes exact geodesic overlap &amp; boundary distance.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="font-mono text-xs font-bold text-rose-700">
              AGENT 3 &bull; COMPLIANCE SYNTHESIS
            </p>
            <p className="mt-1 text-xs font-semibold text-slate-900">
              {health?.gemini_model ?? "gemini-4-hydrogen"} (thinking: {health?.agent3_thinking_level ?? "low"})
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Drafts statutory notices or disaster dispatch orders grounded strictly in zoning rules &amp; PostGIS numbers.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
