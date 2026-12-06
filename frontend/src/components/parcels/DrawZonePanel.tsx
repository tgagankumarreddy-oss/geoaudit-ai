"use client";

import { useState, type ChangeEvent, type DragEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  FileUp,
  Loader2,
  MapPin,
  PenTool,
  ShieldAlert,
  X,
} from "lucide-react";

import type {
  AllowedRuleTemplate,
  AllowedZoneType,
  ParcelCreateRequest,
} from "@/types/audit";

interface DrawZonePanelProps {
  isOpen: boolean;
  drawnPoints: [number, number][];
  importedPolygon: Record<string, unknown> | null;
  importedFilename: string | null;
  isSaving: boolean;
  errorMessage: string | null;
  onImportPolygon: (
    polygon: Record<string, unknown> | null,
    filename: string | null
  ) => void;
  onSaveZone: (payload: ParcelCreateRequest) => Promise<void>;
  onClose: () => void;
}

const RULE_OPTIONS: Array<{
  id: string;
  label: string;
  ruleTemplate: AllowedRuleTemplate;
  zoneType: AllowedZoneType;
  scenarioLabel: string;
}> = [
  {
    id: "zero_tolerance",
    label: "Zero-Tolerance Encroachment (0 m²)",
    ruleTemplate: "zero_tolerance_encroachment",
    zoneType: "custom_protected_zone",
    scenarioLabel: "Custom Zone",
  },
  {
    id: "forest_reserve",
    label: "Forest Reserve Canopy Protection",
    ruleTemplate: "zero_tolerance_encroachment",
    zoneType: "forest_reserve",
    scenarioLabel: "Custom Zone",
  },
  {
    id: "disaster_flood",
    label: "Disaster Floodplain Relief",
    ruleTemplate: "disaster_flood_relief",
    zoneType: "floodplain_zone",
    scenarioLabel: "Custom Zone",
  },
  {
    id: "heritage_buffer",
    label: "Heritage Buffer Clearance",
    ruleTemplate: "heritage_buffer_clearance",
    zoneType: "heritage_plot",
    scenarioLabel: "Custom Zone",
  },
  {
    id: "coastal_clean",
    label: "Coastal / Wetland Baseline Zone",
    ruleTemplate: "coastal_clean_zone",
    zoneType: "wetland_sanctuary",
    scenarioLabel: "Custom Zone",
  },
];

function extractFirstPolygon(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (obj.type === "Polygon" && Array.isArray(obj.coordinates)) {
    return normalizePolygon(obj.coordinates);
  }
  if (obj.type === "Feature" && obj.geometry) {
    return extractFirstPolygon(obj.geometry);
  }
  if (obj.type === "FeatureCollection" && Array.isArray(obj.features)) {
    for (const feat of obj.features) {
      const poly = extractFirstPolygon(feat);
      if (poly) return poly;
    }
  }
  return null;
}

function normalizePolygon(coords: unknown): Record<string, unknown> | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  const ringRaw = coords[0];
  if (!Array.isArray(ringRaw) || ringRaw.length < 3) return null;

  const ring: [number, number][] = [];
  for (const pt of ringRaw) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    ring.push([lon, lat]);
  }
  if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
    ring.push([ring[0][0], ring[0][1]]);
  }
  if (ring.length < 4) return null;
  return {
    type: "Polygon",
    coordinates: [ring],
  };
}

function estimateApproxAreaSqM(lonLatRing: [number, number][]): number {
  if (lonLatRing.length < 3) return 0;
  const meanLatRad =
    (lonLatRing.reduce((acc, pt) => acc + pt[1], 0) / lonLatRing.length) *
    (Math.PI / 180);
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = 111412.84 * Math.cos(meanLatRad);

  let area = 0;
  for (let i = 0; i < lonLatRing.length; i += 1) {
    const j = (i + 1) % lonLatRing.length;
    const x1 = lonLatRing[i][0] * metersPerDegLon;
    const y1 = lonLatRing[i][1] * metersPerDegLat;
    const x2 = lonLatRing[j][0] * metersPerDegLon;
    const y2 = lonLatRing[j][1] * metersPerDegLat;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

export default function DrawZonePanel({
  isOpen,
  drawnPoints,
  importedPolygon,
  importedFilename,
  isSaving,
  errorMessage,
  onImportPolygon,
  onSaveZone,
  onClose,
}: DrawZonePanelProps) {
  const [name, setName] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [selectedRuleId, setSelectedRuleId] = useState(RULE_OPTIONS[0].id);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const activePolygon: Record<string, unknown> | null = (() => {
    if (importedPolygon) return importedPolygon;
    if (drawnPoints.length >= 3) {
      const ring = drawnPoints.map(([lat, lon]) => [lon, lat] as [number, number]);
      ring.push([ring[0][0], ring[0][1]]);
      return { type: "Polygon", coordinates: [ring] };
    }
    return null;
  })();

  const activeRing: [number, number][] = (() => {
    if (importedPolygon && Array.isArray(importedPolygon.coordinates)) {
      const first = importedPolygon.coordinates[0];
      if (Array.isArray(first)) {
        return first as [number, number][];
      }
    }
    return drawnPoints.map(([lat, lon]) => [lon, lat] as [number, number]);
  })();

  const approxArea = estimateApproxAreaSqM(activeRing);
  const activeVertexCount = importedPolygon
    ? Math.max(0, activeRing.length - 1)
    : drawnPoints.length;

  const parseGeoJsonFile = async (file: File) => {
    setLocalError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const poly = extractFirstPolygon(parsed);
      if (!poly) {
        setLocalError(
          "Could not find a valid Polygon geometry inside the selected GeoJSON file."
        );
        return;
      }
      onImportPolygon(poly, file.name);
      if (!name.trim()) {
        const stem = file.name.replace(/\.(geo)?json$/i, "").replace(/[_-]+/g, " ");
        setName(stem.slice(0, 60));
      }
    } catch {
      setLocalError("Invalid JSON/GeoJSON file. Please drop a valid .geojson file.");
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void parseGeoJsonFile(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void parseGeoJsonFile(file);
    }
  };

  const handleSubmit = async () => {
    setLocalError(null);
    if (!activePolygon) {
      setLocalError(
        "Outline at least 3 corners on the map OR import a .geojson Polygon first."
      );
      return;
    }
    if (!name.trim() || name.trim().length < 2) {
      setLocalError("Please enter a Zone Name (at least 2 characters).");
      return;
    }
    if (!jurisdiction.trim() || jurisdiction.trim().length < 2) {
      setLocalError("Please enter a Jurisdiction (e.g., IBAMA / City Planning).");
      return;
    }

    const rule =
      RULE_OPTIONS.find((r) => r.id === selectedRuleId) ?? RULE_OPTIONS[0];

    await onSaveZone({
      name: name.trim(),
      jurisdiction: jurisdiction.trim(),
      zone_type: rule.zoneType,
      scenario_label: rule.scenarioLabel,
      geojson_polygon: activePolygon,
      rule_template: rule.ruleTemplate,
      max_allowed_overlap_sq_m: 0.0,
    });
  };

  const displayError = localError || errorMessage;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.18 }}
          className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <PenTool className="h-4 w-4 text-[#059669]" />
                <span>Create Protected Zone in Neon PostGIS</span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Click corners directly on the map above OR import a{" "}
                <code className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-xs text-slate-800">
                  .geojson
                </code>{" "}
                polygon boundary, then name and save.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Draw Zone panel"
              className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Geometry Source Status (Map Draw vs GeoJSON Drop) */}
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <MapPin className="h-3.5 w-3.5 text-[#059669]" />
                  <span>Boundary Geometry</span>
                </span>
                {activePolygon ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#059669]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {activeVertexCount} vertices &middot; ~
                      {Math.round(approxArea).toLocaleString("en-US")} m²
                    </span>
                  </span>
                ) : (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-xs font-medium text-amber-800">
                    {drawnPoints.length}/3 map points placed
                  </span>
                )}
              </div>

              {/* GeoJSON Dropzone */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-4 text-center transition ${
                  isDragging
                    ? "border-[#059669] bg-emerald-50/70"
                    : "border-slate-300 bg-[#F8FAFC] hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <FileUp className="h-5 w-5 text-slate-500" />
                <span className="mt-1.5 text-xs font-semibold text-slate-800">
                  {importedFilename
                    ? `Loaded GeoJSON: ${importedFilename}`
                    : "Drop .geojson / .json file or click to browse"}
                </span>
                <span className="mt-0.5 text-xs text-slate-500">
                  Supports EPSG:4326 Polygon, Feature, or FeatureCollection
                </span>
                <input
                  type="file"
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>

              {importedPolygon && (
                <button
                  type="button"
                  onClick={() => onImportPolygon(null, null)}
                  className="text-xs font-medium text-slate-600 underline hover:text-slate-900"
                >
                  Clear imported GeoJSON and draw on map instead
                </button>
              )}
            </div>

            {/* Zone Metadata & Rule Template */}
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5">
              <div>
                <label
                  htmlFor="draw-zone-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Zone Name
                </label>
                <input
                  id="draw-zone-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Amazon Buffer Sector 4"
                  className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="draw-zone-jurisdiction"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Jurisdiction / Authority
                </label>
                <input
                  id="draw-zone-jurisdiction"
                  type="text"
                  value={jurisdiction}
                  onChange={(e) => setJurisdiction(e.target.value)}
                  placeholder="e.g., IBAMA / Amazonas State"
                  className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="draw-zone-rule"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Protection Rule
                </label>
                <select
                  id="draw-zone-rule"
                  value={selectedRuleId}
                  onChange={(e) => setSelectedRuleId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                >
                  {RULE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {displayError && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-[#E11D48]">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving || !activePolygon}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving to PostGIS...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Save Protected Zone</span>
                </>
              )}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
