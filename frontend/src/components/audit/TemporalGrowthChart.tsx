"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, TrendingUp } from "lucide-react";

import type { AuditHistoryItem } from "@/types/audit";

interface TemporalGrowthChartProps {
  mode: "parcel" | "overview";
  auditHistoryItems: AuditHistoryItem[];
  parcelCode?: string;
  onInspectAudit?: (parcelId: string, auditId: string) => void;
}

function formatSqMeters(val: number): string {
  return `${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

export default function TemporalGrowthChart({
  mode,
  auditHistoryItems,
  parcelCode,
  onInspectAudit,
}: TemporalGrowthChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<boolean>(true);

  const filtered = (
    mode === "parcel" && parcelCode
      ? auditHistoryItems.filter((item) => item.parcel_code === parcelCode)
      : auditHistoryItems
  )
    .slice()
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

  if (mode === "parcel" && filtered.length < 2) {
    return null;
  }

  if (mode === "overview" && filtered.length === 0) {
    return null;
  }

  const firstOverlap = filtered[0]?.overlap_sq_meters ?? 0;
  const lastOverlap = filtered[filtered.length - 1]?.overlap_sq_meters ?? 0;

  const trend = (() => {
    if (lastOverlap === 0) {
      return {
        label: "Cleared",
        classes: "border-emerald-200 bg-emerald-50 text-[#059669]",
      };
    }
    if (lastOverlap > firstOverlap + 1) {
      return {
        label: "Expanding",
        classes: "border-rose-200 bg-rose-50 text-[#E11D48]",
      };
    }
    return {
      label: "Stable",
      classes: "border-amber-200 bg-amber-50 text-amber-800",
    };
  })();

  const width = 640;
  const height = 190;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const maxOverlap = Math.max(
    100,
    ...filtered.map((item) => item.overlap_sq_meters)
  );

  const coords = filtered.map((item, idx) => {
    const x =
      filtered.length === 1
        ? padLeft + innerW / 2
        : padLeft + (idx / (filtered.length - 1)) * innerW;
    const y = padTop + innerH - (item.overlap_sq_meters / maxOverlap) * innerH;
    return { x, y, item };
  });

  const polylinePoints = coords.map((pt) => `${pt.x},${pt.y}`).join(" ");
  const areaPoints =
    coords.length > 0
      ? `${coords[0].x},${padTop + innerH} ${polylinePoints} ${
          coords[coords.length - 1].x
        },${padTop + innerH}`
      : "";

  const hovered = hoveredIdx !== null ? coords[hoveredIdx] ?? null : null;

  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-slate-700" />
          <h3 className="text-sm font-bold text-slate-900">
            {mode === "parcel"
              ? `Temporal Encroachment Timeline (${parcelCode})`
              : "All-Parcel Audit Overlap Overview"}
          </h3>
        </div>

        <div className="flex items-center gap-2">
          {mode === "parcel" && (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${trend.classes}`}
            >
              {trend.label}
            </span>
          )}
          <span className="font-mono text-xs text-slate-600">
            {filtered.length} audit{filtered.length === 1 ? "" : "s"}
          </span>
          {mode === "parcel" && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-label="Toggle temporal timeline"
              className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200 hover:text-slate-900"
            >
              {expanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
          )}
        </div>
      </div>

      {(mode === "overview" || expanded) && (
        <div className="p-4 sm:p-5">
          {/* Interactive Hover Readout */}
          <div className="mb-2 flex min-h-6 flex-wrap items-center justify-between gap-2 text-xs">
            {hovered ? (
              <div className="flex flex-wrap items-center gap-2 text-slate-800">
                <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono font-bold">
                  {hovered.item.parcel_code}
                </span>
                <span className="font-mono font-semibold text-[#E11D48]">
                  {formatSqMeters(hovered.item.overlap_sq_meters)}
                </span>
                <span className="text-slate-600">
                  &bull; {formatShortDate(hovered.item.created_at)} &bull;{" "}
                  {hovered.item.decision_title}
                </span>
              </div>
            ) : (
              <span className="text-slate-500">
                Hover a point below to inspect verified PostGIS overlap (m²) across persisted audits.
              </span>
            )}
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label="Verified overlap square meters over time"
              className="h-48 w-full min-w-[380px]"
            >
              <defs>
                <linearGradient id="geoOverlapGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#059669" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#059669" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Horizontal Grid Lines */}
              {[0, 0.5, 1].map((frac) => {
                const yVal = padTop + innerH - frac * innerH;
                const labelVal = Math.round(maxOverlap * frac);
                return (
                  <g key={frac}>
                    <line
                      x1={padLeft}
                      y1={yVal}
                      x2={width - padRight}
                      y2={yVal}
                      stroke="#E2E8F0"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={padLeft - 8}
                      y={yVal + 4}
                      textAnchor="end"
                      fontSize="12"
                      fill="#64748B"
                      fontFamily="monospace"
                    >
                      {labelVal >= 1000
                        ? `${(labelVal / 1000).toFixed(1)}k`
                        : labelVal}
                    </text>
                  </g>
                );
              })}

              {mode === "overview" ? (
                /* Crisp Vertical Bars for Multi-Parcel Comparison */
                coords.map(({ x, y, item }, idx) => {
                  const barW = Math.min(44, Math.max(18, innerW / coords.length - 14));
                  const barH = Math.max(4, padTop + innerH - y);
                  const isViolation =
                    item.status === "issue_enforcement_notice" ||
                    item.status === "dispatch_disaster_relief";
                  const fill = isViolation ? "#E11D48" : "#059669";
                  return (
                    <g
                      key={item.audit_id}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      onClick={() =>
                        onInspectAudit?.(item.parcel_id, item.audit_id)
                      }
                      className={onInspectAudit ? "cursor-pointer" : undefined}
                    >
                      <rect
                        x={x - barW / 2}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={5}
                        fill={fill}
                        fillOpacity={hoveredIdx === idx ? 0.95 : 0.78}
                      />
                      <text
                        x={x}
                        y={height - 10}
                        textAnchor="middle"
                        fontSize="12"
                        fill="#334155"
                        fontFamily="monospace"
                        fontWeight="600"
                      >
                        {item.parcel_code}
                      </text>
                    </g>
                  );
                })
              ) : (
                /* Temporal Area + Line Plot for Single-Parcel History */
                <>
                  {areaPoints && (
                    <polygon points={areaPoints} fill="url(#geoOverlapGrad)" />
                  )}
                  <polyline
                    fill="none"
                    stroke="#059669"
                    strokeWidth="2.5"
                    points={polylinePoints}
                  />
                  {coords.map(({ x, y, item }, idx) => {
                    const isViolation =
                      item.status === "issue_enforcement_notice" ||
                      item.status === "dispatch_disaster_relief";
                    const strokeColor = isViolation ? "#E11D48" : "#059669";
                    return (
                      <g
                        key={item.audit_id}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                      >
                        <circle
                          cx={x}
                          cy={y}
                          r={hoveredIdx === idx ? 7 : 5}
                          fill="#FFFFFF"
                          stroke={strokeColor}
                          strokeWidth="2.5"
                        />
                        <text
                          x={x}
                          y={height - 10}
                          textAnchor="middle"
                          fontSize="12"
                          fill="#475569"
                          fontFamily="monospace"
                        >
                          {formatShortDate(item.created_at)}
                        </text>
                      </g>
                    );
                  })}
                </>
              )}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
}
