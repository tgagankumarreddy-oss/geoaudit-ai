"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  Calendar,
  ChevronsLeftRight,
  Columns2,
  Loader2,
  Orbit,
  Satellite,
  SlidersHorizontal,
  Upload,
} from "lucide-react";

import {
  fetchParcelSatelliteImagery,
  fetchSatelliteStatus,
  fetchSatelliteVintages,
  getAssetUrl,
} from "@/lib/api";
import type {
  ParcelSummary,
  SatelliteFetchResponse,
  WaybackVintage,
} from "@/types/audit";

type ImageryViewMode = "swipe" | "side_by_side";

interface BeforeAfterSwipeViewerProps {
  parcel: ParcelSummary;
  onSatelliteModeChange?: (usingSatellite: boolean) => void;
  onOpenUpload: () => void;
}

export default function BeforeAfterSwipeViewer({
  parcel,
  onSatelliteModeChange,
  onOpenUpload,
}: BeforeAfterSwipeViewerProps) {
  const [viewMode, setViewMode] = useState<ImageryViewMode>("swipe");
  const [position, setPosition] = useState<number>(50);
  const [vintages, setVintages] = useState<WaybackVintage[]>([]);
  const [beforeReleaseId, setBeforeReleaseId] = useState<string>("");
  const [afterReleaseId, setAfterReleaseId] = useState<string>("");
  const [showDateControls, setShowDateControls] = useState<boolean>(false);

  const [satelliteData, setSatelliteData] =
    useState<SatelliteFetchResponse | null>(null);
  const [usingSatellite, setUsingSatellite] = useState<boolean>(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [isFetchingSatellite, setIsFetchingSatellite] =
    useState<boolean>(false);
  const [satelliteError, setSatelliteError] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState<number>(0);

  const sliderRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef<boolean>(false);

  const hasBundledSample = Boolean(
    parcel.sample_before_url &&
      parcel.sample_before_url.includes("/static/samples/")
  );

  // Load available Wayback vintages once
  useEffect(() => {
    const controller = new AbortController();
    const loadVintages = async () => {
      try {
        const list = await fetchSatelliteVintages({
          signal: controller.signal,
        });
        if (controller.signal.aborted || list.length === 0) return;
        setVintages(list);
        const defaultAfter = list[0]?.release_id ?? "";
        const defaultBefore =
          list.find((v) => v.date.startsWith("2018-"))?.release_id ??
          list[list.length - 1]?.release_id ??
          "";
        setAfterReleaseId((prev) => prev || defaultAfter);
        setBeforeReleaseId((prev) => prev || defaultBefore);
      } catch {
        // Non-fatal if vintages endpoint is temporarily unreachable.
      }
    };
    void loadVintages();
    return () => controller.abort();
  }, []);

  // Automatically check cached satellite status when switching parcels
  useEffect(() => {
    const controller = new AbortController();
    setSatelliteError(null);
    setPosition(50);

    const checkStatus = async () => {
      setIsCheckingStatus(true);
      try {
        const status = await fetchSatelliteStatus(parcel.parcel_code, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (status.available && status.data) {
          setSatelliteData(status.data);
          setBeforeReleaseId(status.data.before_release_id);
          setAfterReleaseId(status.data.after_release_id);
          const autoUseSat = !hasBundledSample;
          setUsingSatellite(autoUseSat);
          onSatelliteModeChange?.(autoUseSat);
        } else {
          setSatelliteData(null);
          setUsingSatellite(false);
          onSatelliteModeChange?.(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSatelliteData(null);
          setUsingSatellite(false);
          onSatelliteModeChange?.(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsCheckingStatus(false);
        }
      }
    };

    void checkStatus();
    return () => controller.abort();
  }, [parcel.parcel_code, hasBundledSample, onSatelliteModeChange]);

  const handleFetchLiveSatellite = async () => {
    if (isFetchingSatellite) return;
    setSatelliteError(null);
    setIsFetchingSatellite(true);
    try {
      const result = await fetchParcelSatelliteImagery(parcel.parcel_code, {
        before_release_id: beforeReleaseId || null,
        after_release_id: afterReleaseId || null,
        force_refresh: Boolean(satelliteData),
      });
      setSatelliteData(result);
      setUsingSatellite(true);
      setCacheBust(Date.now());
      onSatelliteModeChange?.(true);
    } catch (err) {
      setSatelliteError(
        err instanceof Error
          ? err.message
          : "Unable to fetch Esri Wayback satellite tiles."
      );
    } finally {
      setIsFetchingSatellite(false);
    }
  };

  const updatePositionFromClientX = (clientX: number) => {
    const el = sliderRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    isDraggingRef.current = false;
  };

  const showSatelliteImages = usingSatellite && satelliteData !== null;
  const beforeImageUrl = showSatelliteImages
    ? `${getAssetUrl(satelliteData.before_image_url)}${cacheBust ? `?t=${cacheBust}` : ""}`
    : hasBundledSample
      ? getAssetUrl(parcel.sample_before_url)
      : "";
  const afterImageUrl = showSatelliteImages
    ? `${getAssetUrl(satelliteData.after_image_url)}${cacheBust ? `?t=${cacheBust}` : ""}`
    : hasBundledSample
      ? getAssetUrl(parcel.sample_after_url)
      : "";

  const beforePillLabel = showSatelliteImages
    ? `BEFORE · ${satelliteData.before_date}`
    : "BEFORE · Baseline";
  const afterPillLabel = showSatelliteImages
    ? `AFTER · ${satelliteData.after_date}`
    : `AFTER · ${parcel.scenario_label}`;

  const stac = satelliteData?.sentinel2_metadata;
  const stacLabel =
    stac?.stac_status === "available"
      ? `${stac.platform ?? "Sentinel-2"}${
          stac.latest_cloud_cover_pct !== null
            ? ` · ${stac.latest_cloud_cover_pct.toFixed(2)}% Cloud`
            : ""
        }`
      : null;

  const hasRenderableImagery = Boolean(beforeImageUrl && afterImageUrl);

  return (
    <div className="space-y-3">
      {/* Live Satellite & View Mode Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              showSatelliteImages
                ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                : "border-[#E2E8F0] bg-white text-slate-700"
            }`}
          >
            <Satellite className="h-3.5 w-3.5" />
            <span>
              {showSatelliteImages
                ? "Live Satellite · Esri Wayback"
                : hasBundledSample
                  ? "Curated Sample"
                  : isCheckingStatus
                    ? "Checking Cache..."
                    : "No Cached Imagery"}
            </span>
          </span>

          {showSatelliteImages && stacLabel && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-mono text-xs font-medium text-indigo-800">
              <Orbit className="h-3.5 w-3.5 text-indigo-600" />
              <span>{stacLabel}</span>
            </span>
          )}

          {hasBundledSample && satelliteData && (
            <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setUsingSatellite(false);
                  onSatelliteModeChange?.(false);
                }}
                className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                  !usingSatellite
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Sample
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsingSatellite(true);
                  onSatelliteModeChange?.(true);
                }}
                className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                  usingSatellite
                    ? "bg-[#059669] text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Satellite
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDateControls((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <span>Change Dates</span>
          </button>

          <button
            type="button"
            disabled={isFetchingSatellite}
            onClick={() => void handleFetchLiveSatellite()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-60"
          >
            {isFetchingSatellite ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Stitching Tiles...</span>
              </>
            ) : (
              <>
                <Satellite className="h-3.5 w-3.5" />
                <span>Fetch Live Satellite</span>
              </>
            )}
          </button>

          {hasRenderableImagery && (
            <div
              role="group"
              aria-label="Imagery comparison view mode"
              className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-0.5"
            >
              <button
                type="button"
                onClick={() => setViewMode("swipe")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  viewMode === "swipe"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Swipe Slider</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("side_by_side")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  viewMode === "side_by_side"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                <span>Side-by-Side</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Vintage Date Selectors */}
      {showDateControls && vintages.length > 0 && (
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="before-vintage-select"
              className="block text-xs font-semibold text-slate-700"
            >
              Before Vintage (Baseline)
            </label>
            <select
              id="before-vintage-select"
              value={beforeReleaseId}
              onChange={(e) => setBeforeReleaseId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
            >
              {vintages.map((v) => (
                <option key={`before-${v.release_id}`} value={v.release_id}>
                  {v.label} (id:{v.release_id})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="after-vintage-select"
              className="block text-xs font-semibold text-slate-700"
            >
              After Vintage (Latest)
            </label>
            <select
              id="after-vintage-select"
              value={afterReleaseId}
              onChange={(e) => setAfterReleaseId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
            >
              {vintages.map((v) => (
                <option key={`after-${v.release_id}`} value={v.release_id}>
                  {v.label} (id:{v.release_id})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {satelliteError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-[#E11D48]">
          {satelliteError}
        </div>
      )}

      {/* Main Comparator Viewport */}
      {!hasRenderableImagery ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] p-7 text-center">
          <Satellite className="mx-auto h-8 w-8 text-[#059669]" />
          <h3 className="mt-3 text-sm font-bold text-slate-900">
            Fetch Real Historical Satellite Imagery for {parcel.parcel_code}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Pull high-resolution Before/After imagery from Esri World Imagery Wayback &amp; Sentinel-2 L2A metadata, or upload your own aerial captures.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={isFetchingSatellite}
              onClick={() => void handleFetchLiveSatellite()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {isFetchingSatellite ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Fetching Satellite Tiles...</span>
                </>
              ) : (
                <>
                  <Satellite className="h-3.5 w-3.5" />
                  <span>Fetch Live Satellite Imagery</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50"
            >
              <Upload className="h-3.5 w-3.5 text-slate-600" />
              <span>Upload Custom Imagery</span>
            </button>
          </div>
        </div>
      ) : viewMode === "swipe" ? (
        <div className="space-y-2">
          <div
            ref={sliderRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative aspect-[16/10] w-full cursor-ew-resize select-none overflow-hidden rounded-xl border border-[#E2E8F0] bg-slate-950 touch-none"
          >
            {/* Base Layer: After (Latest) */}
            <img
              src={afterImageUrl}
              alt={`${parcel.parcel_code} after capture`}
              draggable={false}
              className="h-full w-full select-none object-cover"
            />

            {/* Top Clipped Layer: Before (Baseline) */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
            >
              <img
                src={beforeImageUrl}
                alt={`${parcel.parcel_code} before baseline`}
                draggable={false}
                className="h-full w-full select-none object-cover"
              />
            </div>

            {/* Corner Floating Labels */}
            <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-md border border-slate-700/80 bg-[#0F172A]/85 px-2.5 py-1 font-mono text-xs font-semibold text-white backdrop-blur-xs">
              {beforePillLabel}
            </div>
            <div className="pointer-events-none absolute right-3 top-3 z-20 rounded-md border border-slate-700/80 bg-[#0F172A]/85 px-2.5 py-1 font-mono text-xs font-semibold text-amber-300 backdrop-blur-xs">
              {afterPillLabel}
            </div>

            {/* Emerald Vertical Curtain Divider & Drag Handle */}
            <div
              className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-[#059669] shadow-[0_0_12px_rgba(5,150,105,0.85)]"
              style={{ left: `${position}%` }}
            >
              <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#059669] text-white shadow-lg">
                <ChevronsLeftRight className="h-4 w-4" />
              </div>
            </div>

            {/* Accessible Range Overlay for Keyboard Arrow Control */}
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(position)}
              aria-label="Compare Before and After satellite imagery"
              onChange={(e) => setPosition(Number(e.target.value))}
              className="sr-only"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600">
            <span>
              Drag the emerald curtain left or right to inspect physical land-use change.
            </span>
            <span className="font-mono font-medium text-slate-700">
              Split: {Math.round(position)}% Before / {Math.round(100 - position)}% After
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-3 py-2 text-xs">
              <span className="font-semibold text-white">
                {beforePillLabel}
              </span>
              <span className="font-mono text-slate-300">
                {showSatelliteImages
                  ? `${satelliteData.image_width}×${satelliteData.image_height} PNG`
                  : "800×600 PNG"}
              </span>
            </div>
            <div className="relative aspect-[4/3] w-full bg-slate-900">
              <img
                src={beforeImageUrl}
                alt={`${parcel.parcel_code} baseline aerial imagery`}
                className="h-full w-full object-cover"
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-3 py-2 text-xs">
              <span className="font-semibold text-white">
                {afterPillLabel}
              </span>
              <span className="font-mono text-amber-300">
                {showSatelliteImages
                  ? `Zoom ${satelliteData.zoom_level}`
                  : parcel.scenario_label}
              </span>
            </div>
            <div className="relative aspect-[4/3] w-full bg-slate-900">
              <img
                src={afterImageUrl}
                alt={`${parcel.parcel_code} latest aerial capture`}
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
