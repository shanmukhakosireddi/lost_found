"""Calls Cloudflare Workers AI (EmbeddingGemma 2) for photo and text vectors."""

import base64
from urllib.parse import urlsplit

import httpx

from .config import Settings

CLOUDFLARE_BASE = "https://api.cloudflare.com/client/v4/accounts"
# Cloudflare's docs say every text input of a similarity comparison must share one prefix and that
# images get none. We use the search-result prefix on BOTH sides: on 12 hand-written same-category
# pairs it separated "same item" from "different item" best (lowest same 0.89 vs highest different
# 0.72), where "task: clustering" squashed everything together (0.97 vs 0.97).
TEXT_PREFIX = "task: search result | query: "
_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}


class EmbeddingError(Exception):
    """Raised for anything that stops an embedding being produced. `status` is what we return."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def check_image_url(url: str, cloud_name: str) -> None:
    parts = urlsplit(url)
    ok = (
        bool(cloud_name)
        and parts.scheme == "https"
        and parts.hostname == "res.cloudinary.com"
        and parts.port is None
        and not parts.username
        and parts.path.startswith(f"/{cloud_name}/")
        and ".." not in parts.path
    )
    if not ok:
        raise EmbeddingError("Image URL is not from the configured image storage", 400)


class Embedder:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.s = settings
        self.client = client

    async def _run(self, body: dict) -> list[float]:
        if not (self.s.cloudflare_account_id and self.s.cloudflare_api_token.get_secret_value()):
            raise EmbeddingError("Embedding provider is not configured", 503)
        url = f"{CLOUDFLARE_BASE}/{self.s.cloudflare_account_id}/ai/run/{self.s.embedding_model}"
        body = {**body, "dimensions": self.s.embedding_dimensions}
        try:
            res = await self.client.post(
                url,
                json=body,
                headers={"Authorization": f"Bearer {self.s.cloudflare_api_token.get_secret_value()}"},
                timeout=self.s.embedding_timeout_s,
            )
        except httpx.TimeoutException as exc:
            raise EmbeddingError("Embedding provider timed out", 504) from exc
        except httpx.HTTPError as exc:
            raise EmbeddingError("Could not reach the embedding provider", 502) from exc
        if res.status_code == 429:
            raise EmbeddingError("Embedding provider rate limit reached", 503)
        if res.status_code >= 400:
            # Never forward the provider's body: it can echo request details.
            raise EmbeddingError(f"Embedding provider error ({res.status_code})", 502)
        try:
            payload = res.json()
            payload = payload.get("result", payload)
            vector = payload["data"][0]["embedding"]
            vector = [float(x) for x in vector]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise EmbeddingError("Unexpected response from the embedding provider", 502) from exc
        if len(vector) != self.s.embedding_dimensions:
            raise EmbeddingError("Embedding provider returned an unexpected vector size", 502)
        return vector

    async def embed_text(self, text: str) -> list[float]:
        return await self._run({"input": [TEXT_PREFIX + text[: self.s.max_text_chars]]})

    async def fetch_image(self, url: str) -> tuple[bytes, str]:
        check_image_url(url, self.s.cloudinary_cloud_name)
        data = bytearray()
        try:
            # No redirects: a redirect could point somewhere we did not check.
            async with self.client.stream(
                "GET", url, follow_redirects=False, timeout=self.s.embedding_timeout_s
            ) as res:
                if res.status_code != 200:
                    raise EmbeddingError("Could not fetch the image", 502)
                mime = res.headers.get("content-type", "").split(";")[0].strip().lower()
                if mime not in _IMAGE_TYPES:
                    raise EmbeddingError("Stored file is not a supported image", 502)
                async for chunk in res.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > self.s.max_image_bytes:
                        raise EmbeddingError("Image is too large to analyse", 413)
        except httpx.HTTPError as exc:
            raise EmbeddingError("Could not fetch the image", 502) from exc
        return bytes(data), mime

    async def embed_image(self, url: str) -> list[float]:
        data, mime = await self.fetch_image(url)
        uri = f"data:{mime};base64,{base64.b64encode(data).decode()}"
        message = [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": uri}}]}]
        return await self._run({"messages": [message]})