"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  FileDown,
  Lock,
  Satellite,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

import {
  ApiError,
  fetchAuditVerification,
  getAuditDossierPdfUrl,
} from "@/lib/api";
import type { AuditVerifyResponse, ComplianceDecision } from "@/types/audit";

const DECISION_LABELS: Record<
  ComplianceDecision,
  { text: string; classes: string }
> = {
  issue_enforcement_notice: {
    text: "ISSUE ENFORCEMENT NOTICE",
    classes: "border-rose-200 bg-rose-50 text-[#E11D48]",
  },
  dispatch_disaster_relief: {
    text: "DISPATCH DISASTER RELIEF",
    classes: "border-amber-200 bg-amber-50 text-amber-800",
  },
  cleared_outside_boundary: {
    text: "CLEARED — OUTSIDE BOUNDARY",
    classes: "border-emerald-200 bg-emerald-50 text-[#059669]",
  },
  within_statutory_tolerance: {
    text: "WITHIN STATUTORY TOLERANCE",
    classes: "border-teal-200 bg-teal-50 text-teal-700",
  },
  no_action_required: {
    text: "NO ACTION REQUIRED",
    classes: "border-slate-200 bg-slate-100 text-slate-700",
  },
};

function formatSqMeters(val: number): string {
  return `${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

function formatIssuedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
  } catch {
    return iso;
  }
}

export default function VerifyAuditCertificatePage() {
  const params = useParams<{ audit_id: string }>();
  const auditId = params?.audit_id ?? "";

  const [data, setData] = useState<AuditVerifyResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<boolean>(false);

  useEffect(() => {
    if (!auditId) {
      setNotFound(true);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setNotFound(false);
    setErrorMsg(null);

    const verify = async () => {
      try {
        const res = await fetchAuditVerification(auditId, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setData(res);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Failed to verify audit record against Neon PostGIS."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void verify();
    return () => controller.abort();
  }, [auditId]);

  const handleCopyHash = async () => {
    if (!data?.integrity_hash) return;
    try {
      await navigator.clipboard.writeText(data.integrity_hash);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Ignore clipboard permission failures.
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Minimal GovTech Top Bar */}
      <header className="border-b border-slate-800 bg-[#0F172A] text-white">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
              <Satellite className="h-4 w-4" />
            </div>
            <div>
              <span className="text-sm font-semibold tracking-tight">
                GeoAudit AI
              </span>
              <span className="ml-2 hidden text-xs text-slate-400 sm:inline">
                Public Dossier Verification Portal
              </span>
            </div>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Open GeoAudit Command Center</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        {isLoading ? (
          <div className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
            <div className="h-7 w-72 animate-pulse rounded bg-slate-200" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-slate-100" />
            <div className="h-20 w-full animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : notFound ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-rose-200 bg-rose-50 text-[#E11D48]">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-lg font-bold text-slate-900">
              Audit Certificate Not Found (404)
            </h1>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
              No immutable compliance record exists in Neon PostgreSQL for Audit ID{" "}
              <span className="font-mono font-semibold text-slate-800">
                {auditId}
              </span>
              .
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Return to GeoAudit Command Center</span>
            </Link>
          </div>
        ) : errorMsg ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
            {errorMsg}
          </div>
        ) : data ? (
          <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
            {/* Emerald Cryptographically Verified Masthead */}
            <div className="border-b border-emerald-200 bg-emerald-50/80 px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-300 bg-white text-[#059669] shadow-xs">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-base font-bold text-emerald-950 sm:text-lg">
                        Cryptographically Verified &middot; Neon PostGIS 3.6
                      </h1>
                    </div>
                    <p className="mt-0.5 text-xs text-emerald-800">
                      This statutory dossier matches the immutable PostgreSQL &amp; PostGIS ledger record.
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center rounded-md border px-2.5 py-1 font-mono text-xs font-bold ${
                    DECISION_LABELS[data.decision].classes
                  }`}
                >
                  {DECISION_LABELS[data.decision].text}
                </span>
              </div>
            </div>

            {/* Audit Summary Card Body */}
            <div className="space-y-5 p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <span className="text-xs font-medium text-slate-500">
                    Monitored Parcel
                  </span>
                  <p className="mt-1 text-base font-bold text-slate-900">
                    <span className="font-mono text-[#059669]">
                      {data.parcel_code}
                    </span>{" "}
                    &mdash; {data.parcel_name}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {data.jurisdiction}
                  </p>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <span className="text-xs font-medium text-slate-500">
                    Audit Reference &amp; Timestamp
                  </span>
                  <p className="mt-1 break-all font-mono text-xs font-semibold text-slate-900">
                    {data.audit_id}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Issued: {formatIssuedAt(data.created_at)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
                  <span className="block text-xs font-medium text-slate-500">
                    Verified Overlap
                  </span>
                  <span className="mt-1 block font-mono text-lg font-bold text-slate-900">
                    {formatSqMeters(data.overlap_sq_meters)}
                  </span>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
                  <span className="block text-xs font-medium text-slate-500">
                    Boundary Clearance
                  </span>
                  <span className="mt-1 block font-mono text-lg font-bold text-slate-900">
                    {data.distance_to_boundary_meters.toFixed(2)} m
                  </span>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
                  <span className="block text-xs font-medium text-slate-500">
                    Cited Statute(s)
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {data.cited_rule_codes.length > 0 ? (
                      data.cited_rule_codes.map((code) => (
                        <span
                          key={code}
                          className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-900"
                        >
                          {code}
                        </span>
                      ))
                    ) : (
                      <span className="font-mono text-xs text-slate-600">N/A</span>
                    )}
                  </div>
                </div>
              </div>

              {/* SHA-256 Evidence Integrity Hash */}
              <div className="rounded-xl border border-slate-200 bg-slate-900 p-4 text-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    <Lock className="h-3.5 w-3.5" />
                    <span>SHA-256 Evidence Integrity Hash</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyHash()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-700"
                  >
                    {copiedHash ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Hash</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-2 break-all font-mono text-xs leading-relaxed text-emerald-200">
                  {data.integrity_hash}
                </p>
              </div>

              {/* Bottom Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                <Link
                  href="/"
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Open GeoAudit Command Center</span>
                </Link>

                <a
                  href={getAuditDossierPdfUrl(data.audit_id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                >
                  <FileDown className="h-4 w-4" />
                  <span>Download Official PDF</span>
                </a>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
