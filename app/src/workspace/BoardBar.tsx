import { ChevronLeft, ChevronRight, Pencil, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui";
import type { BusinessType } from "../lib/api";
import { cn } from "../lib/utils";
import { MAX_BOARDS, type Boards } from "./boards";
import { BUSINESS_TYPES } from "./catalog";

/** The tabs above the grid. Only shown with two boards or more. */
export function BoardBar({
  doc,
  onOpen,
  onRename,
  onMove,
  onRemove,
  onNew,
}: {
  doc: Boards;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onMove: (id: string, by: number) => void;
  onRemove: (id: string) => void;
  onNew: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const at = doc.boards.findIndex((b) => b.id === doc.active);
  const open = doc.boards[at];

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [doc.active, at]);

  function onKeyDown(e: React.KeyboardEvent) {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: doc.boards.length - 1 }[e.key];
    if (to === undefined || editing) return;
    e.preventDefault();
    const next = doc.boards[to];
    if (!next) return;
    onOpen(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  }

  const tool = "rounded p-1 text-subtle hover:bg-base-3 hover:text-fg disabled:pointer-events-none disabled:opacity-30";

  return (
    <div className="group/boards -ml-2.5 mb-4 flex items-center gap-1">
      <div ref={list} role="tablist" aria-label="Boards" onKeyDown={onKeyDown} className="flex min-w-0 gap-1 overflow-x-auto p-0.5 [scrollbar-width:none]">
        {doc.boards.map((b) =>
          editing === b.id ? (
            <input
              key={b.id}
              autoFocus
              defaultValue={b.name}
              maxLength={40}
              aria-label="Board name"
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                setEditing(null);
                onRename(b.id, e.target.value.trim());
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setEditing(null);
              }}
              className="w-36 shrink-0 rounded-lg bg-base-3 px-2.5 py-1 text-[13px] text-fg outline-none ring-1 ring-inset ring-[rgb(var(--ring))]"
            />
          ) : (
            <button
              key={b.id}
              id={`tab-${b.id}`}
              role="tab"
              aria-selected={b.id === doc.active}
              aria-controls="board"
              tabIndex={b.id === doc.active ? 0 : -1}
              onClick={() => onOpen(b.id)}
              onDoubleClick={() => setEditing(b.id)}
              title={b.name}
              className={cn(
                "max-w-44 shrink-0 truncate -outline-offset-2 rounded-lg px-2.5 py-1 text-[13px] transition-colors duration-150",
                b.id === doc.active ? "bg-base-3 text-fg" : "text-subtle hover:text-fg",
              )}
            >
              {b.name}
            </button>
          ),
        )}
      </div>
      <button onClick={onNew} disabled={doc.boards.length >= MAX_BOARDS} title={doc.boards.length >= MAX_BOARDS ? `${MAX_BOARDS} boards is the most` : "New board"} aria-label="New board" className={tool}>
        <Plus className="h-3.5 w-3.5" />
      </button>
      <div className="ml-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/boards:opacity-100">
        <button onClick={() => setEditing(open.id)} title={`Rename ${open.name}`} aria-label={`Rename ${open.name}`} className={tool}>
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button onClick={() => onMove(open.id, -1)} disabled={at === 0} title={`Move ${open.name} left`} aria-label={`Move ${open.name} left`} className={tool}>
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button onClick={() => onMove(open.id, 1)} disabled={at === doc.boards.length - 1} title={`Move ${open.name} right`} aria-label={`Move ${open.name} right`} className={tool}>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button onClick={() => onRemove(open.id)} title={`Remove ${open.name}`} aria-label={`Remove ${open.name}`} className={tool}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/** Names a new board and picks what it starts with. */
export function NewBoard({ onCreate, onClose }: { onCreate: (name: string, layout: BusinessType | null) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [layout, setLayout] = useState<BusinessType | "">("");
  return (
    <form
      aria-label="New board"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(name, layout || null);
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="mb-5 flex flex-wrap items-center gap-3 rounded-xl bg-base-2 px-4 py-3 text-[13px]"
    >
      <h2 className="text-[14px] font-semibold text-fg">New board</h2>
      <input
        autoFocus
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        aria-label="Board name"
        placeholder="Name, like Morning or Fundraising"
        className="w-64 rounded-md border border-base bg-base px-2.5 py-1 text-fg outline-none placeholder:text-subtle focus:border-accent"
      />
      <label className="flex items-center gap-2 text-subtle">
        Start with
        <select
          value={layout}
          onChange={(e) => setLayout(e.target.value as BusinessType | "")}
          className="rounded-md border border-base bg-base px-2 py-1 text-fg outline-none focus:border-accent"
        >
          <option value="">Nothing</option>
          {BUSINESS_TYPES.filter((b) => b.id !== "other").map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} layout
            </option>
          ))}
        </select>
      </label>
      <div className="ml-auto flex items-center gap-2">
        <Button type="submit">Create board</Button>
        <button type="button" onClick={onClose} title="Close" className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
