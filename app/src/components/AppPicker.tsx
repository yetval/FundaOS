import { Check } from "lucide-react";
import type { AppInfo } from "../lib/api";
import { inOrder } from "../lib/appOrder";
import { cn } from "../lib/utils";
import { pickClass } from "./ui";

/** An app's or AI company's real logo. Most are drawn for white, so they sit on white in both themes. */
export function AppMark({ app, className }: { app: { name: string; logo: string }; className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-white", className)}>
      <img src={app.logo} alt="" draggable={false} className="h-[66%] w-[66%] object-contain" />
    </span>
  );
}

/** The 20 apps, low enough to see all of them at once. Picking one only says it should be linked next. */
export default function AppPicker({ apps, picked, onChange, className }: { apps: AppInfo[]; picked: string[]; onChange: (ids: string[]) => void; className?: string }) {
  return (
    <div className={cn("grid grid-cols-3 gap-2", className)} role="group" aria-label="Apps">
      {inOrder(apps).map((a) => {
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
              "flex min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150",
              pickClass(on),
              !on && "bg-base-2 hover:bg-base-3",
            )}
          >
            <AppMark app={a} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-fg">{a.name}</span>
              <span className="block truncate text-2xs text-muted">{linked ? "Linked" : a.category}</span>
            </span>
            {on && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
