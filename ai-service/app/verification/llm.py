"""OpenRouter chat completions with a JSON schema. Errors are generic: provider bodies can echo prompts."""

import json

import httpx

from ..config import Settings

URL = "https://openrouter.ai/api/v1/chat/completions"


class VerificationError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


class OpenRouterLLM:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.s = settings
        self.client = client

    async def complete_json(self, system: str, user: str, name: str, schema: dict) -> dict:
        key = self.s.openrouter_api_key.get_secret_value()
        if not (key and self.s.verify_model):
            raise VerificationError("The verification model is not configured", 503)
        provider = {"require_parameters": True, "data_collection": "deny"}
        if self.s.openrouter_zdr:
            provider["zdr"] = True
        body = {
            "model": self.s.verify_model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0,
            "max_tokens": self.s.verify_max_tokens,
            "response_format": {"type": "json_schema", "json_schema": {"name": name, "strict": True, "schema": schema}},
            "provider": provider,
        }
        try:
            res = await self.client.post(
                URL, json=body, headers={"Authorization": f"Bearer {key}"}, timeout=self.s.openrouter_timeout_s
            )
        except httpx.TimeoutException as exc:
            raise VerificationError("The verification model timed out", 504) from exc
        except httpx.HTTPError as exc:
            raise VerificationError("Could not reach the verification model", 502) from exc
        if res.status_code in (402, 429):  # out of credit, or rate limited: try again later
            raise VerificationError("The verification model is busy or unavailable", 503)
        if res.status_code >= 400:
            raise VerificationError(f"Verification model error ({res.status_code})", 502)
        try:
            choice = res.json()["choices"][0]
            if choice.get("finish_reason") == "length":
                raise VerificationError("The verification model ran out of room before answering", 502)
            parsed = json.loads(choice["message"]["content"])
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise VerificationError("The verification model returned an unusable answer", 502) from exc
        if not isinstance(parsed, dict):
            raise VerificationError("The verification model returned an unusable answer", 502)
        return parsed
