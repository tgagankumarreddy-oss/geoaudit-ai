"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Clock,
  Database,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";

import { fetchAuditDetail, fetchAuditHistory } from "@/lib/api";
import type { AuditHistoryItem, AuditRunResponse } from "@/types/audit";

interface AuditHistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onHydrateAudit: (audit: AuditRunResponse) => void;
  onTotalCountChange?: (total: number) => void;
}

const PARCEL_FILTERS = ["All", "LB-01", "RF-02", "FP-03", "MH-04", "CW-05"];

function getDecisionPillClasses(status: string): string {
  switch (status) {
    case "issue_enforcement_notice":
      return "border-rose-200 bg-rose-50 text-[#E11D48]";
    case "dispatch_disaster_relief":
      return "border-orange-200 bg-orange-50 text-orange-700";
    case "cleared_outside_boundary":
      return "border-emerald-200 bg-emerald-50 text-[#059669]";
    case "within_statutory_tolerance":
      return "border-teal-200 bg-teal-50 text-teal-700";
    default:
      return "border-[#E2E8F0] bg-slate-100 text-slate-700";
  }
}

export default function AuditHistoryDrawer({
  isOpen,
  onClose,
  onHydrateAudit,
  onTotalCountChange,
}: AuditHistoryDrawerProps) {
  const [items, setItems] = useState<AuditHistoryItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [filterCode, setFilterCode] = useState<string>("All");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingAuditId, setLoadingAuditId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(
    async (selectedFilter: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchAuditHistory({
          limit: 25,
          parcelCode: selectedFilter === "All" ? undefined : selectedFilter,
        });
        setItems(res.items);
        setTotal(res.total);
        if (selectedFilter === "All" && onTotalCountChange) {
          onTotalCountChange(res.total);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load audit history"
        );
      } finally {
        setIsLoading(false);
      }
    },
    [onTotalCountChange]
  );

  useEffect(() => {
    if (isOpen) {
      void loadHistory(filterCode);
    }
  }, [isOpen, filterCode, loadHistory]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const handleSelectAudit = async (item: AuditHistoryItem) => {
    setLoadingAuditId(item.audit_id);
    setError(null);
    try {
      const detail = await fetchAuditDetail(item.audit_id);
      onHydrateAudit(detail);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to hydrate audit detail"
      );
    } finally {
      setLoadingAuditId(null);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
        >
          <div className="flex-1" onClick={onClose} />

          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 340, damping: 32 }}
            role="dialog"
            aria-modal="true"
            aria-label="Persisted Neon Audit History"
            className="flex h-full w-full max-w-lg flex-col border-l border-[#E2E8F0] bg-white shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <History className="h-4 w-4 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold">
                    Persisted Audit History
                  </h2>
                  <p className="font-mono text-xs text-slate-300">
                    Neon audit_logs ({total} matching)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadHistory(filterCode)}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                  />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close audit history drawer"
                  className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Parcel Filter Strip */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5">
              {PARCEL_FILTERS.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setFilterCode(code)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition ${
                    filterCode === code
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            {/* Body */}
            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-[#E11D48]">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {isLoading && items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Loader2 className="mb-2 h-6 w-6 animate-spin text-slate-500" />
                  <p className="text-sm font-medium text-slate-700">
                    Loading persisted audits...
                  </p>
                </div>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-6 py-12 text-center">
                  <Database className="mb-2.5 h-6 w-6 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-800">
                    No Persisted Audits Found
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Run an autonomous audit on a parcel to persist a verifiable
                    audit record in Neon.
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const isHydrating = loadingAuditId === item.audit_id;
                  return (
                    <button
                      key={item.audit_id}
                      type="button"
                      disabled={loadingAuditId !== null}
                      onClick={() => void handleSelectAudit(item)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-left transition hover:border-slate-400 hover:bg-white disabled:opacity-60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {item.parcel_code} &middot;{" "}
                          <span className="font-normal text-slate-600">
                            {item.audit_id.slice(0, 8)}
                          </span>
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${getDecisionPillClasses(
                            item.status
                          )}`}
                        >
                          {item.status}
                        </span>
                      </div>

                      <p className="mt-1.5 text-sm font-semibold text-slate-900">
                        {item.parcel_name}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                        {item.decision_title}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2 font-mono text-xs text-slate-600">
                        <span>
                          Overlap:{" "}
                          <strong className="text-slate-900">
                            {item.overlap_sq_meters.toLocaleString("en-US", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{" "}
                            m²
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          {isHydrating ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                              <span>Hydrating...</span>
                            </>
                          ) : (
                            <>
                              <Clock className="h-3.5 w-3.5 text-slate-400" />
                              <span>
                                {(item.total_latency_ms / 1000).toFixed(1)}s
                              </span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="mt-1 font-mono text-xs text-slate-500">
                        {new Date(item.created_at).toLocaleString()}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
