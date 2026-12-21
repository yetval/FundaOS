import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

type Action = { label: string; onClick: () => void };

export interface StatusPanelProps {
  eyebrow?: string;
  title: string;
  description: string;
  detail?: string;
  icon?: ReactNode;
  loading?: boolean;
  primaryAction?: Action;
  secondaryAction?: Action;
}

export default function StatusPanel({
  eyebrow,
  title,
  description,
  detail,
  icon,
  loading = false,
  primaryAction,
  secondaryAction,
}: StatusPanelProps) {
  return (
    <div className="relative overflow-hidden rounded-3xl border border-base bg-base-2 p-8 md:p-10 shadow-[0_20px_80px_rgba(0,0,0,0.06)]">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-16 -right-16 h-48 w-48 rounded-full bg-[rgb(var(--accent)/0.10)] blur-3xl" />
        <div className="absolute -bottom-20 -left-20 h-56 w-56 rounded-full bg-[rgb(var(--accent)/0.06)] blur-3xl" />
      </div>
      <div className="relative flex flex-col items-center text-center">
        <motion.div
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-base bg-base text-accent"
        >
          {loading ? <Loader2 className="h-7 w-7 animate-spin" /> : icon}
        </motion.div>
        {eyebrow && (
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-subtle">{eyebrow}</div>
        )}
        <h2 className="text-xl font-semibold text-base md:text-2xl">{title}</h2>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted md:text-base">{description}</p>
        {detail && (
          <div className="selectable mt-4 rounded-2xl border border-base bg-base px-4 py-3 text-xs leading-relaxed text-subtle">
            {detail}
          </div>
        )}
        {(primaryAction || secondaryAction) && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {primaryAction && (
              <button
                onClick={primaryAction.onClick}
                className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent hover:brightness-110"
              >
                {primaryAction.label}
              </button>
            )}
            {secondaryAction && (
              <button
                onClick={secondaryAction.onClick}
                className="rounded-xl border border-base bg-base px-4 py-2.5 text-sm font-semibold text-muted hover:bg-base-3 hover:text-base"
              >
                {secondaryAction.label}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
