/*
 * How agents and skills get onto this computer. The commands are here and not in what the server sends,
 * so nothing from the internet can choose what runs. A skill's name is checked before it is put in one.
 */

export interface Agent {
  id: string;
  name: string;
  /** What to type to start it, and what to look for to know it's installed. */
  program: string;
  /** Its npm package. */
  pkg: string;
}

export const AGENTS: Agent[] = [
  { id: "claude", name: "Claude Code", program: "claude", pkg: "@anthropic-ai/claude-code" },
  { id: "codex", name: "Codex", program: "codex", pkg: "@openai/codex" },
  { id: "gemini", name: "Gemini CLI", program: "gemini", pkg: "@google/gemini-cli" },
  { id: "copilot", name: "GitHub Copilot CLI", program: "copilot", pkg: "@github/copilot" },
  { id: "opencode", name: "OpenCode", program: "opencode", pkg: "@opencode/cli" },
  { id: "amp", name: "Amp", program: "amp", pkg: "@ampcode/cli" },
  { id: "qwen", name: "Qwen Code", program: "qwen", pkg: "@qwen-code/qwen-code" },
  { id: "cline", name: "Cline", program: "cline", pkg: "cline" },
];

/** The catalogs skills come from, and where Claude Code finds each one. */
const CATALOGS: Record<string, string> = {
  "claude-plugins-official": "anthropics/claude-plugins-official",
  "anthropic-agent-skills": "anthropics/skills",
};

const SKILL = /^[a-z0-9][a-z0-9-]{0,63}@([a-z-]+)$/;

export const isSkill = (id: string) => id.includes("@");

/** The command that installs something, or null when the id isn't one FundaOS knows how to install. */
export function installCommand(id: string): string | null {
  const agent = AGENTS.find((a) => a.id === id);
  if (agent) return `npm install -g ${agent.pkg}`;
  const catalog = SKILL.exec(id)?.[1];
  // Adding a catalog that is already there does nothing, and `;` works in every shell, PowerShell included.
  return catalog && Object.hasOwn(CATALOGS, catalog) ? `claude plugin marketplace add ${CATALOGS[catalog]}; claude plugin install ${id}` : null;
}

export function uninstallCommand(id: string): string | null {
  const catalog = SKILL.exec(id)?.[1];
  return catalog && Object.hasOwn(CATALOGS, catalog) ? `claude plugin uninstall ${id}` : null;
}

export interface Installed {
  programs: string[];
  /** Null when Claude Code isn't there, or couldn't say. */
  skills: string[] | null;
}

/** What is on this computer. Null in a browser, where nobody can know. */
export async function installed(): Promise<Installed | null> {
  if (!("__TAURI_INTERNALS__" in window)) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Installed>("tools_installed", { names: AGENTS.map((a) => a.program) });
}

/** True or false when it's known whether something is installed, null when it isn't. */
export function isInstalled(id: string, here: Installed | null): boolean | null {
  if (!here) return null;
  if (isSkill(id)) return here.skills ? here.skills.includes(id) : here.programs.includes("claude") ? null : false;
  return here.programs.includes(AGENTS.find((a) => a.id === id)?.program ?? "");
}

/** Every typed word has to be somewhere in the name, the maker or the description. Names come first. */
export function search<T extends { name: string; maker: string; about: string }>(items: T[], typed: string): T[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const inName = (i: T) => words.every((w) => i.name.replace(/-/g, " ").toLowerCase().includes(w) || i.name.toLowerCase().includes(w));
  const found = items.filter((i) => words.every((w) => `${i.name} ${i.name.replace(/-/g, " ")} ${i.maker} ${i.about}`.toLowerCase().includes(w)));
  return [...found.filter(inName), ...found.filter((i) => !inName(i))];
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
