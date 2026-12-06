"use client";

import dynamic from "next/dynamic";
import { Map as MapIcon } from "lucide-react";

import type {
  AuditRunResponse,
  ParcelSummary,
  SpatialVerificationResult,
} from "@/types/audit";

const GeospatialMapCanvas = dynamic(() => import("./GeospatialMapCanvas"), {
  ssr: false,
  loading: () => (
    <div className="geospatial-grid flex min-h-[480px] flex-1 flex-col items-center justify-center p-6">
      <div className="flex flex-col items-center rounded-xl border border-[#E2E8F0] bg-white/95 px-6 py-5 text-center shadow-xs">
        <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-[#059669]">
          <MapIcon className="h-5 w-5 animate-pulse" />
        </div>
        <p className="text-sm font-semibold text-slate-900">
          Initializing Geospatial Viewport...
        </p>
        <p className="mt-1 text-xs text-slate-600">
          Loading Leaflet SRID:4326 satellite canvas
        </p>
      </div>
    </div>
  ),
});

interface GeospatialMapLoaderProps {
  parcel: ParcelSummary;
  activeAudit: AuditRunResponse | null;
  liveSpatialOverride?: SpatialVerificationResult | null;
  layoutSignal?: string;
  isDrawingMode?: boolean;
  drawnPoints?: [number, number][];
  importedPolygonPreview?: Record<string, unknown> | null;
  onAddDrawPoint?: (latlng: [number, number]) => void;
  onUndoDrawPoint?: () => void;
  onClearDrawPoints?: () => void;
  onCancelDrawMode?: () => void;
}

export default function GeospatialMapLoader({
  parcel,
  activeAudit,
  liveSpatialOverride,
  layoutSignal,
  isDrawingMode,
  drawnPoints,
  importedPolygonPreview,
  onAddDrawPoint,
  onUndoDrawPoint,
  onClearDrawPoints,
  onCancelDrawMode,
}: GeospatialMapLoaderProps) {
  return (
    <GeospatialMapCanvas
      parcel={parcel}
      activeAudit={activeAudit}
      liveSpatialOverride={liveSpatialOverride}
      layoutSignal={layoutSignal}
      isDrawingMode={isDrawingMode}
      drawnPoints={drawnPoints}
      importedPolygonPreview={importedPolygonPreview}
      onAddDrawPoint={onAddDrawPoint}
      onUndoDrawPoint={onUndoDrawPoint}
      onClearDrawPoints={onClearDrawPoints}
      onCancelDrawMode={onCancelDrawMode}
    />
  );
}
