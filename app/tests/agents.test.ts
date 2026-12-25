import assert from "node:assert/strict";
import { test } from "node:test";
import { addSkillCommand, AGENTS, agentsFor, hasSkill, installCommand, inTheWay, isInstalled, placeOf, readable, removeSkillCommand, search, worksWith, type Installed } from "../src/workspace/agents.ts";
import places from "../src/workspace/skills.json" with { type: "json" };

const DOCS = "document-skills@anthropic-agent-skills";
const STRIPE = "stripe@claude-plugins-official";
const here = (more: Partial<Installed> = {}): Installed => ({ programs: ["claude", "codex"], skills: [], shared: [], ...more });

test("every agent has its maker's command, on a Mac and on Windows", () => {
  for (const key of ["id", "name", "program", "skills"] as const) assert.equal(new Set(AGENTS.map((a) => a[key])).size, AGENTS.length, key);
  assert.equal(installCommand("codex"), "curl -fsSL https://chatgpt.com/codex/install.sh | sh");
  assert.equal(installCommand("claude", true), "irm https://claude.ai/install.ps1 | iex");
  assert.equal(installCommand("opencode"), "npm install -g @opencode/cli --allow-scripts=@opencode/cli");
  for (const a of AGENTS) {
    assert.match(a.mac, /^(npm install -g |curl -(fsSL|LsSf) https:\/\/)/, a.id);
    assert.doesNotMatch(a.mac, /npm\.cmd|\birm\b/, a.id);
    if (a.windows) assert.match(a.windows, /^(npm\.cmd install -g |irm https:\/\/|powershell )/, a.id);
    if (a.windows) assert.doesNotMatch(a.windows, /\b(curl|bash|sh)\b/, a.id);
  }
  assert.ok(!agentsFor(true).some((a) => installCommand(a.id, true) === null));
  assert.equal(installCommand("goose", true), null);
  assert.equal(agentsFor(false).length, AGENTS.length);
});

test("Claude Code gets a skill from its own catalog", () => {
  const add = `claude plugin marketplace add anthropics/claude-plugins-official; claude plugin install ${STRIPE}`;
  assert.equal(addSkillCommand(STRIPE, ["claude"]), add);
  assert.equal(addSkillCommand(STRIPE, ["claude"], true), add);
  assert.equal(removeSkillCommand(DOCS, { claude: true, shared: false }), `claude plugin uninstall ${DOCS}`);
});

test("other agents get the same files, at the commit that was looked at, and nothing is counted", () => {
  const { commit } = placeOf(DOCS)!;
  const add = `npx -y skills@1.12.2 add https://github.com/anthropics/skills/tree/${commit} --skill docx pdf pptx xlsx -a codex gemini-cli -g -y`;
  assert.equal(addSkillCommand(DOCS, ["codex", "gemini"]), `DO_NOT_TRACK=1 ${add}`);
  assert.equal(addSkillCommand(DOCS, ["codex", "gemini"], true), `$env:DO_NOT_TRACK=1; ${add.replace("npx", "npx.cmd")}`);
  assert.match(addSkillCommand(DOCS, ["claude", "codex"])!, /^claude plugin marketplace add .*; claude plugin install .*; DO_NOT_TRACK=1 npx /);
  assert.equal(removeSkillCommand(DOCS, { claude: false, shared: true }), "DO_NOT_TRACK=1 npx -y skills@1.12.2 remove docx pdf pptx xlsx -a universal -g -y");
});

test("a skill that needs Claude Code goes nowhere else", () => {
  assert.equal(worksWith(STRIPE, "claude"), true);
  assert.equal(worksWith(STRIPE, "codex"), false);
  assert.equal(addSkillCommand(STRIPE, ["codex"]), null);
  assert.equal(addSkillCommand(STRIPE, ["claude", "codex"]), null);
  assert.equal(removeSkillCommand(STRIPE, { claude: true, shared: true }), null);
});

test("nothing but a plain name ever becomes a command", () => {
  const bad = ["x;id@claude-plugins-official", "$(id)@claude-plugins-official", "a b@claude-plugins-official", "-y@claude-plugins-official", "a@evil", "a@constructor", "constructor", "a@claude-plugins-official\nid", "../x", "", "@", "nope"];
  for (const id of bad) {
    assert.equal(installCommand(id), null, id);
    for (const windows of [false, true]) {
      assert.equal(addSkillCommand(id, ["claude"], windows), null, id);
      assert.equal(addSkillCommand(id, ["codex"], windows), null, id);
      assert.equal(removeSkillCommand(id, { claude: true, shared: true }, windows), null, id);
    }
  }
  for (const agent of ["evil", "codex; id", "$(id)", "constructor", "-g", ""]) assert.equal(addSkillCommand(DOCS, ["codex", agent]), null, agent);
  assert.equal(addSkillCommand(DOCS, []), null);
});

test("a place is only used when every part of it is plain", () => {
  const good = { repo: "acme/tools.js", commit: "a".repeat(40), folder: "plugins/one", skills: ["one"] };
  const look = (change: object) => placeOf("x", { x: { ...good, ...change } });
  assert.ok(look({}) && look({ folder: "" }));
  for (const repo of ["acme", "acme/a/b", "acme/a;id", "-a/b", "acme/$(id)", "acme/..", "https://evil.com/a", "a b/c", "acme/a\nid"]) assert.equal(look({ repo }), null, repo);
  for (const commit of ["main", "a".repeat(39), `${"a".repeat(40)};id`, `${"a".repeat(40)}\n`, ""]) assert.equal(look({ commit }), null, commit);
  for (const folder of ["../x", "a/../../b", "/etc", "a b", "a;id", "a`id`", "$HOME", "-x", "a/", "a\nid"]) assert.equal(look({ folder }), null, folder);
  for (const skill of ["*", "-g", "a b", "x;id", "$(id)", "../x", "UP", "", "a".repeat(65), "a\nid"]) assert.equal(look({ skills: ["one", skill] }), null, skill);
  assert.equal(look({ skills: [] }), null);
  assert.equal(placeOf("constructor"), null);
});

test("every place that ships makes a command of plain words", () => {
  const ids = Object.keys(places);
  assert.ok(ids.length > 40);
  for (const id of ids) {
    const command = addSkillCommand(id, AGENTS.map((a) => a.id));
    assert.match(command ?? "", /^[A-Za-z0-9 ;:/@=._-]+$/, id);
  }
});

test("installed is only claimed when it's known, for each agent", () => {
  assert.equal(isInstalled("codex", null), null);
  assert.equal(isInstalled("codex", here()), true);
  assert.equal(isInstalled("kiro", here({ programs: ["kiro-cli"] })), true);
  assert.equal(isInstalled(STRIPE, here({ skills: null })), null);
  assert.equal(isInstalled(STRIPE, here({ programs: [], skills: null })), false); // no Claude Code, no skills
  assert.equal(isInstalled(STRIPE, here({ skills: [STRIPE] })), true);

  const shared = ["docx", "pdf", "pptx", "xlsx"].map((name) => ({ name, from: "Anthropics/skills" }));
  assert.equal(hasSkill(DOCS, "codex", null), null);
  assert.equal(hasSkill(DOCS, "codex", here({ shared })), true);
  assert.equal(hasSkill(DOCS, "claude", here({ shared })), false);
  assert.equal(hasSkill(DOCS, "codex", here({ skills: [DOCS] })), false);
  assert.equal(hasSkill(DOCS, "codex", here({ shared: shared.slice(1) })), false); // half of it isn't it
  assert.equal(hasSkill(STRIPE, "codex", here({ skills: [STRIPE], shared: [{ name: "stripe", from: null }] })), false);
});

test("someone's own skill with the same name is seen, and never counted as this one", () => {
  const shared = [{ name: "docx", from: null }, { name: "pdf", from: "someone/else" }, { name: "pptx", from: "anthropics/skills" }, { name: "xlsx", from: "anthropics/skills" }];
  assert.deepEqual(inTheWay(DOCS, here({ shared })), ["docx", "pdf"]);
  assert.equal(hasSkill(DOCS, "codex", here({ shared })), false);
  assert.deepEqual(inTheWay(DOCS, null), []);
});

test("search looks everywhere and puts names first", () => {
  const items = [
    { name: "clay", maker: "Clay", about: "Find leads, and more in Stripe" },
    { name: "stripe", maker: "Stripe", about: "Payments" },
    { name: "carta-cap-table", maker: "Carta", about: "Grants" },
  ];
  assert.deepEqual(search(items, "stripe").map((i) => i.name), ["stripe", "clay"]);
  assert.deepEqual(search(items, "cap table").map((i) => i.name), ["carta-cap-table"]);
  assert.equal(search(items, " ").length, 3);
});

test("names read like names", () => {
  assert.equal(readable("carta-cap-table"), "Carta Cap Table");
  assert.equal(readable("pr-review-toolkit"), "PR Review Toolkit");
  assert.equal(readable("adobe-for-creativity"), "Adobe for Creativity");
});

test("the agent with that very name comes first, then names that start with it", () => {
  const item = (name: string, about = "") => ({ name, maker: "", about });
  const items = [item("GitHub Copilot CLI"), item("Kimi Code", "Works like Pi"), item("Pi"), item("apipilot"), item("pi-tools")];
  assert.deepEqual(search(items, "pi").map((i) => i.name), ["Pi", "pi-tools", "GitHub Copilot CLI", "apipilot", "Kimi Code"]);
});
