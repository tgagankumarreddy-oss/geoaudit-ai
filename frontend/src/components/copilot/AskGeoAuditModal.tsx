"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

import { ApiError, askGeoAuditCopilot } from "@/lib/api";
import type { CopilotAskResponse } from "@/types/audit";

interface AskGeoAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFlyToParcel: (parcelCode: string, auditId?: string) => void;
}

const STARTER_PROMPTS = [
  "Which zones have critical illegal encroachments?",
  "Which parcel was cleared outside the protected boundary?",
  "How many Gemini calls did Autonomous Patrol save?",
  "List all global protected zones monitored in PostGIS",
];

export default function AskGeoAuditModal({
  isOpen,
  onClose,
  onFlyToParcel,
}: AskGeoAuditModalProps) {
  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<CopilotAskResponse | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  const executeQuery = async (queryText: string) => {
    const trimmed = queryText.trim();
    if (trimmed.length < 3 || isLoading) {
      return;
    }
    setQuestion(trimmed);
    setErrorMsg(null);
    setIsLoading(true);
    try {
      const resp = await askGeoAuditCopilot(trimmed);
      setResult(resp);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setErrorMsg(
          "Gemini Free Tier quota/rate limit reached for Ask GeoAudit — please try again shortly."
        );
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Failed to query GeoAudit Copilot."
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executeQuery(question);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 px-4 pt-16 backdrop-blur-xs sm:pt-24"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            role="dialog"
            aria-modal="true"
            aria-label="Ask GeoAudit Natural-Language Spatial Copilot"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl"
          >
            {/* Top Search Bar */}
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-3 border-b border-[#E2E8F0] bg-white px-4 py-3.5"
            >
              {isLoading ? (
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#059669]" />
              ) : (
                <Search className="h-5 w-5 shrink-0 text-slate-500" />
              )}
              <input
                ref={inputRef}
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask GeoAudit anything about monitored parcels, audits, or patrol savings..."
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isLoading || question.trim().length < 3}
                className="shrink-0 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-45"
              >
                Ask
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Ask GeoAudit modal"
                className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </form>

            {/* Body */}
            <div className="max-h-[70vh] space-y-4 overflow-y-auto bg-[#F8FAFC] p-4 sm:p-5">
              {/* Starter Prompt Chips */}
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <Sparkles className="h-3.5 w-3.5 text-[#059669]" />
                  <span>Quick Grounded Queries</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={isLoading}
                      onClick={() => void executeQuery(prompt)}
                      className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-slate-900 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Loading Pulse */}
              {isLoading && (
                <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center gap-2.5 text-xs font-semibold text-[#059669]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      Querying Neon PostGIS parcels, audit logs &amp; patrol telemetry...
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="h-3 w-full animate-pulse rounded bg-slate-200" />
                    <div className="h-3 w-4/5 animate-pulse rounded bg-slate-200" />
                  </div>
                </div>
              )}

              {/* Error Alert */}
              {errorMsg && !isLoading && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-[#E11D48]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Grounded Answer & Matched Parcel Cards */}
              {result && !isLoading && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {result.grounded && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-[#059669]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>Neon PostGIS Grounded</span>
                        </span>
                      )}
                      <span className="font-mono text-xs text-slate-500">
                        {result.latency_ms} ms
                      </span>
                    </div>

                    <p className="mt-3 text-sm leading-relaxed text-slate-800">
                      {result.answer}
                    </p>

                    <p className="mt-3 border-t border-slate-100 pt-2.5 font-mono text-xs text-slate-500">
                      {result.data_basis}
                    </p>
                  </div>

                  {result.matched_parcels.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Referenced Parcels ({result.matched_parcels.length})
                      </p>
                      <div className="space-y-2">
                        {result.matched_parcels.map((match) => (
                          <div
                            key={match.parcel_code}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-slate-50 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                                  <MapPin className="h-3 w-3 text-[#059669]" />
                                  {match.parcel_code}
                                </span>
                                <span className="text-sm font-semibold text-slate-900">
                                  {match.parcel_name}
                                </span>
                              </div>
                              <p className="mt-1 font-mono text-xs text-slate-600">
                                {match.highlight_metric} &bull; {match.jurisdiction}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onFlyToParcel(
                                  match.parcel_code,
                                  match.audit_id ?? undefined
                                );
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                            >
                              <span>Fly to Parcel</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Subtle Keyboard Hint Footer */}
            <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-white px-4 py-2 text-xs text-slate-500">
              <span>Strictly grounded in live Neon PostgreSQL records</span>
              <span className="font-mono">ESC to close</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
