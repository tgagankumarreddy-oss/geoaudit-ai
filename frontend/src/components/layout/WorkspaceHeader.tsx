"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3,
  ChevronDown,
  Compass,
  Cpu,
  History,
  Radar,
  RefreshCw,
  Satellite,
  ScanEye,
  Search,
  ShieldAlert,
} from "lucide-react";

import type { HealthResponse } from "@/types/audit";

export type WorkspaceMode = "inspect" | "patrol" | "insights";
type BadgeTone = "emerald" | "amber" | "rose" | "neutral";

interface WorkspaceHeaderProps {
  workspaceMode: WorkspaceMode;
  onChangeMode: (mode: WorkspaceMode) => void;
  totalAuditCount: number;
  onOpenHistory: () => void;
  onOpenCopilot: () => void;
  onStartTour: () => void;
  health: HealthResponse | null;
  backendReachable: boolean | null;
  healthError: string | null;
  isRefreshingHealth: boolean;
  onRefreshHealth: () => void;
}

const BADGE_TONE_CLASSES: Record<BadgeTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50 text-[#059669]",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  rose: "border-rose-200 bg-rose-50 text-[#E11D48]",
  neutral: "border-[#E2E8F0] bg-slate-100 text-slate-600",
};

function getDegradedShortReason(health: HealthResponse): string {
  if (health.database_status === "error") return "DB Error";
  if (health.postgis_status === "not_installed") return "PostGIS Missing";
  if (health.postgis_status === "error") return "PostGIS Error";
  if (
    health.database_status === "not_configured" ||
    health.postgis_status === "not_configured" ||
    !health.gemini_key_configured
  ) {
    return "Config Pending";
  }
  return "Degraded";
}

function StatusBadge({ label, tone }: { label: string; tone: BadgeTone }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${BADGE_TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}

const MODE_ITEMS: Array<{
  id: WorkspaceMode;
  label: string;
  icon: typeof ScanEye;
}> = [
  { id: "inspect", label: "Inspect", icon: ScanEye },
  { id: "patrol", label: "Patrol", icon: Radar },
  { id: "insights", label: "Insights", icon: BarChart3 },
];

export default function WorkspaceHeader({
  workspaceMode,
  onChangeMode,
  totalAuditCount,
  onOpenHistory,
  onOpenCopilot,
  onStartTour,
  health,
  backendReachable,
  healthError,
  isRefreshingHealth,
  onRefreshHealth,
}: WorkspaceHeaderProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        popoverContainerRef.current &&
        !popoverContainerRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [popoverOpen]);

  const isHealthy =
    backendReachable === true && health !== null && health.status === "healthy";
  const isDegraded =
    backendReachable === true && health !== null && health.status === "degraded";
  const isOffline = backendReachable === false;

  const dotClass = isOffline
    ? "bg-[#E11D48]"
    : isHealthy
      ? "bg-[#059669]"
      : isDegraded
        ? "bg-amber-400"
        : "bg-slate-400";

  const pgisShort = health?.postgis_version
    ? `PostGIS ${health.postgis_version.split(" ")[0]}`
    : "PostGIS";

  const pillLabel = isOffline
    ? "Backend Offline"
    : isHealthy && health
      ? `Healthy · ${pgisShort}`
      : isDegraded && health
        ? `Degraded · ${getDegradedShortReason(health)}`
        : "Connecting...";

  const backendBadge: { label: string; tone: BadgeTone } =
    backendReachable === true
      ? { label: "Online", tone: "emerald" }
      : backendReachable === false
        ? { label: "Offline", tone: "rose" }
        : { label: "Checking", tone: "neutral" };

  const geminiKeyBadge: { label: string; tone: BadgeTone } =
    backendReachable !== true || !health
      ? {
          label: isOffline ? "Unavailable" : "Checking",
          tone: isOffline ? "rose" : "neutral",
        }
      : health.gemini_key_configured
        ? { label: "Configured", tone: "emerald" }
        : { label: "Not Set", tone: "amber" };

  const postgresBadge: { label: string; tone: BadgeTone } =
    backendReachable !== true || !health
      ? {
          label: isOffline ? "Unavailable" : "Checking",
          tone: isOffline ? "rose" : "neutral",
        }
      : health.database_status === "connected"
        ? { label: "Connected", tone: "emerald" }
        : health.database_status === "not_configured"
          ? { label: "Not Configured", tone: "amber" }
          : { label: "Error", tone: "rose" };

  const postgisBadge: { label: string; tone: BadgeTone } =
    backendReachable !== true || !health
      ? {
          label: isOffline ? "Unavailable" : "Checking",
          tone: isOffline ? "rose" : "neutral",
        }
      : health.postgis_status === "available"
        ? {
            label: health.postgis_version
              ? `Available (${health.postgis_version.split(" ")[0]})`
              : "Available",
            tone: "emerald",
          }
        : health.postgis_status === "not_installed"
          ? { label: "Not Installed", tone: "amber" }
          : health.postgis_status === "not_configured"
            ? { label: "Not Configured", tone: "amber" }
            : { label: "Error", tone: "rose" };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800 bg-[#0F172A] text-slate-100">
      <div className="mx-auto flex min-h-14 max-w-[1760px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
        {/* Left — Brand Identity */}
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
            <Satellite className="h-4 w-4" />
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="text-sm font-semibold tracking-tight text-white">
              GeoAudit AI
            </span>
            <span className="hidden text-xs text-slate-400 md:inline">
              Autonomous Geospatial Auditor
            </span>
          </div>
        </div>

        {/* Center — 3-Mode Segmented Switcher */}
        <nav
          aria-label="Workspace modes"
          className="order-3 flex w-full items-center justify-center rounded-lg border border-slate-700/90 bg-slate-900/90 p-1 sm:order-2 sm:w-auto"
        >
          {MODE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = workspaceMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeMode(item.id)}
                className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition sm:flex-initial ${
                  active ? "text-slate-950" : "text-slate-300 hover:text-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="workspace-mode-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-white shadow-xs"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      active ? "text-[#059669]" : "text-slate-400"
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Right — Compact Utilities */}
        <div className="order-2 flex flex-wrap items-center justify-end gap-2 sm:order-3">
          <button
            type="button"
            onClick={onStartTour}
            title="Start 60-Second Interactive Judge Tour"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
          >
            <Compass className="h-3.5 w-3.5 text-emerald-400" />
            <span>Demo Tour</span>
          </button>

          <button
            type="button"
            onClick={onOpenCopilot}
            className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-emerald-500/60 hover:bg-slate-700"
          >
            <Search className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Ask GeoAudit</span>
            <kbd className="hidden rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-slate-300 md:inline">
              Ctrl K
            </kbd>
          </button>

          <button
            type="button"
            onClick={onOpenHistory}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700"
          >
            <History className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Audit History</span>
            <span>({totalAuditCount})</span>
          </button>

          {/* Interactive Health Pill + Popover */}
          <div ref={popoverContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setPopoverOpen((prev) => !prev)}
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium transition hover:border-slate-500 hover:bg-slate-800"
            >
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
              <span
                className={`hidden whitespace-nowrap font-mono text-xs sm:inline ${
                  isOffline
                    ? "text-rose-300"
                    : isDegraded
                      ? "text-amber-200"
                      : "text-slate-200"
                }`}
              >
                {pillLabel}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                  popoverOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <AnimatePresence>
              {popoverOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  role="dialog"
                  aria-label="Pipeline Runtime Contract"
                  className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white text-slate-900 shadow-xl"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-800">
                      <Cpu className="h-4 w-4 text-slate-600" />
                      <span>Pipeline Runtime Contract</span>
                    </div>
                    <span className="whitespace-nowrap font-mono text-xs font-medium text-slate-700">
                      {health?.gemini_model ?? (isOffline ? "offline" : "...")}
                    </span>
                  </div>

                  <div className="space-y-2.5 p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-600">
                        Backend API
                      </span>
                      <StatusBadge
                        label={backendBadge.label}
                        tone={backendBadge.tone}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-600">
                        Gemini API Key
                      </span>
                      <StatusBadge
                        label={geminiKeyBadge.label}
                        tone={geminiKeyBadge.tone}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-600">
                        PostgreSQL
                      </span>
                      <StatusBadge
                        label={postgresBadge.label}
                        tone={postgresBadge.tone}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-600">
                        PostGIS 3.6
                      </span>
                      <StatusBadge
                        label={postgisBadge.label}
                        tone={postgisBadge.tone}
                      />
                    </div>

                    {healthError && (
                      <div className="mt-2 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-[#E11D48]">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="font-mono break-all">
                          {healthError}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5">
                    <span className="font-mono text-xs text-slate-500">
                      15s sequential poll
                    </span>
                    <button
                      type="button"
                      onClick={onRefreshHealth}
                      disabled={isRefreshingHealth}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          isRefreshingHealth ? "animate-spin" : ""
                        }`}
                      />
                      <span>Refresh Status</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </header>
  );
}
