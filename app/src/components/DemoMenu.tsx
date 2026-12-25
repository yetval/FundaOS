import { LogOut, RotateCcw, Sparkle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../lib/app";
import { ownName, restartDemo } from "../lib/demo";
import { allowReload, mayReload } from "../lib/quit";
import { leave, localServer } from "../lib/server";
import { cn } from "../lib/utils";
import { menuClass, MenuItem } from "./ui";

/** Says that this is the demo, and starts it over, any number of times. */
export default function DemoMenu() {
  const { me } = useApp();
  const name = ownName(me);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  async function run(work: () => Promise<void>) {
    if (!(await mayReload())) return;
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
      void allowReload(false);
      setProblem((e as Error).message);
      setBusy(false);
    }
  }
  function onKey(e: React.KeyboardEvent) {
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") {
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    } else if (by) items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const items = [
    { label: "Set up a new company", icon: Sparkle, run: () => restartDemo(me!, true) },
    { label: "Start the sample over", icon: RotateCcw, run: () => restartDemo(me!, false) },
    ...(localServer().available ? [{ label: "Leave the demo", icon: LogOut, run: leave }] : []),
  ];
  return (
    <div ref={box} className="relative" onKeyDown={open ? onKey : undefined} onBlur={(e) => e.relatedTarget && !box.current?.contains(e.relatedTarget) && setOpen(false)}>
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Made-up data. Nothing is sent."
        className="press-fill flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm text-muted transition-colors hover:bg-base-3 hover:text-fg"
      >
        {name && <span className="max-w-36 truncate text-fg">{name}</span>}
        Demo
      </button>
      {open && (
        <div role="menu" aria-label="Demo" aria-describedby="demo-clears" className={cn(menuClass, "absolute right-0 top-full z-30 mt-1 w-60")}>
          {items.map(({ label, icon: Icon, run: work }) => (
            <MenuItem
              key={label}
              role="menuitem"
              tabIndex={-1}
              disabled={busy}
              onClick={() => void run(work)}
            >
              <Icon aria-hidden className="h-4 w-4 text-subtle" strokeWidth={1.75} /> {label}
            </MenuItem>
          ))}
          <p id="demo-clears" className="px-2.5 pb-1.5 pt-2 text-xs leading-relaxed text-subtle">
            Starting over clears sent replies, boards and the hire plan.
          </p>
          {problem && (
            <p role="alert" className="px-2.5 py-2 text-xs text-bad">
              {problem}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
