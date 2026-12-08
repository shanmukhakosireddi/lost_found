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

    # Ownership verification (OpenRouter). The model is chosen by the owner of the deployment; there is
    # deliberately no default, so a typo cannot silently send private details to some other model.
    openrouter_api_key: SecretStr = SecretStr("")
    verify_model: str = ""
    # Always ask OpenRouter to avoid providers that store or train on prompts. ZDR is stricter but can
    # leave a model with no eligible provider, so it is opt-in.
    openrouter_zdr: bool = False
    openrouter_timeout_s: float = 60.0
    # A ceiling, not a target: you pay only for tokens used. Reasoning models spend much of it thinking
    # before they write the JSON, so too small a cap leaves an empty answer.
    verify_max_tokens: int = 4000
    max_answer_chars: int = 500

    embedding_model: str = "@cf/google/embeddinggemma-2"
    embedding_dimensions: int = 512
    embedding_timeout_s: float = 30.0
    max_image_bytes: int = 5 * 1024 * 1024
    max_text_chars: int = 2000
    max_candidates: int = 200


@lru_cache
def get_settings() -> Settings:
    return Settings()