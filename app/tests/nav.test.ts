import assert from "node:assert/strict";
import { test } from "node:test";
import { AI, holds, MONEY, navFor, PAGES, shortcutTarget } from "../src/lib/nav.ts";

const ROLES = ["ceo", "engineer", "gtm"] as const;

test("number shortcuts follow the order of the top bar", () => {
  assert.deepEqual(["1", "2", "3", "4", "5", ","].map((k) => shortcutTarget(k)), ["/", "/inbox", "/runway", "/media", "/market", "/settings"]);
  for (const key of ["0", "6", "k", "Enter"]) assert.equal(shortcutTarget(key), null);
  assert.equal(shortcutTarget("4", "gtm"), "/raise");
  assert.equal(shortcutTarget("4", "engineer"), "/models");
  assert.equal(shortcutTarget("5", "engineer"), null);
});

test("the bar stays short, starts at Home and only holds real screens", () => {
  for (const role of ROLES) {
    const bar = navFor(role);
    assert.ok(bar.length <= 5);
    assert.deepEqual(bar.slice(0, 2).map((p) => p.to), ["/", "/inbox"]);
    for (const place of bar) for (const p of place.pages ?? [place]) assert.ok(PAGES.some((q) => q.to === p.to && q.label === p.label));
  }
});

test("an investor update is under Investors, with no tab of its own", () => {
  assert.deepEqual(MONEY.pages.filter((p) => !p.within).map((p) => p.label), ["Runway", "Investors"]);
  assert.equal(PAGES.find((p) => p.to === "/updates")!.within, PAGES.find((p) => p.label === "Investors")!.to);
});

test("a group is lit on each of its screens, and on no other", () => {
  for (const [role, group] of [["ceo", MONEY], ["gtm", MONEY], ["ceo", AI], ["engineer", AI]] as const) {
    const place = navFor(role).find((p) => p.label === group.label)!;
    assert.ok(holds(place, place.to));
    for (const p of PAGES) assert.equal(holds(place, p.to), group.pages.some((q) => q.to === p.to));
  }
});
