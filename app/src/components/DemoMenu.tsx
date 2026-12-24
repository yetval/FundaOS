import { LogOut, RotateCcw, Sparkle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../lib/app";
import { restartDemo } from "../lib/demo";
import { leave, localServer } from "../lib/server";
import { cn } from "../lib/utils";

/** Says that this is the sample company, and starts it over, any number of times. */
export default function DemoMenu() {
  const { me } = useApp();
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
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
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
    <div ref={box} className="relative" onKeyDown={open ? onKey : undefined}>
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Made-up data. Nothing is sent."
        className="mr-1 whitespace-nowrap rounded-lg bg-base-3 px-2 py-1 text-xs font-medium text-muted transition-colors duration-150 hover:bg-base-4 hover:text-fg"
      >
        Demo
      </button>
      {open && (
        <div role="menu" aria-label="Demo" className="appear absolute right-0 top-full z-30 mt-2 w-56 rounded-xl bg-base-3 p-1.5 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]">
          {items.map(({ label, icon: Icon, run: work }) => (
            <button
              key={label}
              role="menuitem"
              tabIndex={-1}
              disabled={busy}
              onClick={() => void run(work)}
              className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-fg outline-none hover:bg-base-4 focus:bg-base-4", busy && "opacity-60")}
            >
              <Icon aria-hidden className="h-4 w-4 text-subtle" strokeWidth={1.75} /> {label}
            </button>
          ))}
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
