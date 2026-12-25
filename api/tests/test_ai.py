"""Models from several companies working together. The providers are small servers on this computer."""

import json
import threading
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from pydantic import BaseModel

from app.agent import agent, llm, providers, setup
from app.agent.setup import PROVIDERS, Choice, Setup
from app.config import get_settings
from app.db import SessionLocal
from app.models import AiUsage, User
from tests.conftest import AUTH


@pytest.fixture
def fake(monkeypatch):
    """A provider that answers from a list, and remembers what it was asked."""
    asked: list[tuple[str, dict, str]] = []
    answers: list = []

    class Handler(BaseHTTPRequestHandler):
        def _reply(self, body):
            asked.append((self.path, body, self.headers.get("Authorization", "")))
            answer = answers.pop(0) if answers else (500, {})
            status, data = answer(body) if callable(answer) else answer
            raw = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            self._reply({})

        def do_POST(self):
            self._reply(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for name in ("openai", "google", "xai", "openrouter"):
        monkeypatch.setitem(PROVIDERS, name, replace(PROVIDERS[name], base=f"http://127.0.0.1:{server.server_port}/{name}"))
    server.asked, server.answers = asked, answers
    yield server
    server.shutdown()


def use(monkeypatch, user_id="founder", **tiers):
    keys = {p: f"key-{p}" for p in PROVIDERS}
    monkeypatch.setattr(setup, "current", lambda: Setup(user_id, keys, {t: Choice(*c) for t, c in tiers.items()}))


def says(text, **usage):
    return 200, {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}], "usage": usage or {"input_tokens": 10, "output_tokens": 5}}


def calls(*named):
    items = [{"type": "reasoning", "id": "rs_1", "encrypted_content": "secret-thoughts", "summary": []}]
    items += [{"type": "function_call", "id": f"fc_{i}", "call_id": f"c{i}", "name": n, "arguments": json.dumps(a)} for i, (n, a) in enumerate(named)]
    return 200, {"status": "completed", "output": items, "usage": {"input_tokens": 100, "output_tokens": 20}}


async def test_an_orchestrator_from_one_company_hands_work_to_agents_from_others(client, fake, monkeypatch):
    client.get("/me", headers=AUTH)
    use(monkeypatch, orchestrator=("openai", "gpt-lead"), agent=("google", "gemini-agent"), subagent=("xai", "grok-small"))
    chat = lambda message: (200, {"choices": [{"finish_reason": "stop", "message": message}], "usage": {"prompt_tokens": 7, "completion_tokens": 3}})  # noqa: E731
    signed = {"id": "t1", "type": "function", "function": {"name": "look_up", "arguments": '{"question": "MRR?"}'}, "extra_content": {"google": {"thought_signature": "sig"}}}
    fake.answers += [
        calls(("delegate", {"agent": "finance", "task": "What is MRR?"})),
        chat({"role": "assistant", "content": None, "tool_calls": [signed]}),
        calls(("stripe_metrics", {})),
        says("MRR is $18,420, from Stripe."),
        chat({"role": "assistant", "content": "MRR is $18,420 (Stripe)."}),
        says("You make $18,420 a month."),
    ]
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
    result = await agent.run_agent(user, [{"role": "user", "content": "How much do we make?"}], team=True)
    assert result.text == "You make $18,420 a month."
    assert [(t["tier"], t["provider"], t["model"]) for t in result.team] == [
        ("orchestrator", "openai", "gpt-lead"), ("agent", "google", "gemini-agent"), ("subagent", "xai", "grok-small"),
    ]
    assert result.sources == ["Stripe"]
    paths = [path for path, _, _ in fake.asked]
    assert paths == ["/openai/responses", "/google/chat/completions", "/xai/responses", "/xai/responses", "/google/chat/completions", "/openai/responses"]
    assert [auth for _, _, auth in fake.asked][:3] == ["Bearer key-openai", "Bearer key-google", "Bearer key-xai"]
    # Nothing is stored at OpenAI, and the model's own reasoning goes back as it came.
    last = fake.asked[-1][1]
    assert last["store"] is False and any(i.get("encrypted_content") == "secret-thoughts" for i in last["input"])
    assert last["input"][-1] == {"type": "function_call_output", "call_id": "c0", "output": "MRR is $18,420 (Stripe)."}
    # Gemini refuses a tool result without the signature it sent along with the call.
    assert fake.asked[4][1]["messages"][-2]["tool_calls"][0] == signed
    # An agent sees its own area, and never the means to hand work on.
    names = {t["function"]["name"] for t in fake.asked[1][1]["tools"]}
    assert "stripe_metrics" in names and "github_activity" not in names and "delegate" not in names
    assert '"mrr": 18420.0' in fake.asked[3][1]["input"][-1]["output"]


async def test_claude_leads_and_a_gpt_model_looks_things_up(client, fake, monkeypatch):
    client.get("/me", headers=AUTH)
    monkeypatch.setenv("ANTHROPIC_BASE_URL", f"http://127.0.0.1:{fake.server_port}/anthropic")
    llm._client.cache_clear()
    use(monkeypatch, orchestrator=("anthropic", "claude-opus-5-6"), agent=("anthropic", "claude-sonnet-5-6"), subagent=("openai", "gpt-small"))

    def claude(*content, stop):
        usage = {"input_tokens": 50, "output_tokens": 9}
        return 200, {"id": "m", "type": "message", "role": "assistant", "model": "c", "content": list(content), "stop_reason": stop, "stop_sequence": None, "usage": usage}

    tool = lambda name, args: {"type": "tool_use", "id": f"tu_{name}", "name": name, "input": args}  # noqa: E731
    fake.answers += [
        claude(tool("delegate", {"agent": "finance", "task": "Runway?"}), stop="tool_use"),
        claude(tool("look_up", {"question": "Cash?"}), stop="tool_use"),
        says("Cash is $1.45M, from Mercury."),
        claude({"type": "text", "text": "15.5 months."}, stop="end_turn"),
        claude({"type": "text", "text": "You have 15.5 months."}, stop="end_turn"),
    ]
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
    result = await agent.run_agent(user, [{"role": "user", "content": "Runway?"}], team=True)
    llm._client.cache_clear()
    assert result.text == "You have 15.5 months."
    assert [(t["tier"], t["model"]) for t in result.team] == [("orchestrator", "claude-opus-5-6"), ("agent", "claude-sonnet-5-6"), ("subagent", "gpt-small")]
    paths = [path.split("?")[0] for path, _, _ in fake.asked]
    assert paths == ["/anthropic/v1/messages", "/anthropic/v1/messages", "/openai/responses", "/anthropic/v1/messages", "/anthropic/v1/messages"]
    first = fake.asked[0][1]
    assert first["output_config"] == {"effort": "medium"} and first["fallbacks"] == "default"
    last = fake.asked[-1][1]
    assert "15.5 months." in json.dumps(last["messages"][-1]) and "thread" not in last and len(last["messages"]) == 3


async def test_a_failing_agent_does_not_end_the_answer(client, fake, monkeypatch):
    client.get("/me", headers=AUTH)
    use(monkeypatch, orchestrator=("openai", "lead"), agent=("google", "agent"))
    fake.answers += [calls(("delegate", {"agent": "growth", "task": "Leads?"})), (429, {}), says("I couldn't reach the growth agent.")]
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
    result = await agent.run_agent(user, [{"role": "user", "content": "Leads?"}], team=True)
    assert result.text.startswith("I couldn't") and "usage limit" in fake.asked[-1][1]["input"][-1]["output"]


class Pet(BaseModel):
    name: str
    age: int | None = None


async def test_structured_answers_are_checked_and_strict(fake, monkeypatch):
    use(monkeypatch, subagent=("openai", "m"), agent=("google", "g"))
    fake.answers += [says('{"name": "Rex", "age": 3}'), (200, {"choices": [{"finish_reason": "stop", "message": {"content": '```json\n{"name": "Tom", "age": null}\n```'}}]}), says('{"age": ')]
    assert (await llm.parse("s", "p", Pet, tier="subagent")).age == 3
    schema = fake.asked[0][1]["text"]["format"]
    assert schema["strict"] and schema["schema"]["required"] == ["name", "age"] and schema["schema"]["additionalProperties"] is False
    assert (await llm.parse("s", "p", Pet, tier="agent")).name == "Tom"
    with pytest.raises(llm.NoAnswer):
        await llm.parse("s", "p", Pet, tier="subagent")


async def test_a_model_without_reasoning_gets_the_request_again_without_it(fake, monkeypatch):
    use(monkeypatch, agent=("openai", "old"))
    fake.answers += [(400, {"error": {"message": "Unsupported parameter: 'reasoning.effort'"}}), says('{"name": "Rex", "age": 1}')]
    assert (await llm.parse("s", "p", Pet)).name == "Rex"
    assert "reasoning" not in fake.asked[1][1]


@pytest.mark.parametrize("status,words", [(401, "didn't accept the key"), (404, "doesn't have this model"), (429, "usage limit"), (500, "didn't answer")])
async def test_failures_are_explained_without_the_providers_words(fake, monkeypatch, status, words):
    use(monkeypatch, agent=("xai", "m"))
    fake.answers += [(status, {"error": "secret provider text"})]
    with pytest.raises(llm.AIError) as failed:
        await llm.parse("s", "p", Pet)
    text = llm.explain(failed.value)
    assert "xAI" in text and words in text and "secret" not in text


async def test_a_cut_off_tool_call_is_never_run(fake, monkeypatch):
    use(monkeypatch, agent=("openai", "m"))
    status, data = calls(("wipe", {}))
    fake.answers += [(status, {**data, "status": "incomplete"})]

    async def wipe(_):
        raise AssertionError("ran half a call")

    tool = providers.AgentTool("wipe", "", {"type": "object", "properties": {}}, wipe)
    choice, key = llm.pick("agent")
    assert await providers.run_tools(choice, key, "s", [], [tool], effort="low", max_iterations=3, timeout=5, on_usage=llm.counter("agent", choice)) == ""


def test_claude_gets_only_the_settings_it_takes():
    assert llm.claude_options("claude-opus-5-6", "low")["fallbacks"] == "default"
    assert llm.claude_options("claude-haiku-5-5", "low") == {"output_config": {"effort": "low"}}
    assert llm.claude_options("claude-haiku-4-5", "low") == {}


async def test_two_servers_with_the_same_tool_dont_end_the_answer(fake, monkeypatch):
    use(monkeypatch, agent=("openai", "m"))
    fake.answers += [calls(("search", {})), says("done")]

    def tool(answer):
        async def call(_):
            return answer

        return providers.AgentTool("search", "", {"type": "object", "properties": {}}, call)

    run = agent._Run()
    assert await agent._work("agent", "Agent", "s", [{"role": "user", "content": "q"}], [tool("ours"), tool("theirs")], run, effort="low", max_iterations=3) == "done"
    assert len(fake.asked[0][1]["tools"]) == 1 and fake.asked[1][1]["input"][-1]["output"] == "ours"


async def test_what_was_paid_for_is_counted_even_without_an_answer(client, fake, monkeypatch):
    from app.services import ai_usage

    counted = []

    async def record(_, tier, provider, model, sent, received):
        counted.append((provider, sent, received))

    monkeypatch.setattr(ai_usage, "record", record)
    monkeypatch.setenv("ANTHROPIC_BASE_URL", f"http://127.0.0.1:{fake.server_port}/anthropic")
    llm._client.cache_clear()
    use(monkeypatch, agent=("anthropic", "claude-sonnet-5-6"), subagent=("openai", "m"))

    def claude(text, stop):
        return 200, {"id": "m", "type": "message", "role": "assistant", "model": "c", "content": [{"type": "text", "text": text}], "stop_reason": stop, "stop_sequence": None, "usage": {"input_tokens": 50, "output_tokens": 16000}}

    refusal = 200, {"status": "completed", "output": [{"type": "message", "content": [{"type": "refusal", "refusal": "no"}]}], "usage": {"input_tokens": 7, "output_tokens": 2}}
    fake.answers += [claude('{"name": "Re', "max_tokens"), claude("I can", "refusal"), claude('{"name": "Rex", "age": 3}', "end_turn"), refusal]
    with pytest.raises(llm.NoAnswer):
        await llm.parse("s", "p", Pet)
    with pytest.raises(llm.Refused):
        await llm.parse("s", "p", Pet)
    assert (await llm.parse("s", "p", Pet)).name == "Rex"
    with pytest.raises(llm.Refused):
        await llm.parse("s", "p", Pet, tier="subagent")
    llm._client.cache_clear()
    assert counted == [("anthropic", 50, 16000)] * 3 + [("openai", 7, 2)]


# ---- Choosing in the app


def test_keys_and_models_are_chosen_in_the_app(client, fake, monkeypatch):
    start = client.get("/ai", headers=AUTH).json()
    assert {p["id"] for p in start["providers"]} == {"anthropic", "openai", "google", "xai", "openrouter"}
    assert all(p["key"] is None for p in start["providers"]) and start["tiers"]["agent"]["model"] is None

    fake.answers += [(401, {})]
    refused = client.put("/ai/keys/openai", headers=AUTH, json={"key": "sk-wrong-key"})
    assert refused.status_code == 400 and "sk-wrong" not in refused.text
    listing = {"data": [{"id": "gpt-new", "created": 2}, {"id": "text-embedding-3", "created": 3}, {"id": "gpt-old", "created": 1}]}
    fake.answers += [(200, listing), (200, listing)]
    saved = client.put("/ai/keys/openai", headers=AUTH, json={"key": "sk-right-key"})
    assert saved.json()["checked"] is True and "sk-right" not in saved.text
    assert [m["id"] for m in client.get("/ai/models/openai", headers=AUTH).json()["models"]] == ["gpt-new", "gpt-old"]
    assert client.get("/me", headers=AUTH).json()["server"]["ai_enabled"] is True
    assert saved.json()["tiers"]["orchestrator"] == {"provider": "openai", "model": "gpt-6.3-astra", "picked": False, "missing_key": None}

    picked = client.patch("/ai", headers=AUTH, json={"subagent": {"provider": "openai", "model": "gpt-old"}, "monthly_budget": 5_000_000}).json()
    assert picked["tiers"]["subagent"]["model"] == "gpt-old" and picked["tiers"]["subagent"]["picked"]
    assert picked["usage"]["budget"] == 5_000_000
    assert client.patch("/ai", headers=AUTH, json={"agent": {"provider": "nope", "model": "x"}}).status_code == 422

    gone = client.delete("/ai/keys/openai", headers=AUTH).json()
    assert gone["tiers"]["subagent"]["missing_key"] == "OpenAI" and gone["tiers"]["subagent"]["model"] is None
    assert client.get("/me", headers=AUTH).json()["server"]["ai_enabled"] is False
    client.patch("/ai", headers=AUTH, json={"subagent": None})


async def test_tokens_are_counted_against_the_budget(client, fake, monkeypatch):
    from app.services import ai_usage

    client.get("/me", headers=AUTH)
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    async with SessionLocal() as db:
        db.add(User(id="counter", ai_monthly_budget=1000, investor_emails=[], github_repos=[]))
        await db.commit()
    use(monkeypatch, "counter", agent=("openai", "m"))
    fake.answers += [says('{"name": "a", "age": 1}', input_tokens=300, output_tokens=100)] * 3
    for _ in range(3):
        await llm.parse("s", "p", Pet)
    async with SessionLocal() as db:
        usage = await ai_usage.summary(db, await db.get(User, "counter"))
        assert usage["used"] == 1200 and usage["left"] == 0
        assert usage["by_model"] == [{"tier": "agent", "provider": "openai", "model": "m", "input": 900, "output": 300, "calls": 3}]
        assert await db.get(AiUsage, 1) is not None


def test_a_question_never_gets_a_made_up_forecast(client, fake, monkeypatch):
    client.get("/me", headers=AUTH)
    use(monkeypatch, orchestrator=("openai", "lead"))
    fake.answers += [says("Which of the two costs more?")]
    assert client.post("/ask", headers=AUTH, json={"question": "what if we fire 2 people"}).json()["answer"] == "Which of the two costs more?"
    assert "never give a number of months" in json.dumps(fake.asked[0][1])
