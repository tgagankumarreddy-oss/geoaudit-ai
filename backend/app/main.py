from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.api.agents import router as agents_router
from app.api.audits import router as audits_router
from app.api.copilot import router as copilot_router
from app.api.insights import router as insights_router
from app.api.parcels import router as parcels_router
from app.api.patrol import router as patrol_router
from app.api.satellite import router as satellite_router
from app.core.config import get_settings
from app.core.database import check_db_health, close_db_pool, init_db_pool
from app.db.generate_samples import generate_all_samples
from app.db.patrol_schema import ensure_patrol_tables
from app.db.review_schema import ensure_review_columns
from app.db.seed_global_presets import ensure_parcels_constraints_and_global_presets


class HealthResponse(BaseModel):
    """System health and configuration status response."""

    service: str
    status: Literal["healthy", "degraded"]
    gemini_model: str
    agent1_thinking_level: str
    agent3_thinking_level: str
    gemini_key_configured: bool
    database_status: Literal["connected", "not_configured", "error"]
    postgis_status: Literal["available", "not_installed", "error", "not_configured"]
    postgis_version: Optional[str] = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Ensure sample assets exist and manage DB pool lifecycle across startup/shutdown."""
    samples_dir = Path(__file__).resolve().parents[1] / "static" / "samples"
    if not (samples_dir / "LB-01_before.png").is_file():
        generate_all_samples(samples_dir)
    pool = await init_db_pool()
    if pool is not None:
        try:
            async with pool.acquire(timeout=10.0) as conn:
                await ensure_parcels_constraints_and_global_presets(conn)
                await ensure_patrol_tables(conn)
                await ensure_review_columns(conn)
        except Exception:
            # Non-fatal if DB schema has not been initialized yet.
            pass
    try:
        yield
    finally:
        await close_db_pool()


settings = get_settings()

app = FastAPI(
    title="GeoAudit AI API",
    description="Autonomous Geospatial Disaster & Land-Encroachment Auditor",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

static_dir = Path(__file__).resolve().parents[1] / "static"
static_dir.mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

app.include_router(parcels_router)
app.include_router(agents_router)
app.include_router(audits_router)
app.include_router(satellite_router)
app.include_router(patrol_router)
app.include_router(copilot_router)
app.include_router(insights_router)


@app.get("/", tags=["system"])
async def root_status() -> dict[str, str]:
    """Return a concise service status payload for the bare backend root URL."""
    return {
        "service": "GeoAudit AI",
        "status": "online",
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/api/health", response_model=HealthResponse, tags=["system"])
async def health_check() -> HealthResponse:
    """Return runtime configuration status, Gemini model settings, and DB/PostGIS health."""
    current_settings = get_settings()
    db_health = await check_db_health()
    db_status = db_health["database_status"] or "error"
    postgis_status = db_health["postgis_status"] or "error"
    gemini_key_configured = bool(current_settings.GEMINI_API_KEY.strip())

    overall_status: Literal["healthy", "degraded"] = (
        "healthy"
        if db_status == "connected"
        and postgis_status == "available"
        and gemini_key_configured
        else "degraded"
    )

    return HealthResponse(
        service="GeoAudit AI",
        status=overall_status,
        gemini_model=current_settings.GEMINI_MODEL,
        agent1_thinking_level=current_settings.AGENT1_THINKING_LEVEL,
        agent3_thinking_level=current_settings.AGENT3_THINKING_LEVEL,
        gemini_key_configured=gemini_key_configured,
        database_status=db_status,  # type: ignore[arg-type]
        postgis_status=postgis_status,  # type: ignore[arg-type]
        postgis_version=db_health["postgis_version"],
    )
