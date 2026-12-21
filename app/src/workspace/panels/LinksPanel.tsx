import { ExternalLink, Plus, X } from "lucide-react";
import { useState } from "react";
import { openExternal } from "../../lib/utils";
import type { PanelProps } from "./types";

interface QuickLink {
  label: string;
  url: string;
}

function normalize(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function LinksPanel({ panel, setConfig }: PanelProps) {
  const links = (Array.isArray(panel.config.links) ? panel.config.links : []) as QuickLink[];
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");

  function add() {
    const clean = normalize(url);
    if (!clean) return;
    const name = label.trim() || new URL(clean).hostname.replace(/^www\./, "");
    setConfig({ links: [...links, { label: name, url: clean }].slice(0, 30) });
    setLabel("");
    setUrl("");
    setAdding(false);
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto px-2 pb-3">
      {links.map((l, i) => (
        <div key={`${l.url}-${i}`} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-base-3">
          <button onClick={() => void openExternal(l.url)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <span className="truncate text-sm text-base">{l.label}</span>
          </button>
          <button
            onClick={() => setConfig({ links: links.filter((_, j) => j !== i) })}
            title="Remove link"
            className="text-subtle opacity-0 hover:text-base group-hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          className="mt-1 space-y-1.5 px-2"
        >
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="dashboard.stripe.com"
            className="w-full rounded-lg border border-base bg-base px-2.5 py-1.5 text-sm text-base outline-none focus:border-accent"
          />
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Name (optional)"
            className="w-full rounded-lg border border-base bg-base px-2.5 py-1.5 text-sm text-base outline-none focus:border-accent"
          />
          <div className="flex gap-2">
            <button type="submit" className="text-xs font-medium text-accent">
              Add
            </button>
            <button type="button" onClick={() => setAdding(false)} className="text-xs text-subtle">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button onClick={() => setAdding(true)} className="mt-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-subtle hover:text-base">
          <Plus className="h-3.5 w-3.5" /> Add link
        </button>
      )}
    </div>
  );
}
