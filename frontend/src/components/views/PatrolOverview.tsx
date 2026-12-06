"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  Gauge,
  Loader2,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";

import {
  ApiError,
  fetchPatrolRuns,
  fetchPatrolSummary,
  runPatrolSweep,
  testPatrolWebhook,
} from "@/lib/api";
import type {
  AuditHistoryItem,
  ParcelSummary,
  PatrolPriorityTier,
  PatrolRunResponse,
  PatrolSummaryResponse,
} from "@/types/audit";

type TriageFilter = "all" | "critical" | "high" | "cleared_skipped";

interface PatrolOverviewProps {
  parcels?: ParcelSummary[];
  auditHistoryItems?: AuditHistoryItem[];
  onInspectParcel: (parcelIdOrCode: string, auditId?: string) => void;
}

const WEBHOOK_STORAGE_KEY = "geoaudit_webhook_url";

const TIER_META: Record<
  PatrolPriorityTier,
  { label: string; badgeClass: string; barClass: string }
> = {
  CRITICAL: {
    label: "CRITICAL",
    badgeClass: "border-rose-200 bg-rose-50 text-[#E11D48]",
    barClass: "bg-[#E11D48]",
  },
  HIGH: {
    label: "HIGH",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
    barClass: "bg-amber-500",
  },
  CLEARED: {
    label: "CLEARED",
    badgeClass: "border-emerald-200 bg-emerald-50 text-[#059669]",
    barClass: "bg-[#059669]",
  },
  ZERO_COST_SKIP: {
    label: "ZERO-COST SKIP",
    badgeClass: "border-teal-200 bg-teal-50 text-teal-800",
    barClass: "bg-teal-500",
  },
  PENDING_IMAGERY: {
    label: "PENDING IMAGERY",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-600",
    barClass: "bg-slate-400",
  },
};

function formatSqMeters(val: number): string {
  return `${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

function formatTimestamp(iso: string): string {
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

export default function PatrolOverview({
  parcels = [],
  onInspectParcel,
}: PatrolOverviewProps) {
  const [recentRuns, setRecentRuns] = useState<PatrolRunResponse[]>([]);
  const [activeRun, setActiveRun] = useState<PatrolRunResponse | null>(null);
  const [summary, setSummary] = useState<PatrolSummaryResponse | null>(null);
  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [sweepError, setSweepError] = useState<string | null>(null);

  const [tierFilter, setTierFilter] = useState<TriageFilter>("all");
  const [showWebhookDrawer, setShowWebhookDrawer] = useState<boolean>(false);
  const [webhookUrl, setWebhookUrl] = useState<string>("");
  const [thresholdPct, setThresholdPct] = useState<number>(1.5);

  const [isTestingWebhook, setIsTestingWebhook] = useState<boolean>(false);
  const [webhookFeedback, setWebhookFeedback] = useState<{
    tone: "emerald" | "rose";
    text: string;
  } | null>(null);

  const loadPatrolData = useCallback(async (signal?: AbortSignal) => {
    try {
      const [runs, sum] = await Promise.all([
        fetchPatrolRuns(5, { signal }),
        fetchPatrolSummary({ signal }),
      ]);
      if (signal?.aborted) return;
      setRecentRuns(runs);
      setActiveRun((prev) => {
        if (prev && runs.some((r) => r.id === prev.id)) {
          return runs.find((r) => r.id === prev.id) ?? runs[0] ?? null;
        }
        return runs[0] ?? null;
      });
      setSummary(sum);
    } catch {
      // Preserve existing state if transient poll fails.
    } finally {
      if (!signal?.aborted) {
        setIsLoadingInitial(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    try {
      const savedUrl = window.localStorage.getItem(WEBHOOK_STORAGE_KEY);
      if (savedUrl) {
        setWebhookUrl(savedUrl);
      }
    } catch {
      // Ignore storage access failures.
    }
    void loadPatrolData(controller.signal);
    return () => controller.abort();
  }, [loadPatrolData]);

  const handleWebhookChange = (nextUrl: string) => {
    setWebhookUrl(nextUrl);
    setWebhookFeedback(null);
    try {
      if (nextUrl.trim()) {
        window.localStorage.setItem(WEBHOOK_STORAGE_KEY, nextUrl);
      } else {
        window.localStorage.removeItem(WEBHOOK_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors.
    }
  };

  const handleRunPatrolSweep = async () => {
    if (isSweeping) return;
    setSweepError(null);
    setIsSweeping(true);
    try {
      const created = await runPatrolSweep({
        mode: "dry_run",
        pixel_diff_threshold_pct: thresholdPct,
        webhook_url: webhookUrl.trim() || null,
      });
      setActiveRun(created);
      setRecentRuns((prev) =>
        [created, ...prev.filter((r) => r.id !== created.id)].slice(0, 5)
      );
      const updatedSummary = await fetchPatrolSummary();
      setSummary(updatedSummary);
    } catch (err) {
      setSweepError(
        err instanceof Error ? err.message : "Failed to execute patrol sweep."
      );
    } finally {
      setIsSweeping(false);
    }
  };

  const handleSendTestWebhook = async () => {
    if (isTestingWebhook) return;
    setWebhookFeedback(null);
    if (!webhookUrl.trim()) {
      setWebhookFeedback({
        tone: "rose",
        text: "Enter an http:// or https:// webhook URL first.",
      });
      return;
    }

    setIsTestingWebhook(true);
    try {
      const res = await testPatrolWebhook({
        webhook_url: webhookUrl.trim(),
        parcel_code: "LB-01",
      });
      if (res.delivered) {
        setWebhookFeedback({
          tone: "emerald",
          text: `Delivered (${res.target_format}) — ${res.detail}`,
        });
      } else {
        setWebhookFeedback({
          tone: "rose",
          text: `Target unreachable — ${res.detail}`,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setWebhookFeedback({
          tone: "rose",
          text: `Invalid URL — ${err.detail}`,
        });
      } else {
        setWebhookFeedback({
          tone: "rose",
          text:
            err instanceof Error ? err.message : "Webhook connectivity failed.",
        });
      }
    } finally {
      setIsTestingWebhook(false);
    }
  };

  const triageItems = activeRun?.triage_items ?? [];
  const filteredItems = triageItems.filter((item) => {
    if (tierFilter === "critical") return item.priority_tier === "CRITICAL";
    if (tierFilter === "high") return item.priority_tier === "HIGH";
    if (tierFilter === "cleared_skipped") {
      return (
        item.priority_tier === "CLEARED" ||
        item.priority_tier === "ZERO_COST_SKIP"
      );
    }
    return true;
  });

  const criticalCount = activeRun?.critical_count ?? 0;
  const highCount = activeRun?.high_count ?? 0;
  const zeroCostSkips = activeRun?.zero_cost_skips ?? 0;
  const totalCallsSaved = summary?.total_gemini_calls_saved ?? 0;
  const estimatedUsdSaved = summary?.estimated_cost_saved_usd ?? 0;

  return (
    <section
      aria-label="Autonomous Patrol Command Center"
      className="mx-auto max-w-[1440px] space-y-5"
    >
      {/* Top Command Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold tracking-tight text-slate-900">
              Autonomous Patrol &amp; Triage
            </h2>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#059669]">
              FinOps Dry-Run Guard
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Sweeps all monitored zones, skips unchanged imagery at zero AI cost, and prioritizes critical violations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowWebhookDrawer((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold shadow-xs transition ${
              showWebhookDrawer
                ? "border-slate-900 bg-slate-100 text-slate-900"
                : "border-[#E2E8F0] bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            <Bell className="h-3.5 w-3.5 text-slate-600" />
            <span>Webhook Alerts</span>
          </button>

          <button
            type="button"
            disabled={isSweeping}
            onClick={() => void handleRunPatrolSweep()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-65"
          >
            {isSweeping ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>Running Patrol Sweep...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-emerald-400" />
                <span>Run Patrol Sweep</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Webhook Alert Connector */}
      <AnimatePresence>
        {showWebhookDrawer && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5"
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_220px_auto] lg:items-end">
              <div>
                <label
                  htmlFor="patrol-webhook-url"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Discord / Slack / Custom JSON Webhook URL
                </label>
                <input
                  id="patrol-webhook-url"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => handleWebhookChange(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/... or https://hooks.slack.com/services/..."
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="patrol-threshold-select"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Pixel-Diff Threshold
                </label>
                <select
                  id="patrol-threshold-select"
                  value={String(thresholdPct)}
                  onChange={(e) => setThresholdPct(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                >
                  <option value="1">1.0% (Strict)</option>
                  <option value="1.5">1.5% (Default)</option>
                  <option value="3">3.0% (Aggressive)</option>
                </select>
              </div>

              <button
                type="button"
                disabled={isTestingWebhook}
                onClick={() => void handleSendTestWebhook()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-60"
              >
                {isTestingWebhook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-600" />
                ) : (
                  <Send className="h-3.5 w-3.5 text-[#059669]" />
                )}
                <span>Send Test Alert</span>
              </button>
            </div>

            {webhookFeedback && (
              <div
                className={`mt-3 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  webhookFeedback.tone === "emerald"
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : "border-rose-200 bg-rose-50 text-[#E11D48]"
                }`}
              >
                {webhookFeedback.tone === "emerald" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{webhookFeedback.text}</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {sweepError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-[#E11D48]">
          {sweepError}
        </div>
      )}

      {/* 4 Compact FinOps & Risk KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-rose-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Critical / High Alerts</span>
            <ShieldAlert className="h-4 w-4 text-[#E11D48]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#E11D48]">
            {criticalCount + highCount}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {criticalCount} Critical &middot; {highCount} High priority
          </p>
        </div>

        <div className="rounded-xl border border-teal-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-800">
            <span>FinOps Zero-Cost Skips</span>
            <Sparkles className="h-4 w-4 text-teal-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-teal-700">
            {zeroCostSkips}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            &lt; {thresholdPct.toFixed(1)}% visual delta skipped
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Gemini Calls Saved</span>
            <Cpu className="h-4 w-4 text-[#059669]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#059669]">
            {totalCallsSaved}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            ~${estimatedUsdSaved.toFixed(3)} LLM spend avoided ({summary?.total_sweeps ?? 0} sweep{summary?.total_sweeps === 1 ? "" : "s"})
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Last Sweep Speed</span>
            <Zap className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {activeRun ? `${activeRun.duration_ms} ms` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {activeRun ? `${activeRun.total_parcels} zones scanned` : `${parcels.length} monitored zones`}
          </p>
        </div>
      </div>

      {/* Main Prioritized Triage Queue */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Prioritized Risk Triage Queue
            </h3>
            {activeRun && (
              <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs text-slate-600">
                {formatTimestamp(activeRun.created_at)}
              </span>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter triage priority tiers"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white p-1"
          >
            {(
              [
                { id: "all", label: `All (${triageItems.length})` },
                { id: "critical", label: `Critical (${criticalCount})` },
                { id: "high", label: `High (${highCount})` },
                {
                  id: "cleared_skipped",
                  label: `Cleared / Skipped (${activeRun?.cleared_count ?? 0})`,
                },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setTierFilter(pill.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  tierFilter === pill.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {isLoadingInitial ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-16 animate-pulse rounded-lg border border-[#E2E8F0] bg-slate-50"
              />
            ))}
          </div>
        ) : !activeRun || filteredItems.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
            {activeRun
              ? "No parcels match the selected priority filter."
              : "No patrol sweeps recorded yet. Click Run Patrol Sweep above to triage all monitored zones."}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredItems.map((item) => {
              const meta = TIER_META[item.priority_tier];
              return (
                <div
                  key={item.parcel_code}
                  className="flex flex-col justify-between gap-4 px-5 py-4 transition hover:bg-slate-50/70 lg:flex-row lg:items-center"
                >
                  {/* Left: Priority, Parcel, Action */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${meta.badgeClass}`}
                      >
                        {item.priority_tier === "ZERO_COST_SKIP" && (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        )}
                        <span>{meta.label}</span>
                      </span>
                      <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                        {item.parcel_code}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {item.parcel_name}
                      </span>
                      <span className="text-xs text-slate-500">
                        &bull; {item.jurisdiction}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-600">
                      {item.recommended_action}
                    </p>
                  </div>

                  {/* Right: Risk Bar, Visual Delta, Overlap, Action */}
                  <div className="flex flex-wrap items-center gap-5">
                    <div className="w-28">
                      <div className="flex items-center justify-between font-mono text-xs">
                        <span className="text-slate-500">Risk</span>
                        <span className="font-bold text-slate-900">
                          {item.risk_score.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full rounded-full ${meta.barClass}`}
                          style={{ width: `${Math.min(100, item.risk_score)}%` }}
                        />
                      </div>
                    </div>

                    <div className="min-w-[120px] font-mono text-xs">
                      <span className="block text-slate-500">Visual Delta</span>
                      <span className="font-semibold text-slate-800">
                        {item.visual_delta_pct !== null
                          ? item.finops_skipped_ai
                            ? `${item.visual_delta_pct.toFixed(2)}% · AI Skipped`
                            : `${item.visual_delta_pct.toFixed(2)}%`
                          : "N/A"}
                      </span>
                    </div>

                    <div className="min-w-[110px] font-mono text-xs">
                      <span className="block text-slate-500">Overlap</span>
                      <span className="font-semibold text-slate-900">
                        {formatSqMeters(item.overlap_sq_meters)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onInspectParcel(
                          item.parcel_code,
                          item.latest_audit_id ?? undefined
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                    >
                      <span>Open in Inspect</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact Recent Sweeps Strip */}
      {recentRuns.length > 0 && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600">
            <Clock className="h-3.5 w-3.5" />
            <span>Recent Patrol Sweeps ({recentRuns.length})</span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {recentRuns.map((run) => {
              const selected = activeRun?.id === run.id;
              return (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => setActiveRun(run)}
                  className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition ${
                    selected
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 hover:border-slate-300 hover:bg-white"
                  }`}
                >
                  <span className="font-semibold">
                    {formatTimestamp(run.created_at)}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-xs ${
                      selected
                        ? "bg-slate-800 text-emerald-300"
                        : "bg-white text-slate-600"
                    }`}
                  >
                    {run.mode}
                  </span>
                  <span className="font-mono">{run.duration_ms} ms</span>
                  <span
                    className={`font-mono font-semibold ${
                      selected ? "text-rose-300" : "text-[#E11D48]"
                    }`}
                  >
                    {run.critical_count} Critical
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
