import type { FixChanges, Issues } from "../lib/api";
import { AGENTS, onWindows, type Agent } from "./agents.ts";
import { shellQuote } from "./quote.ts";

/** What the server knows about an email's bug before a fix starts. An older server doesn't look for issues. */
export interface FixPlan {
  prompt: string;
  /** Open issues that look like the same problem, one someone is on first. Null when GitHub didn't answer. */
  issues?: Issues["github"]["issues"] | null;
}

const LAST_KEY = "fundaos.repoPath";
const RECENT_KEY = "fundaos.repoPaths";
const RECENT = 4;

/** The folders fixes were started in, the last one first. */
export const repos = {
  recent(): string[] {
    const last = localStorage.getItem(LAST_KEY) ?? "";
    let kept: unknown = [];
    try {
      kept = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    } catch {
      /* start over */
    }
    const all = [last, ...(Array.isArray(kept) ? kept : [])].filter((p): p is string => typeof p === "string" && p !== "");
    return [...new Set(all)].slice(0, RECENT);
  },
  use(path: string) {
    const rest = repos.recent().filter((p) => p !== path);
    localStorage.setItem(LAST_KEY, path);
    localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...rest].slice(0, RECENT)));
  },
};

/** What is at a path. A repo with no commits git can read gets its terminal too, but what changed in it can't be told. */
export interface Place {
  path: string;
  kind: "missing" | "folder" | "noCommits" | "repo";
}

export async function lookAt(cwd: string): Promise<Place> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Place>("repo_look", { cwd });
}

/** Null when the founder closed the window without picking one. */
export async function pickFolder(start: string): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string | null>("repo_pick", { start });
}

/*
 * How each agent starts with a prompt, in the mode that asks before it edits a file or runs a command that could
 * change something, whatever the founder's usual mode is: the prompt carries text a customer wrote. An agent is only
 * here when its maker's documentation says both, checked in December 2026. The prompt comes last.
 */
const ASKING: Record<string, string> = {
  // https://code.claude.com/docs/en/permission-modes (it starts in auto mode without this)
  claude: "--permission-mode default",
  // https://learn.chatgpt.com/docs/agent-approvals-security (read-only: it has to ask before every edit)
  codex: "--sandbox read-only --ask-for-approval on-request -c approvals_reviewer=user",
  // https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference (asks unless told not to)
  copilot: "-i",
  // https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/cli-reference.md
  gemini: "--approval-mode default --prompt-interactive",
  // https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/approval-mode.md (it starts in auto mode without this)
  qwen: "--approval-mode default --prompt-interactive",
  // https://docs.mistral.ai/vibe/code/safety-approvals-permissions (it accepts edits without this)
  vibe: "--approval-policy ask",
};

/** The variable that makes Copilot allow everything can be set for the whole computer, so it is turned off here. */
const before = (id: string, windows: boolean) => (id !== "copilot" ? "" : windows ? "$env:COPILOT_ALLOW_ALL='false'; " : "COPILOT_ALLOW_ALL=false ");

/** The agents a fix can start with. */
export const fixers = (windows: boolean): Agent[] => AGENTS.filter((a) => Object.hasOwn(ASKING, a.id) && (!windows || a.windows));

/**
 * The command typed into the terminal. The first words are always these, so that nothing in the prompt can be taken for
 * an option (-), one of the agent's own commands (/), a command to run (!) or a file (@).
 */
export function fixCommand(prompt: string, agentId = "claude", windows = onWindows()): string {
  const agent = fixers(windows).find((a) => a.id === agentId);
  if (!agent) throw new Error("This agent can't start a fix.");
  return `${before(agent.id, windows)}${agent.program} ${ASKING[agent.id]} ${shellQuote(`Here is a bug to fix. ${prompt}`, windows)}`;
}

const AGENT_KEY = "fundaos.fixAgent";
export const lastAgent = {
  get: () => localStorage.getItem(AGENT_KEY) ?? "claude",
  set: (id: string) => localStorage.setItem(AGENT_KEY, id),
};

/** Which agent to start and which there are to choose from. `programs` is what is installed, or null while that isn't known. */
export function chooseAgent(programs: string[] | null, last: string, windows: boolean): { agent: Agent; choices: Agent[]; found: boolean } {
  const all = fixers(windows);
  const choices = all.filter((a) => programs?.includes(a.program));
  const from = choices.length ? choices : all;
  return { agent: from.find((a) => a.id === last) ?? from[0], choices, found: programs === null || choices.length > 0 };
}

const FIXES_KEY = "fundaos.fixes";

/** Where a fix was started, so its result can be found again from the email. */
export interface FixStart {
  cwd: string;
  base: string;
}

function fixes(): Record<string, FixStart> {
  try {
    return JSON.parse(localStorage.getItem(FIXES_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export const fixFor = (emailId: string): FixStart | null => fixes()[emailId] ?? null;

/** Remembers the commit the repo was on. A folder without git still gets its terminal, just no link back. */
export async function rememberFix(emailId: string, cwd: string): Promise<void> {
  const { [emailId]: _previous, ...rest } = fixes();
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const base = await invoke<string>("repo_head", { cwd });
    localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { cwd, base } }));
  } catch {
    localStorage.setItem(FIXES_KEY, JSON.stringify(rest));
  }
}

/** What changed in the repo since the fix started. */
export async function fixChanges({ cwd, base }: FixStart): Promise<FixChanges> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<FixChanges>("repo_changes", { cwd, base });
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e));
  }
}
