import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { loadsTheApp, pretendsToBeADesktop } from "./app.ts";

/* A server that is there or not, with one email. */
const kept = pretendsToBeADesktop(() => null);
delete (globalThis as { window?: { __TAURI_INTERNALS__?: unknown } }).window!.__TAURI_INTERNALS__;
Object.assign((globalThis as unknown as { window: object }).window, { location: { hash: "" }, removeEventListener() {}, setTimeout, clearTimeout });
const EMAIL = { id: "e1", status: "drafted", subject: "SSO", from_name: "Jordan Kim", from_email: "j@a.co", draft: "Yes, we do", draft_sources: [], follow_ups: [], promise: null, send: null as object | null | undefined, cc: [] };
const server = { up: true, email: { ...EMAIL }, posts: [] as [string, Record<string, unknown>][], onSend: (): [number, unknown] => [200, {}], onWentOut: (): [number, unknown] => [200, {}] };
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const path = new URL(url).pathname;
  const reply = ([status, body]: [number, unknown]) => new Response(JSON.stringify(body), { status });
  if (init?.method === "POST") {
    server.posts.push([path, JSON.parse(init.body ?? "{}")]);
    if (path.endsWith("/send")) return reply(server.onSend());
    if (path.endsWith("/went-out")) return reply(server.onWentOut());
  }
  if (!server.up) throw new TypeError("Load failed");
  if (path === "/promises") return reply([200, { promises: [] }]);
  if (path === "/inbox/e1") return reply([200, server.email]);
  return reply([200, path === "/health" ? { status: "ok" } : { emails: [] }]);
}) as unknown as typeof fetch;

loadsTheApp();
const { sendReply } = await import("../src/lib/sending.ts");
const { current, dismiss } = await import("../src/lib/notices.ts");
const { saveDraft, writesIn } = await import("../src/lib/inbox.ts");

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};
/** Lets time go by in steps, with the answers that come in between. */
async function after(ms: number) {
  for (let i = 0; i < ms; i += 1000) {
    mock.timers.tick(1000);
    await settle();
  }
}
const drops = (): never => {
  throw new TypeError("Load failed");
};
const reply = { key: "e1", email: { id: "e1", subject: "SSO", from_name: "Jordan Kim", from_email: "j@a.co" }, promiseId: null, text: "Yes, we do", name: "Jordan Kim", bug: false, demo: false };
const notice = () => current().find((n) => n.key === "reply:e1");
const sends = () => server.posts.filter(([path]) => path.endsWith("/send")).map(([, body]) => body);

// One clock for all of them: what the app still waits for at the end of a test goes on in the next.
mock.timers.enable({ apis: ["setTimeout"] });
beforeEach(async () => {
  Object.assign(server, { up: true, email: { ...EMAIL, status: "sent", draft: "Else" } });
  await after(60_000);
  current().forEach((n) => dismiss(n.key));
  kept.clear();
  Object.assign(server, { up: true, email: { ...EMAIL }, posts: [], onSend: () => [200, { ...EMAIL, status: "sent" }], onWentOut: () => [200, { ...EMAIL, status: "sent" }] });
});

test("a server that died while sending never leads to 'wasn't sent'", async () => {
  server.onSend = () => {
    server.up = false;
    return drops();
  };
  sendReply(reply);
  await after(20_000);
  assert.match(notice()!.text, /may not have gone out/);
  server.up = true;
  server.email.send = { state: "unknown", at: "2026-12-25T15:00:00Z", body: "Yes, we do" };
  await after(40_000);
  assert.match(notice()!.text, /^Your reply to Jordan Kim may have been sent\. Look in Sent/);
  assert.equal(notice()!.action!.label, "Open reply");
});

test("when nothing was on its way, it says so after a second look, and Send now sends the same text", async () => {
  server.onSend = drops;
  sendReply(reply);
  await after(9000);
  assert.equal(notice()!.tone, "wait"); // a lost request can still arrive
  await after(12_000);
  assert.equal(notice()!.text, "Your reply to Jordan Kim wasn't sent. It's still a draft.");
  assert.equal(notice()!.action!.label, "Send now");
  server.onSend = () => ((server.email.status = "sent"), [200, server.email]);
  notice()!.action!.run!();
  await settle();
  assert.ok(notice()!.undo);
  await after(9000);
  assert.deepEqual(sends().map((s) => s.body), ["Yes, we do", "Yes, we do"]);
  assert.equal(notice()!.text, "Reply sent to Jordan Kim");
});

test("Send now never sends a text that was changed since", async () => {
  server.onSend = drops;
  sendReply(reply);
  await after(21_000);
  const close = writesIn(() => void saveDraft("e1", { text: "Yes, from Monday", sources: [] }).catch(() => undefined)); // still being typed
  server.email.draft = "Yes, from Monday";
  notice()!.action!.run!();
  await after(10_000);
  close();
  assert.equal(sends().length, 1);
  assert.match(notice()!.text, /was changed since, so it wasn't sent/);
  assert.equal(notice()!.action!.to, "/inbox?id=e1&reply=1");
});

test("an error of the server's own is looked into, and not called a failure", async () => {
  server.onSend = () => ((server.email.status = "sent"), [500, { detail: "FundaOS had a problem. Try again in a moment.", code: "trouble" }]);
  sendReply(reply);
  await after(9000);
  assert.equal(notice()!.text, "Reply sent to Jordan Kim");
});

test("what went out and wasn't written down is said, and can be written down", async () => {
  server.email.send = { state: "went_out", at: "2026-12-25T15:00:00Z", body: "Yes, we do" };
  server.onSend = () => [500, { detail: "It went out, but FundaOS couldn't write that down.", code: "sent_not_saved" }];
  sendReply(reply);
  await after(9000);
  assert.equal(notice()!.text, "Your reply to Jordan Kim went out, but FundaOS couldn't write that down.");
  server.onWentOut = () => [500, { detail: "FundaOS had a problem. Try again in a moment.", code: "trouble" }];
  notice()!.action!.run!();
  await settle();
  assert.equal(notice()!.action!.label, "Write it down"); // still not
  server.onWentOut = () => ((server.email.status = "sent"), (server.email.send = null), [200, server.email]);
  notice()!.action!.run!();
  await settle();
  assert.equal(notice()!.text, "Reply sent to Jordan Kim");
  assert.equal(sends().length, 1);
});

test("a server that keeps no mark is never taken at its word", async () => {
  delete (server.email as { send?: unknown }).send;
  server.onSend = drops;
  sendReply(reply);
  await after(20_000);
  assert.match(notice()!.text, /may have been sent/);
});
