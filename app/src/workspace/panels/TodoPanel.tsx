import { Reorder, useDragControls } from "framer-motion";
import { GripVertical, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { fits, putBackItems } from "../boards";
import { newPanelId } from "../catalog";
import type { PanelProps } from "./types";
import { composing } from "../../lib/fields";
import { TextButton } from "../../components/ui";
import { useMoreBelow } from "../useMoreBelow";
import { Fact } from "./shared";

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
  const edge = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(edge);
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
      {done > 0 && (
        <Fact inset="px-6">
          <TextButton quiet onClick={() => remove((t) => t.done, done === 1 ? "1 done to-do cleared" : `${done} done to-dos cleared`)}>
            Clear done
          </TextButton>
        </Fact>
      )}
      {/* As high as the list, so the field comes right after it. A long list leaves the field its place at the bottom. */}
      <div ref={edge} data-fades className={cn("relative flex min-h-0 flex-col", more && "card-more")}>
      <div className="min-h-0 overflow-y-scroll pl-3 pr-1">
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
      </div>
      {full && (
        <p role="alert" className="px-6 pt-1 text-xs text-bad">
          This list is full. Clear what's done first.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        className="mx-3 mb-3 flex shrink-0 items-center gap-2 rounded-[10px] px-3 transition-colors ring-[rgb(var(--ring))] focus-within:bg-base-3 has-[input:focus-visible]:ring-1"
      >
        <Plus className="mx-px h-3.5 w-3.5 shrink-0 text-subtle" />
        <input
          ref={input}
          value={draft}
          maxLength={MAX_TEXT}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Add a to-do"
          placeholder="Add a to-do"
          className="h-8 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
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
  const quiet = "rounded-md p-[7px] text-subtle hover:text-fg";

  return (
    <Reorder.Item
      value={item.id}
      dragListener={false}
      dragControls={controls}
      transition={{ duration: 0.15 }}
      className="group relative flex items-start gap-2 rounded-[10px] bg-base-2 px-3 py-1.5 hover:bg-base-3"
    >
      <input
        type="checkbox"
        checked={item.done}
        onChange={(e) => onChange({ done: e.target.checked })}
        aria-label={item.text}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--fg-3))] focus-visible:[outline:2px_solid_rgb(var(--ring))] focus-visible:[outline-offset:2px] dark:[color-scheme:dark]"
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
            if (e.key === "Enter" && !composing(e)) onLeave();
            if (e.key === "Escape") {
              e.stopPropagation();
              onChange({ text: before });
              setBefore(null);
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-fg outline-none"
        />
      ) : (
        <button
          onClick={() => setBefore(item.text)}
          title="Edit"
          className={cn("min-w-0 flex-1 text-left text-sm leading-5 [overflow-wrap:anywhere]", item.done ? "text-subtle line-through" : "text-fg")}
        >
          {item.text || "Untitled"}
        </button>
      )}
      {/* Over the end of the line, so the words have all of it. */}
      <span className="absolute right-1.5 top-0.5 flex rounded-md bg-base-3 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
      <button
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          onMove(e.key === "ArrowUp" ? -1 : 1);
        }}
        title="Drag to move, or use the arrow keys"
        aria-label={`Move ${item.text}`}
        className={cn(quiet, "cursor-grab touch-none active:cursor-grabbing")}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <button onClick={onRemove} title="Remove" aria-label={`Remove ${item.text}`} className={quiet}>
        <X className="h-3.5 w-3.5" />
      </button>
      </span>
    </Reorder.Item>
  );
}
