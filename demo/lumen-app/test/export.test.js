import assert from "node:assert/strict";
import { test } from "node:test";
import { toCsvLine } from "../src/csv.js";
import { Database } from "../src/db.js";
import { exportWorkspace } from "../src/export.js";

test("exports every item with its owner", async () => {
  const { csv, rows } = await exportWorkspace(new Database(), "studio-nine");
  const lines = csv.trimEnd().split("\n");
  assert.equal(rows, 40);
  assert.equal(lines.length, 41);
  assert.equal(lines[0], "id,title,status,owner");
  assert.equal(lines[1], "1,Item 1,in review,Member 2");
});

test("quotes values that contain commas or quotes", () => {
  assert.equal(toCsvLine(["a,b", 'say "hi"', null]), '"a,b","say ""hi""",\n');
});
