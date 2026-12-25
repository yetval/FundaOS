/*
 * Measures the layout of every screen in a running FundaOS: where the first card starts, both edges of the page,
 * how high the controls are, where card titles sit, and how much nothing is inside one row.
 *
 *   node scripts/check-layout.mjs http://localhost:1420 [--widths 1360,1728] [--only investors,models] [--shots <folder>] [--light]
 *
 * Run it by hand against the sample company. It uses the Chrome that is installed, without a window and with an empty
 * profile of its own. Set CHROME to the program when it isn't found. It switches between the three views and puts yours back.
 * For the fix beside an email the page takes this for the desktop app. Nothing is started on the computer, and the fix is
 * closed again with nothing changed.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name, or = "") => (args.includes(`--${name}`) ? (args[args.indexOf(`--${name}`) + 1] ?? "") : or);
const url = args.find((a) => a.startsWith("http"))?.replace(/[#/]+$/, "");
if (!url) {
  console.error("Say where FundaOS runs, like: node scripts/check-layout.mjs http://localhost:1420");
  process.exit(2);
}
const widths = option("widths", "1024,1360,1728,2056").split(",").map(Number);
const only = option("only").split(",").filter(Boolean);
const shots = option("shots");
const HEIGHTS = { 1024: 680, 1360: 860, 1728: 1000 };

/** Presses the first button with these words, or fits this selector, once it is there. */
const press = (what) => `(async () => {
  for (let i = 0; i < 100; i++) {
    const found = ${JSON.stringify(what)}.startsWith("[") ? document.querySelector(${JSON.stringify(what)}) : [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(what)}));
    if (found && !found.disabled && !found.ariaDisabled) return found.click(), new Promise((done) => setTimeout(() => done(true), 900));
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("Nothing to press: " + ${JSON.stringify(what)});
})()`;
const FIRST_EMAIL = press("[id^=email-] button");
const FOLDER = `(() => { const f = document.getElementById("fix-folder"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, "~/sample"); f.dispatchEvent(new Event("input", { bubbles: true })); return new Promise((done) => setTimeout(done, 900)); })()`;

/** Runs in the page before it loads. It answers like the desktop app would, and nothing runs on the computer. */
function desktop() {
  let n = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (run) => ((window[`_${++n}`] = run), n),
    unregisterCallback: (id) => delete window[`_${id}`],
    convertFileSrc: (path) => path,
    invoke: async (command, args) =>
      ({
        tools_installed: { programs: ["claude", "codex"], skills: [], shared: [] },
        repo_look: { path: args?.cwd, kind: "ready" },
        repo_head: "abc123",
        repo_work: { commits: [], open: [] },
        repo_changes: { commits: [], files: [], diff: "" },
        repo_picked: { commits: [], files: [], diff: "" },
        pty_spawn: 7,
        "plugin:event|listen": 1,
      })[command] ?? null,
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}

/**
 * A screen, the view it is seen in, and the parts that aren't built on the shared components yet. `steps` are done there
 * before it is measured, and `after` puts things back.
 */
const SCREENS = [
  { name: "home", path: "", role: "ceo" },
  { name: "home-engineer", path: "", role: "engineer" },
  { name: "home-gtm", path: "", role: "gtm" },
  { name: "inbox", path: "inbox" },
  { name: "inbox-email", path: "inbox", steps: [FIRST_EMAIL] },
  { name: "inbox-fix", path: "inbox", desktop: true, steps: [FIRST_EMAIL, press("Fix with AI"), FOLDER, press("Start")], after: [press("[aria-label='Close the fix']"), press("Stop")] },
  { name: "runway", path: "runway" },
  { name: "investors", path: "raise" },
  { name: "update", path: "updates?new=1" }, // writes a draft, which the next one replaces
  { name: "media", path: "media" },
  { name: "market", path: "market" },
  { name: "models", path: "models" },
  { name: "settings-apps", path: "settings?show=apps" },
  { name: "settings-company", path: "settings?show=company" },
  { name: "settings-look", path: "settings?show=look" },
  { name: "settings-data", path: "settings?show=data" },
  { name: "settings-server", path: "settings?show=server" },
  { name: "systems", path: "systems" },
].filter((s) => !only.length || only.some((o) => s.name === o || s.name.startsWith(`${o}-`)));
/** Setup, as it opens from Settings. It has a frame of its own and none of the app around it. */
const STEPS = !only.length || only.includes("setup") ? ["you", "money", "business", "apps", "ai-models", "last-bits"] : [];

const FIRST = 96; // under the top bar, the page bar and 8px
const CONTROLS = [28, 32];
const TITLE = 24; // the middle of a card's title, from the card's top
const HOLE = 370; // 30 more in a wide window, where the columns are a little wider
const LIST = 880;

/** Runs in the page. */
function measure() {
  const main = document.querySelector("main");
  const box = (e) => e.getBoundingClientRect();
  const seen = (e) => {
    const r = box(e);
    const s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && !e.closest(".sr-only, [inert]");
  };
  const filled = (e) => getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)";
  const all = (what, from = main) => [...from.querySelectorAll(what)].filter(seen);
  const name = (e) => (e.getAttribute("aria-label") || e.textContent || e.getAttribute("placeholder") || e.tagName).trim().replace(/\s+/g, " ").slice(0, 28);

  const surfaces = all("*").filter((e) => filled(e) && parseFloat(getComputedStyle(e).borderTopLeftRadius) >= 10 && box(e).width > 150 && box(e).height >= 36);
  const cards = surfaces.filter((e) => !surfaces.some((o) => o !== e && o.contains(e)));
  const at = main.scrollTop;
  const first = Math.min(...cards.map((c) => box(c).top + at));
  const left = Math.min(...cards.map((c) => box(c).left));
  const right = Math.max(...cards.map((c) => box(c).right));

  // A control is a field, or a button that looks like one. Text to press and whole rows have their own sizes.
  const controls = all("input:not([type=checkbox]):not([type=file]), select, button, [role=tab], main nav a").filter((e) => {
    if (e.closest("[data-row-press]") || e.matches("[data-row-press], .hit, .hit *")) return false;
    const s = getComputedStyle(e);
    if (e.matches("input")) return filled(e) || parseFloat(s.borderTopWidth) > 0;
    if (e.matches("select, [role=tab], nav a")) return true;
    return box(e).height <= 48 && (filled(e) || parseFloat(s.paddingLeft) >= 4) && !["inline", "inline-block"].includes(s.display) && !e.querySelector("span span, div");
  });
  const heights = {};
  for (const c of controls) (heights[Math.round(box(c).height * 10) / 10] ??= []).push(name(c));

  // An icon alone needs room for a finger or a shaky hand.
  const small = all("button").filter((e) => !e.textContent.trim() && e.querySelector("svg") && Math.min(box(e).width, box(e).height) < 27.5).map(name);

  const titles = all("[data-card-title]").map((t) => {
    const card = cards.find((c) => c.contains(t)) ?? t.parentElement;
    return { name: name(t), at: Math.round((box(t).top + box(t).height / 2 - box(card).top) * 10) / 10 };
  });

  const inkOf = (row) => {
    const marks = [];
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.data.trim() || !seen(n.parentElement) || n.parentElement.closest("option") || getComputedStyle(n.parentElement).opacity === "0") continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const edge = box(n.parentElement);
      for (const r of range.getClientRects()) if (r.width > 1) marks.push([Math.max(r.left, edge.left), Math.min(r.right, edge.right)]);
    }
    for (const e of all("img, input, select, svg", row)) if (!e.closest("[data-shy]")) marks.push([box(e).left, box(e).right]);
    for (const e of all("button", row)) if (filled(e) && !e.closest("[data-shy]")) marks.push([box(e).left, box(e).right]);
    return marks.sort((a, b) => a[0] - b[0]);
  };
  const holes = all("[data-row]").map((row) => {
    let end = Infinity;
    let widest = 0;
    for (const [from, to] of inkOf(row)) {
      widest = Math.max(widest, from - end);
      end = end === Infinity ? to : Math.max(end, to);
    }
    return { name: name(row), hole: Math.round(widest) };
  });

  // As wide as the rows and the card's padding. A pane can be wider than its rows, as in Settings.
  const lists = cards.filter((c) => !c.closest(".react-grid-item")).flatMap((c) => {
    const rows = all('[data-row="entity"]', c).map((r) => box(r).width + 48);
    return rows.length ? [{ name: name(c), width: Math.round(Math.max(...rows)) }] : [];
  });

  // One chip or tile alone on its last line looks like a mistake, in a group small enough to see at once.
  const alone = all("[data-tiles]").flatMap((group) => {
    const tops = {};
    for (const e of group.children) if (seen(e)) (tops[Math.round(box(e).top)] ??= []).push(e);
    const lines = Object.values(tops);
    return group.children.length <= 12 && lines.length > 1 && lines.at(-1).length === 1 && lines[0].length > 2 ? [name(lines.at(-1)[0])] : [];
  });

  // What a Home card can't show without scrolling, and what sticks out sideways anywhere.
  const cut = [...document.querySelectorAll(".react-grid-item")].flatMap((item) => {
    const scroller = [...item.querySelectorAll("*")].find((e) => e.scrollHeight > e.clientHeight + 1 && ["auto", "scroll"].includes(getComputedStyle(e).overflowY));
    return scroller ? [`${name(item.querySelector("h2"))} ${scroller.scrollHeight - scroller.clientHeight}`] : [];
  });
  // Text that is cut has to be readable somewhere.
  const silent = all("*").filter((e) => {
    const s = getComputedStyle(e);
    const cutOff = (s.textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1) || (s.webkitLineClamp !== "none" && e.scrollHeight > e.clientHeight + 2);
    return cutOff && !e.closest("[title]") && !e.matches("select, input, option");
  }).map(name);
  // The reply is in view as one piece, from its first line to Send.
  const reply = document.querySelector("[data-reply-card]");
  const pane = reply && box(reply.closest("[data-pane]"));
  const halfReply = Boolean(reply) && (box(reply).top < pane.top + 44 || box(reply).bottom > pane.bottom);
  const wide = main.scrollWidth > main.clientWidth + 1 ? main.scrollWidth - main.clientWidth : 0;
  return { first: Math.round(first * 10) / 10, left: Math.round(left * 10) / 10, right: Math.round(right * 10) / 10, heights, small, titles, holes, lists, alone, cut, silent, halfReply, wide, h1: document.querySelectorAll("main h1").length };
}

/** Runs in the page during setup: one width, one height, and Next ends where the fields do. */
function measureSetup() {
  const frame = document.querySelector("[data-frame]");
  const r = frame.getBoundingClientRect();
  const seen = [...frame.querySelectorAll("input, textarea, [data-row=entity], [role=group]")].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 1);
  const buttons = [...frame.querySelectorAll("button")].filter((b) => /^(Next|Done)$/.test(b.textContent.trim()));
  const heights = [...frame.querySelectorAll("input:not([type=checkbox]), select, button:not([aria-pressed], [aria-current], .hit)")].filter((e) => e.getBoundingClientRect().width > 1 && parseFloat(getComputedStyle(e).paddingLeft) >= 4).map((e) => Math.round(e.getBoundingClientRect().height));
  const scroller = [...frame.querySelectorAll("div")].find((d) => getComputedStyle(d).overflowY === "scroll");
  return {
    frame: [r.left, r.top, r.width, r.height].map(Math.round).join(" "),
    width: Math.round(r.width),
    left: Math.round(Math.min(...seen.map((b) => b.left), r.left)) - Math.round(r.left),
    fields: seen.length ? Math.round(Math.max(...seen.map((b) => b.right))) : null,
    next: Math.round(buttons[0]?.getBoundingClientRect().right ?? 0),
    heights: [...new Set(heights)],
    wide: scroller.scrollWidth > scroller.clientWidth + 1,
    h1: frame.querySelectorAll("h1").length,
  };
}

/** Runs in the page after measure(). Puts a very long name and subject in every row and title, and looks at what gives. */
function stretch() {
  const long = "A subject line from someone who writes everything they want to say in it, with the numbers and the dates, and doesn't stop there";
  const main = document.querySelector("main");
  const box = (e) => e.getBoundingClientRect();
  const surfaces = [...main.querySelectorAll("[data-card-title]")].map((t) => t.closest(".rounded-2xl")).filter(Boolean);
  const was = surfaces.map((c) => box(c).width);
  const texts = [];
  for (const row of main.querySelectorAll("[data-row], [data-row-press]")) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim().length > 3 && !n.parentElement.closest("select, option, button.shrink-0, kbd, [data-row] .shrink-0")) texts.push(n);
  }
  const old = texts.map((n) => n.data);
  for (const n of texts) n.data = long;
  const name = (e) => (e.querySelector("h2")?.textContent || "a card").slice(0, 24);
  const wrong = [];
  surfaces.forEach((c, i) => Math.abs(box(c).width - was[i]) > 1 && wrong.push(`${name(c)} got ${Math.round(box(c).width - was[i])} wider`));
  for (const [i, a] of surfaces.entries())
    for (const b of surfaces.slice(i + 1)) {
      const [r, s] = [box(a), box(b)];
      if (Math.min(r.right, s.right) - Math.max(r.left, s.left) > 1 && Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 1) wrong.push(`${name(a)} is over ${name(b)}`);
    }
  for (const row of main.querySelectorAll("[data-row]")) {
    const edge = box(row.closest(".rounded-2xl") ?? main);
    for (const e of row.querySelectorAll("select, input, button")) if (box(e).width && (box(e).right > edge.right + 1 || box(e).width < 20)) wrong.push(`a control in ${name(row.closest(".rounded-2xl") ?? main)} is pushed out`);
  }
  if (main.scrollWidth > main.clientWidth + 1) wrong.push("the page scrolls sideways");
  texts.forEach((n, i) => (n.data = old[i]));
  return [...new Set(wrong)];
}

const CHROMES = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function browser() {
  const program = CHROMES.find((p) => p && existsSync(p));
  if (!program) throw new Error("Chrome wasn't found. Set CHROME to where it is.");
  const profile = mkdtempSync(join(tmpdir(), "fundaos-layout-"));
  const child = spawn(program, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const port = await new Promise((done, fail) => {
    let said = "";
    child.stderr.on("data", (d) => {
      said += d;
      const found = said.match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (found) done(found[1]);
    });
    child.on("exit", () => fail(new Error(`Chrome stopped. ${said.slice(-300)}`)));
  });
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    if (!page) await sleep(100);
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done) => (socket.onopen = done));
  const waiting = new Map();
  let id = 0;
  socket.onmessage = (m) => {
    const answer = JSON.parse(m.data);
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  };
  const send = (method, params = {}) => new Promise((done) => (waiting.set(++id, done), socket.send(JSON.stringify({ id, method, params }))));
  const run = async (expression) => {
    const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "The page failed");
    return result.result.value;
  };
  const close = async () => {
    const gone = new Promise((done) => child.on("exit", done));
    socket.close();
    child.kill();
    await gone;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  return { send, run, close };
}

const chrome = await browser();
const { send, run } = chrome;
const VIEW = 'document.querySelector("select[aria-label=View]")';
const until = async (what, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await run(what)) return;
  throw new Error(`Waited too long for: ${what}`);
};
const settled = () => until(`!!${VIEW} && !!document.querySelector("main > *") && !document.querySelector("main [aria-busy=true]")`).then(() => sleep(500));
async function open(path) {
  await send("Page.navigate", { url: "about:blank" });
  await send("Page.navigate", { url: `${url}/#/${path}` });
  await settled();
}
async function view(role) {
  if ((await run(`${VIEW}.value`)) === role) return;
  await run(`(() => { const s = ${VIEW}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(role)}); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await until(`${VIEW}.value === ${JSON.stringify(role)} && !${VIEW}.disabled`);
  await settled();
}

const near = (a, b) => Math.abs(a - b) < 0.6;
let failed = 0;
let before;
try {
  await send("Page.enable");
  if (args.includes("--light")) await send("Page.addScriptToEvaluateOnNewDocument", { source: 'localStorage.setItem("fundaos.theme", "light")' });
  await open("");
  before = await run(`${VIEW}.value`);
  for (const width of widths) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: HEIGHTS[width] ?? 1200, deviceScaleFactor: 1, mobile: false });
    const edges = [Math.max(32, (width - 8 - 1760) / 2), 0];
    edges[1] = width - 8 - edges[0];
    console.log(`\n${width} wide. Edges should be ${edges.join(" and ")}.`);
    for (const { name, path, role, later = [], desktop: app, steps = [], after = [] } of SCREENS) {
      const boot = app && (await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${desktop})()` })).result.identifier;
      await open(path);
      await view(role ?? before);
      if (path) await open(path);
      for (const step of steps) await run(step);
      const m = await run(`(${measure})()`);
      const long = await run(`(${stretch})()`);
      const odd = Object.entries(m.heights).filter(([h]) => !CONTROLS.includes(Number(h)));
      const hole = Math.max(0, ...m.holes.map((h) => h.hole));
      const room = HOLE + (width > 1360 ? 30 : 0);
      const list = Math.max(0, ...m.lists.map((l) => l.width));
      const wrong = [
        !near(m.first, FIRST) && `first card at ${m.first}`,
        (!near(m.left, edges[0]) || !near(m.right, edges[1])) && `edges ${m.left} and ${m.right}`,
        odd.length && !later.includes("controls") && `controls ${odd.map(([h, who]) => `${h} (${[...new Set(who)].slice(0, 3).join(", ")})`).join("; ")}`,
        m.small.length && !later.includes("controls") && `small icon buttons ${[...new Set(m.small)].join(", ")}`,
        !later.includes("titles") && m.titles.some((t) => !near(t.at, TITLE)) && `titles ${m.titles.filter((t) => !near(t.at, TITLE)).map((t) => `${t.name} at ${t.at}`).join(", ")}`,
        hole > room && `holes ${m.holes.filter((h) => h.hole > room).map((h) => `${h.name} ${h.hole}`).join(", ")}`,
        list > LIST && `list card ${list} wide`,
        m.alone.length && `alone on a line: ${m.alone.join(", ")}`,
        m.silent.length && !later.includes("tooltips") && `cut without a tooltip: ${[...new Set(m.silent)].join(", ")}`,
        long.length && `with long text, ${long.join(", ")}`,
        m.halfReply && "the reply is cut",
        m.wide && `${m.wide} too wide`,
        m.h1 !== 1 && `${m.h1} main headings`,
      ].filter(Boolean);
      failed += wrong.length;
      const facts = `first ${m.first}  edges ${m.left}-${m.right}  controls ${Object.keys(m.heights).join(" ") || "none"}  titles ${m.titles.length ? [...new Set(m.titles.map((t) => t.at))].join(" ") : "none"}  hole ${m.holes.length ? hole : "none"}  list ${list || "none"}`;
      console.log(`${wrong.length ? "FAIL" : "ok  "} ${name.padEnd(16)} ${facts}${m.cut.length ? `  scrolls: ${m.cut.join(", ")}` : ""}`);
      for (const w of wrong) console.log(`       ${w}`);
      if (later.length) console.log(`       not checked yet: ${later.join(", ")}`);
      if (shots) {
        mkdirSync(shots, { recursive: true });
        const { result } = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(shots, `${name}-${width}.png`), Buffer.from(result.data, "base64"));
      }
      for (const step of after) await run(step);
      if (boot) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: boot });
    }
    let frame;
    for (const step of STEPS) {
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: `${url}/#/setup?step=${step}` });
      await until('!!document.querySelector("[data-frame] h1") && !document.querySelector("[aria-busy=true]")');
      await sleep(500);
      const m = await run(`(${measureSetup})()`);
      frame ??= m.frame;
      const wrong = [
        m.frame !== frame && `the frame is ${m.frame} here and ${frame} before`,
        m.width !== 640 && `${m.width} wide`,
        m.left !== 0 && `something starts ${m.left} off the left edge`,
        m.fields !== null && m.fields !== m.next && `the fields end at ${m.fields} and Next at ${m.next}`,
        m.heights.some((h) => !CONTROLS.includes(h)) && `controls ${m.heights.join(" ")}`,
        m.wide && "it scrolls sideways",
        m.h1 !== 1 && `${m.h1} main headings`,
      ].filter(Boolean);
      failed += wrong.length;
      console.log(`${wrong.length ? "FAIL" : "ok  "} ${`setup-${step}`.padEnd(16)} frame ${m.frame}  fields to ${m.fields ?? "none"}  Next to ${m.next}  controls ${m.heights.join(" ")}`);
      for (const w of wrong) console.log(`       ${w}`);
      if (shots) {
        mkdirSync(shots, { recursive: true });
        const { result } = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(shots, `setup-${step}-${width}.png`), Buffer.from(result.data, "base64"));
      }
    }
  }
} finally {
  if (before) await open("").then(() => view(before)).catch(() => undefined);
  await chrome.close();
}
console.log(failed ? `\n${failed} to fix.` : "\nEvery screen holds.");
process.exit(failed ? 1 : 0);
