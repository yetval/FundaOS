import assert from "node:assert/strict";
import { test } from "node:test";
import { SECTIONS, sectionOf, settingsLink } from "../src/lib/settings.ts";

test("every link into Settings opens the section with what it asks for", () => {
  for (const app of ["gmail", "calendar", "stripe", "mercury", "github", "slack"]) assert.equal(sectionOf(app), "apps");
  for (const { id } of SECTIONS) assert.equal(sectionOf(id), id);
  assert.equal(sectionOf(null), null);
  assert.equal(settingsLink("company"), "/settings?open=company");
  assert.equal(settingsLink("ai"), "/models"); // it has a page of its own
});
