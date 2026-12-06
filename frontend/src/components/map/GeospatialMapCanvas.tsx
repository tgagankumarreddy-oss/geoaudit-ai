"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Crosshair,
  Globe,
  Layers,
  RotateCcw,
  Satellite,
  Trash2,
  X,
} from "lucide-react";

import type {
  AuditRunResponse,
  ParcelSummary,
  SpatialVerificationResult,
} from "@/types/audit";

type BasemapMode = "satellite" | "street";

interface GeospatialMapCanvasProps {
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

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatSqMeters(sqMeters: number): string {
  return `${sqMeters.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} m²`;
}

export default function GeospatialMapCanvas({
  parcel,
  activeAudit,
  liveSpatialOverride,
  layoutSignal,
  isDrawingMode = false,
  drawnPoints = [],
  importedPolygonPreview = null,
  onAddDrawPoint,
  onUndoDrawPoint,
  onClearDrawPoints,
  onCancelDrawMode,
}: GeospatialMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const streetLayerRef = useRef<L.TileLayer | null>(null);

  const restrictedGroupRef = useRef<L.LayerGroup | null>(null);
  const imageryFrameGroupRef = useRef<L.LayerGroup | null>(null);
  const auditGroupRef = useRef<L.LayerGroup | null>(null);
  const drawGroupRef = useRef<L.LayerGroup | null>(null);

  const isDrawingRef = useRef<boolean>(isDrawingMode);
  const hasImportedRef = useRef<boolean>(Boolean(importedPolygonPreview));
  const onAddDrawPointRef = useRef(onAddDrawPoint);
  isDrawingRef.current = isDrawingMode;
  hasImportedRef.current = Boolean(importedPolygonPreview);
  onAddDrawPointRef.current = onAddDrawPoint;

  const [basemap, setBasemap] = useState<BasemapMode>("satellite");
  const [showRestricted, setShowRestricted] = useState<boolean>(true);
  const [showImageryFrame, setShowImageryFrame] = useState<boolean>(true);
  const [showAuditOverlap, setShowAuditOverlap] = useState<boolean>(true);

  const matchingAudit =
    activeAudit &&
    (activeAudit.parcel_id === parcel.id ||
      activeAudit.parcel_code === parcel.parcel_code)
      ? activeAudit
      : null;

  const activeSpatial = liveSpatialOverride ?? matchingAudit?.spatial ?? null;

  const fitToParcelBounds = useCallback(
    (animate = true) => {
      const map = mapRef.current;
      if (!map) {
        return;
      }

      map.invalidateSize({ animate: false });

      const bounds = L.latLngBounds([]);

      const ib = parcel.imagery_bounds;
      if (
        ib &&
        typeof ib.min_lat === "number" &&
        typeof ib.min_lon === "number" &&
        typeof ib.max_lat === "number" &&
        typeof ib.max_lon === "number"
      ) {
        bounds.extend([ib.min_lat, ib.min_lon]);
        bounds.extend([ib.max_lat, ib.max_lon]);
      }

      if (parcel.boundary_geojson) {
        try {
          const boundaryBounds = L.geoJSON(
            parcel.boundary_geojson as unknown as GeoJSON.GeoJsonObject
          ).getBounds();
          if (boundaryBounds.isValid()) {
            bounds.extend(boundaryBounds);
          }
        } catch {
          // Ignore malformed GeoJSON when extending bounds.
        }
      }

      if (activeSpatial?.detected_geojson) {
        try {
          const detBounds = L.geoJSON(
            activeSpatial.detected_geojson as unknown as GeoJSON.GeoJsonObject
          ).getBounds();
          if (detBounds.isValid()) {
            bounds.extend(detBounds);
          }
        } catch {
          // Ignore malformed GeoJSON when extending bounds.
        }
      }

      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [36, 36],
          maxZoom: 17,
          animate,
        });
      }
    },
    [parcel, activeSpatial]
  );

  // Strict React 19 StrictMode-safe Leaflet mount & unmount lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    const satelliteLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        attribution: "Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics",
      }
    );

    const streetLayer = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }
    );

    satelliteLayer.addTo(map);

    const imageryFrameGroup = L.layerGroup().addTo(map);
    const restrictedGroup = L.layerGroup().addTo(map);
    const auditGroup = L.layerGroup().addTo(map);
    const drawGroup = L.layerGroup().addTo(map);

    map.on("click", (ev: L.LeafletMouseEvent) => {
      if (isDrawingRef.current && !hasImportedRef.current) {
        onAddDrawPointRef.current?.([ev.latlng.lat, ev.latlng.lng]);
      }
    });

    mapRef.current = map;
    satelliteLayerRef.current = satelliteLayer;
    streetLayerRef.current = streetLayer;
    imageryFrameGroupRef.current = imageryFrameGroup;
    restrictedGroupRef.current = restrictedGroup;
    auditGroupRef.current = auditGroup;
    drawGroupRef.current = drawGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      satelliteLayerRef.current = null;
      streetLayerRef.current = null;
      imageryFrameGroupRef.current = null;
      restrictedGroupRef.current = null;
      auditGroupRef.current = null;
      drawGroupRef.current = null;
    };
  }, []);

  // Re-measure Leaflet viewport after collapsible panel transitions finish
  useEffect(() => {
    if (layoutSignal === undefined) {
      return;
    }
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize({ animate: false });
    }, 280);
    return () => {
      window.clearTimeout(timer);
    };
  }, [layoutSignal]);

  // Switch Satellite vs Civic Street basemap
  useEffect(() => {
    const map = mapRef.current;
    const sat = satelliteLayerRef.current;
    const street = streetLayerRef.current;
    if (!map || !sat || !street) {
      return;
    }

    if (basemap === "satellite") {
      if (map.hasLayer(street)) {
        map.removeLayer(street);
      }
      if (!map.hasLayer(sat)) {
        sat.addTo(map);
      }
    } else {
      if (map.hasLayer(sat)) {
        map.removeLayer(sat);
      }
      if (!map.hasLayer(street)) {
        street.addTo(map);
      }
    }
  }, [basemap]);

  // Render PostGIS vector overlay layers
  useEffect(() => {
    const restrictedGroup = restrictedGroupRef.current;
    const imageryFrameGroup = imageryFrameGroupRef.current;
    const auditGroup = auditGroupRef.current;
    if (!restrictedGroup || !imageryFrameGroup || !auditGroup) {
      return;
    }

    restrictedGroup.clearLayers();
    imageryFrameGroup.clearLayers();
    auditGroup.clearLayers();

    // Layer 2: Georeferenced Imagery Frame (parcel.imagery_bounds)
    const ib = parcel.imagery_bounds;
    if (
      showImageryFrame &&
      ib &&
      typeof ib.min_lat === "number" &&
      typeof ib.min_lon === "number" &&
      typeof ib.max_lat === "number" &&
      typeof ib.max_lon === "number"
    ) {
      const rect = L.rectangle(
        [
          [ib.min_lat, ib.min_lon],
          [ib.max_lat, ib.max_lon],
        ],
        {
          color: "#94a3b8",
          weight: 1.5,
          dashArray: "6 6",
          fillColor: "#94a3b8",
          fillOpacity: 0.02,
        }
      );
      rect.bindTooltip(
        `${escapeHtml(parcel.parcel_code)} Aerial Capture Frame (EPSG:4326)`,
        { sticky: true }
      );
      rect.addTo(imageryFrameGroup);
    }

    // Layer 1: Restricted Parcel Boundary (parcel.boundary_geojson)
    if (showRestricted && parcel.boundary_geojson) {
      const hectares = (parcel.area_sq_meters / 10000).toFixed(2);
      const boundaryLayer = L.geoJSON(
        parcel.boundary_geojson as unknown as GeoJSON.GeoJsonObject,
        {
          style: {
            color: "#10b981",
            weight: 2.5,
            fillColor: "#10b981",
            fillOpacity: 0.16,
          },
        }
      );
      boundaryLayer.bindPopup(
        `<div style="font-family:var(--font-sans);min-width:210px;font-size:12px;line-height:1.45;color:#0f172a;">
          <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${escapeHtml(parcel.parcel_code)} — ${escapeHtml(parcel.name)}</div>
          <div><strong>Zone:</strong> ${escapeHtml(parcel.zone_type)}</div>
          <div><strong>Jurisdiction:</strong> ${escapeHtml(parcel.jurisdiction)}</div>
          <div><strong>Geodesic Area:</strong> ${formatSqMeters(parcel.area_sq_meters)} (${hectares} ha)</div>
        </div>`
      );
      boundaryLayer.addTo(restrictedGroup);
    }

    // Layer 3: Persisted or Live-Streamed Audit Overlays (Agent 1 Detection + Agent 2 PostGIS Overlap)
    if (showAuditOverlap && activeSpatial) {
      const featureCollection = activeSpatial.detected_features_geojson as
        | { features?: unknown[] }
        | null
        | undefined;
      const hasFeatureCollection =
        featureCollection &&
        Array.isArray(featureCollection.features) &&
        featureCollection.features.length > 0;

      if (hasFeatureCollection) {
        const multiDetectedLayer = L.geoJSON(
          activeSpatial.detected_features_geojson as unknown as GeoJSON.GeoJsonObject,
          {
            style: {
              color: "#f59e0b",
              weight: 2,
              dashArray: "5 5",
              fillColor: "#f59e0b",
              fillOpacity: 0.12,
            },
            onEachFeature: (feature, layer) => {
              const props = (feature?.properties ?? {}) as Record<string, unknown>;
              const idx = typeof props.index === "number" ? props.index : 1;
              const label =
                typeof props.label === "string" && props.label.trim()
                  ? props.label
                  : "Detected Feature";
              const area = Number(props.detected_area_sq_meters ?? 0);
              layer.bindTooltip(
                `#${idx}: ${escapeHtml(label)} · ${formatSqMeters(area)}`,
                { sticky: true }
              );
            },
          }
        );
        multiDetectedLayer.addTo(auditGroup);
      } else if (activeSpatial.detected_geojson) {
        const detectedLayer = L.geoJSON(
          activeSpatial.detected_geojson as unknown as GeoJSON.GeoJsonObject,
          {
            style: {
              color: "#f59e0b",
              weight: 2,
              dashArray: "5 5",
              fillColor: "#f59e0b",
              fillOpacity: 0.12,
            },
          }
        );
        detectedLayer.bindTooltip(
          `Agent 1 Projected Detection (${formatSqMeters(activeSpatial.detected_area_sq_meters)})`,
          { sticky: true }
        );
        detectedLayer.addTo(auditGroup);
      }

      if (activeSpatial.intersection_geojson) {
        const rules = liveSpatialOverride
          ? "Pending Agent 3 synthesis..."
          : matchingAudit && matchingAudit.compliance.cited_rule_codes.length > 0
            ? matchingAudit.compliance.cited_rule_codes.join(", ")
            : "N/A";
        const overlapLayer = L.geoJSON(
          activeSpatial.intersection_geojson as unknown as GeoJSON.GeoJsonObject,
          {
            style: {
              color: "#e11d48",
              weight: 2.5,
              fillColor: "#e11d48",
              fillOpacity: 0.42,
            },
          }
        );
        overlapLayer.bindPopup(
          `<div style="font-family:var(--font-sans);min-width:220px;font-size:12px;line-height:1.45;color:#0f172a;">
            <div style="font-weight:700;font-size:13px;color:#e11d48;margin-bottom:4px;">PostGIS Verified Overlap</div>
            <div><strong>Status:</strong> ${escapeHtml(activeSpatial.verification_status)}</div>
            <div><strong>Overlap Area:</strong> ${formatSqMeters(activeSpatial.overlap_sq_meters)} (${activeSpatial.overlap_percentage_of_parcel.toFixed(2)}% of parcel)</div>
            <div><strong>Cited Rules:</strong> ${escapeHtml(rules)}</div>
          </div>`
        );
        overlapLayer.addTo(auditGroup);
      }
    }
  }, [
    parcel,
    matchingAudit,
    activeSpatial,
    liveSpatialOverride,
    showRestricted,
    showImageryFrame,
    showAuditOverlap,
  ]);

  // Auto-fit bounds whenever selected parcel, hydrated audit, or streamed spatial overlay changes
  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      fitToParcelBounds(false);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    parcel.id,
    matchingAudit?.audit_id,
    Boolean(liveSpatialOverride),
    fitToParcelBounds,
  ]);

  // Interactive Draw-Zone & Imported GeoJSON preview layer
  useEffect(() => {
    const container = containerRef.current;
    const drawGroup = drawGroupRef.current;
    const map = mapRef.current;
    if (container) {
      container.style.cursor =
        isDrawingMode && !importedPolygonPreview ? "crosshair" : "";
    }
    if (!drawGroup || !map) {
      return;
    }

    drawGroup.clearLayers();

    if (!isDrawingMode) {
      return;
    }

    if (importedPolygonPreview) {
      try {
        const previewLayer = L.geoJSON(
          importedPolygonPreview as unknown as GeoJSON.GeoJsonObject,
          {
            style: {
              color: "#10b981",
              weight: 3,
              dashArray: "6 4",
              fillColor: "#10b981",
              fillOpacity: 0.25,
            },
          }
        );
        previewLayer.addTo(drawGroup);
        const bounds = previewLayer.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [44, 44], maxZoom: 17, animate: true });
        }
      } catch {
        // Ignore invalid imported GeoJSON preview shapes.
      }
      return;
    }

    if (drawnPoints.length >= 3) {
      L.polygon(drawnPoints, {
        color: "#10b981",
        weight: 2.5,
        dashArray: "6 4",
        fillColor: "#10b981",
        fillOpacity: 0.22,
      }).addTo(drawGroup);
    } else if (drawnPoints.length === 2) {
      L.polyline(drawnPoints, {
        color: "#10b981",
        weight: 2.5,
        dashArray: "6 4",
      }).addTo(drawGroup);
    }

    drawnPoints.forEach(([lat, lon], idx) => {
      L.circleMarker([lat, lon], {
        radius: 6,
        color: "#064e3b",
        weight: 2,
        fillColor: "#34d399",
        fillOpacity: 1,
      })
        .bindTooltip(`Corner #${idx + 1}`, { sticky: false })
        .addTo(drawGroup);
    });
  }, [isDrawingMode, drawnPoints, importedPolygonPreview]);

  const auditBadge = (() => {
    if (!activeSpatial) {
      return null;
    }
    const sp = activeSpatial;
    if (sp.intersects_restricted_zone && sp.overlap_sq_meters > 0) {
      return {
        text: `Verified Overlap: ${formatSqMeters(sp.overlap_sq_meters)}`,
        className: "border-rose-300 bg-rose-50/95 text-[#E11D48]",
      };
    }
    if (sp.verification_status === "outside_restricted_boundary") {
      return {
        text: `Outside Boundary: 0.00 m² (${sp.distance_to_boundary_meters.toFixed(2)} m)`,
        className: "border-emerald-300 bg-emerald-50/95 text-[#059669]",
      };
    }
    return {
      text: "No Change: 0.00 m²",
      className: "border-emerald-300 bg-emerald-50/95 text-[#059669]",
    };
  })();

  return (
    <div className="relative isolate h-full min-h-[500px] w-full overflow-hidden rounded-b-xl bg-slate-900 lg:h-[540px]">
      <div ref={containerRef} className="h-full min-h-[500px] w-full lg:h-[540px]" />

      {/* Interactive Draw-Zone Floating Instruction Bar */}
      {isDrawingMode && (
        <div className="pointer-events-none absolute inset-x-3 top-24 z-[410] flex justify-center sm:top-16">
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-[#0F172A]/95 px-3 py-2 text-xs text-white shadow-lg backdrop-blur-xs">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
            <span className="font-medium">
              {importedPolygonPreview
                ? "GeoJSON boundary preview active — review details below to save."
                : "Click 3+ points on the map to outline a protected zone"}
            </span>
            {!importedPolygonPreview && (
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-emerald-300">
                {drawnPoints.length} pts
              </span>
            )}
            <div className="flex items-center gap-1.5">
              {!importedPolygonPreview && (
                <>
                  <button
                    type="button"
                    disabled={drawnPoints.length === 0}
                    onClick={onUndoDrawPoint}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Undo Point</span>
                  </button>
                  <button
                    type="button"
                    disabled={drawnPoints.length === 0}
                    onClick={onClearDrawPoints}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onCancelDrawMode}
                className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
              >
                <X className="h-3 w-3" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Top Overlay Toolbar */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-[400] flex flex-wrap items-center justify-between gap-2">
        {/* Left Telemetry Pill Group */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0F172A]/90 px-3 py-1.5 text-xs text-white shadow-md backdrop-blur-xs">
            <span className="font-mono font-semibold">{parcel.parcel_code}</span>
            <span className="text-slate-500">|</span>
            <span className="font-mono text-slate-300">SRID:4326</span>
          </div>

          {auditBadge && (
            <div
              className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold shadow-md backdrop-blur-xs ${auditBadge.className}`}
            >
              {auditBadge.text}
            </div>
          )}
        </div>

        {/* Right Basemap Switcher & Recenter */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          <div className="inline-flex rounded-lg border border-slate-700/80 bg-[#0F172A]/90 p-0.5 shadow-md backdrop-blur-xs">
            <button
              type="button"
              onClick={() => setBasemap("satellite")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                basemap === "satellite"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Satellite className="h-3.5 w-3.5" />
              <span>Satellite</span>
            </button>
            <button
              type="button"
              onClick={() => setBasemap("street")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                basemap === "street"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Street</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => fitToParcelBounds(true)}
            title="Recenter map to parcel extent"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0F172A]/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 shadow-md backdrop-blur-xs transition hover:bg-slate-800 hover:text-white"
          >
            <Crosshair className="h-3.5 w-3.5 text-emerald-400" />
            <span>Recenter</span>
          </button>
        </div>
      </div>

      {/* Bottom-Left Interactive Legend & Layer Toggles */}
      <div className="absolute bottom-3 left-3 z-[400] rounded-lg border border-[#E2E8F0] bg-white/95 px-3 py-2.5 shadow-md backdrop-blur-xs">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700">
          <Layers className="h-3.5 w-3.5 text-slate-600" />
          <span>PostGIS Layers</span>
        </div>

        <div className="flex flex-col gap-1.5 text-xs text-slate-800">
          <label className="flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={showRestricted}
              onChange={(e) => setShowRestricted(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 accent-[#059669]"
            />
            <span className="h-2.5 w-2.5 rounded-xs border border-[#10b981] bg-[#10b981]/30" />
            <span>Restricted Zone</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={showImageryFrame}
              onChange={(e) => setShowImageryFrame(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 accent-slate-600"
            />
            <span className="h-2.5 w-2.5 rounded-xs border border-dashed border-[#94a3b8] bg-slate-100" />
            <span>Imagery Frame</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={showAuditOverlap}
              onChange={(e) => setShowAuditOverlap(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 accent-[#E11D48]"
            />
            <span className="h-2.5 w-2.5 rounded-xs border border-[#e11d48] bg-[#e11d48]/45" />
            <span>
              Audit Overlap
              {matchingAudit ? "" : " (None)"}
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}
