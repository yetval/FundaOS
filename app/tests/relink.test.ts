import assert from "node:assert/strict";
import { test } from "node:test";
import { plainError, relinkPart } from "../src/lib/relink.ts";

test("an error about an account leads to that account", () => {
  for (const [message, part] of [
    ["Stripe didn't accept the saved key. Add a new one in Settings.", "stripe"],
    ["Your Mercury sign-in has ended. Sign in again in Settings.", "mercury"],
    ["GitHub ended your sign-in. Sign in again in Settings.", "github"],
    ["Google didn't accept this address and app password. Check the address, or make a new app password.", "gmail"],
    ["Google doesn't accept this calendar address. It may have been reset, so copy the Secret address in iCal format again.", "calendar"],
    ["Anthropic didn't accept the AI key. Add a new one in Settings, or check ANTHROPIC_API_KEY on your server.", "ai"],
    ["Stripe didn't answer. Try again in a moment.", null],
    ["FundaOS had a problem on its side. Your data is safe. Try again in a moment.", null],
    [null, null],
  ] as const) {
    assert.equal(relinkPart(message), part, String(message));
  }
});

test("an account's raw answer never reaches the founder", () => {
  assert.equal(plainError('github GET /user/repos failed (500): {"message":"boom"}'), "GitHub had a problem and didn't answer. Try again in a moment.");
  assert.equal(relinkPart(plainError("stripe GET /v1/subscriptions failed (403): no")), "stripe");
  assert.equal(plainError("Mercury isn't answering right now."), "Mercury isn't answering right now.");
});
