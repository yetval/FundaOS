import assert from "node:assert/strict";
import { test } from "node:test";
import { forInput, goesOut, numbers, postLength } from "../src/lib/media.ts";

test("each network counts a post its own way", () => {
  const link = "See https://example.com/a/very/long/address/that/goes/on";
  assert.equal(postLength("x", link), 27);
  assert.equal(postLength("linkedin", link), 28);
  assert.equal(postLength("bluesky", link), link.length);
  assert.equal(postLength("x", "Hi 👨‍👩‍👧"), 5);
  assert.equal(postLength("x", "新しい機能を公開"), 16);
  assert.equal(postLength("x", "שלום, привет, “hi”"), 18);
  assert.equal(postLength("bluesky", "Hi 👨‍👩‍👧"), 4);
  assert.equal(postLength("instagram", "a\nb"), 4);
  assert.equal(postLength("facebook", "a\nb"), 3);
});

test("numbers show when there are some, and are never made up", () => {
  assert.equal(numbers({ metrics: [] }), "");
  assert.equal(numbers({ metrics: [{ name: "Impressions", value: 8420, unit: "count" }, { name: "Engagement rate", value: 2.25, unit: "percentage" }] }), "8,420 impressions · 2.3% engagement rate");
});

test("a planned post says when it goes out in local time", () => {
  const now = new Date(2026, 11, 23, 23, 30);
  assert.match(goesOut(new Date(2026, 11, 24, 0, 15).toISOString(), now), /^Tomorrow, /);
  assert.match(goesOut(new Date(2026, 11, 23, 23, 45).toISOString(), now), /^Today, /);
  assert.equal(goesOut(null, now), "In the queue");
  assert.equal(forInput(new Date(2026, 0, 5, 9, 7)), "2026-01-05T09:07");
});
