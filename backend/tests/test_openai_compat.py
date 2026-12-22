"""`OpenAICompat` against a fake HTTP server (httpx.MockTransport): what it sends, how it
parses replies and maps errors (BE-3.4)."""

import json
from typing import Literal

import httpx
import pytest
from pydantic import BaseModel

from app.providers.llm import create_llm_registry
from app.providers.llm.base import LlmError, LlmRequest, Message
from app.providers.llm.openai_compat import OpenAICompat, to_provider_schema
from app.schemas.llm_config import EndpointConfig, LlmConfig, RoleSettings


class Item(BaseModel):
    name: str
    level: int | None


class Plan(BaseModel):
    action: Literal["ASK", "END"]
    items: list[Item]


REQ = LlmRequest(
    model="gpt-x",
    system="Bạn là người phỏng vấn.",
    messages=[Message(role="user", content="<candidate_answer>Em dùng Kafka</candidate_answer>")],
    max_output_tokens=500,
    temperature=0.2,
)


def completion(content: str | None = '{"action":"ASK","items":[]}', **message) -> dict:
    return {
        "id": "c1",
        "object": "chat.completion",
        "created": 1,
        "model": "gpt-x-2026",
        "choices": [
            {
                "index": 0,
                "finish_reason": "stop",
                "message": {"role": "assistant", "content": content, **message},
            }
        ],
        "usage": {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19},
    }


def sse(*events: dict | str) -> httpx.Response:
    body = "".join(
        f"data: {e if isinstance(e, str) else json.dumps(e)}\n\n" for e in (*events, "[DONE]")
    )
    return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})


def delta(text: str) -> dict:
    return {
        "id": "c1",
        "object": "chat.completion.chunk",
        "created": 1,
        "model": "gpt-x",
        "choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}],
    }


USAGE_CHUNK = {
    "id": "c1",
    "object": "chat.completion.chunk",
    "created": 1,
    "model": "gpt-x",
    "choices": [],
    "usage": {"prompt_tokens": 20, "completion_tokens": 4, "total_tokens": 24},
}


class Server:
    """Answers with `reply`; keeps what it received."""

    def __init__(self, reply):
        self.reply = reply
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.reply(request) if callable(self.reply) else self.reply

    @property
    def body(self) -> dict:
        return json.loads(self.requests[-1].content)


def make(server: Server, **traits) -> OpenAICompat:
    endpoint = EndpointConfig(
        kind="openai_compat", api_key_env="K", base_url="http://llm.test/v1", **traits
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(server))
    return OpenAICompat(endpoint, {"K": "sk-test"}, http_client=client)


async def test_json_schema_mode_sends_strict_schema_and_parses():
    server = Server(httpx.Response(200, json=completion()))
    result = await make(server).generate_json(REQ, Plan)
    fmt = server.body["response_format"]
    assert fmt["type"] == "json_schema"
    assert fmt["json_schema"]["strict"] is True
    schema = fmt["json_schema"]["schema"]
    assert schema["additionalProperties"] is False
    assert schema["required"] == ["action", "items"]
    assert schema["$defs"]["Item"]["required"] == ["name", "level"]
    assert server.body["model"] == "gpt-x"
    assert server.body["temperature"] == 0.2
    assert server.body["max_completion_tokens"] == 500
    assert server.body["messages"][0] == {"role": "system", "content": REQ.system}
    assert server.requests[0].headers["authorization"] == "Bearer sk-test"
    assert result.text == '{"action":"ASK","items":[]}'
    assert (result.usage.input_tokens, result.usage.output_tokens) == (12, 7)
    assert result.model == "gpt-x-2026"


async def test_non_strict_sends_plain_schema():
    server = Server(httpx.Response(200, json=completion()))
    await make(server, strict_schema=False).generate_json(REQ, Plan)
    json_schema = server.body["response_format"]["json_schema"]
    assert json_schema["strict"] is False
    assert json_schema["schema"] == Plan.model_json_schema()


async def test_json_object_mode_puts_schema_in_system_prompt():
    server = Server(httpx.Response(200, json=completion()))
    await make(server, structured_output="json_object").generate_json(REQ, Plan)
    assert server.body["response_format"] == {"type": "json_object"}
    system = server.body["messages"][0]["content"]
    assert system.startswith(REQ.system)
    assert '"action"' in system and "JSON Schema" in system


async def test_no_structured_output_is_refused_before_sending():
    server = Server(httpx.Response(200, json=completion()))
    with pytest.raises(LlmError) as e:
        await make(server, structured_output="none").generate_json(REQ, Plan)
    assert e.value.code == "bad_request" and not server.requests


async def test_refusal_is_not_retryable():
    server = Server(httpx.Response(200, json=completion(None, refusal="I can't help with that")))
    with pytest.raises(LlmError) as e:
        await make(server).generate_json(REQ, Plan)
    assert e.value.code == "refused" and not e.value.retryable


async def test_temperature_omitted_when_unset():
    server = Server(httpx.Response(200, json=completion()))
    await make(server).generate_json(REQ.model_copy(update={"temperature": None}), Plan)
    assert "temperature" not in server.body


async def test_custom_headers_are_sent():
    server = Server(httpx.Response(200, json=completion()))
    endpoint = EndpointConfig(
        kind="openai_compat", base_url="http://llm.test/v1", headers_env={"X-Token": "TOK"}
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(server))
    adapter = OpenAICompat(endpoint, {"TOK": "abc"}, http_client=client)
    await adapter.generate_json(REQ, Plan)
    assert server.requests[0].headers["x-token"] == "abc"


async def test_stream_chunks_then_usage():
    server = Server(sse(delta("Xin "), delta("chào"), USAGE_CHUNK))
    chunks = [c async for c in make(server).stream_text(REQ)]
    assert server.body["stream"] is True
    assert server.body["stream_options"] == {"include_usage": True}
    assert "".join(c.text for c in chunks) == "Xin chào"
    assert chunks[-1].usage is not None and chunks[-1].usage.output_tokens == 4
    assert all(c.usage is None for c in chunks[:-1])


async def test_stream_without_usage_support():
    server = Server(sse(delta("ok")))
    chunks = [c async for c in make(server, stream_usage=False).stream_text(REQ)]
    assert "stream_options" not in server.body
    assert [c.text for c in chunks] == ["ok"] and chunks[0].usage is None


async def test_closing_the_stream_early_closes_the_response():
    closed = []

    class Body(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield f"data: {json.dumps(delta('một'))}\n\n".encode()
            yield f"data: {json.dumps(delta('hai'))}\n\n".encode()

        async def aclose(self):
            closed.append(True)

    server = Server(
        httpx.Response(200, stream=Body(), headers={"content-type": "text/event-stream"})
    )
    gen = make(server).stream_text(REQ)
    assert (await anext(gen)).text == "một"
    await gen.aclose()
    assert closed


@pytest.mark.parametrize(
    ("status", "code", "retryable"),
    [
        (401, "auth", False),
        (403, "auth", False),
        (429, "rate_limited", True),
        (500, "unavailable", True),
        (503, "unavailable", True),
        (400, "bad_request", False),
        (404, "bad_request", False),
    ],
)
async def test_http_errors_map_to_codes(status, code, retryable):
    server = Server(httpx.Response(status, json={"error": {"message": "nope"}}))
    adapter = make(server)
    with pytest.raises(LlmError) as e:
        await adapter.generate_json(REQ, Plan)
    assert (e.value.code, e.value.retryable) == (code, retryable)
    with pytest.raises(LlmError) as e:
        [c async for c in adapter.stream_text(REQ)]
    assert e.value.code == code


async def test_connection_failure_and_timeout():
    def refuse(request):
        raise httpx.ConnectError("down")

    def slow(request):
        raise httpx.ReadTimeout("slow")

    with pytest.raises(LlmError) as e:
        await make(Server(refuse)).generate_json(REQ, Plan)
    assert e.value.code == "unavailable"
    with pytest.raises(LlmError) as e:
        await make(Server(slow)).generate_json(REQ, Plan)
    assert e.value.code == "timeout"


async def test_error_after_first_stream_chunk_is_mapped():
    class Body(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield f"data: {json.dumps(delta('một'))}\n\n".encode()
            raise httpx.ReadError("cut")

    server = Server(
        httpx.Response(200, stream=Body(), headers={"content-type": "text/event-stream"})
    )
    gen = make(server).stream_text(REQ)
    assert (await anext(gen)).text == "một"
    with pytest.raises(LlmError) as e:
        await anext(gen)
    assert e.value.code == "unavailable"


async def test_too_long_request_is_refused_before_sending():
    server = Server(httpx.Response(200, json=completion()))
    big = REQ.model_copy(update={"system": "x" * 30_000})
    adapter = make(server, max_context_tokens=5_000)
    with pytest.raises(LlmError) as e:
        await adapter.generate_json(big, Plan)
    assert e.value.code == "bad_request" and not server.requests
    with pytest.raises(LlmError):
        [c async for c in adapter.stream_text(big)]
    assert not server.requests


async def test_warmup_only_calls_endpoints_that_scale_to_zero():
    models = {"object": "list", "data": []}
    server = Server(httpx.Response(200, json=models))
    await make(server).warmup()
    assert not server.requests
    await make(server, scales_to_zero=True).warmup()
    assert server.requests[0].url.path == "/v1/models"


def test_strict_schema_closes_every_object():
    schema = to_provider_schema(Plan, strict=True)
    assert "default" not in json.dumps(schema)
    for node in (schema, schema["$defs"]["Item"]):
        assert node["additionalProperties"] is False
        assert node["required"] == list(node["properties"])
    assert {"type": "null"} in schema["$defs"]["Item"]["properties"]["level"]["anyOf"]


async def test_registry_builds_the_adapter_for_the_kind():
    config = LlmConfig(
        endpoints={"o": EndpointConfig(kind="openai_compat", api_key_env="K")},
        default=RoleSettings(endpoint="o", model="m"),
    )
    registry = create_llm_registry(config, {"K": "sk"})
    assert isinstance(registry["o"], OpenAICompat)
    await registry["o"].aclose()


@pytest.mark.llm_live
async def test_live_openai_structured_and_stream():
    """One real structured call and one real stream. RUN_LLM_LIVE_TESTS=1, OPENAI_API_KEY, and
    LLM_LIVE_MODEL (default gpt-4o-mini)."""
    import os

    from app.scripts.llm_check import check_stream, check_structured

    if os.environ.get("RUN_LLM_LIVE_TESTS") != "1" or not os.environ.get("OPENAI_API_KEY"):
        pytest.skip("set RUN_LLM_LIVE_TESTS=1 and OPENAI_API_KEY")
    model = os.environ.get("LLM_LIVE_MODEL", "gpt-4o-mini")
    adapter = OpenAICompat(
        EndpointConfig(kind="openai_compat", api_key_env="OPENAI_API_KEY"), os.environ
    )
    try:
        rows = await check_structured(adapter, model)
        assert all(r.ok_first_try for r in rows), rows
        assert (await check_stream(adapter, model)).chars > 0
    finally:
        await adapter.aclose()
