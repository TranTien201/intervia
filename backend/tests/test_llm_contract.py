"""The same contract on every adapter (docs/tasks/backend-llm.md section 2.5): structured
output on all sample schemas, a stream with token counts, early close. Runs on the fake and on
`openai_compat` over a fake HTTP server; BE-3.7 adds `gemini`."""

import json

import httpx
import pytest

from app.providers.llm.base import LlmProvider
from app.providers.llm.fake import FakeLlm, minimal_output
from app.providers.llm.openai_compat import OpenAICompat
from app.schemas.llm_config import EndpointConfig
from app.scripts.llm_check import (
    SAMPLES,
    check_auth,
    check_cancel,
    check_stream,
    check_structured,
)


def fake_openai_server(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    if body.get("stream"):
        chunks = [
            {"choices": [{"index": 0, "delta": {"content": t}}]}
            for t in ("Bạn ", "từng ", "xử lý ", "sự kiện ", "thế nào?")
        ]
        chunks.append({"choices": [], "usage": {"prompt_tokens": 9, "completion_tokens": 5}})
        text = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, text=text, headers={"content-type": "text/event-stream"})
    reply = minimal_output(SAMPLES[0].schema).model_dump_json()
    return httpx.Response(
        200,
        json={
            "id": "1",
            "object": "chat.completion",
            "created": 1,
            "model": body["model"],
            "choices": [
                {
                    "index": 0,
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": reply},
                }
            ],
            "usage": {"prompt_tokens": 30, "completion_tokens": 20},
        },
    )


def make_openai() -> LlmProvider:
    endpoint = EndpointConfig(kind="openai_compat", base_url="http://x.test/v1", api_key_env="K")
    client = httpx.AsyncClient(transport=httpx.MockTransport(fake_openai_server))
    return OpenAICompat(endpoint, {"K": "sk"}, http_client=client)


@pytest.fixture(params=["fake", "openai_compat"])
def provider(request) -> LlmProvider:
    return FakeLlm() if request.param == "fake" else make_openai()


async def test_structured_output_on_every_sample_schema(provider):
    rows = await check_structured(provider, "m")
    assert [r.sample for r in rows] == [s.name for s in SAMPLES]
    assert all(r.ok_first_try for r in rows), rows


async def test_stream_reports_chunks_and_usage(provider):
    row = await check_stream(provider, "m")
    assert row.chars > 0 and row.usage_reported
    assert row.first_chunk_ms is not None


async def test_early_close_returns_cleanly(provider):
    assert await check_cancel(provider, "m")


async def test_wrong_key_is_reported_as_auth(monkeypatch):
    """`check_auth` builds its adapter with a wrong key; the server rejects it with 401."""
    import app.providers.llm as llm

    def reject(request):
        return httpx.Response(401, json={"error": {"message": "bad key"}})

    def build(name, endpoint, env):
        client = httpx.AsyncClient(transport=httpx.MockTransport(reject))
        return OpenAICompat(endpoint, env, http_client=client)

    monkeypatch.setattr(llm, "create_provider", build)
    endpoint = EndpointConfig(kind="openai_compat", base_url="http://x.test/v1", api_key_env="K")
    assert await check_auth("o", endpoint, "m") == "ok"
