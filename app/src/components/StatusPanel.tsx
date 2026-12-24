import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Brand, Button } from "./ui";

type Action = { label: string; onClick: () => void };

export interface StatusPanelProps {
  title: string;
  description?: string;
  detail?: string;
  icon?: ReactNode;
  loading?: boolean;
  primaryAction?: Action;
  secondaryAction?: Action;
}

export default function StatusPanel({
  title,
  description,
  detail,
  icon,
  loading = false,
  primaryAction,
  secondaryAction,
}: StatusPanelProps) {
  return (
    <div role={loading ? "status" : "alert"}>
      <Brand className="mb-8" />
      <div className="flex items-start gap-4 rounded-2xl bg-base-2 p-6">
        <span className="mt-1 text-subtle">{loading ? <Loader2 className="h-5 w-5 animate-spin" /> : icon}</span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">{title}</h1>
          {description && <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-muted">{description}</p>}
          {detail && <p className="selectable mt-3 max-w-[60ch] rounded-lg bg-base-3 px-3.5 py-2.5 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{detail}</p>}
          {(primaryAction || secondaryAction) && (
            <div className="mt-5 flex flex-wrap gap-2">
              {primaryAction && (
                <Button variant="primary" onClick={primaryAction.onClick}>
                  {primaryAction.label}
                </Button>
              )}
              {secondaryAction && <Button onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
