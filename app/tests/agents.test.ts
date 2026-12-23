import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS, installCommand, isInstalled, readable, search, uninstallCommand } from "../src/workspace/agents.ts";

test("every agent has one command to install it", () => {
  assert.equal(new Set(AGENTS.map((a) => a.id)).size, AGENTS.length);
  assert.equal(installCommand("codex"), "npm install -g @openai/codex");
  for (const a of AGENTS) assert.match(installCommand(a.id)!, /^npm install -g @?[a-z/-]+$/);
});

test("a skill installs from its own catalog", () => {
  assert.equal(
    installCommand("stripe@claude-plugins-official"),
    "claude plugin marketplace add anthropics/claude-plugins-official; claude plugin install stripe@claude-plugins-official",
  );
  assert.equal(uninstallCommand("document-skills@anthropic-agent-skills"), "claude plugin uninstall document-skills@anthropic-agent-skills");
  assert.equal(uninstallCommand("codex"), null);
});

test("nothing but a plain name ever becomes a command", () => {
  for (const id of ["x;id@claude-plugins-official", "$(id)@claude-plugins-official", "a b@claude-plugins-official", "-y@claude-plugins-official", "a@evil", "a@constructor", "a@claude-plugins-official\nid", "../x", "", "@", "nope"]) {
    assert.equal(installCommand(id), null, id);
    assert.equal(uninstallCommand(id), null, id);
  }
});

test("installed is only claimed when it's known", () => {
  assert.equal(isInstalled("codex", null), null);
  assert.equal(isInstalled("codex", { programs: ["codex"], skills: null }), true);
  assert.equal(isInstalled("a@b", { programs: ["claude"], skills: null }), null);
  assert.equal(isInstalled("a@b", { programs: [], skills: null }), false); // no Claude Code, no skills
  assert.equal(isInstalled("a@b", { programs: ["claude"], skills: ["a@b"] }), true);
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
