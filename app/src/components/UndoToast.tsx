import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";
import { useChoice } from "../lib/access";
import { screenOffers, useUndoNext } from "../lib/notices";
import { cn } from "../lib/utils";
import { Kbd } from "./ui";
import { CLOSE, OPEN } from "../lib/motion";

/** What was just taken away, with a way back. The screen that shows it also listens for Z. `z` is false while Z would undo something newer. */
export default function UndoToast({ label, onUndo, z = true, className }: { label: string | null; onUndo: () => void; z?: boolean; className?: string }) {
  useEffect(() => {
    screenOffers(label === null ? null : performance.now());
    return () => screenOffers(null);
  }, [label]);
  const newer = useUndoNext() !== null;
  const keys = useChoice("singleKeys");
  return (
    <AnimatePresence>
      {label !== null && (
        <motion.div
          key="undo"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4, transition: CLOSE }}
          transition={OPEN}
          role="status"
          className={cn("fixed bottom-6 left-[max(2rem,calc((100vw-1768px)/2))] z-10 flex max-w-[60vw] items-center gap-3 rounded-lg border border-base bg-base-3 py-1.5 pl-3 pr-1.5 text-sm text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]", className)}
        >
          <span className="truncate">{label}</span>
          <button onClick={onUndo} className="flex shrink-0 items-center gap-2 press-fill h-7 rounded-md px-2 text-muted transition-colors hover:bg-base-4 hover:text-fg">
            Undo {keys && z && !newer && <Kbd>Z</Kbd>}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
