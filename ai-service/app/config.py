from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    cloudflare_account_id: str = ""
    cloudflare_api_token: SecretStr = SecretStr("")
    # Shared with the Node server. Every /embed and /match call must carry it.
    internal_token: SecretStr = SecretStr("")
    # Photos are only fetched from this Cloudinary account (blocks server-side request forgery).
    cloudinary_cloud_name: str = ""

    embedding_model: str = "@cf/google/embeddinggemma-2"
    embedding_dimensions: int = 512
    embedding_timeout_s: float = 30.0
    max_image_bytes: int = 5 * 1024 * 1024
    max_text_chars: int = 2000
    max_candidates: int = 200


@lru_cache
def get_settings() -> Settings:
    return Settings()