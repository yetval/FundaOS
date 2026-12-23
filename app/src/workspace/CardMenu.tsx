import { ArrowUpRight, Check, Copy, MoreHorizontal, Pencil, Trash2, Type, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "../lib/dialog";
import { cn } from "../lib/utils";
import { TINTS, WIDTHS, type Tint } from "./look";

interface Props {
  title: string;
  width: number;
  minWidth: number;
  tint: Tint;
  bare: boolean;
  onWidth: (w: number) => void;
  onTint: (tint: Tint) => void;
  onBare: () => void;
  onRename: () => void;
  onRemove: () => void;
  onDuplicate?: () => void;
  onOpen?: () => void;
  className?: string;
}

/** Everything a founder can change about one card. It floats above the board, so no card cuts it off. */
export default function CardMenu(props: Props) {
  const { title, width, minWidth, tint, bare, className } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0 });
  useDialogFocus(box, open);

  useLayoutEffect(() => {
    if (!open || !button.current || !box.current) return;
    const b = button.current.getBoundingClientRect();
    const m = box.current.getBoundingClientRect();
    const below = b.bottom + 6 + m.height <= window.innerHeight - 8;
    setAt({ left: Math.max(8, Math.min(b.right - m.width, window.innerWidth - m.width - 8)), top: below ? b.bottom + 6 : Math.max(8, b.top - m.height - 6) });
    box.current.querySelector<HTMLElement>("button")?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    const main = button.current?.closest("main");
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    main?.addEventListener("scroll", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      main?.removeEventListener("scroll", close);
    };
  }, [open]);

  const Item = ({ icon: Icon, label, run, on, bad }: { icon: LucideIcon; label: string; run: () => void; on?: boolean; bad?: boolean }) => (
    <button
      onClick={() => {
        setOpen(false);
        run();
      }}
      {...(on !== undefined && { "aria-pressed": on })}
      className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-base-4", bad ? "text-bad" : "text-fg")}
    >
      <Icon aria-hidden className={cn("h-4 w-4", !bad && "text-subtle")} strokeWidth={1.75} />
      <span className="flex-1">{label}</span>
      {on && <Check aria-hidden className="h-4 w-4 text-subtle" />}
    </button>
  );

  return (
    <>
      <button
        ref={button}
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Change ${title}`}
        title="Size, color and more"
        className={cn("rounded-lg p-1.5 text-subtle transition-[opacity,background-color,color] duration-150 hover:bg-base-4 hover:text-fg", open ? "bg-base-4 text-fg opacity-100" : className)}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open &&
        createPortal(
          <div ref={box} role="dialog" aria-label={`Change ${title}`} style={at} className="appear fixed z-40 w-60 rounded-xl bg-base-3 p-1.5 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]">
            <div className="px-2.5 pb-2.5 pt-2">
              <div className="text-xs text-subtle">Width</div>
              <div role="group" aria-label="Width" className="mt-1.5 flex gap-1">
                {WIDTHS.map(({ w, name, short }) => (
                  <button
                    key={w}
                    onClick={() => props.onWidth(w)}
                    disabled={w < minWidth}
                    aria-pressed={width === w}
                    aria-label={name}
                    title={name}
                    className={cn("flex h-8 flex-1 items-center justify-center rounded-lg text-sm disabled:opacity-30", width === w ? "bg-fg text-bg" : "bg-base-4 text-fg enabled:hover:brightness-125")}
                  >
                    {short}
                  </button>
                ))}
              </div>
              <div className="mt-3 text-xs text-subtle">Color</div>
              <div role="group" aria-label="Color" className="mt-1.5 flex gap-2">
                {TINTS.map((t) => (
                  <button
                    key={t}
                    data-tint={t}
                    onClick={() => props.onTint(t)}
                    aria-pressed={tint === t}
                    aria-label={t === "none" ? "No color" : t}
                    title={t === "none" ? "No color" : t[0].toUpperCase() + t.slice(1)}
                    className={cn("card-swatch h-6 w-6 rounded-full", tint === t && "outline-2 outline-offset-2 outline-[rgb(var(--fg))]")}
                  />
                ))}
              </div>
            </div>
            {props.onOpen && <Item icon={ArrowUpRight} label="Open full page" run={props.onOpen} />}
            <Item icon={Pencil} label="Rename" run={props.onRename} />
            <Item icon={Type} label="Show title" run={props.onBare} on={!bare} />
            {props.onDuplicate && <Item icon={Copy} label="Duplicate" run={props.onDuplicate} />}
            <Item icon={Trash2} label="Remove" run={props.onRemove} bad />
          </div>,
          document.body,
        )}
    </>
  );
}
