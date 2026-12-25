import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Role } from "../lib/api";
import { useDialogFocus } from "../lib/dialog";
import { isShortcut } from "../lib/access";
import { isTyping } from "../lib/keys";
import { navFor } from "../lib/nav";
import { modKey } from "../lib/utils";
import { Kbd } from "./ui";
import { isDesktop } from "../workspace/catalog";

type Line = [keys: string[], what: string];

const INBOX: Line[] = [
  [["↑", "↓"], "Next or previous email"],
  [["←", "→"], "Next or previous list"],
  [["R"], "Write the reply"],
  [["D"], "Draft a reply"],
  [[`${modKey}↵`], "Send, from the reply"],
  [["E"], "Mark done"],
  [["S"], "Snooze"],
  [["U"], "Move back to the inbox"],
  [["Z"], "Undo"],
  [["/"], "Search"],
  [["Esc"], "Close the email"],
];

const CARDS: Line[] = [
  [["↑", "↓", "←", "→"], "Move the card"],
  [["⇧←", "⇧→"], "Narrower or wider"],
  [["⇧↑", "⇧↓"], "Shorter or taller"],
  [["⌫"], "Remove the card"],
  [["Z", "⇧Z"], "Undo, redo"],
];

const anywhere = (role: Role): Line[] => [
  ...navFor(role).map(({ label }, i): Line => [[`${modKey}${i + 1}`], label]),
  [[`${modKey}K`], "Ask or jump"],
  [[`${modKey},`], "Settings"],
  // A browser has its own.
  ...(isDesktop() ? [[[`${modKey}+`, `${modKey}−`, `${modKey}0`], "Larger, smaller, usual size"] as Line] : []),
  [["?"], "This list"],
];

/** Every shortcut, over any screen. ? opens it, and so does the "fundaos:shortcuts" event. `off` while another window is open. */
export default function Shortcuts({ role, off }: { role: Role; off: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useDialogFocus(box, open);
  useEffect(() => {
    if (open) close.current?.focus();
  }, [open]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("fundaos:shortcuts", show);
    return () => window.removeEventListener("fundaos:shortcuts", show);
  }, []);

  useEffect(() => {
    if (open || off) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || !isShortcut(e.key) || e.metaKey || e.ctrlKey || e.defaultPrevented || isTyping(e.target)) return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, off]);

  useEffect(() => {
    if (!open) return;
    // Ahead of the screen's own keys, so E can't mark an email done behind the list.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") return;
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (!(e.metaKey || e.ctrlKey) || e.key === "Enter") e.stopPropagation();
      // ⌘K and the shortcuts between screens still work, and leave this behind.
      else if (/^[1-9k,]$/i.test(e.key)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="fixed inset-0 z-50 bg-black/45"
            onClick={() => setOpen(false)}
          />
          <motion.div
            ref={box}
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="fixed left-1/2 top-[10vh] z-50 max-h-[80vh] w-[640px] max-w-[92vw] -translate-x-1/2 overflow-y-auto rounded-2xl bg-base-2 px-6 pb-6 pt-5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex items-center justify-between">
              <h2 id="shortcuts-title" className="text-lg font-medium text-fg">
                Keyboard shortcuts
              </h2>
              <button ref={close} onClick={() => setOpen(false)} title="Close" aria-label="Close" className="-mr-1.5 rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-x-10">
              <div className="space-y-5">
                <List title="Anywhere" lines={anywhere(role)} />
                <List title="On a card, in Customize" lines={CARDS} />
              </div>
              <List title="In the inbox" lines={INBOX} />
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function List({ title, lines }: { title: string; lines: Line[] }) {
  return (
    <section>
      <h3 className="pb-1.5 text-sm font-medium text-muted">{title}</h3>
      <dl>
        {lines.map(([keys, what]) => (
          <div key={what} className="flex items-center justify-between gap-4 py-1 text-sm">
            <dt className="text-fg">{what}</dt>
            <dd className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
