/*
 * Asks before the app quits, or its page is drawn anew, while something still runs in a terminal. Quitting and opening
 * another company also ask while a reply waits out its time to undo, because it would stay behind. The desktop part
 * (src-tauri/src/quit.rs) decides when. It is on top of everything and apart from React, so it also works when a screen has failed.
 *
 * While it asks, no reply goes out by itself, so what it says stays true for as long as it is open.
 */

export type Why = "quit" | "reload" | "go on";
const WORDS: Record<Why, { title: string; act: string; no: string; yes: string }> = {
  quit: { title: "Quit FundaOS?", act: "Quitting", no: "Keep it open", yes: "Quit" },
  reload: { title: "Reload FundaOS?", act: "Reloading", no: "Don't reload", yes: "Reload" },
  "go on": { title: "Stop the terminal?", act: "This", no: "Keep it running", yes: "Stop it" },
};

/** What the question says. */
export const running = (count: number, why: Why = "quit") =>
  count === 1 ? `A terminal is still working. ${WORDS[why].act} stops it.` : `${count} terminals are still working. ${WORDS[why].act} stops them.`;

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** What quitting would hold back. */
export const heldBack = (names: string[]) =>
  names.length === 1 ? `Your reply to ${names[0]} hasn't gone out yet.` : `Your replies to ${list(names)} haven't gone out yet.`;

/** What is said of replies that are past their time to undo. Whether they arrive isn't known yet. */
export const onTheWay = (names: string[]) =>
  names.length === 1 ? `Your reply to ${names[0]} is being sent right now.` : `Your replies to ${list(names)} are being sent right now.`;

interface Waiting {
  /** Who the replies are for that haven't gone out and can be taken back. */
  held: () => string[];
  /** Who the replies are for that are on their way. */
  going: () => string[];
  /** Sends what is held, and waits for the rest. True once all of them went out. */
  send: () => Promise<boolean>;
  /** Keeps what is held as drafts. False when one is on its way already. */
  drop: () => boolean;
  /** Nothing goes out by itself until `resume`. */
  pause: () => void;
  resume: () => void;
}
let waiting: Waiting | null = null;
let follow: (fn: () => void) => () => void = () => () => undefined;

/** Told by what sends replies, so this doesn't need the rest of the app. The desktop part hears of each change, because at quitting time it has to know. */
export function beforeQuitting(what: Waiting, subscribe: (fn: () => void) => () => void) {
  waiting = what;
  follow = subscribe;
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  const say = () => void import("@tauri-apps/api/core").then(({ invoke }) => invoke("quit_held", { names: [...what.held(), ...what.going()] })).catch(() => undefined);
  subscribe(say);
}

const BUTTON = "rounded-lg px-3.5 py-2 text-sm font-medium";

/** Answers the question that is open with no. */
let close: (() => void) | null = null;

/**
 * One question for everything that would be lost, so nothing is answered without being seen. What it says of the replies
 * is how they are now: one can be past taking back when it opens, and arrive while it is open.
 */
function ask(working: number, why: Why, answer: (yes: boolean) => void) {
  close?.();
  const replies = why === "reload" ? null : waiting; // they are kept through a reload, and go out after it
  waiting?.pause();
  const box = document.createElement("dialog");
  box.className = "m-auto w-[380px] max-w-[92vw] rounded-2xl bg-base-2 p-6 text-fg shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45";
  box.setAttribute("aria-labelledby", "quit-title");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true"); // Z behind it must not undo anything
  const title = document.createElement("h2");
  title.id = "quit-title";
  title.className = "text-lg font-medium";
  const text = document.createElement("p");
  text.className = "mt-2 text-sm leading-relaxed text-muted";
  const buttons = document.createElement("div");
  buttons.className = "mt-5 flex flex-wrap gap-2";
  const button = (label: string, look: string, run: (b: HTMLButtonElement) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `${BUTTON} ${look}`;
    b.textContent = label;
    b.onclick = () => run(b);
    return b;
  };
  let sending = false;
  /** Goes on once the replies are out. When one couldn't go out, the app stays open, and its notice says why. */
  async function sendFirst(b: HTMLButtonElement) {
    if (sending) return;
    sending = true;
    b.disabled = true;
    b.textContent = "Sending…";
    const out = await replies!.send().catch(() => false);
    if (box.isConnected) done(out);
  }
  function done(yes: boolean) {
    unfollow();
    box.close();
    box.remove();
    close = null;
    waiting?.resume();
    answer(yes);
  }
  let drawn = "";
  function draw(tooLate = false) {
    const [held, going] = [replies?.held() ?? [], replies?.going() ?? []];
    const now = JSON.stringify([held, going]);
    if (sending || (now === drawn && !tooLate)) return;
    const again = drawn !== "";
    drawn = now;
    const left = held.length + going.length;
    title.textContent = why !== "go on" ? WORDS[why].title : left || !working ? "Before you go on" : working > 1 ? `Stop ${working} terminals?` : WORDS[why].title;
    text.textContent = [
      ...(held.length ? [heldBack(held)] : []),
      ...(going.length ? [`${tooLate ? "It's too late to take it back. " : ""}${onTheWay(going)}`] : []),
      ...(working ? [running(working, why)] : []),
      ...(left || working ? [] : ["Nothing is waiting any more."]),
    ].join(" ");
    const [first, second, quiet] = ["bg-fg text-bg hover:opacity-90", "bg-base-3 text-fg hover:bg-base-4", "text-muted hover:text-fg"];
    const no = () => done(false);
    const yes = () => done(true);
    if (left) {
      const act = why === "quit" ? "Quit" : "Go on";
      buttons.replaceChildren(
        button(held.length ? `Send and ${why}` : `${act} once it's sent`, first, (b) => void sendFirst(b)),
        ...(held.length ? [button("Don't send", second, () => (replies!.drop() ? yes() : draw(true)))] : []),
        button("Cancel", quiet, no),
      );
    } else if (working || why !== "go on") buttons.replaceChildren(button(WORDS[why].no, first, no), button(WORDS[why].yes, second, yes));
    else buttons.replaceChildren(button("Go on", first, yes), button("Cancel", quiet, no));
    if (again) buttons.querySelector("button")?.focus();
  }
  const unfollow = replies ? follow(() => draw()) : () => undefined;
  close = () => done(false);
  draw();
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

/** Whether a reply is held or on its way. */
const replying = () => Boolean(waiting && (waiting.held().length || waiting.going().length));

const desktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const tell = async (command: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<number>(command, args);

/**
 * Before something that ends with a new page, such as opening another company: whether it may. It stops what runs in a
 * terminal, and a reply that is still held would wait for this company to come back, so the founder is asked. After a no,
 * nothing may have changed yet. A plain "reload" keeps the replies, and they go out after it.
 */
export async function mayReload(why: Why = "go on"): Promise<boolean> {
  const working = desktop() ? await tell("terminals_working").catch(() => 0) : 0;
  if ((working || (why !== "reload" && replying())) && !(await new Promise<boolean>((done) => ask(working, why, done)))) return false;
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
    const answer = (quit: boolean) => void tell("quit_answer", { quit });
    // What the desktop part knew of the replies can be a moment old.
    void listen<{ working: number }>("quit-asked", ({ payload: { working } }) => (working || replying() ? ask(working, "quit", answer) : answer(true)));
    void listen<number>("reload-asked", (e) => ask(e.payload, "reload", (yes) => void allowReload(yes).then(() => yes && window.location.reload())));
  });
  if (!import.meta.env.DEV)
    window.addEventListener("contextmenu", (e) => {
      if (!keepsMenu(e.target instanceof Element ? e.target : null, String(window.getSelection() ?? ""))) e.preventDefault();
    });
}
