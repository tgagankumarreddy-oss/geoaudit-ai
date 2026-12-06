from __future__ import annotations

import hashlib
import json
from io import BytesIO
from pathlib import Path
from typing import Any, Mapping
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Image as RLImage,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

_SAMPLES_DIR = (Path(__file__).resolve().parents[2] / "static" / "samples").resolve()
_SAT_CACHE_DIR = (
    Path(__file__).resolve().parents[2] / "static" / "satellite_cache"
).resolve()


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings when needed."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def compute_audit_integrity_hash(audit_record: Mapping[str, Any]) -> str:
    """Compute a deterministic 64-char SHA-256 integrity digest from Neon audit_logs fields."""
    spatial = _parse_json_field(audit_record.get("spatial_result")) or {}
    compliance = _parse_json_field(audit_record.get("compliance_result")) or {}

    canonical_obj = {
        "audit_id": str(audit_record["audit_id"]),
        "parcel_code": str(audit_record["parcel_code"]),
        "decision": str(compliance.get("decision") or audit_record["status"]),
        "overlap_sq_meters": round(
            float(
                spatial.get(
                    "overlap_sq_meters", audit_record.get("overlap_sq_meters", 0.0)
                )
            ),
            2,
        ),
        "distance_to_boundary_meters": round(
            float(spatial.get("distance_to_boundary_meters") or 0.0), 2
        ),
        "cited_rule_codes": sorted(
            str(c) for c in (compliance.get("cited_rule_codes") or [])
        ),
        "created_at": str(audit_record["created_at"]),
    }
    canonical_str = json.dumps(canonical_obj, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical_str.encode("utf-8")).hexdigest()


def _resolve_evidence_images(parcel_code: str) -> tuple[Path, Path] | None:
    """Locate bundled sample or cached satellite Before/After PNGs for dossier embedding."""
    code = parcel_code.strip().upper()
    s_before = (_SAMPLES_DIR / f"{code}_before.png").resolve()
    s_after = (_SAMPLES_DIR / f"{code}_after.png").resolve()
    if s_before.is_file() and s_after.is_file():
        return s_before, s_after

    c_dir = (_SAT_CACHE_DIR / code).resolve()
    c_before = c_dir / "before.png"
    c_after = c_dir / "after.png"
    if c_before.is_file() and c_after.is_file():
        return c_before, c_after
    return None


def _scaled_rl_image(path: Path, max_w: float = 225.0, max_h: float = 155.0) -> RLImage:
    """Create a ReportLab Image scaled cleanly to preserve aspect ratio."""
    with PILImage.open(path) as im:
        w, h = im.size
    ratio = min(max_w / float(w), max_h / float(h))
    return RLImage(str(path), width=w * ratio, height=h * ratio)


def _build_qr_drawing(value: str, size: float = 82.0) -> Drawing:
    """Build a crisp vector QR Code Drawing encoding verify_url."""
    widget = qr.QrCodeWidget(value)
    bounds = widget.getBounds()
    w = max(1.0, bounds[2] - bounds[0])
    h = max(1.0, bounds[3] - bounds[1])
    drawing = Drawing(
        size,
        size,
        transform=[size / w, 0, 0, size / h, 0, 0],
    )
    drawing.add(widget)
    return drawing


def generate_dossier_pdf(audit_record: Mapping[str, Any], verify_url: str) -> bytes:
    """Generate a tamper-evident 2-page Official Enforcement / Compliance Dossier PDF."""
    audit_id = str(audit_record["audit_id"])
    parcel_code = str(audit_record["parcel_code"])
    parcel_name = str(audit_record["parcel_name"])
    jurisdiction = str(audit_record["jurisdiction"])
    created_at = str(audit_record["created_at"])

    spatial = _parse_json_field(audit_record.get("spatial_result")) or {}
    compliance = _parse_json_field(audit_record.get("compliance_result")) or {}
    decision = str(compliance.get("decision") or audit_record["status"])
    cited_codes = [str(c) for c in (compliance.get("cited_rule_codes") or [])]
    cited_str = ", ".join(cited_codes) if cited_codes else "N/A"

    overlap_sq_m = float(
        spatial.get("overlap_sq_meters", audit_record.get("overlap_sq_meters", 0.0))
    )
    impact_pct = float(spatial.get("overlap_percentage_of_parcel") or 0.0)
    distance_m = float(spatial.get("distance_to_boundary_meters") or 0.0)
    detection_count = int(spatial.get("detection_count") or 1)
    used_st_union = bool(spatial.get("used_st_union"))
    integrity_hash = compute_audit_integrity_hash(audit_record)

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=f"GeoAudit Dossier - {parcel_code}",
        author="GeoAudit AI Autonomous Geospatial Auditor",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "MastheadTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=15,
        leading=19,
        textColor=colors.white,
    )
    subtitle_style = ParagraphStyle(
        "MastheadSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13,
        textColor=colors.HexColor("#A7F3D0"),
    )
    section_style = ParagraphStyle(
        "SectionHdr",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=11,
        leading=14,
        textColor=colors.HexColor("#0F172A"),
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        "BodyCopy",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=14,
        textColor=colors.HexColor("#1E293B"),
    )
    mono_style = ParagraphStyle(
        "MonoCopy",
        parent=styles["Normal"],
        fontName="Courier",
        fontSize=8,
        leading=11.5,
        textColor=colors.HexColor("#0F172A"),
    )

    story: list[Any] = []
    usable_w = A4[0] - 32 * mm

    # --- PAGE 1: Executive Determination & Spatial Evidence ---
    masthead = Table(
        [
            [
                Paragraph(
                    "GeoAudit AI &mdash; Official Autonomous Geospatial Audit Dossier",
                    title_style,
                )
            ],
            [
                Paragraph(
                    "Neuro-Symbolic Satellite Enforcement &amp; PostGIS 3.6 Spatial Compliance Instrument",
                    subtitle_style,
                )
            ],
        ],
        colWidths=[usable_w],
    )
    masthead.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#0F172A")),
                ("LINEBELOW", (0, -1), (-1, -1), 3, colors.HexColor("#059669")),
                ("LEFTPADDING", (0, 0), (-1, -1), 12),
                ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                ("TOPPADDING", (0, 0), (0, 0), 10),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 10),
            ]
        )
    )
    story.append(masthead)
    story.append(Spacer(1, 8))

    meta_table = Table(
        [
            [
                Paragraph(f"<b>Parcel:</b> {escape(parcel_code)} &mdash; {escape(parcel_name)}", body_style),
                Paragraph(f"<b>Audit ID:</b> {escape(audit_id)}", body_style),
            ],
            [
                Paragraph(f"<b>Jurisdiction:</b> {escape(jurisdiction)}", body_style),
                Paragraph(f"<b>Issued At:</b> {escape(created_at)}", body_style),
            ],
        ],
        colWidths=[usable_w * 0.52, usable_w * 0.48],
    )
    meta_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
                ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E2E8F0")),
                ("PADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    story.append(meta_table)
    story.append(Spacer(1, 8))

    # Color-coded Determination Banner
    if decision == "issue_enforcement_notice":
        banner_bg = colors.HexColor("#FFF1F2")
        banner_border = colors.HexColor("#E11D48")
        banner_text_hex = "#9F1239"
        banner_headline = f"ENFORCEMENT DETERMINATION: ILLEGAL ENCROACHMENT ({overlap_sq_m:,.2f} m²)"
    elif decision == "dispatch_disaster_relief":
        banner_bg = colors.HexColor("#FFFBEB")
        banner_border = colors.HexColor("#D97706")
        banner_text_hex = "#92400E"
        banner_headline = f"EMERGENCY DETERMINATION: DISASTER RELIEF DISPATCH ({overlap_sq_m:,.2f} m²)"
    else:
        banner_bg = colors.HexColor("#ECFDF5")
        banner_border = colors.HexColor("#059669")
        banner_text_hex = "#065F46"
        banner_headline = (
            f"COMPLIANCE DETERMINATION: CLEARED ({distance_m:.2f} m Clearance / 0.00 m² Overlap)"
            if decision == "cleared_outside_boundary"
            else "COMPLIANCE DETERMINATION: NO ACTIONABLE VIOLATION"
        )

    banner = Table(
        [
            [
                Paragraph(
                    f"<font color='{banner_text_hex}'><b>{escape(banner_headline)}</b></font><br/>"
                    f"{escape(str(compliance.get('executive_summary') or ''))}",
                    body_style,
                )
            ]
        ],
        colWidths=[usable_w],
    )
    banner.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), banner_bg),
                ("BOX", (0, 0), (-1, -1), 1.2, banner_border),
                ("PADDING", (0, 0), (-1, -1), 9),
            ]
        )
    )
    story.append(banner)
    story.append(Spacer(1, 10))

    # PostGIS 3.6 Spatial Verification Table
    story.append(Paragraph("PostGIS 3.6 Deterministic Spatial Metrics", section_style))
    merge_label = (
        f"{detection_count} features (ST_Union merged)"
        if used_st_union and detection_count >= 2
        else f"{detection_count} feature(s)"
    )
    spatial_table = Table(
        [
            [
                Paragraph("<b>Verified Overlap</b>", body_style),
                Paragraph("<b>Parcel Impact</b>", body_style),
                Paragraph("<b>Boundary Clearance</b>", body_style),
                Paragraph("<b>Detections</b>", body_style),
                Paragraph("<b>Cited Statute(s)</b>", body_style),
            ],
            [
                Paragraph(f"{overlap_sq_m:,.2f} m²", body_style),
                Paragraph(f"{impact_pct:.2f}%", body_style),
                Paragraph(f"{distance_m:.2f} m", body_style),
                Paragraph(escape(merge_label), body_style),
                Paragraph(escape(cited_str), body_style),
            ],
        ],
        colWidths=[
            usable_w * 0.20,
            usable_w * 0.16,
            usable_w * 0.20,
            usable_w * 0.24,
            usable_w * 0.20,
        ],
    )
    spatial_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F5F9")),
                ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E2E8F0")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(spatial_table)
    story.append(Spacer(1, 10))

    # Before & After Satellite Evidence Thumbnails
    story.append(Paragraph("Aerial / Satellite Change Evidence", section_style))
    source_mode = str(audit_record.get("source_mode") or "curated_sample")
    evidence_paths = (
        _resolve_evidence_images(parcel_code)
        if source_mode != "custom_upload"
        else None
    )
    if evidence_paths is not None:
        before_path, after_path = evidence_paths
        col_w = usable_w * 0.48
        img_table = Table(
            [
                [
                    Paragraph("<b>Before (Baseline Capture)</b>", body_style),
                    Paragraph("<b>After (Latest Capture)</b>", body_style),
                ],
                [
                    _scaled_rl_image(before_path, max_w=col_w - 14, max_h=160),
                    _scaled_rl_image(after_path, max_w=col_w - 14, max_h=160),
                ],
            ],
            colWidths=[usable_w * 0.50, usable_w * 0.50],
        )
        img_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F8FAFC")),
                    ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
                    ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E2E8F0")),
                    ("ALIGN", (0, 1), (-1, 1), "CENTER"),
                    ("VALIGN", (0, 1), (-1, 1), "MIDDLE"),
                    ("PADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(img_table)
    else:
        fallback_note = Table(
            [
                [
                    Paragraph(
                        "Custom uploaded Before/After imagery was processed in memory and verified "
                        "directly against Neon PostGIS SRID:4326 parcel boundaries.",
                        body_style,
                    )
                ]
            ],
            colWidths=[usable_w],
        )
        fallback_note.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
                    ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
                    ("PADDING", (0, 0), (-1, -1), 10),
                ]
            )
        )
        story.append(fallback_note)

    # --- PAGE 2: Statutory Instrument & Cryptographic Verification ---
    story.append(PageBreak())

    notice_title = str(compliance.get("notice_title") or "Formal Statutory Instrument")
    story.append(Paragraph(escape(notice_title), section_style))
    story.append(Spacer(1, 4))

    formal_body = str(compliance.get("formal_notice_body") or "").strip()
    notice_html = "<br/><br/>".join(
        escape(line) for line in formal_body.splitlines() if line.strip()
    )
    notice_box = Table(
        [[Paragraph(notice_html or "No formal notice body recorded.", body_style)]],
        colWidths=[usable_w],
    )
    notice_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
                ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
                ("PADDING", (0, 0), (-1, -1), 10),
            ]
        )
    )
    story.append(notice_box)
    story.append(Spacer(1, 10))

    actions = [str(a) for a in (compliance.get("recommended_actions") or [])]
    if actions:
        story.append(Paragraph("Recommended Operational Dispatch Actions", section_style))
        for idx, act in enumerate(actions, start=1):
            story.append(Paragraph(f"{idx}. {escape(act)}", body_style))
        story.append(Spacer(1, 12))

    # Tamper-Evident Verification Box + Embedded QR Code
    story.append(Paragraph("Tamper-Evident Cryptographic Verification", section_style))
    qr_drawing = _build_qr_drawing(verify_url, size=82.0)
    verify_text = Paragraph(
        "<b>SHA-256 Evidence Integrity Hash:</b><br/>"
        f"<font face='Courier' size='8'>{escape(integrity_hash)}</font><br/><br/>"
        "<b>Public Verification Endpoint:</b><br/>"
        f"<font face='Courier' size='8' color='#059669'>{escape(verify_url)}</font><br/><br/>"
        "Scan the adjacent QR code to confirm this dossier against Neon PostGIS 3.6.",
        mono_style,
    )
    verify_table = Table(
        [[verify_text, qr_drawing]],
        colWidths=[usable_w - 98, 98],
    )
    verify_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#ECFDF5")),
                ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#059669")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ALIGN", (1, 0), (1, 0), "CENTER"),
                ("PADDING", (0, 0), (-1, -1), 9),
            ]
        )
    )
    story.append(verify_table)

    doc.build(story)
    return buf.getvalue()
