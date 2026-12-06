from __future__ import annotations

import asyncio
import logging
import random
from typing import Any, Callable, Optional, TypeVar

from fastapi import HTTPException
from google import genai
from google.genai import errors as genai_errors
from google.genai import types
import httpx

from app.core.config import get_settings

logger = logging.getLogger(__name__)

T = TypeVar("T")

_TRANSIENT_HTTP_CODES = {429, 500, 503, 504}
_PERMANENT_HTTP_CODES = {400, 401, 403, 404}


def get_gemini_client() -> genai.Client:
    """Lazily initialize and return a Google GenAI client from configured settings."""
    settings = get_settings()
    api_key = settings.GEMINI_API_KEY.strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured in environment settings.",
        )
    # Disable SDK-internal tenacity retries so call_with_backoff owns retry count & telemetry.
    http_options = types.HttpOptions(
        timeout=60000,
        retry_options=types.HttpRetryOptions(attempts=1),
    )
    return genai.Client(api_key=api_key, http_options=http_options)


def build_thinking_config(thinking_level: str) -> types.ThinkingConfig:
    """Map string thinking level ('high'/'low'/etc.) to google-genai ThinkingConfig."""
    normalized = thinking_level.strip().upper()
    level_enum = getattr(types, "ThinkingLevel", None)
    if level_enum is not None and hasattr(level_enum, normalized):
        return types.ThinkingConfig(thinking_level=getattr(level_enum, normalized))
    return types.ThinkingConfig(thinking_level=thinking_level.strip().lower())  # type: ignore[arg-type]


def _extract_status_code(exc: BaseException) -> Optional[int]:
    """Extract HTTP status code from a google-genai APIError if present."""
    code = getattr(exc, "code", None)
    if isinstance(code, int):
        return code
    status_code = getattr(exc, "status_code", None)
    if isinstance(status_code, int):
        return status_code
    return None


def _extract_retry_after_seconds(exc: BaseException) -> Optional[float]:
    """Read Retry-After header from an upstream error response when available."""
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None)
    if not headers:
        return None
    raw = headers.get("retry-after") or headers.get("Retry-After")
    if not raw:
        return None
    try:
        parsed = float(raw)
        return max(0.0, min(parsed, 30.0))
    except ValueError:
        return None


def _is_transient_error(exc: BaseException) -> bool:
    """Return True if the exception represents a retryable transient failure."""
    if isinstance(
        exc,
        (
            TimeoutError,
            ConnectionError,
            OSError,
            httpx.TimeoutException,
            httpx.TransportError,
        ),
    ):
        return True

    if isinstance(exc, genai_errors.APIError):
        code = _extract_status_code(exc)
        if code in _PERMANENT_HTTP_CODES:
            return False
        if code in _TRANSIENT_HTTP_CODES:
            return True
        status_text = str(getattr(exc, "status", "") or "").upper()
        if "RESOURCE_EXHAUSTED" in status_text or "UNAVAILABLE" in status_text:
            return True
        if isinstance(exc, genai_errors.ServerError):
            return True
        return False

    # google-genai 3.x may use httpx2 / httpcore2 / ssl transport exceptions outside httpx
    exc_name = type(exc).__name__.lower()
    exc_msg = str(exc).lower()
    if any(
        token in exc_name or token in exc_msg
        for token in (
            "timeout",
            "timed out",
            "temporarily unavailable",
            "connection reset",
            "server disconnected",
            "disconnected",
            "remoteprotocol",
            "protocolerror",
            "broken pipe",
            "eof",
        )
    ):
        return True

    return False


async def call_with_backoff(
    fn: Callable[..., T],
    *args: Any,
    max_attempts: int = 4,
    base_delay: float = 2.0,
    **kwargs: Any,
) -> tuple[T, int]:
    """Execute a blocking Gemini SDK call in a worker thread with exponential backoff."""
    last_exc: Optional[BaseException] = None

    for attempt in range(1, max_attempts + 1):
        try:
            result = await asyncio.to_thread(fn, *args, **kwargs)
            return result, attempt
        except Exception as exc:
            last_exc = exc
            code = _extract_status_code(exc)

            if not _is_transient_error(exc):
                logger.error(
                    "Non-retryable Gemini error on attempt %d (code=%s): %s",
                    attempt,
                    code,
                    exc,
                )
                if code in (400, 401, 403):
                    raise HTTPException(
                        status_code=502,
                        detail=f"Gemini API rejected request (status {code}): {exc}",
                    ) from exc
                raise HTTPException(
                    status_code=502,
                    detail=f"Gemini API request failed: {exc}",
                ) from exc

            if attempt >= max_attempts:
                break

            retry_after = _extract_retry_after_seconds(exc)
            exp_delay = base_delay * (2 ** (attempt - 1))
            jitter = random.uniform(0.15, 0.65)
            sleep_seconds = retry_after if retry_after is not None else exp_delay + jitter

            logger.warning(
                "Transient Gemini error on attempt %d/%d (code=%s); retrying in %.2fs: %s",
                attempt,
                max_attempts,
                code,
                sleep_seconds,
                exc,
            )
            await asyncio.sleep(sleep_seconds)

    assert last_exc is not None
    final_code = _extract_status_code(last_exc)
    if final_code == 429 or "RESOURCE_EXHAUSTED" in str(last_exc).upper():
        raise HTTPException(
            status_code=429,
            detail=f"Gemini API rate-limited after {max_attempts} attempts: {last_exc}",
        ) from last_exc

    raise HTTPException(
        status_code=503,
        detail=f"Gemini API unavailable after {max_attempts} attempts: {last_exc}",
    ) from last_exc
