import { Clock } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { fieldValue, readField, snoozeOptions, whenLabel } from "../../lib/snooze";
import { Button } from "../ui";

const item = "flex w-full items-center justify-between gap-6 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-[13px] text-fg hover:bg-base-3 focus:bg-base-3 focus:outline-none";

/** Hides an email until a time the founder picks. `open` lives in the Inbox, so S can open it. */
export default function SnoozeButton({ open, setOpen, onSnooze }: { open: boolean; setOpen: (open: boolean) => void; onSnooze: (at: Date) => void }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} className="relative">
      <Button
        variant="ghost"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Hide it until later (S)"
      >
        <Clock className="h-4 w-4" /> Snooze
      </Button>
      {open && (
        <Menu
          root={root}
          onSnooze={onSnooze}
          close={(refocus) => {
            setOpen(false);
            if (refocus) root.current?.querySelector("button")?.focus();
          }}
        />
      )}
    </div>
  );
}

function Menu({ root, onSnooze, close }: { root: React.RefObject<HTMLDivElement | null>; onSnooze: (at: Date) => void; close: (refocus: boolean) => void }) {
  const [options] = useState(() => snoozeOptions());
  const [choosing, setChoosing] = useState(false);
  const [value, setValue] = useState(() => fieldValue(options.find((o) => o.label === "Tomorrow morning")!.at));
  const [error, setError] = useState("");
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [choosing]);

  const closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && closing.current(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [root]);

  function onKeyDown(e: KeyboardEvent) {
    // While this is open, single keys and ⌘↵ must not act on the email behind it.
    if (e.key === "Enter" || !(e.metaKey || e.ctrlKey)) e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (!choosing && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const all = [...menu.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
      const at = all.indexOf(document.activeElement as HTMLElement);
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
    } else if (e.key === "Enter" && e.repeat) {
      e.preventDefault();
    }
  }

  return (
    <div
      ref={menu}
      role={choosing ? "dialog" : "menu"}
      aria-label="Snooze until"
      onKeyDown={onKeyDown}
      onBlur={(e) => e.relatedTarget && !root.current?.contains(e.relatedTarget) && close(false)}
      className="appear absolute right-0 top-full z-20 mt-2 min-w-64 rounded-xl bg-base-2 p-1.5 shadow-lg ring-1 ring-[rgb(var(--border))]"
    >
      {choosing ? (
        <form
          noValidate
          className="p-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              onSnooze(readField(value));
            } catch (problem) {
              setError((problem as Error).message);
            }
          }}
        >
          <label htmlFor="snooze-until" className="block text-xs text-muted">
            Bring it back on
          </label>
          <input
            id="snooze-until"
            type="datetime-local"
            value={value}
            min={fieldValue(new Date())}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
            aria-invalid={Boolean(error)}
            aria-describedby="snooze-problem"
            className="mt-1.5 w-full rounded-lg bg-base px-3 py-2 text-[13px] text-fg outline-none ring-1 ring-[rgb(var(--border))] focus:ring-[rgb(var(--ring))] dark:[color-scheme:dark]"
          />
          <div id="snooze-problem" role="alert" className="mt-1.5 text-xs text-bad empty:hidden">
            {error}
          </div>
          <div className="mt-2.5 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => close(true)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Snooze
            </Button>
          </div>
        </form>
      ) : (
        <>
          {options.map((o) => (
            <button key={o.label} role="menuitem" tabIndex={-1} onClick={() => onSnooze(o.at)} className={item}>
              {o.label}
              <span className="text-xs text-subtle">{whenLabel(o.at).replace(/^(today|tomorrow) /, "")}</span>
            </button>
          ))}
          <button role="menuitem" tabIndex={-1} onClick={() => setChoosing(true)} className={item}>
            Choose a date…
          </button>
        </>
      )}
    </div>
  );
}
