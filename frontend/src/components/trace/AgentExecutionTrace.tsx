"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  Eye,
  FileCheck2,
  Loader2,
  MinusCircle,
  XCircle,
} from "lucide-react";

import type {
  AgentTraceStep,
  AuditRunResponse,
  SpatialVerificationResult,
} from "@/types/audit";

interface AgentExecutionTraceProps {
  activeAudit: AuditRunResponse | null;
  isRunning: boolean;
  elapsedSeconds: number;
  agent1Level: string;
  agent3Level: string;
  liveActiveAgentId?: AgentTraceStep["agent_id"] | null;
  liveStageMessage?: string | null;
  liveSteps?: Partial<Record<AgentTraceStep["agent_id"], AgentTraceStep>>;
  sqlPreview?: string | null;
}

function buildFallbackSqlPreview(
  parcelCode: string,
  spatial: SpatialVerificationResult
): string {
  if (
    spatial.verification_status === "no_change_to_verify" ||
    !spatial.projected_envelope
  ) {
    return (
      `-- Parcel: ${parcelCode} (no physical change short-circuit)\n` +
      "SELECT ROUND(ST_Area(boundary_geom::geography)::numeric, 2) AS parcel_area_sq_m\n" +
      `FROM parcels WHERE parcel_code = '${parcelCode}';\n` +
      `-- Result: 0.00 m² overlap | parcel_area = ${spatial.parcel_area_sq_meters.toFixed(2)} m²`
    );
  }
  const env = spatial.projected_envelope;
  const count = spatial.detection_count ?? 1;
  if (spatial.used_st_union && count >= 2) {
    return (
      `-- Parcel: ${parcelCode} | Multi-Feature ST_Union (${count} objects)\n` +
      "WITH input_boxes AS (\n" +
      "  SELECT ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326) AS box_geom\n" +
      `  FROM UNNEST(/* ${count} projected bounding boxes */)\n` +
      "),\n" +
      "merged AS (\n" +
      "  SELECT ST_Union(ARRAY(SELECT box_geom FROM input_boxes)) AS union_geom\n" +
      ")\n" +
      "SELECT\n" +
      "  ST_Intersects(p.boundary_geom, m.union_geom) AS intersects_zone,\n" +
      "  ROUND(ST_Area(ST_Intersection(p.boundary_geom, m.union_geom)::geography)::numeric, 2) AS overlap_sq_m,\n" +
      "  ROUND(ST_Distance(p.boundary_geom::geography, m.union_geom::geography)::numeric, 2) AS distance_m\n" +
      `FROM parcels p CROSS JOIN merged m WHERE p.parcel_code = '${parcelCode}';\n` +
      `-- Result: union_overlap=${spatial.overlap_sq_meters.toFixed(2)} m² | features=${count} | distance=${spatial.distance_to_boundary_meters.toFixed(2)} m`
    );
  }
  return (
    `-- Parcel: ${parcelCode} | WGS84 EPSG:4326 Geodesic Verification\n` +
    "WITH detected AS (\n" +
    `  SELECT ST_MakeEnvelope(${env.min_lon.toFixed(6)}, ${env.min_lat.toFixed(6)}, ${env.max_lon.toFixed(6)}, ${env.max_lat.toFixed(6)}, 4326) AS geom\n` +
    ")\n" +
    "SELECT\n" +
    "  ST_Intersects(p.boundary_geom, d.geom) AS intersects_zone,\n" +
    "  ROUND(ST_Area(ST_Intersection(p.boundary_geom, d.geom)::geography)::numeric, 2) AS overlap_sq_m,\n" +
    "  ROUND(ST_Distance(p.boundary_geom::geography, d.geom::geography)::numeric, 2) AS distance_m\n" +
    `FROM parcels p CROSS JOIN detected d WHERE p.parcel_code = '${parcelCode}';\n` +
    `-- Result: intersects=${String(spatial.intersects_restricted_zone)} | overlap=${spatial.overlap_sq_meters.toFixed(2)} m² | distance=${spatial.distance_to_boundary_meters.toFixed(2)} m`
  );
}

function getStatusBadgeClasses(status: string): string {
  switch (status) {
    case "completed":
      return "border-emerald-200 bg-emerald-50 text-[#059669]";
    case "skipped":
      return "border-[#E2E8F0] bg-slate-100 text-slate-600";
    case "failed":
      return "border-rose-200 bg-rose-50 text-[#E11D48]";
    case "active":
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
    default:
      return "border-[#E2E8F0] bg-white text-slate-600";
  }
}

export default function AgentExecutionTrace({
  activeAudit,
  isRunning,
  elapsedSeconds,
  agent1Level,
  agent3Level,
  liveActiveAgentId = null,
  liveStageMessage = null,
  liveSteps = {},
  sqlPreview = null,
}: AgentExecutionTraceProps) {
  const [sqlExpanded, setSqlExpanded] = useState(false);

  const stages = [
    {
      agentId: "agent_1_vision" as const,
      title: `Agent 1: Vision Detector [${agent1Level}]`,
      fallbackSubtitle: "Multimodal satellite change & normalized BBox extraction",
      icon: Eye,
    },
    {
      agentId: "agent_2_postgis" as const,
      title: "Agent 2: PostGIS Verifier",
      fallbackSubtitle: "Deterministic ST_Intersects & overlap area calculation",
      icon: Database,
    },
    {
      agentId: "agent_3_compliance" as const,
      title: `Agent 3: Compliance Orchestrator [${agent3Level}]`,
      fallbackSubtitle: "Statutory rule citation & enforcement notice synthesis",
      icon: FileCheck2,
    },
  ];

  const traceByAgentId = new Map<string, AgentTraceStep>();
  if (activeAudit) {
    for (const step of activeAudit.trace_steps) {
      traceByAgentId.set(step.agent_id, step);
    }
  }

  const resolvedSqlPreview =
    sqlPreview ||
    (activeAudit
      ? buildFallbackSqlPreview(activeAudit.parcel_code, activeAudit.spatial)
      : null);

  return (
    <div className="flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-slate-600" />
          <h2 className="text-[13px] font-semibold uppercase tracking-wider text-slate-700">
            Under-the-Hood Agent Execution Trace
          </h2>
        </div>

        {isRunning ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-indigo-700">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            <span>RUNNING &middot; {elapsedSeconds.toFixed(1)}s</span>
          </span>
        ) : activeAudit ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#059669]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                COMPLETED &middot; {(activeAudit.total_latency_ms / 1000).toFixed(1)}s
              </span>
            </span>
            <span className="rounded-full border border-[#E2E8F0] bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700">
              {activeAudit.source_mode}
            </span>
          </div>
        ) : (
          <span className="shrink-0 rounded-full border border-[#E2E8F0] bg-slate-50 px-2.5 py-0.5 font-mono text-xs font-medium text-slate-600">
            STANDBY
          </span>
        )}
      </div>

      {/* 3 Agent Cards */}
      <div className="space-y-3 p-4">
        {stages.map((stage, index) => {
          const Icon = stage.icon;
          const liveStep = liveSteps[stage.agentId];
          const step = isRunning
            ? liveStep
            : (liveStep ?? traceByAgentId.get(stage.agentId));

          let cardStatus = "standby";
          if (isRunning) {
            if (step) {
              cardStatus = step.status;
            } else if (
              liveActiveAgentId === stage.agentId ||
              (!liveActiveAgentId && index === 0)
            ) {
              cardStatus = "active";
            } else {
              cardStatus = "queued";
            }
          } else if (step) {
            cardStatus = step.status;
          }

          return (
            <motion.div
              key={stage.agentId}
              layout
              initial={{ opacity: 0.9, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: index * 0.04 }}
              className={`rounded-lg border p-3.5 transition ${
                cardStatus === "active"
                  ? "border-indigo-300 bg-indigo-50/40 ring-1 ring-indigo-200"
                  : step
                    ? "border-[#E2E8F0] bg-white"
                    : "border-[#E2E8F0] bg-[#F8FAFC]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
                      cardStatus === "active"
                        ? "border-indigo-200 bg-indigo-100 text-indigo-700"
                        : cardStatus === "completed"
                          ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                          : "border-[#E2E8F0] bg-white text-slate-600"
                    }`}
                  >
                    {cardStatus === "active" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : cardStatus === "failed" ? (
                      <XCircle className="h-3.5 w-3.5 text-[#E11D48]" />
                    ) : cardStatus === "skipped" ? (
                      <MinusCircle className="h-3.5 w-3.5 text-slate-500" />
                    ) : (
                      <Icon className="h-3.5 w-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-slate-900">
                      {stage.title}
                    </p>
                    <p className="mt-1 text-[13px] leading-snug text-slate-600">
                      {step
                        ? step.summary
                        : cardStatus === "active"
                          ? (liveStageMessage || "Executing stage against backend pipeline...")
                          : cardStatus === "queued"
                            ? "Waiting for upstream stage..."
                            : stage.fallbackSubtitle}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs text-slate-600">
                  0{index + 1}
                </span>
              </div>

              {/* Telemetry Footer */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2 font-mono text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-xs font-medium ${getStatusBadgeClasses(
                      cardStatus
                    )}`}
                  >
                    {cardStatus}
                  </span>
                  {step && (
                    <span className="text-slate-500">
                      {step.attempts} {step.attempts === 1 ? "attempt" : "attempts"}
                    </span>
                  )}
                </div>
                <span className="font-medium text-slate-800">
                  {step
                    ? `${step.latency_ms.toLocaleString("en-US")} ms`
                    : cardStatus === "active"
                      ? `${elapsedSeconds.toFixed(1)}s`
                      : "-- ms"}
                </span>
              </div>

              {step ? (
                <div className="mt-1.5 truncate font-mono text-xs text-slate-500">
                  {step.model_or_engine}
                </div>
              ) : (
                !isRunning && (
                  <div className="mt-1.5 text-xs text-slate-500">
                    Click Run Autonomous Audit to execute pipeline
                  </div>
                )
              )}

              {stage.agentId === "agent_2_postgis" &&
                step &&
                resolvedSqlPreview && (
                  <div className="mt-2.5 border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() => setSqlExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      <Code2 className="h-3.5 w-3.5 text-[#059669]" />
                      <span>View PostGIS SQL</span>
                      {sqlExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                      )}
                    </button>

                    {sqlExpanded && (
                      <pre className="mt-2 max-h-48 overflow-x-auto rounded-lg border border-slate-800 bg-[#0F172A] p-3 font-mono text-xs leading-relaxed text-emerald-300">
                        {resolvedSqlPreview}
                      </pre>
                    )}
                  </div>
                )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
