import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/*
 * The page can open a terminal, so one line of somebody else's HTML in it could run anything on the founder's computer.
 * React keeps text as text. These are the ways around that, and the app uses none of them.
 */
const RAW = /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\b|insertAdjacentHTML|createContextualFragment|setHTMLUnsafe|parseFromString|document\s*\.\s*write|\bsrcdoc\b|\beval\s*\(|new\s+Function\s*\(|javascript:/i;

const src = fileURLToPath(new URL("../src", import.meta.url));

test("nothing in the app puts raw HTML or code in the page", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:tsx?|jsx?|html)$/.test(f));
  assert.ok(files.length > 100);
  const found = files.flatMap((f) =>
    readFileSync(join(src, f), "utf8")
      .split("\n")
      .flatMap((line, n) => (RAW.test(line) ? [`${f}:${n + 1}: ${line.trim()}`] : [])),
  );
  assert.deepEqual(found, []);
});

test("the check knows the ways around", () => {
  for (const line of ["<p dangerouslySetInnerHTML={{ __html: x }} />", "el.innerHTML = x", "el.outerHTML=x", 'el.insertAdjacentHTML("beforeend", x)', "document.write(x)", "<iframe srcDoc={x} />", "eval (x)", "new Function(x)()", 'href="javascript:x"'])
    assert.match(line, RAW);
  for (const line of ["el.textContent = x", "const evaluate = (x) => x", "function medieval() {}"]) assert.doesNotMatch(line, RAW);
});
