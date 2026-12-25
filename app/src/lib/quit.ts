/*
 * Asks before the app quits, or its page is drawn anew, while something still runs in a terminal. Quitting and opening
 * another company also ask while a reply waits out its time to undo, because it would stay behind. The desktop part
 * (src-tauri/src/quit.rs) decides when. It is on top of everything and apart from React, so it also works when a screen has failed.
 */

export type Why = "quit" | "reload" | "go on";
const WORDS: Record<Why, { title: string; act: string; no: string; yes: string }> = {
  quit: { title: "Quit FundaOS?", act: "Quitting", no: "Keep it open", yes: "Quit" },
  reload: { title: "Reload FundaOS?", act: "Reloading", no: "Don't reload", yes: "Reload" },
  "go on": { title: "Stop the terminal?", act: "This", no: "Keep it running", yes: "Stop it" },
};

/** What would be lost: how many terminals work, and who the replies that haven't gone out are for. */
interface Losing {
  working: number;
  held: string[];
}

/** What the question says. */
export const running = (count: number, why: Why = "quit") =>
  count === 1 ? `A terminal is still working. ${WORDS[why].act} stops it.` : `${count} terminals are still working. ${WORDS[why].act} stops them.`;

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

/** One question for everything that would be lost, so nothing is answered without being seen. */
function ask({ working, held }: Losing, why: Why, answer: (yes: boolean) => void) {
  open?.remove();
  const box = document.createElement("dialog");
  open = box;
  box.className = "m-auto w-[380px] max-w-[92vw] rounded-2xl bg-base-2 p-6 text-fg shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45";
  box.setAttribute("aria-labelledby", "quit-title");
  const title = document.createElement("h2");
  title.id = "quit-title";
  title.className = "text-lg font-medium";
  title.textContent = why !== "go on" ? WORDS[why].title : held.length ? "Before you go on" : working > 1 ? `Stop ${working} terminals?` : WORDS[why].title;
  const text = document.createElement("p");
  text.className = "mt-2 text-sm leading-relaxed text-muted";
  text.textContent = [...(held.length ? [heldBack(held)] : []), ...(working ? [running(working, why)] : [])].join(" ");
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
    const send = button(`Send and ${why}`, first, false);
    send.onclick = () => void sendFirst(send);
    const drop = button("Don't send", second, true);
    drop.onclick = () => (waiting!.drop(), done(true));
    buttons.append(send, drop, button("Cancel", "text-muted hover:text-fg", false));
  } else buttons.append(button(WORDS[why].no, first, false), button(WORDS[why].yes, second, true));
  box.append(title, text, buttons);
  // Escape changes nothing. The screen behind has keys of its own, and must not get any of these.
  box.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Escape") return;
    e.preventDefault();
    done(false);
  });
  box.addEventListener("cancel", (e) => {
    e.preventDefault();
    done(false);
  });
  document.body.append(box);
  box.showModal();
}

const desktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const tell = async (command: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<number>(command, args);

/**
 * Before something that ends with a new page, such as opening another company: whether it may. It stops what runs in a
 * terminal, and a reply that is still held would wait for this company to come back, so the founder is asked. After a no,
 * nothing may have changed yet. A plain "reload" keeps the replies, and they go out after it.
 */
export async function mayReload(why: Why = "go on"): Promise<boolean> {
  const working = desktop() ? await tell("terminals_working").catch(() => 0) : 0;
  const held = why === "reload" ? [] : (waiting?.held() ?? []);
  if ((working || held.length) && !(await new Promise<boolean>((done) => ask({ working, held }, why, done)))) return false;
  await allowReload();
  return true;
}

/** The page may be drawn anew without asking. False takes that back, for when it didn't come to it. */
export const allowReload = async (reload = true) => {
  if (desktop()) await tell("reload_answer", { reload }).catch(() => undefined);
};

/** The system's own menu has Reload in it, and its words are not ours. It stays where text can be copied, pasted or looked up. */
export function keepsMenu(target: Pick<Element, "closest"> | null, selected: string): boolean {
  return Boolean(selected.trim() || target?.closest("input, textarea, [contenteditable], .selectable, .xterm"));
}

if (desktop()) {
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<Losing>("quit-asked", (e) => ask(e.payload, "quit", (quit) => void tell("quit_answer", { quit })));
    void listen<number>("reload-asked", (e) => ask({ working: e.payload, held: [] }, "reload", (yes) => void allowReload(yes).then(() => yes && window.location.reload())));
  });
  if (!import.meta.env.DEV)
    window.addEventListener("contextmenu", (e) => {
      if (!keepsMenu(e.target instanceof Element ? e.target : null, String(window.getSelection() ?? ""))) e.preventDefault();
    });
}
