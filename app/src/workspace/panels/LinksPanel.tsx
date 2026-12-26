import { ExternalLink, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button, smallFieldClass } from "../../components/ui";
import { cn, openExternal } from "../../lib/utils";
import type { PanelProps } from "./types";
import { Fact, list } from "./shared";
import { exact } from "../../lib/fields";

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
    return u.hostname.includes(".") || u.hostname === "localhost" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function LinksPanel({ panel, setConfig, offerUndo }: PanelProps) {
  const links = (Array.isArray(panel.config.links) ? panel.config.links : []) as QuickLink[];
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [wrong, setWrong] = useState(false);

  function add() {
    const clean = normalize(url);
    if (!clean) return setWrong(true);
    const name = label.trim() || new URL(clean).hostname.replace(/^www\./, "");
    setConfig({ links: [...links, { label: name, url: clean }].slice(0, 30) });
    setLabel("");
    setUrl("");
    setAdding(false);
  }

  function remove(i: number) {
    const gone = links[i];
    offerUndo(`${gone.label} removed`, (config) => {
      const now = (Array.isArray(config.links) ? config.links : []) as QuickLink[];
      return { links: [...now.slice(0, i), gone, ...now.slice(i)] };
    });
    setConfig({ links: links.filter((_, j) => j !== i) });
  }

  return (
    <div className={cn(list, "flex flex-col *:shrink-0")}>
      {links.length > 0 && !adding && (
        <Fact>
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)} title="Add a link">
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
        </Fact>
      )}
      {links.map((l, i) => (
        <div key={`${l.url}-${i}`} className="row-hover group flex h-8 items-center gap-2 rounded-[10px] px-3 transition-colors">
          <button onClick={() => void openExternal(l.url)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <span title={l.label} className="truncate text-sm text-fg">
              {l.label}
            </span>
          </button>
          <button
            onClick={() => remove(i)}
            title="Remove link"
            aria-label={`Remove ${l.label}`}
            className="press-icon -my-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-subtle opacity-0 transition-[color,opacity,scale] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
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
          className="mt-1 space-y-2 px-3"
        >
          <input
            {...exact}
            autoFocus
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setWrong(false);
            }}
            aria-label="Web address"
            aria-invalid={wrong}
            placeholder="dashboard.stripe.com"
            className={smallFieldClass}
          />
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Name (optional)"
            aria-label="Name"
            className={smallFieldClass}
          />
          {wrong && (
            <p role="alert" className="text-xs text-bad">
              That doesn't look like a web address. Try one like stripe.com.
            </p>
          )}
          <div className="flex gap-1">
            <button type="submit" className="press-fill h-7 rounded-lg bg-base-3 px-2.5 text-xs font-medium text-fg transition-colors hover:bg-base-4">
              Add
            </button>
            <button type="button" onClick={() => setAdding(false)} className="press-fill h-7 rounded-lg px-2 text-xs text-subtle transition-colors hover:bg-base-3 hover:text-fg">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        links.length === 0 && (
          <button onClick={() => setAdding(true)} className="press-fill row-hover flex h-8 items-center gap-2 rounded-[10px] px-3 text-sm text-subtle transition-colors hover:text-fg">
            <Plus className="h-3.5 w-3.5" /> Add a link
          </button>
        )
      )}
    </div>
  );
}
