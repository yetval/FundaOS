/*
 * Asks before the app quits while something still runs in a terminal. The desktop part (src-tauri/src/quit.rs) decides
 * when. It is on top of everything and apart from React, so it also works when a screen has failed.
 */

/** What the question says. */
export const running = (count: number) =>
  count === 1 ? "A terminal is still working. Quitting stops it." : `${count} terminals are still working. Quitting stops them.`;

const BUTTON = "rounded-lg px-3.5 py-2 text-sm font-medium";

let open: HTMLDialogElement | null = null;

function ask(count: number, answer: (quit: boolean) => void) {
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
  text.textContent = running(count);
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
  buttons.append(button("Keep it open", "bg-fg text-bg hover:opacity-90", false), button("Quit", "bg-base-3 text-fg hover:bg-base-4", true));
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
    listen<number>("quit-asked", (e) => ask(e.payload, (quit) => void invoke("quit_answer", { quit }))),
  );
}
