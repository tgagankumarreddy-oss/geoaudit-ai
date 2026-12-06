"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import {
  Database,
  Globe2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";

import type { ParcelSummary } from "@/types/audit";

type RegionFilter = "all" | "india" | "global";

interface ParcelSelectorProps {
  parcels: ParcelSummary[];
  selectedParcelId: string | null;
  auditedStatuses?: Record<string, string>;
  onSelectParcel: (parcel: ParcelSummary) => void;
  onDeleteParcel?: (parcelCode: string) => void;
  deletingCode?: string | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const INDIA_CODES = new Set(["LB-01", "RF-02", "FP-03", "MH-04", "CW-05"]);

function getScenarioBadgeClasses(scenarioLabel: string): string {
  switch (scenarioLabel) {
    case "Illegal Construction":
    case "Forest Clearing":
    case "Global Deforestation":
      return "border-rose-200 bg-rose-50 text-[#E11D48]";
    case "Flood Damage":
    case "Global Floodplain":
    case "Boundary Edge Test":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "Clean Control":
    case "Global Greenbelt":
      return "border-emerald-200 bg-emerald-50 text-[#059669]";
    default:
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
  }
}

function formatGeodesicArea(sqMeters: number): string {
  const formattedSqM = Math.round(sqMeters).toLocaleString("en-US");
  const hectares = (sqMeters / 10000).toFixed(2);
  return `${formattedSqM} m² (${hectares} ha)`;
}

export default function ParcelSelector({
  parcels,
  selectedParcelId,
  auditedStatuses,
  onSelectParcel,
  onDeleteParcel,
  deletingCode = null,
  isLoading,
  error,
  onRetry,
}: ParcelSelectorProps) {
  const [regionFilter, setRegionFilter] = useState<RegionFilter>("all");

  if (isLoading && parcels.length === 0) {
    return (
      <div className="space-y-2.5">
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-slate-600">
          Connecting to GeoAudit AI backend &mdash; free-tier cloud instances
          may take ~30s to wake on first load.
        </div>
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="animate-pulse rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-16 rounded bg-slate-200" />
              <div className="h-5 w-28 rounded bg-slate-200" />
            </div>
            <div className="mt-2.5 h-4 w-3/4 rounded bg-slate-200" />
            <div className="mt-1.5 h-3.5 w-1/2 rounded bg-slate-200" />
          </div>
        ))}
      </div>
    );
  }

  if (error && parcels.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 px-4 py-8 text-center">
        <ShieldAlert className="mb-2.5 h-6 w-6 text-[#E11D48]" />
        <p className="text-sm font-semibold text-slate-900">
          Unable to Load Parcels
        </p>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">{error}</p>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
          Connecting to GeoAudit AI backend &mdash; free-tier cloud instances
          may take ~30s to wake on first load.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-xs transition hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry Query</span>
        </button>
      </div>
    );
  }

  if (parcels.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-5 py-10 text-center">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-slate-500">
          <Database className="h-4 w-4" />
        </div>
        <p className="text-sm font-semibold text-slate-800">
          No Parcels Seeded
        </p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
          Run the PostGIS seed script or click + Draw Zone to add a zone.
        </p>
      </div>
    );
  }

  const filteredParcels = parcels.filter((parcel) => {
    const isIndia = INDIA_CODES.has(parcel.parcel_code);
    if (regionFilter === "india") return isIndia;
    if (regionFilter === "global") return !isIndia;
    return true;
  });

  const indiaCount = parcels.filter((p) => INDIA_CODES.has(p.parcel_code)).length;
  const globalCount = parcels.length - indiaCount;

  return (
    <div className="space-y-3">
      {/* Subtle Region Filter Pills */}
      <div
        role="group"
        aria-label="Filter parcels by region"
        className="grid grid-cols-3 gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1"
      >
        <button
          type="button"
          onClick={() => setRegionFilter("all")}
          className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
            regionFilter === "all"
              ? "bg-white text-slate-900 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          All ({parcels.length})
        </button>
        <button
          type="button"
          onClick={() => setRegionFilter("india")}
          className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
            regionFilter === "india"
              ? "bg-white text-slate-900 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          India ({indiaCount})
        </button>
        <button
          type="button"
          onClick={() => setRegionFilter("global")}
          className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition ${
            regionFilter === "global"
              ? "bg-white text-slate-900 shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Globe2 className="h-3 w-3 shrink-0 text-indigo-600" />
          <span>Global ({globalCount})</span>
        </button>
      </div>

      {/* Parcel Cards */}
      <div className="max-h-[540px] space-y-2.5 overflow-y-auto pr-0.5">
        {filteredParcels.map((parcel, index) => {
          const isSelected = parcel.id === selectedParcelId;
          const isCustom = parcel.parcel_code.startsWith("CZ-");
          const isDeleting = deletingCode === parcel.parcel_code;

          return (
            <motion.div
              key={parcel.id}
              role="button"
              tabIndex={0}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: Math.min(index * 0.02, 0.12) }}
              onClick={() => onSelectParcel(parcel)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectParcel(parcel);
                }
              }}
              className={`w-full cursor-pointer rounded-lg border p-3.5 text-left transition ${
                isSelected
                  ? "border-slate-900 bg-slate-900/[0.03] ring-1 ring-slate-900/15"
                  : "border-[#E2E8F0] bg-[#F8FAFC] hover:border-slate-300 hover:bg-white"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-900">
                    <MapPin
                      className={`h-3.5 w-3.5 ${
                        isSelected ? "text-[#059669]" : "text-slate-500"
                      }`}
                    />
                    {parcel.parcel_code}
                  </span>
                  {auditedStatuses?.[parcel.parcel_code] &&
                    (() => {
                      const status = auditedStatuses[parcel.parcel_code];
                      const isAlert =
                        status === "issue_enforcement_notice" ||
                        status === "dispatch_disaster_relief";
                      return (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
                            isAlert
                              ? "border-rose-200 bg-rose-50 text-[#E11D48]"
                              : "border-emerald-200 bg-emerald-50 text-[#059669]"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isAlert ? "bg-[#E11D48]" : "bg-[#059669]"
                            }`}
                          />
                          <span>Audited</span>
                        </span>
                      );
                    })()}
                </div>

                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${getScenarioBadgeClasses(
                      parcel.scenario_label
                    )}`}
                  >
                    {parcel.scenario_label}
                  </span>
                  {isCustom && onDeleteParcel && (
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteParcel(parcel.parcel_code);
                      }}
                      title={`Delete custom zone ${parcel.parcel_code}`}
                      aria-label={`Delete custom zone ${parcel.parcel_code}`}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-[#E11D48] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <p className="mt-2 text-sm font-semibold leading-snug text-slate-900">
                {parcel.name}
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                {parcel.jurisdiction}
              </p>

              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2 font-mono text-xs text-slate-600">
                <span className="truncate">{parcel.zone_type}</span>
                <span className="shrink-0 whitespace-nowrap font-medium text-slate-800">
                  {formatGeodesicArea(parcel.area_sq_meters)}
                </span>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
