"""Adapter for OpenAI and every server that speaks its Chat Completions API (vLLM, Ollama,
OpenRouter…). What differs between them is declared on the endpoint (`EndpointConfig`), never
guessed here: structured output mode, "strict" schemas, token counts while streaming.

Thin by design (docs/tasks/backend-llm.md section 2.1): no retries (the SDK's are off too),
no validation of the reply. Errors become `LlmError`; `LlmService` decides what to retry.
"""

import json
from collections.abc import AsyncGenerator, Mapping
from typing import Any

import httpx
import openai
from openai import AsyncOpenAI
from pydantic import BaseModel

from app.providers.llm.base import (
    JsonResult,
    LlmError,
    LlmRequest,
    Message,
    TextChunk,
    Usage,
)
from app.schemas.llm_config import EndpointConfig

PROVIDER = "openai_compat"
CHARS_PER_TOKEN = 3  # rough, on the low side so Vietnamese text is not under-counted
CONNECT_TIMEOUT_S = 10.0
COLD_CONNECT_TIMEOUT_S = 120.0  # an endpoint that scales to zero may need a cold start
SCHEMA_NAME = "output"


class OpenAICompat:
    name = PROVIDER

    def __init__(
        self,
        endpoint: EndpointConfig,
        env: Mapping[str, str],
        *,
        http_client: httpx.AsyncClient | None = None,  # tests pass one with a mock transport
    ):
        self._endpoint = endpoint
        headers = {name: env[var] for name, var in endpoint.headers_env.items()}
        connect_s = COLD_CONNECT_TIMEOUT_S if endpoint.scales_to_zero else CONNECT_TIMEOUT_S
        self._client = AsyncOpenAI(
            base_url=endpoint.base_url,
            # A local server needs no key, but the SDK refuses an empty one.
            api_key=env[endpoint.api_key_env] if endpoint.api_key_env else "not-needed",
            max_retries=0,
            default_headers=headers or None,
            timeout=openai.Timeout(600.0, connect=connect_s),
            http_client=http_client,
        )

    async def generate_json(self, req: LlmRequest, schema: type[BaseModel]) -> JsonResult:
        self._check_context(req)
        mode = self._endpoint.structured_output
        if mode == "none":
            raise LlmError("bad_request", "endpoint has no structured output")
        system = req.system
        if mode == "json_object":
            response_format: dict[str, Any] = {"type": "json_object"}
            system = _with_schema(system, schema)
        else:
            response_format = {
                "type": "json_schema",
                "json_schema": {
                    "name": SCHEMA_NAME,
                    "schema": to_provider_schema(schema, strict=bool(self._endpoint.strict_schema)),
                    "strict": bool(self._endpoint.strict_schema),
                },
            }
        try:
            res = await self._client.chat.completions.create(
                **self._params(req, system),
                response_format=response_format,  # type: ignore[arg-type]
            )
        except openai.OpenAIError as e:
            raise map_error(e) from None
        if not res.choices:
            raise LlmError("unavailable", "the API returned no choices")
        choice = res.choices[0]
        if choice.message.refusal:
            raise LlmError("refused", choice.message.refusal)
        if choice.finish_reason == "content_filter":
            raise LlmError("refused", "blocked by the content filter")
        return JsonResult(
            text=choice.message.content or "",
            usage=_usage(res.usage),
            model=res.model or req.model,
        )

    async def stream_text(self, req: LlmRequest) -> AsyncGenerator[TextChunk, None]:
        self._check_context(req)
        extra: dict[str, Any] = {}
        if self._endpoint.stream_usage:
            extra["stream_options"] = {"include_usage": True}
        try:
            stream = await self._client.chat.completions.create(
                **self._params(req, req.system), stream=True, **extra
            )
        except openai.OpenAIError as e:
            raise map_error(e) from None
        usage: Usage | None = None
        try:
            async for chunk in stream:
                if chunk.usage is not None:
                    usage = _usage(chunk.usage)
                if chunk.choices:
                    choice = chunk.choices[0]
                    if getattr(choice.delta, "refusal", None):
                        raise LlmError("refused", choice.delta.refusal)
                    if choice.delta.content:
                        yield TextChunk(text=choice.delta.content)
            # The usage chunk comes last, after the text: send it on its own.
            if usage is not None:
                yield TextChunk(text="", usage=usage)
        except openai.OpenAIError as e:
            raise map_error(e) from None
        finally:
            await stream.close()  # also on early close or cancel: releases the connection

    async def warmup(self) -> None:
        """Wake an endpoint that scales to zero: listing its models reaches the server, which
        starts the container. No-op for the others."""
        if not self._endpoint.scales_to_zero:
            return
        try:
            await self._client.models.list()
        except openai.OpenAIError as e:
            raise map_error(e) from None

    async def aclose(self) -> None:
        await self._client.close()

    def _params(self, req: LlmRequest, system: str) -> dict[str, Any]:
        params: dict[str, Any] = {
            "model": req.model,
            "messages": _messages(system, req.messages),
            "max_completion_tokens": req.max_output_tokens,
        }
        if req.temperature is not None:
            params["temperature"] = req.temperature
        return params

    def _check_context(self, req: LlmRequest) -> None:
        limit = self._endpoint.max_context_tokens
        if limit is None:
            return
        chars = len(req.system) + sum(len(m.content) for m in req.messages)
        estimate = chars // CHARS_PER_TOKEN + req.max_output_tokens
        if estimate > limit:
            raise LlmError(
                "bad_request", f"request too long: about {estimate} tokens, limit {limit}"
            )


def _messages(system: str, messages: list[Message]) -> list[dict[str, str]]:
    return [
        {"role": "system", "content": system},
        *({"role": m.role, "content": m.content} for m in messages),
    ]


def _usage(usage: Any) -> Usage:
    if usage is None:
        return Usage()
    return Usage(input_tokens=usage.prompt_tokens or 0, output_tokens=usage.completion_tokens or 0)


def _with_schema(system: str, schema: type[BaseModel]) -> str:
    """`json_object` mode only promises JSON: tell the model which JSON (section 2.5)."""
    text = json.dumps(to_provider_schema(schema, strict=False), ensure_ascii=False)
    return f"{system}\n\nReply with one JSON object that matches this JSON Schema:\n{text}"


def map_error(e: openai.OpenAIError) -> LlmError:
    """SDK error → `LlmError`. The reply body is kept short and never holds our prompt."""
    if isinstance(e, openai.APITimeoutError):
        return LlmError("timeout", "the API did not answer in time")
    if isinstance(e, openai.APIConnectionError):
        return LlmError("unavailable", "could not reach the API")
    if isinstance(e, openai.APIStatusError):
        status = e.status_code
        detail = f"HTTP {status}: {str(e.message)[:200]}"
        if status in (401, 403):
            return LlmError("auth", detail)
        if status == 429:
            return LlmError("rate_limited", detail)
        if status >= 500 or status in (408, 409):
            return LlmError("unavailable", detail)
        return LlmError("bad_request", detail)
    return LlmError("unavailable", type(e).__name__)


def to_provider_schema(model: type[BaseModel], *, strict: bool) -> dict[str, Any]:
    """JSON Schema for `model`. Strict (OpenAI): every property required and
    `additionalProperties: false` on every object; `X | None` stays `anyOf` with `null`.
    Not strict (vLLM…): the plain schema."""
    schema = model.model_json_schema()
    return _strictify(schema) if strict else schema


def _strictify(node: Any) -> Any:
    if isinstance(node, list):
        return [_strictify(n) for n in node]
    if not isinstance(node, dict):
        return node
    out = {k: _strictify(v) for k, v in node.items() if k != "default"}
    props = out.get("properties")
    if out.get("type") == "object" or isinstance(props, dict):
        out["additionalProperties"] = False
        out["required"] = list(props or {})
    return out
