"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  Layers,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Satellite,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";

import AuditActionBar from "@/components/audit/AuditActionBar";
import AuditHistoryDrawer from "@/components/audit/AuditHistoryDrawer";
import ComplianceReportCard from "@/components/audit/ComplianceReportCard";
import CustomUploadModal from "@/components/audit/CustomUploadModal";
import TemporalGrowthChart from "@/components/audit/TemporalGrowthChart";
import AskGeoAuditModal from "@/components/copilot/AskGeoAuditModal";
import BeforeAfterSwipeViewer from "@/components/imagery/BeforeAfterSwipeViewer";
import WorkspaceHeader, {
  type WorkspaceMode,
} from "@/components/layout/WorkspaceHeader";
import GeospatialMapLoader from "@/components/map/GeospatialMapLoader";
import DrawZonePanel from "@/components/parcels/DrawZonePanel";
import ParcelSelector from "@/components/parcels/ParcelSelector";
import JudgeDemoTour from "@/components/tour/JudgeDemoTour";
import AgentExecutionTrace from "@/components/trace/AgentExecutionTrace";
import InsightsOverview from "@/components/views/InsightsOverview";
import PatrolOverview from "@/components/views/PatrolOverview";
import {
  ApiError,
  createParcel,
  deleteParcel,
  fetchAuditDetail,
  fetchAuditHistory,
  fetchHealth,
  fetchParcels,
  runParcelAuditStream,
  runUploadAudit,
} from "@/lib/api";
import type {
  AgentTraceStep,
  AuditHistoryItem,
  AuditRunResponse,
  HealthResponse,
  ParcelCreateRequest,
  ParcelSummary,
  SpatialVerificationResult,
} from "@/types/audit";

type CanvasTab = "map" | "imagery";

const HEALTH_POLL_INTERVAL_MS = 15000;
const HEALTH_REQUEST_TIMEOUT_MS = 25000;

function formatAuditErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 429) {
    return "Gemini Free Tier quota/rate limit reached — try again shortly or inspect persisted audits in Audit History.";
  }
  if (err instanceof Error) {
    if (err.message.toLowerCase().includes("timed out")) {
      return "Audit request timed out while waiting for Gemini — inspect Audit History or retry shortly.";
    }
    return err.message;
  }
  return "Failed to execute 3-agent audit pipeline.";
}

export default function GeoAuditCommandWorkspace() {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("inspect");
  const [leftPanelOpen, setLeftPanelOpen] = useState<boolean>(true);
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(true);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendReachable, setBackendReachable] = useState<boolean | null>(
    null
  );
  const [healthError, setHealthError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<CanvasTab>("map");

  const [parcels, setParcels] = useState<ParcelSummary[]>([]);
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(null);
  const [parcelsLoading, setParcelsLoading] = useState<boolean>(true);
  const [parcelsError, setParcelsError] = useState<string | null>(null);

  const [hydratedAudit, setHydratedAudit] = useState<AuditRunResponse | null>(
    null
  );
  const [totalAuditCount, setTotalAuditCount] = useState<number>(0);
  const [auditHistoryItems, setAuditHistoryItems] = useState<
    AuditHistoryItem[]
  >([]);
  const [auditedStatuses, setAuditedStatuses] = useState<
    Record<string, string>
  >({});

  const [isRunningAudit, setIsRunningAudit] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [liveActiveAgentId, setLiveActiveAgentId] = useState<
    AgentTraceStep["agent_id"] | null
  >(null);
  const [liveStageMessage, setLiveStageMessage] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<
    Partial<Record<AgentTraceStep["agent_id"], AgentTraceStep>>
  >({});
  const [liveSqlPreview, setLiveSqlPreview] = useState<string | null>(null);
  const [liveSpatialOverride, setLiveSpatialOverride] =
    useState<SpatialVerificationResult | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState<boolean>(false);
  const [copilotModalOpen, setCopilotModalOpen] = useState<boolean>(false);
  const [tourOpen, setTourOpen] = useState<boolean>(false);
  const [tourStep, setTourStep] = useState<number>(0);

  const [isDrawZoneOpen, setIsDrawZoneOpen] = useState<boolean>(false);
  const [drawnPoints, setDrawnPoints] = useState<[number, number][]>([]);
  const [importedPolygon, setImportedPolygon] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [importedFilename, setImportedFilename] = useState<string | null>(null);
  const [isSavingZone, setIsSavingZone] = useState<boolean>(false);
  const [drawZoneError, setDrawZoneError] = useState<string | null>(null);
  const [deletingParcelCode, setDeletingParcelCode] = useState<string | null>(
    null
  );
  const [zoneToast, setZoneToast] = useState<string | null>(null);
  const [useSatelliteImagery, setUseSatelliteImagery] =
    useState<boolean>(false);

  const inFlightRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);
  const skipNextAutoHydrateRef = useRef<string | null>(null);

  const loadHealth = useCallback(async () => {
    if (inFlightRef.current) {
      return;
    }

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    inFlightRef.current = true;
    if (mountedRef.current) {
      setIsRefreshing(true);
    }

    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const data = await fetchHealth({
        signal: controller.signal,
        timeoutMs: HEALTH_REQUEST_TIMEOUT_MS,
      });

      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }

      setHealth(data);
      setBackendReachable(true);
      setHealthError(null);
    } catch (err) {
      const isUnmountAbort =
        !mountedRef.current ||
        (err instanceof DOMException &&
          err.name === "AbortError" &&
          controller.signal.aborted);

      if (isUnmountAbort) {
        return;
      }

      setBackendReachable(false);
      setHealth(null);
      setHealthError(
        err instanceof Error ? err.message : "Backend health check unreachable"
      );
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      inFlightRef.current = false;

      if (mountedRef.current) {
        setIsRefreshing(false);
        timerRef.current = setTimeout(() => {
          void loadHealth();
        }, HEALTH_POLL_INTERVAL_MS);
      }
    }
  }, []);

  const refreshAuditCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const history = await fetchAuditHistory({ limit: 50, signal });
      if (!signal?.aborted && mountedRef.current) {
        setTotalAuditCount(history.total);
        setAuditHistoryItems(history.items);
        const statusMap: Record<string, string> = {};
        for (const item of history.items) {
          if (!(item.parcel_code in statusMap)) {
            statusMap[item.parcel_code] = item.status;
          }
        }
        setAuditedStatuses(statusMap);
      }
    } catch {
      // Keep previous count if transient network error occurs.
    }
  }, []);

  const loadParcels = useCallback(async (signal?: AbortSignal) => {
    setParcelsLoading(true);
    try {
      const data = await fetchParcels({
        signal,
        timeoutMs: HEALTH_REQUEST_TIMEOUT_MS,
      });
      if (!mountedRef.current || signal?.aborted) {
        return;
      }
      setParcels(data);
      setParcelsError(null);
      setSelectedParcelId((prev) => {
        if (prev && data.some((p) => p.id === prev)) {
          return prev;
        }
        const defaultLb = data.find((p) => p.parcel_code === "LB-01");
        return defaultLb?.id ?? data[0]?.id ?? null;
      });
    } catch (err) {
      if (
        !mountedRef.current ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      setParcelsError(
        err instanceof Error ? err.message : "Failed to load parcels"
      );
    } finally {
      if (mountedRef.current && !signal?.aborted) {
        setParcelsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const initController = new AbortController();

    void loadHealth();
    void loadParcels(initController.signal);
    void refreshAuditCount(initController.signal);

    return () => {
      mountedRef.current = false;
      initController.abort();
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (controllerRef.current) {
        controllerRef.current.abort();
        controllerRef.current = null;
      }
    };
  }, [loadHealth, loadParcels, refreshAuditCount]);

  // Global Ctrl+K / Cmd+K shortcut for Ask GeoAudit modal
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCopilotModalOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  // Live elapsed-seconds ticker while an audit is running
  useEffect(() => {
    if (!isRunningAudit) {
      return;
    }
    const startedAt = performance.now();
    setElapsedSeconds(0);
    const id = setInterval(() => {
      setElapsedSeconds((performance.now() - startedAt) / 1000);
    }, 100);
    return () => clearInterval(id);
  }, [isRunningAudit]);

  const selectedParcel =
    parcels.find((p) => p.id === selectedParcelId) ?? parcels[0] ?? null;

  // Read-only hydration of latest persisted audit for the selected parcel
  useEffect(() => {
    if (!selectedParcel) {
      setHydratedAudit(null);
      return;
    }

    if (skipNextAutoHydrateRef.current === selectedParcel.id) {
      skipNextAutoHydrateRef.current = null;
      return;
    }

    const controller = new AbortController();
    setHydratedAudit(null);

    const hydrateLatestAudit = async () => {
      try {
        const history = await fetchAuditHistory({
          parcelCode: selectedParcel.parcel_code,
          limit: 1,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        if (history.items.length === 0) {
          setHydratedAudit(null);
          return;
        }
        const detail = await fetchAuditDetail(history.items[0].audit_id, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setHydratedAudit(detail);
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        setHydratedAudit(null);
      }
    };

    void hydrateLatestAudit();

    return () => {
      controller.abort();
    };
  }, [selectedParcel?.id, selectedParcel?.parcel_code]);

  const clearLiveStreamState = useCallback(() => {
    setLiveActiveAgentId(null);
    setLiveStageMessage(null);
    setLiveSteps({});
    setLiveSqlPreview(null);
    setLiveSpatialOverride(null);
  }, []);

  const handleSatelliteModeChange = useCallback((usingSatellite: boolean) => {
    setUseSatelliteImagery(usingSatellite);
  }, []);

  const handleRunAutonomousAudit = async () => {
    if (!selectedParcel || isRunningAudit) {
      return;
    }
    setAuditError(null);
    clearLiveStreamState();
    setLiveActiveAgentId("agent_1_vision");
    setIsRunningAudit(true);

    try {
      const result = await runParcelAuditStream(
        {
          parcel_code: selectedParcel.parcel_code,
          imagery_source: useSatelliteImagery ? "satellite" : "auto",
        },
        {
          onEvent: (evt) => {
            if (evt.event === "stage_started") {
              setLiveActiveAgentId(evt.agent_id);
              setLiveStageMessage(evt.message);
            } else if (evt.event === "vision_completed") {
              setLiveSteps((prev) => ({
                ...prev,
                [evt.step.agent_id]: evt.step,
              }));
            } else if (evt.event === "spatial_completed") {
              setLiveSteps((prev) => ({
                ...prev,
                [evt.step.agent_id]: evt.step,
              }));
              setLiveSqlPreview(evt.sql_preview);
              setLiveSpatialOverride(evt.spatial);
            } else if (evt.event === "compliance_completed") {
              setLiveSteps((prev) => ({
                ...prev,
                [evt.step.agent_id]: evt.step,
              }));
            } else if (evt.event === "audit_completed") {
              setHydratedAudit(evt.audit);
              setLiveSpatialOverride(null);
              setLiveActiveAgentId(null);
              setLiveStageMessage(null);
              void refreshAuditCount();
            }
          },
        }
      );
      setHydratedAudit(result);
    } catch (err) {
      setAuditError(formatAuditErrorMessage(err));
      setLiveSpatialOverride(null);
      setLiveActiveAgentId(null);
      setLiveStageMessage(null);
    } finally {
      setIsRunningAudit(false);
    }
  };

  const handleRunUploadAudit = async (params: {
    parcelCode: string;
    beforeFile: File;
    afterFile: File;
  }): Promise<boolean> => {
    if (isRunningAudit) {
      return false;
    }
    setUploadError(null);
    setAuditError(null);
    clearLiveStreamState();
    setLiveActiveAgentId("agent_1_vision");
    setIsRunningAudit(true);

    try {
      const result = await runUploadAudit(params);
      setHydratedAudit(result);
      void refreshAuditCount();
      return true;
    } catch (err) {
      const msg = formatAuditErrorMessage(err);
      setUploadError(msg);
      return false;
    } finally {
      setIsRunningAudit(false);
      setLiveActiveAgentId(null);
    }
  };

  const handleHydrateFromHistory = (audit: AuditRunResponse) => {
    setAuditError(null);
    clearLiveStreamState();
    skipNextAutoHydrateRef.current = audit.parcel_id;
    setSelectedParcelId(audit.parcel_id);
    setHydratedAudit(audit);
    setWorkspaceMode("inspect");
  };

  const handleInspectFromView = async (
    parcelIdOrCode: string,
    auditId?: string
  ) => {
    setAuditError(null);
    clearLiveStreamState();
    setWorkspaceMode("inspect");
    const matchedParcel = parcels.find(
      (p) => p.id === parcelIdOrCode || p.parcel_code === parcelIdOrCode
    );
    const resolvedParcelId = matchedParcel?.id ?? parcelIdOrCode;

    if (!auditId) {
      setSelectedParcelId(resolvedParcelId);
      return;
    }
    try {
      const detail = await fetchAuditDetail(auditId);
      skipNextAutoHydrateRef.current = detail.parcel_id;
      setSelectedParcelId(detail.parcel_id);
      setHydratedAudit(detail);
    } catch {
      setSelectedParcelId(resolvedParcelId);
    }
  };

  const handleOpenDrawZone = () => {
    setWorkspaceMode("inspect");
    setActiveTab("map");
    setDrawZoneError(null);
    setDrawnPoints([]);
    setImportedPolygon(null);
    setImportedFilename(null);
    setIsDrawZoneOpen(true);
  };

  const handleCloseDrawZone = () => {
    setIsDrawZoneOpen(false);
    setDrawnPoints([]);
    setImportedPolygon(null);
    setImportedFilename(null);
    setDrawZoneError(null);
  };

  const handleSaveZone = async (payload: ParcelCreateRequest) => {
    setDrawZoneError(null);
    setIsSavingZone(true);
    try {
      const created = await createParcel(payload);
      await loadParcels();
      clearLiveStreamState();
      setHydratedAudit(null);
      setSelectedParcelId(created.parcel.id);
      handleCloseDrawZone();
      setZoneToast(
        `Saved ${created.parcel.parcel_code} (${created.parcel.name}) — ${Math.round(
          created.parcel.area_sq_meters
        ).toLocaleString("en-US")} m² in Neon PostGIS.`
      );
    } catch (err) {
      setDrawZoneError(
        err instanceof Error ? err.message : "Failed to save custom zone."
      );
    } finally {
      setIsSavingZone(false);
    }
  };

  const handleDeleteCustomParcel = async (parcelCode: string) => {
    if (deletingParcelCode) {
      return;
    }
    setDeletingParcelCode(parcelCode);
    try {
      const deletedTarget = parcels.find((p) => p.parcel_code === parcelCode);
      await deleteParcel(parcelCode);
      const refreshed = await fetchParcels();
      setParcels(refreshed);
      if (deletedTarget && selectedParcelId === deletedTarget.id) {
        const fallback =
          refreshed.find((p) => p.parcel_code === "LB-01") ?? refreshed[0];
        setSelectedParcelId(fallback?.id ?? null);
        setHydratedAudit(null);
      }
      setZoneToast(`Deleted custom zone ${parcelCode}.`);
      void refreshAuditCount();
    } catch (err) {
      setAuditError(
        err instanceof Error ? err.message : `Failed to delete ${parcelCode}.`
      );
    } finally {
      setDeletingParcelCode(null);
    }
  };

  const handleTourStepChange = useCallback(
    (nextStep: number) => {
      const clamped = Math.max(0, Math.min(4, nextStep));
      setTourStep(clamped);

      const selectByCode = (code: string) => {
        const target = parcels.find((p) => p.parcel_code === code);
        if (target) {
          setAuditError(null);
          clearLiveStreamState();
          setSelectedParcelId(target.id);
        }
      };

      if (clamped === 0) {
        setWorkspaceMode("inspect");
        setActiveTab("map");
        selectByCode("LB-01");
      } else if (clamped === 1) {
        setWorkspaceMode("inspect");
        setActiveTab("map");
        selectByCode("RF-02");
      } else if (clamped === 2) {
        setWorkspaceMode("inspect");
        setActiveTab("imagery");
        selectByCode("AM-06");
      } else if (clamped === 3) {
        setWorkspaceMode("patrol");
      } else if (clamped === 4) {
        setWorkspaceMode("insights");
      }
    },
    [parcels, clearLiveStreamState]
  );

  const handleStartTour = () => {
    setTourOpen(true);
    handleTourStepChange(0);
  };

  const agent1Level = health?.agent1_thinking_level ?? "high";
  const agent3Level = health?.agent3_thinking_level ?? "low";

  const postgresStatusLabel =
    backendReachable !== true || !health
      ? backendReachable === false
        ? "Offline"
        : "Checking"
      : health.database_status === "connected"
        ? "Connected"
        : health.database_status === "not_configured"
          ? "Not Configured"
          : "Error";

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-[#F8FAFC] text-slate-900">
      {/* Unified 3-Zone Command Header */}
      <WorkspaceHeader
        workspaceMode={workspaceMode}
        onChangeMode={setWorkspaceMode}
        totalAuditCount={totalAuditCount}
        onOpenHistory={() => setHistoryDrawerOpen(true)}
        onOpenCopilot={() => setCopilotModalOpen(true)}
        onStartTour={handleStartTour}
        health={health}
        backendReachable={backendReachable}
        healthError={healthError}
        isRefreshingHealth={isRefreshing}
        onRefreshHealth={() => void loadHealth()}
      />

      {/* Mode-Driven Workspace */}
      <main className="mx-auto w-full max-w-[1760px] flex-1 p-4 lg:p-5">
        {workspaceMode === "patrol" ? (
          <PatrolOverview
            parcels={parcels}
            auditHistoryItems={auditHistoryItems}
            onInspectParcel={(parcelId, auditId) =>
              void handleInspectFromView(parcelId, auditId)
            }
          />
        ) : workspaceMode === "insights" ? (
          <InsightsOverview
            parcels={parcels}
            auditHistoryItems={auditHistoryItems}
            health={health}
            onInspectAudit={(parcelId, auditId) =>
              void handleInspectFromView(parcelId, auditId)
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {/* Collapsible Panel Toggle Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 shadow-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLeftPanelOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
                >
                  {leftPanelOpen ? (
                    <PanelLeftClose className="h-3.5 w-3.5 text-slate-600" />
                  ) : (
                    <PanelLeftOpen className="h-3.5 w-3.5 text-[#059669]" />
                  )}
                  <span>Parcels</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-xs text-slate-600">
                    {parcels.length}
                  </span>
                </button>
              </div>

              <div className="hidden items-center gap-2 text-xs text-slate-600 sm:flex">
                <span className="font-mono font-semibold text-slate-800">
                  {selectedParcel ? selectedParcel.parcel_code : "No Parcel"}
                </span>
                {selectedParcel && (
                  <>
                    <span className="text-slate-400">&bull;</span>
                    <span className="font-medium text-slate-700">
                      {selectedParcel.name}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                {zoneToast && (
                  <div className="hidden items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-[#059669] xl:flex">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{zoneToast}</span>
                    <button
                      type="button"
                      onClick={() => setZoneToast(null)}
                      aria-label="Dismiss notification"
                      className="rounded p-0.5 hover:bg-emerald-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setRightPanelOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
                >
                  {isRunningAudit && (
                    <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
                  )}
                  <span>Agent Trace</span>
                  {rightPanelOpen ? (
                    <PanelRightClose className="h-3.5 w-3.5 text-slate-600" />
                  ) : (
                    <PanelRightOpen className="h-3.5 w-3.5 text-[#059669]" />
                  )}
                </button>
              </div>
            </div>

            {/* Map-First Inspect Workspace with Collapsible Side Panels */}
            <div className="flex flex-col items-start gap-4 lg:flex-row">
              {/* Left Sidebar: Live PostGIS Parcel & Imagery Selector */}
              <AnimatePresence initial={false}>
                {leftPanelOpen && (
                  <motion.aside
                    key="inspect-left-panel"
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.2 }}
                    className="flex w-full shrink-0 flex-col rounded-xl border border-[#E2E8F0] bg-white shadow-xs lg:w-[272px]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4 text-slate-600" />
                        <h2 className="text-[13px] font-semibold uppercase tracking-wider text-slate-700">
                          Parcels
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={handleOpenDrawZone}
                        className="inline-flex items-center gap-1 rounded-md bg-[#059669] px-2.5 py-1 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Draw Zone</span>
                      </button>
                    </div>

                    <div className="flex flex-1 flex-col justify-between gap-4 p-3.5">
                      <ParcelSelector
                        parcels={parcels}
                        selectedParcelId={selectedParcel?.id ?? null}
                        auditedStatuses={auditedStatuses}
                        onSelectParcel={(parcel) => {
                          setAuditError(null);
                          clearLiveStreamState();
                          setSelectedParcelId(parcel.id);
                        }}
                        onDeleteParcel={(code) => void handleDeleteCustomParcel(code)}
                        deletingCode={deletingParcelCode}
                        isLoading={parcelsLoading}
                        error={parcelsError}
                        onRetry={() => void loadParcels()}
                      />

                      <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600">CRS Standard</span>
                          <span className="font-mono font-medium text-slate-800">
                            EPSG:4326
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600">Neon PostGIS</span>
                          <span className="font-mono font-medium text-slate-800">
                            {postgresStatusLabel}
                          </span>
                        </div>
                      </div>
                    </div>
                  </motion.aside>
                )}
              </AnimatePresence>

              {/* Center Viewport: Generous Map-First Canvas + Action Bar + Compliance Notice */}
              <div className="flex min-w-0 w-full flex-1 flex-col gap-4">
                <motion.section
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22 }}
                  className="flex flex-col overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xs"
                >
                  {/* Split Header with Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <MapIcon className="h-4 w-4 text-slate-600" />
                      <h1 className="text-[13px] font-semibold uppercase tracking-wider text-slate-700">
                        Geospatial Inspection Canvas
                      </h1>
                    </div>

                    <div
                      role="tablist"
                      aria-label="Geospatial viewport modes"
                      className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "map"}
                        onClick={() => setActiveTab("map")}
                        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === "map"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <MapIcon className="h-3.5 w-3.5" />
                        <span>Map Overlay</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "imagery"}
                        onClick={() => setActiveTab("imagery")}
                        className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === "imagery"
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>Before / After Imagery</span>
                      </button>
                    </div>
                  </div>

                  {/* Live Audit Action Bar */}
                  <AuditActionBar
                    selectedParcel={selectedParcel}
                    isRunning={isRunningAudit}
                    elapsedSeconds={elapsedSeconds}
                    errorBanner={auditError}
                    onDismissError={() => setAuditError(null)}
                    onRunAudit={() => void handleRunAutonomousAudit()}
                    onOpenUpload={() => {
                      setUploadError(null);
                      setUploadModalOpen(true);
                    }}
                  />

                  {/* Canvas Body */}
                  {activeTab === "map" && selectedParcel ? (
                    <div className="flex flex-1 flex-col">
                      <GeospatialMapLoader
                        parcel={selectedParcel}
                        activeAudit={hydratedAudit}
                        liveSpatialOverride={liveSpatialOverride}
                        layoutSignal={`${leftPanelOpen}-${rightPanelOpen}-${activeTab}-${workspaceMode}-${isDrawZoneOpen}`}
                        isDrawingMode={isDrawZoneOpen}
                        drawnPoints={drawnPoints}
                        importedPolygonPreview={importedPolygon}
                        onAddDrawPoint={(latlng) =>
                          setDrawnPoints((prev) => [...prev, latlng])
                        }
                        onUndoDrawPoint={() =>
                          setDrawnPoints((prev) => prev.slice(0, -1))
                        }
                        onClearDrawPoints={() => setDrawnPoints([])}
                        onCancelDrawMode={handleCloseDrawZone}
                      />
                      <DrawZonePanel
                        isOpen={isDrawZoneOpen}
                        drawnPoints={drawnPoints}
                        importedPolygon={importedPolygon}
                        importedFilename={importedFilename}
                        isSaving={isSavingZone}
                        errorMessage={drawZoneError}
                        onImportPolygon={(poly, fname) => {
                          setImportedPolygon(poly);
                          setImportedFilename(fname);
                        }}
                        onSaveZone={handleSaveZone}
                        onClose={handleCloseDrawZone}
                      />
                    </div>
                  ) : activeTab === "imagery" && selectedParcel ? (
                    <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
                      {/* Selected Parcel Summary Header */}
                      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900">
                              {selectedParcel.parcel_code}
                            </span>
                            <h2 className="text-sm font-semibold text-slate-900">
                              {selectedParcel.name}
                            </h2>
                          </div>
                          <p className="text-[13px] leading-relaxed text-slate-600">
                            {selectedParcel.description}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1 text-right font-mono text-xs">
                          <span className="font-semibold text-slate-800">
                            {Math.round(
                              selectedParcel.area_sq_meters
                            ).toLocaleString("en-US")}{" "}
                            m²
                          </span>
                          <span className="text-slate-500">
                            {selectedParcel.jurisdiction}
                          </span>
                        </div>
                      </div>

                      {/* Draggable Before/After Swipe Curtain & Live Satellite Fetch Controls */}
                      <BeforeAfterSwipeViewer
                        parcel={selectedParcel}
                        onSatelliteModeChange={handleSatelliteModeChange}
                        onOpenUpload={() => {
                          setUploadError(null);
                          setUploadModalOpen(true);
                        }}
                      />

                      {/* EPSG:4326 Imagery Bounding Coordinates */}
                      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-semibold uppercase tracking-wider text-slate-700">
                            EPSG:4326 Georeferenced Imagery Extent
                          </span>
                          <span className="font-mono text-slate-600">
                            SRID 4326
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
                          <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                            <span className="block text-slate-500">
                              min_lon
                            </span>
                            <span className="font-medium text-slate-900">
                              {selectedParcel.imagery_bounds.min_lon.toFixed(6)}
                            </span>
                          </div>
                          <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                            <span className="block text-slate-500">
                              min_lat
                            </span>
                            <span className="font-medium text-slate-900">
                              {selectedParcel.imagery_bounds.min_lat.toFixed(6)}
                            </span>
                          </div>
                          <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                            <span className="block text-slate-500">
                              max_lon
                            </span>
                            <span className="font-medium text-slate-900">
                              {selectedParcel.imagery_bounds.max_lon.toFixed(6)}
                            </span>
                          </div>
                          <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                            <span className="block text-slate-500">
                              max_lat
                            </span>
                            <span className="font-medium text-slate-900">
                              {selectedParcel.imagery_bounds.max_lat.toFixed(6)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="geospatial-grid relative flex min-h-[500px] flex-1 flex-col items-center justify-center p-6">
                      <div className="max-w-md rounded-xl border border-[#E2E8F0] bg-white/95 p-6 text-center shadow-xs backdrop-blur-xs">
                        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-[#059669]">
                          {activeTab === "map" ? (
                            <ShieldCheck className="h-5 w-5" />
                          ) : (
                            <Satellite className="h-5 w-5" />
                          )}
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {activeTab === "map"
                            ? "Loading PostGIS Parcel Boundaries..."
                            : "Select a Parcel to Inspect Imagery"}
                        </h3>
                        <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">
                          {activeTab === "map"
                            ? "Connecting to GeoAudit AI backend — free-tier cloud instances may take ~30s to wake on first load."
                            : "Choose a seeded parcel from the left sidebar to view baseline and latest aerial captures."}
                        </p>

                        <div className="mt-4 flex items-center justify-center gap-4 border-t border-[#E2E8F0] pt-3 text-xs">
                          <span className="flex items-center gap-1.5 text-slate-700">
                            <span className="h-2.5 w-2.5 rounded-full bg-[#059669]" />
                            Verified Boundary
                          </span>
                          <span className="flex items-center gap-1.5 text-slate-700">
                            <span className="h-2.5 w-2.5 rounded-full bg-[#E11D48]" />
                            Detected Encroachment
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </motion.section>

                {/* Formal Statutory Compliance & Disaster-Relief Notice Card */}
                <ComplianceReportCard
                  parcel={selectedParcel}
                  activeAudit={hydratedAudit}
                />

                {/* Temporal Encroachment Growth Timeline (shown only when parcel has >= 2 audits) */}
                {selectedParcel && (
                  <TemporalGrowthChart
                    mode="parcel"
                    parcelCode={selectedParcel.parcel_code}
                    auditHistoryItems={auditHistoryItems}
                  />
                )}
              </div>

              {/* Right Drawer: Clean Animated 3-Agent Execution Trace */}
              <AnimatePresence initial={false}>
                {rightPanelOpen && (
                  <motion.aside
                    key="inspect-right-panel"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={{ duration: 0.2 }}
                    className="flex w-full shrink-0 flex-col rounded-xl border border-[#E2E8F0] bg-white shadow-xs lg:w-[312px]"
                  >
                    <AgentExecutionTrace
                      activeAudit={hydratedAudit}
                      isRunning={isRunningAudit}
                      elapsedSeconds={elapsedSeconds}
                      agent1Level={agent1Level}
                      agent3Level={agent3Level}
                      liveActiveAgentId={liveActiveAgentId}
                      liveStageMessage={liveStageMessage}
                      liveSteps={liveSteps}
                      sqlPreview={liveSqlPreview}
                    />
                  </motion.aside>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </main>

      {/* Modals & Drawers */}
      <CustomUploadModal
        isOpen={uploadModalOpen}
        parcel={selectedParcel}
        isRunning={isRunningAudit}
        errorMessage={uploadError}
        onClose={() => setUploadModalOpen(false)}
        onSubmitUpload={handleRunUploadAudit}
      />

      <AuditHistoryDrawer
        isOpen={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        onHydrateAudit={handleHydrateFromHistory}
        onTotalCountChange={setTotalAuditCount}
      />

      <AskGeoAuditModal
        isOpen={copilotModalOpen}
        onClose={() => setCopilotModalOpen(false)}
        onFlyToParcel={(parcelCode, auditId) =>
          void handleInspectFromView(parcelCode, auditId)
        }
      />

      <JudgeDemoTour
        isOpen={tourOpen}
        currentStep={tourStep}
        onStepChange={handleTourStepChange}
        onClose={() => setTourOpen(false)}
      />
    </div>
  );
}
