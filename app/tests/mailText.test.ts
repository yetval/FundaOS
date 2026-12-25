import assert from "node:assert/strict";
import { test } from "node:test";
import { gapText, linkPieces, splitQuoted } from "../src/lib/mailText.ts";

test("earlier messages are split off, and nothing is lost", () => {
  for (const quote of [
    "On Tue, Dec 22, 2026 at 9:00 AM Yuval <y@x.com> wrote:\n> Hi\n> there",
    "On Tue, Dec 22, 2026 at 9:00 AM Someone With A Long Name\n<someone@example.com> wrote:\n> Hi",
    "-----Original Message-----\nFrom: Yuval",
    "> Hi\n> there",
  ]) {
    assert.deepEqual(splitQuoted(`Sounds good.\n\n${quote}`), { text: "Sounds good.", quoted: quote });
  }
});

test("answers between quoted lines stay in view", () => {
  const inline = "See below.\n\nOn Tue, Dec 22, 2026 Yuval wrote:\n> Price?\n$20\n> When?\nFriday";
  assert.deepEqual(splitQuoted(inline), { text: inline, quoted: "" });
});

test("mail that is only a quote, or only mentions one, is shown whole", () => {
  assert.deepEqual(splitQuoted("> all quoted"), { text: "> all quoted", quoted: "" });
  for (const plain of ["On Friday we ship.\nAs she wrote: go.", `News\n${"_".repeat(40)}\nMore news`]) {
    assert.deepEqual(splitQuoted(plain), { text: plain, quoted: "" });
  }
});

test("padding from newsletters is squeezed", () => {
  assert.equal(splitQuoted("Hello\u200b\r\n\r\n \r\n\u00a0\r\n\r\nWorld").text, "Hello\n\nWorld");
});

test("links end where the sentence goes on", () => {
  assert.deepEqual(linkPieces("See https://a.com/x_(y). Or (http://b.io/?q=1), ok"), [
    "See ",
    { url: "https://a.com/x_(y)", host: "a.com" },
    ". Or (",
    { url: "http://b.io/?q=1", host: "b.io" },
    "), ok",
  ]);
});

test("addresses that hide where they go, or aren't web pages, are not links", () => {
  for (const text of ["https://bank.com@evil.example/login", "javascript:alert(1)", "file:///etc/passwd", "https://"]) {
    assert.deepEqual(linkPieces(text), [text]);
  }
});

test("text made to be slow opens at once", () => {
  const began = process.cpuUsage(); // its own work, however busy the computer is with other things
  assert.equal(linkPieces(`https://a.co/(b)${")".repeat(19_900)}`).length, 2);
  linkPieces(`https://a.co/${"!".repeat(19_900)}a`);
  splitQuoted(`a\nOn Mon, Dec 1 Bob wrote:\n${">\n".repeat(9_900)}`);
  assert.ok(process.cpuUsage(began).user < 1_000_000);
});

test("mail that was left out is said in one line", () => {
  assert.equal(gapText({ from: "2026-10-02T15:00:00Z", to: "2026-10-26T15:00:00Z" }, new Date("2026-10-28T15:00:00Z")), "Mail from Oct 2 to Oct 26 isn't here. Find it in Gmail.");
  assert.equal(gapText({ from: "2026-10-02T15:00:00Z", to: "2026-10-02T18:00:00Z" }, new Date("2026-10-28T15:00:00Z")), "Mail from Oct 2 isn't here. Find it in Gmail.");
});
