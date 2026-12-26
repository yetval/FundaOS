import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanAddress, isServer, savedAddress } from "../src/lib/address.ts";

test("an address without its beginning gets the right one", () => {
  const full: Record<string, string> = {
    "api.mycompany.com": "https://api.mycompany.com", " https://api.acme.com/ ": "https://api.acme.com", "api.acme.com/fundaos/": "https://api.acme.com/fundaos",
    "localhost:8000": "http://localhost:8000", "127.0.0.1:8000": "http://127.0.0.1:8000", "192.168.1.20:8000": "http://192.168.1.20:8000", "mini.local:8000": "http://mini.local:8000",
    "[::1]:8000": "http://[::1]:8000", "server:8000": "http://server:8000", "HTTP://Acme.com": "http://acme.com", "https://acme.com/?a=1#b": "https://acme.com",
  };
  for (const [typed, address] of Object.entries(full)) assert.equal(cleanAddress(typed), address, typed);
});

test("what can't be an address is refused in words, and never used when it was saved before", () => {
  for (const typed of ["", "   ", "not a url", "ftp://acme.com", "javascript:alert(1)", "https://", "https://me:secret@acme.com", "http://a:99999"]) {
    assert.throws(() => cleanAddress(typed), /Write it like https/, typed);
    assert.equal(savedAddress(typed), "", typed);
  }
  assert.equal(savedAddress(null), "");
  assert.equal(savedAddress("api.mycompany.com"), "https://api.mycompany.com");
});

const answers = (body: string, status = 200) => (async () => new Response(body, { status })) as typeof fetch;

test("only a FundaOS server counts as one", async () => {
  assert.equal(await isServer("https://a.b", 50, answers('{"status":"ok"}')), true);
  // The app's own page, another website, a server that is down, and one that never answers.
  assert.equal(await isServer("https://a.b", 50, answers("<!doctype html>")), false);
  assert.equal(await isServer("https://a.b", 50, answers("{}")), false);
  assert.equal(await isServer("https://a.b", 50, answers("null")), false);
  assert.equal(await isServer("https://a.b", 50, answers('{"status":"ok"}', 503)), false);
  assert.equal(await isServer("https://a.b", 50, async () => Promise.reject(new TypeError("Failed to fetch"))), false);
  assert.equal(await isServer("https://a.b", 20, (_, o) => new Promise((_ok, no) => o?.signal?.addEventListener("abort", () => no(new Error("aborted"))))), false);
});
