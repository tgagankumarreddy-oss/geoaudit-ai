# GeoAudit AI v2 — 3-Minute Hackathon Demo Script

> **Recording Target:** Live deployed Vercel Dashboard (`https://<your-vercel-app>.vercel.app`) backed by Render FastAPI + Neon PostGIS 3.6.
> **Tip:** Before hitting record, verify `GET /api/health` is warm (avoiding Render free-tier cold start) and reset zoom to `100%` at `1440×900`.

---

## 0:00–0:25 — Problem Hook, Interactive `Demo Tour` & `LB-01` Live SSE Proof

- **On Screen:** Start on the **`Inspect`** tab with `LB-01` (Hussain Sagar Lakebed Buffer) visible on the Leaflet satellite canvas. Click **`Demo Tour`** in the top header briefly to spotlight the guided 60-second judge flow, then trigger/inspect **`LB-01`** and expand the **PostGIS SQL Verification Drawer** inside the Trace panel.
- **Voiceover:**
  > *"Standard AI vision models can tell you something changed in a satellite image—but they cannot prove whether an encroachment sits inside a protected cadastral boundary by legal square meters. Meet **GeoAudit AI**: a neuro-symbolic 3-agent compliance platform. Look at `LB-01`—Hussain Sagar Lakebed. Agent 1 (Gemini Vision) spots new illegal construction, Agent 2 streams that box directly into **Neon PostGIS 3.6** to compute an exact **`8,298.04 m²`** geodesic overlap, and Agent 3 locks an enforcement notice citing statute `WALTA-LB-104` over live SSE in ~20 seconds."*

---

## 0:25–0:55 — `RF-02` Multi-Object `ST_Union` Deduplication & `MH-04` Edge Clearance

- **On Screen:**
  1. Click **`RF-02`** (Nallamala Reserved Forest Corridor) in the parcel selector. Open the compact per-feature breakdown toggle beneath **Total Verified Overlap** to show multi-object detections merged by PostGIS `ST_Union`.
  2. Click **`MH-04`** (Charminar Heritage Buffer) and point to the `0.00 m²` overlap + clearance readout on the map.
- **Voiceover:**
  > *"Real-world satellite scenes rarely have just one anomaly. On **`RF-02`**, Vision detects multiple overlapping clearings totaling `33,376 m²` of raw bounding boxes—Agent 2 deterministically merges them with **`ST_Union`** to eliminate double counting, reporting **`24,797.70 m²`** exact verified deforestation. Even better, look at **`MH-04`**: construction is visibly happening in the After photo, yet PostGIS proves it sits **`25.37 m` outside** the heritage wall—`0.00 m²` overlap, preventing costly false-positive enforcement notices."*

---

## 0:55–1:30 — Global Scale: `AM-06` Live Esri Wayback + Sentinel-2 Swipe Slider & `+ Draw Zone`

- **On Screen:**
  1. Click **`AM-06`** (Amazon Tapajós Forest Basin). Drag the interactive **Before/After Swipe Curtain Slider** across the live historical Esri Wayback imagery and point to the **Sentinel-2 L2A STAC** telemetry strip below.
  2. Click **`+ Draw Zone`** in the header to show interactive click-to-draw polygon creation and `.geojson` boundary import anywhere on Earth, then dismiss cleanly.
- **Voiceover:**
  > *"GeoAudit isn't locked to static sample fixtures. Switching to **`AM-06`** in the Amazon Tapajós basin pulls real multi-vintage **Esri World Imagery Wayback** tiles paired with **Microsoft Planetary Computer Sentinel-2** cloud-cover telemetry—and our draggable swipe slider lets officers inspect change frame-by-frame. Need to monitor a new site anywhere on Earth? Click **`+ Draw Zone`**, sketch a polygon or drop a `.geojson` file, and it persists straight into Neon PostGIS with statutory rules attached."*

---

## 1:30–2:05 — Autonomous `Patrol` Mode & FinOps `ZERO_COST_SKIP`

- **On Screen:** Switch the top mode selector from `Inspect` to **`Patrol`**. Click **`Run Autonomous Sweep`** (`dry_run` mode) to animate the fleet scan across all 8 India + Global zones. Highlight the **`CRITICAL`** queue at the top and **`CW-05`** tagged **`ZERO_COST_SKIP`** (`0.48%` pixel delta), plus the live Discord/Slack webhook tester.
- **Voiceover:**
  > *"Running multimodal AI across thousands of protected zones every week would blow up API budgets. That's why **`Patrol`** adds a zero-cost Pillow pixel-diff FinOps gate. In one click, GeoAudit scans all 8 national and global zones: **`CRITICAL`** encroachments and flood impacts surface right at the top for dispatch, while unchanged baselines like **`CW-05`**—at just **`0.48%`** pixel delta—trigger a **`ZERO_COST_SKIP`**, cutting wasted Gemini calls before an LLM is ever invoked."*

---

## 2:05–2:35 — `Ctrl+K` Spatial Copilot, Official PDF Dossier & Live QR `/verify/[audit_id]`

- **On Screen:**
  1. Press **`Ctrl+K`** to open **Ask GeoAudit**, click or type *"Which protected zones had verified encroachments over 8,000 m²?"*, and click a cited `LB-01` pill to jump back to `Inspect`.
  2. Click **`Download Official PDF`** on `LB-01`, open the downloaded 2-page PDF briefly showing the embedded **QR code** and **SHA-256 hash**, and open `/verify/a36cd8d0-36ff-441f-a6ce-9cb48a5773ae` in the browser tab.
- **Voiceover:**
  > *"Officers can press **`Ctrl+K`** anytime to query **Ask GeoAudit**—strictly grounded against Neon PostgreSQL so it can never fabricate a parcel ID. Ready to dispatch field teams? One click exports a court-ready **Official PDF Dossier** stamped with a deterministic 64-character **SHA-256 hash** and QR code. Scanning it opens our public **`/verify`** portal so citizens and courts can independently verify that neither the PostGIS area nor statutory order has been tampered with."*

---

## 2:35–3:00 — `Insights` Command Telemetry & Closing Pitch

- **On Screen:** Switch to the **`Insights`** tab showing **`100.0%` PostGIS Grounded**, **`69,291.43 m²`** total verified overlap across all 6 showcase audits, Officer Review dispatch checklist progress, and cumulative FinOps savings.
- **Voiceover:**
  > *"In **`Insights`**, agency leadership tracks **`100%` PostGIS-grounded** audit reliability, **`69,291 m²`** of verified encroachment and flood footprints across India, Brazil, and Europe, real-time officer dispatch checklists, and measurable AI cost savings. GeoAudit AI bridges raw orbital pixels and enforceable civic law—turning hours of manual GIS triage into 20 seconds of cryptographic proof. Thank you."*
