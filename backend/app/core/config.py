from functools import lru_cache
from pathlib import Path
from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ROOT_DIR = _BACKEND_DIR.parent


class Settings(BaseSettings):
    """Typed application settings loaded from environment variables."""

    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-4-hydrogen"
    AGENT1_THINKING_LEVEL: str = "high"
    AGENT3_THINKING_LEVEL: str = "low"
    AGENT_PACING_DELAY_SECONDS: float = 1.5
    DATABASE_URL: str = ""
    FRONTEND_URL: str = "http://localhost:3000"
    CORS_ORIGINS: str = "http://localhost:3000"
    CORS_ORIGIN_REGEX: Optional[str] = r"^https://.*\.vercel\.app$"

    model_config = SettingsConfigDict(
        env_file=(
            str(_ROOT_DIR / ".env"),
            str(_BACKEND_DIR / ".env"),
        ),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse comma-separated CORS origins and ensure FRONTEND_URL is included."""
        origins = [
            origin.strip().rstrip("/")
            for origin in self.CORS_ORIGINS.split(",")
            if origin.strip()
        ]
        frontend_origin = self.FRONTEND_URL.strip().rstrip("/")
        if frontend_origin and frontend_origin not in origins:
            origins.append(frontend_origin)
        return origins

    @property
    def cors_origin_regex(self) -> Optional[str]:
        """Return optional regex pattern for dynamic preview origins (e.g. Vercel)."""
        if self.CORS_ORIGIN_REGEX and self.CORS_ORIGIN_REGEX.strip():
            return self.CORS_ORIGIN_REGEX.strip()
        return None


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
