import { Check } from "lucide-react";
import type { AppInfo } from "../lib/api";
import { cn } from "../lib/utils";

/** An app's or AI company's real logo. Most are drawn for white, so they sit on white in both themes. */
export function AppMark({ app, className }: { app: { name: string; logo: string }; className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-white", className)}>
      <img src={app.logo} alt="" draggable={false} className="h-[66%] w-[66%] object-contain" />
    </span>
  );
}

/** The 20 apps, four in a row. Picking one only says it should be linked next. */
export default function AppPicker({ apps, picked, onChange }: { apps: AppInfo[]; picked: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label="Apps">
      {apps.map((a) => {
        const linked = a.state !== "off";
        const on = linked || picked.includes(a.id);
        return (
          <button
            key={a.id}
            type="button"
            aria-pressed={on}
            disabled={linked}
            title={linked ? `${a.name} is linked` : a.why}
            onClick={() => onChange(on ? picked.filter((id) => id !== a.id) : [...picked, a.id])}
            className={cn(
              "relative flex min-w-0 flex-col gap-2.5 rounded-lg border p-3 text-left transition-colors duration-150",
              on ? "border-[rgb(var(--fg-3))] bg-base-3" : "border-transparent bg-base-2 enabled:hover:bg-base-3",
            )}
          >
            <AppMark app={a} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-fg">{a.name}</span>
              <span className="block truncate text-2xs text-subtle">{linked ? "Linked" : a.category}</span>
            </span>
            {on && <Check className="absolute right-2.5 top-2.5 h-3.5 w-3.5 text-muted" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
