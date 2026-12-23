import { Reorder, useDragControls } from "framer-motion";
import { GripVertical, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { fits, putBackItems } from "../boards";
import { newPanelId } from "../catalog";
import type { PanelProps } from "./types";

interface Todo {
  id: string;
  text: string;
  done: boolean;
}

const MAX_TEXT = 300;

const read = (config: Record<string, unknown>): Todo[] =>
  (Array.isArray(config.items) ? (config.items as Todo[]) : []).filter((t) => t && typeof t.id === "string" && typeof t.text === "string");

export function TodoPanel({ panel, setConfig, offerUndo }: PanelProps) {
  const items = read(panel.config);
  const [draft, setDraft] = useState("");
  const [full, setFull] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const added = useRef(false);
  const done = items.filter((t) => t.done).length;

  useEffect(() => {
    if (added.current) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    added.current = false;
  }, [items.length]);

  function save(next: Todo[]): boolean {
    const ok = next.length <= items.length || fits({ items: next });
    setFull(!ok);
    if (ok) setConfig({ items: next });
    return ok;
  }

  function add() {
    const text = draft.trim();
    if (!text) return;
    added.current = true;
    if (save([...items, { id: newPanelId("todo"), text, done: false }])) setDraft("");
  }

  function remove(gone: (t: Todo) => boolean, label: string) {
    offerUndo(label, (config) => ({ items: putBackItems(items, read(config)) }));
    save(items.filter((t) => !gone(t)));
    input.current?.focus();
  }

  function move(from: number, by: number) {
    const to = from + by;
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        {items.length === 0 && <p className="px-2 pt-1 text-[13px] text-subtle">Nothing to do yet. Add the first thing below.</p>}
        <Reorder.Group ref={list} axis="y" values={items.map((t) => t.id)} onReorder={(ids: string[]) => save(ids.flatMap((id) => items.find((t) => t.id === id) ?? []))}>
          {items.map((t, i) => (
            <Row
              key={t.id}
              item={t}
              onChange={(patch) => {
                const next = items.map((x) => (x.id === t.id ? { ...x, ...patch } : x));
                return fits({ items: next }) || patch.done !== undefined ? (setFull(false), setConfig({ items: next })) : setFull(true);
              }}
              onRemove={() => remove((x) => x.id === t.id, "To-do removed")}
              onMove={(by) => move(i, by)}
              onLeave={() => input.current?.focus()}
            />
          ))}
        </Reorder.Group>
      </div>
      {full && (
        <p role="alert" className="px-5 pt-1 text-[12px] text-bad">
          This list is full. Clear what's done first.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        className="flex shrink-0 items-center gap-2 px-5 pb-3 pt-1.5"
      >
        <Plus className="h-3.5 w-3.5 shrink-0 text-subtle" />
        <input
          ref={input}
          value={draft}
          maxLength={MAX_TEXT}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Add a to-do"
          placeholder="Add a to-do"
          className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
        />
        {done > 0 && (
          <button
            type="button"
            onClick={() => remove((t) => t.done, done === 1 ? "1 done to-do cleared" : `${done} done to-dos cleared`)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[12px] text-subtle hover:bg-base-3 hover:text-fg"
          >
            Clear done
          </button>
        )}
      </form>
    </div>
  );
}

function Row({
  item,
  onChange,
  onRemove,
  onMove,
  onLeave,
}: {
  item: Todo;
  onChange: (patch: Partial<Todo>) => void;
  onRemove: () => void;
  onMove: (by: number) => void;
  onLeave: () => void;
}) {
  const controls = useDragControls();
  // Edits save as they are typed, so leaving the screen halfway keeps them. This is what Escape goes back to.
  const [before, setBefore] = useState<string | null>(null);
  const quiet = "shrink-0 rounded p-0.5 text-subtle opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100";

  return (
    <Reorder.Item
      value={item.id}
      dragListener={false}
      dragControls={controls}
      transition={{ duration: 0.15 }}
      className="group relative flex items-start gap-2 rounded-lg bg-base-2 px-2 py-1.5 hover:bg-base-3"
    >
      <input
        type="checkbox"
        checked={item.done}
        onChange={(e) => onChange({ done: e.target.checked })}
        aria-label={item.text}
        className="mt-[3px] h-3.5 w-3.5 shrink-0 accent-[rgb(var(--fg-3))] focus-visible:[outline:2px_solid_rgb(var(--ring))] focus-visible:[outline-offset:2px] dark:[color-scheme:dark]"
      />
      {before !== null ? (
        <input
          autoFocus
          value={item.text}
          maxLength={MAX_TEXT}
          aria-label="Edit to-do"
          onChange={(e) => onChange({ text: e.target.value })}
          onBlur={() => {
            setBefore(null);
            if (!item.text.trim()) onRemove();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) onLeave();
            if (e.key === "Escape") {
              e.stopPropagation();
              onChange({ text: before });
              setBefore(null);
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-fg outline-none"
        />
      ) : (
        <button
          onClick={() => setBefore(item.text)}
          title="Edit"
          className={cn("min-w-0 flex-1 text-left text-[13px] leading-5 [overflow-wrap:anywhere]", item.done ? "text-subtle line-through" : "text-fg")}
        >
          {item.text || "Untitled"}
        </button>
      )}
      <button
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          onMove(e.key === "ArrowUp" ? -1 : 1);
        }}
        title="Drag to move, or use the arrow keys"
        aria-label={`Move ${item.text}`}
        className={cn(quiet, "mt-0.5 cursor-grab touch-none active:cursor-grabbing")}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <button onClick={onRemove} title="Remove" aria-label={`Remove ${item.text}`} className={cn(quiet, "mt-0.5")}>
        <X className="h-3.5 w-3.5" />
      </button>
    </Reorder.Item>
  );
}
