import logging
from typing import Optional

import asyncpg

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_pool: Optional[asyncpg.Pool] = None


async def init_db_pool() -> Optional[asyncpg.Pool]:
    """Initialize the asyncpg connection pool if DATABASE_URL is configured."""
    global _pool
    settings = get_settings()
    dsn = settings.DATABASE_URL.strip()

    if not dsn:
        logger.info("DATABASE_URL is not configured; skipping database pool initialization.")
        _pool = None
        return None

    if _pool is not None:
        return _pool

    try:
        _pool = await asyncpg.create_pool(
            dsn=dsn,
            min_size=1,
            max_size=5,
            command_timeout=10.0,
        )
        logger.info("Initialized asyncpg connection pool.")
    except Exception as exc:
        logger.warning("Failed to initialize asyncpg connection pool: %s", exc)
        _pool = None

    return _pool


async def close_db_pool() -> None:
    """Close the asyncpg connection pool on shutdown."""
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None
        logger.info("Closed asyncpg connection pool.")


def get_db_pool() -> Optional[asyncpg.Pool]:
    """Return the active asyncpg pool, or None if unconfigured/unavailable."""
    return _pool


async def check_db_health() -> dict[str, Optional[str]]:
    """Verify Postgres connectivity and PostGIS extension availability separately."""
    settings = get_settings()
    if not settings.DATABASE_URL.strip():
        return {
            "database_status": "not_configured",
            "postgis_status": "not_configured",
            "postgis_version": None,
        }

    pool = get_db_pool()
    if pool is None:
        pool = await init_db_pool()
    if pool is None:
        return {
            "database_status": "error",
            "postgis_status": "error",
            "postgis_version": None,
        }

    try:
        async with pool.acquire(timeout=10.0) as conn:
            await conn.fetchval("SELECT 1;")
            try:
                version = await conn.fetchval("SELECT PostGIS_Version();")
                return {
                    "database_status": "connected",
                    "postgis_status": "available",
                    "postgis_version": str(version) if version is not None else None,
                }
            except asyncpg.exceptions.UndefinedFunctionError:
                logger.info("PostgreSQL connected, but PostGIS extension is not installed.")
                return {
                    "database_status": "connected",
                    "postgis_status": "not_installed",
                    "postgis_version": None,
                }
            except Exception as postgis_exc:
                logger.warning("PostGIS check failed: %s", postgis_exc)
                return {
                    "database_status": "connected",
                    "postgis_status": "error",
                    "postgis_version": None,
                }
    except Exception as exc:
        logger.warning("Database health check failed: %s", exc)
        return {
            "database_status": "error",
            "postgis_status": "error",
            "postgis_version": None,
        }
