/*
 * How agents and skills get onto this computer. The commands are here and not in what the server sends,
 * so nothing from the internet can choose what runs. A skill's name is checked before it is put in one,
 * and where its files are comes from skills.json, which ships with the app.
 */
import places from "./skills.json" with { type: "json" };

export interface Agent {
  id: string;
  name: string;
  /** What to type to start it, and what to look for to know it's installed. */
  program: string;
  /** What `npx skills` calls it. */
  skills: string;
  /** Its maker's own command, for zsh or bash on a Mac, and for PowerShell. Null where it doesn't run. */
  mac: string;
  windows: string | null;
}

/** npm 12 skips a package's install script unless it is named, and some programs don't start without it. */
const npm = (pkg: string, more = "") => ({ mac: `npm install -g ${pkg}${more}`, windows: `npm.cmd install -g ${pkg}${more}` });
const npmWithScript = (pkg: string) => npm(pkg, ` --allow-scripts=${pkg}`);
const curl = (url: string, shell = "bash") => `curl -fsSL ${url} | ${shell}`;
const irm = (url: string) => `irm ${url} | iex`;

export const AGENTS: Agent[] = [
  { id: "claude", name: "Claude Code", program: "claude", skills: "claude-code", mac: curl("https://claude.ai/install.sh"), windows: irm("https://claude.ai/install.ps1") },
  { id: "codex", name: "Codex", program: "codex", skills: "codex", mac: curl("https://chatgpt.com/codex/install.sh", "sh"), windows: `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"` },
  { id: "antigravity", name: "Antigravity CLI", program: "agy", skills: "antigravity-cli", mac: curl("https://antigravity.google/cli/install.sh"), windows: irm("https://antigravity.google/cli/install.ps1") },
  { id: "copilot", name: "GitHub Copilot CLI", program: "copilot", skills: "github-copilot", ...npm("@github/copilot") },
  { id: "opencode", name: "OpenCode", program: "opencode", skills: "opencode", ...npmWithScript("@opencode/cli") },
  { id: "grok", name: "Grok Build", program: "grok", skills: "grok", mac: curl("https://x.ai/cli/unified/install.sh"), windows: irm("https://x.ai/cli/unified/install.ps1") },
  { id: "pi", name: "Pi", program: "pi", skills: "pi", ...npm("@earendil-works/pi-coding-agent", " --ignore-scripts") },
  { id: "kimi", name: "Kimi Code", program: "kimi", skills: "kimi-code-cli", mac: curl("https://code.kimi.com/kimi-code/install.sh"), windows: irm("https://code.kimi.com/kimi-code/install.ps1") },
  { id: "amp", name: "Amp", program: "amp", skills: "amp", mac: curl("https://ampcode.com/install.sh"), windows: npmWithScript("@ampcode/cli").windows },
  { id: "droid", name: "Droid", program: "droid", skills: "droid", mac: curl("https://app.factory.ai/cli", "sh"), windows: irm("https://app.factory.ai/cli/windows") },
  { id: "kiro", name: "Kiro CLI", program: "kiro-cli", skills: "kiro-cli", mac: curl("https://cli.kiro.dev/install"), windows: irm("https://cli.kiro.dev/install.ps1") },
  { id: "devin", name: "Devin CLI", program: "devin", skills: "devin", mac: curl("https://cli.devin.ai/install.sh"), windows: irm("https://static.devin.ai/cli/setup.ps1") },
  { id: "junie", name: "Junie", program: "junie", skills: "junie", mac: curl("https://junie.jetbrains.com/install.sh"), windows: `powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (irm 'https://junie.jetbrains.com/install.ps1')"` },
  { id: "vibe", name: "Mistral Vibe", program: "vibe", skills: "mistral-vibe", mac: "curl -LsSf https://mistral.ai/vibe/install.sh | bash", windows: null },
  { id: "qwen", name: "Qwen Code", program: "qwen", skills: "qwen-code", ...npm("@qwen-code/qwen-code") },
  { id: "goose", name: "goose", program: "goose", skills: "goose", mac: curl("https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh", "CONFIGURE=false bash"), windows: null },
  { id: "cline", name: "Cline", program: "cline", skills: "cline", ...npmWithScript("cline") },
  { id: "kilo", name: "Kilo Code", program: "kilo", skills: "kilo", ...npmWithScript("@kilocode/cli") },
  { id: "auggie", name: "Auggie", program: "auggie", skills: "augment", ...npm("@augmentcode/auggie"), windows: null },
  { id: "crush", name: "Crush", program: "crush", skills: "crush", ...npmWithScript("@charmland/crush") },
  { id: "gemini", name: "Gemini CLI", program: "gemini", skills: "gemini-cli", ...npm("@google/gemini-cli") },
];

export const onWindows = () => /windows/i.test(navigator.userAgent);

/** The agents that run on this kind of computer. */
export const agentsFor = (windows: boolean) => AGENTS.filter((a) => !windows || a.windows);

/** Shown while it isn't known which agents someone has. */
export const WELL_KNOWN = ["claude", "codex", "antigravity", "copilot", "opencode"];

/** The catalogs skills come from, and where Claude Code finds each one. */
const CATALOGS: Record<string, string> = {
  "claude-plugins-official": "anthropics/claude-plugins-official",
  "anthropic-agent-skills": "anthropics/skills",
};

const SKILL = /^[a-z0-9][a-z0-9-]{0,63}@([a-z-]+)$/;

export const isSkill = (id: string) => id.includes("@");

/** Where the files of a skill are that works with every agent. */
interface Place {
  repo: string;
  commit: string;
  folder: string;
  skills: string[];
}

const PLACES: Record<string, Place> = places;

/** Null for a skill only Claude Code can use, and for anything that isn't exactly what it should be. */
export function placeOf(id: string, all: Record<string, Place> = PLACES): Place | null {
  const p = Object.hasOwn(all, id) ? all[id] : undefined;
  const plain =
    p &&
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(p.repo) &&
    /^[0-9a-f]{40}$/.test(p.commit) &&
    /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*)?$/.test(p.folder) &&
    p.skills.length > 0 &&
    p.skills.every((s) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(s));
  return plain ? p : null;
}

export const worksWith = (skill: string, agent: string) => agent === "claude" || placeOf(skill) !== null;

/** The version FundaOS was tested with. It counts what people install unless it is told not to. */
const skillsCli = (windows: boolean) => (windows ? "$env:DO_NOT_TRACK=1; npx.cmd" : "DO_NOT_TRACK=1 npx") + " -y skills@1.12.2";

const claudePlugin = (id: string) => {
  const catalog = SKILL.exec(id)?.[1];
  return catalog && Object.hasOwn(CATALOGS, catalog) ? CATALOGS[catalog] : null;
};

/** The command that installs an agent, or null when the id isn't one FundaOS knows. */
export function installCommand(id: string, windows = false): string | null {
  const agent = AGENTS.find((a) => a.id === id);
  return agent ? (windows ? agent.windows : agent.mac) : null;
}

/** The command that adds a skill to these agents, or null when one of them can't use it. */
export function addSkillCommand(id: string, agents: string[], windows = false): string | null {
  const catalog = claudePlugin(id);
  const others = agents.filter((a) => a !== "claude").map((a) => AGENTS.find((x) => x.id === a)?.skills);
  const place = placeOf(id);
  if (!catalog || !agents.length || (others.length && (!place || others.includes(undefined)))) return null;
  const parts = [];
  // Adding a catalog that is already there does nothing, and `;` works in every shell, PowerShell included.
  if (agents.includes("claude")) parts.push(`claude plugin marketplace add ${catalog}`, `claude plugin install ${id}`);
  if (place && others.length) {
    const from = `https://github.com/${place.repo}/tree/${place.commit}${place.folder && `/${place.folder}`}`;
    parts.push(`${skillsCli(windows)} add ${from} --skill ${place.skills.join(" ")} -a ${others.join(" ")} -g -y`);
  }
  return parts.join("; ");
}

/** `universal` is the shared folder. Without it, the same name would go from Claude Code's own folder too. */
export function removeSkillCommand(id: string, from: { claude: boolean; shared: boolean }, windows = false): string | null {
  const place = placeOf(id);
  if (!claudePlugin(id) || (from.shared && !place)) return null;
  const parts = [];
  if (from.claude) parts.push(`claude plugin uninstall ${id}`);
  if (from.shared && place) parts.push(`${skillsCli(windows)} remove ${place.skills.join(" ")} -a universal -g -y`);
  return parts.join("; ") || null;
}

export interface Installed {
  programs: string[];
  /** Claude Code's. Null when it isn't there, or couldn't say. */
  skills: string[] | null;
  /** What is in the folder all the other agents read, and the repository each came from when that's known. */
  shared: { name: string; from: string | null }[];
}

/** What is on this computer. Null in a browser, where nobody can know. */
export async function installed(): Promise<Installed | null> {
  if (!("__TAURI_INTERNALS__" in window)) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Installed>("tools_installed", { names: AGENTS.map((a) => a.program) });
}

/** The skills of someone else that have the same name in the shared folder. Installing would replace them. */
export function inTheWay(id: string, here: Installed | null): string[] {
  const place = placeOf(id);
  return (here?.shared ?? []).filter((s) => place?.skills.includes(s.name) && s.from?.toLowerCase() !== place.repo.toLowerCase()).map((s) => s.name);
}

/** Whether one agent has a skill. True or false when that's known, null when it isn't. */
export function hasSkill(id: string, agent: string, here: Installed | null): boolean | null {
  if (!here) return null;
  if (agent === "claude") return here.skills ? here.skills.includes(id) : here.programs.includes("claude") ? null : false;
  const place = placeOf(id);
  return !!place && !inTheWay(id, here).length && place.skills.every((name) => here.shared.some((s) => s.name === name));
}

/** True or false when it's known whether something is installed, for any agent at all. Null when it isn't. */
export function isInstalled(id: string, here: Installed | null): boolean | null {
  if (!here) return null;
  if (!isSkill(id)) return here.programs.includes(AGENTS.find((a) => a.id === id)?.program ?? "");
  return hasSkill(id, "codex", here) || hasSkill(id, "claude", here);
}

/** Every typed word has to be somewhere in the name, the maker or the description. The name itself comes first, then names with the words in them. */
export function search<T extends { name: string; maker: string; about: string }>(items: T[], typed: string): T[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const inName = (i: T) => words.every((w) => i.name.replace(/-/g, " ").toLowerCase().includes(w) || i.name.toLowerCase().includes(w));
  const found = items.filter((i) => words.every((w) => `${i.name} ${i.name.replace(/-/g, " ")} ${i.maker} ${i.about}`.toLowerCase().includes(w)));
  const whole = typed.trim().toLowerCase();
  const spelled = (i: T) => [i.name.toLowerCase(), i.name.replace(/-/g, " ").toLowerCase()];
  const rank = (i: T) => (spelled(i).includes(whole) ? 0 : spelled(i).some((n) => ` ${n}`.includes(` ${words[0]}`)) && inName(i) ? 1 : inName(i) ? 2 : 3);
  return found.map((i, at) => [rank(i), at, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , i]) => i);
}

const SMALL = new Set(["and", "for", "of", "on", "to", "with"]);
const KNOWN: Record<string, string> = {
  ai: "AI", api: "API", aws: "AWS", cli: "CLI", crm: "CRM", css: "CSS", github: "GitHub", gitlab: "GitLab", hubspot: "HubSpot", lsp: "LSP", mcp: "MCP", mongodb: "MongoDB",
  posthog: "PostHog", pr: "PR", quickbooks: "QuickBooks", sdk: "SDK", sql: "SQL", ui: "UI", legalzoom: "LegalZoom", paypal: "PayPal", postgresql: "PostgreSQL", sap: "SAP", zoominfo: "ZoomInfo",
};

/** "carta-cap-table" as a person would write it. */
export const readable = (name: string) =>
  name
    .split("-")
    .map((w, i) => KNOWN[w] ?? (i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
