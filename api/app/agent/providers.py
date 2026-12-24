"""Models from OpenAI, Google, xAI and OpenRouter: structured answers, and a tool loop.

Claude goes through Anthropic's own SDK in llm.py. The others speak one of two HTTP dialects. OpenAI's newest models
only take tools through the Responses API, which xAI has too. Google and OpenRouter speak Chat Completions.
Nothing is stored at the provider: each request carries the whole conversation, with the model's own turns sent
back exactly as they came, because they hold reasoning the next turn needs.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import httpx
from pydantic import BaseModel

from .setup import PROVIDERS, Choice, PlanToken, current


class AIError(RuntimeError):
    """An AI provider other than Anthropic failed. Never holds the provider's own words."""

    def __init__(self, provider: str, kind: str, status: int | None = None):
        super().__init__(f"{PROVIDERS[provider].name}: {kind}")
        self.provider = PROVIDERS[provider].name
        self.kind = kind  # key | limit | timeout | offline | model | refused | plan_limit | plan_off | signin | other
        self.status = status


@dataclass
class AgentTool:
    """A tool any model can call. `call` answers in text and never raises for a bad request."""

    name: str
    description: str
    schema: dict[str, Any]
    call: Callable[[dict[str, Any]], Awaitable[str]]
    label: str = ""  # where the answer came from, for the founder


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0


OnUsage = Callable[[Usage], Awaitable[None]]


async def _request(method: str, provider: str, key: str, path: str, timeout: float, body: dict[str, Any] | None = None) -> dict[str, Any]:
    if not key.isascii() or not key.isprintable():
        raise AIError(provider, "key")
    if isinstance(key, PlanToken) and path == "/responses":
        return await _with_plan(provider, key, path, timeout, body or {})
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.request(method, f"{PROVIDERS[provider].base}{path}", headers={"Authorization": f"Bearer {key}"}, json=body)
    except httpx.TimeoutException:
        raise AIError(provider, "timeout") from None
    except httpx.HTTPError:
        raise AIError(provider, "offline") from None
    if resp.status_code == 400 and body and _drop_effort(body, resp.text):
        return await _request(method, provider, key, path, timeout, body)
    if resp.status_code >= 400:
        # Google answers a wrong key with 400.
        wrong_key = resp.status_code in (401, 403) or (resp.status_code == 400 and "api key" in resp.text.lower())
        kind = ("signin" if isinstance(key, PlanToken) else "key") if wrong_key else {404: "model", 429: "limit", 402: "limit"}.get(resp.status_code, "other")
        print(f"[ai] {provider} {path} {resp.status_code}")
        raise AIError(provider, kind, resp.status_code)
    try:
        data = resp.json()
    except ValueError:
        raise AIError(provider, "other", resp.status_code) from None
    if not isinstance(data, dict):
        raise AIError(provider, "other", resp.status_code)
    return data


# ---- With a ChatGPT sign-in in place of a key ----

PLAN_ERRORS = {
    "subscription_sharing_usage_limit_exceeded": "plan_limit",
    "subscription_sharing_user_not_eligible": "plan_off",
    "chatpass_v2_scope_not_authorized": "plan_off",
    "subscription_sharing_invalid_user": "signin",
}


async def _with_plan(provider: str, key: PlanToken, path: str, timeout: float, body: dict[str, Any]) -> dict[str, Any]:
    """A token lasts an hour, and renewing it can end the one an answer started with. Then the answer goes on with the new one."""
    now = current()
    held = now.saved.get(provider)
    token = held if isinstance(held, PlanToken) else key
    try:
        return await _stream(provider, token, path, timeout, body)
    except AIError as exc:
        if exc.kind != "signin" or not now.user_id:
            raise
        from ..integrations import signin

        found = await signin.replace(now.user_id, provider, str(token))
        if not found:
            raise
    fresh = PlanToken(found)
    fresh.models = token.models
    now.saved[provider] = fresh
    return await _stream(provider, fresh, path, timeout, body)


def _for_plan(body: dict[str, Any]) -> dict[str, Any]:
    """What a plan takes: no limit on the answer, and tools only inside a group."""
    out = {k: v for k, v in body.items() if k != "max_output_tokens"} | {"stream": True}
    if out.get("tools"):
        out["tools"] = [{"type": "namespace", "name": "fundaos", "description": "What FundaOS can look up for the founder.", "tools": out["tools"]}]
    return out


def _code(error: Any) -> str:
    return str(error.get("code") or "") if isinstance(error, dict) else ""


async def _stream(provider: str, key: str, path: str, timeout: float, body: dict[str, Any]) -> dict[str, Any]:
    """The same request as `_request`, for a ChatGPT plan. It only answers in a stream, which is read to its end here."""
    items: list[dict[str, Any]] = []
    headers = {"Authorization": f"Bearer {key}", "Accept": "text/event-stream"}
    try:
        async with asyncio.timeout(timeout), httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", f"{PROVIDERS[provider].base}{path}", headers=headers, json=_for_plan(body)) as resp:
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode(errors="replace")
                    if resp.status_code == 400 and (_drop_effort(body, raw) or _drop_unsupported(body, raw)):
                        return await _stream(provider, key, path, timeout, body)
                    try:
                        code = _code(json.loads(raw).get("error"))
                    except (ValueError, AttributeError):
                        code = ""
                    print(f"[ai] {provider} plan {path} {resp.status_code} {code[:60]}")
                    kind = PLAN_ERRORS.get(code) or {401: "signin", 403: "plan_off", 404: "model", 429: "limit"}.get(resp.status_code, "other")
                    raise AIError(provider, kind, resp.status_code)
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    try:
                        event = json.loads(line[5:])
                    except ValueError:
                        continue
                    kind = event.get("type")
                    if kind == "response.output_item.done" and isinstance(event.get("item"), dict):
                        items.append(event["item"])
                    elif kind in ("response.completed", "response.incomplete"):
                        done = event.get("response") or {}
                        return {**done, "output": done.get("output") or items}
                    elif kind in ("response.failed", "error"):
                        code = _code((event.get("response") or {}).get("error")) or _code(event)
                        print(f"[ai] {provider} plan {path} failed {code[:60]}")
                        raise AIError(provider, PLAN_ERRORS.get(code, "other"))
    except (httpx.TimeoutException, TimeoutError):
        raise AIError(provider, "timeout") from None
    except httpx.HTTPError:
        raise AIError(provider, "offline") from None
    raise AIError(provider, "other")  # it ended without saying it was done


def _drop_unsupported(body: dict[str, Any], why: str) -> bool:
    """A plan doesn't take every setting a key does. Only ones the answer doesn't depend on are left out."""
    try:
        error = json.loads(why).get("error") or {}
    except (ValueError, AttributeError):
        return False
    name = str(error.get("param") or "").split(".")[0]
    return name in ("include", "reasoning") and body.pop(name, None) is not None


def _drop_effort(body: dict[str, Any], why: str) -> bool:
    """Not every model takes a reasoning effort. True when it was removed, so the request is worth another try."""
    if not re.search(r"reasoning|effort|encrypted", why, re.I):
        return False
    removed = [body.pop(k, None) for k in ("reasoning", "reasoning_effort", "include")]
    return any(removed)


def strict_schema(schema: type[BaseModel]) -> dict[str, Any]:
    """The model's JSON schema the way strict mode wants it: every field required, nothing extra."""

    def fix(node: Any) -> Any:
        if isinstance(node, list):
            return [fix(n) for n in node]
        if not isinstance(node, dict):
            return node
        out = {k: ({name: fix(v) for name, v in value.items()} if k in ("properties", "$defs") else fix(value)) for k, value in node.items() if k != "default"}
        if "properties" in out:
            out["required"] = list(out["properties"])
            out["additionalProperties"] = False
        return out

    return fix(schema.model_json_schema())


def _json_text(text: str) -> str:
    found = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", text, re.S)
    return found[1] if found else text


# ---- One turn, in each dialect ----


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass
class Turn:
    text: str
    calls: list[ToolCall]


class _Responses:
    """OpenAI's Responses API, without anything stored on their side."""

    def __init__(self, choice: Choice, system: str, messages: list[dict[str, Any]], effort: str):
        self.items: list[dict[str, Any]] = [{"role": m["role"], "content": m["content"]} for m in messages]
        self.body = {
            "model": choice.model,
            "instructions": system,
            "store": False,
            "include": ["reasoning.encrypted_content"],
            "reasoning": {"effort": effort},
            "max_output_tokens": 16000,
        }
        self.path = "/responses"

    def with_schema(self, schema: type[BaseModel]) -> None:
        self.body["text"] = {"format": {"type": "json_schema", "name": schema.__name__, "schema": strict_schema(schema), "strict": True}}

    def with_tools(self, tools: list[AgentTool]) -> None:
        self.body["tools"] = [{"type": "function", "name": t.name, "description": t.description, "parameters": t.schema, "strict": False} for t in tools]

    def request(self) -> dict[str, Any]:
        self.body["input"] = self.items
        return self.body

    @staticmethod
    def used(data: dict[str, Any]) -> Usage:
        used = data.get("usage") or {}
        return Usage(used.get("input_tokens") or 0, used.get("output_tokens") or 0)

    def read(self, provider: str, data: dict[str, Any]) -> Turn:
        output = data.get("output") or []
        self.items += output
        parts = [p for item in output if item.get("type") == "message" for p in item.get("content") or []]
        if any(p.get("type") == "refusal" for p in parts):
            raise AIError(provider, "refused")
        done = data.get("status") in (None, "completed")  # a cut-off answer may hold half a call
        calls = [ToolCall(i["call_id"], i["name"], i.get("arguments") or "{}") for i in output if done and i.get("type") == "function_call"]
        return Turn("".join(p.get("text", "") for p in parts), calls)

    def answer(self, call: ToolCall, text: str) -> None:
        self.items.append({"type": "function_call_output", "call_id": call.id, "output": text})


class _Chat:
    """Chat Completions, the dialect most other providers understand."""

    def __init__(self, choice: Choice, system: str, messages: list[dict[str, Any]], effort: str):
        self.items: list[dict[str, Any]] = [{"role": "system", "content": system}, *({"role": m["role"], "content": m["content"]} for m in messages)]
        self.body: dict[str, Any] = {"model": choice.model, "max_tokens": 16000}
        if choice.provider == "google":
            self.body["reasoning_effort"] = effort
        self.path = "/chat/completions"

    def with_schema(self, schema: type[BaseModel]) -> None:
        self.body["response_format"] = {"type": "json_schema", "json_schema": {"name": schema.__name__, "schema": strict_schema(schema), "strict": True}}

    def with_tools(self, tools: list[AgentTool]) -> None:
        self.body["tools"] = [{"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.schema}} for t in tools]

    def request(self) -> dict[str, Any]:
        self.body["messages"] = self.items
        return self.body

    @staticmethod
    def used(data: dict[str, Any]) -> Usage:
        used = data.get("usage") or {}
        return Usage(used.get("prompt_tokens") or 0, used.get("completion_tokens") or 0)

    def read(self, provider: str, data: dict[str, Any]) -> Turn:
        first = (data.get("choices") or [{}])[0]
        message = first.get("message") or {}
        if message.get("refusal") or first.get("finish_reason") == "content_filter":
            raise AIError(provider, "refused")
        self.items.append({k: v for k, v in message.items() if v is not None} | {"role": "assistant"})
        calls = [] if first.get("finish_reason") == "length" else message.get("tool_calls") or []
        return Turn(message.get("content") or "", [ToolCall(c["id"], c["function"]["name"], c["function"].get("arguments") or "{}") for c in calls])

    def answer(self, call: ToolCall, text: str) -> None:
        self.items.append({"role": "tool", "tool_call_id": call.id, "content": text})


def _talk(choice: Choice, system: str, messages: list[dict[str, Any]], effort: str) -> _Responses | _Chat:
    kind = _Responses if PROVIDERS[choice.provider].style == "responses" else _Chat
    return kind(choice, system, messages, effort)


async def _turn(talk: _Responses | _Chat, choice: Choice, key: str, timeout: float, on_usage: OnUsage) -> Turn:
    data = await _request("POST", choice.provider, key, talk.path, timeout, talk.request())
    try:
        await on_usage(talk.used(data))  # a refusal costs tokens too
        return talk.read(choice.provider, data)
    except (KeyError, IndexError, TypeError, AttributeError):
        raise AIError(choice.provider, "other") from None


async def structured(choice: Choice, key: str, system: str, prompt: str, schema: type[BaseModel], *, effort: str, timeout: float, on_usage: OnUsage) -> str:
    """The model's answer as JSON text for `schema`. The caller validates it."""
    talk = _talk(choice, system, [{"role": "user", "content": prompt}], effort)
    talk.with_schema(schema)
    return _json_text((await _turn(talk, choice, key, timeout, on_usage)).text)


async def run_one(tools: dict[str, AgentTool], call: ToolCall) -> str:
    tool = tools.get(call.name)
    if not tool:
        return json.dumps({"error": f"There is no tool called {call.name}."})
    try:
        arguments = json.loads(call.arguments)
        if not isinstance(arguments, dict):
            raise ValueError
    except ValueError:
        return json.dumps({"error": "The arguments weren't a JSON object. Call it again."})
    return await tool.call(arguments)


async def run_tools(
    choice: Choice,
    key: str,
    system: str,
    messages: list[dict[str, Any]],
    tools: list[AgentTool],
    *,
    effort: str,
    max_iterations: int,
    timeout: float,
    on_usage: OnUsage,
) -> str:
    """Let the model call tools until it answers."""
    talk = _talk(choice, system, messages, effort)
    if tools:
        talk.with_tools(tools)
    by_name = {t.name: t for t in tools}
    for i in range(max_iterations):
        if tools and i == max_iterations - 1:
            talk.body["tool_choice"] = "none"  # out of turns: answer with what there is
        turn = await _turn(talk, choice, key, timeout, on_usage)
        if not turn.calls:
            return turn.text.strip()
        answers = await asyncio.gather(*(run_one(by_name, c) for c in turn.calls))
        for call, text in zip(turn.calls, answers, strict=True):
            talk.answer(call, text)
    return turn.text.strip()


# ---- The models a key can use ----

# These lists mix chat models with ones that make pictures, sound or search vectors.
_NOT_CHAT = re.compile(
    r"embed|image|imagine|audio|realtime|tts|whisper|transcribe|moderation|dall-e|sora|veo|imagen|video|live|aqa|babbage|davinci|instruct|computer-use|robotics|native|search|guard|lyria|omni",
    re.I,
)


async def list_models(provider: str, key: str) -> list[dict[str, str]]:
    """Chat models this key can use, newest first where the provider says when. Raises AIError when the key is wrong."""
    if provider == "openrouter":
        await _request("GET", provider, key, "/key", 15)  # its list of models is public, so it proves nothing
    data = await _request("GET", provider, key, "/models", 20)
    if isinstance(key, PlanToken):  # what this ChatGPT account can use, in OpenAI's order
        rows = [m for m in data.get("models") or [] if isinstance(m, dict) and m.get("slug") and m.get("visibility") == "list"]
        return [{"id": str(m["slug"]), "name": str(m.get("display_name") or m["slug"])} for m in rows]
    rows = [m for m in data.get("data") or [] if isinstance(m, dict) and m.get("id")]
    rows.sort(key=lambda m: m.get("created") or 0, reverse=True)
    out = []
    for m in rows:
        model = str(m["id"]).removeprefix("models/")
        if not _NOT_CHAT.search(model):
            out.append({"id": model, "name": str(m.get("name") or model)})
    return out
