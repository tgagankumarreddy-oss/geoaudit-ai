#!/usr/bin/env python3
"""Full GeoAudit AI v2 End-to-End verification harness.

Verifies Core PostGIS + CRUD, Historical Satellite Engine, 6-Scenario Showcase
(hydrating already-persisted audits and populating missing ones via live SSE),
Autonomous Patrol dry-run FinOps, Cryptographic Audit Verify + PDF Dossier,
Officer Review persistence, Insights summary telemetry, and Live Next.js routes.

Run from repo root or backend/:
    backend/.venv/Scripts/python.exe backend/scripts/verify_all_scenarios.py
    backend/.venv/Scripts/python.exe backend/scripts/verify_all_scenarios.py --populate-missing
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

EXPECTED_PRESET_CODES = {
    "LB-01",
    "RF-02",
    "FP-03",
    "MH-04",
    "CW-05",
    "AM-06",
    "NL-07",
    "GB-08",
}

EXPECTED_SSE_EVENTS = [
    "stage_started",
    "vision_completed",
    "stage_started",
    "spatial_completed",
    "stage_started",
    "compliance_completed",
    "audit_completed",
]

SCENARIO_EXPECTATIONS: list[dict[str, Any]] = [
    {
        "parcel_code": "LB-01",
        "imagery_source": "auto",
        "expected_decision": "issue_enforcement_notice",
        "expected_rule_prefix": "WALTA-LB-104",
        "require_overlap_gt_zero": True,
        "require_zero_overlap": False,
        "require_distance_gt_zero": False,
        "require_sse_7_events": False,
    },
    {
        "parcel_code": "RF-02",
        "imagery_source": "auto",
        "expected_decision": "issue_enforcement_notice",
        "expected_rule_prefix": "FCA-RF-208",
        "require_overlap_gt_zero": True,
        "require_zero_overlap": False,
        "require_distance_gt_zero": False,
        "require_sse_7_events": False,
    },
    {
        "parcel_code": "MH-04",
        "imagery_source": "auto",
        "expected_decision": "cleared_outside_boundary",
        "expected_rule_prefix": "HMDA-MH-412",
        "require_overlap_gt_zero": False,
        "require_zero_overlap": True,
        "require_distance_gt_zero": True,
        "require_sse_7_events": False,
    },
    {
        "parcel_code": "FP-03",
        "imagery_source": "auto",
        "expected_decision": "dispatch_disaster_relief",
        "expected_rule_prefix": "NDMA-FP-305",
        "require_overlap_gt_zero": True,
        "require_zero_overlap": False,
        "require_distance_gt_zero": False,
        "require_sse_7_events": True,
    },
    {
        "parcel_code": "CW-05",
        "imagery_source": "auto",
        "expected_decision": "no_action_required",
        "expected_rule_prefix": None,
        "require_overlap_gt_zero": False,
        "require_zero_overlap": True,
        "require_distance_gt_zero": False,
        "require_sse_7_events": True,
    },
    {
        "parcel_code": "AM-06",
        "imagery_source": "satellite",
        "expected_decision": None,
        "expected_rule_prefix": None,
        "require_overlap_gt_zero": False,
        "require_zero_overlap": False,
        "require_distance_gt_zero": False,
        "require_sse_7_events": True,
    },
]


def _assert_scenario(audit: dict[str, Any], spec: dict[str, Any]) -> None:
    """Validate an AuditRunResponse payload against its v2 scenario contract."""
    code = spec["parcel_code"]
    spatial = audit["spatial"]
    compliance = audit["compliance"]

    assert compliance.get("grounded_in_postgis") is True, (
        f"{code}: expected grounded_in_postgis == True, got {compliance.get('grounded_in_postgis')}"
    )

    if spec["expected_decision"] is not None:
        assert compliance["decision"] == spec["expected_decision"], (
            f"{code}: expected decision={spec['expected_decision']}, "
            f"got {compliance['decision']}"
        )

    if spec["expected_rule_prefix"]:
        cited = [str(r) for r in compliance.get("cited_rule_codes", [])]
        assert any(
            spec["expected_rule_prefix"] in r or "FP" in r if code == "FP-03" else spec["expected_rule_prefix"] in r
            for r in cited
        ), f"{code}: expected rule {spec['expected_rule_prefix']} in {cited}"

    overlap = float(spatial["overlap_sq_meters"])
    distance = float(spatial["distance_to_boundary_meters"])

    if spec["require_overlap_gt_zero"]:
        assert overlap > 0.0, f"{code}: expected overlap_sq_meters > 0, got {overlap}"

    if spec["require_zero_overlap"]:
        assert overlap == 0.0, f"{code}: expected overlap_sq_meters == 0.0, got {overlap}"

    if spec["require_distance_gt_zero"]:
        assert distance > 0.0, f"{code}: expected distance_to_boundary_meters > 0, got {distance}"


def _run_live_sse_audit(
    client: httpx.Client,
    base_url: str,
    parcel_code: str,
    imagery_source: str,
) -> tuple[dict[str, Any], list[str]]:
    """Invoke POST /api/audits/stream and validate the 7-event SSE sequence."""
    events_seen: list[str] = []
    final_audit: dict[str, Any] | None = None

    with client.stream(
        "POST",
        f"{base_url}/api/audits/stream",
        json={"parcel_code": parcel_code, "imagery_source": imagery_source},
        timeout=180.0,
    ) as resp:
        if resp.status_code == 429:
            raise RuntimeError(f"RATE_LIMIT_429:{parcel_code}")
        assert resp.status_code == 200, (
            f"{parcel_code}: POST /api/audits/stream returned HTTP {resp.status_code}"
        )

        for raw_line in resp.iter_lines():
            line = raw_line.strip()
            if not line or not line.startswith("data:"):
                continue
            payload_str = line[len("data:") :].strip()
            event_obj = json.loads(payload_str)
            ev_name = str(event_obj.get("event") or "")
            events_seen.append(ev_name)

            if ev_name == "audit_error":
                status_code = event_obj.get("status_code")
                detail = event_obj.get("detail")
                if status_code == 429:
                    raise RuntimeError(f"RATE_LIMIT_429:{parcel_code}:{detail}")
                if status_code == 503:
                    raise RuntimeError(f"TRANSIENT_503:{parcel_code}:{detail}")
                raise AssertionError(
                    f"{parcel_code}: SSE audit_error ({status_code}): {detail}"
                )

            if ev_name == "audit_completed":
                final_audit = event_obj.get("audit")

    assert events_seen == EXPECTED_SSE_EVENTS, (
        f"{parcel_code}: expected 7-event SSE sequence {EXPECTED_SSE_EVENTS}, got {events_seen}"
    )
    assert final_audit is not None and final_audit.get("audit_id"), (
        f"{parcel_code}: audit_completed missing audit payload"
    )
    return final_audit, events_seen


def _print_subsystem_table(rows: list[tuple[str, str, str]]) -> None:
    """Print the Phase 23 v2 Subsystem Check PASS/FAIL table."""
    print("\n### Phase 23 v2 Subsystem Verification Table\n")
    print("| Subsystem Check | Status | Verified Output |")
    print("| :--- | :--- | :--- |")
    for name, status, detail in rows:
        print(f"| {name} | **{status}** | {detail} |")


def _print_scenarios_table(results: list[tuple[dict[str, Any], str]]) -> None:
    """Print a clean Markdown table for all 6 verified Neon audits."""
    print("\n### Persisted Neon Scenario Matrix\n")
    print(
        "| `parcel_code` | `source` | `decision` | `overlap_sq_meters` | `cited_rule_codes` | `audit_id` |"
    )
    print("| :--- | :--- | :--- | ---: | :--- | :--- |")
    for audit, origin in results:
        sp = audit["spatial"]
        comp = audit["compliance"]
        rules = ", ".join(comp.get("cited_rule_codes") or [])
        print(
            f"| `{audit['parcel_code']}` | `{origin}` | `{comp['decision']}` | "
            f"{float(sp['overlap_sq_meters']):.2f} | `{rules}` | `{audit['audit_id']}` |"
        )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the full GeoAudit AI v2 E2E verification suite."
    )
    parser.add_argument(
        "--base-url",
        default="http://localhost:8000",
        help="Base URL of the GeoAudit AI FastAPI backend (default: http://localhost:8000).",
    )
    parser.add_argument(
        "--frontend-url",
        default="http://localhost:3000",
        help="Base URL of the GeoAudit AI Next.js frontend (default: http://localhost:3000).",
    )
    parser.add_argument(
        "--skip-existing",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Skip scenarios already persisted cleanly in Neon (default: True).",
    )
    parser.add_argument(
        "--populate-missing",
        action="store_true",
        help="Ensure --skip-existing is enabled and populate any missing showcase scenarios.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Force re-running all 6 scenarios live (disables --skip-existing).",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=4.0,
        help="Pacing delay in seconds between live SSE Gemini-backed runs (default: 4.0).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    base_url = args.base_url.rstrip("/")
    frontend_url = args.frontend_url.rstrip("/")
    skip_existing = False if args.force else (True if args.populate_missing else bool(args.skip_existing))

    client = httpx.Client(timeout=180.0)
    checks: list[tuple[str, str, str]] = []

    try:
        # 1. Core Platform & PostGIS Checks (0 Gemini Calls)
        health_resp = client.get(f"{base_url}/api/health", timeout=5.0)
        assert health_resp.status_code == 200, f"/api/health returned {health_resp.status_code}"
        health = health_resp.json()
        assert health.get("status") == "healthy", f"Expected healthy, got {health.get('status')}"
        postgis_ver = str(health.get("postgis_version") or "")
        assert "3.6" in postgis_ver, f"Expected PostGIS 3.6 in '{postgis_ver}'"
        checks.append(
            (
                "Health & PostGIS 3.6",
                "PASS",
                f"HTTP 200, status={health['status']}, postgis={postgis_ver.split()[0]}",
            )
        )

        parcels_resp = client.get(f"{base_url}/api/parcels", timeout=15.0)
        assert parcels_resp.status_code == 200, f"/api/parcels returned {parcels_resp.status_code}"
        parcels = parcels_resp.json()
        parcel_codes = {p["parcel_code"] for p in parcels}
        assert len(parcels) == 8, f"Expected 8 seeded parcels, got {len(parcels)} ({sorted(parcel_codes)})"
        assert EXPECTED_PRESET_CODES == parcel_codes, (
            f"Parcel code mismatch: expected {sorted(EXPECTED_PRESET_CODES)}, got {sorted(parcel_codes)}"
        )
        checks.append(
            (
                "Seeded Parcels (India + Global)",
                "PASS",
                f"HTTP 200, count=8 ({', '.join(sorted(parcel_codes))})",
            )
        )

        # Dynamic PostGIS CRUD smoke test + core delete guard
        crud_payload = {
            "name": "E2E Smoke Test Protected Zone",
            "jurisdiction": "E2E Verification Suite",
            "zone_type": "custom_protected_zone",
            "scenario_label": "E2E Smoke",
            "description": "Temporary polygon created & deleted by Phase 23 E2E verifier.",
            "geojson_polygon": {
                "type": "Polygon",
                "coordinates": [
                    [
                        [78.4810, 17.4110],
                        [78.4825, 17.4110],
                        [78.4825, 17.4125],
                        [78.4810, 17.4125],
                        [78.4810, 17.4110],
                    ]
                ],
            },
            "rule_template": "zero_tolerance_encroachment",
            "max_allowed_overlap_sq_m": 0.0,
        }
        created_code: str | None = None
        try:
            create_resp = client.post(f"{base_url}/api/parcels", json=crud_payload, timeout=15.0)
            assert create_resp.status_code == 201, (
                f"POST /api/parcels expected 201, got {create_resp.status_code}: {create_resp.text}"
            )
            created_parcel = create_resp.json()["parcel"]
            created_code = created_parcel["parcel_code"]
            assert float(created_parcel["area_sq_meters"]) > 0.0
        finally:
            if created_code:
                del_resp = client.delete(f"{base_url}/api/parcels/{created_code}", timeout=15.0)
                assert del_resp.status_code == 200, (
                    f"DELETE /api/parcels/{created_code} expected 200, got {del_resp.status_code}"
                )
                assert del_resp.json().get("deleted") is True

        guard_resp = client.delete(f"{base_url}/api/parcels/LB-01", timeout=15.0)
        assert guard_resp.status_code == 400, (
            f"DELETE /api/parcels/LB-01 expected 400, got {guard_resp.status_code}"
        )
        checks.append(
            (
                "Dynamic PostGIS Parcel CRUD & Guard",
                "PASS",
                f"POST->201 ({created_code}), DELETE->200, DELETE LB-01->400",
            )
        )

        # 2. Real Historical Satellite Engine Check (0 Gemini Calls)
        vintages_resp = client.get(f"{base_url}/api/satellite/vintages", timeout=30.0)
        assert vintages_resp.status_code == 200, (
            f"/api/satellite/vintages returned {vintages_resp.status_code}"
        )
        vintages = vintages_resp.json()
        assert len(vintages) >= 2, f"Expected >= 2 Wayback vintages, got {len(vintages)}"

        sat_status_resp = client.get(f"{base_url}/api/satellite/status/AM-06", timeout=15.0)
        assert sat_status_resp.status_code == 200, (
            f"/api/satellite/status/AM-06 returned {sat_status_resp.status_code}"
        )
        sat_status = sat_status_resp.json()
        assert sat_status.get("available") is True, (
            f"Expected AM-06 satellite cache available==True, got {sat_status}"
        )
        checks.append(
            (
                "Historical Satellite Engine",
                "PASS",
                f"Vintages={len(vintages)}, AM-06 available=True",
            )
        )

        # 3. Live SSE Scenario Population (Hydrate persisted + run missing via SSE)
        hist_resp = client.get(f"{base_url}/api/audits", params={"limit": 20}, timeout=15.0)
        assert hist_resp.status_code == 200, f"/api/audits returned {hist_resp.status_code}"
        existing_by_code: dict[str, dict[str, Any]] = {}
        for item in hist_resp.json().get("items", []):
            p_code = item.get("parcel_code")
            if p_code and p_code not in existing_by_code:
                existing_by_code[p_code] = item

        for core_code in ("LB-01", "RF-02", "MH-04"):
            assert core_code in existing_by_code, (
                f"Expected {core_code} already persisted in Neon /api/audits?limit=20"
            )

        verified_results: list[tuple[dict[str, Any], str]] = []
        audit_by_code: dict[str, dict[str, Any]] = {}
        live_sse_count = 0

        for spec in SCENARIO_EXPECTATIONS:
            code = spec["parcel_code"]
            if skip_existing and code in existing_by_code:
                audit_id = existing_by_code[code]["audit_id"]
                detail_resp = client.get(f"{base_url}/api/audits/{audit_id}", timeout=15.0)
                assert detail_resp.status_code == 200, (
                    f"GET /api/audits/{audit_id} returned {detail_resp.status_code}"
                )
                audit = detail_resp.json()
                _assert_scenario(audit, spec)
                print(
                    f"[SKIPPED - HYDRATED] {code}: audit_id={audit_id}, "
                    f"decision={audit['compliance']['decision']}"
                )
                verified_results.append((audit, "persisted"))
                audit_by_code[code] = audit
                continue

            if live_sse_count > 0 and args.delay > 0:
                print(f"Pacing {args.delay:.1f}s before next live SSE audit...")
                time.sleep(args.delay)

            print(
                f"[LIVE SSE RUN] {code} (imagery_source={spec['imagery_source']}) via POST /api/audits/stream ..."
            )
            for sse_attempt in range(1, 3):
                try:
                    audit, events_seen = _run_live_sse_audit(
                        client,
                        base_url,
                        code,
                        spec["imagery_source"],
                    )
                    break
                except RuntimeError as exc:
                    if str(exc).startswith("TRANSIENT_503:") and sse_attempt == 1:
                        print(
                            f"[RETRYING 503] {code} hit transient Gemini 503; sleeping 12s before retry..."
                        )
                        time.sleep(12.0)
                        continue
                    raise
            live_sse_count += 1
            _assert_scenario(audit, spec)

            # Confirm persisted to Neon
            persisted_resp = client.get(
                f"{base_url}/api/audits/{audit['audit_id']}", timeout=15.0
            )
            assert persisted_resp.status_code == 200, (
                f"{code}: persisted audit lookup returned {persisted_resp.status_code}"
            )
            print(
                f"[PASS - LIVE SSE] {code}: events={len(events_seen)}, "
                f"audit_id={audit['audit_id']}, decision={audit['compliance']['decision']}, "
                f"overlap={float(audit['spatial']['overlap_sq_meters']):.2f} m2"
            )
            verified_results.append((audit, f"live_sse:{spec['imagery_source']}"))
            audit_by_code[code] = audit

        checks.append(
            (
                "6-Scenario Showcase & SSE Stream",
                "PASS",
                f"6/6 verified ({6 - live_sse_count} persisted hydrated, {live_sse_count} live SSE runs)",
            )
        )

        # 4. Autonomous Patrol, Cryptographic PDF, Officer Review & Insights (0 Gemini Calls)
        patrol_resp = client.post(
            f"{base_url}/api/patrol/run",
            json={"mode": "dry_run", "pixel_diff_threshold_pct": 1.5},
            timeout=60.0,
        )
        assert patrol_resp.status_code == 200, (
            f"POST /api/patrol/run returned {patrol_resp.status_code}: {patrol_resp.text}"
        )
        patrol = patrol_resp.json()
        assert patrol["total_parcels"] == 8, (
            f"Expected total_parcels == 8, got {patrol['total_parcels']}"
        )
        assert patrol["zero_cost_skips"] >= 1, (
            f"Expected zero_cost_skips >= 1, got {patrol['zero_cost_skips']}"
        )
        tiers = [item["priority_tier"] for item in patrol["triage_items"]]
        if "CRITICAL" in tiers:
            assert tiers[0] == "CRITICAL", f"Expected CRITICAL ranked at top, got {tiers}"
            seen_non_critical = False
            for tier in tiers:
                if tier == "CRITICAL":
                    assert not seen_non_critical, f"CRITICAL found after non-CRITICAL in {tiers}"
                else:
                    seen_non_critical = True
        checks.append(
            (
                "Autonomous Patrol (dry_run FinOps)",
                "PASS",
                f"parcels=8, skips={patrol['zero_cost_skips']}, top_tier={tiers[0] if tiers else 'N/A'}",
            )
        )

        lb01_audit_id = audit_by_code["LB-01"]["audit_id"]

        verify_resp = client.get(f"{base_url}/api/audits/{lb01_audit_id}/verify", timeout=15.0)
        assert verify_resp.status_code == 200, (
            f"/api/audits/{lb01_audit_id}/verify returned {verify_resp.status_code}"
        )
        verify_data = verify_resp.json()
        assert verify_data.get("verified") is True, f"Expected verified==True, got {verify_data}"
        assert len(str(verify_data.get("integrity_hash") or "")) == 64, (
            f"Expected 64-char SHA-256 hash, got {verify_data.get('integrity_hash')}"
        )
        checks.append(
            (
                "Cryptographic Audit Verify",
                "PASS",
                f"LB-01 verified=True, sha256={verify_data['integrity_hash'][:12]}... (64 chars)",
            )
        )

        pdf_resp = client.get(f"{base_url}/api/audits/{lb01_audit_id}/dossier.pdf", timeout=30.0)
        assert pdf_resp.status_code == 200, (
            f"/api/audits/{lb01_audit_id}/dossier.pdf returned {pdf_resp.status_code}"
        )
        content_type = pdf_resp.headers.get("content-type", "")
        assert "application/pdf" in content_type, f"Expected application/pdf, got {content_type}"
        assert pdf_resp.content.startswith(b"%PDF-"), "PDF response did not start with %PDF-"
        assert len(pdf_resp.content) > 10 * 1024, (
            f"Expected PDF size > 10 KB, got {len(pdf_resp.content)} bytes"
        )
        checks.append(
            (
                "Official PDF Dossier Export",
                "PASS",
                f"application/pdf, {len(pdf_resp.content)} bytes (> 10 KB)",
            )
        )

        # Officer Review persistence round-trip + clean reset
        orig_review = audit_by_code["LB-01"].get("officer_review") or {}
        orig_notes = str(orig_review.get("notes") or "")
        patch1 = client.patch(
            f"{base_url}/api/audits/{lb01_audit_id}/review",
            json={"completed_actions": [0]},
            timeout=15.0,
        )
        assert patch1.status_code == 200, f"PATCH review step 1 failed: {patch1.status_code}"
        p1_data = patch1.json()
        assert p1_data.get("status") == "in_progress", (
            f"Expected status='in_progress' after completed_actions=[0], got {p1_data}"
        )
        patch_reset = client.patch(
            f"{base_url}/api/audits/{lb01_audit_id}/review",
            json={
                "completed_actions": [],
                "status": "pending_review",
                "notes": orig_notes,
            },
            timeout=15.0,
        )
        assert patch_reset.status_code == 200, (
            f"PATCH review reset failed: {patch_reset.status_code}"
        )
        reset_data = patch_reset.json()
        assert reset_data.get("status") == "pending_review" and reset_data.get("completed_actions") == []
        checks.append(
            (
                "Officer Review Neon Persistence",
                "PASS",
                "completed_actions=[0]->in_progress, reset->pending_review",
            )
        )

        insights_resp = client.get(f"{base_url}/api/insights/summary", timeout=15.0)
        assert insights_resp.status_code == 200, (
            f"/api/insights/summary returned {insights_resp.status_code}"
        )
        insights = insights_resp.json()
        assert insights["total_audits"] >= 6, f"Expected total_audits >= 6, got {insights['total_audits']}"
        assert float(insights["postgis_grounded_pct"]) == 100.0, (
            f"Expected postgis_grounded_pct == 100.0, got {insights['postgis_grounded_pct']}"
        )
        assert insights["enforcement_notices_count"] >= 2, (
            f"Expected enforcement_notices_count >= 2, got {insights['enforcement_notices_count']}"
        )
        assert insights["disaster_relief_count"] >= 1, (
            f"Expected disaster_relief_count >= 1, got {insights['disaster_relief_count']}"
        )
        assert insights["cleared_audits_count"] >= 2, (
            f"Expected cleared_audits_count >= 2, got {insights['cleared_audits_count']}"
        )
        checks.append(
            (
                "Insights Summary Telemetry",
                "PASS",
                (
                    f"audits={insights['total_audits']}, grounded={insights['postgis_grounded_pct']}%, "
                    f"enforcement={insights['enforcement_notices_count']}, "
                    f"relief={insights['disaster_relief_count']}, cleared={insights['cleared_audits_count']}"
                ),
            )
        )

        # 5. Frontend Live Route Checks (0 Gemini Calls)
        fe_root = client.get(f"{frontend_url}/", timeout=30.0)
        assert fe_root.status_code == 200, f"GET {frontend_url}/ returned {fe_root.status_code}"
        fe_verify = client.get(f"{frontend_url}/verify/{lb01_audit_id}", timeout=30.0)
        assert fe_verify.status_code == 200, (
            f"GET {frontend_url}/verify/{lb01_audit_id} returned {fe_verify.status_code}"
        )
        checks.append(
            (
                "Frontend Live Routes",
                "PASS",
                f"/ -> HTTP 200, /verify/{lb01_audit_id[:8]}... -> HTTP 200",
            )
        )

        _print_subsystem_table(checks)
        _print_scenarios_table(verified_results)
        print("\n### Final GET /api/insights/summary Payload\n")
        print("```json")
        print(json.dumps(insights, indent=2))
        print("```")
        print("\nALL PHASE 23 E2E VERIFICATION CHECKS PASSED.")
        return 0

    except RuntimeError as exc:
        if str(exc).startswith("RATE_LIMIT_429:"):
            print(f"\nRATE LIMITED (HTTP 429): {exc}")
            if checks:
                _print_subsystem_table(checks)
            return 2
        print(f"\nERROR: {exc}")
        if checks:
            _print_subsystem_table(checks)
        return 1
    except AssertionError as exc:
        print(f"\nASSERTION FAILED: {exc}")
        if checks:
            _print_subsystem_table(checks)
        return 1
    except httpx.HTTPError as exc:
        print(f"\nHTTP ERROR: {exc}")
        if checks:
            _print_subsystem_table(checks)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
