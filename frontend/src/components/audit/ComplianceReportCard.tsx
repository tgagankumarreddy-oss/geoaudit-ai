"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Square,
} from "lucide-react";

import {
  getAuditDossierPdfUrl,
  updateAuditOfficerReview,
} from "@/lib/api";

import type {
  AuditRunResponse,
  ComplianceDecision,
  CompliancePriority,
  OfficerReviewStatus,
  ParcelSummary,
} from "@/types/audit";

interface ComplianceReportCardProps {
  parcel: ParcelSummary | null;
  activeAudit: AuditRunResponse | null;
}

const DECISION_META: Record<
  ComplianceDecision,
  { label: string; classes: string }
> = {
  issue_enforcement_notice: {
    label: "ISSUE ENFORCEMENT NOTICE",
    classes: "border-rose-300 bg-rose-50 text-[#E11D48]",
  },
  dispatch_disaster_relief: {
    label: "DISPATCH DISASTER RELIEF",
    classes: "border-orange-300 bg-orange-50 text-orange-700",
  },
  cleared_outside_boundary: {
    label: "CLEARED — OUTSIDE BOUNDARY",
    classes: "border-emerald-300 bg-emerald-50 text-[#059669]",
  },
  within_statutory_tolerance: {
    label: "WITHIN TOLERANCE",
    classes: "border-teal-300 bg-teal-50 text-teal-700",
  },
  no_action_required: {
    label: "NO ACTION REQUIRED",
    classes: "border-[#E2E8F0] bg-slate-100 text-slate-700",
  },
};

const PRIORITY_CLASSES: Record<CompliancePriority, string> = {
  critical: "border-rose-200 bg-rose-50 text-[#E11D48]",
  high: "border-amber-200 bg-amber-50 text-amber-800",
  medium: "border-yellow-200 bg-yellow-50 text-yellow-800",
  low: "border-emerald-200 bg-emerald-50 text-[#059669]",
  none: "border-[#E2E8F0] bg-slate-100 text-slate-600",
};

function formatSqMeters(val: number): string {
  return `${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

export default function ComplianceReportCard({
  parcel,
  activeAudit,
}: ComplianceReportCardProps) {
  const [copied, setCopied] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [featuresExpanded, setFeaturesExpanded] = useState(false);
  const [checkedIndices, setCheckedIndices] = useState<number[]>([]);
  const [reviewStatus, setReviewStatus] =
    useState<OfficerReviewStatus>("pending_review");
  const [isSavingReview, setIsSavingReview] = useState(false);
  const [savedToNeon, setSavedToNeon] = useState(false);

  const auditId = activeAudit?.audit_id ?? null;
  const actionsLength = activeAudit?.compliance.recommended_actions.length ?? 0;
  const serverReview = activeAudit?.officer_review;

  useEffect(() => {
    setSavedToNeon(false);
    if (!auditId) {
      setCheckedIndices([]);
      setReviewStatus("pending_review");
      return;
    }
    const rawActions = serverReview?.completed_actions ?? [];
    const valid = rawActions.filter(
      (item): item is number =>
        typeof item === "number" &&
        Number.isInteger(item) &&
        item >= 0 &&
        item < actionsLength
    );
    setCheckedIndices(Array.from(new Set(valid)).sort((a, b) => a - b));
    setReviewStatus(serverReview?.status ?? "pending_review");
  }, [
    auditId,
    actionsLength,
    serverReview?.status,
    serverReview?.updated_at,
  ]);

  const deriveLocalStatus = (next: number[]): OfficerReviewStatus => {
    if (actionsLength > 0 && next.length >= actionsLength) return "dispatched";
    if (next.length > 0) return "in_progress";
    return "pending_review";
  };

  const persistCheckedToNeon = async (next: number[]) => {
    if (!auditId) return;
    setIsSavingReview(true);
    setSavedToNeon(false);
    try {
      const updated = await updateAuditOfficerReview(auditId, {
        completed_actions: next,
      });
      setCheckedIndices(updated.completed_actions);
      setReviewStatus(updated.status);
      setSavedToNeon(true);
      window.setTimeout(() => setSavedToNeon(false), 2500);
    } catch {
      // Keep optimistic selection if transient network error occurs.
    } finally {
      setIsSavingReview(false);
    }
  };

  const toggleActionIndex = (idx: number) => {
    const exists = checkedIndices.includes(idx);
    const next = exists
      ? checkedIndices.filter((item) => item !== idx)
      : [...checkedIndices, idx].sort((a, b) => a - b);
    setCheckedIndices(next);
    setReviewStatus(deriveLocalStatus(next));
    void persistCheckedToNeon(next);
  };

  const resetCheckedActions = () => {
    setCheckedIndices([]);
    setReviewStatus("pending_review");
    void persistCheckedToNeon([]);
  };

  if (!activeAudit) {
    return (
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-slate-500">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Statutory Compliance &amp; Relief Report
              </h3>
              <p className="mt-0.5 text-[13px] text-slate-600">
                {parcel
                  ? `No persisted audit hydrated for ${parcel.parcel_code} (${parcel.name}) yet. Click "Run Autonomous Audit" above to generate a PostGIS-grounded compliance notice.`
                  : "Select a parcel to view or generate a statutory compliance report."}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[#E2E8F0] bg-slate-50 px-3 py-1 font-mono text-xs text-slate-600">
            AWAITING AUDIT
          </span>
        </div>
      </div>
    );
  }

  const { compliance, spatial, vision } = activeAudit;
  const decisionMeta = DECISION_META[compliance.decision];
  const priorityClass = PRIORITY_CLASSES[compliance.priority];

  const buildDownloadableNoticeText = (): string => {
    const ib = activeAudit.imagery_bounds;
    const actionsBlock = compliance.recommended_actions
      .map((a, idx) => {
        const mark = checkedIndices.includes(idx) ? "[x]" : "[ ]";
        return `${idx + 1}. ${mark} ${a}`;
      })
      .join("\n");

    return [
      "GEOAUDIT AI — STATUTORY COMPLIANCE & GEOSPATIAL AUDIT NOTICE",
      "============================================================",
      `Audit ID:            ${activeAudit.audit_id}`,
      `Timestamp (UTC):     ${activeAudit.created_at}`,
      `Parcel:              ${activeAudit.parcel_code} — ${activeAudit.parcel_name}`,
      `Zone Type:           ${activeAudit.zone_type}`,
      `Jurisdiction:        ${activeAudit.jurisdiction}`,
      `Source Mode:         ${activeAudit.source_mode}`,
      `Decision:            ${decisionMeta.label}`,
      `Priority:            ${compliance.priority.toUpperCase()}`,
      `Authority:           ${compliance.authority_name}`,
      `Cited Statute(s):    ${compliance.cited_rule_codes.join(", ") || "N/A"}`,
      "",
      "POSTGIS GEODETIC GROUNDING (SRID:4326)",
      "------------------------------------------------------------",
      `Verification Status: ${spatial.verification_status}`,
      `Verified Overlap:    ${formatSqMeters(spatial.overlap_sq_meters)}`,
      `Parcel Area:         ${formatSqMeters(spatial.parcel_area_sq_meters)}`,
      `Parcel Impact:       ${spatial.overlap_percentage_of_parcel.toFixed(2)}%`,
      `Boundary Clearance:  ${spatial.distance_to_boundary_meters.toFixed(2)} m`,
      `Imagery Extent:      lon [${ib.min_lon?.toFixed(6)}, ${ib.max_lon?.toFixed(6)}], lat [${ib.min_lat?.toFixed(6)}, ${ib.max_lat?.toFixed(6)}]`,
      "",
      "NOTICE TITLE",
      "------------------------------------------------------------",
      compliance.notice_title,
      "",
      "EXECUTIVE SUMMARY",
      "------------------------------------------------------------",
      compliance.executive_summary,
      "",
      "FORMAL STATUTORY NOTICE",
      "------------------------------------------------------------",
      compliance.formal_notice_body,
      "",
      "RECOMMENDED OPERATIONAL ACTIONS",
      "------------------------------------------------------------",
      actionsBlock,
    ].join("\n");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildDownloadableNoticeText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  };

  const handleDownload = () => {
    const text = buildDownloadableNoticeText();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeAudit.parcel_code}_${activeAudit.audit_id.slice(0, 8)}_notice.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <motion.section
      key={activeAudit.audit_id}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xs"
    >
      {/* Verdict Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-md border px-2.5 py-1 font-mono text-xs font-bold tracking-wide ${decisionMeta.classes}`}
          >
            {decisionMeta.label}
          </span>
          <span
            className={`inline-flex items-center rounded-md border px-2 py-1 font-mono text-xs font-semibold uppercase ${priorityClass}`}
          >
            {compliance.priority}
          </span>
          {compliance.grounded_in_postgis && (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-mono text-xs font-medium text-[#059669]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>PostGIS Grounded</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-slate-600">
          <span>audit:{activeAudit.audit_id.slice(0, 8)}</span>
        </div>
      </div>

      {/* Plain-English Outcome Headline Banner */}
      {(() => {
        const overlapLabel = formatSqMeters(spatial.overlap_sq_meters);
        const distanceLabel = spatial.distance_to_boundary_meters.toFixed(2);
        let headline = "Parcel Clear — No Physical Land-Use Change Detected";
        let subline =
          "PostGIS spatial verification found zero actionable encroachment inside the protected boundary.";
        let bannerClass =
          "border-b border-emerald-200 bg-emerald-50/70 text-emerald-950";
        let iconEl = (
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#059669]" />
        );

        if (compliance.decision === "issue_enforcement_notice") {
          headline = `Illegal Encroachment Confirmed — ${overlapLabel} Inside Protected Zone`;
          subline = `Statutory enforcement action triggered under ${compliance.cited_rule_codes?.[0] || parcel?.zone_type || "applicable zoning rules"}.`;
          bannerClass = "border-b border-rose-200 bg-rose-50/80 text-rose-950";
          iconEl = <ShieldAlert className="h-5 w-5 shrink-0 text-[#E11D48]" />;
        } else if (compliance.decision === "dispatch_disaster_relief") {
          headline = `Emergency Disaster Impact Verified — ${overlapLabel} Affected`;
          subline =
            "PostGIS intersection confirmed physical disaster impact inside the monitored parcel.";
          bannerClass =
            "border-b border-orange-200 bg-orange-50/80 text-orange-950";
          iconEl = (
            <AlertTriangle className="h-5 w-5 shrink-0 text-orange-600" />
          );
        } else if (compliance.decision === "cleared_outside_boundary") {
          headline = `Cleared — Activity Lies ${distanceLabel} m Outside Protected Boundary (0.00 m² Overlap)`;
          subline =
            "Detected change occurs completely outside the statutory restricted polygon.";
        } else if (compliance.decision === "within_statutory_tolerance") {
          headline = "Cleared — Overlap Within Statutory Tolerance";
          subline = `Measured ${overlapLabel} overlap does not exceed the statutory enforcement threshold.`;
        }

        return (
          <div
            className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${bannerClass}`}
          >
            <div className="mt-0.5">{iconEl}</div>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-snug">{headline}</p>
              <p className="mt-0.5 text-xs opacity-85">{subline}</p>
            </div>
          </div>
        );
      })()}

      {/* 4-Metric Spatial Grounding Strip */}
      <div className="grid grid-cols-2 gap-3 border-b border-[#E2E8F0] bg-white p-4 sm:grid-cols-4 sm:px-5">
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <span className="block text-xs font-medium text-slate-500">
            Verified Overlap
          </span>
          <span className="mt-1 block font-mono text-sm font-bold text-slate-900">
            {formatSqMeters(spatial.overlap_sq_meters)}
          </span>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <span className="block text-xs font-medium text-slate-500">
            Parcel Impact
          </span>
          <span className="mt-1 block font-mono text-sm font-bold text-slate-900">
            {spatial.overlap_percentage_of_parcel.toFixed(2)}%
          </span>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <span className="block text-xs font-medium text-slate-500">
            Boundary Clearance
          </span>
          <span className="mt-1 block font-mono text-sm font-bold text-slate-900">
            {spatial.distance_to_boundary_meters.toFixed(2)} m
          </span>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <span className="block text-xs font-medium text-slate-500">
            Cited Statute(s)
          </span>
          <div className="mt-1 flex flex-wrap gap-1">
            {compliance.cited_rule_codes.length > 0 ? (
              compliance.cited_rule_codes.map((code) => (
                <span
                  key={code}
                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-900"
                >
                  {code}
                </span>
              ))
            ) : (
              <span className="font-mono text-xs text-slate-600">N/A</span>
            )}
          </div>
          <span className="mt-1 block truncate text-xs text-slate-600">
            {compliance.authority_name}
          </span>
        </div>
      </div>

      {/* Collapsible Multi-Feature PostGIS ST_Union Breakdown */}
      {spatial.per_detection_metrics &&
        spatial.per_detection_metrics.length > 1 && (
          <div className="border-b border-[#E2E8F0] bg-[#F8FAFC]/80 px-4 py-2.5 sm:px-5">
            <button
              type="button"
              onClick={() => setFeaturesExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-slate-700 transition hover:text-slate-900"
            >
              <span>
                Detected Features Breakdown ({spatial.per_detection_metrics.length}{" "}
                features merged via PostGIS ST_Union)
              </span>
              {featuresExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
              )}
            </button>

            {featuresExpanded && (
              <div className="mt-2.5 space-y-2">
                {spatial.per_detection_metrics.map((feat, idx) => (
                  <div
                    key={`${feat.label}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-amber-800">
                        #{idx + 1}
                      </span>
                      <span className="font-semibold text-slate-900">
                        {feat.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs">
                      <span className="text-slate-600">
                        Area: {formatSqMeters(feat.detected_area_sq_meters)}
                      </span>
                      <span className="text-slate-700">
                        Overlap: {formatSqMeters(feat.overlap_sq_meters)}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-sans text-xs font-semibold ${
                          feat.intersects_restricted_zone
                            ? "border-rose-200 bg-rose-50 text-[#E11D48]"
                            : "border-emerald-200 bg-emerald-50 text-[#059669]"
                        }`}
                      >
                        {feat.intersects_restricted_zone
                          ? "Inside Zone"
                          : "Outside Zone"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      {/* Executive Summary & Formal Notice Body */}
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileText className="h-4 w-4 shrink-0 text-slate-600" />
              <span>{compliance.notice_title}</span>
            </h3>
            <p className="text-sm leading-relaxed text-slate-700">
              {compliance.executive_summary}
            </p>
          </div>

          <div className="flex flex-wrap shrink-0 items-center gap-2">
            <a
              href={getAuditDossierPdfUrl(activeAudit.audit_id)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span>Download Official PDF</span>
            </a>

            <Link
              href={`/verify/${activeAudit.audit_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#059669] transition hover:bg-emerald-100"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Verify Hash</span>
              <ExternalLink className="h-3 w-3" />
            </Link>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#059669]" />
                  <span className="text-[#059669]">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-600" />
                  <span>Copy Notice</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-slate-600" />
              <span>Download Notice (.txt)</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
            Formal Statutory Instrument
          </div>
          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-800">
            {compliance.formal_notice_body}
          </p>
        </div>

        {/* Interactive Operational Dispatch Checklist */}
        <div>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Recommended Operational Actions
            </h4>
            <div className="flex flex-wrap items-center gap-2">
              {savedToNeon && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-[#059669]">
                  <Check className="h-3.5 w-3.5" />
                  <span>Saved to Neon</span>
                </span>
              )}
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  reviewStatus === "dispatched" || reviewStatus === "closed"
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : reviewStatus === "in_progress"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-[#E2E8F0] bg-slate-50 text-slate-600"
                }`}
              >
                {reviewStatus === "dispatched"
                  ? "Dispatched"
                  : reviewStatus === "in_progress"
                    ? "In Progress"
                    : reviewStatus === "closed"
                      ? "Closed"
                      : "Pending Review"}
              </span>
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${
                  compliance.recommended_actions.length > 0 &&
                  checkedIndices.length === compliance.recommended_actions.length
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : "border-[#E2E8F0] bg-slate-50 text-slate-700"
                }`}
              >
                {checkedIndices.length} / {compliance.recommended_actions.length}{" "}
                Dispatched
              </span>
              {checkedIndices.length > 0 && (
                <button
                  type="button"
                  disabled={isSavingReview}
                  onClick={resetCheckedActions}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 py-0.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            {compliance.recommended_actions.map((action, idx) => {
              const isChecked = checkedIndices.includes(idx);
              return (
                <button
                  key={idx}
                  type="button"
                  aria-pressed={isChecked}
                  onClick={() => toggleActionIndex(idx)}
                  className={`flex w-full items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm leading-relaxed transition ${
                    isChecked
                      ? "border-emerald-200 bg-emerald-50/60 text-slate-700"
                      : "border-[#E2E8F0] bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <span className="mt-0.5 shrink-0">
                    {isChecked ? (
                      <CheckSquare className="h-4.5 w-4.5 text-[#059669]" />
                    ) : (
                      <Square className="h-4.5 w-4.5 text-slate-400" />
                    )}
                  </span>
                  <span className="flex items-start gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      0{idx + 1}.
                    </span>
                    <span className={isChecked ? "line-through decoration-emerald-600/40" : ""}>
                      {action}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible Raw JSON Evidence */}
        <div className="border-t border-[#E2E8F0] pt-3">
          <button
            type="button"
            onClick={() => setShowRawJson((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 font-mono text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            <Code2 className="h-3.5 w-3.5 text-slate-600" />
            <span>Raw JSON Evidence</span>
            {showRawJson ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showRawJson && (
            <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-slate-800 bg-[#0F172A] p-4 font-mono text-xs leading-relaxed text-slate-200">
              {JSON.stringify({ vision, spatial }, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </motion.section>
  );
}
