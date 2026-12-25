/*
 * Asks before the app quits, or its page is drawn anew, while something still runs in a terminal. The desktop part
 * (src-tauri/src/quit.rs) decides when. It is on top of everything and apart from React, so it also works when a screen has failed.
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

const BUTTON = "rounded-lg px-3.5 py-2 text-sm font-medium";

let open: HTMLDialogElement | null = null;

function ask(count: number, why: Why, answer: (yes: boolean) => void) {
  open?.remove();
  const box = document.createElement("dialog");
  open = box;
  box.className = "m-auto w-[380px] max-w-[92vw] rounded-2xl bg-base-2 p-6 text-fg shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45";
  box.setAttribute("aria-labelledby", "quit-title");
  const title = document.createElement("h2");
  title.id = "quit-title";
  title.className = "text-lg font-medium";
  title.textContent = why === "go on" && count > 1 ? `Stop ${count} terminals?` : WORDS[why].title;
  const text = document.createElement("p");
  text.className = "mt-2 text-sm leading-relaxed text-muted";
  text.textContent = running(count, why);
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
  function done(quit: boolean) {
    box.close();
    box.remove();
    open = null;
    answer(quit);
  }
  buttons.append(button(WORDS[why].no, "bg-fg text-bg hover:opacity-90", false), button(WORDS[why].yes, "bg-base-3 text-fg hover:bg-base-4", true));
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
 * terminal, so with anything running the founder is asked. After a no, nothing may have changed yet.
 */
export async function mayReload(): Promise<boolean> {
  if (!desktop()) return true;
  const count = await tell("terminals_working").catch(() => 0);
  if (count && !(await new Promise<boolean>((done) => ask(count, "go on", done)))) return false;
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
    void listen<number>("quit-asked", (e) => ask(e.payload, "quit", (quit) => void tell("quit_answer", { quit })));
    void listen<number>("reload-asked", (e) => ask(e.payload, "reload", (yes) => void allowReload(yes).then(() => yes && window.location.reload())));
  });
  if (!import.meta.env.DEV)
    window.addEventListener("contextmenu", (e) => {
      if (!keepsMenu(e.target instanceof Element ? e.target : null, String(window.getSelection() ?? ""))) e.preventDefault();
    });
}
