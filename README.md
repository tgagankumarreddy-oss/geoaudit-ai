# GeoAudit AI v2 — Autonomous Neuro-Symbolic Geospatial Compliance & Satellite Patrol SaaS

> **Turn raw Before/After satellite imagery into deterministic, legally defensible PostGIS spatial proofs, tamper-evident QR PDF dossiers, and autonomous FinOps patrol triage.**

---

## Live Deployment & Demo Links

| Resource | URL |
| :--- | :--- |
| **Live Demo URL (Vercel)** | `[https://geoaudit-ai-eight.vercel.app](https://geoaudit-ai-eight.vercel.app)` |
| **Live API Health URL (Render)** | `[https://geoaudit-ai-api.onrender.com/api/health](https://geoaudit-ai-api.onrender.com/api/health)` |
| **3-Minute Demo Video URL** | `https://<your-demo-video-link>` *(update after recording)* |

---

## The Problem & Neuro-Symbolic Architecture

General-purpose Vision Language Models can spot visual changes in satellite photos, but they **cannot** compute legally binding geodesic square-meter overlap against cadastral polygon boundaries, avoid overlapping-box double counting, or guarantee zero-hallucination statutory citations on their own.

GeoAudit AI v2 solves this with a strict **3-Agent Neuro-Symbolic Pipeline** streamed live over **Server-Sent Events (SSE, ~20s typical interactive flow)**:

```mermaid
flowchart LR
    S["Historical / Uploaded Imagery<br/>(Esri Wayback + Sentinel-2 STAC / Upload)"] --> A1["Agent 1: Gemini Vision Detector<br/>(thinking_level=high)<br/>Multi-Object BBoxes & Evidence"]
    A1 -->|"Normalized [x_min,y_min,x_max,y_max]<br/>detections[]"| A2["Agent 2: Neon PostGIS 3.6 Verifier<br/>(Zero LLM · EPSG:4326)<br/>ST_Union + ST_Intersects + ST_Area(::geography)"]
    A2 -->|"Deduplicated overlap m² &<br/>boundary clearance m"| G["Deterministic Decision Guardrail<br/>Locks verdict & rule category from PostGIS"]
    DB[("Neon PostgreSQL + PostGIS 3.6<br/>parcels, zoning_rules, audit_logs, patrol_runs")] <--> A2
    DB -->|"Retrieved statutory rules"| A3["Agent 3: Grounded Compliance Orchestrator<br/>(thinking_level=low)<br/>Statutory Notice / Relief Dispatch"]
    G --> A3
    A3 -->|"SSE (~20s) + Cryptographic SHA-256"| UI["3-Mode Command Center (Inspect · Patrol · Insights)<br/>Leaflet Map · PDF + QR /verify Portal · Ctrl+K Copilot"]
```

1. **Agent 1 (Gemini Vision):** Inspects Before/After orthophotos (`thinking_level="high"`), filters harmless lighting/cloud-shadow shifts, and outputs multi-object normalized bounding boxes (`detections[]`) with change labels and confidence scores.
2. **Agent 2 (Neon PostGIS 3.6 — Zero LLM):** Projects every visual detection into `WGS84 SRID=4326`, merges multi-object polygons via deterministic **`ST_Union`** to eliminate overlap double-counting, and computes exact geodesic `ST_Intersects`, `ST_Area(::geography)`, and `ST_Distance(::geography)`.
3. **Agent 3 (Grounded Statutory Compliance):** Retrieves matching statutes from Neon `zoning_rules`, deterministically locks the decision (`issue_enforcement_notice`, `dispatch_disaster_relief`, `cleared_outside_boundary`, or `no_action_required`) to PostGIS geometry truth, strips any ungrounded rule codes, and persists the full record + `detected_geom` to Neon.

---

## Complete v2 Feature Matrix

- **3-Mode Command Center (`Inspect · Patrol · Insights`) + 60-Second Interactive `Demo Tour`:** Calm executive UI with one-click **`Demo Tour`** guided walkthrough (`ArrowLeft` / `ArrowRight` / `Escape`) directly driving live scenarios across all workspace modes.
- **Multi-Object `ST_Union` Deduplication:** Eliminates overlapping bounding-box double-counting deterministically in PostGIS (for example, `RF-02` merged raw box areas from `33,376 m²` down to exact deduplicated **`24,797.70 m²`**).
- **Global Draw-Any-Zone & `.geojson` Import:** Draw custom protected polygons directly on the Leaflet map or import `.geojson` boundaries persisted to Neon PostGIS alongside **8 seeded India + Global zones** (`LB-01`, `RF-02`, `FP-03`, `MH-04`, `CW-05`, `AM-06`, `NL-07`, `GB-08`).
- **Real Historical Satellite Engine:** Live **Esri World Imagery Wayback** tile stitching + **Microsoft Planetary Computer Sentinel-2 L2A STAC** telemetry + draggable Before/After swipe curtain slider & temporal encroachment trend chart.
- **Autonomous Patrol & FinOps Pixel-Diff Pre-Filter:** One-click fleet sweeps (`dry_run` or `live_ai`) rank **`CRITICAL`** risks at the top while assigning **`ZERO_COST_SKIP`** to unchanged baselines (e.g., `CW-05` at **`0.48%`** pixel delta), saving Gemini API calls and dispatching outbound **Discord / Slack / JSON webhook alerts**.
- **`Ctrl+K` "Ask GeoAudit" Grounded Spatial Copilot:** Spotlight-style command palette answering natural-language queries strictly grounded in live Neon `parcels`, `audit_logs`, and `patrol_runs` (zero hallucinated IDs) with one-click map fly-to.
- **Tamper-Evident Official PDF Dossier + Public `/verify/[audit_id]` Portal:** Generates downloadable 2-page enforcement/relief PDFs with deterministic **64-char SHA-256 integrity hashes** and an embedded **QR code** linking straight to `/verify/[audit_id]`.
- **Neon-Persisted Officer Review Checklists & Insights Telemetry:** Actionable statutory dispatch checklists (`PATCH /api/audits/{audit_id}/review`) and live reliability/FinOps metrics (`GET /api/insights/summary`).

---

## Verified End-to-End Benchmark Table (Phase 23 Suite)

Verified live against Neon PostGIS 3.6 via `backend/scripts/verify_all_scenarios.py` (**6/6 showcase audits persisted, 100.0% PostGIS grounded**):

| Parcel Code | Zone & Scenario | Decision | Verified Overlap (`m²`) | Boundary Proof / Pre-Filter | Cited Statute | Audit ID |
| :--- | :--- | :--- | ---: | :--- | :--- | :--- |
| **`LB-01`** | Hussain Sagar Lakebed Buffer (Illegal Construction) | `issue_enforcement_notice` | **8,298.04** | PostGIS `ST_Intersection` inside buffer | `WALTA-LB-104` | `a36cd8d0-36ff-441f-a6ce-9cb48a5773ae` |
| **`RF-02`** | Nallamala Forest Corridor (Multi-Object Clearing) | `issue_enforcement_notice` | **24,797.70** | `ST_Union` deduplicated (`33,376 m²` → `24,797.70 m²`) | `FCA-RF-208` | `5b646354-8679-4f84-898b-f871b0ba0a95` |
| **`FP-03`** | Godavari Floodplain Zone (Inundation Disaster) | `dispatch_disaster_relief` | **36,195.69** | Flood impact intersecting protected zone | `NDMA-FP-305` | `106e2f86-b0ab-421e-9b07-0dd6958acd9c` |
| **`MH-04`** | Charminar Heritage Buffer (Boundary Edge Proof) | `cleared_outside_boundary` | **0.00** | Cleared outside wall (**25.37 m** clearance) | `HMDA-MH-412` | `cb0569f5-6223-4b28-a3ca-e1ab5b68b801` |
| **`CW-05`** | Pulicat Coastal Wetland (Clean Control Baseline) | `no_action_required` | **0.00** | FinOps `ZERO_COST_SKIP` (**0.48%** delta) | `CRZ-CW-501` | `0089defd-a8ae-4013-9646-32e6cfae30e1` |
| **`AM-06`** | Amazon Tapajos Basin (`live_sse:satellite` Esri Tiles) | `no_action_required` | **0.00** | Live Wayback historical satellite verified | `FCA-RF-208` | `466a3aca-09ce-43cd-bef9-2a1325b7d4ab` |

**Cumulative Verified Neon Telemetry (`GET /api/insights/summary`):**
- **Monitored Parcels:** `8` (5 India + 3 Global presets `AM-06`, `NL-07`, `GB-08`)
- **PostGIS Grounding Rate:** **`100.0%`** across all `6` persisted showcase audits (`69,291.43 m²` total verified overlap)
- **FinOps Savings (Patrol):** Pixel-diff pre-filter active (`zero_cost_skips` persisted in `patrol_runs`)

---

## Tech Stack

- **AI & Reasoning:** Google GenAI SDK (`google-genai`), Gemini Vision & Reasoning (`GEMINI_MODEL`), Pydantic v2 Structured Outputs, async retry/backoff wrapper.
- **Geospatial Engine:** Neon Serverless PostgreSQL + PostGIS 3.6 (`asyncpg`, GiST spatial indexes, `WGS84 SRID=4326`, `ST_Union`, `ST_Intersects`, `ST_Area(::geography)`, `ST_Distance(::geography)`).
- **Satellite & Imagery:** Esri World Imagery Wayback REST tiles, Microsoft Planetary Computer Sentinel-2 L2A STAC API, Pillow (`ImageChops` FinOps pixel-diff).
- **Backend & PDF Dossiers:** Python 3.11+, FastAPI, Uvicorn SSE streaming, ReportLab (`QrCodeWidget` + SHA-256 integrity hashing), `httpx`.
- **Frontend Workspace:** Next.js 15 (App Router), TypeScript, Tailwind CSS v4, Leaflet (`next/dynamic` SSR-safe interactive polygon draw + overlays), Framer Motion, Lucide React.

---

## Quick Local Setup

### 1. Configure Environment Templates
```powershell
copy .env.example .env
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env.local
```
Set `GEMINI_API_KEY` and `DATABASE_URL` in `.env` / `backend/.env` (never commit real `.env` files).

### 2. Backend Setup, PostGIS Migration & Seed
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.db.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### 3. Frontend Setup & Launch
```powershell
cd frontend
npm install
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) for the Command Center and [http://localhost:8000/docs](http://localhost:8000/docs) for OpenAPI docs.

### 4. Run the Full v2 End-to-End Verification Suite
```powershell
backend\.venv\Scripts\python.exe backend\scripts\verify_all_scenarios.py
```
Uses `--skip-existing` by default so persisted Neon audits are hydrated with zero unnecessary Gemini quota burn (pass `--populate-missing` to fill missing showcase scenarios or `--force` to re-run all 6 live).

---

## Cloud Deployment Guide (Neon → Render → Vercel)

### 1. Neon Serverless Postgres + PostGIS
1. Create a Neon PostgreSQL database and copy its pooled `DATABASE_URL` (`?sslmode=require`).
2. Run `python -m app.db.seed` once against that `DATABASE_URL` (startup lifespan also idempotently ensures global presets `AM-06`/`NL-07`/`GB-08`, `patrol_runs`, and `officer_review` columns).

### 2. Render FastAPI Backend (`render.yaml`)
1. Connect your GitHub repository in Render via **New → Blueprint** (`render.yaml` configures `rootDir: backend`, `pip install -r requirements.txt`, `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, and `healthCheckPath: /api/health`).
2. Set environment variables in Render:
   - `GEMINI_API_KEY` *(secret)*
   - `DATABASE_URL` *(secret)*
   - `GEMINI_MODEL=gemini-4-hydrogen`
   - `FRONTEND_URL=[https://geoaudit-ai-eight.vercel.app](https://geoaudit-ai-eight.vercel.app)`
   - `CORS_ORIGINS=[https://geoaudit-ai-eight.vercel.app](https://geoaudit-ai-eight.vercel.app)`
   - `CORS_ORIGIN_REGEX=^https://.*\.vercel\.app$`

### 3. Vercel Next.js Frontend
1. Import the repository in Vercel with **Root Directory** set to `frontend`.
2. Set `NEXT_PUBLIC_API_BASE_URL=[https://geoaudit-ai-api.onrender.com](https://geoaudit-ai-api.onrender.com)` (no trailing slash).
3. Deploy — Leaflet runs cleanly client-side via `next/dynamic(..., { ssr: false })`, and all `/verify/[audit_id]` verification routes resolve dynamically against Render.