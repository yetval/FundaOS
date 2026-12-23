"""The FundaOS agent: a model with tool use over MCP tools.

The agent connects to FundaOS's own in-process MCP server plus any external MCP
servers from MCP_SERVERS, converts their tools for the Messages API, and lets the
SDK's tool runner drive the loop.
"""

from __future__ import annotations

from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from anthropic.lib.tools.mcp import async_mcp_tool
from mcp import Client

from ..config import get_settings
from ..models import User
from . import llm
from .toolbox import TOOL_LABELS, FounderContext, build_server

SYSTEM = """You are the chief of staff inside FundaOS, a desktop command center for a startup founder.
You can read the founder's inbox, Stripe revenue, GitHub activity and website uptime through tools.

How to work:
- Use tools to get real numbers and facts. Never invent metrics, customers, commits or emails.
- If a source is not connected, say which one and work with what you have.
- Be brief and concrete. Lead with the answer, then the evidence.
- When you cite something, name where it came from (for example "Stripe", "PR #142", "email from Dana").
- You cannot send email or change anything. When the founder should act, say what you recommend.

Company: {company}. Today is {today}."""


@dataclass
class AgentResult:
    text: str
    sources: list[str] = field(default_factory=list)
    tool_calls: list[dict[str, Any]] = field(default_factory=list)


def founder_context(user: User) -> FounderContext:
    return FounderContext(
        user_id=user.id,
        company_name=user.company_name,
        cash_on_hand=user.cash_on_hand,
        monthly_expenses=user.monthly_expenses,
        github_repos=list(user.github_repos or []),
    )


def system_prompt(user: User, extra: str | None = None) -> str:
    text = SYSTEM.format(
        company=user.company_name or "the founder's startup",
        today=datetime.now(timezone.utc).strftime("%A %B %d, %Y"),
    )
    if user.voice_notes:
        text += f"\n\nThe founder's writing style: {user.voice_notes}"
    if extra:
        text += f"\n\n{extra}"
    return text


async def run_agent(
    user: User,
    messages: list[dict[str, Any]],
    *,
    extra_system: str | None = None,
    effort: str = "medium",
    max_iterations: int = 12,
) -> AgentResult:
    settings = get_settings()
    async with AsyncExitStack() as stack:
        tools = []
        own = await stack.enter_async_context(Client(build_server(founder_context(user))))
        for tool in (await own.list_tools()).tools:
            tools.append(async_mcp_tool(tool, own.session))
        for spec in settings.external_mcp_servers:
            try:
                ext = await stack.enter_async_context(Client(spec["url"]))
                for tool in (await ext.list_tools()).tools:
                    tools.append(async_mcp_tool(tool, ext.session))
            except Exception as exc:  # one broken connector should not take the agent down
                print(f"[agent] MCP server {spec.get('name') or spec['url']} unavailable: {exc.__class__.__name__}")

        runner = llm.client().beta.messages.tool_runner(
            model=llm.model(),
            max_tokens=16000,
            system=system_prompt(user, extra_system),
            messages=messages,
            tools=tools,
            output_config={"effort": effort},
            betas=[llm.FALLBACK_BETA],
            fallbacks="default",
            max_iterations=max_iterations,
        )
        calls: list[dict[str, Any]] = []
        final = None
        failure: Exception | None = None
        try:
            async for message in runner:
                final = message
                for block in message.content:
                    if block.type == "tool_use":
                        calls.append({"name": block.name, "input": block.input})
        except llm.ERRORS as exc:  # raised below: leaving the MCP client with it would wrap it in an ExceptionGroup
            failure = exc

    if failure is not None:
        raise failure
    if final is None:
        return AgentResult(text="")
    if final.stop_reason == "refusal":
        raise llm.Refused("The model declined this request")
    text = "".join(b.text for b in final.content if b.type == "text").strip()
    sources: list[str] = []
    for call in calls:
        label = TOOL_LABELS.get(call["name"], call["name"])
        if label not in sources:
            sources.append(label)
    return AgentResult(text=text, sources=sources, tool_calls=calls)
