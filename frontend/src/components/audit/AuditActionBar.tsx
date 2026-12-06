"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Loader2,
  Play,
  Upload,
  X,
} from "lucide-react";

import type { ParcelSummary } from "@/types/audit";

interface AuditActionBarProps {
  selectedParcel: ParcelSummary | null;
  isRunning: boolean;
  elapsedSeconds: number;
  errorBanner: string | null;
  onDismissError: () => void;
  onRunAudit: () => void;
  onOpenUpload: () => void;
}

export default function AuditActionBar({
  selectedParcel,
  isRunning,
  elapsedSeconds,
  errorBanner,
  onDismissError,
  onRunAudit,
  onOpenUpload,
}: AuditActionBarProps) {
  return (
    <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {selectedParcel ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900">
                {selectedParcel.parcel_code}
              </span>
              <span className="truncate text-sm font-semibold text-slate-900">
                {selectedParcel.name}
              </span>
              <span className="hidden text-xs text-slate-600 sm:inline">
                &middot; {selectedParcel.jurisdiction}
              </span>
            </div>
          ) : (
            <span className="text-[13px] text-slate-600">
              Select a parcel from the left sidebar to launch an autonomous audit
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!selectedParcel || isRunning}
            onClick={onOpenUpload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-slate-600" />
            <span>Upload Custom Imagery</span>
          </button>

          <button
            type="button"
            disabled={!selectedParcel || isRunning}
            onClick={onRunAudit}
            title="Run 3-agent autonomous geospatial audit"
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-65"
          >
            {isRunning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>Running 3-Agent Pipeline...</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                  {elapsedSeconds.toFixed(1)}s
                </span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-emerald-400" />
                <span>Run Autonomous Audit</span>
              </>
            )}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {errorBanner && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span className="leading-relaxed">{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss error alert"
              className="shrink-0 rounded p-0.5 text-amber-700 transition hover:bg-amber-100 hover:text-amber-900"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
