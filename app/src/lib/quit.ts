/*
 * Asks before the app quits while something still runs in a terminal, or while a reply waits out its time to undo and
 * would stay behind. The desktop part (src-tauri/src/quit.rs) decides
 * when. It is on top of everything and apart from React, so it also works when a screen has failed.
 */

/** What the question says. */
export const running = (count: number) =>
  count === 1 ? "A terminal is still working. Quitting stops it." : `${count} terminals are still working. Quitting stops them.`;

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** What quitting would hold back. */
export const heldBack = (names: string[]) =>
  names.length === 1 ? `Your reply to ${names[0]} hasn't gone out yet.` : `Your replies to ${list(names)} haven't gone out yet.`;

interface Waiting {
  /** Who the replies that haven't gone out are for. */
  held: () => string[];
  /** True once all of them went out. */
  send: () => Promise<boolean>;
  /** Keeps them as drafts. */
  drop: () => void;
}
let waiting: Waiting | null = null;

/** Told by what sends replies, so this doesn't need the rest of the app. The desktop part hears of each change, because at quitting time it has to know. */
export function beforeQuitting(what: Waiting, subscribe: (fn: () => void) => void) {
  waiting = what;
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  const say = () => void import("@tauri-apps/api/core").then(({ invoke }) => invoke("quit_held", { names: what.held() })).catch(() => undefined);
  subscribe(say);
}

const BUTTON = "rounded-lg px-3.5 py-2 text-sm font-medium";

let open: HTMLDialogElement | null = null;

function ask({ working, held }: { working: number; held: string[] }, answer: (quit: boolean) => void) {
  open?.remove();
  const box = document.createElement("dialog");
  open = box;
  box.className = "m-auto w-[380px] max-w-[92vw] rounded-2xl bg-base-2 p-6 text-fg shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45";
  box.setAttribute("aria-labelledby", "quit-title");
  const title = document.createElement("h2");
  title.id = "quit-title";
  title.className = "text-lg font-medium";
  title.textContent = "Quit FundaOS?";
  const text = document.createElement("p");
  text.className = "mt-2 text-sm leading-relaxed text-muted";
  text.textContent = [...(held.length ? [heldBack(held)] : []), ...(working ? [running(working)] : [])].join(" ");
  const buttons = document.createElement("div");
  buttons.className = "mt-5 flex gap-2";
  const button = (label: string, look: string, quit: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `${BUTTON} ${look}`;
    b.textContent = label;
    b.onclick = () => done(quit);
    return b;
  };
  /** Quits once the replies are out. When one couldn't go out, the app stays open, and its notice says why. */
  async function sendFirst(b: HTMLButtonElement) {
    if (b.disabled) return;
    b.disabled = true;
    b.textContent = "Sending…";
    const out = await waiting!.send().catch(() => false);
    if (open === box) done(out);
  }
  function done(quit: boolean) {
    box.close();
    box.remove();
    open = null;
    answer(quit);
  }
  const [first, second] = ["bg-fg text-bg hover:opacity-90", "bg-base-3 text-fg hover:bg-base-4"];
  if (held.length && waiting) {
    const send = button("Send and quit", first, false);
    send.onclick = () => void sendFirst(send);
    const drop = button("Don't send", second, true);
    drop.onclick = () => (waiting!.drop(), done(true));
    buttons.append(send, drop, button("Cancel", "text-muted hover:text-fg", false));
  } else buttons.append(button("Keep it open", first, false), button("Quit", second, true));
  box.append(title, text, buttons);
  // Escape keeps the app open.
  box.addEventListener("cancel", (e) => {
    e.preventDefault();
    done(false);
  });
  document.body.append(box);
  box.showModal();
}

if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
  void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]).then(([{ listen }, { invoke }]) =>
    listen<{ working: number; held: string[] }>("quit-asked", (e) => ask(e.payload, (quit) => void invoke("quit_answer", { quit }))),
  );
}
