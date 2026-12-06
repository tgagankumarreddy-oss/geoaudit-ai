import type {
  AuditHistoryResponse,
  AuditRunRequest,
  AuditRunResponse,
  AuditStreamEvent,
  AuditVerifyResponse,
  CopilotAskResponse,
  HealthResponse,
  InsightsSummaryResponse,
  OfficerReviewState,
  OfficerReviewUpdateRequest,
  ParcelCreateRequest,
  ParcelDeleteResponse,
  ParcelDetailResponse,
  ParcelSummary,
  PatrolRunRequest,
  PatrolRunResponse,
  PatrolSummaryResponse,
  SatelliteFetchRequest,
  SatelliteFetchResponse,
  SatelliteStatusResponse,
  WaybackVintage,
  WebhookTestRequest,
  WebhookTestResponse,
} from "@/types/audit";

const API_BASE_URL =
  (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000")
    .trim()
    .replace(/\/+$/, "");

const DEFAULT_TIMEOUT_MS = 25000;
const SATELLITE_TIMEOUT_MS = 45000;
const AUDIT_TIMEOUT_MS = 150000;

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(`API Error ${status}: ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiFetch<T>(
  path: string,
  options?: ApiFetchOptions
): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...init } =
    options ?? {};
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
      cache: "no-store",
    });

    if (!response.ok) {
      let detail = response.statusText || "Request failed";
      try {
        const body = (await response.json()) as { detail?: string };
        if (body?.detail) {
          detail = body.detail;
        }
      } catch {
        // Fall back to statusText when response body is not JSON.
      }
      throw new ApiError(response.status, detail);
    }

    return (await response.json()) as T;
  } catch (err) {
    if (timedOut) {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function fetchHealth(options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/health", {
    method: "GET",
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function fetchParcels(options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<ParcelSummary[]> {
  return apiFetch<ParcelSummary[]>("/api/parcels", {
    method: "GET",
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function fetchParcelDetail(
  parcelId: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<ParcelDetailResponse> {
  return apiFetch<ParcelDetailResponse>(
    `/api/parcels/${encodeURIComponent(parcelId)}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function createParcel(
  payload: ParcelCreateRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<ParcelDetailResponse> {
  return apiFetch<ParcelDetailResponse>("/api/parcels", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function deleteParcel(
  parcelCode: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<ParcelDeleteResponse> {
  return apiFetch<ParcelDeleteResponse>(
    `/api/parcels/${encodeURIComponent(parcelCode)}`,
    {
      method: "DELETE",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function fetchSatelliteVintages(options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<WaybackVintage[]> {
  return apiFetch<WaybackVintage[]>("/api/satellite/vintages", {
    method: "GET",
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function fetchSatelliteStatus(
  parcelCode: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<SatelliteStatusResponse> {
  return apiFetch<SatelliteStatusResponse>(
    `/api/satellite/status/${encodeURIComponent(parcelCode)}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function fetchParcelSatelliteImagery(
  parcelCode: string,
  payload?: SatelliteFetchRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<SatelliteFetchResponse> {
  return apiFetch<SatelliteFetchResponse>(
    `/api/satellite/fetch/${encodeURIComponent(parcelCode)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload ?? {}),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? SATELLITE_TIMEOUT_MS,
    }
  );
}

export async function runPatrolSweep(
  payload: PatrolRunRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<PatrolRunResponse> {
  return apiFetch<PatrolRunResponse>("/api/patrol/run", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function fetchPatrolRuns(
  limit = 5,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<PatrolRunResponse[]> {
  return apiFetch<PatrolRunResponse[]>(
    `/api/patrol/runs?limit=${encodeURIComponent(String(limit))}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function fetchPatrolSummary(options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<PatrolSummaryResponse> {
  return apiFetch<PatrolSummaryResponse>("/api/patrol/summary", {
    method: "GET",
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function testPatrolWebhook(
  payload: WebhookTestRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<WebhookTestResponse> {
  return apiFetch<WebhookTestResponse>("/api/patrol/webhook/test", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export async function askGeoAuditCopilot(
  question: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<CopilotAskResponse> {
  return apiFetch<CopilotAskResponse>("/api/copilot/ask", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ question }),
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? 45000,
  });
}

export function getAuditDossierPdfUrl(auditId: string): string {
  const originParam =
    typeof window !== "undefined" && window.location?.origin
      ? `?frontend_origin=${encodeURIComponent(window.location.origin)}`
      : "";
  return `${API_BASE_URL}/api/audits/${encodeURIComponent(auditId)}/dossier.pdf${originParam}`;
}

export async function fetchAuditVerification(
  auditId: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<AuditVerifyResponse> {
  return apiFetch<AuditVerifyResponse>(
    `/api/audits/${encodeURIComponent(auditId)}/verify`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function updateAuditOfficerReview(
  auditId: string,
  payload: OfficerReviewUpdateRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<OfficerReviewState> {
  return apiFetch<OfficerReviewState>(
    `/api/audits/${encodeURIComponent(auditId)}/review`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function fetchInsightsSummary(options?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<InsightsSummaryResponse> {
  return apiFetch<InsightsSummaryResponse>("/api/insights/summary", {
    method: "GET",
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
}

export function getAssetUrl(path: string): string {
  if (!path) {
    return "";
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function runParcelAudit(
  payload: AuditRunRequest,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<AuditRunResponse> {
  return apiFetch<AuditRunResponse>("/api/audits/run", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? AUDIT_TIMEOUT_MS,
  });
}

export async function runParcelAuditStream(
  payload: AuditRunRequest,
  handlers: {
    onEvent: (event: AuditStreamEvent) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<AuditRunResponse> {
  const { onEvent, signal: externalSignal, timeoutMs = AUDIT_TIMEOUT_MS } = handlers;
  const url = `${API_BASE_URL}/api/audits/stream`;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      let detail = response.statusText || "Streaming audit request failed";
      try {
        const body = (await response.json()) as { detail?: string };
        if (body?.detail) {
          detail = body.detail;
        }
      } catch {
        // Ignore non-JSON error payloads.
      }
      throw new ApiError(response.status, detail);
    }

    if (!response.body) {
      throw new Error("ReadableStream is unavailable on SSE response.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let completedAudit: AuditRunResponse | null = null;

    const processFrame = (frame: string) => {
      const dataLines = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart());

      if (dataLines.length === 0) {
        return;
      }

      const rawJson = dataLines.join("\n").trim();
      if (!rawJson) {
        return;
      }

      const parsed = JSON.parse(rawJson) as AuditStreamEvent;
      onEvent(parsed);

      if (parsed.event === "audit_error") {
        throw new ApiError(parsed.status_code || 500, parsed.detail);
      }
      if (parsed.event === "audit_completed") {
        completedAudit = parsed.audit;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          if (frame.trim()) {
            processFrame(frame);
          }
        }
      }
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          processFrame(buffer);
        }
        break;
      }
    }

    if (!completedAudit) {
      throw new Error("Audit stream ended before audit_completed was received.");
    }

    return completedAudit;
  } catch (err) {
    if (timedOut) {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function runUploadAudit(
  params: {
    parcelCode?: string;
    parcelId?: string;
    beforeFile: File;
    afterFile: File;
  },
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<AuditRunResponse> {
  const formData = new FormData();
  formData.append("before_image", params.beforeFile);
  formData.append("after_image", params.afterFile);
  if (params.parcelCode) {
    formData.append("parcel_code", params.parcelCode);
  }
  if (params.parcelId) {
    formData.append("parcel_id", params.parcelId);
  }

  return apiFetch<AuditRunResponse>("/api/audits/run-upload", {
    method: "POST",
    body: formData,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? AUDIT_TIMEOUT_MS,
  });
}

export async function fetchAuditHistory(options?: {
  limit?: number;
  parcelCode?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<AuditHistoryResponse> {
  const params = new URLSearchParams();
  if (options?.limit !== undefined) {
    params.set("limit", String(options.limit));
  }
  if (options?.parcelCode) {
    params.set("parcel_code", options.parcelCode);
  }
  const qs = params.toString();
  return apiFetch<AuditHistoryResponse>(
    `/api/audits${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}

export async function fetchAuditDetail(
  auditId: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<AuditRunResponse> {
  return apiFetch<AuditRunResponse>(
    `/api/audits/${encodeURIComponent(auditId)}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  );
}
